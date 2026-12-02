function squareAt(target, point) {
    const { x, y, width, height } = target.bounds;
    if(point.x < x || point.y < y || point.x >= x + width || point.y >= y + height) return null;
    return `${Math.floor((point.x - x) * target.dimensions[0] / width)},${Math.floor((point.y - y) * target.dimensions[1] / height)}`;
}

const targetKey = target => JSON.stringify([target.positionId, target.bounds, target.dimensions, target.orientation]);

export class ScreenOverlayInput {
    constructor({ getTargets, loadHook, pointForEvent, reportError, keepListening = () => false, keycodeForCode = () => null,
        sendShortcut = () => {}, shortcutsUnsupported = null, shouldIgnoreShortcuts = () => false }) {
        Object.assign(this, { getTargets, loadHook, pointForEvent, reportError, keepListening,
            keycodeForCode, sendShortcut, shortcutsUnsupported, shouldIgnoreShortcuts });
        this.selection = null;
        this.down = null;
        this.onDown = event => this.handleDown(event);
        this.onUp = event => this.handleUp(event);
        this.shortcutBindings = {};
        this.shortcutKeys = new Map();
        this.heldKeys = new Set();
        this.shortcutTimes = new Map();
        this.onKeyDown = event => this.handleKeyDown(event);
        this.onKeyUp = event => this.heldKeys.delete(event.keycode);
    }

    sync() {
        this.wanted = !this.closed && (this.getTargets().length > 0 || this.shortcutClient
            || (this.hook || this.loading || this.failed) && this.keepListening()
            || this.down?.target.readerId && this.down.target.client.readyState === 1);
        if(!this.wanted) {
            this.selection = this.down = null;
            if(this.hook) {
                const hook = this.hook;
                this.hook = null;
                hook.removeListener('mousedown', this.onDown);
                hook.removeListener('mouseup', this.onUp);
                hook.removeListener('keydown', this.onKeyDown);
                hook.removeListener('keyup', this.onKeyUp);
                this.keyboardListening = false;
                this.heldKeys.clear();
                try { hook.stop(); }
                catch(error) { this.reportError(error); }
            }
            this.failed = false;
            this.reportShortcutStatus();
            return;
        }
        if(this.hook) { this.syncKeyboard(); return; }
        if(this.loading || this.failed) return;
        this.loading = Promise.resolve().then(() => this.loadHook()).then(hook => {
            if(!this.wanted) return;
            hook.on('mousedown', this.onDown);
            hook.on('mouseup', this.onUp);
            try {
                hook.start();
                this.hook = hook;
                this.syncKeyboard();
            } catch(error) {
                hook.removeListener('mousedown', this.onDown);
                hook.removeListener('mouseup', this.onUp);
                throw error;
            }
        }).catch(error => {
            this.failed = true;
            this.reportError(error);
            this.reportShortcutStatus(error.message);
        }).finally(() => { this.loading = null; });
    }

    configureShortcuts(client, bindings, { allowWhileFocused = () => false } = {}) {
        const reject = (error, retryAfter) => this.sendShortcut(client, 'screenShortcutStatus', {
            active: this.shortcutClient === client && Boolean(this.hook),
            actions: this.shortcutClient === client ? Object.keys(this.shortcutBindings) : [],
            error, ...(retryAfter ? { retryAfter } : {})
        });
        if(this.closed || this.shortcutsUnsupported) {
            reject(this.shortcutsUnsupported || 'Native shortcuts are closed.');
            return;
        }
        if(!bindings || typeof bindings !== 'object' || Array.isArray(bindings)
            || Object.keys(bindings).length > 2
            || Object.entries(bindings).some(([action, code]) =>
                !['instanceRestart', 'concealAssistance'].includes(action) || typeof code !== 'string'
                || !/^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Backspace|Escape|Arrow(?:Up|Down|Left|Right))$/.test(code))) {
            reject('Only two chess shortcuts, restart and concealment, may be registered.');
            return;
        }
        if(this.shortcutClient?.readyState > 1) this.disconnectShortcuts(this.shortcutClient);
        if(this.shortcutClient && this.shortcutClient !== client) {
            reject('Native shortcuts are already in use by another GUI.');
            return;
        }
        if(!Object.keys(bindings).length) {
            this.disconnectShortcuts(client);
            this.sendShortcut(client, 'screenShortcutStatus', { active: false, actions: [] });
            return;
        }
        const changed = this.shortcutClient !== client || JSON.stringify(bindings) !== JSON.stringify(this.shortcutBindings);
        const now = performance.now();
        if(changed && now < (this.nextShortcutUpdate || 0)) {
            reject('Native shortcut changes are limited to once per second.', this.nextShortcutUpdate - now);
            return;
        }
        if(changed) {
            this.nextShortcutUpdate = now + 1000;
            this.heldKeys.clear();
        }
        this.shortcutClient = client;
        this.shortcutBindings = { ...bindings };
        this.allowShortcutWhileFocused = allowWhileFocused;
        this.lastShortcutStatus = null;
        if(changed) this.failed = false;
        this.sync();
        this.reportShortcutStatus();
    }

    syncKeyboard() {
        this.shortcutKeys.clear();
        for(const [action, code] of Object.entries(this.shortcutBindings)) {
            const keycode = this.keycodeForCode(code);
            if(!Number.isInteger(keycode)) continue;
            if(!this.shortcutKeys.has(keycode)) this.shortcutKeys.set(keycode, []);
            this.shortcutKeys.get(keycode).push(action);
        }
        const wanted = this.shortcutKeys.size > 0;
        if(wanted !== Boolean(this.keyboardListening)) {
            this.keyboardListening = wanted;
            if(wanted) {
                this.hook.on('keydown', this.onKeyDown);
                this.hook.on('keyup', this.onKeyUp);
            } else {
                this.hook.removeListener('keydown', this.onKeyDown);
                this.hook.removeListener('keyup', this.onKeyUp);
                this.heldKeys.clear();
            }
        }
        this.reportShortcutStatus();
    }

    reportShortcutStatus(error) {
        if(!this.shortcutClient) return;
        const actions = this.hook ? [...this.shortcutKeys.values()].flat() : [];
        const status = { active: actions.length > 0, actions, ...(error ? { error } : {}) };
        const key = JSON.stringify(status);
        if(this.lastShortcutStatus === key) return;
        this.lastShortcutStatus = key;
        this.sendShortcut(this.shortcutClient, 'screenShortcutStatus', status);
    }

    handleKeyDown(event) {
        const actions = this.shortcutKeys.get(event.keycode);
        if(!this.shortcutClient || this.shortcutClient.readyState !== 1 || !actions
            || event.ctrlKey || event.altKey || event.metaKey || this.heldKeys.has(event.keycode)) return;
        this.heldKeys.add(event.keycode);
        const ignore = this.shouldIgnoreShortcuts();
        const now = performance.now();
        for(const action of actions) {
            if(ignore && !this.allowShortcutWhileFocused(action)) continue;
            if(now - (this.shortcutTimes.get(action) ?? -Infinity) < 500) continue;
            this.shortcutTimes.set(action, now);
            this.sendShortcut(this.shortcutClient, 'screenShortcut', { action, date: Date.now() });
        }
    }

    disconnectShortcuts(client) {
        if(this.shortcutClient !== client) return;
        this.shortcutClient = null;
        this.shortcutBindings = {};
        this.allowShortcutWhileFocused = null;
        this.shortcutKeys.clear();
        this.heldKeys.clear();
        this.sync();
    }

    targetAt(point) {
        const targets = this.getTargets().filter(target => squareAt(target, point) !== null);
        return targets.length === 1 ? targets[0] : null;
    }

    handleDown(event) {
        if(event.button !== 1) { this.selection = null; return; }
        this.down = this.drop = null;
        const point = this.pointForEvent(event);
        const target = this.targetAt(point);
        if(!target) { this.selection = null; return; }
        const key = targetKey(target);
        if(this.selection?.id !== target.id || this.selection.key !== key) this.selection = null;
        this.down = { target, id: target.id, key, square: squareAt(target, point), point };
    }

    handleUp(event) {
        if(event.button !== 1) return;
        const down = this.down;
        this.down = null;
        if(!down) return;
        const point = this.pointForEvent(event);
        const target = this.targetAt(point);
        const same = target && target.id === down.id && targetKey(target) === down.key;
        // The motion itself may have hidden the overlay between down and up.
        // Only the owning reader may use that release, after rechecking its bounds and FEN.
        const square = same || !this.getTargets().some(t => squareAt(t, point) !== null) ? squareAt(down.target, point) : null;
        const dragged = square !== null && square !== down.square && Math.hypot(point.x - down.point.x, point.y - down.point.y) >= 4;
        const from = dragged ? down.square : this.selection?.square;
        if(down.target.readerId && from && square && from !== square) {
            const drop = this.drop = { target: down.target, square: from, to: square, at: performance.now() };
            setTimeout(() => { if(this.drop === drop) this.drop = null; }, 250).unref?.();
        }
        if(!same) {
            this.selection = null;
            this.sync();
            return;
        }
        if(dragged || this.selection && this.selection.square !== square) {
            this.selection = null;
            target.clear?.(this.drop && this.readerGesture(target.client));
        } else {
            this.selection = this.selection ? null : { id: target.id, key: down.key, square };
        }
    }

    readerGesture(client) {
        const gesture = this.down || this.drop;
        if(!gesture?.target.readerId || gesture.target.client !== client || client.readyState !== 1
            || gesture === this.drop && performance.now() - gesture.at > 250) return null;
        const { readerId, bounds, dimensions, orientation, positionId } = gesture.target;
        const index = square => {
            const [x, y] = square.split(',').map(Number);
            return y * dimensions[0] + x;
        };
        return { readerId, bounds, orientation, positionId, from: index(gesture.square),
            to: gesture === this.down ? null : index(gesture.to),
            ...(gesture === this.drop ? { dropId: gesture.at, expires: Date.now() + 250 - (performance.now() - gesture.at) } : {}) };
    }

    forgetReader() {
        if(this.down?.target.readerId) this.down = null;
        this.selection = this.drop = null;
    }

    close() {
        this.closed = true;
        this.forgetReader();
        this.sync();
    }
}
