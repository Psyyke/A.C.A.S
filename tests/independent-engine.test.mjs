import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { EventEmitter } from 'node:events';
import { ScreenOverlayManager } from '../appServer/backend/screenOverlayManager.js';
import { IndependentMetrics } from '../appServer/backend/independentMetrics.js';

// Real child processes, pipes and engine runner. No Electron window, user settings or desktop input.
function isolateBackend() {
    const mock = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
    return registerHooks({ resolve(specifier, context, next) {
        if(specifier === 'electron-store') return mock('export default class { data = new Map(); constructor(){ globalThis.uciStores?.push(this); } get(k,v){ return this.data.get(k) ?? v; } set(k,v){ this.data.set(k,v); } }');
        if(specifier === 'electron') return mock("export const app = { isPackaged: false, getVersion: () => '1.2.3-test' };");
        if(context.parentURL?.includes('/appServer/backend/')) {
            if(specifier === './main.js') return mock(`export const mainWindow = { isDestroyed: () => !globalThis.uciConsoleSend,
                webContents: { send: (...args) => globalThis.uciConsoleSend(...args) } };`);
            if(specifier === './server.js') return mock('export function sendUciLineToClient(line){ globalThis.uciForward?.(line); } export function sendEngineDeathCertificateToClient(){}');
            if(specifier === './screenOverlay.js') return mock(`export const desktopBoardReader = { disconnect(){},
                rescan(client){ return globalThis.uciRescan?.(client) ?? true; },
                control(client, message){ globalThis.uciReaderControl?.(client, message); } }, screenOverlayInput = { disconnectShortcuts(){},
                configurePresses(client, enabled){ globalThis.uciPresses?.(client, enabled); },
                configureShortcuts(client, bindings, options){ globalThis.uciShortcutConfig?.(client, bindings, options); } },
                screenOverlays = { touch(){}, sweep(){}, disconnect(){}, receive(client, frame, options){ globalThis.uciFrames.push(frame);
                    globalThis.uciOverlayReceive?.(client, frame, options); } };`);
        }
        return next(specifier, context);
    } });
}

test('board rendering migrates once, has its own curves and works without engines', async t => {
    const hooks = isolateBackend();
    globalThis.uciStores = [];
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames;
    const store = globalThis.uciStores.find(store => store.data.has('independentEngineSettings')) ?? globalThis.uciStores.at(-1);
    const initialData = new Map(store.data);
    t.after(() => {
        store.data = initialData;
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        globalThis.uciFrames = frames;
        delete globalThis.uciStores;
        hooks.deregister();
    });
    const old = { renderOnExternalSite: true, renderSquarePlayer: true, renderingOpacity: 70, depth: 18 };
    const curve = { enabled: true, variable: 'pieceCount', interpolation: 'step',
        points: [{ x: 0, y: 30 }, { x: 32, y: 60 }] };
    store.set('independentEngineSettings', { legacy: old });
    store.set('independentDynamicSettings', { legacy: { renderingOpacity: curve, depth: curve } });
    let searches = 0;
    Object.assign(runner, { cachedBoardSettings: null, dynamicCurves: new Map(), engineId: 'legacy',
        dynamicContext: { pieceCount: 32, evaluation: 200 }, client: {}, suspended: true,
        hidden: false, dims: [8, 8], state: [1, 0, 'w', 'w', 'w', '7k/8/8/8/8/8/8/K7 w - - 0 1', []],
        geometry: { rect: { width: 800 } }, variant: 'chess', lines: [], fallbackLines: [], books: [],
        publish() {}, search: async () => { searches++; } });
    assert.equal(runner.savedSettings('board-rendering').renderSquarePlayer, true);
    assert.equal(runner.savedSettings('board-rendering').depth, undefined);
    assert.deepEqual(store.get('independentEngineSettings').legacy, old, 'migration leaves old engine backups intact');
    assert.deepEqual(Object.keys(runner.dynamicState('board-rendering').curves), ['renderingOpacity']);
    assert.equal(runner.dynamicState('board-rendering').context.evaluation, null, 'shared curves cannot consume one engine score');
    assert.equal(runner.settings('board-rendering').renderingOpacity, 60);
    let input, complete;
    runner.metrics = { clear() {}, update: async (value, send) => {
        input = value;
        complete = send;
    } };
    globalThis.uciFrames = [];
    runner.publishRevision = 1;
    await runner.render(1);
    runner.state = runner.state.slice();
    runner.updateAnalysis();
    complete([{ type: 'rectangle', positions: 'a1', config: { style: 'opacity:0.5;' } }]);
    assert.equal(runner.metricShapes.length, 1, 'an engine-only analysis refresh cannot discard pending board vision');
    await runner.render(1);
    assert.equal(input.playerColor, 'w');
    assert.equal(globalThis.uciFrames.at(-1).visible, true);
    assert.equal(globalThis.uciFrames.at(-1).shapes.length, 1, 'no engine needs to run for board vision');
    assert.equal(runner.sessions.size, 0);
    await assert.rejects(runner.saveDynamicCurve('board-rendering', 'depth', curve), /does not support curves/);
    await assert.rejects(runner.saveDynamicCurve('board-rendering', 'uci:Threads', curve), /does not support curves/);
    await runner.saveDynamicCurve('board-rendering', 'renderingOpacity', null);
    assert.equal(runner.settings('board-rendering').renderingOpacity, 70);
    runner.saveSettings('board-rendering', { renderSquareEnemy: true });
    const restored = new runner.constructor();
    assert.equal(restored.savedSettings('board-rendering').renderSquareEnemy, true);
    assert.equal(restored.savedSettings('board-rendering').renderSquarePlayer, false, 'a later launch cannot repeat the migration');
    assert.equal(searches, 0, 'board settings and curves never restart an engine search');
});

test('dynamic runtime latches completed scores, measures observed turns and clears stale game context', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner };
    const engine = { engineId: 'dynamic-context-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    let searches = 0;
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const white = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    t.after(() => {
        clearTimeout(runner.resultTimer);
        clearTimeout(runner.concealTimer);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    Object.assign(runner, { engineId: engine.engineId, client: {}, state: null,
        dynamicContext: {}, completedEvaluations: new Map(), dynamicCurves: new Map(),
        sessions: new Map(), publish() {}, search: async () => { searches++; },
        refreshBooks: async () => {}, hidden: false });
    await runner.saveDynamicCurve(engine.engineId, 'autoConceal', {
        enabled: true, variable: 'moveNumber', interpolation: 'step',
        points: [{ x: 1, y: 0 }, { x: 2, y: 50 }]
    });
    searches = 0;
    const position = (fen, history, event = 'move') => runner.position({
        state: [1, 0, 'w', 'w', fen.split(' ')[1], fen, history.map(fen => [fen])], cols: 8, rows: 8, event
    });
    position(start, [start], 'new');
    const session = { engineId: engine.engineId, id: { identifierKey: 'dynamic' }, waiters: [],
        searchState: runner.state, lastInfo: {}, startedAt: Date.now() };
    runner.sessions.set('dynamic', session);
    runner.lines = [{ code: 'e2e4', cp: 120, mate: null }];
    runner.line(session, 'bestmove e2e4');
    assert.equal(runner.completedEvaluations.get(engine.engineId), 120);
    assert.equal(runner.dynamicContext.evaluation, null, 'completion cannot change the active search context');
    assert.equal(searches, 1, 'completion cannot start an evaluation feedback loop');
    position(black, [start, black]);
    assert.equal(runner.dynamicContext.evaluation, 120);
    session.searchState = runner.state;
    runner.line(session, 'info depth 3 score cp 50 pv e7e5');
    session.waiters = [{ token: 'bestmove', resolve() {} }];
    runner.opponentTurnStarted = Date.now() - 1500;
    position(white, [start, black, white]);
    runner.line(session, 'bestmove e7e5');
    assert.equal(runner.completedEvaluations.get(engine.engineId), -50,
        'a stopped infinite search becomes a completed score, from the player perspective');
    assert.equal(runner.dynamicContext.evaluation, 120, 'a stop reply does not change the active search context');
    assert.ok(runner.dynamicContext.opponentMoveTime >= 1500 && runner.dynamicContext.opponentMoveTime < 2000);
    t.mock.timers.tick(49);
    assert.equal(runner.hidden, false);
    t.mock.timers.tick(1);
    assert.equal(runner.hidden, true, 'a game-driven delay starts auto conceal without a manual settings edit');
    runner.shortcut('concealAssistance');
    runner.awaitingState = true;
    assert.deepEqual(runner.dynamicState(engine.engineId).context, {});
    position(start, [start], 'resync');
    runner.line(session, 'bestmove e7e5');
    assert.equal(runner.dynamicContext.evaluation, null);
    assert.equal(runner.dynamicContext.opponentMoveTime, null);
    assert.equal(runner.completedEvaluations.size, 0);
});

test('brief board loss restores match variables and advances a recovered move counter', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 10000;
    t.mock.method(Date, 'now', () => now);
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner };
    const engine = { engineId: 'board-return-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    t.after(() => {
        clearTimeout(runner.resultTimer);
        clearTimeout(runner.concealTimer);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    Object.assign(runner, { engineId: engine.engineId, client: {}, state: null,
        dynamicContext: {}, completedEvaluations: new Map(), dynamicCurves: new Map(),
        sessions: new Map(), runners: new Map(), publish() {}, search: async () => {},
        refreshBooks: async () => {}, hidden: false });
    await runner.saveDynamicCurve(engine.engineId, 'depth', {
        enabled: true, variable: 'moveNumber', interpolation: 'step',
        points: [{ x: 1, y: 5 }, { x: 8, y: 18 }, { x: 9, y: 19 }]
    });
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 7';
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7';
    const white = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 8';
    const knight = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 8';
    const returned = knight.replace(/1 8$/, '0 1');
    const reply = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 1 2';
    const position = (fen, history, event = 'move', turn = fen.split(' ')[1]) => runner.position({
        state: [1, 0, 'w', 'w', turn, fen, history.map(fen => [fen])], cols: 8, rows: 8, event
    });
    const lose = () => runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost' } });
    position(start, [start], 'new');
    position(black, [start, black]);
    runner.completedEvaluations.set(engine.engineId, 120);
    now += 1500;
    position(white, [start, black, white]);
    position(knight, [start, black, white, knight]);
    const context = structuredClone(runner.dynamicContext);
    const turnStarted = runner.opponentTurnStarted;
    const gameVersion = runner.dynamicGameVersion;
    assert.equal(context.moveNumber, 8);
    assert.equal(context.opponentMoveTime, 1500);
    lose();
    assert.deepEqual(runner.dynamicState(engine.engineId).context, context, 'brief losses retain the last match variables');
    now += 5000;
    const guessed = returned.replace(' b ', ' w ');
    position(guessed, [guessed], 'new', null);
    assert.deepEqual(runner.dynamicContext, context, 'a fresh reading of the same board must not reset match variables');
    assert.equal(runner.opponentTurnStarted, turnStarted);
    assert.equal(runner.dynamicGameVersion, gameVersion);
    assert.equal(runner.state[4], 'b', 'the last proven turn survives a cold reader guess');
    assert.equal(runner.turnAssumed, false);
    assert.equal(runner.settings(engine.engineId).depth, 18);
    position(reply, [returned, reply]);
    assert.equal(runner.dynamicContext.moveNumber, 9, 'the restored count advances after the next black move');
    assert.equal(runner.settings(engine.engineId).depth, 19);
    const secondEngine = { ...engine, engineId: 'board-return-second-engine' };
    savedEngines.push(secondEngine);
    const second = new runner.constructor(runner, secondEngine.engineId);
    runner.runners.set(secondEngine.engineId, second);
    Object.assign(second, { client: {}, publish() {}, search: async () => {}, refreshBooks: async () => {} });
    t.after(() => {
        clearTimeout(second.concealTimer);
        savedEngines.splice(savedEngines.indexOf(secondEngine), 1);
    });
    second.position({ state: runner.state, cols: 8, rows: 8, event: 'new' }, false);
    assert.equal(second.dynamicContext.moveNumber, 9, 'an engine opened afterward shares the recovered move count');
    const resumedContext = structuredClone(runner.dynamicContext);
    lose();
    now += 1000;
    position(reply, [returned, reply], 'resume');
    assert.deepEqual(runner.dynamicContext, resumedContext, 'an unchanged reading resumes without recomputing variables');
    lose();
    now += 3000;
    lose();
    now += 2001;
    position(reply, [returned, reply], 'resume');
    assert.equal(runner.dynamicContext.evaluation, null, 'repeated loss reports must not extend the recovery window');
    assert.equal(runner.dynamicContext.opponentMoveTime, null);
    assert.equal(runner.dynamicContext.moveNumber, 2);
    runner.completedEvaluations.set(engine.engineId, 250);
    lose();
    now += 1000;
    position(start, [start], 'new');
    assert.equal(runner.dynamicContext.evaluation, null, 'a different position must not inherit the previous match');
    assert.equal(runner.completedEvaluations.size, 0);
    runner.completedEvaluations.set(engine.engineId, 250);
    lose();
    now += 1000;
    const changedTurn = start.replace(' w ', ' b ');
    position(changedTurn, [changedTurn], 'resume');
    assert.equal(runner.dynamicContext.evaluation, null, 'the same pieces with a different proven turn are not the same position');
    assert.equal(runner.completedEvaluations.size, 0);
    const first = start.replace(/0 7$/, '0 1');
    const firstBlack = black.replace(/0 7$/, '0 1');
    const firstWhite = white.replace(/0 8$/, '0 2');
    position(first, [first], 'new');
    position(firstBlack, [first, firstBlack]);
    runner.completedEvaluations.set(engine.engineId, 200);
    lose();
    now += 1000;
    position(firstBlack, [firstBlack], 'new');
    assert.equal(runner.state[6].length, 2, 'keep the proven move record when a fresh reader returns to the same position');
    position(firstWhite, [firstBlack, firstWhite]);
    assert.equal(runner.dynamicContext.moveNumber, 2);
    assert.equal(runner.dynamicContext.evaluation, 200);
});

test('moving-board resyncs keep the live move count and recover legal moves without reader history', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 10000;
    t.mock.method(Date, 'now', () => now);
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const { Chess } = await import('../app/assets/engines/libraries/chessjs/chess.js');
    const previous = { ...runner };
    const engine = { engineId: 'moving-board-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    t.after(() => {
        clearTimeout(runner.resultTimer);
        clearTimeout(runner.concealTimer);
        clearTimeout(runner.boardContextTimer);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    Object.assign(runner, { engineId: engine.engineId, client: {}, state: null,
        dynamicContext: {}, completedEvaluations: new Map(), dynamicCurves: new Map(),
        sessions: new Map(), runners: new Map(), publish() {}, search: async () => {},
        refreshBooks: async () => {}, hidden: false });
    await runner.saveDynamicCurve(engine.engineId, 'depth', {
        enabled: true, variable: 'moveNumber', interpolation: 'step',
        points: [{ x: 1, y: 5 }, { x: 2, y: 12 }, { x: 3, y: 18 }, { x: 4, y: 20 }]
    });
    const board = new Chess();
    const position = (fen, event, turn) => runner.position({
        state: [1, 0, 'w', 'w', turn, fen, [[fen]]], cols: 8, rows: 8, event
    });
    position(board.fen(), 'new', 'w');
    for(const code of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']) {
        const expected = runner.dynamicContext.moveNumber;
        const depth = runner.settings(engine.engineId).depth;
        runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true } });
        assert.equal(runner.dynamicState(engine.engineId).context.moveNumber, expected,
            'movement must not blank the live variable or send it to zero');
        assert.equal(runner.settings(engine.engineId).depth, depth, 'brief movement must not reset dynamic settings');
        now += 200;
        board.move(code);
        const fields = board.fen().split(' ');
        const moveNumber = Number(fields[5]);
        fields[5] = '1';
        position(fields.join(' '), 'resync', null);
        assert.equal(runner.dynamicContext.moveNumber, moveNumber, `${code} must advance the observed game clock`);
        assert.equal(runner.state[4], board.turn(), 'a legal continuation proves the turn');
    }
    assert.equal(runner.settings(engine.engineId).depth, 20);
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost' } });
    now += 5001;
    t.mock.timers.tick(5001);
    assert.deepEqual(runner.dynamicState(engine.engineId).context, {}, 'longer losses make the live variables unavailable');
});

test('dynamic options apply between searches and restore saved defaults without overwriting them', async t => {
    const hooks = isolateBackend();
    const { savedEngines, getSavedEngineOptions } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner };
    const engine = { engineId: 'dynamic-options-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    t.after(() => {
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    const option = { name: 'Skill Level', type: 'spin', defaultValue: '5', min: 0, max: 20 };
    const definitions = new Map([[option.name, option]]);
    const sent = [];
    Object.assign(runner, { engineId: engine.engineId, client: null, dynamicCurves: new Map(),
        dynamicContext: { pieceCount: 32 }, send: (_session, command) => sent.push(command) });
    runner.engineOptions = async () => ({ options: [option], values: {} });
    runner.settingsChanged = () => {};
    const curve = { enabled: true, variable: 'pieceCount', interpolation: 'linear',
        points: [{ x: 0, y: 1 }, { x: 32, y: 20 }] };
    await runner.saveDynamicCurve(engine.engineId, 'depth', { ...curve, points: [{ x: 0, y: 3 }, { x: 32, y: 18 }] });
    assert.equal(runner.settings(engine.engineId).depth, 18);
    assert.equal(runner.savedSettings(engine.engineId).depth, 10);
    await runner.setFile(engine.engineId, 'book', null);
    assert.equal(runner.savedSettings(engine.engineId).depth, 10, 'file edits cannot save effective values as defaults');
    await runner.saveDynamicCurve(engine.engineId, 'uci:Skill Level', curve);
    const session = { engineId: engine.engineId, id: { savedOptionsIdentifierKey: `independent_${engine.engineId}` } };
    assert.equal(runner.applyDynamicOptions(session, definitions), true);
    assert.deepEqual(sent, ['setoption name Skill Level value 20']);
    assert.equal(runner.applyDynamicOptions(session, definitions), false);
    assert.deepEqual(getSavedEngineOptions(session.id.savedOptionsIdentifierKey), {});
    await runner.saveDynamicCurve(engine.engineId, 'uci:Skill Level', null);
    runner.applyDynamicOptions(session, definitions);
    assert.equal(sent.at(-1), 'setoption name Skill Level value 5');
    await assert.rejects(runner.saveDynamicCurve(engine.engineId, 'uci:MultiPV', curve), /does not support curves/);
    await assert.rejects(runner.saveDynamicCurve(engine.engineId, 'webhookUrl', curve), /does not support curves/);
});

test('engine config imports persist validated values and curves by the actual binary hash', async t => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas config '));
    const file = path.join(directory, 'engine.bin');
    await writeFile(file, 'config engine fixture');
    const { createEngineID } = await import('../appServer/backend/util.js');
    const { savedEngines, getSavedEngineOptions } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner };
    const engine = { engineId: await createEngineID(file), path: file, name: 'config engine' };
    savedEngines.push(engine);
    t.after(async () => {
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
        await rm(directory, { recursive: true, force: true });
    });
    const option = { name: 'Skill', type: 'spin', defaultValue: '5', min: 0, max: 20 };
    Object.assign(runner, { engineId: engine.engineId, client: null, dynamicCurves: new Map(),
        dynamicContext: {}, settingsChanged() {}, engineOptions: async () => ({ options: [option], values: {} }) });
    const config = await runner.exportConfig(engine.engineId);
    const entry = config.engines[engine.engineId];
    entry.settings.depth = 19;
    entry.options.Skill = 13;
    entry.curves.depth = { enabled: true, variable: 'pieceCount', interpolation: 'linear',
        points: [{ x: 0, y: 3 }, { x: 32, y: 12 }] };
    await runner.importConfig(engine.engineId, config);
    assert.equal(runner.savedSettings(engine.engineId).depth, 19);
    assert.equal(runner.curves(engine.engineId).depth.points[1].y, 12);
    assert.deepEqual(getSavedEngineOptions(`independent_${engine.engineId}`), { Skill: 13 });
    entry.options.Skill = 999;
    await assert.rejects(runner.importConfig(engine.engineId, config), /Invalid engine option/);
    assert.equal(runner.savedSettings(engine.engineId).depth, 19);
    assert.deepEqual(getSavedEngineOptions(`independent_${engine.engineId}`), { Skill: 13 });
    await writeFile(file, 'different binary');
    await assert.rejects(runner.exportConfig(engine.engineId), /engine file has changed/);
});

test('move speech follows filtered ready suggestions and cancels when a position is retired', async t => {
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames, send = globalThis.uciConsoleSend;
    const engine = { engineId: 'speech-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    t.after(() => {
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        globalThis.uciFrames = frames;
        globalThis.uciConsoleSend = send;
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    const settings = normalizeEngineSettings({ speechEnabled: true, hintDetail: 'piece' });
    const spoken = [];
    globalThis.uciFrames = [];
    globalThis.uciConsoleSend = (channel, value) => { if(channel === 'independentSpeech') spoken.push(value); };
    Object.assign(runner, { engineId: engine.engineId, client: {}, hidden: false, dims: [8, 8],
        variant: 'chess', geometry: { rect: { width: 800 } }, publishRevision: 1, speechKey: '',
        dynamicCurves: new Map(), dynamicContext: {}, lines: [{ code: 'g1f3', cp: 10 }], done: true,
        fallbackLines: [], books: [], metricShapes: [], refreshMetrics() {},
        state: [1, 0, 'w', 'w', 'w', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', []],
        cachedSettings: { engineId: engine.engineId, value: settings } });
    runner.updateAnalysis();
    await runner.render(1);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].move.playerUci, 'g1f3');
    assert.equal(spoken[0].move.hintDetail, 'piece');
    await runner.render(1);
    assert.equal(spoken.length, 1, 'repainting a suggestion does not repeat it');
    settings.useForSuggestions = false;
    await runner.render(1);
    assert.equal(spoken.at(-1), null, 'disabling move suggestions cancels move speech');
    assert.deepEqual(globalThis.uciFrames.at(-1).shapes, []);
    settings.useForSuggestions = true;
    await runner.render(1);
    assert.equal(spoken.at(-1).move.playerUci, 'g1f3');
    runner.clearCandidates();
    assert.equal(spoken.at(-1), null);
    runner.lines = [{ code: 'g1f3', cp: 10 }];
    settings.suggestKnight = false;
    runner.done = true;
    await runner.render(1);
    assert.equal(spoken.at(-1), null, 'filtered pieces cannot be announced');
    settings.suggestKnight = true;
    runner.done = false;
    await runner.render(1);
    assert.equal(spoken.at(-1), null, 'Only top moves waits for a completed search');
});

test('real UCI searches acknowledge dynamic options before go and restore the saved option', { timeout: 10000 }, async t => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas dynamic uci '));
    const file = path.join(directory, 'fixture.cjs'), log = path.join(directory, 'commands');
    const nodeOptions = process.env.NODE_OPTIONS;
    const engines = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames;
    const engine = { engineId: 'dynamic-real-fixture', path: process.execPath, name: 'fixture' };
    t.after(async () => {
        runner.stop();
        engines.savedEngines.splice(engines.savedEngines.indexOf(engine), 1);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        if(nodeOptions === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = nodeOptions;
        globalThis.uciFrames = frames;
        hooks.deregister();
        await rm(directory, { recursive: true, force: true });
    });
    await writeFile(file, `const fs=require('node:fs');let fen='';
        require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
            fs.appendFileSync(${JSON.stringify(log)},line+'\\n');
            if(line==='uci') console.log('option name Skill type spin default 5 min 0 max 20\\nuciok');
            else if(line==='isready') setTimeout(()=>console.log('readyok'),20);
            else if(line.startsWith('position fen ')) fen=line.slice(13);
            else if(line.startsWith('go ')) {
                const move=fen.includes(' b ')?'e7e5':'e2e4';
                console.log('info depth 6 score cp 120 pv '+move+'\\nbestmove '+move);
            }
        });`);
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
    globalThis.uciFrames = [];
    engines.savedEngines.push(engine);
    Object.assign(runner, { engineId: engine.engineId, client: { readyState: 1 }, state: null,
        sessions: new Map(), dynamicCurves: new Map(), completedEvaluations: new Map(),
        dynamicContext: {}, geometry: null, metrics: null });
    await runner.setEngineOption(engine.engineId, 'Skill', 7);
    const curve = { enabled: true, variable: 'pieceCount', interpolation: 'linear',
        points: [{ x: 0, y: 1 }, { x: 32, y: 16 }] };
    await runner.saveDynamicCurve(engine.engineId, 'uci:Skill', curve);
    await runner.saveDynamicCurve(engine.engineId, 'depth', { ...curve, points: [{ x: 0, y: 6 }, { x: 32, y: 6 }] });
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    runner.position({ state: [1, 0, 'w', 'w', 'w', fen, [[fen]]], cols: 8, rows: 8, event: 'new' });
    const wait = async condition => {
        const end = Date.now() + 4000;
        while(Date.now() < end) { if(await condition()) return; await sleep(10); }
        assert.fail('Timed out waiting for the dynamic engine search');
    };
    await wait(() => runner.done);
    let commands = (await readFile(log, 'utf8')).trim().split('\n');
    const applied = commands.indexOf('setoption name Skill value 16');
    const ready = commands.indexOf('isready', applied);
    assert.ok(applied >= 0 && ready > applied && commands.indexOf(`position fen ${fen}`) > ready);
    assert.equal(commands.at(-1), 'go depth 6');
    assert.equal(runner.savedSettings(engine.engineId).depth, 10);
    assert.equal((await runner.engineOptions(engine.engineId)).values.Skill, 7);
    await sleep(50);
    assert.equal((await readFile(log, 'utf8')).match(/^go /gm).length, 1, 'completed evaluation cannot restart itself');
    await runner.saveDynamicCurve(engine.engineId, 'uci:Skill', null);
    await wait(async () => (await readFile(log, 'utf8')).match(/^go /gm)?.length === 2);
    commands = (await readFile(log, 'utf8')).trim().split('\n');
    assert.ok(commands.lastIndexOf('setoption name Skill value 7') > applied);
    assert.equal((await runner.engineOptions(engine.engineId)).values.Skill, 7);
});

test('native searches switch between current FEN and verified move history on the same board', { timeout: 10000 }, async t => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas history uci '));
    const file = path.join(directory, 'fixture.cjs'), log = path.join(directory, 'commands');
    const nodeOptions = process.env.NODE_OPTIONS;
    const engines = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const { Chess } = await import('../app/assets/engines/libraries/chessjs/chess.js');
    const previous = { ...runner }, frames = globalThis.uciFrames;
    const engine = { engineId: 'native-history-fixture', path: process.execPath, name: 'fixture' };
    t.after(async () => {
        runner.stop();
        engines.savedEngines.splice(engines.savedEngines.indexOf(engine), 1);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        if(nodeOptions === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = nodeOptions;
        globalThis.uciFrames = frames;
        hooks.deregister();
        await rm(directory, { recursive: true, force: true });
    });
    await writeFile(file, `const fs=require('node:fs');
        require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
            fs.appendFileSync(${JSON.stringify(log)},line+'\\n');
            if(line==='uci') console.log('uciok');
            else if(line==='isready') console.log('readyok');
            else if(line.startsWith('go ')) console.log('info depth 1 score cp 12 pv e2e4\\nbestmove e2e4');
        });`);
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
    globalThis.uciFrames = [];
    engines.savedEngines.push(engine);
    Object.assign(runner, { engineId: engine.engineId, runtimeEngineId: engine.engineId, client: { readyState: 1 },
        state: null, sessions: new Map(), runners: new Map(), openedEngines: new Set(),
        dynamicCurves: new Map(), completedEvaluations: new Map(), dynamicContext: {},
        geometry: null, metrics: null, awaitingState: false, boardLostAt: null });
    const board = new Chess(), initial = board.fen(), history = [[initial]], codes = [];
    for(const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8']) {
        const move = board.move(san);
        codes.push(move.from + move.to);
        history.push([board.fen(), move.from, move.to, null, null]);
    }
    const fen = board.fen();
    runner.position({ state: [1, 0, 'w', 'w', 'w', fen, history], cols: 8, rows: 8, event: 'new' });
    const positions = async () => (await readFile(log, 'utf8')).split('\n').filter(line => line.startsWith('position '));
    const wait = async count => {
        const until = Date.now() + 4000;
        while(Date.now() < until) {
            if(runner.done && (await positions()).length >= count) return;
            await sleep(10);
        }
        assert.fail('Timed out waiting for the history search');
    };
    await wait(1);
    assert.equal((await positions()).at(-1), `position fen ${fen}`);
    runner.saveSettings(engine.engineId, { ...runner.savedSettings(engine.engineId), sendMoveHistory: true });
    await wait(2);
    assert.equal((await positions()).at(-1), `position fen ${initial} moves ${codes.join(' ')}`);
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost' } });
    runner.position({ state: [1, 0, 'w', 'w', null, fen, [[fen]]], cols: 8, rows: 8, event: 'new' });
    await wait(3);
    assert.equal((await positions()).at(-1), `position fen ${initial} moves ${codes.join(' ')}`,
        'a brief same-position capture restart must not erase the proven move record');
    runner.saveSettings(engine.engineId, { ...runner.savedSettings(engine.engineId), sendMoveHistory: false });
    await wait(4);
    assert.equal((await positions()).at(-1), `position fen ${fen}`);
});

test('Moves On Demand waits for a press on the read board and searches only that piece', { timeout: 10000 }, async t => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas demand uci '));
    const file = path.join(directory, 'fixture.cjs'), log = path.join(directory, 'commands');
    const nodeOptions = process.env.NODE_OPTIONS;
    const engines = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames, presses = [];
    const engine = { engineId: 'demand-real-fixture', path: process.execPath, name: 'fixture' };
    t.after(async () => {
        runner.stop();
        engines.savedEngines.splice(engines.savedEngines.indexOf(engine), 1);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        if(nodeOptions === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = nodeOptions;
        globalThis.uciFrames = frames;
        delete globalThis.uciPresses;
        hooks.deregister();
        await rm(directory, { recursive: true, force: true });
    });
    await writeFile(file, `const fs=require('node:fs');
        require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
            fs.appendFileSync(${JSON.stringify(log)},line+'\\n');
            if(line==='uci') console.log('uciok');
            else if(line==='isready') console.log('readyok');
            else if(line.startsWith('go ')) {
                const move=line.split(' searchmoves ')[1]?.split(' ')[0] ?? 'e2e4';
                console.log('info depth 1 score cp 20 pv '+move+'\\nbestmove '+move);
            }
        });`);
    process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
    globalThis.uciFrames = [];
    globalThis.uciPresses = (client, enabled) => presses.push(enabled);
    engines.savedEngines.push(engine);
    Object.assign(runner, { engineId: engine.engineId, client: { readyState: 1 }, state: null, runners: new Map(),
        sessions: new Map(), dynamicCurves: new Map(), completedEvaluations: new Map(),
        dynamicContext: {}, geometry: null, metrics: null });
    runner.saveSettings(engine.engineId, { ...runner.savedSettings(engine.engineId), depth: 4, movesOnDemand: true });
    assert.equal(presses.at(-1), true);
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    runner.position({ state: [1, 0, 'w', 'w', 'w', fen, [[fen]]], cols: 8, rows: 8, event: 'new' });
    const goes = async () => (await readFile(log, 'utf8').catch(() => '')).match(/^go .*$/gm) ?? [];
    await sleep(300);
    assert.deepEqual(await goes(), [], 'no search before a piece is pressed');
    runner.receive({ type: 'screenBoardPress', msg: { positionId: 'stale', square: 'g1' } });
    runner.receive({ type: 'screenBoardPress', msg: { positionId: fen, square: 'e7' } });
    await sleep(100);
    assert.deepEqual(await goes(), [], 'stale positions and opponent pieces are ignored');
    runner.receive({ type: 'screenBoardPress', msg: { positionId: fen, square: 'g1' } });
    const end = Date.now() + 4000;
    while(!runner.done && Date.now() < end) await sleep(10);
    const [go] = await goes();
    assert.match(go, /^go depth 4 searchmoves /);
    assert.deepEqual(go.split(' searchmoves ')[1].split(' ').sort(), ['g1f3', 'g1h3']);
    // Site highlights can make the reader send the same position again.
    runner.position({ state: [1, 0, 'w', 'w', 'w', fen, [[fen]]], cols: 8, rows: 8, event: 'new' });
    assert.ok(runner.fallbackLines.length, 'the drawn moves stay up while the search repeats');
    const again = Date.now() + 4000;
    while((await goes()).length < 2 && Date.now() < again) await sleep(10);
    assert.match((await goes())[1], / searchmoves /, 'the pressed piece is kept');
    const waitDone = async () => { const until = Date.now() + 4000; while(!runner.done && Date.now() < until) await sleep(10); };
    await waitDone();
    runner.receive({ type: 'screenBoardPress', msg: { positionId: fen, square: 'b1' } });
    assert.match(JSON.stringify(runner.fallbackLines), /g1/, 'holding a new piece keeps the old arrows until its own arrive');
    await waitDone();
    assert.match(JSON.stringify(runner.lines), /b1/);
    // A click highlight can briefly flip the read turn. The way back shows the knight's moves right away.
    const flipped = fen.replace(' w ', ' b ');
    runner.position({ state: [1, 0, 'w', 'w', 'b', flipped, [[flipped]]], cols: 8, rows: 8, event: 'resync' });
    runner.position({ state: [1, 0, 'w', 'w', 'w', fen, [[fen]]], cols: 8, rows: 8, event: 'resync' });
    assert.match(JSON.stringify(runner.fallbackLines), /b1/);
    const geometry = { browser: 'capture' };
    runner.geometry = geometry;
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true, held: true } });
    assert.ok(runner.geometry === geometry && !runner.awaitingState, 'holding a piece down keeps its arrows up');
    runner.saveSettings(engine.engineId, { ...runner.savedSettings(engine.engineId), movesOnDemand: false });
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true, held: true } });
    assert.equal(runner.geometry, null, 'without Moves On Demand a lifted piece still pauses the drawings');
    assert.equal(presses.at(-1), false);
});

test('webhook settings can be enabled before a URL is configured', async () => {
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const engine = { engineId: 'webhook-settings-fixture', path: process.execPath, name: 'fixture' };
    const request = runner.webhook.request;
    savedEngines.push(engine);
    try {
        const saved = runner.saveSettings(engine.engineId,
            { webhookEnabled: true, webhookBoardEvents: true, webhookErrorEvents: true });
        assert.equal(saved.webhookEnabled, true);
        assert.equal(Object.hasOwn(saved, 'webhookBoardEvents'), false);
        assert.equal(Object.hasOwn(saved, 'webhookErrorEvents'), false);
        assert.equal(runner.saveSettings(engine.engineId, { ...runner.settings(engine.engineId), depth: 12 }).depth, 12);
        assert.throws(() => runner.saveSettings(engine.engineId,
            { ...runner.settings(engine.engineId), webhookUrl: 'https://example.test/webhook' }), /Discord webhook URL/);
        assert.throws(() => runner.saveSettings(engine.engineId,
            { ...runner.settings(engine.engineId), webhookAvatar: 'http://example.test/avatar' }), /HTTPS URL/);
        const url = 'https://discord.com/api/webhooks/123/fixture-token';
        assert.equal(runner.saveSettings(engine.engineId, { ...runner.settings(engine.engineId), webhookUrl: url }).webhookUrl, url);
        let body;
        runner.webhook.request = async (_url, options) => { body = JSON.parse(options.body); return { ok: true }; };
        await runner.testWebhook(engine.engineId);
        assert.equal(body.embeds[0].title, 'A.C.A.S v1.2');
        assert.equal(body.embeds[0].color, 0x4d4d4d);
    } finally {
        runner.webhook.request = request;
        runner.webhook.nextAt = 0;
        runner.resetSettings(engine.engineId);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    }
});

test('metric refresh retains layers and rendering opacity scales their native opacity without mutating them', async t => {
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const engine = { engineId: 'metric-opacity-fixture', path: process.execPath, name: 'fixture' };
    const keys = ['engineId', 'cachedSettings', 'cachedBoardSettings', 'client', 'state', 'analysis', 'dims', 'geometry', 'variant',
        'metrics', 'metricKey', 'metricShapes', 'hidden', 'done', 'lines', 'fallbackLines', 'books',
        'publishRevision', 'lastDrawing', 'drawingRevision', 'publish', 'legalMoves'];
    const previous = Object.fromEntries(keys.map(key => [key, runner[key]]));
    const frames = globalThis.uciFrames;
    t.after(() => {
        Object.assign(runner, previous);
        globalThis.uciFrames = frames;
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    savedEngines.push(engine);
    globalThis.uciFrames = [];
    Object.assign(runner, {
        engineId: engine.engineId, client: {}, hidden: false, dims: [8, 8], variant: 'chess',
        geometry: { rect: { width: 800 } }, publishRevision: 1, lines: [], fallbackLines: [], books: [],
        state: [1, 0, 'w', 'w', 'w', '7k/8/8/8/8/8/8/K7 w - - 0 1', []],
        cachedSettings: { engineId: engine.engineId,
            value: normalizeEngineSettings({ renderOnExternalSite: true, renderSquarePlayer: true, renderingOpacity: 40 }) },
        cachedBoardSettings: normalizeEngineSettings({ renderOnExternalSite: true, renderSquarePlayer: true, renderingOpacity: 40 }),
        metricShapes: [{ id: 10000, type: 'rectangle', positions: 'a1',
            config: { style: 'fill: green; opacity: 0.30;' }, persist: true, display: '', animations: [] }],
        metrics: { clear: options => clears.push(options), update: async () => [] },
        publish() {}
    });
    const clears = [];
    runner.updateAnalysis({ retainMetrics: true, boardChanged: true });
    assert.deepEqual(clears, [{ retain: true }]);
    assert.equal(runner.metricShapes.length, 1);
    await runner.render(1);
    assert.equal(globalThis.uciFrames.at(-1).evalBar, undefined);
    assert.equal(runner.drawingOptions(globalThis.uciFrames.at(-1)).panelLayout.evalBarSide, 'left',
        'the independent producer reserves evaluation space even before a score exists');
    const shape = globalThis.uciFrames.at(-1).shapes[0];
    assert.match(shape.config.style, /opacity: 0.12;/);
    assert.equal(runner.metricShapes[0].config.style, 'fill: green; opacity: 0.30;');
    runner.cachedBoardSettings.renderingOpacity = 100;
    await runner.render(1);
    assert.match(globalThis.uciFrames.at(-1).shapes[0].config.style, /opacity: 0.3;/);
    runner.updateAnalysis({ boardChanged: true });
    assert.deepEqual(runner.metricShapes, []);
    assert.deepEqual(clears.at(-1), { retain: false });
});

test('raw overlay records all responses, bounds its history and batches non-PV output', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames;
    const engine = { engineId: 'raw-output-fixture', path: process.execPath, name: 'fixture' };
    t.after(() => {
        clearTimeout(runner.rawOutputTimer);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        globalThis.uciFrames = frames;
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    savedEngines.push(engine);
    globalThis.uciFrames = [];
    let publishes = 0, acknowledged = false;
    const key = JSON.stringify([engine.engineId, 'independent', 'independent']);
    const session = { id: { identifierKey: key }, engineId: engine.engineId,
        waiters: [{ token: 'uciok', resolve: () => { acknowledged = true; } }] };
    const fen = '7k/8/8/8/8/8/8/K7 w - - 0 1';
    Object.assign(runner, { engineId: engine.engineId, client: {}, hidden: false, sessions: new Map([[key, session]]),
        state: [1, 0, 'w', 'w', 'w', fen, []], analysis: { fen, allowed: true, playerColor: 'w' },
        geometry: { rect: { width: 512 } }, dims: [8, 8], metricShapes: [], metrics: null,
        lines: [], fallbackLines: [], books: [], publishRevision: 1, rawOutputTimer: null,
        cachedSettings: { engineId: engine.engineId, value: normalizeEngineSettings({
            renderRawEngineOutput: true, rawEngineOutputSide: 'bottom', renderOnExternalSite: true, renderingOpacity: 40
        }) }, publish: () => { publishes++; } });
    runner.line(session, 'uciok');
    assert.equal(acknowledged, true, 'logging must not interfere with engine initialization');
    session.waiters = [];
    for(let i = 0; i < 60; i++) runner.line(session, `info string ${i}`);
    runner.line(session, '<script>alert(1)</script>');
    runner.line(session, 'info string ' + 'x'.repeat(700));
    runner.line(session, 'bestmove e2e4');
    assert.equal(session.outputLines.length, 40);
    assert.equal(session.outputLines[0], 'info string 23');
    assert.equal(session.outputLines.at(-2).length, 512);
    assert.equal(session.outputLines.at(-1), 'bestmove e2e4');
    t.mock.timers.tick(99);
    assert.equal(publishes, 0);
    t.mock.timers.tick(1);
    assert.equal(publishes, 1, 'non-PV and handshake output must reach the overlay without flooding IPC');
    runner.line({ ...session }, 'info string stale session');
    assert.equal(session.outputLines.at(-1), 'bestmove e2e4');
    await runner.render(1);
    assert.deepEqual(globalThis.uciFrames.at(-1).rawEngineOutput,
        { lines: session.outputLines, side: 'bottom', opacity: 0.4 });
    runner.cachedSettings.value.renderRawEngineOutput = false;
    await runner.render(1);
    assert.equal(globalThis.uciFrames.at(-1).rawEngineOutput, undefined);
    runner.cachedSettings.value.renderRawEngineOutput = true;
    runner.cachedSettings.value.renderOnExternalSite = false;
    await runner.render(1);
    assert.equal(globalThis.uciFrames.at(-1).rawEngineOutput, undefined);
});

test('reader movement pause keeps actual overlay metrics painted until replacement or expiry', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const previous = { ...runner }, frames = globalThis.uciFrames;
    const engine = { engineId: 'movement-retention-fixture', path: process.execPath, name: 'fixture' };
    const win = new EventEmitter();
    win.webContents = new EventEmitter();
    win.isDestroyed = () => false;
    win.setBounds = () => {};
    win.showInactive = () => {};
    win.destroy = () => {};
    const paints = [];
    win.webContents.send = (_channel, frame) => { win.painted = frame; paints.push(frame); };
    const manager = new ScreenOverlayManager({ screen: {}, createWindow: () => win,
        resolveCapture: () => ({ x: 0, y: 0, width: 800, height: 800, scaleFactor: 1 }) });
    let transport;
    const requests = [];
    const metrics = new IndependentMetrics({ createTransport: async hooks => {
        transport = hooks;
        return { request: (input, revision) => {
            assert.equal(input.squareSize, 64, 'never calculate a replacement at fallback geometry');
            requests.push(revision);
        }, cancel() {}, close() {} };
    } });
    const flush = async () => { for(let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };
    t.after(() => {
        metrics.close();
        manager.close();
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        globalThis.uciFrames = frames;
        delete globalThis.uciOverlayReceive;
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    savedEngines.push(engine);
    globalThis.uciFrames = [];
    globalThis.uciOverlayReceive = (...args) => manager.receive(...args);
    const state = [1, 0, 'w', 'w', 'w', '7k/8/8/8/8/8/8/K7 w - - 0 1', []];
    const geometry = { browser: 'capture', readerId: 'movement-test', innerWidth: 512, innerHeight: 512,
        rect: { left: 0, top: 0, width: 512, height: 512 } };
    Object.assign(runner, {
        engineId: engine.engineId, client: {}, hidden: false, dims: [8, 8], variant: 'chess', state,
        geometry, metrics, metricKey: null, metricShapes: [], awaitingState: false, restartPending: false,
        lines: [{ cp: 20 }], fallbackLines: [], books: [], pick: null, analysis: { playerColor: 'w', allowed: true, fen: state[5] },
        cachedSettings: { engineId: engine.engineId,
            value: normalizeEngineSettings({ renderOnExternalSite: true, renderSquarePlayer: true,
                enableEveryPieceEvals: true, renderEvalBar: true, evalBarSide: 'left' }) },
        cachedBoardSettings: normalizeEngineSettings({ renderOnExternalSite: true, renderSquarePlayer: true,
            enableEveryPieceEvals: true }),
        search: async () => {}, refreshBooks: async () => {}
    });
    runner.publish();
    await flush();
    const metric = id => ({ id, type: 'rectangle', positions: 'a1', config: { style: 'fill:green;opacity:0.3;' },
        display: '', animations: [], persist: true });
    transport.onMessage({ revision: requests.at(-1), shapes: [metric(1), metric(2)], done: true });
    await flush();
    win.webContents.emit('did-finish-load');
    assert.equal(win.painted.shapes.length, 2);
    const evaluation = win.painted.evalBar;
    assert.ok(evaluation);
    paints.length = 0;
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true } });
    await flush();
    assert.equal(win.painted.shapes.length, 2, 'reader pause must not blank native paint');
    t.mock.timers.tick(500);
    const next = [...state];
    next[5] = '7k/8/8/8/8/8/K7/8 b - - 1 1';
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'state', state: next, cols: 8, rows: 8, event: 'resync' } });
    await flush();
    assert.equal(requests.length, 1, 'wait for geometry after a confirmed position');
    assert.ok(paints.every(frame => frame.shapes.length === 2), 'no transient blank paint between state and geometry');
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'geometry', geometry } });
    await flush();
    assert.equal(win.painted.shapes.length, 2, 'confirmed position must not clear retained metrics');
    transport.onMessage({ revision: requests.at(-1), shapes: [metric(3)], done: false });
    await flush();
    t.mock.timers.tick(2500);
    await flush();
    assert.ok(paints.every(frame => frame.shapes.length === 2), 'partial and slow replacements never remove contribution labels');
    transport.onMessage({ revision: requests.at(-1), shapes: [metric(3), metric(4)], done: true });
    await flush();
    assert.equal(win.painted.shapes.length, 2);
    assert.ok(paints.every(frame => JSON.stringify(frame.evalBar) === JSON.stringify(evaluation)),
        'keep the evaluation bar and window extent stable until a new score arrives');
    const completePaint = globalThis.uciFrames.at(-1);
    runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true } });
    await flush();
    t.mock.timers.tick(1999);
    assert.equal(win.painted.shapes.length, 2);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(win.painted.shapes.length, 0, 'unconfirmed board expires even without another reading');
    for(const unconfirmedFirst of [true, false]) {
        manager.receive(runner.client, completePaint, { boardCorners: true });
        await flush();
        assert.equal(win.painted.shapes.length, 2);
        if(unconfirmedFirst) {
            runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost', unconfirmed: true } });
            await flush();
            t.mock.timers.tick(100);
            assert.equal(win.painted.shapes.length, 2, 'a visible but settling board still gets its grace period');
        }
        runner.receive({ type: 'screenBoardEvent', msg: { type: 'lost' } });
        await flush();
        assert.equal(win.painted.shapes.length, 0, 'a vanished board clears immediately, including after a settling pause');
        assert.equal(win.painted.evalBar, undefined);
        assert.equal(runner.metricPause, false);
        assert.equal(metrics.pending, null, 'metric analysis for the vanished board is cancelled');
    }
});

test('confirmed results wait for a stable visible board, respect the actual player side and cannot replay on rewinds', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const { Chess } = await import('../app/assets/engines/libraries/chessjs/chess.js');
    const previous = { ...runner };
    const engine = { engineId: 'result-fixture', path: process.execPath, name: 'fixture' };
    savedEngines.push(engine);
    t.after(() => {
        clearTimeout(runner.resultTimer);
        for(const key of Object.keys(runner)) if(!Object.hasOwn(previous, key)) delete runner[key];
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    });
    Object.assign(runner, { client: {}, hidden: false, geometry: {}, engineId: engine.engineId,
        metrics: null, dims: [8, 8], state: null, turnAssumed: false, restartPending: false,
        resultKeys: new Set(),
        publish() {}, search: async () => {}, refreshBooks: async () => {} });
    const board = new Chess(), history = [[board.fen(), null, null, null, null]], states = [];
    for(const code of ['f3', 'e5', 'g4', 'Qh4#']) {
        const move = board.move(code);
        history.push([board.fen(), move.from, move.to, move.promotion || null, null]);
        states.push([1, history.length, 'w', 'w', board.turn(), board.fen(), structuredClone(history)]);
    }
    const position = (state, event) => runner.position({ state: structuredClone(state), cols: 8, rows: 8, event });
    for(const reverseSide of [false, true]) {
        runner.cachedSettings = { engineId: engine.engineId,
            value: normalizeEngineSettings({ reverseSide, alwaysMyTurn: true, onlyCalculateOwnTurn: true }) };
        runner.geometry = {};
        position(states[2], 'new');
        position(states[3], 'move');
        t.mock.timers.tick(449);
        assert.equal(runner.boardResult, null);
        t.mock.timers.tick(1);
        assert.equal(runner.boardResult.kind, reverseSide ? 'win' : 'loss');
        const result = runner.boardResult;
        const drawing = { visible: true, positionId: states[3][5] };
        assert.equal(runner.drawingOptions(drawing).boardResult.kind, result.kind,
            'a winning last move still celebrates when Only calculate own turn excludes the final position');
        position(states[3], 'resume');
        t.mock.timers.tick(1000);
        assert.equal(runner.boardResult, result);
        position(states[2], 'rewind');
        position(states[3], 'move');
        t.mock.timers.tick(500);
        assert.equal(runner.boardResult, null, 'a replay of the same ending is not another result');
    }
    for(const interruption of ['hidden', 'lost', 'new-position', 'assumed-turn', 'changed-side']) {
        runner.hidden = false;
        runner.geometry = {};
        position(states[2], 'new');
        if(interruption === 'assumed-turn') runner.turnAssumed = true;
        position(states[3], 'move');
        if(interruption === 'hidden') runner.hidden = true;
        if(interruption === 'lost') runner.geometry = null;
        if(interruption === 'new-position') position(states[2], 'rewind');
        if(interruption === 'changed-side') runner.analysis.playerColor = runner.analysis.playerColor === 'w' ? 'b' : 'w';
        t.mock.timers.tick(500);
        assert.equal(runner.boardResult, null, interruption);
    }
    runner.hidden = false;
    runner.geometry = {};
    position(states[2], 'new');
    position(states[3], 'resync');
    t.mock.timers.tick(500);
    assert.equal(runner.boardResult, null, 'seeking straight into checkmate cannot celebrate');
    position(states[2], 'new');
    position(states[3], 'move');
    t.mock.timers.tick(450);
    const firstGameResult = runner.boardResult.id;
    const otherBefore = structuredClone(states[2]), otherAfter = structuredClone(states[3]);
    otherBefore[6] = [otherBefore[6].at(-1)];
    otherAfter[6] = otherAfter[6].slice(-2);
    position(otherBefore, 'resync');
    position(otherAfter, 'move');
    t.mock.timers.tick(450);
    assert.ok(runner.boardResult.id > firstGameResult,
        'joining a different game after a previous result must not suppress its ending');
    position(states[2], 'new');
    position(states[3], 'move');
    t.mock.timers.tick(450);
    assert.ok(runner.boardResult);
    t.mock.timers.tick(3000);
    assert.equal(runner.drawingOptions({ visible: true, positionId: states[3][5] }).boardResult, null,
        'late geometry cannot resurrect an old result');
});

test('shared board rendering defaults off and does not use engine turn overrides', async () => {
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const engine = { engineId: 'metric-layer-fixture', path: process.execPath, name: 'fixture' };
    const keys = ['engineId', 'cachedSettings', 'cachedBoardSettings', 'client', 'state', 'analysis', 'dims', 'geometry',
        'metrics', 'metricKey', 'metricShapes'];
    const previous = Object.fromEntries(keys.map(key => [key, runner[key]]));
    const updates = [];
    let clears = 0;
    savedEngines.push(engine);
    try {
        runner.engineId = engine.engineId;
        const settings = normalizeEngineSettings({ renderSquarePlayer: true });
        assert.equal(settings.renderOnExternalSite, false);
        runner.cachedSettings = { engineId: engine.engineId, value: settings };
        runner.cachedBoardSettings = normalizeEngineSettings({ renderSquarePlayer: true });
        runner.client = {};
        runner.state = [1, 0, 'w', 'w', 'w', '7k/8/8/8/8/8/8/K7 w - - 0 1', []];
        runner.analysis = { playerColor: 'b' };
        runner.dims = [8, 8];
        runner.geometry = { rect: { width: 800 } };
        runner.metrics = { update: async input => { updates.push(input); }, clear: () => { clears++; } };
        runner.refreshMetrics();
        assert.equal(updates.length, 0);
        runner.cachedBoardSettings = normalizeEngineSettings({ renderOnExternalSite: true, renderSquarePlayer: true });
        runner.refreshMetrics();
        assert.equal(updates.length, 1);
        assert.equal(updates[0].settings.renderSquarePlayer, true);
        assert.equal(updates[0].playerColor, 'w', 'board vision uses the observed player, not the engine override');
        runner.cachedBoardSettings = normalizeEngineSettings({ renderSquareAsDots: true });
        runner.refreshMetrics();
        assert.equal(updates.length, 1);
        assert.equal(clears, 2);
    } finally {
        Object.assign(runner, previous);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    }
});

test('independent UCI recovery replays settings, follows the latest board, and stops after repeated failures', { timeout: 24000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'acas uci '));
    const childScript = path.join(directory, 'fixture.cjs'), control = path.join(directory, 'control'), log = path.join(directory, 'commands');
    const hooks = isolateBackend();
    let runner, originalEnqueue;
    const webhookEvents = [];
    const previous = process.env.NODE_OPTIONS;
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const next = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const wait = async (condition, label, timeout = 5000) => {
        const end = Date.now() + timeout;
        while(Date.now() < end) { if(await condition()) return; await sleep(10); }
        assert.fail(label);
    };
    try {
        await writeFile(log, '');
        await writeFile(control, 'ok');
        await writeFile(childScript, `
            const fs = require('node:fs'), input = require('node:readline').createInterface({ input: process.stdin });
            let fen, configured = false, changing = false;
            input.on('line', cmd => {
                fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.pid,cmd]) + '\\n');
                if(cmd === 'uci') {
                    process.stdout.write('option\\tname multipv type spin default 1 min 1 max 2\\r');
                    process.stdout.write('option name Weights type string default <empty>\\r\\noption name Clear type button\\n');
                    const bytes = Buffer.from('option name R\\u00e9seau type string default <empty>\\nuciok\\r');
                    const split = bytes.indexOf(0xc3) + 1;
                    process.stdout.write(bytes.subarray(0, split));
                    setTimeout(() => process.stdout.write(bytes.subarray(split)), 5);
                } else if(cmd === 'ucinewgame' || cmd.startsWith('setoption name multipv ')) changing = true;
                else if(cmd === 'setoption name Weights value value my  weights') { configured = true; changing = true; }
                else if(cmd === 'setoption name Weights value broken') process.exit(24);
                else if(cmd === 'isready' && changing) {
                    setTimeout(() => { changing = false; console.log('readyok'); }, 70);
                } else if(cmd === 'isready') console.log('readyok');
                else if(cmd.startsWith('position fen ')) fen = cmd.slice(13);
                else if(cmd.startsWith('go ')) {
                    const mode = fs.readFileSync(${JSON.stringify(control)}, 'utf8');
                    if(mode === 'crash' || mode === 'once') {
                        if(mode === 'once') fs.writeFileSync(${JSON.stringify(control)}, 'ok');
                        process.exit(23);
                    }
                    if(mode === 'hang') { fs.writeFileSync(${JSON.stringify(control)}, 'ok'); return; }
                    const move = configured && !changing ? (fen.includes(' b ') ? 'e7e5' : 'e2e4') : '0000';
                    console.log('info depth 3 score cp 15 pv ' + move);
                    console.log('bestmove\\t' + move);
                }
            });`);
        process.env.NODE_OPTIONS = `--require=${JSON.stringify(childScript)}`;
        globalThis.uciFrames = [];
        const engines = await import('../appServer/backend/engine.js');
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        originalEnqueue = runner.webhook.enqueue;
        runner.webhook.enqueue = (_settings, event) => webhookEvents.push(event);
        const { verifyLaunchParams } = await import('../appServer/backend/util.js');
        assert.deepEqual(verifyLaunchParams('--weights="C:\\Chess  Files\\net.pb" --device cpu'), ['--weights=C:\\Chess  Files\\net.pb', '--device', 'cpu']);
        assert.deepEqual(verifyLaunchParams(['--weights', '/home/test/My Chess/net.pb']), ['--weights', '/home/test/My Chess/net.pb']);
        for(const invalid of ['--weights="unterminated', '--file "x|y"', '--one\n--two', [null]]) {
            assert.throws(() => verifyLaunchParams(invalid));
        }
        const engine = { engineId: 'native', path: process.execPath, name: 'fixture' };
        engines.savedEngines.push(engine);
        runner.client = { readyState: 1 };
        await assert.rejects(engines.startEngine(engine.path, { engineId: 'native', instanceId: 'independent',
            profileName: 'independent', identifierKey: JSON.stringify(['native', 'independent', 'independent']),
            launchParams: '"unclosed' }), /Unclosed quote/);
        const { options } = await runner.engineOptions(engine.engineId);
        assert.deepEqual(options.map(o => o.name), ['Weights', 'Clear', 'R\u00e9seau'], 'UTF-8 survives a pipe boundary and managed MultiPV stays out of the editor');
        await runner.setEngineOption('native', 'weights', 'value my  weights');
        await runner.setEngineOption('native', 'Clear', null);
        runner.geometry = { readerId: 'fixture' };
        runner.saveSettings('native', { ...runner.settings('native'), searchMode: 'movetime', movetime: 10, suggestions: 9 });
        const position = (fen, turn) => runner.position({ state: [1, 0, 'w', 'w', turn, fen, []], cols: 8, rows: 8, event: 'new' });
        const visible = (fen, code) => globalThis.uciFrames.at(-1)?.positionId === fen
            && globalThis.uciFrames.at(-1)?.shapes[0]?.positions.join('') === code;
        const commands = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(s => JSON.parse(s));
        await writeFile(control, 'once');
        position(start, 'w');
        await wait(async () => (await commands()).some(([, line]) => line.startsWith('go ')) && !runner.sessions.size, 'first child exited');
        position(next, 'b');
        await wait(() => visible(next, 'e7e5'), 'replacement handshake, replay and legal arrow without another move');
        const edits = runner.setEngineOption('native', 'Weights', 'value my  weights');
        await wait(async () => (await commands()).filter(([, line]) => line.startsWith('setoption name Weights')).length === 3, 'option pending');
        position(start, 'w');
        await edits;
        await wait(() => visible(start, 'e2e4'), 'board change while the engine is applying an option');
        const records = await commands();
        assert.equal(new Set(records.map(([pid]) => pid)).size, 2);
        assert.equal(records.filter(([, line]) => line === 'setoption name Clear').length, 1, 'never replay a button press');
        assert.ok(records.some(([, line]) => line === 'setoption name multipv value 2'));
        assert.ok(!records.some(([, line]) => line.endsWith('value 9')));

        await writeFile(control, 'hang');
        position(next, 'b');
        await wait(() => visible(next, 'e7e5'), 'silent timed search recovered on the unchanged board', 6000);
        await writeFile(control, 'crash');
        const count = (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length;
        position(start, 'w');
        await wait(async () => (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length >= count + 2 && !runner.sessions.size, 'bounded retry');
        await sleep(400);
        assert.equal((await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length, count + 2);
        assert.deepEqual(globalThis.uciFrames.at(-1).shapes, [], 'a failed search leaves no move on the detected board');
        await writeFile(control, 'ok');
        position(next, 'b');
        await wait(() => visible(next, 'e7e5'), 'later position can recover without a manual restart');
        const beforeEdit = (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length;
        await assert.rejects(runner.setEngineOption('native', 'Weights', 'broken'), /closed/i);
        await wait(async () => (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length > beforeEdit && runner.done && visible(next, 'e7e5'),
            'an engine dying on a rejected option resumes with the previous good value');
        assert.equal((await runner.engineOptions('native')).values.Weights, 'value my  weights');
        const closedInput = [...runner.sessions.values()][0].process;
        closedInput.stdin.end();
        position(start, 'w');
        await wait(() => visible(start, 'e2e4'), 'failed command write replaces the process for this board');
        assert.notEqual([...runner.sessions.values()][0].process, closedInput);
        const beforeStop = (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length;
        await writeFile(control, 'hang');
        position(next, 'b');
        await wait(async () => (await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length > beforeStop, 'search before deliberate stop');
        assert.equal(await engines.killEngine([...runner.sessions.values()][0].id), true);
        await wait(() => !runner.sessions.size, 'deliberately stopped session retired');
        await sleep(350);
        assert.equal((await commands()).filter(([, cmd]) => cmd.startsWith('go ')).length, beforeStop + 1, 'a deliberate stop stays stopped');
        assert.ok(webhookEvents.length > 0, 'completed searches generate webhook messages');
        assert.ok(webhookEvents.every(event => event.event === 'analysis'), 'board changes and engine errors never send webhook events');
        const { webhookPayload } = await import('../appServer/backend/independentWebhook.js');
        const payload = webhookPayload({ ...runner.settings('native'), webhookMessageTemplate: '{rawUci}' },
            webhookEvents.find(event => event.bestMove === 'e2e4'));
        assert.equal(payload.embeds[0].description, 'info depth 3 score cp 15 pv e2e4\nbestmove\te2e4');
        assert.equal(payload.embeds[0].title, 'A.C.A.S v1.2');
    } finally {
        runner?.stop();
        if(originalEnqueue) runner.webhook.enqueue = originalEnqueue;
        hooks.deregister();
        delete globalThis.uciFrames;
        if(previous === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previous;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('verbose engine output reaches the client in order without waiting for batched console IPC', { timeout: 5000 }, async () => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas console '));
    const file = path.join(directory, 'fixture.cjs');
    let child;
    try {
        await writeFile(file, `process.stdin.once('data', () => process.stdout.write(
            Array.from({ length: 600 }, (_, i) => 'info string ' + i).join('\\n') + '\\nbestmove e2e4\\n'));`);
        const { startEngine, sendToProcess, killEngine } = await import('../appServer/backend/engine.js');
        const id = { engineId: 'verbose', profileName: 'test', instanceId: '1', identifierKey: 'verbose', launchParams: [file] };
        const batches = [], replies = [];
        let removed = false;
        globalThis.uciConsoleSend = (channel, payload) => {
            if(channel === 'log') {
                assert.equal(removed, false);
                assert.equal(payload.identifierObj.identifierKey, id.identifierKey);
                batches.push(payload.entries);
            } else if(channel === 'removeConsoleView') removed = true;
        };
        let done;
        const finished = new Promise(resolve => { done = resolve; });
        globalThis.uciForward = line => {
            replies.push(line);
            if(line.startsWith('bestmove')) {
                assert.ok(!batches.flat().some(entry => entry.text === line), 'forward before the display copy');
                done();
            }
        };
        child = await startEngine(process.execPath, id);
        assert.ok(sendToProcess('go infinite', id));
        await finished;
        await killEngine(id);
        assert.ok(removed);
        const expected = [...Array.from({ length: 600 }, (_, i) => `info string ${i}`), 'bestmove e2e4'];
        assert.deepEqual(replies, expected);
        assert.deepEqual(batches.flat().map(entry => entry.text), ['go infinite', ...expected]);
        assert.ok(batches.some(batch => batch.length > 1) && batches.every(batch => batch.length <= 256));
    } finally {
        if(child && !child.killed) child.kill();
        hooks.deregister();
        delete globalThis.uciForward;
        delete globalThis.uciConsoleSend;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('library engines analyze every position and render independently without restarting on selection', { timeout: 15000 }, async () => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas engines '));
    const previous = process.env.NODE_OPTIONS;
    const ids = ['library-first', 'library-second', 'library-options-only'];
    let runner, savedEngines, restored, reopened, empty, previousBoard;
    try {
        const file = path.join(directory, 'fixture.cjs');
        await writeFile(file, `let searches = 0, move = 'e2e4';
            require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
                if(line === 'uci') console.log('uciok');
                else if(line === 'isready') console.log('readyok');
                else if(line.startsWith('position fen ')) move = line.split(' ')[3] === 'b' ? 'e7e5' : 'e2e4';
                else if(line.startsWith('go ')) {
                    console.log('info string search ' + (++searches));
                    console.log('info depth 1 score cp 12 pv ' + move);
                } else if(line === 'stop') console.log('bestmove ' + move);
                else if(line === 'stale-result') {
                    console.log('info depth 20 score cp 900 pv d2d4');
                    console.log('bestmove d2d4');
                    console.log('info string stale-result-complete');
                } else if(line === 'probe') console.log('info string still-alive');
            });`);
        process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
        const engines = await import('../appServer/backend/engine.js');
        ({ savedEngines } = engines);
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        previousBoard = runner.savedSettings('board-rendering');
        globalThis.uciFrames = [];
        for(const engineId of ids) {
            savedEngines.push({ engineId, path: process.execPath, name: engineId });
            runner.saveSettings(engineId, { onlyTopMoves: false, renderOnExternalSite: true,
                renderingOpacity: engineId === ids[0] ? 40 : 80 });
        }
        const wait = async (predicate, message) => {
            for(let attempt = 0; attempt < 300; attempt++) {
                if(predicate()) return;
                await sleep(10);
            }
            assert.fail(message);
        };
        runner.client = { readyState: 1 };
        runner.geometry = { readerId: 'fixture' };
        runner.selectEngine(ids[0]);
        const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        runner.position({ state: [1, 0, 'w', 'w', 'w', fen, []], cols: 8, rows: 8, event: 'new' });
        await wait(() => runner.lines[0]?.code === 'e2e4', 'First engine should analyze the board');
        const first = [...runner.sessions.values()].find(session => session.engineId === ids[0]);
        const options = runner.engineOptions(ids[1]);
        const warming = [...runner.sessions.values()].find(session => session.engineId === ids[1]);
        runner.selectEngine(ids[1]);
        await options;
        const secondRunner = runner.runnerFor(ids[1]);
        await wait(() => secondRunner.lines[0]?.code === 'e2e4', 'Second engine should analyze the board');
        const second = [...secondRunner.sessions.values()].find(session => session.engineId === ids[1]);
        assert.equal(second, warming, 'An options session is adopted even when its process is still starting');
        assert.notEqual(first.process.pid, second.process.pid);
        assert.ok(runner.isRunning(ids[0]) && runner.isRunning(ids[1]));
        assert.equal(runner.selectedEngineId(), ids[1]);
        assert.notEqual(runner.overlayId, secondRunner.overlayId);
        const frame = owner => globalThis.uciFrames.findLast(frame => frame.instanceId === owner.overlayId);
        await wait(() => frame(runner)?.evalBar && frame(secondRunner)?.evalBar, 'Both engines should draw their own evaluations');
        assert.equal(frame(runner).evalBar.opacity, 0.4);
        assert.equal(frame(secondRunner).evalBar.opacity, 0.8);
        assert.equal(secondRunner.drawingOptions(frame(secondRunner)).panelLayout.offsets.left, 29);
        runner.release(ids[0]);
        assert.ok(runner.isRunning(ids[0]), 'Closing settings must not kill an engine opened from the library');
        assert.ok(engines.sendToProcess('stale-result', first.id));
        await wait(() => first.outputLines.includes('info string stale-result-complete'), 'First engine should remain responsive');
        assert.equal(runner.lines[0].code, 'd2d4', 'The first engine must keep rendering its own results');
        assert.equal(secondRunner.lines[0].code, 'e2e4', 'First-engine output must not overwrite the second engine');
        assert.equal(secondRunner.done, false);
        await wait(() => frame(runner)?.shapes[0]?.positions.join('') === 'd2d4'
            && frame(secondRunner)?.shapes[0]?.positions.join('') === 'e2e4', 'Both suggestions should remain independently visible');
        runner.selectEngine(ids[0]);
        assert.equal([...runner.sessions.values()].find(session => session.engineId === ids[0]), first);
        assert.equal(first.outputLines.includes('info string search 2'), false, 'Selection must not restart an existing search');
        assert.ok(runner.isRunning(ids[1]));
        const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
        runner.receive({ type: 'screenBoardEvent', msg: { type: 'state', event: 'move', cols: 8, rows: 8,
            state: [1, 0, 'w', 'w', 'b', black, [[fen], [black]]] } });
        await wait(() => runner.lines[0]?.code === 'e7e5' && secondRunner.lines[0]?.code === 'e7e5',
            'Both engines must search the next observed position');
        assert.equal([...secondRunner.sessions.values()][0], second, 'Board changes reuse both processes');
        await runner.saveDynamicCurve(ids[1], 'depth', { enabled: true, variable: 'pieceCount', interpolation: 'step',
            points: [{ x: 0, y: 3 }, { x: 32, y: 5 }] });
        assert.equal(runner.settings(ids[0]).depth, 10);
        assert.equal(runner.settings(ids[1]).depth, 5, 'The second engine resolves its own dynamic context');
        assert.equal(runner.dynamicState(ids[1]).context.pieceCount, 32);
        const metricInputs = new Map();
        for(const owner of [runner, secondRunner]) owner.metrics = {
            clear() {}, close() {},
            async update(input, onShapes) {
                metricInputs.set(owner.analysisEngineId(), input);
                onShapes([{ type: 'arrow', positions: ['a1', 'a2'], config: { style: 'fill:red;opacity:0.5;' } }]);
            }
        };
        runner.saveSettings('board-rendering', { renderOnExternalSite: true, renderSquarePlayer: true });
        await wait(() => frame(runner)?.shapes.some(shape => shape.persist)
            && !frame(secondRunner)?.shapes.some(shape => shape.persist), 'Board layers render once, independently of the engines');
        assert.equal(metricInputs.size, 1, 'opening another engine cannot duplicate metric analysis');
        assert.equal(metricInputs.get(ids[0]).settings.renderSquarePlayer, true);
        assert.equal(metricInputs.get(ids[0]).settings.renderSquareEnemy, false);
        runner.saveSettings(ids[0], { ...runner.savedSettings(ids[0]), useForSuggestions: false, renderRawEngineOutput: true });
        await wait(() => frame(runner)?.shapes.length && frame(runner).shapes.every(shape => shape.persist)
            && frame(runner).evalBar && frame(runner).rawEngineOutput,
        'Disabling move suggestions should keep metrics, evaluation and raw output visible');
        assert.equal(runner.savedSettings(ids[0]).useForSuggestions, false);
        assert.equal(runner.savedSettings(ids[1]).useForSuggestions, true);
        assert.ok(frame(secondRunner).shapes.some(shape => !shape.persist), 'The other engine keeps its move suggestions');
        assert.ok(runner.isRunning(ids[0]), 'Disabling move suggestions must not stop analysis');
        assert.equal([...runner.sessions.values()].find(session => session.engineId === ids[0]), first);
        runner.saveSettings(ids[0], { ...runner.savedSettings(ids[0]), useForSuggestions: true });
        await wait(() => frame(runner)?.shapes.some(shape => !shape.persist),
            'Enabling move suggestions should restore them without restarting the engine');
        assert.equal([...runner.sessions.values()].find(session => session.engineId === ids[0]), first);
        runner.shortcut('concealAssistance');
        await wait(() => frame(runner)?.visible === false && frame(secondRunner)?.visible === false,
            'The hide shortcut must conceal every engine');
        runner.shortcut('concealAssistance');
        assert.ok(engines.sendToProcess('probe', second.id));
        await wait(() => second.outputLines.includes('info string still-alive'), 'Second engine should remain responsive');
        await runner.engineOptions(ids[2]);
        runner.release(ids[2]);
        assert.equal(runner.isRunning(ids[2]), false, 'Options-only engines should still close normally');
        assert.equal(await engines.killEngine(second.id), true);
        await wait(() => !secondRunner.sessions.has(second.id.identifierKey), 'Explicit termination should retire the second session');
        assert.equal(runner.isRunning(ids[1]), false, 'Explicit termination must still stop the requested engine');
        assert.equal(runner.openedEngines.has(ids[1]), false);
        await runner.engineOptions(ids[1]);
        runner.release(ids[1]);
        assert.equal(runner.isRunning(ids[1]), false, 'Opening settings after Kill must not re-pin the engine');
        assert.ok(runner.isRunning(ids[0]));
        runner.selectEngine(ids[1]);
        await wait(() => runner.isRunning(ids[1]) && secondRunner.lines[0]?.code === 'e7e5',
            'Selecting a killed engine must resume analysis even when the board is unchanged');
        runner.selectEngine(ids[0]);
        assert.equal(await engines.killEngine(first.id), true);
        await wait(() => runner.suspended && !runner.isRunning(ids[0]), 'The first engine must stop independently too');
        await runner.engineOptions(ids[0]);
        runner.release(ids[0]);
        assert.equal(runner.isRunning(ids[0]), false, 'Options for a killed selected engine must close normally too');
        runner.receive({ type: 'screenBoardEvent', msg: { type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 0, 'w', 'w', 'w', fen, [[fen]]] } });
        await wait(() => secondRunner.lines[0]?.code === 'e2e4', 'The second engine must keep following the board alone');
        assert.equal(runner.isRunning(ids[0]), false, 'Board changes must not restart a manually stopped engine');
        assert.equal(frame(runner).visible, true, 'stopping the first engine does not hide shared board vision');
        assert.ok(frame(runner).shapes.every(shape => shape.persist));
        assert.equal(frame(runner).evalBar, undefined);
        assert.equal(frame(secondRunner).visible, true);
        runner.stop();
        assert.equal(runner.isRunning(ids[0]), false);
        assert.equal(runner.openedEngines.size, 0);
        const ready = (owner, engineId) => owner.isRunning(engineId)
            && [...owner.runnerFor(engineId).sessions.values()]
                .some(session => session.engineId === engineId && !session.starting);
        restored = new runner.constructor();
        restored.start();
        await wait(() => ready(restored, ids[1]), 'A new runner restores the engine that was still active');
        assert.equal(restored.isRunning(ids[0]), false, 'A killed engine is not restored, even when last selected');
        assert.equal(restored.isRunning(ids[2]), false, 'Options-only engines are not restored');
        assert.equal(restored.selectedEngineId(), ids[0], 'Restoring engines preserves the selected library item');
        restored.selectEngine(ids[0]);
        await wait(() => ready(restored, ids[0]), 'An engine can be reopened after restoration');
        engines.killAllEngines();
        restored.stop();
        reopened = new runner.constructor();
        reopened.start();
        await wait(() => ready(reopened, ids[0]) && ready(reopened, ids[1]),
            'A new runner restores all previously active engines, not just the selected one');
        engines.killAllEngines();
        await wait(() => reopened.openedEngines.size === 0, 'Kill all updates the remembered active set');
        reopened.stop();
        empty = new runner.constructor();
        empty.start();
        assert.deepEqual([...empty.openedEngines], [], 'The next launch restores an explicitly empty active set');
        assert.equal(empty.suspended, true);
        empty.geometry = { readerId: 'fixture' };
        empty.metrics = { clear() {}, close() {}, update: async () => [] };
        empty.position({ state: [1, 0, 'w', 'w', 'w', fen, []], cols: 8, rows: 8, event: 'new' });
        await sleep(100);
        assert.equal(empty.sessions.size, 0, 'Killing every engine stays stopped across launches and board changes');
        empty.stop();
    } finally {
        empty?.stop();
        reopened?.stop();
        restored?.stop();
        runner?.stop();
        if(previousBoard) runner.saveSettings('board-rendering', previousBoard);
        if(savedEngines) {
            for(const id of ids) {
                const index = savedEngines.findIndex(engine => engine.engineId === id);
                if(index !== -1) savedEngines.splice(index, 1);
            }
        }
        hooks.deregister();
        delete globalThis.uciFrames;
        if(previous === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previous;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('only final suggestions skip interim overlay work, while live and infinite searches still draw', async () => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas pv '));
    const previous = process.env.NODE_OPTIONS;
    let runner;
    try {
        const file = path.join(directory, 'fixture.cjs');
        await writeFile(file, `require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
            if(line === 'uci') console.log('uciok');
            else if(line === 'isready') console.log('readyok');
            else if(line === 'go depth 10' || line === 'go infinite') console.log('info depth 1 score cp 12 pv e2e4');
            else if(line === 'next-pv') console.log('info depth 2 score cp 18 pv d2d4');
            else if(line === 'log-only') console.log('info string pondering...');
            else if(line === 'finish') console.log('bestmove g1f3');
        });`);
        process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
        const { savedEngines, sendToProcess } = await import('../appServer/backend/engine.js');
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        const engineId = 'pv-fixture', fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        savedEngines.push({ engineId, path: process.execPath, name: engineId });
        runner.selectEngine(engineId);
        const wait = async predicate => {
            for(let i = 0; i < 300; i++) { if(predicate()) return; await sleep(10); }
            assert.fail('Timed out waiting for fixture output');
        };
        for(const options of [{}, { renderEvalBar: false }, { onlyTopMoves: false }, { searchMode: 'infinite' },
            { renderEvalBar: true, renderOnExternalSite: true, renderingOpacity: 40, evalBarSide: 'left' },
            { renderRawEngineOutput: true, renderOnExternalSite: true, renderingOpacity: 40, rawEngineOutputSide: 'bottom' }]) {
            const settings = runner.saveSettings(engineId, options);
            globalThis.uciFrames = [];
            runner.client = { readyState: 1 };
            runner.geometry = { readerId: 'fixture' };
            runner.position({ state: [1, 0, 'b', 'w', 'w', fen, []], cols: 8, rows: 8, event: 'new' });
            await wait(() => runner.lines[0]?.code === 'e2e4');
            const before = globalThis.uciFrames.length;
            const { id } = [...runner.sessions.values()][0];
            assert.ok(sendToProcess('next-pv', id));
            await wait(() => runner.lines[0]?.code === 'd2d4');
            const arrow = () => globalThis.uciFrames.at(-1)?.shapes[0]?.positions.join('');
            if(settings.onlyTopMoves === false || settings.searchMode === 'infinite') assert.equal(arrow(), 'd2d4');
            else if(settings.renderOnExternalSite && (settings.renderEvalBar || settings.renderRawEngineOutput)) {
                assert.equal(arrow(), undefined, 'live evaluation must not reveal interim move suggestions');
                if(settings.renderEvalBar) {
                    assert.ok(globalThis.uciFrames.length > before);
                    assert.ok(globalThis.uciFrames.at(-1).evalBar.whiteShare > 0.5);
                    assert.equal(globalThis.uciFrames.at(-1).evalBar.opacity, settings.renderingOpacity / 100);
                    assert.equal(globalThis.uciFrames.at(-1).evalBar.side, 'left');
                }
                if(settings.renderRawEngineOutput) {
                    assert.ok(sendToProcess('log-only', id));
                    await wait(() => globalThis.uciFrames.at(-1)?.rawEngineOutput?.lines.includes('info string pondering...'));
                    assert.equal(arrow(), undefined, 'live raw output must not reveal interim move arrows');
                    const output = globalThis.uciFrames.at(-1).rawEngineOutput;
                    assert.equal(output.side, 'bottom');
                    assert.equal(output.opacity, 0.4);
                    assert.ok(output.lines.includes('uciok'), 'include initialization responses, not just parsed searches');
                    assert.ok(output.lines.includes('info depth 2 score cp 18 pv d2d4'));
                }
            } else {
                assert.equal(arrow(), undefined);
                assert.equal(globalThis.uciFrames.length, before, 'a changed PV did not redraw an empty overlay');
            }
            assert.ok(sendToProcess('finish', id));
            await wait(() => arrow() === 'g1f3');
            if(settings.renderRawEngineOutput)
                assert.equal(globalThis.uciFrames.at(-1).rawEngineOutput.lines.at(-1), 'bestmove g1f3');
            runner.stop();
        }
    } finally {
        runner?.stop();
        hooks.deregister();
        delete globalThis.uciFrames;
        if(previous === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previous;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('reset restores native defaults on the current board without resetting another engine or global shortcuts', async () => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas reset '));
    const previous = process.env.NODE_OPTIONS;
    let runner;
    globalThis.uciFrames = [];
    try {
        const childScript = path.join(directory, 'fixture.cjs');
        await writeFile(childScript, `
            let custom = false;
            require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
                if(line === 'uci') console.log('option name Style type string\\nuciok');
                else if(line === 'setoption name Style value custom') custom = true;
                else if(line === 'isready') console.log('readyok');
                else if(line === 'go depth 3' && custom) console.log('bestmove e2e4');
                else if(line === 'go depth 10' && !custom) console.log('bestmove d2d4');
            });`);
        process.env.NODE_OPTIONS = `--require=${JSON.stringify(childScript)}`;
        const { savedEngines } = await import('../appServer/backend/engine.js');
        const { independentRunner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
        runner = independentRunner;
        const [target, other] = ['reset-target', 'reset-other'];
        for(const engineId of [target, other]) savedEngines.push({ engineId, path: process.execPath, name: engineId });
        runner.selectEngine(target);
        const shortcuts = runner.saveShortcuts({ concealAssistance: 'KeyJ', instanceRestart: 'KeyK' });
        runner.client = { readyState: 1 };
        for(const engineId of [target, other]) {
            runner.saveSettings(engineId, { opacity: 85, depth: 3, book: 'opening.epd', personality: 'player.pbin' }, true);
            await runner.setEngineOption(engineId, 'Style', 'custom');
        }
        const otherSettings = runner.settings(other);
        const otherSession = [...runner.sessions.values()].find(session => session.engineId === other);
        runner.geometry = { readerId: 'fixture' };
        const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        runner.position({ state: [1, 0, 'b', 'w', 'w', fen, []], cols: 8, rows: 8, event: 'new' });
        const waitMove = async code => {
            for(let i = 0; i < 300; i++) {
                if(globalThis.uciFrames.at(-1)?.shapes[0]?.positions.join('') === code) return;
                await sleep(10);
            }
            assert.fail(`Expected ${code} on the unchanged board`);
        };
        await waitMove('e2e4');
        assert.deepEqual(runner.resetSettings(target), normalizeEngineSettings());
        await waitMove('d2d4');
        assert.deepEqual((await runner.engineOptions(target)).values, {});
        assert.deepEqual(runner.settings(other), otherSettings);
        assert.deepEqual(runner.settings(target), normalizeEngineSettings(), 'defaults survive changing the cached engine');
        assert.equal((await runner.engineOptions(other)).values.Style, 'custom');
        assert.ok([...runner.sessions.values()].includes(otherSession));
        assert.equal(runner.selectedEngineId(), target);
        assert.deepEqual(runner.shortcuts(), shortcuts);
        const activeSession = [...runner.sessions.values()].find(session => session.engineId === target);
        runner.resetSettings(other);
        assert.ok([...runner.sessions.values()].includes(activeSession), 'resetting an inactive engine leaves analysis alone');
    } finally {
        runner?.stop();
        hooks.deregister();
        delete globalThis.uciFrames;
        if(previous === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previous;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('concealment notifies the app immediately on toggles, shortcut changes and stopping', async () => {
    const hooks = isolateBackend();
    globalThis.uciFrames = [];
    const updates = [];
    globalThis.uciConsoleSend = (channel, state) => {
        if(channel === 'independentVisibility') updates.push(state);
    };
    let runner;
    let allowWhileFocused;
    globalThis.uciShortcutConfig = (_client, _bindings, options) => { allowWhileFocused = options.allowWhileFocused; };
    try {
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        runner.client = { readyState: 1 };
        runner.hidden = false;
        runner.saveShortcuts({ concealAssistance: 'KeyQ' });
        assert.equal(allowWhileFocused('concealAssistance'), false);
        runner.shortcut('concealAssistance');
        assert.equal(allowWhileFocused('concealAssistance'), true);
        assert.equal(allowWhileFocused('instanceRestart'), false);
        assert.deepEqual(updates.at(-1), { hidden: true, key: 'KeyQ' });
        runner.saveShortcuts({ concealAssistance: 'KeyJ' });
        assert.deepEqual(updates.at(-1), { hidden: true, key: 'KeyJ' });
        runner.saveShortcuts({ concealAssistance: '' });
        assert.deepEqual(updates.at(-1), { hidden: false, key: '' });
        runner.saveShortcuts({ concealAssistance: 'KeyQ' });
        runner.shortcut('concealAssistance');
        runner.stop();
        assert.equal(allowWhileFocused('concealAssistance'), false);
        assert.deepEqual(updates.at(-1), { hidden: false, key: 'KeyQ' });
        runner.shortcut('concealAssistance');
    } finally {
        runner?.stop();
        hooks.deregister();
        delete globalThis.uciConsoleSend;
        delete globalThis.uciFrames;
        delete globalThis.uciShortcutConfig;
    }
});

test('restart shortcut searches for a board without an engine and requests stopped capture normally', async t => {
    const hooks = isolateBackend();
    t.after(() => {
        hooks.deregister();
        delete globalThis.uciRescan;
        delete globalThis.uciReaderControl;
    });
    const { independentRunner } = await import('../appServer/backend/independentMode.js');
    const client = { readyState: 1 }, requests = [];
    const runner = Object.assign(Object.create(Object.getPrototypeOf(independentRunner)), {
        client, engine: () => null, clearCandidates() {}, publish() {},
        completedEvaluations: new Map(), dynamicContext: {}, dynamicCurves: new Map(), dynamicGameVersion: 0,
        runners: new Map()
    });
    globalThis.uciRescan = owner => { assert.equal(owner, client); return false; };
    globalThis.uciReaderControl = (owner, message) => requests.push({ owner, message });
    runner.shortcut('instanceRestart');
    await Promise.resolve();
    assert.deepEqual(requests, [{ owner: client, message: { enabled: true, rescan: true } }]);
    assert.equal(runner.awaitingState, true);
    assert.equal(runner.restartPending, true);
    assert.equal(runner.geometry, null);
    globalThis.uciRescan = () => true;
    runner.shortcut('instanceRestart');
    await Promise.resolve();
    assert.equal(requests.length, 1, 'approved running capture is rescanned without requesting permission again');
});

test('independent turn settings, warning searches, auto conceal and restart apply to a stationary board', { timeout: 15000 }, async () => {
    const hooks = isolateBackend();
    const directory = await mkdtemp(path.join(tmpdir(), 'acas policies '));
    const previous = process.env.NODE_OPTIONS;
    let runner;
    globalThis.uciFrames = [];
    try {
        const file = path.join(directory, 'fixture.cjs'), log = path.join(directory, 'commands');
        await writeFile(log, '');
        await writeFile(file, `const fs=require('node:fs'); let fen='', multi=1;
            require('node:readline').createInterface({input:process.stdin}).on('line', cmd => {
                fs.appendFileSync(${JSON.stringify(log)},cmd+'\\n');
                if(cmd==='uci') console.log('option name MultiPV type spin default 1 min 1 max 200\\nuciok');
                else if(cmd==='isready') console.log('readyok');
                else if(cmd.startsWith('setoption name MultiPV')) multi=Number(cmd.split(' ').at(-1));
                else if(cmd.startsWith('position fen ')) fen=cmd.slice(13);
                else if(cmd.startsWith('go ')) {
                    if(fen.includes(' b ')) console.log('info depth 1 score cp 20 pv e7e5\\nbestmove e7e5');
                    else {
                        const move=fen.includes('4P3')?'g1f3':'e2e4';
                        console.log('info depth 1 multipv 1 score cp 500 pv '+move);
                        if(multi>2) console.log('info depth 1 multipv 2 score cp -500 pv d2d4\\ninfo depth 1 multipv 3 score cp 0 pv b1c3');
                        console.log('bestmove '+move);
                    }
                }
            });`);
        process.env.NODE_OPTIONS = `--require=${JSON.stringify(file)}`;
        const { savedEngines } = await import('../appServer/backend/engine.js');
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        const engineId = 'policies-fixture';
        savedEngines.push({ engineId, name: engineId, path: process.execPath });
        runner.selectEngine(engineId);
        runner.saveShortcuts({ concealAssistance: 'KeyQ', instanceRestart: 'KeyR' });
        runner.client = { readyState: 1 };
        runner.hidden = false;
        runner.geometry = { readerId: 'fixture' };
        const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
        const position = () => runner.position({ state: [1, 0, 'w', 'w', 'b', fen, []], cols: 8, rows: 8, event: 'resync' });
        const wait = async (predicate, label) => {
            for(let i = 0; i < 300; i++) { if(await predicate()) return; await sleep(10); }
            assert.fail(label);
        };
        const arrow = code => globalThis.uciFrames.at(-1)?.shapes.some(shape => Array.isArray(shape.positions) && shape.positions.join('') === code);
        position();
        await wait(() => arrow('e7e5'), 'default searches the observed black turn');
        const edit = changes => runner.saveSettings(engineId, { ...runner.settings(engineId), ...changes });
        edit({ onlyCalculateOwnTurn: true });
        await sleep(20);
        assert.deepEqual(globalThis.uciFrames.at(-1).shapes, [], 'own-turn filter clears the enemy suggestion immediately');
        edit({ reverseSide: true });
        await wait(() => arrow('e7e5'), 'reverse side allows black on the unchanged board');
        edit({ reverseSide: false, onlyCalculateOwnTurn: false, alwaysMyTurn: true });
        await wait(() => arrow('g1f3'), 'Always my turn searches white on the unchanged board');
        assert.equal(runner.analysis.fen.split(' ')[1], 'w');
        assert.equal(runner.state[5], fen, 'native drawing identity remains the observed FEN');
        edit({ onlyShowWarningMoves: true });
        await wait(() => runner.done && arrow('d2d4'), 'warning mode receives alternatives and draws only scored warnings');
        assert.ok(!arrow('g1f3'), 'the safe primary is not a warning');
        const commands = await readFile(log, 'utf8');
        assert.match(commands, /setoption name MultiPV value 30/, 'search all legal roots, not only the two displayed suggestions');
        edit({ autoConceal: 30 });
        await wait(() => runner.hidden, 'auto conceal expires independently of board frames');
        assert.equal(globalThis.uciFrames.at(-1).visible, false);
        runner.shortcut('concealAssistance');
        assert.equal(runner.hidden, false);
        await wait(() => runner.hidden, 'unconceal re-arms auto conceal');
        edit({ autoConceal: 0 });
        runner.shortcut('concealAssistance');
        let rescanned;
        globalThis.uciRescan = client => { rescanned = client; };
        const count = (await readFile(log, 'utf8')).split('\n').filter(cmd => cmd.startsWith('go ')).length;
        await runner.restart();
        assert.equal(rescanned, runner.client);
        assert.equal(runner.geometry, null);
        assert.equal(runner.awaitingState, true);
        position();
        await wait(async () => (await readFile(log, 'utf8')).split('\n').filter(cmd => cmd.startsWith('go ')).length > count,
            'the same FEN after a forced rescan still restarts analysis');
    } finally {
        runner?.stop();
        hooks.deregister();
        delete globalThis.uciFrames;
        delete globalThis.uciRescan;
        if(previous === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previous;
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
});

test('selected local UCI executable produces a legal arrow on each side of a board change', {
    skip: !process.env.ACAS_TEST_UCI_ENGINE && 'Set ACAS_TEST_UCI_ENGINE to a trusted local standard-chess engine.', timeout: 30000
}, async t => {
    const hooks = isolateBackend();
    globalThis.uciFrames = [];
    t.after(() => { delete globalThis.uciFrames; hooks.deregister(); });
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner } = await import('../appServer/backend/independentMode.js');
    const { Chess } = await import('../app/assets/engines/libraries/chessjs/chess.js');
    savedEngines.push({ engineId: 'native-smoke', name: 'local fixture', path: process.env.ACAS_TEST_UCI_ENGINE });
    runner.selectEngine('native-smoke');
    runner.client = { readyState: 1 };
    runner.geometry = { readerId: 'fixture' };
    try {
        const { options } = await runner.engineOptions('native-smoke');
        const hash = options.find(option => option.name.toLowerCase() === 'hash' && option.type === 'spin');
        if(hash) await runner.setEngineOption('native-smoke', hash.name, Math.max(hash.min ?? 1, Math.min(16, hash.max ?? 16)));
        runner.saveSettings('native-smoke', { ...runner.settings('native-smoke'), depth: 3, suggestions: 1 });
        const chess = new Chess();
        for(let ply = 0; ply < 2; ply++) {
            const fen = chess.fen();
            runner.position({ state: [1, ply, 'w', 'w', chess.turn(), fen, []], cols: 8, rows: 8, event: ply ? 'move' : 'new' });
            let squares;
            const deadline = Date.now() + 5000;
            while(Date.now() < deadline) {
                const frame = globalThis.uciFrames.at(-1);
                if(frame?.positionId === fen && frame.visible && frame.shapes.length) { squares = frame.shapes[0].positions; break; }
                await sleep(10);
            }
            assert.ok(squares && chess.move({ from: squares[0], to: squares[1] }), 'native engine arrow is legal on the actual board');
        }
    } finally { runner.stop(); }
});
