// Pre-computed, board-verified human chess storytelling for Pena's thought injection.
// Turns raw board state + engine moves into crisp, 700-1400 Elo "OH, I get it!" concepts
// (routine recaptures vs blunders, poisoned-pawn baits, prophylaxis stopping pins, bishop-pair decisions,
// double attacks, overloaded defenders, discovered attacks, sacrifice punchlines, king-in-center hunts,
// and exact file/diagonal openings) for readable positional explanations.
import { Chess } from '../../libraries/chessjs/chess.js';
import CaptureExchange from '../../../js/misc/captureExchange.js';
import { NAMES, VALUE, allSquares, andList, attackersOf, attacksFrom, fr, pinOf, sq } from '../thought-questions.js';
import { gamePlies } from './thought-time.js';
import { strategicProfile } from './strategy.js';
import { directCoaching, directorThoughtLines, checkEvasionFact } from './coaching-director.js';

const other = color => color === 'w' ? 'b' : 'w';
const HOME = { w: { b1: 'n', g1: 'n', c1: 'b', f1: 'b' }, b: { b8: 'n', g8: 'n', c8: 'b', f8: 'b' } };
const relRank = (square, color) => color === 'w' ? Number(square[1]) : 9 - Number(square[1]);

function playUci(fen, uci) {
    if(!fen || !uci || uci.length < 4) return null;
    try {
        const chess = new Chess(fen);
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        return move ? { chess, move } : null;
    } catch { return null; }
}

const isBadGrade = grade => /(?:catastrophic|blunder|mistake|inaccuracy|weak)/i.test(String(grade || ''));
const isGoodGrade = grade => /(?:best|excellent|good|forced)/i.test(String(grade || ''));

function ownerOf(color, me) { return color === me ? 'your' : 'their'; }
function pieceLabel(color, type, square, me) { return `${ownerOf(color, me)} ${NAMES[type]} on ${square}`; }

// Detects whether a move creates a prophylaxis wall stopping an enemy bishop from landing on a pinning square
// (e.g. h3 stopping ...Bg4 pinning Nf3 to Qd1, or a3 stopping ...Bb4 pinning Nc3 to Qd1).
export function prophylaxisReason(before, after, move, me) {
    if(move.piece !== 'p' || move.captured) return null;
    const mover = move.color, opp = other(mover);
    const controlled = attacksFrom(after, move.to);
    const beforeCtrl = attacksFrom(before, move.from);
    const newlyGuarded = controlled.filter(s => !beforeCtrl.includes(s) && !after.get(s));
    if(!newlyGuarded.length) return null;
    // Check if an enemy bishop could legally jump to a newly guarded square on the BEFORE board and pin one of our pieces!
    const oppTurn = before.fen().replace(/ [wb] /, ` ${opp} `).replace(/ \S+ (\d+ \d+)$/, ' - $1');
    let oppBoard;
    try { oppBoard = new Chess(oppTurn); } catch { return null; }
    for(const targetSq of newlyGuarded) {
        const bishopMoves = oppBoard.moves({ verbose: true }).filter(m => m.piece === 'b' && m.to === targetSq && !m.captured);
        for(const bm of bishopMoves) {
            const sim = new Chess(oppTurn);
            sim.move(bm);
            // Did that bishop land on targetSq and create a pin on one of mover's pieces?
            const pinnedMine = allSquares().find(s => sim.get(s)?.color === mover && sim.get(s).type !== 'k'
                && (pinOf(sim, s) || '').includes(`on ${targetSq}`) && !(pinOf(oppBoard, s) || '').includes(`on ${targetSq}`));
            if(pinnedMine) {
                const pinnedPiece = sim.get(pinnedMine);
                const backMatch = (pinOf(sim, pinnedMine) || '').match(/to the (queen|king|rook) on ([a-h][1-8])/i);
                const backText = backMatch ? ` to ${ownerOf(mover, me)} ${backMatch[1]} on ${backMatch[2]}` : '';
                return {
                    text: `stops ${ownerOf(opp, me)} bishop from coming to ${targetSq} to pin ${pieceLabel(mover, pinnedPiece.type, pinnedMine, me)}${backText}`,
                    squares: [move.to, targetSq, pinnedMine]
                };
            }
        }
    }
    return null;
}

// Detects when a pawn pokes an enemy bishop that is pinning one of our pieces (e.g. ...h6 vs Bg5, ...a6 vs Bb5).
export function bishopQuestionReason(before, after, move, me) {
    if(move.piece !== 'p' || move.captured) return null;
    const mover = move.color, opp = other(mover);
    const hitBishops = attacksFrom(after, move.to).filter(s => after.get(s)?.color === opp && after.get(s).type === 'b');
    for(const bSq of hitBishops) {
        // Is that bishop pinning one of mover's knights/pieces, or putting pressure on a knight?
        const pinnedTarget = allSquares().find(s => after.get(s)?.color === mover && (pinOf(after, s) || '').includes(`on ${bSq}`));
        const attackedKnight = attacksFrom(after, bSq).find(s => after.get(s)?.color === mover && after.get(s).type === 'n');
        const targetSq = pinnedTarget || attackedKnight;
        if(!targetSq) continue;
        const target = after.get(targetSq);
        const oppHasPair = allSquares().filter(s => after.get(s)?.color === opp && after.get(s).type === 'b').length === 2;
        if(pinnedTarget) {
            return {
                text: `puts the question to ${ownerOf(opp, me)} bishop on ${bSq} — either it retreats and breaks the pin on ${pieceLabel(mover, target.type, targetSq, me)}, or it trades off${oppHasPair ? ' and gives up the bishop pair' : ''}`,
                squares: [move.to, bSq, targetSq]
            };
        }
        return {
            text: `forces ${ownerOf(opp, me)} bishop on ${bSq} to decide right away: back off, or trade for ${pieceLabel(mover, target.type, targetSq, me)}${oppHasPair ? ' and give up the bishop pair' : ''}`,
            squares: [move.to, bSq, targetSq]
        };
    }
    return null;
}

// Detects when a move creates a discovered attack or discovered check by vacating a friendly slider's ray.
export function discoveredAttackReason(before, after, move, me) {
    const mover = move.color, opp = other(mover);
    const sliders = allSquares().filter(s => s !== move.to && after.get(s)?.color === mover && 'rbq'.includes(after.get(s).type));
    for(const s of sliders) {
        const beforeHits = new Set(attacksFrom(before, s));
        const newHits = attacksFrom(after, s).filter(t => !beforeHits.has(t) && after.get(t)?.color === opp);
        const kingHit = newHits.find(t => after.get(t).type === 'k');
        if(kingHit) {
            return {
                text: `unleashes a discovered check from ${pieceLabel(mover, after.get(s).type, s, me)} onto ${ownerOf(opp, me)} king on ${kingHit}`,
                squares: [move.to, s, kingHit]
            };
        }
        const bigTarget = newHits.find(t => VALUE[after.get(t).type] >= 3 && (VALUE[after.get(t).type] > VALUE[after.get(s).type] || !attackersOf(after, t, opp).length));
        if(bigTarget) {
            return {
                text: `opens a discovered attack from ${pieceLabel(mover, after.get(s).type, s, me)} onto ${pieceLabel(opp, after.get(bigTarget).type, bigTarget, me)}`,
                squares: [move.to, s, bigTarget]
            };
        }
    }
    return null;
}

// Squares attacked directly OR through a same-color sliding battery partner (e.g. Qb3 behind Bc4 aiming at f7).
function batteryTargets(after, from) {
    const piece = after.get(from);
    if(!piece) return [];
    const direct = attacksFrom(after, from);
    if(!'qrb'.includes(piece.type)) return direct;
    const [fx, fy] = fr(from), extra = new Set(direct);
    for(const s of direct) {
        const ally = after.get(s);
        if(!ally || ally.color !== piece.color || !'qrb'.includes(ally.type)) continue;
        const [ax, ay] = fr(s), dx = Math.sign(ax - fx), dy = Math.sign(ay - fy);
        const diag = dx !== 0 && dy !== 0;
        const compatible = (piece.type === 'q' || (piece.type === 'b' ? diag : !diag))
            && (ally.type === 'q' || (ally.type === 'b' ? diag : !diag));
        if(!compatible) continue;
        for(let x = ax + dx, y = ay + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const t = sq(x, y);
            extra.add(t);
            if(after.get(t)) break;
        }
    }
    return [...extra];
}

// Detects double attacks (including batteries like Qb3+Bc4 on f7 while Qb3 hits b7!).
export function doubleAttackReason(before, after, move, me) {
    if(move.piece === 'p' || move.piece === 'k') return null;
    const mover = move.color, opp = other(mover);
    const beforeHits = new Set(attacksFrom(before, move.from));
    const oppKing = allSquares().find(s => after.get(s)?.color === opp && after.get(s).type === 'k');
    const targets = batteryTargets(after, move.to).filter(s => {
        const p = after.get(s);
        if(!p || p.color !== opp || p.type === 'k') return false;
        const defs = attackersOf(after, s, opp);
        const atks = attackersOf(after, s, mover);
        if(VALUE[p.type] >= 3) return true;
        // Weak or soft pawn: undefended, outnumbered, or f7/f2/b7/b2 only guarded by an uncastled king!
        const onlyKing = defs.length === 1 && defs[0] === oppKing;
        return defs.length === 0 || atks.length > defs.length || (onlyKing && ['f7', 'f2'].includes(s));
    });
    if(targets.length >= 2 && targets.some(s => !beforeHits.has(s))) {
        const sorted = targets.sort((a, b) => VALUE[after.get(b).type] - VALUE[after.get(a).type]).slice(0, 2);
        // Check if one target is hit through a friendly battery partner (e.g. Qb3 behind Bc4 aiming at f7!).
        const directHits = new Set(attacksFrom(after, move.to));
        const batteryTarget = sorted.find(t => !directHits.has(t));
        const directTarget = sorted.find(t => directHits.has(t) && t !== batteryTarget);
        if(batteryTarget && directTarget) {
            const partner = attacksFrom(after, move.to).find(s => after.get(s)?.color === mover && 'qrb'.includes(after.get(s).type) && attacksFrom(after, s).includes(batteryTarget));
            if(partner) {
                return {
                    text: `creates a double attack: it teams up with ${pieceLabel(mover, after.get(partner).type, partner, me)} in a battery on ${pieceLabel(opp, after.get(batteryTarget).type, batteryTarget, me)} (so ${ownerOf(mover, me)} ${NAMES[after.get(partner).type]} can take ${batteryTarget} backed up by ${ownerOf(mover, me)} ${NAMES[move.piece]} on ${move.to}) while hitting ${pieceLabel(opp, after.get(directTarget).type, directTarget, me)} at the same time`,
                    squares: [move.to, partner, batteryTarget, directTarget]
                };
            }
        }
        return {
            text: `creates a double attack on ${pieceLabel(opp, after.get(sorted[0]).type, sorted[0], me)} and ${pieceLabel(opp, after.get(sorted[1]).type, sorted[1], me)} at the same time`,
            squares: [move.to, ...sorted]
        };
    }
    return null;
}

// Detects an enemy piece that is trapped (attacked and has 0 safe non-losing escape moves).
export function trappedPieceReason(after, move, me) {
    const mover = move.color, opp = other(mover);
    const candidates = attacksFrom(after, move.to).filter(s => after.get(s)?.color === opp && VALUE[after.get(s).type] >= 3);
    for(const s of candidates) {
        const p = after.get(s);
        // Only check if attacked by something cheaper or undefended.
        const atks = attackersOf(after, s, mover);
        const defs = attackersOf(after, s, opp);
        if(!atks.some(a => VALUE[after.get(a).type] < VALUE[p.type]) && defs.length > 0) continue;
        const oppTurn = after.fen().replace(/ [wb] /, ` ${opp} `);
        let sim;
        try { sim = new Chess(oppTurn); } catch { continue; }
        const escapes = sim.moves({ square: s, verbose: true }).filter(m => {
            const next = new Chess(oppTurn);
            next.move(m);
            const takers = attackersOf(next, m.to, mover);
            if(!takers.length) return true;
            if(m.captured && VALUE[m.captured] >= VALUE[p.type]) return true;
            const guards = attackersOf(next, m.to, opp);
            return guards.length > 0 && !takers.some(a => VALUE[next.get(a).type] < VALUE[p.type]);
        });
        if(escapes.length === 0) {
            return {
                text: `traps ${pieceLabel(opp, p.type, s, me)} with no safe escape squares`,
                squares: [move.to, s]
            };
        }
    }
    return null;
}

// Detects routine recapture context AND compares recapture choices (e.g. Qxf3 vs gxf3 avoiding doubled pawns!).
function recaptureStory({ fen, beforeFen, me, bestMoves, playedSan }) {
    if(!beforeFen || playedSan) return null;
    const last = gamePlies([beforeFen], fen).at(-1);
    if(!last || !last.captured || last.color === me) return null;
    const best = bestMoves?.[0] ? playUci(fen, bestMoves[0]) : null;
    if(!best || best.move.to !== last.to || !best.move.captured) return null;

    const board = new Chess(fen);
    const allRecaptures = board.moves({ verbose: true }).filter(m => m.to === last.to && m.captured);
    const bestSan = `${me === 'b' ? '...' : ''}${best.move.san}`;
    const pieceWord = NAMES[last.captured];
    const sqName = last.to;

    let whyBetter = '';
    if(allRecaptures.length >= 2) {
        const pawnRecap = allRecaptures.find(m => m.piece === 'p' && m.san !== best.move.san);
        const kingSide = 'fgh'.includes(sqName[0]);
        if(best.move.piece !== 'p' && pawnRecap) {
            // Check if pawnRecap would double pawns on sqName's file!
            const pSim = playUci(fen, pawnRecap.from + pawnRecap.to);
            const doubled = pSim && allSquares().filter(s => pSim.chess.get(s)?.type === 'p' && pSim.chess.get(s).color === me && s[0] === sqName[0]).length >= 2;
            if(doubled) {
                whyBetter = ` Taking back with ${bestSan} instead of ${pawnRecap.san} keeps your ${kingSide ? 'kingside ' : ''}pawn structure intact instead of doubling pawns on the ${sqName[0]}-file.`;
            }
        } else if(best.move.piece === 'p') {
            const hitsAfter = attacksFrom(best.chess, sqName).filter(s => best.chess.get(s)?.color === other(me) && best.chess.get(s).type !== 'k');
            if(hitsAfter.length) {
                whyBetter = ` Taking back with the pawn (${bestSan}) keeps a strong central pawn presence and immediately hits ${pieceLabel(other(me), best.chess.get(hitsAfter[0]).type, hitsAfter[0], me)}.`;
            }
        } else if(best.move.piece === 'n' && allRecaptures.some(m => m.piece === 'q')) {
            whyBetter = ` Taking back with the knight (${bestSan}) keeps your queen safe and brings the knight to an active square.`;
        }
    }
    return `They just took your ${pieceWord} on ${sqName}, so ${bestSan} is a routine recapture, not an emergency.${whyBetter}`;
}

// Detects intentional bait / poisoned pawn — BOTH after playing a Good/Best move (e.g. 5.O-O in ruy:9)
// AND when recommending one (e.g. 5.O-O in ruy:8 where e4 looks hanging, ...Nxe4, Re1!).
function poisonedBaitStory({ fen, me, playedSan, moveGrade, bestMoves }) {
    if(!bestMoves?.length) return null;
    // Case A: Player's turn — recommended move (e.g. O-O) leaves a pawn/piece undefended, opponent takes, we strike back!
    if(!playedSan && fen.split(' ')[1] === me && bestMoves.length >= 3) {
        const myMove = playUci(fen, bestMoves[0]);
        const oppTake = myMove ? playUci(myMove.chess.fen(), bestMoves[1]) : null;
        const myCounter = oppTake ? playUci(oppTake.chess.fen(), bestMoves[2]) : null;
        if(myMove && oppTake?.move.captured && myCounter && !myMove.move.captured) {
            const capturedSq = oppTake.move.to;
            if(attackersOf(myMove.chess, capturedSq, me).length === 0) {
                const mySan = `${me === 'b' ? '...' : ''}${myMove.move.san}`;
                const oppSan = `${other(me) === 'b' ? '...' : ''}${oppTake.move.san}`;
                const counterSan = `${me === 'b' ? '...' : ''}${myCounter.move.san}`;
                const why = myCounter.move.piece === 'r' && myCounter.move.to[0] === capturedSq[0]
                    ? `swings your rook to the ${capturedSq[0]}-file to chase their ${NAMES[oppTake.move.piece]} and win the material back with a lead in development`
                    : `strikes back right away for a strong initiative`;
                return `${mySan} looks like it leaves your ${NAMES[oppTake.move.captured]} on ${capturedSq} undefended, but it's intentional bait. If they grab it with ${oppSan}, ${counterSan} ${why}.`;
            }
        }
        return null;
    }
    if(!playedSan || isBadGrade(moveGrade)) return null;
    const oppReply = playUci(fen, bestMoves[0]);
    if(!oppReply || !oppReply.move.captured || oppReply.move.color === me) return null;
    const capturedSq = oppReply.move.to;
    const beforeBoard = new Chess(fen);
    const defs = attackersOf(beforeBoard, capturedSq, me);
    if(defs.length > 0) return null; // Not undefended, so not a bait!
    // The player's move was Good/Best (or not bad), yet left capturedSq undefended and opponent's top move takes it.
    const counter = bestMoves[1] ? playUci(oppReply.chess.fen(), bestMoves[1]) : null;
    const oppSan = `${oppReply.move.color === 'b' ? '...' : ''}${oppReply.move.san}`;
    const counterSan = counter ? `${me === 'b' ? '...' : ''}${counter.move.san}` : '';
    const counterReason = counter
        ? (counter.move.piece === 'r' && counter.move.to[0] === capturedSq[0]
            ? `swings your rook to the ${allSquares().some(s => oppReply.chess.get(s)?.type === 'p' && s[0] === capturedSq[0]) ? 'half-open' : 'open'} ${capturedSq[0]}-file to chase their ${NAMES[oppReply.move.piece]} and win the material back with a lead in development`
            : counter.chess.in_check()
                ? `hits them with check right away, turning their grab into a trap`
                : `strikes back immediately to seize the initiative`)
        : 'keeps full compensation and initiative';
    if(isGoodGrade(moveGrade) || !moveGrade) {
        return `${playedSan} is intentional bait, not a blunder even though your ${NAMES[oppReply.move.captured]} on ${capturedSq} looks undefended. If they take it with ${oppSan}, ${counterSan ? `${counterSan} ` : 'you '}${counterReason}.`;
    }
    return null;
}

// Detects the #1 beginner question on a sacrifice ("Wait, can't they just take my piece?").
function sacrificePunchlineStory({ fen, me, playedSan, bestMoves, nameMoves }) {
    if(!nameMoves || !bestMoves?.length) return null;
    const turn = fen.split(' ')[1];
    const opp = other(me);
    // Case 1: Right after player played a sacrifice (e.g. Nxf7 on Fried Liver, 10.Nxb5!! in Opera Game)
    if(playedSan && turn === opp) {
        if(bestMoves.length >= 2) {
            const oppTake = playUci(fen, bestMoves[0]);
            const myPunch = oppTake ? playUci(oppTake.chess.fen(), bestMoves[1]) : null;
            if(oppTake?.move.captured && myPunch && VALUE[oppTake.move.captured] >= 3) {
                const oppSan = `${opp === 'b' ? '...' : ''}${oppTake.move.san}`;
                const punchSan = `${me === 'b' ? '...' : ''}${myPunch.move.san}`;
                const hits = attacksFrom(myPunch.chess, myPunch.move.to).filter(s => myPunch.chess.get(s)?.color === opp && VALUE[myPunch.chess.get(s).type] >= 3);
                if(myPunch.chess.in_check() && hits.length) {
                    return `Beginner's #1 question ("can't they just take it?"): if they take with ${oppSan}, your follow-up is ${punchSan} — checking their king AND attacking ${pieceLabel(opp, myPunch.chess.get(hits[0]).type, hits[0], me)} at the same time!`;
                }
                if(myPunch.chess.in_check() && myPunch.move.captured) {
                    return `Beginner's #1 question ("can't they just take your ${NAMES[oppTake.move.captured]}?"): if they take with ${oppSan}, you slam ${punchSan} with check right against their king, ripping lines open with a huge attack!`;
                }
                if(myPunch.move.captured && VALUE[myPunch.move.captured] >= 5) {
                    return `Beginner's #1 question ("can't they just take it?"): if they recapture with ${oppSan}, ${punchSan} grabs ${pieceLabel(opp, myPunch.move.captured, myPunch.move.to, me)} right after!`;
                }
            }
        }
        // Case 1b: En-prise piece sacrifice (e.g. 10.Nxb5!!) even when engine prefers declining it — check pawn capture + check recapture!
        const toSq = playedSan.match(/([a-h][1-8])(?:=[QRBN])?[+#]?$/)?.[1];
        const board = new Chess(fen);
        const landing = toSq && board.get(toSq);
        if(landing && landing.color === me && VALUE[landing.type] >= 3) {
            const pawnCap = board.moves({ verbose: true }).find(m => m.to === toSq && m.captured && VALUE[m.piece] < VALUE[landing.type]);
            if(pawnCap) {
                const afterCap = playUci(fen, pawnCap.from + pawnCap.to);
                const checkRecap = afterCap && afterCap.chess.moves({ verbose: true }).find(m => {
                    if(m.to !== toSq || !m.captured) return false;
                    const s = new Chess(afterCap.chess.fen()); s.move(m); return s.in_check();
                });
                if(checkRecap) {
                    const oppSan = `${opp === 'b' ? '...' : ''}${pawnCap.san}`;
                    const punchSan = `${me === 'b' ? '...' : ''}${checkRecap.san}`;
                    return `Sacrifice punchline (answer "why isn't ${playedSan} losing your ${NAMES[landing.type]}?"): if they take with ${oppSan}, you slam ${punchSan} with check right against their king, keeping the attack raging!`;
                }
            }
        }
    }
    // Case 2: Player's turn to play a sacrifice (e.g. Nxf7 in g03, Rxd7 in g06/opera:24, Bxf7+ in opera:14)
    if(!playedSan && turn === me && bestMoves.length >= 3) {
        const mySac = playUci(fen, bestMoves[0]);
        const oppTake = mySac ? playUci(mySac.chess.fen(), bestMoves[1]) : null;
        const myPunch = oppTake ? playUci(oppTake.chess.fen(), bestMoves[2]) : null;
        if(!mySac || !oppTake?.move.captured || oppTake.move.to !== mySac.move.to || !myPunch) return null;
        if(VALUE[mySac.move.piece] < 3) return null;
        const sacSan = `${me === 'b' ? '...' : ''}${mySac.move.san}`;
        const oppSan = `${opp === 'b' ? '...' : ''}${oppTake.move.san}`;
        const punchSan = `${me === 'b' ? '...' : ''}${myPunch.move.san}`;
        const hits = attacksFrom(myPunch.chess, myPunch.move.to).filter(s => myPunch.chess.get(s)?.color === opp && VALUE[myPunch.chess.get(s).type] >= 3);
        if(myPunch.chess.in_check() && hits.length) {
            const hitSq = hits[0], hitDefs = attackersOf(myPunch.chess, hitSq, opp).length;
            const note = hitDefs > 0
                ? `, checking their king and piling up on ${pieceLabel(opp, myPunch.chess.get(hitSq).type, hitSq, me)} with a strong attack`
                : `, checking their king and attacking ${pieceLabel(opp, myPunch.chess.get(hitSq).type, hitSq, me)} at the same time`;
            return `After ${sacSan}, if they take back with ${oppSan}, you play ${punchSan}${note}.`;
        }
        if(myPunch.move.captured && VALUE[myPunch.move.captured] >= 5) {
            return `After ${sacSan}, if they recapture with ${oppSan}, ${punchSan} wins ${pieceLabel(opp, myPunch.move.captured, myPunch.move.to, me)}.`;
        }
        if(myPunch.move.captured && hits.length >= 2) {
            return `After ${sacSan}, if they take with ${oppSan}, ${punchSan} grabs ${pieceLabel(opp, myPunch.move.captured, myPunch.move.to, me)} and hits ${pieceLabel(opp, myPunch.chess.get(hits[0]).type, hits[0], me)} and ${pieceLabel(opp, myPunch.chess.get(hits[1]).type, hits[1], me)} at once.`;
        }
        // Also catch discovered attacks after a check sacrifice (e.g. Bxh7+ Kxh7 Qxd5!! where myPunch captures a queen/rook on a DIFFERENT square!)
        if(mySac.chess.in_check() && myPunch.move.captured && VALUE[myPunch.move.captured] >= 3) {
            return `After ${sacSan}, if they take with ${oppSan}, ${punchSan} wins ${pieceLabel(opp, myPunch.move.captured, myPunch.move.to, me)} right away.`;
        }
    }
    return null;
}

// Compact strategic backdrop (development lead + uncastled king, overloaded defenders, passed pawns)
// derived from board geometry and strategy.js for readable positional summaries.
function strategicBackdrop(fen, me) {
    const opp = other(me);
    const board = new Chess(fen);
    const moveNum = Number(fen.split(' ')[5]) || 1;
    const lines = [];

    // 1. King stuck in the center + development lag (classic Opera / tactical opening theme)
    if(moveNum >= 6 && moveNum <= 18) {
        const oppKing = allSquares().find(s => board.get(s)?.color === opp && board.get(s).type === 'k');
        const myKing = allSquares().find(s => board.get(s)?.color === me && board.get(s).type === 'k');
        const oppHasQueen = allSquares().some(s => board.get(s)?.color === opp && board.get(s).type === 'q');
        const oppIdle = Object.entries(HOME[opp]).filter(([s, t]) => board.get(s)?.color === opp && board.get(s).type === t).length;
        const myIdle = Object.entries(HOME[me]).filter(([s, t]) => board.get(s)?.color === me && board.get(s).type === t).length;
        const oppUncastled = oppKing && ['d', 'e'].includes(oppKing[0]) && relRank(oppKing, opp) === 1;
        const myCastled = myKing && ['a', 'b', 'c', 'g', 'h'].includes(myKing[0]) && relRank(myKing, me) === 1;
        if(oppUncastled && oppHasQueen && (myCastled || oppIdle >= myIdle + 2) && oppIdle >= 2) {
            lines.push(`Big picture: their king is still stuck in the center on ${oppKing} with ${oppIdle} minor pieces still sitting at home — opening lines and attacking with tempo punishes that hard.`);
        }
    }

    // 2. Overloaded / tied-down enemy defender from strategy.js
    try {
        const prof = strategicProfile({ id: 'live', fen }, me);
        const oppDuties = prof.colors[opp].defensiveDuties.rows;
        const byDefender = new Map();
        for(const row of oppDuties) {
            if(row.kind !== 'geometric-guard') continue;
            const sqDef = row.piece.square;
            if(!byDefender.has(sqDef)) byDefender.set(sqDef, []);
            byDefender.get(sqDef).push(row.target.square);
        }
        for(const [defSq, targets] of byDefender) {
            const unique = [...new Set(targets)];
            if(unique.length >= 2) {
                const dp = board.get(defSq);
                if(dp) {
                    lines.push(`Big picture: ${pieceLabel(opp, dp.type, defSq, me)} is overloaded — it's trying to defend both ${unique[0]} and ${unique[1]} at the same time.`);
                    break;
                }
            }
        }
    } catch {}

    return lines.slice(0, 1);
}

// Explains WHY a 1-move checkmate is actually mate (who backs up the mating square so the king can't take back!).
export function mateExplanation(fen, san, me) {
    if(!fen || !san) return '';
    try {
        const board = new Chess(fen);
        const move = board.move(san.replace(/[+#]$/, ''));
        if(!move || !board.in_checkmate()) return '';
        const attackerColor = move.color;
        const guards = attackersOf(board, move.to, attackerColor).filter(s => s !== move.to);
        const guardText = guards.length
            ? `${andList(guards.map(s => pieceLabel(attackerColor, board.get(s).type, s, me)))} guards ${move.to} so ${ownerOf(other(attackerColor), me)} king can't take back`
            : `${ownerOf(other(attackerColor), me)} king is trapped on the back rank with no legal escape squares`;
        return `Why ${move.san} is checkmate: ${guardText}, and ${ownerOf(other(attackerColor), me)} king has nowhere to escape.`;
    } catch { return ''; }
}

// Finds the opponent's strongest immediate 1-move tactical threat (checkmate, fork, or free capture) on a null-move board
// so open threat questions ("What should I watch out for?") always deliver the instant "OH!" punchline.
export function immediateThreatHint(fen, me) {
    if(!fen) return '';
    const opp = other(me);
    const oppFen = fen.replace(/ [wb] /, ` ${opp} `).replace(/ \S+ (\d+ \d+)$/, ' - $1');
    let board;
    try { board = new Chess(oppFen); } catch { return ''; }
    let best = null;
    for(const move of board.moves({ verbose: true })) {
        const sim = new Chess(oppFen);
        sim.move(move);
        if(sim.in_checkmate()) return `Immediate danger: watch out for ${move.san} — that's checkmate!`;
        const hits = attacksFrom(sim, move.to).filter(s => sim.get(s)?.color === me && VALUE[sim.get(s).type] >= 3);
        const guards = attackersOf(sim, move.to, opp).filter(s => s !== move.to);
        if(hits.length >= 2) {
            // Never report a blundered fork onto a pawn/cheaper-defended square as a threat (e.g. Nd5 into c6/e6 pawns)!
            const landingLoss = new CaptureExchange(sim.fen()).captureLoss(move.to) ?? 0;
            if(landingLoss > 0 && !sim.in_check()) continue;
            const score = hits.reduce((a, s) => a + VALUE[sim.get(s).type], 0) + (guards.length ? 3 : 0);
            if(!best || score > best.score) {
                const backup = guards.length ? ` (backed up by ${pieceLabel(opp, sim.get(guards[0]).type, guards[0], me)})` : '';
                best = { score, text: `Immediate danger: watch out for ${move.san}${backup} — it forks ${andList(hits.slice(0, 2).map(s => pieceLabel(me, sim.get(s).type, s, me)))}!` };
            }
        }
    }
    return best?.text || '';
}

// Detects 1-to-3-move forced checkmate sequences (e.g. Legal's Mate, back-rank mates, queen+bishop mates).
function forcedMateStory({ fen, me, bestMoves, nameMoves }) {
    if(!fen || fen.split(' ')[1] !== me) return null;
    const board = new Chess(fen);
    const opp = other(me);
    const oppKing = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === opp);
    // 1. Check immediate 1-move checkmate even if bestMoves is empty.
    const m1 = board.moves({ verbose: true }).find(mv => {
        const sim = new Chess(fen); sim.move(mv); return sim.in_checkmate();
    });
    if(m1) {
        if(!nameMoves) return `Forced checkmate right now: look closely at ${ownerOf(opp, me)} trapped king on ${oppKing || 'the board'} and how your pieces combine on ${m1.to}.`;
        return mateExplanation(fen, m1.san, me);
    }
    // 2. Check 2-to-3-move forced mate in bestMoves (up to 5 plies).
    if(!bestMoves?.length) return null;
    const sim = new Chess(fen);
    const played = [];
    for(const uci of bestMoves.slice(0, 5)) {
        if(!uci || uci.length < 4) break;
        let mv;
        try { mv = sim.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
        if(!mv) break;
        played.push(mv);
        if(sim.in_checkmate() && mv.color === me) {
            if(!nameMoves) {
                return `Forced checkmate pattern: ${ownerOf(opp, me)} king on ${oppKing || 'the board'} is boxed in — look for a forcing check that strips away its last escape squares.`;
            }
            const label = m => `${m.color === 'b' ? '...' : ''}${m.san}`;
            if(played.length === 3) {
                return `Forced checkmate in two: ${label(played[0])} forces ${label(played[1])}, and then ${label(played[2])} is checkmate against their trapped king!`;
            }
            if(played.length === 5) {
                return `Forced checkmate sequence: start with ${label(played[0])} to drag their king into a mating net ending with ${label(played[4])}!`;
            }
        }
    }
    return null;
}

// Detects key endgame stories: passed pawn races, promotion threats, king activity, and cutting off the enemy king.
function endgameStory({ fen, me, bestMoves, nameMoves }) {
    const board = new Chess(fen);
    const pieces = allSquares().filter(s => board.get(s));
    if(pieces.length > 12) return null;
    const opp = other(me);
    const isPassed = (sqP, color) => {
        const enemy = other(color);
        const dir = color === 'w' ? 1 : -1;
        return !allSquares().some(s => board.get(s)?.type === 'p' && board.get(s).color === enemy
            && Math.abs(s.charCodeAt(0) - sqP.charCodeAt(0)) <= 1
            && (Number(s[1]) - Number(sqP[1])) * dir > 0);
    };
    const myPassed = pieces.filter(s => board.get(s)?.type === 'p' && board.get(s).color === me && isPassed(s, me))
        .sort((a, b) => relRank(b, me) - relRank(a, me));
    const oppPassed = pieces.filter(s => board.get(s)?.type === 'p' && board.get(s).color === opp && isPassed(s, opp))
        .sort((a, b) => relRank(b, opp) - relRank(a, opp));

    if(oppPassed.length && relRank(oppPassed[0], opp) >= 6) {
        const pSq = oppPassed[0], promoSq = pSq[0] + (opp === 'w' ? '8' : '1');
        const topFrom = (bestMoves?.[0] || '').slice(0, 2);
        const topIsRook = topFrom && board.get(topFrom)?.type === 'r';
        return topIsRook
            ? `Their passed pawn on ${pSq} is close to queening on ${promoSq}. Keep checking from behind with your rook so their king cannot shelter it.`
            : `Their passed pawn on ${pSq} is close to queening on ${promoSq}. Stopping it is the top priority.`;
    }
    if(myPassed.length && relRank(myPassed[0], me) >= 5) {
        const pSq = myPassed[0], promoSq = pSq[0] + (me === 'w' ? '8' : '1');
        const blockedByOwnKing = board.get(promoSq)?.color === me && board.get(promoSq)?.type === 'k';
        return blockedByOwnKing
            ? `Your passed pawn on ${pSq} is one step from ${promoSq}, waiting for your king on ${promoSq} to step aside. Keep it defended while clearing the way.`
            : `Your passed pawn on ${pSq} is your main asset heading for ${promoSq}. Use your king and pieces to escort it forward.`;
    }
    if(bestMoves?.[0] && fen.split(' ')[1] === me && nameMoves) {
        const first = playUci(fen, bestMoves[0]);
        if(first?.move.piece === 'k') {
            return `Endgame rule: your king is a fighting piece now — bringing it forward with ${me === 'b' ? '...' : ''}${first.move.san} takes key squares and activates your strongest endgame asset.`;
        }
        if(first?.move.piece === 'r') {
            const oppK = pieces.find(s => board.get(s)?.type === 'k' && board.get(s).color === opp);
            if(oppK && Math.abs(first.move.to.charCodeAt(0) - oppK.charCodeAt(0)) === 1 && !allSquares().some(s => s[0] === first.move.to[0] && s !== first.move.to && first.chess.get(s))) {
                return `Endgame technique: ${me === 'b' ? '...' : ''}${first.move.san} cuts off their king on ${oppK} along the ${first.move.to[0]}-file so it can't step across.`;
            }
        }
    }
    return null;
}

// Detects true knight outposts (supported by own pawn, no enemy pawn on adjacent files can kick it).
function outpostStory({ fen, me, bestMoves, nameMoves }) {
    if(!bestMoves?.[0] || fen.split(' ')[1] !== me) return null;
    const first = playUci(fen, bestMoves[0]);
    if(!first || first.move.piece !== 'n') return null;
    const to = first.move.to, opp = other(me);
    if(relRank(to, me) < 5 || relRank(to, me) > 6) return null;
    const ownPawnGuard = attackersOf(first.chess, to, me).some(s => first.chess.get(s)?.type === 'p');
    if(!ownPawnGuard) return null;
    const dir = me === 'w' ? 1 : -1;
    const canEnemyPawnKick = allSquares().some(s => first.chess.get(s)?.type === 'p' && first.chess.get(s).color === opp
        && Math.abs(s.charCodeAt(0) - to.charCodeAt(0)) === 1
        && (Number(s[1]) - Number(to[1])) * dir > 0);
    if(canEnemyPawnKick) return null;
    const san = `${me === 'b' ? '...' : ''}${first.move.san}`;
    return nameMoves
        ? `Outpost idea: ${san} plants your knight on a permanent outpost on ${to} — backed up by a pawn and impossible for their pawns to kick away.`
        : `Outpost idea: look at ${to} — a permanent outpost square where a knight can sit supported by a pawn with no enemy pawns able to chase it off.`;
}

// Generates a concrete, 100% move-free conceptual hint (zero legal move names!) for Hide-Moves mode and fallback safety.
export function hideMovesHintStory({ fen, playerColor = 'w', bestMoves = [] } = {}) {
    if(!fen) return '';
    const me = playerColor === 'b' ? 'b' : 'w', opp = other(me);
    const board = new Chess(fen);
    const oppKing = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === opp);
    const myKing = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === me);

    if(board.in_check()) {
        return `Your king on ${myKing} is in check, so focus on the cleanest way to answer the check without leaving a piece undefended.`;
    }
    // Check opponent loose pieces first — use ACTUAL legal captures so an absolutely pinned pawn (e.g. g2 pinned to Kg1) isn't counted as attacking!
    const myTurnFen = fen.replace(/ [wb] /, ` ${me} `).replace(/ \S+ (\d+ \d+)$/, ' - $1');
    let myLegalCaps = [];
    try { myLegalCaps = new Chess(myTurnFen).moves({ verbose: true }).filter(m => m.captured); } catch {}
    const enemyLoose = allSquares().filter(s => {
        const p = board.get(s);
        if(!p || p.color !== opp || p.type === 'k') return false;
        const legalAtks = myLegalCaps.filter(m => m.to === s);
        if(!legalAtks.length) return false;
        const defs = attackersOf(board, s, opp);
        return defs.length === 0 || legalAtks.some(m => VALUE[m.piece] < VALUE[p.type]);
    }).sort((a, b) => VALUE[board.get(b).type] - VALUE[board.get(a).type]);
    if(enemyLoose.length) {
        const sqT = enemyLoose[0];
        return `Look closely at ${pieceLabel(opp, board.get(sqT).type, sqT, me)} — it is under pressure and short on defenders.`;
    }
    // Check own loose pieces under legal attack.
    const oppTurnFen = fen.replace(/ [wb] /, ` ${opp} `).replace(/ \S+ (\d+ \d+)$/, ' - $1');
    let oppLegalCaps = [];
    try { oppLegalCaps = new Chess(oppTurnFen).moves({ verbose: true }).filter(m => m.captured); } catch {}
    const myLoose = allSquares().filter(s => {
        const p = board.get(s);
        if(!p || p.color !== me || p.type === 'k') return false;
        const legalAtks = oppLegalCaps.filter(m => m.to === s);
        if(!legalAtks.length) return false;
        const defs = attackersOf(board, s, me);
        return defs.length === 0 || legalAtks.some(m => VALUE[m.piece] < VALUE[p.type]);
    }).sort((a, b) => VALUE[board.get(b).type] - VALUE[board.get(a).type]);
    if(myLoose.length) {
        const sqT = myLoose[0];
        return `Check on ${pieceLabel(me, board.get(sqT).type, sqT, me)} right away — it is currently under attack and needs protection or a safer spot.`;
    }
    // Check best move's target square / motif without naming the move.
    if(bestMoves?.[0] && board.turn() === me) {
        const first = playUci(fen, bestMoves[0]);
        if(first?.chess.in_check()) {
            return `Look closely at ${ownerOf(opp, me)} king on ${oppKing} — there is a forcing check available here.`;
        }
        if(first?.move.captured) {
            return `Take a close look at ${pieceLabel(opp, first.move.captured, first.move.to, me)} and count the attackers and defenders on that square.`;
        }
    }
    // Fallback to strategic backdrop or king safety / piece activity.
    const backdrop = strategicBackdrop(fen, me)[0];
    if(backdrop) return backdrop.replace(/^Big picture:\s*/i, '');
    const myIdle = Object.entries(HOME[me]).find(([s, t]) => board.get(s)?.color === me && board.get(s).type === t);
    if(myIdle) return `Your ${NAMES[myIdle[1]]} on ${myIdle[0]} is still sitting on its starting square, so bringing your pieces into the game is the main priority.`;
    return `Look at the king positions (${myKing} and ${oppKing}) and which of your pieces is doing the least right now.`;
}

/**
 * Returns 0-2 crisp, 100% board-verified human chess story lines for factThought / questionThought.
 * Never invents unverified lines; strictly respects hideMoves.
 */
export function positionStory({ fen, beforeFen = '', playerColor = 'w', playedSan = '', moveGrade = '', bestMoves = [], hideMoves = false, elo = 1000 } = {}) {
    if(!fen) return [];
    const me = playerColor === 'b' ? 'b' : 'w';
    const nameMoves = !hideMoves;
    const out = [];

    const mate = forcedMateStory({ fen, me, bestMoves, nameMoves });
    if(mate) out.push(mate);

    // Run God-tier BinProp + PINDEF + 2-3 ply PV Coaching Director!
    // Skip consolation positional patterns right after a player blunder (focus on the blunder itself).
    const playerBlundered = Boolean(playedSan) && isBadGrade(moveGrade);
    const blueprint = playerBlundered ? null : directCoaching({ fen, beforeFen, playerColor: me, bestMoves, playedSan, moveGrade, hideMoves, elo });
    const dirLines = blueprint ? directorThoughtLines(blueprint, { hideMoves }) : [];
    const trapLines = dirLines.filter(l => l.startsWith('Avoid '));
    const tacticalDir = dirLines.find(l => !l.startsWith('Avoid ') && blueprint?.primary && !blueprint.primary.motif.startsWith('BINPROP_'));
    const positionalDir = dirLines.find(l => !l.startsWith('Avoid ') && blueprint?.primary?.motif?.startsWith('BINPROP_'));

    // Trap warnings ALWAYS get priority so the LLM never recommends a tempting blunder (e.g. ...Qxe3??).
    for(const tw of trapLines.slice(0, 1)) out.push(tw);
    // Check evasion reality check (e.g. Rxc8+ allows ...Bf8, Qc6+ allows Qf3) so Pena never falsely says "no escape"!
    if(!hideMoves && bestMoves?.[0] && !playerBlundered && !mate) {
        const evasion = checkEvasionFact(fen, bestMoves[0], me);
        if(evasion) out.push(evasion);
    }
    // High-priority tactical blueprints (PINDEF, ZWISCHENZUG, SKEWER, DEFLECT, REMOVE_DEF) take the lead spot!
    if(tacticalDir && !mate) out.push(tacticalDir);

    const recap = recaptureStory({ fen, beforeFen, me, bestMoves, playedSan });
    if(recap && nameMoves) out.push(recap);

    const bait = poisonedBaitStory({ fen, me, playedSan, moveGrade, bestMoves });
    if(bait && nameMoves) out.push(bait);

    const sac = sacrificePunchlineStory({ fen, me, playedSan, bestMoves, nameMoves });
    if(sac) out.push(sac);

    if(out.length < 3) {
        const eg = endgameStory({ fen, me, bestMoves, nameMoves });
        if(eg) out.push(eg);
    }

    if(out.length < 3) {
        const op = outpostStory({ fen, me, bestMoves, nameMoves });
        if(op) out.push(op);
    }

    if(out.length < 3 && positionalDir) {
        out.push(positionalDir);
    }

    if(out.length < 3) {
        for(const line of strategicBackdrop(fen, me)) {
            if(out.length < 3) out.push(line);
        }
    }

    if(hideMoves && !out.length) {
        const hint = hideMovesHintStory({ fen, playerColor: me, bestMoves });
        if(hint) out.push(hint);
    }
    return out.slice(0, trapLines.length ? 3 : 2);
}
