// What the engine's best line is for, in words: what its first move changes on the board, what the other side
// wants with its best answer, and where the line ends up. The player can already see the engine lines,
// so only the first two moves are named, and only to say what they do.
import { Chess } from '../libraries/chessjs/chess.js';
import { NAMES, VALUE, allSquares, andList, attackersOf, attacksFrom, pinOf } from './thought-questions.js';
import { lineOutcome } from './thought-injection.js';

const other = color => color === 'w' ? 'b' : 'w';
const HOME = { w: { b1: 'n', g1: 'n', c1: 'b', f1: 'b' }, b: { b8: 'n', g8: 'n', c8: 'b', f8: 'b' } };
const MATERIAL = { 1: 'a pawn', 2: 'two pawns', 3: 'a piece', 4: 'a piece and a pawn', 5: 'the exchange or a rook' };

function play(fen, uci) {
    try {
        const chess = new Chess(fen);
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        return move ? { chess, move } : null;
    } catch { return null; }
}

const pieceSquares = (chess, color) => allSquares().filter(s => chess.get(s)?.color === color && chess.get(s).type !== 'k');
// Attacked and either undefended or hit by something cheaper.
const shortOfCover = (chess, color) => new Set(pieceSquares(chess, color).filter(s => {
    const attackers = attackersOf(chess, s, other(color));
    return attackers.length && (!attackersOf(chess, s, color).length || attackers.some(a => VALUE[chess.get(a).type] < VALUE[chess.get(s).type]));
}));
const outnumbered = (chess, color) => new Set(pieceSquares(chess, color)
    .filter(s => attackersOf(chess, s, other(color)).length > attackersOf(chess, s, color).length));
const pinned = (chess, color) => new Set(pieceSquares(chess, color).filter(s => pinOf(chess, s)));

/** Plain reasons for one move, each with the squares it is about, read from the boards before and after it. */
export function moveReasons(fen, uci, me) {
    const played = play(fen, uci);
    if(!played) return null;
    const { chess: after, move } = played, before = new Chess(fen), mover = move.color, opp = other(mover);
    const owner = color => color === me ? 'your' : 'their';
    const piece = (color, type, s) => `${owner(color)} ${NAMES[type]} on ${s}`;
    const reasons = [], add = (text, squares) => reasons.push({ text, squares });

    if(/[kq]/.test(move.flags)) add(`castles, tucking ${owner(mover)} king away on ${move.to} and bringing the rook toward the middle`, [move.to]);
    if(before.in_check()) add(`gets ${owner(mover)} king out of check`, []);
    if(move.captured) add(`takes ${piece(opp, move.captured, move.flags.includes('e') ? move.to[0] + move.from[1] : move.to)}`, [move.to]);
    if(move.promotion) add(`promotes the pawn to a ${NAMES[move.promotion]}`, [move.to]);
    // Mate is the whole point, so the side effects of the move would only bury it.
    if(after.in_checkmate()) return { san: `${mover === 'b' ? '...' : ''}${move.san}`, reasons: [...reasons, { text: 'gives checkmate', squares: [] }], next: after.fen() };
    if(after.in_check()) add('gives check', []);

    const wasLoose = shortOfCover(before, mover), nowLoose = shortOfCover(after, mover);
    if(wasLoose.has(move.from) && !nowLoose.has(move.to)) add(`moves ${owner(mover)} ${NAMES[move.piece]} off ${move.from}, where it was attacked and short of cover`, [move.from]);
    const covered = [...wasLoose].filter(s => s !== move.from && after.get(s)?.color === mover && !nowLoose.has(s));
    if(covered.length) add(`covers ${andList(covered.map(s => piece(mover, after.get(s).type, s)))}`, covered);

    const hitBefore = new Set(move.piece === 'p' ? [] : attacksFrom(before, move.from));
    const hits = attacksFrom(after, move.to).filter(s => after.get(s)?.color === opp && after.get(s).type !== 'k' && !hitBefore.has(s))
        .filter(s => VALUE[after.get(s).type] >= 3 || !attackersOf(after, s, opp).length || move.piece === 'p' && after.get(s).type === 'p');
    if(hits.length) add(`${move.piece === 'p' && hits.every(s => after.get(s).type === 'p') ? 'strikes at' : 'newly hits'} ${andList(hits.map(s => piece(opp, after.get(s).type, s)))}`, hits);
    const exposed = [...shortOfCover(after, opp)].filter(s => !shortOfCover(before, opp).has(s) && !hits.includes(s) && s !== move.to);
    if(exposed.length) add(`leaves ${andList(exposed.map(s => piece(opp, after.get(s).type, s)))} attacked and short of cover`, exposed);
    const wasOutnumbered = outnumbered(before, opp);
    const piled = [...outnumbered(after, opp)].filter(s => !wasOutnumbered.has(s) && !hits.includes(s) && !exposed.includes(s) && s !== move.to);
    if(piled.length) add(`piles up on ${andList(piled.map(s => piece(opp, after.get(s).type, s)))}, now attacked more times than it is defended`, piled);
    const wasPinned = pinned(before, opp), pins = [...pinned(after, opp)].filter(s => !wasPinned.has(s));
    if(pins.length) add(`pins ${andList(pins.map(s => piece(opp, after.get(s).type, s)))}`, pins);

    if(HOME[mover][move.from] === move.piece && Number(fen.split(' ')[5]) <= 15) add(`develops ${owner(mover)} ${NAMES[move.piece]}`, [move.to]);
    if(!reasons.length && move.piece !== 'p' && move.piece !== 'k') {
        const scope = attacksFrom(after, move.to).length, was = attacksFrom(before, move.from).length;
        if(scope >= was + 3) add(`gives ${owner(mover)} ${NAMES[move.piece]} more room, ${scope} squares from ${move.to} instead of ${was} from ${move.from}`, [move.to]);
    }
    return { san: `${mover === 'b' ? '...' : ''}${move.san}`, reasons, next: after.fen() };
}

const fresh = (reasons, said) => reasons.filter(reason => !reason.squares.length || !reason.squares.every(s => said.has(s)));

/**
 * One to three lines on what the best line is for, read from the player's side. `said` is earlier text whose squares
 * were already explained, so those points are left out. With nameMoves off, the player's own move is never named.
 */
export function lineIdeas({ fen, moves = [], playerColor, said = '', nameMoves = true }) {
    if(!fen || !moves.length) return [];
    const me = playerColor === 'b' ? 'b' : 'w', turn = fen.split(' ')[1];
    if(turn === me && !nameMoves) return [];
    const spoken = new Set(String(said).match(/\b[a-h][1-8]\b/g) || []);
    const first = moveReasons(fen, moves[0], me);
    if(!first) return [];
    const lines = [];
    const firstReasons = fresh(first.reasons, spoken);
    if(firstReasons.length) lines.push(turn === me
        ? `The engine's top move for you, ${first.san}, is about this: it ${andList(firstReasons.map(r => r.text))}.`
        : `Their best move now, ${first.san}, would do this: it ${andList(firstReasons.map(r => r.text))}.`);
    const reply = moves[1] && moveReasons(first.next, moves[1], me);
    const replyReasons = reply ? fresh(reply.reasons, spoken) : [];
    if(replyReasons.length) lines.push(turn === me
        ? `Their best answer to it is ${reply.san}, which ${andList(replyReasons.map(r => r.text))}.`
        : `Your best answer then is ${reply.san}, which ${andList(replyReasons.map(r => r.text))}.`);
    let line = fen;
    const sans = [];
    for(const uci of moves.slice(0, 6)) { const step = play(line, uci); if(!step) break; sans.push(step.move.san); line = step.chess.fen(); }
    const outcome = lineOutcome(fen, sans, 6);
    if(outcome.mate) lines.push(outcome.mate === me ? 'Played out, the line ends in mate for you.' : 'Played out, the line ends in mate against you.');
    else {
        const net = outcome.net(me);
        if(Math.abs(net) >= 1) lines.push(`Played out a few moves, the line ${net > 0 ? 'wins' : 'costs'} you ${MATERIAL[Math.abs(net)] || 'a lot of material'}.`);
    }
    return lines;
}
