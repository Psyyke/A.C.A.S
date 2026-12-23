// Topic-bound multi-tier WHY resolver for Pena.
// Guarantees that clicking "Why?" after ANY non-move or special-move button
// (Targets & outposts, King safety, Pawn breaks, Trades, Who is better, Endgame guide,
// Worst piece, Main plan, My/Their last move, 2nd option, Show line, calm Threats,
// or check-deferred topics) stays strictly on the topic actually discussed.
// Pure module: imports only board-analysis helpers (no circular import with chip-engine.js).

import {
    PIECE_VALUES,
    analyzeMoveCausality,
    analyzeReplyFollowup,
    evaluateImmediateThreats,
    evaluateKingSafetyAudit,
    evaluateTargetsAndOutposts,
    evaluatePawnBreaks,
    evaluatePieceTrades,
    evaluatePositionImbalances,
    evaluateEndgameGuide,
    flipTurnFen,
    listPieces,
    safeChess
} from './board-analysis.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

const TOPIC_LABELS = Object.freeze({
    TARGETS_OUTPOSTS: 'targets and outposts',
    PAWN_BREAKS: 'pawn breaks',
    ENDGAME_GUIDE: 'the endgame picture',
    TRADES: 'trade policy',
    KING_SAFETY: 'king safety',
    WHO_IS_BETTER: 'who stands better',
    WORST_PIECE: 'your least active piece',
    MAIN_PLAN: 'the main plan',
    MY_LAST_MOVE: 'your last move',
    THEIR_LAST_MOVE: 'their last move',
    SECOND_OPTION: 'the second option',
    SHOW_LINE: 'that move sequence',
    THREATS: 'current threats'
});

const SUGGESTED_NEXT = Object.freeze({
    TARGETS_OUTPOSTS: 'Pawn breaks or Main plan',
    PAWN_BREAKS: 'Main plan or Targets & outposts',
    ENDGAME_GUIDE: 'Who is better? or Main plan',
    TRADES: 'Who is better? or Pawn breaks',
    KING_SAFETY: 'Threats or Main plan',
    WHO_IS_BETTER: 'Main plan or Trades',
    WORST_PIECE: 'Main plan or Pawn breaks',
    MAIN_PLAN: 'Hint or Threats',
    MY_LAST_MOVE: 'Threats or Main plan',
    THEIR_LAST_MOVE: 'Hint or Threats',
    SECOND_OPTION: 'Show line or Best move',
    SHOW_LINE: 'Best move or Threats',
    THREATS: 'Hint or Main plan'
});

const fmtList = (arr) => {
    const clean = (arr || []).filter(Boolean);
    if (clean.length <= 1) return clean[0] || '';
    if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
    return `${clean.slice(0, -1).join(', ')}, and ${clean.at(-1)}`;
};

const ordinal = (n) => {
    const num = Number(n);
    if (num === 1) return '1st';
    if (num === 2) return '2nd';
    if (num === 3) return '3rd';
    return `${num}th`;
};

function countSidePawnsByFile(board, color) {
    const map = {};
    for (const f of FILES) map[f] = 0;
    for (const p of listPieces(board)) {
        if (p.color === color && p.type === 'p') map[p.sq[0]]++;
    }
    return map;
}

function countPawnIslands(board, color) {
    const files = Object.entries(countSidePawnsByFile(board, color))
        .filter(([, cnt]) => cnt > 0)
        .map(([f]) => f);
    if (!files.length) return 0;
    let islands = 1;
    for (let i = 1; i < files.length; i++) {
        if (FILES.indexOf(files[i]) - FILES.indexOf(files[i - 1]) > 1) islands++;
    }
    return islands;
}

/**
 * Extracts normalized `topicMeta` object for `lookupPrincipleForPosition()` so Tier 4
 * always selects a book principle that belongs strictly to the active topic.
 */
export function extractTopicMetaForPrinciple(rootTopic, parentTurnRecord) {
    if (!parentTurnRecord) return null;
    if (rootTopic === 'TARGETS_OUTPOSTS') {
        return {
            mode: parentTurnRecord.mode || '',
            featuredTarget: parentTurnRecord.featuredTarget || null,
            featuredOutpost: parentTurnRecord.featuredOutpost || null
        };
    }
    if (rootTopic === 'ENDGAME_GUIDE') {
        const eg = parentTurnRecord.endgameInfo;
        return eg ? {
            mode: eg.mode || (eg.isEndgame ? 'ACTIVE' : 'NOT_YET'),
            squareRule: eg.squareRule || null,
            opposition: eg.opposition || null,
            isRookEndgame: Boolean(eg.isRookEndgame),
            theoreticalEndgame: eg.theoreticalEndgame || null
        } : null;
    }
    if (rootTopic === 'TRADES') {
        const tr = parentTurnRecord.tradeInfo;
        return tr ? {
            mode: tr.mode || '',
            policy: tr.policy || '',
            featuredTrade: tr.featuredTrade || null
        } : null;
    }
    if (rootTopic === 'PAWN_BREAKS') {
        const pb = parentTurnRecord.pawnBreakInfo;
        return pb ? { mode: pb.mode || '' } : null;
    }
    if (rootTopic === 'KING_SAFETY') {
        const ks = parentTurnRecord.kingSafetyInfo;
        return ks ? { symmetric: Boolean(ks.symmetric), myKing: ks.myKing || null } : null;
    }
    if (rootTopic === 'WHO_IS_BETTER') {
        const imb = parentTurnRecord.imbalanceInfo;
        return imb ? { imbalances: imb.imbalances || [], materialDiff: imb.materialDiff || 0 } : null;
    }
    if (rootTopic === 'MY_LAST_MOVE') {
        const lm = parentTurnRecord.lastMoveInfo;
        return lm ? { verdict: lm.verdict || '' } : null;
    }
    return null;
}

/**
 * Resolves Tiers 1, 2, 3, 5, and 6 for non-move and special-move topics.
 * Returns `{ text, checkedPredicates, arrows?, squares?, variationUcis? }` or `null`
 * if the caller should use the standard move-based WHY pipeline.
 */
export function resolveTopicWhyTier(activeTier, ctx) {
    const {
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
    } = ctx;

    // Never handle move-focused topics here except the specialized ones listed below.
    const HANDLED_TOPICS = new Set([
        'TARGETS_OUTPOSTS',
        'PAWN_BREAKS',
        'ENDGAME_GUIDE',
        'TRADES',
        'KING_SAFETY',
        'WHO_IS_BETTER',
        'WORST_PIECE',
        'MAIN_PLAN',
        'MY_LAST_MOVE',
        'THEIR_LAST_MOVE',
        'SECOND_OPTION',
        'SHOW_LINE',
        'THREATS'
    ]);
    if (!HANDLED_TOPICS.has(rootTopic)) return null;

    // Urgent in-check deferral overrides any non-move topic cleanly on Tier 1.
    if (activeTier === 'DIRECT_CAUSAL' && samePos && parentTurnRecord?.checkDeferred) {
        const chk = focus?.checkingPiecesBefore?.[0];
        const chkDesc = chk ? `${oppSide}'s ${chk.name} on ${chk.sq}` : `${oppSide}'s checking piece`;
        const focusVp = focus?.ok ? describeMoveCausalityNatural(focus, { perspectiveSide: me }).verbPhrase : 'gets your king clear';
        return {
            text: `${TOPIC_LABELS[rootTopic] || 'That topic'} waits a turn because ${chkDesc} currently has your king on ${myKing?.sq || geom?.myKingSq} in check. Getting your king out of check comes before everything else, and ${focus?.san || 'a legal evasion'} ${focusVp}.`,
            checkedPredicates: [`King in check: deferred ${rootTopic} until check is resolved`],
            arrows: focus?.ok ? [[focus.from, focus.to]] : [],
            squares: [myKing?.sq, chk?.sq].filter(Boolean)
        };
    }

    // Helper for calm Tier 6 honest wrap-up on non-move topics.
    const buildTopicWrapUp = (customIntro) => {
        const c = geom?.cctCounts || { totalLegal: 0, checks: 0, captures: 0, sampleChecks: [], sampleCaptures: [] };
        const checkStr = c.checks > 0 && c.sampleChecks?.length ? ` (${c.sampleChecks.join(', ')})` : '';
        const capStr = c.captures > 0 && c.sampleCaptures?.length ? ` (${c.sampleCaptures.join(', ')})` : '';
        const demoNote = geom?.matchingConceptDemoTitle
            ? ` You can drill the matching board pattern in Concept lessons under "${geom.matchingConceptDemoTitle}".`
            : '';
        const nextHint = SUGGESTED_NEXT[rootTopic] || 'Hint or Main plan';
        const intro = customIntro || `That covers the main reasoning behind ${TOPIC_LABELS[rootTopic] || 'this topic'} here, with no hidden trick left to unpack.`;
        const forcingScan = (c.checks === 0 && c.captures === 0)
            ? `On this board you have ${c.totalLegal} legal ${c.totalLegal === 1 ? 'move' : 'moves'}, with zero checks or captures available.`
            : `On a quick forcing-move scan, you have ${c.totalLegal} legal ${c.totalLegal === 1 ? 'move' : 'moves'}, with ${c.checks} ${c.checks === 1 ? 'check' : 'checks'}${checkStr} and ${c.captures} ${c.captures === 1 ? 'capture' : 'captures'}${capStr}.`;
        return {
            text: `${intro} ${forcingScan} Try ${nextHint} next if you want a new angle.${demoNote}`,
            checkedPredicates: [
                `Topic exhausted cleanly: ${rootTopic}`,
                `CCT scan: ${c.checks} checks, ${c.captures} captures out of ${c.totalLegal} legal moves`
            ],
            arrows: [],
            squares: myKing?.sq ? [myKing.sq] : []
        };
    };

    // =========================================================================
    // 1. TARGETS_OUTPOSTS (Strict target/weak-pawn/outpost grounding)
    // =========================================================================
    if (rootTopic === 'TARGETS_OUTPOSTS') {
        const tg = (samePos && parentTurnRecord?.targetInfo) || evaluateTargetsAndOutposts(analysisFen, me);
        const featTarget = (samePos && parentTurnRecord?.featuredTarget)
            || tg.looseTargets?.[0]
            || tg.weakEnemyPawns?.[0]
            || null;
        const featOutpost = (samePos && parentTurnRecord?.featuredOutpost) || tg.outposts?.[0] || null;
        const blockers = tg.outpostBlockers || [];
        const hasOutpost = Boolean(featOutpost);
        const targetSquares = [featTarget?.sq, featOutpost?.sq, featTarget?.blockSq].filter(Boolean);
        const myNonPawnCnt = listPieces(board).filter(p => p.color === me && p.type !== 'k' && p.type !== 'p').length;
        const isPureKpMy = myNonPawnCnt === 0 && listPieces(board).filter(p => p.color === opp && p.type !== 'k' && p.type !== 'p').length === 0;
        const blockerSummary = blockers.length > 0
            ? blockers.slice(0, 2).map(b => `${oppSide}'s pawn${b.kickingPawns.length > 1 ? 's' : ''} on ${fmtList(b.kickingPawns)} still cover${b.kickingPawns.length > 1 ? '' : 's'} ${b.sq}`).join('; ')
            : `${oppSide}'s pawns still control the forward central squares`;

        if (activeTier === 'DIRECT_CAUSAL') {
            if (featTarget && featTarget.pieceName) {
                const outpostTail = hasOutpost
                    ? ` Meanwhile, ${featOutpost.sq} stays open as an outpost because no enemy pawn on the adjacent files can chase a minor piece away.`
                    : ` No permanent outpost hole is open yet because ${blockerSummary}.`;
                return {
                    text: `${oppSide}'s ${featTarget.pieceName} on ${featTarget.sq} is a concrete target because ${featTarget.undefended ? 'nothing defends it right now' : `your lower-value ${featTarget.lowerAttacker} puts pressure on it`}.${outpostTail}`,
                    checkedPredicates: [`Target ${oppSide} ${featTarget.pieceName}@${featTarget.sq} verified`, ...(blockers.length ? [`Outpost blockers: ${blockers.map(b => `${b.sq}<-${b.kickingPawns.join(',')}`).join('; ')}`] : [])],
                    arrows: [],
                    squares: targetSquares
                };
            }
            if (featTarget && featTarget.kind === 'isolated pawn') {
                const adjText = featTarget.adjFiles?.length === 1
                    ? `the ${featTarget.adjFiles[0]}-file`
                    : (featTarget.adjFiles?.length === 2 ? `the ${featTarget.adjFiles[0]}- and ${featTarget.adjFiles[1]}-files` : 'either adjacent file');
                const edgeNote = featTarget.isEdgePawn
                    ? ` Because it sits on the ${featTarget.sq[0]}-file edge, ${oppSide} only has one neighboring pawn file and cannot guard ${featTarget.sq} with a pawn.`
                    : ` Because no friendly pawn stands on ${adjText}, ${oppSide} has to defend ${featTarget.sq} with pieces instead of pawns.`;
                const defNote = featTarget.defendersCount === 0
                    ? ` Right now zero enemy pieces defend ${featTarget.sq}.`
                    : ` Right now ${featTarget.defendersCount} enemy ${featTarget.defendersCount === 1 ? 'piece defends' : 'pieces defend'} ${featTarget.sq} against ${featTarget.attackersCount} ${featTarget.attackersCount === 1 ? 'attacker' : 'attackers'} from your side.`;
                const outpostTail = hasOutpost
                    ? ` Square ${featOutpost.sq} also qualifies as an outpost hole safe from enemy pawns.`
                    : ` No permanent outpost hole is open yet because ${blockerSummary}.`;
                return {
                    text: `${oppSide}'s pawn on ${featTarget.sq} is isolated, with no neighboring pawn left on ${adjText}.${edgeNote}${defNote}${outpostTail}`,
                    checkedPredicates: [`Isolated pawn ${oppSide}@${featTarget.sq}: defenders=${featTarget.defendersCount}, attackers=${featTarget.attackersCount}`, ...(featTarget.adjFiles?.length ? [`Empty adjacent file(s): ${featTarget.adjFiles.join(', ')}`] : [])],
                    arrows: [],
                    squares: targetSquares
                };
            }
            if (hasOutpost) {
                if (isPureKpMy) {
                    return {
                        text: `Only kings and pawns remain, so minor-piece outposts do not apply. Focus instead on enemy pawns you can tie down with your king on ${myKing?.sq || 'the center'} and key entry squares like ${featOutpost.sq}.`,
                        checkedPredicates: [`Pure K+P endgame: framed ${featOutpost.sq} as king-entry square`],
                        arrows: [],
                        squares: [featOutpost.sq, myKing?.sq].filter(Boolean)
                    };
                }
                return {
                    text: `Every enemy piece is defended right now, so ${featOutpost.sq} stands out as the main positional target. ${oppSide} has no pawn left able to kick a piece off ${featOutpost.sq}, making it a lasting anchor.`,
                    checkedPredicates: [`Permanent outpost hole verified on ${featOutpost.sq}`],
                    arrows: [],
                    squares: [featOutpost.sq]
                };
            }
            return {
                text: isPureKpMy
                    ? `All of ${oppSide}'s pawns stay guarded by their king or fellow pawns. Look for a pawn push or king maneuver that forces a pawn onto a fixed, attackable square.`
                    : `There is not much loose material to attack on this board: all of ${oppSide}'s pieces and pawns stay protected, and ${blockerSummary}. To create a real target, you first need a pawn break or piece pressure that forces a concession.`,
                checkedPredicates: [`0 loose targets, 0 isolated pawns, 0 permanent outposts for ${mySide}`],
                arrows: [],
                squares: blockers.flatMap(b => b.kickingPawns).slice(0, 3)
            };
        }

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (featTarget && featTarget.kind === 'isolated pawn') {
                if (featTarget.isEdgePawn || featTarget.isHomeRank) {
                    return {
                        text: `Nothing drops in one move on ${featTarget.sq}, and there is no hidden tactical trap around it. Leaving ${featTarget.sq} alone lets ${oppSide} keep their pieces free for active play; probing it along the ${featTarget.sq[0]}-file or diagonals forces a piece to stay tied down to defense.`,
                        checkedPredicates: [`Structural pressure comparison on edge/home isolated pawn ${featTarget.sq}`],
                        arrows: [],
                        squares: [featTarget.sq]
                    };
                }
                return {
                    text: `If you skip blockading ${featTarget.blockSq || `in front of ${featTarget.sq}`}, ${oppSide} can push the ${featTarget.sq} pawn forward to trade off the weakness or grab space. Freezing it on ${featTarget.sq} keeps it easy to attack as pieces come off the board.`,
                    checkedPredicates: [`Counterfactual: unchallenged advance of isolated pawn ${featTarget.sq}`],
                    arrows: [],
                    squares: [featTarget.sq, featTarget.blockSq].filter(Boolean)
                };
            }
            if (featTarget && featTarget.pieceName) {
                return {
                    text: `If you leave ${oppSide}'s ${featTarget.pieceName} on ${featTarget.sq} unchallenged, they get a free turn to add a defender or step it to a safer square. Putting pressure on loose targets first forces them into passive defense instead.`,
                    checkedPredicates: [`Counterfactual: unpressured ${oppSide} ${featTarget.pieceName}@${featTarget.sq}`],
                    arrows: [],
                    squares: [featTarget.sq]
                };
            }
            return {
                text: `There is no single target you are missing by ignoring a loose piece here. Rushing a speculative attack against a solid setup just creates weaknesses on your own side; forcing ${oppSide}'s pawns to move first is what opens real outpost holes.`,
                checkedPredicates: [`0 immediate unguarded targets; avoid premature attacks`],
                arrows: [],
                squares: blockers.map(b => b.sq).slice(0, 3)
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            if (featTarget && featTarget.kind === 'isolated pawn') {
                const file = featTarget.sq[0];
                const adjNote = featTarget.adjFiles?.length ? `${fmtList(featTarget.adjFiles.map(f => `${f}-file`))}` : 'neighboring files';
                const blockNote = blockers.length
                    ? ` Meanwhile, ${blockerSummary}, so minor pieces do not have a permanent pawn-free perch in the middle yet.`
                    : '';
                return {
                    text: `Look strictly at the pawn geometry on the ${file}-file: ${oppSide} has zero pawns on the ${adjNote}, leaving ${featTarget.sq} cut off from pawn protection.${featTarget.blockSq ? ` Square ${featTarget.blockSq} sits directly in front of it along the ${file}-file.` : ''}${blockNote}`,
                    checkedPredicates: [`Isolated pawn file geometry on ${file}-file`],
                    arrows: [],
                    squares: [featTarget.sq, ...(featTarget.blockSq ? [featTarget.blockSq] : []), ...blockers.flatMap(b => b.kickingPawns)].slice(0, 4)
                };
            }
            if (blockers.length > 0) {
                return {
                    text: `An outpost square only stays permanent when enemy pawns on both adjacent files are gone or pushed past it. Right now ${blockerSummary}, so jumping a knight forward lets them kick it back with tempo.`,
                    checkedPredicates: [`Outpost blocker geometry: ${blockers.map(b => b.sq).join(', ')}`],
                    arrows: [],
                    squares: [...blockers.map(b => b.sq), ...blockers.flatMap(b => b.kickingPawns)].slice(0, 4)
                };
            }
            return {
                text: `Targets usually appear along open files, half-open files, or undefended squares left behind by pawn pushes. Here ${oppSide}'s structure stays relatively compact around ${geom?.oppKingSq || 'their king'}.`,
                checkedPredicates: [`Structural geometry audit completed`],
                arrows: [],
                squares: targetSquares
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const myIslands = countPawnIslands(board, me);
            const oppIslands = countPawnIslands(board, opp);
            const myPawnsCnt = listPieces(board).filter(p => p.color === me && p.type === 'p').length;
            const oppPawnsCnt = listPieces(board).filter(p => p.color === opp && p.type === 'p').length;
            const targetMath = featTarget && featTarget.kind === 'isolated pawn'
                ? ` On ${featTarget.sq}, attackers vs defenders currently count ${featTarget.attackersCount} vs ${featTarget.defendersCount}.`
                : '';
            return {
                text: `Counting pawn islands shows structural health directly (fewer islands are easier to defend): you have ${myPawnsCnt} pawns in ${myIslands} ${myIslands === 1 ? 'island' : 'islands'}, while ${oppSide} has ${oppPawnsCnt} pawns in ${oppIslands} ${oppIslands === 1 ? 'island' : 'islands'}.${targetMath} Each extra island forces pieces to cover gaps that pawns can no longer guard.`,
                checkedPredicates: [`Pawn islands: ${mySide} ${myIslands} (${myPawnsCnt}p) vs ${oppSide} ${oppIslands} (${oppPawnsCnt}p)`],
                arrows: [],
                squares: featTarget?.sq ? [featTarget.sq] : []
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(`That covers everything worth unpacking about the targets and outposts on this board right now, so there is not much more to add on that point.`);
        }
    }

    // =========================================================================
    // 2. PAWN_BREAKS (All modes: LEVER, ALIGN_BEST, PREPARE, NONE, NO_PAWNS)
    // =========================================================================
    if (rootTopic === 'PAWN_BREAKS') {
        const pbInfo = samePos ? (parentTurnRecord?.pawnBreakInfo || null) : null;
        const pbEval = evaluatePawnBreaks(analysisFen, me);
        const mode = pbInfo?.mode || (pbInfo?.topBreak ? 'LEVER' : (pbEval.soundLevers?.length ? 'LEVER' : (pbEval.preparableLevers?.length ? 'PREPARE' : 'NONE')));
        const topB = pbInfo?.topBreak || pbEval.soundLevers?.[0] || null;
        const prep = pbInfo?.preparable || pbEval.preparableLevers?.[0] || null;
        const aligned = pbInfo?.alignedBest || null;

        if (activeTier === 'DIRECT_CAUSAL') {
            if (mode === 'LEVER' && topB) {
                return {
                    text: `The ${topB.san} pawn break works because it challenges ${oppSide}'s pawn${topB.challengedEnemyPawns.length > 1 ? 's' : ''} on ${fmtList(topB.challengedEnemyPawns)}. If they capture, lines open behind your pawn; if they ignore it, you gain space or create a fixed target.`,
                    checkedPredicates: [`Pawn lever ${topB.san} challenges ${topB.challengedEnemyPawns.join(', ')}`],
                    arrows: [[topB.from, topB.to]],
                    squares: topB.challengedEnemyPawns
                };
            }
            if (mode === 'ALIGN_BEST' && aligned?.ok) {
                const nat = describeMoveCausalityNatural(aligned, { perspectiveSide: me, suppressHang: true });
                return {
                    text: `There is no direct pawn-on-pawn clash needed right now, so ${aligned.san} simply pushes forward to improve your structure: it ${nat.verbPhrase}.`,
                    checkedPredicates: [`Top pawn push ${aligned.san} verified`],
                    arrows: [[aligned.from, aligned.to]],
                    squares: [aligned.to]
                };
            }
            if (mode === 'PREPARE' && prep) {
                const blockerDesc = prep.blockerPiece
                    ? `${prep.blockerOwnedByMe ? 'your' : `${oppSide}'s`} ${prep.blockerPieceName} currently stands on ${prep.breakSq}`
                    : `it needs extra backing before challenging ${fmtList(prep.challengedEnemyPawns)}`;
                return {
                    text: `The ${prep.pawnSq}-${prep.breakSq} pawn break is worth preparing rather than rushing because ${blockerDesc}. Pushing too early drops material or hands ${oppSide} the square in front.`,
                    checkedPredicates: [`Preparable break ${prep.pawnSq}->${prep.breakSq}`],
                    arrows: [],
                    squares: [prep.pawnSq, prep.breakSq]
                };
            }
            if (mode === 'NO_PAWNS') {
                return {
                    text: `With zero pawns left on your side, there are literally no pawn levers to play. Your pieces and king carry the entire fight from here.`,
                    checkedPredicates: [`0 ${mySide} pawns remaining`],
                    arrows: [],
                    squares: myKing?.sq ? [myKing.sq] : []
                };
            }
            return {
                text: `There is not much to force with pawns right now because no legal pawn push challenges ${oppSide}'s pawns safely without dropping material or loosening a key square. Keep your pawns intact and improve pieces first.`,
                checkedPredicates: [`0 sound pawn levers available`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (mode === 'LEVER' && topB) {
                return {
                    text: `If you hold off on ${topB.san} indefinitely, ${oppSide} keeps their pawn chain intact and gains time to reorganize defenders around ${fmtList(topB.challengedEnemyPawns)}.`,
                    checkedPredicates: [`Counterfactual: delaying ${topB.san}`],
                    arrows: [[topB.from, topB.to]],
                    squares: topB.challengedEnemyPawns
                };
            }
            if (mode === 'PREPARE' && prep) {
                return {
                    text: `If you force a pawn break before preparing ${prep.breakSq}, ${oppSide} wins the tension battle around ${fmtList(prep.challengedEnemyPawns)} or closes the file on their own terms.`,
                    checkedPredicates: [`Counterfactual: premature ${prep.breakSq} break`],
                    arrows: [],
                    squares: [prep.pawnSq, prep.breakSq]
                };
            }
            return {
                text: `Pushing a random pawn just to break the calm usually leaves behind permanent holes that pawns can never guard again. Holding the structure keeps your options flexible.`,
                checkedPredicates: [`Counterfactual: premature pawn push weakens squares`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            const pCount = listPieces(board).filter(p => p.color === me && p.type === 'p').length;
            const oppCount = listPieces(board).filter(p => p.color === opp && p.type === 'p').length;
            const lockedPairs = geom?.pawnStructure?.lockedCenterPairs || [];
            const lockNote = lockedPairs.length > 0
                ? ` Central pawns sit locked at ${lockedPairs.slice(0, 2).map(lp => `${lp.mySq}/${lp.oppSq}`).join(' and ')}.`
                : ' The central files stay flexible rather than completely locked.';
            return {
                text: `Your ${pCount} pawns face ${oppSide}'s ${oppCount} pawns.${lockNote} Pawn breaks only open files where a pawn can actually challenge or trade with an enemy pawn.`,
                checkedPredicates: [`Pawn count ${mySide} ${pCount} vs ${oppSide} ${oppCount}`],
                arrows: topB ? [[topB.from, topB.to]] : [],
                squares: lockedPairs.flatMap(lp => [lp.mySq, lp.oppSq]).slice(0, 4)
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const myIslands = countPawnIslands(board, me);
            const oppIslands = countPawnIslands(board, opp);
            const leverMath = topB
                ? ` The ${topB.san} break ${topB.seePawns > 0 ? 'wins material in the immediate exchanges' : (topB.seePawns === 0 ? 'holds even in immediate capture counts' : 'needs extra piece backup before pushing')}.`
                : ' No safe pawn break is ready on this turn.';
            return {
                text: `Because pawns can never move backward, every push changes your pawn structure for good. You hold ${myIslands} pawn ${myIslands === 1 ? 'island' : 'islands'} against ${oppSide}'s ${oppIslands}.${leverMath}`,
                checkedPredicates: [`Pawn islands ${mySide} ${myIslands} vs ${oppSide} ${oppIslands}`],
                arrows: [],
                squares: topB ? [topB.to] : []
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(`That sums up the pawn-break picture here, with no hidden pawn trick left on the board.`);
        }
    }

    // =========================================================================
    // 3. ENDGAME_GUIDE (Both NOT_YET middlegame and ACTIVE endgame)
    // =========================================================================
    if (rootTopic === 'ENDGAME_GUIDE') {
        const eg = (samePos && parentTurnRecord?.endgameInfo) || evaluateEndgameGuide(analysisFen, me);
        const isNotYet = eg.mode === 'NOT_YET' || !eg.isEndgame;

        if (activeTier === 'DIRECT_CAUSAL') {
            if (isNotYet) {
                const phase = eg.phaseName || 'middlegame';
                return {
                    text: `Endgame rules like marching your king forward do not apply yet because ${eg.nonPawnMaterial} points of non-pawn pieces remain on the board in this ${phase}. Sending your king out early walks into checks and mating nets, so keep it sheltered while planning which pawn structure survives.`,
                    checkedPredicates: [`Non-pawn material: ${eg.nonPawnMaterial} points (${phase})`],
                    arrows: [],
                    squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean)
                };
            }
            if (eg.squareRule) {
                const sr = eg.squareRule;
                return {
                    text: `The Rule of the Square compares straight steps: your pawn on ${sr.pawnSq} needs ${sr.stepsToQueen} ${sr.stepsToQueen === 1 ? 'move' : 'moves'} to reach ${sr.promSq}, while ${oppSide}'s king needs ${sr.enemyKingDist} ${sr.enemyKingDist === 1 ? 'move' : 'moves'}. That count proves whether the pawn races alone or needs king backup.`,
                    checkedPredicates: [`Square rule: pawn ${sr.stepsToQueen} vs king ${sr.enemyKingDist}`],
                    arrows: [],
                    squares: [sr.pawnSq, sr.promSq, eg.oppKingSq].filter(Boolean)
                };
            }
            if (eg.opposition) {
                return {
                    text: `${eg.opposition.holderName} holds ${eg.opposition.kind} opposition right now, meaning the other king has to step aside first. In simplified endgames, forcing the rival king off key squares is what clears a path for your pawn.`,
                    checkedPredicates: [`Opposition held by ${eg.opposition.holderName}`],
                    arrows: [],
                    squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean)
                };
            }
            return {
                text: `With only ${eg.nonPawnMaterial} points of pieces left, mating attacks fade and king activity takes over. Moving your king from ${eg.myKingSq} toward the center puts up to 4 points of extra fighting power to work.`,
                checkedPredicates: [`Active endgame: ${eg.nonPawnMaterial} non-pawn points`],
                arrows: [],
                squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean)
            };
        }

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (isNotYet) {
                return {
                    text: `If you treat this ${eg.phaseName || 'middlegame'} like a finished endgame by neglecting king shelter or ignoring tactical threats, ${oppSide}'s heavy pieces punish the exposed king immediately. Keep piece coordination ahead of king marches until major pieces trade off.`,
                    checkedPredicates: [`Counterfactual: premature king activity with ${eg.nonPawnMaterial} non-pawn points`],
                    arrows: [],
                    squares: [eg.myKingSq].filter(Boolean)
                };
            }
            return {
                text: `If you push pawns passively while leaving your king on ${eg.myKingSq} out of the fight, ${oppSide}'s king steps in front to blockade and pick them off. Activate the king first unless a pawn is already unstoppable.`,
                checkedPredicates: [`Counterfactual: passive king in endgame`],
                arrows: [],
                squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean)
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            const passerText = eg.passedPawns?.length === 1
                ? ` A passed pawn sits on ${eg.passedPawns[0]}, making that file the main race lane.`
                : (eg.passedPawns?.length > 1
                    ? ` Passed pawns sit on ${fmtList(eg.passedPawns)}, making those files the main race lanes.`
                    : ' No passed pawns exist yet, so king positioning and pawn majorities decide where the first passer forms.');
            return {
                text: `Your king stands on ${eg.myKingSq} and ${oppSide}'s king stands on ${eg.oppKingSq} with ${eg.nonPawnMaterial} points of non-pawn material left.${passerText}`,
                checkedPredicates: [`Kings at ${eg.myKingSq} and ${eg.oppKingSq}`],
                arrows: [],
                squares: [eg.myKingSq, eg.oppKingSq, ...(eg.passedPawns || [])].slice(0, 4)
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const all = listPieces(board);
            const myP = all.filter(p => p.color === me && p.type === 'p').length;
            const oppP = all.filter(p => p.color === opp && p.type === 'p').length;
            const myNP = all.filter(p => p.color === me && p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            const oppNP = all.filter(p => p.color === opp && p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            return {
                text: `Endgames usually start once queens come off or fewer than 16 points of pieces remain on the board. Right now ${mySide} has ${myNP} points of pieces plus ${myP} ${myP === 1 ? 'pawn' : 'pawns'} vs ${oppSide}'s ${oppNP} points of pieces plus ${oppP} ${oppP === 1 ? 'pawn' : 'pawns'}.`,
                checkedPredicates: [`Non-pawn total: ${eg.nonPawnMaterial}; pawns ${myP} vs ${oppP}`],
                arrows: [],
                squares: [eg.myKingSq, eg.oppKingSq].filter(Boolean)
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(isNotYet
                ? `That is all there is to say about the endgame angle right now since you are still in the ${eg.phaseName || 'middlegame'}.`
                : `That covers the core endgame rules for this board.`);
        }
    }

    // =========================================================================
    // 4. KING_SAFETY (Stay strictly on king shelter & exposure)
    // =========================================================================
    if (rootTopic === 'KING_SAFETY') {
        const ks = (samePos && parentTurnRecord?.kingSafetyInfo) || evaluateKingSafetyAudit(analysisFen, me);
        const mk = ks.myKing;
        const ok = ks.oppKing;
        const liveMateThreat = (samePos && parentTurnRecord?.kingSafetyInfo?.liveMateThreat) || null;
        const totalQueensBoard = listPieces(board).filter(p => p.type === 'q').length;
        const totalNonPawnsBoard = listPieces(board).filter(p => p.type !== 'k' && p.type !== 'p').length;
        const isQueenlessEndgameKs = totalQueensBoard === 0 && (totalNonPawnsBoard === 0 || listPieces(board).filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0) <= 16);
        const sym = Boolean(!liveMateThreat && ((samePos && parentTurnRecord?.kingSafetyInfo?.symmetric) || (mk?.status === 'SAFE' && ok?.status === 'SAFE' && (mk?.dangerScore || 0) <= 15 && (ok?.dangerScore || 0) <= 15)));

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (liveMateThreat) {
                return {
                    text: `Ignoring ${oppSide}'s ${liveMateThreat.san} checkmate threat around ${mk.kingSq} loses the game on the spot. Even with intact shelter pawns, a back-rank or direct mating net overrides every other plan.`,
                    checkedPredicates: [`Counterfactual: ignoring live mate threat ${liveMateThreat.san}`],
                    arrows: [[liveMateThreat.from, liveMateThreat.to]],
                    squares: [mk.kingSq, liveMateThreat.to].filter(Boolean)
                };
            }
            if (geom?.inCheckNow) {
                return {
                    text: `Because your king on ${mk.kingSq} is already in check, clearing the check takes priority over long-term shelter plans.`,
                    checkedPredicates: [`King in check on ${mk.kingSq}: cannot ignore`],
                    arrows: [],
                    squares: [mk.kingSq].filter(Boolean)
                };
            }
            if (isQueenlessEndgameKs) {
                return {
                    text: `With queens off the board in this endgame, mating attacks are no longer the main worry. Leaving your king passive near the back rank lets ${oppSide}'s king seize central key squares and opposition first.`,
                    checkedPredicates: [`Queenless endgame king-activity counterfactual`],
                    arrows: [],
                    squares: [mk.kingSq, ok.kingSq].filter(Boolean)
                };
            }
            if (sym) {
                return {
                    text: `Neither king is in real danger right now, so there is no urgent defensive move you are missing. What would break this calm is pushing shelter pawns in front of ${mk.kingSq} carelessly or letting ${oppSide} open a file straight toward your king.`,
                    checkedPredicates: [`Both kings SAFE (danger ${mk.dangerScore} vs ${ok.dangerScore})`],
                    arrows: [],
                    squares: [mk.kingSq, ok.kingSq].filter(Boolean)
                };
            }
            const worseSide = (mk.dangerScore >= ok.dangerScore) ? 'my' : 'opp';
            const targetK = worseSide === 'my' ? mk : ok;
            return {
                text: worseSide === 'my'
                    ? `Ignoring king safety around ${targetK.kingSq} lets ${oppSide} bring more attackers into your king zone before you get shelter in place. Secure the king first so tactics do not flip the game.`
                    : `${oppSide}'s king on ${targetK.kingSq} is the more exposed king right now. Letting them castle or close the open lines throws away your best attacking target.`,
                checkedPredicates: [`King danger comparison: ${mk.dangerScore} vs ${ok.dangerScore}`],
                arrows: [],
                squares: [targetK.kingSq].filter(Boolean)
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            const myOpen = mk.openFilesNearKing?.length ? `open ${fmtList(mk.openFilesNearKing.map(f => `${f}-file`))}` : 'zero open files next to it';
            const oppOpen = ok.openFilesNearKing?.length ? `open ${fmtList(ok.openFilesNearKing.map(f => `${f}-file`))}` : 'zero open files next to it';
            const jailNote = geom?.myBackRankJail?.isBackRankTrapped
                ? ` Note your king on ${mk.kingSq} is also boxed on its back rank by ${fmtList(geom.myBackRankJail.blockingShelterSquares)}.`
                : '';
            return {
                text: `Around ${mk.kingSq}: ${myOpen} and ${mk.zoneAttackers.length} enemy piece${mk.zoneAttackers.length === 1 ? '' : 's'} aiming at the zone. Around ${oppSide}'s king on ${ok.kingSq}: ${oppOpen} and ${ok.zoneAttackers.length} attacker${ok.zoneAttackers.length === 1 ? '' : 's'}.${jailNote}`,
                checkedPredicates: [`King zone geometry verified for ${mk.kingSq} and ${ok.kingSq}`],
                arrows: [],
                squares: [mk.kingSq, ok.kingSq].filter(Boolean)
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const myStatusStr = liveMateThreat
                ? `faces a live checkmate threat (${liveMateThreat.san})`
                : `reads ${mk.status.toLowerCase()}`;
            return {
                text: `King safety comes down to pawn-shelter gaps, nearby open files, castling state, and enemy pieces aiming at the squares around the king. Right now your king on ${mk.kingSq} ${myStatusStr} and ${oppSide}'s king on ${ok.kingSq} reads ${ok.status.toLowerCase()}.`,
                checkedPredicates: [`Danger scores: ${mySide} ${mk.dangerScore} vs ${oppSide} ${ok.dangerScore}`],
                arrows: [],
                squares: [mk.kingSq, ok.kingSq].filter(Boolean)
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(sym
                ? `Both kings are safe right now, so there is not much extra king-safety drama to unpack.`
                : `That completes the full king-safety picture on this board.`);
        }
    }

    // =========================================================================
    // 5. TRADES (Stay strictly on trade policy & featured trade)
    // =========================================================================
    if (rootTopic === 'TRADES') {
        const tr = (samePos && parentTurnRecord?.tradeInfo) || evaluatePieceTrades(analysisFen, me, bestLine?.cp ?? null);
        const feat = tr.featuredTrade || tr.equalTrades?.[0] || tr.winningCaptures?.[0] || null;
        const mode = tr.mode || '';

        if (activeTier === 'DIRECT_CAUSAL' && (mode === 'KP_ENDGAME' || mode === 'ONE_SIDE_PAWNS_ONLY')) {
            return {
                text: mode === 'KP_ENDGAME'
                    ? `No piece trades exist because every minor and major piece is already off the board. Only kings and pawns remain (${tr.myMaterial} vs ${tr.oppMaterial} pawns), so opposition and pawn races decide everything.`
                    : `Regular piece-for-piece trades do not apply when one side only has a king and pawns left (${tr.myMaterial} vs ${tr.oppMaterial} points). Focus on pawn advancement or winning the lone side's pawns safely.`,
                checkedPredicates: [`Trade mode: ${mode}`],
                arrows: [],
                squares: [myKing?.sq].filter(Boolean)
            };
        }

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (mode === 'KP_ENDGAME' || mode === 'ONE_SIDE_PAWNS_ONLY') {
                return {
                    text: `There are no minor or major piece trades left to choose between on this board (${tr.myMaterial} vs ${tr.oppMaterial} points). Pushing pawns rashly without king backup is the main mistake to avoid here.`,
                    checkedPredicates: [`No piece trades remain (${mode})`],
                    arrows: [],
                    squares: [myKing?.sq].filter(Boolean)
                };
            }
            if (feat) {
                const fc = analyzeMoveCausality(analysisFen, feat.uci, { playerColor: me });
                const simAfter = fc?.ok ? safeChess(fc.fenAfter) : null;
                const oppRecap = simAfter ? simAfter.moves({ verbose: true }).find(m => m.to === feat.to && m.captured) : null;
                const recapDesc = oppRecap ? `letting ${oppSide} recapture with ${oppRecap.san}` : `changing piece placement on ${feat.to}`;
                return {
                    text: `Compare trading via ${feat.san} (${feat.myPiece} for ${oppSide}'s ${feat.theirPiece}) against keeping the tension: swapping simplifies the board while ${recapDesc}, whereas keeping both pieces leaves more maneuvering chances and lets ${oppSide} make the first concession.`,
                    checkedPredicates: [`Trade comparison: ${feat.san} vs keeping tension`],
                    arrows: [[feat.from, feat.to]],
                    squares: [feat.to]
                };
            }
            const sitKeepRule = Boolean(
                tr.sitTradeText && (
                    /KEEP_QUEENS|KEEP_MINORS|AVOID/i.test(tr.sitTradeRule || '')
                    || /do not rush to trade|keep pieces on the board|keep queens|keep minor/i.test(tr.sitTradeText)
                )
            );
            const oppositeAdvice = sitKeepRule
                ? 'trading off attacking pieces too early releases the direct pressure that keeps the opponent tied down'
                : (tr.policy === 'TRADE_PIECES_KEEP_PAWNS'
                    ? 'keeping too many active enemy pieces gives them counterplay tricks despite your lead'
                    : (tr.policy === 'AVOID_PIECE_TRADES_TRADE_PAWNS'
                        ? 'trading pieces blindly brings a lost endgame closer without giving them hard moves to find'
                        : 'rushing unnecessary trades often helps the side with fewer active squares'));
            return {
                text: `Going against the trade policy hurts practically here because ${oppositeAdvice}. Here material reads ${tr.myMaterial} vs ${tr.oppMaterial} points.`,
                checkedPredicates: [`Counterfactual trade policy check: ${tr.policy}`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            if (mode === 'KP_ENDGAME' || mode === 'ONE_SIDE_PAWNS_ONLY') {
                const all = listPieces(board);
                const myP = all.filter(p => p.color === me && p.type === 'p').length;
                const oppP = all.filter(p => p.color === opp && p.type === 'p').length;
                return {
                    text: `Zero minor or major pieces remain on either side; only kings and pawns (${myP} vs ${oppP}) are left on the board, so king position and pawn squares decide the game.`,
                    checkedPredicates: [`KP endgame inventory: ${myP} vs ${oppP} pawns`],
                    arrows: [],
                    squares: [myKing?.sq].filter(Boolean)
                };
            }
            const all = listPieces(board);
            const myB = all.filter(p => p.color === me && p.type === 'b').length;
            const oppB = all.filter(p => p.color === opp && p.type === 'b').length;
            const myN = all.filter(p => p.color === me && p.type === 'n').length;
            const oppN = all.filter(p => p.color === opp && p.type === 'n').length;
            const myR = all.filter(p => p.color === me && p.type === 'r').length;
            const oppR = all.filter(p => p.color === opp && p.type === 'r').length;
            const myQ = all.filter(p => p.color === me && p.type === 'q').length;
            const oppQ = all.filter(p => p.color === opp && p.type === 'q').length;
            return {
                text: `Piece matchup on the board: you hold ${myQ}Q, ${myR}R, ${myB}B, ${myN}N against ${oppSide}'s ${oppQ}Q, ${oppR}R, ${oppB}B, ${oppN}N. Swapping into a board with pawns on both wings usually favors bishops, while closed locked chains favor knights.`,
                checkedPredicates: [`Piece inventory: ${mySide} ${myQ}Q/${myR}R/${myB}B/${myN}N vs ${oppSide} ${oppQ}Q/${oppR}R/${oppB}B/${oppN}N`],
                arrows: feat ? [[feat.from, feat.to]] : [],
                squares: feat ? [feat.to] : []
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const tradeRuleTail = (mode === 'KP_ENDGAME' || mode === 'ONE_SIDE_PAWNS_ONLY')
                ? `With no minor or major piece trades left, only king position and pawn promotion math remain.`
                : `An equal trade keeps the point gap identical while shrinking the percentage of remaining army left to fight back.`;
            return {
                text: `Using standard point values (pawn 1, knight 3, bishop 3, rook 5, queen 9), total material stands at ${mySide} ${tr.myMaterial} vs ${oppSide} ${tr.oppMaterial} (difference ${tr.materialDiff >= 0 ? '+' : ''}${tr.materialDiff}). ${tradeRuleTail}`,
                checkedPredicates: [`Material math: ${mySide} ${tr.myMaterial} vs ${oppSide} ${tr.oppMaterial}`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(`That covers the trade math and policy on this position.`);
        }
    }

    // =========================================================================
    // 6. WHO_IS_BETTER (Stay strictly on evaluation drivers & balance)
    // =========================================================================
    if (rootTopic === 'WHO_IS_BETTER') {
        const imb = (samePos && parentTurnRecord?.imbalanceInfo) || evaluatePositionImbalances(analysisFen, me);
        const wbIsKp = Boolean(imb.isPureKingPawn || listPieces(board).every(p => p.type === 'k' || p.type === 'p'));
        const wbMyCp = Number.isFinite(imb.myCp) ? imb.myCp : null;
        const wbBand = imb.wbBand2d || null;
        const wbDiverges = Boolean(
            imb.evalMatDiverges
            || (wbMyCp !== null && ((wbMyCp >= 60 && imb.materialDiff < 0) || (wbMyCp <= -60 && imb.materialDiff > 0)))
        );

        if (activeTier === 'DIRECT_CAUSAL') {
            const hasMobilityLabel = (imb.imbalances || []).some(x => /mobility|legal moves/i.test(x.label || ''));
            const kingExp = (imb.imbalances || []).find(x => /king.*exposed/i.test(x.label || ''));
            const passedLabel = (imb.imbalances || []).find(x => /passed pawn/i.test(x.label || ''));
            const bishopPairLabel = (imb.imbalances || []).find(x => /bishop pair/i.test(x.label || ''));
            const mobClause = !geom?.inCheckNow ? `${imb.myMobility} vs ${imb.oppMobility} legal moves` : '';
            const centerClause = (imb.myCenterControl > 0 || imb.oppCenterControl > 0)
                ? `${imb.myCenterControl}/4 vs ${imb.oppCenterControl}/4 central squares`
                : '';
            const detailBits = [mobClause, centerClause].filter(Boolean);
            const detailTail = detailBits.length ? ` (${detailBits.join(' and ')})` : '';
            const pickIdx = (seedBase.length + (imb.myMaterial || 0) + (imb.myMobility || 0)) % 5;
            let text;
            if (wbDiverges) {
                const favSide = (wbMyCp !== null && wbMyCp < 0) ? oppSide : mySide;
                text = wbIsKp
                    ? `Even though raw pawns read ${imb.myMaterial} vs ${imb.oppMaterial}, ${favSide} comes out ahead because king centralization (${myKing?.sq || 'your king'} vs ${geom?.oppKingSq || 'theirs'}) and pawn-race geometry outweigh the raw pawn count.`
                    : `Even though raw material reads ${imb.myMaterial} vs ${imb.oppMaterial} points, ${favSide} stands better because concrete piece activity${detailTail} and tactical threats outweigh the raw point count.`;
            } else if (kingExp) {
                text = `King safety drives this score: ${kingExp.label}. With material at ${imb.myMaterial} vs ${imb.oppMaterial}${detailTail}, open lines toward that king outweigh quiet pawn counts.`;
            } else if (passedLabel && imb.materialDiff !== 0) {
                text = `Two big factors stack together here: ${imb.myMaterial > imb.oppMaterial ? `you lead ${imb.myMaterial} vs ${imb.oppMaterial}` : `${oppSide} leads ${imb.oppMaterial} vs ${imb.myMaterial}`} and ${passedLabel.label}. Piece activity reads ${mobClause || 'similar'}${centerClause ? `, with ${centerClause}` : ''}.`;
            } else if (passedLabel) {
                text = `Even at equal material (${imb.myMaterial} vs ${imb.oppMaterial}), ${passedLabel.label} tilts the practical fight. Surrounding activity stands at ${detailBits.join(' and ') || 'comparable reach'}.`;
            } else if (imb.materialDiff !== 0) {
                const whoAhead = imb.materialDiff > 0 ? `your ${imb.materialDiff}-point lead` : `${oppSide}'s ${Math.abs(imb.materialDiff)}-point lead`;
                text = `The score leans on ${whoAhead} (${imb.myMaterial} vs ${imb.oppMaterial} points)${detailTail}. Combine that material gap with piece reach and you see why the position feels the way it does.`;
            } else if (hasMobilityLabel && imb.myMobility !== imb.oppMobility) {
                const mobMatchesEval = wbMyCp === null || Math.abs(wbMyCp) < 60
                    || (wbMyCp >= 60 && imb.myMobility > imb.oppMobility)
                    || (wbMyCp <= -60 && imb.myMobility < imb.oppMobility);
                if (mobMatchesEval) {
                    text = `Points are equal (${imb.myMaterial} vs ${imb.oppMaterial}), yet piece reach tells the real story: ${mobClause}${centerClause ? `, plus ${centerClause}` : ''}. More active squares simply create easier moves and sharper threats.`;
                } else {
                    const favSide = (wbMyCp !== null && wbMyCp < 0) ? oppSide : mySide;
                    text = `Points are equal (${imb.myMaterial} vs ${imb.oppMaterial}) and raw legal moves lean ${imb.myMobility > imb.oppMobility ? 'your way' : `toward ${oppSide}`} (${mobClause}), yet concrete threats, king safety, and piece placement leave ${favSide} better here.`;
                }
            } else if (bishopPairLabel) {
                text = `Material matches (${imb.myMaterial} vs ${imb.oppMaterial}), so ${bishopPairLabel.label} breaks the tie${detailTail}.`;
            } else if (wbBand && wbBand !== 'EQUAL') {
                const favSide = (wbMyCp !== null && wbMyCp < 0) ? oppSide : mySide;
                text = `Material sits equal (${imb.myMaterial} vs ${imb.oppMaterial} points)${detailTail}, so piece placement, tempo, and concrete tactical lines are what give ${favSide} the edge here.`;
            } else {
                const evenVariants = [
                    `Neither side holds a material edge (${imb.myMaterial} vs ${imb.oppMaterial}), and piece activity stays balanced at ${detailBits.join(' and ') || 'even reach'}.`,
                    `Material sits level at ${imb.myMaterial} vs ${imb.oppMaterial} points${detailTail}, which keeps practical chances close for both colors.`,
                    `Look past raw points (${imb.myMaterial} vs ${imb.oppMaterial}): ${detailBits.join(', ') || 'piece scope'} leaves little separating the two armies right now.`,
                    `Equal pieces (${imb.myMaterial} vs ${imb.oppMaterial}) and close activity${detailTail} explain why small positional upgrades decide this game.`,
                    `On paper both camps match closely (${imb.myMaterial} vs ${imb.oppMaterial}${detailTail}), so the sharper plan wins from here.`
                ];
                text = evenVariants[pickIdx];
            }
            return {
                text,
                checkedPredicates: [`Eval drivers: mat ${imb.myMaterial}-${imb.oppMaterial}, mob ${imb.myMobility}-${imb.oppMobility}, center ${imb.myCenterControl}-${imb.oppCenterControl}`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            const oppHasNonKing = listPieces(board).some(p => p.color === opp && p.type !== 'k');
            if (!oppHasNonKing) {
                return {
                    text: `What shifts this score fastest? With only ${oppSide}'s lone king left, the only way to throw away the win is letting their king blockade your pawn or stepping into stalemate. Escort the pawn carefully with your king.`,
                    checkedPredicates: [`Lone enemy king conversion check`],
                    arrows: [],
                    squares: [myKing?.sq].filter(Boolean)
                };
            }
            if (wbIsKp) {
                const kpLead = (wbMyCp !== null && wbMyCp >= 60)
                    ? `If you let ${oppSide}'s king step in front of your pawns or lose opposition, your advantage evaporates quickly.`
                    : (wbMyCp !== null && wbMyCp <= -60
                        ? `If you surrender opposition or push a pawn too early without king support, ${oppSide}'s king stops your pawns cold.`
                        : `In this king-and-pawn fight, one careless pawn push or lost opposition flips the outcome immediately.`);
                return {
                    text: `What shifts this score fastest? ${kpLead} Key squares, opposition, and pawn-race timing decide whether the edge holds or slips.`,
                    checkedPredicates: [`K+P endgame balance shift factors verified`],
                    arrows: [],
                    squares: [myKing?.sq, geom?.oppKingSq].filter(Boolean)
                };
            }
            const edgeNote = wbDiverges
                ? (wbMyCp !== null && wbMyCp >= 60
                    ? `Even with raw material at ${imb.myMaterial} vs ${imb.oppMaterial}, drifting passively gives ${oppSide} time to defuse your positional and tactical edge.`
                    : `Even with raw material at ${imb.myMaterial} vs ${imb.oppMaterial}, ignoring ${oppSide}'s initiative lets their threats grow into a real material gain.`)
                : (imb.materialDiff > 0
                    ? `If you let ${oppSide} keep active counterplay instead of consolidating, their threats can offset your extra ${imb.materialDiff} ${imb.materialDiff === 1 ? 'point' : 'points'}.`
                    : (imb.materialDiff < 0
                        ? `If you trade down politely while trailing ${Math.abs(imb.materialDiff)} ${Math.abs(imb.materialDiff) === 1 ? 'point' : 'points'}, the gap gets harder to overcome.`
                        : `With material even (${imb.myMaterial} vs ${imb.oppMaterial}), drifting passively hands ${oppSide} time to win space (${imb.mySpace} vs ${imb.oppSpace} advanced pawns) or grab an open file.`));
            return {
                text: `What shifts this score fastest? ${edgeNote} Accurate piece activity and watching for forcing tactics decide whether the edge grows or vanishes.`,
                checkedPredicates: [`Balance shift factors verified`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'BOARD_GEOMETRY') {
            return {
                text: `Breaking down territory: you control ${imb.myCenterControl} of the 4 central squares (d4, e4, d5, e5) with ${imb.mySpace} ${imb.mySpace === 1 ? 'pawn' : 'pawns'} pushed to the 4th rank or beyond, while ${oppSide} controls ${imb.oppCenterControl} central squares with ${imb.oppSpace} advanced ${imb.oppSpace === 1 ? 'pawn' : 'pawns'}.`,
                checkedPredicates: [`Center ${imb.myCenterControl}-${imb.oppCenterControl}, space ${imb.mySpace}-${imb.oppSpace}`],
                arrows: [],
                squares: ['d4', 'e4', 'd5', 'e5']
            };
        }

        if (activeTier === 'CORE_MECHANICS_MATH') {
            const kingEdgeNote = imb.kingDangerDiff >= 10
                ? ' and safer king shelter on your side'
                : (imb.kingDangerDiff <= -10 ? ` and safer king shelter for ${oppSide}` : ' and similar king safety');
            return {
                text: `Raw piece math puts you at ${imb.myMaterial} vs ${oppSide}'s ${imb.oppMaterial} points (pawn 1, knight 3, bishop 3, rook 5, queen 9), with ${imb.myMobility} vs ${imb.oppMobility} legal moves${kingEdgeNote}. Engines blend all of those factors into one evaluation.`,
                checkedPredicates: [`Score math: mat ${imb.myMaterial}-${imb.oppMaterial}, mob ${imb.myMobility}-${imb.oppMobility}`],
                arrows: [],
                squares: []
            };
        }

        if (activeTier === 'FIRST_PRINCIPLES_CCT') {
            return buildTopicWrapUp(`That accounts for the main drivers behind the evaluation here.`);
        }
    }

    // =========================================================================
    // 7. WORST_PIECE (Keep Tier 2 focused on the worst piece vs active peers)
    // =========================================================================
    if (rootTopic === 'WORST_PIECE' && samePos && parentTurnRecord?.worstPieceInfo && !parentTurnRecord.checkDeferred) {
        const wp = parentTurnRecord.worstPieceInfo;
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            const peer = (wp.activePeers || []).find(p => p.sq !== wp.sq);
            const peerNote = peer
                ? ` By comparison, your ${peer.pieceName} on ${peer.sq} already reaches ${peer.safeCount} safe ${peer.safeCount === 1 ? 'square' : 'squares'}.`
                : '';
            if (wp.bestReroute) {
                return {
                    text: `If you keep leaving your ${wp.pieceName} on ${wp.sq} stuck where it sits (${wp.safeCount} safe ${wp.safeCount === 1 ? 'square' : 'squares'}), you effectively fight short-handed. Activating it with ${wp.bestReroute.san} gives your side better teamwork right away.${peerNote}`,
                    checkedPredicates: [`Counterfactual: passive ${wp.pieceName}@${wp.sq} vs ${wp.bestReroute.san}`],
                    arrows: [[wp.bestReroute.from, wp.bestReroute.to]],
                    squares: [wp.sq, wp.bestReroute.to]
                };
            }
            return {
                text: `Right now your ${wp.pieceName} on ${wp.sq} has no safe immediate jump that improves it, so forcing it out early just wastes time or drops material. Prepare a pawn break or clear its blocker first.${peerNote}`,
                checkedPredicates: [`No safe immediate reroute for ${wp.pieceName}@${wp.sq}`],
                arrows: [],
                squares: [wp.sq]
            };
        }
    }

    // =========================================================================
    // 8. MAIN_PLAN (Keep Tier 1 & Tier 2 tied to the governing theme)
    // =========================================================================
    if (rootTopic === 'MAIN_PLAN' && samePos && parentTurnRecord?.mainPlanInfo) {
        const mp = parentTurnRecord.mainPlanInfo;
        const themeLbl = mp.themeLabel || getThemeHumanLabel(pickValidatedTheme(analysisFen), me);
        if (activeTier === 'DIRECT_CAUSAL') {
            const leadVp = mp.leadMove?.ok ? describeMoveCausalityNatural(mp.leadMove, { perspectiveSide: me }).verbPhrase : '';
            if (mp.leadMove?.parriesMate || (mp.leadMove?.captured && mp.leadMove.seePawns >= 2)) {
                return {
                    text: `Concrete tactics come before slow strategy here: ${mp.leadMove.san} ${leadVp}. Once that settles, play returns to ${themeLbl}.`,
                    checkedPredicates: [`Tactical priority ahead of ${themeLbl}`, mp.leadMove.san],
                    arrows: [[mp.leadMove.from, mp.leadMove.to]],
                    squares: [mp.leadMove.to]
                };
            }
            if (situationWhy?.deep1) {
                const tail = situationWhy.miscWarn
                    ? ` ${situationWhy.miscWarn}`
                    : (mp.leadMove?.ok && !situationWhy.deep1.includes(mp.leadMove.san) ? ` ${mp.leadMove.san} starts putting that into practice.` : '');
                return {
                    text: `${situationWhy.deep1}${tail}`,
                    checkedPredicates: [`Situation deep reasoning: ${situationWhy.title || themeLbl}`],
                    arrows: mp.leadMove?.ok ? [[mp.leadMove.from, mp.leadMove.to]] : [],
                    squares: mp.leadMove?.ok ? [mp.leadMove.to] : []
                };
            }
            if (mp.openingName) {
                const openVars = [
                    `In the ${mp.openingName}, the pawn structure sets the agenda for your whole middlegame.${mp.leadMove?.ok ? ` Playing ${mp.leadMove.san} starts that setup because it ${leadVp}.` : ''}`,
                    `Opening plans come from the central pawns: in the ${mp.openingName}, pieces work together around those exact files.${mp.leadMove?.ok ? ` ${mp.leadMove.san} helps right away by how it ${leadVp}.` : ''}`
                ];
                return {
                    text: openVars[seedBase.length % openVars.length],
                    checkedPredicates: [`Opening plan evidence: ${mp.openingName}`],
                    arrows: mp.leadMove?.ok ? [[mp.leadMove.from, mp.leadMove.to]] : [],
                    squares: mp.leadMove?.ok ? [mp.leadMove.to] : []
                };
            }
            const imbMp = evaluatePositionImbalances(analysisFen, me);
            const evBits = [];
            if (geom?.pawnStructure?.lockedCenterPairs?.length) {
                const pair = geom.pawnStructure.lockedCenterPairs[0];
                evBits.push(`central pawns are locked at ${pair.mySq}/${pair.oppSq}`);
            } else if (geom?.keyFileInfo?.state === 'open') {
                evBits.push(`the ${geom.keyFileInfo.file}-file is completely open`);
            } else if (geom?.keyFileInfo?.state === 'half-open for you') {
                evBits.push(`the ${geom.keyFileInfo.file}-file is half-open toward ${oppSide}`);
            }
            if (imbMp.materialDiff !== 0) {
                evBits.push(imbMp.materialDiff > 0 ? `you lead in material (${imbMp.myMaterial} vs ${imbMp.oppMaterial})` : `you trail in material (${imbMp.myMaterial} vs ${imbMp.oppMaterial})`);
            }
            if (geom?.rookConnectivity?.totalMyRooks >= 2 && !geom.rookConnectivity.connected && geom.rookConnectivity.blockersBetween?.length) {
                const b = geom.rookConnectivity.blockersBetween[0];
                evBits.push(`your ${b.pieceName} on ${b.sq} still keeps your rooks separated`);
            }
            if (!evBits.length && imbMp.imbalances?.length) {
                evBits.push(imbMp.imbalances[0].label);
            }
            const reasonStr = evBits.length ? `Because ${fmtList(evBits.slice(0, 2))}` : `Across this board`;
            const moveTail = mp.leadMove?.ok ? ` ${mp.leadMove.san} pushes that directly: it ${leadVp}.` : '';
            const mpVars = [
                `${reasonStr}, ${themeLbl} gives your pieces the clearest shared job.${moveTail}`,
                `${reasonStr}, leaning into ${themeLbl} puts pressure where ${oppSide} has to work hardest.${moveTail}`,
                `${reasonStr}, steering toward ${themeLbl} keeps your pieces working together instead of chasing loose tricks.${moveTail}`,
                `${reasonStr}, ${themeLbl} is the practical thread connecting your next few moves.${moveTail}`
            ];
            return {
                text: mpVars[(seedBase.length + evBits.length) % mpVars.length],
                checkedPredicates: [`Theme evidence: ${themeLbl}`, ...evBits.slice(0, 2)],
                arrows: mp.leadMove?.ok ? [[mp.leadMove.from, mp.leadMove.to]] : [],
                squares: mp.leadMove?.ok ? [mp.leadMove.to] : []
            };
        }
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (situationWhy?.deep2) {
                return {
                    text: situationWhy.deep2,
                    checkedPredicates: [`Situation deep counterfactual: ${situationWhy.title || themeLbl}`],
                    arrows: mp.leadMove?.ok ? [[mp.leadMove.from, mp.leadMove.to]] : [],
                    squares: []
                };
            }
            const concreteItem = mp.pbTop?.san
                ? `skipping breaks like ${mp.pbTop.san}`
                : (mp.wpAfterWorst?.pieceName
                    ? `leaving your ${mp.wpAfterWorst.pieceName} on ${mp.wpAfterWorst.sq} idle`
                    : (mp.leadMove?.san ? `sidestepping ${mp.leadMove.san}` : `drifting away from ${themeLbl}`));
            const cfVars = [
                `If you spend the next few turns ${concreteItem}, ${oppSide} gets free time to untangle and start their own plan first. Staying on ${themeLbl} keeps them reacting to you.`,
                `Without ${themeLbl}, ${concreteItem} turns your initiative into slow maneuvering that lets ${oppSide} reorganize comfortably.`
            ];
            return {
                text: cfVars[seedBase.length % cfVars.length],
                checkedPredicates: [`Counterfactual: drifting away from ${themeLbl}`],
                arrows: mp.leadMove?.ok ? [[mp.leadMove.from, mp.leadMove.to]] : [],
                squares: []
            };
        }
    }

    // =========================================================================
    // 9. MY_LAST_MOVE (Stay strictly on the player's last recorded move)
    // =========================================================================
    if (rootTopic === 'MY_LAST_MOVE' && samePos && parentTurnRecord?.lastMoveInfo?.causal?.ok) {
        const lm = parentTurnRecord.lastMoveInfo;
        const c = lm.causal;
        const nat = lm.nat || describeMoveCausalityNatural(c, { perspectiveSide: me });
        if (activeTier === 'DIRECT_CAUSAL') {
            const verdictWhy = lm.verdict === 'FORCED'
                ? `${c.san} was your only legal move against the situation, and it ${nat.verbPhrase}.`
                : (lm.verdict === 'MISTAKE'
                    ? `${c.san} cost real ground because it ${nat.verbPhrase}${lm.wpLoss ? ` (roughly ${Math.round(lm.wpLoss)}% win probability drop)` : ''}.`
                    : `${c.san} worked well because it ${nat.verbPhrase} without hanging material.`);
            return {
                text: verdictWhy,
                checkedPredicates: [...nat.predicates],
                arrows: [[c.from, c.to]],
                squares: [c.to]
            };
        }
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            if (lm.verdict === 'FORCED') {
                return {
                    text: `There is no alternative move to compare against ${c.san} because every other move on that turn was illegal.`,
                    checkedPredicates: [`Forced single legal move ${c.san}`],
                    arrows: [[c.from, c.to]],
                    squares: [c.to]
                };
            }
            if (lm.altBest?.ok && lm.altBest.uci !== c.uci) {
                const altNat = describeMoveCausalityNatural(lm.altBest, { perspectiveSide: me });
                return {
                    text: `Playing ${lm.altBest.san} instead of ${c.san} would have ${altNat.verbPhrase}, avoiding the concession that followed ${c.san}.`,
                    checkedPredicates: [`Compared last move ${c.san} vs ${lm.altBest.san}`],
                    arrows: [[c.from, c.to], [lm.altBest.from, lm.altBest.to]],
                    squares: [c.to, lm.altBest.to]
                };
            }
            return {
                text: `Your last move ${c.san} left no obvious blunder for ${oppSide} to cash in immediately, so you can build forward from here.`,
                checkedPredicates: [`No immediate blunder after ${c.san}`],
                arrows: [[c.from, c.to]],
                squares: [c.to]
            };
        }
    }

    // =========================================================================
    // 10. THEIR_LAST_MOVE (Stay strictly on opponent's last move + reply)
    // =========================================================================
    if (rootTopic === 'THEIR_LAST_MOVE' && samePos && parentTurnRecord?.oppLastMoveInfo?.causal?.ok) {
        const om = parentTurnRecord.oppLastMoveInfo;
        const c = om.causal;
        const nat = om.nat || describeMoveCausalityNatural(c, { perspectiveSide: me });
        const counter = om.counterMove?.ok ? om.counterMove : null;
        if (activeTier === 'DIRECT_CAUSAL') {
            const followup = analyzeReplyFollowup(c.fenBefore || analysisFen, c, {
                playerColor: me,
                refutPvUci: counter ? [c.uci, counter.uci] : [c.uci]
            });
            const counterVp = counter ? describeMoveCausalityNatural(counter, { perspectiveSide: me }).verbPhrase : '';
            const followupText = followup?.ok ? `${followup.whyReplyWorks} ${followup.whatHappensNext}` : `${oppSide}'s ${c.san} matters because it ${nat.verbPhrase}.`;
            const alreadyMentionsCounter = Boolean(counter && followupText.includes(counter.san));
            const cNote = counter
                ? (alreadyMentionsCounter
                    ? ''
                    : ` Answering with ${counter.san} ${counterVp}.`)
                : '';
            const mainText = `${followupText}${cNote}`;
            return {
                text: mainText,
                checkedPredicates: [...nat.predicates, ...(followup?.ok ? [`Reply kind: ${followup.kind}`] : [])],
                arrows: counter ? [[c.from, c.to], [counter.from, counter.to]] : [[c.from, c.to]],
                squares: [c.to]
            };
        }
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            const afterTh = evaluateImmediateThreats(analysisFen, me);
            const nextThreat = afterTh.threats?.[0];
            if (nextThreat) {
                return {
                    text: `If you ignore what ${oppSide}'s ${c.san} just set up, they follow through with ${nextThreat.san} next turn${nextThreat.targetPiece ? `, targeting your ${nextThreat.targetPiece} on ${nextThreat.targetSq}` : ''}. That is why addressing it immediately matters.`,
                    checkedPredicates: [`Threat after ${c.san}: ${nextThreat.san}`],
                    arrows: [[nextThreat.from, nextThreat.to]],
                    squares: [c.to, nextThreat.to]
                };
            }
            const oppHasPieces = listPieces(board).some(p => p.color === opp && p.type !== 'k' && p.type !== 'p');
            const followTail = oppHasPieces
                ? `Still, responding actively keeps you from letting their pieces take over open lines.`
                : `Still, keeping the initiative stops their king and pawns from getting active.`;
            return {
                text: `${oppSide}'s ${c.san} did not create an immediate knockout threat, so ignoring it does not lose material in one move. ${followTail}`,
                checkedPredicates: [`0 immediate knockout threats created by ${c.san}`],
                arrows: [[c.from, c.to]],
                squares: [c.to]
            };
        }
    }

    // =========================================================================
    // 11. SECOND_OPTION (Never claim 2nd option beats 1st!)
    // =========================================================================
    if (rootTopic === 'SECOND_OPTION' && samePos && parentTurnRecord?.secondOptionInfo?.second?.ok) {
        const so = parentTurnRecord.secondOptionInfo;
        const best = so.best;
        const sec = so.second;
        const nat1 = best?.ok ? describeMoveCausalityNatural(best, { perspectiveSide: me, suppressHang: true }) : null;
        const nat2 = describeMoveCausalityNatural(sec, { perspectiveSide: me, suppressHang: true });
        if (activeTier === 'DIRECT_CAUSAL') {
            const gapPhrase = Number.isFinite(so.cpGap)
                ? (so.cpGap <= 25
                    ? `only trails ${best.san} by a tiny margin (${(so.cpGap / 100).toFixed(1)} pawns)`
                    : (so.cpGap <= 85
                        ? `sits slightly behind ${best.san} by about ${(so.cpGap / 100).toFixed(1)} pawns`
                        : `falls roughly ${(so.cpGap / 100).toFixed(1)} pawns behind ${best.san}`))
                : `is a playable runner-up behind ${best.san}`;
            return {
                text: `${sec.san} ${gapPhrase}. While ${sec.san} ${nat2.verbPhrase}, ${best.san} keeps slightly firmer control because it ${nat1?.verbPhrase || 'improves coordination more directly'}.`,
                checkedPredicates: [`Runner-up ${sec.san} vs top choice ${best.san}`],
                arrows: [[sec.from, sec.to], [best.from, best.to]],
                squares: [sec.to, best.to]
            };
        }
        if (activeTier === 'COUNTERFACTUAL_PROOF') {
            const verdict = Number.isFinite(so.cpGap) && so.cpGap <= 25
                ? 'Both choices are nearly interchangeable, so pick the one whose resulting plan feels clearer.'
                : `That tradeoff keeps ${best.san} ranked first over ${sec.san}, though ${sec.san} remains a solid backup if you dislike the complications of ${best.san}.`;
            return {
                text: `Comparing both candidates side by side: ${best.san} leads because it ${nat1?.verbPhrase || 'handles the main job directly'}, whereas ${sec.san} ${nat2.verbPhrase}. ${verdict}`,
                checkedPredicates: [`Consistent ranking: ${best.san} >= ${sec.san}`],
                arrows: [[best.from, best.to], [sec.from, sec.to]],
                squares: [best.to, sec.to]
            };
        }
    }

    // =========================================================================
    // 12. SHOW_LINE (Explain the multi-ply chain without echoing ply 1)
    // =========================================================================
    if (rootTopic === 'SHOW_LINE' && samePos && parentTurnRecord?.showLineInfo?.steps?.length) {
        const steps = parentTurnRecord.showLineInfo.steps;
        const s0 = steps[0];
        const s1 = steps[1];
        const s2 = steps[2];
        if (activeTier === 'DIRECT_CAUSAL') {
            if (s1) {
                const s1Follow = analyzeReplyFollowup(s0.fenAfter, s1, {
                    playerColor: me,
                    candCausal: s0,
                    refutPvUci: steps.slice(1).map(x => x.uci)
                });
                const s1Why = s1Follow?.ok
                    ? `${s1Follow.whyReplyWorks}`
                    : `${oppSide}'s natural reply ${s1.san} (${describeMoveCausalityNatural(s1, { perspectiveSide: me, suppressHang: true }).verbPhrase}) leaves the position favorable for you.`;
                const endNote = s2
                    ? ` From there, ${s2.san} follows up because it ${describeMoveCausalityNatural(s2, { perspectiveSide: me, suppressHang: true }).verbPhrase}.`
                    : (s1Follow?.whatHappensNext ? ` ${s1Follow.whatHappensNext}` : ` That keeps your position safe and well coordinated after the exchange.`);
                const leadReply = (s0.san === s1.san && !s1Why.startsWith(oppSide))
                    ? `After your ${s0.san}, ${oppSide}'s ${s1Why}${endNote}`
                    : `After ${s0.san}, ${s1Why}${endNote}`;
                return {
                    text: leadReply,
                    checkedPredicates: [`Sequence verified: ${steps.map(s => s.san).join(' ')}`, ...(s1Follow?.ok ? [`Reply kind: ${s1Follow.kind}`] : [])],
                    arrows: [[s0.from, s0.to], [s1.from, s1.to]],
                    squares: [s0.to, s1.to]
                };
            }
            if (s0.givesMate) {
                return {
                    text: `The line ends immediately because ${s0.san} delivers checkmate.`,
                    checkedPredicates: [`Single-ply checkmate ${s0.san}`],
                    arrows: [[s0.from, s0.to]],
                    squares: [s0.to]
                };
            }
            return {
                text: `No forcing multi-move continuation is needed past ${s0.san} because it stands strong on its own (${describeMoveCausalityNatural(s0, { perspectiveSide: me }).verbPhrase}).`,
                checkedPredicates: [`Single-ply sequence ${s0.san}`],
                arrows: [[s0.from, s0.to]],
                squares: [s0.to]
            };
        }
        if (activeTier === 'COUNTERFACTUAL_PROOF' && s1) {
            const s0Desc = (s0.san === 'O-O' || s0.san === 'O-O-O')
                ? `your king stays sheltered behind castled pawns`
                : `your ${s0.pieceName} on ${s0.to} keeps its active post`;
            const devText = s0.san === s1.san
                ? `If ${oppSide} skips ${s1.san} after your ${s0.san}, they have to spend a tempo elsewhere while ${s0Desc}. Always check whether the opponent has a sharper surprise reply before committing to a line.`
                : `If ${oppSide} tries to avoid ${s1.san} after ${s0.san}, they have to spend a tempo elsewhere while ${s0Desc}. Always check whether the opponent has a sharper surprise reply before committing to a line.`;
            return {
                text: devText,
                checkedPredicates: [`Deviation check past ${s0.san} ${s1.san}`],
                arrows: [[s0.from, s0.to]],
                squares: [s0.to]
            };
        }
    }

    // =========================================================================
    // 13. THREATS calm mode Tier 2 (Never jump randomly to b5 vs Ne2!)
    // =========================================================================
    if (rootTopic === 'THREATS' && samePos && parentTurnRecord?.calmMode && activeTier === 'COUNTERFACTUAL_PROOF') {
        const oppBoard = !board.in_check() ? safeChess(flipTurnFen(analysisFen, opp) || '') : null;
        const oppMoves = oppBoard ? oppBoard.moves({ verbose: true }) : [];
        const forcing = oppMoves.filter(m => m.captured || m.san.includes('+') || m.san.includes('#'));
        if (!forcing.length) {
            return {
                text: `Even if ${oppSide} moved twice in a row right now, they have zero legal captures or checks on this board. So there is genuinely no hidden tactical threat to dodge.`,
                checkedPredicates: [`Null-move scan: 0 legal captures/checks for ${oppSide}`],
                arrows: [],
                squares: []
            };
        }
        const sample = forcing.slice(0, 2).map(m => m.san).join(' or ');
        return {
            text: `Testing ${oppSide}'s sharpest tries if they moved right now (like ${sample}), none win material or force checkmate because your defenders cover those squares. That is why you can safely play your own plan.`,
            checkedPredicates: [`Null-move forcing scan checked: ${forcing.map(m => m.san).slice(0, 4).join(', ')}`],
            arrows: [],
            squares: []
        };
    }

    return null;
}
