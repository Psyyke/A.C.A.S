// Live Stockfish Causal "Why?" & Counter-Probe Engine for Pena Next-Gen Coach.
// Grounded mathematically in live Stockfish MultiPV (when an engine adapter is provided)
// and deterministic Chess + pinAwareSee + 2-ply tactical minimax fallback (when offline/minimal).
//
// Core invariants:
//   1. Never praise a move whose verified eval loss <= -120 cp or that drops material/mate.
//   2. Every refutation, counterfactual, and null-move threat is replayed on a real Chess board.
//   3. Ray/blocker geometry is computed deterministically (`verifyRayBlocker`) — impossible to invent fake blockers.
//   4. When the user asks about a specific piece/square, exact mobility, safety, and positional role facts are returned.
import { Chess } from '../../libraries/chessjs/chess.js';
import { effectiveDefenders, pinAwareSee, relativePins as rawRelativePins } from '../binprop-chess.js';
import { binPropWitnesses } from '../binprop-witnesses.js';
import { NAMES, SIDE, VALUE, allSquares, andList, attackersOf, attacksFrom, fr, sq } from '../thought-questions.js';
import { withTurn } from './factsheet.js';
import { findPlayedMove, parseQuestionMove } from './questions.js';
import { extractAskedMove } from './why-engine.js';
import { normalizeSpokenChessInput } from './speech-normalize.js';
import { isExplicitRayCheckQuestion } from './dialogue-state.js';

const other = c => (c === 'w' ? 'b' : 'w');
const ownerOf = (color, me) => (color === me ? 'your' : 'their');
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
const fmtSan = (san, color) => {
    const clean = String(san || '').replace(/^\.+/, '');
    return color === 'b' ? `...${clean}` : clean;
};

const CP_VALUE = Object.freeze({ p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 });
const PIECE_SAN_LETTER = Object.freeze({ p: '', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' });
const CENTER_SQS = new Set(['d4', 'e4', 'd5', 'e5']);
const EXTENDED_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);

/**
 * Shared pin invariant across ALL of causal-why.js:
 * A pawn along the SAME FILE as the slider (`pinner[0] === pinned[0] && pinned[0] === behind[0]`)
 * is NEVER a pin unless that pawn currently has a real off-file diagonal capture (or is a pinned
 * diagonal defender of an attacked friendly piece/pawn off the file). Forward pushes stay on the
 * file, so e.g. Qa5 staring at a2 -> Ra1 is NOT a pin.
 */
function isBogusFileAlignedPawnPin(fenOrBoard, pin, pinnedColor = null) {
    if (!pin || pin.pinnedType !== 'p') return false;
    if (!pin.pinner || !pin.pinned || !pin.behind) return false;
    if (!(pin.pinner[0] === pin.pinned[0] && pin.pinned[0] === pin.behind[0])) return false;
    const board = typeof fenOrBoard === 'string' ? safeBoard(fenOrBoard) : fenOrBoard;
    if (!board) return true;
    const occPinned = board.get(pin.pinned);
    const col = pinnedColor || occPinned?.color;
    if (!col) return true;
    const opp = other(col);
    const diagSqs = attacksFrom(board, pin.pinned);
    const hasRealOffFileDuty = diagSqs.some(s => {
        const occ = board.get(s);
        if (!occ) return false;
        // Real diagonal capture of an enemy piece off the file right now
        if (occ.color === opp) return true;
        // Or pinned diagonal defender of an attacked friendly piece/pawn (e.g. e3 guarding attacked d4/f4 against Re8->Qe2)
        if (occ.color === col && attackersOf(board, s, opp).length > 0) return true;
        return false;
    });
    if (hasRealOffFileDuty) return false;
    const turnBoard = board.turn() === col ? board : safeBoard(withTurn(board.fen(), col));
    if (turnBoard && turnBoard.moves({ square: pin.pinned, verbose: true }).some(m => m.flags && m.flags.includes('e'))) {
        return false;
    }
    return true;
}

function relativePins(fen, color) {
    const pins = rawRelativePins(fen, color);
    if (!pins.length) return pins;
    const board = safeBoard(fen);
    if (!board) return pins;
    return pins.filter(p => !isBogusFileAlignedPawnPin(board, p, color));
}

/**
 * Deterministic passed-pawn check: true iff `square` holds a `color` pawn with NO enemy pawns
 * strictly ahead of it on the same or adjacent files.
 */
export function isPassedPawn(board, square, color = null) {
    if (!board || !square || !/^[a-h][1-8]$/.test(square)) return false;
    const p = board.get(square);
    if (!p || p.type !== 'p') return false;
    const col = color || p.color;
    if (p.color !== col) return false;
    const opp = other(col);
    const [fIdx, rIdx] = fr(square);
    for (const df of [-1, 0, 1]) {
        const nf = fIdx + df;
        if (nf < 0 || nf > 7) continue;
        for (let r = (col === 'w' ? rIdx + 1 : 0); r < (col === 'w' ? 8 : rIdx); r++) {
            const occ = board.get(sq(nf, r));
            if (occ && occ.color === opp && occ.type === 'p') return false;
        }
    }
    return true;
}

function hasBackRankFlightSquare(board, kingSq, kingColor) {
    if (!board || !kingSq) return false;
    const opp = other(kingColor);
    const [kf, kr] = fr(kingSq);
    const stepY = kingColor === 'w' ? 1 : -1;
    const ny = kr + stepY;
    if (ny < 0 || ny > 7) return false;
    for (const df of [-1, 0, 1]) {
        const nx = kf + df;
        if (nx < 0 || nx > 7) continue;
        const s = sq(nx, ny);
        if (!board.get(s) && attackersOf(board, s, opp).length === 0) {
            return true;
        }
    }
    return false;
}

function wingLabelForFile(fileChar = '') {
    if ('fgh'.includes(fileChar)) return 'kingside';
    if ('abc'.includes(fileChar)) return 'queenside';
    return 'central';
}

function findRookBehindPawnOnFile(board, pawnSq, color) {
    if (!board || !pawnSq) return null;
    const [fIdx, rIdx] = fr(pawnSq);
    const step = color === 'w' ? -1 : 1;
    for (let r = rIdx + step; r >= 0 && r < 8; r += step) {
        const s = sq(fIdx, r);
        const occ = board.get(s);
        if (!occ) continue;
        if (occ.color === color && occ.type === 'r') return s;
        return null;
    }
    return null;
}

function findPawnAheadOfRookOnFile(board, rookSq, color) {
    if (!board || !rookSq) return null;
    const [fIdx, rIdx] = fr(rookSq);
    const step = color === 'w' ? 1 : -1;
    for (let r = rIdx + step; r >= 0 && r < 8; r += step) {
        const s = sq(fIdx, r);
        const occ = board.get(s);
        if (!occ) continue;
        if (occ.color === color && occ.type === 'p') return s;
        return null;
    }
    return null;
}

/**
 * Deterministic, zero-hallucination 4-8 word reason for a candidate/best move on `fen`.
 * Inspects the actual board BEFORE and AFTER `moveObj`; NEVER invents non-existent attacks or pins.
 */
export function describeVerifiedMoveReason(fen, moveObj, color = null) {
    const before = safeBoard(fen);
    if (!before || !moveObj) return '';

    let move = null;
    let step = null;
    if (typeof moveObj === 'string') {
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveObj)) {
            step = playUci(fen, moveObj);
            move = step?.move || null;
        } else {
            const clone = safeBoard(fen);
            move = clone ? tryPlaySanOnBoard(clone, moveObj) : null;
            if (move) step = { chess: clone, move, fen: clone.fen() };
        }
    } else if (moveObj.from && moveObj.to) {
        const uci = moveObj.from + moveObj.to + (moveObj.promotion || '');
        step = playUci(fen, uci);
        move = step?.move || moveObj;
    }
    if (!step || !move) return '';

    const after = step.chess;
    const afterFen = step.fen;
    const col = color || move.color || before.turn();
    const opp = other(col);
    const exactCap = exactCapturedType(before, move);
    const see = pinAwareSee(fen, move.from, move.to);

    // 1. Checkmate
    if (after.in_checkmate()) {
        return isSmotheredMate(after, move)
            ? 'delivers a classic smothered mate'
            : 'delivers immediate checkmate';
    }

    // 1b. En passant capture (with optional fork!)
    if (move.flags && move.flags.includes('e')) {
        const ep = describeEnPassantMove(fen, move, col);
        if (ep?.reason) return ep.reason;
    }

    // 2. Real fork on valuable enemy pieces (including triple/family forks)
    const fork = detectMoveFork(after, move, col);
    if (fork) {
        return `forks ${formatForkTargetsText(fork, 'the')}`;
    }

    // 2b. Real skewer (slider attacking front K/Q/R exposing valuable enemy piece behind)
    const skewer = detectMoveSkewer(fen, move, col);
    if (skewer?.reason) {
        return skewer.reason;
    }

    // 2c. Real discovered attack (moving piece uncovers stationary friendly slider onto enemy Q/R, especially with check!)
    const discovered = detectMoveDiscoveredAttack(fen, move, col);
    if (discovered?.reason) {
        return discovered.reason;
    }

    // 2d. Real overloaded-defender tactic (capturing sq1 lures sole/critical defender away from sq2!)
    const overload = detectOverloadedDefender(fen, move, col);
    if (overload?.reason) {
        return overload.reason;
    }

    // Precompute origin threat & landing safety for accurate capture/retreat narration (Fix 4: never call a capture onto a defended square "to safety"!)
    const beforeAtksFrom = (move.piece !== 'p' && move.piece !== 'k') ? attackersOf(before, move.from, opp) : [];
    const threatenedBefore = beforeAtksFrom.length > 0 && (
        effectiveDefenders(fen, move.from, col).real.length === 0
        || beforeAtksFrom.some(asq => {
            const ap = before.get(asq);
            return ap && VALUE[ap.type] < VALUE[move.piece];
        })
    );
    const afterOppRecaps = after.moves({ verbose: true }).filter(m => m.to === move.to && m.captured);
    const landedOnDefendedSq = afterOppRecaps.length > 0 || attackersOf(after, move.to, opp).length > 0;
    const givesCheck = /[+#]$/.test(move.san || '');

    // 3. Check
    if (after.in_check()) {
        if (exactCap && threatenedBefore) {
            if (landedOnDefendedSq && see <= 0) {
                return `trades your attacked ${NAMES[move.piece]} on ${move.from} for their ${NAMES[exactCap]} on ${move.to} with check`;
            }
            if (see > 0) {
                return `wins their ${NAMES[exactCap]} on ${move.to} with check while escaping the attack on ${move.from}`;
            }
        }
        if (exactCap && see >= 0) {
            return `gives check and captures on ${move.to}`;
        }
        return 'gives check and seizes the initiative';
    }

    // 4. Castling
    if (/^O-O/.test(move.san || '')) {
        return 'gets the king safe and connects rooks';
    }

    // 4b. Pure King & Pawn endgame key-square / opposition king advance in front of passed pawn
    if (isKeySquareKingAdvance(before, move, col)) {
        return 'seizes the key squares and opposition in front of your passed pawn';
    }

    // 4c. Lone-king endgame opposition king move setting up forced mate-in-1 next turn (e.g. Kg6 -> forced Kg8 -> Rb8#)
    if (move.piece === 'k' && !after.in_check() && !after.in_stalemate()) {
        const oppHasLoneKing = allSquares().every(s => {
            const p = after.get(s);
            return !p || p.color !== opp || p.type === 'k';
        });
        if (oppHasLoneKing) {
            const oppReplies = after.moves({ verbose: true });
            if (oppReplies.length > 0) {
                const replyMates = [];
                let allLeadToMate1 = true;
                for (const r of oppReplies) {
                    const afterReply = playUci(afterFen, r.from + r.to + (r.promotion || ''));
                    if (!afterReply) {
                        allLeadToMate1 = false;
                        break;
                    }
                    const mateNext = afterReply.chess.moves({ verbose: true }).find(m => m.san.includes('#'));
                    if (!mateNext) {
                        allLeadToMate1 = false;
                        break;
                    }
                    replyMates.push({ replySan: r.san, mateSan: mateNext.san });
                }
                if (allLeadToMate1 && replyMates.length > 0) {
                    if (replyMates.length === 1) {
                        return `steps into opposition to force ${replyMates[0].replySan} and ${replyMates[0].mateSan}!`;
                    }
                    const sameMate = replyMates.every(x => x.mateSan === replyMates[0].mateSan);
                    return sameMate
                        ? `steps into opposition to force ${replyMates[0].mateSan} next move!`
                        : `steps into opposition to force ${replyMates[0].replySan} and ${replyMates[0].mateSan}!`;
                }
            }
        }
    }

    // 5. Stops immediate mate-in-1 threat (e.g. Kf1 / h3 / g3 in ct_06, or Rxc8 trading rooks to stop Rxc1#)
    if (!before.in_check()) {
        const beforeMate1 = findMateIn1(fen, opp);
        const afterMate1 = beforeMate1 ? findMateIn1(afterFen, opp) : null;
        if (beforeMate1 && !afterMate1) {
            const myKingSq = allSquares().find(s => before.get(s)?.type === 'k' && before.get(s).color === col);
            const homeRankLocal = col === 'w' ? '1' : '8';
            const isBackRankMate1 = Boolean(
                myKingSq
                && myKingSq[1] === homeRankLocal
                && beforeMate1.to[1] === homeRankLocal
                && (beforeMate1.piece === 'r' || beforeMate1.piece === 'q')
            );
            if (move.piece === 'k') {
                return isBackRankMate1 ? 'steps the king off the back-rank mate' : 'steps the king out of the checkmate threat';
            }
            if (isBackRankMate1 && exactCap && VALUE[exactCap] >= VALUE[move.piece] && see >= 0) {
                return exactCap === move.piece
                    ? `trades off their ${NAMES[exactCap]} on ${move.to} to stop the back-rank threat`
                    : `captures the ${NAMES[exactCap]} on ${move.to} to stop the back-rank threat`;
            }
            const kingOnWing = Boolean(myKingSq && ('fgh'.includes(myKingSq[0]) || 'abc'.includes(myKingSq[0])));
            const oppHasHeavy = allSquares().some(s => {
                const p = before.get(s);
                return p && p.color === opp && (p.type === 'r' || p.type === 'q');
            });
            if (
                move.piece === 'p'
                && isBackRankMate1
                && kingOnWing
                && oppHasHeavy
                && chebyshevDist(move.from, myKingSq) === 1
                && !hasBackRankFlightSquare(before, myKingSq, col)
                && hasBackRankFlightSquare(after, myKingSq, col)
            ) {
                return 'creates luft to stop back-rank mate';
            }
            return 'stops the immediate checkmate threat';
        }
    }

    // 5b. Attacked-piece capture onto a defended square OR equal-or-higher clean capture BEFORE "moves the piece to safety"
    // so trading rooks/minors (e.g. Rxc8 or Nxf8+ where Rh8 recaptures) NEVER says "moves/rescues the piece to safety"!
    if (exactCap && threatenedBefore) {
        if (landedOnDefendedSq && see <= 0) {
            return `trades your attacked ${NAMES[move.piece]} on ${move.from} for their ${NAMES[exactCap]} on ${move.to}${givesCheck ? ' with check' : ''}`;
        }
        if (see > 0) {
            return `wins their ${NAMES[exactCap]} on ${move.to}${givesCheck ? ' with check' : ''} while escaping the attack on ${move.from}`;
        }
    }
    if (exactCap && see >= 0 && VALUE[exactCap] >= VALUE[move.piece]) {
        if (VALUE[exactCap] === VALUE[move.piece] && (see === 0 || landedOnDefendedSq || effectiveDefenders(fen, move.to, opp).real.length > 0)) {
            return `trades off their ${NAMES[exactCap]} on ${move.to}`;
        }
        return `captures the ${NAMES[exactCap]} on ${move.to}`;
    }

    // 6. Escapes real attack on the moved piece itself (ONLY when the destination is genuinely safe!)
    if (move.piece !== 'p' && move.piece !== 'k' && !exactCap) {
        const safelyUnrecapturable = !landedOnDefendedSq
            || !afterOppRecaps.some(rm => pinAwareSee(afterFen, rm.from, move.to) >= 0);
        if (threatenedBefore && see >= 0 && safelyUnrecapturable) {
            return `moves the ${NAMES[move.piece]} to safety`;
        }
    }

    // 7. Defends a threatened friendly non-pawn piece (e.g. Qe7 defending Ne4 in Petrov ct_08)
    const afterHits = attacksFrom(after, move.to);
    const beforeHits = attacksFrom(before, move.from);
    if (move.piece !== 'p') {
        const savedFriendly = allSquares()
            .filter(s => s !== move.to && s !== move.from)
            .map(s => ({ s, p: before.get(s) }))
            .filter(({ s, p }) => {
                if (!p || p.color !== col || p.type === 'p' || p.type === 'k') return false;
                if (!afterHits.includes(s) || beforeHits.includes(s)) return false;
                const atks = attackersOf(before, s, opp);
                if (!atks.length) return false;
                const { real } = effectiveDefenders(fen, s, col);
                return real.length === 0 || atks.some(a => VALUE[before.get(a)?.type] < VALUE[p.type]);
            })
            .sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type])[0];
        if (savedFriendly) {
            // Check if move.to also sits on a line shielding the friendly king from an enemy slider
            const myKingSq = allSquares().find(s => after.get(s)?.type === 'k' && after.get(s).color === col);
            let shieldsKing = false;
            if (myKingSq && move.piece !== 'k') {
                const rayToK = verifyRayBlocker(fen, move.to, myKingSq);
                if (rayToK.collinear && rayToK.clear) {
                    const [mx, my] = fr(move.to);
                    const [kx, ky] = fr(myKingSq);
                    const sx = Math.sign(mx - kx);
                    const sy = Math.sign(my - ky);
                    for (let x = mx + sx, y = my + sy; x >= 0 && x < 8 && y >= 0 && y < 8; x += sx, y += sy) {
                        const s = sq(x, y);
                        const occ = before.get(s);
                        if (!occ) continue;
                        if (occ.color === opp && (occ.type === 'q' || (rayToK.direction === 'diagonal' ? occ.type === 'b' : occ.type === 'r'))) {
                            shieldsKing = true;
                        }
                        break;
                    }
                }
            }
            return shieldsKing
                ? `defends the ${NAMES[savedFriendly.p.type]} on ${savedFriendly.s} and shields the king`
                : `defends the ${NAMES[savedFriendly.p.type]} on ${savedFriendly.s}`;
        }

        // Also check defending a hanging friendly pawn (especially a king-shield pawn like Nc1 defending a2 against Qxa2+!)
        const myKingSqForPawn = allSquares().find(s => after.get(s)?.type === 'k' && after.get(s).color === col);
        const savedPawn = allSquares()
            .filter(s => s !== move.to && s !== move.from)
            .map(s => ({ s, p: before.get(s) }))
            .filter(({ s, p }) => {
                if (!p || p.color !== col || p.type !== 'p') return false;
                if (!afterHits.includes(s) || beforeHits.includes(s)) return false;
                const sqInfo = evaluateAttackedSquare(fen, s, col);
                return sqInfo.attackerCount > 0 && sqInfo.isHanging;
            })
            .sort((a, b) => {
                const aNearK = myKingSqForPawn && chebyshevDist(a.s, myKingSqForPawn) <= 1 ? 1 : 0;
                const bNearK = myKingSqForPawn && chebyshevDist(b.s, myKingSqForPawn) <= 1 ? 1 : 0;
                return (bNearK - aNearK)
                    || (evaluateAttackedSquare(fen, b.s, col).attackerCount - evaluateAttackedSquare(fen, a.s, col).attackerCount);
            })[0];
        if (savedPawn) {
            const nearKing = Boolean(myKingSqForPawn && chebyshevDist(savedPawn.s, myKingSqForPawn) <= 1);
            return nearKing
                ? `defends the ${savedPawn.s} pawn by the king`
                : `defends the pawn on ${savedPawn.s}`;
        }
    }

    // 8. Clean capture OR positional exchange sacrifice (Rxc3 capturing N/B where opponent recaptures)
    if (exactCap && see >= 0) {
        return `captures the ${NAMES[exactCap]} on ${move.to}`;
    }
    if (move.piece === 'r' && exactCap && (exactCap === 'n' || exactCap === 'b') && see < 0) {
        return `plays a positional exchange sacrifice on ${move.to} to damage their structure and seize active play`;
    }

    // 8b. Sets up an immediate checkmate-in-1 battery/threat (e.g. Qh5 threatening Qxh7#)
    if (!after.in_check() && ['q', 'r', 'b', 'n'].includes(move.piece)) {
        const mateThreatAfter = findMateIn1(afterFen, col);
        if (mateThreatAfter) {
            return `threatens immediate checkmate with ${mateThreatAfter.san}`;
        }
    }

    // 9. New real attack on a valuable enemy non-pawn piece (e.g. Bd5 hitting Ra8 in ct_05)
    //    When a move simultaneously attacks TWO valuable enemy pieces where one is pinned
    //    (e.g. Nd4 hitting Qe2 AND pinned Nf3), report BOTH targets and verify the pin-capture proof (e.g. Nxd4 -> Bxe2)!
    const newEnemyTargets = afterHits
        .filter(s => !beforeHits.includes(s))
        .map(s => ({ s, p: after.get(s) }))
        .filter(({ p }) => p && p.color === opp && p.type !== 'p' && p.type !== 'k')
        .sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type]);
    if (newEnemyTargets.length) {
        const oppPinsAfter = relativePins(afterFen, opp);
        if (newEnemyTargets.length >= 2 && oppPinsAfter.length) {
            const pinnedEntry = newEnemyTargets.find(t => oppPinsAfter.some(pin => pin.pinned === t.s));
            const otherEntry = pinnedEntry ? newEnemyTargets.find(t => t.s !== pinnedEntry.s) : null;
            if (pinnedEntry && otherEntry) {
                const pin = oppPinsAfter.find(p => p.pinned === pinnedEntry.s);
                let pinProofClause = '';
                if (pin) {
                    const oppCap = after.moves({ verbose: true }).find(
                        m => m.from === pin.pinned && m.to === move.to && m.captured
                    );
                    if (oppCap) {
                        const afterOppCap = playUci(afterFen, oppCap.from + oppCap.to + (oppCap.promotion || ''));
                        const pinnerCap = afterOppCap ? playUci(afterOppCap.fen, pin.pinner + pin.behind) : null;
                        if (pinnerCap) {
                            const seeWin = pinAwareSee(afterOppCap.fen, pin.pinner, pin.behind);
                            if (pin.isAbsolute || seeWin >= 1 || VALUE[pin.behindType] > VALUE[pin.pinnerType]) {
                                pinProofClause = ` (if ${oppCap.san}, ${pinnerCap.move.san} wins their ${NAMES[pin.behindType]})`;
                            }
                        }
                    }
                }
                return `attacks their ${NAMES[otherEntry.p.type]} on ${otherEntry.s} and piles onto their pinned ${NAMES[pinnedEntry.p.type]} on ${pinnedEntry.s}${pinProofClause}`;
            }
        }
        const top = newEnemyTargets[0];
        return `pressures the ${NAMES[top.p.type]} on ${top.s}`;
    }

    // 10. Unmasks a friendly rook on the departed file (e.g. Nb5 clearing c-file for Rc1 in ec_07)
    if (move.piece !== 'r' && move.piece !== 'k' && move.from[0] !== move.to[0]) {
        const depFile = move.from[0];
        const hasFriendlyRook = allSquares().some(s => s[0] === depFile && s !== move.from && before.get(s)?.type === 'r' && before.get(s).color === col);
        const hasFriendlyPawn = allSquares().some(s => s[0] === depFile && after.get(s)?.type === 'p' && after.get(s).color === col);
        if (hasFriendlyRook && !hasFriendlyPawn) {
            return `clears the ${depFile}-file for the rook`;
        }
    }

    // 11. Rook activation (Philidor 3rd/6th-rank cutoff, 7th rank, open/half-open file, or behind passed pawn)
    if (move.piece === 'r') {
        const stayedOnSameFile = move.from[0] === move.to[0];
        // Check pure R+P vs R Philidor 3rd/6th-rank cutoff before generic open-file phrasing
        const nonKingPcs = allSquares().map(s => after.get(s)).filter(p => p && p.type !== 'k');
        const ownRooksCnt = nonKingPcs.filter(p => p.color === col && p.type === 'r').length;
        const oppRooksCnt = nonKingPcs.filter(p => p.color === opp && p.type === 'r').length;
        const ownPawnsCnt = nonKingPcs.filter(p => p.color === col && p.type === 'p').length;
        const oppPawnsCnt = nonKingPcs.filter(p => p.color === opp && p.type === 'p').length;
        const relRank = col === 'w' ? Number(move.to[1]) : 9 - Number(move.to[1]);
        if (nonKingPcs.length === 3 && ownRooksCnt === 1 && oppRooksCnt === 1 && ownPawnsCnt === 0 && oppPawnsCnt === 1 && relRank === 3) {
            return `holds the ${move.to[1]}${move.to[1] === '3' ? 'rd' : 'th'} rank to cut off their king (Philidor defense)`;
        }
        const isPureRookAndPawnEndgame = nonKingPcs.length === 3 && ownRooksCnt === 1 && oppRooksCnt === 1 && (ownPawnsCnt + oppPawnsCnt) === 1;
        if (relRank === 7 && !isPureRookAndPawnEndgame) return 'invades the 7th rank actively';
        const aheadPawn = findPawnAheadOfRookOnFile(after, move.to, col);
        if (aheadPawn && isPassedPawn(after, aheadPawn, col)) {
            return `supports the passed ${aheadPawn} pawn from behind`;
        }
        const fileL = move.to[0];
        const ownP = allSquares().some(s => s[0] === fileL && after.get(s)?.type === 'p' && after.get(s).color === col);
        const oppP = allSquares().some(s => s[0] === fileL && after.get(s)?.type === 'p' && after.get(s).color === opp);
        if (!stayedOnSameFile) {
            if (!ownP && !oppP) return `claims the open ${fileL}-file`;
            if (!ownP && oppP) return `pressures the half-open ${fileL}-file`;
        } else {
            return `activates the rook along the ${fileL}-file to rank ${move.to[1]}`;
        }
        return `activates the rook along rank ${move.to[1]}`;
    }

    // 12. Developing a back-rank minor piece (e.g. Nf3 in ec_06) or planting a knight on a permanent outpost (e.g. Nd5 in ues_05)
    if (move.piece === 'n') {
        const outpost = detectKnightOutpost(fen, col, { fromSquare: move.from });
        if (outpost && outpost.outpostSq === move.to && outpost.supportedByPawn) {
            return outpost.reason;
        }
    }
    const homeRank = col === 'w' ? '1' : '8';
    if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === homeRank) {
        if (CENTER_SQS.has(move.to) || EXTENDED_CENTER.has(move.to)) {
            return `develops the ${NAMES[move.piece]} toward the center`;
        }
        return `develops the ${NAMES[move.piece]} off the back rank`;
    }

    // 13. Pawn moves (verified attacks, pawn breaks, luft, supporting attacked friendly pawns like f5 -> g4 in ct_01)
    if (move.piece === 'p') {
        const hitEnemyPawn = afterHits.find(s => {
            const p = after.get(s);
            return p && p.color === opp && p.type === 'p';
        });
        if (hitEnemyPawn) {
            return `challenges the ${hitEnemyPawn} pawn to open lines`;
        }
        // Check if pawn push genuinely creates luft in front of a boxed-in wing/castled back-rank king.
        // STRICT BACK-RANK LUFT CHECK: only emit when opponent actually threatens back-rank access
        // (enemy rook/queen on board AND player does NOT already have two connected rooks defending
        // the back rank with zero mate-in-1/2 threat!).
        const myKingSq = allSquares().find(s => before.get(s)?.type === 'k' && before.get(s).color === col);
        const kingOnWing = Boolean(myKingSq && ('fgh'.includes(myKingSq[0]) || 'abc'.includes(myKingSq[0])));
        const oppHasHeavy = allSquares().some(s => {
            const p = before.get(s);
            return p && p.color === opp && (p.type === 'r' || p.type === 'q');
        });
        if (
            myKingSq
            && myKingSq[1] === homeRank
            && kingOnWing
            && oppHasHeavy
            && chebyshevDist(move.from, myKingSq) === 1
            && !hasBackRankFlightSquare(before, myKingSq, col)
            && hasBackRankFlightSquare(after, myKingSq, col)
        ) {
            const homeRooks = allSquares().filter(s => {
                const p = before.get(s);
                return s[1] === homeRank && p && p.color === col && p.type === 'r';
            });
            const hasTwoConnectedHomeRooks = homeRooks.length >= 2
                && verifyRayBlocker(fen, homeRooks[0], homeRooks[1]).clear;
            const oppTurnFenForLuft = withTurn(fen, opp);
            const oppTurnBoardForLuft = safeBoard(oppTurnFenForLuft);
            const oppBackRankMateThreat = Boolean(
                findMateIn1(fen, opp)
                || (oppTurnBoardForLuft && !oppTurnBoardForLuft.in_check() && findForcedCheckMate(oppTurnFenForLuft, 2))
            );
            const oppCanReachHomeRank = Boolean(
                oppTurnBoardForLuft && !oppTurnBoardForLuft.in_check()
                && oppTurnBoardForLuft.moves({ verbose: true }).some(m => (m.piece === 'r' || m.piece === 'q') && m.to[1] === homeRank)
            );
            const hasOpenFileForOppHeavy = 'abcdefgh'.split('').some(fileCh => {
                const hasAnyPawnOnFile = allSquares().some(s => s[0] === fileCh && before.get(s)?.type === 'p');
                if (hasAnyPawnOnFile) return false;
                return true;
            });
            if (oppBackRankMateThreat || (!hasTwoConnectedHomeRooks && (oppCanReachHomeRank || hasOpenFileForOppHeavy))) {
                return 'creates luft to prevent back-rank mate';
            }
        }
        // Check if pawn push supports a friendly pawn (prioritizing one under enemy attack, e.g. f5 supporting g4 in ct_01!)
        const supportedPawns = afterHits
            .filter(s => {
                const p = after.get(s);
                return p && p.color === col && p.type === 'p';
            })
            .sort((a, b) => attackersOf(before, b, opp).length - attackersOf(before, a, opp).length);
        if (supportedPawns.length && attackersOf(before, supportedPawns[0], opp).length > 0) {
            return `supports the ${supportedPawns[0]} pawn and claims ${wingLabelForFile(move.to[0])} space`;
        }
        if (isPassedPawn(after, move.to, col)) {
            return `pushes the passed ${move.from[0]}-pawn forward`;
        }
        if (CENTER_SQS.has(move.to) || EXTENDED_CENTER.has(move.to)) {
            return 'claims solid central space';
        }
        if (supportedPawns.length) {
            return `reinforces the ${supportedPawns[0]} pawn solidly`;
        }
        if ('fgh'.includes(move.to[0]) && afterHits.length) {
            return `reinforces ${andList(afterHits)} and blunts kingside play`;
        }
        return `gains ${wingLabelForFile(move.to[0])} space without risking material`;
    }

    // 14. King stepping off a boxed-in back rank to gain an escape square (e.g. Kf1 gaining e2 in ct_06)
    if (move.piece === 'k' && move.from[1] === homeRank) {
        const forwardRank = col === 'w' ? '2' : '7';
        const offRankEscapes = (boardObj, kSq) => {
            const [kf, kr] = fr(kSq);
            const stepY = col === 'w' ? 1 : -1;
            const ny = kr + stepY;
            if (ny < 0 || ny > 7) return 0;
            let cnt = 0;
            for (const df of [-1, 0, 1]) {
                const nx = kf + df;
                if (nx < 0 || nx > 7) continue;
                const s = sq(nx, ny);
                const occ = boardObj.get(s);
                if (!occ || occ.color !== col) cnt++;
            }
            return cnt;
        };
        if (offRankEscapes(before, move.from) === 0 && offRankEscapes(after, move.to) > 0 && move.to[1] === homeRank) {
            return 'gives the king an escape off the back rank';
        }
        if (move.to[1] === forwardRank) {
            return 'brings the king off the back rank safely';
        }
    }

    // 15. Active centralization / general piece coordination
    if (CENTER_SQS.has(move.to) || EXTENDED_CENTER.has(move.to)) {
        return `places the ${NAMES[move.piece]} actively in the center`;
    }
    return 'keeps the pieces active and coordinated';
}

function safeBoard(fen) {
    if (!fen || typeof fen !== 'string') return null;
    try {
        const b = new Chess();
        return b.load(fen) ? b : null;
    } catch {
        return null;
    }
}

function playUci(fen, uci) {
    if (!fen || !uci || uci.length < 4) return null;
    const chess = safeBoard(fen);
    if (!chess) return null;
    try {
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        return move ? { chess, move, fen: chess.fen() } : null;
    } catch {
        return null;
    }
}

function replayPv(fen, pv = [], maxPlies = 6) {
    const frames = [];
    let cur = fen;
    for (const uci of (pv || []).slice(0, maxPlies)) {
        const before = safeBoard(cur);
        const step = playUci(cur, uci);
        if (!before || !step) break;
        frames.push({
            uci,
            move: step.move,
            beforeFen: cur,
            afterFen: step.fen,
            before,
            after: step.chess
        });
        cur = step.fen;
    }
    return frames;
}

function formatSanLine(fen, frames) {
    if (!frames.length) return '';
    let moveNum = Number(String(fen || '').split(' ')[5]) || 1;
    return frames.map((f, idx) => {
        const m = f.move;
        const prefix = m.color === 'w' ? `${moveNum}.` : (idx === 0 ? `${moveNum}...` : '');
        if (m.color === 'b') moveNum++;
        return prefix + m.san;
    }).join(' ');
}

function plainSanSeq(frames = [], maxPlies = 5) {
    return (frames || []).slice(0, maxPlies).map(f => f.move?.san || '').filter(Boolean).join(', ');
}

function exactCapturedType(beforeBoard, move) {
    if (!beforeBoard || !move) return null;
    if (move.flags && move.flags.includes('e')) return 'p';
    const victim = beforeBoard.get(move.to);
    if (victim && victim.color !== move.color) return victim.type;
    return move.captured || null;
}

function isDarkSquare(square) {
    const [f, r] = fr(square);
    return (f + r) % 2 === 0;
}

function chebyshevDist(a, b) {
    const [af, ar] = fr(a);
    const [bf, br] = fr(b);
    return Math.max(Math.abs(af - bf), Math.abs(ar - br));
}

function materialBalance(board, perspectiveColor) {
    let score = 0;
    for (const s of allSquares()) {
        const p = board.get(s);
        if (!p || p.type === 'k') continue;
        score += (p.color === perspectiveColor ? 1 : -1) * VALUE[p.type];
    }
    return score;
}

/**
 * Converts a UCI score object (`{ cp, mate }` or `{ evalCp, mate }`) to side-to-move centipawns.
 */
export function scoreToCp(score) {
    if (!score) return 0;
    const mate = score.mate ?? null;
    if (mate !== null && mate !== undefined) {
        return mate > 0 ? 10000 - Math.abs(mate) * 10 : -10000 + Math.abs(mate) * 10;
    }
    return Number(score.cp ?? score.evalCp ?? 0);
}

/**
 * Deterministic ray-geometry & blocker verification between `fromSq` and `toSq`.
 * Eliminates impossible claims like "rook on c1 is blocked from a8 by g4".
 */
export function verifyRayBlocker(fen, fromSq, toSq) {
    const board = safeBoard(fen);
    const validSq = s => typeof s === 'string' && /^[a-h][1-8]$/.test(s);
    if (!board || !validSq(fromSq) || !validSq(toSq)) {
        return {
            valid: false,
            fromSq: fromSq || '',
            toSq: toSq || '',
            collinear: false,
            direction: null,
            raySquares: [],
            blockers: [],
            clear: false,
            canSlide: false,
            pieceOnFrom: null,
            pieceOnTo: null,
            summary: 'Invalid board or square coordinates.'
        };
    }

    const pieceOnFrom = board.get(fromSq) || null;
    const pieceOnTo = board.get(toSq) || null;

    if (pieceOnFrom && pieceOnFrom.type === 'n') {
        return {
            valid: true,
            fromSq,
            toSq,
            isKnight: true,
            collinear: false,
            direction: null,
            raySquares: [],
            blockers: [],
            clear: true,
            canSlide: false,
            pieceOnFrom,
            pieceOnTo,
            summary: `A knight on ${fromSq} jumps in an L-shape and cannot be blocked along a straight ray.`
        };
    }

    if (fromSq === toSq) {
        return {
            valid: true,
            fromSq,
            toSq,
            collinear: false,
            direction: 'same',
            raySquares: [],
            blockers: [],
            clear: false,
            canSlide: false,
            pieceOnFrom,
            pieceOnTo,
            summary: `${fromSq} and ${toSq} are the same square.`
        };
    }

    const [fx, fy] = fr(fromSq);
    const [tx, ty] = fr(toSq);
    const dx = tx - fx;
    const dy = ty - fy;

    let direction = null;
    if (dx === 0) direction = 'file';
    else if (dy === 0) direction = 'rank';
    else if (Math.abs(dx) === Math.abs(dy)) direction = 'diagonal';

    if (!direction) {
        return {
            valid: true,
            fromSq,
            toSq,
            collinear: false,
            direction: null,
            raySquares: [],
            blockers: [],
            clear: false,
            canSlide: false,
            pieceOnFrom,
            pieceOnTo,
            summary: `${fromSq} and ${toSq} do not share a rank, file, or diagonal (no straight ray exists between them).`
        };
    }

    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const raySquares = [];
    const blockers = [];
    for (let x = fx + sx, y = fy + sy; x !== tx || y !== ty; x += sx, y += sy) {
        const s = sq(x, y);
        raySquares.push(s);
        const occ = board.get(s);
        if (occ) {
            blockers.push({
                square: s,
                type: occ.type,
                color: occ.color,
                label: `${SIDE[occ.color]} ${NAMES[occ.type]} on ${s}`
            });
        }
    }

    const canSlide = Boolean(
        pieceOnFrom && (
            pieceOnFrom.type === 'q' ||
            (pieceOnFrom.type === 'r' && (direction === 'file' || direction === 'rank')) ||
            (pieceOnFrom.type === 'b' && direction === 'diagonal')
        )
    );
    const clear = blockers.length === 0;
    const blockerList = blockers.map(b => `${NAMES[b.type]} on ${b.square}`).join(', ');
    const summary = clear
        ? `The ${direction} between ${fromSq} and ${toSq} is completely clear (zero blockers).`
        : `The ${direction} between ${fromSq} and ${toSq} is blocked by ${blockerList}.`;

    return {
        valid: true,
        fromSq,
        toSq,
        collinear: true,
        direction,
        raySquares,
        blockers,
        clear,
        canSlide,
        pieceOnFrom,
        pieceOnTo,
        summary
    };
}

// --- Offline Deterministic 2-Ply Tactical Minimax Fallback (no external engine needed) ---

function staticEvalCp(board) {
    const turn = board.turn();
    let score = 0;
    for (const s of allSquares()) {
        const p = board.get(s);
        if (!p) continue;
        const sign = p.color === turn ? 1 : -1;
        let val = CP_VALUE[p.type];
        if (p.type === 'n' || p.type === 'b') {
            if (CENTER_SQS.has(s)) val += 22;
            else if (EXTENDED_CENTER.has(s)) val += 10;
            const homeRank = p.color === 'w' ? '1' : '8';
            if (s[1] === homeRank) val -= 12;
        } else if (p.type === 'p') {
            const relRank = p.color === 'w' ? Number(s[1]) : 9 - Number(s[1]);
            if (CENTER_SQS.has(s)) val += 18;
            if (relRank >= 6) val += (relRank - 4) * 20;
        } else if (p.type === 'r') {
            const relRank = p.color === 'w' ? Number(s[1]) : 9 - Number(s[1]);
            if (relRank === 7) val += 25;
        }
        score += sign * val;
    }
    return score;
}

// Quiescence estimate from side-to-move's view on `board`: static eval plus best positive-SEE capture
// (discounting slightly if the side is in check or has multiple hanging pieces).
function leafEvalCp(board) {
    const base = staticEvalCp(board);
    const fen = board.fen();
    const moves = board.moves({ verbose: true });
    if (!moves.length) {
        return board.in_check() ? -9990 : 0;
    }
    let bestCapGain = 0;
    for (const m of moves) {
        if (!m.captured && !m.promotion) continue;
        const see = pinAwareSee(fen, m.from, m.to);
        const promoBonus = m.promotion ? (CP_VALUE[m.promotion] - 100) : 0;
        const gain = see * 100 + promoBonus;
        if (gain > bestCapGain) bestCapGain = gain;
    }
    // Check if side to move has a mate-in-1
    for (const m of moves) {
        if (!m.san.includes('#')) continue;
        return 9990;
    }
    // If side to move has a clearly winning capture, add ~85% of it (they can execute it right now).
    return base + Math.round(bestCapGain * 0.85);
}

/**
 * Deterministic 2-ply + capture-SEE fallback search returning `engine.lines`-compatible objects.
 * Fast (<15ms), zero external dependencies, catches hanging pieces, forks, mate-in-1, and bad trades.
 */
export function fallbackSearchLines(fen, { multipv = 3 } = {}) {
    const root = safeBoard(fen);
    if (!root) return [];
    const legal = root.moves({ verbose: true });
    if (!legal.length) return [];

    const scored = [];
    for (const m1 of legal) {
        const b1 = new Chess(fen);
        b1.move(m1);
        const uci1 = m1.from + m1.to + (m1.promotion || '');

        if (b1.in_checkmate()) {
            scored.push({ move: uci1, pv: [uci1], depth: 2, score: { cp: null, mate: 1 }, sortCp: 9990 });
            continue;
        }
        if (b1.in_stalemate() || b1.in_draw()) {
            scored.push({ move: uci1, pv: [uci1], depth: 2, score: { cp: 0, mate: null }, sortCp: 0 });
            continue;
        }

        const fen1 = b1.fen();
        const oppMoves = b1.moves({ verbose: true });

        // Fast-check if opponent has immediate checkmate
        const oppMate = oppMoves.find(m => m.san.includes('#'));
        if (oppMate) {
            const uci2 = oppMate.from + oppMate.to + (oppMate.promotion || '');
            scored.push({ move: uci1, pv: [uci1, uci2], depth: 2, score: { cp: null, mate: -1 }, sortCp: -9990 });
            continue;
        }

        // Exact forced Mate-in-2 check on checking moves with <= 6 opponent replies (catches Legal's Mate Bxf7+ Ke7 Nd5# in <2ms!)
        if (b1.in_check() && oppMoves.length > 0 && oppMoves.length <= 6) {
            let allRepliesMated = true;
            let sampleReplyUci = '';
            let sampleMateUci = '';
            for (const m2 of oppMoves) {
                const b2 = new Chess(fen1);
                b2.move(m2);
                const m3Mate = b2.moves({ verbose: true }).find(m => m.san.includes('#'));
                if (!m3Mate) {
                    allRepliesMated = false;
                    break;
                }
                if (!sampleReplyUci) {
                    sampleReplyUci = m2.from + m2.to + (m2.promotion || '');
                    sampleMateUci = m3Mate.from + m3Mate.to + (m3Mate.promotion || '');
                }
            }
            if (allRepliesMated && sampleReplyUci && sampleMateUci) {
                scored.push({
                    move: uci1,
                    pv: [uci1, sampleReplyUci, sampleMateUci],
                    depth: 3,
                    score: { cp: null, mate: 2 },
                    sortCp: 9980
                });
                continue;
            }
        }

        // Prioritize forcing opponent moves: captures, checks, promotions, and a cap of quiet moves
        const forcing = [];
        const quiet = [];
        for (const m2 of oppMoves) {
            if (m2.captured || m2.promotion || m2.san.includes('+')) forcing.push(m2);
            else quiet.push(m2);
        }
        // Sort captures by victim value desc, preferring lower-value capturing piece (e.g. fxe3 over Bxe3/Qxe3)
        forcing.sort((a, b) => ((VALUE[b.captured] || 0) - (VALUE[a.captured] || 0)) || ((VALUE[a.piece] || 0) - (VALUE[b.piece] || 0)));
        const toInspect = forcing.concat(quiet.slice(0, 4));

        let worstForRoot = Infinity;
        let bestReplyUci = '';
        let bestReplyPieceVal = Infinity;
        let bestReplyFollow = '';

        for (const m2 of toInspect) {
            const b2 = new Chess(fen1);
            b2.move(m2);
            const uci2 = m2.from + m2.to + (m2.promotion || '');
            let rootScore;
            if (b2.in_stalemate() || b2.in_draw()) {
                rootScore = 0;
            } else {
                rootScore = leafEvalCp(b2);
            }
            const m2Val = VALUE[m2.piece] || 0;
            if (rootScore < worstForRoot || (rootScore === worstForRoot && m2.captured && m2Val < bestReplyPieceVal)) {
                worstForRoot = rootScore;
                bestReplyUci = uci2;
                bestReplyPieceVal = m2Val;
                // Pick top response for ply 3 (best positive-SEE capture or check) for readable PV
                const fen2 = b2.fen();
                const r3 = b2.moves({ verbose: true })
                    .filter(m => m.captured || m.san.includes('+') || m.san.includes('#'))
                    .map(m => ({ m, g: m.san.includes('#') ? 999 : pinAwareSee(fen2, m.from, m.to) }))
                    .sort((a, b) => b.g - a.g)[0];
                bestReplyFollow = r3 && r3.g >= 1 ? (r3.m.from + r3.m.to + (r3.m.promotion || '')) : '';
            }
        }

        const cp = Number.isFinite(worstForRoot) ? Math.round(worstForRoot) : Math.round(-staticEvalCp(b1));
        const pv = [uci1, bestReplyUci, bestReplyFollow].filter(Boolean);
        scored.push({
            move: uci1,
            pv,
            depth: 2,
            score: { cp, mate: null },
            sortCp: cp
        });
    }

    scored.sort((a, b) => b.sortCp - a.sortCp);
    return scored.slice(0, Math.max(1, multipv)).map(({ sortCp, ...line }) => line);
}

/**
 * Classifies a move's true verdict with TWO HARD INVARIANTS:
 * 1. Never emits a positive verdict (`winning_tactic` / `strong` / `solid`) when
 *    `deltaCp <= -120` or when a verified refutation allows forced mate.
 * 2. Stockfish-Over-SEE: NEVER calls a move a blunder/mistake when Stockfish says
 *    `deltaCp >= -50` OR `evalAfterCp >= +120` OR forced mate for the mover (`mate >= 0`),
 *    even if static SEE is negative (that is literally what a tactical sacrifice is!).
 */
export function classifyMoveVerdict({
    deltaCp = 0,
    evalBeforeCp = 0,
    evalAfterCp = 0,
    beforeMate = null,
    afterMate = null,
    see = null,
    losesPiece = null,
    isBestMove = false,
    gapToSecondCp = 0,
    causesStalemate = false,
    allowsMateIn1 = false
} = {}) {
    // 0. Immediate deterministic catastrophes (allows mate-in-1 or throws away winning game into stalemate)
    if (allowsMateIn1) {
        const alreadyMatedIn1 = beforeMate !== null && beforeMate < 0 && Math.abs(beforeMate) <= 1;
        if (!alreadyMatedIn1) return 'blunder';
    }
    if (causesStalemate && (evalBeforeCp >= 100 || (beforeMate !== null && beforeMate > 0))) {
        return 'blunder';
    }

    // 1. Mate transitions
    if (afterMate !== null && afterMate < 0) {
        // Opponent has forced checkmate after our move!
        const alreadyMatedFaster = beforeMate !== null && beforeMate < 0 && Math.abs(beforeMate) <= Math.abs(afterMate);
        if (!alreadyMatedFaster) return 'blunder';
    }
    if (beforeMate !== null && beforeMate > 0 && !(afterMate !== null && afterMate >= 0) && evalAfterCp < 300) {
        return 'blunder';
    }
    if (afterMate !== null && afterMate >= 0) {
        // Player's move delivers immediate checkmate (0) or forces checkmate (afterMate > 0).
        // NEVER classify a forced-mate move as a blunder, mistake, or inaccuracy!
        if (isBestMove || afterMate === 0) return 'winning_tactic';
        if (beforeMate !== null && beforeMate > 0 && afterMate >= beforeMate) {
            return 'slower_mate';
        }
        return 'winning_tactic';
    }

    // 1b. Completely winning evaluation (+900 cp / +9.0+): NEVER label as 'blunder' or claim it doesn't work!
    if (evalAfterCp >= 900) {
        if (isBestMove || deltaCp > -120) return 'winning_tactic';
        return 'strong';
    }
    // 1c. Missed forced mate but still completely winning (+300 to +899 cp): inaccuracy, NEVER a blunder!
    if (beforeMate !== null && beforeMate > 0 && evalAfterCp >= 300) {
        return 'inaccuracy';
    }

    // 2. Trust Stockfish Over Static SEE for tactical sacrifices & strong/best moves
    const isSacrifice = (see !== null && see < 0) || Boolean(losesPiece);
    // Playing Stockfish's literal #1 best move can NEVER be an inaccuracy/mistake/blunder due to 1-ply depth horizon drift
    if (isBestMove) {
        if (gapToSecondCp >= 180 || (see !== null && see >= 2 && evalAfterCp >= 150) || (isSacrifice && evalAfterCp >= 150) || (afterMate !== null && afterMate >= 0)) {
            return 'winning_tactic';
        }
        return 'strong';
    }
    const sfApproves = deltaCp > -60 && ((deltaCp >= -50) || (evalAfterCp >= 120));
    if (sfApproves) {
        if (isSacrifice && (deltaCp >= -40 || evalAfterCp >= 150)) {
            return evalAfterCp >= 150 ? 'winning_tactic' : 'strong';
        }
        if (deltaCp >= -25 || evalAfterCp >= 150) return 'strong';
        return 'solid';
    }

    // 3. Hard centipawn & material-loss invariants (NEVER praise evalDrop >= 60 cp as solid or strong!)
    if (deltaCp <= -280) return 'blunder';
    if (evalAfterCp >= 120) {
        // Still clearly winning (+120 cp or better) and not a catastrophic throw: inaccuracy, never solid/strong or blunder
        return 'inaccuracy';
    }
    if (losesPiece && (losesPiece.points >= 3 || deltaCp <= -180)) {
        return deltaCp <= -240 || losesPiece.points >= 3 ? 'blunder' : 'mistake';
    }
    if (deltaCp <= -160) return 'mistake';
    if (deltaCp <= -110 && evalBeforeCp >= 100 && evalAfterCp <= 30) return 'mistake';
    if (deltaCp <= -60) return 'inaccuracy';

    // Hard safety net: never positive if deltaCp <= -60 or bad SEE + material loss
    if (deltaCp <= -60 || (see !== null && see <= -2 && deltaCp <= -60) || losesPiece) {
        return 'inaccuracy';
    }

    // 4. Positive / sound classifications
    if ((isBestMove && gapToSecondCp >= 180) || (isBestMove && see !== null && see >= 2 && evalAfterCp >= 150)) {
        return 'winning_tactic';
    }
    if (isBestMove || deltaCp >= -25) return 'strong';
    return 'solid';
}

// --- Tactical Motif & Concrete Refutation Extraction ---

/**
 * Fork-Capturable Guard: true iff on `afterChess`, the victim side can immediately capture
 * the forking piece on `moveTo` with SEE >= 0 (or with check winning/trading it cleanly).
 * A hanging piece (e.g. Qf6 immediately captured by Rxf6+) is NEVER a winning fork!
 */
function isForkPieceImmediatelyCapturable(afterChess, moveTo, moverColor, move = null) {
    if (!afterChess || !moveTo) return false;
    const victimColor = other(moverColor);
    const afterFen = afterChess.fen();
    const victimFen = afterChess.turn() === victimColor ? afterFen : withTurn(afterFen, victimColor);
    const victimBoard = safeBoard(victimFen);
    if (!victimBoard) return false;
    const movedPiece = victimBoard.get(moveTo);
    if (!movedPiece) return false;
    const movedVal = VALUE[movedPiece.type] || 0;
    const capturedVal = move?.captured ? (VALUE[move.captured] || 0) : 0;
    // If the forking move already captured an equal-or-higher value piece (e.g. Nxe6 capturing Be6 while
    // forking Qd8 and Rf8), it already paid for itself and is NOT a hanging blunder.
    if (capturedVal >= movedVal && movedVal > 0) return false;
    let caps = [];
    try {
        caps = victimBoard.moves({ verbose: true }).filter(m => m.to === moveTo && m.captured);
    } catch {
        return false;
    }
    if (!caps.length) return false;
    return caps.some(cap => {
        const capSee = pinAwareSee(victimFen, cap.from, moveTo);
        if (capSee > capturedVal) return true;
        if (capturedVal === 0 && capSee >= 0) return true;
        if (cap.san && (cap.san.includes('#') || (cap.san.includes('+') && movedVal > capturedVal && movedVal >= (VALUE[cap.piece] || 0)))) {
            return true;
        }
        return false;
    });
}

/**
 * Deterministic Fork Detector: after `move` by `moverColor` is played onto `afterChess`,
 * checks all enemy pieces (K, Q, R, B, N) attacked from `move.to`.
 * Returns a structured fork descriptor when `move.to` attacks >= 2 valuable enemy pieces
 * (K + Q/R/B/N, >= 2 heavy/higher-value pieces, or >= 2 undefended pieces) AND the forking
 * piece is NOT immediately capturable with SEE >= 0, or `null`.
 */
export function detectMoveFork(afterChess, move, moverColor = null) {
    if (!afterChess || !move || !move.to) return null;
    const col = moverColor || move.color;
    if (isForkPieceImmediatelyCapturable(afterChess, move.to, col, move)) return null;
    const victimColor = other(col);
    const fen = afterChess.fen();
    const hits = [];

    for (const t of attacksFrom(afterChess, move.to)) {
        const p = afterChess.get(t);
        if (!p || p.color !== victimColor || p.type === 'p') continue;
        const undefended = p.type !== 'k' && evaluateAttackedSquare(fen, t, victimColor).isUndefended;
        const val = p.type === 'k' ? 100 : VALUE[p.type];
        const valuable = p.type === 'k'
            || VALUE[p.type] >= 5
            || VALUE[p.type] > VALUE[move.piece]
            || (VALUE[p.type] >= 3 && undefended);
        if (valuable) {
            hits.push({ square: t, type: p.type, value: val, undefended });
        }
    }

    if (hits.length < 2) return null;
    hits.sort((a, b) => b.value - a.value || Number(b.undefended) - Number(a.undefended));

    const t1 = hits[0];
    const t2 = hits[1];
    const t3 = hits.length >= 3 ? hits[2] : null;
    // Require genuine double-threat value: K + any piece, two heavy/higher-value targets, or at least one heavy/undefended pair
    const isRoyalFork = t1.type === 'k' && t2.value >= 3;
    const isFamilyFork = Boolean(t3 && t1.type === 'k' && t2.value >= 5 && t3.value >= 5);
    const twoHeavyOrHigher = (t1.value >= 5 || t1.value > VALUE[move.piece]) && (t2.value >= 5 || t2.value > VALUE[move.piece]);
    const twoUndefended = t1.undefended && t2.undefended && t1.value >= 3 && t2.value >= 3;
    const heavyPlusUndefended = t1.value >= 5 && t2.undefended && t2.value >= 3;

    if (!isRoyalFork && !twoHeavyOrHigher && !twoUndefended && !heavyPlusUndefended) {
        return null;
    }

    const wonPiece = t1.type === 'k' ? t2 : (t2.undefended ? t2 : t1);
    return {
        moverSquare: move.to,
        moverPiece: move.piece,
        moverColor: col,
        moveSan: move.san,
        targets: hits,
        primaryTarget: t1,
        secondaryTarget: t2,
        tertiaryTarget: t3,
        wonPiece,
        isRoyalFork,
        isFamilyFork
    };
}

function formatForkTargetsText(fork, ownerPrefix) {
    const t1 = fork.primaryTarget;
    const t2 = fork.secondaryTarget;
    const t3 = fork.tertiaryTarget || (Array.isArray(fork.targets) && fork.targets.length >= 3 ? fork.targets[2] : null);
    if (t3) {
        return `${ownerPrefix} ${NAMES[t1.type]} on ${t1.square}, ${NAMES[t2.type]} on ${t2.square}, and ${NAMES[t3.type]} on ${t3.square}`;
    }
    return `${ownerPrefix} ${NAMES[t1.type]} on ${t1.square} and ${NAMES[t2.type]} on ${t2.square}`;
}

function formatForkSummary(fork, playerColor, { asRefutation = false, isThreat = false } = {}) {
    if (!fork) return '';
    const victimColor = other(fork.moverColor);
    const victimOwner = ownerOf(victimColor, playerColor);
    const t1 = fork.primaryTarget;
    const t2 = fork.secondaryTarget;
    const cleanSan = String(fork.moveSan || '').replace(/^\.+/, '');
    const targetsText = formatForkTargetsText(fork, victimOwner);
    const winClause = fork.isRoyalFork
        ? `, winning ${victimOwner === 'your' ? 'your' : 'the'} ${NAMES[t2.type]}`
        : (t1.undefended || t2.undefended ? ', winning material' : '');
    if (asRefutation) {
        const verb = isThreat ? 'threatens' : 'plays';
        return `${SIDE[fork.moverColor]} ${verb} ${cleanSan}, forking ${targetsText}${winClause}.`;
    }
    return `${cleanSan} forks ${targetsText}${winClause}.`;
}

/**
 * Deterministic Skewer Detector: plays `moveObj` on a cloned board from `fen` and,
 * if the moved piece is a slider (`r`, `b`, `q`), scans every ray from `move.to` for
 * an enemy front piece (`k`, `q`, or `r`) forced off the line to expose a valuable
 * enemy piece (`q`, `r`, or undefended `b`/`n`) directly behind it on the same ray.
 */
export function detectMoveSkewer(fen, moveObj, playerColor = null) {
    const before = safeBoard(fen);
    if (!before || !moveObj) return null;

    let step = null;
    let move = null;
    if (typeof moveObj === 'string') {
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveObj)) {
            step = playUci(fen, moveObj);
            move = step?.move || null;
        } else {
            const clone = safeBoard(fen);
            move = clone ? tryPlaySanOnBoard(clone, moveObj) : null;
            if (move) step = { chess: clone, move, fen: clone.fen() };
        }
    } else if (moveObj.from && moveObj.to) {
        const uci = moveObj.from + moveObj.to + (moveObj.promotion || '');
        step = playUci(fen, uci);
        move = step?.move || null;
    }
    if (!step || !move || !['r', 'b', 'q'].includes(move.piece)) return null;

    const col = move.color || before.turn();
    const me = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : col);
    const opp = other(col);

    // Reject blunders where the slider is immediately captured at a loss (e.g. Rd6+?? -> Kxd6)
    const moveSee = pinAwareSee(fen, move.from, move.to);
    if (moveSee < 0) return null;

    const after = step.chess;
    const afterFen = step.fen;
    const [tx, ty] = fr(move.to);
    const dirs = move.piece === 'r'
        ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
        : move.piece === 'b'
            ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
            : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

    let best = null;
    for (const [df, dr] of dirs) {
        let frontSq = null;
        let frontPiece = null;
        let behindSq = null;
        let behindPiece = null;

        for (let x = tx + df, y = ty + dr; x >= 0 && x < 8 && y >= 0 && y < 8; x += df, y += dr) {
            const s = sq(x, y);
            const occ = after.get(s);
            if (!occ) continue;
            if (!frontPiece) {
                if (occ.color !== opp) break;
                frontSq = s;
                frontPiece = occ;
            } else {
                if (occ.color !== opp) break;
                behindSq = s;
                behindPiece = occ;
                break;
            }
        }

        if (!frontPiece || !behindPiece) continue;
        if (behindPiece.type === 'p' || behindPiece.type === 'k') continue;

        const frontUndefended = frontPiece.type !== 'k' && evaluateAttackedSquare(afterFen, frontSq, opp).isUndefended;
        const behindUndefended = evaluateAttackedSquare(afterFen, behindSq, opp).isUndefended;

        const isKingSkewer = frontPiece.type === 'k'
            && (behindPiece.type === 'q' || behindPiece.type === 'r'
                || ((behindPiece.type === 'b' || behindPiece.type === 'n') && behindUndefended));
        const isQueenSkewer = frontPiece.type === 'q'
            && (VALUE[move.piece] < VALUE.q || frontUndefended)
            && (behindPiece.type === 'r'
                || ((behindPiece.type === 'b' || behindPiece.type === 'n') && behindUndefended));
        const isRookSkewer = frontPiece.type === 'r'
            && (VALUE[move.piece] < VALUE.r || frontUndefended)
            && (behindPiece.type === 'r'
                || ((behindPiece.type === 'b' || behindPiece.type === 'n') && behindUndefended));

        if (!isKingSkewer && !isQueenSkewer && !isRookSkewer) continue;

        const direction = (df !== 0 && dr !== 0) ? 'diagonal' : (df === 0 ? 'file' : 'rank');
        const lineLabel = df === 0
            ? `the ${move.to[0]}-file`
            : (dr === 0 ? `rank ${move.to[1]}` : `the ${frontSq}-${behindSq} diagonal`);
        const victimOwner = ownerOf(opp, me);
        const cleanSan = String(move.san || '').replace(/^\.+/, '');
        const actionVerb = frontPiece.type === 'k' ? 'checking' : 'attacking';
        const score = (isKingSkewer ? 100 : 0) + (VALUE[behindPiece.type] || 0) * 10 + (behindUndefended ? 3 : 0);

        const candidate = {
            moverSquare: move.to,
            moverPiece: move.piece,
            moverColor: col,
            moveSan: move.san,
            direction,
            lineLabel,
            front: { square: frontSq, type: frontPiece.type, value: frontPiece.type === 'k' ? 100 : VALUE[frontPiece.type], undefended: frontUndefended },
            behind: { square: behindSq, type: behindPiece.type, value: VALUE[behindPiece.type], undefended: behindUndefended },
            isRoyalSkewer: isKingSkewer,
            reason: `skewers ${victimOwner} ${NAMES[frontPiece.type]} on ${frontSq} and ${NAMES[behindPiece.type]} on ${behindSq} along ${lineLabel}`,
            summary: `${cleanSan} is a skewer — ${actionVerb} ${victimOwner} ${NAMES[frontPiece.type]} on ${frontSq} forces it off ${lineLabel} and wins ${victimOwner} ${NAMES[behindPiece.type]} on ${behindSq} behind it!`,
            hintSummary: `Look for a ${direction} skewer lining up ${victimOwner} ${NAMES[frontPiece.type]} on ${frontSq} with ${victimOwner} ${NAMES[behindPiece.type]} behind it on ${behindSq}!`,
            _score: score
        };

        if (!best || candidate._score > best._score) {
            best = candidate;
        }
    }

    if (!best) return null;
    const { _score, ...clean } = best;
    return clean;
}

function resolveMoveOnFen(fen, moveObj) {
    const before = safeBoard(fen);
    if (!before || !moveObj) return null;
    let step = null;
    let move = null;
    if (typeof moveObj === 'string') {
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveObj)) {
            step = playUci(fen, moveObj);
            move = step?.move || null;
        } else {
            const clone = safeBoard(fen);
            move = clone ? tryPlaySanOnBoard(clone, moveObj) : null;
            if (move) step = { chess: clone, move, fen: clone.fen() };
        }
    } else if (moveObj.from && moveObj.to) {
        const uci = moveObj.from + moveObj.to + (moveObj.promotion || '');
        step = playUci(fen, uci);
        move = step?.move || null;
    }
    if (!step || !move) return null;
    return { before, after: step.chess, afterFen: step.fen, move };
}

/**
 * Deterministic Overloaded-Defender Detector:
 * Plays `moveObj` (e.g. `Rxe7` capturing an enemy piece on `sq1`) on a cloned board and checks
 * whether every sound enemy recapture on `sq1` (e.g. `Qd7 -> Qxe7`) pulls away a sole or critical
 * defender of a SECOND enemy piece on `sq2` (e.g. `Bb5`), allowing `playerColor` to profitably
 * capture `sq2` (`Qxb5` with `pinAwareSee >= 2` and positive net material gain).
 */
export function detectOverloadedDefender(fen, moveObj, playerColor = null) {
    const resolved = resolveMoveOnFen(fen, moveObj);
    if (!resolved) return null;
    const { before, after, afterFen, move } = resolved;

    const col = move.color || before.turn();
    const opp = other(col);
    const me = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : col);
    const cap1 = exactCapturedType(before, move);
    const sq1 = move.to;

    // Require a forcing capture (or check) on sq1 so the opponent is pressured to recapture on sq1
    if (!cap1 && !after.in_check()) return null;
    const cap1Val = cap1 ? (VALUE[cap1] || 0) : 0;
    const moverVal = VALUE[move.piece] || 0;

    const oppRecaps = after.moves({ verbose: true }).filter(m => m.to === sq1 && m.captured);
    if (!oppRecaps.length) return null;

    // Require at least one material-sound recapture on sq1 (otherwise sq1 was simply hanging/underdefended)
    const soundRecaps = oppRecaps.filter(r => pinAwareSee(afterFen, r.from, sq1) >= 0);
    if (!soundRecaps.length) return null;

    const findExploitAfterRecap = (recap) => {
        const defSq = recap.from;
        const defPiece = before.get(defSq);
        if (!defPiece || defPiece.color !== opp) return null;

        const defAttacksBefore = attacksFrom(before, defSq);
        const afterRecap = playUci(afterFen, recap.from + recap.to + (recap.promotion || ''));
        if (!afterRecap) return null;

        const followUps = afterRecap.chess.moves({ verbose: true })
            .filter(m => m.captured && m.to !== sq1);

        let best = null;
        for (const fm of followUps) {
            const sq2 = fm.to;
            const victim2 = before.get(sq2);
            if (!victim2 || victim2.color !== opp || victim2.type === 'p' || victim2.type === 'k') continue;
            if (!defAttacksBefore.includes(sq2)) continue;

            // Verify `defSq` was a real defender of `sq2` BOTH before `move` AND right before `recap`
            const defsBefore = effectiveDefenders(fen, sq2, opp).real;
            if (!defsBefore.includes(defSq)) continue;
            if (!effectiveDefenders(afterFen, sq2, opp).real.includes(defSq)) continue;

            // Verify `sq2` was NOT already profitably capturable before `move`
            const beforeCapsOnSq2 = before.moves({ verbose: true }).filter(m => m.to === sq2 && m.captured);
            const bestSeeBefore = beforeCapsOnSq2.reduce((mx, m) => Math.max(mx, pinAwareSee(fen, m.from, sq2)), -99);
            if (bestSeeBefore >= 1) continue;

            // Verify `fm` now wins `sq2` cleanly (`pinAwareSee >= 2`) with positive overall net gain
            const followUpSee = pinAwareSee(afterRecap.fen, fm.from, sq2);
            if (followUpSee < 2) continue;
            const netGain = cap1Val - moverVal + followUpSee;
            if (netGain < 1) continue;

            const afterFm = playUci(afterRecap.fen, fm.from + fm.to + (fm.promotion || ''));
            if (!afterFm || findMateIn1(afterFm.fen, opp)) continue;

            const wasSoleDefender = defsBefore.length === 1;
            const score = netGain * 20 + followUpSee * 10 + (wasSoleDefender ? 15 : 0) + (VALUE[victim2.type] || 0) * 5;
            if (!best || score > best.score) {
                best = {
                    defSq,
                    defType: defPiece.type,
                    sq2,
                    victim2Type: victim2.type,
                    oppRecap: recap,
                    followUp: fm,
                    followUpSee,
                    netGain,
                    wasSoleDefender,
                    score
                };
            }
        }
        return best;
    };

    let chosen = null;
    for (const r of soundRecaps) {
        const exp = findExploitAfterRecap(r);
        if (!exp) {
            // Opponent has a sound recapture on sq1 that avoids dropping any second piece!
            return null;
        }
        if (!chosen || exp.score > chosen.score) {
            chosen = exp;
        }
    }
    if (!chosen) return null;

    const cleanSan = String(move.san || '').replace(/^\.+/, '');
    const oppRecapSan = String(chosen.oppRecap.san || '').replace(/^\.+/, '');
    const followUpSan = String(chosen.followUp.san || '').replace(/^\.+/, '');
    const defName = NAMES[chosen.defType];
    const victim2Name = NAMES[chosen.victim2Type];
    const victimOwner = ownerOf(opp, me);
    const winnerPronoun = col === me ? 'you' : 'they';

    const summary = `${cleanSan} exploits ${victimOwner} overloaded ${defName} on ${chosen.defSq} — it is trying to defend both ${sq1} and ${victimOwner} ${victim2Name} on ${chosen.sq2} at the same time; if ${oppRecapSan}, ${winnerPronoun} win ${victimOwner} ${victim2Name} on ${chosen.sq2} with ${followUpSan}!`;
    const reason = `exploits ${victimOwner} overloaded ${defName} on ${chosen.defSq} defending ${sq1} and ${victim2Name} on ${chosen.sq2}`;
    const hintSummary = `Look at ${victimOwner} overloaded ${defName} on ${chosen.defSq} — it is trying to defend both ${sq1} and ${victimOwner} ${victim2Name} on ${chosen.sq2} at the same time!`;

    return {
        moveSan: move.san,
        moverSquare: move.from,
        sq1,
        sq2: chosen.sq2,
        defenderSquare: chosen.defSq,
        defenderType: chosen.defType,
        victim1Type: cap1,
        victim2Type: chosen.victim2Type,
        oppRecapSan,
        followUpSan,
        followUpSee: chosen.followUpSee,
        netGain: chosen.netGain,
        wasSoleDefender: chosen.wasSoleDefender,
        reason,
        summary,
        hintSummary
    };
}

/**
 * Deterministic Discovered-Attack (With Optional Check) Detector:
 * Plays `moveObj` (e.g. `Bxf7+`) on a cloned board and checks whether a stationary friendly
 * slider (`r`, `b`, `q` on `sliderSq !== move.from && sliderSq !== move.to`) that did NOT
 * attack `targetSq` before `moveObj` NOW attacks a valuable enemy piece (`q` or `r`, value >= 5)
 * on `targetSq`, especially when `moveObj` also delivers check so the enemy cannot save `targetSq`.
 */
export function detectMoveDiscoveredAttack(fen, moveObj, playerColor = null) {
    const resolved = resolveMoveOnFen(fen, moveObj);
    if (!resolved) return null;
    const { before, after, afterFen, move } = resolved;

    const col = move.color || before.turn();
    const opp = other(col);
    const me = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : col);
    const isCheck = after.in_check();
    const cap0 = exactCapturedType(before, move);
    const cap0Val = cap0 ? (VALUE[cap0] || 0) : 0;
    const moverVal = VALUE[move.piece] || 0;

    let best = null;
    for (const sliderSq of allSquares()) {
        if (sliderSq === move.from || sliderSq === move.to) continue;
        const sliderAfter = after.get(sliderSq);
        const sliderBefore = before.get(sliderSq);
        if (!sliderAfter || !sliderBefore) continue;
        if (sliderAfter.color !== col || sliderBefore.color !== col || sliderAfter.type !== sliderBefore.type) continue;
        if (!['r', 'b', 'q'].includes(sliderAfter.type)) continue;

        const hitsBefore = attacksFrom(before, sliderSq);
        const hitsAfter = attacksFrom(after, sliderSq);

        for (const targetSq of hitsAfter) {
            if (hitsBefore.includes(targetSq)) continue;
            const targetPiece = after.get(targetSq);
            if (!targetPiece || targetPiece.color !== opp) continue;
            if ((VALUE[targetPiece.type] || 0) < 5) continue;

            // Confirm `move.from` genuinely sat on the ray between `sliderSq` and `targetSq`
            const rayBefore = verifyRayBlocker(fen, sliderSq, targetSq);
            if (!rayBefore.collinear || !rayBefore.blockers.some(b => b.square === move.from)) continue;

            if (isCheck) {
                const replies = after.moves({ verbose: true });
                if (!replies.length) continue;

                const sortedReplies = replies.slice().sort((a, b) =>
                    (Number(b.to === move.to && Boolean(b.captured)) - Number(a.to === move.to && Boolean(a.captured)))
                    || ((VALUE[a.piece] || 0) - (VALUE[b.piece] || 0))
                );

                let allRepliesWin = true;
                let naturalReply = null;
                let naturalCapture = null;
                let bestNetGain = -99;

                for (const r of sortedReplies) {
                    const afterR = playUci(afterFen, r.from + r.to + (r.promotion || ''));
                    if (!afterR) continue;
                    const rCapturedMover = r.to === move.to && Boolean(r.captured);
                    const baseDelta = cap0Val - (rCapturedMover ? moverVal : 0);

                    const sliderCap = afterR.chess.moves({ square: sliderSq, verbose: true })
                        .find(m => m.to === targetSq && m.captured);
                    if (sliderCap) {
                        const capSee = pinAwareSee(afterR.fen, sliderSq, targetSq);
                        const net = baseDelta + capSee;
                        if (capSee >= 2 && net >= 2) {
                            if (!naturalReply) {
                                naturalReply = r;
                                naturalCapture = sliderCap;
                                bestNetGain = net;
                            }
                            continue;
                        }
                    }

                    // If `targetSq` itself intervened/captured to answer check, verify it still falls cleanly
                    if (r.from === targetSq) {
                        const punish = afterR.chess.moves({ verbose: true })
                            .filter(m => m.to === r.to && m.captured)
                            .map(m => ({ m, see: pinAwareSee(afterR.fen, m.from, r.to) }))
                            .sort((a, b) => b.see - a.see);
                        if (punish.length && (baseDelta + punish[0].see) >= 2) {
                            continue;
                        }
                    }

                    allRepliesWin = false;
                    break;
                }

                if (!allRepliesWin || !naturalReply || !naturalCapture) continue;

                const score = 100 + (VALUE[targetPiece.type] || 0) * 10 + bestNetGain * 5;
                if (!best || score > best.score) {
                    best = {
                        sliderSq,
                        sliderType: sliderAfter.type,
                        targetSq,
                        targetType: targetPiece.type,
                        isCheck: true,
                        replySan: String(naturalReply.san || '').replace(/^\.+/, ''),
                        captureSan: String(naturalCapture.san || '').replace(/^\.+/, ''),
                        netGain: bestNetGain,
                        score
                    };
                }
            } else {
                const moveSee = pinAwareSee(fen, move.from, move.to);
                if (moveSee < 0) continue;

                const colTurnAfterFen = withTurn(afterFen, col);
                const colTurnAfterBoard = safeBoard(colTurnAfterFen);
                if (!colTurnAfterBoard) continue;
                const sliderCap = colTurnAfterBoard.moves({ square: sliderSq, verbose: true })
                    .find(m => m.to === targetSq && m.captured);
                if (!sliderCap) continue;
                const capSee = pinAwareSee(colTurnAfterFen, sliderSq, targetSq);
                if (capSee < 2) continue;

                // Non-check discovered attack must either create a second independent threat from `move.to` or trap the uncovered target
                const moverHitsValuable = attacksFrom(after, move.to).some(s => {
                    if (s === targetSq) return false;
                    const p = after.get(s);
                    return p && p.color === opp && (p.type === 'k' || (VALUE[p.type] >= 3 && pinAwareSee(colTurnAfterFen, move.to, s) >= 1));
                });
                const moverThreatensMate = colTurnAfterBoard.moves({ square: move.to, verbose: true })
                    .some(m => m.san.includes('#') && m.to !== targetSq);
                const targetEscapes = after.moves({ square: targetSq, verbose: true })
                    .filter(m => pinAwareSee(afterFen, m.from, m.to) >= 0);
                if (!moverHitsValuable && !moverThreatensMate && targetEscapes.length > 0) continue;

                const score = (VALUE[targetPiece.type] || 0) * 10 + capSee * 5;
                if (!best || score > best.score) {
                    best = {
                        sliderSq,
                        sliderType: sliderAfter.type,
                        targetSq,
                        targetType: targetPiece.type,
                        isCheck: false,
                        replySan: '',
                        captureSan: String(sliderCap.san || '').replace(/^\.+/, ''),
                        netGain: capSee,
                        score
                    };
                }
            }
        }
    }

    if (!best) return null;

    const cleanSan = String(move.san || '').replace(/^\.+/, '');
    const moverName = NAMES[move.piece];
    const sliderName = NAMES[best.sliderType];
    const targetName = NAMES[best.targetType];
    const moverOwner = ownerOf(col, me);
    const targetOwner = ownerOf(opp, me);
    const replyClause = best.replySan ? `${best.replySan}, ` : '';

    const summary = `${cleanSan} is a discovered attack${best.isCheck ? ' with check' : ''} — moving ${moverOwner} ${moverName} off ${move.from} uncovers ${moverOwner} ${sliderName} on ${best.sliderSq} directly onto ${targetOwner} ${targetName} on ${best.targetSq} (after ${cleanSan}, ${replyClause}${best.captureSan} wins ${targetOwner} ${targetName})!`;
    const reason = `unleashes a discovered attack${best.isCheck ? ' with check' : ''}, uncovering ${moverOwner} ${sliderName} on ${best.sliderSq} onto ${targetOwner} ${targetName} on ${best.targetSq}`;
    const hintSummary = `Look for a discovered attack${best.isCheck ? ' with check' : ''} — moving ${moverOwner} ${moverName} off ${move.from} uncovers ${moverOwner} ${sliderName} on ${best.sliderSq} directly onto ${targetOwner} ${targetName} on ${best.targetSq}!`;

    return {
        moveSan: move.san,
        fromSq: move.from,
        toSq: move.to,
        moverType: move.piece,
        sliderSq: best.sliderSq,
        sliderType: best.sliderType,
        targetSq: best.targetSq,
        targetType: best.targetType,
        isCheck: best.isCheck,
        replySan: best.replySan,
        captureSan: best.captureSan,
        netGain: best.netGain,
        reason,
        summary,
        hintSummary
    };
}

const WHITE_OUTPOST_SQS = Object.freeze(['d5', 'e5', 'c5', 'f5', 'd6', 'e6']);
const BLACK_OUTPOST_SQS = Object.freeze(['d4', 'e4', 'c4', 'f4', 'd3', 'e3']);

/**
 * Deterministic Permanent Knight Outpost Detector:
 * Scans central/advanced outpost squares (`c5, d5, e5, f5, d6, e6` for White;
 * `c4, d4, e4, f4, d3, e3` for Black) that:
 *   (a) can NEVER be attacked by any remaining enemy pawn on adjacent files, and
 *   (b) are supported by a friendly pawn (or friendly piece) and legally reachable
 *       by a friendly knight in 1 move with `pinAwareSee >= 0`.
 */
export function detectKnightOutpost(fen, playerColor = null, { fromSquare = null } = {}) {
    const board = safeBoard(fen);
    if (!board) return null;
    const col = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : board.turn());
    const opp = other(col);
    const turnFen = withTurn(fen, col);
    const turnBoard = safeBoard(turnFen);
    if (!turnBoard) return null;

    const candidateSquares = col === 'w' ? WHITE_OUTPOST_SQS : BLACK_OUTPOST_SQS;
    const knightMoves = turnBoard.moves({ verbose: true }).filter(m => m.piece === 'n');
    if (!knightMoves.length) return null;

    const myPins = relativePins(turnFen, col);
    const found = [];

    for (const targetSq of candidateSquares) {
        const [tf, tr] = fr(targetSq);

        // (a) No remaining enemy pawn on adjacent files behind targetSq can EVER attack it
        let canEnemyPawnAttack = false;
        for (const df of [-1, 1]) {
            const nf = tf + df;
            if (nf < 0 || nf > 7) continue;
            if (col === 'w') {
                for (let r = tr + 1; r < 8; r++) {
                    const p = board.get(sq(nf, r));
                    if (p && p.color === opp && p.type === 'p') {
                        canEnemyPawnAttack = true;
                        break;
                    }
                }
            } else {
                for (let r = 0; r < tr; r++) {
                    const p = board.get(sq(nf, r));
                    if (p && p.color === opp && p.type === 'p') {
                        canEnemyPawnAttack = true;
                        break;
                    }
                }
            }
            if (canEnemyPawnAttack) break;
        }
        if (canEnemyPawnAttack) continue;

        // (b1) Friendly pawn or friendly piece support on targetSq
        const supportPawns = [];
        const pawnRank = col === 'w' ? tr - 1 : tr + 1;
        if (pawnRank >= 0 && pawnRank < 8) {
            for (const df of [-1, 1]) {
                const nf = tf + df;
                if (nf < 0 || nf > 7) continue;
                const ps = sq(nf, pawnRank);
                const p = board.get(ps);
                if (p && p.color === col && p.type === 'p') supportPawns.push(ps);
            }
        }
        const friendlyAttackersOnTarget = attackersOf(board, targetSq, col);

        // (b2) Legally reachable by a friendly knight in 1 move with pinAwareSee >= 0
        const reachingMoves = knightMoves.filter(m => m.to === targetSq);
        for (const km of reachingMoves) {
            const otherSupportPieces = friendlyAttackersOnTarget.filter(s => s !== km.from);
            const supportedByPawn = supportPawns.length > 0;
            const supportedByPiece = otherSupportPieces.length > 0;
            if (!supportedByPawn && !supportedByPiece) continue;

            const see = pinAwareSee(turnFen, km.from, targetSq);
            if (see < 0) continue;

            // Never suggest moving a pinned knight off its pin ray exposing a higher-value piece
            const kmPins = myPins.filter(p => p.pinned === km.from && !p.raySquares.includes(targetSq));
            let dropsShielded = false;
            for (const p of kmPins) {
                const afterStep = playUci(turnFen, km.from + targetSq);
                if (afterStep) {
                    const pinnerWin = pinAwareSee(afterStep.fen, p.pinner, p.behind);
                    if (p.isAbsolute || pinnerWin >= 1 || VALUE[p.behindType] > VALUE[p.pinnerType]) {
                        dropsShielded = true;
                        break;
                    }
                }
            }
            if (dropsShielded) continue;

            const afterStep = playUci(turnFen, km.from + targetSq);
            if (!afterStep || findMateIn1(afterStep.fen, opp)) continue;

            const isCentral = targetSq[0] === 'd' || targetSq[0] === 'e';
            const is5thRank = (col === 'w' && targetSq[1] === '5') || (col === 'b' && targetSq[1] === '4');
            const oppAtks = attackersOf(board, targetSq, opp).length;
            const score = (fromSquare && km.from === fromSquare ? 100 : 0)
                + (supportedByPawn ? 40 : 10)
                + (isCentral ? 20 : 10)
                + (is5thRank ? 8 : 4)
                + (!km.captured ? 6 : 0)
                + (oppAtks === 0 ? 5 : 0);

            const cleanSan = String(km.san || '').replace(/^\.+/, '');
            const summary = `Your knight on ${km.from} wants the permanent ${targetSq} outpost (${cleanSan}) — no enemy pawn on adjacent files can ever chase it away!`;
            const reason = `plants the knight on the permanent ${targetSq} outpost`;

            found.push({
                fromSq: km.from,
                outpostSq: targetSq,
                san: km.san,
                uci: km.from + targetSq,
                color: col,
                supportedByPawn,
                supportPawns,
                supportPieces: otherSupportPieces,
                see,
                summary,
                reason,
                _score: score
            });
        }
    }

    if (!found.length) return null;
    found.sort((a, b) => b._score - a._score);
    const cleaned = found.map(({ _score, ...rest }) => rest);
    return {
        ...cleaned[0],
        allOutposts: cleaned
    };
}

/**
 * Deterministic 2-Move Tempo-Pawn Piece-Trap Detector (e.g. Noah's Ark `c5 -> Q moves -> c4` trapping `Bb3`):
 * Verifies mathematically in <2ms that a safe pawn push `m1` hits a heavy enemy piece (Q/R) with tempo
 * so that EVERY legal enemy reply still allows the follow-up pawn push `m3` to trap a minor/major piece
 * with zero safe squares — ensuring shallow search depths (depth 8-9) never miss forced pawn traps!
 */
function detectForcedPawnTrap(fen) {
    const board = safeBoard(fen);
    if (!board || board.in_check()) return null;
    const attacker = board.turn();
    const defender = other(attacker);

    const isPieceTrappedOn = (b, bFen, sqPos, victimCol) => {
        const p = b.get(sqPos);
        if (!p || p.color !== victimCol || !['b', 'n', 'r'].includes(p.type)) return false;
        const atks = attackersOf(b, sqPos, other(victimCol));
        if (!atks.length) return false;
        const cheaperAtk = atks.some(asq => {
            const ap = b.get(asq);
            return ap && VALUE[ap.type] < VALUE[p.type];
        });
        const defs = effectiveDefenders(bFen, sqPos, victimCol).real;
        if (!cheaperAtk && defs.length > 0) return false;
        const vFen = withTurn(bFen, victimCol);
        const vBoard = safeBoard(vFen);
        if (!vBoard || vBoard.in_check()) return false;
        const safeEscapes = vBoard.moves({ square: sqPos, verbose: true })
            .filter(m => pinAwareSee(vFen, m.from, m.to) >= 0);
        return safeEscapes.length === 0;
    };

    const maxCounterSee = (b, bFen) => {
        let mx = 0;
        for (const cm of b.moves({ verbose: true })) {
            if (!cm.captured) continue;
            const s = pinAwareSee(bFen, cm.from, cm.to);
            if (s > mx) mx = s;
        }
        return mx;
    };

    const defTurnRootFen = withTurn(fen, defender);
    const defTurnRootBoard = safeBoard(defTurnRootFen);
    const pawnPushes = board.moves({ verbose: true })
        .filter(m => m.piece === 'p' && !m.captured && !m.promotion && pinAwareSee(fen, m.from, m.to) >= 0);

    for (const m1 of pawnPushes) {
        const s1 = playUci(fen, m1.from + m1.to);
        if (!s1) continue;
        const atkAfter1Fen = withTurn(s1.fen, attacker);
        const atkAfter1Board = safeBoard(atkAfter1Fen);
        if (!atkAfter1Board) continue;

        // m1 must attack a heavy defender piece (Q or R) with profitable tempo
        const tempoTargetSq = attacksFrom(s1.chess, m1.to).find(tsq => {
            const tp = s1.chess.get(tsq);
            return tp && tp.color === defender && (tp.type === 'q' || tp.type === 'r')
                && pinAwareSee(atkAfter1Fen, m1.to, tsq) >= 3;
        });
        if (!tempoTargetSq) continue;

        // Quick pre-check: can the SAME pawn advance 1 square to `m3` and trap a defender piece `trapSq`?
        const m3Cand = atkAfter1Board.moves({ square: m1.to, verbose: true })
            .find(m => !m.captured && !m.promotion && pinAwareSee(atkAfter1Fen, m.from, m.to) >= 0);
        if (!m3Cand) continue;
        const s3Quick = playUci(atkAfter1Fen, m3Cand.from + m3Cand.to);
        if (!s3Quick) continue;

        const trapSq = attacksFrom(s3Quick.chess, m3Cand.to).find(vsq => {
            if (vsq === tempoTargetSq) return false;
            const vp = s3Quick.chess.get(vsq);
            if (!vp || vp.color !== defender || !['b', 'n', 'r'].includes(vp.type)) return false;
            if (!isPieceTrappedOn(s3Quick.chess, s3Quick.fen, vsq, defender)) return false;
            // Confirm `vsq` had >= 1 safe escape before `m1` (so `m1 -> m3` genuinely traps it)
            if (defTurnRootBoard) {
                const safeBefore = defTurnRootBoard.moves({ square: vsq, verbose: true })
                    .filter(m => pinAwareSee(defTurnRootFen, m.from, m.to) >= 0);
                if (safeBefore.length === 0) return false;
            }
            return true;
        });
        if (!trapSq) continue;

        const trapVal = VALUE[s3Quick.chess.get(trapSq).type] || 3;
        const m1Uci = m1.from + m1.to;
        const m3Uci = m3Cand.from + m3Cand.to;

        // Verify ALL legal defender responses on s1.fen fail to escape without losing >= trapVal
        const defReplies = s1.chess.moves({ verbose: true });
        if (!defReplies.length) continue;

        let allFail = true;
        let sampleReplyUci = '';

        for (const m2 of defReplies) {
            const m2Uci = m2.from + m2.to + (m2.promotion || '');
            // Capturing m1 safely refutes m1; blundering a piece on m2 (e.g. Qxc5, Qa4, Qc4) already loses >= trapVal
            if (m2.to === m1.to && m2.captured) {
                if (pinAwareSee(s1.fen, m2.from, m1.to) >= 0) {
                    allFail = false;
                    break;
                }
                continue;
            }
            if (pinAwareSee(s1.fen, m2.from, m2.to) <= -trapVal) {
                continue;
            }

            const s2 = playUci(s1.fen, m2Uci);
            if (!s2) continue;

            // Check by defender (e.g. Bxf7+): if the checking move itself loses material (`see <= -2`), defender already dropped the piece!
            if (s2.chess.in_check()) {
                if (pinAwareSee(s1.fen, m2.from, m2.to) <= -2) continue;
                allFail = false;
                break;
            }

            // If defender did NOT move the attacked Q/R, verify attacker simply wins Q/R
            if (m2.from !== tempoTargetSq) {
                const tempoCap = s2.chess.moves({ square: m1.to, verbose: true })
                    .find(m => m.to === tempoTargetSq && m.captured);
                if (tempoCap && pinAwareSee(s2.fen, m1.to, tempoTargetSq) >= 3) {
                    continue;
                }
            }

            // Defender rescued the Q/R: check if `m3` traps `trapSq` immediately without dropping counter-material
            const s3 = playUci(s2.fen, m3Uci);
            if (s3 && pinAwareSee(s2.fen, m3Cand.from, m3Cand.to) >= 0) {
                const trapped = isPieceTrappedOn(s3.chess, s3.fen, trapSq, defender);
                const defCounter = maxCounterSee(s3.chess, s3.fen);
                if (trapped && defCounter < trapVal && !findMateIn1(s3.fen, defender)) {
                    if (!sampleReplyUci && m2.from === tempoTargetSq && pinAwareSee(s1.fen, m2.from, m2.to) >= 0) {
                        sampleReplyUci = m2Uci;
                    }
                    continue;
                }
            }

            // If `m2` counter-attacked an attacker piece (e.g. Qd5 hitting Ra8, Qxg7 hitting Rh8),
            // check for a safe tempo defense (e.g. Be6 or Qf6) that neutralizes the counter-threat and hits m2.to!
            if (m2.from === tempoTargetSq) {
                const counterDef = s2.chess.moves({ verbose: true }).find(r2 => {
                    if (r2.from === m1.to || pinAwareSee(s2.fen, r2.from, r2.to) < 0) return false;
                    const sr2 = playUci(s2.fen, r2.from + r2.to + (r2.promotion || ''));
                    if (!sr2) return false;
                    if (maxCounterSee(sr2.chess, sr2.fen) >= trapVal) return false;
                    const r2HitsTempo = attacksFrom(sr2.chess, r2.to).includes(m2.to)
                        && VALUE[r2.piece] <= VALUE[m2.piece];
                    return r2HitsTempo;
                });
                if (counterDef) {
                    continue;
                }
            }

            allFail = false;
            break;
        }

        if (allFail && sampleReplyUci) {
            return {
                move: m1Uci,
                pv: [m1Uci, sampleReplyUci, m3Uci],
                depth: 6,
                score: { cp: 185, mate: null }
            };
        }
    }

    return null;
}

/**
 * Deterministic En Passant Explainer: checks `move.flags.includes('e')` and builds
 * a crystal-clear rule explanation (plus fork motif if the en passant pawn forks pieces).
 */
export function describeEnPassantMove(fen, moveObj, playerColor = null) {
    const before = safeBoard(fen);
    if (!before || !moveObj) return null;
    const uci = typeof moveObj === 'string'
        ? moveObj
        : (moveObj.from && moveObj.to ? moveObj.from + moveObj.to + (moveObj.promotion || '') : '');
    if (!uci || uci.length < 4) return null;
    const step = playUci(fen, uci);
    const move = step?.move;
    if (!step || !move || !move.flags || !move.flags.includes('e')) return null;

    const col = move.color;
    const opp = other(col);
    const me = playerColor === 'b' ? 'b' : (playerColor === 'w' ? 'w' : col);
    const fromSq = move.from;
    const toSq = move.to;
    const capturedSq = `${toSq[0]}${fromSq[1]}`;
    const startSq = `${toSq[0]}${col === 'w' ? '7' : '2'}`;
    const cleanSan = String(move.san || '').replace(/^\.+/, '');
    const fork = detectMoveFork(step.chess, move, col);
    const victimOwner = ownerOf(opp, me);
    const moverOwner = ownerOf(col, me);
    const forkClause = fork
        ? `, forking ${formatForkTargetsText(fork, victimOwner)}`
        : '';

    const summary = col === me
        ? `${cleanSan} is an en passant capture — because ${victimOwner} ${toSq[0]}-pawn just jumped two squares from ${startSq} to ${capturedSq} right beside your ${fromSq} pawn, you can capture it diagonally onto the empty ${toSq} square on this very move${forkClause}!`
        : `${cleanSan} is an en passant capture — because your ${toSq[0]}-pawn just jumped two squares from ${startSq} to ${capturedSq} right beside ${moverOwner} ${fromSq} pawn, they can capture it diagonally onto the empty ${toSq} square on this very move${forkClause}!`;

    const reason = fork
        ? `captures en passant on ${toSq}, forking ${formatForkTargetsText(fork, 'the')}`
        : `captures the ${capturedSq} pawn en passant onto ${toSq}`;

    return {
        san: move.san,
        uci,
        fromSq,
        toSq,
        capturedSq,
        startSq,
        fork,
        reason,
        summary
    };
}

/**
 * Detects a classic smothered mate: checkmate delivered by a knight to a king
 * completely boxed in on all adjacent squares by its own pieces.
 */
export function isSmotheredMate(afterBoard, move) {
    if (!afterBoard || !move || !afterBoard.in_checkmate() || move.piece !== 'n') return false;
    const victimColor = other(move.color);
    const kingSq = allSquares().find(s => afterBoard.get(s)?.type === 'k' && afterBoard.get(s).color === victimColor);
    if (!kingSq) return false;
    const [kf, kr] = fr(kingSq);
    let adjCount = 0;
    let ownBlockers = 0;
    for (let df = -1; df <= 1; df++) {
        for (let dr = -1; dr <= 1; dr++) {
            if (df === 0 && dr === 0) continue;
            const nf = kf + df;
            const nr = kr + dr;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            adjCount++;
            const occ = afterBoard.get(sq(nf, nr));
            if (occ && occ.color === victimColor) ownBlockers++;
        }
    }
    return adjCount > 0 && ownBlockers === adjCount;
}

/**
 * Pure checking-sequence forced-mate solver (up to Mate-in-4, <2ms with node cap).
 * Mathematically sound: only returns a forced mate when EVERY legal opponent reply is mated.
 */
function findForcedCheckMate(fen, maxMateIn = 4, state = null) {
    const ctx = state || { nodes: 0, maxNodes: 350, memo: new Map() };
    if (ctx.nodes >= ctx.maxNodes || maxMateIn < 1) return null;
    const key = `${String(fen || '').split(' ').slice(0, 4).join(' ')}|${maxMateIn}`;
    if (ctx.memo.has(key)) return ctx.memo.get(key);
    ctx.nodes++;

    const board = safeBoard(fen);
    if (!board) {
        ctx.memo.set(key, null);
        return null;
    }
    const legal = board.moves({ verbose: true });
    if (!legal.length) {
        ctx.memo.set(key, null);
        return null;
    }

    // Immediate mate-in-1
    for (const m of legal) {
        if (m.san.includes('#')) {
            const res = { mateIn: 1, pv: [m.from + m.to + (m.promotion || '')] };
            ctx.memo.set(key, res);
            return res;
        }
    }
    if (maxMateIn <= 1) {
        ctx.memo.set(key, null);
        return null;
    }

    // Try only checking moves (prioritizing double checks, sacrifices, knight checks)
    const checks = legal.filter(m => m.san.includes('+'));
    let bestMate = null;
    for (const m of checks) {
        if (ctx.nodes >= ctx.maxNodes) break;
        const uci = m.from + m.to + (m.promotion || '');
        const b1 = new Chess(fen);
        b1.move(m);
        const oppMoves = b1.moves({ verbose: true });
        if (!oppMoves.length || oppMoves.length > 3) continue;

        let allMated = true;
        let worstReplyUci = '';
        let worstSub = null;
        const limit = bestMate ? Math.min(maxMateIn - 1, bestMate.mateIn - 2) : (maxMateIn - 1);
        if (limit < 1) continue;

        for (const rm of oppMoves) {
            const rUci = rm.from + rm.to + (rm.promotion || '');
            const b2 = new Chess(b1.fen());
            b2.move(rm);
            const sub = findForcedCheckMate(b2.fen(), limit, ctx);
            if (!sub) {
                allMated = false;
                break;
            }
            if (!worstSub || sub.mateIn > worstSub.mateIn) {
                worstSub = sub;
                worstReplyUci = rUci;
            }
        }

        if (allMated && worstSub) {
            const cand = { mateIn: 1 + worstSub.mateIn, pv: [uci, worstReplyUci, ...worstSub.pv] };
            if (!bestMate || cand.mateIn < bestMate.mateIn) {
                bestMate = cand;
            }
        }
    }

    ctx.memo.set(key, bestMate);
    return bestMate;
}

/**
 * Deterministic forced-mate solver for non-checking mate-threat sacrifices (e.g. 22. Rxh7!! threatening Rh8#,
 * where accepting Kxh7 walks into Qh3+ Kg8 Qh8# and spite checks like Qxf2+ Kxf2 still get mated).
 * Mathematically sound: only returns a forced mate when EVERY legal opponent reply is forced-mated.
 */
function findMateThreatSacrifice(fen, specificMove = null) {
    const board = safeBoard(fen);
    if (!board) return null;
    const moverColor = board.turn();
    const oppColor = other(moverColor);
    const oppKingSq = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === oppColor);
    if (!oppKingSq) return null;

    let candidates;
    if (specificMove) {
        const m = typeof specificMove === 'string'
            ? resolveMoveOnFen(fen, specificMove)
            : board.moves({ verbose: true }).find(lm =>
                lm.from === specificMove.from && lm.to === specificMove.to && (lm.promotion || '') === (specificMove.promotion || '')
            );
        candidates = m ? [m] : [];
    } else {
        // Fast filter: only inspect non-checking captures or heavy-piece moves near the enemy king
        candidates = board.moves({ verbose: true }).filter(m =>
            !m.san.includes('#') && !m.san.includes('+')
            && (m.captured || m.piece === 'r' || m.piece === 'q')
            && chebyshevDist(m.to, oppKingSq) <= 2
        );
    }

    let bestResult = null;
    for (const m of candidates) {
        if (m.san.includes('#')) continue;
        const uci = m.from + m.to + (m.promotion || '');
        const b1 = new Chess(fen);
        b1.move(m);
        if (b1.in_check()) continue;
        const fen1 = b1.fen();
        // Must create an immediate mate-in-1 threat if opponent passes
        const threatMate1 = findMateIn1(fen1, moverColor);
        if (!threatMate1) continue;

        const oppMoves = b1.moves({ verbose: true });
        if (!oppMoves.length) continue;

        const surviving = [];
        let sampleQuickReplyUci = '';
        let sampleQuickMateUci = '';
        for (const rm of oppMoves) {
            const b2 = new Chess(fen1);
            b2.move(rm);
            const m3 = b2.moves({ verbose: true }).find(wm => wm.san.includes('#'));
            if (m3) {
                if (!sampleQuickReplyUci) {
                    sampleQuickReplyUci = rm.from + rm.to + (rm.promotion || '');
                    sampleQuickMateUci = m3.from + m3.to + (m3.promotion || '');
                }
            } else {
                surviving.push({ rm, fen2: b2.fen(), inCheck: b2.in_check() });
                if (surviving.length > 4) break;
            }
        }
        if (surviving.length > 4) continue;

        let allMated = true;
        let worstMateIn = surviving.length === 0 ? 2 : 0;
        let worstPv = surviving.length === 0 && sampleQuickReplyUci ? [uci, sampleQuickReplyUci, sampleQuickMateUci] : [uci];
        let acceptance = null;

        for (const sItem of surviving) {
            const rUci = sItem.rm.from + sItem.rm.to + (sItem.rm.promotion || '');
            let sub = findForcedCheckMate(sItem.fen2, 3);

            // Handle spite checks (e.g. ...Qxf2+ Kxf2, where Black STILL faces Rh8# or Kxh7 Qh3+ Kg8 Qh8#)
            if (!sub && sItem.inCheck) {
                const b2 = safeBoard(sItem.fen2);
                const escapes = b2
                    ? b2.moves({ verbose: true }).sort((a, b) => Number(Boolean(b.captured)) - Number(Boolean(a.captured))).slice(0, 4)
                    : [];
                for (const esc of escapes) {
                    const escUci = esc.from + esc.to + (esc.promotion || '');
                    const b3 = new Chess(sItem.fen2);
                    b3.move(esc);
                    if (b3.in_checkmate()) {
                        sub = { mateIn: 1, pv: [escUci] };
                        break;
                    }
                    const fen3 = b3.fen();
                    const subThreat1 = findMateIn1(fen3, moverColor);
                    if (!subThreat1) continue;
                    const opp3 = b3.moves({ verbose: true });
                    let escAllMated = true;
                    let escWorst = 1;
                    let escPv = [escUci];
                    let surv3 = 0;
                    for (const rm3 of opp3) {
                        const b4 = new Chess(fen3);
                        b4.move(rm3);
                        const m5 = b4.moves({ verbose: true }).find(wm => wm.san.includes('#'));
                        if (m5) {
                            if (escWorst < 2) {
                                escWorst = 2;
                                escPv = [escUci, rm3.from + rm3.to + (rm3.promotion || ''), m5.from + m5.to + (m5.promotion || '')];
                            }
                        } else {
                            surv3++;
                            if (surv3 > 2) { escAllMated = false; break; }
                            const sub4 = findForcedCheckMate(b4.fen(), 2);
                            if (!sub4) { escAllMated = false; break; }
                            const mIn = 1 + sub4.mateIn;
                            if (mIn > escWorst) {
                                escWorst = mIn;
                                escPv = [escUci, rm3.from + rm3.to + (rm3.promotion || ''), ...sub4.pv];
                            }
                        }
                    }
                    if (escAllMated) {
                        sub = { mateIn: escWorst, pv: escPv };
                        break;
                    }
                }
            }

            if (!sub) {
                allMated = false;
                break;
            }
            const totalMateIn = 1 + sub.mateIn;
            if (totalMateIn > worstMateIn) {
                worstMateIn = totalMateIn;
                worstPv = [uci, rUci, ...sub.pv];
            }
            // Capture clean human acceptance line when opponent captures the sacrificed piece (e.g. Kxh7 -> Qh3+, Kg8, Qh8#)
            if (sItem.rm.to === m.to && sItem.rm.captured) {
                const accFrames = replayPv(sItem.fen2, sub.pv, Math.min(8, sub.pv.length));
                const accPlain = plainSanSeq(accFrames, accFrames.length);
                const firstFollowSan = accFrames[0]?.move?.san || '';
                const afterFirstSeq = plainSanSeq(accFrames.slice(1), Math.max(0, accFrames.length - 1));
                if (!acceptance || sItem.rm.piece === 'k' || sub.mateIn < acceptance.mateIn) {
                    acceptance = {
                        replySan: sItem.rm.san,
                        replyUci: rUci,
                        mateIn: sub.mateIn,
                        pv: sub.pv,
                        plainSeq: accPlain,
                        firstFollowSan,
                        afterFirstSeq
                    };
                }
            }
        }

        if (allMated && worstMateIn > 0) {
            const candRes = { move: uci, san: m.san, mateIn: worstMateIn, pv: worstPv, acceptance };
            if (!bestResult || candRes.mateIn < bestResult.mateIn) {
                bestResult = candRes;
            }
        }
    }

    return bestResult;
}

/**
 * Probes the direct acceptance recapture (e.g. Kxh7 after Rxh7) for a candidate sacrifice to surface
 * a clean forced-mate acceptance line without spite-check clutter (like Qxf2+ Kxf2).
 */
function probeSacrificeAcceptanceMate(baseFen, move, afterMoveFen) {
    if (!baseFen || !move || !afterMoveFen) return null;
    const directSac = findMateThreatSacrifice(baseFen, move);
    if (directSac?.acceptance) return directSac.acceptance;
    const afterBoard = safeBoard(afterMoveFen);
    if (!afterBoard) return null;
    const acceptMoves = afterBoard.moves({ verbose: true })
        .filter(rm => rm.to === move.to && rm.captured)
        .sort((a, b) => Number(b.piece === 'k') - Number(a.piece === 'k') || (VALUE[a.piece] || 0) - (VALUE[b.piece] || 0));
    for (const rm of acceptMoves.slice(0, 2)) {
        const b2 = new Chess(afterMoveFen);
        b2.move(rm);
        const sub = findForcedCheckMate(b2.fen(), 4);
        if (sub) {
            const accFrames = replayPv(b2.fen(), sub.pv, Math.min(8, sub.pv.length));
            return {
                replySan: rm.san,
                replyUci: rm.from + rm.to + (rm.promotion || ''),
                mateIn: sub.mateIn,
                pv: sub.pv,
                plainSeq: plainSanSeq(accFrames, accFrames.length),
                firstFollowSan: accFrames[0]?.move?.san || '',
                afterFirstSeq: plainSanSeq(accFrames.slice(1), Math.max(0, accFrames.length - 1))
            };
        }
    }
    return null;
}

function formatForcedMateInfo(fen, pv = [], mateIn = null) {
    if (!fen || !mateIn || mateIn <= 0) {
        return { frames: [], plainSeq: '', isSmotheredMate: false };
    }
    const maxPlies = Math.min(12, Math.max(5, mateIn * 2 + 1));
    const frames = replayPv(fen, pv, maxPlies);
    const plainSeq = plainSanSeq(frames, maxPlies);
    const mateFrame = [...frames].reverse().find(f => f.after?.in_checkmate()) || null;
    const smothered = Boolean(mateFrame && isSmotheredMate(mateFrame.after, mateFrame.move));
    return {
        frames,
        plainSeq,
        isSmotheredMate: smothered
    };
}

/**
 * Pure King + Pawn endgame detector (no Q/R/B/N on either side, 1–3 total pawns).
 */
export function isPureKingPawnEndgame(board) {
    if (!board) return false;
    let pawnCount = 0;
    for (const s of allSquares()) {
        const p = board.get(s);
        if (!p || p.type === 'k') continue;
        if (p.type !== 'p') return false;
        pawnCount++;
    }
    return pawnCount >= 1 && pawnCount <= 3;
}

function isKeySquareKingAdvance(beforeBoard, move, col) {
    if (!beforeBoard || !move || move.piece !== 'k' || !isPureKingPawnEndgame(beforeBoard)) return false;
    const dir = col === 'w' ? 1 : -1;
    const [, fromRank] = fr(move.from);
    const [toFile, toRank] = fr(move.to);
    if ((toRank - fromRank) * dir <= 0) return false;
    for (const s of allSquares()) {
        const p = beforeBoard.get(s);
        if (!p || p.color !== col || p.type !== 'p') continue;
        if (!isPassedPawn(beforeBoard, s, col)) continue;
        const [pf, pr] = fr(s);
        if ((toRank - pr) * dir > 0 && Math.abs(toFile - pf) <= 1) {
            return true;
        }
    }
    return false;
}

function detectRefutationDiscovered(beforeBoard, afterBoard, move) {
    if (!beforeBoard || !afterBoard || !move || !move.from || !move.to) return null;
    const victimColor = other(move.color);
    const afterFen = afterBoard.fen();
    const [fx, fy] = fr(move.from);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let best = null;
    for (const [dx, dy] of dirs) {
        let slider = null;
        for (let x = fx - dx, y = fy - dy; x >= 0 && x < 8 && y >= 0 && y < 8; x -= dx, y -= dy) {
            const s = sq(x, y);
            const p = afterBoard.get(s);
            if (!p) continue;
            // A moving piece CANNOT create a discovered attack from itself:
            // the uncovered slider must be a DIFFERENT stationary friendly piece that was ALREADY on `s` before `move`!
            if (s !== move.to && s !== move.from && p.color === move.color) {
                const pBefore = beforeBoard.get(s);
                if (pBefore && pBefore.color === move.color && pBefore.type === p.type) {
                    const diag = dx !== 0 && dy !== 0;
                    if (p.type === 'q' || (diag && p.type === 'b') || (!diag && p.type === 'r')) {
                        slider = { square: s, type: p.type };
                    }
                }
            }
            break;
        }
        if (!slider) continue;
        for (let x = fx + dx, y = fy + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const s = sq(x, y);
            const p = afterBoard.get(s);
            if (!p) continue;
            if (p.color === victimColor && (p.type === 'k' || VALUE[p.type] >= 3)) {
                if (!attacksFrom(beforeBoard, slider.square).includes(s)) {
                    const isDiscoveredCheck = p.type === 'k';
                    const sliderSee = isDiscoveredCheck ? 100 : pinAwareSee(afterFen, slider.square, s);
                    const hit = {
                        slider,
                        target: { square: s, type: p.type },
                        isDiscoveredCheck,
                        sliderWins: isDiscoveredCheck || sliderSee >= 1
                    };
                    if (hit.isDiscoveredCheck) {
                        best = hit;
                        break;
                    }
                    if (!best || (hit.sliderWins && !best.sliderWins) || VALUE[p.type] > VALUE[best.target.type]) {
                        best = hit;
                    }
                }
            }
            break;
        }
        if (best?.isDiscoveredCheck) break;
    }

    if (!best) return null;

    // Also verify if the moved piece itself hits a high-value enemy piece (e.g. Petrov Nc6+ uncovering Qe2 on Ke8 while attacking Qd8!)
    const secondaryTargets = attacksFrom(afterBoard, move.to)
        .filter(s => s !== best.target.square)
        .map(s => ({
            square: s,
            piece: afterBoard.get(s),
            see: pinAwareSee(afterFen, move.to, s)
        }))
        .filter(x => x.piece && x.piece.color === victimColor && x.piece.type !== 'k' && VALUE[x.piece.type] >= 3
            && (best.isDiscoveredCheck || x.see >= 1))
        .sort((a, b) => VALUE[b.piece.type] - VALUE[a.piece.type] || b.see - a.see);
    best.moverHit = secondaryTargets.length
        ? { square: secondaryTargets[0].square, type: secondaryTargets[0].piece.type, winsMaterial: true }
        : null;

    // Non-check discovered attack must actually win material (via the uncovered slider or the mover's secondary threat)
    if (!best.isDiscoveredCheck && !best.sliderWins && !best.moverHit) {
        return null;
    }
    return best;
}

function detectSecondPlyThreat(afterFrame, oppColor, moverColor) {
    if (!afterFrame?.afterFen || !afterFrame?.move) return null;
    const nextTurnFen = withTurn(afterFrame.afterFen, oppColor);
    const nextBoard = safeBoard(nextTurnFen);
    if (!nextBoard || nextBoard.in_check()) return null;

    const m0 = afterFrame.move;
    const nextMoves = nextBoard.moves({ verbose: true });

    // Check if moverColor has an exposed queen that is being harassed (e.g. Qb2 after Qxb2 -> Nb5!)
    const moverHomeRank = moverColor === 'w' ? '1' : '8';
    const moverQueenSq = allSquares().find(s => afterFrame.after.get(s)?.type === 'q' && afterFrame.after.get(s).color === moverColor) || null;
    let harassedQueenSq = null;
    if (moverQueenSq && moverQueenSq[1] !== moverHomeRank) {
        const moverTurnFen = withTurn(afterFrame.afterFen, moverColor);
        const moverTurnBoard = safeBoard(moverTurnFen);
        const qSafeMoves = moverTurnBoard
            ? moverTurnBoard.moves({ square: moverQueenSq, verbose: true }).filter(m => pinAwareSee(moverTurnFen, m.from, m.to) >= 0)
            : [];
        const oppHarassesQueen = nextMoves.some(nm => {
            if (nm.piece === 'q' || nm.piece === 'k') return false;
            const probe = playUci(nextTurnFen, nm.from + nm.to + (nm.promotion || ''));
            return Boolean(probe && attacksFrom(probe.chess, nm.to).includes(moverQueenSq) && pinAwareSee(nextTurnFen, nm.from, nm.to) >= 0);
        });
        if (oppHarassesQueen || qSafeMoves.length <= 2) {
            harassedQueenSq = moverQueenSq;
        }
    }

    // 1. Immediate mate-in-1 created by m0
    const mateMove = nextMoves.find(m => m.from === m0.to && m.san.includes('#'))
        || nextMoves.find(m => m.san.includes('#'));
    if (mateMove) {
        return { mateSan: mateMove.san, fork: null, harassedQueenSq };
    }

    // 2. Immediate fork threat from m0's landing square (e.g. Nb5 -> Nc7+ forking Ke8 & Ra8!)
    let bestFork = null;
    for (const nm of nextMoves) {
        if (nm.from !== m0.to) continue;
        if (pinAwareSee(nextTurnFen, nm.from, nm.to) < 0) continue;
        const step = playUci(nextTurnFen, nm.from + nm.to + (nm.promotion || ''));
        if (!step) continue;
        const fk = detectMoveFork(step.chess, nm, oppColor);
        if (!fk) continue;
        if (!bestFork || (fk.isRoyalFork && !bestFork.isRoyalFork) || fk.primaryTarget.value > bestFork.primaryTarget.value) {
            bestFork = fk;
        }
    }
    if (bestFork) {
        return { mateSan: null, fork: bestFork, harassedQueenSq };
    }

    return null;
}

function findMateIn1(fen, color) {
    const turnFen = withTurn(fen, color);
    const b = safeBoard(turnFen);
    if (!b || b.in_check()) return null;
    return b.moves({ verbose: true }).find(m => m.san.includes('#')) || null;
}

/**
 * Deterministic mate-in-1 safety guard: returns the opponent's immediate checkmate-in-1 move
 * if playing `moveObj` on `fen` allows mate-in-1 on the very next ply, otherwise `null`.
 */
function allowsOpponentMateIn1(fen, moveObj) {
    if (!fen || !moveObj) return null;
    let step = null;
    if (typeof moveObj === 'string') {
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveObj)) {
            step = playUci(fen, moveObj);
        } else {
            const clone = safeBoard(fen);
            const mv = clone ? tryPlaySanOnBoard(clone, moveObj) : null;
            if (mv) step = { chess: clone, move: mv, fen: clone.fen() };
        }
    } else if (moveObj.from && moveObj.to) {
        step = playUci(fen, moveObj.from + moveObj.to + (moveObj.promotion || ''));
    }
    if (!step || step.chess.in_checkmate() || step.chess.in_stalemate()) return null;
    return step.chess.moves({ verbose: true }).find(om => om.san.includes('#')) || null;
}

function verifyRelativePinRefutation(baseFen, move, moverCol, playerColor) {
    if (!baseFen || !move) return null;
    const pins = relativePins(baseFen, moverCol);
    const pin = pins.find(p => p.pinned === move.from && !p.raySquares.includes(move.to));
    if (!pin) return null;
    const uci = move.from + move.to + (move.promotion || '');
    const afterMove = playUci(baseFen, uci);
    if (!afterMove) return null;
    const pinnerCap = playUci(afterMove.fen, pin.pinner + pin.behind);
    if (!pinnerCap) return null;
    const seeWin = pinAwareSee(afterMove.fen, pin.pinner, pin.behind);
    const winsBehind = pin.isAbsolute || seeWin >= 1 || VALUE[pin.behindType] > VALUE[pin.pinnerType];
    if (!winsBehind) return null;

    const cleanSan = String(move.san || '').replace(/^\.+/, '');
    const pinnerOwner = ownerOf(other(moverCol), playerColor);
    const pinnedOwner = ownerOf(moverCol, playerColor);
    const capSan = pinnerCap.move.san;
    const actionText = move.captured ? `taking on ${move.to}` : `playing ${cleanSan}`;
    const winnerPronoun = moverCol === playerColor ? 'them' : 'you';
    const summary = `${cap(pinnedOwner)} ${NAMES[pin.pinnedType]} on ${pin.pinned} is pinned to ${pinnedOwner} ${NAMES[pin.behindType]} on ${pin.behind} by ${pinnerOwner} ${NAMES[pin.pinnerType]} on ${pin.pinner} — ${actionText} lets ${winnerPronoun} win ${pinnedOwner} ${NAMES[pin.behindType]} with ${capSan}.`;
    return {
        pin,
        pinnerCapSan: capSan,
        seeWin,
        summary
    };
}

/**
 * Board-verified double-attack/fork loss check:
 * Verifies via chess.js on `afterFen` that:
 *   1. Both `t1` and `t2` occupy their squares and are actually attacked by `fork.moverSquare`,
 *   2. The forking piece cannot be captured cleanly (SEE >= 0),
 *   3. `t1` is genuinely threatened and has at least one safe legal retreat, AND
 *   4. NO safe retreat of `t1` neutralizes the attack on `t2` (i.e. on `t1`'s safest retreats,
 *      `t2` actually loses material: pinAwareSee >= 1 or undefended/under-defended).
 */
export function verifyForkDoubleAttackLoss(afterFen, fork, victimColor = null) {
    if (!afterFen || !fork?.primaryTarget || !fork?.secondaryTarget || !fork?.moverSquare) return false;
    const afterBoard = safeBoard(afterFen);
    if (!afterBoard) return false;
    const t1 = fork.primaryTarget;
    const t2 = fork.secondaryTarget;
    if (!t1.square || !t2.square || t1.square === t2.square || t2.type === 'k') return false;

    const p1 = afterBoard.get(t1.square);
    const p2 = afterBoard.get(t2.square);
    if (!p1 || !p2) return false;
    const vicCol = victimColor === 'w' || victimColor === 'b' ? victimColor : p1.color;
    const oppCol = other(vicCol);
    if (p1.color !== vicCol || p1.type !== t1.type) return false;
    if (p2.color !== vicCol || p2.type !== t2.type) return false;

    const moverPiece = afterBoard.get(fork.moverSquare);
    if (!moverPiece || moverPiece.color !== oppCol) return false;

    // 1. Both targets must actually be attacked on the post-move board by the forking piece
    const moverAttacks = attacksFrom(afterBoard, fork.moverSquare);
    if (!moverAttacks.includes(t1.square) || !moverAttacks.includes(t2.square)) return false;
    if (attackersOf(afterBoard, t1.square, oppCol).length === 0 || attackersOf(afterBoard, t2.square, oppCol).length === 0) {
        return false;
    }

    // 2. Forking piece itself must not be cleanly capturable
    if (isForkPieceImmediatelyCapturable(afterBoard, fork.moverSquare, oppCol)) return false;

    // 3. t1 must actually be under genuine threat
    const t1Eval = evaluateAttackedSquare(afterFen, t1.square, vicCol);
    const t1Threatened = t1.type === 'k'
        || t1Eval.bestAttackerSee >= 1
        || t1Eval.isUndefended
        || t1Eval.lacksDefenders;
    if (!t1Threatened) return false;

    // 4. Simulate t1's legal safe retreats and verify moving t1 out of danger ACTUALLY leaves t2 losing material
    const vicTurnFen = afterBoard.turn() === vicCol ? afterFen : withTurn(afterFen, vicCol);
    const vicBoard = safeBoard(vicTurnFen);
    if (!vicBoard) return false;

    const t1Moves = vicBoard.moves({ square: t1.square, verbose: true });
    const safeRetreats = t1Moves.filter(mv => {
        if (t1.type === 'k') return true;
        return pinAwareSee(vicTurnFen, mv.from, mv.to) >= 0;
    });
    if (!safeRetreats.length) return false;

    for (const mv of safeRetreats) {
        // If t1 can safely capture the forking piece or retreat with a safe check, t2 is NOT forced to fall next
        if (mv.to === fork.moverSquare) return false;
        if (mv.san && mv.san.includes('+')) return false;

        const afterRetreat = playUci(vicTurnFen, mv.from + mv.to + (mv.promotion || ''));
        if (!afterRetreat) continue;
        const t2Atks = attackersOf(afterRetreat.chess, t2.square, oppCol);
        if (!t2Atks.length) return false;
        const t2Eval = evaluateAttackedSquare(afterRetreat.fen, t2.square, vicCol);
        const t2StillLoses = t2Eval.bestAttackerSee >= 1 || t2Eval.isUndefended || t2Eval.lacksDefenders;
        if (!t2StillLoses) {
            // Safe retreat mv (e.g. defending t2, blocking the ray, or t2 already adequately defended) saves t2!
            return false;
        }
    }
    return true;
}

/**
 * Checks whether on `afterFen` (after a forcing sacrifice/check landing on `targetSq`),
 * an enemy defender (`defenderColor`) geometrically attacks `targetSq` yet CANNOT legally
 * capture there because it is absolutely pinned to its own king (e.g. Bg7 pinned to Kg8 by Qg6
 * so Rh8+ forces Kxh8).
 */
export function detectPinnedDefenderOnTarget(afterFen, targetSq, defenderColor = null) {
    if (!afterFen || !targetSq || !/^[a-h][1-8]$/.test(targetSq)) return null;
    const afterBoard = safeBoard(afterFen);
    if (!afterBoard) return null;
    const targetOcc = afterBoard.get(targetSq);
    const defCol = (defenderColor === 'w' || defenderColor === 'b')
        ? defenderColor
        : (targetOcc ? other(targetOcc.color) : afterBoard.turn());
    const atkCol = other(defCol);

    const { pinnedOut } = effectiveDefenders(afterFen, targetSq, defCol);
    if (!pinnedOut || !pinnedOut.length) return null;

    const defTurnFen = afterBoard.turn() === defCol ? afterFen : withTurn(afterFen, defCol);
    const defTurnBoard = safeBoard(defTurnFen);
    if (!defTurnBoard) return null;

    const absPins = pinnedOut
        .filter(pd => {
            if (!pd.isAbsolute || pd.behindType !== 'k') return false;
            if (!pd.pinned || !pd.pinner || !pd.behind || pd.pinned === pd.behind) return false;
            const pDef = afterBoard.get(pd.pinned);
            const pPin = afterBoard.get(pd.pinner);
            if (!pDef || pDef.color !== defCol || !pPin || pPin.color !== atkCol) return false;
            // Verify via chess.js that the pinned piece genuinely cannot legally capture on targetSq
            const canLegallyCapture = defTurnBoard.moves({ square: pd.pinned, verbose: true })
                .some(mv => mv.to === targetSq);
            return !canLegallyCapture;
        })
        .sort((a, b) => (VALUE[b.pinnedType] || 0) - (VALUE[a.pinnedType] || 0));

    if (!absPins.length) return null;
    const pd = absPins[0];
    const defLabel = `${PIECE_SAN_LETTER[pd.pinnedType] || ''}${pd.pinned}`;
    const kingLabel = `K${pd.behind}`;
    const pinnerLabel = `${PIECE_SAN_LETTER[pd.pinnerType] || ''}${pd.pinner}`;
    return {
        piece: pd.pinnedType,
        square: pd.pinned,
        pinnerPiece: pd.pinnerType,
        pinnerSquare: pd.pinner,
        kingSquare: pd.behind,
        targetSquare: targetSq,
        isAbsolute: true,
        summary: `${defLabel} cannot capture on ${targetSq} because it is pinned to ${kingLabel} by ${pinnerLabel}.`
    };
}

function verifyPinnedDefenderOnCapture(baseFen, move, moverCol, playerColor) {
    if (!baseFen || !move || !move.captured) return null;
    const oppCol = other(moverCol);
    const { pinnedOut } = effectiveDefenders(baseFen, move.to, oppCol);
    if (!pinnedOut.length) return null;
    const afterMove = playUci(baseFen, move.from + move.to + (move.promotion || ''));
    if (!afterMove) return null;

    for (const pd of pinnedOut) {
        const recap = playUci(afterMove.fen, pd.defender + move.to);
        if (!recap) continue;
        const pinnerCap = playUci(recap.fen, pd.pinner + pd.behind);
        if (!pinnerCap) continue;
        const seeWin = pinAwareSee(recap.fen, pd.pinner, pd.behind);
        if (!(pd.isAbsolute || seeWin >= 1 || VALUE[pd.behindType] > VALUE[pd.pinnerType])) continue;

        const pinnedOwner = ownerOf(oppCol, playerColor);
        const pinnerOwner = ownerOf(moverCol, playerColor);
        const winnerPronoun = moverCol === playerColor ? 'you' : 'them';
        const recapSan = recap.move.san;
        const capSan = pinnerCap.move.san;
        const summary = `${cap(pinnedOwner)} ${NAMES[pd.pinnedType]} on ${pd.pinned} is pinned to ${pinnedOwner} ${NAMES[pd.behindType]} on ${pd.behind} by ${pinnerOwner} ${NAMES[pd.pinnerType]} on ${pd.pinner} — taking back on ${move.to} with ${recapSan} lets ${winnerPronoun} win ${pinnedOwner} ${NAMES[pd.behindType]} with ${capSan}.`;
        return {
            pin: pd,
            recapSan,
            pinnerCapSan: capSan,
            summary
        };
    }
    return null;
}

function detectTrappedPieceInPv(frames, victimColor) {
    if (!frames || !frames.length) return null;
    const oppColor = other(victimColor);
    const rootFen = frames[0].beforeFen;
    const rootTurnFen = withTurn(rootFen, victimColor);
    const rootTurnBoard = safeBoard(rootTurnFen);

    for (let idx = 0; idx < Math.min(6, frames.length); idx++) {
        const f = frames[idx];
        if (f.move.color !== oppColor) continue;
        const afterTurnFen = withTurn(f.afterFen, victimColor);
        const afterTurnBoard = safeBoard(afterTurnFen);
        // When the victim's king is in check (e.g. from a royal fork like Nc7+), other pieces have 0 legal moves
        // only because the check must be answered — never misclassify a royal fork as a trapped piece!
        if (!afterTurnBoard || afterTurnBoard.in_check()) continue;

        for (const s of allSquares()) {
            const p = f.after.get(s);
            if (!p || p.color !== victimColor || p.type === 'p' || p.type === 'k') continue;
            // Piece must be threatened/attacked on its square (by a pawn/lower-value piece or undefended)
            const atks = attackersOf(f.after, s, oppColor);
            if (!atks.length) continue;
            const threatenedByCheaper = atks.some(asq => {
                const ap = f.after.get(asq);
                return ap && VALUE[ap.type] < VALUE[p.type];
            });
            const { real: defs } = effectiveDefenders(f.afterFen, s, victimColor);
            if (!threatenedByCheaper && defs.length > 0) continue;

            // Check if piece has 0 safe moves now
            const legalsNow = afterTurnBoard.moves({ square: s, verbose: true });
            const safeNow = legalsNow.filter(m => pinAwareSee(afterTurnFen, m.from, m.to) >= 0);
            if (safeNow.length > 0) continue;

            // Confirm the piece existed and had >= 1 safe escape before the PV started (so it actually got trapped)
            if (rootTurnBoard && f.before.get(s)?.type === p.type && f.before.get(s)?.color === victimColor) {
                const legalsBefore = rootTurnBoard.moves({ square: s, verbose: true });
                const safeBefore = legalsBefore.filter(m => pinAwareSee(rootTurnFen, m.from, m.to) >= 0);
                if (safeBefore.length === 0 && idx === 0) continue;
            }

            return {
                square: s,
                type: p.type,
                trapMoveSan: f.move.san,
                trapPlyIndex: idx,
                pvSeq: plainSanSeq(frames.slice(0, idx + 1))
            };
        }
    }
    return null;
}

function detectBackRank(afterBoard, move) {
    if (!afterBoard.in_check()) return false;
    const victimColor = other(move.color);
    const backRank = victimColor === 'w' ? '1' : '8';
    const kingSq = allSquares().find(s => afterBoard.get(s)?.type === 'k' && afterBoard.get(s).color === victimColor);
    if (!kingSq || kingSq[1] !== backRank) return false;
    if (move.to[1] !== backRank || (move.piece !== 'r' && move.piece !== 'q')) return false;
    // Never claim the king is boxed in behind its pawns if it already has an empty safe flight square on rank 2/7!
    if (hasBackRankFlightSquare(afterBoard, kingSq, victimColor)) return false;
    const [kf, kr] = fr(kingSq);
    const stepY = victimColor === 'w' ? 1 : -1;
    let blockedAhead = 0;
    let aheadCount = 0;
    for (const df of [-1, 0, 1]) {
        const nx = kf + df;
        const ny = kr + stepY;
        if (nx < 0 || nx > 7 || ny < 0 || ny > 7) continue;
        aheadCount++;
        const p = afterBoard.get(sq(nx, ny));
        if (p && p.color === victimColor && p.type === 'p') blockedAhead++;
    }
    return aheadCount > 0 && blockedAhead >= Math.min(2, aheadCount);
}

function computeSecondTurnDepth({
    frames,
    motif,
    mateIn,
    trappedPiece,
    disc,
    fork,
    secondPlyThreat,
    losesPiece,
    exactCap0,
    moverColor,
    oppColor,
    playerColor,
    baseFen = '',
    movedSan = ''
}) {
    if (!frames || !frames.length) return '';
    const f0 = frames[0];
    const m0 = f0.move;
    const cleanSan0 = String(m0.san || '').replace(/^\.+/, '');
    const oppSide = SIDE[oppColor];
    const victimOwner = ownerOf(moverColor, playerColor);
    const oppOwner = ownerOf(oppColor, playerColor);

    // 1. Trapped piece (e.g. ct_05 Noah's Ark: c5 hits Qd4 -> Qe3 -> c4 traps Bb3!)
    if (motif === 'TRAPPED_PIECE' && trappedPiece) {
        const hitByM0 = attacksFrom(f0.after, m0.to)
            .map(s => ({ s, p: f0.after.get(s) }))
            .filter(x => x.p && x.p.color === moverColor && x.p.type !== 'k' && x.p.type !== 'p')
            .sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type])[0] || null;
        const reply1 = frames[1]?.move?.san ? String(frames[1].move.san).replace(/^\.+/, '') : '';
        if (trappedPiece.trapPlyIndex > 0) {
            const tempoClause = hitByM0 && reply1
                ? `hits ${victimOwner} ${NAMES[hitByM0.p.type]} on ${hitByM0.s} (forcing a move like ${reply1}), `
                : (reply1 ? `forces ${reply1}, and ` : '');
            return `After ${cleanSan0} ${tempoClause}${trappedPiece.trapMoveSan} shuts the door — ${victimOwner} ${NAMES[trappedPiece.type]} on ${trappedPiece.square} has no safe square left and falls next.`;
        }
        return `${cleanSan0} cuts off every retreat square for ${victimOwner} ${NAMES[trappedPiece.type]} on ${trappedPiece.square}, so it has no safe escape left.`;
    }

    // 2. Discovered check (e.g. ct_08 Petrov: Nc6+ checks Ke8 from Qe2 AND hits Qd8 -> Be7/Qe7 still drops Qd8 to Nxd8!)
    if (motif === 'DISCOVERED_CHECK' && disc) {
        const legalReplies = f0.after.moves({ verbose: true });
        const replySans = legalReplies.slice(0, 3).map(m => m.san);
        const replyDesc = replySans.length
            ? (replySans.length === 1 ? `only ${replySans[0]}` : `blocking with ${replySans.slice(0, 2).join(' or ')}`)
            : 'getting out of check';
        if (disc.moverHit) {
            const capSan = frames[2]?.move?.san && frames[2].move.to === disc.moverHit.square
                ? frames[2].move.san
                : `${PIECE_SAN_LETTER[m0.piece] || ''}x${disc.moverHit.square}`;
            // Verify if the threatened piece itself can interpose (e.g. Qe7) and still gets captured
            const selfBlock = legalReplies.find(m => m.from === disc.moverHit.square);
            let selfBlockNote = '';
            if (selfBlock) {
                const afterBlock = playUci(f0.afterFen, selfBlock.from + selfBlock.to + (selfBlock.promotion || ''));
                if (afterBlock) {
                    const winCaps = afterBlock.chess.moves({ verbose: true })
                        .filter(m => m.to === selfBlock.to && m.captured)
                        .sort((a, b) => (VALUE[a.piece] || 0) - (VALUE[b.piece] || 0));
                    if (winCaps.length) {
                        selfBlockNote = ` (and even ${selfBlock.san} drops it to ${winCaps[0].san})`;
                    }
                }
            }
            return `Because ${cleanSan0} gives check from ${oppOwner} ${NAMES[disc.slider.type]} on ${disc.slider.square} while hitting ${victimOwner} ${NAMES[disc.moverHit.type]} on ${disc.moverHit.square} at the same time, you have to respond to the check (${replyDesc}), leaving ${victimOwner} ${NAMES[disc.moverHit.type]} to fall to ${capSan}${selfBlockNote}.`;
        }
        return `Because ${cleanSan0} delivers discovered check from ${oppOwner} ${NAMES[disc.slider.type]} on ${disc.slider.square}, you are forced to clear the check (${replyDesc}) before saving anything else.`;
    }

    // 3. Back-rank mate / forced mate (e.g. ct_06 Qxb7?? -> Rd1#, nd_08 Re7?? -> Rd1+, Re1, Rxe1#)
    if (motif === 'BACK_RANK_MATE' || motif === 'BACK_RANK') {
        if (mateIn && mateIn >= 2 && frames.length >= 3) {
            return `After ${cleanSan0}, ${moverColor === playerColor ? 'your' : 'their'} only reply is ${frames[1].move.san}, and then ${frames[2].move.san} delivers checkmate because ${victimOwner} king has no escape square off the back rank.`;
        }
        const refBoard = safeBoard(baseFen) || f0.before;
        const backRank = moverColor === 'w' ? '1' : '8';
        const kingSq = refBoard
            ? allSquares().find(s => refBoard.get(s)?.type === 'k' && refBoard.get(s).color === moverColor)
            : null;
        let shieldText = 'its own pawns';
        if (refBoard && kingSq && kingSq[1] === backRank) {
            const [kf, kr] = fr(kingSq);
            const stepY = moverColor === 'w' ? 1 : -1;
            const shieldSqs = [];
            for (const df of [-1, 0, 1]) {
                const nx = kf + df;
                const ny = kr + stepY;
                if (nx < 0 || nx > 7 || ny < 0 || ny > 7) continue;
                const s = sq(nx, ny);
                const occ = refBoard.get(s);
                if (occ && occ.color === moverColor && occ.type === 'p') shieldSqs.push(s);
            }
            if (shieldSqs.length) shieldText = `its ${shieldSqs.join('-')} pawns`;
        }
        // Dynamically find legal luft & back-rank defensive alternatives on baseFen that actually stop mate-in-1!
        let defenseClause = 'create an escape square for your king or keep a piece guarding the back rank first';
        const baseBoard = safeBoard(baseFen);
        if (baseBoard && baseBoard.turn() === moverColor) {
            const baseLegals = baseBoard.moves({ verbose: true });
            const stopsMate = m => {
                const st = playUci(baseFen, m.from + m.to + (m.promotion || ''));
                return Boolean(st && !findMateIn1(st.fen, oppColor));
            };
            const luftMoves = baseLegals
                .filter(m => m.piece === 'p' && !m.captured && kingSq && chebyshevDist(m.from, kingSq) === 1 && Math.abs(Number(m.to[1]) - Number(m.from[1])) === 1)
                .filter(stopsMate)
                .sort((a, b) => {
                    const rankPref = s => (s[0] === 'h' ? 0 : s[0] === 'g' ? 1 : 2);
                    return rankPref(a.from) - rankPref(b.from);
                })
                .map(m => m.san);
            const rankGuards = baseLegals
                .filter(m => {
                    if (m.to[1] !== backRank || m.captured) return false;
                    if (m.piece === 'r' || m.piece === 'q') return true;
                    if (m.piece === 'k') {
                        // Only recommend a king step on the back rank if it actually opens an off-back-rank escape square (e.g. Kf1 opening e2, NOT Kh1!)
                        const st = playUci(baseFen, m.from + m.to);
                        if (!st) return false;
                        const [kf, kr] = fr(m.to);
                        const ny = kr + (moverColor === 'w' ? 1 : -1);
                        return [-1, 0, 1].some(df => {
                            const nx = kf + df;
                            if (nx < 0 || nx > 7 || ny < 0 || ny > 7) return false;
                            const occ = st.chess.get(sq(nx, ny));
                            return !occ || occ.color !== moverColor;
                        });
                    }
                    return false;
                })
                .filter(stopsMate)
                .sort((a, b) => {
                    const pOrd = { r: 0, q: 1, k: 2 };
                    return (pOrd[a.piece] ?? 3) - (pOrd[b.piece] ?? 3);
                })
                .map(m => m.san);
            const rankLabel = backRank === '1' ? '1st rank' : '8th rank';
            if (luftMoves.length && rankGuards.length) {
                defenseClause = `create luft first with ${luftMoves.slice(0, 2).join(' or ')} (or guard the ${rankLabel} with ${rankGuards.slice(0, 2).join(' or ')}) before grabbing pawns`;
            } else if (luftMoves.length) {
                defenseClause = `create luft first with ${luftMoves.slice(0, 2).join(' or ')} so ${victimOwner} king has an escape square`;
            } else if (rankGuards.length) {
                defenseClause = `keep the ${rankLabel} covered first with ${rankGuards.slice(0, 2).join(' or ')}`;
            }
        }
        const rankLabel = backRank === '1' ? '1st rank' : '8th rank';
        return `${cap(victimOwner)} king on ${kingSq || 'the back rank'} is boxed in behind ${shieldText}, so leaving the ${rankLabel} allows ${cleanSan0} immediately — ${defenseClause}.`;
    }

    if (motif === 'FORCED_MATE' && mateIn && mateIn >= 2) {
        if (mateIn === 2 && frames.length >= 3 && frames[2]?.after?.in_checkmate()) {
            return `After ${cleanSan0}, ${frames[1].move.san} is forced and ${frames[2].move.san} delivers checkmate.`;
        }
        return `After ${cleanSan0}, the forcing attack leaves ${victimOwner} king with no escape from checkmate.`;
    }

    // 4. Fork & 2nd-ply fork threat (e.g. ct_03 Qxb2 -> Nb5 -> Nc7+)
    if (motif === 'FORK_THREAT' && secondPlyThreat?.fork) {
        const fk = secondPlyThreat.fork;
        return `If you don't stop ${fk.moveSan}, it forks ${formatForkTargetsText(fk, victimOwner)} on the very next move.`;
    }
    if (motif === 'FORK' && fork) {
        const t1 = fork.primaryTarget;
        const t2 = fork.secondaryTarget;
        if (m0.flags && m0.flags.includes('e') && f0.beforeFen) {
            const ep = describeEnPassantMove(f0.beforeFen, m0, playerColor);
            if (ep?.summary) return ep.summary;
        }
        // Only emit double-attack fork depth when the forking move is actually legal on the root board
        // (never from a hypothetical/post-reply sub-board where a pawn capture like cxd5 is not yet legal!).
        const isRootBoardMove = Boolean(!baseFen || !f0.beforeFen || f0.beforeFen.split(' ')[0] === baseFen.split(' ')[0]);
        if (isRootBoardMove && f0.afterFen && verifyForkDoubleAttackLoss(f0.afterFen, fork, moverColor)) {
            return `Moving ${victimOwner} ${NAMES[t1.type]} on ${t1.square} out of danger leaves ${victimOwner} ${NAMES[t2.type]} on ${t2.square} to fall next.`;
        }
        return '';
    }

    // 5. Equal trade recapture needs no extra losing-piece depth
    if (motif === 'EQUAL_TRADE') {
        return '';
    }

    // 5b. Hanging piece / winning capture (e.g. ct_01 Bxg2 -> Kxg2, ct_04 Qxe3 -> fxe3)
    if (losesPiece && exactCap0) {
        if (baseFen) {
            const targetPin = relativePins(baseFen, oppColor).find(p => p.pinned === m0.to);
            if (targetPin) {
                return `A pin only stops the pinned ${m0.to} ${NAMES[targetPin.pinnedType]} itself from moving off the line — it does not freeze ${oppOwner} ${NAMES[m0.piece]} on ${m0.from}, which recaptures cleanly with ${cleanSan0}.`;
            }
        }
        if (losesPiece.undefended) {
            const baseBoardCheck = baseFen ? safeBoard(baseFen) : null;
            const pieceAlreadyOnTarget = Boolean(
                baseBoardCheck && baseBoardCheck.get(m0.to)?.color === moverColor && baseBoardCheck.get(m0.to)?.type === losesPiece.type
            );
            const cleanMoved = String(movedSan || '').replace(/^\.+/, '');
            if (!pieceAlreadyOnTarget && cleanMoved) {
                return `Because ${oppOwner} ${NAMES[m0.piece]} on ${m0.from} guards ${m0.to} and nothing backs up ${cleanMoved}, ${oppSide} plays ${cleanSan0} and wins ${victimOwner} ${NAMES[losesPiece.type]} for free.`;
            }
            return `Because ${oppOwner} ${NAMES[m0.piece]} on ${m0.from} guards ${m0.to} and nothing backs up ${losesPiece.label}, ${oppSide} plays ${cleanSan0} and wins ${victimOwner} ${NAMES[losesPiece.type]} for free.`;
        }
        if (VALUE[exactCap0] > VALUE[m0.piece]) {
            return `Even if you recapture on ${m0.to}, you lose the trade badly because ${oppOwner} ${NAMES[m0.piece]} is worth far less than ${losesPiece.label}.`;
        }
    }

    // 6. General follow-up idea (describe the concrete verified threat/idea — NEVER dump raw multi-move PV strings or false "in control"!)
    const verifiedIdea = f0.beforeFen ? describeVerifiedMoveReason(f0.beforeFen, m0, oppColor) : '';
    if (verifiedIdea && !/keeps the pieces active and coordinated/i.test(verifiedIdea)) {
        return `${cleanSan0} ${verifiedIdea}.`;
    }
    return '';
}

/**
 * Deterministic attacked-square evaluator:
 * - Always counts an adjacent friendly king as a real defender (e.g. Kg8 defending g7 — NEVER "no real defenders"!).
 * - Never claims a piece "lacks enough defenders" when realDefenders >= attackers and pinAwareSee <= 0
 *   (e.g. Bb2 defending e5 against Nxe5!).
 */
export function evaluateAttackedSquare(fen, square, defenderColor = null) {
    const board = safeBoard(fen);
    if (!board || !square || !/^[a-h][1-8]$/.test(square)) {
        return {
            exists: false,
            square: square || '',
            attackers: [],
            realDefenders: [],
            pinnedOutDefenders: [],
            attackerCount: 0,
            defenderCount: 0,
            bestAttackerSee: 0,
            isUndefended: false,
            isAdequatelyDefended: true,
            lacksDefenders: false,
            isHanging: false
        };
    }
    const piece = board.get(square);
    if (!piece) {
        return {
            exists: false,
            square,
            attackers: [],
            realDefenders: [],
            pinnedOutDefenders: [],
            attackerCount: 0,
            defenderCount: 0,
            bestAttackerSee: 0,
            isUndefended: false,
            isAdequatelyDefended: true,
            lacksDefenders: false,
            isHanging: false
        };
    }
    const defCol = defenderColor === 'w' || defenderColor === 'b' ? defenderColor : piece.color;
    const oppCol = other(defCol);
    const enemyAttackers = attackersOf(board, square, oppCol)
        .map(s => ({ square: s, type: board.get(s)?.type }))
        .filter(a => a.type);

    const { real: rawReal, pinnedOut } = effectiveDefenders(fen, square, defCol);
    const pinnedSet = new Set((pinnedOut || []).map(p => p.defender));
    const realDefenders = rawReal.slice();
    // Cross-check direct board defenders so a doubly-defended square (e.g. d6 guarded by Kd7 + Bf8)
    // can NEVER miss a real non-pinned defender or be labeled "undefended".
    for (const defSq of attackersOf(board, square, defCol)) {
        if (defSq === square || pinnedSet.has(defSq)) continue;
        if (!realDefenders.includes(defSq)) realDefenders.push(defSq);
    }
    // Guarantee an adjacent friendly king is ALWAYS included as a real defender (e.g. Kg8 defending g7, Kd7 defending d6!)
    const kingSq = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === defCol);
    if (kingSq && kingSq !== square && chebyshevDist(kingSq, square) === 1 && !realDefenders.includes(kingSq)) {
        realDefenders.push(kingSq);
    }
    realDefenders.sort((a, b) => (VALUE[board.get(a)?.type] || 0) - (VALUE[board.get(b)?.type] || 0));

    let bestAttackerSee = 0;
    if (piece.type !== 'k' && enemyAttackers.length > 0) {
        const oppTurnFen = withTurn(fen, oppCol);
        bestAttackerSee = -99;
        for (const a of enemyAttackers) {
            const seeVal = pinAwareSee(oppTurnFen, a.square, square);
            if (seeVal > bestAttackerSee) bestAttackerSee = seeVal;
        }
        if (bestAttackerSee === -99) bestAttackerSee = 0;
    }

    const attackerCount = enemyAttackers.length;
    const defenderCount = realDefenders.length;
    const isDefended = defenderCount >= 1;
    const isDoublyDefended = defenderCount >= 2;
    const isUndefended = piece.type !== 'k' && defenderCount === 0;
    const isAdequatelyDefended = piece.type === 'k' || (defenderCount >= attackerCount && bestAttackerSee <= 0);
    const attackedByCheaper = piece.type !== 'k' && enemyAttackers.some(a => VALUE[a.type] < VALUE[piece.type]);
    const lacksDefenders = piece.type !== 'k' && attackerCount > 0 && bestAttackerSee >= 1 && defenderCount < attackerCount;
    const isHanging = piece.type !== 'k' && attackerCount > 0 && (isUndefended || attackedByCheaper || bestAttackerSee >= 1);

    return {
        exists: true,
        square,
        type: piece.type,
        color: defCol,
        attackers: enemyAttackers,
        realDefenders,
        pinnedOutDefenders: pinnedOut,
        attackerCount,
        defenderCount,
        bestAttackerSee,
        isDefended,
        isDoublyDefended,
        isUndefended,
        isAdequatelyDefended,
        lacksDefenders,
        isHanging
    };
}

/**
 * Multi-Ply Causal Payoff Synthesizer:
 * Simulates up to `maxPlies` (default 3; extends by 1 ply if next move in `pvSans` is checkmate `#`)
 * on a real `new Chess(fen)` and detects the concrete tactical payoff:
 *   1. Forced mate payoff (e.g. Qg4+ -> Kh8 -> Bf6#, Rh8+ -> Kxh8 -> Qh7#, Qf6+ -> Kg8 -> Bh6 -> Qg7#)
 *   2. Zwischenzug / in-between check payoff (e.g. Bxh7+ -> Kxh7 -> Rxd4, Bxd7+ -> Qxd7 -> cxd4)
 *   3. Double attack / fork payoff (including piece + vulnerable king-wing pawn threatening rook/mate, e.g. Nxe5 -> Qg5 hitting Ne5 + g2 -> Rh1!)
 *   4. Trapped piece / material loss payoff (e.g. Bxb2 -> Nc3 trapping the bishop, or Bxa1 Qxa1)
 *   5. Recapture / trade stop fallacy ("Grocery Store Rule": e.g. Bxa6 -> bxa6 -> Rxa6 where Black is NOT forced to play Qxa6)
 *   6. Clean net material win across 2-3 plies
 *   7. Verified plain-English positional idea (NEVER raw PV dumps!)
 */
export function explainCausalSequence(fen, pvSans = [], playerColor = null, { maxPlies = 3, eloBand = '1000-1300' } = {}) {
    const rootBoard = safeBoard(fen);
    if (!rootBoard) return null;

    const rawTokens = Array.isArray(pvSans)
        ? pvSans
        : (typeof pvSans === 'string' ? pvSans.split(/[\s,]+/).filter(Boolean) : []);
    if (!rawTokens.length) return null;

    const me = playerColor === 'w' || playerColor === 'b' ? playerColor : rootBoard.turn();
    const isLowElo = eloBand === '0-600' || eloBand === '600-1000';
    const hardLimit = Math.max(1, Math.min(6, Number(maxPlies) || 3));

    const sim = new Chess(fen);
    const frames = [];
    for (let i = 0; i < rawTokens.length && i < Math.min(6, hardLimit + 1); i++) {
        // Allow 1 extra ply beyond maxPlies ONLY if the next token delivers checkmate `#`
        // OR immediately recaptures on the same square as the previous capture (e.g. Bxb2 -> Nc3 -> Bxa1 -> Qxa1)!
        const rawTok = String(rawTokens[i] || '').trim();
        if (i >= hardLimit) {
            const prevFrame = frames[frames.length - 1];
            const prevWasCap = Boolean(prevFrame?.capturedType);
            const tokRecapsSameSq = prevWasCap && (
                (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(rawTok) && rawTok.slice(2, 4) === prevFrame.move.to)
                || (rawTok.includes('x') && rawTok.includes(prevFrame.move.to))
            );
            if (!rawTok.includes('#') && !tokRecapsSameSq) break;
        }
        const beforeFen = sim.fen();
        const beforeBoard = new Chess(beforeFen);
        let mv = null;
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(rawTok)) {
            mv = sim.move({ from: rawTok.slice(0, 2), to: rawTok.slice(2, 4), promotion: rawTok[4] });
        } else {
            mv = tryPlaySanOnBoard(sim, rawTok);
        }
        if (!mv) break;
        const afterFen = sim.fen();
        frames.push({
            ply: i,
            move: mv,
            beforeFen,
            afterFen,
            before: beforeBoard,
            after: new Chess(afterFen),
            capturedType: exactCapturedType(beforeBoard, mv)
        });
        if (sim.in_checkmate()) break;
    }

    if (!frames.length) return null;

    const ply0Col = frames[0].move.color;
    const ply0Opp = other(ply0Col);
    const startMat = materialBalance(rootBoard, ply0Col);
    const endMat = materialBalance(frames[frames.length - 1].after, ply0Col);
    const netMaterialDelta = endMat - startMat;
    const sanList = frames.map(f => String(f.move.san || '').replace(/^\.+/, ''));
    const sanSeq = sanList.join(' -> ');

    // Helper: detect piece + vulnerable pawn double attack (e.g. Qg5 hitting Ne5 AND g2 pawn threatening Qxg2 + Rh1!)
    const detectDoubleAttackOnFrame = (frame) => {
        if (!frame) return null;
        const m = frame.move;
        const atkCol = m.color;
        const vicCol = other(atkCol);
        const afterB = frame.after;
        const afterF = frame.afterFen;
        if (isForkPieceImmediatelyCapturable(afterB, m.to, atkCol, m)) return null;
        const stdFork = detectMoveFork(afterB, m, atkCol);
        if (stdFork) {
            return {
                isStandardFork: true,
                moverSan: String(m.san || '').replace(/^\.+/, ''),
                moverColor: atkCol,
                victimColor: vicCol,
                t1: { square: stdFork.primaryTarget.square, type: stdFork.primaryTarget.type, note: '' },
                t2: { square: stdFork.secondaryTarget.square, type: stdFork.secondaryTarget.type, note: '' }
            };
        }

        // Check piece + vulnerable pawn (g2/g7/f2/f7/b2/b7 or undefended pawn) threatening rook/mate behind it!
        const hits = attacksFrom(afterB, m.to);
        const pieceTargets = [];
        const pawnTargets = [];
        for (const tSq of hits) {
            const tp = afterB.get(tSq);
            if (!tp || tp.color !== vicCol || tp.type === 'k') continue;
            const sqInfo = evaluateAttackedSquare(afterF, tSq, vicCol);
            if (tp.type !== 'p') {
                const worthHitting = sqInfo.isUndefended || VALUE[tp.type] > VALUE[m.piece] || VALUE[tp.type] >= 5 || sqInfo.bestAttackerSee >= 1;
                if (worthHitting) {
                    pieceTargets.push({ square: tSq, type: tp.type, value: VALUE[tp.type], undefended: sqInfo.isUndefended, note: '' });
                }
            } else {
                // Simulate capturing this pawn as `atkCol` to see if it threatens a rook/queen/checkmate (e.g. Qxg2 hitting Rh1!)
                const atkTurnFen = withTurn(afterF, atkCol);
                const atkTurnBoard = safeBoard(atkTurnFen);
                let secondaryThreat = '';
                let threatScore = 0;
                if (atkTurnBoard && !atkTurnBoard.in_check()) {
                    const capStep = playUci(atkTurnFen, m.to + tSq);
                    if (capStep) {
                        if (capStep.chess.in_checkmate()) {
                            secondaryThreat = `threatening ${capStep.move.san} checkmate`;
                            threatScore = 100;
                        } else {
                            const followHits = attacksFrom(capStep.chess, tSq)
                                .map(s2 => ({ s2, p2: capStep.chess.get(s2) }))
                                .filter(x => x.p2 && x.p2.color === vicCol && (x.p2.type === 'r' || x.p2.type === 'q' || x.p2.type === 'k')
                                    && !pieceTargets.some(pt => pt.square === x.s2))
                                .sort((a, b) => VALUE[b.p2.type] - VALUE[a.p2.type]);
                            const capSee = pinAwareSee(atkTurnFen, m.to, tSq);
                            if (followHits.length && (capSee >= 0 || sqInfo.isUndefended)) {
                                const fh = followHits[0];
                                const capSanClean = String(capStep.move.san || '').replace(/^\.+/, '');
                                secondaryThreat = `threatening ${capSanClean} and ${ownerOf(vicCol, me)} ${NAMES[fh.p2.type]} on ${fh.s2}`;
                                threatScore = 50 + VALUE[fh.p2.type] + (sqInfo.isUndefended ? 10 : 0);
                            } else if (sqInfo.isUndefended && capSee >= 0 && ['g2', 'g7', 'f2', 'f7', 'b2', 'b7', 'e4', 'e5', 'd4', 'd5'].includes(tSq)) {
                                const capSanClean = String(capStep.move.san || '').replace(/^\.+/, '');
                                secondaryThreat = `threatening ${capSanClean}`;
                                threatScore = 20;
                            }
                        }
                    }
                }
                if (threatScore >= 20) {
                    pawnTargets.push({ square: tSq, type: 'p', value: 1, threatScore, note: secondaryThreat });
                }
            }
        }
        pieceTargets.sort((a, b) => b.value - a.value || Number(b.undefended) - Number(a.undefended));
        pawnTargets.sort((a, b) => b.threatScore - a.threatScore);

        if (pieceTargets.length >= 1 && pawnTargets.length >= 1) {
            return {
                isStandardFork: false,
                moverSan: String(m.san || '').replace(/^\.+/, ''),
                moverColor: atkCol,
                victimColor: vicCol,
                t1: pieceTargets[0],
                t2: pawnTargets[0]
            };
        }
        return null;
    };

    // 1. FORCED MATE PAYOFF (e.g. Qg4+ -> Kh8 -> Bf6#, Rh8+ -> Kxh8 -> Qh7#, Qf6+ -> Kg8 -> Bh6 -> Qg7#)
    const mateFrameIdx = frames.findIndex(f => f.after.in_checkmate() || f.move.san.includes('#'));
    if (mateFrameIdx >= 0) {
        const mateFrame = frames[mateFrameIdx];
        const mateSan = sanList[mateFrameIdx];
        let summary = '';
        if (mateFrameIdx === 0) {
            summary = `${mateSan} delivers immediate checkmate!`;
        } else if (mateFrameIdx === 2) {
            summary = `${sanList[0]} forces ${sanList[1]}, and ${mateSan} delivers checkmate!`;
        } else if (mateFrameIdx === 1) {
            summary = `After ${sanList[0]}, ${SIDE[mateFrame.move.color]} delivers immediate checkmate with ${mateSan}!`;
        } else {
            summary = `${sanList.slice(0, mateFrameIdx).join(' -> ')} leads to forced checkmate with ${mateSan}!`;
        }
        return {
            kind: 'forced_mate',
            plies: frames.map(f => f.move),
            sanSeq,
            summary,
            targets: [],
            netMaterialDelta,
            isEqualTrade: false,
            matePly: mateFrameIdx + 1,
            isForcedMate: true,
            trappedPiece: null,
            zwischenzug: null
        };
    }

    // 1b. Last ply creates an unstoppable mate-in-1 threat (e.g. Qf6+ -> Kg8 -> Bh6 threatening Qg7#!)
    if (frames.length >= 2) {
        const lastF = frames[frames.length - 1];
        const lastCol = lastF.move.color;
        if (!lastF.after.in_check()) {
            const mate1 = findMateIn1(lastF.afterFen, lastCol);
            if (mate1) {
                const oppReplies = lastF.after.moves({ verbose: true });
                const unstoppable = oppReplies.length > 0 && oppReplies.every(r => {
                    const st = playUci(lastF.afterFen, r.from + r.to + (r.promotion || ''));
                    return Boolean(st && st.chess.moves({ verbose: true }).some(m => m.san.includes('#')));
                });
                if (unstoppable) {
                    const lead = sanList.slice(0, -1).join(' -> ');
                    const summary = `${lead} -> ${sanList[sanList.length - 1]} sets up unstoppable checkmate with ${mate1.san}!`;
                    return {
                        kind: 'forced_mate',
                        plies: frames.map(f => f.move),
                        sanSeq: `${sanSeq} -> ${mate1.san}`,
                        summary,
                        targets: [],
                        netMaterialDelta,
                        isEqualTrade: false,
                        matePly: frames.length + 1,
                        isForcedMate: true,
                        trappedPiece: null,
                        zwischenzug: null
                    };
                }
            }
        }
    }

    // 2. ZWISCHENZUG / IN-BETWEEN CHECK PAYOFF (e.g. Bxh7+ -> Kxh7 -> Rxd4, Bxd7+ -> Qxd7 -> cxd4)
    // Skip royal skewers (e.g. Re1+ -> Kd7 -> Rxe8 where the same slider captures along the check ray!)
    if (frames.length >= 3 && frames[0].move.san.includes('+') && frames[2].move.color === ply0Col) {
        const f0 = frames[0], f1 = frames[1], f2 = frames[2];
        const cap2 = f2.capturedType;
        const isSkewerCheck = Boolean(detectMoveSkewer(f0.beforeFen, f0.move, me));
        if (!isSkewerCheck && cap2 && VALUE[cap2] >= 3 && f2.move.to !== f0.move.to && (netMaterialDelta >= 1 || VALUE[cap2] >= 5)) {
            const zwLabel = isLowElo ? 'in-between check' : 'in-between check (zwischenzug)';
            const targetOwner = ownerOf(ply0Opp, me);
            const targetDesc = `${targetOwner} ${NAMES[cap2]} on ${f2.move.to}`;
            const summary = `Play the ${zwLabel} ${sanList[0]} first — after ${sanList[1]}, ${sanList[2]} wins ${targetDesc} cleanly!`;
            return {
                kind: 'zwischenzug',
                plies: frames.map(f => f.move),
                sanSeq,
                summary,
                targets: [{ square: f2.move.to, type: cap2, color: ply0Opp }],
                netMaterialDelta,
                isEqualTrade: false,
                matePly: null,
                isForcedMate: false,
                trappedPiece: null,
                zwischenzug: {
                    checkSan: sanList[0],
                    replySan: sanList[1],
                    winSan: sanList[2],
                    targetSquare: f2.move.to,
                    targetType: cap2
                }
            };
        }
    }

    // 3. DOUBLE ATTACK / FORK PAYOFF (check ply 1, ply 2 — e.g. 4...Nxe4 5.Nxe4 d5! — AND ply 0)
    for (const checkIdx of [1, 2, 0]) {
        if (checkIdx >= frames.length) continue;
        const da = detectDoubleAttackOnFrame(frames[checkIdx]);
        if (!da) continue;
        const vicOwner = ownerOf(da.victimColor, me);
        const t1Label = `${vicOwner} ${NAMES[da.t1.type]} on ${da.t1.square}`;
        const t2Label = da.t2.type === 'p'
            ? `${vicOwner} ${da.t2.square} pawn${da.t2.note ? ` (${da.t2.note})` : ''}`
            : `${vicOwner} ${NAMES[da.t2.type]} on ${da.t2.square}`;
        const actorReply = da.moverColor === me ? 'you reply' : `${SIDE[da.moverColor]} replies`;
        const prefix = checkIdx >= 1
            ? `After ${sanList.slice(0, checkIdx).join(' -> ')}, ${actorReply} ${da.moverSan}, `
            : `${da.moverSan} `;
        const verb = da.isStandardFork ? 'forking' : 'double-attacking';
        const summary = `${prefix}${verb} both ${t1Label} and ${t2Label}!`;
        return {
            kind: 'double_attack',
            plies: frames.map(f => f.move),
            sanSeq,
            summary,
            targets: [
                { square: da.t1.square, type: da.t1.type, color: da.victimColor },
                { square: da.t2.square, type: da.t2.type, color: da.victimColor }
            ],
            netMaterialDelta,
            isEqualTrade: false,
            matePly: null,
            isForcedMate: false,
            trappedPiece: null,
            zwischenzug: null
        };
    }

    // 4. TRAPPED PIECE PAYOFF (e.g. Bxb2 -> Nc3 trapping Bb2, or Bxa1 Qxa1 material loss!)
    for (let idx = 0; idx < frames.length; idx++) {
        const f = frames[idx];
        const moverSide = f.move.color;
        const vicSide = other(moverSide);
        if (f.after.in_check()) continue;
        const vicTurnFen = withTurn(f.afterFen, vicSide);
        const vicBoard = safeBoard(vicTurnFen);
        if (!vicBoard || vicBoard.in_check()) continue;

        // Check pieces of vicSide (prioritizing piece that just moved on ply idx - 1, like Bb2 after Bxb2 -> Nc3!)
        const prevMovedSq = idx > 0 && frames[idx - 1].move.color === vicSide ? frames[idx - 1].move.to : null;
        const scanSquares = prevMovedSq
            ? [prevMovedSq, ...allSquares().filter(s => s !== prevMovedSq)]
            : allSquares();

        for (const s of scanSquares) {
            const p = f.after.get(s);
            if (!p || p.color !== vicSide || p.type === 'p' || p.type === 'k') continue;
            const legalPieceMoves = vicBoard.moves({ square: s, verbose: true });
            const safeEscapes = legalPieceMoves.filter(lm => {
                if (lm.captured) {
                    // Check if a capture is merely a desperation capture where the piece STILL gets captured immediately (e.g. Bxb2 -> Nc3 -> Bxa1 Qxa1!)
                    const afterCap = playUci(vicTurnFen, lm.from + lm.to + (lm.promotion || ''));
                    const immediatelyRecaptured = Boolean(
                        afterCap && afterCap.chess.moves({ verbose: true }).some(rm => rm.to === lm.to && rm.captured)
                    );
                    if (s === prevMovedSq && immediatelyRecaptured) return false;
                    return pinAwareSee(vicTurnFen, lm.from, lm.to) >= 1;
                }
                return pinAwareSee(vicTurnFen, lm.from, lm.to) >= 0;
            });
            if (safeEscapes.length > 0) continue;

            // Verify piece is actually threatened OR just moved into a corner box (e.g. Bxb2 -> Nc3!)
            const sqInfo = evaluateAttackedSquare(f.afterFen, s, vicSide);
            const justCapturedCornerPawn = Boolean(s === prevMovedSq && idx > 0 && frames[idx - 1].capturedType === 'p');
            const isBoxedIn = sqInfo.isHanging || justCapturedCornerPawn;
            if (!isBoxedIn) continue;

            // Confirm the piece wasn't ALREADY boxed in with 0 safe moves at the root (e.g. undeveloped Ra1 on a1!)
            const rootVicFen = withTurn(fen, vicSide);
            const rootVicBoard = safeBoard(rootVicFen);
            if (rootVicBoard && rootVicBoard.get(s)?.type === p.type && rootVicBoard.get(s)?.color === vicSide) {
                const safeAtRoot = rootVicBoard.moves({ square: s, verbose: true })
                    .filter(lm => pinAwareSee(rootVicFen, lm.from, lm.to) >= 0);
                if (safeAtRoot.length === 0) continue;
            }

            const vicOwner = ownerOf(vicSide, me);
            const lead = idx > 0 ? `After ${sanList.slice(0, idx).join(' -> ')}, ` : '';
            let followClause = '';
            if (frames.length >= idx + 3 && frames[idx + 1].move.from === s && frames[idx + 2].move.to === frames[idx + 1].move.to) {
                followClause = ` — even ${sanList[idx + 1]} runs into ${sanList[idx + 2]}`;
            } else {
                const despCap = legalPieceMoves.find(lm => lm.captured && VALUE[lm.captured] > VALUE[p.type]);
                if (despCap) {
                    const afterDesp = playUci(vicTurnFen, despCap.from + despCap.to);
                    const despRecap = afterDesp?.chess.moves({ verbose: true }).find(rm => rm.to === despCap.to && rm.captured);
                    if (despRecap) {
                        followClause = ` — even ${despCap.san} runs into ${despRecap.san}`;
                    }
                }
            }
            const summary = `${lead}${sanList[idx]} traps ${vicOwner} ${NAMES[p.type]} on ${s} with no safe escape squares${followClause}!`;
            return {
                kind: 'trapped_piece',
                plies: frames.map(frItem => frItem.move),
                sanSeq,
                summary,
                targets: [{ square: s, type: p.type, color: vicSide }],
                netMaterialDelta,
                isEqualTrade: false,
                matePly: null,
                isForcedMate: false,
                trappedPiece: { square: s, type: p.type, color: vicSide },
                zwischenzug: null
            };
        }
    }

    // 5. RECAPTURE / TRADE STOP FALLACY ("Grocery Store Rule": e.g. Bxa6 -> bxa6 -> Rxa6)
    //    AND EQUAL TRADE TAGGING (`Bxe4 -> dxe4`, `Bxf3 -> gxf3`, `Nxc4 -> dxc4` -> `isEqualTrade: true`!)
    if (frames.length >= 2 && frames[0].capturedType && frames[1].capturedType && frames[1].move.to === frames[0].move.to) {
        const targetSq = frames[0].move.to;
        const allSameSqCaps = frames.every(f => f.capturedType && f.move.to === targetSq);
        if (allSameSqCaps) {
            let moverWonPts = 0;
            let moverLostPts = 0;
            for (const f of frames) {
                const pts = VALUE[f.capturedType] || 0;
                if (f.move.color === ply0Col) moverWonPts += pts;
                else moverLostPts += pts;
            }
            const lastF = frames[frames.length - 1];
            const nextSide = lastF.after.turn();
            const nextLegal = lastF.after.moves({ verbose: true });
            const nextRecapsOnSq = nextLegal.filter(m => m.to === targetSq && m.captured);
            const hasNonRecapture = nextLegal.some(m => m.to !== targetSq);
            const recapIsBad = nextRecapsOnSq.length > 0 && nextRecapsOnSq.every(m => pinAwareSee(lastF.afterFen, m.from, targetSq) < 0);
            const opponentNotForced = hasNonRecapture && (nextRecapsOnSq.length === 0 || recapIsBad || nextSide === ply0Opp);

            const netPts = moverWonPts - moverLostPts;
            const isEqualTrade = netPts === 0 && moverWonPts > 0 && moverWonPts === moverLostPts;
            const tallyDesc = `${moverWonPts} pts won vs ${moverLostPts} pts lost`;
            let summary = '';
            if (netPts < 0) {
                summary = `Watch the trade math on ${targetSq} (${sanSeq}): you come out behind (${tallyDesc}), and ${SIDE[ply0Opp]} does not have to keep trading once they're ahead!`;
            } else if (opponentNotForced && frames.length >= 3) {
                const badRecapHint = recapIsBad && nextRecapsOnSq[0]
                    ? ` (they are NOT forced to play ${nextRecapsOnSq[0].san})`
                    : ` (${SIDE[nextSide]} is NOT forced to recapture on ${targetSq})`;
                summary = `After ${sanSeq} (${tallyDesc}), remember trades are optional${badRecapHint} — check their strongest non-recapture reply too.`;
            } else if (isEqualTrade) {
                summary = `After ${sanSeq}, that is an equal trade on ${targetSq} (${tallyDesc}).`;
            } else {
                summary = `After ${sanSeq}, the exchange on ${targetSq} settles at ${tallyDesc}.`;
            }
            return {
                kind: 'optional_recapture',
                plies: frames.map(f => f.move),
                sanSeq,
                summary,
                targets: [{ square: targetSq, type: frames[0].capturedType, color: ply0Opp }],
                netMaterialDelta: netPts,
                pointsWon: moverWonPts,
                pointsLost: moverLostPts,
                isEqualTrade,
                opponentForcedToRecapture: !opponentNotForced,
                matePly: null,
                isForcedMate: false,
                trappedPiece: null,
                zwischenzug: null
            };
        }
    }

    // 6. CONCRETE NET MATERIAL WIN ACROSS 2-3+ PLIES
    //    Tracks intermediate recaptures accurately (e.g. 18.Nxe4 Nxe4 19.Nxe6 -> attributes win to Nxe6 on e6, NOT traded e4;
    //    and Nc3 -> Bxa1 -> Qxa1 -> describes winning the exchange rook-for-bishop cleanly!).
    if (Math.abs(netMaterialDelta) >= 2) {
        const winnerCol = netMaterialDelta > 0 ? ply0Col : ply0Opp;
        const loserCol = other(winnerCol);
        const winnerLead = winnerCol === me ? 'you come out ahead and win' : `${SIDE[winnerCol]} wins`;

        // 6a. Trade on sq0 followed by clean tactical capture on a different square (e.g. Nxe4 -> Nxe4 -> Nxe6 or Bxe4 -> Nxe4 -> Nxe4 -> Nxe6)
        const lastF = frames[frames.length - 1];
        const prevTradePair = frames.length >= 3
            && lastF.move.color === winnerCol
            && lastF.capturedType
            && lastF.capturedType !== 'p'
            && frames[lastF.ply - 1]?.capturedType
            && frames[lastF.ply - 2]?.capturedType
            && frames[lastF.ply - 1].move.to === frames[lastF.ply - 2].move.to
            && lastF.move.to !== frames[lastF.ply - 1].move.to;
        if (prevTradePair) {
            const tradeSq = frames[lastF.ply - 1].move.to;
            const tradePrefix = sanList.slice(0, lastF.ply).join(' -> ');
            const finalSan = sanList[lastF.ply];
            const summary = `After ${tradePrefix} (trading on ${tradeSq}), ${finalSan} wins ${ownerOf(loserCol, me)} ${NAMES[lastF.capturedType]} on ${lastF.move.to}!`;
            return {
                kind: 'material_win',
                plies: frames.map(f => f.move),
                sanSeq,
                summary,
                targets: [{ square: lastF.move.to, type: lastF.capturedType, color: loserCol }],
                netMaterialDelta,
                isEqualTrade: false,
                matePly: null,
                isForcedMate: false,
                trappedPiece: null,
                zwischenzug: null
            };
        }

        // 6b. Exchange win on the same square (e.g. Bxa1 capturing rook + Qxa1 recapturing bishop -> winning the exchange!)
        let exchangePair = null;
        for (let i = 0; i < frames.length - 1; i++) {
            const a = frames[i];
            const b = frames[i + 1];
            if (a.move.color === winnerCol && b.move.color === loserCol && a.capturedType && b.capturedType && a.move.to === b.move.to) {
                const diff = (VALUE[a.capturedType] || 0) - (VALUE[b.capturedType] || 0);
                if (diff >= 2 && a.capturedType === 'r' && (b.capturedType === 'n' || b.capturedType === 'b')) {
                    exchangePair = { sq: a.move.to, won: a.capturedType, gave: b.capturedType };
                    break;
                }
            }
        }
        if (exchangePair && Math.abs(netMaterialDelta) <= 3) {
            const exchLead = winnerCol === me ? 'you win' : `${SIDE[winnerCol]} wins`;
            const summary = `After ${sanSeq}, ${exchLead} the exchange on ${exchangePair.sq} (${NAMES[exchangePair.won]} for ${NAMES[exchangePair.gave]}).`;
            return {
                kind: 'material_win',
                plies: frames.map(f => f.move),
                sanSeq,
                summary,
                targets: [{ square: exchangePair.sq, type: exchangePair.won, color: loserCol }],
                netMaterialDelta,
                isEqualTrade: false,
                matePly: null,
                isForcedMate: false,
                trappedPiece: null,
                zwischenzug: null
            };
        }

        // 6c. General net material win — prefer UNRECAPTURED winning captures over immediately traded squares!
        const winnerCaps = frames
            .filter(f => f.move.color === winnerCol && f.capturedType && f.capturedType !== 'p')
            .map(f => {
                const nextF = frames[f.ply + 1] || null;
                const immediatelyTradedEqual = Boolean(
                    nextF && nextF.move.color === loserCol && nextF.capturedType && nextF.move.to === f.move.to
                    && (VALUE[nextF.capturedType] || 0) >= (VALUE[f.capturedType] || 0)
                );
                return { f, unrecaptured: !immediatelyTradedEqual };
            })
            .sort((a, b) => (Number(b.unrecaptured) - Number(a.unrecaptured)) || (VALUE[b.f.capturedType] - VALUE[a.f.capturedType]) || (b.f.ply - a.f.ply));
        const bigCap = winnerCaps[0]?.f || null;
        const winTargetDesc = bigCap
            ? `${ownerOf(loserCol, me)} ${NAMES[bigCap.capturedType]} on ${bigCap.move.to}`
            : `${Math.abs(netMaterialDelta)} points of material`;
        const summary = frames.length === 1
            ? `${sanList[0]} wins ${winTargetDesc}.`
            : `After ${sanSeq}, ${winnerLead} ${winTargetDesc}.`;
        return {
            kind: 'material_win',
            plies: frames.map(f => f.move),
            sanSeq,
            summary,
            targets: bigCap ? [{ square: bigCap.move.to, type: bigCap.capturedType, color: loserCol }] : [],
            netMaterialDelta,
            isEqualTrade: false,
            matePly: null,
            isForcedMate: false,
            trappedPiece: null,
            zwischenzug: null
        };
    }

    // 7. CLEAN VERIFIED POSITIONAL IDEA (NEVER raw "After m1, m2, m3 is the main continuation"!)
    const r0 = describeVerifiedMoveReason(frames[0].beforeFen, frames[0].move, ply0Col);
    const summary = r0
        ? `${sanList[0]} ${r0}.`
        : `${sanList[0]} improves piece activity cleanly.`;
    return {
        kind: 'positional',
        plies: frames.map(f => f.move),
        sanSeq,
        summary,
        targets: [],
        netMaterialDelta,
        isEqualTrade: false,
        matePly: null,
        isForcedMate: false,
        trappedPiece: null,
        zwischenzug: null
    };
}

export function analyzeRefutation(afterFen, line, moverColor, playerColor, { baseFen = '', movedSan = '', movedObj = null, isNullMoveThreat = false } = {}) {
    if (!afterFen || !line) {
        return { pv: [], sanLine: '', plainSeq: '', firstMove: '', firstMoveSan: '', summary: '', secondTurnDepth: '', losesPiece: null, mateIn: null, motif: null, fork: null, trappedPiece: null };
    }
    const pv = line.pv?.length ? line.pv : (line.move ? [line.move] : []);
    const frames = replayPv(afterFen, pv, 8);
    if (!frames.length) {
        return { pv, sanLine: '', plainSeq: '', firstMove: '', firstMoveSan: '', summary: '', secondTurnDepth: '', losesPiece: null, mateIn: null, motif: null, fork: null, trappedPiece: null };
    }

    const oppColor = other(moverColor);
    const oppSide = SIDE[oppColor];
    const f0 = frames[0];
    const m0 = f0.move;
    const san0 = fmtSan(m0.san, oppColor);
    const cleanSan0 = String(m0.san || '').replace(/^\.+/, '');
    const sanLine = formatSanLine(afterFen, frames.slice(0, 4));
    const plainSeq = plainSanSeq(frames, 5);
    const mateIn = line.score?.mate > 0 ? line.score.mate : (f0.after.in_checkmate() ? 1 : null);
    const oppGettingMatedIn = (line.score?.mate !== null && line.score?.mate !== undefined && line.score.mate < 0)
        ? Math.abs(line.score.mate)
        : null;
    const oppScoreCp = line.score ? scoreToCp(line.score) : 0;
    const oppEscapingCheck = Boolean(f0.before.in_check());

    // Forced-mate-for-mover guard: when `oppColor` is GETTING CHECKMATED (line.score.mate < 0),
    // their reply (e.g. Kf8 after Qh7+) is a desperate escape — NEVER "seizing the initiative" or a refutation!
    if (oppGettingMatedIn !== null && !isNullMoveThreat) {
        const escapeSummary = m0.piece === 'k'
            ? `${oppSide} slips away with ${cleanSan0}, only delaying checkmate.`
            : `${oppSide} replies ${cleanSan0}, only delaying checkmate.`;
        return {
            pv,
            sanLine,
            plainSeq,
            firstMove: cleanSan0,
            firstMoveSan: san0,
            summary: escapeSummary,
            secondTurnDepth: '',
            losesPiece: null,
            isEqualTrade: false,
            mateIn: null,
            moverMateIn: oppGettingMatedIn,
            motif: 'FORCED_ESCAPE',
            fork: null,
            trappedPiece: null,
            secondPlyThreat: null,
            recaptureResource: null
        };
    }

    // 1. Exact captured piece read BEFORE applying move m0 (handles en passant too)
    const exactCap0 = exactCapturedType(f0.before, m0);

    // Read the player's just-played move (from movedObj or baseFen+movedSan) to detect clean recaptures in an equal trade
    let priorCapType = null;
    let priorCapVal = 0;
    let priorMoveTo = null;
    if (!isNullMoveThreat) {
        const baseBoardObj = baseFen ? safeBoard(baseFen) : null;
        let priorMove = movedObj || null;
        if (!priorMove && baseBoardObj && movedSan) {
            const normMoved = String(movedSan).replace(/^\.+/, '').replace(/[+#!?]+$/g, '');
            priorMove = baseBoardObj.moves({ verbose: true }).find(
                mv => mv.san.replace(/[+#!?]+$/g, '') === normMoved
            ) || null;
        }
        if (priorMove) {
            priorMoveTo = priorMove.to;
            priorCapType = (baseBoardObj ? exactCapturedType(baseBoardObj, priorMove) : null) || priorMove.captured || null;
            priorCapVal = priorCapType ? (VALUE[priorCapType] || 0) : 0;
        }
    }

    // Check verified material loss along PV (wait for immediate recapture ply to settle!)
    let settleLen = Math.min(4, frames.length);
    while (settleLen < frames.length && frames[settleLen - 1].move.captured) settleLen++;
    const startMat = materialBalance(f0.before, moverColor);
    const endMat = materialBalance(frames[settleLen - 1].after, moverColor);
    const matLoss = startMat - endMat;
    const netLossFromBase = matLoss - priorCapVal;

    // Detect clean recapture on the exact square where mover just captured an equal-or-higher-value piece
    const isRecaptureOnSameSq = Boolean(
        !isNullMoveThreat
        && priorCapVal > 0
        && priorMoveTo
        && m0.to === priorMoveTo
        && exactCap0
        && (VALUE[exactCap0] || 0) <= priorCapVal
    );
    const isRecaptureEqualTrade = Boolean(isRecaptureOnSameSq && netLossFromBase <= 0);

    // Detect multi-capture balanced exchange on same square (e.g. Nxf7 Rxf7 Bxf7+ Kxf7 = 6 vs 6 trade, NOT "Rxf7 wins your knight"!)
    const isBalancedMultiCaptureOnSameSq = Boolean(
        !isNullMoveThreat
        && priorMoveTo
        && m0.to === priorMoveTo
        && exactCap0
        && frames.length >= 2
        && frames[1].move.color === moverColor
        && frames[1].move.to === m0.to
        && frames[1].move.captured
        && netLossFromBase <= 0
    );

    // Determine exact lost piece if opponent wins material (beyond an equal trade recapture!)
    let losesPiece = null;
    const see0 = exactCap0 ? pinAwareSee(afterFen, m0.from, m0.to) : 0;
    const sqEval0 = exactCap0 ? evaluateAttackedSquare(afterFen, m0.to, moverColor) : null;
    const effMatLoss = isRecaptureOnSameSq ? netLossFromBase : matLoss;
    const minNetLossForPiece = type => {
        if (type === 'p') return 1;
        if (type === 'n' || type === 'b') return 2;
        if (type === 'r') return 2;
        if (type === 'q') return 4;
        return 1;
    };
    if (exactCap0 && see0 >= 1 && !isRecaptureOnSameSq && !isBalancedMultiCaptureOnSameSq) {
        losesPiece = {
            type: exactCap0,
            square: m0.to,
            color: moverColor,
            points: VALUE[exactCap0],
            undefended: sqEval0 ? sqEval0.isUndefended : (effectiveDefenders(afterFen, m0.to, moverColor).real.length === 0),
            lacksDefenders: sqEval0 ? sqEval0.lacksDefenders : false,
            capturedByType: m0.piece,
            fromImmediateCap: true,
            captureSan: cleanSan0,
            capturePlyIdx: 0,
            label: `${ownerOf(moverColor, playerColor)} ${NAMES[exactCap0]} on ${m0.to}`
        };
    } else if (effMatLoss >= 1) {
        // Find the most valuable piece of moverColor genuinely won by oppColor in the settled PV:
        // - MUST be an oppColor capture (never a player move!) capturing a verified moverColor piece on frItem.before
        // - Exclude same-square trade recaptures of moverColor's immediately preceding capture (e.g. Bxf6 -> gxf6!)
        // - Require effMatLoss to actually support losing a piece of that magnitude (never blame a 1-pawn net loss on a traded bishop!)
        const caps = frames.slice(0, settleLen)
            .map((frItem, idx) => ({ frItem, idx, victimType: exactCapturedType(frItem.before, frItem.move) }))
            .filter(x => {
                if (x.frItem.move.color !== oppColor || !x.victimType) return false;
                if (x.idx === 0 && (see0 <= 0 || isRecaptureOnSameSq)) return false;
                // Board-verify the captured piece genuinely belongs to moverColor on frItem.before
                const capSq = (x.frItem.move.flags && x.frItem.move.flags.includes('e'))
                    ? (x.frItem.move.to[0] + x.frItem.move.from[1])
                    : x.frItem.move.to;
                const victimOcc = x.frItem.before.get(capSq);
                if (!victimOcc || victimOcc.color !== moverColor || victimOcc.type !== x.victimType) return false;
                // Exclude same-square trade recaptures of moverColor's prior capture (e.g. 1...Nxe5 2.Bxf6 gxf6!)
                if (x.idx >= 2) {
                    const prevFr = frames[x.idx - 1];
                    const prevCapType = prevFr ? exactCapturedType(prevFr.before, prevFr.move) : null;
                    const isSameSqTradeRecap = Boolean(
                        prevFr
                        && prevFr.move.color === moverColor
                        && prevCapType
                        && prevFr.move.to === x.frItem.move.to
                        && (VALUE[prevCapType] || 0) >= (VALUE[x.victimType] || 0)
                    );
                    if (isSameSqTradeRecap) return false;
                }
                if (effMatLoss < minNetLossForPiece(x.victimType)) return false;
                return true;
            })
            .sort((a, b) => VALUE[b.victimType] - VALUE[a.victimType]);
        if (caps.length) {
            const c = caps[0].frItem.move;
            const vType = caps[0].victimType;
            const pieceCurrentlyOnSq = Boolean(f0.before.get(c.to)?.color === moverColor && f0.before.get(c.to)?.type === vType);
            losesPiece = {
                type: vType,
                square: pieceCurrentlyOnSq ? c.to : null,
                color: moverColor,
                points: VALUE[vType],
                undefended: false,
                lacksDefenders: false,
                capturedByType: c.piece,
                fromImmediateCap: caps[0].idx === 0,
                captureSan: String(c.san || '').replace(/^\.+/, ''),
                capturePlyIdx: caps[0].idx,
                label: pieceCurrentlyOnSq
                    ? `${ownerOf(moverColor, playerColor)} ${NAMES[vType]} on ${c.to}`
                    : `${ownerOf(moverColor, playerColor)} ${NAMES[vType]}`
            };
        } else if (
            exactCap0
            && !isRecaptureOnSameSq
            && !isBalancedMultiCaptureOnSameSq
            && effMatLoss >= VALUE[exactCap0]
        ) {
            // Direct winning capture on ply 0 (e.g. Nxe5 winning a pawn after a side trade, where static SEE was 0)
            const capSq0 = (m0.flags && m0.flags.includes('e'))
                ? (m0.to[0] + m0.from[1])
                : m0.to;
            const occ0 = f0.before.get(capSq0);
            if (occ0 && occ0.color === moverColor && occ0.type === exactCap0) {
                losesPiece = {
                    type: exactCap0,
                    square: m0.to,
                    color: moverColor,
                    points: VALUE[exactCap0],
                    undefended: sqEval0 ? sqEval0.isUndefended : false,
                    lacksDefenders: sqEval0 ? sqEval0.lacksDefenders : false,
                    capturedByType: m0.piece,
                    fromImmediateCap: true,
                    captureSan: cleanSan0,
                    capturePlyIdx: 0,
                    label: `${ownerOf(moverColor, playerColor)} ${NAMES[exactCap0]} on ${m0.to}`
                };
            }
        }
    }

    // 2. Detect concrete tactical motifs across ply 0..3
    const rawFork = detectMoveFork(f0.after, m0, oppColor);
    const fork = (rawFork && verifyForkDoubleAttackLoss(f0.afterFen, rawFork, moverColor)) ? rawFork : null;
    if (fork && fork.wonPiece && see0 >= 0 && (!losesPiece || VALUE[fork.wonPiece.type] > losesPiece.points)) {
        losesPiece = {
            type: fork.wonPiece.type,
            square: fork.wonPiece.square,
            color: moverColor,
            points: VALUE[fork.wonPiece.type],
            undefended: Boolean(fork.wonPiece.undefended),
            capturedByType: m0.piece,
            label: `${ownerOf(moverColor, playerColor)} ${NAMES[fork.wonPiece.type]} on ${fork.wonPiece.square}`
        };
    }
    const disc = detectRefutationDiscovered(f0.before, f0.after, m0);
    const backRank = detectBackRank(f0.after, m0);
    const trappedPiece = detectTrappedPieceInPv(frames, moverColor);
    if (trappedPiece && !losesPiece) {
        losesPiece = {
            type: trappedPiece.type,
            square: trappedPiece.square,
            color: moverColor,
            points: VALUE[trappedPiece.type],
            undefended: false,
            label: `${ownerOf(moverColor, playerColor)} ${NAMES[trappedPiece.type]} on ${trappedPiece.square}`
        };
    }
    const immediateBigCap = Boolean(
        losesPiece && exactCap0 && see0 >= 1
        && (!trappedPiece || VALUE[exactCap0] >= VALUE[trappedPiece.type])
    );
    // Detect immediate mate-in-1 / fork threat created by m0 BEFORE checking newPin so a mate battery
    // (like Qh5 threatening Qxh7#) is NEVER mislabeled as a "pin on h7"!
    let secondPlyThreat = detectSecondPlyThreat(f0, oppColor, moverColor);
    const beforePins = relativePins(afterFen, moverColor);
    const afterPins = relativePins(f0.afterFen, moverColor);
    const moverLegalAfterM0 = f0.after.moves({ verbose: true });
    const isBogusRefutationPin = p => {
        // (a) A pawn moves along its file — enforce universal file-aligned pawn pin invariant!
        if (isBogusFileAlignedPawnPin(f0.after, p, moverColor)) {
            return true;
        }
        // (b) Never report a pin if the pinned piece or a friendly pawn can immediately capture the pinner cleanly (SEE >= 0)!
        const cleanlyCaptured = moverLegalAfterM0.some(mv => {
            if (mv.to !== p.pinner || !mv.captured) return false;
            if (mv.from !== p.pinned && mv.piece !== 'p') return false;
            return pinAwareSee(f0.afterFen, mv.from, mv.to) >= 0;
        });
        if (cleanlyCaptured) return true;
        // (c) Do NOT inflate a passive home-rank pawn x-ray toward the king (e.g. Bb6 eyeing f2->Kg1
        //     when f2 is shielded, safe, defends no attacked piece, and has no tactical off-ray capture)
        //     into a decisive tactical pin refutation!
        if (p.pinnedType === 'p' && p.behindType === 'k') {
            const homePawnRank = moverColor === 'w' ? '2' : '7';
            if (p.pinned[1] === homePawnRank) {
                const pawnEval = evaluateAttackedSquare(f0.afterFen, p.pinned, moverColor);
                const pawnUnderRealThreat = pawnEval.bestAttackerSee >= 1 || pawnEval.isUndefended || pawnEval.lacksDefenders;
                const pawnDiagSqs = attacksFrom(f0.after, p.pinned);
                const pawnHasTacticalOffRayDuty = pawnDiagSqs.some(s => {
                    if (Array.isArray(p.raySquares) && p.raySquares.includes(s)) return false;
                    const occ = f0.after.get(s);
                    if (!occ) return false;
                    if (occ.color === oppColor && (VALUE[occ.type] || 0) >= 3) return true;
                    if (occ.color === moverColor && attackersOf(f0.after, s, oppColor).length > 0) return true;
                    return false;
                });
                if (!pawnUnderRealThreat && !pawnHasTacticalOffRayDuty) {
                    return true;
                }
            }
        }
        return false;
    };
    const newPin = !secondPlyThreat?.mateSan
        ? afterPins.find(p =>
            p.pinner === m0.to
            // Pin MUST be newly created by m0 — NEVER fire when the same pinned->behind pair
            // was ALREADY pinned before m0 (e.g. Bc5->Bb6 retreating along the exact same a7-g1 diagonal!)
            && !beforePins.some(bp => bp.pinned === p.pinned && bp.behind === p.behind)
            && !isBogusRefutationPin(p)
        )
        : null;
    const bp = binPropWitnesses({ fen: afterFen, playerColor: oppColor, bestMoves: pv });
    const pindefHit = (bp.pindefs || []).find(p => p.moveUci.startsWith(m0.from + m0.to));

    let motif = null;
    let summary = '';
    let isEqualTrade = Boolean(
        (isRecaptureEqualTrade || (exactCap0 && see0 === 0 && VALUE[exactCap0] === VALUE[m0.piece]))
        && !losesPiece
        && mateIn === null
    );
    const actVerb = isNullMoveThreat ? 'threatens' : 'plays';

    if (mateIn !== null) {
        motif = backRank ? 'BACK_RANK_MATE' : 'FORCED_MATE';
        const luftSuffix = moverColor === playerColor ? ' — create luft (an escape square for your king)' : '';
        const seqEndsInMate = Boolean(plainSeq && /#\s*$/.test(plainSeq));
        if (mateIn === 1) {
            if (isNullMoveThreat) {
                summary = backRank
                    ? `${oppSide} threatens back-rank checkmate in one with ${cleanSan0} if you don't stop it${luftSuffix}.`
                    : `${oppSide} threatens checkmate in one with ${cleanSan0} if you don't stop it.`;
            } else {
                summary = backRank
                    ? `${oppSide} delivers immediate back-rank checkmate (${cleanSan0})${luftSuffix}.`
                    : `${oppSide} delivers immediate checkmate (${cleanSan0}).`;
            }
        } else if (mateIn > 2 && !seqEndsInMate) {
            if (isNullMoveThreat) {
                summary = backRank
                    ? `${oppSide} threatens ${cleanSan0}, leading to a forced back-rank mate if you don't defend${luftSuffix}.`
                    : `${oppSide} threatens ${cleanSan0}, leading to a forced mate if you don't defend.`;
            } else {
                summary = backRank
                    ? `${oppSide} plays ${cleanSan0}, leading to a forced back-rank mate${luftSuffix}.`
                    : `${oppSide} plays ${cleanSan0}, leading to a forced mate.`;
            }
        } else if (isNullMoveThreat) {
            summary = backRank
                ? `${oppSide} threatens forced back-rank checkmate in ${mateIn} starting with ${cleanSan0}${luftSuffix}.`
                : `${oppSide} threatens forced checkmate in ${mateIn} starting with ${cleanSan0}.`;
        } else if (mateIn <= 2 && seqEndsInMate) {
            summary = backRank
                ? `${oppSide} forces back-rank checkmate in ${mateIn} starting with ${cleanSan0}${luftSuffix}.`
                : `${oppSide} forces checkmate in ${mateIn}: ${plainSeq || cleanSan0}.`;
        } else {
            summary = backRank
                ? `${oppSide} forces back-rank checkmate in ${mateIn} starting with ${cleanSan0}${luftSuffix}.`
                : `${oppSide} forces checkmate in ${mateIn} starting with ${cleanSan0}.`;
        }
    } else if (pindefHit) {
        motif = 'PINDEF';
        summary = `${oppSide} ${actVerb} ${cleanSan0}, winning ${ownerOf(moverColor, playerColor)} ${NAMES[pindefHit.targetType]} on ${pindefHit.target} because ${ownerOf(moverColor, playerColor)} ${NAMES[pindefHit.pinnedDefenderType]} on ${pindefHit.pinnedDefender} is pinned to ${pindefHit.behind}.`;
    } else if (backRank) {
        motif = 'BACK_RANK';
        const luftSuffix = moverColor === playerColor ? ' — create luft (an escape square for your king)' : '';
        summary = `${oppSide} ${isNullMoveThreat ? 'threatens to invade' : 'invades'} the back rank with ${cleanSan0}, catching ${ownerOf(moverColor, playerColor)} king boxed in behind its pawns${luftSuffix}.`;
    } else if (disc) {
        motif = disc.isDiscoveredCheck ? 'DISCOVERED_CHECK' : 'DISCOVERED_ATTACK';
        const discPhrase = disc.isDiscoveredCheck ? 'a discovered check' : 'a discovered attack';
        const validBonusLoss = Boolean(
            losesPiece && losesPiece.type !== 'p' && losesPiece.square
            && losesPiece.square !== disc.target.square
            && f0.before.get(losesPiece.square)?.color === moverColor
            && f0.before.get(losesPiece.square)?.type === losesPiece.type
        );
        const bonusHit = disc.moverHit
            ? `, winning ${ownerOf(moverColor, playerColor)} ${NAMES[disc.moverHit.type]} on ${disc.moverHit.square}`
            : (validBonusLoss ? `, winning ${losesPiece.label}` : '');
        const unleashClause = isNullMoveThreat ? 'which would unleash' : 'unleashing';
        summary = `${oppSide} ${actVerb} ${cleanSan0}, ${unleashClause} ${discPhrase} from ${ownerOf(oppColor, playerColor)} ${NAMES[disc.slider.type]} on ${disc.slider.square} against ${ownerOf(moverColor, playerColor)} ${NAMES[disc.target.type]} on ${disc.target.square}${bonusHit}.`;
    } else if (fork) {
        motif = 'FORK';
        summary = formatForkSummary(fork, playerColor, { asRefutation: true, isThreat: isNullMoveThreat });
    } else if (trappedPiece && !immediateBigCap) {
        motif = 'TRAPPED_PIECE';
        const ownerStr = ownerOf(moverColor, playerColor);
        const followText = trappedPiece.trapPlyIndex > 0
            ? ` followed by ${trappedPiece.trapMoveSan}`
            : '';
        summary = `${oppSide} ${actVerb} ${cleanSan0}${followText}, trapping ${ownerStr} ${NAMES[trappedPiece.type]} on ${trappedPiece.square} with no safe squares.`;
    } else if (secondPlyThreat?.mateSan && !immediateBigCap) {
        motif = 'MATE_THREAT';
        summary = `${oppSide} ${actVerb} ${cleanSan0}, threatening immediate checkmate (${secondPlyThreat.mateSan}).`;
    } else if (newPin && !immediateBigCap) {
        motif = 'PIN';
        summary = `${oppSide} ${actVerb} ${cleanSan0}, pinning ${ownerOf(moverColor, playerColor)} ${NAMES[newPin.pinnedType]} on ${newPin.pinned} to ${ownerOf(moverColor, playerColor)} ${NAMES[newPin.behindType]} on ${newPin.behind}.`;
    } else if (losesPiece && exactCap0 && see0 >= 1 && losesPiece.square === m0.to && losesPiece.type === exactCap0) {
        motif = losesPiece.undefended ? 'HANGING_PIECE' : 'WINNING_CAPTURE';
        if (losesPiece.undefended) {
            const undefLabel = /^(?:your|their)\s+/i.test(losesPiece.label)
            ? losesPiece.label.replace(/^(your|their)\s+/i, '$1 undefended ')
            : `the undefended ${losesPiece.label}`;
        summary = `${oppSide} ${actVerb} ${cleanSan0}, winning ${undefLabel}.`;
        } else if (VALUE[exactCap0] > VALUE[m0.piece]) {
            summary = `${oppSide} ${actVerb} ${cleanSan0}, winning ${losesPiece.label} for a ${NAMES[m0.piece]}.`;
        } else if (sqEval0?.lacksDefenders) {
            summary = `${oppSide} ${actVerb} ${cleanSan0}, winning ${losesPiece.label} because it lacks enough defenders.`;
        } else {
            summary = `${oppSide} ${actVerb} ${cleanSan0}, winning ${losesPiece.label}.`;
        }
    } else if (losesPiece) {
        motif = 'TACTICAL_WIN';
        const directSameSqCap = Boolean(losesPiece.fromImmediateCap && losesPiece.square === m0.to && exactCap0 && losesPiece.type === exactCap0);
        if (directSameSqCap) {
            summary = isNullMoveThreat
                ? `${oppSide} threatens ${cleanSan0}, winning ${losesPiece.label}.`
                : `${oppSide} replies ${cleanSan0}, winning ${losesPiece.label}.`;
        } else {
            const hasVerifiedFollowCap = Boolean(
                losesPiece.captureSan
                && losesPiece.captureSan !== cleanSan0
                && Number.isInteger(losesPiece.capturePlyIdx)
                && losesPiece.capturePlyIdx >= 2
                && frames[losesPiece.capturePlyIdx]?.move?.color === oppColor
            );
            const laterCapClause = hasVerifiedFollowCap
                ? `${losesPiece.captureSan} and the loss of ${losesPiece.label}`
                : `the loss of ${losesPiece.label}`;
            summary = isNullMoveThreat
                ? `${oppSide} threatens ${cleanSan0}, leading to ${laterCapClause}.`
                : `${oppSide} replies ${cleanSan0}, leading to ${laterCapClause}.`;
        }
    } else {
        // Check 2nd-ply concrete tactical threats (e.g. Nb5 threatening Nc7+ royal fork on Ke8 + Ra8 while harassing Qb2!)
        const relRank = oppColor === 'w' ? Number(m0.to[1]) : 9 - Number(m0.to[1]);
        const nonKingCount = allSquares().filter(s => { const p = f0.after.get(s); return p && p.type !== 'k'; }).length;
        const causalSeq = explainCausalSequence(afterFen, frames.slice(0, 4).map(frItem => frItem.move.san), playerColor, { maxPlies: 3 });
        if (causalSeq?.isEqualTrade) isEqualTrade = true;
        if (secondPlyThreat?.fork) {
            motif = 'FORK_THREAT';
            const fk = secondPlyThreat.fork;
            const victimOwner = ownerOf(moverColor, playerColor);
            const directAttackOnQ = Boolean(
                secondPlyThreat.harassedQueenSq
                && attacksFrom(f0.after, m0.to).includes(secondPlyThreat.harassedQueenSq)
            );
            const qNote = secondPlyThreat.harassedQueenSq
                ? (directAttackOnQ
                    ? ` while attacking ${victimOwner} queen on ${secondPlyThreat.harassedQueenSq}`
                    : ` while ${victimOwner} queen is stuck offside on ${secondPlyThreat.harassedQueenSq} (${cleanSan0} does not attack ${secondPlyThreat.harassedQueenSq} directly, it sets up ${fk.moveSan})`)
                : '';
            summary = `${oppSide} ${actVerb} ${cleanSan0}, threatening a devastating ${fk.moveSan} fork on ${formatForkTargetsText(fk, victimOwner)}${qNote}.`;
        } else if (secondPlyThreat?.mateSan) {
            motif = 'MATE_THREAT';
            summary = `${oppSide} ${actVerb} ${cleanSan0}, threatening immediate checkmate (${secondPlyThreat.mateSan}).`;
        } else if (isRecaptureEqualTrade) {
            motif = 'EQUAL_TRADE';
            isEqualTrade = true;
            const checkNote = m0.san.includes('+') ? ' with check' : '';
            const eqTargets = attacksFrom(f0.after, m0.to)
                .map(s => ({
                    s,
                    p: f0.after.get(s),
                    undef: evaluateAttackedSquare(f0.afterFen, s, moverColor).isUndefended
                }))
                .filter(x => x.p && x.p.color === moverColor && x.p.type !== 'k' && (x.p.type !== 'p' || x.undef))
                .sort((a, b) => (VALUE[b.p.type] - VALUE[a.p.type]) || (Number(b.undef) - Number(a.undef)));
            const extraHit = eqTargets.length
                ? ` while attacking ${ownerOf(moverColor, playerColor)} ${NAMES[eqTargets[0].p.type]} on ${eqTargets[0].s}`
                : '';
            summary = `${oppSide} recaptures cleanly with ${cleanSan0}${checkNote} in an equal trade${extraHit}.`;
        } else if (causalSeq && (causalSeq.kind === 'double_attack' || causalSeq.kind === 'trapped_piece' || causalSeq.kind === 'zwischenzug')) {
            motif = causalSeq.kind === 'double_attack' ? 'FORK' : causalSeq.kind === 'trapped_piece' ? 'TRAPPED_PIECE' : 'TACTICAL_WIN';
            summary = causalSeq.summary;
            if (!losesPiece && causalSeq.targets?.length && causalSeq.targets[0].type !== 'p' && causalSeq.targets[0].color === moverColor) {
                const t0 = causalSeq.targets[0];
                losesPiece = {
                    type: t0.type,
                    square: t0.square,
                    color: moverColor,
                    points: VALUE[t0.type],
                    undefended: false,
                    lacksDefenders: false,
                    capturedByType: m0.piece,
                    fromImmediateCap: false,
                    label: `${ownerOf(moverColor, playerColor)} ${NAMES[t0.type]} on ${t0.square}`
                };
            }
        } else if (m0.piece === 'r' && relRank === 7 && !m0.san.includes('+') && nonKingCount > 3) {
            motif = 'SEVENTH_RANK_INVASION';
            const targets = attacksFrom(f0.after, m0.to)
                .map(s => ({ s, p: f0.after.get(s) }))
                .filter(x => x.p && x.p.color === moverColor && x.p.type !== 'k')
                .sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type]);
            const tText = targets.length
                ? ` and pressuring ${andList(targets.slice(0, 2).map(x => `${ownerOf(moverColor, playerColor)} ${NAMES[x.p.type]} on ${x.s}`))}`
                : '';
            summary = `${oppSide} ${isNullMoveThreat ? 'threatens to invade' : 'invades'} the 7th rank with ${cleanSan0}${tText}.`;
        } else {
            motif = 'POSITIONAL_DAMAGE';
            // Skip listing post-capture square attacks for an equal/recapturable pawn trade (e.g. cxd4 where Qxd4 recaptures)
            // OR when m0 itself just hung a piece cleanly to an immediate capture (e.g. Qf6 immediately captured by Rxf6+!).
            const skipRecapturablePawnHit = Boolean(m0.piece === 'p' && m0.captured && see0 <= 0);
            const m0ImmediatelyHanging = moverLegalAfterM0.some(mv => mv.to === m0.to && mv.captured && pinAwareSee(f0.afterFen, mv.from, m0.to) >= 1);
            const targets = (skipRecapturablePawnHit || m0ImmediatelyHanging)
                ? []
                : attacksFrom(f0.after, m0.to)
                    .map(s => ({
                        s,
                        p: f0.after.get(s),
                        undef: evaluateAttackedSquare(f0.afterFen, s, moverColor).isUndefended
                    }))
                    .filter(x => x.p && x.p.color === moverColor && x.p.type !== 'k')
                    .sort((a, b) => (VALUE[b.p.type] - VALUE[a.p.type]) || (Number(b.undef) - Number(a.undef)));
            // NEVER append raw 3+ ply parenthetical PV lists `(m1, m2, m3, m4, m5)` into spoken summaries!
            if (m0.captured && exactCap0) {
                const checkNote = m0.san.includes('+') ? ' with check' : '';
                const extraHit = targets.length
                    ? ` and attacking ${ownerOf(moverColor, playerColor)} ${NAMES[targets[0].p.type]} on ${targets[0].s}`
                    : '';
                if (isEqualTrade || (see0 <= 0 && VALUE[exactCap0] <= VALUE[m0.piece])) {
                    isEqualTrade = isEqualTrade || (see0 === 0 && VALUE[exactCap0] === VALUE[m0.piece]);
                    summary = `${oppSide} ${actVerb} ${cleanSan0}${checkNote}, trading on ${m0.to}${extraHit}.`;
                } else {
                    summary = `${oppSide} ${actVerb} ${cleanSan0}${checkNote}, winning ${ownerOf(moverColor, playerColor)} ${NAMES[exactCap0]} on ${m0.to}${extraHit}.`;
                }
            } else if (targets.length) {
                const secondHit = targets.length >= 2 && (VALUE[targets[1].p.type] >= 3 || targets[1].p.type === 'p')
                    ? ` and ${ownerOf(moverColor, playerColor)} ${NAMES[targets[1].p.type]} on ${targets[1].s}`
                    : '';
                const verb = isNullMoveThreat ? 'threatens' : 'replies';
                summary = `${oppSide} ${verb} ${cleanSan0}, attacking ${ownerOf(moverColor, playerColor)} ${NAMES[targets[0].p.type]} on ${targets[0].s}${secondHit}.`;
            } else if (m0.san.includes('+')) {
                const verb = isNullMoveThreat ? 'threatens' : 'replies';
                summary = oppScoreCp <= -200
                    ? `${oppSide} ${verb} ${cleanSan0} with check, trying to delay the attack.`
                    : `${oppSide} ${verb} ${cleanSan0} with check, seizing the initiative.`;
            } else if (/^O-O/.test(cleanSan0)) {
                if (oppScoreCp <= -200) {
                    summary = `${oppSide} castles with ${cleanSan0} to try to get out of danger.`;
                } else {
                    summary = isNullMoveThreat
                        ? `${oppSide} can castle safely with ${cleanSan0}, keeping the initiative.`
                        : `${oppSide} castles safely with ${cleanSan0}, keeping the initiative.`;
                }
            } else if (oppEscapingCheck && m0.piece === 'k') {
                summary = `${oppSide} slips away with ${cleanSan0} to escape the check.`;
            } else {
                const verifiedReason = describeVerifiedMoveReason(afterFen, m0, oppColor);
                const useReason = verifiedReason && !/keeps the pieces active and coordinated/i.test(verifiedReason);
                const verb = isNullMoveThreat ? 'threatens' : 'replies';
                if (useReason) {
                    summary = `${oppSide} ${verb} ${cleanSan0}, which ${verifiedReason}.`;
                } else if (oppScoreCp <= -150) {
                    summary = `${oppSide} ${verb} ${cleanSan0}, trying to stay in the game.`;
                } else {
                    summary = `${oppSide} ${verb} ${cleanSan0}, seizing the initiative.`;
                }
            }
        }
    }

    // Practical recapture resource after losing a heavy piece (e.g. Qd4?? Nxd4 -> Rxd4/Nxd4 keeps fighting pieces!)
    let recaptureResource = null;
    if (losesPiece && exactCap0 && losesPiece.points >= 5) {
        const pvRecap = frames[1]?.move?.color === moverColor && frames[1].move.to === m0.to && frames[1].move.captured
            ? frames[1].move
            : null;
        if (pvRecap) {
            recaptureResource = { san: pvRecap.san, square: m0.to };
        } else {
            const recaps = f0.after.moves({ verbose: true })
                .filter(m => m.to === m0.to && m.captured)
                .sort((a, b) => pinAwareSee(f0.afterFen, b.from, b.to) - pinAwareSee(f0.afterFen, a.from, a.to));
            if (recaps.length) {
                recaptureResource = { san: recaps[0].san, square: m0.to };
            }
        }
    }

    const secondTurnDepth = computeSecondTurnDepth({
        frames,
        motif,
        mateIn,
        trappedPiece,
        disc,
        fork,
        secondPlyThreat,
        losesPiece,
        exactCap0,
        moverColor,
        oppColor,
        playerColor,
        baseFen,
        movedSan
    });

    return {
        pv,
        sanLine,
        plainSeq,
        firstMove: cleanSan0,
        firstMoveSan: san0,
        summary,
        secondTurnDepth,
        losesPiece,
        isEqualTrade,
        mateIn,
        motif,
        fork,
        trappedPiece,
        secondPlyThreat,
        recaptureResource
    };
}

// --- Specific Piece Role, Mobility & Plan Analyzer ---

/**
 * Computes exact, zero-hallucination board facts for a specific piece on `square`.
 * Used when the player asks e.g. "what about my knight on d7?" or "is my bishop on a8 stuck?".
 */
export function analyzePieceOnSquare(fen, square, { playerColor = 'w' } = {}) {
    const board = safeBoard(fen);
    if (!board || !square || !/^[a-h][1-8]$/.test(square)) return null;
    const piece = board.get(square);
    if (!piece) {
        return {
            exists: false,
            square,
            facts: [`Square ${square} is currently empty.`],
            summary: `There is no piece on ${square}.`
        };
    }

    const me = playerColor === 'b' ? 'b' : 'w';
    const col = piece.color;
    const opp = other(col);
    const isPlayerPiece = col === me;
    const owner = ownerOf(col, me);
    const label = `${owner} ${NAMES[piece.type]} on ${square}`;
    const turnFen = withTurn(fen, col);
    const turnBoard = safeBoard(turnFen) || board;

    const legalMoves = turnBoard.moves({ square, verbose: true });
    const pins = relativePins(fen, col).filter(p => p.pinned === square);
    const kingMateBlunders = [];
    const safeMoves = legalMoves
        .filter(m => {
            // Mate-in-1 safety guard for EVERY piece type: NEVER suggest a move that allows immediate opponent mate-in-1!
            const oppMate = allowsOpponentMateIn1(turnFen, m);
            if (oppMate) {
                if (piece.type === 'k') {
                    kingMateBlunders.push({ move: m, mateSan: oppMate.san });
                }
                return false;
            }
            if (piece.type === 'k') {
                return true;
            }
            // NEVER treat moving a pinned piece off its pin ray as "safe" when doing so exposes a higher-value shielded piece!
            if (pins.length) {
                for (const p of pins) {
                    if (!p.raySquares.includes(m.to)) {
                        const afterStep = playUci(turnFen, m.from + m.to + (m.promotion || ''));
                        if (afterStep) {
                            const pinnerWin = pinAwareSee(afterStep.fen, p.pinner, p.behind);
                            if (p.isAbsolute || pinnerWin >= 1 || VALUE[p.behindType] > VALUE[p.pinnerType]) {
                                return false;
                            }
                        }
                    }
                }
            }
            return pinAwareSee(turnFen, m.from, m.to) >= 0;
        })
        .sort((a, b) => {
            // Prefer central/forward squares over back-rank retreats
            const scoreSq = s => {
                const [f, r] = fr(s);
                const centerDist = Math.abs(f - 3.5) + Math.abs(r - 3.5);
                const homePenalty = s[1] === (col === 'w' ? '1' : '8') ? 2 : 0;
                return centerDist + homePenalty;
            };
            return scoreSq(a.to) - scoreSq(b.to);
        });
    const unsafeMoves = legalMoves.filter(m => !safeMoves.includes(m));
    const attacks = attacksFrom(board, square);
    const enemyTargets = attacks
        .map(s => ({ square: s, piece: board.get(s) }))
        .filter(x => x.piece && x.piece.color === opp);
    const friendlyGuarded = attacks
        .map(s => ({ square: s, piece: board.get(s) }))
        .filter(x => x.piece && x.piece.color === col);

    const sqEval = evaluateAttackedSquare(fen, square, col);
    const enemyAttackers = sqEval.attackers;
    const realDefs = sqEval.realDefenders;
    const pinnedOut = sqEval.pinnedOutDefenders;

    const underAttack = piece.type !== 'k' && enemyAttackers.length > 0;
    const isHanging = sqEval.isHanging;

    // Check if a pinning piece on this player's piece can be captured cleanly RIGHT NOW (e.g. Bg4 hanging to hxg4!)
    let hangingPinner = null;
    if (isPlayerPiece && pins.length) {
        const p = pins[0];
        const pinnerCaps = turnBoard.moves({ verbose: true })
            .filter(m => m.to === p.pinner && m.captured)
            .map(m => ({ move: m, see: pinAwareSee(turnFen, m.from, m.to) }))
            .filter(x => x.see >= 1)
            .sort((a, b) => b.see - a.see || VALUE[a.move.piece] - VALUE[b.move.piece]);
        if (pinnerCaps.length) {
            hangingPinner = {
                pinnerSq: p.pinner,
                pinnerType: p.pinnerType,
                captureSan: pinnerCaps[0].move.san,
                see: pinnerCaps[0].see,
                pin: p
            };
        }
    }

    const facts = [];
    let roleAssessment = '';
    const passedPawn = piece.type === 'p' ? isPassedPawn(board, square, col) : false;
    let behindPassedPawn = null;
    let fixedOutsideTargetSq = null;

    if (!isPlayerPiece) {
        // Opponent's piece (e.g., "why is their queen on h6 so scary?"): focus strictly on threats, king-zone pressure, and attackers/defenders — NEVER call it "your" or dump move counts!
        const mateThreatMove = legalMoves.find(m => m.san.includes('#'));
        if (mateThreatMove) {
            facts.push(`${cap(label)} threatens immediate checkmate with ${mateThreatMove.san}!`);
        }

        const myKingSq = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === me);
        const kingZoneHits = myKingSq
            ? attacks.filter(s => chebyshevDist(s, myKingSq) <= 1)
            : [];
        const nearMyKing = Boolean(myKingSq && (chebyshevDist(square, myKingSq) <= 2 || kingZoneHits.length >= 2));

        if (nearMyKing) {
            const sqDark = isDarkSquare(square);
            const colorWord = sqDark ? 'dark' : 'light';
            const playerHasColorBishop = allSquares().some(s => {
                const p = board.get(s);
                return p && p.color === me && p.type === 'b' && isDarkSquare(s) === sqDark;
            });
            const kingDist = myKingSq ? chebyshevDist(square, myKingSq) : 99;
            const weakZoneText = !playerHasColorBishop
                ? ` around the weak ${colorWord} squares near your king on ${myKingSq} (your ${colorWord}-squared bishop is gone)`
                : (kingDist <= 1 ? ` right next to your king on ${myKingSq}` : ` close to your king on ${myKingSq}`);
            const eyeText = kingZoneHits.length ? `, eyeing ${andList(kingZoneHits.slice(0, 3))}` : '';
            facts.push(`${cap(label)} is dangerous because it sits${weakZoneText}${eyeText}.`);
            roleAssessment = `Dangerous invading ${NAMES[piece.type]} pressuring your king zone${!playerHasColorBishop ? ` on the weak ${colorWord} squares` : ''}; neutralize it or guard the entry squares around ${myKingSq}.`;
        } else if (enemyTargets.length) {
            facts.push(`${cap(label)} directly pressures ${andList(enemyTargets.slice(0, 3).map(t => `your ${NAMES[t.piece.type]} on ${t.square}`))}.`);
            roleAssessment = `Active opponent ${NAMES[piece.type]} eyeing your pieces; watch its direct targets before expanding elsewhere.`;
        } else if (enemyAttackers.length) {
            roleAssessment = realDefs.length >= 2
                ? `Well-defended opponent ${NAMES[piece.type]} on ${square} (guarded by ${realDefs.length} pieces); don't capture it unless the tactics clearly work.`
                : (realDefs.length === 1
                    ? `Challenged opponent ${NAMES[piece.type]} on ${square}, currently backed up once.`
                    : `Undefended opponent ${NAMES[piece.type]} on ${square} under direct attack.`);
        } else {
            facts.push(`${cap(label)} is currently unchallenged, though it has no immediate forced capture right now.`);
            roleAssessment = `Currently uncontested opponent ${NAMES[piece.type]} on ${square}; challenge it if it starts targeting weak squares.`;
        }

        if (enemyAttackers.length) {
            const atkDesc = andList(enemyAttackers.map(a => `your ${NAMES[a.type]} on ${a.square}`));
            const defDesc = realDefs.length
                ? `backed up by their ${andList(realDefs.slice(0, 2).map(s => `${NAMES[board.get(s).type]} on ${s}`))}`
                : 'undefended';
            facts.push(`${cap(label)} is challenged by ${atkDesc} and is ${defDesc}.`);
        } else if (realDefs.length) {
            facts.push(`${cap(label)} is unchallenged right now and backed up by their ${andList(realDefs.slice(0, 2).map(s => `${NAMES[board.get(s).type]} on ${s}`))}.`);
        } else {
            facts.push(`${cap(label)} is currently unchallenged and undefended.`);
        }
    } else {
        // Player's own piece: plain human English, ZERO raw legal-move counts, ONLY 100% legal AND safe destination squares!
        const openFilesForEndgame = 'abcdefgh'.split('').filter(f =>
            !allSquares().some(s => s[0] === f && board.get(s)?.type === 'p')
        );
        const openFilesText = openFilesForEndgame.length
            ? `${openFilesForEndgame.slice(0, 2).join('- or ')}-file`
            : '';

        // Check Tarrasch rook-behind-passed-pawn & fixed outside-pawn endgame roles BEFORE emitting generic mobility!
        let specialEndgameLead = '';
        if (piece.type === 'r' && !hangingPinner && !pins.length) {
            const aheadPawnSq = findPawnAheadOfRookOnFile(board, square, col);
            if (aheadPawnSq && isPassedPawn(board, aheadPawnSq, col)) {
                behindPassedPawn = aheadPawnSq;
                specialEndgameLead = `Your rook on ${square} sits behind your passed ${aheadPawnSq} pawn (Tarrasch rule) — it supports the push while staying active along the file; avoid passive side-steps unless defending a real threat.`;
            } else if (aheadPawnSq) {
                const [pf, pr] = fr(aheadPawnSq);
                const stepY = col === 'w' ? 1 : -1;
                const blockerSq = (pr + stepY >= 0 && pr + stepY < 8) ? sq(pf, pr + stepY) : null;
                const blockerP = blockerSq ? board.get(blockerSq) : null;
                const noAdjEnemyAhead = [-1, 1].every(df => {
                    const nf = pf + df;
                    if (nf < 0 || nf > 7) return true;
                    for (let r = (col === 'w' ? pr + 1 : 0); r < (col === 'w' ? 8 : pr); r++) {
                        const occ = board.get(sq(nf, r));
                        if (occ && occ.color === opp && occ.type === 'p') return false;
                    }
                    return true;
                });
                const aheadRelRank = col === 'w' ? Number(aheadPawnSq[1]) : 9 - Number(aheadPawnSq[1]);
                if (blockerP && blockerP.color === opp && blockerP.type === 'p' && noAdjEnemyAhead && aheadRelRank >= 5) {
                    fixedOutsideTargetSq = blockerSq;
                    specialEndgameLead = `Your rook on ${square} currently sits behind your ${aheadPawnSq} pawn supporting it on the ${square[0]}-file, though because ${ownerOf(opp, me)} pawn on ${blockerSq} fixes ${aheadPawnSq} (not a passed pawn yet), activating the rook${openFilesText ? ` onto the open ${openFilesText}` : ''} pressures ${blockerSq} much more actively than sitting passively.`;
                }
            }
        } else if (piece.type === 'p' && !hangingPinner && !pins.length) {
            const rookBehindSq = findRookBehindPawnOnFile(board, square, col);
            if (passedPawn) {
                specialEndgameLead = rookBehindSq
                    ? `Your passed ${square} pawn has no enemy pawns blocking its path, and your rook on ${rookBehindSq} sits behind it (Tarrasch rule) — support its push with your rook and king.`
                    : `Your passed ${square} pawn has no enemy pawns ahead of it — back it up from behind with a rook (Tarrasch rule) and advance your king to escort it.`;
            } else {
                const [pf, pr] = fr(square);
                const stepY = col === 'w' ? 1 : -1;
                const blockerSq = (pr + stepY >= 0 && pr + stepY < 8) ? sq(pf, pr + stepY) : null;
                const blockerP = blockerSq ? board.get(blockerSq) : null;
                const noAdjEnemyAhead = [-1, 1].every(df => {
                    const nf = pf + df;
                    if (nf < 0 || nf > 7) return true;
                    for (let r = (col === 'w' ? pr + 1 : 0); r < (col === 'w' ? 8 : pr); r++) {
                        const occ = board.get(sq(nf, r));
                        if (occ && occ.color === opp && occ.type === 'p') return false;
                    }
                    return true;
                });
                const pRelRank = col === 'w' ? Number(square[1]) : 9 - Number(square[1]);
                if (blockerP && blockerP.color === opp && blockerP.type === 'p' && noAdjEnemyAhead && pRelRank >= 5 && rookBehindSq) {
                    fixedOutsideTargetSq = blockerSq;
                    specialEndgameLead = `Your ${square} pawn is fixed by ${ownerOf(opp, me)} ${blockerSq} pawn (not passed yet), which turns ${blockerSq} into a target — activate your rook${openFilesText ? ` via the open ${openFilesText}` : ''} to attack ${blockerSq} and turn ${square} into a passed pawn.`;
                }
            }
        }

        let hangingLedFact = false;
        if (hangingPinner) {
            facts.push(`That pin isn't scary at all — their ${NAMES[hangingPinner.pinnerType]} on ${hangingPinner.pinnerSq} is actually hanging to ${hangingPinner.captureSan}!`);
        } else if (isHanging && !pins.length) {
            hangingLedFact = true;
            const atkDesc = andList(enemyAttackers.map(a => `${ownerOf(opp, me)} ${NAMES[a.type]} on ${a.square}`));
            const defNote = realDefs.length === 0
                ? 'unguarded'
                : `insufficiently defended by ${andList(realDefs.map(s => `${NAMES[board.get(s).type]} on ${s}`))}`;
            const escapeClause = safeMoves.length
                ? ` — safe legal responses are ${safeMoves.slice(0, 3).map(m => m.san).join(' or ')}`
                : ' — it has no safe retreat square right now';
            facts.push(`${cap(label)} is hanging — attacked by ${atkDesc} and ${defNote}${escapeClause}.`);
        } else if (specialEndgameLead) {
            facts.push(specialEndgameLead);
        } else if (pins.length && piece.type !== 'k') {
            const p = pins[0];
            if (p.isAbsolute && legalMoves.length === 0) {
                facts.push(`${cap(label)} is absolutely pinned to ${ownerOf(col, me)} king on ${p.behind} by ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner} and legally cannot move.`);
            } else {
                facts.push(`${cap(label)} is pinned by ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner} to ${ownerOf(col, me)} ${NAMES[p.behindType]} on ${p.behind}, so avoid moving it off the pin line.`);
            }
        } else if (piece.type === 'k' && kingMateBlunders.length > 0) {
            const mateWarn = kingMateBlunders.map(x => `${x.move.san} walks into immediate checkmate (${x.mateSan})`).join('; ');
            if (safeMoves.length > 0) {
                facts.push(`${safeMoves.map(m => m.san).join(' or ')} is your only safe king move — ${mateWarn}.`);
            } else {
                facts.push(`${cap(label)} has no safe squares — ${mateWarn}.`);
            }
        } else if (legalMoves.length === 0) {
            facts.push(`${cap(label)} is completely hemmed in with no legal moves right now.`);
        } else if (safeMoves.length === 0) {
            facts.push(`${cap(label)} is cramped with no safe squares to move to right now.`);
        } else if (safeMoves.length <= 2) {
            facts.push(`${cap(label)} is cramped, with limited safe options (${safeMoves.map(m => m.san).join(' or ')}).`);
        } else {
            facts.push(`${cap(label)} is mobile, with safe options such as ${safeMoves.slice(0, 3).map(m => m.san).join(', ')}.`);
        }

        // Attack / defense status (never say a king is "defended" — a king is in check!)
        if (piece.type === 'k') {
            if (enemyAttackers.length) {
                const atkDesc = andList(enemyAttackers.map(a => `${ownerOf(opp, me)} ${NAMES[a.type]} on ${a.square}`));
                facts.push(`${cap(label)} is in check from ${atkDesc}.`);
            } else {
                facts.push(`${cap(label)} is not in check right now.`);
            }
        } else if (hangingLedFact) {
            // Already surfaced hanging + attacker + safe responses as Fact #1
        } else if (enemyAttackers.length) {
            const atkDesc = andList(enemyAttackers.map(a => `${ownerOf(opp, me)} ${NAMES[a.type]} on ${a.square}`));
            const defDesc = realDefs.length
                ? `defended by ${andList(realDefs.map(s => `${NAMES[board.get(s).type]} on ${s}`))}`
                : 'unguarded';
            facts.push(`${cap(label)} is attacked by ${atkDesc} and is ${defDesc}.`);
        } else if (realDefs.length) {
            facts.push(`${cap(label)} is safe right now and guarded by ${andList(realDefs.slice(0, 3).map(s => `${NAMES[board.get(s).type]} on ${s}`))}.`);
        } else {
            facts.push(`${cap(label)} is unattacked right now, though unguarded.`);
        }

        if (pins.length && !facts.some(f => /is pinned by/i.test(f))) {
            const p = pins[0];
            facts.push(`${cap(label)} is pinned by ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner} to ${ownerOf(col, me)} ${NAMES[p.behindType]} on ${p.behind}.`);
        } else if (pinnedOut.length) {
            facts.push(`Its apparent defender on ${pinnedOut[0].defender} is pinned and cannot reliably recapture.`);
        }

        // What it currently hits / guards
        if (enemyTargets.length) {
            facts.push(`It currently targets ${andList(enemyTargets.slice(0, 3).map(t => `${ownerOf(opp, me)} ${NAMES[t.piece.type]} on ${t.square}`))}.`);
        }
        if (friendlyGuarded.length) {
            facts.push(`It currently defends ${andList(friendlyGuarded.slice(0, 3).map(t => `${ownerOf(col, me)} ${NAMES[t.piece.type]} on ${t.square}`))}.`);
        }

        // Positional role & plan assessment (ONLY legal & safe squares!)
        const relRank = col === 'w' ? Number(square[1]) : 9 - Number(square[1]);
        if (hangingPinner) {
            roleAssessment = `Take their hanging ${NAMES[hangingPinner.pinnerType]} on ${hangingPinner.pinnerSq} with ${hangingPinner.captureSan} right away — don't move the pinned ${NAMES[piece.type]} off ${square}.`;
        } else if (isHanging && !pins.length) {
            const atkDesc = andList(enemyAttackers.map(a => `${ownerOf(opp, me)} ${NAMES[a.type]} on ${a.square}`));
            roleAssessment = safeMoves.length
                ? `Currently hanging on ${square} to ${atkDesc} — address the threat first with ${safeMoves.slice(0, 2).map(m => m.san).join(' or ')} before making a slower plan.`
                : `Currently hanging on ${square} to ${atkDesc} — defend it or counter-attack immediately.`;
        } else if (pins.length) {
            const p = pins[0];
            if (p.isAbsolute) {
                const allColLegal = turnBoard.moves({ verbose: true });
                const canCapturePinner = allColLegal.some(m => m.to === p.pinner && m.captured);
                const blockSquares = new Set((p.raySquares || []).filter(s => s !== p.pinner && s !== p.pinned && s !== p.behind));
                const canInterposeOnPin = allColLegal.some(m => m.from !== p.pinned && m.from !== p.behind && blockSquares.has(m.to));
                if (!canCapturePinner && !canInterposeOnPin) {
                    const [px, py] = fr(p.pinner);
                    const [kx, ky] = fr(p.behind);
                    const dx = Math.sign(kx - px);
                    const dy = Math.sign(ky - py);
                    const unpinKingMoves = allColLegal.filter(m => {
                        if (m.from !== p.behind || m.piece !== 'k') return false;
                        const [tx, ty] = fr(m.to);
                        if ((tx - px) * dy === (ty - py) * dx) return false;
                        return !allowsOpponentMateIn1(turnFen, m);
                    });
                    const moveRestriction = legalMoves.length === 0 ? 'legally cannot move' : 'legally cannot move off the pin line';
                    const kingStepHint = unpinKingMoves.length
                        ? `step your king out of the pin (e.g. ${unpinKingMoves.slice(0, 2).map(m => m.san).join(' or ')}) to free it`
                        : 'stepping your king out of the pin is required before it can move';
                    roleAssessment = `Your ${NAMES[piece.type]} on ${square} is absolutely pinned to your king on ${p.behind} by ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner} and ${moveRestriction} — ${kingStepHint}.`;
                } else {
                    roleAssessment = `Keep your ${NAMES[piece.type]} on ${square} shielding your ${NAMES[p.behindType]} on ${p.behind} until you challenge or block ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner}.`;
                }
            } else {
                roleAssessment = `Keep your ${NAMES[piece.type]} on ${square} shielding your ${NAMES[p.behindType]} on ${p.behind} until you challenge or block ${ownerOf(opp, me)} ${NAMES[p.pinnerType]} on ${p.pinner}.`;
            }
        } else if (piece.type === 'n') {
            const onRim = square[0] === 'a' || square[0] === 'h' || relRank <= 2;
            const activeJumps = safeMoves.filter(m => !m.captured && (CENTER_SQS.has(m.to) || EXTENDED_CENTER.has(m.to)));
            const knightOutpostHit = detectKnightOutpost(fen, col, { fromSquare: square });
            if (knightOutpostHit && knightOutpostHit.fromSq === square) {
                roleAssessment = `Can jump to the permanent ${knightOutpostHit.outpostSq} outpost (${knightOutpostHit.san}) where no enemy pawn on adjacent files can ever chase it away.`;
            } else if (relRank >= 5 && relRank <= 6 && !onRim) {
                roleAssessment = `Well-placed forward knight on rank ${relRank}; look to anchor it or trade off enemy defenders.`;
            } else if (activeJumps.length) {
                roleAssessment = `Passive on ${square} right now, but can reroute safely via ${activeJumps.slice(0, 3).map(m => m.san).join(' or ')}.`;
            } else if (safeMoves.length) {
                roleAssessment = `Cramped on ${square}; needs a multi-step reroute (starting safely with ${safeMoves.slice(0, 2).map(m => m.san).join(' or ')}) to reach a better outpost.`;
            } else {
                roleAssessment = `Severely restricted on ${square}; free its path or clear the pressure on it first.`;
            }
        } else if (piece.type === 'b') {
            const darkSq = isDarkSquare(square);
            const ownSameColorPawns = allSquares().filter(s => {
                const p = board.get(s);
                return p && p.color === col && p.type === 'p' && isDarkSquare(s) === darkSq;
            });
            if (safeMoves.length <= 1 && ownSameColorPawns.length >= 2) {
                roleAssessment = `Hemmed in as a bad bishop behind same-color pawns; look to open its diagonal, shift pawns off its color, or trade it.`;
            } else if (enemyTargets.length) {
                roleAssessment = `Active along its diagonal, aiming at ${enemyTargets.map(t => t.square).join(', ')}.`;
            } else {
                roleAssessment = safeMoves.length >= 4
                    ? `Active on ${square} with open lines; look for central breaks or targets along its diagonal.`
                    : `Somewhat boxed in on ${square}; look for open diagonals or central breaks to give it more scope.`;
            }
        } else if (piece.type === 'r') {
            const fileLetter = square[0];
            const ownPawnsOnFile = allSquares().filter(s => s[0] === fileLetter && board.get(s)?.type === 'p' && board.get(s).color === col);
            const oppPawnsOnFile = allSquares().filter(s => s[0] === fileLetter && board.get(s)?.type === 'p' && board.get(s).color === opp);
            if (behindPassedPawn) {
                roleAssessment = `Your rook on ${square} sits behind your passed ${behindPassedPawn} pawn (Tarrasch rule) — it supports the push while staying active along the file; avoid passive side-steps unless defending a real threat.`;
            } else if (fixedOutsideTargetSq) {
                roleAssessment = `Backing up your ${ownPawnsOnFile[0] || `${fileLetter}-`} pawn from behind, with the active option to swing to an open file${openFilesText ? ` (${openFilesText})` : ''} to target ${ownerOf(opp, me)} weak pawn on ${fixedOutsideTargetSq}.`;
            } else if (!ownPawnsOnFile.length && !oppPawnsOnFile.length) {
                roleAssessment = `Standing on the open ${fileLetter}-file; look for penetration squares on the 7th or 8th rank.`;
            } else if (!ownPawnsOnFile.length) {
                roleAssessment = `Standing on the half-open ${fileLetter}-file, pressuring ${ownerOf(opp, me)} pawn on ${oppPawnsOnFile[0]}.`;
            } else {
                roleAssessment = `Blocked by its own pawn on ${ownPawnsOnFile[0]}; look to swing it to an open or half-open file.`;
            }
        } else if (piece.type === 'p') {
            const [fIdx] = fr(square);
            const hasSupportPawn = [-1, 1].some(df => {
                const nf = fIdx + df;
                if (nf < 0 || nf > 7) return false;
                return allSquares().some(s => fr(s)[0] === nf && board.get(s)?.type === 'p' && board.get(s).color === col);
            });
            if (passedPawn) {
                const rookBehindSq = findRookBehindPawnOnFile(board, square, col);
                roleAssessment = rookBehindSq
                    ? `Passed pawn on ${square} backed up from behind by your rook on ${rookBehindSq} (Tarrasch rule); keep pushing with rook and king support.`
                    : `Passed pawn on ${square} with no enemy pawns blocking its promotion path; get a rook behind it and bring your king up.`;
            } else if (fixedOutsideTargetSq) {
                roleAssessment = `Fixed against ${ownerOf(opp, me)} weak ${fixedOutsideTargetSq} pawn; winning ${fixedOutsideTargetSq} with an active rook turns ${square} into a dangerous passed pawn.`;
            } else {
                roleAssessment = !hasSupportPawn
                    ? `Isolated pawn on ${square} with no neighboring friendly pawns; only truly weak if the opponent can reach and attack it.`
                    : `Supported structure pawn on ${square}; check whether advancing it gains space or creates holes behind it.`;
            }
        }
        if (roleAssessment && !facts.includes(roleAssessment)) facts.push(roleAssessment);
    }

    return {
        exists: true,
        square,
        type: piece.type,
        color: col,
        owner,
        isPlayerPiece,
        label,
        isPassedPawn: passedPawn,
        behindPassedPawn,
        legalMoves: legalMoves.map(m => m.san),
        safeMoves: safeMoves.map(m => m.san),
        unsafeMoves: unsafeMoves.map(m => m.san),
        kingMateBlunders: kingMateBlunders.map(x => ({ san: x.move.san, mateSan: x.mateSan })),
        attackedBy: enemyAttackers,
        defendedBy: realDefs,
        underAttack,
        isHanging,
        pinnedOutDefenders: pinnedOut,
        isPinned: pins.length > 0,
        pins,
        hangingPinner,
        enemyTargets: enemyTargets.map(t => ({ square: t.square, type: t.piece.type })),
        friendlyGuarded: friendlyGuarded.map(t => ({ square: t.square, type: t.piece.type })),
        roleAssessment,
        facts,
        summary: facts.slice(0, 2).join(' ')
    };
}

// --- Engine Query Wrapper with Per-Call Cache & Graceful Fallback ---

function createEngineQuerier(engine, defaultDepth, signal) {
    const cache = new Map();
    return async function queryLines(fen, { depth = defaultDepth, multipv = 2 } = {}) {
        if (signal?.aborted) {
            throw new DOMException('Causal probe aborted.', 'AbortError');
        }
        const key = `${fen}|d=${depth}|pv=${multipv}`;
        if (cache.has(key)) return cache.get(key);

        let lines = null;
        if (engine && (typeof engine.lines === 'function' || typeof engine.analyze === 'function')) {
            try {
                const res = typeof engine.lines === 'function'
                    ? await engine.lines(fen, { depth, multipv, signal })
                    : await engine.analyze(fen, { depth, multipv, signal });
                if (Array.isArray(res) && res.length) {
                    lines = res;
                } else if (res && Array.isArray(res.lines) && res.lines.length) {
                    lines = res.lines;
                } else if (res && (res.move || res.bestMove)) {
                    lines = [{
                        move: res.move || res.bestMove,
                        pv: Array.isArray(res.pv) && res.pv.length ? res.pv : [res.move || res.bestMove],
                        depth: res.depth || depth,
                        score: res.score || { cp: res.cp ?? res.evalCp ?? 0, mate: res.mate ?? null }
                    }];
                }
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                // Fall back to deterministic search on non-abort engine failure
                lines = null;
            }
        }
        if (!lines || !lines.length) {
            lines = fallbackSearchLines(fen, { multipv });
        }
        // Deterministic checking forced-mate check (up to Mate-in-4, <2ms) so classic smothered mates
        // like Philidor (Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#) and quiet mate-threat sacrifices (Rxh7!!)
        // are never missed at shallow search depths or offline fallback!
        const topMate = lines[0]?.score?.mate ?? null;
        if (topMate === null || topMate > 4 || topMate < 0) {
            const forcedMate = findForcedCheckMate(fen, 4) || findMateThreatSacrifice(fen);
            if (forcedMate && (topMate === null || topMate < 0 || forcedMate.mateIn < topMate)) {
                const mateLine = {
                    move: forcedMate.pv[0],
                    pv: forcedMate.pv,
                    depth: forcedMate.mateIn * 2,
                    score: { cp: null, mate: forcedMate.mateIn }
                };
                lines = [mateLine, ...lines.filter(l => l.move !== mateLine.move)].slice(0, Math.max(1, multipv));
            }
        }
        // Deterministic 2-move tempo-pawn piece-trap check (e.g. Noah's Ark c5 -> Q moves -> c4 trapping Bb3)
        // so shallow search depths (depth 8-9) or noisy hash states never miss a forced piece trap!
        if ((lines[0]?.score?.mate ?? null) === null && scoreToCp(lines[0]?.score) < 150) {
            const forcedTrap = detectForcedPawnTrap(fen);
            if (forcedTrap) {
                lines = [forcedTrap, ...lines.filter(l => l.move !== forcedTrap.move)].slice(0, Math.max(1, multipv));
            }
        }
        cache.set(key, lines);
        return lines;
    };
}

// --- Resolve Multi-Turn Hypothetical Continuation Lines (e.g. Nxe5 -> Bxd1, Bxh7+ Kxh7 Ng5+ -> Kg8) ---

const HYPO_SAN_RX = /(?:\.{1,3})?\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?)(?![a-z0-9])/g;

function normalizeSanLoose(san = '') {
    return String(san || '').replace(/^\.{1,3}/, '').replace(/[+#!?]+$/g, '').trim();
}

function tryPlaySanOnBoard(board, rawSan) {
    if (!board || !rawSan) return null;
    const clean = String(rawSan).replace(/^\.{1,3}/, '').replace(/[!?]+$/g, '').trim();
    const loose = clean.replace(/[+#]+$/g, '');
    const legal = board.moves({ verbose: true });
    const match = legal.find(m => m.san === clean)
        || legal.find(m => m.san.replace(/[+#]+$/g, '') === loose);
    if (!match) return null;
    return board.move(match);
}

function extractQuestionHypotheticalMoves(question = '') {
    const q = String(question || '').trim();
    if (!q) return [];
    const tokens = [];

    // Explicit SAN moves in order (piece moves, captures, castling)
    for (const m of q.matchAll(HYPO_SAN_RX)) {
        tokens.push({ san: m[1], index: m.index, explicitCheck: /[+#]$/.test(m[1]) });
    }

    // Natural-language king move like "king goes back to g8" / "runs their king to g8" / "moves king to h8"
    const kingStepRx = /\bking\s+(?:goes|moves|steps|retreats|runs|gets|slides)\s+(?:back\s+)?to\s+([a-h][1-8])\b/gi;
    for (const m of q.matchAll(kingStepRx)) {
        const kSan = `K${m[1].toLowerCase()}`;
        if (!tokens.some(t => normalizeSanLoose(t.san) === kSan)) {
            tokens.push({ san: kSan, index: m.index, explicitCheck: false });
        }
    }
    const verbKingStepRx = /\b(?:goes|moves|steps|retreats|runs|brings|sends|slides|tucks)\s+(?:(?:their|his|her|its|the|my|black'?s?|white'?s?)\s+)?king\s+(?:back\s+)?to\s+([a-h][1-8])\b/gi;
    for (const m of q.matchAll(verbKingStepRx)) {
        const kSan = `K${m[1].toLowerCase()}`;
        if (!tokens.some(t => normalizeSanLoose(t.san) === kSan)) {
            tokens.push({ san: kSan, index: m.index, explicitCheck: false });
        }
    }

    tokens.sort((a, b) => a.index - b.index);

    // If question says "... <MoveA> after <MoveB>" (e.g. "runs their king to g8 after Nf7+"), order MoveB BEFORE MoveA!
    const afterMatch = q.match(/\bafter\s+(?:\.{1,3})?(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8][+#]?)/i);
    if (afterMatch && tokens.length >= 2) {
        const afterLoose = normalizeSanLoose(afterMatch[1]);
        const idx = tokens.findIndex(t => normalizeSanLoose(t.san) === afterLoose);
        if (idx > 0) {
            const [afterTok] = tokens.splice(idx, 1);
            afterTok.reorderedByAfter = true;
            tokens.unshift(afterTok);
        }
    }

    return tokens;
}

function collectPriorMoves(priorCandidateLine = [], priorCandidateMove = null, previousTurns = []) {
    const sequences = [];
    if (Array.isArray(priorCandidateLine) && priorCandidateLine.length) {
        sequences.push(priorCandidateLine.map(s => String(s || '').replace(/^\.{1,3}/, '').trim()).filter(Boolean));
    }
    if (priorCandidateMove && typeof priorCandidateMove === 'string') {
        const clean = priorCandidateMove.replace(/^\.{1,3}/, '').trim();
        if (clean) sequences.push([clean]);
    }
    if (Array.isArray(previousTurns) && previousTurns.length) {
        const fromPrev = [];
        for (const t of previousTurns.slice(-3)) {
            const txt = `${t?.player || t?.userQuestion || ''} ${t?.pena || t?.coachReply || ''}`;
            for (const m of txt.matchAll(HYPO_SAN_RX)) {
                fromPrev.push(m[1]);
            }
        }
        if (fromPrev.length) sequences.push(fromPrev);
    }
    return sequences;
}

function resolveHypotheticalContinuation({ question, fen, priorCandidateLine = [], priorCandidateMove = null, previousTurns = [], fallbackBestMoveSan = null, topic = null }) {
    if (!question || !fen) return null;
    const rootBoard = safeBoard(fen);
    if (!rootBoard) return null;

    const qMoves = extractQuestionHypotheticalMoves(question);
    if (!qMoves.length) return null;

    // Check if ALL question moves are already legal directly on root FEN (with matching check status).
    // If the single question move is legal on root FEN and doesn't require a prior prefix, let normal counterfactual handle it!
    const rootLegals = rootBoard.moves({ verbose: true });
    const isLegalOnRoot = tok => {
        const loose = normalizeSanLoose(tok.san);
        const match = rootLegals.find(m => m.san === tok.san)
            || rootLegals.find(m => m.san.replace(/[+#]+$/g, '') === loose);
        if (!match) return false;
        if (tok.explicitCheck && !/[+#]/.test(match.san)) return false;
        return true;
    };
    // Trigger multi-turn hypothetical continuation when EITHER:
    // (a) the FIRST mentioned move in chronological order is NOT legal on root FEN (e.g. "Bxd1" after Nxe5), OR
    // (b) the question explicitly asks about a follow-up move "... <MoveB> after <MoveA>" (e.g. "runs their king to g8 after Nf7+").
    // When the first move IS legal on root FEN without an "after" clause (e.g. "Does Bxh7+ work, and what if Kxh7?"),
    // the standard root counterfactual probe evaluates that candidate move and its full PV cleanly.
    const explicitAfterBranch = Boolean(qMoves.length >= 2 && qMoves[0]?.reorderedByAfter);
    const needsPrefix = !isLegalOnRoot(qMoves[0]);
    if (!needsPrefix && !explicitAfterBranch) return null;

    // NEVER hijack a root-level player candidate move (e.g. "because Black might play Nc6 soon. Should I retreat with Qd3?")
    // into a multi-turn hypothetical line! If topic already resolved a root-legal player move, or a later token in qMoves is
    // legal on root FEN while the first token is an opponent fear/narrative mention, let normal counterfactual handle it!
    if (!explicitAfterBranch) {
        if (topic?.askedMove?.move && topic.askedMove.scope === 'current') return null;
        if (qMoves.length >= 2 && qMoves.slice(1).some(isLegalOnRoot) && /\b(?:might|could|may|will|before|because|worried|afraid)\b/i.test(question)) {
            return null;
        }
    }

    const prefixPools = collectPriorMoves(priorCandidateLine, priorCandidateMove, previousTurns);
    const isExplicitFollowupCue = /\b(?:what\s+(?:if|happens\s+if)|after\b|if\s+(?:they|he|she|white|black|opponent)\s+(?:take|takes|play|plays|capture|captures|run|runs|move|moves|go|goes))\b/i.test(question);
    if (fallbackBestMoveSan && typeof fallbackBestMoveSan === 'string' && (prefixPools.length > 0 || isExplicitFollowupCue)) {
        const cleanBest = fallbackBestMoveSan.replace(/^\.{1,3}/, '').trim();
        if (cleanBest) prefixPools.push([cleanBest]);
    }

    // Helper: try playing a sequence of SAN moves from root FEN; returns { board, played } if ALL succeed
    const tryReplay = seq => {
        const b = safeBoard(fen);
        if (!b) return null;
        const played = [];
        for (const san of seq) {
            const mv = tryPlaySanOnBoard(b, san);
            if (!mv) return null;
            played.push(mv);
        }
        return { board: b, played };
    };

    const qSans = qMoves.map(t => t.san);

    // 1. Try playing question moves directly in sequence (e.g. if question itself gave the full 2+ ply line)
    if (qSans.length >= 2) {
        const direct = tryReplay(qSans);
        if (direct) {
            return {
                afterFen: direct.board.fen(),
                board: direct.board,
                played: direct.played,
                playedSeq: direct.played.map(m => m.san),
                hypotheticalMove: direct.played[direct.played.length - 1],
                prefixSeq: direct.played.slice(0, -1).map(m => m.san)
            };
        }
    }

    // 2. Try prefixes of each prior move pool combined with qSans (deduplicating overlap where qSans[0] is already in prefix!)
    for (const pool of prefixPools) {
        // 2a. First, try finding qSans[0] inside pool (e.g. pool = [Bxh7+, Kxh7, Ng5+, Kg8, Qh5], qSans = [Ng5+, Kg8])
        const overlapIdx = pool.findIndex(s => normalizeSanLoose(s) === normalizeSanLoose(qSans[0]));
        if (overlapIdx >= 0) {
            const merged = [...pool.slice(0, overlapIdx), ...qSans];
            const res = tryReplay(merged);
            if (res && res.played.length >= 2) {
                return {
                    afterFen: res.board.fen(),
                    board: res.board,
                    played: res.played,
                    playedSeq: res.played.map(m => m.san),
                    hypotheticalMove: res.played[res.played.length - 1],
                    prefixSeq: res.played.slice(0, -1).map(m => m.san)
                };
            }
        }

        // 2b. Try every non-empty prefix pool[0..k] + qSans (e.g. pool = [Nxe5, dxe5, ...], k=1 -> [Nxe5, Bxd1]!)
        for (let k = 1; k <= Math.min(pool.length, 6); k++) {
            const merged = [...pool.slice(0, k), ...qSans];
            const res = tryReplay(merged);
            if (res && res.played.length >= 2) {
                return {
                    afterFen: res.board.fen(),
                    board: res.board,
                    played: res.played,
                    playedSeq: res.played.map(m => m.san),
                    hypotheticalMove: res.played[res.played.length - 1],
                    prefixSeq: res.played.slice(0, -1).map(m => m.san)
                };
            }
        }

        // 2c. Also try single legal root moves from pool + qSans (in case pool had non-sequential SANs from coach reply text)
        for (const startSan of pool) {
            const res = tryReplay([startSan, ...qSans]);
            if (res && res.played.length >= 2) {
                return {
                    afterFen: res.board.fen(),
                    board: res.board,
                    played: res.played,
                    playedSeq: res.played.map(m => m.san),
                    hypotheticalMove: res.played[res.played.length - 1],
                    prefixSeq: res.played.slice(0, -1).map(m => m.san)
                };
            }
        }
    }

    return null;
}

// --- Resolve Asked / Counterfactual Move (Including Pronoun "what if they take?") ---

const CF_OPP_NARRATIVE_RX = /\b(?:(?:white|black|they|he|she|(?:my\s+|the\s+)?opponent)\s+(?:just\s+)?(?:played|moved|pushed|is\s+pushing|are\s+pushing|opened|checked\s+me|gave\s+check|kicked\s+my|attacked\s+my|threatened|pinned|castled|took|captured|grabbed|has\s+(?:a\s+|an\s+|just\s+)?|might\s+(?:just\s+)?|could\s+(?:just\s+)?|may\s+(?:just\s+)?|will\s+(?:just\s+)?|wants?\s+to|is\s+threatening\s+to|is\s+about\s+to)|(?:they|he|she)'ll\s+(?:just\s+)?(?:play|push|take|capture|move|castle|go|attack|trade|check)|worried\s+(?:about\s+)?(?:them|they|they'll|white|black|their)|afraid\s+(?:they|they'll|of\s+their)|is\s+pushing\s+[a-h][1-8]\s+toward\s+my)\b/i;
const CF_PLAYER_PROPOSAL_RX = /\b(?:should(?:n't|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|could(?:n't|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|can(?:n't|'t|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|if\s+i\s+(?:play|push|take|capture|grab|win|eat|snatch|trade|swap|retreat|move|step|go|put|castle|sacrifice)|what\s+if\s+i\b|what\s+about\b|how\s+about\b|why\s+not\b|why\s+can(?:'t|not)\s+i\b|why\s+shouldn'?t\s+i\b|is\s+(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b|does\s+(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b)\b/i;

function splitCfClauses(text = '') {
    const primary = String(text || '')
        .split(/(?:[.?!;]+|\s+[—–-]{1,2}\s+)/)
        .map(s => s.trim())
        .filter(Boolean);
    const out = [];
    for (const seg of primary) {
        const subs = seg
            .split(/,?\s+(?:(?:so|but|and)\s+)?(?=(?:should(?:n't|\s+not)?\s+i|could\s+i|can\s+i|what\s+if\s+i|what\s+about|how\s+about|why\s+not|if\s+i\b))/i)
            .map(s => s.trim())
            .filter(Boolean);
        out.push(...subs);
    }
    return out;
}

function isTokenOnlyInOpponentNarrative(q = '', token = '') {
    if (!q || !token) return false;
    const esc = String(token).replace(/[+#!?]+$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!esc) return false;
    const tokRx = new RegExp(`(?<![A-Za-z0-9])${esc}[+#]?(?![A-Za-z0-9])`, 'i');
    const clauses = splitCfClauses(q);
    let sawToken = false;
    for (const cl of clauses) {
        if (!tokRx.test(cl)) continue;
        sawToken = true;
        const isOppNarr = CF_OPP_NARRATIVE_RX.test(cl) && !CF_PLAYER_PROPOSAL_RX.test(cl);
        if (!isOppNarr) return false;
    }
    return sawToken;
}

function isPushBareSquareNonPawn(q = '', moveObj = null, spec = null) {
    if (!q || !moveObj || moveObj.piece === 'p') return false;
    const targetSq = String(moveObj.to || '').toLowerCase();
    if (!targetSq) return false;
    const isBare = Boolean(spec ? spec.bare : !new RegExp(`(?<![A-Za-z0-9])${moveObj.san.replace(/[+#!?]+$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`).test(q));
    if (!isBare) return false;
    return new RegExp(`\\b(?:push(?:ing)?|advanc(?:e|ing))\\s+(?:(?:my|the)\\s+(?:[a-h][- ]?)?pawn\\s+to\\s+)?${targetSq}\\b`, 'i').test(q);
}

function resolveNaturalLanguagePlayerMove(q, fen, playerColor) {
    if (!q || !fen) return null;
    const board = safeBoard(fen);
    if (!board || board.turn() !== playerColor) return null;
    const legal = board.moves({ verbose: true });
    if (!legal.length) return null;

    const pieceMap = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', horse: 'n', pawn: 'p' };
    // e.g. "step to c1", "swing my queen out to h4", "jump my f3 knight up to g5", "put my queen on a8", "pushing f5", "move my rook to d1"
    const rx = /\b(play(?:ing)?|mov(?:e|ing)|step(?:ping)?|go(?:ing)?|walk(?:ing)?|jump(?:ing)?|hop(?:ping)?|swing(?:ing)?|slid(?:e|ing)|bring(?:ing)?|drop(?:ping)?|retreat(?:ing)?|put(?:ting)?|plac(?:e|ing)|push(?:ing)?|advanc(?:e|ing)|develop(?:ing)?|try(?:ing)?)\s+(?:(?:my|the)\s+)?(?:([a-h][1-8])\s+)?(?:(king|queen|rook|bishop|knight|horse|pawn)\s+)?(?:(?:on|from)\s+([a-h][1-8])\s+)?(?:(?:all\s+the\s+way\s+)?(?:out|up|back|over|in|down|forward|safely|right|straight)\s+)*(?:(?:to|onto|into|on)\s+)?([a-h][1-8])\b/i;
    // Verb-less natural piece destination: "what about queen to a8?", "my queen to a8", "bishop to c4"
    const directPieceToRx = /\b(?:(?:my|the|a)\s+)?(?:([a-h][1-8])\s+)?(king|queen|rook|bishop|knight|horse|pawn)(?:\s+(?:on|from)\s+([a-h][1-8]))?\s+(?:(?:all\s+the\s+way\s+)?(?:back|up|down|over|out)\s+)?(?:to|onto|into)\s+([a-h][1-8])\b/i;
    // Natural check-on/from-square phrasing: "what about checking on a8?", "should I check from a8?", "attack from a8", "a8 check"
    const checkOnSqRx = /\b(?:(?:give|giving|deliver|delivering|play|playing|try|trying)\s+(?:a\s+|an\s+)?)?(?:(queen|rook|bishop|knight|horse|pawn)\s+)?check(?:ing|mate)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|pawn))?\s+(?:on|at|to|from)\s+([a-h][1-8])\b/i;
    const attackFromSqRx = /\b(?:(queen|rook|bishop|knight|horse|pawn)\s+)?attack(?:ing)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|pawn))?\s+from\s+([a-h][1-8])\b/i;
    const sqCheckRx = /\b(?:the\s+|a\s+)?([a-h][1-8])\s+check\b/i;
    // Natural named-piece capture phrasing: "should my queen grab the b7 pawn with check?", "capture the c4 pawn", "win b7"
    const nlCaptureRx = /\b(?:(?:my|the)\s+)?(?:(queen|rook|bishop|knight|horse|king|pawn)\s+)?(?:grab(?:s|bing)?|tak(?:es?|ing)|captur(?:es?|ing)|win(?:s|ning)?|eat(?:s|ing)?|snatch(?:es|ing)?)\s+(?:(?:the|their|his|her|white'?s?|black'?s?|opponent'?s?|enemy|that|this|a|an)\s+)*(?:(?:free|hanging|undefended|unprotected|loose|poisoned|extra|central|center|isolated|passed|backward|weak|trapped|exposed)\s+)*(?:(?:[a-h]-)?(?:pawn|knight|horse|bishop|rook|queen|king)\s+)?(?:(?:on|at)\s+)?([a-h][1-8])(?:\s+(?:pawn|knight|horse|bishop|rook|queen|king))?(?:\s+(with\s+check))?\b/i;
    const fromToMoveRx = /\b(?:mov(?:e|ing)|go(?:ing)?|play(?:ing)?|step(?:ping)?|slid(?:e|ing)|jump(?:ing)?)\s+from\s+([a-h][1-8])\s+(?:to|onto|into)\s+([a-h][1-8])\b/i;

    const clauses = splitCfClauses(q);
    for (const cl of clauses) {
        if (CF_OPP_NARRATIVE_RX.test(cl) && !CF_PLAYER_PROPOSAL_RX.test(cl)) continue;

        // Prefer the earliest legal natural-language move match in left-to-right clause order
        // so "push a4 ..., or take the rook on e7" resolves `a4` first, while "my queen grab the b7 pawn with check" resolves `Qxb7+`!
        const candidatesByIndex = [];
        const addMatch = (idx, mv) => {
            if (mv) candidatesByIndex.push({ idx: Number.isFinite(idx) ? idx : 999999, mv });
        };

        const cm = cl.match(checkOnSqRx);
        const am = !cm ? cl.match(attackFromSqRx) : null;
        const sm = (!cm && !am) ? cl.match(sqCheckRx) : null;
        if (cm || am || sm) {
            const skipInCheck = cm && /\bin\s+$/i.test(cl.slice(Math.max(0, cm.index - 12), cm.index));
            if (!skipInCheck) {
                const destSq = (cm ? cm[3] : (am ? am[3] : sm[1])).toLowerCase();
                const pieceWord = ((cm && (cm[1] || cm[2])) || (am && (am[1] || am[2])) || null)?.toLowerCase()
                    || cl.match(/\bwith\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|pawn)\b/i)?.[1]?.toLowerCase()
                    || null;
                const allToSq = legal.filter(mv => mv.to === destSq);
                let checkCands = allToSq.filter(mv => /[+#]$/.test(mv.san || ''));
                if (!checkCands.length && am) checkCands = allToSq;
                if (pieceWord && pieceMap[pieceWord]) {
                    const byType = checkCands.filter(mv => mv.piece === pieceMap[pieceWord]);
                    if (byType.length) checkCands = byType;
                }
                if (checkCands.length >= 1) {
                    checkCands.sort((a, b) => (Number(b.san.includes('#')) - Number(a.san.includes('#'))) || (Number(b.san.includes('+')) - Number(a.san.includes('+'))) || (Number(Boolean(b.captured)) - Number(Boolean(a.captured))));
                    addMatch((cm || am || sm).index, checkCands[0]);
                }
            }
        }

        const capM = cl.match(nlCaptureRx);
        if (capM) {
            const leadPieceWord = capM[1]?.toLowerCase()
                || cl.match(/\bwith\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|king|pawn)\b/i)?.[1]?.toLowerCase()
                || null;
            const targetSq = capM[2].toLowerCase();
            const wantsCheck = Boolean(capM[3]);
            let capCands = legal.filter(mv => mv.to === targetSq && mv.captured);
            if (capCands.length) {
                if (leadPieceWord && pieceMap[leadPieceWord]) {
                    const byType = capCands.filter(mv => mv.piece === pieceMap[leadPieceWord]);
                    if (byType.length) capCands = byType;
                }
                if (wantsCheck) {
                    const byCheck = capCands.filter(mv => /[+#]$/.test(mv.san || ''));
                    if (byCheck.length) capCands = byCheck;
                }
                capCands.sort((a, b) => (Number(b.san.includes('#')) - Number(a.san.includes('#'))) || (Number(b.san.includes('+')) - Number(a.san.includes('+'))));
                addMatch(capM.index, capCands[0]);
            }
        }

        const ftm = cl.match(fromToMoveRx);
        if (ftm) {
            const hit = legal.find(mv => mv.from === ftm[1].toLowerCase() && mv.to === ftm[2].toLowerCase());
            if (hit) {
                addMatch(ftm.index, hit);
            }
        }

        const m = cl.match(rx);
        if (m) {
            const verb = m[1].toLowerCase();
            const srcHint = (m[2] || m[4] || '').toLowerCase() || null;
            const pieceWord = m[3] ? m[3].toLowerCase() : null;
            const destSq = m[5].toLowerCase();

            let cands = legal.filter(mv => mv.to === destSq);
            if (cands.length) {
                if (srcHint) {
                    const fromMatch = cands.filter(mv => mv.from === srcHint);
                    if (fromMatch.length) cands = fromMatch;
                }
                if (pieceWord && pieceMap[pieceWord]) {
                    const typeMatch = cands.filter(mv => mv.piece === pieceMap[pieceWord]);
                    if (typeMatch.length) cands = typeMatch;
                    else cands = [];
                } else if (verb.startsWith('push') || verb.startsWith('advanc')) {
                    const pawnMatch = cands.filter(mv => mv.piece === 'p' && !mv.captured);
                    if (pawnMatch.length) cands = pawnMatch;
                    else cands = [];
                } else if (verb.startsWith('step') || verb.startsWith('walk')) {
                    const kingMatch = cands.filter(mv => mv.piece === 'k');
                    if (kingMatch.length) cands = kingMatch;
                }
                if (cands.length === 1) {
                    addMatch(m.index, cands[0]);
                }
            }
        }

        const dm = cl.match(directPieceToRx);
        if (dm) {
            const srcHint = (dm[1] || dm[3] || '').toLowerCase() || null;
            const type = pieceMap[dm[2].toLowerCase()];
            const destSq = dm[4].toLowerCase();
            let cands = legal.filter(mv => mv.piece === type && mv.to === destSq);
            if (srcHint) {
                const fromMatch = cands.filter(mv => mv.from === srcHint);
                if (fromMatch.length) cands = fromMatch;
            }
            if (cands.length >= 1) {
                addMatch(dm.index, cands[0]);
            }
        }

        if (candidatesByIndex.length) {
            candidatesByIndex.sort((a, b) => a.idx - b.idx);
            const best = candidatesByIndex[0].mv;
            return { move: best, fen, scope: 'current', raw: best.san };
        }
    }
    return null;
}

function resolveCounterfactualMove({ question, fen, beforeFen, playedMove, askedMove, topic, bestLine, priorCandidateMove = null, previousTurns = [], playerColor = 'w' }) {
    // 1. Explicit askedMove object or string
    if (askedMove) {
        if (askedMove.move && askedMove.fen) return askedMove;
        if (typeof askedMove === 'string') {
            const parsed = extractAskedMove(askedMove, fen, beforeFen);
            if (parsed) return parsed;
        }
    }
    // 2. Topic already resolved an askedMove
    if (topic?.askedMove?.move && topic?.askedMove?.fen) {
        return topic.askedMove;
    }
    // If DialogueTracker detected a pivot away from a dismissed topic and found NO asked move in the new clause,
    // do not re-parse a dismissed square from the acknowledgment prefix as a counterfactual move.
    if (topic && topic.pivotDetected && !topic.askedMove
        && ['plan_question', 'trade_question', 'acknowledgment_pivot', 'piece_question'].includes(topic.intent)) {
        return null;
    }
    // 3. Parse directly from question (avoiding piece-on-square confusion like "my knight on d7")
    if (question) {
        const rawQ = String(question || '')
            .replace(/\bcant\b/gi, "can't")
            .replace(/\bdont\b/gi, "don't")
            .replace(/\bwont\b/gi, "won't")
            .replace(/\bshouldnt\b/gi, "shouldn't")
            .replace(/\b(?:pls|plz)\b/gi, 'please');
        const q = normalizeSpokenChessInput(rawQ, { fen, beforeFen }).text;
        const isPieceStatusOnly = /\b(?:my|their|the|that)\s+(?:pawn|knight|bishop|rook|queen|king)\s+(?:on|at|in)\s+[a-h][1-8]\b/i.test(q)
            && !/\b(?:why\s+not|what\s+if|instead|play|push|tak(?:e|ing)|captur(?:e|ing)|grab(?:bing)?|mov(?:e|ing)|put(?:ting)?|plac(?:e|ing)|bring(?:ing)?|drop(?:ping)?|go\s+to|check(?:ing)?)\b/i.test(q);
        const curBoardForCf = safeBoard(fen);
        const isAfterPlayerMoveOppTurn = Boolean(
            playedMove && playedMove.color === playerColor && curBoardForCf && curBoardForCf.turn() !== playerColor
        );
        const asksOppReplyExplicitly = /\b(?:what\s+if\s+(?:they|he|she|white|black|opponent)|if\s+(?:they|he|she|white|black|opponent)|why\s+can(?:'t|not)\s+(?:they|he|she|their\s+\w+|white|black)|why\s+can\s+(?:they|he|she|their\s+\w+|white|black)\s+not)\b/i.test(q);
        const rejectOppRefutationAsCf = cand => Boolean(
            isAfterPlayerMoveOppTurn
            && !asksOppReplyExplicitly
            && cand?.move
            && cand.move.color !== playerColor
        );
        if (!isPieceStatusOnly) {
            const extracted = extractAskedMove(q, fen, beforeFen);
            if (extracted) {
                // If the question mentions an already-played opponent move (e.g. "They just pushed d5 — should I play Rd2?"
                // or "White just checked me with Qb3+ — should I step to c1?"), prefer ANY legal candidate move for the
                // player on the current FEN (SAN or natural-language) and NEVER probe the opponent's past move as the player's candidate!
                let chosen = extracted;
                const chosenBaseSan = String(chosen.move?.san || chosen.raw || '').replace(/^\.+/, '').replace(/[+#!?]+$/g, '');
                const extractedExplicitInText = Boolean(
                    chosenBaseSan
                    && new RegExp(`(?<![A-Za-z0-9])${chosenBaseSan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`).test(q)
                );
                if (!extractedExplicitInText) {
                    const nlOverride = resolveNaturalLanguagePlayerMove(q, fen, playerColor);
                    if (nlOverride && !rejectOppRefutationAsCf(nlOverride)) {
                        chosen = nlOverride;
                    }
                }
                const isPastOpponentMove = Boolean(
                    chosen.scope === 'before'
                    && playedMove
                    && playedMove.color !== playerColor
                    && (chosen.move.from + chosen.move.to) === (playedMove.from + playedMove.to)
                );
                if (chosen.scope === 'before' && playedMove && playedMove.color !== playerColor) {
                    const currentOnly = extractAskedMove(q, fen, '')
                        || resolveNaturalLanguagePlayerMove(q, fen, playerColor);
                    if (currentOnly) {
                        chosen = currentOnly;
                    } else if (isPastOpponentMove && /\b(?:should\s+i|can\s+i|what\s+about|is\s+.{1,20}\s+good|instead|or\b|step\s+to|move\s+to|go\s+to|push|play)\b/i.test(q)) {
                        chosen = null;
                    }
                }
                if (chosen) {
                    const baseSan = chosen.move.san.replace(/[+#]/g, '');
                    const writtenAsCheck = new RegExp(`(?<![A-Za-z0-9])${baseSan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[+#](?![A-Za-z0-9])`).test(q);
                    const badPushOrOpp = isPushBareSquareNonPawn(q, chosen.move, null)
                        || isTokenOnlyInOpponentNarrative(q, chosen.raw || chosen.move.san);
                    if (!badPushOrOpp && !(writtenAsCheck && !/[+#]/.test(chosen.move.san)) && !rejectOppRefutationAsCf(chosen)) {
                        return chosen;
                    }
                }
            }
            const nlCand = resolveNaturalLanguagePlayerMove(q, fen, playerColor);
            if (nlCand && !rejectOppRefutationAsCf(nlCand)) {
                return nlCand;
            }
            const parsed = parseQuestionMove(q, fen);
            if (parsed?.status === 'move') {
                const baseSan = parsed.move.san.replace(/[+#]/g, '');
                const writtenAsCheck = new RegExp(`(?<![A-Za-z0-9])${baseSan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[+#](?![A-Za-z0-9])`).test(q);
                const parsedCand = { move: parsed.move, fen: parsed.fen, scope: parsed.opponent ? 'flipped' : 'current', raw: parsed.move.san };
                // NEVER let parseQuestionMove override dialogue-state.js when topic was already computed with askedMove === null
                // unless there is an explicit legal non-bare SAN in a non-opponent-narrative clause.
                // NEVER map "push d5" / "pushing h4" bare squares to non-pawn piece captures (Bxd5, Nxh4),
                // and NEVER grab a move from an opponent narrative clause ("White has ... and is pushing h4", "they'll push d5")!
                const blockedByTopicNull = Boolean(topic && !topic.askedMove && parsed.spec?.bare);
                const blockedByPushNonPawn = isPushBareSquareNonPawn(q, parsed.move, parsed.spec);
                const blockedByOppNarrative = isTokenOnlyInOpponentNarrative(q, parsed.spec?.raw || parsed.move.to);
                if (!blockedByTopicNull && !blockedByPushNonPawn && !blockedByOppNarrative
                    && !(writtenAsCheck && !/[+#]/.test(parsed.move.san)) && !rejectOppRefutationAsCf(parsedCand)) {
                    return parsedCand;
                }
            }
            // Natural-language capture mention: "taking on g2", "capture on e5", "grab b7"
            const capMatch = q.match(/\b(?:tak(?:e|ing)|captur(?:e|ing)|grab(?:bing)?)\s+(?:the\s+(?:free\s+)?(?:\w+\s+)?)?(?:on\s+)?([a-h][1-8])\b/i);
            if (capMatch && !(isAfterPlayerMoveOppTurn && !asksOppReplyExplicitly)) {
                const targetSq = capMatch[1].toLowerCase();
                const board = curBoardForCf;
                if (board) {
                    const caps = board.moves({ verbose: true }).filter(m => m.to === targetSq && m.captured);
                    if (caps.length) {
                        const prefFrom = topic?.focusSquare || null;
                        caps.sort((a, b) => (prefFrom && b.from === prefFrom ? 20 : 0) - (prefFrom && a.from === prefFrom ? 20 : 0));
                        return { move: caps[0], fen, scope: 'current', raw: caps[0].san };
                    }
                }
            }
        }

        // 4. "<sq> fork" / "fork on <sq>" mention (e.g. "what about the c7 fork?")
        const forkMatch = q.match(/\b([a-h][1-8])\s+fork\b|\bfork(?:ing)?\s+(?:on|at|to|with)\s+([a-h][1-8])\b/i);
        if (forkMatch) {
            const targetSq = (forkMatch[1] || forkMatch[2]).toLowerCase();
            for (const tf of [fen, ...(beforeFen ? [beforeFen] : [])]) {
                const tb = safeBoard(tf);
                if (!tb) continue;
                const cands = tb.moves({ verbose: true }).filter(m => m.to === targetSq);
                if (!cands.length) continue;
                cands.sort((a, b) => (b.san.includes('+') ? 10 : 0) + (b.piece === 'n' ? 6 : 0) + (b.captured ? 3 : 0)
                    - ((a.san.includes('+') ? 10 : 0) + (a.piece === 'n' ? 6 : 0) + (a.captured ? 3 : 0)));
                return { move: cands[0], fen: tf, scope: tf === fen ? 'current' : 'before', raw: cands[0].san };
            }
        }

        // 5. Pronoun/piece recapture counterfactual ("what if they take?", "why can't they just take back?",
        //    "wait why can their pawn not just take my knight back?") — checked BEFORE bare-why inheritance,
        //    EXCEPT first-person anaphoric capture follow-ups ("why can't I take there/it/that?" without "back"),
        //    which refer to the player's own prior candidate capture and must inherit it in Step 6!
        const isPlayerAnaphoricCapFollowup = /\bwhy\s+(?:can'?t|cannot|shouldn'?t)\s+i\s+(?:just\s+)?(?:take|capture|grab)\s+(?:it|that|there)\b/i.test(q)
            && !/\bback\b/i.test(q);
        const asksRecapture = !isPlayerAnaphoricCapFollowup && /\b(?:what\s+if\s+(?:they|he|she|white|black|opponent)\s+(?:just\s+)?(?:take|takes|capture|captures|grab|grabs)|why\s+can(?:'t|not)\s+(?:they|he|she|white|black|i|my\s+\w+|their\s+\w+)\s+(?:just\s+)?(?:take|capture|grab)|why\s+can\s+(?:they|he|she|white|black|i|my\s+\w+|their\s+\w+)\s+not\s+(?:just\s+)?(?:take|capture|grab)|if\s+(?:they|he|she|white|black)\s+takes?\b)\b/i.test(q);
        if (asksRecapture) {
            const board = safeBoard(fen);
            if (board) {
                const mentionsPawn = /\bpawn\b/i.test(q);
                const preferCap = (caps, targetSq) => {
                    const onTarget = targetSq ? caps.filter(m => m.to === targetSq) : [];
                    const pool = onTarget.length ? onTarget : caps;
                    return pool.sort((a, b) =>
                        (mentionsPawn ? (Number(b.piece === 'p') - Number(a.piece === 'p')) * 20 : 0)
                        || (VALUE[b.captured] - VALUE[a.captured])
                        || (VALUE[a.piece] - VALUE[b.piece])
                    )[0] || null;
                };

                // 5a. If a prior candidate capture (e.g. Nxd4) is legal on root FEN, simulate it first so we probe the exact recapture (exd4)!
                if (priorCandidateMove) {
                    const cleanPrior = normalizeSanLoose(priorCandidateMove);
                    const priorMatch = board.moves({ verbose: true }).find(m => m.san.replace(/[+#]+$/g, '') === cleanPrior && m.captured);
                    if (priorMatch) {
                        const afterPrior = playUci(fen, priorMatch.from + priorMatch.to + (priorMatch.promotion || ''));
                        if (afterPrior) {
                            const caps = afterPrior.chess.moves({ verbose: true }).filter(m => m.captured);
                            const pick = preferCap(caps, priorMatch.to);
                            if (pick) {
                                return {
                                    move: pick,
                                    fen: afterPrior.fen,
                                    scope: 'hypothetical_recapture',
                                    raw: pick.san,
                                    inferredRecapture: true,
                                    priorMoveSan: priorMatch.san
                                };
                            }
                        }
                    }
                }

                // 5b. Try captures directly on current fen first, then on flipped turn
                const targetSq = playedMove?.to || topic?.focusSquare || (bestLine?.move ? bestLine.move.slice(2, 4) : null);
                const tryFens = [fen];
                const flipped = withTurn(fen, other(board.turn()));
                if (!board.in_check() && flipped !== fen) tryFens.push(flipped);
                for (const tf of tryFens) {
                    const tb = safeBoard(tf);
                    if (!tb) continue;
                    const caps = tb.moves({ verbose: true }).filter(m => m.captured);
                    const pick = preferCap(caps, targetSq);
                    if (pick) {
                        // Only accept directly on current FEN if it actually captures onto targetSq or matches requested piece type
                        if (tf === fen && targetSq && pick.to !== targetSq && priorCandidateMove) continue;
                        return { move: pick, fen: tf, scope: tf === fen ? 'current' : 'flipped', raw: pick.san, inferredRecapture: true };
                    }
                }

                // 5c. Fallback: if opponent has a pinned defender (e.g. e3 pawn pinned by Re8 to Qe2) and root has a capture onto a square it guards (e.g. Nxd4), simulate that capture -> pinned recapture (exd4)!
                const oppCol = other(board.turn());
                const oppPins = relativePins(fen, oppCol);
                if (oppPins.length) {
                    const rootCaps = board.moves({ verbose: true }).filter(m => m.captured);
                    for (const rc of rootCaps) {
                        const { pinnedOut } = effectiveDefenders(fen, rc.to, oppCol);
                        if (!pinnedOut.length) continue;
                        const afterRc = playUci(fen, rc.from + rc.to + (rc.promotion || ''));
                        if (!afterRc) continue;
                        const recaps = afterRc.chess.moves({ verbose: true }).filter(m => m.to === rc.to && m.captured && pinnedOut.some(po => po.defender === m.from));
                        const pick = preferCap(recaps, rc.to);
                        if (pick) {
                            return {
                                move: pick,
                                fen: afterRc.fen,
                                scope: 'hypothetical_recapture',
                                raw: pick.san,
                                inferredRecapture: true,
                                priorMoveSan: rc.san
                            };
                        }
                    }
                }
            }
        }

        // 6. Bare "why?" OR anaphoric counterfactual follow-up ("What happens if I take it anyway?", "Why can't I take there?", "Why not?")
        //    inheriting prior candidate move from DialogueTracker (`priorCandidateMove`) or `previousTurns`.
        const isAnaphoricFollowup = /\b(?:(?:what\s+happens\s+)?if\s+i\s+(?:just\s+)?(?:take|capture|grab|play|push|do|try|go\s+for)\s+(?:it|that|there)|(?:take|play|push|do)\s+it\s+anyway|what\s+happens\s+(?:right\s+)?after(?:\s+that)?|why\s+(?:can'?t|cannot|shouldn'?t)\s+i\s+(?:just\s+)?(?:take|capture|grab|play|do)\s+(?:it|that|there)|why\s+is\s+(?:it|that)\s+(?:bad|wrong|a\s+trap|a\s+mistake|a\s+blunder)|why\s+not|(?:would|is|does|will)\s+(?:that(?:\s+move)?|it)\s+(?:be\s+)?(?:good|bad|ok(?:ay)?|playable|fine|solid|strong|safe|sound|work|better|worth\s+it))\b/i.test(q);
        const playerJustMoved = Boolean(playedMove && playedMove.color === playerColor);
        const isBareWhyOrAnaphora = (
            topic?.intent === 'why_followup'
            || /^\s*(?:wait[,!\s]*)?(?:but\s+)?why\b/i.test(q)
            || isAnaphoricFollowup
            || (topic?.intent === 'counterfactual' && !topic?.focusSquare && !topic?.askedMove && topic?.counterfactualKind !== 'ignore' && topic?.counterfactualKind !== 'recapture')
        )
            && !playerJustMoved
            && !topic?.focusSquare;
        if (isBareWhyOrAnaphora) {
            const board = safeBoard(fen);
            if (board) {
                let inheritedSan = priorCandidateMove;
                if (!inheritedSan && Array.isArray(previousTurns) && previousTurns.length) {
                    for (let i = previousTurns.length - 1; i >= 0; i--) {
                        const prevQ = String(previousTurns[i]?.player || previousTurns[i]?.userQuestion || '').trim();
                        if (!prevQ) continue;
                        const prevExt = extractAskedMove(prevQ, fen);
                        if (prevExt?.move?.san) {
                            inheritedSan = prevExt.move.san;
                            break;
                        }
                        const prevParsed = parseQuestionMove(prevQ, fen);
                        if (prevParsed?.status === 'move' && !prevParsed.opponent && prevParsed.move?.san) {
                            inheritedSan = prevParsed.move.san;
                            break;
                        }
                    }
                }
                if (inheritedSan) {
                    const cleanPrior = normalizeSanLoose(inheritedSan);
                    const match = board.moves({ verbose: true }).find(m => m.san.replace(/[+#]+$/g, '') === cleanPrior);
                    if (match) {
                        return { move: match, fen, scope: 'current', raw: match.san, inheritedFromPriorTurn: true };
                    }
                }
                // Pure K+P endgame: "Why is pushing the pawn right away bad?" without prior turn
                if (isPureKingPawnEndgame(board) && /\bpush(?:ing)?\s+(?:the|my|that)\s+pawn\b/i.test(q)) {
                    const pawnPushes = board.moves({ verbose: true }).filter(m => m.piece === 'p' && !m.captured);
                    if (pawnPushes.length === 1) {
                        return { move: pawnPushes[0], fen, scope: 'current', raw: pawnPushes[0].san };
                    }
                }
            }
        }
    }
    return null;
}

function resolveComparedCandidateMove({ question, baseFen, primaryMove, previousTurns = [], inheritedFromPriorTurn = false }) {
    if (!baseFen || !primaryMove) return null;
    const sources = [];
    if (question) sources.push(question);
    if (inheritedFromPriorTurn && Array.isArray(previousTurns) && previousTurns.length) {
        for (let i = previousTurns.length - 1; i >= 0; i--) {
            const prevQ = String(previousTurns[i]?.player || previousTurns[i]?.userQuestion || '').trim();
            if (prevQ) sources.push(prevQ);
        }
    }
    const board = safeBoard(baseFen);
    if (!board) return null;
    const primaryUci = primaryMove.from + primaryMove.to + (primaryMove.promotion || '');

    for (const src of sources) {
        const q = normalizeSpokenChessInput(src, { fen: baseFen }).text;
        const compMatch = q.match(/\b(?:better\s+than|rather\s+than|instead\s+of|over|vs\.?|versus)\s+(.{2,48}?)(?:[?!.,;]|$)/i)
            || q.match(/\bor\s+(?:is\s+|should\s+i\s+|can\s+i\s+|play\s+|try\s+|jump\s+|push\s+|start\s+with\s+)?(.{2,48}?)(?:[?!.,;]|$)/i);
        if (!compMatch) continue;
        const clause = compMatch[1].trim();

        // 1. Explicit SAN inside the comparison clause
        const extracted = extractAskedMove(clause, baseFen);
        if (extracted?.move && extracted.fen === baseFen) {
            const uci = extracted.move.from + extracted.move.to + (extracted.move.promotion || '');
            if (uci !== primaryUci) return { move: extracted.move, rawClause: clause };
        }
        const parsed = parseQuestionMove(clause, baseFen);
        if (parsed?.status === 'move' && !parsed.opponent && parsed.move) {
            const uci = parsed.move.from + parsed.move.to + (parsed.move.promotion || '');
            if (uci !== primaryUci) return { move: parsed.move, rawClause: clause };
        }

        // 2. Natural-language capture mention: "taking on e3", "capturing e3", "grabbing on e3"
        const capMatch = clause.match(/\b(?:tak(?:e|ing)|captur(?:e|ing)|grab(?:bing)?)\s+(?:the\s+(?:free\s+)?(?:\w+\s+)?)?(?:on\s+)?([a-h][1-8])\b/i);
        if (capMatch) {
            const targetSq = capMatch[1].toLowerCase();
            const caps = board.moves({ verbose: true })
                .filter(m => m.to === targetSq && m.captured && (m.from + m.to + (m.promotion || '')) !== primaryUci)
                .sort((a, b) => (VALUE[a.piece] || 0) - (VALUE[b.piece] || 0));
            if (caps.length) {
                return { move: caps[0], rawClause: clause, naturalTargetSq: targetSq };
            }
        }
    }
    return null;
}

function pinLineLabel(pin) {
    if (!pin?.pinner || !pin?.behind) return 'the pin line';
    if (pin.pinner[0] === pin.behind[0]) return `the ${pin.pinner[0]}-file`;
    if (pin.pinner[1] === pin.behind[1]) return `rank ${pin.pinner[1]}`;
    return `the ${pin.pinner}-${pin.behind} diagonal`;
}

function formatEnemyRelativePinFact(pin) {
    if (!pin) return '';
    const line = pinLineLabel(pin);
    if (pin.isAbsolute) {
        return `Their ${NAMES[pin.pinnedType]} on ${pin.pinned} is pinned to their king on ${pin.behind} by your ${NAMES[pin.pinnerType]} on ${pin.pinner} — it cannot legally move off ${line}.`;
    }
    return `Their ${NAMES[pin.pinnedType]} on ${pin.pinned} is pinned to their ${NAMES[pin.behindType]} on ${pin.behind} by your ${NAMES[pin.pinnerType]} on ${pin.pinner} — it cannot safely move off ${line} without dropping their ${NAMES[pin.behindType]}.`;
}

function formatMateContinuationWithOrigin(frames, playerColor, { prefixMoves = [], style = 'delivers' } = {}) {
    if (!Array.isArray(frames) || !frames.length) return { text: '', hasExplicitKnightOrigin: false };
    const mateIdx = frames.findIndex(f => f.move?.san?.includes('#'));
    if (mateIdx < 0) return { text: plainSanSeq(frames, 5), hasExplicitKnightOrigin: false };
    const mateFrame = frames[mateIdx];
    const m = mateFrame.move;
    if (m.piece === 'n' && mateFrame.before) {
        const sameColorKnights = allSquares().filter(s => {
            const p = mateFrame.before.get(s);
            return p && p.color === m.color && p.type === 'n';
        });
        const priorKnightMoved = [...(prefixMoves || []), ...frames.slice(0, mateIdx).map(f => f.move)]
            .some(pm => pm && pm.color === m.color && pm.piece === 'n');
        if (sameColorKnights.length >= 2 || priorKnightMoved) {
            const moverOwner = ownerOf(m.color, playerColor);
            const finalClause = style === 'for_mate'
                ? `${moverOwner} knight on ${m.from} plays ${m.san} for forced checkmate`
                : `${moverOwner} knight on ${m.from} delivers checkmate with ${m.san}`;
            if (mateIdx === 2) {
                return {
                    text: `${frames[0].move.san}, forcing ${frames[1].move.san}, and then ${finalClause}`,
                    hasExplicitKnightOrigin: true
                };
            }
            const lead = plainSanSeq(frames.slice(0, mateIdx), mateIdx);
            return {
                text: lead ? `${lead}, and then ${finalClause}` : finalClause,
                hasExplicitKnightOrigin: true
            };
        }
    }
    return { text: plainSanSeq(frames, 5), hasExplicitKnightOrigin: false };
}

function resolveFocusSquare({ question, fen, topic, playerColor }) {
    if (topic?.focusSquare && /^[a-h][1-8]$/.test(topic.focusSquare)) {
        return topic.focusSquare;
    }
    if (!question || !fen) return null;
    const board = safeBoard(fen);
    if (!board) return null;
    const q = normalizeSpokenChessInput(question, { fen }).text;
    // Pattern: "my knight on d7", "their queen on h6", "White's queen on h6", "d7 knight", "g4 pawn"
    const m1 = q.match(/\b(?:(?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|the|that|this|white'?s?|black'?s?)?\s*(pawn|knight|bishop|rook|queen|king)\s+(?:on|at|in)\s+([a-h][1-8])\b/i);
    if (m1) return m1[2].toLowerCase();
    const m2 = q.match(/\b([a-h][1-8])\s+(pawn|knight|bishop|rook|queen|king)\b/i);
    if (m2) return m2[1].toLowerCase();
    // Unique piece name ("is my bishop stuck?", "what about their queen?")
    const m3 = q.match(/\b((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?)\s+(knight|bishop|rook|queen|king)\b/i);
    if (m3) {
        const ownerWord = m3[1].toLowerCase().trim();
        const col = ownerWord.startsWith('w') ? 'w'
            : ownerWord.startsWith('b') ? 'b'
            : (ownerWord === 'my' || ownerWord === 'our') ? playerColor
            : other(playerColor);
        const typeMap = { knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
        const type = typeMap[m3[2].toLowerCase()];
        const hits = allSquares().filter(s => board.get(s)?.type === type && board.get(s).color === col);
        if (hits.length === 1) return hits[0];
    }
    return null;
}

// Helper: when a player moves a pinned piece and Stockfish approves it (e.g., Legal's Mate Nxe5! despite Bg4 pinning f3->Qd1),
// probe the greedy capture of the piece behind the pin (e.g. Bxd1) to surface the exact forced tactical refutation!
async function probePseudoPinTrap({ baseFen, afterMoveFen, move, moverColor, playerColor, queryLines, depth }) {
    const pinsBefore = relativePins(baseFen, moverColor);
    const brokenPin = pinsBefore.find(p => p.pinned === move.from);
    if (!brokenPin) return null;
    const greedyUci = brokenPin.pinner + brokenPin.behind;
    const greedyStep = playUci(afterMoveFen, greedyUci);
    if (!greedyStep) return null;

    const punishLines = await queryLines(greedyStep.fen, { depth: Math.max(8, depth - 1), multipv: 1 });
    const punishTop = punishLines[0] || null;
    if (!punishTop) return null;

    const punishMate = punishTop.score?.mate ?? null;
    const punishCp = scoreToCp(punishTop.score);
    if (!(punishMate !== null && punishMate > 0) && punishCp < 200) return null;

    const punishFrames = replayPv(greedyStep.fen, punishTop.pv || [punishTop.move], 5);
    const punishSeq = plainSanSeq(punishFrames, 5);
    const mateFmt = (punishMate !== null && punishMate > 0)
        ? formatMateContinuationWithOrigin(punishFrames, playerColor, { prefixMoves: [move, greedyStep.move], style: 'for_mate' })
        : { text: punishSeq, hasExplicitKnightOrigin: false };
    const behindOwner = ownerOf(moverColor, playerColor);
    const greedySan = greedyStep.move.san;
    const summary = (punishMate !== null && punishMate > 0)
        ? (mateFmt.hasExplicitKnightOrigin
            ? `if they grab ${behindOwner} ${NAMES[brokenPin.behindType]} with ${greedySan}, ${mateFmt.text}!`
            : `if they grab ${behindOwner} ${NAMES[brokenPin.behindType]} with ${greedySan}, ${punishSeq} is forced checkmate!`)
        : `if they grab ${behindOwner} ${NAMES[brokenPin.behindType]} with ${greedySan}, ${punishSeq} wins decisively.`;

    return {
        greedySan,
        punishSeq,
        mateIn: punishMate > 0 ? punishMate : null,
        summary
    };
}

/**
 * Deterministic 2-ply Recapture-Fork / Center-Fork Tactic Detector:
 * Checks when a temporary material sacrifice (e.g. Nxe4 after Bc4/Nf3, where SEE < 0)
 * is met by an opponent recapture on `move.to` (e.g. Nxe4), allowing an immediate legal fork
 * on the next ply (e.g. d5 forking Bc4 and Ne4!) that wins the sacrificed piece right back.
 */
export function detectRecaptureForkTactic(baseFen, afterMoveFen, move, moverColor, playerColor, preferredReplySan = '') {
    if (!baseFen || !afterMoveFen || !move || !move.from || !move.to) return null;
    const col = moverColor || move.color;
    const oppCol = other(col);
    const capVal = move.captured ? (VALUE[move.captured] || 0) : 0;
    const moverVal = VALUE[move.piece] || 0;
    if (!(moverVal >= 3 && capVal < moverVal)) return null;
    const see = pinAwareSee(baseFen, move.from, move.to);
    if (see >= 0) return null;

    const afterBoard = safeBoard(afterMoveFen);
    if (!afterBoard || afterBoard.turn() !== oppCol) return null;

    const oppRecaps = afterBoard.moves({ verbose: true })
        .filter(m => m.to === move.to && m.captured);
    if (!oppRecaps.length) return null;

    const cleanPref = String(preferredReplySan || '').replace(/^\.+/, '').replace(/[+#!?]+$/g, '');
    oppRecaps.sort((a, b) => {
        const aPref = cleanPref && a.san.replace(/[+#!?]+$/g, '') === cleanPref ? 1 : 0;
        const bPref = cleanPref && b.san.replace(/[+#!?]+$/g, '') === cleanPref ? 1 : 0;
        if (bPref !== aPref) return bPref - aPref;
        return (VALUE[a.piece] || 0) - (VALUE[b.piece] || 0);
    });

    // Helper: simulate `recap` FIRST on chess.js so the recapturing piece is GONE from its original square
    // before scanning what targets the player's follow-up fork reply ACTUALLY attacks!
    const findVerifiedForkAfterRecap = (recapMove) => {
        const afterRecap = playUci(afterMoveFen, recapMove.from + recapMove.to + (recapMove.promotion || ''));
        if (!afterRecap) return null;
        const moverReplies = afterRecap.chess.moves({ verbose: true });
        let bestHit = null;
        for (const reply of moverReplies) {
            const afterReply = playUci(afterRecap.fen, reply.from + reply.to + (reply.promotion || ''));
            if (!afterReply) continue;
            const fork = detectMoveFork(afterReply.chess, reply, col);
            if (!fork) continue;
            // Strict post-capture board verification: every fork target MUST still occupy its square on afterReply.chess
            // and can NEVER be the vacated origin square of `recapMove`!
            const allTargetsVerified = fork.targets.every(t => {
                if (t.square === recapMove.from) return false;
                const occ = afterReply.chess.get(t.square);
                return Boolean(occ && occ.color === oppCol && occ.type === t.type);
            });
            if (!allTargetsVerified) continue;
            const targetsRecapturer = fork.targets.some(t => t.square === move.to);
            const bothValuable = fork.primaryTarget.value >= moverVal && fork.secondaryTarget.value >= moverVal;
            if (!targetsRecapturer && !bothValuable) continue;
            const isCenterPawnFork = reply.piece === 'p' && CENTER_SQS.has(reply.to);
            const score = (isCenterPawnFork ? 100 : 0)
                + (reply.piece === 'p' ? 30 : 0)
                + (targetsRecapturer ? 25 : 0)
                + (fork.isRoyalFork ? 20 : 0)
                + fork.primaryTarget.value + fork.secondaryTarget.value;
            if (!bestHit || score > bestHit.score) {
                bestHit = { reply, fork, isCenterPawnFork, score };
            }
        }
        return bestHit;
    };

    const primaryRecap = oppRecaps[0];
    const bestForkHit = findVerifiedForkAfterRecap(primaryRecap);
    if (!bestForkHit) return null;

    // If the opponent has an alternative equal-or-cheaper recapture onto `move.to` that completely avoids
    // any recapture fork (e.g. Bxd5 vacating e6 so cxd5 only attacks Nc6 instead of forking Be6 & Nc6!),
    // do NOT claim a forced recapture-fork tactic!
    const primaryVal = VALUE[primaryRecap.piece] || 0;
    const oppCanAvoidForkViaOtherRecap = oppRecaps.slice(1).some(altRecap => {
        if ((VALUE[altRecap.piece] || 0) > primaryVal) return false;
        return !findVerifiedForkAfterRecap(altRecap);
    });
    if (oppCanAvoidForkViaOtherRecap) return null;

    const cleanMovedSan = String(move.san || '').replace(/^\.+/, '');
    const recapSan = String(primaryRecap.san || '').replace(/^\.+/, '');
    const forkSan = String(bestForkHit.reply.san || '').replace(/^\.+/, '');
    const victimOwner = ownerOf(oppCol, playerColor);
    const targetsText = formatForkTargetsText(bestForkHit.fork, victimOwner);
    const tacticName = bestForkHit.isCenterPawnFork ? 'center-fork tactic' : 'temporary sacrifice fork tactic';
    const detail = `if they take with ${recapSan}, ${forkSan} forks ${targetsText}, winning the piece back immediately`;
    return {
        recapSan,
        forkSan,
        fork: bestForkHit.fork,
        isCenterPawnFork: bestForkHit.isCenterPawnFork,
        reason: `sets up a ${tacticName} (if ${recapSan}, ${forkSan} forks ${formatForkTargetsText(bestForkHit.fork, 'the')})`,
        summary: detail,
        fullSummary: `${cleanMovedSan} is a classic ${tacticName} — ${detail}.`
    };
}

// Helper: concrete positional mechanism for king-shield weakening or blocking a knight's home development square (e.g., f3/f6)
function describePositionalMechanism(beforeFen, playedMove, moverColor, playerColor) {
    if (!beforeFen || !playedMove || playedMove.piece !== 'p') return '';
    const beforeBoard = safeBoard(beforeFen);
    if (!beforeBoard) return '';
    const owner = ownerOf(moverColor, playerColor);
    const kingSq = allSquares().find(s => beforeBoard.get(s)?.type === 'k' && beforeBoard.get(s).color === moverColor);
    const uncastled = kingSq === (moverColor === 'w' ? 'e1' : 'e8');
    if (uncastled && (playedMove.to === 'f3' || playedMove.to === 'f6')) {
        const knightHome = moverColor === 'w' ? 'g1' : 'g8';
        const hasHomeKnight = beforeBoard.get(knightHome)?.type === 'n' && beforeBoard.get(knightHome)?.color === moverColor;
        const diag = moverColor === 'w' ? 'e1-h4' : 'e8-h5';
        return hasHomeKnight
            ? `${playedMove.san} takes away ${owner} ${knightHome} knight's best square (${playedMove.to}) and weakens the ${diag} diagonal toward ${owner} king.`
            : `${playedMove.san} weakens the ${diag} diagonal toward ${owner} uncastled king.`;
    }
    return '';
}

function buildBestMoveObject(baseFen, line, moverColor, playerColor) {
    if (!baseFen || !line?.move) return null;
    const bestStep = playUci(baseFen, line.move);
    const pv = line.pv?.length ? line.pv : [line.move];
    const mateIn = (line.score?.mate !== null && line.score?.mate !== undefined && line.score.mate > 0)
        ? line.score.mate
        : null;
    const mateInfo = (mateIn !== null && mateIn <= 5) ? formatForcedMateInfo(baseFen, pv, mateIn) : null;
    const maxPlies = mateInfo ? Math.max(4, mateInfo.frames.length) : 4;
    const bestFrames = mateInfo?.frames?.length ? mateInfo.frames : replayPv(baseFen, pv, 4);
    const plainSeq = mateInfo?.plainSeq || plainSanSeq(bestFrames, maxPlies);
    const skewer = bestStep ? detectMoveSkewer(baseFen, bestStep.move, playerColor) : null;
    const overload = bestStep ? detectOverloadedDefender(baseFen, bestStep.move, playerColor) : null;
    const discoveredAttack = bestStep ? detectMoveDiscoveredAttack(baseFen, bestStep.move, playerColor) : null;
    const enPassant = bestStep ? describeEnPassantMove(baseFen, bestStep.move, playerColor) : null;
    const causalSequence = bestFrames.length
        ? explainCausalSequence(baseFen, bestFrames.map(f => f.move.san), playerColor, { maxPlies: 3 })
        : null;

    const beforeMate1ForBest = bestStep && !safeBoard(baseFen)?.in_check()
        ? findMateIn1(baseFen, other(moverColor))
        : null;
    const stopsBeforeMate1 = Boolean(beforeMate1ForBest && bestStep && !allowsOpponentMateIn1(baseFen, bestStep.move));

    let reason = bestStep ? describeVerifiedMoveReason(baseFen, bestStep.move, moverColor) : '';
    if (mateIn !== null && mateIn <= 5 && plainSeq) {
        if (mateIn === 1) {
            reason = mateInfo?.isSmotheredMate
                ? `delivers a classic smothered mate (${plainSeq})`
                : `delivers immediate checkmate (${plainSeq})`;
        } else {
            reason = mateInfo?.isSmotheredMate
                ? `forces a classic smothered mate in ${mateIn}: ${plainSeq}`
                : `forces checkmate in ${mateIn}: ${plainSeq}`;
        }
    } else if (enPassant?.reason) {
        reason = enPassant.reason;
    } else if (skewer?.reason) {
        reason = skewer.reason;
    } else if (discoveredAttack?.reason) {
        reason = discoveredAttack.reason;
    } else if (overload?.reason) {
        reason = overload.reason;
    } else if (causalSequence && (causalSequence.kind === 'zwischenzug' || causalSequence.kind === 'forced_mate' || causalSequence.kind === 'double_attack')) {
        reason = causalSequence.summary;
    }
    const bestRecaptureFork = bestStep
        ? detectRecaptureForkTactic(baseFen, bestStep.fen, bestStep.move, moverColor, playerColor, bestFrames[1]?.move?.san || '')
        : null;
    if (bestRecaptureFork && (!reason || /keeps the pieces active and coordinated|captures the pawn/i.test(reason))) {
        reason = bestRecaptureFork.reason;
    }
    if (stopsBeforeMate1 && beforeMate1ForBest && !/checkmate|mate/i.test(reason)) {
        const bestSanClean = bestStep ? String(bestStep.move.san || '').replace(/^\.+/, '') : '';
        const strippedReason = bestSanClean && reason.startsWith(`${bestSanClean} `)
            ? reason.slice(bestSanClean.length + 1)
            : reason;
        reason = strippedReason
            ? `stops ${beforeMate1ForBest.san} checkmate while ${strippedReason}`
            : `stops the immediate checkmate threat (${beforeMate1ForBest.san})`;
    }

    const pinnedDefenderOnTarget = bestStep
        ? detectPinnedDefenderOnTarget(bestStep.fen, bestStep.move.to, other(moverColor))
        : null;

    return {
        uci: line.move,
        san: bestStep ? bestStep.move.san : line.move,
        reason,
        pv,
        sanLine: formatSanLine(baseFen, bestFrames),
        plainSeq,
        score: line.score,
        mateIn,
        isSmotheredMate: Boolean(mateInfo?.isSmotheredMate),
        pinnedDefenderOnTarget,
        skewer,
        overload,
        discoveredAttack,
        enPassant,
        causalSequence
    };
}

/**
 * Main Live Stockfish Causal "Why?" & Counter-Probe Entry Point.
 */
export async function probeCausalTruth({
    fen,
    beforeFen = '',
    playerColor = 'w',
    question = '',
    playedMove = null,
    askedMove = null,
    topic = null,
    priorCandidateLine = [],
    priorCandidateMove = null,
    previousTurns = [],
    engine = null,
    depth = 11,
    signal = null
} = {}) {
    const board = safeBoard(fen);
    if (!board) {
        return {
            verdict: 'neutral',
            playedBy: null,
            evalBeforeCp: null,
            evalAfterCp: null,
            deltaCp: null,
            bestMove: null,
            refutation: null,
            nullMoveThreat: null,
            counterfactual: null,
            playerMateIn1San: null,
            isPreExistingThreat: false,
            isPlannedTradeOrRecapture: false,
            isRoutineOpeningTension: false,
            enemyRelativePins: [],
            verifiedFacts: [],
            forbiddenClaims: [],
            topicPieceAnalysis: null
        };
    }

    const me = playerColor === 'b' ? 'b' : 'w';
    const turn = board.turn();
    const queryLines = createEngineQuerier(engine, depth, signal);
    const verifiedFacts = [];
    const forbiddenClaims = [];

    // Immediate deterministic Mate-in-1 check for the player on their turn
    const playerMate1Move = turn === me ? findMateIn1(fen, me) : null;
    const playerMateIn1San = playerMate1Move ? playerMate1Move.san : null;

    // 1. Detect if a move was just played (beforeFen -> fen) — strictly board-verified!
    let resolvedPlayed = null;
    const beforeBoardObj = beforeFen ? safeBoard(beforeFen) : null;
    const boardActuallyChanged = Boolean(
        beforeBoardObj
        && beforeFen.trim().split(/\s+/)[0] !== fen.trim().split(/\s+/)[0]
    );
    if (beforeBoardObj && boardActuallyChanged) {
        if (playedMove && typeof playedMove === 'object' && playedMove.from && playedMove.to) {
            const verifyClone = safeBoard(beforeFen);
            let verified = null;
            try {
                verified = verifyClone ? verifyClone.move({
                    from: playedMove.from,
                    to: playedMove.to,
                    promotion: playedMove.promotion
                }) : null;
            } catch {
                verified = null;
            }
            if (verified && verifyClone.fen().split(/\s+/)[0] === fen.trim().split(/\s+/)[0] && verifyClone.turn() === board.turn()) {
                resolvedPlayed = verified;
            }
        }
        if (!resolvedPlayed) {
            try {
                resolvedPlayed = findPlayedMove(beforeFen, fen);
            } catch {
                resolvedPlayed = null;
            }
        }
    }

    // 1a. Terminal Checkmate Guard: immediately report checkmate without running search or post-game warnings!
    if (board.in_checkmate()) {
        const winnerColor = other(turn);
        const matePlayedBy = resolvedPlayed
            ? (resolvedPlayed.color === me ? 'player' : 'opponent')
            : (winnerColor === me ? 'player' : 'opponent');
        const cleanMateSan = resolvedPlayed?.san ? String(resolvedPlayed.san).replace(/^\.+/, '') : '';
        const mateVerdict = matePlayedBy === 'player' ? 'checkmate_win' : 'checkmate_loss';
        const mateFact = cleanMateSan
            ? `Checkmate! ${cleanMateSan} ends the game!`
            : 'Checkmate! The game is over.';
        return {
            verdict: mateVerdict,
            isCheckmate: true,
            playedBy: matePlayedBy,
            isTacticalSacrifice: false,
            playedFork: null,
            stoppedMateThreat: null,
            wasForcedMove: false,
            playerImmediateThreat: null,
            materialLead: null,
            practicalResource: null,
            enemyRelativePins: [],
            evalBeforeCp: null,
            evalAfterCp: matePlayedBy === 'player' ? 10000 : -10000,
            deltaCp: null,
            bestMove: null,
            refutation: null,
            nullMoveThreat: null,
            counterfactual: null,
            playerMateIn1San: null,
            isPreExistingThreat: false,
            isPlannedTradeOrRecapture: false,
            isRoutineOpeningTension: false,
            verifiedFacts: [mateFact],
            forbiddenClaims: [],
            topicPieceAnalysis: null,
            rayChecks: []
        };
    }

    // Material balance & lead descriptor (for crisp practical advice in winning/time-trouble spots)
    const matDiff = materialBalance(board, me);
    const materialLead = matDiff >= 8 ? { points: matDiff, label: 'up a queen' }
        : matDiff >= 5 ? { points: matDiff, label: 'up a rook' }
        : matDiff >= 3 ? { points: matDiff, label: 'up a full piece' }
        : matDiff >= 2 ? { points: matDiff, label: 'up the exchange' }
        : matDiff >= 1 ? { points: matDiff, label: 'up a pawn' }
        : null;

    // Opponent pieces pinned by the player's pieces (absolute king pins & relative pins to queen/rook).
    // Filter out mate-battery targets (e.g. Qh5 -> Qxh7# is a mate battery, NOT a "pin on h7"!).
    const mateTargetSqForPins = playerMate1Move?.to || null;
    const oppPins = relativePins(fen, other(me))
        .filter(p => !(mateTargetSqForPins && p.pinned === mateTargetSqForPins && p.pinnedType === 'p'))
        .sort((a, b) =>
            (Number(b.isAbsolute) - Number(a.isAbsolute))
            || ((VALUE[b.behindType] || 0) - (VALUE[a.behindType] || 0))
        );
    const primaryOppPinFact = oppPins.length ? formatEnemyRelativePinFact(oppPins[0]) : '';

    let verdict = 'neutral';
    let playedBy = null;
    let evalBeforeCp = null;
    let evalAfterCp = null;
    let deltaCp = null;
    let bestMove = null;
    let refutation = null;
    let playedFork = null;
    let isTacticalSacrifice = false;
    let stoppedMateThreat = null;
    let wasForcedMove = Boolean(resolvedPlayed && resolvedPlayed.color === me && beforeBoardObj && beforeBoardObj.moves().length === 1);
    let playerImmediateThreat = null;
    let practicalResource = null;
    let isPreExistingThreat = false;
    let isPlannedTradeOrRecapture = false;
    let isRoutineOpeningTension = false;
    let beforeTopForDiff = null;

    if (resolvedPlayed && beforeFen) {
        const moverColor = resolvedPlayed.color;
        const isPlayerMove = moverColor === me;
        playedBy = isPlayerMove ? 'player' : 'opponent';
        const playedUci = resolvedPlayed.from + resolvedPlayed.to + (resolvedPlayed.promotion || '');
        const cleanPlayedSan = String(resolvedPlayed.san || '').replace(/^\.+/, '');
        const seePlayed = pinAwareSee(beforeFen, resolvedPlayed.from, resolvedPlayed.to);

        const [beforeLines, afterLines] = await Promise.all([
            queryLines(beforeFen, { depth, multipv: 2 }),
            queryLines(fen, { depth, multipv: 2 })
        ]);

        const beforeBest = beforeLines[0] || null;
        beforeTopForDiff = beforeBest;
        const beforeSecond = beforeLines[1] || null;
        const afterBest = afterLines[0] || null;

        let evalBeforeMoverCp = null;
        if (beforeBest) {
            evalBeforeMoverCp = scoreToCp(beforeBest.score);
        }

        if (isPlayerMove) {
            if (beforeBest) {
                bestMove = buildBestMoveObject(beforeFen, beforeBest, moverColor, me);
            }
        } else if (afterBest) {
            // Opponent just moved: `bestMove` is the PLAYER's best reply right now on `fen`!
            bestMove = buildBestMoveObject(fen, afterBest, me, me);
        }

        const beforeMate = beforeBest?.score?.mate ?? null;
        let evalAfterMoverCp = null;
        let afterMateFromMover = null;

        if (board.in_checkmate()) {
            evalAfterMoverCp = 10000;
            afterMateFromMover = 0;
        } else if (board.in_stalemate() || board.in_draw()) {
            evalAfterMoverCp = 0;
        } else if (afterBest) {
            evalAfterMoverCp = -scoreToCp(afterBest.score);
            if (afterBest.score?.mate !== null && afterBest.score?.mate !== undefined) {
                afterMateFromMover = -afterBest.score.mate;
            }
        }

        const moverDeltaCp = (evalBeforeMoverCp !== null && evalAfterMoverCp !== null)
            ? (evalAfterMoverCp - evalBeforeMoverCp)
            : null;

        // Always expose evalBeforeCp / evalAfterCp / deltaCp from PLAYER (`me`) perspective!
        if (isPlayerMove) {
            evalBeforeCp = evalBeforeMoverCp;
            evalAfterCp = evalAfterMoverCp;
            deltaCp = moverDeltaCp;
        } else {
            evalBeforeCp = evalBeforeMoverCp !== null ? -evalBeforeMoverCp : null;
            evalAfterCp = evalAfterMoverCp !== null ? -evalAfterMoverCp : null;
            deltaCp = (evalBeforeCp !== null && evalAfterCp !== null) ? (evalAfterCp - evalBeforeCp) : null;
        }

        // Extract exact refutation / best reply on `fen`
        if (afterBest) {
            refutation = analyzeRefutation(fen, afterBest, moverColor, me, { baseFen: beforeFen, movedSan: cleanPlayedSan, movedObj: resolvedPlayed });
        }

        const isMoverBest = Boolean(beforeBest && beforeBest.move === playedUci);
        const gapToSecondCp = beforeBest && beforeSecond
            ? scoreToCp(beforeBest.score) - scoreToCp(beforeSecond.score)
            : 0;

        const moverVerdict = classifyMoveVerdict({
            deltaCp: moverDeltaCp ?? 0,
            evalBeforeCp: evalBeforeMoverCp ?? 0,
            evalAfterCp: evalAfterMoverCp ?? 0,
            beforeMate,
            afterMate: afterMateFromMover,
            see: seePlayed,
            losesPiece: refutation?.losesPiece || null,
            isBestMove: isMoverBest,
            gapToSecondCp
        });

        if (!isPlayerMove) {
            // STRICT OPPONENT-MOVE POV GUARD:
            // Never praise opponent moves as "Your <san> move" or "Clutch defensive find!",
            // and never set stoppedMateThreat/isTacticalSacrifice/playedFork for opponent moves.
            stoppedMateThreat = null;
            isTacticalSacrifice = false;
            playedFork = null;
            wasForcedMove = false;

            const oppAlreadyMated = beforeMate !== null && beforeMate < 0 && Math.abs(beforeMate) <= Math.abs(refutation?.mateIn || 99);
            const isOpponentBlunder = !isMoverBest && Boolean(
                (deltaCp !== null && deltaCp >= 200)
                || moverVerdict === 'blunder'
                || (refutation?.mateIn !== null && refutation?.mateIn > 0 && !oppAlreadyMated)
                || (
                    ['blunder', 'mistake'].includes(moverVerdict)
                    && (Boolean(refutation?.losesPiece && refutation.losesPiece.type !== 'p') || Boolean(refutation?.fork))
                )
            );

            if (isOpponentBlunder) {
                verdict = 'opponent_blunder';
                if (refutation?.mateIn === 1) {
                    verifiedFacts.push(`Their ${cleanPlayedSan} slipped — you now have immediate checkmate (${bestMove?.san || refutation.firstMove})!`);
                } else if (refutation?.mateIn && refutation.mateIn >= 2) {
                    const smTag = bestMove?.isSmotheredMate ? ' (a classic smothered mate)' : '';
                    verifiedFacts.push(`Their ${cleanPlayedSan} slipped — you now have forced checkmate in ${refutation.mateIn}${smTag}: ${bestMove?.plainSeq || bestMove?.san || refutation.plainSeq}!`);
                } else {
                    verifiedFacts.push(`Their ${cleanPlayedSan} slipped — you now have a strong chance (${bestMove?.reason || 'punish the blunder'})!`);
                }
                if (bestMove?.enPassant) {
                    verifiedFacts.push(bestMove.enPassant.summary);
                }
                if (bestMove?.skewer) {
                    verifiedFacts.push(bestMove.skewer.summary);
                    verifiedFacts.push(bestMove.skewer.hintSummary);
                }
                if (bestMove?.discoveredAttack) {
                    verifiedFacts.push(bestMove.discoveredAttack.summary);
                    verifiedFacts.push(bestMove.discoveredAttack.hintSummary);
                }
                if (bestMove?.overload) {
                    verifiedFacts.push(bestMove.overload.summary);
                    verifiedFacts.push(bestMove.overload.hintSummary);
                }
                if (refutation?.summary && !refutation?.mateIn) {
                    verifiedFacts.push(`Opportunity: ${refutation.summary}`);
                }
                forbiddenClaims.push(`Do NOT praise ${resolvedPlayed.san} or attribute it to the player — it was an opponent blunder.`);
            } else {
                verdict = moverVerdict === 'mistake' ? 'mistake' : (moverVerdict === 'strong' ? 'strong' : 'solid');
                const oppFork = detectMoveFork(board, resolvedPlayed, moverColor);
                const cleanPlayedNorm = cleanPlayedSan.replace(/[+#!?]+$/g, '');
                const userAskedAboutOppMove = Boolean(
                    question && (
                        (cleanPlayedNorm && new RegExp(`(?<![A-Za-z0-9])${cleanPlayedNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`).test(question))
                        || /\b(?:their\s+(?:last\s+)?move|what\s+did\s+(?:they|he|she|white|black)\s+(?:just\s+)?play|was\s+their\s+(?:last\s+)?move)\b/i.test(question)
                    )
                );
                const isFollowUpTurn = Array.isArray(previousTurns) && previousTurns.length > 0;
                const shouldCommentOnRoutineOppMove = !isFollowUpTurn && (!question || userAskedAboutOppMove);
                if (afterMateFromMover === 0) {
                    verifiedFacts.push(`Their ${cleanPlayedSan} move delivers checkmate.`);
                } else if (oppFork) {
                    verifiedFacts.push(`Their ${formatForkSummary(oppFork, me, { asRefutation: false })}`);
                } else if (verdict === 'mistake' && shouldCommentOnRoutineOppMove) {
                    verifiedFacts.push(`Their ${cleanPlayedSan} move is a mistake.`);
                } else if (shouldCommentOnRoutineOppMove) {
                    verifiedFacts.push(`Their ${cleanPlayedSan} move is ${verdict}.`);
                }
                // Opponent played a solid/strong move (NOT a blunder): do not leak a phantom fork secondTurnDepth
                // from the player's quiet reply when there is no verified double-attack refutation.
                if (refutation && (verdict === 'solid' || verdict === 'strong') && refutation.secondTurnDepth) {
                    refutation = { ...refutation, secondTurnDepth: '' };
                }
                if (bestMove?.enPassant) {
                    verifiedFacts.push(bestMove.enPassant.summary);
                }
                if (bestMove?.skewer) {
                    verifiedFacts.push(bestMove.skewer.summary);
                    verifiedFacts.push(bestMove.skewer.hintSummary);
                }
                if (bestMove?.discoveredAttack) {
                    verifiedFacts.push(bestMove.discoveredAttack.summary);
                    verifiedFacts.push(bestMove.discoveredAttack.hintSummary);
                }
                if (bestMove?.overload) {
                    verifiedFacts.push(bestMove.overload.summary);
                    verifiedFacts.push(bestMove.overload.hintSummary);
                }
                if (bestMove && !board.in_checkmate() && !board.in_stalemate()) {
                    const bestReasonClause = bestMove.reason ? ` — ${bestMove.reason}` : '';
                    verifiedFacts.push(
                        `Best continuation for ${SIDE[me]} is ${bestMove.san}${bestReasonClause}.`
                    );
                }
            }

            // Detect planned equal trades / clean recaptures by the opponent so live pacing
            // never screams "That slip!" on an equal bishop trade (e.g. ...Bxh6 before Qxh6) or routine recapture.
            const oppCapVal = resolvedPlayed.captured ? (VALUE[resolvedPlayed.captured] || 0) : 0;
            const oppMoverVal = VALUE[resolvedPlayed.piece] || 0;
            const playerRecapturesSameSq = Boolean(
                bestMove?.uci && resolvedPlayed.to && bestMove.uci.slice(2, 4) === resolvedPlayed.to
            );
            const isEqualSwap = Boolean(
                resolvedPlayed.captured
                && oppMoverVal === oppCapVal
                && (playerRecapturesSameSq || Math.abs(deltaCp ?? 0) < 120)
            );
            const isCleanRecapture = Boolean(
                resolvedPlayed.captured
                && Math.abs(deltaCp ?? 0) < 100
                && !refutation?.mateIn
                && (playerRecapturesSameSq || (seePlayed >= 0 && (evalAfterCp === null || evalAfterCp > -150)))
            );
            isPlannedTradeOrRecapture = Boolean(
                verdict !== 'opponent_blunder'
                && (isEqualSwap || isCleanRecapture)
            );
        } else {
            // Player's own move (`playedBy === 'player'`)
            verdict = moverVerdict;

            // Deterministic clutch mate-saver check (ONLY when mover === playerColor and not escaping check with a forced move!):
            if (!wasForcedMove && beforeBoardObj && !beforeBoardObj.in_check() && !(refutation?.mateIn > 0)) {
                const oppOfMover = other(moverColor);
                const beforeMate1 = findMateIn1(beforeFen, oppOfMover);
                const afterMate1 = findMateIn1(fen, oppOfMover);
                if (beforeMate1 && !afterMate1) {
                    stoppedMateThreat = {
                        san: beforeMate1.san,
                        blockedMateSan: beforeMate1.san,
                        playedSan: cleanPlayedSan,
                        mateIn: 1,
                        summary: `Clutch defensive find! Your ${cleanPlayedSan} move cut off their ${beforeMate1.san} checkmate threat and keeps you in the game.`
                    };
                }
            }

            // Check if forced 1-legal-move recapture creates an immediate mate-in-1 threat for the player (e.g. Rxd1 threatening Rd8#!)
            if (wasForcedMove) {
                const myMate1 = findMateIn1(fen, me);
                if (myMate1) {
                    playerImmediateThreat = myMate1.san;
                }
            }

            const playedMovedOntoLoss = Boolean(refutation?.losesPiece && refutation.losesPiece.square === resolvedPlayed.to);
            const playedBrokePin = relativePins(beforeFen, moverColor).some(p => p.pinned === resolvedPlayed.from && !p.raySquares.includes(resolvedPlayed.to));
            const playedCapVal = resolvedPlayed.captured ? (VALUE[resolvedPlayed.captured] || 0) : 0;
            const playedMoverVal = VALUE[resolvedPlayed.piece] || 0;
            const playedGivesUpMaterial = playedCapVal < playedMoverVal;
            // HARD INVARIANT: A move is ONLY a tactical sacrifice when it captures strictly less than its own value
            // (NEVER an equal trade like QxQ or BxN/BxB!), has negative SEE (or breaks a pin), AND is within 30 cp of Stockfish #1!
            isTacticalSacrifice = Boolean(
                ['winning_tactic', 'strong'].includes(verdict)
                && !stoppedMateThreat
                && playedGivesUpMaterial
                && (moverDeltaCp === null || moverDeltaCp > -30)
                && (seePlayed < 0 || playedBrokePin)
                && ((moverDeltaCp ?? 0) > -30 || (evalAfterCp ?? 0) >= 150 || (afterMateFromMover !== null && afterMateFromMover >= 0))
            );

            // Detect fork created by the played move itself (e.g. Nxc7+ forking Ke8 and Ra8!)
            if (['winning_tactic', 'strong', 'solid'].includes(verdict)) {
                playedFork = detectMoveFork(board, resolvedPlayed, moverColor);
            }

            // Engine fallback for mate-in-2 clutch mate-saver (STRICTLY player move only!)
            if (!stoppedMateThreat && ['winning_tactic', 'strong', 'solid'].includes(verdict) && !(refutation?.mateIn > 0)) {
                if (beforeBoardObj && !beforeBoardObj.in_check()) {
                    const oppOfMover = other(moverColor);
                    const beforeNullFen = withTurn(beforeFen, oppOfMover);
                    const beforeNullBoard = safeBoard(beforeNullFen);
                    if (beforeNullBoard && !beforeNullBoard.in_check()) {
                        const beforeNullLines = await queryLines(beforeNullFen, { depth: Math.max(8, depth - 2), multipv: 1 });
                        const beforeNullTop = beforeNullLines[0] || null;
                        if (beforeNullTop?.score?.mate !== null && beforeNullTop?.score?.mate > 0 && beforeNullTop.score.mate <= 2) {
                            const threatStep = playUci(beforeNullFen, beforeNullTop.move);
                            const threatSan = threatStep ? threatStep.move.san : beforeNullTop.move;
                            stoppedMateThreat = {
                                san: threatSan,
                                blockedMateSan: threatSan,
                                playedSan: cleanPlayedSan,
                                mateIn: beforeNullTop.score.mate,
                                summary: `Clutch defensive find! Your ${cleanPlayedSan} move cut off their ${threatSan} checkmate threat and keeps you in the game.`
                            };
                        }
                    }
                }
            }

            // Check if a played blunder walked off a relative pin line exposing a higher-value shielded piece (e.g. ct_10 Nxd5?? -> Bxd8!)
            const playedPinBlunder = ['blunder', 'mistake'].includes(verdict)
                ? verifyRelativePinRefutation(beforeFen, resolvedPlayed, moverColor, me)
                : null;
            if (playedPinBlunder && refutation && refutation.losesPiece?.square === playedPinBlunder.pin.behind) {
                const p = playedPinBlunder.pin;
                refutation = {
                    ...refutation,
                    summary: `${refutation.summary.replace(/\.$/, '')} — ${ownerOf(moverColor, me)} ${NAMES[p.pinnedType]} on ${p.pinned} was pinned by ${ownerOf(other(moverColor), me)} ${NAMES[p.pinnerType]} on ${p.pinner}, so moving it off the pin line exposed ${ownerOf(moverColor, me)} ${NAMES[p.behindType]} on ${p.behind}.`
                };
            }

            // Build verified causal facts & forbidden claims (HARD INVARIANT + ZERO RAW CP LEAKS!)
            if (['blunder', 'mistake', 'inaccuracy'].includes(verdict)) {
                const articleVerdict = verdict === 'inaccuracy' ? 'an inaccuracy' : `a ${verdict}`;
                const posMech = describePositionalMechanism(beforeFen, resolvedPlayed, moverColor, me);
                if (posMech && refutation && !refutation.mateIn && (!refutation.losesPiece || refutation.losesPiece.type === 'p')) {
                    refutation = {
                        ...refutation,
                        summary: posMech,
                        secondTurnDepth: refutation.secondTurnDepth || (bestMove?.san ? `${bestMove.san} was much stronger${bestMove.reason ? ` (${bestMove.reason})` : ''}.` : '')
                    };
                }
                // Concrete 2-ply tactical refutation guarantee for large blunders (deltaCp <= -200)
                // so a big blunder like 13.Qh6?? (missing gxf8=Q+ and letting Re8 -> Bc3 -> Be7 escape) NEVER gets an empty or vague 1-ply summary!
                if (!posMech && moverDeltaCp !== null && moverDeltaCp <= -200 && refutation && !refutation.mateIn) {
                    const needsConcreteTwoPly = !refutation.summary
                        || (refutation.motif === 'POSITIONAL_DAMAGE' && !refutation.losesPiece)
                        || /seizing the initiative|moves the \w+ to safety/i.test(refutation.summary);
                    if (needsConcreteTwoPly && Array.isArray(refutation.pv) && refutation.pv.length >= 2) {
                        const refFrames = replayPv(fen, refutation.pv, 4);
                        if (refFrames.length >= 2) {
                            const f0 = refFrames[0];
                            const f1 = refFrames[1];
                            const f2 = refFrames[2] || null;
                            const oppCol = other(moverColor);
                            const beforeBestStep = bestMove?.uci ? playUci(beforeFen, bestMove.uci) : null;
                            const missedCapSq = beforeBestStep?.move?.captured ? beforeBestStep.move.to : null;
                            const savedMissedPiece = Boolean(missedCapSq && f0.move.from === missedCapSq);
                            const r0 = describeVerifiedMoveReason(f0.beforeFen, f0.move, oppCol);
                            const f0Clause = savedMissedPiece
                                ? `saving their ${NAMES[f0.move.piece]} on ${f0.move.from} and denying ${bestMove.san}`
                                : (r0 && !/keeps the pieces active and coordinated/i.test(r0) ? r0 : '');
                            let twoPlySummary = '';
                            if (f2) {
                                const r2 = describeVerifiedMoveReason(f2.beforeFen, f2.move, oppCol);
                                const f2Clause = r2 && !/keeps the pieces active and coordinated/i.test(r2)
                                    ? ` ${r2}`
                                    : ' consolidates their advantage';
                                twoPlySummary = `${SIDE[oppCol]} replies ${f0.move.san}${f0Clause ? ` (${f0Clause})` : ''}, and after ${f1.move.san}, ${f2.move.san}${f2Clause}.`;
                            } else {
                                const r1 = describeVerifiedMoveReason(f1.beforeFen, f1.move, moverColor);
                                const f1Clause = r1 && !/keeps the pieces active and coordinated/i.test(r1) ? ` (${r1})` : '';
                                twoPlySummary = `${SIDE[oppCol]} replies ${f0.move.san}${f0Clause ? ` (${f0Clause})` : ''}, forcing ${f1.move.san}${f1Clause}.`;
                            }
                            refutation = {
                                ...refutation,
                                summary: twoPlySummary,
                                secondTurnDepth: twoPlySummary,
                                twoPlyRefutation: twoPlySummary
                            };
                        }
                    }
                }
                if (refutation?.mateIn === 1) {
                    const mateDesc = refutation.motif === 'BACK_RANK_MATE'
                        ? `allows immediate back-rank checkmate (${refutation.plainSeq || refutation.firstMoveSan.replace(/^\.+/, '')}) — create luft (an escape square for your king)`
                        : `walks into immediate checkmate (${refutation.plainSeq || refutation.firstMoveSan.replace(/^\.+/, '')})`;
                    verifiedFacts.push(`${cleanPlayedSan} is ${articleVerdict} — it ${mateDesc}.`);
                } else if (refutation?.mateIn && refutation.mateIn >= 2) {
                    const luftCue = refutation.motif === 'BACK_RANK_MATE'
                        ? ' — create luft (an escape square for your king)'
                        : '';
                    const refSeqComplete = Boolean(refutation.plainSeq && /#\s*$/.test(refutation.plainSeq));
                    if (refutation.mateIn > 2 && !refSeqComplete) {
                        const firstRef = String(refutation.firstMove || refutation.firstMoveSan || '').replace(/^\.+/, '');
                        verifiedFacts.push(`${cleanPlayedSan} is ${articleVerdict} — it allows ${firstRef || 'a forcing sequence'}, leading to a forced mate${luftCue}.`);
                    } else {
                        verifiedFacts.push(`${cleanPlayedSan} is ${articleVerdict} — it allows forced checkmate in ${refutation.mateIn}: ${refutation.plainSeq}${luftCue}.`);
                    }
                } else {
                    const bestReasonSuffix = bestMove?.reason ? ` (${bestMove.reason})` : '';
                    const betterAlt = bestMove && bestMove.uci !== playedUci
                        ? `; ${bestMove.san} was much stronger${bestReasonSuffix}`
                        : '';
                    if (verdict === 'inaccuracy' && !refutation?.losesPiece) {
                        verifiedFacts.push(`${cleanPlayedSan} is ${articleVerdict}${betterAlt}.`);
                    } else {
                        const severityDesc = refutation?.losesPiece
                            ? `loses ${refutation.losesPiece.label}`
                            : (verdict === 'blunder' ? 'drops a decisive advantage' : 'gives away significant control');
                        verifiedFacts.push(`${cleanPlayedSan} is ${articleVerdict} that ${severityDesc}${betterAlt}.`);
                    }
                }
                if (posMech) {
                    // Concrete positional root cause (e.g. f3 blocking g1 knight's f3 square & weakening e1-h4 diagonal) leads #1!
                    verifiedFacts.unshift(posMech);
                }
                if (refutation?.summary && !refutation?.mateIn && refutation.summary !== posMech) {
                    verifiedFacts.push(`Refutation: ${refutation.summary}`);
                }
                if (playedPinBlunder) {
                    verifiedFacts.push(playedPinBlunder.summary);
                }
                // Practical fighting resource on heavy-piece drop (e.g. ec_01 Qd4?? Nxd4 -> Rxd4/Nxd4 keeps fighting pieces!)
                if (refutation?.recaptureResource) {
                    const oppCapSan = refutation.firstMoveSan.replace(/^\.+/, '');
                    practicalResource = `After ${oppCapSan}, you can still recapture with ${refutation.recaptureResource.san} and keep fighting with your remaining active pieces.`;
                    verifiedFacts.push(practicalResource);
                }

                forbiddenClaims.push(`Do NOT call ${resolvedPlayed.san} good, solid, strong, or a good move (verified verdict: ${verdict}).`);
                if (verdict === 'blunder' && refutation?.motif === 'FORK' && refutation.firstMove) {
                    forbiddenClaims.push(`NEVER praise ${cleanPlayedSan} — it is a blunder allowing ${refutation.firstMove} fork!`);
                }
                if (refutation?.losesPiece) {
                    forbiddenClaims.push(`Do NOT claim ${refutation.losesPiece.label} is safe after ${resolvedPlayed.san}.`);
                }
            } else {
                // Forced mate / clutch mate-saver / fork / forced move / tactical sacrifice take #1 slot!
                if (stoppedMateThreat) {
                    verifiedFacts.push(stoppedMateThreat.summary);
                }
                if (afterMateFromMover === 0) {
                    verifiedFacts.push(`${cleanPlayedSan} delivers checkmate!`);
                } else if (afterMateFromMover !== null && afterMateFromMover > 0) {
                    const showShortMateSeq = afterMateFromMover <= 2 && refutation?.plainSeq && /#\s*$/.test(refutation.plainSeq);
                    verifiedFacts.push(`${cleanPlayedSan} forces checkmate in ${afterMateFromMover}${showShortMateSeq ? ` (${refutation.plainSeq})` : ''}.`);
                }
                if (playedFork) {
                    verifiedFacts.push(formatForkSummary(playedFork, me, { asRefutation: false }));
                }
                if (resolvedPlayed.flags && resolvedPlayed.flags.includes('e')) {
                    const playedEp = describeEnPassantMove(beforeFen, resolvedPlayed, me);
                    if (playedEp) verifiedFacts.push(playedEp.summary);
                }
                const playedSkewer = detectMoveSkewer(beforeFen, resolvedPlayed, me);
                if (playedSkewer) {
                    verifiedFacts.push(playedSkewer.summary);
                }
                const playedDiscovered = detectMoveDiscoveredAttack(beforeFen, resolvedPlayed, me);
                if (playedDiscovered) {
                    verifiedFacts.push(playedDiscovered.summary);
                }
                const playedOverload = detectOverloadedDefender(beforeFen, resolvedPlayed, me);
                if (playedOverload) {
                    verifiedFacts.push(playedOverload.summary);
                }
                if (wasForcedMove) {
                    const threatClause = playerImmediateThreat
                        ? `, and your ${NAMES[resolvedPlayed.piece]} now threatens ${playerImmediateThreat} on their back rank`
                        : '';
                    verifiedFacts.push(`${cleanPlayedSan} was your only legal move (forced recapture)${threatClause}.`);
                }
                const playedRecaptureFork = ['winning_tactic', 'strong', 'solid'].includes(verdict)
                    ? detectRecaptureForkTactic(beforeFen, fen, resolvedPlayed, moverColor, me, refutation?.firstMove || '')
                    : null;
                if (isTacticalSacrifice) {
                    const pseudoPin = await probePseudoPinTrap({
                        baseFen: beforeFen,
                        afterMoveFen: fen,
                        move: resolvedPlayed,
                        moverColor,
                        playerColor: me,
                        queryLines,
                        depth
                    });
                    if (pseudoPin) {
                        verifiedFacts.push(`${cleanPlayedSan} is a strong tactical sacrifice — ${pseudoPin.summary}`);
                    } else if (playedRecaptureFork) {
                        verifiedFacts.push(playedRecaptureFork.fullSummary);
                    } else {
                        const contText = refutation?.firstMove
                            ? `even after ${refutation.firstMove}, the follow-up attack crashes through.`
                            : 'the follow-up attack justifies the sacrifice.';
                        verifiedFacts.push(`${cleanPlayedSan} is a strong tactical sacrifice — ${contText}`);
                    }
                } else if (playedRecaptureFork) {
                    verifiedFacts.push(playedRecaptureFork.fullSummary);
                }
                if (!verifiedFacts.length) {
                    const desc = verdict === 'winning_tactic'
                        ? 'a winning tactical move'
                        : verdict === 'slower_mate'
                            ? 'a winning forcing move (though a faster mate was available)'
                            : verdict === 'strong'
                                ? 'a strong move'
                                : 'a solid move';
                    verifiedFacts.push(`${cleanPlayedSan} is ${desc}.`);
                }
                if (refutation?.summary && evalAfterCp !== null && evalAfterCp < -150) {
                    verifiedFacts.push(`Watch out for opponent's reply: ${refutation.summary}`);
                }
            }
        }
    } else {
        // Static/live position without a just-played transition: evaluate current FEN directly
        const curLines = await queryLines(fen, { depth, multipv: 2 });
        const top = curLines[0] || null;
        if (top) {
            const bestStep = playUci(fen, top.move);
            bestMove = buildBestMoveObject(fen, top, turn, me);
            const bestPlainSeq = bestMove?.plainSeq || '';
            const cpTurn = scoreToCp(top.score);
            evalBeforeCp = turn === me ? cpTurn : -cpTurn;
            evalAfterCp = evalBeforeCp;
            deltaCp = 0;

            // Detect fork, skewer, en passant, or forced mate in bestMove!
            const bestMate = top.score?.mate ?? null;
            const bestFork = bestStep ? detectMoveFork(bestStep.chess, bestStep.move, turn) : null;
            if (bestMate !== null && bestMate > 0) {
                const sideOwner = turn === me ? 'You have' : `${SIDE[turn]} has`;
                const smTag = bestMove?.isSmotheredMate ? ' (a classic smothered mate)' : '';
                verifiedFacts.push(`${sideOwner} forced checkmate in ${bestMate}${smTag}: ${bestPlainSeq || bestMove.san}.`);
            }
            if (bestMove?.pinnedDefenderOnTarget && ((bestMate !== null && bestMate > 0) || bestMove.san?.includes('+'))) {
                verifiedFacts.push(bestMove.pinnedDefenderOnTarget.summary);
            }
            if (bestMove?.enPassant) {
                verifiedFacts.push(bestMove.enPassant.summary);
            }
            if (bestMove?.skewer) {
                verifiedFacts.push(bestMove.skewer.summary);
                if (turn === me) {
                    verifiedFacts.push(bestMove.skewer.hintSummary);
                }
            }
            if (bestMove?.discoveredAttack) {
                verifiedFacts.push(bestMove.discoveredAttack.summary);
                if (turn === me) {
                    verifiedFacts.push(bestMove.discoveredAttack.hintSummary);
                }
            }
            if (bestMove?.overload) {
                verifiedFacts.push(bestMove.overload.summary);
                if (turn === me) {
                    verifiedFacts.push(bestMove.overload.hintSummary);
                }
            }
            if (bestFork) {
                verifiedFacts.push(formatForkSummary(bestFork, me, { asRefutation: turn !== me }));
                if (turn === me && cpTurn >= 150) {
                    verifiedFacts.push(`Tactical motif: a ${NAMES[bestFork.moverPiece]} fork on ${bestFork.moverSquare} targets ${formatForkTargetsText(bestFork, 'their')}.`);
                }
            }
            // Material-lead practical move anchor (hint-safe so it survives hideMoves/hint mode cleanly!)
            if (turn === me && materialLead && materialLead.points >= 3 && bestStep?.move) {
                const movedFromFile = bestStep.move.from[0];
                const movedToFile = bestStep.move.to[0];
                let unmaskedRookSq = movedFromFile !== movedToFile
                    ? allSquares().find(s =>
                        s[0] === movedFromFile && s !== bestStep.move.from
                        && board.get(s)?.type === 'r' && board.get(s).color === me
                    )
                    : null;
                let unmaskPieceType = bestStep.move.piece;
                let unmaskFromSq = bestStep.move.from;
                let unmaskFile = movedFromFile;
                // General fallback: if winning by a full piece+ and a friendly minor sits directly in front of a friendly rook
                // on a pawn-free file (e.g. Nc3 blocking Rc1 on the c-file), surface that practical unmasking plan even if SF8 prefers Kf1 by 3 cp!
                if (!unmaskedRookSq) {
                    const blockedRook = allSquares().find(rs => {
                        const rp = board.get(rs);
                        if (!rp || rp.color !== me || rp.type !== 'r') return false;
                        const fileCh = rs[0];
                        if (allSquares().some(ps => ps[0] === fileCh && board.get(ps)?.type === 'p' && board.get(ps).color === me)) return false;
                        return allSquares().some(ms => {
                            const mp = board.get(ms);
                            return ms !== rs && ms[0] === fileCh && mp && mp.color === me && (mp.type === 'n' || mp.type === 'b');
                        });
                    });
                    if (blockedRook) {
                        const blockerSq = allSquares().find(ms => {
                            const mp = board.get(ms);
                            return ms !== blockedRook && ms[0] === blockedRook[0] && mp && mp.color === me && (mp.type === 'n' || mp.type === 'b');
                        });
                        if (blockerSq) {
                            unmaskedRookSq = blockedRook;
                            unmaskPieceType = board.get(blockerSq).type;
                            unmaskFromSq = blockerSq;
                            unmaskFile = blockedRook[0];
                        }
                    }
                }
                const leadFact = unmaskedRookSq
                    ? `You're ${materialLead.label} — move your ${NAMES[unmaskPieceType]} off ${unmaskFromSq} to open the ${unmaskFile}-file for your rook on ${unmaskedRookSq} and simplify cleanly.`
                    : `You're ${materialLead.label} — keep your pieces safe and simplify cleanly.`;
                verifiedFacts.push(leadFact);
            }
            if (primaryOppPinFact) {
                verifiedFacts.push(primaryOppPinFact);
            }
            const bestReasonClause = bestMove.reason ? ` — ${bestMove.reason}` : '';
            verifiedFacts.push(
                `Best continuation for ${SIDE[turn]} is ${bestMove.san}${bestReasonClause}.`
            );
        }
    }

    // Defensive Mate-in-1 Safety Guard on bestMove: NEVER suggest a move for `me` that allows immediate opponent mate-in-1
    // when a legal mate-stopping move exists!
    if (turn === me && bestMove?.uci && allowsOpponentMateIn1(fen, bestMove.uci)) {
        const safeFallback = board.moves({ verbose: true })
            .filter(m => !allowsOpponentMateIn1(fen, m))
            .map(m => ({ m, see: pinAwareSee(fen, m.from, m.to) }))
            .sort((a, b) => b.see - a.see)[0];
        if (safeFallback) {
            const safeUci = safeFallback.m.from + safeFallback.m.to + (safeFallback.m.promotion || '');
            bestMove = buildBestMoveObject(fen, {
                move: safeUci,
                pv: [safeUci],
                depth: 2,
                score: { cp: 0, mate: null }
            }, me, me);
        }
    }

    // Immediate Mate-in-1 Guard for Player: if player has immediate `#` right now on their turn,
    // ensure bestMove reflects it and NEVER warn them to "create luft" or play passively!
    if (playerMateIn1San && playerMate1Move) {
        const mateUci = playerMate1Move.from + playerMate1Move.to + (playerMate1Move.promotion || '');
        if (!bestMove || bestMove.mateIn !== 1) {
            bestMove = buildBestMoveObject(fen, {
                move: mateUci,
                pv: [mateUci],
                depth: 2,
                score: { cp: null, mate: 1 }
            }, me, me);
        }
        if (!verifiedFacts.some(f => f.includes(playerMateIn1San))) {
            verifiedFacts.unshift(`You have immediate checkmate right now with ${playerMateIn1San}!`);
        }
        forbiddenClaims.push(`You have immediate checkmate (${playerMateIn1San}) right now — do NOT suggest creating luft or passive defense!`);
    }

    // Direct Hanging-Piece Capture Priority (Fix 5): when a null-move threat scan sees a direct undefended/winning
    // capture (e.g. dxc4 winning a hanging bishop on c4, SEE >= 3) alongside a roundabout multi-ply trade line (e.g. Nxe5),
    // prefer narrating the cleanest, highest-SEE direct capture threat (never overriding forced mate or a bigger fork)!
    const preferDirectHangingCaptureThreat = (threatFen, topLine, rawDetail, oppCol) => {
        if (!threatFen || !topLine || !rawDetail || rawDetail.mateIn || (topLine.score?.mate !== null && topLine.score?.mate !== undefined && topLine.score.mate > 0)) {
            return { detail: rawDetail, chosenLine: topLine };
        }
        const tBoard = safeBoard(threatFen);
        if (!tBoard || tBoard.turn() !== oppCol) return { detail: rawDetail, chosenLine: topLine };
        const topFirstStep = playUci(threatFen, topLine.move);
        const topFirstMv = topFirstStep?.move || null;
        const topFirstSee = topFirstMv?.captured ? pinAwareSee(threatFen, topFirstMv.from, topFirstMv.to) : 0;

        const directCaps = tBoard.moves({ verbose: true })
            .filter(m => m.captured && !allowsOpponentMateIn1(threatFen, m))
            .map(m => {
                const capType = exactCapturedType(tBoard, m) || m.captured;
                const capSee = pinAwareSee(threatFen, m.from, m.to);
                const sqInfo = evaluateAttackedSquare(threatFen, m.to, other(oppCol));
                return {
                    move: m,
                    capType,
                    capVal: VALUE[capType] || 0,
                    see: capSee,
                    undefended: Boolean(sqInfo.isUndefended),
                    attackerVal: VALUE[m.piece] || 0
                };
            })
            .filter(c => c.see >= 3)
            .sort((a, b) =>
                (b.see - a.see)
                || (Number(b.undefended) - Number(a.undefended))
                || (b.capVal - a.capVal)
                || (a.attackerVal - b.attackerVal)
            );
        if (!directCaps.length) return { detail: rawDetail, chosenLine: topLine };

        const bestDirect = directCaps[0];
        if (topFirstMv?.captured && topFirstSee >= bestDirect.see) {
            return { detail: rawDetail, chosenLine: topLine };
        }
        if (rawDetail.motif === 'FORK' && (rawDetail.losesPiece?.points || 0) >= bestDirect.see) {
            return { detail: rawDetail, chosenLine: topLine };
        }
        const directUci = bestDirect.move.from + bestDirect.move.to + (bestDirect.move.promotion || '');
        const directLine = {
            move: directUci,
            pv: [directUci],
            depth: topLine.depth || 8,
            score: { cp: Math.max(bestDirect.see * 100, scoreToCp(topLine.score)), mate: null }
        };
        const directDetail = analyzeRefutation(threatFen, directLine, me, me, { isNullMoveThreat: true });
        return { detail: directDetail, chosenLine: directLine };
    };

    // Guard against describing a defended-square capture by an attacked piece (e.g. Nxf8+ where Rh8 recaptures) as moving "to safety"!
    if (turn === me && bestMove?.uci) {
        const bmStep = playUci(fen, bestMove.uci);
        const bmObj = bmStep?.move || null;
        if (bmObj && bmObj.captured && bmObj.piece !== 'p' && bmObj.piece !== 'k') {
            const bmFromAtks = attackersOf(board, bmObj.from, other(me));
            const bmAfterRecaps = bmStep.chess.moves({ verbose: true }).filter(m => m.to === bmObj.to && m.captured);
            const bmSee = pinAwareSee(fen, bmObj.from, bmObj.to);
            if (bmFromAtks.length > 0 && bmAfterRecaps.length > 0 && bmSee <= 0) {
                forbiddenClaims.push(
                    `Do NOT claim ${bestMove.san} rescues your ${NAMES[bmObj.piece]} from ${bmObj.from} to safety on ${bmObj.to} — ${bmObj.to} is defended and ${bestMove.san} is a trade, not a safe retreat.`
                );
            }
        }
    }

    // 2. Null-Move Threat Probe — STRICT Side-to-Move & POV Ownership Guard!
    // ONLY null-move flip when `turn === me` (it is the PLAYER's turn, so flipping reveals the OPPONENT's threat).
    // When `turn !== me`, it is already the opponent's turn — NEVER flip to `me` and call `me`'s own move an opponent threat!
    let nullMoveThreat = null;
    if (turn === me && !board.in_check()) {
        const oppColor = other(me);
        const nullFen = withTurn(fen, oppColor);
        const nullBoard = safeBoard(nullFen);
        // Ensure flipped position is legal (opponent cannot already capture the king)
        if (nullBoard && !nullBoard.in_check()) {
            const [curTopLines, nullLines] = await Promise.all([
                queryLines(fen, { depth: Math.max(8, depth - 2), multipv: 1 }),
                queryLines(nullFen, { depth: Math.max(8, depth - 2), multipv: 1 })
            ]);
            const rawNullTop = nullLines[0] || null;
            const curTop = curTopLines[0] || null;
            if (rawNullTop) {
                const nullCpOpp = scoreToCp(rawNullTop.score);
                const curCpOpp = curTop ? -scoreToCp(curTop.score) : 0;
                const gainCp = nullCpOpp - curCpOpp;
                const rawThreatDetail = analyzeRefutation(nullFen, rawNullTop, me, me, { isNullMoveThreat: true });
                const { detail: threatDetail, chosenLine: nullTop } = preferDirectHangingCaptureThreat(nullFen, rawNullTop, rawThreatDetail, oppColor);
                const isPositionalOnly = threatDetail.motif === 'POSITIONAL_DAMAGE' && !threatDetail.losesPiece && !threatDetail.mateIn;
                // Detect routine quiet pawn pushes (like b5, a6, h6) that are NOT genuine tactical threats or prophylaxis anchors
                const nullFirstStep = playUci(nullFen, nullTop.move);
                const nullFirstMove = nullFirstStep?.move || null;
                const attacksPlayerPiece = Boolean(
                    nullFirstStep?.chess && nullFirstMove
                    && attacksFrom(nullFirstStep.chess, nullFirstMove.to).some(sqHit => {
                        const hitP = nullFirstStep.chess.get(sqHit);
                        return hitP && hitP.color === me && hitP.type !== 'p' && hitP.type !== 'k';
                    })
                );
                const isRoutineNullPawnPush = Boolean(
                    nullFirstMove && nullFirstMove.piece === 'p'
                    && !nullFirstMove.captured && !nullFirstMove.promotion
                    && !/[+#]$/.test(nullFirstMove.san || '')
                    && !threatDetail.mateIn && !threatDetail.losesPiece && !threatDetail.fork && !threatDetail.trappedPiece
                    && !attacksPlayerPiece
                );
                const questionIsProphylaxisAnchor = Boolean(
                    question && /\b(?:prophylax\w*|why\s+(?:a4|a3|h3|h6|bf5|bf4|quiet|slow|prevent|stop)|prevent\w*|if\s+it\s+were\s+(?:their|white'?s|black'?s)\s+turn)\b/i.test(question)
                );
                // Early-opening routine central pawn tension check (moves 1–4, |evalCp| <= 80, e.g. Pirc 1.e4 d6 2.d4 Nf6 attacking e4):
                // Standard book tension where normal development (Nc3, Bd3, Nd2, f3, etc.) effortlessly defends the pawn
                // is routine opening tension — NOT a hiddenThreat / surprise blunder alarm!
                const openingMoveNum = (resolvedPlayed && beforeFen)
                    ? (Number(String(beforeFen).split(' ')[5]) || 1)
                    : (Number(String(fen).split(' ')[5]) || 1);
                const curEvalForOpening = Number.isFinite(evalAfterCp) ? evalAfterCp : -curCpOpp;
                const playedHitCenterPawnSq = (playedBy === 'opponent' && resolvedPlayed?.to)
                    ? attacksFrom(board, resolvedPlayed.to).find(s =>
                        CENTER_SQS.has(s) && board.get(s)?.type === 'p' && board.get(s)?.color === me
                    ) || null
                    : null;
                const threatenedCenterPawnSq = (threatDetail.losesPiece?.type === 'p' && CENTER_SQS.has(threatDetail.losesPiece.square))
                    ? threatDetail.losesPiece.square
                    : (nullFirstMove?.captured === 'p' && CENTER_SQS.has(nullFirstMove.to)
                        ? nullFirstMove.to
                        : playedHitCenterPawnSq);
                const isSimpleCenterPawnTension = Boolean(
                    openingMoveNum <= 4
                    && curEvalForOpening >= -80 && curEvalForOpening <= 105
                    && !threatDetail.mateIn
                    && !threatDetail.fork
                    && !threatDetail.trappedPiece
                    && (!threatDetail.losesPiece || threatDetail.losesPiece.type === 'p')
                    && !['FORK', 'FORK_THREAT', 'DISCOVERED_CHECK', 'DISCOVERED_ATTACK', 'TRAPPED_PIECE', 'BACK_RANK_MATE', 'FORCED_MATE', 'MATE_THREAT'].includes(threatDetail.motif)
                    && threatenedCenterPawnSq
                );
                let effortlesslyDefendedByDev = false;
                if (isSimpleCenterPawnTension && threatenedCenterPawnSq) {
                    const legalReplies = board.moves({ verbose: true });
                    effortlesslyDefendedByDev = legalReplies.some(m => {
                        if (m.piece === 'q' || m.piece === 'k' || m.captured) return false;
                        if (pinAwareSee(fen, m.from, m.to) < 0) return false;
                        const st = playUci(fen, m.from + m.to + (m.promotion || ''));
                        if (!st || allowsOpponentMateIn1(fen, m)) return false;
                        // Normal developing move (Nc3, Nd2, Bd3, Nf3, f3, c3, d3, e3, etc.) that guards the central pawn
                        // OR develops smoothly when the pawn is already guarded (e.g. d4 guarded by Qd1 vs c5!)
                        const guardsPawn = attacksFrom(st.chess, m.to).includes(threatenedCenterPawnSq);
                        const pawnAlreadyGuarded = evaluateAttackedSquare(st.fen, threatenedCenterPawnSq, me).isAdequatelyDefended;
                        return guardsPawn || ((m.piece === 'n' || m.piece === 'b') && pawnAlreadyGuarded);
                    });
                }
                isRoutineOpeningTension = Boolean(isSimpleCenterPawnTension && effortlesslyDefendedByDev);

                const suppressRoutineNullPush = (isRoutineNullPawnPush && !questionIsProphylaxisAnchor) || isRoutineOpeningTension;
                const isRealThreat = !suppressRoutineNullPush && (
                    (nullTop.score?.mate !== null && nullTop.score?.mate > 0)
                    || (isPositionalOnly ? gainCp >= 220 : gainCp >= 120)
                );

                // Before-vs-After Threat Diff on opponent moves: check if nullMoveThreat was ALREADY legal
                // and equally dangerous in `beforeFen` (e.g. ...a5 when back-rank Rd1# was already threatened!)
                if (isRealThreat && playedBy === 'opponent' && beforeFen && beforeBoardObj) {
                    const threatUci = threatDetail.pv?.[0] || nullTop.move || '';
                    const threatFrom = threatUci.slice(0, 2);
                    const threatTo = threatUci.slice(2, 4);
                    const beforeMateOpp = beforeTopForDiff?.score?.mate ?? null;
                    if (threatDetail.mateIn === 1) {
                        const beforeMate1Opp = findMateIn1(beforeFen, oppColor);
                        if (beforeMate1Opp) {
                            isPreExistingThreat = true;
                        }
                    } else if (threatDetail.mateIn && threatDetail.mateIn >= 2 && beforeMateOpp !== null && beforeMateOpp > 0 && beforeMateOpp <= threatDetail.mateIn) {
                        isPreExistingThreat = true;
                    } else if (threatUci && threatFrom !== resolvedPlayed?.to) {
                        const beforeLegalMatch = beforeBoardObj.moves({ verbose: true })
                            .find(m => (m.from + m.to + (m.promotion || '')) === threatUci);
                        if (beforeLegalMatch) {
                            const beforeBestCpOpp = beforeTopForDiff ? scoreToCp(beforeTopForDiff.score) : -Infinity;
                            const seeBefore = beforeLegalMatch.captured ? pinAwareSee(beforeFen, threatFrom, threatTo) : 0;
                            const seeAfter = beforeLegalMatch.captured ? pinAwareSee(nullFen, threatFrom, threatTo) : 0;
                            if (beforeBestCpOpp >= nullCpOpp - 60 || (beforeLegalMatch.captured && seeBefore >= 1 && seeBefore >= seeAfter)) {
                                isPreExistingThreat = true;
                            }
                        }
                    }
                }

                // If opponent's capture created a brand-new tactical threat that cannot be neutralized by recapturing on their square,
                // do not mark it as a harmless planned trade!
                if (isPlannedTradeOrRecapture && isRealThreat && !isPreExistingThreat) {
                    const threatFromMovedSq = Boolean(
                        resolvedPlayed?.to && (threatDetail.pv?.[0] || '').startsWith(resolvedPlayed.to)
                    );
                    const playerRecaptures = Boolean(
                        bestMove?.uci && resolvedPlayed?.to && bestMove.uci.slice(2, 4) === resolvedPlayed.to
                    );
                    if (!(playerRecaptures && (threatFromMovedSq || isPositionalOnly))) {
                        isPlannedTradeOrRecapture = false;
                    }
                }

                // When player already has immediate `#` right now (`playerMateIn1San`), strip any "create luft" suggestion
                // from nullMoveThreat.summary and do not emit unsolicited threat warnings ahead of checkmate!
                // When null-move top choice is a routine non-tactical pawn push (e.g. b5) or early routine opening tension (e.g. 2...Nf6),
                // suppress null-move boilerplate!
                const cleanThreatSummary = suppressRoutineNullPush
                    ? ''
                    : (playerMateIn1San
                        ? String(threatDetail.summary || '').replace(/\s*—\s*create luft\b[^.]*/i, '')
                        : threatDetail.summary);

                const playedCleanSan = (playedBy === 'opponent' && resolvedPlayed?.san)
                    ? String(resolvedPlayed.san).replace(/^\.+/, '')
                    : null;

                nullMoveThreat = {
                    pv: threatDetail.pv,
                    sanLine: threatDetail.sanLine,
                    firstMove: threatDetail.firstMove,
                    firstMoveSan: threatDetail.firstMoveSan,
                    afterPlayedSan: playedCleanSan,
                    summary: cleanThreatSummary,
                    gainCp,
                    isRealThreat,
                    isPreExistingThreat,
                    isRoutinePawnPush: isRoutineNullPawnPush,
                    isRoutineOpeningTension,
                    losesPiece: threatDetail.losesPiece,
                    mateIn: threatDetail.mateIn,
                    motif: threatDetail.motif
                };
                if (!playerMateIn1San && !suppressRoutineNullPush && isRealThreat && cleanThreatSummary) {
                    if (playedCleanSan && threatDetail.firstMove && threatDetail.firstMove !== playedCleanSan) {
                        verifiedFacts.push(`After their ${playedCleanSan}, if you ignore the threat: ${cleanThreatSummary}`);
                        forbiddenClaims.push(
                            `Do NOT claim ${SIDE[oppColor]} already played ${threatDetail.firstMove} — they just played ${playedCleanSan}, and ${threatDetail.firstMove} is only their next-move threat.`
                        );
                    } else {
                        verifiedFacts.push(`If you ignore the threat: ${cleanThreatSummary}`);
                    }
                    if (threatDetail.mateIn === 1 && threatDetail.firstMove) {
                        forbiddenClaims.push(
                            `Do NOT suggest any defensive move that fails to stop ${threatDetail.firstMove} (immediate checkmate in 1).`
                        );
                    }
                    // Unattacked-piece guard (e.g. fg_05 ply 30 Ne2 -> Nc1 defending a2 against Qxa2+):
                    // NEVER let downstream claim bestMove's origin piece is "attacked" or "exposed" when ZERO enemy pieces attack it!
                    if (bestMove?.uci) {
                        const bestFromSq = bestMove.uci.slice(0, 2);
                        const bestToSq = bestMove.uci.slice(2, 4);
                        const bestOrigPiece = board.get(bestFromSq);
                        const origAttackers = bestOrigPiece ? attackersOf(board, bestFromSq, oppColor) : [];
                        const threatTargetSq = threatDetail.losesPiece?.square || null;
                        if (bestOrigPiece && bestOrigPiece.color === me && bestOrigPiece.type !== 'k' && origAttackers.length === 0) {
                            const bestStepCheck = playUci(fen, bestMove.uci);
                            const bestDefendsThreatSq = Boolean(
                                threatTargetSq && bestStepCheck && attacksFrom(bestStepCheck.chess, bestToSq).includes(threatTargetSq)
                            );
                            if (bestDefendsThreatSq && threatDetail.firstMove) {
                                const defTargetName = board.get(threatTargetSq)
                                    ? `${threatTargetSq} ${NAMES[board.get(threatTargetSq).type]}`
                                    : threatTargetSq;
                                if (!bestMove.reason || /keeps the pieces active and coordinated/i.test(bestMove.reason)) {
                                    bestMove = {
                                        ...bestMove,
                                        reason: `defends the ${defTargetName} against ${threatDetail.firstMove}`
                                    };
                                    const bcIdx = verifiedFacts.findIndex(f => f.startsWith(`Best continuation for ${SIDE[me]} is ${bestMove.san}`));
                                    if (bcIdx >= 0) {
                                        verifiedFacts[bcIdx] = `Best continuation for ${SIDE[me]} is ${bestMove.san} — ${bestMove.reason}.`;
                                    }
                                }
                                forbiddenClaims.push(
                                    `Do NOT claim your ${NAMES[bestOrigPiece.type]} on ${bestFromSq} is attacked or exposed — zero opponent pieces attack ${bestFromSq}; ${bestMove.san} moves to defend ${threatTargetSq} against ${threatDetail.firstMove}.`
                                );
                            } else {
                                forbiddenClaims.push(
                                    `Do NOT claim your ${NAMES[bestOrigPiece.type]} on ${bestFromSq} is attacked or exposed — zero opponent pieces attack ${bestFromSq}.`
                                );
                            }
                        }
                    }
                } else if (!playerMateIn1San && !suppressRoutineNullPush && question && /\b(?:ignore|threat|danger|worry)\b/i.test(question)) {
                    verifiedFacts.push(`No immediate forced tactic if ignored; ${SIDE[oppColor]}'s best idea would be ${threatDetail.firstMoveSan.replace(/^\.+/, '')}.`);
                }
            }
        }
    } else if (turn !== me && !resolvedPlayed) {
        // Static FEN where opponent is already to move: opponent's actual best move IS their threat (do NOT null-move flip to player!)
        const oppLines = await queryLines(fen, { depth: Math.max(8, depth - 2), multipv: 1 });
        const rawOppTop = oppLines[0] || null;
        if (rawOppTop) {
            const rawThreatDetail = analyzeRefutation(fen, rawOppTop, me, me, { isNullMoveThreat: true });
            const { detail: threatDetail, chosenLine: oppTop } = preferDirectHangingCaptureThreat(fen, rawOppTop, rawThreatDetail, turn);
            const oppCp = scoreToCp(oppTop.score);
            const isRealThreat = Boolean((oppTop.score?.mate !== null && oppTop.score?.mate > 0) || (threatDetail.losesPiece && oppCp >= 120));
            if (isRealThreat) {
                nullMoveThreat = {
                    pv: threatDetail.pv,
                    sanLine: threatDetail.sanLine,
                    firstMove: threatDetail.firstMove,
                    firstMoveSan: threatDetail.firstMoveSan,
                    summary: threatDetail.summary,
                    gainCp: Math.max(150, oppCp),
                    isRealThreat: true,
                    isPreExistingThreat: false,
                    losesPiece: threatDetail.losesPiece,
                    mateIn: threatDetail.mateIn,
                    motif: threatDetail.motif
                };
                verifiedFacts.push(`Immediate opponent threat: ${threatDetail.summary}`);
            }
        }
    }

    // 3. Counterfactual Probe ("why not Nf6?", "what if they take?", "could I push c5?", "is Nxc7+ a fork?",
    //    AND multi-turn hypothetical continuations like "what happens if Bxd1?" after Nxe5 or "Kg8 after Ng5+" after Bxh7+!)
    let counterfactual = null;
    const hypo = resolveHypotheticalContinuation({
        question,
        fen,
        priorCandidateLine,
        priorCandidateMove,
        previousTurns,
        fallbackBestMoveSan: bestMove?.san || null,
        topic
    });

    if (hypo) {
        const hypoLines = await queryLines(hypo.afterFen, { depth, multipv: 2 });
        const hypoTop = hypoLines[0] || null;
        if (hypoTop) {
            const moverTurn = hypo.board.turn();
            const hypoMate = hypoTop.score?.mate ?? null;
            const hypoMateInfo = (hypoMate !== null && hypoMate > 0 && hypoMate <= 5)
                ? formatForcedMateInfo(hypo.afterFen, hypoTop.pv || [hypoTop.move], hypoMate)
                : null;
            const hypoFrames = hypoMateInfo?.frames?.length
                ? hypoMateInfo.frames
                : replayPv(hypo.afterFen, hypoTop.pv || [hypoTop.move], 4);
            const hypoSeq = hypoMateInfo?.plainSeq || plainSanSeq(hypoFrames, Math.max(4, hypoFrames.length));
            const topStep = hypoFrames[0] || playUci(hypo.afterFen, hypoTop.move);
            const topSan = topStep?.move?.san || hypoTop.move;
            const hypoCp = scoreToCp(hypoTop.score);
            const lineLabel = hypo.playedSeq.join(', ');

            // Check what immediate mate/check threats `topSan` creates (e.g. Qh5 threatening Qh7# / Qxf7+!)
            let threatNote = '';
            const afterTopBoard = topStep?.after || topStep?.chess || null;
            const afterTopFen = topStep?.afterFen || topStep?.fen || '';
            if (afterTopBoard && afterTopFen && hypoMate === null) {
                const sameSideTurnFen = withTurn(afterTopFen, moverTurn);
                const sameSideBoard = safeBoard(sameSideTurnFen);
                if (sameSideBoard && !sameSideBoard.in_check()) {
                    const nextMoves = sameSideBoard.moves({ verbose: true });
                    const mateThreats = nextMoves.filter(m => m.san.includes('#')).map(m => m.san);
                    const checkCaps = nextMoves.filter(m => m.san.includes('+') && m.captured && m.piece === topStep.move.piece).map(m => m.san);
                    const uniqueThreats = [...new Set([...mateThreats.slice(0, 2), ...checkCaps.slice(0, 1)])];
                    if (uniqueThreats.length) {
                        threatNote = ` (threatening ${uniqueThreats.join(' and ')})`;
                    }
                }
            }

            let comparisonSummary = '';
            const sideStr = moverTurn === me ? 'you have' : `${SIDE[moverTurn]} has`;
            const exactHypoCap = topStep?.move ? exactCapturedType(hypo.board, topStep.move) : null;
            const isBigHypoCap = Boolean(exactHypoCap && (VALUE[exactHypoCap] || 0) >= 3);
            if (hypoMate !== null && hypoMate > 0) {
                const mateFmt = formatMateContinuationWithOrigin(hypoFrames, me, { prefixMoves: hypo.played, style: 'delivers' });
                const smTag = hypoMateInfo?.isSmotheredMate ? ' (a classic smothered mate)' : '';
                if (mateFmt.hasExplicitKnightOrigin || hypoMateInfo?.isSmotheredMate || moverTurn !== me || hypoFrames.length < 2) {
                    const mateText = mateFmt.hasExplicitKnightOrigin ? mateFmt.text : (hypoSeq || mateFmt.text || topSan);
                    comparisonSummary = `After ${lineLabel}, ${sideStr} forced checkmate in ${hypoMate}${smTag}: ${mateText}!`;
                } else {
                    const restSeq = plainSanSeq(hypoFrames.slice(1), hypoFrames.length - 1);
                    comparisonSummary = restSeq
                        ? `After ${lineLabel}, ${topSan} forces checkmate (${restSeq})!`
                        : `After ${lineLabel}, ${topSan} delivers immediate checkmate!`;
                }
                if (hypoMate >= 2 && hypoFrames.length >= 3) {
                    const firstStepSan = hypoFrames[0]?.move?.san || topSan;
                    const finalMateSan = hypoFrames[hypoFrames.length - 1]?.move?.san || '';
                    const fullSteps = hypoFrames.map(f => f.move?.san).filter(Boolean).join(' -> ');
                    forbiddenClaims.push(
                        `Do NOT skip intermediate moves in the forced mate (${fullSteps}) — you MUST include ${firstStepSan} before ${finalMateSan} (never claim ${finalMateSan} is immediate checkmate!).`
                    );
                }
            } else if (hypoCp >= 200 && isBigHypoCap) {
                comparisonSummary = `After ${lineLabel}, ${topSan}${threatNote} wins ${ownerOf(other(moverTurn), me)} ${NAMES[exactHypoCap]} on ${topStep.move.to} cleanly!`;
            } else if (hypoCp >= 200) {
                comparisonSummary = `After ${lineLabel}, ${topSan}${threatNote} launches a crushing kingside attack.`;
            } else if (hypoCp >= 80) {
                const hypoCausal = explainCausalSequence(hypo.afterFen, hypoFrames.map(f => f.move.san), me, { maxPlies: 3 });
                if (hypoCausal && hypoCausal.kind !== 'positional') {
                    comparisonSummary = /^After\b/i.test(hypoCausal.summary)
                        ? hypoCausal.summary
                        : `After ${lineLabel}, ${hypoCausal.summary}`;
                } else {
                    comparisonSummary = `After ${lineLabel}, ${topSan}${threatNote} keeps a clear edge.`;
                }
            } else {
                const hypoCausal = explainCausalSequence(hypo.afterFen, hypoFrames.map(f => f.move.san), me, { maxPlies: 3 });
                const topIdea = topStep?.move ? describeVerifiedMoveReason(hypo.afterFen, topStep.move, moverTurn) : '';
                if (hypoCausal && hypoCausal.kind !== 'positional') {
                    comparisonSummary = /^After\b/i.test(hypoCausal.summary)
                        ? hypoCausal.summary
                        : `After ${lineLabel}, ${hypoCausal.summary}`;
                } else if (moverTurn !== me) {
                    comparisonSummary = topIdea
                        ? `After ${lineLabel}, ${SIDE[moverTurn]} can reply ${topSan}${threatNote} (${topIdea}).`
                        : `After ${lineLabel}, ${SIDE[moverTurn]} can reply ${topSan}${threatNote}.`;
                } else {
                    // ALWAYS frame hypothetical follow-up moves conditionally ("After <line>, <move> ...") — NEVER emit bare present-tense
                    // "<san> forks ..." for a move that is NOT legal on the current board!
                    comparisonSummary = topIdea
                        ? `After ${lineLabel}, ${topSan}${threatNote} ${topIdea}.`
                        : `After ${lineLabel}, ${topSan}${threatNote} keeps the game balanced.`;
                }
            }

            const hypoVerdict = (hypoMate !== null && hypoMate > 0) || hypoCp >= 200
                ? (moverTurn === me ? 'winning_tactic' : 'blunder')
                : (moverTurn === me && hypoCp >= 80 ? 'strong' : 'solid');
            const hypoCausesStalemate = hypo.board.in_stalemate();
            const hypoAllowsMateIn1 = !hypo.board.in_checkmate() && !hypoCausesStalemate && moverTurn !== me
                ? (findMateIn1(hypo.afterFen, moverTurn)?.san || null)
                : null;
            const topMoveLegalOnRoot = Boolean(
                topStep?.move
                && board.turn() === moverTurn
                && board.moves({ verbose: true }).some(m => m.from === topStep.move.from && m.to === topStep.move.to && (m.promotion || '') === (topStep.move.promotion || ''))
            );

            counterfactual = {
                askedSan: hypo.hypotheticalMove.san,
                askedUci: hypo.hypotheticalMove.from + hypo.hypotheticalMove.to + (hypo.hypotheticalMove.promotion || ''),
                scope: 'hypothetical',
                isHypotheticalContinuation: true,
                hypotheticalAfterFen: hypo.afterFen,
                playedSeq: [...hypo.playedSeq, ...(topSan ? [topSan] : [])],
                pvSeq: hypoSeq,
                mateIn: hypoMate > 0 ? hypoMate : null,
                causesStalemate: hypoCausesStalemate,
                allowsMateIn1: hypoAllowsMateIn1,
                isSmotheredMate: Boolean(hypoMateInfo?.isSmotheredMate),
                inferredRecapture: false,
                verdict: hypoVerdict,
                isTacticalSacrifice: false,
                fork: (afterTopBoard && topMoveLegalOnRoot) ? detectMoveFork(afterTopBoard, topStep.move, moverTurn) : null,
                skewer: topStep?.move ? detectMoveSkewer(hypo.afterFen, topStep.move, me) : null,
                evalBeforeCp: evalBeforeCp ?? 0,
                evalAfterCp: moverTurn === me ? hypoCp : -hypoCp,
                deltaCp: 0,
                bestAlternativeSan: topSan,
                refutation: null,
                refutationSummary: '',
                secondTurnDepth: ((hypoMate !== null && hypoMate > 0 && hypoMate <= 5) || (hypoCp >= 200 && isBigHypoCap)) ? comparisonSummary : '',
                comparisonSummary
            };
            verifiedFacts.unshift(`Hypothetical line (${lineLabel}): ${comparisonSummary}`);
        }
    }

    const cand = counterfactual ? null : resolveCounterfactualMove({
        question,
        fen,
        beforeFen,
        playedMove: resolvedPlayed,
        askedMove,
        topic,
        bestLine: bestMove,
        priorCandidateMove,
        previousTurns,
        playerColor: me
    });

    if (cand && cand.move && cand.fen) {
        const baseFen = cand.fen;
        const moverCol = cand.move.color;
        const candUci = cand.move.from + cand.move.to + (cand.move.promotion || '');
        const playedUci = resolvedPlayed ? (resolvedPlayed.from + resolvedPlayed.to + (resolvedPlayed.promotion || '')) : '';
        const sameAsPlayed = Boolean(resolvedPlayed && beforeFen && baseFen === beforeFen && candUci === playedUci);

        if (sameAsPlayed) {
            const bestAltReason = bestMove?.reason || '';
            const sameCausesStalemate = board.in_stalemate();
            const sameAllowsMateIn1 = !board.in_checkmate() && !sameCausesStalemate
                ? (findMateIn1(fen, other(moverCol))?.san || null)
                : null;
            const sameIsSlowerMate = verdict === 'slower_mate';
            const sameIsPositive = ['winning_tactic', 'strong', 'slower_mate'].includes(verdict) || (evalAfterCp !== null && evalAfterCp >= 900);
            const samePinnedDef = detectPinnedDefenderOnTarget(fen, cand.move.to, other(moverCol));
            counterfactual = {
                askedSan: cand.move.san,
                askedUci: candUci,
                scope: 'before',
                inferredRecapture: false,
                causesStalemate: sameCausesStalemate,
                allowsMateIn1: sameAllowsMateIn1,
                isSlowerMate: sameIsSlowerMate,
                isFasterMateAlternative: sameIsSlowerMate,
                verdict,
                isTacticalSacrifice,
                fork: playedFork,
                pinnedDefenderOnTarget: samePinnedDef,
                bestAlternativePinnedDefender: bestMove?.pinnedDefenderOnTarget || null,
                evalBeforeCp,
                evalAfterCp,
                deltaCp,
                bestAlternativeSan: bestMove?.san || null,
                bestAlternativeReason: bestAltReason,
                bestAlternativeSummary: bestMove?.san && bestMove.san !== cand.move.san && bestAltReason
                    ? `${bestMove.san} holds things together much better (${bestAltReason}).`
                    : '',
                refutation: sameIsPositive ? null : refutation,
                refutationSummary: sameIsPositive ? '' : (refutation?.summary || ''),
                secondTurnDepth: sameIsPositive ? '' : (refutation?.secondTurnDepth || ''),
                comparisonSummary: verifiedFacts[0] || ''
            };
        } else {
            const cleanCandSan = String(cand.move.san || '').replace(/^\.+/, '');
            const afterCand = playUci(baseFen, candUci);

            if (afterCand) {
                const [baseLines, candReplyLines] = await Promise.all([
                    queryLines(baseFen, { depth, multipv: 2 }),
                    queryLines(afterCand.fen, { depth, multipv: 2 })
                ]);
                const baseTop = baseLines[0] || null;
                const baseSecond = baseLines[1] || null;
                let replyTop = candReplyLines[0] || null;

                const baseCp = baseTop ? scoreToCp(baseTop.score) : 0;
                const causesStalemate = afterCand.chess.in_stalemate();
                const oppMate1AfterCand = !afterCand.chess.in_checkmate() && !causesStalemate
                    ? findMateIn1(afterCand.fen, other(moverCol))
                    : null;
                const allowsMateIn1 = oppMate1AfterCand ? oppMate1AfterCand.san : null;
                let candCp = 0;
                let candAfterMate = null;
                if (afterCand.chess.in_checkmate()) {
                    candCp = 10000;
                    candAfterMate = 0;
                } else if (causesStalemate || afterCand.chess.in_draw()) {
                    candCp = 0;
                } else if (oppMate1AfterCand) {
                    candCp = -9990;
                    candAfterMate = -1;
                    const m1Uci = oppMate1AfterCand.from + oppMate1AfterCand.to + (oppMate1AfterCand.promotion || '');
                    if (!replyTop || replyTop.score?.mate !== 1) {
                        replyTop = {
                            move: m1Uci,
                            pv: [m1Uci],
                            depth: 2,
                            score: { cp: null, mate: 1 }
                        };
                    }
                } else if (replyTop) {
                    candCp = -scoreToCp(replyTop.score);
                    if (replyTop.score?.mate !== null && replyTop.score?.mate !== undefined) {
                        candAfterMate = -replyTop.score.mate;
                    }
                }

                const candSee = pinAwareSee(baseFen, cand.move.from, cand.move.to);
                // Reconcile offline/shallow reply search when deterministic mate-threat sacrifice or baseTop proves forced mate for cand!
                if (candAfterMate === null || candAfterMate < 0) {
                    const directSacMate = (candSee < 0 || (baseTop?.move === candUci && baseTop?.score?.mate > 0))
                        ? findMateThreatSacrifice(baseFen, cand.move)
                        : null;
                    if (directSacMate && directSacMate.mateIn > 0) {
                        candAfterMate = Math.max(1, directSacMate.mateIn - 1);
                        candCp = 10000 - candAfterMate * 10;
                        const replyPv = directSacMate.pv.slice(1);
                        if (replyPv.length) {
                            replyTop = {
                                move: replyPv[0],
                                pv: replyPv,
                                depth: directSacMate.mateIn * 2,
                                score: { cp: null, mate: -candAfterMate }
                            };
                        }
                    } else if (baseTop?.move === candUci && baseTop?.score?.mate > 0 && baseTop.score.mate <= 5) {
                        candAfterMate = Math.max(1, baseTop.score.mate - 1);
                        candCp = 10000 - candAfterMate * 10;
                        const replyPv = (baseTop.pv || []).slice(1);
                        if (replyPv.length) {
                            replyTop = {
                                move: replyPv[0],
                                pv: replyPv,
                                depth: baseTop.depth || 6,
                                score: { cp: null, mate: -candAfterMate }
                            };
                        }
                    }
                }

                const candDeltaCp = candCp - baseCp;
                let candRef = replyTop ? analyzeRefutation(afterCand.fen, replyTop, moverCol, me, { baseFen, movedSan: cleanCandSan, movedObj: cand.move }) : null;
                const baseBestStep = baseTop ? playUci(baseFen, baseTop.move) : null;
                const bestAltSanVal = baseBestStep ? baseBestStep.move.san : null;
                const baseBestMateIn = (baseTop?.score?.mate !== null && baseTop?.score?.mate !== undefined && baseTop.score.mate > 0)
                    ? baseTop.score.mate
                    : null;
                const baseBestMateInfo = (baseBestMateIn !== null && baseBestMateIn <= 5)
                    ? formatForcedMateInfo(baseFen, baseTop.pv || [baseTop.move], baseBestMateIn)
                    : null;
                const baseBestEnPassant = baseBestStep ? describeEnPassantMove(baseFen, baseBestStep.move, me) : null;
                const baseBestOverload = baseBestStep ? detectOverloadedDefender(baseFen, baseBestStep.move, me) : null;
                const baseBestDiscovered = baseBestStep ? detectMoveDiscoveredAttack(baseFen, baseBestStep.move, me) : null;
                let bestAlternativeReason = baseBestStep ? describeVerifiedMoveReason(baseFen, baseBestStep.move, moverCol) : '';
                if (baseBestMateInfo && baseBestMateIn <= 5 && baseBestMateInfo.plainSeq) {
                    bestAlternativeReason = baseBestMateInfo.isSmotheredMate
                        ? `forces a classic smothered mate in ${baseBestMateIn}: ${baseBestMateInfo.plainSeq}`
                        : `forces checkmate in ${baseBestMateIn}: ${baseBestMateInfo.plainSeq}`;
                } else if (baseBestDiscovered?.reason) {
                    bestAlternativeReason = baseBestDiscovered.reason;
                } else if (baseBestOverload?.reason) {
                    bestAlternativeReason = baseBestOverload.reason;
                }
                let bestAlternativeSummary = (bestAltSanVal && bestAltSanVal !== cleanCandSan && bestAlternativeReason)
                    ? `${bestAltSanVal} holds things together much better (${bestAlternativeReason}).`
                    : '';
                const isBaseBest = Boolean(baseTop && baseTop.move === candUci);
                const baseGap = baseTop && baseSecond ? scoreToCp(baseTop.score) - scoreToCp(baseSecond.score) : 0;

                const candVerdict = classifyMoveVerdict({
                    deltaCp: candDeltaCp,
                    evalBeforeCp: baseCp,
                    evalAfterCp: candCp,
                    beforeMate: baseTop?.score?.mate ?? null,
                    afterMate: candAfterMate,
                    see: candSee,
                    losesPiece: candRef?.losesPiece || null,
                    isBestMove: isBaseBest,
                    gapToSecondCp: baseGap,
                    causesStalemate,
                    allowsMateIn1: Boolean(allowsMateIn1)
                });

                // HARD INVARIANT: A move is ONLY a tactical sacrifice when it captures strictly less than its own value
                // (NEVER an equal trade like QxQ or BxN/BxB!), has negative SEE, AND is within 30 cp of Stockfish #1!
                const candCapVal = cand.move.captured ? (VALUE[cand.move.captured] || 0) : 0;
                const candMoverVal = VALUE[cand.move.piece] || 0;
                const candGivesUpMaterial = candCapVal < candMoverVal;
                const candIsSacrifice = Boolean(
                    ['winning_tactic', 'strong'].includes(candVerdict)
                    && candGivesUpMaterial
                    && candSee < 0
                    && candDeltaCp > -30
                );
                const candFork = ['winning_tactic', 'strong', 'solid'].includes(candVerdict)
                    ? detectMoveFork(afterCand.chess, cand.move, moverCol)
                    : null;
                const candSkewer = ['winning_tactic', 'strong', 'solid'].includes(candVerdict)
                    ? detectMoveSkewer(baseFen, cand.move, me)
                    : null;
                const candOverload = ['winning_tactic', 'strong', 'solid'].includes(candVerdict)
                    ? detectOverloadedDefender(baseFen, cand.move, me)
                    : null;
                const candDiscovered = ['winning_tactic', 'strong', 'solid'].includes(candVerdict)
                    ? detectMoveDiscoveredAttack(baseFen, cand.move, me)
                    : null;
                const candEnPassant = describeEnPassantMove(baseFen, cand.move, me);
                const candRecaptureFork = ['winning_tactic', 'strong', 'solid'].includes(candVerdict)
                    ? detectRecaptureForkTactic(baseFen, afterCand.fen, cand.move, moverCol, me, candRef?.firstMove || '')
                    : null;
                const candMateInfo = (candAfterMate !== null && candAfterMate > 0 && candAfterMate <= 5)
                    ? formatForcedMateInfo(baseFen, [candUci, ...(replyTop?.pv || (replyTop?.move ? [replyTop.move] : []))], candAfterMate)
                    : null;
                const sacMateAccept = (candIsSacrifice && !candMateInfo?.isSmotheredMate && (candSee < 0 || (candAfterMate !== null && candAfterMate > 0)))
                    ? probeSacrificeAcceptanceMate(baseFen, cand.move, afterCand.fen)
                    : null;
                const baseBoardForKp = safeBoard(baseFen);
                const kpPawnAheadOfKingAndBlockable = (() => {
                    if (!baseBoardForKp || !isPureKingPawnEndgame(baseBoardForKp)) return false;
                    if (cand.move.piece !== 'p' || cand.move.captured || cand.move.promotion) return false;
                    if (!baseBestStep?.move || baseBestStep.move.piece !== 'k' || !isKeySquareKingAdvance(baseBoardForKp, baseBestStep.move, moverCol)) return false;
                    const myKingSq = allSquares().find(s => afterCand.chess.get(s)?.type === 'k' && afterCand.chess.get(s).color === moverCol);
                    if (!myKingSq) return false;
                    const myKingRel = moverCol === 'w' ? Number(myKingSq[1]) : 9 - Number(myKingSq[1]);
                    const pawnAfterRel = moverCol === 'w' ? Number(cand.move.to[1]) : 9 - Number(cand.move.to[1]);
                    if (myKingRel >= pawnAfterRel) return false;
                    const [pf, pr] = fr(cand.move.to);
                    const frontRank = pr + (moverCol === 'w' ? 1 : -1);
                    if (frontRank < 0 || frontRank > 7) return false;
                    const frontSq = sq(pf, frontRank);
                    return afterCand.chess.moves({ verbose: true }).some(m => m.piece === 'k' && m.to === frontSq);
                })();
                const isKpOppositionTrap = Boolean(
                    baseBoardForKp
                    && isPureKingPawnEndgame(baseBoardForKp)
                    && cand.move.piece === 'p'
                    && baseBestStep?.move?.piece === 'k'
                    && isKeySquareKingAdvance(baseBoardForKp, baseBestStep.move, moverCol)
                    && (['blunder', 'mistake', 'inaccuracy'].includes(candVerdict) || kpPawnAheadOfKingAndBlockable)
                );

                // General Queen vs 7th-rank Bishop/Rook-pawn corner stalemate draw check:
                // Stepping in front of the pawn (e.g. Kc1) blocks it and lets the enemy king approach,
                // whereas stepping into the corner (e.g. Ka1) holds a draw because capturing the pawn is stalemate!
                const qVs7thStalemateDraw = (() => {
                    if (!baseBoardForKp || cand.move.piece !== 'k') return null;
                    const oppCol = other(moverCol);
                    const myPawns = [];
                    const oppQueens = [];
                    let otherPieces = 0;
                    for (const s of allSquares()) {
                        const p = baseBoardForKp.get(s);
                        if (!p || p.type === 'k') continue;
                        if (p.color === moverCol && p.type === 'p') myPawns.push(s);
                        else if (p.color === oppCol && p.type === 'q') oppQueens.push(s);
                        else otherPieces++;
                    }
                    if (myPawns.length !== 1 || oppQueens.length !== 1 || otherPieces > 0) return null;
                    const pawnSq = myPawns[0];
                    const seventhRank = moverCol === 'w' ? '7' : '2';
                    const promoRank = moverCol === 'w' ? '8' : '1';
                    if (pawnSq[1] !== seventhRank || !'acfh'.includes(pawnSq[0])) return null;
                    const promoSq = pawnSq[0] + promoRank;
                    if (cand.move.to !== promoSq) return null;
                    const cornerSq = (pawnSq[0] === 'a' || pawnSq[0] === 'c') ? ('a' + promoRank) : ('h' + promoRank);
                    const cornerMove = baseBoardForKp.moves({ verbose: true }).find(m => m.piece === 'k' && m.to === cornerSq);
                    if (!cornerMove) return null;
                    const afterCorner = playUci(baseFen, cornerMove.from + cornerMove.to);
                    if (!afterCorner) return null;
                    const qCapPawn = afterCorner.chess.moves({ verbose: true }).find(m => m.piece === 'q' && m.to === pawnSq);
                    if (!qCapPawn) return null;
                    const afterQCap = playUci(afterCorner.fen, qCapPawn.from + qCapPawn.to);
                    if (!afterQCap || !afterQCap.chess.in_stalemate()) return null;
                    return {
                        cornerSan: cornerMove.san,
                        qCapSan: qCapPawn.san,
                        pawnSq
                    };
                })();

                const effectiveCandVerdict = qVs7thStalemateDraw
                    ? 'blunder'
                    : ((isKpOppositionTrap && !['blunder', 'mistake', 'inaccuracy'].includes(candVerdict))
                        ? 'mistake'
                        : candVerdict);

                // If candidate moves a pinned piece and Stockfish approves it (e.g. Legal's Mate Nxe5!), verify the greedy capture refutation!
                const pseudoPin = (['winning_tactic', 'strong'].includes(candVerdict) && candDeltaCp > -60)
                    ? await probePseudoPinTrap({
                        baseFen,
                        afterMoveFen: afterCand.fen,
                        move: cand.move,
                        moverColor: moverCol,
                        playerColor: me,
                        queryLines,
                        depth
                    })
                    : null;

                // Exact relative-pin refutation check (e.g. exd4 when e3 is pinned by Re8 to Qe2 -> Rxe2 wins Qe2!)
                // AND pinned-defender capture check (e.g. Nxd4 winning d4 because e3 is pinned by Re8 to Qe2!)
                const pinRefutation = ['blunder', 'mistake', 'inaccuracy'].includes(candVerdict)
                    ? verifyRelativePinRefutation(baseFen, cand.move, moverCol, me)
                    : null;
                const pinnedDefenderProof = verifyPinnedDefenderOnCapture(baseFen, cand.move, moverCol, me);

                // Check if player tried to capture a pinned enemy piece directly (e.g. ct_04 Qxe3??) while UNPINNED defenders still guard it (f2 -> fxe3, Bd2)!
                const baseBoardForPin = safeBoard(baseFen);
                const targetWasPinned = (
                    ['blunder', 'mistake'].includes(candVerdict)
                    && cand.move.captured
                    && !pinRefutation
                    && !pinnedDefenderProof
                    && candRef?.losesPiece?.square === cand.move.to
                    && replyTop?.move
                    && baseBoardForPin
                )
                    ? relativePins(baseFen, other(moverCol)).find(p => p.pinned === cand.move.to) || null
                    : null;

                // Optional Stockfish-verified 2-move comparison (e.g. "Why is Nxd4 better than taking on e3?")
                let comparedMove = null;
                let comparedReasonClause = '';
                const altCand = resolveComparedCandidateMove({
                    question,
                    baseFen,
                    primaryMove: cand.move,
                    previousTurns,
                    inheritedFromPriorTurn: Boolean(cand.inheritedFromPriorTurn)
                });
                if (altCand?.move) {
                    const altUci = altCand.move.from + altCand.move.to + (altCand.move.promotion || '');
                    const afterAlt = playUci(baseFen, altUci);
                    if (afterAlt) {
                        const altReplyLines = await queryLines(afterAlt.fen, { depth: Math.max(8, depth - 1), multipv: 1 });
                        let altReplyTop = altReplyLines[0] || null;
                        const altCausesStalemate = afterAlt.chess.in_stalemate();
                        const altOppMate1 = !afterAlt.chess.in_checkmate() && !altCausesStalemate
                            ? findMateIn1(afterAlt.fen, other(moverCol))
                            : null;
                        const altAllowsMateIn1 = altOppMate1 ? altOppMate1.san : null;
                        let altCp = 0;
                        let altAfterMate = null;
                        if (afterAlt.chess.in_checkmate()) {
                            altCp = 10000;
                            altAfterMate = 0;
                        } else if (altCausesStalemate || afterAlt.chess.in_draw()) {
                            altCp = 0;
                        } else if (altOppMate1) {
                            altCp = -9990;
                            altAfterMate = -1;
                            const amUci = altOppMate1.from + altOppMate1.to + (altOppMate1.promotion || '');
                            if (!altReplyTop || altReplyTop.score?.mate !== 1) {
                                altReplyTop = { move: amUci, pv: [amUci], depth: 2, score: { cp: null, mate: 1 } };
                            }
                        } else if (altReplyTop) {
                            altCp = -scoreToCp(altReplyTop.score);
                            if (altReplyTop.score?.mate !== null && altReplyTop.score?.mate !== undefined) {
                                altAfterMate = -altReplyTop.score.mate;
                            }
                        }
                        const altDeltaCp = altCp - baseCp;
                        const altRef = altReplyTop ? analyzeRefutation(afterAlt.fen, altReplyTop, moverCol, me, { baseFen, movedSan: altCand.move.san, movedObj: altCand.move }) : null;
                        const altSee = pinAwareSee(baseFen, altCand.move.from, altCand.move.to);
                        const altVerdict = classifyMoveVerdict({
                            deltaCp: altDeltaCp,
                            evalBeforeCp: baseCp,
                            evalAfterCp: altCp,
                            beforeMate: baseTop?.score?.mate ?? null,
                            afterMate: altAfterMate,
                            see: altSee,
                            losesPiece: altRef?.losesPiece || null,
                            isBestMove: Boolean(baseTop && baseTop.move === altUci),
                            gapToSecondCp: baseGap,
                            causesStalemate: altCausesStalemate,
                            allowsMateIn1: Boolean(altAllowsMateIn1)
                        });
                        const altCleanSan = String(altCand.move.san || '').replace(/^\.+/, '');
                        const altReplyClean = altRef?.firstMoveSan ? altRef.firstMoveSan.replace(/^\.+/, '') : '';
                        const baseBoardObj = safeBoard(baseFen);
                        const altReplyFromSq = altReplyTop?.move ? altReplyTop.move.slice(0, 2) : '';
                        const altRealDefs = altCand.move.captured && baseBoardObj
                            ? effectiveDefenders(baseFen, altCand.move.to, other(moverCol)).real.slice().sort((a, b) =>
                                (Number(b === altReplyFromSq) - Number(a === altReplyFromSq))
                                || ((VALUE[baseBoardObj.get(a)?.type] || 0) - (VALUE[baseBoardObj.get(b)?.type] || 0))
                            )
                            : [];
                        const altDefDesc = altRealDefs.length && baseBoardObj
                            ? andList(altRealDefs.slice(0, 2).map(s => `${NAMES[baseBoardObj.get(s).type]} on ${s}`))
                            : '';

                        comparedMove = {
                            askedSan: altCand.move.san,
                            askedUci: altUci,
                            verdict: altVerdict,
                            causesStalemate: altCausesStalemate,
                            allowsMateIn1: altAllowsMateIn1,
                            evalAfterCp: altCp,
                            deltaCp: altDeltaCp,
                            betterThanPrimary: altCp > candCp + 80,
                            worseThanPrimary: candCp > altCp + 80,
                            refutationFirstMove: altReplyClean,
                            refutationSummary: altRef?.summary || ''
                        };

                        if (['blunder', 'mistake'].includes(altVerdict)) {
                            const altReasonTag = altAllowsMateIn1
                                ? ` — allows immediate checkmate (${altAllowsMateIn1})`
                                : (altCausesStalemate ? ' — causes immediate stalemate (draw)' : '');
                            forbiddenClaims.push(`Do NOT recommend or praise ${altCleanSan} (verified verdict: ${altVerdict}${altReasonTag}).`);
                        }

                        if (comparedMove.worseThanPrimary) {
                            const altLabel = altCand.naturalTargetSq
                                ? `taking on ${altCand.naturalTargetSq} (${altCleanSan})`
                                : altCleanSan;
                            if (altRef?.losesPiece && altReplyClean && altDefDesc) {
                                comparedReasonClause = `whereas ${altLabel} drops ${ownerOf(moverCol, me)} ${NAMES[altCand.move.piece]} to ${altReplyClean} because ${altCand.move.to} is still defended by ${ownerOf(other(moverCol), me)} ${altDefDesc}`;
                            } else if (altRef?.summary) {
                                comparedReasonClause = `whereas ${altLabel} runs into ${altRef.summary.replace(/\.$/, '')}`;
                            } else {
                                comparedReasonClause = `whereas ${altLabel} is much worse for ${SIDE[moverCol]}`;
                            }
                        } else if (comparedMove.betterThanPrimary) {
                            comparedReasonClause = `${altCleanSan} is actually stronger here than ${cleanCandSan}`;
                        }
                    }
                }

                const askedMateInVal = (candAfterMate !== null && candAfterMate >= 0)
                    ? (candAfterMate === 0 ? 1 : candAfterMate + 1)
                    : null;
                // Only set isFasterMateAlternative = true (and say "finishes much faster") when bestMateIn > 0 && askedMateIn > 0 && bestMateIn < askedMateIn!
                const isFasterMateAlternative = Boolean(
                    baseBestMateIn !== null
                    && baseBestMateIn > 0
                    && askedMateInVal !== null
                    && askedMateInVal > 0
                    && baseBestMateIn < askedMateInVal
                    && bestAltSanVal
                    && bestAltSanVal !== cleanCandSan
                );
                const isSlowerMate = isFasterMateAlternative;
                const finalCandVerdict = isSlowerMate
                    ? 'slower_mate'
                    : (effectiveCandVerdict === 'slower_mate' ? 'winning_tactic' : effectiveCandVerdict);
                const candPinnedDefenderOnTarget = detectPinnedDefenderOnTarget(afterCand.fen, cand.move.to, other(moverCol));
                const bestAltPinnedDefenderOnTarget = (baseBestStep && bestAltSanVal && bestAltSanVal !== cleanCandSan)
                    ? detectPinnedDefenderOnTarget(baseBestStep.fen, baseBestStep.move.to, other(moverCol))
                    : null;

                let comparisonSummary = '';
                let customRefSummary = null;
                let candSecondTurnDepth = candRef?.secondTurnDepth || '';
                let customForbiddenAdded = false;
                let hasExplicitPositiveDepth = false;

                if (['blunder', 'mistake', 'inaccuracy'].includes(finalCandVerdict)) {
                    const articleCandVerdict = finalCandVerdict === 'inaccuracy' ? 'an inaccuracy' : `a ${finalCandVerdict}`;
                    if (causesStalemate) {
                        const bestAltClause = bestAltSanVal && bestAltSanVal !== cleanCandSan
                            ? ` Play ${bestAltSanVal} instead${bestAlternativeReason ? ` (${bestAlternativeReason})` : ''}.`
                            : '';
                        comparisonSummary = `${cleanCandSan} causes immediate stalemate (a draw) — their king is NOT in check yet has no legal moves left!${bestAltClause}`;
                        customRefSummary = `${cleanCandSan} leaves ${SIDE[other(moverCol)]} with zero legal moves while not in check — an instant stalemate draw!`;
                        candSecondTurnDepth = `In chess, when your opponent has no legal moves and is NOT in check, the game ends immediately in a stalemate draw — ${cleanCandSan} takes away their last legal square without giving check.`;
                        if (candRef) {
                            candRef = {
                                ...candRef,
                                motif: 'STALEMATE',
                                summary: customRefSummary,
                                secondTurnDepth: candSecondTurnDepth
                            };
                        }
                        forbiddenClaims.push(`Do NOT recommend or praise ${cand.move.san} — it causes immediate stalemate (draw).`);
                        customForbiddenAdded = true;
                    } else if (qVs7thStalemateDraw) {
                        const drawExplain = `${cleanCandSan} is a losing blunder — stepping in front of your ${qVs7thStalemateDraw.pawnSq} pawn blocks it and gives their king a free tempo to walk in. Play ${qVs7thStalemateDraw.cornerSan} into the corner instead: if they take with ${qVs7thStalemateDraw.qCapSan}, it is immediate stalemate (a draw)!`;
                        comparisonSummary = drawExplain;
                        candSecondTurnDepth = drawExplain;
                        bestAlternativeSummary = `${qVs7thStalemateDraw.cornerSan} holds the fortress draw via the stalemate trap after ${qVs7thStalemateDraw.qCapSan}.`;
                        customRefSummary = `Stepping in front of your own pawn with ${cleanCandSan} blocks promotion and lets their king march closer, whereas ${qVs7thStalemateDraw.cornerSan} draws by stalemate if ${qVs7thStalemateDraw.qCapSan}.`;
                        if (candRef) {
                            candRef = {
                                ...candRef,
                                summary: customRefSummary,
                                secondTurnDepth: drawExplain
                            };
                        }
                        forbiddenClaims.push(`Do NOT recommend ${cand.move.san} — it loses the endgame; ${qVs7thStalemateDraw.cornerSan} draws via stalemate trick!`);
                        customForbiddenAdded = true;
                    } else if (isKpOppositionTrap && bestAltSanVal) {
                        const kpExplain = `Advance your king in front of the pawn first (${bestAltSanVal}) to seize the key squares and opposition — pushing ${cleanCandSan} right away lets their king step in front and hold a draw.`;
                        comparisonSummary = kpExplain;
                        candSecondTurnDepth = kpExplain;
                        bestAlternativeSummary = kpExplain;
                        customRefSummary = `Pushing ${cleanCandSan} right away lets their king step in front (${candRef?.firstMove || 'blocking the pawn'}) and hold a draw.`;
                        if (candRef) {
                            candRef = {
                                ...candRef,
                                summary: customRefSummary,
                                secondTurnDepth: kpExplain
                            };
                        }
                    } else if (pinRefutation) {
                        const p = pinRefutation.pin;
                        comparisonSummary = pinRefutation.summary;
                        customRefSummary = pinRefutation.summary;
                        candSecondTurnDepth = `If ${ownerOf(moverCol, me)} ${NAMES[p.pinnedType]} on ${p.pinned} leaves ${pinLineLabel(p)} to play ${cleanCandSan}, nothing stands between ${ownerOf(other(moverCol), me)} ${NAMES[p.pinnerType]} on ${p.pinner} and ${ownerOf(moverCol, me)} ${NAMES[p.behindType]} on ${p.behind}, so ${pinRefutation.pinnerCapSan} wins ${ownerOf(moverCol, me)} ${NAMES[p.behindType]} on the spot.`;
                        if (candRef) {
                            candRef = {
                                ...candRef,
                                motif: 'PINDEF',
                                summary: pinRefutation.summary,
                                secondTurnDepth: candSecondTurnDepth
                            };
                        }
                    } else if (allowsMateIn1 || candRef?.mateIn === 1) {
                        const m1San = allowsMateIn1 || candRef?.plainSeq || candRef?.firstMoveSan?.replace(/^\.+/, '') || '';
                        const matePhrase = candRef?.motif === 'BACK_RANK_MATE'
                            ? `allows immediate back-rank checkmate (${m1San}) — create luft (an escape square for your king)`
                            : `walks into immediate checkmate (${m1San})`;
                        if (comparedMove?.allowsMateIn1) {
                            const altClean = String(comparedMove.askedSan || '').replace(/^\.+/, '');
                            const sameMate = comparedMove.allowsMateIn1 === m1San;
                            comparisonSummary = sameMate
                                ? `Both ${cleanCandSan} and ${altClean} are blunders — both walk into immediate checkmate (${m1San}).`
                                : `${cleanCandSan} walks into immediate checkmate (${m1San}), and ${altClean} also allows immediate checkmate (${comparedMove.allowsMateIn1}).`;
                        } else {
                            comparisonSummary = `${cleanCandSan} is ${articleCandVerdict} — it ${matePhrase}.`;
                        }
                    } else if (candRef?.mateIn && candRef.mateIn >= 2) {
                        const luftCue = candRef.motif === 'BACK_RANK_MATE'
                            ? ' — create luft (an escape square for your king)'
                            : '';
                        comparisonSummary = `${cleanCandSan} is ${articleCandVerdict} — it allows forced checkmate in ${candRef.mateIn}: ${candRef.plainSeq}${luftCue}.`;
                    } else if (targetWasPinned && baseBoardForPin) {
                        // ct_04: Capturing a pinned target (e.g. Qxe3??) still loses to an UNPINNED defender (f2 -> fxe3, also guarded by Bd2)!
                        const recapFromSq = replyTop.move.slice(0, 2);
                        const recapPieceType = baseBoardForPin.get(recapFromSq)?.type || candRef?.losesPiece?.capturedByType || 'p';
                        const recapSan = candRef?.firstMove || (candRef?.firstMoveSan ? candRef.firstMoveSan.replace(/^\.+/, '') : '');
                        const oppCol = other(moverCol);
                        const realDefsOnTarget = effectiveDefenders(baseFen, cand.move.to, oppCol).real;
                        const extraDefs = realDefsOnTarget
                            .filter(s => s !== recapFromSq && s !== targetWasPinned.behind && baseBoardForPin.get(s))
                            .sort((a, b) => (VALUE[baseBoardForPin.get(a).type] || 0) - (VALUE[baseBoardForPin.get(b).type] || 0))
                            .map(s => `${PIECE_SAN_LETTER[baseBoardForPin.get(s).type] || ''}${s}`);
                        const extraGuard = extraDefs.length ? ` (also guarded by ${extraDefs.join(' and ')})` : '';
                        const pinnedTargetRef = `Even though ${targetWasPinned.pinned} is pinned to ${SIDE[oppCol]}'s ${NAMES[targetWasPinned.behindType]} on ${targetWasPinned.behind}, the ${recapFromSq} ${NAMES[recapPieceType]} is NOT pinned and immediately recaptures ${ownerOf(moverCol, me)} ${NAMES[cand.move.piece]} with ${recapSan}${extraGuard}.`;
                        const bestAltClause = bestAltSanVal && bestAltSanVal !== cleanCandSan
                            ? ` ${bestAltSanVal} is much stronger${bestAlternativeReason ? ` (${bestAlternativeReason})` : ''}.`
                            : '';
                        comparisonSummary = `${cleanCandSan} is ${articleCandVerdict} — ${pinnedTargetRef[0].toLowerCase() + pinnedTargetRef.slice(1)}${bestAltClause}`;
                        customRefSummary = pinnedTargetRef;
                        candSecondTurnDepth = `A pin only stops the pinned ${targetWasPinned.pinned} ${NAMES[targetWasPinned.pinnedType]} itself from moving off ${pinLineLabel(targetWasPinned)} — it does not freeze ${ownerOf(oppCol, me)} ${NAMES[recapPieceType]} on ${recapFromSq}, which recaptures cleanly with ${recapSan}${extraGuard}.`;
                        candRef = {
                            ...candRef,
                            summary: pinnedTargetRef,
                            secondTurnDepth: candSecondTurnDepth
                        };
                    } else if (pinnedDefenderProof) {
                        // ec_03 T1/T2: Crystal-clear 3-part explanation (1. pin makes Nxd4 exploit exd4->Rxe2, 2. taking on e3 drops rook/queen to fxe3, 3. opponent can dodge pin with Qd3, so Qf5+ is sharper!)
                        const p = pinnedDefenderProof.pin;
                        const replyClean = candRef?.firstMove || (candRef?.firstMoveSan ? candRef.firstMoveSan.replace(/^\.+/, '') : '');
                        const replyStep = replyTop?.move ? playUci(afterCand.fen, replyTop.move) : null;
                        const replyTargets = replyStep
                            ? attacksFrom(replyStep.chess, replyStep.move.to)
                                .map(s => ({ s, pc: replyStep.chess.get(s) }))
                                .filter(x => x.pc && x.pc.color === moverCol && x.pc.type !== 'k')
                                .sort((a, b) => VALUE[b.pc.type] - VALUE[a.pc.type])
                            : [];
                        const replyMovedBehind = Boolean(replyStep && replyStep.move.from === p.behind);
                        const dodgeTargetNote = replyTargets.length
                            ? ` and attacking ${ownerOf(moverCol, me)} ${NAMES[replyTargets[0].pc.type]} on ${replyTargets[0].s}`
                            : '';
                        const dodgeDetail = replyClean
                            ? (replyMovedBehind
                                ? `${SIDE[other(moverCol)]} can dodge the pin with ${replyClean} (stepping off ${pinLineLabel(p)}${dodgeTargetNote})`
                                : `${SIDE[other(moverCol)]} doesn't have to take back and can reply ${replyClean}`)
                            : `${SIDE[other(moverCol)]} can dodge the pin actively`;
                        const bestAltNote = bestAltSanVal && bestAltSanVal !== cleanCandSan
                            ? `, so ${bestAltSanVal} is even sharper${bestAlternativeReason ? ` (${bestAlternativeReason})` : ''}`
                            : '';
                        const pinCore = pinnedDefenderProof.summary[0].toLowerCase() + pinnedDefenderProof.summary.slice(1).replace(/\.$/, '');

                        if (comparedMove?.worseThanPrimary && comparedReasonClause) {
                            comparisonSummary = `${cleanCandSan} exploits the pin: ${pinCore}, ${comparedReasonClause}. Even so, ${dodgeDetail}${bestAltNote}.`;
                        } else {
                            comparisonSummary = `${cleanCandSan} exploits the pin: ${pinCore}. Even so, ${dodgeDetail}${bestAltNote}.`;
                        }
                        customRefSummary = `${dodgeDetail}.`;
                        const compFailNote = comparedMove?.worseThanPrimary && comparedMove.refutationFirstMove
                            ? ` — whereas taking on ${p.pinned} directly drops material to ${comparedMove.refutationFirstMove} because their other defenders are not pinned`
                            : '';
                        candSecondTurnDepth = `Step by step: ${ownerOf(moverCol, me)} ${NAMES[p.pinnerType]} on ${p.pinner} lines up straight at ${ownerOf(other(moverCol), me)} ${NAMES[p.behindType]} on ${p.behind} with only ${ownerOf(other(moverCol), me)} ${p.pinned} ${NAMES[p.pinnedType]} in between, so if they take ${pinnedDefenderProof.recapSan}, ${pinnedDefenderProof.pinnerCapSan} wins ${ownerOf(other(moverCol), me)} ${NAMES[p.behindType]}${compFailNote}.`;
                        if (candRef) {
                            candRef = {
                                ...candRef,
                                summary: customRefSummary,
                                secondTurnDepth: candSecondTurnDepth
                            };
                        }
                        forbiddenClaims.push(
                            `Do NOT claim ${cand.move.san} is the best move${bestAltSanVal ? ` (${bestAltSanVal} is stronger)` : ''}, and do NOT claim ${SIDE[other(moverCol)]} can safely recapture ${pinnedDefenderProof.recapSan} (${p.pinned} is pinned to ${p.behind} by ${p.pinner}).`
                        );
                        customForbiddenAdded = true;
                    } else if (comparedMove?.worseThanPrimary && comparedReasonClause) {
                        comparisonSummary = `${cleanCandSan} is much better than ${comparedMove.askedSan} (${comparedReasonClause}), though ${cleanCandSan} still lets ${SIDE[other(moverCol)]} reply ${candRef?.firstMoveSan ? candRef.firstMoveSan.replace(/^\.+/, '') : 'actively'}.`;
                    } else {
                        // Check if the user already supplied a full multi-move 6-for-6 trade sequence (e.g. Nxf7 Rxf7 Bxf7+)
                        // so we explain the full two-minor-pieces vs rook+pawn trade math rather than claiming "Rxf7 refutes Nxf7"!
                        const userSeqSans = Array.isArray(topic?.askedSequenceSans) && topic.askedSequenceSans.length >= 2
                            ? topic.askedSequenceSans
                            : [];
                        let sixForSixSeqNote = '';
                        if (userSeqSans.length >= 2) {
                            const seqBoard = safeBoard(baseFen);
                            const seqMoves = [];
                            if (seqBoard) {
                                for (const s of userSeqSans) {
                                    const mv = tryPlaySanOnBoard(seqBoard, s);
                                    if (!mv) break;
                                    seqMoves.push(mv);
                                }
                                // Include obvious forced recapture on the same square (e.g. Kxf7 after Bxf7+)
                                if (seqMoves.length >= 2 && seqBoard.turn() !== moverCol) {
                                    const lastSq = seqMoves[seqMoves.length - 1].to;
                                    const forcedRecap = seqBoard.moves({ verbose: true })
                                        .filter(m => m.to === lastSq && m.captured)
                                        .sort((a, b) => pinAwareSee(seqBoard.fen(), b.from, b.to) - pinAwareSee(seqBoard.fen(), a.from, a.to))[0];
                                    if (forcedRecap) {
                                        seqBoard.move(forcedRecap);
                                        seqMoves.push(forcedRecap);
                                    }
                                }
                            }
                            if (seqMoves.length >= 3) {
                                const moverLost = seqMoves.filter(m => m.color !== moverCol && m.captured).map(m => m.captured);
                                const oppLost = seqMoves.filter(m => m.color === moverCol && m.captured).map(m => m.captured);
                                const moverLostTwoMinors = moverLost.filter(t => t === 'n' || t === 'b').length === 2 && moverLost.length === 2;
                                const oppLostRookAndPawn = oppLost.includes('r') && oppLost.includes('p') && oppLost.length === 2;
                                if (moverLostTwoMinors && oppLostRookAndPawn) {
                                    const seqLabel = seqMoves.map(m => m.san).join(' ');
                                    sixForSixSeqNote = `Even after the full sequence (${seqLabel}), trading two active minor pieces for a rook and a pawn usually favors the side keeping the two pieces in the opening and middlegame.`;
                                }
                            }
                        }
                        if (sixForSixSeqNote) {
                            comparisonSummary = sixForSixSeqNote;
                            customRefSummary = sixForSixSeqNote;
                            candSecondTurnDepth = sixForSixSeqNote;
                            if (candRef) {
                                candRef = {
                                    ...candRef,
                                    summary: sixForSixSeqNote,
                                    secondTurnDepth: sixForSixSeqNote
                                };
                            }
                        } else {
                            // Run multi-ply causal synthesizer across [cand, ...replyPv] ONLY when candRef fell back to generic
                            // POSITIONAL_DAMAGE (so we never overwrite verified FORK_THREAT like Nb5->Nc7+, DISCOVERED_CHECK, etc.)
                            const candPvForSeq = [candUci, ...(candRef?.pv || (replyTop?.move ? [replyTop.move] : []))].slice(0, 4);
                            const refNeedsMultiPly = !candRef || candRef.motif === 'POSITIONAL_DAMAGE';
                            const candMultiPly = refNeedsMultiPly
                                ? explainCausalSequence(baseFen, candPvForSeq, me, { maxPlies: 3 })
                                : null;
                            // For refutation of `cand`, ignore ply-0's own double attack (e.g. Qxb2 hitting Ra1+Nc3!) — only use opponent's reply!
                            const ply0OwnFork = Boolean(
                                candMultiPly?.kind === 'double_attack'
                                && candMultiPly.targets?.every(t => t.color !== moverCol)
                            );
                            const richMultiPly = candMultiPly && !ply0OwnFork && ['double_attack', 'trapped_piece', 'optional_recapture', 'forced_mate'].includes(candMultiPly.kind);
                            if (richMultiPly) {
                                comparisonSummary = `${cleanCandSan} is ${articleCandVerdict}: ${candMultiPly.summary}`;
                                customRefSummary = candMultiPly.summary;
                                if (!candSecondTurnDepth || /seizing the initiative|active and coordinated/i.test(candSecondTurnDepth)) {
                                    candSecondTurnDepth = candMultiPly.summary;
                                }
                                if (candRef) {
                                    candRef = {
                                        ...candRef,
                                        summary: candMultiPly.summary,
                                        secondTurnDepth: candSecondTurnDepth
                                    };
                                }
                            } else {
                                comparisonSummary = `${cleanCandSan} is ${articleCandVerdict}${candRef?.summary ? `: ${candRef.summary}` : ' that gives away a serious advantage.'}`;
                            }
                        }
                    }
                    // When comparing a non-mating blunder (e.g. Qf7) against a forced-mate or en passant best move (e.g. Nf7+ / exd6),
                    // attach the exact winning sequence/rule explanation to secondTurnDepth!
                    if (baseBestMateInfo && baseBestMateIn <= 5 && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        const mateNote = `Instead, ${bestAltSanVal} ${bestAlternativeReason}.`;
                        candSecondTurnDepth = candSecondTurnDepth ? `${candSecondTurnDepth} ${mateNote}` : mateNote;
                        if (!comparisonSummary.includes(baseBestMateInfo.plainSeq)) {
                            comparisonSummary = `${comparisonSummary.replace(/\.$/, '')}. ${mateNote}`;
                        }
                    } else if (baseBestEnPassant && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        candSecondTurnDepth = candSecondTurnDepth
                            ? `${candSecondTurnDepth} ${baseBestEnPassant.summary}`
                            : baseBestEnPassant.summary;
                        bestAlternativeSummary = baseBestEnPassant.summary;
                    } else if (baseBestDiscovered && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        candSecondTurnDepth = candSecondTurnDepth
                            ? `${candSecondTurnDepth} ${baseBestDiscovered.summary}`
                            : baseBestDiscovered.summary;
                        bestAlternativeSummary = baseBestDiscovered.summary;
                    } else if (baseBestOverload && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        candSecondTurnDepth = candSecondTurnDepth
                            ? `${candSecondTurnDepth} ${baseBestOverload.summary}`
                            : baseBestOverload.summary;
                        bestAlternativeSummary = baseBestOverload.summary;
                    }
                    if (!customForbiddenAdded) {
                        forbiddenClaims.push(`Do NOT recommend or praise ${cand.move.san} (verified verdict: ${candVerdict}).`);
                    }
                } else if ((finalCandVerdict === 'slower_mate' || isSlowerMate) && isFasterMateAlternative) {
                    const oppSideStr = SIDE[other(moverCol)];
                    const escapeSan = candRef?.firstMove || (candRef?.firstMoveSan ? candRef.firstMoveSan.replace(/^\.+/, '') : '');
                    if (escapeSan && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        comparisonSummary = `${cleanCandSan} still wins by force, though ${oppSideStr} slips away with ${escapeSan} for a longer chase — ${bestAltSanVal} finishes much faster!`;
                    } else if (bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        const fasterClause = baseBestMateIn
                            ? ` (in ${baseBestMateIn}${baseBestMateInfo?.plainSeq ? `: ${baseBestMateInfo.plainSeq}` : ''})`
                            : '';
                        comparisonSummary = `${cleanCandSan} still wins by force, though ${bestAltSanVal} finishes much faster${fasterClause}!`;
                    } else {
                        comparisonSummary = `${cleanCandSan} still wins by force${askedMateInVal ? ` (mate in ${askedMateInVal})` : ''}!`;
                    }
                    forbiddenClaims.push(
                        `Do NOT claim ${cleanCandSan} fails, runs into trouble, or lets ${oppSideStr} seize the initiative — ${cleanCandSan} still forces checkmate${bestAltSanVal && bestAltSanVal !== cleanCandSan ? ` (just slower than ${bestAltSanVal})` : ''}.`
                    );
                } else if (candEnPassant) {
                    comparisonSummary = candEnPassant.summary;
                    candSecondTurnDepth = candEnPassant.summary;
                    hasExplicitPositiveDepth = true;
                } else if (candDiscovered) {
                    comparisonSummary = candDiscovered.summary;
                    candSecondTurnDepth = candDiscovered.summary;
                    hasExplicitPositiveDepth = true;
                } else if (candOverload) {
                    comparisonSummary = candOverload.summary;
                    candSecondTurnDepth = candOverload.summary;
                    hasExplicitPositiveDepth = true;
                } else if (candSkewer) {
                    comparisonSummary = candSkewer.summary;
                    candSecondTurnDepth = candSkewer.summary;
                    hasExplicitPositiveDepth = true;
                } else if (pseudoPin) {
                    comparisonSummary = `${cleanCandSan} is a strong tactical sacrifice — ${pseudoPin.summary}`;
                } else if (candFork) {
                    comparisonSummary = `${cleanCandSan} works cleanly: ${formatForkSummary(candFork, me, { asRefutation: moverCol !== me })}`;
                } else if (candAfterMate === 0) {
                    const smTag = isSmotheredMate(afterCand.chess, cand.move) ? ' (a classic smothered mate)' : '';
                    comparisonSummary = `${cleanCandSan} delivers checkmate immediately${smTag}!`;
                    candSecondTurnDepth = comparisonSummary;
                    hasExplicitPositiveDepth = true;
                } else if (candIsSacrifice && sacMateAccept && sacMateAccept.firstFollowSan && sacMateAccept.plainSeq) {
                    const pieceWord = NAMES[cand.move.piece] || 'tactical';
                    comparisonSummary = `${cleanCandSan} is a winning ${pieceWord} sacrifice — if they take with ${sacMateAccept.replySan}, ${sacMateAccept.firstFollowSan} drives their king into a forced checkmate (${sacMateAccept.plainSeq})!`;
                    candSecondTurnDepth = comparisonSummary;
                    hasExplicitPositiveDepth = true;
                } else if (candAfterMate !== null && candAfterMate > 0) {
                    const hasCompleteMateSeq = Boolean(candMateInfo?.plainSeq || (candRef?.plainSeq && /#\s*$/.test(candRef.plainSeq)));
                    const fullMateSeq = hasCompleteMateSeq ? (candMateInfo?.plainSeq || candRef?.plainSeq || '') : '';
                    const smTag = candMateInfo?.isSmotheredMate ? ' (a classic smothered mate)' : '';
                    const shownMateN = candAfterMate <= 5 ? candAfterMate : (candAfterMate + 1);
                    if (!isFasterMateAlternative && !isBaseBest && bestAltSanVal && bestAltSanVal !== cleanCandSan) {
                        const isKingApproachVsCheck = Boolean(
                            baseBestStep?.move?.piece === 'k'
                            && /[+#]/.test(cand.move.san || '')
                        );
                        comparisonSummary = isKingApproachVsCheck
                            ? `${cleanCandSan} also forces checkmate, though walking your king in with ${bestAltSanVal} keeps the box tight and avoids pointless check-spam!`
                            : `${cleanCandSan} also forces checkmate, though ${bestAltSanVal} is a cleaner, simpler way to close the net!`;
                    } else {
                        comparisonSummary = `${cleanCandSan} forces checkmate in ${shownMateN}${smTag}${fullMateSeq ? `: ${fullMateSeq}` : ''}.`;
                    }
                    if (candAfterMate <= 5 && fullMateSeq) {
                        candSecondTurnDepth = comparisonSummary;
                        hasExplicitPositiveDepth = true;
                    }
                } else if (candRecaptureFork) {
                    comparisonSummary = candRecaptureFork.fullSummary;
                    candSecondTurnDepth = candRecaptureFork.fullSummary;
                    hasExplicitPositiveDepth = true;
                } else if (candIsSacrifice) {
                    const shortSeq = candRef?.plainSeq ? candRef.plainSeq.split(/,\s*/).slice(0, 4).join(', ') : '';
                    const seqText = shortSeq ? `after ${shortSeq}, the attack is winning.` : 'the follow-up attack justifies the sacrifice.';
                    comparisonSummary = `${cleanCandSan} is a strong tactical sacrifice — ${seqText}`;
                } else if (pinnedDefenderProof) {
                    comparisonSummary = comparedMove?.worseThanPrimary && comparedReasonClause
                        ? `${cleanCandSan} works cleanly — ${pinnedDefenderProof.summary.replace(/\.$/, '')}, ${comparedReasonClause}.`
                        : `${cleanCandSan} works cleanly — ${pinnedDefenderProof.summary}`;
                } else if (candCp >= 900) {
                    const fasterMateClause = (bestAltSanVal && bestAltSanVal !== cleanCandSan && baseBestMateIn)
                        ? ` — though ${bestAltSanVal} mates even faster (in ${baseBestMateIn}${baseBestMateInfo?.plainSeq ? `: ${baseBestMateInfo.plainSeq}` : ''})`
                        : '';
                    comparisonSummary = `${cleanCandSan} is completely winning${fasterMateClause}.`;
                } else if (isBaseBest) {
                    const candPurpose = describeVerifiedMoveReason(baseFen, cand.move, moverCol);
                    const purposeClause = candPurpose && !/keeps the pieces active and coordinated/i.test(candPurpose)
                        ? ` — it ${candPurpose}`
                        : '';
                    comparisonSummary = `${cleanCandSan} is the top engine move here${purposeClause}${comparedMove?.worseThanPrimary && comparedReasonClause ? ` (${comparedReasonClause})` : ''}${candRef?.firstMoveSan ? `; ${SIDE[other(moverCol)]}'s best reply is ${candRef.firstMoveSan.replace(/^\.+/, '')}` : ''}.`;
                } else {
                    const toneDesc = candVerdict === 'strong' ? 'strong and playable' : 'solid and roughly equal';
                    const candPurpose = describeVerifiedMoveReason(baseFen, cand.move, moverCol);
                    const purposeClause = candPurpose && !/keeps the pieces active and coordinated/i.test(candPurpose)
                        ? ` — it ${candPurpose}`
                        : '';
                    comparisonSummary = `${cleanCandSan} is ${toneDesc}${purposeClause}${comparedMove?.worseThanPrimary && comparedReasonClause ? ` (${comparedReasonClause})` : ''}${candRef?.firstMoveSan ? `; ${SIDE[other(moverCol)]}'s best reply is ${candRef.firstMoveSan.replace(/^\.+/, '')}` : ''}.`;
                }

                const isCompletelyWinningCand = Boolean(
                    (candAfterMate !== null && candAfterMate >= 0)
                    || candCp >= 900
                );
                const isPositiveMateOrStrong = isCompletelyWinningCand
                    || isSlowerMate
                    || candIsSacrifice
                    || Boolean(pseudoPin)
                    || ['winning_tactic', 'strong', 'slower_mate'].includes(finalCandVerdict);
                const effRefSummary = isPositiveMateOrStrong
                    ? ''
                    : (customRefSummary !== null
                        ? customRefSummary
                        : (pinRefutation
                            ? pinRefutation.summary
                            : (candRef?.summary || '')));

                counterfactual = {
                    askedSan: cand.move.san,
                    askedUci: candUci,
                    askedSequenceSans: Array.isArray(topic?.askedSequenceSans) ? [...topic.askedSequenceSans] : [],
                    scope: cand.scope || 'current',
                    inferredRecapture: Boolean(cand.inferredRecapture),
                    inheritedFromPriorTurn: Boolean(cand.inheritedFromPriorTurn),
                    causesStalemate: Boolean(causesStalemate),
                    allowsMateIn1: allowsMateIn1 || null,
                    askedMateIn: askedMateInVal,
                    bestMateIn: baseBestMateIn,
                    isSlowerMate: Boolean(isSlowerMate),
                    isFasterMateAlternative: Boolean(isFasterMateAlternative),
                    verdict: finalCandVerdict,
                    isTacticalSacrifice: candIsSacrifice || Boolean(pseudoPin),
                    fork: candFork,
                    skewer: candSkewer,
                    overload: candOverload,
                    discoveredAttack: candDiscovered,
                    enPassant: candEnPassant,
                    isSmotheredMate: Boolean(candMateInfo?.isSmotheredMate || (candAfterMate === 0 && isSmotheredMate(afterCand.chess, cand.move))),
                    pseudoPin,
                    pinProof: pinRefutation || pinnedDefenderProof || null,
                    pinnedDefenderOnTarget: candPinnedDefenderOnTarget,
                    bestAlternativePinnedDefender: bestAltPinnedDefenderOnTarget,
                    comparedMove,
                    evalBeforeCp: baseCp,
                    evalAfterCp: candCp,
                    deltaCp: candDeltaCp,
                    bestAlternativeSan: bestAltSanVal,
                    bestAlternativeReason,
                    bestAlternativeSummary,
                    refutation: isPositiveMateOrStrong ? null : candRef,
                    refutationSummary: effRefSummary,
                    secondTurnDepth: hasExplicitPositiveDepth
                        ? candSecondTurnDepth
                        : (isPositiveMateOrStrong ? '' : candSecondTurnDepth),
                    pvSeq: candMateInfo?.plainSeq || candRef?.plainSeq || '',
                    comparisonSummary
                };
                if (candPinnedDefenderOnTarget && !verifiedFacts.includes(candPinnedDefenderOnTarget.summary)) {
                    verifiedFacts.push(candPinnedDefenderOnTarget.summary);
                } else if (bestAltPinnedDefenderOnTarget && !verifiedFacts.includes(bestAltPinnedDefenderOnTarget.summary)) {
                    verifiedFacts.push(bestAltPinnedDefenderOnTarget.summary);
                }
                if (pinRefutation) {
                    verifiedFacts.unshift(pinRefutation.summary);
                } else if (pinnedDefenderProof) {
                    verifiedFacts.unshift(pinnedDefenderProof.summary);
                } else if (isKpOppositionTrap && bestAlternativeSummary) {
                    verifiedFacts.unshift(bestAlternativeSummary);
                }
                if (sacMateAccept || pseudoPin) {
                    verifiedFacts.unshift(`Counterfactual ${cleanCandSan}: ${comparisonSummary}`);
                } else {
                    verifiedFacts.push(`Counterfactual ${cleanCandSan}: ${comparisonSummary}`);
                }
                // Insert grounded alternative-move reason BEFORE any "Best continuation for ..." line so bare "Better: <SAN>" never surfaces!
                if (['blunder', 'mistake'].includes(candVerdict) && bestAlternativeSummary && !pinRefutation && !pinnedDefenderProof && !targetWasPinned && !verifiedFacts.includes(bestAlternativeSummary)) {
                    const bestContIdx = verifiedFacts.findIndex(f => /^Best continuation for /i.test(f));
                    if (bestContIdx >= 0) {
                        verifiedFacts.splice(bestContIdx, 0, bestAlternativeSummary);
                    } else {
                        verifiedFacts.push(bestAlternativeSummary);
                    }
                }

                // If no playedMove existed and user asked about a candidate move, mirror verdict cleanly when appropriate
                // NEVER mirror raw candRef onto top-level refutation for winning tactical sacrifices or completely winning moves!
                if (!resolvedPlayed && verdict === 'neutral') {
                    verdict = finalCandVerdict;
                    deltaCp = candDeltaCp;
                    if (candRef && !isPositiveMateOrStrong) {
                        refutation = candRef;
                    }
                }
            }
        }
    }

    // 4. Ray-geometry verification ONLY when the question is an explicit ray/blocker check
    //    (NEVER hijack candidate-move or strategic questions like "leaving b2 and a1 wide open! Should I take Bxb2?" or "active diagonal with Bc4"!).
    // NEVER run verifyRayBlocker when the attacker/defender piece is a knight (knights jump in L-shapes!).
    const rayChecks = [];
    const isExplicitRayQ = Boolean(
        question
        && (topic?.intent === 'ray_check'
            || (!topic && !counterfactual && isExplicitRayCheckQuestion(question, { askedMove: null })))
    );
    if (isExplicitRayQ && /\b(?:block\w*|ray|line|diagonal|file|rank|see|reach|clear|between|through)\b/i.test(question)) {
        const mentionedSqs = [...new Set((question.match(/(?<![a-z0-9])[a-h][1-8](?![a-z0-9])/gi) || []).map(s => s.toLowerCase()))];
        const isSliderPiece = p => Boolean(p && (p.type === 'b' || p.type === 'r' || p.type === 'q'));
        const isKnightRaySkip = (sqA, sqB) => {
            const pA = board.get(sqA);
            const pB = board.get(sqB);
            if (pA?.type === 'n') return true;
            if (pB?.type === 'n' && !isSliderPiece(pA)) return true;
            if (/\bknight\b/i.test(question) && !isSliderPiece(pA) && !isSliderPiece(pB)) return true;
            return false;
        };
        if (mentionedSqs.length >= 2) {
            // If 3 squares mentioned like "Does g4 block c1 from a8?", check endpoints (c1 -> a8) as well as pairs
            const blockMatch = question.match(/\b([a-h][1-8])\b[^.!?]{0,24}\bblock\w*\b[^.!?]{0,24}\b([a-h][1-8])\b[^.!?]{0,20}\b(?:from|to|and)\b[^.!?]{0,12}\b([a-h][1-8])\b/i);
            if (blockMatch) {
                const candidateBlocker = blockMatch[1].toLowerCase();
                const sqFromQ = blockMatch[2].toLowerCase();
                const sqToQ = blockMatch[3].toLowerCase();
                if (!isKnightRaySkip(sqFromQ, sqToQ)) {
                    const ray = verifyRayBlocker(fen, sqFromQ, sqToQ);
                    rayChecks.push(ray);
                    const actuallyBlocks = ray.blockers.some(b => b.square === candidateBlocker);
                    verifiedFacts.push(
                        actuallyBlocks
                            ? `Verified ray: ${candidateBlocker} DOES block the ${ray.direction} between ${ray.fromSq} and ${ray.toSq}.`
                            : `Verified ray: ${candidateBlocker} does NOT block ${ray.fromSq} to ${ray.toSq} (${ray.summary})`
                    );
                }
            } else if (!isKnightRaySkip(mentionedSqs[0], mentionedSqs[1])) {
                const ray = verifyRayBlocker(fen, mentionedSqs[0], mentionedSqs[1]);
                rayChecks.push(ray);
                verifiedFacts.push(`Verified ray (${ray.fromSq} to ${ray.toSq}): ${ray.summary}`);
            }
        }
    }

    // 5. Specific Piece Analysis when user asks about a piece/square
    const focusSquare = resolveFocusSquare({ question, fen, topic, playerColor: me });
    const topicPieceAnalysis = focusSquare
        ? analyzePieceOnSquare(fen, focusSquare, { playerColor: me })
        : null;

    if (topicPieceAnalysis?.exists) {
        const breaksPseudoPin = Boolean(
            counterfactual?.pseudoPin
            && counterfactual.askedUci
            && counterfactual.askedUci.startsWith(topicPieceAnalysis.square)
        );
        if (topicPieceAnalysis.isPlayerPiece && topicPieceAnalysis.isPinned && topicPieceAnalysis.pins?.length && !breaksPseudoPin) {
            const p = topicPieceAnalysis.pins[0];
            forbiddenClaims.push(
                `Do NOT suggest moving the pinned ${NAMES[topicPieceAnalysis.type]} on ${topicPieceAnalysis.square} while it shields your ${NAMES[p.behindType]} on ${p.behind}.`
            );
        }
        if (topicPieceAnalysis.hangingPinner || (topicPieceAnalysis.isPlayerPiece && topicPieceAnalysis.isHanging)) {
            // Make hanging pinner (e.g. Bg4 hanging to hxg4!) or hanging asked piece (e.g. Ne4 in af_06!) Verified Fact #1!
            verifiedFacts.unshift(topicPieceAnalysis.facts[0]);
            verifiedFacts.push(...topicPieceAnalysis.facts.slice(1, 3));
        } else {
            verifiedFacts.push(...topicPieceAnalysis.facts.slice(0, 3));
        }
    }

    // 5b. Direct En Passant Rule Guard: when the FEN has an active en passant target square (epSq !== '-')
    // and the user asks "how can my pawn take on d6?!" / about en passant, surface the exact rule as Verified Fact #1!
    const epSq = String(fen || '').split(' ')[3] || '-';
    if (epSq !== '-' && /^[a-h][36]$/.test(epSq)) {
        const epMoves = board.moves({ verbose: true }).filter(m => m.flags && m.flags.includes('e'));
        const asksAboutEp = Boolean(
            question && (
                /\b(?:en\s*passant|how\s+can|how\s+(?:is|does)|why\s+can|allowed\s+to|legal|empty\s+square)\b/i.test(question)
                || new RegExp(`(?<![a-z0-9])${epSq}(?![a-z0-9])`, 'i').test(question)
            )
        );
        if (epMoves.length && asksAboutEp) {
            const preferredEp = epMoves.find(m => bestMove?.uci === (m.from + m.to)) || epMoves[0];
            const epInfo = describeEnPassantMove(fen, preferredEp, me);
            if (epInfo?.summary) {
                const existingIdx = verifiedFacts.indexOf(epInfo.summary);
                if (existingIdx > 0) verifiedFacts.splice(existingIdx, 1);
                if (existingIdx !== 0) verifiedFacts.unshift(epInfo.summary);
            }
        }
    }

    // 5c. Permanent Knight Outpost Guard: when user asks about a knight / best square / outpost
    // (e.g. ues_05 "Where does my c3 knight want to live for the rest of the game?"), surface the
    // permanent pawn-immune outpost as Verified Fact #1 and forbid suggesting enemy-pawn-defended squares!
    const askedKnightSq = (topicPieceAnalysis?.exists && topicPieceAnalysis.isPlayerPiece && topicPieceAnalysis.type === 'n')
        ? topicPieceAnalysis.square
        : null;
    const knightOutpost = detectKnightOutpost(fen, me, { fromSquare: askedKnightSq });
    const asksAboutKnightOutpost = Boolean(
        askedKnightSq
        || (question && /\b(?:knight|outpost|best\s+square|want\s+to\s+live|aim\s+here|where\s+(?:should|does|can)\s+(?:my\s+)?(?:[a-h][1-8]\s+)?knight)\b/i.test(question))
    );
    if (
        knightOutpost
        && asksAboutKnightOutpost
        && !topicPieceAnalysis?.isHanging
        && !topicPieceAnalysis?.hangingPinner
        && !topicPieceAnalysis?.isPinned
    ) {
        const existingIdx = verifiedFacts.indexOf(knightOutpost.summary);
        if (existingIdx > 0) verifiedFacts.splice(existingIdx, 1);
        if (existingIdx !== 0) verifiedFacts.unshift(knightOutpost.summary);
        forbiddenClaims.push('Do NOT suggest moving the knight to a square defended by an enemy pawn.');
    }

    if (primaryOppPinFact && !verifiedFacts.some(f => f.includes(primaryOppPinFact) || new RegExp(`pinned to their ${NAMES[oppPins[0].behindType]} on ${oppPins[0].behind}`, 'i').test(f))) {
        verifiedFacts.push(primaryOppPinFact);
    }

    return {
        verdict,
        isCheckmate: false,
        playedBy,
        isTacticalSacrifice,
        playedFork,
        stoppedMateThreat,
        wasForcedMove,
        playerImmediateThreat,
        materialLead,
        practicalResource,
        enemyRelativePins: oppPins,
        knightOutpost,
        evalBeforeCp,
        evalAfterCp,
        deltaCp,
        bestMove,
        refutation,
        nullMoveThreat,
        counterfactual,
        playerMateIn1San,
        isPreExistingThreat,
        isPlannedTradeOrRecapture,
        isRoutineOpeningTension,
        verifiedFacts,
        forbiddenClaims,
        topicPieceAnalysis,
        rayChecks
    };
}
