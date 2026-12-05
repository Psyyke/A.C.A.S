import { normalizeOverlay, overlayBounds } from './screenOverlayProtocol.js';

const captureKey = snapshot => JSON.stringify([snapshot.geometry.rect, snapshot.geometry.innerWidth,
    snapshot.geometry.innerHeight, snapshot.dimensions, snapshot.geometry.readerId]);
const offsetBounds = (bounds, offset) => ({
    x: bounds.x + Math.round(offset.x / bounds.scaleFactor),
    y: bounds.y + Math.round(offset.y / bounds.scaleFactor),
    width: bounds.width, height: bounds.height
});

export class ScreenOverlayManager {
    constructor({ createWindow, screen, platform = process.platform, unsupported = null,
        now = Date.now, timeout = 2000, limit = 16, report = () => {}, resolveCapture = null, onChange = () => {},
        dither = false }) {
        Object.assign(this, { createWindow, screen, platform, unsupported, now, timeout, limit, report, resolveCapture, onChange,
            dither: dither === true });
        this.clients = new Map();
        this.captureJobs = new Map();
        this.introSerial = 0;
        this.resultClients = new WeakMap();
    }

    status(client, status) {
        this.report(client, { ...status, message: status.error
            || (status.supported ? 'Screen overlay available.' : 'Screen overlay unavailable.') });
    }

    receive(client, raw, { boardCorners = false, retainMetrics = false, boardIntro = false, boardResult = null,
        panelLayout = null, inputGroup = null } = {}) {
        if(this.unsupported) {
            this.status(client, { supported: false, error: this.unsupported });
            return;
        }
        const hiddenEntry = raw?.visible === false && typeof raw.instanceId === 'string'
            ? this.clients.get(client)?.get(raw.instanceId) : null;
        if(hiddenEntry) {
            if(hiddenEntry.lostAt === undefined) hiddenEntry.lostAt = this.now();
            if(retainMetrics) this.retainMetrics(hiddenEntry);
            else this.hide(hiddenEntry);
            hiddenEntry.updated = this.now();
        }
        let snapshot;
        try { snapshot = normalizeOverlay(raw); }
        catch(error) {
            if(raw?.visible === false) this.captureJobs.get(client)?.delete(raw.instanceId);
            if(error.overlayGeometry && raw?.visible === false && typeof raw.instanceId === 'string'
                && raw.instanceId.length > 0 && raw.instanceId.length <= 128) return;
            if(!hiddenEntry && typeof raw?.instanceId === 'string') this.remove(client, raw.instanceId);
            this.status(client, { supported: true, instanceId: typeof raw?.instanceId === 'string'
                ? raw.instanceId.slice(0, 128) : undefined, error: error.message });
            return;
        }
        if(!snapshot.visible) {
            const jobs = this.captureJobs.get(client), job = jobs?.get(snapshot.instanceId);
            // A movement pause retires the paint, not a check of the same board's
            // coordinates. Otherwise continuous bullet moves cancel every 4fps check.
            if(job && hiddenEntry?.captureBounds && snapshot.geometry?.browser === 'capture'
                && !snapshot.geometry.readerId && hiddenEntry.captureKey === captureKey(snapshot)
                && captureKey(job.latest) === hiddenEntry.captureKey) job.latest = snapshot;
            else jobs?.delete(snapshot.instanceId);
            if(hiddenEntry && snapshot.positionId && hiddenEntry.blockedPosition !== snapshot.positionId)
                delete hiddenEntry.blockedPosition;
            return;
        }
        if(snapshot.geometry.browser === 'capture') {
            if(boardCorners) snapshot.boardCorners = true;
            if(boardIntro) snapshot.boardIntro = true;
            if(boardResult) snapshot.boardResult = boardResult;
            if(panelLayout) snapshot.panelLayout = panelLayout;
            if(inputGroup) snapshot.inputGroup = inputGroup;
            this.receiveCapture(client, snapshot);
            return;
        }
        this.captureJobs.get(client)?.delete(snapshot.instanceId);
        this.place(client, snapshot);
    }

    receiveCapture(client, snapshot) {
        if(!this.resolveCapture) {
            this.status(client, { supported: true, errorCode: 'overlayUpdate',
                error: 'Update the local server to position Screenshare drawings.' });
            return;
        }
        const entry = this.clients.get(client)?.get(snapshot.instanceId);
        if(entry?.blockedPosition && entry.blockedPosition === snapshot.positionId
            && entry.captureKey === captureKey(snapshot) && entry.snapshot.orientation === snapshot.orientation) {
            entry.updated = this.now();
            if(entry.captureBounds && !entry.failed) this.place(client, snapshot, offsetBounds(entry.captureBounds, snapshot.offset));
            return;
        }
        if(entry?.blockedPosition && (entry.captureKey !== captureKey(snapshot) || entry.snapshot.orientation !== snapshot.orientation))
            delete entry.blockedPosition;
        // Draw new analysis immediately at recently verified bounds. Geometry validation
        // continues independently, with at most one outstanding job per board.
        if(entry?.captureBounds && !entry.failed && entry.captureKey === captureKey(snapshot)
            && this.now() - entry.matchedAt < 500)
            this.place(client, snapshot, offsetBounds(entry.captureBounds, snapshot.offset));
        let jobs = this.captureJobs.get(client);
        if(!jobs) this.captureJobs.set(client, jobs = new Map());
        const pending = jobs.get(snapshot.instanceId);
        if(pending) { pending.latest = snapshot; pending.updated = this.now(); return; }
        if(jobs.size >= this.limit) {
            this.status(client, { supported: true, errorCode: 'overlayLimit', error: 'Capture matching limit reached.' });
            return;
        }
        const job = { latest: snapshot, updated: this.now() };
        jobs.set(snapshot.instanceId, job);
        Promise.resolve().then(() => this.resolveCapture(snapshot.geometry, snapshot.dimensions, () => job.latest.geometry, client)).then(bounds => {
            if(jobs.get(snapshot.instanceId) !== job) return;
            const latest = job.latest;
            if(captureKey(latest) !== captureKey(snapshot)) return;
            if(!latest.visible) {
                const entry = this.clients.get(client)?.get(snapshot.instanceId);
                if(entry?.captureBounds && !entry.failed && entry.captureKey === captureKey(latest)) {
                    const stationary = bounds && ['x', 'y', 'width', 'height', 'scaleFactor']
                        .every(k => bounds[k] === entry.captureBounds[k]);
                    entry.matchedAt = stationary ? this.now() : -Infinity;
                }
                return;
            }
            if(!bounds) {
                if(!snapshot.geometry.readerId && latest !== snapshot && latest.geometry.reference.some((value, i) =>
                    value !== snapshot.geometry.reference[i])) return;
                const entry = this.clients.get(client)?.get(snapshot.instanceId);
                if(entry) { this.hide(entry); entry.failed = true; }
                this.status(client, { supported: true, errorCode: 'overlayNoMatch',
                    error: 'Screenshare board is hidden or has no unique screen match.' });
                return;
            }
            this.place(client, latest, offsetBounds(bounds, latest.offset));
            const entry = this.clients.get(client)?.get(snapshot.instanceId);
            if(entry) {
                Object.assign(entry, { captureBounds: bounds, captureKey: captureKey(latest), matchedAt: this.now() });
                this.onChange();
            }
        }).catch(error => {
            if(jobs.get(snapshot.instanceId) !== job || !job.latest.visible) return;
            const entry = this.clients.get(client)?.get(snapshot.instanceId);
            if(entry) { this.hide(entry); entry.failed = true; }
            this.status(client, { supported: true, errorCode: error.screenBoardCode || 'overlayFailed',
                errorDetail: error.message, error: `Cannot match Screenshare board: ${error.message}` });
        }).finally(() => {
            if(jobs.get(snapshot.instanceId) !== job) return;
            jobs.delete(snapshot.instanceId);
            if(job.latest !== snapshot && job.latest.visible) this.receiveCapture(client, job.latest);
            else if(!jobs.size) this.captureJobs.delete(client);
        });
    }

    place(client, snapshot, captureBounds = null) {
        let entries = this.clients.get(client);
        let entry = entries?.get(snapshot.instanceId);
        const blocked = snapshot.geometry.browser === 'capture' && entry?.blockedPosition
            && entry.blockedPosition === snapshot.positionId;
        // After a move gesture the move suggestions go, and persistent layers stay until the next position.
        if(blocked) snapshot = { ...snapshot, shapes: snapshot.shapes.filter(shape => shape.persist) };
        if(blocked && !snapshot.shapes.length && !snapshot.boardCorners && !snapshot.evalBar && !snapshot.rawEngineOutput) {
            this.hide(entry);
            return;
        }
        let bounds;
        try { bounds = captureBounds || overlayBounds(snapshot.geometry, this.screen, this.platform, snapshot.offset); }
        catch(error) {
            if(entry) { this.hide(entry); entry.failed = true; }
            this.status(client, { supported: true, instanceId: snapshot.instanceId, error: `Cannot position overlay: ${error.message}` });
            return;
        }
        if(!bounds) {
            if(entry) { this.hide(entry); entry.failed = true; }
            this.status(client, { supported: true, instanceId: snapshot.instanceId, error: 'Board is outside available displays.' });
            return;
        }
        if(!entry) {
            const count = [...this.clients.values()].reduce((sum, items) => sum + items.size, 0);
            if(count >= this.limit) {
                this.status(client, { supported: true, instanceId: snapshot.instanceId, error: 'Overlay window limit reached.' });
                return;
            }
            if(!entries) this.clients.set(client, entries = new Map());
            try {
                const window = this.createWindow(snapshot);
                entry = { window, client, ready: false, visible: true, shown: false, renderId: 0,
                    snapshot, bounds, updated: this.now() };
                entries.set(snapshot.instanceId, entry);
                window.on('closed', () => {
                    if(entries.get(snapshot.instanceId) === entry) {
                        entries.delete(snapshot.instanceId);
                        if(!entries.size) this.clients.delete(client);
                        this.syncHover();
                        this.onChange();
                    }
                });
                window.on('screen-overlay-load-error', error => {
                    if(entries.get(snapshot.instanceId) !== entry) return;
                    this.status(client, { supported: true, instanceId: snapshot.instanceId,
                        error: `Overlay renderer failed to load: ${error.message}` });
                    this.remove(client, snapshot.instanceId);
                });
                window.webContents.on('did-finish-load', () => {
                    if(entries.get(snapshot.instanceId) !== entry) return;
                    entry.ready = true;
                    entry.resultAnimation = null;
                    entry.renderKey = null;
                    entry.renderId++;
                    this.render(entry);
                });
                window.on('hide', () => {
                    entry.shown = false;
                    entry.renderKey = null;
                    entry.renderId++;
                });
                // The window is shown once and then stays up. Hiding paints an empty frame
                // instead, so a hidden window never holds old arrows that a later show
                // could expose. No hidden-window screenshot is needed, which some Windows
                // compositors refuse with UnknownVizError.
                window.webContents.on('ipc-message', (_event, channel, renderId, error) => {
                    if(channel === 'screenOverlayResultFinished') {
                        if(!window.isDestroyed() && entry.resultAnimation?.id === renderId) {
                            entry.resultAnimation = null;
                            this.render(entry);
                        }
                        return;
                    }
                    if(renderId !== entry.renderId || window.isDestroyed()) return;
                    if(channel === 'screenOverlayRenderFailed') {
                        this.failRender(entry, `Cannot render overlay: ${String(error).slice(0, 1000)}`);
                        return;
                    }
                    if(channel !== 'screenOverlayRendered') return;
                    if(entry.failed && entry.visible) {
                        entry.failed = false;
                        this.status(entry.client, { supported: true, instanceId: entry.snapshot.instanceId });
                    }
                    if(!entry.visible || entry.shown) return;
                    try {
                        window.showInactive();
                        entry.shown = true;
                    } catch(error) {
                        this.failRender(entry, `Cannot show overlay: ${error.message}`);
                    }
                });
                window.webContents.on('render-process-gone', () => {
                    if(entries.get(snapshot.instanceId) !== entry) return;
                    this.status(client, { supported: true, instanceId: snapshot.instanceId, error: 'Overlay renderer stopped.' });
                    this.remove(client, snapshot.instanceId);
                });
                window.on('unresponsive', () => {
                    if(entries.get(snapshot.instanceId) !== entry) return;
                    this.status(client, { supported: true, instanceId: snapshot.instanceId, error: 'Overlay renderer stopped responding.' });
                    this.remove(client, snapshot.instanceId);
                });
                window.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
                    if(entries.get(snapshot.instanceId) !== entry || isMainFrame === false || code === -3) return;
                    this.status(client, { supported: true, instanceId: snapshot.instanceId,
                        error: `Overlay renderer failed to load: ${description}` });
                    this.remove(client, snapshot.instanceId);
                });
                this.status(client, { supported: true, instanceId: snapshot.instanceId });
            } catch(error) {
                if(!entries.size) this.clients.delete(client);
                this.status(client, { supported: true, instanceId: snapshot.instanceId, error: `Cannot create overlay: ${error.message}` });
                return;
            }
        }
        entry.snapshot = snapshot;
        if(snapshot.boardIntro && (!entry.introSeen || entry.lostAt !== undefined && this.now() - entry.lostAt >= 500)) {
            entry.introSeen = true;
            entry.introPending = this.dither;
        }
        delete entry.lostAt;
        if(snapshot.boardResult && snapshot.boardResult.id > (this.resultClients.get(client) || 0)) {
            this.resultClients.set(client, snapshot.boardResult.id);
            if(this.dither) entry.resultPending = { ...snapshot.boardResult, positionId: snapshot.positionId };
        }
        if(entry.resultPending?.positionId !== snapshot.positionId) entry.resultPending = null;
        clearTimeout(entry.retentionTimer);
        entry.retentionTimer = null;
        // Brackets with an unknown turn do not confirm a new position after a drop.
        if(!blocked && (!snapshot.boardCorners || snapshot.positionId)) delete entry.blockedPosition;
        entry.visible = true;
        entry.bounds = bounds;
        entry.updated = this.now();
        this.render(entry);
    }

    render(entry) {
        if(entry.window.isDestroyed()) return;
        try {
            if(!entry.ready) return;
            const bounds = { ...entry.bounds };
            const boardRect = { x: 0, y: 0, width: bounds.width, height: bounds.height };
            const barSide = entry.snapshot.panelLayout ? entry.snapshot.panelLayout.evalBarSide
                : entry.snapshot.evalBar && (entry.snapshot.evalBar.side || 'right');
            const outputSide = entry.snapshot.panelLayout ? entry.snapshot.panelLayout.rawEngineOutputSide
                : entry.snapshot.rawEngineOutput?.side;
            const offsets = entry.snapshot.panelLayout?.offsets ?? {};
            for(const side of new Set([barSide, outputSide].filter(Boolean))) {
                const offset = offsets[side] || 0;
                if(side === 'left' || side === 'right') bounds.width += offset;
                else bounds.height += offset;
                if(side === 'left') { bounds.x -= offset; boardRect.x += offset; }
                if(side === 'top') { bounds.y -= offset; boardRect.y += offset; }
            }
            if(barSide) {
                const side = barSide;
                if(side === 'left' || side === 'right') bounds.width += 29;
                else bounds.height += 29;
                if(side === 'left') { bounds.x -= 29; boardRect.x += 29; }
                if(side === 'top') { bounds.y -= 29; boardRect.y += 29; }
            }
            if(outputSide) {
                const side = outputSide;
                if(side === 'bottom') bounds.height += 165;
                else bounds.width += 325;
                if(side === 'left') { bounds.x -= 325; boardRect.x += 325; }
            }
            // Moving the native window would move the result's already-painted pixels too.
            const nativeBounds = entry.resultAnimation?.bounds || bounds;
            boardRect.x += bounds.x - nativeBounds.x;
            boardRect.y += bounds.y - nativeBounds.y;
            const boundsKey = JSON.stringify(nativeBounds);
            if(entry.visible && entry.boundsKey !== boundsKey) {
                entry.window.setBounds(nativeBounds);
                entry.boundsKey = boundsKey;
            }
            const { orientation, dimensions, shapes } = entry.snapshot;
            const payload = { orientation, dimensions, shapes, boardRect };
            if(entry.visible && !entry.retentionTimer && entry.snapshot.positionId) payload.positionId = entry.snapshot.positionId;
            if(entry.visible && entry.snapshot.evalBar) payload.evalBar = entry.snapshot.evalBar;
            if(entry.visible && entry.snapshot.rawEngineOutput) payload.rawEngineOutput = entry.snapshot.rawEngineOutput;
            if(payload.evalBar && offsets[barSide]) payload.evalBar = { ...payload.evalBar, offset: offsets[barSide] };
            if(payload.rawEngineOutput && offsets[outputSide]) payload.rawEngineOutput = { ...payload.rawEngineOutput, offset: offsets[outputSide] };
            if(entry.visible && entry.snapshot.boardCorners) payload.boardCorners = true;
            if(this.dither) payload.dither = true;
            if(entry.visible && this.dither && entry.introPending && payload.positionId)
                payload.boardIntro = ++this.introSerial;
            if(entry.visible && this.dither && entry.resultPending && !entry.resultAnimation)
                payload.boardResult = entry.resultPending;
            const key = JSON.stringify(payload);
            if(entry.renderKey !== key) {
                entry.renderKey = key;
                if(payload.boardResult) entry.resultAnimation = { id: payload.boardResult.id, bounds: nativeBounds };
                entry.window.webContents.send('screenOverlaySnapshot', payload, ++entry.renderId);
                if(payload.boardIntro) entry.introPending = false;
                entry.resultPending = null;
            }
        } catch(error) {
            this.failRender(entry, `Cannot render overlay: ${error.message}`);
        } finally { this.syncHover(); this.onChange(); }
    }

    syncHover() {
        const entries = [...this.clients.values()].flatMap(items => [...items.values()]);
        // Defender art is only drawn with solid pixels, so it needs no cursor polling otherwise.
        this.hoverTargets = entries.filter(entry => entry.visible && entry.ready && !entry.failed
            && !entry.window.isDestroyed() && entry.snapshot.shapes.some(shape => shape.hoverSquare
                && (this.dither || shape.pixelArt !== 'defender')));
        for(const entry of entries) if(!this.hoverTargets.includes(entry)) entry.pointerSquare = undefined;
        if(!this.hoverTargets.length) {
            clearInterval(this.hoverTimer);
            this.hoverTimer = null;
            this.hoverFailed = false;
            return;
        }
        if(this.hoverFailed) return;
        const poll = () => {
            try {
                const point = this.screen.getCursorScreenPoint();
                for(const entry of this.hoverTargets) {
                    if(entry.window.isDestroyed()) continue;
                    const { x, y, width, height } = entry.bounds;
                    const [columns, rows] = entry.snapshot.dimensions;
                    let square = null;
                    if(point.x >= x && point.x < x + width && point.y >= y && point.y < y + height) {
                        let col = Math.floor((point.x - x) / width * columns);
                        const row = Math.floor((point.y - y) / height * rows);
                        if(entry.snapshot.orientation === 'b') col = columns - 1 - col;
                        square = String.fromCharCode(97 + col)
                            + (entry.snapshot.orientation === 'b' ? row + 1 : rows - row);
                    }
                    if(entry.pointerSquare !== square) {
                        entry.pointerSquare = square;
                        entry.window.webContents.send('screenOverlayPointer', square);
                    }
                }
            } catch(error) {
                clearInterval(this.hoverTimer);
                this.hoverTimer = null;
                this.hoverFailed = true;
                for(const entry of this.hoverTargets)
                    this.status(entry.client, { supported: true, error: `Cannot update hover: ${error.message}` });
            }
        };
        poll();
        if(!this.hoverFailed && !this.hoverTimer) {
            this.hoverTimer = setInterval(poll, 80);
            this.hoverTimer.unref?.();
        }
    }

    failRender(entry, message) {
        entry.resultAnimation = null;
        try { if(!entry.window.isDestroyed()) entry.window.hide(); }
        catch(error) { message += ` Cannot hide overlay: ${error.message}`; }
        entry.shown = false;
        entry.renderKey = null;
        entry.renderId++;
        entry.failed = true;
        this.status(entry.client, { supported: true, instanceId: entry.snapshot.instanceId, error: message });
        this.syncHover();
        this.onChange();
    }

    inputTargets() {
        // Native engine layers share one board. Unrelated overlays must stay ambiguous.
        const groups = [];
        for(const entries of this.clients.values()) {
            const grouped = new Map();
            for(const entry of entries.values()) {
                if(!entry.visible || entry.retentionTimer || entry.failed || !entry.captureBounds
                    || entry.snapshot.geometry.browser !== 'capture' || !entry.snapshot.positionId) continue;
                const key = entry.snapshot.inputGroup && JSON.stringify([entry.snapshot.inputGroup, entry.snapshot.positionId,
                    entry.captureBounds, entry.snapshot.dimensions, entry.snapshot.orientation, entry.snapshot.geometry.readerId]);
                if(key && grouped.has(key)) grouped.get(key).push(entry);
                else {
                    const group = [entry];
                    groups.push(group);
                    if(key) grouped.set(key, group);
                }
            }
        }
        return groups.map(group => {
            const entry = group[0];
            return {
                id: entry, positionId: entry.snapshot.positionId, bounds: entry.captureBounds,
                dimensions: entry.snapshot.dimensions, orientation: entry.snapshot.orientation,
                readerId: entry.snapshot.geometry.readerId, client: entry.client,
                clear: drop => {
                    for(const entry of group) {
                        if(this.clients.get(entry.client)?.get(entry.snapshot.instanceId) !== entry || !entry.visible) continue;
                        entry.blockedPosition = entry.snapshot.positionId;
                        entry.blockedDropId = drop?.dropId;
                        this.place(entry.client, entry.snapshot, entry.bounds);
                    }
                }
            };
        });
    }

    confirmDrop(client, drop) {
        for(const entry of this.clients.get(client)?.values() || []) {
            if(entry.blockedDropId !== drop.dropId || entry.blockedPosition !== drop.positionId
                || entry.snapshot.geometry.readerId !== drop.readerId || entry.snapshot.orientation !== drop.orientation
                || !entry.captureBounds || !Object.keys(drop.bounds).every(k => entry.captureBounds[k] === drop.bounds[k])) continue;
            delete entry.blockedPosition;
            delete entry.blockedDropId;
        }
    }

    retainMetrics(entry) {
        if(entry.retentionTimer) return;
        entry.resultPending = null;
        const shapes = entry.snapshot.shapes.filter(shape => shape.persist);
        if(!shapes.length && !entry.snapshot.evalBar && !entry.snapshot.rawEngineOutput) { this.hide(entry); return; }
        entry.snapshot = { ...entry.snapshot, shapes };
        entry.retentionTimer = setTimeout(() => this.hide(entry), 2000);
        this.render(entry);
    }

    hide(entry) {
        if(entry.lostAt === undefined) entry.lostAt = this.now();
        clearTimeout(entry.retentionTimer);
        entry.retentionTimer = null;
        entry.visible = false;
        entry.resultPending = null;
        entry.snapshot = { ...entry.snapshot, visible: false, shapes: [], evalBar: undefined, rawEngineOutput: undefined };
        this.render(entry);
    }

    remove(client, id) {
        this.captureJobs.get(client)?.delete(id);
        const entries = this.clients.get(client);
        const entry = entries?.get(id);
        if(!entry) return;
        clearTimeout(entry.retentionTimer);
        entries.delete(id);
        if(!entries.size) this.clients.delete(client);
        this.syncHover();
        if(!entry.window.isDestroyed()) entry.window.destroy();
        this.onChange();
    }

    disconnect(client) {
        this.captureJobs.get(client)?.clear();
        this.captureJobs.delete(client);
        const entries = this.clients.get(client);
        if(entries) for(const id of [...entries.keys()]) this.remove(client, id);
    }

    // Solid-pixel drawing applies to open windows right away, keeping their current shapes.
    setDither(enabled) {
        if(this.dither === (enabled === true)) return;
        this.dither = enabled === true;
        for(const entries of this.clients.values()) for(const entry of entries.values()) {
            if(!this.dither) entry.introPending = false;
            this.render(entry);
        }
    }

    // Keeps a long-lived producer's window, even while its board is out of sight.
    touch(client, id) {
        const entry = this.clients.get(client)?.get(id);
        if(entry) entry.updated = this.now();
    }

    sweep() {
        for(const [client, jobs] of this.captureJobs) {
            for(const [id, job] of jobs) if(this.now() - job.updated >= this.timeout) jobs.delete(id);
            if(!jobs.size) this.captureJobs.delete(client);
        }
        for(const [client, entries] of this.clients)
            for(const [id, entry] of entries)
                if(this.now() - entry.updated >= this.timeout) this.remove(client, id);
    }

    close() {
        for(const jobs of this.captureJobs.values()) jobs.clear();
        this.captureJobs.clear();
        for(const client of [...this.clients.keys()]) this.disconnect(client);
    }
}
