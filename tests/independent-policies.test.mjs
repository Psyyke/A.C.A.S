import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { analysisPosition, normalizeEngineSettings } from '../appServer/backend/independentSettings.js';
import { normalizeOverlay } from '../appServer/backend/screenOverlayProtocol.js';
import { ScreenGame, CLASSES, expandPlacement } from '../app/assets/js/screenBoard/game.js';

const hooks = registerHooks({ resolve(specifier, context, next) {
    if(specifier === 'electron') return { url: 'data:text/javascript,export const app = { isPackaged: false };', shortCircuit: true };
    return next(specifier, context);
} });
const { arrangeMoves, moveShapes, futureLines, screenRoots, screenMoveFits, evaluationBar, confirmedGameResult, recoverScreenMove, screenEnginePosition } = await import('../appServer/backend/independentPicks.js');
const { Chess } = await import('../app/assets/engines/libraries/chessjs/chess.js');
hooks.deregister();
const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('native history commands replay verified moves, repetitions and special moves without inventing gaps', t => {
    const warnings = [];
    t.mock.method(console, 'warn', (...args) => warnings.push(args));
    for(const [initial, moves] of [
        [start, ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']],
        [start, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O']],
        [start, ['e4', 'a6', 'e5', 'd5', 'exd6']],
        ['7k/P7/8/8/8/8/8/7K w - - 0 42', ['a8=N']]
    ]) {
        const board = new Chess(initial), history = [[board.fen()]], codes = [];
        for(const san of moves) {
            const move = board.move(san);
            codes.push(move.from + move.to + (move.promotion || ''));
            history.push([board.fen(), move.from, move.to, move.promotion || null, null]);
        }
        const fen = board.fen(), state = [1, 0, 'w', 'w', board.turn(), fen, history];
        assert.equal(screenEnginePosition(state, fen, 'chess', true), `position fen ${initial} moves ${codes.join(' ')}`);
        assert.equal(screenEnginePosition(state, fen, 'chess', false), `position fen ${fen}`);
        assert.equal(screenEnginePosition(state, fen, 'chess960', true), `position fen ${fen}`);
        const changedTurn = fen.replace(` ${board.turn()} `, board.turn() === 'w' ? ' b ' : ' w ');
        assert.equal(screenEnginePosition(state, changedTurn, 'chess', true), `position fen ${changedTurn}`);
        const broken = structuredClone(state);
        broken[6].splice(1, 1);
        assert.equal(screenEnginePosition(broken, fen, 'chess', true), `position fen ${fen}`);
        const incomplete = structuredClone(state);
        incomplete[6].at(-1)[6] = true;
        assert.equal(screenEnginePosition(incomplete, fen, 'chess', true), `position fen ${fen}`);
    }
    assert.ok(warnings.length >= 4, 'unusable history must be reported rather than silently discarded');
});

test('reader resyncs recover only legal single moves and their clocks, including castles and promotions', () => {
    const state = (fen, turn = fen.split(' ')[1]) => [1, 0, 'w', 'w', turn, fen, [[fen]]];
    const resetClock = fen => fen.replace(/\d+$/, '1');
    const board = new Chess(start);
    board.move('e4');
    const black = board.fen();
    for(const [base, code] of [
        [start, 'e4'], [black, 'e5'],
        ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 7', 'O-O'],
        ['7k/P7/8/8/8/8/8/7K w - - 0 42', 'a8=Q']
    ]) {
        const chess = new Chess(base);
        const move = chess.move(code);
        const observed = state(resetClock(chess.fen()));
        const recovered = recoverScreenMove(state(base), observed, 'chess');
        assert.equal(recovered.fen, chess.fen());
        assert.equal(recovered.from + recovered.to, move.from + move.to);
        assert.equal(recovered.promotion, move.promotion || null);
        observed[4] = chess.turn() === 'w' ? 'b' : 'w';
        assert.equal(recoverScreenMove(state(base), observed, 'chess'), null, 'a proven conflicting turn rejects the match');
    }
    board.move('e5');
    const guessed = black.replace(' b ', ' w ');
    assert.equal(recoverScreenMove(state(guessed, null), state(resetClock(board.fen()), null), 'chess', false).fen,
        board.fen(), 'an unknown previous turn can be proved by the move');
    assert.equal(recoverScreenMove(state(start), state(board.fen()), 'chess'), null,
        'do not invent a single move for a multi-move seek or unrelated diagram');
    const wide = '5k4/10/10/10/10/10/10/A4K4 w - - 0 7';
    const next = '5k4/10/10/10/10/1A8/10/5K4 b - - 1 7';
    assert.equal(recoverScreenMove(state(wide), state(resetClock(next), null), 'capablanca').fen, next);
});

test('result detection requires observed legal checkmate, never an advantage, seek or incomplete history', () => {
    const positions = (fen, moves) => {
        const board = new Chess(fen), history = [[board.fen(), null, null, null, null]];
        const state = () => [1, history.length, 'w', 'w', board.turn(), board.fen(), history.map(entry => [...entry])];
        const states = [state()];
        for(const code of moves) {
            const move = board.move(code);
            assert.ok(move);
            history.push([board.fen(), move.from, move.to, move.promotion || null, null]);
            states.push(state());
        }
        return states;
    };
    const game = positions(start, ['f3', 'e5', 'g4', 'Qh4#']), before = game[3], mate = game[4];
    assert.equal(confirmedGameResult(before, mate, 'move', 'w'), 'loss');
    assert.equal(confirmedGameResult(before, mate, 'move', 'b'), 'win');
    assert.equal(confirmedGameResult(game[2], mate, 'move', 'w'), 'loss', 'missed frames can contain proved moves');
    assert.equal(confirmedGameResult(game[2], before, 'move', 'w'), null, 'an advantage is not a result');
    for(const event of ['new', 'resync', 'rewind', 'resume'])
        assert.equal(confirmedGameResult(before, mate, event, 'w'), null);
    for(const change of [
        state => { state[4] = null; },
        state => { state[2] = 'b'; },
        state => { state[6] = []; },
        state => { state[6].at(-1)[1] = 'a8'; },
        state => { state[6].at(-1)[6] = true; },
        state => { state[6][0][0] = before[5]; }
    ]) {
        const unproven = structuredClone(mate);
        change(unproven);
        assert.equal(confirmedGameResult(before, unproven, 'move', 'w'), null);
    }
    assert.equal(confirmedGameResult(null, mate, 'move', 'w'), null, 'a fresh mate diagram is not a played result');
    const stalemate = positions('7k/8/5KQ1/8/8/8/8/8 w - - 0 1', ['Qf7']);
    assert.equal(new Chess(stalemate[1][5]).in_stalemate(), true);
    assert.equal(confirmedGameResult(...stalemate, 'move', 'w'), null);
    const promotion = positions('7k/5P2/6K1/8/8/8/8/8 w - - 0 1', ['f8=Q#']);
    assert.equal(confirmedGameResult(...promotion, 'move', 'w'), 'win');
});

test('real screen-game histories produce the correct outcome on either board orientation', () => {
    for(const flipped of [false, true]) {
        let now = 1000;
        const reader = new ScreenGame({ now: () => now }), board = new Chess();
        const read = () => {
            const squares = expandPlacement(board.fen().split(' ')[0], 8, 8);
            if(flipped) squares.reverse();
            const probs = new Float32Array(64 * CLASSES.length).fill(0.03 / (CLASSES.length - 1));
            for(const [i, piece] of squares.entries())
                probs[i * CLASSES.length + CLASSES.indexOf(piece === '.' ? 'empty' : piece)] = 0.97;
            return probs;
        };
        assert.equal(reader.observe(read()).type, 'new');
        for(const code of ['f3', 'e5', 'g4', 'Qh4#']) {
            const previous = reader.state;
            board.move(code);
            now += 1000;
            const observed = reader.observe(read());
            assert.equal(observed.type, 'move');
            assert.equal(confirmedGameResult(previous, reader.state, observed.type, reader.bottom),
                code === 'Qh4#' ? flipped ? 'win' : 'loss' : null);
        }
    }
});

test('rendering opacity validates independently of arrow opacity and preserves existing defaults', () => {
    assert.equal(normalizeEngineSettings({ opacity: 35 }).renderingOpacity, 100);
    for(const renderingOpacity of [1, 40, 100]) {
        const settings = normalizeEngineSettings({ opacity: 35, renderingOpacity });
        assert.equal(settings.renderingOpacity, renderingOpacity);
        assert.equal(settings.opacity, 35);
    }
    for(const renderingOpacity of [0, 101, 2.5, '40', NaN])
        assert.equal(normalizeEngineSettings({ renderingOpacity }).renderingOpacity, 100);
});

test('zero arrow opacity produces no move shapes while positive opacity still draws hints', () => {
    const moves = [{ code: 'e2e4', kind: 'best', detail: 'full' }];
    const settings = normalizeEngineSettings({ opacity: 0 });
    assert.equal(settings.opacity, 0);
    for(const moveAsFilledSquares of [false, true]) {
        for(const detail of ['full', 'piece', 'destination']) {
            const hints = [{ ...moves[0], detail }];
            assert.deepEqual(moveShapes(hints, { ...settings, moveAsFilledSquares }), []);
            assert.ok(moveShapes(hints, { ...settings, opacity: 1, moveAsFilledSquares }).length > 0);
        }
    }
    assert.equal(settings.renderingOpacity, 100);
    assert.equal(normalizeEngineSettings({ opacity: -1 }).opacity, 50);
});

test('evaluation bars convert centipawns and mate from analyzed-side scores to White', () => {
    assert.equal(normalizeEngineSettings().evalBarSide, 'left');
    for(const side of ['left', 'right', 'top', 'bottom'])
        assert.equal(normalizeEngineSettings({ evalBarSide: side }).evalBarSide, side);
    assert.equal(normalizeEngineSettings({ evalBarSide: 'outside' }).evalBarSide, 'left');
    assert.equal(evaluationBar({ cp: 0 }, start, 40).whiteShare, 0.5);
    assert.equal(evaluationBar({ cp: 0 }, start, 40).opacity, 0.4);
    assert.ok(evaluationBar({ cp: 200 }, start, 100).whiteShare > 0.5);
    assert.ok(evaluationBar({ cp: 200 }, start.replace(' w ', ' b '), 100).whiteShare < 0.5);
    for(const [mate, color, expected] of [[3, 'w', 1], [-3, 'w', 0], [3, 'b', 0], [0, 'b', 1]]) {
        assert.equal(evaluationBar({ mate }, start.replace(' w ', ` ${color} `), 100).whiteShare, expected);
    }
    for(const score of [null, { cp: null, mate: null }, { cp: NaN }, { cp: Infinity }])
        assert.equal(evaluationBar(score, start, 100), null);
});

test('raw engine output settings accept only supported sides and remain opt-in', () => {
    assert.equal(normalizeEngineSettings().renderRawEngineOutput, false);
    for(const side of ['left', 'bottom', 'right']) {
        const settings = normalizeEngineSettings({ renderRawEngineOutput: true, rawEngineOutputSide: side });
        assert.equal(settings.renderRawEngineOutput, true);
        assert.equal(settings.rawEngineOutputSide, side);
    }
    for(const side of ['top', '', null, 1])
        assert.equal(normalizeEngineSettings({ rawEngineOutputSide: side }).rawEngineOutputSide, 'bottom');
});

test('turn policies select either color, filter the observed turn first, and discard foreign en passant', () => {
    const state = [1, 0, 'w', 'b', 'b', start.replace(' w ', ' b ').replace(' - ', ' e3 ')];
    for(const reverseSide of [false, true]) for(const alwaysMyTurn of [false, true])
        for(const onlyCalculateOwnTurn of [false, true]) {
            const policy = { reverseSide, alwaysMyTurn, onlyCalculateOwnTurn };
            const result = analysisPosition(state, policy), player = reverseSide ? 'b' : 'w';
            assert.equal(result.playerColor, player);
            assert.equal(result.allowed, !onlyCalculateOwnTurn || player === 'b');
            assert.equal(result.fen.split(' ')[1], alwaysMyTurn ? player : 'b');
            assert.equal(result.fen.split(' ')[3], alwaysMyTurn && player === 'w' ? '-' : 'e3');
        }
    assert.equal(state[5].split(' ')[1], 'b', 'policy does not mutate recognized board identity');
    const inCheck = '4k3/8/8/8/8/8/4R3/4K3 b - - 0 1';
    assert.ok(screenRoots(inCheck, 'chess').size);
    assert.equal(screenRoots(inCheck.replace(' b ', ' w '), 'chess').size, 0,
        'Always my turn cannot ask an engine to capture the other king');
    assert.equal(screenMoveFits(start, 'e2', 'e4'), true);
    assert.equal(screenMoveFits(start, 'e7', 'e5'), true, 'a guessed turn still lets the other side move');
    assert.equal(screenMoveFits(start, 'e2', 'e5'), false, 'an unreachable empty square plays nothing');
    assert.equal(screenMoveFits(start, 'e2', 'e7'), false, 'an enemy piece out of reach plays nothing');
    assert.equal(screenMoveFits('not a fen', 'e2', 'e4'), true, 'unreadable positions keep the old behavior');
});

test('own and enemy piece filters use the moving root piece, including promotion and compound pieces', async () => {
    const settings = normalizeEngineSettings();
    const lines = [{ code: 'e2e4', cp: 30 }, { code: 'g1f3', cp: 20 }];
    const arrange = (fen, lines, extra) => arrangeMoves({ lines, books: [], fen, settings: { ...settings, ...extra } });
    assert.deepEqual((await arrange(start, lines, { suggestPawn: false, playerColor: 'w' })).map(x => x.code), ['g1f3']);
    assert.deepEqual((await arrange(start, lines, { suggestEnemyPawn: false, playerColor: 'b' })).map(x => x.code), ['g1f3']);
    assert.equal((await arrange(start, lines, { suggestPawn: false, playerColor: 'b' })).length, 2);
    assert.equal((await arrange('7k/P7/8/8/8/8/8/7K w - - 0 1', [{ code: 'a7a8q', cp: 1 }],
        { suggestPawn: false })).length, 0, 'a queen promotion is still a pawn hint');
    assert.equal((await arrange('5k4/10/10/10/10/10/10/A4K4 w - - 0 1', [{ code: 'a1b3', cp: 1 }],
        { suggestOtherPieces: false })).length, 0);
    assert.equal((await arrange(start, lines, { hintDetail: 'captures', playerColor: 'w' })).length, 0);
    assert.equal((await arrange(start, lines, { hintDetail: 'captures', playerColor: 'b' })).length, 2,
        'web-app capture detail only restricts own pieces');
});

test('warning-only mode keeps scored warnings, ignores Funneling, and honors warning type switches', async () => {
    const settings = normalizeEngineSettings({ onlyShowWarningMoves: true, suggestions: 3, funnel: 'all' });
    const lines = [{ code: 'e2e4', mate: 3, cp: null }, { code: 'g1f3', mate: 4, cp: null },
        { code: 'd2d4', cp: 80, mate: null }];
    const get = extra => arrangeMoves({ lines, books: [{ code: 'b1c3' }], fen: start, settings: { ...settings, ...extra } });
    assert.deepEqual((await get()).map(({ code, kind }) => [code, kind]), [['d2d4', 'miss']]);
    assert.deepEqual(await get({ markMissMoves: false }), []);
    assert.deepEqual(await arrangeMoves({ lines: [{ code: 'e2e4', cp: 10 }], books: [], fen: start, settings }), [],
        'a single PV is never invented into a warning');
});

test('partial and filled-square hints produce valid native shapes without disclosing filtered moves', async () => {
    const settings = normalizeEngineSettings({ moveAsFilledSquares: true, hintDetail: 'piece' });
    const moves = await arrangeMoves({ lines: [{ code: 'e2e4', cp: 1 }], books: [], fen: start, settings });
    const partial = moveShapes(moves, settings);
    assert.deepEqual(partial.map(shape => [shape.type, shape.positions]), [['rectangle', 'e2']]);
    const filled = moveShapes([{ code: 'e2e4', kind: 'best', detail: 'full' }], settings);
    assert.deepEqual(filled.map(shape => shape.positions), ['e2', 'e4']);
    const arrows = moveShapes([{ code: 'g1f3', kind: 'best', detail: 'full' }], { ...settings, moveAsFilledSquares: false });
    for(const shapes of [partial, filled, arrows]) {
        assert.equal(new Set(shapes.map(shape => shape.id)).size, shapes.length);
        const snapshot = normalizeOverlay({ instanceId: 'independent', visible: true, shapes, orientation: 'w', dimensions: [8, 8],
            geometry: { browser: 'capture', readerId: 'fixture', innerWidth: 1920, innerHeight: 1080,
                rect: { left: 100, top: 100, width: 512, height: 512 } } });
        assert.equal(snapshot.shapes.length, shapes.length, 'both alpha and dither use the same validated descriptors');
    }
});

test('future moves draw the reply and our next move from each line without duplicates or filtered moves', async () => {
    const settings = normalizeEngineSettings({ showFutureMoves: true });
    const lines = [{ code: 'e2e4', cp: 30, pv: ['e2e4', 'e7e5', 'g1f3'] }, { code: 'g1f3', cp: 20, pv: ['g1f3', 'd7d5', 'd2d4'] }];
    const moves = await arrangeMoves({ lines, books: [], fen: start, settings: { ...settings, suggestions: 2 } });
    const draw = async extra => {
        const current = { ...settings, ...extra };
        return moveShapes(moves, current, false, await futureLines(moves, { fen: start, variant: 'chess', settings: current }));
    };
    const shapes = await draw();
    assert.deepEqual(shapes.map(shape => shape.positions.join('')), ['e2e4', 'e7e5', 'g1f3', 'd7d5', 'd2d4'],
        'Nf3 after e5 is already a suggestion, so it is not drawn twice');
    assert.equal(new Set(shapes.map(shape => shape.id)).size, shapes.length);
    assert.ok(shapes.every(shape => !shape.hoverSquare));
    assert.deepEqual((await draw({ futureMovesOnHover: true })).filter(shape => shape.hoverSquare)
        .map(shape => [shape.positions.join(''), shape.hoverSquare]), [['e7e5', 'e2'], ['d7d5', 'g1'], ['d2d4', 'g1']]);
    assert.deepEqual((await draw({ suggestEnemyPawn: false })).map(shape => shape.positions.join('')), ['e2e4', 'g1f3'],
        'a filtered reply ends the line');
    assert.equal((await draw({ showFutureMoves: false })).length, 2);
    assert.equal((await draw({ moveAsFilledSquares: true })).length, 4);
    const snapshot = normalizeOverlay({ instanceId: 'independent', visible: true, shapes, orientation: 'w', dimensions: [8, 8],
        geometry: { browser: 'capture', readerId: 'fixture', innerWidth: 1920, innerHeight: 1080,
            rect: { left: 100, top: 100, width: 512, height: 512 } } });
    assert.equal(snapshot.shapes.length, shapes.length);
});