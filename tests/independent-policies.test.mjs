import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { analysisPosition, normalizeEngineSettings } from '../appServer/backend/independentSettings.js';
import { normalizeOverlay } from '../appServer/backend/screenOverlayProtocol.js';

const hooks = registerHooks({ resolve(specifier, context, next) {
    if(specifier === 'electron') return { url: 'data:text/javascript,export const app = { isPackaged: false };', shortCircuit: true };
    return next(specifier, context);
} });
const { arrangeMoves, moveShapes, screenRoots } = await import('../appServer/backend/independentPicks.js');
hooks.deregister();
const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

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
