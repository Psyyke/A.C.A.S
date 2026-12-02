import { Chess } from '../../engines/libraries/chessjs/chess.js';
import { WIDE_START, wideInCheck, wideMove } from './wideMoves.js';

export const CLASSES = ['empty', 'P', 'N', 'B', 'R', 'Q', 'K', 'A', 'C', 'p', 'n', 'b', 'r', 'q', 'k', 'a', 'c', 'unknown'];
const NCLS = CLASSES.length;
const UNKNOWN = NCLS - 1;
const CLASS_INDEX = Object.fromEntries(CLASSES.map((name, i) => [name, i]));
CLASS_INDEX['.'] = 0;
export const START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

// A candidate may cost this many nats more than the raw per-square vision guess and still
// win. Legal continuations are so rare that this rescues blurry squares without letting
// noise through.
const ACCEPT_DEFICIT = 9;
const SIDE_SWITCH = 12;
const RECOVERY_DEFICIT = 6;
// No candidate may disagree with a square the vision is this sure about. Unsure squares
// are what the legal move search is there to rescue.
const HARD_CONFIDENCE = 0.8;
const RESYNC_CONFIDENCE = 0.6;
const RESYNC_CONFIRM_MS = 150;
const SUSPICIOUS_CONFIRM_MS = 300;
const HISTORY_LOOKBACK = 8;
// Two different boards scoring within this much of each other are too close to call.
const AMBIGUOUS = Math.log(20);
const SEARCH_MAX_CHANGED = 12;
const REPLY_BUDGET = 160;
const SLIDE_MS = 72;
// Boards that were replaced on screen (another tab, a new diagram) are remembered this long.
const ARCHIVE_GAMES = 6;

const isWhite = ch => ch >= 'A' && ch <= 'Z';
const other = color => color === 'w' ? 'b' : 'w';
// Placement, side to move, castling and en passant. Move orders that meet here only differ in the clocks.
const positionOf = fen => fen.split(' ').slice(0, 4).join(' ');

// Every Chess960 back rank (bishops on opposite colors, king between the rooks).
const BACK_RANKS = (() => {
    const out = [];
    for(let b1 = 0; b1 < 8; b1 += 2) for(let b2 = 1; b2 < 8; b2 += 2) {
        const free = [0, 1, 2, 3, 4, 5, 6, 7].filter(i => i !== b1 && i !== b2);
        for(let q = 0; q < 6; q++) {
            const afterQ = free.filter((_, i) => i !== q);
            for(let n1 = 0; n1 < 5; n1++) for(let n2 = n1 + 1; n2 < 5; n2++) {
                const rank = new Array(8);
                rank[b1] = rank[b2] = 'B';
                rank[free[q]] = 'Q';
                rank[afterQ[n1]] = rank[afterQ[n2]] = 'N';
                const rest = afterQ.filter((_, i) => i !== n1 && i !== n2);
                rank[rest[0]] = 'R'; rank[rest[1]] = 'K'; rank[rest[2]] = 'R';
                out.push(rank.join(''));
            }
        }
    }
    return out;
})();
// How much likelier a fresh start-shaped board is to be regular chess than any single 960 setup.
const STANDARD_PRIOR = Math.log(200);
const OUTER_SQUARES = [...Array(16).keys(), ...Array.from({ length: 16 }, (_, i) => 48 + i)];

const fenIndex = square => (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;

// Squares where a legal move puts a piece whose kind is already known from where it came from.
// A promotion still has to be read, since the new piece could be anything.
function landingSquares(move) {
    const out = move.promotion ? [] : [fenIndex(move.to)];
    const rank = move.color === 'w' ? '1' : '8';
    if(move.flags.includes('k')) out.push(fenIndex('f' + rank));
    if(move.flags.includes('q')) out.push(fenIndex('d' + rank));
    return out;
}

// Extra pieces need enough missing pawns to have promoted. Bishops of the same
// square color also need a promotion, even when there are only two bishops.
function plausibleMaterial(squares) {
    // Two opposing pawns cannot pass on the same file unless at least one of them
    // captured. Each such file needs a different capture, even with promotions.
    let crossed = 0;
    for(let file = 0; file < 8; file++) {
        let white = false;
        for(let i = file; i < 64; i += 8) {
            if(squares[i] === 'P') white = true;
            if(white && squares[i] === 'p') { crossed++; break; }
        }
    }
    if(crossed > 32 - squares.filter(ch => ch !== '.').length) return false;
    for(const white of [true, false]) {
        const count = ch => squares.filter(x => x === (white ? ch : ch.toLowerCase())).length;
        if(count('P') > 8) return false;
        const bishops = [0, 0];
        squares.forEach((ch, i) => { if(ch === (white ? 'B' : 'b')) bishops[((i >> 3) + i) & 1]++; });
        const promotions = Math.max(0, count('R') - 2) + Math.max(0, count('N') - 2)
            + Math.max(0, bishops[0] - 1) + Math.max(0, bishops[1] - 1) + Math.max(0, count('Q') - 1);
        if(promotions > 8 - count('P')) return false;
    }
    return true;
}

export function expandPlacement(placement, cols, rows) {
    const out = [];
    for(const row of placement.split('/')) {
        let digits = '';
        const flush = () => { if(digits) out.push(...'.'.repeat(Number(digits))); digits = ''; };
        for(const ch of row) {
            if(ch >= '0' && ch <= '9') digits += ch;
            else { flush(); out.push(ch); }
        }
        flush();
    }
    return out.length === cols * rows ? out : null;
}

export function compressPlacement(squares, cols, rows) {
    const ranks = [];
    for(let r = 0; r < rows; r++) {
        let text = '', empty = 0;
        for(let c = 0; c < cols; c++) {
            const ch = squares[r * cols + c];
            if(ch === '.') { empty++; continue; }
            if(empty) { text += empty; empty = 0; }
            text += ch;
        }
        ranks.push(text + (empty || ''));
    }
    return ranks.join('/');
}

function squareName(fenIndex, cols, rows) {
    return String.fromCharCode(97 + fenIndex % cols) + (rows - Math.floor(fenIndex / cols));
}

// Tracks one game from settled screen observations. Observations are per-square class
// probabilities in display order (top row first, as seen on screen). The board orientation
// is inferred, so the display order is mapped to FEN order here.
export class ScreenGame {
    constructor({ cols = 8, rows = 8, now = () => Date.now(), archive = [] } = {}) {
        this.cols = cols;
        this.rows = rows;
        this.n = cols * rows;
        this.orthodox = cols === 8 && rows === 8;
        this.now = now;
        this.archive = archive;
        this.flipped = null;
        this.position = null;
        this.history = [];
        this.unknownTurns = new WeakSet();
        this.unconfirmedCastling = '';
        this.revision = 0;
        this.pending = null;
        this.changedAt = now();
        this.logp = new Float32Array(this.n * NCLS);
        this.hard = new Int8Array(this.n).fill(-1);
        // Log-probability that a square holds any white piece, or any black piece.
        this.sideLog = [new Float32Array(this.n), new Float32Array(this.n)];
        this.frozen = null;
    }

    get bottom() { return this.flipped ? 'b' : 'w'; }
    get publishedFen() { return this.position && this.analysisFen(this.position.fen); }

    // Keep possible castles inside the tracker so it can recognize one being
    // played. Seeing a king and rook at home does not entitle an engine to castle.
    analysisFen(fen) {
        if(!this.unconfirmedCastling) return fen;
        const fields = fen.split(' ');
        fields[2] = [...fields[2]].filter(right => !this.unconfirmedCastling.includes(right)).join('') || '-';
        return fields.join(' ');
    }

    get state() {
        if(!this.position) return null;
        const history = this.history.map(entry => entry.slice());
        if(this.unconfirmedCastling) for(const entry of history) entry[0] = this.analysisFen(entry[0]);
        const turn = this.unknownTurns.has(this.history.at(-1)) ? null : this.position.turn;
        return [1, this.revision, this.bottom, this.bottom, turn, this.publishedFen, history];
    }

    displayIndex(fenIndex) {
        return this.flipped ? this.n - 1 - fenIndex : fenIndex;
    }

    // Log-probability that the screen shows this FEN-ordered placement. Squares listed in
    // `landing` only need the right side there, since a legal move already says which piece lands.
    score(squares, soft = false, landing = null) {
        let total = 0;
        for(let f = 0; f < this.n; f++) {
            const d = this.displayIndex(f), k = CLASS_INDEX[squares[f]];
            if(landing && k !== 0 && landing.includes(f) && !this.frozen?.[d]) {
                const white = isWhite(squares[f]), h = this.hard[d];
                if(!soft && h >= 0 && (h === 0 || isWhite(CLASSES[h]) !== white)) return -Infinity;
                // A legal landing supplies the identity, but the matching glyph
                // is better evidence than just the right color on a blurry tile.
                const side = this.sideLog[white ? 0 : 1][d];
                total += Math.log(0.5 * (Math.exp(side) + Math.exp(this.logp[d * NCLS + k])));
                continue;
            }
            if(!soft && this.hard[d] >= 0 && this.hard[d] !== k) return -Infinity;
            total += this.logp[d * NCLS + k];
        }
        return total;
    }

    // `covered` marks display squares a mouse pointer rests on. Unless they are frozen, nothing
    // is known about them, so every piece, or none, fits them equally well.
    readObservation(probs, covered = null, frozen = null) {
        const { n, logp, hard } = this;
        const [whiteLog, blackLog] = this.sideLog;
        this.frozen = null;
        this.covered = null;
        let argmaxScore = 0, minConfidence = 1;
        const display = new Array(n);
        for(let i = 0; i < n; i++) {
            if(covered?.[i] && !frozen?.[i]) {
                (this.covered ??= new Uint8Array(n))[i] = 1;
                logp.fill(0, i * NCLS, (i + 1) * NCLS);
                whiteLog[i] = blackLog[i] = 0;
                hard[i] = -1;
                display[i] = 'unknown';
                continue;
            }
            let best = 0, bestP = -1, white = 0, black = 0;
            for(let k = 0; k < NCLS; k++) {
                let p = probs[i * NCLS + k];
                if(this.orthodox && (k === 7 || k === 8 || k === 15 || k === 16)) p = 0;
                logp[i * NCLS + k] = Math.log(p > 1e-6 ? p : 1e-6);
                if(p > bestP) { bestP = p; best = k; }
                if(k > 0 && k < UNKNOWN) { if(isWhite(CLASSES[k])) white += p; else black += p; }
            }
            whiteLog[i] = Math.log(white > 1e-6 ? white : 1e-6);
            blackLog[i] = Math.log(black > 1e-6 ? black : 1e-6);
            argmaxScore += logp[i * NCLS + best];
            hard[i] = best !== UNKNOWN && bestP >= HARD_CONFIDENCE ? best : -1;
            minConfidence = Math.min(minConfidence, best === UNKNOWN ? 0 : bestP);
            display[i] = best === 0 ? '.' : CLASSES[best];
        }
        return { display, argmaxScore, minConfidence };
    }

    // Each side keeps most of its army, and nearly all its pawns, on its own half all game long.
    guessFlipped(display) {
        let score = 0;
        const mid = (this.rows - 1) / 2;
        display.forEach((ch, i) => {
            if(ch === '.' || ch === 'unknown') return;
            const lower = (Math.floor(i / this.cols) - mid) * (ch.toLowerCase() === 'p' ? 2 : 1);
            score += isWhite(ch) ? lower : -lower;
        });
        // A known side only turns around on clear evidence, so one odd endgame look cannot flip it.
        if(Math.abs(score) < (this.flipped === null ? 2 : SIDE_SWITCH)) return this.flipped ?? false;
        return score < 0;
    }

    toFenOrder(display, flipped = this.flipped) {
        return flipped ? display.slice().reverse() : display.slice();
    }

    // `frozen` marks display squares that have not changed on screen since the last accepted
    // position. Those keep their piece no matter how they read, which stops one misread
    // square from vetoing a real move or inventing an extra one. `covered` is set when looking
    // past one patch a mouse pointer may rest on.
    observe(probs, frozen = null, quietMs = Infinity, motionInterval = 0, gesture = null, motion = null, covered = null) {
        if(this.position && frozen?.every(Boolean)) { this.pending = null; return { type: 'none' }; }
        const obs = this.readObservation(probs, covered, frozen);
        obs.tracker = motion;
        if(!this.position) return quietMs < SLIDE_MS ? { type: 'hold', retryAfter: SLIDE_MS - quietMs } : this.tryResync(obs, null);

        const current = expandPlacement(this.position.fen.split(' ')[0], this.cols, this.rows);
        // A mouse pointer passing over the board leaves the position as it was, so the arrow stays up.
        // A piece can change a square like a pointer for a frame or two of its slide, so an arrow
        // that is already down only comes back once the board has held still for a moment.
        if(!covered && frozen && this.pointerOnly(current, frozen, motion)) {
            this.pending = null;
            return quietMs < SLIDE_MS ? { type: 'none', settling: true, retryAfter: SLIDE_MS - quietMs } : { type: 'none' };
        }
        // A board flip is not a new game. Match the known diagram before guessing from
        // where the armies sit (a particularly poor heuristic in pawn races).
        if(current.some((ch, i) => ch !== current[this.n - 1 - i])
            && current.every((ch, i) => this.hard[this.displayIndex(this.n - 1 - i)] === CLASS_INDEX[ch])) {
            if(this.orthodox && this.history.length === 1 && this.position.fen.split(' ')[0] === START_PLACEMENT)
                return this.startGame(!this.flipped);
            this.flipped = !this.flipped;
            this.revision++;
            this.pending = null;
            return { type: 'resume' };
        }
        if(this.orthodox && frozen) {
            const exact = this.exactMove(obs.display, current, frozen, quietMs, motionInterval, gesture, motion);
            if(exact) return exact;
        }
        const holdMs = this.orthodox ? SLIDE_MS : Math.max(SLIDE_MS, Math.min(144, motionInterval * 1.5));
        if(!this.orthodox && frozen && this.cols === 10) {
            const dirty = [];
            for(let d = 0; d < this.n; d++) if(!frozen[d] && !this.covered?.[d] && !motion?.restoredTile?.(d)) dirty.push(d);
            if(dirty.length === 2) {
                const source = dirty.find(d => current[this.displayIndex(d)] !== '.' && (this.hard[d] === 0
                    || obs.display[d] === '.' && motion?.matchesEmptyChecker?.(d, current, this.flipped)));
                if(source !== undefined) {
                    const dest = dirty.find(d => d !== source), from = this.displayIndex(source), to = this.displayIndex(dest);
                    if(gesture?.positionId === this.publishedFen && gesture.orientation === this.bottom
                        && gesture.from === source && gesture.to !== null && gesture.to !== dest)
                        return { type: 'hold', retryAfter: holdMs };
                    const piece = current[from];
                    const seen = CLASSES[this.hard[dest]];
                    const landing = piece.toLowerCase() === 'p' && seen && /^[QRBNAC]$/i.test(seen) ? seen : piece;
                    if((quietMs >= holdMs || this.wideLandingComplete(current, from, to, landing)) && (seen === landing
                        || this.corroboratedLanding(dest, piece, obs.display[dest]) || this.hard[dest] !== 0 && 'ACac'.includes(piece)
                        && motion?.sameMovingGlyph?.(source, dest, piece))) {
                        const squares = current.slice(); squares[to] = landing;
                        squares[from] = '.';
                        const move = this.variantMove(current, squares);
                        if(move) return this.applyVariantMove(squares, move);
                    }
                }
            } else if(dirty.length === 4 && !gesture) {
                const recovered = this.wideQuietPair(current, dirty.map(d => this.displayIndex(d)), motion, quietMs >= holdMs);
                if(recovered) return recovered;
            }
        }
        // The fallback can explain a blurry slide as a legal move, even when the exact path can't.
        if(quietMs < holdMs) return { type: 'hold', retryAfter: holdMs - quietMs };
        const raw = frozen ? this.freeze(frozen, current, obs) : null;
        const resync = (confirm = false) => {
            // Looking past a pointer only ever confirms what the board shows. It never starts over.
            if(covered) return null;
            const explained = this.throughPointer(probs, current, frozen, quietMs, motionInterval, gesture, motion);
            if(explained) return explained;
            if(raw) {
                this.logp.set(raw.logp);
                this.hard.set(raw.hard);
                this.frozen = null;
                obs.argmaxScore = raw.argmaxScore;
                obs.unchanged = frozen;
            }
            return this.tryResync(obs, current, confirm);
        };
        const changed = obs.display.filter((ch, d) => ch !== 'unknown' && !frozen?.[d]
            && ch !== current[this.displayIndex(d)]).length;
        if(changed > SEARCH_MAX_CHANGED) return resync();
        // No legal move changes just one visible square, including a diagram edit.
        if(this.orthodox && changed === 1 && frozen?.filter(still => !still).length === 1) return resync();

        let best = null, runnerUp = null, historyChecked = true;
        const lines = new Map();
        const offer = (value, key, apply, line = null) => {
            if(value === -Infinity) return;
            if(line) {
                if(!lines.has(key)) lines.set(key, new Map());
                const alternatives = lines.get(key);
                alternatives.set(line.signature, line);
                if(value < obs.argmaxScore - RECOVERY_DEFICIT) return;
            }
            if(!best || value > best.value) {
                if(best && best.key !== key) runnerUp = best;
                best = { value, key, apply, line };
            } else if(key !== best.key && (!runnerUp || value > runnerUp.value)) runnerUp = { value, key };
        };
        const consider = (squares, apply, landing = null, keySuffix = '', line = null) =>
            offer(this.score(squares, false, landing), squares.join('') + keySuffix, apply, line);
        consider(current, () => ({ type: 'none' }));

        // Ties go to the earliest candidate, so playing on beats a new game, which beats a takeback.
        if(this.orthodox) {
            const expand = this.considerMoves(consider);
            if(!best || best.value < obs.argmaxScore - ACCEPT_DEFICIT) {
                const exhaustive = expand();
                if(exhaustive === false) return resync(true);
                historyChecked = exhaustive === true;
            }
            const start = expandPlacement(START_PLACEMENT, 8, 8);
            for(const flipped of [this.flipped, !this.flipped]) {
                const keep = this.flipped;
                this.flipped = flipped;
                const startScore = this.score(start);
                this.flipped = keep;
                offer(startScore, start.join('') + (flipped === keep ? '' : ' flipped'), () => this.startGame(flipped));
            }
        }
        for(let i = this.history.length - 2; i >= Math.max(0, this.history.length - 1 - HISTORY_LOOKBACK); i--) {
            const index = i, squares = expandPlacement(this.history[i][0].split(' ')[0], this.cols, this.rows);
            // A reversible wide-board move gets first refusal below. A takeback
            // must match the old diagram, not just outscore a blurry landing.
            if(this.orthodox) consider(squares, () => this.rewind(index));
            else if(squares.every((ch, f) => this.hard[this.displayIndex(f)] === CLASS_INDEX[ch])) {
                obs.rewind = index;
                break;
            }
        }

        if(best && best.value >= obs.argmaxScore - ACCEPT_DEFICIT) {
            // A commentator can remove a piece or replace a diagram without making
            // a move. Do not keep the old board merely because it still scores well.
            if(changed && best.key === current.join('')) return resync(true);
            // Two different boards explaining the screen about equally well means the vision
            // cannot tell which pieces went where, so neither is claimed.
            if(runnerUp && runnerUp.value > best.value - AMBIGUOUS) return resync(true);
            if(!changed && this.unknownTurns.has(this.history.at(-1)) && motion?.hasMotionFrame) {
                const pair = motion.lastMoveHighlights();
                const fen = pair && this.turnFromHighlight(this.position.fen, current, null, pair);
                if(fen) {
                    this.history.at(-1)[0] = fen;
                    this.unknownTurns.delete(this.history.at(-1));
                    this.position = { fen, turn: fen.split(' ')[1] };
                    this.pending = null;
                    this.revision++;
                    return { type: 'resume' };
                }
            }
            if(best.line) {
                const alternatives = [...lines.get(best.key).values()].filter(line => line.signature !== best.line.signature);
                if(alternatives.some(line => positionOf(line.fen) !== positionOf(best.line.fen))) {
                    if(historyChecked) {
                        const fields = best.line.fen.split(' ');
                        obs.commonPlacement = expandPlacement(fields[0], 8, 8);
                        if(alternatives.every(line => line.fen.split(' ')[1] === fields[1])) obs.commonTurn = fields[1];
                    }
                    return resync(true);
                }
                if(alternatives.length || !historyChecked) {
                    this.pending = null;
                    // Which order was played is unknown, so the halfmove clock takes the lowest guess.
                    const fields = best.line.fen.split(' ');
                    fields[4] = String(Math.min(...[best.line, ...alternatives].map(line => Number(line.fen.split(' ')[4]))));
                    return this.applyGap(fields.join(' '), historyChecked);
                }
            }
            this.pending = null;
            return best.apply();
        }
        return resync();
    }

    // Whether the screen still shows the known position, apart from one patch a mouse pointer could
    // cover. While a piece is on the move this stays out of it, or an old arrow could return mid slide.
    pointerOnly(current, frozen, motion) {
        if(!motion?.pointerGroups || motion.recentMoving || this.unknownTurns.has(this.history.at(-1))) return false;
        const odd = [];
        for(let d = 0; d < this.n; d++)
            if(!frozen[d] && this.hard[d] !== CLASS_INDEX[current[this.displayIndex(d)]] && !motion.looksAccepted(d)) odd.push(d);
        return !odd.length || this.pointerPatches(current, motion).some(group => odd.every(d => group.includes(d)));
    }

    // The patches a resting mouse pointer could cover, without the squares that really changed. A
    // pointer never empties a square, and it never looks just like a clean piece the site has drawn.
    // Squares set aside are never frozen, so their reads here are what the screen shows.
    pointerPatches(current, motion) {
        const patches = [];
        for(const group of motion?.pointerGroups?.() ?? []) {
            const patch = group.filter(d => {
                const piece = current[this.displayIndex(d)];
                if(piece !== '.' && this.hard[d] === 0) return false;
                const look = motion.rememberedLook?.(d) ?? -1;
                return look < 0 || look === CLASS_INDEX[piece];
            });
            if(patch.length) patches.push(patch);
        }
        return patches;
    }

    // A reading that nothing explains may still be the known position, or a move, with a mouse pointer
    // resting on one square. Each patch a pointer could cover is set aside in turn, oldest first, and
    // the first clear explanation wins. Otherwise the reading is left as it was for a resync.
    throughPointer(probs, current, frozen, quietMs, motionInterval, gesture, motion) {
        const groups = this.pointerPatches(current, motion);
        for(const group of groups) {
            const covered = new Uint8Array(this.n);
            for(const d of group) covered[d] = 1;
            const outcome = this.observe(probs, frozen, quietMs, motionInterval, gesture, motion, covered);
            if(outcome) return outcome;
        }
        if(groups.length) this.readObservation(probs);
        return null;
    }

    exactMove(display, current, frozen, quietMs, motionInterval, gesture, motion) {
        let from = -1, to = -1;
        for(let i = 0; i < 64; i++) {
            const d = this.displayIndex(i);
            if(frozen[d] || this.covered?.[d]) continue;
            if(this.hard[d] < 0 && (display[d] === current[i] || display[d] === '.' || display[d] === 'unknown')) return null;
            if(display[d] === current[i]) continue;
            if(display[d] === '.' && from === -1) from = i;
            else if(display[d] !== '.' && to === -1) to = i;
            else return null;
        }
        if(from < 0 || to < 0) return null;
        const target = display[this.displayIndex(to)];
        if(this.hard[this.displayIndex(to)] < 0 && !this.corroboratedLanding(this.displayIndex(to), current[from], target)) return null;
        let base = this.position.fen;
        const chess = new Chess(base);
        if(isWhite(current[from]) !== (chess.turn() === 'w')) {
            if(!this.unknownTurns.has(this.history.at(-1))) return null;
            const parts = base.split(' ');
            parts[1] = other(parts[1]);
            parts[3] = '-';
            base = parts.join(' ');
            if(!chess.load(base) || this.kingCapturable(chess)) return null;
        }
        const move = chess.move({ from: squareName(from, 8, 8), to: squareName(to, 8, 8), promotion: target.toLowerCase() });
        if(!move || (move.promotion || move.piece) !== target.toLowerCase() || isWhite(target) !== (move.color === 'w')
            || /[ekq]/.test(move.flags)) return null;
        const fen = chess.fen();
        const ownsGesture = gesture && gesture.positionId === this.analysisFen(base)
            && gesture.orientation === this.bottom && gesture.from === this.displayIndex(from);
        if(ownsGesture
            && gesture.to !== null && gesture.to !== this.displayIndex(to)) return { type: 'hold', retryAfter: SLIDE_MS };
        const drop = ownsGesture && gesture.confirmedFrames && gesture.to === this.displayIndex(to);
        const holdMs = drop ? 32 : Math.max(SLIDE_MS, Math.min(144, motionInterval * 1.5));
        // A premove can already be animating while the first move looks complete.
        // Give changing enemy tiles one more frame before publishing just our ply.
        const replyWindow = Math.min(SLIDE_MS, Math.max(40, motionInterval * 1.5));
        if(motion && motionInterval && quietMs < replyWindow && current.some((ch, i) => i !== to && ch !== '.'
            && isWhite(ch) !== (move.color === 'w') && motion.movedAt[this.displayIndex(i)] === motion.lastMotionAt))
            return { type: 'hold', retryAfter: replyWindow - quietMs };
        if(quietMs < holdMs && !move.captured && move.piece !== 'n' && !move.promotion && move.flags !== 'b') {
            chess.undo();
            const dx = to % 8 - from % 8, dy = (to >> 3) - (from >> 3);
            const canContinue = chess.moves({ square: move.from, verbose: true }).some(candidate => {
                const end = fenIndex(candidate.to), x = end % 8 - from % 8, y = (end >> 3) - (from >> 3);
                return dx * y === dy * x && dx * x + dy * y > dx * dx + dy * dy;
            });
            if(canContinue) return { type: 'hold', retryAfter: holdMs - quietMs };
        }
        this.pending = null;
        this.history[this.history.length - 1][0] = base;
        this.unknownTurns.delete(this.history.at(-1));
        this.push(fen, move.from, move.to, move.promotion || null, move.color);
        return { type: 'move', moves: [move.from + move.to + (move.promotion || '')] };
    }

    freeze(frozen, current, obs) {
        const { logp, hard } = this;
        const raw = { logp: logp.slice(), hard: hard.slice(), argmaxScore: obs.argmaxScore };
        this.frozen = frozen;
        for(let d = 0; d < this.n; d++) {
            if(!frozen[d]) continue;
            const k = CLASS_INDEX[current[this.displayIndex(d)]], o = d * NCLS;
            let best = -Infinity;
            for(let j = 0; j < NCLS; j++) best = Math.max(best, logp[o + j]);
            obs.argmaxScore -= best;
            for(let j = 0; j < NCLS; j++) logp[o + j] = j === k ? 0 : Math.log(1e-6);
            hard[d] = k;
        }
        return raw;
    }

    considerMoves(consider) {
        const chess = new Chess();
        const fens = [this.position.fen];
        // The turn can be wrong after a resync, so the other side gets a chance as well. A start
        // position is always white to move.
        const parts = this.position.fen.split(' ');
        parts[1] = other(parts[1]);
        parts[3] = '-';
        const swapped = parts.join(' ');
        if(this.unknownTurns.has(this.history.at(-1)) && chess.load(swapped) && !this.kingCapturable(chess)) fens.push(swapped);

        const firstPlies = [];
        for(const fen of fens) {
            if(!chess.load(fen)) continue;
            for(const move of chess.moves({ verbose: true })) {
                chess.move(move);
                const next = chess.fen();
                const squares = expandPlacement(next.split(' ')[0], 8, 8);
                const landing = landingSquares(move);
                firstPlies.push({ base: fen, move, fen: next, squares, landing });
                consider(squares, () => this.applyMoves(fen, [move]), landing,
                    fen === this.position.fen ? '' : ' swapped turn');
                chess.undo();
            }
        }
        // Two plies cover a premove landing right after the opponent's move, or a frame that
        // was never settled. They are only searched when one ply explains nothing.
        return () => {
            for(const first of firstPlies) {
                // One remaining move can change at most four squares (castling). A hard
                // occupancy or color disagreement elsewhere cannot be fixed by that move.
                let mismatches = 0;
                for(let f = 0; f < 64; f++) {
                    const h = this.hard[this.displayIndex(f)], piece = first.squares[f];
                    if(h < 0) continue;
                    if((h === 0) !== (piece === '.') ||
                        (h !== 0 && piece !== '.' && isWhite(CLASSES[h]) !== isWhite(piece))) mismatches++;
                }
                if(mismatches > 4) continue;
                chess.load(first.fen);
                for(const move of chess.moves({ verbose: true })) {
                    if(this.hard[this.displayIndex(fenIndex(move.from))] > 0) continue;
                    const h = this.hard[this.displayIndex(fenIndex(move.to))];
                    if(h === 0 || h > 0 && isWhite(CLASSES[h]) !== (move.color === 'w')) continue;
                    chess.move(move);
                    const fen = chess.fen(), moves = [first.move, move];
                    consider(expandPlacement(fen.split(' ')[0], 8, 8),
                        () => this.applyMoves(first.base, [first.move, move]), [...first.landing, ...landingSquares(move)],
                        first.base === this.position.fen ? '' : ' swapped turn', this.recoveryLine(first.base, fen, moves));
                    chess.undo();
                }
            }
            // Occupancy can be clear even when a pawn looks like a bishop.
            // Keep the glyph open in that case, rather than pruning the true move.
            // A square set aside for a pointer is taken to hold what it held. Lines that
            // pass through it can't be told apart there, so they are left to a resync.
            const held = this.covered && expandPlacement(this.position.fen.split(' ')[0], 8, 8);
            const target = this.toFenOrder(Array.from(this.hard, (k, d) => k >= 0 ? (k ? CLASSES[k] : '.')
                : this.covered?.[d] ? held[this.displayIndex(d)]
                : this.logp[d * NCLS] > Math.log(0.9) ? '.'
                : this.logp[d * NCLS] < Math.log(0.1) && this.logp[d * NCLS + UNKNOWN] < Math.log(0.5) ? '?' : null));
            if(target.includes(null) || target.filter(ch => ch === '?').length > 8) return null;
            return this.searchThree(firstPlies, target, consider);
        };
    }

    // Two intermediate boards can disappear between frames, including a transit
    // square that's empty in both pictures. Try every legal first move. The
    // reply must vacate its origin: the last mover cannot put an enemy back there.
    searchThree(firstPlies, target, consider) {
        const chess = new Chess();
        let budget = REPLY_BUDGET;
        for(const first of firstPlies) {
            const white = first.move.color === 'w', sources = [];
            let ours = 0, theirs = 0;
            for(let i = 0; i < 64; i++) {
                const prev = first.squares[i], end = target[i];
                if(prev === end) continue;
                if(end !== '.' && end !== '?') {
                    if(isWhite(end) === white) ours++;
                    else theirs++;
                }
                if(prev !== '.' && isWhite(prev) !== white && (end === '.' || end === '?' || isWhite(end) === white)) sources.push(i);
            }
            // Each remaining mover places at most two pieces (king and rook).
            if(ours > 2 || theirs > 2 || !sources.length) continue;
            chess.load(first.fen);
            for(const i of sources) for(const reply of chess.moves({ square: squareName(i, 8, 8), verbose: true })) {
                const castling = /[kq]/.test(reply.flags);
                if(theirs && !castling) {
                    const dest = fenIndex(reply.to), ch = target[dest];
                    if(theirs > 1 || ch === '.' || isWhite(ch) === white || ch === first.squares[dest]
                        || ch.toLowerCase() !== (reply.promotion || reply.piece)) continue;
                }
                if(--budget < 0) return false;
                chess.move(reply);
                const squares = expandPlacement(chess.fen().split(' ')[0], 8, 8);
                const from = [], to = [];
                for(let j = 0; j < 64; j++) {
                    if(squares[j] === target[j]) continue;
                    if(squares[j] !== '.' && isWhite(squares[j]) === white && target[j] === '.') from.push(j);
                    if(target[j] !== '.' && (target[j] === '?' || isWhite(target[j]) === white)
                        && (squares[j] === '.' || isWhite(squares[j]) !== white)) to.push(j);
                }
                // Two friendly departures/arrivals can only be castling.
                const a = from.length === 1 ? from[0] : from.length === 2 ? from.find(j => squares[j].toLowerCase() === 'k') : undefined;
                if(a !== undefined && to.length) {
                    for(const last of chess.moves({ square: squareName(a, 8, 8), verbose: true })) {
                        if(!to.includes(fenIndex(last.to))) continue;
                        chess.move(last);
                        const fen = chess.fen();
                        const end = expandPlacement(fen.split(' ')[0], 8, 8);
                        if(end.every((ch, j) => target[j] === '?' ? ch !== '.' : ch === target[j])) {
                            const line = [first.move, reply, last];
                            consider(end, () => this.applyMoves(first.base, line), line.flatMap(landingSquares),
                                first.base === this.position.fen ? '' : ' swapped turn', this.recoveryLine(first.base, fen, line));
                        }
                        chess.undo();
                    }
                }
                chess.undo();
            }
        }
        return true;
    }

    kingCapturable(chess) {
        // In chess.js the side to move cannot capture a king, but a position where the
        // side not to move is in check is impossible.
        const fen = chess.fen().split(' ');
        fen[1] = other(fen[1]);
        fen[3] = '-';
        const probe = new Chess();
        return probe.load(fen.join(' ')) && probe.in_check();
    }

    push(fen, from = null, to = null, promotion = null, mover = null, timingKnown = true) {
        const now = this.now();
        const opponentMoveTime = timingKnown && mover && mover !== this.bottom ? Math.max(1, now - this.changedAt) : null;
        this.changedAt = now;
        this.history.push([fen, from, to, promotion, opponentMoveTime]);
        this.position = { fen, turn: fen.split(' ')[1] };
        this.revision++;
    }

    applyMoves(fromFen, moves, timingKnown = moves.length === 1) {
        const chess = new Chess(fromFen);
        this.unknownTurns.delete(this.history.at(-1));
        if(fromFen !== this.position.fen) {
            // The turn guess was wrong, so the base position is replaced quietly.
            this.history[this.history.length - 1][0] = fromFen;
            this.position.fen = fromFen;
        }
        for(const move of moves) {
            const made = chess.move(move);
            if(this.unconfirmedCastling && (made.flags === 'k' || made.flags === 'q')) {
                const right = made.color === 'w' ? made.flags.toUpperCase() : made.flags;
                this.unconfirmedCastling = this.unconfirmedCastling.replace(right, '');
            }
            this.push(chess.fen(), made.from, made.to, made.promotion || null, made.color, timingKnown);
        }
        return { type: 'move', moves: moves.map(m => m.from + m.to + (m.promotion || '')) };
    }

    recoveryLine(base, fen, moves) {
        return { base, fen, signature: base + ' ' + moves.map(m => m.from + m.to + (m.promotion || '')).join(' ') };
    }

    applyGap(fen, turnKnown = true) {
        this.push(fen);
        if(!turnKnown) this.unknownTurns.add(this.history.at(-1));
        this.history[this.history.length - 1].push(null, true);
        return { type: 'move', moves: [], historyIncomplete: true };
    }

    rewind(index) {
        this.history.length = index + 1;
        this.position = { fen: this.history[index][0], turn: this.history[index][0].split(' ')[1] };
        this.changedAt = this.now();
        this.revision++;
        return { type: 'rewind' };
    }

    startGame(flipped) {
        const isNewGame = !this.position || this.position.fen.split(' ')[0] !== START_PLACEMENT || this.history.length > 1;
        if(!isNewGame && flipped === this.flipped) return { type: 'none' };
        this.stash();
        this.flipped = flipped;
        this.history = [];
        this.unconfirmedCastling = '';
        this.push(`${START_PLACEMENT} w KQkq - 0 1`);
        return { type: 'new' };
    }

    // A replaced board is kept for a while, so coming back to it (another tab, a paused
    // video) restores its side to move, castling rights and record instead of guessing.
    stash() {
        const last = this.history.at(-1);
        if(!last) return;
        const placement = last[0].split(' ')[0];
        if(this.history.length === 1 && (this.unknownTurns.has(last) || placement === START_PLACEMENT)) return;
        const archive = this.archive;
        for(let i = archive.length - 1; i >= 0; i--)
            if(archive[i].cols === this.cols && archive[i].rows === this.rows
                && archive[i].history.at(-1)[0].split(' ')[0] === placement) archive.splice(i, 1);
        archive.push({ cols: this.cols, rows: this.rows, history: this.history.map(entry => entry.slice()),
            unknown: this.history.flatMap((entry, i) => this.unknownTurns.has(entry) ? [i] : []),
            unconfirmedCastling: this.unconfirmedCastling });
        if(archive.length > ARCHIVE_GAMES) archive.shift();
    }

    // An exact placement from a remembered game, or one reached from its last position by
    // one or two legal plies. A turn proven on screen must agree with the remembered one.
    recall(squares, flipped, turn = null) {
        const placement = compressPlacement(squares, this.cols, this.rows);
        const games = this.archive.filter(game => game.cols === this.cols && game.rows === this.rows).reverse();
        for(const game of games) {
            const index = game.history.findLastIndex((entry, i) => entry[0].split(' ')[0] === placement
                && (!turn || !game.unknown.includes(i) && entry[0].split(' ')[1] === turn));
            if(index < 0) continue;
            this.restore(game, index + 1, flipped);
            return { type: 'resync' };
        }
        if(!this.orthodox) return null;
        for(const game of games) {
            const last = game.history.length - 1;
            const lines = this.bridge(game.history[last][0], squares, placement, game.unknown.includes(last))
                .filter(line => !turn || line.fen.split(' ')[1] === turn);
            if(!lines.length) continue;
            this.restore(game, game.history.length, flipped);
            if(lines.length === 1) this.applyMoves(lines[0].base, lines[0].moves, false);
            else {
                // Different move orders to the same board leave only what they agree on.
                const fields = lines[0].fen.split(' ');
                const sameTurn = lines.every(line => line.fen.split(' ')[1] === fields[1]);
                fields[2] = [...fields[2]].filter(right => lines.every(line => line.fen.split(' ')[2].includes(right))).join('') || '-';
                if(lines.some(line => line.fen.split(' ')[3] !== fields[3])) fields[3] = '-';
                this.applyGap(fields.join(' '), sameTurn);
            }
            return { type: 'resync' };
        }
        return null;
    }

    bridge(fen, squares, placement, unknown) {
        const chess = new Chess(), lines = [], bases = [fen];
        const differing = board => board.flatMap((ch, i) => ch !== squares[i] ? [i] : []);
        const movesFrom = indices => indices.flatMap(i => chess.moves({ square: squareName(i, 8, 8), verbose: true }));
        // Two plies change at most eight squares (two castles). Each mover leaves a square
        // that ends up different, so only pieces on those squares are tried.
        const start = differing(expandPlacement(fen.split(' ')[0], 8, 8));
        if(!start.length || start.length > 8) return lines;
        if(unknown) {
            const parts = fen.split(' ');
            parts[1] = other(parts[1]);
            parts[3] = '-';
            const swapped = parts.join(' ');
            if(chess.load(swapped) && !this.kingCapturable(chess)) bases.push(swapped);
        }
        for(const base of bases) {
            if(!chess.load(base)) continue;
            for(const first of movesFrom(start)) {
                chess.move(first);
                const next = chess.fen();
                const left = differing(expandPlacement(next.split(' ')[0], 8, 8));
                if(!left.length) lines.push({ base, moves: [first], fen: next });
                else if(left.length <= 4) for(const reply of movesFrom(left)) {
                    chess.move(reply);
                    const end = chess.fen();
                    if(end.split(' ')[0] === placement) lines.push({ base, moves: [first, reply], fen: end });
                    chess.undo();
                }
                chess.undo();
            }
        }
        return lines;
    }

    restore(game, length, flipped) {
        // A longer remembered record stays available for a later seek forward.
        if(length === game.history.length) this.archive.splice(this.archive.indexOf(game), 1);
        this.history = game.history.slice(0, length).map(entry => entry.slice());
        for(const i of game.unknown) if(i < length) this.unknownTurns.add(this.history[i]);
        this.unconfirmedCastling = game.unconfirmedCastling;
        this.flipped = flipped;
        const fen = this.history.at(-1)[0];
        this.position = { fen, turn: fen.split(' ')[1] };
        this.changedAt = this.now();
        this.pending = null;
        this.revision++;
    }

    tryResync(obs, current, confirm = false) {
        if(!this.orthodox && this.cols === 10 && WIDE_START[this.rows] && !current) {
            const start = expandPlacement(WIDE_START[this.rows], this.cols, this.rows);
            const flipped = this.guessFlipped(obs.display);
            // Only fill disputed compounds when the entire ordinary army is in place.
            // Both armies must favor this layout over swapping archbishop and chancellor.
            const odds = [0, 0];
            let missing = false;
            const matches = start.every((ch, i) => {
                const d = flipped ? this.n - 1 - i : i, o = d * NCLS;
                if(!'ACac'.includes(ch)) return obs.display[d] === ch && this.logp[o + CLASS_INDEX[ch]] > Math.log(0.55);
                missing ||= obs.display[d] !== ch;
                const alternative = { A: 'C', C: 'A', a: 'c', c: 'a' }[ch];
                const side = isWhite(ch) ? 0 : 1;
                odds[side] += this.logp[o + CLASS_INDEX[ch]] - this.logp[o + CLASS_INDEX[alternative]];
                return this.logp[o] < Math.log(0.05) && this.sideLog[side][d] > this.sideLog[1 - side][d]
                    && (this.hard[d] < 0 || obs.display[d] === ch || this.logp[o + this.hard[d]] < Math.log(0.9));
            });
            if(missing && matches && odds.every(v => v > 0) && odds[0] + odds[1] > Math.log(3)
                && obs.tracker?.distinctCompoundArt?.(start, flipped)) {
                const key = `wide-start:${flipped}`;
                if(this.pending?.key !== key) this.pending = { key, at: this.now() };
                if(this.now() - this.pending.at < RESYNC_CONFIRM_MS) return { type: 'hold' };
                this.pending = null;
                this.stash();
                this.flipped = flipped;
                this.history = [];
                this.push(`${WIDE_START[this.rows]} w ${this.rows === 8 ? 'KQkq' : '-'} - 0 1`);
                return { type: 'new' };
            }
        }
        if(this.orthodox) {
            // The start position is such a strong prior that one look is enough, and the
            // same scoring as moves lets it through even with a blurry square or two.
            const start = expandPlacement(START_PLACEMENT, 8, 8);
            const previousFlipped = this.flipped;
            const scores = [false, true].map(flipped => {
                this.flipped = flipped;
                const score = this.score(start);
                this.flipped = previousFlipped;
                return score;
            });
            const flipped = scores[1] > scores[0];
            if(scores[+flipped] >= obs.argmaxScore - ACCEPT_DEFICIT) { this.pending = null; return this.startGame(flipped); }
        }
        if(this.orthodox) {
            const flipped = this.anchorStart();
            if(flipped !== null) {
                const key = `start${flipped}`, now = this.now();
                if(this.pending?.key !== key) { this.pending = { key, at: now }; return { type: 'hold' }; }
                if(now - this.pending.at < RESYNC_CONFIRM_MS) return { type: 'hold' };
                this.pending = null;
                return this.startGame(flipped);
            }
        }
        const bestEffort = obs.minConfidence < RESYNC_CONFIDENCE || confirm;
        const display = obs.display.slice();
        const sameView = current && display.filter((ch, d) => ch !== current[this.displayIndex(d)]).length <= 4;
        const orientation = labels => sameView ? this.flipped : this.guessFlipped(labels);
        const turning = this.flipped !== null && orientation(display) !== this.flipped;
        if(!this.orthodox && current && !turning && obs.unchanged)
            for(let d = 0; d < this.n; d++) if(obs.unchanged[d]) display[d] = current[this.displayIndex(d)];
        let disputed = 0;
        const verifiedColors = new Map();
        if(bestEffort) for(let d = 0; d < this.n; d++) {
            if(current && !turning && obs.unchanged?.[d]) {
                display[d] = current[this.displayIndex(d)];
                continue;
            }
            let best = 0, second = -Infinity;
            for(let k = 1; k < UNKNOWN; k++) {
                if(this.orthodox && [7, 8, 15, 16].includes(k)) continue;
                const p = this.logp[d * NCLS + k];
                if(p > this.logp[d * NCLS + best]) { second = this.logp[d * NCLS + best]; best = k; }
                else second = Math.max(second, p);
            }
            // A whole group of disputed identities is not evidence for a new
            // diagram, even if a material-constrained decoder can invent one.
            if(this.logp[d * NCLS + best] - second < Math.log(3) && ++disputed > 2) {
                this.pending = null;
                return { type: 'hold' };
            }
            // A wholly unknown/covered tile has no usable piece evidence yet.
            if(this.logp[d * NCLS + best] < Math.log(0.02)) { this.pending = null; return { type: 'hold' }; }
            display[d] = best ? CLASSES[best] : '.';
            if(best && display[d].toLowerCase() !== 'k') {
                const opposite = CLASS_INDEX[isWhite(display[d]) ? display[d].toLowerCase() : display[d].toUpperCase()];
                if(this.logp[d * NCLS + opposite] > this.logp[d * NCLS + best] - Math.log(4)
                    && Math.exp(this.logp[d * NCLS + opposite]) + Math.exp(this.logp[d * NCLS + best]) > 0.65) {
                    const color = obs.tracker?.diagramColor?.(d, best, opposite);
                    if(color != null) {
                        display[d] = CLASSES[color];
                        verifiedColors.set(d, display[d]);
                    }
                }
            }
            // Different move orders can leave different turns but agree that
            // the blurry piece on the landing square is still the same queen.
            const common = obs.commonPlacement?.[this.displayIndex(d)];
            if(common && common !== '.' && best && isWhite(common) === isWhite(display[d])
                && this.hard[d] < 0 && this.logp[d * NCLS + CLASS_INDEX[common]] >= Math.log(0.1))
                display[d] = common;
        }

        const flipped = orientation(display);
        // A turned board shares no squares with the old reading, so nothing carries over.
        if(this.flipped !== null && flipped !== this.flipped) current = null;
        let squares = this.toFenOrder(display, flipped);
        const differences = current ? squares.map((ch, i) => ch !== current[i] ? i : -1).filter(i => i >= 0) : [];
        if(!this.orthodox && differences.length === 2) {
            const from = differences.find(i => squares[i] === '.'), to = differences.find(i => squares[i] !== '.');
            if(from !== undefined && to !== undefined && squares[to] !== current[from]
                && this.compoundLanding(current, from, to, squares[to], obs.tracker)) {
                const corrected = squares.slice();
                corrected[to] = current[from];
                const move = this.variantMove(current, corrected);
                if(move) return this.applyVariantMove(corrected, move);
            }
        }
        // Legal captures/promotions have already had their chance. An isolated
        // color/type swap is usually a transient read, not a new diagram.
        const suspicious = this.orthodox && differences.length > 0 && differences.length <= 2
            && differences.some(i => squares[i] !== '.' && current[i] !== '.');
        const confirmMs = suspicious ? SUSPICIOUS_CONFIRM_MS : RESYNC_CONFIRM_MS;
        // Anything else must look the same twice in a row, a moment apart, unless every
        // square is read with full confidence.
        const key = display.join('');
        const now = this.now();
        const sure = !bestEffort && !suspicious && (!this.orthodox || !current || differences.length > 4)
            && obs.minConfidence >= HARD_CONFIDENCE;
        if(!sure && this.pending?.key !== key) { this.pending = { key, at: now }; return { type: 'hold' }; }
        if(!sure && now - this.pending.at < confirmMs) return { type: 'hold' };

        let fen = this.buildFen(squares, current, flipped ? 'b' : 'w');
        if(!fen && this.pending?.key !== key) this.pending = { key, at: now };
        if(!fen && this.orthodox && now - this.pending?.at >= RESYNC_CONFIRM_MS) {
            const recovered = this.decodePosition(current, flipped, obs.unchanged);
            if(recovered) { squares = recovered.squares; fen = recovered.fen; }
        }
        if(!fen) return { type: 'hold' };
        // A diagram fallback has no legal move to establish a changed piece's
        // identity. Don't turn a covered knight into a bishop, or swap colors
        // on a disputed queen, just because the same pixels arrived twice.
        for(let i = 0; i < this.n; i++) {
            const ch = squares[i];
            if(current?.[i] === ch) continue;
            const o = (flipped ? this.n - 1 - i : i) * NCLS;
            const p = this.logp[o + CLASS_INDEX[ch]];
            if(!this.orthodox && this.hard[o / NCLS] < 0
                && CLASSES.some((_, k) => k !== CLASS_INDEX[ch] && this.logp[o + k] > p - Math.log(3)))
                return { type: 'hold' };
            if(ch === '.') continue;
            const opposite = CLASS_INDEX[isWhite(ch) ? ch.toLowerCase() : ch.toUpperCase()];
            if(current && (p < this.logp[o + UNKNOWN] && p < Math.log(0.25)
                || p < this.logp[o + opposite] + Math.log(4) && verifiedColors.get(o / NCLS) !== ch))
                return { type: 'hold' };
            if(!current && ch.toLowerCase() === 'k' && p < this.logp[o + CLASS_INDEX[isWhite(ch) ? 'k' : 'K']] - Math.log(2))
                return { type: 'hold' };
        }
        // Styles unfamiliar to the CNN can turn a whole set of knights into
        // rooks. Don't join on inferred surplus pieces without strong evidence
        // for every piece of that kind. A promotion observed in play never
        // comes through this best-effort diagram path.
        if(this.orthodox) {
            for(const [ch, limit] of Object.entries({ Q: 1, q: 1, R: 2, r: 2, N: 2, n: 2, B: 2, b: 2 })) {
                if(squares.filter(p => p === ch).length <= limit) continue;
                if(squares.some((p, f) => p === ch && current?.[f] !== ch
                    && this.logp[(flipped ? 63 - f : f) * NCLS + CLASS_INDEX[ch]] < Math.log(0.95)))
                    return { type: 'hold' };
            }
        }
        this.pending = null;
        this.flipped = flipped;
        let evidencedFen = null;
        if(this.orthodox) {
            const fields = fen.split(' ');
            if(obs.commonPlacement && obs.commonTurn && obs.commonPlacement.every((ch, i) => ch === squares[i])) {
                fields[1] = obs.commonTurn;
                evidencedFen = fields.join(' ');
            } else if(new Chess(fen).in_check()) evidencedFen = fen;
            else {
                const pair = obs.tracker?.lastMoveHighlights?.();
                if(pair) evidencedFen = this.turnFromHighlight(fen, squares, current, pair);
            }
            if(evidencedFen) fen = evidencedFen;
        } else {
            if(current) {
                const move = this.variantMove(current, squares);
                if(move) return this.applyVariantMove(squares, move);
                if(obs.rewind !== undefined) return this.rewind(obs.rewind);
            }
            const placement = fen.split(' ')[0];
            if(placement === WIDE_START[this.rows]) fen = evidencedFen =
                `${placement} w ${this.rows === 8 ? 'KQkq' : '-'} - 0 1`;
            else {
                if(wideInCheck(squares, true) || wideInCheck(squares, false)) evidencedFen = fen;
                else if(!current || differences.length > 4) {
                    const pair = obs.tracker?.lastMoveHighlights?.();
                    if(pair) evidencedFen = this.turnFromHighlight(fen, squares, current, pair);
                }
                if(evidencedFen) fen = evidencedFen;
                if(current) return this.applyGap(fen, Boolean(evidencedFen));
            }
        }
        this.stash();
        const recalled = this.recall(squares, flipped, evidencedFen?.split(' ')[1]);
        if(recalled) return recalled;
        this.history = [];
        this.unconfirmedCastling = this.orthodox ? fen.split(' ')[2].replace('-', '') : '';
        this.push(fen);
        if(!evidencedFen) this.unknownTurns.add(this.history.at(-1));
        return { type: 'resync' };
    }

    // Use the highlight only to break a turn tie. A selected square, two
    // occupied squares or a piece that couldn't have made that move isn't a hint.
    turnFromHighlight(fen, squares, previous, pair) {
        const indices = pair.map(i => this.displayIndex(i));
        const from = indices.find(i => squares[i] === '.'), to = indices.find(i => squares[i] !== '.');
        if(from === undefined || to === undefined || previous?.[to] === squares[to]) return null;
        const piece = squares[to], mover = isWhite(piece) ? 'w' : 'b', turn = other(mover);
        const fields = fen.split(' ');
        if(!this.orthodox) {
            const prior = squares.slice();
            prior[from] = piece;
            prior[to] = piece.toLowerCase() === 'p' && from % this.cols !== to % this.cols ? (mover === 'w' ? 'n' : 'N') : '.';
            const move = wideMove(prior, squares, fields, false);
            if(!move) return null;
            fields[1] = turn;
            fields[3] = move.fields[2];
            return fields.join(' ');
        }
        const probe = new Chess();
        fields[1] = turn;
        const candidate = fields.join(' ');
        if(!probe.load(candidate) || this.kingCapturable(probe)) return null;
        const prior = squares.slice();
        prior[from] = piece;
        // A diagonal pawn landing needs an occupant for the legality probe.
        prior[to] = piece.toLowerCase() === 'p' && from % 8 !== to % 8 ? (mover === 'w' ? 'n' : 'N') : '.';
        if(!probe.load(`${compressPlacement(prior, 8, 8)} ${mover} - - 0 1`) || this.kingCapturable(probe)) return null;
        const move = probe.move({ from: squareName(from, 8, 8), to: squareName(to, 8, 8) });
        if(!move) return null;
        if(move.flags === 'b') fields[3] = probe.fen().split(' ')[3];
        return fields.join(' ');
    }

    // A stable image need not have 64 confident labels. Keep the strongest
    // plausible combination of uncertain labels, with chess constraints on kings
    // and material, rather than waiting forever for one difficult square.
    decodePosition(previous, flipped, unchanged) {
        let beam = [{ squares: [], score: 0, kings: [0, 0], pieces: [0, 0], pawns: [0, 0] }];
        for(let f = 0; f < this.n; f++) {
            const d = flipped ? this.n - 1 - f : f, o = d * NCLS;
            let choices = CLASSES.slice(0, UNKNOWN).map((ch, k) => ({ ch: k ? ch : '.', k, score: this.logp[o + k] }))
                .filter(({ k }) => ![7, 8, 15, 16].includes(k)).sort((a, b) => b.score - a.score);
            if(previous && unchanged?.[d]) choices = [{ ch: previous[f], score: 0 }];
            else choices = choices.filter((choice, i) => i === 0 || choice.score >= Math.log(0.02)
                && choice.score >= choices[0].score - AMBIGUOUS
                && (choice.k !== 0 || choice.score >= Math.log(0.1))).slice(0, 3);
            const next = [];
            for(const candidate of beam) for(const { ch, score } of choices) {
                const side = isWhite(ch) ? 0 : 1, king = ch.toLowerCase() === 'k', pawn = ch.toLowerCase() === 'p';
                if(ch !== '.' && candidate.pieces[side] >= 16 || king && candidate.kings[side]
                    || pawn && (f < 8 || f >= 56 || candidate.pawns[side] >= 8)) continue;
                const result = { squares: [...candidate.squares, ch], score: candidate.score + score,
                    kings: candidate.kings.slice(), pieces: candidate.pieces.slice(), pawns: candidate.pawns.slice() };
                if(ch !== '.') result.pieces[side]++;
                if(king) result.kings[side]++;
                if(pawn) result.pawns[side]++;
                next.push(result);
            }
            beam = next.sort((a, b) => b.score - a.score).slice(0, 32);
        }
        for(const candidate of beam) {
            const fen = this.buildFen(candidate.squares, previous, flipped ? 'b' : 'w');
            if(fen) return { squares: candidate.squares, fen };
        }
        return null;
    }

    // A piece style the vision has never seen can read every knight as a rook, or every pawn as
    // a bishop, which no single look will fix. The start position is still unmistakable by its
    // shape. A game never has more than 32 pieces, so with all 32 squares of the outer four
    // ranks clearly taken and nothing that looks like a piece in the middle, no piece but a
    // knight can ever have moved, and the board is a start setup whatever the pieces look
    // like. Then the only questions are which side is which, and regular chess or a Chess960
    // setup, and regular chess wins unless the back ranks clearly say otherwise.
    anchorStart() {
        const { logp } = this;
        const pieceMass = o => { let p = 0; for(let k = 1; k < UNKNOWN; k++) p += Math.exp(logp[o + k]); return p; };
        let middleEmpty = 0;
        for(let f = 16; f < 48; f++) {
            if(pieceMass(f * NCLS) >= 0.5) return null;
            middleEmpty += Math.exp(logp[f * NCLS]);
        }
        if(middleEmpty < 32 * 0.4) return null;
        for(const f of OUTER_SQUARES) if(Math.exp(logp[f * NCLS]) >= 0.05) return null;
        for(const flipped of [false, true]) {
            const at = f => (flipped ? 63 - f : f) * NCLS;
            let mine = 0, theirs = 0;
            for(const f of OUTER_SQUARES) {
                const o = at(f), white = f >= 48;
                for(let k = 1; k < UNKNOWN; k++) {
                    const p = Math.exp(logp[o + k]);
                    if(isWhite(CLASSES[k]) === white) mine += p; else theirs += p;
                }
            }
            if(mine < 2 * theirs) continue;
            const files = [];
            for(let file = 0; file < 8; file++) {
                const score = {};
                for(const t of 'RNBQK') score[t] = logp[at(56 + file) + CLASS_INDEX[t]] + logp[at(file) + CLASS_INDEX[t.toLowerCase()]];
                files.push(score);
            }
            let standard = -Infinity, rival = -Infinity;
            for(const rank of BACK_RANKS) {
                let s = 0;
                for(let file = 0; file < 8; file++) s += files[file][rank[file]];
                if(rank === 'RNBQKBNR') standard = s;
                else rival = Math.max(rival, s);
            }
            if(standard + STANDARD_PRIOR >= rival) return flipped;
        }
        return null;
    }

    // Archbishop = bishop + knight, chancellor = rook + knight. Use continuity
    // on a blurry landing, never to overrule an empty, covered or opposite-color tile.
    compoundLanding(previous, from, to, observed, tracker) {
        const ch = previous[from], kind = ch.toLowerCase();
        if(!['a', 'c'].includes(kind) || this.hard[this.displayIndex(from)] !== 0
            || previous[to] !== '.' && isWhite(previous[to]) === isWhite(ch)) return false;
        const d = this.displayIndex(to), o = d * NCLS;
        if(tracker?.sameMovingGlyph?.(this.displayIndex(from), d, ch)) return true;
        return observed !== 'unknown' && isWhite(ch) === isWhite(observed) && this.hard[d] < 0
            && this.sideLog[isWhite(ch) ? 0 : 1][d] >= Math.log(0.8)
            && this.logp[o + CLASS_INDEX[ch]] >= this.logp[o + CLASS_INDEX[observed]] - Math.log(3);
    }

    variantMove(before, after) {
        return wideMove(before, after, this.position.fen.split(' '), !this.unknownTurns.has(this.history.at(-1)));
    }

    corroboratedLanding(d, piece, observed) {
        if(this.hard[d] >= 0 || observed !== piece) return false;
        const o = d * NCLS, k = CLASS_INDEX[piece], p = this.logp[o + k];
        if(p < Math.log(0.6) || this.sideLog[isWhite(piece) ? 0 : 1][d] < Math.log(0.8)) return false;
        for(let i = 0; i < NCLS; i++) if(i !== k && this.logp[o + i] >= p - Math.log(4)) return false;
        return true;
    }

    wideLandingComplete(board, from, to, landing) {
        const ch = board[from], kind = ch.toLowerCase(), home = isWhite(ch) ? this.rows - 1 : 0;
        const col = to % 10, row = Math.floor(to / 10), dx = col - from % 10, dy = row - Math.floor(from / 10);
        // On Grand's optional promotion ranks a pawn can appear briefly before the chosen piece.
        if(kind === 'p' && this.rows === 10 && Math.abs(row - home) >= 7) return landing !== ch;
        if(Math.abs(dx * dy) === 2 || board[to] !== '.') return true;
        if(kind === 'p') return Math.abs(Math.floor(from / 10) - home) !== (this.rows === 10 ? 2 : 1) || Math.abs(dy) === 2
            || board[to + Math.sign(dy) * 10] !== '.';
        if(kind === 'k') return this.rows === 10 || from % 10 !== 5 || dy !== 0 || Math.floor(from / 10) !== home;
        const x = col + Math.sign(dx), y = row + Math.sign(dy);
        return x < 0 || x >= 10 || y < 0 || y >= this.rows || board[y * 10 + x] !== '.' && isWhite(board[y * 10 + x]) === isWhite(ch);
    }

    // Four disjoint changes with no captures leave just one origin and landing per side.
    // A known turn fixes their order. Never publish the inferred intermediate diagram.
    wideQuietPair(before, dirty, tracker, settled) {
        if(this.unknownTurns.has(this.history.at(-1))) return null;
        const origins = dirty.filter(i => before[i] !== '.' && this.hard[this.displayIndex(i)] === 0);
        const targets = dirty.filter(i => before[i] === '.' && this.hard[this.displayIndex(i)] !== 0);
        if(origins.length !== 2 || targets.length !== 2 || isWhite(before[origins[0]]) === isWhite(before[origins[1]])) return null;
        const fields = this.position.fen.split(' ');
        if(isWhite(before[origins[0]]) !== (fields[1] === 'w')) origins.reverse();
        const line = [];
        let board = before, previous = fields;
        for(const from of origins) {
            const ch = before[from], source = this.displayIndex(from);
            const matches = targets.filter(to => {
                const d = this.displayIndex(to), h = this.hard[d];
                return h > 0 ? isWhite(CLASSES[h]) === isWhite(ch)
                    : 'ACac'.includes(ch) && tracker?.sameMovingGlyph?.(source, d, ch);
            });
            if(matches.length !== 1) return null;
            const to = matches[0], d = this.displayIndex(to), h = this.hard[d];
            const after = board.slice();
            after[from] = '.';
            after[to] = 'ACac'.includes(ch) && tracker?.sameMovingGlyph?.(source, d, ch) ? ch : CLASSES[h];
            if(!after[to]) return null;
            if(line.length && !settled && !this.wideLandingComplete(board, from, to, after[to])) return null;
            const move = wideMove(board, after, previous, true);
            if(!move) return null;
            line.push([after, move]);
            targets.splice(targets.indexOf(to), 1);
            board = after;
            previous = ['', ...move.fields];
        }
        const placement = compressPlacement(board, this.cols, this.rows);
        if(this.history.slice(-HISTORY_LOOKBACK).some(entry => entry[0].split(' ')[0] === placement)) return null;
        for(const [squares, move] of line) this.applyVariantMove(squares, move, false);
        return { type: 'move', moves: line.map(([, m]) => m.from + m.to + (m.promotion || '')) };
    }

    applyVariantMove(squares, { from, to, mover, promotion, fields }, timingKnown = true) {
        this.pending = null;
        if(this.unknownTurns.delete(this.history.at(-1))) {
            const base = this.position.fen.split(' ');
            base[1] = mover;
            this.history.at(-1)[0] = base.join(' ');
        }
        this.push([compressPlacement(squares, this.cols, this.rows), ...fields].join(' '), from, to, promotion, mover, timingKnown);
        return { type: 'move' };
    }

    buildFen(squares, previous, bottom = this.bottom) {
        const { cols, rows } = this;
        const placement = compressPlacement(squares, cols, rows);
        let turn = bottom;
        if(previous) {
            const movers = new Set();
            squares.forEach((ch, i) => { if(ch !== '.' && ch !== previous[i]) movers.add(isWhite(ch) ? 'w' : 'b'); });
            if(movers.size === 1) turn = other([...movers][0]);
        }
        const count = ch => squares.filter(x => x === ch).length;
        if(count('K') !== 1 || count('k') !== 1) return null;
        if(!this.orthodox) {
            if(cols !== 10 || !WIDE_START[rows] || squares.some((ch, i) => ch.toLowerCase() === 'p'
                && (i < cols || i >= this.n - cols))) return null;
            const w = wideInCheck(squares, true), b = wideInCheck(squares, false);
            if(w && b) return null;
            return `${placement} ${w ? 'w' : b ? 'b' : turn} - - 0 1`;
        }
        if(squares.slice(0, 8).some(ch => ch === 'P' || ch === 'p') || squares.slice(56).some(ch => ch === 'P' || ch === 'p')) return null;
        if(squares.filter(ch => ch !== '.' && isWhite(ch)).length > 16 || squares.filter(ch => ch !== '.' && !isWhite(ch)).length > 16) return null;
        if(!plausibleMaterial(squares)) return null;

        const had = this.position?.fen.split(' ')[2] ?? 'KQkq';
        let castling = '';
        if(squares[60] === 'K' && squares[63] === 'R' && had.includes('K')) castling += 'K';
        if(squares[60] === 'K' && squares[56] === 'R' && had.includes('Q')) castling += 'Q';
        if(squares[4] === 'k' && squares[7] === 'r' && had.includes('k')) castling += 'k';
        if(squares[4] === 'k' && squares[0] === 'r' && had.includes('q')) castling += 'q';
        const chess = new Chess();
        for(const side of [turn, other(turn)]) {
            const fen = `${placement} ${side} ${castling || '-'} - 0 1`;
            if(chess.load(fen) && !this.kingCapturable(chess)) return fen;
        }
        return null;
    }
}

export { squareName };
