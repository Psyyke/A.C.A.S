// A short, rule-checked thought for comments that skip thinking. It is written from the coach's side
// ("your" and "their") and placed in the thinking block, so the answer starts from the real board
// instead of the model's own read of it.
import { Chess } from '../libraries/chessjs/chess.js';
import { NAMES, SIDE, VALUE, allSquares, andList, attackersOf, pinOf } from './thought-questions.js';
import { nullMove, tryMove } from './thought-injection.js';
import { gamePlies, sameMove } from './thought-time.js';

const other = color => color === 'w' ? 'b' : 'w';
const capital = text => text[0].toUpperCase() + text.slice(1);
const SAN = /\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?/g;
// "line 12.Nf3 Nc6 13.d4" names moves the board can't check, so it leaves the point.
const LINE = /,?\s*(?:with the )?line\s+(?:(?:\d+\.{1,3})?[A-Za-z][\w+#=-]*\s*)+/g;

export const factPoint = keyPoint => String(keyPoint || '').replace(LINE, '').trim().replace(/([^.!?])$/, '$1.');

export function factThought({ fen, beforeFen = '', playerColor, keyPoint = '' }) {
    const point = factPoint(keyPoint);
    const lines = boardFacts({ fen, beforeFen, me: playerColor === 'b' ? 'b' : 'w', text: point });
    if(point) lines.push(`The point to make: ${point} I'll say that with only these facts and stop.`);
    return lines.join('\n');
}

// Asking about "this move" or "that move" without naming it.
const UNNAMED_MOVE = /\b(?:this|that|the|last|previous|their|his|her|its)\s+(?:(?:a|an|last|good|bad|great|brilliant|strong|weak|best)\s+)*move\b|\bjust\s+(?:played|moved)\b|\bwhy\s+did\s+(?:white|black|they|he|she|it)\b/i;
const quote = text => String(text).replace(/\s+/g, ' ').trim();
const opening = text => {
    const sentences = quote(text).match(/[^.!?]+[.!?]+/g) || [quote(text)];
    return sentences.slice(0, 2).join('').trim().slice(0, 240);
};

/**
 * The fact thought for a typed question: the last move (or that it is unknown), rule-checked facts about
 * the moves and squares the question names, and what was already said here, so the answer starts on the question.
 */
export function questionThought({ fen, beforeFen = '', playerColor, question = '', previous = '', ideas = [] }) {
    const me = playerColor === 'b' ? 'b' : 'w';
    const owner = color => color === me ? 'your' : 'their';
    const last = lastPly(fen, beforeFen);
    const asked = quote(question);
    const lines = boardFacts({ fen, beforeFen: last ? beforeFen : '', me, text: asked, last });
    if(last) {
        const taken = last.captured ? `, taking ${owner(other(last.color))} ${NAMES[last.captured]}` : '';
        lines.splice(1, 0, `The last move was ${owner(last.color)} ${last.label}, ${owner(last.color)} ${NAMES[last.piece]} from ${last.from} to ${last.to}${taken}.`);
    }
    const unseen = unseenMove(last, asked);
    // With the asked move unknown, the engine's top move would read like the answer to "why this move".
    if(ideas.length && !unseen) lines.push('What the best line is for (they can see the line itself, so I explain the why and never read moves out):', ...ideas);
    if(previous) lines.push(`I already told them here: "${opening(previous)}"`);
    lines.push(`Now they ask: "${asked}"`);
    if(unseen) {
        lines.push(`They mean a move that was already played, but this board came without the game's moves, so I can't see which one. `
            + `I won't guess it and I won't swap in a move of my own. I say that in one line and ask them to name the move, `
            + `then give one short read of what stands out on the board now.`);
    } else {
        lines.push('I answer exactly that, head-on, from these facts.'
            + (ideas.length ? ' Where it fits the question, I use one of the ideas above as the reason.' : '')
            + (previous ? " I only go back to my earlier point if the question is about it, and I don't say it again in the same words." : ''));
    }
    return lines.join('\n');
}

/**
 * The fixed start of an answer about "this move" when the board came without the game's moves.
 * The model reliably names some move of its own there, so the honest part is not left to it.
 */
export function unseenMoveLead({ fen, beforeFen = '', question = '' }) {
    return unseenMove(lastPly(fen, beforeFen), quote(question))
        ? "I can't see which move you mean, since this board came in without the game's moves. Tell me the move and I'll go through it. As the board stands, "
        : '';
}

/**
 * The board facts behind one claim: the moves and squares it names, plus pins or loose pieces when it talks
 * about those. Used to correct a sentence that got the board wrong.
 */
export function claimFacts({ fen, beforeFen = '', playerColor, text = '' }) {
    const topics = new Set();
    if(/\bpin/i.test(text)) topics.add('pins');
    if(/\b(?:queens?|trade|swap)\b/i.test(text)) topics.add('queens');
    if(/\b(?:hang\w*|loose|undefended|unprotected|unguarded|en prise|free|wins?|winning|lose|loses|losing|drops?|forks?|exchange|takes?|capture\w*)\b/i.test(text)) topics.add('loose');
    const named = /\b[a-h][1-8]\b/.test(text);
    if(!named && !topics.size) topics.add('loose').add('pins');
    return boardFacts({ fen, beforeFen, me: playerColor === 'b' ? 'b' : 'w', text, topics }).slice(1).join(' ');
}

const lastPly = (fen, beforeFen) => beforeFen ? gamePlies([beforeFen], fen).at(-1) || null : null;
const unseenMove = (last, asked) => !last && UNNAMED_MOVE.test(asked) && !(asked.match(SAN) || []).length;

// `topics` limits the board-wide lines (pins, queens, loose pieces) to the ones a claim is about.
function boardFacts({ fen, beforeFen = '', me, text, last = null, topics = null }) {
    const wants = topic => !topics || topics.has(topic);
    const board = new Chess(fen);
    const owner = color => color === me ? 'your' : 'their';
    const piece = (chess, s) => `${owner(chess.get(s).color)} ${NAMES[chess.get(s).type]} on ${s}`;
    const lines = [`I'm coaching ${SIDE[me]}, so ${SIDE[me]}'s pieces are "your" and ${SIDE[other(me)]}'s are "their".`];

    // Each named move is read on the board it belongs to: now, before the last move, or after a pass.
    // The last move itself is already described, so it only adds a line when it is also playable now.
    const named = new Set(), moves = [];
    for(const san of new Set(text.match(SAN) || [])) {
        const isLast = last && sameMove(last, san);
        if(isLast) named.add(last.from).add(last.to);
        const found = (isLast ? [fen] : [fen, beforeFen, nullMove(fen)]).filter(Boolean).map(at => ({ at, played: tryMove(at, san) })).find(item => item.played);
        if(!found) {
            // Not playable on any board, but the piece already stands there: it is most likely the move just made.
            const to = san.match(/([a-h][1-8])(?:=?[QRBN])?[+#]?$/)?.[1], type = /^[KQRBN]/.test(san) ? san[0].toLowerCase() : 'p';
            if(!last && to && board.get(to)?.type === type && board.get(to).color !== board.turn()) {
                named.add(to);
                moves.push(`${san} can't be played now, ${piece(board, to)} already stands there, so ${san} is most likely the move that was just made`);
            }
            continue;
        }
        const { move } = found.played, chess = new Chess(found.at);
        named.add(move.from).add(move.to);
        if(/[kq]/.test(move.flags)) { moves.push(`${san} castles ${owner(move.color)} king to ${move.to}, with the rook beside it`); continue; }
        const taken = move.captured ? `, taking ${piece(chess, move.flags.includes('e') ? move.to[0] + move.from[1] : move.to)}` : '';
        moves.push(`${isLast ? `${san} was the last move, and it is also playable now: ` : `${san} is `}${piece(chess, move.from)} going to ${move.to}${taken}`);
    }
    if(moves.length) lines.push(`${moves.join('. ')}.`);

    const squares = [...new Set(text.match(/\b[a-h][1-8]\b/g) || [])];
    const others = squares.filter(s => !named.has(s));
    if(others.length) lines.push(`${andList(others.map(s => board.get(s) ? `${s} has ${owner(board.get(s).color)} ${NAMES[board.get(s).type]}` : `${s} is empty`))}.`);
    // Who can take and who can take back, so a capture claim is never guessed.
    for(const s of squares.filter(s => board.get(s) && board.get(s).type !== 'k')) {
        const color = board.get(s).color, names = list => andList(list.map(a => piece(board, a)));
        const attackers = attackersOf(board, s, other(color)), defenders = attackersOf(board, s, color);
        lines.push(`${capital(piece(board, s))}: ${attackers.length ? `attacked by ${names(attackers)}` : 'not attacked'}, ${defenders.length ? `defended by ${names(defenders)}` : 'not defended'}.`);
    }

    const occupied = allSquares().filter(s => board.get(s));
    if(wants('pins')) {
        const pins = occupied.map(s => ({ s, pin: pinOf(board, s) })).filter(item => item.pin)
            .map(({ s, pin }) => capital(`${piece(board, s)} is ${pin.replace(/\b(White|Black)'s/g, (_, side) => owner(side[0].toLowerCase()))}`));
        lines.push(pins.length ? `${pins.join('. ')}.` : 'Nothing is pinned.');
    }

    if(wants('queens')) {
        const queens = occupied.filter(s => board.get(s).type === 'q');
        const mine = queens.filter(s => board.get(s).color === me), theirs = queens.filter(s => board.get(s).color !== me);
        if(!queens.length) lines.push('Both queens are already off the board.');
        else if(mine.length && theirs.length && !mine.some(s => attackersOf(board, s, other(me)).some(a => board.get(a).type === 'q')))
            lines.push('Neither queen can take the other right now.');
    }

    if(!wants('loose')) return lines;
    const loose = occupied.filter(s => board.get(s).type !== 'k').filter(s => {
        const p = board.get(s), attackers = attackersOf(board, s, other(p.color));
        return attackers.length && (!attackersOf(board, s, p.color).length || attackers.some(a => VALUE[board.get(a).type] < VALUE[p.type]));
    });
    lines.push(loose.length ? `Attacked and short of cover: ${andList(loose.map(s => piece(board, s)))}.` : 'Nothing is hanging right now.');
    return lines;
}
