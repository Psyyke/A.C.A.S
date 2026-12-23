// Pena Generalized Relational Situation & ΔBinProps Analyzer (v3).
// Replaces coarse 36-feature / 20-theme buckets with:
//   - 128 color-invariant relational features (`[0..35]` base + `[36..65]` 30 real BinProps +
//     `[66..85]` pawn-skeleton relations + `[86..107]` minor/color-complex/king-attack +
//     `[108..127]` rook/queen/endgame technique)
//   - 32 board-verified chess situations with exact live variable bindings (`{iqpSq}`, `{blockadeSq}`, ...)
//   - 4-ply PV `ΔBinProps` & prophylactic quiet-move detector (`PROPHYLAXIS_PIN_STOP`, `MINORITY_ATTACK_PUSH`, ...)
//   - Clean fusion with `situation-forest.bin` (4 pure-JS quantized decision forests; zero memorized FENs!)

import { Chess } from '../libraries/chessjs/chess.js';
import {
    PIECE_VALUES,
    otherColor,
    safeChess,
    listPieces,
    geometricAttackers,
    isIsolatedPawn,
    isPassedPawn,
    isOutpostSquare,
    evaluatePawnBreaks
} from './board-analysis.js';
import { binPropValues } from './binprop-full.js';
import { extractPositionFeatures36 } from './position-features.js';
import { getSituationForests, evalForest, softmaxProbs, sigmoidProbs } from './situation-forest.js';

const FILES = 'abcdefgh';

export const SITUATION_IDS = Object.freeze([
    'CARLSBAD_MINORITY_ATTACK',         // 0
    'IQP_OWNER_ATTACK',                 // 1
    'ANTI_IQP_BLOCKADE',                // 2
    'LOCKED_CHAIN_KINGSIDE_STORM',      // 3
    'LOCKED_CHAIN_QUEENSIDE_BREAK',     // 4
    'OPPOSITE_BISHOPS_MIDDLEGAME_ATTACK', // 5
    'OPPOSITE_BISHOPS_MIDDLEGAME_DEFENSE', // 6
    'OPPOSITE_BISHOPS_ENDGAME_DRAW',    // 7
    'FIANCHETTO_COLOR_COMPLEX_HOLES',   // 8
    'OWN_FIANCHETTO_COLOR_VULNERABILITY', // 9
    'GOOD_KNIGHT_VS_BAD_BISHOP',        // 10
    'BAD_BISHOP_NEEDS_FREEING',         // 11
    'OPPOSITE_CASTLING_PAWN_STORM',     // 12
    'HANGING_PAWNS_DYNAMIC_PUSH',       // 13
    'HANGING_PAWNS_PRESSURE',           // 14
    'BACKWARD_PAWN_HALF_OPEN_FILE',     // 15
    'ROOK_SEVENTH_RANK_DOMINANCE',      // 16
    'ROOK_BEHIND_PASSER_ENDGAME',       // 17
    'BISHOP_PAIR_OPEN_BOARD',           // 18
    'GREEK_GIFT_KINGSIDE_PRESSURE',     // 19
    'CENTRAL_BREAK_INITIATIVE',         // 20
    'OPEN_FILE_BATTERY_DOMINANCE',      // 21
    'KING_UNCASTLED_CENTER_PUNISH',     // 22
    'OWN_KING_UNCASTLED_CENTER',        // 23
    'QUEENLESS_TECHNICAL_SQUEEZE',      // 24
    'PASSED_PAWN_OUTSIDE_DECOY',        // 25
    'SPACE_ADVANTAGE_SQUEEZE',          // 26
    'CRAMPED_POSITION_RELIEF',          // 27
    'FORTRESS_HOLD_ENDGAME',            // 28
    'MATERIAL_UP_CLEAN_SIMPLIFICATION', // 29
    'MATERIAL_DOWN_ACTIVE_COUNTERPLAY', // 30
    'DEVELOPMENT_LEAD_OPEN_CENTER',     // 31
    'PROPHYLAXIS_TENSION_HOLD'          // 32
]);

export const TRADE_POLICY_IDS = Object.freeze([
    'TRADE_MINORS',
    'KEEP_MINORS',
    'KEEP_QUEENS',
    'TRADE_QUEENS',
    'TRADE_BAD_BISHOP',
    'KEEP_COLOR_BISHOP',
    'SIMPLIFY',
    'AVOID_SWAPS',
    'NEUTRAL'
]);

export const MISCONCEPTION_IDS = Object.freeze([
    'TRADING_WITH_IQP',
    'IGNORING_BLOCKADE',
    'WRONG_WING_CHAIN_ATTACK',
    'PREMATURE_HANGING_PUSH',
    'TRADING_QUEENS_OCB_ATTACK',
    'GIVING_UP_FIANCHETTO_BISHOP',
    'KEEPING_BAD_BISHOP',
    'IGNORING_OPP_CASTLING_RACE',
    'PUSHING_PAWNS_OWN_KING',
    'ROOK_IN_FRONT_OF_PASSER',
    'IGNORING_PIN_SETUP',
    'DELAYING_CASTLING_OPEN',
    'PASSIVE_KING_ENDGAME',
    'NEGLECTING_BACK_RANK',
    'CHASING_FLANK_PAWN',
    'OVERTRADING_WHILE_DOWN'
]);

export const QUIET_PURPOSE_IDS = Object.freeze([
    'PROPHYLAXIS_PIN_STOP',
    'PROPHYLAXIS_BREAK_STOP',
    'MINORITY_ATTACK_PUSH',
    'PAWN_STORM_ADVANCE',
    'COLOR_COMPLEX_INVASION',
    'IQP_BLOCKADE',
    'CHAIN_BASE_BREAK',
    'KING_LUFT',
    'OUTPOST_ANCHOR',
    'CONTESTS_OPEN_FILE',
    'ROOK_BATTERY',
    'ROOK_LIFT',
    'CONNECTS_ROOKS',
    'FIANCHETTO_BISHOP',
    'ENDGAME_KING_MARCH',
    'MOBILITY_UPGRADE'
]);

export const FEATURE_NAMES_128 = Object.freeze([
    // 0..35: base position features
    'myPawns', 'myKnights', 'myBishops', 'myRooks', 'myQueens',
    'oppPawns', 'oppKnights', 'oppBishops', 'oppRooks', 'oppQueens',
    'matDiff', 'gamePhase', 'myKingFile', 'myKingRelRank', 'oppKingFile', 'oppKingRelRank',
    'oppCastlingFlag', 'openFiles', 'myHalfOpen', 'oppHalfOpen',
    'myPassed', 'oppPassed', 'myIso', 'oppIso',
    'myPawnC', 'myPawnD', 'myPawnE', 'myPawnF', 'oppPawnC', 'oppPawnD', 'oppPawnE', 'oppPawnF',
    'myUndevelRatio', 'myHasCastleRight', 'inCheck', 'hasOutpost',
    // 36..65: 30 BinProps
    'bp_AC', 'bp_PS', 'bp_KZ', 'bp_PP', 'bp_DD', 'bp_MAT', 'bp_POS', 'bp_SHEL', 'bp_INF', 'bp_WEDGE',
    'bp_FORCE', 'bp_CAMP', 'bp_LAG', 'bp_MINOR', 'bp_CAP', 'bp_PASS', 'bp_LOSS', 'bp_CHECK', 'bp_OVER', 'bp_WEAK',
    'bp_IMB', 'bp_COMPLEX', 'bp_HIDDEN', 'bp_QH', 'bp_FORK', 'bp_POINT', 'bp_TRAP', 'bp_TEMPO', 'bp_KACT', 'bp_XRAY',
    // 66..85: pawn skeleton relations
    'myCentralIqp', 'oppCentralIqp', 'iqpBlockByOpp', 'iqpBlockByMe',
    'myCarlsbadReady', 'oppCarlsbadReady',
    'lockedChainLen', 'chainPointsKs', 'chainPointsQs', 'myChainAttackWing', 'oppChainAttackWing',
    'myHangingPawns', 'oppHangingPawns',
    'myBackwardHalfOpen', 'oppBackwardHalfOpen',
    'myQsMajority', 'myKsMajority', 'pawnIslandsDiff', 'centerTension', 'closedCenterScore',
    // 86..107: minor-piece, color-complex & king attack
    'isOcb', 'ocbWithHeavy', 'ocbPureEnd',
    'myBadBishop', 'oppBadBishop', 'myGoodNvsBadB', 'oppGoodNvsBadB',
    'myFianchMissingB', 'oppFianchMissingB', 'myWeakColorKing', 'oppWeakColorKing',
    'trueOppCastle', 'myStormProgress', 'oppStormProgress',
    'myGreekGiftReady', 'oppGreekGiftReady', 'myBishopPairOpen', 'oppBishopPairOpen',
    'myShelterIntegrity', 'oppShelterIntegrity', 'piecesAtOppKing', 'piecesAtMyKing',
    // 108..127: rook, queen & endgame technique
    'myRook7th', 'oppRook7th', 'myRookBehindOwnPass', 'myRookBehindOppPass',
    'myRooksConn', 'myHeavyBatteryOpen', 'queenless', 'pureRookEnd', 'pureMinorEnd', 'pureKpEnd',
    'outsidePasserAdv', 'kingCenterDiff', 'spaceDiff', 'mobilityDiff',
    'myUndevelMinors', 'oppUndevelMinors', 'openCenter', 'evalPhaseBlend', 'myCanCastle', 'oppCanCastle'
]);

const sqColor = (sq) => ((FILES.indexOf(sq[0]) + Number(sq[1]) - 1) % 2 === 0 ? 'dark' : 'light');
const relRankOf = (sq, side) => (side === 'w' ? Number(sq[1]) : 9 - Number(sq[1]));
const absRankOf = (rr, side) => (side === 'w' ? rr : 9 - rr);

function analyzeBoardStructure(board, me) {
    const opp = otherColor(me);
    const pieces = listPieces(board);
    const myPawns = [], oppPawns = [];
    const myMinors = [], oppMinors = [];
    const myBishops = [], oppBishops = [];
    const myKnights = [], oppKnights = [];
    const myRooks = [], oppRooks = [];
    const myQueens = [], oppQueens = [];
    let myKing = null, oppKing = null;

    const myPawnFiles = Array.from({ length: 8 }, () => []);
    const oppPawnFiles = Array.from({ length: 8 }, () => []);

    for (const p of pieces) {
        const fi = FILES.indexOf(p.sq[0]);
        if (p.color === me) {
            if (p.type === 'p') { myPawns.push(p); myPawnFiles[fi].push(p); }
            else if (p.type === 'n') { myKnights.push(p); myMinors.push(p); }
            else if (p.type === 'b') { myBishops.push(p); myMinors.push(p); }
            else if (p.type === 'r') myRooks.push(p);
            else if (p.type === 'q') myQueens.push(p);
            else if (p.type === 'k') myKing = p;
        } else {
            if (p.type === 'p') { oppPawns.push(p); oppPawnFiles[fi].push(p); }
            else if (p.type === 'n') { oppKnights.push(p); oppMinors.push(p); }
            else if (p.type === 'b') { oppBishops.push(p); oppMinors.push(p); }
            else if (p.type === 'r') oppRooks.push(p);
            else if (p.type === 'q') oppQueens.push(p);
            else if (p.type === 'k') oppKing = p;
        }
    }

    const myMat = myPawns.length + 3 * myMinors.length + 5 * myRooks.length + 9 * myQueens.length;
    const oppMat = oppPawns.length + 3 * oppMinors.length + 5 * oppRooks.length + 9 * oppQueens.length;
    const nonPawnMat = 3 * (myMinors.length + oppMinors.length) + 5 * (myRooks.length + oppRooks.length) + 9 * (myQueens.length + oppQueens.length);
    const totalQueens = myQueens.length + oppQueens.length;
    const totalRooks = myRooks.length + oppRooks.length;
    const totalMinors = myMinors.length + oppMinors.length;
    const isEndgame = nonPawnMat <= 24 || (totalQueens === 0 && nonPawnMat <= 28);
    const openFiles = [];
    const myHalfOpen = [];
    const oppHalfOpen = [];
    for (let f = 0; f < 8; f++) {
        if (myPawnFiles[f].length === 0 && oppPawnFiles[f].length === 0) openFiles.push(FILES[f]);
        else if (myPawnFiles[f].length === 0) myHalfOpen.push(FILES[f]);
        else if (oppPawnFiles[f].length === 0) oppHalfOpen.push(FILES[f]);
    }

    const castlingStr = board.fen().split(/\s+/)[2] || '-';
    const myCanCastle = castlingStr.includes(me === 'w' ? 'K' : 'k') || castlingStr.includes(me === 'w' ? 'Q' : 'q');
    const oppCanCastle = castlingStr.includes(opp === 'w' ? 'K' : 'k') || castlingStr.includes(opp === 'w' ? 'Q' : 'q');
    const homeMy = me === 'w' ? 1 : 8;
    const homeOpp = opp === 'w' ? 1 : 8;

    const myUndevel = myMinors.filter(p => Number(p.sq[1]) === homeMy).length;
    const oppUndevel = oppMinors.filter(p => Number(p.sq[1]) === homeOpp).length;

    const findCentralIqp = (pawns, side) => {
        for (const p of pawns) {
            if (p.sq[0] !== 'd' && p.sq[0] !== 'e') continue;
            const fi = FILES.indexOf(p.sq[0]);
            const pf = side === me ? myPawnFiles : oppPawnFiles;
            if (pf[fi - 1]?.length === 0 && pf[fi + 1]?.length === 0) {
                const blockR = side === 'w' ? Number(p.sq[1]) + 1 : Number(p.sq[1]) - 1;
                if (blockR >= 1 && blockR <= 8) {
                    return { pawnSq: p.sq, blockSq: `${p.sq[0]}${blockR}`, file: p.sq[0] };
                }
            }
        }
        return null;
    };
    const myIqp = findCentralIqp(myPawns, me);
    const oppIqp = findCentralIqp(oppPawns, opp);

    const checkBlockade = (iqp, blockerColor) => {
        if (!iqp) return false;
        const pc = board.get(iqp.blockSq);
        return Boolean(pc && pc.color === blockerColor && pc.type !== 'p');
    };

    // Carlsbad Minority Attack: side has >=2 pawns on a/b (or f/g/h mirror? classic Carlsbad is queenside a+b vs enemy c+d chain, half-open c-file or d-file!)
    const detectCarlsbad = (atkPawns, defPawnFiles, atkPawnFiles, side) => {
        const abCount = atkPawns.filter(p => p.sq[0] === 'a' || p.sq[0] === 'b').length;
        const defCD = defPawnFiles[2].find(p => relRankOf(p.sq, otherColor(side)) <= 4) && defPawnFiles[3].find(p => relRankOf(p.sq, otherColor(side)) >= 4);
        const atkCempty = atkPawnFiles[2].length === 0;
        const atkDfixed = atkPawnFiles[3].find(p => relRankOf(p.sq, side) === 4 || relRankOf(p.sq, side) === 5);
        if (abCount >= 2 && defCD && atkCempty && atkDfixed) {
            const bPawn = atkPawnFiles[1][0];
            const cTarget = defPawnFiles[2][0];
            const dChain = defPawnFiles[3][0];
            if (bPawn && cTarget && dChain) {
                return { minorityPawnSq: bPawn.sq, minorityTargetSq: cTarget.sq, halfOpenFile: 'c', chainPawnSq: dChain.sq };
            }
        }
        return null;
    };
    const myCarlsbad = detectCarlsbad(myPawns, oppPawnFiles, myPawnFiles, me);
    const oppCarlsbad = detectCarlsbad(oppPawns, myPawnFiles, oppPawnFiles, opp);

    // Locked central pawn chain detection (c/d/e/f interlocking pawns)
    const lockedPairs = [];
    for (let f = 2; f <= 5; f++) {
        for (const mp of myPawnFiles[f]) {
            const mr = relRankOf(mp.sq, me);
            for (const op of oppPawnFiles[f]) {
                const or = relRankOf(op.sq, me);
                if (or - mr === 1) {
                    lockedPairs.push({ file: FILES[f], fi: f, mySq: mp.sq, oppSq: op.sq, myRelRank: mr });
                }
            }
        }
    }
    let chainPointsKs = 0, chainPointsQs = 0, chainTip = null, chainBase = null, oppChainBase = null;
    if (lockedPairs.length >= 2) {
        const sorted = [...lockedPairs].sort((a, b) => a.fi - b.fi);
        const left = sorted[0], right = sorted[sorted.length - 1];
        if (right.myRelRank > left.myRelRank) {
            chainPointsKs = 1;
            chainTip = right.mySq;
            chainBase = left.mySq;
            oppChainBase = right.oppSq;
        } else if (left.myRelRank > right.myRelRank) {
            chainPointsQs = 1;
            chainTip = left.mySq;
            chainBase = right.mySq;
            oppChainBase = left.oppSq;
        }
    } else if (lockedPairs.length === 1 && lockedPairs[0].file === 'e' && myPawns.some(p => p.sq[0] === 'd') && oppPawns.some(p => p.sq[0] === 'd')) {
        // Classic French-style locked spear (e5 vs e6 with d4 vs d5) — NOT a simple d4/d5 stand-off!
        const lp = lockedPairs[0];
        const lfi = lp.fi;
        const mySupport = myPawnFiles[lfi - 1]?.find(p => relRankOf(p.sq, me) === lp.myRelRank - 1);
        const oppSupport = oppPawnFiles[lfi - 1]?.find(p => relRankOf(p.sq, me) === lp.myRelRank + 2);
        if (mySupport && oppSupport) {
            chainPointsKs = 1; chainTip = lp.mySq; chainBase = mySupport.sq; oppChainBase = oppSupport.sq;
        }
    }

    // Hanging pawns: adjacent c+d or d+e pawns on relRank 4/5 with empty flanking files (e.g. c4+d4 with empty b & e)
    const findHangingPawns = (pf, side) => {
        for (const [f1, f2] of [[2, 3], [3, 4]]) {
            if (pf[f1].length === 1 && pf[f2].length === 1 && pf[f1 - 1].length === 0 && pf[f2 + 1].length === 0) {
                const r1 = relRankOf(pf[f1][0].sq, side);
                const r2 = relRankOf(pf[f2][0].sq, side);
                if (r1 >= 3 && r1 <= 5 && r2 >= 3 && r2 <= 5 && Math.abs(r1 - r2) <= 1) {
                    const p1 = pf[f1][0].sq, p2 = pf[f2][0].sq;
                    const pushFile = pf[f2][0].sq[0];
                    const nextR = absRankOf(Math.min(7, r2 + 1), side);
                    return { sqs: [p1, p2], breakSq: `${pushFile}${nextR}`, targetFile: pushFile };
                }
            }
        }
        return null;
    };
    const myHanging = findHangingPawns(myPawnFiles, me);
    const oppHanging = findHangingPawns(oppPawnFiles, opp);

    // Backward pawn on opponent's half-open file (classic Sicilian d6 pawn behind e5/c5 on d-file with hole on d5!)
    const findBackwardHalfOpen = (pf, oppPf, side) => {
        for (let f = 1; f <= 6; f++) {
            if (oppPf[f].length > 0 || pf[f].length !== 1) continue;
            const p = pf[f][0];
            const pr = relRankOf(p.sq, side);
            if (pr < 2 || pr > 4) continue;
            const adjL = pf[f - 1].some(np => relRankOf(np.sq, side) > pr);
            const adjR = pf[f + 1].some(np => relRankOf(np.sq, side) > pr);
            if (!adjL && !adjR) continue;
            const noSupportBehind = !pf[f - 1].some(np => relRankOf(np.sq, side) <= pr)
                && !pf[f + 1].some(np => relRankOf(np.sq, side) <= pr);
            if (noSupportBehind) {
                const holeR = absRankOf(pr + 1, side);
                return { backwardSq: p.sq, holeSq: `${FILES[f]}${holeR}`, halfOpenFile: FILES[f] };
            }
        }
        return null;
    };
    const myBackward = findBackwardHalfOpen(myPawnFiles, oppPawnFiles, me);
    const oppBackward = findBackwardHalfOpen(oppPawnFiles, myPawnFiles, opp);

    // Opposite-colored bishops
    const isOcb = myBishops.length === 1 && oppBishops.length === 1 && sqColor(myBishops[0].sq) !== sqColor(oppBishops[0].sq);
    const bothHaveQueens = myQueens.length > 0 && oppQueens.length > 0;
    const ocbWithHeavy = isOcb && bothHaveQueens;
    const ocbPureEnd = isOcb && totalQueens === 0 && totalRooks === 0 && myKnights.length === 0 && oppKnights.length === 0;

    // Bad bishop scoring: count friendly pawns on bishop's square color (especially central c/d/e/f)
    // Strict enough that an undeveloped bishop on its starting square in the opening is NOT flagged as "bad"!
    const evalBadBishop = (bishops, friendlyPawns, side) => {
        let best = null;
        for (const b of bishops) {
            const col = sqColor(b.sq);
            const sameColCenter = friendlyPawns.filter(p => 'cdef'.includes(p.sq[0]) && sqColor(p.sq) === col);
            const sameColAll = friendlyPawns.filter(p => sqColor(p.sq) === col);
            const sameColAdvanced = friendlyPawns.filter(p => 'cdef'.includes(p.sq[0]) && sqColor(p.sq) === col && relRankOf(p.sq, side) >= 3);
            const lockedBehind = sameColAdvanced.length >= 2 && sameColAll.length >= 4;
            const score = (sameColCenter.length * 0.25) + (sameColAll.length * 0.08) + (relRankOf(b.sq, side) <= 3 ? 0.12 : 0);
            if (lockedBehind && (!best || score > best.score)) {
                best = { sq: b.sq, color: col, blockingPawns: sameColCenter.map(p => p.sq), score: Math.min(1, score) };
            }
        }
        return best;
    };
    const myBadB = evalBadBishop(myBishops, myPawns, me);
    const oppBadB = evalBadBishop(oppBishops, oppPawns, opp);

    // Good Knight vs Bad Bishop: ONLY after opening/when center is locked or queens are off,
    // and knight actually stands on a strong central outpost (relRank >= 4), NOT sitting on c3/f3/c6!
    const findGoodKnight = (knights, oppBad, side) => {
        if (!oppBad || !knights.length) return null;
        if (totalQueens > 0 && lockedPairs.length === 0 && nonPawnMat > 36) return null;
        const weakColor = oppBad.color === 'dark' ? 'light' : 'dark';
        for (const n of knights) {
            const rr = relRankOf(n.sq, side);
            const fi = FILES.indexOf(n.sq[0]);
            if (fi >= 2 && fi <= 5 && rr >= 4 && rr <= 6) {
                const isOutpost = isOutpostSquare(board, n.sq, side) || sqColor(n.sq) === weakColor;
                if (isOutpost) return { knightSq: n.sq, badBishopSq: oppBad.sq, fixedColor: oppBad.color, outpostSq: n.sq };
            }
        }
        return null;
    };
    const myGoodNvsBadB = findGoodKnight(myKnights, oppBadB, me);
    const oppGoodNvsBadB = findGoodKnight(oppKnights, myBadB, opp);

    // Fianchetto missing its guardian bishop (huge strategic clue: dark/light square holes around castled king!)
    const detectMissingFianchettoB = (king, friendlyPawns, friendlyBishops, enemyBishops, enemyQueens, side) => {
        if (!king) return null;
        const kf = FILES.indexOf(king.sq[0]);
        const kr = relRankOf(king.sq, side);
        if (kr > 2) return null;
        // Kingside fianchetto: king on g/h, pawn on g3/g6
        if (kf >= 5) {
            const gSq = `g${absRankOf(3, side)}`;
            const hasGpawn = friendlyPawns.some(p => p.sq === gSq);
            const fianColor = sqColor(`g${absRankOf(2, side)}`); // g2 is light, g7 is dark!
            const hasGuardB = friendlyBishops.some(b => sqColor(b.sq) === fianColor);
            const enemyThreatens = enemyBishops.some(b => sqColor(b.sq) === fianColor) || enemyQueens.length > 0;
            if (hasGpawn && !hasGuardB && enemyThreatens) {
                const holeSquares = [`f${absRankOf(3, side)}`, `h${absRankOf(3, side)}`, `g${absRankOf(2, side)}`];
                const invaderSq = `h${absRankOf(3, side)}`;
                return { kingSq: king.sq, weakColor: fianColor, holeSquares, invaderSq, wing: 'kingside' };
            }
        }
        // Queenside fianchetto: king on a/b/c, pawn on b3/b6
        if (kf <= 2) {
            const bSq = `b${absRankOf(3, side)}`;
            const hasBpawn = friendlyPawns.some(p => p.sq === bSq);
            const fianColor = sqColor(`b${absRankOf(2, side)}`);
            const hasGuardB = friendlyBishops.some(b => sqColor(b.sq) === fianColor);
            const enemyThreatens = enemyBishops.some(b => sqColor(b.sq) === fianColor) || enemyQueens.length > 0;
            if (hasBpawn && !hasGuardB && enemyThreatens) {
                const holeSquares = [`a${absRankOf(3, side)}`, `c${absRankOf(3, side)}`, `b${absRankOf(2, side)}`];
                return { kingSq: king.sq, weakColor: fianColor, holeSquares, invaderSq: `a${absRankOf(3, side)}`, wing: 'queenside' };
            }
        }
        return null;
    };
    const myFianchMissing = detectMissingFianchettoB(myKing, myPawns, myBishops, oppBishops, oppQueens, me);
    const oppFianchMissing = detectMissingFianchettoB(oppKing, oppPawns, oppBishops, myBishops, myQueens, opp);

    // Opposite-side castling
    const myKf = myKing ? FILES.indexOf(myKing.sq[0]) : 4;
    const oppKf = oppKing ? FILES.indexOf(oppKing.sq[0]) : 4;
    const trueOppCastle = Boolean(
        myKing && oppKing
        && relRankOf(myKing.sq, me) <= 2 && relRankOf(oppKing.sq, opp) <= 2
        && ((myKf >= 5 && oppKf <= 2) || (myKf <= 2 && oppKf >= 5))
    );
    const myAttackWing = oppKf >= 5 ? 'kingside' : (oppKf <= 2 ? 'queenside' : 'center');
    const stormFiles = oppKf >= 5 ? ['f', 'g', 'h'] : (oppKf <= 2 ? ['a', 'b', 'c'] : ['d', 'e']);
    const myStormProgress = myPawns
        .filter(p => stormFiles.includes(p.sq[0]))
        .reduce((s, p) => s + Math.max(0, relRankOf(p.sq, me) - 2), 0) / 10;
    const oppStormFiles = myKf >= 5 ? ['f', 'g', 'h'] : (myKf <= 2 ? ['a', 'b', 'c'] : ['d', 'e']);
    const oppStormProgress = oppPawns
        .filter(p => oppStormFiles.includes(p.sq[0]))
        .reduce((s, p) => s + Math.max(0, relRankOf(p.sq, opp) - 2), 0) / 10;

    // Greek Gift readiness (castled king, h7/h2 pawn intact, attacking light/dark bishop aiming at h7/h2, knight able to reach g5/g4, queen ready)
    const detectGreekGift = (atkB, atkN, atkQ, defK, defPawns, side) => {
        if (!defK || !atkQ.length || !atkN.length) return null;
        if (FILES.indexOf(defK.sq[0]) < 6 || relRankOf(defK.sq, otherColor(side)) > 2) return null;
        const hSq = `h${absRankOf(7, side)}`;
        const hPawn = defPawns.find(p => p.sq === hSq);
        if (!hPawn) return null;
        const hCol = sqColor(hSq);
        const aimB = atkB.find(b => sqColor(b.sq) === hCol && geometricAttackers(board, hSq, side).some(a => a.sq === b.sq));
        const g5Sq = `g${absRankOf(5, side)}`;
        const hasNearN = atkN.some(n => relRankOf(n.sq, side) >= 3 && FILES.indexOf(n.sq[0]) >= 4);
        if (aimB && hasNearN && !board.get(g5Sq)) {
            return { targetSq: hSq, bishopSq: aimB.sq, oppKingSq: defK.sq };
        }
        return null;
    };
    const myGreekGift = detectGreekGift(myBishops, myKnights, myQueens, oppKing, oppPawns, me);
    const oppGreekGift = detectGreekGift(oppBishops, oppKnights, oppQueens, myKing, myPawns, opp);

    // King shelter & attackers
    const kingShelterScore = (king, friendlyPawns, side) => {
        if (!king) return 0;
        const kf = FILES.indexOf(king.sq[0]);
        const shieldRank = absRankOf(2, side);
        let intact = 0;
        for (const df of [-1, 0, 1]) {
            const f = kf + df;
            if (f < 0 || f > 7) continue;
            if (friendlyPawns.some(p => p.sq === `${FILES[f]}${shieldRank}` || p.sq === `${FILES[f]}${absRankOf(3, side)}`)) intact++;
        }
        return intact / 3;
    };
    const myShelter = kingShelterScore(myKing, myPawns, me);
    const oppShelter = kingShelterScore(oppKing, oppPawns, opp);

    const countZoneAttackers = (king, atkSide) => {
        if (!king) return 0;
        const kf = FILES.indexOf(king.sq[0]);
        const kr = Number(king.sq[1]);
        const set = new Set();
        for (let df = -1; df <= 1; df++) {
            for (let dr = -1; dr <= 1; dr++) {
                const f = kf + df, r = kr + dr;
                if (f < 0 || f > 7 || r < 1 || r > 8) continue;
                for (const a of geometricAttackers(board, `${FILES[f]}${r}`, atkSide)) {
                    if (a.type !== 'p' && a.type !== 'k') set.add(a.sq);
                }
            }
        }
        return set.size;
    };
    const piecesAtOppKing = countZoneAttackers(oppKing, me);
    const piecesAtMyKing = countZoneAttackers(myKing, opp);

    // Rooks on 7th, behind passers, connected, open-file battery
    const mySeventhRank = me === 'w' ? 7 : 2;
    const oppSeventhRank = opp === 'w' ? 7 : 2;
    const myRook7 = myRooks.find(r => Number(r.sq[1]) === mySeventhRank) || null;
    const oppRook7 = oppRooks.find(r => Number(r.sq[1]) === oppSeventhRank) || null;

    const myPassers = myPawns.filter(p => isPassedPawn(board, p.sq));
    const oppPassers = oppPawns.filter(p => isPassedPawn(board, p.sq));

    const findRookBehindPasser = (rooks, passers, side) => {
        for (const r of rooks) {
            for (const p of passers) {
                if (r.sq[0] === p.sq[0] && relRankOf(r.sq, side) < relRankOf(p.sq, side)) {
                    return { rookSq: r.sq, passerSq: p.sq, passerFile: p.sq[0] };
                }
            }
        }
        return null;
    };
    const myRookBehindOwn = findRookBehindPasser(myRooks, myPassers, me);
    const myRookBehindOpp = findRookBehindPasser(myRooks, oppPassers, opp);

    let myRooksConnected = 0;
    if (myRooks.length >= 2) {
        const [r1, r2] = myRooks;
        if (r1.sq[1] === r2.sq[1]) {
            const f1 = Math.min(FILES.indexOf(r1.sq[0]), FILES.indexOf(r2.sq[0]));
            const f2 = Math.max(FILES.indexOf(r1.sq[0]), FILES.indexOf(r2.sq[0]));
            let clear = true;
            for (let f = f1 + 1; f < f2; f++) if (board.get(`${FILES[f]}${r1.sq[1]}`)) { clear = false; break; }
            if (clear) myRooksConnected = 1;
        } else if (r1.sq[0] === r2.sq[0]) {
            myRooksConnected = 1;
        }
    }

    let openFileBattery = null;
    for (const f of openFiles) {
        const heavies = [...myRooks, ...myQueens].filter(p => p.sq[0] === f);
        if (heavies.length >= 2) { openFileBattery = { openFile: f, rookSq: heavies[0].sq }; break; }
    }

    // Center tension (opposing pawns attacking each other on c/d/e/f)
    let centerTension = 0;
    for (const mp of myPawns) {
        if (!'cdef'.includes(mp.sq[0])) continue;
        const fi = FILES.indexOf(mp.sq[0]);
        const atkR = absRankOf(relRankOf(mp.sq, me) + 1, me);
        for (const df of [-1, 1]) {
            const tf = fi + df;
            if (tf < 0 || tf > 7) continue;
            const pc = board.get(`${FILES[tf]}${atkR}`);
            if (pc && pc.color === opp && pc.type === 'p') centerTension++;
        }
    }

    // Pawn islands count
    const countIslands = (pf) => {
        let islands = 0, inIsland = false;
        for (let f = 0; f < 8; f++) {
            if (pf[f].length > 0) { if (!inIsland) { islands++; inIsland = true; } }
            else inIsland = false;
        }
        return islands;
    };
    const myIslands = countIslands(myPawnFiles);
    const oppIslands = countIslands(oppPawnFiles);

    // Space (pawns on relRank >= 4 in central files)
    const mySpace = myPawns.filter(p => 'cdef'.includes(p.sq[0]) && relRankOf(p.sq, me) >= 4).length;
    const oppSpace = oppPawns.filter(p => 'cdef'.includes(p.sq[0]) && relRankOf(p.sq, opp) >= 4).length;

    // Majorities
    const myQs = myPawns.filter(p => 'abc'.includes(p.sq[0])).length;
    const oppQs = oppPawns.filter(p => 'abc'.includes(p.sq[0])).length;
    const myKs = myPawns.filter(p => 'fgh'.includes(p.sq[0])).length;
    const oppKs = oppPawns.filter(p => 'fgh'.includes(p.sq[0])).length;

    // Outside passed pawn
    const hasOutsidePasser = myPassers.some(p => 'abhg'.includes(p.sq[0])) && oppPassers.every(p => !'abhg'.includes(p.sq[0]));

    // King centralization (for endgame)
    const kDistCenter = (k) => k ? (Math.abs(3.5 - FILES.indexOf(k.sq[0])) + Math.abs(4.5 - Number(k.sq[1]))) / 7 : 1;
    const kingCenterDiff = kDistCenter(oppKing) - kDistCenter(myKing); // positive = my king closer to center

    // Pure endgame flags
    const pureKp = totalQueens === 0 && totalRooks === 0 && totalMinors === 0;
    const pureRookEnd = totalQueens === 0 && totalMinors === 0 && totalRooks > 0;
    const pureMinorEnd = totalQueens === 0 && totalRooks === 0 && totalMinors > 0;

    return {
        me, opp, myPawns, oppPawns, myMinors, oppMinors, myBishops, oppBishops,
        myKnights, oppKnights, myRooks, oppRooks, myQueens, oppQueens,
        myKing, oppKing, myPawnFiles, oppPawnFiles,
        myMat, oppMat, matDiff: myMat - oppMat, nonPawnMat, totalQueens, totalRooks, totalMinors,
        isEndgame, openFiles, myHalfOpen, oppHalfOpen,
        myCanCastle, oppCanCastle, homeMy, homeOpp, myUndevel, oppUndevel,
        myIqp, oppIqp, myIqpBlockedByOpp: checkBlockade(myIqp, opp), oppIqpBlockedByMe: checkBlockade(oppIqp, me),
        myCarlsbad, oppCarlsbad,
        lockedPairs, chainPointsKs, chainPointsQs, chainTip, chainBase, oppChainBase,
        myHanging, oppHanging, myBackward, oppBackward,
        isOcb, ocbWithHeavy, ocbPureEnd,
        myBadB, oppBadB, myGoodNvsBadB, oppGoodNvsBadB,
        myFianchMissing, oppFianchMissing,
        trueOppCastle, myAttackWing, stormFiles, myStormProgress, oppStormProgress,
        myGreekGift, oppGreekGift,
        myShelter, oppShelter, piecesAtOppKing, piecesAtMyKing,
        myRook7, oppRook7, myPassers, oppPassers,
        myRookBehindOwn, myRookBehindOpp, myRooksConnected, openFileBattery,
        centerTension, myIslands, oppIslands, mySpace, oppSpace,
        myQs, oppQs, myKs, oppKs, hasOutsidePasser, kingCenterDiff,
        pureKp, pureRookEnd, pureMinorEnd
    };
}

const _feat128Cache = new Map();

/**
 * Extracts a normalized, strictly color-mirror-symmetric `Float32Array(128)` relational vector.
 */
export function extractSituationFeatures128(fen, perspectiveColor = null) {
    const board = safeChess(fen);
    if (!board) return new Float32Array(128);
    const me = perspectiveColor || board.turn();
    const cacheKey = `${fen}|${me}`;
    if (_feat128Cache.has(cacheKey)) return _feat128Cache.get(cacheKey);

    const out = new Float32Array(128);
    const f36 = extractPositionFeatures36(fen, me);
    out.set(f36, 0);

    // Real 30 pinned BinProps (color-invariant perspective!)
    try {
        const bp = binPropValues(fen, me);
        for (let i = 0; i < 30; i++) out[36 + i] = bp[i] ? 1 : 0;
    } catch {
        // Keep zeros if unusual FEN
    }

    const s = analyzeBoardStructure(board, me);
    // [66..85] Pawn skeleton relations
    out[66] = s.myIqp ? 1 : 0;
    out[67] = s.oppIqp ? 1 : 0;
    out[68] = s.myIqpBlockedByOpp ? 1 : 0;
    out[69] = s.oppIqpBlockedByMe ? 1 : 0;
    out[70] = s.myCarlsbad ? 1 : 0;
    out[71] = s.oppCarlsbad ? 1 : 0;
    out[72] = Math.min(1, s.lockedPairs.length / 4);
    out[73] = s.chainPointsKs;
    out[74] = s.chainPointsQs;
    out[75] = s.chainPointsKs ? 1 : (s.chainPointsQs ? -1 : 0);
    out[76] = -out[75];
    out[77] = s.myHanging ? 1 : 0;
    out[78] = s.oppHanging ? 1 : 0;
    out[79] = s.myBackward ? 1 : 0;
    out[80] = s.oppBackward ? 1 : 0;
    out[81] = Math.max(-1, Math.min(1, (s.myQs - s.oppQs) / 3));
    out[82] = Math.max(-1, Math.min(1, (s.myKs - s.oppKs) / 3));
    out[83] = Math.max(-1, Math.min(1, (s.oppIslands - s.myIslands) / 3));
    out[84] = Math.min(1, s.centerTension / 4);
    out[85] = s.openFiles.length <= 1 && s.lockedPairs.length >= 2 ? 1 : 0;

    // [86..107] Minor pieces, color complexes & king attack
    out[86] = s.isOcb ? 1 : 0;
    out[87] = s.ocbWithHeavy ? 1 : 0;
    out[88] = s.ocbPureEnd ? 1 : 0;
    out[89] = s.myBadB ? s.myBadB.score : 0;
    out[90] = s.oppBadB ? s.oppBadB.score : 0;
    out[91] = s.myGoodNvsBadB ? 1 : 0;
    out[92] = s.oppGoodNvsBadB ? 1 : 0;
    out[93] = s.myFianchMissing ? 1 : 0;
    out[94] = s.oppFianchMissing ? 1 : 0;
    out[95] = s.myFianchMissing ? Math.min(1, 0.6 + s.piecesAtMyKing * 0.15) : 0;
    out[96] = s.oppFianchMissing ? Math.min(1, 0.6 + s.piecesAtOppKing * 0.15) : 0;
    out[97] = s.trueOppCastle ? 1 : 0;
    out[98] = Math.min(1, s.myStormProgress);
    out[99] = Math.min(1, s.oppStormProgress);
    out[100] = s.myGreekGift ? 1 : 0;
    out[101] = s.oppGreekGift ? 1 : 0;
    out[102] = (s.myBishops.length >= 2 && s.oppBishops.length < 2) ? Math.min(1, 0.4 + s.openFiles.length * 0.2) : 0;
    out[103] = (s.oppBishops.length >= 2 && s.myBishops.length < 2) ? Math.min(1, 0.4 + s.openFiles.length * 0.2) : 0;
    out[104] = s.myShelter;
    out[105] = s.oppShelter;
    out[106] = Math.min(1, s.piecesAtOppKing / 4);
    out[107] = Math.min(1, s.piecesAtMyKing / 4);

    // [108..127] Rook, queen & endgame technique
    out[108] = s.myRook7 ? 1 : 0;
    out[109] = s.oppRook7 ? 1 : 0;
    out[110] = s.myRookBehindOwn ? 1 : 0;
    out[111] = s.myRookBehindOpp ? 1 : 0;
    out[112] = s.myRooksConnected;
    out[113] = s.openFileBattery ? 1 : 0;
    out[114] = s.totalQueens === 0 ? 1 : 0;
    out[115] = s.pureRookEnd ? 1 : 0;
    out[116] = s.pureMinorEnd ? 1 : 0;
    out[117] = s.pureKp ? 1 : 0;
    out[118] = s.hasOutsidePasser ? 1 : 0;
    out[119] = Math.max(-1, Math.min(1, s.kingCenterDiff));
    out[120] = Math.max(-1, Math.min(1, (s.mySpace - s.oppSpace) / 4));
    out[121] = 0; // filled if mobility delta needed
    out[122] = s.myUndevel / 4;
    out[123] = s.oppUndevel / 4;
    out[124] = s.openFiles.filter(f => 'de'.includes(f)).length / 2;
    out[125] = s.isEndgame ? 0 : Math.min(1, s.nonPawnMat / 62);
    out[126] = s.myCanCastle ? 1 : 0;
    out[127] = s.oppCanCastle ? 1 : 0;

    if (_feat128Cache.size > 256) _feat128Cache.clear();
    _feat128Cache.set(cacheKey, out);
    return out;
}

/**
 * Builds the 192-dim input vector for `quietPurposeForest`:
 *   [0..127]  position features before move
 *   [128..159] compact move descriptor (32 dims)
 *   [160..191] PV ΔBinProps (`features(afterPv) - features(before)`) across key structural dims
 */
export function extractMoveDeltaFeatures192(fen, moveUci, { playerColor = null, pvUci = [] } = {}) {
    const out = new Float32Array(192);
    const board = safeChess(fen);
    if (!board) return out;
    const me = playerColor || board.turn();
    const before128 = extractSituationFeatures128(fen, me);
    out.set(before128, 0);

    const f1 = moveUci ? FILES.indexOf(moveUci[0]) : 0;
    const r1 = moveUci ? relRankOf(moveUci.slice(0, 2), me) : 1;
    const f2 = moveUci ? FILES.indexOf(moveUci[2]) : 0;
    const r2 = moveUci ? relRankOf(moveUci.slice(2, 4), me) : 1;

    const sim = safeChess(fen);
    let mv = null;
    if (sim && moveUci && moveUci.length >= 4) {
        try { mv = sim.move({ from: moveUci.slice(0, 2), to: moveUci.slice(2, 4), promotion: moveUci[4] || undefined }); } catch { mv = null; }
    }
    if (mv) {
        const pOrder = ['p', 'n', 'b', 'r', 'q', 'k'];
        const pi = pOrder.indexOf(mv.piece);
        if (pi >= 0) out[128 + pi] = 1;
        out[134] = f1 / 7;
        out[135] = r1 / 8;
        out[136] = f2 / 7;
        out[137] = r2 / 8;
        out[138] = (r2 - r1) / 7;
        out[139] = (Math.abs(3.5 - f1) - Math.abs(3.5 - f2)) / 3.5;
        out[140] = mv.piece === 'p' && (mv.to[0] === 'a' || mv.to[0] === 'h') && r2 === 3 ? 1 : 0;
        out[141] = mv.piece === 'p' && (mv.to[0] === 'b' || mv.to[0] === 'g') && r2 >= 4 ? 1 : 0;
        out[142] = mv.piece === 'p' && 'cdef'.includes(mv.to[0]) ? 1 : 0;
        out[143] = mv.captured ? 1 : 0;
        out[144] = mv.san.includes('+') ? 1 : 0;
        out[145] = (mv.san === 'O-O' || mv.san === 'O-O-O') ? 1 : 0;

        // Play up to 3 PV plies to compute ΔBinProps + structural delta
        const pvSim = safeChess(sim.fen());
        if (pvSim && Array.isArray(pvUci) && pvUci.length > 1) {
            for (let i = 1; i < Math.min(4, pvUci.length); i++) {
                const tok = pvUci[i];
                if (!tok || tok.length < 4) break;
                try {
                    const pm = pvSim.move({ from: tok.slice(0, 2), to: tok.slice(2, 4), promotion: tok[4] || undefined });
                    if (!pm) break;
                } catch { break; }
            }
        }
        const afterFen = pvSim ? pvSim.fen() : sim.fen();
        const after128 = extractSituationFeatures128(afterFen, me);
        // Pack 32 highest-signal ΔBinProps & ΔStructure features into [160..191]
        const deltaIndices = [
            36, 37, 38, 39, 41, 42, 43, 44, 45, 48, 50, 51, 55, 57, 64, 65,
            68, 69, 72, 84, 89, 90, 95, 96, 98, 104, 105, 106, 108, 112, 113, 119
        ];
        for (let k = 0; k < 32; k++) {
            const idx = deltaIndices[k];
            out[160 + k] = after128[idx] - before128[idx];
        }
    }
    return out;
}

/**
 * Evaluates all 32 concrete relational situations strictly verified on the live board,
 * fusing geometric proof scores with `situationForest`, `tradeForest`, and `misconceptionForest`.
 */
export function analyzeChessSituations(fen, perspectiveColor = null, { topLines = [], bestCausal = null, eloBand = 'INTERMEDIATE' } = {}) {
    const board = safeChess(fen);
    if (!board) return { primary: null, secondary: null, candidates: [], tradeDirective: null, misconceptionAlert: null, features128: null };
    const me = perspectiveColor || board.turn();
    const opp = otherColor(me);
    const s = analyzeBoardStructure(board, me);
    const f128 = extractSituationFeatures128(fen, me);
    const moveNum = Number(board.fen().split(/\s+/)[5]) || 1;
    const oppSide = opp === 'w' ? 'White' : 'Black';
    const mySide = me === 'w' ? 'White' : 'Black';

    // Optional forest boost (never overrides board verification — only re-ranks & explains verified situations!)
    const forests = getSituationForests();
    let sitProbs = null, sitTopFeatures = [];
    let tradeForestPick = null;
    let misconceptionForestRisk = null;

    if (forests) {
        const sr = evalForest(forests.situationForest, f128, { trackAttribution: true });
        if (sr) { sitProbs = softmaxProbs(sr.scores); sitTopFeatures = sr.topFeatures; }
        const tr = evalForest(forests.tradeForest, f128);
        if (tr) {
            const tp = softmaxProbs(tr.scores);
            let bestI = 0;
            for (let i = 1; i < tp.length; i++) if (tp[i] > tp[bestI]) bestI = i;
            tradeForestPick = { policy: TRADE_POLICY_IDS[bestI], confidence: Number(tp[bestI].toFixed(3)), probs: tp };
        }
        const mFeat = new Float32Array(131);
        mFeat.set(f128, 0);
        if (eloBand === 'CLUB') mFeat[128] = 1;
        else if (eloBand === 'ADVANCED') mFeat[130] = 1;
        else mFeat[129] = 1;
        const mr = evalForest(forests.misconceptionForest, mFeat);
        if (mr) misconceptionForestRisk = sigmoidProbs(mr.scores);
    }

    const candidates = [];
    const addSit = (id, ruleScore, bindings, extra = {}) => {
        if (ruleScore <= 0) return;
        const idx = SITUATION_IDS.indexOf(id);
        const fBoost = (sitProbs && idx >= 0) ? sitProbs[idx] * 0.45 : 0;
        candidates.push({
            id,
            score: Number((ruleScore + fBoost).toFixed(3)),
            ruleScore: Number(ruleScore.toFixed(3)),
            forestProb: (sitProbs && idx >= 0) ? Number(sitProbs[idx].toFixed(3)) : null,
            bindings,
            tradeRule: extra.tradeRule || 'NEUTRAL',
            preferredBreakFiles: extra.preferredBreakFiles || [],
            kingSafetyOverride: extra.kingSafetyOverride || null,
            misconceptionId: extra.misconceptionId || null,
            topEvidence: sitTopFeatures.map(tf => FEATURE_NAMES_128[tf.index]).filter(Boolean)
        });
    };

    // 1. Carlsbad Minority Attack
    if (s.myCarlsbad) {
        addSit('CARLSBAD_MINORITY_ATTACK', 0.96, {
            minorityPawnSq: s.myCarlsbad.minorityPawnSq,
            minorityTargetSq: s.myCarlsbad.minorityTargetSq,
            halfOpenFile: s.myCarlsbad.halfOpenFile,
            chainPawnSq: s.myCarlsbad.chainPawnSq,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_MINORS',
            preferredBreakFiles: ['b', 'a'],
            misconceptionId: 'WRONG_WING_CHAIN_ATTACK'
        });
    }

    // 2. IQP Owner & 3. Anti-IQP Defender (only meaningful with minor pieces still on the board!)
    // Skip rammed pawn-on-pawn blockades in endgames or where zero adjacent pawns can ever capture onto blockSq.
    const isRammedUnbreakableIqp = (iqp, ownerColor) => {
        if (!iqp?.blockSq) return false;
        const occ = board.get(iqp.blockSq);
        if (!occ || occ.type !== 'p' || occ.color === ownerColor) return false;
        if (s.isEndgame) return true;
        const bi = FILES.indexOf(iqp.blockSq[0]);
        const ownerPawns = ownerColor === me ? s.myPawns : s.oppPawns;
        const hasAdjacentCapturePawn = ownerPawns.some(p => Math.abs(FILES.indexOf(p.sq[0]) - bi) === 1);
        return !hasAdjacentCapturePawn;
    };
    if (s.myIqp && !s.pureKp && !s.pureRookEnd && s.totalMinors >= 2 && !isRammedUnbreakableIqp(s.myIqp, me)) {
        const wing = s.oppKing && FILES.indexOf(s.oppKing.sq[0]) >= 5 ? 'kingside' : 'center';
        const pushR = absRankOf(relRankOf(s.myIqp.pawnSq, me) + 1, me);
        addSit('IQP_OWNER_ATTACK', 0.94, {
            iqpSq: s.myIqp.pawnSq,
            blockadeSq: s.myIqp.blockSq,
            breakSq: `${s.myIqp.file}${pushR}`,
            attackWing: wing,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_MINORS',
            preferredBreakFiles: [s.myIqp.file],
            misconceptionId: 'TRADING_WITH_IQP'
        });
    }
    if (s.oppIqp && !s.pureKp && !s.pureRookEnd && s.totalMinors >= 2 && !isRammedUnbreakableIqp(s.oppIqp, opp)) {
        const candBlock = s.myKnights[0]?.sq || s.myBishops[0]?.sq || 'your knight';
        addSit('ANTI_IQP_BLOCKADE', 0.94, {
            iqpSq: s.oppIqp.pawnSq,
            blockadeSq: s.oppIqp.blockSq,
            blockaderCandidate: candBlock,
            oppSide, mySide
        }, {
            tradeRule: 'TRADE_MINORS',
            preferredBreakFiles: ['b', 'c'],
            misconceptionId: 'IGNORING_BLOCKADE'
        });
    }

    // 4. Fianchetto Missing Guardian Bishop (high priority when enemy exploits the holes!)
    if (s.oppFianchMissing && !s.isEndgame) {
        addSit('FIANCHETTO_COLOR_COMPLEX_HOLES', 0.95, {
            oppKingSq: s.oppFianchMissing.kingSq,
            weakColor: s.oppFianchMissing.weakColor,
            holeSquares: s.oppFianchMissing.holeSquares.slice(0, 2).join(' and '),
            invaderSq: s.oppFianchMissing.invaderSq,
            invaderPiece: s.myBishops.find(b => sqColor(b.sq) === s.oppFianchMissing.weakColor) ? 'bishop' : 'queen',
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_QUEENS',
            preferredBreakFiles: ['h', 'f'],
            kingSafetyOverride: `${oppSide}'s king on ${s.oppFianchMissing.kingSq} lost its ${s.oppFianchMissing.weakColor}-squared fianchetto bishop, leaving lasting holes on ${s.oppFianchMissing.holeSquares.slice(0, 2).join(' and ')}.`,
            misconceptionId: 'GIVING_UP_FIANCHETTO_BISHOP'
        });
    }
    if (s.myFianchMissing && !s.isEndgame) {
        addSit('OWN_FIANCHETTO_COLOR_VULNERABILITY', 0.90, {
            myKingSq: s.myFianchMissing.kingSq,
            weakColor: s.myFianchMissing.weakColor,
            holeSquares: s.myFianchMissing.holeSquares.slice(0, 2).join(' and '),
            oppSide, mySide
        }, {
            tradeRule: 'TRADE_QUEENS',
            kingSafetyOverride: `Your king on ${s.myFianchMissing.kingSq} is missing its ${s.myFianchMissing.weakColor}-squared bishop, so guard ${s.myFianchMissing.holeSquares.slice(0, 2).join(' and ')} carefully.`,
            misconceptionId: 'GIVING_UP_FIANCHETTO_BISHOP'
        });
    }

    // 5. Opposite-Colored Bishops (Middlegame Attack vs Defense vs Endgame Draw!)
    if (s.ocbWithHeavy) {
        const rawTop = topLines?.[0];
        const engineCp = Number.isFinite(rawTop?.cp)
            ? rawTop.cp
            : (Number.isFinite(rawTop?.scoreCp) ? rawTop.scoreCp : null);
        const isOcbDefending = (s.piecesAtMyKing > s.piecesAtOppKing)
            || (engineCp !== null && engineCp <= -35 && s.piecesAtMyKing >= s.piecesAtOppKing)
            || (s.piecesAtMyKing === s.piecesAtOppKing && s.myShelter < s.oppShelter && (engineCp === null || engineCp <= 0));
        if (isOcbDefending) {
            addSit('OPPOSITE_BISHOPS_MIDDLEGAME_DEFENSE', 0.965, {
                myBishopSq: s.myBishops[0].sq,
                oppBishopSq: s.oppBishops[0].sq,
                bishopColor: sqColor(s.myBishops[0].sq),
                oppBishopColor: sqColor(s.oppBishops[0].sq),
                myKingSq: s.myKing?.sq || 'your king',
                oppSide, mySide
            }, {
                tradeRule: 'TRADE_QUEENS',
                misconceptionId: 'TRADING_QUEENS_OCB_ATTACK'
            });
        } else {
            addSit('OPPOSITE_BISHOPS_MIDDLEGAME_ATTACK', 0.965, {
                myBishopSq: s.myBishops[0].sq,
                oppBishopSq: s.oppBishops[0].sq,
                bishopColor: sqColor(s.myBishops[0].sq),
                oppKingSq: s.oppKing?.sq || 'the kingside',
                oppSide, mySide
            }, {
                tradeRule: 'KEEP_QUEENS',
                preferredBreakFiles: ['f', 'h', 'g'],
                misconceptionId: 'TRADING_QUEENS_OCB_ATTACK'
            });
        }
    } else if (s.ocbPureEnd) {
        addSit('OPPOSITE_BISHOPS_ENDGAME_DRAW', 0.98, {
            myBishopSq: s.myBishops[0].sq,
            oppBishopSq: s.oppBishops[0].sq,
            bishopColor: sqColor(s.myBishops[0].sq),
            oppSide, mySide
        }, {
            tradeRule: 'AVOID_SWAPS',
            misconceptionId: 'PASSIVE_KING_ENDGAME'
        });
    }

    // 6. Good Knight vs Bad Bishop
    if (s.myGoodNvsBadB) {
        addSit('GOOD_KNIGHT_VS_BAD_BISHOP', 0.96, {
            goodKnightSq: s.myGoodNvsBadB.knightSq,
            badBishopSq: s.myGoodNvsBadB.badBishopSq,
            outpostSq: s.myGoodNvsBadB.outpostSq,
            fixedColor: s.myGoodNvsBadB.fixedColor,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_MINORS',
            preferredBreakFiles: ['a', 'b', 'c'],
            misconceptionId: 'KEEPING_BAD_BISHOP'
        });
    } else if (s.myBadB && !s.pureKp) {
        addSit('BAD_BISHOP_NEEDS_FREEING', 0.72, {
            badBishopSq: s.myBadB.sq,
            fixedColor: s.myBadB.color,
            blockingPawns: s.myBadB.blockingPawns.slice(0, 2).join(' and '),
            oppSide, mySide
        }, {
            tradeRule: 'TRADE_BAD_BISHOP',
            misconceptionId: 'KEEPING_BAD_BISHOP'
        });
    }

    // 7. True Opposite-Side Castling Pawn Storm
    if (s.trueOppCastle && !s.isEndgame) {
        addSit('OPPOSITE_CASTLING_PAWN_STORM', 0.97, {
            myKingSq: s.myKing.sq,
            oppKingSq: s.oppKing.sq,
            attackWing: s.myAttackWing,
            stormFile: s.stormFiles[1] || 'g',
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_QUEENS',
            preferredBreakFiles: s.stormFiles,
            misconceptionId: 'IGNORING_OPP_CASTLING_RACE'
        });
    }

    // 8. Locked Pawn Chain (Kingside storm vs Queenside break)
    if (s.lockedPairs.length >= 1 && s.chainTip && s.chainBase && !s.trueOppCastle && !s.isEndgame) {
        const hasKsPawn = s.myPawns.some(p => ['f', 'g', 'h'].includes(p.sq[0]));
        const hasGPawn = s.myPawns.some(p => p.sq[0] === 'g');
        const hasQsPawn = s.myPawns.some(p => ['a', 'b', 'c'].includes(p.sq[0]));
        if (s.chainPointsKs && hasKsPawn && hasGPawn) {
            addSit('LOCKED_CHAIN_KINGSIDE_STORM', 0.92, {
                chainTipSq: s.chainTip,
                chainBaseSq: s.chainBase,
                oppChainBaseSq: s.oppChainBase || s.chainTip,
                stormFile: 'g',
                attackWing: 'kingside',
                oppKingSq: s.oppKing?.sq || 'the kingside',
                oppSide, mySide
            }, {
                tradeRule: 'KEEP_MINORS',
                preferredBreakFiles: ['f', 'g', 'h'],
                misconceptionId: 'WRONG_WING_CHAIN_ATTACK'
            });
        } else if (s.chainPointsQs && hasQsPawn) {
            addSit('LOCKED_CHAIN_QUEENSIDE_BREAK', 0.92, {
                chainTipSq: s.chainTip,
                chainBaseSq: s.chainBase,
                oppChainBaseSq: s.oppChainBase || s.chainTip,
                breakFile: s.oppChainBase ? s.oppChainBase[0] : 'c',
                attackWing: 'queenside',
                oppSide, mySide
            }, {
                tradeRule: 'KEEP_MINORS',
                preferredBreakFiles: ['c', 'b', 'a'],
                misconceptionId: 'WRONG_WING_CHAIN_ATTACK'
            });
        }
    }

    // 9. Hanging Pawns
    if (s.myHanging && !s.isEndgame) {
        addSit('HANGING_PAWNS_DYNAMIC_PUSH', 0.96, {
            hangingSqs: s.myHanging.sqs.join(' and '),
            breakSq: s.myHanging.breakSq,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_MINORS',
            preferredBreakFiles: [s.myHanging.targetFile],
            misconceptionId: 'PREMATURE_HANGING_PUSH'
        });
    } else if (s.oppHanging && !s.isEndgame) {
        addSit('HANGING_PAWNS_PRESSURE', 0.91, {
            hangingSqs: s.oppHanging.sqs.join(' and '),
            targetFile: s.oppHanging.targetFile,
            oppSide, mySide
        }, {
            tradeRule: 'TRADE_MINORS',
            misconceptionId: 'PREMATURE_HANGING_PUSH'
        });
    }

    // 10. Backward Pawn on Opponent's Half-Open File
    if (s.oppBackward && !s.pureKp) {
        addSit('BACKWARD_PAWN_HALF_OPEN_FILE', 0.88, {
            backwardSq: s.oppBackward.backwardSq,
            holeSq: s.oppBackward.holeSq,
            halfOpenFile: s.oppBackward.halfOpenFile,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_MINORS',
            misconceptionId: 'IGNORING_BLOCKADE'
        });
    }

    // 11. Rook on 7th Rank Dominance & Rook Behind Passer
    if (s.myRook7) {
        addSit('ROOK_SEVENTH_RANK_DOMINANCE', 0.94, {
            rookSq: s.myRook7.sq,
            seventhRank: me === 'w' ? '7th' : '2nd',
            oppKingSq: s.oppKing?.sq || 'the back rank',
            oppSide, mySide
        }, { tradeRule: 'KEEP_QUEENS', misconceptionId: 'NEGLECTING_BACK_RANK' });
    }
    if (s.isEndgame && (s.myRookBehindOwn || s.myRookBehindOpp)) {
        const rb = s.myRookBehindOwn || s.myRookBehindOpp;
        addSit('ROOK_BEHIND_PASSER_ENDGAME', 0.95, {
            rookSq: rb.rookSq,
            passerSq: rb.passerSq,
            passerFile: rb.passerFile,
            oppSide, mySide
        }, { tradeRule: 'NEUTRAL', misconceptionId: 'ROOK_IN_FRONT_OF_PASSER' });
    }

    // 12. Bishop Pair on Open Board
    if (s.myBishops.length >= 2 && s.oppBishops.length < 2 && s.openFiles.length >= 1) {
        addSit('BISHOP_PAIR_OPEN_BOARD', 0.87, {
            openFileCount: String(s.openFiles.length),
            openFile: s.openFiles[0] || 'e',
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_COLOR_BISHOP',
            preferredBreakFiles: ['c', 'd', 'e', 'f'],
            misconceptionId: 'KEEPING_BAD_BISHOP'
        });
    }

    // 13. Greek Gift Kingside Pressure
    if (s.myGreekGift && !s.isEndgame) {
        addSit('GREEK_GIFT_KINGSIDE_PRESSURE', 0.89, {
            targetSq: s.myGreekGift.targetSq,
            bishopSq: s.myGreekGift.bishopSq,
            oppKingSq: s.myGreekGift.oppKingSq,
            oppSide, mySide
        }, {
            tradeRule: 'KEEP_QUEENS',
            preferredBreakFiles: ['e', 'f', 'h'],
            misconceptionId: 'TRADING_QUEENS_OCB_ATTACK'
        });
    }

    // 14. Open File Battery, Uncastled King, Endgame Squeezes, Material Balance
    if (s.openFileBattery) {
        addSit('OPEN_FILE_BATTERY_DOMINANCE', 0.80, {
            openFile: s.openFileBattery.openFile,
            rookSq: s.openFileBattery.rookSq,
            oppSide, mySide
        }, { tradeRule: 'NEUTRAL' });
    }
    if (!s.isEndgame && moveNum >= 7 && s.oppKing && relRankOf(s.oppKing.sq, opp) === 1 && 'de'.includes(s.oppKing.sq[0]) && s.openFiles.some(f => 'de'.includes(f))) {
        addSit('KING_UNCASTLED_CENTER_PUNISH', 0.84, {
            oppKingSq: s.oppKing.sq,
            openCentralFile: s.openFiles.find(f => 'de'.includes(f)) || 'e',
            oppSide, mySide
        }, { tradeRule: 'KEEP_QUEENS', preferredBreakFiles: ['d', 'e'], misconceptionId: 'DELAYING_CASTLING_OPEN' });
    }
    if (!s.isEndgame && moveNum >= 8 && s.myKing && relRankOf(s.myKing.sq, me) === 1 && 'de'.includes(s.myKing.sq[0]) && !s.myCanCastle) {
        addSit('OWN_KING_UNCASTLED_CENTER', 0.82, { myKingSq: s.myKing.sq, oppSide, mySide }, { tradeRule: 'TRADE_QUEENS', misconceptionId: 'DELAYING_CASTLING_OPEN' });
    }
    if (s.totalQueens === 0 && s.isEndgame && s.matDiff >= 0 && !s.pureKp && !s.ocbPureEnd) {
        addSit('QUEENLESS_TECHNICAL_SQUEEZE', 0.72, {
            myKingSq: s.myKing?.sq || 'the center',
            targetSq: s.oppBackward?.backwardSq || s.oppPassers[0]?.sq || 'the center',
            oppSide, mySide
        }, { tradeRule: 'NEUTRAL', misconceptionId: 'PASSIVE_KING_ENDGAME' });
    }
    if (s.isEndgame && s.hasOutsidePasser && s.myPassers.length > 0) {
        const op = s.myPassers.find(p => 'abhg'.includes(p.sq[0])) || s.myPassers[0];
        addSit('PASSED_PAWN_OUTSIDE_DECOY', 0.83, {
            passerSq: op.sq,
            promSq: `${op.sq[0]}${me === 'w' ? 8 : 1}`,
            oppSide, mySide
        }, { tradeRule: 'SIMPLIFY', misconceptionId: 'PASSIVE_KING_ENDGAME' });
    }
    if (s.matDiff >= 3 && !s.pureKp) {
        addSit('MATERIAL_UP_CLEAN_SIMPLIFICATION', 0.78, { matDiff: String(s.matDiff), oppSide, mySide }, { tradeRule: 'SIMPLIFY' });
    } else if (s.matDiff <= -3 && !s.pureKp) {
        addSit('MATERIAL_DOWN_ACTIVE_COUNTERPLAY', 0.78, { matDiff: String(Math.abs(s.matDiff)), oppSide, mySide }, { tradeRule: 'AVOID_SWAPS', misconceptionId: 'OVERTRADING_WHILE_DOWN' });
    }
    if (!s.isEndgame && s.mySpace - s.oppSpace >= 2) {
        addSit('SPACE_ADVANTAGE_SQUEEZE', 0.65, { strongWing: s.myQs > s.myKs ? 'queenside' : 'center', oppSide, mySide }, { tradeRule: 'KEEP_MINORS' });
    } else if (!s.isEndgame && s.oppSpace - s.mySpace >= 2) {
        addSit('CRAMPED_POSITION_RELIEF', 0.66, { tradePiece: s.myMinors[0] ? (s.myMinors[0].type === 'n' ? 'knight' : 'bishop') : 'minor piece', oppSide, mySide }, { tradeRule: 'TRADE_MINORS' });
    }
    if (!s.isEndgame && moveNum <= 10 && s.oppUndevel - s.myUndevel >= 2 && s.openFiles.some(f => 'de'.includes(f))) {
        addSit('DEVELOPMENT_LEAD_OPEN_CENTER', 0.76, { devLead: String(s.oppUndevel - s.myUndevel), oppSide, mySide }, { tradeRule: 'KEEP_QUEENS', preferredBreakFiles: ['d', 'e'] });
    }
    if (s.centerTension >= 2 && !s.isEndgame) {
        addSit('CENTRAL_BREAK_INITIATIVE', 0.62, { breakSq: 'd5', centerTargetSq: 'e4', oppSide, mySide }, { tradeRule: 'NEUTRAL' });
    }

    candidates.sort((a, b) => b.score - a.score);
    const primary = candidates[0] || null;
    const secondary = candidates.find(c => c.id !== primary?.id && c.ruleScore >= 0.75) || null;

    // Trade directive fuses verified situation rule with tradeForest!
    const tradePolicy = (primary && primary.tradeRule && primary.tradeRule !== 'NEUTRAL')
        ? primary.tradeRule
        : (tradeForestPick?.confidence >= 0.45 ? tradeForestPick.policy : 'NEUTRAL');

    const preferredBreakFiles = [...new Set([
        ...(primary?.preferredBreakFiles || []),
        ...(secondary?.preferredBreakFiles || [])
    ])];

    let misconceptionId = primary?.misconceptionId || null;
    let misconceptionRisk = null;
    if (misconceptionForestRisk) {
        let bestM = -1, bestP = 0.55;
        for (let i = 0; i < misconceptionForestRisk.length; i++) {
            if (misconceptionForestRisk[i] > bestP) { bestP = misconceptionForestRisk[i]; bestM = i; }
        }
        if (bestM >= 0) misconceptionRisk = { id: MISCONCEPTION_IDS[bestM], prob: Number(bestP.toFixed(3)) };
    }

    return {
        primary,
        secondary,
        candidates,
        structure: s,
        features128: f128,
        tradeDirective: {
            policy: tradePolicy,
            forestPolicy: tradeForestPick?.policy || null,
            forestConfidence: tradeForestPick?.confidence ?? null
        },
        preferredBreakFiles,
        misconceptionId,
        misconceptionRisk,
        kingSafetyOverride: primary?.kingSafetyOverride || candidates.find(c => c.kingSafetyOverride)?.kingSafetyOverride || null
    };
}

/**
 * Computes exact prophylactic & situation-aware quiet move explanations using `ΔBinProps` across the PV.
 * Called ahead of legacy `KING_LUFT` so `7. h3` (stopping `...Bg4`) is accurately explained as pin prevention!
 */
export function analyzeQuietMoveDelta(fen, moveUci, { playerColor = null, pvUci = [], situationCtx = null } = {}) {
    const before = safeChess(fen);
    if (!before || !moveUci || moveUci.length < 4) return null;
    const mv = before.move({ from: moveUci.slice(0, 2), to: moveUci.slice(2, 4), promotion: moveUci[4] || undefined });
    if (!mv) return null;
    const afterFen = before.fen();
    before.undo();
    const after = safeChess(afterFen);
    if (!after) return null;

    const mover = mv.color;
    const opp = otherColor(mover);
    const rrTo = relRankOf(mv.to, mover);
    const moveNum = Number(before.fen().split(/\s+/)[5]) || 1;
    const sitCtx = situationCtx || analyzeChessSituations(fen, mover);
    const primaryId = sitCtx?.primary?.id || '';

    // 1. PROPHYLAXIS_PIN_STOP: edge pawn push (h3/a3/h6/a6) blocking enemy bishop (pin!) or knight (harassment!) from g4/b4/g5/b5!
    if (mv.piece === 'p' && !mv.captured && rrTo === 3 && (mv.to[0] === 'h' || mv.to[0] === 'a')) {
        const targetFile = mv.to[0] === 'h' ? 'g' : 'b';
        const preventedSq = `${targetFile}${absRankOf(4, mover)}`;
        const knightSq = `${mv.to[0] === 'h' ? 'f' : 'c'}${absRankOf(3, mover)}`;
        const knightPiece = before.get(knightSq);
        const enemyBishops = geometricAttackers(before, preventedSq, opp).filter(a => a.type === 'b');
        const enemyKnights = geometricAttackers(before, preventedSq, opp).filter(a => a.type === 'n');
        // Also check if Black's bishop on c8/f8/c1/f1 has a clear diagonal to g4/b4/g5/b5!
        let attacker = enemyBishops[0] || null;
        if (!attacker) {
            const bSqStart = `${mv.to[0] === 'h' ? 'c' : 'f'}${opp === 'w' ? 1 : 8}`;
            const bStart = before.get(bSqStart);
            if (bStart && bStart.color === opp && bStart.type === 'b') {
                // Check clear diagonal? Even simpler: geometricAttackers already handles clear rays, so fall back to knight only if no enemy bishop can reach
            }
        }
        if (!attacker) attacker = enemyKnights[0] || null;
        if (attacker && !before.get(preventedSq)) {
            let protectedName = null;
            let protectedSq = null;
            let isTruePin = false;
            if (attacker.type === 'b') {
                if (knightPiece && knightPiece.color === mover && (knightPiece.type === 'n' || knightPiece.type === 'b')) {
                    protectedName = knightPiece.type === 'n' ? 'knight' : 'bishop';
                    protectedSq = knightSq;
                    // Verify a real diagonal pin ray exists behind knightSq (friendly k/q/r with no enemy blocker in between).
                    const pf = FILES.indexOf(preventedSq[0]);
                    const pr = Number(preventedSq[1]);
                    const kf = FILES.indexOf(knightSq[0]);
                    const kr = Number(knightSq[1]);
                    const df = Math.sign(kf - pf);
                    const dr = Math.sign(kr - pr);
                    if (df !== 0 && dr !== 0) {
                        let cf = kf + df;
                        let cr = kr + dr;
                        while (cf >= 0 && cf <= 7 && cr >= 1 && cr <= 8) {
                            const behindOcc = before.get(`${FILES[cf]}${cr}`);
                            if (behindOcc) {
                                if (behindOcc.color === mover && (behindOcc.type === 'k' || behindOcc.type === 'q' || behindOcc.type === 'r')) {
                                    isTruePin = true;
                                } else if (behindOcc.color === opp) {
                                    break;
                                }
                            }
                            cf += df;
                            cr += dr;
                        }
                    }
                }
            } else {
                // Enemy knight landing on preventedSq: check which friendly minor/major piece it would ACTUALLY attack!
                const pf = FILES.indexOf(preventedSq[0]);
                const pr = Number(preventedSq[1]);
                const knightOffsets = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
                let bestVal = 0;
                for (const [df, dr] of knightOffsets) {
                    const tf = pf + df;
                    const tr = pr + dr;
                    if (tf < 0 || tf > 7 || tr < 1 || tr > 8) continue;
                    const tSq = `${FILES[tf]}${tr}`;
                    const occ = before.get(tSq);
                    if (occ && occ.color === mover && occ.type !== 'p' && occ.type !== 'k') {
                        const v = PIECE_VALUES[occ.type] || 0;
                        if (v > bestVal) {
                            bestVal = v;
                            protectedName = occ.type === 'n' ? 'knight' : (occ.type === 'b' ? 'bishop' : (occ.type === 'r' ? 'rook' : 'queen'));
                            protectedSq = tSq;
                        }
                    }
                }
            }
            return {
                kind: 'PROPHYLAXIS_PIN_STOP',
                targetSq: preventedSq,
                detailPiece: attacker.type === 'b' ? 'bishop' : 'knight',
                enemyFromSq: attacker.sq,
                protectedPiece: protectedName,
                protectedSq,
                isTruePin,
                beforeReach: 0,
                afterReach: 0
            };
        }
    }

    // 2. COLOR_COMPLEX_INVASION: bishop or queen invading enemy missing-fianchetto weak squares (e.g. Bh6!)
    if (sitCtx?.candidates?.some(c => c.id === 'FIANCHETTO_COLOR_COMPLEX_HOLES') && (mv.piece === 'b' || mv.piece === 'q') && !mv.captured) {
        const fc = sitCtx.candidates.find(c => c.id === 'FIANCHETTO_COLOR_COMPLEX_HOLES');
        if (fc?.bindings?.weakColor && sqColor(mv.to) === fc.bindings.weakColor) {
            const oppK = fc.bindings.oppKingSq;
            if (oppK && Math.abs(FILES.indexOf(mv.to[0]) - FILES.indexOf(oppK[0])) <= 2 && Math.abs(Number(mv.to[1]) - Number(oppK[1])) <= 3) {
                return {
                    kind: 'COLOR_COMPLEX_INVASION',
                    targetSq: mv.to,
                    detailPiece: fc.bindings.weakColor,
                    oppKingSq: oppK,
                    beforeReach: 0,
                    afterReach: 0
                };
            }
        }
    }

    // 3. MINORITY_ATTACK_PUSH: b4-b5 / a4-a5 pushing in Carlsbad structure
    if (primaryId === 'CARLSBAD_MINORITY_ATTACK' && mv.piece === 'p' && !mv.captured && (mv.to[0] === 'b' || mv.to[0] === 'a')) {
        const cTarget = sitCtx.primary.bindings?.minorityTargetSq || `c${absRankOf(6, mover)}`;
        return {
            kind: 'MINORITY_ATTACK_PUSH',
            targetSq: cTarget,
            detailPiece: 'pawn',
            beforeReach: 0,
            afterReach: 0
        };
    }

    // 4. PAWN_STORM_ADVANCE: wing pawn push toward enemy king in opposite castling or locked chain
    if ((primaryId === 'LOCKED_CHAIN_KINGSIDE_STORM' || primaryId === 'OPPOSITE_CASTLING_PAWN_STORM') && mv.piece === 'p' && !mv.captured) {
        const wingFiles = sitCtx.primary.preferredBreakFiles || ['f', 'g', 'h'];
        if (wingFiles.includes(mv.to[0]) && rrTo >= 4) {
            return {
                kind: 'PAWN_STORM_ADVANCE',
                targetSq: mv.to,
                detailPiece: sitCtx.primary.bindings?.attackWing || 'kingside',
                oppKingSq: sitCtx.primary.bindings?.oppKingSq || '',
                beforeReach: 0,
                afterReach: 0
            };
        }
    }

    // 5. CHAIN_BASE_BREAK: pawn push challenging base of enemy locked chain
    if ((primaryId === 'LOCKED_CHAIN_QUEENSIDE_BREAK' || primaryId === 'LOCKED_CHAIN_KINGSIDE_STORM') && mv.piece === 'p') {
        const oppBase = sitCtx.primary.bindings?.oppChainBaseSq;
        if (oppBase && Math.abs(FILES.indexOf(mv.to[0]) - FILES.indexOf(oppBase[0])) === 1 && relRankOf(oppBase, mover) - rrTo === 1) {
            return {
                kind: 'CHAIN_BASE_BREAK',
                targetSq: oppBase,
                detailPiece: 'pawn',
                beforeReach: 0,
                afterReach: 0
            };
        }
    }

    // 6. IQP_BLOCKADE: piece landing right in front of enemy IQP
    if (sitCtx?.candidates?.some(c => c.id === 'ANTI_IQP_BLOCKADE') && mv.piece !== 'p' && mv.piece !== 'k') {
        const aiq = sitCtx.candidates.find(c => c.id === 'ANTI_IQP_BLOCKADE');
        if (aiq?.bindings?.blockadeSq === mv.to) {
            return {
                kind: 'IQP_BLOCKADE',
                targetSq: aiq.bindings.iqpSq,
                detailPiece: 'pawn',
                beforeReach: 0,
                afterReach: 0
            };
        }
    }

    // 7. PROPHYLAXIS_BREAK_STOP: quiet move in opening/middlegame that disables an enemy central pawn break
    if (moveNum >= 5 && moveNum <= 30 && !mv.captured && !mv.san.includes('+')) {
        try {
            const oppBreaksBefore = evaluatePawnBreaks(before.fen().replace(/ [wb] /, ` ${opp} `), opp)?.soundLevers || [];
            const oppBreaksAfter = evaluatePawnBreaks(after.fen().replace(/ [wb] /, ` ${opp} `), opp)?.soundLevers || [];
            const stopped = oppBreaksBefore.find(b => 'cdef'.includes(b.to[0]) && !oppBreaksAfter.some(a => a.san === b.san));
            if (stopped) {
                return {
                    kind: 'PROPHYLAXIS_BREAK_STOP',
                    targetSq: stopped.to,
                    detailPiece: stopped.san,
                    beforeReach: oppBreaksBefore.length,
                    afterReach: oppBreaksAfter.length
                };
            }
        } catch {
            // Skip break probe if unusual turn flip
        }
    }

    // 8. Forest-backed PV ΔBinProps fallback check for subtle quiet moves
    const forests = getSituationForests();
    if (forests?.quietPurposeForest && Array.isArray(pvUci) && pvUci.length >= 2) {
        const x192 = extractMoveDeltaFeatures192(fen, moveUci, { playerColor: mover, pvUci });
        const qr = evalForest(forests.quietPurposeForest, x192);
        if (qr) {
            const qp = softmaxProbs(qr.scores);
            let bestI = 0;
            for (let i = 1; i < qp.length; i++) if (qp[i] > qp[bestI]) bestI = i;
            if (qp[bestI] >= 0.42) {
                return {
                    kind: QUIET_PURPOSE_IDS[bestI],
                    targetSq: mv.to,
                    detailPiece: mv.piece,
                    forestConfidence: Number(qp[bestI].toFixed(3)),
                    beforeReach: 0,
                    afterReach: 0,
                    fromForest: true
                };
            }
        }
    }

    return null;
}
