import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../userscript-components/UniversalBoardDrawer.js', import.meta.url), 'utf8');

const UniversalBoardDrawer = new Function('setInterval', 'clearInterval', `${source}\nreturn UniversalBoardDrawer;`);

function makeSvgElement(tag) {
    const attrs = new Map();
    const el = {
        tagName: tag,
        style: {},
        children: [],
        parentNode: null,
        removed: false,
        setAttribute(name, value) { attrs.set(name, String(value)); },
        getAttribute(name) { return attrs.get(name) ?? null; },
        get attributes() { return [...attrs.entries()].map(([name, value]) => ({ name, value })); },
        appendChild(child) {
            child.parentNode = el;
            el.children.push(child);
            return child;
        },
        prepend(child) {
            child.parentNode = el;
            el.children.unshift(child);
        },
        insertBefore(child) {
            child.parentNode = el;
            el.children.push(child);
            return child;
        },
        querySelector() { return null; },
        getBBox() { return { width: 10, height: 10 }; },
        remove() {
            el.removed = true;
            if(el.parentNode) {
                el.parentNode.children = el.parentNode.children.filter(c => c !== el);
                el.parentNode = null;
            }
        }
    };
    return el;
}

function createDrawerEnv({
    rect = { top: 100, left: 200, width: 400, height: 400 },
    config = {}
} = {}) {
    let currentRect = { ...rect };
    let rectReads = 0;
    const listeners = new Map();
    const intervals = new Map();
    let nextIntervalId = 1;
    const observers = [];
    const createdTags = [];

    const body = makeSvgElement('body');
    body.getBoundingClientRect = () => ({ top: 0, left: 0, width: 1200, height: 900 });

    const doc = {
        body,
        createElementNS(_ns, tag) {
            createdTags.push(tag);
            return makeSvgElement(tag);
        },
        addEventListener(type, fn) {
            if(!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        }
    };

    class MockResizeObserver {
        constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = false; observers.push(this); }
        observe(el) { this.observed.push(el); }
        disconnect() { this.disconnected = true; }
    }

    const win = {
        document: doc,
        scrollY: 0,
        ResizeObserver: MockResizeObserver
    };

    const boardElem = {
        getBoundingClientRect() {
            rectReads++;
            return {
                ...currentRect,
                right: currentRect.left + currentRect.width,
                bottom: currentRect.top + currentRect.height
            };
        }
    };

    const mockSetInterval = (cb, ms) => {
        const id = nextIntervalId++;
        intervals.set(id, { cb, ms });
        return id;
    };
    const mockClearInterval = id => { intervals.delete(id); };

    const DrawerClass = UniversalBoardDrawer(mockSetInterval, mockClearInterval);
    const drawer = new DrawerClass(boardElem, { window: win, ...config });

    return {
        DrawerClass,
        drawer,
        win,
        doc,
        listeners,
        intervals,
        observers,
        createdTags,
        getRectReads: () => rectReads,
        resetRectReads: () => { rectReads = 0; },
        setRect(patch) { currentRect = { ...currentRect, ...patch }; },
        dispatch(type, event) {
            for(const fn of [...(listeners.get(type) || [])]) fn(event);
        },
        tickInterval() {
            for(const { cb } of [...intervals.values()]) cb();
        }
    };
}

test('mousemove skips layout reads when no square listeners exist and handles enter/leave/edge bounds cleanly', () => {
    const env = createDrawerEnv({ rect: { top: 100, left: 200, width: 400, height: 400 } });
    env.resetRectReads();

    // No square listeners -> mousemove must not trigger getBoundingClientRect().
    env.dispatch('mousemove', { clientX: 225, clientY: 125 });
    env.dispatch('mousemove', { clientX: 275, clientY: 175 });
    assert.equal(env.getRectReads(), 0);

    // Exact right/bottom boundary and empty touch list return [null, null] instead of square 9.
    assert.deepEqual(env.drawer.getCoordinatesFromInputPosition({ clientX: 600, clientY: 125 }), [null, null]);
    assert.deepEqual(env.drawer.getCoordinatesFromInputPosition({ clientX: 225, clientY: 500 }), [null, null]);
    assert.deepEqual(env.drawer.getCoordinatesFromInputPosition({ touches: [] }), [null, null]);
    assert.deepEqual(env.drawer.getCoordinatesFromInputPosition({ clientX: 200, clientY: 100 }), [1, 1]);
    assert.deepEqual(env.drawer.getCoordinatesFromInputPosition({ clientX: 599.9, clientY: 499.9 }), [8, 8]);

    // Register a listener on a8 (top-left on White orientation) and verify enter/leave without bogus off-board FEN lookups.
    const events = [];
    env.drawer.addSquareListener('a8', ev => events.push(ev));

    let fenCalls = [];
    const origCoordToFen = env.drawer.coordinateToFen.bind(env.drawer);
    env.drawer.coordinateToFen = coords => {
        fenCalls.push(coords);
        return origCoordToFen(coords);
    };

    env.dispatch('mousemove', { clientX: 210, clientY: 110 }); // enter a8
    env.dispatch('mousemove', { clientX: 50, clientY: 50 });   // leave board -> [null, null]
    assert.deepEqual(events, ['enter', 'leave']);
    assert.ok(fenCalls.every(([x, y]) => x != null && y != null));
});

test('addSquareListener.remove() only removes its own registration, preserving sibling squares and callbacks', () => {
    const env = createDrawerEnv();
    const sharedLog = [];
    const sharedCb = type => sharedLog.push(type);
    const otherLog = [];

    const h1 = env.drawer.addSquareListener('e4', sharedCb);
    const h2 = env.drawer.addSquareListener('e4', type => otherLog.push(type));
    const h3 = env.drawer.addSquareListener('d4', sharedCb);

    h1.remove();
    assert.equal(env.drawer.customActivityListeners.length, 2);
    assert.ok(env.drawer.customActivityListeners.some(l => l.square === 'e4' && l.cb !== sharedCb));
    assert.ok(env.drawer.customActivityListeners.some(l => l.square === 'd4' && l.cb === sharedCb));

    h2.remove();
    h3.remove();
    assert.equal(env.drawer.customActivityListeners.length, 0);
});

test('scroll-only repositioning updates SVG top/left without rebuilding coordinates or shapes; resize/flip rebuilds', () => {
    const env = createDrawerEnv({ rect: { top: 100, left: 200, width: 400, height: 400 } });
    const arrow = env.drawer.createShape('arrow', ['e2', 'e4']);
    assert.ok(arrow);

    let coordBuilds = 0;
    let shapeUpdates = 0;
    const origCoords = env.drawer.updateCoords.bind(env.drawer);
    const origShapes = env.drawer.updateShapes.bind(env.drawer);
    env.drawer.updateCoords = () => { coordBuilds++; origCoords(); };
    env.drawer.updateShapes = () => { shapeUpdates++; origShapes(); };

    // Scroll changes top/left only -> SVG moves, zero coordinate/shape rebuilds.
    env.setRect({ top: 180, left: 220 });
    env.tickInterval();
    assert.equal(env.drawer.boardContainerElem.style.top, '180px');
    assert.equal(env.drawer.boardContainerElem.style.left, '220px');
    assert.equal(coordBuilds, 0);
    assert.equal(shapeUpdates, 0);

    // Externally removed shapes are still pruned when updateDimensions() runs on an unchanged layout.
    arrow.remove();
    env.drawer.updateDimensions();
    assert.equal(env.drawer.addedShapes.length, 0);

    // Resize changes width/height -> rebuilds coordinates and redraws arrow.
    env.setRect({ width: 560, height: 560 });
    env.tickInterval();
    assert.equal(coordBuilds, 1);
    assert.equal(shapeUpdates, 1);

    // Orientation flip -> rebuilds coordinates and redraws arrow.
    env.drawer.setOrientation('b');
    assert.equal(coordBuilds, 2);
    assert.equal(shapeUpdates, 2);
});

test('terminate() immediately removes document listeners, polling interval, ResizeObserver, and SVG overlay', () => {
    const env = createDrawerEnv();
    env.drawer.createShape('arrow', ['e2', 'e4']);
    env.drawer.addSquareListener('e4', () => {});

    assert.equal(env.intervals.size, 1);
    assert.equal(env.observers.length, 1);
    assert.equal(env.listeners.get('mousemove').size, 1);
    assert.equal(env.listeners.get('mousedown').size, 1);
    assert.equal(env.listeners.get('mouseup').size, 1);
    assert.equal(env.listeners.get('touchstart').size, 1);

    env.drawer.terminate();

    assert.equal(env.drawer.terminated, true);
    assert.equal(env.intervals.size, 0);
    assert.equal(env.observers[0].disconnected, true);
    assert.equal(env.listeners.get('mousemove').size, 0);
    assert.equal(env.listeners.get('mousedown').size, 0);
    assert.equal(env.listeners.get('mouseup').size, 0);
    assert.equal(env.listeners.get('touchstart').size, 0);
    assert.equal(env.drawer.boardContainerElem.removed, true);
    assert.equal(env.drawer.addedShapes.length, 0);
    assert.equal(env.drawer.customActivityListeners.length, 0);
});

test('O(1) square coordinate map matches coordinateToFen across orientations, playerColor alias, and ScreenBoardDrawer delegation', () => {
    const env = createDrawerEnv({ config: { playerColor: 'b' } });
    assert.equal(env.drawer.orientation, 'b');
    assert.equal(env.drawer.squareCoordsByFen.size, 64);
    // On Black orientation, top-left square [1, 1] is h1 and bottom-right [8, 8] is a8.
    assert.deepEqual(env.drawer.getSquareCoordinate('h1').coordinates, [1, 1]);
    assert.deepEqual(env.drawer.getSquareCoordinate('a8').coordinates, [8, 8]);

    // ScreenBoardDrawer delegates handleMouseEvent and coordinateToFen via prototype.call.
    const hits = [];
    const fakeScreenDrawer = {
        isInputDown: false,
        boardDimensions: { width: 8, height: 8 },
        orientation: 'w',
        customActivityListeners: [{ square: 'e4', cb: ev => hits.push(ev) }],
        lastInputPositionStr: null,
        lastInputPosition: null,
        getCoordinatesFromInputPosition: () => [5, 5], // e4 on White 8x8
        coordinateToFen(coords) { return env.DrawerClass.prototype.coordinateToFen.call(this, coords); }
    };
    env.DrawerClass.prototype.handleMouseEvent.call(fakeScreenDrawer, {});
    assert.deepEqual(hits, ['enter']);

    // Direct prototype handleMouseEvent calls still track lastInputPosition even with no listeners (used by ScreenBoardDrawer).
    const listenerlessScreenDrawer = {
        isInputDown: false,
        boardDimensions: { width: 8, height: 8 },
        orientation: 'w',
        customActivityListeners: [],
        lastInputPositionStr: null,
        lastInputPosition: null,
        getCoordinatesFromInputPosition: () => [1, 1],
        coordinateToFen(coords) { return env.DrawerClass.prototype.coordinateToFen.call(this, coords); }
    };
    env.DrawerClass.prototype.handleMouseEvent.call(listenerlessScreenDrawer, {});
    assert.deepEqual(listenerlessScreenDrawer.lastInputPosition, [1, 1]);

    // No console logging or page-realm escape hatches.
    assert.doesNotMatch(source, /\bconsole\.(?:log|debug|info|warn|error)\s*\(/);
    assert.doesNotMatch(source, /\b(?:wrappedJSObject|unsafeWindow)\b/);
});
