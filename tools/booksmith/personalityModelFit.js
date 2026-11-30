import { yieldTask } from './yieldTask.js';
import { contextModelInputs, contextModelColumns, candidateEngineInputs } from '../../app/assets/js/personality/contextModel.js';
import { personalityChoiceTemperature } from './personalityFit.js';
import { personalityStyleCp, personalityStyleLimit } from '../../app/assets/js/personality/personality.js';

// ruleWeights are slider values. Their style becomes a fixed per-row offset, so the model learns what the rules miss.
export function personalityModelMatrix(positions, hidden = 16, version = 1, { extras = [], board = false, ruleWeights = {} } = {}) {
    if(!Number.isInteger(hidden) || hidden < 4 || hidden > 32 || ![1, 2, 3].includes(version))
        throw new Error('Invalid personality model architecture.');
    const layout = { version, extras:version === 3 ? extras : [], board:version === 3 ? board : version === 2 };
    const columns = [], values = [], offsets = [0], evaluations = [], groups = [], styles = [];
    const ruleEntries = Object.entries(ruleWeights).filter(([, weight]) => weight);
    for(const position of positions) {
        const start = evaluations.length, best = Math.max(...position.eligible.map(candidate => candidate.cp));
        const engine = version === 3 ? candidateEngineInputs(position.eligible) : [];
        let chosen = -1;
        position.eligible.forEach((candidate, index) => {
            const prepared = position.featuresByCode.get(candidate.code);
            if(!prepared?.context || !Number.isFinite(candidate.cp)) throw new Error('Invalid personality model training candidate.');
            const row = contextModelColumns(layout, prepared.context, prepared.features, engine[index]);
            columns.push(...row.columns); values.push(...row.values);
            offsets.push(values.length);
            if(candidate.code === position.chosen) chosen = evaluations.length;
            evaluations.push(candidate.cp - best);
            styles.push(ruleEntries.reduce((sum, [id, weight]) => sum + weight / 100 * (prepared.features[id] || 0), 0) * personalityStyleCp);
        });
        if(chosen < 0) throw new Error('Player move is absent from personality model candidates.');
        groups.push({ start, end:evaluations.length, chosen });
    }
    const rows = evaluations.length;
    return { inputs:contextModelInputs(version, layout.extras, layout.board), ...layout, hidden, columns:Uint16Array.from(columns),
        values:Float32Array.from(values), offsets:Uint32Array.from(offsets), evaluations:Float64Array.from(evaluations), groups,
        styles:Float64Array.from(styles),
        activations:new Float64Array(rows * hidden), outputs:new Float64Array(rows), scores:new Float64Array(rows) };
}

export function personalityModelLoss(matrix, weights, engineWeight, {
    gradient = null, regularization = 0, order = null, start = 0, end = matrix.groups.length
} = {}) {
    const { inputs, hidden, columns, values, offsets, evaluations, groups, activations, outputs, scores, styles } = matrix;
    if(weights.length !== hidden * (inputs + 2) || gradient && gradient.length !== weights.length
        || !Number.isFinite(engineWeight) || engineWeight < 0 || engineWeight > 1
        || !Number.isFinite(regularization) || regularization < 0
        || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > groups.length || start >= end)
        throw new Error('Invalid personality model objective.');
    gradient?.fill(0);
    const biasOffset = inputs * hidden, outputOffset = biasOffset + hidden, count = end - start;
    let loss = 0, engineGradient = 0;
    for(let groupIndex = start; groupIndex < end; groupIndex++) {
        const group = groups[order ? order[groupIndex] : groupIndex];
        let top = -Infinity;
        for(let row = group.start; row < group.end; row++) {
            const activationOffset = row * hidden;
            for(let unit = 0; unit < hidden; unit++) activations[activationOffset + unit] = weights[biasOffset + unit];
            for(let index = offsets[row]; index < offsets[row + 1]; index++) {
                const weightOffset = columns[index] * hidden, value = values[index];
                for(let unit = 0; unit < hidden; unit++)
                    activations[activationOffset + unit] += value * weights[weightOffset + unit];
            }
            let output = 0;
            for(let unit = 0; unit < hidden; unit++) {
                const value = Math.tanh(activations[activationOffset + unit]);
                activations[activationOffset + unit] = value;
                output += value * weights[outputOffset + unit];
            }
            outputs[row] = Math.tanh(output);
            const style = (styles?.[row] || 0) + 50 * outputs[row];
            scores[row] = (evaluations[row] * engineWeight + Math.max(-personalityStyleLimit, Math.min(personalityStyleLimit, style)))
                / personalityChoiceTemperature;
            top = Math.max(top, scores[row]);
        }
        let sum = 0;
        for(let row = group.start; row < group.end; row++) sum += Math.exp(scores[row] - top);
        loss += top + Math.log(sum) - scores[group.chosen];
        if(gradient) for(let row = group.start; row < group.end; row++) {
            const error = Math.exp(scores[row] - top) / sum - Number(row === group.chosen);
            engineGradient += error * evaluations[row] / personalityChoiceTemperature;
            const clipped = Math.abs((styles?.[row] || 0) + 50 * outputs[row]) >= personalityStyleLimit;
            const outputError = clipped ? 0 : error * 50 / personalityChoiceTemperature * (1 - outputs[row] ** 2);
            const activationOffset = row * hidden;
            for(let unit = 0; unit < hidden; unit++) {
                const value = activations[activationOffset + unit];
                gradient[outputOffset + unit] += outputError * value;
                const hiddenError = outputError * weights[outputOffset + unit] * (1 - value ** 2);
                gradient[biasOffset + unit] += hiddenError;
                for(let index = offsets[row]; index < offsets[row + 1]; index++)
                    gradient[columns[index] * hidden + unit] += hiddenError * values[index];
            }
        }
    }
    loss /= count;
    for(let index = 0; index < weights.length; index++) {
        loss += regularization * weights[index] ** 2 / 2;
        if(gradient) gradient[index] = gradient[index] / count + regularization * weights[index];
    }
    return { loss, engineGradient:engineGradient / count };
}

export async function fitPersonalityModel(matrix, {
    signal, seed = 17, regularization = 0.003, passes = 40, onCheckpoint = () => {}, onProgress = () => {}
} = {}) {
    if(!matrix.groups.length || !Number.isInteger(passes) || passes < 1) throw new Error('Invalid personality model training set.');
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const size = matrix.hidden * (matrix.inputs + 2);
    const weights = Float64Array.from({ length:size }, (_, index) =>
        index >= matrix.inputs * matrix.hidden && index < (matrix.inputs + 1) * matrix.hidden ? 0
            : (random() * 2 - 1) / Math.sqrt(index < matrix.inputs * matrix.hidden ? matrix.inputs : matrix.hidden));
    const gradient = new Float64Array(size), first = new Float64Array(size + 1), second = new Float64Array(size + 1);
    const order = Uint32Array.from(matrix.groups, (_, index) => index);
    let step = 0, engineWeight = 0.5;
    const update = (index, value, derivative) => {
        first[index] = 0.9 * first[index] + 0.1 * derivative;
        second[index] = 0.999 * second[index] + 0.001 * derivative ** 2;
        return value - 0.01 * (first[index] / (1 - 0.9 ** step))
            / (Math.sqrt(second[index] / (1 - 0.999 ** step)) + 1e-8);
    };
    for(let pass = 1; pass <= passes; pass++) {
        for(let index = order.length - 1; index > 0; index--) {
            const other = Math.floor(random() * (index + 1));
            [order[index], order[other]] = [order[other], order[index]];
        }
        for(let start = 0; start < order.length; start += 64) {
            signal?.throwIfAborted();
            const result = personalityModelLoss(matrix, weights, engineWeight, {
                gradient, regularization, order, start, end:Math.min(start + 64, order.length)
            });
            step++;
            for(let index = 0; index < size; index++) weights[index] = Math.max(-4, Math.min(4, update(index, weights[index], gradient[index])));
            engineWeight = Math.max(0, Math.min(1, update(size, engineWeight, result.engineGradient)));
            if(step % 8 === 0) await yieldTask();
        }
        if(pass % 4 === 0 || pass === passes) {
            onCheckpoint({ model:{ version:matrix.version, ...(matrix.version === 3 ? { extras:[...matrix.extras], board:matrix.board } : {}),
                inputs:matrix.inputs, hidden:matrix.hidden, weights:Array.from(weights) },
                engineWeight:Math.round(engineWeight * 100) });
        }
        onProgress(pass, passes);
        await yieldTask();
    }
}
