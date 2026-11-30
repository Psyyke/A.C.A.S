import { yieldTask } from './yieldTask.js';
import { personalityStyleCp, personalityStyleLimit, personalityPolicyBonus } from '../../app/assets/js/personality/personality.js';

export const personalityChoiceTemperature = 35;

export function personalityTrainingMatrix(positions, rules, { policyWeight = 0 } = {}) {
    const rows = positions.reduce((sum, position) => sum + position.eligible.length, 0);
    const columns = rules.length, features = new Float64Array(rows * columns), evaluations = new Float64Array(rows);
    const offsets = new Float64Array(rows);
    const groups = [];
    let row = 0;
    for(const position of positions) {
        const start = row, best = Math.max(...position.eligible.map(candidate => candidate.cp));
        let chosen = -1;
        for(let index = 0; index < position.eligible.length; index++, row++) {
            const candidate = position.eligible[index], move = position.featuresByCode.get(candidate.code);
            if(!move) throw new Error('Missing personality training features.');
            if(candidate.code === position.chosen) chosen = row;
            if(!Number.isFinite(candidate.cp)) throw new Error('Invalid personality training evaluation.');
            evaluations[row] = candidate.cp - best;
            offsets[row] = personalityPolicyBonus({ policyWeight }, candidate.policy);
            for(let column = 0; column < columns; column++) {
                const value = move.features[rules[column].id] ?? 0;
                if(!Number.isFinite(value)) throw new Error('Invalid personality training feature.');
                features[row * columns + column] = value;
            }
        }
        if(chosen < 0) throw new Error('Player move is absent from personality training candidates.');
        groups.push({ start, end:row, chosen });
    }
    return { columns, features, evaluations, offsets, groups, scores:new Float64Array(rows), slopes:new Float64Array(rows) };
}

export function personalityChoiceLoss(matrix, weights, engineWeight = 100, gradient = null, regularization = 0) {
    const { columns, features, evaluations, offsets, groups, scores, slopes } = matrix;
    if(!groups.length || weights.length !== columns || gradient && gradient.length !== columns
        || !Number.isFinite(engineWeight) || engineWeight < 0 || engineWeight > 100
        || !Number.isFinite(regularization) || regularization < 0)
        throw new Error('Invalid personality training matrix or objective.');
    gradient?.fill(0);
    let loss = 0;
    for(const { start, end, chosen } of groups) {
        let top = -Infinity;
        for(let row = start; row < end; row++) {
            let total = 0;
            for(let column = 0; column < columns; column++)
                total += weights[column] * features[row * columns + column];
            const raw = total * personalityStyleCp;
            scores[row] = (evaluations[row] * engineWeight / 100 + (offsets?.[row] || 0)
                + Math.max(-personalityStyleLimit, Math.min(personalityStyleLimit, raw))) / personalityChoiceTemperature;
            slopes[row] = Math.abs(raw) < personalityStyleLimit ? personalityStyleCp / personalityChoiceTemperature : 0;
            top = Math.max(top, scores[row]);
        }
        let sum = 0;
        for(let row = start; row < end; row++) sum += Math.exp(scores[row] - top);
        loss += top + Math.log(sum) - scores[chosen];
        if(gradient) for(let row = start; row < end; row++) {
            const error = (Math.exp(scores[row] - top) / sum - Number(row === chosen)) * slopes[row];
            for(let column = 0; column < columns; column++)
                gradient[column] += error * features[row * columns + column];
        }
    }
    loss /= groups.length;
    for(let column = 0; column < columns; column++) {
        loss += regularization * weights[column] ** 2 / 2;
        if(gradient) gradient[column] = gradient[column] / groups.length + regularization * weights[column];
    }
    return loss;
}

export async function fitPersonalityWeights(matrix, rules, {
    engineWeight = 100, passes = 200, signal, onCheckpoint = () => {}, onProgress = () => {}
} = {}) {
    if(rules.length !== matrix.columns || !Number.isInteger(passes) || passes < 1)
        throw new Error('Personality training rules or passes do not match the matrix.');
    const weights = new Float64Array(matrix.columns), gradient = new Float64Array(matrix.columns);
    const first = new Float64Array(matrix.columns), second = new Float64Array(matrix.columns);
    for(let pass = 1; pass <= passes; pass++) {
        signal?.throwIfAborted();
        personalityChoiceLoss(matrix, weights, engineWeight, gradient, 0.01);
        for(let column = 0; column < matrix.columns; column++) {
            first[column] = 0.9 * first[column] + 0.1 * gradient[column];
            second[column] = 0.999 * second[column] + 0.001 * gradient[column] ** 2;
            const step = 0.03 * (first[column] / (1 - 0.9 ** pass))
                / (Math.sqrt(second[column] / (1 - 0.999 ** pass)) + 1e-8);
            weights[column] = Math.max(-1, Math.min(1, weights[column] - step));
        }
        if(pass % 40 === 0 || pass === passes) onCheckpoint(Object.fromEntries(rules.map((rule, column) =>
            [rule.id, Math.round(weights[column] * 100)])));
        if(pass % 10 === 0) {
            onProgress(pass, passes);
            await yieldTask();
        }
    }
}
