import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../acas.user.js', import.meta.url), 'utf8');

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

const chessComStart = source.indexOf("addSupportedChessSite('chess.com', {");
const chessComEnd = source.indexOf("\naddSupportedChessSite('lichess.org'", chessComStart);
assert.ok(chessComStart >= 0 && chessComEnd > chessComStart);

function makeClassList(names = []) {
    const set = new Set(names);
    return {
        contains: name => set.has(name),
        [Symbol.iterator]: () => set.values(),
        toString: () => [...set].join(' ')
    };
}

function makeWebGLBoard({
    classes = ['board', 'board-webgl-2d'],
    game = null,
    wrappedGame = null,
    domPieces = [],
    rect = { x: 100, y: 50, width: 400, height: 400 }
} = {}) {
    return {
        isConnected: true,
        className: classes.join(' '),
        classList: makeClassList(classes),
        game,
        wrappedJSObject: wrappedGame ? { game: wrappedGame } : undefined,
        querySelector: selector => selector === '.piece' ? (domPieces[0] || null) : null,
        querySelectorAll: selector => selector === '.piece' ? domPieces : [],
        getBoundingClientRect: () => rect,
        addEventListener() {}
    };
}

function makeGame({
    fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn = 1,
    playingAs = 1,
    flipped = false,
    lastMove = null
} = {}) {
    return {
        getFEN: () => fen,
        getTurn: () => turn,
        getPlayingAs: () => playingAs,
        getOptions: () => ({ flipped }),
        getLastMove: () => lastMove
    };
}

function createWebGLHarness({ board = null, allBoards = null, unsafeDocBoards = null, pathname = '/game/live/123' } = {}) {
    const fn = new Function('board', 'allBoards', 'unsafeDocBoards', 'pathname', `
        const domain = 'chess.com';
        const supportedSites = {};
        let chessBoardElem = board;
        let lastBoardRanks = 8, lastBoardFiles = 8, lastBoardOrientation = 'w', lastBoardMatrix = null, lastPieceSize = null;
        const window = { location: { pathname, href: 'https://www.chess.com' + pathname }, addEventListener() {} };
        const document = {
            querySelector(selector) {
                if(selector.includes('wc-chess-board') || selector.includes('#board-layout-chessboard')) return board;
                return null;
            },
            querySelectorAll(selector) {
                if(selector.includes('wc-chess-board') || selector.includes('#board-layout-chessboard'))
                    return allBoards ?? (board ? [board] : []);
                return [];
            }
        };
        const unsafeWindow = unsafeDocBoards ? {
            document: {
                querySelectorAll: () => unsafeDocBoards
            }
        } : undefined;
        const recordDevTaskError = () => {};
        ${model}
        ${['getSiteData', 'addSupportedChessSite', 'getBoardElem', 'getPieceElem', 'getPieceElemFen',
            'getPieceElemCoords', 'getBoardDimensions', 'getBoardOrientation', 'getPlayerColor',
            'getBoardMatrix', 'getBasicFen', 'squeezeEmptySquares', 'getElementSize',
            'chessCoordinatesToIndex', 'chessCoordinatesToDomIndex', 'fenCoordArrToDomCoord',
            'getChessComGame', 'parseFenToVirtualPieces'].map(declaration).join('\n')}
        ${source.slice(chessComStart, chessComEnd)}
        return {
            adapter: supportedSites['chess.com'],
            getChessComGame,
            parseFenToVirtualPieces,
            getPieceElem,
            getBoardMatrix,
            getBasicFen,
            getBoardOrientation,
            getPlayerColor,
            fenCoordArrToDomCoord,
            getSiteData
        };
    `);
    return fn(board, allBoards, unsafeDocBoards, pathname);
}

test('WebGL boards roundtrip FEN positions and metadata without DOM .piece nodes', () => {
    const positions = [
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4',
        '8/1P4k1/8/8/8/8/6p1/6K1 w - - 0 52'
    ];

    for(const boardClass of ['board-webgl-2d', 'board-webgl-3d']) {
        for(const fen of positions) {
            const game = makeGame({
                fen,
                turn: fen.split(' ')[1] === 'w' ? 1 : 2,
                playingAs: 2,
                flipped: true,
                lastMove: { from: 'e2', to: 'e4', ply: 7 }
            });
            const board = makeWebGLBoard({ classes: ['board', boardClass], game });
            const h = createWebGLHarness({ board });

            assert.equal(h.getBasicFen(), fen.split(' ')[0]);
            assert.equal(h.getBoardOrientation(), 'b');
            assert.equal(h.getPlayerColor(), 'b');
            assert.equal(h.getSiteData('turn'), fen.split(' ')[1]);
            assert.equal(h.getSiteData('ply'), 7);
            assert.deepEqual(h.getSiteData('lastMoveSquares'), ['e2', 'e4']);
            assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{}, {}, {}] }), false);
        }
    }
});

test('parseFenToVirtualPieces rejects empty and malformed FEN strings', () => {
    const h = createWebGLHarness({ board: makeWebGLBoard() });

    assert.equal(h.parseFenToVirtualPieces(null), null);
    assert.equal(h.parseFenToVirtualPieces(''), null);
    assert.equal(h.parseFenToVirtualPieces('8/8/8/8/8/8/8/8 w - - 0 1'), null);
    assert.equal(h.parseFenToVirtualPieces('8/8/8/8/8/8/8 w - - 0 1'), null);
    assert.equal(h.parseFenToVirtualPieces('9/8/8/8/8/8/8/8 w - - 0 1'), null);
    assert.equal(h.parseFenToVirtualPieces('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNX w - - 0 1'), null);
});

test('getChessComGame resolves wrappedJSObject and skips wrapper elements lacking .game', () => {
    const targetFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const realGame = makeGame({ fen: targetFen, turn: 2 });
    const wrapperWithoutGame = makeWebGLBoard({ game: null });
    const realBoard = makeWebGLBoard({ wrappedGame: realGame });

    const h = createWebGLHarness({
        board: wrapperWithoutGame,
        allBoards: [wrapperWithoutGame, realBoard]
    });

    assert.equal(h.getChessComGame(), realGame);
    assert.equal(h.getBasicFen(), targetFen.split(' ')[0]);
});

test('classic DOM .piece nodes still take precedence when present', () => {
    const domPiece = {
        nodeType: 1,
        classList: makeClassList(['piece', 'wp', 'square-54'])
    };
    const staleGame = makeGame({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1' });
    const board = makeWebGLBoard({ classes: ['board'], game: staleGame, domPieces: [domPiece] });
    const h = createWebGLHarness({ board });

    assert.equal(h.getPieceElem(), domPiece);
    assert.equal(h.getBasicFen(), '8/8/8/8/4P3/8/8/8');
});

test('fenCoordArrToDomCoord falls back to board rect / dimensions for virtual WebGL pieces', () => {
    const whiteBoard = makeWebGLBoard({
        game: makeGame({ flipped: false }),
        rect: { x: 100, y: 50, width: 400, height: 400 }
    });
    const whiteH = createWebGLHarness({ board: whiteBoard });
    // Square size = 50x50; a1 = bottom-left (125, 425), h8 = top-right (475, 75)
    assert.deepEqual(whiteH.fenCoordArrToDomCoord(['a1', 'h8']), [[125, 425], [475, 75]]);

    const blackBoard = makeWebGLBoard({
        game: makeGame({ flipped: true }),
        rect: { x: 100, y: 50, width: 400, height: 400 }
    });
    const blackH = createWebGLHarness({ board: blackBoard });
    // Flipped: a1 = top-right (475, 75), h8 = bottom-left (125, 425)
    assert.deepEqual(blackH.fenCoordArrToDomCoord(['a1', 'h8']), [[475, 75], [125, 425]]);
});

test('observeNewMoves skips MutationObserver and polls at 25ms on WebGL boards, keeping DOM boards at 250ms', () => {
    function runObserve(classes) {
        const intervals = [];
        const callbacks = [];
        const observers = [];
        const fn = new Function('classes', 'intervals', 'callbacks', 'observers', `
            const domain = 'chess.com';
            const chessBoardElem = { isConnected: true, classList: { contains: c => classes.includes(c) } };
            let boardObserver = null, dumbBoardObservingInterval = null;
            let isUserMouseDown = true, lastBoardOrientation = 'w', lastMutationObservationDate = 0;
            let pollChecks = 0;
            const setInterval = (cb, ms) => { intervals.push(ms); callbacks.push(cb); return intervals.length; };
            const clearInterval = () => {};
            const runUserscriptTask = cb => cb();
            const determineBoardPositionValidity = async () => { pollChecks++; };
            const getBoardOrientation = () => 'w';
            const checkBoardOrientationChange = async () => {};
            const getBoardState = () => ({});
            const CommLink = { commands: { updateBoardFen: async () => {} } };
            const isMutationNewMove = () => false;
            const recordDevTaskError = () => {};
            class MutationObserver {
                constructor(cb) { this.cb = cb; observers.push(this); }
                observe(el, opts) { this.el = el; this.opts = opts; }
                disconnect() {}
            }
            ${declaration('observeNewMoves')}
            observeNewMoves();
            callbacks[0]();
            return { boardObserver, pollChecks };
        `);
        const res = fn(classes, intervals, callbacks, observers);
        return { intervals, observerCount: observers.length, boardObserver: res.boardObserver, pollChecksDuringDrag: res.pollChecks };
    }

    const arcade = runObserve(['board', 'board-webgl-2d']);
    assert.deepEqual(arcade.intervals, [25]);
    assert.equal(arcade.observerCount, 0);
    assert.equal(arcade.boardObserver, null);
    assert.equal(arcade.pollChecksDuringDrag, 1);

    const webgl3d = runObserve(['board', 'board-webgl-3d']);
    assert.deepEqual(webgl3d.intervals, [25]);
    assert.equal(webgl3d.observerCount, 0);
    assert.equal(webgl3d.pollChecksDuringDrag, 1);

    const classic = runObserve(['board']);
    assert.deepEqual(classic.intervals, [250]);
    assert.equal(classic.observerCount, 1);
    assert.notEqual(classic.boardObserver, null);
    assert.equal(classic.pollChecksDuringDrag, 0);
});

test('initializeIfSiteReady waits for WebGL game.getFEN() instead of booting on an empty board', () => {
    const board = makeWebGLBoard({ classes: ['board', 'board-webgl-2d'], game: null });
    const fn = new Function('board', `
        const domain = 'chess.com';
        let chessBoardElem = null, boardObserver = null, dumbBoardObservingInterval = null;
        let keepAliveLoop = null, backendReadyLoop = null, lastAllowedFen = '', lastBoardMatrix = null;
        let isUserMouseDown = false, windowPointerResetBound = false, started = 0;
        const gameState = { fen: { basic: '' } };
        const blacklistedURLs = [];
        const window = { location: { href: 'https://www.chess.com/analysis' }, addEventListener() {} };
        const getBoardElem = () => board;
        const clearRejectedFenStreak = () => {};
        const startWhenBackendReady = () => { started++; };
        ${declaration('getChessComGame')}
        ${declaration('parseFenToVirtualPieces')}
        const getPieceElem = () => parseFenToVirtualPieces(getChessComGame()?.getFEN?.())?.[0] || null;
        ${declaration('initializeIfSiteReady')}
        initializeIfSiteReady();
        const beforeHydrate = started;
        board.game = { getFEN: () => 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' };
        initializeIfSiteReady();
        const afterHydrate = started;
        return { beforeHydrate, afterHydrate };
    `);

    const { beforeHydrate, afterHydrate } = fn(board);
    assert.equal(beforeHydrate, 0);
    assert.equal(afterHydrate, 1);
});
