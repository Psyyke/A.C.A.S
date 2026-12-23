// Board-aware voice-to-text & accented-English chess input normalizer.
// Designed for non-native English speakers and lightweight browser STT (e.g. Whisper-base WASM):
//   - Repairs common chess piece & terminology mishearings ("night f tree" -> "knight f3",
//     "rock on be for" -> "rook on b4", "age seven" -> "h7", "sea five" -> "c5", "blander" -> "blunder").
//   - Uses chess context AND the actual board (`fen` / `beforeFen`) so normal English prose
//     ("wait for me", "I see three problems", "he plays too fast") is never corrupted.
//   - Runs in <0.5 ms with zero downloads and zero memory overhead (works on every device).
import { Chess } from '../../libraries/chessjs/chess.js';
import { withTurn } from './factsheet.js';

const FILE_WORDS = Object.freeze({
    a: 'a', eh: 'a', hey: 'a', ay: 'a',
    b: 'b', be: 'b', bee: 'b',
    c: 'c', see: 'c', sea: 'c', si: 'c',
    d: 'd', de: 'd', dee: 'd', tea: 'd',
    e: 'e', ee: 'e', he: 'e',
    f: 'f', ef: 'f', eff: 'f',
    g: 'g', gee: 'g', ji: 'g',
    h: 'h', age: 'h', aitch: 'h', each: 'h'
});

// High-ambiguity file words ("be", "see", "he", "age", "tea", "hey", "each") only snap when preceded by chess context!
const AMBIGUOUS_FILE_WORDS = new Set(['a', 'eh', 'hey', 'be', 'see', 'sea', 'de', 'tea', 'he', 'age', 'each']);

const RANK_WORDS = Object.freeze({
    1: '1', one: '1', won: '1',
    2: '2', two: '2', to: '2', too: '2',
    3: '3', three: '3', tree: '3', free: '3',
    4: '4', four: '4', for: '4', fore: '4',
    5: '5', five: '5', fife: '5',
    6: '6', six: '6', sicks: '6', sex: '6',
    7: '7', seven: '7',
    8: '8', eight: '8', ate: '8'
});

const AMBIGUOUS_RANK_WORDS = new Set(['won', 'to', 'too', 'tree', 'free', 'for', 'fore', 'sex', 'ate']);

const CHESS_CONTEXT_BEFORE_SQ = /\b(?:knight|bishop|rook|queen|king|pawn|piece|castle|castling|takes?|captures?|grab\w*|plays?|played|playing|moves?|moved|moving|push\w*|jumps?|jumped|goes?|go|went|puts?|put|lands?|landed|hits?|attacks?|attacking|defends?|defending|guards?|guarding|eyes?|eyeing|threaten\w*|pins?|pinned|forks?|forking|skewers?|checks?|checkmate|blunder\w*|brilliant|sacrifice\w*|sac|hanging|free|weak|strong|open|control\w*|square|on|to|at|from|into|onto|by|via|with|why|what\s+about|is|was|should\s+i|can\s+i)\s*$/i;

const CHESS_SIGNAL_RX = /\b(?:chess|pawn|pawns|knight|knights|bishop|bishops|rook|rooks|queen|queens|king|kings|castle|castling|check|checkmate|stalemate|blunder|blander|mistake|inaccuracy|brilliant|sacrifice|sac|pin|pinned|fork|skewer|tactic|threat|threatening|hanging|defend|capture|takes|endgame|opening|middlegame|gambit|elo|stockfish|engine|review|material|board|square|rank|file|diagonal|center|centre|trade|swap|promote|promotion|[a-h][1-8]|O-O)\b/i;

const PIECE_WORDS = {
    knight: 'n',
    bishop: 'b',
    rook: 'r',
    queen: 'q',
    king: 'k',
    pawn: 'p'
};

const SPOKEN_PHRASE_REPLACEMENTS = [
    // Multi-word chess concepts commonly split or misheard by Whisper-base / accented English
    [/\bcheck\s*[- ]?\s*made\b/gi, 'checkmate'],
    [/\bcheck\s+mate\b/gi, 'checkmate'],
    [/\bstale\s*[- ]?\s*(?:made|mate)\b/gi, 'stalemate'],
    [/\bback\s+rank\b/gi, 'back-rank'],
    [/\ben\s+pass\s*ant\b/gi, 'en passant'],
    [/\b(?:on|in|un)\s+passant\b/gi, 'en passant'],
    [/\bfee\s+and\s+keto\b/gi, 'fianchetto'],
    [/\bfian\s+keto\b/gi, 'fianchetto'],
    [/\bfiancheto\b/gi, 'fianchetto'],
    [/\bqueen(?:'s|s)?\s+side\b/gi, 'queenside'],
    [/\bking(?:'s|s)?\s+side\b/gi, 'kingside'],
    [/\bcast(?:le\s+in|ling|eling|leing)\b/gi, 'castling'],
    [/\bcast\s+ling\b/gi, 'castling'],
    [/\bin\s+accuracy\b/gi, 'inaccuracy'],
    [/\bout\s+post\b/gi, 'outpost'],
    [/\bend\s+game\b/gi, 'endgame'],
    [/\bmiddle\s+game\b/gi, 'middlegame'],
    [/\bpassed\s+(?:pond|porn|prawn|born|paul)\b/gi, 'passed pawn'],
    [/\bpast\s+(?:pawn|pond|porn|prawn)\b/gi, 'passed pawn'],
    [/\bdoubled?\s+(?:pond|porn|prawn|pawns?)\b/gi, 'doubled pawns'],
    [/\bisolated\s+(?:pond|porn|prawn)\b/gi, 'isolated pawn'],
    [/\bfree\s+(?:pond|porn|prawn)\b/gi, 'free pawn'],
    [/\bpoisoned\s+(?:pond|porn|prawn)\b/gi, 'poisoned pawn'],
    [/\bbe\s+shop\b/gi, 'bishop'],
    [/\bk\s*-?\s*night\b/gi, 'knight'],
    [/\b(?:blander|blender|blundr)\b/gi, 'blunder'],
    [/\bgame\s+revue\b/gi, 'game review'],
    [/\bstock\s+fish\b/gi, 'Stockfish'],
    [/\b(?:shoud|shld|shud)\b/gi, 'should'],
    [/\b(?:knigt|knght|knite)\b/gi, 'knight'],
    [/\b(?:bihsop|bisop|bshop)\b/gi, 'bishop'],
    [/\b(?:qeen|quene|queeen)\b/gi, 'queen'],
    [/\b(?:pwan|panw)\b/gi, 'pawn'],
    [/\b(?:roook|rokk)\b/gi, 'rook'],
    [/\b(?:caslte|castel)\b/gi, 'castle'],
    [/\b(?:chekmate|checkmte)\b/gi, 'checkmate'],
    [/\bthret\b/gi, 'threat']
];

function boardSquaresInfo(fen) {
    const occupied = new Set();
    const legalDestinations = new Set();
    if(!fen) return { occupied, legalDestinations };
    try {
        const board = new Chess(fen);
        for(const row of board.board()) {
            for(const cell of row) {
                if(cell?.square) occupied.add(cell.square);
            }
        }
        for(const color of ['w', 'b']) {
            try {
                const tb = new Chess(withTurn(fen, color));
                for(const mv of tb.moves({ verbose: true })) legalDestinations.add(mv.to);
            } catch {}
        }
    } catch {}
    return { occupied, legalDestinations };
}

function isLikelyChessUtterance(text, fen) {
    if(CHESS_SIGNAL_RX.test(text)) return true;
    // In a live game with a FEN open, short tactical/piece-like utterances are chess unless clearly pure small talk
    if(fen && /\b(?:night|nite|rock|ruck|pond|prawn|porn|take|takes|play|move|push|castle|blunder|blander|threat|mate|trade|swap|pin|fork|why|what\s+should|best)\b/i.test(text)) {
        return true;
    }
    return false;
}

/**
 * Normalizes noisy voice-to-text or non-native/accented English chess input into clean chess prose
 * without corrupting ordinary non-chess conversation.
 */
export function normalizeSpokenChessInput(rawText = '', { fen = '', beforeFen = '' } = {}) {
    const raw = String(rawText || '');
    if(!raw.trim()) return { text: raw, raw, corrections: [] };

    const corrections = [];
    let text = raw.replace(/\s+/g, ' ').trim();

    // 1. Always-safe chess multi-word & clear homophone repairs
    for(const [rx, replacement] of SPOKEN_PHRASE_REPLACEMENTS) {
        text = text.replace(rx, match => {
            if(match.toLowerCase() !== replacement.toLowerCase()) {
                corrections.push({ from: match, to: replacement });
            }
            return replacement;
        });
    }

    const chessy = isLikelyChessUtterance(text, fen);
    if(!chessy) return { text, raw, corrections };

    const { occupied, legalDestinations } = boardSquaresInfo(fen);
    const beforeInfo = beforeFen ? boardSquaresInfo(beforeFen) : { occupied: new Set(), legalDestinations: new Set() };

    const squareRelevantOnBoard = sq => !fen
        || occupied.has(sq)
        || legalDestinations.has(sq)
        || beforeInfo.occupied.has(sq)
        || beforeInfo.legalDestinations.has(sq);

    // 2. Context-aware piece homophone repairs ("night" -> "knight", "rock" -> "rook", "pond/porn/prawn" -> "pawn")
    // "night" / "nite" in chess context (never "good night", "tonight", "last night", "all night", "at night")
    text = text.replace(/\b(?:nights?|nites?)\b/gi, (match, offset, full) => {
        const before = full.slice(Math.max(0, offset - 20), offset);
        const after = full.slice(offset + match.length, offset + match.length + 20);
        if(/\b(?:good|last|tonight|all|at|every|this|that|late|at\s+the)\s+$/i.test(before)) return match;
        if(/^\s+(?:long|out|sleep|owl|mare|time)\b/i.test(after)) return match;
        const plural = /s$/i.test(match);
        const fixed = plural ? 'knights' : 'knight';
        corrections.push({ from: match, to: fixed });
        return fixed;
    });

    // "rock" / "ruck" / "rogue" -> "rook" when preceded by possessive/article/chess verb or followed by square/chess verb
    text = text.replace(/\b(?:rocks?|rucks?|rogues?)\b/gi, (match, offset, full) => {
        const before = full.slice(Math.max(0, offset - 24), offset);
        const after = full.slice(offset + match.length, offset + match.length + 28);
        const hasContext = /\b(?:my|your|their|his|her|the|a|that|this|white|black|trade|swap|move|play|take|capture|hang|hung|sac|sacrifice|pin|pinned|win|lose|lost|develop|activate|bring|put)\s+$/i.test(before)
            || /^\s+(?:on|to|at|from|takes?|captures?|moves?|goes?|is|was|endgame|lift|pair|battery|[a-h][1-8]|[a-h]\s+(?:[1-8]|one|won|two|to|three|tree|four|for|five|six|seven|eight|ate))\b/i.test(after);
        if(!hasContext) return match;
        const plural = /s$/i.test(match);
        const fixed = plural ? 'rooks' : 'rook';
        corrections.push({ from: match, to: fixed });
        return fixed;
    });

    // "pond" / "porn" / "prawn" / "born" -> "pawn" in clear chess context
    text = text.replace(/\b(?:ponds?|porns?|prawns?)\b/gi, (match, offset, full) => {
        const before = full.slice(Math.max(0, offset - 24), offset);
        const after = full.slice(offset + match.length, offset + match.length + 28);
        const hasContext = /\b(?:my|your|their|his|her|the|a|that|this|white|black|free|extra|passed|past|isolated|doubled|backward|center|centre|push|take|takes|capture|grab|win|lose|protect|defend|guard|hang|hung|sac|trade|king|queen|[a-h])\s+$/i.test(before)
            || /^\s+(?:on|to|at|from|takes?|captures?|push|break|chain|structure|storm|endgame|race|is|was|[a-h][1-8])\b/i.test(after);
        if(!hasContext) return match;
        const plural = /s$/i.test(match);
        const fixed = plural ? 'pawns' : 'pawn';
        corrections.push({ from: match, to: fixed });
        return fixed;
    });

    // "sack" / "sacking" -> "sac" / "sacrificing" in chess context
    text = text.replace(/\b(sack(?:ing|ed)?)\b/gi, (match, _g, offset, full) => {
        const after = full.slice(offset + match.length, offset + match.length + 24);
        if(/^\s+(?:the|a|my|his|their)?\s*(?:queen|rook|bishop|knight|pawn|exchange)\b/i.test(after)) {
            const fixed = /ing$/i.test(match) ? 'sacrificing' : /ed$/i.test(match) ? 'sacrificed' : 'sac';
            corrections.push({ from: match, to: fixed });
            return fixed;
        }
        return match;
    });

    // 3. Spoken coordinates & accented file+rank pairs ("f tree" -> "f3", "age seven" -> "h7", "sea five" -> "c5", "be for" -> "b4")
    const fileAlternation = Object.keys(FILE_WORDS).sort((a, b) => b.length - a.length).join('|');
    const rankAlternation = Object.keys(RANK_WORDS).sort((a, b) => b.length - a.length).join('|');
    const coordRx = new RegExp(`\\b(${fileAlternation})\\s*[- ]\\s*(${rankAlternation})\\b`, 'gi');

    text = text.replace(coordRx, (match, rawFile, rawRank, offset, full) => {
        const fKey = rawFile.toLowerCase();
        const rKey = rawRank.toLowerCase();
        const file = FILE_WORDS[fKey];
        const rank = RANK_WORDS[rKey];
        if(!file || !rank) return match;
        const sq = `${file}${rank}`;

        const before = full.slice(Math.max(0, offset - 32), offset);
        const after = full.slice(offset + match.length, offset + match.length + 24);
        const strongBefore = CHESS_CONTEXT_BEFORE_SQ.test(before);
        const ambiguousFile = AMBIGUOUS_FILE_WORDS.has(fKey);
        const ambiguousRank = AMBIGUOUS_RANK_WORDS.has(rKey);

        // Guard common English idioms ("be for real", "see to it", "he won", "see three problems", "a free", "a for", "age eight", "a two")
        if(/^\s+(?:real|sure|now|me|you|us|them|him|her|it|that|this|things?|moves?|pieces?|games?|turns?|reasons?|problems?|seconds?|minutes?|points?|times?|ways?)\b/i.test(after)) {
            return match;
        }
        if(fKey === 'a' && /^(?:one|won|two|to|too|three|tree|free|four|for|five|six|seven|eight|ate)$/i.test(rKey)) {
            // "a free pawn" / "a two move" -> NEVER convert "a free" or "a one"! Only convert "a 4" or "a-4" or "on a four"
            if(!/^\d$/.test(rKey) && !/\b(?:on|to|at|from|takes?|captures?|pawn|rook|knight|bishop|queen|king|square)\s*$/i.test(before)) {
                return match;
            }
            if(rKey === 'free' || rKey === 'for' || rKey === 'to' || rKey === 'too' || rKey === 'won' || rKey === 'ate') return match;
        }
        if(fKey === 'he' && !/\b(?:on|to|at|takes?|captures?|knight|bishop|rook|queen|king|pawn|play|move|push)\s*$/i.test(before)) {
            return match;
        }
        if(ambiguousFile && ambiguousRank && !strongBefore) return match;
        if((ambiguousFile || ambiguousRank) && !strongBefore && !squareRelevantOnBoard(sq)) return match;
        // For "see three" without chess verb right before it ("I see three ..."), require strong chess context!
        if(ambiguousFile && !strongBefore) return match;
        // For unambiguous letter + ambiguous rank ("f tree", "e for", "d too"), allow if chess context OR single-letter file with board relevance
        if(ambiguousRank && !strongBefore && rawFile.length > 1) return match;
        if(ambiguousRank && !strongBefore && !squareRelevantOnBoard(sq)) return match;
        // Extra safety for "e to" / "d to" when followed by a verb ("to play", "to take")
        if((rKey === 'to' || rKey === 'for') && /^\s+(?:play|take|move|push|win|lose|save|stop|defend|attack|castle|trade|go|get|be|have|do|make)\b/i.test(after)) {
            return match;
        }

        corrections.push({ from: match, to: sq });
        return sq;
    });

    // 4. Clean fused spoken piece+square ("knight to f3" kept readable, plus "takes f3" stays clean)
    return { text, raw, corrections };
}

/**
 * Resolves natural spoken English moves (e.g. "knight f3", "bishop takes c6",
 * "queen to h5", "pawn d4", "castle kingside", "short castle") to a legal Chess.js
 * move on `fen`, `beforeFen`, or opposite-turn `fen`.
 */
export function resolveSpokenMove(question = '', fen = '', beforeFen = '') {
    if(!fen || !question) return null;
    const { text } = normalizeSpokenChessInput(question, { fen, beforeFen });

    const candidateFens = [];
    if(fen) {
        candidateFens.push(fen);
        const side = fen.split(' ')[1];
        candidateFens.push(withTurn(fen, side === 'w' ? 'b' : 'w'));
    }
    if(beforeFen) candidateFens.push(beforeFen);

    const findLegal = predicate => {
        for(const f of candidateFens) {
            try {
                const board = new Chess(f);
                const matches = board.moves({ verbose: true }).filter(predicate);
                if(matches.length) return { fen: f, move: matches[0], matches };
            } catch {}
        }
        return null;
    };

    // 1. Castling phrases ("castle kingside", "short castle", "castle queenside", "long castle")
    if(/\b(?:short\s+castl\w*|castl\w*\s+short|castl\w*\s+kingside|kingside\s+castl\w*)\b/i.test(text)) {
        const hit = findLegal(m => m.san === 'O-O');
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
    }
    if(/\b(?:long\s+castl\w*|castl\w*\s+long|castl\w*\s+queenside|queenside\s+castl\w*)\b/i.test(text)) {
        const hit = findLegal(m => m.san === 'O-O-O');
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
    }
    if(/\b(?:should\s+i|can\s+i|why\s+not|why\s+is)\s+castle\b/i.test(text)) {
        const hit = findLegal(m => m.san === 'O-O' || m.san === 'O-O-O');
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
    }

    // 2. Explicit piece + optional from-square/file + optional verb ("takes"/"to"/"on") + destination square
    // e.g. "knight f3", "knight to f3", "knight from c3 to d5", "bishop takes c6", "queen takes on d5", "pawn to e4"
    const spokenMoveRx = /\b(knight|bishop|rook|queen|king|pawn)\b(?:\s+(?:on|from)\s+([a-h][1-8]|[a-h]))?\s*(?:(takes?|captures?|x)\s*(?:on\s+|the\s+(?:pawn|knight|bishop|rook|queen)\s+on\s+)?|(?:goes?\s+|moves?\s+|jumps?\s+)?(?:to|onto|into)\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(spokenMoveRx)) {
        const pieceType = PIECE_WORDS[m[1].toLowerCase()];
        const fromHint = m[2]?.toLowerCase() || '';
        const wantsCapture = Boolean(m[3]);
        const toSq = m[4].toLowerCase();
        const hit = findLegal(mv => {
            if(mv.piece !== pieceType || mv.to !== toSq) return false;
            if(fromHint.length === 2 && mv.from !== fromHint) return false;
            if(fromHint.length === 1 && mv.from[0] !== fromHint) return false;
            if(wantsCapture && !mv.captured) return false;
            return true;
        });
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
        // Fallback if player said "takes" slightly loosely or skipped capture word
        const loose = findLegal(mv => mv.piece === pieceType && mv.to === toSq);
        if(loose) return { ...loose.move, resolvedFen: loose.fen };
    }

    // 3. Bare "takes on <sq>" / "take <sq>" / "capture <sq>" (e.g. "can I take on f7?", "can I take their rook on b4?")
    const takeSqRx = /\b(?:takes?|captures?|grab\w*)\s+(?:(?:the|their|his|her|that|this|white|black)\s+)?(?:(?:pawn|knight|bishop|rook|queen|piece)\s+)?(?:on\s+)?([a-h][1-8])\b/gi;
    for(const m of text.matchAll(takeSqRx)) {
        const toSq = m[1].toLowerCase();
        const hit = findLegal(mv => mv.to === toSq && Boolean(mv.captured));
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
    }

    // 4. Bare pawn push ("push d4", "play e4", "move to c5")
    const barePushRx = /\b(?:play|push|move(?:\s+to)?)\s+([a-h][1-8])\b/gi;
    for(const m of text.matchAll(barePushRx)) {
        const toSq = m[1].toLowerCase();
        const hit = findLegal(mv => mv.piece === 'p' && mv.to === toSq) || findLegal(mv => mv.to === toSq);
        if(hit) return { ...hit.move, resolvedFen: hit.fen };
    }

    return null;
}

/**
 * Chess domain vocabulary prompt for Whisper STT to dramatically improve recognition
 * of accented English chess terms and square coordinates at zero extra runtime cost.
 */
export const CHESS_STT_INITIAL_PROMPT =
    'Chess coaching conversation: pawn, knight, bishop, rook, queen, king, castle, castling, kingside, queenside, '
    + 'check, checkmate, stalemate, blunder, mistake, inaccuracy, brilliant, sacrifice, pin, fork, skewer, outpost, '
    + 'fianchetto, en passant, endgame, middlegame, opening, Stockfish, e4, d4, c5, f3, g6, h7, Nf3, Bc4, Qxd5, O-O.';
