import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';

const workerSource = readFileSync(new URL('../app/assets/engines/Maia3/maiaWorker.js', import.meta.url), 'utf8');
const tensorSource = readFileSync(new URL('../app/assets/engines/Maia3/tensor.js', import.meta.url), 'utf8');

function extractFunction(source, name) {
    const start = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source)?.index;
    assert.notEqual(start, undefined, name);
    const end = source.indexOf('\n}', start);
    assert.ok(end > start);
    return source.slice(start, end + 2);
}

const VALID_SESSION = {
    inputNames: ['tokens', 'elo_self', 'elo_oppo'],
    outputNames: ['logits_move', 'logits_value'],
    inputMetadata: [{ name: 'tokens', isTensor: true, type: 'float32', shape: [1, 64, 96] }]
};

function createInitSessionHarness({ provider = 'wasm', createImpl, upcastImpl } = {}) {
    const fn = new Function('provider', 'createImpl', 'upcastImpl', `
        let session = null;
        let tokenChannels;
        const ort = {
            env: { wasm: { numThreads: 0 } },
            InferenceSession: { create: createImpl }
        };
        const float32Maia3 = upcastImpl;
        ${extractFunction(workerSource, 'initSession')}
        return {
            initSession,
            state: () => ({ session, tokenChannels, numThreads: ort.env.wasm.numThreads })
        };
    `);
    return fn(provider, createImpl, upcastImpl);
}

test('initSession succeeds directly on WASM without calling float32Maia3 when kernels are supported', async () => {
    const raw = new Uint8Array([1, 2, 3, 4]).buffer;
    let upcastCalls = 0;
    let createCalls = 0;

    const h = createInitSessionHarness({
        provider: 'wasm',
        createImpl: async (buf, opts) => {
            createCalls++;
            assert.deepEqual(opts, { executionProviders: ['wasm'] });
            assert.equal(buf, raw);
            return VALID_SESSION;
        },
        upcastImpl: bytes => {
            upcastCalls++;
            return bytes;
        }
    });

    await h.initSession(raw, false);
    assert.equal(createCalls, 1);
    assert.equal(upcastCalls, 0);
    assert.equal(h.state().tokenChannels, 96);
    assert.equal(h.state().numThreads, 1);
});

test('initSession retries WASM session creation after float32Maia3 upcast on FP16 kernel failure', async () => {
    const raw = new Uint8Array([10, 20, 30]).buffer;
    const upcasted = new Uint8Array([99, 98, 97]);
    let upcastCalls = 0;
    const seenBuffers = [];

    const h = createInitSessionHarness({
        provider: 'wasm',
        createImpl: async buf => {
            seenBuffers.push(buf);
            if(seenBuffers.length === 1) {
                throw new Error('Could not find an implementation for LayerNormalization(17) for float16');
            }
            return VALID_SESSION;
        },
        upcastImpl: bytes => {
            upcastCalls++;
            assert.deepEqual([...bytes], [10, 20, 30]);
            return upcasted;
        }
    });

    await h.initSession(raw, false);
    assert.equal(seenBuffers.length, 2);
    assert.equal(seenBuffers[0], raw);
    assert.equal(seenBuffers[1], upcasted);
    assert.equal(upcastCalls, 1);
    assert.equal(h.state().tokenChannels, 96);
});

test('initSession rethrows on webgpu failures and when WASM FP32 fallback also fails', async () => {
    const raw = new Uint8Array([1, 2]).buffer;

    let webgpuUpcasts = 0;
    const webgpuHarness = createInitSessionHarness({
        provider: 'webgpu',
        createImpl: async () => { throw new Error('WebGPU adapter lost'); },
        upcastImpl: bytes => { webgpuUpcasts++; return bytes; }
    });
    await assert.rejects(() => webgpuHarness.initSession(raw, false), /WebGPU adapter lost/);
    assert.equal(webgpuUpcasts, 0);

    const brokenWasm = createInitSessionHarness({
        provider: 'wasm',
        createImpl: async () => { throw new Error('Corrupt ONNX protobuf'); },
        upcastImpl: bytes => bytes
    });
    await assert.rejects(() => brokenWasm.initSession(raw, false), /Corrupt ONNX protobuf/);

    // If float32Maia3 itself rejects a corrupt buffer, preserve the original ORT error without retrying create.
    let corruptCreateCalls = 0;
    const corruptUpcast = createInitSessionHarness({
        provider: 'wasm',
        createImpl: async () => {
            corruptCreateCalls++;
            throw new Error('Corrupt ONNX protobuf');
        },
        upcastImpl: () => { throw new Error('Maia 3 model has no ONNX graph.'); }
    });
    await assert.rejects(() => corruptUpcast.initSession(raw, false), /Corrupt ONNX protobuf/);
    assert.equal(corruptCreateCalls, 1);
});

test('swapCastlingRights, mirrorFEN, and canonicalBoard preserve standard, asymmetric, Shredder-FEN, and empty castling rights', () => {
    const fn = new Function('Chess', `
        ${extractFunction(tensorSource, 'mirrorSquare')}
        ${extractFunction(tensorSource, 'swapColorsInRank')}
        ${extractFunction(tensorSource, 'swapCastlingRights')}
        ${extractFunction(tensorSource, 'mirrorFEN')}
        ${extractFunction(tensorSource, 'canonicalBoard')}
        return { swapCastlingRights, mirrorFEN, canonicalBoard };
    `);
    const { swapCastlingRights, mirrorFEN, canonicalBoard } = fn(Chess);

    assert.equal(swapCastlingRights('KQkq'), 'KQkq');
    assert.equal(swapCastlingRights('Kq'), 'Qk');
    assert.equal(swapCastlingRights('Qk'), 'Kq');
    assert.equal(swapCastlingRights('K'), 'k');
    assert.equal(swapCastlingRights('q'), 'Q');
    assert.equal(swapCastlingRights('AHah'), 'AHah');
    assert.equal(swapCastlingRights('Cg'), 'Gc');
    assert.equal(swapCastlingRights('-'), '-');
    assert.equal(swapCastlingRights(''), '-');
    assert.equal(swapCastlingRights(null), '-');

    const fen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b Kq - 0 1';
    const mirrored = mirrorFEN(fen);
    assert.equal(mirrored, 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w Qk - 0 1');
    assert.equal(mirrorFEN(mirrored), fen);

    // End-to-end check: mirrored Black-to-move board keeps queenside castling (q -> Q) and excludes kingside (K -> k).
    const canon = canonicalBoard(fen);
    const legalSan = canon.moves();
    assert.ok(legalSan.includes('O-O-O'));
    assert.ok(!legalSan.includes('O-O'));
});
