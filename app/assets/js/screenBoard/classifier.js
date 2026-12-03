// Tiny per-square CNN used by the screen board reader. Pure JS so it runs in workers and in Node tests.
// Weights come from tools/screen-board-lab/train.py (BatchNorm folded, fp16 on disk).
// Activations are kept channel-last (HWC) so the hot loop runs over contiguous output channels.
// When WebAssembly SIMD is there, the conv and dense layers run in kernels.js (about 3x faster), otherwise in plain JS.

import { KERNELS_WASM } from './kernels.js';

export const TILE = 32;

// A flat last-move highlight has no piece silhouette, regardless of its hue.
// Ignore only the thin rim where board registration can pick up the next tile.
function flatTile(rgba, width, x0, y0) {
    const start = ((y0 + 2) * width + x0 + 2) * 4;
    const r = rgba[start], g = rgba[start + 1], b = rgba[start + 2];
    for(let y = 0; y < TILE - 4; y++) {
        let i = start + y * width * 4;
        for(let x = 0; x < TILE - 4; x++, i += 4)
            if(Math.abs(rgba[i] - r) > 4 || Math.abs(rgba[i + 1] - g) > 4 || Math.abs(rgba[i + 2] - b) > 4) return false;
    }
    return true;
}

function instantiateKernels() {
    try {
        const bytes = Uint8Array.from(atob(KERNELS_WASM), c => c.charCodeAt(0));
        return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
    } catch {
        return null;
    }
}

function halfToFloat(h) {
    const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
    if(e === 0) return s * 2 ** -14 * (f / 1024);
    if(e === 31) return f ? NaN : s * Infinity;
    return s * 2 ** (e - 15) * (1 + f / 1024);
}

export class SquareClassifier {
    constructor(meta, buffer, { simd = true } = {}) {
        const half = new Uint16Array(buffer);
        const all = new Float32Array(half.length);
        for(let i = 0; i < half.length; i++) all[i] = halfToFloat(half[i]);

        this.classes = meta.classes;
        this.numClasses = meta.classes.length;
        this.mirrored = new Float32Array(this.numClasses);
        this.convs = [];
        this.fcs = [];
        let offset = 0, size = meta.input, channels = 3;
        const take = n => all.subarray(offset, offset += n);

        for(const layer of meta.layers) {
            if(layer.type === 'conv') {
                const { out, k, stride, pad } = layer;
                const cin = channels;
                const src = take(out * cin * k * k);
                // [oc][ic][ky][kx] -> [ky][kx][ic][oc]
                const w = new Float32Array(src.length);
                for(let oc = 0; oc < out; oc++)
                    for(let ic = 0; ic < cin; ic++)
                        for(let ky = 0; ky < k; ky++)
                            for(let kx = 0; kx < k; kx++)
                                w[((ky * k + kx) * cin + ic) * out + oc] = src[((oc * cin + ic) * k + ky) * k + kx];
                const inPad = size + 2 * pad;
                const outSize = Math.floor((size + 2 * pad - k) / stride) + 1;
                this.convs.push({ out, cin, k, stride, pad, inPad, outSize, w, b: take(out).slice(),
                    input: new Float32Array(inPad * inPad * cin) });
                size = outSize;
                channels = out;
            } else {
                const src = take(layer.out * layer.in);
                let w;
                if(!this.fcs.length) {
                    // torch flattens CHW, our activations are HWC. Store transposed as [in][out] too.
                    const S = size, C = channels;
                    w = new Float32Array(src.length);
                    for(let o = 0; o < layer.out; o++)
                        for(let c = 0; c < C; c++)
                            for(let p = 0; p < S * S; p++)
                                w[(p * C + c) * layer.out + o] = src[o * layer.in + c * S * S + p];
                } else {
                    w = src.slice();
                }
                this.fcs.push({ out: layer.out, in: layer.in, w, b: take(layer.out).slice() });
            }
        }
        // the model centers input by -0.5 (folded into the bias), so raw-space padding is 0.5
        this.convs[0].input.fill(0.5);
        this.flat = new Float32Array(channels * size * size);
        this.acc = new Float32Array(Math.max(...this.convs.map(l => l.out)));
        this.hidden = new Float32Array(Math.max(...this.fcs.map(l => l.out)));
        this.kernels = simd ? this.moveToWasm() : null;
    }

    // Copies weights and activation buffers into wasm memory and swaps the typed arrays for views of it,
    // so classifyAt keeps writing pixels the same way. The memory never grows afterwards, so views stay valid.
    moveToWasm() {
        const fc1 = this.fcs[0];
        if(this.fcs.length !== 2 || fc1.out % 16 || this.convs.some(l => l.out % 16)) return null;
        const kernels = instantiateKernels();
        if(!kernels) return null;

        const arrays = [];
        for(const l of this.convs) arrays.push([l, 'w'], [l, 'b'], [l, 'input']);
        arrays.push([this, 'flat'], [fc1, 'w'], [fc1, 'b'], [this, 'hidden']);
        let bytes = 0;
        const at = arrays.map(([owner, key]) => {
            const ptr = bytes;
            bytes += Math.ceil(owner[key].length / 4) * 16;
            return ptr;
        });
        const memory = kernels.memory;
        const missing = Math.ceil((bytes - memory.buffer.byteLength) / 65536);
        if(missing > 0) memory.grow(missing);
        arrays.forEach(([owner, key], i) => {
            const view = new Float32Array(memory.buffer, at[i], owner[key].length);
            view.set(owner[key]);
            owner[key] = view;
            owner.ptr = { ...owner.ptr, [key]: at[i] };
        });
        return kernels;
    }

    static async load(baseUrl, options) {
        const [meta, bin] = await Promise.all([
            fetch(`${baseUrl}/model.json`).then(r => r.json()),
            fetch(`${baseUrl}/model.bin`).then(r => r.arrayBuffer())
        ]);
        return new SquareClassifier(meta, bin, options);
    }

    // rgba holds an image `width` pixels wide. The tile's top-left pixel is (x0, y0).
    // Writes softmax probabilities into out starting at outOffset.
    classifyAt(rgba, width, x0, y0, out, outOffset = 0, mirror = false) {
        const first = this.convs[0];
        const P = first.inPad, pad = first.pad, input = first.input;
        for(let y = 0; y < TILE; y++) {
            let src = ((y0 + y) * width + x0 + (mirror ? TILE - 1 : 0)) * 4;
            let dst = ((y + pad) * P + pad) * 3;
            for(let x = 0; x < TILE; x++, src += mirror ? -4 : 4) {
                input[dst++] = rgba[src] / 255;
                input[dst++] = rgba[src + 1] / 255;
                input[dst++] = rgba[src + 2] / 255;
            }
        }
        return this.run(out, outOffset);
    }

    classifyTile(rgba, width, tx, ty, out, outOffset = 0, memory = null) {
        const x = tx * TILE, y = ty * TILE;
        if(flatTile(rgba, width, x, y)) {
            out.fill(0, outOffset, outOffset + this.numClasses);
            out[outOffset] = 1;
            return out;
        }
        this.classifyAt(rgba, width, x, y, out, outOffset);
        // A knight facing the unfamiliar way can look strikingly like a rook.
        // Recheck rook-like tiles, not pawns, empty squares or every warm read.
        const rook = this.classes.indexOf('R'), blackRook = this.classes.indexOf('r');
        if(Math.max(out[outOffset + rook], out[outOffset + blackRook]) > 0.3) {
            this.classifyAt(rgba, width, x, y, this.mirrored, 0, true);
            for(let k = 0; k < this.numClasses; k++) out[outOffset + k] = (out[outOffset + k] + this.mirrored[k]) * 0.5;
        }
        if(!memory?.refine(rgba, width, tx, ty, out, outOffset)
            && out[outOffset] < 0.1 && out[outOffset + this.numClasses - 1] < 0.2) {
            let best = 0, second = 0, label = -1;
            for(let k = 1; k < this.numClasses - 1; k++) {
                const p = out[outOffset + k];
                if(p > best) { second = best; best = p; label = k; }
                else second = Math.max(second, p);
            }
            const piece = this.classes[label];
            const opposite = piece ? this.classes.indexOf(piece === piece.toUpperCase() ? piece.toLowerCase() : piece.toUpperCase()) : -1;
            const otherSide = opposite > 0 ? out[outOffset + opposite] : 0;
            const uncertainGlyph = best < 0.55 && second > best * 0.5;
            // A shifted dark bishop can favor the light bishop without looking
            // uncertain enough to trigger the general glyph recheck.
            if(uncertainGlyph || best < 0.9 && otherSide > 0.15 && otherSide > best * 0.25) {
                const prior = uncertainGlyph ? null : (this.colorPrior ??= new Float32Array(this.numClasses));
                prior?.set(out.subarray(outOffset, outOffset + this.numClasses));
                this.recheckAlignment(rgba, width, x, y, out, outOffset);
                if(prior) {
                    const own = out[outOffset + label], other = out[outOffset + opposite];
                    if(Math.max(own, other) < 0.6 || Math.max(own, other) < Math.min(own, other) * 2)
                        out.set(prior, outOffset);
                }
            }
        }
        return out;
    }

    // A one-pixel registration error can change the CNN's answer on unfamiliar
    // artwork. Only ensemble contested occupied tiles, never sample a neighbour.
    recheckAlignment(rgba, width, x0, y0, out, offset) {
        const side = TILE + 4;
        const tile = this.paddedTile ??= new Uint8ClampedArray(side * side * 4);
        for(let y = 0; y < side; y++) {
            const row = (y0 + Math.min(TILE - 1, Math.max(0, y - 2))) * width + x0;
            for(let x = 0; x < side; x++) {
                const src = (row + Math.min(TILE - 1, Math.max(0, x - 2))) * 4, dst = (y * side + x) * 4;
                tile[dst] = rgba[src]; tile[dst + 1] = rgba[src + 1]; tile[dst + 2] = rgba[src + 2];
            }
        }
        for(const y of [0, 4]) for(const x of [1, 3]) {
            this.classifyAt(tile, side, x, y, this.mirrored, 0, x === 3);
            for(let k = 0; k < this.numClasses; k++) out[offset + k] += this.mirrored[k];
        }
        for(let k = 0; k < this.numClasses; k++) out[offset + k] /= 5;
    }

    run(out, outOffset) {
        if(this.kernels) this.runWasm();
        else this.runJs();
        return this.head(out, outOffset);
    }

    runWasm() {
        const { conv, dense } = this.kernels, convs = this.convs, fc1 = this.fcs[0];
        for(let li = 0; li < convs.length; li++) {
            const l = convs[li], next = convs[li + 1];
            conv(l.ptr.input, l.inPad, l.cin, l.k, l.stride, l.outSize, l.out, l.ptr.w, l.ptr.b,
                next ? next.ptr.input : this.ptr.flat, next ? next.pad : 0, next ? next.inPad : l.outSize);
        }
        dense(this.ptr.flat, fc1.in, fc1.out, fc1.ptr.w, fc1.ptr.b, this.ptr.hidden);
    }

    runJs() {
        const convs = this.convs, acc = this.acc;
        for(let li = 0; li < convs.length; li++) {
            const { out: cout, cin, k, stride, inPad, outSize, w, b, input } = convs[li];
            const next = convs[li + 1];
            const dst = next ? next.input : this.flat;
            const dstPad = next ? next.pad : 0;
            const dstP = next ? next.inPad : outSize;
            const rowStride = inPad * cin;
            for(let oy = 0; oy < outSize; oy++) {
                for(let ox = 0; ox < outSize; ox++) {
                    for(let oc = 0; oc < cout; oc++) acc[oc] = b[oc];
                    let wi = 0;
                    for(let ky = 0; ky < k; ky++) {
                        const rowBase = (oy * stride + ky) * rowStride + ox * stride * cin;
                        for(let kx = 0; kx < k; kx++) {
                            const pixBase = rowBase + kx * cin;
                            for(let ic = 0; ic < cin; ic++, wi += cout) {
                                const v = input[pixBase + ic];
                                if(v === 0) continue;
                                for(let oc = 0; oc < cout; oc++) acc[oc] += w[wi + oc] * v;
                            }
                        }
                    }
                    let d = ((oy + dstPad) * dstP + ox + dstPad) * cout;
                    for(let oc = 0; oc < cout; oc++, d++) dst[d] = acc[oc] > 0 ? acc[oc] : 0;
                }
            }
        }

        const fc1 = this.fcs[0];
        const h = this.hidden, f = this.flat, n1 = fc1.out, w1 = fc1.w;
        for(let o = 0; o < n1; o++) h[o] = fc1.b[o];
        for(let i = 0; i < fc1.in; i++) {
            const v = f[i];
            if(v === 0) continue;
            const base = i * n1;
            for(let o = 0; o < n1; o++) h[o] += w1[base + o] * v;
        }
        for(let o = 0; o < n1; o++) if(h[o] < 0) h[o] = 0;
    }

    head(out, outOffset) {
        const fc2 = this.fcs[1], h = this.hidden;
        let max = -Infinity;
        for(let o = 0; o < fc2.out; o++) {
            let s = fc2.b[o];
            const wo = o * fc2.in;
            for(let i = 0; i < fc2.in; i++) s += fc2.w[wo + i] * h[i];
            out[outOffset + o] = s;
            if(s > max) max = s;
        }
        let sum = 0;
        for(let o = 0; o < fc2.out; o++) sum += (out[outOffset + o] = Math.exp(out[outOffset + o] - max));
        for(let o = 0; o < fc2.out; o++) out[outOffset + o] /= sum;
        return out;
    }
}
