// Deterministic, zero-hardcoding Strategic Concepts, Imbalances, Endgame &
// Prophylaxis Analysis Engine for Pena (v12).
// Pure board geometry + legal move simulation + engine candidate / flipped-turn
// verification. Target latency: < 2 ms per call.

import { Chess } from '../../libraries/chessjs/chess.js';
import {
    getPedagogyGuidance,
    IMBALANCE_GUIDANCE,
    TRADE_RULES,
    BEGINNER_ANALOGIES,
    normalizeEloBand
} from './pedagogy-knowledge.js';

const FILES = 'abcdefgh';
const PIECE_VALUES = Object.freeze({ p: 100, n: 300, b: 320, r: 500, q: 900, k: 20000 });
const SEE_VALUES = Object.freeze({ p: 100, n: 300, b: 300, r: 500, q: 900, k: 20000 });
const POINT_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });
const PIECE_NAMES = Object.freeze({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' });

const KNIGHT_DIRS = Object.freeze([
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1]
]);
const KING_DIRS = Object.freeze([
    [-1, -1], [-1, 0], [-1, 1], [0, -1],
    [0, 1], [1, -1], [1, 0], [1, 1]
]);
const BISHOP_DIRS = Object.freeze([[-1, -1], [-1, 1], [1, -1], [1, 1]]);
const ROOK_DIRS = Object.freeze([[-1, 0], [1, 0], [0, -1], [0, 1]]);
const QUEEN_DIRS = Object.freeze([...BISHOP_DIRS, ...ROOK_DIRS]);

const HOME_MINORS = Object.freeze({
    w: new Set(['b1', 'g1', 'c1', 'f1']),
    b: new Set(['b8', 'g8', 'c8', 'f8'])
});

const SQUARE_RE = /^[a-h][1-8]$/;

function otherColor(color) {
    return color === 'w' ? 'b' : 'w';
}

function sideName(color) {
    return color === 'w' ? 'White' : 'Black';
}

function sqToFR(sq) {
    return [sq.charCodeAt(0) - 97, Number(sq[1]) - 1];
}

function frToSq(f, r) {
    return FILES[f] + (r + 1);
}

function frToIdx(f, r) {
    return (r << 3) | f;
}

function idxToFR(idx) {
    return [idx & 7, idx >> 3];
}

function idxToSq(idx) {
    return FILES[idx & 7] + ((idx >> 3) + 1);
}

function squareColorFR(f, r) {
    return ((f + r) & 1) === 0 ? 'dark' : 'light';
}

export function getSquareColor(sq) {
    if(!sq || typeof sq !== 'string' || !SQUARE_RE.test(sq)) return '';
    const fileIdx = sq.charCodeAt(0) - 97;
    const rank = Number(sq[1]);
    return ((fileIdx + rank) % 2 === 1) ? 'dark' : 'light';
}

function bishopColorAdj(sq) {
    const col = getSquareColor(sq);
    return col ? `${col}-squared` : '';
}

function chebyshev(f1, r1, f2, r2) {
    return Math.max(Math.abs(f1 - f2), Math.abs(r1 - r2));
}

function stripSanAnnotations(san) {
    if(!san || typeof san !== 'string') return '';
    return san.trim().replace(/[+#!?]+$/g, '');
}

function cleanSquares(list) {
    const out = [];
    const seen = new Set();
    for(const sq of list) {
        if(typeof sq === 'string' && SQUARE_RE.test(sq) && !seen.has(sq)) {
            seen.add(sq);
            out.push(sq);
        }
    }
    return out;
}

function cleanSans(list) {
    const out = [];
    const seen = new Set();
    for(const s of list) {
        if(typeof s === 'string' && s.trim() && !seen.has(s.trim())) {
            seen.add(s.trim());
            out.push(s.trim());
        }
    }
    return out;
}

function sectorNameFromFile(f) {
    if(f <= 2) return 'queenside';
    if(f >= 5) return 'kingside';
    return 'center';
}

// ---------------------------------------------------------------------------
// Fast 64-Square Board Representation & Geometric Primitives
// ---------------------------------------------------------------------------

function buildBoardState(chess) {
    const fen = chess.fen();
    const parts = fen.split(' ');
    const raw = chess.board();
    const grid = new Array(64).fill(null);
    const pieces = { w: [], b: [] };
    const byType = {
        w: { p: [], n: [], b: [], r: [], q: [], k: [] },
        b: { p: [], n: [], b: [], r: [], q: [], k: [] }
    };

    for(let row = 0; row < 8; row++) {
        const r = 7 - row;
        const line = raw[row];
        for(let f = 0; f < 8; f++) {
            const cell = line[f];
            if(!cell) continue;
            const idx = (r << 3) | f;
            const sq = FILES[f] + (r + 1);
            const entry = { type: cell.type, color: cell.color, sq, f, r, idx };
            grid[idx] = entry;
            pieces[cell.color].push(entry);
            byType[cell.color][cell.type].push(entry);
        }
    }

    return {
        fen,
        turn: parts[1] || chess.turn(),
        castling: parts[2] || '-',
        epSquare: parts[3] || '-',
        halfmove: Number(parts[4]) || 0,
        fullmove: Number(parts[5]) || 1,
        grid,
        pieces,
        byType,
        kings: {
            w: byType.w.k[0] || null,
            b: byType.b.k[0] || null
        }
    };
}

function getAttackersOnGrid(grid, targetF, targetR, byColor) {
    const attackers = [];
    // Pawn attacks: a pawn of byColor attacks (targetF, targetR) from (targetF ± 1, targetR - dir)
    const pawnSourceR = byColor === 'w' ? targetR - 1 : targetR + 1;
    if(pawnSourceR >= 0 && pawnSourceR <= 7) {
        for(const df of [-1, 1]) {
            const pf = targetF + df;
            if(pf >= 0 && pf <= 7) {
                const p = grid[(pawnSourceR << 3) | pf];
                if(p && p.color === byColor && p.type === 'p') attackers.push(p);
            }
        }
    }

    // Knights
    for(const [df, dr] of KNIGHT_DIRS) {
        const nf = targetF + df;
        const nr = targetR + dr;
        if(nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
            const p = grid[(nr << 3) | nf];
            if(p && p.color === byColor && p.type === 'n') attackers.push(p);
        }
    }

    // Diagonal sliders (B, Q)
    for(const [df, dr] of BISHOP_DIRS) {
        let f = targetF + df;
        let r = targetR + dr;
        while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
            const p = grid[(r << 3) | f];
            if(p) {
                if(p.color === byColor && (p.type === 'b' || p.type === 'q')) attackers.push(p);
                break;
            }
            f += df;
            r += dr;
        }
    }

    // Orthogonal sliders (R, Q)
    for(const [df, dr] of ROOK_DIRS) {
        let f = targetF + df;
        let r = targetR + dr;
        while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
            const p = grid[(r << 3) | f];
            if(p) {
                if(p.color === byColor && (p.type === 'r' || p.type === 'q')) attackers.push(p);
                break;
            }
            f += df;
            r += dr;
        }
    }

    // King
    for(const [df, dr] of KING_DIRS) {
        const kf = targetF + df;
        const kr = targetR + dr;
        if(kf >= 0 && kf <= 7 && kr >= 0 && kr <= 7) {
            const p = grid[(kr << 3) | kf];
            if(p && p.color === byColor && p.type === 'k') attackers.push(p);
        }
    }

    attackers.sort((a, b) => SEE_VALUES[a.type] - SEE_VALUES[b.type]);
    return attackers;
}

function attackersOf(state, sqOrF, rOrColor, maybeColor) {
    if(typeof sqOrF === 'string') {
        const [f, r] = sqToFR(sqOrF);
        return getAttackersOnGrid(state.grid, f, r, rOrColor);
    }
    return getAttackersOnGrid(state.grid, sqOrF, rOrColor, maybeColor);
}

/**
 * Static Exchange Evaluation (SEE) for moving piece at fromSq to toSq.
 * Returns { score, sequence } from the moving side's perspective in centipawns.
 */
export function computeStaticExchangeEval(stateOrFen, fromSq, toSq, promotion = null) {
    const state = typeof stateOrFen === 'string' ? buildBoardState(new Chess(stateOrFen)) : stateOrFen;
    const [fromF, fromR] = sqToFR(fromSq);
    const [toF, toR] = sqToFR(toSq);
    const fromIdx = frToIdx(fromF, fromR);
    const toIdx = frToIdx(toF, toR);
    const mover = state.grid[fromIdx];
    if(!mover) return { score: 0, sequence: [] };

    const grid = state.grid.slice();
    const initialVictim = grid[toIdx];
    let capturedVal = initialVictim ? SEE_VALUES[initialVictim.type] : 0;

    // En passant capture detection
    if(!initialVictim && mover.type === 'p' && fromF !== toF) {
        const epVictimIdx = frToIdx(toF, fromR);
        if(grid[epVictimIdx] && grid[epVictimIdx].type === 'p' && grid[epVictimIdx].color !== mover.color) {
            capturedVal = SEE_VALUES.p;
            grid[epVictimIdx] = null;
        }
    }

    const landedType = promotion || mover.type;
    const promoBonus = promotion && mover.type === 'p' ? (SEE_VALUES[promotion] - SEE_VALUES.p) : 0;
    const sequence = [];
    if(initialVictim || capturedVal > 0) {
        sequence.push({
            color: mover.color,
            piece: mover.type,
            from: fromSq,
            captured: initialVictim ? initialVictim.type : 'p',
            value: capturedVal + promoBonus
        });
    }

    // Apply initial move onto cloned grid
    grid[fromIdx] = null;
    grid[toIdx] = { type: landedType, color: mover.color, sq: toSq, f: toF, r: toR, idx: toIdx };

    const gains = [capturedVal + promoBonus];
    let currentTargetVal = SEE_VALUES[landedType];
    let side = otherColor(mover.color);
    let depth = 0;

    while(depth < 16) {
        const cands = getAttackersOnGrid(grid, toF, toR, side);
        if(!cands.length) break;

        // Pick cheapest legal attacker (avoid king capturing into a defended square)
        let chosen = null;
        for(const cand of cands) {
            if(cand.type === 'k') {
                const oppAfter = getAttackersOnGrid(grid, toF, toR, otherColor(side));
                // Check if opp still defends target square (excluding the piece currently on toIdx)
                const defenders = oppAfter.filter(a => a.idx !== toIdx);
                if(defenders.length > 0) continue;
            }
            chosen = cand;
            break;
        }
        if(!chosen) break;

        depth++;
        const prevTargetType = grid[toIdx]?.type || 'p';
        gains.push(currentTargetVal - gains[depth - 1]);
        sequence.push({
            color: side,
            piece: chosen.type,
            from: chosen.sq,
            captured: prevTargetType,
            value: currentTargetVal
        });

        grid[chosen.idx] = null;
        const promotedType = (chosen.type === 'p' && (toR === 0 || toR === 7)) ? 'q' : chosen.type;
        grid[toIdx] = { type: promotedType, color: side, sq: toSq, f: toF, r: toR, idx: toIdx };
        currentTargetVal = SEE_VALUES[promotedType];
        side = otherColor(side);
    }

    for(let d = gains.length - 1; d > 0; d--) {
        gains[d - 1] = -Math.max(-gains[d - 1], gains[d]);
    }

    return { score: gains[0], sequence };
}

function isBogusFilePawnPin(grid, sliderF, front, back) {
    if(!front || !back || front.type !== 'p') return false;
    if(sliderF !== front.f || front.f !== back.f) return false;
    const pawnDir = front.color === 'w' ? 1 : -1;
    const capR = front.r + pawnDir;
    if(capR < 0 || capR > 7) return true;
    const oppOfPawn = otherColor(front.color);
    for(const df of [-1, 1]) {
        const cf = front.f + df;
        if(cf < 0 || cf > 7) continue;
        const target = grid[(capR << 3) | cf];
        if(target && target.color === oppOfPawn) {
            return false; // Pawn genuinely has a diagonal capture off the file
        }
    }
    return true;
}

function findPins(state, sliderColor) {
    const opp = otherColor(sliderColor);
    const pins = [];
    for(const piece of state.pieces[sliderColor]) {
        if(piece.type !== 'b' && piece.type !== 'r' && piece.type !== 'q') continue;
        const dirs = piece.type === 'b' ? BISHOP_DIRS : piece.type === 'r' ? ROOK_DIRS : QUEEN_DIRS;
        for(const [df, dr] of dirs) {
            let f = piece.f + df;
            let r = piece.r + dr;
            let front = null;
            let back = null;
            const raySquares = [piece.sq];
            while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
                const sq = frToSq(f, r);
                raySquares.push(sq);
                const cell = state.grid[(r << 3) | f];
                if(cell) {
                    if(!front) {
                        front = cell;
                    } else {
                        back = cell;
                        break;
                    }
                }
                f += df;
                r += dr;
            }
            if(front && back && front.color === opp && back.color === opp && !isBogusFilePawnPin(state.grid, piece.f, front, back)) {
                const absolute = back.type === 'k';
                const relative = !absolute && SEE_VALUES[back.type] > SEE_VALUES[front.type]
                    && (SEE_VALUES[back.type] > SEE_VALUES[piece.type] || getAttackersOnGrid(state.grid, back.f, back.r, opp).length === 0);
                if(absolute || relative) {
                    pins.push({
                        slider: piece,
                        pinned: front,
                        target: back,
                        absolute,
                        df,
                        dr,
                        raySquares
                    });
                }
            }
        }
    }
    return pins;
}

export function flipFenTurn(fen) {
    if(!fen || typeof fen !== 'string') return '';
    const parts = fen.trim().split(/\s+/);
    if(parts.length < 4) return '';
    parts[1] = parts[1] === 'w' ? 'b' : 'w';
    parts[3] = '-';
    return parts.join(' ');
}

function tryCreateFlippedChess(state) {
    const opp = otherColor(state.turn);
    const ownKing = state.kings[state.turn];
    // If side-to-move's king is in check, flipping turn would allow king capture (illegal FEN)
    if(ownKing && getAttackersOnGrid(state.grid, ownKing.f, ownKing.r, opp).length > 0) {
        return null;
    }
    const flippedFen = flipFenTurn(state.fen);
    if(!flippedFen) return null;
    const flipped = new Chess();
    if(!flipped.load(flippedFen)) return null;
    return flipped;
}

function findLegalMove(legalMoves, sanOrUci) {
    if(!sanOrUci || typeof sanOrUci !== 'string') return null;
    const trimmed = sanOrUci.trim();
    if(!trimmed) return null;
    const stripped = stripSanAnnotations(trimmed);
    const normalizedPromo = stripped.replace(/^([a-h](?:x[a-h])?[18])=?([qrbnQRBN])$/, (_, base, p) => `${base}=${p.toUpperCase()}`);
    const lower = stripped.toLowerCase();

    for(const m of legalMoves) {
        const mStripped = stripSanAnnotations(m.san);
        if(m.san === trimmed || mStripped === stripped || mStripped === normalizedPromo) return m;
    }
    // Check UCI format (e.g., e2e4, e7e8q)
    if(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lower)) {
        const from = lower.slice(0, 2);
        const to = lower.slice(2, 4);
        const promo = lower[4] || undefined;
        for(const m of legalMoves) {
            if(m.from === from && m.to === to && (!promo || m.promotion === promo)) return m;
        }
    }
    // Case-insensitive castle matching
    if(/^(?:0-0-0|o-o-o)$/i.test(stripped)) {
        return legalMoves.find(m => m.san === 'O-O-O' || m.san.startsWith('O-O-O')) || null;
    }
    if(/^(?:0-0|o-o)$/i.test(stripped)) {
        return legalMoves.find(m => m.san === 'O-O' || (m.san.startsWith('O-O') && !m.san.startsWith('O-O-O'))) || null;
    }
    return null;
}

function candidateTokensFromEntry(entry) {
    if(!entry) return [];
    if(typeof entry === 'string') {
        const first = entry.trim().split(/\s+/)[0];
        return first ? [first] : [];
    }
    if(typeof entry !== 'object') return [];
    const tokens = [];
    const pushVal = val => {
        if(typeof val === 'string' && val.trim()) {
            const first = val.trim().split(/\s+/)[0];
            if(first) tokens.push(first);
        } else if(Array.isArray(val) && val.length > 0 && typeof val[0] === 'string' && val[0].trim()) {
            tokens.push(val[0].trim());
        }
    };
    pushVal(entry.san);
    pushVal(entry.uci);
    pushVal(entry.pvSan);
    pushVal(entry.pv);
    pushVal(entry.pvUci);
    if(typeof entry.move === 'string') {
        pushVal(entry.move);
    } else if(entry.move && typeof entry.move === 'object') {
        pushVal(entry.move.san);
        pushVal(entry.move.uci);
        if(entry.move.from && entry.move.to) {
            tokens.push(`${entry.move.from}${entry.move.to}${entry.move.promotion || ''}`);
        }
    }
    if(entry.from && entry.to) {
        tokens.push(`${entry.from}${entry.to}${entry.promotion || ''}`);
    }
    return tokens;
}

function resolveMoveFromEntry(legalMoves, entry) {
    if(!entry || !legalMoves.length) return null;
    for(const tok of candidateTokensFromEntry(entry)) {
        const found = findLegalMove(legalMoves, tok);
        if(found) return found;
    }
    return null;
}

function extractPvSans(fen, entry, maxPlies = 6) {
    if(!entry || typeof entry !== 'object') return [];
    const rawList = Array.isArray(entry.pvSan) && entry.pvSan.length ? entry.pvSan
        : Array.isArray(entry.pv) && entry.pv.length ? entry.pv
            : Array.isArray(entry.pvUci) && entry.pvUci.length ? entry.pvUci
                : typeof entry.pvSan === 'string' && entry.pvSan.trim() ? entry.pvSan.trim().split(/\s+/)
                    : typeof entry.pv === 'string' && entry.pv.trim() ? entry.pv.trim().split(/\s+/)
                        : typeof entry.pvUci === 'string' && entry.pvUci.trim() ? entry.pvUci.trim().split(/\s+/)
                            : [];
    if(!rawList.length) return [];
    const sim = new Chess();
    if(!sim.load(fen)) return [];
    const sans = [];
    for(const rawTok of rawList.slice(0, maxPlies)) {
        if(typeof rawTok !== 'string') break;
        const tok = rawTok.trim();
        if(!tok) break;
        let mv = null;
        if(/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(tok)) {
            const lower = tok.toLowerCase();
            mv = sim.move({ from: lower.slice(0, 2), to: lower.slice(2, 4), promotion: lower[4] || undefined });
        } else {
            mv = sim.move(stripSanAnnotations(tok));
        }
        if(!mv) break;
        sans.push(mv.san);
    }
    return sans;
}

function extractAskedMoveFromQuestion(question, legalMoves, resolvedBest = null) {
    if(!question || typeof question !== 'string' || !legalMoves.length) return null;
    const tokens = question.match(/\b(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h]x[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h][1-8](?:=[QRBN])?[+#!?]*)\b/g);
    if(tokens) {
        for(const tok of tokens) {
            const matched = findLegalMove(legalMoves, tok);
            if(matched) return matched;
        }
    }
    const PIECE_WORD_TO_CODE = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };

    // Plain-English piece-to-square phrasing (e.g. "tucking the king to h8", "rook to b1", "bishop to f5")
    const plainMatch = question.match(/\b(king|queen|rook|bishop|knight)\s+(?:to|onto|on|step\s+to|over\s+to)\s+([a-h][1-8])\b/i);
    if(plainMatch) {
        const pCode = PIECE_WORD_TO_CODE[plainMatch[1].toLowerCase()];
        const toSq = plainMatch[2].toLowerCase();
        const found = legalMoves.find(m => m.piece === pCode && m.to === toSq);
        if(found) return found;
    }

    // Plain-English piece capture phrasing (e.g. "take with my knight first", "bishop takes, pawn takes")
    const capWithMatch = question.match(/\b(?:take|capture|grab|lead)\s+(?:it\s+|first\s+|on\s+[a-h][1-8]\s+)?with\s+(?:my|the)\s+(pawn|knight|bishop|rook|queen)\b|\b(pawn|knight|bishop|rook|queen)\s+takes\b/i);
    if(capWithMatch) {
        const word = (capWithMatch[1] || capWithMatch[2] || '').toLowerCase();
        const pCode = PIECE_WORD_TO_CODE[word];
        const caps = legalMoves.filter(m => m.piece === pCode && m.captured);
        if(caps.length > 0) {
            const sqMention = question.match(/\bon\s+([a-h][1-8])\b/i)?.[1]?.toLowerCase();
            if(sqMention) {
                const onSq = caps.find(m => m.to === sqMention);
                if(onSq) return onSq;
            }
            if(resolvedBest?.captured) {
                const onBestTarget = caps.find(m => m.to === resolvedBest.to);
                if(onBestTarget) return onBestTarget;
            }
            if(caps.length === 1) return caps[0];
            caps.sort((a, b) => SEE_VALUES[b.captured] - SEE_VALUES[a.captured]);
            return caps[0];
        }
    }

    // Plain-English "trade my queen for a rook and bishop" / "trade rooks" / "trade queens"
    const tradePieceMatch = question.match(/\b(?:trade|swap|exchange)\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight)s?\b/i);
    if(tradePieceMatch) {
        const pCode = PIECE_WORD_TO_CODE[tradePieceMatch[1].toLowerCase()];
        const sameTypeCap = legalMoves.find(m => m.piece === pCode && m.captured === pCode);
        if(sameTypeCap) return sameTypeCap;
        if(pCode === 'q') {
            const qCap = legalMoves.find(m => m.piece === 'q' && m.captured && m.captured !== 'p');
            if(qCap) return qCap;
        }
    }

    // Plain-English "push my pawn" / "push my e-pawn"
    const pushPawnMatch = question.match(/\bpush\s+(?:my|the)\s+(?:([a-h])[- ]?)?pawn\b/i);
    if(pushPawnMatch) {
        const file = pushPawnMatch[1]?.toLowerCase() || '';
        const pawnPushes = legalMoves.filter(m => m.piece === 'p' && !m.captured && (!file || m.from[0] === file));
        if(pawnPushes.length === 1) return pawnPushes[0];
        if(file && pawnPushes.length > 0) return pawnPushes[pawnPushes.length - 1];
    }

    // Plain-English castling
    if(/\bcastle\s+(?:queenside|long)\b/i.test(question)) {
        const longCastle = legalMoves.find(m => m.san.startsWith('O-O-O'));
        if(longCastle) return longCastle;
    } else if(/\b(?:should|can)\s+i\s+(?:still\s+)?castle\b|\bcastle\s+(?:kingside|short)\b|\bcastling\s+(?:legal|allowed)\b/i.test(question)) {
        const shortCastle = legalMoves.find(m => m.san === 'O-O' || (m.san.startsWith('O-O') && !m.san.startsWith('O-O-O')));
        const longCastle = legalMoves.find(m => m.san.startsWith('O-O-O'));
        if(/\b(?:queenside|long|a1|a8)\b/i.test(question) && longCastle) return longCastle;
        if(shortCastle) return shortCastle;
        if(longCastle) return longCastle;
    }

    return null;
}

function pieceMobility(state, piece) {
    let count = 0;
    const opp = otherColor(piece.color);
    if(piece.type === 'n') {
        for(const [df, dr] of KNIGHT_DIRS) {
            const f = piece.f + df, r = piece.r + dr;
            if(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
                const cell = state.grid[(r << 3) | f];
                if(!cell || cell.color === opp) count++;
            }
        }
        return count;
    }
    if(piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
        const dirs = piece.type === 'b' ? BISHOP_DIRS : piece.type === 'r' ? ROOK_DIRS : QUEEN_DIRS;
        for(const [df, dr] of dirs) {
            let f = piece.f + df, r = piece.r + dr;
            while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
                const cell = state.grid[(r << 3) | f];
                if(!cell) {
                    count++;
                } else {
                    if(cell.color === opp) count++;
                    break;
                }
                f += df;
                r += dr;
            }
        }
        return count;
    }
    return 0;
}

// ---------------------------------------------------------------------------
// Imbalance & Structural Board Summary
// ---------------------------------------------------------------------------

export function analyzeImbalances(stateOrFen, playerColor = '') {
    const state = typeof stateOrFen === 'string' ? buildBoardState(new Chess(stateOrFen)) : stateOrFen;
    const own = playerColor === 'w' || playerColor === 'b' ? playerColor : state.turn;
    const opp = otherColor(own);

    // 1. Material & Phase
    const countMaterial = color => {
        let total = 0;
        let nonPawn = 0;
        for(const p of state.pieces[color]) {
            if(p.type === 'k') continue;
            total += PIECE_VALUES[p.type];
            if(p.type !== 'p') nonPawn++;
        }
        return { total, nonPawn, pawns: state.byType[color].p.length };
    };
    const matOwn = countMaterial(own);
    const matOpp = countMaterial(opp);
    const nonPawnCount = matOwn.nonPawn + matOpp.nonPawn;

    const developedMinors = color => {
        const home = HOME_MINORS[color];
        let dev = 0;
        for(const p of [...state.byType[color].n, ...state.byType[color].b]) {
            if(!home.has(p.sq)) dev++;
        }
        // Castled counts as +1 development tempo
        const k = state.kings[color];
        const backR = color === 'w' ? 0 : 7;
        if(k && k.r === backR && (k.f === 6 || k.f === 2)) dev++;
        return dev;
    };
    const ownDev = developedMinors(own);
    const oppDev = developedMinors(opp);

    let phase = 'middlegame';
    const queensTotal = state.byType.w.q.length + state.byType.b.q.length;
    if(nonPawnCount <= 4 || (queensTotal === 0 && nonPawnCount <= 6)) {
        phase = 'endgame';
    } else if(state.fullmove <= 12 && nonPawnCount >= 10) {
        phase = 'opening';
    }

    // 2. Pawn Structure: Passed, Isolated (IQP), Backward, Open/Half-Open Files
    const pawnsByFile = { w: Array.from({ length: 8 }, () => []), b: Array.from({ length: 8 }, () => []) };
    for(const color of ['w', 'b']) {
        for(const p of state.byType[color].p) {
            pawnsByFile[color][p.f].push(p);
        }
    }

    const openFiles = [];
    const halfOpenFiles = { own: [], opp: [] };
    for(let f = 0; f < 8; f++) {
        const ownCount = pawnsByFile[own][f].length;
        const oppCount = pawnsByFile[opp][f].length;
        if(ownCount === 0 && oppCount === 0) openFiles.push(FILES[f]);
        else if(ownCount === 0 && oppCount > 0) halfOpenFiles.own.push(FILES[f]);
        else if(oppCount === 0 && ownCount > 0) halfOpenFiles.opp.push(FILES[f]);
    }

    const findPawnFeatures = color => {
        const enemy = otherColor(color);
        const dir = color === 'w' ? 1 : -1;
        const passed = [];
        const iqp = [];
        const backward = [];

        for(const p of state.byType[color].p) {
            // Passed pawn: no enemy pawns on same or adjacent files ahead
            let isPassed = true;
            for(let df = -1; df <= 1; df++) {
                const af = p.f + df;
                if(af < 0 || af > 7) continue;
                for(const ep of pawnsByFile[enemy][af]) {
                    if((ep.r - p.r) * dir > 0) {
                        isPassed = false;
                        break;
                    }
                }
                if(!isPassed) break;
            }
            if(isPassed) passed.push(p.sq);

            // Isolated pawn (focus on central d/c/e for IQP)
            const leftCount = p.f > 0 ? pawnsByFile[color][p.f - 1].length : 0;
            const rightCount = p.f < 7 ? pawnsByFile[color][p.f + 1].length : 0;
            if(leftCount === 0 && rightCount === 0 && p.f >= 2 && p.f <= 5) {
                iqp.push(p.sq);
            }

            // Backward pawn on half-open file
            if(pawnsByFile[enemy][p.f].length === 0) {
                const adjPawns = [
                    ...(p.f > 0 ? pawnsByFile[color][p.f - 1] : []),
                    ...(p.f < 7 ? pawnsByFile[color][p.f + 1] : [])
                ];
                if(adjPawns.length > 0 && adjPawns.every(ap => (ap.r - p.r) * dir > 0)) {
                    const frontR = p.r + dir;
                    if(frontR >= 1 && frontR <= 6) {
                        const frontAttackers = getAttackersOnGrid(state.grid, p.f, frontR, enemy);
                        if(frontAttackers.some(a => a.type === 'p')) {
                            backward.push(p.sq);
                        }
                    }
                }
            }
        }
        return { passed, iqp, backward };
    };

    const ownPawnFeat = findPawnFeatures(own);
    const oppPawnFeat = findPawnFeatures(opp);

    // 3. Space & Locked Center
    const computeSpace = color => {
        let score = 0;
        const dir = color === 'w' ? 1 : -1;
        const minR = color === 'w' ? 2 : 3;
        const maxR = color === 'w' ? 4 : 5;
        for(const p of state.byType[color].p) {
            const rankFromOwn = color === 'w' ? p.r + 1 : 8 - p.r;
            if(p.f >= 1 && p.f <= 6 && rankFromOwn >= 4) {
                score += (rankFromOwn - 3) * (p.f >= 2 && p.f <= 5 ? 2 : 1);
            }
        }
        // Central squares behind own pawns on ranks 3-4 (White) or 5-6 (Black)
        for(let f = 2; f <= 5; f++) {
            for(let r = minR; r <= maxR; r++) {
                if(getAttackersOnGrid(state.grid, f, r, color).some(a => a.type === 'p')) {
                    const hasEnemyPawn = getAttackersOnGrid(state.grid, f, r, otherColor(color)).some(a => a.type === 'p');
                    if(!hasEnemyPawn) score += 1;
                }
            }
        }
        // Bonus for enemy pawns trapped on 2nd/3rd ranks behind locked central chains
        const oppDir = -dir;
        void oppDir;
        return score;
    };
    const spaceOwn = computeSpace(own);
    const spaceOpp = computeSpace(opp);

    let lockedPairs = 0;
    for(let f = 2; f <= 5; f++) {
        for(const wp of pawnsByFile.w[f]) {
            if(wp.r < 7 && state.grid[((wp.r + 1) << 3) | f]?.type === 'p' && state.grid[((wp.r + 1) << 3) | f]?.color === 'b') {
                lockedPairs++;
            }
        }
    }

    // 4. Bad Bishops, Good Knights, Opposite-Colored Bishops
    const findBadBishops = color => {
        const bad = [];
        for(const b of state.byType[color].b) {
            const bCol = squareColorFR(b.f, b.r);
            let sameColor = 0;
            let centralSame = 0;
            let lockedSame = 0;
            const dir = color === 'w' ? 1 : -1;
            for(const p of state.byType[color].p) {
                if(squareColorFR(p.f, p.r) === bCol) {
                    sameColor++;
                    if(p.f >= 2 && p.f <= 5) centralSame++;
                    const frontR = p.r + dir;
                    if(frontR >= 0 && frontR <= 7) {
                        const blocker = state.grid[(frontR << 3) | p.f];
                        if(blocker && blocker.type === 'p' && blocker.color !== color) lockedSame++;
                    }
                }
            }
            let ownPawnBlockers = 0;
            for(const [df, dr] of BISHOP_DIRS) {
                for(let step = 1; step <= 2; step++) {
                    const bf = b.f + df * step;
                    const br = b.r + dr * step;
                    if(bf < 0 || bf > 7 || br < 0 || br > 7) break;
                    const cell = state.grid[(br << 3) | bf];
                    if(cell) {
                        if(cell.color === color && cell.type === 'p') ownPawnBlockers++;
                        break;
                    }
                }
            }
            const mob = pieceMobility(state, b);
            if(centralSame >= 3 || (lockedSame >= 2 && centralSame >= 2) || (centralSame >= 2 && sameColor >= 4 && mob <= 4) || (sameColor >= 2 && ownPawnBlockers >= 1 && mob <= 3)) {
                bad.push(b.sq);
            }
        }
        return bad;
    };

    const ownBadBishops = findBadBishops(own);
    const oppBadBishops = findBadBishops(opp);

    const ownBishops = state.byType[own].b;
    const oppBishops = state.byType[opp].b;
    const hasOcb = ownBishops.length === 1 && oppBishops.length === 1
        && squareColorFR(ownBishops[0].f, ownBishops[0].r) !== squareColorFR(oppBishops[0].f, oppBishops[0].r);
    const heavyCount = state.byType.w.q.length + state.byType.b.q.length + state.byType.w.r.length + state.byType.b.r.length;
    const ocb = {
        hasOcb,
        middlegame: hasOcb && heavyCount > 0,
        endgame: hasOcb && heavyCount === 0 && state.byType.w.n.length === 0 && state.byType.b.n.length === 0,
        ownBishop: ownBishops[0]?.sq || null,
        oppBishop: oppBishops[0]?.sq || null
    };

    // 5. Permanent Outposts
    const findOutposts = color => {
        const enemy = otherColor(color);
        const dir = color === 'w' ? 1 : -1;
        const outposts = [];
        const minR = color === 'w' ? 3 : 2;
        const maxR = color === 'w' ? 5 : 4;

        for(let r = minR; r <= maxR; r++) {
            for(let f = 1; f <= 6; f++) {
                // On 4th rank (r=3 for w, r=4 for b), restrict to central c-f files
                const rankFromOwn = color === 'w' ? r + 1 : 8 - r;
                if(rankFromOwn === 4 && (f < 2 || f > 5)) continue;

                // Must be supported by a friendly pawn
                const supportR = r - dir;
                if(supportR < 0 || supportR > 7) continue;
                const supportedByPawn =
                    (f > 0 && state.grid[(supportR << 3) | (f - 1)]?.type === 'p' && state.grid[(supportR << 3) | (f - 1)]?.color === color)
                    || (f < 7 && state.grid[(supportR << 3) | (f + 1)]?.type === 'p' && state.grid[(supportR << 3) | (f + 1)]?.color === color);
                if(!supportedByPawn) continue;

                // No enemy pawn on adjacent files able to attack (f, r) now or later
                let enemyCanKick = false;
                for(const df of [-1, 1]) {
                    const af = f + df;
                    if(af < 0 || af > 7) continue;
                    for(const ep of pawnsByFile[enemy][af]) {
                        if((ep.r - r) * dir > 0) {
                            enemyCanKick = true;
                            break;
                        }
                    }
                    if(enemyCanKick) break;
                }
                if(!enemyCanKick) {
                    const sq = frToSq(f, r);
                    const occ = state.grid[(r << 3) | f];
                    outposts.push({
                        square: sq,
                        occupiedByOwnKnight: Boolean(occ && occ.color === color && occ.type === 'n'),
                        occupiedByOwnPiece: Boolean(occ && occ.color === color),
                        rankFromOwn
                    });
                }
            }
        }
        return outposts;
    };

    const ownOutposts = findOutposts(own);
    const oppOutposts = findOutposts(opp);

    // 6. King Safety
    const inspectKing = color => {
        const k = state.kings[color];
        if(!k) return { castled: false, side: null, kingSq: null, uncastledCenter: false, shieldIntact: false };
        const backR = color === 'w' ? 0 : 7;
        const shieldR = color === 'w' ? 1 : 6;
        const castledK = k.r === backR && k.f >= 6;
        const castledQ = k.r === backR && k.f <= 2;
        const castled = castledK || castledQ;
        const side = castledK ? 'kingside' : castledQ ? 'queenside' : null;
        const uncastledCenter = k.r === backR && k.f >= 3 && k.f <= 5;
        let shieldCount = 0;
        if(castled) {
            const files = castledK ? [5, 6, 7] : [0, 1, 2];
            for(const f of files) {
                if(state.grid[(shieldR << 3) | f]?.type === 'p' && state.grid[(shieldR << 3) | f]?.color === color) {
                    shieldCount++;
                }
            }
        }
        return { castled, side, kingSq: k.sq, uncastledCenter, shieldIntact: shieldCount >= 2 };
    };

    const ownKingInfo = inspectKing(own);
    const oppKingInfo = inspectKing(opp);
    const sameSideCastled = Boolean(ownKingInfo.castled && oppKingInfo.castled && ownKingInfo.side === oppKingInfo.side);

    return {
        material: {
            own: matOwn.total,
            opp: matOpp.total,
            diff: matOwn.total - matOpp.total,
            pawnsOwn: matOwn.pawns,
            pawnsOpp: matOpp.pawns,
            piecesOwn: matOwn.nonPawn,
            piecesOpp: matOpp.nonPawn,
            nonPawnCount
        },
        space: {
            own: spaceOwn,
            opp: spaceOpp,
            diff: spaceOwn - spaceOpp,
            lockedCenter: lockedPairs >= 2
        },
        badBishops: { own: ownBadBishops, opp: oppBadBishops },
        goodKnights: {
            own: state.byType[own].n.filter(n => ownOutposts.some(o => o.square === n.sq) || pieceMobility(state, n) >= 4).map(n => n.sq),
            opp: state.byType[opp].n.filter(n => oppOutposts.some(o => o.square === n.sq) || pieceMobility(state, n) >= 4).map(n => n.sq)
        },
        outposts: {
            own: ownOutposts.map(o => o.square),
            opp: oppOutposts.map(o => o.square),
            ownDetails: ownOutposts,
            oppDetails: oppOutposts
        },
        iqp: { own: ownPawnFeat.iqp, opp: oppPawnFeat.iqp },
        backwardPawns: { own: ownPawnFeat.backward, opp: oppPawnFeat.backward },
        passedPawns: { own: ownPawnFeat.passed, opp: oppPawnFeat.passed },
        bishopPair: {
            own: ownBishops.length >= 2 && oppBishops.length < 2,
            opp: oppBishops.length >= 2 && ownBishops.length < 2,
            both: ownBishops.length >= 2 && oppBishops.length >= 2
        },
        ocb,
        kingSafety: {
            ownCastled: ownKingInfo.castled,
            oppCastled: oppKingInfo.castled,
            ownCastleSide: ownKingInfo.side,
            oppCastleSide: oppKingInfo.side,
            ownKingSq: ownKingInfo.kingSq,
            oppKingSq: oppKingInfo.kingSq,
            ownUncastledCenter: ownKingInfo.uncastledCenter,
            oppUncastledCenter: oppKingInfo.uncastledCenter,
            sameSideCastled,
            ownShieldIntact: ownKingInfo.shieldIntact,
            oppShieldIntact: oppKingInfo.shieldIntact
        },
        developmentLead: {
            ownDeveloped: ownDev,
            oppDeveloped: oppDev,
            diff: ownDev - oppDev
        },
        openFiles,
        halfOpenFiles,
        phase
    };
}

// ---------------------------------------------------------------------------
// Prophylaxis Analyzer (Exported)
// ---------------------------------------------------------------------------

function diagonalEndpoints(f, r, df, dr) {
    let f1 = f, r1 = r;
    while(f1 - df >= 0 && f1 - df <= 7 && r1 - dr >= 0 && r1 - dr <= 7) { f1 -= df; r1 -= dr; }
    let f2 = f, r2 = r;
    while(f2 + df >= 0 && f2 + df <= 7 && r2 + dr >= 0 && r2 + dr <= 7) { f2 += df; r2 += dr; }
    const sq1 = frToSq(f1, r1);
    const sq2 = frToSq(f2, r2);
    return f1 <= f2 ? `${sq1}-${sq2}` : `${sq2}-${sq1}`;
}

function findKingDiagonalPin(state, kingColor) {
    const k = state.kings[kingColor];
    if(!k) return null;
    const opp = otherColor(kingColor);
    for(const [df, dr] of BISHOP_DIRS) {
        let f = k.f + df;
        let r = k.r + dr;
        let blockers = [];
        let slider = null;
        while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
            const cell = state.grid[(r << 3) | f];
            if(cell) {
                if(cell.color === opp && (cell.type === 'b' || cell.type === 'q')) {
                    slider = cell;
                    break;
                }
                blockers.push(cell);
                if(blockers.length > 2) break;
            }
            f += df;
            r += dr;
        }
        if(slider && blockers.length <= 1) {
            return {
                slider,
                blocker: blockers[0] || null,
                diagonal: diagonalEndpoints(k.f, k.r, df, dr),
                df,
                dr
            };
        }
    }
    return null;
}

function isOnSameDiagonal(sq1, sq2) {
    const [f1, r1] = sqToFR(sq1);
    const [f2, r2] = sqToFR(sq2);
    return Math.abs(f1 - f2) === Math.abs(r1 - r2) && sq1 !== sq2;
}

function countBetweenOnDiagonal(grid, sq1, sq2) {
    const [f1, r1] = sqToFR(sq1);
    const [f2, r2] = sqToFR(sq2);
    const df = f2 - f1;
    const dr = r2 - r1;
    if(Math.abs(df) !== Math.abs(dr) || df === 0) return 99;
    const stepF = Math.sign(df);
    const stepR = Math.sign(dr);
    let f = f1 + stepF;
    let r = r1 + stepR;
    let count = 0;
    while(f !== f2 || r !== r2) {
        if(grid[(r << 3) | f]) count++;
        f += stepF;
        r += stepR;
    }
    return count;
}

function isLongDiagonalPair(sq1, sq2) {
    const [f1, r1] = sqToFR(sq1);
    const [f2, r2] = sqToFR(sq2);
    return (f1 === r1 && f2 === r2) || ((f1 + r1 === 7) && (f2 + r2 === 7));
}

function findSteppedOffDiagonalSlider(state, cand, opp) {
    const enemySliders = [...state.byType[opp].b, ...state.byType[opp].q];
    for(const es of enemySliders) {
        if(isOnSameDiagonal(es.sq, cand.from) && !isOnSameDiagonal(es.sq, cand.to)) {
            return {
                slider: es,
                isLongDiag: isLongDiagonalPair(es.sq, cand.from)
            };
        }
    }
    return null;
}

function sanitizeEloJargon(text, eloBand) {
    if(!text || typeof text !== 'string') return text || '';
    const band = normalizeEloBand(eloBand);
    let out = text;
    if(band === '0-600' || band === '600-1000') {
        out = out
            .replace(/\bcreate(?:s|d)?\s+luft\s*\(([^)]+)\)/gi, (_, inner) => `creates breathing room (${inner})`)
            .replace(/\bcreate\s+luft\b/gi, 'create breathing room (an escape square)')
            .replace(/\bcreates\s+luft\b/gi, 'creates breathing room (an escape square)')
            .replace(/\bluft\b/gi, 'breathing room (an escape square)')
            .replace(/\bprophylaxis\b/gi, 'stopping their threat first')
            .replace(/\bprophylactic\b/gi, 'preventive')
            .replace(/\bzwischenzug\b/gi, 'in-between forcing move');
    }
    if(band === '0-600') {
        out = out
            .replace(/\bpermanent\s+([a-h][1-8])\s+outpost\b/gi, 'safe forward square on $1')
            .replace(/\bcentral\s+outposts\b/gi, 'strong central squares')
            .replace(/\boutposts\b/gi, 'safe forward squares')
            .replace(/\boutpost\b/gi, 'safe forward square');
    }
    return out;
}

function sliderPinsFromSquare(grid, sliderColor, sliderType, sqF, sqR) {
    const opp = otherColor(sliderColor);
    const dirs = sliderType === 'b' ? BISHOP_DIRS : sliderType === 'r' ? ROOK_DIRS : QUEEN_DIRS;
    for(const [df, dr] of dirs) {
        let f = sqF + df;
        let r = sqR + dr;
        let front = null;
        let back = null;
        while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
            const cell = grid[(r << 3) | f];
            if(cell) {
                if(!front) front = cell;
                else { back = cell; break; }
            }
            f += df;
            r += dr;
        }
        if(front && back && front.color === opp && back.color === opp && !isBogusFilePawnPin(grid, sqF, front, back)) {
            const absolute = back.type === 'k';
            const relative = !absolute && SEE_VALUES[back.type] > SEE_VALUES[front.type]
                && (SEE_VALUES[back.type] > SEE_VALUES[sliderType] || getAttackersOnGrid(grid, back.f, back.r, opp).length === 0);
            if(absolute || relative) {
                return { pinned: front, target: back, absolute };
            }
        }
    }
    return null;
}

function attacksPieceFromSquare(grid, pieceType, pieceColor, fromF, fromR, target) {
    const df = target.f - fromF;
    const dr = target.r - fromR;
    if(pieceType === 'p') {
        const dir = pieceColor === 'w' ? 1 : -1;
        return dr === dir && Math.abs(df) === 1;
    }
    if(pieceType === 'n') {
        return (Math.abs(df) === 1 && Math.abs(dr) === 2) || (Math.abs(df) === 2 && Math.abs(dr) === 1);
    }
    if(pieceType === 'b' || pieceType === 'r' || pieceType === 'q') {
        const isDiag = Math.abs(df) === Math.abs(dr) && df !== 0;
        const isOrtho = (df === 0 || dr === 0) && (df !== 0 || dr !== 0);
        if(pieceType === 'b' && !isDiag) return false;
        if(pieceType === 'r' && !isOrtho) return false;
        if(pieceType === 'q' && !isDiag && !isOrtho) return false;
        const stepF = Math.sign(df);
        const stepR = Math.sign(dr);
        let f = fromF + stepF;
        let r = fromR + stepR;
        while(f !== target.f || r !== target.r) {
            if(grid[(r << 3) | f]) return false;
            f += stepF;
            r += stepR;
        }
        return true;
    }
    return false;
}

function classifyOpponentThreat(flippedState, move, ownColor, fromFlippedTop = false, pinsBefore = null) {
    const oppColor = otherColor(ownColor);
    // Strict color-polarity guard: threat MUST belong to opponent (never invert own move into opponent threat!)
    if(!move || move.color !== oppColor || flippedState.turn !== oppColor) return null;
    const [fromF, fromR] = sqToFR(move.from);
    const [toF, toR] = sqToFR(move.to);
    const seeBefore = computeStaticExchangeEval(flippedState, move.from, move.to, move.promotion).score;

    // 1. Immediate back-rank / checkmate threat
    if(move.san.endsWith('#')) {
        return {
            kind: 'mate_threat',
            move,
            san: move.san,
            seeBefore,
            score: 120,
            fromFlippedTop
        };
    }

    // Hard SEE guard: every non-mate opponent threat MUST have SEE >= 0,
    // EXCEPT an explicit Stockfish flipped-turn pawn break supported by >= 2 defenders (e.g. Sicilian b5 supported by a6+Nc6, not hanging free to pawns).
    const oppDefsForBreak = (fromFlippedTop && move.piece === 'p' && !move.captured)
        ? getAttackersOnGrid(flippedState.grid, toF, toR, oppColor).filter(a => a.sq !== move.from).length
        : 0;
    const ownPawnAtksForBreak = (fromFlippedTop && move.piece === 'p' && !move.captured)
        ? getAttackersOnGrid(flippedState.grid, toF, toR, ownColor).filter(a => a.type === 'p').length
        : 0;
    const isDefendedFlippedPawnBreak = Boolean(
        fromFlippedTop && move.piece === 'p' && !move.captured
        && oppDefsForBreak >= 1
        && oppDefsForBreak >= ownPawnAtksForBreak
    );
    if(seeBefore < 0 && !isDefendedFlippedPawnBreak) return null;

    // Fast lightweight 64-cell grid simulation (avoids chess.js move/undo overhead!)
    const fromIdx = frToIdx(fromF, fromR);
    const toIdx = frToIdx(toF, toR);
    const simGrid = flippedState.grid.slice();
    simGrid[fromIdx] = null;
    simGrid[toIdx] = { type: move.promotion || move.piece, color: oppColor, sq: move.to, f: toF, r: toR, idx: toIdx };

    // 2. Tactical capture (e.g., Qxb2 grabbing pawn and hitting rook on a1)
    if(move.captured && seeBefore >= 0) {
        let secondaryTarget = null;
        for(const p of flippedState.pieces[ownColor]) {
            if(p.sq === move.to || p.type === 'p' || p.type === 'k') continue;
            if(SEE_VALUES[p.type] >= 300 && attacksPieceFromSquare(simGrid, move.piece, oppColor, toF, toR, p)) {
                if(!secondaryTarget || SEE_VALUES[p.type] > SEE_VALUES[secondaryTarget.type]) {
                    secondaryTarget = p;
                }
            }
        }
        return {
            kind: 'capture_threat',
            move,
            san: move.san,
            capturedType: move.captured,
            capturedSq: move.to,
            secondaryTarget,
            seeBefore,
            score: 95 + (secondaryTarget ? 15 : 0) + (fromFlippedTop ? 15 : 0),
            fromFlippedTop
        };
    }

    // 3. New pin created (e.g. Bg4 pinning Nf3 to Qd1, Bb4 pinning Nc3 to Ke1)
    if((move.piece === 'b' || move.piece === 'r' || move.piece === 'q') && seeBefore >= 0) {
        const newPin = sliderPinsFromSquare(simGrid, oppColor, move.piece, toF, toR);
        if(newPin && (!pinsBefore || !pinsBefore.some(pb => pb.pinned.sq === newPin.pinned.sq && pb.target.sq === newPin.target.sq))) {
            return {
                kind: 'pin_threat',
                move,
                san: move.san,
                pinnedPiece: newPin.pinned,
                pinTarget: newPin.target,
                seeBefore,
                score: 92 + (fromFlippedTop ? 18 : 0),
                fromFlippedTop
            };
        }
    }

    // 4. Piece-hunting jump (e.g. Nb4 hunting strong Bd3, Ng4 hitting Be3/f2, Na5 hitting Bc4)
    if((move.piece === 'n' || move.piece === 'b') && seeBefore >= 0) {
        let bestHunted = null;
        for(const p of flippedState.pieces[ownColor]) {
            if(p.type !== 'b' && p.type !== 'q' && p.type !== 'r') continue;
            if(attacksPieceFromSquare(simGrid, move.piece, oppColor, toF, toR, p)
                && !attacksPieceFromSquare(flippedState.grid, move.piece, oppColor, fromF, fromR, p)) {
                if(!bestHunted || SEE_VALUES[p.type] > SEE_VALUES[bestHunted.type]) {
                    bestHunted = p;
                }
            }
        }
        if(bestHunted) {
            return {
                kind: 'piece_hunt',
                move,
                san: move.san,
                targetPiece: bestHunted,
                seeBefore,
                score: 88 + (fromFlippedTop ? 18 : 0),
                fromFlippedTop
            };
        }
    }

    // 5. Space-grabbing or liberating pawn break (e.g. b5, f5, d5, e5, c5)
    // HARD GUARD: Never hallucinate a blunder pawn push (e.g. b5 allowing free axb5) as a threat!
    if(move.piece === 'p' && !move.captured && (seeBefore >= 0 || isDefendedFlippedPawnBreak)) {
        const rankFromOpp = oppColor === 'w' ? toR + 1 : 8 - toR;
        const attacksOwnPawnOrPiece = flippedState.pieces[ownColor].some(p =>
            p.type !== 'k' && attacksPieceFromSquare(simGrid, 'p', oppColor, toF, toR, p)
        );
        if((rankFromOpp >= 4 && (attacksOwnPawnOrPiece || fromFlippedTop || (toF >= 1 && toF <= 6))) || (rankFromOpp >= 5)) {
            return {
                kind: 'pawn_break',
                move,
                san: move.san,
                sector: sectorNameFromFile(toF),
                attacksTarget: attacksOwnPawnOrPiece,
                seeBefore,
                isDefendedFlippedPawnBreak,
                score: 82 + (attacksOwnPawnOrPiece ? 8 : 0) + (fromFlippedTop ? 20 : 0),
                fromFlippedTop
            };
        }
    }

    // 6. Any explicit top move supplied by Stockfish on the flipped turn (must not hang material outright)
    if(fromFlippedTop && seeBefore >= 0) {
        return {
            kind: 'engine_threat',
            move,
            san: move.san,
            seeBefore,
            score: 84,
            fromFlippedTop: true
        };
    }

    return null;
}

export function analyzeProphylaxis({
    fen,
    candidateSan = '',
    flippedTurnTopMoves = [],
    afterCandidateTopMoves = [],
    playerColor = '',
    question = '',
    eloBand = '1000-1300',
    _chess = null,
    _state = null,
    _legalMoves = null
} = {}) {
    if(!fen || !candidateSan) return null;
    let chess = _chess;
    if(!chess) {
        chess = new Chess();
        if(!chess.load(fen)) return null;
    }

    const state = _state || buildBoardState(chess);
    const own = playerColor === 'w' || playerColor === 'b' ? playerColor : state.turn;
    if(state.turn !== own) return null;

    const legalMoves = _legalMoves || chess.moves({ verbose: true });
    const cand = findLegalMove(legalMoves, candidateSan);
    if(!cand) return null;

    // Prophylaxis explains quiet preventive moves (not checks, captures, or promotions)
    if(cand.captured || cand.promotion || cand.san.includes('+') || cand.san.includes('#')) {
        return null;
    }
    // Skip castling unless explicitly asked why castle prevents a specific threat
    if(cand.san === 'O-O' || cand.san === 'O-O-O') {
        return null;
    }

    const opp = otherColor(own);
    const oppName = sideName(opp);
    const band = normalizeEloBand(eloBand);
    const plainBeginner = band === '0-600';
    const isDeveloping = band === '0-600' || band === '600-1000';

    // Simulate candidateSan in place using move()/undo() to avoid redundant Chess allocation
    chess.move(cand);
    const afterState = buildBoardState(chess);

    // Special Geometric Prophylaxis 1: King stepping off enemy slider's pin diagonal (e.g. Kh8 off Bc4 a2-g8!)
    if(cand.piece === 'k') {
        const pinBefore = findKingDiagonalPin(state, own);
        const pinAfter = findKingDiagonalPin(afterState, own);
        if(pinBefore && (!pinAfter || pinAfter.slider.sq !== pinBefore.slider.sq)) {
            chess.undo();
            // Check if stepping off unpins a friendly pawn push (like f5 after Kh8)
            let unlocksPush = '';
            if(pinBefore.blocker && pinBefore.blocker.color === own && pinBefore.blocker.type === 'p') {
                const p = pinBefore.blocker;
                const dir = own === 'w' ? 1 : -1;
                const push2 = frToSq(p.f, p.r + dir * 2);
                const push1 = frToSq(p.f, p.r + dir);
                const ownBackR = own === 'w' ? 1 : 6;
                if(p.r === ownBackR && !afterState.grid[frToIdx(p.f, p.r + dir)] && !afterState.grid[frToIdx(p.f, p.r + dir * 2)]) {
                    unlocksPush = push2;
                } else if(!afterState.grid[frToIdx(p.f, p.r + dir)]) {
                    unlocksPush = push1;
                }
            }
            // Check if opponent has a piece move adding pressure onto the pinned square on the flipped turn (e.g. Ng5 eyeing pinned f7)
            let pileOnSan = '';
            let pileOnFrom = '';
            let pileOnTo = '';
            let pileOnFallback = null;
            if(pinBefore.blocker && pinBefore.blocker.color === own) {
                const flippedForKing = tryCreateFlippedChess(state);
                if(flippedForKing) {
                    const flippedKState = buildBoardState(flippedForKing);
                    const targetP = pinBefore.blocker;
                    const alreadyAtks = new Set(getAttackersOnGrid(flippedKState.grid, targetP.f, targetP.r, opp).map(a => a.sq));
                    for(const fm of flippedForKing.moves({ verbose: true })) {
                        if(fm.captured || fm.piece === 'p' || fm.piece === 'k') continue;
                        if(alreadyAtks.has(fm.from)) continue;
                        const [ff, fr] = sqToFR(fm.from);
                        const [tf, tr] = sqToFR(fm.to);
                        const simG = flippedKState.grid.slice();
                        simG[frToIdx(ff, fr)] = null;
                        simG[frToIdx(tf, tr)] = { type: fm.piece, color: opp, sq: fm.to, f: tf, r: tr, idx: frToIdx(tf, tr) };
                        if(attacksPieceFromSquare(simG, fm.piece, opp, tf, tr, targetP)) {
                            const ownPawnAtksOnTo = getAttackersOnGrid(flippedKState.grid, tf, tr, own).filter(a => a.type === 'p').length;
                            const oppDefsOnTo = getAttackersOnGrid(flippedKState.grid, tf, tr, opp).length;
                            if(ownPawnAtksOnTo === 0 || oppDefsOnTo >= 1) {
                                pileOnSan = fm.san;
                                pileOnFrom = fm.from;
                                pileOnTo = fm.to;
                                break;
                            }
                        }
                    }
                    void pileOnFallback;
                }
            }
            const sliderName = PIECE_NAMES[pinBefore.slider.type];
            const pileOnClause = pileOnSan ? ` — taking the sting out of follow-up pressure like ${pileOnSan} on ${pinBefore.blocker.sq}` : '';
            const explanation = `Playing ${cand.san} steps your king off their ${sliderName}'s ${pinBefore.diagonal} pin diagonal${pileOnClause}${unlocksPush ? ` so you can safely push ${unlocksPush} next` : ''}.`;
            const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'prophylaxis' });
            return {
                candidateSan: cand.san,
                threatKind: 'king_diagonal_unpin',
                preventedThreatSan: pileOnSan || pinBefore.slider.sq,
                preventedSummary: pileOnSan ? `${oppName}'s ${pileOnSan} piling onto ${pinBefore.blocker.sq}` : `${sliderName} pin on the ${pinBefore.diagonal} diagonal`,
                explanation: sanitizeEloJargon(explanation, band),
                habit: sanitizeEloJargon(guidance.habit, band),
                socraticCue: sanitizeEloJargon(
                    `Once your king steps safely to ${cand.to}, how do you expect ${oppName} to respond — and how will you follow up?`,
                    band
                ),
                squares: cleanSquares([cand.from, cand.to, pinBefore.slider.sq, pinBefore.blocker?.sq, unlocksPush, pileOnFrom, pileOnTo]),
                sans: cleanSans([cand.san, unlocksPush, pileOnSan]),
                motifs: ['prophylaxis', 'pin', 'king_safety']
            };
        }
    }

    const afterOppMoves = chess.moves({ verbose: true });
    chess.undo();

    // Build flipped-turn board to scan what opponent would play if it were their turn right now
    const flippedChess = tryCreateFlippedChess(state);
    if(!flippedChess || flippedChess.turn() !== opp) return null;
    const flippedState = buildBoardState(flippedChess);
    const flippedMoves = flippedChess.moves({ verbose: true }).filter(m => m.color === opp);
    const pinsBefore = findPins(flippedState, opp);

    // Gather candidate opponent threats: flippedTurnTopMoves first, then geometric threats
    const threatCandidates = [];
    const seenThreatKey = new Set();

    const addThreatCandidate = (move, fromFlippedTop) => {
        if(!move || move.color !== opp) return;
        const key = `${move.from}${move.to}${move.promotion || ''}`;
        if(seenThreatKey.has(key)) return;
        seenThreatKey.add(key);
        const classified = classifyOpponentThreat(flippedState, move, own, fromFlippedTop, pinsBefore);
        if(classified) threatCandidates.push(classified);
    };

    const hasExplicitFlipped = Array.isArray(flippedTurnTopMoves) && flippedTurnTopMoves.length > 0;
    for(const tm of (flippedTurnTopMoves || []).slice(0, 4)) {
        const m = resolveMoveFromEntry(flippedMoves, tm);
        if(m) addThreatCandidate(m, true);
    }

    // Geometric scan on flipped turn: always include immediate mates AND direct capture/piece-hunt threats targeting squares newly controlled by cand;
    // scan full tactical set when no explicit flippedTurnTopMoves
    for(const m of flippedMoves) {
        if(m.san.endsWith('#')) {
            addThreatCandidate(m, false);
        } else if(!hasExplicitFlipped && (
            (m.captured && (m.piece === 'q' || m.piece === 'b' || m.piece === 'n' || m.piece === 'r'))
            || m.piece === 'b'
            || m.piece === 'n'
            || (m.piece === 'p' && !m.captured && (opp === 'w' ? Number(m.to[1]) >= 4 : Number(m.to[1]) <= 5))
        )) {
            addThreatCandidate(m, false);
        } else if(hasExplicitFlipped && (
            (m.captured && (m.piece === 'q' || m.piece === 'b' || m.piece === 'n' || m.piece === 'r'))
            || m.piece === 'n'
            || m.piece === 'b'
        )) {
            const [mToF, mToR] = sqToFR(m.to);
            if(getAttackersOnGrid(afterState.grid, mToF, mToR, own).some(a => a.sq === cand.to)) {
                addThreatCandidate(m, false);
            }
        }
    }

    if(!threatCandidates.length) return null;

    const afterOppMoveMap = new Map();
    for(const am of afterOppMoves) {
        afterOppMoveMap.set(`${am.from}${am.to}${am.promotion || ''}`, am);
    }

    const afterTopMap = new Map();
    for(const am of (afterCandidateTopMoves || [])) {
        const tok = candidateTokensFromEntry(am)[0] || '';
        const key = stripSanAnnotations(tok);
        if(key) afterTopMap.set(key, am);
    }

    const evaluateCandidates = candidates => {
        let best = null;
        for(const threat of candidates) {
            const tm = threat.move;
            const matchingAfter = afterOppMoveMap.get(`${tm.from}${tm.to}${tm.promotion || ''}`) || null;

            let preventedReason = null;
            let preventionStrength = 0;

            // Check A: Threat became completely illegal (e.g., Bf5 occupies f5 so f5 is illegal!)
            if(!matchingAfter) {
                preventedReason = 'illegal';
                preventionStrength = 40;
            } else {
                // Check B: Mate threat is no longer mate (e.g. h3 creates luft!)
                if(threat.kind === 'mate_threat' && !matchingAfter.san.endsWith('#')) {
                    preventedReason = 'mate_stopped';
                    preventionStrength = 55;
                }

                // Check C: Threat now loses material via SEE (e.g. h3 refutes Bg4, a3 refutes Nb4, Rb1 refutes Qxb2!)
                const candControlsTarget = getAttackersOnGrid(afterState.grid, sqToFR(tm.to)[0], sqToFR(tm.to)[1], own)
                    .some(a => a.sq === cand.to);
                if(!preventedReason && (candControlsTarget || threat.kind === 'capture_threat')) {
                    const seeAfter = computeStaticExchangeEval(afterState, matchingAfter.from, matchingAfter.to, matchingAfter.promotion).score;
                    const seeDrop = threat.seeBefore - seeAfter;
                    if(seeAfter <= -80 && seeDrop >= 100) {
                        preventedReason = 'loses_material';
                        preventionStrength = 38 + (candControlsTarget ? 10 : 0);
                    }
                }

                // Check D: Pin threat no longer pins (e.g. Be2 unpins f3/d1 or king stepped away)
                if(!preventedReason && threat.kind === 'pin_threat') {
                    const [tmFromF, tmFromR] = sqToFR(tm.from);
                    const [tmToF, tmToR] = sqToFR(tm.to);
                    const postGrid = afterState.grid.slice();
                    postGrid[frToIdx(tmFromF, tmFromR)] = null;
                    postGrid[frToIdx(tmToF, tmToR)] = { type: tm.piece, color: opp, sq: tm.to, f: tmToF, r: tmToR };
                    const stillPinned = sliderPinsFromSquare(postGrid, opp, tm.piece, tmToF, tmToR);
                    if(!stillPinned || stillPinned.pinned.sq !== threat.pinnedPiece.sq) {
                        preventedReason = 'pin_broken';
                        preventionStrength = 34;
                    }
                }

                // Check E: Piece hunt target moved safely away
                if(!preventedReason && threat.kind === 'piece_hunt' && cand.from === threat.targetPiece.sq) {
                    preventedReason = 'target_evaded';
                    preventionStrength = 25;
                }

                // Check F: Engine flipped-turn top move disappeared / deterred by newly added square control
                if(!preventedReason && threat.fromFlippedTop && candControlsTarget) {
                    const controlledBefore = getAttackersOnGrid(state.grid, sqToFR(tm.to)[0], sqToFR(tm.to)[1], own)
                        .some(a => a.sq === cand.from);
                    const afterEntry = afterTopMap.get(stripSanAnnotations(tm.san));
                    if(!controlledBefore && (!afterCandidateTopMoves?.length || !afterEntry)) {
                        preventedReason = 'engine_deterred';
                        preventionStrength = 30;
                    }
                }
            }

            if(!preventedReason) continue;

            // Bonus when the candidate move directly touches/controls the threatened square or target
            const [tF, tR] = sqToFR(tm.to);
            const directlyControls = cand.to === tm.to
                || getAttackersOnGrid(afterState.grid, tF, tR, own).some(a => a.sq === cand.to);
            const isRookStepOff = cand.piece === 'r' && threat.secondaryTarget?.sq === cand.from;

            const totalScore = threat.score + preventionStrength + (directlyControls ? 14 : 0) + (isRookStepOff ? 12 : 0);
            if(!best || totalScore > best.totalScore) {
                best = { threat, preventedReason, totalScore };
            }
        }
        return best;
    };

    let bestPrevented = evaluateCandidates(threatCandidates);

    // Fallback: if explicit flippedTurnTopMoves weren't the prevented move, scan full geometric threats
    if(!bestPrevented && hasExplicitFlipped) {
        const extraCandidates = [];
        for(const m of flippedMoves) {
            if((m.captured && (m.piece === 'q' || m.piece === 'b' || m.piece === 'n' || m.piece === 'r'))
                || m.piece === 'b'
                || m.piece === 'n'
                || (m.piece === 'p' && !m.captured && (opp === 'w' ? Number(m.to[1]) >= 4 : Number(m.to[1]) <= 5))) {
                const key = `${m.from}${m.to}${m.promotion || ''}`;
                if(seenThreatKey.has(key)) continue;
                seenThreatKey.add(key);
                const classified = classifyOpponentThreat(flippedState, m, own, false, pinsBefore);
                if(classified) extraCandidates.push(classified);
            }
        }
        bestPrevented = evaluateCandidates(extraCandidates);
    }

    if(!bestPrevented) {
        // Special Geometric Prophylaxis 2: Rook/Queen stepping safely OFF an enemy bishop/queen's diagonal (e.g. Ra1->b1 off Bg7 a1-g7!)
        if(cand.piece === 'r' || cand.piece === 'q') {
            const steppedOff = findSteppedOffDiagonalSlider(state, cand, opp);
            const candSee = computeStaticExchangeEval(state, cand.from, cand.to, cand.promotion).score;
            if(steppedOff && candSee >= 0) {
                const { slider, isLongDiag } = steppedOff;
                const sliderName = PIECE_NAMES[slider.type];
                const diagLabel = `${slider.sq}-${cand.from}${isLongDiag ? ' long' : ''} diagonal`;
                const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'prophylaxis' });
                // Check if rook step-off (e.g. Rb1 / Rb8) also defends an own pawn (b2/b7) eyed by an enemy queen
                let defendedPawnSq = '';
                let eyeingQueenSq = '';
                if(cand.piece === 'r') {
                    const [cToF, cToR] = sqToFR(cand.to);
                    const ownPawnDir = own === 'w' ? 1 : -1;
                    const frontPawnR = cToR + ownPawnDir;
                    if(frontPawnR >= 0 && frontPawnR <= 7) {
                        const frontCell = afterState.grid[(frontPawnR << 3) | cToF];
                        if(frontCell && frontCell.color === own && frontCell.type === 'p') {
                            const oppQ = state.byType[opp].q.find(q =>
                                attacksPieceFromSquare(state.grid, 'q', opp, q.f, q.r, frontCell)
                                || q.f === frontCell.f
                            );
                            if(oppQ) {
                                defendedPawnSq = frontCell.sq;
                                eyeingQueenSq = oppQ.sq;
                            }
                        }
                    }
                }
                const pawnDefClause = defendedPawnSq
                    ? `defends ${defendedPawnSq} against their queen${eyeingQueenSq ? ` on ${eyeingQueenSq}` : ''} (stopping Qx${defendedPawnSq}) and `
                    : '';
                const explanation = `Playing ${cand.san} ${pawnDefClause}steps off the ${diagLabel} (out of their ${slider.sq} ${sliderName}'s diagonal x-ray) before tactics open up on that line.`;
                return {
                    candidateSan: cand.san,
                    threatKind: 'diagonal_step_off',
                    preventedReason: 'vacated_xray',
                    preventedThreatSan: defendedPawnSq ? `Qx${defendedPawnSq}` : slider.sq,
                    preventedSummary: defendedPawnSq
                        ? `${oppName}'s Qx${defendedPawnSq} and ${sliderName} x-ray on the ${diagLabel}`
                        : `${oppName}'s ${sliderName} on ${slider.sq} aiming down the ${diagLabel}`,
                    explanation: sanitizeEloJargon(explanation, band),
                    habit: sanitizeEloJargon(guidance.habit, band),
                    squares: cleanSquares([cand.from, cand.to, slider.sq, defendedPawnSq, eyeingQueenSq]),
                    sans: cleanSans([cand.san]),
                    motifs: ['prophylaxis', 'diagonal_safety']
                };
            }
        }
        return null;
    }

    const { threat, preventedReason } = bestPrevented;
    const tm = threat.move;

    // Final strict polarity & legality check: threatSan MUST be a verified legal move for opp with SEE >= 0 (unless mate or explicit well-supported Stockfish pawn break)
    // Also NEVER invert own's pawn push SAN (e.g. White's b5) into opponent's threat with the same SAN (Black's b5)!
    const samePawnSanInversion = cand.piece === 'p' && tm.piece === 'p'
        && stripSanAnnotations(cand.san).toLowerCase() === stripSanAnnotations(tm.san).toLowerCase();
    const threatVerifiedOppLegal = Boolean(
        tm && tm.color === opp
        && !samePawnSanInversion
        && flippedMoves.some(fm => fm.from === tm.from && fm.to === tm.to && fm.san === tm.san)
        && (threat.kind === 'mate_threat' || threat.seeBefore >= 0 || threat.isDefendedFlippedPawnBreak)
    );
    if(!threatVerifiedOppLegal) return null;

    // Pawn-storm hook guard: NEVER recommend pushing a wing pawn (h3/g3/a3/b3 or h6/g6/a6/b6)
    // as "prophylaxis" when the opponent is already launching a pawn storm on that same wing
    // (e.g. g5/h5 or g4/h4) — pushing h3 into a g5/h5 storm creates a HOOK! (Exempt only immediate mate_threat.)
    if(threat.kind !== 'mate_threat' && cand.piece === 'p' && !cand.captured) {
        const [candF, candToR] = sqToFR(cand.to);
        const candFromR = sqToFR(cand.from)[1];
        const isOneStepWingPush = Math.abs(candToR - candFromR) === 1
            && (candF <= 1 || candF >= 6)
            && ((own === 'w' && candToR === 2) || (own === 'b' && candToR === 5));
        if(isOneStepWingPush) {
            const wingFiles = candF >= 5 ? [5, 6, 7] : [0, 1, 2];
            const oppStormOnWing = state.byType[opp].p.filter(p => {
                if(!wingFiles.includes(p.f)) return false;
                const rankFromOpp = opp === 'w' ? p.r + 1 : 8 - p.r;
                return rankFromOpp >= 4 && Math.abs(p.f - candF) <= 1;
            });
            if(oppStormOnWing.length > 0) {
                return null;
            }
        }
    }

    const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'prophylaxis' });
    const squares = [cand.from, cand.to, tm.from, tm.to];
    let explanation = '';
    const motifs = ['prophylaxis'];

    // Shared diagonal step-off check (never claim a piece stepping OFF a diagonal is "blocking" it!)
    const steppedOffInfo = findSteppedOffDiagonalSlider(state, cand, opp);
    const buildStepOffClause = () => {
        if(!steppedOffInfo) return '';
        const { slider, isLongDiag } = steppedOffInfo;
        const sliderName = PIECE_NAMES[slider.type];
        squares.push(slider.sq);
        const diagSpan = `${slider.sq}-${cand.from}${isLongDiag ? ' long' : ''} diagonal`;
        return ` and steps off the ${diagSpan} (out of their ${slider.sq} ${sliderName}'s diagonal x-ray)`;
    };

    if(threat.kind === 'mate_threat') {
        const hasOwnPawns = state.byType[own].p.length > 0;
        motifs.push('king_safety');
        if(hasOwnPawns) motifs.push('back_rank');
        if(!hasOwnPawns) {
            explanation = `Watch out: if it were ${oppName}'s turn, ${tm.san} would be checkmate — ${cand.san} stops the checkmate threat first.`;
        } else if(isDeveloping) {
            explanation = `Watch out: if it were ${oppName}'s turn, ${tm.san} would be checkmate — ${cand.san} gives your king breathing room (an escape square) first.`;
        } else {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would deliver checkmate — ${cand.san} creates luft (an escape square) and stops the mate threat before it starts.`;
        }
    } else if(threat.kind === 'pin_threat') {
        const pinnedName = PIECE_NAMES[threat.pinnedPiece.type];
        squares.push(threat.pinnedPiece.sq, threat.pinTarget.sq);
        motifs.push('pin');
        explanation = plainBeginner
            ? `Look both ways: if it were ${oppName}'s turn, ${tm.san} would freeze your ${pinnedName} on ${threat.pinnedPiece.sq} — ${cand.san} stops that before it starts.`
            : `If it were ${oppName}'s turn right now, they'd play ${tm.san} pinning your ${pinnedName} on ${threat.pinnedPiece.sq} — playing ${cand.san} stops that idea before it starts.`;
    } else if(threat.kind === 'piece_hunt') {
        const targetName = PIECE_NAMES[threat.targetPiece.type];
        squares.push(threat.targetPiece.sq);
        explanation = `If ${oppName} got a free turn, ${tm.san} would hunt down your strong ${targetName} on ${threat.targetPiece.sq} — ${cand.san} takes away the ${tm.to} square first.`;
    } else if(threat.kind === 'capture_threat') {
        const capName = PIECE_NAMES[threat.capturedType];
        let secondaryClause = '';
        if(threat.secondaryTarget) {
            secondaryClause = ` and hit your ${PIECE_NAMES[threat.secondaryTarget.type]} on ${threat.secondaryTarget.sq}`;
            squares.push(threat.secondaryTarget.sq);
        }
        const diagClause = buildStepOffClause();
        const [capF, capR] = sqToFR(tm.to);
        const candVacatesTarget = cand.from === tm.to;
        const candDefendsTarget = !candVacatesTarget
            && getAttackersOnGrid(afterState.grid, capF, capR, own).some(a => a.sq === cand.to);
        if(candVacatesTarget) {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would grab your ${capName} on ${tm.to}${secondaryClause} — ${cand.san} moves your ${PIECE_NAMES[cand.piece]} safely away from ${tm.to}${diagClause}.`;
        } else if(candDefendsTarget) {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would grab your ${capName} on ${tm.to}${secondaryClause} — ${cand.san} defends ${tm.to}${diagClause}.`;
        } else {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would grab your ${capName} on ${tm.to}${secondaryClause} — ${cand.san} stops that threat${diagClause}.`;
        }
    } else if(threat.kind === 'pawn_break') {
        const breakDesc = threat.sector === 'kingside'
            ? 'break open your kingside'
            : threat.sector === 'queenside'
                ? 'grab queenside space'
                : 'strike in the center';
        const candStripped = stripSanAnnotations(cand.san).toLowerCase();
        if(candStripped === tm.to.toLowerCase()) {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would ${breakDesc} — pushing ${cand.san} first claims the ${tm.to} square before they can.`;
        } else {
            explanation = `If it were ${oppName}'s turn, ${tm.san} would ${breakDesc} — ${cand.san} clamps down on ${tm.to} before they can push it.`;
        }
    } else {
        const diagClause = buildStepOffClause();
        explanation = `If it were ${oppName}'s turn right now, they'd want ${tm.san} — playing ${cand.san} stops that idea before it starts${diagClause}.`;
    }

    // Check question hint if caller specifically asked about this quiet move
    void question;

    const socraticCue = threat.kind === 'mate_threat'
        ? `Once ${cand.san} stops ${tm.san}, how will you improve your pieces next while keeping your king safe?`
        : `Once ${cand.san} takes the sting out of ${tm.san}, which of your pieces will you activate next?`;

    return {
        candidateSan: cand.san,
        threatKind: threat.kind,
        preventedReason,
        preventedThreatSan: tm.san,
        preventedSummary: `${oppName}'s ${tm.san}`,
        explanation: sanitizeEloJargon(explanation, band),
        habit: sanitizeEloJargon(guidance.habit, band),
        socraticCue: sanitizeEloJargon(socraticCue, band),
        squares: cleanSquares(squares),
        sans: cleanSans([cand.san, tm.san]),
        motifs
    };
}

// ---------------------------------------------------------------------------
// Concept Builder Helper
// ---------------------------------------------------------------------------

function makeConcept({
    id,
    title,
    priority,
    explanation,
    habit,
    recommendedMove = '',
    avoidMove = '',
    squares = [],
    sans = [],
    motifs = [],
    socraticCue = ''
}) {
    return {
        id,
        title,
        priority,
        explanation,
        habit,
        recommendedMove: recommendedMove || '',
        avoidMove: avoidMove || '',
        squares: cleanSquares(squares),
        sans: cleanSans([recommendedMove, avoidMove, ...sans]),
        motifs: [...new Set(motifs.filter(Boolean))],
        socraticCue: socraticCue || ''
    };
}

const SOCRATIC_SUPPRESSED_IDS = new Set([
    'mate_in_one',
    'stalemate_trap',
    'castling_rules_myth',
    'two_rook_ladder_finish'
]);

function hasOwnCentralPawnChain(state, own) {
    if(!state || !own || !state.byType?.[own]?.p) return false;
    const centralPawns = state.byType[own].p.filter(p => p.f >= 2 && p.f <= 5);
    if(centralPawns.length < 2) return false;
    for(let i = 0; i < centralPawns.length; i++) {
        for(let j = i + 1; j < centralPawns.length; j++) {
            if(Math.abs(centralPawns[i].f - centralPawns[j].f) === 1
                && Math.abs(centralPawns[i].r - centralPawns[j].r) === 1) {
                return true;
            }
        }
    }
    return false;
}

function buildSocraticCue(concept, {
    eloBand = '1000-1300',
    suppressSocratic = false,
    state = null,
    own = '',
    resolvedBest = null,
    resolvedAsked = null
} = {}) {
    if(!concept || suppressSocratic || SOCRATIC_SUPPRESSED_IDS.has(concept.id)) return '';
    if(concept.socraticCue) return sanitizeEloJargon(concept.socraticCue, eloBand);
    const band = normalizeEloBand(eloBand);
    const lowElo = band === '0-600' || band === '600-1000';
    const id = concept.id || '';
    const bestIsCapture = Boolean(resolvedBest?.captured);
    const isRecapturePosition = Boolean(
        id === 'zwischenzug_in_between'
        && (resolvedAsked?.captured || (concept.avoidMove && concept.avoidMove.includes('x')))
    );
    const hasCentralChain = hasOwnCentralPawnChain(state, own);
    const hasOwnRooks = Boolean(state && own && state.byType?.[own]?.r?.length > 0);
    const hasOwnPawns = Boolean(state && own && state.byType?.[own]?.p?.length > 0);
    const ownNonKingCount = state && own
        ? (state.pieces?.[own]?.length || 0) - (state.kings?.[own] ? 1 : 0)
        : -1;
    const totalNonKingNonPawn = state
        ? [...(state.pieces?.w || []), ...(state.pieces?.b || [])].filter(p => p.type !== 'k' && p.type !== 'p').length
        : 99;
    const playerNonKingNonPawn = state && own
        ? (state.pieces?.[own] || []).filter(p => p.type !== 'k' && p.type !== 'p').length
        : 99;
    const isEndgameBoard = Boolean(state && (totalNonKingNonPawn <= 6 || playerNonKingNonPawn <= 2));
    const isForcingMateConcept = Boolean(
        (concept.motifs || []).includes('checkmate')
        || /\b(?:checkmate|mate\s+in\s+\d+)\b/i.test(concept.title || '')
    );
    let cue = '';

    if(id === 'plain_english_prophylaxis' || id === 'fear_of_ghosts_active_piece' || id === 'back_rank_mate_threat') {
        cue = lowElo
            ? 'After this move, which of your pieces will you improve next once their threat is covered?'
            : 'Once this move handles their idea, what opponent reply do you expect — and what is your follow-up?';
    } else if(isRecapturePosition) {
        cue = lowElo
            ? 'Quick check before recapturing next time: do you have a forcing check or bigger threat first?'
            : 'Quick check: before an automatic recapture, is there an in-between check or higher-value target they must answer first?';
    } else if(id === 'zwischenzug_in_between' || id === 'discovered_check_tactic' || id === 'check_fork_tactic'
        || id === 'pile_on_pinned_piece' || id === 'bad_pin_capture_along_ray' || id === 'center_fork_trick'
        || id === 'danger_levels_counterthreat' || id === 'dark_square_weaknesses_mate'
        || id === 'removing_defender_deflection_attraction' || id === 'underpromotion_tactic') {
        cue = lowElo
            ? 'After they answer your forcing move, which piece or square do you go after next?'
            : 'After their forced reply, which follow-up move keeps the initiative or seals the win?';
    } else if(id === 'trade_point_math' || id === 'queen_vs_two_pieces_trade_math' || id === 'bad_trade_active_vs_asleep'
        || id === 'cheapest_attacker_first' || id === 'good_vs_bad_bishop' || id === 'bad_bishop_vs_good_knight'
        || id === 'tall_pawn_bad_bishop_vs_knight' || id === 'trade_bad_bishop_for_good_piece' || id === 'six_not_equal_six_trade'
        || id === 'bishop_pair_strategy' || id === 'dont_lock_center_with_bishop_pair'
        || id === 'opposite_colored_bishops' || id === 'space_advantage_avoid_trades'
        || id === 'up_material_trade_pieces_not_pawns' || id === 'positional_exchange_sacrifice') {
        if(bestIsCapture) {
            cue = lowElo
                ? 'After they recapture, which of your remaining pieces jumps into the best square next?'
                : 'After they recapture, which follow-up move activates your remaining pieces fastest?';
        } else {
            cue = lowElo
                ? 'After this move, which of your pieces is ready to improve onto a stronger square next?'
                : 'After this move, how will your opponent try to challenge your best piece — and how do you reply?';
        }
    } else if(id === 'philidor_defense' || id === 'lucena_bridge' || id === 'queen_vs_7th_rank_cf_pawn'
        || id === 'rule_of_the_square' || id === 'kp_opposition' || id === 'rook_behind_passed_pawn'
        || id === 'outside_passed_pawn_decoy' || id === 'perpetual_check_resource'
        || id === 'lone_king_kr_box_mate' || id === 'lone_king_kq_teamwork_mate' || id === 'ladder_mate_rook_safety') {
        if(id === 'rule_of_the_square') {
            cue = (ownNonKingCount === 0 || !hasOwnPawns)
                ? 'Once your king steps inside the square, how do you stop their pawn from promoting?'
                : 'Once your passed pawn pushes forward, how do you keep their king outside the square until promotion?';
        } else if(ownNonKingCount === 0) {
            cue = '';
        } else if(!hasOwnPawns) {
            cue = 'After this step, which remaining escape squares do you need to take away from their king next?';
        } else if(hasOwnRooks) {
            cue = 'After your rook takes its post, which square does your king head for next?';
        } else {
            cue = 'After your move, where will their king try to step next — and which square does your king claim in response?';
        }
    } else if(id === 'opening_castle_safety' || id === 'ignore_fake_threat_castle' || id === 'opening_early_queen_raid' || id === 'opening_dont_move_twice'
        || id === 'opening_tempo_punishment' || id === 'counter_flank_attack_in_center'
        || id === 'castling_into_pawn_storm' || id === 'scholars_mate_defense' || id === 'development_lead_open_center'
        || id === 'stop_pointless_check_myth' || id === 'poisoned_pawn_vs_development' || id === 'keep_uncastled_king_trapped') {
        cue = lowElo
            ? 'After this move, which undeveloped knight or bishop is next to join the game?'
            : 'After this move, how do you expect them to develop — and which piece do you bring out next?';
    } else if(id === 'attacked_piece_rescue_plan') {
        cue = 'Once your piece lands safely, how do you expect them to follow up — and which teammate joins next?';
    } else if(id === 'wrong_side_of_board_pawn_chain' || id === 'pawn_chain_base_break' || id === 'opening_central_support'
        || id === 'pawn_push_permanent_hole' || id === 'iqp_strategy' || id === 'backward_pawn_blockade'
        || id === 'minority_attack' || id === 'keep_tension_against_cramped' || id === 'cramped_pawn_break'
        || id === 'permanent_knight_outpost' || id === 'alekhines_gun_backward_pawn' || id === 'open_file_for_rooks_trade'
        || id === 'weak_color_complex_battery') {
        if(hasCentralChain && id === 'wrong_side_of_board_pawn_chain') {
            cue = hasOwnRooks
                ? 'Once your pieces shift where your central pawn chain points, which enemy weakness will your rooks target next?'
                : 'Once your pieces shift where your central pawn chain points, which enemy square becomes your next target?';
        } else {
            cue = lowElo
                ? 'After this move, which enemy square or pawn becomes your next target?'
                : 'After this move, how can your opponent try to fight back — and which piece supports your next step?';
        }
    } else if(id === 'check_escape_filter') {
        cue = lowElo
            ? 'Once you step out of check, which of your pieces needs to catch up next?'
            : '';
    } else if(isEndgameBoard) {
        cue = '';
    } else {
        cue = lowElo
            ? 'After this move, which of your pieces is doing the least work and needs a better square next?'
            : 'After this move, which square opens up for your least active piece on the next turn?';
    }
    return sanitizeEloJargon(cue, band);
}

// ---------------------------------------------------------------------------
// Main Analyzer: analyzeStrategicConcepts
// ---------------------------------------------------------------------------

export function analyzeStrategicConcepts({
    fen,
    beforeFen = '',
    playerColor = '',
    eloBand = '1000-1300',
    question = '',
    askedMoveSan = '',
    askedMoveEval = null,
    bestMove = null,
    topMoves = [],
    flippedTurnTopMoves = [],
    playedMove = null,
    timeLeftSec = null,
    clockSec = null,
    timeTrouble = false
} = {}) {
    const emptyResult = {
        primaryConcept: null,
        concepts: [],
        prophylaxis: null,
        imbalances: null
    };
    if(!fen || typeof fen !== 'string') return emptyResult;

    const chess = new Chess();
    if(!chess.load(fen)) return emptyResult;

    const state = buildBoardState(chess);
    const own = playerColor === 'w' || playerColor === 'b' ? playerColor : state.turn;
    const opp = otherColor(own);
    const band = normalizeEloBand(eloBand);
    const isBeginner = band === '0-600';
    const isDeveloping = band === '0-600' || band === '600-1000';

    const imbalances = analyzeImbalances(state, own);
    const legalMoves = chess.moves({ verbose: true });
    const concepts = [];

    // Resolve bestMove and askedMove against verified legal moves (supports san, uci, pvSan[0], pv[0], pvUci[0])
    const resolvedBest = resolveMoveFromEntry(legalMoves, bestMove)
        || resolveMoveFromEntry(legalMoves, topMoves?.[0])
        || null;
    const resolvedAsked = findLegalMove(legalMoves, askedMoveSan)
        || extractAskedMoveFromQuestion(question, legalMoves, resolvedBest)
        || null;

    const bestSan = resolvedBest?.san || '';
    const askedSan = resolvedAsked?.san || '';
    const _pvFromBest = extractPvSans(fen, bestMove);
    const bestPvSans = _pvFromBest.length ? _pvFromBest : extractPvSans(fen, topMoves?.[0]);
    const bestCp = typeof bestMove?.cp === 'number' ? bestMove.cp
        : typeof bestMove?.scoreCp === 'number' ? bestMove.scoreCp
            : typeof bestMove?.score?.cp === 'number' ? bestMove.score.cp
                : typeof topMoves?.[0]?.cp === 'number' ? topMoves[0].cp
                    : typeof topMoves?.[0]?.scoreCp === 'number' ? topMoves[0].scoreCp
                        : typeof topMoves?.[0]?.score?.cp === 'number' ? topMoves[0].score.cp : null;
    const bestMate = typeof bestMove?.mate === 'number' ? bestMove.mate
        : typeof bestMove?.mateIn === 'number' ? bestMove.mateIn
            : typeof bestMove?.score?.mate === 'number' ? bestMove.score.mate
                : typeof topMoves?.[0]?.mate === 'number' ? topMoves[0].mate
                    : typeof topMoves?.[0]?.mateIn === 'number' ? topMoves[0].mateIn
                        : typeof topMoves?.[0]?.score?.mate === 'number' ? topMoves[0].score.mate : null;

    // Own currently hanging/attacked valuable pieces (for Danger Levels)
    const ownAttackedPieces = [];
    for(const p of state.pieces[own]) {
        if(p.type === 'k' || p.type === 'p') continue;
        const oppAtks = getAttackersOnGrid(state.grid, p.f, p.r, opp);
        if(!oppAtks.length) continue;
        const ownDefs = getAttackersOnGrid(state.grid, p.f, p.r, own);
        const cheaperAttacker = oppAtks.some(a => SEE_VALUES[a.type] < SEE_VALUES[p.type]);
        if(ownDefs.length === 0 || cheaperAttacker) {
            ownAttackedPieces.push({ piece: p, attackers: oppAtks, undefended: ownDefs.length === 0 });
        }
    }
    ownAttackedPieces.sort((a, b) => SEE_VALUES[b.piece.type] - SEE_VALUES[a.piece.type]);

    // =========================================================================
    // 1. STALEMATE TRAP DETECTOR (Priority 100-102)
    // =========================================================================
    if(resolvedAsked) {
        chess.move(resolvedAsked);
        const isStalemate = chess.in_stalemate();
        chess.undo();
        if(isStalemate) {
            const safeAlt = (resolvedBest && resolvedBest.san !== askedSan) ? resolvedBest.san : '';
            const isUnderpromoStalemateEscape = Boolean(resolvedAsked.promotion === 'q' && resolvedBest?.promotion && resolvedBest.promotion !== 'q');
            const habit = BEGINNER_ANALOGIES.stalemate_safe_box.habit;
            concepts.push(makeConcept({
                id: 'stalemate_trap',
                title: 'Stalemate Trap',
                priority: isUnderpromoStalemateEscape ? 100 : 102,
                explanation: `Watch out — ${askedSan} is stalemate! Their king isn't in check and has zero legal moves, so it's an instant draw.${safeAlt ? ` Play ${safeAlt} instead to keep winning.` : ''}`,
                habit,
                recommendedMove: safeAlt,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, state.kings[opp]?.sq, resolvedBest?.to],
                sans: [askedSan, safeAlt],
                motifs: ['stalemate']
            }));
        }
    } else if(chess.in_stalemate() && playedMove?.san) {
        concepts.push(makeConcept({
            id: 'stalemate_trap',
            title: 'Accidental Stalemate',
            priority: 102,
            explanation: `Watch out — ${playedMove.san} resulted in stalemate! Their king isn't in check and has zero legal moves, turning the game into an instant draw.`,
            habit: BEGINNER_ANALOGIES.stalemate_safe_box.habit,
            avoidMove: playedMove.san,
            squares: [playedMove.from, playedMove.to, state.kings[opp]?.sq],
            sans: [playedMove.san],
            motifs: ['stalemate']
        }));
    }

    // =========================================================================
    // 2. MATE-IN-1 / FORCED MATE & DANGER LEVELS (Priority 99-101)
    // =========================================================================
    const oppIsLoneKing = state.pieces[opp].length === 1 && Boolean(state.kings[opp]);
    const mateInOneMove = (resolvedBest && resolvedBest.san.endsWith('#'))
        ? resolvedBest
        : (legalMoves.find(m => m.san.endsWith('#')) || null);
    const isLoneKingBasicMateEndgame = oppIsLoneKing && (
        (state.byType[own].r.length >= 2 && state.byType[own].q.length === 0)
        || (state.byType[own].r.length === 1 && state.byType[own].q.length === 0 && state.byType[own].b.length === 0 && state.byType[own].n.length === 0 && state.byType[own].p.length === 0)
        || (state.byType[own].q.length === 1 && state.byType[own].r.length === 0 && state.byType[own].b.length === 0 && state.byType[own].n.length === 0 && state.byType[own].p.length === 0)
    );
    const matingMove = mateInOneMove || (!isLoneKingBasicMateEndgame && bestMate && bestMate > 0 && bestMate <= 3 ? resolvedBest : null);

    if(matingMove) {
        const oppKing = state.kings[opp];
        const oppBackR = opp === 'w' ? 0 : 7;
        const oppShieldR = opp === 'w' ? 1 : 6;
        const [toF, toR] = sqToFR(matingMove.to);

        // Classify geometric mate type
        let mateFlavor = '';
        const motifs = ['checkmate'];
        if(oppKing && oppKing.r === oppBackR && (matingMove.piece === 'r' || matingMove.piece === 'q') && toR === oppBackR) {
            let blockedByOwnPawns = 0;
            for(let df = -1; df <= 1; df++) {
                const f = oppKing.f + df;
                if(f >= 0 && f <= 7) {
                    const blocker = state.grid[(oppShieldR << 3) | f];
                    if(blocker && blocker.color === opp && blocker.type === 'p') blockedByOwnPawns++;
                }
            }
            if(blockedByOwnPawns >= 2) {
                mateFlavor = 'back-rank checkmate';
                motifs.push('back_rank');
            }
        }
        if(!mateFlavor && matingMove.piece === 'q' && oppKing && chebyshev(toF, toR, oppKing.f, oppKing.r) === 1) {
            const supporters = getAttackersOnGrid(state.grid, toF, toR, own).filter(a => a.sq !== matingMove.from);
            const helper = supporters.find(a => a.type === 'b' || a.type === 'r' || a.type === 'n' || a.type === 'p');
            if(helper) {
                mateFlavor = `queen-and-${PIECE_NAMES[helper.type]} battery checkmate`;
                motifs.push('battery');
            }
        }
        if(!mateFlavor && matingMove.piece === 'n' && mateInOneMove) {
            mateFlavor = 'knight checkmate';
            motifs.push('smothered_mate');
        }

        const isImmediate = Boolean(mateInOneMove);
        const mateCountText = isImmediate ? 'checkmate on the spot' : `forced checkmate in ${bestMate}`;

        // Danger Levels check: own valuable piece is hanging/attacked AND matingMove ignores saving it!
        const ignoredAttacked = ownAttackedPieces.find(entry =>
            entry.piece.sq !== matingMove.from
            && !entry.attackers.some(a => a.sq === matingMove.to)
        );
        const askedSavesAttacked = Boolean(
            ignoredAttacked && resolvedAsked
            && (resolvedAsked.from === ignoredAttacked.piece.sq || resolvedAsked.to === ignoredAttacked.attackers[0]?.sq)
        );
        const questionMentionsSave = /\b(?:save|retreat|attacked|hanging|under attack|protect|lose my|move my)\b/i.test(question || '');

        if(ignoredAttacked) {
            const atkPiece = ignoredAttacked.piece;
            const dlGuidance = getPedagogyGuidance({ eloBand: band, motif: 'danger-levels', conceptFamily: 'defense' });
            concepts.push(makeConcept({
                id: 'danger_levels_counterthreat',
                title: 'Danger Levels: Checkmate Outranks Saving a Piece',
                priority: (askedSavesAttacked || questionMentionsSave || !isImmediate) ? 101 : 99,
                explanation: `Forget saving your attacked ${PIECE_NAMES[atkPiece.type]} on ${atkPiece.sq} — you have a bigger danger level: ${matingMove.san} forces ${isImmediate ? 'checkmate right now' : `checkmate in ${bestMate}`}!`,
                habit: dlGuidance.habit,
                recommendedMove: matingMove.san,
                avoidMove: askedSavesAttacked ? askedSan : '',
                squares: [atkPiece.sq, matingMove.from, matingMove.to, oppKing?.sq],
                sans: [matingMove.san, askedSavesAttacked ? askedSan : ''],
                motifs: ['danger_levels', ...motifs]
            }));
        }

        const mateGuidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'tactics' });
        const mateExplanation = ignoredAttacked
            ? `Forget saving your attacked ${PIECE_NAMES[ignoredAttacked.piece.type]} on ${ignoredAttacked.piece.sq} — you have a bigger danger level: ${matingMove.san} delivers ${mateFlavor || mateCountText}!`
            : isImmediate
                ? `${matingMove.san} is ${mateFlavor || 'checkmate in one'}! ${oppKing ? `Their king on ${oppKing.sq} has zero escape squares.` : ''}`.trim()
                : `${matingMove.san} starts a ${mateCountText}${mateFlavor ? ` (${mateFlavor})` : ''}! Keep every check forcing so their king cannot escape.`;

        concepts.push(makeConcept({
            id: 'mate_in_one',
            title: isImmediate ? (mateFlavor ? `Mate in 1 (${mateFlavor})` : 'Checkmate in One') : `Forced Mate in ${bestMate}`,
            priority: 100,
            explanation: mateExplanation,
            habit: mateGuidance.habit,
            recommendedMove: matingMove.san,
            avoidMove: (askedSan && askedSan !== matingMove.san) ? askedSan : '',
            squares: [matingMove.from, matingMove.to, oppKing?.sq],
            sans: [matingMove.san],
            motifs
        }));
    }

    // =========================================================================
    // 2B. COLOR-COMPLEX WEAKNESSES MATE (Q+B infiltrating holes around king, Priority 94-101)
    // =========================================================================
    if(resolvedBest && !mateInOneMove && state.byType[own].q.length >= 1 && state.byType[own].b.length >= 1 && state.kings[opp]) {
        const oppKing = state.kings[opp];
        const oppBackR = opp === 'w' ? 0 : 7;
        const oppShieldR = opp === 'w' ? 1 : 6;
        const kingInCornerWing = Math.abs(oppKing.r - oppBackR) <= 1 && (oppKing.f >= 5 || oppKing.f <= 2);
        const [bToF, bToR] = sqToFR(resolvedBest.to);
        const targetColor = squareColorFR(bToF, bToR);
        const ownMatchingBishop = state.byType[own].b.find(b => squareColorFR(b.f, b.r) === targetColor);
        const oppHasMatchingBishop = state.byType[opp].b.some(b => squareColorFR(b.f, b.r) === targetColor);

        if(kingInCornerWing && ownMatchingBishop && !oppHasMatchingBishop
            && (resolvedBest.piece === 'q' || resolvedBest.piece === 'b')
            && chebyshev(bToF, bToR, oppKing.f, oppKing.r) <= 2) {
            // Check if the king's pawn shield has been pushed / weakened leaving color-complex holes
            const wingFiles = oppKing.f >= 5 ? [5, 6, 7] : [0, 1, 2];
            const shieldPawnsOnHome = wingFiles.filter(f => {
                const cell = state.grid[(oppShieldR << 3) | f];
                return cell && cell.color === opp && cell.type === 'p';
            }).length;
            const hasForcedMate = Boolean(bestMate && bestMate >= 2 && bestMate <= 4);
            // Also verify mate-in-2/3 geometrically when mate score isn't passed (e.g. Qf6+ or Qf6 threatening Qg7# with Bh6)
            const pvShowsMate = bestPvSans.some(s => s.endsWith('#'));
            let geomMatingNet = false;
            if(!hasForcedMate && !pvShowsMate && (bestCp == null || bestCp >= 350)) {
                chess.move(resolvedBest);
                const oppReplies = chess.moves({ verbose: true });
                if(oppReplies.length > 0 && oppReplies.length <= 6) {
                    // Check if EVERY opponent reply allows mate-in-1 on the next turn
                    geomMatingNet = oppReplies.every(rep => {
                        chess.move(rep);
                        const hasMateReply = chess.moves({ verbose: true }).some(m => m.san.endsWith('#'));
                        chess.undo();
                        return hasMateReply;
                    });
                }
                chess.undo();
            }

            if(shieldPawnsOnHome <= 2 && (hasForcedMate || pvShowsMate || geomMatingNet || (bestCp != null && bestCp >= 450))) {
                const ownPvMoves = bestPvSans.filter((_, idx) => idx % 2 === 0);
                // If PV didn't include the follow-up mating square, infer partner bishop/queen mate sq if clear
                const mateSeqSans = ownPvMoves.length >= 2 ? ownPvMoves : [bestSan];
                const seqText = mateSeqSans.length >= 2
                    ? `the forcing sequence ${mateSeqSans.join(' → ')}`
                    : `${bestSan} invading the weak ${targetColor} squares`;
                const colorLabel = `${targetColor}-square`;
                const mateLabel = hasForcedMate ? `mate in ${bestMate}` : 'a decisive mating net';
                concepts.push(makeConcept({
                    id: 'dark_square_weaknesses_mate',
                    title: `${targetColor === 'dark' ? 'Dark' : 'Light'}-Square Weaknesses Around the King`,
                    priority: (hasForcedMate || pvShowsMate || geomMatingNet) ? 101 : 96,
                    explanation: `Their king has fatal ${colorLabel} holes with no ${targetColor}-squared bishop left to defend them — combine your queen and bishop with ${seqText} to force ${mateLabel}!`,
                    habit: 'When an opponent weakens the squares of one color around their castled king and lacks that bishop, invade those holes with your queen and matching bishop.',
                    recommendedMove: bestSan,
                    squares: [resolvedBest.from, resolvedBest.to, ownMatchingBishop.sq, oppKing.sq],
                    sans: mateSeqSans,
                    motifs: ['color_complex', 'weak_squares', 'checkmate', 'battery']
                }));
            }
        }
    }

    // =========================================================================
    // 2C. DISCOVERED CHECK TACTIC (Priority 95)
    // =========================================================================
    if(resolvedBest && !mateInOneMove && (resolvedBest.san.includes('+') || resolvedBest.san.includes('#')) && state.kings[opp]) {
        chess.move(resolvedBest);
        const postDisc = buildBoardState(chess);
        chess.undo();

        const oppKingPost = postDisc.kings[opp];
        if(oppKingPost) {
            const checkersPost = getAttackersOnGrid(postDisc.grid, oppKingPost.f, oppKingPost.r, own);
            const uncoveredSlider = checkersPost.find(c => c.sq !== resolvedBest.to && (c.type === 'b' || c.type === 'r' || c.type === 'q'));
            if(uncoveredSlider) {
                const isDoubleCheck = checkersPost.length >= 2;
                const [toF, toR] = sqToFR(resolvedBest.to);
                // Find the highest-value enemy piece attacked by the moving piece from its new square!
                let wonTarget = null;
                for(const ep of postDisc.pieces[opp]) {
                    if(ep.type === 'k' || ep.type === 'p') continue;
                    if(!attacksPieceFromSquare(postDisc.grid, resolvedBest.piece, own, toF, toR, ep)) continue;
                    const epDefenders = getAttackersOnGrid(postDisc.grid, ep.f, ep.r, opp).length;
                    const isGoodTarget = epDefenders === 0
                        || SEE_VALUES[ep.type] > SEE_VALUES[resolvedBest.piece]
                        || ep.type === 'q';
                    if(isGoodTarget && (!wonTarget || SEE_VALUES[ep.type] > SEE_VALUES[wonTarget.type])) {
                        wonTarget = ep;
                    }
                }

                const moverName = PIECE_NAMES[resolvedBest.piece];
                const sliderName = PIECE_NAMES[uncoveredSlider.type];
                const followUpSan = bestPvSans[2] || '';
                let explanation = '';
                if(wonTarget) {
                    const targetName = PIECE_NAMES[wonTarget.type];
                    const defCount = getAttackersOnGrid(postDisc.grid, wonTarget.f, wonTarget.r, opp).length;
                    const targetLabel = defCount === 0 ? `undefended ${targetName} on ${wonTarget.sq}` : `${targetName} on ${wonTarget.sq}`;
                    explanation = `Play ${bestSan}! Moving your ${moverName} unleashes a ${isDoubleCheck ? 'double' : 'discovered'} check from your ${sliderName} on ${uncoveredSlider.sq} against their king on ${oppKingPost.sq}, while simultaneously attacking their ${targetLabel} — because they must answer the check, you win their ${targetName} next move${followUpSan ? ` (${followUpSan})` : ''}!`;
                } else if(resolvedBest.captured) {
                    explanation = `Play ${bestSan}! Capturing on ${resolvedBest.to} unleashes a ${isDoubleCheck ? 'double' : 'discovered'} check from your ${sliderName} on ${uncoveredSlider.sq} against their king on ${oppKingPost.sq}, winning the ${PIECE_NAMES[resolvedBest.captured]} with tempo!`;
                } else if(isDoubleCheck || (bestCp != null && bestCp >= 150)) {
                    explanation = `Play ${bestSan}! Moving your ${moverName} unleashes a ${isDoubleCheck ? 'double check (forcing their king to move!)' : `discovered check from your ${sliderName} on ${uncoveredSlider.sq}`} while your ${moverName} lands actively on ${resolvedBest.to}.`;
                }

                if(explanation) {
                    const discGuidance = getPedagogyGuidance({ eloBand: band, motif: 'discovered-attack', conceptFamily: 'tactics' });
                    concepts.push(makeConcept({
                        id: 'discovered_check_tactic',
                        title: isDoubleCheck ? 'Double Check Tactic' : 'Discovered Check Winning Material',
                        priority: 95,
                        explanation,
                        habit: discGuidance.habit,
                        recommendedMove: bestSan,
                        avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                        squares: [resolvedBest.from, resolvedBest.to, uncoveredSlider.sq, oppKingPost.sq, wonTarget?.sq],
                        sans: [bestSan, followUpSan],
                        motifs: ['discovered_check', 'discovered_attack', ...(isDoubleCheck ? ['double_check'] : [])]
                    }));
                }
            } else if(checkersPost.some(c => c.sq === resolvedBest.to)) {
                // 2C2. Direct Queen/Knight/Piece Check-Fork (e.g. Qa4+, Nxc7+, Nc5+)
                const [toF, toR] = sqToFR(resolvedBest.to);
                const bestSeeFork = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to, resolvedBest.promotion).score;
                const moveIsSafeOrWinning = bestSeeFork >= -50 || (bestCp != null && bestCp >= 100);
                if(moveIsSafeOrWinning) {
                    let forkTarget = null;
                    for(const ep of postDisc.pieces[opp]) {
                        if(ep.type === 'k' || ep.type === 'p') continue;
                        if(!attacksPieceFromSquare(postDisc.grid, resolvedBest.promotion || resolvedBest.piece, own, toF, toR, ep)) continue;
                        const epDefenders = getAttackersOnGrid(postDisc.grid, ep.f, ep.r, opp).length;
                        const worthWinning = epDefenders === 0
                            || SEE_VALUES[ep.type] > SEE_VALUES[resolvedBest.promotion || resolvedBest.piece]
                            || ((resolvedBest.promotion || resolvedBest.piece) === 'n' && (ep.type === 'r' || ep.type === 'q'));
                        if(worthWinning && (!forkTarget || SEE_VALUES[ep.type] > SEE_VALUES[forkTarget.type])) {
                            forkTarget = ep;
                        }
                    }
                    if(forkTarget && !resolvedBest.promotion) {
                        const targetDef = getAttackersOnGrid(postDisc.grid, forkTarget.f, forkTarget.r, opp).length;
                        const targetLabel = `${targetDef === 0 ? 'undefended ' : ''}${PIECE_NAMES[forkTarget.type]} on ${forkTarget.sq}`;
                        const forkGuidance = getPedagogyGuidance({ eloBand: band, motif: 'fork', conceptFamily: 'tactics' });
                        concepts.push(makeConcept({
                            id: 'check_fork_tactic',
                            title: 'Check-Fork Winning Material',
                            priority: 95,
                            explanation: `${bestSan} is a forcing check-fork! Checking their king on ${oppKingPost.sq} forces them to respond while simultaneously attacking their ${targetLabel}.`,
                            habit: forkGuidance.habit,
                            recommendedMove: bestSan,
                            avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                            squares: [resolvedBest.from, resolvedBest.to, oppKingPost.sq, forkTarget.sq],
                            sans: [bestSan],
                            motifs: ['fork', 'double_attack', 'check']
                        }));
                    }
                }
            }
        }
    }

    // =========================================================================
    // 2C3. UNDERPROMOTION TACTIC (=N check/fork, or =R/=B avoiding stalemate/mate) (Priority 102)
    // =========================================================================
    let underpromoMove = (resolvedBest && resolvedBest.promotion && resolvedBest.promotion !== 'q'
        && (!mateInOneMove || (mateInOneMove.promotion && mateInOneMove.promotion !== 'q')))
        ? resolvedBest
        : null;
    // General fallback: if no underpromotion was supplied (or bestMove wasn't supplied / naively suggested =Q),
    // detect whenever a legal =Q promotion causes stalemate or allows immediate opponent checkmate while an underpromotion avoids it!
    if(!underpromoMove && (!resolvedBest || resolvedBest.promotion === 'q')) {
        const qCands = [];
        if(resolvedAsked && resolvedAsked.promotion === 'q') qCands.push(resolvedAsked);
        for(const lm of legalMoves) {
            if(lm.promotion === 'q' && !qCands.some(c => c.san === lm.san)) qCands.push(lm);
        }
        for(const qc of qCands) {
            chess.move(qc);
            const qStale = chess.in_stalemate();
            const qAllowsMate = !qStale && chess.moves({ verbose: true }).some(m => m.san.endsWith('#'));
            chess.undo();
            if(qStale || qAllowsMate) {
                const altPromos = legalMoves.filter(m => m.from === qc.from && m.to === qc.to && m.promotion && m.promotion !== 'q');
                for(const ap of altPromos) {
                    chess.move(ap);
                    const apStale = chess.in_stalemate();
                    const apAllowsMate = !apStale && chess.moves({ verbose: true }).some(m => m.san.endsWith('#'));
                    chess.undo();
                    if(!apStale && !apAllowsMate) {
                        underpromoMove = ap;
                        if(ap.promotion === 'n' && ap.san.includes('+')) break;
                    }
                }
                if(underpromoMove) break;
            }
        }
    }

    if(underpromoMove) {
        const uSan = underpromoMove.san;
        const promoPiece = underpromoMove.promotion;
        const promoName = PIECE_NAMES[promoPiece] || 'piece';
        chess.move(underpromoMove);
        const postPromo = buildBoardState(chess);
        const givesCheck = chess.in_check() || uSan.includes('+') || uSan.includes('#');
        chess.undo();

        // Simulate =Q on the same square to run 1-ply stalemate + mate-in-1 check for opp!
        const qPromo = legalMoves.find(m => m.from === underpromoMove.from && m.to === underpromoMove.to && m.promotion === 'q') || null;
        let qPromoCausesStalemate = false;
        let oppMateAfterQ = null;
        let qPromoGivesCheck = false;
        if(qPromo) {
            chess.move(qPromo);
            qPromoCausesStalemate = chess.in_stalemate();
            qPromoGivesCheck = chess.in_check();
            if(!qPromoCausesStalemate) {
                const oppRepliesAfterQ = chess.moves({ verbose: true });
                oppMateAfterQ = oppRepliesAfterQ.find(m => m.san.endsWith('#')) || null;
            }
            chess.undo();
        }
        const qPromoTopEntry = qPromo ? (topMoves || []).find(tm => {
            const m = resolveMoveFromEntry(legalMoves, tm);
            return m && m.san === qPromo.san;
        }) : null;
        const qPromoTopCp = typeof qPromoTopEntry?.cp === 'number' ? qPromoTopEntry.cp
            : typeof qPromoTopEntry?.scoreCp === 'number' ? qPromoTopEntry.scoreCp
                : typeof qPromoTopEntry?.score?.cp === 'number' ? qPromoTopEntry.score.cp : null;
        const qPromoTopMate = typeof qPromoTopEntry?.mate === 'number' ? qPromoTopEntry.mate
            : typeof qPromoTopEntry?.score?.mate === 'number' ? qPromoTopEntry.score.mate : null;
        const qPromoDropsHuge = Boolean(
            oppMateAfterQ
            || (qPromoTopMate !== null && qPromoTopMate < 0)
            || (qPromo && resolvedAsked && resolvedAsked.san === qPromo.san && askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -200)
            || (bestCp !== null && qPromoTopCp !== null && (bestCp - qPromoTopCp) >= 200)
        );

        // Check if knight underpromotion forks valuable enemy piece(s) (and king if giving check)
        const promoForkTargets = [];
        if(promoPiece === 'n') {
            const [toF, toR] = sqToFR(underpromoMove.to);
            for(const ep of postPromo.pieces[opp]) {
                if(ep.type === 'k' || ep.type === 'p') continue;
                if(attacksPieceFromSquare(postPromo.grid, 'n', own, toF, toR, ep)) {
                    promoForkTargets.push(ep);
                }
            }
            promoForkTargets.sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type]);
        }
        const promoForkTarget = promoForkTargets[0] || null;

        const oppKingSq = state.kings[opp]?.sq || '';
        let explanation = '';
        if(qPromoCausesStalemate && qPromo) {
            explanation = `Promoting to a queen (${qPromo.san}) causes stalemate! Instead, underpromote to a ${promoName} with ${uSan} to avoid stalemate and keep winning.`;
        } else if(promoPiece === 'n') {
            const forkClause = (givesCheck && promoForkTarget)
                ? ` and forks their king${oppKingSq ? ` on ${oppKingSq}` : ''} and ${PIECE_NAMES[promoForkTarget.type]} on ${promoForkTarget.sq}`
                : (!givesCheck && promoForkTargets.length >= 2)
                    ? ` and forks their ${PIECE_NAMES[promoForkTargets[0].type]} on ${promoForkTargets[0].sq} and ${PIECE_NAMES[promoForkTargets[1].type]} on ${promoForkTargets[1].sq}`
                    : (promoForkTarget ? ` while attacking their ${PIECE_NAMES[promoForkTarget.type]} on ${promoForkTarget.sq}` : '');
            if(oppMateAfterQ && qPromo) {
                explanation = `Promoting to a queen (${qPromo.san}) loses immediately to ${oppMateAfterQ.san}! Instead, underpromote to a knight with ${uSan} — unlike a queen, the knight ${givesCheck ? 'gives immediate forcing check' : 'leaps straight into the tactic'}${forkClause}.`;
            } else {
                const qRefuteClause = (qPromo && (qPromoDropsHuge || !qPromoGivesCheck))
                    ? `Don't auto-queen with ${qPromo.san} — promoting to a queen isn't forcing and lets their counter-threat strike back! `
                    : (qPromo ? `Skip auto-queening with ${qPromo.san} — ` : '');
                explanation = `${qRefuteClause}Instead, underpromote to a knight with ${uSan}! Unlike a queen, the knight ${givesCheck ? 'gives immediate forcing check' : 'leaps straight into the tactic'}${forkClause}.`;
            }
        } else {
            if(oppMateAfterQ && qPromo) {
                explanation = `Promoting to a queen (${qPromo.san}) loses immediately to ${oppMateAfterQ.san}! Instead, underpromote to a ${promoName} with ${uSan} to stay in full control without handing them drawing tricks or counterplay.`;
            } else {
                const qRefuteClause = qPromo ? `Skip auto-queening with ${qPromo.san} — ` : '';
                explanation = `${qRefuteClause}Underpromote to a ${promoName} with ${uSan} to stay in full control without handing them drawing tricks or counterplay.`;
            }
        }

        const underpromoCue = givesCheck
            ? `After ${uSan} forces their king to move, which square or piece do you strike next?`
            : `After underpromoting with ${uSan}, how will you convert your winning advantage cleanly on the next turn?`;

        concepts.push(makeConcept({
            id: 'underpromotion_tactic',
            title: promoPiece === 'n' ? 'Knight Underpromotion Tactic' : 'Underpromotion to Avoid Stalemate',
            priority: 102,
            explanation,
            habit: 'Never auto-queen on autopilot — check whether a knight underpromotion gives a forcing check-fork or a rook/bishop promotion avoids stalemate or counter-mate.',
            recommendedMove: uSan,
            avoidMove: qPromo ? qPromo.san : ((askedSan && askedSan !== uSan) ? askedSan : ''),
            squares: [underpromoMove.from, underpromoMove.to, promoForkTarget?.sq, oppKingSq],
            sans: [uSan, qPromo?.san || '', oppMateAfterQ?.san || ''],
            motifs: ['underpromotion', ...(givesCheck ? ['check'] : []), ...(promoForkTarget ? ['fork'] : []), ...(qPromoCausesStalemate ? ['stalemate'] : []), ...(oppMateAfterQ ? ['refutes_queening'] : [])],
            socraticCue: underpromoCue
        }));
    }

    // =========================================================================
    // 2C4. PERPETUAL CHECK DRAW RESCUE (Down >=200/250 cp material, ~0.00 eval, repeating checks) (Priority 99)
    // =========================================================================
    if(resolvedBest && !mateInOneMove && resolvedBest.san.includes('+')
        && imbalances.material.diff <= -200
        && bestCp !== null && Math.abs(bestCp) <= 50) {
        const oppKingSq = state.kings[opp]?.sq || '';
        let pvCheckSeq = [];
        if(bestPvSans.length >= 3 && bestPvSans[2].includes('+')) {
            pvCheckSeq = bestPvSans.slice(0, 4);
        } else {
            // Simulate 3 plies to verify a follow-up check exists
            chess.move(resolvedBest);
            const oppReplies = chess.moves({ verbose: true });
            if(oppReplies.length > 0 && oppReplies.length <= 6) {
                const kingReply = oppReplies.find(r => r.piece === 'k') || oppReplies[0];
                chess.move(kingReply);
                const followCheck = chess.moves({ verbose: true }).find(m =>
                    m.san.includes('+') && m.piece === resolvedBest.piece
                );
                if(followCheck) {
                    pvCheckSeq = [bestSan, kingReply.san, followCheck.san];
                }
                chess.undo();
            }
            chess.undo();
        }
        const matLabel = Math.abs(imbalances.material.diff) >= 450 ? 'heavy material' : 'material';
        const seqClause = pvCheckSeq.length >= 3 ? ` (${pvCheckSeq.join(' → ')})` : ` starting with ${bestSan}`;
        concepts.push(makeConcept({
            id: 'perpetual_check_resource',
            title: 'Perpetual Check Draw Rescue',
            priority: 99,
            explanation: `Perpetual check draw! Even though you're down ${matLabel}, don't try to defend passively — force a draw by repeating checks${seqClause} against their exposed king${oppKingSq ? ` on ${oppKingSq}` : ''}!`,
            habit: 'When down heavy material against an exposed king, don\'t defend passively — look for forcing checks that save the game by perpetual check.',
            recommendedMove: bestSan,
            avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
            squares: [resolvedBest.from, resolvedBest.to, oppKingSq],
            sans: [bestSan, ...pvCheckSeq],
            motifs: ['perpetual_check', 'check', 'draw_resource']
        }));
    }

    // =========================================================================
    // 2C5. ATTRACTION SACRIFICE, REMOVING THE DEFENDER & DEFLECTION (Priority 98 / 101 for forced mate)
    // =========================================================================
    if(resolvedBest && !mateInOneMove && !chess.in_check()) {
        let rdaEmitted = false;
        const bestSeeRda = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to, resolvedBest.promotion).score;

        // 2C5-A. ATTRACTION SACRIFICE: check sacrifice (see < 0) + forced king capture + mate or winning check-fork!
        if(resolvedBest.san.includes('+') && bestSeeRda < 0) {
            chess.move(resolvedBest);
            const postSacState = buildBoardState(chess);
            const oppReplies = chess.moves({ verbose: true });
            const kingCap = oppReplies.find(r => r.piece === 'k' && r.to === resolvedBest.to) || null;
            // Detect any enemy non-king piece that geometrically attacks the sacrifice square
            // yet CANNOT capture because it is absolutely pinned to the enemy king!
            let pinnedCapturer = null;
            let pinnerPiece = null;
            const oppKingPost = postSacState.kings[opp];
            if(kingCap && oppKingPost) {
                const [sacF, sacR] = sqToFR(resolvedBest.to);
                const geoCapturers = getAttackersOnGrid(postSacState.grid, sacF, sacR, opp).filter(a => a.type !== 'k');
                for(const cand of geoCapturers) {
                    const canLegallyTake = oppReplies.some(r => r.from === cand.sq && r.to === resolvedBest.to);
                    if(canLegallyTake) continue;
                    const df = cand.f - oppKingPost.f;
                    const dr = cand.r - oppKingPost.r;
                    if(df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) continue;
                    const stepF = Math.sign(df);
                    const stepR = Math.sign(dr);
                    // Verify clear ray between enemy king and cand
                    let cf = oppKingPost.f + stepF;
                    let cr = oppKingPost.r + stepR;
                    let clearBetween = true;
                    while(cf !== cand.f || cr !== cand.r) {
                        if(postSacState.grid[(cr << 3) | cf]) { clearBetween = false; break; }
                        cf += stepF;
                        cr += stepR;
                    }
                    if(!clearBetween) continue;
                    // Scan beyond cand for an own pinning slider
                    let pf = cand.f + stepF;
                    let pr = cand.r + stepR;
                    while(pf >= 0 && pf <= 7 && pr >= 0 && pr <= 7) {
                        const cell = postSacState.grid[(pr << 3) | pf];
                        if(cell) {
                            const ortho = stepF === 0 || stepR === 0;
                            const validSlider = cell.color === own && (ortho ? (cell.type === 'q' || cell.type === 'r') : (cell.type === 'q' || cell.type === 'b'));
                            if(validSlider) {
                                pinnedCapturer = cand;
                                pinnerPiece = cell;
                            }
                            break;
                        }
                        pf += stepF;
                        pr += stepR;
                    }
                    if(pinnedCapturer && pinnerPiece) break;
                }
            }
            if(kingCap && (oppReplies.length === 1 || bestPvSans[1] === kingCap.san || bestMate === 2)) {
                chess.move(kingCap);
                const ply3Moves = chess.moves({ verbose: true });
                const pv3Match = bestPvSans[2] ? findLegalMove(ply3Moves, bestPvSans[2]) : null;
                const ply3Mate = (pv3Match && pv3Match.san.endsWith('#'))
                    ? pv3Match
                    : (ply3Moves.find(m => m.san.endsWith('#')) || null);

                let ply3CheckFork = null;
                let ply3ForkTarget = null;
                if(!ply3Mate) {
                    const postKingCapState = buildBoardState(chess);
                    const checkCands = pv3Match && pv3Match.san.includes('+')
                        ? [pv3Match]
                        : ply3Moves.filter(m => m.san.includes('+'));
                    for(const cm of checkCands) {
                        const cmSee = computeStaticExchangeEval(postKingCapState, cm.from, cm.to, cm.promotion).score;
                        if(cmSee < -50) continue;
                        chess.move(cm);
                        const afterCm = buildBoardState(chess);
                        chess.undo();
                        const [cf, cr] = sqToFR(cm.to);
                        const bigTarget = afterCm.pieces[opp].find(ep =>
                            ep.type !== 'k' && ep.type !== 'p'
                            && (SEE_VALUES[ep.type] >= 500 || getAttackersOnGrid(afterCm.grid, ep.f, ep.r, opp).length === 0)
                            && attacksPieceFromSquare(afterCm.grid, cm.promotion || cm.piece, own, cf, cr, ep)
                        );
                        if(bigTarget) {
                            ply3CheckFork = cm;
                            ply3ForkTarget = bigTarget;
                            break;
                        }
                    }
                }
                chess.undo();

                // Verify if there are other legal replies besides kingCap, they also fail (or PV explicitly takes kingCap)
                let allRepliesAllowMate = oppReplies.length === 1;
                if(ply3Mate && !allRepliesAllowMate && bestPvSans[1] !== kingCap.san && oppReplies.length <= 5) {
                    allRepliesAllowMate = oppReplies.every(r => {
                        chess.move(r);
                        const hasM = chess.moves({ verbose: true }).some(m => m.san.endsWith('#'));
                        chess.undo();
                        return hasM;
                    });
                }

                chess.undo();

                if((ply3Mate && (allRepliesAllowMate || bestPvSans[1] === kingCap.san || bestMate === 2)) || (ply3CheckFork && ply3ForkTarget)) {
                    rdaEmitted = true;
                    const sacName = PIECE_NAMES[resolvedBest.piece];
                    const forcedPhrase = oppReplies.length === 1
                        ? `forces ${kingCap.san} because their king has no other legal square`
                        : `lures their king onto ${resolvedBest.to} with ${kingCap.san}`;
                    const payoffPhrase = ply3Mate
                        ? `and then ${ply3Mate.san} delivers checkmate!`
                        : `walking right into the winning fork ${ply3CheckFork.san} winning their ${PIECE_NAMES[ply3ForkTarget.type]} on ${ply3ForkTarget.sq}!`;
                    const finishSan = ply3Mate ? ply3Mate.san : ply3CheckFork.san;
                    const attractionExplanation = (pinnedCapturer && pinnerPiece && oppKingPost)
                        ? `Attraction sacrifice! Play ${bestSan} — their ${PIECE_NAMES[pinnedCapturer.type]} on ${pinnedCapturer.sq} is pinned to their king on ${oppKingPost.sq} by your ${PIECE_NAMES[pinnerPiece.type]} on ${pinnerPiece.sq} and cannot capture, so ${kingCap.san} is forced ${ply3Mate ? `before ${ply3Mate.san} delivers checkmate!` : `walking right into ${ply3CheckFork.san} winning their ${PIECE_NAMES[ply3ForkTarget.type]} on ${ply3ForkTarget.sq}!`}`
                        : `Attraction sacrifice! Play ${bestSan} — sacrificing your ${sacName} ${forcedPhrase}, pulling their king into the trap, ${payoffPhrase}`;
                    concepts.push(makeConcept({
                        id: 'removing_defender_deflection_attraction',
                        title: 'Attraction Sacrifice',
                        priority: ply3Mate ? (pinnedCapturer ? 102 : 101) : 98,
                        explanation: attractionExplanation,
                        habit: 'Look for forcing check sacrifices that pull the enemy king onto a fatal square where checkmate or a winning fork follows.',
                        recommendedMove: bestSan,
                        avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                        squares: [resolvedBest.from, resolvedBest.to, ply3Mate?.to || ply3CheckFork?.to, ply3ForkTarget?.sq, pinnedCapturer?.sq, pinnerPiece?.sq, oppKingPost?.sq],
                        sans: [bestSan, kingCap.san, finishSan],
                        motifs: ['attraction_sacrifice', 'sacrifice', ...(pinnedCapturer ? ['pin'] : []), ply3Mate ? 'checkmate' : 'fork'],
                        socraticCue: oppReplies.length > 1
                            ? `What if their king sidesteps instead of taking with ${kingCap.san} — how would you finish the attack?`
                            : `Next time you spot a forcing check sacrifice, what follow-up move should you verify before playing it?`
                    }));
                }
            } else {
                chess.undo();
            }
        }

        // 2C5-B & 2C5-C. REMOVING THE DEFENDER & DEFLECTION / OVERLOADED DEFENDER (Single shared move/undo!)
        const rdaEvalStrong = (bestPvSans.length >= 3 && (bestPvSans[2].endsWith('#') || bestPvSans[2].includes('x')))
            || bestCp === null || bestCp >= 200 || (bestMate !== null && bestMate > 0);
        if(!rdaEmitted && rdaEvalStrong) {
            chess.move(resolvedBest);
            const postBest = buildBoardState(chess);
            const [bToF, bToR] = sqToFR(resolvedBest.to);
            let cachedOppReplies = null;
            const getOppReplies = () => {
                if(!cachedOppReplies) cachedOppReplies = chess.moves({ verbose: true });
                return cachedOppReplies;
            };

            // 2C5-B1: Non-capture move attacking/kicking a key enemy defender (e.g. g5 kicking Nf6 guarding h7!)
            if(!resolvedBest.captured) {
                const attackedDefs = postBest.pieces[opp]
                    .filter(ep => ep.type !== 'k' && ep.type !== 'p'
                        && attacksPieceFromSquare(postBest.grid, resolvedBest.piece, own, bToF, bToR, ep)
                        && (SEE_VALUES[resolvedBest.piece] < SEE_VALUES[ep.type] || getAttackersOnGrid(postBest.grid, ep.f, ep.r, opp).length === 0))
                    .sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type]);

                if(attackedDefs.length > 0) {
                    const oppReplies = getOppReplies();
                    for(const defPiece of attackedDefs) {
                        // If the defender can simply trade evenly/favorably for our attacking piece on resolvedBest.to,
                        // it does NOT have to retreat passively (true deflection/overload is verified separately in 2C5-C).
                        const defCanTradeEvenly = SEE_VALUES[defPiece.type] <= SEE_VALUES[resolvedBest.piece]
                            && oppReplies.some(r => r.from === defPiece.sq && r.to === resolvedBest.to);
                        if(defCanTradeEvenly) continue;

                        const pvReply = bestPvSans[1] ? findLegalMove(oppReplies, bestPvSans[1]) : null;
                        // retreatTest MUST be a true non-capturing retreat NOT landing on resolvedBest.to!
                        const defMoves = oppReplies.filter(r => r.from === defPiece.sq && r.to !== resolvedBest.to && !r.captured);
                        const retreatTest = (pvReply && pvReply.from === defPiece.sq && pvReply.to !== resolvedBest.to && !pvReply.captured)
                            ? pvReply
                            : (defMoves[0] || null);
                        if(!retreatTest) continue;

                        chess.move(retreatTest);
                        const ply3Moves = chess.moves({ verbose: true });
                        const mateOnGuarded = ply3Moves.find(m => {
                            if(!m.san.endsWith('#')) return false;
                            const [mf, mr] = sqToFR(m.to);
                            return attacksPieceFromSquare(state.grid, defPiece.type, opp, defPiece.f, defPiece.r, { f: mf, r: mr });
                        }) || null;

                        let winOnGuarded = null;
                        if(!mateOnGuarded) {
                            const postRet = buildBoardState(chess);
                            const pv3 = bestPvSans[2] ? findLegalMove(ply3Moves, bestPvSans[2]) : null;
                            const candCaps = (pv3 && pv3.captured && pv3.to !== resolvedBest.to)
                                ? [pv3]
                                : ply3Moves.filter(m => m.captured && m.to !== resolvedBest.to && SEE_VALUES[m.captured] >= 300);
                            for(const cap of candCaps) {
                                if(cap.to === resolvedBest.to) continue;
                                const [cf, cr] = sqToFR(cap.to);
                                // Verify the target on cap.to was ALREADY an enemy piece on state.grid BEFORE resolvedBest!
                                const preTarget = state.grid[frToIdx(cf, cr)];
                                if(!preTarget || preTarget.color !== opp || preTarget.type === 'k') continue;
                                if(!attacksPieceFromSquare(state.grid, defPiece.type, opp, defPiece.f, defPiece.r, { f: cf, r: cr })) continue;
                                const capSee = computeStaticExchangeEval(postRet, cap.from, cap.to, cap.promotion).score;
                                const seeBeforeRetreat = computeStaticExchangeEval(postBest, cap.from, cap.to, cap.promotion).score;
                                if(capSee >= 250 && capSee > seeBeforeRetreat + 100) {
                                    winOnGuarded = cap;
                                    break;
                                }
                            }
                        }
                        chess.undo();

                        if(mateOnGuarded || winOnGuarded) {
                            const guardedSq = mateOnGuarded ? mateOnGuarded.to : winOnGuarded.to;
                            const capDefLabel = resolvedBest.piece === 'p'
                                ? `${resolvedBest.to[0]}x${defPiece.sq}`
                                : `${resolvedBest.piece.toUpperCase()}x${defPiece.sq}`;
                            const defName = PIECE_NAMES[defPiece.type];
                            const payoffText = mateOnGuarded
                                ? `if their ${defName} moves away, ${mateOnGuarded.san} is checkmate; if they try to guard ${guardedSq}, ${capDefLabel} wins the ${defName}!`
                                : `if their ${defName} retreats, ${winOnGuarded.san} wins material on ${guardedSq}; if it stays, ${capDefLabel} wins the ${defName}!`;
                            rdaEmitted = true;
                            concepts.push(makeConcept({
                                id: 'removing_defender_deflection_attraction',
                                title: 'Removing the Defender',
                                priority: (mateOnGuarded && bestMate === 2) ? 101 : 98,
                                explanation: `Removing the defender! Play ${bestSan} to drive away their ${defName} on ${defPiece.sq}, which is the key defender of ${guardedSq} — ${payoffText}`,
                                habit: 'When one enemy piece is holding their whole position together, attack or capture that defender to break the defense open.',
                                recommendedMove: bestSan,
                                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                                squares: [resolvedBest.from, resolvedBest.to, defPiece.sq, guardedSq],
                                sans: [bestSan, mateOnGuarded?.san || winOnGuarded?.san || '', ...(bestPvSans[2] ? [bestPvSans[2]] : [])],
                                motifs: ['removing_the_defender', 'tactic', mateOnGuarded ? 'checkmate' : 'winning_material'],
                                socraticCue: `If their ${defName} on ${defPiece.sq} stays put instead of retreating, how do you follow up cleanly after winning it?`
                            }));
                            break;
                        }
                    }
                }
            } else if(resolvedBest.captured !== 'p' && bestPvSans.length >= 3) {
                // 2C5-B2: Capturing a key enemy defender directly (verified via PV ply 3!)
                const capturedPiece = state.grid[frToIdx(...sqToFR(resolvedBest.to))];
                const oppReplies = getOppReplies();
                const pv2 = findLegalMove(oppReplies, bestPvSans[1]);
                if(capturedPiece && pv2) {
                    chess.move(pv2);
                    const ply3Moves = chess.moves({ verbose: true });
                    const pv3 = findLegalMove(ply3Moves, bestPvSans[2]);
                    if(pv3) {
                        const [p3f, p3r] = sqToFR(pv3.to);
                        const capGuardedTarget = attacksPieceFromSquare(state.grid, capturedPiece.type, opp, capturedPiece.f, capturedPiece.r, { f: p3f, r: p3r });
                        const isMatePayoff = pv3.san.endsWith('#') && capGuardedTarget;
                        let isWinPayoff = false;
                        if(!isMatePayoff && pv3.captured && pv3.to !== resolvedBest.to && pv3.to !== pv2.to && SEE_VALUES[pv3.captured] >= 300 && capGuardedTarget) {
                            const preTarget = state.grid[frToIdx(p3f, p3r)];
                            if(preTarget && preTarget.color === opp && preTarget.type !== 'k') {
                                const postPv2 = buildBoardState(chess);
                                isWinPayoff = computeStaticExchangeEval(postPv2, pv3.from, pv3.to, pv3.promotion).score >= 250;
                            }
                        }
                        if(isMatePayoff || isWinPayoff) {
                            rdaEmitted = true;
                            const capName = PIECE_NAMES[capturedPiece.type];
                            concepts.push(makeConcept({
                                id: 'removing_defender_deflection_attraction',
                                title: 'Removing the Defender',
                                priority: isMatePayoff ? 101 : 98,
                                explanation: `Removing the defender! Play ${bestSan} to eliminate their ${capName} on ${capturedPiece.sq} — it was guarding ${pv3.to}, so after ${pv2.san}, ${pv3.san} ${isMatePayoff ? 'delivers checkmate!' : `wins their ${PIECE_NAMES[pv3.captured]} on ${pv3.to}!`}`,
                                habit: 'When one enemy piece is holding their defense together, capture or kick that defender first so your follow-up lands cleanly.',
                                recommendedMove: bestSan,
                                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                                squares: [resolvedBest.from, resolvedBest.to, pv3.to],
                                sans: [bestSan, pv2.san, pv3.san],
                                motifs: ['removing_the_defender', 'tactic', isMatePayoff ? 'checkmate' : 'winning_material'],
                                socraticCue: `What if they skip ${pv2.san} and try to defend ${pv3.to} another way — how do you keep your material gain?`
                            }));
                        }
                    }
                    chess.undo();
                }
            }

            // 2C5-C: DEFLECTION / OVERLOADED DEFENDER (baiting an overloaded guard off a mate square or hanging piece!)
            if(!rdaEmitted && !resolvedBest.promotion) {
                const oppCapturers = getAttackersOnGrid(postBest.grid, bToF, bToR, opp)
                    .filter(a => a.type !== 'k' && a.type !== 'p')
                    .sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type]);

                if(oppCapturers.length > 0) {
                    const oppReplies = getOppReplies();
                    const baitCost = Math.max(0, SEE_VALUES[resolvedBest.piece] - (resolvedBest.captured ? SEE_VALUES[resolvedBest.captured] : 0));
                    for(const overloaded of oppCapturers) {
                        const overloadedCap = oppReplies.find(r => r.from === overloaded.sq && r.to === resolvedBest.to);
                        if(!overloadedCap) continue;

                        chess.move(overloadedCap);
                        const ply3Moves = chess.moves({ verbose: true });
                        const ply3Mate = ply3Moves.find(m => {
                            if(!m.san.endsWith('#')) return false;
                            const [mf, mr] = sqToFR(m.to);
                            return attacksPieceFromSquare(postBest.grid, overloaded.type, opp, overloaded.f, overloaded.r, { f: mf, r: mr });
                        }) || null;

                        let ply3Win = null;
                        if(!ply3Mate) {
                            const postOverCap = buildBoardState(chess);
                            const bigCaps = ply3Moves
                                .filter(m => m.captured && m.to !== resolvedBest.to && SEE_VALUES[m.captured] >= 300)
                                .sort((a, b) => SEE_VALUES[b.captured] - SEE_VALUES[a.captured]);
                            for(const cap of bigCaps) {
                                const [cf, cr] = sqToFR(cap.to);
                                const preTarget = state.grid[frToIdx(cf, cr)];
                                if(!preTarget || preTarget.color !== opp || preTarget.type === 'k') continue;
                                if(!attacksPieceFromSquare(postBest.grid, overloaded.type, opp, overloaded.f, overloaded.r, { f: cf, r: cr })) continue;
                                const seeBeforeCap = computeStaticExchangeEval(postBest, cap.from, cap.to, cap.promotion).score;
                                const seeAfterCap = computeStaticExchangeEval(postOverCap, cap.from, cap.to, cap.promotion).score;
                                if(seeAfterCap >= 250 && seeAfterCap > seeBeforeCap + 150 && seeAfterCap >= baitCost + 150) {
                                    ply3Win = cap;
                                    break;
                                }
                            }
                        }
                        chess.undo();

                        if(ply3Mate || ply3Win) {
                            const secondaryTarget = postBest.pieces[opp]
                                .filter(ep => ep.sq !== overloaded.sq && ep.type !== 'k' && ep.type !== 'p'
                                    && attacksPieceFromSquare(postBest.grid, resolvedBest.promotion || resolvedBest.piece, own, bToF, bToR, ep))
                                .sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type])[0] || null;

                            const ovName = PIECE_NAMES[overloaded.type];
                            const guardedSq = ply3Mate ? ply3Mate.to : ply3Win.to;
                            const payoffClause = ply3Mate
                                ? `${overloadedCap.san} allows ${ply3Mate.san} checkmate!`
                                : `${overloadedCap.san} drops their ${PIECE_NAMES[ply3Win.captured]} on ${ply3Win.to} (${ply3Win.san})!`;
                            const secondClause = secondaryTarget
                                ? ` while simultaneously threatening their ${PIECE_NAMES[secondaryTarget.type]} on ${secondaryTarget.sq}`
                                : '';

                            rdaEmitted = true;
                            concepts.push(makeConcept({
                                id: 'removing_defender_deflection_attraction',
                                title: 'Deflection: Overloaded Defender',
                                priority: (ply3Mate && bestMate === 2) ? 101 : 98,
                                explanation: `Deflection! Play ${bestSan} to overload their ${ovName} on ${overloaded.sq}${secondClause} — their ${ovName} on ${overloaded.sq} is tied down guarding ${guardedSq}, so taking with ${payoffClause}`,
                                habit: 'When one enemy piece is doing two defensive jobs at once, attack or bait it with a deflection to overload it.',
                                recommendedMove: bestSan,
                                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                                squares: [resolvedBest.from, resolvedBest.to, overloaded.sq, guardedSq, secondaryTarget?.sq],
                                sans: [bestSan, overloadedCap.san, ply3Mate?.san || ply3Win?.san || ''],
                                motifs: ['deflection', 'overloaded_defender', 'tactic', ply3Mate ? 'checkmate' : 'winning_material'],
                                socraticCue: `If their ${ovName} refuses the bait on ${resolvedBest.to} and stays guarding ${guardedSq}, what is your next forcing follow-up?`
                            }));
                            break;
                        }
                    }
                }
            }

            chess.undo();
        }
    }

    // =========================================================================
    // 2D. LONE-KING BASIC CHECKMATE ENDGAMES (K+2R, K+R, K+Q vs Lone K)
    // =========================================================================
    if(oppIsLoneKing && state.kings[opp] && state.kings[own]) {
        const oppKing = state.kings[opp];
        const ownKing = state.kings[own];
        const myRooks = state.byType[own].r;
        const myQueens = state.byType[own].q;
        const myMinorsOrPawns = state.byType[own].b.length + state.byType[own].n.length + state.byType[own].p.length;

        const findMateIn2Line = move => {
            if(!move) return null;
            chess.move(move);
            const oppReplies = chess.moves({ verbose: true });
            if(!oppReplies.length || oppReplies.length > 8) {
                chess.undo();
                return null;
            }
            const branches = [];
            let allMated = true;
            for(const rep of oppReplies) {
                chess.move(rep);
                const mateReply = chess.moves({ verbose: true }).find(m => m.san.endsWith('#')) || null;
                chess.undo();
                if(!mateReply) {
                    allMated = false;
                    break;
                }
                branches.push({ oppSan: rep.san, oppTo: rep.to, mateSan: mateReply.san, mateFrom: mateReply.from, mateTo: mateReply.to, matePiece: mateReply.piece });
            }
            chess.undo();
            return allMated ? branches : null;
        };

        // 2D1. K+2R vs Lone K (Two-Rook Ladder Safety & Ladder Finish)
        if(myRooks.length >= 2 && myQueens.length === 0) {
            const r1 = myRooks[0], r2 = myRooks[1];
            let ladderSafetyFired = false;
            const forcedLadderMate2Branches = !mateInOneMove && resolvedBest
                ? findMateIn2Line(resolvedBest)
                : null;
            const hasForcedLadderMate2 = Boolean(forcedLadderMate2Branches && forcedLadderMate2Branches.length > 0);

            if(!mateInOneMove) {
                // Subcase 1: Student asks about a move (like Rf3+) that drops a rook to the enemy king (Kxe4)!
                let askedDropsRook = null;
                let diagonalTrap = false;
                if(resolvedAsked) {
                    chess.move(resolvedAsked);
                    const postLadder = buildBoardState(chess);
                    const oppReplies = chess.moves({ verbose: true });
                    chess.undo();
                    const kingCapRook = oppReplies.find(r => r.piece === 'k' && r.captured === 'r');
                    if(kingCapRook) {
                        askedDropsRook = kingCapRook;
                        const postRooks = postLadder.byType[own].r;
                        if(postRooks.length >= 2) {
                            diagonalTrap = Math.abs(postRooks[0].f - postRooks[1].f) === 1 && Math.abs(postRooks[0].r - postRooks[1].r) === 1;
                        }
                    }
                }

                // Subcase 2: One of our rooks is currently threatened by the enemy king (or near it) and bestMove slides it to the far end of the same rank/file
                const threatenedRook = myRooks.find(rk =>
                    chebyshev(rk.f, rk.r, oppKing.f, oppKing.r) === 1
                    && getAttackersOnGrid(state.grid, rk.f, rk.r, own).length === 0
                );
                const bestSlidesFar = Boolean(resolvedBest && resolvedBest.piece === 'r' && (() => {
                    const [bf, br] = sqToFR(resolvedBest.from);
                    const [tf, tr] = sqToFR(resolvedBest.to);
                    const sameLine = bf === tf || br === tr;
                    const farFromKing = chebyshev(tf, tr, oppKing.f, oppKing.r) >= 3;
                    return sameLine && farFromKing;
                })());

                if(!hasForcedLadderMate2 && (askedDropsRook || (threatenedRook && bestSlidesFar) || (bestSlidesFar && /\b(?:ladder|two\s+rooks|box\s+mate)\b/i.test(question || '')))) {
                    ladderSafetyFired = true;
                    let safeSlideSan = bestSan;
                    if(!safeSlideSan) {
                        const targetRk = threatenedRook || myRooks.find(rk => chebyshev(rk.f, rk.r, oppKing.f, oppKing.r) <= 2) || r1;
                        const safeCand = legalMoves.find(m =>
                            m.from === targetRk.sq
                            && chebyshev(...sqToFR(m.to), oppKing.f, oppKing.r) >= 3
                            && (m.to[0] === 'a' || m.to[0] === 'h' || m.to[1] === '1' || m.to[1] === '8')
                        );
                        safeSlideSan = safeCand?.san || '';
                    }

                    const explanation = askedDropsRook
                        ? `Watch out — ${askedSan} drops a rook to ${askedDropsRook.san}! ${diagonalTrap ? 'Rooks cannot defend each other diagonally — ' : 'Your rook is undefended there — '}slide your rook to the far end of the same rank or file${safeSlideSan ? ` with ${safeSlideSan}` : ''} to stay safe while keeping their king on ${oppKing.sq} cut off for the ladder mate.`
                        : `Their king on ${oppKing.sq} is closing in on your rook${threatenedRook ? ` on ${threatenedRook.sq}` : ''}, and remember rooks cannot defend each other diagonally — slide your rook to the far end of the same rank or file${safeSlideSan ? ` with ${safeSlideSan}` : ''} to stay safe and keep their king cut off for the ladder mate.`;

                    concepts.push(makeConcept({
                        id: 'ladder_mate_rook_safety',
                        title: 'Two-Rook Ladder Mate: Swing the Rook Far Away',
                        priority: askedDropsRook ? 98 : 96,
                        explanation,
                        habit: 'In a two-rook ladder mate, rooks never defend diagonally — when the enemy king approaches, slide your rook to the far end of the same rank or file to keep the king cut off.',
                        recommendedMove: safeSlideSan,
                        avoidMove: askedDropsRook ? askedSan : '',
                        squares: [r1.sq, r2.sq, oppKing.sq, resolvedBest?.to],
                        sans: [safeSlideSan, askedDropsRook ? askedSan : '', askedDropsRook?.san || ''],
                        motifs: ['ladder_mate', 'endgame', 'blunder_prevention'],
                        socraticCue: `Once your rook slides safely away to the far edge, which rank or file will your other rook take next to push their king back?`
                    }));
                }
            }

            if(mateInOneMove) {
                const guardRook = myRooks.find(rk => rk.sq !== mateInOneMove.from) || r1;
                const [mToF, mToR] = sqToFR(mateInOneMove.to);
                const guardRank = guardRook.r + 1;
                const guardFile = FILES[guardRook.f];
                const mateRank = mToR + 1;
                const mateFile = FILES[mToF];
                const matesAlongFile = mToF === oppKing.f && (mToR !== oppKing.r || Math.abs(guardRook.f - oppKing.f) === 1);
                const cutDesc = matesAlongFile
                    ? (Math.abs(guardRook.r - oppKing.r) === 1
                        ? `the ${guardFile}-file and rank ${guardRank}`
                        : `the ${guardFile}-file (from rank ${guardRank})`)
                    : `rank ${guardRank}`;
                const mateDesc = matesAlongFile
                    ? `the ${mateFile}-file (on rank ${mateRank})`
                    : `rank ${mateRank}`;
                concepts.push(makeConcept({
                    id: 'two_rook_ladder_finish',
                    title: 'Two-Rook Ladder Mate Finish',
                    priority: 101,
                    explanation: `Finish the two-rook ladder checkmate with ${mateInOneMove.san}! Your rook on ${guardRook.sq} seals off ${cutDesc} while ${mateInOneMove.san} delivers checkmate on ${mateDesc} against their king on ${oppKing.sq}.`,
                    habit: 'In a two-rook ladder mate, one rook guards the file or rank like a fence while the other rook delivers checkmate.',
                    recommendedMove: mateInOneMove.san,
                    avoidMove: (askedSan && askedSan !== mateInOneMove.san) ? askedSan : '',
                    squares: [mateInOneMove.from, mateInOneMove.to, guardRook.sq, oppKing.sq],
                    sans: [mateInOneMove.san],
                    motifs: ['ladder_mate', 'checkmate', 'endgame']
                }));
            } else if(hasForcedLadderMate2 || !ladderSafetyFired) {
                const autoMate2Rook = !resolvedBest
                    ? (legalMoves.find(m => m.piece === 'r' && !m.san.includes('+') && findMateIn2Line(m))
                        || legalMoves.find(m => m.piece === 'r' && findMateIn2Line(m)))
                    : null;
                const ladderMove = resolvedBest
                    || autoMate2Rook
                    || legalMoves.find(m => m.piece === 'r' && chebyshev(...sqToFR(m.to), oppKing.f, oppKing.r) >= 2)
                    || null;
                const recSan = ladderMove?.san || '';
                const mate2Branches = forcedLadderMate2Branches
                    || (ladderMove ? findMateIn2Line(ladderMove) : null);
                const otherRk = ladderMove && ladderMove.piece === 'r'
                    ? (myRooks.find(rk => rk.sq !== ladderMove.from) || r1)
                    : r1;
                let isEdgeFenceCutoff = false;
                let edgeLabel = 'edge';
                let fenceLabel = 'the adjacent line';
                if(ladderMove && ladderMove.piece === 'r' && !ladderMove.san.includes('+')) {
                    const [lToF, lToR] = sqToFR(ladderMove.to);
                    if(oppKing.r === 7 && lToR === 6) {
                        isEdgeFenceCutoff = true;
                        edgeLabel = 'back rank (rank 8)';
                        fenceLabel = 'the 7th rank';
                    } else if(oppKing.r === 0 && lToR === 1) {
                        isEdgeFenceCutoff = true;
                        edgeLabel = 'back rank (rank 1)';
                        fenceLabel = 'the 2nd rank';
                    } else if(oppKing.f === 0 && lToF === 1) {
                        isEdgeFenceCutoff = true;
                        edgeLabel = 'a-file edge';
                        fenceLabel = 'the b-file';
                    } else if(oppKing.f === 7 && lToF === 6) {
                        isEdgeFenceCutoff = true;
                        edgeLabel = 'h-file edge';
                        fenceLabel = 'the g-file';
                    }
                }
                let explanation = '';
                const extraSans = [];
                if(mate2Branches && mate2Branches.length > 0) {
                    const uniqueMates = [...new Set(mate2Branches.map(b => b.mateSan))];
                    for(const b of mate2Branches.slice(0, 3)) {
                        extraSans.push(b.oppSan, b.mateSan);
                    }
                    const secondRookMates = mate2Branches.every(b => b.mateFrom === otherRk.sq);
                    if(isEdgeFenceCutoff && secondRookMates) {
                        const repliesText = mate2Branches.length === 1
                            ? `forced ${mate2Branches[0].oppSan}`
                            : mate2Branches.slice(0, 3).map(b => b.oppSan).join(' or ');
                        const finishText = uniqueMates.length === 1
                            ? `your second rook on ${otherRk.sq} steps to the edge with ${uniqueMates[0]} to finish the two-rook lawnmower/ladder checkmate!`
                            : `your second rook on ${otherRk.sq} finishes the two-rook lawnmower/ladder checkmate (${mate2Branches.slice(0, 2).map(b => `${b.oppSan} → ${b.mateSan}`).join(', or ')})!`;
                        explanation = `Play ${recSan} to cut their king off on the ${edgeLabel} like a fence without wasting pointless checks! Sealing ${fenceLabel} with ${recSan} traps their king on the edge — after ${repliesText}, ${finishText}`;
                    } else if(mate2Branches.length === 1) {
                        explanation = `Finish the two-rook ladder checkmate in 2 starting with ${recSan}! Building the cutoff wall with ${recSan} forces ${mate2Branches[0].oppSan}, and then ${mate2Branches[0].mateSan} delivers checkmate on the edge!`;
                    } else if(uniqueMates.length === 1) {
                        explanation = `Finish the two-rook ladder checkmate in 2 starting with ${recSan}! Building the cutoff wall with ${recSan} traps their king on the edge — after ${mate2Branches.slice(0, 3).map(b => b.oppSan).join(' or ')}, ${uniqueMates[0]} delivers checkmate!`;
                    } else {
                        explanation = `Finish the two-rook ladder checkmate in 2 starting with ${recSan}! Building the cutoff wall with ${recSan} traps their king — ${mate2Branches.slice(0, 2).map(b => `${b.oppSan} → ${b.mateSan}`).join(', or ')} finishes the ladder checkmate!`;
                    }
                } else if(isEdgeFenceCutoff) {
                    explanation = `Play ${recSan} to cut their king off on the ${edgeLabel} like a fence without wasting pointless checks! Holding ${fenceLabel} with ${recSan} traps their king on the edge so your second rook on ${otherRk.sq} can step to the ${edgeLabel} and finish the two-rook lawnmower/ladder checkmate.`;
                } else {
                    let lineDetail = 'one rook forms a cutoff wall on the adjacent rank or file while the other rook alternates past to push their king to the edge';
                    if(ladderMove && ladderMove.piece === 'r') {
                        const [lToF, lToR] = sqToFR(ladderMove.to);
                        const otherRank = otherRk.r + 1;
                        const otherFile = FILES[otherRk.f];
                        const nextRank = lToR + 1;
                        const nextFile = FILES[lToF];
                        if(Math.abs(otherRk.r - oppKing.r) === 1 && lToR === oppKing.r) {
                            lineDetail = `your rook on ${otherRk.sq} forms a cutoff wall on rank ${otherRank} while ${recSan} drives their king off rank ${nextRank}`;
                        } else if(Math.abs(otherRk.f - oppKing.f) === 1 && lToF === oppKing.f) {
                            lineDetail = `your rook on ${otherRk.sq} forms a cutoff wall on the ${otherFile}-file (from rank ${otherRank}) while ${recSan} drives their king off the ${nextFile}-file (on rank ${nextRank})`;
                        }
                    }
                    explanation = `Use your two rooks to build a ladder wall against their king on ${oppKing.sq}${recSan ? ` starting with ${recSan}` : ''}: ${lineDetail} — keep alternating your rooks like a rolling fence until checkmate on the edge.`;
                }
                concepts.push(makeConcept({
                    id: 'two_rook_ladder_finish',
                    title: (mate2Branches || bestMate === 2) ? 'Two-Rook Ladder Mate in 2' : 'Two-Rook Ladder Mate Technique',
                    priority: (mate2Branches || bestMate === 2) ? 101 : 96,
                    explanation,
                    habit: 'In a two-rook ladder mate, one rook forms a wall cutting off the king like a fence while the second rook steps to the edge to deliver checkmate without wasting pointless checks.',
                    recommendedMove: recSan,
                    avoidMove: (askedSan && askedSan !== recSan) ? askedSan : '',
                    squares: [r1.sq, r2.sq, oppKing.sq, ladderMove?.to, ...(mate2Branches ? [mate2Branches[0].mateTo] : [])],
                    sans: [recSan, ...extraSans],
                    motifs: ['ladder_mate', 'endgame', ...((mate2Branches || bestMate === 2) ? ['checkmate'] : [])]
                }));
            }
        }

        // 2D2. K+R vs Lone K (Box Mate + King Opposition)
        if(myRooks.length === 1 && myQueens.length === 0 && myMinorsOrPawns === 0) {
            const myRook = myRooks[0];
            if(mateInOneMove) {
                concepts.push(makeConcept({
                    id: 'lone_king_kr_box_mate',
                    title: 'King & Rook Checkmate Finish',
                    priority: 101,
                    explanation: `Deliver checkmate with ${mateInOneMove.san}! Your king on ${ownKing.sq} stands directly opposite their king on ${oppKing.sq} taking away its escape squares while your rook finishes the mate along the edge.`,
                    habit: 'In king-and-rook checkmate, cut the enemy king into a smaller box with your rook, walk your king into direct opposition, and deliver mate on the edge.',
                    recommendedMove: mateInOneMove.san,
                    avoidMove: (askedSan && askedSan !== mateInOneMove.san) ? askedSan : '',
                    squares: [mateInOneMove.from, mateInOneMove.to, ownKing.sq, oppKing.sq],
                    sans: [mateInOneMove.san],
                    motifs: ['kr_mate', 'checkmate', 'endgame']
                }));
            } else {
                const isSafeKrMove = mv => {
                    chess.move(mv);
                    const stale = chess.in_stalemate();
                    const reps = stale ? [] : chess.moves({ verbose: true });
                    chess.undo();
                    return !stale && !reps.some(r => r.captured === 'r');
                };
                const resolvedBestKrMate2 = resolvedBest ? findMateIn2Line(resolvedBest) : null;
                const autoKrMate2 = !resolvedBest
                    ? (legalMoves.find(m => m.piece === 'k' && findMateIn2Line(m))
                        || legalMoves.find(m => m.piece === 'r' && !m.san.includes('+') && findMateIn2Line(m))
                        || legalMoves.find(m => findMateIn2Line(m)))
                    : null;
                let recMove = resolvedBest
                    || autoKrMate2
                    || legalMoves.find(m => m.piece === 'k' && chebyshev(...sqToFR(m.to), oppKing.f, oppKing.r) < chebyshev(ownKing.f, ownKing.r, oppKing.f, oppKing.r) && isSafeKrMove(m))
                    || legalMoves.find(m => m.piece === 'r' && !m.san.includes('+') && chebyshev(...sqToFR(m.to), oppKing.f, oppKing.r) >= 2 && isSafeKrMove(m))
                    || null;
                // Anti-contradiction: if bestMove is a rook check (and NOT mate-in-2!), see if topMoves has a winning non-checking king/box move
                if(bestMate !== 2 && !resolvedBestKrMate2 && recMove && recMove.san.includes('+') && Array.isArray(topMoves) && topMoves.length > 1) {
                    for(const tm of topMoves.slice(1, 4)) {
                        const alt = resolveMoveFromEntry(legalMoves, tm);
                        const altMate = tm?.mate ?? tm?.mateIn ?? tm?.score?.mate ?? null;
                        const altCp = tm?.cp ?? tm?.scoreCp ?? tm?.score?.cp ?? null;
                        const stillWinning = (altMate !== null && altMate > 0) || (altCp !== null && altCp >= 400) || (altMate === null && altCp === null);
                        if(alt && !alt.san.includes('+') && stillWinning && isSafeKrMove(alt)) {
                            recMove = alt;
                            break;
                        }
                    }
                }
                const recSan = recMove?.san || '';
                const isKingStep = recMove?.piece === 'k';
                const recIsCheck = Boolean(recMove && recMove.san.includes('+'));
                let takesDirectOpp = false;
                if(isKingStep) {
                    const [kf, kr] = sqToFR(recMove.to);
                    takesDirectOpp = (kf === oppKing.f && Math.abs(kr - oppKing.r) === 2)
                        || (kr === oppKing.r && Math.abs(kf - oppKing.f) === 2);
                }
                const krMate2Branches = (recMove && resolvedBest && recMove.san === resolvedBest.san)
                    ? resolvedBestKrMate2
                    : (recMove ? findMateIn2Line(recMove) : null);
                let forcesDirectOpp = false;
                if(isKingStep && krMate2Branches && krMate2Branches.length > 0) {
                    const [kf, kr] = sqToFR(recMove.to);
                    forcesDirectOpp = krMate2Branches.every(b => {
                        if(!b.oppTo) return false;
                        const [of, or] = sqToFR(b.oppTo);
                        return (kf === of && Math.abs(kr - or) === 2) || (kr === or && Math.abs(kf - of) === 2);
                    });
                }
                const extraKrSans = [];
                const askedSpamsCheck = Boolean(resolvedAsked && resolvedAsked.piece === 'r' && resolvedAsked.san.includes('+') && (!recMove || resolvedAsked.san !== recMove.san));
                let explanation = '';
                if(krMate2Branches && krMate2Branches.length > 0) {
                    const uniqueMates = [...new Set(krMate2Branches.map(b => b.mateSan))];
                    for(const b of krMate2Branches.slice(0, 3)) {
                        extraKrSans.push(b.oppSan, b.mateSan);
                    }
                    if(isKingStep && krMate2Branches.length === 1) {
                        const oppLabel = takesDirectOpp
                            ? 'direct-opposition king step'
                            : (forcesDirectOpp ? 'waiting king step' : 'king step');
                        explanation = `Force king-and-rook checkmate in 2 with the quiet ${oppLabel} ${recSan}! Stepping to ${recMove.to} keeps your rook's box tight from ${myRook.sq}, takes away their king's escape squares, and forces ${krMate2Branches[0].oppSan}${forcesDirectOpp ? ' into direct opposition' : ''} — letting ${krMate2Branches[0].mateSan} deliver checkmate next move!`;
                    } else if(isKingStep && uniqueMates.length === 1) {
                        explanation = `Force king-and-rook checkmate in 2 with the ${takesDirectOpp ? 'direct-opposition ' : 'quiet '}king step ${recSan}! Stepping to ${recMove.to} keeps the box tight and takes away escape squares — after ${krMate2Branches.slice(0, 3).map(b => b.oppSan).join(' or ')}, ${uniqueMates[0]} delivers checkmate next move!`;
                    } else if(krMate2Branches.length === 1) {
                        explanation = `Force king-and-rook checkmate in 2 starting with ${recSan}! Setting the box wall with ${recSan} corners their king on ${oppKing.sq} — their only legal reply is forced ${krMate2Branches[0].oppSan}, and then ${krMate2Branches[0].mateSan} delivers checkmate on the edge!`;
                    } else if(uniqueMates.length === 1) {
                        explanation = `Force king-and-rook checkmate in 2 starting with ${recSan}! After ${recSan}, whether their king plays ${krMate2Branches.slice(0, 3).map(b => b.oppSan).join(' or ')}, ${uniqueMates[0]} delivers checkmate on the edge!`;
                    } else {
                        explanation = `Force king-and-rook checkmate in 2 starting with ${recSan}! After ${krMate2Branches.slice(0, 2).map(b => `${b.oppSan} → ${b.mateSan}`).join(', or ')}, your rook finishes checkmate on the edge!`;
                    }
                } else {
                    explanation = isKingStep
                        ? `In king-and-rook vs. lone king, skip pointless checks — keep their king on ${oppKing.sq} cut off in a box wall and walk your king in with ${recSan}${takesDirectOpp ? ' to take direct opposition' : ''}! Once the kings face each other, your rook on ${myRook.sq} forces them back a rank.`
                        : recIsCheck
                            ? `In king-and-rook vs. lone king, use ${recSan} to push their king on ${oppKing.sq} back toward the edge while your king on ${ownKing.sq} takes away the forward squares — then shrink the box wall and walk your king into direct opposition for mate.`
                            : `In king-and-rook vs. lone king, avoid random check-spamming — use ${recSan || 'your rook'} as a wall to shrink the box around their king on ${oppKing.sq}, then walk your king from ${ownKing.sq} into direct opposition to drive them to the edge.`;
                }
                concepts.push(makeConcept({
                    id: 'lone_king_kr_box_mate',
                    title: (krMate2Branches || bestMate === 2) ? 'King & Rook Checkmate in 2' : 'King & Rook Mate: Shrink the Box and Bring Your King',
                    priority: (krMate2Branches || bestMate === 2) ? 101 : 96,
                    explanation,
                    habit: 'In king-and-rook checkmate, cut the enemy king into a smaller box with your rook, walk your king into direct opposition, and avoid pointless checks.',
                    recommendedMove: recSan,
                    avoidMove: askedSpamsCheck ? askedSan : '',
                    squares: [myRook.sq, ownKing.sq, oppKing.sq, recMove?.to, ...(krMate2Branches ? [krMate2Branches[0].mateTo] : [])],
                    sans: [recSan, askedSpamsCheck ? askedSan : '', ...extraKrSans],
                    motifs: ['kr_mate', 'opposition', 'endgame', ...((krMate2Branches || bestMate === 2) ? ['checkmate'] : [])],
                    socraticCue: (krMate2Branches || bestMate === 2)
                        ? 'In a future king-and-rook endgame, how do you know when to play a quiet waiting move instead of a check?'
                        : `After ${recSan || 'that step'}, which edge squares does their king on ${oppKing.sq} have left inside your rook's box?`
                }));
            }
        }

        // 2D3. K+Q vs Lone K (Queen + King Teamwork, Knight's-Jump Box — zero check-spam contradiction!)
        if(myQueens.length === 1 && myRooks.length === 0 && myMinorsOrPawns === 0) {
            const myQueen = myQueens[0];
            if(mateInOneMove) {
                concepts.push(makeConcept({
                    id: 'lone_king_kq_teamwork_mate',
                    title: 'King & Queen Checkmate Finish',
                    priority: 101,
                    explanation: `Deliver checkmate with ${mateInOneMove.san}! Your king on ${ownKing.sq} protects the queen right up against their king on ${oppKing.sq} so it has zero escape squares.`,
                    habit: 'In king-and-queen checkmate, shrink the box with your queen a knight\'s jump away, walk your king in to help, and always leave their king a legal move until the final mate.',
                    recommendedMove: mateInOneMove.san,
                    avoidMove: (askedSan && askedSan !== mateInOneMove.san) ? askedSan : '',
                    squares: [mateInOneMove.from, mateInOneMove.to, ownKing.sq, oppKing.sq],
                    sans: [mateInOneMove.san],
                    motifs: ['kq_mate', 'checkmate', 'endgame']
                }));
            } else {
                const isSafeKqMove = mv => {
                    chess.move(mv);
                    const stale = chess.in_stalemate();
                    const reps = stale ? [] : chess.moves({ verbose: true });
                    chess.undo();
                    return !stale && !reps.some(r => r.captured === 'q');
                };
                const isKnightJumpSq = (f, r) => {
                    const df = Math.abs(f - oppKing.f), dr = Math.abs(r - oppKing.r);
                    return (df === 1 && dr === 2) || (df === 2 && dr === 1);
                };
                const kingDist = (f, r) => chebyshev(f, r, oppKing.f, oppKing.r) * 10 + Math.abs(f - oppKing.f) + Math.abs(r - oppKing.r);
                const curKingDist = kingDist(ownKing.f, ownKing.r);

                const findBestApproachKingMove = () => {
                    const kingCands = legalMoves
                        .filter(m => m.piece === 'k' && kingDist(...sqToFR(m.to)) < curKingDist && isSafeKqMove(m))
                        .sort((a, b) => kingDist(...sqToFR(a.to)) - kingDist(...sqToFR(b.to)));
                    return kingCands[0] || null;
                };
                const findBestKnightJumpQueenMove = () => legalMoves.find(m =>
                    m.piece === 'q' && !m.san.includes('+') && isKnightJumpSq(...sqToFR(m.to)) && isSafeKqMove(m)
                ) || null;

                let recMove = resolvedBest || null;
                // Anti-contradiction: NEVER recommend a checking queen move alongside "Skip check-spamming"!
                // If bestMove is a non-mate check, prefer a safe non-checking move from topMoves or a safe king-approach / knight's-jump move.
                if(recMove && recMove.san.includes('+')) {
                    let nonCheckAlt = null;
                    if(Array.isArray(topMoves) && topMoves.length > 0) {
                        const topAlts = [];
                        for(const tm of topMoves.slice(0, 5)) {
                            const alt = resolveMoveFromEntry(legalMoves, tm);
                            if(!alt || alt.san.includes('+')) continue;
                            const altMate = tm?.mate ?? tm?.mateIn ?? tm?.score?.mate ?? null;
                            const altCp = tm?.cp ?? tm?.scoreCp ?? tm?.score?.cp ?? null;
                            const stillWinning = (altMate !== null && altMate > 0) || (altCp !== null && altCp >= 500) || (altMate === null && altCp === null);
                            if(stillWinning && isSafeKqMove(alt)) topAlts.push(alt);
                        }
                        nonCheckAlt = topAlts.find(m => m.piece === 'k' && kingDist(...sqToFR(m.to)) < curKingDist)
                            || topAlts.find(m => m.piece === 'q' && isKnightJumpSq(...sqToFR(m.to)))
                            || topAlts[0]
                            || null;
                    }
                    if(!nonCheckAlt) {
                        const oppOnEdge = oppKing.f === 0 || oppKing.f === 7 || oppKing.r === 0 || oppKing.r === 7;
                        const queenAlreadyBoxed = oppOnEdge || isKnightJumpSq(myQueen.f, myQueen.r) || chebyshev(myQueen.f, myQueen.r, oppKing.f, oppKing.r) <= 2;
                        nonCheckAlt = queenAlreadyBoxed
                            ? (findBestApproachKingMove() || findBestKnightJumpQueenMove())
                            : (findBestKnightJumpQueenMove() || findBestApproachKingMove());
                    }
                    if(nonCheckAlt) recMove = nonCheckAlt;
                } else if(!recMove) {
                    recMove = findBestKnightJumpQueenMove() || findBestApproachKingMove() || null;
                }

                const recSan = recMove?.san || '';
                const isKingStep = recMove?.piece === 'k';
                const recIsCheck = Boolean(recMove && recMove.san.includes('+'));
                let isKnightJump = false;
                if(recMove?.piece === 'q') {
                    isKnightJump = isKnightJumpSq(...sqToFR(recMove.to));
                }
                const askedSpamsCheck = Boolean(resolvedAsked && resolvedAsked.piece === 'q' && resolvedAsked.san.includes('+') && (!recMove || resolvedAsked.san !== recMove.san));
                const explanation = isKingStep
                    ? `Your queen cannot checkmate alone — use queen-and-king teamwork and walk your king in with ${recSan}! Keep their king on ${oppKing.sq} trapped inside your queen's box (leaving it at least two squares to avoid stalemate) while your king closes in to help deliver mate.`
                    : recIsCheck
                        ? `Use ${recSan} to force their king on ${oppKing.sq} toward the edge and shrink its box — then stop giving checks and walk your king in from ${ownKing.sq} for queen-and-king teamwork to deliver checkmate without causing stalemate.`
                        : `Skip random check-spamming — use queen-and-king teamwork! ${recSan ? `Play ${recSan}${isKnightJump ? " (a knight's jump away from their king)" : ''} to shrink the box around their king on ${oppKing.sq}, ` : `Put your queen a knight's jump away from their king on ${oppKing.sq} to shrink the box, `}then walk your king in from ${ownKing.sq} to help deliver checkmate without causing stalemate.`;
                concepts.push(makeConcept({
                    id: 'lone_king_kq_teamwork_mate',
                    title: 'King & Queen Mate: Shrink the Box With Teamwork',
                    priority: 96,
                    explanation,
                    habit: 'In king-and-queen checkmate, shrink the box with your queen a knight\'s jump from their king, then walk your king in to help deliver mate — never spam checks or stalemate them.',
                    recommendedMove: recSan,
                    avoidMove: askedSpamsCheck ? askedSan : '',
                    squares: [myQueen.sq, ownKing.sq, oppKing.sq, recMove?.to],
                    sans: [recSan, askedSpamsCheck ? askedSan : ''],
                    motifs: ['kq_mate', 'kq_mate_teamwork_no_check_spam', 'endgame', 'stalemate_awareness'],
                    socraticCue: `After ${recSan || 'shrinking the box'}, which squares does their king on ${oppKing.sq} still have left so you avoid stalemate?`
                }));
            }
        }
    }

    // =========================================================================
    // 3. CHECK-ESCAPE FILTER (Priority 100 when in check)
    // =========================================================================
    if(chess.in_check() && state.kings[own]) {
        const ownKing = state.kings[own];
        const checkers = getAttackersOnGrid(state.grid, ownKing.f, ownKing.r, opp);
        const checkerSquares = new Set(checkers.map(c => c.sq));

        const isDoubleCheck = checkers.length >= 2;
        const isKnightCheck = checkers.length === 1 && checkers[0].type === 'n';
        const isPawnCheck = checkers.length === 1 && checkers[0].type === 'p';
        const isSliderCheck = checkers.length === 1 && (checkers[0].type === 'q' || checkers[0].type === 'r' || checkers[0].type === 'b');

        const captures = legalMoves.filter(m =>
            checkerSquares.has(m.to)
            || (isPawnCheck && m.flags && m.flags.includes('e'))
        );
        const captureSans = new Set(captures.map(m => m.san));
        const blocks = isSliderCheck
            ? legalMoves.filter(m => m.piece !== 'k' && !captureSans.has(m.san))
            : [];
        const kingMoves = legalMoves.filter(m => m.piece === 'k');
        const runs = kingMoves.filter(m => !captureSans.has(m.san));

        const hadCastlingRights = own === 'w'
            ? (state.castling.includes('K') || state.castling.includes('Q'))
            : (state.castling.includes('k') || state.castling.includes('q'));

        const bestIsBlock = resolvedBest && blocks.some(b => b.san === resolvedBest.san);
        const askedIsKingRun = resolvedAsked && resolvedAsked.piece === 'k';

        let explanation = '';
        const motifs = ['check_escape'];
        if(isDoubleCheck) {
            motifs.push('double_check');
            const c0 = checkers[0], c1 = checkers[1];
            explanation = `You're in double check from their ${PIECE_NAMES[c0.type]} on ${c0.sq} and ${PIECE_NAMES[c1.type]} on ${c1.sq} — capturing or blocking can't stop both, so only moving your king works${bestSan ? ` (${bestSan})` : (kingMoves[0] ? ` (${kingMoves[0].san})` : '')}.`;
        } else if(isKnightCheck) {
            motifs.push('knight_check');
            const checkerSq = checkers[0].sq;
            if(captures.length > 0) {
                explanation = `Their knight on ${checkerSq} is checking your king — you cannot block a knight check because a knight jumps right over blockers, so you must capture it (${captures[0].san})${runs.length ? ` or move your king (${runs[0].san})` : ''}.${bestSan ? ` Play ${bestSan}.` : ''}`;
            } else {
                const kingChoice = bestSan || kingMoves[0]?.san || '';
                explanation = `Their knight on ${checkerSq} is checking your king — you cannot block a knight check because a knight jumps right over blockers, so your only legal escape is to move your king${kingChoice ? ` with ${kingChoice}` : ''}.`;
            }
        } else if(isPawnCheck) {
            const checkerSq = checkers[0].sq;
            if(captures.length > 0) {
                explanation = `Their pawn on ${checkerSq} is checking your king — you cannot block a pawn check, so you must capture it (${captures[0].san})${runs.length ? ` or move your king (${runs[0].san})` : ''}.${bestSan ? ` Play ${bestSan}.` : ''}`;
            } else {
                const kingChoice = bestSan || kingMoves[0]?.san || '';
                explanation = `Their pawn on ${checkerSq} is checking your king — you cannot block a pawn check, so your only legal escape is to move your king${kingChoice ? ` with ${kingChoice}` : ''}.`;
            }
        } else if(bestIsBlock && hadCastlingRights && (askedIsKingRun || runs.length > 0)) {
            const kingExample = askedIsKingRun ? askedSan : runs[0]?.san || '';
            const checkerDesc = checkers[0] ? `Their ${PIECE_NAMES[checkers[0].type]} on ${checkers[0].sq} is checking your king — ` : '';
            explanation = `${checkerDesc}use Capture, Block, or Run: blocking the check with ${bestSan} keeps your right to castle${kingExample ? `, whereas moving your king (${kingExample}) gives up castling` : ''}.`;
        } else {
            const doors = [];
            if(captures.length) doors.push(`Capture (${captures[0].san})`);
            if(blocks.length) doors.push(`Block (${blocks[0].san})`);
            if(runs.length) doors.push(`Run (${runs[0].san})`);
            const checkerDesc = checkers[0] ? `Their ${PIECE_NAMES[checkers[0].type]} on ${checkers[0].sq} is checking your king` : `You're in check`;
            explanation = `${checkerDesc} — legal escapes: ${doors.join(', ')}.${bestSan ? ` ${bestSan} is the cleanest escape.` : ''}`;
        }

        const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'check_escape' });
        // No-Tangent Guard: NEVER mention "knight check cannot be blocked" unless the checker IS actually a knight!
        const checkHabit = isDoubleCheck
            ? 'Against a double check from two attackers at once, only moving your king is legal.'
            : isKnightCheck
                ? 'Against a knight check, you cannot block because a knight jumps right over blockers — only capturing the knight or moving your king works.'
                : isPawnCheck
                    ? 'Against a pawn check, you cannot block — test capturing the pawn or moving your king to safety.'
                    : (isDeveloping
                        ? 'When in check from a queen, rook, or bishop, test Capture, Block, or Move in order — blocking often keeps your king safe and preserves castling.'
                        : guidance.habit);
        concepts.push(makeConcept({
            id: 'check_escape_filter',
            title: isDoubleCheck ? 'Double Check Escape' : isKnightCheck ? 'Knight Check Escape' : 'Check-Escape Filter (Capture / Block / Move)',
            priority: mateInOneMove ? 98 : 100,
            explanation,
            habit: checkHabit,
            recommendedMove: bestSan || captures[0]?.san || blocks[0]?.san || kingMoves[0]?.san || '',
            avoidMove: (askedIsKingRun && bestIsBlock) ? askedSan : '',
            squares: [ownKing.sq, ...checkers.map(c => c.sq), resolvedBest?.to],
            sans: [bestSan, captures[0]?.san, blocks[0]?.san, kingMoves[0]?.san],
            motifs
        }));
    }

    // =========================================================================
    // 3B. CASTLING RULES MYTH DETECTOR (Rook Attacked / Passing Through Attack) (Priority 104)
    // Higher than plain_english_prophylaxis so castling-legality questions are NEVER hijacked!
    // =========================================================================
    if(!chess.in_check() && state.turn === own) {
        const legalCastles = legalMoves.filter(m => {
            const stripped = stripSanAnnotations(m.san);
            return stripped === 'O-O' || stripped === 'O-O-O';
        });
        const asksAboutCastling = Boolean(
            (question && /\b(?:castl(?:e|ed|ing)|o-o(?:-o)?|0-0(?:-0)?)\b/i.test(question))
            || (resolvedAsked && (stripSanAnnotations(resolvedAsked.san) === 'O-O' || stripSanAnnotations(resolvedAsked.san) === 'O-O-O'))
        );
        if(legalCastles.length > 0 && asksAboutCastling) {
            // Prefer the specifically asked castling side first (e.g. O-O-O if question mentions queenside/long/a1/a8/b1/b8)
            const prefersLong = Boolean(
                (resolvedAsked && stripSanAnnotations(resolvedAsked.san) === 'O-O-O')
                || (question && /\b(?:queenside|long|o-o-o|0-0-0|a1|a8|b1|b8)\b/i.test(question))
            );
            const orderedCastles = legalCastles.slice().sort((a, b) =>
                Number(stripSanAnnotations(b.san) === (prefersLong ? 'O-O-O' : 'O-O')) - Number(stripSanAnnotations(a.san) === (prefersLong ? 'O-O-O' : 'O-O'))
            );
            for(const cm of orderedCastles) {
                const isLong = stripSanAnnotations(cm.san) === 'O-O-O';
                const rookSq = own === 'w' ? (isLong ? 'a1' : 'h1') : (isLong ? 'a8' : 'h8');
                const transitSq = isLong ? (own === 'w' ? 'b1' : 'b8') : null;
                const [rf, rr] = sqToFR(rookSq);
                const rookAtks = getAttackersOnGrid(state.grid, rf, rr, opp);
                const transitAtks = transitSq ? getAttackersOnGrid(state.grid, ...sqToFR(transitSq), opp) : [];

                if(rookAtks.length > 0 || transitAtks.length > 0) {
                    const atk = rookAtks[0] || transitAtks[0];
                    const atkName = PIECE_NAMES[atk.type];
                    const viaRookSq = rookAtks.length > 0;
                    const bestIsOther = Boolean(resolvedBest && resolvedBest.san !== cm.san);
                    const castleBadByEngine = Boolean(bestIsOther && askedMoveEval && askedMoveEval.deltaCp != null && askedMoveEval.deltaCp <= -80);
                    const recSan = castleBadByEngine ? bestSan : cm.san;
                    const detailClause = viaRookSq
                        ? `even though their ${atkName} on ${atk.sq} is attacking your rook on ${rookSq}`
                        : `even though their ${atkName} on ${atk.sq} controls ${transitSq} where your rook passes`;
                    const engineSuffix = castleBadByEngine
                        ? ` (Note: while ${cm.san} is 100% legal by the rules, ${bestSan} is stronger in this exact position.)`
                        : (bestIsOther
                            ? ` You can play ${cm.san} right now (though ${bestSan} is also a strong option here).`
                            : ` You can play ${cm.san} right now.`);
                    concepts.push(makeConcept({
                        id: 'castling_rules_myth',
                        title: `Castling Rule: ${cm.san} Is 100% Legal`,
                        priority: 104,
                        explanation: `Yes — castling with ${cm.san} IS completely legal ${detailClause}! Under FIDE rules, only your king cannot start in check, pass through check, or land in check — an attacked rook never blocks castling${viaRookSq ? '' : ' (nor does the rook passing through an attacked square)'} (so ${cm.san} is 100% legal).${engineSuffix}`,
                        habit: 'Remember the castling rule: only your king cannot start in, pass through, or land in check — your rook can be attacked or pass through an attacked square and castling is still legal.',
                        recommendedMove: recSan,
                        squares: [cm.from, cm.to, rookSq, atk.sq, ...(transitSq ? [transitSq] : [])],
                        sans: [cm.san, bestIsOther ? bestSan : ''],
                        motifs: ['castling', 'rules', 'king_safety']
                    }));
                    break;
                }
            }
        }
    }

    // =========================================================================
    // 3C. BACK-RANK MATE THREAT DEFENSE (Priority 97-98)
    // Strictly requires own pawns boxing in the back-rank king (NEVER in pawnless endgames!).
    // =========================================================================
    if(state.turn === own && !chess.in_check() && !mateInOneMove && state.kings[own] && state.byType[own].p.length > 0) {
        const ownKing = state.kings[own];
        const ownBackR = own === 'w' ? 0 : 7;
        const ownShieldR = own === 'w' ? 1 : 6;
        if(ownKing.r === ownBackR) {
            let shieldPawnCount = 0;
            let openForwardEscapes = 0;
            for(let df = -1; df <= 1; df++) {
                const f = ownKing.f + df;
                if(f < 0 || f > 7) continue;
                const occ = state.grid[(ownShieldR << 3) | f];
                if(occ && occ.color === own && occ.type === 'p') {
                    shieldPawnCount++;
                } else if((!occ || occ.color === opp) && getAttackersOnGrid(state.grid, f, ownShieldR, opp).length === 0) {
                    openForwardEscapes++;
                }
            }

            // Fast O(1) geometric pre-check: only flip board if an enemy rook/queen can reach ownBackR with a clear orthogonal ray!
            let oppCanReachBackRank = false;
            if(shieldPawnCount >= 2 && openForwardEscapes === 0) {
                for(const heavy of [...state.byType[opp].r, ...state.byType[opp].q]) {
                    if(heavy.r === ownBackR) {
                        oppCanReachBackRank = true;
                        break;
                    }
                    // Check clear vertical file from heavy to (heavy.f, ownBackR)
                    const stepR = ownBackR > heavy.r ? 1 : -1;
                    let clear = true;
                    for(let r = heavy.r + stepR; r !== ownBackR; r += stepR) {
                        if(state.grid[(r << 3) | heavy.f]) { clear = false; break; }
                    }
                    if(clear) {
                        const dest = state.grid[(ownBackR << 3) | heavy.f];
                        if(!dest || dest.color === own) {
                            oppCanReachBackRank = true;
                            break;
                        }
                    }
                }
            }

            if(oppCanReachBackRank) {
                const flippedForBackRank = tryCreateFlippedChess(state);
                if(flippedForBackRank) {
                    const oppBackRankMate = flippedForBackRank.moves({ verbose: true }).find(m =>
                        m.san.endsWith('#')
                        && (m.piece === 'r' || m.piece === 'q')
                        && sqToFR(m.to)[1] === ownBackR
                    );
                    if(oppBackRankMate) {
                        const stopsMate = mv => {
                            chess.move(mv);
                            const oppHasMate = chess.moves({ verbose: true }).some(om => om.san.endsWith('#'));
                            chess.undo();
                            return !oppHasMate;
                        };
                        const bestStopsMate = Boolean(resolvedBest && stopsMate(resolvedBest));
                        const escapePawnPushes = legalMoves.filter(m =>
                            m.piece === 'p' && !m.captured
                            && Math.abs(sqToFR(m.from)[0] - ownKing.f) <= 1
                            && sqToFR(m.from)[1] === ownShieldR
                            && stopsMate(m)
                        );
                        const defMove = bestStopsMate
                            ? resolvedBest
                            : (escapePawnPushes[0] || legalMoves.find(stopsMate) || null);

                        if(defMove) {
                            const createsEscapeSq = defMove.piece === 'p'
                                && Math.abs(sqToFR(defMove.from)[0] - ownKing.f) <= 1
                                && sqToFR(defMove.from)[1] === ownShieldR;
                            const askedAllowsMate = Boolean(resolvedAsked && resolvedAsked.san !== defMove.san && !stopsMate(resolvedAsked));
                            const escapeExamples = escapePawnPushes.slice(0, 2).map(m => m.san).join('/');
                            const actionDesc = createsEscapeSq
                                ? (isDeveloping
                                    ? `give your king breathing room (an escape square like ${escapeExamples || defMove.san})`
                                    : `create luft (an escape square)`)
                                : `guard the back rank and stop ${oppBackRankMate.san}`;
                            const explanation = `Watch out — your king on ${ownKing.sq} is currently trapped behind its own pawns with zero escape squares, so they threaten back-rank checkmate with ${oppBackRankMate.san}! Play ${defMove.san} to ${actionDesc}${askedAllowsMate ? ` instead of ${askedSan}` : ''}.`;
                            const habit = isDeveloping
                                ? 'When your king is trapped behind its own pawns on the back rank, watch for rook or queen mates and give your king breathing room with an escape square early.'
                                : 'When your king is boxed in behind its pawns on the back rank, scan for back-rank mate threats and create luft (an escape square) or guard the back rank first.';
                            concepts.push(makeConcept({
                                id: 'back_rank_mate_threat',
                                title: isDeveloping ? 'Stop Back-Rank Checkmate (Give Your King Breathing Room)' : 'Defend Against Back-Rank Checkmate',
                                priority: askedAllowsMate ? 98 : 97,
                                explanation,
                                habit,
                                recommendedMove: defMove.san,
                                avoidMove: askedAllowsMate ? askedSan : '',
                                squares: [ownKing.sq, defMove.from, defMove.to, oppBackRankMate.from, oppBackRankMate.to],
                                sans: [defMove.san, oppBackRankMate.san, askedAllowsMate ? askedSan : ''],
                                motifs: ['back_rank', 'checkmate_defense', 'king_safety']
                            }));
                        }
                    }
                }
            }
        }
    }

    // =========================================================================
    // 4. SCHOLAR'S MATE / EARLY f7/f2 DEFENSE (Priority 95)
    // =========================================================================
    if((imbalances.phase === 'opening' || state.fullmove <= 8) && !chess.in_check()) {
        const oppQueenPre = state.byType[opp].q[0];
        const oppQueenHomeSq = opp === 'w' ? 'd1' : 'd8';
        const flippedForMate = (oppQueenPre && oppQueenPre.sq !== oppQueenHomeSq) ? tryCreateFlippedChess(state) : null;
        if(flippedForMate) {
            const targetSq = own === 'w' ? 'f2' : 'f7';
            const centerPawnSq = own === 'w' ? 'e4' : 'e5';
            const flippedMoves = flippedForMate.moves({ verbose: true });
            const mateOnF = flippedMoves.find(m => m.to === targetSq && m.san.endsWith('#'));
            const oppQueen = state.byType[opp].q[0];
            const queenOnAttackSq = oppQueen && (opp === 'w'
                ? (oppQueen.sq === 'h5' || oppQueen.sq === 'f3')
                : (oppQueen.sq === 'h4' || oppQueen.sq === 'f6'));

            // Subcase A: Immediate Qxf7# / Qxf2# threat (Scholar's Mate battery: Qf3/Qh5 + Bc4)
            if(mateOnF && !mateInOneMove) {
                const stopsMateOnF = mv => {
                    if(!mv) return false;
                    chess.move(mv);
                    const stillMate = chess.moves({ verbose: true }).some(om => om.to === targetSq && om.san.endsWith('#'));
                    chess.undo();
                    return !stillMate;
                };
                const knightBlockSq = own === 'w' ? 'f3' : 'f6';
                const pawnBlockSq = own === 'w' ? 'g3' : 'g6';
                const defMove = (resolvedBest && stopsMateOnF(resolvedBest))
                    ? resolvedBest
                    : (legalMoves.find(m => m.piece === 'p' && m.to === pawnBlockSq && stopsMateOnF(m))
                        || legalMoves.find(m => m.piece === 'n' && m.to === knightBlockSq && stopsMateOnF(m))
                        || legalMoves.find(m => m.piece === 'q' && stopsMateOnF(m))
                        || resolvedBest || null);
                const defSan = defMove?.san || bestSan;
                const g6Trap = resolvedAsked && resolvedAsked.piece === 'p' && (resolvedAsked.to === 'g6' || resolvedAsked.to === 'g3') && !stopsMateOnF(resolvedAsked);

                // Explain EXACT defensive mechanism — NEVER claim Nf6 gives the king an escape square!
                let mechText = `Play ${defSan || 'a blocking move'} to shut down ${targetSq} cleanly.`;
                if(defMove && defMove.piece === 'n' && defMove.to === knightBlockSq) {
                    mechText = `Play ${defSan} to block the f-file against ${mateOnF.san} while developing your knight!`;
                } else if(defMove && defMove.piece === 'q') {
                    mechText = `Play ${defSan} to defend ${targetSq} directly against ${mateOnF.san}!`;
                } else if(defMove && defMove.piece === 'p' && defMove.to === pawnBlockSq) {
                    mechText = `Play ${defSan} to block the queen's attack on ${targetSq} and kick her back!`;
                }

                concepts.push(makeConcept({
                    id: 'scholars_mate_defense',
                    title: `Defend ${targetSq} Against Early Checkmate`,
                    priority: 95,
                    explanation: `Watch ${targetSq} — their queen and bishop are teaming up for checkmate (${mateOnF.san})! ${mechText}`,
                    habit: BEGINNER_ANALOGIES.street_crossing_check.habit,
                    recommendedMove: defSan,
                    avoidMove: g6Trap ? askedSan : (askedSan && askedSan !== defSan ? askedSan : ''),
                    squares: [targetSq, oppQueen?.sq, defMove?.to],
                    sans: [defSan, mateOnF.san],
                    motifs: ['scholars_mate_battery', 'checkmate_defense', 'opening', 'king_safety']
                }));
            } else if(queenOnAttackSq) {
                // Subcase B: Early Qh5 attacking e5 before f7 (e.g., g6? hangs Qxe5+ forking K and R!)
                const centerPawn = state.grid[frToIdx(...sqToFR(centerPawnSq))];
                const centerAttackedByQ = centerPawn && centerPawn.color === own && centerPawn.type === 'p'
                    && getAttackersOnGrid(state.grid, centerPawn.f, centerPawn.r, opp).some(a => a.sq === oppQueen.sq);
                const centerUndefended = centerPawn && getAttackersOnGrid(state.grid, centerPawn.f, centerPawn.r, own).length === 0;

                if(centerAttackedByQ && centerUndefended) {
                    const askedHangsCenter = resolvedAsked && (() => {
                        chess.move(resolvedAsked);
                        const post = buildBoardState(chess);
                        const qTake = chess.moves({ verbose: true }).find(m => m.piece === 'q' && m.to === centerPawnSq);
                        chess.undo();
                        return Boolean(qTake && (qTake.san.includes('+') || getAttackersOnGrid(post.grid, centerPawn.f, centerPawn.r, own).length === 0));
                    })();
                    const guardSan = bestSan || (own === 'b' ? 'Nc6' : 'Nc3');
                    const kickPawn = own === 'b' ? 'g6' : 'g3';

                    concepts.push(makeConcept({
                        id: 'scholars_mate_defense',
                        title: `Defend ${centerPawnSq} Before Chasing the Early Queen`,
                        priority: askedHangsCenter ? 95 : 88,
                        explanation: askedHangsCenter
                            ? `Careful — ${askedSan} leaves your ${centerPawnSq} pawn undefended to Qx${centerPawnSq}+, forking your king and corner rook! Play ${guardSan} to guard ${centerPawnSq} against Qx${centerPawnSq}+ first, before playing ${kickPawn} to chase the queen.`
                            : `Their early queen on ${oppQueen.sq} is eyeing your undefended ${centerPawnSq} pawn — play ${guardSan} to guard ${centerPawnSq} against Qx${centerPawnSq}+ before chasing the queen with ${kickPawn}.`,
                        habit: getPedagogyGuidance({ eloBand: band, conceptFamily: 'opening' }).habit,
                        recommendedMove: bestSan || guardSan,
                        avoidMove: askedHangsCenter ? askedSan : '',
                        squares: [oppQueen.sq, centerPawnSq, targetSq, resolvedBest?.to],
                        sans: [bestSan || guardSan, askedHangsCenter ? askedSan : ''],
                        motifs: ['scholars_mate_battery', 'early_queen_defense', 'fork', 'opening']
                    }));
                }
            }
        }
    }

    // =========================================================================
    // 5. PINNED PIECE PILE-ON & BAD-PIN CAPTURE ALONG RAY (Priority 92-96)
    // =========================================================================
    const ownPinsOnOpp = findPins(state, own);
    if(ownPinsOnOpp.length > 0) {
        // 5A. Bad-Pin Rule: askedMove puts a valuable piece onto the pin ray where the pinned enemy piece can legally capture it!
        if(resolvedAsked) {
            chess.move(resolvedAsked);
            const oppReplies = chess.moves({ verbose: true });
            chess.undo();

            for(const pin of ownPinsOnOpp) {
                const pinnedCapturesAsked = oppReplies.find(r =>
                    r.from === pin.pinned.sq && r.to === resolvedAsked.to
                );
                if(pinnedCapturesAsked) {
                    // Verify landing on the pin ray loses material
                    const afterAskedChess = new Chess(fen);
                    afterAskedChess.move(resolvedAsked);
                    const afterAskedState = buildBoardState(afterAskedChess);
                    const refSee = computeStaticExchangeEval(afterAskedState, pinnedCapturesAsked.from, pinnedCapturesAsked.to).score;
                    if(refSee >= 50 || (askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -150)) {
                        concepts.push(makeConcept({
                            id: 'bad_pin_capture_along_ray',
                            title: 'Pinned Piece Can Still Capture Along the Pin Line',
                            priority: 96,
                            explanation: `A pinned piece can still capture right along the pin line — after ${askedSan}, ${pinnedCapturesAsked.san} just takes your ${PIECE_NAMES[resolvedAsked.piece]} on ${resolvedAsked.to}!${bestSan && bestSan !== askedSan ? ` Play ${bestSan} instead.` : ''}`,
                            habit: 'Remember a pinned piece is only frozen off the pin line — it can still capture straight along the ray.',
                            recommendedMove: bestSan !== askedSan ? bestSan : '',
                            avoidMove: askedSan,
                            squares: [pin.slider.sq, pin.pinned.sq, pin.target.sq, resolvedAsked.to],
                            sans: [askedSan, pinnedCapturesAsked.san, bestSan],
                            motifs: ['pin', 'blunder_prevention']
                        }));
                        break;
                    }
                }
            }
        }

        // 5B. PP on the PP — Pile onto the pinned piece!
        if(resolvedBest) {
            chess.move(resolvedBest);
            const afterBestState = buildBoardState(chess);
            chess.undo();

            for(const pin of ownPinsOnOpp) {
                if(resolvedBest.to === pin.pinned.sq) continue;
                const atksBefore = getAttackersOnGrid(state.grid, pin.pinned.f, pin.pinned.r, own).length;
                const atksAfter = getAttackersOnGrid(afterBestState.grid, pin.pinned.f, pin.pinned.r, own).length;
                if(atksAfter > atksBefore) {
                    const askedTradesEarly = Boolean(resolvedAsked && resolvedAsked.from === pin.slider.sq && resolvedAsked.to === pin.pinned.sq);
                    const explanation = isBeginner
                        ? `That ${PIECE_NAMES[pin.pinned.type]} on ${pin.pinned.sq} is stuck guarding their ${PIECE_NAMES[pin.target.type]} — play ${bestSan} to attack it again with another helper!`
                        : `PP on the PP — pile onto the pinned ${PIECE_NAMES[pin.pinned.type]} on ${pin.pinned.sq}! Play ${bestSan} to add another attacker${askedTradesEarly ? ` instead of trading early with ${askedSan}` : ' instead of trading too early'}.`;
                    concepts.push(makeConcept({
                        id: 'pile_on_pinned_piece',
                        title: 'Pile On the Pinned Piece (PP on the PP)',
                        priority: askedTradesEarly ? 94 : 92,
                        explanation,
                        habit: 'Put pressure on a pinned piece with pawns or extra attackers instead of trading off your pinning piece too early.',
                        recommendedMove: bestSan,
                        avoidMove: askedTradesEarly ? askedSan : '',
                        squares: [pin.slider.sq, pin.pinned.sq, pin.target.sq, resolvedBest.from, resolvedBest.to],
                        sans: [bestSan, askedTradesEarly ? askedSan : ''],
                        motifs: ['pin', 'pile_on']
                    }));
                    break;
                }
            }
        }
    }

    // =========================================================================
    // 6. ZWISCHENZUG / IN-BETWEEN CHECK (Priority 96 for verified 3-ply check, 94 otherwise)
    // Simulates 3 plies in chess.js whenever bestMove is a check (+) while a friendly piece is
    // hanging or an immediate capture is available/asked (e.g. Qxd4 vs Bxh7+, cxd4 vs Bxd7+)!
    // =========================================================================
    if(resolvedBest && !mateInOneMove) {
        const isBestCheck = resolvedBest.san.includes('+');
        const tradeCaptures = legalMoves.filter(m =>
            m.captured && m.to !== resolvedBest.to
            && (SEE_VALUES[m.captured] >= 300 || (resolvedAsked && resolvedAsked.san === m.san))
        );
        // Check if bestMove is an in-between check (or hits enemy queen) while a capture/recapture exists elsewhere
        let hitsEnemyQueen = false;
        if(!isBestCheck && !resolvedBest.san.includes('#')) {
            chess.move(resolvedBest);
            const post = buildBoardState(chess);
            chess.undo();
            const oppQ = post.byType[opp].q[0];
            if(oppQ) {
                const wasHit = getAttackersOnGrid(state.grid, oppQ.f, oppQ.r, own).some(a => a.sq === resolvedBest.from);
                const nowHit = getAttackersOnGrid(post.grid, oppQ.f, oppQ.r, own).some(a => a.sq === resolvedBest.to);
                hitsEnemyQueen = nowHit && !wasHit;
            }
        }

        const askedIsTrade = Boolean(resolvedAsked && resolvedAsked.captured && resolvedAsked.to !== resolvedBest.to);
        const evalAdvantage = (askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -60)
            || (bestCp != null && bestCp >= 120)
            || (topMoves.length >= 2 && typeof topMoves[0]?.cp === 'number' && typeof topMoves[1]?.cp === 'number' && (topMoves[0].cp - topMoves[1].cp) >= 80);

        // 3-ply chess.js verification for in-between check (e.g. Bxh7+ -> Kxh7 -> Qxd4/Rxd4, Bxd7+ -> Qxd7 -> cxd4)
        let threePlyZw = null;
        if(isBestCheck && (tradeCaptures.length > 0 || ownAttackedPieces.length > 0)) {
            const obviousTrade = askedIsTrade
                ? resolvedAsked
                : (tradeCaptures.length ? tradeCaptures.slice().sort((a, b) => SEE_VALUES[b.captured] - SEE_VALUES[a.captured])[0] : null);
            chess.move(resolvedBest);
            const oppCheckReplies = chess.moves({ verbose: true });
            if(oppCheckReplies.length > 0) {
                // Pick most natural forcing reply: recapture on resolvedBest.to (cheapest first, e.g. Kxh7 / Qxd7), else king step
                const sortedOpp = oppCheckReplies.slice().sort((a, b) =>
                    (Number(b.to === resolvedBest.to && Boolean(b.captured)) - Number(a.to === resolvedBest.to && Boolean(a.captured)))
                    || (SEE_VALUES[a.piece] - SEE_VALUES[b.piece])
                );
                const oppReply = sortedOpp[0];
                chess.move(oppReply);
                const ply3Moves = chess.moves({ verbose: true });
                let winCap = obviousTrade
                    ? ply3Moves.find(m => m.captured && m.to === obviousTrade.to)
                    : null;
                if(!winCap) {
                    const bigCaps = ply3Moves
                        .filter(m => m.captured && m.to !== resolvedBest.to && SEE_VALUES[m.captured] >= 300)
                        .sort((a, b) => SEE_VALUES[b.captured] - SEE_VALUES[a.captured]);
                    winCap = bigCaps[0] || null;
                }
                chess.undo();
                if(winCap) {
                    threePlyZw = {
                        obviousTrade,
                        oppReplySan: oppReply.san,
                        followCapSan: winCap.san,
                        targetSq: winCap.to,
                        targetType: winCap.captured
                    };
                }
            }
            chess.undo();
        }

        const alreadyDiscoveredCheck = concepts.some(c => c.id === 'discovered_check_tactic');
        const hasTradeDistraction = tradeCaptures.length > 0 || askedIsTrade;

        if((isBestCheck || hitsEnemyQueen) && (hasTradeDistraction || (threePlyZw && !alreadyDiscoveredCheck))
            && (askedIsTrade || threePlyZw || (isBestCheck && evalAdvantage))) {
            const obviousTrade = askedIsTrade
                ? resolvedAsked
                : (threePlyZw?.obviousTrade || tradeCaptures.slice().sort((a, b) => SEE_VALUES[b.captured] - SEE_VALUES[a.captured])[0] || null);
            const zwGuidance = getPedagogyGuidance({ eloBand: band, motif: 'zwischenzug', conceptFamily: 'tactics' });
            const avoidTradeSan = obviousTrade?.san || '';
            const followClause = threePlyZw
                ? ` — they must answer the check (${threePlyZw.oppReplySan}), and then ${threePlyZw.followCapSan} wins their ${PIECE_NAMES[threePlyZw.targetType]} on ${threePlyZw.targetSq} cleanly!`
                : ' before taking back.';
            const explanation = isDeveloping
                ? (avoidTradeSan
                    ? `Don't snap-capture with ${avoidTradeSan} on autopilot! Throw in the forcing ${isBestCheck ? 'in-between check' : 'queen attack'} ${bestSan} first${followClause}`
                    : `Throw in the forcing in-between check ${bestSan} first${followClause}`)
                : (avoidTradeSan
                    ? `Before capturing on autopilot with ${avoidTradeSan}, throw in the in-between ${isBestCheck ? 'check' : 'counter-threat'} (zwischenzug) ${bestSan} first${followClause}`
                    : `Throw in the in-between check (zwischenzug) ${bestSan} first${followClause}`);
            concepts.push(makeConcept({
                id: 'zwischenzug_in_between',
                title: isDeveloping ? 'In-Between Forcing Check' : 'Zwischenzug (In-Between Check)',
                priority: (isBestCheck && (threePlyZw || askedIsTrade)) ? 96 : 94,
                explanation,
                habit: zwGuidance.habit,
                recommendedMove: bestSan,
                avoidMove: avoidTradeSan,
                squares: [resolvedBest.from, resolvedBest.to, obviousTrade?.to, threePlyZw?.targetSq],
                sans: [bestSan, avoidTradeSan, threePlyZw?.oppReplySan || '', threePlyZw?.followCapSan || ''],
                motifs: ['zwischenzug', 'zwischenzug_in_between_check', isBestCheck ? 'check' : 'counterattack']
            }));
        }
    }

    // =========================================================================
    // 7. FREE HANGING PIECE, CHEAPEST-ATTACKER-FIRST & TRADE POINT MATH (91-93)
    // =========================================================================
    if(resolvedBest && resolvedBest.captured && !mateInOneMove) {
        const targetSq = resolvedBest.to;
        const [tF, tR] = sqToFR(targetSq);
        const oppDefenders = getAttackersOnGrid(state.grid, tF, tR, opp);
        const bestSee = computeStaticExchangeEval(state, resolvedBest.from, targetSq, resolvedBest.promotion).score;

        // 7A. Cheapest-Attacker-First (when enemy defends targetSq and multiple own pieces can capture there)
        const otherCapturesOnTarget = legalMoves.filter(m =>
            m.captured && m.to === targetSq && m.san !== resolvedBest.san
            && SEE_VALUES[m.piece] > SEE_VALUES[resolvedBest.piece]
        );
        if(oppDefenders.length > 0 && otherCapturesOnTarget.length > 0) {
            const expensiveCand = (resolvedAsked && resolvedAsked.to === targetSq && SEE_VALUES[resolvedAsked.piece] > SEE_VALUES[resolvedBest.piece])
                ? resolvedAsked
                : otherCapturesOnTarget[0];
            const expensiveSee = computeStaticExchangeEval(state, expensiveCand.from, targetSq, expensiveCand.promotion).score;
            const asksCaptureOrder = /\b(?:cheapest|first|knight|bishop|rook|queen|pawn|which\s+piece)\b/i.test(question || '');
            if(bestSee > expensiveSee + 50
                || (resolvedAsked && resolvedAsked.san === expensiveCand.san && bestSee >= expensiveSee)
                || (asksCaptureOrder && resolvedBest.piece === 'p' && bestSee >= expensiveSee)) {
                concepts.push(makeConcept({
                    id: 'cheapest_attacker_first',
                    title: 'Send Your Cheapest Attacker First',
                    priority: (resolvedAsked && resolvedAsked.san === expensiveCand.san)
                        ? 94
                        : ((resolvedAsked && resolvedAsked.to !== targetSq) ? 82 : 92),
                    explanation: `Send your cheapest attacker in first! Capturing on ${targetSq} with your ${PIECE_NAMES[resolvedBest.piece]} (${bestSan}) keeps you ahead if they recapture, whereas ${expensiveCand.san} puts a more valuable ${PIECE_NAMES[expensiveCand.piece]} into the trade first.`,
                    habit: BEGINNER_ANALOGIES.anti_hope_chess_count_defenders.habit,
                    recommendedMove: bestSan,
                    avoidMove: expensiveCand.san,
                    squares: [resolvedBest.from, expensiveCand.from, targetSq],
                    sans: [bestSan, expensiveCand.san],
                    motifs: ['capture_order', 'counting_defenders']
                }));
            }
        }

        // 7B. Free Hanging Enemy Piece (0 legal recaptures AFTER the capture, handling both pinned defenders and x-ray defenders unblocked by the capture)
        chess.move(resolvedBest);
        const oppCanRecapture = chess.moves({ verbose: true }).some(m => m.to === targetSq);
        chess.undo();
        const legallyUndefended = !oppCanRecapture;
        if(legallyUndefended && (resolvedBest.captured !== 'p' || isBeginner)) {
            const capName = PIECE_NAMES[resolvedBest.captured];
            concepts.push(makeConcept({
                id: 'free_hanging_piece',
                title: `Free Hanging ${capName.charAt(0).toUpperCase() + capName.slice(1)}`,
                priority: resolvedBest.captured !== 'p' ? 93 : 82,
                explanation: isBeginner
                    ? `Free ${capName} on ${targetSq}! Nobody is guarding it, so ${bestSan} wins it cleanly.`
                    : `Their ${capName} on ${targetSq} is completely undefended, so grab the free material with ${bestSan}.`,
                habit: BEGINNER_ANALOGIES.street_crossing_check.habit,
                recommendedMove: bestSan,
                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                squares: [resolvedBest.from, targetSq],
                sans: [bestSan],
                motifs: ['hanging_piece', 'winning_capture']
            }));
        }

        // 7B2. Positional Exchange Sacrifice (Rook captures minor piece with modest eval -30..+180 cp, NOT a forced mate/winning blunder!)
        if(resolvedBest.piece === 'r' && (resolvedBest.captured === 'n' || resolvedBest.captured === 'b')
            && !legallyUndefended
            && bestSee <= -80
            && !(bestMate && bestMate > 0)
            && (bestCp == null || (bestCp >= -30 && bestCp <= 180))) {
            const capName = PIECE_NAMES[resolvedBest.captured];
            const colorComplex = getSquareColor(targetSq) || 'dark';
            let pawnRecapSan = '';
            chess.move(resolvedBest);
            const oppRepliesAfterExSac = chess.moves({ verbose: true });
            chess.undo();
            const pawnRecaps = oppRepliesAfterExSac.filter(m => m.piece === 'p' && m.to === targetSq);
            const pvRecap = bestPvSans[1]
                ? pawnRecaps.find(m => stripSanAnnotations(m.san) === stripSanAnnotations(bestPvSans[1]))
                : null;
            const pawnRecap = pvRecap
                || pawnRecaps.find(m => ['b', 'g', 'a', 'h'].includes(m.from[0]))
                || pawnRecaps[0]
                || null;
            if(pawnRecap) pawnRecapSan = pawnRecap.san;
            concepts.push(makeConcept({
                id: 'positional_exchange_sacrifice',
                title: 'Positional Exchange Sacrifice',
                priority: 93,
                explanation: `${bestSan} is a positional exchange sacrifice — giving up your rook for their ${capName} on ${targetSq}${pawnRecapSan ? ` invites ${pawnRecapSan},` : ''} shattering their pawn structure in exchange for long-term ${colorComplex}-square piece activity and lasting positional compensation.`,
                habit: 'An exchange sacrifice trades a rook for a minor piece when it shatters the opponent\'s pawn structure, removes a key defender, and yields lasting control of key squares.',
                recommendedMove: bestSan,
                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                squares: [resolvedBest.from, targetSq],
                sans: [bestSan, pawnRecapSan],
                motifs: ['exchange_sacrifice', 'sacrifice', 'pawn_structure'],
                socraticCue: `After they recapture${pawnRecapSan ? ` with ${pawnRecapSan}` : ` on ${targetSq}`}, which shattered pawns or weak ${colorComplex} squares become your long-term targets?`
            }));
        }
    }

    // =========================================================================
    // 7B3. CENTER FORK TRICK (Temporary Nxe4/Nxe5 -> Nxe4 -> d5/d4 Fork!) (Priority 96)
    // =========================================================================
    let centerForkTrickMoveSan = '';
    if(!mateInOneMove && !chess.in_check()) {
        const CENTRAL_PAWN_SQS = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'c5']);
        const CENTRAL_FILES = new Set(['c', 'd', 'e', 'f']);

        // Part A: Setup knight capture (e.g. ...Nxe4 followed by Nxe4 ...d5 forking Ne4 and Bc4)
        const cftCandidates = [];
        const questionAsksCft = /\b(?:center\s+fork|fork\s+trick|sacrific\w*|nxe[45]|nxd[45])\b/i.test(question || '');
        if(resolvedAsked && resolvedAsked.piece === 'n' && resolvedAsked.captured === 'p' && CENTRAL_PAWN_SQS.has(resolvedAsked.to)) {
            cftCandidates.push(resolvedAsked);
        }
        if(resolvedBest && resolvedBest.piece === 'n' && resolvedBest.captured === 'p' && CENTRAL_PAWN_SQS.has(resolvedBest.to)
            && !cftCandidates.some(m => m.san === resolvedBest.san)) {
            cftCandidates.push(resolvedBest);
        }
        if(!cftCandidates.length && questionAsksCft) {
            for(const m of legalMoves) {
                if(m.piece === 'n' && m.captured === 'p' && CENTRAL_PAWN_SQS.has(m.to)) {
                    cftCandidates.push(m);
                }
            }
        }

        let centerForkFound = null;
        for(const cftMove of cftCandidates) {
            chess.move(cftMove);
            const oppReplies = chess.moves({ verbose: true });
            const minorRecap = oppReplies.find(r =>
                r.to === cftMove.to && r.captured && (r.piece === 'n' || r.piece === 'b')
            );
            if(minorRecap) {
                chess.move(minorRecap);
                const ownReplies = chess.moves({ verbose: true });
                for(const pm of ownReplies) {
                    if(pm.piece !== 'p' || pm.captured || !CENTRAL_FILES.has(pm.to[0])) continue;
                    chess.move(pm);
                    const afterForkState = buildBoardState(chess);
                    chess.undo();

                    const [pf, pr] = sqToFR(pm.to);
                    const ownDir = own === 'w' ? 1 : -1;
                    const atkR = pr + ownDir;
                    if(atkR < 0 || atkR > 7) continue;

                    const forkedTargets = [];
                    for(const df of [-1, 1]) {
                        const af = pf + df;
                        if(af < 0 || af > 7) continue;
                        const victim = afterForkState.grid[(atkR << 3) | af];
                        if(victim && victim.color === opp && (victim.type === 'n' || victim.type === 'b')) {
                            forkedTargets.push(victim);
                        }
                    }
                    const hitsRecapturer = forkedTargets.some(t => t.sq === cftMove.to);
                    const pawnDefended = getAttackersOnGrid(afterForkState.grid, pf, pr, own).length > 0;
                    if(forkedTargets.length >= 2 && hitsRecapturer && pawnDefended) {
                        const secondTarget = forkedTargets.find(t => t.sq !== cftMove.to) || forkedTargets[1];
                        centerForkFound = {
                            kind: 'setup',
                            setupMove: cftMove,
                            recapMove: minorRecap,
                            forkMove: pm,
                            secondTarget
                        };
                        break;
                    }
                }
                chess.undo();
            }
            chess.undo();
            if(centerForkFound) break;
        }

        // Part B: Direct central pawn fork completing the trick (e.g. ...d5 forking Ne4 and Bc4 right now!)
        if(!centerForkFound) {
            const directForkCands = [resolvedBest, resolvedAsked].filter(m =>
                m && m.piece === 'p' && !m.captured && CENTRAL_FILES.has(m.to[0])
            );
            for(const pm of directForkCands) {
                chess.move(pm);
                const afterForkState = buildBoardState(chess);
                chess.undo();
                const [pf, pr] = sqToFR(pm.to);
                const ownDir = own === 'w' ? 1 : -1;
                const atkR = pr + ownDir;
                if(atkR < 0 || atkR > 7) continue;
                const forkedTargets = [];
                for(const df of [-1, 1]) {
                    const af = pf + df;
                    if(af < 0 || af > 7) continue;
                    const victim = afterForkState.grid[(atkR << 3) | af];
                    if(victim && victim.color === opp && (victim.type === 'n' || victim.type === 'b')) {
                        forkedTargets.push(victim);
                    }
                }
                const pawnDefended = getAttackersOnGrid(afterForkState.grid, pf, pr, own).length > 0;
                if(forkedTargets.length >= 2 && pawnDefended) {
                    centerForkFound = {
                        kind: 'finish',
                        forkMove: pm,
                        targets: forkedTargets
                    };
                    break;
                }
            }
        }

        if(centerForkFound) {
            if(centerForkFound.kind === 'setup') {
                const { setupMove, recapMove, forkMove, secondTarget } = centerForkFound;
                // Only fire when setupMove is asked, is bestMove, or question asks about Nxe4/sacrifice/center fork
                const relevantSetup = (resolvedBest && resolvedBest.san === setupMove.san)
                    || (resolvedAsked && resolvedAsked.san === setupMove.san)
                    || /\b(?:center\s+fork|fork\s+trick|sacrific\w*|nxe[45]|nxd[45])\b/i.test(question || '');
                if(relevantSetup) {
                    centerForkTrickMoveSan = setupMove.san;
                    concepts.push(makeConcept({
                        id: 'center_fork_trick',
                        title: 'The Center Fork Trick (Temporary Tactic, Not a Sacrifice)',
                        priority: 96,
                        explanation: `${setupMove.san} is the classic Center Fork Trick — it is NOT a real piece sacrifice! After ${recapMove.san}, you immediately play ${forkMove.san} forking their ${PIECE_NAMES[recapMove.piece]} on ${setupMove.to} and ${PIECE_NAMES[secondTarget.type]} on ${secondTarget.sq}, winning the piece right back while seizing the center.`,
                        habit: 'Watch for the Center Fork Trick when an enemy knight and bishop sit loose on the 4th or 5th rank — capturing in the center followed by a central pawn fork immediately regains the piece and takes the center.',
                        recommendedMove: setupMove.san,
                        squares: [setupMove.from, setupMove.to, forkMove.to, secondTarget.sq],
                        sans: [setupMove.san, recapMove.san, forkMove.san],
                        motifs: ['center_fork_trick', 'fork', 'tactic', 'center_control']
                    }));
                }
            } else {
                const { forkMove, targets } = centerForkFound;
                const t1 = targets[0], t2 = targets[1];
                concepts.push(makeConcept({
                    id: 'center_fork_trick',
                    title: 'Complete the Center Fork Trick',
                    priority: 96,
                    explanation: `Play ${forkMove.san} to complete the Center Fork Trick! Pushing ${forkMove.san} forks their ${PIECE_NAMES[t1.type]} on ${t1.sq} and ${PIECE_NAMES[t2.type]} on ${t2.sq}, regaining your piece cleanly while taking over the center.`,
                    habit: 'Watch for the Center Fork Trick when an enemy knight and bishop sit loose on the 4th or 5th rank — a central pawn fork immediately wins back the piece and seizes the center.',
                    recommendedMove: forkMove.san,
                    squares: [forkMove.from, forkMove.to, t1.sq, t2.sq],
                    sans: [forkMove.san],
                    motifs: ['center_fork_trick', 'fork', 'tactic', 'center_control']
                }));
            }
        }
    }

    // 7C. Material Point Math, Queen vs Two Pieces Trade Math & Optional-Trade Stopping ("Grocery Store" Rule)
    {
        const asksQueenForRookMinor = /\b(?:trade|swap|give\s+up|sacrific\w*)\b[^.!?]*\bqueen\b[^.!?]*\brook\b[^.!?]*\b(?:bishop|knight|minor)\b/i.test(question || '');
        const asksQueenForTwoMinors = !asksQueenForRookMinor && /\b(?:trade|swap|give\s+up|sacrific\w*)\b[^.!?]*\bqueen\b[^.!?]*\b(?:two\s+(?:minor|piece|bishop|knight)s?|2\s+(?:minor|piece|bishop|knight)s?|bishop\s+and\s+knight|knight\s+and\s+bishop)\b/i.test(question || '');
        const asksOptionalChain = /\b(?:takes?,?\s*(?:pawn|knight|bishop|rook|queen)\s+takes?|stop\w*\s+ahead|come\s+out\s+ahead)\b/i.test(question || '');

        let mathCand = (resolvedAsked && resolvedAsked.captured && resolvedAsked.san !== centerForkTrickMoveSan) ? resolvedAsked : null;
        if(!mathCand && (asksQueenForRookMinor || asksQueenForTwoMinors)) {
            mathCand = legalMoves.find(m =>
                m.piece === 'q' && m.captured && computeStaticExchangeEval(state, m.from, m.to, m.promotion).score <= -100
            ) || null;
        }
        if(!mathCand && asksOptionalChain) {
            mathCand = legalMoves.find(m =>
                m.captured && SEE_VALUES[m.piece] > SEE_VALUES[m.captured]
                && computeStaticExchangeEval(state, m.from, m.to, m.promotion).score <= -100
            ) || null;
        }

        if(mathCand) {
            const askedSeeInfo = computeStaticExchangeEval(state, mathCand.from, mathCand.to, mathCand.promotion);
            if(askedSeeInfo.score <= -100) {
                const seq = askedSeeInfo.sequence;
                const lostOwn = seq.filter(s => s.color === opp).map(s => s.captured);
                const wonOpp = seq.filter(s => s.color === own).map(s => s.captured);
                const ownPts = lostOwn.reduce((acc, t) => acc + POINT_VALUES[t], 0);
                const oppPts = wonOpp.reduce((acc, t) => acc + POINT_VALUES[t], 0);
                const candSan = mathCand.san;

                // Verify whether opponent is forced to recapture after mathCand
                chess.move(mathCand);
                const oppLegalAfterCand = chess.moves({ verbose: true });
                const oppMustRecapture = chess.in_check() && oppLegalAfterCand.every(m => m.to === mathCand.to);
                chess.undo();
                const isQueenForTwoMinors = lostOwn.includes('q') && ((wonOpp.length >= 2 && oppPts <= 6) || asksQueenForTwoMinors);
                const isQueenForRookMinor = lostOwn.includes('q') && wonOpp.length >= 2 && ownPts > oppPts && !isQueenForTwoMinors;

                let explanation = '';
                if(isQueenForTwoMinors) {
                    const wonDesc = wonOpp.length >= 2
                        ? wonOpp.map(t => `${PIECE_NAMES[t]} (${POINT_VALUES[t]})`).join(' + ')
                        : 'two minor pieces (3 + 3)';
                    const shownPts = wonOpp.length >= 2 ? oppPts : 6;
                    const recapNote = oppMustRecapture ? '' : ' — and remember they are not even forced to recapture if they have a stronger move';
                    explanation = `Check the point math before ${candSan}: trading your queen (9) for ${wonDesc} = ${shownPts} comes out way behind (9 vs ${shownPts})${recapNote}! Keep your queen${bestSan && bestSan !== candSan ? ` and play ${bestSan} instead` : ''}.`;
                } else if(isQueenForRookMinor) {
                    const wonDesc = wonOpp.map(t => `${PIECE_NAMES[t]} (${POINT_VALUES[t]})`).join(' + ');
                    const recapNote = oppMustRecapture ? '' : ' (and they are not even forced to keep trading if they have a better reply)';
                    explanation = `Check the point math before ${candSan}: giving up your queen (9) for ${wonDesc} = ${oppPts} comes out behind (9 vs ${oppPts})${recapNote}!${bestSan && bestSan !== candSan ? ` Keep your queen and play ${bestSan} instead.` : ''}`;
                } else if(SEE_VALUES[mathCand.piece] > SEE_VALUES[mathCand.captured] && seq.length >= 2) {
                    const replyPiece = PIECE_NAMES[seq[1].piece];
                    explanation = `Remember trades are optional! Before ${candSan}, notice their ${replyPiece} recaptures on ${mathCand.to} and they can simply stop trading ahead (${oppPts} vs ${ownPts} points).${bestSan && bestSan !== candSan ? ` Play ${bestSan} instead.` : ''}`;
                } else {
                    explanation = `${candSan} loses material once they recapture on ${mathCand.to} (${Math.abs(Math.round(askedSeeInfo.score / 100))} points down).${bestSan && bestSan !== candSan ? ` Go with ${bestSan} instead.` : ''}`;
                }

                concepts.push(makeConcept({
                    id: isQueenForTwoMinors ? 'queen_vs_two_pieces_trade_math' : 'trade_point_math',
                    title: isQueenForTwoMinors ? 'Queen vs. Two Minor Pieces Trade Math (9 vs 6)' : 'Trade Point Math & Stopping Ahead',
                    priority: isQueenForTwoMinors ? 93 : 92,
                    explanation,
                    habit: BEGINNER_ANALOGIES.anti_hope_chess_count_defenders.habit,
                    recommendedMove: bestSan && bestSan !== candSan ? bestSan : '',
                    avoidMove: candSan,
                    squares: [mathCand.from, mathCand.to],
                    sans: [candSan, bestSan],
                    motifs: ['material_math', 'bad_trade', ...((isQueenForTwoMinors || isQueenForRookMinor) ? ['queen_vs_two_pieces_trade_math'] : [])]
                }));
            }
        } else if(asksQueenForTwoMinors && state.byType[own].q.length >= 1) {
            concepts.push(makeConcept({
                id: 'queen_vs_two_pieces_trade_math',
                title: 'Queen vs. Two Minor Pieces Trade Math (9 vs 6)',
                priority: 93,
                explanation: `Check the point math: trading your queen (9) for two minor pieces (3 + 3 = 6) drops 3 full points (9 vs 6)! Keep your queen${bestSan ? ` and play ${bestSan} instead` : ''}.`,
                habit: BEGINNER_ANALOGIES.anti_hope_chess_count_defenders.habit,
                recommendedMove: bestSan,
                squares: [state.byType[own].q[0].sq, resolvedBest?.to],
                sans: [bestSan],
                motifs: ['material_math', 'bad_trade', 'queen_vs_two_pieces_trade_math']
            }));
        } else if(asksQueenForRookMinor && state.byType[own].q.length >= 1) {
            const minorWord = /\bknight\b/i.test(question || '') ? 'knight' : 'bishop';
            concepts.push(makeConcept({
                id: 'trade_point_math',
                title: 'Trade Point Math: Queen vs. Rook and Minor Piece',
                priority: 92,
                explanation: `Check the point math: trading your queen (9) for a rook (5) + ${minorWord} (3) = 8 comes out behind by a point (9 vs 8), and the queen usually dominates open lines.${bestSan ? ` Keep your queen and play ${bestSan} instead.` : ''}`,
                habit: BEGINNER_ANALOGIES.anti_hope_chess_count_defenders.habit,
                recommendedMove: bestSan,
                squares: [state.byType[own].q[0].sq, resolvedBest?.to],
                sans: [bestSan],
                motifs: ['material_math', 'bad_trade', 'queen_vs_two_pieces_trade_math']
            }));
        }
    }

    // 7C2. "6 Does Not Equal 6" Trade (B+N = 6 vs R+P = 6 in opening/middlegame) (Priority 95)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame' && imbalances.material.nonPawnCount >= 6) {
        const asksExplicitSixVsSix = /\b(?:6\s*(?:=|equals?|!=|does\s+not\s+equal)\s*6|3\s*\+\s*3\s*(?:vs\.?|for|against|equals?|=)\s*5\s*\+\s*1|5\s*\+\s*1\s*(?:vs\.?|for|against|equals?|=)\s*3\s*\+\s*3|(?:rook\s+and\s+(?:a\s+)?pawn|r\s*\+\s*p)\s+(?:for|vs\.?|against)\s+(?:two\s+(?:minor|pieces?)|(?:my\s+|a\s+)?(?:bishop\s+and\s+knight|knight\s+and\s+bishop)|b\s*\+\s*n)|(?:two\s+(?:minor|pieces?)|(?:my\s+|a\s+)?(?:bishop\s+and\s+knight|knight\s+and\s+bishop)|b\s*\+\s*n)\s+(?:for|vs\.?|against)\s+(?:their\s+|a\s+)?(?:rook\s+and\s+(?:a\s+)?pawn|r\s*\+\s*p)|minor\s+pieces?\s+for\s+(?:their\s+|a\s+)?rook(?:\s+and\s+(?:a\s+)?pawn)?)\b/i.test(question || '');
        const asksF7F2Six = /\b(?:nxf7|bxf7|nxf2|bxf2)\b/i.test(question || '');
        const asksSixVsSix = asksExplicitSixVsSix || asksF7F2Six;
        const minorOnPawnCand = (resolvedAsked && ['n', 'b'].includes(resolvedAsked.piece) && resolvedAsked.captured === 'p'
            && (resolvedAsked.to === 'f7' || resolvedAsked.to === 'f2' || asksSixVsSix))
            ? resolvedAsked
            : (asksSixVsSix ? legalMoves.find(m => ['n', 'b'].includes(m.piece) && m.captured === 'p' && (m.to === 'f7' || m.to === 'f2')) : null);

        let isSixForSixPattern = false;
        let targetRookSq = '';
        if(minorOnPawnCand) {
            const [tf, tr] = sqToFR(minorOnPawnCand.to);
            const ownMinorsOnSq = getAttackersOnGrid(state.grid, tf, tr, own).filter(a => a.type === 'n' || a.type === 'b');
            const oppDefsOnSq = getAttackersOnGrid(state.grid, tf, tr, opp);
            const oppRookDef = oppDefsOnSq.find(a => a.type === 'r');
            const seeSeq = computeStaticExchangeEval(state, minorOnPawnCand.from, minorOnPawnCand.to, minorOnPawnCand.promotion).sequence;
            const seqWon = seeSeq.filter(s => s.color === own).map(s => s.captured);
            const seqLost = seeSeq.filter(s => s.color === opp).map(s => s.captured);
            const wonRookAndPawn = seqWon.includes('r') && seqWon.includes('p') && seqWon.length === 2;
            const lostTwoMinors = seqLost.filter(t => t === 'n' || t === 'b').length >= 2;
            const isF7F2RookTrap = (minorOnPawnCand.to === 'f7' || minorOnPawnCand.to === 'f2') && ownMinorsOnSq.length >= 2 && Boolean(oppRookDef);
            if((wonRookAndPawn && lostTwoMinors) || isF7F2RookTrap) {
                isSixForSixPattern = true;
                targetRookSq = oppRookDef?.sq || '';
            }
        }

        const candSan = minorOnPawnCand?.san || '';
        const sfRejectsSix = Boolean(
            (!candSan || !resolvedBest || resolvedBest.san !== candSan)
            && (askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= 0 : Boolean(!resolvedBest || !candSan || resolvedBest.san !== candSan))
        );
        if(sfRejectsSix && (isSixForSixPattern || (asksExplicitSixVsSix && state.byType[own].b.length >= 1 && state.byType[own].n.length >= 1 && state.byType[opp].r.length >= 1))) {
            // Also surface a second solid top move (e.g. d3 / O-O) if available and close in eval
            let altSolidSan = '';
            if(Array.isArray(topMoves) && topMoves.length >= 2) {
                const second = resolveMoveFromEntry(legalMoves, topMoves[1]);
                if(second && second.san !== bestSan && second.san !== candSan && !second.captured) {
                    const secCp = typeof topMoves[1]?.cp === 'number' ? topMoves[1].cp
                        : typeof topMoves[1]?.scoreCp === 'number' ? topMoves[1].scoreCp
                            : typeof topMoves[1]?.score?.cp === 'number' ? topMoves[1].score.cp : null;
                    if(bestCp === null || secCp === null || secCp >= bestCp - 35) {
                        altSolidSan = second.san;
                    }
                }
            }
            const avoidClause = candSan ? ` Skip ${candSan} —` : '';
            const recMovesText = bestSan && bestSan !== candSan
                ? (altSolidSan ? `${bestSan} (or ${altSolidSan})` : bestSan)
                : '';
            const recClause = recMovesText ? ` and play ${recMovesText} instead` : '';
            concepts.push(makeConcept({
                id: 'six_not_equal_six_trade',
                title: '"6 Does Not Equal 6": Two Minors Beat Rook + Pawn',
                priority: 95,
                explanation: `"6 does not equal 6" in the opening and middlegame! Even though a rook + pawn (5 + 1 = 6) and a bishop + knight (3 + 3 = 6) add up to the same points on paper, two active minor pieces crush an inactive rook and pawn in the middlegame.${avoidClause} Keep your active minor pieces working together${recClause}!`,
                habit: 'In the opening and middlegame, remember "6 does not equal 6" — two active minor pieces crush an inactive rook and pawn.',
                recommendedMove: bestSan && bestSan !== candSan ? bestSan : '',
                avoidMove: candSan,
                squares: [minorOnPawnCand?.from, minorOnPawnCand?.to, targetRookSq, resolvedBest?.to],
                sans: [bestSan, altSolidSan, candSan],
                motifs: ['material_math', 'six_not_equal_six', 'bad_trade'],
                socraticCue: `Keeping both minor pieces${bestSan ? ` with ${bestSan}` : ''}, which undeveloped minor piece will you develop next to build a real attack?`
            }));
        }
    }

    // 7D. Bad Trade: Active Centralized Piece vs. Asleep Undeveloped Enemy Piece (Priority 86)
    if(resolvedAsked && resolvedAsked.captured
        && ['n', 'b'].includes(resolvedAsked.piece)
        && ['n', 'b'].includes(resolvedAsked.captured)
        && HOME_MINORS[opp].has(resolvedAsked.to)
        && (!resolvedBest || resolvedBest.san !== askedSan)) {
        const moverPiece = state.grid[frToIdx(...sqToFR(resolvedAsked.from))];
        const relRankFromOwn = moverPiece ? (own === 'w' ? moverPiece.r + 1 : 8 - moverPiece.r) : 0;
        const moverMob = moverPiece ? pieceMobility(state, moverPiece) : 0;
        const sfRejectsTrade = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -40 : Boolean(resolvedBest);
        if(moverPiece && relRankFromOwn >= 4 && relRankFromOwn <= 6 && moverMob >= 4 && sfRejectsTrade) {
            const ownWord = PIECE_NAMES[resolvedAsked.piece];
            const oppWord = PIECE_NAMES[resolvedAsked.captured];
            concepts.push(makeConcept({
                id: 'bad_trade_active_vs_asleep',
                title: 'Never Trade an Active Piece for an Asleep Piece',
                priority: 86,
                explanation: `Even though a ${ownWord} and ${oppWord} are both worth 3 points on paper, don't trade your active centralized ${ownWord} on ${resolvedAsked.from} for their asleep ${oppWord} on ${resolvedAsked.to} that hasn't even moved yet! Piece activity beats textbook point values — keep your active piece dominating${bestSan ? ` and play ${bestSan} instead` : ''}.`,
                habit: 'Judge trades by piece activity, not just textbook point values — never swap your best active piece for an undeveloped opponent piece still sleeping on the back rank.',
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest?.to],
                sans: [bestSan, askedSan],
                motifs: ['bad_trade', 'piece_activity', 'imbalances']
            }));
        }
    }

    // Also handle non-mate Danger Levels: own piece attacked, askedMove retreats it, bestMove ignores it with a bigger counterthreat!
    if(!matingMove && ownAttackedPieces.length > 0 && resolvedBest && (bestCp == null || bestCp >= 120)) {
        const atkEntry = ownAttackedPieces[0];
        const bestIgnoresOwnPiece = resolvedBest.from !== atkEntry.piece.sq
            && !atkEntry.attackers.some(a => a.sq === resolvedBest.to);
        if(bestIgnoresOwnPiece) {
            chess.move(resolvedBest);
            const post = buildBoardState(chess);
            chess.undo();
            // Check if bestMove hits an enemy piece worth MORE than our attacked piece (or gives forcing check)
            const biggerTarget = post.pieces[opp].find(p =>
                p.type !== 'k'
                && SEE_VALUES[p.type] > SEE_VALUES[atkEntry.piece.type]
                && getAttackersOnGrid(post.grid, p.f, p.r, own).some(a => a.sq === resolvedBest.to)
            );
            const askedRetreats = Boolean(resolvedAsked && resolvedAsked.from === atkEntry.piece.sq);
            if(biggerTarget && (askedRetreats || (askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -100))) {
                concepts.push(makeConcept({
                    id: 'danger_levels_counterthreat',
                    title: 'Danger Levels: Bigger Counter-Threat',
                    priority: 92,
                    explanation: `Before retreating your attacked ${PIECE_NAMES[atkEntry.piece.type]} on ${atkEntry.piece.sq}, check Danger Levels: ${bestSan} attacks their higher-value ${PIECE_NAMES[biggerTarget.type]} on ${biggerTarget.sq} first!`,
                    habit: BEGINNER_ANALOGIES.danger_levels.habit,
                    recommendedMove: bestSan,
                    avoidMove: askedRetreats ? askedSan : '',
                    squares: [atkEntry.piece.sq, resolvedBest.to, biggerTarget.sq],
                    sans: [bestSan, askedRetreats ? askedSan : ''],
                    motifs: ['danger_levels', 'counterattack']
                }));
            }
        }
    }

    // =========================================================================
    // 7E. ATTACKED PIECE RESCUE PLAN (Queen / Rook / Minor Safe Retreat & Purpose) (Priority 92)
    // =========================================================================
    let rescuedAttackedMoveSan = '';
    if(!mateInOneMove && !chess.in_check() && !isLoneKingBasicMateEndgame && resolvedBest && ['q', 'r', 'b', 'n'].includes(resolvedBest.piece)) {
        const asksRetreatPlan = /\b(?:where\s+(?:should\s+i|do\s+i|to)\s+(?:retreat|move|put|tuck|save)|my\s+(?:queen|rook|bishop|knight)\s+is\s+(?:attacked|under\s+(?:attack|fire)|kicked|chased)|save\s+my\s+(?:queen|rook|bishop|knight)|retreat\s+my\s+(?:queen|rook|bishop|knight)|attacked\s+(?:queen|rook|bishop|knight))\b/i.test(question || '');
        const [fromF, fromR] = sqToFR(resolvedBest.from);
        const oppAtksOnFrom = getAttackersOnGrid(state.grid, fromF, fromR, opp);
        const ownDefsOnFrom = getAttackersOnGrid(state.grid, fromF, fromR, own);
        if(oppAtksOnFrom.length > 0) {
            const cheaperAtk = oppAtksOnFrom.find(a => SEE_VALUES[a.type] < SEE_VALUES[resolvedBest.piece]) || null;
            const nonMutualAtk = oppAtksOnFrom.find(a => a.type !== resolvedBest.piece) || null;
            const isGenuineThreat = Boolean(cheaperAtk)
                || (ownDefsOnFrom.length === 0 && Boolean(nonMutualAtk))
                || asksRetreatPlan;
            const bestSeeRescue = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to, resolvedBest.promotion).score;
            const isSafeRescue = bestSeeRescue >= -20 && (!resolvedBest.captured || !concepts.some(c => c.id === 'free_hanging_piece'));

            if(isGenuineThreat && isSafeRescue) {
                const mainAtk = cheaperAtk || nonMutualAtk || oppAtksOnFrom[0];
                const pieceName = PIECE_NAMES[resolvedBest.piece];
                const atkName = PIECE_NAMES[mainAtk.type];

                chess.move(resolvedBest);
                const postRescue = buildBoardState(chess);
                chess.undo();

                const [toF, toR] = sqToFR(resolvedBest.to);
                const ownDir = own === 'w' ? 1 : -1;
                const toRelRank = own === 'w' ? toR + 1 : 8 - toR;
                const postPiece = postRescue.grid[frToIdx(toF, toR)];
                const mobAfter = postPiece ? pieceMobility(postRescue, postPiece) : 0;

                // Diagnose concrete positional purpose of the safe retreat square!
                const rooksAheadSameFile = resolvedBest.piece === 'q'
                    ? postRescue.byType[own].r.filter(rk => rk.f === toF && (rk.r - toR) * ownDir > 0)
                    : [];
                const createdPin = ['q', 'r', 'b'].includes(resolvedBest.piece)
                    ? sliderPinsFromSquare(postRescue.grid, own, resolvedBest.piece, toF, toR)
                    : null;
                const attackedTargets = postRescue.pieces[opp]
                    .filter(ep => ep.type !== 'k' && attacksPieceFromSquare(postRescue.grid, resolvedBest.piece, own, toF, toR, ep))
                    .sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type]);

                // Check if queen on flank (e.g. Qa5 / Qa4) has an escape diagonal or c6/c3 backup plan
                const isFlankActiveQueen = resolvedBest.piece === 'q' && (toF <= 1 || toF >= 6) && toRelRank >= 4 && mobAfter >= 4;
                const cSupportSq = own === 'b' ? 'c6' : 'c3';
                const hasCPawnPrep = isFlankActiveQueen && toF === 0
                    && state.byType[own].p.some(p => p.f === 2 && ((own === 'b' && p.r === 6) || (own === 'w' && p.r === 1)))
                    && !postRescue.grid[frToIdx(...sqToFR(cSupportSq))];

                let purposeClause = '';
                if(rooksAheadSameFile.length > 0) {
                    const fileChar = FILES[toF];
                    const fileKind = imbalances.openFiles.includes(fileChar)
                        ? 'open'
                        : (imbalances.halfOpenFiles.own.includes(fileChar) ? 'half-open' : '');
                    const rookDesc = rooksAheadSameFile.length >= 2
                        ? `your doubled rooks (${rooksAheadSameFile.map(r => r.sq).join('/')})`
                        : `your rook on ${rooksAheadSameFile[0].sq}`;
                    purposeClause = `lining up safely behind ${rookDesc} on the ${fileKind ? fileKind + ' ' : ''}${fileChar}-file to build a heavy-piece battery`;
                } else if(createdPin) {
                    purposeClause = `staying active while pinning their ${PIECE_NAMES[createdPin.pinned.type]} on ${createdPin.pinned.sq} to their ${PIECE_NAMES[createdPin.target.type]} on ${createdPin.target.sq}`;
                } else if(isFlankActiveQueen) {
                    const targetNote = attackedTargets.length
                        ? ` with pressure on ${attackedTargets[0].sq}`
                        : '';
                    const escapeNote = hasCPawnPrep
                        ? (attackedTargets.length ? ` and an escape path (with ${cSupportSq} ready next)` : ` with an escape path (and ${cSupportSq} ready next)`)
                        : (attackedTargets.length ? ' and safe escape squares' : ' with safe escape squares');
                    purposeClause = `keeping your queen active${targetNote}${escapeNote}`;
                } else if(attackedTargets.length > 0 && toRelRank >= 3) {
                    purposeClause = `staying active and eyeing their ${PIECE_NAMES[attackedTargets[0].type]} on ${attackedTargets[0].sq} from a safe square`;
                } else if(toRelRank <= 2) {
                    const ownKing = postRescue.kings[own];
                    const nearKing = ownKing && chebyshev(toF, toR, ownKing.f, ownKing.r) <= 2;
                    purposeClause = nearKing
                        ? `tucking near your king on ${ownKing.sq} where it bolsters your defense and stays ready to re-enter`
                        : `tucking onto a safe defensive square where it stays out of trouble and ready to re-enter`;
                } else {
                    purposeClause = `keeping your ${pieceName} safe, active, and well-coordinated with your other pieces`;
                }

                rescuedAttackedMoveSan = bestSan;
                concepts.push(makeConcept({
                    id: 'attacked_piece_rescue_plan',
                    title: `Safe Retreat Plan for Your Attacked ${pieceName.charAt(0).toUpperCase() + pieceName.slice(1)}`,
                    priority: 92,
                    explanation: `Your ${pieceName} on ${resolvedBest.from} is under fire from their ${atkName} on ${mainAtk.sq} — retreat safely with ${bestSan}, ${purposeClause}!`,
                    habit: 'When a valuable piece is attacked, pick the safe retreat square that keeps it coordinated with your rooks or keeps active pressure with an escape route.',
                    recommendedMove: bestSan,
                    avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                    squares: [resolvedBest.from, resolvedBest.to, mainAtk.sq, rooksAheadSameFile[0]?.sq, attackedTargets[0]?.sq],
                    sans: [bestSan, (askedSan && askedSan !== bestSan) ? askedSan : ''],
                    motifs: ['attacked_piece', 'safe_retreat', 'piece_activity'],
                    socraticCue: `Once your ${pieceName} lands safely on ${resolvedBest.to}, how do you expect them to reply — and which teammate joins next?`
                }));
            }
        }
    }

    // =========================================================================
    // 8. PLAIN-ENGLISH PROPHYLAXIS (Priority 90-93)
    // =========================================================================
    let prophylaxis = null;
    const isQuietNonCheck = mv => Boolean(mv && !mv.captured && !mv.san.includes('+') && !mv.san.includes('#'));
    const isClassicProphMove = mv => Boolean(mv && (
        mv.piece === 'k'
        || (mv.piece === 'p' && ['a', 'h'].includes(mv.from[0]))
        || (mv.piece === 'r' && (sqToFR(mv.to)[1] === 0 || sqToFR(mv.to)[1] === 7))
    ));
    const hasFlippedTop = Array.isArray(flippedTurnTopMoves) && flippedTurnTopMoves.length > 0;
    let askedProphDeltaCp = typeof askedMoveEval?.deltaCp === 'number' ? askedMoveEval.deltaCp : null;
    if(askedProphDeltaCp === null && resolvedAsked && bestCp !== null) {
        const askedTopMatch = (topMoves || []).find(tm => {
            const m = resolveMoveFromEntry(legalMoves, tm);
            return m && m.san === resolvedAsked.san;
        });
        const askedCpVal = typeof askedMoveEval?.cp === 'number' ? askedMoveEval.cp
            : typeof askedTopMatch?.cp === 'number' ? askedTopMatch.cp
                : typeof askedTopMatch?.scoreCp === 'number' ? askedTopMatch.scoreCp
                    : typeof askedTopMatch?.score?.cp === 'number' ? askedTopMatch.score.cp : null;
        if(askedCpVal !== null) askedProphDeltaCp = askedCpVal - bestCp;
    }
    const questionAsksQuietWhy = Boolean(question && /\b(?:why|slow|passive|quiet|prevent\w*|stop\w*|purpose|idea|prophylax\w*)\b/i.test(question));
    const askedExplicitProphMove = Boolean(
        resolvedAsked && questionAsksQuietWhy && isQuietNonCheck(resolvedAsked)
        && (isClassicProphMove(resolvedAsked)
            || new RegExp(`\\b${stripSanAnnotations(resolvedAsked.san).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(question || ''))
    );
    const prophDeltaFloor = askedExplicitProphMove ? -60 : -25;
    const askedIsBad = Boolean(
        (askedMoveEval && (
            ['blunder', 'mistake'].includes(askedMoveEval.verdict)
            || (askedMoveEval.verdict === 'inaccuracy' && !askedExplicitProphMove)
        ))
        || (askedProphDeltaCp !== null && askedProphDeltaCp < prophDeltaFloor)
        || (bestCp === null && typeof askedMoveEval?.cp === 'number' && askedMoveEval.cp <= (askedExplicitProphMove ? -80 : -40))
        || (resolvedAsked && computeStaticExchangeEval(state, resolvedAsked.from, resolvedAsked.to, resolvedAsked.promotion).score < 0)
    );
    const bestIsCastle = Boolean(
        resolvedBest && (stripSanAnnotations(resolvedBest.san) === 'O-O' || stripSanAnnotations(resolvedBest.san) === 'O-O-O')
    );
    const prophBlockedByQuestion = Boolean(question && (
        /\b(?:open|half[- ]open)\s+file|\brook\s+(?:target|plan|file)\b/i.test(question)
        || /\b(?:castle|fake\s+threat|bluff|grovel|defend\s+passively|push\s+my\s+own)\b/i.test(question)
        || /\bminority\s+attack|queenside\s+plan\b/i.test(question)
    ));
    const askedMatchesBestOrStrong = Boolean(
        (!bestIsCastle || askedExplicitProphMove)
        && (
            !resolvedBest
            || (resolvedAsked && resolvedAsked.san === resolvedBest.san)
            || (askedProphDeltaCp !== null && askedProphDeltaCp >= prophDeltaFloor)
            || (askedExplicitProphMove && askedProphDeltaCp === null)
        )
    );
    const askedIsQuiet = isQuietNonCheck(resolvedAsked)
        && !askedIsBad
        && askedMatchesBestOrStrong
        && (questionAsksQuietWhy || (hasFlippedTop && isClassicProphMove(resolvedAsked)));
    const bestIsQuiet = isQuietNonCheck(resolvedBest) && !bestIsCastle;
    const prophCandidates = [];
    if(askedIsQuiet) prophCandidates.push({ move: resolvedAsked, fromAsked: true });
    if(bestIsQuiet && (!askedIsQuiet || resolvedBest.san !== resolvedAsked.san)) {
        prophCandidates.push({ move: resolvedBest, fromAsked: false });
    }

    const hasHighPriorityOverride = concepts.some(c =>
        c.id === 'castling_rules_myth'
        || c.id === 'removing_defender_deflection_attraction'
        || c.id === 'underpromotion_tactic'
        || c.id === 'perpetual_check_resource'
        || c.id === 'six_not_equal_six_trade'
    );
    if(prophCandidates.length && !prophBlockedByQuestion && (askedIsQuiet || !bestIsCastle) && !mateInOneMove && !chess.in_check() && !hasHighPriorityOverride && imbalances.phase !== 'endgame') {
        for(const { move: prophCandidateMove, fromAsked } of prophCandidates) {
            const prophCandidateSan = prophCandidateMove.san;
            // NEVER let prophylaxis boilerplate hijack an attacked-piece rescue retreat!
            if(rescuedAttackedMoveSan && prophCandidateSan === rescuedAttackedMoveSan) continue;
            const askedWhyQuiet = Boolean(
                (fromAsked && questionAsksQuietWhy)
                || (prophCandidateSan && question && questionAsksQuietWhy && new RegExp(`\\b${prophCandidateSan.replace(/[+#]/g, '')}\\b`).test(question))
            );
            const isClassicProphylacticShape = isClassicProphMove(prophCandidateMove);
            if(!(hasFlippedTop || askedWhyQuiet || isClassicProphylacticShape)) continue;
            const candidateProph = analyzeProphylaxis({
                fen,
                candidateSan: prophCandidateSan,
                flippedTurnTopMoves,
                playerColor: own,
                question,
                eloBand: band,
                _chess: chess,
                _state: state,
                _legalMoves: legalMoves
            });
            if(candidateProph) {
                prophylaxis = candidateProph;
                const strongAutoThreat = prophylaxis.threatKind === 'mate_threat'
                    || prophylaxis.threatKind === 'king_diagonal_unpin'
                    || prophylaxis.threatKind === 'pin_threat'
                    || prophylaxis.threatKind === 'piece_hunt'
                    || prophylaxis.threatKind === 'capture_threat'
                    || prophylaxis.threatKind === 'diagonal_step_off';
                if(hasFlippedTop || askedWhyQuiet || strongAutoThreat) {
                    concepts.push(makeConcept({
                        id: 'plain_english_prophylaxis',
                        title: isDeveloping ? 'Look Both Ways (Stop Their Threat)' : 'Prophylaxis: Stop Their Threat First',
                        priority: (askedWhyQuiet || hasFlippedTop) ? 93 : 89,
                        explanation: prophylaxis.explanation,
                        habit: prophylaxis.habit,
                        recommendedMove: prophCandidateSan,
                        squares: prophylaxis.squares,
                        sans: prophylaxis.sans,
                        motifs: prophylaxis.motifs,
                        socraticCue: prophylaxis.socraticCue || ''
                    }));
                }
                break;
            }
        }
    }

    // 8B. Kingside Prophylaxis: Blunting a Kingside Pawn Storm (e.g. g3 blunting f4/g4 or g6 blunting f5/g5) (Priority 86-95)
    const askedFlankHookVsStorm = Boolean(
        resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured
        && ((own === 'w' && resolvedAsked.to === 'h3') || (own === 'b' && resolvedAsked.to === 'h6'))
        && resolvedBest && resolvedAsked.san !== bestSan
    );
    if((!prophylaxis || askedFlankHookVsStorm) && !mateInOneMove && !chess.in_check() && !hasHighPriorityOverride
        && imbalances.phase !== 'endgame' && imbalances.kingSafety.ownCastleSide === 'kingside'
        && resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured
        && ((own === 'w' && resolvedBest.to === 'g3') || (own === 'b' && resolvedBest.to === 'g6'))) {
        const oppKSideStorm = state.byType[opp].p.filter(p =>
            p.f >= 5 && (opp === 'w' ? (p.r + 1) : (8 - p.r)) >= 4
        );
        const oppKSideAttackers = state.pieces[opp].filter(p =>
            ['q', 'n', 'b', 'r'].includes(p.type) && p.f >= 4
            && ((own === 'w' && p.r <= 4) || (own === 'b' && p.r >= 3))
        );
        if(oppKSideStorm.length > 0 || oppKSideAttackers.length >= 2) {
            const stormDesc = oppKSideStorm.length > 0
                ? oppKSideStorm.map(p => p.sq).join('/')
                : 'kingside advance';
            const controlledBreaks = own === 'w' ? 'f4 and h4' : 'f5 and h5';
            const oppGPawn = state.byType[opp].p.find(p => p.f === 6) || null;
            const pryMove = own === 'w'
                ? (oppGPawn?.sq === 'g4' ? 'gxh3' : 'g4')
                : (oppGPawn?.sq === 'g5' ? 'gxh6' : 'g5');
            const bluntExplanation = askedFlankHookVsStorm
                ? `Skip ${askedSan} — pushing ${askedSan} hands them a hook to pry open your kingside with ${pryMove}! Play the preventive move ${bestSan} instead to blunt their kingside pawn storm (${stormDesc}), controlling ${controlledBreaks} and keeping the lines around your king closed.`
                : `Play the prophylactic move ${bestSan} to blunt their kingside pawn storm (${stormDesc})! Controlling ${controlledBreaks} takes the sting out of their kingside push and keeps the lines around your king closed while your own play takes over.`;
            concepts.push(makeConcept({
                id: 'blunt_kingside_pawn_storm',
                title: `Kingside Prophylaxis: Blunt Their Attack With ${bestSan}`,
                priority: askedFlankHookVsStorm ? 95 : 86,
                explanation: bluntExplanation,
                habit: 'When your opponent prepares a kingside pawn storm, avoid creating flank hooks like h3/h6 — use a timely prophylactic move like g3/g6 to blunt their key break squares and keep lines closed around your king.',
                recommendedMove: bestSan,
                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                squares: [resolvedBest.from, resolvedBest.to, imbalances.kingSafety.ownKingSq, ...(askedFlankHookVsStorm ? [resolvedAsked.to] : []), ...oppKSideStorm.slice(0, 2).map(p => p.sq)],
                sans: [bestSan, askedFlankHookVsStorm ? askedSan : ''],
                motifs: ['prophylaxis', 'king_safety', 'pawn_storm'],
                socraticCue: `Once ${bestSan} blunts their kingside push, where can you create counterplay on the center or queenside next?`
            }));
        }
    }

    // =========================================================================
    // 9. GEOMETRIC ENDGAME DETECTORS (Priority 80-86)
    // =========================================================================
    const nonPawnTotal = imbalances.material.nonPawnCount;
    const ownPawns = state.byType[own].p;
    const oppPawns = state.byType[opp].p;
    const ownRooks = state.byType[own].r;
    const oppRooks = state.byType[opp].r;
    const ownQueens = state.byType[own].q;
    const oppQueens = state.byType[opp].q;

    // 9A. Queen vs 7th-Rank c/f/a/h Pawn Stalemate Draw (Priority 90, or 101 in check)
    if(nonPawnTotal === 1 && oppQueens.length === 1 && ownQueens.length === 0 && ownPawns.length === 1 && oppPawns.length === 0) {
        const pawn = ownPawns[0];
        const isSeventhRank = (own === 'w' && pawn.r === 6) || (own === 'b' && pawn.r === 1);
        const isDrawFile = pawn.f === 0 || pawn.f === 2 || pawn.f === 5 || pawn.f === 7; // a, c, f, h
        if(isSeventhRank && isDrawFile) {
            const promoRank = own === 'w' ? '8' : '1';
            const cornerSq = (pawn.f <= 2) ? `a${promoRank}` : `h${promoRank}`;
            const promoSq = `${FILES[pawn.f]}${promoRank}`;
            const legalCornerMove = legalMoves.find(m => m.piece === 'k' && m.to === cornerSq) || null;
            const cornerMove = legalCornerMove
                || ((resolvedBest && resolvedBest.piece === 'k' && resolvedBest.to !== promoSq) ? resolvedBest : null)
                || legalMoves.find(m => m.piece === 'k' && m.to !== promoSq)
                || null;
            if(cornerMove || state.kings[own]?.sq === cornerSq) {
                let qTakeStalemates = false;
                if(cornerMove) {
                    chess.move(cornerMove);
                    const oppTakesPawn = chess.moves({ verbose: true }).find(m => m.piece === 'q' && m.to === pawn.sq);
                    if(oppTakesPawn) {
                        chess.move(oppTakesPawn);
                        qTakeStalemates = chess.in_stalemate();
                        chess.undo();
                    }
                    chess.undo();
                }
                const fileLetter = FILES[pawn.f];
                const recSan = legalCornerMove ? legalCornerMove.san : (cornerMove?.san || `K${cornerSq}`);
                const qCapLabel = `Qx${pawn.sq}`;
                const askedBlocksPawn = Boolean(resolvedAsked && resolvedAsked.piece === 'k' && resolvedAsked.to === promoSq);
                const cornerTargetSan = `K${cornerSq}`;
                if(qTakeStalemates || legalCornerMove || state.kings[own]?.sq === cornerSq || askedBlocksPawn) {
                    const blockWarn = askedBlocksPawn
                        ? ` Avoid ${askedSan} — stepping in front of your own pawn blocks it and lets their king walk in.`
                        : '';
                    concepts.push(makeConcept({
                        id: 'queen_vs_7th_rank_cf_pawn',
                        title: `Queen vs. 7th-Rank ${fileLetter}-Pawn Stalemate Fortress`,
                        priority: chess.in_check() ? 101 : 90,
                        explanation: `Step into the corner with ${legalCornerMove ? legalCornerMove.san : cornerTargetSan}! Against a 7th-rank ${fileLetter}-pawn, once your king sits on ${cornerSq}, ${qCapLabel} becomes instant stalemate — a classic drawn endgame fortress.${blockWarn}`,
                        habit: 'Against a queen with a 7th-rank rook or bishop pawn (a, c, f, or h), step your king into the corner so capturing the pawn creates instant stalemate.',
                        recommendedMove: recSan,
                        avoidMove: askedBlocksPawn ? askedSan : '',
                        squares: [pawn.sq, cornerSq, cornerMove?.from, cornerMove?.to, oppQueens[0].sq],
                        sans: [recSan, cornerTargetSan, qCapLabel, askedBlocksPawn ? askedSan : ''],
                        motifs: ['endgame', 'stalemate', 'fortress']
                    }));
                }
            }
        }
    } else if(nonPawnTotal === 1 && ownQueens.length === 1 && oppQueens.length === 0 && oppPawns.length === 1 && ownPawns.length === 0) {
        const pawn = oppPawns[0];
        const isSeventhRank = (opp === 'w' && pawn.r === 6) || (opp === 'b' && pawn.r === 1);
        const isDrawFile = pawn.f === 0 || pawn.f === 2 || pawn.f === 5 || pawn.f === 7;
        if(isSeventhRank && isDrawFile) {
            const fileLetter = FILES[pawn.f];
            const oppPromoRank = opp === 'w' ? '8' : '1';
            const oppCornerSq = (pawn.f <= 2) ? `a${oppPromoRank}` : `h${oppPromoRank}`;
            concepts.push(makeConcept({
                id: 'queen_vs_7th_rank_cf_pawn',
                title: `Queen vs. 7th-Rank ${fileLetter}-Pawn Stalemate Draw`,
                priority: 88,
                explanation: `A 7th-rank ${fileLetter}-pawn against a queen is normally a theoretical stalemate draw — if their king steps into ${oppCornerSq}, Qx${pawn.sq} stalemates them unless your own king is close enough to force mate.${bestSan ? ` Try ${bestSan}.` : ''}`,
                habit: 'Against a 7th-rank rook or bishop pawn (a, c, f, or h), watch for corner stalemate tricks — only a nearby winning king can break the fortress.',
                recommendedMove: bestSan,
                squares: [pawn.sq, oppCornerSq, state.kings[opp]?.sq, ownQueens[0].sq],
                sans: [bestSan, `Qx${pawn.sq}`],
                motifs: ['endgame', 'stalemate', 'fortress']
            }));
        }
    }

    // 9B. Lucena Bridge & Philidor Defense (Pure R+P vs R) (Priority 87)
    if(nonPawnTotal === 2 && ownRooks.length === 1 && oppRooks.length === 1) {
        // Lucena Bridge (attacking side with 1 pawn on 7th/2nd rank, own king directly in front, enemy king cut off by 1+ file)
        if(ownPawns.length === 1 && oppPawns.length === 0) {
            const pawn = ownPawns[0];
            const ownKing = state.kings[own];
            const oppKing = state.kings[opp];
            const isSeventh = (own === 'w' && pawn.r === 6) || (own === 'b' && pawn.r === 1);
            const promoR = own === 'w' ? 7 : 0;
            const bridgeR = own === 'w' ? 3 : 4; // 4th rank for White (r=3), 5th rank for Black (r=4)
            const altBridgeR = own === 'w' ? 4 : 3;
            const kingInFront = ownKing && ownKing.r === promoR && ownKing.f === pawn.f;
            const oppCutOffBy1Plus = oppKing && Math.abs(oppKing.f - pawn.f) >= 1;
            const oppCutOffBy2 = oppKing && Math.abs(oppKing.f - pawn.f) >= 2;

            if(isSeventh && kingInFront && oppCutOffBy1Plus) {
                const legalBridgeMove = legalMoves.find(m =>
                    m.piece === 'r' && sqToFR(m.to)[1] === bridgeR
                    && computeStaticExchangeEval(state, m.from, m.to).score >= 0
                ) || null;
                const legalPushOffCheck = !oppCutOffBy2
                    ? (legalMoves.find(m => m.piece === 'r' && m.san.includes('+') && computeStaticExchangeEval(state, m.from, m.to).score >= 0) || null)
                    : null;
                const lucenaMove = resolvedBest || legalPushOffCheck || legalBridgeMove || null;
                if(lucenaMove) {
                    const [lToF, lToR] = sqToFR(lucenaMove.to);
                    const buildsBridge = lucenaMove.piece === 'r' && (lToR === bridgeR || lToR === altBridgeR);
                    const pushesKingOff = lucenaMove.piece === 'r' && (lucenaMove.san.includes('+') || Math.abs(lToF - pawn.f) === 1) && !buildsBridge;
                    const stepsOutWithBridge = (ownRooks[0].r === bridgeR || ownRooks[0].r === altBridgeR) && lucenaMove.piece === 'k';

                    const chosenMove = (buildsBridge || pushesKingOff || stepsOutWithBridge)
                        ? lucenaMove
                        : (legalBridgeMove || legalPushOffCheck || lucenaMove);
                    const chosenIsBridge = chosenMove.piece === 'r' && (sqToFR(chosenMove.to)[1] === bridgeR || sqToFR(chosenMove.to)[1] === altBridgeR);
                    const chosenPushesOff = chosenMove.piece === 'r' && !chosenIsBridge && (chosenMove.san.includes('+') || !oppCutOffBy2);
                    const rankLabel = own === 'w' ? '4th' : '5th';
                    const bridgeExample = legalBridgeMove?.san || `your rook to the ${rankLabel} rank`;
                    const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'endgame' });
                    const recSan = chosenMove.san;
                    const askedPrematureKingStep = Boolean(
                        resolvedAsked && resolvedAsked.piece === 'k' && chosenMove.piece === 'r'
                    );
                    let rearCheckSan = '';
                    if(askedPrematureKingStep) {
                        chess.move(resolvedAsked);
                        const [kToF] = sqToFR(resolvedAsked.to);
                        const oppChecks = chess.moves({ verbose: true }).filter(m => m.piece === 'r' && m.san.includes('+'));
                        const fileRearCheck = oppChecks.find(m => sqToFR(m.to)[0] === kToF) || oppChecks[0] || null;
                        if(fileRearCheck) rearCheckSan = fileRearCheck.san;
                        chess.undo();
                    }
                    const baseLucenaExpl = isBeginner
                        ? `Use the winning bridge technique with ${recSan} so your rook can step in and block their rear checks when your king walks out from ${ownKing.sq} in front of the ${pawn.sq} pawn.`
                        : chosenPushesOff
                            ? `Start the Lucena technique with ${recSan} to push their king further away from the ${pawn.sq} pawn, then lift your rook to the ${rankLabel} rank (${bridgeExample}) to build the bridge that shields your king from rear checks.`
                            : stepsOutWithBridge && !chosenIsBridge
                                ? `With your rook already on the ${rankLabel}-rank bridge, step your king out from ${ownKing.sq} with ${recSan} — your rook will step across to shield against their rear checks so the ${pawn.sq} pawn promotes!`
                                : `Build the Lucena bridge with ${recSan}! Lifting your rook to the ${rankLabel} rank lets it step across and shield your king from vertical rear checks once you step out from ${ownKing.sq}.`;
                    const lucenaExpl = askedPrematureKingStep
                        ? `Stepping out immediately with ${askedSan} runs into rear checks${rearCheckSan ? ` (${rearCheckSan})` : ''}. Instead, ${baseLucenaExpl[0].toLowerCase()}${baseLucenaExpl.slice(1)}`
                        : baseLucenaExpl;
                    concepts.push(makeConcept({
                        id: 'lucena_bridge',
                        title: isBeginner ? 'Winning Rook & Pawn Endgame' : 'Lucena Position: Build the Bridge',
                        priority: 87,
                        explanation: lucenaExpl,
                        habit: guidance.habit,
                        recommendedMove: recSan,
                        avoidMove: askedPrematureKingStep ? askedSan : '',
                        squares: [pawn.sq, ownKing.sq, chosenMove.from, chosenMove.to],
                        sans: [recSan, ...(legalBridgeMove && legalBridgeMove.san !== recSan ? [legalBridgeMove.san] : []), ...(askedPrematureKingStep ? [askedSan] : []), ...(rearCheckSan ? [rearCheckSan] : [])],
                        motifs: ['endgame', 'lucena', 'rook_endgame'],
                        socraticCue: `Once your rook builds the ${rankLabel}-rank bridge and your king steps out from ${ownKing.sq}, which square on that rank does your rook step to when they check from behind?`
                    }));
                }
            }
        }

        // Philidor Defense (defending side against 1 enemy pawn)
        // Fires BOTH when rook is already on 6th/3rd rank AND when still on back rank (a8/b8/a1/b1) while pawn <= 5th/4th rank!
        if(oppPawns.length === 1 && ownPawns.length === 0) {
            const pawn = oppPawns[0];
            const ownKing = state.kings[own];
            const oppDir = opp === 'w' ? 1 : -1;
            const pawnRankFromOpp = opp === 'w' ? pawn.r + 1 : 8 - pawn.r;
            const kingInFront = ownKing && (ownKing.r - pawn.r) * oppDir > 0 && Math.abs(ownKing.f - pawn.f) <= 2;
            const thirdRankFromOwn = own === 'w' ? 2 : 5; // rank 3 for White (r=2), rank 6 for Black (r=5)
            const enemyBackR = opp === 'w' ? 0 : 7;
            const ownRook = ownRooks[0];
            const rookAlreadyOnCutoff = ownRook.r === thirdRankFromOwn;

            if(kingInFront) {
                const legalCutoffMove = legalMoves.find(m =>
                    m.piece === 'r' && sqToFR(m.to)[1] === thirdRankFromOwn
                    && computeStaticExchangeEval(state, m.from, m.to).score >= 0
                ) || null;
                const legalRearMove = legalMoves.find(m =>
                    m.piece === 'r' && sqToFR(m.to)[1] === enemyBackR
                    && computeStaticExchangeEval(state, m.from, m.to).score >= 0
                ) || null;

                let philMove = null;
                let phaseMode = '';
                if(pawnRankFromOpp <= 5) {
                    if(resolvedBest && resolvedBest.piece === 'r' && sqToFR(resolvedBest.to)[1] === thirdRankFromOwn) {
                        philMove = resolvedBest;
                        phaseMode = rookAlreadyOnCutoff ? 'hold_cutoff' : 'put_cutoff';
                    } else if(rookAlreadyOnCutoff && (resolvedBest || legalCutoffMove)) {
                        philMove = resolvedBest || legalCutoffMove;
                        phaseMode = 'hold_cutoff';
                    } else if(legalCutoffMove) {
                        philMove = legalCutoffMove;
                        phaseMode = 'put_cutoff';
                    }
                } else {
                    if(resolvedBest && resolvedBest.piece === 'r'
                        && (sqToFR(resolvedBest.to)[1] === enemyBackR || (sqToFR(resolvedBest.to)[1] - pawn.r) * oppDir <= -3 || resolvedBest.san.includes('+'))) {
                        philMove = resolvedBest;
                        phaseMode = 'rear_checks';
                    } else if(legalRearMove) {
                        philMove = legalRearMove;
                        phaseMode = 'rear_checks';
                    }
                }

                if(philMove && phaseMode) {
                    const rankNum = thirdRankFromOwn + 1;
                    const rankSuffix = rankNum === 3 ? '3rd' : `${rankNum}th`;
                    const backRankNum = enemyBackR + 1;
                    const rookFileChar = FILES[ownRook.f];
                    const cutoffFileChar = phaseMode === 'put_cutoff' ? FILES[sqToFR(philMove.to)[0]] : rookFileChar;
                    const cutoffRookSan = rookAlreadyOnCutoff
                        ? `R${rookFileChar}${rankNum}`
                        : (legalCutoffMove?.san || `R${rookFileChar}${rankNum}`);
                    const rearRookSan = phaseMode === 'rear_checks'
                        ? philMove.san
                        : `R${cutoffFileChar}${backRankNum}`;
                    const pawnTargetSq = `${FILES[pawn.f]}${rankNum}`;
                    const recSan = philMove.san;
                    const askedToRank = resolvedAsked ? sqToFR(resolvedAsked.to)[1] : -1;
                    const askedDropsToBackRank = Boolean(
                        pawnRankFromOpp <= 5 && resolvedAsked && resolvedAsked.piece === 'r'
                        && resolvedAsked.san !== recSan
                        && askedToRank === enemyBackR
                        && askedToRank !== thirdRankFromOwn
                    );
                    const askedPrematureCheck = Boolean(
                        pawnRankFromOpp <= 5 && resolvedAsked && resolvedAsked.piece === 'r'
                        && resolvedAsked.san !== recSan
                        && !askedDropsToBackRank
                        && askedToRank !== thirdRankFromOwn
                        && resolvedAsked.san.includes('+')
                    );
                    const askedPrematureRear = askedDropsToBackRank || askedPrematureCheck;
                    const prematureLead = askedDropsToBackRank
                        ? `Not yet — dropping to the back rank early with ${askedSan} lets their king step onto ${pawnTargetSq} in front of the pawn! `
                        : askedPrematureCheck
                            ? `Not yet — giving premature checks with ${askedSan} instead of holding the ${rankSuffix} rank lets their king step onto ${pawnTargetSq} in front of the pawn! `
                            : '';
                    const philHabit = `In the Philidor defense, follow both stages: (1) put your rook on the ${rankSuffix} rank (${cutoffRookSan}) as a wall to stop the enemy king from stepping in front of the pawn, and (2) wait until their pawn pushes to the ${rankSuffix} rank (${pawnTargetSq}, blocking their own king's shelter) — ONLY THEN swing your rook to the back rank (${rearRookSan}) for endless rear checks.`;
                    const holdStage1Clause = (philMove.piece === 'r' && sqToFR(philMove.to)[1] === thirdRankFromOwn)
                        ? `Stage 1: Keeping your rook on the ${rankSuffix} rank (${recSan}) cuts off their king on the ${rankSuffix} rank, stopping it from stepping in front of the ${pawn.sq} pawn.`
                        : `Stage 1: Your rook on ${ownRook.sq} (${cutoffRookSan}) already cuts their king off on the ${rankSuffix} rank, stopping it from stepping in front of the ${pawn.sq} pawn.`;
                    const explanation = phaseMode === 'rear_checks'
                        ? `Finish the two-stage Philidor defense with ${recSan}! Stage 1 (holding the ${rankSuffix} rank with ${cutoffRookSan} to cut off their king) is complete because their ${pawn.sq} pawn has now pushed onto the ${rankSuffix} rank, blocking their own king's shelter — triggering Stage 2: swing your rook to the back rank (${recSan}) to deliver endless rear checks!`
                        : phaseMode === 'hold_cutoff'
                            ? `${prematureLead}Hold the two-stage Philidor defense with ${recSan}! ${holdStage1Clause} Stage 2: Wait until their pawn pushes onto the ${rankSuffix} rank (${pawnTargetSq}), blocking their own king's shelter — ONLY THEN swing your rook to the back rank (${rearRookSan}) to deliver endless rear checks!`
                            : `${prematureLead}Play the two-stage Philidor defense starting with ${recSan}! Stage 1: Plant your rook on the ${rankSuffix} rank (${recSan}) as a wall to cut off their king on the ${rankSuffix} rank and stop it from stepping in front of the ${pawn.sq} pawn. Stage 2: Wait until their pawn pushes onto the ${rankSuffix} rank (${pawnTargetSq}), blocking their own king's shelter — ONLY THEN swing your rook to the back rank (${rearRookSan}) to deliver endless rear checks!`;
                    const philSocratic = phaseMode === 'rear_checks'
                        ? `When their king steps forward to escape your rear checks, which file can your rook switch to if they try to attack it?`
                        : `While you hold the ${rankSuffix} rank waiting for their pawn to push, which king squares keep you safely in front of the ${pawn.sq} pawn?`;
                    concepts.push(makeConcept({
                        id: 'philidor_defense',
                        title: isBeginner ? 'Two-Stage Rook Cutoff Defense (Philidor)' : 'Philidor Defense (Two Stages)',
                        priority: 91,
                        explanation,
                        habit: philHabit,
                        recommendedMove: recSan,
                        avoidMove: askedPrematureRear ? askedSan : '',
                        squares: [pawn.sq, ownKing.sq, philMove.from, philMove.to],
                        sans: [recSan, askedPrematureRear ? askedSan : ''],
                        motifs: ['endgame', 'philidor', 'rook_endgame'],
                        socraticCue: philSocratic
                    }));
                }
            }
        }
    }

    // 9C. Rook Behind Passed Pawn (Tarrasch Rule) (Priority 84)
    if((ownRooks.length >= 1 || oppRooks.length >= 1) && ownQueens.length === 0 && oppQueens.length === 0) {
        const allPassers = [
            ...imbalances.passedPawns.own.map(sq => ({ sq, color: own })),
            ...imbalances.passedPawns.opp.map(sq => ({ sq, color: opp }))
        ];
        if(resolvedBest && resolvedBest.piece === 'r') {
            const [toF, toR] = sqToFR(resolvedBest.to);
            for(const passer of allPassers) {
                const [pF, pR] = sqToFR(passer.sq);
                if(toF !== pF) continue;
                const pDir = passer.color === 'w' ? 1 : -1;
                const isBehind = (toR - pR) * pDir < 0;
                if(isBehind) {
                    const askedInFront = Boolean(resolvedAsked && resolvedAsked.piece === 'r'
                        && sqToFR(resolvedAsked.to)[0] === pF && (sqToFR(resolvedAsked.to)[1] - pR) * pDir > 0);
                    const whose = passer.color === own ? 'your' : 'their';
                    concepts.push(makeConcept({
                        id: 'rook_behind_passed_pawn',
                        title: 'Rook Behind the Passed Pawn',
                        priority: 84,
                        explanation: `Rooks belong behind passed pawns! ${bestSan} places your rook behind ${whose} passed pawn on ${passer.sq} so it keeps maximum range as the pawn advances${askedInFront ? `, instead of getting cramped in front with ${askedSan}` : ''}.`,
                        habit: 'Put rooks behind passed pawns — both yours and theirs — so your rook gains scope as the pawn moves instead of getting trapped in front.',
                        recommendedMove: bestSan,
                        avoidMove: askedInFront ? askedSan : '',
                        squares: [passer.sq, resolvedBest.from, resolvedBest.to],
                        sans: [bestSan, askedInFront ? askedSan : ''],
                        motifs: ['endgame', 'rook_behind_passer', 'passed_pawn']
                    }));
                    break;
                }
            }
        } else if(resolvedAsked && resolvedAsked.piece === 'r' && (!resolvedBest || resolvedBest.san !== askedSan)) {
            const [aF, aR] = sqToFR(resolvedAsked.to);
            for(const passer of allPassers) {
                const [pF, pR] = sqToFR(passer.sq);
                const pDir = passer.color === 'w' ? 1 : -1;
                if(aF === pF && (aR - pR) * pDir > 0) {
                    const whose = passer.color === own ? 'your' : 'their';
                    concepts.push(makeConcept({
                        id: 'rook_behind_passed_pawn',
                        title: 'Avoid Parking Your Rook in Front of a Passed Pawn',
                        priority: 84,
                        explanation: `Rooks belong behind passed pawns, not in front! Putting your rook in front of ${whose} ${passer.sq} pawn with ${askedSan} cramps its scope as the pawn advances${bestSan ? ` — play ${bestSan} instead` : ''}.`,
                        habit: 'Put rooks behind passed pawns — both yours and theirs — so your rook gains scope as the pawn moves instead of getting trapped in front.',
                        recommendedMove: bestSan,
                        avoidMove: askedSan,
                        squares: [passer.sq, resolvedAsked.to, resolvedBest?.to],
                        sans: [bestSan, askedSan],
                        motifs: ['endgame', 'rook_behind_passer', 'passed_pawn']
                    }));
                    break;
                }
            }
        }
    }

    // 9D. Rule of the Square & K+P Opposition (Pure King + Pawn Endgames) (Priority 84)
    if(nonPawnTotal === 0 && (ownPawns.length + oppPawns.length) >= 1) {
        const ownKing = state.kings[own];
        const oppKing = state.kings[opp];

        // Rule of the Square: check unblocked own or enemy passed pawn
        let ruleOfSquareFound = false;
        const checkSquareForPawn = (pawnSq, pawnColor) => {
            const [pF, pR] = sqToFR(pawnSq);
            const pDir = pawnColor === 'w' ? 1 : -1;
            const promoR = pawnColor === 'w' ? 7 : 0;
            // Verify path ahead of pawn is clear of pieces
            for(let r = pR + pDir; r >= 0 && r <= 7; r += pDir) {
                if(state.grid[(r << 3) | pF]) return null;
            }
            let stepsToPromote = Math.abs(promoR - pR);
            const startR = pawnColor === 'w' ? 1 : 6;
            if(pR === startR) stepsToPromote -= 1; // double push available
            const defKing = state.kings[otherColor(pawnColor)];
            if(!defKing) return null;
            const kingDist = chebyshev(defKing.f, defKing.r, pF, promoR);
            const pawnToMove = state.turn === pawnColor;
            const outruns = pawnToMove ? (kingDist > stepsToPromote) : (kingDist > stepsToPromote + 1);
            return { pawnSq, pawnColor, stepsToPromote, kingDist, outruns, promoSq: frToSq(pF, promoR), defKing };
        };

        // Own passed pawn outrunning enemy king
        for(const pSq of imbalances.passedPawns.own) {
            const info = checkSquareForPawn(pSq, own);
            const pushMove = (resolvedBest && resolvedBest.piece === 'p' && resolvedBest.from === pSq)
                ? resolvedBest
                : (!resolvedBest ? legalMoves.find(m => m.piece === 'p' && m.from === pSq) : null);
            if(info && info.outruns && pushMove) {
                ruleOfSquareFound = true;
                concepts.push(makeConcept({
                    id: 'rule_of_the_square',
                    title: 'Rule of the Square: Unstoppable Passed Pawn',
                    priority: 84,
                    explanation: `Rule of the Square: count ${info.stepsToPromote} squares from your ${pSq} pawn to ${info.promoSq} and ${info.stepsToPromote} squares sideways toward their king to draw the visual box — their king on ${info.defKing.sq} cannot step inside that box (${info.kingDist} steps away vs ${info.stepsToPromote} pushes), so push ${pushMove.san} straight to promote!`,
                    habit: 'Use the Rule of the Square in pawn races: count the squares from the passed pawn to promotion and the same number sideways toward the defending king — if the king cannot step inside that box, push the pawn straight home.',
                    recommendedMove: pushMove.san,
                    squares: [pSq, pushMove.to, info.promoSq, info.defKing.sq],
                    sans: [pushMove.san],
                    motifs: ['endgame', 'rule_of_the_square', 'passed_pawn']
                }));
                break;
            }
        }

        // Enemy passed pawn: our king must step INTO the square to stop it!
        if(!ruleOfSquareFound) {
            for(const pSq of imbalances.passedPawns.opp) {
                const info = checkSquareForPawn(pSq, opp);
                if(!info) continue;
                const [promoF, promoR] = sqToFR(info.promoSq);
                if(!info.outruns && ownKing) {
                    // Always choose a verified legal 1-square king move that steps inside or stays inside the box!
                    const isGoodCatchStep = mv => {
                        if(!mv || mv.piece !== 'k') return false;
                        const [toF, toR] = sqToFR(mv.to);
                        const distAfter = chebyshev(toF, toR, promoF, promoR);
                        const movesCloser = distAfter < info.kingDist
                            || Math.abs(toF - promoF) < Math.abs(ownKing.f - promoF)
                            || Math.abs(toR - promoR) < Math.abs(ownKing.r - promoR);
                        return distAfter <= info.stepsToPromote && movesCloser;
                    };
                    let catchMove = isGoodCatchStep(resolvedBest) ? resolvedBest : null;
                    if(!catchMove) {
                        const legalKingCatchers = legalMoves
                            .filter(isGoodCatchStep)
                            .sort((a, b) => {
                                const [af, ar] = sqToFR(a.to);
                                const [bf, br] = sqToFR(b.to);
                                return (chebyshev(af, ar, promoF, promoR) - chebyshev(bf, br, promoF, promoR))
                                    || (Math.abs(af - promoF) - Math.abs(bf - promoF));
                            });
                        catchMove = legalKingCatchers[0] || null;
                    }
                    if(catchMove) {
                        ruleOfSquareFound = true;
                        concepts.push(makeConcept({
                            id: 'rule_of_the_square',
                            title: 'Rule of the Square: Step Inside to Catch the Pawn',
                            priority: 86,
                            explanation: `Rule of the Square: count ${info.stepsToPromote} squares from their ${pSq} pawn to ${info.promoSq} and count ${info.stepsToPromote} squares sideways toward your king to draw the visual box — stepping inside with ${catchMove.san} puts your king inside that box so it catches the pawn before it promotes!`,
                            habit: 'Use the Rule of the Square in pawn races: count the squares from the passed pawn to promotion and count the same number sideways toward your king — if your king can step inside that box on its turn, it catches the pawn.',
                            recommendedMove: catchMove.san,
                            squares: [pSq, info.promoSq, catchMove.from, catchMove.to],
                            sans: [catchMove.san],
                            motifs: ['endgame', 'rule_of_the_square', 'passed_pawn']
                        }));
                        break;
                    }
                } else if(info.outruns && /\b(?:race|catch|square|stop|on\s+its\s+own)\b/i.test(question || '')) {
                    ruleOfSquareFound = true;
                    concepts.push(makeConcept({
                        id: 'rule_of_the_square',
                        title: 'Rule of the Square: King Cannot Catch the Pawn',
                        priority: 86,
                        explanation: `By the Rule of the Square, count ${info.stepsToPromote} squares from their ${pSq} pawn to ${info.promoSq} and ${info.stepsToPromote} squares sideways to draw the box — your king on ${info.defKing.sq} cannot step inside that box on its turn (${info.kingDist} steps away vs ${info.stepsToPromote} pushes), so it cannot catch the pawn on its own.${bestSan ? ` Play ${bestSan} instead.` : ''}`,
                        habit: 'Use the Rule of the Square in pawn races: count the squares from the passed pawn to promotion and the same number sideways — if your king cannot step inside that box, look for counterplay instead of chasing.',
                        recommendedMove: bestSan,
                        squares: [pSq, info.promoSq, info.defKing.sq, resolvedBest?.to],
                        sans: [bestSan],
                        motifs: ['endgame', 'rule_of_the_square', 'passed_pawn']
                    }));
                    break;
                }
            }
        }

        // K+P Opposition & King-in-Front
        if(!ruleOfSquareFound && ownKing && oppKing && (ownPawns.length + oppPawns.length) <= 3 && resolvedBest && resolvedBest.piece === 'k') {
            const [toF, toR] = sqToFR(resolvedBest.to);
            const takesDirectOpposition = (toF === oppKing.f && Math.abs(toR - oppKing.r) === 2)
                || (toR === oppKing.r && Math.abs(toF - oppKing.f) === 2);
            const takesDistantOpposition = !takesDirectOpposition
                && ((toF === oppKing.f && Math.abs(toR - oppKing.r) >= 4 && Math.abs(toR - oppKing.r) % 2 === 0)
                    || (toR === oppKing.r && Math.abs(toF - oppKing.f) >= 4 && Math.abs(toF - oppKing.f) % 2 === 0));
            const ownPawn = ownPawns[0];
            const ownDir = own === 'w' ? 1 : -1;
            const leadsInFrontOfPawn = Boolean(ownPawn
                && (toR - ownPawn.r) * ownDir >= 1
                && Math.abs(toF - ownPawn.f) <= 1);
            const askedPushesPawn = Boolean(resolvedAsked && resolvedAsked.piece === 'p');
            const isDefendingLoneKing = ownPawns.length === 0 && oppPawns.length === 1;

            if(takesDirectOpposition || takesDistantOpposition || leadsInFrontOfPawn) {
                const explanation = isBeginner
                    ? `Lead with your king in front of your pawn! Play ${bestSan} so your king clears the road${askedPushesPawn ? ` instead of pushing ${askedSan} too soon` : ''}.`
                    : isDefendingLoneKing
                        ? `Hold the draw by taking opposition with ${bestSan}! Facing their king on ${oppKing.sq} blocks them from claiming the key squares in front of the pawn.`
                        : takesDirectOpposition
                            ? `Take the direct opposition with ${bestSan}! Facing their king on ${oppKing.sq} forces them to give way${askedPushesPawn ? ` — pushing ${askedSan} early lets them blockade a draw` : ''}.`
                            : takesDistantOpposition
                                ? `Take distant opposition with ${bestSan} to control the key squares ahead of the pawn${askedPushesPawn ? ` instead of pushing ${askedSan} prematurely` : ''}.`
                                : `Lead with your king ahead of the pawn with ${bestSan} to control key squares${askedPushesPawn ? ` — pushing ${askedSan} too early throws away the win` : ''}.`;
                const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: 'endgame' });
                concepts.push(makeConcept({
                    id: 'kp_opposition',
                    title: isBeginner ? 'Lead With Your King' : 'King & Pawn Opposition',
                    priority: 84,
                    explanation,
                    habit: guidance.habit,
                    recommendedMove: bestSan,
                    avoidMove: askedPushesPawn ? askedSan : '',
                    squares: [resolvedBest.from, resolvedBest.to, oppKing.sq, ownPawn?.sq],
                    sans: [bestSan, askedPushesPawn ? askedSan : ''],
                    motifs: ['endgame', 'opposition', 'active_king']
                }));
            }
        }
        // Outside Passed Pawn Decoy (Pawn-only endgame wing pawn push creating or advancing an outside passed pawn!) (Priority 95 / 91)
        if(ownKing && oppKing && ownPawns.length >= 2 && oppPawns.length >= 1 && resolvedBest && resolvedBest.piece === 'p') {
            const [bFromF] = sqToFR(resolvedBest.from);
            const [bToF, bToR] = sqToFR(resolvedBest.to);
            const isWingPush = bToF <= 1 || bToF >= 6 || bFromF <= 1 || bFromF >= 6; // a, b, g, or h file
            if(isWingPush) {
                chess.move(resolvedBest);
                const postWing = buildBoardState(chess);
                chess.undo();

                const farOppPawns = postWing.byType[opp].p.filter(p => Math.abs(p.f - bToF) >= 3);
                if(farOppPawns.length >= 1) {
                    const ownDir = own === 'w' ? 1 : -1;
                    let isPasserAfter = true;
                    for(const ep of postWing.byType[opp].p) {
                        if(Math.abs(ep.f - bToF) <= 1 && (ep.r - bToR) * ownDir > 0) {
                            isPasserAfter = false;
                            break;
                        }
                    }
                    const wingFiles = bToF <= 2 ? [0, 1, 2] : [5, 6, 7];
                    const ownWingCount = state.byType[own].p.filter(p => wingFiles.includes(p.f)).length;
                    const oppWingCount = state.byType[opp].p.filter(p => wingFiles.includes(p.f)).length;

                    // Simulate wing pawn breakthrough (e.g. a5 -> bxa5 bxa5) creating an outside passed pawn!
                    let breakLineSans = [];
                    let createsPasserByBreak = false;
                    if(!isPasserAfter) {
                        chess.move(resolvedBest);
                        const oppPawnCaps = chess.moves({ verbose: true }).filter(m => m.piece === 'p' && m.captured && m.to === resolvedBest.to);
                        for(const oppCap of oppPawnCaps) {
                            chess.move(oppCap);
                            const ownPawnRecaps = chess.moves({ verbose: true }).filter(m => m.piece === 'p' && m.captured && m.to === resolvedBest.to);
                            for(const ownRecap of ownPawnRecaps) {
                                chess.move(ownRecap);
                                const afterRecap = buildBoardState(chess);
                                chess.undo();
                                const [rf, rr] = sqToFR(ownRecap.to);
                                const recapIsPassed = afterRecap.byType[opp].p.every(ep => !(Math.abs(ep.f - rf) <= 1 && (ep.r - rr) * ownDir > 0));
                                if(recapIsPassed) {
                                    createsPasserByBreak = true;
                                    breakLineSans = [bestSan, oppCap.san, ownRecap.san];
                                    break;
                                }
                            }
                            chess.undo();
                            if(createsPasserByBreak) break;
                        }
                        if(!createsPasserByBreak) {
                            const attacksWingEnemyPawn = postWing.byType[opp].p.some(ep =>
                                wingFiles.includes(ep.f) && (ep.r - bToR) * ownDir === 1 && Math.abs(ep.f - bToF) === 1
                            );
                            if(attacksWingEnemyPawn && ownWingCount >= oppWingCount) {
                                createsPasserByBreak = true;
                            }
                        }
                        chess.undo();
                    }

                    const createsOutsidePasser = isPasserAfter || ownWingCount > oppWingCount || createsPasserByBreak;

                    if(createsOutsidePasser) {
                        const targetCluster = farOppPawns.map(p => p.sq).slice(0, 3).join('/');
                        const actionWord = isPasserAfter ? 'advance' : 'create';
                        const breakLineText = breakLineSans.length === 3 ? ` (after ${breakLineSans.slice(1).join(', ')})` : '';
                        const oppWingName = bToF <= 2 ? 'kingside' : 'queenside';
                        const isBreakOrContestedWing = createsPasserByBreak || oppWingCount > 0 || Boolean(question && /\b(?:outside\s+passed|decoy|pawn\s+endgame|win\s+this)\b/i.test(question));
                        concepts.push(makeConcept({
                            id: 'outside_passed_pawn_decoy',
                            title: 'Outside Passed Pawn Decoy',
                            priority: isBreakOrContestedWing ? 95 : 91,
                            explanation: `Outside passed pawn decoy! Push ${bestSan}${breakLineText} to ${actionWord} a distant wing passed pawn on the ${FILES[bToF]}-file — it drags their king on ${oppKing.sq} far away to stop it, letting your king on ${ownKing.sq} invade and gobble up their remaining ${oppWingName} pawns (${targetCluster})!`,
                            habit: 'In king-and-pawn endgames, create and push an outside passed pawn as a decoy to drag the enemy king away while your king invades the other wing.',
                            recommendedMove: bestSan,
                            avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                            squares: [resolvedBest.from, resolvedBest.to, ownKing.sq, oppKing.sq, farOppPawns[0].sq],
                            sans: [bestSan, ...breakLineSans],
                            motifs: ['endgame', 'outside_passed_pawn', 'decoy', 'passed_pawn'],
                            socraticCue: `Once their king on ${oppKing.sq} gets dragged over to chase your ${FILES[bToF]}-file decoy pawn, which exact ${oppWingName} pawn will your king attack first?`
                        }));
                    }
                }
            }
        }
    }

    // 9E. Up Material -> Trade Pieces, Keep Pawns (Priority 83)
    if(imbalances.material.diff >= 180 && resolvedBest && !mateInOneMove && !imbalances.ocb.middlegame) {
        const bestTradesPiece = resolvedBest.captured && resolvedBest.captured !== 'p' && resolvedBest.piece !== 'p';
        // Also detect offering a piece trade (moving Q/R/B/N onto a square attacked by enemy same-type piece where it's defended)
        let offersPieceTrade = false;
        if(!bestTradesPiece && ['q', 'r', 'b', 'n'].includes(resolvedBest.piece)) {
            chess.move(resolvedBest);
            const post = buildBoardState(chess);
            chess.undo();
            const [toF, toR] = sqToFR(resolvedBest.to);
            const oppSameTypeAttacks = getAttackersOnGrid(post.grid, toF, toR, opp).some(a => a.type === resolvedBest.piece);
            const ownDefended = getAttackersOnGrid(post.grid, toF, toR, own).length > 0;
            offersPieceTrade = oppSameTypeAttacks && ownDefended;
        }
        if(bestTradesPiece || offersPieceTrade) {
            const askedTradesPawns = Boolean(resolvedAsked && resolvedAsked.piece === 'p' && resolvedAsked.captured === 'p');
            concepts.push(makeConcept({
                id: 'up_material_trade_pieces_not_pawns',
                title: 'Ahead in Material: Trade Pieces, Keep Pawns',
                priority: 83,
                explanation: `You're clearly ahead in material, so trade pieces — not pawns! ${bestSan} simplifies the board and strips away their counterplay${askedTradesPawns ? ` (unlike swapping pawns with ${askedSan})` : ''}.`,
                habit: 'When ahead in material, trade off pieces to kill counterplay while keeping pawns on the board so you can promote.',
                recommendedMove: bestSan,
                avoidMove: askedTradesPawns ? askedSan : '',
                squares: [resolvedBest.from, resolvedBest.to],
                sans: [bestSan, askedTradesPawns ? askedSan : ''],
                motifs: ['simplification', 'material_advantage']
            }));
        }
    }

    // =========================================================================
    // 10. OPENING PRINCIPLES & CASTLING INTO A PAWN STORM (Priority 82-95)
    // =========================================================================
    // 10Z. Castling Into a Ready-Made Pawn Storm (O-O-O vs O-O) (Priority 95)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame') {
        const shortCastle = legalMoves.find(m => m.san === 'O-O') || null;
        const longCastle = legalMoves.find(m => m.san === 'O-O-O') || null;
        const asksAboutCastleChoice = Boolean(
            (resolvedAsked && (resolvedAsked.san === 'O-O' || resolvedAsked.san === 'O-O-O'))
            || (question && /\b(?:castl(?:e|ed|ing)|o-o(?:-o)?|0-0(?:-0)?|queenside|kingside)\b/i.test(question))
        );
        if(shortCastle && longCastle && asksAboutCastleChoice) {
            const inspectWingStorm = wing => {
                const wingFiles = wing === 'queenside' ? [0, 1, 2] : [5, 6, 7];
                const advPawns = state.byType[opp].p.filter(p => {
                    if(!wingFiles.includes(p.f)) return false;
                    const oppRank = opp === 'w' ? p.r + 1 : 8 - p.r;
                    return oppRank >= 4;
                });
                const oppHeavies = [...state.byType[opp].q, ...state.byType[opp].r];
                const ownWingRanks = own === 'w' ? [0, 1, 2] : [5, 6, 7];
                const aimedHeavies = oppHeavies.filter(h =>
                    wingFiles.includes(h.f)
                    || wingFiles.some(wf => ownWingRanks.some(wr => attacksPieceFromSquare(state.grid, h.type, opp, h.f, h.r, { f: wf, r: wr })))
                );
                const hasStorm = advPawns.length >= 2 && (aimedHeavies.length >= 1 || advPawns.some(p => (opp === 'w' ? p.r + 1 : 8 - p.r) >= 5));
                return { hasStorm, advPawns, aimedHeavies };
            };
            const qStorm = inspectWingStorm('queenside');
            const kStorm = inspectWingStorm('kingside');

            let badCastle = null, safeCastle = null, stormInfo = null, stormWing = '', safeWing = '';
            if(qStorm.hasStorm && !kStorm.hasStorm && (resolvedBest?.san === 'O-O' || resolvedAsked?.san === 'O-O-O')) {
                badCastle = longCastle; safeCastle = shortCastle; stormInfo = qStorm; stormWing = 'queenside'; safeWing = 'kingside';
            } else if(kStorm.hasStorm && !qStorm.hasStorm && (resolvedBest?.san === 'O-O-O' || resolvedAsked?.san === 'O-O')) {
                badCastle = shortCastle; safeCastle = longCastle; stormInfo = kStorm; stormWing = 'kingside'; safeWing = 'queenside';
            }
            const sfSupportsSafe = Boolean(
                safeCastle && (
                    resolvedBest?.san === safeCastle.san
                    || (askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -50 && resolvedAsked?.san === badCastle.san)
                    || !resolvedBest
                )
            );
            if(badCastle && safeCastle && stormInfo && sfSupportsSafe) {
                const pawnList = stormInfo.advPawns.map(p => p.sq).join('/');
                const heavyClause = stormInfo.aimedHeavies.length
                    ? ` and heavy pieces (${stormInfo.aimedHeavies.slice(0, 2).map(h => `${PIECE_NAMES[h.type]} on ${h.sq}`).join(' & ')})`
                    : '';
                concepts.push(makeConcept({
                    id: 'castling_into_pawn_storm',
                    title: 'Don\'t Castle Into a Ready-Made Pawn Storm',
                    priority: 95,
                    explanation: `Don't castle into a ready-made pawn storm! Their advanced ${pawnList} pawns${heavyClause} are already aimed straight at the ${stormWing}, so ${badCastle.san} walks your king into their attack — castle safely to the ${safeWing} with ${safeCastle.san} instead!`,
                    habit: 'Before castling, scan both wings and never walk your king into a side where your opponent already has advanced pawns and heavy pieces lined up to attack.',
                    recommendedMove: safeCastle.san,
                    avoidMove: badCastle.san,
                    squares: [safeCastle.to, badCastle.to, ...stormInfo.advPawns.map(p => p.sq), ...stormInfo.aimedHeavies.map(h => h.sq)],
                    sans: [safeCastle.san, badCastle.san],
                    motifs: ['castling', 'pawn_storm', 'king_safety'],
                    socraticCue: `Once your king is tucked safely on the ${safeWing} with ${safeCastle.san}, where will you strike back while their pawns are overextended on the ${stormWing}?`
                }));
            }
        }
    }

    // 10A0. Ignore Fake / Poisoned Threat & Castle Confidently (Priority 98)
    // Fires whenever O-O or O-O-O is #1 (or in topMoves within 35 cp of #1), an enemy piece threatens
    // a player pawn/piece, and simulating castling + enemy capture leaves a tactical counterstrike —
    // even when the student only asks about a passive defense (e.g. e3) without naming O-O/O-O-O yet!
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && !concepts.some(c => c.id === 'castling_rules_myth' || c.id === 'castling_into_pawn_storm')) {
        const isCastleSan = s => {
            const clean = stripSanAnnotations(s);
            return clean === 'O-O' || clean === 'O-O-O';
        };
        let castleCand = (resolvedBest && isCastleSan(resolvedBest.san)) ? resolvedBest : null;
        if(!castleCand && Array.isArray(topMoves) && topMoves.length > 0) {
            for(const tm of topMoves.slice(0, 4)) {
                const cand = resolveMoveFromEntry(legalMoves, tm);
                if(!cand || !isCastleSan(cand.san)) continue;
                const candCp = typeof tm?.cp === 'number' ? tm.cp
                    : typeof tm?.scoreCp === 'number' ? tm.scoreCp
                        : typeof tm?.score?.cp === 'number' ? tm.score.cp : null;
                if(bestCp === null || candCp === null || candCp >= bestCp - 35) {
                    castleCand = cand;
                    break;
                }
            }
        }

        if(castleCand) {
            const castleSan = castleCand.san;
            const asksCastleOrDefend = Boolean(question && (
                /\b(?:castle|o-o(?:-o)?|0-0(?:-0)?)\b/i.test(question)
                || /\b(?:defend\s+passively|passive\s+move|grovel|fake\s+threat|bluff|real\s+threat|actually\s+a\s+threat|have\s+to\s+(?:play\b[^.!?]{0,30}\bto\s+)?(?:defend|protect|guard|save)|must\s+i\s+(?:defend|protect|play\s+a\s+passive)|should\s+i\s+(?:defend|protect)|ignore\s+(?:the|their|that)\s+threat|threat(?:ening)?\s+to\s+take|hanging\s+(?:pawn|piece)|attacked\s+my\s+[a-h][1-8])\b/i.test(question)
            ) && (
                /\b(?:threat|defend|protect|save|hang(?:ing)?|lose|losing|drop(?:ping)?|take|taking|capture|bluff|fake|passive|grovel|ignore|worry|attacked|under\s+attack|pawn)\b/i.test(question)
                || Boolean(resolvedAsked && resolvedAsked.san !== castleSan)
            ));
            const askedPassiveDefenseMove = Boolean(
                resolvedAsked && resolvedAsked.san !== castleSan && !resolvedAsked.captured
                && (resolvedAsked.piece === 'p' || resolvedAsked.piece === 'b' || resolvedAsked.piece === 'n' || resolvedAsked.piece === 'q')
            );

            if(asksCastleOrDefend || askedPassiveDefenseMove) {
                const mentionedSqs = [...((question || '').matchAll(/\b([a-h][1-8])\b/g))].map(m => m[1]);
                const CENTRAL_SQS = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'c5']);

                chess.move(castleCand);
                const postCastleState = buildBoardState(chess);
                const oppCapsAfterCastle = chess.moves({ verbose: true })
                    .filter(m => m.captured)
                    .sort((a, b) => {
                        const am = mentionedSqs.includes(a.to) ? 1 : 0;
                        const bm = mentionedSqs.includes(b.to) ? 1 : 0;
                        if(bm !== am) return bm - am;
                        const ac = CENTRAL_SQS.has(a.to) ? 1 : 0;
                        const bc = CENTRAL_SQS.has(b.to) ? 1 : 0;
                        if(bc !== ac) return bc - ac;
                        const ap = a.captured === 'p' ? 1 : 0;
                        const bp = b.captured === 'p' ? 1 : 0;
                        if(bp !== ap) return bp - ap;
                        return (SEE_VALUES[b.captured] || 100) - (SEE_VALUES[a.captured] || 100);
                    })
                    .slice(0, 4);

                const capAnalyses = [];
                for(const cap of oppCapsAfterCastle) {
                    const seeCap = computeStaticExchangeEval(postCastleState, cap.from, cap.to, cap.promotion).score;
                    chess.move(cap);
                    const afterCapState = buildBoardState(chess);
                    const ownReplies = chess.moves({ verbose: true });
                    let refuteMove = ownReplies.find(r => r.san.endsWith('#')) || null;
                    let refuteKind = refuteMove ? 'mate' : '';

                    if(!refuteMove) {
                        // Check winning recapture on cap.to or higher-value tactical capture
                        const winningCap = ownReplies
                            .filter(r => r.captured)
                            .map(r => ({
                                move: r,
                                see: computeStaticExchangeEval(afterCapState, r.from, r.to, r.promotion).score,
                                val: SEE_VALUES[r.captured] || 100
                            }))
                            .filter(x => x.see >= 0 && (x.move.to === cap.to || x.val >= 300))
                            .sort((a, b) => (b.move.to === cap.to ? 1 : 0) - (a.move.to === cap.to ? 1 : 0) || b.see - a.see || b.val - a.val)[0];
                        if(winningCap && (seeCap < 0 || winningCap.see >= 100)) {
                            refuteMove = winningCap.move;
                            refuteKind = winningCap.move.to === cap.to ? 'recapture' : 'counter_capture';
                        }
                    }
                    if(!refuteMove) {
                        // Check forcing rook/queen/bishop pin along open file/diagonal (e.g. Re1!) or forcing safe check (e.g. Qg6+!)
                        const pinShot = ownReplies.find(r => {
                            if(r.piece !== 'r' && r.piece !== 'q' && r.piece !== 'b') return false;
                            const [rf, rr] = sqToFR(r.to);
                            const [ff, fr] = sqToFR(r.from);
                            const simG = afterCapState.grid.slice();
                            simG[frToIdx(ff, fr)] = null;
                            simG[frToIdx(rf, rr)] = { type: r.piece, color: own, sq: r.to, f: rf, r: rr };
                            const pin = sliderPinsFromSquare(simG, own, r.piece, rf, rr);
                            return Boolean(pin && (pin.absolute || SEE_VALUES[pin.target.type] >= 500)
                                && computeStaticExchangeEval(afterCapState, r.from, r.to).score >= 0);
                        });
                        if(pinShot) {
                            refuteMove = pinShot;
                            refuteKind = 'pin';
                        } else {
                            const safeCheck = ownReplies
                                .filter(r => r.san.includes('+') && computeStaticExchangeEval(afterCapState, r.from, r.to).score >= 0)
                                .sort((a, b) => (SEE_VALUES[b.piece] || 100) - (SEE_VALUES[a.piece] || 100))[0] || null;
                            if(safeCheck) {
                                refuteMove = safeCheck;
                                refuteKind = 'check';
                            }
                        }
                    }
                    if(!refuteMove) {
                        // Check concrete tactical counter-capture of a pawn (e.g. Bxb2 hitting the corner rook or grabbing a key wing/central pawn)
                        const counterPawnCap = ownReplies
                            .filter(r => r.captured === 'p' && r.to !== cap.to)
                            .map(r => ({
                                move: r,
                                see: computeStaticExchangeEval(afterCapState, r.from, r.to, r.promotion).score,
                                attacksHeavy: (() => {
                                    const [rf, rr] = sqToFR(r.to);
                                    const [ff, fr] = sqToFR(r.from);
                                    const simG = afterCapState.grid.slice();
                                    simG[frToIdx(ff, fr)] = null;
                                    simG[frToIdx(rf, rr)] = { type: r.piece, color: own, sq: r.to, f: rf, r: rr };
                                    return afterCapState.pieces[opp].some(ep =>
                                        (ep.type === 'r' || ep.type === 'q')
                                        && attacksPieceFromSquare(simG, r.piece, own, rf, rr, ep)
                                    );
                                })()
                            }))
                            .filter(x => x.see >= 0 && (x.attacksHeavy || x.see >= 100))
                            .sort((a, b) => Number(b.attacksHeavy) - Number(a.attacksHeavy) || b.see - a.see)[0] || null;
                        if(counterPawnCap) {
                            refuteMove = counterPawnCap.move;
                            refuteKind = 'counter_capture';
                        }
                    }
                    chess.undo();

                    const isMentioned = mentionedSqs.includes(cap.to);
                    const isCentral = CENTRAL_SQS.has(cap.to);
                    const score = (isMentioned ? 50 : 0) + (isCentral ? 20 : 0) + (seeCap < 0 ? 15 : 0) + (refuteMove ? 18 : 0);
                    capAnalyses.push({ cap, seeCap, refuteMove, refuteKind, score });
                }
                chess.undo();

                capAnalyses.sort((a, b) => b.score - a.score);
                const mainThreat = capAnalyses[0] || null;
                // Only auto-fire without explicit question phrasing when resolvedAsked actually defends mainThreat.cap.to
                // AND there is a verified tactical counterstrike (so flank pushes like h4 still belong to opening_castle_safety)!
                let askedActuallyDefendsThreat = false;
                if(!asksCastleOrDefend && mainThreat && askedPassiveDefenseMove && resolvedAsked) {
                    const [tf, tr] = sqToFR(mainThreat.cap.to);
                    const defsBefore = getAttackersOnGrid(state.grid, tf, tr, own).length;
                    const atksBefore = getAttackersOnGrid(state.grid, tf, tr, opp).length;
                    chess.move(resolvedAsked);
                    const postAskedDef = buildBoardState(chess);
                    chess.undo();
                    const defsAfter = getAttackersOnGrid(postAskedDef.grid, tf, tr, own).length;
                    const atksAfter = getAttackersOnGrid(postAskedDef.grid, tf, tr, opp).length;
                    askedActuallyDefendsThreat = defsAfter > defsBefore || atksAfter < atksBefore;
                }
                const hasVerifiedTacticalRefutation = Boolean(mainThreat && (mainThreat.refuteMove || mainThreat.seeCap < 0));
                if(asksCastleOrDefend || (askedActuallyDefendsThreat && hasVerifiedTacticalRefutation)) {
                    const avoidPassiveSan = (resolvedAsked && resolvedAsked.san !== castleSan && !resolvedAsked.captured) ? resolvedAsked.san : '';
                    const avoidPassiveClause = avoidPassiveSan ? ` with ${avoidPassiveSan}` : '';
                    const pvFollow = (castleCand === resolvedBest ? bestPvSans[2] : '') || '';

                    let explanation = '';
                    const extraSans = [castleSan];
                    const extraSqs = [castleCand.from, castleCand.to];
                    if(avoidPassiveSan) extraSans.push(avoidPassiveSan);

                    if(mainThreat) {
                        const { cap, seeCap, refuteMove, refuteKind } = mainThreat;
                        extraSans.push(cap.san);
                        extraSqs.push(cap.from, cap.to);
                        if(refuteMove) {
                            extraSans.push(refuteMove.san);
                            extraSqs.push(refuteMove.to);
                        }
                        if(seeCap < 0 && refuteMove) {
                            explanation = `Ignore the fake threat and castle confidently with ${castleSan}! You don't need to defend passively${avoidPassiveClause} — if they grab ${cap.to} with ${cap.san}, ${refuteMove.san} refutes it on the spot and wins material!`;
                        } else if(refuteMove && refuteKind === 'pin') {
                            explanation = `Ignore the poisoned threat and castle confidently with ${castleSan}! You don't need to defend passively${avoidPassiveClause} — if they take on ${cap.to} with ${cap.san}, you punish the greedy grab with ${refuteMove.san} pinning along the open line while your king is already safe!`;
                        } else if(refuteMove) {
                            explanation = `Ignore the poisoned threat and castle confidently with ${castleSan}! You don't need to defend passively${avoidPassiveClause} — if they grab ${cap.to} with ${cap.san}, you strike right back with ${refuteMove.san} while your king is safely tucked away and your rook joins the attack!`;
                        } else {
                            explanation = `Ignore the bluff and castle confidently with ${castleSan}! You don't need to defend passively${avoidPassiveClause} — even if they capture on ${cap.to} with ${cap.san}, ${pvFollow ? `you seize the initiative with ${pvFollow}` : 'your castled king and active pieces seize a strong initiative on the open lines'}!`;
                        }
                    } else {
                        explanation = `Ignore the fake threat and castle confidently with ${castleSan}! You don't need to defend passively${avoidPassiveClause} — castling immediately puts your king in safety and brings your rook into the fight.`;
                    }

                    concepts.push(makeConcept({
                        id: 'ignore_fake_threat_castle',
                        title: 'Ignore the Fake Threat and Castle Confidently',
                        priority: 98,
                        explanation,
                        habit: 'Always calculate whether an opponent\'s capture threat is real or poisoned — don\'t defend passively when castling gets your king safe and lets you punish a greedy grab.',
                        recommendedMove: castleSan,
                        avoidMove: avoidPassiveSan,
                        squares: extraSqs,
                        sans: extraSans,
                        motifs: ['castling', 'fake_threat', 'king_safety', 'tactical_refutation'],
                        socraticCue: `Once ${castleSan} tucks your king away safely, how will you bring your rook and remaining pieces into the center next?`
                    }));
                }
            }
        }
    }

    // Strict board preconditions: NEVER fire when fullmove > 10, and NEVER emit
    // "Put a pawn in the center" when the player already has a center pawn on d4/e4/d5/e5!
    if((imbalances.phase === 'opening' || state.fullmove <= 10) && state.fullmove <= 10 && !mateInOneMove && !chess.in_check()) {
        const homeMinors = HOME_MINORS[own];
        const undevelopedMinors = [...state.byType[own].n, ...state.byType[own].b].filter(p => homeMinors.has(p.sq));
        const hasOwnCenterPawn = state.byType[own].p.some(p => ['d4', 'e4', 'd5', 'e5'].includes(p.sq));

        // 10A. Opening Castle Safety (O-O / O-O-O over flank pawn push)
        if(imbalances.phase === 'opening' && state.fullmove <= 9 && resolvedBest && (resolvedBest.san === 'O-O' || resolvedBest.san === 'O-O-O')) {
            const askedFlankPush = Boolean(resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured
                && ['a', 'b', 'g', 'h'].includes(resolvedAsked.to[0]));
            // Verify on the post-castling board whether 2 rooks actually sit on the back rank with ZERO pieces between them!
            chess.move(resolvedBest);
            const postCastle = buildBoardState(chess);
            chess.undo();
            const backR = own === 'w' ? 0 : 7;
            const backRankRooks = postCastle.byType[own].r
                .filter(rk => rk.r === backR)
                .sort((a, b) => a.f - b.f);
            let rooksConnectedAfterCastle = false;
            if(backRankRooks.length >= 2) {
                const leftF = backRankRooks[0].f;
                const rightF = backRankRooks[backRankRooks.length - 1].f;
                let clearBetween = true;
                for(let f = leftF + 1; f < rightF; f++) {
                    if(postCastle.grid[(backR << 3) | f]) {
                        clearBetween = false;
                        break;
                    }
                }
                rooksConnectedAfterCastle = clearBetween;
            }
            const castleHabit = hasOwnCenterPawn
                ? (rooksConnectedAfterCastle
                    ? 'Tuck your king safely away by castling early and connecting your rooks before pushing wing pawns.'
                    : 'Tuck your king safely away by castling early and activating your rook before pushing wing pawns.')
                : BEGINNER_ANALOGIES.team_sport_opening.habit;
            concepts.push(makeConcept({
                id: 'opening_castle_safety',
                title: 'Castle Early for King Safety',
                priority: askedFlankPush ? 85 : 83,
                explanation: isBeginner
                    ? `Castle with ${bestSan} to tuck your king into its safe house and wake up your rook${askedFlankPush ? ` instead of pushing an edge pawn like ${askedSan}` : ''}!`
                    : rooksConnectedAfterCastle
                        ? `Secure your king with ${bestSan} and connect your rooks before pushing wing pawns${askedFlankPush ? ` like ${askedSan}` : ''}.`
                        : `Castle with ${bestSan} to get your king safe and activate your rook before pushing wing pawns${askedFlankPush ? ` like ${askedSan}` : ''}.`,
                habit: castleHabit,
                recommendedMove: bestSan,
                avoidMove: askedFlankPush ? askedSan : '',
                squares: [resolvedBest.from, resolvedBest.to, resolvedAsked?.to],
                sans: [bestSan, askedFlankPush ? askedSan : ''],
                motifs: ['castling', 'opening', 'king_safety'],
                socraticCue: `Once ${bestSan} gets your king safe, which undeveloped piece is next to join the center?`
            }));
        }

        // 10B. Early Queen Raid / Wandering Warning (first ~10 moves, >= 2 undeveloped minors, evalDrop >= 35 cp)
        if(resolvedAsked && resolvedAsked.piece === 'q' && !resolvedAsked.captured && undevelopedMinors.length >= 2) {
            const askedToR = sqToFR(resolvedAsked.to)[1];
            const backR = own === 'w' ? 0 : 7;
            const sfDislikesQueen = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -35 : true;
            if(Math.abs(askedToR - backR) >= 2 && (!resolvedBest || resolvedBest.san !== askedSan) && sfDislikesQueen) {
                const queenHabit = hasOwnCenterPawn
                    ? 'Develop your knights and bishops off the back rank and castle first before sending your queen out alone.'
                    : BEGINNER_ANALOGIES.team_sport_opening.habit;
                concepts.push(makeConcept({
                    id: 'opening_early_queen_raid',
                    title: 'Avoid Early Queen Wandering',
                    priority: 85,
                    explanation: `Keep your queen home while ${undevelopedMinors.length} minor pieces are still sleeping on the back rank — sending your queen out alone with ${askedSan} lets their minor pieces chase her with free tempo! Develop your knights and bishops and castle first${bestSan ? ` — play ${bestSan} instead` : ''}.`,
                    habit: queenHabit,
                    recommendedMove: bestSan,
                    avoidMove: askedSan,
                    squares: [resolvedAsked.from, resolvedAsked.to, ...undevelopedMinors.map(u => u.sq)],
                    sans: [bestSan, askedSan],
                    motifs: ['early_queen', 'early_queen_wandering', 'opening', 'development']
                }));
            }
        }

        // 10C. Don't Move the Same Piece Twice in the Opening
        if(imbalances.phase === 'opening' && state.fullmove <= 9 && resolvedAsked && (resolvedAsked.piece === 'n' || resolvedAsked.piece === 'b') && !resolvedAsked.captured
            && !homeMinors.has(resolvedAsked.from) && undevelopedMinors.length >= 1) {
            // Only flag if the piece isn't currently attacked!
            const [af, ar] = sqToFR(resolvedAsked.from);
            const isUnderAttack = getAttackersOnGrid(state.grid, af, ar, opp).length > 0;
            const bestDevelopsFresh = Boolean(resolvedBest && (
                homeMinors.has(resolvedBest.from)
                || resolvedBest.san === 'O-O'
                || resolvedBest.san === 'O-O-O'
                || (resolvedBest.piece === 'p' && ['c', 'd', 'e'].includes(resolvedBest.to[0]))
            ));
            if(!isUnderAttack && bestDevelopsFresh && resolvedBest.san !== askedSan) {
                // Check if askedSan is a one-move attack on an enemy piece that simply retreats safely (e.g. Na4 -> Ba7)
                let rimRetreatNote = '';
                const [atf, atr] = sqToFR(resolvedAsked.to);
                const isRimDest = atf === 0 || atf === 7;
                chess.move(resolvedAsked);
                const postAskedTwice = buildBoardState(chess);
                const oppMovesTwice = chess.moves({ verbose: true });
                const attackedOppMinor = postAskedTwice.byType[opp].b.concat(postAskedTwice.byType[opp].n).find(p =>
                    attacksPieceFromSquare(postAskedTwice.grid, resolvedAsked.piece, own, atf, atr, p)
                );
                if(attackedOppMinor) {
                    const safeRetreat = oppMovesTwice.find(m => {
                        if(m.from !== attackedOppMinor.sq || m.captured) return false;
                        const [rf, rr] = sqToFR(m.to);
                        if(attacksPieceFromSquare(postAskedTwice.grid, resolvedAsked.piece, own, atf, atr, { f: rf, r: rr })) return false;
                        return computeStaticExchangeEval(postAskedTwice, m.from, m.to).score >= -20;
                    });
                    if(safeRetreat) {
                        rimRetreatNote = ` After ${askedSan}, they simply retreat with ${safeRetreat.san}${isRimDest ? `, leaving your ${PIECE_NAMES[resolvedAsked.piece]} sidelined on the rim` : ''}, while ${bestSan} develops cleanly and fights for the initiative on your terms.`;
                    }
                }
                chess.undo();
                const devTwiceHabit = hasOwnCenterPawn
                    ? 'Develop every knight and bishop off the back rank once before moving the same piece twice.'
                    : BEGINNER_ANALOGIES.team_sport_opening.habit;
                concepts.push(makeConcept({
                    id: 'opening_dont_move_twice',
                    title: 'Develop Every Piece Once Before Moving Twice',
                    priority: rimRetreatNote ? 88 : 83,
                    explanation: `Don't move your already-developed ${PIECE_NAMES[resolvedAsked.piece]} twice with ${askedSan} while teammates are still sleeping on the back rank — bring out a fresh piece with ${bestSan}!${rimRetreatNote}`,
                    habit: devTwiceHabit,
                    recommendedMove: bestSan,
                    avoidMove: askedSan,
                    squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest.from, resolvedBest.to],
                    sans: [bestSan, askedSan],
                    motifs: ['repeated_opening_piece', 'development', 'opening']
                }));
            }
        }

        // 10D. Opening Pawn-Chain Plan: Central Pawn Support (c3/c6 supporting or preparing d4/d5!)
        if(resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured
            && ((own === 'w' && resolvedBest.to === 'c3') || (own === 'b' && resolvedBest.to === 'c6'))) {
            const dTargetSq = own === 'w' ? 'd4' : 'd5';
            const dStartSq = own === 'w' ? 'd2' : 'd7';
            const oppBreakSq = own === 'w' ? 'c5' : 'c4';
            const hasCenterD = state.grid[frToIdx(...sqToFR(dTargetSq))]?.color === own && state.grid[frToIdx(...sqToFR(dTargetSq))]?.type === 'p';
            const preparingD = state.grid[frToIdx(...sqToFR(dStartSq))]?.color === own && state.grid[frToIdx(...sqToFR(dStartSq))]?.type === 'p';
            const oppPressuresWithC = state.grid[frToIdx(...sqToFR(oppBreakSq))]?.color === opp && state.grid[frToIdx(...sqToFR(oppBreakSq))]?.type === 'p';
            const askedBlocksC = Boolean(resolvedAsked && resolvedAsked.piece === 'n' && resolvedAsked.to === resolvedBest.to);
            if(hasCenterD || preparingD) {
                const recapClause = hasCenterD
                    ? (oppPressuresWithC
                        ? ` so if they play cx${dTargetSq}, you recapture cx${dTargetSq} and keep a rock-solid pawn center`
                        : ` with a rock-solid pawn chain so you can recapture with a pawn if challenged`)
                    : '';
                concepts.push(makeConcept({
                    id: 'opening_central_support',
                    title: `Support the Center With ${bestSan}`,
                    priority: askedBlocksC ? 84 : 82,
                    explanation: hasCenterD
                        ? `${bestSan} reinforces your ${dTargetSq} center pawn${recapClause}${askedBlocksC ? ` instead of blocking your c-pawn with ${askedSan}` : ''}.`
                        : `${bestSan} prepares to push ${dTargetSq} and recapture with a pawn to build a strong pawn center${askedBlocksC ? ` — don't block that c-pawn with ${askedSan}` : ''}.`,
                    habit: getPedagogyGuidance({ eloBand: band, conceptFamily: 'opening' }).habit,
                    recommendedMove: bestSan,
                    avoidMove: askedBlocksC ? askedSan : '',
                    squares: [resolvedBest.from, resolvedBest.to, dTargetSq],
                    sans: [bestSan, askedBlocksC ? askedSan : ''],
                    motifs: ['opening_pawn_chain_plan', 'center_control', 'pawn_structure', 'opening']
                }));
            }
        }
    }

    // 10E. Opening Tempo Punishment (Central pawn push e5/d5/e4/d4 kicking developed enemy knight backward/rim!) (Priority 88)
    if(state.fullmove <= 12 && !mateInOneMove && !chess.in_check()
        && resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured
        && ['e5', 'd5', 'e4', 'd4'].includes(resolvedBest.to)) {
        const [pF, pR] = sqToFR(resolvedBest.to);
        const ownDir = own === 'w' ? 1 : -1;
        const oppDir = opp === 'w' ? 1 : -1;
        const oppBackR = opp === 'w' ? 0 : 7;
        const atkR = pR + ownDir;
        let kickedKnight = null;
        if(atkR >= 0 && atkR <= 7) {
            for(const df of [-1, 1]) {
                const kf = pF + df;
                if(kf < 0 || kf > 7) continue;
                const cell = state.grid[(atkR << 3) | kf];
                if(cell && cell.color === opp && cell.type === 'n' && cell.r !== oppBackR) {
                    kickedKnight = cell;
                    break;
                }
            }
        }
        if(kickedKnight) {
            const pushSee = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to).score;
            if(pushSee >= -20 || (bestCp !== null && bestCp >= 20)) {
                chess.move(resolvedBest);
                const postTempo = buildBoardState(chess);
                const oppReplies = chess.moves({ verbose: true });
                chess.undo();

                const knightMoves = oppReplies.filter(m => m.from === kickedKnight.sq);
                const safeRetreats = knightMoves.filter(m => computeStaticExchangeEval(postTempo, m.from, m.to).score >= -50);
                const forcedBackwardOrRim = safeRetreats.length === 0 || safeRetreats.every(m => {
                    const [mf, mr] = sqToFR(m.to);
                    return mr === oppBackR || mf === 0 || mf === 7 || (mr - kickedKnight.r) * oppDir < 0;
                });

                if(forcedBackwardOrRim) {
                    const homeRetreat = safeRetreats.find(m => sqToFR(m.to)[1] === oppBackR) || null;
                    const rimRetreat = safeRetreats.find(m => [0, 7].includes(sqToFR(m.to)[0])) || null;
                    const retreatDesc = homeRetreat
                        ? `all the way back to ${homeRetreat.to}`
                        : rimRetreat
                            ? `onto the rim (${rimRetreat.to})`
                            : safeRetreats.length > 0
                                ? `backward to ${safeRetreats[0].to}`
                                : 'with no safe forward squares at all';
                    // Identify concrete next developing idea (PV ply 3 or an undeveloped minor/center move)
                    let nextIdea = bestPvSans[2] || '';
                    if(!nextIdea) {
                        const devTargets = own === 'w' ? ['Nf3', 'd4', 'Bc4', 'Nc3'] : ['Nf6', 'd5', 'Bc5', 'Nc6'];
                        const homeMinorsOwn = HOME_MINORS[own];
                        const sleeping = [...state.byType[own].n, ...state.byType[own].b].filter(p => homeMinorsOwn.has(p.sq));
                        if(sleeping.length > 0) {
                            nextIdea = devTargets.find(s => !s.startsWith(resolvedBest.to[0])) || '';
                        }
                    }
                    const isPieceDevelopment = /^(?:[NB]|O-O)/.test(nextIdea);
                    const nextClause = nextIdea
                        ? (isPieceDevelopment
                            ? ` while preparing rapid development like ${nextIdea}`
                            : ` while preparing strong follow-up pressure like ${nextIdea}`)
                        : ' while developing smoothly behind your central wedge';
                    concepts.push(makeConcept({
                        id: 'opening_tempo_punishment',
                        title: `Opening Tempo Punishment: Kick the Knight With ${bestSan}`,
                        priority: 88,
                        explanation: `Seize the center with tempo using ${bestSan}! Pushing ${bestSan} hits their developed knight on ${kickedKnight.sq} and drives it ${retreatDesc}, taking over the center${nextClause}!`,
                        habit: 'In the opening, look for central pawn pushes that kick an enemy knight backward or to the rim — you gain free time and take over the center.',
                        recommendedMove: bestSan,
                        avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                        squares: [resolvedBest.from, resolvedBest.to, kickedKnight.sq, homeRetreat?.to || rimRetreat?.to || safeRetreats[0]?.to],
                        sans: [bestSan, homeRetreat?.san || rimRetreat?.san || safeRetreats[0]?.san || '', nextIdea],
                        motifs: ['opening_tempo', 'center_control', 'opening']
                    }));
                }
            }
        }
    }

    // 10F. Stop Pointless Check Myth (Bb5+ met by c6 / Bb4+ met by c3 in opening) (Priority 90)
    if(state.fullmove <= 10 && !mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && resolvedAsked && resolvedAsked.san.includes('+') && !resolvedAsked.san.includes('#')
        && !resolvedAsked.captured && (resolvedAsked.piece === 'b' || resolvedAsked.piece === 'q')
        && (!resolvedBest || resolvedBest.san !== askedSan)) {
        const sfDislikesPointlessCheck = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -15 : true;
        if(sfDislikesPointlessCheck) {
            chess.move(resolvedAsked);
            const postChk = buildBoardState(chess);
            const oppReplies = chess.moves({ verbose: true });
            chess.undo();

            const [chkF, chkR] = sqToFR(resolvedAsked.to);
            const blockPawn = oppReplies.find(r => {
                if(r.piece !== 'p' || r.captured) return false;
                const [bf, br] = sqToFR(r.to);
                const oppDir = opp === 'w' ? 1 : -1;
                const kicksChecker = (br + oppDir === chkR) && Math.abs(bf - chkF) === 1;
                if(!kicksChecker) return false;
                return computeStaticExchangeEval(postChk, r.from, r.to).score >= 0;
            }) || null;

            if(blockPawn) {
                const strengthensCenter = ['c', 'd', 'e', 'f'].includes(blockPawn.to[0]);
                // Surface a second top developing move if close in eval
                let secondDevSan = '';
                if(Array.isArray(topMoves) && topMoves.length >= 2) {
                    const sec = resolveMoveFromEntry(legalMoves, topMoves[1]);
                    if(sec && sec.san !== bestSan && sec.san !== askedSan && !sec.san.includes('+')) {
                        const secCp = typeof topMoves[1]?.cp === 'number' ? topMoves[1].cp
                            : typeof topMoves[1]?.scoreCp === 'number' ? topMoves[1].scoreCp
                                : typeof topMoves[1]?.score?.cp === 'number' ? topMoves[1].score.cp : null;
                        if(bestCp === null || secCp === null || secCp >= bestCp - 35) {
                            secondDevSan = sec.san;
                        }
                    }
                }
                const recText = bestSan ? (secondDevSan ? `${bestSan} (or ${secondDevSan})` : bestSan) : 'a normal developing move';
                concepts.push(makeConcept({
                    id: 'stop_pointless_check_myth',
                    title: 'Ignore the "Always Check" Myth',
                    priority: 90,
                    explanation: `Drop the "always check" myth — ${askedSan} is a pointless check here! After ${askedSan}, they simply block with ${blockPawn.san}, kicking your ${PIECE_NAMES[resolvedAsked.piece]} on ${resolvedAsked.to} with free tempo${strengthensCenter ? ' while strengthening their center' : ' while gaining free space'}. Develop smoothly with ${recText} instead!`,
                    habit: 'Ignore the "always check" myth — only give check when it wins material, disrupts castling, or forces a real weakness; otherwise a pawn block just helps them develop with tempo.',
                    recommendedMove: bestSan,
                    avoidMove: askedSan,
                    squares: [resolvedAsked.from, resolvedAsked.to, blockPawn.from, blockPawn.to, resolvedBest?.to],
                    sans: [bestSan, secondDevSan, askedSan, blockPawn.san],
                    motifs: ['pointless_check', 'opening', 'development', 'tempo'],
                    socraticCue: `After skipping ${askedSan} and developing with ${bestSan || 'a solid move'}, which remaining minor piece will you bring out next?`
                }));
            }
        }
    }

    // 10G. Poisoned Pawn vs. Development & King Safety (fullmove <= 16) (Priority 97)
    if(state.fullmove <= 16 && !mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && resolvedAsked && resolvedAsked.captured === 'p'
        && resolvedAsked.san !== centerForkTrickMoveSan
        && resolvedBest && resolvedBest.san !== askedSan && !resolvedBest.captured) {
        const [, askedToR] = sqToFR(resolvedAsked.to);
        const toRelRankOwn = own === 'w' ? (askedToR + 1) : (8 - askedToR);
        // NEVER trigger on a normal recapture of a pawn/piece that just captured on that square (e.g. Nxc3 recapturing dxc3)!
        let beforeHadOwnOnSq = false;
        if(beforeFen && typeof beforeFen === 'string') {
            const prevChess = new Chess();
            if(prevChess.load(beforeFen)) {
                const prevCell = prevChess.get(resolvedAsked.to);
                if(prevCell && prevCell.color === own) beforeHadOwnOnSq = true;
            }
        }
        const isNormalRecapture = Boolean(
            toRelRankOwn <= 3
            || beforeHadOwnOnSq
            || (playedMove && playedMove.to === resolvedAsked.to)
            || /\brecaptur\w*\b/i.test(question || '')
            || (imbalances.material.diff <= -100 && toRelRankOwn <= 4)
        );
        const homeMinorsOwn = HOME_MINORS[own];
        const unDevCount = [...state.byType[own].n, ...state.byType[own].b].filter(p => homeMinorsOwn.has(p.sq)).length;
        const behindOrUncastled = imbalances.developmentLead.diff <= -1
            || imbalances.kingSafety.ownUncastledCenter
            || (resolvedAsked.piece === 'q' && unDevCount >= 2);
        const askedSeePawn = computeStaticExchangeEval(state, resolvedAsked.from, resolvedAsked.to, resolvedAsked.promotion).score;
        const sfRejectsGrab = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -35 : true;
        const isNotSimpleImmediateBlunder = askedSeePawn >= 0 || (resolvedAsked.piece === 'q' && askedSeePawn > -100);

        if(!isNormalRecapture && behindOrUncastled && sfRejectsGrab && isNotSimpleImmediateBlunder) {
            const safetyReason = imbalances.kingSafety.ownUncastledCenter
                ? `your king is still uncastled on ${imbalances.kingSafety.ownKingSq}`
                : 'you are behind in development';
            const [af, ar] = sqToFR(resolvedAsked.from);
            const oppAtksOnMover = getAttackersOnGrid(state.grid, af, ar, opp);
            const moverAttackedAndBestRescues = oppAtksOnMover.length > 0 && resolvedBest.from === resolvedAsked.from;
            const actionClause = moverAttackedAndBestRescues
                ? `step your attacked ${PIECE_NAMES[resolvedAsked.piece]} safely back with ${bestSan} instead and put development and king safety first!`
                : `put development and king safety first with ${bestSan}!`;
            concepts.push(makeConcept({
                id: 'poisoned_pawn_vs_development',
                title: 'Development & King Safety Over Poisoned Pawns',
                priority: 97,
                explanation: `Don't grab the poisoned pawn with ${askedSan}! While ${safetyReason}, chasing pawns with your ${PIECE_NAMES[resolvedAsked.piece]} hands them open lines and a dangerous lead in development — ${actionClause}`,
                habit: 'In the opening, put development and king safety ahead of poisoned pawns — grabbing extra pawns while uncastled or behind in development invites a crushing attack.',
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, imbalances.kingSafety.ownKingSq, resolvedBest.to],
                sans: [bestSan, askedSan],
                motifs: ['poisoned_pawn', 'development', 'king_safety', 'opening'],
                socraticCue: `After staying safe with ${bestSan}, which undeveloped piece or castling step finishes securing your king?`
            }));
        }
    }

    // =========================================================================
    // 11. POSITIONAL IMBALANCES & STRATEGIC CONCEPTS (Priority 70-79)
    // =========================================================================

    // 11A. Opposite-Colored Bishops (Middlegame Attack vs Endgame Draw) (Priority 78)
    if(imbalances.ocb.hasOcb) {
        const ownBColor = bishopColorAdj(imbalances.ocb.ownBishop);
        const oppBColor = bishopColorAdj(imbalances.ocb.oppBishop);
        if(imbalances.ocb.middlegame) {
            const askedTradesHeavy = Boolean(resolvedAsked && resolvedAsked.captured && (resolvedAsked.captured === 'q' || resolvedAsked.captured === 'r'));
            const bestKeepsAttack = Boolean(resolvedBest && (!resolvedBest.captured || resolvedBest.captured !== 'q'));
            concepts.push(makeConcept({
                id: 'opposite_colored_bishops',
                title: 'Opposite-Colored Bishops: Keep Heavy Pieces & Attack',
                priority: (askedTradesHeavy && bestKeepsAttack) ? 93 : (askedTradesHeavy ? 79 : 76),
                explanation: askedTradesHeavy
                    ? `With opposite-colored bishops (your ${ownBColor} bishop on ${imbalances.ocb.ownBishop} vs their ${oppBColor} bishop on ${imbalances.ocb.oppBishop}), avoid trading heavy pieces with ${askedSan} — a pure opposite-colored bishop endgame is much easier to draw! Keep pieces on with ${bestSan || 'an attacking move'}.`
                    : `Opposite-colored bishops (your ${ownBColor} bishop on ${imbalances.ocb.ownBishop} vs their ${oppBColor} bishop on ${imbalances.ocb.oppBishop}) supercharge middlegame attacks because their ${oppBColor} bishop can never defend the squares yours attacks — keep heavy pieces on${bestSan && bestKeepsAttack ? ` with ${bestSan}` : ''}.`,
                habit: TRADE_RULES.opposite_colored_bishops.coachHabit,
                recommendedMove: bestSan,
                avoidMove: askedTradesHeavy ? askedSan : '',
                squares: [imbalances.ocb.ownBishop, imbalances.ocb.oppBishop, resolvedBest?.to],
                sans: [bestSan, askedTradesHeavy ? askedSan : ''],
                motifs: ['opposite_colored_bishops', 'imbalances']
            }));
        } else if(imbalances.ocb.endgame) {
            concepts.push(makeConcept({
                id: 'opposite_colored_bishops',
                title: 'Opposite-Colored Bishops Endgame',
                priority: 75,
                explanation: `In a pure opposite-colored bishop endgame (your ${ownBColor} bishop on ${imbalances.ocb.ownBishop} vs their ${oppBColor} bishop on ${imbalances.ocb.oppBishop}), the defender can often blockade on the bishop's color — winning usually requires two far-apart passed pawns.`,
                habit: TRADE_RULES.opposite_colored_bishops.coachHabit,
                recommendedMove: bestSan,
                squares: [imbalances.ocb.ownBishop, imbalances.ocb.oppBishop],
                sans: [bestSan],
                motifs: ['opposite_colored_bishops', 'endgame']
            }));
        }
    }

    // 11B. Permanent Knight Outpost (Priority 77)
    if(imbalances.outposts.ownDetails.length > 0) {
        const bestLandsOnOutpost = resolvedBest && resolvedBest.piece === 'n'
            && imbalances.outposts.own.includes(resolvedBest.to);
        const alreadyOnOutpost = imbalances.outposts.ownDetails.find(o => o.occupiedByOwnKnight);
        // Also check if bestMove trades off the enemy piece defending our permanent outpost
        let tradesOutpostDefender = null;
        if(resolvedBest && resolvedBest.captured && !bestLandsOnOutpost) {
            for(const op of imbalances.outposts.ownDetails) {
                const [of, or] = sqToFR(op.square);
                if(getAttackersOnGrid(state.grid, of, or, opp).some(a => a.sq === resolvedBest.to)) {
                    tradesOutpostDefender = op;
                    break;
                }
            }
        }
        // Check if bestMove reroutes a knight closer to an empty permanent outpost
        let routesToOutpost = null;
        if(resolvedBest && resolvedBest.piece === 'n' && !bestLandsOnOutpost) {
            const [toF, toR] = sqToFR(resolvedBest.to);
            for(const op of imbalances.outposts.ownDetails) {
                if(op.occupiedByOwnPiece) continue;
                const [of, or] = sqToFR(op.square);
                const df = Math.abs(toF - of), dr = Math.abs(toR - or);
                if((df === 1 && dr === 2) || (df === 2 && dr === 1)) {
                    routesToOutpost = op;
                    break;
                }
            }
        }

        if(bestLandsOnOutpost || tradesOutpostDefender || routesToOutpost || alreadyOnOutpost) {
            const targetOutpost = bestLandsOnOutpost ? resolvedBest.to
                : tradesOutpostDefender ? tradesOutpostDefender.square
                    : routesToOutpost ? routesToOutpost.square
                        : alreadyOnOutpost.square;
            const explanation = isBeginner
                ? (bestLandsOnOutpost
                    ? `Park your knight on the safe forward square ${targetOutpost} with ${bestSan} — no enemy pawn can ever kick it away!`
                    : tradesOutpostDefender
                        ? `Trade off their defender of ${targetOutpost} with ${bestSan} so your knight can take over that safe forward square!`
                        : routesToOutpost
                            ? `Move your knight with ${bestSan} heading toward the safe forward square ${targetOutpost} where no enemy pawn can chase it away.`
                            : `Your knight on ${targetOutpost} sits on a super safe forward square where no enemy pawn can drive it away — build around it.`)
                : (bestLandsOnOutpost
                    ? `Anchor your knight on the permanent ${targetOutpost} outpost with ${bestSan} — no enemy pawn can ever kick it off that square!`
                    : tradesOutpostDefender
                        ? `Trade off their defender of the ${targetOutpost} square with ${bestSan} so your knight can take permanent control of that outpost!`
                        : routesToOutpost
                            ? `Reroute your knight with ${bestSan} heading straight for the permanent ${targetOutpost} outpost where no enemy pawn can ever chase it away.`
                            : `Your knight on ${targetOutpost} sits on a monster permanent outpost — no enemy pawn can drive it away, so build around its grip on the board.`);
            concepts.push(makeConcept({
                id: 'permanent_knight_outpost',
                title: isBeginner ? `Safe Knight Square on ${targetOutpost}` : `Permanent Knight Outpost on ${targetOutpost}`,
                priority: bestLandsOnOutpost ? 78 : (tradesOutpostDefender ? 77 : 74),
                explanation,
                habit: isBeginner
                    ? 'Look for safe forward squares deep in the board where no enemy pawn can ever attack your knight.'
                    : IMBALANCE_GUIDANCE.key_files_and_squares.coachHabit,
                recommendedMove: bestSan,
                squares: [targetOutpost, resolvedBest?.from, resolvedBest?.to],
                sans: [bestSan],
                motifs: ['outpost', 'imbalances']
            }));
        }
    }

    // Shared strict helpers for Superior Minor Piece / Tall Pawn detection
    const PASSIVE_KNIGHT_SQUARES = new Set(['b1', 'g1', 'c3', 'f3', 'd2', 'e2', 'b8', 'g8', 'c6', 'f6', 'd7', 'e7']);
    const isStrongMinorKnight = (st, nPiece) => {
        if(!nPiece || nPiece.type !== 'n') return false;
        if(PASSIVE_KNIGHT_SQUARES.has(nPiece.sq)) return false;
        const relR = nPiece.color === 'w' ? (nPiece.r + 1) : (8 - nPiece.r);
        const onOutpost = (nPiece.color === own ? imbalances.outposts.own : imbalances.outposts.opp).includes(nPiece.sq);
        return onOutpost || (relR >= 4 && relR <= 6 && nPiece.f >= 1 && nPiece.f <= 6);
    };
    const isTallPawnBishop = (st, bPiece) => {
        if(!bPiece || bPiece.type !== 'b') return false;
        const bCol = getSquareColor(bPiece.sq);
        const oppCol = bPiece.color === 'w' ? 'b' : 'w';
        const sameColorPawns = st.byType[bPiece.color].p.filter(p => getSquareColor(p.sq) === bCol);
        const centralSame = sameColorPawns.filter(p => p.f >= 2 && p.f <= 5);
        if(sameColorPawns.length < 2) return false;
        const bDir = bPiece.color === 'w' ? 1 : -1;
        const bBackR = bPiece.color === 'w' ? 0 : 7;
        let blockedMainDiagByOwnPawn = false;
        let blockedForwardDiagByPawn = false;
        let hasSafeActiveForwardDiagonal = false;
        let safeSquares = 0;
        let safeForwardSquares = 0;
        let safeNonCapturableSquares = 0;
        for(const [df, dr] of BISHOP_DIRS) {
            let f = bPiece.f + df;
            let r = bPiece.r + dr;
            let step = 1;
            while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
                const cell = st.grid[(r << 3) | f];
                const oppAtks = getAttackersOnGrid(st.grid, f, r, oppCol);
                const ownDefs = getAttackersOnGrid(st.grid, f, r, bPiece.color).filter(a => a.sq !== bPiece.sq);
                const isPawnAttacked = oppAtks.some(a => a.type === 'p');
                const isSafeSq = !isPawnAttacked && (oppAtks.length === 0 || (ownDefs.length > 0 && oppAtks.every(a => SEE_VALUES[a.type] >= SEE_VALUES.b)));
                const isNonCapturableSafe = oppAtks.length === 0;
                if(cell) {
                    if(cell.color === bPiece.color && cell.type === 'p' && step <= 3 && (dr === bDir || (cell.f >= 2 && cell.f <= 5))) {
                        blockedMainDiagByOwnPawn = true;
                    }
                    if(cell.type === 'p' && dr === bDir && step <= 3) {
                        blockedForwardDiagByPawn = true;
                    }
                    if(cell.color !== bPiece.color && isSafeSq) {
                        safeSquares++;
                        if(dr === bDir) safeForwardSquares++;
                        if(isNonCapturableSafe) safeNonCapturableSquares++;
                    }
                    break;
                }
                if(isSafeSq) {
                    safeSquares++;
                    if(dr === bDir) safeForwardSquares++;
                    if(isNonCapturableSafe) safeNonCapturableSquares++;
                    const sqRelR = bPiece.color === 'w' ? (r + 1) : (8 - r);
                    if(dr === bDir && isNonCapturableSafe && ((sqRelR >= 4 && f >= 1 && f <= 6) || (bPiece.r === bBackR && sqRelR >= 3 && step >= 2 && f >= 1 && f <= 6))) {
                        hasSafeActiveForwardDiagonal = true;
                    }
                }
                f += df;
                r += dr;
                step++;
            }
        }
        if(blockedMainDiagByOwnPawn && safeSquares <= 4 && !hasSafeActiveForwardDiagonal) return true;
        if(blockedForwardDiagByPawn && safeForwardSquares <= 4 && !hasSafeActiveForwardDiagonal) return true;
        // Back-rank bishop boxed in (e.g. Bd8 with >=2 same-color pawns and <=4 safe non-capturable squares)
        if(bPiece.r === bBackR && sameColorPawns.length >= 2 && centralSame.length >= 1 && safeNonCapturableSquares <= 4 && !hasSafeActiveForwardDiagonal) return true;
        return false;
    };
    const isBestWingProphPawn = Boolean(
        resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured
        && ['g', 'h', 'f', 'a'].includes(resolvedBest.from[0])
        && ((own === 'w' && sqToFR(resolvedBest.to)[1] === 2) || (own === 'b' && sqToFR(resolvedBest.to)[1] === 5))
    );

    const isPastEarlyOpening = imbalances.phase !== 'opening'
        || (imbalances.developmentLead.ownDeveloped >= 3 && imbalances.developmentLead.oppDeveloped >= 3);

    // 11C. Bad Bishop vs Good Knight (Priority 74-92)
    // Require genuinely hemmed-in bad bishop vs a demonstrably strong knight (avoid false positives & never hijack wing prophylaxis!)
    if(isPastEarlyOpening && !isBestWingProphPawn && ((state.byType[opp].b.length === 1 && state.byType[own].n.length > 0)
        || (imbalances.badBishops.own.length > 0 && imbalances.goodKnights.opp.length > 0))) {
        const oppBadBList = state.byType[opp].b
            .filter(bp => isTallPawnBishop(state, bp))
            .map(bp => bp.sq);
        const ownBadBList = imbalances.badBishops.own.filter(sq => {
            const bp = state.grid[frToIdx(...sqToFR(sq))];
            return bp && pieceMobility(state, bp) <= 5;
        });
        const ownStrongKnights = state.byType[own].n.filter(n => isStrongMinorKnight(state, n));
        const bestKnightAdvancesToDominate = Boolean(
            resolvedBest && resolvedBest.piece === 'n' && !resolvedBest.captured
            && ((own === 'w' ? (sqToFR(resolvedBest.to)[1] + 1) : (8 - sqToFR(resolvedBest.to)[1])) >= 4)
        );
        const askedTradesNForOppBadB = Boolean(resolvedAsked && resolvedAsked.piece === 'n' && oppBadBList.includes(resolvedAsked.to));
        const asksMinorImbalance = /\b(?:bishop|knight|minor\s+piece|tall\s+pawn|imbalance)\b/i.test(question || '');
        const bestIsMinorRelevant = Boolean(resolvedBest && (resolvedBest.piece === 'n' || resolvedBest.piece === 'b'));
        const oppHasBadB = oppBadBList.length > 0
            && (ownStrongKnights.length > 0 || bestKnightAdvancesToDominate || askedTradesNForOppBadB)
            && (askedTradesNForOppBadB || bestIsMinorRelevant || asksMinorImbalance)
            && state.byType[opp].b.length === 1;
        const ownHasBadB = ownBadBList.length > 0 && imbalances.goodKnights.opp.length > 0;
        const badBSq = oppHasBadB ? oppBadBList[0] : (ownBadBList[0] || '');
        const badBPiece = badBSq ? state.grid[frToIdx(...sqToFR(badBSq))] : null;
        const badBColor = bishopColorAdj(badBSq);
        const askedTradesGoodKnightForBadB = Boolean(oppHasBadB && resolvedAsked && resolvedAsked.piece === 'n' && resolvedAsked.to === badBSq);
        const sfDislikesKnightTrade = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -35 : Boolean(resolvedBest && resolvedBest.san !== askedSan);
        const bestTradesBadBishop = Boolean(ownHasBadB && resolvedBest && resolvedBest.from === badBSq && resolvedBest.captured && ['n', 'b'].includes(resolvedBest.captured));

        if(badBSq && badBPiece && badBPiece.type === 'b' && (oppHasBadB || bestTradesBadBishop || (ownHasBadB && resolvedBest && resolvedBest.from === badBSq))) {
            // Detect concrete knight rerouting destination (e.g., Ng2 heading to f4!)
            let rerouteHint = '';
            if(oppHasBadB && resolvedBest && resolvedBest.piece === 'n' && !resolvedBest.captured) {
                const pv3KnightSq = bestPvSans[2] && bestPvSans[2].startsWith('N')
                    ? (bestPvSans[2].match(/([a-h][1-8])/)?.[1] || '')
                    : '';
                if(pv3KnightSq) {
                    rerouteHint = ` (heading toward ${pv3KnightSq})`;
                } else {
                    const [nf, nr] = sqToFR(resolvedBest.to);
                    const badCol = getSquareColor(badBSq);
                    const oppCol = badCol === 'dark' ? 'light' : 'dark';
                    const ownDir = own === 'w' ? 1 : -1;
                    let idealHop = '';
                    for(const [df, dr] of KNIGHT_DIRS) {
                        const tf = nf + df, tr = nr + dr;
                        if(tf < 1 || tf > 6 || tr < 1 || tr > 6) continue;
                        if((tr - nr) * ownDir <= 0) continue;
                        const hopSq = frToSq(tf, tr);
                        if(imbalances.outposts.own.includes(hopSq)) { idealHop = hopSq; break; }
                        if(!idealHop && getSquareColor(hopSq) === oppCol && !state.grid[(tr << 3) | tf]
                            && getAttackersOnGrid(state.grid, tf, tr, opp).every(a => a.type !== 'p')) {
                            idealHop = hopSq;
                        }
                    }
                    if(idealHop) rerouteHint = ` (heading to ${idealHop})`;
                }
            }

            // Read exact piece type from board square so a knight is NEVER mislabeled as a bishop!
            const capturedMinorOnSq = bestTradesBadBishop ? state.grid[frToIdx(...sqToFR(resolvedBest.to))] : null;
            const capturedMinorDesc = capturedMinorOnSq
                ? (capturedMinorOnSq.type === 'b'
                    ? `active ${bishopColorAdj(capturedMinorOnSq.sq)} bishop on ${capturedMinorOnSq.sq}`
                    : `active ${PIECE_NAMES[capturedMinorOnSq.type]} on ${capturedMinorOnSq.sq}`)
                : 'active piece';
            const oppColorOfBadB = getSquareColor(badBSq) === 'dark' ? 'light' : 'dark';
            const strongTallPawnRefusal = askedTradesGoodKnightForBadB && sfDislikesKnightTrade;
            const explanation = oppHasBadB
                ? (strongTallPawnRefusal
                    ? `Don't trade your active knight for their entombed ${badBColor} bishop on ${badBSq} with ${askedSan}! Hemmed in behind its own pawns, their ${badBColor} bishop is just a "tall pawn" — keep your superior knight dominating${bestSan ? ` and play ${bestSan}${rerouteHint} instead` : ''}!`
                    : `Their ${badBColor} bishop on ${badBSq} is a bad bishop ("tall pawn") hemmed in by its own pawns — keep your active knight and target the ${oppColorOfBadB} squares their ${badBColor} bishop cannot reach${bestSan ? ` with ${bestSan}${rerouteHint}` : ''}.`)
                : bestTradesBadBishop
                    ? `Your ${badBColor} bishop on ${badBSq} is hemmed in by your own pawns — ${bestSan} smartly trades your worst minor piece for their ${capturedMinorDesc}! Swapping a passive bishop for an active enemy minor piece immediately improves your whole position.`
                    : `Your ${badBColor} bishop on ${badBSq} is hemmed in behind your own pawns like a "tall pawn" — play ${bestSan} to step outside the pawn chain! Activating it onto ${resolvedBest.to} frees its diagonal and brings your worst minor piece back into the fight.`;

            concepts.push(makeConcept({
                id: 'bad_bishop_vs_good_knight',
                title: 'Good Knight vs. Bad Bishop',
                priority: strongTallPawnRefusal ? 92 : ((askedTradesGoodKnightForBadB || bestTradesBadBishop) ? 77 : 74),
                explanation,
                habit: IMBALANCE_GUIDANCE.superior_minor_piece.coachHabit,
                recommendedMove: bestSan,
                avoidMove: askedTradesGoodKnightForBadB ? askedSan : '',
                squares: [badBSq, ownStrongKnights[0]?.sq || state.byType[own].n[0]?.sq, resolvedBest?.to],
                sans: [bestSan, askedTradesGoodKnightForBadB ? askedSan : ''],
                motifs: ['bad_bishop', 'good_knight', 'tall_pawn', 'imbalances'],
                socraticCue: oppHasBadB
                    ? (resolvedBest?.piece === 'n'
                        ? `Once your knight reroutes with ${bestSan}, which enemy pawn or weak ${oppColorOfBadB} square will you target next?`
                        : `After ${bestSan || 'this move'}, which weak ${oppColorOfBadB} square or enemy pawn can your knight target next?`)
                    : `After ${bestSan}, which squares open up once your blocked ${badBColor} bishop stops getting in the way?`
            }));
        }
    }

    // 11C0a. Activate Blocked / "Tall Pawn" Bishop & Central Break (Priority 84-88)
    // Detects when a fianchettoed or interior own bishop is hemmed in by pawns and bestMove kicks an enemy heavy piece
    // with tempo to unlock a central break (e4/d4/e5/c4) OR directly plays the break / escapes outside the pawn chain!
    if(imbalances.phase !== 'endgame' && !mateInOneMove && !chess.in_check() && resolvedBest && !resolvedBest.captured) {
        const ownDir = own === 'w' ? 1 : -1;
        const ownBishopsAll = state.byType[own].b;

        const findBlockedOwnBishops = () => {
            const results = [];
            for(const b of ownBishopsAll) {
                const bCol = getSquareColor(b.sq);
                const isFianchetto = (own === 'w' && (b.sq === 'g2' || b.sq === 'b2'))
                    || (own === 'b' && (b.sq === 'g7' || b.sq === 'b7'));
                if(isFianchetto) {
                    const df = b.f >= 4 ? -1 : 1;
                    const dr = ownDir;
                    let f = b.f + df;
                    let r = b.r + dr;
                    let firstBlocker = null;
                    let secondPawnBehind = null;
                    while(f >= 0 && f <= 7 && r >= 0 && r <= 7) {
                        const cell = state.grid[(r << 3) | f];
                        if(cell) {
                            if(cell.type === 'p') {
                                firstBlocker = cell;
                                const nf = f + df;
                                const nr = r + dr;
                                if(nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
                                    const behind = state.grid[(nr << 3) | nf];
                                    if(behind && behind.type === 'p' && behind.color === cell.color) {
                                        secondPawnBehind = behind;
                                    }
                                }
                            }
                            break;
                        }
                        f += df;
                        r += dr;
                    }
                    if(firstBlocker && firstBlocker.f >= 2 && firstBlocker.f <= 5 && (secondPawnBehind || firstBlocker.color === own)) {
                        results.push({ bishop: b, isFianchetto: true, blocker: firstBlocker, secondBlocker: secondPawnBehind });
                        continue;
                    }
                }
                const sameCentral = state.byType[own].p.filter(p => p.f >= 2 && p.f <= 5 && getSquareColor(p.sq) === bCol);
                const mob = pieceMobility(state, b);
                if(imbalances.badBishops.own.includes(b.sq) || (sameCentral.length >= 2 && mob <= 5)) {
                    results.push({ bishop: b, isFianchetto: false, blocker: sameCentral[0] || null, secondBlocker: sameCentral[1] || null });
                }
            }
            // Prefer fianchettoed bishops staring into an enemy pawn wall (which have concrete central breaks like e4/d4/e5/c4)
            results.sort((a, b) => Number(b.isFianchetto) - Number(a.isFianchetto));
            return results;
        };

        const blockedList = findBlockedOwnBishops();
        const blockedInfo = blockedList[0] || null;
        if(blockedInfo) {
            const { bishop: blockedB, isFianchetto, blocker, secondBlocker } = blockedInfo;
            const bColAdj = bishopColorAdj(blockedB.sq);
            const blockerDesc = blocker
                ? (secondBlocker
                    ? `the ${blocker.sq}/${secondBlocker.sq} pawn wall`
                    : `the pawn barrier on ${blocker.sq}`)
                : 'your own central pawns';

            const findCentralBreakForBlocker = () => {
                if(!blocker || blocker.color !== opp) return null;
                const breakRank = blocker.r - ownDir;
                if(breakRank < 2 || breakRank > 5) return null;
                for(const adjDf of [-1, 1]) {
                    const bf = blocker.f + adjDf;
                    if(bf < 2 || bf > 5) continue;
                    const ownP = state.byType[own].p.find(p => p.f === bf && (breakRank - p.r) * ownDir >= 1 && (breakRank - p.r) * ownDir <= 2);
                    if(ownP) {
                        return { pawn: ownP, breakSq: frToSq(bf, breakRank), breakFile: bf, breakRank };
                    }
                }
                return null;
            };
            const centralBreak = findCentralBreakForBlocker();

            chess.move(resolvedBest);
            const postAct = buildBoardState(chess);
            chess.undo();

            const [toF, toR] = sqToFR(resolvedBest.to);
            const moveSee = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to).score;

            let kickedHeavy = null;
            if(resolvedBest.piece === 'b' && moveSee >= 0) {
                kickedHeavy = postAct.pieces[opp]
                    .filter(ep => (ep.type === 'r' || ep.type === 'q') && attacksPieceFromSquare(postAct.grid, 'b', own, toF, toR, ep))
                    .sort((a, b) => SEE_VALUES[b.type] - SEE_VALUES[a.type])[0] || null;
            }
            const heavyBlocksBreak = Boolean(
                kickedHeavy && centralBreak && (
                    kickedHeavy.f === centralBreak.breakFile
                    || attacksPieceFromSquare(state.grid, kickedHeavy.type, opp, kickedHeavy.f, kickedHeavy.r, { f: centralBreak.breakFile, r: centralBreak.breakRank })
                )
            );

            const isDirectCentralBreak = Boolean(
                resolvedBest.piece === 'p' && blocker && blocker.color === opp
                && toF >= 2 && toF <= 5
                && Math.abs(toF - blocker.f) === 1 && (toR + ownDir) === blocker.r
            );

            const postMovedB = resolvedBest.from === blockedB.sq ? postAct.grid[frToIdx(toF, toR)] : null;
            const activatesBlockedDirectly = Boolean(
                postMovedB && postMovedB.type === 'b'
                && (pieceMobility(postAct, postMovedB) >= pieceMobility(state, blockedB) + 2 || kickedHeavy)
            );

            if((kickedHeavy && (heavyBlocksBreak || resolvedBest.from === blockedB.sq || centralBreak)) || isDirectCentralBreak || activatesBlockedDirectly) {
                let title = '';
                let explanation = '';
                let socraticCue = '';
                const extraSquares = [blockedB.sq, resolvedBest.from, resolvedBest.to, blocker?.sq, secondBlocker?.sq, kickedHeavy?.sq, centralBreak?.breakSq];
                const extraSans = [bestSan, centralBreak?.breakSq || ''];

                if(kickedHeavy && centralBreak) {
                    const heavyName = PIECE_NAMES[kickedHeavy.type];
                    title = `Gain Tempo With ${bestSan} to Unlock ${centralBreak.breakSq} & Your ${blockedB.sq} Bishop`;
                    explanation = `Play ${bestSan} to kick their ${heavyName} on ${kickedHeavy.sq} with tempo and prepare the central ${centralBreak.breakSq} pawn break! Right now your ${isFianchetto ? 'fianchettoed ' : ''}${bColAdj} bishop on ${blockedB.sq} is hemmed in like a "tall pawn" staring into ${blockerDesc} — driving their ${heavyName} away clears the path for ${centralBreak.breakSq} to open the diagonal and bring your bishop back to life.`;
                    socraticCue = `Once ${bestSan} drives their ${heavyName} away from ${kickedHeavy.sq}, how does the ${centralBreak.breakSq} break awaken your ${bColAdj} bishop on ${blockedB.sq}?`;
                } else if(isDirectCentralBreak) {
                    title = `Central Break ${bestSan} to Awaken Your Blocked Bishop`;
                    explanation = `Crack open the center with ${bestSan} to bring your hemmed-in ${isFianchetto ? 'fianchettoed ' : ''}${bColAdj} bishop on ${blockedB.sq} back to life! Right now that bishop is staring like a "tall pawn" into ${blockerDesc} — challenging ${blocker.sq} immediately unlocks its diagonal and supercharges your piece activity.`;
                    socraticCue = `Once ${bestSan} challenges ${blocker.sq}, which squares along your ${bColAdj} bishop's diagonal open up next?`;
                } else if(kickedHeavy) {
                    const heavyName = PIECE_NAMES[kickedHeavy.type];
                    title = `Activate Your Blocked Bishop With Tempo (${bestSan})`;
                    explanation = `Activate your hemmed-in ${bColAdj} bishop with ${bestSan}, attacking their ${heavyName} on ${kickedHeavy.sq} with free tempo! Instead of leaving it entombed like a "tall pawn" behind ${blockerDesc}, hitting their ${heavyName} puts your bishop onto an active diagonal while seizing the initiative.`;
                    socraticCue = `After ${bestSan} forces their ${heavyName} to move, which diagonal or enemy weakness does your newly active bishop target next?`;
                } else {
                    title = `Activate Your Blocked ${bColAdj.charAt(0).toUpperCase() + bColAdj.slice(1)} Bishop (${bestSan})`;
                    explanation = `Free your hemmed-in ${bColAdj} bishop from ${blockedB.sq} with ${bestSan} so it stops acting like a passive "tall pawn" behind ${blockerDesc}! Rerouting it to ${resolvedBest.to} steps outside the pawn chain and brings your bishop back to life on active diagonals.`;
                    socraticCue = `Now that your ${bColAdj} bishop escapes to ${resolvedBest.to}, which diagonal or target square does it control next?`;
                }

                concepts.push(makeConcept({
                    id: 'activate_blocked_bishop',
                    title,
                    priority: (kickedHeavy && centralBreak) || isDirectCentralBreak ? 88 : 84,
                    explanation,
                    habit: 'Never leave a bishop entombed like a "tall pawn" behind a pawn wall — gain tempo to unlock a central pawn break or reroute it outside the pawn chain to bring it back to life.',
                    recommendedMove: bestSan,
                    avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                    squares: extraSquares,
                    sans: extraSans,
                    motifs: ['activate_bishop', 'bad_bishop', 'central_break', 'tempo', 'imbalances'],
                    socraticCue
                }));
            }
        }
    }

    // 11C0. Tall Pawn Bad Bishop vs. Knight (Priority 90)
    // (a) Refusing knight-for-"tall pawn" bishop trade + knight rerouting (when >=2 own central pawns block its diagonal, mob <= 4, strong knight)
    // (b) Top move (e.g. Bxc5) trading off opponent's GOOD minor piece to leave a demonstrably strong knight (ranks 4-6 / outpost) vs. their trapped bad bishop!
    if(isPastEarlyOpening && !mateInOneMove && !chess.in_check()) {
        let tallPawnEmitted = false;

        // Subcase (a): Player asks about trading a knight (Nxg6 etc.) for an enemy "tall pawn" bishop
        // Note: Do NOT require the moving knight to already sit on a central rank-5 outpost — it may be on the rim (h4/a4) about to reroute (Ng2-f4)!
        if(resolvedAsked && resolvedAsked.piece === 'n' && resolvedAsked.captured === 'b'
            && (!resolvedBest || resolvedBest.san !== askedSan)) {
            const victimB = state.grid[frToIdx(...sqToFR(resolvedAsked.to))];
            const movingN = state.grid[frToIdx(...sqToFR(resolvedAsked.from))];
            const sfRejectsSwap = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -25 : true;
            if(victimB && movingN && isTallPawnBishop(state, victimB) && sfRejectsSwap) {
                const badBColor = bishopColorAdj(victimB.sq);
                const oppColorOfBad = getSquareColor(victimB.sq) === 'dark' ? 'light' : 'dark';
                let rerouteHint = '';
                if(resolvedBest && resolvedBest.piece === 'n' && !resolvedBest.captured) {
                    const pv3KnightSq = bestPvSans[2] && bestPvSans[2].startsWith('N')
                        ? (bestPvSans[2].match(/([a-h][1-8])/)?.[1] || '')
                        : '';
                    if(pv3KnightSq) {
                        rerouteHint = ` (heading toward ${pv3KnightSq})`;
                    } else {
                        const [nf, nr] = sqToFR(resolvedBest.to);
                        const ownDir = own === 'w' ? 1 : -1;
                        let idealHop = '';
                        for(const [df, dr] of KNIGHT_DIRS) {
                            const tf = nf + df, tr = nr + dr;
                            if(tf < 1 || tf > 6 || tr < 1 || tr > 6) continue;
                            if((tr - nr) * ownDir <= 0) continue;
                            const hopSq = frToSq(tf, tr);
                            if(imbalances.outposts.own.includes(hopSq)) { idealHop = hopSq; break; }
                            if(!idealHop && getSquareColor(hopSq) === oppColorOfBad && !state.grid[(tr << 3) | tf]
                                && getAttackersOnGrid(state.grid, tf, tr, opp).every(a => a.type !== 'p')) {
                                idealHop = hopSq;
                            }
                        }
                        if(idealHop) rerouteHint = ` (heading toward ${idealHop})`;
                    }
                }
                const bestIsKnightMove = Boolean(resolvedBest && resolvedBest.piece === 'n');
                const tallPawnActionClause = bestIsKnightMove
                    ? `reroute your knight with ${bestSan}${rerouteHint} to dominate the ${oppColorOfBad} squares instead!`
                    : bestSan
                        ? `keep your flexible knight dominating the ${oppColorOfBad} squares and play ${bestSan} instead!`
                        : `keep your flexible knight and reroute it to dominate the ${oppColorOfBad} squares instead!`;
                const tallPawnCue = bestIsKnightMove
                    ? `Once your knight reroutes with ${bestSan}, which weak ${oppColorOfBad} square or pawn will it target next?`
                    : `After ${bestSan || 'this move'}, which weak ${oppColorOfBad} square or enemy pawn will your knight target next?`;
                tallPawnEmitted = true;
                concepts.push(makeConcept({
                    id: 'tall_pawn_bad_bishop_vs_knight',
                    title: 'Keep Your Knight vs. Their "Tall Pawn" Bishop',
                    priority: 90,
                    explanation: `Don't trade your flexible knight for their trapped ${badBColor} "tall pawn" bishop on ${victimB.sq} with ${askedSan}! Hemmed in by its own same-color pawns, that bishop has very little scope — ${tallPawnActionClause}`,
                    habit: 'Never swap a flexible knight for a bad bishop hemmed in by its own pawns ("tall pawn") — reroute your knight onto the opposite-colored squares.',
                    recommendedMove: bestSan,
                    avoidMove: askedSan,
                    squares: [resolvedAsked.from, victimB.sq, resolvedBest?.to],
                    sans: [bestSan, askedSan],
                    motifs: ['bad_bishop', 'good_knight', 'tall_pawn', 'imbalances'],
                    socraticCue: tallPawnCue
                }));
            }
        }

        // Subcase (b): Top move (e.g. Bxc5) trades off opponent's GOOD minor piece to leave a demonstrably strong knight against their trapped bad bishop!
        if(!tallPawnEmitted && resolvedBest && resolvedBest.captured
            && ['b', 'n'].includes(resolvedBest.piece) && ['b', 'n'].includes(resolvedBest.captured)) {
            const victim = state.grid[frToIdx(...sqToFR(resolvedBest.to))];
            const remainingOwnKnight = state.byType[own].n.find(n => n.sq !== resolvedBest.from && isStrongMinorKnight(state, n)) || null;
            const remainingOppBadB = state.byType[opp].b.find(b => b.sq !== resolvedBest.to && isTallPawnBishop(state, b)) || null;
            const victimIsGoodMinor = Boolean(victim && (victim.type === 'n' || !isTallPawnBishop(state, victim)));

            if(remainingOwnKnight && remainingOppBadB && victimIsGoodMinor) {
                const ownMoverDesc = resolvedBest.piece === 'b'
                    ? `${bishopColorAdj(resolvedBest.from)} bishop on ${resolvedBest.from}`
                    : `knight on ${resolvedBest.from}`;
                const victimDesc = victim.type === 'b'
                    ? `good ${bishopColorAdj(victim.sq)} bishop on ${victim.sq}`
                    : `active knight on ${victim.sq}`;
                const remBadColor = bishopColorAdj(remainingOppBadB.sq);
                const dominantColor = getSquareColor(remainingOppBadB.sq) === 'dark' ? 'light' : 'dark';
                concepts.push(makeConcept({
                    id: 'tall_pawn_bad_bishop_vs_knight',
                    title: 'Trade Their Good Minor Piece to Leave Knight vs. Bad Bishop',
                    priority: 90,
                    explanation: `Play ${bestSan}! Trading your ${ownMoverDesc} for their ${victimDesc} leaves you with a dominant knight on ${remainingOwnKnight.sq} against their trapped ${remBadColor} "tall pawn" bishop on ${remainingOppBadB.sq} — after the trade, your knight controls all the ${dominantColor} squares their bad bishop can never reach!`,
                    habit: 'Look for trades that eliminate your opponent\'s good minor piece and leave your flexible knight dominating against their hemmed-in bad bishop.',
                    recommendedMove: bestSan,
                    avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                    squares: [resolvedBest.from, resolvedBest.to, remainingOwnKnight.sq, remainingOppBadB.sq],
                    sans: [bestSan],
                    motifs: ['bad_bishop', 'good_knight', 'tall_pawn', 'trade_into_winning_imbalance', 'imbalances'],
                    socraticCue: `After ${bestSan} leaves your knight on ${remainingOwnKnight.sq} against their ${remBadColor} bishop on ${remainingOppBadB.sq}, which ${dominantColor} outpost or pawn will your knight jump toward next?`
                }));
            }
        }
    }

    // 11C1. Trade Your Passive "Bad" Bishop for Their Good/Active Piece (e.g. Ba3 eyeing Bd6, Bh6 eyeing Bg7, Bxf6 trading for good Knight) (Priority 92)
    if(!mateInOneMove && !chess.in_check() && resolvedBest && resolvedBest.piece === 'b'
        && !concepts.some(c => c.id === 'tall_pawn_bad_bishop_vs_knight' && c.recommendedMove === bestSan && resolvedBest.captured)) {
        const moverB = state.grid[frToIdx(...sqToFR(resolvedBest.from))];
        if(moverB && moverB.type === 'b') {
            const bCol = getSquareColor(moverB.sq);
            const bColAdj = bishopColorAdj(moverB.sq);
            const sameColorCentralPawns = state.byType[own].p.filter(p =>
                p.f >= 2 && p.f <= 5 && getSquareColor(p.sq) === bCol
            ).length;
            const mobBeforeB = pieceMobility(state, moverB);
            const ownBIsBad = imbalances.badBishops.own.includes(moverB.sq) || (sameColorCentralPawns >= 2 && mobBeforeB <= 5);

            if(ownBIsBad) {
                let goodEnemyTarget = null;
                let offersTradeByEye = false;
                if(resolvedBest.captured && ['b', 'n'].includes(resolvedBest.captured)) {
                    const victim = state.grid[frToIdx(...sqToFR(resolvedBest.to))];
                    if(victim && victim.type === resolvedBest.captured && !imbalances.badBishops.opp.includes(victim.sq)) {
                        goodEnemyTarget = victim;
                    }
                } else if(!resolvedBest.captured) {
                    chess.move(resolvedBest);
                    const postBTrade = buildBoardState(chess);
                    chess.undo();
                    const [bf, br] = sqToFR(resolvedBest.to);
                    const seeOffer = computeStaticExchangeEval(state, resolvedBest.from, resolvedBest.to).score;
                    const ownDef = getAttackersOnGrid(postBTrade.grid, bf, br, own).length > 0;
                    const oppSameB = getAttackersOnGrid(postBTrade.grid, bf, br, opp).find(a => a.type === 'b');
                    if(oppSameB && (ownDef || seeOffer >= -20)) {
                        const oppIsActive = !imbalances.badBishops.opp.includes(oppSameB.sq)
                            || ['g7', 'b7', 'g2', 'b2', 'd6', 'd3', 'c5', 'c4'].includes(oppSameB.sq)
                            || pieceMobility(state, oppSameB) >= mobBeforeB + 2;
                        if(oppIsActive) {
                            goodEnemyTarget = oppSameB;
                            offersTradeByEye = true;
                        }
                    }
                }

                if(goodEnemyTarget && (goodEnemyTarget.type === 'b' || goodEnemyTarget.type === 'n')) {
                    const targetIsBishop = goodEnemyTarget.type === 'b';
                    const targetWord = targetIsBishop
                        ? `active ${bishopColorAdj(goodEnemyTarget.sq)} bishop on ${goodEnemyTarget.sq}`
                        : `active knight on ${goodEnemyTarget.sq}`;
                    const targetTitleWord = targetIsBishop ? 'Good Bishop' : 'Active Knight';
                    const actionClause = offersTradeByEye
                        ? `${bestSan} offers a smart trade of your passive ${bColAdj} "bad" bishop (hemmed in by your own central pawns) for their ${targetWord}!`
                        : `${bestSan} smartly trades off your passive ${bColAdj} "bad" bishop (hemmed in by your own central pawns) for their ${targetWord}!`;
                    concepts.push(makeConcept({
                        id: 'trade_bad_bishop_for_good_piece',
                        title: `Trade Your Bad ${bColAdj.charAt(0).toUpperCase() + bColAdj.slice(1)} Bishop for Their ${targetTitleWord}`,
                        priority: 92,
                        explanation: `${actionClause} Swapping your worst piece for their best attacking piece improves your entire position.`,
                        habit: 'Look for ways to trade your passive "bad" bishop (hemmed in by your own pawns) for your opponent\'s best active piece.',
                        recommendedMove: bestSan,
                        avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                        squares: [resolvedBest.from, resolvedBest.to, goodEnemyTarget.sq],
                        sans: [bestSan],
                        motifs: ['bad_bishop', 'trade_bad_bishop', 'imbalances'],
                        socraticCue: `Once your hemmed-in ${bColAdj} bishop swaps off for their ${PIECE_NAMES[goodEnemyTarget.type]} on ${goodEnemyTarget.sq}, which squares open up for your army?`
                    }));
                }
            }
        }
    }

    // 11C2. Bishop Pair Strategy & Good vs. Bad Bishop (Priority 76-80)
    if(!mateInOneMove && !chess.in_check()) {
        const ownBishopsList = state.byType[own].b;
        const oppBishopsList = state.byType[opp].b;
        const asksBishopPair = /\b(?:bishop\s+pair|two\s+bishops|pair\s+of\s+bishops|neutraliz\w*.*bishop|trade\s+(?:off\s+)?(?:their|his|her|one\s+of\s+their)\s+bishop|good\s+bishop|bad\s+bishop)\b/i.test(question || '');

        // Subcase 1: Good Bishop vs. Bad Bishop — NEVER recommend trading your good bishop for their bad bishop when Stockfish prefers keeping it!
        if(imbalances.phase !== 'opening' && imbalances.badBishops.opp.length > 0 && ownBishopsList.length >= 1) {
            const badOppSq = imbalances.badBishops.opp[0];
            const badOppB = state.grid[frToIdx(...sqToFR(badOppSq))];
            const ownGoodBishops = ownBishopsList.filter(b => !imbalances.badBishops.own.includes(b.sq));
            if(badOppB && ownGoodBishops.length > 0) {
                const badColor = squareColorFR(badOppB.f, badOppB.r);
                const badColorAdj = bishopColorAdj(badOppSq);
                const matchingGoodB = ownGoodBishops.find(b => squareColorFR(b.f, b.r) === badColor);
                if(matchingGoodB) {
                    let askedTradesGoodForBad = false;
                    if(resolvedAsked && resolvedAsked.from === matchingGoodB.sq && (!resolvedBest || resolvedBest.san !== askedSan)) {
                        if(resolvedAsked.to === badOppSq) {
                            askedTradesGoodForBad = true;
                        } else {
                            chess.move(resolvedAsked);
                            const postAsked = buildBoardState(chess);
                            chess.undo();
                            const [af, ar] = sqToFR(resolvedAsked.to);
                            const oppBadAttacks = getAttackersOnGrid(postAsked.grid, af, ar, opp).some(a => a.sq === badOppSq);
                            if(oppBadAttacks) askedTradesGoodForBad = true;
                        }
                    }
                    if(askedTradesGoodForBad || (asksBishopPair && resolvedBest && resolvedBest.to !== badOppSq)) {
                        concepts.push(makeConcept({
                            id: 'good_vs_bad_bishop',
                            title: 'Keep Your Good Bishop vs. Their Bad Bishop',
                            priority: askedTradesGoodForBad ? 80 : 76,
                            explanation: askedTradesGoodForBad
                                ? `Don't trade your active good bishop on ${matchingGoodB.sq} (${badColorAdj}) for their hemmed-in bad bishop on ${badOppSq} (${badColorAdj}) with ${askedSan}! Their bishop is trapped behind its own pawns, so keep your strong ${badColorAdj} bishop dominating open diagonals${bestSan ? ` with ${bestSan}` : ''}.`
                                : `Your ${badColorAdj} bishop on ${matchingGoodB.sq} is a strong good bishop while their ${badColorAdj} bishop on ${badOppSq} is hemmed in by its own pawns — avoid trading them off and press your diagonal edge${bestSan ? ` with ${bestSan}` : ''}.`,
                            habit: 'Never trade your active good bishop for an opponent\'s bad bishop hemmed in by its own pawns — keep your good bishop and target the weak squares.',
                            recommendedMove: bestSan,
                            avoidMove: askedTradesGoodForBad ? askedSan : '',
                            squares: [matchingGoodB.sq, badOppSq, resolvedBest?.to],
                            sans: [bestSan, askedTradesGoodForBad ? askedSan : ''],
                            motifs: ['good_bishop', 'bad_bishop', 'imbalances']
                        }));
                    }
                }
            }
        }

        // Subcase 2: Player holds the Bishop Pair (keep center open, avoid giving up the pair lightly, NEVER lock the center!)
        if(imbalances.bishopPair.own) {
            const pairDesc = ownBishopsList.slice(0, 2).map(b => `${bishopColorAdj(b.sq)} bishop on ${b.sq}`).join(' and ');

            // Subcase 2A: Don't Lock the Center With the Bishop Pair (Priority 89, or 95 if locking push also drops a loose pawn!)
            if(resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured
                && ['c', 'd', 'e', 'f'].includes(resolvedAsked.to[0])
                && (!resolvedBest || resolvedBest.san !== askedSan)) {
                const sfDislikesLock = askedMoveEval?.deltaCp != null
                    ? askedMoveEval.deltaCp <= -20
                    : Boolean(resolvedBest && resolvedBest.san !== askedSan);
                if(sfDislikesLock) {
                    const [aFromF, aFromR] = sqToFR(resolvedAsked.from);
                    const [aToF, aToR] = sqToFR(resolvedAsked.to);
                    const ownDir = own === 'w' ? 1 : -1;
                    const countCentralLocks = st => {
                        let locks = 0;
                        for(const wp of st.byType.w.p) {
                            if(wp.f >= 2 && wp.f <= 5 && wp.r < 7) {
                                const ahead = st.grid[((wp.r + 1) << 3) | wp.f];
                                if(ahead && ahead.color === 'b' && ahead.type === 'p') locks++;
                            }
                        }
                        return locks;
                    };
                    const hadCentralTension = [-1, 1].some(df => {
                        const ef = aFromF + df, er = aFromR + ownDir;
                        if(ef < 2 || ef > 5 || er < 0 || er > 7) return false;
                        const ep = state.grid[(er << 3) | ef];
                        return Boolean(ep && ep.color === opp && ep.type === 'p');
                    });
                    const locksBefore = countCentralLocks(state);
                    const bMobBefore = ownBishopsList.reduce((acc, b) => acc + pieceMobility(state, b), 0);
                    chess.move(resolvedAsked);
                    const postLock = buildBoardState(chess);
                    const oppRepliesAfterLock = chess.moves({ verbose: true });
                    chess.undo();
                    const frontR = aToR + ownDir;
                    const headOnBlocked = frontR >= 0 && frontR <= 7
                        && postLock.grid[(frontR << 3) | aToF]?.color === opp
                        && postLock.grid[(frontR << 3) | aToF]?.type === 'p';
                    const locksAfter = countCentralLocks(postLock);
                    const bMobAfter = postLock.byType[own].b.reduce((acc, b) => acc + pieceMobility(postLock, b), 0);
                    // Check if the locking push ALSO drops a loose friendly pawn (e.g., f5 allowing dxc5)!
                    const droppedPawnCap = oppRepliesAfterLock
                        .filter(m => m.captured === 'p' && m.to !== resolvedAsked.to)
                        .map(m => ({ move: m, see: computeStaticExchangeEval(postLock, m.from, m.to, m.promotion).score }))
                        .filter(x => x.see >= 50)
                        .sort((a, b) => b.see - a.see)[0]?.move || null;
                    let bestDefendsDropped = false;
                    if(droppedPawnCap && resolvedBest) {
                        const [dpF, dpR] = sqToFR(droppedPawnCap.to);
                        const defsBefore = getAttackersOnGrid(state.grid, dpF, dpR, own).length;
                        chess.move(resolvedBest);
                        const postBestLock = buildBoardState(chess);
                        const defsAfter = getAttackersOnGrid(postBestLock.grid, dpF, dpR, own).length;
                        const oppStillWinsPawn = chess.moves({ verbose: true })
                            .some(m => m.captured === 'p' && m.to === droppedPawnCap.to
                                && computeStaticExchangeEval(postBestLock, m.from, m.to, m.promotion).score >= 50);
                        chess.undo();
                        bestDefendsDropped = defsAfter > defsBefore || !oppStillWinsPawn;
                    }
                    const pushesPastAdjOppPawn = [-1, 1].some(df => {
                        const ef = aToF + df;
                        if(ef < 2 || ef > 5) return false;
                        const sideOpp = postLock.grid[(aToR << 3) | ef];
                        const behindOppR = aToR - ownDir;
                        const behindOpp = (behindOppR >= 0 && behindOppR <= 7) ? postLock.grid[(behindOppR << 3) | ef] : null;
                        return Boolean((sideOpp && sideOpp.color === opp && sideOpp.type === 'p')
                            || (behindOpp && behindOpp.color === opp && behindOpp.type === 'p'));
                    });
                    const asksLockCenter = /\b(?:lock\w*|clos\w*|push\s+[cdef][45]|bishop\s+pair|two\s+bishops)\b/i.test(question || '');
                    const closesLinesForPair = headOnBlocked
                        || (hadCentralTension && (locksAfter > locksBefore || bMobAfter <= bMobBefore))
                        || (bMobAfter < bMobBefore)
                        || (pushesPastAdjOppPawn && (Boolean(droppedPawnCap) || asksLockCenter))
                        || Boolean(droppedPawnCap);

                    if(closesLinesForPair) {
                        const explanation = droppedPawnCap
                            ? `Don't lock the center with ${askedSan} when you hold the bishop pair (${pairDesc})! Closing the central pawns traps your own bishops behind a pawn wall AND drops your loose ${droppedPawnCap.to}-pawn to ${droppedPawnCap.san} — play ${bestSan || 'a flexible developing move'} instead to ${bestDefendsDropped ? `defend ${droppedPawnCap.to} and ` : ''}keep lines open for your two bishops!`
                            : `Don't lock the center with ${askedSan} when you hold the bishop pair (${pairDesc})! Closing the central pawns traps your own bishops behind a pawn wall while giving their knights stable squares — keep the center open and flexible${bestSan ? ` with ${bestSan}` : ''} so both bishops sweep across the board.`;
                        concepts.push(makeConcept({
                            id: 'dont_lock_center_with_bishop_pair',
                            title: 'Bishop Pair: Don\'t Lock the Center',
                            priority: droppedPawnCap ? 95 : 89,
                            explanation,
                            habit: 'When you hold the bishop pair, keep the center open and flexible — never lock the pawns and wall in your own bishops.',
                            recommendedMove: bestSan,
                            avoidMove: askedSan,
                            squares: [resolvedAsked.from, resolvedAsked.to, ...ownBishopsList.map(b => b.sq), resolvedBest?.to, droppedPawnCap?.to],
                            sans: [bestSan, askedSan, droppedPawnCap?.san || ''],
                            motifs: ['bishop_pair', 'dont_lock_center', 'pawn_structure', 'imbalances'],
                            socraticCue: `Keeping the center flexible${bestSan ? ` with ${bestSan}` : ''}, which diagonal or central break do you want to open next for your two bishops?`
                        }));
                    }
                }
            }

            const askedGivesUpPair = Boolean(
                resolvedAsked && resolvedAsked.piece === 'b' && resolvedAsked.captured
                && ['n', 'b'].includes(resolvedAsked.captured)
                && (!resolvedBest || resolvedBest.san !== askedSan)
            );
            const bestOpensCenter = Boolean(
                resolvedBest && resolvedBest.piece === 'p'
                && ['c', 'd', 'e', 'f'].includes(resolvedBest.to[0])
            );
            if(askedGivesUpPair || asksBishopPair || (bestOpensCenter && imbalances.phase !== 'opening')) {
                concepts.push(makeConcept({
                    id: 'bishop_pair_strategy',
                    title: 'Use Your Bishop Pair: Keep the Center Open',
                    priority: askedGivesUpPair ? 79 : (asksBishopPair ? 78 : 74),
                    explanation: askedGivesUpPair
                        ? `Hold on to your bishop pair (${pairDesc}) instead of trading one off with ${askedSan}! Together your two bishops cover both light and dark squares — keep them working together${bestSan ? ` with ${bestSan}` : ''} and open lines in the center.`
                        : `You hold the bishop pair (${pairDesc}) — keep the center open and avoid unnecessary bishop trades so both bishops sweep across the board together${bestSan ? ` starting with ${bestSan}` : ''}.`,
                    habit: 'When you have the bishop pair, open up the center and avoid giving up a bishop without a concrete gain.',
                    recommendedMove: bestSan,
                    avoidMove: askedGivesUpPair ? askedSan : '',
                    squares: [...ownBishopsList.map(b => b.sq), resolvedBest?.to],
                    sans: [bestSan, askedGivesUpPair ? askedSan : ''],
                    motifs: ['bishop_pair', 'imbalances'],
                    socraticCue: `After ${bestSan || 'activating your bishops'}, which enemy weakness or diagonal should your two bishops target next?`
                }));
            }
        }

        // Subcase 3: Neutralizing Opponent's Bishop Pair or Strong Fianchettoed Bishop (e.g., Bh6 trading Bg7, or capturing one of their two bishops)
        if(resolvedBest && oppBishopsList.length >= 1) {
            let neutralizedOppBishop = null;
            if(resolvedBest.captured === 'b' && imbalances.bishopPair.opp) {
                neutralizedOppBishop = oppBishopsList.find(b => b.sq === resolvedBest.to) || null;
            } else if(resolvedBest.piece === 'b' && !resolvedBest.captured) {
                // Check if bestMove offers a bishop swap (e.g. Bh6 challenging Bg7, or Be3/Ba3 challenging one of opponent's bishop pair)
                chess.move(resolvedBest);
                const postBest = buildBoardState(chess);
                chess.undo();
                const [bf, br] = sqToFR(resolvedBest.to);
                const ownDefended = getAttackersOnGrid(postBest.grid, bf, br, own).length > 0;
                const oppBishopHits = getAttackersOnGrid(postBest.grid, bf, br, opp).find(a => a.type === 'b');
                if(ownDefended && oppBishopHits) {
                    const isFianchettoGuard = ['g7', 'b7', 'g2', 'b2'].includes(oppBishopHits.sq);
                    const isOppBadNonFianchetto = !isFianchettoGuard && imbalances.badBishops.opp.includes(oppBishopHits.sq);
                    if(!isOppBadNonFianchetto && (imbalances.bishopPair.opp || isFianchettoGuard || asksBishopPair)) {
                        neutralizedOppBishop = oppBishopHits;
                    }
                }
            }
            if(neutralizedOppBishop) {
                const oppHasPair = imbalances.bishopPair.opp;
                const isFianchetto = ['g7', 'b7', 'g2', 'b2'].includes(neutralizedOppBishop.sq);
                const oppBColAdj = bishopColorAdj(neutralizedOppBishop.sq);
                const explanation = oppHasPair
                    ? `${bestSan} neutralizes their bishop pair by challenging their strong ${oppBColAdj} bishop on ${neutralizedOppBishop.sq} — trading off one of their two bishops strips away their long-term diagonal control.`
                    : isFianchetto
                        ? `${bestSan} challenges their strong fianchettoed ${oppBColAdj} bishop on ${neutralizedOppBishop.sq} for a trade — neutralizing that key defender weakens the ${getSquareColor(neutralizedOppBishop.sq)} squares around their king.`
                        : `${bestSan} challenges their active ${oppBColAdj} bishop on ${neutralizedOppBishop.sq} to neutralize its diagonal pressure.`;
                concepts.push(makeConcept({
                    id: 'bishop_pair_strategy',
                    title: oppHasPair ? 'Neutralize the Opponent\'s Bishop Pair' : `Neutralize Their Strong ${oppBColAdj.charAt(0).toUpperCase() + oppBColAdj.slice(1)} Bishop on ${neutralizedOppBishop.sq}`,
                    priority: (oppHasPair || asksBishopPair) ? 79 : 76,
                    explanation,
                    habit: oppHasPair
                        ? 'Against an opponent\'s bishop pair, look to trade off one of their bishops or keep the pawn structure closed so their bishops lose scope.'
                        : 'Neutralize an opponent\'s strongest fianchettoed bishop by lining up a same-color bishop trade.',
                    recommendedMove: bestSan,
                    squares: [resolvedBest.from, resolvedBest.to, neutralizedOppBishop.sq],
                    sans: [bestSan],
                    motifs: ['bishop_pair', 'neutralize_bishop', 'imbalances']
                }));
            }
        }
    }

    // 11C3. Weak Color-Complex Battery vs. Fianchettoed King (Qd2+Be3 -> Bh6 / Bh3, or O-O-O launchpad) (Priority 90)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && state.byType[own].q.length >= 1 && state.byType[own].b.length >= 1 && state.kings[opp]) {
        const oppKing = state.kings[opp];
        const fianchettoSpecs = opp === 'b'
            ? [
                { bSq: 'g7', pSq: 'g6', tradeSq: 'h6', wing: 'kingside', kingOnWing: oppKing.f >= 4, oppCastleSan: 'O-O-O', stormFile: 'h', batFiles: [2, 3, 4, 5, 6, 7] },
                { bSq: 'b7', pSq: 'b6', tradeSq: 'a6', wing: 'queenside', kingOnWing: oppKing.f <= 3, oppCastleSan: 'O-O', stormFile: 'a', batFiles: [0, 1, 2, 3, 4, 5] }
            ]
            : [
                { bSq: 'g2', pSq: 'g3', tradeSq: 'h3', wing: 'kingside', kingOnWing: oppKing.f >= 4, oppCastleSan: 'O-O-O', stormFile: 'h', batFiles: [2, 3, 4, 5, 6, 7] },
                { bSq: 'b2', pSq: 'b3', tradeSq: 'a3', wing: 'queenside', kingOnWing: oppKing.f <= 3, oppCastleSan: 'O-O', stormFile: 'a', batFiles: [0, 1, 2, 3, 4, 5] }
            ];
        const asksCrackFianchetto = /\b(?:fianchetto\w*|crack\s+(?:their|the|this)?\s*(?:fianchetto|kingside|queenside|g6|g3|dragon|kid)|bg7|bg2|bh6|bh3|ba6|ba3|color[- ]complex|trade\s+(?:off\s+)?(?:their|the)\s+(?:fianchetto|g7|g2|b7|b2)\s+bishop)\b/i.test(question || '');

        for(const spec of fianchettoSpecs) {
            const bCell = state.grid[frToIdx(...sqToFR(spec.bSq))];
            const pCell = state.grid[frToIdx(...sqToFR(spec.pSq))];
            const hasFianchetto = Boolean(bCell && bCell.color === opp && bCell.type === 'b' && pCell && pCell.color === opp && pCell.type === 'p' && spec.kingOnWing);
            if(!hasFianchetto) continue;

            const fianColor = getSquareColor(spec.bSq);
            const ownSameColorB = state.byType[own].b.find(b => getSquareColor(b.sq) === fianColor) || null;
            if(!ownSameColorB) continue;

            const ownQ = state.byType[own].q[0];
            const [tF, tR] = sqToFR(spec.tradeSq);
            const ownDir = own === 'w' ? 1 : -1;
            // Attacking diagonal ray stepping back from tradeSq toward own's side (e.g. h6 -> g5 -> f4 -> e3 -> d2 -> c1)
            const rayDF = tF === 7 ? -1 : 1;
            const rayDR = -ownDir;
            const isOnAttackDiag = sq => {
                const [f, r] = sqToFR(sq);
                const df = f - tF;
                const dr = r - tR;
                if(df === 0 && dr === 0) return true;
                return Math.abs(df) === Math.abs(dr) && Math.sign(df) === rayDF && Math.sign(dr) === rayDR;
            };
            // Verify Q and same-color B form an unblocked battery on the attacking diagonal toward spec.tradeSq
            const areUnblockedBattery = (grid, qSq, bSq) => {
                if(!qSq || !bSq || qSq === bSq) return false;
                if(!isOnAttackDiag(qSq) || !isOnAttackDiag(bSq)) return false;
                const [qf, qr] = sqToFR(qSq);
                const [bf, br] = sqToFR(bSq);
                // Clear diagonal between Q and B (no piece blocking their coordination)
                const stepF = Math.sign(bf - qf);
                const stepR = Math.sign(br - qr);
                let cf = qf + stepF;
                let cr = qr + stepR;
                while(cf !== bf || cr !== br) {
                    if(grid[(cr << 3) | cf]) return false;
                    cf += stepF;
                    cr += stepR;
                }
                // Front battery piece must not be blocked by an own pawn from aiming at tradeSq
                const qDist = Math.abs(qf - tF);
                const bDist = Math.abs(bf - tF);
                const frontF = bDist < qDist ? bf : qf;
                const frontR = bDist < qDist ? br : qr;
                if(frontF !== tF || frontR !== tR) {
                    let af = frontF - rayDF;
                    let ar = frontR - rayDR;
                    while(af >= 0 && af <= 7 && ar >= 0 && ar <= 7 && (af !== tF || ar !== tR)) {
                        const blocker = grid[(ar << 3) | af];
                        if(blocker && blocker.color === own && blocker.type === 'p') return false;
                        af -= rayDF;
                        ar -= rayDR;
                    }
                }
                return true;
            };

            const alreadyLinedUp = areUnblockedBattery(state.grid, ownQ.sq, ownSameColorB.sq);
            let oneMoveFromBattery = false;
            if(!alreadyLinedUp) {
                if(isOnAttackDiag(ownSameColorB.sq)) {
                    oneMoveFromBattery = legalMoves.some(m => {
                        if(m.piece !== 'q' || !isOnAttackDiag(m.to)) return false;
                        const simG = state.grid.slice();
                        const [mf, mr] = sqToFR(m.from);
                        const [mtf, mtr] = sqToFR(m.to);
                        simG[frToIdx(mf, mr)] = null;
                        simG[frToIdx(mtf, mtr)] = { type: 'q', color: own, sq: m.to, f: mtf, r: mtr };
                        return areUnblockedBattery(simG, m.to, ownSameColorB.sq);
                    });
                }
                if(!oneMoveFromBattery && isOnAttackDiag(ownQ.sq)) {
                    oneMoveFromBattery = legalMoves.some(m => {
                        if(m.piece !== 'b' || m.from !== ownSameColorB.sq || !isOnAttackDiag(m.to)) return false;
                        const simG = state.grid.slice();
                        const [mf, mr] = sqToFR(m.from);
                        const [mtf, mtr] = sqToFR(m.to);
                        simG[frToIdx(mf, mr)] = null;
                        simG[frToIdx(mtf, mtr)] = { type: 'b', color: own, sq: m.to, f: mtf, r: mtr };
                        return areUnblockedBattery(simG, ownQ.sq, m.to);
                    });
                }
            }

            const tradeSan = `B${spec.tradeSq}`;
            const bestIsDirectTrade = Boolean(resolvedBest && resolvedBest.piece === 'b' && resolvedBest.from === ownSameColorB.sq && resolvedBest.to === spec.tradeSq);
            const bestIsCastleLaunchpad = Boolean(resolvedBest && stripSanAnnotations(resolvedBest.san) === spec.oppCastleSan);
            const bestIsStormPawn = Boolean(resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured && resolvedBest.from[0] === spec.stormFile);
            let bestCompletesBattery = false;
            if(resolvedBest && (resolvedBest.piece === 'q' || (resolvedBest.piece === 'b' && resolvedBest.from === ownSameColorB.sq)) && isOnAttackDiag(resolvedBest.to)) {
                const simG = state.grid.slice();
                const [mf, mr] = sqToFR(resolvedBest.from);
                const [mtf, mtr] = sqToFR(resolvedBest.to);
                simG[frToIdx(mf, mr)] = null;
                simG[frToIdx(mtf, mtr)] = { type: resolvedBest.piece, color: own, sq: resolvedBest.to, f: mtf, r: mtr };
                const postQSq = resolvedBest.piece === 'q' ? resolvedBest.to : ownQ.sq;
                const postBSq = resolvedBest.piece === 'b' ? resolvedBest.to : ownSameColorB.sq;
                bestCompletesBattery = areUnblockedBattery(simG, postQSq, postBSq);
            }

            const batteryReadyOrOneMove = alreadyLinedUp || oneMoveFromBattery || bestCompletesBattery;
            const actionMatchesFianchettoPlan = bestIsDirectTrade
                || bestCompletesBattery
                || (alreadyLinedUp && (bestIsCastleLaunchpad || bestIsStormPawn || asksCrackFianchetto))
                || (oneMoveFromBattery && (bestIsCastleLaunchpad || asksCrackFianchetto));

            if(batteryReadyOrOneMove && actionMatchesFianchettoPlan) {
                const fianColorAdj = `${fianColor}-squared`;
                const explanation = bestIsCastleLaunchpad
                    ? (alreadyLinedUp
                        ? `Launch your attack against their fianchettoed ${spec.pSq}+${spec.bSq} ${spec.wing} with ${bestSan}! Your queen-and-bishop battery is already lined up for ${tradeSan}, and castling with ${bestSan} gets your king safe as the launchpad — trading off their guardian ${fianColorAdj} bishop on ${spec.bSq} with ${tradeSan} exposes fatal ${fianColor}-square holes around their king on ${oppKing.sq}!`
                        : `Launch your attack against their fianchettoed ${spec.pSq}+${spec.bSq} ${spec.wing} with ${bestSan}! Castling with ${bestSan} gets your king safe as the launchpad to build a queen-and-bishop battery aimed at ${spec.tradeSq} — trading off their guardian ${fianColorAdj} bishop on ${spec.bSq} with ${tradeSan} exposes fatal ${fianColor}-square holes around their king on ${oppKing.sq}!`)
                    : bestIsDirectTrade
                        ? `Play ${bestSan} to trade off their fianchetto guardian (${fianColorAdj} bishop on ${spec.bSq})! Once that key defender disappears, the weak ${fianColor}-square holes around their king on ${oppKing.sq} open wide for your queen and attack.`
                        : (alreadyLinedUp
                            ? `To crack their fianchettoed ${spec.pSq}+${spec.bSq} ${spec.wing}, your queen-and-bishop battery is already lined up for ${tradeSan}${bestSan ? ` — follow up with ${bestSan}` : ''} to trade off their guardian ${fianColorAdj} bishop on ${spec.bSq} and exploit the weak ${fianColor}-square holes around their king on ${oppKing.sq}!`
                            : `To crack their fianchettoed ${spec.pSq}+${spec.bSq} ${spec.wing}, build a queen-and-bishop battery${bestSan ? ` starting with ${bestSan}` : ''} to trade off their guardian ${fianColorAdj} bishop on ${spec.bSq} via ${tradeSan} — once that bishop is gone, the weak ${fianColor}-square holes around their king on ${oppKing.sq} collapse!`);
                concepts.push(makeConcept({
                    id: 'weak_color_complex_battery',
                    title: `Crack the Fianchetto: Trade Off the ${spec.bSq} Guardian Bishop`,
                    priority: 90,
                    explanation,
                    habit: 'Against a fianchettoed king, line up a queen-and-bishop battery (like Qd2+Be3 → Bh6) to trade off their fianchetto guardian bishop and exploit the weak color-complex holes around their king.',
                    recommendedMove: bestSan,
                    avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                    squares: [spec.bSq, spec.pSq, spec.tradeSq, ownSameColorB.sq, oppKing.sq, resolvedBest?.to],
                    sans: [bestSan, tradeSan],
                    motifs: ['color_complex', 'fianchetto_attack', 'battery', 'weak_squares'],
                    socraticCue: `Once you trade off their guardian ${fianColorAdj} bishop on ${spec.bSq}, which weakened ${fianColor} square next to their king on ${oppKing.sq} will your queen invade first?`
                }));
                break;
            }
        }
    }

    // 11D0. Counter a Flank Attack in the Center (Priority 91)
    // When opponent launches a flank pawn storm (g5/h5 or g4/h4, or a5/b5) while their king is uncastled in the center (e8/e1)
    // and a central break (d4/d5/e4/e5 or central pawn capture) is among the top moves!
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame' && imbalances.kingSafety.oppUncastledCenter) {
        const oppKingSq = imbalances.kingSafety.oppKingSq;
        const oppKSideStorm = state.byType[opp].p.filter(p => {
            if(p.f !== 6 && p.f !== 7) return false;
            const rankFromOpp = opp === 'w' ? p.r + 1 : 8 - p.r;
            return rankFromOpp >= 4;
        });
        const oppQSideStorm = state.byType[opp].p.filter(p => {
            if(p.f !== 0 && p.f !== 1) return false;
            const rankFromOpp = opp === 'w' ? p.r + 1 : 8 - p.r;
            return rankFromOpp >= 4;
        });
        const hasKSideStorm = oppKSideStorm.length >= 2
            || oppKSideStorm.some(p => p.f === 6)
            || (oppKSideStorm.length === 1 && (imbalances.kingSafety.ownCastleSide === 'kingside' || /\b(?:flank|pawn\s+storm|wing|h3|h6|g5|h5|g4|h4)\b/i.test(question || '')));
        const hasQSideStorm = !hasKSideStorm && (
            oppQSideStorm.length >= 2
            || (oppQSideStorm.some(p => p.f === 1) && imbalances.kingSafety.ownCastleSide === 'queenside')
        );
        if(hasKSideStorm || hasQSideStorm) {
            const stormPawns = hasKSideStorm ? oppKSideStorm : oppQSideStorm;
            const stormWing = hasKSideStorm ? 'kingside' : 'queenside';
            const isCentralBreakMove = mv => Boolean(mv && mv.piece === 'p' && (
                ['d4', 'd5', 'e4', 'e5'].includes(mv.to)
                || (['c', 'd', 'e', 'f'].includes(mv.from[0]) && mv.captured === 'p' && ['d', 'e'].includes(mv.to[0]))
            ));
            let centralBreakMove = isCentralBreakMove(resolvedBest) ? resolvedBest : null;
            if(!centralBreakMove && Array.isArray(topMoves) && topMoves.length > 0) {
                for(const tm of topMoves.slice(0, 3)) {
                    const cand = resolveMoveFromEntry(legalMoves, tm);
                    if(!isCentralBreakMove(cand)) continue;
                    const candCp = typeof tm?.cp === 'number' ? tm.cp
                        : typeof tm?.scoreCp === 'number' ? tm.scoreCp
                            : typeof tm?.score?.cp === 'number' ? tm.score.cp : null;
                    if(bestCp === null || candCp === null || candCp >= bestCp - 40) {
                        centralBreakMove = cand;
                        break;
                    }
                }
            }
            if(centralBreakMove) {
                const stormPawnList = stormPawns.map(p => p.sq).join('/');
                const askedWingHook = Boolean(
                    resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured
                    && ((hasKSideStorm && ['g', 'h'].includes(resolvedAsked.to[0])) || (hasQSideStorm && ['a', 'b'].includes(resolvedAsked.to[0])))
                    && resolvedAsked.san !== centralBreakMove.san
                );
                const breakSan = centralBreakMove.san;
                const explanation = askedWingHook
                    ? `Don't push ${askedSan} into their ${stormPawnList} pawn storm — that creates a hook for them to rip open your ${stormWing}! Meet a flank attack with a counterattack in the center: their king is still uncastled on ${oppKingSq}, so strike back immediately with ${breakSan} to tear open central lines against their exposed king.`
                    : `Meet a flank attack with a counterattack in the center! They are launching a ${stormWing} pawn storm (${stormPawnList}) while their king is still uncastled on ${oppKingSq} — strike back in the center with ${breakSan} to open lines straight toward their exposed king.`;
                concepts.push(makeConcept({
                    id: 'counter_flank_attack_in_center',
                    title: 'Counter a Flank Attack in the Center',
                    priority: 91,
                    explanation,
                    habit: 'Meet a flank attack with a counterattack in the center — especially when their king is still uncastled, strike centrally instead of creating hooks on the wing.',
                    recommendedMove: breakSan,
                    avoidMove: askedWingHook ? askedSan : '',
                    squares: [oppKingSq, centralBreakMove.from, centralBreakMove.to, ...stormPawns.map(p => p.sq), askedWingHook ? resolvedAsked.to : null],
                    sans: [breakSan, askedWingHook ? askedSan : ''],
                    motifs: ['counter_in_center', 'flank_attack', 'uncastled_king', 'pawn_break'],
                    socraticCue: `After your central strike ${breakSan}, if they recapture or ignore it, which central file opens first toward their king on ${oppKingSq}?`
                }));
            }
        }
    }

    // 11D1. Keep Uncastled King Trapped in the Center (Qe2 pinning e-file / controlling f8/d8/f1/d1) (Priority 92)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame' && resolvedBest && state.kings[opp]) {
        const oppKing = state.kings[opp];
        const oppHomeKingSq = opp === 'b' ? 'e8' : 'e1';
        const oppHasKCastle = opp === 'b' ? state.castling.includes('k') : state.castling.includes('K');
        const oppHasQCastle = opp === 'b' ? state.castling.includes('q') : state.castling.includes('Q');
        if(oppKing.sq === oppHomeKingSq && (oppHasKCastle || oppHasQCastle)) {
            const transitSqs = [];
            if(oppHasKCastle) transitSqs.push(opp === 'b' ? 'f8' : 'f1');
            if(oppHasQCastle) transitSqs.push(opp === 'b' ? 'd8' : 'd1');
            const [bToF, bToR] = sqToFR(resolvedBest.to);
            const movesHeavyToEFile = (resolvedBest.piece === 'q' || resolvedBest.piece === 'r') && bToF === 4;
            const givesCheckToKing = resolvedBest.san.includes('+');

            // Fast check whether resolvedBest newly controls a castling transit square or eyes e8/e1 along the e-file
            let controlsTransitSq = '';
            chess.move(resolvedBest);
            const postTrap = buildBoardState(chess);
            const oppRepliesAfterBest = chess.moves({ verbose: true });
            chess.undo();

            for(const tSq of transitSqs) {
                const [tf, tr] = sqToFR(tSq);
                const attackedBefore = getAttackersOnGrid(state.grid, tf, tr, own).length > 0;
                const attackedAfterByMover = getAttackersOnGrid(postTrap.grid, tf, tr, own).some(a => a.sq === resolvedBest.to);
                if(!attackedBefore && attackedAfterByMover) {
                    controlsTransitSq = tSq;
                    break;
                }
            }

            // Check if resolvedBest creates a new pin on the e-file toward oppKing (e.g. Qe2 pinning Be7/Ne7/Qe7/e6 to Ke8!)
            let eFilePin = null;
            if(movesHeavyToEFile) {
                const pinCheck = sliderPinsFromSquare(postTrap.grid, own, resolvedBest.piece, bToF, bToR);
                if(pinCheck && pinCheck.target.sq === oppHomeKingSq && pinCheck.pinned.f === 4) {
                    eFilePin = pinCheck;
                }
            }
            // Also check if resolvedBest puts Q/R on e-file with open ray directly aiming at oppKing (or threatening discovered/e-file check)
            const oppCanCastleAfterBest = oppRepliesAfterBest.some(m => m.san === 'O-O' || m.san === 'O-O-O');
            let oppCastleAfterBestLosesMaterial = false;
            if(oppCanCastleAfterBest && movesHeavyToEFile) {
                const oppCastleMove = oppRepliesAfterBest.find(m => m.san === 'O-O' || m.san === 'O-O-O');
                chess.move(resolvedBest);
                chess.move(oppCastleMove);
                const afterOppCastle = buildBoardState(chess);
                const ownPly3 = chess.moves({ verbose: true });
                chess.undo();
                chess.undo();
                // Does castling leave a piece on the e-file hanging to our Q/R (e.g. Qxe7)?
                oppCastleAfterBestLosesMaterial = ownPly3.some(m =>
                    m.from === resolvedBest.to && m.captured && m.to[0] === 'e'
                    && computeStaticExchangeEval(afterOppCastle, m.from, m.to, m.promotion).score >= 250
                );
            }

            // Check whether askedMove lets opponent castle cleanly!
            let askedOppCastleSan = '';
            if(resolvedAsked && resolvedAsked.san !== bestSan) {
                chess.move(resolvedAsked);
                const oppAfterAsked = chess.moves({ verbose: true });
                const askedCastle = oppAfterAsked.find(m => m.san === 'O-O' || m.san === 'O-O-O') || null;
                chess.undo();
                if(askedCastle) askedOppCastleSan = askedCastle.san;
            }

            // Check if opponent could castle right now on flipped turn
            let oppCouldCastleNow = Boolean(askedOppCastleSan);
            if(!oppCouldCastleNow && (controlsTransitSq || eFilePin || (movesHeavyToEFile && !oppCanCastleAfterBest) || givesCheckToKing)) {
                const flippedTrap = tryCreateFlippedChess(state);
                if(flippedTrap) {
                    oppCouldCastleNow = flippedTrap.moves({ verbose: true }).some(m => m.san === 'O-O' || m.san === 'O-O-O');
                }
            }

            const preventsCastling = Boolean(
                (controlsTransitSq && (!oppCanCastleAfterBest || oppCouldCastleNow))
                || (eFilePin && (!oppCanCastleAfterBest || oppCastleAfterBestLosesMaterial || askedOppCastleSan))
                || (movesHeavyToEFile && oppCouldCastleNow && (!oppCanCastleAfterBest || oppCastleAfterBestLosesMaterial))
                || (givesCheckToKing && oppCouldCastleNow && !oppCanCastleAfterBest && resolvedBest.piece !== 'p' && !resolvedBest.captured)
            );
            const alreadyHigherTactic = concepts.some(c =>
                ['check_fork_tactic', 'discovered_check_tactic', 'zwischenzug_in_between', 'removing_defender_deflection_attraction'].includes(c.id)
            );

            if(preventsCastling && !alreadyHigherTactic) {
                const mechDesc = controlsTransitSq
                    ? `controls ${controlsTransitSq} to prevent them from castling`
                    : eFilePin
                        ? `pins their ${PIECE_NAMES[eFilePin.pinned.type]} on ${eFilePin.pinned.sq} down the e-file against their uncastled king on ${oppKing.sq} and stops them from castling safely`
                        : movesHeavyToEFile
                            ? `seizes the e-file aimed straight at their uncastled king on ${oppKing.sq} to stop them from castling`
                            : `gives check to disrupt their castling and keep their king stuck in the center`;
                const contrastClause = askedOppCastleSan
                    ? ` Unlike ${askedSan} (which lets them escape with ${askedOppCastleSan}), ${bestSan} keeps their king trapped in the center!`
                    : ` Keeping their king trapped in the center lets you open lines and pile on before they ever reach safety!`;
                concepts.push(makeConcept({
                    id: 'keep_uncastled_king_trapped',
                    title: 'Keep the Uncastled King Trapped in the Center',
                    priority: 92,
                    explanation: `Trap their uncastled king in the center with ${bestSan}! Playing ${bestSan} ${mechDesc}.${contrastClause}`,
                    habit: 'When your opponent\'s king is still stuck on its starting square, look for moves that control their castling squares or pin the e-file to trap the king in the center.',
                    recommendedMove: bestSan,
                    avoidMove: askedOppCastleSan ? askedSan : '',
                    squares: [oppKing.sq, resolvedBest.from, resolvedBest.to, controlsTransitSq || eFilePin?.pinned.sq],
                    sans: [bestSan, askedOppCastleSan ? askedSan : '', askedOppCastleSan],
                    motifs: ['uncastled_king', 'prevent_castling', 'king_safety', ...(eFilePin ? ['pin'] : [])],
                    socraticCue: `With their king stuck on ${oppKing.sq} unable to castle, which piece or central pawn break will you bring in next to attack it?`
                }));
            }
        }
    }

    // 11D. Development Lead / Uncastled Enemy King -> Open Center (Priority 77, or 90 for dynamics-vs-statics break vs uncastled king!)
    // HARD GUARD: A king on g8/g1/c8/c1 is CASTLED (NEVER uncastled!). Only claim uncastled when oppUncastledCenter === true (d/e/f back rank).
    if(imbalances.phase !== 'endgame' && (imbalances.developmentLead.diff >= 2
        || (imbalances.kingSafety.ownCastled && imbalances.kingSafety.oppUncastledCenter)
        || (imbalances.developmentLead.diff >= 1 && imbalances.kingSafety.oppUncastledCenter))) {
        const ownDirDev = own === 'w' ? 1 : -1;
        const bestPawnChallengesCenter = Boolean(
            resolvedBest && resolvedBest.piece === 'p'
            && ['c', 'd', 'e', 'f'].includes(resolvedBest.to[0])
            && (
                ['d', 'e'].includes(resolvedBest.to[0])
                || (['c', 'd', 'e', 'f'].includes(resolvedBest.from[0]) && resolvedBest.captured === 'p')
                || [-1, 1].some(df => {
                    const [tf, tr] = sqToFR(resolvedBest.to);
                    const ef = tf + df, er = tr + ownDirDev;
                    return ef >= 2 && ef <= 5 && er >= 0 && er <= 7
                        && state.grid[(er << 3) | ef]?.color === opp
                        && state.grid[(er << 3) | ef]?.type === 'p';
                })
            )
        );
        const isCentralBreak = Boolean(resolvedBest && (
            bestPawnChallengesCenter
            || (resolvedBest.piece === 'r' && ['d', 'e'].includes(resolvedBest.to[0]))
        ));
        const askedFlankGrab = Boolean(resolvedAsked && resolvedAsked.captured === 'p' && ['a', 'b', 'g', 'h'].includes(resolvedAsked.to[0]));
        const askedQuietDev = Boolean(
            resolvedAsked && !resolvedAsked.captured && resolvedAsked.san !== bestSan
            && ['b', 'n', 'r', 'q'].includes(resolvedAsked.piece)
        );
        const oppActuallyUncastled = Boolean(imbalances.kingSafety.oppUncastledCenter);

        if(isCentralBreak || askedFlankGrab) {
            const isDynamicUrgencyVsQuiet = oppActuallyUncastled && isCentralBreak && askedQuietDev;
            const devExplain = isDynamicUrgencyVsQuiet
                ? `Don't play quietly with ${askedSan} while their king is still stuck on ${imbalances.kingSafety.oppKingSq} — convert your dynamic lead immediately with ${bestSan} to blast open central lines before they can castle! Dynamic advantages like an uncastled enemy king vanish if you play slow static moves.`
                : oppActuallyUncastled
                    ? (askedFlankGrab
                        ? `Skip grabbing the flank pawn with ${askedSan}! You lead in development while their king sits in the center on ${imbalances.kingSafety.oppKingSq} — rip open central lines with ${bestSan} before they can castle.`
                        : `You have a lead in development while their king is still uncastled on ${imbalances.kingSafety.oppKingSq} — open central lines immediately with ${bestSan} before they escape to safety!`)
                    : (askedFlankGrab
                        ? `Skip grabbing the flank pawn with ${askedSan}! You hold a clear lead in development — open central lines with ${bestSan} while your army is far more active.`
                        : `You hold a clear lead in development — strike in the center with ${bestSan} to open lines while your pieces are more active and coordinated!`);
            concepts.push(makeConcept({
                id: 'development_lead_open_center',
                title: isDynamicUrgencyVsQuiet
                    ? `Convert Your Dynamic Lead Immediately (${bestSan})`
                    : 'Lead in Development: Open the Center',
                priority: isDynamicUrgencyVsQuiet ? 90 : 77,
                explanation: devExplain,
                habit: isDynamicUrgencyVsQuiet
                    ? 'Convert a dynamic lead against an uncastled king immediately — blast open central lines with a pawn break before your opponent gets time to castle.'
                    : IMBALANCE_GUIDANCE.development.coachHabit,
                recommendedMove: bestSan,
                avoidMove: (askedFlankGrab || isDynamicUrgencyVsQuiet) ? askedSan : '',
                squares: [oppActuallyUncastled ? imbalances.kingSafety.oppKingSq : null, resolvedBest?.from, resolvedBest?.to, isDynamicUrgencyVsQuiet ? resolvedAsked?.to : null],
                sans: [bestSan, (askedFlankGrab || isDynamicUrgencyVsQuiet) ? askedSan : ''],
                motifs: ['development', ...(oppActuallyUncastled ? ['uncastled_king'] : []), ...(isDynamicUrgencyVsQuiet ? ['dynamics_vs_statics', 'pawn_break'] : []), 'open_center']
            }));
        }
    } else if(imbalances.phase !== 'endgame' && resolvedAsked && resolvedAsked.captured === 'p'
        && ['a', 'b', 'g', 'h'].includes(resolvedAsked.to[0])
        && (imbalances.developmentLead.diff <= -1 || imbalances.kingSafety.ownUncastledCenter)
        && (!resolvedBest || resolvedBest.san !== askedSan)) {
        // Poisoned flank pawn grab while behind in development / uncastled
        concepts.push(makeConcept({
            id: 'development_lead_open_center',
            title: 'Avoid Poisoned Flank Pawns While Behind in Development',
            priority: 77,
            explanation: `Skip grabbing the flank pawn with ${askedSan} while your king and army aren't ready — chasing wing pawns hands them open lines and a huge lead in development.${bestSan ? ` Consolidate with ${bestSan} instead.` : ''}`,
            habit: IMBALANCE_GUIDANCE.development.coachHabit,
            recommendedMove: bestSan,
            avoidMove: askedSan,
            squares: [resolvedAsked.from, resolvedAsked.to, imbalances.kingSafety.ownKingSq],
            sans: [bestSan, askedSan],
            motifs: ['development', 'poisoned_pawn', 'king_safety']
        }));
    }

    // 11E. Same-Side Castling Attack & 3rd-Rank Rook Lift (Priority 76-79)
    if(imbalances.kingSafety.sameSideCastled && imbalances.phase !== 'endgame') {
        const ownKingSide = imbalances.kingSafety.ownCastleSide;
        const shieldFiles = ownKingSide === 'kingside' ? ['f', 'g', 'h'] : ['a', 'b', 'c'];
        const askedPushesShield = Boolean(resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured
            && shieldFiles.includes(resolvedAsked.from[0])
            && Math.abs(sqToFR(resolvedAsked.to)[1] - (own === 'w' ? 1 : 6)) >= 2);
        const liftRank = own === 'w' ? 2 : 5; // 3rd rank for White, 6th rank for Black
        const bestIsRookLift = Boolean(resolvedBest && resolvedBest.piece === 'r'
            && sqToFR(resolvedBest.to)[1] === liftRank
            && (!resolvedBest.captured));

        if(askedPushesShield || bestIsRookLift) {
            concepts.push(makeConcept({
                id: 'same_side_rook_lift',
                title: 'Same-Side Castling: Attack With Pieces & Rook Lifts',
                priority: askedPushesShield ? 79 : 76,
                explanation: askedPushesShield
                    ? `With both kings castled on the same side, avoid pushing your ${ownKingSide} shield pawn with ${askedSan} — it strips away your own king's shelter! Develop active pieces instead${bestSan ? ` with ${bestSan}` : ''}.`
                    : `With both kings castled on the same side, keep your ${ownKingSide} pawn shield intact and attack with pieces — ${bestSan} lifts your rook to the ${own === 'w' ? '3rd' : '6th'} rank so it can swing over to the attack safely.`,
                habit: (bestIsRookLift || state.fullmove >= 12)
                    ? 'When both kings are castled on the same side, keep your king-shield pawns intact and use active pieces or 3rd-rank rook lifts.'
                    : 'Keep the pawns in front of your castled king intact — bring pieces into the game instead of weakening your own shelter.',
                recommendedMove: bestSan,
                avoidMove: askedPushesShield ? askedSan : '',
                squares: [imbalances.kingSafety.ownKingSq, resolvedBest?.from, resolvedBest?.to, resolvedAsked?.to],
                sans: [bestSan, askedPushesShield ? askedSan : ''],
                motifs: ['rook_lift', 'king_safety', 'same_side_castling']
            }));
        }
    }

    // 11F. Keep Tension Against Cramped / Premature Tension Release (Priority 76-78)
    if(resolvedAsked && resolvedAsked.piece === 'p' && resolvedAsked.captured === 'p'
        && ['c', 'd', 'e', 'f'].includes(resolvedAsked.to[0])
        && resolvedBest && resolvedBest.san !== askedSan
        && !(resolvedBest.piece === 'p' && resolvedBest.captured === 'p')) {
        // Verify releasing tension helps opponent (e.g., opens their hemmed-in bishop or frees central squares)
        chess.move(resolvedAsked);
        const afterRelease = buildBoardState(chess);
        chess.undo();
        const oppBishopMobBefore = state.byType[opp].b.reduce((s, b) => s + pieceMobility(state, b), 0);
        const oppBishopMobAfter = afterRelease.byType[opp].b.reduce((s, b) => s + pieceMobility(afterRelease, b), 0);
        const oppWasCramped = imbalances.space.diff >= 1 || oppBishopMobAfter > oppBishopMobBefore;

        if(oppWasCramped) {
            concepts.push(makeConcept({
                id: 'keep_tension_against_cramped',
                title: 'Keep the Tension — Don\'t Free a Cramped Opponent',
                priority: 78,
                explanation: `Keep the pawn tension instead of playing ${askedSan}! Releasing the center right now opens lines and frees their cramped pieces — improve your army with ${bestSan} and make them solve the tension.`,
                habit: TRADE_RULES.verbal_trade_justification.coachHabit,
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest.from, resolvedBest.to],
                sans: [bestSan, askedSan],
                motifs: ['keep_tension', 'pawn_structure']
            }));
        }
    }

    // 11G. Pawn-Push Permanent Hole Warning (Priority 76-78)
    // HARD GUARD: ONLY warn when Stockfish evaluates the push poorly (deltaCp <= -45 OR NOT among Stockfish's top 2 moves) —
    // NEVER condemn Stockfish's #1/#2 sound Carlsbad minority attack push (b4/b5)!
    if(resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured && (!resolvedBest || resolvedBest.san !== askedSan)) {
        const top2Resolved = (topMoves || []).slice(0, 2).map(tm => resolveMoveFromEntry(legalMoves, tm)).filter(Boolean);
        const isInTop2 = Boolean(
            (resolvedBest && resolvedBest.san === askedSan)
            || top2Resolved.some(tm => tm.san === askedSan)
        );
        let askedDeltaCp = typeof askedMoveEval?.deltaCp === 'number' ? askedMoveEval.deltaCp : null;
        if(askedDeltaCp === null && bestCp !== null) {
            const askedTopEntry = (topMoves || []).find(tm => {
                const m = resolveMoveFromEntry(legalMoves, tm);
                return m && m.san === askedSan;
            });
            const askedCpVal = typeof askedMoveEval?.cp === 'number' ? askedMoveEval.cp
                : typeof askedTopEntry?.cp === 'number' ? askedTopEntry.cp
                    : typeof askedTopEntry?.scoreCp === 'number' ? askedTopEntry.scoreCp
                        : typeof askedTopEntry?.score?.cp === 'number' ? askedTopEntry.score.cp : null;
            if(askedCpVal !== null) askedDeltaCp = askedCpVal - bestCp;
        }
        const sfCondemnsPush = askedDeltaCp !== null
            ? askedDeltaCp <= -45
            : (Boolean(resolvedBest && resolvedBest.san !== askedSan) && !isInTop2);

        if(sfCondemnsPush) {
            const [fromF, fromR] = sqToFR(resolvedAsked.from);
            const [toF, toR] = sqToFR(resolvedAsked.to);
            const dir = own === 'w' ? 1 : -1;
            // Simulate push and check newly unguardable squares left behind on adjacent files at rank (fromR + dir)
            chess.move(resolvedAsked);
            const afterPush = buildBoardState(chess);
            chess.undo();

            const leftBehindSquares = [];
            for(const df of [-1, 1]) {
                const hf = fromF + df;
                if(hf < 1 || hf > 6) continue; // ignore a/h rim holes unless severe
                for(const hr of [fromR + dir, toR - dir]) {
                    if(hr < 1 || hr > 6) continue;
                    // Square was guardable by our pushed pawn before (it sat at fromR + dir on adjacent file!)
                    if(hr !== fromR + dir) continue;
                    // Check if ANY own pawn can ever guard (hf, hr) after the push
                    let canGuardLater = false;
                    for(const adjF of [hf - 1, hf + 1]) {
                        if(adjF < 0 || adjF > 7) continue;
                        for(const fp of afterPush.byType[own].p) {
                            if(fp.f === adjF && (hr - fp.r) * dir > 0) {
                                canGuardLater = true;
                                break;
                            }
                        }
                        if(canGuardLater) break;
                    }
                    if(!canGuardLater) {
                        const holeSq = frToSq(hf, hr);
                        leftBehindSquares.push(holeSq);
                    }
                }
            }

            if(leftBehindSquares.length > 0) {
                // Avoid flagging normal central developing pushes like d4/e4/c4 on move 1-3 OR opposite-side castling pawn storms!
                const isNormalOpeningCenter = imbalances.phase === 'opening' && ['c', 'd', 'e'].includes(FILES[fromF]) && (askedDeltaCp === null || askedDeltaCp > -60);
                const ownKFile = state.byType[own]?.k?.[0]?.sq?.[0] || '';
                const oppKFile = state.byType[opp]?.k?.[0]?.sq?.[0] || '';
                const isOppositeWingPawnStorm = Boolean(
                    (['a', 'b', 'c'].includes(ownKFile) && ['f', 'g', 'h'].includes(oppKFile) && ['f', 'g', 'h'].includes(FILES[fromF]))
                    || (['f', 'g', 'h'].includes(ownKFile) && ['a', 'b', 'c'].includes(oppKFile) && ['a', 'b', 'c'].includes(FILES[fromF]))
                );
                if(!isNormalOpeningCenter && !isOppositeWingPawnStorm) {
                    const holeSq = leftBehindSquares[0];
                    concepts.push(makeConcept({
                        id: 'pawn_push_permanent_hole',
                        title: `Pawn Push Creates a Permanent Hole on ${holeSq}`,
                        priority: 77,
                        explanation: `Pawns can never move backward — pushing ${askedSan} leaves a permanent hole on ${holeSq} that your pawns can never guard again.${bestSan ? ` Play ${bestSan} instead.` : ''}`,
                        habit: IMBALANCE_GUIDANCE.pawn_structure.coachHabit,
                        recommendedMove: bestSan,
                        avoidMove: askedSan,
                        squares: [resolvedAsked.from, resolvedAsked.to, holeSq],
                        sans: [bestSan, askedSan],
                        motifs: ['weak_square', 'pawn_structure']
                    }));
                }
            }
        }
    }

    // 11H. Pawn Chain Base Break & Cramped Pawn Break (Priority 75-77)
    if(resolvedBest && resolvedBest.piece === 'p' && !resolvedBest.captured) {
        const [toF, toR] = sqToFR(resolvedBest.to);
        const oppDir = opp === 'w' ? 1 : -1;
        const ownDir = own === 'w' ? 1 : -1;

        // Does bestMove attack an enemy pawn that is the BASE of a pawn chain?
        let attackedBaseSq = '';
        let attackedChainHeadSq = '';
        for(const df of [-1, 1]) {
            const ef = toF + df;
            const er = toR + ownDir;
            if(ef < 0 || ef > 7 || er < 0 || er > 7) continue;
            const ep = state.grid[(er << 3) | ef];
            if(ep && ep.color === opp && ep.type === 'p') {
                // Check if ep supports another enemy pawn diagonally ahead of it (making ep a pawn chain base!)
                for(const cdf of [-1, 1]) {
                    const hf = ef + cdf;
                    const hr = er + oppDir;
                    if(hf < 0 || hf > 7 || hr < 0 || hr > 7) continue;
                    const head = state.grid[(hr << 3) | hf];
                    if(head && head.color === opp && head.type === 'p') {
                        attackedBaseSq = ep.sq;
                        attackedChainHeadSq = head.sq;
                        break;
                    }
                }
            }
            if(attackedBaseSq) break;
        }

        if(attackedBaseSq) {
            const oppKSideStormPawns = state.byType[opp].p.filter(p =>
                p.f >= 5 && (opp === 'w' ? (p.r + 1) : (8 - p.r)) >= 4
            );
            const isQSideMinorityVsWingStorm = Boolean(
                toF <= 2 && resolvedBest.from[0] === 'b'
                && attackedBaseSq[0] === 'c'
                && oppKSideStormPawns.some(p => p.f >= 6)
            );
            const isDynamicBreakVsUncastled = Boolean(
                !isQSideMinorityVsWingStorm && imbalances.kingSafety.oppUncastledCenter
                && ['c', 'd', 'e', 'f'].includes(resolvedBest.to[0])
                && resolvedAsked && !resolvedAsked.captured && resolvedAsked.san !== bestSan
                && ['b', 'n', 'r', 'q'].includes(resolvedAsked.piece)
            );
            const stormList = oppKSideStormPawns.map(p => p.sq).join('/');
            concepts.push(makeConcept({
                id: 'pawn_chain_base_break',
                title: isQSideMinorityVsWingStorm
                    ? `Minority Attack (${bestSan}) Beats Their Slow Wing Advance`
                    : isDynamicBreakVsUncastled
                        ? `Strike ${attackedBaseSq} Now While Their King Is Uncastled`
                        : `Strike the Base of the Pawn Chain (${attackedBaseSq})`,
                priority: isQSideMinorityVsWingStorm ? 88 : (isDynamicBreakVsUncastled ? 86 : 78),
                explanation: isQSideMinorityVsWingStorm
                    ? `Don't panic about their slow kingside wing advance (${stormList}) — strike the base of their queenside pawn chain with ${bestSan} first! Attacking ${attackedBaseSq} (supporting ${attackedChainHeadSq}) undermines their structure to create a lasting backward or isolated target and seizes the initiative faster than their flank push.`
                    : isDynamicBreakVsUncastled
                        ? `Don't play quietly with ${askedSan} while their king is still stuck on ${imbalances.kingSafety.oppKingSq} — convert your dynamic lead immediately with ${bestSan}! Striking the base of their pawn chain (${attackedBaseSq} supporting ${attackedChainHeadSq}) blasts open central lines before they can castle.`
                        : `Attack the base of their pawn chain! ${bestSan} undermines their ${attackedBaseSq} pawn supporting ${attackedChainHeadSq}, forcing their whole central structure to defend itself.`,
                habit: isQSideMinorityVsWingStorm
                    ? 'Don\'t panic against a slow opposite-wing pawn advance — strike the base of your opponent\'s pawn chain with a minority attack (b4-b5) to create a lasting weakness and seize the initiative faster.'
                    : 'In locked pawn chains, strike at the base of the opponent\'s chain with a pawn break to undermine their whole structure.',
                recommendedMove: bestSan,
                avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                squares: [resolvedBest.from, resolvedBest.to, attackedBaseSq, attackedChainHeadSq, ...(isQSideMinorityVsWingStorm ? oppKSideStormPawns.slice(0, 2).map(p => p.sq) : [])],
                sans: [bestSan],
                motifs: ['opening_pawn_chain_plan', 'pawn_chain_base', 'pawn_break', 'pawn_structure', ...(isQSideMinorityVsWingStorm ? ['minority_attack'] : [])]
            }));
        } else if(imbalances.space.diff <= -2) {
            // Cramped side playing a liberating pawn break!
            const attacksAnyEnemyPawn = [-1, 1].some(df => {
                const ef = toF + df, er = toR + ownDir;
                if(ef < 0 || ef > 7 || er < 0 || er > 7) return false;
                const cell = state.grid[(er << 3) | ef];
                return Boolean(cell && cell.color === opp && cell.type === 'p');
            });
            if(attacksAnyEnemyPawn) {
                concepts.push(makeConcept({
                    id: 'cramped_pawn_break',
                    title: 'Cramped Position: Fight Back With a Pawn Break',
                    priority: 75,
                    explanation: `You're short on space, so strike back with the pawn break ${bestSan}! Challenging their pawn wedge opens lines and frees your cramped pieces.`,
                    habit: IMBALANCE_GUIDANCE.space.coachHabit,
                    recommendedMove: bestSan,
                    avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                    squares: [resolvedBest.from, resolvedBest.to],
                    sans: [bestSan],
                    motifs: ['space', 'pawn_break']
                }));
            }
        }
    } else if(imbalances.space.diff <= -2 && resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured) {
        // Cramped side asked about a self-locking flank pawn push (like a5? killing b5 break)
        const [af, ar] = sqToFR(resolvedAsked.to);
        const dir = own === 'w' ? 1 : -1;
        const blocksOwnBreak = ['a', 'b', 'g', 'h'].includes(FILES[af])
            && state.grid[((ar + dir) << 3) | af]?.type === 'p'
            && state.grid[((ar + dir) << 3) | af]?.color === opp;
        if(blocksOwnBreak && (!resolvedBest || resolvedBest.san !== askedSan)) {
            concepts.push(makeConcept({
                id: 'cramped_pawn_break',
                title: 'Don\'t Lock Out Your Own Pawn Break',
                priority: 76,
                explanation: `When cramped, don't lock the position further with ${askedSan} — that kills your own counterplay! Keep your pawn breaks alive${bestSan ? ` with ${bestSan}` : ''}.`,
                habit: IMBALANCE_GUIDANCE.space.coachHabit,
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest?.to],
                sans: [bestSan, askedSan],
                motifs: ['space', 'pawn_break']
            }));
        }
    }

    // 11I. Space Advantage: Avoid Unnecessary Piece Trades (Priority 78-86)
    // NEVER say an equal trade like Bxe4 dxe4 loses an unguarded piece — explain keeping pieces on so the cramped opponent stays tangled!
    if(imbalances.space.diff >= 2 && imbalances.phase !== 'endgame') {
        const askedTradesPiece = Boolean(
            resolvedAsked && resolvedAsked.captured
            && ['n', 'b', 'r', 'q'].includes(resolvedAsked.captured)
            && ['n', 'b', 'r', 'q'].includes(resolvedAsked.piece)
            && Math.abs(SEE_VALUES[resolvedAsked.piece] - SEE_VALUES[resolvedAsked.captured]) <= 200
        );
        const bestAvoidsTrade = Boolean(
            !resolvedBest
            || (resolvedBest.san !== askedSan && (!resolvedBest.captured || resolvedBest.captured === 'p'))
        );
        const asksSpaceOrTrade = /\b(?:space|cramped|retreat(?:ing)?|trade|swap)\b/i.test(question || '');
        if(askedTradesPiece && bestAvoidsTrade && imbalances.space.diff >= 2) {
            const tradeSee = computeStaticExchangeEval(state, resolvedAsked.from, resolvedAsked.to, resolvedAsked.promotion).score;
            let recapSan = '';
            if(tradeSee >= -50) {
                chess.move(resolvedAsked);
                const oppRecap = chess.moves({ verbose: true })
                    .filter(m => m.to === resolvedAsked.to && m.captured)
                    .sort((a, b) => SEE_VALUES[a.piece] - SEE_VALUES[b.piece])[0] || null;
                chess.undo();
                recapSan = oppRecap?.san || '';
            }
            const equalTradeLead = tradeSee >= -50
                ? `Even though ${askedSan}${recapSan ? ` (${recapSan})` : ''} is an equal piece trade, you have more space so keep pieces on the board! `
                : `You hold a clear space advantage, so keep pieces on the board! `;
            const targetIsSleepingHome = HOME_MINORS[opp].has(resolvedAsked.to);
            concepts.push(makeConcept({
                id: 'space_advantage_avoid_trades',
                title: 'Space Advantage: Avoid Piece Trades',
                priority: targetIsSleepingHome ? 84 : 86,
                explanation: `${equalTradeLead}Trading with ${askedSan} relieves their cramp and gives their pieces breathing room — keeping pieces on leaves your cramped opponent tangled.${bestSan ? ` Keep the squeeze on with ${bestSan}.` : ''}`,
                habit: TRADE_RULES.space_advantage_keep_pieces.coachHabit,
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest?.from, resolvedBest?.to],
                sans: [bestSan, askedSan, recapSan],
                motifs: ['space', 'avoid_trades', 'space_advantage_dont_trade'],
                socraticCue: `If you keep pieces on${bestSan ? ` with ${bestSan}` : ''} instead of trading on ${resolvedAsked.to}, which of their cramped pieces has nowhere good to go?`
            }));
        } else if(resolvedBest && !resolvedBest.captured && asksSpaceOrTrade && !(resolvedAsked && resolvedAsked.piece === 'p' && !resolvedAsked.captured)) {
            concepts.push(makeConcept({
                id: 'space_advantage_avoid_trades',
                title: 'Space Advantage: Avoid Piece Trades',
                priority: 75,
                explanation: `You hold a clear space advantage, so avoid unnecessary piece trades — keeping pieces on the board leaves your cramped opponent tangled and stepping on their own toes. Keep the squeeze on with ${bestSan}.`,
                habit: TRADE_RULES.space_advantage_keep_pieces.coachHabit,
                recommendedMove: bestSan,
                squares: [resolvedBest?.from, resolvedBest?.to],
                sans: [bestSan],
                motifs: ['space', 'avoid_trades', 'space_advantage_dont_trade'],
                socraticCue: `Keeping pieces on with ${bestSan}, which of their cramped pieces is stepping on its teammates' toes?`
            }));
        }
    }

    // 11J. IQP Strategy (With or Against an Isolated Queen Pawn) (Priority 75-79)
    // Exclude passed pawns here so passed_pawn_knight_blockade owns pure passed-pawn blockades
    const oppNonPassedIqp = imbalances.iqp.opp.filter(sq => !imbalances.passedPawns.opp.includes(sq));
    const ownNonPassedIqp = imbalances.iqp.own.filter(sq => !imbalances.passedPawns.own.includes(sq));
    const asksAboutIqp = /\b(?:isolated|iqp)\b/i.test(question || '');
    if(imbalances.phase === 'middlegame' && (oppNonPassedIqp.length > 0 || ownNonPassedIqp.length > 0)) {
        if(oppNonPassedIqp.length > 0) {
            const iqpSq = oppNonPassedIqp[0];
            const [if_, ir] = sqToFR(iqpSq);
            const oppDir = opp === 'w' ? 1 : -1;
            const blockSq = frToSq(if_, ir + oppDir);
            const bestBlockades = Boolean(resolvedBest && resolvedBest.to === blockSq);
            const bestTradesMinor = Boolean(resolvedBest && resolvedBest.captured && ['n', 'b'].includes(resolvedBest.captured) && ['n', 'b'].includes(resolvedBest.piece));
            const blockaderOnSq = state.grid[frToIdx(if_, ir + oppDir)]?.color === own;

            if(bestBlockades || bestTradesMinor || blockaderOnSq || asksAboutIqp) {
                concepts.push(makeConcept({
                    id: 'iqp_strategy',
                    title: `Playing Against the Isolated Pawn on ${iqpSq}`,
                    priority: bestBlockades ? 79 : (bestTradesMinor ? 77 : 73),
                    explanation: bestBlockades
                        ? `Blockade their isolated ${iqpSq} pawn right in front with ${bestSan}! Freezing it on ${blockSq} and trading minor pieces turns their pawn into a permanent target.`
                        : `Against their isolated ${iqpSq} pawn, blockade the ${blockSq} square and trade minor pieces while keeping heavy pieces${bestSan ? ` (${bestSan})` : ''} — that kills their attack and leaves ${iqpSq} vulnerable.`,
                    habit: TRADE_RULES.against_iqp_trade_minors_keep_heavies.coachHabit,
                    recommendedMove: bestSan,
                    squares: [iqpSq, blockSq, resolvedBest?.from, resolvedBest?.to],
                    sans: [bestSan],
                    motifs: ['iqp', 'blockade', 'pawn_structure']
                }));
            }
        } else if(ownNonPassedIqp.length > 0) {
            const iqpSq = ownNonPassedIqp[0];
            const askedTradesMinor = Boolean(resolvedAsked && resolvedAsked.captured && ['n', 'b'].includes(resolvedAsked.captured));
            if(askedTradesMinor || (resolvedBest && !resolvedBest.captured) || asksAboutIqp) {
                concepts.push(makeConcept({
                    id: 'iqp_strategy',
                    title: `Playing With Your Isolated Pawn on ${iqpSq}`,
                    priority: askedTradesMinor ? 76 : 72,
                    explanation: askedTradesMinor
                        ? `With your isolated ${iqpSq} pawn, keep minor pieces on for active play instead of simplifying with ${askedSan} — play dynamically with ${bestSan || 'an active piece move'}!`
                        : `With your isolated ${iqpSq} pawn, use the open lines and ${isBeginner ? 'strong central squares' : 'central outposts'} for active piece play${bestSan ? ` with ${bestSan}` : ''} — avoid trading down into a passive endgame.`,
                    habit: IMBALANCE_GUIDANCE.pawn_structure.coachHabit,
                    recommendedMove: bestSan,
                    avoidMove: askedTradesMinor ? askedSan : '',
                    squares: [iqpSq, resolvedBest?.to],
                    sans: [bestSan, askedTradesMinor ? askedSan : ''],
                    motifs: ['iqp', 'pawn_structure']
                }));
            }
        }
    }

    // 11K0. Alekhine's Gun Against a Backward Pawn on a Half-Open File (Q + 2R, rooks in front, queen behind) (Priority 93)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && state.byType[own].q.length >= 1 && state.byType[own].r.length >= 2 && resolvedBest) {
        const ownDir = own === 'w' ? 1 : -1;
        const oppDir = opp === 'w' ? 1 : -1;
        const ownBackR = own === 'w' ? 0 : 7;
        // Identify enemy backward/isolated fixed pawn on a central half-open file (c/d/e/f)
        const backwardTargets = [];
        for(const fChar of imbalances.halfOpenFiles.own) {
            const fIdx = FILES.indexOf(fChar);
            if(fIdx < 2 || fIdx > 5) continue;
            const oppOnFile = state.byType[opp].p.filter(p => p.f === fIdx);
            if(!oppOnFile.length) continue;
            for(const bp of oppOnFile) {
                const isImbalBackward = imbalances.backwardPawns.opp.includes(bp.sq);
                const adjOppPawns = state.byType[opp].p.filter(p => Math.abs(p.f - fIdx) === 1);
                const isIsolatedOnHalfOpen = oppOnFile.length === 1 && adjOppPawns.length === 0;
                const allAdjAhead = adjOppPawns.length > 0 && adjOppPawns.every(ap => (ap.r - bp.r) * oppDir > 0);
                const frontR = bp.r + oppDir;
                const frontControlledByOwn = frontR >= 0 && frontR <= 7 && (
                    state.grid[(frontR << 3) | fIdx]?.color === own
                    || getAttackersOnGrid(state.grid, fIdx, frontR, own).length > getAttackersOnGrid(state.grid, fIdx, frontR, opp).length
                    || getAttackersOnGrid(state.grid, fIdx, frontR, own).some(a => a.type === 'p')
                );
                const fixedOnCentralHalfOpen = fIdx >= 2 && fIdx <= 4 && oppOnFile.length === 1 && (allAdjAhead || isIsolatedOnHalfOpen)
                    && ((opp === 'b' && bp.r >= 5) || (opp === 'w' && bp.r <= 2));
                if(isImbalBackward || isIsolatedOnHalfOpen || (allAdjAhead && frontControlledByOwn) || fixedOnCentralHalfOpen) {
                    backwardTargets.push({ pawn: bp, isIsolated: isIsolatedOnHalfOpen && !isImbalBackward });
                }
            }
        }

        if(backwardTargets.length > 0) {
            const queenAtkEntry = resolvedBest.piece === 'q'
                ? ownAttackedPieces.find(e => e.piece.sq === resolvedBest.from)
                : null;
            const queenMainAtk = queenAtkEntry
                ? [...queenAtkEntry.attackers].sort((a, b) => SEE_VALUES[a.type] - SEE_VALUES[b.type])[0]
                : null;

            for(const { pawn: bp, isIsolated } of backwardTargets) {
                const tf = bp.f;
                const fileChar = FILES[tf];
                const [bFromF, bFromR] = sqToFR(resolvedBest.from);
                const [bToF, bToR] = sqToFR(resolvedBest.to);
                const rooksOnFile = state.byType[own].r.filter(rk => rk.f === tf);
                const rooksAheadOfDest = rooksOnFile.filter(rk => (rk.r - bToR) * ownDir > 0);
                const ownQ = state.byType[own].q[0];

                // Pattern A: Queen retreats behind rooks on the half-open file (e.g. Qd1 behind Rd2/Rd3!)
                const queenBehindRooksOnFile = resolvedBest.piece === 'q' && bToF === tf
                    && (rooksAheadOfDest.length >= 1 || (bToR === ownBackR && rooksOnFile.length >= 1));
                // Pattern B: Queen retreats onto the back rank on a central half-open file (Qd1/Qc1/Qe1 or Qd8/Qc8/Qe8)
                // clearing the file for the rooks even if rooks aren't doubled on the file yet!
                const queenRetreatsToBackRankForGun = resolvedBest.piece === 'q' && !resolvedBest.captured
                    && bToR === ownBackR && tf >= 2 && tf <= 4
                    && (bToF === tf || bFromF === tf)
                    && (bToR - bFromR) * ownDir < 0;
                // Pattern C: Queen clears the file (steps off/back) so both rooks can lead in front against bp
                const queenClearsFileForRooks = resolvedBest.piece === 'q' && !resolvedBest.captured
                    && bFromF === tf && (bToR - bFromR) * ownDir < 0
                    && (rooksOnFile.length >= 1 || bToR === ownBackR || state.byType[own].r.some(rk => rk.r === bFromR || rk.r === ownBackR));
                // Pattern D: Rook steps onto the half-open file in front of the queen (completing/building Alekhine's Gun)
                const rookStepsInFrontOfQueen = resolvedBest.piece === 'r' && bToF === tf
                    && ownQ.f === tf && (bToR - ownQ.r) * ownDir > 0;

                if(queenBehindRooksOnFile || queenRetreatsToBackRankForGun || queenClearsFileForRooks || rookStepsInFrontOfQueen) {
                    const roleDesc = queenBehindRooksOnFile
                        ? `retreats your queen behind your rook${rooksAheadOfDest.length >= 2 ? 's' : ''} on the half-open ${fileChar}-file`
                        : queenRetreatsToBackRankForGun
                            ? `tucks your queen onto the back rank (${resolvedBest.to}) to clear the half-open ${fileChar}-file so your rooks can stack in front`
                            : queenClearsFileForRooks
                                ? `clears the half-open ${fileChar}-file so your rooks can stack in front with your queen backing them up`
                                : `puts your rook in front of your queen on the half-open ${fileChar}-file`;
                    const targetPawnDesc = isIsolated
                        ? `fixed backward/isolated ${bp.sq} pawn (with no neighboring pawns to defend it)`
                        : `fixed backward ${bp.sq} pawn`;
                    const explanation = queenMainAtk
                        ? `Your queen on ${resolvedBest.from} is attacked by their ${PIECE_NAMES[queenMainAtk.type]} on ${queenMainAtk.sq} — step out of danger with ${bestSan} while setting up Alekhine's Gun down the half-open ${fileChar}-file against their ${targetPawnDesc}! Retreating to ${resolvedBest.to} clears the ${fileChar}-file so both rooks can double in front of your queen and pile unstoppable triple pressure onto ${bp.sq}.`
                        : `Build Alekhine's Gun down the half-open ${fileChar}-file against their ${targetPawnDesc}! Playing ${bestSan} ${roleDesc} — with both rooks in front and your queen behind, you triple heavy pieces piling onto ${bp.sq} while keeping your queen safe.`;
                    if(queenMainAtk) {
                        for(const existing of concepts) {
                            if(existing.id === 'attacked_piece_rescue_plan' && existing.recommendedMove === bestSan) {
                                existing.priority = Math.min(existing.priority, 70);
                            }
                        }
                    }
                    concepts.push(makeConcept({
                        id: 'alekhines_gun_backward_pawn',
                        title: `Alekhine's Gun Against the Backward ${bp.sq} Pawn`,
                        priority: queenMainAtk ? 95 : 93,
                        explanation,
                        habit: 'Against a fixed backward pawn on a half-open file, set up Alekhine\'s Gun: stack both rooks in front with your queen behind them to triple safely.',
                        recommendedMove: bestSan,
                        avoidMove: (askedSan && askedSan !== bestSan) ? askedSan : '',
                        squares: [bp.sq, resolvedBest.from, resolvedBest.to, queenMainAtk?.sq, ...state.byType[own].r.map(r => r.sq)],
                        sans: [bestSan],
                        motifs: ['alekhines_gun', 'backward_pawn', 'battery', 'open_file', ...(queenMainAtk ? ['attacked_piece', 'safe_retreat'] : [])],
                        socraticCue: `Once ${bestSan} ${queenMainAtk ? 'steps your queen safely back and ' : ''}starts setting up Alekhine's Gun on the ${fileChar}-file, which heavy piece joins the file next to complete the triple attack on ${bp.sq}?`
                    }));
                    break;
                }
            }
        }
    }

    // 11K1. Open a File for Rooks via Piece Trade or Pawn Break (Priority 91)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame'
        && state.byType[own].r.length >= 1
        && question && /\b(?:(?:open|half[- ]open)\s+(?:up\s+)?(?:a\s+|an\s+|the\s+)?file|open\s+a\s+file|rook\s+(?:target|plan|file)|create\s+(?:an?\s+)?(?:open|half[- ]open)\s+file|target\s+for\s+(?:my|the)\s+rooks?|get\s+(?:my|the)\s+rooks?\s+(?:an?\s+)?(?:open|active|target|into))\b/i.test(question)) {
        const topCands = [];
        const seenTop = new Set();
        for(const rawEntry of [resolvedBest, ...(topMoves || []).slice(0, 4)]) {
            const mv = rawEntry && rawEntry.from && rawEntry.to ? rawEntry : resolveMoveFromEntry(legalMoves, rawEntry);
            if(mv && !seenTop.has(mv.san)) {
                seenTop.add(mv.san);
                topCands.push(mv);
            }
        }
        const ownDir = own === 'w' ? 1 : -1;

        const evaluateFileOpener = cand => {
            // Case 1: Pawn capture or pawn break creating tension to open a file
            if(cand.piece === 'p') {
                const [cf, cr] = sqToFR(cand.to);
                const fromFileChar = cand.from[0];
                if(cand.captured === 'p') {
                    const targetBp = imbalances.backwardPawns.opp.find(sq => sq[0] === fromFileChar || sq[0] === cand.to[0])
                        || state.byType[opp].p.find(p => p.f === sqToFR(cand.from)[0] || p.f === cf)?.sq || '';
                    return { move: cand, kind: 'pawn_trade', fileChar: fromFileChar, targetPawnSq: targetBp };
                }
                const hitsOppPawn = [-1, 1].some(df => {
                    const ef = cf + df, er = cr + ownDir;
                    return ef >= 0 && ef <= 7 && er >= 0 && er <= 7
                        && state.grid[(er << 3) | ef]?.color === opp && state.grid[(er << 3) | ef]?.type === 'p';
                });
                if(hitsOppPawn) {
                    const targetBp = imbalances.backwardPawns.opp[0] || '';
                    return { move: cand, kind: 'pawn_break', fileChar: cand.to[0], targetPawnSq: targetBp };
                }
            }
            // Case 2: Piece capture whose pawn recapture opens a file or creates/exposes a backward pawn
            if(cand.captured && cand.piece !== 'p') {
                chess.move(cand);
                const oppPawnRecap = chess.moves({ verbose: true }).find(m => m.piece === 'p' && m.to === cand.to) || null;
                let openedFile = '';
                let exposedTarget = '';
                if(oppPawnRecap) {
                    const recapFromFile = oppPawnRecap.from[0];
                    chess.move(oppPawnRecap);
                    const postRecap = buildBoardState(chess);
                    chess.undo();
                    const ownPawnsOnRecapFile = postRecap.byType[own].p.filter(p => p.f === sqToFR(oppPawnRecap.from)[0]).length;
                    const oppPawnsOnRecapFile = postRecap.byType[opp].p.filter(p => p.f === sqToFR(oppPawnRecap.from)[0]).length;
                    if(oppPawnsOnRecapFile === 0 || ownPawnsOnRecapFile === 0) {
                        openedFile = recapFromFile;
                        const postImbal = analyzeImbalances(postRecap, own);
                        exposedTarget = postImbal.backwardPawns.opp[0] || imbalances.backwardPawns.opp[0] || '';
                    }
                }
                chess.undo();
                if(openedFile) {
                    return { move: cand, kind: 'piece_trade', fileChar: openedFile, targetPawnSq: exposedTarget, recapSan: oppPawnRecap.san };
                }
            }
            // Case 3: Offered central piece trade (e.g. Nd5 -> Nxd5 exd5/cxd5) where OWN pawn recapture opens a file onto an enemy/backward pawn!
            if(!cand.captured && ['n', 'b'].includes(cand.piece)) {
                const [cf, cr] = sqToFR(cand.to);
                if(cf >= 2 && cf <= 5 && cr >= 2 && cr <= 5) {
                    chess.move(cand);
                    const oppMinorCaps = chess.moves({ verbose: true }).filter(m =>
                        m.to === cand.to && ['n', 'b'].includes(m.piece)
                    );
                    let offeredPlan = null;
                    for(const oppCap of oppMinorCaps) {
                        chess.move(oppCap);
                        const ownPawnRecaps = chess.moves({ verbose: true }).filter(m => m.piece === 'p' && m.to === cand.to);
                        for(const ownRecap of ownPawnRecaps) {
                            const recapFIdx = sqToFR(ownRecap.from)[0];
                            const recapFChar = FILES[recapFIdx];
                            chess.move(ownRecap);
                            const postOwnRecap = buildBoardState(chess);
                            chess.undo();
                            const ownPawnsLeftOnFile = postOwnRecap.byType[own].p.filter(p => p.f === recapFIdx).length;
                            if(ownPawnsLeftOnFile === 0) {
                                const postImbal = analyzeImbalances(postOwnRecap, own);
                                const targetOnFile = postImbal.backwardPawns.opp.find(sq => sq[0] === recapFChar)
                                    || postOwnRecap.byType[opp].p.find(p => p.f === recapFIdx)?.sq
                                    || postImbal.backwardPawns.opp[0]
                                    || '';
                                offeredPlan = {
                                    move: cand,
                                    kind: 'offered_central_trade',
                                    fileChar: recapFChar,
                                    targetPawnSq: targetOnFile,
                                    oppCapSan: oppCap.san,
                                    recapSan: ownRecap.san
                                };
                                break;
                            }
                        }
                        chess.undo();
                        if(offeredPlan) break;
                    }
                    chess.undo();
                    if(offeredPlan) return offeredPlan;
                }
            }
            // Case 4: Piece maneuver preparing a trade or rook claiming a half-open/open file against a backward pawn
            if(!cand.captured) {
                const [cf, cr] = sqToFR(cand.to);
                if(cand.piece === 'r' && (imbalances.openFiles.includes(FILES[cf]) || imbalances.halfOpenFiles.own.includes(FILES[cf]))) {
                    const bpOnFile = imbalances.backwardPawns.opp.find(sq => sq[0] === FILES[cf]) || state.byType[opp].p.find(p => p.f === cf)?.sq || '';
                    return { move: cand, kind: 'rook_file', fileChar: FILES[cf], targetPawnSq: bpOnFile };
                }
                if(['b', 'n', 'q'].includes(cand.piece)) {
                    chess.move(cand);
                    const postMan = buildBoardState(chess);
                    chess.undo();
                    const attackedMinor = postMan.pieces[opp].find(ep =>
                        ['n', 'b'].includes(ep.type)
                        && attacksPieceFromSquare(postMan.grid, cand.piece, own, cf, cr, ep)
                        && getAttackersOnGrid(postMan.grid, ep.f, ep.r, opp).some(a => a.type === 'p')
                    );
                    if(attackedMinor) {
                        const oppPawnDef = getAttackersOnGrid(postMan.grid, attackedMinor.f, attackedMinor.r, opp).find(a => a.type === 'p');
                        return { move: cand, kind: 'prep_trade', fileChar: oppPawnDef ? oppPawnDef.sq[0] : FILES[attackedMinor.f], targetPawnSq: imbalances.backwardPawns.opp[0] || attackedMinor.sq };
                    }
                }
            }
            return null;
        };

        let chosenPlan = null;
        for(const cand of topCands) {
            const p = evaluateFileOpener(cand);
            if(p) {
                chosenPlan = p;
                break;
            }
        }
        // Fallback scan: legal central minor-piece trade moves (like Nd5!) that open a file onto an enemy/backward pawn
        if(!chosenPlan) {
            for(const lm of legalMoves) {
                if(seenTop.has(lm.san) || lm.captured || !['n', 'b'].includes(lm.piece)) continue;
                const [lf, lr] = sqToFR(lm.to);
                if(lf < 2 || lf > 5 || lr < 2 || lr > 5) continue;
                if(computeStaticExchangeEval(state, lm.from, lm.to).score < -20) continue;
                const p = evaluateFileOpener(lm);
                if(p && p.kind === 'offered_central_trade') {
                    chosenPlan = p;
                    break;
                }
            }
        }
        if(!chosenPlan && topCands[0]) {
            const fallbackFile = imbalances.halfOpenFiles.own[0] || imbalances.openFiles[0] || topCands[0].to[0];
            chosenPlan = { move: topCands[0], kind: 'general_file_plan', fileChar: fallbackFile, targetPawnSq: imbalances.backwardPawns.opp[0] || '' };
        }

        if(chosenPlan) {
            const mv = chosenPlan.move;
            const keepBestLead = Boolean(bestSan && bestSan !== mv.san && !topCands.slice(0, 2).some(c => c.san === mv.san));
            const recSanOut = keepBestLead ? bestSan : mv.san;
            const targetDesc = chosenPlan.targetPawnSq
                ? `their backward/target pawn on ${chosenPlan.targetPawnSq}`
                : `targets along the ${chosenPlan.fileChar}-file`;
            const planExpl = chosenPlan.kind === 'offered_central_trade'
                ? (keepBestLead
                    ? `Play ${bestSan} and look to open the ${chosenPlan.fileChar}-file for your rooks with the central trade ${mv.san}! After ${mv.san} ${chosenPlan.oppCapSan} ${chosenPlan.recapSan}, your ${chosenPlan.fileChar}-pawn clears out to open the ${chosenPlan.fileChar}-file directly onto ${targetDesc}.`
                    : `Open the ${chosenPlan.fileChar}-file for your rooks with ${mv.san}! Offering a central trade on ${mv.to} invites ${chosenPlan.oppCapSan} ${chosenPlan.recapSan}, clearing your ${chosenPlan.fileChar}-pawn out of the way to open the ${chosenPlan.fileChar}-file directly onto ${targetDesc}.`)
                : chosenPlan.kind === 'piece_trade'
                    ? `Open a file for your rooks with ${mv.san}! Trading on ${mv.to} forces ${chosenPlan.recapSan}, which opens the ${chosenPlan.fileChar}-file so your rooks can pile pressure onto ${targetDesc}.`
                    : chosenPlan.kind === 'pawn_break' || chosenPlan.kind === 'pawn_trade'
                        ? `Create an open file for your rooks with the pawn break ${mv.san} — challenging their pawn structure cracks open the ${chosenPlan.fileChar}-file so your heavy pieces can double up and attack ${targetDesc}!`
                        : chosenPlan.kind === 'prep_trade'
                            ? `Prepare a file-opening trade with ${mv.san}! Challenging their minor piece aims to draw their pawn recapture and crack open the ${chosenPlan.fileChar}-file for your rooks to target ${targetDesc}.`
                            : `Use ${mv.san} to fight for the ${chosenPlan.fileChar}-file for your rooks, aiming your heavy pieces directly at ${targetDesc}.`;
            const targetFileIdx = FILES.indexOf(chosenPlan.fileChar);
            const alreadyHasRookOnFile = targetFileIdx >= 0 && state.byType[own].r.some(r => r.f === targetFileIdx);
            const openFileCue = alreadyHasRookOnFile
                ? `Once ${mv.san} opens the ${chosenPlan.fileChar}-file, how can your rooks double up or pile pressure along it?`
                : `Once ${mv.san} helps open the ${chosenPlan.fileChar}-file, which of your rooks should swing over to that file first?`;
            concepts.push(makeConcept({
                id: 'open_file_for_rooks_trade',
                title: `Open the ${chosenPlan.fileChar}-File for Your Rooks`,
                priority: 91,
                explanation: planExpl,
                habit: 'When your rooks lack open files, use a timely central piece trade or pawn break to open a file against a fixed or backward enemy pawn.',
                recommendedMove: recSanOut,
                squares: [mv.from, mv.to, chosenPlan.targetPawnSq, state.byType[own].r[0]?.sq],
                sans: [recSanOut, mv.san, chosenPlan.oppCapSan || '', chosenPlan.recapSan || ''],
                motifs: ['open_file', 'rook_plan', 'pawn_break', 'backward_pawn'],
                socraticCue: openFileCue
            }));
        }
    }

    // 11K. Backward Pawn Blockade & Freeing-Square Restraint (Priority 75, or 92 for restraining the freeing square before attacking!)
    {
        const oppDirBp = opp === 'w' ? 1 : -1;
        // Gather formal backward pawns PLUS half-open-file enemy pawns whose freeing square can be restrained
        const candidateBpSqs = [...imbalances.backwardPawns.opp];
        for(const fChar of imbalances.halfOpenFiles.own) {
            const fIdx = FILES.indexOf(fChar);
            if(fIdx < 1 || fIdx > 6) continue;
            for(const p of state.byType[opp].p) {
                if(p.f !== fIdx || candidateBpSqs.includes(p.sq)) continue;
                const rankFromOpp = opp === 'w' ? (p.r + 1) : (8 - p.r);
                if(rankFromOpp < 2 || rankFromOpp > 4) continue;
                const holeR = p.r + oppDirBp;
                if(holeR < 1 || holeR > 6 || state.grid[(holeR << 3) | fIdx]) continue;
                const adjOppBehind = state.byType[opp].p.some(ap => Math.abs(ap.f - fIdx) === 1 && (ap.r - p.r) * oppDirBp <= 0);
                if(!adjOppBehind) candidateBpSqs.push(p.sq);
            }
        }

        let backwardEmitted = false;
        if(candidateBpSqs.length > 0 && resolvedBest && !resolvedBest.captured) {
            chess.move(resolvedBest);
            const postRestrain = buildBoardState(chess);
            chess.undo();
            const [bFromF] = sqToFR(resolvedBest.from);
            const [bToF, bToR] = sqToFR(resolvedBest.to);

            for(const bpSq of candidateBpSqs) {
                const [bf, br] = sqToFR(bpSq);
                const holeR = br + oppDirBp;
                if(holeR < 0 || holeR > 7) continue;
                const holeSq = frToSq(bf, holeR);
                const fileChar = FILES[bf];
                const bestBlockadesHole = resolvedBest.to === holeSq;
                const bestRestrainsHole = !bestBlockadesHole
                    && !state.grid[(holeR << 3) | bf]
                    && ['n', 'b', 'q', 'r'].includes(resolvedBest.piece)
                    && attacksPieceFromSquare(postRestrain.grid, resolvedBest.piece, own, bToF, bToR, { f: bf, r: holeR })
                    && getAttackersOnGrid(postRestrain.grid, bf, holeR, own).length > getAttackersOnGrid(state.grid, bf, holeR, own).length;
                const bestClearsFile = bFromF === bf && bToF !== bf
                    && (state.byType[own].r.some(r => r.f === bf) || state.byType[own].q.some(q => q.f === bf) || imbalances.halfOpenFiles.own.includes(fileChar));

                if(bestRestrainsHole) {
                    // Check if student asked about attacking bpSq immediately (e.g. Qa4 hitting c6, met by Bd7 and freeing c5!)
                    let askedAttacksImmediately = false;
                    let askedCounterSan = '';
                    if(resolvedAsked && resolvedAsked.san !== bestSan) {
                        const bpCell = state.grid[(br << 3) | bf];
                        chess.move(resolvedAsked);
                        const postAskedBp = buildBoardState(chess);
                        const oppRepliesBp = chess.moves({ verbose: true });
                        const [atf, atr] = sqToFR(resolvedAsked.to);
                        const hitsBp = Boolean(bpCell && attacksPieceFromSquare(postAskedBp.grid, resolvedAsked.piece, own, atf, atr, bpCell));
                        const directFreeingPush = oppRepliesBp.find(r => r.from === bpSq && r.to === holeSq && computeStaticExchangeEval(postAskedBp, r.from, r.to).score >= -20);
                        const tempoCounter = oppRepliesBp.find(r => {
                            if(r.captured) return false;
                            if(computeStaticExchangeEval(postAskedBp, r.from, r.to).score < -20) return false;
                            const [rf, rr] = sqToFR(r.to);
                            const [rff, rfr] = sqToFR(r.from);
                            const sim = postAskedBp.grid.slice();
                            sim[frToIdx(rff, rfr)] = null;
                            sim[frToIdx(rf, rr)] = { type: r.piece, color: opp, sq: r.to, f: rf, r: rr };
                            return attacksPieceFromSquare(sim, r.piece, opp, rf, rr, { f: atf, r: atr })
                                && SEE_VALUES[r.piece] < SEE_VALUES[resolvedAsked.piece];
                        });
                        const safeDefender = !tempoCounter ? oppRepliesBp.find(r => {
                            if(r.captured || r.piece === 'k' || r.piece === 'q') return false;
                            if(computeStaticExchangeEval(postAskedBp, r.from, r.to).score < -20) return false;
                            const [rf, rr] = sqToFR(r.to);
                            const [rff, rfr] = sqToFR(r.from);
                            const sim = postAskedBp.grid.slice();
                            sim[frToIdx(rff, rfr)] = null;
                            sim[frToIdx(rf, rr)] = { type: r.piece, color: opp, sq: r.to, f: rf, r: rr };
                            return attacksPieceFromSquare(sim, r.piece, opp, rf, rr, { f: bf, r: br });
                        }) : null;
                        chess.undo();
                        if(hitsBp && (directFreeingPush || tempoCounter || safeDefender)) {
                            askedAttacksImmediately = true;
                            askedCounterSan = tempoCounter
                                ? tempoCounter.san
                                : (safeDefender ? safeDefender.san : (directFreeingPush ? directFreeingPush.san : ''));
                        }
                    }

                    const asksBackwardOrFreeing = /\b(?:backward|restrain\w*|freeing|blockad\w*|c5|c6|d5|d6)\b/i.test(question || '');
                    if(askedAttacksImmediately || bestClearsFile || (imbalances.backwardPawns.opp.includes(bpSq) && asksBackwardOrFreeing)) {
                        const clearClause = bestClearsFile ? ` while clearing the ${fileChar}-file for your rook` : '';
                        const counterClause = askedCounterSan
                            ? (askedCounterSan.toLowerCase() === holeSq
                                ? ` — they simply free their position with ${holeSq}`
                                : ` — ${askedCounterSan} defends ${bpSq} cleanly and lets them prepare the ${holeSq} break`)
                            : ` — that lets them free their position with ${holeSq}`;
                        const restrainExpl = askedAttacksImmediately
                            ? `Hold off on attacking ${bpSq} immediately with ${askedSan}${counterClause}! Instead, ${bestSan} restrains their ${holeSq} freeing break first, locking ${bpSq} as a permanent backward target on the ${fileChar}-file${clearClause}!`
                            : `${bestSan} restrains their ${holeSq} freeing break first, locking ${bpSq} as a permanent backward target on the ${fileChar}-file${clearClause}!`;
                        backwardEmitted = true;
                        concepts.push(makeConcept({
                            id: 'backward_pawn_blockade',
                            title: `Restrain ${holeSq} First to Lock the Backward ${bpSq} Pawn`,
                            priority: (askedAttacksImmediately || bestClearsFile) ? 92 : 78,
                            explanation: restrainExpl,
                            habit: 'Restrain a backward pawn\'s freeing square before attacking the pawn itself — once you lock down the square in front of it, the pawn becomes a permanent target on the half-open file.',
                            recommendedMove: bestSan,
                            avoidMove: askedAttacksImmediately ? askedSan : '',
                            squares: [bpSq, holeSq, resolvedBest.from, resolvedBest.to, askedAttacksImmediately ? resolvedAsked.to : null],
                            sans: [bestSan, askedAttacksImmediately ? askedSan : '', askedCounterSan],
                            motifs: ['backward_pawn', 'restraint', 'blockade', 'pawn_structure'],
                            socraticCue: `Once ${bestSan} locks down ${holeSq} and fixes their ${bpSq} pawn, how will your rooks pile pressure onto the ${fileChar}-file next?`
                        }));
                        break;
                    }
                }
            }
        }

        if(!backwardEmitted && imbalances.backwardPawns.opp.length > 0) {
            const bpSq = imbalances.backwardPawns.opp[0];
            const [bf, br] = sqToFR(bpSq);
            const holeSq = frToSq(bf, br + oppDirBp);
            const bestBlockadesHole = Boolean(resolvedBest && resolvedBest.to === holeSq);
            const bestPilesFile = Boolean(resolvedBest && (resolvedBest.piece === 'r' || resolvedBest.piece === 'q') && sqToFR(resolvedBest.to)[0] === bf);
            const asksBackward = /\bbackward\b/i.test(question || '');

            if(bestBlockadesHole || bestPilesFile || asksBackward) {
                concepts.push(makeConcept({
                    id: 'backward_pawn_blockade',
                    title: `Target the Backward Pawn on ${bpSq}`,
                    priority: 75,
                    explanation: bestBlockadesHole
                        ? `Freeze their backward ${bpSq} pawn by occupying the ${holeSq} hole with ${bestSan}! Once blockaded, you can pile rooks onto the ${FILES[bf]}-file.`
                        : `Target their backward ${bpSq} pawn down the half-open ${FILES[bf]}-file${bestSan ? ` with ${bestSan}` : ''} while locking down the ${holeSq} square right in front of it.`,
                    habit: IMBALANCE_GUIDANCE.pawn_structure.coachHabit,
                    recommendedMove: bestSan,
                    squares: [bpSq, holeSq, resolvedBest?.from, resolvedBest?.to],
                    sans: [bestSan],
                    motifs: ['backward_pawn', 'blockade', 'pawn_structure']
                }));
            }
        }
    }

    // 11L. Passed Pawn Knight Blockade (Priority 79)
    if(imbalances.passedPawns.opp.length > 0 && state.byType[own].n.length > 0 && resolvedBest) {
        const oppDir = opp === 'w' ? 1 : -1;
        const asksBlockade = /\b(?:passed\s+pawn|blockad\w*|stop\s+(?:their|his|her|the)\s+passed)\b/i.test(question || '');
        for(const pSq of imbalances.passedPawns.opp) {
            const [pf, pr] = sqToFR(pSq);
            const blockR = pr + oppDir;
            if(blockR < 0 || blockR > 7) continue;
            const blockSq = frToSq(pf, blockR);
            const bestLandsBlockade = resolvedBest.piece === 'n' && resolvedBest.to === blockSq;
            const bestRoutesToBlockade = asksBlockade && resolvedBest.piece === 'n' && (() => {
                const [tf, tr] = sqToFR(resolvedBest.to);
                const df = Math.abs(tf - pf), dr = Math.abs(tr - blockR);
                return (df === 1 && dr === 2) || (df === 2 && dr === 1);
            })();
            if(bestLandsBlockade || bestRoutesToBlockade) {
                concepts.push(makeConcept({
                    id: 'passed_pawn_knight_blockade',
                    title: `Blockade the Passed Pawn on ${blockSq} With a Knight`,
                    priority: bestLandsBlockade ? 79 : 76,
                    explanation: bestLandsBlockade
                        ? `Plant your knight right in front of their passed ${pSq} pawn with ${bestSan}! A knight is the ideal blockader because it freezes the pawn while still attacking surrounding squares.`
                        : `Route your knight toward the ${blockSq} blockading square with ${bestSan} — a knight right in front of their passed ${pSq} pawn freezes it while staying active.`,
                    habit: 'Blockade an enemy passed pawn right in front with a knight — it freezes the pawn without losing its own activity.',
                    recommendedMove: bestSan,
                    squares: [pSq, blockSq, resolvedBest.from, resolvedBest.to],
                    sans: [bestSan],
                    motifs: ['blockade', 'passed_pawn', 'knight']
                }));
                break;
            }
        }
    }

    // 11M. Minority Attack (Carlsbad / Queenside Minority Structure) (Priority 74-76)
    // Strict precondition: player MUST actually have at least 2 queenside pawns on a/b files!
    if((imbalances.phase === 'middlegame' || (imbalances.phase === 'opening' && imbalances.developmentLead.ownDeveloped >= 3 && imbalances.developmentLead.oppDeveloped >= 3)) && resolvedBest) {
        const ownQSide = state.byType[own].p.filter(p => p.f <= 2);
        const ownABPawns = state.byType[own].p.filter(p => p.f <= 1);
        const oppQSide = state.byType[opp].p.filter(p => p.f <= 2);
        const ownHasNoC = !ownQSide.some(p => p.f === 2);
        const oppHasC = oppQSide.some(p => p.f === 2);
        const hasMinority = ownHasNoC && oppHasC && ownABPawns.length >= 2 && ownQSide.length < oppQSide.length;

        if(hasMinority) {
            const cleanBestSan = stripSanAnnotations(bestSan);
            const isKingsideBestMove = Boolean(
                ['f', 'g', 'h'].includes(resolvedBest.to[0])
                || resolvedBest.piece === 'k'
            );
            const isQueensideMinoritySan = Boolean(
                /^[ab][3-6]$/.test(cleanBestSan)
                || /^[ab]x[bc][3-6]$/.test(cleanBestSan)
                || /^R[a-h]?[1-8]?[bc][18]$/.test(cleanBestSan)
                || /^Q[a-h]?[1-8]?c[27]$/.test(cleanBestSan)
            );
            const isMinorityMove = !isKingsideBestMove && isQueensideMinoritySan;
            const asksMinority = /\b(?:minority|carlsbad|queenside)\b/i.test(question || '');
            // NEVER fire minority_attack with a kingside prophylaxis move (h3, g3, Kh1, etc.)!
            if(isMinorityMove || (asksMinority && !isKingsideBestMove && !isBestWingProphPawn)) {
                const oppCPawn = oppQSide.find(p => p.f === 2);
                const oppKSideStorm = state.byType[opp].p.filter(p =>
                    p.f >= 5 && (opp === 'w' ? (p.r + 1) : (8 - p.r)) >= 4
                );
                const hasOppFlankStorm = oppKSideStorm.some(p => p.f >= 6);
                const isBPawnBreak = resolvedBest.piece === 'p' && resolvedBest.from[0] === 'b';
                const stormList = oppKSideStorm.map(p => p.sq).join('/');
                const leadText = (bestSan && isQueensideMinoritySan)
                    ? `Launch the minority attack with ${bestSan}!`
                    : (bestSan
                        ? `Prepare your queenside minority attack first with ${bestSan}!`
                        : 'Launch your queenside pawn break!');
                const minorityExpl = (isBPawnBreak && hasOppFlankStorm)
                    ? `Don't panic about their slow kingside wing advance (${stormList}) — strike first with the queenside minority attack ${bestSan}! Attacking their ${oppCPawn?.sq || 'c-file'} pawn chain base creates a lasting backward or isolated target and seizes the initiative much faster than their flank push.`
                    : `${leadText} Driving your queenside pawns against their ${oppCPawn?.sq || 'c-file'} pawn chain will leave them with a permanent backward or isolated weakness.`;
                concepts.push(makeConcept({
                    id: 'minority_attack',
                    title: (isBPawnBreak && hasOppFlankStorm)
                        ? 'Queenside Minority Attack vs. Slow Wing Storm'
                        : 'Queenside Minority Attack',
                    priority: (isBPawnBreak && hasOppFlankStorm) ? 87 : (isBPawnBreak ? 76 : 74),
                    explanation: minorityExpl,
                    habit: (isBPawnBreak && hasOppFlankStorm)
                        ? 'Don\'t panic against a slow wing advance — strike their pawn chain base with a minority attack (b4-b5) to create a lasting weakness and seize the initiative faster.'
                        : 'When you have fewer pawns on a wing against a fixed pawn chain, push the minority attack (b4-b5) to create a lasting weak pawn.',
                    recommendedMove: bestSan,
                    squares: [resolvedBest.from, resolvedBest.to, oppCPawn?.sq, ...(hasOppFlankStorm ? oppKSideStorm.slice(0, 2).map(p => p.sq) : [])],
                    sans: [bestSan],
                    motifs: ['minority_attack', 'pawn_structure']
                }));
            }
        }
    }

    // 11N. Rook-First Open-File Battery (Priority 75-78)
    if(imbalances.phase !== 'opening' && state.byType[own].r.length >= 1 && state.byType[own].q.length >= 1) {
        const ownDir = own === 'w' ? 1 : -1;
        const openOrHalfOpen = new Set([...imbalances.openFiles, ...imbalances.halfOpenFiles.own]);

        // Check if askedMove puts Queen in front of a Rook on an open/half-open file (or puts Queen on an open file while bestMove puts Rook there first)!
        let askedQueenInFront = false;
        let batteryFile = '';
        if(resolvedAsked && resolvedAsked.piece === 'q' && openOrHalfOpen.has(resolvedAsked.to[0])) {
            const [qf, qr] = sqToFR(resolvedAsked.to);
            const rookBehind = state.byType[own].r.find(r => r.f === qf && (qr - r.r) * ownDir > 0);
            const bestLeadsRookSameFile = Boolean(resolvedBest && resolvedBest.piece === 'r' && resolvedBest.to[0] === resolvedAsked.to[0]);
            if(rookBehind || bestLeadsRookSameFile) {
                askedQueenInFront = true;
                batteryFile = FILES[qf];
            }
        }

        // Check if bestMove puts Rook in front of Queen (or moves Queen behind Rook on the file!)
        let bestRookFirst = false;
        if(resolvedBest && openOrHalfOpen.has(resolvedBest.to[0])) {
            const [bf, br] = sqToFR(resolvedBest.to);
            if(resolvedBest.piece === 'r') {
                const queenBehind = state.byType[own].q.find(q => q.f === bf && (br - q.r) * ownDir > 0);
                if(queenBehind) {
                    bestRookFirst = true;
                    batteryFile = FILES[bf];
                }
            } else if(resolvedBest.piece === 'q') {
                const rookInFront = state.byType[own].r.find(r => r.f === bf && (r.r - br) * ownDir > 0);
                if(rookInFront) {
                    bestRookFirst = true;
                    batteryFile = FILES[bf];
                }
            }
        }

        if((askedQueenInFront && (!resolvedBest || resolvedBest.san !== askedSan)) || bestRookFirst) {
            concepts.push(makeConcept({
                id: 'rook_first_open_file_battery',
                title: `Rook-First Battery on the ${batteryFile}-File`,
                priority: askedQueenInFront ? 78 : 75,
                explanation: askedQueenInFront
                    ? `Put the rook in front when doubling on the ${batteryFile}-file! Putting your queen ahead with ${askedSan} exposes her on the entry squares — lead with your rook${bestSan ? ` (${bestSan})` : ''} and back it up with your queen.`
                    : `Build a rook-first battery on the ${batteryFile}-file with ${bestSan}! Putting the rook in front lets it take the first exchange while your queen backs it up safely.`,
                habit: 'When doubling rook and queen on an open file, lead with the rook in front so your queen stays safe behind it.',
                recommendedMove: bestSan,
                avoidMove: askedQueenInFront ? askedSan : '',
                squares: [resolvedBest?.from, resolvedBest?.to, resolvedAsked?.to],
                sans: [bestSan, askedQueenInFront ? askedSan : ''],
                motifs: ['open_file', 'battery', 'rook_first']
            }));
        }
    }

    // 11O. Fear of Ghosts: Don't Retreat an Unattacked Active Centralized Piece (Priority 86)
    if(!mateInOneMove && !chess.in_check() && resolvedAsked && resolvedBest && resolvedAsked.san !== resolvedBest.san
        && ['q', 'r', 'b', 'n'].includes(resolvedAsked.piece)
        && !resolvedAsked.captured && !resolvedAsked.san.includes('+')) {
        const [fromF, fromR] = sqToFR(resolvedAsked.from);
        const [toF, toR] = sqToFR(resolvedAsked.to);
        const ownDir = own === 'w' ? 1 : -1;
        const fromRelRank = own === 'w' ? fromR + 1 : 8 - fromR;
        const toRelRank = own === 'w' ? toR + 1 : 8 - toR;
        const isCentralActive = fromF >= 2 && fromF <= 5 && fromRelRank >= 4;
        const isRetreatBack = (toR - fromR) * ownDir <= -1 && toRelRank <= 3;
        const notCurrentlyAttacked = getAttackersOnGrid(state.grid, fromF, fromR, opp).length === 0;
        const sfDropsEval = askedMoveEval?.deltaCp != null && askedMoveEval.deltaCp <= -40;
        const questionFearGhost = /\b(?:before\s+they|might\s+attack|kick|chase|retreat|pull\s+back|run\s+away|scared|afraid|ghost|safety\s+first|tuck\s+my\s+(?:queen|knight|bishop))\b/i.test(question || '');
        if(isCentralActive && isRetreatBack && notCurrentlyAttacked && (sfDropsEval || questionFearGhost) && resolvedBest.from !== resolvedAsked.from) {
            const pName = PIECE_NAMES[resolvedAsked.piece];
            concepts.push(makeConcept({
                id: 'fear_of_ghosts_active_piece',
                title: 'Don\'t Retreat From Imaginary Ghosts',
                priority: 86,
                explanation: `Don't retreat from imaginary ghosts! Your ${pName} on ${resolvedAsked.from} is active, centralized, and NOT currently under attack — pulling it back early with ${askedSan} hands them a free tempo. Wait until a real threat actually arrives and improve your army with ${bestSan} instead!`,
                habit: 'Never retreat an active centralized piece out of fear of imaginary threats — wait until they actually attack it, and use your turn to improve another piece.',
                recommendedMove: bestSan,
                avoidMove: askedSan,
                squares: [resolvedAsked.from, resolvedAsked.to, resolvedBest.from, resolvedBest.to],
                sans: [bestSan, askedSan],
                motifs: ['fear_of_ghosts', 'piece_activity', 'tempo']
            }));
        }
    }

    // 11P. Wrong Side of the Board: Play Where Your Central Pawn Chain Points (Priority 86)
    if(!mateInOneMove && !chess.in_check() && imbalances.phase !== 'endgame' && resolvedBest) {
        const ownDir = own === 'w' ? 1 : -1;
        // Find own central pawn chain (prefer core d-e file chain like e4-d5 -> queenside or d4-e5 -> kingside,
        // before falling back to c-d / e-f chains!)
        let chainBase = null, chainHead = null, chainPoints = '';
        const findChain = (baseFiles, headFiles) => {
            for(const p of state.byType[own].p) {
                if(!baseFiles.includes(p.f)) continue;
                const headR = p.r + ownDir;
                if(headR < 0 || headR > 7) continue;
                for(const df of [-1, 1]) {
                    const hf = p.f + df;
                    if(!headFiles.includes(hf)) continue;
                    const head = state.grid[(headR << 3) | hf];
                    if(head && head.color === own && head.type === 'p') {
                        const headRelRank = own === 'w' ? head.r + 1 : 8 - head.r;
                        const frontR = head.r + ownDir;
                        const blockedAhead = frontR >= 0 && frontR <= 7 && state.grid[(frontR << 3) | head.f]?.type === 'p' && state.grid[(frontR << 3) | head.f]?.color === opp;
                        if(headRelRank >= 5 || blockedAhead) {
                            return { base: p, head, points: df < 0 ? 'queenside' : 'kingside' };
                        }
                    }
                }
            }
            return null;
        };
        const foundChain = findChain([3, 4], [3, 4]) || findChain([1, 2, 3, 4, 5, 6], [2, 3, 4, 5]);
        if(foundChain) {
            chainBase = foundChain.base;
            chainHead = foundChain.head;
            chainPoints = foundChain.points;
        }

        if(chainPoints && chainBase && chainHead) {
            const oppositeWing = chainPoints === 'queenside' ? 'kingside' : 'queenside';
            const qMentionsOppWingAttack = Boolean(
                question && new RegExp(`\\b(?:${oppositeWing}|attack\\s+(?:on\\s+the\\s+)?${oppositeWing}|kingside\\s+attack|queenside\\s+attack)\\b`, 'i').test(question)
                && new RegExp(`\\b${oppositeWing}\\b`, 'i').test(question)
            );
            const askedMovesToOppWing = Boolean(
                resolvedAsked && resolvedAsked.san !== resolvedBest.san && !resolvedAsked.captured
                && ((oppositeWing === 'kingside' && ['e', 'f', 'g', 'h'].includes(resolvedAsked.to[0])
                    && (['f', 'g', 'h'].includes(resolvedAsked.to[0]) || (resolvedAsked.piece === 'n' && ['e2', 'e7'].includes(resolvedAsked.to))))
                    || (oppositeWing === 'queenside' && ['a', 'b', 'c'].includes(resolvedAsked.to[0])))
            );
            const bestPlaysCorrectSide = (chainPoints === 'queenside' && sqToFR(resolvedBest.to)[0] <= 4)
                || (chainPoints === 'kingside' && sqToFR(resolvedBest.to)[0] >= 3);
            const sfRejectsAsked = askedMoveEval?.deltaCp != null ? askedMoveEval.deltaCp <= -35 : true;

            if(bestPlaysCorrectSide && ((qMentionsOppWingAttack && (askedMovesToOppWing || !resolvedAsked)) || (askedMovesToOppWing && qMentionsOppWingAttack) || (askedMovesToOppWing && sfRejectsAsked && /\battack\b/i.test(question || '')))) {
                concepts.push(makeConcept({
                    id: 'wrong_side_of_board_pawn_chain',
                    title: `Play Where Your Pawn Chain Points (${chainPoints.charAt(0).toUpperCase() + chainPoints.slice(1)})`,
                    priority: 86,
                    explanation: `Play on the side of the board where your pawn chain points! Your ${chainBase.sq}-${chainHead.sq} pawn chain points toward the ${chainPoints}, not the ${oppositeWing}${askedSan && askedMovesToOppWing ? ` — trying to force an attack on the ${oppositeWing} with ${askedSan} leaves your pieces fighting on the wrong wing` : ''}. Play in the ${chainPoints} and center with ${bestSan} instead!`,
                    habit: 'Read your central pawn chain like a signpost: expand and attack on the side where your pawn chain points, not on the opposite wing.',
                    recommendedMove: bestSan,
                    avoidMove: askedMovesToOppWing ? askedSan : '',
                    squares: [chainBase.sq, chainHead.sq, resolvedBest.from, resolvedBest.to, askedMovesToOppWing ? resolvedAsked.to : null],
                    sans: [bestSan, askedMovesToOppWing ? askedSan : ''],
                    motifs: ['pawn_chain_direction', 'wrong_wing', 'pawn_structure']
                }));
            }
        }
    }

    // =========================================================================
    // 12. PASSIVE PIECE IMPROVEMENT (Fallback Strategic Concept, Priority 70)
    // =========================================================================
    if(resolvedBest && !resolvedBest.captured && !mateInOneMove) {
        const moverBefore = state.grid[frToIdx(...sqToFR(resolvedBest.from))];
        if(moverBefore && moverBefore.type !== 'p') {
            chess.move(resolvedBest);
            const post = buildBoardState(chess);
            chess.undo();
            const moverAfter = post.grid[frToIdx(...sqToFR(resolvedBest.to))];
            const mobBefore = moverBefore.type === 'k' ? 0 : pieceMobility(state, moverBefore);
            const mobAfter = moverAfter && moverAfter.type !== 'k' ? pieceMobility(post, moverAfter) : 0;

            const backR = own === 'w' ? 0 : 7;
            const isRimKnight = moverBefore.type === 'n' && (moverBefore.f === 0 || moverBefore.f === 7);
            const isBackRankRook = moverBefore.type === 'r' && moverBefore.r === backR && (moverBefore.f === 0 || moverBefore.f === 7);
            const isActiveEndgameKing = moverBefore.type === 'k' && imbalances.phase === 'endgame';
            const improvesScope = mobAfter >= mobBefore + 2 || isRimKnight || isBackRankRook || isActiveEndgameKing;

            if(improvesScope) {
                const pieceWord = PIECE_NAMES[moverBefore.type];
                const explanation = isActiveEndgameKing
                    ? `Activate your king with ${bestSan}! Once queens are off, your king becomes a fighting piece that should march toward the center.`
                    : `Improve your least active piece with ${bestSan} — shifting your ${pieceWord} from ${resolvedBest.from} to ${resolvedBest.to} gives it much better scope and brings your whole team into the game.`;
                const guidance = getPedagogyGuidance({ eloBand: band, conceptFamily: (isActiveEndgameKing || imbalances.phase === 'endgame') ? 'endgame' : 'imbalances' });
                concepts.push(makeConcept({
                    id: 'passive_piece_improvement',
                    title: isActiveEndgameKing ? 'Activate Your King in the Endgame' : `Improve Your Passive ${pieceWord.charAt(0).toUpperCase() + pieceWord.slice(1)}`,
                    priority: 70,
                    explanation,
                    habit: guidance.habit,
                    recommendedMove: bestSan,
                    squares: [resolvedBest.from, resolvedBest.to],
                    sans: [bestSan],
                    motifs: [isActiveEndgameKing ? 'active_king' : 'improve_worst_piece']
                }));
            }
        }
    }

    // Final Elo-band jargon sanitizer & crisp Socratic micro-hook across all emitted concepts
    const isTimeScramble = Boolean(
        timeTrouble
        || (timeLeftSec !== null && Number.isFinite(Number(timeLeftSec)) && Number(timeLeftSec) <= 15)
        || (clockSec !== null && Number.isFinite(Number(clockSec)) && Number(clockSec) <= 15)
        || (question && /\b(?:\d+\s*sec(?:ond)?s?\s+left|9\s*sec|time\s+scramble|flagging|low\s+on\s+time|almost\s+out\s+of\s+time)\b/i.test(question))
    );
    const isBareSpoilerOnly = Boolean(
        question && /^\s*(?:just\s+tell\s+me|what(?:'s|\s+is)\s+the\s+best\s+move|give\s+me\s+the\s+move)[.!?]*$/i.test(question.trim())
    );
    const suppressSocratic = isTimeScramble || isBareSpoilerOnly;

    for(const c of concepts) {
        c.title = sanitizeEloJargon(c.title, band);
        c.explanation = sanitizeEloJargon(c.explanation, band);
        c.habit = sanitizeEloJargon(c.habit, band);
        c.socraticCue = buildSocraticCue(c, { eloBand: band, suppressSocratic, state, own, resolvedBest, resolvedAsked });
    }

    // Question-intent relevance calibration (prevents prophylaxis hijacking & boosts explicitly asked topics)
    applyQuestionRelevanceBoost(concepts, question, { prophylaxis });

    // Sort deterministically by priority descending, then ID ascending
    concepts.sort((a, b) => (b.priority - a.priority) || a.id.localeCompare(b.id));

    return {
        primaryConcept: concepts[0] || null,
        concepts,
        prophylaxis,
        imbalances
    };
}

const PROPHYLAXIS_QUESTION_RX = /\b(?:h3|h6|g3|g6|a3|a6|a4|a5|Kh1|Kh8|Kg1|Kg8|Rb1|Rb8|Bf5|Bf4|prophylax\w*|prevent\w*|stop(?:ping)?\s+(?:their|his|her|white'?s|black'?s|the\s+opponent'?s)?|quiet\s+move|slow\s+move|passive\s+move|waste\s+a\s+tempo|why\s+tuck|tuck\w*\s+(?:my|the)\s+king|castle\s+into|luft|back[- ]rank\s+escape|if\s+it\s+were\s+their\s+turn|what\s+(?:are\s+they|is\s+(?:my\s+opponent|white|black))\s+(?:threatening|planning|trying))\b/i;

const QUESTION_TOPIC_BOOSTS = Object.freeze([
    { rx: /\b(?:castl(?:e|ing)|o-o(?:-o)?|0-0(?:-0)?)\b[^.!?]*\b(?:legal|allowed|rule|attacked|under\s+(?:attack|fire)|rook|still\s+castle)|\b(?:legal|allowed|can\s+i(?:\s+still)?|rook\b[^.!?]*\battacked)\b[^.!?]*\b(?:castl(?:e|ing)|o-o)\b/i, ids: ['castling_rules_myth'] },
    { rx: /\b(?:fake\s+threat|bluff|defend\s+passively|passive\s+move|grovel|ignore\s+(?:the|their|that)\s+threat|or\s+(?:can\s+i\s+)?castle|have\s+to\s+(?:play\b[^.!?]{0,30}\bto\s+)?defend)\b/i, ids: ['ignore_fake_threat_castle'] },
    { rx: /\b(?:where\s+(?:should\s+i|do\s+i|to)\s+(?:retreat|move|put|tuck|save)|my\s+(?:queen|rook|bishop|knight)\s+is\s+(?:attacked|under\s+(?:attack|fire)|kicked|chased)|save\s+my\s+(?:queen|rook|bishop|knight)|retreat\s+my\s+(?:queen|rook|bishop|knight)|attacked\s+(?:queen|rook|bishop|knight))\b/i, ids: ['attacked_piece_rescue_plan', 'alekhines_gun_backward_pawn'] },
    { rx: /\b(?:attract\w*|deflect\w*|overload\w*|remov\w*\s+(?:the\s+)?defender|lure|decoy\s+sac|winning\s+tactic|combination)\b/i, ids: ['removing_defender_deflection_attraction'] },
    { rx: /\b(?:outside\s+passed\s+pawn|decoy\s+pawn|distant\s+passed\s+pawn|pawn\s+endgame)\b/i, ids: ['outside_passed_pawn_decoy'] },
    { rx: /\b(?:6\s*(?:=|equals?|!=|does\s+not\s+equal)\s*6|3\s*\+\s*3\s*(?:vs\.?|for|against|equals?|=)\s*5\s*\+\s*1|5\s*\+\s*1\s*(?:vs\.?|for|against|equals?|=)\s*3\s*\+\s*3|(?:rook\s+and\s+(?:a\s+)?pawn|r\s*\+\s*p)\s+(?:for|vs\.?|against)\s+(?:two\s+(?:minor|pieces?)|(?:my\s+|a\s+)?(?:bishop\s+and\s+knight|knight\s+and\s+bishop)|b\s*\+\s*n)|(?:two\s+(?:minor|pieces?)|(?:my\s+|a\s+)?(?:bishop\s+and\s+knight|knight\s+and\s+bishop)|b\s*\+\s*n)\s+(?:for|vs\.?|against)\s+(?:their\s+|a\s+)?(?:rook\s+and\s+(?:a\s+)?pawn|r\s*\+\s*p)|minor\s+pieces?\s+for\s+(?:their\s+|a\s+)?rook(?:\s+and\s+(?:a\s+)?pawn)?|nxf7|bxf7|nxf2|bxf2)\b/i, ids: ['six_not_equal_six_trade'] },
    { rx: /\b(?:kick(?:ing)?\s+(?:the|their)\s+knight|tempo|punish\w*)\b/i, ids: ['opening_tempo_punishment'] },
    { rx: /\b(?:back[- ]rank|breathing\s+room|escape\s+square|luft|trapped\s+behind)\b/i, ids: ['back_rank_mate_threat'] },
    { rx: /\b(?:center\s+fork|fork\s+trick|real\s+sacrifice|temporary\s+sac)\b/i, ids: ['center_fork_trick'] },
    { rx: /\b(?:bishop\s+pair|two\s+bishops|neutraliz\w*\s+(?:their|his|her|the)?\s*(?:strong\s+|fianchettoed\s+)?bishop|good\s+bishop|bad\s+bishop|trade\s+(?:my\s+)?bad\s+bishop|lock\s+the\s+center|tall\s+pawn|activat\w*\s+(?:my\s+|the\s+)?(?:blocked\s+|hemmed[- ]in\s+)?bishop)\b/i, ids: ['bishop_pair_strategy', 'dont_lock_center_with_bishop_pair', 'good_vs_bad_bishop', 'bad_bishop_vs_good_knight', 'tall_pawn_bad_bishop_vs_knight', 'trade_bad_bishop_for_good_piece', 'activate_blocked_bishop'] },
    { rx: /\b(?:fianchetto\w*|crack\s+(?:their|the|this)?\s*(?:fianchetto|kingside|queenside|g6|g3|dragon|kid)|bg7|bg2|bh6|bh3|ba6|ba3)\b/i, ids: ['weak_color_complex_battery'] },
    { rx: /\b(?:alekhine'?s?\s+gun|triple\s+(?:on|up|heavies|battery)|stack\s+rooks|rooks?\s+in\s+front)\b/i, ids: ['alekhines_gun_backward_pawn', 'rook_first_open_file_battery'] },
    { rx: /\b(?:(?:open|half[- ]open)\s+file|rook\s+(?:target|plan|file)|create\s+(?:an?\s+)?(?:open|half[- ]open)\s+file)\b/i, ids: ['open_file_for_rooks_trade', 'alekhines_gun_backward_pawn', 'rook_first_open_file_battery'] },
    { rx: /\b(?:always\s+check|pointless\s+check|check\s+just\s+to\s+check|patzer\s+sees\s+a\s+check|bb5\+|bb4\+)\b/i, ids: ['stop_pointless_check_myth'] },
    { rx: /\b(?:poisoned\s+pawn|free\s+(?:[a-h][1-8][- ]?)?pawn|hanging\s+(?:[a-h][1-8][- ]?)?pawn|grab(?:bing)?\s+(?:the|that|a)?\s*(?:free\s+|hanging\s+)?(?:[a-h][1-8][- ]?)?pawn|pawn\s+grab|greed\w*|qxc4|qxb2|qxg2|bxb2|qxb7|qxg7)\b/i, ids: ['poisoned_pawn_vs_development'] },
    { rx: /\b(?:stop\s+them\s+(?:from\s+)?castl|prevent\s+(?:them\s+from\s+)?castl|trap\s+(?:their|the)\s+king|keep\s+(?:their|the)\s+king\s+(?:in\s+the\s+center|uncastled)|uncastled\s+king)\b/i, ids: ['keep_uncastled_king_trapped', 'development_lead_open_center'] },
    { rx: /\b(?:flank\s+attack|pawn\s+storm|wing\s+attack|counter\w*\s+in\s+the\s+center|hook|g5|h5|g4|h4)\b/i, ids: ['counter_flank_attack_in_center', 'blunt_kingside_pawn_storm'] },
    { rx: /\b(?:lone\s+king|king\s+and\s+rook|rook\s+and\s+king|king\s+and\s+queen|queen\s+and\s+king|box\s+mate|checkmate\s+with\s+(?:a\s+)?(?:rook|queen|two\s+rooks))\b/i, ids: ['lone_king_kr_box_mate', 'lone_king_kq_teamwork_mate', 'two_rook_ladder_finish', 'ladder_mate_rook_safety'] },
    { rx: /\b(?:opposite[- ]colored|trade\s+off\s+(?:all\s+)?(?:the\s+)?rooks\s+and\s+queens|queens\s+and\s+rooks)\b/i, ids: ['opposite_colored_bishops'] },
    { rx: /\b(?:isolated|iqp)\b/i, ids: ['iqp_strategy'] },
    { rx: /\b(?:backward|restrain\w*|freeing\s+(?:break|push))\b/i, ids: ['backward_pawn_blockade'] },
    { rx: /\b(?:passed\s+pawn|passer|blockad\w*|stop\s+(?:their|his|her|the)\s+passed)\b/i, ids: ['passed_pawn_knight_blockade', 'rook_behind_passed_pawn', 'rule_of_the_square'] },
    { rx: /\b(?:space|cramped|lock(?:ed|ing)?|retreat(?:ing)?|tension|pawn\s+chain|base\s+of)\b/i, ids: ['space_advantage_avoid_trades', 'cramped_pawn_break', 'keep_tension_against_cramped', 'pawn_chain_base_break'] },
    { rx: /\b(?:outpost|sleeping|asleep|bad\s+bishop|good\s+knight|hemmed[- ]in|tall\s+pawn)\b/i, ids: ['permanent_knight_outpost', 'bad_bishop_vs_good_knight', 'tall_pawn_bad_bishop_vs_knight', 'passive_piece_improvement'] },
    { rx: /\b(?:minority|carlsbad|queenside\s+pawn)\b/i, ids: ['minority_attack'] },
    { rx: /\b(?:hole|weak\s+square|leave\s+a\s+hole|a3\b.*\bb4|b4\b.*\ba3)\b/i, ids: ['pawn_push_permanent_hole'] },
    { rx: /\b(?:checking\s+me\s+from\s+behind|bridge|lucena|stuck\s+on\s+[a-h][18]|cut\s+off|shield\s+my\s+king)\b/i, ids: ['lucena_bridge'] },
    { rx: /\b(?:defend\s+this\s+rook\s+endgame|without\s+getting\s+mated|philidor|hold\s+this\s+rook\s+endgame|3rd\s+rank|6th\s+rank)\b/i, ids: ['philidor_defense'] },
    { rx: /\b(?:race|catch\s+(?:their|the|that)?\s*pawn|on\s+(?:its|my)\s+own|square\s+rule|rule\s+of\s+the\s+square|outrun|promote\s+first)\b/i, ids: ['rule_of_the_square'] },
    { rx: /\b(?:king\s+in\s+front|push\s+(?:my|the)\s+pawn|opposition|win\s+this\s+pawn\s+endgame)\b/i, ids: ['kp_opposition'] },
    { rx: /\b(?:stalemate|draw\s+this|7th[- ]rank|seventh[- ]rank|[acfh][- ]pawn|corner\s+fortress)\b/i, ids: ['stalemate_trap', 'queen_vs_7th_rank_cf_pawn'] },
    { rx: /\b(?:trade|swap|simplify|simplif\w*)\b[^.!?]*\b(?:ahead|up\s+a|extra\s+material|winning)\b|\b(?:ahead|up\s+a|up\s+material)\b[^.!?]*\b(?:trade|swap|simplify)\b/i, ids: ['up_material_trade_pieces_not_pawns'] },
    { rx: /\b(?:rook\b[^.!?]*\b(?:open\s+file|double|lead\s+with|in\s+front)|(?:open\s+file|double|lead\s+with)\b[^.!?]*\brook|queen\s+or\s+rook\s+first|battery)\b/i, ids: ['rook_first_open_file_battery'] },
    { rx: /\b(?:same[- ]side|pawn\s+storm|rook\s+lift|g4\b|g5\b|f4\b)\b/i, ids: ['same_side_rook_lift'] },
    { rx: /\b(?:in[- ]between|zwischenzug|before\s+recaptur\w*|recapture\s+right\s+away)\b/i, ids: ['zwischenzug_in_between'] },
    { rx: /\b(?:pin(?:ned|ning)?|pile\s+on)\b/i, ids: ['pile_on_pinned_piece', 'bad_pin_capture_along_ray'] },
    { rx: /\b(?:ladder|two\s+rooks|box\s+mate|checkmate\s+with\s+two\s+rooks)\b/i, ids: ['two_rook_ladder_finish', 'ladder_mate_rook_safety'] },
    { rx: /\b(?:discovered|trick|winning\s+shot|kicked\s+my|attacked\s+my|save\s+my|fork)\b/i, ids: ['discovered_check_tactic', 'check_fork_tactic', 'mate_in_one', 'danger_levels_counterthreat', 'dark_square_weaknesses_mate'] },
    { rx: /\b(?:exchange\s+sac|sacrific\w*|give\s+up\s+(?:the|my)\s+rook)\b/i, ids: ['positional_exchange_sacrifice'] },
    { rx: /\b(?:perpetual|save\s+(?:the|this)\s+game|draw\s+by\s+checks?|still\s+draw)\b/i, ids: ['perpetual_check_resource'] },
    { rx: /\b(?:underpromot\w*|promot\w*\s+to\s+a\s+(?:knight|rook|bishop)|knight\s+promotion)\b/i, ids: ['underpromotion_tactic'] },
    { rx: /\b(?:dark[- ]square|light[- ]square|color[- ]complex|holes\s+around\s+(?:their|the)\s+king|weak\s+(?:dark|light)\s+squares)\b/i, ids: ['dark_square_weaknesses_mate'] },
    { rx: /\b(?:cheapest|take\s+with\s+(?:my|the)\s+(?:knight|bishop|rook|queen|pawn)\s+first|which\s+piece\s+should\s+i\s+take\s+with)\b/i, ids: ['cheapest_attacker_first'] },
    { rx: /\b(?:trade\s+my\s+queen|worth\s+a\s+queen|point\s+math|rook\s+and\s+bishop|two\s+(?:minor|piece|bishop|knight)s?|bishop\s+and\s+knight|stops?\s+ahead|takes,\s*pawn\s+takes)\b/i, ids: ['trade_point_math', 'queen_vs_two_pieces_trade_math'] },
    { rx: /\b(?:asleep|undeveloped|hasn'?t\s+moved|active\s+(?:knight|bishop|piece)|activity\s+vs|worth\s+the\s+same)\b/i, ids: ['bad_trade_active_vs_asleep'] },
    { rx: /\b(?:castle\s+into|pawn\s+storm|queenside\s+or\s+kingside|which\s+side\s+should\s+i\s+castle|o-o-o\s+or\s+o-o)\b/i, ids: ['castling_into_pawn_storm'] },
    { rx: /\b(?:before\s+they\s+attack|might\s+attack|imaginary|ghost|retreat\s+my\s+(?:queen|knight|bishop)|pull\s+back\s+my)\b/i, ids: ['fear_of_ghosts_active_piece'] },
    { rx: /\b(?:which\s+side\s+of\s+the\s+board|wrong\s+(?:side|wing)|pawn\s+chain\s+points?|kingside\s+attack|queenside\s+attack)\b/i, ids: ['wrong_side_of_board_pawn_chain'] }
]);

function applyQuestionRelevanceBoost(concepts, question = '', { prophylaxis = null } = {}) {
    if(!Array.isArray(concepts) || !concepts.length) return;
    const q = String(question || '').trim();

    // 1. Prophylaxis priority gating: only priority 92 when the question asks about a quiet/preventive move
    //    (or prophylaxis explicitly stops an immediate mate threat); otherwise demote to 62 so it never hijacks
    //    explicit imbalance, endgame, or tactical questions.
    const prophSan = prophylaxis?.candidateSan ? stripSanAnnotations(prophylaxis.candidateSan) : '';
    const askedWhyProphSan = Boolean(
        q && prophSan
        && /\b(?:why|quiet|slow|passive|tempo|purpose|idea|prophylax\w*|prevent\w*|stop\w*)\b/i.test(q)
        && new RegExp(`\\b${prophSan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(q)
    );
    const asksProphylaxis = Boolean(
        (q && PROPHYLAXIS_QUESTION_RX.test(q))
        || askedWhyProphSan
        || prophylaxis?.threatKind === 'mate_threat'
    );

    for(const c of concepts) {
        if(c.id === 'plain_english_prophylaxis') {
            c.priority = asksProphylaxis ? 92 : 62;
        }
    }

    if(!q) return;

    // 2. Semantic topic relevance boost (+22 once per matching concept)
    const boostedIds = new Set();
    for(const rule of QUESTION_TOPIC_BOOSTS) {
        if(rule.rx.test(q)) {
            for(const id of rule.ids) boostedIds.add(id);
        }
    }
    if(!boostedIds.size) return;

    for(const c of concepts) {
        if(boostedIds.has(c.id)) {
            c.priority += 22;
        }
    }
}
