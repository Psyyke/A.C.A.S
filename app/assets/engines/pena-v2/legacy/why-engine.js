// Deterministic Recursive "Why?" Engine, 16-Category Popular Question Resolver,
// and Ultra-Compact Mobile/Browser Prompt Builder for Pena AI.
//
// Designed so even a 0.6B-1.7B in-browser model (or 3B-4B desktop model) can:
//   1. Answer the 16 most popular 0-1500 Elo chess questions accurately one-shot (including static Reddit/YouTube/FEN boards!).
//   2. Handle 4 consecutive recursive "Why?" -> "Wait, why?" -> "Why can't they just...?" -> "Explain like I'm 400 Elo!"
//      follow-ups by stepping down a 4-level pre-computed Why-Ladder without repeating earlier phrasing.
//   3. Run inside an ultra-compact ~380-480 token prompt (`compactDirectorInput`) for <2-3s mobile WebGPU/WASM speed.
import { Chess } from '../../libraries/chessjs/chess.js';
import { effectiveDefenders, pinAwareSee, relativePins } from '../binprop-chess.js';
import { binPropWitnesses } from '../binprop-witnesses.js';
import { directCoaching, checkEvasionFact } from './coaching-director.js';
import { immediateThreatHint } from './position-story.js';
import { NAMES, SIDE, VALUE, allSquares, andList, attackersOf, attacksFrom, fr, sq } from '../thought-questions.js';
import { withTurn } from './factsheet.js';
import { stripRawFen } from './fen-parser.js';
import { normalizeSpokenChessInput, resolveSpokenMove } from './speech-normalize.js';

const other = c => c === 'w' ? 'b' : 'w';
const ownerOf = (color, me) => color === me ? 'your' : 'their';
const fmtSan = (san, color) => {
    const clean = String(san || '').replace(/^\.+/, '');
    return color === 'b' ? `...${clean}` : clean;
};
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const stripDot = s => String(s || '').trim().replace(/[.!?]+$/, '');
const SAN_TOKEN_RX = /(?:\.{1,3})?\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?[!?]{0,2}/g;

function materialTotals(board) {
    let w = 0, b = 0;
    const counts = { w: { q: 0, r: 0, b: 0, n: 0, p: 0 }, b: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
    for(const s of allSquares()) {
        const p = board.get(s);
        if(!p || p.type === 'k') continue;
        if(p.color === 'w') { w += VALUE[p.type]; counts.w[p.type]++; }
        else { b += VALUE[p.type]; counts.b[p.type]++; }
    }
    return { w, b, counts };
}

function playUci(fen, uci) {
    if(!fen || !uci || uci.length < 4) return null;
    try {
        const chess = new Chess(fen);
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        return move ? { chess, move } : null;
    } catch { return null; }
}

function replayPv(fen, moves = [], maxPlies = 4) {
    const frames = [];
    let cur = fen;
    for(const uci of (moves || []).slice(0, maxPlies)) {
        const step = playUci(cur, uci);
        if(!step) break;
        frames.push({ beforeFen: cur, afterFen: step.chess.fen(), before: new Chess(cur), after: step.chess, move: step.move });
        cur = step.chess.fen();
    }
    return frames;
}

function normalizeSan(raw) {
    return String(raw || '').replace(/^\.{1,3}/, '').replace(/[+#!?]+$/g, '');
}

/**
 * Classifies a player's chess question into one of the 16 popular 0-1500 Elo coaching intents.
 */
export function classifyCoachingQuestion(question = '') {
    const q = normalizeSpokenChessInput(stripRawFen(question)).text.trim();
    if(!q) return 'general';

    if(/\b(?:brilliant|!!|game\s+review\s+say\w*\s+.*brilliant|sacrifice|sac\b|gave\s+up\s+(?:the|a|my))\b/i.test(q)) {
        return 'why_brilliant';
    }
    if(/\b(?:why\s+not|why\s+doesn'?t|why\s+does\s+.*\bnot\s+work|why\s+shouldn'?t|why\s+should\s+not|why\s+wouldn'?t|what(?:'s|\s+is)\s+wrong\s+with|bad\s+idea\s+to|wrong\s+to\s+(?:play|take|capture|grab|eat|kill|snatch|sac|sacrifice|push|castle|promote|trade|swap)|why\s+can(?:'t|not)\s+(?:i|white|black)\s+(?:just\s+|simply\s+)?(?:play|go|move|take|capture|grab|eat|kill|snatch|sac|sacrifice|push|castle|promote|trade|swap)|could\s+i\s+(?:just\s+)?(?:play|take|eat|capture|grab|sac|sacrifice|castle|promote))\b/i.test(q)) {
        return 'why_not_move';
    }
    if(/\b(?:blunder|mistake|inaccuracy|bad\s+move|terrible|dumb\s+move|was\s+that\s+(?:dumb|bad|wrong|terrible|a\s+throw)|did\s+i\s+(?:just\s+)?(?:blunder|throw|choke|fumble|sell|mess\s+up|screw\s+up)|dropped\s+from|engine\s+(?:hate|dislike|call|say\w*\s+bad)|why\s+(?:was|is)\s+.*\bbad\b|why\s+bad\b)\b/i.test(q)) {
        return 'why_blunder';
    }
    if(/\b(?:can|should|could|is\s+it\s+(?:safe|good|ok|okay)\s+to|is\s+(?:rook|queen|bishop|knight|horsey|pawn|tower)\s+take)\s+(?:i\s+)?(?:just\s+)?(?:take|capture|grab|win|eat|kill|snatch|pick\s+up|recapture|sac|sacrifice)\b|\b(?:free\s+pawn|free\s+piece|free\s+(?:queen|rook|bishop|knight|horsey|tower)|poisoned|is\s+(?:it|that)\s+(?:free|safe|a\s+trap|poisoned))\b/i.test(q)) {
        return 'can_i_take';
    }
    if(/\b(?:trade|swap|exchange)\s+(?:queens?|bishops?|knights?|horseys?|rooks?|towers?|pieces?)|should\s+i\s+(?:trade|swap|simplify)\b/i.test(q)) {
        return 'trade';
    }
    if(/\b(?:material\s+is\s+equal|even\s+material|equal\s+material|same\s+material|who\s+is\s+better|who(?:'s|\s+is)\s+winning|am\s+i\s+(?:winning|losing|better|worse|cooked|screwed|doomed|dead|ok|okay|fine)|why\s+(?:am\s+i|is\s+(?:white|black))\s+(?:winning|losing|better|worse)|eval(?:uation)?\s+(?:bar|says?|is)|[+-]\d+(?:\.\d+)?)\b/i.test(q)) {
        return 'equal_material_eval';
    }
    if(/\b(?:king\s+safe|safe\s+king|should\s+i\s+castle|which\s+side\s+.*castle|castl(?:e|ing))\b/i.test(q)) {
        return 'king_safety';
    }
    if(/\b(?:how\s+(?:do|can|should)\s+i\s+(?:defend|stop|survive|save|prevent)|am\s+i\s+getting\s+mated|stop\s+(?:the\s+)?mate)\b/i.test(q)) {
        return 'defend';
    }
    if(/\b(?:threat\w*|watch\s+out|worry\s+about|in\s+danger|in\s+trouble|what\s+(?:is|are|does)?\s*(?:they|he|she|white|black|my\s+opponent)\s+(?:trying|planning|threatening|going\s+to|up\s+to|want\w*|doing)|their\s+idea)\b/i.test(q)) {
        return 'threat';
    }
    if(/\b(?:endgame|opposition|passed\s+pawn|pawn\s+race|promote|promotion|king\s+and\s+pawn|rook\s+endgame)\b/i.test(q)) {
        return 'endgame';
    }
    if(/\b(?:opening|theory|gambit|development|develop\s+next)\b/i.test(q)) {
        return 'opening';
    }
    if(/\b(?:why\s+is\s+\S+\s+(?:good|best|strong|winning|better|the\s+best)|why\s+(?:does|did)\s+(?:the\s+)?(?:engine|stockfish|review|it)\s+(?:like|want|suggest|say|recommend|prefer)|why\s+should\s+i\s+play)\b/i.test(q)) {
        return 'why_good';
    }
    if(/^(?:wait[,!\s]*)?(?:but\s+)?(?:why|how\s+come|how\s+so|huh|what\s+do\s+you\s+mean)\b|\b(?:still\s+(?:don'?t|do\s+not)\s+(?:get|understand)|dumb\s+it\s+down|explain\s+(?:like|simpler|simply|simple|again|more|for\s+a\s+beginner)|i(?:'m|\s+am)\s+(?:confused|lost|a\s+beginner|\d{3}\s*elo)|400\s*elo|eli5|can'?t\s+they\s+just|what\s+if\s+they\s+(?:just\s+)?(?:take|capture|don'?t\s+take|run|move|block))\b/i.test(q)) {
        return 'recursive_why';
    }
    if(/\b(?:plan|what\s+should\s+i\s+(?:do|play)|what\s+(?:to\s+)?(?:do|play)\s+(?:now|here|next)|what\s+now\b|best\s+move|winning\s+tactic|tactic\s+in\s+this|how\s+does\s+(?:white|black)\s+win|what(?:'s|\s+is)\s+the\s+(?:idea|move|win|tactic)|stuck|no\s+idea)\b/i.test(q)) {
        return 'plan';
    }
    if(/\bwhat\s+(?:is|are)\s+(?:that|this|their|your|the)\s+(?:pawn|knight|bishop|rook|queen|king|piece)\b|\bworst\s+piece\b/i.test(q)) {
        return 'piece_role';
    }
    if(/\bwhy\b/i.test(q)) return 'why_good';
    return 'general';
}

/**
 * Determines the recursive explanation depth (1..4) based on the user's current question and prior turns
 * on the same position so Pena progressively simplifies & deepens without repeating Turn 1!
 */
export function detectWhyDepth(question = '', previousTurns = []) {
    const q = stripRawFen(question).trim();
    const turns = Array.isArray(previousTurns) ? previousTurns : [];

    // Explicit 0-400 Elo / "dumb it down" request jumps straight to Level 4!
    if(/\b(?:dumb\s+it\s+down|400\s*elo|300\s*elo|500\s*elo|like\s+i(?:'m|\s+am)\s+(?:5|five|a\s+beginner|\d{3})|eli5|zero\s+jargon|plain\s+english|super\s+simple|explain\s+it\s+really\s+simply)\b/i.test(q)) {
        return 4;
    }
    // Explicit counterfactual ("why can't they just take / what if they don't take?") jumps to Level 3!
    if(/\b(?:why\s+can(?:'t|not)\s+they\s+just|what\s+if\s+they\s+(?:just\s+)?(?:take|capture|don'?t\s+take|decline|ignore|run|move\s+away|block)|doesn'?t\s+that\s+(?:just\s+)?lose|isn'?t\s+that\s+(?:free|hanging))\b/i.test(q)) {
        return Math.max(3, Math.min(4, turns.length + 1));
    }

    // Count prior follow-up turns already answered on this same position.
    const priorCount = turns.length;
    if(priorCount === 0) return 1;
    if(priorCount === 1) return 2;
    if(priorCount === 2) return 3;
    return 4;
}

/**
 * Extracts a move named in the user's question and resolves it to a real Chess.js move object
 * on `fen`, `beforeFen`, or `withTurn(fen, opp)` (so static Reddit/YouTube questions work one-shot!).
 */
export function extractAskedMove(question = '', fen = '', beforeFen = '') {
    if(!fen || !question) return null;
    const q = normalizeSpokenChessInput(stripRawFen(question), { fen, beforeFen }).text;
    const matches = [...q.matchAll(SAN_TOKEN_RX)].map(m => ({
        raw: m[0],
        norm: normalizeSan(m[0]),
        idx: m.index
    }));
    // Filter out bare square mentions preceded by prepositions or piece names ("knight f3", "knight on f3", "takes on d4", "pawn on e3").
    const PLACE_RX = /\b(?:on|from|at|to|near|around|square|knight|bishop|rook|queen|king|takes?|captures?)\s+$/i;
    const candidates = matches.filter(m => !/^[a-h][1-8]$/.test(m.norm) || !PLACE_RX.test(q.slice(Math.max(0, m.idx - 12), m.idx)));

    const boardsToTry = [];
    try { boardsToTry.push({ fen, board: new Chess(fen), scope: 'current' }); } catch {}
    if(beforeFen) {
        try { boardsToTry.push({ fen: beforeFen, board: new Chess(beforeFen), scope: 'before' }); } catch {}
    }
    try {
        const flippedFen = withTurn(fen, other(new Chess(fen).turn()));
        boardsToTry.push({ fen: flippedFen, board: new Chess(flippedFen), scope: 'flipped' });
    } catch {}

    for(const cand of candidates) {
        for(const ctx of boardsToTry) {
            const legal = ctx.board.moves({ verbose: true });
            const hit = legal.find(m => normalizeSan(m.san) === cand.norm)
                || legal.find(m => normalizeSan(m.san).toLowerCase() === cand.norm.toLowerCase());
            if(hit) {
                return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: cand.raw };
            }
        }
    }

    // Fallback: resolve natural spoken moves ("knight f3", "bishop takes c6", "castle kingside", "night f tree")
    const spoken = resolveSpokenMove(q, fen, beforeFen);
    if(spoken) {
        const scope = spoken.resolvedFen === beforeFen ? 'before'
            : spoken.resolvedFen === fen ? 'current' : 'flipped';
        return { move: spoken, fen: spoken.resolvedFen, scope, raw: spoken.san };
    }

    // Fallback 2: resolve natural square-less moves & captures ("Should I eat the rook?", "take their bishop",
    // "trade queens?", "take with my knight?", "en passant?", "should I promote?", "push the c pawn?",
    // "should I castle?", "check with my rook?", "should I take back?").
    const PIECE_WORD_TO_TYPE = {
        queen: 'q', queens: 'q', lady: 'q',
        rook: 'r', rooks: 'r', tower: 'r', towers: 'r', castle: 'r', castles: 'r',
        bishop: 'b', bishops: 'b',
        knight: 'n', knights: 'n', horse: 'n', horses: 'n', horsey: 'n', horseys: 'n', horsie: 'n', pony: 'n', jumper: 'n',
        pawn: 'p', pawns: 'p'
    };
    const currentBoards = boardsToTry.filter(b => b.scope !== 'flipped');
    const flippedBoards = boardsToTry.filter(b => b.scope === 'flipped');

    // 2a. Explicit enemy-piece capture ("Should I eat the rook?", "take their horsey", "capture the tower with my bishop")
    const captureMatch = q.match(
        /\b(?:(?:(queen|rook|tower|bishop|knight|horse|horsey|horsie|pony|jumper|pawn)\s+)?(?:take|takes|taking|capture|captures|capturing|eat|eats|eating|grab|grabs|grabbing|kill|kills|killing|snatch|snatches|snatching|win|winning|pick\s+up)\s+(my|the|their|that|this|a|an|his|her|white'?s|black'?s)?\s*(?:(?:free|hanging|undefended|loose|enemy|white|black|extra|poisoned)\s+)*(queen|rook|tower|castle|bishop|knight|horse|horsey|horsie|pony|jumper|pawn)(?:\s+(?:with|using)\s+(?:my\s+|the\s+)?(queen|rook|tower|bishop|knight|horse|horsey|horsie|pony|jumper|pawn))?)\b/i
    );
    if(captureMatch) {
        const attackerWord = (captureMatch[1] || captureMatch[4] || '').toLowerCase();
        const ownerWord = (captureMatch[2] || '').toLowerCase();
        const targetType = PIECE_WORD_TO_TYPE[(captureMatch[3] || '').toLowerCase()];
        const attackerType = PIECE_WORD_TO_TYPE[attackerWord] || '';
        if(targetType) {
            const orderedBoards = ownerWord === 'my' ? flippedBoards : currentBoards;
            for(const ctx of orderedBoards) {
                const legalCaps = ctx.board.moves({ verbose: true }).filter(m => m.captured === targetType);
                if(!legalCaps.length) continue;
                const matchingAttacker = attackerType ? legalCaps.filter(m => m.piece === attackerType) : legalCaps;
                const pool = matchingAttacker.length ? matchingAttacker : legalCaps;
                pool.sort((a, b) => (VALUE[a.piece] || 1) - (VALUE[b.piece] || 1));
                const hit = pool[0];
                return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
            }
        }
    }

    // 2b. Square-less piece trade ("should I trade queens?", "swap rooks?", "trade my bishop for their knight?")
    const tradeMatch = q.match(
        /\b(?:trade|trades|trading|swap|swaps|swapping|exchange|exchanging)\s+(?:(?:my|the)\s+)?(queens?|rooks?|towers?|bishops?|knights?|horseys?|horses?)(?:\s+for\s+(?:their|the|that|a)\s+(queen|rook|tower|bishop|knight|horsey|horse))?\b/i
    );
    if(tradeMatch) {
        const pieceA = PIECE_WORD_TO_TYPE[(tradeMatch[1] || '').toLowerCase()];
        const pieceB = PIECE_WORD_TO_TYPE[(tradeMatch[2] || tradeMatch[1] || '').toLowerCase()];
        if(pieceA && pieceB) {
            for(const ctx of currentBoards) {
                const hit = ctx.board.moves({ verbose: true }).find(m => m.piece === pieceA && m.captured === pieceB);
                if(hit) return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
            }
        }
    }

    // 2c. Attacker-only capture ("can I take with my knight?", "eat it with the pawn?")
    const attackerCapMatch = q.match(
        /\b(?:take|capture|eat|grab|recapture|take\s+back)(?:\s+(?:it|back|that|there))?\s+(?:with|using)\s+(?:my\s+|the\s+)?(queen|rook|tower|bishop|knight|horse|horsey|horsie|pony|pawn)\b/i
    );
    if(attackerCapMatch) {
        const attackerType = PIECE_WORD_TO_TYPE[(attackerCapMatch[1] || '').toLowerCase()];
        if(attackerType) {
            for(const ctx of currentBoards) {
                const legalCaps = ctx.board.moves({ verbose: true }).filter(m => m.piece === attackerType && m.captured);
                if(!legalCaps.length) continue;
                legalCaps.sort((a, b) => (VALUE[b.captured] || 1) - (VALUE[a.captured] || 1));
                const hit = legalCaps[0];
                return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
            }
        }
    }

    // 2d. Square-less en passant ("can I en passant?", "take en passant?")
    if(/\ben\s+passant\b/i.test(q)) {
        for(const ctx of currentBoards) {
            const hit = ctx.board.moves({ verbose: true }).find(m => m.flags?.includes('e'));
            if(hit) return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
        }
    }

    // 2e. Square-less promotion ("should I promote?", "make a queen?", "promote to a knight?")
    const promoMatch = q.match(/\b(?:promot(?:e|ing)(?:\s+(?:to\s+(?:a\s+)?)?(queen|rook|bishop|knight))?|make\s+a\s+(queen|knight)|queen\s+(?:my|the)\s+pawn)\b/i);
    if(promoMatch) {
        const wantedPromo = PIECE_WORD_TO_TYPE[(promoMatch[1] || promoMatch[2] || 'queen').toLowerCase()] || 'q';
        for(const ctx of currentBoards) {
            const hit = ctx.board.moves({ verbose: true }).find(m => m.promotion === wantedPromo);
            if(hit) return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
        }
    }

    // 2f. Square-less castling ("should I castle", "castle now", "castle short", or bare "castle")
    if(/(?:\b(?:can|could|should|do)\s+i\s+(?:just\s+)?castle\b|\bcastle\s+(?:now|here|short|long|kingside|queenside)\b|^\s*castle\s*[?!.]*$)/i.test(q)
        && !/\b(?:after|once|already)\s+castl/i.test(q)) {
        const preferLong = /\b(?:long|queenside)\b/i.test(q);
        const wanted = preferLong ? ['O-O-O'] : /\b(?:short|kingside)\b/i.test(q) ? ['O-O'] : ['O-O', 'O-O-O'];
        for(const ctx of currentBoards) {
            const legal = ctx.board.moves({ verbose: true });
            const hit = wanted.map(s => legal.find(m => m.san === s)).find(Boolean);
            if(hit) return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
        }
    }

    // 2g. File-named pawn push ("should I push my f pawn?", "advance the c-pawn?")
    const filePawnMatch = q.match(/\b(?:push|pushing|advance|advancing|move|moving)\s+(?:my\s+|the\s+)?([a-h])[\s-]+pawn\b/i);
    if(filePawnMatch) {
        const file = filePawnMatch[1].toLowerCase();
        for(const ctx of currentBoards) {
            const pawnMoves = ctx.board.moves({ verbose: true }).filter(m => m.piece === 'p' && m.from[0] === file);
            if(!pawnMoves.length) continue;
            // Prefer non-capture advance (single-step or double-step if only one); fall back to first legal move on that file.
            const pushes = pawnMoves.filter(m => !m.captured);
            const hit = (pushes.length === 1 ? pushes[0] : (pushes.find(m => Math.abs(Number(m.to[1]) - Number(m.from[1])) === 2) || pushes[0])) || pawnMoves[0];
            if(hit) return { move: hit, fen: ctx.fen, scope: ctx.scope, raw: hit.san };
        }
    }

    // 2h. Piece-named check ("should I check with my queen?", "give check with the rook?") or unique check ("should I check?")
    const checkWithMatch = q.match(/\b(?:give\s+(?:a\s+)?check|check(?:ing)?(?:\s+(?:them|him|her|the\s+king|their\s+king))?)\s+(?:with|using)\s+(?:my\s+|the\s+)?(queen|rook|tower|bishop|knight|horse|horsey|pawn)\b/i);
    if(checkWithMatch) {
        const attackerType = PIECE_WORD_TO_TYPE[(checkWithMatch[1] || '').toLowerCase()];
        if(attackerType) {
            for(const ctx of currentBoards) {
                const checks = ctx.board.moves({ verbose: true }).filter(m => m.piece === attackerType && /[+#]$/.test(m.san));
                if(checks.length === 1) return { move: checks[0], fen: ctx.fen, scope: ctx.scope, raw: checks[0].san };
            }
        }
    } else if(/\b(?:can|could|should)\s+i\s+(?:just\s+)?(?:give\s+(?:a\s+)?)?check\b/i.test(q)) {
        for(const ctx of currentBoards) {
            const checks = ctx.board.moves({ verbose: true }).filter(m => /[+#]$/.test(m.san));
            if(checks.length === 1) return { move: checks[0], fen: ctx.fen, scope: ctx.scope, raw: checks[0].san };
        }
    }

    // 2i. Bare capture / recapture ("should I take", "can I eat it", "take it", "eat it", "take back", "recapture")
    if(/(?:\b(?:can|could|should)\s+i\s+(?:just\s+)?(?:take|capture|eat|grab|recapture)(?:\s+(?:it|that|back|there))?|^\s*(?:take|capture|eat|grab|recapture)(?:\s+(?:it|that|back|there))?)\s*[?!.]*$/i.test(q)) {
        const ctx = currentBoards.find(b => b.scope === 'current');
        if(ctx) {
            const legalCaps = ctx.board.moves({ verbose: true }).filter(m => m.captured);
            if(legalCaps.length === 1) {
                return { move: legalCaps[0], fen: ctx.fen, scope: ctx.scope, raw: legalCaps[0].san };
            }
        }
    }
    return null;
}

// Checks if playing `move` clears a slider ray for a friendly Q/R/B behind `move.from` (Discovered Attack / Check!).
function detectDiscoveredAttack(beforeBoard, afterBoard, move, me) {
    const opp = other(move.color);
    const [fx, fy] = fr(move.from);
    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    for(const [dx, dy] of dirs) {
        // Look backward from move.from for a friendly slider pointing along (dx, dy).
        let slider = null;
        for(let x = fx - dx, y = fy - dy; x >= 0 && x < 8 && y >= 0 && y < 8; x -= dx, y -= dy) {
            const s = sq(x, y), p = afterBoard.get(s);
            if(!p) continue;
            if(p.color === move.color) {
                const isDiag = dx !== 0 && dy !== 0;
                const ok = p.type === 'q' || (isDiag && p.type === 'b') || (!isDiag && p.type === 'r');
                if(ok) slider = { sq: s, type: p.type };
            }
            break;
        }
        if(!slider) continue;
        // Look forward from move.from for an enemy target now exposed along (dx, dy)!
        for(let x = fx + dx, y = fy + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const s = sq(x, y), p = afterBoard.get(s);
            if(!p) continue;
            if(p.color === opp && (p.type === 'k' || VALUE[p.type] >= 3)) {
                // Verify it wasn't already attacked by this slider before move.from vacated!
                if(!attacksFrom(beforeBoard, slider.sq).includes(s)) {
                    return {
                        sliderSq: slider.sq,
                        sliderType: slider.type,
                        targetSq: s,
                        targetType: p.type,
                        isCheck: p.type === 'k'
                    };
                }
            }
            break;
        }
    }
    return null;
}

// Finds high-value / undefended enemy targets attacked by the moved piece on its new square (Fork / Double Attack).
function detectForkTargets(afterBoard, move) {
    const opp = other(move.color);
    const hits = [];
    for(const t of attacksFrom(afterBoard, move.to)) {
        const p = afterBoard.get(t);
        if(!p || p.color !== opp) continue;
        const { real } = effectiveDefenders(afterBoard.fen(), t, opp);
        const valuable = p.type === 'k' || VALUE[p.type] > VALUE[move.piece] || (VALUE[p.type] >= 3 && real.length === 0);
        if(valuable) hits.push({ sq: t, type: p.type, undefended: real.length === 0 });
    }
    return hits.sort((a, b) => (b.type === 'k' ? 100 : VALUE[b.type]) - (a.type === 'k' ? 100 : VALUE[a.type]));
}

/**
 * Builds a complete 4-level deterministic Why-Ladder for any target move (or the position's top engine move).
 * Each level adds GENUINELY NEW insight and gets progressively simpler & deeper:
 *   Level 1: Direct Coach Headline (concrete move + immediate punchline)
 *   Level 2: Board Mechanics (step-by-step piece geometry — what changed on the board)
 *   Level 3: Counterfactual & Material Math ("Why can't they just take / run?" — accept vs decline + point count)
 *   Level 4: 0-400 Elo Everyday Analogy + Reusable Golden Rule (zero chess jargon)
 */
export function buildWhyLadder({
    fen,
    beforeFen = '',
    playerColor = 'w',
    targetMove = null,
    bestMoves = [],
    refutation = [],
    evalCp = null,
    isBrilliant = false
} = {}) {
    if(!fen) return null;
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    let board;
    try { board = new Chess(fen); } catch { return null; }

    // Resolve the focus move: explicit targetMove > bestMoves[0] > top blueprint move.
    let focusFen = fen;
    let focusMove = null;
    if(targetMove && targetMove.move) {
        focusMove = targetMove.move;
        focusFen = targetMove.fen || fen;
    } else if(bestMoves?.length) {
        const step = playUci(fen, bestMoves[0]);
        if(step) focusMove = step.move;
    }

    const blueprint = directCoaching({ fen: focusFen, beforeFen, playerColor: me, bestMoves });
    const bp = binPropWitnesses({ fen: focusFen, beforeFen, playerColor: me, bestMoves });

    if(!focusMove) {
        // Pure positional / no-move fallback ladder from Coaching Director + BinProp.
        const p = blueprint?.primary;
        const seed = p ? stripDot(p.seed) : 'your pieces need clearer central jobs';
        const rule = p ? stripDot(p.principle) : 'bring your least active piece into the game before forcing tactics';
        return {
            moveSan: '',
            motif: p?.motif || 'POSITIONAL',
            levels: {
                1: `${cap(seed)}. ${cap(rule)}.`,
                2: `Look at how the pieces sit right now: ${seed}, which shapes where the next attack or break can land.`,
                3: `If you ignore that and drift passively, ${SIDE[opp]} gets free time to coordinate their pieces and take over the active squares.`,
                4: `Think of chess pieces like workers on a job site: ${rule}, so nobody is standing idle on the back row while the other side gangs up.`
            }
        };
    }

    const beforeBoard = new Chess(focusFen);
    const afterBoard = new Chess(focusFen);
    afterBoard.move(focusMove);
    const afterFen = afterBoard.fen();
    const moverColor = focusMove.color;
    const enemyColor = other(moverColor);
    const san = fmtSan(focusMove.san, moverColor);
    const moverName = NAMES[focusMove.piece];
    const see = pinAwareSee(focusFen, focusMove.from, focusMove.to);
    const pvFrames = replayPv(focusFen, bestMoves, 4);
    const matchesBest = Boolean(bestMoves?.[0] && (focusMove.from + focusMove.to + (focusMove.promotion || '')).startsWith(bestMoves[0].slice(0, 4)));

    // Analyze opponent replies after focusMove (Accept vs Safe Decline — NEVER suggest a queen-hanging decline like ...Rb8!)
    const oppReplies = afterBoard.moves({ verbose: true });
    const oppTakesBack = oppReplies
        .filter(m => m.to === focusMove.to && m.captured)
        .sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
    const oppTakeMove = oppTakesBack[0] || null;
    const isForcedSingleReply = oppReplies.length === 1;
    const safeNonTakes = oppReplies.filter(m => {
        if(m.to === focusMove.to) return false;
        const sim = new Chess(afterFen);
        sim.move(m);
        // Reject any "decline" move that immediately leaves opponent's queen or rook hanging for free!
        const nextCaps = sim.moves({ verbose: true }).filter(nm => nm.captured && VALUE[nm.captured] >= 5 && pinAwareSee(sim.fen(), nm.from, nm.to) >= 4);
        return nextCaps.length === 0;
    });
    const oppNonTake = safeNonTakes.find(m => m.piece === 'k')
        || safeNonTakes.find(m => m.piece === 'q')
        || safeNonTakes[0]
        || oppReplies.find(m => m.to !== focusMove.to && m.piece === 'k')
        || null;

    // Check what mover can do IF opponent takes back!
    let punishIfTaken = null;
    if(oppTakeMove) {
        const afterTake = new Chess(afterFen);
        afterTake.move(oppTakeMove);
        // Prefer PV ply 2 if PV ply 1 matches oppTakeMove!
        if(pvFrames.length >= 3 && pvFrames[1].move.to === focusMove.to) {
            punishIfTaken = pvFrames[2].move;
        } else {
            // Look for immediate checkmate, check-fork, or winning capture after recapture!
            const ourReplies = afterTake.moves({ verbose: true });
            const mateReply = ourReplies.find(m => { const c = new Chess(afterTake.fen()); c.move(m); return c.in_checkmate(); });
            const winCap = ourReplies
                .filter(m => m.captured)
                .map(m => ({ m, s: pinAwareSee(afterTake.fen(), m.from, m.to) }))
                .sort((a, b) => b.s - a.s)[0];
            const checkReply = ourReplies.find(m => {
                const c = new Chess(afterTake.fen()); c.move(m);
                return c.in_check() && pinAwareSee(afterTake.fen(), m.from, m.to) >= 0;
            });
            punishIfTaken = mateReply || (winCap && winCap.s >= 2 ? winCap.m : null) || checkReply || null;
        }
    }

    const disc = detectDiscoveredAttack(beforeBoard, afterBoard, focusMove, me);
    const forks = detectForkTargets(afterBoard, focusMove);
    const pindef = (bp.pindefs || []).find(p => p.moveUci.startsWith(focusMove.from + focusMove.to));
    const isMate = afterBoard.in_checkmate();
    const isCheck = afterBoard.in_check() && !isMate;
    const isCastle = /[kq]/.test(focusMove.flags || '');
    const isSacrifice = see <= -2 && (isBrilliant || matchesBest || isCheck || Boolean(punishIfTaken) || Boolean(disc));

    // Check 2-move or 3-move FORCED CHECKMATE sequences in PV (Smothered Mate, Boden's, Opera, Anastasia's, Stafford, Back-Rank!)
    const pvMate2 = pvFrames.length >= 3 && pvFrames[2].after.in_checkmate() && (pvFrames[0].move.from + pvFrames[0].move.to === focusMove.from + focusMove.to);
    const pvMate3 = !pvMate2 && pvFrames.length >= 5 && pvFrames[4].after.in_checkmate() && (pvFrames[0].move.from + pvFrames[0].move.to === focusMove.from + focusMove.to);
    // Also detect Legal's-Mate-style Queen Bait (focusMove leaves our queen capturable, yet if opponent takes it, we mate in 2!).
    let queenBaitMate = null;
    if(!isMate && !pvMate2) {
        const myQSq = allSquares().find(s => afterBoard.get(s)?.type === 'q' && afterBoard.get(s).color === moverColor);
        const oppTakesQ = myQSq ? oppReplies.find(m => m.to === myQSq && m.captured === 'q') : null;
        if(oppTakesQ) {
            const simAfterQ = new Chess(afterFen);
            simAfterQ.move(oppTakesQ);
            for(const chk of simAfterQ.moves({ verbose: true })) {
                const s1 = new Chess(simAfterQ.fen()); s1.move(chk);
                if(!s1.in_check()) continue;
                const oppEsc = s1.moves({ verbose: true });
                if(oppEsc.length > 0 && oppEsc.length <= 2 && oppEsc.every(esc => {
                    const s2 = new Chess(s1.fen()); s2.move(esc);
                    return s2.moves({ verbose: true }).some(m2 => { const s3 = new Chess(s2.fen()); s3.move(m2); return s3.in_checkmate(); });
                })) {
                    const s2 = new Chess(s1.fen()); s2.move(oppEsc[0]);
                    const mateMove = s2.moves({ verbose: true }).find(m2 => { const s3 = new Chess(s2.fen()); s3.move(m2); return s3.in_checkmate(); });
                    queenBaitMate = { oppTakesQ, chk, esc: oppEsc[0], mateMove };
                    break;
                }
            }
        }
    }

    // Detect immediate mate-in-1 threat created by a quiet move ONLY when position is genuinely crushing (evalCp >= 450 or forced)!
    let mateThreatIn1 = null;
    if(!isMate && !pvMate2 && !afterBoard.in_check() && (!Number.isFinite(evalCp) || evalCp >= 450)) {
        try {
            const nullFen = withTurn(afterFen, moverColor);
            const nb = new Chess(nullFen);
            const m1 = nb.moves({ verbose: true }).find(nm => { const c = new Chess(nullFen); c.move(nm); return c.in_checkmate(); });
            if(m1) {
                // Ensure opponent has no trivial development/capture defense if evalCp isn't high
                const oppCanStop = oppReplies.some(rm => {
                    const c = new Chess(afterFen); c.move(rm);
                    const n2 = withTurn(c.fen(), moverColor);
                    try { const b2 = new Chess(n2); return !b2.moves({ verbose: true }).some(nm2 => { const c2 = new Chess(n2); c2.move(nm2); return c2.in_checkmate(); }); }
                    catch { return true; }
                });
                if(!oppCanStop || (Number.isFinite(evalCp) && evalCp >= 600)) mateThreatIn1 = m1;
            }
        } catch {}
    }

    // Detect recapture avoiding doubled pawns (e.g. Qxf3 instead of gxf3!).
    let avoidsDoubledRecap = false;
    if(focusMove.captured && focusMove.piece !== 'p') {
        const pawnRecaps = beforeBoard.moves({ verbose: true }).filter(m => m.to === focusMove.to && m.piece === 'p' && m.captured);
        if(pawnRecaps.length) {
            const simP = new Chess(focusFen); simP.move(pawnRecaps[0]);
            const filePawns = allSquares().filter(s => s[0] === focusMove.to[0] && simP.get(s)?.type === 'p' && simP.get(s).color === moverColor);
            if(filePawns.length >= 2) avoidsDoubledRecap = true;
        }
    }

    // Detect classic positional/endgame motifs for quiet non-capturing moves (Outpost, Rook on 7th, Lucena, Philidor)!
    const myRank = (sqStr, col) => col === 'w' ? Number(sqStr[1]) : 9 - Number(sqStr[1]);
    const isKnightOutpost = focusMove.piece === 'n' && !focusMove.captured && myRank(focusMove.to, moverColor) >= 5 && myRank(focusMove.to, moverColor) <= 6
        && (() => {
            const [tx, ty] = fr(focusMove.to);
            // Check if any enemy pawn on adjacent files can still advance to attack focusMove.to!
            for(const df of [-1, 1]) {
                const fx = tx + df;
                if(fx < 0 || fx > 7) continue;
                for(let r = (enemyColor === 'w' ? 1 : 6); enemyColor === 'w' ? r < ty : r > ty; r += (enemyColor === 'w' ? 1 : -1)) {
                    const p = afterBoard.get(sq(fx, r));
                    if(p && p.color === enemyColor && p.type === 'p') return false;
                }
            }
            return true;
        })();
    const isRook7th = focusMove.piece === 'r' && !focusMove.captured && myRank(focusMove.to, moverColor) === 7;
    const myKingSqNow = allSquares().find(s => beforeBoard.get(s)?.type === 'k' && beforeBoard.get(s).color === moverColor);
    const promoRankStr = moverColor === 'w' ? '8' : '1';
    const seventhRankStr = moverColor === 'w' ? '7' : '2';
    const blockedPassed7th = allSquares().find(s => s[1] === seventhRankStr && beforeBoard.get(s)?.type === 'p' && beforeBoard.get(s).color === moverColor && myKingSqNow === (s[0] + promoRankStr));
    const oppSeventhRankStr = moverColor === 'w' ? '3' : '6';
    const oppAdvancedPasser = allSquares().find(s => (s[1] === oppSeventhRankStr || s[1] === (moverColor === 'w' ? '2' : '7')) && beforeBoard.get(s)?.type === 'p' && beforeBoard.get(s).color === enemyColor);
    const isPhilidorCheck = focusMove.piece === 'r' && isCheck && Boolean(oppAdvancedPasser) && (myRank(focusMove.to, moverColor) === 1 || myRank(focusMove.to, moverColor) === 8);

    // --- Build the 4 Distinct, Escalating Explanation Levels ---
    let motif = 'CONCRETE_MOVE';
    let l1 = '', l2 = '', l3 = '', l4 = '';

    if(isMate) {
        motif = 'FORCED_MATE';
        const guards = attackersOf(afterBoard, focusMove.to, moverColor).filter(s => s !== focusMove.to);
        const guardText = guards.length
            ? `${ownerOf(moverColor, me)} ${NAMES[afterBoard.get(guards[0]).type]} on ${guards[0]} guards ${focusMove.to}`
            : `${ownerOf(enemyColor, me)} king cannot capture ${ownerOf(moverColor, me)} ${moverName}`;
        l1 = `${san} is checkmate on the spot, leaving ${ownerOf(enemyColor, me)} king with zero escape squares.`;
        l2 = `Moving your ${moverName} from ${focusMove.from} to ${focusMove.to} attacks ${ownerOf(enemyColor, me)} king directly, and ${guardText} while every neighboring square is covered or blocked.`;
        l3 = `${SIDE[enemyColor]} has zero legal answers: they cannot take on ${focusMove.to}, cannot step the king away, and cannot put any piece in the way.`;
        l4 = `Think of it like locking the last door in a small room: the king is under direct fire with nowhere to hide and nobody allowed to knock the attacker off ${focusMove.to}.`;
    } else if(pvMate2) {
        motif = 'FORCED_MATE_IN_2';
        const m1 = pvFrames[1].move, m2 = pvFrames[2].move;
        const san1 = fmtSan(m1.san, enemyColor), san2 = fmtSan(m2.san, moverColor);
        const isSmothered = m2.piece === 'n' && m1.to === focusMove.to && !m1.san.startsWith('K');
        const guardsOnTo = attackersOf(afterBoard, focusMove.to, moverColor).filter(s => s !== focusMove.to);
        const guardPhrase = guardsOnTo.length
            ? `their king cannot take because ${ownerOf(moverColor, me)} ${NAMES[afterBoard.get(guardsOnTo[0]).type]} on ${guardsOnTo[0]} guards ${focusMove.to}`
            : `their king cannot capture on ${focusMove.to}`;
        const mechanism = isSmothered
            ? `forces ${SIDE[enemyColor]} to capture with ${san1} (${guardPhrase}), which clogs their king's last escape square so ${san2} is smothered checkmate`
            : `forces ${san1}, clearing the way for ${san2} checkmate on the very next move`;
        const isTrueSac = see < 0;
        l1 = `${san} ${mechanism}.`;
        l2 = isSmothered
            ? `Because ${san} checks ${ownerOf(enemyColor, me)} king and ${guardPhrase}, ${SIDE[enemyColor]} is forced to capture with ${san1}. That blocks their king's own escape square so ${san2} delivers smothered checkmate.`
            : `Because ${san} puts ${ownerOf(enemyColor, me)} king in check, ${SIDE[enemyColor]} is forced to answer with ${san1}. That drives their pieces straight into ${san2} checkmate with zero escape squares left.`;
        l3 = `${SIDE[enemyColor]} has zero other ways out: ${san1} is forced, and right after ${san1} your ${NAMES[m2.piece]} delivers ${san2} checkmate immediately${isTrueSac ? ' — even though you sacrifice material on move 1, checkmate ends the game on the spot' : ''}.`;
        l4 = isSmothered
            ? `Picture locking the king inside his own closet: ${san} makes their own piece block the king's last exit, and your knight jumps over the wall with ${san2} to end the game.`
            : (isTrueSac
                ? `Think of it like a two-step trapdoor: you sacrifice material on move 1 on purpose because ${SIDE[enemyColor]} is forced to step straight into checkmate on move 2 (${san2}).`
                : `Think of it like a two-step trapdoor: ${san} forces ${SIDE[enemyColor]}'s king into ${san1}, where ${san2} delivers checkmate on the very next move with nowhere left to run.`);
    } else if(queenBaitMate) {
        motif = 'QUEEN_BAIT_MATE';
        const qTake = fmtSan(queenBaitMate.oppTakesQ.san, enemyColor);
        const chkS = fmtSan(queenBaitMate.chk.san, moverColor);
        const escS = fmtSan(queenBaitMate.esc.san, enemyColor);
        const mateS = fmtSan(queenBaitMate.mateMove.san, moverColor);
        l1 = `${san} sets a classic mate trap: it leaves your queen on offer, because if they get greedy with ${qTake}, ${chkS} followed by ${mateS} is checkmate!`;
        l2 = `Moving your ${moverName} to ${focusMove.to} looks like it drops your queen, yet if ${SIDE[enemyColor]} takes with ${qTake}, your pieces swarm their uncastled king via ${chkS} ${escS} ${mateS}.`;
        l3 = `Compare both choices: if they grab the queen (${qTake}), they get checkmated in two moves (${chkS}, ${escS}, ${mateS}). If they decline the queen and take your ${moverName} or retreat instead, you keep your extra pawn and a great attack.`;
        l4 = `It is the classic poisoned-bait trick: the queen looks free like cheese in a mousetrap, but grabbing it lets your minor pieces corner their king for instant checkmate.`;
    } else if(pindef) {
        motif = 'PINDEF';
        const refOpp = pindef.refutationOppSan || `taking on ${pindef.target}`;
        const refMine = pindef.refutationMineSan || `capturing ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind}`;
        const behindDefended = effectiveDefenders(focusFen, pindef.behind, enemyColor).real.length > 0;
        const tradeText = behindDefended
            ? `winning ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind} for your ${NAMES[pindef.pinnerType]} — a big material win`
            : `winning ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind} (${VALUE[pindef.behindType]} points) cleanly`;
        l1 = `${san} captures ${ownerOf(enemyColor, me)} ${NAMES[pindef.targetType]} on ${pindef.target} safely, because ${ownerOf(enemyColor, me)} ${NAMES[pindef.pinnedDefenderType]} on ${pindef.pinnedDefender} is pinned to ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind} by your ${NAMES[pindef.pinnerType]} on ${pindef.pinner}.`;
        l2 = `Your ${NAMES[pindef.pinnerType]} on ${pindef.pinner} aims straight through ${ownerOf(enemyColor, me)} ${NAMES[pindef.pinnedDefenderType]} on ${pindef.pinnedDefender} at ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind}, so ${pindef.pinnedDefender} cannot move to recapture on ${pindef.target}.`;
        l3 = `If ${SIDE[enemyColor]} tries to recapture on ${pindef.target} with ${refOpp}, ${refMine} responds immediately, ${tradeText}. If they do not recapture, you simply keep the free ${NAMES[pindef.targetType]} on ${pindef.target}.`;
        l4 = `Their ${NAMES[pindef.pinnedDefenderType]} on ${pindef.pinnedDefender} is glued in front of ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind} like a shield: the second it steps sideways to capture your ${moverName} on ${pindef.target}, your ${NAMES[pindef.pinnerType]} on ${pindef.pinner} takes ${ownerOf(enemyColor, me)} ${NAMES[pindef.behindType]} on ${pindef.behind}.`;
    } else if(disc) {
        motif = 'DISCOVERED_ATTACK';
        // Check if mover ALSO attacks a high-value enemy piece (e.g. Petroff Nc6+ discovers Re1 check on Ke8 while Nc6 hits Qd8!).
        const moverBigHit = attacksFrom(afterBoard, focusMove.to)
            .map(s => ({ sq: s, p: afterBoard.get(s) }))
            .filter(x => x.p && x.p.color === enemyColor && VALUE[x.p.type] >= 5)
            .sort((a, b) => VALUE[b.p.type] - VALUE[a.p.type])[0] || null;
        if(disc.isCheck && moverBigHit) {
            const winSan = `${moverColor === 'b' ? '...' : ''}${focusMove.piece === 'p' ? focusMove.to[0] : focusMove.piece.toUpperCase()}x${moverBigHit.sq}`;
            l1 = `${san} is a discovered check: moving your ${moverName} off ${focusMove.from} reveals check from your ${NAMES[disc.sliderType]} on ${disc.sliderSq} to ${ownerOf(enemyColor, me)} king on ${disc.targetSq}, while your ${moverName} on ${focusMove.to} attacks ${ownerOf(enemyColor, me)} ${NAMES[moverBigHit.p.type]} on ${moverBigHit.sq}!`;
            l2 = `Because your ${NAMES[disc.sliderType]} on ${disc.sliderSq} now puts ${ownerOf(enemyColor, me)} king on ${disc.targetSq} in check, ${SIDE[enemyColor]} has no time to move ${ownerOf(enemyColor, me)} ${NAMES[moverBigHit.p.type]} on ${moverBigHit.sq} away from your ${moverName} on ${focusMove.to}.`;
            l3 = `${SIDE[enemyColor]} must spend their turn answering the check on ${disc.targetSq}, and on the very next move your ${moverName} on ${focusMove.to} captures ${ownerOf(enemyColor, me)} ${NAMES[moverBigHit.p.type]} on ${moverBigHit.sq} (${VALUE[moverBigHit.p.type]} points vs your ${moverName}'s ${VALUE[focusMove.piece]}).`;
            l4 = `It is a two-punch ambush: moving your ${moverName} to ${focusMove.to} uncovers a direct check on ${ownerOf(enemyColor, me)} king on ${disc.targetSq}, freezing ${SIDE[enemyColor]} so your ${moverName} wins ${ownerOf(enemyColor, me)} ${NAMES[moverBigHit.p.type]} on ${moverBigHit.sq} next move.`;
        } else {
            const followCap = pvFrames.length >= 3 && pvFrames[2].move.to === disc.targetSq ? fmtSan(pvFrames[2].move.san, moverColor) : '';
            const oppMust = isCheck ? `with check, forcing ${SIDE[enemyColor]} to respond to the check` : `while also creating a threat on ${focusMove.to}`;
            l1 = `${san} unleashes a discovered ${disc.isCheck ? 'check' : 'attack'}: clearing ${focusMove.from} ${oppMust} exposes ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq} to ${ownerOf(moverColor, me)} ${NAMES[disc.sliderType]} on ${disc.sliderSq}${followCap ? `, winning it with ${followCap}` : ''}.`;
            l2 = `Before ${san}, your ${moverName} on ${focusMove.from} was blocking your ${NAMES[disc.sliderType]} on ${disc.sliderSq}. Stepping to ${focusMove.to} ${isCheck ? 'gives check right away' : `attacks ${focusMove.to}`} AND opens a clear line straight at ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq}.`;
            l3 = `${SIDE[enemyColor]} only gets one move per turn: ${isCheck ? `they must respond to the check${oppTakeMove ? ` (like ${fmtSan(oppTakeMove.san, enemyColor)})` : ''}, and then ${followCap || `your ${NAMES[disc.sliderType]}`} captures ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq} (${VALUE[disc.targetType]} points vs your ${moverName}'s ${VALUE[focusMove.piece]})` : `they cannot save ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq} and answer ${san} at the same time`}.`;
            l4 = `Your ${moverName} on ${focusMove.from} was a curtain hiding your ${NAMES[disc.sliderType]} on ${disc.sliderSq}: pulling it aside${isCheck ? ' with check' : ''} reveals the ${NAMES[disc.sliderType]} already aimed straight at ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq}.`;
        }
    } else if(isSacrifice) {
        motif = 'BRILLIANT_SACRIFICE';
        const capText = focusMove.captured ? `takes ${ownerOf(enemyColor, me)} ${NAMES[focusMove.captured]} on ${focusMove.to}` : `jumps straight onto ${focusMove.to}`;
        const takeSan = oppTakeMove ? fmtSan(oppTakeMove.san, enemyColor) : `taking the ${moverName}`;
        const punishSan = punishIfTaken ? fmtSan(punishIfTaken.san, moverColor) : '';
        const pvFollow = pvFrames.length >= 3 ? `${fmtSan(pvFrames[1].move.san, enemyColor)} ${fmtSan(pvFrames[2].move.san, moverColor)}` : '';
        // Check if focusMove ALSO forks two major pieces (e.g. Fried Liver Nxf7 forks Qd8 & Rh8!).
        const sacFork = forks.length >= 2 ? ` and forks ${ownerOf(enemyColor, me)} ${NAMES[forks[0].type]} on ${forks[0].sq} and ${ownerOf(enemyColor, me)} ${NAMES[forks[1].type]} on ${forks[1].sq}` : '';
        l1 = `${san} is a sacrifice that ${capText}${isCheck ? ' with check' : ''}${sacFork}${punishSan ? `, setting up ${punishSan}` : ''}.`;
        l2 = `Even though your ${moverName} (${VALUE[focusMove.piece]} points) can be captured on ${focusMove.to}, ${sacFork ? `it hits both ${ownerOf(enemyColor, me)} ${NAMES[forks[0].type]} on ${forks[0].sq} and ${NAMES[forks[1].type]} on ${forks[1].sq} at once` : `it drags ${ownerOf(enemyColor, me)} king into the open${isCheck ? ' with check' : ''}`}${punishSan ? ` so ${punishSan} hits immediately next` : ''}.`;
        const declineText = isForcedSingleReply
            ? `${SIDE[enemyColor]} has zero other legal moves besides ${takeSan}.`
            : (sacFork
                ? `If they do NOT take your ${moverName} on ${focusMove.to}, you simply win ${ownerOf(enemyColor, me)} ${NAMES[forks[0].type]} on ${forks[0].sq} or ${NAMES[forks[1].type]} on ${forks[1].sq} next move.`
                : `If they decline${oppNonTake ? ` with ${fmtSan(oppNonTake.san, enemyColor)}` : ' and retreat'}, you keep the extra ${focusMove.captured ? NAMES[focusMove.captured] : 'attack'} and their king stays exposed.`);
        l3 = `If ${SIDE[enemyColor]} accepts with ${takeSan}, ${punishSan ? `${punishSan} hits right back${punishIfTaken?.captured ? ` winning ${ownerOf(enemyColor, me)} ${NAMES[punishIfTaken.captured]} on ${punishIfTaken.to}` : ' with a strong king attack'}` : (pvFollow ? `the follow-up ${pvFollow} breaks through` : 'their king gets dragged into the open')}. ${declineText}`;
        l4 = `You give up your ${moverName} on ${focusMove.to} on purpose to rip away ${ownerOf(enemyColor, me)} king's shield${sacFork ? ` while threatening ${forks[0].sq} and ${forks[1].sq}` : ''}: if they take it, ${punishSan ? `${punishSan} immediately attacks` : 'your pieces swarm'} their exposed king.`;
    } else if(avoidsDoubledRecap) {
        motif = 'CLEAN_RECAPTURE_STRUCTURE';
        l1 = `${san} recaptures ${ownerOf(enemyColor, me)} ${NAMES[focusMove.captured]} on ${focusMove.to} cleanly with your ${moverName}, keeping your kingside pawns intact instead of doubling them.`;
        l2 = `If you recaptured with a pawn instead of ${san}, you would split and double your pawns in front of your king on the ${focusMove.to[0]}-file; ${san} keeps a healthy pawn wall AND develops your ${moverName}.`;
        l3 = `Taking with a pawn leaves permanent doubled pawns and holes around your king for the rest of the game, whereas ${san} wins the exact same piece back while keeping your structure solid.`;
        l4 = `Both captures take the same piece on ${focusMove.to}, so pick the one (${san}) that keeps your pawn shield neat and unbroken instead of tearing a hole in front of your king.`;
    } else if(mateThreatIn1) {
        motif = 'MATE_THREAT_SETUP';
        const m1San = fmtSan(mateThreatIn1.san, moverColor);
        l1 = `${san} sets up a deadly checkmate threat on the very next move with ${m1San}!`;
        l2 = `From ${focusMove.to}, your ${moverName} teams up with your other pieces to aim straight at ${mateThreatIn1.to}, threatening ${m1San} checkmate right away.`;
        l3 = `${SIDE[enemyColor]} has to drop everything to stop ${m1San} checkmate — if they ignore it, ${m1San} ends the game immediately on the next move.`;
        l4 = `Playing ${san} aims a direct checkmate threat (${m1San}) straight at ${ownerOf(enemyColor, me)} king so ${SIDE[enemyColor]} is completely tied down trying to survive.`;
    } else if(disc) {
        motif = 'DISCOVERED_ATTACK';
        l1 = `${san} unleashes a discovered ${disc.isCheck ? 'check' : 'attack'} by clearing ${focusMove.from} for ${ownerOf(moverColor, me)} ${NAMES[disc.sliderType]} on ${disc.sliderSq} aimed at ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq}.`;
        l2 = `Before ${san}, your own ${moverName} on ${focusMove.from} was blocking ${ownerOf(moverColor, me)} ${NAMES[disc.sliderType]} on ${disc.sliderSq}. Stepping to ${focusMove.to} opens that line immediately while your ${moverName} also goes to work on ${focusMove.to}.`;
        l3 = `Because ${SIDE[enemyColor]} only gets one move per turn, they cannot save ${ownerOf(enemyColor, me)} ${NAMES[disc.targetType]} on ${disc.targetSq} and answer what your ${moverName} does on ${focusMove.to} at the same time.`;
        l4 = `It is like a sniper hiding behind a curtain: your ${moverName} was the curtain, and pulling it aside reveals the ${NAMES[disc.sliderType]} already locked onto ${disc.targetSq}.`;
    } else if(forks.length >= 2) {
        motif = 'FORK';
        const t1 = forks[0], t2 = forks[1];
        const evasion = isCheck ? checkEvasionFact(focusFen, focusMove.from + focusMove.to, me) : '';
        l1 = `${san} forks ${ownerOf(enemyColor, me)} ${NAMES[t1.type]} on ${t1.sq} and ${ownerOf(enemyColor, me)} ${NAMES[t2.type]} on ${t2.sq} at the same time.`;
        l2 = `From ${focusMove.to}, your ${moverName} reaches both ${t1.sq} and ${t2.sq} in one jump${evasion ? `. ${evasion}` : ''}.`;
        l3 = `${SIDE[enemyColor]} only gets one move per turn, so if they rescue ${ownerOf(enemyColor, me)} ${NAMES[t1.type]} on ${t1.sq}, your ${moverName} simply grabs ${ownerOf(enemyColor, me)} ${NAMES[t2.type]} on ${t2.sq} (${VALUE[t2.type]} points).`;
        l4 = `A fork is just threatening two things at once when the other player only has one hand: they save the bigger piece, and you walk off with the other one.`;
    } else if(blueprint?.primary && ['SKEWER', 'DEFLECT', 'REMOVE_DEF', 'ZWISCHENZUG'].includes(blueprint.primary.motif)) {
        motif = blueprint.primary.motif;
        const p = blueprint.primary;
        l1 = `${cap(stripDot(p.action))}, because ${stripDot(p.proof)}.`;
        l2 = `${cap(stripDot(p.seed))}, so ${san} hits the exact weak link holding their setup together.`;
        l3 = `If they try to hold everything together${pvFrames[1] ? ` with ${fmtSan(pvFrames[1].move.san, enemyColor)}` : ''}, ${pvFrames[2] ? `${fmtSan(pvFrames[2].move.san, moverColor)} finishes the job` : stripDot(p.proof)}. If they back off instead, they still drop material or control.`;
        l4 = `Everyday rule: ${stripDot(p.principle)}. One piece cannot guard two jobs at once.`;
    } else if(focusMove.captured && see >= 1) {
        motif = 'WINNING_CAPTURE';
        const capVal = VALUE[focusMove.captured];
        const { real } = effectiveDefenders(focusFen, focusMove.to, enemyColor);
        const defText = real.length ? `defended only by ${andList(real.slice(0, 2).map(s => `${ownerOf(enemyColor, me)} ${NAMES[beforeBoard.get(s).type]} on ${s}`))}` : 'completely undefended';
        l1 = `${san} cleanly wins ${ownerOf(enemyColor, me)} ${NAMES[focusMove.captured]} on ${focusMove.to}${isCheck ? ' with check' : ''} (${defText}).`;
        l2 = real.length === 0
            ? `Your ${moverName} on ${focusMove.from} captures ${ownerOf(enemyColor, me)} ${NAMES[focusMove.captured]} on ${focusMove.to} with zero enemy pieces defending that square${isCheck ? ' while also checking their king' : ''}.`
            : `Your ${moverName} captures on ${focusMove.to} from ${focusMove.from}, and your attackers outnumber their real defenders on that square.`;
        l3 = real.length === 0
            ? `${SIDE[enemyColor]} has zero pieces guarding ${focusMove.to}, so they cannot recapture your ${moverName} at all — you simply walk off with a free ${capVal}-point ${NAMES[focusMove.captured]}!`
            : `Count the points: ${ownerOf(enemyColor, me)} ${NAMES[focusMove.captured]} is worth ${capVal} point${capVal === 1 ? '' : 's'}, and after any recaptures on ${focusMove.to} you still come out ahead by +${see} point${see === 1 ? '' : 's'}.`;
        l4 = real.length === 0
            ? `When the other side leaves a ${NAMES[focusMove.captured]} sitting on ${focusMove.to} with nobody guarding it, ${san} scoops up a completely free piece right off the board.`
            : `If you put more attackers on ${focusMove.to} than they have real defenders, you come out ahead in the trade every time.`;
    } else if(focusMove.captured && see === 0) {
        // Equal-SEE tactical capture (e.g. Opera Game Rxd7! Rxd7 Rd1 pinning the recapturing rook!).
        motif = 'TACTICAL_CAPTURE';
        const capName = NAMES[focusMove.captured];
        const recapSan = oppTakeMove ? fmtSan(oppTakeMove.san, enemyColor) : `recapturing on ${focusMove.to}`;
        const followPv = pvFrames.length >= 3 ? fmtSan(pvFrames[2].move.san, moverColor) : '';
        const newHits = attacksFrom(afterBoard, focusMove.to)
            .filter(s => afterBoard.get(s)?.color === enemyColor && VALUE[afterBoard.get(s).type] >= 3)
            .slice(0, 2);
        const hitStr = newHits.length ? `pressuring ${andList(newHits.map(s => `${ownerOf(enemyColor, me)} ${NAMES[afterBoard.get(s).type]} on ${s}`))}` : `ripping open lines around ${focusMove.to}`;
        l1 = `${san} removes ${ownerOf(enemyColor, me)} ${capName} on ${focusMove.to}, ${hitStr}${followPv ? ` and setting up ${followPv}` : ''}.`;
        l2 = `Your ${moverName} crashes into ${focusMove.to} to clear out their defender and ${hitStr}. Even if they take back with ${recapSan}, their piece gets dragged into a vulnerable spot${followPv ? ` right into ${followPv}` : ''}.`;
        l3 = `Compare both choices: if ${SIDE[enemyColor]} recaptures with ${recapSan}, ${followPv ? `${followPv} reloads the attack immediately and keeps them completely tied down` : 'they stay pinned and overloaded on that line'}. If they skip recapturing, you just won their ${capName} (${VALUE[focusMove.captured]} points) for free.`;
        l4 = `Picture knocking out the main wooden pillar holding up a roof: even if they rush another piece to ${focusMove.to} to patch the hole, your other pieces immediately swarm that exact square.`;
    } else if(isCastle) {
        motif = 'KING_SAFETY_CASTLE';
        const rookTo = (focusMove.to[0] === 'g' ? 'f' : 'd') + focusMove.from[1];
        l1 = `${san} tucks your king safely out of the center and swings your rook onto ${rookTo} in one move.`;
        l2 = `Keeping your king in the middle lets enemy rooks and queens line up on central files; castling puts a pawn wall in front of your king and activates the rook on ${rookTo}.`;
        l3 = `If you delay castling to chase a small move elsewhere, ${SIDE[enemyColor]} can open the center and attack your king before your rooks even connect.`;
        l4 = `Think of castling as putting your king inside a house and locking the door before starting a fight in the middle of the street.`;
    } else if(blockedPassed7th) {
        motif = 'LUCENA_CLEARANCE';
        l1 = `${san} drives ${ownerOf(enemyColor, me)} king away so your own king on ${myKingSqNow} can step out from in front of your passed pawn on ${blockedPassed7th} and let it promote.`;
        l2 = `Right now your king on ${myKingSqNow} is blocking your own ${blockedPassed7th} pawn from queening; ${san} forces ${ownerOf(enemyColor, me)} king back so your king has room to step aside safely.`;
        l3 = `If you don't push ${ownerOf(enemyColor, me)} king back with ${san} first, ${SIDE[enemyColor]} keeps blocking your king on ${myKingSqNow} and stops your ${blockedPassed7th} pawn from ever promoting.`;
        l4 = `Your king on ${myKingSqNow} is standing in the doorway in front of your own ${blockedPassed7th} pawn — ${san} shoves their king aside so your king can step out and let the pawn walk in to become a queen.`;
    } else if(isPhilidorCheck) {
        motif = 'PHILIDOR_DEFENSE';
        l1 = `${san} checks ${ownerOf(enemyColor, me)} king from behind so they can never hide in front of their passed pawn on ${oppAdvancedPasser} to promote it.`;
        l2 = `Moving your rook behind the pawn with ${san} gives endless checks from long range whenever ${SIDE[enemyColor]} tries to march their king forward to escort the ${oppAdvancedPasser} pawn.`;
        l3 = `If they try to walk their king toward your rook to stop the checks, they abandon their ${oppAdvancedPasser} pawn; if they stay near ${oppAdvancedPasser}, you keep checking from afar for an easy draw.`;
        l4 = `In rook endgames, putting your rook far behind their king with ${san} keeps harassing them from a safe distance so their pawn on ${oppAdvancedPasser} can never safely queen.`;
    } else if(isKnightOutpost) {
        motif = 'KNIGHT_OUTPOST';
        l1 = `${san} plants your knight on a permanent outpost on ${focusMove.to} where no enemy pawn can ever kick it away.`;
        l2 = `From ${focusMove.from}, your knight jumps into ${focusMove.to} in the heart of ${ownerOf(enemyColor, me)} camp, controlling key central squares while ${SIDE[enemyColor]} has no pawn left on adjacent files to chase it off.`;
        l3 = `Because no enemy pawn can push your knight off ${focusMove.to}, ${SIDE[enemyColor]} either has to tolerate a monster knight dominating the board or spend a valuable piece just to trade it off.`;
        l4 = `A knight outpost on ${focusMove.to} is a permanent anchor deep in enemy territory — since none of their pawns can attack ${focusMove.to}, your knight sits there all game controlling squares around them.`;
    } else if(isRook7th) {
        motif = 'ROOK_ON_7TH';
        const rank7Pawns = allSquares().filter(s => s[1] === focusMove.to[1] && afterBoard.get(s)?.color === enemyColor && afterBoard.get(s).type === 'p').slice(0, 2);
        const pawnText = rank7Pawns.length ? `pressuring their pawns on ${andList(rank7Pawns)}` : 'cutting off their king along the back rank';
        l1 = `${san} invades the seventh rank, trapping ${ownerOf(enemyColor, me)} king on the back rank and ${pawnText}.`;
        l2 = `Sliding your rook from ${focusMove.from} to ${focusMove.to} cuts off ${ownerOf(enemyColor, me)} king from stepping forward while ${pawnText} at the same time.`;
        l3 = `${SIDE[enemyColor]} has to stay completely passive defending their back rank and pawns (${rank7Pawns.join(', ') || 'on that rank'}) while your rook dominates the board from ${focusMove.to}.`;
        l4 = `Getting a rook onto the seventh rank (${focusMove.to}) traps their king in the back row and lets your rook sweep sideways across their pawns.`;
    } else if(isCheck) {
        motif = 'FORCING_CHECK';
        const oppKingSq = allSquares().find(s => afterBoard.get(s)?.type === 'k' && afterBoard.get(s).color === enemyColor) || 'their king';
        const evasion = checkEvasionFact(focusFen, focusMove.from + focusMove.to, me);
        l1 = `${san} delivers an active check to ${ownerOf(enemyColor, me)} king on ${oppKingSq}, seizing the initiative and forcing ${SIDE[enemyColor]} onto the defensive right away.`;
        l2 = `Moving your ${moverName} from ${focusMove.from} to ${focusMove.to} attacks ${ownerOf(enemyColor, me)} king on ${oppKingSq} with check, so ${SIDE[enemyColor]} has to drop their own plans and respond immediately${evasion ? `. ${evasion}` : ''}.`;
        l3 = `Because ${san} is a check, ${SIDE[enemyColor]} cannot ignore it or launch a counterattack — they must spend their turn moving their king or blocking, handing you extra time to keep pressing.`;
        l4 = `A forcing check like ${san} keeps ${SIDE[enemyColor]} reacting instead of attacking, so your ${moverName} improves to ${focusMove.to} for free while they scramble to protect their king on ${oppKingSq}.`;
    } else if((() => { const m = materialTotals(beforeBoard); return (m.counts.w.q + m.counts.w.r + m.counts.w.b + m.counts.w.n + m.counts.b.q + m.counts.b.r + m.counts.b.b + m.counts.b.n) === 0 && focusMove.piece === 'k'; })()) {
        motif = 'KING_PAWN_ENDGAME';
        const myPawn = allSquares().find(s => beforeBoard.get(s)?.color === moverColor && beforeBoard.get(s).type === 'p') || '';
        const oppKingSq = allSquares().find(s => beforeBoard.get(s)?.color === enemyColor && beforeBoard.get(s).type === 'k') || '';
        l1 = `${san} activates your king in front of ${myPawn ? `your pawn on ${myPawn}` : 'your pawns'} to take key squares away from ${ownerOf(enemyColor, me)} king${oppKingSq ? ` on ${oppKingSq}` : ''} and escort the pawn to promotion.`;
        l2 = `In king-and-pawn endgames, the king is a fighting piece: stepping to ${focusMove.to} clears the road ahead of ${myPawn ? `your ${myPawn} pawn` : 'your pawn'} and keeps ${ownerOf(enemyColor, me)} king from blockading it.`;
        l3 = `If you push the pawn too early without bringing your king forward via ${san}, ${SIDE[enemyColor]}'s king blocks the promotion path and forces a draw.`;
        l4 = `In a pawn endgame, walk your king ahead of your pawn like a snowplow — ${san} clears the squares in front so ${myPawn ? `your ${myPawn} pawn` : 'your pawn'} can march safely all the way to a new queen.`;
    } else {
        // Quiet strategic/positional move: explain what squares/targets it newly attacks, defends, or opens!
        motif = 'POSITIONAL_MOVE';
        const newHits = attacksFrom(afterBoard, focusMove.to)
            .filter(s => afterBoard.get(s)?.color === enemyColor && VALUE[afterBoard.get(s).type] >= 3)
            .slice(0, 2);
        const newSaves = attacksFrom(afterBoard, focusMove.to)
            .filter(s => afterBoard.get(s)?.color === moverColor && attackersOf(afterBoard, s, enemyColor).length > 0)
            .slice(0, 2);
        const hitStr = newHits.length ? `puts pressure on ${andList(newHits.map(s => `${ownerOf(enemyColor, me)} ${NAMES[afterBoard.get(s).type]} on ${s}`))}` : '';
        const saveStr = newSaves.length ? `reinforces ${andList(newSaves.map(s => `${ownerOf(moverColor, me)} ${NAMES[afterBoard.get(s).type]} on ${s}`))}` : '';
        const job = [hitStr, saveStr].filter(Boolean).join(' and ') || `claims more active control around ${focusMove.to}`;
        const witness = bp.witnesses?.[0];
        l1 = `${san} improves your ${moverName} to ${focusMove.to}, where it ${job}.`;
        l2 = `On ${focusMove.from}, your ${moverName} was doing less; stepping to ${focusMove.to} ${job}${witness ? `, while keeping an eye on how ${stripDot(witness.seed)}` : ''}.`;
        l3 = `Even though ${san} doesn't win a piece on the spot, skipping quiet improving moves hands ${SIDE[enemyColor]} the active squares and lets them dictate the game.`;
        l4 = `Good chess is not only captures: moving a sleepy piece to a stronger square is like moving a player off the bench onto the middle of the field so every future tactic works better.`;
    }

    return {
        moveSan: san,
        moveUci: focusMove.from + focusMove.to + (focusMove.promotion || ''),
        motif,
        see,
        isSacrifice,
        levels: { 1: l1, 2: l2, 3: l3, 4: l4 }
    };
}

/**
 * Deterministic explainer for "Why not <move>?" and "Why is <move> a blunder?".
 * Runs exact counterfactual check: checkmate allowed? hanging/SEE loss? newly undefended piece? SF8 refutation PV?
 */
export function explainWhyMoveBad({
    fen,
    askedMove,
    bestMoves = [],
    refutationPv = [],
    playerColor = 'w'
} = {}) {
    if(!fen || !askedMove?.move) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const m = askedMove.move;
    const baseFen = askedMove.fen || fen;
    const mover = m.color;
    const opp = other(mover);
    const san = fmtSan(m.san, mover);
    const bestStep = bestMoves?.[0] ? playUci(baseFen, bestMoves[0]) : null;
    const bestHint = bestStep && (bestStep.move.from + bestStep.move.to !== m.from + m.to)
        ? ` Instead, ${fmtSan(bestStep.move.san, mover)} keeps things solid.`
        : '';

    const beforeBoard = new Chess(baseFen);
    const afterBoard = new Chess(baseFen);
    afterBoard.move(m);
    const afterFen = afterBoard.fen();

    // 1. Does it allow checkmate in 1?
    const oppMoves = afterBoard.moves({ verbose: true });
    const mateReply = oppMoves.find(rm => { const c = new Chess(afterFen); c.move(rm); return c.in_checkmate(); });
    if(mateReply) {
        return `Why ${san} is bad: it allows immediate checkmate with ${fmtSan(mateReply.san, opp)}!${bestHint}`;
    }

    // 2. Did the moved piece itself step into a bad capture / lose material (pinAwareSee <= -1)?
    const see = pinAwareSee(baseFen, m.from, m.to);
    if(see <= -1) {
        const oppCapsOnTo = oppMoves
            .filter(rm => rm.to === m.to && rm.captured)
            .sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
        const refuter = oppCapsOnTo[0];
        const refText = refuter
            ? `${fmtSan(refuter.san, opp)} (${ownerOf(opp, me)} ${NAMES[refuter.piece]} from ${refuter.from})`
            : `${SIDE[opp]} simply captures on ${m.to}`;
        const lossPoints = Math.abs(see);
        return `Why ${san} is bad: it loses material (${lossPoints} point${lossPoints === 1 ? '' : 's'}) right away to ${refText}.${bestHint}`;
    }

    // 3. Did playing `m` leave ANOTHER friendly piece hanging/undefended or allow a winning enemy capture?
    const oppWinningCaps = oppMoves
        .filter(rm => rm.captured && rm.to !== m.to)
        .map(rm => ({ rm, gain: pinAwareSee(afterFen, rm.from, rm.to) }))
        .filter(x => x.gain >= 2)
        .sort((a, b) => b.gain - a.gain);
    if(oppWinningCaps.length) {
        const top = oppWinningCaps[0];
        const victim = afterBoard.get(top.rm.to);
        return `Why ${san} is bad: it leaves ${ownerOf(mover, me)} ${NAMES[victim.type]} on ${top.rm.to} vulnerable to ${fmtSan(top.rm.san, opp)}, losing material cleanly.${bestHint}`;
    }

    // 4. Did playing `m` walk into an enemy fork?
    for(const rm of oppMoves) {
        if(pinAwareSee(afterFen, rm.from, rm.to) < 0) continue;
        const sim = new Chess(afterFen);
        sim.move(rm);
        const fHits = detectForkTargets(sim, rm);
        if(fHits.length >= 2) {
            return `Why ${san} is bad: it walks right into the fork ${fmtSan(rm.san, opp)}, hitting ${ownerOf(mover, me)} ${NAMES[fHits[0].type]} on ${fHits[0].sq} and ${NAMES[fHits[1].type]} on ${fHits[1].sq} at once.${bestHint}`;
        }
    }

    // 5. Supplied SF8 refutation PV (for deeper positional/tactical blunders!).
    if(refutationPv?.length) {
        const refFrames = replayPv(afterFen, refutationPv, 2);
        if(refFrames.length) {
            const rMove = refFrames[0].move;
            const r0 = fmtSan(rMove.san, opp);
            const capNote = rMove.captured ? `, grabbing ${ownerOf(mover, me)} ${NAMES[rMove.captured]} on ${rMove.to}` : '';
            const chkNote = refFrames[0].after.in_check() ? ' with check' : '';
            const hitsMoved = !rMove.captured && attacksFrom(refFrames[0].after, rMove.to).includes(m.to)
                ? `, chasing your ${NAMES[m.piece]} on ${m.to} immediately`
                : '';
            return `Why ${san} is a bad idea: ${SIDE[opp]} answers with ${r0}${capNote}${chkNote}${hitsMoved} and takes over the attack.${bestHint}`;
        }
    }

    // 6. Missed a strong forcing tactic or weakened king/piece coordination.
    if(bestStep && bestStep.move.captured && pinAwareSee(baseFen, bestStep.move.from, bestStep.move.to) >= 1) {
        return `Why ${san} is a miss: it passes up a stronger tactical shot with ${fmtSan(bestStep.move.san, mover)} on ${bestStep.move.to}, giving ${SIDE[opp]} time to escape.`;
    }
    return `Why ${san} is weaker: it gives ${SIDE[opp]} free time to improve their pieces instead of keeping pressure on them.${bestHint}`;
}

/**
 * Explains "Material is equal, why am I winning/losing?" using verified BinProp & board structure facts.
 */
export function equalMaterialEvalWhy({ fen, playerColor = 'w', evalCp = null } = {}) {
    if(!fen) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const board = new Chess(fen);
    const mat = materialTotals(board);
    const myMat = me === 'w' ? mat.w : mat.b;
    const oppMat = me === 'w' ? mat.b : mat.w;
    const diff = myMat - oppMat;
    const bp = binPropWitnesses({ fen, playerColor: me });

    const reasons = [];
    if(diff !== 0) {
        reasons.push(diff > 0
            ? `you are already up ${diff} point${diff === 1 ? '' : 's'} of material`
            : `you are down ${Math.abs(diff)} point${Math.abs(diff) === 1 ? '' : 's'} of material`);
    } else {
        reasons.push('the piece count is dead even right now');
    }

    // Add top concrete BinProp imbalances (king safety, trapped piece, passed pawn, weak pawns, lag in development, wedge/space).
    for(const w of (bp.witnesses || []).slice(0, 2)) {
        reasons.push(stripDot(w.seed));
    }

    // Count developed minor pieces on home rank vs active squares for beginner clarity.
    const homeRank = c => c === 'w' ? '1' : '8';
    const homeMinors = c => allSquares().filter(s => s[1] === homeRank(c) && board.get(s)?.color === c && 'nb'.includes(board.get(s).type)).length;
    const myHome = homeMinors(me), oppHome = homeMinors(opp);
    if(Math.abs(myHome - oppHome) >= 2 && reasons.length < 3) {
        reasons.push(myHome < oppHome
            ? `your minor pieces are already out in the fight while ${SIDE[opp]} still has ${oppHome} sleeping on the back rank`
            : `${SIDE[opp]} has more pieces developed while ${myHome} of your minor pieces are still stuck on the back rank`);
    }

    const evalNote = Number.isFinite(evalCp)
        ? (evalCp >= 120 ? `You have a real edge here` : evalCp <= -120 ? `${SIDE[opp]} has the upper hand here` : `The position is roughly balanced`)
        : `Here is what decides the position beyond raw piece count`;
    return `Evaluation reason: ${evalNote} — ${reasons.join('; ')}.`;
}

/**
 * Deterministic advisor for "Should I trade queens / pieces here?" using classical chess pedagogy.
 */
export function tradeAdvisor({ fen, playerColor = 'w', question = '' } = {}) {
    if(!fen) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const board = new Chess(fen);
    const mat = materialTotals(board);
    const diff = (me === 'w' ? mat.w - mat.b : mat.b - mat.w);
    const wantsQueenTrade = /\bqueens?\b/i.test(question);

    if(wantsQueenTrade && (mat.counts.w.q === 0 || mat.counts.b.q === 0)) {
        return 'Direct answer: Both queens are not on the board right now, so there is no queen trade available.';
    }
    // Check FIRST if an enemy queen or major piece is literally hanging/free to capture right now (fixes club_trade_01!)
    if(board.turn() === me) {
        const freeQueenCap = board.moves({ verbose: true })
            .filter(m => m.captured === 'q' && pinAwareSee(fen, m.from, m.to) >= 7)
            .sort((a, b) => pinAwareSee(fen, b.from, b.to) - pinAwareSee(fen, a.from, a.to))[0];
        if(freeQueenCap) {
            return `Direct answer: Do not even worry about an equal trade — their queen on ${freeQueenCap.to} is completely undefended! Capture it for free right now with ${fmtSan(freeQueenCap.san, me)}.`;
        }
    }
    if(diff >= 2) {
        return `Direct answer: YES, trading ${wantsQueenTrade ? 'queens' : 'pieces'} helps you here. You are already up ${diff} points of material, and every equal trade removes ${SIDE[opp]}'s counterplay and brings a simple winning endgame closer.`;
    }
    if(diff <= -2) {
        return `Direct answer: NO, avoid equal trades here. Since you are down ${Math.abs(diff)} points of material, trading pieces only makes ${SIDE[opp]}'s extra material easier to convert — keep pieces on the board to create complications.`;
    }
    // Equal material: check king safety!
    const bp = binPropWitnesses({ fen, playerColor: me });
    const oppKingWeak = bp.snapshot?.mine?.has('SHEL') || bp.snapshot?.mine?.has('KZ');
    const myKingWeak = bp.snapshot?.theirs?.has('SHEL') || bp.snapshot?.theirs?.has('KZ');
    if(oppKingWeak && !myKingWeak) {
        return `Direct answer: Keep the ${wantsQueenTrade ? 'queens' : 'attacking pieces'} on the board! Material is close, and ${SIDE[opp]}'s king is more exposed than yours, so trading would let them off the hook.`;
    }
    if(myKingWeak && !oppKingWeak) {
        return `Direct answer: YES, trading ${wantsQueenTrade ? 'queens' : 'pieces'} is smart here. Your king is the more exposed one, so getting heavy pieces off the board shuts down their attack.`;
    }
    return `Direct answer: Only trade if it improves your structure or removes their most active piece — material is roughly equal, so trading just for the sake of trading usually helps whoever has the worse pieces.`;
}

/**
 * Explains WHY a named move in the question (e.g. "Why can't I play Bxf7+ right now?") is ILLEGAL on `fen`!
 * Checks: in check, blocked slider ray (exact blocking square & piece!), piece doesn't exist, or absolute pin.
 */
export function explainWhyMoveIllegal(question = '', fen = '', playerColor = 'w') {
    if(!fen || !question) return '';
    const q = stripRawFen(question);
    const board = new Chess(fen);
    const me = playerColor === 'b' ? 'b' : 'w';
    if(board.turn() !== me) return '';
    const matches = [...q.matchAll(SAN_TOKEN_RX)].map(m => normalizeSan(m[0])).filter(s => /^[KQRBNO]/.test(s) || /^[a-h]x[a-h][1-8]$/.test(s));
    if(!matches.length) return '';
    const legalNorms = new Set(board.moves().map(normalizeSan));
    const illegalSan = matches.find(s => !legalNorms.has(s));
    if(!illegalSan) return '';

    if(board.in_check()) {
        return `${illegalSan} is not a legal move right now because your king is in check and must clear it.`;
    }
    const pieceMatch = illegalSan.match(/^([KQRBN])([a-h])?([1-8])?x?([a-h][1-8])$/);
    if(pieceMatch) {
        const pType = pieceMatch[1].toLowerCase();
        const dest = pieceMatch[4];
        const [tx, ty] = fr(dest);
        const candidates = allSquares().filter(s => board.get(s)?.color === me && board.get(s).type === pType);
        for(const fromSq of candidates) {
            const [fx, fy] = fr(fromSq);
            const dx = Math.sign(tx - fx), dy = Math.sign(ty - fy);
            const adx = Math.abs(tx - fx), ady = Math.abs(ty - fy);
            const aligned = (pType === 'b' && adx === ady && adx > 0)
                || (pType === 'r' && ((adx === 0) !== (ady === 0)))
                || (pType === 'q' && (adx === ady || adx === 0 || ady === 0));
            if(aligned) {
                // Find the FIRST piece standing in the way on the ray!
                for(let x = fx + dx, y = fy + dy; x !== tx || y !== ty; x += dx, y += dy) {
                    const mid = sq(x, y), blocker = board.get(mid);
                    if(blocker) {
                        return `${illegalSan} is not a legal move right now because ${ownerOf(blocker.color, me)} ${NAMES[blocker.type]} on ${mid} is standing right in the way between your ${NAMES[pType]} on ${fromSq} and ${dest}.`;
                    }
                }
            }
            // Check if the piece is pinned to the king!
            const pin = relativePins(fen, me).find(p => p.pinned === fromSq && p.isAbsolute);
            if(pin) {
                return `${illegalSan} is illegal right now because your ${NAMES[pType]} on ${fromSq} is pinned to your king on ${pin.behind} by their ${NAMES[pin.pinnerType]} on ${pin.pinner}.`;
            }
        }
        return `${illegalSan} is not a legal move on this board because none of your ${NAMES[pType]}s can legally reach ${dest} right now.`;
    }
    return `${illegalSan} is not a legal move in this position.`;
}

/**
 * Builds the targeted `whyThought` string injected into `<think>...</think>` for typed questions.
 * Uses pure first-person coach inner monologue (ZERO meta-labels!) so tiny models never leak headers.
 */
export function buildWhyThought({
    fen,
    beforeFen = '',
    playerColor = 'w',
    question = '',
    bestMoves = [],
    refutation = [],
    evalCp = null,
    previousTurns = [],
    hideMoves = false
} = {}) {
    const cleanQ = stripRawFen(question).trim();
    const me = playerColor === 'b' ? 'b' : 'w';
    const category = classifyCoachingQuestion(cleanQ);
    const depth = detectWhyDepth(cleanQ, previousTurns);
    // On recursive follow-ups ("Wait, why?", "Dumb it down!"), lock onto Turn 1's named move so we NEVER drift!
    let askedMove = extractAskedMove(cleanQ, fen, beforeFen);
    if(!askedMove && depth >= 2 && Array.isArray(previousTurns) && previousTurns.length) {
        for(const pt of previousTurns) {
            const m = extractAskedMove(String(pt?.player || ''), fen, beforeFen);
            if(m) { askedMove = m; break; }
        }
    }
    const notes = [];

    if(category === 'why_not_move' || category === 'why_blunder') {
        if(askedMove) {
            const bad = explainWhyMoveBad({ fen, askedMove, bestMoves, refutationPv: refutation, playerColor: me });
            if(bad) notes.push(bad);
        } else {
            const illegalWhy = explainWhyMoveIllegal(cleanQ, fen, me);
            if(illegalWhy) notes.push(illegalWhy);
        }
        if(depth >= 2 && bestMoves?.length) {
            const ladder = buildWhyLadder({ fen, beforeFen, playerColor: me, bestMoves, evalCp });
            if(ladder?.levels?.[depth]) notes.push(ladder.levels[depth]);
        }
    } else if(category === 'why_brilliant' || category === 'why_good' || category === 'recursive_why') {
        const ladder = buildWhyLadder({
            fen,
            beforeFen,
            playerColor: me,
            targetMove: askedMove,
            bestMoves,
            refutation,
            evalCp,
            isBrilliant: category === 'why_brilliant'
        });
        if(ladder) {
            const levelText = ladder.levels[depth] || ladder.levels[1];
            const openerCue = depth === 1
                ? 'Voice this exact explanation naturally in 2 clear spoken English sentences without adding new moves or squares.'
                : depth === 2
                    ? 'Voice this exact step-by-step explanation naturally in 2 clear spoken English sentences (start with a fresh opener like "Looking closer at the board,") without inventing any extra pieces or squares.'
                    : depth === 3
                        ? 'Voice this exact what-if explanation naturally in 2 clear spoken English sentences (start with "Look at what happens if they try to stop it:") without changing any move, side, or point count.'
                        : 'Voice this exact plain-English beginner explanation naturally in 2 warm sentences (start with "In plain English:"). Do NOT invent any new metaphor, move, or square.';
            notes.push(levelText);
            notes.push(openerCue);
        }
    } else if(category === 'can_i_take') {
        // Poisoned-pawn / queen-trap / refutation guard on "Can I take <sq>?"!
        const capMatch = cleanQ.match(/\b([a-h][1-8])\b/i);
        const targetSq = capMatch ? capMatch[1].toLowerCase() : '';
        const board = new Chess(fen);
        if(targetSq && board.turn() === me) {
            const wantQ = /\bqueen\b/i.test(cleanQ);
            const caps = board.moves({ verbose: true }).filter(m => m.to === targetSq && m.captured && (!wantQ || m.piece === 'q'));
            const capMv = caps[0];
            if(capMv) {
                const see = pinAwareSee(fen, capMv.from, capMv.to);
                const capSan = fmtSan(capMv.san, me);
                const isPoisonedQueenSide = capMv.piece === 'q' && (targetSq === 'b2' || targetSq === 'b7') && !(bestMoves?.[0] || '').startsWith(capMv.from + capMv.to);
                if(see <= -1) {
                    const { real } = effectiveDefenders(fen, targetSq, other(me));
                    const defStr = real.length ? andList(real.slice(0, 2).map(s => `${ownerOf(other(me), me)} ${NAMES[board.get(s).type]} on ${s}`)) : 'their defenders';
                    notes.push(`No. Taking on ${targetSq} with ${capSan} loses material badly (SEE ${see}) to ${defStr}.`);
                } else if(isPoisonedQueenSide) {
                    const simQ = new Chess(fen); simQ.move(capMv);
                    const chaser = simQ.moves({ verbose: true }).find(rm => !rm.captured && attacksFrom(new Chess((() => { const c = new Chess(simQ.fen()); c.move(rm); return c.fen(); })()), rm.to).includes(targetSq) && (rm.san === 'Rb1' || rm.san === 'Rb8' || rm.san === 'Na4' || rm.san === 'Na5'));
                    const chaserNote = chaser ? ` ${SIDE[other(me)]} immediately plays ${fmtSan(chaser.san, other(me))} to chase your queen while racing ahead in development.` : '';
                    const bestStep = bestMoves?.[0] ? playUci(fen, bestMoves[0]) : null;
                    notes.push(`No, ${capSan} is a classic poisoned pawn!${chaserNote}${bestStep ? ` Play ${fmtSan(bestStep.move.san, me)} instead.` : ''}`);
                } else if(refutation?.length) {
                    notes.push(explainWhyMoveBad({ fen, askedMove: { move: capMv, fen }, bestMoves, refutationPv: refutation, playerColor: me }));
                } else {
                    const pindef = (binPropWitnesses({ fen, playerColor: me }).pindefs || []).find(p => p.moveUci.startsWith(capMv.from + capMv.to));
                    notes.push(pindef
                        ? `Yes, ${capSan} wins ${ownerOf(other(me), me)} ${NAMES[pindef.targetType]} on ${targetSq} safely because ${ownerOf(other(me), me)} ${NAMES[pindef.pinnedDefenderType]} on ${pindef.pinnedDefender} is pinned to ${ownerOf(other(me), me)} ${NAMES[pindef.behindType]} on ${pindef.behind}.`
                        : `Yes, ${capSan} wins material cleanly (SEE +${see}).`);
                }
            }
        }
    } else if(category === 'king_safety') {
        const board = new Chess(fen);
        const opp = other(me);
        const myK = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === me);
        const bestStep = bestMoves?.[0] ? playUci(fen, bestMoves[0]) : null;
        if(board.in_check()) {
            notes.push(`No, your king on ${myK} is in check right now and needs immediate attention.${bestStep ? ` Answer the check with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
        } else if(board.turn() === me) {
            const castleMoves = board.moves({ verbose: true }).filter(m => /[kq]/.test(m.flags || ''));
            const targetCastle = /\bkingside\b/i.test(cleanQ) ? castleMoves.find(m => m.san === 'O-O') : castleMoves[0];
            if(targetCastle) {
                const sim = new Chess(fen); sim.move(targetCastle);
                const mateReply = sim.moves({ verbose: true }).find(rm => { const c = new Chess(sim.fen()); c.move(rm); return c.in_checkmate(); });
                if(mateReply) {
                    notes.push(`No, DO NOT castle with ${targetCastle.san} right now! Castling walks straight into immediate checkmate with ${fmtSan(mateReply.san, opp)}.${bestStep ? ` Defend first with ${fmtSan(bestStep.move.san, me)}.` : ' Defend the mating square first.'}`);
                } else {
                    notes.push(`Your king on ${myK} is still uncastled in the center, and castling with ${targetCastle.san} is safe right now to tuck your king behind your pawns and bring your rook into the game.`);
                }
            } else if(myK) {
                const homeRank = me === 'w' ? '1' : '8';
                const castled = myK[1] === homeRank && ('abcfgh'.includes(myK[0]));
                if(bestStep?.move?.captured && pinAwareSee(fen, bestStep.move.from, bestStep.move.to) >= 4) {
                    notes.push(`Your king on ${myK} is fine for the moment, and you actually have a huge tactical shot right now: ${fmtSan(bestStep.move.san, me)} wins ${ownerOf(opp, me)} ${NAMES[bestStep.move.captured]} on ${bestStep.move.to} cleanly!`);
                } else {
                    notes.push(castled
                        ? `Your king on ${myK} is tucked away on the side, though stay alert to enemy pieces pointing near your pawns.${bestStep ? ` Playing ${fmtSan(bestStep.move.san, me)} keeps you active and safe.` : ''}`
                        : `Your king on ${myK} is still uncastled, so focus on keeping central files closed and getting your king to safety.${bestStep ? ` ${fmtSan(bestStep.move.san, me)} helps stabilize the position.` : ''}`);
                }
            }
        }
    } else if(category === 'threat' || category === 'defend') {
        const opp = other(me);
        const board = new Chess(fen);
        const threat = immediateThreatHint(fen, me);
        const bestStep = bestMoves?.[0] ? playUci(fen, bestMoves[0]) : null;
        if(threat) {
            notes.push(`${threat}${bestStep ? ` Answer it with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
        } else {
            try {
                const oppFen = withTurn(fen, opp);
                const ob = new Chess(oppFen);
                const oppMoves = ob.moves({ verbose: true });
                const mateThreat = oppMoves.find(m => { const c = new Chess(oppFen); c.move(m); return c.in_checkmate(); });
                if(mateThreat) {
                    notes.push(`Watch out! ${SIDE[opp]} is threatening immediate checkmate with ${fmtSan(mateThreat.san, opp)}.${bestStep ? ` Stop it right now with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
                } else {
                    const forkThreat = oppMoves.find(m => {
                        const c = new Chess(oppFen); c.move(m);
                        return detectForkTargets(c, m).length >= 2;
                    });
                    const f2f7CheckThreat = oppMoves.find(m => (m.to === 'f2' || m.to === 'f7') && m.captured && (() => { const c = new Chess(oppFen); c.move(m); return c.in_check(); })());
                    const winCapThreat = oppMoves.filter(m => m.captured)
                        .map(m => ({ m, s: pinAwareSee(oppFen, m.from, m.to) }))
                        .filter(x => x.s >= 1)
                        .sort((a, b) => b.s - a.s)[0];
                    if(forkThreat) {
                        const c = new Chess(oppFen); c.move(forkThreat);
                        const targets = detectForkTargets(c, forkThreat);
                        notes.push(`Watch out! ${SIDE[opp]} is threatening ${fmtSan(forkThreat.san, opp)}, forking your ${NAMES[targets[0].type]} on ${targets[0].sq} and your ${NAMES[targets[1].type]} on ${targets[1].sq}.${bestStep ? ` Stop it with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
                    } else if(f2f7CheckThreat) {
                        notes.push(`Watch out! ${SIDE[opp]} is threatening ${fmtSan(f2f7CheckThreat.san, opp)} on your weak ${f2f7CheckThreat.to} square near your king.${bestStep ? ` Defend or counter with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
                    } else if(winCapThreat) {
                        const victim = board.get(winCapThreat.m.to);
                        notes.push(`Watch out! ${SIDE[opp]} is threatening ${fmtSan(winCapThreat.m.san, opp)} to win your ${NAMES[victim.type]} on ${winCapThreat.m.to}.${bestStep ? ` Defend or counter with ${fmtSan(bestStep.move.san, me)}.` : ''}`);
                    } else if(bestStep) {
                        notes.push(`There is no immediate one-move checkmate threat right now, so stay proactive with ${fmtSan(bestStep.move.san, me)}.`);
                    }
                }
            } catch {}
        }
    } else if(category === 'endgame') {
        const board = new Chess(fen);
        const bestStep = bestMoves?.[0] ? playUci(fen, bestMoves[0]) : null;
        const myKingSq = allSquares().find(s => board.get(s)?.type === 'k' && board.get(s).color === me);
        const promoRank = me === 'w' ? '8' : '1';
        const seventhRank = me === 'w' ? '7' : '2';
        const pawnOn7th = allSquares().find(s => s[1] === seventhRank && board.get(s)?.type === 'p' && board.get(s).color === me);
        if(bestStep?.move?.captured && pinAwareSee(fen, bestStep.move.from, bestStep.move.to) >= 3) {
            notes.push(`${fmtSan(bestStep.move.san, me)} wins ${ownerOf(other(me), me)} ${NAMES[bestStep.move.captured]} on ${bestStep.move.to} cleanly, deciding the endgame right away.`);
        } else if(pawnOn7th && myKingSq === (pawnOn7th[0] + promoRank) && bestStep) {
            notes.push(`Your own king on ${myKingSq} is currently blocking your passed pawn on ${pawnOn7th} from promoting to ${myKingSq}. Play ${fmtSan(bestStep.move.san, me)} to clear the way so your king can step out and let your ${pawnOn7th} pawn promote!`);
        } else if(bestStep) {
            const ladder = buildWhyLadder({ fen, beforeFen, playerColor: me, bestMoves, evalCp });
            if(ladder?.levels?.[1]) notes.push(ladder.levels[1]);
        }
    } else if(category === 'equal_material_eval') {
        const evalWhy = equalMaterialEvalWhy({ fen, playerColor: me, evalCp }).replace(/^Evaluation reason:\s*/i, '');
        if(evalWhy) notes.push(evalWhy);
    } else if(category === 'trade') {
        const advice = tradeAdvisor({ fen, playerColor: me, question: cleanQ }).replace(/^Direct answer:\s*/i, '');
        if(advice) notes.push(advice);
    }

    return { category, depth, askedMove, notes };
}

/**
 * Generates an ultra-compact plain-English active-board summary (~75-110 tokens instead of 1,300 tokens!)
 * listing kings, material, active/key pieces cleanly so mobile/browser models fit in 1024-2048 context.
 */
export function compactBoardSummary(fen, playerColor = 'w') {
    const board = new Chess(fen);
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = other(me);
    const mat = materialTotals(board);
    const bySide = color => {
        const order = ['k', 'q', 'r', 'b', 'n', 'p'];
        const pieces = [];
        for(const t of order) {
            const sqs = allSquares().filter(s => board.get(s)?.color === color && board.get(s).type === t);
            if(sqs.length) pieces.push(`${t === 'p' ? 'Pawns' : cap(NAMES[t]) + (sqs.length > 1 ? 's' : '')} ${sqs.join(',')}`);
        }
        return pieces.join('; ');
    };
    const turnStr = board.turn() === me ? `Your turn (${SIDE[me]})` : `Opponent's turn (${SIDE[opp]})`;
    const checkStr = board.in_check() ? ' — IN CHECK' : '';
    const diff = me === 'w' ? mat.w - mat.b : mat.b - mat.w;
    const matStr = diff === 0 ? 'Material equal' : diff > 0 ? `You are up +${diff} pts` : `You are down ${diff} pts`;
    return `${turnStr}${checkStr}. ${matStr}.\nYour (${SIDE[me]}) pieces: ${bySide(me)}.\nTheir (${SIDE[opp]}) pieces: ${bySide(opp)}.`;
}

const COMPACT_SYSTEM_PROMPT =
    'You are Pena, a warm, calm, dryly humorous chess coach teaching 0-1500 Elo players. '
    + 'Your ONLY job is to voice the exact verified chess explanation from your thoughts in 2 crisp, natural, friendly spoken English sentences (no markdown, no bullet lists). '
    + 'STRICT GROUNDING RULE: NEVER invent ANY new square, piece, move, threat, or random metaphor (no toys, balls, pies, rocks, cars) that is NOT explicitly in your thoughts. '
    + 'Keep every move, piece color, and square 100% faithful to your thoughts.';

/**
 * Ultra-Compact Mobile/Browser Prompt Builder (~350-500 total tokens vs ~2,200 full English board!).
 * Returns `{ messages, thought, category, depth, estimatedTokens }` ready for `<think>` injection
 * Builds a compact summary of the candidate move reasoning.
 */
export function compactDirectorInput({
    fen,
    beforeFen = '',
    playerColor = 'w',
    question = '',
    bestMoves = [],
    refutation = [],
    evalCp = null,
    keyPoint = '',
    previousTurns = [],
    hideMoves = false,
    extraThought = ''
} = {}) {
    const cleanQ = stripRawFen(question).trim() || 'What is the main idea here?';
    const me = playerColor === 'b' ? 'b' : 'w';
    const boardSummary = compactBoardSummary(fen, me);
    const why = buildWhyThought({
        fen, beforeFen, playerColor: me, question: cleanQ, bestMoves, refutation, evalCp, previousTurns, hideMoves
    });
    const bp = directCoaching({ fen, beforeFen, playerColor: me, bestMoves, hideMoves });

    const thoughtLines = [
        `Coaching ${SIDE[me]} ("your" = ${SIDE[me]}, "their" = ${SIDE[other(me)]}).`
    ];
    // Only add general trap warnings when NOT already answering a specific named-move question (prevents distracting off-topic traps!).
    const isSpecificMoveQ = ['why_brilliant', 'why_good', 'why_not_move', 'why_blunder', 'can_i_take', 'king_safety', 'recursive_why'].includes(why.category);
    if(bp?.trapWarnings?.length && !isSpecificMoveQ) {
        thoughtLines.push(...bp.trapWarnings.slice(0, 1).map(t => t.warning));
    }
    if(why.notes.length) {
        thoughtLines.push(...why.notes);
    } else if(bp?.primary && !bp.primary.motif.startsWith('BINPROP_') && !hideMoves) {
        const p = bp.primary;
        thoughtLines.push(`${cap(stripDot(p.seed))}. ${p.action ? `${cap(stripDot(p.action))}${p.proof ? `, because ${stripDot(p.proof)}` : ''}.` : `${cap(stripDot(p.principle))}.`}`);
    } else if(bestMoves?.length && !hideMoves) {
        const fallbackLadder = buildWhyLadder({ fen, beforeFen, playerColor: me, bestMoves, evalCp });
        if(fallbackLadder?.levels?.[1]) thoughtLines.push(fallbackLadder.levels[1]);
    } else if(bp?.primary && !hideMoves) {
        const p = bp.primary;
        thoughtLines.push(`${cap(stripDot(p.seed))}. ${cap(stripDot(p.principle))}.`);
    } else if(keyPoint) {
        thoughtLines.push(keyPoint);
    }
    if(extraThought) thoughtLines.push(extraThought);

    // Anti-copy-head pruning: on recursive follow-ups (depth >= 2), DO NOT place verbatim prior assistant prose
    // into `messages[]` or `<think>`, because <2B models copy-paste Turn 1 word-for-word! Instead keep the prompt
    // ultra-compact (~340 tokens!) and let the fresh Level 2/3/4 explanation drive a brand-new reply.
    const isRecursiveFollowup = why.depth >= 2 && (why.category === 'recursive_why' || why.notes.length > 0);
    if(!isRecursiveFollowup && (previousTurns || []).length) {
        const lastPena = String(previousTurns.at(-1)?.pena || previousTurns.at(-1) || '').slice(0, 120);
        if(lastPena) thoughtLines.push(`Avoid repeating my earlier words ("${lastPena}").`);
    }
    thoughtLines.push('Rephrase ONLY these verified facts into 2 crisp, warm spoken English sentences. Never add unverified squares, pieces, or moves, and stop.');

    const thought = thoughtLines.join('\n');
    const historyMsgs = isRecursiveFollowup
        ? []
        : (previousTurns || []).slice(-2).flatMap(t => [
            { role: 'user', content: stripRawFen(String(t.player || '')).slice(0, 120) },
            { role: 'assistant', content: String(t.pena || '').slice(0, 180) }
        ]);
    const messages = [
        { role: 'system', content: COMPACT_SYSTEM_PROMPT },
        ...historyMsgs,
        { role: 'user', content: `Board:\n${boardSummary}\n\nPlayer question: ${cleanQ}` }
    ];
    const totalChars = messages.reduce((a, m) => a + m.content.length, 0) + thought.length;
    return {
        messages,
        thought,
        category: why.category,
        depth: why.depth,
        estimatedTokens: Math.ceil(totalChars / 3.6)
    };
}

/**
 * Builds a 100% board-verified, self-contained 2-sentence coaching draft for ANY popular chess question
 * or recursive "Why?" depth (1..4) — ZERO LLM required (<2 ms!), ready either for direct Zero-LLM mobile output
 * OR as the sole truth input to `voiceStylizerInput()` (~140 tokens total!).
 */
export function buildVerifiedCoachingDraft({
    fen,
    beforeFen = '',
    playerColor = 'w',
    question = '',
    bestMoves = [],
    refutation = [],
    evalCp = null,
    keyPoint = '',
    previousTurns = [],
    hideMoves = false
} = {}) {
    const cleanQ = stripRawFen(question).trim() || 'What is the main idea here?';
    const me = playerColor === 'b' ? 'b' : 'w';
    const why = buildWhyThought({
        fen, beforeFen, playerColor: me, question: cleanQ, bestMoves, refutation, evalCp, previousTurns, hideMoves
    });
    const bp = directCoaching({ fen, beforeFen, playerColor: me, bestMoves, hideMoves });

    let draft = '';
    if(why.notes.length) {
        // Strip coaching meta-instruction lines ("Voice this exact...") — keep ONLY the pure chess explanation!
        const chessLines = why.notes.filter(n => !/^Voice this exact\b/i.test(n));
        draft = chessLines.join(' ').trim();
    } else if(bp?.primary && !bp.primary.motif.startsWith('BINPROP_') && !hideMoves) {
        const p = bp.primary;
        draft = `${cap(stripDot(p.seed))}. ${p.action ? `${cap(stripDot(p.action))}${p.proof ? `, because ${stripDot(p.proof)}` : ''}.` : `${cap(stripDot(p.principle))}.`}`;
    } else if(bestMoves?.length && !hideMoves) {
        const ladder = buildWhyLadder({ fen, beforeFen, playerColor: me, bestMoves, evalCp });
        draft = ladder?.levels?.[why.depth] || ladder?.levels?.[1] || '';
    } else if(bp?.primary && !hideMoves) {
        const p = bp.primary;
        draft = `${cap(stripDot(p.seed))}. ${cap(stripDot(p.principle))}.`;
    } else if(keyPoint) {
        draft = keyPoint;
    }

    if(!draft) {
        draft = 'Keep things simple here and improve your least active piece toward the center while keeping your king safe.';
    }

    // Polish prefix wording cleanly for Level 2 / 3 / 4 follow-ups so even Zero-LLM reads like a real human coach!
    if(why.depth === 2 && !/^(?:Looking closer|Zooming in|Right now)/i.test(draft)) {
        draft = `Looking closer at the board, ${draft[0].toLowerCase()}${draft.slice(1)}`;
    } else if(why.depth === 3 && !/^(?:Look at|Compare|If |Taking |They have|White has|Black has)/i.test(draft)) {
        draft = `Look at what happens if they try to stop it: ${draft[0].toLowerCase()}${draft.slice(1)}`;
    } else if(why.depth === 4 && !/^(?:In plain English|Picture|Think of|Everyday rule)/i.test(draft)) {
        draft = `In plain English: ${draft}`;
    }

    const allowedSquares = new Set((draft.match(/\b[a-h][1-8]\b/g) || []).map(s => s.toLowerCase()));
    const allowedMoves = new Set((draft.match(SAN_TOKEN_RX) || []).map(normalizeSan));
    return {
        draft: draft.replace(/\s+/g, ' ').trim(),
        category: why.category,
        depth: why.depth,
        allowedSquares,
        allowedMoves
    };
}

const STYLIZER_SYSTEM_PROMPT =
    'You are Pena, a warm, calm, dryly humorous Finnish chess coach speaking English to a 0-1500 Elo player. '
    + 'Rewrite the Verified Chess Note into 2 crisp, natural spoken English sentences with warm human flow. '
    + 'ABSOLUTE RULE: Copy every chess move, square, piece, and side (your/their) with 100% accuracy — NEVER add any new square, move, or piece, NEVER invent random metaphors, and output ONLY the English reply.';

/**
 * Ultra-Light Voice-Only Stylizer Prompt (~135-165 tokens TOTAL — 20x smaller than Full 8K!).
 * Contains ZERO 32-piece board dump so small models (1.7B / 4B) CANNOT get distracted by unrelated pieces!
 */
export function voiceStylizerInput(args = {}) {
    const verified = buildVerifiedCoachingDraft(args);
    const cleanQ = stripRawFen(args.question || '').trim() || 'Explain this position.';
    const thought = `Verified chess fact to voice naturally: ${verified.draft}\nI will voice this warmly in 2 natural spoken English sentences without adding or changing a single square, piece, or move.`;
    const messages = [
        { role: 'system', content: STYLIZER_SYSTEM_PROMPT },
        { role: 'user', content: `Player asked: ${cleanQ}\nVerified Chess Note: ${verified.draft}` }
    ];
    const totalChars = messages.reduce((a, m) => a + m.content.length, 0) + thought.length;
    return {
        messages,
        thought,
        draft: verified.draft,
        category: verified.category,
        depth: verified.depth,
        allowedSquares: verified.allowedSquares,
        allowedMoves: verified.allowedMoves,
        estimatedTokens: Math.ceil(totalChars / 3.6)
    };
}

const FORBIDDEN_METAPHOR_RX = /\b(?:toy|apple|apples|cookie|pie|red\s+ball|black\s+ball|throwing\s+rocks|tree|living\s+room|front\s+porch|baker)\b/i;
const FINNISH_LEAK_RX = /\b(?:kysely|tässä|käytä|keltaista|oikea|suomeksi)\b/i;

/**
 * <0.5ms Strict Faithfulness Invariant Gate for Voice-Only Stylizer outputs!
 * Rejects ANY stylized reply that introduces a square or SAN move NOT in the verified draft,
 * drops the draft's primary SAN move, leaks CoT/Finnish/meta text, or invents crazy metaphors.
 * Returns `{ ok, reason }` — when `!ok`, caller seamlessly emits the 100% verified `draft`!
 */
export function stylizerFaithfulnessGate(draft = '', reply = '') {
    const d = String(draft || '').trim();
    const r = String(reply || '').trim();
    if(!r || r.length < 24 || (d.length >= 60 && r.length < d.length * 0.52)) return { ok: false, reason: 'EMPTY_OR_TRUNCATED' };
    if(/<\/?think>|verified\s+chess\s+note|i'm\s+coaching|follow-up\s+rule|why-ladder|\[end\s+of|^(?:sure|certainly)[!,\s]/i.test(r)) {
        return { ok: false, reason: 'META_OR_THINK_LEAK' };
    }
    if(FINNISH_LEAK_RX.test(r)) return { ok: false, reason: 'FINNISH_LEAK' };
    if(FORBIDDEN_METAPHOR_RX.test(r) && !FORBIDDEN_METAPHOR_RX.test(d)) {
        return { ok: false, reason: 'INVENTED_METAPHOR' };
    }
    // Catch inverted skewer definitions ("cheaper one ... first") or "the king is captured"
    if(/\b(?:cheaper\s+one\s+gets\s+skewered|king\s+is\s+captured|threatening\s+to\s+capture\s+the\s+king)\b/i.test(r)) {
        return { ok: false, reason: 'CHESS_DEFINITION_INVERSION' };
    }

    // 1. Every square named in `reply` MUST exist in `draft` (either directly or inside a SAN move in `draft`)!
    const draftSquares = new Set((d.match(/[a-h][1-8]/g) || []).map(s => s.toLowerCase()));
    const replySquares = (r.match(/\b[a-h][1-8]\b/g) || []).map(s => s.toLowerCase());
    for(const s of replySquares) {
        if(!draftSquares.has(s)) return { ok: false, reason: `INVENTED_SQUARE:${s}` };
    }

    // 2. Every SAN piece move in `reply` MUST exist in `draft`!
    const draftSans = new Set((d.match(SAN_TOKEN_RX) || []).map(normalizeSan));
    const replySans = (r.match(SAN_TOKEN_RX) || []).map(normalizeSan).filter(s => /^[KQRBNO]/.test(s) || /^[a-h]x[a-h][1-8]$/.test(s));
    for(const san of replySans) {
        if(!draftSans.has(san)) return { ok: false, reason: `INVENTED_MOVE:${san}` };
    }

    // 3. If `draft` leads with a key SAN piece move, `reply` must preserve it!
    const keyDraftMove = (d.match(SAN_TOKEN_RX) || []).map(normalizeSan).find(s => /^[KQRBNO]/.test(s) || /^[a-h]x[a-h][1-8]$/.test(s));
    if(keyDraftMove && !replySans.includes(keyDraftMove)) {
        return { ok: false, reason: `DROPPED_KEY_MOVE:${keyDraftMove}` };
    }

    // 4. Reject explicit polarity inversion when draft starts with "No," or "Yes," or flips "your king" vs "their king"!
    if(/^No\b|^DO NOT\b/i.test(d) && /^Yes\b/i.test(r)) return { ok: false, reason: 'POLARITY_FLIP_YES' };
    if(/^Yes\b/i.test(d) && /^No\b/i.test(r)) return { ok: false, reason: 'POLARITY_FLIP_NO' };
    if(/\btheir\s+king\b/i.test(d) && !/\byour\s+king\b/i.test(d) && /\byour\s+king\b/i.test(r)) return { ok: false, reason: 'OWNER_FLIP_KING' };
    if(/\btheir\s+queen\b/i.test(d) && !/\byour\s+queen\b/i.test(d) && /\byour\s+queen\b/i.test(r)) return { ok: false, reason: 'OWNER_FLIP_QUEEN' };

    return { ok: true, reason: '' };
}
