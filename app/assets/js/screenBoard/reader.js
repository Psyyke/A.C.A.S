import { locateOnScreen } from './vision.js';
import { BoardTracker } from './tracker.js';
import { ScreenGame, CLASSES, expandPlacement } from './game.js';
import { SiteMemory } from './memory.js';
import { screenVariant } from './wideMoves.js';

const RECHECK_MS = 1500;
const RECOVER_MS = 500;
const OBSERVE_EVERY_MS = 250;
// A position waiting for its second look gets looked at sooner.
const CONFIRM_EVERY_MS = 100;
const SEARCH_RETRY_MS = 150;
const SEARCH_CANDIDATE_MS = 900;
// Keep labels and panels hugging the board out of the primary crop.
const INSET = 0.04;

function insetRect(rect) {
    const dx = Math.min(3, Math.max(1, rect.w / rect.cols * INSET));
    const dy = Math.min(3, Math.max(1, rect.h / rect.rows * INSET));
    return { ...rect, x: rect.x + dx, y: rect.y + dy, w: rect.w - 2 * dx, h: rect.h - 2 * dy };
}

function samplingRect(rect, width, height) {
    // Grid corners use pixel-center coordinates. Crops use pixel edges.
    // Insetting the whole board instead shifts and stretches every outer tile.
    const x = rect.x > 0 ? rect.x + 0.5 : 0, y = rect.y > 0 ? rect.y + 0.5 : 0;
    return { ...rect, x, y, w: Math.min(width, rect.x + rect.w + 0.5) - x,
        h: Math.min(height, rect.y + rect.h + 0.5) - y };
}

function sameRect(a, b, fraction = 0.06) {
    const tol = Math.max(2, Math.min(a.w / a.cols, a.h / a.rows) * fraction);
    return a.cols === b.cols && a.rows === b.rows && Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol
        && Math.abs(a.w - b.w) < tol && Math.abs(a.h - b.h) < tol;
}

// Turns screen frames into game states. Pixel access is injected so the worker can use
// canvases and Node benchmarks can use plain buffers:
//   frame.sample(x, y, w, h, outW, outH) -> { data, width, height } for locating
//   frame.board(rect, cols, rows) -> RGBA of cols*32 x rows*32, one square per tile
export class ScreenReader {
    constructor(classifier, { now = () => performance.now(), emit = () => {}, locateSide = 960, memory = true,
        exclude = () => false, avoid = null, archive = [], thorough = false } = {}) {
        this.classifier = classifier;
        this.now = now;
        this.emit = emit;
        this.locateSide = locateSide;
        this.exclude = exclude;
        // Soft exclusion: another board wins, but this area is still read when it is the only one.
        this.avoid = avoid;
        this.useMemory = memory;
        // Boards seen earlier, so switching back to one restores its game instead of guessing.
        this.archive = archive;
        this.lock = null;
        this.memory = null;
        this.game = null;
        this.tracker = null;
        this.lastBoard = null;
        this.lastFrameAt = -Infinity;
        this.lastObserveAt = -Infinity;
        this.retryAt = Infinity;
        this.lastCheckAt = -Infinity;
        this.locateMs = 0;
        this.thorough = thorough;
        this.searching = thorough;
        this.searchPass = 0;
        this.searchEmpty = 0;
        this.searchSkipped = [];
    }

    rescan() {
        this.game?.stash();
        const locked = Boolean(this.lock);
        this.lock = this.readRect = this.tracker = this.lastBoard = this.memory = this.game = this.gesture = null;
        this.frameWidth = this.frameHeight = undefined;
        this.lastFrameAt = this.lastObserveAt = this.lastCheckAt = -Infinity;
        this.retryAt = Infinity;
        this.needsState = true;
        this.unconfirmedAt = this.learnedRevision = this.releasedAt = this.idleFrameAt = null;
        this.wasHeld = false;
        this.searching = this.thorough;
        this.lockLocateSide = null;
        if(locked) this.emit({ type: 'lost', unconfirmed: true });
    }

    get huntAt() {
        return this.lock ? Infinity : this.lastCheckAt + (this.thorough ? SEARCH_RETRY_MS : RECOVER_MS);
    }

    frame(frame) {
        const now = this.now();
        if(this.thorough && this.needsState && this.unconfirmedAt != null
            && now - this.unconfirmedAt >= SEARCH_CANDIDATE_MS && !this.gesture) this.searching = true;
        const thorough = this.thorough && (this.searching || !this.lock);
        this.lastFrameAt = now;
        const resizedFrame = this.frameWidth !== frame.width || this.frameHeight !== frame.height;
        this.frameWidth = frame.width;
        this.frameHeight = frame.height;
        if(resizedFrame) {
            this.lastCheckAt = -Infinity;
            this.searchSkipped = [];
        }
        if(thorough && this.lock && this.needsState && !this.gesture && now - this.searchCandidateAt >= SEARCH_CANDIDATE_MS) {
            this.searchSkipped.push({ rect: this.lock, side: this.lockLocateSide });
            if(this.searchSkipped.length > 24) this.searchSkipped.shift();
            this.lock = this.tracker = this.lastBoard = this.memory = null;
            this.lastCheckAt = -Infinity;
            this.emit({ type: 'lost', unconfirmed: true });
        }
        if(this.lock && (resizedFrame || this.exclude(this.lock))) {
            this.lock = this.tracker = this.lastBoard = this.memory = null;
            this.lastCheckAt = -Infinity;
            this.emit({ type: 'lost', unconfirmed: true });
        }
        if(!this.lock && now - this.lastCheckAt < (thorough ? SEARCH_RETRY_MS : RECOVER_MS)) return;
        if(!this.lock || now - this.lastCheckAt > RECHECK_MS) {
            this.lastCheckAt = now;
            const started = performance.now();
            const side = this.lock ? this.lockLocateSide || this.locateSide
                : thorough ? Math.max(this.locateSide, [960, 1440, 1920][this.searchPass++ % 3]) : this.locateSide;
            const found = locateOnScreen(frame.sample, frame.width, frame.height, side,
                rect => !screenVariant(rect.cols, rect.rows) || this.exclude(rect)
                    || thorough && this.searchSkipped.some(skipped => skipped.side === side && sameRect(skipped.rect, rect, 0.25)),
                this.avoid);
            this.locateMs = performance.now() - started;
            if(!found) {
                if(thorough && ++this.searchEmpty >= 3) {
                    this.searchSkipped = [];
                    this.searchEmpty = 0;
                }
                if(this.lock) {
                    this.lock = this.tracker = this.lastBoard = this.memory = null;
                    this.emit({ type: 'lost', unconfirmed: true });
                }
                return;
            } else {
                this.searchEmpty = 0;
                if(!this.lock || !sameRect(this.lock, found)) {
                    const resized = !this.game || this.game.cols !== found.cols || this.game.rows !== found.rows;
                    // A different square size draws the pieces differently, so the learned looks go too.
                    const rescaled = !this.lock || Math.abs(found.w / this.lock.w - 1) > 0.04;
                    this.lock = found;
                    this.searching = this.thorough;
                    this.lockLocateSide = side;
                    this.searchCandidateAt = now;
                    this.gesture = null;
                    this.readRect = insetRect(found);
                    if(resized || !this.game) {
                        this.game?.stash();
                        this.game = new ScreenGame({ cols: found.cols, rows: found.rows, now: this.now, archive: this.archive });
                    }
                    if(this.useMemory && (resized || rescaled || !this.memory)) this.memory = new SiteMemory(this.classifier.numClasses);
                    this.tracker = new BoardTracker(this.classifier, found.cols, found.rows, this.memory,
                        { squarePx: Math.min(found.w / found.cols, found.h / found.rows) });
                    this.needsState = true;
                    this.unconfirmedAt = this.learnedRevision = null;
                    this.emit({ type: 'found', rect: found });
                }
            }
        }
        this.lastBoard = frame.board(this.readRect, this.lock.cols, this.lock.rows);
        this.tracker.alignmentBoard = this.tracker.hasAccepted ? null
            : frame.board(samplingRect(this.lock, frame.width, frame.height), this.lock.cols, this.lock.rows);
        this.track(now);
        // A board that changes almost everywhere at once was probably scrolled or resized.
        if(this.tracker.lastMoving > this.lock.cols * this.lock.rows * 0.5) this.lastCheckAt = -Infinity;
    }

    // Screens deliver no frames while nothing moves, so a quiet moment is a settled one.
    idle(quietMs = 20) {
        if(!this.tracker || !this.lastBoard) return;
        const now = this.now();
        if(now - this.lastFrameAt < quietMs && now < this.retryAt) return;
        if(this.idleFrameAt === this.lastFrameAt && now < this.retryAt && now - this.lastIdleAt < CONFIRM_EVERY_MS) return;
        this.track(now);
        this.idleFrameAt = this.lastFrameAt;
        this.lastIdleAt = now;
    }

    track(now) {
        const result = this.tracker.update(this.lastBoard, now);
        const gesture = this.gesture && this.gesture.positionId === this.game.publishedFen && this.gesture;
        if(gesture && gesture.to === null && this.tracker.movedSinceAccept[gesture.from]) {
            this.game.pending = null;
            this.wasHeld = true;
            this.retryAt = Infinity;
            if(!this.needsState) {
                this.needsState = true;
                this.emit({ type: 'lost', unconfirmed: true });
            }
            return;
        }
        if(!result.settled) {
            this.retryAt = result.retryAt;
            // Don't leave the previous engine reply on a board in motion. A
            // lone blinking square need not interrupt a perfectly good arrow.
            if(!this.needsState && this.tracker.lastMoving && this.tracker.recentMoving >= 2) {
                this.needsState = true;
                this.emit({ type: 'lost', unconfirmed: true });
            }
            return;
        }
        const every = this.game.pending ? CONFIRM_EVERY_MS : OBSERVE_EVERY_MS;
        if(!(result.changed || this.wasHeld || now >= this.retryAt || now - this.lastObserveAt >= every)) return;
        if(this.wasHeld) this.releasedAt = now;
        this.wasHeld = false;
        const frozen = this.tracker.frozenSquares();
        const quiet = Math.min(result.quietMs, now - (this.releasedAt ?? -Infinity));
        const outcome = this.game.observe(this.tracker.probs, frozen, quiet,
            this.tracker.motionInterval || 0, gesture, this.tracker);
        this.retryAt = outcome.retryAfter === undefined ? Infinity : now + outcome.retryAfter;
        this.lastObserveAt = now;
        if(outcome.type === 'hold') {
            this.unconfirmedAt ??= now;
            if(!this.needsState && now - this.unconfirmedAt >= CONFIRM_EVERY_MS) {
                this.needsState = true;
                this.emit({ type: 'lost', unconfirmed: true });
            }
            return;
        }
        this.unconfirmedAt = null;
        const accepted = outcome.type !== 'none';
        if(accepted || (outcome.type === 'none' && this.game.position && !this.tracker.hasAccepted)) this.tracker.markAccepted();
        // The known start labels all pieces without trusting the CNN. Otherwise
        // wait for a second still observation before learning new appearances.
        if(this.memory && this.game.position && this.learnedRevision !== this.game.revision
            && (outcome.type === 'new' || outcome.type === 'none' && result.quietMs >= 72
                && frozen?.every(Boolean))) {
            this.learn(now);
            this.learnedRevision = this.game.revision;
        }
        if(accepted || this.needsState && outcome.type === 'none' && !outcome.settling && this.game.position) {
            this.needsState = false;
            this.searching = false;
            this.searchSkipped = [];
            this.emit({ type: 'state', event: accepted ? outcome.type : 'resume',
                state: this.game.state, cols: this.lock.cols, rows: this.lock.rows });
        }
    }

    learn(now) {
        const { cols, rows } = this.lock;
        const squares = expandPlacement(this.game.position.fen.split(' ')[0], cols, rows);
        if(!squares) return;
        const settled = this.tracker.settledSquares(now);
        const labels = new Int16Array(cols * rows);
        for(let d = 0; d < labels.length; d++) {
            const ch = squares[this.game.displayIndex(d)];
            labels[d] = settled[d] ? (ch === '.' ? 0 : CLASSES.indexOf(ch)) : -1;
        }
        this.memory.learn(this.tracker.reference, this.tracker.width, cols, rows, labels);
    }
}
