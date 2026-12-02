import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createMetricShapes, createPieceEvalShapes } from '../app/assets/js/instance/metricGeometry.js';
import { IndependentMetrics, metricBrowserFiles } from '../appServer/backend/independentMetrics.js';
import { normalizeOverlay } from '../appServer/backend/screenOverlayProtocol.js';

const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const input = settings => ({ fen, playerColor: 'w', variant: 'chess', squareSize: 64,
    settings: { renderOnExternalSite: true, ...settings } });
const generate = settings => createMetricShapes(input(settings));
const asOverlay = shapes => shapes.map((shape, id) => ({
    id, type: shape.shapeType, positions: shape.shapeSquare, config: shape.shapeConfig,
    display: '', animations: [], persist: true, ...(shape.pixelArt ? { pixelArt: shape.pixelArt } : {})
}));

test('pixel art hints survive GUI visual commands, capture publishing and native validation', async () => {
    const globals = await readFile(path.resolve('app', 'assets', 'js', 'globals.js'), 'utf8');
    const make = new Function(globals.slice(globals.indexOf('function CREATE_BOARD_DRAWER_MOVE_OBJ('),
        globals.indexOf('function FORMAT_MOVE_OBJ_TO_EXTERNAL_SITE(')) + '\nreturn CREATE_BOARD_DRAWER_MOVE_OBJ;')();
    const source = await readFile(path.resolve('app', 'assets', 'js', 'screenBoard', 'overlay.js'), 'utf8');
    const sent = [];
    const CaptureOverlay = new Function('sendScreenOverlay', 'clearScreenOverlay',
        source.replace(/^import .*[\r\n]+/, '').replace('export class CaptureOverlay', 'class CaptureOverlay')
        + '\nreturn CaptureOverlay;')(snapshot => sent.push(snapshot), () => {});
    const position = '4k3/8/8/3r4/3Q4/8/8/4K3 w - - 0 1';
    const descriptors = [...createMetricShapes({
        ...input({ renderPiecePlayerCapture: true, renderPieceEnemyCapture: true, renderSquareContested: true }), fen: position
    }), ...generate({ renderKnightVision: true })];
    const overlay = new CaptureOverlay({
        id: 'pixel-capture', dims: '8x8', state: [null, null, null, 'w', 'w', position]
    });
    overlay.update({ browser: 'capture', readerId: 'pixel-test', innerWidth: 640, innerHeight: 640,
        rect: { left: 0, top: 0, width: 640, height: 640 } });
    overlay.render(descriptors.map(shape => make(null, shape, 'default', 'metric').data));
    await new Promise(resolve => setImmediate(resolve));
    const safe = normalizeOverlay(sent.at(-1));
    assert.deepEqual(safe.shapes.map(shape => shape.pixelArt).filter(Boolean).sort(),
        descriptors.map(shape => shape.pixelArt).filter(Boolean).sort());
    assert.deepEqual([...new Set(safe.shapes.map(shape => shape.pixelArt).filter(Boolean))].sort(),
        ['blood', 'drop', 'fire', 'halo', 'knight']);
});

test('all square settings and dots use the shared geometry and overlay protocol', () => {
    for(const [setting, color] of [
        ['renderSquarePlayer', 'green'], ['renderSquareEnemy', 'red'],
        ['renderSquareContested', 'orange'], ['renderSquareSafe', 'cyan']
    ]) {
        const squares = generate({ [setting]: true });
        assert.ok(squares.some(shape => shape.shapeType === 'rectangle' && shape.shapeConfig.style.includes(color)), setting);
        const dots = generate({ [setting]: true, renderSquareAsDots: true });
        assert.equal(dots.length, squares.filter(shape => shape.shapeType === 'rectangle').length);
        assert.ok(dots.every(shape => shape.shapeType === 'text' && shape.shapeConfig.text === '●'), setting);
        assert.deepEqual(dots.map(shape => shape.shapeSquare),
            squares.filter(shape => shape.shapeType === 'rectangle').map(shape => shape.shapeSquare));
    }
});

test('each capture setting marks actual dangerous pieces, independently of vision side', () => {
    const position = '4k3/8/8/3r4/3Q4/8/8/4K3 w - - 0 1';
    const own = createMetricShapes({ ...input({ renderPiecePlayerCapture: true }), fen: position });
    const enemy = createMetricShapes({ ...input({ renderPieceEnemyCapture: true }), fen: position });
    assert.ok(own.some(shape => shape.shapeSquare === 'd4' && shape.shapeConfig.text === '💧'));
    assert.ok(enemy.some(shape => shape.shapeSquare === 'd5' && shape.shapeConfig.text === '🩸'));
    assert.deepEqual(createMetricShapes({
        ...input({ renderPiecePlayerCapture: true, renderVisionSide: 'enemy' }), fen: position
    }), own);
});

test('diagonal/straight long range and knight vision honor both side filters and orientation', () => {
    const position = 'r3k1n1/8/2b5/8/8/2B5/8/R3K1N1 w - - 0 1';
    for(const flag of ['renderPieceLongRange', 'renderPieceLongRangeStraight', 'renderKnightVision']) {
        const shapes = side => createMetricShapes({
            ...input({ [flag]: true, renderVisionSide: side }), fen: position
        });
        const both = shapes('both'), own = shapes('own'), enemy = shapes('enemy');
        assert.ok(own.length > 0 && enemy.length > 0, flag);
        assert.ok(own.every(shape => shape.shapeConfig.style.startsWith('fill: lime;')), flag);
        assert.ok(enemy.every(shape => shape.shapeConfig.style.startsWith('fill: red;')), flag);
        assert.ok(both.length > 0);
        const blackOwn = createMetricShapes({
            ...input({ [flag]: true, renderVisionSide: 'own' }), fen: position, playerColor: 'b'
        });
        assert.ok(blackOwn.every(shape => shape.shapeConfig.style.startsWith('fill: lime;')));
        const squares = shapes => shapes.flatMap(shape => shape.shapeSquare).sort();
        assert.deepEqual(squares(blackOwn), squares(enemy), flag);
    }
});

test('contribution text preserves negative counterfactual values and rejects nonfinite scores', () => {
    const shapes = createPieceEvalShapes({
        a1: { eval: -2.35 }, b2: { eval: 12.3 }, c3: { eval: NaN }, d4: { eval: Infinity }
    });
    assert.deepEqual(shapes.map(shape => [shape.shapeSquare, shape.shapeConfig.text]), [['a1', '-2.4'], ['b2', '12']]);
});

test('all normal shape descriptors are accepted by the overlay for smooth and dither renderers', () => {
    const settings = Object.fromEntries(['renderSquarePlayer', 'renderSquareEnemy', 'renderSquareContested',
        'renderSquareSafe', 'renderPiecePlayerCapture', 'renderPieceEnemyCapture', 'renderPieceLongRange',
        'renderPieceLongRangeStraight', 'renderKnightVision'].map(key => [key, true]));
    for(const dots of [false, true]) {
        const shapes = asOverlay([...generate({ ...settings, renderSquareAsDots: dots }),
            ...createPieceEvalShapes({ a1: { eval: -0.5 } })]);
        const overlay = normalizeOverlay({
            instanceId: 'independent', visible: true, orientation: 'w', dimensions: [8, 8], shapes,
            geometry: { browser: 'capture', readerId: 'metrics-test', innerWidth: 800, innerHeight: 800,
                rect: { left: 0, top: 0, width: 800, height: 800 } }
        });
        assert.equal(overlay.shapes.length, shapes.length);
        assert.ok(overlay.shapes.every(shape => shape.persist));
        assert.ok(overlay.shapes.some(shape => shape.pixelArt === 'knight'));
        assert.deepEqual(overlay.shapes.map(shape => shape.pixelArt), shapes.map(shape => shape.pixelArt));
    }
});

function harness() {
    const events = [], errors = [], requests = [], cancellations = [];
    let hooks, closes = 0, starts = 0;
    const metrics = new IndependentMetrics({
        report: error => errors.push(error),
        createTransport: async callbacks => {
            starts++;
            hooks = callbacks;
            return {
                request: (input, revision) => requests.push({ input, revision }),
                cancel: revision => cancellations.push(revision),
                close: () => { closes++; }
            };
        }
    });
    return { metrics, events, errors, requests, cancellations,
        publish: shapes => events.push(shapes),
        get hooks() { return hooks; }, get closes() { return closes; }, get starts() { return starts; } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('disabled external rendering/all drawing flags are lazy; dots alone do not start analysis', async () => {
    const h = harness();
    assert.deepEqual(await h.metrics.update(input({ renderOnExternalSite: false, renderSquarePlayer: true }), h.publish), []);
    assert.deepEqual(await h.metrics.update(input({}), h.publish), []);
    assert.deepEqual(await h.metrics.update(input({ renderSquareAsDots: true }), h.publish), []);
    assert.equal(h.starts, 0);
    h.metrics.close();
});

test('vision publishes independently, same inputs dedupe, and contributions use their own lane', async () => {
    const h = harness();
    const pending = h.metrics.update(input({ enableEveryPieceEvals: true, renderSquarePlayer: true }), h.publish);
    await tick();
    const { revision, input: sent } = h.requests[0];
    assert.equal(sent.settings.enableEveryPieceEvals, true);
    h.hooks.onMessage({ revision, shapes: ['vision'], done: false });
    assert.deepEqual(h.events.at(-1), ['vision']);
    const repeated = h.metrics.update(input({ enableEveryPieceEvals: true, renderSquarePlayer: true }), h.publish);
    assert.equal(repeated, pending);
    assert.equal(h.requests.length, 1);
    h.hooks.onMessage({ revision, shapes: ['vision', 'counterfactual contributions'], done: true });
    assert.deepEqual(await pending, ['vision', 'counterfactual contributions']);
    assert.equal(h.starts, 1);
    h.metrics.close();
    await tick();
    assert.equal(h.closes, 1);
});

test('position/settings/geometry changes cancel stale results and clear cancels in-flight contributions', async () => {
    const h = harness();
    const first = h.metrics.update(input({ enableEveryPieceEvals: true }), h.publish);
    await tick();
    const firstRevision = h.requests[0].revision;
    const second = h.metrics.update({ ...input({ renderKnightVision: true }), squareSize: 50 }, h.publish);
    assert.deepEqual(await first, []);
    await tick();
    assert.ok(h.cancellations.length);
    h.hooks.onMessage({ revision: firstRevision, shapes: ['stale'], done: true });
    assert.deepEqual(h.events.at(-1), []);
    const secondRevision = h.requests[1].revision;
    h.metrics.clear();
    assert.deepEqual(await second, []);
    h.hooks.onMessage({ revision: secondRevision, shapes: ['also stale'], done: true });
    assert.deepEqual(h.events.at(-1), []);
    h.metrics.close();
});

test('closing during lazy startup releases its eventual hidden renderer without running a job', async () => {
    let release, closes = 0, requests = 0;
    const metrics = new IndependentMetrics({
        createTransport: () => new Promise(resolve => { release = () => resolve({
            request() { requests++; }, cancel() {}, close() { closes++; }
        }); })
    });
    const pending = metrics.update(input({ renderSquareSafe: true }), () => {});
    await tick();
    metrics.close();
    release();
    assert.deepEqual(await pending, []);
    await tick();
    assert.equal(requests, 0);
    assert.ok(closes >= 1);
});

test('confirmed updates retain complete metrics across slow partial results and rapid moves', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    t.after(() => h.metrics.close());
    const settings = { renderSquarePlayer: true };
    const first = h.metrics.update(input(settings), h.publish);
    await tick();
    h.hooks.onMessage({ revision: h.requests[0].revision, shapes: ['old vision'], done: true });
    await first;
    h.metrics.clear({ retain: true });
    const next = { ...input(settings), fen: fen.replace(' w ', ' b ') };
    const second = h.metrics.update(next, h.publish);
    await tick();
    const revision = h.requests[1].revision;
    h.hooks.onMessage({ revision, shapes: ['partial attack map'], done: false });
    t.mock.timers.tick(2500);
    assert.deepEqual(h.events.at(-1), ['old vision']);
    h.metrics.update(next, h.publish);
    h.metrics.clear({ retain: true });
    await second;
    const third = h.metrics.update(input(settings), h.publish);
    await tick();
    t.mock.timers.tick(1);
    assert.deepEqual(h.events.at(-1), ['old vision']);
    h.hooks.onMessage({ revision, shapes: ['stale'], done: true });
    assert.deepEqual(h.events.at(-1), ['old vision']);
    h.hooks.onMessage({ revision: h.requests[2].revision, shapes: ['fresh vision'], done: true });
    assert.deepEqual(await third, ['fresh vision']);
});

test('unconfirmed metrics expire after two seconds, without extending on repeated pauses', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    t.after(() => h.metrics.close());
    h.metrics.onShapes = h.publish;
    h.metrics.publish(['old vision']);
    h.metrics.clear({ retain: true });
    t.mock.timers.tick(1999);
    assert.deepEqual(h.events.at(-1), ['old vision']);
    h.metrics.clear({ retain: true });
    t.mock.timers.tick(1);
    assert.deepEqual(h.events.at(-1), []);
});

test('fresh metrics replace retained layers immediately and explicit clearing never waits', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    t.after(() => h.metrics.close());
    const settings = { renderSquarePlayer: true };
    const first = h.metrics.update(input(settings), h.publish);
    await tick();
    h.hooks.onMessage({ revision: h.requests[0].revision, shapes: ['old'], done: true });
    await first;
    h.metrics.clear({ retain: true });
    const second = h.metrics.update({ ...input(settings), squareSize: 50 }, h.publish);
    await tick();
    t.mock.timers.tick(100);
    h.hooks.onMessage({ revision: h.requests[1].revision, shapes: ['new'], done: true });
    assert.deepEqual(await second, ['new']);
    t.mock.timers.tick(1900);
    assert.deepEqual(h.events.at(-1), ['new']);
    h.metrics.clear({ retain: true });
    const empty = h.metrics.update(input(settings), h.publish);
    await tick();
    h.hooks.onMessage({ revision: h.requests[2].revision, shapes: [], done: true });
    assert.deepEqual(await empty, []);
    assert.deepEqual(h.events.at(-1), []);
    h.metrics.publish(['visible']);
    h.metrics.clear({ retain: true });
    h.metrics.clear();
    assert.deepEqual(h.events.at(-1), []);
});

test('current failures are reported and rejected, while already-published attack maps remain available', async () => {
    const h = harness();
    const pending = h.metrics.update(input({ enableEveryPieceEvals: true }), h.publish);
    await tick();
    const { revision } = h.requests[0];
    h.hooks.onMessage({ revision, shapes: ['vision'], done: false });
    const rejection = assert.rejects(pending, /Unsupported Fairy variant/);
    h.hooks.onMessage({ revision, error: 'Unsupported Fairy variant: example', done: true });
    await rejection;
    assert.equal(h.errors.length, 1);
    assert.deepEqual(h.events.at(-1), ['vision']);
    await tick();
    assert.equal(h.closes, 1);
    h.metrics.close();
});

test('idle renderer failures are reported and the next position rebuilds its isolated lane', async () => {
    const h = harness();
    const first = h.metrics.update(input({ renderSquarePlayer: true }), h.publish);
    await tick();
    h.hooks.onMessage({ revision: h.requests[0].revision, shapes: ['vision'], done: true });
    await first;
    h.hooks.onFailure(new Error('Independent metric renderer stopped.'));
    await tick();
    assert.equal(h.errors.length, 1);
    assert.equal(h.closes, 1);
    const second = h.metrics.update({ ...input({ renderSquarePlayer: true }), fen: fen.replace(' w ', ' b ') }, h.publish);
    await tick();
    assert.equal(h.starts, 2);
    h.hooks.onMessage({ revision: h.requests[1].revision, shapes: ['fresh vision'], done: true });
    assert.deepEqual(await second, ['fresh vision']);
    h.metrics.close();
});

test('packaging allowlist covers actual static module imports and Fairy worker assets', async () => {
    const files = new Set(metricBrowserFiles);
    for(const file of metricBrowserFiles) {
        if(!file.endsWith('.js') || file.includes('fairy-stockfish-nnue.wasm')) continue;
        const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
        for(const match of source.matchAll(/(?:from\s*['"]|import\s*['"])(\.[^'"]+)['"]/g)) {
            const resolved = new URL(match[1], new URL(`../${file}`, import.meta.url));
            const relative = resolved.pathname.slice(new URL('../', import.meta.url).pathname.length);
            assert.ok(files.has(relative), `${file} imports unpackaged ${relative}`);
        }
    }
    const config = JSON.parse(await readFile(new URL('../appServer/package.json', import.meta.url), 'utf8')).build;
    const runtime = config.extraResources.find(entry => entry.to === 'acas').filter;
    const source = config.extraFiles.find(entry => entry.to === 'source').filter;
    const translations = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    for(const file of [...metricBrowserFiles, 'assets/i18n/meta.json',
        ...translations.availableLanguages.map(([id]) => `assets/i18n/${id}.json`),
        ...['AUTHORS', 'Copying.txt', 'package.json'].map(name => `app/assets/engines/fairy-stockfish-nnue.wasm/${name}`)]) {
        assert.ok(runtime.some(pattern => path.posix.matchesGlob(file, pattern)), `runtime omits ${file}`);
        assert.ok(source.some(pattern => path.posix.matchesGlob(file, pattern)), `source omits ${file}`);
    }
});

test('hidden Electron renderer runs bundled counterfactual evaluations without visible windows', { timeout: 120000 }, async t => {
    if(process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
        return t.skip('Electron requires a display server, even for an invisible renderer');
    const require = createRequire(new URL('../appServer/package.json', import.meta.url));
    let executable;
    try { executable = require('electron'); }
    catch { return t.skip('Electron is not installed'); }
    if(!existsSync(executable)) return t.skip('Electron binary is not installed');
    const profile = path.resolve('tests', `independent-metrics-profile-${process.pid}`);
    await mkdir(profile);
    const env = { ...process.env, ACAS_METRIC_TEST_PROFILE: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(executable, [path.resolve('tests', 'fixtures', 'independent-metrics-electron.mjs')],
        { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const timer = setTimeout(() => child.kill(), 110000);
    try {
        const code = await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', resolve);
        });
        assert.equal(code, 0, output);
        assert.match(output, /INDEPENDENT_METRICS_OK/);
        t.diagnostic(output.match(/INDEPENDENT_METRICS_OK[^\r\n]*/)?.[0] || output);
    } finally {
        clearTimeout(timer);
        if(child.exitCode === null) child.kill();
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
});
