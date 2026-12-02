// Board localization for the screen board reader.
// Finds axis-aligned checkered boards in an RGBA image using X-corner (saddle) responses,
// groups them into lattices and grows each lattice with a two-color parity check.
// Works on plain {data, width, height} objects so it runs in workers and Node.

const R = 3; // saddle sampling radius in locator pixels

function toGray(img) {
    const { data, width, height } = img;
    const g = new Uint8Array(width * height);
    for(let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    return g;
}

function findCorners(gray, width, height, minContrast) {
    const resp = new Int16Array(width * height);
    const thr = minContrast * 2 - 4;
    const cands = [];
    const dy = R * width;
    for(let y = R + 2; y < height - R - 2; y++) {
        let p = y * width + R + 2;
        for(let x = R + 2; x < width - R - 2; x++, p++) {
            const A = gray[p - dy - R], B = gray[p - dy + R], C = gray[p + dy - R], D = gray[p + dy + R];
            const s = A + D - B - C;
            const ad = A - D, bc = B - C;
            const r = (s < 0 ? -s : s) - (ad < 0 ? -ad : ad) - (bc < 0 ? -bc : bc);
            if(r > thr) {
                // the four quadrants must be internally flat-ish too (rejects text and piece outlines)
                const a2 = gray[p - dy - width - R - 1], d2 = gray[p + dy + width + R + 1];
                if(Math.abs(a2 - A) + Math.abs(d2 - D) < (s < 0 ? -s : s)) {
                    resp[p] = s < 0 ? -r : r;
                    cands.push(p);
                }
            }
        }
    }

    // keep plateau-centered maxima and refine to subpixel via response centroid
    const taken = new Uint8Array(width * height);
    cands.sort((a, b) => Math.abs(resp[b]) - Math.abs(resp[a]));
    const corners = [];
    const W = 2 * R;
    for(const p of cands) {
        if(taken[p]) continue;
        const v = Math.abs(resp[p]), sign = Math.sign(resp[p]);
        const px = p % width, py = (p - px) / width;
        let sw = 0, sx = 0, sy = 0;
        for(let y = Math.max(0, py - W); y <= Math.min(height - 1, py + W); y++) {
            for(let x = Math.max(0, px - W); x <= Math.min(width - 1, px + W); x++) {
                const q = y * width + x;
                taken[q] = 1;
                const rv = resp[q] * sign;
                if(rv >= v * 0.85) { sw += rv; sx += rv * x; sy += rv * y; }
            }
        }
        corners.push({ x: sx / sw, y: sy / sw, pol: sign, r: v });
    }
    return corners;
}

function linkLattices(corners) {
    // spatial hash
    const cell = 16, grid = new Map();
    const key = (gx, gy) => gx * 100003 + gy;
    corners.forEach((c, i) => {
        const k = key(Math.floor(c.x / cell), Math.floor(c.y / cell));
        (grid.get(k) || grid.set(k, []).get(k)).push(i);
    });
    const parent = corners.map((_, i) => i);
    const find = i => { while(parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const edges = [];
    const MAXS = 260;

    const nearest = (c, vertical) => {
        const start = vertical ? c.y : c.x, cross = vertical ? c.x : c.y;
        const end = Math.floor((start + MAXS) / cell);
        let best = null;
        for(let g = Math.floor(start / cell); g <= end && (!best || g * cell < start + best.d); g++) {
            const tolerance = 1.5 + ((g + 1) * cell - start) * 0.03;
            for(let k = Math.floor((cross - tolerance) / cell); k <= Math.floor((cross + tolerance) / cell); k++) {
                const list = grid.get(vertical ? key(k, g) : key(g, k));
                if(!list) continue;
                for(const j of list) {
                    const o = corners[j], d = (vertical ? o.y : o.x) - start;
                    if(o.pol !== c.pol && d > 5 && (!best || d < best.d)
                        && Math.abs((vertical ? o.x : o.y) - cross) < 1.5 + d * 0.03) best = { j, d };
                }
            }
        }
        return best;
    };
    corners.forEach((c, i) => {
        const bestR = nearest(c, false), bestD = nearest(c, true);
        if(bestR) edges.push({ a: i, b: bestR.j, d: bestR.d, axis: 0 });
        if(bestD) edges.push({ a: i, b: bestD.j, d: bestD.d, axis: 1 });
    });

    // only link edges whose spacing agrees with the spacing seen at both endpoints
    const spacing = corners.map(() => []);
    for(const e of edges) { spacing[e.a].push(e.d); spacing[e.b].push(e.d); }
    const med = arr => { const s = [...arr].sort((a, b) => a - b); return s[s.length >> 1]; };
    const local = spacing.map(s => s.length ? med(s) : 0);
    for(const e of edges) {
        const ok = d => d && Math.abs(e.d - d) < d * 0.12 + 1;
        if(ok(local[e.a]) && ok(local[e.b])) parent[find(e.a)] = find(e.b);
    }

    const comps = new Map();
    corners.forEach((c, i) => {
        const r = find(i);
        (comps.get(r) || comps.set(r, []).get(r)).push(i);
    });
    const lattices = [];
    for(const members of comps.values()) {
        if(members.length < 3) continue;
        const ds = edges.filter(e => members.includes(e.a) && find(e.b) === find(e.a));
        if(!ds.length) continue;
        lattices.push({ members: members.map(i => corners[i]), spacing: med(ds.map(e => e.d)) });
    }
    return lattices;
}

function fitAxis(vals, s) {
    // vals are positions on one axis, s the approximate spacing. Returns {o, s} with x = o + i*s.
    const ref = vals[0];
    let idx = vals.map(v => Math.round((v - ref) / s));
    let o = ref, sp = s;
    for(let iter = 0; iter < 3; iter++) {
        let n = 0, si = 0, sv = 0, sii = 0, siv = 0;
        vals.forEach((v, k) => {
            const i = idx[k];
            if(Math.abs(v - (o + i * sp)) > sp * 0.2) return;
            n++; si += i; sv += v; sii += i * i; siv += i * v;
        });
        const den = n * sii - si * si;
        if(n < 2 || !den) break;
        sp = (n * siv - si * sv) / den;
        o = (sv - sp * si) / n;
        idx = vals.map(v => Math.round((v - o) / sp));
    }
    return { o, s: sp, idx };
}

function colorAt(img, x, y, r = 0) {
    const xi = Math.min(img.width - 1 - r, Math.max(r, Math.round(x))), yi = Math.min(img.height - 1 - r, Math.max(r, Math.round(y)));
    if(!r) {
        const p = (yi * img.width + xi) * 4;
        return [img.data[p], img.data[p + 1], img.data[p + 2]];
    }
    let a = 0, b = 0, c = 0, n = 0;
    for(let yy = yi - r; yy <= yi + r; yy++) for(let xx = xi - r; xx <= xi + r; xx++) {
        const p = (yy * img.width + xx) * 4;
        a += img.data[p]; b += img.data[p + 1]; c += img.data[p + 2]; n++;
    }
    return [a / n, b / n, c / n];
}

const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

// sample small patches on the inner ring of a cell, where pieces rarely reach
function ringSamples(img, x0, y0, sx, sy) {
    const out = [];
    const ins = 0.1;
    const r = Math.max(0, Math.min(3, Math.round(sx * 0.035)));
    for(const t of [0.22, 0.5, 0.78]) {
        out.push(colorAt(img, x0 + sx * t, y0 + sy * ins, r));
        out.push(colorAt(img, x0 + sx * ins, y0 + sy * t, r));
        out.push(colorAt(img, x0 + sx * (1 - ins), y0 + sy * t, r));
        out.push(colorAt(img, x0 + sx * t, y0 + sy * (1 - 0.06), r));
    }
    return out;
}

function medianColor(list) {
    return [0, 1, 2].map(c => { const v = list.map(x => x[c]).sort((a, b) => a - b); return v[v.length >> 1]; });
}

// Two last-move squares are often painted with one translucent tint. Compare
// their rims to their own checkers, not to an assumed yellow or green palette.
export function highlightedPair(img, previous = null, cols = 8, rows = 8) {
    const sx = img.width / cols, sy = img.height / rows, banks = [[], []], tiles = [];
    for(let i = 0; i < cols * rows; i++) {
        const x = i % cols, y = Math.floor(i / cols), parity = (x + y) & 1;
        const samples = ringSamples(img, x * sx, y * sy, sx, sy);
        const color = medianColor(samples);
        banks[parity].push(color);
        const before = previous && ringSamples(previous, x * sx, y * sy, sx, sy);
        tiles.push({ i, parity, color, samples, before });
    }
    const base = banks.map(medianColor);
    for(const tile of tiles) {
        tile.base = tile.before ? medianColor(tile.before) : base[tile.parity];
        tile.delta = dist(tile.color, tile.base);
    }
    tiles.sort((a, b) => b.delta - a.delta);
    const [a, b, c] = tiles;
    if(b.delta < Math.max(previous ? 18 : 36, c.delta * 1.8 + 6)) return null;
    if(previous && [a, b].every(tile => dist(tile.color, base[tile.parity]) + tile.delta * 0.5
        < dist(tile.base, base[tile.parity]))) return null;
    for(const tile of [a, b]) {
        const coherent = tile.samples.filter((s, j) => {
            if(!tile.before) return dist(s, tile.color) < tile.delta * 0.6;
            return dist(s.map((v, k) => v - tile.before[j][k]), tile.color.map((v, k) => v - tile.base[k])) < tile.delta * 0.5;
        });
        if(coherent.length < 8) return null;
    }
    // A common tint scales the checker difference by the remaining opacity.
    const before = a.base.map((v, k) => v - b.base[k]);
    const after = a.color.map((v, k) => v - b.color[k]);
    const dot = (x, y) => x.reduce((n, v, k) => n + v * y[k], 0);
    const scale = Math.max(0, Math.min(1, dot(before, after) / (dot(before, before) || 1)));
    if(dist(after, before.map(v => v * scale)) > Math.min(32, b.delta * 0.45)) return null;
    return [a.i, b.i];
}

function growBoard(img, lat) {
    const xs = fitAxis(lat.members.map(c => c.x), lat.spacing);
    const ys = fitAxis(lat.members.map(c => c.y), lat.spacing);
    if(!(xs.s > 4 && ys.s > 4) || Math.abs(xs.s / ys.s - 1) > 0.2) return null;

    const inX = xs.idx, inY = ys.idx;
    // a line needs two supporting corners, so a lone stray corner cannot stretch the board
    const support = idx => {
        const cnt = new Map();
        idx.forEach(i => cnt.set(i, (cnt.get(i) || 0) + 1));
        const ok = [...cnt].filter(([, n]) => n >= 2).map(([i]) => i);
        return ok.length ? [Math.min(...ok), Math.max(...ok)] : null;
    };
    const sx = support(inX), sy = support(inY);
    if(!sx || !sy) return null;
    let c0 = sx[0] - 1, c1 = sx[1], r0 = sy[0] - 1, r1 = sy[1];
    if(c1 - c0 > 20 || r1 - r0 > 20) return null;

    // corner polarity tells which parity is the "A" (top-left) color
    const cellRect = (i, j) => [xs.o + i * xs.s, ys.o + j * ys.s];
    const samples = [[], []];
    for(let j = r0; j <= r1; j++) for(let i = c0; i <= c1; i++) {
        const [x, y] = cellRect(i, j);
        samples[(i + j) & 1].push(...ringSamples(img, x, y, xs.s, ys.s));
    }
    const col = [medianColor(samples[0]), medianColor(samples[1])];
    const contrast = dist(col[0], col[1]);
    if(contrast < 24) return null;

    const cellScore = (i, j) => {
        const [x, y] = cellRect(i, j);
        if(x < -1 || y < -1 || x + xs.s > img.width + 1 || y + ys.s > img.height + 1) return null;
        const want = col[(i + j) & 1], other = col[(i + j + 1) & 1];
        let good = 0, bad = 0;
        for(const s of ringSamples(img, x, y, xs.s, ys.s)) {
            const dw = dist(s, want), dn = dist(s, other);
            if(dw < contrast * 0.3 && dw < dn) good++;
            else if(dn < contrast * 0.3) bad++;
        }
        return (good - bad * 1.5) / 12;
    };
    // strict: a strip that leaves the image cannot be grown into
    const stripScore = (cells, strict) => {
        let sum = 0;
        for(const [i, j] of cells) {
            const s = cellScore(i, j);
            if(s === null) { if(strict) return -1; sum--; continue; }
            sum += s > 0.25 ? 1 : s < 0 ? -1 : 0;
        }
        return sum / cells.length;
    };
    const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

    for(let guard = 0; guard < 24; guard++) {
        const opts = [
            ['c0', stripScore(range(r0, r1).map(j => [c0 - 1, j]), true)],
            ['c1', stripScore(range(r0, r1).map(j => [c1 + 1, j]), true)],
            ['r0', stripScore(range(c0, c1).map(i => [i, r0 - 1]), true)],
            ['r1', stripScore(range(c0, c1).map(i => [i, r1 + 1]), true)]
        ].filter(o => o[1] >= 0.5).sort((a, b) => b[1] - a[1]);
        if(!opts.length) break;
        const which = opts[0][0];
        if(which === 'c0') c0--; else if(which === 'c1') c1++; else if(which === 'r0') r0--; else r1++;
        if(c1 - c0 > 16 || r1 - r0 > 16) break;
    }

    // shave strips that do not look like board (edge lines of a framed board, leaks into nearby UI)
    for(let guard = 0; guard < 24 && c1 - c0 >= 3 && r1 - r0 >= 3; guard++) {
        const opts = [
            ['c0', stripScore(range(r0, r1).map(j => [c0, j]))],
            ['c1', stripScore(range(r0, r1).map(j => [c1, j]))],
            ['r0', stripScore(range(c0, c1).map(i => [i, r0]))],
            ['r1', stripScore(range(c0, c1).map(i => [i, r1]))]
        ].filter(o => o[1] < 0.3).sort((a, b) => a[1] - b[1]);
        if(!opts.length) break;
        const which = opts[0][0];
        if(which === 'c0') c0++; else if(which === 'c1') c1--; else if(which === 'r0') r0++; else r1--;
    }

    let inner = 0, total = 0;
    for(let j = r0; j <= r1; j++) for(let i = c0; i <= c1; i++) { total++; if(cellScore(i, j) > 0.25) inner++; }

    const cols = c1 - c0 + 1, rows = r1 - r0 + 1;
    const [x, y] = cellRect(c0, r0);
    return {
        x, y, w: cols * xs.s, h: rows * ys.s, cols, rows,
        sx: xs.s, sy: ys.s,
        colors: [col[(c0 + r0) & 1], col[(c0 + r0 + 1) & 1]], // [top-left square color, other]
        corners: lat.members.length, fill: inner / total
    };
}

export function locateBoards(img, { minContrast = 12, halfScale = true } = {}) {
    const lattices = linkLattices(findCorners(toGray(img), img.width, img.height, minContrast));
    if(halfScale && Math.min(img.width, img.height) > 200) {
        // a coarser pass so hatched or grained textures and thin grid lines blur out
        const { img: half, scale } = downscale(img, Math.max(img.width, img.height) / 2);
        for(const lat of linkLattices(findCorners(toGray(half), half.width, half.height, minContrast))) {
            lattices.push({ members: lat.members.map(c => ({ ...c, x: (c.x + 0.5) * scale - 0.5, y: (c.y + 0.5) * scale - 0.5 })), spacing: lat.spacing * scale });
        }
    }
    const boards = [];
    for(const lat of lattices) {
        const b = growBoard(img, lat);
        if(!b) continue;
        if(b.cols < 4 || b.rows < 4 || b.fill < 0.45) continue;
        boards.push(b);
    }
    // drop boards contained in a bigger one (also merges the same board found at both scales)
    boards.sort((a, b) => b.w * b.h - a.w * a.h || b.fill - a.fill);
    const out = [];
    for(const b of boards) {
        const tol = Math.max(2, b.sx * 0.25);
        if(out.some(o => b.x >= o.x - tol && b.y >= o.y - tol && b.x + b.w <= o.x + o.w + tol && b.y + b.h <= o.y + o.h + tol)) continue;
        out.push(b);
    }
    return out;
}

// Area/bilinear resample of a rectangle into a cols*tile x rows*tile RGBA buffer (Node and fallback path).
export function extractBoard(img, rect, cols, rows, tile = 32) {
    const W = cols * tile, H = rows * tile;
    const out = new Uint8ClampedArray(W * H * 4);
    const fx = rect.w / W, fy = rect.h / H;
    const spans = (n, f, o, max) => Array.from({ length: n }, (_, k) => {
        const a = o + k * f, b = a + f;
        return [Math.max(0, a), Math.min(max, b)];
    });
    const sx = spans(W, fx, rect.x, img.width), sy = spans(H, fy, rect.y, img.height);
    const { data, width } = img;
    const acc = [0, 0, 0, 0];
    for(let oy = 0; oy < H; oy++) {
        const [ya, yb] = sy[oy];
        for(let ox = 0; ox < W; ox++) {
            const [xa, xb] = sx[ox];
            const o = (oy * W + ox) * 4;
            if(fx < 1 || fy < 1) {
                // bilinear at span center
                const cx = Math.min(img.width - 1.001, Math.max(0, (xa + xb) / 2 - 0.5));
                const cy = Math.min(img.height - 1.001, Math.max(0, (ya + yb) / 2 - 0.5));
                const x0 = Math.floor(cx), y0 = Math.floor(cy), tx = cx - x0, ty = cy - y0;
                for(let c = 0; c < 3; c++) {
                    const p = (y0 * width + x0) * 4 + c;
                    const top = data[p] * (1 - tx) + data[p + 4] * tx;
                    const bot = data[p + width * 4] * (1 - tx) + data[p + width * 4 + 4] * tx;
                    out[o + c] = top * (1 - ty) + bot * ty;
                }
                out[o + 3] = 255;
                continue;
            }
            acc[0] = acc[1] = acc[2] = 0;
            let wsum = 0;
            for(let y = Math.floor(ya); y < Math.ceil(yb); y++) {
                const wy = Math.min(yb, y + 1) - Math.max(ya, y);
                for(let x = Math.floor(xa); x < Math.ceil(xb); x++) {
                    const w = wy * (Math.min(xb, x + 1) - Math.max(xa, x));
                    const p = (y * width + x) * 4;
                    acc[0] += data[p] * w; acc[1] += data[p + 1] * w; acc[2] += data[p + 2] * w;
                    wsum += w;
                }
            }
            out[o] = acc[0] / wsum; out[o + 1] = acc[1] / wsum; out[o + 2] = acc[2] / wsum; out[o + 3] = 255;
        }
    }
    return { data: out, width: W, height: H };
}

export function downscale(img, maxSide) {
    const f = Math.max(img.width, img.height) / maxSide;
    if(f <= 1) return { img, scale: 1 };
    const w = Math.round(img.width / f), h = Math.round(img.height / f);
    const sub = extractBoard(img, { x: 0, y: 0, w: img.width, h: img.height }, w, h, 1);
    return { img: sub, scale: img.width / w };
}

// Finds the biggest board on a whole screen. `sample(x, y, w, h, outW, outH)` returns that
// area of the screen resized to outW x outH, so browsers can use the GPU and Node can use
// extractBoard. A coarse look at the full screen is followed by a close look at the board
// itself, which puts the edges within a pixel or two at full resolution.
export function locateOnScreen(sample, width, height, maxSide = 960, exclude = () => false, avoid = null) {
    const f = Math.max(1, Math.max(width, height) / maxSide);
    const scaled = board => ({ x: board.x * f, y: board.y * f, w: board.w * f, h: board.h * f,
        cols: board.cols, rows: board.rows });
    const boards = locateBoards(sample(0, 0, width, height, Math.round(width / f), Math.round(height / f)))
        .filter(board => !exclude(scaled(board)));
    const coarse = (avoid && boards.find(board => !avoid(scaled(board)))) || boards[0];
    if(!coarse) return null;
    const margin = Math.max(coarse.sx, coarse.sy) * 0.6;
    const cx = Math.max(0, Math.floor((coarse.x - margin) * f)), cy = Math.max(0, Math.floor((coarse.y - margin) * f));
    const cw = Math.min(width - cx, Math.ceil((coarse.w + margin * 2) * f)), ch = Math.min(height - cy, Math.ceil((coarse.h + margin * 2) * f));
    const g = Math.max(1, Math.max(cw, ch) / maxSide);
    const ow = Math.round(cw / g), oh = Math.round(ch / g);
    const sx = cw / ow, sy = ch / oh;
    const fine = locateBoards(sample(cx, cy, cw, ch, ow, oh)).find(b => b.cols === coarse.cols && b.rows === coarse.rows);
    const rect = fine ? { x: cx + fine.x * sx, y: cy + fine.y * sy, w: fine.w * sx, h: fine.h * sy }
        : { x: coarse.x * f, y: coarse.y * f, w: coarse.w * f, h: coarse.h * f };
    // The fitted lattice can put an edge half a pixel outside a fullscreen board.
    const x = Math.max(0, rect.x), y = Math.max(0, rect.y);
    return { x, y, w: Math.min(width, rect.x + rect.w) - x, h: Math.min(height, rect.y + rect.h) - y,
        cols: coarse.cols, rows: coarse.rows, refined: Boolean(fine) };
}

export function imageSampler(img) {
    return (x, y, w, h, outW, outH) => {
        if(x === 0 && y === 0 && w === img.width && h === img.height && outW === w && outH === h) return img;
        return extractBoard(img, { x, y, w, h }, outW, outH, 1);
    };
}
