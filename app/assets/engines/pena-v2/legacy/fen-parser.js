// Inline FEN extractor, validator, and normalizer for Pena AI chat & static screenshare study mode.
// Allows players to paste a FEN directly into Pena chat (even with NO live match open!),
// automatically loads the board, strips the raw FEN from the model-facing question text,
// and detects the user's intended perspective ("as Black", "I'm White", or FEN side to move).
import { Chess } from '../../libraries/chessjs/chess.js';

// Matches 8 slash-separated FEN ranks, optionally followed by turn, castling, ep, halfmove, fullmove.
const INLINE_FEN_RX = /(?<![A-Za-z0-9/])((?:[pnbrqkPNBRQK1-8]{1,8}\/){7}[pnbrqkPNBRQK1-8]{1,8})(?:\s+([wb]))?(?:\s+([KQkq]{1,4}|-))?(?:\s+([a-h][36]|-))?(?:\s+(\d{1,3}))?(?:\s+(\d{1,4}))?(?![A-Za-z0-9/])/g;

/**
 * Validates and normalizes a raw FEN fragment (full 6-field, 4-field, or bare 8-rank placement)
 * into a canonical 6-field Chess.js FEN. Returns null if invalid or missing either king.
 */
export function normalizeFen(raw) {
    if(!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim().replace(/^["'`({\[]+|["'`)}\],.;:!?]+$/g, '');
    const parts = trimmed.split(/\s+/);
    const placement = parts[0];
    if(!placement || placement.split('/').length !== 8) return null;
    // Validate each rank sums to 8 squares and both kings exist once.
    let wK = 0, bK = 0;
    for(const row of placement.split('/')) {
        let count = 0;
        for(const ch of row) {
            if(ch >= '1' && ch <= '8') count += Number(ch);
            else if('pnbrqkPNBRQK'.includes(ch)) {
                count++;
                if(ch === 'K') wK++;
                if(ch === 'k') bK++;
            } else return null;
        }
        if(count !== 8) return null;
    }
    if(wK !== 1 || bK !== 1) return null;

    const turn = parts[1] === 'b' ? 'b' : 'w';
    const castling = parts[2] && /^(?:K?Q?k?q?|-)$/.test(parts[2]) && parts[2] !== '' ? parts[2] : '-';
    const ep = parts[3] && /^(?:[a-h][36]|-)$/.test(parts[3]) ? parts[3] : '-';
    const half = parts[4] && /^\d+$/.test(parts[4]) ? parts[4] : '0';
    const full = parts[5] && /^[1-9]\d*$/.test(parts[5]) ? parts[5] : '1';
    const candidate = `${placement} ${turn} ${castling} ${ep} ${half} ${full}`;
    try {
        const chess = new Chess();
        if(!chess.load(candidate)) return null;
        return chess.fen();
    } catch {
        return null;
    }
}

/**
 * Detects an inline FEN pasted anywhere inside `text`.
 * Returns `{ fen, rawFen, question, playerColor, explicitColor }` or `null` if no valid FEN is present.
 * Strips the raw FEN string cleanly from `question` so PCF/English grounding never blocks or echoes raw FEN.
 */
export function extractInlineFen(text = '') {
    const input = String(text || '');
    if(!input.includes('/')) return null;

    for(const match of input.matchAll(INLINE_FEN_RX)) {
        const rawFen = match[0].trim();
        const fen = normalizeFen(rawFen);
        if(!fen) continue;

        // Cleanly remove the raw FEN (and optional "FEN:" prefix) from the user's question.
        const before = input.slice(0, match.index).replace(/\b(?:fen|position)\s*[:=-]?\s*$/i, '').trim();
        const after = input.slice(match.index + match[0].length).replace(/^[\s,.;:!?-]+/, '').trim();
        const combined = [before, after].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        const question = combined || 'Explain what stands out in this position and the best idea here.';

        // Detect explicit player-color preference ("as Black", "I am playing White", "for Black").
        const explicitBlack = /\b(?:as\s+black|playing\s+black|i(?:'m|\s+am)\s+black|for\s+black|black(?:'s)?\s+perspective|from\s+black)\b/i.test(combined);
        const explicitWhite = /\b(?:as\s+white|playing\s+white|i(?:'m|\s+am)\s+white|for\s+white|white(?:'s)?\s+perspective|from\s+white)\b/i.test(combined);
        const fenTurn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
        const playerColor = explicitBlack ? 'b' : explicitWhite ? 'w' : fenTurn;

        return {
            fen,
            rawFen,
            question,
            playerColor,
            explicitColor: explicitBlack || explicitWhite
        };
    }
    return null;
}

/**
 * Strips any raw FEN strings from a message string (used as a safety guard before sending to PCF/English builders).
 */
export function stripRawFen(text = '') {
    return String(text || '').replace(INLINE_FEN_RX, 'this position').replace(/\s+/g, ' ').trim();
}
