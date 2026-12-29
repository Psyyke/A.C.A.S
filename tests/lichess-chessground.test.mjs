import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';

const source = readFileSync(new URL('../acas.user.js', import.meta.url), 'utf8');
const component = readFileSync(new URL('../userscript-components/BoardChangeParser.js', import.meta.url), 'utf8');
const maiaEngineSource = readFileSync(new URL('../app/assets/engines/Maia3/maiaEngine.js', import.meta.url), 'utf8');

function declaration(name) {
    const start = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source)?.index;
    assert.notEqual(start, undefined, name);
    const end = source.indexOf('\n}', start);
    assert.ok(end > start);
    return source.slice(start, end + 2);
}

const modelStart = source.indexOf('const BoardCoordinates = Object.freeze({');
assert.ok(modelStart >= 0);
const model = source.slice(modelStart, source.indexOf('\n});', modelStart) + 4);

const lichessStart = source.indexOf("addSupportedChessSite('lichess.org', {");
const lichessEnd = source.indexOf("\naddSupportedChessSite('playstrategy.org'", lichessStart);
assert.ok(lichessStart >= 0 && lichessEnd > lichessStart);

function makeClassList(names = []) {
    const set = new Set(names);
    return {
        contains: name => set.has(name),
        [Symbol.iterator]: () => set.values()
    };
}

function makePiece({
    classes = ['white', 'pawn'],
    cgKey = undefined,
    wrappedCgKey = undefined,
    transform = [0, 0],
    visibility = 'visible'
} = {}) {
    return {
        nodeType: 1,
        tagName: 'PIECE',
        classList: makeClassList(classes),
        cgKey,
        wrappedJSObject: wrappedCgKey ? { cgKey: wrappedCgKey } : undefined,
        style: { visibility },
        _transform: transform
    };
}

function makeButton(dataPly, disabled = false, parent = null) {
    return {
        disabled,
        parentElement: parent,
        getAttribute: name => name === 'data-ply' ? dataPly : null
    };
}

function createLichessHarness({
    pieces = [],
    lastMoves = [],
    roundClasses = ['round__app', 'variant-standard'],
    buttons = [],
    hasStartMessage = false,
    analysisHref = null,
    boardRect = { width: 400, height: 400 },
    orientation = 'w'
} = {}) {
    const navParent = {
        parentElement: {
            querySelector: sel => (sel === ':scope > .message' && hasStartMessage) ? {} : null
        }
    };
    const wiredButtons = buttons.map(b => ({ ...b, parentElement: navParent }));
    const round = {
        classList: makeClassList(roundClasses),
        querySelectorAll(selector) {
            if(selector === '.a1t') return [];
            if(selector === 'button.repeatable[data-ply]') return wiredButtons;
            if(selector === '.rclock.running') return [];
            return [];
        },
        querySelector(selector) {
            if(selector === 'a.fbt.analysis[href*="#"]' && analysisHref) {
                return { getAttribute: () => analysisHref };
            }
            return null;
        }
    };
    const board = {
        isConnected: true,
        clientWidth: boardRect.width,
        clientHeight: boardRect.height,
        getBoundingClientRect: () => boardRect,
        closest: sel => sel === '.round__app' ? round : null,
        querySelectorAll(selector) {
            if(selector === 'piece:not(.ghost):not(.fading)') {
                return pieces.filter(p => !p.classList.contains('ghost') && !p.classList.contains('fading'));
            }
            if(selector === 'square.last-move') return lastMoves;
            return [];
        }
    };

    const fn = new Function('board', 'orientation', `
        const domain = 'lichess.org';
        const supportedSites = {};
        const pieceNameToFen = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
        let chessBoardElem = board;
        let lastBoardRanks = 8, lastBoardFiles = 8, lastBoardOrientation = orientation;
        const window = { location: { pathname: '/abc12345' } };
        const document = {
            querySelector: sel => sel.includes('cg-board') ? board : null
        };
        const getChessgroundPocket = () => null;
        const extractElemTransformData = el => el?._transform ?? [NaN, NaN];
        const recordDevTaskError = () => {};
        ${model}
        ${['getSiteData', 'addSupportedChessSite', 'getBoardElem', 'getPieceElem', 'getPieceElemFen',
            'getPieceElemCoords', 'getBoardDimensions', 'chessCoordinatesToIndex',
            'getChessgroundCoordsFromPiece'].map(declaration).join('\n')}
        ${source.slice(lichessStart, lichessEnd)}
        return {
            adapter: supportedSites['lichess.org'],
            getSiteData,
            getPieceElem,
            getPieceElemFen,
            getPieceElemCoords,
            getChessgroundCoordsFromPiece
        };
    `);
    return fn(board, orientation);
}

test('Lichess pieceElem ignores .ghost, .fading, and hidden pieces; lastMoveSquares ignores hidden squares', () => {
    const active = makePiece({ classes: ['white', 'knight'], cgKey: 'f3' });
    const fading = makePiece({ classes: ['black', 'pawn', 'fading'], cgKey: 'e5' });
    const ghost = makePiece({ classes: ['white', 'knight', 'ghost'], cgKey: 'g5' });
    const hidden = makePiece({ classes: ['black', 'queen'], cgKey: 'd8', visibility: 'hidden' });
    const lastMoves = [
        { cgKey: 'g1', style: { visibility: 'visible' } },
        { cgKey: 'f3', style: { visibility: 'visible' } },
        { cgKey: 'e2', style: { visibility: 'hidden' } }
    ];

    const h = createLichessHarness({ pieces: [active, fading, ghost, hidden], lastMoves });
    assert.deepEqual(h.getPieceElem(true), [active]);
    assert.deepEqual(h.getSiteData('lastMoveSquares'), ['g1', 'f3']);
});

test('hasBoardTransition defers mid-animation or unaligned transforms but yields when cgKey is present', () => {
    const animNoKey = makePiece({ classes: ['white', 'pawn', 'anim'], transform: [200, 275] });
    const settled = makePiece({ classes: ['black', 'king'], transform: [200, 0] });
    assert.equal(createLichessHarness({ pieces: [animNoKey, settled] }).getSiteData('hasBoardTransition'), true);

    const draggingNoKey = makePiece({ classes: ['white', 'queen', 'dragging'], transform: [150, 250] });
    assert.equal(createLichessHarness({ pieces: [draggingNoKey, settled] }).getSiteData('hasBoardTransition'), true);

    // Subpixel zoom drift (within 6% tolerance) settles cleanly.
    const subpixelSettled = makePiece({ classes: ['white', 'pawn'], transform: [201.8, 251.5] });
    assert.equal(createLichessHarness({ pieces: [subpixelSettled, settled] }).getSiteData('hasBoardTransition'), false);

    // When page-world cgKey (or wrappedJSObject.cgKey) is available, destination squares are exact immediately.
    const animWithKey = makePiece({ classes: ['white', 'pawn', 'anim'], cgKey: 'e4', transform: [200, 275] });
    const wrappedWithKey = makePiece({ classes: ['black', 'king'], wrappedCgKey: 'e8', transform: [200, 0] });
    assert.equal(createLichessHarness({ pieces: [animWithKey, wrappedWithKey] }).getSiteData('hasBoardTransition'), false);
});

test('Lichess ply fallback reads replay button data-ply, rejects inconsistent button states, and supports analysis hash', () => {
    // Live move at ply 12 when active-move class hash rotated away from .a1t: prev=11, next disabled.
    const liveButtons = [
        makeButton('0', false),
        makeButton('11', false),
        makeButton('-', true),
        makeButton('-', true)
    ];
    assert.equal(createLichessHarness({ buttons: liveButtons }).getSiteData('ply'), 12);

    // Browsed mid-game at ply 5: prev=4, next=6.
    const browsedButtons = [
        makeButton('0', false),
        makeButton('4', false),
        makeButton('6', false),
        makeButton('12', false)
    ];
    assert.equal(createLichessHarness({ buttons: browsedButtons }).getSiteData('ply'), 5);

    // Inconsistent state (prev button enabled with "-") must return null instead of trusting next button.
    const inconsistentButtons = [
        makeButton('-', true),
        makeButton('-', false),
        makeButton('1', false),
        makeButton('10', false)
    ];
    assert.equal(createLichessHarness({ buttons: inconsistentButtons }).getSiteData('ply'), null);

    // Analysis link hash fallback when replay buttons are absent.
    assert.equal(createLichessHarness({ analysisHref: '/abc12345#24' }).getSiteData('ply'), 24);
});

test('Lichess chessVariant reads .round__app.variant-* and pieceElemFen only adds ~ in Crazyhouse', () => {
    const promotedQueen = makePiece({ classes: ['white', 'queen', 'promoted'], cgKey: 'e8' });
    const std = createLichessHarness({ roundClasses: ['round__app', 'variant-standard'] });
    assert.equal(std.getSiteData('chessVariant'), 'chess');
    assert.equal(std.getPieceElemFen(promotedQueen), 'Q');

    const zh = createLichessHarness({ roundClasses: ['round__app', 'variant-crazyhouse'] });
    assert.equal(zh.getSiteData('chessVariant'), 'crazyhouse');
    assert.equal(zh.getPieceElemFen(promotedQueen), 'Q~');

    const fischer = createLichessHarness({ roundClasses: ['round__app', 'variant-chess960'] });
    assert.equal(fischer.getSiteData('chessVariant'), 'chess960');
});

test('Lichess isMutationNewMove triggers immediately on piece/last-move mutations and ignores ghost previews', () => {
    const h = createLichessHarness();
    const pieceNode = makePiece({ classes: ['white', 'pawn'] });
    const ghostNode = makePiece({ classes: ['white', 'pawn', 'ghost'] });
    const lastMoveSq = { nodeType: 1, tagName: 'SQUARE', classList: makeClassList(['last-move']) };

    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: pieceNode }] }), true);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ addedNodes: [lastMoveSq] }] }), true);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: ghostNode }] }), false);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{}, {}, {}] }), true);
});

test('getFen sanitizes mismatched en-passant targets and invalid clocks; validity defers transitions and missing-king frames', async () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

    const fn = new Function('startFen', `
        const domain = 'lichess.org';
        ${component}
        ${['getBoardChangesObjTemplate', 'getFenPieceColor', 'getGameStateObjTemplate', 'getFen',
            'inferCastlingRightsFromFen', 'seedLostCastlingRights', 'updateGameState',
            'determineBoardPositionValidity', 'isPawnOnPromotionSquareFen',
            'removeTakeback', 'markRejectedFen', 'clearRejectedFenStreak'].map(declaration).join('\n')}
        const parser = new BoardChangeParser({ getBoardChangesObjTemplate, getFenPieceColor });
        const boardChangeParser = parser;
        const getBoardChanges = (before, after, turn, context = {}) => parser.getBoardChanges(before, after, turn, context);
        const basic = fen => fen.split(' ')[0];
        let snapshot = basic(startFen), pageTurn = 'w', transition = false;
        let lastAllowedFen = snapshot, lastRejectedFen = '', rejectedFenStreak = new Set(), history = [];
        const MAX_CONSECUTIVE_REJECTED_FENS = 5, UNRESOLVED_POSITION_SETTLE_MS = 500;
        let unresolvedPosition = null;
        let gameState = getGameStateObjTemplate();
        const gameStateHistory = { get: () => history, set: v => { history = v || []; } };
        const lastBoardRanks = 8, lastBoardFiles = 8;
        const getBoardMatrix = () => [];
        const getBasicFen = () => snapshot;
        const getPieceAmount = () => (snapshot.match(/[a-z]/gi) || []).length;
        const chessBoardElem = { isConnected: true };
        const getBoardElem = () => chessBoardElem;
        const checkBoardOrientationChange = async () => {};
        const defaultPosBasicFens = [basic(startFen)];
        let clearVisualCalls = 0;
        const clearVisuals = () => { clearVisualCalls++; };
        const restartInstanceWithCurrentFen = async () => {};
        const published = [];
        const processBoardPosition = async () => { published.push(structuredClone(gameState)); };
        const getSiteData = key => {
            if(key === 'turn') return pageTurn;
            if(key === 'hasBoardTransition') return transition;
            if(key === 'chessVariant') return 'chess';
            return null;
        };
        updateGameState(snapshot, getBoardChanges(snapshot, snapshot), true, 'w');
        return {
            getFen,
            async observe(fen, turn, isTransition = false) {
                snapshot = basic(fen);
                pageTurn = turn;
                transition = isTransition;
                await determineBoardPositionValidity();
            },
            state: () => ({ published, clearVisualCalls, lastAllowedFen })
        };
    `);

    const h = fn(startFen);

    // Mismatched EP target (e3 on White's turn) and negative/zero clocks are sanitized.
    const sanitized = h.getFen(false, 'w', startFen.split(' ')[0], {
        castlingRights: '',
        enPassantTarget: 'e3',
        halfmoveClock: -4,
        fullmoveNumber: 0
    });
    assert.equal(sanitized, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1');

    // Mid-animation transition is deferred without clearing visuals or publishing.
    await h.observe(afterE4, 'b', true);
    assert.equal(h.state().published.length, 0);
    assert.equal(h.state().clearVisualCalls, 0);

    // Transient frame missing White's king is ignored without corrupting history.
    await h.observe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQ1BNR b kq - 0 1', 'b', false);
    assert.equal(h.state().published.length, 0);
    assert.equal(h.state().clearVisualCalls, 0);

    // Once settled with both kings present, the real move commits cleanly.
    await h.observe(afterE4, 'b', false);
    assert.equal(h.state().published.length, 1);
    assert.equal(h.state().lastAllowedFen, afterE4.split(' ')[0]);
});

test('MaiaEngine recovers cleanly from transient invalid FENs in position and go', async () => {
    // Load MaiaEngine with a lightweight stubbed Maia backend (no WASM/ONNX binary needed).
    const { parseGo, parsePosition } = await import('../app/assets/engines/Maia3/utils.js');
    const { maiaValueToCp, scoreMaiaCandidates } = await import('../app/assets/engines/maiaEvaluation.js');

    const body = maiaEngineSource
        .replace(/^import .*;$/gm, '')
        .replaceAll('import.meta.url', "'https://example.invalid/'")
        .replace(/export default MaiaEngine;\s*$/, 'return MaiaEngine;');
    const createEngineClass = new Function('Maia', 'parseGo', 'parsePosition', 'Chess', 'maiaValueToCp', 'scoreMaiaCandidates', body);

    let failOnceWithInvalidFen = true;
    class StubMaia {
        constructor({ setStatus }) { setStatus('ready'); }
        async downloadModel() {}
        async evaluateMaia3(fen) {
            if(failOnceWithInvalidFen) {
                failOnceWithInvalidFen = false;
                throw new Error('Invalid Maia 3 FEN.');
            }
            return { policy: { e2e4: 0.65, d2d4: 0.35 }, value: 0.55 };
        }
    }

    const MaiaEngine = createEngineClass(StubMaia, parseGo, parsePosition, Chess, maiaValueToCp, scoreMaiaCandidates);
    const outputs = [];
    const engine = new MaiaEngine({ onMessage: msg => outputs.push(msg) });

    // 1. Transient invalid position during parsePosition must not throw; go emits bestmove (none).
    await engine.uci('position fen 8/8/8/8/8/8/8/8 w - - 0 1 moves e2e4');
    await engine.uci('go depth 1');
    assert.equal(outputs.at(-1), 'bestmove (none)');

    // 2. Valid position whose evaluate() throws "Invalid Maia 3 FEN." still emits bestmove (none).
    await engine.uci('position startpos');
    await engine.uci('go depth 1');
    assert.equal(outputs.at(-1), 'bestmove (none)');

    // 3. Subsequent valid search works normally with zero worker restart needed.
    await engine.uci('position startpos');
    await engine.uci('go depth 1');
    assert.equal(outputs.at(-1), 'bestmove e2e4');
});
