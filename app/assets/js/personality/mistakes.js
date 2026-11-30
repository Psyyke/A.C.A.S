import { getMoveWarning } from '../misc/moveSelection.js';
import MoveGrader from '../misc/moveGrade.js';
import { selectHintMove } from '../../../../tools/eloeye/hintSelection.js';

// Learned habits for the Funneling categories, split by move number and pieces left.
// Rates are choice weights over the categories a position actually offers, so a rare blunder
// chance still counts when the position has no blunder to play.
export const mistakeCategories = Object.freeze(['best', 'secondary', 'mistake', 'blunder', 'miss', 'other']);
export const mistakeBuckets = Object.freeze({ moves:Object.freeze([10, 20, 30, 40, 60]), officers:Object.freeze([4, 8, 12]) });
const warnings = ['mistake', 'blunder', 'miss'];
const grader = new MoveGrader();
const compare = (best, move) => grader.compare(best, move, false);
const score = move => ({ playerUci:move.code, cp:Number.isFinite(move.cp) ? move.cp : null, mate:Number.isFinite(move.mate) ? move.mate : null });

export function moveCategory(best, move) {
    if(move === best || move.code === best.code) return 'best';
    const warning = getMoveWarning(score(best), score(move), compare);
    if(warning) return warning;
    const safe = best.mate > 0 ? move.mate > 0 : !Number.isFinite(best.mate) && !Number.isFinite(move.mate)
        && Number.isFinite(best.cp) && Number.isFinite(move.cp) && best.cp - move.cp <= 100;
    return safe ? 'secondary' : 'other';
}

// Candidates come best first. A move outside a full candidate list is at least as bad as the last one.
export function playedMoveCategories(candidates, code) {
    if(!candidates?.length) return null;
    const labels = candidates.map(move => moveCategory(candidates[0], move));
    const index = candidates.findIndex(move => move.code === code);
    const worst = labels.at(-1);
    const category = index >= 0 ? labels[index] : warnings.includes(worst) ? worst : 'other';
    return { category, available:[...new Set([...labels, category])] };
}

const officers = fen => (fen.split(' ')[0].match(/[nbrqNBRQ]/g) || []).length;
const edgeIndex = (value, edges) => { const index = edges.findIndex(edge => value <= edge); return index < 0 ? edges.length : index; };

export function mistakeBucket(rates, fen) {
    const moveNumber = Math.max(1, Number(fen.split(' ')[5]) || 1);
    return edgeIndex(moveNumber, rates.moves) * (rates.officers.length + 1) + edgeIndex(officers(fen), rates.officers);
}

// Minorization-maximization for a Luce choice model. The prior acts like extra positions where
// every category was available, so each bucket leans on the overall rates until it has data.
function choiceWeights(counts, rowsFor, prior, priorStrength, iterations = 120) {
    const categories = mistakeCategories.length;
    const weights = Float64Array.from(prior);
    const wins = Float64Array.from(counts, (value, index) => value + prior[index] * priorStrength);
    const denominator = new Float64Array(categories);
    for(let pass = 0; pass < iterations; pass++) {
        denominator.fill(priorStrength);
        rowsFor((mask, repeat) => {
            let total = 0;
            for(let index = 0; index < categories; index++) if(mask & 1 << index) total += weights[index];
            for(let index = 0; index < categories; index++) if(mask & 1 << index) denominator[index] += repeat / total;
        });
        let sum = 0;
        for(let index = 0; index < categories; index++) { weights[index] = wins[index] / denominator[index]; sum += weights[index]; }
        for(let index = 0; index < categories; index++) weights[index] /= sum;
    }
    return weights;
}

// rows: [{ fen, category, available }]
export function fitMistakeRates(rows, { buckets = mistakeBuckets, strength = 100 } = {}) {
    const usable = rows.filter(row => mistakeCategories.includes(row.category));
    if(usable.length < 20) return null;
    const rates = { moves:[...buckets.moves], officers:[...buckets.officers] };
    const groups = (rates.moves.length + 1) * (rates.officers.length + 1);
    // Positions with the same bucket and available set share one entry, which keeps every pass tiny.
    const masks = new Map(), counts = Array.from({ length:groups }, () => new Float64Array(mistakeCategories.length));
    const total = new Float64Array(mistakeCategories.length);
    for(const row of usable) {
        const bucket = mistakeBucket(rates, row.fen);
        const mask = row.available.reduce((value, category) => value | 1 << mistakeCategories.indexOf(category), 0);
        const key = bucket * 64 + mask;
        masks.set(key, (masks.get(key) || 0) + 1);
        counts[bucket][mistakeCategories.indexOf(row.category)]++;
        total[mistakeCategories.indexOf(row.category)]++;
    }
    const entries = [...masks].map(([key, repeat]) => [Math.floor(key / 64), key % 64, repeat]);
    const sweep = bucket => visit => { for(const [group, mask, repeat] of entries) if(bucket < 0 || group === bucket) visit(mask, repeat); };
    const global = choiceWeights(total, sweep(-1), mistakeCategories.map(() => 1 / mistakeCategories.length), 3);
    rates.weights = Array.from({ length:groups }, (_, bucket) => [...choiceWeights(counts[bucket], sweep(bucket), global, strength)]
        .map(value => Math.max(0.01, Math.round(value * 10000) / 100)));
    return validateMistakeRates(rates);
}

export function validateMistakeRates(rates) {
    const edges = list => Array.isArray(list) && list.length <= 12
        && list.every((value, index) => Number.isInteger(value) && value > 0 && value <= 500 && (!index || value > list[index - 1]));
    if(!rates || typeof rates !== 'object' || !edges(rates.moves) || !edges(rates.officers)
        || !Array.isArray(rates.weights) || rates.weights.length !== (rates.moves.length + 1) * (rates.officers.length + 1)
        || rates.weights.some(row => !Array.isArray(row) || row.length !== mistakeCategories.length
            || row.some(value => !Number.isFinite(value) || value < 0 || value > 100)
            || Math.abs(row.reduce((sum, value) => sum + value, 0) - 100) > 0.5))
        throw new Error('Invalid personality mistake rates.');
    return rates;
}

// Funneling weights for one position. With a style, best and safe moves share one group so the
// personality still decides between them.
export function mistakeSelectionWeights(rates, fen, { mergeSafe = false } = {}) {
    const row = rates.weights[mistakeBucket(rates, fen)], sum = row.reduce((total, value) => total + value, 0);
    const weights = { alternative:0 };
    mistakeCategories.forEach((category, index) => { weights[category] = row[index] / sum * 100; });
    if(mergeSafe) { weights.best += weights.secondary; weights.secondary = 0; }
    return weights;
}

export function selectMistakeCandidate(rates, fen, candidates, { mergeSafe = false, random = Math.random, pickFromGroup } = {}) {
    const moves = candidates.map(candidate => ({
        from:candidate.code.slice(0, 2), to:candidate.code.slice(2, 4), promotion:candidate.code[4] || null
    }));
    const labeled = candidates.map((candidate, rank) => {
        const category = moveCategory(candidates[0], candidate);
        return { move:[moves[rank].from, moves[rank].to, moves[rank].promotion], profile:'personality', rank,
            category:mergeSafe && category === 'secondary' ? 'best' : category };
    });
    const result = selectHintMove(moves, labeled, random, mistakeSelectionWeights(rates, fen, { mergeSafe }), group => {
        const choices = candidates.filter((_, index) => group.includes(moves[index]));
        const selected = pickFromGroup ? pickFromGroup(choices) : choices[Math.floor(random() * choices.length)];
        const choice = choices.find(candidate => candidate.code === selected?.code);
        if(!choice) throw new Error('Personality habit selection returned a move outside the selected category.');
        return moves[candidates.indexOf(choice)];
    });
    if(!result.move) throw new Error('No personality habit candidate was selected.');
    return candidates[moves.indexOf(result.move)];
}

export function mistakeLogLoss(rates, rows) {
    let loss = 0, count = 0;
    for(const row of rows) {
        const weights = rates ? rates.weights[mistakeBucket(rates, row.fen)] : mistakeCategories.map(() => 1);
        const total = row.available.reduce((sum, category) => sum + weights[mistakeCategories.indexOf(category)], 0);
        loss -= Math.log(Math.max(1e-9, weights[mistakeCategories.indexOf(row.category)] / total));
        count++;
    }
    return count ? loss / count : null;
}

export function averageMistakeRates(rows) {
    if(!rows.length) return null;
    return Object.fromEntries(mistakeCategories.map(category =>
        [category, rows.filter(row => row.category === category).length / rows.length]));
}
