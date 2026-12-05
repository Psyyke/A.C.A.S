// Win chance from centipawns, using Lichess's fit to real game results (same constant as moveGrade.js).
// Scores past ±10 pawns are clamped like Lichess does, since the fit says nothing useful out there.
const WIN_CHANCE_SLOPE = 0.00368208;
const winShare = centipawns => 1 / (1 + Math.exp(-WIN_CHANCE_SLOPE * Math.max(-1000, Math.min(1000, centipawns))));

// UCI scores describe the side being analyzed, not necessarily White or the player.
// Both the eval bar and dynamic settings consume this conversion.
export function evaluationForPlayer(score, mate, analyzedColor, playerColor) {
    if(score == null || score === '' || !Number.isFinite(Number(score))
        || !['w', 'b'].includes(analyzedColor) || !['w', 'b'].includes(playerColor)) return null;

    const numericScore = Number(score);
    // Mate 0 means the analyzed side is already checkmated.
    const analyzedEvaluation = mate ? (numericScore > 0 ? 1000 : -1000) : numericScore;
    const playerEvaluation = analyzedColor === playerColor ? analyzedEvaluation : -analyzedEvaluation;
    const whiteEvaluation = analyzedColor === 'w' ? analyzedEvaluation : -analyzedEvaluation;
    const whiteAdvantage = mate ? (whiteEvaluation > 0 ? 1 : 0) : winShare(whiteEvaluation);

    return { playerEvaluation, whiteEvaluation, whiteAdvantage };
}

// A principal variation keeps its root score all the way down, only a mate gets closer with each ply.
export function lineEvaluation(cp, mate, analyzedColor, plies = 0, digits = 1) {
    const hasMate = mate != null && mate !== '' && Number.isFinite(Number(mate));
    const score = hasMate ? Number(mate) : cp;
    const evaluation = evaluationForPlayer(score, hasMate, analyzedColor, 'w');
    if(!evaluation) return null;
    if(!hasMate) {
        const pawns = evaluation.whiteEvaluation / 100;
        return { ...evaluation, text: `${pawns > 0 ? '+' : ''}${pawns.toFixed(digits)}` };
    }
    // The mating side moves on even plies when it is the analyzed side, odd plies otherwise.
    const left = score > 0 ? score - Math.ceil(plies / 2) : -score - Math.floor(plies / 2);
    const sign = evaluation.whiteEvaluation > 0 ? '' : '-';
    return { ...evaluation, text: left > 0 ? `${sign}M${left}` : '#' };
}