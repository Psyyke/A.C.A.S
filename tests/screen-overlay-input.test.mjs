import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ScreenOverlayInput } from '../appServer/backend/screenOverlayInput.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

function harness(t) {
    const hook = new EventEmitter(), errors = [];
    hook.starts = hook.stops = 0;
    hook.start = () => hook.starts++;
    hook.stop = () => hook.stops++;
    let clears = 0;
    const target = { id: {}, positionId: 'position-1', bounds: { x: -600, y: 80, width: 500, height: 400 },
        dimensions: [10, 8], orientation: 'w', clear: () => clears++ };
    const targets = [target];
    const input = new ScreenOverlayInput({ getTargets: () => targets, loadHook: async () => hook,
        pointForEvent: event => ({ x: event.x, y: event.y }), reportError: error => errors.push(error.message) });
    t.after(() => { input.close(); assert.deepEqual(errors, []); });
    const emit = (name, x, y, button = 1) => hook.emit(name, { x, y, button });
    const click = (x, y, button = 1) => { emit('mousedown', x, y, button); emit('mouseup', x, y, button); };
    return { hook, target, targets, input, emit, click, clears: () => clears };
}

test('two completed clicks on different variant-board squares clear only after the second release', async t => {
    const h = harness(t);
    h.input.sync();
    await flush();
    h.click(-575, 105);
    assert.equal(h.clears(), 0, 'selection alone keeps the arrows');
    h.emit('mousedown', -525, 105);
    assert.equal(h.clears(), 0);
    h.emit('mouseup', -525, 105);
    assert.equal(h.clears(), 1);
    h.click(-575, 105);
    h.click(-570, 110);
    assert.equal(h.clears(), 1, 'repeated clicks in the same square deselect, rather than clear');
});

test('global chess shortcuts ignore focused app windows and held keys until release', async t => {
    const h = harness(t);
    let focused = true;
    const sent = [];
    h.input.shouldIgnoreShortcuts = () => focused;
    h.input.keycodeForCode = code => ({ KeyQ: 1, KeyR: 2 })[code];
    h.input.sendShortcut = (_client, type, message) => { if(type === 'screenShortcut') sent.push(message.action); };
    h.input.configureShortcuts({ readyState: 1 }, { concealAssistance: 'KeyQ', instanceRestart: 'KeyR' });
    await flush();
    h.hook.emit('keydown', { keycode: 1 });
    focused = false;
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, [], 'A key held while leaving the app must not become a shortcut');
    h.hook.emit('keyup', { keycode: 1 });
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, ['concealAssistance']);
    h.hook.emit('keyup', { keycode: 1 });
    focused = true;
    h.hook.emit('keydown', { keycode: 2 });
    h.hook.emit('keyup', { keycode: 2 });
    assert.deepEqual(sent, ['concealAssistance']);
    focused = false;
    h.hook.emit('keydown', { keycode: 2 });
    assert.deepEqual(sent, ['concealAssistance', 'instanceRestart']);
});

test('focused concealment can reveal hidden drawings without enabling restart or held-key repeats', async t => {
    const h = harness(t), client = { readyState: 1 }, sent = [];
    let hidden = false;
    h.input.shouldIgnoreShortcuts = () => true;
    h.input.keycodeForCode = () => 1;
    h.input.sendShortcut = (_client, type, message) => {
        if(type !== 'screenShortcut') return;
        sent.push(message.action);
        if(message.action === 'concealAssistance') hidden = false;
    };
    const bindings = { concealAssistance: 'KeyQ', instanceRestart: 'KeyQ' };
    h.input.configureShortcuts(client, bindings, {
        allowWhileFocused: action => hidden && action === 'concealAssistance'
    });
    await flush();
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, []);
    h.hook.emit('keyup', { keycode: 1 });
    hidden = true;
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, ['concealAssistance']);
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, ['concealAssistance'], 'A held key must not hide drawings again');
    h.hook.emit('keyup', { keycode: 1 });
    h.input.shortcutTimes.clear();
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, ['concealAssistance'], 'Visible drawings keep the focused-app protection');
    h.hook.emit('keyup', { keycode: 1 });
    hidden = true;
    h.input.configureShortcuts(client, bindings);
    h.hook.emit('keydown', { keycode: 1 });
    assert.deepEqual(sent, ['concealAssistance'], 'Reconfiguration without the exception must restore the default protection');
});

test('dragging between squares clears on release, not mouse-down or small same-square jitter', async t => {
    const h = harness(t);
    h.input.sync();
    await flush();
    h.emit('mousedown', -575, 105);
    assert.equal(h.clears(), 0);
    h.emit('mouseup', -425, 205);
    assert.equal(h.clears(), 1);
    h.emit('mousedown', -575, 105);
    h.emit('mouseup', -573, 106);
    assert.equal(h.clears(), 1);
});

test('outside clicks, right clicks, changed positions and moved boards cannot complete an old selection', async t => {
    const h = harness(t);
    h.input.sync();
    await flush();
    for(const cancel of [
        () => h.click(20, 20),
        () => h.click(-525, 105, 2),
        () => { h.target.positionId += '-new'; },
        () => { h.target.bounds.x += 1; },
        () => { h.target.orientation = 'b'; }
    ]) {
        h.input.selection = null;
        h.click(-575, 105);
        cancel();
        h.click(-525, 105);
        assert.equal(h.clears(), 0);
    }
    h.emit('mousedown', -575, 105);
    h.target.positionId = 'next-position';
    h.emit('mouseup', -425, 205);
    assert.equal(h.clears(), 0, 'vision changed the position during the drag');
    h.emit('mousedown', -575, 105);
    h.emit('mouseup', 20, 20);
    assert.equal(h.clears(), 0, 'releasing outside the board cancels a drag');
});

test('only the owning native reader gets a board-relative press and a scoped drop, even if motion hid its arrow', async t => {
    const h = harness(t), client = { readyState: 1 };
    Object.assign(h.target, { readerId: 'native:42', client });
    h.input.sync(); await flush();
    h.emit('mousedown', -575, 105);
    assert.equal(h.input.readerGesture({ readyState: 1 }), null);
    assert.equal(h.input.readerGesture(client).to, null);
    h.targets.length = 0; h.input.sync();
    assert.equal(h.hook.stops, 0, 'hiding arrows does not lose the release');
    h.emit('mouseup', -425, 205);
    assert.equal(h.hook.stops, 1);
    const { from, to, positionId } = h.input.readerGesture(client);
    assert.deepEqual({ from, to, positionId }, { from: 0, to: 23, positionId: 'position-1' });
    assert.equal(h.clears(), 0);
    h.targets.push(h.target); h.input.sync(); await flush();
    h.click(-575, 105); h.click(-525, 105);
    assert.equal(h.input.readerGesture(client).from, 0);
    assert.equal(h.input.readerGesture(client).to, 1);
    h.input.keepListening = () => true;
    h.click(-575, 105);
    h.emit('mousedown', -525, 105);
    h.targets.length = 0;
    h.emit('mouseup', -525, 105);
    assert.equal(h.input.readerGesture(client).to, 1, 'a click placement can hide its own geometry before mouseup');
    assert.equal(h.hook.stops, 1, 'brief native motion does not stop and restart the input hook each ply');
    h.targets.push(h.target);
    h.emit('mousedown', -575, 105); h.emit('mouseup', 20, 20);
    assert.equal(h.input.readerGesture(client), null);
    h.emit('mousedown', -575, 105); h.input.forgetReader();
    assert.equal(h.input.readerGesture(client), null, 'stopping the reader cancels a held press');
});

test('overlapping boards are ambiguous and cannot clear one another', async t => {
    const h = harness(t);
    h.input.sync();
    await flush();
    h.click(-575, 105);
    h.targets.push({ ...h.target, id: {} });
    h.click(-525, 105);
    assert.equal(h.clears(), 0);
});

test('outside-board presses never create a reader hold or complete a two-click move', async t => {
    const h = harness(t), client = { readyState: 1 };
    Object.assign(h.target, { readerId: 'native:42', client });
    h.input.sync();
    await flush();
    for(const [x, y] of [[-601, 105], [-100, 105], [-575, 79], [-575, 480], [-350, 55]]) {
        h.click(-575, 105);
        h.emit('mousedown', x, y);
        assert.equal(h.input.readerGesture(client), null, 'a border or title-bar press is not a held piece');
        h.emit('mouseup', -525, 105);
        assert.equal(h.input.readerGesture(client), null, 'dragging into the board cannot start a move');
        assert.equal(h.input.selection, null, 'an outside press cancels an old first click');
        assert.equal(h.clears(), 0);
    }
    h.target.bounds = { ...h.target.bounds, x: 200, y: 300 };
    h.emit('mousedown', -575, 105);
    assert.equal(h.input.readerGesture(client), null, 'the previous board location is not interactive');
});

test('the native hook is lazy, shared, mouse-only and stopped when inactive or closed', async t => {
    const h = harness(t);
    h.targets.length = 0;
    h.input.sync();
    await flush();
    assert.equal(h.hook.starts, 0);
    h.targets.push(h.target);
    for(let i = 0; i < 10; i++) h.input.sync();
    await flush();
    assert.equal(h.hook.starts, 1);
    assert.deepEqual(h.hook.eventNames().sort(), ['mousedown', 'mouseup']);
    h.targets.length = 0;
    h.input.sync();
    assert.equal(h.hook.stops, 1);
    assert.deepEqual(h.hook.eventNames(), []);
    h.targets.push(h.target);
    h.input.sync();
    await flush();
    assert.equal(h.hook.starts, 2);
    h.input.close();
    assert.equal(h.hook.stops, 2);
    assert.deepEqual(h.hook.eventNames(), []);
});

test('pending hook loads cannot start after close and unavailable hooks report once per active session', async () => {
    let resolve, starts = 0;
    const errors = [], target = {};
    const input = new ScreenOverlayInput({ getTargets: () => [target],
        loadHook: () => new Promise(done => { resolve = done; }),
        reportError: error => errors.push(error.message) });
    input.sync();
    await flush();
    input.close();
    resolve({ start: () => starts++ });
    await flush();
    assert.equal(starts, 0);
    const failed = new ScreenOverlayInput({ getTargets: () => [target],
        loadHook: async () => { throw new Error('Permission denied'); },
        reportError: error => errors.push(error.message) });
    failed.sync();
    await flush();
    failed.sync();
    await flush();
    assert.deepEqual(errors, ['Permission denied']);
    failed.close();
});

test('Moves On Demand gets board-square presses only after its client opts in', async t => {
    const h = harness(t), client = { readyState: 1 }, presses = [];
    Object.assign(h.target, { client, dimensions: [8, 8], bounds: { x: 0, y: 0, width: 800, height: 800 },
        positionId: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' });
    h.input.sendPress = (to, msg) => { assert.equal(to, client); presses.push(msg.square); };
    h.input.sync();
    await flush();
    h.click(450, 650);
    assert.deepEqual(presses, [], 'nothing is sent without opting in');
    h.input.configurePresses(client, true);
    h.click(450, 650);
    h.target.orientation = 'b';
    h.click(450, 650);
    h.input.configurePresses(client, false);
    h.click(450, 650);
    assert.deepEqual(presses, ['e2', 'd7']);
});

test('picking up another piece of the same side is a new selection, not a move', async t => {
    const h = harness(t);
    Object.assign(h.target, { dimensions: [8, 8], bounds: { x: 0, y: 0, width: 800, height: 800 },
        positionId: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' });
    h.input.sync();
    await flush();
    h.click(450, 650);
    h.click(350, 650);
    assert.equal(h.clears(), 0, 'e2 then d2 only switches the selected pawn');
    h.click(350, 450);
    assert.equal(h.clears(), 1, 'd2 to d4 is a move');
    h.input.canMove = (fen, from, to) => from === 'e2' && ['e3', 'e4'].includes(to);
    h.click(450, 650);
    h.click(450, 350);
    assert.equal(h.clears(), 1, 'e2 then an empty e5 plays nothing, so the arrows stay');
    h.click(450, 650);
    h.click(450, 50);
    assert.equal(h.clears(), 1, 'e2 then the enemy e8 king plays nothing either');
    h.click(450, 650);
    h.click(450, 450);
    assert.equal(h.clears(), 2, 'e2 to e4 still clears');
});