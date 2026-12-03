import { TILE } from './classifier.js';
import { highlightedPair } from './vision.js';
import { SiteMemory } from './memory.js';

// Mean absolute RGB difference (0..255) below which a tile counts as still between frames,
// and above which it counts as different from what was last classified. Screen capture
// is lossy, so a few levels of jitter are normal.
const STILL = 2.5;
const CHANGED = 5;
// This gates classification, not publication. A plausible intermediate landing needs longer.
const STABLE_MS = 12;
// Some sites animate something over the board forever (a pulsing check glow, a clock ring).
// Tiles that have kept moving this long are left out and the rest of the board is read.
const RESTLESS_MS = 600;
// A tile can also go stale without ever crossing the thresholds above, like a faint fade read
// halfway. Unsure tiles are read again this often, and a few tiles per update are re-read in
// turn so every square heals by itself within a couple of seconds.
const UNSURE_REFRESH_MS = 250;
const UNSURE = 0.8;
const REFRESH_PER_UPDATE = 4;
// A mouse pointer gliding over the board only covers a small compact patch of a square. Every
// real change is bigger, since a whole piece appears, vanishes or changes color. Footprints are
// in 32px tile pixels whose summed RGB difference is over POINTER_PIXEL, and nothing else in the
// tile may change by more than POINTER_RESIDUAL on average. Below POINTER_MIN_SQUARE screen pixels
// per square, a pointer is as big as the thinnest piece art, so it is left to the usual tracking.
const POINTER_PIXEL = 36;
const POINTER_RESIDUAL = 2;
const POINTER_MIN_SQUARE = 56;
// One patch of at most w by h with at most `count` pixels.
const POINTER = { w: 12, h: 16, count: 60 };
// Between frames, a pointer leaves one patch and arrives in another close by. That is only safe
// to look past between frames, since the shape also fits the odd small piece swapping color.
const POINTER_STEP = { ...POINTER, spanW: 24, spanH: 32 };
// Hiding suggestions while pieces move only has to tell a pointer from a piece on the move, and
// being wrong merely keeps an arrow up for one slide. So this allows pointers about twice the
// usual size, anywhere in the tile, on boards of any size.
const POINTER_GLIDE = { w: 24, h: 30, count: 320, spanW: TILE, spanH: TILE };
// Clean looks restored per update for squares that still show where a pointer once stood.
const HEAL_PER_UPDATE = 4;
// Squares a resting pointer may cover at once share one patch no bigger than a gliding pointer,
// and changed within this long of each other.
const COVER_TOGETHER_MS = 40;
const patchX = new Uint8Array(2 * POINTER_GLIDE.count), patchY = new Uint8Array(2 * POINTER_GLIDE.count);
// Bounds of the patch the latest scan found.
let patchMinX = 0, patchMaxX = 0, patchMinY = 0, patchMaxY = 0;

// Pixels that tell two looks of a tile apart, as long as there are at most `limit` of them and
// nothing else changed beyond jitter. Otherwise -1.
function scanPatch(a, b, width, x0, y0, limit) {
    const maxResidual = POINTER_RESIDUAL * 3 * TILE * TILE;
    let count = 0, residual = 0, minX = TILE, maxX = -1, minY = TILE, maxY = -1;
    for(let y = 0; y < TILE; y++) {
        let i = ((y0 + y) * width + x0) * 4;
        for(let x = 0; x < TILE; x++, i += 4) {
            const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
            if(d <= POINTER_PIXEL) { residual += d; continue; }
            if(count === limit) return -1;
            patchX[count] = x;
            patchY[count++] = y;
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = y;
        }
        if(residual > maxResidual) return -1;
    }
    patchMinX = minX; patchMaxX = maxX; patchMinY = minY; patchMaxY = maxY;
    return count;
}

// How many pixels of a mouse pointer tell two looks of a tile apart, or -1 when they differ by
// more than `pointer` allows. With a span, each look may hold a pointer, and two pointer-sized
// patches always fit boxes in opposite corners of their bounds.
export function pointerPixels(a, b, width, x0, y0, pointer = POINTER) {
    const { w: boxW, h: boxH, count: most, spanW = 0, spanH = 0 } = pointer;
    const count = scanPatch(a, b, width, x0, y0, spanW ? 2 * most : most);
    if(count <= 0) return count;
    const minX = patchMinX, maxX = patchMaxX, minY = patchMinY, maxY = patchMaxY;
    const w = maxX - minX + 1, h = maxY - minY + 1;
    if(w <= boxW && h <= boxH) return count <= most ? count : -1;
    if(w > spanW || h > spanH) return -1;
    return twoPatches(count, minX, maxX, minY, maxY, false, pointer) || twoPatches(count, minX, maxX, minY, maxY, true, pointer) ? count : -1;
}

function twoPatches(count, minX, maxX, minY, maxY, anti, { w, h, count: most }) {
    let first = 0, second = 0;
    for(let k = 0; k < count; k++) {
        const x = patchX[k], y = patchY[k];
        const inFirst = x < minX + w && (anti ? y > maxY - h : y < minY + h);
        const inSecond = x > maxX - w && (anti ? y < minY + h : y > maxY - h);
        if(!inFirst && !inSecond) return false;
        if(!inSecond) first++;
        else if(!inFirst) second++;
    }
    return first <= most && second <= most && count <= 2 * most;
}

function tileDiff(a, b, width, x0, y0) {
    let sum = 0;
    for(let y = 0; y < TILE; y += 2) {
        let i = ((y0 + y) * width + x0) * 4;
        for(let x = 0; x < TILE; x += 2, i += 8)
            sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    return sum / (TILE * TILE * 3 / 4);
}

function copyTile(src, dst, width, x0, y0) {
    for(let y = 0; y < TILE; y++) {
        const start = ((y0 + y) * width + x0) * 4;
        dst.set(src.subarray(start, start + TILE * 4), start);
    }
}

// Watches a board image (cols*TILE by rows*TILE RGBA, one square per tile, as displayed)
// and keeps per-square class probabilities current. Squares are only classified once they
// stop changing, so sliding pieces, fades and drag ghosts never reach the game logic.
export class BoardTracker {
    constructor(classifier, cols, rows, memory = null, { squarePx = 0 } = {}) {
        this.classifier = classifier;
        this.memory = memory;
        this.cols = cols;
        this.rows = rows;
        this.pointerAware = squarePx >= POINTER_MIN_SQUARE;
        this.width = cols * TILE;
        const size = this.width * rows * TILE * 4;
        this.previous = new Uint8ClampedArray(size);
        this.reference = new Uint8ClampedArray(size);
        this.alignmentBoard = null;
        this.probs = new Float32Array(cols * rows * classifier.numClasses);
        this.movedAt = new Float64Array(cols * rows);
        this.movingSince = new Float64Array(cols * rows);
        // When each square last changed in a way no mouse pointer could, so suggestions only hide
        // for pieces on the move.
        this.pieceMovedAt = new Float64Array(cols * rows);
        // Tiles that moved since they were last read. Dark pieces on dark squares can differ from
        // an empty square by less than CHANGED, so a move alone is enough to read the tile again.
        this.touched = new Uint8Array(cols * rows);
        this.readAt = new Float64Array(cols * rows);
        // The board as it looked when the game last accepted a position, and which tiles moved since.
        this.accepted = new Uint8ClampedArray(size);
        this.movedSinceAccept = new Uint8Array(cols * rows);
        // Squares whose accepted look may still hold a pointer that stood on them, and which
        // squares held still in the latest frame.
        this.pointerGhost = new Uint8Array(cols * rows);
        this.frameStill = new Uint8Array(cols * rows);
        // Squares that only a pointer changed since the game accepted the board, worked out once per update.
        this.groups = null;
        this.hasAccepted = false;
        this.acceptedLooks = new Int8Array(cols * rows).fill(-1);
        this.refreshCursor = 0;
        this.lastRefresh = -Infinity;
        this.fresh = true;
        this.lastMoving = 0;
        this.classifyMs = 0;
    }

    reset() { this.fresh = true; }

    lastMoveHighlights() {
        const img = { data: this.reference, width: this.width, height: this.rows * TILE };
        const spatial = highlightedPair(img, null, this.cols, this.rows);
        if(!this.hasMotionFrame) return spatial;
        const temporal = highlightedPair(img, { ...img, data: this.beforeMotion }, this.cols, this.rows);
        if(temporal && spatial && !temporal.every(i => spatial.includes(i))) return null;
        return temporal || spatial;
    }

    diagramColor(d, label, opposite) {
        // Local references for a disputed side, never training labels for the site's lasting memory.
        if(!this.diagramExamples) {
            const labels = new Int16Array(this.cols * this.rows).fill(-1);
            for(let i = 0; i < labels.length; i++) {
                const k = this.argmax(i);
                if(this.probs[i * this.classifier.numClasses + k] > 0.8) labels[i] = k;
            }
            this.diagramExamples = new SiteMemory(this.classifier.numClasses);
            this.diagramExamples.learn(this.reference, this.width, this.cols, this.rows, labels);
        }
        const n = this.classifier.numClasses, p = this.probs.slice(d * n, (d + 1) * n);
        if(!this.diagramExamples.refine(this.reference, this.width, d % this.cols, Math.floor(d / this.cols), p, 0)) return null;
        return p[label] > 0.95 ? label : p[opposite] > 0.95 ? opposite : null;
    }

    distinctCompoundArt(start, flipped) {
        // A spare knight or two copies of one compound are not the canonical setup.
        // Compare foreground shapes on both checkers before learning these as labels.
        const memory = new SiteMemory(this.classifier.numClasses);
        const labels = new Int16Array(start.length);
        for(let i = 0; i < start.length; i++) labels[flipped ? start.length - i - 1 : i] =
            start[i] === '.' ? 0 : this.classifier.classes.indexOf(start[i]);
        memory.learn(this.reference, this.width, this.cols, this.rows, labels);
        return memory.distinctLabels([...'ACac'].map(ch => this.classifier.classes.indexOf(ch)));
    }

    sameMovingGlyph(from, to, ch) {
        return this.hasAccepted && this.memory?.sameGlyph(this.accepted, this.reference, this.width,
            from % this.cols, Math.floor(from / this.cols), to % this.cols, Math.floor(to / this.cols),
            this.classifier.classes.indexOf(ch));
    }

    matchesEmptyChecker(d, current, flipped) {
        if(!this.hasAccepted || this.touched[d]) return false;
        const col = d % this.cols, row = Math.floor(d / this.cols), start = (row * this.width + col) * TILE * 4;
        // A neighbour can bleed into the rim. Match the entire core to a known empty
        // checker in the accepted frame rather than lowering the empty-class threshold.
        return current.some((ch, i) => {
            if(ch !== '.') return false;
            const j = flipped ? current.length - 1 - i : i, c = j % this.cols, r = Math.floor(j / this.cols);
            if((c + r + col + row) & 1) return false;
            const ref = (r * this.width + c) * TILE * 4;
            for(let y = 4; y < TILE - 4; y += 2) for(let x = 4; x < TILE - 4; x += 2) {
                const p = (y * this.width + x) * 4;
                for(let k = p; k < p + 3; k++)
                    if(Math.abs(this.reference[start + k] - this.accepted[ref + k]) > 10) return false;
            }
            return true;
        });
    }

    // Returns { settled, changed }. When settled, `probs` describes a still board.
    update(board, now = performance.now()) {
        const { cols, rows, width, previous, reference } = this;
        const started = performance.now();
        let classified = 0;
        this.groups = null;

        if(this.fresh) {
            this.acceptedLooks.fill(-1);
            this.diagramExamples = null;
            for(let r = 0; r < rows; r++)
                for(let c = 0; c < cols; c++) {
                    this.read(board, c, r, now);
                }
            this.hasMotionFrame = false;
            previous.set(board);
            reference.set(board);
            this.movedAt.fill(now);
            this.movingSince.fill(now);
            this.pieceMovedAt.fill(now);
            this.touched.fill(0);
            this.readAt.fill(now);
            this.hasAccepted = false;
            this.fresh = false;
            this.classifyMs = performance.now() - started;
            // A first look may be mid animation, so it only counts once the tiles hold still.
            return { settled: false, retryAt: now + STABLE_MS, changed: true, classified: cols * rows };
        }

        const { movedAt, movingSince, pieceMovedAt, touched, frameStill } = this;
        const pointerAware = this.pointerAware && this.hasAccepted, pointers = [];
        let moving = 0, recentMoving = 0, continuedMotion = false, unstable = 0, restless = true, quietMs = Infinity, retryAt = 0;
        const dirty = [];
        for(let r = 0; r < rows; r++) {
            for(let c = 0; c < cols; c++) {
                const i = r * cols + c, x0 = c * TILE, y0 = r * TILE;
                const still = tileDiff(board, previous, width, x0, y0) < STILL;
                frameStill[i] = still;
                if(!still) this.acceptedLooks[i] = -1;
                // A pointer gliding over a square leaves it as it was. An unsure read of a square
                // the game has yet to accept is worth another look, since the game relies on it.
                if(!still && pointerAware && (this.pointerOver(board, i) || pointerPixels(board, previous, width, x0, y0, POINTER_STEP) >= 0)) {
                    pointers.push(i);
                    if(this.movedSinceAccept[i] && this.unsure(i)) touched[i] = 1;
                } else if(!still) {
                    if(movedAt[i] === this.lastMotionAt) continuedMotion = true;
                    if(now - movedAt[i] >= 80) movingSince[i] = now;
                    movedAt[i] = now;
                    if(pointerPixels(board, previous, width, x0, y0, POINTER_GLIDE) < 0) pieceMovedAt[i] = now;
                    touched[i] = 1;
                    this.movedSinceAccept[i] = 1;
                    moving++;
                }
                if(this.movedSinceAccept[i] && now - pieceMovedAt[i] < 72) recentMoving++;
                if(now - movedAt[i] < STABLE_MS) {
                    unstable++;
                    retryAt = Math.max(retryAt, movedAt[i] + STABLE_MS);
                    // Only tiles that never calm down count as decoration. A fresh move does not.
                    if(now - movingSince[i] < RESTLESS_MS) restless = false;
                    continue;
                }
                quietMs = Math.min(quietMs, now - movedAt[i]);
                if(touched[i] || tileDiff(board, reference, width, x0, y0) >= CHANGED && !this.pointerOver(board, i)) dirty.push([c, r]);
            }
        }
        if(pointers.length) this.healPointerGhosts(board, pointers, dirty);
        if(moving >= 2) {
            this.hasMotionFrame = moving <= 8;
            if(this.hasMotionFrame) {
                // Swap buffers to retain the frame before the latest local change, without another full copy.
                this.previous = this.beforeMotion || new Uint8ClampedArray(previous.length);
                this.beforeMotion = previous;
            }
        }
        this.previous.set(board);
        this.lastMoving = moving;
        this.recentMoving = recentMoving;
        if(moving >= 2 && this.lastMotionAt !== now) {
            const interval = now - this.lastMotionAt;
            // Sparse successive motion frames are weak evidence of a slow slide.
            // A quiet stream with no second sample provides no velocity evidence.
            if(continuedMotion && interval > 0 && interval <= 120)
                this.motionInterval = Math.max(this.motionInterval || 0, interval);
            this.lastMotionAt = now;
        }

        restless = unstable > 0 && restless;
        if(unstable && !restless) return { settled: false, retryAt, changed: false, classified: 0 };

        for(const [c, r] of dirty) {
            this.read(board, c, r, now);
            classified++;
        }

        // Refreshes only count as a change when the verdict of a square actually flips.
        let flipped = false;
        const total = cols * rows;
        if(now - this.lastRefresh >= 100) {
            this.lastRefresh = now;
            for(let k = 0; k < total; k++) {
                const i = (this.refreshCursor + k) % total;
                const due = k < REFRESH_PER_UPDATE || (this.unsure(i) && now - this.readAt[i] >= UNSURE_REFRESH_MS);
                if(!due || now - movedAt[i] < STABLE_MS || this.readAt[i] === now) continue;
                // Reading an unchanged square through a pointer could only make its read worse.
                if(this.hasAccepted && !this.movedSinceAccept[i] && this.pointerShown(board, this.accepted, i)) continue;
                const before = this.argmax(i);
                this.read(board, i % cols, Math.floor(i / cols), now);
                classified++;
                if(this.argmax(i) !== before) flipped = true;
            }
            this.refreshCursor = (this.refreshCursor + REFRESH_PER_UPDATE) % total;
        }
        if(!this.hasAccepted && classified) classified += this.recheckKings(board, now);
        this.classifyMs = performance.now() - started;
        return { settled: true, changed: dirty.length > 0 || flipped, classified, restless, quietMs };
    }

    recheckKings(board, now) {
        if(typeof this.classifier.recheckAlignment !== 'function') return 0;
        const { classes } = this.classifier;
        let classified = 0;
        for(const piece of ['K', 'k']) {
            const label = classes.indexOf(piece), squares = [];
            for(let i = 0; i < this.cols * this.rows; i++) {
                let best = this.argmax(i);
                if(this.alignmentBoard && best === this.classifier.numClasses - 1
                    && this.probs[i * this.classifier.numClasses + label] > 0.2)
                    best = this.argmax(i, this.classifier.numClasses - 1);
                if(best === label) squares.push(i);
            }
            if(squares.length !== 2) continue;
            const anchors = squares.filter(i => this.probs[i * this.classifier.numClasses + label] >= 0.95);
            if(anchors.length !== 1) continue;
            const anchor = anchors[0], i = squares.find(i => i !== anchor);
            const c = i % this.cols, r = Math.floor(i / this.cols);
            const memory = this.memory || new SiteMemory(this.classifier.numClasses);
            if(memory.sameGlyph(board, board, this.width, anchor % this.cols, Math.floor(anchor / this.cols), c, r, label)) continue;
            // An unfamiliar queen can look like a second king. Keep the clear king
            // and re-read only the different, weaker glyph without accumulating votes.
            this.read(board, c, r, now);
            this.classifier.recheckAlignment(board, this.width, c * TILE, r * TILE,
                this.probs, i * this.classifier.numClasses);
            if(this.alignmentBoard && [label, this.classifier.numClasses - 1].includes(this.argmax(i))) {
                const offset = i * this.classifier.numClasses;
                const prior = this.probs.slice(offset, offset + this.classifier.numClasses);
                const opposite = classes.indexOf(piece === 'K' ? 'k' : 'K');
                this.classifier.classifyTile(this.alignmentBoard, this.width, c, r, this.probs, offset);
                if(this.argmax(i) !== opposite || this.probs[offset + opposite] < 0.6
                    || this.probs[offset + opposite] < this.probs[offset + label] * 2)
                    this.probs.set(prior, offset);
            }
            classified++;
        }
        return classified;
    }

    // Squares that changed since the game accepted the board only the way a resting mouse pointer
    // does, by one small patch, grouped by what one pointer could cover at once. When nothing else
    // explains the board, the game may set one group aside. A real move always changes squares
    // outside any one group, since two pieces never fit in one pointer-sized patch. Groups come
    // oldest first, as a pointer at rest has usually been there longer than a move that just landed.
    pointerGroups() {
        if(this.groups) return this.groups;
        const { cols, width, previous, accepted, movedAt, pieceMovedAt, movedSinceAccept } = this;
        const patches = [];
        if(this.hasAccepted) for(let i = 0; i < movedAt.length; i++) {
            if(!movedSinceAccept[i] || movedAt[i] === pieceMovedAt[i]) continue;
            const x0 = i % cols * TILE, y0 = Math.floor(i / cols) * TILE;
            const count = scanPatch(previous, accepted, width, x0, y0, POINTER_GLIDE.count);
            if(count > 0 && patchMaxX - patchMinX < POINTER_GLIDE.w && patchMaxY - patchMinY < POINTER_GLIDE.h)
                patches.push({ i, count, minX: x0 + patchMinX, maxX: x0 + patchMaxX, minY: y0 + patchMinY, maxY: y0 + patchMaxY });
        }
        // Each group grows around the square that changed last, the way one pointer straddles squares.
        patches.sort((a, b) => movedAt[b.i] - movedAt[a.i]);
        const groups = [];
        for(const anchor of patches) {
            if(anchor.taken) continue;
            anchor.taken = true;
            let { count, minX, maxX, minY, maxY } = anchor;
            const squares = [anchor.i];
            for(const p of patches) {
                if(p.taken || Math.abs(p.i % cols - anchor.i % cols) > 1
                    || Math.abs(Math.floor(p.i / cols) - Math.floor(anchor.i / cols)) > 1
                    || Math.abs(movedAt[anchor.i] - movedAt[p.i]) > COVER_TOGETHER_MS) continue;
                const x1 = Math.min(minX, p.minX), x2 = Math.max(maxX, p.maxX);
                const y1 = Math.min(minY, p.minY), y2 = Math.max(maxY, p.maxY);
                if(x2 - x1 >= POINTER_GLIDE.w || y2 - y1 >= POINTER_GLIDE.h || count + p.count > POINTER_GLIDE.count) continue;
                minX = x1; maxX = x2; minY = y1; maxY = y2;
                count += p.count;
                squares.push(p.i);
                p.taken = true;
            }
            groups.push(squares);
        }
        return this.groups = groups.reverse();
    }

    // The class whose remembered clean look square i shows right now, or -1. A mouse pointer adds
    // its own pixels to a square, so a square under one matches no clean look closely.
    rememberedLook(i) {
        return this.memory ? this.memory.match(this.previous, this.width, i % this.cols, Math.floor(i / this.cols)) : -1;
    }

    read(board, c, r, now) {
        this.diagramExamples = null;
        const i = r * this.cols + c;
        this.acceptedLooks[i] = -1;
        this.classifier.classifyTile(board, this.width, c, r, this.probs, i * this.classifier.numClasses, this.memory);
        const n = this.classifier.numClasses, offset = i * n;
        if(this.alignmentBoard && this.argmax(i) === n - 1) {
            // Keep unknown evidence intact. A different crop must strengthen the
            // same piece, not invent a label or borrow a neighboring square.
            let label = 1;
            for(let k = 2; k < n - 1; k++) if(this.probs[offset + k] > this.probs[offset + label]) label = k;
            const prior = this.probs.slice(offset, offset + n);
            this.classifier.classifyTile(this.alignmentBoard, this.width, c, r, this.probs, offset);
            let rival = 0;
            for(let k = 0; k < n - 1; k++) if(k !== label) rival = Math.max(rival, this.probs[offset + k]);
            if(this.argmax(i, n - 1) !== label || this.probs[offset + label] <= prior[label]
                || this.probs[offset + label] < rival * 2)
                this.probs.set(prior, offset);
        }
        copyTile(board, this.reference, this.width, c * TILE, r * TILE);
        this.touched[i] = 0;
        this.readAt[i] = now;
    }

    // Squares that were read and have not moved since, so their reference tile is what is on screen.
    settledSquares(now) {
        const out = new Uint8Array(this.cols * this.rows);
        for(let i = 0; i < out.length; i++) out[i] = !this.touched[i] && now - this.movedAt[i] >= STABLE_MS
            && !this.pointerShown(this.previous, this.reference, i) ? 1 : 0;
        return out;
    }

    markAccepted() {
        this.acceptedLooks.fill(-1);
        if(this.hasAccepted && this.pointerAware) {
            // A pointer resting on a square that has not changed is no part of how it looks. One
            // resting on a square that did change is, until it is seen moving elsewhere.
            for(let i = 0; i < this.movedSinceAccept.length; i++) {
                const x0 = i % this.cols * TILE, y0 = Math.floor(i / this.cols) * TILE;
                const pixels = this.movedSinceAccept[i] ? -1 : pointerPixels(this.previous, this.accepted, this.width, x0, y0);
                if(pixels > 0) continue;
                copyTile(this.previous, this.accepted, this.width, x0, y0);
                if(pixels < 0) this.pointerGhost[i] = 1;
            }
        } else {
            this.accepted.set(this.previous);
            this.pointerGhost.fill(1);
        }
        this.movedSinceAccept.fill(0);
        this.groups = null;
        this.hasAccepted = true;
        this.hasMotionFrame = false;
        this.lastMotionAt = -Infinity;
        this.motionInterval = 0;
    }

    // A ghost of the pointer in an accepted look turns the live pointer on that square into two
    // patches, which no longer pass for a pointer. While the pointer is seen moving at least a
    // square away, a still square that differs from its accepted look by one pointer-sized patch
    // only showed the ghost, so its clean look is accepted and read again.
    healPointerGhosts(board, pointers, dirty) {
        const { cols, width, accepted, pointerGhost } = this;
        let budget = HEAL_PER_UPDATE;
        for(let i = 0; i < pointerGhost.length && budget; i++) {
            if(!pointerGhost[i] || this.movedSinceAccept[i] || !this.frameStill[i]) continue;
            const c = i % cols, r = Math.floor(i / cols);
            if(pointers.some(p => Math.abs(p % cols - c) < 2 && Math.abs(Math.floor(p / cols) - r) < 2)) continue;
            const pixels = pointerPixels(board, accepted, width, c * TILE, r * TILE);
            if(pixels === 0) pointerGhost[i] = 0;
            if(pixels <= 0) continue;
            copyTile(board, accepted, width, c * TILE, r * TILE);
            if(!this.touched[i]) dirty.push([c, r]);
            this.touched[i] = 1;
            budget--;
        }
    }

    // Keep known pieces through small sampling shifts, but only when their learned
    // artwork still agrees. Empty, changed-color and different glyphs stay unfrozen.
    frozenSquares() {
        if(!this.hasAccepted) return null;
        const out = new Uint8Array(this.cols * this.rows);
        for(let i = 0; i < out.length; i++) {
            const same = this.movedSinceAccept[i]
                ? !this.touched[i] && this.sameAcceptedGlyph(i) : this.looksAccepted(i);
            out[i] = same ? 1 : 0;
        }
        return out;
    }

    matchesAcceptedBoard() {
        if(!this.hasAccepted || this.touched.some(Boolean)) return false;
        for(let i = 0; i < this.cols * this.rows; i++) if(!this.looksAccepted(i)) return false;
        return true;
    }

    restoredTile(d) {
        return this.hasAccepted && !this.touched[d] && this.looksAccepted(d);
    }

    // Whether square i on screen still looks as it did when last accepted, give or take a pointer.
    looksAccepted(i) {
        const x0 = i % this.cols * TILE, y0 = Math.floor(i / this.cols) * TILE;
        return tileDiff(this.previous, this.accepted, this.width, x0, y0) < STILL
            || this.pointerAware && pointerPixels(this.previous, this.accepted, this.width, x0, y0) >= 0;
    }

    sameAcceptedGlyph(i) {
        if(!this.memory) return false;
        if(this.acceptedLooks[i] < 0) {
            const c = i % this.cols, r = Math.floor(i / this.cols);
            const label = this.memory.match(this.accepted, this.width, c, r);
            this.acceptedLooks[i] = label > 0 && this.memory.sameGlyph(this.accepted, this.previous, this.width,
                c, r, c, r, label) ? 1 : 0;
        }
        return this.acceptedLooks[i] === 1;
    }

    // Whether square i of `board` looks as it did last, apart from a pointer. That is as accepted,
    // or as last read while the game has yet to accept its new look.
    pointerOver(board, i) {
        if(!this.pointerAware || !this.hasAccepted) return false;
        return pointerPixels(board, this.movedSinceAccept[i] ? this.reference : this.accepted, this.width,
            i % this.cols * TILE, Math.floor(i / this.cols) * TILE) >= 0;
    }

    // Whether a pointer is all that tells square i of `board` apart from the same square of `look`.
    pointerShown(board, look, i) {
        return this.pointerAware && pointerPixels(board, look, this.width, i % this.cols * TILE, Math.floor(i / this.cols) * TILE) > 0;
    }

    argmax(i, limit = this.classifier.numClasses) {
        const n = this.classifier.numClasses, probs = this.probs;
        let best = 0;
        for(let k = 1; k < limit; k++) if(probs[i * n + k] > probs[i * n + best]) best = k;
        return best;
    }

    unsure(i) {
        const n = this.classifier.numClasses, best = this.argmax(i);
        return best === n - 1 || this.probs[i * n + best] < UNSURE;
    }
}
