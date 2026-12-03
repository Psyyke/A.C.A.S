import { rankPersonality, validatePersonality } from './personality.js';
export { hasPersonalityBias } from './personality.js';

export function parsePersonalitySetting(value) {
    return value ? validatePersonality(JSON.parse(value)) : null;
}

export function rankProfileMoves(instance, profile, fen, moves) {
    const variables = instance.pV[profile];
    if(!variables?.personality || variables.learningMode || variables.onlyShowWarningMoves
        || variables.useChess960 || !['chess', 'standard', 'normal'].includes(variables.chessVariant || 'chess')
        || moves.some(move => move.playerHidden || move.hintDetail && move.hintDetail !== 'full')) return moves;
    const analyzedFen = moves[0]?.fen ?? fen;
    const reversed = fen.split(' ');
    reversed[3] = '-';
    const withoutEnPassant = reversed.join(' ');
    reversed[1] = reversed[1] === 'w' ? 'b' : 'w';
    if(analyzedFen !== fen && analyzedFen !== withoutEnPassant && analyzedFen !== reversed.join(' ')
        || moves.some(move => move.fen && move.fen !== analyzedFen))
        throw new Error('Personality candidates have inconsistent search positions.');
    const candidates = moves.map(move => ({ code: move.playerUci
        || `${move.player?.[0]}${move.player?.[1]}${move.playerPromotion || ''}`, cp: move.cp, mate: move.mate,
        ...(Number.isFinite(move.policy) ? { policy: move.policy } : {}), source: move }));
    const ranked = rankPersonality(variables.personality, analyzedFen, candidates, {
        history: analyzedFen === fen || analyzedFen === withoutEnPassant
            ? instance.gameStateHistory?.map(state => state.fen?.full).filter(Boolean) || [] : []
    });
    if(ranked === candidates) return moves;
    const best = variables.hintCandidates?.fen === fen ? variables.hintCandidates.moves.find(move => !move.isFuture) : moves[0];
    return ranked.map(candidate => candidate.personality
        ? { ...candidate.source, personality: candidate.personality, engineBest: best?.engineBest || best || moves[0] }
        : candidate.source);
}
