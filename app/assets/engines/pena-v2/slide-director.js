// Live Board Teaching 3.0 — Sentence-as-Visual-Slide Engine.
// Compiles coaching prose into deterministic, 100% FEN-validated visual slides
// (one coherent slide per spoken sentence) with beginner-clear spatial zones
// (e.g. horizontal home-rank king center vs. active board center d4-e5, back rank,
// open files, flanks) and manages their exact speech-locked lifecycle.

import { Chess } from '../libraries/chessjs/chess.js';
import { withTurn } from './fen-utils.js';
import { moveArrows, moveMentions } from './teacher.js';
import { compileTeaching, narrationParts, splitTeachingSentences, teachingPreview } from './narration.js';
import { buildConceptDemoSlides, isValidSquare, matchConceptDemoQuery } from './concept-demos.js';

export const MAX_SLIDE_ARROWS = 3;
export const MAX_SLIDE_SQUARES = 4;
export const MAX_SLIDE_REGIONS = 2;

const ROLE_COLORS = Object.freeze({
    move: '#ffd166',
    threat: '#ff6b6b',
    plan: '#74c0fc',
    attack: '#ff6b6b',
    defense: '#69db7c',
    control: '#74c0fc',
    pin: '#ff6b6b',
    skewer: '#ff6b6b',
    xray: '#ffa94d',
    relation: '#74c0fc'
});

const RECOMMEND_PHRASE_RX = /\b(?:best\s+move|strongest\s+move|recommended\s+move|main\s+move|play\s+this|try\s+this|go\s+with|i(?:'d|\s+would)\s+play)\b/i;
const THREAT_PHRASE_RX = /\b(?:threat(?:en(?:s|ed|ing)?)?|watch\s+out|careful|refut(?:e[sd]?|ing|ation)|punish(?:es|ed|ing)?|hang(?:s|ing)|undefended|wins?\s+your|checkmate|mate\s+in|mate\s+on|danger|dangerous|if\s+you\s+(?:don't|ignore))\b/i;
const PLAYED_PHRASE_RX = /\b(?:you\s+(?:just\s+)?played|your\s+last\s+move|that\s+move|your\s+move|just\s+pushed|just\s+moved)\b/i;
const PIN_SKEWER_XRAY_RX = /\b(?:pin(?:s|ned|ning)?|skewer(?:s|ed|ing)?|x[- ]?ray(?:s|ed|ing)?|behind|through)\b/i;
const TOPIC_PIVOT_RX = /^\s*(?:meanwhile|separately|on\s+the\s+other\s+side|switching\s+gears|another\s+thing|by\s+the\s+way|as\s+for)\b/i;
const FOLLOWUP_LEAD_RX = /^\s*(?:that(?:'s|\s+is|\s+wins?|\s+keeps?|\s+gives?|\s+forces?|\s+leaves?|\s+stops?|\s+opens?|\s+saves?|\s+protects?|\s+guards?|\s+avoids?|\s+costs?|\s+loses?|\s+hangs?)?|this(?:'s|\s+is|\s+wins?|\s+keeps?|\s+gives?|\s+forces?|\s+leaves?)?|it(?:'s|\s+is|\s+wins?|\s+keeps?|\s+gives?|\s+also|\s+forces?|\s+leaves?|\s+stops?|\s+guards?|\s+protects?|\s+covers?|\s+saves?|\s+locks?)?|they(?:'re|\s+are|\s+have|\s+must|\s+can't|\s+cannot|\s+will)?|so\b|and\b|then\b|because\b|otherwise\b|nothing\b|now\b|here\b|which\b|easily\b|cleanly\b|simply\b|either\s+way\b|in\s+return\b|after\s+that\b|from\s+there\b)/i;

const FILES_LIST = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const CENTER_BOX_SQUARES = Object.freeze(['d4', 'e4', 'd5', 'e5']);

const KING_HORIZONTAL_CENTER_RX = /\b(?:(?:keep(?:ing)?|leav(?:e|ing)|caught|stuck|trapped|stranded|still|stay(?:s|ing)?|remain(?:s|ing)?)\b[^.!?;]{0,28}\bking\b[^.!?;]{0,28}\b(?:in|out\s+of)\s+the\s+cent(?:er|re)|(?:the|your|their|white's|black's)\s+(?:uncastled\s+|exposed\s+)?king\b[^.!?;]{0,36}\b(?:in|out\s+of)\s+the\s+cent(?:er|re)|uncastled\s+king|get\s+(?:your|the)\s+king\s+out\s+of\s+the\s+cent(?:er|re))\b/i;
const KING_ACTIVE_CENTER_RX = /\b(?:(?:move|bring|walk|march|activate|centraliz(?:e|ing)|step|run|send)\s+(?:(?:your|the|their|white's|black's)\s+)?king\b[^.!?;]{0,36}\b(?:toward|to|into)\s+the\s+cent(?:er|re)|king\s+centralization|centralized\s+king|active\s+king)\b/i;
const PREVENT_CASTLING_RX = /\b(?:prevent\w*|stop\w*|block\w*|den(?:y|ies|ied|ying)|ruin\w*|forfeit\w*|lose\w*|avoid\w*|don't|do\s+not|can't|cannot|never|delay\w*|without)\b[^.!?]{0,45}\bcastl\w*|\bcastl\w*\s+rights\b/i;
const BOARD_CENTER_RX = /\b(?:control(?:ling)?\s+(?:the\s+)?cent(?:er|re)|fight(?:ing)?\s+for\s+the\s+cent(?:er|re)|strik(?:e|ing)\s+in\s+the\s+cent(?:er|re)|counter(?:attack|play)?\s+in\s+the\s+cent(?:er|re)|central\s+(?:control|squares?|break|space|outpost))\b/i;
const BACK_RANK_RX = /\b(?:back[- ]rank|escape\s+square|breathing\s+room|luft)\b/i;
const SEVENTH_RANK_RX = /\b(?:7th|seventh)\s+rank\b/i;
const OPEN_FILE_RX = /\b(?:open|half[- ]open)\s+files?\b|\b(?:(a)-|([b-h])[-\s])files?\b/i;
const FLANK_RX = /\b(kingside|queenside)\b/i;

function findKingOnBoard(board, color) {
    const grid = board.board();
    for(let r = 0; r < 8; r++) {
        for(let c = 0; c < 8; c++) {
            const cell = grid[r][c];
            if(cell && cell.type === 'k' && cell.color === color) {
                return `${FILES_LIST[c]}${8 - r}`;
            }
        }
    }
    return null;
}

function countNonKingPieces(board) {
    let count = 0;
    for(const row of board.board()) {
        for(const cell of row) {
            if(cell && cell.type !== 'k') count++;
        }
    }
    return count;
}

function rankSquares(rank) {
    return FILES_LIST.map(f => `${f}${rank}`);
}

function fileSquares(file) {
    return [1, 2, 3, 4, 5, 6, 7, 8].map(r => `${file}${r}`);
}

function quadrantSquares(flank, side) {
    const files = flank === 'queenside' ? ['a', 'b', 'c', 'd'] : ['e', 'f', 'g', 'h'];
    const ranks = side === 'b' ? [5, 6, 7, 8] : [1, 2, 3, 4];
    const out = [];
    for(const r of ranks) {
        for(const f of files) out.push(`${f}${r}`);
    }
    return out;
}

function inferSentenceSubjectSide(sentenceText, playerColor) {
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    if(/\bwhite(?:'s)?\b/i.test(sentenceText) && !/\bblack(?:'s)?\b/i.test(sentenceText)) return 'w';
    if(/\bblack(?:'s)?\b/i.test(sentenceText) && !/\bwhite(?:'s)?\b/i.test(sentenceText)) return 'b';
    if(/\b(?:their|opponent(?:'s)?|enemy)\s+(?:uncastled\s+|exposed\s+|unprotected\s+)?king\b/i.test(sentenceText)) return opp;
    if(/\b(?:your|my)\s+(?:uncastled\s+|exposed\s+|unprotected\s+)?king\b/i.test(sentenceText)) return me;
    if(/\b(?:their|them|opponent(?:'s)?|enemy)\b/i.test(sentenceText) && !/\b(?:your|you|my)\b/i.test(sentenceText)) return opp;
    return me;
}

/**
 * Live Board Teaching v3: resolves beginner-accurate spatial zones and plan arrows
 * directly from the sentence and FEN (e.g. horizontal home-rank king center vs.
 * literal board center d4-e5, back rank, 7th rank, open files, flank quadrants).
 */
export function resolveBeginnerVisualZones(sentenceText, fen, { playerColor = 'w' } = {}) {
    const regions = [];
    const arrows = [];
    const squares = [];
    if(!sentenceText || !isValidFen(fen)) return { regions, arrows, squares };

    const board = new Chess(fen);
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    const subjectSide = inferSentenceSubjectSide(sentenceText, me);
    const nonKingPieces = countNonKingPieces(board);

    let handledCenter = false;

    // 1. King in center / preventing castling disambiguation: horizontal home-rank center vs. endgame active center.
    if(PREVENT_CASTLING_RX.test(sentenceText)) {
        const oppKingSq = findKingOnBoard(board, /\b(?:your|you|my)\b/i.test(sentenceText) && !/\b(?:them|their|opponent)\b/i.test(sentenceText) ? me : opp);
        if(oppKingSq) {
            squares.push({ square: oppKingSq, priority: 108 });
        }
    }
    if(KING_ACTIVE_CENTER_RX.test(sentenceText) || (nonKingPieces <= 10 && /\bking\b[^.!?]{0,30}\bcent(?:er|re)\b/i.test(sentenceText))) {
        handledCenter = true;
        regions.push({
            label: 'Active center',
            squares: [...CENTER_BOX_SQUARES],
            anchor: 'd5',
            color: '#69db7c',
            kind: 'active-center'
        });
        const kingSq = findKingOnBoard(board, subjectSide);
        if(kingSq && !CENTER_BOX_SQUARES.includes(kingSq)) {
            const kf = kingSq.charCodeAt(0) - 97;
            const kr = Number(kingSq[1]);
            let bestTarget = 'e4';
            let bestDist = Infinity;
            for(const sq of CENTER_BOX_SQUARES) {
                const dist = Math.hypot((sq.charCodeAt(0) - 97) - kf, Number(sq[1]) - kr);
                if(dist < bestDist) {
                    bestDist = dist;
                    bestTarget = sq;
                }
            }
            arrows.push({
                from: kingSq,
                to: bestTarget,
                role: 'plan',
                priority: 82,
                color: ROLE_COLORS.defense,
                label: 'Activate king'
            });
            squares.push({ square: kingSq, priority: 74 });
        }
    } else if(KING_HORIZONTAL_CENTER_RX.test(sentenceText)) {
        handledCenter = true;
        // Prefer whichever king is actually sitting uncastled in the horizontal center (c..f on home ranks).
        const candidates = [subjectSide, subjectSide === me ? opp : me];
        let targetSide = subjectSide;
        let kingSq = findKingOnBoard(board, subjectSide);
        for(const side of candidates) {
            const ksq = findKingOnBoard(board, side);
            if(!ksq) continue;
            const r = Number(ksq[1]);
            const inHomeRanks = side === 'w' ? (r <= 2) : (r >= 7);
            if(inHomeRanks && 'cdef'.includes(ksq[0])) {
                targetSide = side;
                kingSq = ksq;
                break;
            }
        }
        const homeRank = kingSq ? Number(kingSq[1]) : (targetSide === 'w' ? 1 : 8);
        const horizontalBand = ['c', 'd', 'e', 'f'].map(f => `${f}${homeRank}`);
        regions.push({
            label: 'King in center',
            squares: horizontalBand,
            anchor: `d${homeRank}`,
            color: '#ffa94d',
            kind: 'king-horizontal-center'
        });
        if(kingSq) squares.push({ square: kingSq, priority: 84 });

        // If player's own king can legally castle to safety, show a clean castling plan arrow.
        if(targetSide === me && kingSq === (me === 'w' ? 'e1' : 'e8')) {
            const turnBoard = new Chess(withTurn(fen, me));
            const legalMoves = turnBoard.moves({ verbose: true });
            const castle = legalMoves.find(m => m.san === 'O-O') || legalMoves.find(m => m.san === 'O-O-O');
            if(castle) {
                arrows.push({
                    from: castle.from,
                    to: castle.to,
                    role: 'plan',
                    priority: 84,
                    color: ROLE_COLORS.defense,
                    label: 'Castle to safety'
                });
            }
        }
    }

    // 2. Literal board center (d4-e5) when talking about center control / central breaks.
    if(!handledCenter && BOARD_CENTER_RX.test(sentenceText)) {
        regions.push({
            label: 'Board center',
            squares: [...CENTER_BOX_SQUARES],
            anchor: 'd5',
            color: '#74c0fc',
            kind: 'board-center'
        });
    }

    // 3. Back rank & escape square ("back rank", "breathing room", "luft").
    if(BACK_RANK_RX.test(sentenceText)) {
        const whiteKing = findKingOnBoard(board, 'w');
        const blackKing = findKingOnBoard(board, 'b');
        const backRankMoveMatch = sentenceText.match(/\b[KQRBN]?[a-h]?[1-8]?x?[a-h]([18])[+#]?\s+back[- ]rank\b/i);
        let rank = backRankMoveMatch ? Number(backRankMoveMatch[1]) : (subjectSide === 'w' ? 1 : 8);
        if(!backRankMoveMatch) {
            if(subjectSide === 'w' && whiteKing?.[1] !== '1' && blackKing?.[1] === '8') rank = 8;
            else if(subjectSide === 'b' && blackKing?.[1] !== '8' && whiteKing?.[1] === '1') rank = 1;
        }
        regions.push({
            label: 'Back rank',
            squares: rankSquares(rank),
            anchor: `a${rank}`,
            color: THREAT_PHRASE_RX.test(sentenceText) ? '#ff6b6b' : '#74c0fc',
            kind: 'back-rank'
        });
    }

    // 4. 7th rank invasion.
    if(SEVENTH_RANK_RX.test(sentenceText)) {
        const rank = subjectSide === 'w' ? 7 : 2;
        regions.push({
            label: '7th rank',
            squares: rankSquares(rank),
            anchor: `a${rank}`,
            color: '#74c0fc',
            kind: 'seventh-rank'
        });
    }

    // 5. Named file ("c-file") or real pawn-free open file on the board.
    const fileMatch = sentenceText.match(OPEN_FILE_RX);
    if(fileMatch) {
        const namedFile = (fileMatch[1] || fileMatch[2] || '').toLowerCase();
        let chosenFile = namedFile;
        if(!chosenFile) {
            const grid = board.board();
            let rookOpenFile = '';
            let anyOpenFile = '';
            for(let c = 0; c < 8; c++) {
                let hasPawn = false;
                let hasRook = false;
                for(let r = 0; r < 8; r++) {
                    const cell = grid[r][c];
                    if(cell?.type === 'p') hasPawn = true;
                    if(cell?.type === 'r') hasRook = true;
                }
                if(!hasPawn) {
                    if(!anyOpenFile) anyOpenFile = FILES_LIST[c];
                    if(hasRook && !rookOpenFile) rookOpenFile = FILES_LIST[c];
                }
            }
            chosenFile = rookOpenFile || anyOpenFile;
        }
        if(chosenFile) {
            regions.push({
                label: namedFile ? `${chosenFile}-file` : `Open ${chosenFile}-file`,
                squares: fileSquares(chosenFile),
                anchor: `${chosenFile}8`,
                color: '#74c0fc',
                kind: 'open-file'
            });
        }
    }

    // 6. Kingside / Queenside quadrant highlight (only if room in region budget and not redundant with king-safety/named wing pawns).
    const flankMatch = sentenceText.match(FLANK_RX);
    const skipFlank = /\b(?:king safety|exposed king|king shelter|king(?:'s)? cover|castl\w*)\b/i.test(sentenceText)
        || /\b(?:kingside|queenside)\s+pawns?(?!\s+(?:majority|storm|chain|structure))\b/i.test(sentenceText);
    if(flankMatch && !skipFlank && regions.length < MAX_SLIDE_REGIONS) {
        const flank = flankMatch[1].toLowerCase();
        // When attacking a flank ("their kingside advance"), highlight that flank quadrant clearly.
        const flankSide = /\b(?:their|opponent(?:'s)?|enemy)\s+(?:kingside|queenside)\b/i.test(sentenceText)
            ? opp
            : /\b(?:your|my)\s+(?:kingside|queenside)\b/i.test(sentenceText)
                ? me
                : subjectSide;
        regions.push({
            label: flank === 'queenside' ? 'Queenside' : 'Kingside',
            squares: quadrantSquares(flank, flankSide),
            anchor: flank === 'queenside' ? (flankSide === 'b' ? 'a8' : 'a4') : (flankSide === 'b' ? 'e8' : 'e4'),
            color: '#74c0fc',
            kind: flank
        });
    }

    return { regions, arrows, squares };
}

function isValidFen(fen) {
    if(typeof fen !== 'string' || !fen.trim()) return false;
    try {
        const board = new Chess();
        return Boolean(board.load(fen));
    } catch {
        return false;
    }
}

function boardPlacementKey(fen) {
    if(typeof fen !== 'string') return '';
    return fen.trim().split(/\s+/).slice(0, 2).join(' ');
}

function countPathBlockers(board, from, to) {
    const f1 = from.charCodeAt(0) - 97, r1 = Number(from[1]);
    const f2 = to.charCodeAt(0) - 97, r2 = Number(to[1]);
    const df = Math.sign(f2 - f1), dr = Math.sign(r2 - r1);
    let blockers = 0;
    let f = f1 + df, r = r1 + dr;
    while(f !== f2 || r !== r2) {
        if(board.get(String.fromCharCode(97 + f) + r)) blockers++;
        f += df;
        r += dr;
    }
    return blockers;
}

function isCollinearBetween(a, b, c) {
    const f1 = a.charCodeAt(0) - 97, r1 = Number(a[1]);
    const f2 = b.charCodeAt(0) - 97, r2 = Number(b[1]);
    const f3 = c.charCodeAt(0) - 97, r3 = Number(c[1]);
    const df1 = f2 - f1, dr1 = r2 - r1;
    const df2 = f3 - f2, dr2 = r3 - r2;
    const isLine = (df, dr) => (df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr)) && (df !== 0 || dr !== 0);
    if(!isLine(df1, dr1) || !isLine(df2, dr2)) return false;
    return Math.sign(df1) === Math.sign(df2) && Math.sign(dr1) === Math.sign(dr2);
}

/**
 * Strictly validates that an arrow [from -> to] is chess-legal / geometrically true on `fen`.
 * Never allows arrows from empty squares or impossible piece movements.
 */
export function validateArrowOnFen(from, to, fen, role = 'relation', { castlingPartner = false } = {}) {
    if(!isValidSquare(from) || !isValidSquare(to) || from === to) return false;
    const board = new Chess();
    if(!board.load(fen)) return false;
    const piece = board.get(from);
    if(!piece) return false;

    // Companion rook hop accompanying a legal castling king move (e.g. h1->f1 with e1->g1).
    if(castlingPartner && piece.type === 'r') {
        const rank = piece.color === 'w' ? '1' : '8';
        const validPair = (from === `h${rank}` && to === `f${rank}`) || (from === `a${rank}` && to === `d${rank}`);
        if(!validPair) return false;
        const kingSq = `e${rank}`;
        const king = board.get(kingSq);
        return Boolean(king && king.type === 'k' && king.color === piece.color);
    }

    const isLegalOnBoard = posFen => {
        const trial = new Chess();
        if(!trial.load(posFen)) return false;
        return trial.moves({ square: from, verbose: true }).some(m => m.to === to);
    };

    if(role === 'move' || role === 'threat') {
        if(piece.color === board.turn()) {
            return isLegalOnBoard(fen);
        }
        // Allow opponent threat / hypothetical move arrow on player's turn only when neither side is in check.
        if(board.in_check()) return false;
        const switched = withTurn(fen, piece.color);
        const trial = new Chess();
        if(!trial.load(switched) || trial.in_check()) return false;
        return isLegalOnBoard(switched);
    }

    const dx = Math.abs(to.charCodeAt(0) - from.charCodeAt(0));
    const dy = Math.abs(Number(to[1]) - Number(from[1]));
    const signedDy = Number(to[1]) - Number(from[1]);
    const dir = piece.color === 'w' ? 1 : -1;
    const dest = board.get(to);

    if(role === 'plan') {
        if(piece.color === board.turn() && isLegalOnBoard(fen)) return true;
        if(dest && dest.color === piece.color) return false;
        switch(piece.type) {
            case 'n': return dx * dy === 2;
            case 'k': return Math.max(dx, dy) === 1 || (dy === 0 && dx === 2 && from[0] === 'e');
            case 'p':
                if(dx === 0 && signedDy * dir > 0 && dy <= 2) return !dest;
                return dx === 1 && signedDy === dir;
            case 'b': return dx === dy && dx > 0 && countPathBlockers(board, from, to) === 0;
            case 'r': return (dx === 0 || dy === 0) && dx + dy > 0 && countPathBlockers(board, from, to) === 0;
            case 'q': return (dx === dy || dx === 0 || dy === 0) && dx + dy > 0 && countPathBlockers(board, from, to) === 0;
            default: return false;
        }
    }

    // Attack, defense, control, pin, skewer, xray, relation
    const allowSingleBlocker = role === 'xray' || role === 'pin' || role === 'skewer';
    switch(piece.type) {
        case 'n': return dx * dy === 2;
        case 'k': return Math.max(dx, dy) === 1;
        case 'p':
            if(dx === 1 && signedDy === dir) return true;
            if((role === 'control' || role === 'relation') && dx === 0 && signedDy * dir > 0 && dy <= 2 && !dest) {
                return dy === 1 || (from[1] === (piece.color === 'w' ? '2' : '7') && countPathBlockers(board, from, to) === 0);
            }
            return false;
        case 'b': {
            if(dx !== dy || dx === 0) return false;
            const blockers = countPathBlockers(board, from, to);
            return allowSingleBlocker ? blockers <= 1 : blockers === 0;
        }
        case 'r': {
            if((dx !== 0 && dy !== 0) || dx + dy === 0) return false;
            const blockers = countPathBlockers(board, from, to);
            return allowSingleBlocker ? blockers <= 1 : blockers === 0;
        }
        case 'q': {
            if(dx !== dy && dx !== 0 && dy !== 0) return false;
            const blockers = countPathBlockers(board, from, to);
            return allowSingleBlocker ? blockers <= 1 : blockers === 0;
        }
        default:
            return false;
    }
}

function escapeRx(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sentenceMentionsSan(sentenceText, san) {
    if(!san || typeof san !== 'string') return false;
    const clean = san.replace(/^\.+/, '').replace(/[+#!?]+$/g, '').trim();
    if(!clean) return false;
    if(/^O-O-O$/i.test(clean)) return /\b(?:O-O-O|0-0-0|castle\w*\s+queenside|queenside\s+castle)\b/i.test(sentenceText);
    if(/^O-O$/i.test(clean)) return /\b(?:O-O|0-0|castle\w*\s+kingside|kingside\s+castle)\b/i.test(sentenceText);
    const rx = new RegExp(`(?<![a-zA-Z0-9])${escapeRx(clean)}[+#!?]*(?![a-zA-Z0-9])`);
    return rx.test(sentenceText);
}

function sentenceMentionsSquare(sentenceText, sq) {
    if(!isValidSquare(sq)) return false;
    return new RegExp(`(?<![a-z0-9])${sq}(?![a-z0-9])`, 'i').test(sentenceText);
}

const STATIC_SQUARE_BEFORE_RX = /\b(?:on|at|from|of|near|around|toward|towards|square|squares|pawn|knight|bishop|rook|queen|king|eyes?|eyeing|attack(?:s|ed|ing)?|hit(?:s|ting)?|control(?:s|led|ling)?|guard(?:s|ed|ing)?|defend(?:s|ed|ing)?|protect(?:s|ed|ing)?|support(?:s|ed|ing)?|cover(?:s|ed|ing)?|target(?:s|ed|ing)?|reach(?:es|ed|ing)?|occup(?:y|ies|ied)|sits?\s+on|stands?\s+on)\s*$/i;
const STATIC_SQUARE_AFTER_RX = /^\s*[- ]?(?:king|queen|rook|bishop|knight|pawn|square|squares|file|rank|diagonal|outpost)\b/i;
const MOVE_CONTEXT_BEFORE_RX = /\b(?:play(?:s|ed|ing)?|push(?:es|ed|ing)?|start(?:s|ed|ing)?\s+with|begin(?:s|ning)?\s+with|lead(?:s|ing)?\s+with|open(?:s|ed|ing)?\s+with|follow(?:s|ed|ing)?\s+(?:up\s+)?with|continu(?:e[sd]?|ing)\s+with|answer(?:s|ed|ing)?\s+with|meet(?:s|ing)?\s+(?:it\s+|that\s+)?with|counter(?:s|ed|ing)?\s+with|try(?:ing)?|tries|consider(?:s|ed|ing)?|via|using|use|test(?:s|ed|ing)?|what\s+(?:if|about)|how\s+about|instead\s+of|rather\s+than|then|after|with|before|advance(?:s|d|ing)?|prefer(?:s|red)?|choose|pick|go\s+for|move)\s*$/i;
const MOVE_CONTEXT_AFTER_RX = /^\s*(?:\((?:gains?|opens?|controls?|clears?|supports?|attacks?|defends?|guards?|creates?|breaks?|pushes?|prepares?|wins?|gives?|frees?|keeps?|builds?|challenges?|targets?|seizes?|blocks?|protects?|develops?|centralizes?|activates?|threatens?|forces?|loses?|drops?|hangs?|leaves?|allows?|weakens?|claims?|drives?|kicks?|fixes?|locks?|hits?|strikes?|undermines?|secures?|parries?|stops?|prevents?|answers?|meets?)\b|\s+(?:is\s+(?:the|a|an|your|their|playable|strong|better|solid|best|sharp|calm|quiet)|looks?\s+(?:good|right|nice|strong|clean|solid|natural|sharp|better)|works?\b|gains?|opens?|clears?|pushes?|breaks?|hits?|kicks?|pokes?|attacks?|challenges?|creates?|frees?|threatens?|forces?|allows?|wins?|drops?|hangs?|loses?|weakens?|claims?|drives?|seizes?|stops?|blocks?|protects?|defends?|guards?|supports?|controls?|prepares?|gives?|keeps?|sets?\s+up|move\b|push\b|break\b|idea\b|plan\b|reply\b|response\b|alternative\b|candidate\b|option\b|tempo\b|choice\b))/i;

function classifySquareMention(sentenceText, sq) {
    if(!isValidSquare(sq)) return 'static';
    const rx = new RegExp(`(?<![A-Za-z0-9])${sq}(?![a-z0-9])`, 'g');
    let sawMove = false;
    let sawStatic = false;
    for(const match of String(sentenceText || '').matchAll(rx)) {
        const before = sentenceText.slice(Math.max(0, match.index - 42), match.index);
        const after = sentenceText.slice(match.index + match[0].length, match.index + match[0].length + 48);
        if(STATIC_SQUARE_BEFORE_RX.test(before) || STATIC_SQUARE_AFTER_RX.test(after)) {
            sawStatic = true;
            continue;
        }
        if(MOVE_CONTEXT_BEFORE_RX.test(before) || MOVE_CONTEXT_AFTER_RX.test(after) || /^\s*[+#?]/.test(after) || /(?:\d+\.(?:\.\.)?|\.\.\.)\s*$/.test(before)) {
            sawMove = true;
        }
    }
    if(sawMove) return 'move';
    if(sawStatic) return 'static';
    return 'ambiguous';
}

function normalizeAnchorMove(raw, defaultRole = 'move', fallbackFen = '') {
    if(!raw) return null;
    if(typeof raw === 'string') {
        const clean = raw.trim().toLowerCase();
        if(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(clean)) {
            return { from: clean.slice(0, 2), to: clean.slice(2, 4), san: '', role: defaultRole };
        }
        // Try resolving SAN string on fallbackFen
        if(fallbackFen && isValidFen(fallbackFen)) {
            const b = new Chess(fallbackFen);
            try {
                const m = b.move(raw.trim());
                if(m) return { from: m.from, to: m.to, san: m.san, role: defaultRole };
            } catch {}
            if(!b.in_check()) {
                const switched = withTurn(fallbackFen, b.turn() === 'w' ? 'b' : 'w');
                const b2 = new Chess();
                if(b2.load(switched) && !b2.in_check()) {
                    try {
                        const m2 = b2.move(raw.trim());
                        if(m2) return { from: m2.from, to: m2.to, san: m2.san, role: defaultRole };
                    } catch {}
                }
            }
        }
        return null;
    }
    if(Array.isArray(raw) && raw.length >= 2 && isValidSquare(raw[0]) && isValidSquare(raw[1])) {
        return { from: raw[0], to: raw[1], san: '', role: defaultRole };
    }
    if(typeof raw === 'object') {
        let from = raw.from, to = raw.to;
        if((!from || !to) && typeof raw.uci === 'string' && /^[a-h][1-8][a-h][1-8]/.test(raw.uci.trim())) {
            const u = raw.uci.trim().toLowerCase();
            from = u.slice(0, 2);
            to = u.slice(2, 4);
        }
        if((!from || !to) && typeof raw.san === 'string' && fallbackFen && isValidFen(fallbackFen)) {
            const resolved = normalizeAnchorMove(raw.san, raw.role || defaultRole, fallbackFen);
            if(resolved) { from = resolved.from; to = resolved.to; }
        }
        if(!isValidSquare(from) || !isValidSquare(to)) return null;
        return {
            from,
            to,
            san: String(raw.san || ''),
            role: raw.role || defaultRole,
            color: raw.color || null,
            label: raw.label || '',
            trigger: raw.trigger || null,
            always: Boolean(raw.always)
        };
    }
    return null;
}

function anchorMatchesSentence(anchor, sentenceText, { isPrimary = false, isThreat = false, isPlayed = false, hideMoves = false } = {}) {
    if(!anchor) return false;
    if(anchor.always) return true;
    if(anchor.trigger) {
        if(anchor.trigger instanceof RegExp) return anchor.trigger.test(sentenceText);
        if(typeof anchor.trigger === 'string' && sentenceText.toLowerCase().includes(anchor.trigger.toLowerCase())) return true;
    }
    if(anchor.san && sentenceMentionsSan(sentenceText, anchor.san)) return true;
    if(sentenceMentionsSquare(sentenceText, anchor.from) && sentenceMentionsSquare(sentenceText, anchor.to)) return true;
    if(isPrimary && !hideMoves) {
        if(sentenceMentionsSquare(sentenceText, anchor.to) && /\b(?:play|push|move|put|place|develop|jump|bring|swing|castle|best|recommend|strong|start|begin|lead|open|try|consider|via|follow|advance)\b/i.test(sentenceText)) return true;
        if(RECOMMEND_PHRASE_RX.test(sentenceText)) return true;
    }
    if(!hideMoves && (anchor.role === 'move' || anchor.role === 'plan') && sentenceMentionsSquare(sentenceText, anchor.to)) {
        if(classifySquareMention(sentenceText, anchor.to) !== 'static') return true;
    }
    if(isThreat) {
        if(sentenceMentionsSquare(sentenceText, anchor.to)) return true;
        if(THREAT_PHRASE_RX.test(sentenceText)) return true;
    }
    if(isPlayed) {
        if(sentenceMentionsSquare(sentenceText, anchor.to) && PLAYED_PHRASE_RX.test(sentenceText)) return true;
        if(PLAYED_PHRASE_RX.test(sentenceText)) return true;
    }
    return false;
}

/**
 * Rewrites chained pin/skewer relation pairs [A->B, B->C] (where A is a slider
 * collinear with B and C) into [A->B (attack), A->C (xray)] so EVERY emitted arrow
 * starts on a real piece whose own chess geometry matches from->to.
 */
function normalizeSliderRayPairs(pairs, fen, sentenceText) {
    if(!pairs.length || !isValidFen(fen)) return pairs.map(([from, to]) => ({ from, to, role: 'relation' }));
    const board = new Chess(fen);
    const out = [];
    const consumed = new Set();
    const isRayContext = PIN_SKEWER_XRAY_RX.test(sentenceText);

    for(let i = 0; i < pairs.length; i++) {
        if(consumed.has(i)) continue;
        const pair = pairs[i];
        const [a, b] = pair;
        const pieceA = isValidSquare(a) ? board.get(a) : null;
        if(pieceA && ['b', 'r', 'q'].includes(pieceA.type)) {
            const chainIdx = pairs.findIndex((other, j) => j !== i && !consumed.has(j)
                && other[0] === b && isValidSquare(other[1]) && isCollinearBetween(a, b, other[1]));
            if(chainIdx >= 0) {
                const c = pairs[chainIdx][1];
                const roleRay = /\bskewer/i.test(sentenceText) ? 'skewer' : isRayContext ? 'pin' : 'xray';
                out.push({ from: a, to: b, role: 'attack', color: pair.color || ROLE_COLORS.attack });
                out.push({ from: a, to: c, role: roleRay, color: pairs[chainIdx].color || ROLE_COLORS[roleRay] });
                consumed.add(i);
                consumed.add(chainIdx);
                continue;
            }
        }
        const piece = isValidSquare(a) ? board.get(a) : null;
        const target = isValidSquare(b) ? board.get(b) : null;
        let role = 'relation';
        if(piece && target) role = piece.color === target.color ? 'defense' : 'attack';
        else if(piece && isRayContext && ['b', 'r', 'q'].includes(piece.type) && countPathBlockers(board, a, b) === 1) role = 'xray';
        out.push({ from: a, to: b, role, color: pair.color || ROLE_COLORS[role] || ROLE_COLORS.relation });
    }
    return out;
}

function isCarryForwardFollowup(sentenceText) {
    const trimmed = String(sentenceText || '').trim();
    if(!trimmed) return false;
    if(TOPIC_PIVOT_RX.test(trimmed)) return false;
    // If the sentence introduces new concrete squares or moves, it is NOT a pure carry-forward.
    if(/\b[a-h][1-8]\b/i.test(trimmed)) return false;
    if(moveMentions(trimmed).length > 0) return false;
    const words = (trimmed.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    return FOLLOWUP_LEAD_RX.test(trimmed) || (words >= 2 && words <= 14);
}

function cloneReferences(refs) {
    return {
        squares: [...(refs.squares || [])],
        arrows: (refs.arrows || []).map(arrow => ({ ...arrow })),
        moves: (refs.moves || []).map(pair => [...pair]),
        plans: (refs.plans || []).map(plan => ({ ...plan })),
        relations: (refs.relations || []).map(pair => Object.assign([...pair], pair.color ? { color: pair.color } : {})),
        regions: (refs.regions || []).map(region => ({ ...region, squares: [...(region.squares || [])] })),
        frames: [...(refs.frames || [])]
    };
}

/**
 * Compiles full coaching prose into an ordered PowerPoint slide deck (1 slide per sentence).
 * Every square and arrow is strictly validated against Chess(slide.positionFen) and cleanly capped.
 */
export function buildSentenceSlides(fullText, fen, {
    beforeFen = '',
    playerColor = 'w',
    visualAnchors = null,
    citations = [],
    compiled = null,
    question = '',
    history = [],
    antecedent = '',
    hideMoves = false,
    evidenceLines = []
} = {}) {
    const rawText = String(fullText || '').trim();
    const sentences = splitTeachingSentences(rawText);
    if(!sentences.length) return [];

    const fenValid = isValidFen(fen);
    const baseFen = fenValid ? new Chess(fen).fen() : fen;
    const teachingOptions = {
        rootColor: playerColor === 'b' ? 'b' : 'w',
        beforeFen: isValidFen(beforeFen) ? beforeFen : undefined,
        history,
        citations,
        question,
        antecedent,
        hideMoves,
        evidenceLines
    };

    const fullCompiled = compiled || (fenValid ? compileTeaching(rawText, baseFen, rawText, teachingOptions) : { text: rawText, fen: baseFen, frames: [], cues: [], mentions: [] });

    // Check whether this explanation is backed by a stripped-down minimal-piece Concept Demo.
    const requestedDemoId = visualAnchors?.conceptDemoId || visualAnchors?.conceptId || visualAnchors?.demoId || null;
    const matchedDemo = requestedDemoId ? { id: requestedDemoId } : matchConceptDemoQuery(question);
    const conceptDemoDeck = matchedDemo ? buildConceptDemoSlides(matchedDemo.id) : null;

    // Pre-parse structured visualAnchors if supplied by board analysis / coaching-brief.
    const primaryAnchor = normalizeAnchorMove(
        visualAnchors?.primaryMove || visualAnchors?.bestMove || visualAnchors?.recommendation,
        'move',
        baseFen
    );
    const playedAnchor = normalizeAnchorMove(
        visualAnchors?.playedMove,
        'move',
        isValidFen(beforeFen) ? beforeFen : baseFen
    );
    const threatAnchors = [
        visualAnchors?.threat,
        visualAnchors?.primaryThreat,
        visualAnchors?.refutation,
        ...(Array.isArray(visualAnchors?.threats) ? visualAnchors.threats : [])
    ]
        .map(item => normalizeAnchorMove(item, 'threat', baseFen))
        .filter(Boolean);
    const directArrowAnchors = (Array.isArray(visualAnchors?.arrows) ? visualAnchors.arrows : [])
        .map(item => normalizeAnchorMove(item, item?.role || 'relation', baseFen))
        .filter(Boolean);
    const anchorSquares = [
        ...(Array.isArray(visualAnchors?.keySquares) ? visualAnchors.keySquares : []),
        ...(Array.isArray(visualAnchors?.targetSquares) ? visualAnchors.targetSquares : []),
        ...(Array.isArray(visualAnchors?.conceptSquares) ? visualAnchors.conceptSquares : []),
        ...(Array.isArray(visualAnchors?.squares) ? visualAnchors.squares : [])
    ]
        .map(item => (typeof item === 'string' ? item.toLowerCase() : item?.square?.toLowerCase()))
        .filter(isValidSquare);

    const slides = [];
    const total = sentences.length;

    for(let i = 0; i < total; i++) {
        const sentence = sentences[i];
        const sentenceText = sentence.text;
        const contextUpToSentence = rawText.slice(0, sentence.end);

        // 1. Gather sentence-level cues from narrationParts (context-aware across prior sentences).
        const parts = fenValid
            ? narrationParts(sentenceText, baseFen, contextUpToSentence, teachingOptions)
            : [];
        const sentenceCues = parts.filter(part => part.cue).map(part => part.cue);

        // 2. Determine the exact board FEN (slideFen) and optional variation preview line.
        let slideFen = baseFen;
        let previewLine = null;
        let slideDemo = conceptDemoDeck;

        const primaryCueWithFen =
            sentenceCues.find(cue => cue.demo && cue.positionFen && isValidFen(cue.positionFen))
            || sentenceCues.find(cue => cue.references?.frames?.length && cue.positionFen && isValidFen(cue.positionFen))
            || sentenceCues.find(cue => cue.references?.plans?.length && cue.positionFen && isValidFen(cue.positionFen))
            || sentenceCues.find(cue => cue.positionFen && isValidFen(cue.positionFen));
        if(primaryCueWithFen && boardPlacementKey(primaryCueWithFen.positionFen) !== boardPlacementKey(baseFen)) {
            slideFen = new Chess(primaryCueWithFen.positionFen).fen();
            previewLine = teachingPreview(fullCompiled, primaryCueWithFen, baseFen);
        }

        // If a sentence mentions a glossary demo cue directly, preserve it when no concept-studio deck overrides.
        if(!slideDemo) {
            const demoCue = sentenceCues.find(cue => cue.demo?.fact?.term);
            if(demoCue) {
                const matchedFromCue = matchConceptDemoQuery(`what is ${demoCue.demo.fact.term}?`);
                if(matchedFromCue) slideDemo = buildConceptDemoSlides(matchedFromCue.id);
            }
        }

        // 3. Collect candidate arrows & squares with explicit priorities.
        const arrowCandidates = [];
        const squareCandidates = [];
        const regionCandidates = [];
        const frameCandidates = [];

        const pushArrow = candidate => {
            if(!candidate || !isValidSquare(candidate.from) || !isValidSquare(candidate.to) || candidate.from === candidate.to) return;
            arrowCandidates.push(candidate);
        };
        const pushSquare = (sq, priority) => {
            if(!isValidSquare(sq)) return;
            squareCandidates.push({ square: sq, priority });
        };

        // 3a. Explicitly mentioned squares (plain squares & SAN destination squares) always get top highlight priority.
        for(const match of sentenceText.matchAll(/\b([a-h][1-8])\b/g)) {
            pushSquare(match[1], 120);
        }
        for(const match of sentenceText.matchAll(/(?<![A-Za-z])(?:[KQRBN][a-h]?[1-8]?x?|[a-h]x)([a-h][1-8])(?:=[QRBN])?[+#]?(?![a-z0-9])/g)) {
            pushSquare(match[1], 106);
        }

        // 3b. Extract cues compiled by narrationParts / TeachingContext.
        for(const cue of sentenceCues) {
            const refs = cue.references || {};
            const cueFrames = Array.isArray(refs.frames) ? refs.frames : [];
            const cueFen = cue.positionFen && isValidFen(cue.positionFen) ? cue.positionFen : slideFen;
            const sameAsSlide = boardPlacementKey(cueFen) === boardPlacementKey(slideFen);

            for(const frame of cueFrames) {
                frameCandidates.push(frame);
                const isOpponentFrame = Boolean(frame.color && frame.color !== teachingOptions.rootColor);
                const frameRole = isOpponentFrame ? 'threat' : 'move';
                const frameColor = isOpponentFrame ? ROLE_COLORS.threat : ROLE_COLORS.move;
                const arrowsForFrame = moveArrows(frame);
                arrowsForFrame.forEach((pair, idx) => {
                    const isRookPartner = idx > 0 && /^O-O/.test(frame.san || '');
                    pushArrow({
                        from: pair[0],
                        to: pair[1],
                        role: frameRole,
                        priority: isRookPartner ? 92 : 100,
                        color: frameColor,
                        castlingPartner: isRookPartner,
                        frame
                    });
                });
            }

            // Include direct cue.references.moves not already added via cueFrames.
            const moveBoard = (refs.moves || []).length && isValidFen(cueFen) ? new Chess(cueFen) : null;
            for(const movePair of (refs.moves || [])) {
                if(!Array.isArray(movePair) || movePair.length < 2) continue;
                const moverColor = moveBoard?.get(movePair[0])?.color || null;
                const isOpponentMove = Boolean(moverColor && moverColor !== teachingOptions.rootColor);
                pushArrow({
                    from: movePair[0],
                    to: movePair[1],
                    role: isOpponentMove ? 'threat' : 'move',
                    priority: 98,
                    color: isOpponentMove ? ROLE_COLORS.threat : ROLE_COLORS.move
                });
            }

            // Plans & threats from cue.references.plans.
            for(const plan of (refs.plans || [])) {
                if(!plan?.from || !plan?.to) continue;
                const isThreatPlan = plan.kind === 'threat' || THREAT_PHRASE_RX.test(sentenceText);
                pushArrow({
                    from: plan.from,
                    to: plan.to,
                    role: isThreatPlan ? 'threat' : 'plan',
                    priority: isThreatPlan ? 90 : 80,
                    color: isThreatPlan ? ROLE_COLORS.threat : ROLE_COLORS.plan,
                    label: plan.label || (isThreatPlan ? 'Threat' : 'Plan')
                });
            }

            // Relations (attacks, defenses, pins, skewers, x-rays) normalized so every arrow starts on a real piece.
            if(Array.isArray(refs.relations) && refs.relations.length) {
                const normalized = normalizeSliderRayPairs(refs.relations, sameAsSlide ? slideFen : cueFen, sentenceText);
                for(const rel of normalized) {
                    const explicitBoost = (sentenceMentionsSquare(sentenceText, rel.from) ? 8 : 0)
                        + (sentenceMentionsSquare(sentenceText, rel.to) ? 8 : 0);
                    pushArrow({
                        from: rel.from,
                        to: rel.to,
                        role: rel.role,
                        priority: 70 + explicitBoost,
                        color: rel.color || ROLE_COLORS[rel.role] || ROLE_COLORS.relation
                    });
                }
            }

            // Highlighted squares from cue.references.squares.
            for(const sq of (refs.squares || [])) {
                pushSquare(sq, sentenceMentionsSquare(sentenceText, sq) ? 95 : 65);
            }

            // Regions from cue.references.regions.
            const suppressKingShelter = PREVENT_CASTLING_RX.test(sentenceText) || KING_HORIZONTAL_CENTER_RX.test(sentenceText);
            const suppressLegacyCenter = KING_HORIZONTAL_CENTER_RX.test(sentenceText) || KING_ACTIVE_CENTER_RX.test(sentenceText);
            for(const region of (refs.regions || [])) {
                if(!region || !Array.isArray(region.squares)) continue;
                if(region.label === 'King shelter' && suppressKingShelter) continue;
                if(region.label === 'Center' && suppressLegacyCenter) continue;
                const validSq = [...new Set(region.squares.filter(isValidSquare))];
                if(!validSq.length) continue;
                regionCandidates.push({
                    label: String(region.label || ''),
                    squares: validSq,
                    anchor: isValidSquare(region.anchor) ? region.anchor : validSq[0],
                    color: region.color || '#74c0fc'
                });
                // Only promote single-square focal regions to square highlights; multi-square zones render their own shaded box.
                if(validSq.length === 1) {
                    pushSquare(validSq[0], 52);
                }
            }
        }

        // 3c. Fuse board-analysis `visualAnchors` contextually into this sentence!
        if(primaryAnchor && anchorMatchesSentence(primaryAnchor, sentenceText, { isPrimary: true, hideMoves })) {
            pushArrow({
                from: primaryAnchor.from,
                to: primaryAnchor.to,
                role: 'move',
                priority: 105,
                color: primaryAnchor.color || ROLE_COLORS.move
            });
            pushSquare(primaryAnchor.to, 88);
            pushSquare(primaryAnchor.from, 72);
        }

        for(const threat of threatAnchors) {
            if(anchorMatchesSentence(threat, sentenceText, { isThreat: true })) {
                pushArrow({
                    from: threat.from,
                    to: threat.to,
                    role: 'threat',
                    priority: 96,
                    color: threat.color || ROLE_COLORS.threat
                });
                pushSquare(threat.to, 90);
            }
        }

        if(playedAnchor && anchorMatchesSentence(playedAnchor, sentenceText, { isPlayed: true })) {
            if(isValidFen(beforeFen) && boardPlacementKey(slideFen) === boardPlacementKey(beforeFen)) {
                pushArrow({
                    from: playedAnchor.from,
                    to: playedAnchor.to,
                    role: 'move',
                    priority: 94,
                    color: ROLE_COLORS.move
                });
            }
            pushSquare(playedAnchor.to, 85);
        }

        for(const direct of directArrowAnchors) {
            if(anchorMatchesSentence(direct, sentenceText, { isPrimary: direct.role === 'move', isThreat: direct.role === 'threat', hideMoves })) {
                pushArrow({
                    from: direct.from,
                    to: direct.to,
                    role: direct.role || 'relation',
                    priority: direct.role === 'move' ? 102 : direct.role === 'threat' ? 94 : 78,
                    color: direct.color || ROLE_COLORS[direct.role] || ROLE_COLORS.relation,
                    label: direct.label || ''
                });
            }
        }

        for(const sq of anchorSquares) {
            if(sentenceMentionsSquare(sentenceText, sq)) {
                pushSquare(sq, 96);
            }
        }

        // 3c-2. Smart bare-square pawn-move disambiguator ("Start with b5 (gains space...)" -> b4->b5 arrow + b5 highlight)
        if(!hideMoves && fenValid && isValidFen(slideFen)) {
            const rootSide = teachingOptions.rootColor === 'b' ? 'b' : 'w';
            const slideBoardObj = new Chess(slideFen);
            const sidesToTry = slideBoardObj.turn() === rootSide
                ? [rootSide]
                : [rootSide, slideBoardObj.turn()];
            for(const sqMatch of sentenceText.matchAll(/(?<![A-Za-z0-9])([a-h][1-8])(?![a-z0-9])/g)) {
                const sq = sqMatch[1];
                if(arrowCandidates.some(a => a.to === sq)) continue;
                const mentionKind = classifySquareMention(sentenceText, sq);
                if(mentionKind === 'static') continue;
                let resolvedMove = null;
                for(const side of sidesToTry) {
                    const trialFen = side === slideBoardObj.turn() ? slideFen : withTurn(slideFen, side);
                    const trial = new Chess();
                    if(!trial.load(trialFen) || trial.in_check()) continue;
                    const pawnMoves = trial.moves({ verbose: true }).filter(m => m.piece === 'p' && !m.captured && m.to === sq);
                    if(pawnMoves.length === 1) {
                        resolvedMove = pawnMoves[0];
                        break;
                    }
                }
                if(!resolvedMove) continue;
                const backedByAnchor = directArrowAnchors.some(a => a.from === resolvedMove.from && a.to === resolvedMove.to)
                    || Boolean(primaryAnchor && primaryAnchor.from === resolvedMove.from && primaryAnchor.to === resolvedMove.to);
                if(mentionKind === 'move' || backedByAnchor) {
                    const isOwn = resolvedMove.color === rootSide;
                    pushArrow({
                        from: resolvedMove.from,
                        to: resolvedMove.to,
                        role: isOwn ? 'move' : 'threat',
                        priority: 99,
                        color: isOwn ? ROLE_COLORS.move : ROLE_COLORS.threat
                    });
                    pushSquare(sq, 106);
                }
            }
        }

        // 3d. Live Board Teaching v3: beginner-clear spatial zones (horizontal king center vs d4-e5, back rank, open files, flanks).
        if(fenValid && !slideDemo) {
            const v3Zones = resolveBeginnerVisualZones(sentenceText, slideFen, { playerColor });
            for(const zone of v3Zones.regions) {
                regionCandidates.push(zone);
            }
            for(const zoneArrow of v3Zones.arrows) {
                pushArrow(zoneArrow);
            }
            for(const zoneSq of v3Zones.squares) {
                pushSquare(zoneSq.square, zoneSq.priority);
            }
        }

        // 4. Strictly validate EVERY arrow against Chess(slideFen) — ZERO phantom/illegal arrows!
        // When hideMoves is active (Hint / Deeper clue), suppress own-side outgoing arrows so hints never spoil the move.
        const rootSideForHide = teachingOptions.rootColor === 'b' ? 'b' : 'w';
        const slideBoardForHide = hideMoves && fenValid && isValidFen(slideFen) ? new Chess(slideFen) : null;
        const dedupedArrows = new Map();
        for(const candidate of arrowCandidates) {
            if(!fenValid || !validateArrowOnFen(candidate.from, candidate.to, slideFen, candidate.role, {
                castlingPartner: Boolean(candidate.castlingPartner)
            })) continue;
            if(hideMoves && slideBoardForHide) {
                const originPiece = slideBoardForHide.get(candidate.from);
                if(originPiece && originPiece.color === rootSideForHide) continue;
            }
            const key = `${candidate.from}-${candidate.to}`;
            const existing = dedupedArrows.get(key);
            if(!existing || candidate.priority > existing.priority) {
                dedupedArrows.set(key, candidate);
            }
        }

        const cappedArrows = [...dedupedArrows.values()]
            .sort((x, y) => y.priority - x.priority)
            .slice(0, MAX_SLIDE_ARROWS);

        // Boost endpoints of the surviving arrows so the slide highlights its focal squares cleanly.
        for(const arrow of cappedArrows) {
            pushSquare(arrow.to, 82);
            pushSquare(arrow.from, 70);
        }

        // 5. Deduplicate & cap squares (<= 4) and regions (<= 2).
        const dedupedSquares = new Map();
        for(const item of squareCandidates) {
            if(!isValidSquare(item.square)) continue;
            const prev = dedupedSquares.get(item.square);
            if(prev === undefined || item.priority > prev) {
                dedupedSquares.set(item.square, item.priority);
            }
        }
        const cappedSquares = [...dedupedSquares.entries()]
            .sort((x, y) => y[1] - x[1])
            .slice(0, MAX_SLIDE_SQUARES)
            .map(([sq]) => sq);

        const userAskedZoneTopic = /\b(?:structure|file|rank|center|centre|kingside|queenside|back[- ]rank|outpost)\b/i.test(String(question || ''));
        const suppressIncidentalBanners = !userAskedZoneTopic && (Boolean(visualAnchors?.suppressGenericRegions) || cappedArrows.length > 0);
        const GENERIC_INCIDENTAL_BANNER_RX = /^(?:Pieces? to develop|Active piece|Pawn structure|Connected pawns|Rooks working together|Space advantage|Extended center)$/i;
        const EXPLICIT_LINE_REGION_RX = /^(?:(?:Open |Half-open )?[a-h]-file|Rank [1-8]|[1-8](?:st|nd|rd|th) rank|Back rank|(?:Long )?Diagonal\b|[a-h][1-8]-[a-h][1-8]|King in center|Active center|Kingside|Queenside)$/i;
        const orderedRegionCandidates = [...regionCandidates]
            .map((region, idx) => ({ region, idx, rank: EXPLICIT_LINE_REGION_RX.test(String(region?.label || '').trim()) ? 0 : 1 }))
            .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
            .map(entry => entry.region);
        const hasSpecificKingZone = orderedRegionCandidates.some(r => /^(?:King shelter|Exposed king|King in center)$/i.test(r.label));
        const hasSpecificCenterZone = orderedRegionCandidates.some(r => /^(?:King in center|Active center)$/i.test(r.label));
        const mentionedSquares = new Set([...sentenceText.matchAll(/\b([a-h][1-8])\b/g)].map(m => m[1].toLowerCase()));
        const dedupedRegions = [];
        for(const region of orderedRegionCandidates) {
            if(suppressIncidentalBanners && GENERIC_INCIDENTAL_BANNER_RX.test(String(region.label || '').trim())) continue;
            if(hasSpecificCenterZone && region.label === 'Center') continue;
            if(hasSpecificKingZone && /^(?:Kingside|Queenside)$/i.test(region.label) && region.squares.length >= 16) continue;
            const sqKey = [...region.squares].sort().join(',');
            const sameBoxIdx = dedupedRegions.findIndex(other => [...other.squares].sort().join(',') === sqKey);
            if(sameBoxIdx >= 0) {
                // Keep the more descriptive label when two regions cover the exact same square set (e.g. "Outpost" over "Key square d5").
                if(/^Key square\b/i.test(dedupedRegions[sameBoxIdx].label) && !/^Key square\b/i.test(region.label)) {
                    dedupedRegions[sameBoxIdx] = region;
                }
                continue;
            }
            const labelKey = String(region.label || '').trim().toLowerCase();
            if(labelKey) {
                const sameLabelIdx = dedupedRegions.findIndex(other => String(other.label || '').trim().toLowerCase() === labelKey);
                if(sameLabelIdx >= 0) {
                    // Never draw the exact same region label twice on one slide (e.g. duplicate "Pawn chain" from conceptCues + mechanismCues).
                    // Prefer whichever candidate touches an explicitly mentioned square or is more tightly focused.
                    const prev = dedupedRegions[sameLabelIdx];
                    const prevHits = prev.squares.filter(sq => mentionedSquares.has(sq)).length;
                    const currHits = region.squares.filter(sq => mentionedSquares.has(sq)).length;
                    if(currHits > prevHits || (currHits === prevHits && region.squares.length < prev.squares.length)) {
                        dedupedRegions[sameLabelIdx] = region;
                    }
                    continue;
                }
            }
            dedupedRegions.push(region);
            if(dedupedRegions.length >= MAX_SLIDE_REGIONS) break;
        }

        // 6. Partition capped arrows into teacher.js-native buckets (moves / plans / relations) with zero duplicates.
        const moves = [];
        const plans = [];
        const relations = [];
        const finalArrows = [];

        for(const arrow of cappedArrows) {
            const cleanArrow = {
                from: arrow.from,
                to: arrow.to,
                role: arrow.role,
                color: arrow.color || ROLE_COLORS[arrow.role] || ROLE_COLORS.relation
            };
            finalArrows.push(cleanArrow);
            if(arrow.role === 'move') {
                moves.push([arrow.from, arrow.to]);
            } else if(arrow.role === 'plan') {
                plans.push({ from: arrow.from, to: arrow.to, label: arrow.label || 'Plan', color: cleanArrow.color });
            } else {
                relations.push(Object.assign([arrow.from, arrow.to], { color: cleanArrow.color }));
            }
        }

        const dedupedFrames = frameCandidates.filter((frame, idx) =>
            frameCandidates.findIndex(other => other.from === frame.from && other.to === frame.to && other.beforeFen === frame.beforeFen) === idx
        );

        let references = {
            squares: cappedSquares,
            arrows: finalArrows,
            moves,
            plans,
            relations,
            regions: dedupedRegions,
            frames: dedupedFrames
        };

        // 7. Intelligent carry-forward for short continuation sentences with zero new chess tokens.
        let carriedForward = false;
        const hasVisuals = references.arrows.length > 0 || references.squares.length > 0 || references.regions.length > 0;
        if(!hasVisuals && !slideDemo && i > 0 && isCarryForwardFollowup(sentenceText)) {
            const prevSlide = slides[i - 1];
            const prevHasVisuals = prevSlide && (
                prevSlide.references.arrows.length > 0
                || prevSlide.references.squares.length > 0
                || prevSlide.references.regions.length > 0
            );
            if(prevHasVisuals) {
                slideFen = prevSlide.positionFen;
                references = cloneReferences(prevSlide.references);
                previewLine = prevSlide.line;
                carriedForward = true;
            }
        }

        slides.push({
            id: `slide-${i}`,
            index: i,
            total,
            text: sentenceText,
            positionFen: slideFen,
            references,
            line: previewLine,
            demo: slideDemo || null,
            carriedForward,
            verified: fenValid,
            holdUntilSpeechEnd: true
        });
    }

    return slides;
}

/**
 * Deterministic state machine managing the live board teaching slide lifecycle.
 * Holds each sentence slide continuously across its full spoken audio duration
 * (persistent: true, zero premature 1400ms flash timeouts), handles clean multi-sentence
 * handoffs, immediately clears stale slides on board position change, and supports hover replay.
 */
export function createSlidePlaybackController({
    onShowSlide = () => {},
    onClear = () => {},
    fallbackDurationMs = 4500
} = {}) {
    let activeSlide = null;
    let activeSlideId = null;
    let liveBoardFen = null;
    let hoverSlide = null;
    let speechActive = false;
    let fallbackTimer = null;
    let releaseTimer = null;
    let disposed = false;

    const clearTimers = () => {
        if(fallbackTimer !== null) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
        }
        if(releaseTimer !== null) {
            clearTimeout(releaseTimer);
            releaseTimer = null;
        }
    };

    const clear = (reason = 'manual', extra = {}) => {
        clearTimers();
        const hadVisual = Boolean(activeSlide || hoverSlide);
        activeSlide = null;
        activeSlideId = null;
        hoverSlide = null;
        speechActive = false;
        if(hadVisual) onClear({ reason, ...extra });
    };

    const activateSlide = (slide, { persistent = false, speechDriven = true, liveFen = null } = {}) => {
        if(disposed) return;
        clearTimers();
        if(!slide) {
            clear('empty-slide');
            return;
        }
        const holdPersistently = Boolean(persistent || slide.holdUntilSpeechEnd !== false);
        // Explicit non-speech activation (e.g. clicking a demo pill, nav arrow, or pinning a sentence)
        // takes priority over any lingering pointer hover state.
        if(persistent && !speechDriven) hoverSlide = null;
        activeSlide = slide;
        activeSlideId = slide.id ?? `slide-${slide.index ?? 0}`;
        speechActive = Boolean(speechDriven);
        if(liveFen) liveBoardFen = liveFen;
        else if(!liveBoardFen && slide.positionFen) liveBoardFen = slide.positionFen;

        // If user is not actively hovering another sentence, display this slide immediately with persistent: true.
        if(!hoverSlide) {
            onShowSlide(slide, { persistent: holdPersistently, isHover: false });
        }

        // Only arm fallback auto-clear when NOT speech-driven and NOT explicitly persistent (e.g. silent mode).
        if(!speechDriven && !persistent && fallbackDurationMs > 0) {
            const capturedId = activeSlideId;
            fallbackTimer = setTimeout(() => {
                fallbackTimer = null;
                if(activeSlideId === capturedId && !hoverSlide) {
                    clear('fallback-timeout', { slideId: capturedId });
                }
            }, fallbackDurationMs);
        }
    };

    const onSentenceSpeechStart = (slide, options = {}) => {
        activateSlide(slide, { ...options, persistent: true, speechDriven: true });
    };

    const onSentenceSpeechEnd = (slideId, { holdMs = 0 } = {}) => {
        if(disposed) return;
        // Ignore stale end events if a newer sentence slide has already taken over!
        if(!activeSlideId || activeSlideId !== slideId) return;
        speechActive = false;
        if(hoverSlide) return;

        if(holdMs > 0) {
            clearTimers();
            const capturedId = slideId;
            releaseTimer = setTimeout(() => {
                releaseTimer = null;
                if(activeSlideId === capturedId && !hoverSlide && !speechActive) {
                    clear('speech-end', { slideId: capturedId });
                }
            }, holdMs);
            return;
        }
        clear('speech-end', { slideId });
    };

    const onBoardPositionChanged = newFen => {
        if(disposed) return;
        const prevKey = boardPlacementKey(liveBoardFen);
        const nextKey = boardPlacementKey(newFen);
        liveBoardFen = newFen;
        if(!activeSlide && !hoverSlide) return;
        if(!prevKey || prevKey !== nextKey) {
            clear('board-changed', { fen: newFen });
        }
    };

    const onHoverSlide = slide => {
        if(disposed || !slide) return;
        if(releaseTimer !== null) {
            clearTimeout(releaseTimer);
            releaseTimer = null;
        }
        hoverSlide = slide;
        onShowSlide(slide, { persistent: true, isHover: true });
    };

    const onLeaveSlide = () => {
        if(disposed || !hoverSlide) return;
        if(speechActive && activeSlide) {
            hoverSlide = null;
            onShowSlide(activeSlide, { persistent: true, isHover: false });
        } else {
            clear('hover-leave');
        }
    };

    const getState = () => ({
        activeSlide,
        activeSlideId,
        hoverSlide,
        speechActive,
        liveBoardFen,
        disposed
    });

    const dispose = () => {
        if(disposed) return;
        clear('disposed');
        disposed = true;
    };

    return {
        activateSlide,
        onSentenceSpeechStart,
        onSentenceSpeechEnd,
        onBoardPositionChanged,
        onHoverSlide,
        onLeaveSlide,
        clear,
        getState,
        dispose
    };
}
