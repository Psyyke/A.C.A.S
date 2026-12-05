import { replayPvAsync } from '../misc/moveNotation.js';
import { parseVariantMove } from '../misc/variantPosition.js';
import { filterHintMoves } from '../misc/learningHints.js';

export const futureMoveKeys = ['showFutureMoves', 'futureMoveCount', 'futureMovesOnHover'];

// The ghost the engine processor keeps when the suggested piece moves again after the reply.
function isSamePieceGhost(ghost, normal, fen) {
    const parent = ghost.parentMove;
    return Boolean(parent) && normal.player?.[0] === parent.from && normal.player?.[1] === parent.to
        && normal.player?.[1] === ghost.player?.[0]
        && (!ghost.positionFen || ghost.positionFen === fen && normal.playerUci === parent.uci
            && normal.opponentUci === ghost.afterReply)
        && (!parent.shot || normal.playerUci === parent.uci);
}

// The reply is drawn from the suggestion itself, like it always was. This adds our next move
// on the live board and replays the full line for the viewer.
export async function collectFutureMoves(normalMoves, ghosts, { enabled, count, fen, hints, isCurrent = () => true }) {
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(count) || 1)));
    const allowMove = hints ? move => filterHintMoves([move], hints, move.fen).length > 0 : null;
    const moves = [];
    const lines = [];
    const visible = normalMoves.filter(normal => !normal.playerHidden);
    for(const normal of normalMoves) {
        if(normal.playerHidden || normal.hintDetail !== 'full') continue;
        const frames = enabled && normal.pv?.length
            ? await replayPvAsync(normal.pv, { ...normal, pvLimit: limit + 1 }, allowMove, isCurrent) : [];
        if(!isCurrent()) return { moves: [], lines: [] };
        if(frames.length) lines.push({ move: normal, frames, rank: visible.indexOf(normal), total: visible.length });
        const next = limit >= 2 && frames.length > 2 ? parseVariantMove(normal.pv[2]) : null;
        const ghost = next ? {
            ...normal, player: [next.from, next.to], playerUci: next.uci, playerPromotion: next.promotion,
            opponent: [null, null], opponentUci: null, isFuture: true,
            parentMove: parseVariantMove(normal.playerUci), afterReply: normal.opponentUci
        } : ghosts.find(move => isSamePieceGhost(move, normal, fen));
        if(ghost) moves.push(enabled ? { ...ghost, futureLine: true } : ghost);
    }
    return {
        moves: moves.filter((move, index) => index === moves.findIndex(other => other.playerUci === move.playerUci)
            && !normalMoves.some(normal => !normal.playerHidden && normal.playerUci === move.playerUci)),
        lines
    };
}

// Predicted Opponent Move became the first step of Future Moves. Anyone who had it on keeps
// seeing just the reply, and only on hover unless they had it constantly visible.
export function migrateFutureMoveSettings(config) {
    let changed = false;
    const migrate = scope => {
        if(!scope || typeof scope !== 'object') return;
        if(typeof scope.showOpponentMoveGuess === 'boolean' && scope.showFutureMoves === undefined) {
            scope.showFutureMoves = scope.showOpponentMoveGuess;
            if(scope.showOpponentMoveGuess) {
                scope.futureMoveCount ??= 1;
                scope.futureMovesOnHover ??= scope.showOpponentMoveGuessConstantly !== true;
            }
        }
        const curves = scope.dynamicSettings;
        if(curves?.showOpponentMoveGuess !== undefined && curves.showFutureMoves === undefined)
            curves.showFutureMoves = curves.showOpponentMoveGuess;
        for(const target of [scope, curves]) {
            for(const key of ['showOpponentMoveGuess', 'showOpponentMoveGuessConstantly']) {
                if(target && Object.hasOwn(target, key)) {
                    delete target[key];
                    changed = true;
                }
            }
        }
    };
    migrate(config?.global);
    Object.values(config?.global?.profiles || {}).forEach(migrate);
    Object.values(config?.instance || {}).forEach(instance => {
        migrate(instance);
        Object.values(instance?.profiles || {}).forEach(migrate);
    });
    return changed;
}
