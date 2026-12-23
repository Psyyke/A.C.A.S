// Deterministic Positional Narrative Engine for Pena v2 (zero LLM, < 0.5 ms per call).
// Classifies moves by strategic role, wing, tempo style, and multi-ply plan context so
// WHAT_IF_MOVE, WHY#1, WHY#2, and SECOND_OPTION weave grounded chess storytelling from
// board-verified heuristics and pre-processed narrative banks.

import { safeChess, listPieces, otherColor, PIECE_VALUES } from './board-analysis.js';
import { flattenNestedParens } from './phrase-selector.js';

const FILES = 'abcdefgh';

function getWingOfSquare(sq) {
    if (!sq || sq.length < 2) return 'center';
    const f = sq[0];
    if ('abc'.includes(f)) return 'queenside';
    if ('fgh'.includes(f)) return 'kingside';
    return 'center';
}

function stripTrailingPeriod(str) {
    return String(str || '').trim().replace(/[.]+$/g, '').trim();
}

function lowercaseFirst(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    if (/^(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|White|Black)\b/.test(s)) return s;
    return `${s[0].toLowerCase()}${s.slice(1)}`;
}

function capitalizeFirst(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    return `${s[0].toUpperCase()}${s.slice(1)}`;
}

function verifyBishopOnHome(boardBefore, color, sq) {
    if (!boardBefore || !sq) return false;
    const p = boardBefore.get(sq);
    return Boolean(p && p.color === color && p.type === 'b');
}

function buildVerifiedShortGoal(step, { boardBefore, moverColor, oppSide, isEndgame }) {
    if (!step?.ok) return 'improves your piece placement';
    const me = moverColor || step.moverColor || 'w';
    const oppPoss = `${oppSide || (me === 'w' ? 'Black' : 'White')}'s`;
    const homeRank = me === 'w' ? 1 : 8;
    const fromRank = Number(step.from?.[1] || 0);
    const toRank = Number(step.to?.[1] || 0);
    const wing = getWingOfSquare(step.to);

    if (step.givesMate) return 'delivers checkmate';
    if (step.isCheckEvasion) return 'gets your king out of check';
    if (step.parriesMate && step.parriedThreat) {
        return `stops ${oppPoss} ${step.parriedThreat.san} checkmate threat`;
    }
    if (step.evadesCapture && step.evadesCapture.attackerPiece) {
        return `saves your ${step.pieceName} from ${step.evadesCapture.attackerPiece} on ${step.evadesCapture.attackerSq}`;
    }
    if (step.directFork?.targets?.length >= 2) {
        return `hits ${oppPoss} ${step.directFork.targets[0].pieceName} on ${step.directFork.targets[0].sq} and ${step.directFork.targets[1].pieceName} on ${step.directFork.targets[1].sq} at once`;
    }
    if (step.createdPin) {
        return `pins ${oppPoss} ${step.createdPin.pinnedPiece} on ${step.createdPin.pinnedSq}`;
    }
    if (step.capturedName) {
        if (step.seePawns > 0) return `wins ${oppPoss} ${step.capturedName} on ${step.to}`;
        return `trades off ${oppPoss} ${step.capturedName} on ${step.to}`;
    }
    if (step.castlesKing) return 'tucks your king to safety';

    const qm = step.quietMotif || null;
    if (qm) {
        if (qm.kind === 'MINORITY_ATTACK_PUSH') return `pushes the minority attack against ${oppPoss} pawn on ${qm.targetSq}`;
        if (qm.kind === 'PAWN_STORM_ADVANCE') return `advances your ${qm.detailPiece} pawn storm toward ${oppPoss} king`;
        if (qm.kind === 'CHAIN_BASE_BREAK') return `hits the base of ${oppPoss} pawn chain on ${qm.targetSq}`;
        if (qm.kind === 'IQP_BLOCKADE') return `blockades ${oppPoss} isolated pawn on ${qm.targetSq}`;
        if (qm.kind === 'COLOR_COMPLEX_INVASION') return `invades the weak ${qm.detailPiece} squares near ${oppPoss} king`;
        if (qm.kind === 'PROPHYLAXIS_PIN_STOP') return `stops ${oppPoss} ${qm.detailPiece} from reaching ${qm.targetSq}`;
        if (qm.kind === 'PROPHYLAXIS_BREAK_STOP') return `prevents ${oppPoss} ${qm.detailPiece} break`;
        if (qm.kind === 'KING_LUFT') return `gives your king breathing room on ${qm.targetSq}`;
        if (qm.kind === 'OUTPOST_ANCHOR') return `anchors your ${step.pieceName} on the ${qm.targetSq} outpost`;
        if (qm.kind === 'CENTRAL_PERCH') return `plants your ${step.pieceName} on the central ${qm.targetSq} square`;
        if (qm.kind === 'BLOCKADE_PAWN') return `freezes ${oppPoss} ${qm.detailPiece} on ${qm.targetSq}`;
        if (qm.kind === 'FIANCHETTO_BISHOP') return 'places your bishop on the long diagonal';
        if (qm.kind === 'CONNECTS_ROOKS') return 'clears the back rank to link your rooks';
        if (qm.kind === 'CONTESTS_OPEN_FILE') return `contests the open ${qm.targetSq}-file`;
        if (qm.kind === 'ROOK_BATTERY') return `doubles heavy pieces on the ${qm.targetSq}-file`;
        if (qm.kind === 'ROOK_LIFT') return 'lifts your rook up the board to swing across';
        if (qm.kind === 'CHALLENGES_ACTIVE_MINOR') return `challenges ${oppPoss} active ${qm.detailPiece} on ${qm.targetSq}`;
        if (qm.kind === 'PROPHYLAXIS_OVERPROTECT') return `adds quiet backup to your ${qm.detailPiece} on ${qm.targetSq}`;
        if (qm.kind === 'ENDGAME_KING_MARCH') return 'marches your king toward the center';
    }

    if (step.rookFileAction) {
        const rf = step.rookFileAction;
        if (rf.kind === 'open_file') return `claims the open ${rf.file}-file`;
        if (rf.kind === 'half_open_file') return `pressures ${oppPoss} pawn on ${rf.targetPawnSq} down the ${rf.file}-file`;
        if (rf.kind === 'seventh_rank') return `invades the ${rf.rank === 7 ? '7th' : '2nd'} rank`;
        if (rf.pawnSq) return `backs your passed pawn on ${rf.pawnSq} from behind`;
    }

    if (step.directWinningTargets?.length) {
        const t = step.directWinningTargets[0];
        return `attacks ${oppPoss} ${t.undefended ? 'undefended ' : ''}${t.pieceName} on ${t.sq}`;
    }

    if (step.unblockedSliders?.length) {
        const u = step.unblockedSliders[0];
        return `opens the ${u.line} for your ${u.sliderPiece} on ${u.sliderSq}`;
    }

    if (step.addsDefender) {
        return `defends your ${step.addsDefender.defendedPiece} on ${step.addsDefender.defendedSq}`;
    }

    if (step.piece === 'p') {
        if (step.promotion) {
            const promoNames = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };
            return `turns your passed pawn into a new ${promoNames[step.promotion] || 'queen'}`;
        }
        const promSq = `${step.to[0]}${me === 'w' ? '8' : '1'}`;
        const isAdvanced = (me === 'w' && toRank >= 6) || (me === 'b' && toRank <= 3);
        if (isAdvanced) return `pushes your pawn closer to ${promSq}`;
        if ('de'.includes(step.to[0]) && (toRank === 4 || toRank === 5)) return 'claims central space';
        if (step.to === 'c4' || step.to === 'c5') return `fights for the ${me === 'w' ? 'd5' : 'd4'} square`;
        if (step.to === 'f4' || step.to === 'f5') return `challenges the ${me === 'w' ? 'e5' : 'e4'} square`;
        if (step.to === 'd3' || step.to === 'd6') return `supports ${me === 'w' ? 'e4' : 'e5'} and opens your bishop diagonal`;
        if (step.to === 'e3' || step.to === 'e6') return `supports ${me === 'w' ? 'd4' : 'd5'} and opens your bishop diagonal`;
        if (step.to === 'c3' || step.to === 'c6') {
            const hasOwnQueen = boardBefore && listPieces(boardBefore).some(p => p.color === me && p.type === 'q');
            return hasOwnQueen
                ? `backs up ${me === 'w' ? 'd4' : 'd5'} and gives your queen room`
                : `backs up the ${me === 'w' ? 'd4' : 'd5'} square`;
        }
        if (step.to === 'f3' || step.to === 'f6') return `backs up ${me === 'w' ? 'e4' : 'e5'}`;
        if (['b3', 'g3', 'b6', 'g6'].includes(step.to)) {
            const bSq = `${step.to[0] === 'b' ? 'c' : 'f'}${me === 'w' ? '1' : '8'}`;
            const hasHomeBishop = verifyBishopOnHome(boardBefore, me, bSq);
            if (hasHomeBishop) return `prepares the long diagonal for your bishop on ${bSq}`;
            return `prepares a long diagonal on the ${wing}`;
        }
        return wing === 'center'
            ? 'claims central pawn space'
            : `gains ${wing} space`;
    }

    if ((step.piece === 'n' || step.piece === 'b') && fromRank === homeRank && toRank !== homeRank) {
        return `develops your ${step.pieceName}`;
    }

    if (step.piece === 'k') {
        if (isEndgame && 'cdef'.includes(step.to[0])) return 'activates your king toward the center';
        return `shifts your king off ${step.from}`;
    }

    if (step.newlyControlledEmptySquares?.length) {
        const s0 = step.newlyControlledEmptySquares[0];
        return `shifts your ${step.pieceName} to cover ${s0}`;
    }

    return `repositions your ${step.pieceName} off ${step.from}`;
}

export function describePlanContext(situationCtx, { me = 'w', oppSide = 'Black' } = {}) {
    const p = situationCtx?.primary;
    if (!p || (p.ruleScore || 0) < 0.78) return '';
    const b = p.bindings || {};
    switch (p.id) {
        case 'CARLSBAD_MINORITY_ATTACK':
            return b.minorityTargetSq ? `your queenside minority attack against ${b.minorityTargetSq}` : 'your queenside minority attack';
        case 'IQP_OWNER_ATTACK':
            return b.iqpSq ? `dynamic play around your isolated pawn on ${b.iqpSq}` : 'dynamic central piece play';
        case 'ANTI_IQP_BLOCKADE':
            return b.blockadeSq ? `blockading ${oppSide}'s isolated pawn from ${b.blockadeSq}` : 'blockading the isolated pawn';
        case 'LOCKED_CHAIN_KINGSIDE_STORM':
            return b.attackWing ? `your ${b.attackWing} pawn storm` : 'your kingside expansion';
        case 'LOCKED_CHAIN_QUEENSIDE_BREAK':
            return b.oppChainBaseSq ? `undermining ${oppSide}'s pawn chain at ${b.oppChainBaseSq}` : 'breaking the queenside pawn chain';
        case 'OPPOSITE_BISHOPS_MIDDLEGAME_ATTACK':
            return b.bishopColor ? `your ${b.bishopColor}-square attack on ${b.oppKingSq || `${oppSide}'s king`}` : 'your opposite-colored bishop attack';
        case 'OPPOSITE_BISHOPS_MIDDLEGAME_DEFENSE':
            return `neutralizing ${oppSide}'s opposite-colored bishop pressure`;
        case 'OPPOSITE_BISHOPS_ENDGAME_DRAW':
            return 'building a blockade in the opposite-colored bishop ending';
        case 'FIANCHETTO_COLOR_COMPLEX_HOLES':
            return b.weakColor ? `pressuring ${oppSide}'s weak ${b.weakColor} squares` : 'exploiting holes around the enemy king';
        case 'OWN_FIANCHETTO_COLOR_VULNERABILITY':
            return b.weakColor ? `shielding the ${b.weakColor} squares around your king` : 'guarding your castled king shelter';
        case 'GOOD_KNIGHT_VS_BAD_BISHOP':
            return b.goodKnightSq ? `pressing with your strong knight on ${b.goodKnightSq}` : 'exploiting the good knight against bad bishop';
        case 'BAD_BISHOP_NEEDS_FREEING':
            return b.badBishopSq ? `freeing your cramped bishop on ${b.badBishopSq}` : 'improving your restricted bishop';
        case 'OPPOSITE_CASTLING_PAWN_STORM':
            return `the opposite-castling pawn race on the ${b.attackWing || 'wing'}`;
        case 'HANGING_PAWNS_DYNAMIC_PUSH':
            return b.hangingSqs ? `backing your hanging pawns on ${b.hangingSqs}` : 'driving your dynamic pawn pair';
        case 'HANGING_PAWNS_PRESSURE':
            return b.hangingSqs ? `pressuring ${oppSide}'s hanging pawns on ${b.hangingSqs}` : 'forcing the enemy pawn pair forward';
        case 'BACKWARD_PAWN_HALF_OPEN_FILE':
            return b.backwardSq ? `targeting ${oppSide}'s backward pawn on ${b.backwardSq}` : 'pressuring the backward pawn';
        case 'ROOK_SEVENTH_RANK_DOMINANCE':
            return `keeping your rook active on the ${b.seventhRank || '7th'} rank`;
        case 'ROOK_BEHIND_PASSER_ENDGAME':
            return b.passerSq ? `supporting the rook fight behind ${b.passerSq}` : 'keeping the rook behind the passed pawn';
        case 'BISHOP_PAIR_OPEN_BOARD':
            return 'keeping lines open for your bishop pair';
        case 'GREEK_GIFT_KINGSIDE_PRESSURE':
            return `keeping pressure aimed at ${b.targetSq || 'the enemy kingside'}`;
        case 'OPEN_FILE_BATTERY_DOMINANCE':
            return b.openFile ? `controlling the open ${b.openFile}-file` : 'dominating the open file';
        case 'KING_UNCASTLED_CENTER_PUNISH':
            return `opening lines against ${oppSide}'s uncastled king`;
        case 'OWN_KING_UNCASTLED_CENTER':
            return 'getting your king out of the center safely';
        case 'PASSED_PAWN_OUTSIDE_DECOY':
            return b.passerSq ? `pushing your outside passed pawn on ${b.passerSq}` : 'using your outside passed pawn';
        case 'MATERIAL_UP_CLEAN_SIMPLIFICATION':
            return 'converting your extra material cleanly';
        case 'MATERIAL_DOWN_ACTIVE_COUNTERPLAY':
            return 'keeping pieces active while down material';
        case 'DEVELOPMENT_LEAD_OPEN_CENTER':
            return 'using your lead in development before the center closes';
        default:
            return '';
    }
}

export function classifyMoveStrategicRole(step, {
    boardBefore = null,
    situationCtx = null,
    isEndgame = false,
    moveNum = 1,
    playerColor = 'w'
} = {}) {
    if (!step?.ok) {
        return { role: 'PIECE_COORDINATION', wing: 'center', tempoStyle: 'solid', shortGoal: 'improves your piece placement', planLabel: '' };
    }
    const me = playerColor === 'b' ? 'b' : 'w';
    const oppSide = me === 'w' ? 'Black' : 'White';
    const wing = getWingOfSquare(step.to);
    const homeRank = me === 'w' ? 1 : 8;
    const fromRank = Number(step.from?.[1] || 0);
    const toRank = Number(step.to?.[1] || 0);
    const qm = step.quietMotif || null;
    const shortGoal = buildVerifiedShortGoal(step, { boardBefore, moverColor: me, oppSide, isEndgame });
    const planLabel = describePlanContext(situationCtx, { me, oppSide });

    if (step.givesMate) return { role: 'MATE_DELIVERY', wing, tempoStyle: 'forcing', shortGoal, planLabel };
    if (step.isCheckEvasion) return { role: 'CHECK_EVASION', wing, tempoStyle: 'forcing', shortGoal, planLabel };
    if (step.directFork || step.createdPin || step.createdSkewer || step.givesCheck || (step.captured && step.seePawns >= 1)) {
        return { role: 'TACTICAL_SHOT', wing, tempoStyle: 'forcing', shortGoal, planLabel };
    }
    if (step.parriesMate || step.evadesCapture || step.addsDefender) {
        return { role: 'DEFENSIVE_SAVE', wing, tempoStyle: 'prophylactic', shortGoal, planLabel };
    }
    if (step.castlesKing) return { role: 'CASTLE_SAFETY', wing: step.castlesKing === 'queenside' ? 'queenside' : 'kingside', tempoStyle: 'active', shortGoal, planLabel };
    if (qm && ['MINORITY_ATTACK_PUSH', 'PAWN_STORM_ADVANCE', 'CHAIN_BASE_BREAK', 'IQP_BLOCKADE', 'COLOR_COMPLEX_INVASION'].includes(qm.kind)) {
        return { role: 'SITUATION_PLAN', wing, tempoStyle: 'active', shortGoal, planLabel };
    }
    if (qm && ['PROPHYLAXIS_PIN_STOP', 'PROPHYLAXIS_BREAK_STOP', 'KING_LUFT', 'PROPHYLAXIS_OVERPROTECT'].includes(qm.kind)) {
        return { role: 'PROPHYLAXIS', wing, tempoStyle: 'prophylactic', shortGoal, planLabel };
    }
    if (qm?.kind === 'FIANCHETTO_BISHOP') return { role: 'FIANCHETTO_BISHOP', wing, tempoStyle: 'solid', shortGoal, planLabel };
    if (step.piece === 'p' && ['b3', 'g3', 'b6', 'g6'].includes(step.to) && moveNum <= 25) {
        return { role: 'FIANCHETTO_PREP', wing, tempoStyle: 'solid', shortGoal, planLabel };
    }
    if (step.captured && step.seePawns === 0) return { role: 'SIMPLIFICATION_TRADE', wing, tempoStyle: 'active', shortGoal, planLabel };
    if (step.piece === 'r' && step.rookFileAction) return { role: 'OPEN_FILE_ROOK', wing, tempoStyle: 'active', shortGoal, planLabel };
    if (qm && ['OUTPOST_ANCHOR', 'CENTRAL_PERCH', 'BLOCKADE_PAWN', 'CHALLENGES_ACTIVE_MINOR'].includes(qm.kind)) {
        return { role: 'OUTPOST_OR_CENTER', wing, tempoStyle: 'active', shortGoal, planLabel };
    }
    if (step.piece === 'p' && ((me === 'w' && toRank >= 6) || (me === 'b' && toRank <= 3))) {
        return { role: 'PASSED_PAWN_PUSH', wing, tempoStyle: 'active', shortGoal, planLabel };
    }
    if (step.bolstersFriendlyPawns?.length || (step.piece === 'p' && !step.captured && ['c3', 'd3', 'e3', 'f3', 'c6', 'd6', 'e6', 'f6'].includes(step.to))) {
        return { role: 'SOLID_SUPPORT', wing, tempoStyle: 'solid', shortGoal, planLabel };
    }
    if (step.piece === 'p' && ['c', 'd', 'e', 'f'].includes(step.to[0]) && (toRank === 4 || toRank === 5)) {
        return { role: 'PAWN_BREAK', wing: 'center', tempoStyle: 'active', shortGoal, planLabel };
    }
    if ((step.piece === 'n' || step.piece === 'b') && fromRank === homeRank && toRank !== homeRank) {
        return { role: 'DEVELOPMENT', wing, tempoStyle: 'active', shortGoal, planLabel };
    }
    if (step.piece === 'k' && isEndgame) return { role: 'ENDGAME_KING_ACTIVE', wing, tempoStyle: 'active', shortGoal, planLabel };
    if (step.piece === 'p') {
        const isAdvancingEdge = ('abgh'.includes(step.to[0])) && (me === 'w' ? toRank >= 4 : toRank <= 5);
        return { role: 'WING_SPACE', wing, tempoStyle: isAdvancingEdge ? 'active' : 'solid', shortGoal, planLabel };
    }
    if (['n', 'b', 'q'].includes(step.piece) && fromRank !== homeRank && toRank === homeRank && !step.evadesCapture) {
        return { role: 'PASSIVE_RETREAT', wing, tempoStyle: 'slow', shortGoal, planLabel };
    }
    if (step.piece === 'k' && !isEndgame) {
        return { role: 'SOLID_SUPPORT', wing, tempoStyle: 'slow', shortGoal, planLabel };
    }
    return { role: 'PIECE_COORDINATION', wing, tempoStyle: step.directWinningTargets?.length ? 'active' : 'solid', shortGoal, planLabel };
}

function doesMoveAlignWithPlan(candCausal, candRole, situationCtx) {
    const p = situationCtx?.primary;
    if (!p || !candCausal?.ok || (p.ruleScore || 0) < 0.78) return false;
    if (candRole?.role === 'SITUATION_PLAN') return true;
    switch (p.id) {
        case 'MATERIAL_UP_CLEAN_SIMPLIFICATION':
            return Boolean(candCausal.captured);
        case 'CARLSBAD_MINORITY_ATTACK':
            return candCausal.to?.[0] === 'b' || candCausal.to?.[0] === 'a' || (candCausal.piece === 'r' && 'bc'.includes(candCausal.to?.[0] || ''));
        case 'OPEN_FILE_BATTERY_DOMINANCE':
            return candRole?.role === 'OPEN_FILE_ROOK';
        case 'ENDGAME_KING_CENTRALIZATION':
        case 'PASSED_PAWN_OUTSIDE_DECOY':
        case 'ROOK_BEHIND_PASSER_ENDGAME':
            return ['ENDGAME_KING_ACTIVE', 'PASSED_PAWN_PUSH', 'OPEN_FILE_ROOK'].includes(candRole?.role);
        case 'DEVELOPMENT_LEAD_OPEN_CENTER':
            return ['DEVELOPMENT', 'CASTLE_SAFETY', 'PAWN_BREAK', 'OUTPOST_OR_CENTER'].includes(candRole?.role);
        case 'BISHOP_PAIR_OPEN_BOARD':
            return candRole?.role === 'PAWN_BREAK' || candCausal.piece === 'b';
        default:
            return false;
    }
}

function formatEvalGapNatural(rawCpLoss, { gameStateTone = 'BALANCED' } = {}) {
    const loss = Number(rawCpLoss) || 0;
    if (loss >= 5000 || loss < 20) return '';
    if (loss < 35) return gameStateTone === 'WINNING' ? 'tighter conversion' : 'a touch sharper';
    if (loss < 65) return 'about half a pawn sharper';
    return `roughly ${(loss / 100).toFixed(1)} pawns stronger`;
}

function sanitizeReplyVerb(phrase, oppSide) {
    let s = stripTrailingPeriod(phrase || '');
    if (!s) return '';
    s = s.replace(new RegExp(`\\b${oppSide}'s\\b`, 'g'), 'their');
    return s;
}

function buildNaturalReplyClause(refutCausal, replyFollowup, oppSide) {
    if (!refutCausal?.ok) return '';
    const rSan = refutCausal.san;
    if (replyFollowup?.kind === 'POSITIONAL_REPLY') {
        const intent = buildReplyIntentOnly(refutCausal, replyFollowup, oppSide);
        return intent
            ? `${oppSide} responds with ${rSan}, which ${intent}.`
            : `${oppSide} answers calmly with ${rSan}.`;
    }
    if (replyFollowup?.kind === 'EVEN_RECAPTURE') {
        const p = sanitizeReplyVerb(replyFollowup.tradeConsequences?.primaryPhrase || '', oppSide);
        return p ? `${oppSide}'s recapture ${rSan} ${p}.` : `${oppSide} recaptures cleanly with ${rSan}.`;
    }
    if (replyFollowup?.kind === 'CHECK_EVASION_REPLY') {
        return `${oppSide} gets out of check with ${rSan}.`;
    }
    return `${oppSide}'s reply is ${rSan}.`;
}

function buildReplyIntentOnly(refutCausal, replyFollowup, oppSide) {
    if (!refutCausal?.ok) return 'keeps maneuvering';
    if (replyFollowup?.kind === 'POSITIONAL_REPLY') {
        const raw = sanitizeReplyVerb(replyFollowup.posIntentClause || replyFollowup.posIntent || '', oppSide);
        if (raw) {
            if (refutCausal.piece === 'k' && raw.includes(`to ${refutCausal.to}`)) {
                const fromF = FILES.indexOf(refutCausal.from[0]);
                const toF = FILES.indexOf(refutCausal.to[0]);
                return Math.abs(toF - 3.5) < Math.abs(fromF - 3.5)
                    ? 'steps their king toward the center'
                    : 'tucks their king aside';
            }
            return raw;
        }
    }
    if (replyFollowup?.kind === 'EVEN_RECAPTURE') {
        const p = sanitizeReplyVerb(replyFollowup.tradeConsequences?.primaryPhrase || '', oppSide);
        if (p) return p;
    }
    if (replyFollowup?.kind === 'CHECK_EVASION_REPLY') {
        return 'gets their king out of check';
    }
    if (refutCausal.capturedName) {
        if (refutCausal.seePawns > 0) return `wins your ${refutCausal.capturedName} on ${refutCausal.to}`;
        return `trades off your ${refutCausal.capturedName} on ${refutCausal.to}`;
    }
    if (refutCausal.givesCheck) {
        return 'checks your king';
    }
    if (refutCausal.directWinningTargets?.length) {
        const t = refutCausal.directWinningTargets[0];
        return `attacks your ${t.undefended ? 'undefended ' : ''}${t.pieceName} on ${t.sq}`;
    }
    if (refutCausal.challengedTargets?.length) {
        const ct = refutCausal.challengedTargets[0];
        return `pressures your ${ct.pieceName} on ${ct.sq}`;
    }
    if (refutCausal.piece === 'k') {
        const fromF = FILES.indexOf(refutCausal.from[0]);
        const toF = FILES.indexOf(refutCausal.to[0]);
        return Math.abs(toF - 3.5) < Math.abs(fromF - 3.5)
            ? 'steps their king toward the center'
            : 'tucks their king aside';
    }
    return `improves their ${refutCausal.pieceName} from ${refutCausal.from}`;
}

function buildNaturalContinuation(replyFollowup, oppSide, { forbidSan = '' } = {}) {
    const pNext = replyFollowup?.playerNextStep || null;
    const oNext = replyFollowup?.oppStepAfterThat || null;
    const forbidClean = String(forbidSan || '').replace(/[+#!?]+$/g, '');
    if (pNext?.ok || pNext?.san) {
        const pClean = String(pNext.san || '').replace(/[+#!?]+$/g, '');
        // Spoiler safety: NEVER leak bestCausal.san in WHY#1 continuation if forbidden!
        if (forbidClean && pClean === forbidClean) {
            if ((oNext?.ok || oNext?.san) && String(oNext.san || '').replace(/[+#!?]+$/g, '') !== forbidClean) {
                return `From there, ${oppSide} can keep maneuvering around ${oNext.to} while your main plan stays intact.`;
            }
            return `From there, play settles back into your main plan with no fresh tactic hanging.`;
        }
        const pJob = stripTrailingPeriod(flattenNestedParens(pNext.job || ''));
        const oSafe = (oNext?.ok || oNext?.san) && (!forbidClean || String(oNext.san || '').replace(/[+#!?]+$/g, '') !== forbidClean);
        if (pJob && oSafe) {
            return `From there, you can follow with ${pNext.san}, ${pJob}, while ${oppSide} answers with ${oNext.san}.`;
        }
        if (pJob) {
            return `From there, you can continue with ${pNext.san}, ${pJob}.`;
        }
        return oSafe
            ? `From there, play continues through ${pNext.san} and ${oppSide}'s ${oNext.san}.`
            : `From there, play continues smoothly with ${pNext.san}.`;
    }
    return `no immediate forcing threat follows, so both sides keep maneuvering for active lines.`;
}

function pickContrastAxis({
    candRole,
    bestRole,
    candCausal,
    focusCausal,
    drawbackWhy,
    moveOrderDetour,
    situationCtx,
    isEndgame,
    gameStateTone,
    rawCpLoss
}) {
    if (moveOrderDetour) return 'MOVE_ORDER_DETOUR';
    if (drawbackWhy) return 'COORDINATION_PRICE';
    if (bestRole?.role === 'SITUATION_PLAN' && candRole?.role !== 'SITUATION_PLAN') return 'PLAN_TIMING';
    if ((bestRole?.role === 'DEVELOPMENT' || bestRole?.role === 'CASTLE_SAFETY') && !['DEVELOPMENT', 'CASTLE_SAFETY'].includes(candRole?.role)) {
        return 'DEV_OR_KING_SAFETY';
    }
    const candIsTrade = Boolean(candCausal?.captured && candCausal.seePawns === 0);
    const bestIsTrade = Boolean(focusCausal?.captured && focusCausal.seePawns === 0);
    if (candIsTrade !== bestIsTrade && situationCtx?.tradeDirective?.policy && situationCtx.tradeDirective.policy !== 'NEUTRAL') {
        return 'TRADE_DIRECTION';
    }
    if (isEndgame && (bestRole?.role === 'ENDGAME_KING_ACTIVE' || bestRole?.role === 'PASSED_PAWN_PUSH' || bestRole?.role === 'OPEN_FILE_ROOK') && candRole?.role !== bestRole?.role) {
        return 'ENDGAME_ACTIVITY';
    }
    if (!candCausal?.castlesKing && !focusCausal?.castlesKing && candRole?.wing && bestRole?.wing && candRole.wing !== bestRole.wing && candRole.tempoStyle !== 'forcing' && bestRole.tempoStyle !== 'forcing') {
        return 'WING_SHIFT';
    }
    if (gameStateTone === 'WINNING' && rawCpLoss >= 20) return 'CONVERSION_PACE';
    if (['solid', 'prophylactic', 'slow'].includes(candRole?.tempoStyle) && ['active', 'forcing'].includes(bestRole?.tempoStyle)) {
        return 'SOLID_VS_INITIATIVE';
    }
    return 'DIRECT_ACTIVITY';
}

export function buildPositionalNarrativeContext({
    fen = '',
    candCausal = null,
    focusCausal = null,
    refutCausal = null,
    replyFollowup = null,
    diag = null,
    drawbackWhy = '',
    situationCtx = null,
    ctx = {},
    rawCpLoss = 0,
    verdict = 'WHAT_IF:SOUND',
    me = 'w',
    oppSide = 'Black'
} = {}) {
    const boardBefore = safeChess(fen);
    const moveNum = Number(fen.split(/\s+/)[5]) || 1;
    const isEndgame = Boolean(ctx.isEndgame);
    const evalCp = Number.isFinite(ctx.evalCp) ? ctx.evalCp : 0;

    let gameStateTone = 'BALANCED';
    if (ctx.forcedMateForMe !== null || evalCp >= 220) gameStateTone = 'WINNING';
    else if (evalCp >= 75) gameStateTone = 'PRESSING';
    else if (evalCp <= -250) gameStateTone = 'UPHILL';
    else if (evalCp <= -75) gameStateTone = 'DEFENDING';

    const candRole = classifyMoveStrategicRole(candCausal, { boardBefore, situationCtx, isEndgame, moveNum, playerColor: me });
    const bestRole = focusCausal?.ok
        ? classifyMoveStrategicRole(focusCausal, { boardBefore, situationCtx, isEndgame, moveNum, playerColor: me })
        : null;
    const replyRole = refutCausal?.ok
        ? classifyMoveStrategicRole(refutCausal, { boardBefore: safeChess(candCausal?.fenAfter || ''), situationCtx: null, isEndgame, moveNum, playerColor: otherColor(me) })
        : null;

    const pNext = replyFollowup?.playerNextStep || null;
    const moveOrderDetour = Boolean(
        focusCausal?.ok
        && candCausal?.ok
        && candCausal.uci !== focusCausal.uci
        && (pNext?.ok || pNext?.san)
        && (
            pNext.uci === focusCausal.uci
            || (focusCausal.piece === 'p' && pNext.to === focusCausal.to && pNext.san === focusCausal.san)
        )
    );

    const planContext = describePlanContext(situationCtx, { me, oppSide });
    const alignsWithPlan = !drawbackWhy && doesMoveAlignWithPlan(candCausal, candRole, situationCtx);
    const planClause = (planContext && alignsWithPlan) ? ` It supports ${planContext}.` : '';

    let styleBucket = 'SOLID_PREP';
    if (drawbackWhy) styleBucket = 'TRADEOFF';
    else if (verdict === 'WHAT_IF:INACCURACY' || candRole.tempoStyle === 'slow') styleBucket = 'SLOW_ROUTE';
    else if (['active', 'forcing'].includes(candRole.tempoStyle) && !['FIANCHETTO_PREP', 'SOLID_SUPPORT'].includes(candRole.role)) styleBucket = 'ACTIVE';

    const isBest = verdict === 'WHAT_IF:BEST' || (focusCausal?.ok && candCausal?.uci === focusCausal.uci);
    let flowBucket = 'QUIET_MANEUVERING';
    if (isBest) flowBucket = 'BEST_QUIET_DEPTH';
    else if (drawbackWhy) flowBucket = 'TRADEOFF_EXPLAINED';
    else if (verdict === 'WHAT_IF:INACCURACY' && replyFollowup?.kind === 'POSITIONAL_REPLY') flowBucket = 'OPPONENT_FREE_TEMPO';
    else if (pNext?.ok || refutCausal?.ok) flowBucket = 'CONSOLIDATE_THEN_CONTINUE';

    const contrastAxis = (!isBest && focusCausal?.ok && candCausal?.uci !== focusCausal.uci)
        ? pickContrastAxis({
            candRole,
            bestRole,
            candCausal,
            focusCausal,
            drawbackWhy,
            moveOrderDetour,
            situationCtx,
            isEndgame,
            gameStateTone,
            rawCpLoss
        })
        : 'DIRECT_ACTIVITY';

    const forbidSan = (!isBest && focusCausal?.ok && candCausal?.uci !== focusCausal.uci) ? focusCausal.san : '';
    const replyClause = buildNaturalReplyClause(refutCausal, replyFollowup, oppSide);
    const replyNatural = buildReplyIntentOnly(refutCausal, replyFollowup, oppSide);
    const continuationNatural = buildNaturalContinuation(replyFollowup, oppSide, { forbidSan });
    const tradeoffClause = drawbackWhy ? ` The catch is that ${stripTrailingPeriod(drawbackWhy)}.` : '';
    const gapNatural = formatEvalGapNatural(rawCpLoss, { gameStateTone });
    const gapClause = gapNatural ? ` (${gapNatural})` : '';
    const lossNote = (rawCpLoss >= 75 && rawCpLoss < 5000)
        ? ` That gives back roughly ${(rawCpLoss / 100).toFixed(1)} pawns of edge.`
        : '';

    const candGoal = stripTrailingPeriod(flattenNestedParens(candRole.shortGoal));
    const bestGoal = bestRole ? stripTrailingPeriod(flattenNestedParens(bestRole.shortGoal)) : '';

    return {
        gameStateTone,
        styleBucket,
        flowBucket,
        contrastAxis,
        moveOrderDetour,
        candRole,
        bestRole,
        replyRole,
        planContext,
        slots: {
            san: candCausal?.san || '',
            bestSan: focusCausal?.san || '',
            oppSide,
            candGoal: lowercaseFirst(candGoal),
            bestGoal: lowercaseFirst(bestGoal),
            candWing: candRole.wing,
            bestWing: bestRole?.wing || candRole.wing,
            replySan: refutCausal?.san || '',
            replyNatural: stripTrailingPeriod(replyNatural),
            replyClause: replyClause ? replyClause.trim() : '',
            continuationNatural: continuationNatural ? continuationNatural.trim() : '',
            drawbackWhy: stripTrailingPeriod(drawbackWhy),
            tradeoffClause,
            planClause,
            planContext: planContext || 'your overall plan',
            gapClause,
            lossNote
        }
    };
}
