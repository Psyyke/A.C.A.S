import { Chess } from '../libraries/chessjs/chess.js';

const other = c => c === 'w' ? 'b' : 'w';

export function withTurn(fen, color) {
    const parts = String(fen || '').split(' ');
    if(parts.length < 2 || parts[1] === color) return fen;
    parts[1] = color;
    if(parts.length >= 4) parts[3] = '-';
    return parts.join(' ');
}

export function findPlayedMove(beforeFen, afterFen) {
    if(typeof beforeFen !== 'string' || typeof afterFen !== 'string') return null;
    const placement = fen => fen.split(' ').slice(0, 2).join(' ');
    const chess = new Chess();
    if(!chess.validate_fen(beforeFen).valid || !chess.load(beforeFen)) return null;
    const target = placement(afterFen);
    return chess.moves({ verbose: true }).find(move => {
        const next = new Chess(beforeFen);
        next.move(move);
        return placement(next.fen()) === target;
    }) || null;
}

export function boardResult(fen) {
    const board = new Chess(fen);
    if(board.in_checkmate()) return { over: true, winner: other(board.turn()), reason: 'checkmate' };
    if(board.in_stalemate()) return { over: true, winner: null, reason: 'stalemate' };
    if(board.insufficient_material()) return { over: true, winner: null, reason: 'insufficient material' };
    return { over: false };
}
