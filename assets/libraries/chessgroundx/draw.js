import { unselect, cancelMove, getKeyAtDomPos, getSnappedKeyAtDomPos, whitePov } from './board.js';
import { distanceSq, eventPosition, isRightButton, key2pos, pos2key } from './util.js';
const brushes = ['green', 'red', 'blue', 'yellow'];
const areaDragThreshold = 4;
export function start(state, e, area = false) {
    // support one finger touch only
    if (e.touches && e.touches.length > 1)
        return;
    e.stopPropagation();
    e.preventDefault();
    e.ctrlKey ? unselect(state) : cancelMove(state);
    const pos = eventPosition(e), orig = getKeyAtDomPos(pos, whitePov(state), state.dom.bounds(), state.dimensions);
    if (!orig)
        return;
    state.drawable.current = {
        orig,
        pos,
        brush: eventBrush(e),
        snapToValidMove: !area && state.drawable.defaultSnapToValidMove,
        area,
        areaStart: area ? pos : undefined,
    };
    processDraw(state);
}
export function processDraw(state) {
    requestAnimationFrame(() => {
        const cur = state.drawable.current;
        if (cur) {
            if (updateTarget(state, cur))
                state.dom.redrawNow();
            processDraw(state);
        }
    });
}
function setDrawPosition(cur, pos) {
    if (!pos)
        return;
    cur.pos = pos;
    if (cur.areaStart && distanceSq(cur.areaStart, pos) >= areaDragThreshold ** 2)
        cur.areaStart = undefined;
}
function updateTarget(state, cur) {
    if (cur.areaStart)
        return false;
    const bounds = state.dom.bounds(), asWhite = whitePov(state);
    const square = getKeyAtDomPos(cur.pos, asWhite, bounds, state.dimensions);
    if (!square)
        cur.snapToValidMove = false;
    const target = cur.snapToValidMove
        ? getSnappedKeyAtDomPos(cur.orig, cur.pos, asWhite, bounds, state.dimensions)
        : square;
    if (target === cur.mouseSq)
        return false;
    cur.mouseSq = target;
    cur.dest = target !== cur.orig ? target : undefined;
    return true;
}
export function move(state, e) {
    if (state.drawable.current)
        setDrawPosition(state.drawable.current, eventPosition(e));
}
export function end(state, e) {
    const cur = state.drawable.current;
    if (cur) {
        // A quick click can finish before the first animation frame.
        setDrawPosition(cur, e && eventPosition(e));
        updateTarget(state, cur);
        if (cur.areaStart)
            clear(state);
        else if (cur.mouseSq)
            addShape(state.drawable, cur, e && isRightButton(e));
        cancel(state);
    }
}
export function cancel(state) {
    if (state.drawable.current) {
        state.drawable.current = undefined;
        state.dom.redraw();
    }
}
export function clear(state) {
    if (state.drawable.shapes.length) {
        state.drawable.shapes = [];
        state.dom.redraw();
        onChange(state.drawable);
    }
}
function eventBrush(e) {
    var _a;
    const modA = (e.shiftKey || e.ctrlKey) && isRightButton(e);
    const modB = e.altKey || e.metaKey || ((_a = e.getModifierState) === null || _a === void 0 ? void 0 : _a.call(e, 'AltGraph'));
    return brushes[(modA ? 1 : 0) + (modB ? 2 : 0)];
}
function addShape(drawable, cur, rightButton) {
    if (cur.area) {
        // Store opposite corners consistently so any drag direction toggles the same region.
        const [x1, y1] = key2pos(cur.orig), [x2, y2] = key2pos(cur.dest ?? cur.orig);
        cur = { ...cur, orig: pos2key([Math.min(x1, x2), Math.min(y1, y2)]),
            dest: pos2key([Math.max(x1, x2), Math.max(y1, y2)]) };
    }
    const sameShape = (s) => Boolean(s.area) === Boolean(cur.area) && s.orig === cur.orig && s.dest === cur.dest;
    const similar = drawable.shapes.find(sameShape);
    if (similar)
        drawable.shapes = drawable.shapes.filter(s => !sameShape(s));
    const repeatBrush = !cur.area && rightButton && cur.brush === brushes[0] ? drawable.repeatBrush : undefined;
    if (repeatBrush && similar?.brush === cur.brush) {
        drawable.shapes.push({ ...cur, brush: repeatBrush });
    }
    else if (!similar || (similar.brush !== cur.brush && !(repeatBrush && similar.brush === repeatBrush))) {
        drawable.shapes.push(cur);
    }
    onChange(drawable);
}
function onChange(drawable) {
    if (drawable.onChange)
        drawable.onChange(drawable.shapes);
}
//# sourceMappingURL=draw.js.map