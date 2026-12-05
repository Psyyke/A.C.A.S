// Fixing a wrong sentence instead of deleting it. Each answer sentence waits until the board checks pass.
// A sentence that gets the board wrong is cut, a private correction with the real facts goes into the
// thinking, and the model writes that part again. Deleting it would leave a gap in the explanation.
import { dropFalseGeometry, dropMisplacedPieces, namePronouns } from './coaching-policy.js';
import { wrongPieceClaim } from './piece-claims.js';
import { claimFacts } from './fact-thought.js';
import { restatesEarlier } from './coach-style.js';
import { Chess } from '../libraries/chessjs/chess.js';

const words = text => String(text).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const PIECE_TYPES = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };

// Where the pieces a sentence names really stand, like "their queen is on d8". Pawns are left out, there are too many.
function whereNamed(text, { fen, playerColor }) {
    let board;
    try { board = new Chess(fen); } catch { return ''; }
    const me = playerColor === 'b' ? 'b' : 'w';
    const lines = [];
    for(const noun of new Set((text.toLowerCase().match(/\b(?:knight|bishop|rook|queen|king)s?\b/g) || []).map(word => word.replace(/s$/, '')))) {
        for(const color of [me, me === 'w' ? 'b' : 'w']) {
            const squares = board.board().flat().filter(piece => piece?.type === PIECE_TYPES[noun] && piece.color === color).map(piece => piece.square);
            const owner = color === me ? 'Your' : 'Their';
            lines.push(squares.length ? `${owner} ${noun}${squares.length > 1 ? 's are' : ' is'} on ${squares.join(' and ')}.` : `${owner} ${noun} is gone.`);
        }
    }
    return lines.join(' ');
}

/** True when the last sentence contradicts the board, read with the sentences before it as context. */
export function wrongSentence(before, sentence, options) {
    const target = words(sentence);
    if(target.split(' ').length < 3) return false;
    const text = `${before}${sentence}`;
    const hit = removed => removed.some(item => { const other = words(item); return other && (other.includes(target) || target.includes(other)); });
    return hit(dropMisplacedPieces(text, options).removed) || hit(dropFalseGeometry(text, options).removed);
}

/** The private note that replaces a wrong sentence in the thinking. */
export function correctionNote(sentence, options, before = '') {
    const named = namePronouns(sentence, [before]);
    const facts = [whereNamed(named, options), claimFacts({ ...options, text: named })].filter(Boolean).join(' ');
    return `I was about to write "${sentence.trim()}", but that is wrong on this board.${facts ? ` ${facts}` : ''} `
        + 'I write that part again so it matches these facts, and leave the claim out if they don\'t support it.';
}

/** The check for answer sentences: a correction note, or null when the sentence is fine. Feeds SentenceGate in thought-injection.js.
 * With the earlier reply of a follow-up, a sentence that only says it again is rewritten too. */
export const answerCheck = (options, earlier = '') => {
    const restated = restatesEarlier(earlier);
    return (sentence, before) => {
        if(wrongSentence(before, sentence, options)) return correctionNote(sentence, options, before);
        return restated?.(sentence) ? restateNote(sentence) : null;
    };
};

export const restateNote = sentence => `I was about to write "${sentence.trim()}", but I already said that in my last reply. `
    + 'I answer the new question with something I haven\'t said yet.';

/** A note for a thinking sentence that calls a piece hanging, pinned, forking or losing the exchange when it isn't. */
export function thoughtClaimNote(sentence, options) {
    if(!wrongPieceClaim(sentence, options)) return null;
    const facts = claimFacts({ ...options, text: sentence });
    return `current board: "${sentence.trim()}" does not hold.${facts ? ` ${facts}` : ''}`;
}
