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
    transform = [0, 0],
    visibility = 'visible'
} = {}) {
    return {
        nodeType: 1,
        tagName: 'PIECE',
        classList: makeClassList(classes),
        cgKey,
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
    orientation = 'w',
    pocket = null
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

    const fn = new Function('board', 'orientation', 'pocketValue', `
        const domain = 'lichess.org';
        const supportedSites = {};
        const pieceNameToFen = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
        let chessBoardElem = board;
        let lastBoardRanks = 8, lastBoardFiles = 8, lastBoardOrientation = orientation;
        const window = { location: { pathname: '/abc12345' } };
        const document = {
            querySelector: sel => sel.includes('cg-board') ? board : null
        };
        const getChessgroundPocket = () => pocketValue;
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
    return fn(board, orientation, pocket);
}

test('Lichess adapter and Chessground coordinate parsing never reference wrappedJSObject', () => {
    assert.equal(source.slice(lichessStart, lichessEnd).includes('wrappedJSObject'), false);
    assert.equal(declaration('getChessgroundCoordsFromPiece').includes('wrappedJSObject'), false);
});

test('Lichess pieceElem ignores .ghost, .fading, and hidden pieces; lastMoveSquares ignores hidden squares', () => {
    const active = makePiece({ classes: ['white', 'knight'], transform: [250, 250] });
    const fading = makePiece({ classes: ['black', 'pawn', 'fading'], transform: [200, 150] });
    const ghost = makePiece({ classes: ['white', 'knight', 'ghost'], transform: [300, 150] });
    const hidden = makePiece({ classes: ['black', 'queen'], transform: [150, 0], visibility: 'hidden' });
    const lastMoves = [
        { nodeType: 1, style: { visibility: 'visible' }, _transform: [300, 350] },
        { nodeType: 1, style: { visibility: 'visible' }, _transform: [250, 250] },
        { nodeType: 1, style: { visibility: 'hidden' }, _transform: [200, 300] }
    ];

    const h = createLichessHarness({ pieces: [active, fading, ghost, hidden], lastMoves });
    assert.deepEqual(h.getPieceElem(true), [active]);
    assert.deepEqual(h.getSiteData('lastMoveSquares'), ['g1', 'f3']);
});

test('hasBoardTransition defers .anim, .dragging, and mid-flight transforms while settling subpixel zoom drift', () => {
    const animPiece = makePiece({ classes: ['white', 'pawn', 'anim'], transform: [200, 275] });
    const settled = makePiece({ classes: ['black', 'king'], transform: [200, 0] });
    assert.equal(createLichessHarness({ pieces: [animPiece, settled] }).getSiteData('hasBoardTransition'), true);

    const draggingPiece = makePiece({ classes: ['white', 'queen', 'dragging'], transform: [150, 250] });
    assert.equal(createLichessHarness({ pieces: [draggingPiece, settled] }).getSiteData('hasBoardTransition'), true);

    // Mid-flight unaligned transform without .anim class still defers when board has positive geometry.
    const unaligned = makePiece({ classes: ['white', 'pawn'], transform: [200, 275] });
    assert.equal(createLichessHarness({ pieces: [unaligned, settled] }).getSiteData('hasBoardTransition'), true);

    // Subpixel zoom drift (within 6% tolerance) settles cleanly.
    const subpixelSettled = makePiece({ classes: ['white', 'pawn'], transform: [201.8, 251.5] });
    assert.equal(createLichessHarness({ pieces: [subpixelSettled, settled] }).getSiteData('hasBoardTransition'), false);

    // Unstyled/0x0 board (e.g. hidden tab or minimal DOM fixture) does not lock in transition.
    assert.equal(
        createLichessHarness({ pieces: [unaligned, settled], boardRect: { width: 0, height: 0 } })
            .getSiteData('hasBoardTransition'),
        false
    );
});

test('Lichess ply fallback reads replay button data-ply, rejects inconsistent button states, and supports analysis hash', () => {
    const liveButtons = [
        makeButton('0', false),
        makeButton('11', false),
        makeButton('-', true),
        makeButton('-', true)
    ];
    assert.equal(createLichessHarness({ buttons: liveButtons }).getSiteData('ply'), 12);

    const browsedButtons = [
        makeButton('0', false),
        makeButton('4', false),
        makeButton('6', false),
        makeButton('12', false)
    ];
    assert.equal(createLichessHarness({ buttons: browsedButtons }).getSiteData('ply'), 5);

    const inconsistentButtons = [
        makeButton('-', true),
        makeButton('-', false),
        makeButton('1', false),
        makeButton('10', false)
    ];
    assert.equal(createLichessHarness({ buttons: inconsistentButtons }).getSiteData('ply'), null);

    assert.equal(createLichessHarness({ analysisHref: '/abc12345#24' }).getSiteData('ply'), 24);
});

test('Lichess chessVariant reads .round__app.variant-* and pieceElemFen restricts ~ to Crazyhouse', () => {
    const promotedQueen = makePiece({ classes: ['white', 'queen', 'promoted'] });
    const std = createLichessHarness({ roundClasses: ['round__app', 'variant-standard'] });
    assert.equal(std.getSiteData('chessVariant'), 'chess');
    assert.equal(std.getPieceElemFen(promotedQueen), 'Q');

    const zh = createLichessHarness({ roundClasses: ['round__app', 'variant-crazyhouse'] });
    assert.equal(zh.getSiteData('chessVariant'), 'crazyhouse');
    assert.equal(zh.getPieceElemFen(promotedQueen), 'Q~');

    // Crazyhouse analysis board (no .round__app variant class, but pocket exists) still keeps ~.
    const zhAnalysis = createLichessHarness({ roundClasses: ['analyse__board'], pocket: '[P]' });
    assert.equal(zhAnalysis.getPieceElemFen(promotedQueen), 'Q~');

    const fischer = createLichessHarness({ roundClasses: ['round__app', 'variant-chess960'] });
    assert.equal(fischer.getSiteData('chessVariant'), 'chess960');
});

test('Lichess isMutationNewMove triggers immediately on settled piece/last-move mutations and skips ghost, fading, and dragging churn', () => {
    const h = createLichessHarness();
    const pieceNode = makePiece({ classes: ['white', 'pawn'] });
    const ghostNode = makePiece({ classes: ['white', 'pawn', 'ghost'] });
    const fadingNode = makePiece({ classes: ['black', 'pawn', 'fading'] });
    const draggingNode = makePiece({ classes: ['white', 'pawn', 'dragging'] });
    const lastMoveSq = { nodeType: 1, tagName: 'SQUARE', classList: makeClassList(['last-move']) };

    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: pieceNode }] }), true);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ addedNodes: [lastMoveSq] }] }), true);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: ghostNode }] }), false);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: fadingNode }] }), false);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{ target: draggingNode }] }), false);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: [{}, {}, {}] }), true);
    assert.equal(h.getSiteData('isMutationNewMove', { mutationArr: null }), false);
});

test('getFen sanitizes mismatched EP targets and clocks while preserving non-8x8 variant EP squares', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const fn = new Function(`
        let lastBoardRanks = 8, lastBoardFiles = 8;
        const getBoardMatrix = () => [];
        const getBasicFen = () => '';
        const getSiteData = () => null;
        const gameState = {};
        ${declaration('getFen')}
        return {
            getFen,
            setDims(r, f) { lastBoardRanks = r; lastBoardFiles = f; }
        };
    `);
    const h = fn();

    assert.equal(
        h.getFen(false, 'w', startFen.split(' ')[0], {
            castlingRights: '',
            enPassantTarget: 'e3',
            halfmoveClock: -4,
            fullmoveNumber: 0
        }),
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1'
    );

    assert.equal(
        h.getFen(false, 'b', startFen.split(' ')[0], {
            castlingRights: 'KQkq',
            enPassantTarget: 'e3',
            halfmoveClock: 2.9,
            fullmoveNumber: 3.7
        }),
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq e3 2 3'
    );

    h.setDims(10, 8);
    assert.equal(
        h.getFen(false, 'b', '10/10/10/10/10/10/10/10', {
            castlingRights: '-',
            enPassantTarget: 'i3',
            halfmoveClock: 0,
            fullmoveNumber: 1
        }),
        '10/10/10/10/10/10/10/10 b - i3 0 1'
    );
});

test('determineBoardPositionValidity defers transitions and missing-king frames without freezing Horde or Antichess', async t => {
    let now = 10000;
    t.mock.method(Date, 'now', () => now);

    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

    function makeValidityHarness(initialFen, initialVariant = 'chess') {
        const fn = new Function('initialFen', 'initialVariant', `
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
            let snapshot = basic(initialFen), pageTurn = initialFen.split(' ')[1], transition = false, variant = initialVariant;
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
            const defaultPosBasicFens = [basic(initialFen)];
            let clearVisualCalls = 0;
            const clearVisuals = () => { clearVisualCalls++; };
            const restartInstanceWithCurrentFen = async () => {};
            const published = [];
            const processBoardPosition = async () => { published.push(structuredClone(gameState)); };
            const getSiteData = key => {
                if(key === 'turn') return pageTurn;
                if(key === 'hasBoardTransition') return transition;
                if(key === 'chessVariant') return variant;
                return null;
            };
            updateGameState(snapshot, getBoardChanges(snapshot, snapshot), true, pageTurn);
            return {
                async observe(fen, turn, isTransition = false) {
                    snapshot = basic(fen);
                    pageTurn = turn;
                    transition = isTransition;
                    await determineBoardPositionValidity();
                },
                state: () => ({ published, clearVisualCalls, lastAllowedFen })
            };
        `);
        return fn(initialFen, initialVariant);
    }

    // Standard chess: transition & transient missing king are ignored cleanly.
    const std = makeValidityHarness(startFen, 'chess');
    await std.observe(afterE4, 'b', true);
    assert.equal(std.state().published.length, 0);
    assert.equal(std.state().clearVisualCalls, 0);

    await std.observe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQ1BNR b kq - 0 1', 'b', false);
    assert.equal(std.state().published.length, 0);
    assert.equal(std.state().clearVisualCalls, 0);

    await std.observe(afterE4, 'b', false);
    assert.equal(std.state().published.length, 1);
    assert.equal(std.state().lastAllowedFen, afterE4.split(' ')[0]);

    // Horde without variant metadata (e.g. analysis board): White has no king and must still work immediately.
    const hordeStart = 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1';
    const hordeNext = 'rnbqkbnr/pppppppp/1P6/2P2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP b kq - 0 1';
    const horde = makeValidityHarness(hordeStart, null);
    await horde.observe(hordeNext, 'b', false);
    assert.equal(horde.state().published.length, 1);
    assert.equal(horde.state().lastAllowedFen, hordeNext.split(' ')[0]);

    // Unknown variant starting with both kings: transient missing king defers, but persistent kingless position settles after 500ms.
    const unknown = makeValidityHarness('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1', null);
    await unknown.observe('4Q3/8/8/8/8/8/8/4K3 b - - 0 1', 'b', false);
    assert.equal(unknown.state().published.length, 0);
    now += 600;
    await unknown.observe('4Q3/8/8/8/8/8/8/4K3 b - - 0 1', 'b', false);
    assert.equal(unknown.state().published.length, 1);
});

test('MaiaEngine recovers cleanly from transient invalid FENs in position and go', async () => {
    const { parseGo, parsePosition } = await import('../app/assets/engines/Maia3/utils.js');
    const { maiaValueToCp, scoreMaiaCandidates } = await import('../app/assets/engines/maiaEvaluation.js');

    const body = maiaEngineSource
        .replace(/^import .*;$/gm, '')
        .replaceAll('import.meta.url', "'https://example.invalid/'")
        .replace(/export default MaiaEngine;\s*$/, 'return MaiaEngine;');
    const createEngineClass = new Function('Maia', 'parseGo', 'parsePosition', 'Chess', 'maiaValueToCp', 'scoreMaiaCandidates', 'console', body);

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

    const silentConsole = { log() {}, warn() {}, error() {} };
    const MaiaEngine = createEngineClass(StubMaia, parseGo, parsePosition, Chess, maiaValueToCp, scoreMaiaCandidates, silentConsole);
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
