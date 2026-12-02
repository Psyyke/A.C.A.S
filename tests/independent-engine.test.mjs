import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Real child processes, pipes and engine runner. No Electron window, user settings or desktop input.
function isolateBackend() {
    const mock = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
    return registerHooks({ resolve(specifier, context, next) {
        if(specifier === 'electron-store') return mock('export default class { data = new Map(); get(k,v){ return this.data.get(k) ?? v; } set(k,v){ this.data.set(k,v); } }');
        if(specifier === 'electron') return mock("export const app = { isPackaged: false, getVersion: () => '1.2.3-test' };");
        if(context.parentURL?.includes('/appServer/backend/')) {
            if(specifier === './main.js') return mock(`export const mainWindow = { isDestroyed: () => !globalThis.uciConsoleSend,
                webContents: { send: (...args) => globalThis.uciConsoleSend(...args) } };`);
            if(specifier === './server.js') return mock('export function sendUciLineToClient(line){ globalThis.uciForward?.(line); } export function sendEngineDeathCertificateToClient(){}');
            if(specifier === './screenOverlay.js') return mock(`export const desktopBoardReader = { disconnect(){}, rescan(client){ globalThis.uciRescan?.(client); return true; } }, screenOverlayInput = { disconnectShortcuts(){}, configureShortcuts(){} },
                screenOverlays = { disconnect(){}, receive(_client, frame){ globalThis.uciFrames.push(frame); } };`);
        }
        return next(specifier, context);
    } });
}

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
        assert.equal(body.embeds[0].title, 'A.C.A.S v1.2.3-test');
        assert.equal(body.embeds[0].color, 0x4d4d4d);
    } finally {
        runner.webhook.request = request;
        runner.webhook.nextAt = 0;
        runner.resetSettings(engine.engineId);
        savedEngines.splice(savedEngines.indexOf(engine), 1);
        hooks.deregister();
    }
});

test('board vision follows individual settings without the old external-rendering switch', async () => {
    const hooks = isolateBackend();
    const { savedEngines } = await import('../appServer/backend/engine.js');
    const { independentRunner: runner, normalizeEngineSettings } = await import('../appServer/backend/independentMode.js');
    const engine = { engineId: 'metric-layer-fixture', path: process.execPath, name: 'fixture' };
    const keys = ['engineId', 'cachedSettings', 'client', 'state', 'analysis', 'dims', 'geometry',
        'metrics', 'metricKey', 'metricShapes'];
    const previous = Object.fromEntries(keys.map(key => [key, runner[key]]));
    const updates = [];
    let clears = 0;
    savedEngines.push(engine);
    try {
        runner.engineId = engine.engineId;
        const settings = normalizeEngineSettings({ renderOnExternalSite: false, renderSquarePlayer: true });
        assert.equal(Object.hasOwn(settings, 'renderOnExternalSite'), false);
        runner.cachedSettings = { engineId: engine.engineId, value: settings };
        runner.client = {};
        runner.state = [1, 0, 'w', 'w', 'w', '7k/8/8/8/8/8/8/K7 w - - 0 1', []];
        runner.analysis = { playerColor: 'w' };
        runner.dims = [8, 8];
        runner.geometry = { rect: { width: 800 } };
        runner.metrics = { update: async input => { updates.push(input); }, clear: () => { clears++; } };
        runner.refreshMetrics();
        assert.equal(updates.length, 1);
        assert.equal(updates[0].settings.renderSquarePlayer, true);
        runner.cachedSettings.value = normalizeEngineSettings({ renderSquareAsDots: true });
        runner.refreshMetrics();
        assert.equal(updates.length, 1);
        assert.equal(clears, 1);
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
        assert.equal(payload.embeds[0].title, 'A.C.A.S v1.2.3-test');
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
        for(const settings of [{}, { onlyTopMoves: false }, { searchMode: 'infinite' }]) {
            runner.saveSettings(engineId, settings);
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
            else {
                assert.equal(arrow(), undefined);
                assert.equal(globalThis.uciFrames.length, before, 'a changed PV did not redraw an empty overlay');
            }
            assert.ok(sendToProcess('finish', id));
            await wait(() => arrow() === 'g1f3');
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
    try {
        ({ independentRunner: runner } = await import('../appServer/backend/independentMode.js'));
        runner.client = { readyState: 1 };
        runner.hidden = false;
        runner.saveShortcuts({ concealAssistance: 'KeyQ' });
        runner.shortcut('concealAssistance');
        assert.deepEqual(updates.at(-1), { hidden: true, key: 'KeyQ' });
        runner.saveShortcuts({ concealAssistance: 'KeyJ' });
        assert.deepEqual(updates.at(-1), { hidden: true, key: 'KeyJ' });
        runner.saveShortcuts({ concealAssistance: '' });
        assert.deepEqual(updates.at(-1), { hidden: false, key: '' });
        runner.saveShortcuts({ concealAssistance: 'KeyQ' });
        runner.shortcut('concealAssistance');
        runner.stop();
        assert.deepEqual(updates.at(-1), { hidden: false, key: 'KeyQ' });
        runner.shortcut('concealAssistance');
    } finally {
        runner?.stop();
        hooks.deregister();
        delete globalThis.uciConsoleSend;
        delete globalThis.uciFrames;
    }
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
