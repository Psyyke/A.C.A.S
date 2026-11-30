import { matrixSummary } from './boardFeatures.js';

// These version-one input positions must stay stable when the rule registry grows.
const featureIds = ['activity', 'center', 'space', 'pawnStructure', 'passedPawns', 'bishopPair',
    'openFiles', 'outposts', 'rookSeventh', 'kingSafety', 'kingAttack', 'kingActivity', 'threats',
    'checks', 'captures', 'exchanges', 'castling', 'retreats',
    'flankPawns', 'earlyQueen', 'forks', 'sacrifice', 'repetition', 'pawn', 'knight', 'bishop', 'rook', 'queen'];
const summaryIds = featureIds.slice(0, 13);
export const personalityContextInputs = featureIds.length + summaryIds.length * 2 + 3 + 6 + 32 + 16 + 2 + 2 + 4 + 2;
export const personalityBoardInputs = personalityContextInputs + 64 * 12;
export const personalityContextStorage = personalityContextInputs + 64;
// Version three appends named rule inputs, so new rules need no new layout.
export const personalityContextFeatureIds = Object.freeze([...featureIds]);
export const personalityEngineInputs = 11;
const compiledModels = new WeakMap();
const bounded = value => Math.max(-1, Math.min(1, value));

export function contextModelInputs(version, extras = [], board = false) {
    if(version === 1) return personalityContextInputs;
    if(version === 2) return personalityBoardInputs;
    return personalityContextInputs + extras.length + personalityEngineInputs + (board ? 64 * 12 : 0);
}

// Engine rank and eval gap, measured inside the eligible candidate list.
export function candidateEngineInputs(eligible) {
    const best = Math.max(...eligible.map(candidate => candidate.cp));
    const order = eligible.map((candidate, index) => index).sort((a, b) => eligible[b].cp - eligible[a].cp || a - b);
    const ranks = new Array(eligible.length);
    order.forEach((candidateIndex, rank) => { ranks[candidateIndex] = rank; });
    return eligible.map((candidate, index) => {
        const inputs = new Float32Array(personalityEngineInputs), gap = best - candidate.cp;
        inputs[Math.min(ranks[index], 5)] = 1;
        inputs[6 + (gap <= 0 ? 0 : gap <= 15 ? 1 : gap <= 40 ? 2 : 3)] = 1;
        inputs[10] = Math.min(gap, 200) / 200;
        return inputs;
    });
}

function modelColumns(model, context, features, engine, visit) {
    for(let input = 0; input < personalityContextInputs; input++) {
        const value = context[input];
        if(!Number.isFinite(value) || Math.abs(value) > 1) throw new Error('Invalid personality context feature.');
        if(value !== 0) visit(input, value);
    }
    let offset = personalityContextInputs;
    if(model.version === 3) {
        if(!features || !engine || engine.length !== personalityEngineInputs) throw new Error('Missing personality engine context.');
        for(const id of model.extras) {
            const value = features[id] || 0;
            if(!Number.isFinite(value) || Math.abs(value) > 1) throw new Error('Invalid personality context feature.');
            if(value !== 0) visit(offset, value);
            offset++;
        }
        for(let input = 0; input < personalityEngineInputs; input++, offset++)
            if(engine[input] !== 0) visit(offset, engine[input]);
    }
    if(model.version === 2 || model.board) for(let square = 0; square < 64; square++) {
        const piece = context[personalityContextInputs + square];
        if(!Number.isInteger(piece) || Math.abs(piece) > 6) throw new Error('Invalid personality board context.');
        if(piece) visit(offset + square * 12 + Math.abs(piece) - 1 + (piece < 0 ? 6 : 0), 1);
    }
}

export function contextModelColumns(model, context, features = null, engine = null) {
    const columns = [], values = [];
    if(!context || ![personalityContextInputs, personalityContextStorage].includes(context.length)
        || (model.version === 2 || model.board) && context.length !== personalityContextStorage)
        throw new Error('Missing personality context features.');
    modelColumns(model, context, features, engine, (column, value) => { columns.push(column); values.push(value); });
    return { columns, values };
}

export function candidateContext(features, board, next, graph, before, after, phase, move) {
    const context = new Float32Array(personalityContextStorage), enemy = matrixSummary(next.pieces, graph, -board.color);
    let offset = 0;
    for(const id of featureIds) context[offset++] = features[id] || 0;
    for(const summary of [after, enemy]) for(const id of summaryIds)
        context[offset++] = bounded(summary[id] / (id === 'kingSafety' ? 4 : 1));
    context[offset + phase] = 1; offset += 3;
    context[offset + Math.abs(board.pieces[next.from]) - 1] = 1; offset += 6;
    const relativeRank = square => board.color > 0 ? Math.floor(square / 8) : 7 - Math.floor(square / 8);
    for(const coordinate of [next.from % 8, relativeRank(next.from), next.to % 8, relativeRank(next.to)]) {
        context[offset + coordinate] = 1; offset += 8;
    }
    for(const king of [after.king, after.opponentKing]) {
        if(king >= 0) context[offset + king % 8] = 1;
        offset += 8;
    }
    context[offset++] = bounded(before.material / 3900);
    context[offset++] = bounded((after.material - enemy.material) / 3900);
    const ownOffset = board.color > 0 ? 0 : 64, enemyOffset = board.color > 0 ? 64 : 0;
    context[offset++] = bounded(graph.counts[ownOffset + next.to] / 8);
    context[offset++] = bounded(graph.counts[enemyOffset + next.to] / 8);
    const promotion = 'qrbn'.indexOf(move.promotion);
    if(promotion >= 0) context[offset + promotion] = 1;
    offset += 4;
    context[offset++] = (next.to % 8 - next.from % 8) / 7;
    context[offset] = (relativeRank(next.to) - relativeRank(next.from)) / 7;
    for(let square = 0; square < 64; square++) {
        const original = board.color > 0 ? square : (7 - Math.floor(square / 8)) * 8 + square % 8;
        context[personalityContextInputs + square] = next.pieces[original] * board.color;
    }
    return context;
}

export function validateContextModel(model) {
    if(compiledModels.has(model)) return model;
    const extras = model?.version === 3 ? model.extras : [];
    if(!model || ![1, 2, 3].includes(model.version)
        || model.version === 3 && (!Array.isArray(extras) || extras.length > 64 || typeof model.board !== 'boolean'
            || new Set(extras).size !== extras.length
            || extras.some(id => typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9:_-]{0,79}$/.test(id) || featureIds.includes(id)))
        || model.inputs !== contextModelInputs(model.version, extras, model.board)
        || !Number.isInteger(model.hidden) || model.hidden < 4 || model.hidden > 32
        || !Array.isArray(model.weights) || model.weights.length !== model.hidden * (model.inputs + 2)
        || Array.from(model.weights).some(value => !Number.isFinite(value) || Math.abs(value) > 8))
        throw new Error('Invalid personality learned model.');
    const weights = Float64Array.from(model.weights);
    if(model.version === 3) Object.freeze(model.extras);
    Object.freeze(model.weights);
    Object.freeze(model);
    compiledModels.set(model, { weights, hidden:new Float64Array(model.hidden) });
    return model;
}

export function contextModelBias(model, context, features = null, engine = null) {
    validateContextModel(model);
    if(!context || ![personalityContextInputs, personalityContextStorage].includes(context.length)
        || (model.version === 2 || model.board) && context.length !== personalityContextStorage)
        throw new Error('Missing personality context features.');
    const { weights, hidden } = compiledModels.get(model), width = model.hidden;
    hidden.set(weights.subarray(model.inputs * width, (model.inputs + 1) * width));
    modelColumns(model, context, features, engine, (input, value) => {
        const start = input * width;
        for(let unit = 0; unit < width; unit++) hidden[unit] += value * weights[start + unit];
    });
    let output = 0;
    for(let unit = 0; unit < width; unit++)
        output += Math.tanh(hidden[unit]) * weights[(model.inputs + 1) * width + unit];
    return 50 * Math.tanh(output);
}
