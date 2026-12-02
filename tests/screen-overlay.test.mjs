import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { normalizeOverlay, overlayBounds } from '../appServer/backend/screenOverlayProtocol.js';
import { ScreenOverlayManager } from '../appServer/backend/screenOverlayManager.js';
import { parseClientMessage } from '../appServer/backend/uciCommand.js';
import { matchCaptureBoard, CaptureBoardMatcher } from '../appServer/backend/captureBoardMatcher.js';
import { CaptureBoardResolver } from '../appServer/backend/captureBoardResolver.js';
import * as vision from '../app/assets/js/screenBoard/vision.js';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

const shape = (id = 1) => ({ id, type: 'arrow', positions: ['a1', 'h8'],
    config: { lineWidth: 15, style: 'fill:limegreen;stroke:rgb(0 0 0 / 50%);stroke-width:0.5%;' },
    display: '', animations: [] });
const snapshot = () => ({ instanceId: 'board-1', visible: true,
    geometry: { screenX: 100, screenY: 50, outerWidth: 1000, outerHeight: 800, innerWidth: 980,
        innerHeight: 700, dpr: 1.5, browser: 'chromium', rect: { left: 20, top: 30, width: 400, height: 400 } },
    orientation: 'w', dimensions: [8, 8], shapes: [shape()] });
const screen = {
    screenToDipPoint: ({ x, y }) => ({ x: Math.round(x / 1.5), y: Math.round(y / 1.5) }),
    getDisplayNearestPoint: () => ({ scaleFactor: 1.5 }),
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }]
};

test('validation bounds shapes and preserves safe current drawing values', () => {
    const data = snapshot();
    data.shapes[0].config = { style: 'fill:limegreen; stroke-width:0.5%; font-size:12px; opacity:0.5; filter:brightness(1.5); font-family:Arial,sans-serif; font-weight:900; paint-order:stroke; stroke-width:0.06em;',
        text: '♞<script>' };
    data.shapes[0].animations = [{ start: 1000, keyframes: [
        { opacity: 0, strokeOpacity: 1 },
        { opacity: 1, offset: 1 }
    ], options: { duration: 1000, fill: 'forwards' } }];
    const safe = normalizeOverlay(data).shapes[0];
    assert.equal(safe.config.style, 'fill:limegreen;stroke-width:0.5%;font-size:12px;opacity:0.5;filter:brightness(1.5);font-family:Arial,sans-serif;font-weight:900;paint-order:stroke;stroke-width:0.06em;');
    assert.equal(safe.config.text, '♞<script>');
    assert.equal(safe.config.existingElem, undefined);
    assert.deepEqual(safe.animations[0].keyframes[0], { opacity: 0, strokeOpacity: 1 });
    assert.deepEqual(safe.animations[0].options, { duration: 1000, fill: 'forwards' });
    data.shapes.push(shape());
    assert.throws(() => normalizeOverlay(data), /Invalid shape/);
    data.shapes = [shape()];
    data.geometry.rect.left = -1;
    assert.throws(() => normalizeOverlay(data), /outside/);
    data.geometry.rect.left = 0;
    data.shapes[0].positions = ['a1', 'z99'];
    assert.throws(() => normalizeOverlay(data), /positions/);
    data.shapes = Array.from({ length: 1024 }, (_, i) => shape(i));
    assert.equal(normalizeOverlay(data).shapes.length, 1024);
    data.shapes = Array.from({ length: 8193 }, (_, i) => shape(i));
    assert.throws(() => normalizeOverlay(data), /8192 shapes/);
    data.dimensions = [69, 69];
    data.shapes = [shape()];
    data.shapes[0].positions = ['a1', String.fromCharCode(165) + '69'];
    assert.doesNotThrow(() => normalizeOverlay(data));
    data.dimensions = [70, 69];
    assert.throws(() => normalizeOverlay(data), /board/);
    assert.equal(parseClientMessage(JSON.stringify({ type: 'screenOverlay', msg: 'x'.repeat(5000) })).type, 'screenOverlay');
    assert.equal(parseClientMessage(JSON.stringify({ type: 'screenOverlay', msg: 'x'.repeat(300000) })).type, 'screenOverlay');
    assert.throws(() => parseClientMessage(JSON.stringify({ type: 'screenOverlay', msg: 'x'.repeat(524289) })), /too long/);
});

test('unsupported or unsafe drawing fields produce explicit status errors, even while hidden', () => {
    const changes = [
        [s => { s.type = 'futureShape'; }, /Unsupported overlay shape type/],
        [s => { s.unsupported = 'style.transform'; }, /Unsupported shape field: unsupported/],
        [s => { s.config.existingElem = {}; }, /Unsupported shape config field: existingElem/],
        [s => { s.config.style = 'background-image:url(https://evil);'; }, /Unsupported shape style: background-image/],
        [s => { s.config.style = 'fill:url(https://evil);'; }, /shape style value: fill/],
        [s => { s.config.style = 'fill'; }, /Invalid shape style declaration/],
        [s => { s.animations = [{ start: 0, keyframes: [{ opacity: 1, unknown: 0 }], options: {} }]; }, /keyframe field: unknown/],
        [s => { s.animations = [{ start: 0, keyframes: [{ opacity: 2 }], options: {} }]; }, /keyframe value: opacity/],
        [s => { s.animations = [{ start: 0, keyframes: [{ opacity: 1 }], options: { composite: 'replace' } }]; }, /animation option field: composite/],
        [s => { s.animations = [{ start: 0, keyframes: [{ opacity: 1 }], options: { duration: 60001 } }]; }, /option value: duration/],
        [s => { s.animations = [{ start: 0, keyframes: [{ opacity: 1, offset: 1 }, { opacity: 0, offset: 0 }], options: {} }]; }, /nondecreasing/],
        [s => { s.animations = [{ start: 0, extra: true, keyframes: [{ opacity: 1 }], options: {} }]; }, /Unsupported animation field: extra/]
    ];
    for(const [change, expected] of changes) {
        const data = snapshot();
        change(data.shapes[0]);
        assert.throws(() => normalizeOverlay(data), expected);
        let status;
        const manager = new ScreenOverlayManager({ screen, createWindow: () => assert.fail(),
            report: (_client, message) => { status = message; } });
        data.visible = false;
        data.geometry.rect.left = -20;
        manager.receive({}, data);
        assert.match(status.error, expected);
        assert.equal(status.message, status.error);
    }
});

test('shape descriptors are bounded strings and never markup', () => {
    const data = snapshot();
    Object.assign(data.shapes[0], { ariaLabel: '♞ <script>', title: '<img src=x onerror=alert(1)>' });
    assert.equal(normalizeOverlay(data).shapes[0].title, data.shapes[0].title);
    data.shapes[0].title = 'x'.repeat(1025);
    assert.throws(() => normalizeOverlay(data), /descriptor: title/);
    data.shapes[0].title = {};
    assert.throws(() => normalizeOverlay(data), /descriptor: title/);
});

test('converts Chromium and Firefox geometry with scaling and rejects off-screen boards', () => {
    const g = snapshot().geometry;
    assert.deepEqual(overlayBounds(g, screen, 'win32'), { x: 130, y: 170, width: 400, height: 400 });
    assert.deepEqual(overlayBounds(g, screen, 'win32', { x: 15, y: -30 }),
        { x: 140, y: 150, width: 400, height: 400 });
    const zoomed = { ...g, innerWidth: 784, innerHeight: 560, dpr: 1.875 };
    assert.deepEqual(overlayBounds(zoomed, screen, 'win32'), { x: 135, y: 178, width: 500, height: 500 });
    assert.doesNotThrow(() => normalizeOverlay({ ...snapshot(), geometry: {
        ...g, innerWidth: 1225, innerHeight: 875, dpr: 1.2
    } }));
    Object.assign(g, { browser: 'firefox', mozInnerScreenX: 120, mozInnerScreenY: 200 });
    assert.deepEqual(overlayBounds(g, screen, 'win32'), { x: 140, y: 230, width: 400, height: 400 });
    assert.deepEqual(overlayBounds(g, screen, 'win32', { x: -15, y: 30 }),
        { x: 130, y: 250, width: 400, height: 400 });
    g.mozInnerScreenX = 5000;
    assert.equal(overlayBounds(g, screen, 'win32'), null);
});

test('offsets are optional bounded whole physical pixels', () => {
    const data = snapshot();
    assert.deepEqual(normalizeOverlay(data).offset, { x: 0, y: 0 });
    data.offset = { x: -1000, y: 1000 };
    assert.deepEqual(normalizeOverlay(data).offset, data.offset);
    for(const offset of [{ x: 1001, y: 0 }, { x: 1.5, y: 0 }, { x: 0 }, { x: 0, y: 0, extra: true }]) {
        data.offset = offset;
        assert.throws(() => normalizeOverlay(data), /offset/);
    }
});

function capturedBoard({ x = 256, y = 128, size = 384, width = 1100, height = 750, cols = 8, rows = 8 } = {}) {
    const data = new Uint8ClampedArray(width * height * 4);
    for(let i = 0; i < data.length; i += 4) data.set([40, 43, 48, 255], i);
    const square = size / cols, boardHeight = square * rows;
    for(let py = y; py < y + boardHeight; py++) for(let px = x; px < x + size; px++) {
        const file = Math.floor((px - x) / square), rank = Math.floor((py - y) / square);
        let rgb = (file + rank) % 2 ? [181, 136, 99] : [240, 217, 181];
        const dx = (px - x) % square / square - 0.5, dy = (py - y) % square / square - 0.5;
        if((rank < 2 || rank >= rows - 2 || file === 4 && rank === 4)
            && dx * dx + dy * dy < (0.03 + file * 0.005)) rgb = rank < 2 ? [25, 30, 35] : [250, 245, 240];
        data.set([...rgb, 255], (py * width + px) * 4);
    }
    const image = { width, height, data };
    const tile = vision.extractBoard(image, { x, y, w: size, h: boardHeight }, 64, 64, 1);
    const reference = [];
    for(let i = 0; i < tile.data.length; i += 4) reference.push(...tile.data.slice(i, i + 3));
    return { image, reference };
}

test('a board touching the capture edges yields usable overlay geometry', () => {
    for(const [x, y, cols, rows] of [[0, 0, 8, 8], [0, 96, 10, 8], [96, 0, 10, 10], [96, 96, 8, 8]]) {
        const size = 400, width = x + size, height = y + size * rows / cols;
        const { image } = capturedBoard({ x, y, size, width, height, cols, rows });
        const board = vision.locateOnScreen(vision.imageSampler(image), width, height);
        assert.ok(board && board.cols === cols && board.rows === rows);
        const rect = { left: board.x, top: board.y, width: board.w, height: board.h };
        const safe = normalizeOverlay({ ...snapshot(), dimensions: [cols, rows],
            geometry: { browser: 'capture', readerId: 'native', innerWidth: width, innerHeight: height, rect } });
        assert.ok(Math.abs(safe.geometry.rect.left - x) <= 1 && Math.abs(safe.geometry.rect.top - y) <= 1);
        assert.ok(Math.abs(rect.width - size) <= 1 && Math.abs(rect.height - (height - y)) <= 1);
        assert.ok(rect.left + rect.width <= width && rect.top + rect.height <= height);
    }
});

test('capture matching maps monitor and tab pixels to the visible display, not the GUI viewport', () => {
    const shared = capturedBoard();
    for(const scale of [1, 1.25, 1.5, 2]) {
        const x = 310, y = 174, size = 432;
        const visible = capturedBoard({ x, y, size });
        const display = { bounds: { x: -1100 / scale, y: -70, width: 1100 / scale, height: 750 / scale }, scaleFactor: scale };
        const result = matchCaptureBoard(shared.reference, [{ image: visible.image, display }], vision, [8, 8]);
        assert.ok(result, `match at scale ${scale}`);
        const expected = { x: Math.round(display.bounds.x + x / scale), y: Math.round(display.bounds.y + y / scale),
            width: Math.round(size / scale), height: Math.round(size / scale) };
        for(const key of Object.keys(expected))
            assert.ok(Math.abs(result[key] - expected[key]) <= 2, `${scale} ${key}: ${result[key]} vs ${expected[key]}`);
    }
    const display = { bounds: { x: 0, y: 0, width: 1100, height: 750 }, scaleFactor: 1 };
    const image = shared.image;
    assert.equal(matchCaptureBoard(shared.reference, [{ image, display }, { image, display: {
        ...display, bounds: { ...display.bounds, x: 1100 }
    } }], vision, [8, 8]), null, 'identical boards on two displays are not guessed');
    assert.equal(matchCaptureBoard(new Array(64 * 64 * 3).fill(0), [{ image, display }], vision, [8, 8]), null);
});

test('4K boards are tracked within a frame budget without rediscovery or pixel jitter, including variants', t => {
    for(const [cols, rows] of [[8, 8], [10, 8], [10, 10]]) {
        let scans = 0, now = 1000;
        const matcher = new CaptureBoardMatcher({ ...vision, locateBoards: (...args) => {
            scans++;
            return vision.locateBoards(...args);
        } }, { rescanMs: 10000, now: () => now });
        const board = capturedBoard({ x: 1280, y: 440, size: 1000, width: 3840, height: 2160, cols, rows });
        const display = { id: 1, bounds: { x: 0, y: 0, width: 3840, height: 2160 }, scaleFactor: 1 };
        const sources = [{ image: board.image, display }];
        const started = performance.now();
        const first = matcher.match(board.reference, sources, [cols, rows]);
        const acquireMs = performance.now() - started, acquireScans = scans;
        assert.deepEqual(first, { x: 1280, y: 440, width: 1000, height: 1000 * rows / cols, scaleFactor: 1 });
        const timings = [];
        for(let i = 0; i < 12; i++) {
            const before = performance.now();
            assert.deepEqual(matcher.match(board.reference, sources, [cols, rows]), first);
            timings.push(performance.now() - before);
        }
        assert.equal(scans, acquireScans, 'stationary boards do not repeat screen searches');
        const median = timings.sort((a, b) => a - b)[timings.length >> 1];
        assert.ok(median < 16.7, `${cols}x${rows} tracked matching took ${median}ms`);
        const [region] = matcher.regions(sources, [[cols, rows]]);
        assert.ok(region.w * region.h < board.image.width * board.image.height / 4, 'ongoing monitoring reads a board crop');
        const cropped = image => ({
            ...vision.extractBoard(image, region, region.w, region.h, 1),
            left: region.x, top: region.y, fullWidth: image.width, fullHeight: image.height
        });
        assert.deepEqual(matcher.match(board.reference, [{ image: cropped(board.image), display }], [cols, rows]), first);
        const moved = capturedBoard({ x: 1287, y: 445, size: 1000, width: 3840, height: 2160, cols, rows });
        assert.deepEqual(matcher.match(moved.reference, [{ image: cropped(moved.image), display }], [cols, rows]),
            { ...first, x: 1287, y: 445 });
        assert.equal(scans, acquireScans, 'small window movements follow the grid without rediscovery');
        if(cols === 8) {
            const jumped = capturedBoard({ x: 1800, y: 800, size: 1000, width: 3840, height: 2160 });
            assert.equal(matcher.match(jumped.reference, [{ image: cropped(jumped.image), display }], [cols, rows]), null);
            assert.deepEqual(matcher.match(jumped.reference, [{ image: jumped.image, display }], [cols, rows]),
                { ...first, x: 1800, y: 800 }, 'a full-frame fallback recovers a board outside the crop');
        }
        now += 10001;
        assert.equal(matcher.regions(sources, [[cols, rows]]), null, 'periodic full scans do not depend on a tracking failure');
        t.diagnostic(`${cols}x${rows} at 4K: acquisition ${acquireMs.toFixed(2)}ms, tracked median ${median.toFixed(2)}ms`);
    }
});

test('4K desktop pixels stay in the capture renderer while callers share one responsive matching pipeline', async () => {
    const board = capturedBoard({ x: 1280, y: 440, size: 1000, width: 3840, height: 2160 });
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.addInitScript(() => {
        window.capturedFrames = 0;
        window.openedSources = 0;
        const NativeVideoFrame = VideoFrame;
        window.VideoFrame = class extends NativeVideoFrame {
            constructor(...args) { super(...args); window.capturedFrames++; }
        };
        window.captureBoard = {
            selectSource: async () => {},
            onRequest: callback => { window.matchRequest = callback; },
            report: result => window.resolveMatch(result)
        };
        navigator.mediaDevices.getDisplayMedia = async () => {
            window.openedSources++;
            const canvas = document.createElement('canvas');
            canvas.width = 3840;
            canvas.height = 2160;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = 'rgb(40,43,48)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            for(let r = 0; r < 8; r++) for(let c = 0; c < 8; c++) {
                ctx.fillStyle = (c + r) % 2 ? 'rgb(181,136,99)' : 'rgb(240,217,181)';
                ctx.fillRect(1280 + c * 125, 440 + r * 125, 125, 125);
                if(r < 2 || r > 5 || c === 4 && r === 4) {
                    ctx.fillStyle = r < 2 ? 'rgb(25,30,35)' : 'rgb(250,245,240)';
                    ctx.beginPath();
                    ctx.arc(1280 + (c + 0.5) * 125, 440 + (r + 0.5) * 125, Math.sqrt(0.03 + c * 0.005) * 125, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            return canvas.captureStream(4);
        };
    });
    await page.goto(`${url}/appServer/ui/captureBoard.html`);
    await page.waitForFunction(() => window.matchRequest);
    let batches = 0, ticks = 0;
    const resolver = new CaptureBoardResolver({
        processBatch: async requests => {
            batches++;
            return page.evaluate(request => new Promise(resolve => {
                window.resolveMatch = resolve;
                window.matchRequest(request);
            }), { requests, visionUrl: `${url}/app/assets/js/screenBoard/vision.js`,
                displays: [{ id: 1, sourceId: 'screen:1', bounds: { x: 0, y: 0, width: 3840, height: 2160 }, scaleFactor: 1 }] });
        }
    });
    const timer = setInterval(() => ticks++, 5);
    try {
        const geometry = { reference: board.reference };
        const results = await Promise.all([resolver.resolve(geometry, [8, 8]), resolver.resolve(geometry, [8, 8])]);
        assert.equal(batches, 1, 'concurrent boards share one captured desktop frame');
        assert.deepEqual(results[0], { x: 1280, y: 440, width: 1000, height: 1000, scaleFactor: 1 });
        assert.deepEqual(results[1], results[0]);
        assert.ok(ticks >= 3, 'main-thread timers keep running during a 4K screen search');
        assert.equal(resolver.stats.frames, 1);
        assert.equal(resolver.stats.sampledPixels, 3840 * 2160, 'initial localization uses one full frame');
        assert.deepEqual(await resolver.resolve(geometry, [8, 8]), results[0]);
        assert.ok(resolver.stats.sampledPixels < 3840 * 2160 / 4, 'steady monitoring reads less than a quarter of the screen pixels');
        assert.equal(await resolver.resolve({ reference: board.reference.map(() => 0) }, [8, 8]), null);
        assert.ok(resolver.stats.sampledPixels > 3840 * 2160, 'a failed crop falls back to the full frame');
        assert.deepEqual(await page.evaluate(() => [window.openedSources, window.capturedFrames]), [1, 3],
            'fallback samples the original frozen frame, not a second capture');
        const native = await page.evaluate(request => new Promise(resolve => {
            window.resolveMatch = resolve;
            window.matchRequest(request);
        }), { requests: [], readerId: 'native-test', visionUrl: `${url}/app/assets/js/screenBoard/vision.js`,
            displays: [{ id: 1, sourceId: 'screen:1', bounds: { x: 0, y: 0, width: 3840, height: 2160 }, scaleFactor: 1 }] });
        assert.equal(native.sampledPixels, 0, 'native reading does not redundantly read a full desktop for reference matching');
        assert.equal(native.reader.locked, false, 'synthetic circles do not become an invented chess position');
        assert.equal(native.reader.bounds, null, 'unrecognized boards cannot reuse drawing coordinates from another board');
        assert.equal(await page.evaluate(() => window.openedSources), 1, 'native reading reuses the already open display stream');
    } finally {
        clearInterval(timer);
        resolver.close();
        await browser.close();
        server.close();
    }
});

function captureSnapshot() {
    const data = snapshot();
    data.geometry = { browser: 'capture', innerWidth: 1280, innerHeight: 720,
        rect: { left: 360, top: 110, width: 512, height: 512 }, reference: new Array(64 * 64 * 3).fill(80) };
    return data;
}

test('capture references are bounded and preserve capture-space coordinates without a guessed browser offset', () => {
    const data = captureSnapshot();
    data.positionId = 'position-fen';
    assert.equal(normalizeOverlay(data).positionId, data.positionId);
    for(const positionId of ['', 123, 'x'.repeat(16385)])
        assert.throws(() => normalizeOverlay({ ...data, positionId }), /position identity/);
    assert.deepEqual(normalizeOverlay(data).geometry, data.geometry);
    data.geometry.reference[0] = 256;
    assert.throws(() => normalizeOverlay(data), /capture geometry/);
    data.geometry.reference = [];
    assert.throws(() => normalizeOverlay(data), /capture geometry/);
});

test('native drawing geometry needs an opaque reader identity, never an image reference', () => {
    const data = captureSnapshot();
    delete data.geometry.reference;
    assert.throws(() => normalizeOverlay(data), /capture geometry/);
    data.geometry.readerId = 'server-owned-reader';
    assert.deepEqual(normalizeOverlay(data).geometry, data.geometry);
    data.geometry.reference = new Array(64 * 64 * 3).fill(80);
    assert.throws(() => normalizeOverlay(data), /must not contain a reference image/);
});

class FakeWindow extends EventEmitter {
    constructor() {
        super();
        this.webContents = new EventEmitter();
        this.messages = [];
        this.webContents.send = (...args) => {
            this.messages.push(args);
            if(this.autoPaint) this.webContents.emit('ipc-message', {}, 'screenOverlayRendered', args[2]);
        };
        // Records what the renderer has painted, before the manager sees the acknowledgement.
        this.webContents.on('ipc-message', (_event, channel, renderId) => {
            const message = this.messages.find(args => args[2] === renderId);
            if(channel === 'screenOverlayRendered' && message) this.painted = message[1];
        });
        this.autoPaint = true;
        this.shows = 0;
        this.hides = 0;
        this.moves = 0;
        this.shown = false;
        this.destroyed = false;
    }

    // Drawings are visible only when the native window is up and its last paint has ink.
    get visible() {
        return this.shown && !this.destroyed && !!(this.painted?.shapes.length || this.painted?.boardCorners);
    }

    isDestroyed() { return this.destroyed; }
    hide() { this.shown = false; this.hides++; this.emit('hide'); }
    showInactive() { this.shown = true; this.shows++; }
    setBounds(bounds) { this.bounds = bounds; this.moves++; }
    destroy() { this.destroyed = true; this.emit('closed'); }
}

test('mouse clearing suppresses the same captured position, including in-flight matches, until the position changes', async () => {
    const windows = [], pending = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => {
        const win = new FakeWindow(); windows.push(win); return win;
    }, resolveCapture: () => new Promise(resolve => pending.push(resolve)) });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const client = {}, data = { ...captureSnapshot(), positionId: 'position-1', offset: { x: 15, y: -30 } };
    const bounds = { x: -800, y: 120, width: 500, height: 400, scaleFactor: 1.5 };
    manager.receive(client, data);
    await flush();
    pending.shift()(bounds);
    await flush();
    const win = windows[0];
    win.webContents.emit('did-finish-load');
    const target = manager.inputTargets()[0];
    assert.deepEqual(target.bounds, bounds, 'hit testing uses the real board, not the drawing offset');
    manager.receive(client, data);
    await flush();
    target.clear();
    assert.equal(win.visible, false, 'native drawings hide without waiting for vision or another frame');
    assert.deepEqual(win.messages.at(-1)[1].shapes, []);
    assert.equal(manager.inputTargets().length, 0);
    pending.shift()(bounds);
    await flush();
    for(let i = 0; i < 3; i++) manager.receive(client, { ...data, shapes: [shape(i + 2)] });
    await flush();
    assert.equal(pending.length, 0, 'unchanged-position heartbeats do not restart vision or resurrect arrows');
    assert.equal(win.visible, false);
    manager.receive(client, { ...data, positionId: 'position-2', visible: false });
    manager.receive(client, { ...data, positionId: 'position-2', shapes: [shape(8)] });
    await flush();
    pending.shift()(bounds);
    await flush();
    assert.equal(win.visible, true);
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 8);
    manager.receive(client, { ...snapshot(), instanceId: 'ordinary-board' });
    assert.equal(manager.inputTargets().length, 1, 'ordinary userscript drawings never register for mouse clearing');
    manager.disconnect(client);
    assert.equal(manager.inputTargets().length, 0);
});

test('independent board corners survive a pending drop without reviving the blocked arrow', async () => {
    const win = new FakeWindow(), client = {};
    const bounds = { x: 0, y: 0, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds });
    const data = captureSnapshot();
    delete data.geometry.reference;
    data.geometry.readerId = 'server-owned';
    const send = async (positionId, shapes) => {
        manager.receive(client, { ...data, positionId, shapes }, { boardCorners: true });
        await new Promise(resolve => setImmediate(resolve));
    };
    const frame = () => win.messages.at(-1)[1];
    try {
        await send(undefined, []);
        win.webContents.emit('did-finish-load');
        assert.ok(win.visible && frame().boardCorners && !frame().shapes.length);
        assert.equal(manager.inputTargets().length, 0);
        await send('before', [shape()]);
        manager.inputTargets()[0].clear({ dropId: 7 });
        assert.ok(win.visible && frame().boardCorners && !frame().shapes.length);
        await send(undefined, []);
        await send('before', [shape()]);
        assert.equal(frame().shapes.length, 0);
        manager.confirmDrop(client, { readerId: 'server-owned', bounds, dropId: 7, positionId: 'before', orientation: 'w' });
        await send('before', [shape()]);
        assert.ok(frame().boardCorners && frame().shapes.length === 1);
        assert.equal(win.shows, 1, 'a corner-only update does not blink the window');
        manager.receive(client, { ...data, geometry: null, visible: false, shapes: [] }, { boardCorners: true });
        assert.ok(!win.visible && !frame().boardCorners && !frame().shapes.length);
    } finally { manager.close(); }
});

test('async screen matching applies physical offsets and cannot resurrect hidden or disconnected overlays', async () => {
    const windows = [], reports = [], pending = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => {
        const window = new FakeWindow(); windows.push(window); return window;
    }, resolveCapture: () => new Promise(resolve => pending.push(resolve)),
    report: (_client, status) => reports.push(status) });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const client = {}, data = captureSnapshot();
    data.offset = { x: 15, y: -30 };
    manager.receive(client, data);
    await flush();
    pending.shift()({ x: -800, y: 120, width: 500, height: 500, scaleFactor: 1.5 });
    await flush();
    assert.deepEqual(windows[0].bounds, undefined);
    windows[0].webContents.emit('did-finish-load');
    assert.deepEqual(windows[0].bounds, { x: -790, y: 100, width: 500, height: 500 });
    manager.receive(client, data);
    await flush();
    pending.shift()(null);
    await flush();
    assert.equal(windows[0].visible, false);
    assert.match(reports.at(-1).error, /no unique screen match/);
    manager.receive(client, data);
    await flush();
    manager.receive(client, { ...data, geometry: null, visible: false });
    pending.shift()({ x: 0, y: 0, width: 500, height: 500, scaleFactor: 1 });
    await flush();
    assert.equal(windows[0].visible, false);
    manager.receive(client, data);
    await flush();
    manager.disconnect(client);
    pending.shift()({ x: 0, y: 0, width: 500, height: 500, scaleFactor: 1 });
    await flush();
    assert.equal(manager.clients.size, 0);
    assert.equal(windows.length, 1);
});

test('fresh arrows use verified bounds immediately and pending matches cannot replay older analysis', async () => {
    const win = new FakeWindow(), pending = [], reports = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win,
        resolveCapture: () => new Promise(resolve => pending.push(resolve)),
        report: (_client, status) => reports.push(status) });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const client = {}, data = captureSnapshot();
    const bounds = { x: 50, y: 80, width: 400, height: 400, scaleFactor: 1 };
    manager.receive(client, data);
    await flush();
    pending.shift()(bounds);
    await flush();
    win.webContents.emit('did-finish-load');
    data.shapes = [shape(2)];
    manager.receive(client, data);
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 2, 'analysis does not wait for another desktop frame');
    await flush();
    data.shapes = [shape(3)];
    data.geometry.reference = data.geometry.reference.map(value => value + 1);
    manager.receive(client, data);
    pending.shift()(null);
    await flush();
    assert.equal(win.visible, true, 'an obsolete reference miss does not flicker current drawings');
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 3);
    pending.shift()(bounds);
    await flush();
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 3);
    assert.equal(win.shows, 1);
    assert.equal(win.moves, 1);
    assert.equal(reports.filter(report => report.error).length, 0);
    manager.close();
});

test('a late match during motion can refresh stationary bounds but cannot paint a retired position', async () => {
    let now = 0;
    const pending = [], client = {}, win = new FakeWindow();
    const manager = new ScreenOverlayManager({ screen, now: () => now, createWindow: () => win,
        resolveCapture: () => new Promise(resolve => pending.push(resolve)) });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const bounds = { x: 50, y: 80, width: 400, height: 400, scaleFactor: 1 };
    const data = captureSnapshot();
    manager.receive(client, data);
    await flush(); pending.shift()(bounds); await flush();
    win.webContents.emit('did-finish-load');
    manager.receive(client, data);
    await flush();
    manager.receive(client, { ...data, visible: false });
    now = 480;
    pending.shift()(bounds); await flush();
    assert.equal(win.visible, false);
    now = 700;
    manager.receive(client, { ...data, positionId: 'new', shapes: [shape(3)] });
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 3, 'verified coordinates are ready for a new arrow');
    await flush();
    manager.receive(client, { ...data, visible: false });
    pending.shift()(null); await flush();
    manager.receive(client, { ...data, positionId: 'newer', shapes: [shape(4)] });
    assert.equal(win.visible, false, 'a failed match invalidates the hidden bounds');
    manager.close();
});

test('per-client lifecycle clears hidden shapes, expires and cleans up independently', () => {
    let now = 0;
    const windows = [], reports = [];
    const manager = new ScreenOverlayManager({ screen, platform: 'win32', now: () => now,
        createWindow: () => { const win = new FakeWindow(); windows.push(win); return win; },
        report: (client, status) => reports.push([client, status]) });
    const a = {}, b = {};
    manager.receive(a, snapshot());
    manager.receive(b, snapshot());
    assert.equal(windows[0].visible, false);
    windows.forEach(win => win.webContents.emit('did-finish-load'));
    assert.equal(windows[0].visible, true);
    const hidden = snapshot();
    hidden.visible = false;
    hidden.shapes = [];
    manager.receive(a, hidden);
    assert.equal(windows[0].visible, false);
    assert.equal(windows[0].messages.at(-1)[1].shapes.length, 0);
    hidden.geometry.rect.left = -10;
    const reportCount = reports.length;
    manager.receive(a, hidden);
    assert.equal(reports.length, reportCount);
    now = 1000;
    manager.receive(a, snapshot());
    assert.equal(windows[0].visible, true);
    now = 2000;
    manager.sweep();
    assert.equal(windows[1].destroyed, true);
    assert.equal(windows[0].destroyed, false);
    manager.disconnect(a);
    assert.equal(windows[0].destroyed, true);
    assert.equal(manager.clients.size, 0);
    const unsupported = new ScreenOverlayManager({ createWindow: () => assert.fail(), screen, unsupported: 'Wayland',
        report: (_client, status) => reports.push(status) });
    unsupported.receive(a, snapshot());
    assert.equal(reports.at(-1).supported, false);
    const excessive = snapshot();
    excessive.shapes = Array.from({ length: 8193 }, (_, i) => shape(i));
    manager.receive(a, excessive);
    assert.match(reports.at(-1)[1].error, /8192 shapes/);
    assert.match(reports.at(-1)[1].message, /8192 shapes/);
});

test('hiding before initial renderer load does not show the window', () => {
    const win = new FakeWindow();
    const manager = new ScreenOverlayManager({ screen, platform: 'win32', createWindow: () => win });
    const client = {};
    manager.receive(client, snapshot());
    const hidden = snapshot();
    hidden.visible = false;
    manager.receive(client, hidden);
    win.webContents.emit('did-finish-load');
    assert.equal(win.visible, false);
    manager.close();
});

test('unchanged overlays do not move, show or redraw, and drawings appear only after a fresh paint', () => {
    const win = new FakeWindow();
    win.autoPaint = false;
    const manager = new ScreenOverlayManager({ screen, platform: 'win32', createWindow: () => win });
    const client = {}, data = snapshot();
    manager.receive(client, data);
    win.webContents.emit('did-finish-load');
    assert.equal(win.visible, false, 'a stale native frame is not exposed before renderer paint');
    const paint = () => win.webContents.emit('ipc-message', {}, 'screenOverlayRendered', win.messages.at(-1)[2]);
    paint();
    assert.equal(win.visible, true);
    const messages = win.messages.length;
    for(let i = 0; i < 10; i++) manager.receive(client, data);
    assert.equal(win.moves, 1);
    assert.equal(win.shows, 1);
    assert.equal(win.messages.length, messages);
    manager.receive(client, { ...data, visible: false });
    assert.equal(win.messages.at(-1)[1].shapes.length, 0, 'old arrows are cleared while hidden');
    const staleId = win.messages.at(-1)[2];
    data.shapes = [shape(2)];
    manager.receive(client, data);
    win.webContents.emit('ipc-message', {}, 'screenOverlayRendered', staleId);
    assert.equal(win.visible, false);
    paint();
    assert.equal(win.visible, true);
    assert.equal(win.messages.at(-1)[1].shapes[0].id, 2);
    manager.close();
});

test('a failed repaint retries the same arrow and shows the window on the next heartbeat', () => {
    const win = new FakeWindow(), reports = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, report: (_client, status) => reports.push(status) });
    const client = {}, data = snapshot();
    try {
        manager.receive(client, data);
        win.webContents.emit('did-finish-load');
        const send = win.webContents.send;
        win.webContents.send = () => { throw new Error('test IPC failure'); };
        data.shapes = [shape(2)];
        manager.receive(client, data);
        assert.ok(!win.visible && reports.at(-1).error.includes('test IPC failure'));
        win.webContents.send = send;
        manager.receive(client, data);
        assert.ok(win.visible && win.messages.at(-1)[1].shapes[0].id === 2);
    } finally { manager.close(); }
});

test('a native hide or renderer reload cannot strand unchanged drawings', () => {
    const win = new FakeWindow(), client = {};
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win });
    try {
        const data = snapshot();
        manager.receive(client, data);
        win.webContents.emit('did-finish-load');
        win.hide();
        manager.receive(client, data);
        assert.ok(win.visible, 'the next heartbeat restores an externally hidden window');
        win.painted = null;
        win.webContents.emit('did-finish-load');
        assert.ok(win.visible, 'a reloaded renderer receives the unchanged current drawing again');
        manager.receive(client, { ...data, visible: false });
        win.hide();
        win.webContents.emit('did-finish-load');
        assert.ok(!win.visible && !win.painted.shapes.length, 'recovery never revives concealed drawings');
    } finally { manager.close(); }
});

test('renderer failures report and retry, but late failures cannot clear newer drawings', () => {
    const win = new FakeWindow(), client = {}, reports = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win,
        report: (_client, status) => reports.push(status) });
    try {
        const data = snapshot();
        manager.receive(client, data);
        win.webContents.emit('did-finish-load');
        const failedId = win.messages.at(-1)[2];
        win.webContents.emit('ipc-message', {}, 'screenOverlayRenderFailed', failedId, 'test drawing failure');
        assert.ok(!win.visible && reports.at(-1).error.includes('test drawing failure'));
        manager.receive(client, data);
        assert.ok(win.visible, 'the same snapshot is not stuck behind the failed render cache');
        win.webContents.emit('ipc-message', {}, 'screenOverlayRenderFailed', failedId, 'late failure');
        assert.ok(win.visible, 'an old failure cannot hide a recovered drawing');
    } finally { manager.close(); }
});

test('the preload reports a failed drawing without acknowledging it as rendered', () => {
    const ipc = new EventEmitter(), messages = [];
    ipc.send = (...args) => messages.push(args);
    let api, fail = true;
    runInNewContext(readFileSync(new URL('../appServer/backend/screenOverlayPreload.cjs', import.meta.url), 'utf8'), {
        require: () => ({ ipcRenderer: ipc, contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } } })
    });
    api.onSnapshot(() => { if(fail) throw new Error('test failed shape'); });
    ipc.emit('screenOverlaySnapshot', {}, {}, 4);
    assert.deepEqual(messages, [['screenOverlayRenderFailed', 4, 'test failed shape']]);
    fail = false;
    ipc.emit('screenOverlaySnapshot', {}, {}, 5);
    assert.deepEqual(messages.at(-1), ['screenOverlayRendered', 5]);
});

test('renderer load rejection reports status and removes the window', () => {
    const win = new FakeWindow(), reports = [];
    const manager = new ScreenOverlayManager({ screen, platform: 'win32', createWindow: () => win,
        report: (_client, status) => reports.push(status) });
    const client = {};
    manager.receive(client, snapshot());
    win.emit('screen-overlay-load-error', new Error('test failure'));
    assert.match(reports.at(-1).message, /failed to load: test failure/);
    assert.equal(win.destroyed, true);
    assert.equal(manager.clients.size, 0);
});

test('an unresponsive overlay is replaced on the next snapshot', () => {
    const windows = [], reports = [], client = {};
    const manager = new ScreenOverlayManager({ screen, createWindow: () => {
        const win = new FakeWindow(); windows.push(win); return win;
    }, report: (_client, status) => reports.push(status) });
    try {
        manager.receive(client, snapshot());
        windows[0].webContents.emit('did-finish-load');
        windows[0].emit('unresponsive');
        assert.ok(windows[0].destroyed && reports.at(-1).error.includes('stopped responding'));
        manager.receive(client, snapshot());
        windows[1].webContents.emit('did-finish-load');
        assert.ok(windows[1].visible);
        windows[0].emit('unresponsive');
        windows[0].webContents.emit('render-process-gone');
        windows[0].webContents.emit('did-fail-load', {}, -2, 'late failure', '', true);
        assert.ok(windows[1].visible, 'late events from a retired renderer cannot remove its replacement');
    } finally { manager.close(); }
});

test('drawings show without hidden-window screenshots and return after the board moves', async () => {
    const win = new FakeWindow(), reports = [];
    let captures = 0;
    // Some Windows compositors refuse capturePage with UnknownVizError.
    win.webContents.capturePage = () => { captures++; return Promise.reject(new Error('UnknownVizError')); };
    let bounds = { x: 0, y: 0, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds,
        report: (_client, status) => reports.push(status) });
    const client = {}, data = captureSnapshot();
    delete data.geometry.reference;
    data.geometry.readerId = 'server-owned';
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const send = async snapshot => { manager.receive(client, snapshot, { boardCorners: true }); await flush(); };
    try {
        await send({ ...data, positionId: 'p1', shapes: [shape(1)] });
        win.webContents.emit('did-finish-load');
        await flush();
        assert.ok(win.visible && win.painted.shapes[0].id === 1, 'the first drawing is shown');
        await send({ ...data, geometry: null, visible: false, shapes: [] });
        assert.ok(win.shown && !win.visible, 'hiding paints an empty frame instead of hiding the window');
        assert.ok(!win.painted.boardCorners && !win.painted.shapes.length, 'no old arrow or corner is retained');
        bounds = { x: 300, y: 200, width: 400, height: 400, scaleFactor: 1 };
        await send({ ...data, positionId: 'p1', shapes: [shape(1)] });
        assert.ok(win.visible && win.painted.shapes[0].id === 1, 'drawings come back after a relocation');
        assert.deepEqual(win.bounds, { x: 300, y: 200, width: 400, height: 400 });
        assert.equal(win.shows, 1);
        assert.equal(win.hides, 0);
        assert.equal(captures, 0, 'showing never depends on a screenshot of the overlay');
        assert.equal(reports.filter(report => report.error).length, 0);
    } finally { manager.close(); }
});

test('a long-lived producer keeps its overlay window while the board is out of sight', () => {
    let now = 0;
    const win = new FakeWindow();
    const manager = new ScreenOverlayManager({ screen, now: () => now, createWindow: () => win });
    const client = {};
    try {
        manager.receive(client, snapshot());
        win.webContents.emit('did-finish-load');
        for(now = 250; now <= 5000; now += 250) {
            manager.touch(client, 'board-1');
            manager.sweep();
        }
        assert.equal(win.destroyed, false);
        now += 2000;
        manager.sweep();
        assert.equal(win.destroyed, true, 'untouched windows still expire');
    } finally { manager.close(); }
});

test('solid drawing pixels switch on and off live in the same window, keeping its drawings', () => {
    const windows = [];
    const manager = new ScreenOverlayManager({ screen, createWindow: () => {
        const win = new FakeWindow(); windows.push(win); return win;
    } });
    const client = {};
    try {
        manager.receive(client, snapshot());
        windows[0].webContents.emit('did-finish-load');
        assert.ok(windows[0].visible && !('dither' in windows[0].painted));
        manager.setDither(true);
        assert.equal(windows[0].painted.dither, true);
        assert.equal(windows[0].painted.shapes[0].id, 1, 'the current arrow is repainted in solid pixels');
        const messages = windows[0].messages.length;
        manager.setDither(true);
        manager.receive(client, snapshot());
        assert.equal(windows[0].messages.length, messages, 'an unchanged setting does not repaint');
        manager.setDither(false);
        assert.ok(windows[0].visible && !('dither' in windows[0].painted));
        assert.equal(windows.length, 1);
        assert.equal(windows[0].shows, 1);
    } finally { manager.close(); }
});

test('real BoardDrawer renders, preserves animation and stacking across snapshots', async t => {
    const chrome = process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '';
    if(!chrome || !existsSync(chrome)) return t.skip('Chrome is not available');
    let chromium;
    try { ({ chromium } = await import('../app/assets/engines/lc0/node_modules/playwright/index.mjs')); }
    catch { return t.skip('Playwright is not available'); }
    const profile = path.resolve('tests', `screen-overlay-profile-${process.pid}`);
    assert.equal(existsSync(profile), false);
    let context;
    try {
        context = await chromium.launchPersistentContext(profile, { executablePath: chrome, headless: true,
            viewport: { width: 400, height: 400 } });
        await context.addInitScript(() => { window.screenOverlay = { onSnapshot: cb => { window.applyOverlay = cb; } }; });
        const page = await context.newPage();
        await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
        assert.ok(await page.evaluate(async () => (await document.fonts.load('16px Rubik')).length > 0));
        const data = snapshot();
        data.shapes = [shape(1), { id: 2, type: 'text', positions: 'b2',
            config: { text: '♞', size: 2, style: 'fill:red;font-size:30px;' }, display: '',
            ariaLabel: '♞ <script>', title: '<img src=x onerror=alert(1)>',
            animations: [{ start: Date.now(), keyframes: [{ opacity: 0 }, { opacity: 1 }],
                options: { duration: 5000, fill: 'forwards' } }] }];
        await page.evaluate(value => window.applyOverlay(value), normalizeOverlay(data));
        assert.match(await page.locator('svg > text').first().evaluate(node => getComputedStyle(node).fontFamily), /Rubik/);
        assert.deepEqual(await page.locator('svg > *').evaluateAll(nodes => nodes.map(n => n.tagName)), ['polygon', 'text']);
        assert.equal(await page.locator('svg > text').evaluate(node => node.firstChild.textContent), '♞');
        assert.equal(await page.locator('svg > text').getAttribute('aria-label'), '♞ <script>');
        assert.equal(await page.locator('svg > text > title').textContent(), '<img src=x onerror=alert(1)>');
        assert.equal(await page.locator('img, script[src=x]').count(), 0);
        const mutations = await page.evaluate(value => {
            const svg = document.querySelector('svg');
            const observer = new MutationObserver(() => {});
            observer.observe(svg, { childList: true, attributes: true, characterData: true, subtree: true });
            window.applyOverlay(value);
            const records = observer.takeRecords();
            observer.disconnect();
            return records.length;
        }, normalizeOverlay(data));
        assert.equal(mutations, 0);
        const transform = await page.locator('svg > polygon').getAttribute('transform');
        await page.evaluate(() => { window.originalAnimation = document.querySelector('svg > text').getAnimations()[0]; });
        data.shapes.reverse();
        data.shapes[1].display = 'none';
        data.orientation = 'b';
        await page.evaluate(value => window.applyOverlay(value), normalizeOverlay(data));
        assert.deepEqual(await page.locator('svg > *').evaluateAll(nodes => nodes.map(n => n.tagName)), ['polygon', 'text']);
        assert.notEqual(await page.locator('svg > polygon').getAttribute('transform'), transform);
        assert.equal(await page.locator('svg > polygon').evaluate(node => node.style.display), 'none');
        assert.equal(await page.evaluate(() => window.originalAnimation === document.querySelector('svg > text').getAnimations()[0]), true);
        await page.setViewportSize({ width: 410, height: 410 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await page.locator('svg > polygon').evaluate(node => node.style.display), 'none');
        // A new board can reuse IDs with unrelated shape geometry/configuration.
        data.shapes = [{ id: 2, type: 'rectangle', positions: 'e4',
            config: { style: 'fill:gold;' }, display: '', animations: [] }];
        await page.evaluate(value => window.applyOverlay(value), normalizeOverlay(data));
        assert.equal(await page.locator('svg > text, svg > polygon').count(), 0);
        assert.equal(await page.locator('svg > rect').count(), 1);
        assert.equal(await page.locator('svg > rect').evaluate(node => node.style.fill), 'gold');
        assert.equal(await page.locator('svg > rect > title').count(), 0);
        assert.equal(await page.locator('svg > rect').getAttribute('aria-label'), null);
        const opacity = await page.evaluate(value => {
            const start = Date.now();
            const animations = [{ start, keyframes: [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
                options: { duration: 10000, fill: 'forwards' } }];
            const text = { id: 3, type: 'text', positions: 'e4', config: { text: 'Guard' }, display: '', animations };
            const rectangle = { id: 4, type: 'rectangle', positions: 'e4', config: { style: 'fill:gold;' }, display: '', animations };
            window.applyOverlay({ ...value, shapes: [text, rectangle] });
            const elements = [...document.querySelector('svg').children];
            const original = elements.map(element => element.getAnimations()[0]);
            original.forEach(animation => { animation.pause(); animation.currentTime = 9000; });
            const before = elements.map(element => Number(getComputedStyle(element).opacity));
            window.applyOverlay({ ...value, shapes: [text, rectangle, { id: 5, type: 'arrow',
                positions: ['f3', 'e4'], config: {}, display: '', animations: [] }] });
            const after = elements.map(element => Number(getComputedStyle(element).opacity));
            const retained = elements.every((element, index) => element.getAnimations()[0] === original[index]);
            window.applyOverlay({ ...value, shapes: [text] });
            return { before, after, retained, last: Number(getComputedStyle(elements[1]).opacity) };
        }, normalizeOverlay(data));
        assert.deepEqual(opacity.before, [0.5, 0.5]);
        assert.deepEqual(opacity.after, opacity.before, 'Adding a later arrow must not flash fading labels or squares');
        assert.equal(opacity.retained, true);
        assert.equal(opacity.last, 0.5, 'Removing other marks must not restart the remaining label fade');
        data.shapes = [];
        await page.evaluate(value => window.applyOverlay(value), normalizeOverlay(data));
        assert.equal(await page.locator('svg > *').count(), 0);
    } finally {
        if(context) await context.close();
        rmSync(profile, { recursive: true, force: true });
    }
});

test('hidden Electron overlay preserves colors and replaces fractional alpha only with solid pixels', async t => {
    const electron = path.resolve('appServer', 'node_modules', 'electron', 'dist', 'electron.exe');
    if(process.platform !== 'win32' || !existsSync(electron)) return t.skip('Requires the Windows appServer runtime');
    for(const flags of [[], ['--disable-gpu'], ['--disable-gpu', '--force-device-scale-factor=1.5'],
        ['--overlay-dither'], ['--overlay-dither', '--disable-gpu', '--force-device-scale-factor=1.5']]) {
        const profile = mkdtempSync(path.join(tmpdir(), 'acas-overlay-alpha-'));
        try {
            await promisify(execFile)(electron, [path.resolve('tests', 'screen-overlay-alpha.mjs'),
                `--user-data-dir=${profile}`, ...flags], { timeout: 20000 });
        } finally {
            rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
        }
    }
});

test('Electron overlay window loads the real drawer and isolated preload', async t => {
    if(process.env.ACAS_SCREEN_OVERLAY_SMOKE !== '1' || process.platform !== 'win32')
        return t.skip('Opt in on a Windows desktop with ACAS_SCREEN_OVERLAY_SMOKE=1');
    const electron = path.resolve('appServer', 'node_modules', 'electron', 'dist', 'electron.exe');
    if(!existsSync(electron)) return t.skip('Electron is not installed');
    const profile = path.resolve('tests', `screen-overlay-electron-profile-${process.pid}`);
    assert.equal(existsSync(profile), false);
    try {
        const { stdout } = await promisify(execFile)(electron,
            [path.resolve('tests', 'screen-overlay-electron-smoke.mjs'), profile], { timeout: 30000 });
        assert.match(stdout, /electron overlay smoke passed/);
        for(const line of stdout.split(/\r?\n/).filter(line =>
            line.includes('capture native alignment:') || line.includes('capture UI responsiveness:')
            || line.includes('native desktop reader recognized'))) t.diagnostic(line);
    } finally {
        rmSync(profile, { recursive: true, force: true });
    }
});
