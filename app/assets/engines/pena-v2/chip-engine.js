// Coaching action solver and "What if..." move picker for Pena.
// Maps each coaching button to deterministic board analysis and pre-computed knowledge pack lookups.

import { Chess } from '../libraries/chessjs/chess.js';
import {
    PIECE_NAMES,
    PIECE_VALUES,
    otherColor,
    colorName,
    safeChess,
    flipTurnFen,
    cpToWinProb,
    computeWinProbLoss,
    resolveMove,
    listPieces,
    geometricAttackers,
    analyzeMoveCausality,
    analyzeSequenceCausality,
    analyzeReplyFollowup,
    assessPositionTension,
    evaluateWorstPieces,
    evaluatePawnBreaks,
    evaluatePieceTrades,
    evaluateKingSafetyAudit,
    evaluateTargetsAndOutposts,
    evaluateEndgameGuide,
    evaluateImmediateThreats,
    evaluatePositionImbalances,
    analyzeBoardGeometryAndCoreMechanics,
    diagnoseCandidateMove,
    isIsolatedPawn,
    isPassedPawn,
    safeSee
} from './board-analysis.js';
import { estimateLiveElo, adaptCoachingVocabulary } from './elo-calibration.js';
import {
    rankMovesByHumanTemptation,
    predictStrategicThemes,
    predictBlunderHazard
} from './position-features.js';
import {
    getKnowledgePackSync,
    lookupOpeningAtlas,
    retrieveBookGuidance,
    lookupPrincipleForTheme,
    lookupPrincipleForPosition,
    lookupArchetypeParagraphs,
    lookupSituationParagraph
} from './knowledge-loader.js';
import {
    analyzeChessSituations,
    analyzeQuietMoveDelta
} from './situation-analyzer.js';
import { PhraseSelector, fillPhraseSlots, flattenNestedParens } from './phrase-selector.js';
import { resolveTopicWhyTier, extractTopicMetaForPrinciple } from './topic-why.js';
import { binPropWitnesses, binPropFlips } from './binprop-witnesses.js';
import { relativePins } from './binprop-chess.js';
import { buildEmptyWhyEasterEgg } from './personality.js';
import {
    detectHumanTemptationTrap,
    detectHumanLikelyOpponentPlan,
    detectZwischenzug,
    detectCrossBoardBlindspot,
    analyzeGameTrajectory,
    detectPrematureTensionRelease
} from './gm-heuristics.js';
import {
    buildPositionalNarrativeContext,
    classifyMoveStrategicRole
} from './positional-narrative.js';

export const CHIP_CATALOG = Object.freeze({
    HINT:             { id: 'HINT',             labelKey: 'quickHint',          fallback: 'Hint',               group: 'moves' },
    DEEPER_CLUE:      { id: 'DEEPER_CLUE',      labelKey: 'quickDeeperClue',    fallback: 'Deeper clue',        group: 'followup' },
    SHOW_MOVE:        { id: 'SHOW_MOVE',        labelKey: 'quickShowMove',      fallback: 'Show move',          group: 'followup' },
    BEST_MOVE:        { id: 'BEST_MOVE',        labelKey: 'quickBestMove',      fallback: 'Best move',          group: 'moves' },
    WHY:              { id: 'WHY',              labelKey: 'quickWhy',           fallback: 'Why?',               group: 'moves' },
    SHOW_LINE:        { id: 'SHOW_LINE',        labelKey: 'quickShowLine',      fallback: 'Show line',          group: 'followup' },
    SECOND_OPTION:    { id: 'SECOND_OPTION',    labelKey: 'quickSecondOption',  fallback: '2nd option',         group: 'followup' },
    THREATS:          { id: 'THREATS',          labelKey: 'quickThreats',       fallback: 'Threats',            group: 'moves' },
    WHAT_IF_PICKER:   { id: 'WHAT_IF_PICKER',   labelKey: 'quickWhatIf',        fallback: 'What if...',         group: 'moves' },
    MY_LAST_MOVE:     { id: 'MY_LAST_MOVE',     labelKey: 'quickMyLastMove',    fallback: 'My last move',       group: 'moves' },
    THEIR_LAST_MOVE:  { id: 'THEIR_LAST_MOVE',  labelKey: 'quickTheirLastMove', fallback: 'Their last move',    group: 'moves' },
    MAIN_PLAN:        { id: 'MAIN_PLAN',        labelKey: 'quickMainPlan',      fallback: 'Main plan',          group: 'strategy' },
    WORST_PIECE:      { id: 'WORST_PIECE',      labelKey: 'quickWorstPiece',    fallback: 'Worst piece',        group: 'strategy' },
    PAWN_BREAKS:      { id: 'PAWN_BREAKS',      labelKey: 'quickPawnBreak',     fallback: 'Pawn breaks',        group: 'strategy' },
    TRADES:           { id: 'TRADES',           labelKey: 'quickTrades',        fallback: 'Trade or keep?',     group: 'strategy' },
    KING_SAFETY:      { id: 'KING_SAFETY',      labelKey: 'quickKingSafety',    fallback: 'King safety',        group: 'strategy' },
    TARGETS_OUTPOSTS: { id: 'TARGETS_OUTPOSTS', labelKey: 'quickTargets',       fallback: 'Targets & outposts', group: 'strategy' },
    WHO_IS_BETTER:    { id: 'WHO_IS_BETTER',    labelKey: 'quickWhoBetter',     fallback: 'Who is better?',     group: 'game' },
    ENDGAME_GUIDE:    { id: 'ENDGAME_GUIDE',    labelKey: 'quickEndgame',       fallback: 'Endgame guide',      group: 'game' },
    CONCEPT_DEMOS:    { id: 'CONCEPT_DEMOS',    labelKey: 'quickConceptDemos',  fallback: 'Concept lessons',    group: 'game' },
    GAME_REVIEW:      { id: 'GAME_REVIEW',      labelKey: 'quickGameRecap',     fallback: 'Review game',        group: 'game' }
});

const THEME_HUMAN_LABELS = Object.freeze({
    DEVELOP_AND_CASTLE: 'completing development and castling',
    CENTRAL_SPACE_CONTROL: 'controlling central space',
    OPPOSITE_CASTLING_STORM: 'opposite-side pawn storming',
    KINGSIDE_ATTACK_BUILDUP: 'building a kingside attack',
    QUEENSIDE_MINORITY_PRESSURE: 'queenside file and pawn pressure',
    OPEN_FILE_ROOK_CONTROL: 'claiming open files with your rooks',
    SEVENTH_RANK_INVASION: 'invading the 7th rank',
    OUTPOST_KNIGHT_ANCHOR: 'anchoring a minor piece on an outpost',
    BISHOP_PAIR_OPEN_LINES: 'opening diagonals for your two bishops',
    BAD_BISHOP_IMPROVEMENT: 'activating or trading your blocked bishop',
    PAWN_CHAIN_BASE_BREAK: 'challenging the enemy pawn chain with a pawn break',
    ISOLATED_PAWN_BLOCKADE: 'blockading the isolated central pawn',
    PASSED_PAWN_PUSH: 'advancing and backing your passed pawn',
    SIMPLIFY_MATERIAL_LEAD: 'simplifying pieces while ahead in material',
    COMPLICATE_MATERIAL_DEFICIT: 'keeping pieces active for counterplay',
    REROUTE_PASSIVE_PIECE: 'rerouting your least active piece',
    KING_SAFETY_CONSOLIDATION: 'securing your king shelter first',
    ENDGAME_KING_CENTRALIZATION: 'centralizing your king for the endgame',
    ROOK_BEHIND_PASSED_PAWN: 'placing your rook behind the passed pawn',
    CALM_MANEUVERING_BALANCE: 'patient positional maneuvering'
});

function getThemeHumanLabel(theme, side = 'w') {
    if (theme === 'SEVENTH_RANK_INVASION') {
        return side === 'b' ? 'invading the 2nd rank' : 'invading the 7th rank';
    }
    return THEME_HUMAN_LABELS[theme] || 'active coordination';
}

/**
 * Validates that an ECO opening plan string does not contradict the live FEN
 * (e.g. recommending "Keep e5 solid" when Black's pawn is still on e7, or "develop Bc5 or Be7" when Bg7 is already fianchettoed).
 */
function isOpeningPlanCompatibleWithFen(board, side, sidePlan) {
    if (!board || !sidePlan || typeof sidePlan !== 'string') return false;
    const plan = sidePlan;
    const myColor = side === 'b' ? 'b' : 'w';
    const pieces = listPieces(board);
    const hasPawn = sq => {
        const occ = board.get(sq);
        return Boolean(occ && occ.color === myColor && occ.type === 'p');
    };
    // Guard "Keep e5/d5/e4/d4 solid" / "hold e5" when that pawn isn't actually on that square
    const keepPawnRe = /\b(?:keep|hold|anchor|defend|protect)\s+(?:the\s+)?([a-h][2-7])(?:\s+pawn)?\s*(?:solid|strong|firm|protected|safe)?/gi;
    let m;
    while ((m = keepPawnRe.exec(plan)) !== null) {
        const sq = m[1].toLowerCase();
        if (!hasPawn(sq)) return false;
    }
    // Guard "develop Bc5 or Be7" / "develop Bf4" when that color's bishop of the SAME square color is already off its home rank (e.g. fianchettoed on g7/g2) or gone
    const devBishopRe = /\bdevelop\s+(?:the\s+)?(?:dark-squared\s+|light-squared\s+)?(B[a-h][1-8])(?:\s+or\s+(B[a-h][1-8]))?/gi;
    const sqColorOf = sq => ((('abcdefgh'.indexOf(sq[0]) + Number(sq[1])) % 2) === 0 ? 'dark' : 'light');
    const homeRank = myColor === 'w' ? 1 : 8;
    const myBishops = pieces.filter(p => p.color === myColor && p.type === 'b');
    while ((m = devBishopRe.exec(plan)) !== null) {
        const targets = [m[1], m[2]].filter(Boolean).map(s => s.slice(1).toLowerCase());
        const targetColors = new Set(targets.map(sqColorOf));
        const hasUndevelopedMatching = myBishops.some(b =>
            Number(b.sq[1]) === homeRank && targetColors.has(sqColorOf(b.sq))
        );
        if (!hasUndevelopedMatching) return false;
    }
    return true;
}

const CENTRAL_PURPOSE_SQUARES = new Set(['c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5']);

function describeQuietLandingPurpose(step, { moverPoss, oppPoss }) {
    if (!step?.fenBefore || !step?.fenAfter || !step?.from || !step?.to) return '';
    const beforeB = safeChess(step.fenBefore);
    const afterB = safeChess(step.fenAfter);
    if (!beforeB || !afterB) return '';

    const moverColor = step.moverColor;
    const oppColor = otherColor(moverColor);

    // 1. Clears castling corridor
    const rights = step.fenBefore.split(' ')[2] || '';
    const isW = moverColor === 'w';
    const kingSq = isW ? 'e1' : 'e8';
    const kingCell = beforeB.get(kingSq);
    if (kingCell && kingCell.type === 'k' && kingCell.color === moverColor) {
        const ksSqs = isW ? ['f1', 'g1'] : ['f8', 'g8'];
        const qsSqs = isW ? ['b1', 'c1', 'd1'] : ['b8', 'c8', 'd8'];
        if (rights.includes(isW ? 'K' : 'k') && ksSqs.includes(step.from) && ksSqs.every(s => !afterB.get(s))) {
            return 'clearing the kingside to castle';
        }
        if (rights.includes(isW ? 'Q' : 'q') && qsSqs.includes(step.from) && qsSqs.every(s => !afterB.get(s))) {
            return 'clearing the queenside to castle';
        }
    }

    // 2. Newly eyes an enemy piece/pawn (excluding king)
    const piecesAfter = listPieces(afterB);
    const newlyEyed = [];
    for (const ep of piecesAfter) {
        if (ep.color !== oppColor || ep.type === 'k') continue;
        const hitsAfter = geometricAttackers(afterB, ep.sq, moverColor).some(a => a.sq === step.to);
        if (!hitsAfter) continue;
        const hitsBefore = geometricAttackers(beforeB, ep.sq, moverColor).some(a => a.sq === step.from);
        if (hitsBefore) continue;
        newlyEyed.push(ep);
    }
    if (newlyEyed.length > 0) {
        newlyEyed.sort((a, b) => {
            const vd = (PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0);
            if (vd !== 0) return vd;
            const ac = CENTRAL_PURPOSE_SQUARES.has(a.sq) ? 1 : 0;
            const bc = CENTRAL_PURPOSE_SQUARES.has(b.sq) ? 1 : 0;
            return bc - ac;
        });
        const ep = newlyEyed[0];
        return `pressuring ${oppPoss} ${ep.name} on ${ep.sq}`;
    }

    // 3. Newly guards an attacked or central friendly piece/pawn
    const newlyDefended = [];
    for (const fp of piecesAfter) {
        if (fp.color !== moverColor || fp.type === 'k' || fp.sq === step.to) continue;
        const defsAfter = geometricAttackers(afterB, fp.sq, moverColor).some(a => a.sq === step.to);
        if (!defsAfter) continue;
        const defsBefore = geometricAttackers(beforeB, fp.sq, moverColor).some(a => a.sq === step.from);
        if (defsBefore) continue;
        const isAttacked = geometricAttackers(afterB, fp.sq, oppColor).length > 0;
        const isCentralPawn = fp.type === 'p' && CENTRAL_PURPOSE_SQUARES.has(fp.sq);
        if (isAttacked || isCentralPawn) {
            newlyDefended.push({ ...fp, isAttacked });
        }
    }
    if (newlyDefended.length > 0) {
        newlyDefended.sort((a, b) =>
            (Number(b.isAttacked) - Number(a.isAttacked))
            || ((PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0))
        );
        const fp = newlyDefended[0];
        return `supporting ${moverPoss} ${fp.name} on ${fp.sq}`;
    }

    // 4. Controls specific empty key squares
    const sqs = [...(step.newlyControlledEmptySquares || []), ...(step.reinforcedKeySquares || [])]
        .filter((v, idx, arr) => v && v !== step.to && arr.indexOf(v) === idx)
        .slice(0, 2);
    if (sqs.length > 0) {
        return `controlling ${sqs.join(' and ')}`;
    }
    return '';
}

/**
 * Turns a deterministic `analyzeMoveCausality` record into crisp, 100% truthful English prose fragments
 * (`coreSentence`, `verbPhrase`, `participial`, `predicates`).
 * Never claims a check evasion "clears a rank for a rook", never duplicates squares, never confuses colors!
 */
export function describeMoveCausalityNatural(step, { perspectiveSide = null, isEngineSacrifice = false, forcedMateIn = null, pvSteps = null, suppressHang = false } = {}) {
    if (!step?.ok) {
        return { coreSentence: '', verbPhrase: 'improves the position', participial: 'improving coordination', predicates: [] };
    }
    const oppName = colorName(otherColor(step.moverColor));
    const moverPoss = perspectiveSide && step.moverColor === perspectiveSide ? 'your' : `${step.moverSide}'s`;
    const oppPoss = perspectiveSide && otherColor(step.moverColor) === perspectiveSide ? 'your' : `${oppName}'s`;
    const predicates = [`${step.san} (${step.from}->${step.to}) is legal for ${step.moverSide}`];

    // 1. Check evasion (strictly isolated from positional slider-unblocking tags!)
    if (step.isCheckEvasion) {
        const chk = step.checkingPiecesBefore?.[0];
        const chkDesc = chk ? `${oppPoss} ${chk.name} on ${chk.sq}` : 'the check';
        const carelessEvasionHang = Boolean(
            step.hangsMovedPiece && !suppressHang && !step.isForcedOnlyMove && !isEngineSacrifice && step.seePawns < -1
        );
        predicates.push(`${step.moverSide} king was in check before ${step.san}`);
        if (carelessEvasionHang) {
            predicates.push(`Landing square ${step.to} can be captured by ${step.hangsMovedPiece.recaptureSan}`);
        }
        if (step.evasionKind === 'capture_checker') {
            if (carelessEvasionHang) {
                const h = step.hangsMovedPiece;
                const vp = `captures ${oppPoss} checking ${step.capturedName || 'piece'}, but leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}`;
                return {
                    coreSentence: `${step.san} captures ${oppPoss} checking ${step.capturedName || 'piece'}, but leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}.`,
                    verbPhrase: vp,
                    participial: `capturing ${oppPoss} checking ${step.capturedName || 'piece'} while hanging ${moverPoss} ${step.pieceName} to ${h.recaptureSan}`,
                    predicates
                };
            }
            const vp = `eliminates ${oppPoss} checking ${step.capturedName || 'piece'}`;
            return {
                coreSentence: `${step.san} captures ${oppPoss} ${step.capturedName || 'piece'} to end the check.`,
                verbPhrase: vp,
                participial: `capturing ${oppPoss} ${step.capturedName || 'piece'}`,
                predicates
            };
        }
        if (step.evasionKind === 'interpose_check') {
            if (carelessEvasionHang) {
                const h = step.hangsMovedPiece;
                const vp = `interposes to block ${chkDesc}, but leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}`;
                return {
                    coreSentence: `${step.san} interposes to block the check from ${chkDesc}, but leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}.`,
                    verbPhrase: vp,
                    participial: `blocking the check from ${chkDesc} while hanging ${moverPoss} ${step.pieceName} to ${h.recaptureSan}`,
                    predicates
                };
            }
            const tempoTgt = step.directWinningTargets?.[0];
            const tempoTail = tempoTgt ? `, hitting ${oppPoss} ${tempoTgt.undefended ? 'undefended ' : ''}${tempoTgt.pieceName} on ${tempoTgt.sq}` : '';
            const vp = `blocks the check from ${chkDesc}${tempoTail}`;
            return {
                coreSentence: `${step.san} blocks the check from ${chkDesc}${tempoTail}.`,
                verbPhrase: vp,
                participial: `blocking the check from ${chkDesc}${tempoTail}`,
                predicates
            };
        }
        const capSuffix = step.capturedName ? `, capturing ${oppPoss} ${step.capturedName} there` : '';
        const kAtk = !capSuffix && step.directWinningTargets?.[0]
            ? `, attacking ${oppPoss} ${step.directWinningTargets[0].undefended ? 'undefended ' : ''}${step.directWinningTargets[0].pieceName} on ${step.directWinningTargets[0].sq}`
            : (!capSuffix && step.addsDefender
                ? `, keeping ${moverPoss} ${step.addsDefender.defendedPiece} on ${step.addsDefender.defendedSq} defended`
                : '');
        const vp = `escapes check from ${chkDesc}${capSuffix}${kAtk}`;
        return {
            coreSentence: `${step.san} escapes check from ${chkDesc}${capSuffix}${kAtk}.`,
            verbPhrase: vp,
            participial: `escaping check from ${chkDesc}${step.capturedName ? ` and taking ${oppPoss} ${step.capturedName}` : ''}`,
            predicates
        };
    }

    // 2. Checkmate / Stalemate
    if (step.givesMate) {
        predicates.push(`${step.san} delivers checkmate`);
        return {
            coreSentence: `${step.san} delivers checkmate.`,
            verbPhrase: `checkmates ${oppPoss} king`,
            participial: `delivering checkmate`,
            predicates
        };
    }
    if (step.causesStalemate) {
        predicates.push(`${step.san} leaves ${oppName} with 0 legal moves and not in check (stalemate)`);
        return {
            coreSentence: `${step.san} stalemates ${oppPoss} king, turning the game into an immediate draw.`,
            verbPhrase: `causes stalemate`,
            participial: `forcing a stalemate draw`,
            predicates
        };
    }

    if (step.promotion) {
        const promoName = PIECE_NAMES[step.promotion] || 'queen';
        let promoVp = step.capturedName
            ? `removes ${oppPoss} ${step.capturedName} and crowns a new ${promoName}${step.givesCheck ? ' with check' : ''}`
            : `turns ${moverPoss} passed pawn into a new ${promoName}${step.givesCheck ? ' with check' : ''}`;
        if (step.hangsMovedPiece && !step.givesMate) {
            promoVp += `, trading the promoted ${promoName} via ${step.hangsMovedPiece.recaptureSan}`;
        }
        predicates.push(`${step.san} promotes pawn to ${promoName} on ${step.to}`);
        return {
            coreSentence: `${step.san} ${promoVp}.`,
            verbPhrase: promoVp,
            participial: step.capturedName
                ? `removing ${oppPoss} ${step.capturedName} to crown a new ${promoName}`
                : `turning ${moverPoss} passed pawn into a new ${promoName}`,
            predicates
        };
    }

    // 2b. Forced mate-in-N sacrifice or engine sacrifice — never narrate as a blunder or leak UI labels!
    if (step.hangsMovedPiece && (isEngineSacrifice || (Number.isFinite(forcedMateIn) && forcedMateIn > 0))) {
        const pvFollow = Array.isArray(pvSteps) && pvSteps.length >= 3
            ? `: after ${oppName} plays ${pvSteps[1].san}, ${pvSteps[2].san} finishes the attack`
            : (Array.isArray(pvSteps) && pvSteps.length === 2
                ? `: forcing ${pvSteps[1].san}`
                : '');
        if (Number.isFinite(forcedMateIn) && forcedMateIn > 0) {
            predicates.push(`${step.san} initiates forced mate in ${forcedMateIn}`);
            const vp = `sacrifices ${moverPoss} ${step.pieceName} to force mate in ${forcedMateIn}`;
            return {
                coreSentence: `${step.san} sacrifices ${moverPoss} ${step.pieceName} to force a ${forcedMateIn}-move checkmate${pvFollow}.`,
                verbPhrase: vp,
                participial: `sacrificing ${moverPoss} ${step.pieceName} to force mate in ${forcedMateIn}`,
                predicates
            };
        }
        predicates.push(`Engine sacrifice ${step.san} on ${step.to}`);
        const vp = `offers a tactical ${step.pieceName} sacrifice for forcing follow-up play`;
        return {
            coreSentence: `${step.san} offers a tactical ${step.pieceName} sacrifice for forcing follow-up play${pvFollow}.`,
            verbPhrase: vp,
            participial: `offering a tactical ${step.pieceName} sacrifice`,
            predicates
        };
    }

    // 2c. Blunder / Hangs moved piece (MUST precede mate-threat parry so a losing hang is never praised!)
    if (step.hangsMovedPiece && !suppressHang) {
        const h = step.hangsMovedPiece;
        predicates.push(`Landing square ${step.to} can be captured by ${h.recaptureSan}`);
        return {
            coreSentence: `${step.san} leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}.`,
            verbPhrase: `leaves ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}`,
            participial: `leaving ${moverPoss} ${step.pieceName} open to ${h.recaptureSan}`,
            predicates
        };
    }

    // 3. Mate-threat parry (e.g. Rxc8 capturing Black's c8 rook that threatened Rxc1+ back-rank mate!)
    if (step.parriesMate && step.parriedThreat && !step.givesMate) {
        const pt = step.parriedThreat;
        const threatName = pt.kind === 'BACK_RANK_MATE_NET' ? 'back-rank mate threat' : 'checkmate threat';
        if (step.parryKind === 'captured_attacker' && step.capturedName) {
            predicates.push(`${step.san} captures ${oppName} ${step.capturedName} on ${step.to} and stops ${pt.san} (${threatName})`);
            const vp = `trades off ${oppPoss} attacking ${step.capturedName} to stop the ${pt.san} ${threatName}`;
            return {
                coreSentence: `${step.san} removes ${oppPoss} attacking ${step.capturedName}, stopping the ${pt.san} ${threatName}.`,
                verbPhrase: vp,
                participial: `removing the ${pt.san} ${threatName}`,
                predicates
            };
        }
        if (step.parryKind === 'created_luft') {
            predicates.push(`${step.san} opens king escape square on ${step.from} against ${pt.san} (${threatName})`);
            const vp = `opens an escape square on ${step.from} so ${moverPoss} king avoids the ${pt.san} ${threatName}`;
            return {
                coreSentence: `${step.san} opens a flight square on ${step.from} for ${moverPoss} king, neutralizing the ${pt.san} ${threatName}.`,
                verbPhrase: vp,
                participial: `creating an escape square against ${pt.san}`,
                predicates
            };
        }
        if (step.parryKind === 'guarded_entry') {
            predicates.push(`${step.san} covers ${pt.to} and stops ${pt.san} (${threatName})`);
            const vp = `covers ${pt.to} to stop the ${pt.san} ${threatName}`;
            return {
                coreSentence: `${step.san} covers ${pt.to}, shutting down ${oppPoss} ${pt.san} ${threatName}.`,
                verbPhrase: vp,
                participial: `guarding ${pt.to} against ${pt.san}`,
                predicates
            };
        }
        predicates.push(`${step.san} stops ${pt.san} (${threatName})`);
        const vp = `stops ${oppPoss} ${pt.san} ${threatName}`;
        return {
            coreSentence: `${step.san} neutralizes ${oppPoss} ${pt.san} ${threatName}.`,
            verbPhrase: vp,
            participial: `stopping the ${pt.san} ${threatName}`,
            predicates
        };
    }

    const clauses = [];
    let mainVp = '';

    if (step.capturedName) {
        predicates.push(`${step.san} captures ${oppName} ${step.capturedName} on ${step.to} (SEE ${step.seePawns >= 0 ? '+' : ''}${step.seePawns})`);
        const capturedVal = PIECE_VALUES[step.captured] || 1;
        const winFree = !step.targetWasDefended && step.seePawns > 0 && step.seePawns >= capturedVal;
        const winExchangeOrPileup = step.seePawns > 0 && !winFree;
        const evenSwap = step.seePawns === 0;
        const baseCap = winFree
            ? `wins ${oppPoss} undefended ${step.capturedName}`
            : (winExchangeOrPileup
                ? `wins ${oppPoss} ${step.capturedName} for a net ${step.seePawns}-point gain`
                : (evenSwap
                    ? `trades off ${oppPoss} ${step.capturedName}`
                    : `captures ${oppPoss} ${step.capturedName}`));
        mainVp = step.isDiscoveredCheck
            ? `${baseCap}, uncovering a discovered check`
            : (step.givesCheck
                ? `${baseCap} with check`
                : baseCap);
        clauses.push(`${step.san} ${mainVp}`);
    } else if (step.createdSkewer) {
        const sk = step.createdSkewer;
        predicates.push(`Skewer created: ${step.pieceName}@${step.to} -> ${sk.frontPiece}@${sk.frontSq} -> ${sk.behindPiece}@${sk.behindSq}`);
        mainVp = `skewers ${oppPoss} ${sk.frontPiece} on ${sk.frontSq} to win the ${sk.behindUndefended ? 'undefended ' : ''}${sk.behindPiece} on ${sk.behindSq}`;
        clauses.push(`${step.san} ${mainVp}`);
    } else if (step.isDiscoveredCheck) {
        predicates.push(`${step.san} uncovers a discovered check to ${oppName} king`);
        mainVp = `uncovers a discovered check against ${oppPoss} king`;
        clauses.push(`${step.san} ${mainVp}`);
    } else if (step.givesCheck) {
        predicates.push(`${step.san} gives check to ${oppName} king`);
        const isDevCheck = (step.piece === 'n' || step.piece === 'b')
            && Number(step.from[1]) === (step.moverColor === 'w' ? 1 : 8)
            && Number(step.to[1]) !== (step.moverColor === 'w' ? 1 : 8);
        if (step.evadesCapture) {
            mainVp = `escapes the attack on ${step.from} with check`;
        } else if (step.addsDefender) {
            mainVp = `checks ${oppPoss} king while defending ${moverPoss} ${step.addsDefender.defendedPiece} on ${step.addsDefender.defendedSq}`;
        } else if (step.directWinningTargets?.length) {
            const wt = step.directWinningTargets[0];
            mainVp = `checks ${oppPoss} king while attacking ${oppPoss} ${wt.undefended ? 'undefended ' : ''}${wt.pieceName} on ${wt.sq}`;
        } else if (isDevCheck) {
            mainVp = `develops ${moverPoss} ${step.pieceName} with check against ${oppPoss} king`;
        } else {
            mainVp = `checks ${oppPoss} king and forces an immediate response`;
        }
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (step.directFork && !step.createdSkewer) {
        const fTgts = step.directFork.targets.slice(0, 2);
        const tStr = fTgts.length === 2
            ? `${oppPoss} ${fTgts[0].pieceName} on ${fTgts[0].sq} and ${fTgts[1].pieceName} on ${fTgts[1].sq}`
            : fTgts.map(t => `${oppPoss} ${t.pieceName} on ${t.sq}`).join(' and ');
        predicates.push(`${step.pieceName} on ${step.to} simultaneously attacks ${step.directFork.targets.map(t => `${t.pieceName}@${t.sq}`).join(', ')}`);
        const fVp = `forks ${tStr}`;
        if (!mainVp) mainVp = fVp;
        clauses.push(clauses.length ? `and ${fVp}` : `${step.san} ${fVp}`);
    } else if (step.directWinningTargets.length > 0 && !step.createdSkewer && !(step.givesCheck && !step.capturedName)) {
        const t = step.directWinningTargets[0];
        predicates.push(`${step.pieceName} on ${step.to} attacks ${oppName} ${t.pieceName} on ${t.sq}`);
        const wVp = `attacks ${oppPoss} ${t.undefended ? 'undefended ' : ''}${t.pieceName} on ${t.sq}`;
        if (!mainVp) mainVp = wVp;
        clauses.push(clauses.length ? `while attacking ${oppPoss} ${t.pieceName} on ${t.sq}` : `${step.san} ${wVp}`);
    } else if (step.challengedTargets.length > 0 && clauses.length === 0 && !(step.createdPin && step.challengedTargets[0].sq === step.createdPin.pinnedSq)) {
        const ct = step.challengedTargets[0];
        const defNote = ct.defenders.length ? `, currently guarded by ${oppPoss} ${ct.defenders[0].pieceName} on ${ct.defenders[0].sq}` : '';
        const dblNote = ct.doublesPawns ? `, threatening to inflict doubled ${ct.doublesPawns.file}-pawns on recapture` : '';
        predicates.push(`${step.pieceName} on ${step.to} challenges ${oppName} ${ct.pieceName} on ${ct.sq}`);
        mainVp = `pressures ${oppPoss} ${ct.pieceName} on ${ct.sq}${defNote}${dblNote}`;
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (step.createdPin) {
        const p = step.createdPin;
        predicates.push(`Collinear pin created: ${p.pinnerPiece}@${p.pinnerSq} -> ${p.pinnedPiece}@${p.pinnedSq} -> ${p.behindPiece}@${p.behindSq}`);
        const pVp = p.isDiscoveredPin
            ? `uncovers a pin from ${moverPoss} ${p.pinnerPiece} on ${p.pinnerSq} against ${oppPoss} ${p.pinnedPiece} on ${p.pinnedSq}`
            : `pins ${oppPoss} ${p.pinnedPiece} on ${p.pinnedSq} against ${oppPoss} ${p.behindPiece} on ${p.behindSq}`;
        if (!mainVp) mainVp = pVp;
        clauses.push(clauses.length ? `and ${pVp}` : `${step.san} ${pVp}`);
    }

    if (step.interposesRay) {
        const ir = step.interposesRay;
        predicates.push(`${ir.blockerSq} lies strictly on ray ${ir.sliderSq}->${ir.protectedSq}`);
        const iVp = ir.blockerSq === step.to
            ? `blocks the line between ${oppPoss} ${ir.sliderPiece} on ${ir.sliderSq} and ${moverPoss} ${ir.protectedPiece} on ${ir.protectedSq}`
            : `blocks the line on ${ir.blockerSq} between ${oppPoss} ${ir.sliderPiece} on ${ir.sliderSq} and ${moverPoss} ${ir.protectedPiece} on ${ir.protectedSq}`;
        if (!mainVp) mainVp = iVp;
        if (!clauses.length) clauses.push(`${step.san} ${iVp}`);
    } else if (step.evadesCapture && !clauses.length) {
        const ev = step.evadesCapture;
        predicates.push(`${step.from} was attacked by ${oppName} ${ev.attackerPiece} on ${ev.attackerSq}`);
        mainVp = `moves ${moverPoss} ${ev.pieceName} out of the line of fire from ${oppPoss} ${ev.attackerPiece} on ${ev.attackerSq}`;
        clauses.push(`${step.san} ${mainVp}`);
    } else if (step.addsDefender && !clauses.length) {
        const ad = step.addsDefender;
        predicates.push(`${step.san} adds an unpinned defender to ${ad.defendedPiece} on ${ad.defendedSq}`);
        mainVp = `defends ${moverPoss} attacked ${ad.defendedPiece} on ${ad.defendedSq}`;
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (step.proactiveNextThreats.length > 0 && clauses.length < 2) {
        const nt = step.proactiveNextThreats[0];
        if (nt.kind === 'THREATENS_MATE') {
            predicates.push(`Next-ply threat verified: ${nt.threatSan} is checkmate`);
            const tVp = `threatens checkmate next move with ${nt.threatSan}`;
            if (!mainVp) mainVp = tVp;
            clauses.push(clauses.length ? `and ${tVp}` : `${step.san} ${tVp}`);
        } else if (nt.kind === 'THREATENS_ROYAL_FORK' || nt.kind === 'THREATENS_CHECK_FORK') {
            predicates.push(`Next-ply threat verified: ${nt.threatSan} forks king@${nt.kingSq} and ${nt.forkedPiece}@${nt.forkedSq}`);
            const tVp = `sets up ${nt.threatSan}, checking ${oppPoss} king on ${nt.kingSq} while forking ${oppPoss} ${nt.forkedPiece} on ${nt.forkedSq}`;
            if (!mainVp) mainVp = tVp;
            clauses.push(clauses.length ? `and ${tVp}` : `${step.san} ${tVp}`);
        } else if (nt.kind === 'THREATENS_FORK') {
            const pair = nt.targets.map(x => `${x.pieceName} on ${x.sq}`).join(' and ');
            predicates.push(`Next-ply fork threat verified: ${nt.threatSan}`);
            const tVp = `threatens ${nt.threatSan} to fork ${oppPoss} ${pair}`;
            if (!mainVp) mainVp = tVp;
            clauses.push(clauses.length ? `and ${tVp}` : `${step.san} ${tVp}`);
        } else if (nt.capturedPiece) {
            predicates.push(`Next-ply winning capture threat verified: ${nt.threatSan}`);
            const tVp = `threatens ${nt.threatSan} winning ${oppPoss} ${nt.capturedPiece} on ${nt.targetSq || nt.to}`;
            if (!mainVp) mainVp = tVp;
            clauses.push(clauses.length ? `and ${tVp}` : `${step.san} ${tVp}`);
        }
    }

    if (!clauses.length && step.castlesKing) {
        predicates.push(`${step.san} castles ${step.castlesKing}`);
        mainVp = `tucks ${moverPoss} king to safety while bringing the rook toward the center`;
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (!clauses.length && step.rookFileAction) {
        const rf = step.rookFileAction;
        if (rf.kind === 'open_file') {
            predicates.push(`${rf.file}-file has 0 pawns (open file)`);
            mainVp = step.from[0] === step.to[0]
                ? `repositions ${moverPoss} ${step.pieceName} along the open ${rf.file}-file`
                : `places ${moverPoss} ${step.pieceName} on the open ${rf.file}-file`;
        } else if (rf.kind === 'half_open_file') {
            predicates.push(`${rf.file}-file is half-open against ${oppName} pawn on ${rf.targetPawnSq}`);
            mainVp = `lines ${moverPoss} ${step.pieceName} up on the half-open ${rf.file}-file against ${oppPoss} pawn on ${rf.targetPawnSq}`;
        } else if (rf.kind === 'seventh_rank') {
            predicates.push(`${step.pieceName} invades rank ${rf.rank} on ${step.to}`);
            mainVp = `plants ${moverPoss} rook onto the ${rf.rank === 7 ? '7th' : '2nd'} rank to tie down ${oppPoss} base pawns`;
        } else {
            predicates.push(`${step.pieceName} on ${step.to} backs friendly pawn on ${rf.pawnSq}`);
            mainVp = `places ${moverPoss} ${step.pieceName} behind the ${rf.pawnSq} pawn to support its advance`;
        }
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (!clauses.length && !step.captured && !step.promotion && step.piece === 'p' && !step.bolstersFriendlyPawns?.length) {
        const isCenter4Pawn = 'de'.includes(step.to[0]) && (step.to[1] === '4' || step.to[1] === '5');
        if (isCenter4Pawn) {
            predicates.push(`Claims central space on ${step.to}`);
            mainVp = 'stakes a claim in the center';
            clauses.push(`${step.san} ${mainVp}`);
        }
    }

    if (step.unblockedSliders.length > 0 && clauses.length < 2) {
        const u = step.unblockedSliders[0];
        predicates.push(`Vacating ${step.from} opens ${u.line} for ${u.sliderPiece} on ${u.sliderSq}`);
        const uVp = `clears the ${u.line} for ${moverPoss} ${u.sliderPiece} on ${u.sliderSq}`;
        if (!mainVp) mainVp = uVp;
        else mainVp = `${mainVp} while ${uVp.replace(/^clears\b/, 'clearing')}`;
        clauses.push(clauses.length ? `while clearing the ${u.line} for ${moverPoss} ${u.sliderPiece} on ${u.sliderSq}` : `${step.san} ${uVp}`);
    }

    if (clauses.length > 0 && clauses.length < 2 && step.quietMotif?.kind === 'COLOR_COMPLEX_INVASION') {
        const qm = step.quietMotif;
        predicates.push(`Invades weakened ${qm.detailPiece} squares near ${oppName} king`);
        const cClause = `while invading the weakened ${qm.detailPiece} squares around ${oppPoss} king${qm.oppKingSq ? ` on ${qm.oppKingSq}` : ''}`;
        clauses.push(cClause);
        if (mainVp) mainVp = `${mainVp} ${cClause}`;
    }

    if (!clauses.length && step.bolstersFriendlyPawns?.length > 0) {
        const pSq = step.bolstersFriendlyPawns[0];
        predicates.push(`Pawn on ${step.to} defends friendly pawn on ${pSq}`);
        const isCentral = 'cdef'.includes(step.to[0]) || 'cdef'.includes(pSq[0]);
        const wingNote = isCentral
            ? 'to firm up central control'
            : ('ab'.includes(step.to[0]) ? 'on the queenside' : 'on the kingside');
        mainVp = `reinforces ${moverPoss} pawn on ${pSq} ${wingNote}`;
        clauses.push(`${step.san} ${mainVp}`);
    }

    if (!clauses.length) {
        const fIdx = 'abcdefgh'.indexOf(step.to[0]);
        const rNum = Number(step.to[1]);
        const fromFileIdx = 'abcdefgh'.indexOf(step.from[0]);
        const fromRank = Number(step.from[1]);
        const homeRank = step.moverColor === 'w' ? 1 : 8;
        const isCenter4 = (fIdx === 3 || fIdx === 4) && (rNum === 4 || rNum === 5);
        const isExtendedCenter = fIdx >= 2 && fIdx <= 5 && rNum >= 3 && rNum <= 6;
        const sqs = [...(step.newlyControlledEmptySquares || []), ...(step.reinforcedKeySquares || [])]
            .filter((v, idx, arr) => arr.indexOf(v) === idx)
            .slice(0, 2);
        const qm = step.quietMotif || null;
        const quietPurpose = describeQuietLandingPurpose(step, { moverPoss, oppPoss });
        if (qm && qm.kind !== 'PAWN_SPACE_OR_SUPPORT') {
            if (qm.kind === 'PROPHYLAXIS_PIN_STOP') {
                const prot = qm.protectedPiece && qm.protectedSq
                    ? (qm.isTruePin
                        ? ` pinning ${moverPoss} ${qm.protectedPiece} on ${qm.protectedSq}`
                        : ` bothering ${moverPoss} ${qm.protectedPiece} on ${qm.protectedSq}`)
                    : '';
                predicates.push(`Prevents ${oppName} ${qm.detailPiece} from landing on ${qm.targetSq}`);
                mainVp = `stops ${oppPoss} ${qm.detailPiece} from coming to ${qm.targetSq}${prot}`;
            } else if (qm.kind === 'PROPHYLAXIS_BREAK_STOP') {
                predicates.push(`Neutralizes ${oppName} pawn break ${qm.detailPiece}`);
                mainVp = `takes the sting out of ${oppPoss} ${qm.detailPiece} pawn break`;
            } else if (qm.kind === 'MINORITY_ATTACK_PUSH') {
                predicates.push(`Advances minority attack against ${oppName} pawn on ${qm.targetSq}`);
                mainVp = `pushes the minority attack forward against ${oppPoss} pawn on ${qm.targetSq}`;
            } else if (qm.kind === 'PAWN_STORM_ADVANCE') {
                predicates.push(`Advances ${qm.detailPiece} pawn storm toward ${qm.oppKingSq || oppName}`);
                mainVp = `pushes ${moverPoss} ${qm.detailPiece} pawn storm toward ${oppPoss} king${qm.oppKingSq ? ` on ${qm.oppKingSq}` : ''}`;
            } else if (qm.kind === 'COLOR_COMPLEX_INVASION') {
                predicates.push(`Invades weakened ${qm.detailPiece} squares near ${oppName} king`);
                mainVp = `invades the weakened ${qm.detailPiece} squares around ${oppPoss} king${qm.oppKingSq ? ` on ${qm.oppKingSq}` : ''}`;
            } else if (qm.kind === 'IQP_BLOCKADE') {
                predicates.push(`Blockades ${oppName} isolated pawn on ${qm.targetSq}`);
                mainVp = `anchors a blockade directly in front of ${oppPoss} isolated pawn on ${qm.targetSq}`;
            } else if (qm.kind === 'CHAIN_BASE_BREAK') {
                predicates.push(`Strikes base of ${oppName} pawn chain at ${qm.targetSq}`);
                mainVp = `challenges the base of ${oppPoss} pawn chain on ${qm.targetSq}`;
            } else if (qm.kind === 'KING_LUFT') {
                predicates.push(`Creates castled king luft on ${qm.targetSq}`);
                mainVp = `gives ${moverPoss} castled king breathing room on ${qm.targetSq} against back-rank checks`;
            } else if (qm.kind === 'OUTPOST_ANCHOR') {
                predicates.push(`Plants ${step.pieceName} on permanent outpost ${qm.targetSq}`);
                mainVp = qm.targetSq === step.to
                    ? `plants ${moverPoss} ${step.pieceName} on a permanent outpost where no ${oppName} pawn can chase it away`
                    : `plants ${moverPoss} ${step.pieceName} on the ${qm.targetSq} outpost where no ${oppName} pawn can chase it away`;
            } else if (qm.kind === 'CENTRAL_PERCH') {
                predicates.push(`Anchors ${step.pieceName} on central pawn-backed square ${qm.targetSq}`);
                mainVp = qm.targetSq === step.to
                    ? `anchors ${moverPoss} ${step.pieceName} on a pawn-backed central square`
                    : `anchors ${moverPoss} ${step.pieceName} on the central ${qm.targetSq} square backed by a pawn`;
            } else if (qm.kind === 'BLOCKADE_PAWN') {
                predicates.push(`Blockades ${oppName} ${qm.detailPiece} on ${qm.targetSq}`);
                mainVp = `blockades ${oppPoss} ${qm.detailPiece} on ${qm.targetSq}`;
            } else if (qm.kind === 'FIANCHETTO_BISHOP') {
                predicates.push(`Fianchettoes bishop on ${qm.targetSq}`);
                mainVp = `fianchettoes ${moverPoss} bishop onto the long diagonal`;
            } else if (qm.kind === 'CONNECTS_ROOKS') {
                predicates.push(`Clears back rank to connect rooks`);
                mainVp = `clears the back rank to connect ${moverPoss} rooks`;
            } else if (qm.kind === 'CONTESTS_OPEN_FILE') {
                predicates.push(`Contests open ${qm.targetSq}-file`);
                mainVp = `challenges ${oppPoss} rook for the open ${qm.targetSq}-file`;
            } else if (qm.kind === 'ROOK_BATTERY') {
                predicates.push(`Doubles heavy pieces on ${qm.targetSq}-file`);
                mainVp = `doubles heavy pieces on the ${qm.targetSq}-file`;
            } else if (qm.kind === 'ROOK_LIFT') {
                predicates.push(`Lifts rook to ${qm.targetSq}`);
                mainVp = `lifts ${moverPoss} rook up the board, ready to swing across`;
            } else if (qm.kind === 'CHALLENGES_ACTIVE_MINOR') {
                predicates.push(`Challenges ${oppName} ${qm.detailPiece} on ${qm.targetSq}`);
                mainVp = `challenges ${oppPoss} active ${qm.detailPiece} on ${qm.targetSq}`;
            } else if (qm.kind === 'PROPHYLAXIS_OVERPROTECT') {
                predicates.push(`Overprotects ${step.moverSide} ${qm.detailPiece} on ${qm.targetSq}`);
                mainVp = `reinforces ${moverPoss} ${qm.detailPiece} on ${qm.targetSq} before ${oppName} piles up on it`;
            } else if (qm.kind === 'ENDGAME_KING_MARCH') {
                predicates.push(`Centralizes endgame king toward ${qm.targetSq}`);
                mainVp = `marches ${moverPoss} king toward the center`;
            } else if (qm.kind === 'MOBILITY_UPGRADE') {
                predicates.push(`Expands ${step.pieceName} safe reach from ${qm.beforeReach} to ${qm.afterReach} squares`);
                const verbSeed = (step.san.charCodeAt(0) + (step.to.charCodeAt(0) || 0)) % 3;
                const moveVerb = ['shifts', 'repositions', 'reroutes'][verbSeed];
                mainVp = quietPurpose
                    ? `${moveVerb} ${moverPoss} ${step.pieceName} into an active post, ${quietPurpose}`
                    : `opens up ${moverPoss} ${step.pieceName}'s reach from ${qm.beforeReach} to ${qm.afterReach} squares`;
            }
        }
        if (mainVp) {
            // Resolved from quietMotif above.
        } else if (step.piece === 'p') {
            const pRank = Number(step.to[1]);
            const promSq = `${step.to[0]}${step.moverColor === 'w' ? '8' : '1'}`;
            const isAdvanced = (step.moverColor === 'w' && pRank >= 6) || (step.moverColor === 'b' && pRank <= 3);
            const afterB = step.fenAfter ? safeChess(step.fenAfter) : null;
            const reallyPassed = isAdvanced && afterB && isPassedPawn(afterB, step.to);
            if (reallyPassed) {
                mainVp = `pushes ${moverPoss} passed pawn toward ${promSq}`;
            } else if (isAdvanced) {
                mainVp = `advances ${moverPoss} pawn toward ${promSq}`;
            } else if (isCenter4) {
                mainVp = 'claims central space';
            } else if (step.to === 'c4' || step.to === 'c5') {
                mainVp = `fights for the ${step.moverColor === 'w' ? 'd5' : 'd4'} central square`;
            } else if (step.to === 'f4' || step.to === 'f5') {
                mainVp = `challenges the ${step.moverColor === 'w' ? 'e5' : 'e4'} square`;
            } else if (step.to === 'd3' || step.to === 'd6') {
                mainVp = `supports the ${step.moverColor === 'w' ? 'e4' : 'e5'} square while opening the ${step.moverColor === 'w' ? 'c1' : 'c8'} bishop diagonal`;
            } else if (step.to === 'e3' || step.to === 'e6') {
                mainVp = `supports the ${step.moverColor === 'w' ? 'd4' : 'd5'} square while opening the ${step.moverColor === 'w' ? 'f1' : 'f8'} bishop diagonal`;
            } else if (step.to === 'c3' || step.to === 'c6') {
                const bBeforeQ = step.fenBefore ? safeChess(step.fenBefore) : null;
                const hasOwnQ = bBeforeQ && listPieces(bBeforeQ).some(p => p.color === step.moverColor && p.type === 'q');
                mainVp = hasOwnQ
                    ? `backs up the ${step.moverColor === 'w' ? 'd4' : 'd5'} square while giving ${moverPoss} queen room on the queenside`
                    : `backs up the ${step.moverColor === 'w' ? 'd4' : 'd5'} square solidly`;
            } else if (step.to === 'f3' || step.to === 'f6') {
                mainVp = `bolsters the ${step.moverColor === 'w' ? 'e4' : 'e5'} square while opening the diagonal toward ${step.moverColor === 'w' ? 'g4' : 'g5'}`;
            } else if (step.to === 'b3' || step.to === 'g3' || step.to === 'b6' || step.to === 'g6') {
                const bSq = `${step.to[0] === 'b' ? 'c' : 'f'}${step.moverColor === 'w' ? '1' : '8'}`;
                const bBefore = step.fenBefore ? safeChess(step.fenBefore) : null;
                const homeB = bBefore?.get(bSq);
                if (homeB && homeB.color === step.moverColor && homeB.type === 'b') {
                    mainVp = `prepares the long diagonal for ${moverPoss} bishop from ${bSq}`;
                } else {
                    const wing = step.to[0] === 'b' ? 'queenside' : 'kingside';
                    mainVp = `prepares a long diagonal on the ${wing}`;
                }
            } else {
                const wing = 'abc'.includes(step.to[0]) ? 'queenside' : ('fgh'.includes(step.to[0]) ? 'kingside' : 'center');
                mainVp = `gains ${wing} pawn space`;
            }
        } else if ((step.piece === 'n' || step.piece === 'b') && fromRank === homeRank && rNum !== homeRank) {
            predicates.push(`Develops ${step.pieceName} from home rank ${step.from} to ${step.to}`);
            const devVerbs = ['develops', 'brings out', 'activates'];
            const dv = devVerbs[(step.san.charCodeAt(0) + (step.to.charCodeAt(1) || 0)) % devVerbs.length];
            const devTail = quietPurpose
                ? `, ${quietPurpose}`
                : (sqs.length >= 2 ? `, controlling ${sqs[0]} and ${sqs[1]}` : (sqs.length === 1 ? `, eyeing ${sqs[0]}` : ''));
            mainVp = `${dv} ${moverPoss} ${step.pieceName}${devTail || ' off the back rank'}`;
        } else if (step.piece === 'n' && (fromFileIdx === 0 || fromFileIdx === 7) && fIdx >= 1 && fIdx <= 6) {
            predicates.push(`Brings knight off the rim ${step.from}->${step.to}`);
            mainVp = `brings ${moverPoss} knight off the rim toward the center${quietPurpose ? `, ${quietPurpose}` : ''}`;
        } else if (step.piece === 'k' && rNum >= 3 && rNum <= 6 && fIdx >= 2 && fIdx <= 5) {
            predicates.push(`Centralizes king ${step.from}->${step.to}`);
            mainVp = `activates ${moverPoss} king toward the center${quietPurpose ? `, ${quietPurpose}` : ''}`;
        } else if (step.piece === 'k') {
            const distFromCenter = (f, r) => Math.abs(f - 3.5) + Math.abs(r - 4.5);
            if (distFromCenter(fIdx, rNum) < distFromCenter(fromFileIdx, fromRank)) {
                mainVp = `steps ${moverPoss} king closer to the center`;
            } else {
                mainVp = `shifts ${moverPoss} king off ${step.from}`;
            }
        } else if (step.piece === 'r' && step.from[0] !== step.to[0] && fIdx >= 2 && fIdx <= 5) {
            predicates.push(`Shifts rook to central ${step.to[0]}-file`);
            mainVp = `shifts ${moverPoss} rook onto the central ${step.to[0]}-file${quietPurpose ? `, ${quietPurpose}` : ''}`;
        } else if (isCenter4) {
            predicates.push(`Centralizes ${step.pieceName} on ${step.to}`);
            mainVp = `centralizes ${moverPoss} ${step.pieceName}${quietPurpose ? `, ${quietPurpose}` : ''}`;
        } else if (quietPurpose) {
            predicates.push(`${step.pieceName} on ${step.to}: ${quietPurpose}`);
            mainVp = `shifts ${moverPoss} ${step.pieceName} off ${step.from}, ${quietPurpose}`;
        } else if (sqs.length >= 1) {
            predicates.push(`${step.pieceName} on ${step.to} controls ${sqs[0]}`);
            mainVp = `improves ${moverPoss} ${step.pieceName} to control ${sqs[0]}`;
        } else {
            mainVp = `shifts ${moverPoss} ${step.pieceName} off ${step.from}`;
        }
        clauses.push(`${step.san} ${mainVp}`);
    }

    const coreSentence = `${clauses.join(' ')}.`.replace(/\.\.+/g, '.');
    const makeParticipial = vp => {
        if (!vp) return 'improving piece coordination';
        const m = vp.match(/^([a-z]+)(\s|$)/);
        if (!m) return vp;
        const w = m[1];
        const rest = vp.slice(w.length);
        const irregular = {
            goes: 'going',
            has: 'having',
            is: 'being',
            moves: 'moving',
            places: 'placing',
            captures: 'capturing',
            castles: 'castling',
            interposes: 'interposing',
            gives: 'giving',
            closes: 'closing',
            creates: 'creating',
            leaves: 'leaving',
            eliminates: 'eliminating',
            forces: 'forcing',
            freezes: 'freezing',
            challenges: 'challenging',
            pressures: 'pressuring',
            improves: 'improving',
            reinforces: 'reinforcing',
            safeguards: 'safeguarding',
            resolves: 'resolving',
            parries: 'parrying',
            steps: 'stepping',
            pins: 'pinning',
            wins: 'winning',
            stops: 'stopping',
            cuts: 'cutting',
            sets: 'setting',
            runs: 'running',
            takes: 'taking',
            makes: 'making',
            lines: 'lining',
            ties: 'tying',
            lies: 'lying',
            dies: 'dying',
            eyes: 'eyeing',
            frees: 'freeing',
            fianchettoes: 'fianchettoing',
            doubles: 'doubling',
            lifts: 'lifting',
            plants: 'planting',
            blockades: 'blockading',
            marches: 'marching',
            reroutes: 'rerouting',
            develops: 'developing',
            activates: 'activating',
            shifts: 'shifting',
            centralizes: 'centralizing',
            repositions: 'repositioning',
            pushes: 'pushing',
            claims: 'claiming',
            fights: 'fighting',
            gains: 'gaining',
            brings: 'bringing',
            anchors: 'anchoring',
            clears: 'clearing',
            tucks: 'tucking',
            stakes: 'staking',
            escapes: 'escaping',
            crowns: 'crowning',
            turns: 'turning',
            blocks: 'blocking',
            trades: 'trading',
            advances: 'advancing',
            removes: 'removing',
            opens: 'opening'
        };
        if (irregular[w]) return `${irregular[w]}${rest}`;
        if (/ies$/.test(w)) return `${w.slice(0, -3)}ying${rest}`;
        if (/(?:ch|sh|x|z|s)es$/.test(w)) return `${w.slice(0, -2)}ing${rest}`;
        if (/[^aeiou]es$/.test(w) && w.length >= 4) return `${w.slice(0, -2)}ing${rest}`;
        if (/s$/.test(w) && !/ss$/.test(w)) return `${w.slice(0, -1)}ing${rest}`;
        return vp;
    };
    return {
        coreSentence,
        verbPhrase: mainVp || 'improves piece coordination',
        participial: makeParticipial(mainVp),
        predicates
    };
}

/**
 * Helper: picks a template from `phrasePack.banks[bankKey]` via `PhraseSelector` and fills slots cleanly.
 */
function realizeFromBank(phraseSelector, bankKey, slots, fallbackTemplate, seedKey = '') {
    const pack = getKnowledgePackSync()?.phrasePack;
    const list = pack?.banks?.[bankKey];
    const tmpl = (Array.isArray(list) && list.length > 0)
        ? phraseSelector.pick(bankKey, list, { seedKey })
        : fallbackTemplate;
    return fillPhraseSlots(tmpl, slots);
}

/**
 * Option A Whole-Paragraph Realizer:
 * Looks up the most specific composite-situation paragraph bucket in `archetype-paragraphs.json`,
 * rotates across rhetorical skeleton + lead + close cadence via `PhraseSelector`, and safely fills slots.
 * Falls back cleanly to `realizeFromBank` / `fallbackText` if missing or if any placeholder remains unreplaced.
 */
function realizeArchetypeParagraph(phraseSelector, candidateKeys, slots, fallbackText, seedKey = '') {
    const hit = lookupArchetypeParagraphs(candidateKeys, slots);
    if (hit && hit.variants?.length > 0) {
        const tmpl = phraseSelector.pick(hit.key, hit.variants, { seedKey, slots });
        const filled = fillPhraseSlots(tmpl, slots)
            .replace(/\s*\(\s*\)/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        if (filled && !/\{[a-zA-Z0-9_]+\}/.test(filled)) {
            return filled;
        }
    }
    return fillPhraseSlots(fallbackText, slots);
}

const _fallbackTopLinesCache = new Map();

/**
 * Helper: ensures we have a board where `playerColor` is to move when choosing candidate moves for `playerColor`,
 * plus normalizes engine MultiPV `topLines` (`[{ uci, san, cp, mate, pvUci }]`).
 */
export function normalizeTopLinesForSide(fen, playerColor, rawTopLines = []) {
    const rawBoard = safeChess(fen);
    if (!rawBoard) return { analysisFen: fen, isMyTurnNow: true, lines: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const isMyTurnNow = rawBoard.turn() === me;
    const analysisFen = isMyTurnNow ? rawBoard.fen() : (flipTurnFen(rawBoard.fen(), me) || rawBoard.fen());
    const hasExplicitTopLines = Array.isArray(rawTopLines) && rawTopLines.length > 0;
    const cacheKey = `${analysisFen}|${me}`;
    if (!hasExplicitTopLines && _fallbackTopLinesCache.has(cacheKey)) {
        return { analysisFen, isMyTurnNow, lines: _fallbackTopLinesCache.get(cacheKey) };
    }
    const board = safeChess(analysisFen) || rawBoard;

    // Declare `lines` BEFORE the opponent-turn branch so `lines.push(...)` never hits a TDZ ReferenceError!
    const lines = [];
    // If it is the opponent's turn on `rawBoard` and `rawTopLines` contains legal moves for the opponent,
    // extract opponent-side eval (negated to `me`'s POV!) and step forward by opponent's best move so we never
    // hallucinate a reversed eval sign or coach the opponent's check evasion as "your move"!
    let oppPendingBest = null;
    if (!isMyTurnNow && hasExplicitTopLines) {
        const oppItem = rawTopLines[0];
        const oppPv = oppItem?.pvUci || oppItem?.pv || oppItem?.moves || [];
        const oppFirstTok = oppItem?.firstMoveUci || oppItem?.uci || oppPv[0] || oppItem?.san || '';
        const oppMv = resolveMove(rawBoard, oppFirstTok);
        if (oppMv) {
            const oppCpRaw = Number.isFinite(oppItem.scoreCp) ? oppItem.scoreCp
                : (Number.isFinite(oppItem.score?.cp) ? oppItem.score.cp : (Number.isFinite(oppItem.cp) ? oppItem.cp : null));
            const oppMateRaw = Number.isFinite(oppItem.score?.mate) ? oppItem.score.mate : (Number.isFinite(oppItem.mate) ? oppItem.mate : null);
            const myCpFromOpp = oppCpRaw !== null ? -oppCpRaw : null;
            const myMateFromOpp = oppMateRaw !== null ? -oppMateRaw : null;
            const simAfterOpp = safeChess(rawBoard.fen());
            simAfterOpp?.move(oppMv);
            const nextMyFen = simAfterOpp ? simAfterOpp.fen() : rawBoard.fen();
            const replyTok = oppPv[1] || '';
            const myReplyMv = simAfterOpp && replyTok ? resolveMove(simAfterOpp, replyTok) : null;
            oppPendingBest = {
                uci: `${oppMv.from}${oppMv.to}${oppMv.promotion || ''}`,
                san: oppMv.san,
                from: oppMv.from,
                to: oppMv.to,
                myCp: myCpFromOpp,
                myMate: myMateFromOpp,
                afterOppFen: nextMyFen
            };
            if (myReplyMv) {
                const replyUci = `${myReplyMv.from}${myReplyMv.to}${myReplyMv.promotion || ''}`;
                lines.push({
                    uci: replyUci,
                    san: myReplyMv.san,
                    from: myReplyMv.from,
                    to: myReplyMv.to,
                    cp: myCpFromOpp,
                    mate: myMateFromOpp,
                    pvTokens: oppPv.slice(1)
                });
                return { analysisFen: nextMyFen, isMyTurnNow: false, oppPendingBest, lines };
            }
            // Fall through to fast fallback on `nextMyFen` while keeping `myCpFromOpp` / `oppPendingBest`
            if (simAfterOpp && !simAfterOpp.in_checkmate() && !simAfterOpp.in_stalemate()) {
                const inner = normalizeTopLinesForSide(nextMyFen, me, []);
                const shifted = inner.lines.map((l, idx) => idx === 0
                    ? { ...l, cp: myCpFromOpp, mate: myMateFromOpp }
                    : l);
                return { analysisFen: nextMyFen, isMyTurnNow: false, oppPendingBest, lines: shifted };
            }
        }
    }

    for (const item of (hasExplicitTopLines ? rawTopLines : [])) {
        const pvArr = item.pvUci || item.pv || item.moves || [];
        const firstTok = item.firstMoveUci || item.uci || pvArr[0] || item.san || '';
        const mv = resolveMove(board, firstTok);
        if (!mv) continue;
        const uci = `${mv.from}${mv.to}${mv.promotion || ''}`;
        if (lines.some(l => l.uci === uci)) continue;
        const cp = Number.isFinite(item.scoreCp) ? item.scoreCp
            : (Number.isFinite(item.score?.cp) ? item.score.cp : (Number.isFinite(item.cp) ? item.cp : null));
        const mate = Number.isFinite(item.score?.mate) ? item.score.mate : (Number.isFinite(item.mate) ? item.mate : null);
        lines.push({
            uci,
            san: mv.san,
            from: mv.from,
            to: mv.to,
            cp,
            mate,
            pvUci: pvArr.length ? pvArr : [uci],
            pvTokens: pvArr.length ? pvArr : [uci]
        });
    }

    // Fallback if engine hasn't finished searching yet: use Opening Atlas (chained 2-3 plies!) -> Distilled HumanTemptation + 2-ply SEE safety!
    if (lines.length === 0 && board.turn() === me) {
        const atlas = lookupOpeningAtlas(board.fen());
        if (atlas?.bestUci) {
            const mv1 = resolveMove(board, atlas.bestUci);
            if (mv1) {
                const pvChain = [atlas.bestUci];
                const simPv = safeChess(board.fen());
                if (simPv?.move(mv1)) {
                    for (let depth = 0; depth < 2; depth++) {
                        const nxt = lookupOpeningAtlas(simPv.fen());
                        const nxtMv = nxt?.bestUci ? resolveMove(simPv, nxt.bestUci) : null;
                        if (!nxtMv) break;
                        pvChain.push(`${nxtMv.from}${nxtMv.to}${nxtMv.promotion || ''}`);
                        simPv.move(nxtMv);
                    }
                }
                lines.push({ uci: atlas.bestUci, san: mv1.san, from: mv1.from, to: mv1.to, cp: atlas.evalCp, mate: null, pvTokens: pvChain });
            }
            if (atlas.secondUci) {
                const mv2 = resolveMove(board, atlas.secondUci);
                if (mv2 && !lines.some(l => l.uci === atlas.secondUci)) {
                    lines.push({ uci: atlas.secondUci, san: mv2.san, from: mv2.from, to: mv2.to, cp: atlas.evalCp !== null ? atlas.evalCp - 20 : null, mate: null, pvTokens: [atlas.secondUci] });
                }
            }
        }
        if (lines.length < 2) {
            // Fast 2-ply tactical fallback: prefer mate, queen promotions, winning captures, and zero opponent knockouts!
            const ranked = rankMovesByHumanTemptation(board.fen());
            const shortlist = ranked.slice(0, Math.min(18, ranked.length));
            // Always ensure queen promotions & direct captures are included even if MLP ranked them lower
            const allLegal = board.moves({ verbose: true });
            const extraTactical = allLegal.filter(m => m.promotion === 'q' || m.san.includes('#') || (m.captured && (PIECE_VALUES[m.captured] || 0) >= 3));
            const candMap = new Map();
            for (const r of shortlist) candMap.set(r.uci, r);
            for (const m of extraTactical) {
                const uci = `${m.from}${m.to}${m.promotion || ''}`;
                if (!candMap.has(uci)) candMap.set(uci, { uci, san: m.san, from: m.from, to: m.to, logit: 0 });
            }
            const safeRanked = [...candMap.values()].map(r => {
                const c = analyzeMoveCausality(board.fen(), r.uci, { playerColor: me });
                let score = (r.logit || 0) * 0.5;
                if (c.ok) {
                    if (c.givesMate) return { ...r, score: 100000 };
                    const promo = r.uci.length === 5 ? r.uci[4] : '';
                    if (promo === 'q') {
                        // Only award full promotion bonus when the promoted queen isn't immediately captured for free!
                        score += c.hangsMovedPiece ? Math.max(0, c.seePawns * 105) : 720;
                    } else if (promo && !c.directFork) score -= 450; // avoid dubious underpromotion!
                    if (c.piece === 'p' && !promo) {
                        const rTo = Number(c.to[1]);
                        const adv = me === 'w' ? rTo : (9 - rTo);
                        if (adv === 7) score += 260;
                        else if (adv === 6) score += 130;
                    }
                    score += c.seePawns * 105;
                    if (c.directFork) score += 140;
                    else if (c.directWinningTargets?.length > 0) score += 45;
                    if (c.castlesKing) score += 55;
                    if (c.hangsMovedPiece && !(c.captured && c.seePawns >= 0)) score -= Math.max(180, c.hangsMovedPiece.netLossPawns * 110);
                    if (c.abandonedDefenses?.length > 0 && !c.captured) score -= 180;

                    // 2-ply opponent tactical reply penalty
                    const afterB = safeChess(c.fenAfter);
                    if (afterB && !afterB.in_checkmate() && !afterB.in_stalemate()) {
                        const oppMoves = afterB.moves({ verbose: true });
                        if (oppMoves.some(om => om.san.includes('#'))) {
                            score -= 9500;
                        } else {
                            let worstOppPenalty = 0;
                            if (oppMoves.some(om => om.promotion === 'q')) worstOppPenalty = Math.max(worstOppPenalty, 820);
                            const oppCaps = oppMoves.filter(om => om.captured);
                            if (oppCaps.length > 0) {
                                // Scan top 12 captures including higher-value pieces taking UNDEFENDED lower-value pieces (e.g. Qd8xd5, Rxb8, Bxa5)!
                                oppCaps.sort((a, b) => (PIECE_VALUES[b.captured] || 0) - (PIECE_VALUES[a.captured] || 0));
                                for (const oc of oppCaps.slice(0, 12)) {
                                    const exactSee = safeSee(c.fenAfter, oc.from, oc.to, afterB);
                                    if (exactSee >= 1) {
                                        worstOppPenalty = Math.max(worstOppPenalty, exactSee * 115);
                                    }
                                }
                            }
                            // Penalize allowing an immediate winning check-fork in degraded mode
                            const oppChecks = oppMoves.filter(om => om.san.includes('+') && !om.captured);
                            for (const chk of oppChecks.slice(0, 4)) {
                                const cAfter = safeChess(c.fenAfter);
                                if (cAfter?.move(chk)) {
                                    const royalSee = listPieces(cAfter).some(p =>
                                        p.color === me && p.type !== 'k' && p.type !== 'p'
                                        && (PIECE_VALUES[p.type] || 0) >= 3
                                        && cAfter.moves({ verbose: true }).some(m2 => m2.to === p.sq && m2.piece === chk.piece)
                                    );
                                    if (royalSee && cAfter.in_check()) worstOppPenalty = Math.max(worstOppPenalty, 120);
                                }
                            }
                            score -= worstOppPenalty;
                        }
                    }
                }
                return { ...r, score };
            }).sort((a, b) => b.score - a.score);

            for (const cand of safeRanked.slice(0, 3)) {
                if (lines.some(l => l.uci === cand.uci)) continue;
                lines.push({
                    uci: cand.uci,
                    san: cand.san,
                    from: cand.from,
                    to: cand.to,
                    cp: null,
                    mate: null,
                    pvTokens: [cand.uci]
                });
            }
        }
        if (!hasExplicitTopLines) {
            if (_fallbackTopLinesCache.size > 64) _fallbackTopLinesCache.clear();
            _fallbackTopLinesCache.set(cacheKey, lines);
        }
    }

    return { analysisFen: board.fen(), isMyTurnNow, oppPendingBest, lines };
}

/**
 * Builds the candidate move list for the interactive `"What if..."` Legal-Move Picker UI!
 * Ordered by `HumanTemptationMLP` eye-appeal so the 5 moves a human most wants to test sit right on top,
 * tagged with piece filter category (`p | n | b | r | q | k`) for instant pill filtering.
 */
export function buildWhatIfPickerCandidates(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, analysisFen: fen, moves: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const analysisFen = raw.turn() === me ? raw.fen() : (flipTurnFen(raw.fen(), me) || raw.fen());
    const board = safeChess(analysisFen);
    if (!board || board.turn() !== me) return { ok: false, analysisFen, moves: [] };

    const ranked = rankMovesByHumanTemptation(board.fen());
    return {
        ok: true,
        analysisFen: board.fen(),
        isHypotheticalTurn: raw.turn() !== me,
        moves: ranked.map((m, idx) => ({
            uci: m.uci,
            san: m.san,
            from: m.from,
            to: m.to,
            piece: m.piece,
            captured: m.captured,
            humanProb: m.humanProb,
            isTopTempting: idx < 5
        }))
    };
}

/**
 * Selects the dynamic 1-row quick-action chips (4 primary contextual chips + `More`)
 * based on game state and Pena's last turn!
 */
export function computeAdaptiveChipRow({
    fen,
    playerColor = 'w',
    lastActionId = '',
    gameOver = false,
    hasLastPlayerMove = false,
    hasLastOpponentMove = false,
    whyStreak = 0,
    unrevealedHint = false
} = {}) {
    if (gameOver) {
        return ['GAME_REVIEW', 'MY_LAST_MOVE', 'WHO_IS_BETTER', 'CONCEPT_DEMOS'];
    }
    const b = safeChess(fen);
    const inCheck = Boolean(b && b.turn() === (playerColor === 'b' ? 'b' : 'w') && b.in_check());

    if (lastActionId === 'HINT') {
        return ['DEEPER_CLUE', 'SHOW_MOVE', 'WHY', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'DEEPER_CLUE') {
        return ['SHOW_MOVE', 'WHY', 'THREATS', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'WHY') {
        if (whyStreak >= 6) {
            return unrevealedHint
                ? ['SHOW_MOVE', 'DEEPER_CLUE', 'CONCEPT_DEMOS', 'WHAT_IF_PICKER']
                : ['CONCEPT_DEMOS', 'SHOW_LINE', 'MAIN_PLAN', 'WHAT_IF_PICKER'];
        }
        if (unrevealedHint) {
            return ['WHY', 'SHOW_MOVE', 'DEEPER_CLUE', 'CONCEPT_DEMOS'];
        }
        return ['WHY', whyStreak >= 3 ? 'CONCEPT_DEMOS' : 'SHOW_LINE', 'WHAT_IF_PICKER', 'BEST_MOVE'];
    }
    if (lastActionId === 'BEST_MOVE' || lastActionId === 'SHOW_MOVE') {
        return ['WHY', 'SHOW_LINE', 'SECOND_OPTION', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'SECOND_OPTION' || lastActionId === 'SHOW_LINE') {
        return ['WHY', 'BEST_MOVE', 'WHAT_IF_PICKER', 'MAIN_PLAN'];
    }
    if (lastActionId === 'THREATS') {
        return ['WHY', 'BEST_MOVE', 'KING_SAFETY', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'KING_SAFETY') {
        return ['WHY', 'THREATS', 'BEST_MOVE', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'WORST_PIECE') {
        return ['WHY', 'MAIN_PLAN', 'BEST_MOVE', 'TARGETS_OUTPOSTS'];
    }
    if (['MAIN_PLAN', 'PAWN_BREAKS', 'TRADES', 'TARGETS_OUTPOSTS'].includes(lastActionId)) {
        return ['WHY', 'BEST_MOVE', 'WORST_PIECE', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'WHO_IS_BETTER' || lastActionId === 'ENDGAME_GUIDE') {
        return ['WHY', 'MAIN_PLAN', 'BEST_MOVE', 'TRADES'];
    }
    if (lastActionId === 'AUTO_ALERT' || lastActionId === 'MY_LAST_MOVE' || lastActionId === 'THEIR_LAST_MOVE') {
        return ['WHY', 'BEST_MOVE', 'THREATS', 'WHAT_IF_PICKER'];
    }
    if (lastActionId === 'WHAT_IF_MOVE') {
        return ['WHY', 'BEST_MOVE', 'WHAT_IF_PICKER', 'SHOW_LINE'];
    }
    if (inCheck) {
        return ['BEST_MOVE', 'WHY', 'THREATS', 'KING_SAFETY'];
    }
    if (b && b.turn() !== (playerColor === 'b' ? 'b' : 'w') && hasLastPlayerMove) {
        return ['MY_LAST_MOVE', 'MAIN_PLAN', 'THREATS', 'WORST_PIECE'];
    }
    if (hasLastOpponentMove) {
        return ['HINT', 'THEIR_LAST_MOVE', 'WHAT_IF_PICKER', 'MAIN_PLAN'];
    }
    return ['HINT', 'WHAT_IF_PICKER', 'MAIN_PLAN', 'THREATS'];
}

/**
 * Master Direct-Answer Chip Dispatcher.
 * Executes the exact dedicated solver for `actionId` and returns:
 *   `{ ok, actionId, userLabel, text, checkedPredicates, visual: { arrows, squares, variationFrames }, turnRecord, nextRowChips }`
 */
/**
 * Resolves live coaching Elo band (`CLUB` / `INTERMEDIATE` / `ADVANCED`) and numeric Elo
 * from explicit options, UI/pattern Elo band string, or live match accuracy over `gameHistory`.
 */
export function resolveCoachingElo({ playerElo = null, eloBand = null, skillLevel = null, gameHistory = [], playerColor = 'w', priorElo = null } = {}) {
    return estimateLiveElo({ playerElo, eloBand, skillLevel, gameHistory, playerColor, priorElo });
}

export function executeChipAction(actionId, {
    fen,
    beforeFen = '',
    playerColor = 'w',
    topLines = [],
    moveUci = '',
    moveEvalOracle = null, // optional `{ playedCp, playedMate, refutUci, refutSan }` from Stockfish when grading What-If or My-Last-Move
    gameHistory = [],      // array of `{ beforeFen, fen, san, uci, color, evalCp, bestUci }`
    parentTurnRecord = null,
    playerElo = null,
    eloBand: rawEloBand = null,
    skillLevel = null,
    priorElo = null,
    phraseSelector = new PhraseSelector()
} = {}) {
    const board = safeChess(fen);
    if (!board) {
        return {
            ok: false,
            actionId,
            userLabel: CHIP_CATALOG[actionId]?.fallback || actionId,
            text: 'Open or start a standard chess game first so I can read the board.',
            checkedPredicates: [],
            visual: { arrows: [], squares: [], variationUcis: [] },
            turnRecord: null,
            nextRowChips: ['HINT', 'MAIN_PLAN', 'THREATS', 'CONCEPT_DEMOS']
        };
    }

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    const mySide = colorName(me);
    const { analysisFen, isMyTurnNow, oppPendingBest, lines } = normalizeTopLinesForSide(fen, me, topLines);
    const analysisBoard = safeChess(analysisFen) || board;
    const atlas = lookupOpeningAtlas(analysisFen);
    const bestLine = lines[0] || null;
    const secondLine = lines[1] || null;
    const bestCausal = bestLine ? analyzeMoveCausality(analysisFen, bestLine.uci, { playerColor: me }) : null;
    // Use the ACTUAL current board (`board.fen()`) for situation themes so future opponent moves never leak (e.g. Bc5 before 10...Bc5)!
    const currentSitFen = isMyTurnNow ? analysisFen : board.fen();
    const { elo: activeElo, eloBand } = resolveCoachingElo({ playerElo, eloBand: rawEloBand, skillLevel, priorElo, gameHistory, playerColor: me });
    const situationCtx = analyzeChessSituations(currentSitFen, me, { topLines: isMyTurnNow ? lines : [], bestCausal: isMyTurnNow ? bestCausal : null, eloBand });
    const enrichQuietMove = (mvCausal, fenForMove = analysisFen, pvUci = []) => {
        if (!mvCausal?.ok || mvCausal.isCheckEvasion || mvCausal.captured || mvCausal.givesCheck || mvCausal.givesMate || mvCausal.hangsMovedPiece) return mvCausal;
        const deltaQm = analyzeQuietMoveDelta(fenForMove, mvCausal.uci, {
            playerColor: mvCausal.moverColor || me,
            pvUci,
            situationCtx: fenForMove === analysisFen ? situationCtx : null
        });
        if (deltaQm && !deltaQm.fromForest) mvCausal.quietMotif = deltaQm;
        else if (!mvCausal.quietMotif && deltaQm) mvCausal.quietMotif = deltaQm;
        return mvCausal;
    };
    enrichQuietMove(bestCausal, analysisFen, bestLine?.pvTokens || []);
    const allPieces = listPieces(board);
    const oppKing = listPieces(analysisBoard).find(p => p.color === opp && p.type === 'k');
    const myKing = listPieces(analysisBoard).find(p => p.color === me && p.type === 'k');

    // Unified position context so every coaching action agrees on forced mate, tactical cliffs, sacrifices, and piece counts.
    const hasEngineEval = Array.isArray(topLines) && topLines.some(l =>
        Number.isFinite(l?.scoreCp ?? l?.score?.cp ?? l?.cp)
        || Number.isFinite(l?.score?.mate ?? l?.mate)
    ) && Boolean(bestLine && (Number.isFinite(bestLine.cp) || bestLine.mate !== null));
    const myPawns = allPieces.filter(p => p.color === me && p.type === 'p').length;
    const oppPawns = allPieces.filter(p => p.color === opp && p.type === 'p').length;
    const myKnights = allPieces.filter(p => p.color === me && p.type === 'n').length;
    const oppKnights = allPieces.filter(p => p.color === opp && p.type === 'n').length;
    const myBishops = allPieces.filter(p => p.color === me && p.type === 'b').length;
    const oppBishops = allPieces.filter(p => p.color === opp && p.type === 'b').length;
    const myRooks = allPieces.filter(p => p.color === me && p.type === 'r').length;
    const oppRooks = allPieces.filter(p => p.color === opp && p.type === 'r').length;
    const myQueens = allPieces.filter(p => p.color === me && p.type === 'q').length;
    const oppQueens = allPieces.filter(p => p.color === opp && p.type === 'q').length;
    const myMinors = myKnights + myBishops;
    const oppMinors = oppKnights + oppBishops;
    const myNonPawns = myMinors + myRooks + myQueens;
    const oppNonPawns = oppMinors + oppRooks + oppQueens;
    const totalQueens = myQueens + oppQueens;
    const nonPawnMaterial = allPieces
        .filter(p => p.type !== 'k' && p.type !== 'p')
        .reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const isEndgame = nonPawnMaterial <= 16 || (totalQueens === 0 && nonPawnMaterial <= 24);
    const forcedMateForMe = (hasEngineEval && bestLine?.mate !== null && bestLine.mate > 0)
        ? bestLine.mate
        : (isMyTurnNow && bestCausal?.givesMate ? 1 : null);
    const forcedMateAgainstMe = (hasEngineEval && bestLine?.mate !== null && bestLine.mate < 0)
        ? Math.abs(bestLine.mate)
        : null;
    const tacticalCliffCp = (hasEngineEval && Number.isFinite(bestLine?.cp) && Number.isFinite(secondLine?.cp))
        ? (bestLine.cp - secondLine.cp)
        : 0;
    const bestIsSacrifice = Boolean(
        bestCausal?.hangsMovedPiece
        && (forcedMateForMe !== null || hasEngineEval)
    );
    const bestPvSeq = (bestLine?.pvTokens?.length >= 2)
        ? analyzeSequenceCausality(analysisFen, bestLine.pvTokens.slice(0, 4), { playerColor: me })
        : null;
    const moveNum = Number(board.fen().split(/\s+/)[5]) || 1;
    const castlingStr = board.fen().split(/\s+/)[2] || '-';
    const myCanCastle = me === 'w' ? /[KQ]/.test(castlingStr) : /[kq]/.test(castlingStr);
    const lastOppEntry = Array.isArray(gameHistory) && gameHistory.length
        ? [...gameHistory].reverse().find(h => h && h.color === opp && h.uci) || null
        : null;
    const lastOppMoveInfo = lastOppEntry?.uci && lastOppEntry.uci.length >= 4
        ? { from: lastOppEntry.uci.slice(0, 2), to: lastOppEntry.uci.slice(2, 4), san: lastOppEntry.san || '' }
        : null;
    let _trajectoryCache = null;
    const getTrajectory = () => (_trajectoryCache || (_trajectoryCache = analyzeGameTrajectory(board.fen(), gameHistory, { playerColor: me })));
    let _bpWitnessCache = null;
    const getBpWitness = () => (_bpWitnessCache || (_bpWitnessCache = binPropWitnesses({
        fen: currentSitFen,
        beforeFen: beforeFen || '',
        playerColor: me,
        bestMoves: bestCausal?.ok ? [bestCausal.uci] : []
    })));
    const ctx = {
        hasEngineEval,
        evalCp: hasEngineEval && Number.isFinite(bestLine?.cp) ? bestLine.cp : null,
        evalMate: hasEngineEval && Number.isFinite(bestLine?.mate) ? bestLine.mate : null,
        forcedMateForMe,
        forcedMateAgainstMe,
        tacticalCliffCp,
        bestIsSacrifice,
        bestPvSeq,
        moveNum,
        myCanCastle,
        inCheckNow: board.turn() === me && board.in_check(),
        hasMateIn1Now: Boolean(isMyTurnNow && bestCausal?.givesMate),
        isTacticalBoard: Boolean(
            (board.turn() === me && board.in_check())
            || forcedMateForMe !== null
            || forcedMateAgainstMe !== null
            || tacticalCliffCp >= 130
            || (bestCausal?.captured && bestCausal.seePawns >= 2)
            || bestCausal?.promotion
        ),
        myPawns, oppPawns,
        myKnights, oppKnights,
        myBishops, oppBishops,
        myMinors, oppMinors,
        totalMinors: myMinors + oppMinors,
        myRooks, oppRooks,
        totalRooks: myRooks + oppRooks,
        myQueens, oppQueens,
        totalQueens,
        myNonPawns,
        oppNonPawns,
        nonPawnMaterial,
        isEndgame,
        isPureKingPawn: myNonPawns === 0 && oppNonPawns === 0
    };

    const pickValidatedTheme = (fenForTheme) => {
        const bTheme = safeChess(fenForTheme) || board;
        const themePieces = listPieces(bTheme);
        const oppIsolatedCentral = themePieces.some(p => {
            if (!(p.color === opp && p.type === 'p' && 'de'.includes(p.sq[0]) && isIsolatedPawn(bTheme, p.sq))) return false;
            const blockRank = opp === 'w' ? Number(p.sq[1]) + 1 : Number(p.sq[1]) - 1;
            if (blockRank < 1 || blockRank > 8) return false;
            const occ = bTheme.get(`${p.sq[0]}${blockRank}`);
            return !occ || occ.type !== 'p';
        });
        const myHasPasser = themePieces.some(p => p.color === me && p.type === 'p' && isPassedPawn(bTheme, p.sq));
        const rankedThemes = predictStrategicThemes(fenForTheme, me);
        for (const item of rankedThemes) {
            const th = item?.theme;
            if (!th) continue;
            if (th === 'ISOLATED_PAWN_BLOCKADE' && (!oppIsolatedCentral || ctx.isPureKingPawn || ctx.myNonPawns === 0 || ctx.isTacticalBoard || Boolean(bestCausal?.captured))) continue;
            if (th === 'DEVELOP_AND_CASTLE' && (!myCanCastle || moveNum > 14)) continue;
            if ((th === 'OPEN_FILE_ROOK_CONTROL' || th === 'SEVENTH_RANK_INVASION' || th === 'ROOK_BEHIND_PASSED_PAWN') && ctx.myRooks === 0) continue;
            if (th === 'ROOK_BEHIND_PASSED_PAWN' && !myHasPasser) continue;
            if (th === 'BISHOP_PAIR_OPEN_LINES' && ctx.myBishops < 2) continue;
            if (th === 'OUTPOST_KNIGHT_ANCHOR' && ctx.myMinors === 0) continue;
            if (th === 'BAD_BISHOP_IMPROVEMENT' && ctx.myBishops === 0) continue;
            if (th === 'PASSED_PAWN_PUSH' && !myHasPasser) continue;
            if ((th === 'SIMPLIFY_MATERIAL_LEAD' || th === 'COMPLICATE_MATERIAL_DEFICIT') && (ctx.myNonPawns === 0 || ctx.oppNonPawns === 0)) continue;
            if (th === 'ENDGAME_KING_CENTRALIZATION' && !ctx.isEndgame) continue;
            return th;
        }
        return ctx.isPureKingPawn
            ? (myHasPasser ? 'PASSED_PAWN_PUSH' : 'ENDGAME_KING_CENTRALIZATION')
            : (myHasPasser ? 'PASSED_PAWN_PUSH' : 'CALM_MANEUVERING_BALANCE');
    };

    const seedBase = `${analysisFen}:${actionId}:${moveUci}`;
    const finish = (payload) => {
        const cleanText = String(payload.text || '')
            .replace(/[\u2014\u2013]/g, ', ')
            .replace(/\u00b7/g, '/')
            // Drop empty meta-opener sentences when concrete coaching text follows immediately
            .replace(/^(?:Look at what (?:White's|Black's|your|their) (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+) just did\.|(?:White|Black)'s last move (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+) had a clear purpose\.|With (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+), (?:White|Black) changed the board concretely\.|Here is (?:the idea behind|the concrete reason behind|why) [^.!?\n]+\.|(?:Look at|Watch) (?:how the board shifts|what changes on the board|what shifts on the board) after (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+)\.|(?:What actually changes after (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+)|Why(?: pick)? (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+))\?|(?:The point of (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+) is concrete|Trace the board one step ahead after (?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+))\.)\s+(?=\S)/i, '')
            // Avoid reflexive "Black ... Black's" / "White ... White's" inside one clause (skip if the opposite side appears in the span)
            .replace(/\b(White|Black)([^.!?;]{0,120})/g, (span, side, rest) => {
                const other = side === 'White' ? 'Black' : 'White';
                if (new RegExp(`\\b${other}\\b`).test(rest)) return span;
                if (rest.startsWith("'s")) return span;
                const possRx = new RegExp(`\\b${side}'s\\b`, 'g');
                if (!possRx.test(rest)) return span;
                return `${side}${rest.replace(possRx, 'their')}`;
            })
            // Deduplicate consecutive identical SAN lead sentences ("O-O. O-O ..." or "d8=Q instead. d8=Q ...")
            .replace(/\b(O-O(?:-O)?[+#]?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\.\s+\1\s+/g, '$1, which ')
            .replace(/\b(O-O(?:-O)?[+#]?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\s+instead\.\s+\1\s+/g, '$1 instead, which ')
            .replace(/\b(White|Black)'s pressure around \1's pressure\b/gi, "$1's pressure")
            .replace(/\b(White|Black) dropped protection on an exposed \1\b/gi, '$1 dropped protection on an exposed')
            .replace(/\bclaims central space with [a-h][1-8]\b/gi, 'claims central space')
            .replace(/\b(?:shut down|neutralize) your attacked pawn\b/gi, 'defend your attacked pawn')
            .replace(/\b((?:After|Once\s+(?:White|Black)\s+responds\s+with)\s+(?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+)),\s+From there,\s+/g, '$1, ')
            .replace(/\b([A-Za-z0-9]+) and ([A-Za-z0-9]+) and ([A-Za-z0-9]+)\b/g, '$1, $2, and $3')
            .replace(/\bon\s+([a-h][1-8])\s+on\s+\1\b/gi, 'on $1')
            .replace(/\bsits\s+still\s+sitting\b/gi, 'is still sitting')
            .replace(/\blineing\b/gi, 'lining')
            .replace(/\bruns into leaving\b/gi, 'allows')
            .replace(/\ballows (White|Black) can target\b/gi, 'allows $1 to target')
            .replace(/\ballows (White|Black) (can play|plays|checks|wins|finishes)\b/gi, (m, side, verb) => {
                const base = verb.replace(/^can /, '').replace(/s$/, '');
                return `lets ${side} ${base}`;
            })
            .replace(/\b1 points\b/gi, '1 point')
            .replace(/\b0 vs 1 pawn points\b/gi, '0 vs 1 pawn point')
            .replace(/\(([^()]*?)\s*\(([^()]*)\)\s*([^()]*)\)/g, (m, a, b, c) => `(${[a.trim(), b.trim(), c.trim()].filter(Boolean).join(', ')})`)
            .replace(/\b1 legal moves\b/gi, '1 legal move')
            .replace(/\b1 legal ways\b/gi, 'only 1 legal way')
            .replace(/\b1 open files\b/gi, '1 open file')
            .replace(/\byour 1 pawns\b/gi, 'your sole pawn')
            .replace(/\bwould have (wins|saves|stops|attacks|captures|develops|defends|pins|forks|clears|creates|pushes|places|checks|moves)\b/gi, (m, v) => {
                const map = { wins: 'win', saves: 'save', stops: 'stop', attacks: 'attack', captures: 'capture', develops: 'develop', defends: 'defend', pins: 'pin', forks: 'fork', clears: 'clear', creates: 'create', pushes: 'push', places: 'place', checks: 'check', moves: 'move' };
                return `would ${map[v.toLowerCase()] || v}`;
            })
            .replace(/\bwould (wins|saves|stops|attacks|captures|develops|defends|pins|forks|clears|creates|pushes|places|checks|moves)\b/gi, (m, v) => {
                const map = { wins: 'win', saves: 'save', stops: 'stop', attacks: 'attack', captures: 'capture', develops: 'develop', defends: 'defend', pins: 'pin', forks: 'fork', clears: 'clear', creates: 'create', pushes: 'push', places: 'place', checks: 'check', moves: 'move' };
                return `would ${map[v.toLowerCase()] || v}`;
            })
            .replace(/\bStart pushing on the (kingside|queenside) toward ([a-h]),/gi, 'Start pushing on the $1 toward the $2-file,')
            .replace(/\bin this under pressure\b/gi, 'in this tough position')
            .replace(/\bthis under pressure\b/gi, 'this tough position')
            .replace(/\bthe under pressure\b/gi, 'the defensive fight')
            .replace(/\bis (cannot|has)\b/gi, '$1')
            .replace(/\bcleanest clean\b/gi, 'cleanest')
            .replace(/\bdefend stubbornly cleanly\b/gi, 'defend accurately')
            .replace(/\bcapture hang\b/gi, 'hanging capture')
            .replace(/\bthreatens ((?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+)) threat\b/gi, 'threatens $1')
            .replace(/\ba an\b/gi, 'an')
            .replace(/\bfirst make sure you ([^.]+?) first\b/gi, 'first make sure you $1')
            .replace(/\s+,/g, ',')
            .replace(/\b([.!?]\s+)(?![a-h](?:x[a-h][1-8]|[1-8]))([a-z])/g, (m, punct, ch) => `${punct}${ch.toUpperCase()}`)
            .replace(/\bthe main pawn targets are ([^.]+)\./i, (m, list) => list.includes(' and ') ? m : `the main pawn target is ${list}.`)
            .replace(/\b(and|while)\s+while\b/gi, 'while')
            .replace(/\bnearby near (?:your|their|White's|Black's)(?:\s+king)?/gi, 'nearby')
            .replace(/\bbecause (places|moves|gives|improves|captures|attacks|controls|sets|pushes|advances|repositions|reinforces|defends|pins|forks|clears|creates|leaves|steps|eliminates|blocks|parries|prevents|keeps|holds|drops|hangs|allows|takes|wins|stops|forces|cuts|opens|protects|neutralizes|avoids|resolves|uncovers|sacrifices|promotes|checks|wins)\b/gi, 'because it $1')
            .replace(/\bafter ((?:O-O(?:-O)?[+#]?|[A-Za-z0-9+#=]+)),\s+\1\b/gi, 'after $1')
            .replace(/\b-0\.0 pawns\b/g, '0.0 pawns')
            .replace(/\b1 steps\b/gi, '1 step')
            .replace(/\b(Looking across [^,]+,|Checking [^,]+,|Scanning [^,]+,|Evaluating [^,]+,|Across the board,|Comparing [^,]+,|Right now,)\s+(No|Everything|There|Your|Their|Nothing|Neither|Keep)\b/g, (m, lead, word) => `${lead} ${word.toLowerCase()}`)
            .replace(/\b(Right now[^.!?]*[.!?]\s*)Right now\b/gi, '$1Currently')
            .replace(/:\s+(At the moment|It)\b/g, (m, w) => `: ${w.toLowerCase()}`)
            .replace(/\b(At the moment[^.!?]*?)\s+right now\b/gi, '$1')
            .replace(/\b(move|place|capture|castle|interpose|create|give|close|force|freeze|leave|eliminate|challenge|pressure|improve|reinforce|safeguard|resolve|parry|line)ing\b/gi, (m, stem) => {
                if (stem.endsWith('e')) return `${stem.slice(0, -1)}ing`;
                return m;
            })
            .replace(/\bthe open ([a-h])\/([a-h])-file is nearby\b/gi, 'the open $1- and $2-files are nearby')
            .replace(/\bthe open ([a-h])\/([a-h])\/([a-h])-file is nearby\b/gi, 'the open $1-, $2-, and $3-files are nearby')
            .replace(/\b(?:about|roughly)\s+(?:about|roughly)\b/gi, 'about')
            .replace(/,{2,}/g, ',')
            .replace(/\band Both\b/g, 'and both')
            .replace(/\bgoing on,\s+focus on\b/gi, 'going on, so focus on')
            .replace(/,\s+(With|Tuck|Keep|Look|Check)\b/g, (m, w) => `, ${w.toLowerCase()}`)
            .replace(/:\s+(Everything|There|No|Your|Nothing)\b/g, (m, w) => `: ${w.toLowerCase()}`)
            .replace(/\bbecause\s+If\b/g, 'because if')
            .replace(/\s{2,}/g, ' ')
            .trim()
            .replace(/^(?![a-h](?:x[a-h][1-8]|[1-8]))[a-z]/, c => c.toUpperCase());
        const gameOver = board.in_checkmate() || board.in_stalemate() || board.in_draw();
        const trPayload = payload.turnRecord || {};
        // Centralized opponent-turn framing guard so coaching never presents post-oppPendingBest moves as immediate moves on `fen`!
        let finalOutText = cleanText;
        if (!isMyTurnNow && oppPendingBest?.san
            && ['BEST_MOVE', 'SECOND_OPTION', 'SHOW_LINE', 'MAIN_PLAN', 'PAWN_BREAKS', 'THREATS'].includes(actionId)
            && !/(?:it is|once|after)\s+(?:White|Black)/i.test(finalOutText)) {
            const headFixed = /^(?:White|Black|[KQRBNO][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]\b)/.test(finalOutText)
                ? finalOutText
                : `${finalOutText.charAt(0).toLowerCase()}${finalOutText.slice(1)}`;
            finalOutText = `It is ${oppSide}'s turn first (watch for ${oppPendingBest.san}). Once your turn arrives, ${headFixed}`;
        }
        finalOutText = finalOutText.replace(/:\s+([a-z][^:.!?]{0,24}):\s+/g, ', $1: ');
        if (eloBand === 'CLUB') {
            finalOutText = adaptCoachingVocabulary(finalOutText, eloBand, { skip: actionId === 'EXPLAIN_TERM' || actionId === 'CONCEPT_DEMOS' });
        }
        const mergedTurnRecord = {
            id: `${Date.now()}-${actionId}`,
            actionId,
            rootTopic: trPayload.rootTopic || actionId,
            whyStreak: Number.isInteger(trPayload.whyStreak) ? trPayload.whyStreak : 0,
            explainedTiers: Array.isArray(trPayload.explainedTiers) ? trPayload.explainedTiers : [],
            fen: board.fen(),
            analysisFen,
            ...trPayload
        };
        return {
            ok: true,
            actionId,
            fen: board.fen(),
            analysisFen,
            userLabel: payload.userLabel || CHIP_CATALOG[actionId]?.fallback || actionId,
            text: finalOutText,
            checkedPredicates: (payload.checkedPredicates || []).filter(Boolean),
            visual: {
                arrows: payload.arrows || [],
                squares: payload.squares || [],
                variationUcis: payload.variationUcis || []
            },
            turnRecord: mergedTurnRecord,
            nextRowChips: payload.nextRowChips || computeAdaptiveChipRow({
                fen: board.fen(),
                playerColor: me,
                lastActionId: actionId,
                gameOver,
                hasLastPlayerMove: gameHistory.some(h => h.color === me),
                hasLastOpponentMove: gameHistory.some(h => h.color === opp),
                whyStreak: mergedTurnRecord.whyStreak || 0,
                unrevealedHint: Boolean(mergedTurnRecord.withheldDestination)
            })
        };
    };

    // Terminal board check for move-seeking chips
    if ((board.in_checkmate() || board.in_stalemate()) && ['HINT', 'DEEPER_CLUE', 'SHOW_MOVE', 'BEST_MOVE', 'SECOND_OPTION', 'SHOW_LINE'].includes(actionId)) {
        const endMsg = board.in_checkmate()
            ? `The game is already over by checkmate (${colorName(otherColor(board.turn()))} won). Click "Review game" to step through the turning points.`
            : 'The game ended in stalemate with no legal moves remaining. Click "Review game" to step through the key moments.';
        return finish({
            text: endMsg,
            checkedPredicates: [board.in_checkmate() ? 'Checkmate verified on board' : 'Stalemate verified on board'],
            nextRowChips: ['GAME_REVIEW', 'MY_LAST_MOVE', 'WHO_IS_BETTER', 'CONCEPT_DEMOS']
        });
    }

    // =========================================================================
    // ACTION 1: HINT (Zero destination spoilers!)
    // =========================================================================
    if (actionId === 'HINT') {
        if (!bestCausal?.ok) {
            return finish({ text: 'No legal moves are available for your side right now.', checkedPredicates: [] });
        }
        const preds = [`${mySide} ${bestCausal.pieceName} sits on ${bestCausal.from}`];
        let bankKey = 'HINT:POSITIONAL_IMPROVEMENT';
        let targetDesc = 'key central squares';
        let threatDesc = `${oppSide}'s pressure`;
        let planAim = 'better piece coordination';
        let trapWarning = '';
        let zwischenzugInfo = null;
        let crossBoardInfo = null;
        const trapHit = detectHumanTemptationTrap(analysisFen, { playerColor: me, bestMove: bestCausal, topLines: lines, atlas, describeMove: describeMoveCausalityNatural, elo: activeElo });
        if (trapHit?.hintTrapSan && trapHit.hintTrapSan !== bestCausal.san && trapHit.trapMove?.to !== bestCausal.to) {
            trapWarning = trapHit.hintTrapSan;
        }
        if (isMyTurnNow && !ctx.inCheckNow && !ctx.forcedMateForMe) {
            zwischenzugInfo = detectZwischenzug(analysisFen, beforeFen, { playerColor: me, bestMove: bestCausal, topLines: lines, gameHistory });
            crossBoardInfo = detectCrossBoardBlindspot(bestCausal, lastOppMoveInfo, { tacticalCliffCp: ctx.tacticalCliffCp, playerColor: me });
        }
        if (zwischenzugInfo?.spoilerFreeHint) {
            const zwHint = zwischenzugInfo.spoilerFreeHint;
            const zwSpoilerRx = new RegExp(`\\b(?:${bestCausal.to}|${bestCausal.san.replace(/[+#]/g, '\\$&')})\\b`);
            if (!zwSpoilerRx.test(zwHint)) {
                return finish({
                    text: zwHint,
                    checkedPredicates: [
                        ...preds,
                        `Zwischenzug spotted instead of automatic recapture on ${zwischenzugInfo.capSq}`
                    ],
                    squares: [bestCausal.from],
                    turnRecord: { focusMove: bestCausal, withheldDestination: bestCausal.to, zwischenzugInfo, crossBoardInfo }
                });
            }
        }

        let hintKeys = ['HINT:POSITIONAL_IMPROVE'];
        if (ctx.forcedMateForMe === 1) {
            hintKeys = ['HINT:MATE_1'];
            preds.push(`Forced mate in 1 starts from ${bestCausal.from}`);
        } else if (ctx.forcedMateForMe !== null && ctx.forcedMateForMe > 1) {
            hintKeys = ['HINT:MATE_N'];
            preds.push(`Forced mate in ${ctx.forcedMateForMe} starts from ${bestCausal.from}`);
        } else if (bestCausal.parriesMate && bestCausal.parriedThreat) {
            hintKeys = ['HINT:DEFENSIVE_SAVE'];
            threatDesc = `${oppSide}'s ${bestCausal.parriedThreat.san} checkmate threat`;
            preds.push(`Checkmate threat ${bestCausal.parriedThreat.san} must be neutralized using ${bestCausal.pieceName} on ${bestCausal.from}`);
        } else if (bestCausal.isCheckEvasion) {
            const isKnightChk = bestCausal.checkingPiecesBefore?.[0]?.type === 'n';
            hintKeys = bestCausal.isForcedOnlyMove
                ? ['HINT:CHECK_EVASION_ONLY']
                : (isKnightChk ? ['HINT:CHECK_EVASION_KNIGHT'] : ['HINT:CHECK_EVASION_MULTI']);
            preds.push(`${mySide} king on ${myKing?.sq || ''} is currently in check`);
        } else if (bestCausal.directFork) {
            hintKeys = ['HINT:FORK'];
            targetDesc = `two ${oppSide} targets at once`;
            preds.push(`Double-attack tactical motif available from ${bestCausal.from}`);
        } else if (ctx.bestIsSacrifice || (bestCausal.hangsMovedPiece && bestCausal.piece !== 'k')) {
            const sacText = `Look past immediate material counts: your ${bestCausal.pieceName} on ${bestCausal.from} starts a forcing tactical sequence against ${oppSide}.`;
            const sacSpoilerRx = new RegExp(`\\b(?:${bestCausal.to}|${bestCausal.san.replace(/[+#]/g, '\\$&')})\\b`);
            const safeSacText = sacSpoilerRx.test(sacText)
                ? `Look past immediate material counts: your ${bestCausal.pieceName} starts a forcing tactical sequence against ${oppSide}.`
                : sacText;
            return finish({
                text: safeSacText,
                checkedPredicates: [`Tactical sacrifice candidate starts from ${mySide} ${bestCausal.pieceName} on ${bestCausal.from}`],
                squares: [bestCausal.from],
                turnRecord: { focusMove: bestCausal, withheldDestination: bestCausal.to }
            });
        } else if (bestCausal.captured && bestCausal.seePawns >= 1) {
            hintKeys = ['HINT:WINNING_CAPTURE'];
            targetDesc = bestCausal.capturedName ? `an exposed ${oppSide} ${bestCausal.capturedName}` : `a loose ${oppSide} piece`;
            preds.push(`Winning capture verified for ${bestCausal.pieceName} on ${bestCausal.from}`);
        } else if (bestCausal.directWinningTargets.some(t => t.pieceName !== 'pawn' || t.undefended)) {
            hintKeys = ['HINT:PIN_OR_THREAT'];
            const topT = bestCausal.directWinningTargets.find(t => t.pieceName !== 'pawn' || t.undefended);
            targetDesc = `an exposed ${oppSide} ${topT.pieceName}`;
            preds.push(`Attacking threat verified for ${bestCausal.pieceName} on ${bestCausal.from}`);
        } else if (ctx.tacticalCliffCp >= 160 && (bestCausal.evadesCapture || bestCausal.interposesRay || bestCausal.addsDefender || bestCausal.parriesMate)) {
            hintKeys = ['HINT:CLIFF_PRECISION', 'HINT:DEFENSIVE_SAVE'];
            preds.push(`Large accuracy cliff (+${(ctx.tacticalCliffCp / 100).toFixed(1)} pawns) on ${bestCausal.pieceName} at ${bestCausal.from}`);
        } else if (bestCausal.proactiveNextThreats.length > 0 || bestCausal.createdPin) {
            hintKeys = ['HINT:PIN_OR_THREAT'];
            targetDesc = `${oppSide}'s tactical alignment`;
            preds.push(`2-ply tactical motif verified for ${bestCausal.pieceName} on ${bestCausal.from}`);
        } else if (
            !(ctx.hasEngineEval && ((ctx.evalMate !== null && ctx.evalMate > 0) || (ctx.evalCp !== null && ctx.evalCp >= 300)))
            && (bestCausal.evadesCapture || bestCausal.interposesRay || bestCausal.addsDefender || bestCausal.parriesMate)
        ) {
            hintKeys = ['HINT:DEFENSIVE_SAVE'];
            if (bestCausal.evadesCapture) {
                const { attackerPiece, attackerSq } = bestCausal.evadesCapture;
                threatDesc = (attackerSq && attackerSq !== bestCausal.to)
                    ? `${oppSide}'s ${attackerPiece} on ${attackerSq}`
                    : `${oppSide}'s attacking ${attackerPiece}`;
            } else if (bestCausal.addsDefender) {
                threatDesc = `your attacked ${bestCausal.addsDefender.defendedPiece}`;
            }
            preds.push(`Defensive priority verified for ${bestCausal.pieceName} on ${bestCausal.from}`);
        } else if (ctx.isTacticalBoard && ctx.tacticalCliffCp >= 180) {
            hintKeys = ['HINT:CLIFF_PRECISION'];
            preds.push(`Tactical precision needed around ${bestCausal.from}`);
        } else {
            const topTheme = pickValidatedTheme(analysisFen);
            planAim = getThemeHumanLabel(topTheme, me);
            if (bestCausal.rookFileAction?.kind === 'open_file') {
                planAim = 'claiming the open file';
                hintKeys = ['HINT:OPEN_FILE_ROOK', 'HINT:POSITIONAL_IMPROVE'];
            } else if ((bestCausal.castlesKing || (topTheme === 'DEVELOP_AND_CASTLE' && ctx.moveNum <= 10)) && bestCausal.piece !== 'q') {
                planAim = 'king safety and development';
                hintKeys = ['HINT:OPENING_DEV_CASTLE', 'HINT:POSITIONAL_IMPROVE'];
            } else if (bestCausal.promotion) {
                planAim = 'promoting your pawn';
                hintKeys = ['HINT:PASSED_PAWN', 'HINT:POSITIONAL_IMPROVE'];
            } else if (bestCausal.piece === 'p' && isPassedPawn(analysisBoard, bestCausal.from)) {
                planAim = 'advancing your passed pawn';
                hintKeys = ['HINT:PASSED_PAWN', 'HINT:POSITIONAL_IMPROVE'];
            } else if (ctx.isEndgame) {
                hintKeys = ['HINT:ENDGAME_KING', 'HINT:POSITIONAL_IMPROVE'];
            }
        }
        const evasionCount = bestCausal.isCheckEvasion ? analysisBoard.moves().length : 0;

        const hintPieceKey = (bestCausal.pieceName || '').toUpperCase();
        const hintGoalMap = {
            'HINT:MATE_1': 'MATE_1',
            'HINT:MATE_N': 'MATE_N',
            'HINT:FORK': 'FORK',
            'HINT:WINNING_CAPTURE': 'WINNING_CAPTURE',
            'HINT:PIN_OR_THREAT': 'PIN_OR_THREAT',
            'HINT:DEFENSIVE_SAVE': 'DEFENSIVE_SAVE',
            'HINT:CLIFF_PRECISION': 'CLIFF_PRECISION',
            'HINT:OPEN_FILE_ROOK': 'OPEN_FILE',
            'HINT:ENDGAME_KING': 'ENDGAME_MARCH'
        };
        let hint2dGoal = hintGoalMap[hintKeys[0]] || null;
        if (!hint2dGoal && bestCausal.quietMotif?.kind) {
            const qk = bestCausal.quietMotif.kind;
            if (qk === 'OUTPOST_ANCHOR' || qk === 'BLOCKADE_PAWN' || qk === 'KING_LUFT' || qk === 'CONNECTS_ROOKS' || qk === 'FIANCHETTO_BISHOP' || qk === 'MOBILITY_UPGRADE') {
                hint2dGoal = qk;
            } else if (qk === 'CONTESTS_OPEN_FILE' || qk === 'ROOK_BATTERY' || qk === 'ROOK_LIFT') {
                hint2dGoal = 'OPEN_FILE';
            } else if (qk === 'PROPHYLAXIS_OVERPROTECT') {
                hint2dGoal = 'PROPHYLAXIS';
            } else if (qk === 'ENDGAME_KING_MARCH') {
                hint2dGoal = 'ENDGAME_MARCH';
            }
        }
        const hintCandidateKeys = hint2dGoal ? [`HINT:${hintPieceKey}:${hint2dGoal}`, ...hintKeys] : hintKeys;
        let text = realizeArchetypeParagraph(phraseSelector, hintCandidateKeys, {
            piece: bestCausal.pieceName,
            from: bestCausal.from,
            oppSide,
            oppKingSq: oppKing?.sq || 'the back rank',
            targetDesc,
            threatDesc,
            planAim,
            mateN: String(ctx.forcedMateForMe || ''),
            evasionCount: String(evasionCount),
            trapWarning: trapWarning || 'hasty pawn grabs'
        }, `Focus on your ${bestCausal.pieceName} currently on ${bestCausal.from} to improve ${planAim}.`, seedBase);

        // Hard anti-spoiler guarantee: ensure destination square or SAN never leaked into HINT!
        const hintSpoilerRx = new RegExp(`\\b(?:${bestCausal.to}|${bestCausal.san.replace(/[+#]/g, '\\$&')})\\b`);
        if (hintSpoilerRx.test(text)) {
            text = `Focus on your ${bestCausal.pieceName} on ${bestCausal.from} to push forward with ${planAim}.`;
        }
        if (!trapWarning && text.includes('tempting alternatives like')) {
            text = text.replace(/\s*Watch out for tempting alternatives like[^.]*\./i, '');
        }
        // Tone safety on winning positions: never tell a crushing player to avoid "greedy grabs".
        if (ctx.forcedMateForMe !== null || (ctx.hasEngineEval && ((ctx.evalMate !== null && ctx.evalMate > 0) || (ctx.evalCp !== null && ctx.evalCp >= 300)))) {
            text = text.replace(/\s*Avoid greedy grabs while that threat is active\./i, '');
        }
        // Anti-phantom double-attack guard: only mention "double attacks" / "both threats at once" when directFork is true!
        if (!bestCausal.directFork) {
            text = text
                .replace(/\s*Scan for double attacks right now\./i, ' Look for a forcing move first.')
                .replace(/\s*Ask yourself how (?:White|Black) can defend both threats at once\./i, ' Calculate their best reply one move ahead.');
        }
        // Avoid "loose piece" when no enemy piece is actually hanging/targeted!
        if (!bestCausal.directWinningTargets.length && !(bestCausal.captured && bestCausal.seePawns >= 1)) {
            text = text.replace(/One of (?:White|Black)'s pieces is loose\./i, 'Look carefully at forcing moves first.');
        }
        // Mate-in-N wording fix (not mate-in-1!)
        if (ctx.forcedMateForMe && ctx.forcedMateForMe > 1) {
            text = text
                .replace(/immediately/gi, `in ${ctx.forcedMateForMe} moves`)
                .replace(/direct mating strike/gi, `forced mate in ${ctx.forcedMateForMe}`);
        }
        // Never say "No immediate tactics" when board is tactical!
        if (ctx.isTacticalBoard) {
            text = text.replace(/No immediate tactics here, play to upgrade your army\./i, 'Play sharply and verify forcing moves first.');
        }
        // Check-evasion accuracy: never suggest "blocking" a knight check or comparing options on a forced only move!
        if (bestCausal.isCheckEvasion && bestCausal.isForcedOnlyMove) {
            text = text.replace(/Compare capturing, blocking, and stepping aside\./i, 'You only have one legal way out of check here.');
        } else if (bestCausal.isCheckEvasion && bestCausal.checkingPiecesBefore?.[0]?.type === 'n') {
            text = text.replace(/Compare capturing, blocking, and stepping aside\./i, 'A knight check cannot be blocked, so capture it or step your king aside.');
        }
        if (crossBoardInfo?.hintNudge && !hintSpoilerRx.test(crossBoardInfo.hintNudge) && !text.includes(crossBoardInfo.hintNudge) && (text.match(/[.!?]/g) || []).length <= 2) {
            text = `${text} ${crossBoardInfo.hintNudge}`;
        }

        return finish({
            text,
            checkedPredicates: [
                ...preds,
                ...(trapHit?.hintTrapSan ? [`Temptation trap checked: ${trapHit.hintTrapSan}`] : []),
                ...(crossBoardInfo ? [`Vision blind spot flagged: ${crossBoardInfo.kind}`] : [])
            ],
            squares: [bestCausal.from],
            turnRecord: { focusMove: bestCausal, withheldDestination: bestCausal.to, zwischenzugInfo, crossBoardInfo }
        });
    }

    // =========================================================================
    // ACTION 2: DEEPER_CLUE (Stage-2 progressive narrowing before full reveal)
    // =========================================================================
    if (actionId === 'DEEPER_CLUE') {
        const target = parentTurnRecord?.focusMove?.ok ? parentTurnRecord.focusMove : bestCausal;
        if (!target?.ok) return finish({ text: 'No legal move available to hint here.', checkedPredicates: [] });
        const files = 'abcdefgh';
        const f1Idx = files.indexOf(target.from[0]);
        const f2Idx = files.indexOf(target.to[0]);
        const r1 = Number(target.from[1]);
        const r2 = Number(target.to[1]);
        const destFile = target.to[0];
        let directionPhrase = `onto the ${destFile}-file`;
        if (f1Idx === f2Idx) {
            const forward = me === 'w' ? r2 > r1 : r2 < r1;
            directionPhrase = `${forward ? 'forward' : 'back'} along the ${destFile}-file`;
        } else if (Math.abs(3.5 - f2Idx) < Math.abs(3.5 - f1Idx) && (destFile === 'd' || destFile === 'e' || destFile === 'c' || destFile === 'f')) {
            directionPhrase = `toward the center (${destFile}-file)`;
        } else if (f2Idx >= 5) {
            directionPhrase = `toward the kingside (${destFile}-file)`;
        } else if (f2Idx <= 2) {
            directionPhrase = `toward the queenside (${destFile}-file)`;
        }

        let goalPhrase = 'to improve your piece coordination';
        if (target.givesMate) goalPhrase = `to deliver checkmate against ${oppSide}'s king`;
        else if (target.isCheckEvasion) goalPhrase = 'to answer the check safely';
        else if (target.capturedName) goalPhrase = `to capture ${oppSide}'s ${target.capturedName}`;
        else if (target.directFork) goalPhrase = `to launch a double attack against ${oppSide}`;
        else if (target.createdPin) goalPhrase = `to pin an enemy piece along the line`;
        else if (target.directWinningTargets?.length > 0) goalPhrase = `to attack an exposed ${oppSide} ${target.directWinningTargets[0].pieceName}`;
        else if (target.evadesCapture) goalPhrase = `to step out of danger from ${oppSide}'s ${target.evadesCapture.attackerPiece}`;
        else if (target.addsDefender) goalPhrase = `to protect your attacked ${target.addsDefender.defendedPiece}`;
        else if (target.castlesKing) goalPhrase = 'to tuck your king to safety and connect your rooks';
        else if (target.rookFileAction?.kind === 'open_file') goalPhrase = `to claim the open ${destFile}-file`;
        else if (target.rookFileAction?.kind === 'half_open_file') goalPhrase = `to line up against ${oppSide}'s pawn on the ${destFile}-file`;
        else if (target.unblockedSliders?.length > 0) goalPhrase = `to open a line for your ${target.unblockedSliders[0].sliderPiece} on ${target.unblockedSliders[0].sliderSq}`;
        else if (target.bolstersFriendlyPawns?.length > 0) goalPhrase = 'to strengthen your pawn center';
        else if (target.quietMotif?.kind === 'KING_LUFT') goalPhrase = 'to open an escape square for your castled king';
        else if (target.quietMotif?.kind === 'OUTPOST_ANCHOR') goalPhrase = 'to claim a pawn-backed outpost';
        else if (target.quietMotif?.kind === 'BLOCKADE_PAWN') goalPhrase = `to blockade ${oppSide}'s pawn`;
        else if (target.quietMotif?.kind === 'CONNECTS_ROOKS') goalPhrase = 'to clear your back rank and connect rooks';
        else if (target.quietMotif?.kind === 'FIANCHETTO_BISHOP') goalPhrase = 'to control the long diagonal';
        else if (target.challengedTargets?.length > 0) goalPhrase = `to challenge ${oppSide}'s ${target.challengedTargets[0].pieceName}`;
        else if ((target.piece === 'n' || target.piece === 'b') && Number(target.from[1]) === (me === 'w' ? 1 : 8)) goalPhrase = 'to develop off the back rank';
        else if (target.newlyControlledEmptySquares?.length > 0) goalPhrase = 'to contest key central squares';

        const clueKeys = target.givesMate ? ['DEEPER_CLUE:MATE']
            : (target.isCheckEvasion ? ['DEEPER_CLUE:CHECK_EVASION']
                : ((target.capturedName || target.directFork || target.createdPin || target.directWinningTargets?.length > 0) ? ['DEEPER_CLUE:TACTICAL']
                    : ((target.evadesCapture || target.addsDefender) ? ['DEEPER_CLUE:DEFENSIVE'] : ['DEEPER_CLUE:POSITIONAL'])));
        const clueDirKey = f1Idx === f2Idx
            ? 'FILE_LINE'
            : (Math.abs(3.5 - f2Idx) < Math.abs(3.5 - f1Idx) && 'cdef'.includes(destFile)
                ? 'CENTER'
                : (f2Idx >= 5 ? 'KINGSIDE' : (f2Idx <= 2 ? 'QUEENSIDE' : 'CENTER')));
        const clueGoalKey = (target.givesMate || target.capturedName || target.directFork || target.createdPin || target.directWinningTargets?.length > 0)
            ? 'TACTICAL'
            : ((target.isCheckEvasion || target.evadesCapture || target.addsDefender)
                ? 'DEFENSIVE'
                : ((target.rookFileAction || target.unblockedSliders?.length > 0) ? 'OPEN_LINE' : 'POSITIONAL'));
        const clueCandidateKeys = [`DEEPER_CLUE:${(target.pieceName || '').toUpperCase()}:${clueDirKey}:${clueGoalKey}`, ...clueKeys];
        let clueText = realizeArchetypeParagraph(phraseSelector, clueCandidateKeys, {
            piece: target.pieceName,
            from: target.from,
            directionPhrase,
            goalPhrase
        }, `Move your ${target.pieceName} from ${target.from} ${directionPhrase} ${goalPhrase}.`, seedBase);
        // Hard anti-spoiler guard: ensure exact destination square or SAN never appears
        const spoilerRx = new RegExp(`\\b(?:${target.to}|${target.san.replace(/[+#]/g, '\\$&')})\\b`);
        if (spoilerRx.test(clueText)) {
            clueText = `Narrow it down to your ${target.pieceName} on ${target.from}, heading ${directionPhrase} to improve your setup.`;
        }
        return finish({
            text: clueText,
            checkedPredicates: [`Candidate piece is ${mySide} ${target.pieceName} on ${target.from}`, `Target file is the ${destFile}-file`],
            squares: [target.from],
            turnRecord: { focusMove: target, withheldDestination: target.to, rootTopic: 'HINT' }
        });
    }

    // =========================================================================
    // ACTION 3: BEST_MOVE & SHOW_MOVE
    // =========================================================================
    if (actionId === 'BEST_MOVE' || actionId === 'SHOW_MOVE') {
        const target = (actionId === 'SHOW_MOVE' && parentTurnRecord?.focusMove?.ok && parentTurnRecord.analysisFen === analysisFen)
            ? parentTurnRecord.focusMove
            : bestCausal;
        if (!target?.ok) return finish({ text: 'No legal move is available on this board.', checkedPredicates: [] });

        const isEngineSacrifice = Boolean(target.uci === bestCausal?.uci && ctx.bestIsSacrifice);
        const mateForTarget = target.givesMate ? 1 : (target.uci === bestCausal?.uci ? ctx.forcedMateForMe : null);
        const seq = bestLine?.pvTokens?.length >= 2 && bestLine.uci === target.uci
            ? ctx.bestPvSeq
            : null;
        const nat = describeMoveCausalityNatural(target, {
            perspectiveSide: me,
            isEngineSacrifice,
            forcedMateIn: mateForTarget,
            pvSteps: seq?.steps || null
        });
        const effectiveCore = nat.coreSentence;
        const effectiveVp = nat.verbPhrase;
        const replyStep = seq?.steps?.[1] || null;
        const thirdStep = seq?.steps?.[2] || null;
        const isImmediateRecapture = Boolean(target.captured && replyStep?.ok && replyStep.captured && replyStep.to === target.to);
        let followupClause = '';
        if (replyStep?.ok && !isEngineSacrifice && !mateForTarget) {
            if (isImmediateRecapture) {
                if (target.parriesMate && target.parriedThreat) {
                    followupClause = thirdStep?.ok
                        ? `If ${oppSide} recaptures with ${replyStep.san}, the ${target.parriedThreat.san} mate threat is gone and you can continue with ${thirdStep.san}.`
                        : `If ${oppSide} recaptures with ${replyStep.san}, the dangerous attacking ${target.capturedName} is off the board.`;
                } else if (thirdStep?.ok) {
                    const t3Vp = describeMoveCausalityNatural(thirdStep, { perspectiveSide: me, suppressHang: true }).verbPhrase;
                    followupClause = `After ${oppSide} recaptures with ${replyStep.san}, ${thirdStep.san} ${t3Vp}.`;
                } else if (target.seePawns >= 1) {
                    followupClause = `Even if ${oppSide} recaptures with ${replyStep.san}, you come out ahead by ${target.seePawns} ${target.seePawns === 1 ? 'point' : 'points'}.`;
                } else {
                    followupClause = `After ${oppSide} recaptures with ${replyStep.san}, the trade removes ${oppSide}'s active ${target.capturedName} from ${target.to}.`;
                }
            } else {
                const rNat = describeMoveCausalityNatural(replyStep, { perspectiveSide: me, suppressHang: true });
                followupClause = `If ${oppSide} replies with ${replyStep.san}, it ${rNat.verbPhrase}.`;
            }
        }

        let trapContrastClause = '';
        let contrastTrapMove = null;
        const bmTrapHit = detectHumanTemptationTrap(analysisFen, { playerColor: me, bestMove: target, topLines: lines, atlas, describeMove: describeMoveCausalityNatural, elo: activeElo });
        if (bmTrapHit?.clause) {
            contrastTrapMove = bmTrapHit.trapMove || null;
            trapContrastClause = bmTrapHit.clause;
        } else {
            const bmBook = retrieveBookGuidance(analysisFen, me);
            if (bmBook?.exactMatch && bmBook.amateurTrapUci && bmBook.amateurTrapUci !== target.uci) {
                const bt = analyzeMoveCausality(analysisFen, bmBook.amateurTrapUci, { playerColor: me });
                if (bt.ok && bt.to !== target.to && bt.hangsMovedPiece?.netLossPawns >= 2) {
                    contrastTrapMove = bt;
                    trapContrastClause = `Avoid the tempting ${bt.san}, which drops material${bt.hangsMovedPiece.recaptureSan ? ` to ${bt.hangsMovedPiece.recaptureSan}` : ''}.`;
                }
            }
        }
        const bmZwischenzug = isMyTurnNow && !ctx.inCheckNow
            ? detectZwischenzug(analysisFen, beforeFen, { playerColor: me, bestMove: target, topLines: lines, gameHistory })
            : null;
        const bmCrossBoard = isMyTurnNow && !ctx.inCheckNow
            ? detectCrossBoardBlindspot(target, lastOppMoveInfo, { tacticalCliffCp: ctx.tacticalCliffCp, playerColor: me })
            : null;
        const bmBp = (!ctx.inCheckNow && !mateForTarget) ? getBpWitness() : null;
        const bmPindef = bmBp?.pindefs?.find(p => p.moveUci === target.uci) || null;
        const bmWitness = bmPindef
            ? { code: 'PINDEF', ...bmPindef }
            : (bmBp?.overloadedOpp || (bmBp?.trapSelf?.safeSquares?.length === 0 ? bmBp.trapSelf : null) || null);

        let openingPlanClause = '';
        if (atlas?.plan && atlas.ply >= 6 && ctx.moveNum <= 10) {
            const sidePlan = me === 'w' ? atlas.plan.whitePlan : atlas.plan.blackPlan;
            if (isOpeningPlanCompatibleWithFen(board, me, sidePlan)) {
                openingPlanClause = `Opening guide (${atlas.plan.name}): ${sidePlan}`;
            }
        }

        const isEndgameBm = ctx.isEndgame;
        let bmKeys = ['BEST_MOVE:MIDDLEGAME:POSITIONAL'];
        if (target.givesMate) bmKeys = ['BEST_MOVE:MATE_1'];
        else if (mateForTarget && mateForTarget > 1) bmKeys = ['BEST_MOVE:MATE_N'];
        else if (isEngineSacrifice) bmKeys = ['BEST_MOVE:SACRIFICE'];
        else if (target.isForcedOnlyMove) bmKeys = ['BEST_MOVE:CHECK_EVASION:FORCED_ONLY'];
        else if (target.isCheckEvasion) {
            bmKeys = target.evasionKind === 'capture_checker' ? ['BEST_MOVE:CHECK_EVASION:CAPTURE']
                : (target.evasionKind === 'interpose_check' ? ['BEST_MOVE:CHECK_EVASION:INTERPOSE'] : ['BEST_MOVE:CHECK_EVASION:KING_STEP']);
        } else if (!ctx.hasEngineEval) {
            bmKeys = !target.isQuietPositional ? ['BEST_MOVE:DEGRADED:TACTICAL'] : ['BEST_MOVE:DEGRADED:POSITIONAL'];
        } else if (isEndgameBm) {
            bmKeys = target.promotion ? ['BEST_MOVE:ENDGAME:PROMOTION']
                : (target.piece === 'k' ? ['BEST_MOVE:ENDGAME:KING_ACTIVITY', 'BEST_MOVE:ENDGAME:GENERAL'] : ['BEST_MOVE:ENDGAME:GENERAL']);
        } else if (ctx.evalCp !== null && ctx.evalCp <= -180) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:LOSING_RESISTANCE', 'BEST_MOVE:MIDDLEGAME:DEFENSIVE_SAVE'];
        } else if (ctx.evalCp !== null && ctx.evalCp >= 280) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:WINNING_CONVERSION', 'BEST_MOVE:MIDDLEGAME:POSITIONAL'];
        } else if (target.castlesKing || (ctx.moveNum <= 10 && (target.piece === 'n' || target.piece === 'b') && Number(target.from[1]) === (me === 'w' ? 1 : 8))) {
            bmKeys = ['BEST_MOVE:OPENING:DEVELOP_CASTLE', 'BEST_MOVE:MIDDLEGAME:POSITIONAL'];
        } else if (ctx.moveNum <= 10 && target.piece === 'p' && 'cdef'.includes(target.to[0])) {
            bmKeys = ['BEST_MOVE:OPENING:CENTER_FIGHT', 'BEST_MOVE:MIDDLEGAME:POSITIONAL'];
        } else if (target.parriesMate) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:DEFENSIVE_SAVE'];
        } else if (target.directFork || target.createdPin || (target.captured && target.seePawns >= 1) || target.directWinningTargets?.length > 0) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:TACTICAL_WIN'];
        } else if (target.evadesCapture || target.interposesRay || target.addsDefender || target.parriesMate) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:DEFENSIVE_SAVE'];
        } else if (target.rookFileAction) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:ROOK_FILE'];
        } else if (target.piece === 'p' && target.challengedTargets?.length > 0) {
            bmKeys = ['BEST_MOVE:MIDDLEGAME:PAWN_BREAK'];
        }

        const bm2dCandidates = [];
        if (ctx.hasEngineEval && !target.givesMate && !mateForTarget && !isEngineSacrifice && !target.isCheckEvasion) {
            const bmPhaseKey = (ctx.moveNum <= 10 && !isEndgameBm)
                ? 'OPENING'
                : (isEndgameBm
                    ? (ctx.evalCp !== null && ctx.evalCp >= 180 ? 'END_WINNING' : (ctx.evalCp !== null && ctx.evalCp <= -150 ? 'END_DEFENDING' : 'END_EVEN'))
                    : (ctx.evalCp !== null && ctx.evalCp >= 220 ? 'MID_WINNING' : (ctx.evalCp !== null && ctx.evalCp <= -150 ? 'MID_DEFENDING' : 'MID_EVEN')));
            let bmMotifKey = target.quietMotif?.kind || null;
            if (!bmMotifKey) {
                if (target.parriesMate) bmMotifKey = 'DEFENSIVE_PARRY';
                else if (target.directFork) bmMotifKey = 'FORK';
                else if (target.createdPin) bmMotifKey = 'PIN';
                else if (target.captured && target.seePawns >= 1) bmMotifKey = 'WINNING_CAPTURE';
                else if (target.evadesCapture || target.interposesRay || target.addsDefender) bmMotifKey = 'DEFENSIVE_PARRY';
            }
            if (bmMotifKey) {
                bm2dCandidates.push(`BEST_MOVE:${bmPhaseKey}:${bmMotifKey}`);
                if (target.quietMotif?.kind) {
                    bm2dCandidates.push(`BEST_MOVE:${(target.pieceName || '').toUpperCase()}:${target.quietMotif.kind}`);
                }
            }
        }
        let text = realizeArchetypeParagraph(phraseSelector, [...bm2dCandidates, ...bmKeys], {
            san: target.san,
            piece: target.pieceName,
            from: target.from,
            to: target.to,
            oppSide,
            oppKingSq: oppKing?.sq || '',
            mateN: String(mateForTarget || ''),
            causalCore: effectiveCore,
            causalVerbPhrase: effectiveVp,
            causalParticipial: nat.participial,
            followupClause,
            trapContrastClause,
            openingPlanClause
        }, `Play ${target.san}. ${effectiveCore}`, seedBase);

        // Tone calibration: never claim "seizes the initiative" or "keeping things solid" when clearly losing or escaping check!
        if ((ctx.evalCp !== null && ctx.evalCp <= -150) || ctx.forcedMateAgainstMe || target.isCheckEvasion) {
            text = text
                .replace(/\bseizes the initiative\b/gi, 'is your toughest move here')
                .replace(/,\s*keeping things solid and active\./gi, '.');
        }
        // Mate-threat urgency: never downplay saving checkmate as "Answer the pressure cleanly"
        if (target.parriesMate && target.parriedThreat && !text.includes(target.parriedThreat.san)) {
            const coreWithoutRepeat = effectiveCore.includes(target.parriedThreat.san) ? '' : ` ${effectiveCore}`;
            text = `Urgent: stop ${oppSide}'s ${target.parriedThreat.san} checkmate threat with ${target.san}.${coreWithoutRepeat}`;
        }
        // Fix duplicate consecutive SAN lead grammatically ("Try h3. h3 gains..." -> "Try h3, which gains...")
        text = text.replace(/\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\.\s+\1\s+/g, '$1, which ');
        if (bmZwischenzug?.clause && !text.includes('in-between move')) {
            text = `${bmZwischenzug.clause} ${text}`;
        }
        if (actionId === 'BEST_MOVE' && !isMyTurnNow && oppPendingBest?.san) {
            text = `It is ${oppSide}'s turn first (watch for ${oppPendingBest.san}). Once your turn arrives: ${text}`;
        }

        return finish({
            userLabel: actionId === 'SHOW_MOVE' ? 'Show move' : 'Best move',
            text,
            checkedPredicates: [
                ...nat.predicates,
                ...(bmZwischenzug ? [`Zwischenzug beats automatic recapture on ${bmZwischenzug.capSq}`] : []),
                ...(bmTrapHit ? [`Temptation trap contrasted (${bmTrapHit.source}): ${bmTrapHit.hintTrapSan}`] : []),
                ...(bmWitness?.seed ? [`BinProp witness (${bmWitness.code}): ${bmWitness.seed}`] : [])
            ],
            arrows: [[target.from, target.to]],
            squares: [target.to],
            turnRecord: {
                focusMove: target,
                replyStep,
                contrastTrapMove,
                zwischenzugInfo: bmZwischenzug,
                crossBoardInfo: bmCrossBoard,
                tacticalWitness: bmWitness,
                pvTokens: bestLine?.pvTokens || [target.uci]
            }
        });
    }

    // =========================================================================
    // ACTION 4: SECOND_OPTION (Contrasts MultiPV #2 vs #1)
    // =========================================================================
    if (actionId === 'SECOND_OPTION') {
        if (!bestCausal?.ok) return finish({ text: 'No legal moves exist here.', checkedPredicates: [] });
        if (!secondLine) {
            const legalCountHere = safeChess(analysisFen)?.moves()?.length ?? 0;
            if (legalCountHere === 1) {
                return finish({
                    text: `${bestCausal.san} is your only legal move in this position, so there is no second option to compare.`,
                    checkedPredicates: [`1 legal move (${bestCausal.san}) verified on board`],
                    arrows: [[bestCausal.from, bestCausal.to]]
                });
            }
            const prefix = (!isMyTurnNow && oppPendingBest?.san)
                ? `It is ${oppSide}'s turn first (watch for ${oppPendingBest.san}). Once your turn arrives: `
                : '';
            return finish({
                text: `${prefix}Only one main line (${bestCausal.san}) is analyzed here right now, so there is no second option to compare yet.`,
                checkedPredicates: [`single engine candidate (${bestCausal.san}) across ${legalCountHere} legal moves`],
                arrows: [[bestCausal.from, bestCausal.to]]
            });
        }
        const secondCausal = enrichQuietMove(analyzeMoveCausality(analysisFen, secondLine.uci, { playerColor: me }), analysisFen, secondLine.pvTokens || []);
        if (!secondCausal.ok) return finish({ text: `Stick with ${bestCausal.san} here.`, checkedPredicates: [] });

        const nat2 = describeMoveCausalityNatural(secondCausal, { perspectiveSide: me });
        const nat1 = describeMoveCausalityNatural(bestCausal, { perspectiveSide: me });
        let gapNote = 'is a playable second choice';
        if (Number.isFinite(bestLine.cp) && Number.isFinite(secondLine.cp)) {
            const cpGap = Math.max(0, bestLine.cp - secondLine.cp);
            if (cpGap <= 25) gapNote = `is nearly as strong as ${bestCausal.san}`;
            else if (cpGap <= 85) gapNote = 'is a workable alternative that gives up a slight edge';
            else gapNote = `trails ${bestCausal.san} by about ${(cpGap / 100).toFixed(1)} pawns`;
        }
        let compareClause = `By comparison, ${bestCausal.san} ${nat1.verbPhrase}.`;
        if (!bestCausal.isCheckEvasion && !secondCausal.isCheckEvasion && !secondCausal.hangsMovedPiece && !bestCausal.hangsMovedPiece) {
            const secDiag = diagnoseCandidateMove(analysisFen, secondCausal, null, { playerColor: me });
            const secDrawback = secDiag?.blockedOwnPieces?.[0]
                ? `steps in front of your ${secDiag.blockedOwnPieces[0].pieceName} on ${secDiag.blockedOwnPieces[0].sq}`
                : (secDiag?.mobilityDrop >= 2 ? `cuts your ${secondCausal.pieceName}'s reach from ${secDiag.mobilityBefore} to ${secDiag.mobilityAfter} squares` : '');
            const secNarr = buildPositionalNarrativeContext({
                fen: analysisFen,
                candCausal: secondCausal,
                focusCausal: bestCausal,
                refutCausal: null,
                replyFollowup: null,
                diag: secDiag,
                drawbackWhy: secDrawback,
                situationCtx,
                ctx,
                rawCpLoss: (Number.isFinite(bestLine.cp) && Number.isFinite(secondLine.cp)) ? Math.max(0, bestLine.cp - secondLine.cp) : 0,
                verdict: 'WHAT_IF:CLOSE_ALT',
                me,
                oppSide
            });
            const secCmp = realizeArchetypeParagraph(
                phraseSelector,
                [`WHY_POS_COMPARE:${secNarr.contrastAxis}`],
                secNarr.slots,
                '',
                `${seedBase}:sec2`
            );
            if (secCmp) compareClause = secCmp;
        }
        if (nat1.verbPhrase === nat2.verbPhrase || (bestCausal.isCheckEvasion && secondCausal.isCheckEvasion)) {
            const b1Def = bestCausal.addsDefender ? `keeps your ${bestCausal.addsDefender.defendedPiece} on ${bestCausal.addsDefender.defendedSq} defended` : '';
            const b2Hang = secondCausal.hangsMovedPiece ? `leaves ${secondCausal.to} open to ${secondCausal.hangsMovedPiece.recaptureSan}` : '';
            const b1Castle = bestCausal.piece !== 'k' && secondCausal.piece === 'k' ? 'preserves your castling rights' : '';
            const diffDetail = b1Def || b1Castle || (b2Hang ? `whereas ${secondCausal.san} ${b2Hang}` : '');
            if (diffDetail) {
                compareClause = diffDetail.startsWith('whereas')
                    ? `The key difference: ${bestCausal.san} avoids that downside, ${diffDetail}.`
                    : `${bestCausal.san} edges it out because it ${diffDetail}.`;
            } else {
                const th2 = evaluateImmediateThreats(secondCausal.fenAfter, me)?.threats?.[0];
                if (th2) {
                    compareClause = `${secondCausal.san} allows ${oppSide}'s ${th2.san}, while ${bestCausal.san} keeps tighter control.`;
                } else {
                    compareClause = `${bestCausal.san} keeps your king and pieces slightly better coordinated.`;
                }
            }
        }
        const optTemplates = [
            `Your second option is ${secondCausal.san}, which ${gapNote}. ${nat2.coreSentence} ${compareClause}`,
            `${secondCausal.san} ${gapNote}: it ${nat2.verbPhrase}. ${compareClause}`,
            `Another candidate is ${secondCausal.san} (${flattenNestedParens(nat2.verbPhrase)}), which ${gapNote}. ${compareClause}`
        ];
        const text = phraseSelector.pick('SECOND_OPT:MAIN', optTemplates, { seedKey: seedBase });
        const finalText = (!isMyTurnNow && oppPendingBest?.san)
            ? `It is ${oppSide}'s turn first (watch for ${oppPendingBest.san}). Once your turn arrives: ${text}`
            : text;
        const cpGapVal = (Number.isFinite(bestLine.cp) && Number.isFinite(secondLine.cp))
            ? Math.max(0, bestLine.cp - secondLine.cp)
            : null;
        return finish({
            text: finalText,
            arrows: [[secondCausal.from, secondCausal.to], [bestCausal.from, bestCausal.to]],
            turnRecord: {
                focusMove: secondCausal,
                secondOptionInfo: { best: bestCausal, second: secondCausal, cpGap: cpGapVal },
                rootTopic: 'SECOND_OPTION'
            }
        });
    }

    // =========================================================================
    // ACTION 5: SHOW_LINE (Interactive 2-4 ply board sequence walkthrough)
    // =========================================================================
    if (actionId === 'SHOW_LINE') {
        const pvTokens = (parentTurnRecord?.pvTokens?.length ? parentTurnRecord.pvTokens : bestLine?.pvTokens) || (bestCausal ? [bestCausal.uci] : []);
        const seq = analyzeSequenceCausality(analysisFen, pvTokens.slice(0, 4), { playerColor: me });
        if (!seq.ok || !seq.steps.length) {
            return finish({ text: 'No multi-move continuation is available to play out here.', checkedPredicates: [] });
        }
        const stepSentences = seq.steps.map((st, idx) => {
            enrichQuietMove(st, st.fenBefore || analysisFen, []);
            const prevSt = idx > 0 ? seq.steps[idx - 1] : null;
            const isRecap = Boolean(prevSt?.captured && st.captured && st.to === prevSt.to);
            if (isRecap) {
                return idx === 1
                    ? (seq.steps.length === 2
                        ? `If ${st.moverSide} recaptures with ${st.san}, the trade on ${st.to} concludes.`
                        : `If ${st.moverSide} recaptures with ${st.san} to complete the trade on ${st.to},`)
                    : `Then ${st.san} recaptures on ${st.to} to finish the exchange.`;
            }
            const nat = describeMoveCausalityNatural(st, { perspectiveSide: me, suppressHang: idx >= 1 });
            if (idx === 0) return `First, ${st.san} ${nat.verbPhrase}.`;
            if (idx === 1) return `If ${st.moverSide} answers with ${st.san}, it ${nat.verbPhrase}.`;
            return `Then ${st.san} ${nat.verbPhrase}.`;
        });
        const joinedLine = stepSentences.join(' ').replace(/,\s+Then\s+/g, ', then ');
        const preds = seq.steps.map(st => `Verified ply: ${st.moverSide} ${st.san} (${st.from}->${st.to})`);
        return finish({
            text: joinedLine,
            checkedPredicates: preds,
            arrows: [[seq.steps[0].from, seq.steps[0].to]],
            variationUcis: seq.steps.map(s => s.uci),
            turnRecord: {
                focusMove: seq.steps[0],
                pvTokens: seq.steps.map(s => s.uci),
                showLineInfo: { steps: seq.steps },
                rootTopic: 'SHOW_LINE'
            }
        });
    }

    // =========================================================================
    // ACTION 6: WHY (Topic-Bound 5-Tier + Tier 6+ Progressive Pedagogical Ladder)
    // =========================================================================
    if (actionId === 'WHY') {
        const isEmptyWhy = (!parentTurnRecord || parentTurnRecord.rootTopic === 'EMPTY_WHY')
            && (!Array.isArray(gameHistory) || gameHistory.length === 0);
        if (isEmptyWhy) {
            const eggStreak = parentTurnRecord?.rootTopic === 'EMPTY_WHY' ? (parentTurnRecord.whyStreak || 0) : 0;
            const text = buildEmptyWhyEasterEgg({ streak: eggStreak });
            return {
                actionId: 'WHY',
                text,
                checkedPredicates: [],
                visual: { arrows: [], squares: [] },
                analysisFen: fen,
                turnRecord: {
                    rootTopic: 'EMPTY_WHY',
                    actionId: 'WHY',
                    fen,
                    analysisFen,
                    whyStreak: eggStreak + 1
                }
            };
        }
        const samePos = Boolean(parentTurnRecord && parentTurnRecord.analysisFen === analysisFen);
        const rootTopic = samePos
            ? (parentTurnRecord.rootTopic || parentTurnRecord.actionId || 'BEST_MOVE')
            : 'BEST_MOVE';
        const whyStreak = samePos ? ((parentTurnRecord.whyStreak || 0) + 1) : 1;
        const explainedSet = new Set(samePos && Array.isArray(parentTurnRecord.explainedTiers) ? parentTurnRecord.explainedTiers : []);
        const withheldDest = samePos ? (parentTurnRecord.withheldDestination || '') : '';
        const focus = (samePos && parentTurnRecord.focusMove?.ok)
            ? parentTurnRecord.focusMove
            : bestCausal;

        if (!focus?.ok) {
            return finish({ text: 'The board is terminal with no moves left to explain.', checkedPredicates: [] });
        }

        const scrubSpoiler = (rawStr) => {
            if (!withheldDest || !focus?.to) return rawStr;
            const dest = focus.to;
            const sanEsc = focus.san.replace(/[+#=]/g, '\\$&');
            let out = String(rawStr || '')
                .replace(new RegExp(`\\b(?:to|onto|toward)\\s+${dest}\\b`, 'gi'), 'into position')
                .replace(new RegExp(`\\b(?:on|at|from)\\s+${dest}\\b`, 'gi'), 'there');
            if (focus.san.replace(/[+#]/g, '') !== dest) {
                out = out.replace(new RegExp(`(?<![A-Za-z0-9])${sanEsc}[+#]?(?=$|[^A-Za-z0-9])`, 'g'), `moving your ${focus.pieceName} from ${focus.from}`);
            }
            return out.replace(new RegExp(`\\b${dest}\\b`, 'g'), 'that square');
        };

        const carriedTurn = {
            ...(samePos ? parentTurnRecord : {}),
            focusMove: focus,
            rootTopic,
            whyStreak,
            withheldDestination: withheldDest
        };

        const tierOrder = [
            'DIRECT_CAUSAL',
            'COUNTERFACTUAL_PROOF',
            'BOARD_GEOMETRY',
            'MASTER_PRINCIPLE',
            'CORE_MECHANICS_MATH',
            'FIRST_PRINCIPLES_CCT'
        ];
        let activeTier = tierOrder.find(t => !explainedSet.has(t));
        if (!activeTier) {
            return finish({
                text: `That covers every layer for this position. Pick another prompt below or make a move to look at a new angle.`,
                checkedPredicates: ['All 6 explanation tiers completed'],
                squares: myKing?.sq ? [myKing.sq] : [],
                turnRecord: {
                    ...carriedTurn,
                    rootTopic,
                    whyStreak,
                    withheldDestination: withheldDest,
                    explainedTiers: [...explainedSet],
                    whyExhausted: true
                }
            });
        }

        const nextExplained = [...explainedSet, activeTier];
        const finalizeWhy = (opts) => finish({
            ...opts,
            text: scrubSpoiler(opts.text),
            turnRecord: {
                ...carriedTurn,
                ...(opts.turnRecord || {}),
                rootTopic,
                whyStreak,
                withheldDestination: withheldDest,
                explainedTiers: nextExplained
            }
        });

        const threatInfo = (samePos && parentTurnRecord.threatMove)
            || focus.parriedThreat
            || (evaluateImmediateThreats(analysisFen, me).threats || [])[0]
            || null;
        const candInfo = (samePos && parentTurnRecord.contrastTrapMove?.ok)
            ? parentTurnRecord.contrastTrapMove
            : null;
        const isFocusBest = focus.uci === bestCausal?.uci;
        const focusMateN = focus.givesMate ? 1 : (isFocusBest ? ctx.forcedMateForMe : null);
        const focusNat = describeMoveCausalityNatural(focus, {
            perspectiveSide: me,
            isEngineSacrifice: isFocusBest && ctx.bestIsSacrifice,
            forcedMateIn: focusMateN,
            pvSteps: isFocusBest ? ctx.bestPvSeq?.steps : null
        });
        const geom = analyzeBoardGeometryAndCoreMechanics(analysisFen, {
            playerColor: me,
            focusMove: focus,
            threatMove: threatInfo,
            candidateMove: candInfo,
            worstPiece: samePos ? parentTurnRecord.worstPieceInfo : null
        });
        const baseArrows = withheldDest
            ? []
            : [[focus.from, focus.to]];
        const baseSquares = withheldDest ? [focus.from] : [focus.to];

        const fmtList = arr => {
            const clean = (arr || []).filter(Boolean);
            if (clean.length <= 1) return clean[0] || '';
            if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
            return `${clean.slice(0, -1).join(', ')}, and ${clean.at(-1)}`;
        };

        const explainDrawbackWhy = (d, mv, g) => {
            if (!d) return '';
            const bits = [];
            if (d.ignoresThreat) {
                const td = (d.ignoresThreat.kind === 'MATE_IN_ONE' || d.ignoresThreat.kind === 'BACK_RANK_MATE_NET' || d.ignoresThreat.kind === 'FORCED_MATE_NET')
                    ? `${d.ignoresThreat.san} checkmate threat`
                    : `${d.ignoresThreat.san} threat`;
                bits.push(`leaving ${oppSide}'s ${td} unanswered lets them land it on the very next turn`);
            } else if (d.abandonedDefense) {
                bits.push(`stepping off ${mv.from} removes a defender from your ${d.abandonedDefense.pieceName} on ${d.abandonedDefense.sq}`);
            }
            if (d.blockedOwnPieces?.length) {
                const b0 = d.blockedOwnPieces[0];
                if (b0.type === 'r' && g?.rookConnectivity?.totalMyRooks >= 2) {
                    const otherRook = g.rookConnectivity.rookSquares?.find(sq => sq !== b0.sq);
                    bits.push(otherRook
                        ? `parking your ${mv.pieceName} on ${mv.to} breaks the line between your rooks on ${b0.sq} and ${otherRook}, slowing both of them down`
                        : `parking your ${mv.pieceName} on ${mv.to} cuts off your rook on ${b0.sq} from swinging across the rank`);
                } else {
                    bits.push(`stepping onto ${mv.to} gets in the way of your ${b0.pieceName} on ${b0.sq}`);
                }
            }
            if (d.mobilityDrop >= 2) {
                bits.push(`your ${mv.pieceName}'s reach shrinks from ${d.mobilityBefore} squares down to ${d.mobilityAfter}`);
            }
            if (d.retreatsToBackRank && !bits.length) {
                const homeLbl = me === 'w' ? '1st rank' : '8th rank';
                bits.push(`pulling your ${mv.pieceName} back to the ${homeLbl} without being attacked gives ${oppSide} a free tempo to improve`);
            }
            if (d.knightToRim && !bits.some(b => b.includes('rim'))) {
                bits.push(`a knight on ${mv.to} hits fewer central squares than it does closer to the middle`);
            }
            if (d.weakensKingShelter && g?.myKingSq) {
                bits.push(`pushing that pawn opens lasting holes in front of your king on ${g.myKingSq}`);
            }
            return bits.slice(0, 2).join(', and ');
        };

        // -----------------------------------------------------------------
        // TOPIC-BOUND WHY HANDLER (Keeps non-move & special topics on-topic!)
        // -----------------------------------------------------------------
        // Pre-resolve situation-specific deep WHY paragraphs for MAIN_PLAN so topic-why.js stays pure
        let situationWhy = null;
        if (rootTopic === 'MAIN_PLAN' && situationCtx?.primary && situationCtx.primary.ruleScore >= 0.80) {
            const sitP = situationCtx.primary;
            const d1 = lookupSituationParagraph(sitP.id, 'WHY_DEEP_1', { eloBand, bindings: sitP.bindings, seedKey: `${seedBase}:mpw1` });
            const d2 = lookupSituationParagraph(sitP.id, 'WHY_DEEP_2', { eloBand, bindings: sitP.bindings, seedKey: `${seedBase}:mpw2` });
            const miscMin = eloBand === 'CLUB' ? 0.45 : (eloBand === 'ADVANCED' ? 0.62 : 0.55);
            const mw = (situationCtx.topMisconception?.prob >= miscMin)
                ? lookupSituationParagraph(sitP.id, 'MISCONCEPTION_WARN', { eloBand, bindings: sitP.bindings, seedKey: `${seedBase}:mpmw` })
                : null;
            if (d1?.text || d2?.text) {
                situationWhy = {
                    title: d1?.title || d2?.title || '',
                    deep1: d1?.text || '',
                    deep2: d2?.text || '',
                    miscWarn: (mw?.text && !String(d1?.text || '').includes(mw.text.slice(0, 24))) ? mw.text : ''
                };
            }
        }
        const topicWhyHit = resolveTopicWhyTier(activeTier, {
            rootTopic,
            samePos,
            parentTurnRecord,
            analysisFen,
            board,
            me,
            opp,
            mySide,
            oppSide,
            myKing,
            focus,
            geom,
            bestLine,
            secondLine,
            whyStreak,
            seedBase,
            situationWhy,
            describeMoveCausalityNatural,
            pickValidatedTheme,
            getThemeHumanLabel,
            retrieveBookGuidance
        });
        if (topicWhyHit) {
            return finalizeWhy(topicWhyHit);
        }

        // -----------------------------------------------------------------
        // TIER 1: DIRECT_CAUSAL (Strictly answers WHY Pena just said that!)
        // -----------------------------------------------------------------
        if (activeTier === 'DIRECT_CAUSAL') {
            if (rootTopic === 'THREATS') {
                if (geom.inCheckNow || focus.isCheckEvasion) {
                    const chk = focus.checkingPiecesBefore?.[0];
                    const chkDesc = chk ? `${oppSide}'s ${chk.name} on ${chk.sq}` : `${oppSide}'s checking piece`;
                    return finalizeWhy({
                        text: `Your king on ${myKing?.sq || geom.myKingSq} has to get out of check from ${chkDesc}, and ${focus.san} ${focusNat.verbPhrase}.`,
                        checkedPredicates: [`${mySide} king on ${myKing?.sq || geom.myKingSq} is currently in check`, ...focusNat.predicates],
                        arrows: chk?.sq ? [[chk.sq, myKing?.sq || geom.myKingSq], [focus.from, focus.to]] : baseArrows,
                        squares: [myKing?.sq, chk?.sq].filter(Boolean)
                    });
                }
                if (threatInfo && (threatInfo.kind === 'BACK_RANK_MATE_NET' || threatInfo.kind === 'FORCED_MATE_NET' || threatInfo.kind === 'MATE_IN_ONE')) {
                    const lineText = threatInfo.sampleMateLineSans?.length >= 2
                        ? ` If you ignore it, the forcing sequence is ${threatInfo.sampleMateLineSans.join(' ')}.`
                        : '';
                    const stopText = focus.parriesMate
                        ? ` ${focus.san} works because it ${focusNat.verbPhrase}.`
                        : ` ${focus.san} is your toughest try to fight back, since it ${focusNat.verbPhrase}.`;
                    return finalizeWhy({
                        text: `${oppSide}'s ${threatInfo.san} is dangerous because it traps your king with no safe escape.${lineText}${stopText}`,
                        checkedPredicates: [
                            `Verified ${oppSide} mate threat: ${threatInfo.san} (${threatInfo.sampleMateLineSans?.join(' ') || 'forced mate'})`,
                            ...focusNat.predicates
                        ],
                        arrows: [[threatInfo.from, threatInfo.to], [focus.from, focus.to]],
                        squares: [threatInfo.to, myKing?.sq].filter(Boolean),
                        variationUcis: focus.parriesMate ? [focus.uci] : []
                    });
                }
                if (threatInfo && threatInfo.kind === 'WINNING_CAPTURE') {
                    return finalizeWhy({
                        text: `${oppSide}'s ${threatInfo.san} is a real threat because your ${threatInfo.targetPiece} on ${threatInfo.targetSq} loses material (+${threatInfo.seeGain} for ${oppSide}) if left alone. Answering with ${focus.san} ${focusNat.verbPhrase}.`,
                        checkedPredicates: [`Verified capture threat ${threatInfo.san} (SEE +${threatInfo.seeGain})`, ...focusNat.predicates],
                        arrows: [[threatInfo.from, threatInfo.to], [focus.from, focus.to]],
                        squares: [threatInfo.targetSq]
                    });
                }
                if (threatInfo && threatInfo.kind === 'ROYAL_FORK_CHECK') {
                    return finalizeWhy({
                        text: `${oppSide}'s ${threatInfo.san} threatens check while hitting your ${threatInfo.targetPiece} on ${threatInfo.targetSq} at the same time. Because check must be answered first, you would lose the ${threatInfo.targetPiece} next move. Playing ${focus.san} ${focusNat.verbPhrase}.`,
                        checkedPredicates: [`Verified royal fork threat ${threatInfo.san}`, ...focusNat.predicates],
                        arrows: [[threatInfo.from, threatInfo.to], [focus.from, focus.to]],
                        squares: [threatInfo.to, threatInfo.targetSq].filter(Boolean)
                    });
                }
                const oppBoardCheck = !board.in_check() ? safeChess(flipTurnFen(analysisFen, opp) || '') : null;
                const oppMoves = oppBoardCheck ? oppBoardCheck.moves({ verbose: true }) : [];
                const oppCapCnt = oppMoves.filter(m => Boolean(m.captured)).length;
                const oppChkCnt = oppMoves.filter(m => !m.captured && (m.san.includes('+') || m.san.includes('#'))).length;
                const oppForcingCnt = oppCapCnt + oppChkCnt;
                const noThreatClause = oppForcingCnt === 0
                    ? `${oppSide} has no forcing captures or checks that win material`
                    : (oppCapCnt === 1 && oppChkCnt === 0
                        ? `${oppSide}'s only immediate capture does not win material cleanly`
                        : (oppCapCnt === 0 && oppChkCnt === 1
                            ? `${oppSide}'s only immediate check does not win material cleanly`
                            : (oppChkCnt === 0
                                ? `none of ${oppSide}'s ${oppCapCnt} immediate captures win material cleanly on the next turn`
                                : (oppCapCnt === 0
                                    ? `none of ${oppSide}'s ${oppChkCnt} immediate checks win material cleanly on the next turn`
                                    : `none of ${oppSide}'s ${oppForcingCnt} captures or checks win material cleanly on the next turn`))));
                return finalizeWhy({
                    text: `There is no urgent threat right now because ${noThreatClause}. Every attacked square you have is either defended or trades evenly, so you have time to improve with ${focus.san}.`,
                    checkedPredicates: [`0 forcing winning threats found for ${oppSide}`],
                    arrows: baseArrows
                });
            }

            if (rootTopic === 'HINT' || rootTopic === 'DEEPER_CLUE') {
                let whyPiece;
                if (focus.parriesMate && focus.parriedThreat) {
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} matters first because ${oppSide} is threatening ${focus.parriedThreat.san}, a forcing checkmate against your king. Before chasing other pieces, that piece can stop the threat.`;
                } else if (focus.isCheckEvasion) {
                    whyPiece = `Your king is in check right now, so getting out of check takes priority on this turn. Your ${focus.pieceName} on ${focus.from} offers a legal way to clear the danger safely.`;
                } else if (focus.givesMate) {
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} delivers a forcing checkmate right now, so look closely at where it can jump to end the game.`;
                } else if (focus.evadesCapture) {
                    const atkSq = focus.evadesCapture.attackerSq;
                    const safeAtkDesc = (atkSq && atkSq !== withheldDest)
                        ? `${oppSide}'s ${focus.evadesCapture.attackerPiece} on ${atkSq}`
                        : `an enemy ${focus.evadesCapture.attackerPiece}`;
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} is currently pressured by ${safeAtkDesc}. Moving it keeps your material safe or improves its square.`;
                } else if (ctx.bestIsSacrifice || (focus.hangsMovedPiece && focus.piece !== 'k')) {
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} starts a calculated tactical sacrifice with a forcing follow-up. Look one move past the first capture before rejecting it.`;
                } else if (focus.directFork || focus.directWinningTargets?.some(t => t.pieceName !== 'pawn' || t.undefended) || focus.createdPin) {
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} creates a real tactical threat against ${oppSide} right now. Focus on forcing moves with that piece first.`;
                } else if (focus.captured && focus.seePawns >= 1) {
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} can make a favorable capture right now. Scan what it attacks before looking at quieter moves.`;
                } else if (focus.piece === 'p' && 'abc'.includes(focus.from[0])) {
                    whyPiece = `Your pawn on ${focus.from} pushes forward on the queenside to challenge ${oppSide}'s structure or gain room.`;
                } else if (focus.piece === 'p' && 'fgh'.includes(focus.from[0])) {
                    whyPiece = `Your pawn on ${focus.from} shapes the kingside structure and opens space for your pieces or king.`;
                } else {
                    const topTheme = pickValidatedTheme(analysisFen);
                    whyPiece = `Your ${focus.pieceName} on ${focus.from} is the best piece to improve because right now the position favors ${getThemeHumanLabel(topTheme, me)}.`;
                }
                return finalizeWhy({
                    text: whyPiece,
                    checkedPredicates: [`Focused piece: ${mySide} ${focus.pieceName} on ${focus.from} (destination kept hidden)`],
                    squares: [focus.from]
                });
            }

            if (rootTopic === 'WORST_PIECE' && samePos && parentTurnRecord.worstPieceInfo) {
                const wp = parentTurnRecord.worstPieceInfo;
                const isExplicitDiag = ['bad_bishop', 'rook_locked_file', 'rook_blocked_own_pawn', 'blocked_by_own_piece', 'knight_rim'].includes(wp.diagnosisKind);
                const wpLead = phraseSelector.pick('WORST_PIECE:WHY_LEAD', [
                    `Your ${wp.pieceName} on ${wp.sq} needs the biggest upgrade`,
                    `Your ${wp.pieceName} on ${wp.sq} is pulling the least weight right now`,
                    `Your ${wp.pieceName} on ${wp.sq} is the quietest piece in your camp`
                ], { seedKey: seedBase });
                const wpClosersByPiece = {
                    rook: [
                        'Rooks wake up fast once they claim an open or half-open file.',
                        'Connecting your rooks behind a pawn break lets them swing toward the 7th rank.',
                        'When a rook sits behind locked pawns, the opponent gets an easier game on the open files.'
                    ],
                    bishop: [
                        'Opening a long diagonal turns that bishop from a passenger into a real attacker.',
                        'Getting pawns off its color complex lets the bishop work across both wings.',
                        'Unblocking the bishop gives your pieces longer reach toward enemy targets.'
                    ],
                    knight: [
                        'Routing a knight closer to the center doubles the squares it controls.',
                        'Look for a pawn-backed outpost where enemy pawns cannot kick it away.',
                        'A knight stuck on the edge watches half the game pass by.'
                    ],
                    queen: [
                        'Look for an active line where enemy minor pieces cannot chase your queen with tempo.',
                        'A coordinated queen adds pressure along open files and diagonals together.'
                    ],
                    default: [
                        'Bringing that piece into coordination makes every attack and defense stronger.',
                        'Upgrading the quietest piece often gains more than rushing a one-move attack.'
                    ]
                };
                const closerPool = wpClosersByPiece[wp.pieceName] || wpClosersByPiece.default;
                const closer = closerPool[(seedBase.length + (wp.sq.charCodeAt(0) || 0)) % closerPool.length];
                let wpText;
                if (!isExplicitDiag && wp.safeCount >= 5) {
                    wpText = `None of your pieces are actually stuck here: your ${wp.pieceName} on ${wp.sq} already reaches ${wp.safeCount} safe squares, it just has the most room to improve compared to the rest of your army. ${closer}`;
                } else {
                    const rightNowTail = /right now/i.test(wpLead) ? '' : ' right now';
                    const diagText = wp.diagnosisKind === 'bad_bishop'
                        ? 'your own pawns block its diagonals on the same square color'
                        : (wp.diagnosisKind === 'rook_locked_file' || wp.diagnosisKind === 'rook_blocked_own_pawn'
                            ? (wp.blockerPawnSq
                                ? `your pawn on ${wp.blockerPawnSq} blocks its file, shrinking its vertical range`
                                : 'pawns lock its file shut, shrinking its vertical range')
                            : (wp.diagnosisKind === 'blocked_by_own_piece'
                                ? `your ${wp.blockerPieceName || 'piece'} on ${wp.blockerPieceSq || 'its diagonal'} stands directly in front of it`
                                : (wp.diagnosisKind === 'knight_rim'
                                    ? 'sitting on the edge cuts a knight\'s reach sharply compared to central squares'
                                    : `it only reaches ${wp.safeCount} safe ${wp.safeCount === 1 ? 'square' : 'squares'}${rightNowTail}`)));
                    wpText = `${wpLead} because ${diagText}. ${closer}`;
                }
                return finalizeWhy({
                    text: wpText,
                    checkedPredicates: [`${mySide} ${wp.pieceName} on ${wp.sq}: ${wp.safeCount} safe squares`],
                    squares: [wp.sq],
                    arrows: wp.bestReroute ? [[wp.bestReroute.from, wp.bestReroute.to]] : []
                });
            } else if (rootTopic === 'WORST_PIECE' && ctx.inCheckNow) {
                return finalizeWhy({
                    text: `Piece activity comparisons pause while your king is in check; ${focus.san} gets your king safe so you can improve quiet pieces next turn.`,
                    checkedPredicates: [`King in check: prioritized legal evasion ${focus.san} over piece activity`],
                    arrows: baseArrows,
                    squares: [myKing?.sq, focus.to].filter(Boolean)
                });
            }

            if (rootTopic === 'TRADES' && samePos && parentTurnRecord.tradeInfo) {
                const tr = parentTurnRecord.tradeInfo;
                const queensNote = ctx.totalQueens >= 2
                    ? 'with queens still on the board, '
                    : (ctx.totalQueens === 0 ? 'in this queenless fight, ' : '');
                const bpMine = allPieces.filter(p => p.color === me && p.type === 'b').length >= 2;
                const bpOpp = allPieces.filter(p => p.color === opp && p.type === 'b').length >= 2;
                const featNote = tr.featuredTrade?.san
                    ? ` That is the exact lens to judge ${tr.featuredTrade.san} (${tr.featuredTrade.myPiece} for ${oppSide}'s ${tr.featuredTrade.theirPiece}).`
                    : '';
                const bpNote = bpMine && !bpOpp
                    ? ' You also hold the bishop pair, which gains strength as pawns open up.'
                    : (!bpMine && bpOpp ? ` ${oppSide} holds the bishop pair, so keeping closed lanes or removing one bishop helps you.` : '');
                const pickTrWhy = (k, arr) => phraseSelector.pick(k, arr, { seedKey: seedBase });
                const sitKeepRule = Boolean(
                    tr.sitTradeText && (
                        /KEEP_QUEENS|KEEP_MINORS|AVOID/i.test(tr.sitTradeRule || '')
                        || /do not rush to trade|keep pieces on the board|keep queens|keep minor/i.test(tr.sitTradeText)
                    )
                );
                let whyTrade;
                if (sitKeepRule) {
                    const mentionsQueens = /queens?/i.test(tr.sitTradeText);
                    whyTrade = pickTrWhy('TRADES:WHY_SIT_KEEP', [
                        `Keeping ${mentionsQueens ? 'queens and attacking pieces' : 'pieces'} on the board matters here because swapping them eases ${oppSide}'s defensive task and cuts down your attacking chances (${tr.myMaterial} vs ${tr.oppMaterial} points).${bpNote}`,
                        `At ${tr.myMaterial} vs ${tr.oppMaterial} points, trading down early releases the pressure that holds this structure in your favor. Keep ${mentionsQueens ? 'queens and active pieces' : 'your active pieces'} fighting until a swap clearly wins a concession.${bpNote}`
                    ]) + featNote;
                } else if (tr.policy === 'TRADE_PIECES_KEEP_PAWNS') {
                    whyTrade = (tr.materialDiff > 0
                        ? pickTrWhy('TRADES:WHY_AHEAD', [
                            `Up ${tr.myMaterial} to ${tr.oppMaterial}, ${queensNote}each equal piece trade takes away ${oppSide}'s attacking firepower while your extra edge looms larger. Keep pawns around so you still have winning targets.`,
                            `Because you lead in material (${tr.myMaterial} vs ${tr.oppMaterial} points), simplifying pieces cuts out ${oppSide}'s tactical tricks. Guard your pawns so conversion stays straightforward.`
                        ])
                        : pickTrWhy('TRADES:WHY_AHEAD_POS', [
                            `With your positional edge even at equal material (${tr.myMaterial} vs ${tr.oppMaterial}), ${queensNote}trading off ${oppSide}'s most active pieces strips away their counterplay while keeping your structure intact.`,
                            `Material is level (${tr.myMaterial} vs ${tr.oppMaterial} points), yet your better position makes simplifying favorable: removing ${oppSide}'s active pieces reduces their practical chances while your pawns stay strong.`
                        ])) + featNote;
                } else if (tr.policy === 'AVOID_PIECE_TRADES_TRADE_PAWNS') {
                    whyTrade = (tr.materialDiff < 0
                        ? pickTrWhy('TRADES:WHY_BEHIND', [
                            `Trailing ${tr.myMaterial} to ${tr.oppMaterial}, ${queensNote}every piece swap hands ${oppSide} an easier endgame to win. Keep pieces fighting for counterplay and trade pawns instead.`,
                            `Down material (${tr.myMaterial} vs ${tr.oppMaterial}), an emptier board favors ${oppSide}. Hold onto active pieces to pose practical problems while swapping pawns if offered.`
                        ])
                        : pickTrWhy('TRADES:WHY_BEHIND_POS', [
                            `At equal material (${tr.myMaterial} vs ${tr.oppMaterial}), ${queensNote}trading pieces blindly lets ${oppSide} consolidate their positional edge. Keep pieces active for counterplay and look to trade pawns instead.`,
                            `Even though points are tied (${tr.myMaterial} vs ${tr.oppMaterial}), swapping into a quiet endgame makes life easier for ${oppSide}. Keep dynamic pieces on the board.`
                        ])) + featNote;
                } else if (tr.policy === 'TRADE_ONE_PAIR_FOR_SPACE') {
                    whyTrade = pickTrWhy('TRADES:WHY_SPACE', [
                        `In a cramped position, your pieces compete for the same squares. Swapping off one pair of minor pieces opens room for the rest of your army.`,
                        `Less space means tighter coordination: one well-timed minor-piece trade takes pressure off your position.`
                    ]) + featNote;
                } else {
                    const ksNote = (geom.oppKingSq && (geom.oppKingSq === 'e8' || geom.oppKingSq === 'e1'))
                        ? ` With ${oppSide}'s king still uncastled on ${geom.oppKingSq}, keeping attackers alive usually builds stronger pressure.`
                        : '';
                    whyTrade = pickTrWhy('TRADES:WHY_EVEN', [
                        `At ${tr.myMaterial} vs ${tr.oppMaterial} points, ${queensNote}whoever gets the better remaining army wins the trade. Exchange only to remove their best piece or bend their pawn structure.${bpNote}${ksNote}`,
                        `At ${tr.myMaterial} vs ${tr.oppMaterial} points, automatic swaps just relieve pressure for free. Ask which piece improves once the smoke clears before trading.${bpNote}${ksNote}`,
                        `Even material (${tr.myMaterial} vs ${tr.oppMaterial}) puts the focus on piece quality: trade your cramped piece for their active one, not the other way around.${bpNote}${ksNote}`,
                        `Before exchanging at ${tr.myMaterial} vs ${tr.oppMaterial}, check who recaptures and what file opens next.${bpNote}${ksNote}`
                    ]) + featNote;
                }
                return finalizeWhy({
                    text: whyTrade.trim(),
                    checkedPredicates: [`Material balance: ${mySide} ${tr.myMaterial} vs ${oppSide} ${tr.oppMaterial} (${tr.policy})`],
                    arrows: baseArrows
                });
            }

            if (rootTopic === 'KING_SAFETY' && samePos && parentTurnRecord.kingSafetyInfo) {
                const { myKing: mk, oppKing: ok } = parentTurnRecord.kingSafetyInfo;
                const openInfo = mk?.openFilesNearKing?.length ? `open ${mk.openFilesNearKing.join('-, ')}-file${mk.openFilesNearKing.length > 1 ? 's' : ''} near your king` : 'no open files right next to your king';
                const oppOpen = ok?.openFilesNearKing?.length ? `open ${ok.openFilesNearKing.join('-, ')}-file${ok.openFilesNearKing.length > 1 ? 's' : ''} near theirs` : 'intact files around theirs';
                const jailNote = geom.myBackRankJail?.isBackRankTrapped
                    ? ` Notice your king on ${mk.kingSq} also has zero flight squares off the back rank because ${geom.myBackRankJail.blockingShelterSquares.join(', ')} block it in.`
                    : '';
                const myAtkCnt = mk.zoneAttackers.length;
                const oppAtkCnt = ok.zoneAttackers.length;
                let ksText;
                if (ctx.isEndgame && ctx.totalQueens === 0) {
                    ksText = `With queens off the board (${myAtkCnt} enemy ${myAtkCnt === 1 ? 'attacker' : 'attackers'} near ${mk.kingSq} and ${oppAtkCnt} near ${ok.kingSq}), mating nets are gone. Centralizing your king from ${mk.kingSq} matters more than staying tucked behind pawns.${jailNote}`;
                } else if (mk.status === 'SAFE' && ok.status === 'SAFE' && !geom.myBackRankJail?.isBackRankTrapped) {
                    ksText = `Your king on ${mk.kingSq} sits safely with ${openInfo} and ${myAtkCnt} enemy ${myAtkCnt === 1 ? 'attacker' : 'attackers'}, while ${oppSide}'s king on ${ok.kingSq} has ${oppOpen} and ${oppAtkCnt} ${oppAtkCnt === 1 ? 'attacker' : 'attackers'}. Neither king faces an immediate storm right now.`;
                } else if ((mk.dangerScore || 0) >= (ok.dangerScore || 0)) {
                    const castleNote = mk.stuckInCenter ? `, and it still sits uncastled in the center` : '';
                    ksText = `Your king on ${mk.kingSq} carries the higher risk here with ${openInfo} and ${myAtkCnt} enemy ${myAtkCnt === 1 ? 'attacker' : 'attackers'}${castleNote}. By comparison, ${oppSide}'s king on ${ok.kingSq} faces ${oppAtkCnt} ${oppAtkCnt === 1 ? 'attacker' : 'attackers'} with ${oppOpen}.${jailNote}`;
                } else {
                    const castleNote = ok.stuckInCenter ? `, still uncastled in the center` : '';
                    ksText = `${oppSide}'s king on ${ok.kingSq} is the more exposed target with ${oppOpen} and ${oppAtkCnt} ${oppAtkCnt === 1 ? 'attacker' : 'attackers'}${castleNote}. Meanwhile your king on ${mk.kingSq} has ${openInfo} and ${myAtkCnt} enemy ${myAtkCnt === 1 ? 'attacker' : 'attackers'}.${jailNote}`;
                }
                return finalizeWhy({
                    text: ksText,
                    checkedPredicates: [`${mySide} king ${mk.kingSq}: attackers ${myAtkCnt}`, `${oppSide} king ${ok.kingSq}: attackers ${oppAtkCnt}`],
                    squares: [mk.kingSq, ok.kingSq].filter(Boolean)
                });
            }

            if (rootTopic === 'PAWN_BREAKS' && samePos && parentTurnRecord.pawnBreakInfo) {
                const pb = parentTurnRecord.pawnBreakInfo;
                if (pb.topBreak) {
                    const b = pb.topBreak;
                    return finalizeWhy({
                        text: `The ${b.san} pawn break works because it forces ${oppSide} to make a pawn choice around ${b.challengedEnemyPawns.join(' and ')}. If they capture, lines open for your pieces behind the pawn; if they leave it, your pawn gains space and fixes targets.`,
                        checkedPredicates: [`Pawn lever ${b.san} challenges ${b.challengedEnemyPawns.join(', ')}`],
                        arrows: [[b.from, b.to]],
                        squares: b.challengedEnemyPawns
                    });
                }
            }

            if (rootTopic === 'TARGETS_OUTPOSTS' && samePos && parentTurnRecord.targetInfo) {
                const tg = parentTurnRecord.targetInfo;
                if (tg.looseTargets?.length) {
                    const t0 = tg.looseTargets[0];
                    return finalizeWhy({
                        text: `${oppSide}'s ${t0.pieceName} on ${t0.sq} is a real target because ${t0.undefended ? 'zero friendly pieces defend it right now' : `your lower-value ${t0.lowerAttacker} puts pressure on it`}. Attacking weak points forces the opponent's pieces onto passive defending squares.`,
                        checkedPredicates: [`Target ${t0.pieceName}@${t0.sq} verified`],
                        squares: [t0.sq]
                    });
                }
                if (geom.outpostGeometry?.isOutpostHole) {
                    return finalizeWhy({
                        text: `${geom.outpostGeometry.sq} stands out as a lasting outpost because ${oppSide} has no pawns left on the adjacent ${geom.outpostGeometry.adjFiles.join('- or ')}-files that could chase a piece away.`,
                        checkedPredicates: [`Outpost ${geom.outpostGeometry.sq}: 0 enemy pawns on adjacent files ${geom.outpostGeometry.adjFiles.join(', ')}`],
                        squares: [geom.outpostGeometry.sq]
                    });
                }
            }

            if (rootTopic === 'WHAT_IF_MOVE' && candInfo?.ok) {
                const wi = samePos ? parentTurnRecord.whatIfContext : null;
                if (candInfo.givesMate) {
                    return finalizeWhy({
                        text: `${candInfo.san} wins on the spot because ${oppSide}'s king has zero legal escape squares and no piece can capture or block.`,
                        checkedPredicates: [`Immediate checkmate verified: ${candInfo.san}`],
                        arrows: [[candInfo.from, candInfo.to]],
                        squares: [candInfo.to]
                    });
                }
                const candNat = wi?.candNat || describeMoveCausalityNatural(candInfo, { perspectiveSide: me });
                const beforeTh = evaluateImmediateThreats(analysisFen, me);
                const afterTh = evaluateImmediateThreats(candInfo.fenAfter, me);
                const punish = afterTh.threats?.[0] || null;
                const diag = wi?.diag || diagnoseCandidateMove(analysisFen, candInfo, punish ? analyzeMoveCausality(candInfo.fenAfter, punish.san, { playerColor: me }) : null, {
                    playerColor: me,
                    beforeThreats: beforeTh.threats,
                    afterThreats: afterTh.threats
                });
                const isPositiveWi1 = ['WHAT_IF:BEST', 'WHAT_IF:SOUND', 'WHAT_IF:CLOSE_ALT', 'WHAT_IF:SOUND_PLAYABLE', 'WHAT_IF:PLAYABLE_UNRANKED'].includes(wi?.verdict);
                const isBlunderOrRefuted = Boolean(!isPositiveWi1 && (punish || wi?.walksIntoMate || wi?.missedForcedMate || wi?.verdict === 'WHAT_IF:BLUNDER'));
                const isInaccuracy = Boolean(!isPositiveWi1 && !isBlunderOrRefuted && wi?.verdict === 'WHAT_IF:INACCURACY');
                const drawbackWhy = explainDrawbackWhy(diag, candInfo, geom);
                const replyMove = wi?.refutCausal || null;
                const followup = (replyMove?.ok && wi?.replyFollowup?.ok)
                    ? wi.replyFollowup
                    : (replyMove?.ok ? analyzeReplyFollowup(candInfo.fenAfter, replyMove, { playerColor: me, candCausal: candInfo, refutPvUci: wi?.refutPvUci || [] }) : null);
                const afterReplyTh = replyMove?.fenAfter ? evaluateImmediateThreats(replyMove.fenAfter, me) : null;
                const replyCreatesThreat = Boolean(afterReplyTh?.threats?.length);

                if (isBlunderOrRefuted) {
                    if (wi?.trueHang && (!replyMove || replyMove.to === candInfo.to)) {
                        const recapSan = replyMove?.san || candInfo.hangsMovedPiece?.recaptureSan || 'a recapture';
                        const defsOnDest = candInfo.hangsMovedPiece?.defendersCount ?? 0;
                        const atksOnDest = candInfo.hangsMovedPiece?.attackersCount ?? 1;
                        const countNote = ` (${atksOnDest} ${atksOnDest === 1 ? 'attacker' : 'attackers'} vs ${defsOnDest} ${defsOnDest === 1 ? 'defender' : 'defenders'} on ${candInfo.to})`;
                        const compPhrase = (candInfo.piece === 'q' && candInfo.seePawns <= -4)
                            ? 'with nothing to show for it'
                            : ((candInfo.piece === 'r' && candInfo.seePawns <= -4)
                                ? 'for no real return'
                                : 'without enough compensation');
                        const nextTail = followup?.whatHappensNext ? ` ${followup.whatHappensNext}` : '';
                        return finalizeWhy({
                            text: `${candInfo.san} drops material because ${oppSide}'s ${recapSan} wins your ${candInfo.pieceName} on ${candInfo.to}${countNote} ${compPhrase}.${nextTail}`.trim(),
                            checkedPredicates: [...candNat.predicates, ...diag.predicates, ...(replyMove?.ok ? [`After ${candInfo.san}, ${oppSide} has ${replyMove.san}`] : [])],
                            arrows: replyMove?.ok ? [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]] : [[candInfo.from, candInfo.to]],
                            squares: [candInfo.to]
                        });
                    }
                    if (!wi?.walksIntoMate && wi?.missedForcedMate) {
                        const replyNote = replyMove?.ok
                            ? ` for ${replyMove.san}${followup?.whyReplyWorks ? ` (${followup.whyReplyWorks.replace(/\.$/, '')})` : ''}`
                            : '';
                        return finalizeWhy({
                            text: `${candInfo.san} misses a forced checkmate right now and hands ${oppSide} a free turn${replyNote} to stay in the game.`,
                            checkedPredicates: [`Missed forced checkmate after ${candInfo.san}`, ...(replyMove?.ok ? [`After ${candInfo.san}, ${oppSide} has ${replyMove.san}`] : []), ...diag.predicates],
                            arrows: replyMove?.ok ? [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]] : [[candInfo.from, candInfo.to]],
                            squares: replyMove?.ok ? [candInfo.to, replyMove.to] : [candInfo.to]
                        });
                    }
                    if (replyMove?.ok && followup?.ok) {
                        const arrows = [[replyMove.from, replyMove.to], ...(followup.punishArrow ? [followup.punishArrow] : [[candInfo.from, candInfo.to]])];
                        const squares = [replyMove.to, ...(followup.punishArrow ? [followup.punishArrow[1]] : [candInfo.to])];
                        return finalizeWhy({
                            text: `${followup.whyReplyWorks} ${followup.whatHappensNext}`.trim(),
                            checkedPredicates: [`After ${candInfo.san}, ${oppSide} has ${replyMove.san}`, `Reply kind: ${followup.kind}`, ...diag.predicates],
                            arrows,
                            squares,
                            variationUcis: [candInfo.uci, replyMove.uci]
                        });
                    }
                    if (punish) {
                        const punishDetail = (punish.kind === 'BACK_RANK_MATE_NET' || punish.kind === 'FORCED_MATE_NET' || punish.kind === 'MATE_IN_ONE')
                            ? `it allows ${oppSide}'s ${punish.san} forced checkmate${punish.sampleMateLineSans?.length >= 2 ? ` (${punish.sampleMateLineSans.join(' ')})` : ''}`
                            : `it hands ${oppSide} ${punish.san}, winning your ${punish.targetPiece} on ${punish.targetSq || punish.to}`;
                        const whyText = (drawbackWhy && !diag.flawSentence)
                            ? `${drawbackWhy[0].toUpperCase()}${drawbackWhy.slice(1)}.`
                            : '';
                        return finalizeWhy({
                            text: `${candInfo.san} runs into concrete trouble because ${punishDetail}.${whyText ? ` ${whyText}` : ''}`.trim(),
                            checkedPredicates: [`After ${candInfo.san}, ${oppSide} has ${punish.san}`, ...diag.predicates],
                            arrows: [[candInfo.from, candInfo.to], [punish.from, punish.to]],
                            squares: [candInfo.to, punish.to],
                            variationUcis: [candInfo.uci, `${punish.from}${punish.to}`]
                        });
                    }
                }

                if (isInaccuracy) {
                    if (replyMove?.ok && followup?.ok) {
                        if (followup.kind === 'POSITIONAL_REPLY') {
                            if (drawbackWhy) {
                                const lossNote = wi?.rawCpLoss >= 75
                                    ? ` It gives away roughly ${(wi.rawCpLoss / 100).toFixed(1)} pawns worth of initiative.`
                                    : '';
                                const rIntent = (followup.posIntentClause || followup.posIntent || `steps into play on ${replyMove.to}`).replace(/[.]+$/, '');
                                const cont = wi?.posNarrative?.slots?.continuationNatural || followup.whatHappensNext;
                                return finalizeWhy({
                                    text: `${candInfo.san} loses ground because ${drawbackWhy}.${lossNote} That lets ${oppSide} play ${replyMove.san}, which ${rIntent}. ${cont}`.trim(),
                                    checkedPredicates: [...candNat.predicates, `Reply kind: ${followup.kind}`, ...diag.predicates],
                                    arrows: [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]],
                                    squares: [candInfo.to, replyMove.to]
                                });
                            }
                            const narr1 = wi?.posNarrative || buildPositionalNarrativeContext({
                                fen: analysisFen,
                                candCausal: candInfo,
                                focusCausal: focus,
                                refutCausal: replyMove,
                                replyFollowup: followup,
                                diag,
                                drawbackWhy,
                                situationCtx,
                                ctx,
                                rawCpLoss: wi?.rawCpLoss || 0,
                                verdict: wi?.verdict || 'WHAT_IF:INACCURACY',
                                me,
                                oppSide
                            });
                            const whyTextInacc = realizeArchetypeParagraph(
                                phraseSelector,
                                ['WHY_POS_DEEP:OPPONENT_FREE_TEMPO'],
                                narr1.slots,
                                `${candInfo.san} lets ${oppSide} reply freely with ${replyMove.san} (${narr1.slots.replyNatural}).${narr1.slots.lossNote} ${narr1.slots.continuationNatural}`.trim(),
                                `${seedBase}:wi1`
                            );
                            return finalizeWhy({
                                text: whyTextInacc,
                                checkedPredicates: [...candNat.predicates, `Reply kind: ${followup.kind}`, ...diag.predicates],
                                arrows: [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]],
                                squares: [candInfo.to, replyMove.to]
                            });
                        }
                        const extraNote = (drawbackWhy && !diag.flawSentence)
                            ? ` On top of that, ${drawbackWhy}.`
                            : '';
                        const tradePreds = followup.tradeConsequences?.predicates || [];
                        return finalizeWhy({
                            text: `After ${candInfo.san}, ${followup.whyReplyWorks} ${followup.whatHappensNext}${extraNote}`.trim(),
                            checkedPredicates: [...candNat.predicates, `Reply kind: ${followup.kind}`, ...tradePreds, ...diag.predicates],
                            arrows: [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]],
                            squares: [candInfo.to, replyMove.to]
                        });
                    }
                    const replyNote = replyMove?.san
                        ? ` That lets ${oppSide} answer with ${replyMove.san}${diag.oppAttacksKingWing && replyMove.piece === 'p' ? ' and gain a free tempo toward your king' : ' and take more control'}.`
                        : '';
                    const lossNote = wi?.rawCpLoss >= 75
                        ? ` It gives away roughly ${(wi.rawCpLoss / 100).toFixed(1)} pawns worth of initiative.`
                        : '';
                    const coreReason = drawbackWhy
                        ? `${candInfo.san} loses ground because ${drawbackWhy}.`
                        : (candInfo.captured
                            ? `Trading with ${candInfo.san} eases pressure on ${oppSide} as it ${candNat.verbPhrase}.`
                            : `${candInfo.san} ${candNat.verbPhrase}, yet it leaves ${oppSide} with no urgent problem to solve.`);
                    return finalizeWhy({
                        text: `${coreReason}${lossNote}${replyNote}`.trim(),
                        checkedPredicates: [...candNat.predicates, ...diag.predicates],
                        arrows: replyMove?.ok ? [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]] : [[candInfo.from, candInfo.to]]
                    });
                }

                // Positive / Solid / Close-alt / Playable verdict: explain tactically why it holds up
                // and weave the position's multi-ply continuation via WHY_POS_DEEP narrative buckets.
                const hasSpecialTacticalJob = Boolean(
                    (candInfo.parriesMate && candInfo.parriedThreat)
                    || candInfo.isCheckEvasion
                    || candInfo.evadesCapture
                    || candInfo.directFork
                    || (candInfo.captured && candInfo.seePawns >= 1)
                    || candInfo.createdPin
                );
                if (hasSpecialTacticalJob) {
                    let jobPart;
                    if (candInfo.parriesMate && candInfo.parriedThreat) {
                        jobPart = `it stops ${oppSide}'s ${candInfo.parriedThreat.san} checkmate threat`;
                    } else if (candInfo.isCheckEvasion) {
                        jobPart = `it gets your king safely out of check`;
                    } else if (candInfo.evadesCapture) {
                        jobPart = `it saves your ${candInfo.pieceName} from ${candInfo.evadesCapture.attackerPiece} on ${candInfo.evadesCapture.attackerSq}`;
                    } else if (candInfo.directFork) {
                        jobPart = `it lands a double attack against ${oppSide}'s pieces`;
                    } else if (candInfo.captured && candInfo.seePawns >= 1) {
                        jobPart = `it wins material cleanly on ${candInfo.to}`;
                    } else {
                        jobPart = `it pins ${oppSide}'s ${candInfo.createdPin.pinnedPiece} on ${candInfo.createdPin.pinnedSq}`;
                    }
                    const tradeoffNote = (wi?.verdict !== 'WHAT_IF:BEST' && drawbackWhy)
                        ? ` The tradeoff is that ${drawbackWhy}.`
                        : '';
                    const replyDetail = (replyMove?.ok && wi?.posNarrative?.slots?.replyClause)
                        ? ` ${wi.posNarrative.slots.replyClause} ${wi.posNarrative.slots.continuationNatural}`
                        : '';
                    return finalizeWhy({
                        text: `${wi?.verdict === 'WHAT_IF:BEST' ? `${candInfo.san} is the strongest move` : `${candInfo.san} holds up cleanly`} because ${jobPart}.${tradeoffNote}${replyDetail}`.trim(),
                        checkedPredicates: [
                            `No immediate forced refutation after ${candInfo.san}`,
                            ...candNat.predicates,
                            ...diag.predicates
                        ],
                        arrows: replyMove?.ok ? [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]] : [[candInfo.from, candInfo.to]]
                    });
                }

            const narrPos = wi?.posNarrative
                    ? {
                        ...wi.posNarrative,
                        flowBucket: (!wi.posNarrative.slots.drawbackWhy && drawbackWhy) ? 'TRADEOFF_EXPLAINED' : wi.posNarrative.flowBucket,
                        slots: {
                            ...wi.posNarrative.slots,
                            drawbackWhy: wi.posNarrative.slots.drawbackWhy || drawbackWhy,
                            tradeoffClause: wi.posNarrative.slots.tradeoffClause || (drawbackWhy ? ` The catch is that ${drawbackWhy}.` : '')
                        }
                    }
                    : buildPositionalNarrativeContext({
                        fen: analysisFen,
                        candCausal: candInfo,
                        focusCausal: focus,
                        refutCausal: replyMove,
                        replyFollowup: followup,
                        diag,
                        drawbackWhy,
                        situationCtx,
                        ctx,
                        rawCpLoss: wi?.rawCpLoss || 0,
                        verdict: wi?.verdict || 'WHAT_IF:SOUND',
                        me,
                        oppSide
                    });
                const why1Slots = wi?.posNarrative?.slots?.planClause
                    ? { ...narrPos.slots, planClause: '' }
                    : narrPos.slots;
                let deepText = realizeArchetypeParagraph(
                    phraseSelector,
                    [`WHY_POS_DEEP:${narrPos.flowBucket}`],
                    why1Slots,
                    `${candInfo.san} holds up cleanly because it ${narrPos.slots.candGoal}.${narrPos.slots.tradeoffClause} ${narrPos.slots.continuationNatural}`.trim(),
                    `${seedBase}:wi1pos`
                );
                deepText = deepText.replace(/(,\s+)No immediate forcing threat/g, '$1no immediate forcing threat');
                // Consistency guard: if t0 named a concrete opponent reply and WHY#1 template omitted it, weave it in!
                if (replyMove?.ok && !deepText.includes(replyMove.san)) {
                    deepText = `${deepText} After ${oppSide}'s ${replyMove.san}, ${narrPos.slots.replyNatural ? `which ${narrPos.slots.replyNatural}, ` : ''}you keep maneuvering without dropping material.`;
                }
                return finalizeWhy({
                    text: deepText,
                    checkedPredicates: [
                        `No immediate forced refutation after ${candInfo.san}`,
                        ...candNat.predicates,
                        ...diag.predicates
                    ],
                    arrows: replyMove?.ok ? [[candInfo.from, candInfo.to], [replyMove.from, replyMove.to]] : [[candInfo.from, candInfo.to]]
                });
            }

            // Default Tier 1 for BEST_MOVE / SHOW_MOVE / SHOW_LINE / SECOND_OPTION / MAIN_PLAN / WHO_IS_BETTER / ENDGAME_GUIDE / LAST_MOVE / AUTO_ALERT
            if (focusMateN !== null) {
                const pvSteps = isFocusBest ? (ctx.bestPvSeq?.steps || []) : [];
                const pvFollow = focusMateN > 1 && pvSteps.length >= 3
                    ? ` After ${oppSide} answers with ${pvSteps[1].san}, ${pvSteps[2].san} forces mate.`
                    : '';
                return finalizeWhy({
                    text: `${focus.san} works because it delivers a forced checkmate${focusMateN > 1 ? ` in ${focusMateN} moves` : ' right now'}.${pvFollow} Checking the king with zero legal escapes ends the game immediately, regardless of material count.`,
                    checkedPredicates: [`Forced mate in ${focusMateN}: ${focus.san}`],
                    arrows: baseArrows,
                    squares: baseSquares
                });
            }
            if (focus.parriesMate && focus.parriedThreat) {
                const pt = focus.parriedThreat;
                const mateSeq = pt.sampleMateLineSans?.length >= 2 ? ` (${pt.sampleMateLineSans.join(' ')})` : '';
                const threatKind = pt.kind === 'BACK_RANK_MATE_NET' ? 'back-rank checkmate threat' : 'checkmate threat';
                const howStopped = focus.parryKind === 'captured_attacker'
                    ? `removing ${oppSide}'s attacking ${focus.capturedName || 'piece'} on ${focus.to}`
                    : (focus.parryKind === 'created_luft'
                        ? `opening an escape square on ${focus.from} for your king`
                        : (focus.parryKind === 'guarded_entry'
                            ? `guarding ${pt.to} directly`
                            : `blocking the forcing line`));
                return finalizeWhy({
                    text: `${focus.san} is played directly to stop ${oppSide}'s ${pt.san} ${threatKind}${mateSeq}. It works by ${howStopped} before chasing any other captures or plans.`,
                    checkedPredicates: [...focusNat.predicates, `Parried threat: ${pt.san}${mateSeq}`],
                    arrows: [[focus.from, focus.to], [pt.from, pt.to]],
                    squares: [focus.to, myKing?.sq].filter(Boolean)
                });
            }
            if (rootTopic === 'WHO_IS_BETTER' && samePos && parentTurnRecord.imbalanceInfo) {
                const imb = parentTurnRecord.imbalanceInfo;
                const drivers = imb.imbalances?.length
                    ? imb.imbalances.map(x => x.label).join('; ')
                    : `material is equal (${imb.myMaterial} vs ${imb.oppMaterial})`;
                return finalizeWhy({
                    text: `This assessment comes from combining material with active threats and pawn structure: ${drivers}. When pieces are safe and equal, passed pawns, bishop pairs, and king exposure decide who holds the real advantage.`,
                    checkedPredicates: [`Material ${mySide} ${imb.myMaterial} vs ${oppSide} ${imb.oppMaterial}`, ...(imb.imbalances || []).map(x => x.label)],
                    arrows: baseArrows
                });
            }
            if (rootTopic === 'ENDGAME_GUIDE' && samePos && parentTurnRecord.endgameInfo) {
                const eg = parentTurnRecord.endgameInfo;
                if (eg.theoreticalEndgame?.whyExplanation) {
                    return finalizeWhy({
                        text: eg.theoreticalEndgame.whyExplanation,
                        checkedPredicates: [`Theoretical endgame: ${eg.theoreticalEndgame.id}`],
                        squares: (eg.theoreticalEndgame.squares || []).slice(0, 4)
                    });
                }
                if (eg.squareRule) {
                    const sr = eg.squareRule;
                    return finalizeWhy({
                        text: `The Rule of the Square compares straight steps: your pawn on ${sr.pawnSq} needs ${sr.stepsToQueen} ${sr.stepsToQueen === 1 ? 'move' : 'moves'} to reach ${sr.promSq}, while ${oppSide}'s king needs ${sr.enemyKingDist} ${sr.enemyKingDist === 1 ? 'move' : 'moves'} to get there. That simple count proves whether your pawn can race alone or needs your king to escort it.`,
                        checkedPredicates: [`Pawn steps=${sr.stepsToQueen}, king dist=${sr.enemyKingDist}`],
                        squares: [sr.pawnSq, sr.promSq, eg.oppKingSq].filter(Boolean)
                    });
                }
            }
            if (rootTopic === 'MAIN_PLAN') {
                const sitPrimary = situationCtx?.primary;
                if (sitPrimary && sitPrimary.ruleScore >= 0.80) {
                    const deepAxis = (whyStreak >= 2 || explainedSet.has('BOARD_STRUCTURE')) ? 'WHY_DEEP_2' : 'WHY_DEEP_1';
                    const sitDeep = lookupSituationParagraph(sitPrimary.id, deepAxis, { eloBand, bindings: sitPrimary.bindings, seedKey: `${seedBase}:why` })
                        || lookupSituationParagraph(sitPrimary.id, 'WHY_DEEP_1', { eloBand, bindings: sitPrimary.bindings, seedKey: `${seedBase}:why` });
                    if (sitDeep?.text) {
                        const miscWhyMin = eloBand === 'CLUB' ? 0.45 : (eloBand === 'ADVANCED' ? 0.62 : 0.55);
                        const miscWarn = (situationCtx.topMisconception?.prob >= miscWhyMin)
                            ? lookupSituationParagraph(sitPrimary.id, 'MISCONCEPTION_WARN', { eloBand, bindings: sitPrimary.bindings, seedKey: `${seedBase}:misc` })
                            : null;
                        const miscTail = (miscWarn?.text && !sitDeep.text.includes(miscWarn.text.slice(0, 24))) ? ` ${miscWarn.text}` : '';
                        return finalizeWhy({
                            text: `${sitDeep.text}${miscTail || ` ${focus.san} supports it because it ${focusNat.verbPhrase}.`}`,
                            checkedPredicates: [`Situation: ${sitDeep.title} (${deepAxis})`, ...(miscWarn?.text ? ['Misconception forest risk surfaced'] : []), ...focusNat.predicates],
                            arrows: baseArrows
                        });
                    }
                }
                const topTheme = pickValidatedTheme(analysisFen);
                return finalizeWhy({
                    text: `This position rewards ${getThemeHumanLabel(topTheme, me)}. ${focus.san} pushes that idea forward because it ${focusNat.verbPhrase}.`,
                    checkedPredicates: [`Theme: ${getThemeHumanLabel(topTheme, me)}`, ...focusNat.predicates],
                    arrows: baseArrows
                });
            }
            const isSafePvContinuation = (step) => {
                if (!step?.ok || step.hangsMovedPiece) return false;
                const afterTh = evaluateImmediateThreats(step.fenAfter, me);
                const pun = afterTh?.threats?.[0];
                if (!pun) return true;
                if (pun.kind === 'MATE_IN_ONE' || pun.kind === 'FORCED_MATE_NET' || pun.kind === 'BACK_RANK_MATE_NET') return false;
                if (pun.kind === 'WINNING_CAPTURE' && pun.seeGain >= 2) return false;
                return true;
            };
            const pvSteps = isFocusBest ? (ctx.bestPvSeq?.steps || []) : [];
            const safeStep2 = isSafePvContinuation(pvSteps[2]) ? pvSteps[2] : null;
            const alreadySaidBest = samePos && (parentTurnRecord.actionId === 'BEST_MOVE' || parentTurnRecord.actionId === 'SHOW_MOVE');
            const isImmediateRecap = Boolean(focus.captured && pvSteps[1]?.captured && pvSteps[1].to === focus.to);
            if (alreadySaidBest && pvSteps.length >= 2) {
                if (isImmediateRecap && safeStep2) {
                    return finalizeWhy({
                        text: `Looking past the initial exchange on ${focus.to}: once ${oppSide} recaptures with ${pvSteps[1].san}, you follow up with ${safeStep2.san}, which ${describeMoveCausalityNatural(safeStep2, { perspectiveSide: me, suppressHang: true }).verbPhrase}.`,
                        checkedPredicates: focusNat.predicates,
                        arrows: [[safeStep2.from, safeStep2.to], [pvSteps[1].from, pvSteps[1].to]],
                        squares: [focus.to, safeStep2.to]
                    });
                }
                if (!isImmediateRecap) {
                    const rVp = describeMoveCausalityNatural(pvSteps[1], { perspectiveSide: me, suppressHang: true }).verbPhrase;
                    const qmLine = focus.quietMotif && focus.quietMotif.kind !== 'PAWN_SPACE_OR_SUPPORT'
                        ? `Specifically, ${focusNat.coreSentence} `
                        : '';
                    const oppReplyHurts = Boolean(pvSteps[1].givesMate || pvSteps[1].directFork || pvSteps[1].seePawns >= 1 || (ctx.evalCp !== null && ctx.evalCp <= -250));
                    const tailText = safeStep2
                        ? `you can follow up with ${safeStep2.san}, which ${describeMoveCausalityNatural(safeStep2, { perspectiveSide: me, suppressHang: true }).verbPhrase}.`
                        : (oppReplyHurts
                            ? `${oppSide} still holds the initiative, so defending accurately is critical.`
                            : `you keep your pieces active without giving ${oppSide} an easy target.`);
                    return finalizeWhy({
                        text: `${qmLine}Looking a step past ${focus.san}: if ${oppSide} answers with ${pvSteps[1].san} (which ${rVp}), ${tailText}`,
                        checkedPredicates: focusNat.predicates,
                        arrows: baseArrows,
                        squares: baseSquares
                    });
                }
            }
            const whyReason = focusNat.coreSentence || `${focus.san} ${focusNat.verbPhrase}.`;
            const pv1Hurts = Boolean(pvSteps[1] && (pvSteps[1].givesMate || pvSteps[1].directFork || pvSteps[1].seePawns >= 1 || (ctx.evalCp !== null && ctx.evalCp <= -250)));
            const pvFollowNote = pvSteps.length >= 2 && !isImmediateRecap
                ? (pv1Hurts
                    ? (pvSteps[1].givesMate
                        ? ` Note that ${oppSide}'s ${pvSteps[1].san} forces checkmate, so this position is already lost.`
                        : ` After ${oppSide}'s ${pvSteps[1].san}, stay alert since ${oppSide} keeps sharp pressure${safeStep2 ? `; ${safeStep2.san} fights back` : ''}.`)
                    : (safeStep2
                        ? ` After ${oppSide}'s ${pvSteps[1].san}, ${safeStep2.san} follows up and ${describeMoveCausalityNatural(safeStep2, { perspectiveSide: me, suppressHang: true }).verbPhrase}.`
                        : ` After ${oppSide}'s ${pvSteps[1].san}, your pieces stay active without leaving loose targets.`))
                : '';
            const extraContrast = alreadySaidBest && !pvFollowNote && !focus.hangsMovedPiece
                ? ` It improves your position without dropping material or creating a new weakness on ${focus.to}.`
                : (alreadySaidBest && !pvFollowNote && focus.hangsMovedPiece
                    ? ` It relies on forcing tactics rather than raw material.`
                    : '');
            return finalizeWhy({
                text: `${whyReason}${pvFollowNote}${extraContrast}`,
                checkedPredicates: focusNat.predicates,
                arrows: baseArrows,
                squares: baseSquares
            });
        }

        // -----------------------------------------------------------------
        // TIER 2: COUNTERFACTUAL_PROOF ("What happens if you don't / play the trap?")
        // -----------------------------------------------------------------
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            const wiTier2 = (samePos && rootTopic === 'WHAT_IF_MOVE') ? parentTurnRecord.whatIfContext : null;
            if (wiTier2 && candInfo?.ok) {
                const isPositiveWi = ['WHAT_IF:BEST', 'WHAT_IF:SOUND', 'WHAT_IF:CLOSE_ALT', 'WHAT_IF:SOUND_PLAYABLE', 'WHAT_IF:PLAYABLE_UNRANKED'].includes(wiTier2.verdict);
                if (isPositiveWi && focus?.ok && candInfo.uci !== focus.uci) {
                    const focusSideNat = describeMoveCausalityNatural(focus, { perspectiveSide: me, suppressHang: true });
                    const drawback = explainDrawbackWhy(wiTier2.diag, candInfo, geom);
                    if (focus.givesMate || (ctx.forcedMateForMe !== null && !candInfo.givesMate)) {
                        const mateText = `Comparing ${candInfo.san} against ${focus.san}: ${focus.san} forces checkmate, whereas ${candInfo.san} gives ${oppSide} extra time to defend.${drawback ? ` On top of that, ${drawback}.` : ''}`;
                        return finalizeWhy({
                            text: mateText,
                            checkedPredicates: [`Side-by-side comparison: ${candInfo.san} vs forcing mate ${focus.san}`, ...(wiTier2.diag?.predicates || [])],
                            arrows: [[candInfo.from, candInfo.to], [focus.from, focus.to]],
                            squares: [candInfo.to, focus.to]
                        });
                    }
                    const narr2 = wiTier2.posNarrative || buildPositionalNarrativeContext({
                        fen: analysisFen,
                        candCausal: candInfo,
                        focusCausal: focus,
                        refutCausal: wiTier2.refutCausal,
                        replyFollowup: wiTier2.replyFollowup,
                        diag: wiTier2.diag,
                        drawbackWhy: drawback,
                        situationCtx,
                        ctx,
                        rawCpLoss: wiTier2.rawCpLoss || 0,
                        verdict: wiTier2.verdict,
                        me,
                        oppSide
                    });
                    const cmpText = realizeArchetypeParagraph(
                        phraseSelector,
                        [`WHY_POS_COMPARE:${narr2.contrastAxis}`],
                        narr2.slots,
                        `Between ${candInfo.san} and ${focus.san}: ${focus.san} ${narr2.slots.bestGoal}${narr2.slots.gapClause}.`,
                        `${seedBase}:wi2cmp`
                    );
                    return finalizeWhy({
                        text: cmpText,
                        checkedPredicates: [`Side-by-side comparison: ${candInfo.san} vs ${focus.san} (${narr2.contrastAxis})`, ...(wiTier2.diag?.predicates || [])],
                        arrows: [[candInfo.from, candInfo.to], [focus.from, focus.to]],
                        squares: [candInfo.to, focus.to]
                    });
                }
                const replyMove2 = wiTier2.refutCausal || null;
                const followup2 = (replyMove2?.ok && wiTier2.replyFollowup?.ok)
                    ? wiTier2.replyFollowup
                    : (replyMove2?.ok ? analyzeReplyFollowup(candInfo.fenAfter, replyMove2, { playerColor: me, candCausal: candInfo, refutPvUci: wiTier2.refutPvUci || [] }) : null);
                if (!isPositiveWi && followup2?.ok && (followup2.kind === 'OVERLOADED_MATE' || followup2.kind === 'OVERLOADED_TACTIC')) {
                    const nextChoice = followup2.declineSan ? ` and play ${followup2.declineSan} instead` : '';
                    return finalizeWhy({
                        text: `One step further after ${oppSide}'s ${replyMove2.san}: if you hold back from ${followup2.recapSan}${nextChoice}, you dodge the immediate knockout tactic, yet ${oppSide} still stays up the piece taken on ${replyMove2.to}. That trade between saving the king and dropping material is why ${candInfo.san} fails.`,
                        checkedPredicates: [`Counterfactual after ${candInfo.san} ${replyMove2.san}: skip ${followup2.recapSan}`],
                        arrows: followup2.punishArrow ? [[replyMove2.from, replyMove2.to], followup2.punishArrow] : [[replyMove2.from, replyMove2.to]],
                        squares: [replyMove2.to]
                    });
                }
                if (replyMove2?.ok) {
                    if (replyMove2.givesMate) {
                        return finalizeWhy({
                            text: `Because ${replyMove2.san} ends the game in checkmate immediately, there is no next turn to recover. Avoiding ${candInfo.san} and stopping the mate threat first is the only way to stay in the game.`,
                            checkedPredicates: [`Checkmate after ${candInfo.san} ${replyMove2.san}: no recovery turn`],
                            arrows: [[candInfo.from, candInfo.to], [replyMove2.from, replyMove2.to]],
                            squares: [candInfo.to, replyMove2.to]
                        });
                    }
                    const pNext = followup2?.playerNextStep || null;
                    const oNext = followup2?.oppStepAfterThat || null;
                    const step = pNext || followup2?.declineStepInfo || null;
                    const isBestWi = wiTier2.verdict === 'WHAT_IF:BEST';
                    let outcomeText;
                    if (isBestWi) {
                        const evalOutcome = (ctx.forcedMateForMe !== null || (ctx.evalCp !== null && ctx.evalCp >= 150))
                            ? 'keeps your winning advantage firmly in hand'
                            : ((ctx.evalCp !== null && ctx.evalCp <= -150)
                                ? 'gives you the toughest practical resistance in a difficult position'
                                : 'keeps your pieces active and your position on track');
                        outcomeText = step
                            ? `One move deeper after ${candInfo.san} ${replyMove2.san}: following up with ${step.san}, ${step.job}, ${evalOutcome}.`
                            : `One move deeper after ${candInfo.san} ${replyMove2.san}: your position ${evalOutcome}.`;
                    } else if (wiTier2.missedForcedMate) {
                        outcomeText = pNext
                            ? `One step past ${candInfo.san} ${replyMove2.san}: ${oppSide} escapes the forced checkmate, leaving you to keep grinding with ${pNext.san}, ${pNext.job}, instead of ending the game now.`
                            : `One step past ${candInfo.san} ${replyMove2.san}: ${oppSide} escapes the forced checkmate and stays alive in the game.`;
                    } else if (pNext && oNext) {
                        outcomeText = `One step deeper after ${candInfo.san} ${replyMove2.san}: even if you continue with ${pNext.san}, ${pNext.job}, ${oppSide} answers with ${oNext.san}, keeping control of the position.`;
                    } else if (['UNDEFENDED_CAPTURE', 'HANG_COLLECTION', 'MATERIAL_WIN_CAPTURE', 'PILEUP_WIN', 'PINNED_DEFENDER'].includes(followup2?.kind)) {
                        const heavyLoss = Math.abs(candInfo.seePawns || 0) >= 6 || (replyMove2.captured === 'q' && (replyMove2.seePawns || 0) >= 5);
                        const clearLoss = Math.abs(candInfo.seePawns || 0) >= 4 || (replyMove2.captured === 'r' && (replyMove2.seePawns || 0) >= 3);
                        const aheadPhrase = heavyLoss ? 'completely winning' : (clearLoss ? 'decisively ahead' : 'cleanly ahead');
                        if (step?.isCheckEvasion) {
                            outcomeText = `One turn past ${candInfo.san} ${replyMove2.san}: because your king is in check, you have to spend your turn on ${step.san}, ${step.job}, instead of recovering the lost material.`;
                        } else if (step) {
                            outcomeText = `One turn past ${candInfo.san} ${replyMove2.san}: you have no way to win the lost material back right away, and regrouping with a move like ${step.san} leaves ${oppSide} ${aheadPhrase}.`;
                        } else {
                            outcomeText = `One turn past ${candInfo.san} ${replyMove2.san}: you have no tactical counter to win the material back, leaving ${oppSide} ${aheadPhrase}.`;
                        }
                    } else if (followup2?.kind === 'EVEN_RECAPTURE') {
                        const primaryTrade = followup2?.tradeConsequences?.primaryPhrase ? ` because ${replyMove2.san} ${followup2.tradeConsequences.primaryPhrase}` : '';
                        outcomeText = step
                            ? `One step past the ${candInfo.san} ${replyMove2.san} trade: continuing with ${step.san}, ${step.job}, still leaves ${oppSide} with the cleaner piece activity${primaryTrade}.`
                            : `One step past the ${candInfo.san} ${replyMove2.san} trade: ${oppSide} comes out of the exchange with the smoother piece activity and structure${primaryTrade}.`;
                    } else if (step?.isCheckEvasion) {
                        outcomeText = `One turn deeper after ${candInfo.san} ${replyMove2.san}: because of the check, you must answer with ${step.san}, ${step.job}, handing ${oppSide} the next free move to press the advantage.`;
                    } else if (step) {
                        outcomeText = `One turn deeper after ${candInfo.san} ${replyMove2.san}: answering with ${step.san}, ${step.job}, still leaves ${oppSide} holding the initiative and dictating the pace.`;
                    } else {
                        outcomeText = `One turn deeper after ${candInfo.san} ${replyMove2.san}: ${oppSide} keeps the initiative and forces you to defend rather than run your own plan.`;
                    }
                    return finalizeWhy({
                        text: outcomeText,
                        checkedPredicates: [`Post-reply comparison after ${candInfo.san} ${replyMove2.san}`],
                        arrows: [[candInfo.from, candInfo.to], [replyMove2.from, replyMove2.to]],
                        squares: [candInfo.to, replyMove2.to]
                    });
                }
            }
            // Find the single most instructive alternative/tempting blunder to prove why the main idea matters!
            const rankedTempt = rankMovesByHumanTemptation(analysisFen) || [];
            let altMove = null;
            let altReason = '';
            let punishThreat = null;

            const tryCandidates = [
                candInfo?.uci !== focus.uci ? candInfo : null,
                atlas?.humanTrapUci && atlas.humanTrapUci !== focus.uci ? analyzeMoveCausality(analysisFen, atlas.humanTrapUci, { playerColor: me }) : null,
                secondLine && secondLine.uci !== focus.uci ? analyzeMoveCausality(analysisFen, secondLine.uci, { playerColor: me }) : null,
                ...rankedTempt
                    .filter(m => m.uci !== focus.uci && (m.captured || m.piece !== 'k'))
                    .slice(0, 6)
                    .map(m => analyzeMoveCausality(analysisFen, m.uci, { playerColor: me }))
            ].filter(m => m?.ok && m.uci !== focus.uci);

            // Prefer a tempting capture or move that actually gets refuted by mate/material loss!
            let fallback1PtAlt = null;
            for (const cand of tryCandidates) {
                const aft = evaluateImmediateThreats(cand.fenAfter, me);
                const topPun = aft.threats?.[0];
                if (topPun && (topPun.kind === 'BACK_RANK_MATE_NET' || topPun.kind === 'MATE_IN_ONE' || topPun.kind === 'FORCED_MATE_NET')) {
                    altMove = cand;
                    punishThreat = topPun;
                    altReason = `allows ${oppSide}'s ${topPun.san} checkmate${topPun.sampleMateLineSans?.length >= 2 ? ` (${topPun.sampleMateLineSans.join(' ')})` : ''}`;
                    break;
                }
                // Only flag as "drops your piece" when SEE is STRICTLY negative (never on equal trades like Bxg6 fxg6 or Bxc3+ bxc3!)
                if (cand.hangsMovedPiece && cand.seePawns < 0 && (cand.hangsMovedPiece.netLossPawns || 0) >= 2 && !altMove) {
                    altMove = cand;
                    altReason = cand.captured
                        ? `trades into a net loss of ${Math.abs(cand.seePawns)} ${Math.abs(cand.seePawns) === 1 ? 'point' : 'points'} after ${cand.hangsMovedPiece.recaptureSan}`
                        : `drops your ${cand.pieceName} on ${cand.to} to ${cand.hangsMovedPiece.recaptureSan}`;
                }
                if (topPun && topPun.kind === 'WINNING_CAPTURE' && topPun.seeGain >= 2 && !(cand.captured && topPun.to === cand.to && cand.seePawns >= 0) && !altMove) {
                    altMove = cand;
                    punishThreat = topPun;
                    altReason = `runs into ${oppSide}'s ${topPun.san}, winning your ${topPun.targetPiece} on ${topPun.targetSq}`;
                }
                if (topPun && topPun.kind === 'WINNING_CAPTURE' && topPun.seeGain === 1 && !(cand.captured && topPun.to === cand.to && cand.seePawns >= 0) && !fallback1PtAlt) {
                    fallback1PtAlt = {
                        cand,
                        topPun,
                        reason: `runs into ${oppSide}'s ${topPun.san}, winning your ${topPun.targetPiece} on ${topPun.targetSq}`
                    };
                }
            }
            if (!altMove && fallback1PtAlt) {
                altMove = fallback1PtAlt.cand;
                punishThreat = fallback1PtAlt.topPun;
                altReason = fallback1PtAlt.reason;
            }
            if (!altMove && analysisBoard.moves().length === 1) {
                return finalizeWhy({
                    text: `${focus.san} is the only legal move on the board here: every other square is either blocked, leaves your king in check, or gives up a legal requirement, so there is no alternative to compare.`,
                    checkedPredicates: [`1 legal move (${focus.san}) verified on board`],
                    arrows: baseArrows,
                    squares: baseSquares
                });
            }
            if (!altMove && tryCandidates[0]) {
                altMove = tryCandidates[0];
                const altNat = describeMoveCausalityNatural(altMove, { perspectiveSide: me, suppressHang: true });
                const isEqualTrade = Boolean(altMove.captured && altMove.seePawns === 0);
                if (altMove.isCheckEvasion) {
                    altReason = `${altNat.verbPhrase}, leaving your side with a less active setup than ${focus.san}`;
                } else if (isEqualTrade) {
                    altReason = `trades evenly on ${altMove.to}, which releases tension without gaining as much as ${focus.san}`;
                } else if (ctx.hasEngineEval && secondLine && altMove.uci === secondLine.uci && Number.isFinite(bestLine?.cp) && Number.isFinite(secondLine.cp)) {
                    const isMateGap = bestLine?.mate !== null
                        || secondLine?.mate !== null
                        || Math.abs(bestLine?.cp || 0) >= 9000
                        || Math.abs(secondLine?.cp || 0) >= 9000;
                    if (isMateGap) {
                        altReason = (bestLine?.mate > 0 || (bestLine?.cp || 0) >= 9000)
                            ? `${altNat.verbPhrase}, giving up the forced checkmate that ${focus.san} delivers`
                            : `${altNat.verbPhrase}, losing the decisive advantage that ${focus.san} keeps`;
                    } else {
                        const gap = (bestLine.cp - secondLine.cp) / 100;
                        altReason = gap >= 0.45
                            ? `${altNat.verbPhrase}, trailing ${focus.san} by about ${gap.toFixed(1)} pawns`
                            : `${altNat.verbPhrase}, which is playable too, though slightly less accurate than ${focus.san}`;
                    }
                } else {
                    altReason = `${altNat.verbPhrase}, which gives up some of the pressure or flexibility compared to ${focus.san}`;
                }
            }

            if (altMove) {
                const isCloseAlt = /playable too/i.test(altReason);
                const cfCloser = isCloseAlt
                    ? `Both moves work, so pick the one that fits your plan best.`
                    : phraseSelector.pick('WHY:CF_CLOSER', [
                        `That concrete reply is why ${focus.san} earns priority.`,
                        `${focus.san} sidesteps that whole problem.`,
                        `Seeing ${altMove.san} run into trouble makes ${focus.san} much clearer.`,
                        `That is why ${focus.san} comes ahead of ${altMove.san}.`
                    ], { seedKey: seedBase });
                const text = withheldDest
                    ? `Test what happens if you play a tempting side move like ${altMove.san} instead: it ${altReason}. That is why keeping your focus on your ${focus.pieceName} on ${focus.from} comes first.`
                    : `What happens if you ignore ${focus.san} and play ${altMove.san} instead? ${altMove.san} ${altReason}. ${cfCloser}`;
                const arrows = [];
                if (!withheldDest) arrows.push([focus.from, focus.to]);
                arrows.push([altMove.from, altMove.to]);
                if (punishThreat) arrows.push([punishThreat.from, punishThreat.to]);
                return finalizeWhy({
                    text,
                    checkedPredicates: [
                        `Counterfactual tested: ${altMove.san} ${altReason}`,
                        ...(punishThreat ? [`Verified refutation: ${oppSide} ${punishThreat.san}`] : [])
                    ],
                    arrows,
                    squares: [altMove.to, ...(punishThreat ? [punishThreat.to] : [])],
                    variationUcis: punishThreat ? [altMove.uci, `${punishThreat.from}${punishThreat.to}`] : [altMove.uci]
                });
            }
        }

        // -----------------------------------------------------------------
        // TIER 3: BOARD_GEOMETRY (Exact squares, pawn prison, pins, files)
        // -----------------------------------------------------------------
        if (activeTier === 'BOARD_GEOMETRY') {
            const parts = [];
            const preds = [];
            const sqs = [];
            let candFileDescribed = '';
            const geomSeedKey = `${seedBase}:${candInfo?.uci || focus?.uci || ''}`;
            const pushGeom = (bucket, slots, fallback) => {
                const idx = parts.length + 1;
                parts.push(realizeArchetypeParagraph(phraseSelector, [bucket], slots, fallback, `${geomSeedKey}:geom${idx}`));
            };
            const ordOf = r => `${r}${r === 1 ? 'st' : (r === 2 ? 'nd' : (r === 3 ? 'rd' : 'th'))}`;
            const hasHeavyPieces = (geom.totalRooks || 0) + (geom.totalQueens || 0) > 0;
            const hasRooks = (geom.totalRooks || 0) > 0;
            const wi3 = (rootTopic === 'WHAT_IF_MOVE' && samePos) ? parentTurnRecord?.whatIfContext : null;
            const isEvenRecapTrade = Boolean(candInfo?.captured && (candInfo.seePawns === 0 || wi3?.replyFollowup?.kind === 'EVEN_RECAPTURE'));

            if (rootTopic === 'WHAT_IF_MOVE' && candInfo?.ok) {
                if (candInfo.givesMate) {
                    pushGeom('WHY_GEOM:MATE_NET', {
                        from: candInfo.from,
                        to: candInfo.to,
                        san: candInfo.san,
                        oppSide
                    }, `From ${candInfo.from} to ${candInfo.to}, ${candInfo.san} cuts off every remaining flight square around ${oppSide}'s king.`);
                    preds.push(`Checkmate geometry verified: ${candInfo.san}`);
                    sqs.push(candInfo.from, candInfo.to);
                } else if (wi3?.diag?.blockedOwnPieces?.[0]) {
                    const b0 = wi3.diag.blockedOwnPieces[0];
                    pushGeom('WHY_GEOM:BLOCKS_OWN_SLIDER', {
                        san: candInfo.san,
                        pieceName: candInfo.pieceName,
                        to: candInfo.to,
                        blockedPiece: b0.pieceName,
                        blockedSq: b0.sq,
                        prevMoves: String(b0.prevMoves),
                        nextMoves: String(b0.nextMoves)
                    }, `With ${candInfo.san}, your ${candInfo.pieceName} on ${candInfo.to} steps onto the ray of your ${b0.pieceName} on ${b0.sq}, cutting its reach from ${b0.prevMoves} to ${b0.nextMoves} squares.`);
                    preds.push(`Candidate ${candInfo.san} blocks ${b0.pieceName}@${b0.sq}`);
                    sqs.push(candInfo.to, b0.sq);
                } else if (candInfo.unblockedSliders?.[0]) {
                    const u0 = candInfo.unblockedSliders[0];
                    pushGeom('WHY_GEOM:UNBLOCKS_SLIDER', {
                        san: candInfo.san,
                        from: candInfo.from,
                        line: u0.line,
                        sliderPiece: u0.sliderPiece,
                        sliderSq: u0.sliderSq
                    }, `Moving from ${candInfo.from} with ${candInfo.san} opens the ${u0.line} for your ${u0.sliderPiece} on ${u0.sliderSq}.`);
                    preds.push(`Candidate ${candInfo.san} opens ${u0.line} for ${u0.sliderPiece}@${u0.sliderSq}`);
                    sqs.push(candInfo.from, u0.sliderSq);
                } else if (geom.candMobilityDelta && geom.candMobilityDelta.diff !== 0 && !candInfo.castlesKing && !isEvenRecapTrade) {
                    const cm = geom.candMobilityDelta;
                    const bucket = cm.diff > 0 ? 'WHY_GEOM:MOBILITY_EXPAND' : 'WHY_GEOM:MOBILITY_SHRINK';
                    const dirVerb = cm.diff > 0 ? 'expands' : 'shrinks';
                    pushGeom(bucket, {
                        san: candInfo.san,
                        pieceName: cm.pieceName,
                        from: candInfo.from,
                        to: candInfo.to,
                        beforeSq: String(cm.beforeSquares),
                        afterSq: String(cm.afterSquares)
                    }, `Looking at piece geometry for ${candInfo.san}, moving from ${candInfo.from} to ${candInfo.to} ${dirVerb} your ${cm.pieceName}'s reach from ${cm.beforeSquares} to ${cm.afterSquares} squares.`);
                    preds.push(`Candidate mobility: ${cm.beforeSquares} -> ${cm.afterSquares} squares`);
                    sqs.push(candInfo.from, candInfo.to);
                } else if (candInfo.rookFileAction?.file) {
                    candFileDescribed = candInfo.rookFileAction.file;
                    pushGeom('WHY_GEOM:ROOK_FILE_ALIGN', {
                        san: candInfo.san,
                        file: candInfo.rookFileAction.file
                    }, `${candInfo.san} aligns your rook with the ${candInfo.rookFileAction.file}-file.`);
                    preds.push(`Candidate ${candInfo.san} aligns rook on ${candInfo.rookFileAction.file}-file`);
                    sqs.push(candInfo.to);
                } else if (candInfo.to && candInfo.piece === 'p') {
                    const f = candInfo.to[0];
                    candFileDescribed = f;
                    const filePawns = allPieces.filter(p => p.type === 'p' && p.sq[0] === f);
                    const myFP = filePawns.filter(p => p.color === me).length;
                    const oppFP = filePawns.filter(p => p.color === opp).length;
                    const fileState = (myFP === 0 && oppFP === 0)
                        ? 'completely open'
                        : (myFP === 0 ? 'half-open for your pieces' : (oppFP === 0 ? `half-open for ${oppSide}` : 'blocked by pawns from both sides'));
                    const toFi = 'abcdefgh'.indexOf(f);
                    const fwdRank = Number(candInfo.to[1]) + (me === 'w' ? 1 : -1);
                    const diagCtrl = [];
                    if (fwdRank >= 1 && fwdRank <= 8) {
                        if (toFi > 0) diagCtrl.push(`${'abcdefgh'[toFi - 1]}${fwdRank}`);
                        if (toFi < 7) diagCtrl.push(`${'abcdefgh'[toFi + 1]}${fwdRank}`);
                    }
                    const controlSquares = diagCtrl.length > 0 ? diagCtrl.join(' and ') : 'the squares ahead';
                    pushGeom('WHY_GEOM:PAWN_LANDING', {
                        san: candInfo.san,
                        to: candInfo.to,
                        file: f,
                        controlSquares,
                        fileState
                    }, `${candInfo.san} lands on ${candInfo.to} to guard ${controlSquares}, while the ${f}-file is ${fileState}.`);
                    preds.push(`Candidate ${candInfo.san} lands on ${candInfo.to}, controls ${controlSquares} (${f}-file ${fileState})`);
                    sqs.push(candInfo.to);
                } else if (candInfo.to && !isEvenRecapTrade) {
                    const f = candInfo.to[0];
                    candFileDescribed = f;
                    const filePawns = allPieces.filter(p => p.type === 'p' && p.sq[0] === f);
                    const myFP = filePawns.filter(p => p.color === me).length;
                    const oppFP = filePawns.filter(p => p.color === opp).length;
                    const fileState = (myFP === 0 && oppFP === 0)
                        ? 'completely open'
                        : (myFP === 0 ? 'half-open for your pieces' : (oppFP === 0 ? `half-open for ${oppSide}` : 'blocked by pawns from both sides'));
                    parts.push(`Around ${candInfo.san}'s landing square on ${candInfo.to}, the ${f}-file is ${fileState}.`);
                    preds.push(`Candidate ${candInfo.san} lands on ${candInfo.to} (${f}-file ${fileState})`);
                    sqs.push(candInfo.to);
                }
            }
            if (geom.myBackRankJail?.isBackRankTrapped) {
                const shList = geom.myBackRankJail.blockingShelterSquares;
                const shBoard = safeChess(analysisFen);
                const allPawns = shBoard && shList.every(sq => shBoard.get(sq)?.type === 'p');
                const shelterKind = allPawns ? 'pawns' : 'pieces';
                const shelterList = shList.length > 1 ? `${shList.slice(0, -1).join(', ')}, and ${shList.at(-1)}` : shList.join('');
                const homeLabel = me === 'w' ? '1st rank' : '8th rank';
                const escLabel = me === 'w' ? '2nd rank' : '7th rank';
                pushGeom('WHY_GEOM:BACK_RANK_JAIL', {
                    myKingSq: geom.myKingSq,
                    shelterKind,
                    shelterList,
                    escLabel,
                    homeLabel
                }, `Look at the squares around your king on ${geom.myKingSq}: your own ${shelterKind} on ${shelterList} block every escape square onto the ${escLabel}, trapping your king on the ${homeLabel}.`);
                preds.push(`Back-rank corridor verified: ${geom.myKingSq} blocked by ${shList.join(', ')}`);
                sqs.push(geom.myKingSq, ...shList);
            }
            if (geom.activePin && !parts.length) {
                const p = geom.activePin;
                const pinKind = p.behindPiece === 'king' ? 'an absolute pin (moving it is illegal)' : `a relative pin (moving it exposes the ${p.behindPiece} on ${p.behindSq})`;
                pushGeom('WHY_GEOM:ACTIVE_PIN', {
                    pinnerPiece: p.pinnerPiece,
                    pinnerSq: p.pinnerSq,
                    pinnedPiece: p.pinnedPiece,
                    pinnedSq: p.pinnedSq,
                    behindPiece: p.behindPiece,
                    behindSq: p.behindSq,
                    pinKind
                }, `There is a collinear alignment along the ray from ${p.pinnerPiece} on ${p.pinnerSq} through ${p.pinnedPiece} on ${p.pinnedSq} to ${p.behindPiece} on ${p.behindSq}. That creates ${pinKind}.`);
                preds.push(`Pin ray verified: ${p.pinnerSq} -> ${p.pinnedSq} -> ${p.behindSq}`);
                sqs.push(p.pinnerSq, p.pinnedSq, p.behindSq);
            }
            if (focus.directFork && !parts.length) {
                const fromOrSq = withheldDest ? 'its active square' : focus.to;
                const targetList = focus.directFork.targets.map(t => `${t.pieceName} on ${t.sq}`).join(' and ');
                pushGeom('WHY_GEOM:DOUBLE_ATTACK', {
                    fromOrSq,
                    pieceName: focus.pieceName,
                    targetList
                }, `From ${fromOrSq}, the attacking ${focus.pieceName} hits two separate lines at once: ${targetList}. Because the opponent can only move one piece per turn, both cannot escape together.`);
                preds.push(`Double-attack geometry verified against ${targetList}`);
                sqs.push(...focus.directFork.targets.map(t => t.sq));
            }
            if (geom.keyFileInfo && geom.keyFileInfo.state !== 'closed' && geom.keyFileInfo.file !== candFileDescribed && parts.length < 2) {
                const kf = geom.keyFileInfo;
                if (kf.state === 'open') {
                    const openBenefit = hasHeavyPieces
                        ? 'letting rooks and queens slide from one end of the board to the other without obstruction'
                        : 'clearing the way for your king to cross the board in this endgame';
                    pushGeom('WHY_GEOM:FILE_OPEN', { file: kf.file, openBenefit }, `The ${kf.file}-file has zero pawns left, ${openBenefit}.`);
                } else if (kf.state === 'half-open for you') {
                    const targetPawns = kf.oppFilePawns.join(', ');
                    pushGeom('WHY_GEOM:FILE_HALF_OPEN_ME', { file: kf.file, oppSide, targetPawns }, `The ${kf.file}-file is half-open for you, putting ${oppSide}'s pawns (${targetPawns}) in plain view down the file.`);
                } else {
                    const myPawns = kf.myFilePawns.join(', ');
                    pushGeom('WHY_GEOM:FILE_HALF_OPEN_OPP', { file: kf.file, oppSide, myPawns }, `The ${kf.file}-file is half-open for ${oppSide}, leaving your pawn structure (${myPawns}) facing vertical pressure down the lane.`);
                }
                preds.push(`File ${kf.file} geometry: ${kf.state}`);
            }
            if (geom.outpostGeometry && geom.outpostGeometry.isOutpostHole && !geom.myBackRankJail?.isBackRankTrapped && parts.length < 2) {
                const adjFiles = geom.outpostGeometry.adjFiles.join('- and ');
                const outpostSq = withheldDest ? 'that key square' : geom.outpostGeometry.sq;
                pushGeom('WHY_GEOM:OUTPOST_HOLE', { adjFiles, oppSide, outpostSq }, `Checking the adjacent ${adjFiles}-files, ${oppSide} has no pawns left able to attack ${outpostSq}.`);
                preds.push(`Adjacent files ${geom.outpostGeometry.adjFiles.join(', ')} clear of ${oppSide} pawn kickers`);
            }
            if (geom.rookConnectivity?.totalMyRooks >= 2 && parts.length < 2) {
                const rc = geom.rookConnectivity;
                if (rc.connected && rc.rank) {
                    pushGeom('WHY_GEOM:ROOKS_CONNECTED', {
                        rookA: rc.rookSquares[0],
                        rookB: rc.rookSquares[1],
                        rankOrd: ordOf(rc.rank)
                    }, `Your rooks on ${rc.rookSquares[0]} and ${rc.rookSquares[1]} are connected along the ${ordOf(rc.rank)} rank, defending each other and ready to double on whichever file opens.`);
                    preds.push(`Connected rooks: ${rc.rookSquares[0]} <-> ${rc.rookSquares[1]}`);
                    sqs.push(...rc.rookSquares);
                } else if (rc.blockersBetween?.length && rc.rank) {
                    const blk = rc.blockersBetween[0];
                    pushGeom('WHY_GEOM:ROOKS_BLOCKED', {
                        rookA: rc.rookSquares[0],
                        rookB: rc.rookSquares[1],
                        rankOrd: ordOf(rc.rank),
                        blockerPiece: blk.pieceName,
                        blockerSq: blk.sq
                    }, `Along the ${ordOf(rc.rank)} rank, your ${blk.pieceName} on ${blk.sq} sits between your rooks on ${rc.rookSquares[0]} and ${rc.rookSquares[1]}, keeping them disconnected until that lane clears.`);
                    preds.push(`Rook line blocked by ${blk.pieceName}@${blk.sq} between ${rc.rookSquares[0]} and ${rc.rookSquares[1]}`);
                    sqs.push(blk.sq, ...rc.rookSquares);
                }
            }
            if (geom.pawnStructure && parts.length < 2) {
                const ps = geom.pawnStructure;
                if (ps.lockedCenterPairs.length > 0) {
                    const pairStr = ps.lockedCenterPairs.slice(0, 2).map(p => `${p.mySq}/${p.oppSq}`).join(' and ');
                    pushGeom('WHY_GEOM:LOCKED_CENTER', { pairStr }, `The central pawns are locked on ${pairStr}, which slows straight central attacks and pushes the main fight onto the flanks.`);
                    preds.push(`Locked center pawns: ${pairStr}`);
                } else if (ps.queensideCount.my !== ps.queensideCount.opp && (ps.queensideCount.my + ps.queensideCount.opp) >= 3) {
                    const sideLbl = ps.queensideCount.my < ps.queensideCount.opp ? 'minority' : 'majority';
                    pushGeom('WHY_GEOM:WING_MAJORITY', {
                        myCount: String(ps.queensideCount.my),
                        myPawns: ps.myQueensidePawns.join(', '),
                        oppSide,
                        oppCount: String(ps.queensideCount.opp),
                        oppPawns: ps.oppQueensidePawns.join(', '),
                        sideLbl
                    }, `On the queenside you hold ${ps.queensideCount.my} (${ps.myQueensidePawns.join(', ')}) against ${oppSide}'s ${ps.queensideCount.opp} (${ps.oppQueensidePawns.join(', ')}), creating a pawn ${sideLbl} battle.`);
                    preds.push(`Queenside pawn count: ${mySide} ${ps.queensideCount.my} vs ${oppSide} ${ps.queensideCount.opp}`);
                }
            }
            if (geom.bishopColorHarmony?.some(b => b.isBlockedByOwnPawns) && parts.length < 2) {
                const badB = geom.bishopColorHarmony.find(b => b.isBlockedByOwnPawns);
                pushGeom('WHY_GEOM:BAD_BISHOP', {
                    bishopSq: badB.sq,
                    colorName: badB.colorName,
                    sameCount: String(badB.sameColorPawns)
                }, `Your bishop on ${badB.sq} sits on ${badB.colorName} squares while ${badB.sameColorPawns} of your pawns occupy that same color, cutting down its open diagonals.`);
                preds.push(`Bishop@${badB.sq} restricted by ${badB.sameColorPawns} own ${badB.colorName}-square pawns`);
                sqs.push(badB.sq);
            }
            if (geom.keyFileInfo && geom.keyFileInfo.state === 'closed' && geom.keyFileInfo.file !== candFileDescribed && parts.length < 2) {
                const kf = geom.keyFileInfo;
                const allPawns = [...kf.myFilePawns, ...kf.oppFilePawns].join(', ');
                const closedImpact = hasRooks
                    ? 'keeping rooks quiet on that lane until a pawn break clears it'
                    : 'forcing both sides to look toward flank breaks and king maneuvers instead';
                pushGeom('WHY_GEOM:FILE_CLOSED', { file: kf.file, allPawns, closedImpact }, `The ${kf.file}-file holds pawns from both sides (${allPawns}), ${closedImpact}.`);
                preds.push(`File ${kf.file} geometry: ${kf.state}`);
            }
            if (!parts.length) {
                const cc = geom.centerControl || { myCount: 0, oppCount: 0, mySquares: [], oppSquares: [] };
                pushGeom('WHY_GEOM:CENTER_TERRITORY', {
                    myCount: String(cc.myCount),
                    oppSide,
                    oppCount: String(cc.oppCount),
                    myKingSq: geom.myKingSq,
                    oppKingSq: geom.oppKingSq
                }, `Zooming out to the center (d4, e4, d5, e5), you control ${cc.myCount} of the 4 central squares while ${oppSide} controls ${cc.oppCount}, with kings on ${geom.myKingSq} and ${geom.oppKingSq}.`);
                preds.push(`Center control: ${mySide} ${cc.myCount}/4 vs ${oppSide} ${cc.oppCount}/4`);
            }
            return finalizeWhy({
                text: parts.slice(0, 2).join(' '),
                checkedPredicates: preds,
                squares: sqs.slice(0, 5),
                arrows: baseArrows
            });
        }

        // -----------------------------------------------------------------
        // TIER 4: MASTER_PRINCIPLE (Curated move-and-board-aware chess rule)
        // -----------------------------------------------------------------
        if (activeTier === 'MASTER_PRINCIPLE') {
            const matCountSide = s => allPieces.filter(p => p.color === s && p.type !== 'k').reduce((sum, p) => sum + (PIECE_VALUES[p.type] || 0), 0);
            const matDiff = matCountSide(me) - matCountSide(opp);
            const curatedHit = lookupPrincipleForPosition(analysisFen, {
                playerColor: me,
                focusMove: focus,
                candidateMove: candInfo,
                candidateDiag: (samePos && parentTurnRecord?.whatIfContext?.diag) || null,
                threatMove: threatInfo,
                worstPiece: samePos ? parentTurnRecord.worstPieceInfo : null,
                isEndgame: ctx.isEndgame,
                isPureKingPawn: ctx.isPureKingPawn,
                forcedMateForMe: ctx.forcedMateForMe,
                matDiff,
                rootTopic,
                topicMeta: extractTopicMetaForPrinciple(rootTopic, samePos ? parentTurnRecord : null),
                zwischenzugInfo: samePos ? parentTurnRecord?.zwischenzugInfo || null : null,
                tacticalWitness: samePos ? parentTurnRecord?.tacticalWitness || null : null,
                trajectory: samePos ? parentTurnRecord?.trajectory || null : null,
                crossBoardInfo: samePos ? parentTurnRecord?.crossBoardInfo || null : null,
                tensionReleaseInfo: samePos ? parentTurnRecord?.tensionReleaseInfo || null : null,
                theoreticalEndgame: samePos ? parentTurnRecord?.endgameInfo?.theoreticalEndgame || null : null,
                seedKey: `${seedBase}:p${whyStreak}`
            });
            if (curatedHit?.guidance) {
                return finalizeWhy({
                    text: `${curatedHit.title}: ${curatedHit.guidance}`,
                    checkedPredicates: [`Curated principle matched: ${curatedHit.title} (${curatedHit.category})`],
                    squares: curatedHit.category === 'BACK_RANK_SAFETY'
                        ? [geom.myKingSq, ...(geom.myBackRankJail?.blockingShelterSquares || [])].filter(Boolean)
                        : [],
                    arrows: baseArrows
                });
            }
            const vaultPrin = retrieveBookGuidance(analysisFen, me)?.principle;
            if (vaultPrin?.guidance && vaultPrin.playerFacing !== false) {
                return finalizeWhy({
                    text: `${vaultPrin.title}: ${vaultPrin.guidance}`,
                    checkedPredicates: [`Vault archetype principle matched: ${vaultPrin.title}`],
                    arrows: baseArrows
                });
            }
            const fallbackRule = ctx.isEndgame
                ? 'In endgames, activate your king toward the center and back your passed pawns.'
                : 'Scan opponent checks and captures before quiet moves, then improve your least active piece toward the center.';
            return finalizeWhy({
                text: `Safety and activity first: ${fallbackRule}`,
                checkedPredicates: ['Core principle applied: forcing moves before quiet plans'],
                arrows: baseArrows
            });
        }

        // -----------------------------------------------------------------
        // TIER 5: CORE_MECHANICS_MATH (First-Principles Rules, Points & Escape Math)
        // -----------------------------------------------------------------
        if (activeTier === 'CORE_MECHANICS_MATH') {
            const parts = [];
            const preds = [];
            const hasRealMateOrCheck = Boolean(
                geom.inCheckNow
                || focus.isCheckEvasion
                || focus.parriesMate
                || threatInfo?.kind === 'MATE_IN_ONE'
                || threatInfo?.kind === 'BACK_RANK_MATE_NET'
                || threatInfo?.kind === 'FORCED_MATE_NET'
            );
            if (hasRealMateOrCheck) {
                const openSq = (geom.kingEscapeAudit || []).filter(s => s.isOpen).map(s => s.sq);
                const ownItems = (geom.kingEscapeAudit || []).filter(s => s.blockedByOwn);
                const coveredSq = (geom.kingEscapeAudit || []).filter(s => !s.blockedByOwn && s.coveredByOpp).map(s => s.sq);
                const alreadyExplainedCheckRule = Boolean(geom.inCheckNow && explainedSet.has('MASTER_PRINCIPLE'));
                if (!alreadyExplainedCheckRule) {
                    parts.push(`Breaking check down to chess's core rules, there are only three legal ways to escape check: capture the checking piece, block the path between a sliding attacker and your king, or move your king to an unattacked square.`);
                }
                if (ownItems.length || coveredSq.length) {
                    const allSamePawn = ownItems.length > 0 && ownItems.every(s => s.blockedByOwn === 'pawn');
                    const blockedDesc = ownItems.length
                        ? (allSamePawn
                            ? `your pawns on ${fmtList(ownItems.slice(0, 3).map(s => s.sq))}`
                            : fmtList(ownItems.slice(0, 3).map(s => `your ${s.blockedByOwn} on ${s.sq}`)))
                        : '';
                    const coveredClause = coveredSq.length
                        ? `, while ${fmtList(coveredSq)} ${coveredSq.length === 1 ? 'is' : 'are'} covered by enemy fire`
                        : '';
                    const openClause = openSq.length ? `only ${fmtList(openSq)}` : 'no safe adjacent squares';
                    if (ownItems.length) {
                        parts.push(`Around your king on ${geom.myKingSq}, ${blockedDesc} block those escape squares${coveredClause}, leaving ${openClause} open right now.`);
                    } else {
                        parts.push(`Around your king on ${geom.myKingSq}, ${fmtList(coveredSq)} ${coveredSq.length === 1 ? 'is' : 'are'} covered by enemy fire, leaving ${openClause} open right now.`);
                    }
                }
                preds.push(`King escape square audit completed around ${geom.myKingSq}`);
            }
            if (geom.exchangeMath && geom.exchangeMath.occupant && (geom.exchangeMath.myAttackers.length || geom.exchangeMath.oppAttackers.length)) {
                const ex = geom.exchangeMath;
                const fmtAtk = a => (a.value === null || a.type === 'k') ? a.name : `${a.name} (${a.value})`;
                const occLabel = ex.occupant.value === null ? ex.occupant.name : `${ex.occupant.name} (worth ${ex.occupant.value})`;
                const myList = ex.myAttackers.map(fmtAtk).join(', ') || 'none';
                const oppList = ex.oppAttackers.map(fmtAtk).join(', ') || 'none';
                parts.push(`Using standard piece values (pawn 1, knight 3, bishop 3, rook 5, queen 9), look at the trade math on ${withheldDest ? 'the contested square' : ex.sq} (${occLabel}): your attackers/defenders are ${myList}; ${oppSide}'s are ${oppList}. Trades are counted lowest value first to see who comes out ahead in points.`);
                preds.push(`Exchange arithmetic verified on ${ex.sq}`);
            }
            if (geom.mobilityDelta && geom.mobilityDelta.diff >= 1 && parts.length < 2) {
                const md = geom.mobilityDelta;
                parts.push(`At the simplest level, a piece only helps if it has open squares. Moving your ${md.pieceName} expands its raw legal reach from ${md.beforeSquares} squares on ${md.from} to ${md.afterSquares} squares ${withheldDest ? 'on its next square' : `on ${md.to}`}.`);
                preds.push(`Mobility count: ${md.beforeSquares} -> ${md.afterSquares} squares`);
            }
            if (rootTopic === 'WHAT_IF_MOVE' && geom.candMobilityDelta && geom.candMobilityDelta.diff !== 0 && parts.length < 2) {
                const cm = geom.candMobilityDelta;
                const dirVerb = cm.diff > 0 ? 'expands' : 'shrinks';
                parts.push(`Counting legal squares for ${candInfo.san}, your ${cm.pieceName}'s reach ${dirVerb} from ${cm.beforeSquares} squares on ${cm.from} to ${cm.afterSquares} squares on ${cm.to}.`);
                preds.push(`Candidate mobility: ${cm.beforeSquares} -> ${cm.afterSquares} squares`);
            }
            if (!parts.length) {
                const mt = geom.materialTally || { myMat: 0, oppMat: 0 };
                const cc = geom.centerControl || { myCount: 0, oppCount: 0 };
                const gap = Math.abs(mt.myMat - mt.oppMat);
                const pureKP = listPieces(board).every(p => p.type === 'k' || p.type === 'p');
                const gapNote = gap >= 3
                    ? `With a ${gap}-point material gap, converting cleanly without giving back material matters most.`
                    : (pureKP
                        ? `With only kings and pawns left, king positioning and promotion squares decide the game.`
                        : `When points are close, square control and piece teamwork decide the game.`);
                const centerNote = (cc.myCount > 0 || cc.oppCount > 0)
                    ? `, and you contest ${cc.myCount} of the 4 central squares compared to ${oppSide}'s ${cc.oppCount}`
                    : '';
                parts.push(`Counting standard piece values (pawn 1, knight 3, bishop 3, rook 5, queen 9), material sits at ${mySide} ${mt.myMat} vs ${oppSide} ${mt.oppMat}${centerNote}. ${gapNote}`);
                preds.push(`Material ${mySide} ${mt.myMat} vs ${oppSide} ${mt.oppMat}; center ${cc.myCount} vs ${cc.oppCount}`);
            }
            return finalizeWhy({
                text: parts.slice(0, 2).join(' '),
                checkedPredicates: preds,
                squares: [geom.myKingSq, geom.exchangeMath?.sq].filter(Boolean).slice(0, 3)
            });
        }

        // -----------------------------------------------------------------
        // TIER 6+: FIRST_PRINCIPLES_CCT (Checks, Captures, Threats + Lesson Pointer)
        // -----------------------------------------------------------------
        const c = geom.cctCounts || { totalLegal: 0, checks: 0, captures: 0, sampleChecks: [], sampleCaptures: [] };
        const sampleCheckStr = c.sampleChecks.length ? ` (like ${c.sampleChecks.join(', ')})` : '';
        const sampleCapStr = c.sampleCaptures.length ? ` (like ${c.sampleCaptures.join(', ')})` : '';
        const demoNote = geom.matchingConceptDemoTitle
            ? ` To drill this exact mechanic on a minimal board, open "Concept lessons" and pick "${geom.matchingConceptDemoTitle}".`
            : '';
        const cctOpeners = [
            `Here is the simplest calculation habit that works on any chess board, called Checks, Captures, Threats.`,
            `A reliable checklist on every turn is to scan forcing moves before quiet ones.`,
            `When a position gets confusing, ask one question first: which moves force your opponent to react?`,
            `Every strong plan still starts with the same quick check of legal forcing options.`
        ];
        const opener = cctOpeners[(whyStreak + seedBase.length) % cctOpeners.length];
        const cctBody = (c.checks === 0 && c.captures === 0)
            ? `On this board you have ${c.totalLegal} legal moves, with zero checks or captures available, so pure piece placement, king activity, and pawn moves decide the position.`
            : `On this board you have ${c.totalLegal} legal moves, including ${c.checks} ${c.checks === 1 ? 'check' : 'checks'}${sampleCheckStr} and ${c.captures} ${c.captures === 1 ? 'capture' : 'captures'}${sampleCapStr}. Calculating those first keeps you from missing a fast win or blunder.`;
        return finalizeWhy({
            text: `${opener} ${cctBody}${demoNote}`,
            checkedPredicates: [
                `CCT scan: ${c.checks} checks, ${c.captures} captures out of ${c.totalLegal} legal moves`,
                ...(geom.matchingConceptDemoTitle ? [`Suggested lesson: ${geom.matchingConceptDemoTitle}`] : [])
            ],
            squares: geom.myKingSq ? [geom.myKingSq] : []
        });
    }

    // =========================================================================
    // ACTION 7: THREATS (Null-move threat audit or honest calm statement)
    // =========================================================================
    if (actionId === 'THREATS') {
        const th = evaluateImmediateThreats(board.fen(), me);
        if (th.inCheckNow) {
            const chk = th.checkers?.[0];
            const checkerDesc = chk ? `${chk.name} on ${chk.sq}` : 'an attacking piece';
            const bestDef = bestCausal?.san || th.legalEvasions?.[0]?.san || 'a legal way out of check';
            const text = realizeArchetypeParagraph(phraseSelector, ['THREATS:IN_CHECK'], {
                oppSide,
                checkerDesc,
                myKingSq: myKing?.sq || '',
                evasionCount: String(th.legalEvasions.length),
                evasionWord: th.legalEvasions.length === 1 ? 'evasion' : 'evasions',
                bestDefenseSan: bestDef
            }, th.legalEvasions.length === 1
                ? `${oppSide}'s ${checkerDesc} checks your king on ${myKing?.sq || ''}, and ${bestDef} is your only legal reply.`
                : `You are in check from ${oppSide}'s ${checkerDesc}! Out of ${th.legalEvasions.length} legal replies, ${bestDef} handles it best.`, seedBase);

            return finish({
                text,
                checkedPredicates: [
                    `${mySide} king on ${myKing?.sq || ''} is in check from ${checkerDesc}`,
                    `${th.legalEvasions.length} legal check ${th.legalEvasions.length === 1 ? 'evasion' : 'evasions'} verified`
                ],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                squares: chk?.sq ? [chk.sq, myKing?.sq].filter(Boolean) : [],
                turnRecord: { focusMove: bestCausal }
            });
        }

        if (th.threats.length > 0) {
            const topT = th.threats[0];
            let threatImpact = `it wins material`;
            if (topT.kind === 'MATE_IN_ONE') threatImpact = `it delivers immediate checkmate`;
            else if (topT.kind === 'BACK_RANK_MATE_NET') {
                const seqHint = topT.sampleMateLineSans?.length >= 2 ? ` (${topT.sampleMateLineSans.slice(0, 3).join(' ')})` : '';
                threatImpact = `it sets up a forced ${topT.mateIn}-move back-rank checkmate${seqHint}`;
            } else if (topT.kind === 'FORCED_MATE_NET') {
                const seqHint = topT.sampleMateLineSans?.length >= 2 ? ` (${topT.sampleMateLineSans.slice(0, 3).join(' ')})` : '';
                threatImpact = `it forces checkmate in ${topT.mateIn} moves${seqHint}`;
            } else if (topT.kind === 'ROYAL_FORK_CHECK') threatImpact = `it checks your king while winning your ${topT.targetPiece} on ${topT.targetSq}`;
            else if (topT.kind === 'WINNING_CAPTURE') threatImpact = `it wins your ${topT.targetPiece} for a net ${topT.seeGain}-point gain`;

            const defSan = bestCausal?.san || 'a defensive move';
            const defNat = bestCausal?.ok ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me }) : null;
            // Verify programmatically whether `bestCausal` actually eliminates `topT`!
            let threatResolved = false;
            const isMateThreat = topT.kind === 'MATE_IN_ONE' || topT.kind === 'BACK_RANK_MATE_NET' || topT.kind === 'FORCED_MATE_NET';
            if (bestCausal?.ok) {
                const afterDefThreats = evaluateImmediateThreats(bestCausal.fenAfter, me);
                threatResolved = !afterDefThreats.threats?.some(t =>
                    t.san === topT.san
                    || (isMateThreat && (t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET'))
                );
            }
            const thKind2d = (topT.kind === 'MATE_IN_ONE' || topT.kind === 'BACK_RANK_MATE_NET' || topT.kind === 'FORCED_MATE_NET')
                ? 'MATE_NET'
                : (topT.kind === 'ROYAL_FORK_CHECK' ? 'FORK_THREAT'
                    : (topT.kind === 'WINNING_CAPTURE' ? 'CAPTURE_HANG' : 'PIN_PRESSURE'));
            const thResp2d = bestCausal?.ok
                ? (bestCausal.captured && (bestCausal.to === topT.to || bestCausal.to === topT.from) ? 'PARRY_CAPTURE'
                    : (bestCausal.interposesRay ? 'PARRY_BLOCK'
                        : (bestCausal.evadesCapture ? 'PARRY_MOVE_AWAY'
                            : (bestCausal.quietMotif?.kind === 'KING_LUFT' ? 'PARRY_LUFT'
                                : (bestCausal.addsDefender ? 'PARRY_DEFEND' : 'PROPHYLAXIS')))))
                : 'PROPHYLAXIS';
            const text = threatResolved
                ? realizeArchetypeParagraph(phraseSelector, [`THREATS:${thKind2d}:${thResp2d}`, 'THREATS:URGENT'], {
                    oppSide,
                    threatSan: topT.san,
                    threatImpact,
                    bestDefenseSan: defSan,
                    defenseReason: defNat?.verbPhrase || 'covers the target'
                }, `Watch out: ${oppSide} threatens ${topT.san}, because ${threatImpact}. Play ${defSan} to stop it.`, seedBase)
                : `Watch out: ${oppSide} threatens ${topT.san}, because ${threatImpact}. Your strongest counter-try is ${defSan}${defNat?.verbPhrase ? ` (${defNat.verbPhrase})` : ''}, though stay alert to that danger.`;

            return finish({
                text,
                checkedPredicates: [
                    `Opponent null-move threat verified: ${oppSide} ${topT.san} (${topT.from}->${topT.to})${topT.sampleMateLineSans?.length >= 2 ? `, line: ${topT.sampleMateLineSans.join(' ')}` : ''}`,
                    ...(defNat?.predicates || [])
                ],
                arrows: [
                    [topT.from, topT.to],
                    ...(bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [])
                ],
                squares: [topT.to],
                turnRecord: { focusMove: bestCausal, threatMove: topT, rootTopic: 'THREATS' }
            });
        }

        // Never call a board "calm" when mate-in-1 exists, an ENEMY pawn stands on the 7th/2nd rank, or you are already losing badly!
        const dangerousOppPawn = allPieces.find(p =>
            p.color === opp && p.type === 'p' && ((p.color === 'w' && p.sq[1] === '7') || (p.color === 'b' && p.sq[1] === '2'))
        ) || null;
        const severelyLosing = ctx.hasEngineEval && ((ctx.evalMate !== null && ctx.evalMate < 0) || (ctx.evalCp !== null && ctx.evalCp <= -350));
        if (ctx.hasMateIn1Now) {
            return finish({
                text: `No immediate threat against you matters here because ${bestCausal.san} delivers checkmate right now!`,
                checkedPredicates: [`Immediate mate-in-1 available for ${mySide}: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]],
                turnRecord: { focusMove: bestCausal }
            });
        }
        const bestThNat = bestCausal?.ok
            ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe })
            : null;
        if (dangerousOppPawn || severelyLosing) {
            const urgentText = dangerousOppPawn
                ? `No direct capture or mate hits on the next turn, but watch ${oppSide}'s advanced pawn on ${dangerousOppPawn.sq} threatening promotion. ${bestCausal?.ok ? `Best practical move is ${bestCausal.san}, which ${bestThNat.verbPhrase}.` : ''}`
                : `There is no single-move knockout threat right now, though ${oppSide} holds a large overall advantage. Stay resilient, fight for active counterplay, and consider ${bestCausal?.ok ? `${bestCausal.san} (${flattenNestedParens(bestThNat.verbPhrase)})` : 'your toughest defensive move'}.`;
            return finish({
                text: urgentText,
                checkedPredicates: [`0 immediate 1-move threats for ${oppSide}; position tension flagged`],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                turnRecord: { focusMove: bestCausal }
            });
        }

        // Hidden structural/tactical warnings from BinProp witnesses before declaring a board calm!
        const thBp = getBpWitness();
        const myPinDanger = thBp?.oppPindefs?.find(p => (p.see || 0) >= 2) || null;
        if (myPinDanger) {
            const pDefName = PIECE_NAMES[myPinDanger.pinnedDefenderType] || 'piece';
            const behindName = PIECE_NAMES[myPinDanger.behindType] || 'piece';
            const tgtName = PIECE_NAMES[myPinDanger.targetType] || 'piece';
            const text = `Hidden pin danger: your ${pDefName} on ${myPinDanger.pinnedDefender} is pinned to your ${behindName} on ${myPinDanger.behind}, so ${oppSide} threatens ${myPinDanger.moveSan} winning your ${tgtName} on ${myPinDanger.target}.`;
            return finish({
                text,
                checkedPredicates: [`Pinned defender ${myPinDanger.pinnedDefender} exposes ${myPinDanger.target} to ${myPinDanger.moveSan}`],
                arrows: [[myPinDanger.pinner, myPinDanger.behind], [myPinDanger.attackerFrom, myPinDanger.target]],
                squares: [myPinDanger.pinnedDefender, myPinDanger.target],
                turnRecord: { focusMove: bestCausal, tacticalWitness: { code: 'PINDEF', ...myPinDanger }, rootTopic: 'THREATS' }
            });
        }
        if (thBp?.overloadedMine) {
            const dd = thBp.overloadedMine;
            const dName = PIECE_NAMES[dd.defenderType] || 'piece';
            const text = `Watch your overloaded ${dName} on ${dd.defenderSq}: it is the sole guard of both ${dd.targets[0]} and ${dd.targets[1]}. ${bestCausal?.ok ? `Best move is ${bestCausal.san} (${flattenNestedParens(bestThNat?.verbPhrase || 'relieves the strain')}).` : 'Add a spare defender before a tactic deflects it.'}`;
            return finish({
                text,
                checkedPredicates: [`Overloaded defender verified: ${dName}@${dd.defenderSq} guarding ${dd.targets[0]} and ${dd.targets[1]}`],
                squares: [dd.defenderSq, ...dd.targets],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                turnRecord: { focusMove: bestCausal, tacticalWitness: dd, rootTopic: 'THREATS' }
            });
        }
        if (thBp?.trapSelf) {
            const ts = thBp.trapSelf;
            const pName = PIECE_NAMES[ts.pieceType] || 'piece';
            const escapeTxt = ts.safeSquares.length === 0
                ? 'no safe retreat squares left'
                : `only ${ts.safeSquares[0]} stays safe${ts.threatenerSan ? ` and ${ts.threatenerSan} threatens to shut it in` : ''}`;
            const text = `Watch your ${pName} on ${ts.pieceSq}: it has ${escapeTxt}. Give it an exit or counterplay before it gets boxed in.`;
            return finish({
                text,
                checkedPredicates: [`Self-trap warning: ${pName}@${ts.pieceSq} has ${ts.safeSquares.length} safe square(s)`],
                squares: [ts.pieceSq, ...ts.safeSquares],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                turnRecord: { focusMove: bestCausal, tacticalWitness: ts, rootTopic: 'THREATS' }
            });
        }

        // Calm position: directly admit nothing urgent is going on and point to something concrete
        // (including opponent's most natural human-likely try when distinct from cold engine lines).
        const humanOppPlan = detectHumanLikelyOpponentPlan(board.fen(), {
            playerColor: me,
            excludeUcis: oppPendingBest?.uci ? [oppPendingBest.uci] : [],
            describeMove: describeMoveCausalityNatural,
            elo: activeElo
        });
        const wpCalm = evaluateWorstPieces(board.fen(), me);
        const wpCanImproveNow = Boolean(wpCalm?.worst && wpCalm.worst.safeCount > 0 && wpCalm.worst.sq !== bestCausal?.from && wpCalm.worst.activityScore < 20);
        const turnPrefix = isMyTurnNow ? 'Use the free turn on' : `Once ${oppSide} moves, look at`;
        const calmTail = bestCausal?.ok
            ? (wpCanImproveNow
                ? `${turnPrefix} ${bestCausal.san} (${flattenNestedParens(bestThNat.verbPhrase)}) or improving your ${wpCalm.worst.pieceName} on ${wpCalm.worst.sq}.`
                : `${turnPrefix} ${bestCausal.san}, which ${bestThNat.verbPhrase}.`)
            : (wpCanImproveNow
                ? `${turnPrefix} improving your ${wpCalm.worst.pieceName} on ${wpCalm.worst.sq}.`
                : '');
        const fallbackCalm = humanOppPlan?.clause
            ? `Nothing urgent drops right now, though ${humanOppPlan.clause}.${calmTail ? ` ${calmTail}` : ''}`
            : `Nothing urgent is threatened right now.${calmTail ? ` ${calmTail}` : ''}`;
        const text = (humanOppPlan?.clause && humanOppPlan.humanProb >= 0.16)
            ? fallbackCalm
            : realizeArchetypeParagraph(phraseSelector, ['THREATS:CALM_SCAN:PROPHYLAXIS', 'THREATS:CALM_NONE'], {
                oppSide,
                prophylaxisTail: calmTail
            }, fallbackCalm, seedBase);

        return finish({
            text,
            checkedPredicates: [
                `0 immediate winning captures or mate threats found for ${oppSide}`,
                ...(humanOppPlan ? [`Human-likely opponent try: ${humanOppPlan.san} (${Math.round(humanOppPlan.humanProb * 100)}%)`] : [])
            ],
            arrows: humanOppPlan && humanOppPlan.humanProb >= 0.16 ? [[humanOppPlan.from, humanOppPlan.to]] : [],
            turnRecord: { focusMove: bestCausal, calmMode: true, rootTopic: 'THREATS' }
        });
    }

    // =========================================================================
    // ACTION 8: WHAT_IF_MOVE (`What if <moveUci>?` from interactive move picker!)
    // =========================================================================
    if (actionId === 'WHAT_IF_MOVE') {
        const candCausal = analyzeMoveCausality(analysisFen, moveUci, { playerColor: me });
        if (!candCausal.ok) {
            return finish({
                userLabel: `What if ${moveUci}?`,
                text: `That move is not legal on the current board for ${mySide}. Pick any legal move from the "What if..." list.`,
                checkedPredicates: []
            });
        }
        const matchLine = lines.find(l => l.uci === candCausal.uci);
        enrichQuietMove(candCausal, analysisFen, matchLine?.pvUci || matchLine?.pvTokens || []);

        const candNat = describeMoveCausalityNatural(candCausal, { perspectiveSide: me });
        const bestNat = bestCausal?.ok ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me }) : null;
        const isBest = bestCausal?.uci === candCausal.uci;

        // Determine ΔW win-probability drop & concrete opponent refutation!
        const hasExactCandEval = Boolean(
            ctx.hasEngineEval && (
                (moveEvalOracle && (Number.isFinite(moveEvalOracle.playedCp) || Number.isFinite(moveEvalOracle.playedMate)) && (Number.isFinite(bestLine?.cp) || Number.isFinite(bestLine?.mate)))
                || (matchLine && (Number.isFinite(matchLine.cp) || Number.isFinite(matchLine.mate)) && (Number.isFinite(bestLine?.cp) || Number.isFinite(bestLine?.mate)))
            )
        );
        const playedCp = moveEvalOracle?.playedCp ?? matchLine?.cp ?? null;
        const playedMate = moveEvalOracle?.playedMate ?? matchLine?.mate ?? null;
        const winProbBefore = Number.isFinite(bestLine?.cp) || Number.isFinite(bestLine?.mate)
            ? cpToWinProb(bestLine?.cp, bestLine?.mate)
            : 50;
        // Never treat a sound/equal capture or trade (SEE >= -1) as "hanging your piece"!
        const trueHang = Boolean(candCausal.hangsMovedPiece && !(candCausal.captured && candCausal.seePawns >= -1) && candCausal.seePawns < -1);
        let wpLoss = 0;
        if (isBest && ctx.hasEngineEval) {
            wpLoss = 0;
        } else if (hasExactCandEval) {
            wpLoss = computeWinProbLoss(bestLine.cp, playedCp, { beforeMate: bestLine.mate, afterMate: playedMate }).wpLoss;
        } else if (atlas?.humanTrapUci === candCausal.uci && atlas.trapWpLoss > 0) {
            wpLoss = atlas.trapWpLoss;
        } else if (trueHang) {
            wpLoss = Math.min(85, 16 + candCausal.hangsMovedPiece.netLossPawns * 9);
        } else if (candCausal.abandonedDefenses.length > 0 && !candCausal.captured) {
            wpLoss = 22;
        } else if (candCausal.seePawns < -1) {
            wpLoss = Math.min(75, Math.abs(candCausal.seePawns) * 10);
        }
        wpLoss = Math.min(Math.round(winProbBefore), wpLoss);

        // Find opponent's sharpest concrete reply on `candCausal.fenAfter`!
        const beforeThreats = evaluateImmediateThreats(analysisFen, me);
        const afterBoard = safeChess(candCausal.fenAfter);
        let afterThreats = null;
        let refutCausal = null;
        let oppHasMateIn1 = false;
        let oppBestImmediate = null;
        if (afterBoard && !afterBoard.in_checkmate() && !afterBoard.in_stalemate()) {
            afterThreats = evaluateImmediateThreats(candCausal.fenAfter, me);
            oppBestImmediate = afterThreats.threats?.[0] || null;
            oppHasMateIn1 = oppBestImmediate?.kind === 'MATE_IN_ONE';
            const matchPvReply = matchLine?.pvUci?.[1] || matchLine?.pvTokens?.[1] || '';
            const refutToken = moveEvalOracle?.refutUci
                || (oppHasMateIn1 ? oppBestImmediate.san : '')
                || matchPvReply
                || (atlas?.humanTrapUci === candCausal.uci ? atlas.trapRefutationUci : '')
                || (trueHang ? candCausal.hangsMovedPiece?.recaptureSan : '')
                || oppBestImmediate?.san
                || rankMovesByHumanTemptation(candCausal.fenAfter)[0]?.uci;
            if (refutToken) {
                const rc = analyzeMoveCausality(candCausal.fenAfter, refutToken, { playerColor: me });
                if (rc.ok) refutCausal = rc;
            }
        }
        const diag = diagnoseCandidateMove(analysisFen, candCausal, refutCausal, {
            playerColor: me,
            beforeThreats: beforeThreats.threats,
            afterThreats: afterThreats?.threats || []
        });
        const refutPvUci = (Array.isArray(moveEvalOracle?.refutPvUci) && moveEvalOracle.refutPvUci.length)
            ? moveEvalOracle.refutPvUci
            : (Array.isArray(matchLine?.pvUci) && matchLine.pvUci.length >= 2
                ? matchLine.pvUci.slice(1)
                : (Array.isArray(matchLine?.pvTokens) && matchLine.pvTokens.length >= 2
                    ? matchLine.pvTokens.slice(1)
                    : (refutCausal ? [refutCausal.uci] : [])));
        const replyFollowup = refutCausal
            ? analyzeReplyFollowup(candCausal.fenAfter, refutCausal, { playerColor: me, candCausal, refutPvUci })
            : null;
        const refutNat = refutCausal ? describeMoveCausalityNatural(refutCausal, { perspectiveSide: me, suppressHang: true }) : null;
        const preds = [...candNat.predicates, ...diag.predicates, ...(refutNat ? [refutNat.predicates[0]] : [])];

        const isRecaptureOnDest = Boolean(refutCausal && refutCausal.to === candCausal.to && candCausal.seePawns >= -1);
        const oppWinningCapture = Boolean(
            oppBestImmediate?.kind === 'WINNING_CAPTURE'
            && oppBestImmediate.seeGain >= 2
            && !(oppBestImmediate.to === candCausal.to && candCausal.seePawns >= -1)
        );
        const oppRoyalForkThreat = Boolean(oppBestImmediate?.kind === 'ROYAL_FORK_CHECK');
        const refutWinsMaterial = Boolean(
            refutCausal && refutCausal.captured && refutCausal.seePawns >= 1
            && !(refutCausal.to === candCausal.to && candCausal.seePawns >= 0)
        );

        const rawCpLoss = (hasExactCandEval && Number.isFinite(bestLine?.cp) && Number.isFinite(playedCp))
            ? (bestLine.cp - playedCp)
            : 0;
        const isEngineSacrifice = Boolean(isBest && ctx.hasEngineEval && trueHang);
        const allowsForcedBlunder = hasExactCandEval
            ? Boolean(oppHasMateIn1 || refutCausal?.givesMate || oppRoyalForkThreat || wpLoss >= 18 || (!isBest && (rawCpLoss >= 180 || refutWinsMaterial)))
            : Boolean(oppHasMateIn1 || refutCausal?.givesMate || oppRoyalForkThreat || (trueHang && !isEngineSacrifice) || oppWinningCapture);
        let bankKey = ctx.hasEngineEval ? 'WHAT_IF:SOUND_PLAYABLE' : 'WHAT_IF:PLAYABLE_UNRANKED';
        if (candCausal.givesMate) bankKey = 'WHAT_IF:BEST';
        else if (allowsForcedBlunder || (!isBest && (wpLoss >= 16 || rawCpLoss >= 180))) bankKey = 'WHAT_IF:BLUNDER';
        else if (isEngineSacrifice) bankKey = 'WHAT_IF:SOUND';
        else if (ctx.hasEngineEval && isBest) bankKey = 'WHAT_IF:BEST';
        else if (hasExactCandEval && rawCpLoss <= 5 && wpLoss <= 1 && !allowsForcedBlunder) bankKey = 'WHAT_IF:BEST';
        else if (hasExactCandEval && (rawCpLoss <= 15 && wpLoss <= 1 || (wpLoss <= 4 && rawCpLoss <= 45))) bankKey = 'WHAT_IF:CLOSE_ALT';
        else if (wpLoss >= 7 || rawCpLoss >= 75) bankKey = 'WHAT_IF:INACCURACY';
        else if (hasExactCandEval) bankKey = 'WHAT_IF:SOUND';

        // Never spoil "Play X instead" when the user specifically asked "What if <move>?"!
        const altBest = (bestCausal?.ok && bestCausal.uci !== candCausal.uci) ? bestCausal : null;
        const altBestNat = altBest ? describeMoveCausalityNatural(altBest, {
            perspectiveSide: me,
            isEngineSacrifice: ctx.bestIsSacrifice,
            forcedMateIn: ctx.forcedMateForMe
        }) : null;
        const betterAltClause = '';
        let replyClause = '';
        if (refutCausal && !(isRecaptureOnDest && bankKey === 'WHAT_IF:BLUNDER')) {
            if (isRecaptureOnDest && replyFollowup?.kind === 'EVEN_RECAPTURE') {
                replyClause = replyFollowup?.tradeConsequences?.primaryPhrase
                    ? `${oppSide}'s recapture ${refutCausal.san} ${replyFollowup.tradeConsequences.primaryPhrase}.`
                    : `${oppSide}'s recapture ${refutCausal.san} completes the trade on ${candCausal.to}.`;
            } else if (isRecaptureOnDest && replyFollowup?.tradeConsequences?.primaryPhrase) {
                replyClause = `${oppSide}'s recapture ${refutCausal.san} ${replyFollowup.tradeConsequences.primaryPhrase}.`;
            } else if (diag.oppAttacksKingWing && refutCausal.piece === 'p' && !refutCausal.captured) {
                replyClause = `That hands ${oppSide} a free tempo for ${refutCausal.san}, pushing toward your castled king.`;
            } else if (bankKey === 'WHAT_IF:BLUNDER') {
                if (refutCausal.givesMate) {
                    replyClause = `${oppSide} finishes on the spot with ${refutCausal.san}.`;
                } else if (trueHang && refutCausal.to === candCausal.to) {
                    replyClause = phraseSelector.pick('WHAT_IF:BLUNDER_RECAP_CLAUSE', [
                        `${oppSide} immediately takes on ${candCausal.to} with ${refutCausal.san}.`,
                        `${oppSide} snaps it up immediately with ${refutCausal.san}.`,
                        `${oppSide} takes right away with ${refutCausal.san}.`
                    ], { seedKey: seedBase });
                } else if (refutCausal.captured && refutCausal.seePawns >= 1) {
                    replyClause = `${oppSide} punishes it immediately with ${refutCausal.san}, which ${refutNat.verbPhrase}.`;
                } else if (oppRoyalForkThreat || refutCausal.directFork || refutCausal.isCheck) {
                    replyClause = `${oppSide} hits back right away with ${refutCausal.san}, which ${refutNat.verbPhrase}.`;
                } else {
                    replyClause = `${oppSide} punishes it with ${refutCausal.san}, which ${refutNat.verbPhrase}.`;
                }
            } else {
                replyClause = `${oppSide}'s natural reply is ${refutCausal.san}, which ${refutNat.verbPhrase}.`;
            }
        }
        // Report honest chess units (mate, queen/rook, pawns, piece, initiative) — never ambiguous "% win probability"!
        const involvesMateSentinel = Math.abs(bestLine?.cp || 0) >= 9000
            || Math.abs(playedCp || 0) >= 9000
            || bestLine?.mate !== null
            || (Number.isFinite(playedMate) && playedMate !== null);
        let lossLabel;
        if (involvesMateSentinel) {
            lossLabel = bestLine?.mate > 0
                ? 'a forced checkmate'
                : (Number.isFinite(playedMate) && playedMate < 0 ? 'the game to forced mate' : 'a decisive advantage');
        } else if (refutCausal?.captured === 'q' && refutCausal.seePawns >= 4 && rawCpLoss >= 700) {
            lossLabel = 'your queen';
        } else if (refutCausal?.captured === 'r' && refutCausal.seePawns >= 3 && rawCpLoss >= 400) {
            lossLabel = 'your rook';
        } else if (trueHang && candCausal.piece === 'q' && candCausal.seePawns <= -4) {
            lossLabel = 'your queen';
        } else if (trueHang && candCausal.piece === 'r' && candCausal.seePawns <= -3) {
            lossLabel = 'your rook';
        } else if (rawCpLoss >= 120) {
            lossLabel = `roughly ${(rawCpLoss / 100).toFixed(1)} pawns`;
        } else if ((trueHang || refutWinsMaterial || oppWinningCapture || oppRoyalForkThreat) && (!ctx.hasEngineEval || rawCpLoss < 120)) {
            const capPiece = refutCausal?.capturedName || oppBestImmediate?.targetPiece || (trueHang ? candCausal.pieceName : '');
            lossLabel = capPiece ? `your ${capPiece}` : 'key material';
        } else if (rawCpLoss >= 45) {
            lossLabel = `about ${(rawCpLoss / 100).toFixed(1)} pawns of advantage`;
        } else {
            lossLabel = 'the initiative';
        }

        const walksIntoMate = Boolean(oppHasMateIn1 || refutCausal?.givesMate || (Number.isFinite(playedMate) && playedMate < 0));
        const missedForcedMate = Boolean(
            !candCausal.givesMate
            && ctx.forcedMateForMe !== null
            && ctx.forcedMateForMe > 0
            && !(Number.isFinite(playedMate) && playedMate > 0 && playedMate <= ctx.forcedMateForMe)
        );
        const geomForNarrative = analyzeBoardGeometryAndCoreMechanics(analysisFen, candCausal, { playerColor: me, candidateMove: candCausal });
        const drawbackWhyWi = (() => {
            const bits = [];
            if (diag.ignoresThreat) {
                const td = (diag.ignoresThreat.kind === 'MATE_IN_ONE' || diag.ignoresThreat.kind === 'BACK_RANK_MATE_NET' || diag.ignoresThreat.kind === 'FORCED_MATE_NET')
                    ? `${diag.ignoresThreat.san} checkmate threat`
                    : `${diag.ignoresThreat.san} threat`;
                bits.push(`leaving ${oppSide}'s ${td} unanswered lets them land it next turn`);
            } else if (diag.abandonedDefense) {
                bits.push(`stepping off ${candCausal.from} drops a defender from your ${diag.abandonedDefense.pieceName} on ${diag.abandonedDefense.sq}`);
            }
            if (diag.blockedOwnPieces?.length) {
                const b0 = diag.blockedOwnPieces[0];
                bits.push(`stepping onto ${candCausal.to} gets in the way of your ${b0.pieceName} on ${b0.sq}`);
            }
            if (diag.mobilityDrop >= 2) {
                bits.push(`your ${candCausal.pieceName}'s reach shrinks from ${diag.mobilityBefore} squares down to ${diag.mobilityAfter}`);
            }
            if (diag.weakensKingShelter && geomForNarrative?.myKingSq) {
                bits.push(`pushing that pawn opens holes in front of your king on ${geomForNarrative.myKingSq}`);
            }
            return bits.slice(0, 2).join(', and ');
        })();
        const posNarrative = buildPositionalNarrativeContext({
            fen: analysisFen,
            candCausal,
            focusCausal: bestCausal,
            refutCausal,
            replyFollowup,
            diag,
            drawbackWhy: (bankKey === 'WHAT_IF:BEST' || bankKey === 'WHAT_IF:BLUNDER') ? '' : drawbackWhyWi,
            situationCtx,
            ctx,
            rawCpLoss,
            verdict: bankKey,
            me,
            oppSide
        });
        if (!replyClause && posNarrative.slots.replyClause && !(isRecaptureOnDest && bankKey === 'WHAT_IF:BLUNDER')) {
            replyClause = posNarrative.slots.replyClause;
        }
        // Replace robotic POSITIONAL_REPLY wording ("repositions Black's king to f8") with flowing prose
        if (replyFollowup?.kind === 'POSITIONAL_REPLY' && !(diag.oppAttacksKingWing && refutCausal?.piece === 'p' && !refutCausal?.captured) && posNarrative.slots.replyClause) {
            replyClause = posNarrative.slots.replyClause;
        }
        const isQuietPositionalCandidate = Boolean(
            !walksIntoMate
            && !missedForcedMate
            && !isEngineSacrifice
            && !candCausal.captured
            && !candCausal.givesMate
            && !candCausal.isCheckEvasion
            && !candCausal.parriesMate
            && !candCausal.directFork
            && !candCausal.createdPin
            && (
                bankKey === 'WHAT_IF:CLOSE_ALT'
                || bankKey === 'WHAT_IF:SOUND'
                || bankKey === 'WHAT_IF:SOUND_PLAYABLE'
                || bankKey === 'WHAT_IF:PLAYABLE_UNRANKED'
                || (bankKey === 'WHAT_IF:INACCURACY' && !diag.flawSentence && replyFollowup?.kind === 'POSITIONAL_REPLY')
            )
        );
        // Capitalize sentence-start continuationNatural only when it starts a sentence (not after `After {replySan}, `).
        if (posNarrative?.slots?.continuationNatural) {
            const cn = posNarrative.slots.continuationNatural;
            posNarrative.slots.continuationNatural = `${cn[0].toUpperCase()}${cn.slice(1)}`;
        }
        let text;
        if (walksIntoMate) {
            text = realizeArchetypeParagraph(phraseSelector, ['WHAT_IF:WALKS_INTO_MATE'], {
                san: candCausal.san,
                oppSide,
                refutSan: refutCausal?.san || 'forced mate',
                betterAltClause
            }, `Do not play ${candCausal.san}: it walks straight into checkmate (${refutCausal?.san || 'forced mate'}).`, seedBase);
        } else if (missedForcedMate && bankKey === 'WHAT_IF:BLUNDER') {
            text = `${candCausal.san} passes up a forced checkmate on the board.${replyClause ? ` ${replyClause}` : ''}`;
        } else if (isQuietPositionalCandidate) {
            const posKey = `WHAT_IF_POS:${posNarrative.gameStateTone}:${posNarrative.styleBucket}`;
            text = realizeArchetypeParagraph(phraseSelector, [posKey], {
                ...posNarrative.slots,
                replyClause
            }, `${candCausal.san} ${posNarrative.slots.candGoal}.${posNarrative.slots.tradeoffClause}${replyClause ? ` ${replyClause}` : ''}`.trim(), `${seedBase}:wipos`);
        } else {
            const refutSanForBlunder = refutCausal?.san || candCausal.hangsMovedPiece?.recaptureSan || '';
            const recapPieceForBlunder = refutCausal?.pieceName || candCausal.hangsMovedPiece?.recapturePiece || 'piece';
            let catastrophicBucket = '';
            if (bankKey === 'WHAT_IF:BLUNDER' && !isEngineSacrifice && !walksIntoMate && !missedForcedMate && refutSanForBlunder) {
                if (trueHang && candCausal.piece === 'q' && candCausal.captured && candCausal.seePawns <= -4 && (!hasExactCandEval || rawCpLoss >= 400)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:QUEEN_CAPTURE';
                } else if (trueHang && candCausal.piece === 'q' && !candCausal.captured && candCausal.seePawns <= -6 && (!hasExactCandEval || rawCpLoss >= 500)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:QUEEN_FREE';
                } else if (!trueHang && refutCausal?.captured === 'q' && refutCausal.seePawns >= 6 && (!hasExactCandEval || rawCpLoss >= 500)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:QUEEN_LEFT_HANGING';
                } else if (trueHang && candCausal.piece === 'r' && candCausal.seePawns <= -4 && (!hasExactCandEval || rawCpLoss >= 350)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:ROOK_SELF';
                } else if (!trueHang && refutCausal?.captured === 'r' && refutCausal.seePawns >= 4 && (!hasExactCandEval || rawCpLoss >= 350)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:ROOK_LEFT_HANGING';
                } else if (trueHang && (candCausal.piece === 'n' || candCausal.piece === 'b') && candCausal.seePawns <= -2 && (!hasExactCandEval || rawCpLoss >= 200)) {
                    catastrophicBucket = 'WHAT_IF_BLUNDER:MINOR_SELF';
                }
            }
            if (catastrophicBucket) {
                const giftPhrase = candCausal.captured ? `for a single ${candCausal.capturedName}` : 'for free';
                const targetSq = refutCausal?.to || candCausal.to;
                text = realizeArchetypeParagraph(phraseSelector, [catastrophicBucket], {
                    san: candCausal.san,
                    to: candCausal.to,
                    capturedName: candCausal.capturedName || 'pawn',
                    refutSan: refutSanForBlunder,
                    recapPiece: recapPieceForBlunder,
                    targetSq,
                    pieceName: candCausal.pieceName,
                    oppSide,
                    giftPhrase
                }, `Do not play ${candCausal.san}: ${oppSide} punishes it right away with ${refutSanForBlunder}.`, `${seedBase}:wiblunder`);
            } else {
            const wiKey = bankKey === 'WHAT_IF:BLUNDER'
                ? (trueHang ? ['WHAT_IF:BLUNDER_HANG'] : ['WHAT_IF:BLUNDER_TACTIC'])
                : (bankKey === 'WHAT_IF:BEST' ? ['WHAT_IF:BEST_MOVE']
                    : (bankKey === 'WHAT_IF:SOUND' ? (isEngineSacrifice ? ['WHAT_IF:SOUND_SACRIFICE'] : ['WHAT_IF:SOUND_PLAYABLE'])
                        : [bankKey]));
            const wiVerdict2d = wiKey[0] === 'WHAT_IF:BEST_MOVE' ? 'BEST'
                : (wiKey[0] === 'WHAT_IF:SOUND_PLAYABLE' ? 'SOUND_PLAYABLE'
                    : (wiKey[0] === 'WHAT_IF:SOUND_SACRIFICE' ? 'SOUND_SACRIFICE'
                        : (wiKey[0] === 'WHAT_IF:INACCURACY' ? 'INACCURACY'
                            : (wiKey[0] === 'WHAT_IF:BLUNDER_HANG' ? 'BLUNDER_HANG'
                                : (wiKey[0] === 'WHAT_IF:BLUNDER_TACTIC' ? 'BLUNDER_TACTIC' : null)))));
            let wiReply2d = replyFollowup?.kind || null;
            if (wiReply2d === 'POSITIONAL_REPLY') {
                const qmk = replyFollowup?.quietMotifKind || refutCausal?.quietMotif?.kind || '';
                if (qmk === 'KING_LUFT') wiReply2d = 'POSITIONAL_LUFT';
                else if (qmk === 'OUTPOST_ANCHOR') wiReply2d = 'POSITIONAL_OUTPOST';
                else if (qmk === 'CONTESTS_OPEN_FILE' || qmk === 'ROOK_BATTERY') wiReply2d = 'POSITIONAL_OPEN_FILE';
                else if (qmk === 'BLOCKADE_PAWN') wiReply2d = 'POSITIONAL_BLOCKADE';
            }
            const blunderRefutKinds = new Set(['IMMEDIATE_MATE', 'UNDEFENDED_CAPTURE', 'PINNED_DEFENDER', 'OVERLOADED_MATE', 'OVERLOADED_TACTIC', 'PILEUP_WIN', 'HANG_COLLECTION', 'MATERIAL_WIN_CAPTURE']);
            const isPositiveVerdict2d = ['BEST', 'CLOSE_ALT', 'SOUND_PLAYABLE', 'SOUND_SACRIFICE'].includes(wiVerdict2d);
            if (isPositiveVerdict2d && blunderRefutKinds.has(wiReply2d)) wiReply2d = null;
            if ((wiVerdict2d === 'BLUNDER_HANG' || wiVerdict2d === 'BLUNDER_TACTIC') && wiReply2d === 'EQUAL_EXCHANGE') wiReply2d = null;
            const wiCandidateKeys = (wiVerdict2d && wiReply2d) ? [`WHAT_IF:${wiVerdict2d}:${wiReply2d}`, ...wiKey] : wiKey;
            const causalFlaw = (trueHang && bankKey === 'WHAT_IF:BLUNDER' && candCausal.hangsMovedPiece)
                ? candNat.coreSentence
                : (bankKey === 'WHAT_IF:BLUNDER'
                    ? ((diag.ignoresThreat || diag.abandonedDefense) ? diag.flawSentence : '')
                    : (diag.flawSentence || ''));
            if (bankKey === 'WHAT_IF:INACCURACY' && candCausal.captured) {
                const tradeReasonLead = replyFollowup?.tradeConsequences?.summarySentence
                    ? `${oppSide}'s recapture ${replyFollowup.tradeConsequences.summarySentence.replace(new RegExp(`^${refutCausal?.san}\\s+`), `${refutCausal?.san} `)}`
                    : replyClause;
                text = `Trading with ${candCausal.san} gives up ${lossLabel}.${tradeReasonLead ? ` ${tradeReasonLead}` : ''}`;
            } else if (bankKey === 'WHAT_IF:INACCURACY' && diag.flawSentence) {
                text = `${candCausal.san} is too passive here. ${diag.flawSentence}${replyClause ? ` ${replyClause}` : ''}`;
            } else {
                text = realizeArchetypeParagraph(phraseSelector, wiCandidateKeys, {
                    san: candCausal.san,
                    oppSide,
                    wpLoss: String(Math.max(1, Math.round(wpLoss))),
                    lossLabel,
                    bestSan: altBest?.san || 'another candidate',
                    bestReason: altBestNat?.verbPhrase || 'keeps stronger control',
                    betterAltClause,
                    causalCore: candNat.coreSentence,
                    causalFlaw,
                    replyClause,
                    refutSan: refutCausal?.san || 'an active counter',
                    refutReason: refutNat?.verbPhrase || 'seizes the initiative'
                }, `${candCausal.san}: ${causalFlaw || candNat.coreSentence} ${replyClause}`.trim(), seedBase);
                if (candCausal.captured) {
                    text = text.replace(/\bis too passive here\b/gi, 'eases the pressure too early');
                }
            }

            // Tone safety when down significant material (never claim "keeps full win chances" while losing badly!)
            if (ctx.evalCp !== null && ctx.evalCp <= -150) {
                text = text.replace(/and keeps full win chances/gi, 'and gives you the best defensive chances');
            }
            }
        }
        const alreadyCoveredTrade = Boolean(
            bankKey === 'WHAT_IF:INACCURACY' && candCausal.captured && replyFollowup?.tradeConsequences?.summarySentence
        );
        const wiTensionRel = (!walksIntoMate && !alreadyCoveredTrade && (bankKey === 'WHAT_IF:INACCURACY' || bankKey === 'WHAT_IF:SOUND'))
            ? detectPrematureTensionRelease(analysisFen, candCausal, bestCausal, { playerColor: me, topLines: lines })
            : null;
        if (wiTensionRel?.clause && !text.includes('releases tension too early')) {
            text = `${text} ${wiTensionRel.clause}`;
        }
        text = text.replace(/\s{2,}/g, ' ').trim();

        const arrows = [[candCausal.from, candCausal.to]];
        if (refutCausal && bankKey !== 'WHAT_IF:BEST') arrows.push([refutCausal.from, refutCausal.to]);

        return finish({
            userLabel: `What if ${candCausal.san}?`,
            text,
            checkedPredicates: [
                ...preds,
                ...(wiTensionRel ? [`Premature tension release detected: ${wiTensionRel.recapSan}`] : [])
            ],
            arrows,
            squares: [candCausal.to],
            variationUcis: refutCausal ? [candCausal.uci, refutCausal.uci] : [candCausal.uci],
            turnRecord: {
                focusMove: bestCausal || candCausal,
                contrastTrapMove: candCausal,
                tensionReleaseInfo: wiTensionRel,
                whatIfContext: {
                    verdict: bankKey,
                    walksIntoMate,
                    missedForcedMate,
                    rawCpLoss,
                    wpLoss,
                    lossLabel,
                    trueHang,
                    isEngineSacrifice,
                    refutCausal,
                    refutPvUci,
                    replyFollowup,
                    refutNat,
                    diag,
                    candNat,
                    posNarrative
                }
            }
        });
    }

    // =========================================================================
    // ACTION 9: WORST_PIECE (Directly names exact least-active piece@sq + reroute!)
    // =========================================================================
    if (actionId === 'WORST_PIECE') {
        if (ctx.moveNum === 1 && board.fen().startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')) {
            return finish({
                text: 'Every piece starts on its home square on move 1. Open with a central pawn like e4 or d4 to claim space and free your bishops and queen.',
                checkedPredicates: ['Starting position: all pieces on home squares'],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                turnRecord: { focusMove: bestCausal, rootTopic: 'WORST_PIECE' }
            });
        }
        const wp = evaluateWorstPieces(board.fen(), me);
        if (wp.inCheckNow) {
            return finish({
                text: realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:CHECK_DEFER'], {},
                    'Your king is in check right now, so clear the danger before judging piece activity.', seedBase),
                checkedPredicates: [`${mySide} king is currently in check; worst-piece mobility check deferred`],
                squares: myKing?.sq ? [myKing.sq] : [],
                turnRecord: { focusMove: bestCausal, checkDeferred: true, rootTopic: 'WORST_PIECE' }
            });
        }
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            return finish({
                text: `Skip piece reroutes right now: ${bestCausal.san} forces checkmate${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' on the spot'}!`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]],
                squares: [bestCausal.to]
            });
        }
        if (wp.myOnlyPawnsAndKing || wp.onlyPawnsAndKing || !wp.worst) {
            const kSq = myKing?.sq || 'the board';
            const pawnLabel = ctx.myPawns === 0
                ? 'remaining'
                : (ctx.myPawns === 1 ? 'and one pawn' : 'and pawns');
            const text = wp.onlyPawnsAndKing
                ? realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:PAWNS_ONLY_KP'], { kingSq: kSq },
                    `You only have your king on ${kSq} and pawns left, so march your king actively toward central key squares.`, seedBase)
                : realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:PAWNS_ONLY_VS_PIECES'], { kingSq: kSq, oppSide, pawnLabel },
                    `You only have your king on ${kSq} ${pawnLabel} left against ${oppSide}'s remaining pieces, so keep your king active.`, seedBase);
            return finish({
                text,
                checkedPredicates: [`0 minor or major pieces remain for ${mySide}; king is on ${kSq}`],
                squares: myKing?.sq ? [myKing.sq] : []
            });
        }

        const w = wp.worst;
        const pickWp = (k, arr) => phraseSelector.pick(k, arr, { seedKey: seedBase });
        const backRankName = me === 'w' ? 'first rank' : 'eighth rank';
        const diagnosisMap = {
            boxed_in: [
                'has zero safe squares to move right now',
                'is completely boxed in behind surrounding pieces and pawns',
                'cannot step anywhere safely on this turn'
            ],
            back_rank_late: [
                'is still tucked passively on the back rank',
                `has been left idle on the ${backRankName} while the action moved ahead`,
                'sits quietly on the back rank with limited influence'
            ],
            back_rank_early: [
                'is still undeveloped on its starting rank',
                'has not joined the game from its starting square yet',
                'remains on its home rank waiting to come out'
            ],
            knight_rim: [
                'is stranded on the edge of the board with reduced reach',
                'sits on the rim where half its usual squares disappear',
                'is sidelined near the edge instead of influencing the center'
            ],
            bad_bishop: [
                'is hemmed in behind your own same-colored pawns',
                'stares into a chain of friendly pawns on its own color',
                'has short diagonals because your pawns block its path'
            ],
            blocked_by_own_piece: [
                w.blockerPieceName ? `is blocked on its diagonal by your ${w.blockerPieceName} on ${w.blockerPieceSq}` : 'is screened on its diagonal by a friendly piece',
                w.blockerPieceName ? `waits behind your ${w.blockerPieceName} on ${w.blockerPieceSq} to open its diagonal` : 'is held back behind another friendly piece'
            ],
            rook_locked_file: [
                'sits on a closed file with pawns from both sides blocking it',
                'has little vertical scope behind locked pawns',
                'needs a pawn break to pry its file open'
            ],
            rook_blocked_own_pawn: [
                w.blockerPawnSq ? `stands behind your own pawn on ${w.blockerPawnSq}` : 'is blocked on its file by a friendly pawn',
                w.blockerPawnSq ? `cannot swing up the file until your ${w.blockerPawnSq} pawn advances or moves` : 'waits for a friendly pawn to clear the file',
                w.blockerPawnSq ? `backs the ${w.blockerPawnSq} pawn from below with limited open scope` : 'is held back by your own pawn cover'
            ],
            low_squares: [
                `only has ${w.safeCount} safe ${w.safeCount === 1 ? 'square' : 'squares'} right now`,
                wp.pieces.length === 1 ? 'is short on active squares right now' : 'is short on active squares compared to the rest of your army',
                'is short on active squares right now'
            ]
        };
        const naturalDiag = pickWp(`WP:DIAG:${w.diagnosisKind || 'low_squares'}`, diagnosisMap[w.diagnosisKind] || diagnosisMap.low_squares);

        // Tactical override: never push a slow piece reroute when a big capture, promotion, or sharp tactic demands immediate play!
        const urgentTactic = Boolean(
            ctx.tacticalCliffCp >= 160
            || (bestCausal?.captured && bestCausal.seePawns >= 2)
            || bestCausal?.promotion
        );
        if (urgentTactic && bestCausal?.ok && w.bestReroute?.uci !== bestCausal.uci) {
            const text = realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:URGENT_TACTIC'], {
                piece: w.pieceName,
                sq: w.sq,
                diagnosis: naturalDiag,
                bestSan: bestCausal.san
            }, `Your quietest piece is the ${w.pieceName} on ${w.sq}, which ${naturalDiag}, though ${bestCausal.san} demands attention right now.`, seedBase);
            return finish({
                text,
                checkedPredicates: [
                    `${mySide} ${w.pieceName} on ${w.sq} evaluated (activity ${w.activityScore})`,
                    `Urgent tactical priority ${bestCausal.san} flagged ahead of rerouting`
                ],
                arrows: [[bestCausal.from, bestCausal.to]],
                squares: [w.sq, bestCausal.to],
                turnRecord: { focusMove: bestCausal }
            });
        }

        // Screen `w.bestReroute` against engine delta AND opponent immediate tactical threats!
        let verifiedReroute = w.bestReroute || null;
        if (verifiedReroute) {
            if (ctx.hasEngineEval && Number.isFinite(bestLine?.cp)) {
                const ml = lines.find(l => l.uci === verifiedReroute.uci);
                if (ml && Number.isFinite(ml.cp) && (bestLine.cp - ml.cp) >= 120) {
                    verifiedReroute = null;
                }
            }
            if (verifiedReroute) {
                const simRr = safeChess(analysisFen);
                const mvRr = simRr?.move({ from: verifiedReroute.from, to: verifiedReroute.to, promotion: verifiedReroute.uci?.[4] || undefined });
                if (mvRr && simRr && !simRr.in_checkmate()) {
                    const rrTh = evaluateImmediateThreats(simRr.fen(), me);
                    if (rrTh.threats?.some(t => t.kind === 'MATE_IN_ONE' || t.kind === 'ROYAL_FORK_CHECK' || (t.kind === 'WINNING_CAPTURE' && t.seeGain >= 1))) {
                        verifiedReroute = null;
                    }
                }
            }
        }
        const arrows = [];
        let rerouteAdvice = '';
        let wpBucketKeys = [];
        if (verifiedReroute) {
            arrows.push([verifiedReroute.from, verifiedReroute.to]);
            const rrCausal = analyzeMoveCausality(analysisFen, verifiedReroute.uci, { playerColor: me });
            const rrNat = rrCausal?.ok ? describeMoveCausalityNatural(rrCausal, { perspectiveSide: me }) : null;
            if (verifiedReroute.nextHopSan) {
                wpBucketKeys = ['WORST_PIECE:REROUTE_2HOP'];
                rerouteAdvice = rrNat?.verbPhrase
                    ? `Start bringing it into play via ${verifiedReroute.san} (${rrNat.verbPhrase}), aiming next for ${verifiedReroute.nextHopSan}.`
                    : `Start bringing it into play via ${verifiedReroute.san}, aiming next for ${verifiedReroute.nextHopSan}.`;
            } else {
                wpBucketKeys = ['WORST_PIECE:REROUTE_1HOP'];
                rerouteAdvice = rrNat?.verbPhrase
                    ? `${verifiedReroute.san} activates it right away and ${rrNat.verbPhrase}.`
                    : `${verifiedReroute.san} activates it right away.`;
            }
        } else if (w.castleAdvice?.readyNow) {
            wpBucketKeys = ['WORST_PIECE:REROUTE_1HOP'];
            rerouteAdvice = `${w.castleAdvice.san} tucks your king safely and brings the rook on ${w.sq} into the game.`;
        } else if (w.unblockingPawnMoves?.length > 0) {
            const upm = w.unblockingPawnMoves.map(x => x.san).slice(0, 2).join(' or ');
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:BISHOP_PAWN_BLOCKED'];
            rerouteAdvice = `Push ${upm} first to open a diagonal for your bishop on ${w.sq}.`;
        } else if (w.castleAdvice && !w.castleAdvice.readyNow && w.castleAdvice.blockers?.length) {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:ROOK_PATIENT'];
            const blockerTxt = w.castleAdvice.blockers.slice(0, 2).map(b => `your ${b}`).join(' and ');
            rerouteAdvice = `Clear ${blockerTxt} first so you can castle ${w.castleAdvice.san === 'O-O-O' ? 'queenside' : 'kingside'} and activate the rook on ${w.sq}.`;
        } else if (w.type === 'n') {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:KNIGHT'];
            rerouteAdvice = `Open a central square or outpost for your knight on ${w.sq} before moving it.`;
        } else if (w.type === 'b' && w.diagnosisKind === 'blocked_by_own_piece') {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:BISHOP_PIECE_BLOCKED'];
            rerouteAdvice = `Clear your ${w.blockerPieceName || 'piece'} off ${w.blockerPieceSq || 'its diagonal'} so the bishop on ${w.sq} opens up.`;
        } else if (w.type === 'b') {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:BISHOP_PAWN_BLOCKED'];
            rerouteAdvice = `Look to open a longer diagonal or trade your bishop on ${w.sq} for an active enemy piece.`;
        } else if (w.type === 'r' && (w.diagnosisKind === 'rook_locked_file' || w.diagnosisKind === 'rook_blocked_own_pawn')) {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:ROOK_CLOSED_FILE'];
            rerouteAdvice = `Use a pawn break to open a file for your rook on ${w.sq} before shifting it.`;
        } else if (w.type === 'r') {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:ROOK_PATIENT'];
            rerouteAdvice = `Keep your rook on ${w.sq} patient until a safer active square opens.`;
        } else {
            wpBucketKeys = ['WORST_PIECE:NO_REROUTE:QUEEN_WAIT'];
            rerouteAdvice = `Keep your queen on ${w.sq} patient until a clear entry line opens.`;
        }

        let text;
        if (wp.pieces.length === 1) {
            text = realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:SINGLE_PIECE'], {
                piece: w.pieceName,
                sq: w.sq,
                diagnosis: naturalDiag,
                rerouteAdvice
            }, `Your only non-pawn piece is the ${w.pieceName} on ${w.sq}, which ${naturalDiag}. ${rerouteAdvice}`, seedBase);
        } else if (w.activityScore >= 26) {
            text = realizeArchetypeParagraph(phraseSelector, ['WORST_PIECE:ALL_ACTIVE'], {
                piece: w.pieceName,
                sq: w.sq,
                rerouteAdvice
            }, `Your pieces are well coordinated overall; the ${w.pieceName} on ${w.sq} has the most room to add extra pressure. ${rerouteAdvice}`, seedBase);
        } else {
            const wpPiece2d = (w.pieceName || '').toUpperCase();
            const wpMode2d = verifiedReroute ? (verifiedReroute.nextHopSan ? '2HOP' : '1HOP') : 'WAIT';
            const wpDiag2d = ['boxed_in', 'back_rank_late', 'back_rank_early', 'knight_rim', 'bad_bishop', 'rook_locked_file', 'low_squares'].includes(w.diagnosisKind)
                ? w.diagnosisKind
                : 'low_squares';
            const wpCompositeKey = `WORST_PIECE:${wpPiece2d}:${wpDiag2d}:${wpMode2d}`;
            text = realizeArchetypeParagraph(phraseSelector, [wpCompositeKey, ...wpBucketKeys], {
                piece: w.pieceName,
                sq: w.sq,
                diagnosis: naturalDiag,
                rerouteSan: verifiedReroute?.san || '',
                hop2San: verifiedReroute?.nextHopSan || '',
                blockerPiece: w.blockerPieceName || 'piece',
                blockerSq: w.blockerPieceSq || '',
                rerouteAdvice,
                oppSide
            }, `Your least active piece is the ${w.pieceName} on ${w.sq}, which ${naturalDiag}. ${rerouteAdvice}`, seedBase);
        }

        const wpTraj = getTrajectory();
        const idlePlies = wpTraj?.sleepingPieces?.[w.sq] || 0;
        const idleMoves = idlePlies >= 14 ? Math.floor(idlePlies / 2) : 0;
        const idleTag = idleMoves >= 7 ? ` (untouched for ${idleMoves} moves)` : '';
        if (idleTag && !text.includes('untouched for')) {
            text = text.replace(`on ${w.sq}`, `on ${w.sq}${idleTag}`);
        }

        return finish({
            text,
            checkedPredicates: [
                `${mySide} ${w.pieceName} on ${w.sq} has lowest activity score (${w.activityScore}, ${w.safeCount} safe squares)`,
                ...(idleMoves >= 7 ? [`Piece has remained unmoved for ${idleMoves} moves`] : []),
                ...(verifiedReroute ? [`Verified legal reroute: ${verifiedReroute.san} (${verifiedReroute.from}->${verifiedReroute.to})`] : [])
            ],
            arrows,
            squares: [w.sq],
            turnRecord: {
                focusMove: verifiedReroute ? analyzeMoveCausality(analysisFen, verifiedReroute.uci, { playerColor: me }) : bestCausal,
                trajectory: wpTraj,
                worstPieceInfo: {
                    ...w,
                    bestReroute: verifiedReroute,
                    totalPieces: wp.pieces.length,
                    activePeers: wp.pieces.slice(-2)
                },
                rootTopic: 'WORST_PIECE'
            }
        });
    }

    // =========================================================================
    // ACTION 10: MY_LAST_MOVE & ACTION 11: THEIR_LAST_MOVE
    // =========================================================================
    if (actionId === 'MY_LAST_MOVE') {
        const lastMine = [...gameHistory].reverse().find(h => h.color === me && h.beforeFen && h.uci);
        if (!lastMine) {
            return finish({
                text: `You have not played a recorded move in this match yet. Make a move first or click "Hint" to plan your turn.`,
                checkedPredicates: []
            });
        }
        let mCausal = analyzeMoveCausality(lastMine.beforeFen, lastMine.uci, { playerColor: me });
        if (!mCausal.ok && lastMine.color) {
            const normBefore = flipTurnFen(lastMine.beforeFen, lastMine.color);
            if (normBefore) mCausal = analyzeMoveCausality(normBefore, lastMine.uci, { playerColor: me });
        }
        if (!mCausal.ok) {
            return finish({ text: `Your last move ${lastMine.san || ''} is on the board.`, checkedPredicates: [] });
        }
        enrichQuietMove(mCausal, lastMine.beforeFen || analysisFen, []);
        const mNat = describeMoveCausalityNatural(mCausal, { perspectiveSide: me });
        if (mCausal.isForcedOnlyMove) {
            const text = realizeFromBank(phraseSelector, 'MY_LAST:FORCED', {
                san: mCausal.san,
                causalCore: mNat.coreSentence,
                causalVerbPhrase: mNat.verbPhrase,
                causalParticipial: mNat.participial
            }, `${mCausal.san} was your only legal move; it ${mNat.verbPhrase}.`, seedBase);
            return finish({
                text,
                checkedPredicates: [`1 legal move existed before ${mCausal.san}`, ...mNat.predicates],
                arrows: [[mCausal.from, mCausal.to]],
                turnRecord: {
                    focusMove: mCausal,
                    lastMoveInfo: { causal: mCausal, nat: mNat, verdict: 'FORCED', wpLoss: 0, altBest: null },
                    rootTopic: 'MY_LAST_MOVE'
                }
            });
        }

        // Check if it hung material or dropped recorded eval!
        const prevEntryIdx = gameHistory.lastIndexOf(lastMine);
        const prevEval = prevEntryIdx > 0 ? gameHistory[prevEntryIdx - 1]?.evalCp : null;
        let wpLoss = 0;
        if (Number.isFinite(prevEval) && Number.isFinite(lastMine.evalCp)) {
            wpLoss = computeWinProbLoss(prevEval, lastMine.evalCp).wpLoss;
        } else if (mCausal.hangsMovedPiece) {
            wpLoss = Math.min(85, 18 + mCausal.hangsMovedPiece.netLossPawns * 9);
        }

        const myTraj = getTrajectory();
        if (wpLoss >= 10 || mCausal.hangsMovedPiece) {
            const altBest = lastMine.bestUci ? analyzeMoveCausality(lastMine.beforeFen, lastMine.bestUci, { playerColor: me }) : null;
            const myTensionRel = detectPrematureTensionRelease(lastMine.beforeFen, mCausal, altBest?.ok ? altBest : null, { playerColor: me, topLines: [] });
            const betterAlternativeClause = (altBest?.ok && altBest.uci !== mCausal.uci)
                ? `Playing ${altBest.san} instead would have held more ground by ${describeMoveCausalityNatural(altBest, { perspectiveSide: me }).participial}.`
                : '';
            let text = realizeFromBank(phraseSelector, 'MY_LAST:MISTAKE', {
                san: mCausal.san,
                oppSide,
                wpLoss: String(Math.max(8, Math.round(wpLoss))),
                flawExplain: mNat.coreSentence,
                causalVerbPhrase: mNat.verbPhrase,
                causalParticipial: mNat.participial,
                betterAlternativeClause
            }, `Your last move ${mCausal.san} gave up real ground because it ${mNat.verbPhrase}. ${betterAlternativeClause}`, seedBase);
            if (myTensionRel?.clause && !text.includes('releases tension too early')) {
                text = `${text} ${myTensionRel.clause}`;
            } else if (myTraj?.samePieceOpening?.note && !text.includes('wait on the back rank')) {
                text = `${text} ${myTraj.samePieceOpening.note}`;
            } else if (myTraj?.earlyQueenRaid?.note && !text.includes('came out early')) {
                text = `${text} ${myTraj.earlyQueenRaid.note}`;
            }
            return finish({
                text,
                checkedPredicates: [
                    ...mNat.predicates,
                    ...(myTensionRel ? [`Premature tension release detected: ${myTensionRel.recapSan}`] : [])
                ],
                arrows: [[mCausal.from, mCausal.to]],
                turnRecord: {
                    focusMove: mCausal,
                    trajectory: myTraj,
                    tensionReleaseInfo: myTensionRel,
                    lastMoveInfo: { causal: mCausal, nat: mNat, verdict: 'MISTAKE', wpLoss, altBest: altBest?.ok ? altBest : null },
                    rootTopic: 'MY_LAST_MOVE'
                }
            });
        }

        const text = realizeFromBank(phraseSelector, 'MY_LAST:GREAT', {
            san: mCausal.san,
            causalCore: mNat.coreSentence,
            causalVerbPhrase: mNat.verbPhrase,
            causalParticipial: mNat.participial
        }, `${mCausal.san} was a strong choice and ${mNat.verbPhrase}.`, seedBase);
        return finish({
            text,
            checkedPredicates: mNat.predicates,
            arrows: [[mCausal.from, mCausal.to]],
            turnRecord: {
                focusMove: mCausal,
                lastMoveInfo: { causal: mCausal, nat: mNat, verdict: 'GREAT', wpLoss: 0, altBest: null },
                rootTopic: 'MY_LAST_MOVE'
            }
        });
    }

    if (actionId === 'THEIR_LAST_MOVE') {
        const lastOpp = [...gameHistory].reverse().find(h => h.color === opp && h.beforeFen && h.uci);
        let oppCausal = enrichQuietMove(lastOpp ? analyzeMoveCausality(lastOpp.beforeFen, lastOpp.uci, { playerColor: me }) : null, lastOpp?.beforeFen || analysisFen, []);
        if (!oppCausal?.ok && beforeFen && beforeFen !== fen) {
            const prevB = safeChess(beforeFen);
            if (prevB && prevB.turn() === opp) {
                for (const m of prevB.moves({ verbose: true })) {
                    const sim = safeChess(beforeFen);
                    sim.move(m);
                    if (sim.fen().split(' ').slice(0, 3).join(' ') === board.fen().split(' ').slice(0, 3).join(' ')) {
                        oppCausal = analyzeMoveCausality(beforeFen, `${m.from}${m.to}${m.promotion || ''}`, { playerColor: me });
                        break;
                    }
                }
            }
        }
        if (!oppCausal?.ok) {
            return finish({
                text: `${oppSide} has not made a recorded move yet. Once they move, click "Their last move" to see their exact idea.`,
                checkedPredicates: []
            });
        }
        const oNat = describeMoveCausalityNatural(oppCausal, { perspectiveSide: me });
        // Only recommend a response when it is ACTUALLY our turn; otherwise we already answered their last move!
        const bestVp = (isMyTurnNow && bestCausal?.ok)
            ? describeMoveCausalityNatural(bestCausal, {
                perspectiveSide: me,
                isEngineSacrifice: ctx.bestIsSacrifice,
                forcedMateIn: ctx.forcedMateForMe
            }).verbPhrase
            : '';
        let counterAdvice = '';
        if (isMyTurnNow && oppCausal.hangsMovedPiece && bestCausal?.ok && bestCausal.to === oppCausal.to) {
            counterAdvice = `They left ${oppCausal.to} hanging, so punish it right away with ${bestCausal.san}!`;
        } else if (isMyTurnNow && bestCausal?.ok && bestCausal.parriesMate) {
            counterAdvice = `Stop that mate threat first with ${bestCausal.san}, which ${bestVp}.`;
        } else if (isMyTurnNow && bestCausal?.ok && bestCausal.captured && bestCausal.seePawns >= 1) {
            counterAdvice = `Cash in right away with ${bestCausal.san}: it ${bestVp}.`;
        } else if (isMyTurnNow && bestCausal?.ok && bestCausal.evadesCapture) {
            counterAdvice = `Save your piece first with ${bestCausal.san}, which ${bestVp}.`;
        } else if (isMyTurnNow && bestCausal?.ok) {
            counterAdvice = phraseSelector.pick('THEIR_LAST:COUNTER', [
                `Meet that with ${bestCausal.san}, which ${bestVp}.`,
                `Reply directly with ${bestCausal.san}: it ${bestVp}.`,
                `Answer on the board with ${bestCausal.san}, since it ${bestVp}.`,
                `Step in with ${bestCausal.san}, which ${bestVp}.`,
                `Play ${bestCausal.san} in reply: it ${bestVp}.`
            ], { seedKey: seedBase });
        }
        let text = realizeFromBank(phraseSelector, 'THEIR_LAST:EXPLAIN', {
            oppSide,
            san: oppCausal.san,
            causalCore: oNat.coreSentence,
            causalVerbPhrase: oNat.verbPhrase,
            causalParticipial: oNat.participial,
            counterAdvice
        }, `${oNat.coreSentence} ${counterAdvice}`, seedBase);
        const oppBp = getBpWitness();
        const newOppPinDef = oppBp?.pindefs?.[0] || null;
        const newOppOverload = oppBp?.overloadedOpp || null;
        const theirFlips = (lastOpp?.beforeFen) ? binPropFlips(lastOpp.beforeFen, board.fen(), me) : null;
        let oppTacticalWitness = null;
        if (isMyTurnNow && newOppPinDef && (newOppPinDef.see || 0) >= 2 && !text.includes(newOppPinDef.target)) {
            oppTacticalWitness = { code: 'PINDEF', ...newOppPinDef };
            text = `${text} That also left their ${PIECE_NAMES[newOppPinDef.pinnedDefenderType] || 'piece'} on ${newOppPinDef.pinnedDefender} pinned, exposing ${newOppPinDef.target}.`;
        } else if (isMyTurnNow && newOppOverload && theirFlips?.gainedMine?.includes('DD')) {
            oppTacticalWitness = newOppOverload;
            text = `${text} Notice their ${PIECE_NAMES[newOppOverload.defenderType] || 'piece'} on ${newOppOverload.defenderSq} is now overloaded guarding ${newOppOverload.targets[0]} and ${newOppOverload.targets[1]}.`;
        }

        return finish({
            text,
            checkedPredicates: [
                ...oNat.predicates,
                ...(oppTacticalWitness?.seed ? [`BinProp witness (${oppTacticalWitness.code}): ${oppTacticalWitness.seed}`] : [])
            ],
            arrows: [
                [oppCausal.from, oppCausal.to],
                ...(bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [])
            ],
            turnRecord: {
                focusMove: bestCausal,
                tacticalWitness: oppTacticalWitness,
                oppLastMoveInfo: {
                    causal: oppCausal,
                    nat: oNat,
                    counterMove: bestCausal,
                    hangsPiece: Boolean(oppCausal.hangsMovedPiece)
                },
                rootTopic: 'THEIR_LAST_MOVE'
            }
        });
    }

    // =========================================================================
    // ACTION 12: MAIN_PLAN (O(log N) ECO Opening Atlas OR StrategicSalience + Book Vault)
    // =========================================================================
    if (actionId === 'MAIN_PLAN') {
        // Short-circuit immediately on forced mate (1, 2, or N): never propose a Move 2 or long-term theme over mate!
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            const pvSteps = ctx.bestPvSeq?.steps || [];
            const mateDesc = ctx.forcedMateForMe === 1
                ? `${bestCausal.san} delivers checkmate immediately!`
                : (pvSteps.length >= 3
                    ? `${bestCausal.san} forces mate in ${ctx.forcedMateForMe}: after ${oppSide} plays ${pvSteps[1].san}, follow up with ${pvSteps[2].san}!`
                    : `${bestCausal.san} forces checkmate in ${ctx.forcedMateForMe} moves!`);
            return finish({
                text: `Forget long-term plans here: ${mateDesc}`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]],
                squares: [bestCausal.to],
                turnRecord: { focusMove: bestCausal }
            });
        }
        if (atlas?.plan && ctx.moveNum <= 10) {
            const sidePlan = me === 'w' ? atlas.plan.whitePlan : atlas.plan.blackPlan;
            if (isOpeningPlanCompatibleWithFen(board, me, sidePlan)) {
                const breaksList = (me === 'w' ? atlas.plan.whiteBreaks : atlas.plan.blackBreaks).join(', ');
                const mpBestNat = bestCausal?.ok
                    ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe })
                    : null;
                const nextStepHint = bestCausal?.ok
                    ? (!isMyTurnNow && oppPendingBest?.san
                        ? `Once ${oppSide} moves (watch for ${oppPendingBest.san}), ${bestCausal.san} fits that plan by ${mpBestNat.participial}.`
                        : `Right now, ${bestCausal.san} fits that plan by ${mpBestNat.participial}.`)
                    : '';
                const styleNote = atlas.isTrickyGambit
                    ? ' This line carries sharp tactical traps, so verify forcing replies carefully.'
                    : (atlas.isTalLine ? ' Expect sharp attacking possibilities.' : '');
                const text = realizeArchetypeParagraph(phraseSelector, ['MAIN_PLAN:OPENING_ATLAS'], {
                    ecoCode: '',
                    openingName: atlas.plan.name,
                    sidePlan,
                    breaksList,
                    nextStepHint
                }, `You are in the ${atlas.plan.name}. ${sidePlan} ${nextStepHint}`, seedBase) + styleNote;

                return finish({
                    text,
                    checkedPredicates: [
                        `Zobrist-64 Opening Atlas match: ${atlas.plan.eco} ${atlas.plan.name}`,
                        ...(atlas.isTrickyGambit ? ['Opening style flag: sharp/tricky gambit'] : []),
                        ...(atlas.isTalLine ? ['Opening style flag: attacking trunk'] : []),
                        ...(atlas.isNimzoLine ? ['Opening style flag: hypermodern/flexible'] : []),
                        ...(bestCausal?.ok ? [`Recommended next step: ${bestCausal.san}`] : [])
                    ],
                    arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                    turnRecord: {
                        focusMove: bestCausal,
                        mainPlanInfo: {
                            theme: 'OPENING_ATLAS',
                            themeLabel: atlas.plan.name,
                            openingName: atlas.plan.name,
                            ecoCode: atlas.plan.eco || '',
                            leadMove: bestCausal
                        },
                        rootTopic: 'MAIN_PLAN'
                    }
                });
            }
        }

        // High-confidence generalized situation schema (Carlsbad, IQP, Locked Chain, Fianchetto holes, OCB, G-N vs B-B, Opp Castling, Rook 7th, Backward Pawn, etc.)
        const strongSit = situationCtx?.primary && situationCtx.primary.ruleScore >= 0.84 && !ctx.inCheckNow && !ctx.isTacticalBoard
            ? situationCtx.primary
            : null;
        if (strongSit) {
            const secSit = situationCtx?.secondary?.ruleScore >= 0.80 ? situationCtx.secondary : null;
            const sitPara = lookupSituationParagraph(strongSit.id, 'MAIN_PLAN', {
                eloBand,
                bindings: strongSit.bindings,
                seedKey: `${seedBase}:mp`,
                secondaryId: secSit?.id || null,
                secondaryBindings: secSit?.bindings || null
            });
            if (sitPara?.text) {
                const miscPlanMin = eloBand === 'CLUB' ? 0.50 : (eloBand === 'ADVANCED' ? 0.68 : 0.60);
                const miscPlanWarn = (situationCtx.topMisconception?.prob >= miscPlanMin)
                    ? lookupSituationParagraph(strongSit.id, 'MISCONCEPTION_WARN', { eloBand, bindings: strongSit.bindings, seedKey: `${seedBase}:mpm` })
                    : null;
                const moveTail = bestCausal?.ok
                    ? ` Start with ${bestCausal.san}, which ${describeMoveCausalityNatural(bestCausal, {
                        perspectiveSide: me,
                        isEngineSacrifice: ctx.bestIsSacrifice,
                        forcedMateIn: ctx.forcedMateForMe,
                        pvSteps: ctx.bestPvSeq?.steps
                    }).verbPhrase}.`
                    : '';
                const miscTail = (miscPlanWarn?.text && !moveTail.includes(miscPlanWarn.text.slice(0, 20))) ? ` ${miscPlanWarn.text}` : '';
                return finish({
                    text: `${sitPara.text}${moveTail}${miscTail}`,
                    checkedPredicates: [
                        `Situation schema: ${sitPara.title} (score ${strongSit.score}, elo ${eloBand})`,
                        ...(miscPlanWarn?.text ? [`Misconception warning surfaced (${situationCtx.topMisconception.id})`] : []),
                        ...(strongSit.topEvidence?.length ? [`Forest features: ${strongSit.topEvidence.slice(0, 3).join(', ')}`] : []),
                        ...(bestCausal?.ok ? [`Concrete lead move: ${bestCausal.san}`] : [])
                    ],
                    arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                    turnRecord: {
                        focusMove: bestCausal,
                        situationId: strongSit.id,
                        mainPlanInfo: {
                            theme: strongSit.id,
                            themeLabel: sitPara.title,
                            leadMove: bestCausal
                        },
                        rootTopic: 'MAIN_PLAN'
                    }
                });
            }
        }

        const topTheme = pickValidatedTheme(analysisFen);
        const themeLabel = getThemeHumanLabel(topTheme, me);
        const bookHit = retrieveBookGuidance(analysisFen, me);
        // Simulate Move 1 BEFORE picking Move 2 so we never reuse a vacated square!
        const simAfterBest = bestCausal?.ok ? bestCausal.fenAfter : board.fen();
        const wpAfter = evaluateWorstPieces(simAfterBest, me);
        const pbAfter = evaluatePawnBreaks(simAfterBest, me);

        let concreteSteps = '';
        const hasReroute = Boolean(
            wpAfter.worst?.bestReroute
            && wpAfter.worst.sq !== bestCausal?.from
            && wpAfter.worst.sq !== bestCausal?.to
            && wpAfter.worst.bestReroute.uci !== bestCausal?.uci
            && !ctx.inCheckNow
        );
        const hasBreak = Boolean(
            !hasReroute
            && pbAfter.soundLevers?.length > 0
            && pbAfter.soundLevers[0].from !== bestCausal?.from
            && pbAfter.soundLevers[0].uci !== bestCausal?.uci
            && !ctx.inCheckNow
        );
        if (bestCausal?.ok) {
            const leadVp = describeMoveCausalityNatural(bestCausal, {
                perspectiveSide: me,
                isEngineSacrifice: ctx.bestIsSacrifice,
                forcedMateIn: ctx.forcedMateForMe,
                pvSteps: ctx.bestPvSeq?.steps
            }).verbPhrase;
            const leadSan = bestCausal.san;
            if (hasReroute) {
                const wpPiece = wpAfter.worst.pieceName;
                const wpSq = wpAfter.worst.sq;
                const wpSan = wpAfter.worst.bestReroute.san;
                concreteSteps = phraseSelector.pick('MAIN_PLAN:STEPS_2_REROUTE', [
                    `Start with ${leadSan} (${leadVp}), then improve your ${wpPiece} on ${wpSq} via ${wpSan}.`,
                    `Lead with ${leadSan} (${leadVp}), then bring your ${wpPiece} from ${wpSq} out via ${wpSan}.`,
                    `Play ${leadSan} first (${leadVp}), and follow up with ${wpSan} for your ${wpPiece} on ${wpSq}.`,
                    `Begin with ${leadSan} (${leadVp}); after that, activate your ${wpPiece} on ${wpSq} via ${wpSan}.`,
                    `Go with ${leadSan} (${leadVp}), then give your ${wpPiece} on ${wpSq} a better job via ${wpSan}.`,
                    `Open with ${leadSan} (${leadVp}), then reroute your ${wpPiece} on ${wpSq} via ${wpSan}.`,
                    `First play ${leadSan} (${leadVp}), then bring your ${wpPiece} on ${wpSq} into play with ${wpSan}.`,
                    `Try ${leadSan} first (${leadVp}), then upgrade your ${wpPiece} on ${wpSq} with ${wpSan}.`
                ], { seedKey: seedBase });
            } else if (hasBreak) {
                const brSan = pbAfter.soundLevers[0].san;
                concreteSteps = phraseSelector.pick('MAIN_PLAN:STEPS_2_BREAK', [
                    `Start with ${leadSan} (${leadVp}), then prepare the ${brSan} pawn break.`,
                    `Lead with ${leadSan} (${leadVp}), then set up the ${brSan} break.`,
                    `Play ${leadSan} first (${leadVp}), and follow up with ${brSan}.`,
                    `Begin with ${leadSan} (${leadVp}); after that, build toward ${brSan}.`
                ], { seedKey: seedBase });
            } else {
                concreteSteps = phraseSelector.pick('MAIN_PLAN:STEPS_1', [
                    `Start with ${leadSan} (${leadVp}).`,
                    `Play ${leadSan} first (${leadVp}).`,
                    `Lead with ${leadSan} (${leadVp}).`,
                    `Begin with ${leadSan} (${leadVp}).`
                ], { seedKey: seedBase });
            }
        } else if (hasReroute) {
            const wpPiece = wpAfter.worst.pieceName;
            const wpSq = wpAfter.worst.sq;
            const wpSan = wpAfter.worst.bestReroute.san;
            concreteSteps = `Improve your ${wpPiece} on ${wpSq} via ${wpSan}.`;
        } else if (hasBreak) {
            concreteSteps = `Prepare the ${pbAfter.soundLevers[0].san} pawn break.`;
        } else {
            concreteSteps = ctx.myRooks > 0
                ? 'Look to activate your rooks on open files while keeping your king safe.'
                : (ctx.myNonPawns === 0
                    ? 'Centralize your king and escort your pawns carefully.'
                    : 'Keep your remaining pieces active and coordinated.');
        }

        const planTheme2d = (ctx.evalCp !== null && ctx.evalCp <= -200) ? 'DEFENSIVE_SURVIVAL' : topTheme;
        const planStep2d = hasReroute ? 'REROUTE'
            : (hasBreak ? 'BREAK'
                : (ctx.isEndgame ? 'ENDGAME'
                    : (bestCausal?.ok && !bestCausal.isQuietPositional ? 'SINGLE_TACTICAL' : 'SINGLE_QUIET')));
        const planKeys = (ctx.evalCp !== null && ctx.evalCp <= -200)
            ? [`MAIN_PLAN:${planTheme2d}:${planStep2d}`, 'MAIN_PLAN:DEFENSIVE_SURVIVAL', 'MAIN_PLAN:STRATEGIC_GENERAL']
            : [`MAIN_PLAN:${planTheme2d}:${planStep2d}`, `MAIN_PLAN:${topTheme}`, 'MAIN_PLAN:STRATEGIC_GENERAL'];
        const text = realizeArchetypeParagraph(phraseSelector, planKeys, {
            themeLabel,
            concreteSteps
        }, `Your main plan here revolves around ${themeLabel}. ${concreteSteps}`, seedBase);
        const mpTraj = getTrajectory();
        const mpBp = (!ctx.inCheckNow && !ctx.isTacticalBoard) ? getBpWitness() : null;
        const mpColorComplex = mpBp?.colorComplex || null;
        const habitTail = mpTraj?.samePieceOpening
            ? ` ${mpTraj.samePieceOpening.note}`
            : (mpTraj?.passiveRetreatStreak
                ? ` ${mpTraj.passiveRetreatStreak.note}`
                : (mpColorComplex?.side === 'opp' && mpColorComplex.holes?.length >= 2
                    ? ` Take advantage of ${oppSide}'s weak ${mpColorComplex.colorName} squares (${mpColorComplex.holes.slice(0, 2).join(', ')}).`
                    : ''));
        const finalPlanText = (!isMyTurnNow && oppPendingBest?.san)
            ? `It is ${oppSide}'s turn first (watch for ${oppPendingBest.san}). Once your turn arrives: ${text}${habitTail}`
            : `${text}${habitTail}`;

        return finish({
            text: finalPlanText,
            checkedPredicates: [
                `Governing strategic theme: ${themeLabel}`,
                ...(bookHit ? [`Matched positional archetype`] : []),
                ...(mpColorComplex ? [`Color complex witness: ${mpColorComplex.colorName} holes on ${mpColorComplex.holes.join(', ')}`] : []),
                ...(mpTraj?.samePieceOpening ? ['Repeated opening piece habit flagged'] : []),
                ...(mpTraj?.passiveRetreatStreak ? ['Passive retreat streak flagged'] : []),
                ...(bestCausal?.ok ? [`Concrete lead move: ${bestCausal.san}`] : [])
            ],
            arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
            turnRecord: {
                focusMove: bestCausal,
                trajectory: mpTraj,
                tacticalWitness: mpColorComplex,
                mainPlanInfo: {
                    theme: topTheme,
                    themeLabel,
                    openingName: '',
                    ecoCode: '',
                    leadMove: bestCausal,
                    hasReroute,
                    hasBreak,
                    wpAfterWorst: wpAfter.worst || null,
                    pbTop: pbAfter.soundLevers?.[0] || null
                },
                rootTopic: 'MAIN_PLAN'
            }
        });
    }

    // =========================================================================
    // ACTION 13: PAWN_BREAKS
    // =========================================================================
    if (actionId === 'PAWN_BREAKS') {
        if (ctx.inCheckNow) {
            return finish({
                text: realizeArchetypeParagraph(phraseSelector, ['PAWN_BREAKS:CHECK_DEFER'], {},
                    'Pawn breaks wait a turn while your king is in check. Get safe first.', seedBase),
                checkedPredicates: [`${mySide} king is currently in check; pawn break analysis deferred`],
                squares: myKing?.sq ? [myKing.sq] : [],
                turnRecord: { focusMove: bestCausal, checkDeferred: true, rootTopic: 'PAWN_BREAKS' }
            });
        }
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            return finish({
                text: `Skip pawn breaks here: ${bestCausal.san} forces checkmate${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' immediately'}!`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]]
            });
        }
        const pb = evaluatePawnBreaks(board.fen(), me);
        // Filter out pawn levers that abandon defenses without capture or drop >= 140cp relative to engine best!
        const safeSoundLevers = (pb.soundLevers || []).filter(lev => {
            const lc = analyzeMoveCausality(analysisFen, lev.uci, { playerColor: me });
            if (!lc.ok) return false;
            if (lc.abandonedDefenses?.length > 0 && !lev.isCapture) return false;
            if (ctx.hasEngineEval && Number.isFinite(bestLine?.cp)) {
                const ml = lines.find(l => l.uci === lev.uci);
                if (ml && Number.isFinite(ml.cp) && (bestLine.cp - ml.cp) >= 140) return false;
            }
            return true;
        });
        // Sort candidate sound pawn levers by situation preferredBreakFiles (e.g., b/a in Carlsbad, g/f/h in KID chain!)
        const prefFiles = situationCtx?.preferredBreakFiles || [];
        if (prefFiles.length > 0 && safeSoundLevers.length > 1) {
            safeSoundLevers.sort((a, b) => {
                const ai = prefFiles.indexOf(a.from[0]);
                const bi = prefFiles.indexOf(b.from[0]);
                const aRank = ai >= 0 ? ai : 99;
                const bRank = bi >= 0 ? bi : 99;
                return aRank - bRank;
            });
        }
        // In locked-chain / opposite-castling storms, highlight the thematic wing pawn push (e.g. g5, g4) ahead of an opposite-wing capture (e.g. cxd5)
        if (
            situationCtx?.primary
            && ['LOCKED_CHAIN_KINGSIDE_STORM', 'OPPOSITE_CASTLING_PAWN_STORM'].includes(situationCtx.primary.id)
            && bestCausal?.ok && bestCausal.piece === 'p' && !bestCausal.captured
            && prefFiles.includes(bestCausal.from[0])
        ) {
            const hasWingLever = safeSoundLevers.some(l => prefFiles.includes(l.from[0]));
            if (!hasWingLever) {
                const sitPbNote = lookupSituationParagraph(situationCtx.primary.id, 'PAWN_BREAKS', {
                    eloBand,
                    bindings: situationCtx.primary.bindings,
                    seedKey: `${seedBase}:pb`
                });
                return finish({
                    text: `Start your ${situationCtx.primary.bindings.attackWing || 'flank'} pawn storm with ${bestCausal.san}.${sitPbNote?.text ? ` ${sitPbNote.text}` : ''}`,
                    checkedPredicates: [
                        `Thematic pawn storm push verified: ${bestCausal.san}`,
                        ...(sitPbNote ? [`Situation break: ${sitPbNote.title}`] : [])
                    ],
                    arrows: [[bestCausal.from, bestCausal.to]],
                    squares: [bestCausal.to, situationCtx.primary.bindings?.oppKingSq].filter(Boolean),
                    turnRecord: {
                        focusMove: bestCausal,
                        situationId: sitPbNote?.situationId || situationCtx.primary.id,
                        pawnBreakInfo: { topBreak: null, preparable: null, alignedBest: bestCausal, mode: 'ALIGN_BEST', myPawnCount: pb.myPawnCount },
                        rootTopic: 'PAWN_BREAKS'
                    }
                });
            }
        }
        if (safeSoundLevers.length > 0) {
            const topB = safeSoundLevers[0];
            const secondB = safeSoundLevers[1];
            const sitPbNote = (situationCtx?.primary?.ruleScore >= 0.85 && prefFiles.includes(topB.from[0]))
                ? lookupSituationParagraph(situationCtx.primary.id, 'PAWN_BREAKS', { eloBand, bindings: situationCtx.primary.bindings, seedKey: `${seedBase}:pb` })
                : null;
            const secondaryBreakTail = secondB
                ? (secondB.isCapture
                    ? `You also have ${secondB.san} as a backup pawn break, opening lines on ${secondB.to}.`
                    : `You also have ${secondB.san} as a backup pawn break, challenging ${oppSide}'s pawns at ${secondB.challengedEnemyPawns.join(' and ')}.`)
                : '';
            const pbPhase2d = ctx.isEndgame ? 'ENDGAME' : (ctx.moveNum <= 10 ? 'OPENING' : 'MIDDLEGAME');
            const breakKeys = topB.isCapture
                ? [`PAWN_BREAKS:${pbPhase2d}:CAPTURE_LEVER`, 'PAWN_BREAKS:CAPTURE_LEVER']
                : [`PAWN_BREAKS:${pbPhase2d}:PUSH_LEVER`, 'PAWN_BREAKS:PUSH_LEVER'];
            const fallbackBreak = topB.isCapture
                ? `Your strongest pawn break right now is ${topB.san}, capturing on ${topB.to} to open lines against ${oppSide}'s structure.`
                : `Your strongest pawn break right now is ${topB.san}, challenging ${oppSide}'s structure at ${topB.challengedEnemyPawns.join(' and ')}.`;
            const baseBreakText = realizeArchetypeParagraph(phraseSelector, breakKeys, {
                breakSan: topB.san,
                breakSq: topB.to,
                fromSq: topB.from,
                capturedName: topB.capturedName || 'pawn',
                oppSide,
                targetsList: topB.challengedEnemyPawns.join(' and '),
                secondaryBreakTail
            }, fallbackBreak, seedBase);
            const text = sitPbNote?.text ? `${baseBreakText} ${sitPbNote.text}` : baseBreakText;

            return finish({
                text,
                checkedPredicates: [
                    `Legal pawn lever verified: ${topB.san} (${topB.from}->${topB.to}, SEE ${topB.seePawns >= 0 ? '+' : ''}${topB.seePawns})`,
                    `Challenges ${oppSide} pawn(s) on ${topB.challengedEnemyPawns.join(', ')}`,
                    ...(sitPbNote ? [`Situation break: ${sitPbNote.title}`] : [])
                ],
                arrows: [[topB.from, topB.to]],
                squares: topB.challengedEnemyPawns,
                turnRecord: {
                    focusMove: analyzeMoveCausality(analysisFen, topB.uci, { playerColor: me }),
                    situationId: sitPbNote?.situationId || null,
                    pawnBreakInfo: { topBreak: topB, preparable: null, alignedBest: null, mode: 'LEVER', myPawnCount: pb.myPawnCount },
                    rootTopic: 'PAWN_BREAKS'
                }
            });
        }
        // Align with Best move when the top engine move IS a pawn push (e.g. 3.c4 or passed-pawn advance)!
        if (bestCausal?.ok && bestCausal.piece === 'p') {
            const pbBestNat = describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, suppressHang: true });
            const pbPhase2d = ctx.isEndgame ? 'ENDGAME' : (ctx.moveNum <= 10 ? 'OPENING' : 'MIDDLEGAME');
            return finish({
                text: realizeArchetypeParagraph(phraseSelector, [`PAWN_BREAKS:${pbPhase2d}:ALIGN_BEST`, 'PAWN_BREAKS:ALIGN_BEST_PAWN_PUSH'], {
                    bestSan: bestCausal.san,
                    bestVp: pbBestNat.verbPhrase
                }, `No direct pawn-on-pawn break is needed here, though advancing ${bestCausal.san} is still your best move (${pbBestNat.verbPhrase}).`, seedBase),
                checkedPredicates: [`No pawn-on-pawn lever required; aligned with top pawn move ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]],
                turnRecord: {
                    focusMove: bestCausal,
                    pawnBreakInfo: { topBreak: null, preparable: null, alignedBest: bestCausal, mode: 'ALIGN_BEST', myPawnCount: pb.myPawnCount },
                    rootTopic: 'PAWN_BREAKS'
                }
            });
        }
        if (pb.preparableLevers?.length > 0 && ctx.myPawns >= 2) {
            const prep = pb.preparableLevers[0];
            const prepReq = prep.blockerPiece
                ? (prep.blockerOwnedByMe
                    ? `you move your ${prep.blockerPieceName} off ${prep.breakSq}`
                    : `you drive ${oppSide}'s ${prep.blockerPieceName} off ${prep.breakSq}`)
                : (ctx.myNonPawns === 0
                    ? `your king backs ${prep.pawnSq} first`
                    : `you back ${prep.pawnSq} with a rook or minor piece first`);
            const pbPhase2d = ctx.isEndgame ? 'ENDGAME' : (ctx.moveNum <= 10 ? 'OPENING' : 'MIDDLEGAME');
            const text = realizeArchetypeParagraph(phraseSelector, [`PAWN_BREAKS:${pbPhase2d}:PREPARE`, 'PAWN_BREAKS:PREPARE'], {
                pawnSq: prep.pawnSq,
                prepSq: prep.breakSq,
                targetsList: prep.challengedEnemyPawns.join(' and '),
                prepRequirement: prepReq
            }, `Prepare the ${prep.pawnSq}-${prep.breakSq} pawn break by making sure ${prepReq}.`, seedBase);

            return finish({
                text,
                checkedPredicates: [`Preparable pawn lever identified: ${prep.pawnSq}->${prep.breakSq} against ${prep.challengedEnemyPawns.join(', ')}`],
                squares: [prep.pawnSq, prep.breakSq],
                turnRecord: {
                    focusMove: bestCausal,
                    pawnBreakInfo: { topBreak: null, preparable: prep, alignedBest: null, mode: 'PREPARE', myPawnCount: pb.myPawnCount },
                    rootTopic: 'PAWN_BREAKS'
                }
            });
        }

        const pbNonePhase2d = ctx.isEndgame ? 'ENDGAME' : (ctx.moveNum <= 10 ? 'OPENING' : 'MIDDLEGAME');
        const wpPb = evaluateWorstPieces(board.fen(), me);
        const insteadAction = bestCausal?.ok
            ? `Play ${bestCausal.san} instead (${describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, suppressHang: true }).verbPhrase}).`
            : (wpPb.worst
                ? `Focus on your ${wpPb.worst.pieceName} on ${wpPb.worst.sq} first.`
                : (myKing?.sq ? `Improve your king from ${myKing.sq} first.` : 'Improve your piece placement before pushing pawns.'));
        const text = ctx.myPawns === 0
            ? realizeArchetypeParagraph(phraseSelector, ['PAWN_BREAKS:NO_PAWNS'], {},
                'You have no pawns left on the board, so pawn breaks no longer apply here.', seedBase)
            : (ctx.isPureKingPawn
                ? realizeArchetypeParagraph(phraseSelector, [`PAWN_BREAKS:${pbNonePhase2d}:NONE_KP`, 'PAWN_BREAKS:NONE_KP'], { insteadAction },
                    `No sharp pawn break stands out right now. ${insteadAction}`, seedBase)
                : realizeArchetypeParagraph(phraseSelector, [`PAWN_BREAKS:${pbNonePhase2d}:NONE_PIECES`, 'PAWN_BREAKS:NONE_PIECES'], { insteadAction },
                    `There is no profitable pawn break available right now. ${insteadAction}`, seedBase));
        return finish({
            text,
            checkedPredicates: [`0 sound pawn levers available among ${pb.myPawnCount} ${mySide} pawns`],
            turnRecord: {
                focusMove: bestCausal,
                pawnBreakInfo: {
                    topBreak: null,
                    preparable: null,
                    alignedBest: null,
                    mode: ctx.myPawns === 0 ? 'NO_PAWNS' : 'NONE',
                    myPawnCount: pb.myPawnCount
                },
                rootTopic: 'PAWN_BREAKS'
            }
        });
    }

    // =========================================================================
    // ACTION 14: TRADES (`Trade or keep?`)
    // =========================================================================
    if (actionId === 'TRADES') {
        if (ctx.inCheckNow) {
            return finish({
                text: realizeArchetypeParagraph(phraseSelector, ['TRADES:CHECK_DEFER'], {},
                    'Your king is in check, so hold off on trade planning for this turn.', seedBase),
                checkedPredicates: [`${mySide} king is currently in check; trade policy deferred`],
                squares: myKing?.sq ? [myKing.sq] : [],
                turnRecord: { focusMove: bestCausal, checkDeferred: true, rootTopic: 'TRADES' }
            });
        }
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            return finish({
                text: `No need to trade pieces here: ${bestCausal.san} forces checkmate${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' right now'}!`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]]
            });
        }
        if (ctx.isPureKingPawn) {
            const tr = evaluatePieceTrades(board.fen(), me, ctx.evalCp);
            const text = realizeArchetypeParagraph(phraseSelector, ['TRADES:KP_ENDGAME'], {
                myMat: String(tr.myMaterial),
                oppMat: String(tr.oppMaterial),
                oppSide
            }, `This is a pure king-and-pawn endgame (${tr.myMaterial} vs ${tr.oppMaterial} pawns), so there are no pieces left to trade. Focus on king activity, opposition, and passed pawns.`, seedBase);
            return finish({
                text,
                checkedPredicates: [`0 minor or major pieces remain on either side (pure K+P endgame)`],
                turnRecord: {
                    focusMove: bestCausal,
                    tradeInfo: { ...tr, mode: 'KP_ENDGAME', featuredTrade: null },
                    rootTopic: 'TRADES'
                }
            });
        }
        const tr = evaluatePieceTrades(board.fen(), me, ctx.evalCp);
        if (ctx.myNonPawns === 0 || ctx.oppNonPawns === 0) {
            const whoHasNone = ctx.myNonPawns === 0 ? 'You have' : `${oppSide} has`;
            const text = realizeArchetypeParagraph(phraseSelector, ['TRADES:ONE_SIDE_PAWNS_ONLY'], {
                whoHasNone,
                myMat: String(tr.myMaterial),
                oppMat: String(tr.oppMaterial),
                oppSide
            }, `${whoHasNone} only pawns and a king left (${tr.myMaterial} vs ${tr.oppMaterial} points), so piece-for-piece swaps are not on the table.`, seedBase);
            return finish({
                text,
                checkedPredicates: [`Material count verified: ${mySide} ${tr.myMaterial} vs ${oppSide} ${tr.oppMaterial}`],
                turnRecord: {
                    focusMove: bestCausal,
                    tradeInfo: { ...tr, mode: 'ONE_SIDE_PAWNS_ONLY', featuredTrade: null },
                    rootTopic: 'TRADES'
                }
            });
        }
        // Disable "cramped camp" advice in early open positions!
        const effectivePolicy = (tr.policy === 'TRADE_ONE_PAIR_FOR_SPACE' && ctx.moveNum <= 8)
            ? 'SELECTIVE'
            : tr.policy;
        const effectiveRationale = effectivePolicy === tr.policy
            ? tr.rationale
            : 'Keep your pieces flexible and trade only when it improves your remaining setup or wins material.';
        let policyHeadline = 'Trade selectively, only when an exchange upgrades your remaining pieces.';
        let policyShort = 'be selective with trades';
        if (effectivePolicy === 'TRADE_PIECES_KEEP_PAWNS') {
            policyHeadline = 'Welcome clean piece trades, while keeping pawns on the board.';
            policyShort = 'trade pieces, keep pawns';
        } else if (effectivePolicy === 'AVOID_PIECE_TRADES_TRADE_PAWNS') {
            policyHeadline = 'Keep pieces on the board and look to trade pawns instead.';
            policyShort = 'avoid piece swaps, trade pawns';
        } else if (effectivePolicy === 'TRADE_ONE_PAIR_FOR_SPACE') {
            policyHeadline = 'Trading one pair of minor pieces gives your cramped pieces more room to move.';
            policyShort = 'swap one minor piece pair for room';
        }

        let concreteTradesTail = 'No immediate piece-for-piece trade is sitting on the board this turn.';
        let featuredTrade = null;
        const arrows = [];
        if (tr.winningCaptures.length > 0) {
            const wc = tr.winningCaptures.find(c => {
                const sim = safeChess(analysisFen);
                const mv = sim?.move({ from: c.from, to: c.to, promotion: c.uci?.[4] || undefined });
                if (!mv || !sim) return false;
                if (sim.moves().some(san => san.includes('#'))) return false;
                // Don't endorse a "winning capture" if it loses >= 60cp vs bestLine or allows an immediate winning counter-capture!
                if (ctx.hasEngineEval && Number.isFinite(bestLine?.cp)) {
                    const ml = lines.find(l => l.uci === c.uci);
                    if (ml && Number.isFinite(ml.cp) && (bestLine.cp - ml.cp) >= 80) return false;
                }
                const afterTh = evaluateImmediateThreats(sim.fen(), me);
                if (afterTh.threats?.some(t => t.kind === 'WINNING_CAPTURE' && t.seeGain >= 1 && t.to !== c.to)) return false;
                return true;
            }) || null;
            if (wc) {
                featuredTrade = wc;
                const simRecap = safeChess(analysisFen);
                const mvRecap = simRecap?.move({ from: wc.from, to: wc.to, promotion: wc.uci?.[4] || undefined });
                const hasRecap = Boolean(mvRecap && simRecap && simRecap.moves({ verbose: true }).some(om => om.to === wc.to));
                concreteTradesTail = hasRecap
                    ? `Also check ${wc.san}, which wins ${oppSide}'s ${wc.theirPiece} on ${wc.to} through a trade sequence.`
                    : `Even better, ${wc.san} wins ${oppSide}'s ${wc.theirPiece} outright.`;
                arrows.push([wc.from, wc.to]);
            }
        } else if (tr.equalTrades.length > 0) {
            const eq = tr.equalTrades[0];
            featuredTrade = eq;
            const eqCausal = analyzeMoveCausality(analysisFen, eq.uci, { playerColor: me });
            const eqNat = eqCausal?.ok ? describeMoveCausalityNatural(eqCausal, { perspectiveSide: me }) : null;
            const eqTensionRel = (eq.uci !== bestCausal?.uci)
                ? detectPrematureTensionRelease(analysisFen, eqCausal, bestCausal, { playerColor: me, topLines: lines })
                : null;
            const eqBestReason = (eqNat?.verbPhrase && !/^(?:trades off|swaps off)\b/i.test(eqNat.verbPhrase))
                ? `, since it ${eqNat.verbPhrase}`
                : (eqCausal?.directWinningTargets?.length
                    ? `, removing ${oppSide}'s ${eq.theirPiece} while pressuring ${eqCausal.directWinningTargets[0].pieceName} on ${eqCausal.directWinningTargets[0].sq}`
                    : (eq.myPiece === 'knight' && eq.theirPiece === 'bishop'
                        ? `, since it removes ${oppSide}'s bishop on ${eq.to} and reshapes their pawn structure`
                        : `, since it removes ${oppSide}'s active ${eq.theirPiece} on ${eq.to}`));
            concreteTradesTail = eq.uci === bestCausal?.uci
                ? `${eq.san} (${eq.myPiece} for ${oppSide}'s ${eq.theirPiece}) is your strongest concrete move on this turn${eqBestReason}.`
                : (eqTensionRel?.clause
                    ? `Holding tension beats ${eq.san}: after ${eqTensionRel.recapSan}, ${oppSide}'s ${eqTensionRel.recapPieceName} ${eqTensionRel.developsPiece ? 'develops' : 'activates'} for free.`
                    : (effectivePolicy === 'AVOID_PIECE_TRADES_TRADE_PAWNS'
                        ? `Skip the equal swap ${eq.san} unless concrete tactics force your hand.`
                        : `Available equal exchange on this turn: ${eq.san} (${eq.myPiece} for ${oppSide}'s ${eq.theirPiece}).`));
            arrows.push([eq.from, eq.to]);
        }

        const trBand2d = tr.materialDiff >= 3 ? 'UP_BIG'
            : (tr.materialDiff >= 1 ? 'UP_SLIGHT'
                : (tr.materialDiff <= -3 ? 'DOWN_BIG' : (tr.materialDiff <= -1 ? 'DOWN_SLIGHT' : 'EVEN')));
        const trPosture2d = effectivePolicy === 'TRADE_PIECES_KEEP_PAWNS' ? 'SIMPLIFY'
            : (effectivePolicy === 'AVOID_PIECE_TRADES_TRADE_PAWNS' ? 'AVOID_SWAPS'
                : (effectivePolicy === 'TRADE_ONE_PAIR_FOR_SPACE' ? 'SPACE_RELIEF' : 'MINOR_STRUCT'));
        const tradeBucketKey = effectivePolicy === 'TRADE_PIECES_KEEP_PAWNS'
            ? (tr.materialDiff >= 2 ? [`TRADES:${trBand2d}:${trPosture2d}`, 'TRADES:AHEAD_POLICY'] : [`TRADES:${trBand2d}:${trPosture2d}`, 'TRADES:AHEAD_POSITIONAL'])
            : (effectivePolicy === 'AVOID_PIECE_TRADES_TRADE_PAWNS'
                ? [`TRADES:${trBand2d}:${trPosture2d}`, 'TRADES:BEHIND_POLICY']
                : (effectivePolicy === 'TRADE_ONE_PAIR_FOR_SPACE'
                    ? [`TRADES:${trBand2d}:${trPosture2d}`, 'TRADES:SPACE_RELIEF']
                    : [`TRADES:${trBand2d}:${trPosture2d}`, 'TRADES:SELECTIVE_POLICY']));
        // Situation-specific trade wisdom (IQP owner keeps minors, anti-IQP trades minors, OCB middlegame keeps/trades queens, G-N vs B-B keeps knight, etc.)
        const secSitTr = situationCtx?.secondary?.ruleScore >= 0.80 ? situationCtx.secondary : null;
            const sitTradeObj = (situationCtx?.primary?.ruleScore >= 0.84 && situationCtx.primary.tradeRule !== 'NEUTRAL')
                ? lookupSituationParagraph(situationCtx.primary.id, 'TRADES', {
                    eloBand,
                    bindings: situationCtx.primary.bindings,
                    seedKey: `${seedBase}:tr`,
                    secondaryId: secSitTr?.id || null,
                    secondaryBindings: secSitTr?.bindings || null
                })
                : null;
            const trForestConf = situationCtx?.tradeDirective?.forestConfidence || 0;
            const trForestPol = situationCtx?.tradeDirective?.forestPolicy || '';
            let forestTradeNote = '';
            if (!sitTradeObj && effectivePolicy === 'SELECTIVE' && trForestConf >= 0.62) {
                if (trForestPol === 'TRADE_MINORS' && tr.materialDiff >= 0) forestTradeNote = ' Simplifying a pair of minor pieces fits the structure here.';
                else if (trForestPol === 'KEEP_MINORS' && tr.materialDiff <= 0) forestTradeNote = ' Keeping minor pieces on the board preserves active chances here.';
                else if (trForestPol === 'TRADE_QUEENS' && ctx.totalQueens >= 2 && tr.materialDiff >= 0) forestTradeNote = ' Trading queens reduces counterplay in this pawn layout.';
                else if (trForestPol === 'KEEP_QUEENS' && ctx.totalQueens >= 2 && tr.materialDiff <= 0) forestTradeNote = ' Keeping queens on keeps your dynamic counterplay alive.';
            }
            const text = (sitTradeObj?.text
                ? `${sitTradeObj.text}${featuredTrade ? ` ${concreteTradesTail}` : ''}`
                : realizeArchetypeParagraph(phraseSelector, tradeBucketKey, {
                    myMat: String(tr.myMaterial),
                    oppMat: String(tr.oppMaterial),
                    oppSide,
                    concreteTradesTail
                }, `${policyHeadline} ${effectiveRationale} ${concreteTradesTail}`, seedBase)) + forestTradeNote;

            return finish({
                text,
                checkedPredicates: [
                    `Material count verified: ${mySide} ${tr.myMaterial} vs ${oppSide} ${tr.oppMaterial}`,
                    `${tr.winningCaptures.length} winning captures and ${tr.equalTrades.length} equal piece trades currently legal`,
                    ...(sitTradeObj ? [`Situation trade rule: ${sitTradeObj.title}`] : []),
                    ...(forestTradeNote ? [`tradeForest recommendation: ${trForestPol} (${Math.round(trForestConf * 100)}%)`] : [])
                ],
            arrows,
            turnRecord: {
                focusMove: bestCausal,
                situationId: sitTradeObj?.situationId || null,
                tradeInfo: {
                    ...tr,
                    policy: effectivePolicy,
                    effectivePolicy,
                    featuredTrade,
                    mode: effectivePolicy,
                    sitTradeRule: situationCtx?.primary?.ruleScore >= 0.84 ? situationCtx.primary.tradeRule : null,
                    sitTradeText: sitTradeObj?.text || null
                },
                rootTopic: 'TRADES'
            }
        });
    }

    // =========================================================================
    // ACTION 15: KING_SAFETY (Direct audit of BOTH kings!)
    // =========================================================================
    if (actionId === 'KING_SAFETY') {
        const ks = evaluateKingSafetyAudit(board.fen(), me);
        const mk = ks.myKing;
        const ok = ks.oppKing;
        const describeKing = (k, poss) => {
            if (!k) return 'off the board';
            if ((k.side === me && ctx.forcedMateAgainstMe !== null) || (k.side === opp && ctx.forcedMateForMe !== null)) {
                return 'in a forced mating net';
            }
            if (k.inCheckNow) {
                return k.stuckInCenter ? 'currently in check in the center' : 'currently in check';
            }
            const parts = [];
            if (k.isEndgame && k.dangerScore < 20) {
                parts.push(k.activeInEndgame
                    ? 'actively centralized for the endgame'
                    : 'safe for the endgame and ready to step toward the center');
            } else {
                if (k.stuckInCenter && k.status === 'SAFE') {
                    parts.push(k.canCastleShort || k.canCastleLong
                        ? 'still on its starting square with castling available'
                        : 'still in the center');
                } else {
                    if (k.status === 'SAFE' && k.walkedOut) parts.push('safe for now');
                    else if (k.status === 'SAFE') parts.push('well sheltered');
                    else if (k.status === 'DRAFTY') parts.push('slightly drafty');
                    else parts.push('exposed to direct fire');

                    if (k.isCastled) {
                        parts.push(k.status === 'SAFE' && k.openFilesNearKing.length === 0 && k.zoneAttackers.length === 0
                            ? 'behind intact castled shelter'
                            : 'after castling');
                    } else if (k.inFianchettoShelter) {
                        parts.push('tucked inside a fianchetto shelter');
                    } else if (k.walkedOut) {
                        const homeRank = k.side === 'w' ? '1' : '8';
                        parts.push(k.kingSq[1] === homeRank
                            ? 'though uncastled off its home square'
                            : 'though it has stepped off the back rank');
                    } else if (k.stuckInCenter && (k.canCastleShort || k.canCastleLong)) {
                        parts.push('still uncastled in the center with castling available');
                    } else if (k.stuckInCenter) {
                        parts.push('stranded in the center');
                    }
                }
            }

            const extraNotes = [];
            if (k.openFilesNearKing.length > 1) {
                const fileList = k.openFilesNearKing.length === 2
                    ? `${k.openFilesNearKing[0]}- and ${k.openFilesNearKing[1]}-files`
                    : `${k.openFilesNearKing.slice(0, -1).map(f => `${f}-`).join(', ')}, and ${k.openFilesNearKing.at(-1)}-files`;
                extraNotes.push(`the open ${fileList} are nearby`);
            } else if (k.openFilesNearKing.length === 1) {
                extraNotes.push(`the open ${k.openFilesNearKing[0]}-file is nearby`);
            }
            if (k.zoneAttackers.length > 0) {
                const cnt = k.zoneAttackers.length;
                extraNotes.push(`${cnt} enemy ${cnt === 1 ? 'piece is' : 'pieces are'} pressuring ${poss} king zone`);
            } else if (!k.isEndgame && k.zonePawnAttackers?.length > 0) {
                const pcnt = k.zonePawnAttackers.length;
                extraNotes.push(`${pcnt} enemy ${pcnt === 1 ? 'pawn is' : 'pawns are'} probing ${poss} king shelter`);
            }
            if (extraNotes.length > 0) parts.push(`and ${extraNotes.join(' and ')}`);
            return parts.join(', ');
        };

        const pickKs = (k, arr) => phraseSelector.pick(k, arr, { seedKey: seedBase });
        let kingActionAdvice = ks.isEndgame && ks.totalQueens === 0
            ? pickKs('KS:QUEENS_OFF', [
                'With queens off the board, king activity and passed pawns drive the game.',
                'Queens are gone, so centralizing your king matters more than tucking it away.',
                'Without queens to fear, march your king into the fight.',
                'No queens remain, making an active king a major endgame asset.',
                'Since queens are traded, bring your king closer to the pawn action.',
                'In a queenless endgame, king activity often beats passive shelter.',
                'Use your king aggressively toward the center now that queens are off.',
                'King centralization pays off immediately once queens leave the board.',
                'Focus on marching your king toward key squares rather than hiding back.',
                'An active king outweighs passive pawn cover in this queenless phase.',
                'Treat your king as a fighting piece now that mating attacks have faded.',
                'Every tempo spent activating your king strengthens your endgame grip.',
                'Bring your king up to support your pawns and block the opponent\'s.',
                'Endgame priority stays simple: walk your king into the center.'
            ])
            : (ks.isEndgame
                ? pickKs('KS:ENDGAME_QUEENS', [
                    'In this endgame, keep an eye on remaining queen checks while activating your king.',
                    'Queens are still around, so balance king activity with perpetual-check defense.',
                    'Even in the endgame, respect queen checks before stepping into open lines.'
                ])
                : (ks.totalQueens === 0 && (mk.canCastleShort || mk.canCastleLong)
                    ? pickKs('KS:QL_MIDDLE_CASTLE', [
                        'Queens are off, though rooks and minors remain active, so castling still connects your rooks right away.',
                        'Even without queens, tucking the king safely and connecting rooks keeps the center under control.'
                    ])
                    : (() => {
                        const ksBestNat = bestCausal?.ok
                            ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, suppressHang: true })
                            : null;
                        if (bestCausal?.ok && ksBestNat?.verbPhrase) {
                            return pickKs('KS:BOTH_SECURE_MOVE', [
                                `Neither king faces immediate danger, shifting priority to ${bestCausal.san} (${ksBestNat.verbPhrase}).`,
                                `Both shelters hold steady, leaving you free to play ${bestCausal.san} (${ksBestNat.verbPhrase}).`,
                                `King safety is balanced right now, so focus on ${bestCausal.san}, which ${ksBestNat.verbPhrase}.`
                            ]);
                        }
                        return pickKs('KS:BOTH_SECURE', [
                            'Neither king faces immediate danger, so fight for central squares and pawn breaks.',
                            'Both shelters hold steady, keeping the fight focused on the center.'
                        ]);
                    })()));
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            kingActionAdvice = `Decisive moment: ${oppSide}'s king on ${ok.kingSq} gets mated${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' right now'} after ${bestCausal.san}!`;
        } else if (ctx.inCheckNow) {
            kingActionAdvice = `Resolve the check with ${bestCausal?.san || 'a legal evasion'} before worrying about long-term shelter.`;
        } else if (mk.dangerScore >= 30 && mk.stuckInCenter && (mk.canCastleShort || mk.canCastleLong)) {
            kingActionAdvice = pickKs('KS:CASTLE_NOW', [
                'Prioritize getting your king castled out of the center before opening any files.',
                'Castle soon so your king leaves the central files before play sharpens.',
                'Tuck your king to safety via castling first, then launch central action.',
                'Make castling a top priority while the center is still fluid.'
            ]);
        } else if (mk.dangerScore >= 35) {
            kingActionAdvice = pickKs('KS:DEFEND_KING', [
                'Keep defenders close to your king and trade off enemy heavy attackers.',
                'Reinforce the squares around your king before chasing distant targets.',
                'Bring defensive pieces back and neutralize the strongest attacker aiming at your king.'
            ]);
        } else if (ok.dangerScore >= 30) {
            kingActionAdvice = pickKs('KS:ATTACK_KING', [
                `Open central and flank lines toward ${oppSide}'s king on ${ok.kingSq} while their shelter is compromised.`,
                `Keep the initiative high and steer heavy pieces toward ${oppSide}'s loose king on ${ok.kingSq}.`,
                `Look for pawn breaks or checks that exploit ${oppSide}'s shaky king on ${ok.kingSq}.`
            ]);
        }

        // Collapse shared base status cleanly so we never repeat "well sheltered, behind intact castled shelter" twice!
        const myDesc = describeKing(mk, 'your');
        const oppDesc = describeKing(ok, 'their');
        const baseStatusOf = k => {
            if (!k) return 'off the board';
            if (k.isEndgame && k.dangerScore < 20) {
                return k.activeInEndgame ? 'actively centralized for the endgame' : 'safe for the endgame';
            }
            if (k.isCastled) return k.status === 'SAFE' ? 'well sheltered behind castled pawns' : (k.status === 'DRAFTY' ? 'slightly drafty after castling' : 'exposed after castling');
            if (k.inFianchettoShelter) return k.status === 'SAFE' ? 'tucked inside a fianchetto shelter' : (k.status === 'DRAFTY' ? 'slightly drafty inside its fianchetto' : 'exposed despite its fianchetto');
            if (k.stuckInCenter) return (k.canCastleShort || k.canCastleLong) ? 'still uncastled in the center with castling available' : 'stranded in the center';
            if (k.walkedOut) return 'displaced off the back rank';
            return k.status === 'SAFE' ? 'well sheltered' : (k.status === 'DRAFTY' ? 'slightly drafty' : 'exposed');
        };
        const extraOf = (k, poss) => {
            const notes = [];
            if (k.openFilesNearKing.length > 1) {
                const fl = k.openFilesNearKing.length === 2 ? `${k.openFilesNearKing[0]}- and ${k.openFilesNearKing[1]}-files` : `${k.openFilesNearKing.slice(0, -1).map(f => `${f}-`).join(', ')}, and ${k.openFilesNearKing.at(-1)}-files`;
                notes.push(`the open ${fl} are nearby`);
            } else if (k.openFilesNearKing.length === 1) notes.push(`the open ${k.openFilesNearKing[0]}-file is nearby`);
            if (k.zoneAttackers.length > 0) notes.push(`${k.zoneAttackers.length} enemy ${k.zoneAttackers.length === 1 ? 'piece is' : 'pieces are'} pressuring ${poss} king zone`);
            else if (!k.isEndgame && k.zonePawnAttackers?.length > 0) notes.push(`${k.zonePawnAttackers.length} enemy ${k.zonePawnAttackers.length === 1 ? 'pawn is' : 'pawns are'} probing ${poss} king`);
            return notes.join(' and ');
        };
        const myBase = baseStatusOf(mk);
        const oppBase = baseStatusOf(ok);
        const myEx = extraOf(mk, 'your');
        const oppEx = extraOf(ok, 'their');
        const liveTh = evaluateImmediateThreats(analysisFen, me);
        const liveMateThreat = (liveTh?.threats || []).find(t => t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'MATE_IN_ONE' || t.kind === 'FORCED_MATE_NET') || null;
        const liveBigCapture = (liveTh?.threats || []).find(t => t.kind === 'WINNING_CAPTURE' && t.seeGain >= 3) || null;
        const geomForKs = ks.isEndgame ? analyzeBoardGeometryAndCoreMechanics(analysisFen, bestCausal, { playerColor: me }) : null;
        if (ks.isEndgame && liveBigCapture && bestCausal?.ok && !liveMateThreat && !ctx.inCheckNow) {
            kingActionAdvice = `Handle the immediate tactical threat (${liveBigCapture.san}) first with ${bestCausal.san} before worrying about slow king marches.`;
        }
        let text;
        if (liveMateThreat) {
            const mateDesc = liveMateThreat.kind === 'BACK_RANK_MATE_NET'
                ? `a forced back-rank checkmate threat via ${liveMateThreat.san}`
                : `an immediate checkmate threat via ${liveMateThreat.san}`;
            text = `Your king on ${mk.kingSq} is in immediate danger from ${mateDesc}, even though its pawn shelter looks intact. ${oppSide}'s king on ${ok.kingSq} is ${oppBase}. Stop ${liveMateThreat.san} first with ${bestCausal?.san || 'a direct defense'}.`;
        } else if (ks.isEndgame && geomForKs?.oppBackRankJail?.isBackRankTrapped) {
            const shOpp = geomForKs.oppBackRankJail.blockingShelterSquares.join(', ');
            text = `Your king on ${mk.kingSq} is ${myBase}${myEx ? ` (${myEx})` : ''}, while ${oppSide}'s king on ${ok.kingSq} is still trapped on the back rank behind ${shOpp}, so watch for back-rank checkmate ideas. ${kingActionAdvice}`;
        } else if (myBase === oppBase && !ctx.inCheckNow && ctx.forcedMateForMe === null && ctx.forcedMateAgainstMe === null) {
            const pluralBase = myBase.replace(/\bits home square\b/g, 'their home squares');
            if (!myEx && !oppEx) {
                text = realizeArchetypeParagraph(phraseSelector, ['KING_SAFETY:SYMMETRIC'], {
                    myKingSq: mk.kingSq,
                    oppKingSq: ok.kingSq,
                    oppSide,
                    sharedStatus: pluralBase,
                    kingActionAdvice
                }, `Both kings (${mk.kingSq} and ${ok.kingSq}) are ${pluralBase}. ${kingActionAdvice}`, seedBase);
            } else {
                const detailParts = [];
                if (myEx) detailParts.push(`around ${mk.kingSq}, ${myEx}`);
                if (oppEx) detailParts.push(`around ${ok.kingSq}, ${oppEx}`);
                text = `Both kings (${mk.kingSq} and ${ok.kingSq}) are ${pluralBase}; ${detailParts.join('; ')}. ${kingActionAdvice}`;
            }
        } else {
            const myFileIdx = 'abcdefgh'.indexOf((mk.kingSq || 'e')[0]);
            const oppFileIdx = 'abcdefgh'.indexOf((ok.kingSq || 'e')[0]);
            const ksWing2d = (!mk.isCastled && !ok.isCastled)
                ? 'CENTER'
                : (mk.isCastled && ok.isCastled
                    ? (((myFileIdx >= 4 && oppFileIdx >= 4) || (myFileIdx <= 3 && oppFileIdx <= 3)) ? 'SAME_SIDE' : 'OPPOSITE')
                    : (mk.isCastled ? 'ME_CASTLED' : 'OPP_CASTLED'));
            const ksCompositeKey = `KING_SAFETY:${mk.status}:${ok.status}:${ksWing2d}`;
            text = realizeArchetypeParagraph(phraseSelector, [ksCompositeKey, 'KING_SAFETY:AUDIT'], {
                myKingSq: mk.kingSq,
                oppKingSq: ok.kingSq,
                oppSide,
                myStatusDesc: myDesc,
                oppStatusDesc: oppDesc,
                kingActionAdvice
            }, `Your king on ${mk.kingSq} is ${myDesc}. ${oppSide}'s king on ${ok.kingSq} is ${oppDesc}. ${kingActionAdvice}`, seedBase);
        }

        // Override generic king-safety prose when a fianchetto lost its guardian bishop or opposite-side castling race is live!
        const ksSit = situationCtx?.primary && ['FIANCHETTO_COLOR_COMPLEX_HOLES', 'OWN_FIANCHETTO_COLOR_VULNERABILITY', 'OPPOSITE_CASTLING_PAWN_STORM'].includes(situationCtx.primary.id)
            ? situationCtx.primary
            : situationCtx?.candidates?.find(c => ['FIANCHETTO_COLOR_COMPLEX_HOLES', 'OWN_FIANCHETTO_COLOR_VULNERABILITY', 'OPPOSITE_CASTLING_PAWN_STORM'].includes(c.id));
        const ksOverride = situationCtx?.kingSafetyOverride || null;
        if (ksSit && !ctx.inCheckNow && ctx.forcedMateForMe === null && ctx.forcedMateAgainstMe === null) {
            const ksPara = lookupSituationParagraph(ksSit.id, 'KING_SAFETY', { eloBand, bindings: ksSit.bindings, seedKey: `${seedBase}:ks` });
            if (ksPara?.text) {
                const urgentTail = (ctx.inCheckNow || (mk.dangerScore >= 30 && mk.stuckInCenter && (mk.canCastleShort || mk.canCastleLong)))
                    ? ` ${kingActionAdvice}`
                    : '';
                const hasMyK = mk.kingSq && new RegExp(`\\b${mk.kingSq}\\b`, 'i').test(ksPara.text);
                const hasOppK = ok.kingSq && new RegExp(`\\b${ok.kingSq}\\b`, 'i').test(ksPara.text);
                const otherKingTail = !hasMyK && mk.kingSq
                    ? ` Your king on ${mk.kingSq} is ${myBase}.`
                    : (!hasOppK && ok.kingSq ? ` ${oppSide}'s king on ${ok.kingSq} is ${oppBase}.` : '');
                text = `${ksPara.text}${otherKingTail}${urgentTail}`.trim();
            } else if (ksOverride) {
                text = `${text} ${ksOverride}`.trim();
            }
        } else if (ksOverride && !ctx.inCheckNow && ctx.forcedMateForMe === null && ctx.forcedMateAgainstMe === null) {
            text = `${text} ${ksOverride}`.trim();
        }

        return finish({
            text,
            checkedPredicates: [
                `${mySide} king verified on ${mk.kingSq} (${mk.status}, danger score ${mk.dangerScore})`,
                `${oppSide} king verified on ${ok.kingSq} (${ok.status}, danger score ${ok.dangerScore})`,
                ...(ksSit ? [`Situation king audit: ${ksSit.id}`] : [])
            ],
            squares: [mk.kingSq, ok.kingSq],
            turnRecord: {
                focusMove: bestCausal,
                situationId: ksSit?.id || null,
                kingSafetyInfo: {
                    myKing: mk,
                    oppKing: ok,
                    liveMateThreat,
                    symmetric: Boolean(!liveMateThreat && myBase === oppBase && !myEx && !oppEx && !ctx.inCheckNow && !ksSit)
                },
                rootTopic: 'KING_SAFETY'
            }
        });
    }

    // =========================================================================
    // ACTION 16: TARGETS_OUTPOSTS
    // =========================================================================
    if (actionId === 'TARGETS_OUTPOSTS') {
        if (ctx.inCheckNow) {
            return finish({
                text: realizeArchetypeParagraph(phraseSelector, ['TARGETS:CHECK_DEFER'], {},
                    'Your king is in check right now, so clear the danger before hunting targets.', seedBase),
                checkedPredicates: [`${mySide} king is currently in check; target audit deferred`],
                squares: myKing?.sq ? [myKing.sq] : [],
                turnRecord: { focusMove: bestCausal, checkDeferred: true, rootTopic: 'TARGETS_OUTPOSTS' }
            });
        }
        if (ctx.forcedMateForMe === 1 && bestCausal?.ok) {
            return finish({
                text: `${oppSide}'s king is the only target that matters: ${bestCausal.san} is checkmate!`,
                checkedPredicates: [`Immediate mate-in-1 verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]]
            });
        }
        if (ctx.oppPawns === 0 && ctx.oppNonPawns === 0) {
            return finish({
                text: `${oppSide} only has a bare king left, so focus on coordinating your king and remaining forces for checkmate while avoiding stalemate.`,
                checkedPredicates: [`Bare king verified for ${oppSide} (0 pawns, 0 non-pawn pieces)`],
                squares: oppKing?.sq ? [oppKing.sq] : []
            });
        }
        const tg = evaluateTargetsAndOutposts(board.fen(), me);
        const hiSquares = [];
        const pickLocal = (key, arr) => phraseSelector.pick(key, arr, { seedKey: seedBase });
        const pbTg = (tg.looseTargets.length === 0 && tg.weakEnemyPawns.length === 0 && ctx.oppPawns > 0)
            ? evaluatePawnBreaks(board.fen(), me)
            : null;
        const wpTg = (tg.looseTargets.length === 0 && tg.weakEnemyPawns.length === 0 && ctx.oppPawns > 0 && !pbTg?.soundLevers?.length)
            ? evaluateWorstPieces(board.fen(), me)
            : null;
        let targetsSummary = ctx.oppPawns === 0
            ? pickLocal('TARGETS:NO_PAWNS_POOL', [
                `${oppSide} has no pawns left, so aim directly at active enemy pieces and king positioning.`,
                `With zero pawns remaining for ${oppSide}, create threats against their remaining pieces and king.`
            ])
            : (pbTg?.soundLevers?.length > 0
                ? pickLocal('TARGETS:NO_TARGETS_BREAK', [
                    `All of ${oppSide}'s pieces and pawns are defended right now, so challenge ${pbTg.soundLevers[0].challengedEnemyPawns.join(' and ')} with ${pbTg.soundLevers[0].san} to create a target.`,
                    `No piece hangs yet; use ${pbTg.soundLevers[0].san} against ${pbTg.soundLevers[0].challengedEnemyPawns.join(' and ')} to pry open a weakness.`
                ])
                : (wpTg?.worst?.bestReroute
                    ? `All of ${oppSide}'s pieces are guarded right now, so improve your ${wpTg.worst.pieceName} on ${wpTg.worst.sq} with ${wpTg.worst.bestReroute.san} first.`
                    : pickLocal('TARGETS:NO_TARGETS_POOL', [
                        `All of ${oppSide}'s pieces are guarded for now; build pressure with a pawn break before forcing tactics.`,
                        `No soft piece targets appear right now; wait to create a weakness before attacking.`
                    ])));
        let featuredTarget = null;
        let featuredOutpost = null;
        let targetMode = 'NONE';
        if (ctx.isPureKingPawn) {
            featuredTarget = tg.looseTargets[0] || null;
            targetMode = featuredTarget ? 'LOOSE_TARGET' : 'NONE';
            targetsSummary = tg.looseTargets.length > 0
                ? `the main pawn targets are ${tg.looseTargets.slice(0, 2).map(t => `${oppSide}'s pawn on ${t.sq}`).join(' and ')}.`
                : `all of ${oppSide}'s pawns are currently defended by their king or fellow pawns.`;
            for (const t of tg.looseTargets.slice(0, 2)) hiSquares.push(t.sq);
        } else if (tg.looseTargets.length > 0) {
            featuredTarget = tg.looseTargets[0];
            targetMode = 'LOOSE_TARGET';
            const items = tg.looseTargets.slice(0, 2).map(t => {
                hiSquares.push(t.sq);
                if (t.undefended) return `${oppSide}'s undefended ${t.pieceName} on ${t.sq}`;
                return `${oppSide}'s ${t.pieceName} on ${t.sq} (pressured by your ${t.lowerAttacker})`;
            });
            targetsSummary = `${items.length === 1 ? 'your best tactical target is' : 'your best tactical targets are'} ${items.join(' and ')}.`;
        } else if (tg.weakEnemyPawns.length > 0) {
            const wp0 = tg.weakEnemyPawns[0];
            featuredTarget = wp0;
            targetMode = 'WEAK_PAWN';
            hiSquares.push(wp0.sq);
            targetsSummary = (wp0.isEdgePawn || wp0.isHomeRank)
                ? `your main structural target is ${oppSide}'s ${wp0.kind} on ${wp0.sq}, which has no neighboring pawn to protect it and can be pressured along the ${wp0.sq[0]}-file or diagonals.`
                : `your main structural target is ${oppSide}'s ${wp0.kind} on ${wp0.sq}, so blockade the square in front of it (${wp0.blockSq || 'ahead'}) and pile up pressure.`;
        }

        const hasMinors = ctx.myMinors > 0;
        let outpostSummary = '';
        if (hasMinors) {
            const firstBlocker = tg.outpostBlockers?.[0] || null;
            outpostSummary = firstBlocker && firstBlocker.kickingPawns?.length
                ? (() => {
                    const cov = firstBlocker.coveringPawns || [];
                    const adv = firstBlocker.advancingPawns || [];
                    if (cov.length > 0) {
                        return pickLocal('TARGETS:BLOCKED_OUTPOST', [
                            `No permanent outpost sits open yet because ${oppSide}'s pawn${cov.length > 1 ? 's' : ''} on ${cov.join(' and ')} still cover${cov.length > 1 ? '' : 's'} ${firstBlocker.sq}.`,
                            `Square ${firstBlocker.sq} is not a permanent outpost yet while ${oppSide}'s pawn${cov.length > 1 ? 's' : ''} on ${cov.join(' and ')} can kick a piece off it.`
                        ]);
                    }
                    const list = adv.length ? adv : firstBlocker.kickingPawns;
                    return pickLocal('TARGETS:ADVANCE_OUTPOST', [
                        `Square ${firstBlocker.sq} is not a permanent outpost yet because ${oppSide}'s pawn${list.length > 1 ? 's' : ''} on ${list.join(' and ')} can advance to challenge it.`,
                        `Before planting a minor piece on ${firstBlocker.sq}, watch ${oppSide}'s pawn${list.length > 1 ? 's' : ''} on ${list.join(' and ')} pushing forward to kick it.`
                    ]);
                })()
                : pickLocal('TARGETS:NO_OUTPOST_POOL', [
                    'No permanent pawn-backed outpost hole is open yet.',
                    'Enemy pawns still cover the forward squares, so create a hole before rerouting a minor piece.'
                ]);
            const eligibleOutpost = (tg.outposts || []).find(op => {
                if (ctx.myKnights > 0) return true;
                if (ctx.myBishops > 0) return Boolean(op.bishopMatchesColor);
                return false;
            });
            if (eligibleOutpost) {
                featuredOutpost = eligibleOutpost;
                if (targetMode === 'NONE') targetMode = 'OUTPOST_ONLY';
                hiSquares.push(eligibleOutpost.sq);
                const idealOwner = (ctx.myKnights > 0 && ctx.myBishops > 0 && eligibleOutpost.bishopMatchesColor)
                    ? 'a knight or bishop'
                    : (ctx.myKnights > 0 ? 'your knight' : 'your bishop');
                outpostSummary = eligibleOutpost.occupiedByMe
                    ? pickLocal('TARGETS:OP_OCC', [
                        `You already control a strong outpost on ${eligibleOutpost.sq} with your ${eligibleOutpost.occupiedByMe}; keep it anchored there.`,
                        `Your ${eligibleOutpost.occupiedByMe} sits nicely on the ${eligibleOutpost.sq} outpost, safe from enemy pawns.`,
                        `The ${eligibleOutpost.occupiedByMe} on ${eligibleOutpost.sq} holds a lasting outpost; build play around it.`
                    ])
                    : pickLocal('TARGETS:OP_OPEN', [
                        `You also have a pawn-backed outpost on ${eligibleOutpost.sq} safe from enemy pawns, ideal for ${idealOwner}.`,
                        `Square ${eligibleOutpost.sq} is a lasting outpost hole that ${idealOwner} would love to occupy.`,
                        `Keep an eye on ${eligibleOutpost.sq}: enemy pawns cannot kick ${idealOwner} out from there.`,
                        `Routing ${idealOwner} toward the permanent ${eligibleOutpost.sq} square gives you strong lasting pressure.`
                    ]);
            }
        } else if (ctx.myRooks > 0) {
            const emptyOp = (tg.outposts || []).find(op => op.isEmpty);
            if (emptyOp) {
                hiSquares.push(emptyOp.sq);
                outpostSummary = pickLocal('TARGETS:ROOK_ENTRY', [
                    `Your rook can also plant itself on ${emptyOp.sq} to increase pressure.`,
                    `Square ${emptyOp.sq} offers a clean entry point for your rook if you open the file.`,
                    `Look at routing a rook through ${emptyOp.sq} to tie down ${oppSide}'s defenders.`
                ]);
            } else {
                outpostSummary = ctx.totalMinors === 0
                    ? 'With minor pieces off the board, focus on open files and pawn targets instead of outposts.'
                    : 'Without your own minor pieces left, steer your rooks toward open files and pawn weaknesses.';
            }
        } else {
            outpostSummary = ctx.isPureKingPawn
                ? pickLocal('TARGETS:KP_NO_OUTPOST', [
                    'In a king-and-pawn endgame, focus on passed pawns and key king squares instead of outposts.',
                    'With no pieces left, aim for key squares in front of your pawns rather than outposts.',
                    'King positioning and passed-pawn targets replace minor-piece outposts here.',
                    'Skip outpost hunting; king opposition and pawn races decide pure king-and-pawn play.',
                    'Focus strictly on weak enemy pawns and entry squares for your king.',
                    'Without minor pieces, controlling pawn breakthroughs matters more than outposts.',
                    'Guide your king toward the opposing pawn weaknesses before pushing.',
                    'Map out which enemy pawns your king can tie down or capture.'
                ])
                : pickLocal('TARGETS:NO_MINOR_NO_ROOK', [
                    'Focus on passed pawns, king positioning, and unprotected enemy pawns here.',
                    'Target isolated or backward pawns and push your king toward the center.',
                    'Look for weak pawns to fix in place while your remaining forces stay active.',
                    'Keep pressure on loose enemy pawns and stay alert to promotion races.'
                ]);
        }

        const opMode2d = featuredOutpost
            ? (featuredOutpost.occupiedByMe ? 'OCCUPIED' : 'OPEN')
            : (!hasMinors && ctx.myRooks > 0 && tg.outposts?.some(op => op.isEmpty) ? 'ROOK_ENTRY' : 'NONE');
        const tgPhase2d = ctx.isEndgame ? 'END' : (ctx.moveNum <= 8 ? 'OPEN' : 'MID');
        const tgCompositeKey = `TARGETS:${targetMode}:${opMode2d}:${tgPhase2d}`;
        // Surface structural situation target intelligence directly ahead of generic "no soft targets"!
        const tgSit = situationCtx?.primary && ['CARLSBAD_MINORITY_ATTACK', 'IQP_OWNER_ATTACK', 'ANTI_IQP_BLOCKADE', 'FIANCHETTO_COLOR_COMPLEX_HOLES', 'GOOD_KNIGHT_VS_BAD_BISHOP', 'BACKWARD_PAWN_HALF_OPEN_FILE', 'ROOK_SEVENTH_RANK_DOMINANCE'].includes(situationCtx.primary.id)
            ? situationCtx.primary
            : null;
        const sitTgPara = (tgSit && tg.looseTargets.length === 0)
            ? lookupSituationParagraph(tgSit.id, 'TARGETS_OUTPOSTS', { eloBand, bindings: tgSit.bindings, seedKey: `${seedBase}:tg` })
            : null;
        const text = sitTgPara?.text
            ? `${sitTgPara.text}${featuredOutpost ? ` ${outpostSummary}` : ''}`.trim()
            : realizeArchetypeParagraph(phraseSelector, [tgCompositeKey, 'TARGETS:AUDIT'], {
                oppSide,
                targetsSummary,
                outpostSummary
            }, `${targetsSummary} ${outpostSummary}`, seedBase);

        return finish({
            text,
            checkedPredicates: [
                `${tg.looseTargets.length} loose/undefended ${oppSide} pieces and ${tg.weakEnemyPawns.length} isolated ${oppSide} pawns scanned`,
                `${tg.outposts.length} pawn-backed outpost squares verified for ${mySide}`
            ],
            squares: hiSquares.slice(0, 4),
            turnRecord: {
                focusMove: bestCausal,
                targetInfo: tg,
                featuredTarget,
                featuredOutpost,
                mode: targetMode,
                rootTopic: 'TARGETS_OUTPOSTS'
            }
        });
    }

    // =========================================================================
    // ACTION 17: WHO_IS_BETTER (WDL % + Classical Imbalances)
    // =========================================================================
    if (actionId === 'WHO_IS_BETTER') {
        const imb = evaluatePositionImbalances(board.fen(), me);
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            return finish({
                text: `${mySide} is completely winning here: ${bestCausal.san} forces checkmate${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' on the spot'}!`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]]
            });
        }
        if (ctx.forcedMateAgainstMe !== null) {
            return finish({
                text: `${oppSide} holds a forced checkmate in ${ctx.forcedMateAgainstMe} ${ctx.forcedMateAgainstMe === 1 ? 'move' : 'moves'}. Put up the toughest resistance available with ${bestCausal?.san || 'your best check or defense'}.`,
                checkedPredicates: [`Opponent forced mate in ${ctx.forcedMateAgainstMe} flagged`],
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : []
            });
        }
        let myCp = null;
        let myMate = null;
        if (bestLine && (Number.isFinite(bestLine.cp) || bestLine.mate !== null)) {
            myCp = bestLine.cp;
            myMate = bestLine.mate;
        } else if (isMyTurnNow && bestCausal?.givesMate) {
            myMate = 1;
        } else {
            myCp = imb.materialDiff * 100;
            // Pre-engine tactical awareness: catch hanging pieces and mate-in-1 immediately!
            if (isMyTurnNow && bestCausal?.ok && bestCausal.seePawns >= 1) {
                myCp += bestCausal.seePawns * 95;
            }
            if (!isMyTurnNow) {
                const oppTh = evaluateImmediateThreats(board.fen(), me);
                const topOppT = oppTh.threats?.[0];
                if (topOppT?.kind === 'MATE_IN_ONE') myMate = -1;
                else if (topOppT?.seeGain >= 1) myCp -= topOppT.seeGain * 95;
            }
            const ks = evaluateKingSafetyAudit(board.fen(), me);
            if (ks.ok && ks.myKing && ks.oppKing) {
                myCp += Math.max(-180, Math.min(180, (ks.oppKing.dangerScore - ks.myKing.dangerScore) * 3));
            }
            if (imb.imbalances.some(x => x.label.includes('bishop pair') && x.favors === me)) myCp += 35;
            if (imb.imbalances.some(x => x.label.includes('bishop pair') && x.favors === opp)) myCp -= 35;
            if (imb.imbalances.some(x => x.label.includes('passed pawn') && x.favors === me)) myCp += 65;
            if (imb.imbalances.some(x => x.label.includes('passed pawn') && x.favors === opp)) myCp -= 65;
        }

        const winPct = Math.round(cpToWinProb(myCp, myMate));
        const pickWb = (k, arr) => phraseSelector.pick(k, arr, { seedKey: seedBase });
        const ksWb = evaluateKingSafetyAudit(board.fen(), me);
        const wpWb = evaluateWorstPieces(analysisFen, me);
        const pbWb = evaluatePawnBreaks(analysisFen, me);
        const thWb = evaluateImmediateThreats(analysisFen, me);
        const topThWb = thWb.threats?.[0] || null;
        const wbActionNat = (isMyTurnNow && bestCausal?.ok)
            ? describeMoveCausalityNatural(bestCausal, {
                perspectiveSide: me,
                isEngineSacrifice: ctx.bestIsSacrifice,
                forcedMateIn: ctx.forcedMateForMe,
                suppressHang: true
            })
            : null;
        const isUrgentThWb = Boolean(
            topThWb && (
                topThWb.kind === 'MATE_IN_ONE'
                || topThWb.kind === 'BACK_RANK_MATE_NET'
                || topThWb.kind === 'FORCED_MATE_NET'
                || (topThWb.kind === 'WINNING_CAPTURE' && topThWb.seeGain >= 2)
            )
        );
        const firstPasser = imb.imbalances.find(x => x.label.includes('passed pawn')) || null;
        const buildConcreteWbGuidance = () => {
            if (ctx.isPureKingPawn) {
                if (winPct >= 72) {
                    return firstPasser
                        ? `Escort your passed pawn with your king from ${myKing?.sq || 'its square'} and avoid stalemate.`
                        : `Use your king from ${myKing?.sq || 'its square'} to push enemy pawns back and avoid stalemate.`;
                }
                if (winPct >= 55) {
                    return `March your king from ${myKing?.sq || 'its square'} ahead of your pawns and fight for key squares.`;
                }
                if (winPct <= 38) {
                    return `Keep your king on ${myKing?.sq || 'its square'} blockading their pawns and aim for direct opposition.`;
                }
                return `Count king distance from ${myKing?.sq || 'its square'} and opposition before committing a pawn push.`;
            }
            if (ctx.oppNonPawns === 0 && winPct >= 72) {
                return `Watch for stalemate and convert your extra material cleanly${isMyTurnNow && bestCausal?.ok ? ` with ${bestCausal.san}` : ''}.`;
            }
            if (ctx.myNonPawns === 0 && winPct <= 28) {
                return ctx.myPawns > 0
                    ? `Advance your pawns carefully and watch for any blockade or stalemate defense.`
                    : `Keep your king on ${myKing?.sq || 'its square'} active and look for stalemate resources.`;
            }
            if (isMyTurnNow && ctx.inCheckNow && bestCausal?.ok) {
                return `Clear the check on your king with ${bestCausal.san}.`;
            }
            if (isUrgentThWb && topThWb) {
                return `Address ${oppSide}'s ${topThWb.san} threat first${isMyTurnNow && bestCausal?.ok ? ` with ${bestCausal.san}` : ''}.`;
            }
            if (ksWb?.myKing?.stuckInCenter && (ksWb.myKing.canCastleShort || ksWb.myKing.canCastleLong) && ctx.moveNum >= 5) {
                return `Priority for ${mySide}: finish developing and castle your king off ${ksWb.myKing.kingSq}${isMyTurnNow && bestCausal?.ok ? ` (starting with ${bestCausal.san})` : ''}.`;
            }
            if (winPct >= 62) {
                if (isMyTurnNow && bestCausal?.ok && wbActionNat?.verbPhrase) {
                    return `${imb.materialDiff >= 2 ? 'Trade down active defenders while keeping pawns. ' : ''}Next step: ${bestCausal.san}, which ${wbActionNat.verbPhrase}.`;
                }
                if (wpWb?.worst) {
                    return `${imb.materialDiff >= 2 ? 'Trade active defenders cleanly' : 'Consolidate your edge'} and bring your ${wpWb.worst.pieceName} on ${wpWb.worst.sq} into play.`;
                }
                return imb.materialDiff >= 2
                    ? `Trade off ${oppSide}'s active pieces while protecting your pawns.`
                    : `Convert carefully without opening lines around your king on ${myKing?.sq || 'the back rank'}.`;
            }
            if (winPct <= 38) {
                if (ksWb?.myKing?.dangerScore >= 30) {
                    return `Reinforce your king on ${ksWb.myKing.kingSq} first${isMyTurnNow && bestCausal?.ok ? ` with ${bestCausal.san}` : ''}.`;
                }
                if (isMyTurnNow && bestCausal?.ok && wbActionNat?.verbPhrase) {
                    return `${imb.materialDiff <= -2 ? 'Avoid equal piece trades. ' : ''}Best try: ${bestCausal.san} (${wbActionNat.verbPhrase}).`;
                }
                return imb.materialDiff <= -2
                    ? `Avoid equal piece trades and look for counterplay against ${oppSide}'s king on ${oppKing?.sq || 'the back rank'}.`
                    : `Defend accurately around your king on ${myKing?.sq || 'the back rank'} and watch for counterplay.`;
            }
            if (wpWb?.worst && wpWb.worst.activityScore < 22) {
                if (wpWb.worst.bestReroute) {
                    return `Priority: activate your ${wpWb.worst.pieceName} on ${wpWb.worst.sq} with ${wpWb.worst.bestReroute.san}.`;
                }
                if (isMyTurnNow && bestCausal?.ok && wbActionNat?.verbPhrase) {
                    return `Watch your quiet ${wpWb.worst.pieceName} on ${wpWb.worst.sq}; next move ${bestCausal.san} ${wbActionNat.verbPhrase}.`;
                }
                return `Look for a better square for your quiet ${wpWb.worst.pieceName} on ${wpWb.worst.sq}.`;
            }
            if (pbWb?.soundLevers?.length > 0) {
                const lv = pbWb.soundLevers[0];
                return `Key idea: test the ${lv.san} pawn break against ${lv.challengedEnemyPawns.join(' and ')}.`;
            }
            if (isMyTurnNow && bestCausal?.ok && wbActionNat?.verbPhrase) {
                return `Concrete next step: ${bestCausal.san}, which ${wbActionNat.verbPhrase}.`;
            }
            if (wpWb?.worst) {
                return `Look at improving your ${wpWb.worst.pieceName} on ${wpWb.worst.sq}.`;
            }
            return `Compare forcing captures and checks before quiet moves.`;
        };
        let verdictLead = pickWb('WB:LEAD_EQ', [
            'The position is roughly balanced.',
            'Neither side holds a decisive edge right now.',
            'Things sit close to equal on this board.',
            'It is a balanced fight for both colors.'
        ]);
        let practicalGuidance = buildConcreteWbGuidance();
        if (winPct >= 72) {
            verdictLead = pickWb('WB:LEAD_WIN', [
                `${mySide} has a clear winning advantage.`,
                `${mySide} is firmly in command here.`,
                `The position heavily favors ${mySide}.`
            ]);
        } else if (winPct >= 62) {
            verdictLead = pickWb('WB:LEAD_EDGE', [
                `${mySide} holds a clear edge here.`,
                `${mySide} enjoys a healthy advantage.`,
                `The balance leans clearly toward ${mySide}.`
            ]);
        } else if (winPct >= 55) {
            verdictLead = pickWb('WB:LEAD_SLIGHT', [
                `${mySide} is slightly better here.`,
                `${mySide} holds a modest edge.`,
                `${mySide} has the easier side to play right now.`
            ]);
        } else if (winPct <= 28) {
            verdictLead = pickWb('WB:LEAD_LOST', [
                `${oppSide} holds a strong winning advantage right now.`,
                `You are up against a serious deficit against ${oppSide}.`,
                `${oppSide} is firmly ahead at the moment.`
            ]);
        } else if (winPct <= 38) {
            verdictLead = pickWb('WB:LEAD_DOWN', [
                `${oppSide} holds a clear edge at the moment.`,
                `${oppSide} has the stronger initiative right now.`,
                `The position leans toward ${oppSide}.`
            ]);
        } else if (winPct <= 45) {
            verdictLead = pickWb('WB:LEAD_SLIGHT_DOWN', [
                `${oppSide} has a slight edge at the moment.`,
                `${oppSide} is pressing a little here.`,
                `You are slightly worse, though well within fighting distance.`
            ]);
        }

        if (ctx.myPawns === 0) {
            practicalGuidance = practicalGuidance.replace(/Advance your pawns smartly[^.]*\./gi, 'Keep your king active and fight for any stalemate or blockade defense.');
        }
        if (ctx.myNonPawns === 0) {
            practicalGuidance = practicalGuidance.replace(/your least active piece/gi, 'your king position').replace(/your pieces/gi, 'your king and pawns');
        }
        // Guard against misleading "-0.0 pawns" and NEVER invent fake decimal pawn scores in degraded mode!
        const fmtPawns = Math.abs(myCp || 0) < 5 ? '0.0' : `${myCp >= 0 ? '+' : ''}${(myCp / 100).toFixed(1)}`;
        const evalLabel = myMate !== null
            ? `mate in ${Math.abs(myMate)}`
            : `${fmtPawns} pawns`;
        const evalMatDiverges = ctx.hasEngineEval && Number.isFinite(myCp) && (
            (imb.materialDiff === 0 && Math.abs(myCp) >= 200)
            || (imb.materialDiff > 0 && myCp <= -80)
            || (imb.materialDiff < 0 && myCp >= 80)
            || Math.abs(imb.materialDiff * 100 - myCp) >= 400
        );
        let imbalanceSummary;
        if (evalMatDiverges && bestCausal?.ok && (bestCausal.captured && bestCausal.seePawns >= 1)) {
            const wbBestNat = describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe });
            imbalanceSummary = `Raw material reads ${imb.myMaterial} vs ${imb.oppMaterial}, though ${bestCausal.san} (${wbBestNat.verbPhrase}) changes that balance immediately.`;
        } else if (evalMatDiverges) {
            imbalanceSummary = ctx.isPureKingPawn
                ? `Raw pawn count is ${imb.myMaterial} vs ${imb.oppMaterial}, yet king position and passed-pawn speed matter most here.`
                : `Raw material is ${imb.myMaterial} vs ${imb.oppMaterial} points, yet tactical threats and piece activity matter most here.`;
        } else if (imb.imbalances.length > 0) {
            imbalanceSummary = `${imb.imbalances.slice(0, 2).map(x => x.label).join(', and ')}.`;
        } else if (imb.hasAsymmetricStructure) {
            imbalanceSummary = `Material is even (${imb.myMaterial} vs ${imb.oppMaterial} points), with asymmetric pawn chances driving the plan.`;
        } else {
            imbalanceSummary = `Material is even (${imb.myMaterial} vs ${imb.oppMaterial} points) with balanced structure.`;
        }
        if (!ctx.hasEngineEval && isMyTurnNow && bestCausal?.ok && bestCausal.captured && bestCausal.seePawns >= 2) {
            imbalanceSummary += ` Note that ${bestCausal.san} wins material immediately.`;
        }

        const wbBand2d = winPct >= 72 ? 'WINNING'
            : (winPct >= 62 ? 'CLEAR_EDGE'
                : (winPct >= 55 ? 'SLIGHT_EDGE'
                    : (winPct <= 28 ? 'LOST'
                        : (winPct <= 38 ? 'CLEAR_DOWN'
                            : (winPct <= 45 ? 'SLIGHT_DOWN' : 'EQUAL')))));
        const wbDriver2d = (() => {
            if (Math.abs(imb.materialDiff) >= 2) return 'MATERIAL';
            if (imb.imbalances.some(x => x.label.includes('passed pawn'))) return 'PASSED_PAWN';
            if (imb.imbalances.some(x => x.label.includes('bishop pair'))) return 'BISHOP_PAIR';
            if (wbBand2d !== 'EQUAL') {
                if (!ctx.isPureKingPawn && ksWb?.myKing && ksWb?.oppKing && Math.abs((ksWb.oppKing.dangerScore || 0) - (ksWb.myKing.dangerScore || 0)) >= 12) {
                    return 'KING_SAFETY';
                }
                if (!ctx.isPureKingPawn && (evalMatDiverges || Math.abs((imb.myMobility || 0) - (imb.oppMobility || 0)) >= 4)) {
                    return 'ACTIVITY';
                }
                if (Math.abs((imb.myCenterControl || 0) - (imb.oppCenterControl || 0)) >= 1 || Math.abs((imb.mySpace || 0) - (imb.oppSpace || 0)) >= 2) {
                    return 'SPACE_CENTER';
                }
                if (imb.hasAsymmetricStructure) return 'PAWN_STRUCT';
                return ctx.isPureKingPawn ? 'PAWN_STRUCT' : 'ACTIVITY';
            }
            if (evalMatDiverges) return ctx.isPureKingPawn ? 'PAWN_STRUCT' : 'ACTIVITY';
            return imb.hasAsymmetricStructure ? 'PAWN_STRUCT' : 'EVEN_STATIC';
        })();
        const wbBucket = !ctx.hasEngineEval
            ? ['WHO_BETTER:DEGRADED_NO_ENGINE']
            : [`WHO_BETTER:${wbBand2d}:${wbDriver2d}`, `WHO_BETTER:${wbBand2d}`];
        const wbEgTheory = ctx.isEndgame ? evaluateEndgameGuide(board.fen(), me)?.theoreticalEndgame : null;
        const wbDrawCheck = (wbEgTheory && wbEgTheory.isTheoreticalDraw && (wbEgTheory.id === 'WRONG_COLOR_ROOK_PAWN_DRAW' || wbEgTheory.id === 'OCB_FORTRESS_DRAW' || wbEgTheory.id === 'KP_ROOK_PAWN_DRAW' || wbEgTheory.id === 'QUEEN_VS_7TH_RANK_PAWN'))
            ? ` Theoretical draw check: ${wbEgTheory.headline}`
            : '';
        const text = realizeArchetypeParagraph(phraseSelector, wbBucket, {
            mySide,
            oppSide,
            winPct: String(winPct),
            evalLabel,
            myMat: String(imb.myMaterial),
            oppMat: String(imb.oppMaterial),
            imbalanceSummary,
            practicalGuidance
        }, ctx.hasEngineEval
            ? `${verdictLead} Win expectancy for ${mySide} is ${winPct}% (${evalLabel}). ${imbalanceSummary} ${practicalGuidance}`
            : `Without full engine depth, raw material sits at ${imb.myMaterial} vs ${imb.oppMaterial} points. ${imbalanceSummary} ${practicalGuidance}`, seedBase) + wbDrawCheck;

        return finish({
            text,
            checkedPredicates: [
                `Material balance verified: ${mySide} ${imb.myMaterial} vs ${oppSide} ${imb.oppMaterial}`,
                ctx.hasEngineEval ? `Win expectancy computed: ${winPct}% (${evalLabel})` : 'Board-only read (no engine eval supplied)',
                ...(wbDrawCheck ? [`Theoretical endgame fortress detected: ${wbEgTheory.id}`] : [])
            ],
            turnRecord: {
                focusMove: bestCausal,
                imbalanceInfo: {
                    ...imb,
                    winPct,
                    evalLabel,
                    myCp,
                    myMate,
                    wbBand2d,
                    evalMatDiverges,
                    isPureKingPawn: ctx.isPureKingPawn,
                    hasEngineEval: ctx.hasEngineEval
                },
                rootTopic: 'WHO_IS_BETTER'
            }
        });
    }

    // =========================================================================
    // ACTION 18: ENDGAME_GUIDE (Rule of the Square, Opposition, Rook Endgames)
    // =========================================================================
    if (actionId === 'ENDGAME_GUIDE') {
        // Guard against immediate checkmate BEFORE generic endgame prose (never say "activate your king" when Rxd8# is mate in 1!)
        if (ctx.forcedMateForMe !== null && bestCausal?.ok && isMyTurnNow) {
            return finish({
                text: `Forget slow endgame technique here: ${bestCausal.san} forces checkmate${ctx.forcedMateForMe > 1 ? ` in ${ctx.forcedMateForMe} moves` : ' right now on ' + bestCausal.to}!`,
                checkedPredicates: [`Forced mate in ${ctx.forcedMateForMe} verified: ${bestCausal.san}`],
                arrows: [[bestCausal.from, bestCausal.to]],
                squares: [bestCausal.to],
                turnRecord: { focusMove: bestCausal, rootTopic: 'ENDGAME_GUIDE' }
            });
        }
        const eg = evaluateEndgameGuide(board.fen(), me);
        if (eg.isEndgame && eg.theoreticalEndgame) {
            const te = eg.theoreticalEndgame;
            const egBestNat = bestCausal?.ok
                ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe })
                : null;
            const mvTail = bestCausal?.ok ? ` Best move here is ${bestCausal.san}, which ${egBestNat.verbPhrase}.` : '';
            return finish({
                text: `${te.headline}${mvTail}`,
                checkedPredicates: [`Theoretical endgame: ${te.id}`, `Kings at ${eg.myKingSq} and ${eg.oppKingSq}`],
                squares: (te.squares || [eg.myKingSq, eg.oppKingSq]).filter(Boolean).slice(0, 4),
                arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                turnRecord: {
                    focusMove: bestCausal,
                    endgameInfo: { ...eg, mode: 'ACTIVE' },
                    rootTopic: 'ENDGAME_GUIDE'
                }
            });
        }
        const egSit = situationCtx?.primary && ['OPPOSITE_BISHOPS_ENDGAME_DRAW', 'ROOK_BEHIND_PASSER_ENDGAME', 'ROOK_SEVENTH_RANK_DOMINANCE', 'GOOD_KNIGHT_VS_BAD_BISHOP', 'PASSED_PAWN_OUTSIDE_DECOY'].includes(situationCtx.primary.id)
            ? situationCtx.primary
            : situationCtx?.candidates?.find(c => ['OPPOSITE_BISHOPS_ENDGAME_DRAW', 'ROOK_BEHIND_PASSER_ENDGAME', 'ROOK_SEVENTH_RANK_DOMINANCE', 'GOOD_KNIGHT_VS_BAD_BISHOP'].includes(c.id));
        if (egSit && eg.isEndgame && !eg.squareRule && !eg.opposition) {
            const egPara = lookupSituationParagraph(egSit.id, 'ENDGAME_GUIDE', { eloBand, bindings: egSit.bindings, seedKey: `${seedBase}:eg` });
            if (egPara?.text) {
                const egBestNat = bestCausal?.ok
                    ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe })
                    : null;
                const mvTail = bestCausal?.ok ? ` Strongest move right now is ${bestCausal.san}, which ${egBestNat.verbPhrase}.` : '';
                return finish({
                    text: `${egPara.text}${mvTail}`,
                    checkedPredicates: [`Endgame schema: ${egPara.title}`, `Kings at ${eg.myKingSq} and ${eg.oppKingSq}`],
                    squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean),
                    arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
                    turnRecord: {
                        focusMove: bestCausal,
                        situationId: egSit.id,
                        endgameInfo: { ...eg, mode: 'ACTIVE' },
                        rootTopic: 'ENDGAME_GUIDE'
                    }
                });
            }
        }
        if (!eg.isEndgame) {
            const moveNum = Number(board.fen().split(/\s+/)[5]) || 1;
            const homeRank = me === 'w' ? 1 : 8;
            const undevelMinors = listPieces(board).filter(p => p.color === me && (p.type === 'n' || p.type === 'b') && Number(p.sq[1]) === homeRank).length;
            const phaseName = (moveNum <= 9 && undevelMinors >= 2) ? 'opening' : 'middlegame';
            const imb = evaluatePositionImbalances(board.fen(), me);
            let passerInsuranceNote = phraseSelector.pick('EG:INSURANCE_POOL', [
                'Keep your pawn islands compact so you enter the endgame with fewer targets.',
                'Avoid unnecessary pawn weaknesses now; they matter far more once pieces come off.',
                'Maintain healthy pawn structure for the transition ahead.',
                'Watch how pawn trades today shape the eventual endgame.'
            ], { seedKey: seedBase });
            if (eg.passedPawns.length > 0) {
                passerInsuranceNote = `Keep your passed pawn on ${eg.passedPawns[0]} protected as a long-term endgame asset.`;
            } else if (imb.materialDiff >= 2) {
                passerInsuranceNote = 'You are ahead in material, so trading heavy pieces brings a clean endgame closer.';
            } else if (imb.materialDiff <= -2) {
                passerInsuranceNote = 'You are down material, so keep pieces active and avoid simplifying straight into a lost endgame.';
            }
            const text = realizeArchetypeParagraph(phraseSelector, ['ENDGAME:NOT_YET'], {
                phaseName,
                matCount: String(eg.nonPawnMaterial),
                passerInsuranceNote
            }, `We are still in the ${phaseName} (${eg.nonPawnMaterial} points of non-pawn pieces on the board). Keep your king safe first. ${passerInsuranceNote}`, seedBase);

            return finish({
                text,
                checkedPredicates: [`Non-pawn material sum is ${eg.nonPawnMaterial} points (${phaseName}, not endgame yet)`],
                turnRecord: {
                    focusMove: bestCausal,
                    endgameInfo: {
                        ...eg,
                        phaseName,
                        myMat: imb.myMaterial,
                        oppMat: imb.oppMaterial,
                        materialDiff: imb.materialDiff,
                        mode: 'NOT_YET'
                    },
                    rootTopic: 'ENDGAME_GUIDE'
                }
            });
        }

        const mathParts = [];
        const preds = [`Endgame phase verified (kings at ${eg.myKingSq} and ${eg.oppKingSq})`];
        const squares = [eg.myKingSq, eg.oppKingSq].filter(Boolean);

        if (eg.squareRule) {
            const sr = eg.squareRule;
            const sWord = sr.stepsToQueen === 1 ? 'step' : 'steps';
            const kWord = sr.enemyKingDist === 1 ? 'step' : 'steps';
            squares.push(sr.pawnSq, sr.promSq);
            preds.push(`Rule of the Square on ${sr.pawnSq}->${sr.promSq}: pawn needs ${sr.stepsToQueen} ${sWord}, ${oppSide} king is ${sr.enemyKingDist} ${kWord} away`);
            if (sr.unstoppableAlone) {
                mathParts.push(`Rule of the Square: your passed pawn on ${sr.pawnSq} is ${sr.stepsToQueen} ${sWord} from ${sr.promSq} while ${oppSide}'s king is ${sr.enemyKingDist} ${kWord} away, so it promotes unassisted!`);
            } else if (sr.outsideSquare && sr.oppCounterPasser) {
                mathParts.push(`Rule of the Square: ${oppSide}'s king (${sr.enemyKingDist} ${kWord}) cannot catch your ${sr.pawnSq} pawn (${sr.stepsToQueen} ${sWord} to ${sr.promSq}), though watch their counter-passer on ${sr.oppCounterPasser} in the race.`);
            } else {
                mathParts.push(`Rule of the Square: ${oppSide}'s king (${sr.enemyKingDist} ${kWord}) sits inside the square of your ${sr.pawnSq} pawn (${sr.stepsToQueen} ${sWord} to ${sr.promSq}), so escort the pawn with your king.`);
            }
        }
        if (eg.opposition) {
            preds.push(`${eg.opposition.kind} king opposition held by ${eg.opposition.holderName}`);
            mathParts.push(`${eg.opposition.holderName} currently holds ${eg.opposition.kind} king opposition.`);
        }
        if (eg.isRookEndgame && (eg.myPassedPawns.length || eg.oppPassedPawns.length)) {
            const pp = eg.myPassedPawns[0] || eg.oppPassedPawns[0];
            if (ctx.myRooks > 0) {
                mathParts.push(`Rook endgame rule: station your rook behind the ${pp} passed pawn and cut off the enemy king along a file or rank.`);
            } else {
                mathParts.push(`Watch ${oppSide}'s rook around the ${pp} passed pawn and keep your king active in front of the advance.`);
            }
        }
        if (!mathParts.length) {
            mathParts.push(ctx.oppPawns === 0
                ? `Activate your king from ${eg.myKingSq} toward the center and restrict the opposing king.`
                : `Activate your king from ${eg.myKingSq} toward the center and target base pawns.`);
        }

        const egBestNat = bestCausal?.ok
            ? describeMoveCausalityNatural(bestCausal, { perspectiveSide: me, isEngineSacrifice: ctx.bestIsSacrifice, forcedMateIn: ctx.forcedMateForMe })
            : null;
        const endgameActionRule = bestCausal?.ok
            ? `Concrete best move right now is ${bestCausal.san}, which ${egBestNat.verbPhrase}.`
            : 'Use your king as an active attacking piece.';
        const egFam2d = ctx.isPureKingPawn ? 'KP'
            : (eg.isRookEndgame ? 'ROOK'
                : (ctx.myQueens > 0 || ctx.oppQueens > 0 ? 'QUEEN_MIX' : 'MINOR'));
        const egSub2d = eg.squareRule
            ? (eg.squareRule.unstoppableAlone ? 'RACE_WIN' : (eg.squareRule.outsideSquare ? 'RACE_DRAW' : 'PASSER_PUSH'))
            : (eg.opposition ? 'OPPOSITION'
                : (eg.isRookEndgame && (eg.myPassedPawns.length || eg.oppPassedPawns.length) ? 'CUTOFF_KING' : 'ACTIVE_KING'));
        const text = realizeArchetypeParagraph(phraseSelector, [`ENDGAME:${egFam2d}:${egSub2d}`, 'ENDGAME:ACTIVE'], {
            myKingSq: eg.myKingSq,
            oppKingSq: eg.oppKingSq,
            endgameMathCore: mathParts.join(' '),
            endgameActionRule
        }, `${mathParts.join(' ')} ${endgameActionRule}`, seedBase);

        return finish({
            text,
            checkedPredicates: preds,
            squares: squares.slice(0, 4),
            arrows: bestCausal?.ok ? [[bestCausal.from, bestCausal.to]] : [],
            turnRecord: {
                focusMove: bestCausal,
                endgameInfo: { ...eg, mode: 'ACTIVE' },
                rootTopic: 'ENDGAME_GUIDE'
            }
        });
    }

    // Fallback safety (only for UI-delegated actions like CONCEPT_DEMOS / GAME_REVIEW handled directly by service.js)
    return finish({
        text: bestCausal?.ok ? `Best move here is ${bestCausal.san}.` : 'Position analyzed.',
        checkedPredicates: bestCausal?.ok ? [`${bestCausal.san} verified legal`] : []
    });
}

function describeSpoilerFreePieceJob(best, { oppSide }) {
    if (!best?.ok || !best.from) return '';
    let tip = '';
    if (best.givesMate) {
        tip = `Look at your ${best.pieceName} on ${best.from} for an immediate checkmate.`;
    } else if (best.parriesMate && best.parriedThreat) {
        tip = `Your ${best.pieceName} on ${best.from} can stop ${oppSide}'s ${best.parriedThreat.san} checkmate threat.`;
    } else if (best.capturedName && best.seePawns >= 1) {
        const destWing = 'cde'.includes(best.to[0]) ? 'in the center' : ('ab'.includes(best.to[0]) ? 'on the queenside' : 'on the kingside');
        tip = `Your ${best.pieceName} on ${best.from} can win ${oppSide}'s ${best.capturedName} ${destWing}.`;
    } else if (best.directFork) {
        tip = `Your ${best.pieceName} on ${best.from} has a double attack ready.`;
    } else if (best.createdPin && best.createdPin.pinnedSq !== best.to) {
        tip = `Your ${best.pieceName} on ${best.from} can pin ${oppSide}'s ${best.createdPin.pinnedPiece} on ${best.createdPin.pinnedSq}.`;
    } else if (best.directWinningTargets?.length && best.directWinningTargets[0].sq !== best.to) {
        const tgt = best.directWinningTargets[0];
        tip = `Your ${best.pieceName} on ${best.from} can attack ${oppSide}'s ${tgt.undefended ? 'undefended ' : ''}${tgt.pieceName} on ${tgt.sq}.`;
    } else if (best.evadesCapture) {
        const atkSq = best.evadesCapture.attackerSq && best.evadesCapture.attackerSq !== best.to ? ` on ${best.evadesCapture.attackerSq}` : '';
        tip = `Your ${best.pieceName} on ${best.from} is under attack from ${oppSide}'s ${best.evadesCapture.attackerPiece}${atkSq}.`;
    } else if (best.addsDefender && best.addsDefender.defendedSq !== best.to) {
        tip = `Your ${best.pieceName} on ${best.from} can defend your attacked ${best.addsDefender.defendedPiece} on ${best.addsDefender.defendedSq}.`;
    } else if (best.castlesKing) {
        tip = `Your king on ${best.from} is ready to castle to safety.`;
    } else if (best.rookFileAction?.kind === 'open_file') {
        tip = `Your ${best.pieceName} on ${best.from} can claim the open ${best.rookFileAction.file}-file.`;
    } else if (best.rookFileAction?.kind === 'half_open_file' && best.rookFileAction.targetPawnSq !== best.to) {
        tip = `Your ${best.pieceName} on ${best.from} can line up against ${oppSide}'s pawn on ${best.rookFileAction.targetPawnSq}.`;
    } else if (best.quietMotif?.kind === 'CONNECTS_ROOKS') {
        tip = `Moving your ${best.pieceName} off ${best.from} clears the back rank to connect your rooks.`;
    } else if (best.quietMotif?.kind === 'OUTPOST_ANCHOR') {
        tip = `Your ${best.pieceName} on ${best.from} can claim a pawn-backed outpost.`;
    } else if (best.quietMotif?.kind === 'BLOCKADE_PAWN' && best.quietMotif.targetSq !== best.to) {
        tip = `Your ${best.pieceName} on ${best.from} can blockade ${oppSide}'s ${best.quietMotif.detailPiece} on ${best.quietMotif.targetSq}.`;
    } else if (best.quietMotif?.kind === 'KING_LUFT') {
        tip = `Your pawn on ${best.from} can open an escape square for your castled king.`;
    } else if (best.unblockedSliders?.length) {
        const u = best.unblockedSliders[0];
        tip = `Moving your ${best.pieceName} from ${best.from} opens the ${u.line} for your ${u.sliderPiece} on ${u.sliderSq}.`;
    } else if ((best.piece === 'n' || best.piece === 'b') && Number(best.from[1]) === (best.moverColor === 'w' ? 1 : 8)) {
        tip = `Your ${best.pieceName} on ${best.from} is ready to develop off the back rank.`;
    }
    if (!tip) return '';
    const sanEsc = String(best.san || '').replace(/[+#=]/g, '\\$&');
    const spoilerRx = new RegExp(`\\b(?:${best.to}${sanEsc ? `|${sanEsc}` : ''})\\b`);
    if (spoilerRx.test(tip)) return '';
    return ` ${tip}`;
}

function isSpoilerLeak(text, forbidden = []) {
    const clean = (forbidden || []).filter(Boolean);
    if (!text || !clean.length) return false;
    const escaped = clean.map(tok => String(tok).replace(/[+#=]/g, '\\$&'));
    return new RegExp(`\\b(?:${escaped.join('|')})\\b`).test(text);
}

function describeThreatConstraint(fen, targetSq, me, oppSide) {
    if (!fen || !targetSq) return null;
    const board = safeChess(fen);
    if (!board) return null;
    const pieceObj = board.get(targetSq);
    if (!pieceObj || pieceObj.color !== me) return null;
    const pieceName = PIECE_NAMES[pieceObj.type] || 'piece';

    let pins = [];
    try { pins = relativePins(fen, me) || []; } catch { pins = []; }
    const pin = pins.find(p => p && p.pinned === targetSq) || null;
    if (pin) {
        const pinnerName = PIECE_NAMES[pin.pinnerType] || 'piece';
        const behindName = PIECE_NAMES[pin.behindType] || 'piece';
        const rayFile = pin.pinner?.[0] === pin.behind?.[0] ? `${pin.behind[0]}-file` : (pin.pinner?.[1] === pin.behind?.[1] ? `${pin.behind[1]}th rank` : `${pin.pinner}-${pin.behind} diagonal`);
        if (pin.isAbsolute || pin.behindType === 'k') {
            return {
                kind: 'ABSOLUTE_PIN',
                pin,
                clause: `your ${pieceName} on ${targetSq} is pinned to your king on ${pin.behind} by ${oppSide}'s ${pinnerName} on ${pin.pinner}, so it cannot simply move away`,
                howToSolve: `Look to capture the attacker, break the pin by getting your king off the ${rayFile}, or block the line.`
            };
        }
        return {
            kind: 'RELATIVE_PIN',
            pin,
            clause: `your ${pieceName} on ${targetSq} is tied down to your ${behindName} on ${pin.behind} by ${oppSide}'s ${pinnerName} on ${pin.pinner}`,
            howToSolve: `Unpinning, capturing the attacker, or defending both pieces along the ${rayFile} is stronger than stepping out of the pin blindly.`
        };
    }

    // Check if target piece has zero safe non-capture retreats
    const legalFromTarget = board.moves({ square: targetSq, verbose: true });
    if (legalFromTarget.length > 0 && pieceObj.type !== 'k' && pieceObj.type !== 'p') {
        const safeRetreats = legalFromTarget.filter(m => !m.captured && safeSee(fen, m.from, m.to, board) >= 0);
        if (safeRetreats.length === 0) {
            return {
                kind: 'NO_SAFE_RETREAT',
                pin: null,
                clause: `your ${pieceName} on ${targetSq} has no safe square to retreat to`,
                howToSolve: `Look for a way to counter-attack, remove the attacker, or add another defender.`
            };
        }
    }
    return null;
}

function predictNextOpponentIdea({
    fen,
    best = null,
    bestLine = null,
    me = 'w',
    oppSide = 'Black',
    immediateThreatSan = '',
    fullMoveNum = 1,
    spoilerForbidden = []
}) {
    // 1. Best concrete 2-ply lookahead from the engine PV after your best reply
    if (best?.ok && best.fenAfter && Array.isArray(bestLine?.pvUci) && bestLine.pvUci.length >= 2) {
        const followUci = bestLine.pvUci[1];
        const rCausal = analyzeMoveCausality(best.fenAfter, followUci, { playerColor: me });
        if (rCausal?.ok && rCausal.san !== immediateThreatSan) {
            const rNat = describeMoveCausalityNatural(rCausal, { perspectiveSide: me, suppressHang: true });
            const rVp = String(rNat?.verbPhrase || '').trim();
            if (rVp && !/\b(?:expands its reach|makes a quiet move)\b/i.test(rVp)) {
                const line = `After you handle this, expect ${oppSide} to follow up with ${rCausal.san} (${flattenNestedParens(rVp)}).`;
                if (!isSpoilerLeak(line, spoilerForbidden)) return line;
            }
        }
    }

    // 2. Human-likely opponent plan after best reply (or on current board)
    const probeFen = best?.ok && best.fenAfter ? best.fenAfter : fen;
    try {
        const plan = detectHumanLikelyOpponentPlan(probeFen, { playerColor: me });
        if (plan?.san && plan.san !== immediateThreatSan && plan.verbPhrase) {
            const line = `Beyond this turn, watch for ${oppSide} aiming at ${plan.san} (${flattenNestedParens(plan.verbPhrase)}).`;
            if (!isSpoilerLeak(line, spoilerForbidden)) return line;
        }
    } catch {}

    // 3. Structural future risk: uncastled king past move 4
    const ks = evaluateKingSafetyAudit(fen, me);
    if (ks?.myKing?.stuckInCenter && fullMoveNum >= 5) {
        const line = `Once the immediate danger clears, prioritize getting your king castled off ${ks.myKing.kingSq} before ${oppSide} opens the center.`;
        if (!isSpoilerLeak(line, spoilerForbidden)) return line;
    }
    return '';
}

/**
 * Selective, Zero-Wolf-Crying Automatic Move Alert Generator.
 * Speaks automatically as a self-contained, forward-looking mini-lesson (2-3 sentences)
 * so hands-free players get tactical diagnosis, actionable guidance, and what comes next.
 */
export function evaluateSelectiveAutoAlert(opts = {}) {
    const res = _evaluateSelectiveAutoAlert(opts);
    if (!res?.text) return res;
    const { eloBand } = resolveCoachingElo({
        playerElo: opts.playerElo ?? null,
        eloBand: opts.eloBand ?? null,
        skillLevel: opts.skillLevel ?? null,
        priorElo: opts.priorElo ?? null,
        gameHistory: opts.gameHistory || [],
        playerColor: opts.playerColor || 'w'
    });
    if (eloBand === 'CLUB') {
        return { ...res, text: adaptCoachingVocabulary(res.text, eloBand) };
    }
    return res;
}

function _evaluateSelectiveAutoAlert({
    fen,
    beforeFen = '',
    playerColor = 'w',
    playedMove = null,
    prevEvalCp = null,
    currEvalCp = null,
    prevBestUci = '',
    topLines = [],
    chattiness = 'normal',
    pliesSinceLastAuto = 99,
    gameHistory = [],
    playerElo = null,
    eloBand: rawAutoEloBand = null,
    skillLevel = null,
    priorElo = null,
    phraseSelector = new PhraseSelector()
} = {}) {
    const board = safeChess(fen);
    if (!board || board.in_checkmate() || board.in_stalemate()) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    const isQuiet = chattiness === 'quiet';
    const isChatty = chattiness === 'chatty';
    const fullMoveNum = Number(String(fen || '').split(' ')[5]) || 1;

    // Case A: Player just moved (`playedMove.color === me`)
    if (playedMove && playedMove.color === me && beforeFen) {
        if (isQuiet && pliesSinceLastAuto < 4) return null;
        const pUci = `${playedMove.from}${playedMove.to}${playedMove.promotion || ''}`;
        // Fast skip in normal/quiet mode when eval didn't swing enough (avoids wasted work on calm turns).
        const hasEvalPairA = Number.isFinite(prevEvalCp) && Number.isFinite(currEvalCp);
        let wpLoss = hasEvalPairA ? computeWinProbLoss(prevEvalCp, currEvalCp).wpLoss : 0;
        const threshold = isChatty ? 10 : (isQuiet ? 30 : 20);
        if (!isChatty && hasEvalPairA && wpLoss < threshold) return null;

        const pCausal = analyzeMoveCausality(beforeFen, pUci, { playerColor: me });
        if (!pCausal.ok || pCausal.isForcedOnlyMove) return null;

        if (!hasEvalPairA && pCausal.hangsMovedPiece && pCausal.hangsMovedPiece.netLossPawns >= (isChatty ? 1.5 : (isQuiet ? 3 : 2))) {
            wpLoss = isQuiet ? 32 : 25;
        }
        if (wpLoss >= threshold) {
            const punishLine = normalizeTopLinesForSide(fen, opp, topLines).lines[0];
            const punishSan = punishLine?.san || pCausal.hangsMovedPiece?.recaptureSan || '';
            if (!punishSan) return null;

            const prevBest = prevBestUci ? analyzeMoveCausality(beforeFen, prevBestUci, { playerColor: me }) : null;
            const punishCausal = punishLine?.uci ? analyzeMoveCausality(fen, punishLine.uci, { playerColor: me }) : null;
            const prevBestSafe = prevBest?.ok && prevBest.uci !== pCausal.uci && (!prevBest.hangsMovedPiece || prevBest.givesMate);
            const punishVp = punishCausal?.ok ? flattenNestedParens(describeMoveCausalityNatural(punishCausal, { perspectiveSide: me, suppressHang: true }).verbPhrase) : '';
            const punishFollow = (punishCausal?.ok && punishLine?.pvUci?.length >= 3)
                ? (() => {
                    const b2 = safeChess(punishCausal.fenAfter);
                    if (!b2) return '';
                    const r1 = resolveMove(b2, punishLine.pvUci[1]);
                    if (!r1) return '';
                    b2.move(r1);
                    const f2 = analyzeMoveCausality(b2.fen(), punishLine.pvUci[2], { playerColor: me });
                    if (!f2?.ok) return '';
                    const f2Vp = flattenNestedParens(describeMoveCausalityNatural(f2, { perspectiveSide: me, suppressHang: true }).verbPhrase);
                    return f2Vp ? ` After ${r1.san}, ${oppSide} keeps pressing with ${f2.san} (${f2Vp}).` : '';
                })()
                : '';
            const betterWasClause = prevBestSafe
                ? `${punishVp ? `It ${punishVp}. ` : ''}${prevBest.san} was stronger (${flattenNestedParens(describeMoveCausalityNatural(prevBest, { perspectiveSide: me }).verbPhrase)}).${punishFollow}`
                : (punishVp
                    ? `${punishSan} ${punishVp}.${punishFollow}`
                    : punishFollow.trim());

            const text = realizeFromBank(phraseSelector, 'AUTO:BLUNDER_ALERT', {
                playedSan: pCausal.san,
                oppSide,
                punishSan,
                wpLoss: String(Math.round(wpLoss)),
                betterWasClause
            }, `Careful after ${pCausal.san}: that allows ${oppSide}'s ${punishSan}. ${betterWasClause}`, `${fen}:autoA`).replace(/\s{2,}/g, ' ').trim();

            return {
                actionId: 'AUTO_ALERT',
                text,
                checkedPredicates: [`${pCausal.san} allowed ${oppSide} ${punishSan}`],
                arrows: punishLine ? [[punishLine.from, punishLine.to]] : [],
                variationUcis: punishLine?.pvUci?.slice(0, 3) || (punishLine?.uci ? [punishLine.uci] : []),
                turnRecord: {
                    id: `${Date.now()}-AUTO`,
                    actionId: 'AUTO_ALERT',
                    fen,
                    analysisFen: beforeFen,
                    focusMove: prevBestSafe ? prevBest : pCausal,
                    blunderMove: pCausal
                }
            };
        }

        // A-habit: Coach repeated opening piece or passive retreat streaks cleanly when no major blunder fired.
        if (isChatty && pliesSinceLastAuto >= 6 && wpLoss >= 5 && wpLoss < threshold && Array.isArray(gameHistory) && gameHistory.length >= 2) {
            const trajA = analyzeGameTrajectory(fen, gameHistory, { playerColor: me });
            const habitNote = trajA?.samePieceOpening?.note || trajA?.passiveRetreatStreak?.note || '';
            if (habitNote) {
                return {
                    actionId: 'AUTO_ALERT',
                    text: habitNote,
                    checkedPredicates: ['Live game-history habit nudge'],
                    arrows: [[pCausal.from, pCausal.to]],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        trajectory: trajA,
                        focusMove: pCausal
                    }
                };
            }
        }

        // Chatty praise for genuinely strong/concrete player moves (paced by cooldown so it never spams).
        if (isChatty && pliesSinceLastAuto >= 4 && fullMoveNum >= 3 && prevBestUci && pCausal.uci === prevBestUci && wpLoss <= 2) {
            const isNotableGoodMove = Boolean(
                pCausal.givesMate || pCausal.directFork || pCausal.createdSkewer || pCausal.createdPin
                || (pCausal.captured && pCausal.seePawns >= 1)
                || pCausal.san === 'O-O' || pCausal.san === 'O-O-O'
            );
            if (isNotableGoodMove) {
                const nat = describeMoveCausalityNatural(pCausal, { perspectiveSide: me });
                if (nat?.verbPhrase && nat.verbPhrase.length >= 14) {
                    const openers = ['Nice find:', 'Clean move:', 'Good choice:', 'Sharp move:'];
                    const lead = openers[fullMoveNum % openers.length];
                    return {
                        actionId: 'AUTO_ALERT',
                        text: `${lead} ${pCausal.san} ${nat.verbPhrase}.`,
                        checkedPredicates: [`Matched top move ${pCausal.san}`],
                        arrows: [[pCausal.from, pCausal.to]],
                        turnRecord: {
                            id: `${Date.now()}-AUTO`,
                            actionId: 'AUTO_ALERT',
                            fen,
                            analysisFen: fen,
                            focusMove: pCausal
                        }
                    };
                }
            }
        }
        return null;
    }

    // Case B: Opponent just moved (`board.turn() === me` and `playedMove.color === opp`) — it is now YOUR turn!
    if (playedMove && playedMove.color === opp && board.turn() === me && beforeFen) {
        const hasEvalPairB = Number.isFinite(prevEvalCp) && Number.isFinite(currEvalCp);
        let wpGain = hasEvalPairB ? computeWinProbLoss(currEvalCp, prevEvalCp).wpLoss : 0;
        const inCheckNowB = board.in_check();
        // Forced 1-evasion checks leave zero decision to coach; stay quiet instead of saying "Spot the chance here".
        if (inCheckNowB && board.moves().length === 1) {
            return null;
        }
        // Fast skip in normal mode when opponent moved quietly with no check, no big eval swing, and cooldown active.
        // Quiet mode bypasses this fast-skip so B2-threat can still catch mate-in-1 / royal fork emergencies.
        if (!isChatty && !isQuiet && !inCheckNowB && hasEvalPairB && wpGain < 14 && pliesSinceLastAuto < 4) {
            return null;
        }
        const oppCausal = analyzeMoveCausality(beforeFen, `${playedMove.from}${playedMove.to}${playedMove.promotion || ''}`, { playerColor: me });
        if (!oppCausal.ok) return null;
        // Enrich opponent quiet move so commentary reflects concrete board consequences rather than bare reach counts.
        if (!oppCausal.isCheckEvasion && !oppCausal.captured && !oppCausal.givesCheck && !oppCausal.givesMate && !oppCausal.hangsMovedPiece) {
            const oppDelta = analyzeQuietMoveDelta(beforeFen, oppCausal.uci, { playerColor: opp, pvUci: [] });
            if (oppDelta && !oppDelta.fromForest) oppCausal.quietMotif = oppDelta;
            else if (!oppCausal.quietMotif && oppDelta) oppCausal.quietMotif = oppDelta;
        }
        const { lines } = normalizeTopLinesForSide(fen, me, topLines);
        const best = lines[0] ? analyzeMoveCausality(fen, lines[0].uci, { playerColor: me }) : null;

        // B1: Opponent hung a concrete tactical shot or slipped noticeably!
        // Never fire on a losing board (currEvalCp <= -150) or repeat the exact same hanging target two plies in a row.
        const isAlreadyFlaggedPrev = Boolean(prevBestUci && best?.uci && prevBestUci === best.uci);
        const bestIsRealTactic = Boolean(
            best?.ok && !best.hangsMovedPiece && (
                best.givesMate
                || best.directFork
                || best.createdSkewer
                || best.createdPin
                || (best.captured && best.seePawns >= 2)
                || best.directWinningTargets?.some(t => t.seeGain >= 2)
            )
        );
        const isBigGift = Boolean(
            bestIsRealTactic && !isAlreadyFlaggedPrev
            && (currEvalCp === null || currEvalCp > -150)
            && (isQuiet
                ? (pliesSinceLastAuto >= 4 && (best.givesMate || (oppCausal.hangsMovedPiece?.netLossPawns >= 4 && best.captured && best.seePawns >= 4)))
                : (oppCausal.hangsMovedPiece && oppCausal.hangsMovedPiece.netLossPawns >= 2
                    && (best.givesMate || (best.captured && best.seePawns >= 2) || best.directFork || best.createdSkewer)))
        );
        const isChattyOpening = Boolean(
            isChatty && bestIsRealTactic && !isAlreadyFlaggedPrev
            && (currEvalCp === null || currEvalCp > -150)
            && (
                wpGain >= 10
                || best.givesMate
                || best.directFork
                || best.createdSkewer
                || (oppCausal.hangsMovedPiece && oppCausal.hangsMovedPiece.netLossPawns >= 1 && best.captured && best.seePawns >= 1)
            )
        );
        if (isBigGift || isChattyOpening) {
            const targetDesc = best.givesMate
                ? `${oppSide}'s king`
                : (best.createdSkewer
                    ? `a skewer against ${oppSide}'s ${best.createdSkewer.frontPiece} and ${best.createdSkewer.behindPiece}`
                    : (best.capturedName && best.seePawns >= 2
                        ? `exposed material`
                        : (best.directFork
                            ? `a double attack against ${oppSide}'s pieces`
                            : (best.createdPin
                                ? `a pin against ${oppSide}'s ${best.createdPin.pinnedPiece}`
                                : `${oppSide}'s loose pieces`))));
            const giftWhy = oppCausal.hangsMovedPiece
                ? ` That left their ${oppCausal.pieceName} on ${oppCausal.to} vulnerable.`
                : (oppCausal.abandonedDefenses?.length
                    ? ` Moving off ${oppCausal.from} dropped protection around ${oppCausal.abandonedDefenses[0].sq}.`
                    : '');
            const giftNext = best.givesMate
                ? ` Once you strike, ${oppSide} has no escape left.`
                : (best.directFork
                    ? ` ${oppSide} will only be able to rescue one target on the next turn.`
                    : (best.capturedName && best.seePawns >= 2
                        ? ` Taking it wins clean material before ${oppSide} can consolidate.`
                        : ''));
            const giftBase = realizeFromBank(phraseSelector, 'AUTO:MISSED_TACTIC', {
                oppSide,
                oppLastSan: oppCausal.san,
                piece: best.pieceName,
                from: best.from,
                targetDesc
            }, `After ${oppSide}'s ${oppCausal.san}, there is a tactical opening: look at your ${best.pieceName} on ${best.from} for ${targetDesc}.`, `${fen}:autoB`);
            const text = `${giftBase}${giftWhy}${giftNext}`.replace(/\s{2,}/g, ' ').trim();

            return {
                actionId: 'AUTO_ALERT',
                text,
                checkedPredicates: [`${oppSide} ${oppCausal.san} left tactical shot for ${colorName(me)} ${best.pieceName} on ${best.from}`],
                squares: [best.from],
                arrows: [],
                turnRecord: {
                    id: `${Date.now()}-AUTO`,
                    actionId: 'AUTO_ALERT',
                    fen,
                    analysisFen: fen,
                    withheldDestination: best.to,
                    focusMove: best
                }
            };
        }

        // B2-check: Never emit "Deal with the check first." filler!
        // Stay silent on forced 1-move evasions; in chatty mode with >= 2 choices, coach the true checker + SEE-safe evasion trade-offs!
        if (inCheckNowB) {
            if (!isChatty || pliesSinceLastAuto < 2) return null;
            const evasions = board.moves({ verbose: true });
            if (evasions.length <= 1) return null;
            const myKingSqB = listPieces(board).find(p => p.color === me && p.type === 'k')?.sq || '';
            const trueCheckers = myKingSqB ? geometricAttackers(board, myKingSqB, opp) : [];
            const trueChecker = trueCheckers[0] || null;
            const checkerPiece = trueChecker?.name || oppCausal.pieceName || 'piece';
            const isDiscChk = Boolean(oppCausal.isDiscoveredCheck || (trueChecker && trueChecker.sq !== oppCausal.to));
            const chkDescB = isDiscChk
                ? `discovered check from ${oppSide}'s ${checkerPiece}`
                : `${oppSide}'s ${checkerPiece} check`;
            const castStrB = board.fen().split(/\s+/)[2] || '-';
            const myCanCastleNow = me === 'w' ? /[KQ]/.test(castStrB) : /[kq]/.test(castStrB);
            const safeCaptures = evasions.filter(m => m.captured && trueChecker?.sq === m.to && safeSee(fen, m.from, m.to, board) >= -1);
            const safeBlocks = evasions.filter(m => !m.captured && m.piece !== 'k' && safeSee(fen, m.from, m.to, board) >= -1);
            const canCapture = safeCaptures.length > 0;
            const canBlock = safeBlocks.length > 0;
            const checkTemplates = canCapture
                ? [
                    `Watch the ${chkDescB}: compare capturing the ${checkerPiece} against stepping your king away.`,
                    `You have ${evasions.length} legal replies to ${chkDescB}. Test whether capturing cleanly beats moving your king.`,
                    `Check from ${oppSide}'s ${oppCausal.san}: weigh capturing the ${checkerPiece} against stepping your king to safety.`
                ]
                : (canBlock
                    ? [
                        myCanCastleNow
                            ? `Compare blocking ${chkDescB} against moving your king and giving up castling rights.`
                            : `Compare blocking ${chkDescB} against stepping your king to a safer square.`,
                        `${evasions.length} legal answers meet ${oppSide}'s ${oppCausal.san}. Check whether interposing holds your coordination better than a king move.`,
                        `Against ${chkDescB}, weigh blocking the line before committing your king.`
                    ]
                    : [
                        `Compare your ${evasions.length} king flight squares carefully after ${oppSide}'s ${oppCausal.san}: pick the one that keeps your defenders connected.`,
                        `Check each legal reply to ${chkDescB} carefully so you avoid follow-up checks or forks.`,
                        `With ${evasions.length} legal ways out of ${chkDescB}, look for the square that stays safest and keeps attacked pieces defended.`
                    ]);
            const chkNext = predictNextOpponentIdea({
                fen,
                best,
                bestLine: lines[0] || null,
                me,
                oppSide,
                fullMoveNum,
                spoilerForbidden: best?.ok ? [best.to, best.san] : []
            });
            const baseChkText = phraseSelector.pick('AUTO:CHECK_CHOICE', checkTemplates, { seedKey: `${fen}:chk` });
            const text = chkNext ? `${baseChkText} ${chkNext}` : baseChkText;
            return {
                actionId: 'AUTO_ALERT',
                text,
                checkedPredicates: [`${oppSide} ${oppCausal.san} checks ${colorName(me)} king (${evasions.length} legal evasions)`],
                arrows: [[oppCausal.from, oppCausal.to]],
                turnRecord: {
                    id: `${Date.now()}-AUTO`,
                    actionId: 'AUTO_ALERT',
                    fen,
                    analysisFen: fen,
                    withheldDestination: best?.to || '',
                    focusMove: best || oppCausal
                }
            };
        }

        // B1-zwischenzug: Anti-reflex-recapture intermezzo alert (spoiler-free!).
        if (!isQuiet && !inCheckNowB && best?.ok && pliesSinceLastAuto >= 2 && (currEvalCp === null || currEvalCp > -150)) {
            const zwAuto = detectZwischenzug(fen, beforeFen, { playerColor: me, bestMove: best, topLines: lines, gameHistory });
            if (zwAuto?.spoilerFreeHint && (best.givesCheck || best.directFork || best.givesMate || (lines.length >= 2 && Number.isFinite(lines[0]?.cp) && Number.isFinite(lines[1]?.cp) && (lines[0].cp - lines[1].cp) >= 120))) {
                return {
                    actionId: 'AUTO_ALERT',
                    text: zwAuto.spoilerFreeHint,
                    checkedPredicates: [`Zwischenzug beats automatic recapture on ${zwAuto.capSq}`],
                    squares: [best.from],
                    arrows: [],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        withheldDestination: best.to,
                        zwischenzugInfo: zwAuto,
                        focusMove: best
                    }
                };
            }
        }

        // B2-threat: Self-contained tactical diagnosis + pin/retreat constraint + how to solve + future prediction!
        const th = evaluateImmediateThreats(fen, me);
        const topThreat = th?.threats?.[0] || null;
        const isMateTh = Boolean(topThreat && (topThreat.kind === 'MATE_IN_ONE' || topThreat.kind === 'BACK_RANK_MATE_NET' || topThreat.kind === 'FORCED_MATE_NET'));
        const isForkTh = Boolean(topThreat && topThreat.kind === 'ROYAL_FORK_CHECK');
        const threatWorthy = Boolean(
            topThreat && (
                isMateTh
                || isForkTh
                || (topThreat.seeGain || 0) >= (isQuiet ? 5 : 2)
            )
        );
        if (threatWorthy && (isMateTh ? pliesSinceLastAuto >= 1 : (isChatty || (isQuiet ? pliesSinceLastAuto >= 3 : pliesSinceLastAuto >= 2)))) {
            const impactText = topThreat.kind === 'MATE_IN_ONE' || topThreat.san?.includes('#')
                ? `threatens immediate checkmate (${topThreat.san})`
                : (isMateTh
                    ? `starts a dangerous mating net against your king`
                    : (isForkTh
                        ? (topThreat.isTrueRoyal || topThreat.targetPiece === 'queen'
                            ? `threatens a royal fork hitting your king and queen`
                            : `threatens a check forking your king and ${topThreat.targetPiece || 'piece'}`)
                        : (topThreat.targetPiece
                            ? `threatens to win your ${topThreat.targetPiece} on ${topThreat.targetSq || topThreat.to}`
                            : 'creates an immediate tactical threat')));
            const constraint = topThreat.targetSq ? describeThreatConstraint(fen, topThreat.targetSq, me, oppSide) : null;
            const captureEliminatesThreat = Boolean(best?.ok && topThreat.from && best.to === topThreat.from);
            const castleBreaksPin = Boolean(best?.ok && best.castlesKing && constraint?.kind === 'ABSOLUTE_PIN');

            // Sentence 1: Lead with the real tactical constraint (never robotic "Alert after...").
            let s1;
            if (constraint?.kind === 'ABSOLUTE_PIN') {
                s1 = `${oppSide}'s ${oppCausal.san} sets up ${topThreat.san}, and ${constraint.clause}.`;
            } else if (constraint?.kind === 'RELATIVE_PIN') {
                s1 = `Watch ${topThreat.san}: ${constraint.clause}, leaving ${topThreat.targetSq} under real pressure.`;
            } else if (constraint?.kind === 'NO_SAFE_RETREAT') {
                s1 = `Watch ${topThreat.san}: ${impactText}, and ${constraint.clause}.`;
            } else if (isMateTh) {
                const jailSquares = topThreat.blockingShelterSquares?.length ? ` while your own pawns on ${topThreat.blockingShelterSquares.join(', ')} box the king in` : '';
                s1 = `${oppSide}'s ${oppCausal.san} opens ${topThreat.san}, which ${impactText}${jailSquares}.`;
            } else {
                s1 = `${oppSide}'s ${oppCausal.san} sets up ${topThreat.san}, which ${impactText}.`;
            }

            // Sentence 2: Actionable conceptual coaching (how to deal with it without spoiling quiet destinations).
            let s2 = '';
            if (captureEliminatesThreat && constraint?.kind === 'ABSOLUTE_PIN') {
                s2 = `Since the ${PIECE_NAMES[constraint.pin.pinnedType] || 'piece'} is frozen in place, removing the attacking ${topThreat.attackerPiece || 'piece'} on ${topThreat.from} eliminates the threat directly.`;
            } else if (captureEliminatesThreat) {
                s2 = `Removing the attacking ${topThreat.attackerPiece || 'piece'} on ${topThreat.from} cancels the threat before it lands.`;
            } else if (castleBreaksPin) {
                s2 = `Castling gets your king off the ${constraint.pin.behind[0]}-file and breaks the pin cleanly.`;
            } else if (constraint?.howToSolve) {
                s2 = constraint.howToSolve;
            } else if (isMateTh) {
                s2 = topThreat.kind === 'BACK_RANK_MATE_NET'
                    ? `Either guard the back rank, capture the checking piece, or give your king an escape square immediately.`
                    : `Block the attacking line, capture the key attacker, or step your king to safety before continuing your own plan.`;
            } else if (isForkTh) {
                s2 = `Defend the fork square, move your king out of alignment, or strike first with a forcing move.`;
            } else {
                s2 = `Move the target to safety, add a defender, or counter-attack something equally valuable.`;
            }

            // Sentence 3: Forward-looking prediction (1-2 plies ahead).
            const spoilerForbidden = (best?.ok && !captureEliminatesThreat && !castleBreaksPin)
                ? [best.to, best.san]
                : [];
            const s3 = predictNextOpponentIdea({
                fen,
                best,
                bestLine: lines[0] || null,
                me,
                oppSide,
                immediateThreatSan: topThreat.san,
                fullMoveNum,
                spoilerForbidden
            });

            const thArrows = [];
            if (topThreat.from && topThreat.to) thArrows.push([topThreat.from, topThreat.to]);
            if (constraint?.pin?.pinner && constraint?.pin?.behind) {
                thArrows.push([constraint.pin.pinner, constraint.pin.behind]);
            }
            const thSquares = [topThreat.targetSq, constraint?.pin?.pinned, constraint?.pin?.behind].filter(Boolean);

            return {
                actionId: 'AUTO_ALERT',
                text: [s1, s2, s3].filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim(),
                checkedPredicates: [
                    `Immediate ${oppSide} threat ${topThreat.san} detected`,
                    ...(constraint ? [`Constraint: ${constraint.kind} on ${topThreat.targetSq}`] : [])
                ],
                arrows: thArrows,
                squares: [...new Set(thSquares)],
                variationUcis: topThreat.from && topThreat.to ? [`${topThreat.from}${topThreat.to}`] : [],
                turnRecord: {
                    id: `${Date.now()}-AUTO`,
                    actionId: 'AUTO_ALERT',
                    fen,
                    analysisFen: fen,
                    withheldDestination: spoilerForbidden[0] || '',
                    focusMove: best || oppCausal,
                    threatMove: topThreat
                }
            };
        }

        // B2-hidden-danger: Wire BinProp witnesses (`oppPindefs`, overloaded defender `DD` mine, `TRAP_SELF`) when no direct threat fired!
        if (!isQuiet && !topThreat && pliesSinceLastAuto >= (isChatty ? 3 : 5) && fullMoveNum >= 5) {
            const bpAuto = binPropWitnesses({ fen, beforeFen, playerColor: me, bestMoves: best?.ok ? [best.uci] : [] });
            const pinDanger = bpAuto?.oppPindefs?.find(p => (p.see || 0) >= 2) || null;
            if (pinDanger) {
                const pinNext = predictNextOpponentIdea({
                    fen,
                    best,
                    bestLine: lines[0] || null,
                    me,
                    oppSide,
                    immediateThreatSan: pinDanger.moveSan,
                    fullMoveNum,
                    spoilerForbidden: best?.ok ? [best.to, best.san] : []
                });
                return {
                    actionId: 'AUTO_ALERT',
                    text: `Your ${PIECE_NAMES[pinDanger.pinnedDefenderType] || 'piece'} on ${pinDanger.pinnedDefender} is pinned right now, so it cannot really guard ${pinDanger.target} against ${pinDanger.moveSan}. Break the pin, step the piece behind it to safety, or bring another defender to ${pinDanger.target}.${pinNext ? ` ${pinNext}` : ''}`,
                    checkedPredicates: [`Pinned defender ${pinDanger.pinnedDefender} exposes ${pinDanger.target}`],
                    arrows: [[pinDanger.pinner, pinDanger.behind]],
                    squares: [pinDanger.pinnedDefender, pinDanger.target],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        tacticalWitness: { code: 'PINDEF', ...pinDanger },
                        focusMove: best || oppCausal
                    }
                };
            }
            if (bpAuto?.overloadedMine) {
                const dd = bpAuto.overloadedMine;
                return {
                    actionId: 'AUTO_ALERT',
                    text: `Your ${PIECE_NAMES[dd.defenderType] || 'piece'} on ${dd.defenderSq} is doing double duty as the sole guard of both ${dd.targets[0]} and ${dd.targets[1]}. If ${oppSide} attacks one of them, pulling that defender away leaves the other hanging, so back up one target or trade off an attacker first.`,
                    checkedPredicates: [`Overloaded defender ${dd.defenderSq} guarding ${dd.targets[0]} and ${dd.targets[1]}`],
                    squares: [dd.defenderSq, ...dd.targets],
                    arrows: [],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        tacticalWitness: dd,
                        focusMove: best || oppCausal
                    }
                };
            }
            if (bpAuto?.trapSelf && bpAuto.trapSelf.safeSquares.length <= 1) {
                const ts = bpAuto.trapSelf;
                const sqTxt = ts.safeSquares.length === 0 ? 'zero safe squares left' : `only ${ts.safeSquares[0]} left as a safe retreat`;
                return {
                    actionId: 'AUTO_ALERT',
                    text: `Your ${PIECE_NAMES[ts.pieceType] || 'piece'} on ${ts.pieceSq} is running out of room with ${sqTxt}. Watch for ${oppSide} pushing pawns or swinging a piece to close that last exit, and open a retreat lane before it gets trapped.`,
                    checkedPredicates: [`Self-trap warning on ${ts.pieceSq}`],
                    squares: [ts.pieceSq, ...ts.safeSquares],
                    arrows: [],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        tacticalWitness: ts,
                        focusMove: best || oppCausal
                    }
                };
            }
        }

        // B2-temptation-inoculation: Warn against high-probability human blunder traps when hazard is elevated.
        const { elo: autoElo, eloBand: autoEloBand } = resolveCoachingElo({ playerElo, eloBand: rawAutoEloBand, skillLevel, priorElo, gameHistory, playerColor: me });
        const hazardScore = predictBlunderHazard(fen, { topLines: lines, elo: autoElo });
        const hazardMin = autoEloBand === 'CLUB' ? 0.58 : (autoEloBand === 'ADVANCED' ? 0.72 : 0.68);
        const probMin = autoEloBand === 'CLUB' ? 0.18 : (autoEloBand === 'ADVANCED' ? 0.20 : 0.22);
        if (!isQuiet && !topThreat && best?.ok && pliesSinceLastAuto >= 4 && (isChatty || hazardScore >= hazardMin) && fullMoveNum >= 4) {
            const trapAuto = detectHumanTemptationTrap(fen, { playerColor: me, bestMove: best, topLines: lines, describeMove: describeMoveCausalityNatural, elo: autoElo });
            if (
                trapAuto?.refutationMove
                && trapAuto.humanProb >= probMin
                && trapAuto.trapMove?.san !== best.san
                && trapAuto.trapMove?.to !== best.to
                && trapAuto.refutationMove.san !== best.san
            ) {
                const lead = autoEloBand === 'CLUB' ? 'Careful with the tempting' : 'Watch out for the tempting';
                let alertText = `${lead} ${trapAuto.trapMove.san}: it runs into ${trapAuto.refutationMove.san}.`;
                const bestSanEsc = String(best.san || '').replace(/[+#=]/g, '\\$&');
                const spoilerRx = new RegExp(`\\b(?:${best.to}${bestSanEsc ? `|${bestSanEsc}` : ''})\\b`);
                const trapSim = analyzeMoveCausality(fen, trapAuto.trapMove.uci, { playerColor: me });
                if (trapSim?.ok && trapSim.fenAfter && trapAuto.refutationMove?.uci) {
                    const refCausal = analyzeMoveCausality(trapSim.fenAfter, trapAuto.refutationMove.uci, { playerColor: me });
                    const refVp = refCausal?.ok ? flattenNestedParens(describeMoveCausalityNatural(refCausal, { perspectiveSide: me, suppressHang: true }).verbPhrase) : '';
                    if (refVp && !spoilerRx.test(refVp)) {
                        alertText = `${lead} ${trapAuto.trapMove.san}: it runs into ${trapAuto.refutationMove.san}, which ${refVp}.`;
                    }
                }
                const hintTail = describeSpoilerFreePieceJob(best, { oppSide });
                if (hintTail && !spoilerRx.test(hintTail)) {
                    alertText += hintTail;
                }
                if (!spoilerRx.test(alertText)) {
                    return {
                        actionId: 'AUTO_ALERT',
                        text: alertText,
                        checkedPredicates: [`Human temptation trap inoculation: ${trapAuto.trapMove.san} (elo ${autoElo}, ${autoEloBand})`],
                        arrows: [[trapAuto.trapMove.from, trapAuto.trapMove.to]],
                        turnRecord: {
                            id: `${Date.now()}-AUTO`,
                            actionId: 'AUTO_ALERT',
                            fen,
                            analysisFen: fen,
                            withheldDestination: best.to,
                            contrastTrapMove: trapAuto.trapMove,
                            focusMove: best
                        }
                    };
                }
            }
        }

        // B2-club-misconception: Surface common structural mistakes proactively for CLUB players without spoiling the best move.
        if (!isQuiet && !topThreat && autoEloBand === 'CLUB' && best?.ok && pliesSinceLastAuto >= (isChatty ? 4 : 6) && fullMoveNum >= 5) {
            const sitAuto = analyzeChessSituations(fen, me, { topLines: lines, bestCausal: best, eloBand: 'CLUB' });
            if (sitAuto?.topMisconception?.prob >= 0.68 && sitAuto.primary?.ruleScore >= 0.80) {
                const mw = lookupSituationParagraph(sitAuto.primary.id, 'MISCONCEPTION_WARN', { eloBand: 'CLUB', bindings: sitAuto.primary.bindings, seedKey: fen });
                const bestSanEsc = String(best.san || '').replace(/[+#=]/g, '\\$&');
                const mwSpoilerRx = new RegExp(`\\b(?:${best.to}${bestSanEsc ? `|${bestSanEsc}` : ''})\\b`);
                if (mw?.text && !mwSpoilerRx.test(mw.text)) {
                    return {
                        actionId: 'AUTO_ALERT',
                        text: mw.text,
                        checkedPredicates: [`Misconception warning surfaced (${sitAuto.topMisconception.id}, CLUB)`],
                        arrows: [],
                        turnRecord: {
                            id: `${Date.now()}-AUTO`,
                            actionId: 'AUTO_ALERT',
                            fen,
                            analysisFen: fen,
                            situationId: sitAuto.primary.id,
                            withheldDestination: best.to,
                            focusMove: best
                        }
                    };
                }
            }
        }

        // B3: Proactive forward-looking coaching (runs in chatty every >=3 plies and in normal on concrete board shifts every >=8 plies; off in quiet).
        const allowProactiveB3 = (isChatty && pliesSinceLastAuto >= 3) || (!isChatty && !isQuiet && pliesSinceLastAuto >= 8);
        if (allowProactiveB3 && fullMoveNum >= 2) {
            if (currEvalCp !== null && Math.abs(currEvalCp) >= 650) return null;
            const oppNat = describeMoveCausalityNatural(oppCausal, { perspectiveSide: me });
            const vp = String(oppNat?.verbPhrase || '').trim();
            const spoilerListB3 = best?.ok ? [best.to, best.san] : [];
            const futureIdeaB3 = predictNextOpponentIdea({
                fen,
                best,
                bestLine: lines[0] || null,
                me,
                oppSide,
                fullMoveNum,
                spoilerForbidden: spoilerListB3
            });
            const hasRealChange = Boolean(
                oppCausal.directWinningTargets?.length
                || oppCausal.challengedTargets?.length
                || oppCausal.proactiveNextThreats?.length
                || oppCausal.createdPin
                || oppCausal.createdSkewer
                || oppCausal.directFork
                || oppCausal.abandonedDefenses?.length
                || oppCausal.castlesKing
                || (isChatty && vp.length >= 16 && !/\b(?:expanding its reach|advances the [ah]-pawn)\b/i.test(vp))
            );
            if (hasRealChange) {
                const followTip = (!oppCausal.directWinningTargets?.length && !oppCausal.createdPin && !oppCausal.challengedTargets?.length && best?.ok && best.from)
                    ? describeSpoilerFreePieceJob(best, { oppSide })
                    : '';
                const futureTail = futureIdeaB3 && !oppCausal.proactiveNextThreats?.length ? ` ${futureIdeaB3}` : '';
                let b3Templates = [];
                if (oppCausal.directWinningTargets?.length) {
                    const tgt = oppCausal.directWinningTargets[0];
                    b3Templates = [
                        `Your ${tgt.undefended ? 'undefended ' : ''}${tgt.pieceName} on ${tgt.sq} just came under fire from ${oppCausal.san}.${followTip}${futureTail}`,
                        `Watch ${tgt.sq}: ${oppCausal.san} puts direct pressure on your ${tgt.pieceName}.${followTip}${futureTail}`,
                        `${oppCausal.san} turns the attention straight onto your ${tgt.pieceName} at ${tgt.sq}.${followTip}${futureTail}`
                    ];
                } else if (oppCausal.abandonedDefenses?.length) {
                    const ab = oppCausal.abandonedDefenses[0];
                    b3Templates = [
                        `By vacating ${oppCausal.from}, ${oppCausal.san} loosened ${oppSide}'s defense of ${ab.sq}.${followTip}${futureTail}`,
                        `Keep an eye on ${ab.sq}; ${oppCausal.san} just pulled a defender away from it.${followTip}${futureTail}`,
                        `Leaving ${oppCausal.from} with ${oppCausal.san} weakens ${oppSide}'s cover around ${ab.sq}.${followTip}${futureTail}`
                    ];
                } else if (oppCausal.createdPin) {
                    const p = oppCausal.createdPin;
                    b3Templates = [
                        `Your ${p.pinnedPiece} on ${p.pinnedSq} is now pinned to your ${p.behindPiece} on ${p.behindSq} by ${oppCausal.san} along ${p.pinnerSq}-${p.behindSq}.${followTip}${futureTail}`,
                        `After ${oppCausal.san}, your ${p.pinnedPiece} on ${p.pinnedSq} is tied down to your ${p.behindPiece} on ${p.behindSq}.${followTip}${futureTail}`
                    ];
                } else if (oppCausal.challengedTargets?.length) {
                    const ct = oppCausal.challengedTargets[0];
                    b3Templates = [
                        `Fresh tension on ${ct.sq}: ${oppCausal.san} challenges your ${ct.pieceName}.${followTip}${futureTail}`,
                        `${oppCausal.san} asks a question of your ${ct.pieceName} on ${ct.sq}.${followTip}${futureTail}`,
                        `Check the defenders around your ${ct.pieceName} on ${ct.sq} after ${oppCausal.san}.${followTip}${futureTail}`
                    ];
                } else if (oppCausal.castlesKing) {
                    b3Templates = [
                        `${oppSide}'s king just tucked away (${oppCausal.san}), so focus shifts toward central files and piece activity.${followTip}${futureTail}`,
                        `With ${oppSide}'s king castled on ${oppCausal.to}, look to activate your pieces before the center opens.${followTip}${futureTail}`
                    ];
                } else if (oppCausal.proactiveNextThreats?.length) {
                    const nt = oppCausal.proactiveNextThreats[0];
                    const ntSafe = !isSpoilerLeak(nt.threatSan, spoilerListB3);
                    if (!ntSafe && !followTip && !futureTail) return null;
                    b3Templates = ntSafe ? [
                        `${oppSide}'s ${oppCausal.san} prepares ${nt.threatSan} on the next turn.${followTip}`,
                        `Watch out for ${oppSide}'s follow-up idea ${nt.threatSan} behind ${oppCausal.san}.${followTip}`
                    ] : [
                        `${oppCausal.san} ${vp}.${followTip}${futureTail}`
                    ];
                } else {
                    b3Templates = [
                        `${oppSide}'s ${oppCausal.san} ${vp}.${followTip}${futureTail}`,
                        `After ${oppCausal.san} (${flattenNestedParens(vp)}), keep looking ahead.${followTip}${futureTail}`,
                        `With ${oppCausal.san}, ${oppSide} ${vp}.${followTip}${futureTail}`
                    ];
                }
                const b3Text = phraseSelector.pick('AUTO:CHATTY_NOTE', b3Templates, { seedKey: `${fen}:autoB3` }).replace(/\s{2,}/g, ' ').trim();
                if (best?.ok && isSpoilerLeak(b3Text, spoilerListB3)) return null;
                return {
                    actionId: 'AUTO_ALERT',
                    text: b3Text,
                    checkedPredicates: [`Proactive board-consequence note on ${oppSide} ${oppCausal.san}`],
                    arrows: [[oppCausal.from, oppCausal.to]],
                    turnRecord: {
                        id: `${Date.now()}-AUTO`,
                        actionId: 'AUTO_ALERT',
                        fen,
                        analysisFen: fen,
                        withheldDestination: best?.to || '',
                        focusMove: best || oppCausal
                    }
                };
            }
        }
    }

    return null;
}
