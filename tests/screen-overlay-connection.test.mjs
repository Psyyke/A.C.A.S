import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = [
    '../app/assets/js/misc/featureTranslations.js',
    '../app/assets/js/screenBoard/translations.js',
    '../app/assets/js/AcasWebSocketClient.js',
    '../app/assets/js/screenBoard/overlay.js'
].map(path => readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/^export /gm, '')).join('\n');

function harness(external = {}, timers = { setTimeout, clearTimeout }, navigator = {}) {
    function input() {
        const listeners = new Map();
        const setting = {
            inert: false, attributes: {},
            setAttribute(name, value) { this.attributes[name] = value; }
        };
        return {
            checked: false, value: '0', disabled: false, setting,
            closest() { return setting; },
            addEventListener(name, callback) { listeners.set(name, callback); },
            emit(name) { listeners.get(name)?.(); }
        };
    }
    const ghost = input(), overlay = input(), capture = input(), offsetX = input(), offsetY = input(),
        status = { textContent: '' }, title = { textContent: '' },
        subtitle = { textContent: '' }, sockets = [], logs = [], versions = [], documentListeners = new Map(), windowListeners = new Map(),
        documentEvents = [];
    class Socket {
        static CONNECTING = 0;
        static OPEN = 1;
        constructor() { this.readyState = 0; this.bufferedAmount = 0; this.messages = []; this.listeners = new Map(); sockets.push(this); }
        addEventListener(type, callback) { this.listeners.set(type, callback); }
        removeEventListener(type, callback) { if(this.listeners.get(type) === callback) this.listeners.delete(type); }
        open() { this.readyState = 1; this.onopen(); this.listeners.get('open')?.(); }
        status(supported, message = 'Screen overlay available.', error, offsets = true) {
            this.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus', msg: { supported, message, error, offsets } }) });
        }
        send(message) { this.messages.push(JSON.parse(message)); }
        close() { this.readyState = 3; }
    }
    const context = {
        document: { querySelector(selector) {
            if(selector.includes('isUserscriptGhost')) return ghost;
            if(selector.includes('ghostScreenOverlay')) return overlay;
            if(selector.includes('ghostScreenCapture')) return capture;
            if(selector.includes('ghostScreenOffsetX')) return offsetX;
            if(selector.includes('ghostScreenOffsetY')) return offsetY;
            if(selector.includes('ghost-screen-overlay-status')) return status;
            if(selector.includes('ghost-floaty-title')) return title;
            if(selector.includes('ghost-floaty-subtitle')) return subtitle;
            return null;
        }, addEventListener(name, callback) { documentListeners.set(name, callback); },
        dispatchEvent(event) { documentEvents.push(event); } },
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        serverPortInput: null, WebSocket: Socket, navigator: { userAgent: '', ...navigator },
        reportServerVersion: version => versions.push(version),
        localStorage: { getItem: () => null, setItem() {} },
        window: { addEventListener(name, callback) { windowListeners.set(name, callback); } },
        IS_EXTERNAL_ENGINE_SETTING_ACTIVE: external, SERVER_INPUT_ACTIONS: new Set(),
        GET_GM_CFG_VALUE: async () => '', GET_EXTERNAL_PARAM_DB_KEY: id => id,
        BroadcastChannel: class { postMessage() {} },
        EXTERNAL_UCI_BROADCAST_NAME: 'uci', EXTERNAL_STATUS_BROADCAST_NAME: 'status',
        TRANS_OBJ: null, FULL_TRANS_OBJ: null, toast: { success() {}, message() {} },
        console: { warn: (...args) => logs.push(args), error: (...args) => logs.push(args) }, TextEncoder,
        setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval, clearInterval, queueMicrotask
    };
    vm.runInNewContext(`${source}\nglobalThis.api = { AcasWebSocketClient, sendScreenOverlay, clearScreenOverlay, connectAcasToServer, disconnectAcasFromServer, CaptureOverlay, sendUciToExternalEngine, closeAllExternalEnginesWithId };`, context);
    return { ghost, overlay, capture, offsetX, offsetY, status, title, subtitle, sockets, logs, versions, api: context.api,
        documentEvents, documentListeners,
        context, leave: () => windowListeners.get('pagehide')({ persisted: false }),
        translate(translations, configTranslations) {
            context.TRANS_OBJ = translations;
            context.FULL_TRANS_OBJ = { configTranslations };
            documentListeners.get('acas-translations-updated')();
        } };
}

test('external engine replacement waits for old queued commands and closes before restarting the same identity', async () => {
    const h = harness({ default: true });
    h.api.connectAcasToServer();
    const socket = h.sockets[0];
    socket.open();
    await h.api.sendUciToExternalEngine('uci', 'native', 'default', 'screen-one');
    let release, started;
    const reading = new Promise(resolve => { started = resolve; });
    h.context.GET_GM_CFG_VALUE = () => new Promise(resolve => { release = resolve; started(); });
    let current = true;
    const old = h.api.sendUciToExternalEngine('uci', 'native', 'default', 'screen-one', () => current);
    await reading;
    current = false;
    const closed = h.api.closeAllExternalEnginesWithId('screen-one', 'instanceId');
    const replacement = h.api.sendUciToExternalEngine('uci', 'native', 'default', 'screen-one');
    h.context.GET_GM_CFG_VALUE = async () => '';
    release('');
    assert.equal(await old, false);
    assert.equal(await closed, true);
    assert.equal(await replacement, true);
    const work = socket.messages.filter(packet => ['uci', 'closeEnginesByIdentifier'].includes(packet.type));
    assert.deepEqual(work.map(packet => packet.type), ['uci', 'closeEnginesByIdentifier', 'uci']);
});

test('last screen engine closes before disconnect and does not close another screen session', async () => {
    const external = { default: true };
    const h = harness(external);
    h.api.connectAcasToServer();
    const socket = h.sockets[0];
    socket.open();
    for(const id of ['screen-one', 'screen-two'])
        await h.api.sendUciToExternalEngine('uci', 'native', 'default', id);
    await h.api.closeAllExternalEnginesWithId('screen-one', 'instanceId');
    assert.deepEqual(socket.messages.filter(packet => packet.type === 'closeEnginesByIdentifier').map(packet => packet.msg.identifier),
        ['screen-one']);
    external.default = false;
    await h.api.closeAllExternalEnginesWithId('screen-two', 'instanceId');
    assert.equal(socket.readyState, 3);
    assert.deepEqual(socket.messages.filter(packet => packet.type === 'closeEnginesByIdentifier').map(packet => packet.msg.identifier),
        ['screen-one', 'screen-two']);
    const local = harness();
    await local.api.closeAllExternalEnginesWithId('local-board', 'instanceId');
    assert.equal(local.sockets.length, 0, 'local engines do not open a websocket just to close');
});

test('leaving the page closes only external engine identities owned by this page', async () => {
    const h = harness({ default: true });
    h.api.connectAcasToServer();
    const socket = h.sockets[0];
    socket.open();
    await h.api.sendUciToExternalEngine('uci', 'native', 'default', 'screen-one');
    h.leave();
    const closes = socket.messages.filter(packet => packet.type === 'closeEnginesByIdentifier');
    assert.equal(closes.length, 1);
    assert.equal(closes[0].msg.type, 'identifierKey');
    assert.equal(closes[0].msg.identifier, JSON.stringify(['native', 'default', 'screen-one']));
    h.leave();
    assert.equal(socket.messages.filter(packet => packet.type === 'closeEnginesByIdentifier').length, 1);
});

test('engine connections report versions, recognize legacy replies and ignore replaced sockets', () => {
    const h = harness();
    const client = new h.api.AcasWebSocketClient();
    client.connect();
    const first = client.socket;
    first.open();
    const reply = (socket, data) => socket.onmessage({ data: JSON.stringify(data) });
    reply(first, { type: 'serverInfo', version: '1.2.1' });
    reply(first, { type: 'enginesList', msg: [] });
    assert.deepEqual(h.versions, ['1.2.1']);
    client.disconnect();
    client.connect();
    client.socket.open();
    reply(first, { type: 'serverInfo', version: '1.0.0' });
    reply(client.socket, { type: 'enginesList', msg: [] });
    reply(client.socket, { type: 'enginesList', msg: [] });
    assert.deepEqual(h.versions, ['1.2.1', null]);
    client.disconnect();
});

test('send rejects replaced sockets and catches a close race without reporting success', async () => {
    const h = harness();
    const events = [];
    const client = new h.api.AcasWebSocketClient(type => events.push(type));
    const pending = client.send({ type: 'first' });
    const old = h.sockets[0];
    old.open();
    client.socket = null;
    client.connect();
    assert.equal(await pending, false);
    assert.equal(old.messages.some(message => message.type === 'first'), false);

    const current = h.sockets[1];
    current.open();
    current.send = () => { throw new Error('closed while sending'); };
    const before = events.filter(type => type === 'sent').length;
    assert.equal(await client.send({ type: 'second' }), false);
    assert.equal(events.filter(type => type === 'sent').length, before);
    assert.match(String(h.logs.at(-1)[0]), /Could not send/);
    client.disconnect();
});

test('desktop offsets track Draw on screen, including restored values', () => {
    const h = harness();
    assert.equal(h.overlay.disabled, false);
    for(const input of [h.offsetX, h.offsetY]) {
        assert.equal(input.disabled, true);
        assert.equal(input.setting.inert, true);
        assert.equal(input.setting.attributes['aria-disabled'], 'true');
    }
    h.overlay.checked = true;
    h.overlay.emit('acas-value-set');
    assert.equal(h.offsetX.disabled, false);
    assert.equal(h.offsetY.disabled, false);
    h.overlay.checked = false;
    h.overlay.emit('change');
    assert.equal(h.offsetX.disabled, true);
    assert.equal(h.offsetY.disabled, true);
});

test('mobile devices force Draw on screen off even when a saved value is restored', () => {
    for(const navigator of [
        { userAgentData: { mobile: true } },
        { userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet)' },
        { userAgent: 'Mozilla/5.0 (iPhone)' },
        { userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }
    ]) {
        const h = harness({}, { setTimeout, clearTimeout }, navigator);
        h.ghost.checked = true;
        h.overlay.checked = true;
        h.capture.checked = true;
        h.overlay.emit('acas-value-set');
        assert.equal(h.overlay.checked, false);
        assert.equal(h.capture.checked, false);
        assert.equal(h.capture.disabled, true);
        assert.equal(h.overlay.disabled, true);
        assert.equal(h.overlay.setting.inert, true);
        assert.equal(h.overlay.setting.attributes['aria-disabled'], 'true');
        assert.equal(h.offsetX.disabled, true);
        assert.equal(h.offsetY.disabled, true);
        assert.equal(h.sockets.length, 0);
    }
});

test('server screen reading negotiates support before issuing any capture command to an older server', () => {
    const h = harness();
    h.ghost.checked = true;
    h.capture.checked = true;
    h.capture.emit('change');
    const socket = h.sockets[0];
    socket.open();
    assert.ok(socket.messages.some(message => message.type === 'screenOverlayCapabilities'));
    socket.status(true);
    assert.equal(socket.messages.some(message => message.type === 'screenBoardControl'), false);
    h.capture.checked = false;
    h.capture.emit('change');
});

test('overlay-only connection failures appear in status without console output', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].onerror({ message: 'connection failed' });
    assert.match(h.status.textContent, /unavailable/);
    assert.deepEqual(h.logs, []);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('external engine connection errors retain their console reporting', () => {
    const h = harness({ default: true });
    h.api.connectAcasToServer();
    h.sockets[0].onerror({ message: 'connection failed' });
    assert.equal(h.logs.length, 2);
    h.api.disconnectAcasFromServer();
});

test('screen overlay connects without an external engine and clears before disconnect', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    assert.equal(h.sockets.length, 1);
    h.sockets[0].open();
    assert.equal(h.sockets[0].messages.at(-1).type, 'screenOverlayCapabilities');
    assert.match(h.status.textContent, /Connecting/);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), false);
    h.sockets[0].status(true);
    assert.match(h.status.textContent, /available/);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), true);
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, true);
    h.overlay.checked = false;
    h.overlay.emit('change');
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, false);
    assert.equal(h.sockets[0].readyState, 3);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), false);
});

test('captured arrow IDs remain stable and old-position hints cannot flash back after a move', async () => {
    const h = harness();
    h.ghost.checked = h.overlay.checked = true;
    h.overlay.emit('change');
    const socket = h.sockets[0];
    socket.open();
    socket.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus', msg: { supported: true, capture: true } }) });
    const session = { id: 'capture', state: [1, 1, 'w', 'w', 'w', 'old-fen'], dims: '8x8' };
    const overlay = new h.api.CaptureOverlay(session);
    overlay.update({ browser: 'capture' });
    const entry = { profileID: 'default', category: 'move', shapeType: 'arrow',
        shapeSquare: ['e2', 'e4'], shapeConfig: {}, positionFen: 'old-fen' };
    overlay.render([entry]);
    await Promise.resolve();
    const id = socket.messages.at(-1).msg.shapes[0].id;
    overlay.render([{ ...entry }]);
    await Promise.resolve();
    assert.equal(socket.messages.at(-1).msg.shapes[0].id, id, 'unchanged analysis does not recreate arrows');
    session.state[5] = 'new-fen';
    overlay.reset();
    overlay.render([entry]);
    await Promise.resolve();
    assert.equal(socket.messages.at(-1).msg.visible, false);
    overlay.render([{ ...entry, positionFen: 'new-fen', shapeSquare: ['d2', 'd4'] }]);
    await Promise.resolve();
    assert.equal(socket.messages.at(-1).msg.visible, true);
    assert.deepEqual(socket.messages.at(-1).msg.shapes[0].positions, ['d2', 'd4']);
    const book = { ...entry, category: 'book', positionFen: 'new-fen', shapeSquare: ['c2', 'c4'] };
    overlay.render([book]);
    overlay.render([{ ...book, positionFen: undefined, shapeSquare: ['e4', 'e3'] }]);
    overlay.render([{ category: 'book', profileID: 'default', positionFen: 'old-fen' }]);
    await Promise.resolve();
    assert.deepEqual(socket.messages.at(-1).msg.shapes.map(shape => shape.positions), [['c2', 'c4'], ['d2', 'd4']]);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('hover-only hints and board presses use the server only when it supports them', async () => {
    const h = harness();
    h.ghost.checked = h.overlay.checked = true;
    h.overlay.emit('change');
    const socket = h.sockets[0];
    socket.open();
    const status = msg => socket.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus',
        msg: { supported: true, offsets: true, capture: true, ...msg } }) });
    status({});
    const session = { id: 'capture', state: [1, 1, 'w', 'w', 'w', 'fen'], dims: '8x8' };
    const overlay = new h.api.CaptureOverlay(session);
    overlay.update({ browser: 'capture' });
    overlay.render([{ profileID: 'default', category: 'move', shapeType: 'arrow', shapeSquare: ['e7', 'e5'],
        shapeConfig: {}, positionFen: 'fen', from: 'e2', forceHoverOnly: true }]);
    await Promise.resolve();
    const shape = () => socket.messages.at(-1).msg.shapes[0];
    assert.equal(shape().display, 'none', 'older servers keep hover hints hidden');
    assert.equal('hoverSquare' in shape(), false);
    status({ hover: true, presses: true });
    h.documentListeners.get('acas-screen-sessions-changed')({ detail: 1 });
    assert.deepEqual(socket.messages.filter(message => message.type === 'screenPressControl').map(message => message.msg),
        [{ enabled: true }]);
    overlay.publish();
    assert.equal(shape().display, '');
    assert.equal(shape().hoverSquare, 'e2');
    socket.onmessage({ data: JSON.stringify({ type: 'screenBoardPress', msg: { positionId: 'fen', square: 'e2' } }) });
    assert.equal(JSON.stringify(h.documentEvents.map(event => [event.type, event.detail])),
        JSON.stringify([['acas-screen-board-press', { positionId: 'fen', square: 'e2' }]]));
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('overlay disable clears its board without disconnecting an external engine', () => {
    const h = harness({ default: true });
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(true);
    h.api.sendScreenOverlay({ instanceId: 'one', visible: true });
    h.api.clearScreenOverlay('one');
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, false);
    h.overlay.checked = false;
    h.overlay.emit('change');
    assert.equal(h.sockets[0].readyState, 1);
});

test('external engine shutdown leaves an enabled overlay connected', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(true);
    h.api.disconnectAcasFromServer();
    assert.equal(h.sockets[0].readyState, 1);
});

test('ordinary external engine connections do not request overlay capabilities', () => {
    const h = harness({ default: true });
    h.api.connectAcasToServer();
    h.sockets[0].open();
    assert.equal(h.sockets[0].messages.some(message => message.type === 'screenOverlayCapabilities'), false);
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    assert.equal(h.sockets[0].messages.at(-1).type, 'screenOverlayCapabilities');
    h.sockets[0].status(true);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('unsupported servers do not receive drawing snapshots', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(false, 'Wayland is not supported');
    assert.match(h.status.textContent, /Wayland/);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), false);
    assert.equal(h.sockets[0].messages.some(message => message.type === 'screenOverlay'), false);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('older servers without a capability reply prompt for an update', () => {
    let callback;
    const h = harness({}, {
        setTimeout: fn => { callback = fn; return 1; },
        clearTimeout: () => {}
    });
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    callback();
    assert.match(h.status.textContent, /Update the local server/);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), false);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('oversized snapshots pause the overlay instead of disconnecting engines', () => {
    const h = harness({ default: true });
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(true);
    h.api.sendScreenOverlay({ instanceId: 'one', visible: true });
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', data: 'x'.repeat(512 * 1024) }), false);
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, false);
    assert.equal(h.sockets[0].readyState, 1);
    assert.match(h.status.textContent, /paused/);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), true);
    assert.match(h.status.textContent, /available/);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('language changes update Ghost title, subtitle and current status without losing errors', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(false, 'Wayland is not supported');
    h.translate({ ghostScreen: { tagline: 'Haamuasetukset', unavailable: 'Ei käytettävissä.' } },
        { isUserscriptGhost: ['Suojamoodi', 'Kuvaus'] });
    assert.equal(h.title.textContent, 'Suojamoodi');
    assert.equal(h.subtitle.textContent, 'Haamuasetukset');
    assert.equal(h.status.textContent, 'Ei käytettävissä. Wayland is not supported');
    h.sockets[0].status(true);
    h.translate({ ghostScreen: { tagline: 'Ghost settings', available: 'Overlay ready.' } },
        { isUserscriptGhost: ['Ghost Script', 'Description'] });
    assert.equal(h.status.textContent, 'Overlay ready.');
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('pixel offsets update the active overlay without changing its source snapshot', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(true);
    const snapshot = { instanceId: 'one', visible: true };
    h.api.sendScreenOverlay(snapshot);
    h.offsetX.value = '15';
    h.offsetX.emit('input');
    h.offsetY.value = '-12';
    h.offsetY.emit('input');
    assert.deepEqual(h.sockets[0].messages.at(-1).msg.offset, { x: 15, y: -12 });
    assert.equal(snapshot.offset, undefined);
    h.offsetX.value = '2.5';
    h.offsetX.emit('input');
    assert.match(h.status.textContent, /whole pixel offsets/);
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, false);
    h.offsetX.value = '0';
    h.offsetX.emit('input');
    assert.deepEqual(h.sockets[0].messages.at(-1).msg.offset, { x: 0, y: -12 });
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, true);
    h.overlay.checked = false;
    h.overlay.emit('change');
});

test('Screenshare overlay diagnostics translate live without leaking stale errors into inactive status', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    const socket = h.sockets[0];
    socket.open();
    socket.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus', msg: {
        supported: true, errorCode: 'overlayNoMatch', error: 'Screenshare board is hidden or has no unique screen match.'
    } }) });
    h.translate({ ghostScreen: { unavailable: 'Ei käytettävissä.' }, screenBoard: { overlayNoMatch: 'Lauta on piilossa.' } });
    assert.equal(h.status.textContent, 'Ei käytettävissä. Lauta on piilossa.');
    h.translate({ ghostScreen: { unavailable: 'Unavailable.' }, screenBoard: { overlayNoMatch: 'Board is hidden.' } });
    assert.equal(h.status.textContent, 'Unavailable. Board is hidden.');
    socket.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus', msg: {
        supported: true, errorCode: 'overlayFailed', errorDetail: 'EACCES', error: 'Cannot match Screenshare board: EACCES'
    } }) });
    h.translate({ screenBoard: { overlayFailed: 'Virhe: {error}' } });
    assert.match(h.status.textContent, /Virhe: EACCES$/);
    h.overlay.checked = false;
    h.overlay.emit('change');
    assert.doesNotMatch(h.status.textContent, /EACCES|Virhe/);
});

test('Screenshare drawings require capture matching support rather than guessing coordinates on old servers', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    const socket = h.sockets[0];
    socket.open();
    socket.status(true);
    const snapshot = { instanceId: 'capture', visible: true, geometry: { browser: 'capture' } };
    assert.equal(h.api.sendScreenOverlay(snapshot), false);
    assert.match(h.status.textContent, /Update the local server/);
    assert.equal(socket.messages.some(packet => packet.type === 'screenOverlay'), false);
    socket.onmessage({ data: JSON.stringify({ type: 'screenOverlayStatus', msg: { supported: true, capture: true } }) });
    assert.equal(h.api.sendScreenOverlay(snapshot), true);
    h.overlay.checked = false;
    h.overlay.emit('change');
    assert.equal(socket.messages.at(-1).msg.visible, false);
});

test('older servers still draw at zero offset but require an update for offsets', () => {
    const h = harness();
    h.ghost.checked = true;
    h.overlay.checked = true;
    h.overlay.emit('change');
    h.sockets[0].open();
    h.sockets[0].status(true, 'Screen overlay available.', undefined, null);
    assert.equal(h.api.sendScreenOverlay({ instanceId: 'one', visible: true }), true);
    h.offsetX.value = '5';
    h.offsetX.emit('input');
    assert.match(h.status.textContent, /Update the local server/);
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, false);
    h.offsetX.value = '0';
    h.offsetX.emit('input');
    assert.equal(h.sockets[0].messages.at(-1).msg.visible, true);
    h.overlay.checked = false;
    h.overlay.emit('change');
});
