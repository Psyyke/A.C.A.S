import { Chess } from '../../engines/libraries/chessjs/chess.js';
import { binPropValues } from '../../engines/pena-v2/binprop-full.js';
import { verboseMoves } from '../../engines/pena-v2/binprop-chess.js';
import { personalityRules } from './rules.js';
import { matrixBoard, attackMatrix, matrixSummary, matrixMove, matrixFen, matrixPieceValues } from './boardFeatures.js';
import { candidateContext, validateContextModel, contextModelBias, candidateEngineInputs } from './contextModel.js';
import { validateMistakeRates } from './mistakes.js';

const encoder = new TextEncoder();
const magic = [0x4c, 0x4c, 0x59, 0x50, 0x42, 0x49, 0x4e, 0];
export const maxPersonalityBytes = 2 * 1024 * 1024;
export const maxPersonalityTolerance = 1000;
export const personalityStyleCp = 15;
export const personalityStyleLimit = 50;
const clamp = (value, limit = 1) => Math.max(-limit, Math.min(limit, value));
const pieceValues = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const repertoireIndexes = new WeakMap();
const featurePositions = new Map();

export function createPersonality(name = 'Custom', weights = {}) {
    return validatePersonality({ format: 'acas-personality', version: 3, name, strength: 100,
        tolerance: 50, engineWeight: 100, phases: [100, 100, 100], weights: { ...weights }, repertoire: [] });
}

function validateRepertoire(profile) {
    if(profile.repertoire === undefined) profile.repertoire = [];
    if(!Array.isArray(profile.repertoire) || profile.repertoire.length > 10000)
        throw new Error('Invalid personality repertoire.');
    const index = new Map();
    for(const entry of profile.repertoire) {
        if(!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string'
            || entry[0].length > 100 || entry[0].split(' ').length !== 4
            || !Array.isArray(entry[1]) || !entry[1].length || entry[1].length > 4
            || index.has(entry[0])) throw new Error('Invalid personality repertoire entry.');
        let total = 0;
        const moves = new Set();
        for(const vote of entry[1]) {
            if(!Array.isArray(vote) || vote.length !== 2 || !/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(vote[0])
                || !Number.isInteger(vote[1]) || vote[1] < 1 || vote[1] > 100000 || moves.has(vote[0]))
                throw new Error('Invalid personality repertoire move.');
            moves.add(vote[0]);
            total += vote[1];
        }
        index.set(entry[0], { move: entry[1].slice().sort((a, b) => b[1] - a[1])[0][0],
            count: Math.max(...entry[1].map(vote => vote[1])), total });
    }
    repertoireIndexes.set(profile.repertoire, index);
}

export function validatePersonality(profile, { checkRepertoire = true } = {}) {
    if(!profile || profile.format !== 'acas-personality' || profile.version !== 3
        || typeof profile.name !== 'string' || !profile.name.trim() || encoder.encode(profile.name).length > 128
        || !Number.isFinite(profile.strength) || profile.strength < 0 || profile.strength > 100
        || !Number.isFinite(profile.tolerance) || profile.tolerance < 0 || profile.tolerance > maxPersonalityTolerance
        || profile.depth !== undefined && (!Number.isInteger(profile.depth) || profile.depth < 1 || profile.depth > 18)
        || profile.engineWeight !== undefined && (!Number.isFinite(profile.engineWeight)
            || profile.engineWeight < 0 || profile.engineWeight > 100)
        || profile.policyWeight !== undefined && (!Number.isFinite(profile.policyWeight)
            || profile.policyWeight < 0 || profile.policyWeight > 100)
        || profile.modelWeight !== undefined && (!Number.isFinite(profile.modelWeight)
            || profile.modelWeight < 0 || profile.modelWeight > 100)
        || !Array.isArray(profile.phases) || profile.phases.length !== 3
        || profile.phases.some(value => !Number.isFinite(value) || value < 0 || value > 100)
        || !profile.weights || typeof profile.weights !== 'object' || Array.isArray(profile.weights))
        throw new Error('Invalid personality settings.');
    for(const [id, weight] of Object.entries(profile.weights)) {
        if(!/^[a-zA-Z0-9:_-]{1,80}$/.test(id) || !Number.isFinite(weight) || weight < -100 || weight > 100)
            throw new Error('Invalid personality rule.');
    }
    if(profile.model !== undefined) validateContextModel(profile.model);
    if(profile.mistakes !== undefined) validateMistakeRates(profile.mistakes);
    if(checkRepertoire) validateRepertoire(profile);
    else if(profile.repertoire !== undefined && (!Array.isArray(profile.repertoire) || profile.repertoire.length > 10000))
        throw new Error('Invalid personality repertoire.');
    return profile;
}

function crc32(bytes) {
    let crc = 0xffffffff;
    for(const byte of bytes) {
        crc ^= byte;
        for(let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

export function encodePersonality(profile) {
    validatePersonality(profile);
    const payload = encoder.encode(JSON.stringify(profile));
    if(payload.length + 20 > maxPersonalityBytes) throw new Error('Personality is too large.');
    const bytes = new Uint8Array(payload.length + 20);
    bytes.set(magic);
    const view = new DataView(bytes.buffer);
    view.setUint16(8, 0x0300, true);
    view.setUint32(12, payload.length, true);
    bytes.set(payload, 16);
    view.setUint32(bytes.length - 4, crc32(bytes.subarray(0, -4)), true);
    return bytes;
}

export function decodePersonality(data) {
    const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    if(!bytes || bytes.length < 20 || bytes.length > maxPersonalityBytes) throw new Error('Invalid PBIN size.');
    if(magic.some((byte, index) => bytes[index] !== byte)) throw new Error('Not a PBIN personality.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = view.getUint16(8, true);
    if(version === 0x0100 || version === 0x0200) return decodeLegacy(bytes, view, version);
    if(version !== 0x0300) throw new Error('Unsupported PBIN version.');
    if(view.getUint32(12, true) + 20 !== bytes.length) throw new Error('Invalid PBIN length.');
    if(view.getUint32(bytes.length - 4, true) !== crc32(bytes.subarray(0, -4))) throw new Error('PBIN checksum failed.');
    return validatePersonality(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(16, -4))));
}

function decodeLegacy(bytes, view, version) {
    if(bytes.length < 388) throw new Error('Incomplete legacy PBIN.');
    const openingBytes = view.getUint32(44, true), base = 388 + openingBytes;
    if(openingBytes > 65152 || openingBytes % 8 || base > bytes.length) throw new Error('Invalid legacy opening table.');
    if(view.getUint32(base - 4, true) !== crc32(bytes.subarray(0, base - 4))) throw new Error('PBIN checksum failed.');
    const count = (bytes.length - base - 8) / 2;
    if(version === 0x0100 && base !== bytes.length || version === 0x0200 && (
        !Number.isInteger(count) || count < 15 || count > 40 || view.getUint32(base, true) !== 0x45554c52
        || view.getUint32(bytes.length - 4, true) !== crc32(bytes.subarray(base, -4))))
        throw new Error('Invalid legacy rule footer.');
    if(bytes[48] > 1 || ![0, 1, 2, 3, 4, 255].includes(bytes[182])) throw new Error('Invalid legacy header.');
    for(let offset = 384; offset < base - 4; offset += 8) {
        const start = String.fromCharCode(...bytes.subarray(offset, offset + 3));
        const end = String.fromCharCode(...bytes.subarray(offset + 3, offset + 6));
        if(!/^[A-Z][0-9]{2}$/.test(start) || !/^[A-Z][0-9]{2}$/.test(end) || start > end)
            throw new Error('Invalid legacy opening range.');
    }
    const nameBytes = bytes.subarray(12, 44), nul = nameBytes.indexOf(0);
    const profile = createPersonality(new TextDecoder().decode(nameBytes.subarray(0, nul < 0 ? 32 : nul)) || 'Imported');
    const fields = { sacrifice: [64, 0], checks: [64, 3], captures: [64, 4], activity: [64, 6],
        exchanges: [64, 8, -1], forks: [64, 9], passedPawns: [64, 11], pawnStructure: [112, 0],
        openFiles: [112, 1], outposts: [112, 2], space: [112, 3], bishopPair: [112, 4],
        rookSeventh: [112, 6], center: [112, 11], pawn: [208, 0], knight: [208, 1],
        bishop: [208, 2], rook: [208, 3], queen: [208, 4], kingSafety: [272, 0],
        kingAttack: [272, 1], castling: [272, 3], kingActivity: [304, 3], repetition: [336, 7, -1] };
    const ruleIndexes = { sacrifice:0, checks:2, captures:26, activity:4, exchanges:9, forks:5,
        passedPawns:7, pawnStructure:17, openFiles:8, outposts:19, space:21, bishopPair:18,
        rookSeventh:15, center:20, kingSafety:16, kingAttack:3, kingActivity:39, repetition:31 };
    const ruleWeights = version === 0x0200 ? Array.from({ length:count }, (_, index) => view.getInt16(base + 4 + index * 2, true)) : [];
    for(const [id, [offset, field, sign = 1]] of Object.entries(fields)) {
        const multiplier = ruleWeights[ruleIndexes[id]] === undefined ? 1 : ruleWeights[ruleIndexes[id]] / 1000;
        profile.weights[id] = Math.round(clamp(view.getInt8(offset + field) * sign * multiplier, 100));
    }
    profile.phases = bytes[10] & 2 ? [176, 178, 180].map(offset => Math.round(view.getUint8(offset) / 255 * 100)) : [100, 100, 100];
    profile.legacy = { version: version >> 8, ruleWeights,
        notice: 'Legacy preferences converted approximately. Legacy formulas, clock, color and opening overrides are not reproduced.' };
    return profile;
}

export function personalityPhase(fen) {
    const board = matrixBoard(fen);
    const nonPawns = board.pieces.reduce((sum, piece) => sum + Number(Math.abs(piece) >= 2 && Math.abs(piece) <= 5), 0);
    return nonPawns <= 6 ? 2 : Number(board.parts[5]) <= 12 ? 0 : 1;
}

// Recovers the last plies from history: the opponent's reply and, when present, our move before it.
function moveTarget(before, after, color) {
    let to = -1, changed = 0;
    for(let square = 0; square < 64; square++) {
        if(before.pieces[square] === after.pieces[square]) continue;
        changed++;
        const piece = after.pieces[square];
        if(Math.sign(piece) === color && (to < 0 || Math.abs(piece) === 6)) to = square;
    }
    return to >= 0 && changed <= 4 ? to : -1;
}

function previousMove(board, fen, history) {
    const placement = fen.split(' ')[0];
    for(let index = history.length - 1; index >= 0; index--) {
        if(history[index].split(' ')[0] === placement) continue;
        let previous, earlier = null;
        try {
            previous = matrixBoard(history[index]);
            if(index > 0) earlier = matrixBoard(history[index - 1]);
        } catch { return null; }
        if(previous.color !== -board.color) return null;
        const to = moveTarget(previous, board, -board.color);
        if(to < 0) return null;
        const own = earlier?.color === board.color ? moveTarget(earlier, previous, board.color) : -1;
        return { to, captured:Math.sign(previous.pieces[to]) === board.color, own };
    }
    return null;
}

function cheapestAttacker(pieces, graph, square, color) {
    let lowest = Infinity;
    for(let from = 0; from < 64; from++)
        if(Math.sign(pieces[from]) === color && graph.attacks[from * 64 + square])
            lowest = Math.min(lowest, matrixPieceValues[Math.abs(pieces[from])] || 2000);
    return lowest;
}

// Own non-king material that the opponent can take for free or for a cheaper piece.
function looseMaterial(pieces, graph, color) {
    const ownOffset = color > 0 ? 0 : 64, enemyOffset = color > 0 ? 64 : 0;
    let total = 0;
    for(let square = 0; square < 64; square++) {
        const piece = pieces[square], value = matrixPieceValues[Math.abs(piece)];
        if(Math.sign(piece) !== color || !value || !graph.counts[enemyOffset + square]) continue;
        if(!graph.counts[ownOffset + square] || cheapestAttacker(pieces, graph, square, -color) < value) total += value;
    }
    return total;
}

export function moveFeatures(fen, moves, { history = [], binprop = false, binpropIds, context = false } = {}) {
    const options = { history, binprop, binpropIds, context };
    if(!moves.length) return calculateMoveFeatures(fen, moves, options);
    const key = JSON.stringify([fen, history, binprop, binpropIds ?? null, context]);
    let cached = featurePositions.get(key);
    const missing = [...new Set(moves.filter(code => !cached?.has(code)))];
    if(missing.length) {
        const calculated = calculateMoveFeatures(fen, missing, options);
        if(!cached) {
            cached = new Map();
            featurePositions.set(key, cached);
            if(featurePositions.size > 128) featurePositions.delete(featurePositions.keys().next().value);
        }
        for(const feature of calculated) cached.set(feature.code, feature);
    }
    // Callers own their feature/context arrays and SAN overrides, not the cached snapshot.
    return moves.map(code => {
        const feature = cached.get(code);
        const result = { code, features:{ ...feature.features },
            ...(feature.context ? { context:feature.context.slice() } : {}) };
        let san;
        return Object.defineProperty(result, 'san', { enumerable:true, configurable:true,
            get:() => san ??= feature.san, set:value => { san = value; } });
    });
}

function calculateMoveFeatures(fen, moves, { history, binprop, binpropIds, context }) {
    const board = matrixBoard(fen), color = board.color, beforeGraph = attackMatrix(board.pieces);
    const before = matrixSummary(board.pieces, beforeGraph, color), beforeLoose = looseMaterial(board.pieces, beforeGraph, color);
    const last = previousMove(board, fen, history);
    const baseline = binprop ? binPropValues(fen, color > 0 ? 'w' : 'b', binpropIds) : [];
    let generated;
    try { generated = verboseMoves(fen); } catch { throw new Error('Invalid personality position.'); }
    const legal = new Map(generated.map(move => [move.from + move.to + (move.promotion || ''), move]));
    let sanBoard = null;
    // SAN is display-only, so Chess.js runs only when a caller reads it.
    const sanOf = move => {
        sanBoard ??= new Chess(fen);
        const played = sanBoard.move({ from:move.from, to:move.to, promotion:move.promotion });
        sanBoard.undo();
        return played?.san;
    };
    const phase = personalityPhase(fen), positions = new Set(history.map(previous => previous.split(' ').slice(0, 4).join(' ')));
    return moves.map(code => {
        const move = legal.get(code);
        if(!move) throw new Error(`Illegal personality candidate: ${code}`);
        const next = matrixMove(board, move), graph = attackMatrix(next.pieces);
        const after = matrixSummary(next.pieces, graph, color);
        const features = Object.fromEntries(Object.keys(before).filter(id => !['material', 'king', 'opponentKing'].includes(id))
            .map(id => [id, clamp(after[id] - before[id])]));
        const ownOffset = color > 0 ? 0 : 64, enemyOffset = color > 0 ? 64 : 0;
        features.checks = after.opponentKing >= 0 && graph.counts[ownOffset + after.opponentKing] ? 1 : 0;
        features.captures = move.captured ? pieceValues[move.captured] / 900 : 0;
        features.exchanges = move.captured && move.piece !== 'p' ? 1 : 0;
        features.castling = /[kq]/.test(move.flags) ? 1 : 0;
        const forward = color > 0 ? Number(move.to[1]) - Number(move.from[1]) : Number(move.from[1]) - Number(move.to[1]);
        features.retreats = move.piece !== 'p' && forward < 0 ? 1 : 0;
        features.flankPawns = move.piece === 'p' && /[abgh]/.test(move.from[0]) ? 1 : 0;
        features.earlyQueen = move.piece === 'q' && phase === 0 ? 1 : 0;
        features.kingActivity *= phase === 2 ? 1 : 0;
        const square = next.to;
        let targets = 0;
        for(let target = 0; target < 64; target++)
            if(graph.attacks[square * 64 + target] && next.pieces[target]
                && Math.sign(next.pieces[target]) !== color && Math.abs(next.pieces[target]) !== 1) targets++;
        features.forks = targets >= 2 ? 1 : 0;
        // Exposure is a geometric risk signal, not a proven sacrifice.
        features.sacrifice = graph.counts[enemyOffset + square] && !graph.counts[ownOffset + square]
            ? pieceValues[move.piece] / 900 : 0;
        const value = matrixPieceValues[Math.abs(board.pieces[next.from])], enemyBefore = color > 0 ? 64 : 0;
        features.recapture = last && move.captured && square === last.to ? 1 : 0;
        features.rescue = value && beforeGraph.counts[enemyBefore + next.from]
            && (!beforeGraph.counts[(color > 0 ? 0 : 64) + next.from]
                || cheapestAttacker(board.pieces, beforeGraph, next.from, -color) < value) ? value / 900 : 0;
        features.loosePieces = clamp((looseMaterial(next.pieces, graph, color) - beforeLoose) / 900);
        features.freeCaptures = move.captured && !beforeGraph.counts[(color > 0 ? 64 : 0) + square]
            ? pieceValues[move.captured] / 900 : 0;
        features.development = phase === 0 && /[nb]/.test(move.piece)
            && move.from[1] === (color > 0 ? '1' : '8') ? 1 : 0;
        features.samePiece = last && last.own === next.from ? 1 : 0;
        features.nearReply = last ? Math.max(0, 1 - Math.max(Math.abs(last.to % 8 - square % 8),
            Math.abs((last.to >> 3) - (square >> 3))) / 4) : 0;
        const postFen = binprop || positions.size ? matrixFen(next) : null;
        features.repetition = positions.size && positions.has(postFen.split(' ').slice(0, 4).join(' ')) ? 1 : 0;
        for(const [id, piece] of Object.entries({ pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q' }))
            features[id] = move.piece === piece ? 1 : 0;
        if(binprop) {
            const values = binPropValues(postFen, color > 0 ? 'w' : 'b', binpropIds);
            personalityRules.filter(rule => rule.motif).forEach((rule, index) => {
                if(values[index] !== undefined) features[rule.id] = Number(values[index]) - Number(baseline[index]);
            });
        }
        const result = { code, features, ...(context
            ? { context:candidateContext(features, board, next, graph, before, after, phase, move) } : {}) };
        let san;
        return Object.defineProperty(result, 'san', { enumerable:true, configurable:true,
            get:() => san ??= sanOf(move), set:value => { san = value; } });
    });
}

export function styleScore(profile, features, phase = 1, context = null, { explain = true, engine = null } = {}) {
    validatePersonality(profile, { checkRepertoire: false });
    const contributions = [];
    let total = 0;
    for(const rule of personalityRules) {
        const value = (profile.weights[rule.id] || 0) / 100 * (features[rule.id] || 0);
        total += value;
        if(explain && value !== 0) contributions.push({ id:rule.id, label:rule.label, value });
    }
    if(profile.model && (profile.modelWeight ?? 100) > 0) {
        const value = contextModelBias(profile.model, context, features, engine) * (profile.modelWeight ?? 100) / 100 / personalityStyleCp;
        total += value;
        if(explain && value !== 0) contributions.push({ id:'learned', label:'Learned style', value });
    }
    const scale = profile.strength / 100 * profile.phases[phase] / 100;
    return { bias: clamp(total * personalityStyleCp, personalityStyleLimit) * scale,
        reasons: contributions.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 3) };
}

export function hasPersonalityBias(profile) {
    return Boolean(profile?.policyWeight > 0 || profile?.strength && profile.phases.some(value => value > 0)
        && (personalityRules.some(rule => profile.weights[rule.id]) || profile.model && (profile.modelWeight ?? 100) > 0
            || profile.repertoire?.length));
}

export function rankPersonality(profile, fen, candidates, options = {}) {
    return rankCandidates(profile, fen, candidates, options);
}

export function preparePersonalityPosition(fen, candidates, options = {}) {
    const scored = candidates.length > 0
        && candidates.every(candidate => Number.isFinite(candidate.cp) && candidate.mate == null);
    const best = scored ? Math.max(...candidates.map(candidate => candidate.cp)) : 0;
    const eligible = scored ? candidates.filter(candidate => best - candidate.cp <= (options.window ?? 100)) : [];
    const features = eligible.length > 1 ? moveFeatures(fen, eligible.map(candidate => candidate.code), { ...options, context:options.context ?? true }) : [];
    return { fen, candidates, eligible, features, phase: personalityPhase(fen), binprop:Boolean(options.binprop),
        binpropIds:options.binpropIds || null,
        featuresByCode: new Map(features.map(move => [move.code, move])) };
}

export function rankPreparedPersonality(profile, position, options = {}) {
    return rankCandidates(profile, position.fen, position.candidates, options, position);
}

// At 100, policy scores reproduce the policy engine's own move probabilities under the fit temperature.
export const personalityPolicyCp = 35;
export function personalityPolicyBonus(profile, policy) {
    const weight = profile.policyWeight ?? 0;
    return weight > 0 && Number.isFinite(policy) ? weight / 100 * personalityPolicyCp * Math.log(Math.max(policy, 1e-4)) : 0;
}

export function personalitySelectionScore(profile, cp, best, bias, phase, policy = null) {
    const scale = profile.strength / 100 * profile.phases[phase] / 100;
    return cp + bias + (best - cp) * (1 - (profile.engineWeight ?? 100) / 100) * scale + personalityPolicyBonus(profile, policy);
}

function rankCandidates(profile, fen, candidates, options, prepared = null) {
    validatePersonality(profile, { checkRepertoire: false });
    if(!candidates.length || !hasPersonalityBias(profile)) return candidates;
    const scored = candidates.filter(candidate => Number.isFinite(candidate.cp) && candidate.mate == null);
    // Mate order and unscored/policy-only engines are authoritative.
    if(scored.length !== candidates.length) return candidates;
    const best = Math.max(...scored.map(candidate => candidate.cp));
    const eligible = scored.filter(candidate => best - candidate.cp <= profile.tolerance);
    if(eligible.length < 2) return candidates;
    let repertoire = null;
    if(profile.repertoire?.length) {
        let index = repertoireIndexes.get(profile.repertoire);
        if(!index) {
            validateRepertoire(profile);
            index = repertoireIndexes.get(profile.repertoire);
        }
        repertoire = index.get(fen.split(' ').slice(0, 4).join(' '));
    }
    const hasStyle = personalityRules.some(rule => profile.weights[rule.id]) || profile.model && (profile.modelWeight ?? 100) > 0;
    // Policy only counts when every eligible move has one, such as Maia 3 candidates.
    const usePolicy = profile.policyWeight > 0 && eligible.every(candidate => Number.isFinite(candidate.policy));
    if(!hasStyle && !repertoire && !usePolicy) return candidates;
    const modelExtras = profile.model && (profile.modelWeight ?? 100) > 0 ? profile.model.extras || [] : [];
    const requiredMotifs = hasStyle ? personalityRules.filter(rule => rule.motif
        && (profile.weights[rule.id] || modelExtras.includes(rule.id))) : [];
    const binpropIds = requiredMotifs.map(rule => rule.motif.code);
    const binprop = binpropIds.length > 0;
    if(binprop && prepared && (!prepared.binprop
        || prepared.binpropIds && requiredMotifs.some(rule => !prepared.binpropIds.includes(rule.motif.code)
            && !prepared.binpropIds.includes(rule.motif.id))))
        throw new Error('Missing prepared BinProp features.');
    const features = !hasStyle ? [] : prepared
        ? eligible.map(candidate => {
            const feature = prepared.featuresByCode.get(candidate.code);
            if(!feature) throw new Error('Missing prepared personality features.');
            return feature;
        }) : moveFeatures(fen, eligible.map(candidate => candidate.code), { ...options, binprop, binpropIds, context:Boolean(profile.model) });
    const phase = prepared?.phase ?? personalityPhase(fen);
    const engine = hasStyle && profile.model?.version === 3 ? candidateEngineInputs(eligible) : [];
    const ranked = eligible.map((candidate, index) => {
        const style = hasStyle ? styleScore(profile, features[index].features, phase, features[index].context,
            { explain:options.explain !== false, engine:engine[index] || null })
            : { bias: 0, reasons: [] };
        return { ...candidate, personality: style, repertoire: repertoire?.move === candidate.code
            ? { count: repertoire.count, total: repertoire.total } : null,
        selectionScore: personalitySelectionScore(profile, candidate.cp, best, style.bias, phase, usePolicy ? candidate.policy : null) };
    }).sort((a, b) => b.selectionScore - a.selectionScore);
    if(repertoire && ranked.some(candidate => candidate.code === repertoire.move))
        ranked.sort((a, b) => Number(b.code === repertoire.move) - Number(a.code === repertoire.move));
    return [...ranked, ...candidates.filter(candidate => !eligible.includes(candidate))];
}
