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
import { createMetricShapes } from '../app/assets/js/instance/metricGeometry.js';
import { createTacticalShapes, tacticalFlags } from '../app/assets/js/instance/tacticalVision.js';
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
        [s => { s.pixelArt = 'unknown'; }, /Invalid pixel art shape/],
        [s => { s.type = 'rectangle'; s.pixelArt = 'knight'; }, /Invalid pixel art shape/],
        [s => { s.hoverSquare = 'z9'; }, /Invalid hover square/],
        [s => { s.pixelArt = 'thread'; s.positions = ['a1', 'a1']; }, /distinct squares/],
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

test('evaluation bar values are bounded for both native and browser overlays', () => {
    for(const data of [snapshot(), captureSnapshot()]) {
        data.evalBar = { whiteShare: 0.75, opacity: 0.4 };
        assert.deepEqual(normalizeOverlay(data).evalBar, data.evalBar);
        for(const side of ['left', 'right', 'top', 'bottom'])
            assert.equal(normalizeOverlay({ ...data, evalBar: { ...data.evalBar, side } }).evalBar.side, side);
        for(const invalid of [{ whiteShare: -0.1, opacity: 1 }, { whiteShare: 1.1, opacity: 1 },
            { whiteShare: 0.5, opacity: NaN }, { whiteShare: 0.5, opacity: 2 },
            { whiteShare: 0.5, opacity: 1, side: 'outside' },
            { whiteShare: 0.5, opacity: 1, html: '<script>' }]) {
            assert.throws(() => normalizeOverlay({ ...data, evalBar: invalid }), /evaluation bar/);
        }
    }
});

test('raw engine output is bounded plain text for native and browser overlays', () => {
    for(const data of [snapshot(), captureSnapshot()]) {
        const output = { lines: ['info depth 1 score cp 20 pv e2e4', '<script>alert(1)</script>'],
            side: 'left', opacity: 0.4 };
        assert.deepEqual(normalizeOverlay({ ...data, rawEngineOutput: output }).rawEngineOutput, output);
        for(const invalid of [{ ...output, lines: Array(41).fill('info') },
            { ...output, lines: ['x'.repeat(513)] }, { ...output, lines: [3] },
            { ...output, lines: ['info\nbestmove e2e4'] }, { ...output, side: 'top' },
            { ...output, opacity: NaN }, { ...output, html: '<script>' }])
            assert.throws(() => normalizeOverlay({ ...data, rawEngineOutput: invalid }), /raw engine output/);
    }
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

test('evaluation bar expands only the drawing window, leaving board hit testing unchanged', async t => {
    const win = new FakeWindow(), client = {};
    const bounds = { x: 100, y: 200, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds });
    t.after(() => manager.close());
    const data = { ...captureSnapshot(), positionId: 'bar-test', evalBar: { whiteShare: 0.7, opacity: 0.6 } };
    manager.receive(client, data);
    await new Promise(resolve => setImmediate(resolve));
    win.webContents.emit('did-finish-load');
    assert.deepEqual(win.bounds, { x: 100, y: 200, width: 429, height: 400 });
    assert.deepEqual(manager.inputTargets()[0].bounds, bounds);
    assert.deepEqual(win.painted.evalBar, data.evalBar);
    for(const [side, expected] of [
        ['left', { x: 71, y: 200, width: 429, height: 400 }],
        ['top', { x: 100, y: 171, width: 400, height: 429 }],
        ['bottom', { x: 100, y: 200, width: 400, height: 429 }],
        ['right', { x: 100, y: 200, width: 429, height: 400 }]
    ]) {
        manager.receive(client, { ...data, evalBar: { ...data.evalBar, side } });
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(win.bounds, expected);
        assert.deepEqual(manager.inputTargets()[0].bounds, bounds);
        assert.equal(win.painted.evalBar.side, side);
    }
    manager.setDither(true);
    assert.equal(win.painted.dither, true);
    assert.deepEqual(win.painted.evalBar, { ...data.evalBar, side: 'right' });
    manager.receive(client, { ...data, evalBar: undefined });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(win.bounds, { x: 100, y: 200, width: 400, height: 400 });
    assert.equal(win.painted.evalBar, undefined);
});

test('only appServer solid-mode Knight Vision uses board-aligned pixel arrows across flips and resizes', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 480, height: 480 } });
    await page.addInitScript(() => {
        window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    const metrics = createMetricShapes({
        fen: '3n3k/8/8/8/3N4/8/8/K7 w - - 0 1',
        settings: { renderKnightVision: true }
    });
    assert.equal(metrics.filter(item => item.shapeSquare[0] === 'd4').length, 8);
    const arrows = metrics.map((item, id) => ({
        id, type: item.shapeType, positions: item.shapeSquare, config: item.shapeConfig,
        pixelArt: item.pixelArt, display: '', animations: []
    }));
    arrows.push({ ...arrows[0], id: 1000, pixelArt: undefined });
    const data = normalizeOverlay({ ...snapshot(), shapes: arrows });
    for(const size of [480, 720]) {
        await page.setViewportSize({ width: size, height: size });
        const checks = await page.evaluate(async data => {
            const checks = [], svg = document.querySelector('body > svg');
            for(const orientation of ['w', 'b']) {
                window.applyOverlay({ ...data, orientation, dither: false });
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const original = [...svg.children], normal = original.at(-1), normalPoints = normal.getAttribute('points');
                checks.push(original.every(element => element.localName === 'polygon'));
                const originalOpacity = original.map(element => element.style.opacity);
                window.applyOverlay({ ...data, orientation, dither: true });
                checks.push(svg.lastElementChild === normal && normal.getAttribute('points') === normalPoints);
                const rect = svg.getBoundingClientRect(), square = rect.width / 8;
                const pixel = Math.max(1, Math.round(square / 32));
                const paths = [...svg.children].slice(0, -1);
                checks.push(paths.length === data.shapes.length - 1);
                for(const [index, path] of paths.entries()) {
                    checks.push(path.localName === 'path' && !path.hasAttribute('transform'));
                    checks.push(path.style.shapeRendering === 'crispedges' || path.style.shapeRendering === 'crispEdges');
                    checks.push(path.style.opacity === originalOpacity[index]);
                    checks.push([...path.getAttribute('d').matchAll(/-?\d+(?:\.\d+)?/g)]
                        .every(match => Number(match[0]) % pixel === 0));
                    const target = data.shapes[index].positions[1];
                    let x = (target.charCodeAt(0) - 96.5) * square, y = (8.5 - Number(target.slice(1))) * square;
                    if(orientation === 'b') { x = rect.width - x; y = rect.height - y; }
                    const box = path.getBBox();
                    checks.push(Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y) < square * 0.4);
                    checks.push(box.width > pixel && box.height > pixel);
                    const from = data.shapes[index].positions[0];
                    let fromX = (from.charCodeAt(0) - 96.5) * square, fromY = (8.5 - Number(from.slice(1))) * square;
                    if(orientation === 'b') { fromX = rect.width - fromX; fromY = rect.height - fromY; }
                    const distance = Math.hypot(x - fromX, y - fromY);
                    const ux = (x - fromX) / distance, uy = (y - fromY) / distance;
                    checks.push(!path.isPointInFill(new DOMPoint(x - ux * square * 0.075, y - uy * square * 0.075)));
                    const outline = Array.from({ length: 100 }, (_, i) =>
                        path.getPointAtLength(path.getTotalLength() * i / 100));
                    const across = outline.map(point => -uy * point.x + ux * point.y);
                    checks.push(Math.max(...across) - Math.min(...across) > square * 0.32);
                }
                checks.push(new Set(paths.map(path => path.style.fill)).size === 2);
                window.applyOverlay({ ...data, orientation, dither: true });
                checks.push(paths.every((path, index) => svg.children[index] === path));
                window.applyOverlay({ ...data, orientation, dither: false });
                checks.push([...svg.children].every(element => element.localName === 'polygon'));
                checks.push(original.every((element, index) =>
                    element.getAttribute('points') === svg.children[index].getAttribute('points')
                    && element.getAttribute('style') === svg.children[index].getAttribute('style')));
            }
            return checks;
        }, data);
        assert.ok(checks.every(Boolean), `pixel arrows preserve targets, side colors, opacity and smooth geometry at ${size}px`);
    }
});

test('solid metric emoji become shaded pixel sprites without halos, preserving placement, layering and ordinary text', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 640, height: 640 }, deviceScaleFactor: 1.5 });
    await page.addInitScript(() => {
        window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    const metrics = createMetricShapes({
        fen: '4k3/8/8/3r4/3Q4/8/8/4K3 w - - 0 1',
        settings: { renderPiecePlayerCapture: true, renderPieceEnemyCapture: true, renderSquareContested: true }
    });
    assert.deepEqual([...new Set(metrics.map(item => item.pixelArt).filter(Boolean))].sort(),
        ['blood', 'drop', 'fire', 'halo']);
    const shapes = metrics.map((item, id) => ({
        id, type: item.shapeType, positions: item.shapeSquare,
        config: { ...item.shapeConfig, style: `${item.shapeConfig.style} opacity: 0.55;` },
        ...(item.pixelArt ? { pixelArt: item.pixelArt } : {}),
        ariaLabel: `metric-${id}`, display: '', animations: []
    }));
    shapes.push({ id: 1000, type: 'text', positions: 'a1', config: { text: '42' },
        ariaLabel: 'ordinary', display: '', animations: [] });
    const data = normalizeOverlay({ ...snapshot(), shapes });
    const results = await page.evaluate(async data => {
        const checks = [], svg = document.querySelector('body > svg');
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        for(const orientation of ['w', 'b']) {
            window.applyOverlay({ ...data, orientation, dither: false });
            await frame();
            checks.push(svg.children.length === data.shapes.length);
            const original = data.shapes.map(shape => {
                const element = svg.querySelector(`[aria-label="${shape.ariaLabel}"]`);
                return { tag: element.localName, style: element.getAttribute('style'), text: element.textContent };
            });
            window.applyOverlay({ ...data, orientation, dither: true });
            const square = document.getElementById('board').clientWidth / 8;
            const board = svg.getBoundingClientRect();
            for(const shape of data.shapes) {
                const element = svg.querySelector(`[aria-label="${shape.ariaLabel}"]`);
                if(shape.pixelArt === 'halo') { checks.push(!element); continue; }
                if(!shape.pixelArt) {
                    checks.push(element.localName === (shape.type === 'rectangle' ? 'rect' : shape.type)
                        && !element.hasAttribute('data-pixel-icon'));
                    continue;
                }
                checks.push(element.localName === 'svg' && element.dataset.pixelIcon === shape.pixelArt);
                checks.push(element.getAttribute('role') === 'img' && !element.querySelector('text'));
                checks.push(Number(element.style.opacity) === 0.55);
                const viewBox = element.viewBox.baseVal;
                const colors = new Set();
                for(const path of element.querySelectorAll('path')) {
                    colors.add(path.getAttribute('fill'));
                    checks.push(CSS.supports('color', path.getAttribute('fill')));
                    const box = path.getBBox();
                    checks.push(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewBox.width
                        && box.y + box.height <= viewBox.height);
                }
                checks.push(colors.size >= 3);
                let x = (shape.positions.charCodeAt(0) - 96.5) * square, y = (8.5 - Number(shape.positions.slice(1))) * square;
                if(orientation === 'b') { x = board.width - x; y = board.height - y; }
                const [offsetX, offsetY] = shape.config.position || [0, 0];
                const box = element.getBoundingClientRect();
                checks.push(Math.abs(box.x - board.x + box.width / 2 - x - square * offsetX / 2) < 0.1);
                checks.push(Math.abs(box.y - board.y + box.height / 2 - y + square * offsetY / 2) < 0.1);
                const children = [...svg.children];
                checks.push(children.filter(child => child.localName === 'rect')
                    .every(rect => children.indexOf(rect) < children.indexOf(element)));
            }
            const icon = svg.querySelector('[data-pixel-icon]'), before = icon.getBoundingClientRect();
            Object.assign(document.getElementById('board').style, { width: '75%', height: '75%' });
            await frame();
            checks.push(svg.contains(icon) && Math.abs(icon.getBoundingClientRect().width - before.width * 0.75) < 0.1);
            window.applyOverlay({ ...data, orientation, dither: false });
            await frame();
            checks.push(svg.children.length === data.shapes.length && !svg.querySelector('[data-pixel-icon]'));
            checks.push(data.shapes.every((shape, index) => {
                const element = svg.querySelector(`[aria-label="${shape.ariaLabel}"]`), previous = original[index];
                return element.localName === previous.tag && element.getAttribute('style') === previous.style
                    && element.textContent === previous.text;
            }));
        }
        return checks;
    }, data);
    assert.ok(results.every(Boolean), `pixel sprites preserve opacity, square offsets, front layers and smooth originals: ${JSON.stringify(results)}`);
});

test('pixel tactics are Solid-only, assemble once and reveal defender threads only for the hovered square', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
    await page.addInitScript(() => {
        window.screenOverlay = {
            onSnapshot: callback => { window.applyOverlay = callback; },
            onPointer: callback => { window.movePointer = callback; }
        };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    const settings = Object.fromEntries(tacticalFlags.map(flag => [flag, true]));
    const packets = [
        '4k3/4n3/8/8/8/8/8/4R1K1 w - - 0 1',
        '7k/8/2r1q3/8/3N4/8/8/K7 w - - 0 1',
        '1r3r1k/8/8/3B4/P7/1R1P1R2/8/6K1 w - - 0 1'
    ].map(fen => normalizeOverlay({ ...snapshot(), shapes: [
        ...createTacticalShapes({ fen, settings }).map((item, id) => ({
            id, type: item.shapeType, positions: item.shapeSquare, config: item.shapeConfig,
            pixelArt: item.pixelArt, ...(item.hoverSquare ? { hoverSquare: item.hoverSquare } : {}),
            ariaLabel: `tactical-${id}`, display: '', animations: []
        })), shape(9000)
    ] }));
    const results = await page.evaluate(async packets => {
        const checks = [], kinds = new Set(), svg = document.querySelector('body > svg');
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        for(const packet of packets) for(const orientation of ['w', 'b']) {
            window.applyOverlay({ ...packet, orientation, dither: false });
            await frame();
            checks.push(svg.children.length === 1 && !svg.querySelector('[data-tactical-art]'));
            const ordinary = svg.firstElementChild;
            window.applyOverlay({ ...packet, orientation, dither: true });
            const arts = [...svg.querySelectorAll('[data-tactical-art]')];
            checks.push(arts.length === packet.shapes.length - 1 && svg.contains(ordinary));
            const animations = arts.flatMap(element => element.getAnimations());
            checks.push(animations.length > 0);
            animations.forEach(animation => animation.pause());
            for(const art of arts) {
                kinds.add(art.dataset.tacticalArt);
                if(art.dataset.tacticalArt !== 'defender') continue;
                checks.push(art.style.display === 'none');
                const descriptor = packet.shapes.find(shape => shape.ariaLabel === art.getAttribute('aria-label'));
                window.movePointer(descriptor.hoverSquare);
                checks.push(art.style.display === '');
                window.movePointer('a8');
                checks.push(art.style.display === 'none');
            }
            window.applyOverlay({ ...packet, orientation, dither: true });
            checks.push(arts.every(art => svg.contains(art)));
            checks.push(animations.every(animation => arts.some(art => art.getAnimations().includes(animation))));
            const line = arts.find(art => art.localName === 'path');
            if(line) {
                const d = line.getAttribute('d');
                Object.assign(document.getElementById('board').style, { width: '75%', height: '75%' });
                await frame();
                checks.push(svg.contains(line) && line.getAttribute('d') !== d);
            }
            window.movePointer(null);
            window.applyOverlay({ ...packet, orientation, dither: false });
            checks.push(svg.children.length === 1 && svg.firstElementChild === ordinary);
        }
        return { checks, kinds: [...kinds].sort() };
    }, packets);
    assert.ok(results.checks.every(Boolean), `tactical layering, hover and change-only assembly: ${JSON.stringify(results.checks)}`);
    assert.deepEqual(results.kinds, ['chain', 'clasp', 'crown', 'defender', 'fork', 'forkMark', 'gate', 'step', 'thread']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(packet => {
        window.applyOverlay({ ...packet, dither: true });
        return [...document.querySelectorAll('[data-tactical-art]')].flatMap(element => element.getAnimations()).length;
    }, packets[0]), 0, 'reduced motion skips the pixel assembly');
});

test('click-through native hover maps display coordinates and stops polling when hidden or switched off', t => {
    const win = new FakeWindow(), client = {}, cursor = { x: -100, y: -100 };
    win.autoPaint = false;
    const manager = new ScreenOverlayManager({
        createWindow: () => win, screen: { ...screen, getCursorScreenPoint: () => cursor }, dither: true
    });
    t.after(() => manager.close());
    const data = { ...snapshot(), shapes: [{ ...shape(), pixelArt: 'defender', hoverSquare: 'd5' }] };
    manager.receive(client, data);
    win.webContents.emit('did-finish-load');
    const entry = manager.clients.get(client).get(data.instanceId), bounds = entry.bounds;
    const pointer = () => win.messages.filter(message => message[0] === 'screenOverlayPointer').at(-1)?.[1];
    assert.equal(pointer(), null);
    cursor.x = bounds.x + bounds.width * 3.5 / 8;
    cursor.y = bounds.y + bounds.height * 3.5 / 8;
    manager.syncHover();
    assert.equal(pointer(), 'd5');
    const count = win.messages.length;
    manager.syncHover();
    assert.equal(win.messages.length, count, 'stationary cursors do not keep sending IPC');
    manager.receive(client, { ...data, orientation: 'b' });
    assert.equal(pointer(), 'e4');
    manager.setDither(false);
    assert.equal(manager.hoverTimer, null);
    manager.setDither(true);
    assert.ok(manager.hoverTimer);
    manager.receive(client, { ...data, visible: false });
    assert.equal(manager.hoverTimer, null);
    manager.disconnect(client);
    assert.equal(manager.hoverTimer, null);
});

test('hover-only drawings track the cursor without solid pixels', t => {
    const win = new FakeWindow(), client = {}, cursor = { x: -100, y: -100 };
    win.autoPaint = false;
    const manager = new ScreenOverlayManager({ createWindow: () => win, screen: { ...screen, getCursorScreenPoint: () => cursor } });
    t.after(() => manager.close());
    const data = { ...snapshot(), shapes: [{ ...shape(), hoverSquare: 'e2' }] };
    manager.receive(client, data);
    win.webContents.emit('did-finish-load');
    const bounds = manager.clients.get(client).get(data.instanceId).bounds;
    cursor.x = bounds.x + bounds.width * 4.5 / 8;
    cursor.y = bounds.y + bounds.height * 6.5 / 8;
    manager.syncHover();
    assert.ok(manager.hoverTimer);
    assert.equal(win.messages.filter(message => message[0] === 'screenOverlayPointer').at(-1)?.[1], 'e2');
});

test('plain evaluation bars animate only changed scores, retarget without jumps and respect reduced motion', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    await page.addInitScript(() => {
        const frames = new Map();
        let id = 0;
        window.evalClock = 0;
        performance.now = () => window.evalClock;
        window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
        window.cancelAnimationFrame = id => frames.delete(id);
        window.stepEvaluation = elapsed => {
            window.evalClock = elapsed;
            const pending = [...frames.values()];
            frames.clear();
            for(const callback of pending) callback(elapsed);
            return frames.size;
        };
        window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    const result = await page.evaluate(async () => {
        const checks = [];
        async function pixels() {
            const bar = document.getElementById('evaluation-bar'), rect = bar.getBoundingClientRect();
            const clone = bar.cloneNode(true), filter = document.getElementById('overlay-dither');
            if(filter && bar.style.filter) clone.querySelector('defs').appendChild(filter.cloneNode(true));
            const image = new Image();
            image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(rect.width); canvas.height = Math.round(rect.height);
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height).data;
        }
        for(const side of ['left', 'right', 'top', 'bottom']) for(const orientation of ['w', 'b'])
            for(const dither of [false, true]) {
                const snapshot = { dimensions: [8, 8], orientation, shapes: [], dither };
                const apply = whiteShare => window.applyOverlay({ ...snapshot,
                    evalBar: { side, whiteShare, opacity: 0.6 } });
                window.applyOverlay(snapshot);
                window.evalClock = 0;
                apply(0.25);
                const pixels = document.getElementById('evaluation-change');
                checks.push(pixels.childElementCount === 0);
                apply(0.75);
                checks.push(pixels.childElementCount === 6);
                window.stepEvaluation(100);
                const bar = document.getElementById('evaluation-bar').getBoundingClientRect();
                const horizontal = side === 'top' || side === 'bottom';
                const whiteAtStart = horizontal ? orientation === 'w' : orientation === 'b';
                const positions = () => {
                    return [...pixels.children].map(rect => {
                        const start = Number(rect.getAttribute(horizontal ? 'x' : 'y'));
                        const size = Number(rect.getAttribute(horizontal ? 'width' : 'height'));
                        return whiteAtStart ? start + size : start;
                    });
                };
                const before = positions(), first = pixels.firstChild;
                checks.push(new Set(before).size > 1);
                apply(0.75);
                checks.push(first === pixels.firstChild);
                apply(0.5);
                checks.push(positions().every((value, i) => Math.abs(value - before[i]) < 0.01));
                checks.push(window.stepEvaluation(400) === 0 && pixels.childElementCount === 0);
                const white = document.getElementById('evaluation-white');
                checks.push(Math.abs(Number(white.getAttribute(horizontal ? 'width' : 'height'))
                    - (horizontal ? bar.width : bar.height) * 0.5) < 0.01);
                apply(0.5);
                checks.push(pixels.childElementCount === 0);
                apply(1);
                window.applyOverlay(snapshot);
                checks.push(window.stepEvaluation(800) === 0 && !document.getElementById('evaluation-bar'));
                apply(0.5);
                checks.push(pixels.childElementCount === 0);
            }
        const ghostFree = [];
        for(const side of ['right', 'bottom']) for(const orientation of ['w', 'b'])
            for(const dither of [false, true]) for(const [from, to] of [[0.4, 0.6731], [0.6731, 0.4]]) {
            const snapshot = { dimensions: [8, 8], orientation, shapes: [], dither };
            const apply = whiteShare => window.applyOverlay({ ...snapshot,
                evalBar: { side, whiteShare, opacity: 0.6 } });
            window.applyOverlay(snapshot);
            window.evalClock = 0;
            apply(from);
            const before = await pixels();
            apply(to);
            const after = await pixels();
            ghostFree.push(after.every((value, i) => value === before[i]));
            window.stepEvaluation(100);
            const moving = await pixels();
            apply(from);
            const retargeted = await pixels();
            ghostFree.push(retargeted.every((value, i) => value === moving[i]));
        }
        window.applyOverlay({ dimensions: [8, 8], orientation: 'b', shapes: [],
            evalBar: { side: 'bottom', whiteShare: 0.5, opacity: 0.6 } });
        window.applyOverlay({ dimensions: [8, 8], orientation: 'b', shapes: [],
            evalBar: { side: 'bottom', whiteShare: 0.2, opacity: 0.6 } });
        return { checks, ghostFree, active: document.getElementById('evaluation-change').childElementCount };
    });
    assert.ok(result.checks.every(Boolean), 'scores use staggered pixel columns, preserve in-flight positions and settle without idle work');
    assert.ok(result.ghostFree.every(Boolean), `fractional score changes cannot reveal the destination early: ${JSON.stringify(result.ghostFree)}`);
    assert.equal(result.active, 6);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.getElementById('evaluation-change').childElementCount === 0,
        null, { polling: 10, timeout: 2000 });
    assert.equal(await page.evaluate(() => {
        window.applyOverlay({ dimensions: [8, 8], orientation: 'w', shapes: [],
            evalBar: { side: 'bottom', whiteShare: 1, opacity: 0.6 } });
        return document.getElementById('evaluation-change').childElementCount;
    }), 0, 'reduced-motion users get immediate scores without a transition');
});

test('independent panel slots keep native board coordinates fixed before late paint arrives', async t => {
    const win = new FakeWindow(), client = {}, transient = [];
    const bounds = { x: 500, y: 200, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds });
    t.after(() => manager.close());
    const setBounds = win.setBounds.bind(win);
    win.setBounds = next => {
        setBounds(next);
        if(win.painted) transient.push({
            x: next.x + (win.painted.boardRect?.x || 0),
            y: next.y + (win.painted.boardRect?.y || 0)
        });
    };
    const options = { boardCorners: true, boardIntro: true,
        panelLayout: { evalBarSide: 'left', rawEngineOutputSide: 'bottom' } };
    const data = { ...captureSnapshot(), positionId: 'intro' };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    manager.receive(client, data, options);
    await settle();
    win.webContents.emit('did-finish-load');
    assert.deepEqual(win.bounds, { x: 471, y: 200, width: 429, height: 565 },
        'reserve configured panels before the engine has produced any output');
    const boardRect = { x: 29, y: 0, width: 400, height: 400 };
    assert.deepEqual(win.painted.boardRect, boardRect);
    for(const extras of [
        { evalBar: { side: 'left', whiteShare: 0.6, opacity: 1 } },
        { rawEngineOutput: { side: 'bottom', lines: ['info depth 1'], opacity: 1 } },
        { evalBar: { side: 'left', whiteShare: 0.3, opacity: 1 },
            rawEngineOutput: { side: 'bottom', lines: ['info depth 2'], opacity: 1 } },
        {},
        { evalBar: { side: 'left', whiteShare: 0.8, opacity: 1 } }
    ]) {
        manager.receive(client, { ...data, ...extras }, options);
        await settle();
        assert.deepEqual(win.painted.boardRect, boardRect);
        assert.equal(win.moves, 1, 'panel paint must not move or resize the playing animation window');
    }
    assert.deepEqual(transient, [], 'there cannot be a displaced native frame between setBounds and snapshot IPC');
    assert.deepEqual(manager.inputTargets()[0].bounds, bounds);
});

test('raw output panels coexist with every evaluation side without changing board hit geometry', async t => {
    const win = new FakeWindow(), client = {};
    const bounds = { x: 500, y: 200, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds });
    t.after(() => manager.close());
    let loaded = false;
    for(const outputSide of ['left', 'bottom', 'right']) for(const evalSide of ['left', 'right', 'top', 'bottom']) {
        const data = { ...captureSnapshot(), shapes: [], positionId: 'output-test',
            evalBar: { whiteShare: 0.7, opacity: 0.6, side: evalSide },
            rawEngineOutput: { lines: ['info string test'], side: outputSide, opacity: 0.6 } };
        manager.receive(client, data);
        await new Promise(resolve => setImmediate(resolve));
        if(!loaded) { win.webContents.emit('did-finish-load'); loaded = true; }
        assert.deepEqual(win.bounds, {
            x: bounds.x - (evalSide === 'left' ? 29 : 0) - (outputSide === 'left' ? 325 : 0),
            y: bounds.y - (evalSide === 'top' ? 29 : 0),
            width: 400 + (['left', 'right'].includes(evalSide) ? 29 : 0) + (outputSide !== 'bottom' ? 325 : 0),
            height: 400 + (['top', 'bottom'].includes(evalSide) ? 29 : 0) + (outputSide === 'bottom' ? 165 : 0)
        });
        assert.deepEqual(manager.inputTargets()[0].bounds, bounds);
        assert.deepEqual(win.painted.rawEngineOutput, data.rawEngineOutput);
    }
    const rawOnly = { ...captureSnapshot(), shapes: [], positionId: 'output-test',
        rawEngineOutput: { lines: ['bestmove e2e4'], side: 'right', opacity: 1 } };
    manager.receive(client, rawOnly);
    await new Promise(resolve => setImmediate(resolve));
    manager.receive(client, { ...rawOnly, visible: false }, { retainMetrics: true });
    assert.deepEqual(win.painted.rawEngineOutput, rawOnly.rawEngineOutput, 'movement does not briefly clear an output-only panel');
    assert.equal(manager.inputTargets().length, 0, 'retained output does not create board input targets');
    manager.receive(client, { ...rawOnly, visible: false });
    assert.equal(win.painted.rawEngineOutput, undefined);
    assert.equal(win.painted.evalBar, undefined);
});

test('native engine overlays share board gestures but unrelated or stale overlays stay separate', async t => {
    const windows = [], client = {};
    const manager = new ScreenOverlayManager({ screen, createWindow: () => {
        const win = new FakeWindow();
        windows.push(win);
        return win;
    }, resolveCapture: () => ({ x: 100, y: 200, width: 400, height: 400, scaleFactor: 1 }) });
    t.after(() => manager.close());
    const data = { ...captureSnapshot(), positionId: 'same-board',
        shapes: [shape(1), { ...shape(2), persist: true }] };
    const options = { inputGroup: 'independent' };
    manager.receive(client, data, options);
    manager.receive(client, { ...data, instanceId: 'second-engine' }, options);
    await new Promise(resolve => setImmediate(resolve));
    for(const win of windows) win.webContents.emit('did-finish-load');
    assert.equal(manager.inputTargets().length, 1, 'Multiple engines must not make board input ambiguous');
    manager.inputTargets()[0].clear({ dropId: 3 });
    for(const win of windows) assert.equal(win.painted.shapes.length, 1, 'A move retires every engine arrow but keeps metrics');
    manager.receive(client, { ...data, positionId: 'next-board', instanceId: 'second-engine' }, options);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(manager.inputTargets().length, 2, 'Different observed positions must not share gestures');
    manager.receive(client, { ...data, instanceId: 'second-engine' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(manager.inputTargets().length, 2, 'Overlapping ungrouped clients keep the ambiguity protection');
});

test('multi-engine panels reserve separate lanes in both drawing modes without moving the board', async t => {
    const win = new FakeWindow(), client = {};
    const bounds = { x: 900, y: 200, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win, resolveCapture: () => bounds });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { manager.close(); await browser.close(); });
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    await page.addInitScript(() => {
        window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    let loaded = false;
    for(const dither of [false, true]) for(const side of ['left', 'right', 'bottom']) {
        const offset = side === 'bottom' ? 194 : 354;
        const data = { ...captureSnapshot(), shapes: [], positionId: 'second-engine',
            evalBar: { whiteShare: 0.7, opacity: 0.6, side },
            rawEngineOutput: { lines: ['info string second engine'], side, opacity: 0.8 } };
        manager.setDither(dither);
        manager.receive(client, data, { panelLayout: { evalBarSide: side, rawEngineOutputSide: side,
            offsets: { [side]: offset } } });
        await new Promise(resolve => setImmediate(resolve));
        if(!loaded) { win.webContents.emit('did-finish-load'); loaded = true; }
        assert.deepEqual(manager.inputTargets()[0].bounds, bounds);
        assert.equal(win.painted.evalBar.offset, offset);
        assert.equal(win.painted.rawEngineOutput.offset, offset);
        const geometry = await page.evaluate(snapshot => {
            window.applyOverlay(snapshot);
            return Object.fromEntries(['board', 'evaluation-bar', 'raw-engine-output'].map(id =>
                [id, document.getElementById(id).getBoundingClientRect().toJSON()]));
        }, win.painted);
        const board = geometry.board, bar = geometry['evaluation-bar'], output = geometry['raw-engine-output'];
        assert.equal(board.width, 400);
        assert.equal(board.height, 400);
        if(side === 'left') {
            assert.equal(board.left - bar.right, 5 + offset);
            assert.equal(bar.left - output.right, 5);
        } else if(side === 'right') {
            assert.equal(bar.left - board.right, 5 + offset);
            assert.equal(output.left - bar.right, 5);
        } else {
            assert.equal(bar.top - board.bottom, 5 + offset);
            assert.equal(output.top - bar.bottom, 5);
        }
        assert.equal(win.bounds.x + win.painted.boardRect.x, bounds.x);
        assert.equal(win.bounds.y + win.painted.boardRect.y, bounds.y);
    }
});

test('unconfirmed movement retains painted metrics for two seconds but removes arrows immediately', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const win = new FakeWindow(), client = {};
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win,
        resolveCapture: () => ({ x: 0, y: 0, width: 400, height: 400, scaleFactor: 1 }) });
    t.after(() => manager.close());
    const data = { ...captureSnapshot(), positionId: 'old', shapes: [shape(1), { ...shape(2), persist: true }] };
    manager.receive(client, data);
    await new Promise(resolve => setImmediate(resolve));
    win.webContents.emit('did-finish-load');
    assert.equal(win.visible, true);
    manager.receive(client, { ...data, visible: false, geometry: null, shapes: [] }, { retainMetrics: true });
    assert.equal(win.visible, true);
    assert.deepEqual(win.painted.shapes.map(shape => shape.id), [2]);
    assert.deepEqual(manager.inputTargets(), []);
    t.mock.timers.tick(1999);
    manager.receive(client, { ...data, visible: false, geometry: null, shapes: [] }, { retainMetrics: true });
    assert.equal(win.visible, true);
    t.mock.timers.tick(1);
    assert.equal(win.visible, false);
});

test('replacement paint cancels movement expiry and explicit hiding bypasses retention', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const win = new FakeWindow(), client = {};
    const manager = new ScreenOverlayManager({ screen, createWindow: () => win });
    t.after(() => manager.close());
    const data = { ...snapshot(), shapes: [{ ...shape(1), persist: true }] };
    manager.receive(client, data);
    win.webContents.emit('did-finish-load');
    manager.receive(client, { ...data, visible: false }, { retainMetrics: true });
    t.mock.timers.tick(500);
    manager.receive(client, { ...data, shapes: [{ ...shape(2), persist: true }] });
    t.mock.timers.tick(1500);
    assert.equal(win.visible, true);
    assert.equal(win.painted.shapes[0].id, 2);
    manager.receive(client, { ...data, visible: false }, { retainMetrics: true });
    manager.receive(client, { ...data, visible: false });
    assert.equal(win.visible, false);
});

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

test('piece highlights repeat after at least 500ms of board loss', async t => {
    for(const solid of [true, false]) {
        let now = 0;
        const windows = [], client = {};
        const manager = new ScreenOverlayManager({ screen, dither: solid, now: () => now,
            createWindow: () => { const win = new FakeWindow(); windows.push(win); return win; },
            resolveCapture: () => ({ x: 100, y: 100, width: 400, height: 400, scaleFactor: 1 }) });
        t.after(() => manager.close());
        const data = captureSnapshot(), options = { boardCorners: true, boardIntro: true };
        const settle = () => new Promise(resolve => setImmediate(resolve));
        const highlights = () => windows.flatMap(win => win.messages).filter(([, payload]) => payload.boardIntro);
        manager.receive(client, { ...data, visible: false }, options);
        manager.receive(client, data, options);
        manager.receive(client, data, options);
        await settle();
        const first = windows[0];
        assert.equal(first.messages.length, 0, 'wait for the actual renderer to load');
        first.webContents.emit('did-finish-load');
        assert.equal(first.painted.boardIntro, undefined, 'wait for recognized pieces, not geometry alone');
        data.positionId = 'p7/8/8/8/8/8/8/6K1 w - - 0 1';
        manager.receive(client, data, options);
        await settle();
        assert.equal(highlights().length, solid ? 1 : 0);
        manager.receive(client, data, options);
        await settle();
        first.webContents.emit('did-finish-load');
        manager.setDither(false);
        manager.setDither(true);
        let expected = solid ? 1 : 0;
        assert.equal(highlights().length, expected, 'updates, reloads and setting changes do not retrigger');
        for(const gap of [100, 499, 500, 501, 2000]) {
            const halfway = Math.floor(gap / 2);
            manager.receive(client, { ...data, visible: false }, options);
            now += halfway;
            manager.receive(client, { ...data, visible: false }, options);
            now += gap - halfway;
            manager.receive(client, data, options);
            await settle();
            if(gap >= 500) expected++;
            assert.equal(highlights().length, expected, `loss of ${gap}ms uses the original loss timestamp`);
            manager.receive(client, { ...data, positionId: 'p7/8/8/8/8/8/6K1/8 b - - 0 1' }, options);
            await settle();
            assert.equal(highlights().length, expected, 'ordinary moves do not retrigger');
        }
        const ids = highlights().map(([, payload]) => payload.boardIntro);
        assert.equal(new Set(ids).size, ids.length, 'each acquisition has its own highlight ID');
        manager.remove(client, data.instanceId);
        manager.receive(client, { ...data, instanceId: 'another-board' }, options);
        await settle();
        windows[1].webContents.emit('did-finish-load');
        assert.equal(highlights().length, expected + 1, 'a newly discovered board gets a highlight');
        manager.receive({}, data);
        await settle();
        windows[2].webContents.emit('did-finish-load');
        assert.equal(windows[2].painted.boardIntro, undefined, 'ordinary screen overlays never get the intro');
        manager.receive({}, data, options);
        await settle();
        windows[3].webContents.emit('did-finish-load');
        assert.ok(windows[3].painted.boardIntro, 'a new independence session gets its own highlight');
    }
});

test('piece highlights keep flowing through the middle and reverse their curl within occupied squares', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    for(const scale of [1, 1.5, 2]) for(const orientation of ['w', 'b']) {
        const context = await browser.newContext({ viewport: { width: 669, height: 645 }, deviceScaleFactor: scale });
        await context.addInitScript(() => {
            const frames = new Map();
            let id = 0;
            window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
            window.cancelAnimationFrame = id => frames.delete(id);
            window.stepIntro = elapsed => {
                const pending = [...frames.values()];
                frames.clear();
                for(const frame of pending) frame(window.introStart + elapsed);
                return frames.size;
            };
            window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
        const result = await page.evaluate(async orientation => {
            await document.fonts.load('900 100px Rubik');
            const fit = BoardIntro.prototype.fit;
            BoardIntro.prototype.fit = function(rect) { fit.call(this, rect); window.brand = this; };
            let textDraws = 0;
            const fillText = CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText = function(...args) {
                textDraws++;
                return fillText.apply(this, args);
            };
            const snapshot = { dimensions: [8, 8], orientation, shapes: [], boardCorners: true, dither: true,
                positionId: 'p7/8/8/8/8/8/8/6K1 w - - 0 1',
                evalBar: { side: 'left', whiteShare: 0.5, opacity: 1 },
                rawEngineOutput: { side: 'bottom', lines: [], opacity: 1 }, boardIntro: true };
            window.introStart = performance.now();
            window.applyOverlay(snapshot);
            await document.fonts.ready;
            await Promise.resolve();
            window.introStart = window.brand.started;
            const canvas = document.getElementById('board-intro'), ctx = canvas.getContext('2d');
            const board = document.getElementById('board').getBoundingClientRect();
            const rect = canvas.getBoundingClientRect();
            const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const coverage = (data, left, top, width, height) => {
                let count = 0;
                for(let y = top; y < top + height; y++) for(let x = left; x < left + width; x++)
                    if(data[(y * canvas.width + x) * 4 + 3]) count++;
                return count;
            };
            const initial = coverage(pixels(), 0, 0, canvas.width, canvas.height);
            window.stepIntro(150);
            const early = pixels(), quarter = Math.floor(Math.min(canvas.width, canvas.height) / 4);
            const first = coverage(early, 0, 0, quarter, quarter);
            const last = coverage(early, canvas.width - quarter, canvas.height - quarter, quarter, quarter);
            window.applyOverlay({ ...snapshot, boardIntro: undefined });
            const retained = canvas === document.getElementById('board-intro');
            window.applyOverlay({ ...snapshot, boardIntro: undefined,
                boardRect: { x: 29, y: 0, width: 640, height: 480 } });
            document.body.style.width = '900px';
            document.body.style.height = '900px';
            window.stepIntro(200);
            const fixed = document.getElementById('board').getBoundingClientRect();
            const resizeLag = [fixed.x, fixed.y, fixed.width, fixed.height];
            document.body.style.width = '';
            document.body.style.height = '';
            const aligned = () => {
                const a = canvas.getBoundingClientRect(), b = document.getElementById('board').getBoundingClientRect();
                return [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height];
            };
            const moves = [];
            document.body.style.width = '640px';
            window.applyOverlay({ ...snapshot, boardIntro: undefined, evalBar: undefined });
            window.stepIntro(500);
            moves.push(aligned());
            const middleArea = coverage(pixels(), 0, 0, canvas.width, canvas.height) / (canvas.width * canvas.height);
            document.body.style.height = '674px';
            window.applyOverlay({ ...snapshot, boardIntro: undefined, evalBar: { ...snapshot.evalBar, side: 'top' } });
            window.stepIntro(600);
            moves.push(aligned());
            document.body.style.width = '720px';
            document.body.style.height = '600px';
            window.stepIntro(700);
            moves.push(aligned());
            const resized = canvas.width === Math.round(720 * devicePixelRatio)
                && canvas.height === Math.round(406 * devicePixelRatio);
            document.body.style.width = '';
            document.body.style.height = '';
            window.applyOverlay({ ...snapshot, boardIntro: undefined });
            window.stepIntro(600);
            let previous = pixels();
            const middleChanges = [];
            for(const elapsed of [650, 700, 750, 800, 850, 900]) {
                window.stepIntro(elapsed);
                const next = pixels();
                let changed = 0;
                for(let i = 0; i < next.length; i += 4)
                    if(next[i] !== previous[i] || next[i + 1] !== previous[i + 1]
                        || next[i + 2] !== previous[i + 2] || next[i + 3] !== previous[i + 3]) changed++;
                middleChanges.push(changed);
                previous = next;
            }
            window.stepIntro(750);
            const whole = pixels();
            let textureHoles = 0;
            for(let y = 1; y < canvas.height - 1; y++) for(let x = 1; x < canvas.width - 1; x++) {
                const alpha = (y * canvas.width + x) * 4 + 3;
                if(!whole[alpha] && whole[alpha - 4] && whole[alpha + 4]
                    && whole[alpha - canvas.width * 4] && whole[alpha + canvas.width * 4]) textureHoles++;
            }
            window.stepIntro(1350);
            const revealed = pixels();
            const reversed = revealed.every((value, i) => i % 4 !== 3 || value === early[i]);
            const occupied = orientation === 'w' ? [[0, 0], [6, 7]] : [[7, 7], [1, 0]];
            let solid = true, aqua = true, onlyPieces = true, drifting = 0;
            for(let y = 0; y < canvas.height; y++) for(let x = 0; x < canvas.width; x++) {
                const offset = (y * canvas.width + x) * 4 + 3, alpha = revealed[offset];
                if(alpha !== 0 && alpha !== 255) solid = false;
                if(!alpha) continue;
                if(!whole[offset]) drifting++;
                const [r, g, b] = revealed.slice(offset - 3, offset);
                if(r < 113 || r > 231 || g < 167 || g > 246 || b < 184 || b > 250 || r >= g || g >= b) aqua = false;
                const column = Math.floor(x / canvas.width * 8), row = Math.floor(y / canvas.height * 8);
                if(!occupied.some(([cx, cy]) => cx === column && cy === row)) onlyPieces = false;
            }
            const area = coverage(revealed, 0, 0, canvas.width, canvas.height) / (canvas.width * canvas.height);
            const fading = coverage(revealed, 0, 0, canvas.width, canvas.height)
                < coverage(whole, 0, 0, canvas.width, canvas.height);
            const visited = new Uint8Array(canvas.width * canvas.height);
            let components = 0;
            for(let start = 0; start < visited.length; start++) {
                if(visited[start] || !revealed[start * 4 + 3]) continue;
                components++;
                const pending = [start];
                visited[start] = 1;
                while(pending.length) {
                    const index = pending.pop(), x = index % canvas.width, y = Math.floor(index / canvas.width);
                    for(const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                        const nx = x + dx, ny = y + dy, next = ny * canvas.width + nx;
                        if(nx < 0 || nx >= canvas.width || ny < 0 || ny >= canvas.height
                            || visited[next] || !revealed[next * 4 + 3]) continue;
                        visited[next] = 1;
                        pending.push(next);
                    }
                }
            }
            const centersClear = occupied.every(([column, row]) =>
                !revealed[(Math.floor((row + 0.5) / 8 * canvas.height) * canvas.width
                    + Math.floor((column + 0.5) / 8 * canvas.width)) * 4 + 3]);
            const pending = window.stepIntro(1500);
            const cleared = !document.getElementById('board-intro');
            window.applyOverlay(snapshot);
            await Promise.resolve();
            const replayed = !!document.getElementById('board-intro');
            window.applyOverlay({ ...snapshot, boardIntro: 2 });
            await Promise.resolve();
            const reacquired = !!document.getElementById('board-intro');
            return { initial, first, last, retained, solid, aqua, onlyPieces, middleChanges, textureHoles, reversed, drifting, centersClear, fading, components, textDraws, area, middleArea, cleared, pending, replayed, reacquired, moves, resized, resizeLag,
                bounds: [rect.x - board.x, rect.y - board.y, rect.width - board.width, rect.height - board.height] };
        }, orientation);
        assert.ok(result.first > 0 && result.last > 0, 'pieces at both ends highlight together, without a sweep');
        assert.equal(result.initial, 0, 'brackets assemble from an empty frame');
        assert.deepEqual(result.bounds, [0, 0, 0, 0], 'animation excludes the evaluation and output panels');
        assert.deepEqual(result.resizeLag, [29, 0, 640, 480], 'a delayed native resize cannot stretch or relocate highlights');
        assert.deepEqual(result.moves, Array.from({ length: 3 }, () => [0, 0, 0, 0]),
            'late side panels must move the animation with the board, not the overlay window');
        assert.ok(result.resized, 'resizing refits the pixel grid without cancelling the reveal');
        assert.equal(result.textDraws, 0, 'the intro must not draw any lettering');
        assert.ok(result.aqua && result.onlyPieces, 'only recognized occupied squares get aqua paint');
        assert.ok(result.retained && result.solid);
        assert.ok(result.textureHoles > 20, 'brackets share the visible pixel-coverage texture used by heart and skull effects');
        assert.ok(result.middleChanges.every(changed => changed > 20),
            `the actual painted pixels must keep moving through the middle: ${JSON.stringify(result.middleChanges)}`);
        assert.ok(result.centersClear, 'flowing brackets do not cover the pieces');
        assert.ok(result.fading && result.reversed, 'fragment geometry reverses while the glint keeps flowing');
        assert.ok(result.drifting > 20, 'fragments actually drift away from the bracket, not just switch pixels on and off');
        assert.ok(result.components <= 48, `the two highlights stay cohesive instead of becoming confetti: ${JSON.stringify(result)}`);
        assert.ok(result.area > 0.001 && result.area < 0.01, `brackets remain visible after 1.35s: ${JSON.stringify(result)}`);
        assert.ok(result.middleArea > 0.0028 && result.middleArea > result.area && result.middleArea < 0.01,
            'the prominent outline stays confined to the occupied squares');
        assert.ok(result.cleared && !result.replayed && result.pending === 0, 'completion removes both canvas and RAF work');
        assert.ok(result.reacquired, 'a new acquisition ID allows highlighting again');
        assert.deepEqual(errors, []);
        await context.close();
    }
});

test('result effects are sent once, only by the independent producer in solid mode, and never replay on reload', async t => {
    const windows = [], client = {};
    const manager = new ScreenOverlayManager({ screen, dither: true,
        createWindow: () => { const win = new FakeWindow(); windows.push(win); return win; },
        resolveCapture: () => ({ x: 100, y: 100, width: 400, height: 400, scaleFactor: 1 }) });
    t.after(() => manager.close());
    const data = { ...captureSnapshot(), positionId: 'mate', evalBar: { whiteShare: 0.5, opacity: 1 } };
    const result = { id: 1, kind: 'win' };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    manager.receive(client, { ...data, boardResult: result }, { boardCorners: true });
    await settle();
    const win = windows[0];
    win.webContents.emit('did-finish-load');
    assert.equal(win.painted.boardResult, undefined, 'the public snapshot cannot request result effects');
    const options = { boardCorners: true, boardResult: result };
    manager.receive(client, data, options);
    await settle();
    assert.deepEqual(win.messages.find(([, payload]) => payload.boardResult)?.[1].boardResult,
        { ...result, positionId: 'mate' });
    manager.receive(client, { ...data, visible: false }, { ...options, retainMetrics: true });
    assert.equal(win.painted.positionId, undefined, 'retained metrics do not claim a current board position');
    assert.deepEqual(win.painted.evalBar, data.evalBar, 'retaining metrics does not blank the evaluation');
    manager.receive(client, data, options);
    await settle();
    win.webContents.emit('did-finish-load');
    manager.receive(client, { ...data, visible: false }, options);
    manager.receive(client, data, options);
    await settle();
    assert.equal(win.messages.filter(([, payload]) => payload.boardResult).length, 1);
    manager.setDither(false);
    manager.receive(client, data, { ...options, boardResult: { id: 2, kind: 'loss' } });
    await settle();
    manager.setDither(true);
    manager.receive(client, data, options);
    await settle();
    assert.equal(win.messages.filter(([, payload]) => payload.boardResult).length, 1,
        'turning solid pixels on later cannot replay a missed result');
    manager.remove(client, data.instanceId);
    manager.receive(client, data, { ...options, boardResult: { id: 2, kind: 'loss' } });
    await settle();
    windows[1].webContents.emit('did-finish-load');
    assert.equal(windows[1].painted.boardResult, undefined);
});

test('result effects hold native geometry until completion, then apply the newest board layout', async t => {
    const win = new FakeWindow(), client = {};
    let bounds = { x: 100, y: 100, width: 400, height: 400, scaleFactor: 1 };
    const manager = new ScreenOverlayManager({ screen, dither: true, createWindow: () => win,
        resolveCapture: () => bounds });
    t.after(() => manager.close());
    const data = { ...captureSnapshot(), positionId: 'mate' };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const options = { boardCorners: true, boardResult: { id: 1, kind: 'win' },
        panelLayout: { evalBarSide: 'left', rawEngineOutputSide: 'bottom' } };
    manager.receive(client, data, options);
    await settle();
    win.webContents.emit('did-finish-load');
    const original = { ...win.bounds }, moves = win.moves;
    bounds = { x: 260, y: 170, width: 300, height: 300, scaleFactor: 1 };
    const nextOptions = { boardCorners: true, panelLayout: { evalBarSide: null, rawEngineOutputSide: null } };
    manager.receive(client, { ...data, positionId: 'next-board' },
        { ...nextOptions, boardResult: { id: 2, kind: 'loss' } });
    await settle();
    manager.setDither(false);
    assert.equal(win.moves, moves, 'moving or resizing the board and removing panels cannot move the result window');
    assert.deepEqual(win.bounds, original);
    assert.deepEqual(win.painted.boardRect, { x: 189, y: 70, width: 300, height: 300 },
        'new drawings stay at their real screen coordinates inside the temporarily fixed window');
    assert.equal(win.messages.filter(([, payload]) => payload.boardResult).length, 1, 'a new result cannot replace the running one');
    win.webContents.emit('ipc-message', {}, 'screenOverlayResultFinished', 2);
    assert.equal(win.moves, moves, 'an unrelated completion cannot release the running result');
    win.webContents.emit('ipc-message', {}, 'screenOverlayResultFinished', 1);
    assert.equal(win.moves, moves + 1);
    assert.deepEqual(win.bounds, { x: 260, y: 170, width: 300, height: 300 });
    assert.deepEqual(win.painted.boardRect, { x: 0, y: 0, width: 300, height: 300 });
    manager.setDither(true);
    manager.receive(client, { ...data, positionId: 'next-board' },
        { ...nextOptions, boardResult: { id: 2, kind: 'loss' } });
    await settle();
    assert.equal(win.messages.filter(([, payload]) => payload.boardResult).length, 1, 'the ignored result cannot replay later');
    manager.receive(client, data, { ...nextOptions, boardResult: { id: 3, kind: 'win' } });
    await settle();
    const renderId = win.messages.at(-1)[2];
    win.webContents.emit('ipc-message', {}, 'screenOverlayRenderFailed', renderId, 'test repaint failure');
    bounds = { x: 300, y: 200, width: 350, height: 350, scaleFactor: 1 };
    manager.receive(client, { ...data, positionId: 'after-failure' }, nextOptions);
    await settle();
    assert.deepEqual(win.bounds, { x: 300, y: 200, width: 350, height: 350 },
        'a renderer failure must not strand the native window at the old animation bounds');
});

test('heart and skull pixels wither in and out in reverse and finish despite board or mode changes', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    for(const kind of ['win', 'loss']) for(const scale of [1, 1.5, 2]) {
        const context = await browser.newContext({ viewport: { width: 509, height: 645 }, deviceScaleFactor: scale });
        await context.addInitScript(() => {
            performance.now = () => 1000;
            const frames = new Map();
            let id = 0;
            window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
            window.cancelAnimationFrame = id => frames.delete(id);
            window.stepResult = elapsed => {
                const pending = [...frames.values()];
                frames.clear();
                for(const frame of pending) frame(1000 + elapsed);
                return frames.size;
            };
            window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
        });
        const page = await context.newPage();
        await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
        const result = await page.evaluate(async kind => {
            await document.fonts.load('900 100px Rubik');
            const snapshot = { dimensions: [8, 8], orientation: 'w', shapes: [], boardCorners: true,
                dither: true, positionId: 'mate', boardResult: { id: 1, kind, positionId: 'mate' },
                evalBar: { side: 'left', whiteShare: 0.5, opacity: 1 },
                rawEngineOutput: { side: 'bottom', lines: [], opacity: 1 } };
            const ready = async () => { await document.fonts.ready; await Promise.resolve(); };
            window.applyOverlay(snapshot);
            await ready();
            const canvas = document.getElementById('board-intro'), ctx = canvas.getContext('2d');
            const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const count = data => data.reduce((sum, value, i) => sum + (i % 4 === 3 && value > 0 ? 1 : 0), 0);
            const initial = count(pixels());
            window.stepResult(300);
            const assembling = pixels(), partial = count(assembling);
            window.applyOverlay({ ...snapshot, boardResult: undefined });
            window.stepResult(1100);
            const whole = pixels(), full = count(whole);
            let left = canvas.width, right = 0, top = canvas.height, bottom = 0, solid = true;
            for(let y = 0; y < canvas.height; y++) for(let x = 0; x < canvas.width; x++) {
                const alpha = whole[(y * canvas.width + x) * 4 + 3];
                if(alpha !== 0 && alpha !== 255) solid = false;
                if(!alpha) continue;
                left = Math.min(left, x); right = Math.max(right, x);
                top = Math.min(top, y); bottom = Math.max(bottom, y);
            }
            const aligned = canvas.getBoundingClientRect().x === document.getElementById('board').getBoundingClientRect().x;
            window.stepResult(2100);
            const withering = pixels(), reversed = assembling.every((value, i) => value === withering[i]);
            const pending = window.stepResult(2450), cleared = !document.getElementById('board-intro');
            window.applyOverlay(snapshot);
            await ready();
            const replayed = !!document.getElementById('board-intro');
            window.applyOverlay({ ...snapshot, positionId: 'other-mate',
                boardResult: { id: 2, kind, positionId: 'other-mate' } });
            await ready();
            const again = !!document.getElementById('board-intro');
            const second = document.getElementById('board-intro');
            const originalRect = JSON.stringify(second.getBoundingClientRect().toJSON());
            const snapshots = [
                { ...snapshot, positionId: 'new-board', boardResult: undefined,
                    boardRect: { x: 90, y: 80, width: 240, height: 240 } },
                { ...snapshot, boardCorners: false, shapes: [], boardResult: undefined, positionId: undefined },
                { ...snapshot, dither: false, boardResult: undefined },
                { ...snapshot, boardResult: { id: 3, kind: kind === 'win' ? 'loss' : 'win', positionId: 'next-mate' } }
            ];
            performance.now = () => 1800;
            let uninterrupted = second.parentNode === document.body;
            for(const next of snapshots) {
                window.applyOverlay(next);
                await ready();
                uninterrupted &&= document.getElementById('board-intro') === second
                    && JSON.stringify(second.getBoundingClientRect().toJSON()) === originalRect;
            }
            window.stepResult(1100);
            const secondPixels = second.getContext('2d').getImageData(0, 0, second.width, second.height).data;
            const unchanged = whole.every((value, i) => value === secondPixels[i]);
            window.stepResult(2450);
            const finished = !document.getElementById('board-intro');
            return { initial, partial, full, solid, aligned, reversed, cleared, pending, replayed, again, uninterrupted, unchanged, finished,
                center: [(left + right + 1 - canvas.width) / 2 / devicePixelRatio,
                    (top + bottom + 1 - canvas.height) / 2 / devicePixelRatio],
                fraction: full / (canvas.width * canvas.height) };
        }, kind);
        assert.equal(result.initial, 0);
        assert.ok(result.partial > 0 && result.partial < result.full, JSON.stringify(result));
        assert.ok(result.reversed, 'disassembly must be the exact reverse of assembly');
        assert.ok(result.solid && result.aligned && result.center.every(offset => Math.abs(offset) <= 5),
            `the result symbol stays centered on the board: ${JSON.stringify(result)}`);
        assert.ok(result.fraction > 0.01 && result.fraction < 0.15, 'only the symbol is painted, not a board-wide wave');
        assert.ok(result.cleared && !result.replayed && result.pending === 0);
        assert.ok(result.again && result.uninterrupted && result.unchanged && result.finished,
            `updates cannot move, replace or restart a running result: ${JSON.stringify(result)}`);
        await context.close();
    }
});

test('hiding or disabling solid pixels cancels a running or queued intro without waiting for fonts', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    for(const pending of [false, true]) for(const hide of [false, true]) {
        const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
        await page.addInitScript(() => {
            window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
        });
        await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
        const result = await page.evaluate(async ({ pending, hide }) => {
            await document.fonts.load('900 100px Rubik');
            document.fonts.load = () => new Promise(() => {});
            const snapshot = { dimensions: [8, 8], orientation: 'w', shapes: [],
                positionId: 'p7/8/8/8/8/8/8/6K1 w - - 0 1',
                boardCorners: true, dither: true, boardIntro: true };
            window.applyOverlay(snapshot);
            if(!pending) await Promise.resolve();
            const running = !!document.getElementById('board-intro');
            window.applyOverlay({ ...snapshot, boardIntro: undefined, ...(hide ? { boardCorners: false } : { dither: false }) });
            await Promise.resolve();
            return { running, remains: !!document.getElementById('board-intro') };
        }, { pending, hide });
        assert.equal(result.running, !pending);
        assert.equal(result.remains, false);
        await page.close();
    }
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
        await page.setViewportSize({ width: 640, height: 805 });
        await page.addStyleTag({ content: '#raw-engine-output text { font: 10px monospace; }' });
        const wrapping = await page.evaluate(value => {
            window.applyOverlay({ ...value, rawEngineOutput: { side: 'bottom', opacity: 1, lines: ['X'.repeat(300)] } });
            const text = document.querySelector('#raw-engine-output text');
            const measure = document.createElement('canvas').getContext('2d');
            measure.font = getComputedStyle(text).font;
            const available = document.getElementById('raw-engine-output').getBoundingClientRect().width - 20;
            return { available, glyph: measure.measureText('X').width,
                widths: [...text.children].map(span => span.getComputedTextLength()) };
        }, normalizeOverlay(data));
        assert.ok(wrapping.widths.length > 1);
        for(const width of wrapping.widths.slice(0, -1)) {
            assert.ok(width <= wrapping.available + 0.1, 'wrapped rows preserve the right padding');
            assert.ok(wrapping.available - width < wrapping.glyph + 0.1,
                'bottom output fills each row instead of wrapping at a guessed character width');
        }
    } finally {
        if(context) await context.close();
        rmSync(profile, { recursive: true, force: true });
    }
});

test('raw output separators divide responses, not wrapped rows, and never follow the last entry', async t => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    await page.addInitScript(() => {
        window.screenOverlay = { onSnapshot: callback => { window.applyOverlay = callback; } };
    });
    await page.goto(pathToFileURL(path.resolve('appServer', 'ui', 'screenOverlay.html')).href);
    const results = await page.evaluate(() => {
        const results = [];
        for(const dither of [false, true]) for(const side of ['left', 'bottom', 'right']) {
            const snapshot = { dimensions: [8, 8], orientation: 'w', shapes: [], dither,
                boardRect: { x: 325, y: 0, width: 320, height: 320 } };
            const cases = [
                { name: 'wrapped', lines: [`first ${'A'.repeat(100)}`, `second ${'B'.repeat(100)}`, 'last entry'], expected: 2 },
                { name: 'single', lines: [`only ${'A'.repeat(300)}`], expected: 0 },
                { name: 'empty', lines: [], expected: 0 },
                { name: 'clipped response', lines: [`first ${'A'.repeat(1000)}`, 'last entry'], expected: 1 },
                { name: 'clipped log', lines: Array.from({ length: 40 }, (_, i) => `entry-${i}`) }
            ];
            for(const test of cases) {
                window.applyOverlay({ ...snapshot, rawEngineOutput: { side, lines: test.lines, opacity: 0.6 } });
                const panel = document.getElementById('raw-engine-output');
                const rows = [...panel.querySelectorAll('tspan')].map(span => {
                    const box = span.getBBox();
                    return { text: span.textContent, top: box.y, bottom: box.y + box.height,
                        fill: getComputedStyle(span).fill };
                });
                const separators = [...panel.querySelectorAll('#raw-engine-output-separators line')].map(line => ({
                    x1: line.x1.baseVal.value, x2: line.x2.baseVal.value, y: line.y1.baseVal.value
                }));
                results.push({ name: test.name, dither, side, expected: test.expected ?? rows.length - 1,
                    rows, separators, width: panel.getBoundingClientRect().width });
            }
        }
        window.applyOverlay({ dimensions: [8, 8], orientation: 'w', shapes: [],
            boardRect: { x: 325, y: 0, width: 320, height: 26 },
            rawEngineOutput: { side: 'left', lines: ['does not fit'], opacity: 1 } });
        results.push({ name: 'tiny panel', expected: 0,
            rows: [...document.querySelectorAll('#raw-engine-output tspan')].map(span => span.textContent), width: 320,
            separators: [...document.querySelectorAll('#raw-engine-output-separators line')] });
        return results;
    });
    for(const result of results) {
        const label = `${result.name}, ${result.side}, solid=${result.dither}`;
        assert.equal(result.separators.length, result.expected, label);
        if(result.name === 'tiny panel' || result.name === 'empty') assert.equal(result.rows.length, 0, label);
        if(result.name === 'single' || result.name === 'wrapped') assert.ok(result.rows.length > 3, label);
        if(result.name === 'single') assert.equal(new Set(result.rows.map(row => row.fill)).size, 1,
            `wrapped rows of the newest response share its emphasis: ${label}`);
        else if(result.rows.length) assert.ok(result.rows.slice(0, -1).every(row => row.fill !== result.rows.at(-1).fill),
            `only the newest response is emphasized: ${label}`);
        if(result.name === 'clipped response') assert.equal(result.rows.at(-1).text, 'last entry', label);
        if(result.name === 'clipped log') {
            assert.equal(result.rows.at(-1).text, 'entry-39', label);
            assert.notEqual(result.rows[0].text, 'entry-0', label);
        }
        for(const line of result.separators) {
            assert.equal(line.x1, 10, label);
            assert.equal(line.x2, result.width - 10, label);
            assert.ok(result.rows.some((row, i) => i && result.rows[i - 1].bottom < line.y && line.y < row.top),
                `separators stay in the space between responses: ${JSON.stringify({ label, line, rows: result.rows })}`);
            assert.ok(line.y < result.rows.at(-1).top, 'the last entry has no lower border');
        }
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
