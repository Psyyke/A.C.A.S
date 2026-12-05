import { sendScreenOverlay, clearScreenOverlay } from '../AcasWebSocketClient.js';

const CARRY_MS = 1500;
const SUGGESTION_CATEGORIES = new Set(['move', 'book']);
// Bottom to top. Vision fills under everything else so they never film over arrows.
const LAYER_ORDER = ['metric', 'feedback', 'pena-teaching', 'book', 'move'];
const layerOf = key => {
    const index = LAYER_ORDER.indexOf(JSON.parse(key)[1]);
    return index < 0 ? LAYER_ORDER.length - 2 : index;
};

// Visual commands already contain the site's shapes, including profile and hint filtering.
export class CaptureOverlay {
    constructor(session) {
        this.session = session;
        this.groups = new Map();
        this.nextId = 1;
        this.concealed = typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && Boolean(CONCEAL_ASSISTANCE_ACTIVE);
        this.revisions = new Map();
    }

    render(entries) {
        if(!Array.isArray(entries)) {
            console.warn('[Screenshare] Invalid visual command:', entries);
            return false;
        }
        if(!entries.length) return true;
        const batches = new Map();
        for(const entry of entries) {
            const key = JSON.stringify([entry.profileID, entry.category]);
            if(!batches.has(key)) batches.set(key, []);
            batches.get(key).push(entry);
        }
        const fen = this.session.state?.[5];
        for(const [key, batch] of batches) {
            const first = batch[0];
            if(this.session.state?.[4] === null && SUGGESTION_CATEGORIES.has(first.category)) continue;
            if(batch.some(entry => (entry.positionFen || SUGGESTION_CATEGORIES.has(entry.category)) && entry.positionFen !== fen
                || entry.feedbackFen && entry.feedbackFen !== fen)) continue;
            const revision = first.category === 'pena-teaching' ? first.teachingRevision
                : first.category === 'feedback' ? first.feedbackRevision : null;
            if(Number.isFinite(revision)) {
                if(revision <= (this.revisions.get(key) ?? -Infinity)) continue;
                this.revisions.set(key, revision);
            }
            const available = new Map();
            const shapeKey = entry => JSON.stringify([entry.teachingID, entry.shapeType, entry.shapeSquare, entry.shapeConfig]);
            for(const entry of this.groups.get(key) || []) {
                const signature = shapeKey(entry);
                if(!available.has(signature)) available.set(signature, []);
                available.get(signature).push(entry.id);
            }
            const shapes = batch.filter(entry => entry.shapeType && entry.shapeSquare && entry.shapeConfig)
                .map(entry => ({ ...entry, positionFen: entry.positionFen || fen,
                    id: available.get(shapeKey(entry))?.shift() ?? this.nextId++ }));
            if(shapes.length) this.groups.set(key, shapes);
            else this.groups.delete(key);
        }
        this.schedulePublish();
        return true;
    }

    schedulePublish() {
        if(this.publishPending) return;
        this.publishPending = true;
        queueMicrotask(() => {
            this.publishPending = false;
            this.publish();
        });
    }

    update(geometry) {
        this.geometry = geometry;
        this.publish();
    }

    // Vision layers stay up on the next position until their replacement arrives, so a
    // move does not blink them out. Anything tied to the old position goes right away.
    advance() {
        const carryUntil = Date.now() + CARRY_MS;
        for(const [key, entries] of this.groups) {
            if(JSON.parse(key)[1] !== 'metric') this.groups.delete(key);
            else this.groups.set(key, entries.map(entry => ({ ...entry, carried: true,
                expiresAt: Math.min(entry.expiresAt || Infinity, carryUntil) })));
        }
        this.revisions.clear();
        this.publish();
    }

    reset() {
        this.groups.clear();
        this.revisions.clear();
        clearTimeout(this.expiryTimer);
        clearScreenOverlay(this.session.id);
    }

    publish() {
        clearTimeout(this.expiryTimer);
        const { session, geometry } = this;
        if(session.closed) return;
        if(!geometry || !session.state || this.concealed) {
            clearScreenOverlay(session.id);
            return;
        }
        const fen = session.state[5], now = Date.now();
        let nextExpiry = Infinity;
        for(const [key, entries] of this.groups) {
            const live = entries.filter(entry => !entry.expiresAt || entry.expiresAt > now);
            if(live.length) this.groups.set(key, live);
            else this.groups.delete(key);
            for(const entry of live)
                if(entry.expiresAt) nextExpiry = Math.min(nextExpiry, entry.expiresAt);
        }
        if(Number.isFinite(nextExpiry))
            this.expiryTimer = setTimeout(() => this.publish(), Math.min(2147483647, Math.max(1, nextExpiry - now)));
        // The page drawer prepends shapes, so earlier entries sit on top (emoji over its halo).
        const shapes = [...this.groups].sort(([a], [b]) => layerOf(a) - layerOf(b))
            .flatMap(([, entries]) => [...entries].reverse())
            .filter(entry => (entry.carried || !entry.positionFen || entry.positionFen === fen)
                && !(session.state[4] === null && SUGGESTION_CATEGORIES.has(entry.category))
                && (!entry.feedbackFen || entry.feedbackFen === fen)
                && (!entry.expiresAt || entry.expiresAt > now))
            .map(entry => ({
                id: entry.id, type: entry.shapeType, positions: entry.shapeSquare, config: entry.shapeConfig,
                // There is no DOM pointer here, so the server shows hover-only hints under its cursor.
                display: entry.forceHoverOnly && !entry.from ? 'none' : '', animations: [],
                ...(entry.forceHoverOnly && entry.from ? { hoverSquare: entry.from } : {}),
                // A move gesture only retires the move suggestions. Everything else stays put.
                ...(SUGGESTION_CATEGORIES.has(entry.category) ? {} : { persist: true }),
                ...(entry.pixelArt ? { pixelArt: entry.pixelArt } : {}),
                ...(entry.feedbackDescription ? { ariaLabel: entry.feedbackDescription, title: entry.feedbackDescription } : {})
            }));
        sendScreenOverlay({
            // Moves On Demand needs the board to stay a press target before any shapes exist.
            instanceId: session.id, visible: shapes.length > 0 || Boolean(session.movesOnDemand), geometry, positionId: fen,
            orientation: session.state[3], dimensions: session.dims.split('x').map(Number), shapes
        });
    }
}
