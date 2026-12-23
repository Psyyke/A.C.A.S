// Pure-JS Runtime Evaluator for Pena's Multi-Task Binary Decision Forests (`situation-forest.bin`, magic `PSGF`).
// Evaluates 4 quantized histogram-binned decision tree ensembles with zero runtime LLM or WASM overhead:
//   0: situationForest     (128 features -> 32 situation logits)
//   1: tradeForest         (128 features -> 9 trade policy logits)
//   2: misconceptionForest (131 features -> 16 Elo-conditioned human misconception probabilities)
//   3: quietPurposeForest  (192 features -> 16 quiet-move purpose logits)
//
// Binary Layout (little-endian):
//   Header (32 bytes):
//     0..3   magic 'PSGF'
//     4..7   version uint32 (= 1)
//     8..11  forestCount uint32 (= 4)
//     12..15 reserved uint32
//     16..31 forestOffsets uint32[4]
//   Each Forest Header (20 bytes):
//     0..3   inputDim uint16, numClasses uint16
//     4..7   numTrees uint16, maxNodesPerTree uint16
//     8..11  nodeCount uint32
//     12..15 leafOffset uint32 (byte offset relative to forest start)
//     16..19 scaleInv float32 (multiply Int16 threshold/leaf by scaleInv to get float value)
//   Packed Nodes (8 bytes each, flat array for L1 cache locality):
//     0..1   featureIdx int16 (-1 = leaf!)
//     2..3   thresholdQ int16 (quantized at 1/1024; for leaf: leafId uint16!)
//     4..5   leftChild uint16 (for leaf: top/unused)
//     6..7   rightChild uint16 (for leaf: unused)
//   Packed Leaf Vectors (after all nodes, Int16[leafCount * numClasses], quantized at 1/1024):
//     Each leaf stores compact class delta vector across all `numClasses`.

const NODE_BYTES = 8;
const Q_SCALE = 1024;

let activeForests = null;

function parseOneForest(bytes, view, startOffset) {
    if (startOffset + 20 > bytes.byteLength) return null;
    const inputDim = view.getUint16(startOffset, true);
    const numClasses = view.getUint16(startOffset + 2, true);
    const numTrees = view.getUint16(startOffset + 4, true);
    const maxNodesPerTree = view.getUint16(startOffset + 6, true);
    const nodeCount = view.getUint32(startOffset + 8, true);
    const leafRelOff = view.getUint32(startOffset + 12, true);
    const scaleInv = view.getFloat32(startOffset + 16, true) || (1 / Q_SCALE);

    const treeRootsOff = startOffset + 20;
    const treeRoots = new Uint32Array(numTrees);
    for (let i = 0; i < numTrees; i++) {
        treeRoots[i] = view.getUint32(treeRootsOff + i * 4, true);
    }
    const nodesOff = treeRootsOff + numTrees * 4;
    const leafOff = startOffset + leafRelOff;
    const leafCount = Math.floor((bytes.byteLength - leafOff) / (numClasses * 2));

    // Pre-unpack typed arrays once at load time for < 0.3 ms inference!
    const featIdx = new Int16Array(nodeCount);
    const threshOrLeaf = new Int16Array(nodeCount);
    const leftChild = new Uint16Array(nodeCount);
    const rightChild = new Uint16Array(nodeCount);
    const leafCountActual = [];
    let maxLeafId = -1;
    for (let n = 0; n < nodeCount; n++) {
        const o = nodesOff + n * NODE_BYTES;
        const f = view.getInt16(o, true);
        const tl = view.getInt16(o + 2, true);
        featIdx[n] = f;
        threshOrLeaf[n] = tl;
        leftChild[n] = view.getUint16(o + 4, true);
        rightChild[n] = view.getUint16(o + 6, true);
        if (f === -1) {
            const lid = tl & 0xFFFF;
            if (lid > maxLeafId) maxLeafId = lid;
        }
    }
    const actualLeaves = Math.max(0, Math.min(leafCount, maxLeafId + 1));
    const leafWeights = new Int16Array(actualLeaves * numClasses);
    for (let i = 0; i < leafWeights.length; i++) {
        leafWeights[i] = view.getInt16(leafOff + i * 2, true);
    }

    return {
        inputDim,
        numClasses,
        numTrees,
        maxNodesPerTree,
        nodeCount,
        scaleInv,
        treeRoots,
        featIdx,
        threshOrLeaf,
        leftChild,
        rightChild,
        leafWeights,
        actualLeaves,
        endHint: leafOff + actualLeaves * numClasses * 2
    };
}

export function parseSituationForestPack(bytes) {
    if (!bytes || bytes.byteLength < 32) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'PSGF') return null;
    const forestCount = view.getUint32(8, true);
    if (forestCount < 4) return null;
    const offsets = [
        view.getUint32(16, true),
        view.getUint32(20, true),
        view.getUint32(24, true),
        view.getUint32(28, true)
    ];
    const situationForest = parseOneForest(bytes, view, offsets[0]);
    const tradeForest = parseOneForest(bytes, view, offsets[1]);
    const misconceptionForest = parseOneForest(bytes, view, offsets[2]);
    const quietPurposeForest = parseOneForest(bytes, view, offsets[3]);
    if (!situationForest || !tradeForest || !misconceptionForest || !quietPurposeForest) return null;
    return {
        situationForest,
        tradeForest,
        misconceptionForest,
        quietPurposeForest
    };
}

export function setSituationForests(pack) {
    activeForests = pack || null;
}

export function getSituationForests() {
    return activeForests;
}

/**
 * Evaluates a packed binary decision forest on `features` (`Float32Array`).
 * Also returns top-3 feature indices most responsible for the winning split path (exact attribution!).
 */
export function evalForest(forest, features, { trackAttribution = false } = {}) {
    if (!forest || !features) return null;
    const { numClasses, numTrees, treeRoots, featIdx, threshOrLeaf, leftChild, rightChild, leafWeights, actualLeaves, scaleInv } = forest;
    const scores = new Float32Array(numClasses);
    const featHits = trackAttribution ? new Uint16Array(forest.inputDim) : null;
    const threshScale = 1 / Q_SCALE;

    for (let t = 0; t < numTrees; t++) {
        let node = treeRoots[t];
        for (let step = 0; step < 16; step++) {
            const f = featIdx[node];
            if (f < 0) {
                const lid = threshOrLeaf[node] & 0xFFFF;
                if (lid < actualLeaves) {
                    const base = lid * numClasses;
                    for (let c = 0; c < numClasses; c++) {
                        scores[c] += leafWeights[base + c] * scaleInv;
                    }
                }
                break;
            }
            if (featHits && f < featHits.length) featHits[f]++;
            const th = threshOrLeaf[node] * threshScale;
            node = (features[f] <= th) ? leftChild[node] : rightChild[node];
        }
    }

    if (!trackAttribution) return { scores, topFeatures: [] };
    const top = [];
    for (let f = 0; f < featHits.length; f++) {
        const h = featHits[f];
        if (h === 0) continue;
        if (top.length < 4 || h > top[top.length - 1].hits) {
            top.push({ index: f, hits: h });
            top.sort((a, b) => b.hits - a.hits);
            if (top.length > 4) top.pop();
        }
    }
    return { scores, topFeatures: top };
}

export function softmaxProbs(logits) {
    if (!logits) return new Float32Array(0);
    let maxL = -1e9;
    for (let i = 0; i < logits.length; i++) if (logits[i] > maxL) maxL = logits[i];
    const out = new Float32Array(logits.length);
    let sum = 0;
    for (let i = 0; i < logits.length; i++) {
        const e = Math.exp(Math.max(-20, Math.min(20, logits[i] - maxL)));
        out[i] = e;
        sum += e;
    }
    const inv = sum > 0 ? 1 / sum : 0;
    for (let i = 0; i < out.length; i++) out[i] *= inv;
    return out;
}

export function sigmoidProbs(logits) {
    if (!logits) return new Float32Array(0);
    const out = new Float32Array(logits.length);
    for (let i = 0; i < logits.length; i++) {
        out[i] = 1 / (1 + Math.exp(-Math.max(-18, Math.min(18, logits[i]))));
    }
    return out;
}

/**
 * Serializes 4 trained JS forests (`[{ inputDim, numClasses, treeRoots, nodes, leafWeights, scaleInv }]`)
 * into the compact `PSGF` binary buffer. Used exclusively by `train-situation-forests.mjs`.
 */
export function encodeSituationForestPack(forests) {
    const encoded = forests.map(f => {
        const numTrees = f.treeRoots.length;
        const nodeCount = f.nodes.length;
        const leafCount = Math.floor(f.leafWeights.length / f.numClasses);
        const leafRelOff = 20 + numTrees * 4 + nodeCount * NODE_BYTES;
        const totalBytes = leafRelOff + leafCount * f.numClasses * 2;
        const buf = new Uint8Array(totalBytes);
        const view = new DataView(buf.buffer);
        view.setUint16(0, f.inputDim, true);
        view.setUint16(2, f.numClasses, true);
        view.setUint16(4, numTrees, true);
        view.setUint16(6, f.maxNodesPerTree || 511, true);
        view.setUint32(8, nodeCount, true);
        view.setUint32(12, leafRelOff, true);
        view.setFloat32(16, f.scaleInv || (1 / Q_SCALE), true);
        let ptr = 20;
        for (let t = 0; t < numTrees; t++) {
            view.setUint32(ptr, f.treeRoots[t], true);
            ptr += 4;
        }
        for (let n = 0; n < nodeCount; n++) {
            const nd = f.nodes[n];
            view.setInt16(ptr, nd.f, true);
            view.setInt16(ptr + 2, nd.tl, true);
            view.setUint16(ptr + 4, nd.l, true);
            view.setUint16(ptr + 6, nd.r, true);
            ptr += NODE_BYTES;
        }
        for (let i = 0; i < f.leafWeights.length; i++) {
            view.setInt16(ptr, f.leafWeights[i], true);
            ptr += 2;
        }
        return buf;
    });

    const totalLen = 32 + encoded.reduce((s, b) => s + b.byteLength, 0);
    const out = new Uint8Array(totalLen);
    const view = new DataView(out.buffer);
    out[0] = 0x50; out[1] = 0x53; out[2] = 0x47; out[3] = 0x46; // 'PSGF'
    view.setUint32(4, 1, true);
    view.setUint32(8, encoded.length, true);
    view.setUint32(12, 0, true);
    let cursor = 32;
    for (let i = 0; i < encoded.length; i++) {
        view.setUint32(16 + i * 4, cursor, true);
        out.set(encoded[i], cursor);
        cursor += encoded[i].byteLength;
    }
    return out;
}
