import { yieldTask } from './yieldTask.js';
import { Chess } from '../../app/assets/engines/libraries/chessjs/chess.js';
import { readGames, playMove, startFen } from './book.js';
import { createPersonality, moveFeatures, rankPersonality, preparePersonalityPosition, rankPreparedPersonality, personalitySelectionScore, personalityPolicyBonus, personalityPhase, validatePersonality, hasPersonalityBias } from '../../app/assets/js/personality/personality.js';
import { personalityRules } from '../../app/assets/js/personality/rules.js';
import { verboseMoves } from '../../app/assets/engines/pena-v2/binprop-chess.js';
import { personalityTrainingMatrix, fitPersonalityWeights, personalityChoiceTemperature } from './personalityFit.js';
import { personalityModelMatrix, fitPersonalityModel } from './personalityModelFit.js';
import { personalityContextFeatureIds } from '../../app/assets/js/personality/contextModel.js';
import { playedMoveCategories, fitMistakeRates, mistakeLogLoss, averageMistakeRates, selectMistakeCandidate } from '../../app/assets/js/personality/mistakes.js';
import { periodGames } from './personalityGamePeriods.js';
import { prepareFusionPosition, rankFusionPosition } from './personalityFusion.js';
import { defaultOptions as fusionOptions } from '../../app/assets/engines/Fusion/options.js';

const codeOf = move => move.from + move.to + (move.promotion || '');
const gameKey = game => JSON.stringify([game.white.toLowerCase(), game.black.toLowerCase(), game.fen, game.moves]);
export const maxPersonalityPgnBytes = 100 * 1024 * 1024;

function buildRepertoire(games, player) {
    const positions = new Map(), target = player.toLowerCase();
    games.forEach(game => {
        const chess = new Chess(), seen = new Set();
        if(!chess.load(game.fen)) return;
        for(const token of game.moves.slice(0, 24)) {
            const fen = chess.fen().split(' ').slice(0, 4).join(' '), side = chess.turn();
            let move;
            try { move = playMove(chess, token); }
            catch { break; }
            if(!move) break;
            if((side === 'w' ? game.white : game.black).toLowerCase() === target && !seen.has(fen)) {
                seen.add(fen);
                let choices = positions.get(fen);
                if(!choices) positions.set(fen, choices = new Map());
                const code = codeOf(move);
                choices.set(code, (choices.get(code) || 0) + 1);
            }
        }
    });
    const entries = [...positions].map(([fen, choices]) => [fen,
        [...choices].sort((a, b) => b[1] - a[1]).slice(0, 4)])
        .sort((a, b) => b[1].reduce((sum, [, count]) => sum + count, 0)
            - a[1].reduce((sum, [, count]) => sum + count, 0));
    return entries.slice(0, 10000);
}

export const personalityContextModels = Object.freeze([{ version:3 }]);

const positionKey = position => position.fen.split(' ').slice(0, 4).join(' ');
const predictionHits = (set, profile) => Uint8Array.from(set, position =>
    rankPreparedPersonality(profile, position, { explain:false })[0].code === position.chosen);
const predictionMatch = (set, profile) => predictionHits(set, profile).reduce((sum, hit) => sum + hit, 0);
const eligibleCandidates = (position, tolerance) => {
    if(position.candidates.some(candidate => !Number.isFinite(candidate.cp) || candidate.mate != null)) return [];
    const best = Math.max(...position.candidates.map(candidate => candidate.cp));
    return position.candidates.filter(candidate => best - candidate.cp <= tolerance);
};
function positionLoss(position, profile, ranking) {
    const eligible = eligibleCandidates(position, profile.tolerance);
    // Zero support must not reward a narrower loss limit during selection.
    if(!eligible.some(candidate => candidate.code === position.chosen)) return -Math.log(1e-12);
    const codes = new Set(eligible.map(candidate => candidate.code));
    const ranked = (ranking ?? rankPreparedPersonality(profile, position, { explain:false })).filter(candidate => codes.has(candidate.code));
    const best = Math.max(...eligible.map(candidate => candidate.cp));
    const scores = ranked.map(candidate => (candidate.selectionScore
        ?? personalitySelectionScore(profile, candidate.cp, best, 0, position.phase)) / personalityChoiceTemperature);
    const top = Math.max(...scores);
    return top + Math.log(scores.reduce((sum, score) => sum + Math.exp(score - top), 0))
        - scores[ranked.findIndex(candidate => candidate.code === position.chosen)];
}
function predictionLoss(set, profile) {
    if(!set.length) return null;
    let loss = 0;
    for(const position of set) loss += positionLoss(position, profile);
    return loss / set.length;
}
// One ranking per position gives both the match count and the log loss.
function predictionScores(set, profile) {
    let match = 0, loss = 0;
    for(const position of set) {
        const ranked = rankPreparedPersonality(profile, position, { explain:false });
        match += ranked[0].code === position.chosen;
        loss += positionLoss(position, profile, ranked);
    }
    return { match, loss:set.length ? loss / set.length : null };
}

function playerDepthPrior(games, player) {
    const target = player.toLowerCase();
    const ratings = games.map(({ game }) => {
        const tag = game.white.toLowerCase() === target ? game.tags.WhiteElo : game.tags.BlackElo;
        return /^\d+$/.test(tag || '') ? Number(tag) : 0;
    }).filter(rating => Number.isSafeInteger(rating) && rating > 0).sort((a, b) => a - b);
    if(!ratings.length) return { rating:null, depth:5 };
    const middle = Math.floor(ratings.length / 2);
    const rating = ratings.length % 2 ? ratings[middle] : (ratings[middle - 1] + ratings[middle]) / 2;
    const thresholds = [[3100, 18], [2900, 14], [2700, 10], [2500, 8], [2200, 6], [2000, 5], [1800, 4], [1600, 3]];
    return { rating, depth:thresholds.find(([minimum]) => rating >= minimum)?.[1] ?? 2 };
}

// One single-thread engine per spare core, capped to keep memory reasonable.
export function defaultSearchLanes(engineSettings = {}) {
    const cores = globalThis.navigator?.hardwareConcurrency || 2;
    return Math.max(1, Math.min(8, Math.floor((cores - 1) / Math.max(1, engineSettings.threads || 1))));
}

export async function estimatePersonality(text, player, { signal, onProgress = () => {}, maxSamples = 6000, binprop = false, Engine,
    contextModels = personalityContextModels, tolerance = 200, evaluationMoves = 3000, timeframe, fitDepth = false,
    fitSettings = fitDepth, focus = 'middlegame', PolicyEngine = null, engineSettings = {}, searchLimits = null,
    lanes = defaultSearchLanes(engineSettings), depth:fixedDepth = 5, compareFusion = false } = {}) {
    const started = performance.now(), timings = { engine:0, features:0, fitting:0, policy:0, total:0 };
    if(!player?.trim()) throw new Error('Choose a player.');
    if(!Number.isInteger(maxSamples) || maxSamples < 10 || maxSamples > 60000)
        throw new Error('Choose 10–60,000 training moves.');
    if(!Number.isInteger(evaluationMoves) || evaluationMoves < 5 || evaluationMoves > 3000
        || !Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1000 || !['middlegame', 'all'].includes(focus))
        throw new Error('Invalid personality evaluation settings.');
    if(!Engine) throw new Error('A chess engine is required to estimate a personality.');
    if(compareFusion && (!PolicyEngine || engineSettings.engine !== 'stockfish-18-lite-single' || searchLimits))
        throw new Error('Fusion comparison requires Maia policies and Stockfish 18 lite at exact depth.');
    if(searchLimits && fitDepth) throw new Error('Choose exact depth fitting or a search budget, not both.');
    if(!Number.isInteger(lanes) || lanes < 1 || lanes > 32) throw new Error('Choose 1-32 engine lanes.');
    if(!Number.isInteger(fixedDepth) || fixedDepth < 1 || fixedDepth > 18) throw new Error('Choose a search depth from 1 to 18.');
    const games = [...new Map(periodGames(readGames(text), timeframe).map(game => [gameKey(game), game])).values()]
        .filter(game => [game.white, game.black].some(name => name.toLowerCase() === player.toLowerCase()));
    if(games.length < 5) throw new Error('Use at least five different games for this player.');
    const groups = [[], [], []], gameGroups = [[], [], []], issues = [];
    const rules = personalityRules.filter(rule => binprop || !rule.motif);
    const sample = (items, limit) => items.length <= limit ? items
        : Array.from({ length: limit }, (_, index) => items[Math.floor((index + 0.5) * items.length / limit)]);
    games.forEach((game, index) => gameGroups[index % 5 === 0 ? 2 : index % 5 === 1 ? 1 : 0].push({ game, index }));
    const repertoire = buildRepertoire(gameGroups[0].map(({ game }) => game), player);
    const repertoireIndex = new Map(repertoire);
    const lossLimits = fitSettings ? [...new Set([tolerance, 100, 200, 300, 400, 1000].map(limit => Math.min(limit, tolerance)))] : [tolerance];
    const featureWindow = Math.max(...lossLimits);
    const depthPrior = fitDepth || searchLimits ? playerDepthPrior(gameGroups[0], player) : null;
    const estimatedDepth = searchLimits && depthPrior.rating !== null ? depthPrior.depth : null;
    const evaluationSamples = Math.min(evaluationMoves, maxSamples);
    const selectedGames = gameGroups.flatMap((group, index) =>
        sample(group, Math.ceil((index ? evaluationSamples : maxSamples) / 16) * 2)
            .map(item => ({ ...item, group: index })));
    for(let selectedIndex = 0; selectedIndex < selectedGames.length; selectedIndex++) {
        signal?.throwIfAborted();
        const { game, index, group } = selectedGames[selectedIndex], chess = new Chess(), history = [];
        if(!chess.load(game.fen)) { issues.push(`Game ${index + 1}: invalid starting position.`); continue; }
        const positions = [];
        for(const token of game.moves) {
            signal?.throwIfAborted();
            const fen = chess.fen(), side = chess.turn();
            const name = side === 'w' ? game.white : game.black;
            const legal = name.toLowerCase() === player.toLowerCase() ? verboseMoves(fen) : [];
            let played;
            try { played = playMove(chess, token); }
            catch(error) { issues.push(`Game ${index + 1}: ${error.message}`); break; }
            if(!played) { issues.push(`Game ${index + 1}: unreadable move ${token}.`); break; }
            // Share replay history without exposing later plies to a sampled move.
            if(name.toLowerCase() === player.toLowerCase() && legal.length > 1)
                positions.push({ fen, history, historyLength:history.length,
                    amount:Math.min(16, legal.length), chosen:codeOf(played),
                    phase:personalityPhase(fen) });
            history.push(fen);
        }
        const target = groups[group];
        for(const position of positions) target.push(position);
        onProgress({ stage: 'Reading games', completed: selectedIndex + 1, total: selectedGames.length });
        if(selectedIndex % 10 === 0) await yieldTask();
    }
    const sets = groups.map((positions, index) => sample(positions, index ? evaluationSamples : maxSamples).slice());
    for(const group of groups) group.length = 0;
    if(sets[0].length < 10 || sets[1].length < 5 || sets[2].length < 5)
        throw new Error('Not enough usable moves to estimate and check this player.');
    const engines = [], total = sets.reduce((sum, set) => sum + set.length, 0);
    const engineFor = lane => engines[lane] ??= new Engine(engineSettings);
    // Lanes share work in order. Fresh fixed-depth searches make results independent of which lane ran them.
    const eachPosition = async (positions, work) => {
        const results = new Array(positions.length);
        let next = 0;
        await Promise.all(Array.from({ length:Math.min(lanes, positions.length) }, async (_, lane) => {
            while(next < positions.length) {
                signal?.throwIfAborted();
                const index = next++;
                results[index] = await work(positions[index], lane);
            }
        }));
        return results;
    };
    const searches = new Map();
    const depthScores = [];
    const achievedDepths = [];
    let completed = 0;
    let depth = fixedDepth;
    try {
        const search = (position, searchDepth, lane) => {
            const searchKey = `${searchDepth}:${position.amount}:${position.fen}`;
            if(!searches.has(searchKey)) searches.set(searchKey, (async () => {
                const engine = engineFor(lane), searchStarted = performance.now();
                const candidates = await engine.search(position.fen, { amount:position.amount,
                    ...(searchLimits ? { limits:searchLimits } : { depth:searchDepth }), signal });
                if(engine.lastSearch) achievedDepths.push(engine.lastSearch.achievedDepth);
                timings.engine += (performance.now() - searchStarted) / 1000;
                return candidates;
            })());
            return searches.get(searchKey);
        };
        if(fitDepth) {
            const trainingKeys = new Set(sets[0].map(positionKey));
            const unseen = sets[1].filter(position => !repertoireIndex.has(positionKey(position)) && !trainingKeys.has(positionKey(position)));
            const middle = unseen.filter(position => position.phase === 1);
            const probe = sample(focus === 'middlegame' && middle.length >= 5 ? middle : unseen.length >= 5 ? unseen : sets[1], 48);
            const outside = sets[0].filter(position => !repertoireIndex.has(positionKey(position)));
            const middleTraining = outside.filter(position => position.phase === 1);
            const probeTraining = sample(focus === 'middlegame' && middleTraining.length >= 10 ? middleTraining
                : outside.length >= 10 ? outside : sets[0], 64);
            const startDepth = depthPrior.depth;
            const depths = depthPrior.rating === null ? [5, 2, 1, 3, 4, 6, 8]
                : [startDepth, startDepth - 1, startDepth + 1, startDepth - 2, startDepth + 2]
                    .filter(value => value >= 1 && value <= 18);
            let best = -1, bestNeutral = -1, bestLoss = Infinity, done = 0;
            for(const candidateDepth of depths) {
                const prepared = await eachPosition(probeTraining.concat(probe), async (position, lane) => {
                    const candidates = await search(position, candidateDepth, lane);
                    const featureStarted = performance.now();
                    const result = { ...position, ...preparePersonalityPosition(position.fen, candidates, {
                        history:position.history.slice(0, position.historyLength), binprop, window:featureWindow
                    }) };
                    timings.features += (performance.now() - featureStarted) / 1000;
                    onProgress({ stage:`Comparing depth ${candidateDepth}`, completed:++done,
                        total:depths.length * (probeTraining.length + probe.length) });
                    return result;
                });
                const training = prepared.slice(0, probeTraining.length), validation = prepared.slice(probeTraining.length);
                const fittingStarted = performance.now();
                const neutral = createPersonality(), neutralMatches = predictionMatch(validation, neutral);
                let matches = neutralMatches, loss = predictionLoss(validation, neutral);
                if(fitSettings) for(const limit of lossLimits) {
                    const usable = training.map(position => ({ ...position, eligible:eligibleCandidates(position, limit) }))
                        .filter(position => position.eligible.length > 1 && position.eligible.some(move => move.code === position.chosen));
                    if(usable.length < 10) continue;
                    const matrix = personalityTrainingMatrix(usable, rules);
                    for(const engineWeight of [50, 0]) await fitPersonalityWeights(matrix, rules, {
                        engineWeight, passes:40, signal, onCheckpoint:weights => {
                            const candidate = { ...neutral, tolerance:limit, engineWeight, weights };
                            const { match:score, loss:objective } = predictionScores(validation, candidate);
                            if(score > matches || score === matches && objective < loss) { matches = score; loss = objective; }
                        }
                    });
                }
                depthScores.push({ depth:candidateDepth, moves:validation.length, match:matches / validation.length,
                    baseline:neutralMatches / validation.length, loss });
                timings.fitting += (performance.now() - fittingStarted) / 1000;
                if(matches > best || matches === best && (neutralMatches > bestNeutral
                    || neutralMatches === bestNeutral && loss < bestLoss - 1e-4)) {
                    best = matches; bestNeutral = neutralMatches; bestLoss = loss; depth = candidateDepth;
                }
            }
            // Only the chosen depth is needed for fitting and reporting.
            for(const key of searches.keys()) if(!key.startsWith(`${depth}:`)) searches.delete(key);
        }
        achievedDepths.length = 0;
        await eachPosition(sets.flat(), async (position, lane) => {
            const candidates = await search(position, depth, lane);
            const featureStarted = performance.now();
            Object.assign(position, preparePersonalityPosition(position.fen, candidates, {
                history:position.history.slice(0, position.historyLength), binprop, window:featureWindow
            }));
            if(PolicyEngine) {
                position.policyHistory = [position.fen, ...position.history.slice(0, position.historyLength).slice(-7).reverse()];
                position.policyFeatureHistory = position.history.slice(0, position.historyLength);
            }
            delete position.history;
            delete position.historyLength;
            timings.features += (performance.now() - featureStarted) / 1000;
            onProgress({ stage: 'Analyzing moves', completed: ++completed, total });
        });
    } finally { for(const engine of engines) engine?.close(); }
    signal?.throwIfAborted();
    const [training, validation, heldout] = sets;
    const usable = training.filter(position => position.eligible?.length > 1
        && position.eligible.some(candidate => candidate.code === position.chosen));
    const profile = createPersonality(player);
    if(fitDepth) profile.depth = depth;
    else if(estimatedDepth !== null) profile.depth = estimatedDepth;
    profile.tolerance = tolerance;
    profile.repertoire = repertoire;
    const trainingPositions = new Set(training.map(positionKey));
    const outsideRepertoire = set => set.filter(position => !repertoireIndex.has(positionKey(position)));
    const unseen = set => outsideRepertoire(set).filter(position => !trainingPositions.has(positionKey(position)));
    const generalTraining = outsideRepertoire(usable), generalValidation = unseen(validation), styleHeldout = unseen(heldout);
    const middleTraining = generalTraining.filter(position => position.phase === 1);
    const middleValidation = generalValidation.filter(position => position.phase === 1);
    const middleFocus = focus === 'middlegame' && middleTraining.length >= 10 && middleValidation.length >= 5;
    const styleTraining = middleFocus ? middleTraining : generalTraining, styleValidation = middleFocus ? middleValidation : generalValidation;
    const hits = predictionHits, match = predictionMatch, logLoss = predictionLoss;
    const repertoireOnly = structuredClone(profile);
    const neutralHits = hits(styleValidation, repertoireOnly), neutralLoss = logLoss(styleValidation, repertoireOnly);
    const neutralMatch = neutralHits.reduce((sum, hit) => sum + hit, 0);
    let bestProfile = structuredClone(repertoireOnly), bestMatch = neutralMatch, bestLoss = neutralLoss;
    // Paired sign test against neutral play, so larger validation sets can accept smaller real gains.
    const significant = candidateProfile => {
        let won = 0, lost = 0;
        hits(styleValidation, candidateProfile).forEach((hit, index) => { won += hit && !neutralHits[index]; lost += !hit && neutralHits[index]; });
        return won - lost >= Math.max(2, 2 * Math.sqrt(won + lost));
    };
    let linearProfile = structuredClone(repertoireOnly), linearMatch = neutralMatch, linearLoss = neutralLoss;
    const fitStarted = performance.now();
    if(styleTraining.length >= 10 && styleValidation.length >= 5 && neutralLoss !== null) {
        const settings = lossLimits.flatMap(limit => [100, 50, 25, ...(fitSettings ? [0] : [])].map(engineWeight => ({ limit, engineWeight })));
        for(let index = 0; index < settings.length; index++) {
            const { limit, engineWeight } = settings[index];
            const usable = styleTraining.map(position => ({ ...position, eligible:eligibleCandidates(position, limit) }))
                .filter(position => position.eligible.length > 1 && position.eligible.some(move => move.code === position.chosen));
            if(usable.length < 10) continue;
            const matrix = personalityTrainingMatrix(usable, rules);
            await fitPersonalityWeights(matrix, rules, { engineWeight, signal,
                onCheckpoint: fitted => {
                    const weights = Object.fromEntries(Object.entries(fitted).map(([id, value]) => [id, Math.round(value)]));
                    for(const strength of [50, 100]) {
                        const candidate = { ...profile, tolerance:limit, engineWeight, strength, weights };
                        const { match:score, loss } = predictionScores(styleValidation, candidate);
                        if(loss !== null && loss <= neutralLoss && (score > linearMatch
                            || score === linearMatch && loss < linearLoss - 1e-4)) {
                            linearMatch = score; linearLoss = loss; linearProfile = structuredClone(candidate);
                        }
                    }
                },
                onProgress: (completed, passes) => onProgress({ stage:'Estimating style',
                    completed:index * passes + completed, total:settings.length * passes })
            });
        }
        if(linearMatch > bestMatch || linearMatch === bestMatch && linearLoss < bestLoss) {
            bestMatch = linearMatch; bestLoss = linearLoss; bestProfile = structuredClone(linearProfile);
        }
        const ruleWeights = linearProfile.weights;
        const modelTraining = styleTraining.map(position => ({ ...position, eligible:eligibleCandidates(position, linearProfile.tolerance) }))
            .filter(position => position.eligible.length > 1 && position.eligible.some(move => move.code === position.chosen));
        const penalties = [0.003, 0.01];
        const extras = personalityRules.filter(rule => (binprop || !rule.motif) && !personalityContextFeatureIds.includes(rule.id))
            .map(rule => rule.id);
        for(let modelIndex = 0; modelTraining.length >= 10 && modelIndex < contextModels.length; modelIndex++) {
            const { version, board = false, hidden = 16 } = contextModels[modelIndex];
            const contextual = personalityModelMatrix(modelTraining, hidden, version, { extras, board, ruleWeights });
            for(let index = 0; index < penalties.length; index++) {
                await fitPersonalityModel(contextual, { signal, seed:17 + index * 31, regularization:penalties[index],
                    onCheckpoint: learned => {
                        for(const strength of [50, 100]) {
                            const candidate = { ...linearProfile, ...learned, strength, weights:{ ...ruleWeights } };
                            const { match:score, loss } = predictionScores(styleValidation, candidate);
                            if(loss !== null && loss <= neutralLoss
                                && (score > bestMatch || score === bestMatch && loss < bestLoss)) {
                                bestMatch = score; bestLoss = loss; bestProfile = structuredClone(candidate);
                            }
                        }
                    },
                    onProgress: (completed, passes) => onProgress({ stage:'Learning context',
                        completed:(modelIndex * penalties.length + index) * passes + completed, total:contextModels.length * penalties.length * passes })
                });
            }
        }
    }
    // Small sets rarely pass the sign test, but rules that predict better than neutral still describe the player.
    if(!significant(bestProfile))
        bestProfile = structuredClone(linearLoss < neutralLoss ? linearProfile : repertoireOnly);
    if(middleFocus) for(const phase of [0, 2]) {
        const positions = generalValidation.filter(position => position.phase === phase);
        const neutral = { ...bestProfile, phases:bestProfile.phases.map((value, index) => index === phase ? 0 : value) };
        const neutralHits = hits(positions, neutral);
        let selected = 0, best = match(positions, neutral), bestLoss = logLoss(positions, neutral);
        if(positions.length >= 5) for(const influence of [50, 100]) {
            const candidate = { ...bestProfile, phases:bestProfile.phases.map((value, index) => index === phase ? influence : value) };
            const predicted = hits(positions, candidate), score = predicted.reduce((sum, value) => sum + value, 0);
            let won = 0, lost = 0;
            predicted.forEach((value, index) => { won += value && !neutralHits[index]; lost += !value && neutralHits[index]; });
            const loss = logLoss(positions, candidate);
            if(won - lost >= Math.max(2, 2 * Math.sqrt(won + lost)) && loss <= bestLoss
                && (score > best || score === best && loss < bestLoss)) {
                selected = influence; best = score; bestLoss = loss;
            }
        }
        bestProfile.phases[phase] = selected;
    }
    timings.fitting += (performance.now() - fitStarted) / 1000;
    for(const id of Object.keys(bestProfile.weights)) bestProfile.weights[id] = Math.round(bestProfile.weights[id]);
    const habitRows = set => set.map(position => {
        const played = playedMoveCategories(position.candidates, position.chosen);
        return played && { fen:position.fen, ...played };
    }).filter(Boolean);
    const habitTraining = habitRows(training.concat(validation)), habitHeldout = habitRows(heldout);
    const mistakes = fitMistakeRates(habitTraining);
    if(mistakes) bestProfile.mistakes = mistakes;
    else delete bestProfile.mistakes;
    validatePersonality(bestProfile);
    const repertoireCounts = heldout.map(position => {
        const key = position.fen.split(' ').slice(0, 4).join(' ');
        const entry = repertoireIndex.get(key);
        if(!entry) return null;
        const expected = [...entry].sort((a, b) => b[1] - a[1])[0][0];
        const candidate = position.candidates.find(move => move.code === expected);
        const bestCp = Math.max(...position.candidates.map(move => move.cp).filter(Number.isFinite));
        if(!candidate || !Number.isFinite(candidate.cp) || bestCp - candidate.cp > bestProfile.tolerance)
            return { covered: false, correct: expected === position.chosen };
        return { covered: true, correct: expected === position.chosen };
    });
    const repertoireCovered = repertoireCounts.filter(item => item?.covered);
    const phases = Object.fromEntries(['opening', 'middlegame', 'endgame'].map((name, phase) => {
        const positions = heldout.filter(position => position.phase === phase);
        const fresh = styleHeldout.filter(position => position.phase === phase);
        return [name, { moves:positions.length, match:positions.length ? match(positions, bestProfile) / positions.length : null,
            baseline:positions.length ? match(positions, createPersonality()) / positions.length : null,
            coverage:positions.length ? positions.filter(position => position.candidates.some(move => move.code === position.chosen)).length / positions.length : null,
            eligible:positions.length ? positions.filter(position => eligibleCandidates(position, bestProfile.tolerance)
                .some(move => move.code === position.chosen)).length / positions.length : null,
            unseenMoves:fresh.length, unseenMatch:fresh.length ? match(fresh, bestProfile) / fresh.length : null,
            unseenBaseline:fresh.length ? match(fresh, repertoireOnly) / fresh.length : null }];
    }));
    const primary = phases.middlegame.unseenMoves >= 5
        ? { phase:'middlegame', scope:'unseen', moves:phases.middlegame.unseenMoves, match:phases.middlegame.unseenMatch,
            baseline:phases.middlegame.unseenBaseline }
        : { phase:'all', scope:'all', moves:heldout.length, match:match(heldout, bestProfile) / heldout.length,
            baseline:match(heldout, createPersonality()) / heldout.length };
    const engineSettingsUsed = engines.find(Boolean)?.settings;
    const recommendation = { engine:engineSettingsUsed?.engine.startsWith('stockfish-19') ? 'Stockfish 19'
        : engineSettingsUsed?.engine === 'stockfish-18-lite-single' ? 'Stockfish 18 lite' : 'Stockfish 17 lite',
        settings:{ ...engineSettingsUsed, depth:searchLimits ? null : depth, limits:searchLimits, candidates:16, freshHash:true },
        personality:{ tolerance:bestProfile.tolerance, engineWeight:bestProfile.engineWeight ?? 100, strength:bestProfile.strength,
            phases:[...bestProfile.phases] },
        selection:{ phase:middleFocus ? 'middlegame' : 'all', scope:'unseen', moves:styleValidation.length,
            match:styleValidation.length ? match(styleValidation, bestProfile) / styleValidation.length : null },
        note:'Selected on validation games. Use the same engine and candidate count for comparable results. Other engines can use the PBIN, but their move agreement may differ.' };
    let policyComparison = null, policyBlend = null, fusionComparison = null, fusionProfile = null;
    if(PolicyEngine && styleValidation.length >= 5) {
        const comparator = new PolicyEngine();
        const startingElo = Math.max(600, Math.min(2600, Math.round(playerDepthPrior(gameGroups[0], player).rating ?? 1500)));
        const elos = startingElo >= 2400 ? [startingElo, startingElo - 200, startingElo - 400]
            : startingElo <= 800 ? [startingElo, startingElo + 200, startingElo + 400] : [startingElo, startingElo - 200, startingElo + 200];
        const validationProbe = sample(styleValidation, 256), heldoutProbe = sample(heldout, 256);
        const rate = (set, predicted) => set.length
            ? set.reduce((sum, position, index) => sum + Number(predicted[index] === position.chosen), 0) / set.length : null;
        const predict = async (positions, elo) => {
            const predictions = await comparator.predict(positions, { elo, signal,
                onProgress:progress => onProgress({ ...progress, stage:`Comparing Maia 3 Elo ${elo}` }) });
            if(!Array.isArray(predictions) || predictions.length !== positions.length
                || predictions.some(move => typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(move)))
                throw new Error('The policy engine returned an invalid comparison.');
            return predictions;
        };
        const policyStarted = performance.now(), ratingScores = [];
        // Maia 3 candidates share one value, so the PBIN ranks them by policy plus style.
        const fitPolicyBlend = async elo => {
            const prepare = async (positions, label) => {
                const policies = await comparator.policies(positions, { elo, signal,
                    onProgress:progress => onProgress({ ...progress, stage:`Maia 3 ${label}` }) });
                if(!Array.isArray(policies) || policies.length !== positions.length || policies.some(policy => !Array.isArray(policy)
                    || !policy.length || policy.some(([code, probability]) => typeof code !== 'string'
                    || !/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(code) || !(probability >= 0 && probability <= 1))))
                    throw new Error('The policy engine returned an invalid comparison.');
                return positions.map((position, index) => ({ ...position, ...preparePersonalityPosition(position.fen,
                    policies[index].slice(0, 16).map(([code, policy]) => ({ code, cp:0, mate:null, policy })),
                    { history:position.policyFeatureHistory, binprop, window:featureWindow }) }));
            };
            const originals = sample(styleValidation, 600), heldoutSample = sample(heldout, 1000);
            const trainingSet = (await prepare(sample(styleTraining, 1500), 'training'))
                .filter(position => position.eligible.length > 1 && position.eligible.some(move => move.code === position.chosen));
            const validationSet = await prepare(originals, 'validation'), heldoutSet = await prepare(heldoutSample, 'check');
            const pure = { ...structuredClone(repertoireOnly), policyWeight:100 };
            const pureHits = hits(validationSet, pure), pureLoss = logLoss(validationSet, pure);
            let best = pure, bestScore = pureHits.reduce((sum, hit) => sum + hit, 0), bestLoss = pureLoss;
            if(trainingSet.length >= 10) for(const policyWeight of [100, 70, 50]) {
                const matrix = personalityTrainingMatrix(trainingSet, rules, { policyWeight });
                await fitPersonalityWeights(matrix, rules, { engineWeight:100, signal, onCheckpoint:fitted => {
                    const weights = Object.fromEntries(Object.entries(fitted).map(([id, value]) => [id, Math.round(value)]));
                    for(const strength of [50, 100]) {
                        const candidate = { ...pure, policyWeight, strength, weights };
                        const predicted = hits(validationSet, candidate), score = predicted.reduce((sum, hit) => sum + hit, 0);
                        const loss = logLoss(validationSet, candidate);
                        let won = 0, lost = 0;
                        predicted.forEach((hit, index) => { won += hit && !pureHits[index]; lost += !hit && pureHits[index]; });
                        if(loss <= pureLoss && won - lost >= Math.max(2, 2 * Math.sqrt(won + lost))
                            && (score > bestScore || score === bestScore && loss < bestLoss)) {
                            best = structuredClone(candidate); bestScore = score; bestLoss = loss;
                        }
                    }
                } });
            }
            const rateOf = (set, candidate) => set.length ? match(set, candidate) / set.length : null;
            const blendPhases = Object.fromEntries(['opening', 'middlegame', 'endgame'].map((name, phase) => {
                const positions = heldoutSet.filter(position => position.phase === phase);
                const fresh = positions.filter(position => !repertoireIndex.has(positionKey(position)) && !trainingPositions.has(positionKey(position)));
                return [name, { moves:positions.length, match:rateOf(positions, best), baseline:rateOf(positions, pure),
                    unseenMoves:fresh.length, unseenMatch:rateOf(fresh, best), unseenBaseline:rateOf(fresh, pure) }];
            }));
            const stockfish = rateOf(originals, bestProfile), validationMatch = bestScore / validationSet.length;
            return { elo, policyWeight:best.policyWeight, strength:best.strength, profile:best,
                validation:{ moves:validationSet.length, match:validationMatch, maiaMatch:rateOf(validationSet, pure), stockfishMatch:stockfish },
                heldout:{ moves:heldoutSet.length, match:rateOf(heldoutSet, best), maiaMatch:rateOf(heldoutSet, pure),
                    coverage:heldoutSet.filter(position => position.candidates.some(move => move.code === position.chosen)).length / heldoutSet.length },
                phases:blendPhases, preferred:validationMatch > stockfish };
        };
        let elo = startingElo, validationMatch = -1, heldoutPredictions;
        try {
            for(const rating of elos) {
                const score = rate(validationProbe, await predict(validationProbe, rating));
                ratingScores.push({ elo:rating, moves:validationProbe.length, match:score });
                if(score > validationMatch) { elo = rating; validationMatch = score; }
            }
            heldoutPredictions = await predict(heldoutProbe, elo);
            policyBlend = await fitPolicyBlend(elo);
            if(compareFusion) {
                const originals = sample(styleValidation, 600), check = sample(heldout, 1000);
                const prepare = async positions => {
                    const policies = await comparator.policies(positions.map(position => ({ ...position, policyHistory:[position.fen] })),
                        { elo, signal, onProgress:progress => onProgress({ ...progress, stage:'Preparing Fusion policies' }) });
                    return positions.map((position, index) => ({
                        original:position, fusion:prepareFusionPosition(position, policies[index])
                    }));
                };
                const validationSet = await prepare(originals);
                let selected = null, selectedProfile = null, best = -1, done = 0;
                const profiles = [bestProfile, repertoireOnly];
                const configurations = ['Balanced', 'Aggressive', 'Solid', 'Human'].flatMap(Personality =>
                    [25, 60, 85].flatMap(weight => [50, 150].map(window => ({ ...fusionOptions(),
                        Personality, 'Stockfish Weight':weight, 'Score Window':window, UCI_Elo:elo, Enemy_Elo:elo,
                        'Personal Variation':0, Randomness:0, MultiPV:16, 'Candidate Moves':16,
                        'Max Centipawn Loss':tolerance, Hash:engineSettingsUsed.hashMb }))));
                const preparedFor = (row, options) => {
                    const candidates = rankFusionPosition(row.fusion, options);
                    if(!candidates.length) throw new Error('Fusion comparison returned no candidates.');
                    return { ...row.original, ...preparePersonalityPosition(row.original.fen, candidates, {
                        history:row.original.policyFeatureHistory, binprop, window:featureWindow
                    }) };
                };
                for(const options of configurations) {
                    signal?.throwIfAborted();
                    const positions = validationSet.map(row => preparedFor(row, options));
                    for(const profile of profiles) {
                        const score = match(positions, profile);
                        if(score > best) { best = score; selected = options; selectedProfile = structuredClone(profile); }
                    }
                    onProgress({ stage:'Comparing Fusion settings', completed:++done, total:configurations.length });
                    await yieldTask();
                }
                const checked = (await prepare(check)).map(row => preparedFor(row, selected));
                const rateOf = set => set.length ? match(set, selectedProfile) / set.length : null;
                const phases = Object.fromEntries(['opening', 'middlegame', 'endgame'].map((name, phase) => {
                    const positions = checked.filter(position => position.phase === phase);
                    const fresh = positions.filter(position => !repertoireIndex.has(positionKey(position))
                        && !trainingPositions.has(positionKey(position)));
                    return [name, { moves:positions.length, match:rateOf(positions), unseenMoves:fresh.length, unseenMatch:rateOf(fresh) }];
                }));
                fusionComparison = { settings:selected, validation:{ moves:originals.length, match:best / originals.length },
                    heldout:{ moves:checked.length, match:rateOf(checked) }, phases,
                    fallbackMoves:checked.filter(position => position.candidates[0]?.maiaFallback).length,
                    configurations:configurations.length,
                    preferred:best / originals.length > Math.max(policyBlend.validation.match,
                        match(originals, bestProfile) / originals.length) };
                fusionProfile = selectedProfile;
            }
        } finally { comparator.close(); }
        timings.policy = (performance.now() - policyStarted) / 1000;
        const stockfishValidation = match(validationProbe, bestProfile) / validationProbe.length;
        policyComparison = { engine:'Maia 3', withPersonality:false, settings:{ elo, temperature:0 },
            ratingScores,
            validation:{ moves:validationProbe.length, match:validationMatch, stockfishMatch:stockfishValidation,
                phase:middleFocus ? 'middlegame' : 'all', scope:'unseen' },
            heldout:{ moves:heldoutProbe.length, match:rate(heldoutProbe, heldoutPredictions),
                stockfishMatch:match(heldoutProbe, bestProfile) / heldoutProbe.length },
            phases:Object.fromEntries(['opening', 'middlegame', 'endgame'].map((name, phase) => {
                const indexes = heldoutProbe.map((position, index) => position.phase === phase ? index : -1).filter(index => index >= 0);
                const fresh = indexes.filter(index => !repertoireIndex.has(positionKey(heldoutProbe[index]))
                    && !trainingPositions.has(positionKey(heldoutProbe[index])));
                return [name, { moves:indexes.length, match:rate(indexes.map(index => heldoutProbe[index]),
                    indexes.map(index => heldoutPredictions[index])), unseenMoves:fresh.length,
                    unseenMatch:rate(fresh.map(index => heldoutProbe[index]), fresh.map(index => heldoutPredictions[index])) }];
            })),
            preferred:validationMatch > stockfishValidation,
            note:'Maia 3 without the PBIN, selected by validation agreement only. Human outcome scores are not Stockfish centipawns. Use DoppelMaia to train a neural model.' };
    }
    const report = { player, games: games.length, analyzedGames: selectedGames.length, requestedTraining:maxSamples,
        training: training.length, usable: usable.length, depth:searchLimits ? null : depth, searchLimits, lanes,
        achievedDepth:achievedDepths.length ? { min:achievedDepths.reduce((a, b) => Math.min(a, b), Infinity),
            max:achievedDepths.reduce((a, b) => Math.max(a, b), -Infinity),
            mean:achievedDepths.reduce((sum, value) => sum + value, 0) / achievedDepths.length } : null,
        ...(fitDepth ? { depthRating:depthPrior.rating, depthStart:depthPrior.depth }
            : estimatedDepth !== null ? { depthRating:depthPrior.rating, estimatedDepth } : {}),
        validation: validation.length, heldout: heldout.length,
        match: match(heldout, bestProfile) / heldout.length,
        baseline: match(heldout, createPersonality()) / heldout.length,
        repertoireMatch: repertoireCovered.length
            ? repertoireCovered.filter(item => item.correct).length / repertoireCovered.length : null,
        repertoireCoverage: repertoireCovered.length / heldout.length,
        repertoirePositions: repertoire.length,
        coverage: heldout.filter(position => position.candidates.some(candidate => candidate.code === position.chosen)).length / heldout.length,
        eligible: heldout.filter(position => eligibleCandidates(position, bestProfile.tolerance)
            .some(candidate => candidate.code === position.chosen)).length / heldout.length,
        phases, primary, recommendation, policyComparison,
        policyBlend:policyBlend ? { ...policyBlend, profile:undefined } : null,
        fusionComparison,
        policyComparisonReason:PolicyEngine && styleValidation.length < 5 ? 'Not enough unseen validation moves to compare Maia 3.' : null,
        selectionFocus:middleFocus ? 'middlegame' : 'all',
        depthScores,
        styleSamples: styleTraining.length,
        maxLoss:tolerance,
        styleReason:usable.length < 10 ? 'Too few observed moves within Max loss to fit style. The repertoire and mistake habits are still learned.' : null,
        validationStyleMoves: styleValidation.length,
        validationBestGain: bestMatch - neutralMatch,
        validationBestLogLoss: bestLoss,
        validationBaselineLogLoss: neutralLoss,
        unseenMoves: styleHeldout.length,
        unseenMatch: styleHeldout.length ? match(styleHeldout, bestProfile) / styleHeldout.length : null,
        unseenBaseline: styleHeldout.length ? match(styleHeldout, repertoireOnly) / styleHeldout.length : null,
        unseenLinearMatch: styleHeldout.length ? match(styleHeldout, linearProfile) / styleHeldout.length : null,
        logLoss: logLoss(styleHeldout, bestProfile),
        baselineLogLoss: logLoss(styleHeldout, repertoireOnly),
        model:bestProfile.model ? 'context' : personalityRules.some(rule => bestProfile.weights[rule.id]) ? 'rules' : 'repertoire',
        modelVersion:bestProfile.model?.version || null,
        neutral: !bestProfile.model && !personalityRules.some(rule => bestProfile.weights[rule.id]),
        mistakes:mistakes ? { rates:averageMistakeRates(habitHeldout), moves:habitHeldout.length,
            logLoss:mistakeLogLoss(mistakes, habitHeldout), baselineLogLoss:mistakeLogLoss(null, habitHeldout) } : null,
        timings, issues };
    timings.total = (performance.now() - started) / 1000;
    // Maia 3 plus the PBIN wins only when it beats the Stockfish fit on validation games.
    const chosen = fusionComparison?.preferred ? fusionProfile : policyBlend?.preferred ? policyBlend.profile : bestProfile;
    if(mistakes) chosen.mistakes = structuredClone(mistakes);
    if(policyBlend?.preferred) report.recommendation = { engine:'Maia 3',
        settings:{ elo:policyBlend.elo, candidates:16 },
        personality:{ policyWeight:policyBlend.policyWeight, strength:policyBlend.strength },
        selection:{ phase:middleFocus ? 'middlegame' : 'all', scope:'unseen', ...policyBlend.validation },
        stockfish:recommendation,
        note:'Selected on validation games. Run Maia 3 at this Elo with 16 candidates so the PBIN can read its move probabilities. On other engines the PBIN keeps its style weights but loses the policy part.' };
    if(fusionComparison?.preferred) report.recommendation = { engine:'Fusion',
        settings:{ depth, candidates:16, options:fusionComparison.settings },
        personality:{ tolerance:chosen.tolerance, strength:chosen.strength },
        selection:{ phase:middleFocus ? 'middlegame' : 'all', scope:'unseen', ...fusionComparison.validation },
        stockfish:recommendation,
        note:'Uses the native Fusion blend with Stockfish 18 lite. Set the listed UCI options, depth and 16 candidates. Maia fallback can bypass tactical safety when no mixed candidate qualifies.' };
    chosen.estimate = { ...report, issues: issues.length };
    signal?.throwIfAborted();
    return { profile: chosen, report };
}

export async function playPersonalityBatch(profile, { games = 10, depth = 5, lanes = 2, maxPlies = 320,
    signal, onProgress = () => {}, Engine, initialFen = null, baselineProfile = null, followHabits = false, random = Math.random } = {}) {
    validatePersonality(profile);
    if(baselineProfile) validatePersonality(baselineProfile);
    if(!Number.isInteger(games) || games < 2 || games > 200 || games % 2
        || !Number.isInteger(depth) || depth < 1 || depth > 18 || !Number.isInteger(lanes) || lanes < 1 || lanes > 16)
        throw new Error('Choose 2–200 even games, depth 1–18 and 1–16 boards.');
    if(!Number.isInteger(maxPlies) || maxPlies < 1 || maxPlies > 512) throw new Error('Choose a move limit of 1–512 plies.');
    if(typeof followHabits !== 'boolean' || typeof random !== 'function') throw new Error('Invalid personality habit test settings.');
    if(initialFen && !new Chess().load(initialFen)) throw new Error('Invalid batch starting position.');
    signal?.throwIfAborted();
    const results = [], metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality: 0, neutral: 0 }]));
    const comparison = baselineProfile && { profileA:structuredClone(baselineProfile), choices:0, changed:0,
        metrics:Object.fromEntries(personalityRules.map(rule => [rule.id, { a:0, b:0 }])) };
    let next = 0, changed = 0, choices = 0, cpLoss = 0, scoredChoices = 0, styleMoves = 0, neutralMoves = 0;
    let styleFitEarned = 0, styleFitPossible = 0, styleFitChoices = 0;
    const engines = [];
    const binpropIds = personalityRules.filter(rule => rule.motif && [profile, baselineProfile].some(candidate =>
        candidate && (candidate.weights[rule.id] || candidate.model?.extras?.includes(rule.id)))).map(rule => rule.motif.code);
    const binprop = binpropIds.length > 0;
    const amount = profile.estimate?.recommendation?.settings?.candidates ?? (profile.policyWeight > 0 ? 16 : 8);
    const openings = [
        [], ['e4', 'e5', 'Nf3', 'Nc6'], ['d4', 'd5', 'c4', 'e6'], ['e4', 'c5', 'Nf3', 'd6'],
        ['d4', 'Nf6', 'c4', 'g6'], ['e4', 'e6', 'd4', 'd5'], ['c4', 'e5', 'Nc3', 'Nf6'],
        ['e4', 'c6', 'd4', 'd5']
    ];
    const play = async (engine, lane) => {
        while(next < games) {
            signal?.throwIfAborted();
            const index = next++, chess = new Chess(initialFen || startFen), history = [];
            if(!initialFen) for(const move of openings[Math.floor(index / 2) % openings.length]) chess.move(move);
            const personalitySide = index % 2 === 0 ? 'w' : 'b';
            for(let ply = 0; ply < maxPlies && !chess.game_over(); ply++) {
                signal?.throwIfAborted();
                const fen = chess.fen(), legal = verboseMoves(fen);
                const candidates = await engine.search(fen, { amount: Math.min(amount, legal.length), depth, newGame:ply === 0, signal, history });
                const own = chess.turn() === personalitySide;
                // Habit categories can contain scored moves even when another candidate has a mate or no score.
                const prepared = own ? { ...preparePersonalityPosition(fen, followHabits
                    ? candidates.filter(candidate => Number.isFinite(candidate.cp) && candidate.mate == null) : candidates, {
                    history, binprop, binpropIds, context:Boolean(profile.model || baselineProfile?.model),
                    window:followHabits ? Infinity : Math.max(profile.tolerance, baselineProfile?.tolerance ?? 0)
                }), candidates } : null;
                const draws = own && followHabits ? [random(), random()] : [];
                let styleRanking = [];
                const pick = candidateProfile => {
                    if(!followHabits || !candidateProfile.mistakes || engine.policyEngine) {
                        const ranked = rankPreparedPersonality(candidateProfile, prepared, { history });
                        if(candidateProfile === profile) styleRanking = ranked;
                        return ranked[0];
                    }
                    let draw = 0;
                    const nextRandom = () => draws[draw++ % draws.length];
                    return selectMistakeCandidate(candidateProfile.mistakes, fen, candidates, {
                        mergeSafe:hasPersonalityBias(candidateProfile), random:nextRandom,
                        pickFromGroup:group => {
                            const ranked = rankPreparedPersonality(candidateProfile, { ...prepared, candidates:group }, { history });
                            if(candidateProfile === profile) styleRanking = ranked;
                            return ranked.some(move => move.personality) ? ranked[0] : group[Math.floor(nextRandom() * group.length)];
                        }
                    });
                };
                const selected = own ? pick(profile) : candidates[0], feature = prepared?.featuresByCode.get(selected.code)
                    ?? moveFeatures(fen, [selected.code], { history, binprop, binpropIds })[0];
                const bucket = own ? 'personality' : 'neutral';
                for(const rule of personalityRules) metrics[rule.id][bucket] += feature.features[rule.id] || 0;
                if(own) {
                    const styled = styleRanking.filter(move => Number.isFinite(move.personality?.bias));
                    if(styled.length > 1) {
                        const usePolicy = profile.policyWeight > 0 && styled.every(move => Number.isFinite(move.policy));
                        const preferences = styled.map(move => move.personality.bias
                            + (usePolicy ? personalityPolicyBonus(profile, move.policy) : 0));
                        const selectedIndex = styled.findIndex(move => move.code === selected.code);
                        const lowest = Math.min(...preferences), highest = Math.max(...preferences);
                        if(selectedIndex >= 0 && highest - lowest > 1e-9) {
                            styleFitEarned += preferences[selectedIndex] - lowest;
                            styleFitPossible += highest - lowest;
                            styleFitChoices++;
                        }
                    }
                    if(comparison) {
                        const baseline = pick(baselineProfile);
                        const baselineFeature = baseline.code === selected.code ? feature
                            : prepared.featuresByCode.get(baseline.code)
                                ?? moveFeatures(fen, [baseline.code], { history, binprop, binpropIds })[0];
                        comparison.choices++;
                        if(baseline.code !== selected.code) comparison.changed++;
                        for(const rule of personalityRules) {
                            comparison.metrics[rule.id].b += feature.features[rule.id] || 0;
                            comparison.metrics[rule.id].a += baselineFeature.features[rule.id] || 0;
                        }
                    }
                    styleMoves++;
                    choices++;
                    if(selected.code !== candidates[0].code) changed++;
                    if(!engine.policyEngine && Number.isFinite(selected.cp) && Number.isFinite(candidates[0].cp)
                        && selected.mate == null && candidates[0].mate == null) {
                        cpLoss += Math.max(0, candidates[0].cp - selected.cp);
                        scoredChoices++;
                    }
                } else neutralMoves++;
                if(!chess.move({ from: selected.code.slice(0, 2), to: selected.code.slice(2, 4), promotion: selected.code[4] }))
                    throw new Error('Batch engine returned an illegal move.');
                history.push(fen);
                if(ply % 4 === 0) onProgress({ completed: results.length, total: games, fen: chess.fen(), lane });
            }

            const result = chess.in_checkmate() ? (chess.turn() === 'w' ? '0-1' : '1-0')
                : chess.game_over() ? '1/2-1/2' : '*';
            chess.header('White', personalitySide === 'w' ? profile.name : 'Neutral', 'Black', personalitySide === 'b' ? profile.name : 'Neutral',
                'Result', result, 'Event', 'BookSmith personality test');
            const score = result === '*' ? null : result === '1/2-1/2' ? 0.5 : (result === '1-0') === (personalitySide === 'w') ? 1 : 0;
            results.push({ index, score, result, pgn: chess.pgn(), capped: result === '*' });
            onProgress({ completed: results.length, total: games, fen: chess.fen(), lane });
        }
    };
    try {
        for(let lane = 0; lane < Math.min(lanes, games); lane++) engines.push(new Engine());
        await Promise.all(engines.map((engine, lane) => play(engine, lane)));
        if(comparison && comparison.choices) for(const values of Object.values(comparison.metrics)) {
            values.b /= comparison.choices;
            values.a /= comparison.choices;
        }
        return { games: results.sort((a, b) => a.index - b.index), changed, choices, scoredChoices,
            styleFit:{ score:styleFitPossible ? styleFitEarned / styleFitPossible : null, choices:styleFitChoices },
            followHabits, policyEngine:Boolean(engines[0]?.policyEngine), cpLoss: scoredChoices ? cpLoss / scoredChoices : 0,
            metrics: Object.fromEntries(Object.entries(metrics).map(([id, values]) => [id, {
                personality: styleMoves ? values.personality / styleMoves : 0, neutral: neutralMoves ? values.neutral / neutralMoves : 0
            }])), ...(comparison ? { comparison } : {}) };
    } finally { engines.forEach(engine => engine.close()); }
}

