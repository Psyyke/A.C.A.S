// Deterministic GM Coaching Heuristics Layer (< 1.5 ms per turn, zero LLM).
// Surfaces human-likely temptation traps, opponent human plans, Zwischenzug (anti-reflex-recapture),
// cross-board / backward-retreat blind spots, live match-history trajectory habits, and premature
// pawn/piece tension release. Every claim is board-verified before reaching coaching prose.

import {
    safeChess,
    listPieces,
    PIECE_VALUES,
    PIECE_NAMES,
    otherColor,
    colorName,
    flipTurnFen,
    analyzeMoveCausality,
    evaluateImmediateThreats,
    safeSee
} from './board-analysis.js';
import {
    rankMovesByHumanTemptation,
    predictBlunderHazard
} from './position-features.js';
import { pinnedPieceTraps } from './binprop-witnesses.js';

const chebDist = (a, b) => {
    if (!a || !b || a.length < 2 || b.length < 2) return 0;
    return Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(Number(a[1]) - Number(b[1])));
};

const flattenParens = (s) => String(s || '').replace(/\s*\(([^()]*)\)/g, ', $1');

function fallbackDescribeMove(step, me) {
    if (!step?.ok) return { verbPhrase: '' };
    const isMine = step.moverColor === me;
    const oppPoss = isMine ? 'their' : 'your';
    if (step.givesMate) return { verbPhrase: 'delivers immediate checkmate' };
    if (step.directFork) return { verbPhrase: isMine ? 'forks two enemy pieces at once' : 'forks two of your pieces at once' };
    if (step.createdPin) return { verbPhrase: `pins ${oppPoss} ${step.createdPin.pinnedPiece} on ${step.createdPin.pinnedSq}` };
    if (step.captured && step.seePawns >= 1) return { verbPhrase: `wins ${oppPoss} ${step.capturedName || 'material'} on ${step.to}` };
    if (step.directWinningTargets?.length) {
        const t = step.directWinningTargets[0];
        return { verbPhrase: `attacks ${oppPoss} ${t.undefended ? 'undefended ' : ''}${t.pieceName} on ${t.sq}` };
    }
    if (step.challengedTargets?.length) {
        const c = step.challengedTargets[0];
        return { verbPhrase: `challenges ${oppPoss} ${c.pieceName} on ${c.sq}` };
    }
    if (step.proactiveNextThreats?.length) {
        return { verbPhrase: `prepares ${step.proactiveNextThreats[0].threatSan}` };
    }
    if (step.givesCheck) return { verbPhrase: 'gives check' };
    if (step.captured) return { verbPhrase: `captures on ${step.to}` };
    return { verbPhrase: `targets ${step.to}` };
}

function callDescribe(describeMove, step, me) {
    if (typeof describeMove === 'function') {
        const res = describeMove(step, { perspectiveSide: me, suppressHang: true });
        if (res?.verbPhrase) return res;
    }
    return fallbackDescribeMove(step, me);
}

function getLineCpForUci(topLines = [], uci = '') {
    if (!Array.isArray(topLines) || !uci) return null;
    const hit = topLines.find(l => l && (l.uci === uci || l.firstMoveUci === uci));
    if (!hit) return null;
    const cp = hit.cp ?? hit.scoreCp ?? hit.score?.cp;
    const mate = hit.mate ?? hit.score?.mate;
    return {
        cp: Number.isFinite(cp) ? Number(cp) : null,
        mate: Number.isFinite(mate) ? Number(mate) : null,
        pvTokens: Array.isArray(hit.pvTokens) ? hit.pvTokens : (typeof hit.pv === 'string' ? hit.pv.trim().split(/\s+/).filter(Boolean) : [])
    };
}

function getBestLineStats(topLines = [], bestMove = null) {
    if (bestMove?.uci) {
        const matched = getLineCpForUci(topLines, bestMove.uci);
        if (matched && (matched.cp !== null || matched.mate !== null)) return matched;
    }
    const first = Array.isArray(topLines) ? topLines[0] : null;
    if (!first) return { cp: null, mate: null, pvTokens: [] };
    const cp = first.cp ?? first.scoreCp ?? first.score?.cp;
    const mate = first.mate ?? first.score?.mate;
    return {
        cp: Number.isFinite(cp) ? Number(cp) : null,
        mate: Number.isFinite(mate) ? Number(mate) : null,
        pvTokens: Array.isArray(first.pvTokens) ? first.pvTokens : (typeof first.pv === 'string' ? first.pv.trim().split(/\s+/).filter(Boolean) : [])
    };
}

function isMoveWithinTopTolerance(candUci, topLines = [], bestMove = null, tolCp = 130) {
    const bStats = getBestLineStats(topLines, bestMove);
    const cStats = getLineCpForUci(topLines, candUci);
    if (!cStats) return false;
    if (bStats.mate !== null && bStats.mate > 0 && (cStats.mate === null || cStats.mate < 0)) return false;
    if (cStats.mate !== null && cStats.mate < 0 && (bStats.mate === null || bStats.mate > 0)) return false;
    if (bStats.cp !== null && cStats.cp !== null) {
        return (bStats.cp - cStats.cp) < tolCp;
    }
    return false;
}

/**
 * 1. Phase-universal Human Temptation Trap detector.
 * Priority: Opening Atlas verified trap -> Pinned-piece blunder capture -> HumanTemptationMLP (middlegame/endgame).
 */
export function detectHumanTemptationTrap(fen, {
    playerColor = 'w',
    bestMove = null,
    topLines = [],
    atlas = null,
    describeMove = null,
    elo = 1500
} = {}) {
    const board = safeChess(fen);
    if (!board) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    if (board.turn() !== me || board.in_check()) return null;
    const legalMoves = board.moves({ verbose: true });
    if (legalMoves.length <= 1) return null;
    const bestUci = bestMove?.uci || '';

    // Check 1: Opening Atlas verified human trap
    if (atlas?.humanTrapUci && atlas.humanTrapUci !== bestUci && atlas.trapWpLoss >= 15) {
        const tm = analyzeMoveCausality(fen, atlas.humanTrapUci, { playerColor: me });
        if (tm.ok && !(tm.hangsMovedPiece && (PIECE_VALUES[tm.piece] || 0) >= 5)) {
            const refCausal = atlas.trapRefutationUci
                ? analyzeMoveCausality(tm.fenAfter, atlas.trapRefutationUci, { playerColor: me })
                : null;
            if (refCausal?.ok) {
                const refNat = callDescribe(describeMove, refCausal, me);
                return {
                    source: 'ATLAS',
                    trapMove: tm,
                    refutationMove: refCausal,
                    humanProb: 0.35,
                    hintTrapSan: tm.san,
                    clause: `Avoid the tempting ${tm.san}, which runs into ${refCausal.san} (${flattenParens(refNat.verbPhrase)}).`
                };
            }
            return {
                source: 'ATLAS',
                trapMove: tm,
                refutationMove: null,
                humanProb: 0.35,
                hintTrapSan: tm.san,
                clause: `Skip the tempting ${tm.san}, which runs into serious tactical trouble.`
            };
        }
    }

    // Check 2: Pinned-piece capture trap (looks pinned, actually defended with SEE <= -2!)
    const pinTraps = pinnedPieceTraps(fen, me);
    if (pinTraps?.length) {
        const pt = pinTraps.find(t => t.moveUci !== bestUci && !isMoveWithinTopTolerance(t.moveUci, topLines, bestMove, 130));
        if (pt) {
            const tm = analyzeMoveCausality(fen, pt.moveUci, { playerColor: me });
            if (tm.ok) {
                const oppBoard = safeChess(tm.fenAfter);
                const defMv = oppBoard?.moves({ verbose: true }).find(m => m.from === pt.refuterSq && m.to === pt.target && m.captured);
                const refCausal = defMv ? analyzeMoveCausality(tm.fenAfter, `${defMv.from}${defMv.to}${defMv.promotion || ''}`, { playerColor: me }) : null;
                if (refCausal?.ok) {
                    const refNat = callDescribe(describeMove, refCausal, me);
                    return {
                        source: 'PIN_TRAP',
                        trapMove: tm,
                        refutationMove: refCausal,
                        humanProb: 0.28,
                        hintTrapSan: tm.san,
                        clause: `Avoid ${tm.san}: the ${PIECE_NAMES[pt.pin?.pinnedType] || 'piece'} on ${pt.target} looks pinned, yet ${refCausal.san} ${refNat.verbPhrase}.`
                    };
                }
            }
        }
    }

    // Check 3: HumanTemptationMLP middlegame/endgame trap contrast
    const ranked = rankMovesByHumanTemptation(fen, { elo }) || [];
    if (!ranked.length) return null;
    const bStats = getBestLineStats(topLines, bestMove);
    let baseThreatKeys = null;

    for (const cand of ranked.slice(0, 2)) {
        if (!cand || cand.uci === bestUci || cand.humanProb < 0.12) continue;
        const isGenuinelyTempting = Boolean(
            cand.captured
            || cand.san?.includes('+')
            || cand.humanProb >= 0.22
        );
        if (!isGenuinelyTempting) continue;
        if (isMoveWithinTopTolerance(cand.uci, topLines, bestMove, 130)) continue;
        const candCausal = analyzeMoveCausality(fen, cand.uci, { playerColor: me });
        if (!candCausal.ok) continue;

        // Avoid mocking trivial obvious queen blunders (e.g. hanging a queen outright to a pawn)
        // when the humanProb is modest.
        if (candCausal.hangsMovedPiece && (PIECE_VALUES[candCausal.piece] || 0) >= 9 && cand.humanProb < 0.25) continue;

        const cStats = getLineCpForUci(topLines, cand.uci);
        const engineDropCp = (bStats.cp !== null && cStats && cStats.cp !== null) ? (bStats.cp - cStats.cp) : 0;
        const engineSaysBlunder = Boolean(
            cStats && (
                (bStats.cp !== null && cStats.cp !== null && engineDropCp >= 160)
                || (cStats.mate !== null && cStats.mate < 0 && (bStats.mate === null || bStats.mate > 0))
            )
        );

        let refCausal = null;
        if (engineSaysBlunder && cStats.pvTokens?.length >= 2) {
            refCausal = analyzeMoveCausality(candCausal.fenAfter, cStats.pvTokens[1], { playerColor: me });
        }

        if (!refCausal?.ok && candCausal.hangsMovedPiece?.netLossPawns >= 2 && candCausal.hangsMovedPiece.recaptureSan) {
            const afterB = safeChess(candCausal.fenAfter);
            const rec = afterB?.moves({ verbose: true }).find(m => m.san === candCausal.hangsMovedPiece.recaptureSan);
            if (rec) {
                refCausal = analyzeMoveCausality(candCausal.fenAfter, `${rec.from}${rec.to}${rec.promotion || ''}`, { playerColor: me });
            }
        }

        if (!refCausal?.ok && cand.humanProb >= 0.18) {
            if (!baseThreatKeys) {
                const baselineThreats = evaluateImmediateThreats(fen, me)?.threats || [];
                baseThreatKeys = new Set(baselineThreats.map(t => `${t.kind}:${t.targetSq || t.to}`));
            }
            const afterTh = evaluateImmediateThreats(candCausal.fenAfter, me);
            const isEqualOrBetterCapture = Boolean(candCausal.captured && candCausal.seePawns >= -1);
            const newSevere = (afterTh?.threats || []).find(t => {
                const key = `${t.kind}:${t.targetSq || t.to}`;
                if (baseThreatKeys.has(key)) return false;
                if (t.kind === 'MATE_IN_ONE' || t.kind === 'ROYAL_FORK_CHECK') return true;
                if (t.kind === 'WINNING_CAPTURE' && (t.seeGain || 0) >= 2) {
                    const isSameSqRecap = t.to === candCausal.to || t.targetSq === candCausal.to;
                    if (isSameSqRecap && isEqualOrBetterCapture && !engineSaysBlunder) return false;
                    return true;
                }
                return false;
            });
            const refTok = newSevere?.uci || (newSevere?.from && newSevere?.to ? `${newSevere.from}${newSevere.to}` : '') || newSevere?.san || '';
            if (refTok) {
                refCausal = analyzeMoveCausality(candCausal.fenAfter, refTok, { playerColor: me });
            }
        }

        if (refCausal?.ok) {
            const refNat = callDescribe(describeMove, refCausal, me);
            const vp = flattenParens(refNat.verbPhrase);
            return {
                source: 'HUMAN_MLP',
                trapMove: candCausal,
                refutationMove: refCausal,
                humanProb: cand.humanProb,
                engineDropCp,
                hintTrapSan: candCausal.san,
                clause: `Avoid the tempting ${candCausal.san}, which runs into ${refCausal.san} (${vp}).`
            };
        }
    }

    return null;
}

/**
 * 2. Predicts the opponent's most natural human-likely try (even when Stockfish prefers a cooler line).
 */
export function detectHumanLikelyOpponentPlan(fen, {
    playerColor = 'w',
    excludeUcis = [],
    describeMove = null,
    elo = 1500
} = {}) {
    const board = safeChess(fen);
    if (!board) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    if (board.in_check()) return null;

    const oppFen = board.turn() === opp ? fen : flipTurnFen(fen, opp);
    if (!oppFen) return null;
    const oppBoard = safeChess(oppFen);
    if (!oppBoard || oppBoard.in_check()) return null;

    const excludeSet = new Set((excludeUcis || []).filter(Boolean));
    const ranked = rankMovesByHumanTemptation(oppFen, { elo }) || [];
    for (const cand of ranked.slice(0, 2)) {
        if (!cand || cand.humanProb < 0.16 || excludeSet.has(cand.uci)) continue;
        const c = analyzeMoveCausality(oppFen, cand.uci, { playerColor: me });
        if (!c.ok || c.hangsMovedPiece) continue;
        if (c.captured && c.seePawns === 0 && !c.givesCheck && !c.directFork && !c.createdPin) continue;
        const hasConcreteIntent = Boolean(
            c.createdPin
            || c.directFork
            || c.directWinningTargets?.length > 0
            || c.proactiveNextThreats?.length > 0
            || c.challengedTargets?.length > 0
        );
        if (!hasConcreteIntent) continue;
        const nat = callDescribe(describeMove, c, me);
        const vp = flattenParens(nat.verbPhrase);
        if (!vp || vp.length < 10) continue;
        return {
            san: c.san,
            uci: c.uci,
            from: c.from,
            to: c.to,
            humanProb: cand.humanProb,
            verbPhrase: vp,
            clause: `watch for a natural human try like ${c.san} (${vp})`
        };
    }
    return null;
}

/**
 * 3. Zwischenzug (in-between move / anti-reflex-recapture) detector.
 * Fires when opponent just captured on `capSq`, we have a legal recapture onto `capSq`,
 * yet the best move plays a forcing intermezzo elsewhere first.
 */
export function detectZwischenzug(fen, beforeFen = '', {
    playerColor = 'w',
    bestMove = null,
    topLines = [],
    gameHistory = []
} = {}) {
    const board = safeChess(fen);
    if (!board || !bestMove?.ok) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    if (board.turn() !== me) return null;

    const fenKey = board.fen().split(' ').slice(0, 3).join(' ');
    let oppLastCap = null;

    // Try gameHistory first
    if (Array.isArray(gameHistory) && gameHistory.length) {
        const last = [...gameHistory].reverse().find(h => h && h.color === opp && h.uci);
        if (last && last.beforeFen && (!last.fen || last.fen.split(' ').slice(0, 3).join(' ') === fenKey)) {
            const pb = safeChess(last.beforeFen);
            const mv = pb?.moves({ verbose: true }).find(m => `${m.from}${m.to}${m.promotion || ''}` === last.uci);
            if (mv && mv.captured) oppLastCap = { to: mv.to, san: mv.san, captured: mv.captured };
        }
    }
    // Fallback: infer from beforeFen -> fen
    if (!oppLastCap && beforeFen && beforeFen !== fen) {
        const pb = safeChess(beforeFen);
        if (pb && pb.turn() === opp) {
            for (const m of pb.moves({ verbose: true })) {
                if (!m.captured) continue;
                const sim = safeChess(beforeFen);
                sim.move(m);
                if (sim.fen().split(' ').slice(0, 3).join(' ') === fenKey) {
                    oppLastCap = { to: m.to, san: m.san, captured: m.captured };
                    break;
                }
            }
        }
    }
    if (!oppLastCap) return null;

    const capSq = oppLastCap.to;
    if (bestMove.to === capSq) return null;
    const isForcingIntermezzo = Boolean(
        bestMove.givesMate
        || bestMove.givesCheck
        || bestMove.directFork
        || bestMove.createdPin
        || (bestMove.captured && bestMove.seePawns >= 1)
    );
    if (!isForcingIntermezzo) return null;

    const recapMoves = board.moves({ verbose: true }).filter(m => m.captured && m.to === capSq);
    if (!recapMoves.length) return null;

    // Verify bestMove truly outperforms the automatic recapture
    const bStats = getBestLineStats(topLines, bestMove);
    let beatsRecapture = Boolean(bestMove.givesMate);
    if (!beatsRecapture && recapMoves.length > 0) {
        let bestRecapCp = null;
        for (const rm of recapMoves) {
            const ruci = `${rm.from}${rm.to}${rm.promotion || ''}`;
            const rs = getLineCpForUci(topLines, ruci);
            if (rs && rs.cp !== null && (bestRecapCp === null || rs.cp > bestRecapCp)) {
                bestRecapCp = rs.cp;
            }
        }
        if (bStats.cp !== null && bestRecapCp !== null && (bStats.cp - bestRecapCp) >= 80) {
            beatsRecapture = true;
        } else if (bestMove.givesCheck) {
            const bestRecapSee = Math.max(...recapMoves.map(rm => safeSee(fen, rm.from, rm.to, board)));
            if ((bestMove.directFork || bestMove.createdPin || (bestMove.captured && bestMove.seePawns >= 1)) && bestRecapSee <= 1) {
                beatsRecapture = true;
            }
        }
    }
    if (!beatsRecapture) return null;

    const primaryRecap = recapMoves[0];
    return {
        capSq,
        recaptureSan: primaryRecap.san,
        oppCaptureSan: oppLastCap.san,
        bestSan: bestMove.san,
        clause: `Hold off on recapturing immediately with ${primaryRecap.san} on ${capSq}: throw in ${bestMove.san} first as an in-between move.`,
        spoilerFreeHint: `Hold off on recapturing automatically on ${capSq}: look at your ${bestMove.pieceName} on ${bestMove.from} for a forcing in-between move first.`
    };
}

/**
 * 4. Cross-board proximity tunnel-vision & backward winning-retreat blind-spot detector.
 */
export function detectCrossBoardBlindspot(bestMove, lastOppMove = null, {
    tacticalCliffCp = 0,
    playerColor = 'w'
} = {}) {
    if (!bestMove?.ok || bestMove.isCheckEvasion) return null;
    const isMeaningful = Boolean(
        bestMove.givesMate
        || bestMove.directFork
        || bestMove.createdPin
        || bestMove.parriesMate
        || bestMove.evadesCapture
        || (bestMove.captured && bestMove.seePawns >= 1)
        || tacticalCliffCp >= 130
    );
    if (!isMeaningful) return null;

    const me = playerColor === 'b' ? 'b' : 'w';
    const dir = me === 'w' ? 1 : -1;
    const rankDelta = (Number(bestMove.to[1]) - Number(bestMove.from[1])) * dir;
    const moveDist = chebDist(bestMove.from, bestMove.to);

    if (!'pk'.includes(bestMove.piece) && rankDelta <= -2 && !bestMove.evadesCapture) {
        return {
            kind: 'BACKWARD_WINNING_RETREAT',
            distance: moveDist,
            hintNudge: 'Check backward retreats too, not just forward moves.',
            note: `${bestMove.san} is an easy-to-miss backward move that still creates decisive pressure.`
        };
    }

    if (lastOppMove?.to && 'brq'.includes(bestMove.piece) && moveDist >= 4) {
        const fromDist = chebDist(bestMove.from, lastOppMove.to);
        const toDist = chebDist(bestMove.to, lastOppMove.to);
        if (fromDist >= 4 && toDist >= 4) {
            return {
                kind: 'CROSS_BOARD_SHOT',
                distance: moveDist,
                hintNudge: `Look away from ${lastOppMove.to} and scan long lines across the board.`,
                note: `This long cross-board move is easy to miss if you stare only near ${lastOppMove.to}.`
            };
        }
    }

    return null;
}

/**
 * 5. Live Match-History & Trajectory Habit Detector (O(history), < 0.4 ms).
 */
export function analyzeGameTrajectory(fen, gameHistory = [], { playerColor = 'w' } = {}) {
    const empty = {
        samePieceOpening: null,
        earlyQueenRaid: null,
        passiveRetreatStreak: null,
        sleepingPieces: {},
        sleepingPiece: null,
        planContinuity: null,
        recurringBlindSpots: { hangingCount: 0 }
    };
    const board = safeChess(fen);
    if (!board || !Array.isArray(gameHistory) || !gameHistory.length) return empty;
    const me = playerColor === 'b' ? 'b' : 'w';
    const dir = me === 'w' ? 1 : -1;
    const homeRank = me === 'w' ? 1 : 8;
    const moveNum = Number(board.fen().split(/\s+/)[5]) || 1;
    const pieces = listPieces(board);
    const undevelMinors = pieces.filter(p => p.color === me && (p.type === 'n' || p.type === 'b') && Number(p.sq[1]) === homeRank).length;
    const castlingStr = board.fen().split(/\s+/)[2] || '-';
    const canStillCastle = me === 'w' ? /[KQ]/.test(castlingStr) : /[kq]/.test(castlingStr);

    const parsedMine = [];
    let lastMovedAt = new Map();
    const firstSeenAt = new Map();
    let hangingCount = 0;

    for (let i = 0; i < gameHistory.length; i++) {
        const h = gameHistory[i];
        if (!h || !h.uci || h.uci.length < 4) continue;
        const from = h.uci.slice(0, 2);
        const to = h.uci.slice(2, 4);
        const prevMoved = lastMovedAt.has(from) ? lastMovedAt.get(from) : null;
        if (prevMoved !== null) lastMovedAt.delete(from);
        lastMovedAt.set(to, i);
        if (!firstSeenAt.has(from)) firstSeenAt.set(from, i);

        if (h.color !== me) continue;
        const beforeB = h.beforeFen ? safeChess(h.beforeFen) : null;
        const mv = beforeB?.moves({ verbose: true }).find(m => `${m.from}${m.to}${m.promotion || ''}` === h.uci) || null;
        const pieceType = mv?.piece || '';
        const isCapture = Boolean(mv?.captured);
        const capVal = mv?.captured ? (PIECE_VALUES[mv.captured] || 0) : 0;
        const isCheck = Boolean(h.san?.includes('+') || h.san?.includes('#'));
        const wasInCheck = Boolean(beforeB?.in_check());
        const rankDelta = (Number(to[1]) - Number(from[1])) * dir;
        const prevEval = i > 0 ? gameHistory[i - 1]?.evalCp : null;
        if (Number.isFinite(prevEval) && Number.isFinite(h.evalCp) && (prevEval - h.evalCp) >= 180) {
            hangingCount++;
        }
        parsedMine.push({
            idx: i,
            from,
            to,
            san: h.san || mv?.san || h.uci,
            pieceType,
            isCapture,
            capVal,
            isCheck,
            wasInCheck,
            rankDelta
        });
    }

    // samePieceOpening: moved exact same non-pawn piece back-to-back (or 3+ times) while >= 2 minor pieces remain home
    let samePieceOpening = null;
    if (moveNum <= 10 && undevelMinors >= 2 && parsedMine.length >= 2) {
        const last = parsedMine[parsedMine.length - 1];
        const prev = parsedMine[parsedMine.length - 2];
        if (last.pieceType && last.pieceType !== 'p' && last.pieceType !== 'k'
            && prev.to === last.from
            && !last.wasInCheck && !prev.wasInCheck
            && last.capVal < 3 && prev.capVal < 3) {
            samePieceOpening = {
                piece: last.pieceType,
                pieceName: PIECE_NAMES[last.pieceType] || 'piece',
                sq: last.to,
                undevelCount: undevelMinors,
                note: `You moved your ${PIECE_NAMES[last.pieceType] || 'piece'} again while ${undevelMinors} minor pieces still wait on the back rank.`
            };
        }
    }

    // earlyQueenRaid: queen moved off home rank early before castling while >= 2 minors remain home
    let earlyQueenRaid = null;
    if (moveNum <= 9 && canStillCastle && undevelMinors >= 2 && parsedMine.length >= 1) {
        const recentQ = parsedMine.slice(-2).find(m => m.pieceType === 'q' && !m.wasInCheck && m.capVal < 3 && Number(m.to[1]) !== homeRank);
        if (recentQ) {
            earlyQueenRaid = {
                sq: recentQ.to,
                san: recentQ.san,
                note: `Your queen came out early (${recentQ.san}) while ${undevelMinors} minor pieces still sit undeveloped.`
            };
        }
    }

    // passiveRetreatStreak: last 3 player moves were all voluntary backward retreats of non-pawn pieces
    let passiveRetreatStreak = null;
    if (parsedMine.length >= 3) {
        const tail3 = parsedMine.slice(-3);
        if (tail3.every(m => m.pieceType && m.pieceType !== 'p' && !m.isCapture && !m.isCheck && !m.wasInCheck && m.rankDelta <= -1)) {
            passiveRetreatStreak = {
                count: 3,
                note: 'You have stepped pieces backward three turns in a row; look for an active square or counterplay instead of retreating again.'
            };
        }
    }

    // sleepingPieces: how many plies since each active non-pawn, non-king piece last moved
    const sleepingPieces = {};
    let sleepingPiece = null;
    const totalPlies = gameHistory.length;
    if (totalPlies >= 14) {
        let maxIdle = 0;
        for (const p of pieces) {
            if (p.color !== me || p.type === 'p' || p.type === 'k') continue;
            const lastAt = lastMovedAt.has(p.sq) ? lastMovedAt.get(p.sq) : -1;
            const idle = totalPlies - 1 - lastAt;
            if (idle >= 14) {
                sleepingPieces[p.sq] = idle;
                if (idle > maxIdle) {
                    maxIdle = idle;
                    sleepingPiece = { sq: p.sq, type: p.type, pieceName: PIECE_NAMES[p.type] || 'piece', pliesIdle: idle, movesIdle: Math.floor(idle / 2) };
                }
            }
        }
    }

    // planContinuity: last 2 player moves worked the same flank (queenside abc or kingside fgh)
    let planContinuity = null;
    if (parsedMine.length >= 2) {
        const last2 = parsedMine.slice(-2);
        const wingOf = (sq) => ('abc'.includes(sq[0]) ? 'queenside' : ('fgh'.includes(sq[0]) ? 'kingside' : 'center'));
        const w1 = wingOf(last2[0].to);
        const w2 = wingOf(last2[1].to);
        if (w1 === w2 && w1 !== 'center' && last2.every(m => m.pieceType === 'p' || m.pieceType === 'r')) {
            planContinuity = { sector: w1, count: 2 };
        }
    }

    return {
        samePieceOpening,
        earlyQueenRaid,
        passiveRetreatStreak,
        sleepingPieces,
        sleepingPiece,
        planContinuity,
        recurringBlindSpots: { hangingCount }
    };
}

/**
 * 6. Premature Pawn / Piece Tension Release ("To take is often a mistake") detector.
 */
export function detectPrematureTensionRelease(fen, candCausal, bestCausal, {
    playerColor = 'w',
    topLines = []
} = {}) {
    if (!candCausal?.ok || !candCausal.captured || !candCausal.to) return null;
    if (bestCausal?.ok && candCausal.uci === bestCausal.uci) return null;
    if (candCausal.givesCheck || candCausal.givesMate) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    const myVal = PIECE_VALUES[candCausal.piece] || 0;
    const capVal = PIECE_VALUES[candCausal.captured] || 0;
    if (myVal !== capVal || candCausal.seePawns !== 0) return null;

    // Require engine to prefer keeping tension (or >= 45cp gap) when evals exist
    const bStats = getBestLineStats(topLines, bestCausal);
    const cStats = getLineCpForUci(topLines, candCausal.uci);
    if (bStats.cp !== null && cStats && cStats.cp !== null && (bStats.cp - cStats.cp) < 45) return null;

    const afterBoard = safeChess(candCausal.fenAfter);
    if (!afterBoard) return null;
    const recaps = afterBoard.moves({ verbose: true }).filter(m => m.captured && m.to === candCausal.to);
    if (!recaps.length) return null;

    const oppHomeRank = opp === 'w' ? 1 : 8;
    for (const rm of recaps) {
        if (rm.piece === 'p' || rm.piece === 'k') continue;
        const developsPiece = (rm.piece === 'n' || rm.piece === 'b') && Number(rm.from[1]) === oppHomeRank;
        const beforeMob = afterBoard.moves({ square: rm.from }).length;
        let afterMob = beforeMob;
        try {
            const sim = safeChess(candCausal.fenAfter);
            sim.move(rm);
            const flipBack = flipTurnFen(sim.fen(), opp);
            const oppAfter = flipBack ? safeChess(flipBack) : null;
            if (oppAfter) afterMob = oppAfter.moves({ square: rm.to }).length;
        } catch {}
        const mobilityGain = afterMob - beforeMob;
        if (developsPiece || mobilityGain >= 3) {
            const pieceName = PIECE_NAMES[rm.piece] || 'piece';
            const clause = developsPiece
                ? `Trading on ${candCausal.to} releases tension too early: after ${oppSide} recaptures with ${rm.san}, their ${pieceName} develops for free.`
                : `Trading on ${candCausal.to} releases tension too early: after ${oppSide} recaptures with ${rm.san}, their ${pieceName} activates for free.`;
            return {
                recapSan: rm.san,
                recapPieceName: pieceName,
                developsPiece,
                mobilityGain,
                clause
            };
        }
    }
    return null;
}

export { predictBlunderHazard };
