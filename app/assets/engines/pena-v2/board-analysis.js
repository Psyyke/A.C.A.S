// Board and move analysis for Pena: piece safety, static exchange checks, win-probability curves, and 2-ply tactical deltas.
// Runs deterministically in chess.js without any language model calls.

import { Chess } from '../libraries/chessjs/chess.js';
import { effectiveDefenders, pinAwareSee, relativePins as rawRelativePins } from './binprop-chess.js';
import { detectTheoreticalEndgame } from './endgame-theory.js';

const FILES = 'abcdefgh';
export const PIECE_NAMES = Object.freeze({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' });
export const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
const KEY_BOARD_SQUARES = new Set([
    'c3', 'd3', 'e3', 'f3',
    'c4', 'd4', 'e4', 'f4', 'g4', 'b4',
    'c5', 'd5', 'e5', 'f5', 'g5', 'b5',
    'c6', 'd6', 'e6', 'f6'
]);

export const otherColor = c => (c === 'b' ? 'w' : 'b');
export const colorName = c => (c === 'b' ? 'Black' : 'White');

export function safeChess(fen) {
    if (typeof fen !== 'string' || !fen.trim()) return null;
    try {
        const b = new Chess();
        return b.load(fen.trim()) ? b : null;
    } catch {
        return null;
    }
}

export function isValidSquare(sq) {
    return typeof sq === 'string' && /^[a-h][1-8]$/.test(sq.trim());
}

export function flipTurnFen(fen, wantColor = null) {
    const b = safeChess(fen);
    if (!b) return null;
    const target = wantColor || otherColor(b.turn());
    if (target === b.turn()) return b.fen();
    if (b.in_check()) return null;
    const parts = b.fen().split(/\s+/);
    parts[1] = target;
    parts[3] = '-';
    const flipped = parts.join(' ');
    const check = safeChess(flipped);
    return check ? check.fen() : null;
}

/**
 * Lichess / ACT-Eval (arXiv:2608.04240 Eq. A.1) Win-Probability curve [0..100].
 * Cures centipawn distortion in already-decided positions (e.g. -1200 -> -1500 is ΔW < 0.4%).
 */
export function cpToWinProb(cp, mate = null) {
    if (Number.isFinite(mate) && mate !== 0) {
        return mate > 0 ? 100 : 0;
    }
    if (!Number.isFinite(cp)) return 50;
    const clamped = Math.max(-4000, Math.min(4000, cp));
    return 100 / (1 + Math.exp(-0.00368208 * clamped));
}

export function computeWinProbLoss(beforeCp, afterCp, { beforeMate = null, afterMate = null } = {}) {
    const wBefore = cpToWinProb(beforeCp, beforeMate);
    const wAfter = cpToWinProb(afterCp, afterMate);
    return {
        winProbBefore: Number(wBefore.toFixed(2)),
        winProbAfter: Number(wAfter.toFixed(2)),
        wpLoss: Number(Math.max(0, wBefore - wAfter).toFixed(2)),
        wpGain: Number(Math.max(0, wAfter - wBefore).toFixed(2))
    };
}

export function classifyWinProbMove({
    beforeCp = null,
    afterCp = null,
    beforeMate = null,
    afterMate = null,
    isForcedOnlyMove = false
} = {}) {
    const { winProbBefore, winProbAfter, wpLoss, wpGain } = computeWinProbLoss(beforeCp, afterCp, { beforeMate, afterMate });
    if (isForcedOnlyMove) {
        return { verdict: 'FORCED_ONLY_MOVE', winProbBefore, winProbAfter, wpLoss: 0, wpGain };
    }
    // Already dead-lost (<= 6% win prob before and after): cannot "let opponent back into the fight".
    if (winProbBefore <= 6 && winProbAfter <= 6) {
        return { verdict: 'ALREADY_LOST', winProbBefore, winProbAfter, wpLoss, wpGain };
    }
    if (wpLoss >= 20) return { verdict: 'BLUNDER', winProbBefore, winProbAfter, wpLoss, wpGain };
    if (wpLoss >= 10) return { verdict: 'MISTAKE', winProbBefore, winProbAfter, wpLoss, wpGain };
    if (wpLoss >= 5) return { verdict: 'INACCURACY', winProbBefore, winProbAfter, wpLoss, wpGain };
    return { verdict: 'SOUND', winProbBefore, winProbAfter, wpLoss, wpGain };
}

/**
 * Exact 2D ray collinearity & strict intermediate squares between `sqA` and `sqB`.
 * Returns [] if not aligned on a rank, file, or diagonal, or if adjacent/identical.
 */
export function squaresStrictlyBetween(sqA, sqB) {
    if (!isValidSquare(sqA) || !isValidSquare(sqB) || sqA === sqB) return [];
    const f1 = FILES.indexOf(sqA[0]), r1 = Number(sqA[1]);
    const f2 = FILES.indexOf(sqB[0]), r2 = Number(sqB[1]);
    const df = f2 - f1, dr = r2 - r1;
    const aligned = df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr);
    if (!aligned) return [];
    const stepF = Math.sign(df), stepR = Math.sign(dr);
    const out = [];
    let f = f1 + stepF, r = r1 + stepR;
    while (f !== f2 || r !== r2) {
        out.push(`${FILES[f]}${r}`);
        f += stepF;
        r += stepR;
    }
    return out;
}

export function sliderMatchesRay(pieceType, sqA, sqB) {
    if (!isValidSquare(sqA) || !isValidSquare(sqB) || sqA === sqB) return false;
    const df = Math.abs(FILES.indexOf(sqB[0]) - FILES.indexOf(sqA[0]));
    const dr = Math.abs(Number(sqB[1]) - Number(sqA[1]));
    if (pieceType === 'b') return df === dr && df > 0;
    if (pieceType === 'r') return (df === 0 || dr === 0) && (df + dr > 0);
    if (pieceType === 'q') return (df === dr || df === 0 || dr === 0) && (df + dr > 0);
    return false;
}

export function listPieces(board) {
    const out = [];
    const grid = board.board();
    for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
            const cell = grid[r][f];
            if (!cell) continue;
            out.push({
                sq: `${FILES[f]}${8 - r}`,
                type: cell.type,
                color: cell.color,
                name: PIECE_NAMES[cell.type]
            });
        }
    }
    return out;
}

export function geometricAttackers(board, targetSq, attackerColor) {
    if (!board || !isValidSquare(targetSq)) return [];
    const tf = FILES.indexOf(targetSq[0]);
    const tr = Number(targetSq[1]) - 1;
    const out = [];
    const check = (f, r, types) => {
        if (f < 0 || f > 7 || r < 0 || r > 7) return;
        const s = `${FILES[f]}${r + 1}`;
        const p = board.get(s);
        if (p && p.color === attackerColor && types.includes(p.type)) {
            out.push({ sq: s, type: p.type, color: p.color, name: PIECE_NAMES[p.type] });
        }
    };
    const pawnRank = attackerColor === 'w' ? tr - 1 : tr + 1;
    check(tf - 1, pawnRank, ['p']);
    check(tf + 1, pawnRank, ['p']);
    for (const [df, dr] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
        check(tf + df, tr + dr, ['n']);
    }
    for (let df = -1; df <= 1; df++) {
        for (let dr = -1; dr <= 1; dr++) {
            if (df || dr) check(tf + df, tr + dr, ['k']);
        }
    }
    const rays = [
        [1, 0, ['r', 'q']], [-1, 0, ['r', 'q']], [0, 1, ['r', 'q']], [0, -1, ['r', 'q']],
        [1, 1, ['b', 'q']], [1, -1, ['b', 'q']], [-1, 1, ['b', 'q']], [-1, -1, ['b', 'q']]
    ];
    for (const [df, dr, types] of rays) {
        let f = tf + df, r = tr + dr;
        while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
            const s = `${FILES[f]}${r + 1}`;
            const p = board.get(s);
            if (p) {
                if (p.color === attackerColor && types.includes(p.type)) {
                    out.push({ sq: s, type: p.type, color: p.color, name: PIECE_NAMES[p.type] });
                }
                break;
            }
            f += df;
            r += dr;
        }
    }
    return out;
}

export function resolveMove(board, token) {
    if (!board || !token) return null;
    const raw = String(token).trim()
        .replace(/^\d+\.+\s*/, '')
        .replace(/^\.{1,3}/, '')
        .replace(/[!?]+$/, '');
    if (!raw) return null;
    const legal = board.moves({ verbose: true });
    const low = raw.toLowerCase();
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(low)) {
        const byUci = legal.find(m => `${m.from}${m.to}${m.promotion || ''}` === low);
        if (byUci) return byUci;
    }
    const strip = s => s.replace(/[+#]+$/, '');
    const stripped = strip(raw);
    return legal.find(m => m.san === raw)
        || legal.find(m => strip(m.san) === stripped)
        || legal.find(m => strip(m.san).toLowerCase() === stripped.toLowerCase())
        || null;
}

function cleanRelativePins(fen, color) {
    const board = safeChess(fen);
    if (!board) return [];
    let pins = [];
    try {
        pins = rawRelativePins(fen, color) || [];
    } catch {
        return [];
    }
    return pins.filter(pin => {
        if (!pin) return false;
        // Reject any "pin" where the pinned piece can legally capture the pinner itself along the ray without losing material (e.g. Bxc6 bxa6/bxc6)!
        const canCapturePinner = geometricAttackers(board, pin.pinner, color).some(a => a.sq === pin.pinned);
        if (canCapturePinner && (PIECE_VALUES[pin.pinnerType] || 0) >= (PIECE_VALUES[pin.pinnedType] || 0)) {
            return false;
        }
        if (pin.pinnedType !== 'p') return true;
        if (!(pin.pinner?.[0] === pin.pinned?.[0] && pin.pinned?.[0] === pin.behind?.[0])) return true;
        const opp = otherColor(color);
        return geometricAttackers(board, pin.pinned, color) !== null && (() => {
            const pf = FILES.indexOf(pin.pinned[0]);
            const pr = Number(pin.pinned[1]);
            const nr = color === 'w' ? pr + 1 : pr - 1;
            if (nr < 1 || nr > 8) return false;
            for (const df of [-1, 1]) {
                if (pf + df < 0 || pf + df > 7) continue;
                const diagSq = `${FILES[pf + df]}${nr}`;
                const occ = board.get(diagSq);
                if (occ && occ.color === opp) return true;
                if (occ && occ.color === color && geometricAttackers(board, diagSq, opp).length > 0) return true;
            }
            return false;
        })();
    });
}

export function safeSee(fen, fromSq, toSq, boardHint = null) {
    try {
        const b = boardHint || safeChess(fen);
        if (b) {
            const mover = b.get(fromSq);
            const target = b.get(toSq);
            if (mover && !target && geometricAttackers(b, toSq, otherColor(mover.color)).length === 0) {
                return 0;
            }
        }
        return pinAwareSee(fen, fromSq, toSq);
    } catch {
        return 0;
    }
}

function safeRealDefenders(fen, sq, color) {
    try {
        const res = effectiveDefenders(fen, sq, color);
        return Array.isArray(res?.real) ? res.real : [];
    } catch {
        const b = safeChess(fen);
        return b ? geometricAttackers(b, sq, color).map(a => a.sq) : [];
    }
}

export function isIsolatedPawn(board, sq) {
    if (!board || !isValidSquare(sq)) return false;
    const occ = board.get(sq);
    if (!occ || occ.type !== 'p') return false;
    const f = FILES.indexOf(sq[0]);
    for (const p of listPieces(board)) {
        if (p.color === occ.color && p.type === 'p' && Math.abs(FILES.indexOf(p.sq[0]) - f) === 1) {
            return false;
        }
    }
    return true;
}

/**
 * Checks whether capturing on `targetSq` with `attackerMove` forces opponent pawn recapture that creates doubled pawns.
 */
function causesDoubledPawnsOnRecapture(boardAfter, targetSq, targetColor) {
    const pawnRecaps = boardAfter.moves({ verbose: true }).filter(m => m.to === targetSq && m.piece === 'p');
    if (!pawnRecaps.length) return null;
    const nonPawnRecaps = boardAfter.moves({ verbose: true }).filter(m => m.to === targetSq && m.piece !== 'p' && m.piece !== 'k');
    if (nonPawnRecaps.length > 0) return null;
    const destFile = targetSq[0];
    const existingFriendlyPawnOnDestFile = listPieces(boardAfter).some(
        p => p.color === targetColor && p.type === 'p' && p.sq[0] === destFile
    );
    if (!existingFriendlyPawnOnDestFile) return null;
    return {
        recaptureSan: pawnRecaps[0].san,
        file: destFile
    };
}

/**
 * Core Counterfactual Move Causality Engine (< 2 ms).
 * Answers two GM questions deterministically on `chess.js`:
 *   1. Null-Move Defensive Delta: What opponent threat existed before `moveInput` that `moveInput` stopped?
 *   2. Proactive 1-Ply & 2-Ply Threat Delta: What does `moveInput` newly threaten next (or hang/abandon)?
 */
const _causalityCache = new Map();

export function analyzeMoveCausality(fen, moveInput, {
    playerColor = 'w',
    evalBeforeCp = null,
    evalAfterCp = null,
    beforeMate = null,
    afterMate = null
} = {}) {
    const canCache = evalBeforeCp === null && evalAfterCp === null && beforeMate === null && afterMate === null;
    const rawMoveKey = typeof moveInput === 'object' && moveInput?.from && moveInput?.to
        ? `${moveInput.from}${moveInput.to}${moveInput.promotion || ''}`
        : String(moveInput || '');
    const cacheKey = canCache ? `${fen}|${rawMoveKey}|${playerColor}` : '';
    if (canCache && _causalityCache.has(cacheKey)) return _causalityCache.get(cacheKey);

    const before = safeChess(fen);
    if (!before) return { ok: false, error: 'INVALID_FEN' };

    const legalBefore = before.moves({ verbose: true });
    const mv = typeof moveInput === 'object' && moveInput?.from && moveInput?.to
        ? resolveMove(before, `${moveInput.from}${moveInput.to}${moveInput.promotion || ''}`)
        : resolveMove(before, moveInput);
    if (!mv) {
        return { ok: false, error: 'ILLEGAL_MOVE', requestedMove: String(moveInput || ''), turn: before.turn() };
    }

    const mover = mv.color;
    const opp = otherColor(mover);
    const wasInCheck = before.in_check();
    const checkingPiecesBefore = wasInCheck
        ? (() => {
            const kPiece = listPieces(before).find(p => p.color === mover && p.type === 'k');
            return kPiece ? geometricAttackers(before, kPiece.sq, opp) : [];
        })()
        : [];
    const isCheckEvasion = wasInCheck;
    const capturesChecker = Boolean(mv.captured && checkingPiecesBefore.some(c => c.sq === mv.to));
    const evasionKind = isCheckEvasion
        ? (capturesChecker ? 'capture_checker' : (mv.piece === 'k' ? 'king_flight' : 'interpose_check'))
        : null;
    const isForcedOnlyMove = legalBefore.length === 1;
    const targetWasDefended = Boolean(mv.captured && safeRealDefenders(before.fen(), mv.to, opp).length > 0);
    const seePawns = safeSee(before.fen(), mv.from, mv.to);

    const after = safeChess(before.fen());
    after.move(mv);
    const afterFen = after.fen();

    const givesMate = after.in_checkmate();
    const givesCheck = !givesMate && after.in_check();
    const oppKingAfter = givesCheck ? listPieces(after).find(p => p.color === opp && p.type === 'k') : null;
    const isDiscoveredCheck = Boolean(
        givesCheck
        && oppKingAfter
        && !geometricAttackers(after, oppKingAfter.sq, mover).some(a => a.sq === mv.to)
    );
    const causesStalemate = after.in_stalemate();

    // 1. Landing square safety after move
    const defendersOnDest = safeRealDefenders(afterFen, mv.to, mover);
    const attackersOnDest = geometricAttackers(after, mv.to, opp);
    const moverVal = PIECE_VALUES[mv.piece] || 0;
    const capVal = mv.captured ? (PIECE_VALUES[mv.captured] || 0) : 0;

    let hangsMovedPiece = null;
    if (!givesMate && attackersOnDest.length > 0) {
        const oppRecaps = after.moves({ verbose: true }).filter(r => r.to === mv.to);
        if (oppRecaps.length > 0) {
            const cheapest = oppRecaps.slice().sort((a, b) => (PIECE_VALUES[a.piece] || 0) - (PIECE_VALUES[b.piece] || 0))[0];
            const cheapestVal = PIECE_VALUES[cheapest.piece] || 0;
            if (seePawns < 0 || (defendersOnDest.length === 0 && moverVal > capVal) || (capVal === 0 && cheapestVal < moverVal)) {
                hangsMovedPiece = {
                    recaptureSan: cheapest.san,
                    recaptureFrom: cheapest.from,
                    recapturePiece: PIECE_NAMES[cheapest.piece],
                    defendersCount: defendersOnDest.length,
                    attackersCount: attackersOnDest.length,
                    netLossPawns: Math.max(1, -seePawns || (moverVal - capVal))
                };
            }
        }
    }

    // 2. Abandoned defenses (friendly pieces/pawns that lost their last unpinned defender and are now attacked)
    const abandonedDefenses = [];
    for (const p of listPieces(after)) {
        if (p.color !== mover || p.type === 'k' || p.sq === mv.to) continue;
        const atksAfter = geometricAttackers(after, p.sq, opp);
        if (!atksAfter.length) continue;
        const defsAfter = safeRealDefenders(afterFen, p.sq, mover);
        if (defsAfter.length > 0) continue;
        const defsBefore = safeRealDefenders(before.fen(), p.sq, mover);
        if (defsBefore.length > 0) {
            abandonedDefenses.push({
                sq: p.sq,
                piece: p.type,
                pieceName: p.name,
                attackers: atksAfter.map(a => ({ sq: a.sq, pieceName: a.name }))
            });
        }
    }

    // 3. Null-Move Defensive Delta (compare opponent threats before vs after)
    let evadesCapture = null;
    let interposesRay = null;
    let addsDefender = null;
    let parriesMate = false;
    let parriedThreat = null;
    let parryKind = null;

    const beforeAtksOnOrigin = geometricAttackers(before, mv.from, opp);
    const beforeDefsOnOrigin = safeRealDefenders(before.fen(), mv.from, mover);
    if (mv.piece !== 'k' && beforeAtksOnOrigin.length > 0 && !hangsMovedPiece) {
        const lowerAttacker = beforeAtksOnOrigin.find(a => (PIECE_VALUES[a.type] || 0) < moverVal);
        const worstSeeOnOrigin = Math.max(...beforeAtksOnOrigin.map(a => {
            if (a.type === 'k' && beforeDefsOnOrigin.length > 0) return -99;
            return safeSee(flipTurnFen(before.fen(), opp) || before.fen(), a.sq, mv.from);
        }));
        // Require a real loss threat or challenged minor/major piece (never a king nudging a defended piece!)
        const challengedPiece = moverVal >= 3 && beforeAtksOnOrigin.some(a => a.type !== 'k');
        if (beforeDefsOnOrigin.length === 0 || lowerAttacker || worstSeeOnOrigin > 0 || challengedPiece) {
            const primaryAtk = lowerAttacker || beforeAtksOnOrigin.find(a => a.type !== 'k') || beforeAtksOnOrigin[0];
            // Only credit "moves out of the line of fire" if primaryAtk is NOT still attacking mv.to!
            const stillHitBySame = geometricAttackers(after, mv.to, opp).some(a => a.sq === primaryAtk.sq);
            if (!stillHitBySame) {
                evadesCapture = {
                    from: mv.from,
                    to: mv.to,
                    pieceName: PIECE_NAMES[mv.piece],
                    attackerSq: primaryAtk.sq,
                    attackerPiece: primaryAtk.name,
                    wasUndefended: beforeDefsOnOrigin.length === 0
                };
            }
        }
    }

    // Strict geometric ray interposition: mv.to MUST lie strictly between an enemy slider and a friendly attacked piece/king!
    // Never credit stepping onto a hanging square as a defensive ray interposition.
    if (!hangsMovedPiece) {
        for (const ep of listPieces(before)) {
            if (ep.color !== opp || !['b', 'r', 'q'].includes(ep.type)) continue;
            for (const fp of listPieces(before)) {
                if (fp.color !== mover || fp.sq === mv.from) continue;
                if (!sliderMatchesRay(ep.type, ep.sq, fp.sq)) continue;
                const between = squaresStrictlyBetween(ep.sq, fp.sq);
                if (!between.includes(mv.to)) continue;
                // Verify ray was completely unobstructed before the move!
                const wasClear = between.every(s => !before.get(s));
                if (wasClear) {
                    interposesRay = {
                        blockerSq: mv.to,
                        blockerPiece: PIECE_NAMES[mv.piece],
                        sliderSq: ep.sq,
                        sliderPiece: ep.name,
                        protectedSq: fp.sq,
                        protectedPiece: fp.name,
                        raySquares: [ep.sq, ...between, fp.sq]
                    };
                    break;
                }
            }
            if (interposesRay) break;
        }
    }

    // Check if move newly defends an attacked friendly piece (without hanging itself)
    if (!hangsMovedPiece && !interposesRay) {
        for (const fp of listPieces(after)) {
            if (fp.color !== mover || fp.type === 'k' || fp.sq === mv.to) continue;
            const oppAtks = geometricAttackers(after, fp.sq, opp);
            if (!oppAtks.length) continue;
            const defsBefore = safeRealDefenders(before.fen(), fp.sq, mover);
            const defsAfter = safeRealDefenders(afterFen, fp.sq, mover);
            if (defsAfter.length > defsBefore.length && defsBefore.length === 0) {
                addsDefender = {
                    defendedSq: fp.sq,
                    defendedPiece: fp.name,
                    attackerSq: oppAtks[0].sq,
                    attackerPiece: oppAtks[0].name
                };
                break;
            }
        }
    }

    if (!before.in_check() && !givesMate && !hangsMovedPiece) {
        const beforeThreats = evaluateImmediateThreats(before.fen(), mover);
        const topMateThreat = (beforeThreats.threats || []).find(t =>
            t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET'
        );
        if (topMateThreat) {
            const afterThreats = evaluateImmediateThreats(afterFen, mover);
            const stillHasMate = (afterThreats.threats || []).some(t =>
                t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET'
            );
            const abandonedSqs = new Set(abandonedDefenses.map(d => d.sq));
            const allowsCrushingPunishment = (afterThreats.threats || []).some(t =>
                t.kind === 'ROYAL_FORK_CHECK'
                || (t.kind === 'WINNING_CAPTURE' && t.seeGain >= 3 && (
                    (t.to === topMateThreat.to && t.to !== mv.to)
                    || (t.to === mv.to && seePawns < 0)
                    || abandonedSqs.has(t.to)
                ))
            );
            if (!stillHasMate && !allowsCrushingPunishment) {
                parriesMate = true;
                parriedThreat = topMateThreat;
                if (mv.to === topMateThreat.from) {
                    parryKind = 'captured_attacker';
                } else if (mv.piece === 'p' && Array.isArray(topMateThreat.blockingShelterSquares) && topMateThreat.blockingShelterSquares.includes(mv.from)) {
                    parryKind = 'created_luft';
                } else if (mv.piece === 'k') {
                    parryKind = 'king_escaped';
                } else if (safeRealDefenders(afterFen, topMateThreat.to, mover).length > 0) {
                    parryKind = 'guarded_entry';
                } else {
                    parryKind = 'deflected_or_blocked';
                }
            }
        }
    }

    // 4. Proactive 1-Ply Direct Attacks, Forks, Pins & Unblocked Sliders
    let directFork = null;
    const directWinningTargets = [];
    const challengedTargets = [];
    let createdPin = null;
    let createdSkewer = null;
    const unblockedSliders = [];

    if (!givesMate && !hangsMovedPiece) {
        const forkTargets = [];
        const moverCapFen = flipTurnFen(afterFen, mover);
        const moverCapBoard = moverCapFen ? safeChess(moverCapFen) : null;
        const legalMoverCapTos = new Set(
            moverCapBoard
                ? moverCapBoard.moves({ verbose: true }).filter(m => m.from === mv.to).map(m => m.to)
                : []
        );
        for (const ep of listPieces(after)) {
            if (ep.color !== opp) continue;
            const hitFromDest = geometricAttackers(after, ep.sq, mover).some(a => a.sq === mv.to);
            if (!hitFromDest) continue;
            // Pin-aware check: ignore attacks from a piece pinned to its own king (e.g. Nbd7 pinned by Bb5!)
            if (ep.type !== 'k' && moverCapBoard && !legalMoverCapTos.has(ep.sq)) continue;
            const epVal = PIECE_VALUES[ep.type] || 0;
            const epDefs = safeRealDefenders(afterFen, ep.sq, opp);
            const seeOnEp = ep.type === 'k' ? 99 : safeSee(moverCapFen || afterFen, mv.to, ep.sq);

            if (ep.type === 'k' || seeOnEp > 0 || epDefs.length === 0 || epVal > moverVal) {
                forkTargets.push({ sq: ep.sq, type: ep.type, pieceName: ep.name, undefended: epDefs.length === 0 });
                if (ep.type !== 'k') {
                    directWinningTargets.push({ sq: ep.sq, pieceName: ep.name, seeGain: seeOnEp, undefended: epDefs.length === 0 });
                }
            } else if (epVal >= 3) {
                // Equal-value challenge (e.g. Bb5 attacking defended Nc6 on c6)
                const simCapFen = moverCapFen;
                let doublesPawns = null;
                if (simCapFen) {
                    const simCap = safeChess(simCapFen);
                    const capMv = simCap && simCap.moves({ verbose: true }).find(m => m.from === mv.to && m.to === ep.sq);
                    if (capMv) {
                        simCap.move(capMv);
                        doublesPawns = causesDoubledPawnsOnRecapture(simCap, ep.sq, opp);
                    }
                }
                challengedTargets.push({
                    sq: ep.sq,
                    pieceName: ep.name,
                    defenders: epDefs.map(dsq => ({ sq: dsq, pieceName: PIECE_NAMES[after.get(dsq)?.type] || 'piece' })),
                    doublesPawns
                });
            }
        }
        forkTargets.sort((a, b) => (PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0));
        if (forkTargets.length >= 2) {
            const hasKingT = forkTargets.some(t => t.type === 'k');
            const hasQueenT = forkTargets.some(t => t.type === 'q');
            directFork = {
                from: mv.to,
                pieceName: PIECE_NAMES[mv.piece],
                isRoyal: hasKingT && hasQueenT,
                checksKing: hasKingT,
                targets: forkTargets
            };
        }

        // Newly created absolute or relative pin
        const pinsBefore = new Set(cleanRelativePins(before.fen(), opp).map(p => `${p.pinner}:${p.pinned}:${p.behind}`));
        const pinsAfter = cleanRelativePins(afterFen, opp);
        const freshPin = pinsAfter.find(p => !pinsBefore.has(`${p.pinner}:${p.pinned}:${p.behind}`));
        if (freshPin) {
            createdPin = {
                pinnerSq: freshPin.pinner,
                pinnerPiece: PIECE_NAMES[freshPin.pinnerType] || 'piece',
                pinnedSq: freshPin.pinned,
                pinnedPiece: PIECE_NAMES[freshPin.pinnedType] || 'piece',
                behindSq: freshPin.behind,
                behindPiece: PIECE_NAMES[freshPin.behindType] || 'piece',
                isDiscoveredPin: freshPin.pinner !== mv.to
            };
        }

        // Skewer detection: slider gives check or attacks queen/king with a valuable enemy piece directly behind on the same ray
        if (['b', 'r', 'q'].includes(mv.piece)) {
            const moverValSk = PIECE_VALUES[mv.piece] || 3;
            const oppAfterList = listPieces(after).filter(p => p.color === opp);
            const frontCandidates = oppAfterList.filter(p =>
                (p.type === 'k' || p.type === 'q')
                && sliderMatchesRay(mv.piece, mv.to, p.sq)
                && squaresStrictlyBetween(mv.to, p.sq).every(s => !after.get(s))
            );
            for (const front of frontCandidates) {
                const df = Math.sign(FILES.indexOf(front.sq[0]) - FILES.indexOf(mv.to[0]));
                const dr = Math.sign(Number(front.sq[1]) - Number(mv.to[1]));
                let cf = FILES.indexOf(front.sq[0]) + df;
                let cr = Number(front.sq[1]) + dr;
                while (cf >= 0 && cf <= 7 && cr >= 1 && cr <= 8) {
                    const raySq = `${FILES[cf]}${cr}`;
                    const occ = after.get(raySq);
                    if (occ) {
                        if (occ.color === opp && occ.type !== 'p' && occ.type !== 'k') {
                            const behindVal = PIECE_VALUES[occ.type] || 0;
                            const behindDefs = safeRealDefenders(afterFen, raySq, opp);
                            if (behindDefs.length === 0 || behindVal > moverValSk || (front.type === 'k' && behindVal >= 3)) {
                                createdSkewer = {
                                    frontPiece: PIECE_NAMES[front.type] || 'piece',
                                    frontSq: front.sq,
                                    behindPiece: PIECE_NAMES[occ.type] || 'piece',
                                    behindSq: raySq,
                                    behindUndefended: behindDefs.length === 0
                                };
                            }
                        }
                        break;
                    }
                    cf += df;
                    cr += dr;
                }
                if (createdSkewer) break;
            }
        }

        // Unblocked friendly rook/bishop/queen (e.g. 17. Bb5 clearing Be2 off the e-file for Re1!)
        // NEVER emit unblockedSliders on a check evasion (e.g. 21. Kf1 escaping Qc5+) or non-castling king step!
        const castlesNow = mv.san === 'O-O' || mv.san === 'O-O-O';
        const moverTurnBefore = before;
        const moverTurnAfter = (!isCheckEvasion && mv.piece !== 'k' && !castlesNow)
            ? safeChess(flipTurnFen(afterFen, mover))
            : null;
        if (moverTurnAfter) {
            for (const fp of listPieces(after)) {
                if (fp.color !== mover || fp.sq === mv.to || !['r', 'b', 'q'].includes(fp.type)) continue;
                if (!sliderMatchesRay(fp.type, fp.sq, mv.from)) continue;
                // Skip if mv.to remains on the exact same ray direction from fp.sq through mv.from (e.g. a2-a4 in front of Ra1)!
                const fpf = FILES.indexOf(fp.sq[0]), fpr = Number(fp.sq[1]);
                const fromF = FILES.indexOf(mv.from[0]), fromR = Number(mv.from[1]);
                const toF = FILES.indexOf(mv.to[0]), toR = Number(mv.to[1]);
                if (
                    Math.sign(fromF - fpf) === Math.sign(toF - fpf)
                    && Math.sign(fromR - fpr) === Math.sign(toR - fpr)
                    && sliderMatchesRay(fp.type, fp.sq, mv.to)
                ) continue;
                const between = squaresStrictlyBetween(fp.sq, mv.from);
                if (!between.every(s => !before.get(s))) continue;
                const mobBefore = moverTurnBefore.moves({ square: fp.sq }).length;
                const mobAfter = moverTurnAfter.moves({ square: fp.sq }).length;
                if (mobAfter >= mobBefore + 2) {
                    const rankNum = Number(fp.sq[1]);
                    const moverHomeRankNum = mover === 'w' ? 1 : 8;
                    const isHorizontalHomeRank = fp.sq[1] === mv.from[1] && rankNum === moverHomeRankNum;
                    // Never emit "clears the 1st/8th rank for your queen/rook" on minor development; CONNECTS_ROOKS handles true rook connection.
                    if (isHorizontalHomeRank && (fp.type === 'q' || fp.type === 'r')) continue;
                    const rankLabel = rankNum === 1 ? '1st rank' : (rankNum === 2 ? '2nd rank' : (rankNum === 3 ? '3rd rank' : `${rankNum}th rank`));
                    const lineDesc = fp.sq[0] === mv.from[0]
                        ? `${fp.sq[0]}-file`
                        : (fp.sq[1] === mv.from[1] ? rankLabel : 'diagonal');
                    unblockedSliders.push({
                        sliderSq: fp.sq,
                        sliderPiece: fp.name,
                        line: lineDesc,
                        gainedSquares: mobAfter - mobBefore
                    });
                }
            }
            if (unblockedSliders.length > 1) {
                const sliderRank = { bishop: 0, rook: 1, queen: 2 };
                unblockedSliders.sort((a, b) =>
                    ((sliderRank[a.sliderPiece] ?? 3) - (sliderRank[b.sliderPiece] ?? 3))
                    || (b.gainedSquares - a.gainedSquares)
                );
            }
        }
    }

    // 5. Proactive 2-Ply Next-Move Tactical Shot Scanner (null-move turn flip to moverColor!)
    // Finds killer threats like 19...Nce5 threatening 20...Nxf3+ (capturing f3 with check on Kd2 & royal-forking Re1!).
    const proactiveNextThreats = [];
    if (!givesMate && !after.in_check() && !hangsMovedPiece) {
        const nextMoverFen = flipTurnFen(afterFen, mover);
        const nextBoard = nextMoverFen ? safeChess(nextMoverFen) : null;
        if (nextBoard) {
            const candidateOrigins = new Set([mv.to, ...unblockedSliders.map(u => u.sliderSq)]);
            const nextMoves = [];
            for (const origSq of candidateOrigins) {
                nextMoves.push(...nextBoard.moves({ square: origSq, verbose: true }));
            }

            for (const m2 of nextMoves) {
                const see2 = safeSee(nextMoverFen, m2.from, m2.to, nextBoard);
                if (see2 < 0) continue;

                if (m2.san.includes('#')) {
                    proactiveNextThreats.push({
                        kind: 'THREATENS_MATE',
                        priority: 100,
                        threatSan: m2.san,
                        from: m2.from,
                        to: m2.to,
                        pieceName: PIECE_NAMES[m2.piece]
                    });
                    continue;
                }

                const sim2 = safeChess(nextMoverFen);
                sim2.move(m2);
                const checksEnemyKing = m2.san.includes('+');
                const sim2Fen = sim2.fen();
                // Check what m2 attacks from m2.to after landing (forks, royal forks!)
                const forkedTargets = [];
                for (const ep of listPieces(sim2)) {
                    if (ep.color !== opp) continue;
                    if (!geometricAttackers(sim2, ep.sq, mover).some(a => a.sq === m2.to)) continue;
                    const epVal = PIECE_VALUES[ep.type] || 0;
                    const m2Val = PIECE_VALUES[m2.piece] || 0;
                    const epDefs = safeRealDefenders(sim2Fen, ep.sq, opp);
                    if (ep.type === 'k' || epDefs.length === 0 || epVal > m2Val) {
                        forkedTargets.push({ sq: ep.sq, type: ep.type, pieceName: ep.name, undefended: epDefs.length === 0 });
                    }
                }

                const isRoyalFork = checksEnemyKing && see2 >= 0 && forkedTargets.some(t => t.type !== 'k' && (PIECE_VALUES[t.type] || 0) >= 3);
                if (isRoyalFork) {
                    const kingTarget = forkedTargets.find(t => t.type === 'k');
                    const prizedTargets = forkedTargets.filter(t => t.type !== 'k').sort((a, b) => (PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0));
                    const isTrueRoyal = prizedTargets[0]?.type === 'q';
                    proactiveNextThreats.push({
                        kind: isTrueRoyal ? 'THREATENS_ROYAL_FORK' : 'THREATENS_CHECK_FORK',
                        isTrueRoyal,
                        priority: (isTrueRoyal ? 95 : 88) + see2,
                        threatSan: m2.san,
                        from: m2.from,
                        to: m2.to,
                        pieceName: PIECE_NAMES[m2.piece],
                        capturedPiece: m2.captured ? PIECE_NAMES[m2.captured] : null,
                        targetSq: m2.captured ? m2.to : '',
                        kingSq: kingTarget?.sq || '',
                        forkedPiece: prizedTargets[0]?.pieceName || 'piece',
                        forkedSq: prizedTargets[0]?.sq || '',
                        seeGain: see2
                    });
                    continue;
                }

                if (forkedTargets.length >= 2 && forkedTargets.filter(t => (PIECE_VALUES[t.type] || 0) >= 3).length >= 2) {
                    proactiveNextThreats.push({
                        kind: 'THREATENS_FORK',
                        priority: 82 + see2,
                        threatSan: m2.san,
                        from: m2.from,
                        to: m2.to,
                        pieceName: PIECE_NAMES[m2.piece],
                        targets: forkedTargets.slice(0, 2)
                    });
                    continue;
                }

                if (m2.captured && see2 >= 1 && (checksEnemyKing || see2 >= 3)) {
                    proactiveNextThreats.push({
                        kind: checksEnemyKing ? 'THREATENS_WINNING_CHECK_CAPTURE' : 'THREATENS_WINNING_CAPTURE',
                        priority: (checksEnemyKing ? 75 : 65) + see2,
                        threatSan: m2.san,
                        from: m2.from,
                        to: m2.to,
                        pieceName: PIECE_NAMES[m2.piece],
                        capturedPiece: PIECE_NAMES[m2.captured],
                        targetSq: m2.to,
                        seeGain: see2
                    });
                }
            }
            proactiveNextThreats.sort((a, b) => b.priority - a.priority);
        }
    }

    // 6. Positional pawn support, rook file placement, castling & deduplicated newly controlled / reinforced empty key squares
    const castlesKing = mv.san === 'O-O' ? 'kingside' : (mv.san === 'O-O-O' ? 'queenside' : null);
    let rookFileAction = null;
    if ((mv.piece === 'r' || mv.piece === 'q') && !mv.captured && !isCheckEvasion) {
        const destFile = mv.to[0];
        const destRank = Number(mv.to[1]);
        const allAfter = listPieces(after);
        const myPawnsOnFile = allAfter.filter(p => p.color === mover && p.type === 'p' && p.sq[0] === destFile);
        const oppPawnsOnFile = allAfter.filter(p => p.color === opp && p.type === 'p' && p.sq[0] === destFile);
        const invRank = mover === 'w' ? 7 : 2;
        if (mv.piece === 'r' && destRank === invRank) {
            rookFileAction = { kind: 'seventh_rank', file: destFile, rank: destRank };
        } else if (myPawnsOnFile.length === 0 && oppPawnsOnFile.length === 0) {
            rookFileAction = { kind: 'open_file', file: destFile };
        } else if (myPawnsOnFile.length === 0 && oppPawnsOnFile.length > 0) {
            const frontOppPawn = oppPawnsOnFile.sort((a, b) => mover === 'w' ? Number(a.sq[1]) - Number(b.sq[1]) : Number(b.sq[1]) - Number(a.sq[1]))[0];
            rookFileAction = { kind: 'half_open_file', file: destFile, targetPawnSq: frontOppPawn.sq };
        } else if (myPawnsOnFile.length > 0 && mv.piece === 'r') {
            const frontMyPawn = myPawnsOnFile.sort((a, b) => mover === 'w' ? Number(b.sq[1]) - Number(a.sq[1]) : Number(a.sq[1]) - Number(b.sq[1]))[0];
            const pawnRank = Number(frontMyPawn.sq[1]);
            const strictlyBehind = mover === 'w' ? destRank < pawnRank : destRank > pawnRank;
            if (strictlyBehind && squaresStrictlyBetween(mv.to, frontMyPawn.sq).every(s => !after.get(s))) {
                rookFileAction = { kind: 'supports_pawn', file: destFile, pawnSq: frontMyPawn.sq };
            }
        }
    }
    const bolstersFriendlyPawns = [];
    if (mv.piece === 'p') {
        for (const fp of listPieces(after)) {
            if (fp.color !== mover || fp.type !== 'p' || fp.sq === mv.to) continue;
            if (geometricAttackers(after, fp.sq, mover).some(a => a.sq === mv.to)) {
                bolstersFriendlyPawns.push(fp.sq);
            }
        }
    }

    const newlyControlledEmptySquares = [];
    const reinforcedKeySquares = [];
    for (const sq of KEY_BOARD_SQUARES) {
        if (after.get(sq)) continue;
        const hadFromPieceAfter = geometricAttackers(after, sq, mover).some(a => a.sq === mv.to);
        if (!hadFromPieceAfter) continue;
        const hadBefore = geometricAttackers(before, sq, mover).length > 0;
        if (!hadBefore) {
            if (!newlyControlledEmptySquares.includes(sq)) newlyControlledEmptySquares.push(sq);
        } else if (!reinforcedKeySquares.includes(sq)) {
            reinforcedKeySquares.push(sq);
        }
    }
    if (!newlyControlledEmptySquares.length && !reinforcedKeySquares.length) {
        for (const r of [3, 4, 5, 6]) {
            for (const f of FILES) {
                const sq = `${f}${r}`;
                if (after.get(sq)) continue;
                if (geometricAttackers(after, sq, mover).some(a => a.sq === mv.to) && !newlyControlledEmptySquares.includes(sq)) {
                    newlyControlledEmptySquares.push(sq);
                }
            }
        }
    }
    const sqPriority = (sq) => {
        if (['d4', 'e4', 'd5', 'e5'].includes(sq)) return 0;
        if (['c4', 'f4', 'c5', 'f5', 'd3', 'e3', 'd6', 'e6'].includes(sq)) return 1;
        if ('cdef'.includes(sq[0])) return 2;
        return 3;
    };
    newlyControlledEmptySquares.sort((a, b) => sqPriority(a) - sqPriority(b) || a.localeCompare(b));
    reinforcedKeySquares.sort((a, b) => sqPriority(a) - sqPriority(b) || a.localeCompare(b));

    const quietMotif = (!isCheckEvasion && !mv.captured && !givesCheck && !givesMate && !causesStalemate && !hangsMovedPiece)
        ? classifyQuietPositionalMotif({
            before,
            after,
            mv,
            mover,
            opp,
            seePawns,
            rookFileAction,
            challengedTargets,
            bolstersFriendlyPawns
        })
        : null;

    const isQuietPositional = Boolean(
        !isCheckEvasion
        && !mv.captured
        && !givesCheck
        && !givesMate
        && !causesStalemate
        && !hangsMovedPiece
        && !abandonedDefenses.length
        && !evadesCapture
        && !interposesRay
        && !addsDefender
        && !parriesMate
        && !directFork
        && !directWinningTargets.length
        && !createdPin
        && !proactiveNextThreats.length
    );

    const wpClass = (Number.isFinite(evalBeforeCp) || beforeMate !== null) && (Number.isFinite(evalAfterCp) || afterMate !== null)
        ? classifyWinProbMove({ beforeCp: evalBeforeCp, afterCp: evalAfterCp, beforeMate, afterMate, isForcedOnlyMove })
        : null;

    const result = {
        ok: true,
        fenBefore: before.fen(),
        fenAfter: afterFen,
        moverColor: mover,
        moverSide: colorName(mover),
        isPlayerMove: mover === (playerColor === 'b' ? 'b' : 'w'),
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion || ''}`,
        from: mv.from,
        to: mv.to,
        piece: mv.piece,
        pieceName: PIECE_NAMES[mv.piece],
        captured: mv.captured || null,
        capturedName: mv.captured ? PIECE_NAMES[mv.captured] : null,
        targetWasDefended,
        promotion: mv.promotion || null,
        seePawns,
        wasInCheck,
        isCheckEvasion,
        evasionKind,
        checkingPiecesBefore,
        isForcedOnlyMove,
        givesCheck,
        isDiscoveredCheck,
        givesMate,
        causesStalemate,
        defendersOnDest,
        attackersOnDest: attackersOnDest.map(a => ({ sq: a.sq, pieceName: a.name })),
        hangsMovedPiece,
        abandonedDefenses,
        evadesCapture,
        interposesRay,
        addsDefender,
        parriesMate,
        parriedThreat,
        parryKind,
        directFork,
        directWinningTargets,
        challengedTargets,
        createdPin,
        createdSkewer,
        unblockedSliders,
        proactiveNextThreats: proactiveNextThreats.slice(0, 2),
        castlesKing,
        rookFileAction,
        bolstersFriendlyPawns: bolstersFriendlyPawns.slice(0, 2),
        newlyControlledEmptySquares: newlyControlledEmptySquares.slice(0, 3),
        reinforcedKeySquares: reinforcedKeySquares.filter(s => !newlyControlledEmptySquares.includes(s)).slice(0, 2),
        quietMotif,
        isQuietPositional,
        wpClassification: wpClass
    };
    if (canCache) {
        if (_causalityCache.size > 128) _causalityCache.clear();
        _causalityCache.set(cacheKey, result);
    }
    return result;
}

/**
 * Compact, exact 1-line physics tag for any move's counterfactual causality (plies 1..4).
 */
export function summarizeMoveCausalityTag(step) {
    if (!step?.ok) return '';
    const parts = [];
    if (step.isCheckEvasion) {
        const checker = step.checkingPiecesBefore?.[0];
        const chkText = checker ? ` from ${checker.name}@${checker.sq}` : '';
        if (step.evasionKind === 'capture_checker') {
            parts.push(`captures checking ${step.capturedName || 'piece'} on ${step.to}`);
        } else if (step.evasionKind === 'interpose_check') {
            parts.push(`blocks check${chkText} on ${step.to}`);
        } else {
            parts.push(`steps king out of check${chkText} to ${step.to}`);
        }
    } else if (step.capturedName) {
        parts.push(`takes ${otherColor(step.moverColor) === 'w' ? 'White' : 'Black'} ${step.capturedName} on ${step.to}`);
    }
    if (step.givesMate) {
        parts.push(`checkmates ${colorName(otherColor(step.moverColor))}`);
        return parts.join(', ');
    }
    if (step.causesStalemate) return 'causes stalemate draw';
    if (step.givesCheck) parts.push(`checks ${colorName(otherColor(step.moverColor))} king`);
    if (step.hangsMovedPiece) {
        parts.push(`hangs ${step.pieceName} on ${step.to} to ${step.hangsMovedPiece.recaptureSan}`);
    }
    if (!step.isCheckEvasion && step.evadesCapture) {
        parts.push(`evades ${step.evadesCapture.attackerPiece}@${step.evadesCapture.attackerSq}`);
    }
    if (!step.isCheckEvasion && step.interposesRay) {
        parts.push(`interposes on ${step.interposesRay.blockerSq} blocking ${step.interposesRay.sliderPiece}@${step.interposesRay.sliderSq}->${step.interposesRay.protectedPiece}@${step.interposesRay.protectedSq}`);
    }
    if (step.addsDefender) {
        parts.push(`defends ${step.addsDefender.defendedPiece}@${step.addsDefender.defendedSq}`);
    }
    if (step.directFork) {
        parts.push(`forks ${step.directFork.targets.map(t => `${t.pieceName}@${t.sq}`).join(' & ')}`);
    } else if (step.directWinningTargets.length) {
        parts.push(`attacks undefended/higher ${step.directWinningTargets.map(t => `${t.pieceName}@${t.sq}`).join(', ')}`);
    } else if (step.challengedTargets.length) {
        const ct = step.challengedTargets[0];
        const defStr = ct.defenders.length ? ` [defended by ${ct.defenders.map(d => `${d.pieceName}@${d.sq}`).join(',')}]` : '';
        const dblStr = ct.doublesPawns ? `, Bxc${ct.sq[1]} ${ct.doublesPawns.recaptureSan} doubles ${ct.doublesPawns.file}-pawns` : '';
        parts.push(`challenges ${ct.pieceName}@${ct.sq}${defStr}${dblStr}`);
    }
    if (step.createdPin) {
        parts.push(`pins ${step.createdPin.pinnedPiece}@${step.createdPin.pinnedSq} to ${step.createdPin.behindPiece}@${step.createdPin.behindSq}`);
    }
    if (!step.isCheckEvasion && step.unblockedSliders.length) {
        const u = step.unblockedSliders[0];
        parts.push(`opens ${u.line} for ${u.sliderPiece}@${u.sliderSq}`);
    }
    if (step.proactiveNextThreats.length) {
        const t = step.proactiveNextThreats[0];
        if (t.kind === 'THREATENS_MATE') {
            parts.push(`threatens mate ${t.threatSan}`);
        } else if (t.kind === 'THREATENS_ROYAL_FORK' || t.kind === 'THREATENS_CHECK_FORK') {
            parts.push(`threatens ${t.threatSan} ${t.isTrueRoyal ? 'royal' : 'check'} fork on king@${t.kingSq} & ${t.forkedPiece}@${t.forkedSq}`);
        } else if (t.kind === 'THREATENS_FORK') {
            parts.push(`threatens ${t.threatSan} fork on ${t.targets.map(x => `${x.pieceName}@${x.sq}`).join(' & ')}`);
        } else {
            parts.push(`threatens ${t.threatSan} winning ${t.capturedPiece}@${t.targetSq || t.to}`);
        }
    }
    if (!parts.length && step.castlesKing) {
        parts.push(`castles ${step.castlesKing} to tuck king safely and activate rook`);
    }
    if (!parts.length && step.rookFileAction) {
        const rf = step.rookFileAction;
        if (rf.kind === 'open_file') parts.push(`claims open ${rf.file}-file`);
        else if (rf.kind === 'half_open_file') parts.push(`pressures ${rf.targetPawnSq} along half-open ${rf.file}-file`);
        else if (rf.kind === 'seventh_rank') parts.push(`invades ${rf.rank === 7 ? '7th' : '2nd'} rank on ${step.to}`);
        else parts.push(`backs ${rf.pawnSq} pawn on ${rf.file}-file`);
    }
    if (!parts.length && step.bolstersFriendlyPawns?.length) {
        parts.push(`reinforces pawn on ${step.bolstersFriendlyPawns[0]}`);
    }
    if (!parts.length && step.isQuietPositional) {
        const sqs = [...step.newlyControlledEmptySquares, ...(step.reinforcedKeySquares || [])].slice(0, 2);
        parts.push(sqs.length ? `quiet positional: controls ${sqs.join(', ')}` : 'quiet positional developing move');
    }
    return parts.slice(0, 3).join('; ');
}

/**
 * Multi-ply State₀ -> Move₁ -> State₁ -> Move₂ -> State₂ SVoT Causal Chain Analyzer.
 */
export function analyzeSequenceCausality(fen, movesList = [], { playerColor = 'w' } = {}) {
    const start = safeChess(fen);
    if (!start) return { ok: false, steps: [] };
    let curFen = start.fen();
    const steps = [];
    for (const tok of (Array.isArray(movesList) ? movesList : []).slice(0, 5)) {
        const step = analyzeMoveCausality(curFen, tok, { playerColor });
        if (!step.ok) break;
        steps.push(step);
        curFen = step.fenAfter;
    }
    return { ok: steps.length > 0, steps, finalFen: curFen };
}

/**
 * Formal Pairwise & Ternary Relation Prover on `chess.js`.
 * Proves or refutes claims like:
 *   - "f6 blocks Bb5" (relation: 'BLOCKS', subject: 'f6', object: 'Bb5') -> FALSE (NOT_ON_RAY)
 *   - "Nce5 attacks f6" (relation: 'ATTACKS', subject: 'Nce5', object: 'f6') -> FALSE (FRIENDLY_PIECE & INVALID_VECTOR)
 *   - "Nc6 is isolated / undefended" (relation: 'VULNERABLE', subject: 'c6') -> FALSE (DEFENDED_BY_PAWN_D7)
 */
export function proveBoardRelation(fen, {
    relation = 'BLOCKS',
    subject = '',
    object = '',
    target = '',
    contextMoves = [],
    playerColor = 'w'
} = {}) {
    const root = safeChess(fen);
    if (!root) return { ok: false, truth: false, reasonCode: 'INVALID_FEN' };

    // Advance along any context moves that precede `subject` so ply-2 claims ("after Bb5, f6 blocks the bishop")
    // are tested on the exact post-Bb5 board!
    let activeBoard = safeChess(fen);
    const playedPrefix = [];
    const subClean = String(subject || '').trim().replace(/^\.+/, '');
    for (const cm of (Array.isArray(contextMoves) ? contextMoves : [])) {
        const cmClean = String(cm || '').trim().replace(/^\.+/, '');
        if (cmClean.toLowerCase() === subClean.toLowerCase()) break;
        const mv = resolveMove(activeBoard, cmClean);
        if (!mv) break;
        activeBoard.move(mv);
        playedPrefix.push(mv);
    }

    const extractSq = tok => {
        const s = String(tok || '').trim();
        if (isValidSquare(s.toLowerCase())) return s.toLowerCase();
        const m = s.match(/([a-h][1-8])(?:=[QRBN])?[+#]?$/i);
        return m ? m[1].toLowerCase() : '';
    };

    const op = String(relation || '').toUpperCase();

    if (op === 'BLOCKS') {
        // Test if `subject` is a legal move on activeBoard (or turn-flipped activeBoard)
        let testBoard = safeChess(activeBoard.fen());
        let subMove = resolveMove(testBoard, subClean);
        if (!subMove && !testBoard.in_check()) {
            const flipped = flipTurnFen(testBoard.fen());
            if (flipped) {
                const fb = safeChess(flipped);
                subMove = fb ? resolveMove(fb, subClean) : null;
                if (subMove) testBoard = fb;
            }
        }

        const blockerSq = subMove ? subMove.to : extractSq(subClean);
        const objSq = extractSq(object) || playedPrefix.at(-1)?.to || '';
        const causal = subMove ? analyzeMoveCausality(testBoard.fen(), subMove, { playerColor }) : null;

        if (causal?.interposesRay && (!objSq || causal.interposesRay.sliderSq === objSq)) {
            return {
                ok: true,
                truth: true,
                reasonCode: 'COLLINEAR_RAY_INTERPOSITION',
                blockerSq,
                interposesRay: causal.interposesRay,
                actualCausality: causal
            };
        }

        // Diagnose why `blockerSq` does NOT block `objSq`
        const sliderPiece = objSq ? testBoard.get(objSq) : null;
        const explicitTargetSq = extractSq(target);
        let attackedAlongSlider = [];
        if (sliderPiece && ['b', 'r', 'q'].includes(sliderPiece.type)) {
            for (const p of listPieces(testBoard)) {
                if (p.color === sliderPiece.color) continue;
                if (!sliderMatchesRay(sliderPiece.type, objSq, p.sq)) continue;
                const btw = squaresStrictlyBetween(objSq, p.sq);
                if (btw.every(s => !testBoard.get(s))) {
                    attackedAlongSlider.push({ targetSq: p.sq, targetPiece: p.name, betweenSquares: btw });
                }
            }
        }
        const targetInfo = explicitTargetSq
            ? { targetSq: explicitTargetSq, betweenSquares: objSq ? squaresStrictlyBetween(objSq, explicitTargetSq) : [] }
            : (attackedAlongSlider[0] || null);

        return {
            ok: true,
            truth: false,
            reasonCode: targetInfo && targetInfo.betweenSquares.length === 0
                ? 'ADJACENT_NO_INTERMEDIATE_SQUARE'
                : 'NOT_ON_SLIDER_RAY',
            blockerSq,
            sliderSq: objSq,
            sliderPiece: sliderPiece ? PIECE_NAMES[sliderPiece.type] : 'piece',
            targetSq: targetInfo?.targetSq || '',
            betweenSquares: targetInfo?.betweenSquares || [],
            actualCausality: causal
        };
    }

    if (op === 'ATTACKS' || op === 'DEFENDS') {
        let boardAfterSub = safeChess(activeBoard.fen());
        let subMove = resolveMove(boardAfterSub, subClean);
        if (!subMove && !boardAfterSub.in_check()) {
            const flipped = flipTurnFen(boardAfterSub.fen());
            if (flipped) {
                const fb = safeChess(flipped);
                subMove = fb ? resolveMove(fb, subClean) : null;
                if (subMove) boardAfterSub = fb;
            }
        }
        let subSq = extractSq(subClean);
        let subCausality = null;
        if (subMove) {
            subCausality = analyzeMoveCausality(boardAfterSub.fen(), subMove, { playerColor });
            boardAfterSub.move(subMove);
            subSq = subMove.to;
        }
        const objSq = extractSq(object);
        if (!isValidSquare(subSq) || !isValidSquare(objSq)) {
            return { ok: false, truth: false, reasonCode: 'UNRESOLVED_SQUARES', subSq, objSq };
        }
        const subPiece = boardAfterSub.get(subSq);
        const objPiece = boardAfterSub.get(objSq);
        if (!subPiece) return { ok: true, truth: false, reasonCode: 'EMPTY_SUBJECT_SQUARE', subSq, objSq };

        const geomHits = geometricAttackers(boardAfterSub, objSq, subPiece.color).some(a => a.sq === subSq);
        if (op === 'ATTACKS') {
            if (objPiece && objPiece.color === subPiece.color) {
                return {
                    ok: true,
                    truth: false,
                    reasonCode: 'FRIENDLY_PIECE_SAME_COLOR',
                    subSq,
                    subPiece: PIECE_NAMES[subPiece.type],
                    subColor: colorName(subPiece.color),
                    objSq,
                    objPiece: PIECE_NAMES[objPiece.type],
                    geomHits,
                    actualCausality: subCausality
                };
            }
            return {
                ok: true,
                truth: geomHits,
                reasonCode: geomHits ? 'VALID_ATTACK' : 'INVALID_ATTACK_GEOMETRY',
                subSq,
                subPiece: PIECE_NAMES[subPiece.type],
                objSq,
                objPiece: objPiece ? PIECE_NAMES[objPiece.type] : 'empty square',
                actualCausality: subCausality
            };
        }

        // DEFENDS
        if (objPiece && objPiece.color !== subPiece.color) {
            return { ok: true, truth: false, reasonCode: 'CANNOT_DEFEND_OPPONENT_PIECE', subSq, objSq };
        }
        const realDefs = safeRealDefenders(boardAfterSub.fen(), objSq, subPiece.color);
        const truth = realDefs.includes(subSq);
        return {
            ok: true,
            truth,
            reasonCode: truth ? 'VALID_DEFENSE' : (geomHits ? 'DEFENDER_IS_PINNED' : 'INVALID_DEFENSE_GEOMETRY'),
            subSq,
            objSq
        };
    }

    if (op === 'VULNERABLE' || op === 'UNDEFENDED' || op === 'ISOLATED') {
        const sq = extractSq(subject) || extractSq(object);
        if (!isValidSquare(sq)) return { ok: false, truth: false, reasonCode: 'UNRESOLVED_SQUARE' };
        const occ = activeBoard.get(sq);
        if (!occ) return { ok: true, truth: false, reasonCode: 'SQUARE_IS_EMPTY', sq };
        const defs = safeRealDefenders(activeBoard.fen(), sq, occ.color);
        const atks = geometricAttackers(activeBoard, sq, otherColor(occ.color));
        const isoPawn = occ.type === 'p' ? isIsolatedPawn(activeBoard, sq) : false;

        if (op === 'ISOLATED' && occ.type !== 'p') {
            return {
                ok: true,
                truth: false,
                reasonCode: 'ONLY_PAWNS_CAN_BE_ISOLATED',
                sq,
                pieceName: PIECE_NAMES[occ.type],
                side: colorName(occ.color),
                defenders: defs.map(d => ({ sq: d, pieceName: PIECE_NAMES[activeBoard.get(d)?.type] || 'piece' })),
                attackers: atks.map(a => ({ sq: a.sq, pieceName: a.name }))
            };
        }

        const trulyVulnerable = defs.length === 0 || atks.some(a => (PIECE_VALUES[a.type] || 0) < (PIECE_VALUES[occ.type] || 0));
        return {
            ok: true,
            truth: op === 'ISOLATED' ? isoPawn : (op === 'UNDEFENDED' ? defs.length === 0 : trulyVulnerable),
            reasonCode: defs.length === 0
                ? 'TRULY_UNDEFENDED'
                : (trulyVulnerable ? 'ATTACKED_BY_LOWER_VALUE' : 'WELL_DEFENDED'),
            sq,
            pieceName: PIECE_NAMES[occ.type],
            side: colorName(occ.color),
            isIsolatedPawn: isoPawn,
            defenders: defs.map(d => ({ sq: d, pieceName: PIECE_NAMES[activeBoard.get(d)?.type] || 'piece' })),
            attackers: atks.map(a => ({ sq: a.sq, pieceName: a.name }))
        };
    }

    return { ok: false, truth: false, reasonCode: 'UNKNOWN_RELATION' };
}

/**
 * Evaluates overall position tension so Pena directly admits when a position is quiet
 * instead of manufacturing fake tactical drama.
 */
export function assessPositionTension(fen, { topLines = [], playerColor = 'w' } = {}) {
    const board = safeChess(fen);
    if (!board) return { kind: 'UNKNOWN', isQuiet: false };

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const inCheck = board.in_check();
    const legalCount = board.moves().length;
    if (legalCount === 0) return { kind: 'TERMINAL', isQuiet: false, inCheck };
    if (legalCount === 1) return { kind: 'FORCED_SINGLE_MOVE', isQuiet: false, inCheck };

    const pv0 = topLines?.[0]?.pv || topLines?.[0]?.moves || [];
    const topMove = pv0[0] ? analyzeMoveCausality(fen, pv0[0], { playerColor: me }) : null;

    // Check immediate opponent null-move tactical threat
    let oppHasImmediateTactic = false;
    const oppFen = !inCheck ? flipTurnFen(fen, opp) : null;
    if (oppFen) {
        const oppBoard = safeChess(oppFen);
        if (oppBoard) {
            for (const m of oppBoard.moves({ verbose: true })) {
                if (m.san.endsWith('#')) { oppHasImmediateTactic = true; break; }
                if (m.captured && safeSee(oppFen, m.from, m.to) >= 1) { oppHasImmediateTactic = true; break; }
            }
        }
    }

    let wpSpreadTop2 = null;
    if (topLines.length >= 2) {
        const s0 = topLines[0]?.score || topLines[0] || {};
        const s1 = topLines[1]?.score || topLines[1] || {};
        const w0 = cpToWinProb(s0.cp ?? null, s0.mate ?? null);
        const w1 = cpToWinProb(s1.cp ?? null, s1.mate ?? null);
        wpSpreadTop2 = Math.abs(w0 - w1);
    }

    const topHasTactic = Boolean(
        topMove?.ok && (
            topMove.givesMate
            || topMove.directFork
            || topMove.directWinningTargets.length > 0
            || topMove.proactiveNextThreats.length > 0
            || (topMove.captured && topMove.seePawns >= 1)
        )
    );

    if (inCheck || oppHasImmediateTactic || (wpSpreadTop2 !== null && wpSpreadTop2 >= 18)) {
        return {
            kind: 'SHARP_CRITICAL',
            isQuiet: false,
            inCheck,
            oppHasImmediateTactic,
            wpSpreadTop2,
            topMoveCausality: topMove
        };
    }

    if (topHasTactic) {
        return {
            kind: 'TACTICAL_OPPORTUNITY',
            isQuiet: false,
            inCheck: false,
            oppHasImmediateTactic: false,
            wpSpreadTop2,
            topMoveCausality: topMove
        };
    }

    const isQuiet = Boolean(
        !inCheck
        && !oppHasImmediateTactic
        && (!topMove || topMove.isQuietPositional || (topMove.seePawns === 0 && !topMove.givesCheck))
        && (wpSpreadTop2 === null || wpSpreadTop2 <= 5.5)
    );

    return {
        kind: isQuiet ? 'QUIET_POSITIONAL' : 'NORMAL_STRATEGIC',
        isQuiet,
        inCheck: false,
        oppHasImmediateTactic: false,
        wpSpreadTop2,
        topMoveCausality: topMove
    };
}

/**
 * Exact Color + Rank Mirror Transform (arXiv:2512.15033 Metamorphic Symmetry Primitive).
 * Swaps White <-> Black, mirrors ranks 1..8 <-> 8..1, swaps castling rights KQkq <-> kqKQ, and mirrors en-passant square.
 */
export function mirrorFenColors(fen) {
    const b = safeChess(fen);
    if (!b) return null;
    const parts = b.fen().split(/\s+/);
    const rows = parts[0].split('/').reverse().map(row =>
        [...row].map(ch => {
            if (/[a-z]/.test(ch)) return ch.toUpperCase();
            if (/[A-Z]/.test(ch)) return ch.toLowerCase();
            return ch;
        }).join('')
    );
    const turn = parts[1] === 'w' ? 'b' : 'w';
    let rights = '-';
    if (parts[2] && parts[2] !== '-') {
        const mapped = [...parts[2]].map(c => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
        rights = ['K', 'Q', 'k', 'q'].filter(c => mapped.includes(c)).join('') || '-';
    }
    let ep = '-';
    if (parts[3] && /^[a-h][36]$/.test(parts[3])) {
        ep = `${parts[3][0]}${9 - Number(parts[3][1])}`;
    }
    const mirrored = `${rows.join('/')} ${turn} ${rights} ${ep} ${parts[4] || '0'} ${parts[5] || '1'}`;
    const check = safeChess(mirrored);
    return check ? check.fen() : null;
}

export function mirrorSquareRank(sq) {
    return isValidSquare(sq) ? `${sq[0]}${9 - Number(sq[1])}` : sq;
}

/**
 * Exact Left-Right File Mirror Transform (a..h <-> h..a) for castling-free positions.
 */
export function mirrorFenFiles(fen) {
    const b = safeChess(fen);
    if (!b) return null;
    const parts = b.fen().split(/\s+/);
    if (parts[2] && parts[2] !== '-') return null; // Castling is asymmetric across files d/e
    const rows = parts[0].split('/').map(row => {
        const expanded = [];
        for (const ch of row) {
            if (/[1-8]/.test(ch)) {
                for (let k = 0; k < Number(ch); k++) expanded.push('.');
            } else {
                expanded.push(ch);
            }
        }
        expanded.reverse();
        let out = '', empty = 0;
        for (const c of expanded) {
            if (c === '.') empty++;
            else {
                if (empty) { out += empty; empty = 0; }
                out += c;
            }
        }
        if (empty) out += empty;
        return out;
    });
    let ep = '-';
    if (parts[3] && /^[a-h][36]$/.test(parts[3])) {
        ep = `${FILES[7 - FILES.indexOf(parts[3][0])]}${parts[3][1]}`;
    }
    const mirrored = `${rows.join('/')} ${parts[1]} - ${ep} ${parts[4] || '0'} ${parts[5] || '1'}`;
    const check = safeChess(mirrored);
    return check ? check.fen() : null;
}

export function mirrorSquareFile(sq) {
    return isValidSquare(sq) ? `${FILES[7 - FILES.indexOf(sq[0])]}${sq[1]}` : sq;
}

/**
 * Helper: returns a chess.js board with `side`'s turn to move (if legal / not leaving opponent in check),
 * falling back to the raw board if `board.in_check()` prevents flipping turns.
 */
function boardForSide(fen, side) {
    const raw = safeChess(fen);
    if (!raw) return null;
    if (raw.turn() === side) return raw;
    const flipped = flipTurnFen(raw.fen(), side);
    return flipped ? (safeChess(flipped) || raw) : raw;
}

export function isPassedPawn(board, sq) {
    const occ = board?.get(sq);
    if (!occ || occ.type !== 'p') return false;
    const f = FILES.indexOf(sq[0]);
    const r = Number(sq[1]);
    const opp = otherColor(occ.color);
    for (const p of listPieces(board)) {
        if (p.color !== opp || p.type !== 'p') continue;
        const pf = FILES.indexOf(p.sq[0]);
        const pr = Number(p.sq[1]);
        if (Math.abs(pf - f) <= 1) {
            if (occ.color === 'w' && pr > r) return false;
            if (occ.color === 'b' && pr < r) return false;
        }
    }
    return true;
}

export function isOutpostSquare(board, sq, side) {
    if (!board || !isValidSquare(sq)) return false;
    const r = Number(sq[1]);
    const relRank = side === 'w' ? r : (9 - r);
    if (relRank < 4 || relRank > 6) return false;
    const f = FILES.indexOf(sq[0]);
    const opp = otherColor(side);
    // Cannot be attacked by any remaining enemy pawn on adjacent files
    for (const p of listPieces(board)) {
        if (p.color !== opp || p.type !== 'p') continue;
        const pf = FILES.indexOf(p.sq[0]);
        const pr = Number(p.sq[1]);
        if (Math.abs(pf - f) === 1) {
            if (side === 'w' && pr > r) return false;
            if (side === 'b' && pr < r) return false;
        }
    }
    // Supported by at least one friendly pawn
    const supRank = side === 'w' ? r - 1 : r + 1;
    for (const df of [-1, 1]) {
        if (f + df < 0 || f + df > 7 || supRank < 1 || supRank > 8) continue;
        const sp = board.get(`${FILES[f + df]}${supRank}`);
        if (sp && sp.color === side && sp.type === 'p') return true;
    }
    return false;
}

/**
 * Direct-Answer Solver Primitive: Scores all friendly minor/major pieces (`N, B, R, Q`)
 * to identify which exact piece on which square is doing the least, plus a concrete 1-2 move legal reroute!
 */
export function evaluateWorstPieces(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, pieces: [], worst: null };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const myBoard = boardForSide(fen, me);
    const canQueryMyMoves = myBoard && myBoard.turn() === me;
    const allLegal = canQueryMyMoves ? myBoard.moves({ verbose: true }) : [];
    const allPieces = listPieces(raw);
    const myNonPawns = allPieces.filter(p => p.color === me && ['n', 'b', 'r', 'q'].includes(p.type));
    const oppNonPawns = allPieces.filter(p => p.color === opp && ['n', 'b', 'r', 'q'].includes(p.type));
    // Fallback pseudo-static board with turn flipped to `me` when `raw.turn() !== me` and `me` is not in check,
    // so rooks like Rh1 on empty e1/f1/g1 never falsely report "zero safe squares"!
    const staticQueryBoard = canQueryMyMoves
        ? myBoard
        : (safeChess(flipTurnFen(raw.fen(), me) || '') || null);
    const staticLegal = staticQueryBoard ? staticQueryBoard.moves({ verbose: true }) : allLegal;

    if (raw.turn() === me && raw.in_check()) {
        return {
            ok: true,
            pieces: [],
            worst: null,
            inCheckNow: true,
            onlyPawnsAndKing: false
        };
    }
    if (!myNonPawns.length) {
        return {
            ok: true,
            pieces: [],
            worst: null,
            onlyPawnsAndKing: oppNonPawns.length === 0,
            myOnlyPawnsAndKing: true
        };
    }

    const homeRank = me === 'w' ? 1 : 8;
    const moveNum = Number(raw.fen().split(/\s+/)[5]) || 1;
    const scored = myNonPawns.map(p => {
        const pieceMoves = staticLegal.filter(m => m.from === p.sq);
        const safeMoves = staticQueryBoard
            ? pieceMoves.filter(m => safeSee(staticQueryBoard.fen(), m.from, m.to) >= 0)
            : [];
        const fIdx = FILES.indexOf(p.sq[0]);
        const rNum = Number(p.sq[1]);
        const relRank = me === 'w' ? rNum : (9 - rNum);
        const centerDist = Math.abs(3.5 - fIdx) + Math.abs(4.5 - relRank);
        const onRim = (fIdx === 0 || fIdx === 7) && p.type === 'n';
        const onBackRank = rNum === homeRank && (p.type === 'n' || p.type === 'b');
        const onOutpost = (p.type === 'n' || p.type === 'b') && isOutpostSquare(raw, p.sq, me);

        // Count own pawns and friendly pieces blocking bishop diagonals or rook vertical scope
        let blockedByOwnPawns = 0;
        const blockedByOwnPieces = [];
        let rookVerticalReach = 0;
        let rookBehindOwnPasser = false;
        let rookBlockerPawnSq = null;
        if (p.type === 'b') {
            // Track exact friendly blockers (pawns AND non-pawn pieces) along the bishop's 4 diagonal rays within 2 steps
            for (const [df, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                for (let step = 1; step <= 2; step++) {
                    const xf = fIdx + df * step, xr = rNum + dr * step;
                    if (xf < 0 || xf > 7 || xr < 1 || xr > 8) break;
                    const occSq = `${FILES[xf]}${xr}`;
                    const occ = raw.get(occSq);
                    if (occ) {
                        if (occ.color === me) {
                            if (occ.type === 'p') blockedByOwnPawns++;
                            else blockedByOwnPieces.push({ type: occ.type, name: PIECE_NAMES[occ.type] || 'piece', sq: occSq });
                        }
                        break;
                    }
                }
            }
        } else if (p.type === 'r') {
            rookVerticalReach = pieceMoves.filter(m => m.to[0] === p.sq[0]).length;
            const myPawnsOnFile = allPieces.filter(x => x.color === me && x.type === 'p' && x.sq[0] === p.sq[0]);
            const oppPawnsOnFile = allPieces.filter(x => x.color === opp && x.type === 'p' && x.sq[0] === p.sq[0]);
            const myPasserOnFile = myPawnsOnFile.find(mp => isPassedPawn(raw, mp.sq));
            const behindPasser = myPasserOnFile && (me === 'w' ? rNum < Number(myPasserOnFile.sq[1]) : rNum > Number(myPasserOnFile.sq[1]));
            if (behindPasser && squaresStrictlyBetween(p.sq, myPasserOnFile.sq).every(s => !raw.get(s))) {
                rookBehindOwnPasser = true;
            } else if (myPawnsOnFile.length > 0 && oppPawnsOnFile.length > 0) {
                blockedByOwnPawns = 3;
            } else if (myPawnsOnFile.length > 0) {
                blockedByOwnPawns = 2;
                rookBlockerPawnSq = myPawnsOnFile[0].sq;
            }
        }

        // Activity score: lower = worse piece.
        // For rooks on the back rank, vertical file scope matters much more than shuffling horizontally on rank 1/8!
        const effectiveMob = p.type === 'r'
            ? (rookVerticalReach * 1.4 + (safeMoves.length - Math.min(safeMoves.length, rookVerticalReach)) * 0.35)
            : (safeMoves.length * 0.65 + pieceMoves.length * 0.35);
        const expectedMob = p.type === 'n' ? 5 : (p.type === 'b' ? 6 : (p.type === 'r' ? 7 : 10));
        const isCentralizedMinor = (p.type === 'n' || p.type === 'b') && fIdx >= 2 && fIdx <= 5 && relRank >= 4 && relRank <= 6;
        let activityScore = (effectiveMob / expectedMob) * 40
            - centerDist * (p.type === 'r' ? 0.8 : 2.2)
            - (onRim ? 12 : 0)
            - (onBackRank ? 14 : 0)
            - blockedByOwnPawns * 5.0
            + (rookBehindOwnPasser ? 14 : 0)
            + (isCentralizedMinor ? 10 : 0)
            + (onOutpost ? 14 : 0);

        // Find best safe reroute move (1-ply or 2-ply hop)
        let bestReroute = null;
        let castleAdvice = null;
        const unblockingPawnMoves = [];
        const castStrAll = raw.fen().split(/\s+/)[2] || '-';
        const forfeitsCastlingAll = (me === 'w' && p.sq === 'h1' && castStrAll.includes('K'))
            || (me === 'w' && p.sq === 'a1' && castStrAll.includes('Q'))
            || (me === 'b' && p.sq === 'h8' && castStrAll.includes('k'))
            || (me === 'b' && p.sq === 'a8' && castStrAll.includes('q'));
        if (forfeitsCastlingAll) {
            const wantSan = p.sq[0] === 'h' ? 'O-O' : 'O-O-O';
            const castleMove = staticLegal.find(m => m.san === wantSan);
            if (castleMove) {
                castleAdvice = { san: wantSan, uci: `${castleMove.from}${castleMove.to}`, from: castleMove.from, to: castleMove.to, readyNow: true };
                if (canQueryMyMoves) {
                    bestReroute = { san: wantSan, uci: `${castleMove.from}${castleMove.to}`, from: castleMove.from, to: castleMove.to, gain: 10, isCastling: true };
                }
            } else {
                const corrSqs = p.sq[0] === 'h'
                    ? (me === 'w' ? ['f1', 'g1'] : ['f8', 'g8'])
                    : (me === 'w' ? ['b1', 'c1', 'd1'] : ['b8', 'c8', 'd8']);
                const blockers = corrSqs.filter(sq => raw.get(sq)).map(sq => `${PIECE_NAMES[raw.get(sq).type]} on ${sq}`);
                // Never push queenside castling (O-O-O) as rook advice when kingside castling (O-O) is ready or strictly closer!
                let skipForEasierShort = false;
                if (wantSan === 'O-O-O') {
                    const shortReady = staticLegal.some(m => m.san === 'O-O');
                    const canShortRight = castStrAll.includes(me === 'w' ? 'K' : 'k');
                    if (shortReady) {
                        skipForEasierShort = true;
                    } else if (canShortRight) {
                        const shortCorr = me === 'w' ? ['f1', 'g1'] : ['f8', 'g8'];
                        const shortBlockers = shortCorr.filter(sq => raw.get(sq)).length;
                        if (shortBlockers < blockers.length) skipForEasierShort = true;
                    }
                }
                if (!skipForEasierShort) {
                    castleAdvice = { san: wantSan, readyNow: false, blockers };
                }
            }
        }
        // For home-rank bishops blocked by own pawns, find concrete unblocking pawn pushes!
        if (p.type === 'b' && rNum === homeRank && safeMoves.length === 0 && staticQueryBoard) {
            const adjFiles = [fIdx - 1, fIdx + 1].filter(f => f >= 0 && f <= 7);
            const pDir = me === 'w' ? 1 : -1;
            for (const af of adjFiles) {
                const bpSq = `${FILES[af]}${homeRank + pDir}`;
                const bp = raw.get(bpSq);
                if (bp && bp.color === me && bp.type === 'p') {
                    const pushes = staticLegal.filter(m => m.from === bpSq && m.piece === 'p' && safeSee(staticQueryBoard.fen(), m.from, m.to) >= 0);
                    for (const pm of pushes.slice(0, 2)) {
                        if (!unblockingPawnMoves.some(x => x.san === pm.san)) {
                            unblockingPawnMoves.push({ san: pm.san, from: pm.from, to: pm.to, pawnSq: bpSq });
                        }
                    }
                }
            }
        }
        if (safeMoves.length > 0 && canQueryMyMoves && !bestReroute) {
            const castStr = myBoard.fen().split(/\s+/)[2] || '-';
            const forfeitsCastling = forfeitsCastlingAll;
            let bestGain = -999;
            if (!forfeitsCastling) {
                for (const m1 of safeMoves) {
                    const sim1 = safeChess(myBoard.fen());
                    sim1.move(m1);
                    // Reject any reroute that allows mate-in-1, opponent queen promotion, or net winning capture >= 2!
                    const oppMoves1 = sim1.moves({ verbose: true });
                    if (oppMoves1.some(om => om.san.includes('#'))) continue;
                    if (oppMoves1.some(om => om.promotion === 'q')) continue;
                    const sim1Fen = sim1.fen();
                    let hangsSomethingBig = false;
                    for (const om of oppMoves1) {
                        if (!om.captured) continue;
                        if (safeSee(sim1Fen, om.from, om.to, sim1) >= 1) {
                            hangsSomethingBig = true;
                            break;
                        }
                    }
                    if (!hangsSomethingBig) {
                        for (const om of oppMoves1) {
                            if (!om.san.includes('+') || om.captured) continue;
                            if (safeSee(sim1Fen, om.from, om.to, sim1) < 0) continue;
                            const simChk = safeChess(sim1Fen);
                            if (simChk?.move(om)) {
                                const hasForkWin = listPieces(simChk).some(fp =>
                                    fp.color === me && fp.type !== 'k' && (PIECE_VALUES[fp.type] || 0) >= 3
                                    && geometricAttackers(simChk, fp.sq, opp).some(a => a.sq === om.to)
                                    && safeRealDefenders(simChk.fen(), fp.sq, me).length === 0
                                );
                                if (hasForkWin) {
                                    hangsSomethingBig = true;
                                    break;
                                }
                            }
                        }
                    }
                    if (hangsSomethingBig) continue;

                    const f1 = FILES.indexOf(m1.to[0]);
                    const r1 = me === 'w' ? Number(m1.to[1]) : (9 - Number(m1.to[1]));
                    const cDist1 = Math.abs(3.5 - f1) + Math.abs(4.5 - r1);
                    let gain = (centerDist - cDist1) * 3;
                    if (p.type === 'r') {
                        const myP = listPieces(sim1).filter(x => x.color === me && x.type === 'p' && x.sq[0] === m1.to[0]).length;
                        const opP = listPieces(sim1).filter(x => x.color === opp && x.type === 'p' && x.sq[0] === m1.to[0]).length;
                        if (myP === 0 && opP === 0) gain += 12;
                        else if (myP === 0) gain += 8;
                        // Avoid retreating an active 7th/2nd rank rook back to a passive rank
                        const wasActiveRank = me === 'w' ? rNum >= 7 : rNum <= 2;
                        const toActiveRank = me === 'w' ? Number(m1.to[1]) >= 7 : Number(m1.to[1]) <= 2;
                        if (wasActiveRank && !toActiveRank) gain -= 16;
                    }
                    if ((p.type === 'n' || p.type === 'b') && isOutpostSquare(sim1, m1.to, me)) gain += 12;
                    const nextSimFen = !sim1.in_check() ? flipTurnFen(sim1Fen, me) : null;
                    let hop2 = null;
                    if (nextSimFen) {
                        const nb = safeChess(nextSimFen);
                        const m2s = nb ? nb.moves({ square: m1.to, verbose: true }).filter(m2 => safeSee(nextSimFen, m2.from, m2.to) >= 0) : [];
                        gain += Math.min(6, m2s.length - safeMoves.length);
                        const outpostHop = m2s.find(m2 => m2.to !== p.sq && isOutpostSquare(nb, m2.to, me));
                        if (outpostHop) {
                            gain += 7;
                            hop2 = outpostHop;
                        }
                    }
                    if (gain > bestGain && gain >= 0.0) {
                        bestGain = gain;
                        bestReroute = {
                            san: m1.san,
                            uci: `${m1.from}${m1.to}${m1.promotion || ''}`,
                            from: m1.from,
                            to: m1.to,
                            nextHopSan: hop2?.san || null,
                            nextHopTo: hop2?.to || null,
                            gain: Number(gain.toFixed(1))
                        };
                    }
                }
            }
        }

        let diagnosis = 'short on active squares';
        let diagnosisKind = 'low_squares';
        const firstOwnBlocker = blockedByOwnPieces[0] || null;
        if (safeMoves.length === 0) {
            diagnosis = 'completely boxed in with zero safe squares';
            diagnosisKind = 'boxed_in';
        } else if (onBackRank) {
            diagnosis = moveNum >= 15 ? 'tucked passively on the back rank' : 'still sitting undeveloped on its starting rank';
            diagnosisKind = moveNum >= 15 ? 'back_rank_late' : 'back_rank_early';
        } else if (onRim) {
            diagnosis = 'sidelined on the rim with half its reach cut off';
            diagnosisKind = 'knight_rim';
        } else if (p.type === 'b' && blockedByOwnPawns >= 2) {
            diagnosis = 'hemmed in behind its own same-colored central pawns';
            diagnosisKind = 'bad_bishop';
        } else if (p.type === 'b' && firstOwnBlocker && blockedByOwnPawns < 2) {
            diagnosis = `blocked on its diagonal by your ${firstOwnBlocker.name} on ${firstOwnBlocker.sq}`;
            diagnosisKind = 'blocked_by_own_piece';
        } else if (p.type === 'r' && blockedByOwnPawns === 3) {
            diagnosis = 'staring into a closed pawn file';
            diagnosisKind = 'rook_locked_file';
        } else if (p.type === 'r' && blockedByOwnPawns === 2) {
            diagnosis = rookBlockerPawnSq ? `stuck behind your pawn on ${rookBlockerPawnSq}` : 'blocked on its file by your own pawn';
            diagnosisKind = 'rook_blocked_own_pawn';
        } else if (safeMoves.length <= 2) {
            diagnosis = `restricted to only ${safeMoves.length} safe ${safeMoves.length === 1 ? 'square' : 'squares'}`;
            diagnosisKind = 'low_squares';
        }

        return {
            sq: p.sq,
            type: p.type,
            pieceName: p.name,
            legalCount: pieceMoves.length,
            safeCount: safeMoves.length,
            onRim,
            onBackRank,
            onOutpost,
            blockedByOwnPawns,
            blockedByOwnPieces,
            blockerPieceName: firstOwnBlocker?.name || null,
            blockerPieceSq: firstOwnBlocker?.sq || null,
            rookBehindOwnPasser,
            blockerPawnSq: rookBlockerPawnSq,
            activityScore: Number(activityScore.toFixed(1)),
            diagnosis,
            diagnosisKind,
            bestReroute,
            castleAdvice,
            unblockingPawnMoves
        };
    });

    // Prefer minor pieces & rooks over the queen when scores are close (queens rarely feel like the "worst piece" unless trapped)
    scored.sort((a, b) => {
        const adjA = a.activityScore + (a.type === 'q' && a.safeCount >= 3 ? 12 : 0);
        const adjB = b.activityScore + (b.type === 'q' && b.safeCount >= 3 ? 12 : 0);
        if (adjA !== adjB) return adjA - adjB;
        return a.sq.localeCompare(b.sq);
    });

    return {
        ok: true,
        pieces: scored,
        worst: scored[0] || null,
        secondWorst: scored[1] || null
    };
}

/**
 * Direct-Answer Solver Primitive: Evaluates all legal & 1-move-preparable pawn levers (`Pawn breaks`).
 */
export function evaluatePawnBreaks(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, immediateLevers: [], preparableLevers: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const myBoard = boardForSide(fen, me);
    const allPieces = listPieces(raw);
    const myPawns = allPieces.filter(p => p.color === me && p.type === 'p');
    const oppPawns = allPieces.filter(p => p.color === opp && p.type === 'p');

    const immediateLevers = [];
    const preparableLevers = [];
    const dir = me === 'w' ? 1 : -1;

    if (myBoard && myBoard.turn() === me) {
        const pawnMoves = myBoard.moves({ verbose: true }).filter(m => m.piece === 'p');
        for (const pm of pawnMoves) {
            const see = safeSee(myBoard.fen(), pm.from, pm.to);
            const sim = safeChess(myBoard.fen());
            sim.move(pm);
            const tf = FILES.indexOf(pm.to[0]);
            const tr = Number(pm.to[1]);
            // Check if advancing to pm.to challenges an enemy pawn on (tf-1, tr+dir) or (tf+1, tr+dir), or captures an enemy pawn
            const challengedEnemyPawns = [];
            if (pm.captured === 'p') {
                challengedEnemyPawns.push(pm.to);
            }
            for (const df of [-1, 1]) {
                const cf = tf + df, cr = tr + dir;
                if (cf < 0 || cf > 7 || cr < 1 || cr > 8) continue;
                const sq = `${FILES[cf]}${cr}`;
                const occ = sim.get(sq);
                if (occ && occ.color === opp && occ.type === 'p') challengedEnemyPawns.push(sq);
            }
            if (challengedEnemyPawns.length > 0) {
                const centerWeight = 4 - Math.abs(3.5 - tf);
                immediateLevers.push({
                    san: pm.san,
                    uci: `${pm.from}${pm.to}${pm.promotion || ''}`,
                    from: pm.from,
                    to: pm.to,
                    seePawns: see,
                    isSound: see >= 0,
                    isCapture: Boolean(pm.captured),
                    capturedName: pm.captured ? PIECE_NAMES[pm.captured] : null,
                    challengedEnemyPawns,
                    file: pm.to[0],
                    score: (see >= 0 ? 20 : -10) + see * 4 + centerWeight * 2 + (pm.captured === 'p' ? 2 : 5)
                });
            }
        }
    }

    // Also scan 1-step-ahead pawn pushes that aren't ready yet (needs rook/pawn support or blocker clearance)
    for (const mp of myPawns) {
        const mf = FILES.indexOf(mp.sq[0]);
        const mr = Number(mp.sq[1]);
        const pushRank = mr + dir;
        if (pushRank < 2 || pushRank > 7) continue;
        const startRank = me === 'w' ? 2 : 7;
        const candidateRanks = mr === startRank ? [pushRank, mr + dir * 2] : [pushRank];
        for (const targetRank of candidateRanks) {
            if (targetRank < 2 || targetRank > 7) continue;
            const pushSq = `${FILES[mf]}${targetRank}`;
            if (immediateLevers.some(l => l.from === mp.sq && l.to === pushSq)) continue;
            const challenged = [];
            for (const df of [-1, 1]) {
                const cf = mf + df, cr = targetRank + dir;
                if (cf < 0 || cf > 7 || cr < 1 || cr > 8) continue;
                const sq = `${FILES[cf]}${cr}`;
                if (oppPawns.some(op => op.sq === sq)) challenged.push(sq);
            }
            if (!challenged.length) continue;
            const blocker = raw.get(pushSq);
            // Never call a pawn blocked head-on by an opposing pawn (e.g. d4 vs d5) a "preparable pawn break"
            if (blocker && blocker.color === opp && blocker.type === 'p') continue;
            // For 2-square pushes, also skip if step 1 is blocked by an opposing pawn
            if (targetRank !== pushRank) {
                const midBlocker = raw.get(`${FILES[mf]}${pushRank}`);
                if (midBlocker && midBlocker.color === opp && midBlocker.type === 'p') continue;
            }
            preparableLevers.push({
                pawnSq: mp.sq,
                breakSq: pushSq,
                challengedEnemyPawns: challenged,
                blockerPiece: blocker ? `${colorName(blocker.color)} ${PIECE_NAMES[blocker.type]}` : null,
                blockerPieceName: blocker ? PIECE_NAMES[blocker.type] : null,
                blockerOwnedByMe: Boolean(blocker && blocker.color === me),
                needsSupport: !blocker
            });
        }
    }

    immediateLevers.sort((a, b) => b.score - a.score || a.to.localeCompare(b.to));
    return {
        ok: true,
        myPawnCount: myPawns.length,
        oppPawnCount: oppPawns.length,
        immediateLevers,
        soundLevers: immediateLevers.filter(l => l.isSound),
        preparableLevers: preparableLevers.slice(0, 3)
    };
}

/**
 * Direct-Answer Solver Primitive: Evaluates currently available piece trades & exchange rules (`Trade or keep?`).
 */
export function evaluatePieceTrades(fen, playerColor = 'w', evalCp = null) {
    const raw = safeChess(fen);
    if (!raw) return { ok: false };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(raw);
    const myMat = all.filter(p => p.color === me && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const oppMat = all.filter(p => p.color === opp && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const matDiff = myMat - oppMat;
    const myPawnsCount = all.filter(p => p.color === me && p.type === 'p').length;

    const myBoard = boardForSide(fen, me);
    const availableCaptures = [];
    if (myBoard && myBoard.turn() === me) {
        for (const m of myBoard.moves({ verbose: true })) {
            if (!m.captured || m.piece === 'p' && m.captured === 'p') continue;
            if (m.piece === 'k') continue;
            const see = safeSee(myBoard.fen(), m.from, m.to);
            const myVal = PIECE_VALUES[m.piece] || 0;
            const capVal = PIECE_VALUES[m.captured] || 0;
            if (capVal >= 3 || myVal >= 3) {
                availableCaptures.push({
                    san: m.san,
                    uci: `${m.from}${m.to}${m.promotion || ''}`,
                    from: m.from,
                    to: m.to,
                    myPiece: PIECE_NAMES[m.piece],
                    theirPiece: PIECE_NAMES[m.captured],
                    seePawns: see,
                    isWinningCapture: see >= 1,
                    isEqualTrade: see === 0 && Math.abs(myVal - capVal) <= 0
                });
            }
        }
    }
    availableCaptures.sort((a, b) => b.seePawns - a.seePawns);

    let policy = 'SELECTIVE';
    let rationale = 'Trade only when it improves your remaining pieces or removes an active enemy defender.';
    if (matDiff >= 2) {
        policy = 'TRADE_PIECES_KEEP_PAWNS';
        rationale = `You lead in material (${myMat} vs ${oppMat} points), so trading major and minor pieces cuts counterplay while keeping pawns to promote.`;
    } else if (matDiff <= -2) {
        policy = 'AVOID_PIECE_TRADES_TRADE_PAWNS';
        rationale = `You trail in material (${myMat} vs ${oppMat} points), so keep pieces on the board for complication chances and trade pawns when possible.`;
    } else if (Number.isFinite(evalCp) && evalCp >= 180) {
        policy = 'TRADE_PIECES_KEEP_PAWNS';
        rationale = `Material is close (${myMat} vs ${oppMat} points), but your positional edge favors trading down your opponent's active defenders.`;
    } else if (Number.isFinite(evalCp) && evalCp <= -180) {
        policy = 'AVOID_PIECE_TRADES_TRADE_PAWNS';
        rationale = `Material is close (${myMat} vs ${oppMat} points), but your position is under pressure, so keep pieces active to fight for counterplay.`;
    } else if (myPawnsCount >= 6 && all.filter(p => p.color === me && ['n', 'b'].includes(p.type)).length >= 2) {
        const myAdvancedCount = all.filter(p => p.color === me && Number(p.sq[1]) >= (me === 'w' ? 4 : 1) && Number(p.sq[1]) <= (me === 'w' ? 8 : 5)).length;
        const oppAdvancedCount = all.filter(p => p.color === opp && Number(p.sq[1]) >= (opp === 'w' ? 4 : 1) && Number(p.sq[1]) <= (opp === 'w' ? 8 : 5)).length;
        const mySpace = all.filter(p => p.color === me && p.type === 'p' && (me === 'w' ? Number(p.sq[1]) >= 4 : Number(p.sq[1]) <= 5)).length;
        const oppSpace = all.filter(p => p.color === opp && p.type === 'p' && (opp === 'w' ? Number(p.sq[1]) >= 4 : Number(p.sq[1]) <= 5)).length;
        if (mySpace <= oppSpace - 2 && myAdvancedCount <= 2 && oppAdvancedCount >= myAdvancedCount + 2) {
            policy = 'TRADE_ONE_PAIR_FOR_SPACE';
            rationale = 'Your pieces are short on maneuvering room, so lightening the board frees squares for the rest of your army.';
        }
    }

    return {
        ok: true,
        myMaterial: myMat,
        oppMaterial: oppMat,
        materialDiff: matDiff,
        policy,
        rationale,
        winningCaptures: availableCaptures.filter(c => c.isWinningCapture),
        equalTrades: availableCaptures.filter(c => c.isEqualTrade)
    };
}

/**
 * Direct-Answer Solver Primitive: Side-by-side King Safety Audit for BOTH kings (`King safety`).
 */
export function evaluateKingSafetyAudit(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(raw);
    const castlingStr = raw.fen().split(/\s+/)[2] || '-';
    const nonPawnMat = all.filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const totalQueens = all.filter(p => p.type === 'q').length;
    const isEndgame = nonPawnMat <= 16 || (totalQueens === 0 && nonPawnMat <= 24);

    const hasPawnAt = (side, sq) => {
        const occ = raw.get(sq);
        return Boolean(occ && occ.color === side && occ.type === 'p');
    };

    const auditSide = side => {
        const enemy = otherColor(side);
        const king = all.find(p => p.color === side && p.type === 'k');
        if (!king) return null;
        const kf = FILES.indexOf(king.sq[0]);
        const kr = Number(king.sq[1]);
        const homeRank = side === 'w' ? 1 : 8;
        const shieldRank1 = side === 'w' ? 2 : 7;
        const shieldRank2 = side === 'w' ? 3 : 6;
        const canShort = castlingStr.includes(side === 'w' ? 'K' : 'k');
        const canLong = castlingStr.includes(side === 'w' ? 'Q' : 'q');
        const hRookOcc = raw.get(`h${homeRank}`);
        const aRookOcc = raw.get(`a${homeRank}`);
        const hRookStillHome = Boolean(hRookOcc && hRookOcc.color === side && hRookOcc.type === 'r');
        const aRookStillHome = Boolean(aRookOcc && aRookOcc.color === side && aRookOcc.type === 'r');
        const inFianchettoShelter = !isEndgame && (
            (side === 'w' && king.sq === 'g2' && hasPawnAt('w', 'f2') && hasPawnAt('w', 'g3') && hasPawnAt('w', 'h2'))
            || (side === 'w' && king.sq === 'b2' && hasPawnAt('w', 'a2') && hasPawnAt('w', 'b3') && hasPawnAt('w', 'c2'))
            || (side === 'b' && king.sq === 'g7' && hasPawnAt('b', 'f7') && hasPawnAt('b', 'g6') && hasPawnAt('b', 'h7'))
            || (side === 'b' && king.sq === 'b7' && hasPawnAt('b', 'a7') && hasPawnAt('b', 'b6') && hasPawnAt('b', 'c7'))
        );
        const isCastledKingside = !isEndgame && kr === homeRank && kf >= 6 && !canShort && !hRookStillHome;
        const isCastledQueenside = !isEndgame && kr === homeRank && kf <= 2 && !canLong && !aRookStillHome;
        const stuckInCenter = !isEndgame && (kf === 3 || kf === 4) && kr === homeRank;
        const walkedOut = !isEndgame && !isCastledKingside && !isCastledQueenside && !inFianchettoShelter && !stuckInCenter;
        const activeInEndgame = isEndgame && kr >= 3 && kr <= 6 && kf >= 2 && kf <= 5;
        const inCheckNow = raw.turn() === side && raw.in_check();

        const nearFiles = [kf - 1, kf, kf + 1].filter(f => f >= 0 && f <= 7).map(f => FILES[f]);
        const shieldPawns = [];
        const openFilesNearKing = [];
        const halfOpenAgainstKing = [];
        for (const nf of nearFiles) {
            const myP = all.filter(p => p.color === side && p.type === 'p' && p.sq[0] === nf);
            const opP = all.filter(p => p.color === enemy && p.type === 'p' && p.sq[0] === nf);
            const hasCloseShield = myP.some(p => Number(p.sq[1]) === shieldRank1 || Number(p.sq[1]) === shieldRank2);
            if (hasCloseShield) shieldPawns.push(nf);
            if (myP.length === 0 && opP.length === 0) openFilesNearKing.push(nf);
            else if (myP.length === 0 && opP.length > 0) halfOpenAgainstKing.push(nf);
        }

        // Separate enemy pieces (n,b,r,q) from enemy pawns attacking the 3x3 king zone
        const zonePieceAttackers = new Set();
        const zonePawnAttackers = new Set();
        for (let df = -1; df <= 1; df++) {
            for (let dr = -1; dr <= 1; dr++) {
                const zf = kf + df, zr = kr + dr;
                if (zf < 0 || zf > 7 || zr < 1 || zr > 8) continue;
                const zsq = `${FILES[zf]}${zr}`;
                for (const atk of geometricAttackers(raw, zsq, enemy)) {
                    if (atk.type === 'k') continue;
                    if (atk.type === 'p') zonePawnAttackers.add(`${atk.name}@${atk.sq}`);
                    else zonePieceAttackers.add(`${atk.name}@${atk.sq}`);
                }
            }
        }

        const enemyQueens = all.filter(p => p.color === enemy && p.type === 'q').length;
        const enemyHeavyCount = all.filter(p => p.color === enemy && (p.type === 'q' || p.type === 'r')).length;
        const moveNumKs = Number(raw.fen().split(/\s+/)[5]) || 1;
        let dangerScore = 0;
        if (!isEndgame) {
            if (enemyQueens > 0) {
                if (stuckInCenter) {
                    dangerScore += (moveNumKs <= 6 && !inCheckNow && zonePieceAttackers.size === 0) ? 12 : 28;
                }
                if (walkedOut) dangerScore += (kr === homeRank ? 18 : 28);
                if ((isCastledKingside || isCastledQueenside) && !shieldPawns.includes(FILES[kf])) {
                    dangerScore += 12;
                }
                dangerScore += openFilesNearKing.length * 14 + halfOpenAgainstKing.length * 10;
                dangerScore += Math.max(0, nearFiles.length - shieldPawns.length) * (moveNumKs <= 6 ? 3 : 8);
            } else if (walkedOut && kr !== homeRank) {
                dangerScore += 14;
            }
            dangerScore += zonePieceAttackers.size * 12 + zonePawnAttackers.size * 4;
        } else {
            if (enemyHeavyCount >= 2 || zonePieceAttackers.size >= 2) {
                dangerScore += zonePieceAttackers.size * 11;
            }
        }
        if (!isEndgame && zonePieceAttackers.size >= 2) {
            dangerScore = Math.max(dangerScore, 26);
        }
        if (!isEndgame && walkedOut && kr !== homeRank && zonePieceAttackers.size >= 1) {
            dangerScore = Math.max(dangerScore, 40);
        }
        if (!isEndgame && walkedOut && kr !== homeRank && shieldPawns.length === 0) {
            dangerScore = Math.max(dangerScore, 32);
        }
        // Check if opponent has immediate mate-in-1 against this king!
        const enemyBoardFen = raw.turn() === enemy ? raw.fen() : flipTurnFen(raw.fen(), enemy);
        if (enemyBoardFen) {
            const eb = safeChess(enemyBoardFen);
            if (eb && eb.moves().some(san => san.includes('#'))) dangerScore = Math.max(dangerScore, 55);
        }
        if (inCheckNow) dangerScore += 35;

        const status = (isEndgame && enemyQueens === 0 && !inCheckNow && dangerScore < 35)
            ? (activeInEndgame ? 'ACTIVE' : 'SAFE')
            : (dangerScore >= 40 ? 'EXPOSED' : (dangerScore >= 20 ? 'DRAFTY' : (activeInEndgame ? 'ACTIVE' : 'SAFE')));
        return {
            side,
            sideName: colorName(side),
            kingSq: king.sq,
            isEndgame,
            totalQueens,
            enemyQueens,
            inCheckNow,
            activeInEndgame,
            canCastleShort: canShort,
            canCastleLong: canLong,
            isCastled: isCastledKingside || isCastledQueenside,
            inFianchettoShelter,
            stuckInCenter,
            walkedOut,
            shieldFilesIntact: shieldPawns,
            openFilesNearKing: isEndgame ? [] : openFilesNearKing,
            halfOpenAgainstKing: isEndgame ? [] : halfOpenAgainstKing,
            zoneAttackers: [...zonePieceAttackers],
            zonePawnAttackers: [...zonePawnAttackers],
            dangerScore,
            status
        };
    };

    return {
        ok: true,
        isEndgame,
        totalQueens,
        myKing: auditSide(me),
        oppKing: auditSide(opp)
    };
}

/**
 * Direct-Answer Solver Primitive: Finds undefended/loose enemy targets, weak pawns, and permanent outposts (`Targets & outposts`).
 */
export function evaluateTargetsAndOutposts(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, looseTargets: [], weakEnemyPawns: [], outposts: [], pieceInventory: {} };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(raw);
    const isPureKP = all.every(p => p.type === 'k' || p.type === 'p');
    const myBoard = boardForSide(fen, me);

    // Precompute squares `me` can safely threaten in 1 move so we only call reachable enemy pieces "targets"
    const oneMoveThreatSquares = new Set();
    if (myBoard && myBoard.turn() === me) {
        const myMoves = myBoard.moves({ verbose: true });
        for (const m of myMoves) {
            if (m.captured && safeSee(myBoard.fen(), m.from, m.to, myBoard) >= 0) {
                oneMoveThreatSquares.add(m.to);
            }
        }
        // Fast check on squares attacked after safe quiet moves
        for (const m of myMoves) {
            if (m.captured || oneMoveThreatSquares.size > 16) continue;
            myBoard.move(m);
            for (const ep of all) {
                if (ep.color !== opp || ep.type === 'k') continue;
                if (oneMoveThreatSquares.has(ep.sq)) continue;
                if (geometricAttackers(myBoard, ep.sq, me).some(a => a.sq === m.to)) {
                    if (safeRealDefenders(myBoard.fen(), ep.sq, opp).length === 0) {
                        oneMoveThreatSquares.add(ep.sq);
                    }
                }
            }
            myBoard.undo();
        }
    }

    const looseTargets = [];
    const weakEnemyPawns = [];
    for (const ep of all) {
        if (ep.color !== opp || ep.type === 'k') continue;
        const defs = safeRealDefenders(raw.fen(), ep.sq, opp);
        const myAtks = geometricAttackers(raw, ep.sq, me);
        const val = PIECE_VALUES[ep.type] || 1;
        const lowerAtk = myAtks.find(a => (PIECE_VALUES[a.type] || 0) < val);
        const erNum = Number(ep.sq[1]);
        const onOwnBackTwo = opp === 'b' ? erNum >= 7 : erNum <= 2;
        const isStartingCornerRook = ep.type === 'r' && (
            (opp === 'b' && (ep.sq === 'a8' || ep.sq === 'h8'))
            || (opp === 'w' && (ep.sq === 'a1' || ep.sq === 'h1'))
        );
        const isStartingOrFianchettoBishop = ep.type === 'b' && (
            (opp === 'b' && ['b7', 'c8', 'f8', 'g7'].includes(ep.sq))
            || (opp === 'w' && ['b2', 'c1', 'f1', 'g2'].includes(ep.sq))
        );

        const directlyAttacked = myAtks.length > 0;
        const safelyReachable = oneMoveThreatSquares.has(ep.sq);
        const isHomeRankPawn = ep.type === 'p' && erNum === (opp === 'b' ? 7 : 2);
        const exposedForward = !onOwnBackTwo && defs.length === 0;
        const winningNow = directlyAttacked && myAtks.some(a => safeSee(raw.fen(), a.sq, ep.sq, raw) >= 1);

        if ((defs.length === 0 && (directlyAttacked || safelyReachable || (exposedForward && !isStartingCornerRook && !isStartingOrFianchettoBishop) || (isPureKP && ep.type === 'p'))) || (lowerAtk && winningNow)) {
            if ((isStartingCornerRook || isStartingOrFianchettoBishop) && !directlyAttacked) continue;
            if (!isPureKP && isHomeRankPawn && !directlyAttacked) continue;
            looseTargets.push({
                sq: ep.sq,
                type: ep.type,
                pieceName: ep.name,
                undefended: defs.length === 0,
                attackedNow: directlyAttacked,
                safelyReachable,
                lowerAttacker: lowerAtk ? `${lowerAtk.name} on ${lowerAtk.sq}` : null,
                priority: (defs.length === 0 ? 15 : 8) + val * 3 + (directlyAttacked ? 14 : (safelyReachable ? 6 : 0))
            });
        } else if (ep.type === 'p' && isIsolatedPawn(raw, ep.sq)) {
            const ef = ep.sq[0];
            const efIdx = FILES.indexOf(ef);
            const adjFiles = [FILES[efIdx - 1], FILES[efIdx + 1]].filter(Boolean);
            const isEdgePawn = ef === 'a' || ef === 'h';
            const isHomeRank = Number(ep.sq[1]) === (opp === 'b' ? 7 : 2);
            const stepForward = opp === 'b' ? -1 : 1;
            const blockRank = Number(ep.sq[1]) + stepForward;
            const blockSq = (blockRank >= 2 && blockRank <= 7 && !isHomeRank) ? `${ef}${blockRank}` : null;
            weakEnemyPawns.push({
                sq: ep.sq,
                kind: 'isolated pawn',
                isEdgePawn,
                isHomeRank,
                adjFiles,
                blockSq,
                defendersCount: defs.length,
                attackersCount: myAtks.length
            });
        }
    }
    looseTargets.sort((a, b) => b.priority - a.priority || a.sq.localeCompare(b.sq));
    weakEnemyPawns.sort((a, b) => {
        const rank = wp => (wp.isEdgePawn ? 2 : 0) + (wp.isHomeRank ? 1 : 0);
        return rank(a) - rank(b) || b.attackersCount - a.attackersCount || a.sq.localeCompare(b.sq);
    });

    const myPawns = all.filter(p => p.color === me && p.type === 'p').length;
    const oppPawns = all.filter(p => p.color === opp && p.type === 'p').length;
    const myKnights = all.filter(p => p.color === me && p.type === 'n').length;
    const oppKnights = all.filter(p => p.color === opp && p.type === 'n').length;
    const myBishopsList = all.filter(p => p.color === me && p.type === 'b');
    const myBishops = myBishopsList.length;
    const oppBishops = all.filter(p => p.color === opp && p.type === 'b').length;
    const myBishopColors = new Set(myBishopsList.map(bp => (FILES.indexOf(bp.sq[0]) + Number(bp.sq[1])) % 2));
    const myRooks = all.filter(p => p.color === me && p.type === 'r').length;
    const oppRooks = all.filter(p => p.color === opp && p.type === 'r').length;
    const myQueens = all.filter(p => p.color === me && p.type === 'q').length;
    const oppQueens = all.filter(p => p.color === opp && p.type === 'q').length;

    const outposts = [];
    for (const r of (me === 'w' ? [6, 5, 4] : [3, 4, 5])) {
        for (const f of ['d', 'e', 'c', 'f', 'b', 'g']) {
            const sq = `${f}${r}`;
            const occ = raw.get(sq);
            if (occ && occ.color === opp && occ.type === 'p') continue;
            if (isOutpostSquare(raw, sq, me)) {
                const sqColor = (FILES.indexOf(f) + r) % 2;
                const bishopMatchesColor = myBishopColors.has(sqColor);
                const occIsMinor = occ && occ.color === me && (occ.type === 'n' || occ.type === 'b');
                if (occ && occ.color === me && occ.type === 'p') continue;
                outposts.push({
                    sq,
                    isEmpty: !occ,
                    occupiedByMe: occIsMinor ? PIECE_NAMES[occ.type] : null,
                    bishopMatchesColor
                });
            }
        }
    }

    const outpostBlockers = [];
    const centralTargetSquares = me === 'w' ? ['d5', 'e5', 'c5', 'f5'] : ['d4', 'e4', 'c4', 'f4'];
    const oppPawnsAll = all.filter(p => p.color === opp && p.type === 'p');
    for (const cSq of centralTargetSquares) {
        const cfIdx = FILES.indexOf(cSq[0]);
        const cRank = Number(cSq[1]);
        const kickingObjs = oppPawnsAll.filter(op => {
            const ofIdx = FILES.indexOf(op.sq[0]);
            const oRank = Number(op.sq[1]);
            const ahead = opp === 'b' ? oRank > cRank : oRank < cRank;
            if (!ahead || Math.abs(ofIdx - cfIdx) !== 1) return false;
            // Verify the pawn is not permanently blocked by an opposing pawn on its advance path
            const stepDir = opp === 'b' ? -1 : 1;
            const kickFromRank = cRank + stepDir * -1; // rank from which opponent pawn attacks cSq
            let r = oRank + stepDir;
            while (opp === 'b' ? r >= kickFromRank : r <= kickFromRank) {
                if (r < 2 || r > 7) break;
                const occ = raw.get(`${op.sq[0]}${r}`);
                if (occ && occ.type === 'p' && occ.color === me) return false;
                r += stepDir;
            }
            return true;
        });
        if (kickingObjs.length > 0) {
            const stepDir = opp === 'b' ? -1 : 1;
            const kickFromRank = cRank + stepDir * -1;
            const coveringPawns = kickingObjs.filter(op => Number(op.sq[1]) === kickFromRank).map(op => op.sq);
            const advancingPawns = kickingObjs.filter(op => Number(op.sq[1]) !== kickFromRank).map(op => op.sq);
            outpostBlockers.push({
                sq: cSq,
                kickingPawns: kickingObjs.map(op => op.sq).slice(0, 2),
                coveringPawns: coveringPawns.slice(0, 2),
                advancingPawns: advancingPawns.slice(0, 2)
            });
        }
    }

    return {
        ok: true,
        looseTargets: looseTargets.slice(0, 4),
        weakEnemyPawns: weakEnemyPawns.slice(0, 3),
        outposts: outposts.slice(0, 3),
        outpostBlockers: outpostBlockers.slice(0, 3),
        pieceInventory: {
            myPawns, oppPawns,
            myKnights, oppKnights,
            myBishops, oppBishops,
            myRooks, oppRooks,
            myQueens, oppQueens,
            myBishopColors: [...myBishopColors]
        }
    };
}

/**
 * Direct-Answer Solver Primitive: Exact Endgame Guide (Rule of the Square, King Opposition, Key Squares, Rook behind passed pawn).
 */
export function evaluateEndgameGuide(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(raw);
    const nonPawnMat = all.filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const queensCount = all.filter(p => p.type === 'q').length;

    const myKing = all.find(p => p.color === me && p.type === 'k');
    const oppKing = all.find(p => p.color === opp && p.type === 'k');
    const myPassed = all.filter(p => p.color === me && p.type === 'p' && isPassedPawn(raw, p.sq));
    const oppPassed = all.filter(p => p.color === opp && p.type === 'p' && isPassedPawn(raw, p.sq));

    const isEndgame = nonPawnMat <= 16 || (queensCount === 0 && nonPawnMat <= 24);
    if (!isEndgame) {
        return {
            ok: true,
            isEndgame: false,
            nonPawnMaterial: nonPawnMat,
            myKingSq: myKing?.sq || '',
            oppKingSq: oppKing?.sq || '',
            passedPawns: myPassed.map(p => p.sq),
            myPassedPawns: myPassed.map(p => p.sq),
            oppPassedPawns: oppPassed.map(p => p.sq)
        };
    }

    const myPieces = all.filter(p => p.color === me && p.type !== 'k' && p.type !== 'p');
    const oppPieces = all.filter(p => p.color === opp && p.type !== 'k' && p.type !== 'p');

    // Pure King + Pawn endgame math: Opposition & Rule of the Square!
    const isPureKingPawn = myPieces.length === 0 && oppPieces.length === 0;
    let opposition = null;
    if (isPureKingPawn && !raw.in_check() && myKing && oppKing) {
        const df = Math.abs(FILES.indexOf(myKing.sq[0]) - FILES.indexOf(oppKing.sq[0]));
        const dr = Math.abs(Number(myKing.sq[1]) - Number(oppKing.sq[1]));
        if ((df === 0 && dr === 2) || (dr === 0 && df === 2)) {
            const holder = raw.turn() === me ? opp : me;
            opposition = { kind: 'direct', holder, holderName: colorName(holder) };
        } else if ((df === 0 && dr % 2 === 0 && dr >= 4) || (dr === 0 && df % 2 === 0 && df >= 4)) {
            const holder = raw.turn() === me ? opp : me;
            opposition = { kind: 'distant', holder, holderName: colorName(holder) };
        }
    }

    let squareRule = null;
    if (isPureKingPawn && myPassed.length > 0 && oppKing) {
        const pp = myPassed.sort((a, b) => me === 'w' ? Number(b.sq[1]) - Number(a.sq[1]) : Number(a.sq[1]) - Number(b.sq[1]))[0];
        const promRank = me === 'w' ? 8 : 1;
        const pRank = Number(pp.sq[1]);
        const startRank = me === 'w' ? 2 : 7;
        const effRank = pRank === startRank ? (pRank + (me === 'w' ? 1 : -1)) : pRank;
        const stepsToQueen = Math.abs(promRank - effRank);
        const promSq = `${pp.sq[0]}${promRank}`;
        const kingDist = Math.max(
            Math.abs(FILES.indexOf(oppKing.sq[0]) - FILES.indexOf(promSq[0])),
            Math.abs(Number(oppKing.sq[1]) - promRank)
        ) - (raw.turn() === opp ? 1 : 0);
        const oppRacing = oppPassed.find(op => {
            const oProm = opp === 'w' ? 8 : 1;
            const oSteps = Math.abs(oProm - Number(op.sq[1]));
            return oSteps <= stepsToQueen + 1;
        }) || null;
        const outsideSquare = kingDist > stepsToQueen;
        squareRule = {
            pawnSq: pp.sq,
            promSq,
            stepsToQueen,
            enemyKingDist: Math.max(0, kingDist),
            outsideSquare,
            oppCounterPasser: oppRacing ? oppRacing.sq : null,
            unstoppableAlone: outsideSquare && !oppRacing
        };
    }

    const isRookEndgame = myPieces.every(p => p.type === 'r') && oppPieces.every(p => p.type === 'r') && (myPieces.length + oppPieces.length > 0);
    const theoreticalEndgame = detectTheoreticalEndgame(raw.fen(), me);
    return {
        ok: true,
        isEndgame: true,
        isPureKingPawn,
        isRookEndgame,
        nonPawnMaterial: nonPawnMat,
        myKingSq: myKing?.sq || '',
        oppKingSq: oppKing?.sq || '',
        passedPawns: myPassed.map(p => p.sq),
        myPassedPawns: myPassed.map(p => p.sq),
        oppPassedPawns: oppPassed.map(p => p.sq),
        opposition,
        squareRule,
        theoreticalEndgame
    };
}

const _threatsCache = new Map();

function inspectBackRankJail(board, kingSq, side) {
    if (!board || !kingSq) return { isBackRankTrapped: false, blockingShelterSquares: [], escapeSquares: [] };
    const homeRank = side === 'w' ? 1 : 8;
    const secondRank = side === 'w' ? 2 : 7;
    if (Number(kingSq[1]) !== homeRank) {
        return { isBackRankTrapped: false, blockingShelterSquares: [], escapeSquares: [] };
    }
    const kf = FILES.indexOf(kingSq[0]);
    const opp = otherColor(side);
    const blockingShelterSquares = [];
    const escapeSquares = [];
    for (let df = -1; df <= 1; df++) {
        const nf = kf + df;
        if (nf < 0 || nf > 7) continue;
        const sq = `${FILES[nf]}${secondRank}`;
        const occ = board.get(sq);
        if (occ && occ.color === side) {
            blockingShelterSquares.push(sq);
        } else if (geometricAttackers(board, sq, opp).length === 0) {
            escapeSquares.push(sq);
        }
    }
    return {
        isBackRankTrapped: escapeSquares.length === 0 && blockingShelterSquares.length >= 2,
        blockingShelterSquares,
        escapeSquares
    };
}

function detectForcedCheckMateNet(oppFen, checkMove, maxOpponentPlies = 3) {
    // Tests whether `checkMove` (already verified legal check, not `#`) forces mate in <= 3 opponent moves
    // when defender has <= 3 evasions at step 1 and <= 2 at step 2 (catches classic back-rank & smothered nets quickly).
    const sim1 = safeChess(oppFen);
    if (!sim1) return null;
    const mv1 = sim1.move(checkMove);
    if (!mv1) return null;
    const evasions1 = sim1.moves({ verbose: true });
    if (evasions1.length === 0) {
        return sim1.in_checkmate() ? { mateIn: 1, sampleMateLineSans: [mv1.san] } : null;
    }
    if (evasions1.length > 3) return null;

    let worstMateIn = 1;
    let sampleLine = null;
    for (const ev1 of evasions1) {
        const sim2 = safeChess(sim1.fen());
        if (!sim2) return null;
        sim2.move(ev1);
        const oppReplies2 = sim2.moves({ verbose: true });
        // First check immediate mate in 2 (fastest possible!)
        const mate2 = oppReplies2.find(m => m.san.includes('#'));
        if (mate2) {
            if (2 > worstMateIn) worstMateIn = 2;
            if (!sampleLine) sampleLine = [mv1.san, ev1.san, mate2.san];
            continue;
        }
        if (maxOpponentPlies < 3) return null;
        // Otherwise check forcing checks leading to mate in 3
        let foundMate3 = null;
        for (const m2 of oppReplies2) {
            if (!m2.san.includes('+')) continue;
            const sim3 = safeChess(sim2.fen());
            if (!sim3) continue;
            sim3.move(m2);
            const evasions2 = sim3.moves({ verbose: true });
            if (evasions2.length === 0 || evasions2.length > 2) continue;
            let allEv2Mated = true;
            let sampleM3 = '';
            let sampleEv2 = '';
            for (const ev2 of evasions2) {
                const sim4 = safeChess(sim3.fen());
                if (!sim4) { allEv2Mated = false; break; }
                sim4.move(ev2);
                const m3 = sim4.moves({ verbose: true }).find(m => m.san.includes('#'));
                if (!m3) { allEv2Mated = false; break; }
                if (!sampleM3) { sampleEv2 = ev2.san; sampleM3 = m3.san; }
            }
            if (allEv2Mated) {
                foundMate3 = [mv1.san, ev1.san, m2.san, sampleEv2, sampleM3];
                break;
            }
        }
        if (!foundMate3) return null;
        if (3 > worstMateIn) worstMateIn = 3;
        if (!sampleLine || foundMate3.length > sampleLine.length) sampleLine = foundMate3;
    }
    return { mateIn: worstMateIn, sampleMateLineSans: sampleLine || [mv1.san] };
}

/**
 * Direct-Answer Solver Primitive: Immediate Opponent Null-Move Threat Scanner (`Threats`).
 * Includes 2-to-3-ply forced checkmate net detection (e.g. back-rank Rxc1+ Bf1 Rxf1+ Kxf1 Qd1#).
 */
export function evaluateImmediateThreats(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, threats: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const cacheKey = `${raw.fen()}|${me}`;
    if (_threatsCache.has(cacheKey)) return _threatsCache.get(cacheKey);

    if (raw.turn() === me && raw.in_check()) {
        const myKing = listPieces(raw).find(p => p.color === me && p.type === 'k');
        const checkers = myKing ? geometricAttackers(raw, myKing.sq, opp) : [];
        const evasions = raw.moves({ verbose: true });
        const checkResult = {
            ok: true,
            inCheckNow: true,
            checkers,
            legalEvasions: evasions.map(m => ({ san: m.san, uci: `${m.from}${m.to}${m.promotion || ''}`, from: m.from, to: m.to })),
            threats: [{
                kind: 'IN_CHECK',
                priority: 100,
                checkerPiece: checkers[0]?.name || 'piece',
                checkerSq: checkers[0]?.sq || '',
                kingSq: myKing?.sq || ''
            }]
        };
        if (_threatsCache.size > 128) _threatsCache.clear();
        _threatsCache.set(cacheKey, checkResult);
        return checkResult;
    }

    const oppFen = raw.turn() === opp ? raw.fen() : flipTurnFen(raw.fen(), opp);
    if (!oppFen) return { ok: true, inCheckNow: false, threats: [] };
    const oppBoard = safeChess(oppFen);
    if (!oppBoard) return { ok: true, inCheckNow: false, threats: [] };

    const myKing = listPieces(oppBoard).find(p => p.color === me && p.type === 'k');
    const backRankJail = inspectBackRankJail(oppBoard, myKing?.sq || '', me);
    const threats = [];
    const oppMoves = oppBoard.moves({ verbose: true });
    for (const m of oppMoves) {
        if (m.san.includes('#')) {
            const isBackRank = backRankJail.isBackRankTrapped
                && Number(m.to[1]) === (me === 'w' ? 1 : 8)
                && ['r', 'q'].includes(m.piece);
            threats.push({
                kind: isBackRank ? 'BACK_RANK_MATE_NET' : 'MATE_IN_ONE',
                mateIn: 1,
                priority: 100,
                san: m.san,
                from: m.from,
                to: m.to,
                attackerPiece: PIECE_NAMES[m.piece],
                targetPiece: m.captured ? PIECE_NAMES[m.captured] : 'king',
                targetSq: m.to,
                blockingShelterSquares: isBackRank ? backRankJail.blockingShelterSquares : [],
                sampleMateLineSans: [m.san]
            });
            continue;
        }
        const isCheckMove = m.san.includes('+');
        if (!m.captured && !isCheckMove) continue;

        // Detect 2-to-3-ply forced checkmate nets (e.g. Rxc1+ Bf1 Rxf1+ Kxf1 Qd1#) before classifying as mere capture!
        if (isCheckMove) {
            const net = detectForcedCheckMateNet(oppFen, m, 3);
            if (net) {
                const isBackRank = backRankJail.isBackRankTrapped
                    && Number(m.to[1]) === (me === 'w' ? 1 : 8)
                    && ['r', 'q'].includes(m.piece);
                threats.push({
                    kind: isBackRank ? 'BACK_RANK_MATE_NET' : 'FORCED_MATE_NET',
                    mateIn: net.mateIn,
                    priority: 99,
                    san: m.san,
                    from: m.from,
                    to: m.to,
                    attackerPiece: PIECE_NAMES[m.piece],
                    targetPiece: m.captured ? PIECE_NAMES[m.captured] : 'king',
                    targetSq: m.to,
                    blockingShelterSquares: isBackRank ? backRankJail.blockingShelterSquares : [],
                    sampleMateLineSans: net.sampleMateLineSans
                });
                continue;
            }
        }

        const see = safeSee(oppFen, m.from, m.to, oppBoard);
        if (m.captured && see >= 1) {
            threats.push({
                kind: 'WINNING_CAPTURE',
                priority: 70 + see * 5,
                san: m.san,
                from: m.from,
                to: m.to,
                attackerPiece: PIECE_NAMES[m.piece],
                targetPiece: PIECE_NAMES[m.captured],
                targetSq: m.to,
                seeGain: see
            });
            continue;
        }
        // Check if opponent move creates a check fork without hanging/trading itself immediately (a recapturable check like Qxd1+ Rxd1 cannot collect the second target!)
        if (isCheckMove && see >= 0) {
            const sim = safeChess(oppFen);
            sim.move(m);
            const myDefsOnChecker = safeRealDefenders(sim.fen(), m.to, me);
            const checkerCanBeCapturedByLegalEvasion = sim.moves({ verbose: true }).some(ev =>
                ev.to === m.to && (ev.piece === 'k' || (PIECE_VALUES[ev.piece] || 0) <= (PIECE_VALUES[m.piece] || 0))
            );
            const checkerCanBeCaptured = checkerCanBeCapturedByLegalEvasion
                || (myDefsOnChecker.length > 0 && myDefsOnChecker.some(dSq => (PIECE_VALUES[sim.get(dSq)?.type] || 0) <= (PIECE_VALUES[m.piece] || 0)));
            const forked = checkerCanBeCaptured ? [] : listPieces(sim)
                .filter(fp =>
                    fp.color === me && fp.type !== 'k' && (PIECE_VALUES[fp.type] || 0) >= 3
                    && geometricAttackers(sim, fp.sq, opp).some(a => a.sq === m.to)
                    && safeRealDefenders(sim.fen(), fp.sq, me).length === 0
                )
                .sort((a, b) => (PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0));
            if (forked.length > 0) {
                const isTrueRoyal = forked[0].type === 'q';
                threats.push({
                    kind: 'ROYAL_FORK_CHECK',
                    isTrueRoyal,
                    priority: isTrueRoyal ? 90 : 84,
                    san: m.san,
                    from: m.from,
                    to: m.to,
                    attackerPiece: PIECE_NAMES[m.piece],
                    targetPiece: forked[0].name,
                    targetSq: forked[0].sq
                });
            }
        }
    }

    threats.sort((a, b) => b.priority - a.priority || (a.mateIn || 9) - (b.mateIn || 9) || a.san.localeCompare(b.san));
    const deduped = [];
    const seenTargets = new Set();
    for (const t of threats) {
        const key = `${t.kind}:${t.targetSq || t.to}`;
        if (seenTargets.has(key)) continue;
        seenTargets.add(key);
        deduped.push(t);
    }

    const res = {
        ok: true,
        inCheckNow: false,
        backRankJail,
        threats: deduped.slice(0, 3)
    };
    if (_threatsCache.size > 128) _threatsCache.clear();
    _threatsCache.set(cacheKey, res);
    return res;
}

/**
 * Direct-Answer Solver Primitive: Classical Imbalance Summary (`Who is better?`).
 */
export function evaluatePositionImbalances(fen, playerColor = 'w') {
    const raw = safeChess(fen);
    if (!raw) return { ok: false, reasons: [] };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(raw);

    const mat = c => all.filter(p => p.color === c && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const myMat = mat(me), oppMat = mat(opp);
    const matDiff = myMat - oppMat;
    const myBishops = all.filter(p => p.color === me && p.type === 'b').length;
    const oppBishops = all.filter(p => p.color === opp && p.type === 'b').length;
    const myPassed = all.filter(p => p.color === me && p.type === 'p' && isPassedPawn(raw, p.sq)).map(p => p.sq);
    const oppPassed = all.filter(p => p.color === opp && p.type === 'p' && isPassedPawn(raw, p.sq)).map(p => p.sq);
    const ks = evaluateKingSafetyAudit(fen, me);

    const imbalances = [];
    if (matDiff !== 0) {
        imbalances.push({
            weight: Math.abs(matDiff) * 12,
            favors: matDiff > 0 ? me : opp,
            label: `${colorName(matDiff > 0 ? me : opp)} leads in material by ${Math.abs(matDiff)} ${Math.abs(matDiff) === 1 ? 'point' : 'points'}`
        });
    }
    if (myBishops >= 2 && oppBishops < 2) {
        imbalances.push({ weight: 9, favors: me, label: `${colorName(me)} holds the bishop pair` });
    } else if (oppBishops >= 2 && myBishops < 2) {
        imbalances.push({ weight: 9, favors: opp, label: `${colorName(opp)} holds the bishop pair` });
    }
    // Rank-weighted passed-pawn imbalance so a passer on the 6th/7th rank isn't hidden by a slow passer on rank 4!
    const advRank = (sq, side) => side === 'w' ? Number(sq[1]) : (9 - Number(sq[1]));
    const bestMyPasser = myPassed.slice().sort((a, b) => advRank(b, me) - advRank(a, me))[0] || null;
    const bestOppPasser = oppPassed.slice().sort((a, b) => advRank(b, opp) - advRank(a, opp))[0] || null;
    if (bestMyPasser && bestOppPasser) {
        const myA = advRank(bestMyPasser, me);
        const opA = advRank(bestOppPasser, opp);
        if (myA > opA) {
            imbalances.push({ weight: 12, favors: me, label: `${colorName(me)} has the faster passed pawn on ${bestMyPasser} (vs ${bestOppPasser})` });
        } else if (opA > myA) {
            imbalances.push({ weight: 12, favors: opp, label: `${colorName(opp)} has the faster passed pawn on ${bestOppPasser} (vs ${bestMyPasser})` });
        } else {
            imbalances.push({ weight: 10, favors: me, label: `Both sides have passed pawns (${bestMyPasser} vs ${bestOppPasser})` });
        }
    } else if (bestMyPasser) {
        imbalances.push({ weight: 11, favors: me, label: `${colorName(me)} has a passed pawn on ${bestMyPasser}` });
    } else if (bestOppPasser) {
        imbalances.push({ weight: 11, favors: opp, label: `${colorName(opp)} has a passed pawn on ${bestOppPasser}` });
    }
    const moveNumImb = Number(raw.fen().split(/\s+/)[5]) || 1;
    if (ks.ok && ks.myKing && ks.oppKing && Math.abs(ks.myKing.dangerScore - ks.oppKing.dangerScore) >= 26) {
        const safer = ks.myKing.dangerScore < ks.oppKing.dangerScore ? me : opp;
        const riskier = otherColor(safer);
        const rKing = safer === me ? ks.oppKing : ks.myKing;
        if (rKing.status !== 'SAFE' && (!rKing.stuckInCenter || moveNumImb >= 10 || rKing.zoneAttackers.length >= 2)) {
            imbalances.push({
                weight: 10,
                favors: safer,
                label: `${colorName(riskier)}'s king on ${rKing.kingSq} is more exposed`
            });
        }
    }

    const myBoardMob = boardForSide(fen, me);
    const oppBoardMob = boardForSide(fen, opp);
    const myMobility = myBoardMob ? myBoardMob.moves().length : 0;
    const oppMobility = oppBoardMob ? oppBoardMob.moves().length : 0;
    const centerSquares = ['d4', 'e4', 'd5', 'e5'];
    const myCenterControl = centerSquares.filter(sq => geometricAttackers(raw, sq, me).length > 0).length;
    const oppCenterControl = centerSquares.filter(sq => geometricAttackers(raw, sq, opp).length > 0).length;
    const mySpace = all.filter(p => p.color === me && p.type === 'p' && (me === 'w' ? Number(p.sq[1]) >= 4 : Number(p.sq[1]) <= 5)).length;
    const oppSpace = all.filter(p => p.color === opp && p.type === 'p' && (opp === 'w' ? Number(p.sq[1]) >= 4 : Number(p.sq[1]) <= 5)).length;
    const kingDangerDiff = (ks.ok && ks.myKing && ks.oppKing) ? (ks.oppKing.dangerScore - ks.myKing.dangerScore) : 0;

    if (imbalances.length === 0) {
        if (Math.abs(myMobility - oppMobility) >= 6) {
            const freer = myMobility > oppMobility ? me : opp;
            imbalances.push({
                weight: 6,
                favors: freer,
                label: `${colorName(freer)} has noticeably more piece mobility (${Math.max(myMobility, oppMobility)} vs ${Math.min(myMobility, oppMobility)} legal moves)`
            });
        }
        if (Math.abs(myCenterControl - oppCenterControl) >= 2) {
            const ctrl = myCenterControl > oppCenterControl ? me : opp;
            imbalances.push({
                weight: 5,
                favors: ctrl,
                label: `${colorName(ctrl)} controls more central squares (${Math.max(myCenterControl, oppCenterControl)} vs ${Math.min(myCenterControl, oppCenterControl)} of d4, e4, d5, e5)`
            });
        }
        if (Math.abs(mySpace - oppSpace) >= 2) {
            const sp = mySpace > oppSpace ? me : opp;
            imbalances.push({
                weight: 4,
                favors: sp,
                label: `${colorName(sp)} holds more advanced pawn space (${Math.max(mySpace, oppSpace)} vs ${Math.min(mySpace, oppSpace)} pawns past the 3rd rank)`
            });
        }
    }

    imbalances.sort((a, b) => b.weight - a.weight);
    return {
        ok: true,
        myMaterial: myMat,
        oppMaterial: oppMat,
        materialDiff: matDiff,
        myPassedPawns: myPassed,
        oppPassedPawns: oppPassed,
        myMobility,
        oppMobility,
        myCenterControl,
        oppCenterControl,
        mySpace,
        oppSpace,
        kingDangerDiff,
        hasAsymmetricStructure: myPassed.length > 0 || oppPassed.length > 0 || Math.abs(mySpace - oppSpace) >= 2,
        imbalances: imbalances.slice(0, 3)
    };
}

/**
 * Deterministic Geometry & Core Chess Mechanics Analyzer powering multi-level `Why?` Tiers 3, 5, and 6+.
 * Computes exact back-rank prison squares, pin rays, fork vectors, file pawn counts,
 * exchange point math (P=1, N=3, B=3, R=5, Q=9), piece mobility deltas, CCT move counts,
 * and matching interactive Concept Lesson IDs.
 */
export function analyzeBoardGeometryAndCoreMechanics(fen, {
    playerColor = 'w',
    focusMove = null,
    threatMove = null,
    candidateMove = null,
    worstPiece = null
} = {}) {
    const board = safeChess(fen);
    if (!board) return { ok: false };
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const all = listPieces(board);
    const myKing = all.find(p => p.color === me && p.type === 'k');
    const oppKing = all.find(p => p.color === opp && p.type === 'k');

    const myBackRankJail = inspectBackRankJail(board, myKing?.sq || '', me);
    const oppBackRankJail = inspectBackRankJail(board, oppKing?.sq || '', opp);

    // File pawn counts for the key file (focusMove / threatMove / worstPiece)
    const keySq = focusMove?.to || threatMove?.to || candidateMove?.to || worstPiece?.sq || '';
    const keyFile = keySq ? keySq[0] : '';
    let keyFileInfo = null;
    if (keyFile && FILES.includes(keyFile)) {
        const myFilePawns = all.filter(p => p.color === me && p.type === 'p' && p.sq[0] === keyFile).map(p => p.sq);
        const oppFilePawns = all.filter(p => p.color === opp && p.type === 'p' && p.sq[0] === keyFile).map(p => p.sq);
        const state = (myFilePawns.length === 0 && oppFilePawns.length === 0)
            ? 'open'
            : (myFilePawns.length === 0 ? 'half-open for you' : (oppFilePawns.length === 0 ? 'half-open for your opponent' : 'closed'));
        keyFileInfo = { file: keyFile, myFilePawns, oppFilePawns, state };
    }

    // Active pins on either side
    const myPins = cleanRelativePins(board.fen(), me);
    const oppPins = cleanRelativePins(board.fen(), opp);
    const activePin = focusMove?.createdPin
        || (oppPins[0] ? {
            pinnerSq: oppPins[0].pinner,
            pinnerPiece: PIECE_NAMES[oppPins[0].pinnerType] || 'piece',
            pinnedSq: oppPins[0].pinned,
            pinnedPiece: PIECE_NAMES[oppPins[0].pinnedType] || 'piece',
            behindSq: oppPins[0].behind,
            behindPiece: PIECE_NAMES[oppPins[0].behindType] || 'piece',
            againstOpponent: true
        } : null)
        || (myPins[0] ? {
            pinnerSq: myPins[0].pinner,
            pinnerPiece: PIECE_NAMES[myPins[0].pinnerType] || 'piece',
            pinnedSq: myPins[0].pinned,
            pinnedPiece: PIECE_NAMES[myPins[0].pinnedType] || 'piece',
            behindSq: myPins[0].behind,
            behindPiece: PIECE_NAMES[myPins[0].behindType] || 'piece',
            againstOpponent: false
        } : null);

    // Adjacent-file pawn check (proves whether keySq is a true outpost square!)
    let outpostGeometry = null;
    if (keySq && isValidSquare(keySq)) {
        const kf = FILES.indexOf(keySq[0]);
        const kr = Number(keySq[1]);
        const adjFiles = [FILES[kf - 1], FILES[kf + 1]].filter(Boolean);
        const enemyControlPawns = all.filter(p =>
            p.color === opp && p.type === 'p' && adjFiles.includes(p.sq[0])
            && (opp === 'b' ? Number(p.sq[1]) > kr : Number(p.sq[1]) < kr)
        ).map(p => p.sq);
        const friendlyGuards = all.filter(p =>
            p.color === me && p.type === 'p' && adjFiles.includes(p.sq[0])
            && (me === 'w' ? Number(p.sq[1]) === kr - 1 : Number(p.sq[1]) === kr + 1)
        ).map(p => p.sq);
        outpostGeometry = { sq: keySq, adjFiles, enemyControlPawns, friendlyGuards, isOutpostHole: enemyControlPawns.length === 0 };
    }

    // Exchange / material point audit on the key square (prioritize actual capture/threat square over quiet destination!)
    const exchangeTargetSq = (focusMove?.captured ? focusMove.to : '')
        || threatMove?.targetSq
        || threatMove?.to
        || (candidateMove?.captured ? candidateMove.to : '')
        || focusMove?.to
        || '';
    let exchangeMath = null;
    if (exchangeTargetSq && isValidSquare(exchangeTargetSq)) {
        const isAbsolutelyPinnedOffSquare = (b, pieceSq, color, targetSq) => {
            const kingObj = listPieces(b).find(p => p.color === color && p.type === 'k');
            if (!kingObj || pieceSq === kingObj.sq) return false;
            const testBoard = safeChess(b.fen());
            if (!testBoard) return false;
            testBoard.remove(pieceSq);
            const enemyColor = color === 'w' ? 'b' : 'w';
            const sliders = geometricAttackers(testBoard, kingObj.sq, enemyColor)
                .filter(a => a.type === 'b' || a.type === 'r' || a.type === 'q');
            for (const atk of sliders) {
                const ray = squaresStrictlyBetween(atk.sq, kingObj.sq);
                if (ray.includes(pieceSq) && targetSq !== atk.sq && !ray.includes(targetSq)) {
                    return true;
                }
            }
            return false;
        };
        const targetPiece = board.get(exchangeTargetSq);
        const myAttackers = geometricAttackers(board, exchangeTargetSq, me)
            .filter(a => !isAbsolutelyPinnedOffSquare(board, a.sq, me, exchangeTargetSq))
            .sort((a, b) => (PIECE_VALUES[a.type] || 0) - (PIECE_VALUES[b.type] || 0));
        const oppAttackers = geometricAttackers(board, exchangeTargetSq, opp)
            .filter(a => !isAbsolutelyPinnedOffSquare(board, a.sq, opp, exchangeTargetSq))
            .sort((a, b) => (PIECE_VALUES[a.type] || 0) - (PIECE_VALUES[b.type] || 0));
        if (targetPiece && (myAttackers.length || oppAttackers.length)) {
            exchangeMath = {
                sq: exchangeTargetSq,
                occupant: { color: targetPiece.color, type: targetPiece.type, name: PIECE_NAMES[targetPiece.type], value: targetPiece.type === 'k' ? null : (PIECE_VALUES[targetPiece.type] || 0) },
                myAttackers: myAttackers.map(a => ({ sq: a.sq, type: a.type, name: a.name, value: a.type === 'k' ? null : (PIECE_VALUES[a.type] || 0) })),
                oppAttackers: oppAttackers.map(a => ({ sq: a.sq, type: a.type, name: a.name, value: a.type === 'k' ? null : (PIECE_VALUES[a.type] || 0) })),
                seePawns: focusMove?.to === exchangeTargetSq ? focusMove.seePawns : null
            };
        }
    }

    // Adjacent square audit around the player's king (explains the 3 check escapes concretely!)
    const kingEscapeAudit = [];
    if (myKing) {
        const noKingBoard = safeChess(board.fen());
        if (noKingBoard) noKingBoard.remove(myKing.sq);
        const legalKingDests = board.turn() === me
            ? new Set(board.moves({ square: myKing.sq, verbose: true }).map(m => m.to))
            : null;
        const kf = FILES.indexOf(myKing.sq[0]);
        const kr = Number(myKing.sq[1]);
        for (let df = -1; df <= 1; df++) {
            for (let dr = -1; dr <= 1; dr++) {
                if (!df && !dr) continue;
                const nf = kf + df, nr = kr + dr;
                if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
                const sq = `${FILES[nf]}${nr}`;
                const occ = board.get(sq);
                const oppAtk = geometricAttackers(noKingBoard || board, sq, opp);
                kingEscapeAudit.push({
                    sq,
                    blockedByOwn: occ && occ.color === me ? PIECE_NAMES[occ.type] : null,
                    coveredByOpp: oppAtk.length > 0 ? `${oppAtk[0].name} on ${oppAtk[0].sq}` : null,
                    isOpen: legalKingDests ? legalKingDests.has(sq) : ((!occ || occ.color === opp) && oppAtk.length === 0)
                });
            }
        }
    }

    // Piece mobility comparison (before vs after focusMove)
    let mobilityDelta = null;
    if (focusMove?.ok && focusMove.piece !== 'p') {
        const mobBeforeBoard = !board.get(focusMove.from) && focusMove.fenBefore
            ? safeChess(focusMove.fenBefore)
            : (board.turn() === me ? board : safeChess(flipTurnFen(board.fen(), me) || ''));
        const beforeMoves = mobBeforeBoard
            ? (mobBeforeBoard.turn() === focusMove.moverColor
                ? mobBeforeBoard.moves({ square: focusMove.from, verbose: true }).length
                : (safeChess(flipTurnFen(mobBeforeBoard.fen(), focusMove.moverColor) || '')?.moves({ square: focusMove.from, verbose: true }).length || 0))
            : 0;
        const afterBoard = safeChess(focusMove.fenAfter);
        const afterTurn = afterBoard ? safeChess(flipTurnFen(afterBoard.fen(), focusMove.moverColor || me) || afterBoard.fen()) : null;
        const afterMoves = afterTurn ? afterTurn.moves({ square: focusMove.to, verbose: true }).length : 0;
        mobilityDelta = {
            pieceName: focusMove.pieceName,
            from: focusMove.from,
            to: focusMove.to,
            beforeSquares: beforeMoves,
            afterSquares: afterMoves,
            diff: afterMoves - beforeMoves
        };
    }

    // Checks, Captures, Threats (CCT) counts on current board for player's turn
    const turnBoard = board.turn() === me ? board : safeChess(flipTurnFen(board.fen(), me) || '');
    const legalNow = turnBoard ? turnBoard.moves({ verbose: true }) : [];
    const safeSampleChecks = turnBoard
        ? legalNow.filter(m => (m.san.includes('+') || m.san.includes('#')) && safeSee(turnBoard.fen(), m.from, m.to, turnBoard) >= 0)
        : [];
    const safeSampleCaptures = turnBoard
        ? legalNow.filter(m => Boolean(m.captured) && safeSee(turnBoard.fen(), m.from, m.to, turnBoard) >= 0)
        : [];
    const cctCounts = {
        totalLegal: legalNow.length,
        checks: legalNow.filter(m => m.san.includes('+') || m.san.includes('#')).length,
        captures: legalNow.filter(m => Boolean(m.captured)).length,
        sampleChecks: safeSampleChecks.slice(0, 2).map(m => m.san),
        sampleCaptures: safeSampleCaptures.slice(0, 3).map(m => m.san)
    };

    // Match the single most relevant interactive Concept Lesson ID from `concept-demos.js` (null when none truly fits!)
    const inCheckNow = board.turn() === me && board.in_check();
    const isBackRankSituation = Boolean(
        threatMove?.kind === 'BACK_RANK_MATE_NET'
        || focusMove?.parriedThreat?.kind === 'BACK_RANK_MATE_NET'
        || (myBackRankJail.isBackRankTrapped && (threatMove?.san?.includes('+') || focusMove?.parriesMate))
    );
    const hasPassedPawn = all.some(p => p.color === me && p.type === 'p' && isPassedPawn(board, p.sq));
    const hasIsolatedQueenPawn = all.some(p => p.type === 'p' && p.sq[0] === 'd' && isIsolatedPawn(board, p.sq));
    const nonPawnMat = all.filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
    const moveNumGeom = Number(board.fen().split(/\s+/)[5]) || 1;
    const totalRooks = all.filter(p => p.type === 'r').length;
    const totalQueens = all.filter(p => p.type === 'q').length;

    // Rook connectivity on home rank (or shared rank)
    const homeRankGeom = me === 'w' ? 1 : 8;
    const myRooks = all.filter(p => p.color === me && p.type === 'r').sort((a, b) => a.sq.localeCompare(b.sq));
    let rookConnectivity = { totalMyRooks: myRooks.length, connected: false, rookSquares: myRooks.map(r => r.sq), blockersBetween: [] };
    if (myRooks.length >= 2) {
        const rA = myRooks[0];
        const rB = myRooks[1];
        if (rA.sq[1] === rB.sq[1] || rA.sq[0] === rB.sq[0]) {
            const between = squaresStrictlyBetween(rA.sq, rB.sq);
            const blockersBetween = between
                .map(sq => ({ sq, piece: board.get(sq) }))
                .filter(item => Boolean(item.piece))
                .map(item => ({ sq: item.sq, color: item.piece.color, pieceName: PIECE_NAMES[item.piece.type] || 'piece' }));
            rookConnectivity = {
                totalMyRooks: myRooks.length,
                connected: blockersBetween.length === 0,
                rookSquares: [rA.sq, rB.sq],
                rank: rA.sq[1] === rB.sq[1] ? Number(rA.sq[1]) : null,
                blockersBetween
            };
        }
    }

    // Pawn structure: locked central pairs + queenside/kingside counts
    const myPawnsList = all.filter(p => p.color === me && p.type === 'p');
    const oppPawnsList = all.filter(p => p.color === opp && p.type === 'p');
    const lockedCenterPairs = [];
    for (const f of ['c', 'd', 'e', 'f']) {
        const myOnFile = myPawnsList.filter(p => p.sq[0] === f);
        const oppOnFile = oppPawnsList.filter(p => p.sq[0] === f);
        for (const mp of myOnFile) {
            const mr = Number(mp.sq[1]);
            const blockerRank = me === 'w' ? mr + 1 : mr - 1;
            const op = oppOnFile.find(p => Number(p.sq[1]) === blockerRank);
            if (op) lockedCenterPairs.push({ mySq: mp.sq, oppSq: op.sq });
        }
    }
    const myQueensidePawns = myPawnsList.filter(p => 'abc'.includes(p.sq[0])).map(p => p.sq);
    const oppQueensidePawns = oppPawnsList.filter(p => 'abc'.includes(p.sq[0])).map(p => p.sq);
    const myKingsidePawns = myPawnsList.filter(p => 'fgh'.includes(p.sq[0])).map(p => p.sq);
    const oppKingsidePawns = oppPawnsList.filter(p => 'fgh'.includes(p.sq[0])).map(p => p.sq);
    const pawnStructure = {
        lockedCenterPairs,
        myQueensidePawns,
        oppQueensidePawns,
        myKingsidePawns,
        oppKingsidePawns,
        queensideCount: { my: myQueensidePawns.length, opp: oppQueensidePawns.length },
        kingsideCount: { my: myKingsidePawns.length, opp: oppKingsidePawns.length }
    };

    // Bishop square-color harmony vs own pawns
    const sqColorName = sq => ((FILES.indexOf(sq[0]) + Number(sq[1])) % 2 === 0 ? 'light' : 'dark');
    const bishopColorHarmony = all
        .filter(p => p.color === me && p.type === 'b')
        .map(bPiece => {
            const col = sqColorName(bPiece.sq);
            const sameColorPawns = myPawnsList.filter(p => sqColorName(p.sq) === col).length;
            const diffColorPawns = myPawnsList.length - sameColorPawns;
            return {
                sq: bPiece.sq,
                colorName: col,
                sameColorPawns,
                diffColorPawns,
                isBlockedByOwnPawns: myPawnsList.length >= 4 && sameColorPawns >= diffColorPawns + 2
            };
        });

    // Control of the 4 central squares (d4, e4, d5, e5)
    const centerBoxes = ['d4', 'e4', 'd5', 'e5'];
    const myCenterSquares = centerBoxes.filter(sq => geometricAttackers(board, sq, me).length > 0);
    const oppCenterSquares = centerBoxes.filter(sq => geometricAttackers(board, sq, opp).length > 0);
    const centerControl = {
        myCount: myCenterSquares.length,
        oppCount: oppCenterSquares.length,
        mySquares: myCenterSquares,
        oppSquares: oppCenterSquares
    };

    // Material tally (P=1, N=3, B=3, R=5, Q=9)
    const myMatTotal = all.filter(p => p.color === me && p.type !== 'k').reduce((sum, p) => sum + (PIECE_VALUES[p.type] || 0), 0);
    const oppMatTotal = all.filter(p => p.color === opp && p.type !== 'k').reduce((sum, p) => sum + (PIECE_VALUES[p.type] || 0), 0);
    const materialTally = { myMat: myMatTotal, oppMat: oppMatTotal, diff: myMatTotal - oppMatTotal };

    // Candidate move mobility delta (for WHAT_IF_MOVE explanations, including drops!)
    let candMobilityDelta = null;
    if (candidateMove?.ok && candidateMove.piece !== 'p') {
        const beforeMovesC = board.turn() === me
            ? board.moves({ square: candidateMove.from, verbose: true }).length
            : (safeChess(flipTurnFen(board.fen(), me) || '')?.moves({ square: candidateMove.from, verbose: true }).length || 0);
        const afterBoardC = safeChess(candidateMove.fenAfter);
        const afterTurnC = afterBoardC ? safeChess(flipTurnFen(afterBoardC.fen(), me) || afterBoardC.fen()) : null;
        const afterMovesC = afterTurnC ? afterTurnC.moves({ square: candidateMove.to, verbose: true }).length : 0;
        candMobilityDelta = {
            pieceName: candidateMove.pieceName,
            from: candidateMove.from,
            to: candidateMove.to,
            beforeSquares: beforeMovesC,
            afterSquares: afterMovesC,
            diff: afterMovesC - beforeMovesC
        };
    }

    let matchingConceptDemoId = null;
    let matchingConceptDemoTitle = '';
    const pickDemo = (id, title) => { matchingConceptDemoId = id; matchingConceptDemoTitle = title; };
    if (isBackRankSituation) pickDemo('back_rank_mate', 'Back-Rank Mate');
    else if (inCheckNow || focusMove?.isCheckEvasion) {
        // Leave null rather than recommending an unrelated lesson while actively escaping check.
    } else if (focusMove?.directFork || threatMove?.kind === 'ROYAL_FORK_CHECK') pickDemo('fork', 'Knight Royal Fork');
    else if (focusMove?.isDiscoveredCheck) pickDemo('discovered_check', 'Discovered Check');
    else if (activePin && activePin.behindPiece === 'king') pickDemo('pin', 'Absolute Pin');
    else if (nonPawnMat === 0 && hasPassedPawn) pickDemo('rule_of_the_square', 'Rule of the Square');
    else if (nonPawnMat === 0) pickDemo('opposition', 'Direct Opposition');
    else if (nonPawnMat <= 16 && all.some(p => p.type === 'r') && hasPassedPawn) pickDemo('rook_behind_passed_pawn', 'Rook Behind the Passed Pawn (Tarrasch)');
    else if (worstPiece?.diagnosisKind === 'bad_bishop') pickDemo('bad_bishop', 'Bad Bishop vs Good Knight');
    else if (outpostGeometry?.isOutpostHole && outpostGeometry.friendlyGuards.length > 0 && all.some(p => p.color === me && p.type === 'n')) pickDemo('knight_outpost', 'Knight Outpost');
    else if (hasPassedPawn) pickDemo('passed_pawn', 'Passed Pawn');
    else if (hasIsolatedQueenPawn && nonPawnMat >= 12) pickDemo('isolated_queen_pawn', 'Isolated Queen Pawn (IQP)');
    else if (focusMove?.piece === 'p' && 'abc'.includes(focusMove.to[0]) && moveNumGeom >= 12 && nonPawnMat >= 16) pickDemo('minority_attack', 'Minority Attack');
    else if (focusMove?.parriesMate) pickDemo('prophylaxis', 'Prophylaxis');

    return {
        ok: true,
        inCheckNow,
        totalRooks,
        totalQueens,
        myKingSq: myKing?.sq || '',
        oppKingSq: oppKing?.sq || '',
        myBackRankJail,
        oppBackRankJail,
        keyFileInfo,
        activePin,
        outpostGeometry,
        exchangeMath,
        kingEscapeAudit,
        mobilityDelta,
        candMobilityDelta,
        rookConnectivity,
        pawnStructure,
        bishopColorHarmony,
        centerControl,
        materialTally,
        homeRank: homeRankGeom,
        cctCounts,
        matchingConceptDemoId,
        matchingConceptDemoTitle
    };
}

/**
 * Computes concrete, board-verified positional and tactical flaws for a candidate move
 * (retreating to the back rank, shrinking piece mobility, blocking own sliders,
 * knight to the rim, weakening castled king shelter, ignoring threats, or handing a
 * free wing-pawn tempo toward the king).
 */
export function diagnoseCandidateMove(fen, candCausal, refutCausal = null, {
    playerColor = 'w',
    beforeThreats = [],
    afterThreats = []
} = {}) {
    const empty = {
        ok: false,
        flawSentence: '',
        predicates: [],
        retreatsToBackRank: false,
        mobilityBefore: 0,
        mobilityAfter: 0,
        mobilityDrop: 0,
        blockedOwnPieces: [],
        knightToRim: false,
        weakensKingShelter: false,
        ignoresThreat: null,
        abandonedDefense: null,
        oppAttacksKingWing: false
    };
    if (!candCausal?.ok) return empty;
    const beforeBoard = safeChess(fen);
    const afterBoard = safeChess(candCausal.fenAfter);
    if (!beforeBoard || !afterBoard) return empty;

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    const homeRank = me === 'w' ? 1 : 8;
    const shelterRank = me === 'w' ? 2 : 7;
    const rankLabel = me === 'w' ? '1st rank' : '8th rank';
    const fromRank = Number(candCausal.from[1]);
    const toRank = Number(candCausal.to[1]);
    const predicates = [];

    // 1. Existing threat ignored
    let ignoresThreat = null;
    if (Array.isArray(beforeThreats) && beforeThreats.length && Array.isArray(afterThreats) && afterThreats.length) {
        const b0 = beforeThreats[0];
        const stillLive = afterThreats.find(t => t.kind === b0.kind && t.san === b0.san)
            || afterThreats.find(t => t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET');
        if (stillLive && !candCausal.parriesMate && !candCausal.isCheckEvasion) {
            ignoresThreat = stillLive;
            predicates.push(`Leaves threat ${stillLive.san} unaddressed`);
        }
    }

    // 2. Abandoned defense of an attacked piece/pawn
    const abandonedDefense = candCausal.abandonedDefenses?.[0] || null;
    if (abandonedDefense) {
        predicates.push(`Stops defending ${abandonedDefense.pieceName}@${abandonedDefense.sq}`);
    }

    // 3. Unprovoked retreat back to home rank (n, b, q)
    const retreatsToBackRank = Boolean(
        ['n', 'b', 'q'].includes(candCausal.piece)
        && fromRank !== homeRank
        && toRank === homeRank
        && !candCausal.captured
        && !candCausal.evadesCapture
        && !candCausal.addsDefender
        && !candCausal.isCheckEvasion
    );
    if (retreatsToBackRank) {
        predicates.push(`${candCausal.pieceName} retreats from ${candCausal.from} back to ${rankLabel} (${candCausal.to})`);
    }

    // 4. Mobility drop for non-pawn pieces (before vs after with turn flipped to mover).
    // Castling intentionally tucks the king away into safety, never treat that as a mobility loss.
    let mobilityBefore = 0;
    let mobilityAfter = 0;
    let mobilityDrop = 0;
    if (candCausal.piece !== 'p' && !candCausal.castlesKing) {
        const beforeTurn = beforeBoard.turn() === me ? beforeBoard : safeChess(flipTurnFen(beforeBoard.fen(), me) || '');
        const afterTurn = afterBoard.turn() === me ? afterBoard : safeChess(flipTurnFen(afterBoard.fen(), me) || '');
        mobilityBefore = beforeTurn ? beforeTurn.moves({ square: candCausal.from, verbose: true }).length : 0;
        mobilityAfter = afterTurn ? afterTurn.moves({ square: candCausal.to, verbose: true }).length : 0;
        mobilityDrop = Math.max(0, mobilityBefore - mobilityAfter);
        if (mobilityDrop >= 2) {
            predicates.push(`Piece reach drops from ${mobilityBefore} to ${mobilityAfter} squares`);
        }
    }

    // 5. Blocks own sliding piece (rook, bishop, queen) whose ray crosses `candCausal.to`
    const blockedOwnPieces = [];
    const beforeTurnOwn = beforeBoard.turn() === me ? beforeBoard : safeChess(flipTurnFen(beforeBoard.fen(), me) || '');
    const afterTurnOwn = afterBoard.turn() === me ? afterBoard : safeChess(flipTurnFen(afterBoard.fen(), me) || '');
    const castlingRookHomeSq = candCausal.castlesKing
        ? (candCausal.castlesKing === 'kingside' ? `h${homeRank}` : `a${homeRank}`)
        : '';
    if (beforeTurnOwn && afterTurnOwn) {
        for (const p of listPieces(beforeBoard)) {
            if (p.color !== me || p.sq === candCausal.from || !['r', 'b', 'q'].includes(p.type)) continue;
            if (castlingRookHomeSq && p.sq === castlingRookHomeSq) continue;
            const prevMoves = beforeTurnOwn.moves({ square: p.sq, verbose: true }).length;
            const nextMoves = afterTurnOwn.moves({ square: p.sq, verbose: true }).length;
            if (nextMoves >= prevMoves) continue;
            const sameFile = p.sq[0] === candCausal.to[0];
            const sameRank = p.sq[1] === candCausal.to[1];
            const sameDiag = Math.abs(p.sq.charCodeAt(0) - candCausal.to.charCodeAt(0)) === Math.abs(Number(p.sq[1]) - Number(candCausal.to[1]));
            const onRay = (p.type === 'r' && (sameFile || sameRank))
                || (p.type === 'b' && sameDiag)
                || (p.type === 'q' && (sameFile || sameRank || sameDiag));
            if (onRay && squaresStrictlyBetween(p.sq, candCausal.to).every(sq => !afterBoard.get(sq))) {
                blockedOwnPieces.push({ sq: p.sq, type: p.type, pieceName: PIECE_NAMES[p.type], prevMoves, nextMoves });
                predicates.push(`Blocks friendly ${PIECE_NAMES[p.type]} on ${p.sq}`);
            }
        }
    }

    // 6. Knight moved to the rim
    const knightToRim = Boolean(
        candCausal.piece === 'n'
        && 'bcdefg'.includes(candCausal.from[0])
        && 'ah'.includes(candCausal.to[0])
        && !candCausal.captured
        && !candCausal.directFork
        && !candCausal.evadesCapture
    );
    if (knightToRim) {
        predicates.push(`Moves knight to the edge square ${candCausal.to}`);
    }

    // 7. Weakens castled king shelter
    const myKing = listPieces(beforeBoard).find(p => p.color === me && p.type === 'k');
    let weakensKingShelter = false;
    if (myKing && Number(myKing.sq[1]) === homeRank && ('fgh'.includes(myKing.sq[0]) || 'abc'.includes(myKing.sq[0]))) {
        const kf = FILES.indexOf(myKing.sq[0]);
        const pf = FILES.indexOf(candCausal.from[0]);
        if (candCausal.piece === 'p' && fromRank === shelterRank && Math.abs(pf - kf) <= 1 && !candCausal.captured && !candCausal.parriesMate) {
            weakensKingShelter = true;
            predicates.push(`Pushes shelter pawn ${candCausal.from} away from king on ${myKing.sq}`);
        }
    }

    // 8. Opponent reply pushes toward player's castled king wing
    let oppAttacksKingWing = false;
    if (refutCausal?.ok && myKing && Number(myKing.sq[1]) === homeRank) {
        const onKingside = 'fgh'.includes(myKing.sq[0]);
        const onQueenside = 'abc'.includes(myKing.sq[0]);
        const refFile = refutCausal.to[0];
        if ((onKingside && 'fgh'.includes(refFile)) || (onQueenside && 'abc'.includes(refFile))) {
            oppAttacksKingWing = true;
        }
    }

    // Assemble 1-2 crisp, concrete causal sentences (zero raw stats, zero em dashes)
    let flawSentence = '';
    const clauses = [];
    if (ignoresThreat) {
        const threatDesc = (ignoresThreat.kind === 'MATE_IN_ONE' || ignoresThreat.kind === 'BACK_RANK_MATE_NET' || ignoresThreat.kind === 'FORCED_MATE_NET')
            ? `${ignoresThreat.san} checkmate threat`
            : `${ignoresThreat.san} threat`;
        clauses.push(`it leaves ${oppSide}'s ${threatDesc} on the board`);
    } else if (abandonedDefense) {
        clauses.push(`it leaves your ${abandonedDefense.pieceName} on ${abandonedDefense.sq} undefended`);
    } else if (retreatsToBackRank) {
        const parts = [`it pulls your ${candCausal.pieceName} back to the ${rankLabel} without being attacked`];
        const tails = [];
        if (mobilityDrop >= 2) tails.push(`cutting its reach from ${mobilityBefore} squares down to ${mobilityAfter}`);
        if (blockedOwnPieces.length) {
            const b0 = blockedOwnPieces[0];
            tails.push(`blocking your ${b0.pieceName} on ${b0.sq}`);
        }
        flawSentence = tails.length ? `${parts[0][0].toUpperCase()}${parts[0].slice(1)}, ${tails.join(' and ')}.` : `${parts[0][0].toUpperCase()}${parts[0].slice(1)}.`;
    } else if (knightToRim) {
        clauses.push(`it sends your knight to the rim on ${candCausal.to}, where it controls fewer squares`);
        if (blockedOwnPieces.length) clauses.push(`blocks your ${blockedOwnPieces[0].pieceName} on ${blockedOwnPieces[0].sq}`);
    } else if (blockedOwnPieces.length) {
        const b0 = blockedOwnPieces[0];
        clauses.push(`it gets in the way of your ${b0.pieceName} on ${b0.sq}`);
        if (mobilityDrop >= 2) clauses.push(`cuts your ${candCausal.pieceName}'s reach from ${mobilityBefore} squares down to ${mobilityAfter}`);
    } else if (mobilityDrop >= 2) {
        clauses.push(`it shrinks your ${candCausal.pieceName}'s reach from ${mobilityBefore} squares down to ${mobilityAfter}`);
    } else if (weakensKingShelter && myKing) {
        clauses.push(`it loosens the pawn shelter in front of your king on ${myKing.sq}`);
    }

    if (!flawSentence && clauses.length) {
        const joined = clauses.slice(0, 2).join(' and ');
        flawSentence = `${joined[0].toUpperCase()}${joined.slice(1)}.`;
    }

    return {
        ok: true,
        flawSentence,
        predicates,
        retreatsToBackRank,
        mobilityBefore,
        mobilityAfter,
        mobilityDrop,
        blockedOwnPieces,
        knightToRim,
        weakensKingShelter,
        ignoresThreat,
        abandonedDefense,
        oppAttacksKingWing
    };
}

/**
 * Deterministic positional trade-consequence analyzer.
 * Explains WHY an opponent's recapture (e.g. Nxg6 hxg6, Bxf6 Qxf6, Bxc6 bxc6)
 * helps the opponent positionally: opens a file for an enemy rook/queen, improves
 * pawn structure (undoubles, fixes isolated, creates passer, captures toward center),
 * develops/activates an enemy piece with tempo, opens an enemy slider line, gives up
 * the bishop pair, or simplifies while trailing in material.
 */
export function analyzeTradeConsequences(fenBefore, candCausal, replyCausal, playerColor = 'w') {
    const reasons = [];
    const predicates = [];
    if (!fenBefore || !candCausal?.ok || !replyCausal?.ok || !replyCausal.fenAfter) {
        return { reasons, predicates, primaryPhrase: '', summarySentence: '' };
    }
    const before = safeChess(fenBefore);
    const after = safeChess(replyCausal.fenAfter);
    if (!before || !after) return { reasons, predicates, primaryPhrase: '', summarySentence: '' };

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = opp === 'w' ? 'White' : 'Black';
    const oppPoss = `${oppSide}'s`;
    const oppHomeRank = opp === 'w' ? 1 : 8;
    const beforePieces = listPieces(before);
    const afterPieces = listPieces(after);

    // 1. Pawn recapture opening a file for an enemy rook/queen (e.g. Nxg6 hxg6 opening the h-file for Rh8)
    if (replyCausal.piece === 'p' && replyCausal.from[0] !== replyCausal.to[0]) {
        const vacFile = replyCausal.from[0];
        const oppPawnsBefore = beforePieces.filter(p => p.color === opp && p.type === 'p' && p.sq[0] === vacFile).length;
        const oppPawnsAfter = afterPieces.filter(p => p.color === opp && p.type === 'p' && p.sq[0] === vacFile).length;
        const myPawnsAfter = afterPieces.filter(p => p.color === me && p.type === 'p' && p.sq[0] === vacFile).length;
        if (oppPawnsBefore >= 1 && oppPawnsAfter === 0) {
            const heavyOnFile = afterPieces.find(p => p.color === opp && (p.type === 'r' || p.type === 'q') && p.sq[0] === vacFile);
            const hasOppRook = afterPieces.some(p => p.color === opp && p.type === 'r');
            const fileKind = myPawnsAfter === 0 ? 'open' : 'half-open';
            if (heavyOnFile) {
                reasons.push(`opens the ${fileKind} ${vacFile}-file directly for their ${heavyOnFile.name} on ${heavyOnFile.sq}`);
                predicates.push(`Recapture ${replyCausal.san} opens ${fileKind} ${vacFile}-file for ${oppSide} ${heavyOnFile.name}@${heavyOnFile.sq}`);
            } else if (hasOppRook) {
                reasons.push(`opens the ${fileKind} ${vacFile}-file for their rooks`);
                predicates.push(`Recapture ${replyCausal.san} opens ${fileKind} ${vacFile}-file for ${oppSide}`);
            }
        }
    }

    // 2. Enemy piece recapture developing or activating with tempo (e.g. Bxf6 Qxf6, Nxc6 Bxc6, Rxd8+ Kxd8)
    if (replyCausal.piece !== 'p') {
        const fromRank = Number(replyCausal.from[1]);
        const toFile = replyCausal.to[0];
        const toRank = Number(replyCausal.to[1]);
        const isCentralDest = 'cdef'.includes(toFile) && toRank >= 3 && toRank <= 6;
        if (['n', 'b', 'q'].includes(replyCausal.piece) && fromRank === oppHomeRank) {
            reasons.push(`develops their ${replyCausal.pieceName} onto ${replyCausal.to} with a free tempo`);
            predicates.push(`Recapture ${replyCausal.san} develops ${oppSide} ${replyCausal.pieceName} off back rank`);
        } else if (replyCausal.piece === 'k') {
            const nonPawnMat = afterPieces.filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            if (nonPawnMat <= 16) {
                reasons.push(`activates their king toward the center on ${replyCausal.to}`);
                predicates.push(`Recapture ${replyCausal.san} activates ${oppSide} king in endgame`);
            }
        } else if (isCentralDest && ['n', 'b', 'r', 'q'].includes(replyCausal.piece)) {
            reasons.push(`centralizes their ${replyCausal.pieceName} on ${replyCausal.to} with tempo`);
            predicates.push(`Recapture ${replyCausal.san} centralizes ${oppSide} ${replyCausal.pieceName}@${replyCausal.to}`);
        }
    }

    // 3. Gives up your bishop pair for a knight
    if (candCausal.piece === 'b' && candCausal.captured === 'n') {
        const myBishopsBefore = beforePieces.filter(p => p.color === me && p.type === 'b').length;
        const oppBishopsBefore = beforePieces.filter(p => p.color === opp && p.type === 'b').length;
        if (myBishopsBefore >= 2 && oppBishopsBefore < 2) {
            reasons.push(`gives up your bishop pair for a knight`);
            predicates.push(`Trade ${candCausal.san} concedes bishop pair`);
        }
    }

    // 4. Pawn recapture structural improvements (undoubles, fixes isolated, creates passer, captures toward center)
    if (replyCausal.piece === 'p') {
        const countDoubled = (pcs) => {
            const byFile = {};
            for (const p of pcs) if (p.color === opp && p.type === 'p') byFile[p.sq[0]] = (byFile[p.sq[0]] || 0) + 1;
            return Object.values(byFile).reduce((s, n) => s + Math.max(0, n - 1), 0);
        };
        const countIso = (bObj, pcs) => pcs.filter(p => p.color === opp && p.type === 'p' && isIsolatedPawn(bObj, p.sq)).length;
        if (countDoubled(afterPieces) < countDoubled(beforePieces)) {
            reasons.push(`undoubles ${oppPoss} pawns and cleans up their structure`);
            predicates.push(`Recapture ${replyCausal.san} undoubles ${oppSide} pawns`);
        } else if (countIso(after, afterPieces) < countIso(before, beforePieces)) {
            reasons.push(`connects ${oppPoss} pawns and repairs an isolated weakness`);
            predicates.push(`Recapture ${replyCausal.san} repairs ${oppSide} isolated pawn`);
        } else if (isPassedPawn(after, replyCausal.to) && !isPassedPawn(before, replyCausal.from)) {
            reasons.push(`creates a passed pawn on ${replyCausal.to}`);
            predicates.push(`Recapture ${replyCausal.san} creates passed pawn@${replyCausal.to}`);
        } else {
            const distFromCenter = (f) => Math.min(Math.abs(FILES.indexOf(f) - 3), Math.abs(FILES.indexOf(f) - 4));
            if (distFromCenter(replyCausal.to[0]) < distFromCenter(replyCausal.from[0]) && 'abgh'.includes(replyCausal.from[0])) {
                reasons.push(`pulls ${oppPoss} edge pawn toward the center`);
                predicates.push(`Recapture ${replyCausal.san} captures toward center`);
            }
        }
    }

    // 5. Recapture unblocks an enemy slider line
    if (reasons.length < 2 && replyCausal.unblockedSliders?.length) {
        const u = replyCausal.unblockedSliders[0];
        reasons.push(`clears the ${u.line} for ${oppPoss} ${u.sliderPiece} on ${u.sliderSq}`);
        predicates.push(`Recapture ${replyCausal.san} opens ${u.line} for ${oppSide} ${u.sliderPiece}@${u.sliderSq}`);
    }

    // 6. Trading pieces while down material helps the leader simplify
    if (reasons.length === 0 && candCausal.piece !== 'p') {
        const myMatBefore = beforePieces.filter(p => p.color === me && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
        const oppMatBefore = beforePieces.filter(p => p.color === opp && p.type !== 'k').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
        if (oppMatBefore - myMatBefore >= 2) {
            reasons.push(`trades off pieces while you trail in material, making their conversion easier`);
            predicates.push(`Trade ${candCausal.san} simplifies while trailing (${myMatBefore} vs ${oppMatBefore})`);
        }
    }

    const top = reasons.slice(0, 2);
    const primaryPhrase = top[0] || '';
    const summarySentence = top.length === 2
        ? `${replyCausal.san} ${top[0]} and ${top[1]}.`
        : (top.length === 1 ? `${replyCausal.san} ${top[0]}.` : '');
    return { reasons: top, predicates, primaryPhrase, summarySentence };
}

/**
 * Deterministic explanation of why a named reply works (overloaded/pinned defender,
 * poisoned recapture into mate/tactic, attacker pileup, undefended capture, fork,
 * check, or quiet threat) and what happens next if you play on.
 */
export function analyzeReplyFollowup(fenBeforeReply, replyCausal, {
    playerColor = 'w',
    candCausal = null,
    refutPvUci = []
} = {}) {
    if (!replyCausal?.ok || !fenBeforeReply) return { ok: false };
    const before = safeChess(fenBeforeReply);
    const after = safeChess(replyCausal.fenAfter);
    if (!before || !after) return { ok: false };

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = otherColor(me);
    const oppSide = colorName(opp);
    const oppPoss = `${oppSide}'s`;
    const rSan = replyCausal.san;
    const targetSq = replyCausal.to;

    const pvArr = Array.isArray(refutPvUci) ? refutPvUci.filter(Boolean) : [];
    const playerNextStep = (pvArr.length >= 2)
        ? analyzeMoveCausality(replyCausal.fenAfter, pvArr[1], { playerColor: me })
        : null;
    const oppStepAfterThat = (playerNextStep?.ok && pvArr.length >= 3)
        ? analyzeMoveCausality(playerNextStep.fenAfter, pvArr[2], { playerColor: me })
        : null;

    const threatsAfterReply = (!after.in_check() && !after.in_checkmate() && !after.in_stalemate())
        ? evaluateImmediateThreats(replyCausal.fenAfter, me)
        : { threats: [] };
    const topNextThreat = threatsAfterReply.threats?.[0] || null;

    const isSafeNonRecap = mv => {
        if (!mv || mv.to === targetSq) return false;
        const sc = analyzeMoveCausality(replyCausal.fenAfter, mv.san, { playerColor: me });
        if (!sc?.ok || sc.hangsMovedPiece) return false;
        const st = evaluateImmediateThreats(sc.fenAfter, me);
        const hasMate = (st.threats || []).some(t =>
            t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET'
        );
        return !hasMate;
    };

    let declineStep = null;
    if (playerNextStep?.ok && playerNextStep.to !== targetSq) {
        declineStep = playerNextStep;
    } else if (!after.in_checkmate() && !after.in_stalemate()) {
        const safeMove = after.moves({ verbose: true })
            .slice(0, 32)
            .find(isSafeNonRecap);
        if (safeMove) {
            const sc = analyzeMoveCausality(replyCausal.fenAfter, safeMove.san, { playerColor: me });
            if (sc?.ok) declineStep = sc;
        }
    }

    const fmtSqList = arr => {
        const u = [...new Set(arr.filter(Boolean))];
        if (u.length <= 1) return u[0] || '';
        if (u.length === 2) return `${u[0]} and ${u[1]}`;
        return `${u.slice(0, -1).join(', ')}, and ${u.at(-1)}`;
    };

    const clearsCastlingCorridor = (step) => {
        if (!step?.fenBefore || !step?.fenAfter || !step?.from) return false;
        const rights = step.fenBefore.split(' ')[2] || '';
        const bBefore = safeChess(step.fenBefore);
        const bAfter = safeChess(step.fenAfter);
        if (!bBefore || !bAfter) return false;
        const isW = step.moverColor === 'w';
        const kingSq = isW ? 'e1' : 'e8';
        if (bBefore.get(kingSq)?.type !== 'k' || bBefore.get(kingSq)?.color !== step.moverColor) return false;
        const ksSquares = isW ? ['f1', 'g1'] : ['f8', 'g8'];
        const qsSquares = isW ? ['b1', 'c1', 'd1'] : ['b8', 'c8', 'd8'];
        if (rights.includes(isW ? 'K' : 'k') && ksSquares.includes(step.from) && ksSquares.every(s => !bAfter.get(s))) {
            return true;
        }
        if (rights.includes(isW ? 'Q' : 'q') && qsSquares.includes(step.from) && qsSquares.every(s => !bAfter.get(s))) {
            return true;
        }
        return false;
    };

    const briefMoveJob = (step) => {
        if (!step?.ok) return '';
        const stepOppPoss = step.moverColor === me ? oppPoss : 'your';
        const stepMoverPoss = step.moverColor === me ? 'your' : oppPoss;
        if (step.givesMate) return `delivering checkmate`;
        if (step.isCheckEvasion) return `getting ${stepMoverPoss} king out of check`;
        if (step.capturedName) {
            if (step.seePawns > 0) return `winning ${stepOppPoss} ${step.capturedName} on ${step.to}`;
            return `trading off ${stepOppPoss} ${step.capturedName} on ${step.to}`;
        }
        if (step.directFork?.targets?.length >= 2) {
            return `forking ${stepOppPoss} ${step.directFork.targets[0].pieceName} on ${step.directFork.targets[0].sq} and ${step.directFork.targets[1].pieceName} on ${step.directFork.targets[1].sq}`;
        }
        if (step.givesCheck) return `checking ${stepOppPoss} king`;
        if (step.createdPin) return `pinning ${stepOppPoss} ${step.createdPin.pinnedPiece} on ${step.createdPin.pinnedSq}`;
        if (step.directWinningTargets?.length) {
            const t = step.directWinningTargets[0];
            return `attacking ${stepOppPoss} ${t.undefended ? 'undefended ' : ''}${t.pieceName} on ${t.sq}`;
        }
        if (step.evadesCapture) return `pulling ${stepMoverPoss} ${step.pieceName} out of danger from ${step.from}`;
        if (step.addsDefender) return `defending ${stepMoverPoss} ${step.addsDefender.defendedPiece} on ${step.addsDefender.defendedSq}`;
        if (step.castlesKing) return `tucking ${stepMoverPoss} king safely and activating the rook`;
        if (step.rookFileAction?.kind === 'open_file') return `claiming the open ${step.rookFileAction.file}-file`;
        if (step.rookFileAction?.kind === 'half_open_file') return `pressuring the half-open ${step.rookFileAction.file}-file`;
        if (step.rookFileAction?.kind === 'seventh_rank') return `invading the ${step.rookFileAction.rank === 7 ? '7th' : '2nd'} rank`;
        if (step.unblockedSliders?.length) return `clearing the ${step.unblockedSliders[0].line} for ${stepMoverPoss} ${step.unblockedSliders[0].sliderPiece} on ${step.unblockedSliders[0].sliderSq}`;
        if (clearsCastlingCorridor(step)) return `clearing the back rank to castle`;
        if (step.challengedTargets?.length) return `pressuring ${stepOppPoss} ${step.challengedTargets[0].pieceName} on ${step.challengedTargets[0].sq}`;
        if (step.quietMotif?.kind === 'KING_LUFT') return `making an escape square for the king on ${step.quietMotif.targetSq}`;
        if (step.quietMotif?.kind === 'OUTPOST_ANCHOR') return `anchoring on the ${step.quietMotif.targetSq} outpost`;
        if (step.quietMotif?.kind === 'MOBILITY_UPGRADE') {
            if (step.newlyControlledEmptySquares?.length) return `controlling ${fmtSqList(step.newlyControlledEmptySquares.slice(0, 2))}`;
            return `lifting ${stepMoverPoss} ${step.pieceName}'s reach to ${step.quietMotif.afterReach} squares`;
        }
        if (step.bolstersFriendlyPawns?.length) return `reinforcing ${stepMoverPoss} pawn on ${step.bolstersFriendlyPawns[0]}`;
        if (step.piece === 'k') {
            const kFile = step.to[0];
            const kRank = Number(step.to[1]);
            const nonPawnMat = listPieces(after).filter(p => p.type !== 'k' && p.type !== 'p').reduce((s, p) => s + (PIECE_VALUES[p.type] || 0), 0);
            if (nonPawnMat <= 24 && 'cdef'.includes(kFile) && kRank >= 2 && kRank <= 7) {
                return `stepping ${stepMoverPoss} king toward the center`;
            }
            return `shifting ${stepMoverPoss} king aside`;
        }
        if (step.piece === 'p') {
            const pWing = 'abc'.includes(step.to[0]) ? 'queenside' : ('fgh'.includes(step.to[0]) ? 'kingside' : 'central');
            if (pWing === 'central') return `staking central space`;
            return `claiming ${pWing} space`;
        }
        if (step.newlyControlledEmptySquares?.length) return `controlling ${fmtSqList(step.newlyControlledEmptySquares.slice(0, 2))}`;
        if (step.reinforcedKeySquares?.length) return `reinforcing ${fmtSqList(step.reinforcedKeySquares.slice(0, 2))}`;
        return `repositioning ${stepMoverPoss} ${step.pieceName} off ${step.from}`;
    };

    const packStep = (step, includeEvasion = true) => step?.ok ? {
        ok: true,
        piece: step.piece,
        san: step.san,
        from: step.from,
        to: step.to,
        uci: step.uci,
        job: briefMoveJob(step),
        givesCheck: Boolean(step.givesCheck),
        captured: Boolean(step.captured),
        ...(includeEvasion ? { isCheckEvasion: Boolean(step.isCheckEvasion) } : {})
    } : null;

    const withNextSteps = (obj) => ({
        ...obj,
        playerNextStep: packStep(playerNextStep, true),
        oppStepAfterThat: packStep(oppStepAfterThat, false),
        declineStepInfo: packStep(declineStep, true)
    });

    const nextAfterSuffix = ({ skipThreatRepeat = false, skipCheckLead = false } = {}) => {
        if (after.in_check()) {
            const evasions = after.moves({ verbose: true });
            const escape = (playerNextStep?.ok && playerNextStep) || (evasions[0] ? analyzeMoveCausality(replyCausal.fenAfter, evasions[0].san, { playerColor: me }) : null);
            if (skipCheckLead) {
                return escape?.ok
                    ? `You must answer immediately (for example with ${escape.san} to get your king out of check).`
                    : `You must get your king out of check before doing anything else.`;
            }
            return escape?.ok
                ? `Because it gives check, you must answer immediately (for example with ${escape.san} to get your king out of check).`
                : `Because it gives check, you must get your king out of check before doing anything else.`;
        }
        if (topNextThreat) {
            if (skipThreatRepeat) {
                if (declineStep?.ok) {
                    return `To meet that threat, you have to answer with something like ${declineStep.san} (${briefMoveJob(declineStep)}).`;
                }
                if (playerNextStep?.ok) {
                    return `From there, ${playerNextStep.san} responds by ${briefMoveJob(playerNextStep)}${oppStepAfterThat?.ok ? `, while ${oppSide} can continue with ${oppStepAfterThat.san} (${briefMoveJob(oppStepAfterThat)})` : ''}.`;
                }
                return `That forces you onto the defensive on the next turn.`;
            }
            const tLabel = (topNextThreat.kind === 'MATE_IN_ONE' || topNextThreat.kind === 'BACK_RANK_MATE_NET' || topNextThreat.kind === 'FORCED_MATE_NET')
                ? `${topNextThreat.san} for checkmate`
                : `${topNextThreat.san}${topNextThreat.targetPiece ? ` against your ${topNextThreat.targetPiece} on ${topNextThreat.targetSq || topNextThreat.to}` : ''}`;
            return `Next, ${oppSide} also threatens ${tLabel}${declineStep?.ok ? `, so you need a defensive move like ${declineStep.san} (${briefMoveJob(declineStep)})` : ''}.`;
        }
        if (playerNextStep?.ok) {
            const pJob = briefMoveJob(playerNextStep);
            return `From there, ${playerNextStep.san} follows up by ${pJob}${oppStepAfterThat?.ok ? `, while ${oppSide} can answer with ${oppStepAfterThat.san}` : ''}.`;
        }
        const afterStateClause = (replyCausal.captured === 'q' && replyCausal.seePawns >= 5)
            ? `${oppSide} stands completely winning up a queen`
            : ((replyCausal.captured === 'r' && replyCausal.seePawns >= 3)
                ? `${oppSide} stays decisively ahead up a rook`
                : ((replyCausal.captured && replyCausal.seePawns >= 2)
                    ? `${oppSide} stays clearly up material`
                    : `${oppSide} keeps the initiative`));
        return declineStep?.ok
            ? `After that, you have to regroup with a move like ${declineStep.san} (${briefMoveJob(declineStep)}) while ${afterStateClause}.`
            : `After that, ${afterStateClause} on the resulting board.`;
    };

    // 1. Immediate mate
    if (replyCausal.givesMate) {
        return withNextSteps({
            ok: true,
            kind: 'IMMEDIATE_MATE',
            replySan: rSan,
            whyReplyWorks: `${rSan} delivers checkmate immediately because your king has zero legal escapes and no piece can capture or block.`,
            whatHappensNext: 'The game ends on the spot, so avoiding the line entirely is the only option.',
            punishArrow: [replyCausal.from, replyCausal.to],
            recapSan: '',
            declineSan: ''
        });
    }

    // 2. Capture reply
    if (replyCausal.captured) {
        const victimName = replyCausal.capturedName || PIECE_NAMES[replyCausal.captured] || 'piece';
        const oppAtks = geometricAttackers(before, targetSq, opp);
        const myGeomDefs = geometricAttackers(before, targetSq, me);
        const legalRecaps = after.moves({ verbose: true })
            .filter(m => m.to === targetSq)
            .sort((a, b) => (PIECE_VALUES[a.piece] || 0) - (PIECE_VALUES[b.piece] || 0));

        const movedHere = Boolean(candCausal && candCausal.to === targetSq);
        const candCapturedVal = candCausal?.captured ? (PIECE_VALUES[candCausal.captured] || 0) : 0;
        const replyCapturedVal = replyCausal?.captured ? (PIECE_VALUES[replyCausal.captured] || 0) : 0;
        const isEvenRecaptureOfCand = Boolean(
            movedHere
            && candCapturedVal > 0
            && candCapturedVal >= replyCapturedVal
            && (candCausal.seePawns ?? 0) >= 0
        );

        // Even recapture of candidate's capture (e.g. Bxg6 Nxg6 even with Qc2 pointing at g6)
        if (isEvenRecaptureOfCand) {
            const tradeConseq = analyzeTradeConsequences(candCausal.fenBefore || '', candCausal, replyCausal, me);
            const whyText = tradeConseq.summarySentence
                ? `${tradeConseq.summarySentence}`
                : `${rSan} recaptures on ${targetSq} to complete the trade after ${candCausal.san}.`;
            return withNextSteps({
                ok: true,
                kind: 'EVEN_RECAPTURE',
                replySan: rSan,
                tradeConsequences: tradeConseq,
                whyReplyWorks: whyText,
                whatHappensNext: nextAfterSuffix(),
                punishArrow: [replyCausal.from, replyCausal.to],
                recapSan: '',
                declineSan: declineStep?.san || ''
            });
        }

        // 2a. Undefended capture
        if (myGeomDefs.length === 0) {
            const abandoned = Boolean(candCausal?.abandonedDefenses?.some(d => d.sq === targetSq));
            const reasonTail = abandoned
                ? `because ${candCausal.san} pulled the last defender off ${targetSq}`
                : (movedHere
                    ? `because ${candCausal.san} placed your ${victimName} on ${targetSq} without any defender`
                    : `because zero pieces from your side protect ${targetSq}`);
            return withNextSteps({
                ok: true,
                kind: 'UNDEFENDED_CAPTURE',
                replySan: rSan,
                whyReplyWorks: `${rSan} simply takes your ${victimName} on ${targetSq} for free ${reasonTail}.`,
                whatHappensNext: nextAfterSuffix(),
                punishArrow: [replyCausal.from, replyCausal.to],
                recapSan: '',
                declineSan: declineStep?.san || ''
            });
        }

        // 2b. Pinned geometric defender
        if (myGeomDefs.length > 0 && legalRecaps.length === 0) {
            const pd = myGeomDefs[0];
            const myKing = listPieces(after).find(p => p.color === me && p.type === 'k');
            return withNextSteps({
                ok: true,
                kind: 'PINNED_DEFENDER',
                replySan: rSan,
                whyReplyWorks: `${rSan} captures your ${victimName} on ${targetSq} even though your ${pd.name} on ${pd.sq} points at ${targetSq}, because your ${pd.name} on ${pd.sq} is pinned${myKing ? ` to your king on ${myKing.sq}` : ''} and cannot legally recapture.`,
                whatHappensNext: nextAfterSuffix(),
                punishArrow: [replyCausal.from, replyCausal.to],
                recapSan: '',
                declineSan: declineStep?.san || ''
            });
        }

        // 2c. Evaluate ALL legal recaptures on targetSq so a single overloaded defender
        // (e.g. Bxe5 allowing Bxg4) does not mask a safe alternative recapture (e.g. Nxe5).
        const recapAudits = legalRecaps.map(rc => {
            const simRc = safeChess(replyCausal.fenAfter);
            simRc.move(rc);
            const thRc = (!simRc.in_check() && !simRc.in_checkmate() && !simRc.in_stalemate())
                ? evaluateImmediateThreats(simRc.fen(), me)
                : { threats: [] };
            const mateP = (thRc.threats || []).find(t =>
                t.kind === 'MATE_IN_ONE' || t.kind === 'BACK_RANK_MATE_NET' || t.kind === 'FORCED_MATE_NET'
            ) || null;
            const tactP = (thRc.threats || []).find(t =>
                t.kind === 'ROYAL_FORK_CHECK'
                || (t.kind === 'WINNING_CAPTURE' && t.seeGain >= 3 && t.to !== targetSq)
            ) || null;
            const rcSee = safeSee(replyCausal.fenAfter, rc.from, targetSq, after);
            return { rc, simRc, mateP, tactP, rcSee };
        });
        const safeRecapAudit = recapAudits.find(a => !a.mateP && !a.tactP && a.rcSee >= 0)
            || recapAudits.find(a => !a.mateP && !a.tactP)
            || null;
        const chosenAudit = safeRecapAudit || recapAudits[0];
        const recapMv = chosenAudit.rc;
        const recapPieceName = PIECE_NAMES[recapMv.piece] || 'piece';
        const simRecap = chosenAudit.simRc;
        const matePunish = safeRecapAudit ? null : chosenAudit.mateP;
        if (matePunish) {
            const mateLine = matePunish.sampleMateLineSans?.length >= 2
                ? ` (${matePunish.sampleMateLineSans.join(' ')})`
                : '';
            const roleLabel = matePunish.kind === 'BACK_RANK_MATE_NET' ? 'defending your back rank and king' : 'shielding your king';
            return withNextSteps({
                ok: true,
                kind: 'OVERLOADED_MATE',
                replySan: rSan,
                recapSan: recapMv.san,
                declineSan: declineStep?.san || '',
                punishArrow: [matePunish.from, matePunish.to],
                whyReplyWorks: `${rSan} works even though your ${recapPieceName} on ${recapMv.from} guards ${targetSq}, because ${recapMv.from} is overloaded ${roleLabel}: if you recapture with ${recapMv.san}, ${oppSide} plays ${matePunish.san}${mateLine} for checkmate.`,
                whatHappensNext: `Because ${recapMv.san} loses to forced mate, you have to decline the recapture${declineStep?.ok ? ` (for example with ${declineStep.san})` : ''}, leaving ${oppSide} cleanly ahead by your ${victimName}.`
            });
        }

        const tactPunish = safeRecapAudit ? null : chosenAudit.tactP;
        if (tactPunish) {
            const tactDesc = tactPunish.kind === 'ROYAL_FORK_CHECK'
                ? `${tactPunish.san}, forking your king and another piece`
                : `${tactPunish.san}, winning your ${tactPunish.targetPiece} on ${tactPunish.targetSq || tactPunish.to}`;
            return withNextSteps({
                ok: true,
                kind: 'OVERLOADED_TACTIC',
                replySan: rSan,
                recapSan: recapMv.san,
                declineSan: declineStep?.san || '',
                punishArrow: [tactPunish.from, tactPunish.to],
                whyReplyWorks: `${rSan} works even though your ${recapPieceName} on ${recapMv.from} covers ${targetSq}, because ${recapMv.from} is overloaded: recapturing with ${recapMv.san} allows ${oppSide}'s ${tactDesc}.`,
                whatHappensNext: `To avoid that follow-up tactic, you would have to skip ${recapMv.san}${declineStep?.ok ? ` (say with ${declineStep.san})` : ''}, letting ${oppSide} keep the ${victimName} captured on ${targetSq}.`
            });
        }

        // Attacker-count pileup (e.g. Black captures with 2 attackers vs 1 defender, winning material net)
        const seeOnReply = safeSee(fenBeforeReply, replyCausal.from, targetSq, before);
        const oppRecaps2 = simRecap.moves({ verbose: true })
            .filter(m => m.to === targetSq)
            .sort((a, b) => (PIECE_VALUES[a.piece] || 0) - (PIECE_VALUES[b.piece] || 0));
        if (oppRecaps2.length > 0 && seeOnReply > 0) {
            const r2 = oppRecaps2[0];
            const atkNames = oppAtks.slice(0, 3).map(a => `${a.name} on ${a.sq}`);
            const defNames = myGeomDefs.slice(0, 3).map(d => `${d.name} on ${d.sq}`);
            return withNextSteps({
                ok: true,
                kind: 'PILEUP_WIN',
                replySan: rSan,
                recapSan: recapMv.san,
                declineSan: declineStep?.san || '',
                punishArrow: [r2.from, r2.to],
                whyReplyWorks: `${rSan} wins the attacker count on ${targetSq} (${oppAtks.length} attackers: ${fmtSqList(atkNames)} vs ${myGeomDefs.length} ${myGeomDefs.length === 1 ? 'defender' : 'defenders'}: ${fmtSqList(defNames)}): if you recapture with ${recapMv.san}, ${oppSide} recaptures again with ${r2.san}.`,
                whatHappensNext: `Trading down on ${targetSq} leaves ${oppSide} ahead by roughly ${seeOnReply} ${seeOnReply === 1 ? 'pawn' : 'pawns'} of material${declineStep?.ok ? `, unless you step away with something like ${declineStep.san}` : ''}.`
            });
        }

        // Lower-value capture winning material (either on candCausal.to or on another square!)
        if (seeOnReply > 0) {
            const isSameDest = Boolean(candCausal && candCausal.to === targetSq);
            return withNextSteps({
                ok: true,
                kind: isSameDest ? 'HANG_COLLECTION' : 'MATERIAL_WIN_CAPTURE',
                replySan: rSan,
                recapSan: recapMv.san,
                declineSan: declineStep?.san || '',
                punishArrow: [replyCausal.from, replyCausal.to],
                whyReplyWorks: isSameDest
                    ? `${rSan} cashes in on ${targetSq} because ${oppPoss} ${replyCausal.pieceName} is worth less than your ${victimName}: even after you recapture with ${recapMv.san}, ${oppSide} comes out ahead by about ${seeOnReply} ${seeOnReply === 1 ? 'pawn' : 'pawns'}.`
                    : `${rSan} wins material on ${targetSq} because ${oppPoss} ${replyCausal.pieceName} is worth less than your ${victimName}: even if you recapture with ${recapMv.san}, ${oppSide} comes out ahead by about ${seeOnReply} ${seeOnReply === 1 ? 'pawn' : 'pawns'}.`,
                whatHappensNext: nextAfterSuffix()
            });
        }

        // Equal or playable exchange
        const afterRecapNote = oppStepAfterThat?.ok
            ? `, after which ${oppSide} can continue with ${oppStepAfterThat.san} (${briefMoveJob(oppStepAfterThat)})`
            : ' to keep material balanced';
        const eqNext = topNextThreat
            ? `Watch out afterward for ${oppPoss} ${topNextThreat.san} threat${topNextThreat.targetPiece ? ` against your ${topNextThreat.targetPiece} on ${topNextThreat.targetSq || topNextThreat.to}` : ''}.`
            : (playerNextStep?.ok
                ? `From there, ${playerNextStep.san} follows up by ${briefMoveJob(playerNextStep)}${oppStepAfterThat?.ok ? `, while ${oppSide} can answer with ${oppStepAfterThat.san} (${briefMoveJob(oppStepAfterThat)})` : ''}.`
                : `After the swap, piece activity and pawn structure decide who presses next.`);
        return withNextSteps({
            ok: true,
            kind: 'EQUAL_EXCHANGE',
            replySan: rSan,
            recapSan: recapMv.san,
            declineSan: declineStep?.san || '',
            punishArrow: null,
            whyReplyWorks: `${rSan} trades cleanly on ${targetSq}: you can recapture with ${recapMv.san}${afterRecapNote}.`,
            whatHappensNext: eqNext
        });
    }

    // 3. Non-capture replies
    if (replyCausal.givesCheck) {
        const checkedKingSq = listPieces(after).find(p => p.color === me && p.type === 'k')?.sq || '';
        const forkTail = replyCausal.directFork
            ? ` It also forks ${fmtSqList(replyCausal.directFork.targets.filter(t => t.type !== 'k').map(t => `your ${t.pieceName} on ${t.sq}`))}.`
            : '';
        return withNextSteps({
            ok: true,
            kind: 'FORCING_CHECK',
            replySan: rSan,
            recapSan: '',
            declineSan: declineStep?.san || '',
            punishArrow: [replyCausal.from, replyCausal.to],
            whyReplyWorks: `${rSan} forces your hand because it checks your king${checkedKingSq ? ` on ${checkedKingSq}` : ''}.${forkTail}`,
            whatHappensNext: nextAfterSuffix({ skipCheckLead: true })
        });
    }

    if (replyCausal.directFork) {
        const tList = replyCausal.directFork.targets.slice(0, 2).map(t => `your ${t.pieceName} on ${t.sq}`);
        return withNextSteps({
            ok: true,
            kind: 'DOUBLE_ATTACK',
            replySan: rSan,
            recapSan: '',
            declineSan: declineStep?.san || '',
            punishArrow: [replyCausal.from, replyCausal.to],
            whyReplyWorks: `${rSan} lands a double attack hitting ${fmtSqList(tList)} at the same time.`,
            whatHappensNext: `Because saving one target leaves the other exposed, you lose material on the next turn${playerNextStep?.ok ? ` even after ${playerNextStep.san}` : ''}.`
        });
    }

    const proact = replyCausal.proactiveNextThreats?.[0] || null;
    if (topNextThreat || proact) {
        const thSan = topNextThreat?.san || proact?.threatSan || '';
        const thKind = topNextThreat?.kind || proact?.kind || '';
        const thTarget = topNextThreat?.targetPiece
            ? ` against your ${topNextThreat.targetPiece} on ${topNextThreat.targetSq || topNextThreat.to}`
            : (proact?.capturedPiece ? ` winning your ${proact.capturedPiece} on ${proact.targetSq || proact.to}` : '');
        const desc = (thKind === 'MATE_IN_ONE' || thKind === 'BACK_RANK_MATE_NET' || thKind === 'FORCED_MATE_NET' || thKind === 'THREATENS_MATE')
            ? `${thSan} checkmate`
            : `${thSan}${thTarget}`;
        return withNextSteps({
            ok: true,
            kind: 'CREATES_THREAT',
            replySan: rSan,
            recapSan: '',
            declineSan: declineStep?.san || '',
            punishArrow: topNextThreat ? [topNextThreat.from, topNextThreat.to] : (proact ? [proact.from, proact.to] : null),
            whyReplyWorks: `${rSan} is a strong reply because it sets up ${oppPoss} ${desc} on the very next turn.`,
            whatHappensNext: nextAfterSuffix({ skipThreatRepeat: true })
        });
    }

    // Positional / quiet reply
    const posNotes = [];
    const qm = replyCausal.quietMotif || null;
    if (qm) {
        if (qm.kind === 'KING_LUFT') posNotes.push(`gives ${oppPoss} castled king an escape square on ${qm.targetSq} against back-rank checks`);
        else if (qm.kind === 'OUTPOST_ANCHOR') posNotes.push(`plants ${oppPoss} ${replyCausal.pieceName} on the permanent ${qm.targetSq} outpost`);
        else if (qm.kind === 'CENTRAL_PERCH') posNotes.push(`anchors ${oppPoss} ${replyCausal.pieceName} on the central ${qm.targetSq} square`);
        else if (qm.kind === 'BLOCKADE_PAWN') posNotes.push(`blockades your pawn on ${qm.targetSq}`);
        else if (qm.kind === 'FIANCHETTO_BISHOP') posNotes.push(`fianchettoes ${oppPoss} bishop onto the long diagonal`);
        else if (qm.kind === 'CONNECTS_ROOKS') posNotes.push(`clears the back rank to connect ${oppPoss} rooks`);
        else if (qm.kind === 'CONTESTS_OPEN_FILE') posNotes.push(`challenges your rook for the open ${qm.targetSq}-file`);
        else if (qm.kind === 'ROOK_BATTERY') posNotes.push(`doubles heavy pieces along the ${qm.targetSq}-file`);
        else if (qm.kind === 'ROOK_LIFT') posNotes.push(`lifts ${oppPoss} rook up the board to swing across`);
        else if (qm.kind === 'CHALLENGES_ACTIVE_MINOR') posNotes.push(`challenges your active ${qm.detailPiece} on ${qm.targetSq}`);
        else if (qm.kind === 'PROPHYLAXIS_OVERPROTECT') posNotes.push(`overprotects ${oppPoss} ${qm.detailPiece} on ${qm.targetSq}`);
        else if (qm.kind === 'ENDGAME_KING_MARCH') posNotes.push(`activates ${oppPoss} king toward the center`);
        else if (qm.kind === 'MOBILITY_UPGRADE') posNotes.push(`lifts ${oppPoss} ${replyCausal.pieceName}'s reach from ${qm.beforeReach} to ${qm.afterReach} squares`);
    }
    if (!posNotes.length) {
        if (replyCausal.rookFileAction?.kind === 'open_file') posNotes.push(`claims the open ${replyCausal.rookFileAction.file}-file`);
        else if (replyCausal.rookFileAction?.kind === 'half_open_file') posNotes.push(`pressures along the half-open ${replyCausal.rookFileAction.file}-file`);
        else if (replyCausal.rookFileAction?.kind === 'seventh_rank') posNotes.push(`invades the ${replyCausal.rookFileAction.rank === 7 ? '7th' : '2nd'} rank`);
        else if (replyCausal.unblockedSliders?.length) posNotes.push(`clears the ${replyCausal.unblockedSliders[0].line} for ${oppPoss} ${replyCausal.unblockedSliders[0].sliderPiece} on ${replyCausal.unblockedSliders[0].sliderSq}`);
        else if (replyCausal.castlesKing) posNotes.push(`secures ${oppPoss} king and connects the rooks`);
        else if (replyCausal.newlyControlledEmptySquares?.length) posNotes.push(`takes control of ${fmtSqList(replyCausal.newlyControlledEmptySquares.slice(0, 2))}`);
    }
    if (replyCausal.isCheckEvasion) {
        const chkBefore = replyCausal.checkingPiecesBefore?.[0];
        const chkText = chkBefore ? ` from your ${chkBefore.name} on ${chkBefore.sq}` : '';
        return withNextSteps({
            ok: true,
            kind: 'CHECK_EVASION_REPLY',
            quietMotifKind: null,
            replySan: rSan,
            recapSan: '',
            declineSan: declineStep?.san || '',
            punishArrow: null,
            whyReplyWorks: `${rSan} was a forced defensive reply to get ${oppPoss} king out of check${chkText}.`,
            whatHappensNext: playerNextStep?.ok
                ? `With the check answered, you can continue with ${playerNextStep.san} (${briefMoveJob(playerNextStep)})${oppStepAfterThat?.ok ? ` against ${oppStepAfterThat.san} (${briefMoveJob(oppStepAfterThat)})` : ''}.`
                : `With the check answered, it is your turn to keep pressing.`
        });
    }
    const toGerund = (vp) => {
        if (!vp) return '';
        const m = vp.match(/^([a-z]+)(\s|$)/);
        if (!m) return vp;
        const w = m[1];
        const rest = vp.slice(w.length);
        const map = {
            gives: 'giving', plants: 'planting', anchors: 'anchoring', blockades: 'blockading',
            fianchettoes: 'fianchettoing', clears: 'clearing', challenges: 'challenging',
            doubles: 'doubling', lifts: 'lifting', overprotects: 'overprotecting',
            activates: 'activating', claims: 'claiming', pressures: 'pressuring',
            invades: 'invading', secures: 'securing', takes: 'taking',
            steps: 'stepping', moves: 'moving', develops: 'developing', reinforces: 'reinforcing'
        };
        if (map[w]) return `${map[w]}${rest}`;
        if (w.endsWith('es') && !w.endsWith('ies')) return `${w.slice(0, -1)}ing${rest}`;
        if (w.endsWith('s')) return `${w.slice(0, -1)}ing${rest}`;
        return vp;
    };
    const buildFinitePosIntent = () => {
        if (posNotes.length) return posNotes[0].replace(new RegExp(`\\b${oppSide}'s\\b`, 'g'), 'their');
        if (replyCausal.piece === 'k') {
            const fromF = FILES.indexOf(replyCausal.from[0]);
            const toF = FILES.indexOf(replyCausal.to[0]);
            const movedTowardCenter = Math.abs(toF - 3.5) < Math.abs(fromF - 3.5);
            return movedTowardCenter
                ? 'steps their king toward the center'
                : `shifts their king off ${replyCausal.from}`;
        }
        if (replyCausal.piece === 'p') {
            const pWing = 'abc'.includes(replyCausal.to[0]) ? 'queenside' : ('fgh'.includes(replyCausal.to[0]) ? 'kingside' : 'central');
            return pWing === 'central'
                ? 'claims central space'
                : `claims ${pWing} space`;
        }
        return `improves their ${replyCausal.pieceName} from ${replyCausal.from}`;
    };
    const posIntentClause = buildFinitePosIntent();
    const posWhy = `${rSan} ${posIntentClause}.`;
    const posNext = playerNextStep?.ok
        ? `From there, you can continue with ${playerNextStep.san}, ${briefMoveJob(playerNextStep)}${oppStepAfterThat?.ok ? `, while ${oppSide} responds with ${oppStepAfterThat.san}` : ''}.`
        : `No immediate forcing threat follows ${rSan}, so both sides keep maneuvering for active squares.`;
    return withNextSteps({
        ok: true,
        kind: 'POSITIONAL_REPLY',
        quietMotifKind: qm?.kind || null,
        posIntent: posIntentClause,
        posIntentClause,
        replySan: rSan,
        recapSan: '',
        declineSan: declineStep?.san || '',
        punishArrow: null,
        whyReplyWorks: posWhy,
        whatHappensNext: posNext
    });
}

/**
 * Deterministic 14-motif classifier for quiet non-capturing, non-checking moves.
 * Returns `{ kind, targetSq, detailPiece, beforeReach, afterReach }` or `null`.
 */
function classifyQuietPositionalMotif({
    before,
    after,
    mv,
    mover,
    opp,
    seePawns = 0,
    rookFileAction = null,
    challengedTargets = [],
    bolstersFriendlyPawns = []
}) {
    const piecesAfter = listPieces(after);
    const piecesBefore = listPieces(before);
    const homeRank = mover === 'w' ? 1 : 8;
    const toFileIdx = FILES.indexOf(mv.to[0]);
    const fromFileIdx = FILES.indexOf(mv.from[0]);
    const toRank = Number(mv.to[1]);
    const fromRank = Number(mv.from[1]);
    const myKing = piecesAfter.find(p => p.color === mover && p.type === 'k');

    const safeReachForPiece = (board, sq, color, oppColor) => {
        const p = board.get(sq);
        if (!p || p.color !== color) return 0;
        const turnFen = board.fen().replace(/ [wb] /, ` ${color} `);
        const probe = safeChess(turnFen);
        if (!probe) return 0;
        const legal = probe.moves({ square: sq, verbose: true });
        let safe = 0;
        for (const lm of legal) {
            const oppAtks = geometricAttackers(board, lm.to, oppColor);
            if (!oppAtks.length) {
                safe++;
                continue;
            }
            const cheapestOpp = Math.min(...oppAtks.map(a => PIECE_VALUES[a.type] || 1));
            if (cheapestOpp >= (PIECE_VALUES[p.type] || 1)) safe++;
        }
        return safe;
    };

    // 1. KING_LUFT: 1-square pawn push directly in front of castled king that creates a safe off-back-rank escape square.
    if (mv.piece === 'p' && myKing && Number(myKing.sq[1]) === homeRank && Math.abs(toRank - fromRank) === 1 && fromRank === (mover === 'w' ? 2 : 7)) {
        const kf = myKing.sq[0];
        const pf = mv.from[0];
        const isKingside = (kf === 'g' || kf === 'h') && (pf === 'f' || pf === 'g' || pf === 'h');
        const isQueenside = (kf === 'a' || kf === 'b' || kf === 'c') && (pf === 'a' || pf === 'b' || pf === 'c');
        if (isKingside || isQueenside) {
            const escapeRank = mover === 'w' ? 2 : 7;
            const kFileIdx = FILES.indexOf(kf);
            const adjEscapeSqs = [];
            for (const df of [-1, 0, 1]) {
                const f = kFileIdx + df;
                if (f >= 0 && f <= 7) adjEscapeSqs.push(`${FILES[f]}${escapeRank}`);
            }
            const safeBefore = adjEscapeSqs.filter(sq => !before.get(sq) && geometricAttackers(before, sq, opp).length === 0).length;
            const safeAfter = adjEscapeSqs.filter(sq => !after.get(sq) && geometricAttackers(after, sq, opp).length === 0);
            if (safeBefore === 0 && safeAfter.length > 0) {
                return { kind: 'KING_LUFT', targetSq: safeAfter.includes(mv.from) ? mv.from : safeAfter[0], detailPiece: 'king', beforeReach: 0, afterReach: safeAfter.length };
            }
        }
    }

    // 2. OUTPOST_ANCHOR / 3. CENTRAL_PERCH: minor piece landing on pawn-backed central square.
    if ((mv.piece === 'n' || mv.piece === 'b') && toFileIdx >= 2 && toFileIdx <= 5) {
        const inOutpostBand = mover === 'w' ? (toRank >= 4 && toRank <= 6) : (toRank >= 3 && toRank <= 5);
        const pawnDefenders = geometricAttackers(after, mv.to, mover).filter(a => a.type === 'p');
        if (inOutpostBand && pawnDefenders.length > 0) {
            const oppKickingPawns = piecesAfter.filter(p => {
                if (p.color !== opp || p.type !== 'p') return false;
                const pf = FILES.indexOf(p.sq[0]);
                const pr = Number(p.sq[1]);
                if (Math.abs(pf - toFileIdx) !== 1) return false;
                return mover === 'w' ? pr > toRank : pr < toRank;
            });
            if (oppKickingPawns.length === 0) {
                return { kind: 'OUTPOST_ANCHOR', targetSq: mv.to, detailPiece: PIECE_NAMES[mv.piece], beforeReach: 0, afterReach: 0 };
            }
            const inCenterBand = mover === 'w' ? (toRank === 4 || toRank === 5) : (toRank === 5 || toRank === 4);
            if (inCenterBand) {
                return { kind: 'CENTRAL_PERCH', targetSq: mv.to, detailPiece: PIECE_NAMES[mv.piece], beforeReach: 0, afterReach: 0 };
            }
        }
    }

    // 4. BLOCKADE_PAWN: non-pawn piece stepping directly in front of enemy passed or isolated pawn.
    if (mv.piece !== 'p' && mv.piece !== 'k') {
        const enemyPawnRank = mover === 'w' ? toRank + 1 : toRank - 1;
        if (enemyPawnRank >= 2 && enemyPawnRank <= 7) {
            const enemyPawnSq = `${mv.to[0]}${enemyPawnRank}`;
            const ep = after.get(enemyPawnSq);
            if (ep && ep.color === opp && ep.type === 'p' && (isPassedPawn(after, enemyPawnSq) || isIsolatedPawn(after, enemyPawnSq))) {
                return {
                    kind: 'BLOCKADE_PAWN',
                    targetSq: enemyPawnSq,
                    detailPiece: isPassedPawn(after, enemyPawnSq) ? 'passed pawn' : 'isolated pawn',
                    beforeReach: 0,
                    afterReach: 0
                };
            }
        }
    }

    // 5. FIANCHETTO_BISHOP: bishop moving from home rank onto b2/g2 (White) or b7/g7 (Black).
    if (mv.piece === 'b' && fromRank === homeRank && (mv.to === (mover === 'w' ? 'g2' : 'g7') || mv.to === (mover === 'w' ? 'b2' : 'b7'))) {
        return { kind: 'FIANCHETTO_BISHOP', targetSq: mv.to, detailPiece: 'bishop', beforeReach: 0, afterReach: 0 };
    }

    // 6. CONNECTS_ROOKS: non-rook, non-pawn clears the last piece between two friendly home-rank rooks.
    if (mv.piece !== 'r' && mv.piece !== 'p' && fromRank === homeRank && toRank !== homeRank) {
        const homeRooks = piecesAfter.filter(p => p.color === mover && p.type === 'r' && Number(p.sq[1]) === homeRank);
        if (homeRooks.length >= 2) {
            const between = squaresStrictlyBetween(homeRooks[0].sq, homeRooks[1].sq);
            if (between.length > 0 && between.includes(mv.from) && between.every(s => !after.get(s))) {
                const occupiedBefore = between.filter(s => Boolean(before.get(s))).length;
                if (occupiedBefore >= 1) {
                    return { kind: 'CONNECTS_ROOKS', targetSq: mv.to, detailPiece: 'rook', beforeReach: 0, afterReach: 0 };
                }
            }
        }
    }

    // 7. CONTESTS_OPEN_FILE: rook steps onto an open file where an enemy rook already stands.
    if (mv.piece === 'r' && rookFileAction?.kind === 'open_file') {
        const oppRookOnFile = piecesAfter.find(p => p.color === opp && p.type === 'r' && p.sq[0] === mv.to[0]);
        if (oppRookOnFile) {
            return { kind: 'CONTESTS_OPEN_FILE', targetSq: mv.to[0], detailPiece: 'rook', beforeReach: 0, afterReach: 0 };
        }
    }

    // 8. ROOK_BATTERY: rook or queen joins another friendly rook/queen on an open or half-open file with clear line.
    if ((mv.piece === 'r' || mv.piece === 'q') && (rookFileAction?.kind === 'open_file' || rookFileAction?.kind === 'half_open_file')) {
        const mateHeavy = piecesAfter.find(p =>
            p.color === mover && p.sq !== mv.to && (p.type === 'r' || p.type === 'q') && p.sq[0] === mv.to[0]
            && squaresStrictlyBetween(mv.to, p.sq).every(s => !after.get(s))
        );
        if (mateHeavy) {
            return { kind: 'ROOK_BATTERY', targetSq: mv.to[0], detailPiece: PIECE_NAMES[mateHeavy.type], beforeReach: 0, afterReach: 0 };
        }
    }

    // 9. ROOK_LIFT: rook advances along its file to 3rd/4th rank (White) or 6th/5th (Black) with >= 3 empty horizontal squares.
    if (mv.piece === 'r' && fromFileIdx === toFileIdx) {
        const liftRanks = mover === 'w' ? [3, 4] : [6, 5];
        if (liftRanks.includes(toRank)) {
            let emptyHoriz = 0;
            for (const dir of [-1, 1]) {
                for (let f = toFileIdx + dir; f >= 0 && f <= 7; f += dir) {
                    if (after.get(`${FILES[f]}${toRank}`)) break;
                    emptyHoriz++;
                }
            }
            if (emptyHoriz >= 3) {
                return { kind: 'ROOK_LIFT', targetSq: mv.to, detailPiece: 'rook', beforeReach: 0, afterReach: 0 };
            }
        }
    }

    // 10. CHALLENGES_ACTIVE_MINOR: minor piece safely challenges an active enemy minor on ranks 3..6.
    if ((mv.piece === 'b' || mv.piece === 'n') && seePawns >= 0 && challengedTargets?.length) {
        const activeMinor = challengedTargets.find(t => (t.pieceName === 'bishop' || t.pieceName === 'knight') && Number(t.sq[1]) >= 3 && Number(t.sq[1]) <= 6);
        if (activeMinor) {
            return { kind: 'CHALLENGES_ACTIVE_MINOR', targetSq: activeMinor.sq, detailPiece: activeMinor.pieceName, beforeReach: 0, afterReach: 0 };
        }
    }

    // 11. PROPHYLAXIS_OVERPROTECT: only when a central pawn or friendly unit is genuinely attacked/contested (never home-rank e7 with 3 defenders!).
    if (mv.piece !== 'k') {
        const centralPawns = new Set(['d4', 'e4', 'd5', 'e5']);
        const protectedTarget = piecesAfter.find(fp => {
            if (fp.color !== mover || fp.sq === mv.to) return false;
            const atksBefore = geometricAttackers(before, fp.sq, opp).length;
            const defsBefore = safeRealDefenders(before.fen(), fp.sq, mover).length;
            const isCenterPawn = fp.type === 'p' && centralPawns.has(fp.sq);
            const genuinelyNeedsGuard = atksBefore >= 1 && defsBefore <= atksBefore;
            if (!genuinelyNeedsGuard && !(isCenterPawn && defsBefore <= 1)) return false;
            return geometricAttackers(after, fp.sq, mover).some(a => a.sq === mv.to);
        });
        if (protectedTarget) {
            return { kind: 'PROPHYLAXIS_OVERPROTECT', targetSq: protectedTarget.sq, detailPiece: PIECE_NAMES[protectedTarget.type], beforeReach: 0, afterReach: 0 };
        }
    }

    // 12. ENDGAME_KING_MARCH: king moves closer to center or enemy/passed pawn with <= 6 non-pawn pieces on board.
    const nonPawnCount = piecesAfter.filter(p => p.type !== 'p' && p.type !== 'k').length;
    if (mv.piece === 'k' && nonPawnCount <= 6) {
        const centerDist = sq => {
            const fi = FILES.indexOf(sq[0]);
            const ri = Number(sq[1]);
            return Math.min(Math.abs(fi - 3), Math.abs(fi - 4)) + Math.min(Math.abs(ri - 4), Math.abs(ri - 5));
        };
        if (centerDist(mv.to) < centerDist(mv.from)) {
            return { kind: 'ENDGAME_KING_MARCH', targetSq: mv.to, detailPiece: 'king', beforeReach: 0, afterReach: 0 };
        }
    }

    // 13. MOBILITY_UPGRADE: quiet piece reroute gains >= 2 safe squares of reach.
    // Never classify initial home-rank minor-piece development (Nb1-c3, Ng1-f3, Nb8-c6, Ng8-f6, bishops) as a "reroute"!
    if (mv.piece !== 'p' && mv.piece !== 'k') {
        const homeRank = mover === 'w' ? 1 : 8;
        const isHomeDev = (mv.piece === 'n' || mv.piece === 'b') && Number(mv.from[1]) === homeRank && Number(mv.to[1]) !== homeRank;
        if (!isHomeDev) {
            const beforeReach = safeReachForPiece(before, mv.from, mover, opp);
            const afterReach = safeReachForPiece(after, mv.to, mover, opp);
            if (afterReach - beforeReach >= 2) {
                return { kind: 'MOBILITY_UPGRADE', targetSq: mv.to, detailPiece: PIECE_NAMES[mv.piece], beforeReach, afterReach };
            }
        }
    }

    // 14. PAWN_SPACE_OR_SUPPORT: fallback structured label for quiet pawn moves.
    if (mv.piece === 'p') {
        return {
            kind: 'PAWN_SPACE_OR_SUPPORT',
            targetSq: bolstersFriendlyPawns[0] || mv.to,
            detailPiece: bolstersFriendlyPawns.length ? 'pawn' : `${mv.to[0]}-file`,
            beforeReach: 0,
            afterReach: 0
        };
    }

    return null;
}
