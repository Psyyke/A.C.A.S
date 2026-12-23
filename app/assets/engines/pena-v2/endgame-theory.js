// Deterministic Theoretical Endgame & Fortress Recognizer (< 0.3 ms, zero LLM).
// Detects classic theoretical positions where raw Stockfish centipawn counts mislead human players:
//   1. LUCENA_BRIDGE (KR+P vs KR winning bridge)
//   2. PHILIDOR_DEFENSE (KR vs KR+P 3rd-rank draw barrier)
//   3. WRONG_COLOR_ROOK_PAWN_DRAW (K+B+a/h-pawn vs K corner draw)
//   4. KP_KEY_SQUARES_AND_ROOK_PAWN_DRAW (K+P vs K key squares / corner stalemate)
//   5. QUEEN_VS_7TH_RANK_PAWN (K+Q vs K+7th-rank pawn staircase vs stalemate draw)
//   6. OCB_FORTRESS_DRAW (opposite-colored bishops fortress draw)

import { Chess } from '../libraries/chessjs/chess.js';

const FILES = 'abcdefgh';
const other = c => (c === 'w' ? 'b' : 'w');
const fileIdx = sq => FILES.indexOf(sq[0]);
const rankNum = sq => Number(sq[1]);
const relRank = (sq, color) => (color === 'w' ? rankNum(sq) : 9 - rankNum(sq));
const chebDist = (a, b) => Math.max(Math.abs(fileIdx(a) - fileIdx(b)), Math.abs(rankNum(a) - rankNum(b)));
const isDark = sq => (fileIdx(sq) + rankNum(sq) - 1) % 2 === 0;
const sqFrom = (f, r) => `${FILES[f]}${r}`;
const sideName = c => (c === 'w' ? 'White' : 'Black');

function listAll(board) {
    const out = [];
    const grid = board.board();
    for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
            const p = grid[r][f];
            if (p) out.push({ sq: sqFrom(f, 8 - r), type: p.type, color: p.color });
        }
    }
    return out;
}

/**
 * Returns a structured theoretical endgame/fortress descriptor from `playerColor`'s perspective,
 * or `null` if the position is not one of the 6 exact theoretical families.
 */
export function detectTheoreticalEndgame(fen, playerColor = 'w') {
    let board;
    try {
        board = new Chess(fen);
    } catch {
        return null;
    }
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const all = listAll(board);
    const nonKings = all.filter(p => p.type !== 'k');
    if (nonKings.length === 0) return null;

    const myK = all.find(p => p.color === me && p.type === 'k');
    const oppK = all.find(p => p.color === opp && p.type === 'k');
    if (!myK || !oppK) return null;

    const bySideType = (c, t) => all.filter(p => p.color === c && p.type === t);
    const myP = bySideType(me, 'p');
    const oppP = bySideType(opp, 'p');
    const myN = bySideType(me, 'n');
    const oppN = bySideType(opp, 'n');
    const myB = bySideType(me, 'b');
    const oppB = bySideType(opp, 'b');
    const myR = bySideType(me, 'r');
    const oppR = bySideType(opp, 'r');
    const myQ = bySideType(me, 'q');
    const oppQ = bySideType(opp, 'q');

    const totalNonPawns = myN.length + oppN.length + myB.length + oppB.length + myR.length + oppR.length + myQ.length + oppQ.length;

    // ------------------------------------------------------------------
    // 1. LUCENA BRIDGE & 2. PHILIDOR DEFENSE (KR+P vs KR)
    // ------------------------------------------------------------------
    if (totalNonPawns === 2 && myR.length === 1 && oppR.length === 1 && (myP.length + oppP.length === 1)) {
        const atkColor = myP.length === 1 ? me : opp;
        const defColor = other(atkColor);
        const pawn = atkColor === me ? myP[0] : oppP[0];
        const atkK = atkColor === me ? myK : oppK;
        const defK = defColor === me ? myK : oppK;
        const pFile = fileIdx(pawn.sq);
        const pRelR = relRank(pawn.sq, atkColor);
        const promRank = atkColor === 'w' ? 8 : 1;
        const promSq = sqFrom(pFile, promRank);
        const isRookPawn = pFile === 0 || pFile === 7;
        const bridgeRank = atkColor === 'w' ? 4 : 5;
        const barrierRank = atkColor === 'w' ? 6 : 3;
        const iAmAttacker = atkColor === me;

        // 1. LUCENA_BRIDGE: non-rook pawn on 7th, winning king on promotion square, defending king cut off >= 2 files
        if (!isRookPawn && pRelR === 7 && atkK.sq === promSq && Math.abs(fileIdx(defK.sq) - pFile) >= 2) {
            return {
                id: 'LUCENA_BRIDGE',
                role: iAmAttacker ? 'attacker' : 'defender',
                isTheoreticalDraw: false,
                headline: iAmAttacker
                    ? `Lucena winning position: build a bridge on the ${bridgeRank}${bridgeRank === 4 ? 'th' : 'th'} rank with your rook, then step your king out of checks so the ${pawn.sq} pawn promotes.`
                    : `${sideName(atkColor)} has a Lucena winning position with the ${pawn.sq} pawn. Keep checking to delay the bridge, though best play loses once the rook reaches the ${bridgeRank}th rank.`,
                whyExplanation: `In the Lucena position, your rook lifts to the ${bridgeRank}th rank to block rear checks when the king steps off ${promSq}. Without the bridge, checks from behind would keep the king pinned away from promotion.`,
                squares: [pawn.sq, promSq, atkK.sq, defK.sq]
            };
        }

        // 2. PHILIDOR_DEFENSE: pawn at relRank <= 5, defending king right in front of the pawn (same file on 7th/8th or adjacent on 8th)
        const defKRelR = relRank(defK.sq, atkColor);
        const defBlocksFront = (Math.abs(fileIdx(defK.sq) - pFile) === 0 && defKRelR >= 7)
            || (Math.abs(fileIdx(defK.sq) - pFile) <= 1 && defKRelR === 8);
        if (pRelR <= 5 && defBlocksFront) {
            return {
                id: 'PHILIDOR_DEFENSE',
                role: iAmAttacker ? 'attacker' : 'defender',
                isTheoreticalDraw: true,
                headline: iAmAttacker
                    ? `Philidor defense zone: ${sideName(defColor)}'s king sits right in front of your ${pawn.sq} pawn. Try to provoke the pawn-free king slip before pushing the pawn to rank ${barrierRank}.`
                    : `Philidor drawing setup: keep your rook guarding the ${barrierRank}${barrierRank === 3 ? 'rd' : 'th'} rank barrier against the ${pawn.sq} pawn, and drop straight behind the pawn to give endless checks once it advances.`,
                whyExplanation: `The Philidor defense denies the attacker's king access to the ${barrierRank}${barrierRank === 3 ? 'rd' : 'th'} rank. The moment the pawn steps onto rank ${barrierRank}, the defending rook slides to the back rank to check relentlessly from behind.`,
                squares: [pawn.sq, promSq, defK.sq]
            };
        }
    }

    // ------------------------------------------------------------------
    // 3. WRONG-COLOR BISHOP + ROOK PAWN DRAW (K+B+a/h-pawns vs K)
    // ------------------------------------------------------------------
    if (totalNonPawns === 1 && (myB.length === 1 || oppB.length === 1)) {
        const atkColor = myB.length === 1 ? me : opp;
        const defColor = other(atkColor);
        const bishop = atkColor === me ? myB[0] : oppB[0];
        const atkPawns = atkColor === me ? myP : oppP;
        const defPawns = defColor === me ? myP : oppP;
        const defK = defColor === me ? myK : oppK;
        const atkK = atkColor === me ? myK : oppK;

        if (atkPawns.length >= 1 && defPawns.length === 0) {
            const pFile = atkPawns[0].sq[0];
            const allSameRookFile = (pFile === 'a' || pFile === 'h') && atkPawns.every(p => p.sq[0] === pFile);
            if (allSameRookFile) {
                const promRank = atkColor === 'w' ? 8 : 1;
                const cornerSq = `${pFile}${promRank}`;
                const bishopMatchesCorner = isDark(bishop.sq) === isDark(cornerSq);
                const defDist = chebDist(defK.sq, cornerSq);
                const atkDist = chebDist(atkK.sq, cornerSq);
                const cornerReachable = defDist <= 1 || defDist <= atkDist - 1;
                if (!bishopMatchesCorner && cornerReachable) {
                    const iAmAttacker = atkColor === me;
                    return {
                        id: 'WRONG_COLOR_ROOK_PAWN_DRAW',
                        role: iAmAttacker ? 'attacker' : 'defender',
                        isTheoreticalDraw: true,
                        headline: iAmAttacker
                            ? `Theoretical draw alert: your bishop cannot control the ${cornerSq} promotion square for your ${pFile}-pawn, and ${sideName(defColor)}'s king reaches ${cornerSq}. Trading into this ending draws.`
                            : `Dead draw fortress: ${sideName(atkColor)}'s bishop is the wrong color for the ${cornerSq} corner. Walk your king straight to ${cornerSq} and stay there for a stalemate draw.`,
                        whyExplanation: `When a bishop does not match the color of the ${cornerSq} promotion square, it can never check the defending king out of the corner. Trying to block the king simply creates stalemate.`,
                        squares: [cornerSq, bishop.sq, defK.sq, atkPawns[0].sq]
                    };
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // 4. KP vs K KEY SQUARES & ROOK-PAWN CORNER DRAW
    // ------------------------------------------------------------------
    if (totalNonPawns === 0 && (myP.length + oppP.length === 1)) {
        const atkColor = myP.length === 1 ? me : opp;
        const defColor = other(atkColor);
        const pawn = atkColor === me ? myP[0] : oppP[0];
        const atkK = atkColor === me ? myK : oppK;
        const defK = defColor === me ? myK : oppK;
        const pf = fileIdx(pawn.sq);
        const pr = rankNum(pawn.sq);
        const pRelR = relRank(pawn.sq, atkColor);
        const dir = atkColor === 'w' ? 1 : -1;
        const promRank = atkColor === 'w' ? 8 : 1;
        const promSq = sqFrom(pf, promRank);
        const iAmAttacker = atkColor === me;

        if (pf === 0 || pf === 7) {
            const defAheadOrCorner = Math.abs(fileIdx(defK.sq) - pf) <= 1 && (relRank(defK.sq, atkColor) >= Math.max(pRelR + 1, 7) || chebDist(defK.sq, promSq) <= 1);
            if (defAheadOrCorner) {
                return {
                    id: 'KP_ROOK_PAWN_DRAW',
                    role: iAmAttacker ? 'attacker' : 'defender',
                    isTheoreticalDraw: true,
                    headline: iAmAttacker
                        ? `Rook-pawn draw danger: ${sideName(defColor)}'s king reaches the ${promSq} corner zone ahead of your ${pawn.sq} pawn, so there is no winning push past stalemate.`
                        : `Corner stalemate draw: keep your king tucked in front of the ${pawn.sq} pawn near ${promSq}. The attacker cannot force your king off the corner without stalemate.`,
                    whyExplanation: `Edge pawns (a- and h-file) only have one flanking side, so the defending king can always hold the ${promSq} corner and force stalemate against a pawn push.`,
                    squares: [pawn.sq, promSq, defK.sq]
                };
            }
        } else if (pRelR >= 2 && pRelR <= 6) {
            const keySquares = [];
            if (pRelR <= 4) {
                const kr = pr + 2 * dir;
                for (let df = -1; df <= 1; df++) keySquares.push(sqFrom(pf + df, kr));
            } else if (pRelR === 5) {
                for (const off of [1, 2]) {
                    const kr = pr + off * dir;
                    for (let df = -1; df <= 1; df++) keySquares.push(sqFrom(pf + df, kr));
                }
            } else {
                // 6th rank rule: attacking king on 6th rank adjacent or ahead wins regardless of opposition
                const kr6 = pr;
                const kr7 = pr + dir;
                for (let df = -1; df <= 1; df++) {
                    if (df !== 0) keySquares.push(sqFrom(pf + df, kr6));
                    keySquares.push(sqFrom(pf + df, kr7));
                }
            }
            const atkHoldsKey = keySquares.includes(atkK.sq);
            const shownKeys = keySquares.slice(0, 3).join(', ');
            return {
                id: 'KP_KEY_SQUARES',
                role: iAmAttacker ? 'attacker' : 'defender',
                isTheoreticalDraw: !atkHoldsKey && pRelR <= 5 && chebDist(defK.sq, promSq) <= 2,
                headline: atkHoldsKey
                    ? `${sideName(atkColor)} already controls a key square (${atkK.sq}) for the ${pawn.sq} pawn, which forces promotion with accurate opposition.`
                    : (iAmAttacker
                        ? `Fight for the key squares (${shownKeys}) with your king ahead of the ${pawn.sq} pawn before pushing the pawn forward.`
                        : `Keep ${sideName(atkColor)}'s king off the key squares (${shownKeys}) in front of the ${pawn.sq} pawn to hold the draw with opposition.`),
                whyExplanation: `Reaching one of the key squares (${shownKeys}) ahead of a b- through g-file pawn secures promotion regardless of whose turn it is once the pawn advances behind the king.`,
                squares: [pawn.sq, ...keySquares.slice(0, 3)]
            };
        }
    }

    // ------------------------------------------------------------------
    // 5. QUEEN vs 7TH-RANK PAWN
    // ------------------------------------------------------------------
    if (totalNonPawns === 1 && (myQ.length === 1 || oppQ.length === 1) && (myP.length + oppP.length === 1)) {
        const qColor = myQ.length === 1 ? me : opp;
        const pColor = other(qColor);
        const pawn = pColor === me ? myP[0] : oppP[0];
        const qK = qColor === me ? myK : oppK;
        const pK = pColor === me ? myK : oppK;
        const pRelR = relRank(pawn.sq, pColor);
        const pf = fileIdx(pawn.sq);
        const promSq = sqFrom(pf, pColor === 'w' ? 8 : 1);
        if (pRelR === 7 && chebDist(pK.sq, pawn.sq) <= 1) {
            const isDrawFile = [0, 2, 5, 7].includes(pf); // a, c, f, h pawns!
            const kingFar = chebDist(qK.sq, promSq) >= 4;
            const iHaveQ = qColor === me;
            if (isDrawFile && kingFar) {
                return {
                    id: 'QUEEN_VS_7TH_RANK_PAWN',
                    role: iHaveQ ? 'attacker' : 'defender',
                    isTheoreticalDraw: true,
                    headline: iHaveQ
                        ? `Stalemate draw zone: an ${pawn.sq[0]}-pawn on the 7th rank draws against a lone queen when your king stands far away on ${qK.sq}.`
                        : `Famous stalemate defense: against the queen, tuck your king into the ${promSq} corner when forced to defend the ${pawn.sq} pawn, leaving your opponent no safe tempo to bring their king closer.`,
                    whyExplanation: `Against an a-, c-, f-, or h-pawn on its 7th rank, forcing the defending king in front of the pawn creates stalemate before the queen's king can step closer.`,
                    squares: [pawn.sq, promSq, pK.sq, qK.sq]
                };
            }
            return {
                id: 'QUEEN_VS_7TH_RANK_PAWN',
                role: iHaveQ ? 'attacker' : 'defender',
                isTheoreticalDraw: false,
                headline: iHaveQ
                    ? `Winning staircase technique: check with your queen to force ${sideName(pColor)}'s king onto ${promSq} right in front of the ${pawn.sq} pawn, then march your king closer each time.`
                    : `Hold out as long as possible around the ${pawn.sq} pawn, though with your pawn on the ${pawn.sq[0]}-file (or the enemy king close) the queen wins via the checking staircase.`,
                whyExplanation: `Every time the queen forces the enemy king onto ${promSq} to defend the pawn, the pawn cannot advance, buying the attacking king one free step closer until checkmate or capture.`,
                squares: [pawn.sq, promSq, qK.sq, pK.sq]
            };
        }
    }

    // ------------------------------------------------------------------
    // 6. OPPOSITE-COLORED BISHOPS FORTRESS DRAW (K+B+pawns vs K+B+pawns)
    // ------------------------------------------------------------------
    if (totalNonPawns === 2 && myB.length === 1 && oppB.length === 1 && isDark(myB[0].sq) !== isDark(oppB[0].sq)) {
        const diff = myP.length - oppP.length;
        if (Math.abs(diff) === 1 || Math.abs(diff) === 2) {
            const strongColor = diff > 0 ? me : opp;
            const weakColor = other(strongColor);
            const strongPawns = strongColor === me ? myP : oppP;
            const weakB = weakColor === me ? myB[0] : oppB[0];
            const files = strongPawns.map(p => fileIdx(p.sq));
            const span = Math.max(...files) - Math.min(...files);
            const strongOnWeakColor = strongPawns.filter(p => isDark(p.sq) === isDark(weakB.sq)).length;
            if (span <= 2 && strongOnWeakColor >= 1) {
                const iAmStrong = strongColor === me;
                return {
                    id: 'OCB_FORTRESS_DRAW',
                    role: iAmStrong ? 'attacker' : 'defender',
                    isTheoreticalDraw: true,
                    headline: iAmStrong
                        ? `Opposite-colored bishop fortress alert: despite being up ${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'pawn' : 'pawns'}, your pawns sit within ${span + 1} files so ${sideName(weakColor)} can blockade them on ${isDark(weakB.sq) ? 'dark' : 'light'} squares.`
                        : `Opposite-colored bishop fortress: hold your bishop and king on ${isDark(weakB.sq) ? 'dark' : 'light'} squares in front of the pawns. Clustered pawns rarely break this blockade.`,
                    whyExplanation: `With opposite-colored bishops, the defending bishop patrols a single square color forever and can never be traded off. Unless the stronger side creates two passed pawns at least three files apart, a blockade usually draws.`,
                    squares: [weakB.sq, ...strongPawns.slice(0, 2).map(p => p.sq)]
                };
            }
        }
    }

    return null;
}
