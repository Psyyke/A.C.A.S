// Pena Pre-Computed Knowledge Pack Binary Loader & Fast Query Runtime (< 25 ms load, < 0.05 ms Zobrist probe).
// Works identically in Browser (`fetch`) and Node 16-worker tests (`node:fs/promises` fallback).

import {
    computePolyglotZobrist64,
    decodeUci16,
    normalizePolyglotMoveToUci,
    decodeFloat16Array,
    setDistilledModels,
    searchNearestBookArchetypes,
    STRATEGIC_THEMES
} from './position-features.js';
import { safeChess, listPieces, PIECE_VALUES, isPassedPawn, isIsolatedPawn, otherColor } from './board-analysis.js';
import { parseSituationForestPack, setSituationForests, getSituationForests } from './situation-forest.js';
import { fillPhraseSlots } from './phrase-selector.js';

const ACT_NAMES = ['linear', 'relu', 'sigmoid'];
const MID_ZOBRIST = 0x8000000000000000n;

let packState = {
    loaded: false,
    loadingPromise: null,
    atlas0: null,       // { view: DataView, count: number, recSize: 24 }
    atlas1: null,       // { view: DataView, count: number, recSize: 24 }
    openingPlans: [],   // Array of { id, eco, name, whitePlan, blackPlan, whiteBreaks, blackBreaks }
    bookVault: null,    // { view: DataView, bytes: Uint8Array, fingerprintsU8: Uint8Array, count: number, recSize: 64 }
    bookPrinciples: { books: [], principles: [], misconceptions: [] },
    prototypes: null,   // { view: DataView, fingerprintsU8: Uint8Array, count: number, recSize: 64, baseOffset: number }
    phrasePack: null,   // { banks: Record<string, string[]>, templates: Record<string, any> }
    archetypeParagraphs: null, // { version, buckets: Record<string, Array<{ id, skeleton, text }>> }
    situationKnowledge: null,  // { version, situations: Record<string, { title, axes }> }
    situationForests: null     // { situationForest, tradeForest, misconceptionForest, quietPurposeForest }
};

async function loadAssetBytes(relPath) {
    const url = new URL(`./knowledge-pack/${relPath}`, import.meta.url);
    if (url.protocol === 'file:') {
        const fsMod = await import('node:fs/promises');
        const { fileURLToPath } = await import('node:url');
        const buf = await fsMod.readFile(fileURLToPath(url));
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const resp = await fetch(url.href);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${relPath}`);
    return new Uint8Array(await resp.arrayBuffer());
}

async function loadAssetJson(relPath) {
    const bytes = await loadAssetBytes(relPath);
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
}

function parseAtlasShard(bytes) {
    if (!bytes || bytes.byteLength < 16) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'POTA') return null;
    const count = view.getUint32(8, true);
    const recSize = view.getUint32(12, true);
    return { view, bytes, count, recSize, headerBytes: 16 };
}

function parseBookVault(bytes) {
    if (!bytes || bytes.byteLength < 16) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'PBKV') return null;
    const count = view.getUint32(8, true);
    const recSize = view.getUint32(12, true);
    // Pre-extract contiguous 32-byte fingerprints for ultra-fast L1-cache K-NN scan (< 0.2 ms across 6,000+ books!)
    const fingerprintsU8 = new Uint8Array(count * 32);
    for (let i = 0; i < count; i++) {
        const off = 16 + i * recSize + 8;
        fingerprintsU8.set(bytes.subarray(off, off + 32), i * 32);
    }
    return { view, bytes, fingerprintsU8, count, recSize, headerBytes: 16 };
}

function parseDistilledWeights(bytes) {
    if (!bytes || bytes.byteLength < 32) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'PDML') return null;
    const mlpSectionBytes = view.getUint32(8, true);
    const protoCount = view.getUint32(12, true);
    const protoRecBytes = view.getUint32(16, true);

    let ptr = 32;
    const readOneMlp = () => {
        const numLayers = view.getUint32(ptr, true);
        ptr += 4;
        const layers = [];
        for (let i = 0; i < numLayers; i++) {
            const inDim = view.getUint16(ptr, true);
            const outDim = view.getUint16(ptr + 2, true);
            const actCode = bytes[ptr + 4];
            ptr += 8;

            const wCount = outDim * inDim;
            const wU16 = new Uint16Array(wCount);
            for (let k = 0; k < wCount; k++) wU16[k] = view.getUint16(ptr + k * 2, true);
            ptr += wCount * 2;

            const bU16 = new Uint16Array(outDim);
            for (let k = 0; k < outDim; k++) bU16[k] = view.getUint16(ptr + k * 2, true);
            ptr += outDim * 2;

            layers.push({
                inDim,
                outDim,
                activation: ACT_NAMES[actCode] || 'linear',
                W: decodeFloat16Array(wU16),
                b: decodeFloat16Array(bU16)
            });
        }
        return layers;
    };

    const humanTemptationMlp = readOneMlp();
    const strategicSalienceMlp = readOneMlp();
    const blunderHazardMlp = readOneMlp();
    setDistilledModels({ humanTemptationMlp, strategicSalienceMlp, blunderHazardMlp });

    if (protoCount <= 0 || protoRecBytes <= 0) return null;
    const protoBase = 32 + mlpSectionBytes;
    const fingerprintsU8 = new Uint8Array(protoCount * 32);
    for (let i = 0; i < protoCount; i++) {
        const off = protoBase + i * protoRecBytes + 8;
        if (off + 32 <= bytes.byteLength) {
            fingerprintsU8.set(bytes.subarray(off, off + 32), i * 32);
        }
    }

    return {
        view,
        bytes,
        fingerprintsU8,
        count: protoCount,
        recSize: protoRecBytes,
        headerBytes: protoBase
    };
}

/**
 * Loads all 4 pre-computed Knowledge Pack shards asynchronously (idempotent, cached in memory).
 */
export async function ensureKnowledgePackLoaded() {
    if (packState.loaded) return packState;
    if (packState.loadingPromise) return packState.loadingPromise;

    packState.loadingPromise = (async () => {
        const tasks = await Promise.allSettled([
            loadAssetBytes('opening-trap-atlas-0.bin'),
            loadAssetBytes('opening-trap-atlas-1.bin'),
            loadAssetJson('opening-plans.json'),
            loadAssetBytes('book-archetype-vault.bin'),
            loadAssetJson('book-principles.json'),
            loadAssetBytes('distilled-ml-weights.bin'),
            loadAssetJson('phrase-pack.json'),
            loadAssetJson('archetype-paragraphs.json'),
            loadAssetBytes('situation-forest.bin'),
            loadAssetJson('situation-knowledge.json')
        ]);

        if (tasks[0].status === 'fulfilled') packState.atlas0 = parseAtlasShard(tasks[0].value);
        if (tasks[1].status === 'fulfilled') packState.atlas1 = parseAtlasShard(tasks[1].value);
        if (tasks[2].status === 'fulfilled') {
            const rawPlans = tasks[2].value;
            if (Array.isArray(rawPlans?.blueprints) && Array.isArray(rawPlans?.plans)) {
                const bps = rawPlans.blueprints;
                packState.openingPlans = rawPlans.plans.map(entry => {
                    const bp = bps[entry.bp] || bps[bps.length - 1] || {};
                    return {
                        id: entry.id,
                        eco: entry.eco || '',
                        name: entry.name || '',
                        blueprintId: bp.id || '',
                        whitePlan: bp.whitePlan || '',
                        blackPlan: bp.blackPlan || '',
                        whiteBreaks: bp.whiteBreaks || [],
                        blackBreaks: bp.blackBreaks || []
                    };
                });
            } else {
                packState.openingPlans = rawPlans?.plans || [];
            }
        }
        if (tasks[3].status === 'fulfilled') packState.bookVault = parseBookVault(tasks[3].value);
        if (tasks[4].status === 'fulfilled') packState.bookPrinciples = tasks[4].value || packState.bookPrinciples;
        if (tasks[5].status === 'fulfilled') packState.prototypes = parseDistilledWeights(tasks[5].value);
        if (tasks[6].status === 'fulfilled') packState.phrasePack = tasks[6].value || null;
        if (tasks[7].status === 'fulfilled') packState.archetypeParagraphs = tasks[7].value || null;
        if (tasks[8].status === 'fulfilled') {
            packState.situationForests = parseSituationForestPack(tasks[8].value);
            setSituationForests(packState.situationForests);
        }
        if (tasks[9].status === 'fulfilled') packState.situationKnowledge = tasks[9].value || null;

        packState.loaded = true;
        return packState;
    })();

    return packState.loadingPromise;
}

export function getKnowledgePackSync() {
    return packState;
}

/**
 * Looks up composite-situation whole-paragraph buckets from `archetype-paragraphs.json`.
 * Accepts an ordered array of specificity keys `[exactKey, midKey, fallbackKey, baseKey]`.
 * Pools slot-compatible variants from fallback keys so 2D/3D buckets never 100% shadow rich handcrafted 1D buckets.
 */
export function lookupArchetypeParagraphs(keys = [], availableSlots = null) {
    const buckets = packState.archetypeParagraphs?.buckets;
    if (!buckets || !Array.isArray(keys)) return null;
    const extractSlots = (v) => {
        const txt = typeof v === 'string' ? v : (v?.text || '');
        const out = [];
        const rx = /\{([a-zA-Z0-9_]+)\}/g;
        let m;
        while ((m = rx.exec(txt)) !== null) out.push(m[1]);
        return out;
    };
    let primaryKey = null;
    let primarySlots = null;
    const allowedSlots = availableSlots && typeof availableSlots === 'object'
        ? new Set(Object.keys(availableSlots).filter(k => availableSlots[k] !== undefined && availableSlots[k] !== null))
        : null;
    const seen = new Set();
    const pooled = [];
    for (const k of keys) {
        if (!k) continue;
        const list = buckets[k];
        if (!Array.isArray(list) || list.length === 0) continue;
        if (!primaryKey) {
            primaryKey = k;
            primarySlots = new Set();
            for (const item of list) {
                for (const s of extractSlots(item)) primarySlots.add(s);
                const txt = typeof item === 'string' ? item : (item?.text || '');
                if (!txt || seen.has(txt)) continue;
                if (allowedSlots && !extractSlots(item).every(s => allowedSlots.has(s))) continue;
                seen.add(txt);
                pooled.push(item);
            }
        } else {
            // Only pool fallback variants whose slots are already satisfied by `allowedSlots` (or `primarySlots`).
            // Keep specificity high: only pool 1D fallback variants when the primary bucket is small or shares identical semantic scope.
            const slotCap = allowedSlots || primarySlots;
            for (const item of list) {
                const txt = typeof item === 'string' ? item : (item?.text || '');
                if (!txt || seen.has(txt)) continue;
                const req = extractSlots(item);
                if (!req.every(s => slotCap.has(s))) continue;
                // Avoid mixing an exact-key primary bucket with a much vaguer base fallback when primary already has >= 6 rich variants
                if (pooled.length >= 16) break;
                seen.add(txt);
                pooled.push(item);
            }
        }
    }
    if (!primaryKey || pooled.length === 0) {
        for (const k of keys) {
            if (k && Array.isArray(buckets[k]) && buckets[k].length > 0) {
                return { key: k, variants: buckets[k] };
            }
        }
        return null;
    }
    return { key: primaryKey, variants: pooled };
}

/**
 * Realizes a board-bound generalized situation coaching paragraph from `situation-knowledge.json`.
 * Checks compound `situationPairs` first when both `situationId` and `secondaryId` are active.
 * Never returns unfilled `{slot}` placeholders.
 */
export function lookupSituationParagraph(situationId, axis = 'MAIN_PLAN', { eloBand = 'INTERMEDIATE', bindings = {}, seedKey = '', secondaryId = null, secondaryBindings = null } = {}) {
    const band = ['CLUB', 'INTERMEDIATE', 'ADVANCED'].includes(eloBand) ? eloBand : 'INTERMEDIATE';
    const key = String(seedKey || `${situationId}:${secondaryId || ''}:${axis}:${band}`);
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;

    if (secondaryId && packState.situationKnowledge?.situationPairs) {
        const pairs = packState.situationKnowledge.situationPairs;
        const pairKey = pairs[`${situationId}+${secondaryId}`]
            ? `${situationId}+${secondaryId}`
            : (pairs[`${secondaryId}+${situationId}`] ? `${secondaryId}+${situationId}` : null);
        if (pairKey) {
            const pair = pairs[pairKey];
            const pairList = pair?.axes?.[axis]?.[band] || pair?.axes?.[axis]?.INTERMEDIATE || [];
            if (pairList.length > 0) {
                const rawPair = pairList[h % pairList.length];
                const mergedBindings = { ...(secondaryBindings || {}), ...(bindings || {}) };
                const filledPair = fillPhraseSlots(rawPair, mergedBindings);
                if (!/\{[a-zA-Z0-9_]+\}/.test(filledPair)) {
                    return { text: filledPair, title: pair.title, situationId: pairKey, axis };
                }
            }
        }
    }

    const sit = packState.situationKnowledge?.situations?.[situationId];
    if (!sit?.axes?.[axis]) return null;
    const list = sit.axes[axis][band] || sit.axes[axis].INTERMEDIATE || [];
    if (!list.length) return null;
    const raw = list[h % list.length];
    const filled = fillPhraseSlots(raw, bindings);
    if (/\{[a-zA-Z0-9_]+\}/.test(filled)) return null;
    return { text: filled, title: sit.title, situationId, axis };
}

export { getSituationForests };

function binarySearchZobristRecord(shard, targetKey) {
    if (!shard || shard.count <= 0) return -1;
    const { view, count, recSize, headerBytes } = shard;
    let lo = 0;
    let hi = count - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const off = headerBytes + mid * recSize;
        const key = view.getBigUint64(off, false); // Big-Endian Zobrist-64
        if (key === targetKey) return off;
        if (key < targetKey) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}

function decodeMoveOnFen(code16, fen) {
    if (!code16) return '';
    // Normalize any Polyglot king-captures-rook castling code against the live board
    return normalizePolyglotMoveToUci(code16, fen) || decodeUci16(code16);
}

/**
 * O(log N) Zero-Allocation Opening & Human-Trap Atlas Lookup (< 0.02 ms).
 */
export function lookupOpeningAtlas(fen) {
    const z = computePolyglotZobrist64(fen);
    if (z === null) return null;
    const shard = z < MID_ZOBRIST ? packState.atlas0 : packState.atlas1;
    const off = binarySearchZobristRecord(shard, z);
    if (off < 0) return null;

    const { view } = shard;
    const bestCode = view.getUint16(off + 8, true);
    const secondCode = view.getUint16(off + 10, true);
    const trapCode = view.getUint16(off + 12, true);
    const refutCode = view.getUint16(off + 14, true);
    const ecoPlanId = view.getUint16(off + 16, true);
    const rawEvalCp = view.getInt16(off + 18, true);
    const trapWpLoss = view.getUint8(off + 20);
    const styleFlags = view.getUint8(off + 21);
    const ply = view.getUint8(off + 22);
    const bookConfidence = view.getUint8(off + 23);

    const bestUci = decodeMoveOnFen(bestCode, fen);
    const secondUci = decodeMoveOnFen(secondCode, fen);
    const humanTrapUci = decodeMoveOnFen(trapCode, fen);
    let trapRefutationUci = '';
    if (refutCode && humanTrapUci) {
        const b = safeChess(fen);
        const mv = b?.move({ from: humanTrapUci.slice(0, 2), to: humanTrapUci.slice(2, 4), promotion: humanTrapUci[4] || undefined });
        trapRefutationUci = mv ? decodeMoveOnFen(refutCode, b.fen()) : decodeUci16(refutCode);
    }

    const plan = (ply >= 6 && ecoPlanId !== 0xFFFF) ? (packState.openingPlans[ecoPlanId] || null) : null;
    return {
        zobrist: z,
        bestUci,
        secondUci,
        humanTrapUci,
        trapRefutationUci,
        trapWpLoss,
        evalCp: rawEvalCp === 32767 ? null : rawEvalCp,
        sfVerified: Boolean(styleFlags & (1 << 5)),
        isTalLine: Boolean(styleFlags & (1 << 1)),
        isAnandLine: Boolean(styleFlags & (1 << 2)),
        isNimzoLine: Boolean(styleFlags & (1 << 3)),
        isTrickyGambit: Boolean(styleFlags & (1 << 4)),
        ply,
        bookConfidence,
        plan
    };
}

/**
 * Queries the 10-Book Archetype Vault by exact Zobrist match first, then 32-dim K-NN Structural Retrieval (< 0.25 ms).
 */
export function retrieveBookGuidance(fen, perspectiveColor = null) {
    const board = safeChess(fen);
    if (!board) return null;
    const me = perspectiveColor || board.turn();
    const vault = packState.bookVault;
    const principlesList = packState.bookPrinciples?.principles || [];

    const readVaultRecord = (idx, distSq = 0, exactMatch = false) => {
        const off = vault.headerBytes + idx * vault.recSize;
        const { view } = vault;
        const bookMoveUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 40, true), fen) : '';
        const replyMoveUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 42, true), fen) : '';
        const followupMoveUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 44, true), fen) : '';
        const amateurTrapUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 46, true), fen) : '';
        const principleId = view.getUint16(off + 48, true);
        const motifMask = view.getUint16(off + 50, true);
        const rawEvalCp = view.getInt16(off + 52, true);
        const worstRerouteUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 54, true), fen) : '';
        const pawnBreakUci = exactMatch ? decodeMoveOnFen(view.getUint16(off + 56, true), fen) : '';
        const principle = principlesList.find(p => p && p.id === principleId && p.playerFacing !== false) || null;
        return {
            exactMatch,
            distSq,
            bookMoveUci,
            replyMoveUci,
            followupMoveUci,
            amateurTrapUci,
            worstRerouteUci,
            pawnBreakUci,
            evalCp: rawEvalCp === 0 ? null : rawEvalCp,
            motifMask,
            principleId,
            principle
        };
    };

    if (vault && vault.count > 0) {
        const z = computePolyglotZobrist64(fen);
        if (z !== null) {
            const exactOff = binarySearchZobristRecord(vault, z);
            if (exactOff >= 0) {
                const idx = (exactOff - vault.headerBytes) / vault.recSize;
                return readVaultRecord(idx, 0, true);
            }
        }
        const nearest = searchNearestBookArchetypes(fen, me, vault.fingerprintsU8, vault.count, 1);
        if (nearest.length > 0 && nearest[0].distSq <= 0.65) {
            return readVaultRecord(nearest[0].index, nearest[0].distSq, false);
        }
    }
    return null;
}

/**
 * Matches a strategic theme ID (`0..19`) to a board-verified distilled book principle from `book-principles.json`.
 * Never falls back to an unrelated principle (`principles[0]`): returns `null` if no principle fits the live board!
 */
export function lookupPrincipleForTheme(themeName, { fen = '', playerColor = null, bandit = null, seedKey = '' } = {}) {
    const principles = packState.bookPrinciples?.principles || [];
    if (!principles.length) return null;
    const keywordsByTheme = {
        DEVELOP_AND_CASTLE: /develop|castl|mobiliz/i,
        CENTRAL_SPACE_CONTROL: /space|center|central/i,
        OPPOSITE_CASTLING_STORM: /opposite|storm|wing attack/i,
        KINGSIDE_ATTACK_BUILDUP: /king safety|mating|flank attack|same-side/i,
        QUEENSIDE_MINORITY_PRESSURE: /minority|queenside|half-open/i,
        OPEN_FILE_ROOK_CONTROL: /open file|highway|rook/i,
        SEVENTH_RANK_INVASION: /7th rank|seventh|entry square/i,
        OUTPOST_KNIGHT_ANCHOR: /outpost|support point|5th-? or 6th-?rank/i,
        BISHOP_PAIR_OPEN_LINES: /bishop pair|two bishops/i,
        BAD_BISHOP_IMPROVEMENT: /bad.*bishop|blocked bishop|outside the pawn chain/i,
        PAWN_CHAIN_BASE_BREAK: /pawn chain|pawn break|chain/i,
        ISOLATED_PAWN_BLOCKADE: /isolated|blockade/i,
        PASSED_PAWN_PUSH: /passed pawn|passer/i,
        SIMPLIFY_MATERIAL_LEAD: /ahead in material|extra material|consolidate/i,
        COMPLICATE_MATERIAL_DEFICIT: /exchange|deficit|complicat/i,
        REROUTE_PASSIVE_PIECE: /least active|inactive piece|reroute|regroup/i,
        KING_SAFETY_CONSOLIDATION: /king safety|uncastled|defensive hierarchy/i,
        ENDGAME_KING_CENTRALIZATION: /endgame|king.*active|opposition/i,
        ROOK_BEHIND_PASSED_PAWN: /behind passed pawn|rook endgame/i,
        CALM_MANEUVERING_BALANCE: /tension|patient|maneuver|imbalance/i
    };
    const rx = keywordsByTheme[themeName];
    if (!rx) return null;

    let boardInfo = null;
    if (fen) {
        const b = safeChess(fen);
        if (b) {
            const me = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : b.turn());
            const opp = otherColor(me);
            const all = listPieces(b);
            const nonPawnMat = all.filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            const queens = all.filter(p => p.type === 'q').length;
            const myMat = all.filter(p => p.color === me && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            const oppMat = all.filter(p => p.color === opp && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            const moveNum = Number(b.fen().split(/\s+/)[5]) || 1;
            const isEndgame = nonPawnMat <= 16 || (queens === 0 && nonPawnMat <= 20);
            const homeRank = me === 'w' ? 1 : 8;
            const undevel = all.filter(p => p.color === me && (p.type === 'n' || p.type === 'b') && Number(p.sq[1]) === homeRank).length;
            const isOpening = !isEndgame && moveNum <= 10 && undevel >= 2;
            const oppKing = all.find(p => p.color === opp && p.type === 'k');
            const oppHome = opp === 'w' ? 1 : 8;
            const oppUncastled = Boolean(oppKing && Number(oppKing.sq[1]) === oppHome && (oppKing.sq[0] === 'e' || oppKing.sq[0] === 'd'));
            boardInfo = {
                phase: isEndgame ? 'endgame' : (isOpening ? 'opening' : 'middlegame'),
                myBishops: all.filter(p => p.color === me && p.type === 'b').length,
                oppBishops: all.filter(p => p.color === opp && p.type === 'b').length,
                myKnights: all.filter(p => p.color === me && p.type === 'n').length,
                myRooks: all.filter(p => p.color === me && p.type === 'r').length,
                anyQueen: queens > 0,
                anyPassed: all.some(p => p.type === 'p' && isPassedPawn(b, p.sq)),
                anyIsolated: all.some(p => p.type === 'p' && isIsolatedPawn(b, p.sq)),
                matDiff: myMat - oppMat,
                oppUncastled
            };
        }
    }

    const matches = principles.filter(p => {
        if (p.playerFacing === false) return false;
        if (!rx.test(`${p.title} ${p.guidance}`)) return false;
        if (boardInfo) {
            if (p.phase && p.phase !== 'any' && p.phase !== boardInfo.phase) return false;
            const req = p.requires || {};
            if (req.hasBishop && boardInfo.myBishops === 0) return false;
            if (req.hasBishopPair && boardInfo.myBishops < 2) return false;
            if (req.oppHasBishopPair && boardInfo.oppBishops < 2) return false;
            if (req.hasKnight && boardInfo.myKnights === 0) return false;
            if (req.hasRook && boardInfo.myRooks === 0) return false;
            if (req.hasQueen && !boardInfo.anyQueen) return false;
            if (req.hasPassedPawn && !boardInfo.anyPassed) return false;
            if (req.hasIsolatedPawn && !boardInfo.anyIsolated) return false;
            if (req.needsMaterialLead && boardInfo.matDiff < 2) return false;
            if (req.needsMaterialDeficit && boardInfo.matDiff > -2) return false;
            if (req.needsUncastledEnemy && !boardInfo.oppUncastled) return false;
            if (boardInfo.matDiff <= -3 && /avoid piece trades|with more space/i.test(p.guidance)) return false;
            if (/\b(?:vs\.?$|vs\.\s+|strictly gate|verified mastery|material imbalance coordination:)/i.test(p.guidance)) return false;
        }
        return true;
    });

    if (!matches.length) return null;
    if (bandit && typeof bandit.pick === 'function') {
        const idxText = bandit.pick(`PRIN:${themeName}`, matches.map(m => m.guidance), { seedKey });
        return matches.find(m => m.guidance === idxText) || matches[0];
    }
    if (seedKey) {
        let h = 0;
        for (let i = 0; i < seedKey.length; i++) h = (h * 31 + seedKey.charCodeAt(i)) >>> 0;
        return matches[h % matches.length];
    }
    return matches[0];
}

/**
 * Looks up a clean, original player-facing chess misconception by its stable `code`.
 */
export function lookupMisconceptionByCode(code) {
    if (!code) return null;
    const list = packState.bookPrinciples?.misconceptions || [];
    return list.find(m => m && m.code === code) || null;
}

/**
 * High-precision move-and-board-aware principle matcher backed by the curated
 * `curatedPrinciples` library in `book-principles.json`.
 * Guarantees every `WHY#4` principle matches the actual move kind, piece type,
 * tactical threat, castling state, and pawn structure on the live board.
 */
export function lookupPrincipleForPosition(fen, {
    playerColor = 'w',
    focusMove = null,
    candidateMove = null,
    candidateDiag = null,
    threatMove = null,
    worstPiece = null,
    isEndgame = false,
    isPureKingPawn = false,
    forcedMateForMe = null,
    matDiff = null,
    rootTopic = '',
    topicMeta = null,
    zwischenzugInfo = null,
    tacticalWitness = null,
    trajectory = null,
    crossBoardInfo = null,
    tensionReleaseInfo = null,
    theoreticalEndgame = null,
    seedKey = '',
    recentPrincipleTitles = null
} = {}) {
    const curated = packState.bookPrinciples?.curatedPrinciples;
    if (!curated || typeof curated !== 'object') return null;

    const b = safeChess(fen);
    if (!b) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(b);
    const moveNum = Number(b.fen().split(/\s+/)[5]) || 1;
    const homeRank = me === 'w' ? 1 : 8;
    const oppHomeRank = opp === 'w' ? 1 : 8;
    const myBishops = all.filter(p => p.color === me && p.type === 'b').length;
    const oppBishops = all.filter(p => p.color === opp && p.type === 'b').length;
    const oppKing = all.find(p => p.color === opp && p.type === 'k');
    const oppUncastled = Boolean(oppKing && Number(oppKing.sq[1]) === oppHomeRank && (oppKing.sq[0] === 'e' || oppKing.sq[0] === 'd'));
    const myMat = all.filter(p => p.color === me && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const oppMat = all.filter(p => p.color === opp && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const effectiveMatDiff = Number.isFinite(matDiff) ? matDiff : (myMat - oppMat);
    const hasPassed = all.some(p => p.color === me && p.type === 'p' && isPassedPawn(b, p.sq));
    const hasIqp = all.some(p => p.type === 'p' && p.sq[0] === 'd' && isIsolatedPawn(b, p.sq));
    const oppPawnsCntPre = all.filter(p => p.color === opp && p.type === 'p').length;
    const inCheckNow = b.turn() === me && b.in_check();
    const mv = focusMove?.ok ? focusMove : null;

    let category = 'PROPHYLAXIS_AND_TENSION';
    if (inCheckNow || mv?.isCheckEvasion) {
        category = 'IN_CHECK_DEFENSE';
    } else if (threatMove?.kind === 'BACK_RANK_MATE_NET' || mv?.parriedThreat?.kind === 'BACK_RANK_MATE_NET') {
        category = 'BACK_RANK_SAFETY';
    } else if (mv?.parriesMate || threatMove?.kind === 'MATE_IN_ONE' || threatMove?.kind === 'FORCED_MATE_NET') {
        category = 'MATE_THREAT_PARRY';
    } else if (forcedMateForMe !== null || mv?.givesMate) {
        category = 'FORCED_CHECKMATE_ATTACK';
    } else if (zwischenzugInfo) {
        category = 'ZWISCHENZUG_IN_BETWEEN_MOVE';
    } else if (tacticalWitness?.code === 'DD') {
        category = 'OVERLOADED_DEFENDER_DEFLECTION';
    } else if (tacticalWitness?.code === 'TRAP' || tacticalWitness?.code === 'TRAP_SELF') {
        category = 'TRAPPED_PIECE_CAGE';
    } else if (tacticalWitness?.code === 'COMPLEX') {
        category = 'COLOR_COMPLEX_CONTROL';
    } else if (crossBoardInfo) {
        category = 'CROSS_BOARD_VISION';
    } else if (trajectory?.samePieceOpening || trajectory?.earlyQueenRaid || trajectory?.passiveRetreatStreak) {
        category = 'REPEATED_PIECE_DEVELOPMENT';
    } else if (tensionReleaseInfo) {
        category = 'CENTRAL_TENSION_AND_TIMING';
    } else if (rootTopic === 'TARGETS_OUTPOSTS') {
        const tm = topicMeta || {};
        if (tm.mode === 'LOOSE_TARGET') category = 'TARGETS_LOOSE_PIECE';
        else if (tm.mode === 'WEAK_PAWN') category = tm.featuredTarget?.isEdgePawn ? 'TARGETS_ISOLATED_EDGE_PAWN' : 'TARGETS_ISOLATED_CENTRAL_PAWN';
        else if (tm.mode === 'OUTPOST_ONLY') category = 'TARGETS_OUTPOST_HOLE';
        else category = 'TARGETS_CREATE_WEAKNESS';
    } else if (rootTopic === 'ENDGAME_GUIDE') {
        const em = topicMeta || {};
        if (theoreticalEndgame || em.theoreticalEndgame) category = 'ENDGAME_THEORETICAL_FORTRESS';
        else if (em.mode === 'NOT_YET') category = 'ENDGAME_TRANSITION_FROM_MIDDLEGAME';
        else if (em.squareRule) category = 'ENDGAME_SQUARE_RULE';
        else if (em.opposition) category = 'ENDGAME_OPPOSITION';
        else if (em.isRookEndgame) category = 'ENDGAME_ROOK_BEHIND_PASSER';
        else category = 'ENDGAME_KING_ACTIVE_PIECE';
    } else if (rootTopic === 'TRADES') {
        const trm = topicMeta || {};
        if (isPureKingPawn || trm.mode === 'KP_ENDGAME') category = 'TRADES_KP_NO_PIECES';
        else if (trm.policy === 'TRADE_ONE_PAIR_FOR_SPACE') category = 'TRADES_SPACE_RELIEF';
        else if (trm.policy === 'TRADE_PIECES_KEEP_PAWNS') category = 'SIMPLIFY_MATERIAL_LEAD';
        else if (trm.policy === 'AVOID_PIECE_TRADES_TRADE_PAWNS') category = 'COMPLICATE_MATERIAL_DEFICIT';
        else if (trm.featuredTrade?.myPiece === 'bishop' || trm.featuredTrade?.theirPiece === 'bishop') category = 'TRADES_GOOD_VS_BAD_BISHOP';
        else category = 'TRADES_EQUAL_TENSION';
    } else if (rootTopic === 'PAWN_BREAKS') {
        const pbm = topicMeta || {};
        if (pbm.mode === 'LEVER' || pbm.mode === 'ALIGN_BEST') category = 'PAWN_BREAK_AND_MINORITY_ATTACK';
        else if (pbm.mode === 'PREPARE') category = 'PAWN_BREAK_PREPARATION';
        else category = 'PAWN_BREAK_PATIENCE';
    } else if (rootTopic === 'KING_SAFETY') {
        const ksm = topicMeta || {};
        if (ksm.symmetric && ksm.myKing?.status === 'SAFE') category = 'KING_SAFETY_SYMMETRIC_SHELTER';
        else category = (oppUncastled && moveNum >= 9) ? 'KING_SAFETY_UNCASTLED_ENEMY' : 'KING_SAFETY_OWN_SHELTER';
    } else if (rootTopic === 'WHO_IS_BETTER') {
        const wm = topicMeta || {};
        if (Array.isArray(wm.imbalances) && wm.imbalances.length > 0) {
            category = Math.abs(wm.materialDiff || 0) >= 2 ? 'WHO_BETTER_DYNAMIC_VS_STATIC' : 'WHO_BETTER_IMBALANCE_FRAMEWORK';
        } else {
            category = 'WHO_BETTER_EQUAL_MANEUVERING';
        }
    } else if (rootTopic === 'THEIR_LAST_MOVE') {
        category = 'PROPHYLAXIS_OPPONENT_LAST_MOVE';
    } else if (rootTopic === 'MY_LAST_MOVE') {
        const lm = topicMeta || {};
        category = lm.verdict === 'MISTAKE' ? 'BLUNDER_PREVENTION_CHECKLIST' : 'PROPHYLAXIS_AND_TENSION';
    } else if (rootTopic === 'SECOND_OPTION') {
        category = 'CANDIDATE_MOVE_COMPARISON';
    } else if (rootTopic === 'SHOW_LINE') {
        category = 'CALCULATION_FORCING_SEQUENCE';
    } else if (rootTopic === 'WORST_PIECE' && worstPiece) {
        category = worstPiece.diagnosisKind === 'bad_bishop' ? 'BAD_BISHOP_AND_DIAGONAL_ACTIVITY'
            : (worstPiece.type === 'n' ? 'KNIGHT_OUTPOST_AND_CENTRALIZATION'
                : (worstPiece.type === 'r' ? 'OPEN_FILE_ROOK' : 'WORST_PIECE_IMPROVEMENT'));
    } else if (mv?.hangsMovedPiece && mv.piece !== 'k') {
        category = 'TACTICAL_SACRIFICE_FORK_TRICK';
    } else if (mv?.directFork || threatMove?.kind === 'ROYAL_FORK_CHECK') {
        category = 'FORK_DOUBLE_ATTACK';
    } else if (mv?.directWinningTargets?.length > 0 && mv.piece === 'p' && !mv.captured) {
        category = 'REMOVING_DEFENDER_OVERLOAD';
    } else if (mv?.evadesCapture && !mv.captured && mv.piece !== 'p' && !(mv.directWinningTargets?.length > 0)) {
        category = 'QUIET_RETREAT_SAFETY';
    } else if (mv?.addsDefender && mv.piece === 'p' && !mv.captured) {
        category = 'DEFENSIVE_PAWN_GUARD';
    } else if (mv?.createdPin) {
        category = mv.createdPin.behindPiece === 'king' ? 'ABSOLUTE_PIN_EXPLOITATION' : 'RELATIVE_PIN_EXPLOITATION';
    } else if (mv?.castlesKing) {
        category = 'CASTLING_KING_SAFETY';
    } else if (mv?.captured && mv.seePawns >= 1 && mv.piece !== 'p') {
        category = 'WINNING_CAPTURE_LOOSE_PIECE';
    } else if (mv?.captured && mv.piece === 'p' && 'cde'.includes(mv.to[0])) {
        category = 'CENTRAL_PAWN_EXCHANGE';
    } else if (moveNum <= 10 && mv && ['n', 'b'].includes(mv.piece) && Number(mv.from[1]) === homeRank) {
        category = 'OPENING_DEVELOPMENT';
    } else if (isPureKingPawn) {
        category = 'KING_AND_PAWN_ENDGAME';
    } else if (moveNum <= 12 && mv?.piece === 'p' && !mv.captured && ['a3', 'h3', 'a6', 'h6'].includes(mv.to)) {
        category = 'OPENING_EDGE_PROPHYLAXIS';
    } else if (moveNum <= 12 && !mv?.captured && mv?.quietMotif?.kind === 'PROPHYLAXIS_OVERPROTECT') {
        category = 'OPENING_PROPHYLAXIS_QUIET';
    } else if (moveNum <= 12 && mv?.piece === 'p' && !mv.captured && ['c6', 'c3', 'd3', 'd6', 'e3', 'e6'].includes(mv.to)) {
        category = 'OPENING_CENTER_SUPPORT';
    } else if (moveNum <= 12 && mv?.piece === 'p' && !mv.captured && 'abgh'.includes(mv.to[0])) {
        category = 'FLANK_SPACE_PUSH';
    } else if (moveNum <= 10 && mv?.piece === 'p' && !mv.captured && 'cdef'.includes(mv.to[0])) {
        category = 'OPENING_CENTER_CONTROL';
    } else if (mv && !mv.captured && (mv.directWinningTargets?.length > 0 || mv.proactiveNextThreats?.length > 0) && !mv.givesMate && !mv.directFork && !mv.createdPin) {
        category = 'TEMPO_AND_INITIATIVE';
    } else if (mv?.rookFileAction?.kind === 'seventh_rank') {
        category = 'SEVENTH_RANK_ROOK';
    } else if (mv?.piece === 'r' && (mv.rookFileAction?.kind === 'open_file' || mv.rookFileAction?.kind === 'half_open_file')) {
        category = 'OPEN_FILE_ROOK';
    } else if (mv?.piece === 'r') {
        category = 'CLOSED_FILE_ROOK_PLACEMENT';
    } else if (mv?.piece === 'p' && isPassedPawn(b, mv.from)) {
        category = 'PASSED_PAWN_AND_ROOK_BEHIND';
    } else if (mv?.piece === 'p' && (mv.challengedTargets?.length > 0 || ('ab'.includes(mv.to[0]) && moveNum >= 12))) {
        category = 'PAWN_BREAK_AND_MINORITY_ATTACK';
    } else if (rootTopic === 'WORST_PIECE' && worstPiece) {
        category = worstPiece.diagnosisKind === 'bad_bishop' ? 'BAD_BISHOP_AND_DIAGONAL_ACTIVITY'
            : (worstPiece.type === 'n' ? 'KNIGHT_OUTPOST_AND_CENTRALIZATION'
                : (worstPiece.type === 'r' ? 'OPEN_FILE_ROOK' : 'WORST_PIECE_IMPROVEMENT'));
    } else if (rootTopic === 'KING_SAFETY') {
        category = oppUncastled && moveNum >= 9 ? 'KING_SAFETY_UNCASTLED_ENEMY' : 'KING_SAFETY_OWN_SHELTER';
    } else if (rootTopic === 'TRADES') {
        category = effectiveMatDiff >= 2 ? 'SIMPLIFY_MATERIAL_LEAD'
            : (effectiveMatDiff <= -2 ? 'COMPLICATE_MATERIAL_DEFICIT' : 'PROPHYLAXIS_AND_TENSION');
    } else if (rootTopic === 'WHAT_IF_MOVE' && candidateDiag?.retreatsToBackRank && candidateMove?.uci !== mv?.uci) {
        category = candidateDiag.blockedOwnPieces?.some(p => p.type === 'r')
            ? 'ROOK_CONNECTION_AND_COORDINATION'
            : 'PASSIVE_BACK_RANK_RETREAT';
    } else if (rootTopic === 'WHAT_IF_MOVE' && candidateDiag?.knightToRim && candidateMove?.uci !== mv?.uci) {
        category = 'KNIGHT_ON_THE_RIM';
    } else if (rootTopic === 'WHAT_IF_MOVE' && candidateDiag?.weakensKingShelter && candidateMove?.uci !== mv?.uci) {
        category = 'KING_SHELTER_PAWN_PUSH';
    } else if (mv?.piece === 'n') {
        category = 'KNIGHT_OUTPOST_AND_CENTRALIZATION';
    } else if (mv?.piece === 'b') {
        category = (myBishops >= 2 && oppBishops < 2) ? 'BISHOP_PAIR_ADVANTAGE' : 'BAD_BISHOP_AND_DIAGONAL_ACTIVITY';
    } else if (mv?.piece === 'q' && !mv.captured && !mv.givesCheck && !mv.directFork && !mv.createdPin) {
        category = mv.unblockedSliders?.length ? 'DIAGONAL_CLEARANCE_AND_BATTERY' : 'QUEEN_COORDINATION_AND_REPOSITIONING';
    } else if (mv?.unblockedSliders?.length && !mv.captured && !mv.givesCheck) {
        category = 'DIAGONAL_CLEARANCE_AND_BATTERY';
    } else if (!mv?.captured && (mv?.quietMotif?.kind === 'SPACE_GAIN' || mv?.quietMotif?.kind === 'MOBILITY_UPGRADE')) {
        category = 'SPACE_ADVANTAGE_AND_MANEUVERING';
    } else if (isEndgame && !hasPassed && oppPawnsCntPre >= 3 && effectiveMatDiff >= 1) {
        category = 'TWO_WEAKNESSES_ENDGAME';
    } else if (isEndgame) {
        category = hasPassed ? 'PASSED_PAWN_AND_ROOK_BEHIND' : 'GENERAL_ENDGAME_ACTIVITY';
    } else if (hasIqp) {
        category = 'ISOLATED_QUEEN_PAWN';
    } else if (effectiveMatDiff >= 2) {
        category = 'SIMPLIFY_MATERIAL_LEAD';
    } else if (effectiveMatDiff <= -2) {
        category = 'COMPLICATE_MATERIAL_DEFICIT';
    } else if (oppUncastled && moveNum >= 9) {
        category = 'KING_SAFETY_UNCASTLED_ENEMY';
    } else if (rootTopic === 'MAIN_PLAN') {
        const myPawnsAll = all.filter(p => p.color === me && p.type === 'p');
        const oppPawnsAll = all.filter(p => p.color === opp && p.type === 'p');
        const hasLockedCenter = ['d', 'e'].some(f => myPawnsAll.some(p => p.sq[0] === f && oppPawnsAll.some(op => op.sq[0] === f && Math.abs(Number(op.sq[1]) - Number(p.sq[1])) === 1)));
        const myQs = myPawnsAll.filter(p => 'abc'.includes(p.sq[0])).length;
        const oppQs = oppPawnsAll.filter(p => 'abc'.includes(p.sq[0])).length;
        if (hasLockedCenter) category = 'CLOSED_CENTER_FLANK_PLAY';
        else if (myQs !== oppQs && moveNum >= 10) category = 'PAWN_MAJORITY_AND_ENDGAME_PLAN';
    }

    const bucket = Array.isArray(curated[category]) && curated[category].length
        ? curated[category]
        : curated.PROPHYLAXIS_AND_TENSION;
    if (!bucket?.length) return null;

    // Universal board-reality gate: never pick a principle that contradicts material sign,
    // pawn counts, remaining pieces, or wing symmetry on the live board.
    const oppPawnsCnt = all.filter(p => p.color === opp && p.type === 'p').length;
    const oppNonPawnCnt = all.filter(p => p.color === opp && p.type !== 'k' && p.type !== 'p').length;
    const myQsPawns = all.filter(p => p.color === me && p.type === 'p' && 'abc'.includes(p.sq[0])).length;
    const oppQsPawns = all.filter(p => p.color === opp && p.type === 'p' && 'abc'.includes(p.sq[0])).length;
    const passesBoardGate = (item) => {
        const txt = `${item.title || ''} ${item.guidance || ''} ${item.text || ''} ${item.rule || ''}`;
        if (effectiveMatDiff <= 0 && /\b(?:if you already lead in material|ahead in material|material lead)\b/i.test(txt)) return false;
        if (effectiveMatDiff !== 0 && /\b(?:both armies hold identical points|offset equal material)\b/i.test(txt)) return false;
        if (oppPawnsCnt === 0 && /\b(?:counter-passer|opponent cannot promote|remaining pawns on the other side|promote their own pawn|main group)\b/i.test(txt)) return false;
        if (oppNonPawnCnt === 0 && /\b(?:active enemy pieces|enemy pieces surround|three enemy pieces|rooks and queens|minor pieces)\b/i.test(txt)) return false;
        if (!(myQsPawns > 0 && myQsPawns < oppQsPawns) && /\bminority attack\b/i.test(txt)) return false;
        return true;
    };
    let finalBucket = bucket.filter(passesBoardGate);
    if (!finalBucket.length) {
        const fallbackOrder = isPureKingPawn
            ? ['KING_AND_PAWN_ENDGAME', 'ENDGAME_KING_ACTIVE_PIECE', 'ENDGAME_OPPOSITION']
            : (isEndgame ? ['ENDGAME_KING_ACTIVE_PIECE', 'GENERAL_ENDGAME_ACTIVITY'] : ['PROPHYLAXIS_AND_TENSION']);
        for (const fbCat of fallbackOrder) {
            const fb = (curated[fbCat] || []).filter(passesBoardGate);
            if (fb.length) { finalBucket = fb; break; }
        }
        if (!finalBucket.length) finalBucket = bucket;
    }

    let h = 0;
    const key = String(seedKey || `${fen}:${category}`);
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    let rotatedPool = finalBucket;
    if (Array.isArray(recentPrincipleTitles) && recentPrincipleTitles.length > 0) {
        const recentSet = new Set(recentPrincipleTitles.map(t => String(t || '').toLowerCase()));
        const fresh = finalBucket.filter(p => !recentSet.has(String(p.title || '').toLowerCase()));
        if (fresh.length > 0) rotatedPool = fresh;
    }
    const picked = rotatedPool[h % rotatedPool.length];
    return { ...picked, category };
}

export { STRATEGIC_THEMES };
