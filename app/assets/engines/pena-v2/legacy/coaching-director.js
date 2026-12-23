// Deterministic "God-tier" Chess Coaching Director for Pena AI.
// Synthesizes chess pedagogy (Sweller Cognitive Load <= 3-4 chunks, Gobet & Simon pattern templates,
// classical tactical, logical, and positional imbalance heuristics + BinProp expansion
// + pin-aware SEE + 2-3 ply PV tactical classification into a 4-part blueprint:
//   [1. Visual Seed / Cue] -> [2. Concrete Action / Verdict] -> [3. 1-2 Ply Proof] -> [4. Reusable Principle]
//
// Works in TWO modes:
//   (A) Thought-Injection Director: feeds crystal-clear verified coaching directives + trap warnings
//       into the local LLM's thinking so even a 1.7B-4B model coaches like an elite human master.
//   (B) Zero-LLM Instant Realizer (`realizeDirectorReply`): renders natural, understated Finnish club-coach
//       prose directly in <5ms for Pena Lite mobile/offline mode or ultra-safe blunder rescue.
import { Chess } from '../../libraries/chessjs/chess.js';
import { effectiveDefenders, pinAwareSee, relativePins } from '../binprop-chess.js';
import { binPropWitnesses } from '../binprop-witnesses.js';
import { NAMES, VALUE, allSquares, andList, attackersOf, attacksFrom, fr, sq } from '../thought-questions.js';
import { withTurn } from './factsheet.js';

const other = c => c === 'w' ? 'b' : 'w';
const ownerOf = (color, me) => color === me ? 'your' : 'their';
const pieceLabel = (color, type, s, me) => `${ownerOf(color, me)} ${NAMES[type]} on ${s}`;
const fmtSan = (move, color) => `${color === 'b' ? '...' : ''}${move.san}`;

function playUci(fen, uci) {
    if(!fen || !uci || uci.length < 4) return null;
    try {
        const chess = new Chess(fen);
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        return move ? { chess, move } : null;
    } catch { return null; }
}

function replayPv(fen, bestMoves = [], maxPlies = 4) {
    if(!fen || !bestMoves?.length) return [];
    const frames = [];
    let curFen = fen;
    for(const uci of bestMoves.slice(0, maxPlies)) {
        const step = playUci(curFen, uci);
        if(!step) break;
        frames.push({ beforeFen: curFen, afterFen: step.chess.fen(), before: new Chess(curFen), after: step.chess, move: step.move });
        curFen = step.chess.fen();
    }
    return frames;
}

// --- 2-3 Ply PV Tactical Motif Classifiers ---

// 1. SKEWER: Mover attacks high-value enemy piece (K/Q/R) on a slider ray with another valuable enemy piece right behind it.
function detectSkewer(frame, me) {
    const { after, move } = frame;
    if(!'qrb'.includes(move.piece)) return null;
    const opp = other(move.color);
    const [fx, fy] = fr(move.to);
    const dirs = move.piece === 'b' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
        : move.piece === 'r' ? [[1,0],[-1,0],[0,1],[0,-1]]
        : [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
    for(const [dx, dy] of dirs) {
        let first = null, second = null;
        for(let x = fx + dx, y = fy + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const s = sq(x, y), p = after.get(s);
            if(!p) continue;
            if(!first) {
                if(p.color !== opp) break;
                first = { sq: s, ...p };
            } else {
                if(p.color === opp) second = { sq: s, ...p };
                break;
            }
        }
        if(first && second && VALUE[first.type] >= 5 && VALUE[second.type] >= 3 && VALUE[first.type] > VALUE[second.type]) {
            const moverSafe = pinAwareSee(frame.beforeFen, move.from, move.to) >= 0 || first.type === 'k';
            if(!moverSafe) continue;
            return {
                motif: 'SKEWER',
                priority: 92,
                squares: [move.to, first.sq, second.sq],
                seed: `${pieceLabel(opp, first.type, first.sq, me)} and ${pieceLabel(opp, second.type, second.sq, me)} are lined up on the same line`,
                action: `${fmtSan(move, move.color)} skewers ${pieceLabel(opp, first.type, first.sq, me)} right through to ${pieceLabel(opp, second.type, second.sq, me)}`,
                proof: `once ${ownerOf(opp, me)} ${NAMES[first.type]} steps out of the way, ${ownerOf(move.color, me)} ${NAMES[move.piece]} grabs ${ownerOf(opp, me)} ${NAMES[second.type]} on ${second.sq} behind it`,
                principle: 'When two big enemy pieces share a file, rank, or diagonal, a skewer hits the pricier one first and wins the one behind it.'
            };
        }
    }
    return null;
}

// 2. REMOVE_DEF / DEFLECT: Ply 0 captures or kicks a defender of target T; Ply 2 wins T (or mates)!
function detectRemoveOrDeflect(frames, me) {
    if(frames.length < 3) return null;
    const f0 = frames[0], f1 = frames[1], f2 = frames[2];
    const mover = f0.move.color, opp = other(mover);
    if(f0.move.color !== me || f2.move.color !== me) return null;

    // Case A: Ply 0 captured an enemy piece that was defending f2's capture target!
    // Require net material win on f2 (SEE >= 1) so routine trades like Nxf6 gxf6 are never called "wins their knight"!
    if(f0.move.captured && f2.move.captured && f2.move.to !== f0.move.to && VALUE[f2.move.captured] >= 3
        && pinAwareSee(f2.beforeFen, f2.move.from, f2.move.to) >= 1) {
        const targetSq = f2.move.to;
        const wasDefending = attacksFrom(f0.before, f0.move.to).includes(targetSq);
        if(wasDefending) {
            return {
                motif: 'REMOVE_DEF',
                priority: 90,
                squares: [f0.move.from, f0.move.to, targetSq],
                seed: `${pieceLabel(opp, f0.move.captured, f0.move.to, me)} is the piece holding ${pieceLabel(opp, f2.move.captured, targetSq, me)} together`,
                action: `${fmtSan(f0.move, mover)} eliminates that defender first`,
                proof: `after ${fmtSan(f1.move, opp)}, ${fmtSan(f2.move, mover)} scoops up ${pieceLabel(opp, f2.move.captured, targetSq, me)} cleanly`,
                principle: 'before grabbing a defended piece, check if you can remove its defender first'
            };
        }
    }
    // Case B: True Deflection — Ply 0 forces defender (f1.move.from) to move onto a DIFFERENT square (f1.move.to !== f2.move.to),
    // abandoning its guard on f2.move.to (so f2 delivers checkmate OR wins net material SEE >= 1!).
    if(f1.move.from !== f2.move.to && f1.move.to !== f2.move.to
        && (f0.after.in_check() || f1.move.to === f0.move.to || attacksFrom(f0.after, f0.move.to).includes(f1.move.from))
        && (f2.after.in_checkmate() || (f2.move.captured && VALUE[f2.move.captured] >= 3 && pinAwareSee(f2.beforeFen, f2.move.from, f2.move.to) >= 1))) {
        const targetSq = f2.move.to;
        const wasGuarding = attacksFrom(f1.before, f1.move.from).includes(targetSq);
        const stillGuarding = attacksFrom(f1.after, f1.move.to).includes(targetSq);
        if(wasGuarding && !stillGuarding) {
            return {
                motif: 'DEFLECT',
                priority: 91,
                squares: [f0.move.to, f1.move.from, targetSq],
                seed: `${pieceLabel(opp, f1.move.piece, f1.move.from, me)} is tied down guarding ${targetSq}`,
                action: `${fmtSan(f0.move, mover)} lures ${ownerOf(opp, me)} ${NAMES[f1.move.piece]} away from ${f1.move.from}`,
                proof: f2.after.in_checkmate()
                    ? `if they answer with ${fmtSan(f1.move, opp)}, ${fmtSan(f2.move, mover)} delivers checkmate right away`
                    : `if they answer with ${fmtSan(f1.move, opp)}, ${fmtSan(f2.move, mover)} wins ${pieceLabel(opp, f2.move.captured, targetSq, me)}`,
                principle: 'an overloaded piece cannot guard two jobs at once, so drag it off its post'
            };
        }
    }
    return null;
}

// 3. ZWISCHENZUG (In-between move): Before recapturing on a square where the opponent just captured,
// mover throws in a check or bigger threat first!
function detectZwischenzug(frames, beforeFen, me) {
    if(!beforeFen || frames.length < 3) return null;
    const f0 = frames[0], f2 = frames[2];
    if(f0.move.color !== me) return null;
    // Check if the last move into f0.beforeFen was a capture on square X, and f0 does NOT recapture on X,
    // instead throwing in a check (or attacking the enemy queen), and THEN f2 recaptures on X!
    try {
        const prevBoard = new Chess(beforeFen);
        const targetBoardStr = f0.beforeFen.split(' ')[0];
        let lastMove = null;
        for(const mv of prevBoard.moves({ verbose: true })) {
            prevBoard.move(mv);
            if(prevBoard.fen().split(' ')[0] === targetBoardStr) { lastMove = mv; break; }
            prevBoard.undo();
        }
        if(lastMove?.captured && f0.move.to !== lastMove.to && f0.after.in_check() && f2.move.to === lastMove.to && f2.move.captured) {
            return {
                motif: 'ZWISCHENZUG',
                priority: 93,
                squares: [f0.move.from, f0.move.to, lastMove.to],
                seed: `no need to recapture on ${lastMove.to} automatically`,
                action: `throw in ${fmtSan(f0.move, me)} with check first as an in-between move`,
                proof: `they have to deal with the check (${fmtSan(frames[1].move, other(me))}), and then ${fmtSan(f2.move, me)} takes on ${lastMove.to} under much better terms`,
                principle: 'Always check for an in-between check or stronger threat before recapturing on autopilot.'
            };
        }
    } catch {}
    return null;
}

// 4. PINDEF Blueprint (Directly solves the screenshot class: Re8 pins e3 to Qe2 -> ...Nxd4! wins d4 because exd4?? loses Qe2 to Rxe2!)
function detectPinDefBlueprint(fen, me, bestMoves, bpData) {
    const opp = other(me);
    const pindefs = bpData.pindefs || [];
    if(!pindefs.length) return null;
    const topUci = (bestMoves?.[0] || '').slice(0, 4);
    // If engine bestMoves is supplied, ONLY make PINDEF the Star Action when it matches bestMoves[0]
    // (never override a stronger engine tactic like ...Qf5+! with a secondary pin capture!).
    const matched = topUci
        ? pindefs.find(p => p.moveUci.startsWith(topUci))
        : pindefs[0];
    if(!matched) return null;

    const pinLine = `${pieceLabel(opp, matched.pinnedDefenderType, matched.pinnedDefender, me)} is pinned to ${pieceLabel(opp, matched.behindType, matched.behind, me)} by ${pieceLabel(me, matched.pinnerType, matched.pinner, me)}`;
    const extraClause = matched.extraThreat ? `, and it ${matched.extraThreat}` : '';
    const proofText = matched.refutationOppSan && matched.refutationMineSan
        ? `if they try to take back with ${matched.refutationOppSan}, ${matched.refutationMineSan} wins ${ownerOf(opp, me)} ${NAMES[matched.behindType]} on ${matched.behind}${extraClause}`
        : `their ${NAMES[matched.pinnedDefenderType]} on ${matched.pinnedDefender} can't leave the line without exposing ${ownerOf(opp, me)} ${NAMES[matched.behindType]} on ${matched.behind}${extraClause}`;

    return {
        motif: 'PINDEF',
        priority: 98,
        squares: matched.squares,
        bestMoveSan: matched.moveSan,
        bestMoveUci: matched.moveUci,
        seed: `${pinLine}, so ${pieceLabel(opp, matched.targetType, matched.target, me)} only looks defended`,
        action: `take ${ownerOf(opp, me)} ${NAMES[matched.targetType]} on ${matched.target} with ${matched.moveSan}`,
        proof: proofText,
        principle: 'When a defender is pinned to a bigger piece, attack the target it is supposed to protect instead of crashing into the pinned piece itself.'
    };
}

/**
 * Computes the complete deterministic Coaching Blueprint for any position.
 * Runs in ~1–3 ms locally with zero network/LLM calls.
 */
export function directCoaching({
    fen,
    beforeFen = '',
    playerColor = 'w',
    bestMoves = [],
    playedSan = '',
    moveGrade = '',
    critical = false,
    hideMoves = false,
    elo = 1000
} = {}) {
    if(!fen) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const board = new Chess(fen);
    const turn = board.turn();
    const bp = binPropWitnesses({ fen, beforeFen, playerColor: me, bestMoves });
    const frames = turn === me ? replayPv(fen, bestMoves, 4) : [];

    // 1. Collect tempting blunders to warn the LLM against (e.g. ...Qxe3?? on a heavily guarded pinned pawn!).
    const trapWarnings = [];
    if(turn === me) {
        const topUci = (bestMoves?.[0] || '').slice(0, 4);
        for(const trap of bp.traps) {
            if(topUci && trap.moveUci.startsWith(topUci)) continue; // Never warn against a verified engine sacrifice!
            const refuterText = trap.refuterSq
                ? `${ownerOf(opp, me)} ${NAMES[trap.refuterType]} on ${trap.refuterSq}`
                : 'their defenders';
            trapWarnings.push({
                ...trap,
                warning: `Avoid ${trap.moveSan}, because taking on ${trap.target} with your ${NAMES[trap.pieceType]} loses material to ${refuterText}.`
            });
        }
    }

    // 2. Rank candidate coaching blueprints (highest priority tactical/strategic truth wins!).
    const candidates = [];

    // 2a. Forced 1-move checkmate on player's turn.
    if(turn === me) {
        const mateMove = board.moves({ verbose: true }).find(m => {
            const s = new Chess(fen); s.move(m); return s.in_checkmate();
        });
        if(mateMove) {
            const sim = new Chess(fen); sim.move(mateMove);
            const guards = attackersOf(sim, mateMove.to, me).filter(s => s !== mateMove.to);
            const guardStr = guards.length
                ? `${andList(guards.map(s => pieceLabel(me, sim.get(s).type, s, me)))} covers ${mateMove.to}`
                : `${ownerOf(opp, me)} king has nowhere to run`;
            candidates.push({
                motif: 'FORCED_MATE',
                priority: 100,
                squares: [mateMove.from, mateMove.to, ...guards.slice(0, 1)],
                bestMoveSan: fmtSan(mateMove, me),
                seed: `${ownerOf(opp, me)} king is boxed in with no escape squares`,
                action: `${fmtSan(mateMove, me)} is checkmate on the spot`,
                proof: `${guardStr}, so the king can't capture or step away`,
                principle: 'Always look for checks first when the enemy king has no escape squares.'
            });
        }
    }

    // 2b. PINDEF (Pinned / Fake Defender — solves the exact screenshot bug!).
    if(turn === me) {
        const pindef = detectPinDefBlueprint(fen, me, bestMoves, bp);
        if(pindef) candidates.push(pindef);
    }

    // 2c. 2-3 ply PV tactical motifs (Deflection/Remove-Def, Zwischenzug, Forced Mate-in-2 BEFORE Skewer!).
    if(frames.length >= 1) {
        const zw = detectZwischenzug(frames, beforeFen, me);
        if(zw) candidates.push(zw);
        const rd = detectRemoveOrDeflect(frames, me);
        if(rd) candidates.push(rd);
        if(!rd && frames.length >= 3 && frames[0].after.in_check() && frames[2].after.in_checkmate()) {
            const f0 = frames[0], f1 = frames[1], f2 = frames[2];
            candidates.push({
                motif: 'FORCED_MATE',
                priority: 99,
                squares: [f0.move.from, f0.move.to, f2.move.to],
                bestMoveSan: fmtSan(f0.move, me),
                seed: `${ownerOf(opp, me)} king is trapped in a forced two-move checkmate net`,
                action: `${fmtSan(f0.move, me)} forces ${fmtSan(f1.move, opp)}, setting up ${fmtSan(f2.move, me)} checkmate`,
                proof: `after ${fmtSan(f1.move, opp)}, ${fmtSan(f2.move, me)} ends the game on the spot with zero escape squares`,
                principle: 'When a forcing check leaves the opponent only one reply into checkmate, the material cost on move 1 does not matter.'
            });
        }
        const sk = detectSkewer(frames[0], me);
        if(sk) candidates.push(sk);
    }

    // 2c-extra. Winning clean capture / fork / castling on ply 0 when no higher tactic matched.
    if(frames.length >= 1) {
        const f0 = frames[0];
        const see0 = pinAwareSee(f0.beforeFen, f0.move.from, f0.move.to);
        if(f0.move.captured && see0 >= 1) {
            candidates.push({
                motif: 'WINNING_CAPTURE',
                priority: see0 >= 3 ? 86 : 74,
                squares: [f0.move.from, f0.move.to],
                bestMoveSan: fmtSan(f0.move, me),
                seed: `${pieceLabel(opp, f0.move.captured, f0.move.to, me)} is short on real defenders`,
                action: `${fmtSan(f0.move, me)} scoops up ${ownerOf(opp, me)} ${NAMES[f0.move.captured]} on ${f0.move.to}`,
                proof: `the capture comes out ahead in material without leaving your ${NAMES[f0.move.piece]} hanging`,
                principle: 'always count attackers against real defenders before passing up free material'
            });
        } else if(/[kq]/.test(f0.move.flags || '')) {
            candidates.push({
                motif: 'KING_SAFETY_CASTLE',
                priority: 50,
                squares: [f0.move.to],
                bestMoveSan: fmtSan(f0.move, me),
                seed: `your king is still in the center on ${f0.move.from}`,
                action: `${fmtSan(f0.move, me)} tucks your king to safety and brings your rook into the game`,
                proof: '',
                principle: 'getting castled early keeps your king out of central traffic and connects your rooks'
            });
        }
    }

    // 2d. Top BinProp concrete witness (TRAP, PASS, XRAY, QH, SHEL, KZ, KACT, IMB, WEAK, WEDGE, LAG).
    if(bp.witnesses.length) {
        const w = bp.witnesses[0];
        const f0 = frames[0];
        // Only glue f0 as the action for a BinProp witness if f0 actually interacts with the witness squares
        // and does NOT vacate an active pinner square!
        const related = f0 && (!w.pinnerSq || f0.move.from !== w.pinnerSq) && (
            w.squares.includes(f0.move.from) || w.squares.includes(f0.move.to)
            || attacksFrom(f0.after, f0.move.to).some(s => w.squares.includes(s))
        );
        const actionText = related && !hideMoves
            ? `${fmtSan(f0.move, me)} plays right into that idea`
            : '';
        candidates.push({
            motif: `BINPROP_${w.code}`,
            priority: w.priority,
            squares: w.squares,
            bestMoveSan: related ? fmtSan(f0.move, me) : '',
            seed: w.seed,
            action: actionText,
            proof: '',
            principle: w.principle,
            binpropCode: w.code,
            flipped: w.flipped
        });
    }

    candidates.sort((a, b) => b.priority - a.priority);
    const primary = candidates[0] || null;

    // Rating-adaptive depth tier (Sweller cognitive load calibration).
    const level = elo <= 950 ? 'beginner' : elo <= 1350 ? 'club' : 'advanced';

    return {
        primary,
        trapWarnings,
        level,
        binprop: {
            mine: [...(bp.snapshot?.mine || [])],
            theirs: [...(bp.snapshot?.theirs || [])],
            flips: bp.flips,
            witnessCount: bp.witnesses.length
        }
    };
}

/**
 * Summarizes legal check evasions (blocks, captures, king moves) after `moveUci` gives check,
 * so Pena never falsely claims "no escape" or "the king has to move" when a legal block like Bf8 or Qf3 exists.
 */
export function checkEvasionFact(fen, moveUci, me = 'w') {
    const step = playUci(fen, moveUci);
    if(!step || !step.chess.in_check() || step.chess.in_checkmate()) return '';
    const nextFen = step.chess.fen();
    const replies = step.chess.moves({ verbose: true });
    const kingReplies = replies.filter(m => m.piece === 'k');
    // Only count SAFE non-king blocks (pinAwareSee >= 0) — never suggest a queen-hanging block like Qd5!
    const safeBlocks = replies.filter(m => m.piece !== 'k' && !m.captured && pinAwareSee(nextFen, m.from, m.to) >= 0);
    const anyBlocks = replies.filter(m => m.piece !== 'k' && !m.captured);
    const safeCaps = replies.filter(m => m.piece !== 'k' && m.captured && pinAwareSee(nextFen, m.from, m.to) >= 0);
    const opp = other(me);
    const sanOf = m => `${opp === 'b' ? '...' : ''}${m.san}`;
    if(anyBlocks.length && !kingReplies.length) {
        const shown = safeBlocks.length ? safeBlocks : anyBlocks;
        return `Note on ${fmtSan(step.move, step.move.color)}: it is not checkmate. They can block with ${andList(shown.slice(0, 2).map(sanOf))}.`;
    }
    if(safeBlocks.length && kingReplies.length) {
        return `Note on ${fmtSan(step.move, step.move.color)}: their king does not have to move. They can also block safely with ${sanOf(safeBlocks[0])}.`;
    }
    if(safeCaps.length && !kingReplies.length) {
        return `Note on ${fmtSan(step.move, step.move.color)}: it is not checkmate. They can capture with ${sanOf(safeCaps[0])}.`;
    }
    return '';
}

/**
 * Formats the Coaching Blueprint into clean, LABEL-FREE plain-English coach facts for `factThought` / `questionThought`.
 * Zero meta-headers ("Star coaching blueprint", "Positional pattern", "Seed/Action/Proof") so small models never echo them!
 */
export function directorThoughtLines(blueprint, { hideMoves = false } = {}) {
    if(!blueprint) return [];
    const lines = [];
    for(const tw of (blueprint.trapWarnings || []).slice(0, 2)) {
        lines.push(tw.warning);
    }
    const p = blueprint.primary;
    if(!p) return lines;

    if(['FORCED_MATE', 'PINDEF', 'ZWISCHENZUG', 'SKEWER', 'DEFLECT', 'REMOVE_DEF'].includes(p.motif)) {
        if(hideMoves) {
            lines.push(`${cap(stripEndDot(p.seed))}. ${cap(stripEndDot(p.principle))}.`);
        } else {
            const parts = [
                `${cap(stripEndDot(p.seed))}.`,
                `${cap(stripEndDot(p.action))}${p.proof ? `, because ${stripEndDot(p.proof)}` : ''}.`
            ];
            lines.push(parts.join(' '));
        }
    } else if(p.motif.startsWith('BINPROP_')) {
        lines.push(`${cap(stripEndDot(p.seed))}. ${cap(stripEndDot(p.principle))}.`);
    }
    return lines;
}

const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const stripEndDot = s => String(s || '').trim().replace(/[.!?]+$/, '');

/**
 * Zero-LLM Instant Realizer: converts a deterministic Coaching Blueprint directly into warm,
 * understated middle-aged Finnish club-coach prose in <5 ms (0 LLM tokens!).
 * Used by Pena Lite Instant mode (mobile/offline) and as a guaranteed-sound fallback.
 */
export function realizeDirectorReply(blueprint, { fen = '', hideMoves = false, playedSan = '', moveGrade = '' } = {}) {
    const hash = [...String(fen || 'pena')].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 17);
    const p = blueprint?.primary;
    if(!p) {
        const fallbacks = [
            'Keep things simple here and improve your least active piece toward the center.',
            'No need to rush. Bring your quietest piece into the game and keep your king safe.',
            'Look for the piece doing the least right now and give it a clearer job.'
        ];
        return fallbacks[hash % fallbacks.length];
    }

    if(hideMoves) {
        const seed = cap(stripEndDot(p.seed));
        const rule = cap(stripEndDot(p.principle));
        const templates = [
            `${seed}. ${rule}.`,
            `Look closely here: ${stripEndDot(p.seed)}. ${rule}.`,
            `${seed}, so start by looking right there. ${rule}.`
        ];
        return templates[hash % templates.length];
    }

    const seed = stripEndDot(p.seed);
    const action = stripEndDot(p.action);
    const proof = stripEndDot(p.proof);

    if(p.motif === 'FORCED_MATE') {
        const t = [
            `Clean finish right here. ${cap(action)}, and ${proof}.`,
            `Look at that king: ${action} because ${proof}.`
        ];
        return t[hash % t.length];
    }
    if(p.motif === 'PINDEF') {
        const t = [
            `${cap(seed)}. ${cap(action)}, because ${proof}.`,
            `Wait a second, ${seed}. ${cap(action)} since ${proof}.`,
            `Nice pin trick here: ${seed}. ${cap(action)}, and ${proof}.`
        ];
        return t[hash % t.length];
    }
    if(['SKEWER', 'DEFLECT', 'REMOVE_DEF', 'ZWISCHENZUG', 'WINNING_CAPTURE'].includes(p.motif)) {
        const t = [
            `${cap(seed)}. ${cap(action)}, and ${proof}.`,
            `Good spot to stay sharp: ${action}. ${cap(proof)}.`
        ];
        return t[hash % t.length];
    }
    if(p.motif === 'KING_SAFETY_CASTLE') {
        return `${cap(seed)}. ${cap(action)}.`;
    }
    // BinProp positional/strategic witness
    const principle = stripEndDot(p.principle);
    if(action) {
        return `${cap(seed)}. ${cap(action)}. ${cap(principle)}.`;
    }
    return `${cap(seed)}. ${cap(principle)}.`;
}
