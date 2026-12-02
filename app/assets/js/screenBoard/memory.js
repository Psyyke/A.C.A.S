import { TILE } from './classifier.js';

// Learns what the pieces look like on the board being watched. Every site draws the same piece
// the same way, so once the game has confirmed a position, each square becomes a labelled
// example. Later reads that look almost exactly like an example (same square color) get that
// label even when the general model is unsure, which makes unusual piece styles trustworthy
// after the first position or two.
const SIDE = 16;
const SIG = SIDE * SIDE * 3;
const PER_CLASS = 6;
// Mean absolute difference (0..255) between two looks of the same thing. Capture noise and
// subpixel shifts stay well under this.
const SAME = 3;
const MATCH = 14;
// The closest other class has to be this much further away than the match.
const MARGIN_RATIO = 2;
const MARGIN_ABS = 6;
const CONFIDENCE = 0.97;

// Compare the visible glyph, not the checker color. The inset rim estimates
// the background even when a last-move highlight changes the entire tile.
const rim = [];
for(let i = 1; i < SIDE - 1; i++) rim.push(SIDE + i, (SIDE - 2) * SIDE + i, SIDE * i + 1, SIDE * i + SIDE - 2);
function foreground(rgb) {
    const bg = [0, 1, 2].map(k => rim.map(i => rgb[i * 3 + k]).sort((a, b) => a - b)[rim.length >> 1]);
    const mask = new Uint8Array(SIDE * SIDE);
    let mass = 0;
    for(let y = 1; y < SIDE - 1; y++) for(let x = 1; x < SIDE - 1; x++) {
        const i = y * SIDE + x, j = i * 3;
        const delta = Math.max(Math.abs(rgb[j] - bg[0]), Math.abs(rgb[j + 1] - bg[1]), Math.abs(rgb[j + 2] - bg[2]));
        mass += mask[i] = Math.max(0, Math.min(32, delta - 12));
    }
    return { rgb, mask, mass, bg };
}

function foregroundDistance(a, b) {
    let overlap = 0, color = 0;
    for(let i = SIDE; i < SIDE * (SIDE - 1); i++) {
        const common = Math.min(a.mask[i], b.mask[i]);
        if(!common) continue;
        overlap += common;
        const j = i * 3;
        color += common * (Math.abs(a.rgb[j] - b.rgb[j]) + Math.abs(a.rgb[j + 1] - b.rgb[j + 1])
            + Math.abs(a.rgb[j + 2] - b.rgb[j + 2]));
    }
    return overlap ? 70 * (1 - overlap / (a.mass + b.mass - overlap)) + color / (3 * overlap) : Infinity;
}

// For grayscale artwork on colored squares, the remaining checker chroma
// measures transparency, including antialiased edges. Compare on neutral gray.
function movingDistance(a, b) {
    const ink = glyph => {
        if(glyph.normalized) return glyph.normalized;
        const bg = glyph.bg, hi = bg.indexOf(Math.max(...bg)), lo = bg.indexOf(Math.min(...bg));
        const chroma = bg[hi] - bg[lo], out = new Float32Array(SIG);
        for(let i = 0; i < SIG; i += 3) {
            const t = chroma > 16 ? Math.max(0, Math.min(1, (glyph.rgb[i + hi] - glyph.rgb[i + lo]) / chroma))
                : 1 - glyph.mask[i / 3] / 32;
            for(let k = 0; k < 3; k++) out[i + k] = glyph.rgb[i + k] + t * (128 - bg[k]);
        }
        const smooth = out.slice();
        for(let i = SIDE + 1; i < SIDE * (SIDE - 1) - 1; i++) for(let k = 0; k < 3; k++) {
            const j = i * 3 + k, v = SIDE * 3;
            smooth[j] = (4 * out[j] + 2 * (out[j - 3] + out[j + 3] + out[j - v] + out[j + v])
                + out[j - v - 3] + out[j - v + 3] + out[j + v - 3] + out[j + v + 3]) / 16;
        }
        return glyph.normalized = smooth;
    };
    const aa = ink(a), bb = ink(b);
    let best = Infinity;
    for(const dy of [-1, 0, 1]) for(const dx of [-1, 0, 1]) {
        let error = 0, mass = 0;
        for(let y = 2; y < SIDE - 2; y++) for(let x = 2; x < SIDE - 2; x++) {
            const i = y * SIDE + x, weight = Math.max(a.mask[i], b.mask[i]);
            if(!weight) continue;
            for(let k = 0; k < 3; k++) {
                const j = i * 3 + k, h = dx * 3, v = dy * SIDE * 3;
                const left = aa[j] + aa[j + h] + aa[j + v] + aa[j + h + v];
                const right = bb[j] + bb[j - h] + bb[j - v] + bb[j - h - v];
                // Symmetric interpolation avoids favoring a sharper source or destination.
                error += weight * Math.abs(left - right) * 0.25;
            }
            mass += weight;
        }
        if(mass) best = Math.min(best, error / (3 * mass));
    }
    return best;
}

function inkColor(example) {
    if(example.ink !== undefined) return example.ink;
    const channels = [[], [], []];
    for(let y = 3; y < SIDE - 3; y++) for(let x = 3; x < SIDE - 3; x++) {
        const i = y * SIDE + x;
        if(example.mask[i] !== 32) continue;
        for(let k = 0; k < 3; k++) channels[k].push(example.rgb[i * 3 + k]);
    }
    return example.ink = channels[0].length < 24 ? null
        : channels.map(values => values.sort((a, b) => a - b)[values.length >> 1]);
}

export class SiteMemory {
    constructor(numClasses) {
        this.numClasses = numClasses;
        this.unknown = numClasses - 1;
        // banks[parity][class] = array of signatures
        this.banks = [0, 1].map(() => Array.from({ length: numClasses }, () => []));
        this.size = 0;
        this.scratch = new Uint8Array(SIG);
    }

    signature(board, width, c, r, out = new Uint8Array(SIG)) {
        const x0 = c * TILE, y0 = r * TILE;
        let o = 0;
        for(let y = 0; y < SIDE; y++) {
            const row = ((y0 + y * 2) * width + x0) * 4;
            for(let x = 0; x < SIDE; x++) {
                const a = row + x * 8, b = a + width * 4;
                out[o++] = (board[a] + board[a + 4] + board[b] + board[b + 4] + 2) >> 2;
                out[o++] = (board[a + 1] + board[a + 5] + board[b + 1] + board[b + 5] + 2) >> 2;
                out[o++] = (board[a + 2] + board[a + 6] + board[b + 2] + board[b + 6] + 2) >> 2;
            }
        }
        return out;
    }

    static distance(a, b, limit = Infinity) {
        const stop = limit * SIG;
        let sum = 0;
        for(let i = 0; i < SIG; i += 48) {
            for(let j = i; j < i + 48; j++) sum += Math.abs(a[j] - b[j]);
            if(sum > stop) return Infinity;
        }
        return sum / SIG;
    }

    nearest(bank, sig, limit = Infinity) {
        let best = Infinity;
        for(const example of bank) best = Math.min(best, SiteMemory.distance(sig, example.rgb, Math.min(limit, best)));
        return best;
    }

    distinctLabels(labels) {
        for(const label of labels) for(const bank of this.banks) for(const glyph of bank[label]) {
            if(glyph.mass < 32 * 12) return false;
            for(const other of this.banks) for(let k = 1; k < this.unknown; k++)
                if(k !== label && other[k].some(example => foregroundDistance(glyph, example) < 14)) return false;
        }
        return true;
    }

    sameGlyph(before, after, width, x0, y0, x1, y1, label) {
        const a = foreground(this.signature(before, width, x0, y0));
        const b = foreground(this.signature(after, width, x1, y1));
        if(Math.min(a.mass, b.mass) < 32 * 12) return false;
        const distance = movingDistance(a, b);
        let rival = Infinity;
        for(const banks of this.banks) for(let k = 1; k < this.unknown; k++)
            if(k !== label) for(const glyph of banks[k]) rival = Math.min(rival, movingDistance(glyph, b));
        return distance <= 18 && (rival === Infinity ? distance < 8 : rival > distance + 2 && rival > distance * 1.2);
    }

    // Keep the CNN's glyph when silhouettes are ambiguous. Only flip its side
    // if this set has two clearly separate ink palettes, including that glyph.
    inkSide(glyph, probs, offset) {
        const half = (this.unknown - 1) / 2;
        let label = 1;
        for(let k = 2; k < this.unknown; k++) if(probs[offset + k] > probs[offset + label]) label = k;
        if(probs[offset + label] < 0.65 || probs[offset + label] > 0.95) return -1;
        const ink = inkColor(glyph);
        if(!ink) return -1;
        const opposite = label <= half ? label + half : label - half;
        let matches = 0, sameGlyph = false, ownExample = false;
        for(let k = 1; k < this.unknown; k++) {
            let distance = Infinity;
            for(const banks of this.banks) for(const example of banks[k]) {
                const color = inkColor(example);
                if(color) distance = Math.min(distance, Math.max(Math.abs(color[0] - ink[0]),
                    Math.abs(color[1] - ink[1]), Math.abs(color[2] - ink[2])));
            }
            if((k <= half) === (label <= half)) {
                if(distance < 60) return -1;
                if(k === label && Number.isFinite(distance)) ownExample = true;
            } else if(distance <= 18) {
                matches++;
                if(k === opposite) sameGlyph = true;
            }
        }
        return ownExample && sameGlyph && matches >= 2 ? opposite : -1;
    }

    // labels: class index per square in display order, or -1 to skip the square
    learn(board, width, cols, rows, labels) {
        for(let r = 0; r < rows; r++) {
            for(let c = 0; c < cols; c++) {
                const label = labels[r * cols + c];
                if(label < 0 || label === this.unknown) continue;
                const bank = this.banks[(r + c) & 1][label];
                const sig = this.signature(board, width, c, r, this.scratch);
                if(this.nearest(bank, sig, SAME) <= SAME) continue;
                if(bank.length >= PER_CLASS) bank.shift();
                else this.size++;
                bank.push(foreground(sig.slice()));
            }
        }
    }

    // The class with the nearest example of this tile's look, and how near it and the runner-up are.
    closest(board, width, c, r) {
        const banks = this.banks[(r + c) & 1];
        const sig = this.signature(board, width, c, r, this.scratch);
        let best = -1, d1 = Infinity, d2 = Infinity;
        for(let k = 0; k < this.numClasses; k++) {
            if(!banks[k].length) continue;
            const d = this.nearest(banks[k], sig, Math.max(d2, MATCH * MARGIN_RATIO + MARGIN_ABS));
            if(d < d1) { d2 = d1; d1 = d; best = k; }
            else if(d < d2) d2 = d;
        }
        return { sig, best, d1, d2 };
    }

    // The class whose remembered look this tile clearly shows, or -1.
    match(board, width, c, r) {
        if(!this.size) return -1;
        const { best, d1, d2 } = this.closest(board, width, c, r);
        return best >= 0 && d1 <= MATCH && d2 >= d1 * MARGIN_RATIO && d2 - d1 >= MARGIN_ABS ? best : -1;
    }

    // Sharpens freshly classified probabilities in place when the tile clearly matches an example.
    refine(board, width, c, r, probs, offset) {
        if(!this.size) return false;
        let { sig, best, d1, d2 } = this.closest(board, width, c, r);
        const perSide = (this.unknown - 1) / 2;
        // A small dark glyph can match a different piece on the same checker
        // in mean RGB. Ask the foreground before replacing a well-read glyph.
        let disputedShape = false;
        if(best > 0 && d1 > SAME) {
            for(let k = 1; k < this.unknown; k++)
                if(probs[offset + k] > 0.8 && k !== best && Math.abs(k - best) !== perSide) disputedShape = true;
        }
        if(best < 0 || d1 > MATCH || d2 < d1 * MARGIN_RATIO || d2 - d1 < MARGIN_ABS || disputedShape) {
            if(probs[offset] > 0.2 || probs[offset + this.unknown] > 0.4) return false;
            const glyph = foreground(sig);
            if(glyph.mass < 32 * 12) return false;
            best = -1; d1 = d2 = Infinity;
            for(let k = 0; k < this.unknown; k++) {
                let dist = Infinity;
                for(const byClass of this.banks) for(const example of byClass[k])
                    dist = Math.min(dist, foregroundDistance(glyph, example));
                if(dist < d1) { d2 = d1; d1 = dist; best = k; }
                else d2 = Math.min(d2, dist);
            }
            if(best <= 0 || !Number.isFinite(d2) || d1 > 45 || d2 - d1 < 12 || d2 < d1 * 1.4) {
                best = this.inkSide(glyph, probs, offset);
                if(best < 0) return false;
            } else if(d1 > 23 || d2 < d1 * 2) {
                // Overruling a confident network needs much clearer artwork evidence.
                for(let k = 1; k < this.unknown; k++) if(k !== best && probs[offset + k] > 0.94) return false;
            }
        } else if(best !== 0 && d1 > SAME) {
            const opposite = best <= perSide ? best + perSide : best - perSide;
            if(probs[offset + opposite] > 0.95) return false;
        }
        // A small dark piece can be close to a flat background in mean RGB.
        // Don't erase strong evidence for occupancy on that resemblance alone.
        if(best === 0 && d1 > SAME && probs[offset] < 0.1) return false;
        if(best !== 0 && probs[offset] > 0.9) return false;
        const n = this.numClasses;
        let rest = 0;
        for(let k = 0; k < n; k++) if(k !== best) rest += probs[offset + k];
        const scale = rest > 0 ? (1 - CONFIDENCE) / rest : 0;
        for(let k = 0; k < n; k++) probs[offset + k] = k === best ? CONFIDENCE : probs[offset + k] * scale;
        return true;
    }
}
