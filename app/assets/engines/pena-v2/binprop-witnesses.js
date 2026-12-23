// Concrete, named-square witness extractors and before/after flip detector built on top of BinProp (binprop-full.js).
// Turns the 30 sub-millisecond MIT-licensed BinProp boolean predicates + relative-pin expansion (PINDEF)
// into exact, human-readable, board-verified chess stories for the Coaching Director.
import { Chess } from '../libraries/chessjs/chess.js';
import { binPropValues, pcfBinPropMotifs } from './binprop-full.js';
import { effectiveDefenders, pinAwareSee, relativePins } from './binprop-chess.js';
import { NAMES, VALUE, allSquares, andList, attackersOf, attacksFrom } from './thought-questions.js';
import { withTurn } from './fen-utils.js';

const other = c => c === 'w' ? 'b' : 'w';
const relRank = (s, color) => color === 'w' ? Number(s[1]) : 9 - Number(s[1]);
const ownerOf = (color, me) => color === me ? 'your' : 'their';
const pieceAtLabel = (board, s, me) => {
    const p = board.get(s);
    return p ? `${ownerOf(p.color, me)} ${NAMES[p.type]} on ${s}` : s;
};

/**
 * Evaluates all 30 BinProp predicates for both sides in ~0.8 ms (cached thereafter).
 * Returns `{ mine: Set<codeName>, theirs: Set<codeName>, vectorMine, vectorTheirs }`.
 */
export function binPropSnapshot(fen, me = 'w') {
    const opp = other(me);
    const mine = new Set(), theirs = new Set();
    let vectorMine = null, vectorTheirs = null;
    try {
        vectorMine = binPropValues(fen, me);
        vectorTheirs = binPropValues(fen, opp);
        for(let i = 0; i < pcfBinPropMotifs.length; i++) {
            const code = pcfBinPropMotifs[i].code;
            if(vectorMine[i]) mine.add(code);
            if(vectorTheirs[i]) theirs.add(code);
        }
    } catch {}
    return { mine, theirs, vectorMine, vectorTheirs };
}

/**
 * Computes exact BinProp predicate flips between `beforeFen` and `fen`.
 * Reveals structurally and tactically what the last move actually changed on the board.
 */
export function binPropFlips(beforeFen, fen, me = 'w') {
    if(!beforeFen || !fen) return { gainedMine: [], lostMine: [], gainedTheirs: [], lostTheirs: [] };
    const before = binPropSnapshot(beforeFen, me);
    const now = binPropSnapshot(fen, me);
    const diff = (a, b) => [...b].filter(code => !a.has(code));
    return {
        gainedMine: diff(before.mine, now.mine),
        lostMine: diff(now.mine, before.mine),
        gainedTheirs: diff(before.theirs, now.theirs),
        lostTheirs: diff(now.theirs, before.theirs)
    };
}

/**
 * PINDEF — BinProp Expansion Predicate #1: Pinned / Fake Defender Detector.
 * Detects enemy squares that APPEAR defended, but whose defender is pinned (absolutely or relatively)
 * to a king or higher-value piece — e.g. Re8 pinning e3 to Qe2 so d4 has NO real defender and ...Nxd4! wins clean!
 */
export function pinnedDefenders(fen, defenderColor, { me = other(defenderColor) } = {}) {
    // Fast pre-check: if defenderColor has zero relative/absolute pins, no pinned defenders can exist!
    const pins = relativePins(fen, defenderColor);
    if(!pins.length) return [];
    const attackerColor = other(defenderColor);
    const board = new Chess(fen);
    const attackerTurnFen = withTurn(fen, attackerColor);
    let atkBoard;
    try { atkBoard = new Chess(attackerTurnFen); } catch { return []; }
    const legalCaps = atkBoard.moves({ verbose: true }).filter(m => m.captured);
    const results = [];

    for(const targetSq of allSquares()) {
        const target = board.get(targetSq);
        if(!target || target.color !== defenderColor || target.type === 'k') continue;
        const { real, pinnedOut } = effectiveDefenders(fen, targetSq, defenderColor);
        if(!pinnedOut.length) continue;

        // Find legal captures on targetSq by attackerColor that win material under pin-aware SEE!
        const caps = legalCaps
            .filter(m => m.to === targetSq)
            .map(m => ({ move: m, see: pinAwareSee(attackerTurnFen, m.from, m.to) }))
            .filter(c => c.see > 0)
            .sort((a, b) => b.see - a.see || VALUE[a.move.piece] - VALUE[b.move.piece]);
        if(!caps.length) continue;

        const bestCap = caps[0];
        const pin = pinnedOut[0];
        // Compute concrete 2-ply refutation if defender stubbornly recaptures with the pinned piece!
        let refutationOppSan = '', refutationMineSan = '', extraThreat = '';
        try {
            const sim1 = new Chess(attackerTurnFen);
            sim1.move(bestCap.move);
            // Does bestCap ALSO attack the piece behind the pin (e.g. ...Nxd4! hits Qe2 with tempo!)?
            if(attacksFrom(sim1, bestCap.move.to).includes(pin.behind)) {
                extraThreat = `hits ${ownerOf(defenderColor, me)} ${NAMES[pin.behindType]} on ${pin.behind} with tempo`;
            }
            const oppTakesWithPinned = sim1.moves({ verbose: true })
                .find(m => m.from === pin.defender && m.to === targetSq && m.captured);
            if(oppTakesWithPinned) {
                refutationOppSan = `${defenderColor === 'b' ? '...' : ''}${oppTakesWithPinned.san}`;
                const sim2 = new Chess(sim1.fen());
                sim2.move(oppTakesWithPinned);
                const pinnerTakesBehind = sim2.moves({ verbose: true })
                    .find(m => m.from === pin.pinner && m.to === pin.behind && m.captured);
                if(pinnerTakesBehind) {
                    refutationMineSan = `${attackerColor === 'b' ? '...' : ''}${pinnerTakesBehind.san}`;
                }
            }
        } catch {}

        const sanPrefix = attackerColor === 'b' ? '...' : '';
        results.push({
            code: 'PINDEF',
            priority: 95 + (extraThreat ? 3 : 0) + (pin.behindType === 'q' || pin.behindType === 'k' ? 2 : 0),
            target: targetSq,
            targetType: target.type,
            pinnedDefender: pin.defender,
            pinnedDefenderType: pin.defenderType,
            pinner: pin.pinner,
            pinnerType: pin.pinnerType,
            behind: pin.behind,
            behindType: pin.behindType,
            isAbsolute: pin.isAbsolute,
            realDefenders: real,
            moveUci: bestCap.move.from + bestCap.move.to + (bestCap.move.promotion || ''),
            moveSan: `${sanPrefix}${bestCap.move.san}`,
            attackerFrom: bestCap.move.from,
            attackerType: bestCap.move.piece,
            see: bestCap.see,
            refutationOppSan,
            refutationMineSan,
            extraThreat,
            squares: [bestCap.move.from, targetSq, pin.defender, pin.pinner, pin.behind]
        });
    }
    return results.sort((a, b) => b.priority - a.priority || b.see - a.see);
}

/**
 * Finds tempting blunders on pinned pieces — e.g. trying to capture the pinned piece itself (`...Qxe3??`)
 * when that square has real defenders and loses material (`SEE <= -2`), so Pena NEVER recommends it!
 */
export function pinnedPieceTraps(fen, attackerColor) {
    const defenderColor = other(attackerColor);
    const pins = relativePins(fen, defenderColor);
    if(!pins.length) return [];
    const turnFen = withTurn(fen, attackerColor);
    let board;
    try { board = new Chess(turnFen); } catch { return []; }
    const traps = [];
    for(const pin of pins) {
        const capsOnPinned = board.moves({ verbose: true })
            .filter(m => m.to === pin.pinned && m.captured);
        for(const mv of capsOnPinned) {
            const see = pinAwareSee(turnFen, mv.from, mv.to);
            if(see <= -2) {
                const defs = effectiveDefenders(fen, pin.pinned, defenderColor).real;
                const defPiece = defs[0] ? board.get(defs[0]) : null;
                traps.push({
                    moveUci: mv.from + mv.to,
                    moveSan: `${attackerColor === 'b' ? '...' : ''}${mv.san}`,
                    pieceType: mv.piece,
                    target: pin.pinned,
                    see,
                    refuterSq: defs[0] || '',
                    refuterType: defPiece?.type || '',
                    pin
                });
            }
        }
    }
    return traps.sort((a, b) => a.see - b.see);
}

// --- Named-square concrete witness extractors for active BinProp predicates ---

function xrayWitness(board, fen, me) {
    const opp = other(me);
    const pins = relativePins(fen, opp);
    if(!pins.length) return null;
    // Only emit XRAY when the pinned piece cannot simply capture the pinner AND actually shields a real target
    // (or is a real pinned defender of another square), so we never call a target like f7 a "fake defender"!
    const oppTurnFen = withTurn(fen, opp);
    let oppBoard = null;
    try { oppBoard = new Chess(oppTurnFen); } catch {}
    const valid = pins.filter(pin => {
        if(oppBoard && oppBoard.moves({ square: pin.pinned, verbose: true }).some(m => m.to === pin.pinner)) return false;
        // Does the pinned piece defend some other square of opp that me attacks?
        const guardedByPinned = attacksFrom(board, pin.pinned).some(t => {
            const tp = board.get(t);
            return tp && tp.color === opp && t !== pin.behind && attackersOf(board, t, me).length > 0;
        });
        return guardedByPinned;
    });
    if(!valid.length) return null;
    const best = valid.sort((a, b) => VALUE[b.behindType] - VALUE[a.behindType])[0];
    return {
        code: 'XRAY',
        priority: 72,
        pinnerSq: best.pinner,
        squares: [best.pinner, best.pinned, best.behind],
        seed: `${ownerOf(me, me)} ${NAMES[best.pinnerType]} on ${best.pinner} pins ${ownerOf(opp, me)} ${NAMES[best.pinnedType]} on ${best.pinned} to ${ownerOf(opp, me)} ${NAMES[best.behindType]} on ${best.behind}`,
        principle: 'that pinned piece cannot safely move off the line to defend other squares'
    };
}

function trapWitness(board, fen, me) {
    const opp = other(me);
    const oppFen = withTurn(fen, opp);
    let oppBoard;
    try { oppBoard = new Chess(oppFen); } catch { return null; }
    for(const s of allSquares()) {
        const p = board.get(s);
        if(!p || p.color !== opp || VALUE[p.type] < 3 || p.type === 'k') continue;
        const safeMoves = oppBoard.moves({ square: s, verbose: true }).filter(m => pinAwareSee(oppFen, m.from, m.to) >= 0);
        const underFire = attackersOf(board, s, me).length > 0;
        if(safeMoves.length === 0 && underFire) {
            return {
                code: 'TRAP',
                priority: 82,
                squares: [s],
                seed: `${pieceAtLabel(board, s, me)} is completely trapped with no safe escape square`,
                principle: 'when a piece runs out of safe retreats, keep the cage shut and win it cleanly'
            };
        }
        if(safeMoves.length <= 1 && relRank(s, opp) >= 5 && p.type !== 'r') {
            return {
                code: 'TRAP',
                priority: 64,
                squares: [s],
                seed: `${pieceAtLabel(board, s, me)} is cramped down to ${safeMoves.length === 0 ? 'zero safe squares' : `only ${safeMoves[0].to}`}`,
                principle: 'deeply pushed enemy pieces often run out of squares, so look for moves that cut off their last retreat'
            };
        }
    }
    return null;
}

function shelterWitness(board, me) {
    const opp = other(me);
    const oppSide = opp === 'w' ? 'White' : 'Black';
    const oppKing = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === opp);
    if(!oppKing) return null;
    const kf = oppKing.charCodeAt(0) - 97;
    const kr = Number(oppKing[1]);
    const homeRank = opp === 'w' ? 1 : 8;
    const shieldRank = opp === 'w' ? 2 : 7;
    if(kr !== homeRank) return null;
    const shieldFiles = [kf - 1, kf, kf + 1].filter(f => f >= 0 && f <= 7);
    // Only count shield squares that have NO pawn AND are actually empty (never call a square occupied by Be2 "open"!).
    const missing = shieldFiles
        .map(f => 'abcdefgh'[f] + shieldRank)
        .filter(sqS => !board.get(sqS));
    if(missing.length < 2) return null;
    return {
        code: 'SHEL',
        priority: 66,
        squares: [oppKing, ...missing.slice(0, 2)],
        seed: `their (${oppSide}'s) king on ${oppKing} is missing its pawn shield in front of it on ${andList(missing.slice(0, 2))}`,
        principle: 'an open king shelter invites direct attacks, so aim your heavy pieces toward those lines'
    };
}

function queenHarassWitness(board, me) {
    const opp = other(me);
    const oppQ = allSquares().find(s => board.get(s)?.type === 'q' && board.get(s).color === opp);
    if(!oppQ || relRank(oppQ, opp) < 4) return null;
    const myTurn = withTurn(board.fen(), me);
    let sim;
    try { sim = new Chess(myTurn); } catch { return null; }
    const harass = sim.moves({ verbose: true }).find(m => {
        if(!'nbp'.includes(m.piece)) return false;
        const s2 = new Chess(myTurn);
        s2.move(m);
        return attacksFrom(s2, m.to).includes(oppQ) && pinAwareSee(myTurn, m.from, m.to) >= 0;
    });
    if(!harass) return null;
    return {
        code: 'QH',
        priority: 68,
        squares: [oppQ, harass.from, harass.to],
        seed: `${pieceAtLabel(board, oppQ, me)} came out early and can be chased with tempo`,
        principle: 'chasing an exposed queen while developing your own pieces gives you free moves'
    };
}

function imbalanceWitness(board, me) {
    const opp = other(me);
    const count = (c, t) => allSquares().filter(s => board.get(s)?.color === c && board.get(s).type === t).length;
    const myB = count(me, 'b'), oppB = count(opp, 'b'), oppN = count(opp, 'n');
    const pawns = allSquares().filter(s => board.get(s)?.type === 'p').length;
    if(myB === 2 && oppB < 2 && pawns <= 12) {
        const bSqs = allSquares().filter(s => board.get(s)?.color === me && board.get(s).type === 'b');
        return {
            code: 'IMB',
            priority: 54,
            squares: bSqs,
            seed: `you hold the bishop pair (${bSqs.join(' and ')}) against ${oppB === 1 ? 'bishop and knight' : `${oppN} knights`}`,
            principle: 'with the bishop pair, open lines and diagonals so both bishops sweep across the whole board'
        };
    }
    return null;
}

function weakPawnWitness(board, me) {
    const opp = other(me);
    const oppPawns = allSquares().filter(s => board.get(s)?.color === opp && board.get(s).type === 'p');
    const isolated = oppPawns.filter(s => {
        const f = s.charCodeAt(0);
        return !oppPawns.some(o => Math.abs(o.charCodeAt(0) - f) === 1);
    }).sort((a, b) => relRank(b, opp) - relRank(a, opp));
    if(!isolated.length) return null;
    const target = isolated[0];
    const blockSq = target[0] + (Number(target[1]) + (opp === 'w' ? 1 : -1));
    return {
        code: 'WEAK',
        priority: 52,
        squares: [target, blockSq],
        seed: `${ownerOf(opp, me)} isolated pawn on ${target} has no neighbor pawns left to defend it`,
        principle: 'blockade an isolated pawn on the square right in front of it, then pile pieces onto it'
    };
}

function passedPawnWitness(board, me, bestMoves = []) {
    const opp = other(me);
    const isPassed = (s, color) => {
        const dir = color === 'w' ? 1 : -1;
        return !allSquares().some(o => board.get(o)?.type === 'p' && board.get(o).color === other(color)
            && Math.abs(o.charCodeAt(0) - s.charCodeAt(0)) <= 1
            && (Number(o[1]) - Number(s[1])) * dir > 0);
    };
    const mine = allSquares().filter(s => board.get(s)?.type === 'p' && board.get(s).color === me && isPassed(s, me))
        .sort((a, b) => relRank(b, me) - relRank(a, me));
    if(mine.length && relRank(mine[0], me) >= 5) {
        const sqP = mine[0], promo = sqP[0] + (me === 'w' ? '8' : '1');
        const blockedByOwnKing = board.get(promo)?.color === me && board.get(promo)?.type === 'k';
        return {
            code: 'PASS',
            priority: 70,
            squares: [sqP, promo],
            seed: blockedByOwnKing
                ? `your passed pawn on ${sqP} is one step from ${promo}, waiting for your king on ${promo} to step out of its way`
                : `your passed pawn on ${sqP} has a clear lane toward ${promo}`,
            principle: blockedByOwnKing
                ? 'keep the pawn safe while preparing to clear the promotion square for it'
                : 'support your passed pawn with your king and pieces so it can march forward'
        };
    }
    const theirs = allSquares().filter(s => board.get(s)?.type === 'p' && board.get(s).color === opp && isPassed(s, opp))
        .sort((a, b) => relRank(b, opp) - relRank(a, opp));
    if(theirs.length && relRank(theirs[0], opp) >= 6) {
        const sqP = theirs[0], promo = sqP[0] + (opp === 'w' ? '8' : '1');
        // Check if bestMoves[0] is a rook check from behind (Philidor technique) — never tell them to "blockade head-on"!
        const topFrom = (bestMoves?.[0] || '').slice(0, 2);
        const topIsRook = topFrom && board.get(topFrom)?.type === 'r';
        return {
            code: 'PASS',
            priority: 76,
            squares: [sqP, promo],
            seed: `${ownerOf(opp, me)} passed pawn on ${sqP} is racing toward ${promo}`,
            principle: topIsRook
                ? 'keep checking from behind with your rook so their king cannot shelter the pawn'
                : 'stop a dangerous passed pawn before it reaches the last two ranks'
        };
    }
    return null;
}

function kingActivityWitness(board, me) {
    const pieces = allSquares().filter(s => board.get(s));
    const hasQueens = pieces.some(s => board.get(s)?.type === 'q');
    if(hasQueens || pieces.length > 14) return null;
    const myK = pieces.find(s => board.get(s)?.type === 'k' && board.get(s).color === me);
    if(!myK) return null;
    if(relRank(myK, me) <= 2) {
        return {
            code: 'KACT',
            priority: 56,
            squares: [myK],
            seed: `with queens off, your king on ${myK} is still back on the edge instead of helping in the center`,
            principle: 'once queens leave the board, the king becomes an active fighter that belongs near the center'
        };
    }
    return null;
}

function devLagWitness(board, me) {
    const opp = other(me);
    const home = { w: { b1: 'n', g1: 'n', c1: 'b', f1: 'b' }, b: { b8: 'n', g8: 'n', c8: 'b', f8: 'b' } };
    const oppIdle = Object.entries(home[opp]).filter(([s, t]) => board.get(s)?.color === opp && board.get(s).type === t).map(([s]) => s);
    const myIdle = Object.entries(home[me]).filter(([s, t]) => board.get(s)?.color === me && board.get(s).type === t).map(([s]) => s);
    const oppK = allSquares().find(s => board.get(s)?.color === opp && board.get(s).type === 'k');
    if(oppIdle.length >= myIdle.length + 2 && oppK && ['d', 'e'].includes(oppK[0]) && relRank(oppK, opp) === 1) {
        return {
            code: 'LAG',
            priority: 62,
            squares: [oppK, ...oppIdle.slice(0, 2)],
            seed: `${ownerOf(opp, me)} king is still in the center on ${oppK} with ${oppIdle.length} minor pieces still on their home squares`,
            principle: 'when you lead in development against an uncastled king, open lines in the center before they catch up'
        };
    }
    // Never emit a generic "your bishop on c1 is still sitting on its starting square" distraction —
    // small models conflate that square with an engine move for a different piece (e.g. Bf1->d3)!
    return null;
}

function wedgeWitness(board, me) {
    const opp = other(me);
    const center = ['d4', 'e4', 'd5', 'e5', 'c5', 'f5', 'c4', 'f4'];
    const myWedge = center.find(s => board.get(s)?.color === me && board.get(s).type === 'p' && relRank(s, me) === 5);
    if(!myWedge) return null;
    return {
        code: 'WEDGE',
        priority: 48,
        squares: [myWedge],
        seed: `your pawn on ${myWedge} drives a wedge deep into ${ownerOf(opp, me)} half of the board`,
        principle: 'a central pawn wedge cramps the enemy pieces and gives you extra space to maneuver behind it'
    };
}

function kingZoneWitness(board, me) {
    const opp = other(me);
    const oppK = allSquares().find(s => board.get(s)?.color === opp && board.get(s).type === 'k');
    if(!oppK) return null;
    const kf = oppK.charCodeAt(0) - 97, kr = Number(oppK[1]);
    const zone = [];
    for(let df = -1; df <= 1; df++) for(let dr = -1; dr <= 1; dr++) {
        if(!df && !dr) continue;
        const f = kf + df, r = kr + dr;
        if(f >= 0 && f <= 7 && r >= 1 && r <= 8) zone.push('abcdefgh'[f] + r);
    }
    const attackers = new Set();
    for(const zs of zone) {
        for(const a of attackersOf(board, zs, me)) {
            if(board.get(a)?.type !== 'k' && board.get(a)?.type !== 'p') attackers.add(a);
        }
    }
    if(attackers.size < 2) return null;
    const list = [...attackers].slice(0, 2);
    return {
        code: 'KZ',
        priority: 60,
        squares: [oppK, ...list],
        seed: `${andList(list.map(s => pieceAtLabel(board, s, me)))} are already aiming straight around ${ownerOf(opp, me)} king on ${oppK}`,
        principle: 'when several pieces point at the enemy king zone, look for forcing moves that open lines near the king'
    };
}

function overloadedDefenderForSide(board, fen, defColor, me) {
    const atkColor = other(defColor);
    const byDefender = new Map();
    const defSquares = allSquares().filter(s => {
        const p = board.get(s);
        return p && p.color === defColor && p.type !== 'k';
    });
    for (const targetSq of defSquares) {
        const atks = attackersOf(board, targetSq, atkColor);
        if (!atks.length) continue;
        // Fast pre-filter: if >= 2 raw defenders exist and none are pinned, skip `effectiveDefenders` overhead.
        const rawDefs = attackersOf(board, targetSq, defColor);
        if (rawDefs.length === 0) continue;
        if (rawDefs.length >= 2) {
            const { real } = effectiveDefenders(fen, targetSq, defColor);
            if (real.length !== 1) continue;
            const defSq = real[0];
            const defPiece = board.get(defSq);
            if (!defPiece || defPiece.type === 'k') continue;
            if (!byDefender.has(defSq)) byDefender.set(defSq, []);
            byDefender.get(defSq).push(targetSq);
        } else {
            const defSq = rawDefs[0];
            const defPiece = board.get(defSq);
            if (!defPiece || defPiece.type === 'k') continue;
            if (!byDefender.has(defSq)) byDefender.set(defSq, []);
            byDefender.get(defSq).push(targetSq);
        }
    }
    const candidateEntries = [...byDefender.entries()].filter(([, ts]) => ts.length >= 2);
    if (!candidateEntries.length) return null;

    const atkFen = withTurn(fen, atkColor);
    let atkBoard = null;
    try { atkBoard = new Chess(atkFen); } catch { return null; }
    const atkLegal = atkBoard.moves({ verbose: true }).filter(m => m.captured);

    for (const [defSq, targets] of candidateEntries) {
        const ordered = [...targets].sort((a, b) => VALUE[board.get(b)?.type] - VALUE[board.get(a)?.type]);
        const defPiece = board.get(defSq);
        for (let i = 0; i < Math.min(ordered.length, 3); i++) {
            const t1 = ordered[i];
            const capT1 = atkLegal.find(m => m.to === t1);
            if (!capT1) continue;
            for (let j = 0; j < Math.min(ordered.length, 3); j++) {
                if (i === j) continue;
                const t2 = ordered[j];
                const t1Val = VALUE[board.get(t1)?.type] || 0;
                const t2Val = VALUE[board.get(t2)?.type] || 0;
                if (t1Val < 1 || t2Val < 1 || (t1Val === 1 && t2Val === 1)) continue;
                // Simulate: atkColor captures t1 -> defSq recaptures t1 -> can atkColor now win t2 cleanly?
                let verified = false;
                try {
                    const sim1 = new Chess(atkFen);
                    sim1.move(capT1);
                    const defRecap = sim1.moves({ verbose: true }).find(m => m.from === defSq && m.to === t1 && m.captured);
                    if (defRecap) {
                        const sim2 = new Chess(sim1.fen());
                        sim2.move(defRecap);
                        const sim2Fen = sim2.fen();
                        const capT2 = sim2.moves({ verbose: true }).find(m => m.to === t2 && m.captured && pinAwareSee(sim2Fen, m.from, t2) >= 1);
                        if (capT2) verified = true;
                    }
                } catch {}
                if (verified) {
                    const isOpp = defColor !== me;
                    return {
                        code: 'DD',
                        side: isOpp ? 'opp' : 'mine',
                        priority: isOpp ? 86 : 88,
                        defenderSq: defSq,
                        defenderType: defPiece.type,
                        targets: [t1, t2],
                        squares: [defSq, t1, t2],
                        seed: `${ownerOf(defColor, me)} ${NAMES[defPiece.type]} on ${defSq} is overloaded guarding both ${t1} and ${t2}`,
                        principle: 'one piece cannot guard two targets at once, so deflecting it wins the second target'
                    };
                }
            }
        }
    }
    return null;
}

function trapSelfWitness(board, fen, me) {
    const opp = other(me);
    const fullMove = Number(String(fen).split(/\s+/)[5]) || 1;
    if (fullMove < 7) return null;
    const candidates = allSquares().filter(s => {
        const p = board.get(s);
        return p && p.color === me && 'nbq'.includes(p.type) && relRank(s, me) >= 4;
    });
    if (!candidates.length) return null;
    const myFen = withTurn(fen, me);
    let myBoard = null;
    try {
        myBoard = new Chess(myFen);
        if (myBoard.in_check()) return null;
    } catch { return null; }

    let oppFen = '', oppBoard = null, oppMoves = null;
    for (const s of candidates) {
        const p = board.get(s);
        const moves = myBoard.moves({ square: s, verbose: true });
        // Fast skip: if at least 2 destinations are completely unattacked by opponent, it's not trapped.
        let unattackedCount = 0;
        for (const m of moves) {
            if (!m.captured && attackersOf(board, m.to, opp).length === 0) {
                unattackedCount++;
                if (unattackedCount >= 2) break;
            }
        }
        if (unattackedCount >= 2) continue;
        const safeMoves = moves.filter(m => pinAwareSee(myFen, m.from, m.to) >= 0);
        const underFire = attackersOf(board, s, opp).length > 0;
        if (safeMoves.length === 0 && underFire) {
            return {
                code: 'TRAP_SELF',
                priority: 84,
                pieceSq: s,
                pieceType: p.type,
                safeSquares: [],
                squares: [s],
                seed: `your ${NAMES[p.type]} on ${s} is attacked with zero safe retreat squares`,
                principle: 'when a piece loses every safe retreat, look for a counter-threat or trade before losing it'
            };
        }
        if (safeMoves.length === 1) {
            const loneSq = safeMoves[0].to;
            if (!oppBoard) {
                oppFen = withTurn(fen, opp);
                try { oppBoard = new Chess(oppFen); } catch { return null; }
                oppMoves = oppBoard.moves({ verbose: true }).filter(m => 'pnb'.includes(m.piece));
            }
            const dir = opp === 'w' ? 1 : -1;
            const attacksTargetGeom = (piece, fromSq, targetSq) => {
                const df = targetSq.charCodeAt(0) - fromSq.charCodeAt(0);
                const dr = Number(targetSq[1]) - Number(fromSq[1]);
                if (piece === 'p') return Math.abs(df) === 1 && dr === dir;
                if (piece === 'n') return (Math.abs(df) === 1 && Math.abs(dr) === 2) || (Math.abs(df) === 2 && Math.abs(dr) === 1);
                return Math.abs(df) === Math.abs(dr) && Math.abs(df) > 0;
            };
            const threatener = oppMoves.find(m => {
                if (m.to === s || m.to === loneSq) return false;
                if (!attacksTargetGeom(m.piece, m.to, s) && !attacksTargetGeom(m.piece, m.to, loneSq)) return false;
                if (pinAwareSee(oppFen, m.from, m.to) < 0) return false;
                if (m.piece !== 'b') return true;
                try {
                    const sim = new Chess(oppFen);
                    sim.move(m);
                    const atks = attacksFrom(sim, m.to);
                    return atks.includes(s) || atks.includes(loneSq);
                } catch { return false; }
            });
            if (threatener) {
                return {
                    code: 'TRAP_SELF',
                    priority: 74,
                    pieceSq: s,
                    pieceType: p.type,
                    safeSquares: [loneSq],
                    threatenerSan: threatener.san,
                    squares: [s, loneSq],
                    seed: `your ${NAMES[p.type]} on ${s} only has one safe retreat on ${loneSq}, and ${threatener.san} threatens to shut it in`,
                    principle: 'open an escape square one move early before an enemy pawn or minor piece traps your piece'
                };
            }
        }
    }
    return null;
}

function isDarkSq(sq) {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    return (f + r) % 2 === 0;
}

function colorComplexForSide(board, victimColor, me) {
    const atkColor = other(victimColor);
    const pieces = allSquares().map(sq => ({ sq, p: board.get(sq) })).filter(x => x.p);
    const totalPawns = pieces.filter(x => x.p.type === 'p').length;
    const nonPawns = pieces.filter(x => x.p.type !== 'p' && x.p.type !== 'k').length;
    if (totalPawns > 12 || nonPawns < 4) return null;

    const vBishops = pieces.filter(x => x.p.color === victimColor && x.p.type === 'b');
    const aBishops = pieces.filter(x => x.p.color === atkColor && x.p.type === 'b');
    if (!aBishops.length) return null;

    const vHasDark = vBishops.some(x => isDarkSq(x.sq));
    const vHasLight = vBishops.some(x => !isDarkSq(x.sq));
    const aHasDark = aBishops.some(x => isDarkSq(x.sq));
    const aHasLight = aBishops.some(x => !isDarkSq(x.sq));

    const checkDark = !vHasDark && aHasDark;
    const checkLight = !vHasLight && aHasLight;
    if (!checkDark && !checkLight) return null;
    const targetDark = checkDark;
    const colorNameStr = targetDark ? 'dark' : 'light';

    const vKing = pieces.find(x => x.p.color === victimColor && x.p.type === 'k');
    const vPawns = pieces.filter(x => x.p.color === victimColor && x.p.type === 'p').map(x => x.sq);
    const dir = victimColor === 'w' ? 1 : -1;
    const kFile = vKing ? vKing.sq.charCodeAt(0) - 97 : 4;
    const holes = [];

    for (const sq of allSquares()) {
        if (isDarkSq(sq) !== targetDark) continue;
        const rr = relRank(sq, victimColor);
        if (rr < 2 || rr > 5) continue;
        const f = sq.charCodeAt(0) - 97;
        const r = Number(sq[1]);
        const nearKing = Math.abs(f - kFile) <= 2 && rr <= 4;
        const isCentral = f >= 2 && f <= 5 && rr >= 3 && rr <= 5;
        if (!nearKing && !isCentral) continue;
        const occ = board.get(sq);
        if (occ && occ.color === victimColor && occ.type === 'p') continue;
        // A hole cannot be guarded by any victimColor pawn on an adjacent file behind this rank.
        const canGuard = vPawns.some(ps => {
            const pf = ps.charCodeAt(0) - 97;
            const pr = Number(ps[1]);
            return Math.abs(pf - f) === 1 && (r - pr) * dir > 0;
        });
        if (!canGuard) {
            holes.push({ sq, nearKing, score: (nearKing ? 2 : 1) + (attackersOf(board, sq, atkColor).length > 0 ? 1 : 0) });
        }
    }
    if (holes.length < 2) return null;
    holes.sort((a, b) => b.score - a.score);
    const topHoles = holes.slice(0, 3).map(h => h.sq);
    const isOpp = victimColor !== me;
    return {
        code: 'COMPLEX',
        side: isOpp ? 'opp' : 'mine',
        priority: isOpp ? 58 : 60,
        colorName: colorNameStr,
        holes: topHoles,
        squares: topHoles,
        seed: isOpp
            ? `${ownerOf(victimColor, me)} ${colorNameStr} squares (${topHoles.join(', ')}) are weak with no ${colorNameStr}-squared bishop to guard them`
            : `your ${colorNameStr} squares (${topHoles.join(', ')}) are weak after losing your ${colorNameStr}-squared bishop`,
        principle: isOpp
            ? `plant pieces on the weak ${colorNameStr} squares where their missing bishop cannot contest them`
            : `protect the weak ${colorNameStr} squares with active pieces so enemy attackers cannot settle on them`
    };
}

/**
 * Extracts ranked, concrete, named-square BinProp witnesses for `fen` from `me`'s perspective.
 * Combines all 30 BinProp predicates + PINDEF + DD + TRAP_SELF + COMPLEX + before/after predicate flips.
 */
export function binPropWitnesses({ fen, beforeFen = '', playerColor = 'w', bestMoves = [] } = {}) {
    if(!fen) return { snapshot: null, flips: null, pindefs: [], oppPindefs: [], traps: [], overloaded: null, overloadedMine: null, overloadedOpp: null, trapSelf: null, colorComplex: null, witnesses: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const board = new Chess(fen);
    const snapshot = binPropSnapshot(fen, me);
    const flips = beforeFen ? binPropFlips(beforeFen, fen, me) : null;
    const pindefs = pinnedDefenders(fen, opp, { me });
    const oppPindefs = pinnedDefenders(fen, me, { me });
    const traps = pinnedPieceTraps(fen, me);
    const overloadedMine = overloadedDefenderForSide(board, fen, me, me);
    const overloadedOpp = overloadedDefenderForSide(board, fen, opp, me);
    const overloaded = overloadedMine || overloadedOpp || null;
    const trapSelf = trapSelfWitness(board, fen, me);
    const colorComplexOpp = snapshot.mine.has('COMPLEX') ? colorComplexForSide(board, opp, me) : null;
    const colorComplexMine = snapshot.theirs.has('COMPLEX') ? colorComplexForSide(board, me, me) : null;
    const colorComplex = colorComplexOpp || colorComplexMine || null;

    const witnesses = [];
    // Use BinProp's sub-millisecond predicates as a fast pre-filter so we only construct Chess.js witnesses when active!
    const boosted = new Set([...(flips?.gainedMine || []), ...(flips?.gainedTheirs || [])]);
    const has = code => snapshot.mine.has(code) || snapshot.theirs.has(code);
    const add = (code, fn, always = false) => {
        if(!always && !has(code)) return;
        const w = fn();
        if(!w) return;
        const bonus = boosted.has(w.code) ? 10 : 0;
        witnesses.push({ ...w, priority: w.priority + bonus, flipped: boosted.has(w.code) });
    };

    if (overloadedMine) witnesses.push({ ...overloadedMine, flipped: boosted.has('DD') });
    if (overloadedOpp) witnesses.push({ ...overloadedOpp, flipped: boosted.has('DD') });
    if (trapSelf) witnesses.push({ ...trapSelf, flipped: false });
    if (colorComplex) witnesses.push({ ...colorComplex, flipped: boosted.has('COMPLEX') });
    add('TRAP', () => trapWitness(board, fen, me));
    add('PASS', () => passedPawnWitness(board, me, bestMoves), true);
    add('XRAY', () => xrayWitness(board, fen, me), true);
    add('QH', () => queenHarassWitness(board, me));
    add('SHEL', () => shelterWitness(board, me));
    add('KZ', () => kingZoneWitness(board, me));
    add('KACT', () => kingActivityWitness(board, me));
    add('IMB', () => imbalanceWitness(board, me));
    add('WEAK', () => weakPawnWitness(board, me));
    add('WEDGE', () => wedgeWitness(board, me));
    add('LAG', () => devLagWitness(board, me), true);

    witnesses.sort((a, b) => b.priority - a.priority);
    return { snapshot, flips, pindefs, oppPindefs, traps, overloaded, overloadedMine, overloadedOpp, trapSelf, colorComplex, witnesses };
}
