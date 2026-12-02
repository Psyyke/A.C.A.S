import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DesktopBoardReader } from '../appServer/backend/desktopBoardReader.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('display discovery retries an initially empty source list instead of caching it forever', async () => {
    const source = readFileSync(new URL('../appServer/backend/captureBoardHost.js', import.meta.url), 'utf8');
    let discoveries = 0;
    const CaptureBoardHost = runInNewContext(source.slice(source.indexOf('export class')).replace('export class', 'class')
        + '\nCaptureBoardHost;', {
        process: { platform: 'win32' }, setTimeout, clearTimeout,
        screen: { on() {}, removeListener() {}, getAllDisplays: () => [{ id: 1, bounds: {}, scaleFactor: 1 }] },
        ipcMain: { handle() {}, removeHandler() {} },
        desktopCapturer: { getSources: async () => ++discoveries === 1 ? [] : [{ id: 'screen:1', display_id: '1' }] }
    });
    const host = new CaptureBoardHost('fixture');
    host.ready = async () => { throw new Error('capture renderer reached'); };
    try {
        await assert.rejects(host.process([], 'reader'), /No display images/);
        await assert.rejects(host.process([], 'reader'), /capture renderer reached/);
        assert.equal(discoveries, 2);
    } finally { host.close(); }
});

test('desktop reading is opt-in, single-owner and stops without replaying in-flight frames', async () => {
    const pending = [], messages = [], active = [];
    const reader = new DesktopBoardReader({
        authorize: async () => true,
        capture: id => new Promise(resolve => pending.push({ id, resolve })),
        send: (client, type, msg) => messages.push({ client, type, msg }),
        onActive: enabled => active.push(enabled)
    });
    const first = {}, other = {};
    assert.equal(pending.length, 0);
    reader.control(first, { enabled: 'yes' });
    assert.match(messages.at(-1).msg.error, /Invalid/);
    reader.control(first, { enabled: true });
    reader.control(first, { enabled: true });
    await flush();
    assert.equal(pending.length, 1, 'repeated enable commands do not duplicate capture loops');
    reader.control(other, { enabled: true });
    assert.match(messages.at(-1).msg.error, /another GUI/);
    reader.control(other, { enabled: false });
    assert.equal(reader.run.client, first);
    reader.disconnect(other);
    assert.ok(reader.run);
    reader.disconnect(first);
    const count = messages.length;
    pending.shift().resolve({ reader: { events: [{ type: 'state' }], locked: true } });
    await flush();
    assert.equal(messages.length, count, 'a capture completing after disconnect cannot restore the session');
    assert.equal(reader.run, null);
    assert.deepEqual(active, [true, false]);
});

test('native bounds are private, expire, and cannot survive a stopped or replaced reading session', async () => {
    let now = 100;
    const pending = [], messages = [];
    const reader = new DesktopBoardReader({ interval: 60000, now: () => now, authorize: async () => true,
        capture: id => new Promise(resolve => pending.push({ id, resolve })),
        send: (client, type, msg) => messages.push({ client, type, msg }) });
    const owner = {}, stranger = {};
    const bounds = { x: -300, y: 30, width: 400, height: 320, scaleFactor: 1.5 };
    try {
        reader.control(owner, { enabled: true });
        await flush();
        const { id, resolve } = pending.shift();
        resolve({ reader: { readerId: id, events: [{ type: 'state', state: ['fen'] }], locked: true, bounds } });
        await flush();
        assert.deepEqual(reader.boundsFor(owner, { readerId: id }), bounds);
        assert.equal(reader.boundsFor(stranger, { readerId: id }), null);
        assert.equal(reader.boundsFor(owner, { readerId: 'made-up' }), null);
        assert.equal(messages.at(-1).msg.locked, true);
        now += 2500;
        assert.equal(reader.boundsFor(owner, { readerId: id }), null);
        reader.stop();
        reader.control(owner, { enabled: true });
        await flush();
        assert.notEqual(pending[0].id, id);
        assert.equal(reader.boundsFor(owner, { readerId: id }), null);
    } finally { reader.stop(); }
});

test('force rescan invalidates input immediately and fences in-flight captures without changing ownership', async () => {
    const pending = [], messages = [], active = [], inputChanges = [];
    const reader = new DesktopBoardReader({ interval: 60000, authorize: async () => true,
        capture: id => new Promise(resolve => pending.push({ id, resolve })),
        send: (client, type, message) => messages.push({ client, type, message }),
        onActive: enabled => active.push(enabled), onInputChange: () => inputChanges.push(reader.inputTarget()) });
    const owner = { readyState: 1 }, stranger = { readyState: 1 };
    const bounds = { x: 10, y: 20, width: 400, height: 400 };
    const reading = (id, fen) => ({ reader: { readerId: id, bounds, locked: true,
        events: [{ type: 'state', cols: 8, rows: 8, state: [null, 1, 'w', 'w', 'w', fen] }] } });
    try {
        assert.equal(reader.rescan(stranger), false, 'rescan cannot start an unapproved session');
        reader.control(owner, { enabled: true });
        await flush();
        const first = pending.shift();
        first.resolve(reading(first.id, 'initial'));
        await flush();
        assert.ok(reader.inputTarget());
        clearTimeout(reader.timer);
        void reader.tick(reader.run);
        const stale = pending.shift(), oldRun = reader.run;
        assert.equal(reader.rescan(stranger), false);
        assert.equal(reader.run, oldRun);
        assert.equal(pending.length, 0);
        reader.run.blockedDrop = { dropId: 'stale' };
        assert.equal(reader.rescan(owner), true);
        assert.equal(reader.run.client, owner);
        assert.equal(reader.run.blockedDrop, undefined);
        assert.equal(reader.inputTarget(), null);
        assert.equal(reader.boundsFor(owner, { readerId: first.id }), null);
        assert.equal(inputChanges.at(-1), null);
        assert.deepEqual(active, [true], 'rescan must not stop streams or request permission again');
        assert.equal(pending.length, 1, 'rescan immediately starts the fresh request');
        const fresh = pending.shift();
        assert.deepEqual(fresh.id, { id: first.id, revision: 1 });
        const count = messages.length;
        stale.resolve(reading(first.id, 'stale'));
        await flush();
        assert.equal(messages.length, count, 'the old in-flight frame cannot return after the reset');
        assert.equal(reader.inputTarget(), null);
        fresh.resolve(reading(`${first.id}:1`, 'fresh'));
        await flush();
        assert.equal(reader.inputTarget().positionId, 'fresh');
    } finally { reader.stop(); }
});

test('native renderer rescans held frames with fresh geometry tokens but keeps the shared game archive', async () => {
    const source = readFileSync(new URL('../appServer/ui/desktopBoardRenderer.js', import.meta.url), 'utf8');
    const readers = [];
    class ScreenReader {
        constructor(_classifier, { archive, emit }) {
            Object.assign(this, { archive, emit, game: { publishedFen: 'fen', bottom: 'w' } });
            readers.push(this);
        }
        frame(frame) {
            this.frames = (this.frames || 0) + 1;
            this.lastFrameAt = 0;
            this.huntAt = 500;
            this.lock = frame.rect;
            if(this.lock) this.emit({ type: 'state', state: [null, 1, 'w', 'w', 'w', 'fen'], cols: 8, rows: 8 });
        }
        idle() {}
        rescan() { this.archive.push('remembered'); this.rescanned = true; }
    }
    const read = runInNewContext(source.replace('export async function', 'async function')
        .replace("import(new URL('reader.js', visionUrl))", 'Promise.resolve(fixture.reader)')
        .replace("import(new URL('classifier.js', visionUrl))", 'Promise.resolve(fixture.classifier)')
        .replace("import(new URL('pixels.js', visionUrl))", 'Promise.resolve(fixture.pixels)')
        + '\nreadDesktopBoards;', {
        fixture: { reader: { ScreenReader }, classifier: { SquareClassifier: class {} },
            pixels: { createPixelReader: () => ({ frame: frame => frame }) } },
        URL, fetch: async () => ({ ok: true, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }),
        performance: { now: () => 0 }
    });
    const frames = [{ display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, scaleFactor: 1 },
        frame: { timestamp: 123, displayWidth: 800, displayHeight: 600,
            rect: { x: 10, y: 20, w: 400, h: 400, cols: 8, rows: 8 } } }];
    const first = await read(frames, 'file:///fixture/', 'session');
    assert.equal(first.readerId, 'session:1');
    const next = await read(frames, 'file:///fixture/', { id: 'session', revision: 1 });
    assert.equal(readers[0].rescanned, true);
    assert.equal(readers[1].frames, 1, 'an unchanged video timestamp must not bypass the forced full-frame scan');
    assert.equal(readers[1].archive, readers[0].archive);
    assert.equal(readers[1].archive[0], 'remembered');
    assert.equal(next.readerId, 'session:1:1');
    assert.equal(next.events[0].type, 'state', 'the old publication cache cannot suppress the rediscovered position');
    await read(frames, 'file:///fixture/', 'another-owner');
    assert.notEqual(readers[2].archive, readers[1].archive, 'another GUI/session never inherits private board history');
    frames[0].frame.rect = null;
    const hunting = await read(frames, 'file:///fixture/', { id: 'another-owner', revision: 1 });
    assert.equal(hunting.hunting, true);
    assert.equal(hunting.retryIn, 500);
});

test('native hunt waits for the locator deadline instead of capturing sixty throttled frames per second', async () => {
    const source = readFileSync(new URL('../appServer/backend/desktopBoardReader.js', import.meta.url), 'utf8');
    const delays = [];
    const Reader = runInNewContext(source.slice(source.indexOf('export class')).replace('export class', 'class')
        + '\nDesktopBoardReader;', {
        setTimeout: (_callback, delay) => { delays.push(delay); return {}; }, clearTimeout() {}
    });
    const reader = new Reader({ now: () => 0, interval: 16, send() {},
        capture: async () => ({ reader: { locked: false, events: [], hunting: true, retryIn: 500 } }) });
    reader.run = { client: {}, id: 'session', locked: false };
    await reader.tick(reader.run);
    assert.equal(delays[0], 500);
    reader.capture = async () => ({ reader: { locked: false, events: [], retryIn: 8 } });
    await reader.tick(reader.run);
    assert.equal(delays[1], 8, 'settling a detected board still gets an early confirmation');
});

test('permission and renderer errors stop capture and are returned to the requesting GUI', async () => {
    const messages = [], active = [];
    const reader = new DesktopBoardReader({
        authorize: async () => true,
        capture: async () => { throw Object.assign(new Error('Screen Recording is denied.'), { screenBoardCode: 'screenPermission' }); },
        send: (_client, _type, msg) => messages.push(msg),
        onActive: enabled => active.push(enabled)
    });
    reader.control({}, { enabled: true });
    await flush();
    assert.equal(messages.at(-1).errorCode, 'screenPermission');
    assert.match(messages.at(-1).error, /denied/);
    assert.equal(reader.run, null);
    assert.deepEqual(active, [true, false]);
});

test('capture fails closed without a local approval handler', async () => {
    const messages = [];
    let captures = 0;
    const reader = new DesktopBoardReader({
        capture: async () => { captures++; },
        send: (_client, _type, msg) => messages.push(msg)
    });
    reader.control({}, { enabled: true });
    await flush();
    assert.equal(captures, 0);
    assert.match(messages.at(-1).error, /not approved/);
});

test('local approval is single-owner, cancellable and cannot authorize a replacement session', async () => {
    const approvals = [], messages = [];
    let captures = 0;
    const reader = new DesktopBoardReader({
        authorize: (client, signal) => new Promise(resolve => approvals.push({ client, signal, resolve })),
        capture: () => { captures++; return new Promise(() => {}); },
        send: (client, _type, msg) => messages.push({ client, msg }),
        excludeBounds: geometry => geometry
    });
    const owner = {}, stranger = {};
    try {
        reader.control(owner, { enabled: true });
        reader.control(owner, { enabled: true, exclusion: { x: 10 } });
        assert.equal(reader.rescan(stranger), false);
        assert.equal(reader.rescan(owner), true, 'the pending initial scan already has fresh geometry');
        assert.equal(approvals.length, 1);
        assert.equal(captures, 0);
        reader.control(stranger, { enabled: true });
        assert.match(messages.at(-1).msg.error, /another GUI/);
        reader.control(stranger, { enabled: false });
        assert.equal(approvals[0].signal.aborted, false);
        reader.disconnect(owner);
        assert.equal(approvals[0].signal.aborted, true);
        reader.control(stranger, { enabled: true });
        approvals[0].resolve(true);
        await flush();
        assert.equal(captures, 0, 'approval for a disconnected client cannot authorize its replacement');
        approvals[1].resolve(true);
        await flush();
        assert.equal(captures, 1);
        assert.equal(reader.run.client, stranger);
        reader.control(stranger, { enabled: false });
        reader.control(stranger, { enabled: true });
        assert.equal(approvals.length, 3, 'stopping capture revokes approval even on the same connection');
        stranger.readyState = 3;
        approvals[2].resolve(true);
        await flush();
        assert.equal(captures, 1, 'a socket closed while awaiting approval must not start capture');
    } finally { reader.stop(); }
});

test('denied or failed local approval never reaches desktop capture', async () => {
    const messages = [];
    let captures = 0;
    const reader = new DesktopBoardReader({
        authorize: async () => false,
        capture: async () => { captures++; },
        send: (_client, _type, msg) => messages.push(msg)
    });
    reader.control({}, { enabled: true });
    await flush();
    assert.match(messages.at(-1).error, /not approved/);
    reader.authorize = async () => { throw new Error('Dialog failed'); };
    reader.control({}, { enabled: true });
    await flush();
    assert.match(messages.at(-1).error, /Dialog failed/);
    assert.equal(captures, 0);
    assert.equal(reader.pending, null);
});
