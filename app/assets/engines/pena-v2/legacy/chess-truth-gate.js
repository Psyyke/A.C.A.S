// Deterministic board-truth gate for Pena AI replies.
// Catches subtle chess hallucinations that slip past basic piece-placement checks:
//   1. Exact pawn/piece attack & defense geometry (strict blocker checks, no sideways/backward pawn guards, same-diagonal checks)
//   2. Impossible bishop-pair same-diagonal claims
//   3. Exact file-opening verification (replaying moves so 1...d5 or h4 can never claim to "open the d/h-file")
//   4. True pin & file-pin mobility / legal pinner-capture checks
//   5. Move legality, wrong-turn moves, occupied pawn pushes, and phantom queen-trade checks
//   6. Exact sole-defender counts, bishop-pair trade validity, and CaptureExchange SEE checks
//   7. Spatial edge-of-board and pawn-direction ("in front of") checks
//   8. Polarity-inversion ("gift" on opponent mate threat) and vacuous-stub guards
import { Chess, SQUARES } from '../../libraries/chessjs/chess.js';
import CaptureExchange from '../../../js/misc/captureExchange.js';
import { effectiveDefenders, pinAwareSee } from '../binprop-chess.js';
import { pinnedDefenders } from '../binprop-witnesses.js';
import { NAMES, allSquares, attackersOf, attacksFrom, fr, pinOf, sq } from '../thought-questions.js';
import { tryMove } from './thought-injection.js';
import { withTurn } from './factsheet.js';

const TYPES = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
const other = c => c === 'w' ? 'b' : 'w';
const isLightSquare = s => ((s.charCodeAt(0) - 97) + (Number(s[1]) - 1)) % 2 === 1;
const isEdgeSquare = s => s[0] === 'a' || s[0] === 'h' || s[1] === '1' || s[1] === '8';

const _LEGAL_MOVES_LRU = new Map();
const LEGAL_MOVES_LRU_MAX = 16;

function getCachedLegalMoves(board) {
    if(!board) return [];
    const key = board.fen();
    if(_LEGAL_MOVES_LRU.has(key)) {
        const hit = _LEGAL_MOVES_LRU.get(key);
        _LEGAL_MOVES_LRU.delete(key);
        _LEGAL_MOVES_LRU.set(key, hit);
        return hit;
    }
    const moves = board.moves({ verbose: true });
    if(_LEGAL_MOVES_LRU.size >= LEGAL_MOVES_LRU_MAX) {
        const oldest = _LEGAL_MOVES_LRU.keys().next().value;
        _LEGAL_MOVES_LRU.delete(oldest);
    }
    _LEGAL_MOVES_LRU.set(key, moves);
    return moves;
}

function getBoard(fen) {
    if(!fen) return null;
    try { return new Chess(fen); } catch { return null; }
}

function playedLast(beforeFen, fen) {
    if(!beforeFen || !fen) return null;
    const before = getBoard(beforeFen);
    if(!before) return null;
    const target = fen.split(' ')[0];
    for(const mv of before.moves({ verbose: true })) {
        before.move(mv);
        const match = before.fen().split(' ')[0] === target;
        before.undo();
        if(match) return mv;
    }
    return null;
}

// Strict attack check: 0 blockers for normal rays; allows 1 same-color compatible slider ONLY when allowBattery is true.
function strictlyReaches(board, from, to, { allowBattery = true } = {}) {
    if(!board || !from || !to || from === to) return false;
    const p = board.get(from);
    if(!p) return false;
    const [fx, fy] = fr(from), [tx, ty] = fr(to);
    const dx = tx - fx, dy = ty - fy;
    if(p.type === 'p') return Math.abs(dx) === 1 && dy === (p.color === 'w' ? 1 : -1);
    if(p.type === 'n') return Math.abs(dx * dy) === 2;
    if(p.type === 'k') return Math.max(Math.abs(dx), Math.abs(dy)) === 1;
    const straight = dx === 0 || dy === 0;
    const diag = Math.abs(dx) === Math.abs(dy);
    if(p.type === 'r' && !straight) return false;
    if(p.type === 'b' && !diag) return false;
    if(p.type === 'q' && !straight && !diag) return false;
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    let batteryPartners = 0;
    for(let i = 1; i < steps; i++) {
        const mid = sq(fx + sx * i, fy + sy * i);
        const occ = board.get(mid);
        if(!occ) continue;
        if(!allowBattery) return false;
        const compat = occ.color === p.color && (occ.type === 'q' || (diag ? occ.type === 'b' : occ.type === 'r'));
        if(!compat || ++batteryPartners > 1) return false;
    }
    return true;
}

// Replays a SAN move on fen, beforeFen, or opposite-turn fen to get { before, after, move }.
function resolveMoveContext(san, fen, beforeFen = '') {
    if(!san) return null;
    const clean = san.replace(/^\.{3}\s*/, '').replace(/[+#!?]+$/, '');
    const candidates = [fen, beforeFen, withTurn(fen, other(fen.split(' ')[1]))].filter(Boolean);
    for(const f of candidates) {
        const res = tryMove(f, clean);
        if(res) return { before: new Chess(f), after: res.chess, move: res.move, fromFen: f };
    }
    return null;
}

const HYPOTHETICAL_LEAD = /\b(?:if|when|whenever|once|after|before|would|could|might|may|will|can|should|looking\s+to|wants?\s+to|aims?\s+to|ready\s+to|try\s+to|trying\s+to|prepare\w*\s+to|helps?\s+to|plan\w*\s+to|idea\s+(?:is|of))\b/i;
const NEGATED_LEAD = /(?:\b(?:not|never|no\s+longer|doesn't|don't|isn't|aren't|won't|can't|cannot|without)\b)\s+(?:\w+\s+){0,3}$/i;
const PAST_LEAD = /\b(?:was|were|had|used\s+to|earlier|previously)\b/i;

function checkBishopPairDiagonal(text, board) {
    if(!/\bbishop\s+pair\b/i.test(text) && !/\bboth\s+(?:your\s+|their\s+)?bishops\b/i.test(text)) return null;
    if(/\b(?:bishop\s+pair|both\s+(?:your\s+|their\s+)?bishops)\b[^.!?]{0,45}\b(?:on|along|down|share|sharing|controlling)\s+(?:the\s+)?(?:same|long|a\s+single)\s+diagonal\b/i.test(text)
        || /\bsame\s+diagonal\b[^.!?]{0,35}\bbishop\s+pair\b/i.test(text)) {
        // Only possible if a side somehow promoted to two same-color bishops.
        for(const color of ['w', 'b']) {
            const bs = allSquares().filter(s => board.get(s)?.type === 'b' && board.get(s).color === color);
            if(bs.length >= 2 && new Set(bs.map(isLightSquare)).size === 1) return null;
        }
        return {
            code: 'BISHOP_PAIR_DIAGONAL',
            reason: 'A bishop pair consists of one light-squared bishop and one dark-squared bishop, so they can never be on the same diagonal.',
            facts: 'A light-squared bishop and dark-squared bishop operate on opposite-colored diagonals.'
        };
    }
    return null;
}

function checkSameDiagonalPair(text, board, fen, beforeFen) {
    const out = [];
    // Pattern: "<Piece> on <sq1> and <Piece> on <sq2> ... on the same diagonal" OR "<SAN> ... same diagonal as <Piece> on <sq2>"
    const rx1 = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?))\s+(?:and|with)\s+(?:(?:the|your|their|its)\s+)?(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?))[^.!?]{0,40}\b(?:on|share|sharing|line\s+up\s+on|along)\s+(?:the\s+)?same\s+(diagonal|file|rank)\b/gi;
    for(const m of text.matchAll(rx1)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        const s1 = (m[2] || m[4]).toLowerCase(), s2 = (m[6] || m[8]).toLowerCase();
        const kind = m[9].toLowerCase();
        const [x1, y1] = fr(s1), [x2, y2] = fr(s2);
        const ok = kind === 'diagonal' ? (x1 !== x2 && Math.abs(x1 - x2) === Math.abs(y1 - y2))
            : kind === 'file' ? (x1 === x2 && y1 !== y2)
                : (y1 === y2 && x1 !== x2);
        if(!ok) {
            out.push({
                code: 'SAME_LINE_FALSE',
                reason: `${s1} and ${s2} are not on the same ${kind}.`,
                facts: `${s1} and ${s2} do not share a ${kind}.`
            });
        }
    }
    // Also "<SAN> ... on the same diagonal as ... <sq2>"
    const rx2 = /\b([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?)\b[^.!?]{0,45}\b(?:on|along)\s+(?:the\s+)?same\s+(diagonal|file|rank)\s+as\s+(?:(?:the|your|their)\s+)?(?:(?:pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(rx2)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        const s1 = m[2].toLowerCase(), kind = m[3].toLowerCase(), s2 = m[4].toLowerCase();
        const [x1, y1] = fr(s1), [x2, y2] = fr(s2);
        const ok = kind === 'diagonal' ? (x1 !== x2 && Math.abs(x1 - x2) === Math.abs(y1 - y2))
            : kind === 'file' ? (x1 === x2 && y1 !== y2)
                : (y1 === y2 && x1 !== x2);
        if(!ok) {
            out.push({
                code: 'SAME_LINE_FALSE',
                reason: `${s1} and ${s2} are not on the same ${kind}.`,
                facts: `${s1} and ${s2} do not share a ${kind}.`
            });
        }
    }
    // Battery line-up + file/line claim ("bishop on c2 and queen on d1 line up, so pushing d4-d5 opens the line" OR "bishop on c2 sits behind queen on d1 ... d-file")
    const lineupRx = /\b(bishop|rook|queen)\s+on\s+([a-h][1-8])\s+(?:and|sits?\s+behind)\s+(?:(?:the|your|their)\s+)?(bishop|rook|queen)\s+on\s+([a-h][1-8])([^.!?]{0,80})/gi;
    for(const m of text.matchAll(lineupRx)) {
        const s1 = m[2].toLowerCase(), s2 = m[4].toLowerCase(), tail = m[5] || '';
        const [x1, y1] = fr(s1), [x2, y2] = fr(s2);
        const sameDiag = x1 !== x2 && Math.abs(x1 - x2) === Math.abs(y1 - y2);
        const sameFile = x1 === x2 && y1 !== y2;
        const sameRank = y1 === y2 && x1 !== x2;
        const fileMention = tail.match(/\b([a-h])[- ]file\b/i);
        if(fileMention) {
            const f = fileMention[1].toLowerCase();
            if(s1[0] !== f || s2[0] !== f) {
                out.push({
                    code: 'FALSE_BATTERY_LINE',
                    reason: `${m[1]} on ${s1} and ${m[3]} on ${s2} do not line up on the ${f}-file.`,
                    facts: `${s1} and ${s2} are not both on the ${f}-file.`
                });
                continue;
            }
        }
        const pushOpens = tail.match(/\bpushing\s+(?:[a-h][1-8]-)?([a-h][1-8])\s+opens\s+the\s+line\b/i);
        if(pushOpens) {
            const pSq = pushOpens[1].toLowerCase();
            const [px, py] = fr(pSq);
            const onRay = (sameDiag && Math.abs(px - x1) === Math.abs(py - y1))
                || (sameFile && px === x1) || (sameRank && py === y1);
            if(!onRay) {
                out.push({
                    code: 'FALSE_BATTERY_LINE',
                    reason: `Pushing to ${pSq} does not lie on or open the line of ${s1} and ${s2}.`,
                    facts: `${s1} and ${s2} do not line up through ${pSq}.`
                });
            }
        }
    }
    return out;
}

function checkFileOpening(text, board, fen, beforeFen) {
    const out = [];
    const rx = /\bopens?\s+(?:up\s+)?the\s+([a-h])[- ]file\b/gi;
    for(const m of text.matchAll(rx)) {
        const lead = text.slice(0, m.index);
        const clause = lead.split(/[,;:]|\b(?:and|but|so|while|because)\b/i).at(-1) || '';
        if(HYPOTHETICAL_LEAD.test(clause) || NEGATED_LEAD.test(clause) || PAST_LEAD.test(clause)) continue;
        const file = m[1].toLowerCase();
        // Find the most recent SAN move mentioned before "opens the <f>-file", or the move just played.
        const sanMatches = [...lead.matchAll(/\b(?:\.\.\.\s*)?([KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?\b/g)]
            .filter(sm => {
                const pre = lead.slice(Math.max(0, sm.index - 14), sm.index);
                return !/^[a-h][1-8]$/.test(sm[1]) || !/\b(?:on|at|to|from|of|by|guard\w*|defend\w*|attack\w*|hit\w*|eye\w*)\s+$/i.test(pre);
            });
        const moveSan = sanMatches.at(-1)?.[1] || '';
        let ctx = moveSan ? resolveMoveContext(moveSan, fen, beforeFen) : null;
        if(!ctx && beforeFen) {
            const last = playedLast(beforeFen, fen);
            if(last) ctx = { before: new Chess(beforeFen), after: board, move: last };
        }
        if(!ctx) continue;
        const { before, after, move } = ctx;
        const leftFile = move.from[0] === file && move.to[0] !== file;
        const castledOff = /[kq]/.test(move.flags || '') && (file === 'e' || file === (move.to[0] === 'g' ? 'h' : 'a'));
        const capSq = move.flags?.includes('e') ? move.to[0] + move.from[1] : move.to;
        const removedPawnOnFile = Boolean(move.captured === 'p' && capSq[0] === file);
        // Check if pawns on `file` strictly decreased OR a rook/queen behind `move.from` gained squares on `file`.
        const pawnsBefore = allSquares().filter(s => s[0] === file && before.get(s)?.type === 'p').length;
        const pawnsAfter = allSquares().filter(s => s[0] === file && after.get(s)?.type === 'p').length;
        const freedSliderOnFile = leftFile && allSquares().some(s => s[0] === file && s !== move.from && before.get(s)?.color === move.color && 'rq'.includes(before.get(s).type));
        // Straight pawn push along `file` (e.g. 1...d5, h4, e4) NEVER opens `file`!
        const straightPawnPush = move.piece === 'p' && !move.captured && move.from[0] === file && move.to[0] === file;
        if(straightPawnPush || (!leftFile && !castledOff && !removedPawnOnFile && pawnsAfter >= pawnsBefore && !freedSliderOnFile)) {
            out.push({
                code: 'FALSE_FILE_OPEN',
                reason: `${move.san} does not open the ${file}-file.`,
                facts: `${move.san} moves ${NAMES[move.piece]} from ${move.from} to ${move.to} and does not open the ${file}-file.`
            });
        }
    }
    return out;
}

function checkStrictAttackAndDefense(text, board, fen, beforeFen, playerColor) {
    const out = [];
    // 1. "<move/sq1> keeps <sq2> guarded/defended/protected"
    const keepsRx = /\b(?:([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?|[a-h]x([a-h][1-8])[+#]?)|(?:(?:pawn|knight|bishop|rook|queen|king)\s+on\s+)?([a-h][1-8]))\s+(?:also\s+|still\s+|now\s+)?(?:keeps?|holds?)\s+(?:(?:the|your|their)\s+)?(?:(?:pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?([a-h][1-8])(?:\s+(?:pawn|knight|bishop|rook|queen|piece))?\s+(?:guarded|defended|protected|covered)\b/gi;
    for(const m of text.matchAll(keepsRx)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        const san = m[1], sq1 = (m[2] || m[3] || m[4]).toLowerCase(), sq2 = m[5].toLowerCase();
        if(sq1 === sq2) continue;
        let checkBoard = board;
        if(san) {
            const ctx = resolveMoveContext(san, fen, beforeFen);
            if(ctx) checkBoard = ctx.after;
        }
        const p1 = checkBoard.get(sq1);
        if(!p1) continue;
        if(!strictlyReaches(checkBoard, sq1, sq2, { allowBattery: true })) {
            out.push({
                code: 'FALSE_KEEP_GUARD',
                reason: `${NAMES[p1.type]} on ${sq1} does not guard ${sq2}.`,
                facts: `From ${sq1}, the ${NAMES[p1.type]} attacks ${attacksFrom(checkBoard, sq1).join(', ') || 'nothing'}, not ${sq2}.`
            });
        }
    }

    // 2. Strict blocker & geometry check for "<Piece> on <sq1> <verb> <sq2>" (catches Nc3 defends d4, f5 guards e5, Qd8 eyes d4 through Nd7).
    const directRx = /\b(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\s+(?:(?:still|now|also|already)\s+)?(?:is\s+)?(guards?|defends?|protects?|covers?|supports?|guarding|defending|protecting|covering|supporting|attacks?|hits?|targets?|attacking|hitting|targeting|eyes?|eyeing|looks?\s+at|looking\s+at|aims?\s+at|aiming\s+at)\s+(?:(?:the|your|their|its|that|this)\s+)?(?:(?:[\w-]+\s+)?(?:pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(directRx)) {
        const pre = text.slice(0, m.index);
        if(/\band\s+(?:(?:the|your|their|its)\s+)?$/i.test(pre)) continue;
        if(NEGATED_LEAD.test(pre) || HYPOTHETICAL_LEAD.test(pre.split(/[,;:]|\b(?:and|but|so)\b/i).at(-1) || '') || PAST_LEAD.test(pre)) continue;
        const type = TYPES[m[1].toLowerCase()], sq1 = m[2].toLowerCase(), verb = m[3].toLowerCase(), sq2 = m[4].toLowerCase();
        const p1 = board.get(sq1);
        if(!p1 || p1.type !== type || sq1 === sq2) continue;
        // Strict check: allow same-color battery partner, reject knights/pawns/enemy pieces blocking the ray!
        if(!strictlyReaches(board, sq1, sq2, { allowBattery: true })) {
            out.push({
                code: 'FALSE_GEOMETRY_DIRECT',
                reason: `${NAMES[p1.type]} on ${sq1} does not reach ${sq2} (${verb}).`,
                facts: `The ${NAMES[p1.type]} on ${sq1} attacks ${attacksFrom(board, sq1).join(', ') || 'no squares'}, not ${sq2}.`
            });
        }
    }

    // 3. Bare pawn square guarding/defending/protecting/covering another square ("f5 guards e5", "a6 keeps b7 guarded", "a6 protects b7").
    const bareSqRx = /(?:^|[.!?;,]\s+|\b(?:and|but|so|while|because)\s+)(?:(?:your|their|the)\s+)?([a-h][1-8])(?:[- ](pawn|knight|bishop|rook|queen|king))?\s+(?:(?:still|now|also|already)\s+)?(guards?|defends?|protects?|covers?|supports?|attacks?|hits?)\s+(?:(?:the|your|their)\s+)?(?:(?:pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(bareSqRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre) || HYPOTHETICAL_LEAD.test(pre.split(/[,;:]/).at(-1) || '')) continue;
        const sq1 = m[1].toLowerCase(), noun = m[2]?.toLowerCase(), sq2 = m[4].toLowerCase();
        if(sq1 === sq2) continue;
        let checkBoard = board;
        let p1 = checkBoard.get(sq1);
        // If sq1 is empty on fen, check if it's a legal pawn push on fen (e.g. "f5 guards e5" recommending f5).
        if(!p1 && !noun) {
            const push = tryMove(fen, sq1);
            if(push) { checkBoard = push.chess; p1 = checkBoard.get(sq1); }
        }
        if(!p1 || (noun && p1.type !== TYPES[noun])) continue;
        if(!strictlyReaches(checkBoard, sq1, sq2, { allowBattery: true })) {
            out.push({
                code: 'FALSE_SQUARE_GUARD',
                reason: `${NAMES[p1.type]} on ${sq1} does not ${m[3]} ${sq2}.`,
                facts: `The ${NAMES[p1.type]} on ${sq1} attacks ${attacksFrom(checkBoard, sq1).join(', ') || 'nothing'}, not ${sq2}.`
            });
        }
    }

    // 4. Illegal multi-hop knight route ("knight on g1 gets to e2 and e4" — e2->e4 is NOT a knight jump!).
    const knightChainRx = /\bknight\s+on\s+([a-h][1-8])\s+(?:can\s+|could\s+|will\s+)?(?:gets?|jumps?|goes?|hops?|routes?|heads?)\s+to\s+([a-h][1-8])\s+(?:and|then)\s+(?:to\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(knightChainRx)) {
        const s1 = m[1].toLowerCase(), s2 = m[2].toLowerCase(), s3 = m[3].toLowerCase();
        const jump = (a, b) => { const [x1, y1] = fr(a), [x2, y2] = fr(b); return Math.abs((x2 - x1) * (y2 - y1)) === 2; };
        const p1 = board.get(s1);
        const blockedByOwnPawn = p1 && board.get(s2)?.color === p1.color && board.get(s2)?.type === 'p';
        if(!jump(s1, s2) || !jump(s2, s3) || blockedByOwnPawn) {
            out.push({
                code: 'ILLEGAL_KNIGHT_ROUTE',
                reason: `A knight on ${s1} cannot legally hop ${s1} -> ${s2} -> ${s3}.`,
                facts: `${s1} -> ${s2} -> ${s3} is not a valid knight maneuver on this board.`
            });
        }
    }

    // 5. False pawn-coverage claim ("the d5 square is covered by their own pawns" when ZERO pawns of that side attack d5!).
    const pawnCovRx = /\b(?:the\s+)?([a-h][1-8])(?:\s+square)?\s+(?:is|'s)\s+(?:covered|guarded|defended|controlled)\s+by\s+(their|your|white's|black's)\s+(?:own\s+)?pawns?\b/gi;
    for(const m of text.matchAll(pawnCovRx)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        const targetSq = m[1].toLowerCase(), sideWord = m[2].toLowerCase();
        const sideColor = sideWord.startsWith('w') ? 'w' : sideWord.startsWith('b') ? 'b'
            : sideWord === 'your' ? (playerColor === 'b' ? 'b' : 'w')
                : sideWord === 'their' ? (playerColor === 'b' ? 'w' : 'b') : null;
        if(sideColor) {
            const pawnAttackers = attackersOf(board, targetSq, sideColor).filter(s => board.get(s)?.type === 'p');
            if(!pawnAttackers.length) {
                out.push({
                    code: 'FALSE_PAWN_COVERAGE',
                    reason: `No ${sideColor === 'w' ? 'White' : 'Black'} pawn covers ${targetSq}.`,
                    facts: `${targetSq} is not attacked by any ${sideColor === 'w' ? 'White' : 'Black'} pawn.`
                });
            }
        }
    }

    // 6. Tactical inversion ("loosened their b7 pawn" right after a move like ...c6 that INCREASED b7's defenders!).
    const looseRx = /\bloosened\s+(?:their|your|the)\s+([a-h][1-8])[- ]?(?:pawn|knight|bishop|rook|queen|piece)?\b/gi;
    if(beforeFen) for(const m of text.matchAll(looseRx)) {
        const targetSq = m[1].toLowerCase();
        const pNow = board.get(targetSq);
        const beforeBoard = getBoard(beforeFen);
        if(!pNow || !beforeBoard || !beforeBoard.get(targetSq)) continue;
        const defsBefore = attackersOf(beforeBoard, targetSq, pNow.color).length;
        const defsNow = attackersOf(board, targetSq, pNow.color).length;
        if(defsNow > defsBefore) {
            out.push({
                code: 'FALSE_LOOSENED_TARGET',
                reason: `The last move actually ADDED a defender to ${targetSq} (${defsBefore} -> ${defsNow}), rather than loosening it.`,
                facts: `${targetSq} is now defended by ${attackersOf(board, targetSq, pNow.color).map(d => `${NAMES[board.get(d).type]} on ${d}`).join(' and ')}.`
            });
        }
    }

    // 7. False "opens the diagonal for your/their bishop/queen on <sq>" (t2_bg_38: e5 does NOT open Be7's diagonal!).
    const openDiagRx = /\bopens?\s+(?:up\s+)?(?:the|a)\s+diagonal\s+for\s+(?:(?:your|their|the)\s+)?(bishop|queen)\s+on\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(openDiagRx)) {
        const sentLead = text.slice(0, m.index).split(/[.!?]\s+/).at(-1) || '';
        if(NEGATED_LEAD.test(sentLead) || HYPOTHETICAL_LEAD.test(sentLead.split(/[,;:]/).at(-1) || '')) continue;
        const bSq = m[2].toLowerCase();
        const sanMatches = [...sentLead.matchAll(/\b(?:\.\.\.\s*)?([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?\b/g)]
            .filter(sm => !/^[a-h][1-8]$/.test(sm[1]) || !/\b(?:on|at|to|from|of|by|cover\w*|guard\w*|defend\w*|attack\w*|hit\w*|eye\w*)\s+$/i.test(sentLead.slice(Math.max(0, sm.index - 14), sm.index)));
        const mvSan = sanMatches.at(-1)?.[1];
        let ctx = mvSan ? resolveMoveContext(mvSan, fen, beforeFen) : null;
        if(!ctx && beforeFen) {
            const last = playedLast(beforeFen, fen);
            if(last) ctx = { before: new Chess(beforeFen), after: board, move: last };
        }
        if(!ctx || !ctx.before.get(bSq) || ctx.before.get(bSq).type !== TYPES[m[1].toLowerCase()] || ctx.before.get(bSq).color !== ctx.move.color) continue;
        if(attacksFrom(ctx.after, bSq).length <= attacksFrom(ctx.before, bSq).length) {
            out.push({
                code: 'FALSE_DIAGONAL_OPEN',
                reason: `${ctx.move.san} does not open any diagonal for the ${m[1]} on ${bSq}.`,
                facts: `The ${m[1]} on ${bSq} does not gain any diagonal squares after ${ctx.move.san}.`
            });
        }
    }

    // 8. False "keeps <piece> on <sq1> from jumping to/at <sq2>" when the moved pawn/piece doesn't even control <sq2> (t2_pq_27).
    const keepFromJumpRx = /\b(?:keeps?|stops?|prevents?)\s+(?:(?:your|their|the)\s+)?knight(?:\s+on)?\s+([a-h][1-8])\s+from\s+(?:jumping|hopping|going|landing)\s+(?:to|at|onto|into)\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(keepFromJumpRx)) {
        const lead = text.slice(0, m.index);
        const sqTarget = m[2].toLowerCase();
        const sanMatches = [...lead.matchAll(/\b(?:\.\.\.\s*)?([a-h][2-7])\b/g)];
        const pSq = sanMatches.at(-1)?.[1]?.toLowerCase();
        if(!pSq) continue;
        const ctx = resolveMoveContext(pSq, fen, beforeFen);
        const checkBoard = ctx ? ctx.after : board;
        const pawn = checkBoard.get(pSq);
        if(pawn?.type === 'p' && !attacksFrom(checkBoard, pSq).includes(sqTarget)) {
            out.push({
                code: 'FALSE_PAWN_BLOCK_JUMP',
                reason: `A pawn on ${pSq} does not control ${sqTarget}.`,
                facts: `From ${pSq}, that pawn controls ${attacksFrom(checkBoard, pSq).join(' and ') || 'nothing'}, not ${sqTarget}.`
            });
        }
    }

    // 9. False "is the only loose/undefended/hanging piece" when >= 2 non-king pieces are undefended (t2_pq_19).
    if(/\b(?:is|'s)\s+the\s+only\s+(?:loose|undefended|unprotected|unguarded|hanging)\s+piece\b/i.test(text)) {
        const loosePieces = allSquares().filter(s => {
            const p = board.get(s);
            return p && p.type !== 'k' && p.type !== 'p' && attackersOf(board, s, p.color).length === 0;
        });
        if(loosePieces.length >= 2) {
            out.push({
                code: 'FALSE_ONLY_LOOSE_PIECE',
                reason: `More than one piece is undefended on this board (${loosePieces.join(', ')}).`,
                facts: `Undefended pieces include ${loosePieces.slice(0, 3).map(s => `${NAMES[board.get(s).type]} on ${s}`).join(' and ')}.`
            });
        }
    }

    // 10. False "their/your <sq> <piece> is loose/undefended" when it actually IS defended (qgd:7).
    const loosePieceRx = /\b(?:your|their|the)\s+(?:([a-h][1-8])[- ](knight|bishop|rook|queen|pawn)|(knight|bishop|rook|queen|pawn)\s+on\s+([a-h][1-8]))\s+(?:is|'s)\s+(?:still\s+|now\s+)?(loose|undefended|unprotected|unguarded)\b/gi;
    for(const m of text.matchAll(loosePieceRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre) || HYPOTHETICAL_LEAD.test(pre.split(/[,;:]/).at(-1) || '')) continue;
        const s = (m[1] || m[4]).toLowerCase(), type = TYPES[(m[2] || m[3]).toLowerCase()];
        const p = board.get(s);
        if(p?.type === type && attackersOf(board, s, p.color).length > 0) {
            const defs = attackersOf(board, s, p.color);
            out.push({
                code: 'FALSE_LOOSE_PIECE',
                reason: `${NAMES[p.type]} on ${s} is NOT ${m[5]} — it is defended by ${defs.join(', ')}.`,
                facts: `${NAMES[p.type]} on ${s} is defended by ${defs.map(d => `${NAMES[board.get(d).type]} on ${d}`).join(' and ')}.`
            });
        }
    }
    return out;
}

function checkPinTruth(text, board, fen, beforeFen = '') {
    const out = [];
    // 1. "<sq1> is pinned to ... <sq2>"
    const pinToRx = /\b(?:(?:pawn|knight|bishop|rook|queen|piece)\s+on\s+([a-h][1-8])|([a-h][1-8])[- ](?:pawn|knight|bishop|rook|queen|piece)?)\s+(?:is|are|'s|stays?|remains?)\s+(?:still\s+)?pinned\s+to\s+(?:(?:the|your|their|its)\s+)?(?:(?:king|queen|rook|bishop|knight|piece)\s+on\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(pinToRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre) || HYPOTHETICAL_LEAD.test(pre.split(/[,;:]/).at(-1) || '')) continue;
        const s1 = (m[1] || m[2]).toLowerCase(), s2 = m[3].toLowerCase();
        const pin = pinOf(board, s1);
        if(!pin || !pin.includes(s2)) {
            out.push({
                code: 'FALSE_PIN_TARGET',
                reason: `${s1} is not pinned to ${s2}.`,
                facts: pin ? `${s1} is actually ${pin}.` : `${s1} is not pinned at all on this board.`
            });
        }
    }
    // 2. "<sq> pawn can't push/advance/move forward" when it legally can along the file!
    const pawnStuckRx = /\b(?:([a-h][2-7])[- ]pawn|pawn\s+on\s+([a-h][2-7]))\s+(?:can't|cannot|can\s+not)\s+(?:push|advance|move\s+forward)\b(?!\s+(?:safely|without|for\s+free))/gi;
    for(const m of text.matchAll(pawnStuckRx)) {
        const s = (m[1] || m[2]).toLowerCase();
        const p = board.get(s);
        if(!p || p.type !== 'p') continue;
        const bTurn = new Chess(withTurn(fen, p.color));
        const forwardMoves = bTurn.moves({ square: s, verbose: true }).filter(mv => !mv.captured && mv.to[0] === s[0]);
        if(forwardMoves.length) {
            out.push({
                code: 'FALSE_IMMOBILE_PAWN',
                reason: `The pawn on ${s} CAN legally push forward (${forwardMoves[0].san}).`,
                facts: `The ${s} pawn has legal push ${forwardMoves[0].san}.`
            });
        }
    }
    // 3. "can't take/capture the <piece> on <sq>" when a legal capture on <sq> exists!
    const cantTakeRx = /\b(?:you|they|your\s+\w+|their\s+\w+)\s+(?:can't|cannot|can\s+not)\s+(?:even\s+)?(?:take|capture|grab)\s+(?:(?:the|your|their|that)\s+)?(?:(pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8]))\b(?!\s+(?:without|safely|back|for\s+free|because))/gi;
    for(const m of text.matchAll(cantTakeRx)) {
        const sqT = (m[2] || m[3]).toLowerCase();
        const target = board.get(sqT);
        if(!target) continue;
        const attackerSide = other(target.color);
        const bTurn = new Chess(withTurn(fen, attackerSide));
        const caps = bTurn.moves({ verbose: true }).filter(mv => mv.to === sqT && mv.captured);
        if(caps.length && !/\b(?:because|since|or|as)\b/i.test(text.slice(m.index + m[0].length, m.index + m[0].length + 25))) {
            // Only flag if there is a SAFE or pinned-piece capture — wait: if the sentence claims you can't legally take it (e.g. due to a pin), check if ALL capturers are actually legal.
            const mentionsPin = /\bpin/i.test(text);
            if(mentionsPin && caps.some(c => {
                const sim = new Chess(withTurn(fen, attackerSide));
                sim.move(c);
                return !sim.in_check();
            })) {
                out.push({
                    code: 'FALSE_CANT_TAKE_PINNER',
                    reason: `${sqT} CAN legally be captured (${caps[0].san}).`,
                    facts: `${caps.map(c => c.san).join(' or ')} legally captures on ${sqT}.`
                });
            }
        }
    }
    // 4. False "can't take/recapture back without losing the queen/rook/exchange" when capturing removes the pinner or blocks the pin (t2_tm_19, t2_bg_26)!
    const cantRecapRx = /\b(?:can't|cannot)\s+(?:just\s+)?(?:take|capture|recapture)(?:\s+it)?(?:\s+back)?\s+without\s+losing\s+(?:the\s+|their\s+|your\s+)?(queen|rook|exchange)\b/gi;
    for(const m of text.matchAll(cantRecapRx)) {
        const pre = text.slice(0, m.index);
        const lostKind = m[1].toLowerCase();
        // Find a capture move or pinner square mentioned before this claim (e.g. Bc5 pinning d6 to Rf8, or Nxf6+ before ...gxf6).
        const capSan = [...pre.matchAll(/\b([KQRBN][a-h]?[1-8]?x[a-h][1-8][+#]?)\b/g)].at(-1)?.[1];
        const sqBefore = [...pre.matchAll(/\b(?:[KQRBN][a-h]?[1-8]?x?)?([a-h][1-8])\b/g)].map(x => x[1].toLowerCase());
        let simBoard = board;
        let recapTarget = null;
        if(capSan) {
            const ctx = resolveMoveContext(capSan, fen, beforeFen);
            if(ctx) { simBoard = ctx.after; recapTarget = ctx.move.to; }
        }
        if(!recapTarget && sqBefore.length) {
            // Look for a pinner on the current board mentioned earlier (e.g. Bc5 pinning d6 to Rf8).
            recapTarget = sqBefore.find(s => simBoard.get(s) && 'bq r'.includes(simBoard.get(s).type));
        }
        if(!recapTarget || !simBoard.get(recapTarget)) continue;
        const victimColor = other(simBoard.get(recapTarget).color);
        const turnBoard = new Chess(withTurn(simBoard.fen(), victimColor));
        const recaps = turnBoard.moves({ verbose: true }).filter(mv => mv.to === recapTarget && mv.captured);
        if(!recaps.length) continue;
        // Check if EVERY recapture leaves a queen/rook undefended/lost; if ANY recapture keeps the queen/rook safe, the claim is FALSE!
        const targetType = lostKind === 'queen' ? 'q' : 'r';
        const safeRecap = recaps.find(rc => {
            const afterRc = new Chess(withTurn(simBoard.fen(), victimColor));
            afterRc.move(rc);
            const ex = new CaptureExchange(afterRc.fen());
            const bigPieces = allSquares().filter(s => afterRc.get(s)?.color === victimColor && afterRc.get(s).type === targetType);
            return bigPieces.every(s => (ex.captureLoss(s) ?? 0) <= 0);
        });
        if(safeRecap) {
            out.push({
                code: 'FALSE_PIN_RECAPTURE',
                reason: `${safeRecap.san} legally recaptures on ${recapTarget} without losing the ${lostKind}!`,
                facts: `After ${safeRecap.san}, the ${lostKind} is completely safe (the capture removes or blocks the pin).`
            });
        }
    }
    return out;
}

function checkMoveLegalityAndTrade(text, board, fen, beforeFen, playerColor) {
    const out = [];
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const last = playedLast(beforeFen, fen);

    // 1. Direct player move suggestions on the current board (when it's the player's turn).
    const recRx = /\b(?:I'd\s+(?:go|play|try)|I\s+like|go\s+with|play|try|push)\s+(?:\.\.\.\s*)?([KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7](?:=[QRBN])?|O-O(?:-O)?)[+#]?(?![\w-])/gi;
    for(const m of text.matchAll(recRx)) {
        const pre = text.slice(0, m.index);
        if(HYPOTHETICAL_LEAD.test(pre.split(/[,;:]|\b(?:but|so)\b/i).at(-1) || '') || NEGATED_LEAD.test(pre) || PAST_LEAD.test(pre)) continue;
        // Skip opponent-owned clauses ("they can play ...", "their best move is to play ...").
        if(/\b(?:they|their|opponent|white|black)\s+(?:can|could|will|might|want\w*\s+to|may|should|have\s+to|get\s+to)?\s*$/i.test(pre)) continue;
        const san = m[1];
        if(last && last.san.replace(/[+#]/g, '') === san.replace(/[+#]/g, '')) continue;
        if(board.turn() === me) {
            if(!tryMove(fen, san)) {
                out.push({
                    code: 'ILLEGAL_SUGGESTED_MOVE',
                    reason: `${san} is not a legal move for you on this board.`,
                    facts: `${san} is illegal here. Legal moves include ${board.moves().slice(0, 8).join(', ')}.`
                });
            }
        }
    }

    // 2. Bare pawn push onto an occupied square ("...f3" or "f3 pushes" when f3 is occupied and not legal).
    const occPushRx = /(?:\.\.\.\s*|\b(?:push|advance|play)\s+)([a-h][2-7])\b(?!\s*(?:pawn|square|is\s+empty|is\s+guarded|is\s+defended|is\s+attacked))/gi;
    for(const m of text.matchAll(occPushRx)) {
        const pre = text.slice(0, m.index);
        if(HYPOTHETICAL_LEAD.test(pre.split(/[,;:]/).at(-1) || '') || NEGATED_LEAD.test(pre)) continue;
        const sqT = m[1].toLowerCase();
        if(board.get(sqT) && !tryMove(fen, sqT) && !tryMove(withTurn(fen, other(board.turn())), sqT)) {
            out.push({
                code: 'OCCUPIED_PAWN_PUSH',
                reason: `Cannot push a pawn to ${sqT} because ${NAMES[board.get(sqT).type]} already occupies ${sqT}.`,
                facts: `${sqT} is already occupied by ${board.get(sqT).color === me ? 'your' : 'their'} ${NAMES[board.get(sqT).type]}.`
            });
        }
    }

    // 3. Phantom queen trade ("trade queens", "swap queens") when neither queen can take or directly challenge the other.
    const qTradeRx = /\b(?:trade|swap|exchange)\s+queens\b/gi;
    for(const m of text.matchAll(qTradeRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre) || /\b(?:avoid|don't|not|no|after|before|later|eventually|look\s+to|try\s+to|want\s+to|aim\s+to|if|once|when)\b/i.test(pre.split(/[,;:]/).at(-1) || '')) continue;
        const myQ = allSquares().filter(s => board.get(s)?.type === 'q' && board.get(s).color === me);
        const theirQ = allSquares().filter(s => board.get(s)?.type === 'q' && board.get(s).color === opp);
        if(!myQ.length || !theirQ.length) {
            out.push({
                code: 'PHANTOM_QUEEN_TRADE',
                reason: 'Queens cannot be traded because both sides do not have a queen on the board.',
                facts: !myQ.length && !theirQ.length ? 'Both queens are already off the board.' : 'Only one side has a queen.'
            });
            continue;
        }
        // Check if either queen attacks the other now, OR if a legal queen move right now attacks/captures the enemy queen.
        const directNow = myQ.some(q => attacksFrom(board, q).some(t => theirQ.includes(t)));
        const myTurnBoard = new Chess(withTurn(fen, me));
        const oneMoveTrade = myTurnBoard.moves({ verbose: true }).some(mv => {
            if(mv.piece !== 'q') return false;
            if(theirQ.includes(mv.to)) return true;
            const sim = new Chess(withTurn(fen, me));
            sim.move(mv);
            return attacksFrom(sim, mv.to).some(t => theirQ.includes(t));
        });
        if(!directNow && !oneMoveTrade) {
            out.push({
                code: 'PHANTOM_QUEEN_TRADE',
                reason: 'Neither queen can take or directly offer a queen trade on this board.',
                facts: `Your queen is on ${myQ[0]} and their queen is on ${theirQ[0]}; neither attacks the other.`
            });
        }
    }
    return out;
}

function checkDefenderAndExchange(text, board, fen, beforeFen, playerColor) {
    const out = [];
    const me = playerColor === 'b' ? 'b' : 'w';

    // 1. Sole defender claim: "<piece> on <sq1> is the only guard/defender of <sq2|it>"
    const soleDefRx = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([a-h][1-8])[- ](pawn|knight|bishop|rook|queen|king))\s+(?:is|'s)\s+the\s+only\s+(?:one|piece|guard|defender)\s+(?:guarding|defending|protecting|covering|supporting|of|on|for)\s+(?:(?:the|your|their|that|this)\s+)?(?:(?:pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?(?:([a-h][1-8])|(it))\b/gi;
    for(const m of text.matchAll(soleDefRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre) || HYPOTHETICAL_LEAD.test(pre.split(/[,;:]/).at(-1) || '')) continue;
        const sq1 = (m[2] || m[3]).toLowerCase();
        const sq2 = m[5] ? m[5].toLowerCase()
            : [...pre.matchAll(/\b([a-h][1-8])\b/gi)].map(x => x[1].toLowerCase()).filter(s => s !== sq1).at(-1);
        if(!sq2) continue;
        const p1 = board.get(sq1), p2 = board.get(sq2);
        if(!p1 || !p2 || p1.color !== p2.color) continue;
        const defs = attackersOf(board, sq2, p2.color);
        if(!defs.includes(sq1) || defs.length >= 2) {
            out.push({
                code: 'FALSE_SOLE_DEFENDER',
                reason: `${sq1} is NOT the only defender of ${sq2} (defenders: ${defs.join(', ') || 'none'}).`,
                facts: `${sq2} is defended by ${defs.map(d => `${NAMES[board.get(d).type]} on ${d}`).join(' and ') || 'nothing'}.`
            });
        }
    }

    // 2. False "gives up the bishop pair" when mover has < 2 bishops OR the bishop can't even be captured after the named move!
    const bpRx = /\b(?:gives?\s+up|loses?|surrenders?|trades?\s+away)\s+(?:the|your|their)\s+bishop\s+pair\b/gi;
    for(const m of text.matchAll(bpRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre)) continue;
        const sanMatches = [...pre.matchAll(/\b(B[a-h]?[1-8]?x?[a-h][1-8][+#]?)\b/g)];
        const bSan = sanMatches.at(-1)?.[1];
        if(bSan) {
            const ctx = resolveMoveContext(bSan, fen, beforeFen);
            if(ctx) {
                const { before, after, move } = ctx;
                const bCount = allSquares().filter(s => before.get(s)?.type === 'b' && before.get(s).color === move.color).length;
                const oppCanTake = after.moves({ verbose: true }).some(mv => mv.to === move.to && mv.captured);
                if(bCount < 2 || !oppCanTake) {
                    out.push({
                        code: 'FALSE_BISHOP_PAIR_LOSS',
                        reason: bCount < 2 ? 'That side does not have the bishop pair.' : `After ${move.san}, the opponent cannot capture the bishop on ${move.to}.`,
                        facts: bCount < 2 ? 'That side has fewer than two bishops.' : `After ${move.san}, no enemy piece can legally take on ${move.to}.`
                    });
                }
            }
        }
    }

    // 3. False "loses the exchange" on a named rook capture when CaptureExchange SEE shows the rook is NOT lost (e.g. Qb3 backs up Rxd5).
    const exRx = /\b(R[a-h]?[1-8]?x([a-h][1-8])[+#]?)\b[^.!?]{0,45}\b(?:loses?|costs?\s+(?:you|them)|drops?)\s+(?:the|an)\s+exchange\b/gi;
    for(const m of text.matchAll(exRx)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
        const ctx = resolveMoveContext(m[1], fen, beforeFen);
        if(!ctx || !ctx.move.captured) continue;
        const loss = new CaptureExchange(ctx.after.fen()).captureLoss(ctx.move.to) ?? 0;
        const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
        const net = (val[ctx.move.captured] || 0) - loss;
        if(net >= 0) {
            const guards = attackersOf(ctx.after, ctx.move.to, ctx.move.color);
            out.push({
                code: 'FALSE_EXCHANGE_LOSS',
                reason: `${ctx.move.san} does not lose the exchange (net material ${net >= 0 ? 'holds' : net}).`,
                facts: `After ${ctx.move.san}, ${ctx.move.to} is backed up by ${guards.map(g => `${NAMES[ctx.after.get(g).type]} on ${g}`).join(' and ') || 'tactics'}, so it does not lose the exchange.`
            });
        }
    }
    return out;
}

function checkSpatialTruth(text, board, fen, beforeFen) {
    const out = [];
    // 1. "on the edge (of the board)" — only files a/h or ranks 1/8!
    const edgeRx = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?))[^.!?,;]{0,30}\b(?:is|'s|sits?|stuck|trapped|pushed|forced|lands?)\s+(?:on|to|onto)\s+the\s+edge(?:\s+of\s+the\s+board)?\b/gi;
    for(const m of text.matchAll(edgeRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre)) continue;
        const s = (m[2] || m[4]).toLowerCase();
        if(!isEdgeSquare(s)) {
            out.push({
                code: 'FALSE_EDGE_SQUARE',
                reason: `${s} is NOT on the edge of the board (only the a/h files and 1st/8th ranks are edges).`,
                facts: `${s} is not an edge square.`
            });
        }
    }

    // 2. "in front of (their|your|the) <sq2> pawn" — must be on the SAME file and AHEAD in that pawn's direction!
    const frontRx = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?))[^.!?,;]{0,35}\b(?:right\s+)?in\s+front\s+of\s+(?:the|your|their|black's|white's)\s+(?:([a-h][2-7])[- ]pawn|pawn\s+on\s+([a-h][2-7]))\b/gi;
    for(const m of text.matchAll(frontRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre)) continue;
        const s1 = (m[2] || m[4]).toLowerCase(), s2 = (m[5] || m[6]).toLowerCase();
        const pawn = board.get(s2);
        if(!pawn || pawn.type !== 'p') continue;
        const dir = pawn.color === 'w' ? 1 : -1;
        const ahead = s1[0] === s2[0] && (Number(s1[1]) - Number(s2[1])) * dir > 0;
        if(!ahead) {
            out.push({
                code: 'FALSE_IN_FRONT_OF_PAWN',
                reason: `${s1} is NOT in front of the ${pawn.color === 'w' ? 'White' : 'Black'} pawn on ${s2}.`,
                facts: `The ${pawn.color === 'w' ? 'White' : 'Black'} pawn on ${s2} moves toward ${s2[0]}${Number(s2[1]) + dir}, so ${s1} is not in front of it.`
            });
        }
    }

    // 3. "behind (their|your|the) <sq2> pawn" — must be on the SAME file and BEHIND in that pawn's direction (t2_eg_40)!
    const behindRx = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?))[^.!?,;]{0,35}\b(?:right\s+)?behind\s+(?:the|your|their|black's|white's)\s+(?:(?:passed\s+)?([a-h][2-7])[- ]pawn|(?:passed\s+)?pawn\s+on\s+([a-h][2-7]))\b/gi;
    for(const m of text.matchAll(behindRx)) {
        const pre = text.slice(0, m.index);
        if(NEGATED_LEAD.test(pre)) continue;
        const s1 = (m[2] || m[4]).toLowerCase(), s2 = (m[5] || m[6]).toLowerCase();
        const pawn = board.get(s2);
        if(!pawn || pawn.type !== 'p') continue;
        const dir = pawn.color === 'w' ? 1 : -1;
        const isBehind = s1[0] === s2[0] && (Number(s1[1]) - Number(s2[1])) * dir < 0;
        if(!isBehind) {
            out.push({
                code: 'FALSE_BEHIND_PAWN',
                reason: `${s1} is NOT behind the ${pawn.color === 'w' ? 'White' : 'Black'} pawn on ${s2} (it is ${s1[0] === s2[0] ? 'in front of it' : 'on a different file'}).`,
                facts: `The ${pawn.color === 'w' ? 'White' : 'Black'} pawn on ${s2} moves toward ${s2[0]}${Number(s2[1]) + dir}, so ${s1} is not behind it.`
            });
        }
    }
    return out;
}

function checkPolarity(text, board, { moveGrade = '', keyPoint = '', playedSan = '' } = {}) {
    const out = [];
    // Celebratory "gift / free lunch" opener when player is in check, facing a threat/mate, or just blundered!
    const giftRx = /\b(?:handed\s+you\s+a\s+gift|free\s+lunch|nice\s+gift|gift[- ]wrapped|what\s+a\s+gift|thanks\s+for\s+the\s+gift)\b/i;
    if(giftRx.test(text)) {
        const dangerKey = /Their\s+threat:|position\s+is\s+lost|runs\s+into\s+checkmate|no\s+way\s+out\s+of\s+the\s+mating/i.test(keyPoint || '');
        const playerBlunder = Boolean(playedSan) && /(?:catastrophic|blunder|mistake)/i.test(moveGrade || '');
        if(board.in_check() || dangerKey || playerBlunder) {
            out.push({
                code: 'POLARITY_INVERSION',
                reason: 'Do not celebrate a "gift" when you are actually in danger or just blundered.',
                facts: 'Focus honestly on the actual threat or defense required here.'
            });
        }
    }
    return out;
}

/** True when a WHOLE automatic reply has zero chess moves, squares, pieces, or chess concepts (e.g. "That's the whole idea, and it's a good one."). */
export function isVacuousReply(fullText) {
    const text = String(fullText || '').trim();
    if(!text) return false;
    return !/\b[a-h][1-8]\b|\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8]\b|\b[a-h]x[a-h][1-8]\b|\bO-O(?:-O)?\b|\b(?:king|queen|rook|bishop|knight|pawn|piece|castl|check|mate|pin|fork|skewer|file|diagonal|rank|center|centre|endgame|back[- ]rank|exchange|trade|swap|develop|tempo|space|luft|outpost|passed|trapped|threat|hang|loose|defend|guard|attack|protect|open|shelter|shield|promot)\w*/i.test(text);
}

const WARNING_OR_REFUTE_LEAD = /\b(?:don't|do\s+not|never|avoid|skip|resist|instead\s+of|rather\s+than|not|no|can't|cannot|loses?|drops?|blunders?|hangs?|runs?\s+into|falls?\s+for|if\s+they|if\s+you|would\s+lose|would\s+drop|tempting\s+to)\b/i;

/**
 * Extracts explicit SAN AND implied natural-language recommended player moves from coaching prose.
 * E.g., catches both "play Qxe3" AND "Punish it by hitting the e3 pawn with the queen".
 */
export function extractRecommendedMoves(text, board, playerColor = 'w', precomputedLegal = null) {
    if(!text || !board) return [];
    const me = playerColor === 'b' ? 'b' : 'w';
    if(board.turn() !== me) return [];
    const legal = Array.isArray(precomputedLegal) ? precomputedLegal : getCachedLegalMoves(board);
    const found = [];
    const seen = new Set();
    const pushMove = (mv, source, raw) => {
        if(!mv) return;
        const key = mv.from + mv.to + (mv.promotion || '');
        if(seen.has(key)) return;
        seen.add(key);
        found.push({ move: mv, uci: key, source, raw });
    };

    const isNegatedOrWarning = idx => {
        const clause = text.slice(Math.max(0, idx - 85), idx).split(/[.!?]/).at(-1) || '';
        const local = clause.split(/[,;:]|\b(?:but|while|though)\b/i).at(-1) || '';
        const after = text.slice(idx, Math.min(text.length, idx + 75)).split(/[.!?]/)[0] || '';
        if(WARNING_OR_REFUTE_LEAD.test(local)) return true;
        if(/\b(?:question|why\s+not|why\s+(?:is|was)|setting\s+up|sets\s+up|follow[- ]?up(?:\s+like)?|followed\s+by|then\s+(?:play|deliver|take)|and\s+then|leads?\s+to|allows?\s+(?:a\s+)?(?:quick\s+)?(?:check)?mate\s+(?:with|on)|for\s+a\s+(?:quick\s+)?(?:check)?mate\s+(?:with|on))\b/i.test(local)) return true;
        if(/^\s*(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?|taking\s+\S+)\s+(?:is|was|would\s+be)\s+(?:a\s+)?(?:blunder|bad|terrible|mistake|losing|inaccurate|not\s+the\s+best|wrong|loses?|lets?\s+(?:white|black|them))/i.test(after)) return true;
        if(/\b(?:they|their|opponent|white|black)\s+(?:can|could|will|might|want\w*\s+to|may|should|have\s+to|get\s+to)?\s*$/i.test(local)) return true;
        return false;
    };

    // Pass A: Explicit SAN move recommendations.
    const sanRecRx = /\b(?:I'd\s+(?:go\s+with|play|try|take\s+with|grab\s+with)|I\s+like|go\s+with|play|try|push|strike\s+with|punish\s+(?:it|them)\s+with|take\s+with|capture\s+with|start\s+with)\s+(?:\.\.\.\s*)?([KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7](?:=[QRBN])?|O-O(?:-O)?)[+#]?(?![\w-])/gi;
    for(const m of text.matchAll(sanRecRx)) {
        if(isNegatedOrWarning(m.index)) continue;
        const clean = m[1].replace(/[+#!?]+$/, '');
        const mv = legal.find(l => l.san.replace(/[+#]/g, '') === clean);
        if(mv) pushMove(mv, 'explicit_san', m[0]);
    }

    // Pass B1: Implied capture/hit recommendations: "hitting the e3 pawn with the queen", "take on e3 with your queen", "grab e3 with the queen".
    const hitWithRx = /\b(?:hit(?:ting)?|take|taking|capture|capturing|grab(?:bing)?|chop(?:ping)?|win(?:ning)?|smash(?:ing)?|snatch(?:ing)?|scoop(?:ing)?\s+up|attack(?:ing)?)\s+(?:on\s+|at\s+)?(?:(?:the|their|that|this)\s+)?(?:(?:pinned\s+|loose\s+|weak\s+|isolated\s+|hanging\s+|central\s+)?(?:([a-h][1-8])[- ]?(?:pawn|knight|bishop|rook|queen|piece)?|(?:pawn|knight|bishop|rook|queen|piece)\s+on\s+([a-h][1-8])))\s+with\s+(?:the|your)\s+(pawn|knight|bishop|rook|queen|king)\b/gi;
    for(const m of text.matchAll(hitWithRx)) {
        if(isNegatedOrWarning(m.index)) continue;
        const targetSq = (m[1] || m[2]).toLowerCase();
        const moverType = TYPES[m[3].toLowerCase()];
        const matches = legal.filter(l => l.piece === moverType && l.to === targetSq);
        if(matches.length === 1) pushMove(matches[0], 'implied_hit_with', m[0]);
        else if(matches.length > 1) {
            const cap = matches.find(l => l.captured);
            if(cap) pushMove(cap, 'implied_hit_with', m[0]);
        }
    }

    // Pass B2: Implied destination recommendations: "send/move/put/jump/bring/drop/slide/swing your <piece> to/onto/into <sq>".
    const movePieceToRx = /\b(?:send|move|put|jump|hop|bring|drop|slide|swing|plant|park|stick|place|push)\s+(?:the|your)\s+(pawn|knight|bishop|rook|queen|king)(?:\s+on\s+([a-h][1-8]))?\s+(?:to|onto|into|on|over\s+to)\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(movePieceToRx)) {
        if(isNegatedOrWarning(m.index)) continue;
        const moverType = TYPES[m[1].toLowerCase()];
        const fromHint = m[2]?.toLowerCase() || '';
        const targetSq = m[3].toLowerCase();
        const matches = legal.filter(l => l.piece === moverType && l.to === targetSq && (!fromHint || l.from === fromHint));
        if(matches.length === 1) pushMove(matches[0], 'implied_move_to', m[0]);
    }

    // Pass B3: "take/capture/grab [the] <sq> <piece> [right away]" when only ONE legal capture onto <sq> exists!
    const uniqueCapRx = /\b(?:take|capture|grab|snatch|win)\s+(?:on\s+)?(?:(?:the|their|that)\s+)?(?:([a-h][1-8])[- ](?:pawn|knight|bishop|rook|queen)|(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8]))\b(?!\s+with\b)/gi;
    for(const m of text.matchAll(uniqueCapRx)) {
        if(isNegatedOrWarning(m.index)) continue;
        const targetSq = (m[1] || m[2]).toLowerCase();
        const caps = legal.filter(l => l.to === targetSq && l.captured);
        if(caps.length === 1) pushMove(caps[0], 'implied_unique_cap', m[0]);
    }

    return found;
}

/**
 * Tactical Soundness Gate (Layer 1B): catches technically legal but tactically losing recommendations!
 * Directly fixes the screenshot bug where "hitting the e3 pawn with the queen" recommends ...Qxe3?? (SEE -8)
 * instead of the actual winning pinned-defender tactic ...Nxd4! (SEE +1).
 */
function checkTacticalSoundness(text, board, fen, playerColor, { bestMoves = [] } = {}) {
    const out = [];
    const me = playerColor === 'b' ? 'b' : 'w';
    if(board.turn() !== me) return out;
    const opp = other(me);
    const allowedUcis = new Set((bestMoves || []).slice(0, 2).map(u => String(u || '').slice(0, 4).toLowerCase()));

    const recs = extractRecommendedMoves(text, board, me);
    for(const { move, uci, raw } of recs) {
        // Never reject an engine-verified top sacrifice (e.g. 10.Nxb5!! or Nxf7!).
        if(allowedUcis.has(uci.slice(0, 4))) continue;
        // Never reject a checkmate!
        if(move.san && move.san.includes('#')) continue;
        const sim = new Chess(fen);
        sim.move(move);
        if(sim.in_check() && sim.in_checkmate()) continue;

        const see = pinAwareSee(fen, move.from, move.to);
        if(see <= -2) {
            const { real: realDefs } = effectiveDefenders(fen, move.to, opp);
            const defDesc = realDefs.length
                ? realDefs.slice(0, 2).map(s => `${NAMES[board.get(s).type]} on ${s}`).join(' or ')
                : 'their defenders';
            const pindefs = pinnedDefenders(fen, opp, { me });
            const altHint = pindefs[0]
                ? ` Instead, because ${pindefs[0].pinnedDefender} is pinned to ${pindefs[0].behind}, ${pindefs[0].moveSan} wins ${pindefs[0].target} cleanly!`
                : '';
            out.push({
                code: 'TACTICAL_BLUNDER',
                moveSan: move.san,
                uci,
                see,
                reason: `Recommending ${move.san} ("${raw.trim()}") loses material badly (SEE ${see}): ${move.to} is defended by ${defDesc}.`,
                facts: `${move.san} drops your ${NAMES[move.piece]} to ${defDesc}.${altHint}`
            });
        }
    }
    return out;
}

/**
 * Extra board-truth guards discovered via 200-reply blind FEN audits:
 *   1. WRONG_KING_OWNER: "Your king on <oppKingSq>" / "Their king on <myKingSq>"
 *   2. FALSE_OPEN_SQUARE: "<sq> is open" when <sq> is occupied (e.g. Be2 sits on e2)
 *   3. FALSE_FORCED_KING_MOVE: "king has to move" / "no escape" after a named check when a legal block/capture exists (Bf8, Qf3)
 *   4. ILLEGAL_ENGLISH_MOVE: "bishop on c1 ... move it to d3" when that piece cannot legally reach d3
 *   5. FALSE_PAST_TENSE_ON_POSITION: "You've just played <SAN>" when playedSan is empty on (position updated)
 */
function checkAuditHardening(text, board, fen, beforeFen, playerColor, { playedSan = '', isAutomatic = false } = {}) {
    const out = [];
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);

    // 1. Wrong king ownership ("Your king on e1" when you are Black and White's king is on e1!).
    const kingOwnerRx = /\b(your|their)\s+king\s+on\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(kingOwnerRx)) {
        const expected = m[1].toLowerCase() === 'your' ? me : opp;
        const sqK = m[2].toLowerCase();
        const p = board.get(sqK);
        if(p && p.type === 'k' && p.color !== expected) {
            out.push({
                code: 'WRONG_KING_OWNER',
                reason: `The king on ${sqK} is ${p.color === me ? 'YOUR' : 'THEIR'} king, not ${m[1].toLowerCase()} king.`,
                facts: `${sqK} holds ${p.color === me ? 'your' : 'their'} king.`
            });
        }
    }

    // 2. Occupied square falsely called "open" ("d2 and e2 are open" when Be2 sits on e2!).
    const openSqRx = /\b([a-h][1-8])(?:\s+and\s+([a-h][1-8]))?\s+(?:is|are)\s+(?:wide\s+)?open\b/gi;
    for(const m of text.matchAll(openSqRx)) {
        if(NEGATED_LEAD.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        for(const s of [m[1], m[2]].filter(Boolean).map(x => x.toLowerCase())) {
            const p = board.get(s);
            if(p) {
                out.push({
                    code: 'FALSE_OPEN_SQUARE',
                    reason: `${s} is NOT open — ${p.color === me ? 'your' : 'their'} ${NAMES[p.type]} sits on ${s}.`,
                    facts: `${s} is occupied by ${p.color === me ? 'your' : 'their'} ${NAMES[p.type]}.`
                });
            }
        }
    }

    // 3. False "king has to move" / "king has no escape" after a named check when a non-king block/capture exists (Bf8, Qf3).
    if(/\b(?:king\s+(?:has|is\s+forced)\s+to\s+move|leaves?\s+(?:the\s+|their\s+)?king\s+(?:with\s+)?no\s+escape)\b/i.test(text) && !/\bblock/i.test(text)) {
        const chkSan = (text.match(/\b([KQRBN][a-h]?[1-8]?x?[a-h][1-8]\+)/) || [])[1];
        if(chkSan) {
            const ctx = resolveMoveContext(chkSan, fen, beforeFen);
            if(ctx && ctx.after.in_check() && !ctx.after.in_checkmate()) {
                const blocks = ctx.after.moves({ verbose: true }).filter(mv => mv.piece !== 'k');
                if(blocks.length) {
                    out.push({
                        code: 'FALSE_FORCED_KING_MOVE',
                        reason: `After ${chkSan}, the king does NOT have to move — ${blocks[0].san} can block or capture.`,
                        facts: `After ${chkSan}, legal non-king replies include ${blocks.slice(0, 2).map(b => b.san).join(' and ')}.`
                    });
                }
            }
        }
    }

    // 4. Illegal piece-to-square English prose move ("Your bishop on c1... move it to d3" -> Bc1 cannot move to d3!).
    const pieceMoveToRx = /\b(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])[^.!?]{0,60}\b(?:move|send|put|jump|bring|slide|swing)\s+(?:it|that\s+\w+)?\s*(?:to|onto|into)\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(pieceMoveToRx)) {
        if(/\b(?:cannot|can't|couldn't|could\s+not|won't|will\s+not|unable\s+to|never|not)\b/i.test(m[0])) continue;
        const type = TYPES[m[1].toLowerCase()], fromSq = m[2].toLowerCase(), toSq = m[3].toLowerCase();
        const p = board.get(fromSq);
        if(!p || p.type !== type || fromSq === toSq) continue;
        const turnBoard = new Chess(withTurn(fen, p.color));
        const legal = turnBoard.moves({ square: fromSq, verbose: true }).some(mv => mv.to === toSq);
        if(!legal) {
            out.push({
                code: 'ILLEGAL_ENGLISH_MOVE',
                reason: `The ${m[1]} on ${fromSq} cannot legally move to ${toSq}.`,
                facts: `From ${fromSq}, the ${m[1]} cannot reach ${toSq}.`
            });
        }
    }

    // 5. Past-tense hallucination on (position updated) when no move was just played by the player!
    if(isAutomatic && !playedSan && /\b(?:you(?:'ve|\s+have)?\s+just\s+played|nice\s+move\s+with|well\s+played\s+with)\b/i.test(text)) {
        out.push({
            code: 'FALSE_PAST_TENSE_ON_POSITION',
            reason: 'Do not say "you just played" for a move that has not been played yet.',
            facts: 'Recommend the move in present or future tense instead of praising it as already played.'
        });
    }

    return out;
}

/**
 * Returns a list of deterministic chess-truth violations found in `sentence` (empty = passes all checks).
 */
export function chessTruthViolations(sentence, { fen = '', beforeFen = '', playerColor = 'w', context = '', moveGrade = '', keyPoint = '', playedSan = '', bestMoves = [], isAutomatic = false } = {}) {
    const text = String(sentence || '').trim();
    if(!text || !fen) return [];
    const board = getBoard(fen);
    if(!board) return [];
    const violations = [];
    const bp = checkBishopPairDiagonal(text, board);
    if(bp) violations.push(bp);
    violations.push(
        ...checkSameDiagonalPair(text, board, fen, beforeFen),
        ...checkFileOpening(text, board, fen, beforeFen),
        ...checkStrictAttackAndDefense(text, board, fen, beforeFen, playerColor),
        ...checkPinTruth(text, board, fen, beforeFen),
        ...checkMoveLegalityAndTrade(text, board, fen, beforeFen, playerColor),
        ...checkDefenderAndExchange(text, board, fen, beforeFen, playerColor),
        ...checkSpatialTruth(text, board, fen, beforeFen),
        ...checkPolarity(text, board, { moveGrade, keyPoint, playedSan }),
        ...checkTacticalSoundness(text, board, fen, playerColor, { bestMoves }),
        ...checkAuditHardening(text, board, fen, beforeFen, playerColor, { playedSan, isAutomatic })
    );
    return violations;
}

/** True when `sentence` fails any deterministic chess-truth gate check. */
export function wrongChessTruth(sentence, options = {}) {
    return chessTruthViolations(sentence, options).length > 0;
}

/** Concise private thinking correction note when `chess-truth-gate` rejects a sentence. */
export function truthCorrectionNote(sentence, options = {}) {
    const hits = chessTruthViolations(sentence, options);
    if(!hits.length) return '';
    const detail = hits.slice(0, 2).map(h => `${h.reason} ${h.facts}`.trim()).join(' ');
    return `I was about to write "${String(sentence || '').trim()}", but that is factually wrong on this board: ${detail} `
        + 'I rewrite that part cleanly using only the verified board facts, without inventing extra claims.';
}
