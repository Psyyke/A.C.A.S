import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';

const source = readFileSync(new URL('../acas.user.js', import.meta.url), 'utf8');
const component = readFileSync(new URL('../userscript-components/BoardChangeParser.js', import.meta.url), 'utf8');

function declaration(name) {
    const start = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source)?.index;
    assert.notEqual(start, undefined, name);
    const end = source.indexOf('\n}', start);
    assert.ok(end > start);
    return source.slice(start, end + 2);
}

const chessComStart = source.indexOf("addSupportedChessSite('chess.com', {");
const chessComEnd = source.indexOf("\naddSupportedChessSite('lichess.org'", chessComStart);
assert.ok(chessComStart >= 0 && chessComEnd > chessComStart);

function createChessComAdapter({ board = null, whiteClock = false, blackClock = false, mouseDown = false } = {}) {
    const fn = new Function('board', 'whiteClock', 'blackClock', 'isUserMouseDown', `
        const supportedSites = {};
        const addSupportedChessSite = (domain, adapter) => { supportedSites[domain] = adapter; };
        const getBoardElem = () => board;
        const document = {
            querySelector(selector) {
                if(selector.includes('clock-white')) return whiteClock ? {} : null;
                if(selector.includes('clock-black')) return blackClock ? {} : null;
                return null;
            }
        };
        ${declaration('getChessComGame')}
        ${declaration('parseFenToVirtualPieces')}
        ${source.slice(chessComStart, chessComEnd)}
        return supportedSites['chess.com'];
    `);
    return fn(board, whiteClock, blackClock, mouseDown);
}

function makeHighlight(squareClass, backgroundColor) {
    return {
        nodeType: 1,
        className: `highlight ${squareClass}`,
        classList: { contains: name => name === 'highlight' || name === squareClass },
        style: { backgroundColor, 'background-color': backgroundColor }
    };
}

function makePiece(cls = 'piece wp square-52') {
    const classes = cls.split(' ');
    return {
        nodeType: 1,
        className: cls,
        classList: { contains: name => classes.includes(name) },
        querySelector: () => null
    };
}

function createValidityHarness(initialFen) {
    const fn = new Function('initialFen', `
        const domain = 'chess.com';
        ${component}
        ${['getBoardChangesObjTemplate', 'getFenPieceColor', 'getGameStateObjTemplate', 'getFen',
            'inferCastlingRightsFromFen', 'seedLostCastlingRights', 'updateGameState',
            'determineBoardPositionValidity', 'isPawnOnPromotionSquareFen',
            'removeTakeback', 'markRejectedFen', 'clearRejectedFenStreak'].map(declaration).join('\n')}
        const parser = new BoardChangeParser({ getBoardChangesObjTemplate, getFenPieceColor });
        const boardChangeParser = parser;
        const getBoardChanges = (before, after, turn, context = {}) => parser.getBoardChanges(before, after, turn, context);
        const basic = fen => fen.split(' ')[0];
        let snapshot = basic(initialFen), pageTurn = initialFen.split(' ')[1], pendingPremove = false, moveSquares = null;
        let lastAllowedFen = snapshot, lastRejectedFen = '', rejectedFenStreak = new Set(), history = [];
        const MAX_CONSECUTIVE_REJECTED_FENS = 5;
        const UNRESOLVED_POSITION_SETTLE_MS = 500;
        let unresolvedPosition = null;
        let gameState = getGameStateObjTemplate();
        const gameStateHistory = { get: () => history, set: value => { history = value || []; } };
        const lastBoardRanks = 8, lastBoardFiles = 8;
        const getBoardMatrix = () => [];
        const getBasicFen = () => snapshot;
        const getPieceAmount = () => (snapshot.match(/[a-z]/gi) || []).length;
        const chessBoardElem = { isConnected: true };
        const getBoardElem = () => chessBoardElem;
        const checkBoardOrientationChange = async () => {};
        const defaultPosBasicFens = ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'];
        let clearVisualCalls = 0, restartCalls = 0;
        const clearVisuals = () => { clearVisualCalls++; };
        const restartInstanceWithCurrentFen = async () => { restartCalls++; };
        const published = [];
        const processBoardPosition = async () => { published.push(structuredClone(gameState)); };
        const getSiteData = key => {
            if(key === 'turn') return pageTurn;
            if(key === 'hasPendingPremove') return pendingPremove;
            if(key === 'lastMoveSquares') return moveSquares;
            return null;
        };
        updateGameState(snapshot, getBoardChanges(snapshot, snapshot), true, pageTurn);
        return {
            async check(fen, { turn = null, premove = false, lastMoveSquares = null } = {}) {
                snapshot = basic(fen);
                pageTurn = turn;
                pendingPremove = premove;
                moveSquares = lastMoveSquares;
                await determineBoardPositionValidity();
            },
            state() {
                return {
                    history: structuredClone(history),
                    published: structuredClone(published),
                    lastAllowedFen,
                    rejectedCount: rejectedFenStreak.size,
                    clearVisualCalls,
                    restartCalls
                };
            }
        };
    `);
    return fn(initialFen);
}

test('Chess.com adapter detects pending premoves without confusing right-click analysis highlights', () => {
    const board = {
        querySelectorAll: () => [
            makeHighlight('square-52', 'rgb(255, 255, 51)'),
            makeHighlight('square-54', 'rgb(255, 255, 51)'),
            makeHighlight('square-45', 'rgb(235, 97, 80)')
        ]
    };
    const adapter = createChessComAdapter({ board, whiteClock: true });
    assert.equal(adapter.hasPendingPremove({ pathname: '/game/live/1' }), false);
    assert.deepEqual(adapter.lastMoveSquares({ pathname: '/game/live/1' }), ['e2', 'e4']);
    assert.equal(adapter.turn({ pathname: '/game/live/1' }), 'w');

    const premoveBoard = {
        querySelectorAll: () => [
            makeHighlight('square-52', 'rgb(255, 255, 51)'),
            makeHighlight('square-54', 'rgb(255, 255, 51)'),
            makeHighlight('square-71', 'rgba(244, 42, 50, 0.8)'),
            makeHighlight('square-63', 'rgb(244, 42, 50)')
        ]
    };
    const premoveAdapter = createChessComAdapter({ board: premoveBoard, blackClock: true });
    assert.equal(premoveAdapter.hasPendingPremove({ pathname: '/game/live/1' }), true);
    assert.equal(premoveAdapter.hasPendingPremove({ pathname: '/variants/4-player' }), false);
    assert.deepEqual(premoveAdapter.lastMoveSquares({ pathname: '/game/live/1' }), ['e2', 'e4']);
    assert.equal(premoveAdapter.turn({ pathname: '/game/live/1' }), 'b');

    const noClockAdapter = createChessComAdapter({ board, whiteClock: false, blackClock: false });
    assert.equal(noClockAdapter.turn({ pathname: '/analysis' }), null);
    const bothClocksAdapter = createChessComAdapter({ board, whiteClock: true, blackClock: true });
    assert.equal(bothClocksAdapter.turn({ pathname: '/game/live/1' }), null);
});

test('Chess.com isMutationNewMove triggers immediately on piece moves or highlight clears even alongside premove highlights', () => {
    const adapter = createChessComAdapter();
    const premoveHighlight = makeHighlight('square-63', 'rgb(244, 42, 50)');
    const piece = makePiece();

    assert.equal(adapter.isMutationNewMove({
        pathname: '/game/live/1',
        mutationArr: [{ target: premoveHighlight }, { target: premoveHighlight }, { target: premoveHighlight }]
    }), false);

    assert.equal(adapter.isMutationNewMove({
        pathname: '/game/live/1',
        mutationArr: [{ target: premoveHighlight }, { target: piece }]
    }), true);

    assert.equal(adapter.isMutationNewMove({
        pathname: '/game/live/1',
        mutationArr: [{ removedNodes: [premoveHighlight] }]
    }), true);

    const draggingVariants = createChessComAdapter({ mouseDown: true });
    assert.equal(draggingVariants.isMutationNewMove({
        pathname: '/variants/fog-of-war',
        mutationArr: [{ target: piece }]
    }), false);
});

test('queued Chess.com premoves pause board commits without clearing visuals or corrupting turn, then recover cleanly', async () => {
    const chess = new Chess();
    chess.move('e4');
    chess.move('d5');
    const beforePremove = chess.fen(); // White to move

    const harness = createValidityHarness(beforePremove);

    // Simulate Chess.com visually moving Black's queen onto d5 while a premove is queued.
    const fakePremovedFen = 'rnb1kbnr/ppp1pppp/8/3q4/4P3/8/PPPP1PPP/RNBQKBNR';
    await harness.check(fakePremovedFen, { turn: 'w', premove: true });
    assert.equal(harness.state().clearVisualCalls, 0, 'queued premoves must not wipe visuals');
    assert.equal(harness.state().history.length, 1, 'queued premoves must not commit fake moves');
    assert.equal(harness.state().history[0].turn, 'w');

    // White plays exd5 and Black's queued Qxd5 executes immediately; premove highlight clears.
    chess.move('exd5');
    chess.move('Qxd5');
    await harness.check(chess.fen(), { turn: 'w', premove: false, lastMoveSquares: ['d8', 'd5'] });
    assert.equal(harness.state().history.length, 3, 'two-ply premove burst reconstructs both plies');
    assert.equal(harness.state().history[0].fen.basic, chess.fen().split(' ')[0]);
    assert.equal(harness.state().history[0].turn, 'w');

    // A multi-premove chain (>2 plies) jumping to a newer position uses Chess.com's active clock turn immediately.
    chess.move('Nc3');
    chess.move('Qa5');
    chess.move('d4');
    chess.move('Nf6');
    await harness.check(chess.fen(), { turn: 'w', premove: false, lastMoveSquares: ['g8', 'f6'] });
    assert.equal(harness.state().history[0].fen.basic, chess.fen().split(' ')[0]);
    assert.equal(harness.state().history[0].turn, 'w');
});

test('returning to lastAllowedFen clears rejectedFenStreak and post-premove clock sync self-heals persistent mismatch', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const chess = new Chess();
    const harness = createValidityHarness(chess.fen());

    // Simulate a rejected partial frame followed by bouncing back to lastAllowedFen.
    await harness.check('rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR', { turn: 'w' });
    assert.equal(harness.state().rejectedCount, 1);
    await harness.check(chess.fen(), { turn: 'w' });
    assert.equal(harness.state().rejectedCount, 0);
    assert.equal(harness.state().restartCalls, 0);

    // Without a premove transition, a disagreeing clock must NOT mutate turn (protects history browsing/takebacks).
    await harness.check(chess.fen(), { turn: 'b' });
    t.mock.timers.tick(200);
    await harness.check(chess.fen(), { turn: 'b' });
    assert.equal(harness.state().history[0].turn, 'w');

    // After a premove clears, a brief (<150ms) clock lag is ignored, while a persistent (>=150ms) mismatch self-heals.
    await harness.check(chess.fen(), { turn: 'w', premove: true });
    await harness.check(chess.fen(), { turn: 'b', premove: false });
    assert.equal(harness.state().history[0].turn, 'w', 'transient clock lag is ignored');
    t.mock.timers.tick(100);
    await harness.check(chess.fen(), { turn: 'b', premove: false });
    assert.equal(harness.state().history[0].turn, 'w', 'still under 150ms threshold');
    t.mock.timers.tick(60);
    await harness.check(chess.fen(), { turn: 'b', premove: false });
    assert.equal(harness.state().history[0].turn, 'b', 'persistent post-premove mismatch self-heals');
});

test('initializeIfSiteReady resets isUserMouseDown via window pointer/blur listeners without duplicating them', () => {
    const fn = new Function(`
        const domain = 'chess.com';
        let chessBoardElem = null, lastAllowedFen = '', lastBoardMatrix = null, isUserMouseDown = false;
        let windowPointerResetBound = false;
        const boardObserver = null, dumbBoardObservingInterval = null, keepAliveLoop = null, backendReadyLoop = null;
        const gameState = { fen: { basic: '' } };
        const blacklistedURLs = [];
        const clearRejectedFenStreak = () => {};
        const startWhenBackendReady = () => {};
        const windowListeners = [];
        const window = {
            location: { href: 'https://www.chess.com/play/online' },
            addEventListener(type, handler) { windowListeners.push({ type, handler }); }
        };
        const makeBoard = () => {
            const listeners = {};
            return {
                className: 'board',
                addEventListener(type, handler) { listeners[type] = handler; },
                trigger(type) { listeners[type]?.(); }
            };
        };
        let currentBoard = makeBoard();
        const getBoardElem = () => currentBoard;
        const getPieceElem = () => ({});
        ${declaration('initializeIfSiteReady')}
        initializeIfSiteReady();
        const firstBoard = currentBoard;
        firstBoard.trigger('mousedown');
        const afterDown = isUserMouseDown;
        windowListeners.find(l => l.type === 'mouseup').handler();
        const afterWindowUp = isUserMouseDown;
        firstBoard.trigger('touchstart');
        windowListeners.find(l => l.type === 'blur').handler();
        const afterBlur = isUserMouseDown;
        const countAfterFirst = windowListeners.length;
        currentBoard = makeBoard();
        initializeIfSiteReady();
        return { afterDown, afterWindowUp, afterBlur, countAfterFirst, countAfterSecond: windowListeners.length };
    `);
    assert.deepEqual(fn(), {
        afterDown: true,
        afterWindowUp: false,
        afterBlur: false,
        countAfterFirst: 5,
        countAfterSecond: 5
    });
});
