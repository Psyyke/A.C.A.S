/* MIT-licensed BinProp chess motif compatibility layer; see BINPROP-LICENSE.txt. */
import { Chess } from '../libraries/chessjs/chess.js';

const toSquare = n => 'abcdefgh'[n % 8] + (Math.floor(n / 8) + 1);
const fromSquare = s => (Number(s[1]) - 1) * 8 + s.charCodeAt(0) - 97;
const colorName = color => color ? 'w' : 'b';
const integer = value => Number.isSafeInteger(value) && value >= 0 && value < 64;
const boardCaches = new Map();
const types = ' pnbrqk';
const directions = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const knightSteps = [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];
const geometry = Array.from({ length:64 }, (_, square) => {
    const file = square % 8, rank = square >> 3;
    const steps = offsets => offsets.map(([dx, dy]) => [file + dx, rank + dy])
        .filter(([x, y]) => x >= 0 && x < 8 && y >= 0 && y < 8).map(([x, y]) => y * 8 + x);
    return { knights:steps(knightSteps), kings:steps(directions),
        pawns:[steps([[-1, -1], [1, -1]]), steps([[-1, 1], [1, 1]])],
        rays:directions.map(([dx, dy]) => {
            const ray = [];
            for(let x = file + dx, y = rank + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy)
                ray.push(y * 8 + x);
            return ray;
        }) };
});
const positions = new WeakMap();
const stacks = new WeakMap();
const remember = (fen, state) => {
    boardCaches.set(fen, state);
    if(boardCaches.size > 256) boardCaches.delete(boardCaches.keys().next().value);
    return state;
};
const strictFen = /^([pnbrqkPNBRQK1-8]{1,8}(?:\/[pnbrqkPNBRQK1-8]{1,8}){7}) ([wb]) (KQ?k?q?|Qk?q?|kq?|q|-) (-|[a-h][36]) (0|[1-9]\d*) ([1-9]\d*)$/;
// Canonical FENs skip Chess.js. Anything unusual still goes through Chess.js normalization.
function parseStrict(fen) {
    const match = strictFen.exec(fen);
    if(!match || match[4][1] === (match[2] === 'w' ? '3' : '6')) return null;
    const cells = new Int8Array(64);
    let kings = 0, rank = 7;
    for(const row of match[1].split('/')) {
        let file = 0, number = false;
        for(const char of row) {
            if(char <= '8') {
                if(number) return null;
                file += char.charCodeAt(0) - 48;
                number = true;
                continue;
            }
            number = false;
            if(file > 7) return null;
            const code = types.indexOf(char.toLowerCase()) * (char < 'a' ? 1 : -1);
            if(Math.abs(code) === 6) {
                const bit = code > 0 ? 1 : 2;
                if(kings & bit) return null;
                kings |= bit;
            }
            cells[rank * 8 + file++] = code;
        }
        if(file !== 8) return null;
        rank--;
    }
    const state = makeState(cells, match[2] === 'w', match[3], match[4] === '-' ? -1 : fromSquare(match[4]),
        Number(match[5]), Number(match[6]));
    state.fen = fen;
    return state;
}
function stateFor(fen) {
    if(boardCaches.has(fen)) return boardCaches.get(fen);
    const strict = parseStrict(fen);
    if(strict) return remember(fen, strict);
    const board = new Chess();
    if(!board.load(fen)) throw new Error('BinProp requires a valid chess position.');
    const fields = board.fen().split(' '), cells = new Int8Array(64);
    let square = 56;
    for(const char of fields[0]) {
        if(char === '/') square -= 16;
        else if(/[1-8]/.test(char)) square += Number(char);
        else cells[square++] = types.indexOf(char.toLowerCase()) * (char === char.toUpperCase() ? 1 : -1);
    }
    const state = makeState(cells, fields[1] === 'w', fields[2], fields[3] === '-' ? -1 : fromSquare(fields[3]),
        Number(fields[4]), Number(fields[5]));
    state.fen = fields.join(' ');
    return remember(fen, state);
}
function makeState(cells, turn, rights, ep, half, full) {
    const kings = [null, null];
    for(let square = 0; square < 64; square++) {
        if(cells[square] === 6) kings[1] = square;
        else if(cells[square] === -6) kings[0] = square;
    }
    return { cells, turn, rights, ep, half, full, pieceLists:null, kings, fen:null,
        attacks:null, attackers:null, legal:null, legalIndex:null, children:null };
}
function pieceLists(state) {
    if(state.pieceLists) return state.pieceLists;
    const lists = Array.from({ length:14 }, () => []);
    for(let square = 0; square < 64; square++) {
        const code = state.cells[square];
        if(code) lists[(code > 0 ? 7 : 0) + Math.abs(code)].push(square);
    }
    return state.pieceLists = lists;
}
const moveKey = move => move.from_square * 512 + move.to_square * 8 + types.indexOf(move.promotion || ' ');
function stateFen(state) {
    if(state.fen) return state.fen;
    const rows = [];
    for(let rank = 7; rank >= 0; rank--) {
        let row = '', empty = 0;
        for(let file = 0; file < 8; file++) {
            const code = state.cells[rank * 8 + file];
            if(!code) { empty++; continue; }
            if(empty) { row += empty; empty = 0; }
            const type = types[Math.abs(code)];
            row += code > 0 ? type.toUpperCase() : type;
        }
        if(empty) row += empty;
        rows.push(row);
    }
    state.fen = `${rows.join('/')} ${colorName(state.turn)} ${state.rights || '-'} ${state.ep < 0 ? '-' : toSquare(state.ep)} ${state.half} ${state.full}`;
    return state.fen;
}
// Attacks are computed per square on demand, in the same order as a full graph.
function squareAttacks(state, square) {
    state.attacks ??= new Array(64);
    const known = state.attacks[square];
    if(known) return known;
    const code = state.cells[square], type = Math.abs(code), geo = geometry[square];
    let targets;
    if(!code) targets = [];
    else if(type === 1) targets = geo.pawns[Number(code > 0)];
    else if(type === 2) targets = geo.knights;
    else if(type === 6) targets = geo.kings;
    else {
        targets = [];
        for(let d = 0; d < 8; d++) {
            const diagonal = directions[d][0] && directions[d][1];
            if(type === 3 && !diagonal || type === 4 && diagonal) continue;
            for(const target of geo.rays[d]) {
                targets.push(target);
                if(state.cells[target]) break;
            }
        }
    }
    return state.attacks[square] = targets;
}
// Reverse lookup from the target, returned in ascending square order like a full graph.
function squareAttackers(state, color, target) {
    state.attackers ??= new Array(128);
    const index = (color ? 64 : 0) + target, known = state.attackers[index];
    if(known) return known;
    const cells = state.cells, sign = color ? 1 : -1, geo = geometry[target], result = [];
    for(const square of geo.pawns[Number(!color)]) if(cells[square] === sign) result.push(square);
    for(const square of geo.knights) if(cells[square] === sign * 2) result.push(square);
    for(const square of geo.kings) if(cells[square] === sign * 6) result.push(square);
    for(let d = 0; d < 8; d++) for(const square of geo.rays[d]) {
        const code = cells[square];
        if(!code) continue;
        if(code === sign * 5 || code === sign * (directions[d][0] && directions[d][1] ? 3 : 4)) result.push(square);
        break;
    }
    if(result.length > 1) result.sort((a, b) => a - b);
    return state.attackers[index] = result;
}
// Target-centric checks avoid rebuilding a whole attack graph for each candidate.
function attacked(cells, target, color) {
    if(target === null || !integer(target)) return false;
    const sign = color ? 1 : -1, geo = geometry[target];
    for(const square of geo.pawns[Number(!color)]) if(cells[square] === sign) return true;
    for(const square of geo.knights) if(cells[square] === sign * 2) return true;
    for(const square of geo.kings) if(cells[square] === sign * 6) return true;
    for(let d = 0; d < 8; d++) for(const square of geo.rays[d]) {
        const code = cells[square];
        if(!code) continue;
        if(code === sign * 5 || code === sign * (directions[d][0] && directions[d][1] ? 3 : 4)) return true;
        break;
    }
    return false;
}
function movedCells(state, move) {
    const cells = state.cells.slice(), from = move.from_square, to = move.to_square;
    const code = cells[from];
    cells[from] = 0;
    cells[to] = move.promotion ? types.indexOf(move.promotion) * Math.sign(code) : code;
    if(move.flags.includes('e')) cells[to + (state.turn ? -8 : 8)] = 0;
    if(move.flags === 'k') { cells[to - 1] = cells[to + 1]; cells[to + 1] = 0; }
    if(move.flags === 'q') { cells[to + 1] = cells[to - 2]; cells[to - 2] = 0; }
    return cells;
}
// Match Chess.js move ordering, but do not generate SAN or regenerate legal moves
// for every verbose result. The compatibility API only consumes squares/flags.
const moveDirections = {
    2:[[-2, 1], [-1, 2], [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1]],
    3:[[-1, 1], [1, 1], [1, -1], [-1, -1]],
    4:[[0, 1], [1, 0], [0, -1], [-1, 0]],
    5:[[-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0]]
};
function legalMoves(state) {
    if(state.legal) return state.legal;
    const result = [], sign = state.turn ? 1 : -1;
    const add = (from, to, flags) => {
        const promotion = Math.abs(state.cells[from]) === 1 && (to >> 3 === 0 || to >> 3 === 7);
        for(const piece of promotion ? ['q', 'r', 'b', 'n'] : [null]) {
            const move = { from_square:from, to_square:to, promotion:piece, flags:flags + (piece ? 'p' : '') };
            const cells = movedCells(state, move), king = Math.abs(state.cells[from]) === 6 ? to : state.kings[Number(state.turn)];
            if(!attacked(cells, king, !state.turn)) result.push(move);
        }
    };
    for(let rank = 7; rank >= 0; rank--) for(let file = 0; file < 8; file++) {
        const from = rank * 8 + file, code = state.cells[from], type = Math.abs(code);
        if(!code || Math.sign(code) !== sign) continue;
        if(type === 1) {
            const to = from + sign * 8;
            if(integer(to) && !state.cells[to]) {
                add(from, to, 'n');
                if(rank === (state.turn ? 1 : 6) && !state.cells[to + sign * 8]) add(from, to + sign * 8, 'b');
            }
            for(const dx of state.turn ? [-1, 1] : [1, -1]) {
                if(file + dx < 0 || file + dx > 7 || !integer(to + dx)) continue;
                const target = to + dx;
                if(state.cells[target] && Math.sign(state.cells[target]) !== sign) add(from, target, 'c');
                else if(target === state.ep) add(from, target, 'e');
            }
        } else for(const [dx, dy] of moveDirections[type === 6 ? 5 : type]) {
            for(let x = file + dx, y = rank + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
                const to = y * 8 + x, target = state.cells[to];
                if(target && Math.sign(target) === sign) break;
                add(from, to, target ? 'c' : 'n');
                if(target || type === 2 || type === 6) break;
            }
        }
    }
    const king = state.kings[Number(state.turn)];
    if(king !== null && !attacked(state.cells, king, !state.turn)) {
        for(const [right, step, flag] of [[state.turn ? 'K' : 'k', 1, 'k'], [state.turn ? 'Q' : 'q', -1, 'q']]) {
            if(!state.rights.includes(right) || !integer(king + step * 2)) continue;
            if(state.cells[king + step] || state.cells[king + step * 2] || step < 0 && state.cells[king - 3]) continue;
            if(!attacked(state.cells, king + step, !state.turn) && !attacked(state.cells, king + step * 2, !state.turn))
                add(king, king + step * 2, flag);
        }
    }
    state.legal = result;
    return result;
}
function legalMove(state, move) {
    if(!state.legalIndex) {
        state.legalIndex = new Map();
        for(const item of legalMoves(state)) state.legalIndex.set(moveKey(item), item);
    }
    return state.legalIndex.get(moveKey(move));
}

class Board {
    constructor(fen) {
        positions.set(this, stateFor(fen));
        stacks.set(this, []);
    }
    // Expose diagnostic snapshots, never the shared numeric cache or move stack.
    get board() { return new Chess(stateFen(positions.get(this))); }
    get saved() { return stacks.get(this).map(stateFen); }
    get turn() { return positions.get(this).turn; }
    set turn(value) {
        const state = positions.get(this);
        if(state.turn === value) return;
        const next = makeState(state.cells, value, state.rights, -1, state.half, state.full);
        positions.set(this, remember(stateFen(next), next));
    }
    piece_at(square) {
        if(!integer(square)) return null;
        const code = positions.get(this).cells[square];
        return code ? { piece_type:types[Math.abs(code)], color:code > 0 } : null;
    }
    piece_type_at(square) {
        const code = integer(square) ? positions.get(this).cells[square] : 0;
        return code ? types[Math.abs(code)] : null;
    }
    piece_map() {
        const result = new Dict(), cells = positions.get(this).cells;
        for(let square = 0; square < 64; square++) {
            const code = cells[square];
            if(code) result.set(square, { piece_type:types[Math.abs(code)], color:code > 0 });
        }
        return result;
    }
    pieces(type, color) {
        const index = types.indexOf(type);
        if(index <= 0) return new Set();
        return new Set(pieceLists(positions.get(this))[(color ? 7 : 0) + index]);
    }
    king(color) { return positions.get(this).kings[Number(color)]; }
    attacks(square) {
        if(!integer(square)) return new Set();
        return new Set(squareAttacks(positions.get(this), square));
    }
    attackers(color, target) {
        if(!integer(target)) throw new Error('Invalid BinProp attack target.');
        return new Set(squareAttackers(positions.get(this), color, target));
    }
    is_check() {
        const state = positions.get(this);
        return state.check ??= attacked(state.cells, state.kings[Number(state.turn)], !state.turn);
    }
    is_checkmate() { return this.is_check() && legalMoves(positions.get(this)).length === 0; }
    is_stalemate() { return !this.is_check() && legalMoves(positions.get(this)).length === 0; }
    is_insufficient_material() {
        const state = positions.get(this);
        if(state.insufficient === undefined) {
            let count = 0, bishops = 0, knights = 0, light = 0;
            for(let square = 0; square < 64; square++) {
                const type = Math.abs(state.cells[square]);
                if(!type) continue;
                count++;
                if(type === 2) knights++;
                if(type === 3) { bishops++; light += (square % 8 + (square >> 3)) % 2; }
            }
            // Same rules as Chess.js insufficient_material.
            state.insufficient = count === 2 || count === 3 && (bishops === 1 || knights === 1)
                || count === bishops + 2 && (light === 0 || light === bishops);
        }
        return state.insufficient;
    }
    is_valid() {
        const white = this.king(true), black = this.king(false);
        return white !== null && black !== null && squareAttackers(positions.get(this), this.turn, this.turn ? black : white).length === 0;
    }
    is_pinned(color, square) {
        const state = positions.get(this);
        const key = Number(color) * 64 + square;
        if(integer(square) && state.pins?.[key] !== undefined) return state.pins[key];
        const pinned = this.computePin(color, square);
        if(integer(square)) (state.pins ??= new Array(128))[key] = pinned;
        return pinned;
    }
    computePin(color, square) {
        const king = this.king(color);
        if(king === null || !integer(square) || square === king) return false;
        const dx = Math.sign(square % 8 - king % 8), dy = Math.sign(Math.floor(square / 8) - Math.floor(king / 8));
        if(dx && dy && Math.abs(square % 8 - king % 8) !== Math.abs(Math.floor(square / 8) - Math.floor(king / 8))) return false;
        for(let x = king % 8 + dx, y = Math.floor(king / 8) + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const current = y * 8 + x, piece = this.piece_at(current);
            if(current === square) continue;
            if(!piece) continue;
            return (dx ? (current % 8 - king % 8) * dx > (square % 8 - king % 8) * dx
                : (Math.floor(current / 8) - Math.floor(king / 8)) * dy > (Math.floor(square / 8) - Math.floor(king / 8)) * dy)
                && piece.color !== color && (piece.piece_type === 'q' || piece.piece_type === (dx && dy ? 'b' : 'r'));
        }
        return false;
    }
    cachedLegalMoves() {
        return legalMoves(positions.get(this)).map(move => ({ ...move }));
    }
    get legal_moves() { return this.cachedLegalMoves(); }
    generate_legal_captures() { return legalMoves(positions.get(this)).filter(move => this.is_capture(move)).map(move => ({ ...move })); }
    is_capture(move) { return move.flags?.includes('c') || move.flags?.includes('e') || false; }
    is_en_passant(move) { return move.flags?.includes('e') || false; }
    gives_check(move) {
        const state = positions.get(this), legal = move && legalMove(state, move);
        if(!legal) { this.push(move); try { return this.is_check(); } finally { this.pop(); } }
        return attacked(movedCells(state, legal), state.kings[Number(!state.turn)], state.turn);
    }
    push(move) {
        const state = positions.get(this);
        let next;
        if(move === null) next = makeState(state.cells, !state.turn, state.rights, -1, state.half + 1, state.full + Number(!state.turn));
        else {
            const legal = legalMove(state, move);
            if(!legal) throw new Error('BinProp attempted an illegal move.');
            const key = moveKey(legal), child = state.children?.get(key);
            if(child) {
                stacks.get(this).push(state);
                positions.set(this, child);
                return;
            }
            const code = state.cells[legal.from_square];
            let rights = state.rights;
            if(Math.abs(code) === 6) rights = rights.replace(state.turn ? /[KQ]/g : /[kq]/g, '');
            for(const [square, right] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']])
                if(legal.from_square === square || legal.to_square === square) rights = rights.replace(right, '');
            next = makeState(movedCells(state, legal), !state.turn, rights,
                legal.flags === 'b' ? (legal.from_square + legal.to_square) / 2 : -1,
                Math.abs(code) === 1 || this.is_capture(legal) ? 0 : state.half + 1, state.full + Number(!state.turn));
            (state.children ??= new Map()).set(key, next);
        }
        stacks.get(this).push(state);
        positions.set(this, next);
    }
    pop() {
        const stack = stacks.get(this);
        if(!stack.length) throw new Error('BinProp move stack underflow.');
        positions.set(this, stack.pop());
    }
    has_kingside_castling_rights(color) { return positions.get(this).rights.includes(color ? 'K' : 'k'); }
    has_queenside_castling_rights(color) { return positions.get(this).rights.includes(color ? 'Q' : 'q'); }
    has_castling_rights(color) { return this.has_kingside_castling_rights(color) || this.has_queenside_castling_rights(color); }
}

class Dict extends Map {
    get(key, fallback = null) { return this.has(key) ? super.get(key) : fallback; }
    items() { return [...this.entries()]; }
    setdefault(key, fallback) { if(!this.has(key)) this.set(key, fallback); return this.get(key); }
}

const truth = value => value !== null && value !== undefined && value !== false && value !== 0 && value !== ''
    && !(Array.isArray(value) && !value.length) && !(value instanceof Set && !value.size) && !(value instanceof Map && !value.size);
const iter = value => value instanceof Map ? value.keys() : value;
const item = (object, key) => object instanceof Map ? object.get(key) : object[key < 0 && Array.isArray(object) ? object.length + key : key];
const setitem = (object, key, value) => object instanceof Map ? object.set(key, value) : (object[key < 0 && Array.isArray(object) ? object.length + key : key] = value);
const contains = (object, value) => object instanceof Map || object instanceof Set ? object.has(value) : object.includes(value);
const add = (a, b) => Array.isArray(a) && Array.isArray(b) ? a.concat(b) : a + b;
const multiply = (a, b) => Array.isArray(a) && Number.isInteger(b) ? Array.from({ length: Math.max(0, b) }, () => a).flat()
    : Array.isArray(b) && Number.isInteger(a) ? Array.from({ length: Math.max(0, a) }, () => b).flat() : a * b;
const bitand = (a, b) => typeof a === 'number' && typeof b === 'number' ? a & b : new Set([...a].filter(value => b.has(value)));
const len = value => value instanceof Set || value instanceof Map ? value.size : value.length;
const range = (...args) => {
    const [start, end, step] = args.length === 1 ? [0, args[0], 1] : [args[0], args[1], args[2] ?? 1];
    const out = [];
    for(let n = start; step > 0 ? n < end : n > end; n += step) out.push(n);
    return out;
};
const extrema = (fn, args) => fn(...(args.length === 1 && typeof args[0] !== 'number' ? [...iter(args[0])] : args));
const py = { truth, iter, item, setitem, contains, add, multiply, bitand, len, range, Dict,
    list: value => [...iter(value)], set: value => new Set(value === undefined ? [] : iter(value)),
    bool: truth, float: Number, abs: Math.abs, sum: values => [...iter(values)].reduce((a, b) => a + b, 0),
    min: (...args) => extrema(Math.min, args), max: (...args) => extrema(Math.max, args),
    any: values => [...iter(values)].some(truth), all: values => [...iter(values)].every(truth),
    sorted: values => [...iter(values)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0),
    remove: (values, value) => { const index = values.indexOf(value); if(index < 0) throw new Error('BinProp list value is absent.'); values.splice(index, 1); },
    update: (values, added) => { for(const value of iter(added)) values.add(value); } };

const chess = { Board, WHITE: true, BLACK: false, PAWN: 'p', KNIGHT: 'n', BISHOP: 'b', ROOK: 'r', QUEEN: 'q', KING: 'k',
    SQUARES: range(64), D4: 27, E4: 28, D5: 35, E5: 36, Move: { null: () => null },
    square: (file, rank) => rank * 8 + file, square_file: square => square % 8, square_rank: square => Math.floor(square / 8),
    square_distance: (a, b) => Math.max(Math.abs(a % 8 - b % 8), Math.abs(Math.floor(a / 8) - Math.floor(b / 8))) };

// Chess.js-shaped verbose moves without SAN, for hot feature extraction.
export function verboseMoves(fen) {
    const state = stateFor(fen);
    return legalMoves(state).map(move => {
        const captured = move.flags.includes('e') ? 'p' : types[Math.abs(state.cells[move.to_square])] || undefined;
        return { from:toSquare(move.from_square), to:toSquare(move.to_square), piece:types[Math.abs(state.cells[move.from_square])],
            color:colorName(state.turn), flags:move.flags, ...(captured && captured !== ' ' ? { captured } : {}),
            ...(move.promotion ? { promotion:move.promotion } : {}) };
    });
}

export function binPropPerspective(fen, side) {
    if(!['w', 'b'].includes(side)) throw new Error('BinProp needs a valid perspective.');
    const parts = fen.split(' ');
    if(parts.length !== 6) throw new Error('BinProp needs a complete chess position.');
    if(parts[1] !== side) parts[3] = '-';
    parts[1] = side;
    const state = stateFor(parts.join(' '));
    if(parts[3] !== '-' && !legalMoves(state).some(move => move.flags.includes('e'))) parts[3] = '-';
    return parts.join(' ');
}

const PIECE_VAL = [0, 1, 3, 3, 5, 9, 100];

/**
 * Finds all absolute (to king) and relative (to a higher-value piece) pins against `color` ('w' or 'b').
 * Catches crucial tactical motifs like Re8 pinning White's e3 pawn to White's queen on e2.
 */
export function relativePins(fen, color) {
    const state = stateFor(fen);
    const defenderSign = color === 'w' ? 1 : -1;
    const attackerSign = -defenderSign;
    const cells = state.cells;
    const pins = [];
    for(let pinner = 0; pinner < 64; pinner++) {
        const pCode = cells[pinner];
        if(!pCode || Math.sign(pCode) !== attackerSign) continue;
        const pType = Math.abs(pCode);
        if(pType !== 3 && pType !== 4 && pType !== 5) continue;
        const pVal = PIECE_VAL[pType];
        const geo = geometry[pinner];
        for(let d = 0; d < 8; d++) {
            const diag = directions[d][0] && directions[d][1];
            if(pType === 3 && !diag || pType === 4 && diag) continue;
            let first = -1, second = -1;
            const ray = [pinner];
            for(const sqIdx of geo.rays[d]) {
                const c = cells[sqIdx];
                if(first < 0) ray.push(sqIdx);
                else if(second < 0) ray.push(sqIdx);
                if(!c) continue;
                if(first < 0) {
                    if(Math.sign(c) !== defenderSign) break;
                    first = sqIdx;
                } else {
                    if(Math.sign(c) === defenderSign) second = sqIdx;
                    break;
                }
            }
            if(first < 0 || second < 0) continue;
            const firstType = Math.abs(cells[first]);
            const behindType = Math.abs(cells[second]);
            const behindVal = PIECE_VAL[behindType];
            const isAbsolute = behindType === 6;
            // Relative pin: behind piece is worth strictly more than both the pinner AND the pinned piece,
            // OR behind piece is worth >= pinner and undefended!
            const behindDefended = squareAttackers(state, color === 'w', second).some(s => s !== first);
            const valuableBehind = isAbsolute
                || (behindVal > pVal && behindVal > PIECE_VAL[firstType])
                || (!behindDefended && behindVal >= pVal && behindVal > PIECE_VAL[firstType]);
            if(!valuableBehind) continue;
            pins.push({
                pinned: toSquare(first),
                pinner: toSquare(pinner),
                behind: toSquare(second),
                pinnedType: types[firstType],
                pinnerType: types[pType],
                behindType: types[behindType],
                isAbsolute,
                raySquares: ray.map(toSquare)
            });
        }
    }
    return pins;
}

/**
 * Splits `defenderColor`'s geometric defenders of `targetSq` into real defenders vs fake/pinned-out defenders
 * (defenders pinned to a king or more valuable piece along a line that does not include `targetSq`).
 */
export function effectiveDefenders(fen, targetSq, defenderColor) {
    const state = stateFor(fen);
    const targetIdx = fromSquare(targetSq);
    const raw = squareAttackers(state, defenderColor === 'w', targetIdx).map(toSquare);
    const pins = relativePins(fen, defenderColor);
    const pinBySq = new Map(pins.map(p => [p.pinned, p]));
    const real = [], pinnedOut = [];
    for(const defSq of raw) {
        const pin = pinBySq.get(defSq);
        if(pin && !pin.raySquares.includes(targetSq)) {
            pinnedOut.push({ defender: defSq, defenderType: types[Math.abs(state.cells[fromSquare(defSq)])], ...pin });
        } else {
            real.push(defSq);
        }
    }
    return { real, pinnedOut };
}

// Helper for pin-aware SEE: checks if moving `sqIdx` off its square exposes a friendly king or higher-value piece along a slider ray.
function isPinnedOffTarget(cells, sqIdx, targetIdx, sideSign) {
    const pieceType = Math.abs(cells[sqIdx]);
    const pieceVal = PIECE_VAL[pieceType];
    if(pieceType === 6) return false;
    const f = sqIdx % 8, r = sqIdx >> 3;
    const tf = targetIdx % 8, tr = targetIdx >> 3;
    for(let d = 0; d < 4; d++) {
        const [dx, dy] = directions[d]; // pairs: (-1,-1),(-1,0),(-1,1),(0,-1) with opposite (-dx,-dy)
        // Skip if target lies on this exact line through sqIdx (moving along the pin line stays pinned/takes the pinner).
        const tdx = tf - f, tdy = tr - r;
        if(tdx * dy === tdy * dx) continue;
        const diag = dx !== 0 && dy !== 0;
        let sideA = null, sideB = null;
        for(let x = f + dx, y = r + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
            const c = cells[y * 8 + x];
            if(c) { sideA = c; break; }
        }
        for(let x = f - dx, y = r - dy; x >= 0 && x < 8 && y >= 0 && y < 8; x -= dx, y -= dy) {
            const c = cells[y * 8 + x];
            if(c) { sideB = c; break; }
        }
        if(!sideA || !sideB || Math.sign(sideA) === Math.sign(sideB)) continue;
        const enemy = Math.sign(sideA) === -sideSign ? Math.abs(sideA) : Math.abs(sideB);
        const friendly = Math.sign(sideA) === sideSign ? Math.abs(sideA) : Math.abs(sideB);
        const enemySlides = enemy === 5 || (diag ? enemy === 3 : enemy === 4);
        if(!enemySlides) continue;
        if(friendly === 6) return true;
        // Relative pin: moving piece exposes a queen/rook worth strictly more than the enemy slider (e.g. e3 pawn exposing Qe2 to Re8).
        if(PIECE_VAL[friendly] > PIECE_VAL[enemy] && PIECE_VAL[friendly] > pieceVal) return true;
    }
    return false;
}

function cheapestPinAwareAttacker(cells, targetIdx, sideSign) {
    const geo = geometry[targetIdx];
    const candidates = [];
    for(const s of geo.pawns[Number(sideSign < 0)]) if(cells[s] === sideSign) candidates.push(s);
    for(const s of geo.knights) if(cells[s] === sideSign * 2) candidates.push(s);
    for(let d = 0; d < 8; d++) for(const s of geo.rays[d]) {
        const c = cells[s];
        if(!c) continue;
        if(c === sideSign * 5 || c === sideSign * (directions[d][0] && directions[d][1] ? 3 : 4)) candidates.push(s);
        break;
    }
    for(const s of geo.kings) if(cells[s] === sideSign * 6) candidates.push(s);
    let bestSq = -1, bestVal = 999;
    for(const s of candidates) {
        if(isPinnedOffTarget(cells, s, targetIdx, sideSign)) continue;
        const val = PIECE_VAL[Math.abs(cells[s])];
        if(val < bestVal) { bestVal = val; bestSq = s; }
    }
    return bestSq;
}

/**
 * Pin-aware Static Exchange Evaluation (SEE) in pawns from the mover's perspective for moving `fromSq` -> `toSq`.
 * Properly respects BOTH absolute king pins and relative pins (e.g. e3 pinned to Qe2 by Re8), so:
 *   - ...Nxd4! evaluates to +1 (wins a free pawn because e3 is pinned!)
 *   - ...Qxe3?? evaluates to -8 (loses the queen to f2/Bd2!)
 */
export function pinAwareSee(fen, fromSq, toSq) {
    const state = stateFor(fen);
    const fromIdx = fromSquare(fromSq), toIdx = fromSquare(toSq);
    const moverCode = state.cells[fromIdx];
    if(!moverCode) return 0;
    const cells = state.cells.slice();
    const moverSign = Math.sign(moverCode);
    const moverType = Math.abs(moverCode);
    let capturedVal = PIECE_VAL[Math.abs(cells[toIdx])];
    // Handle en passant capture value.
    if(moverType === 1 && capturedVal === 0 && (fromIdx % 8) !== (toIdx % 8) && toIdx === state.ep) {
        capturedVal = 1;
        cells[toIdx + (moverSign > 0 ? -8 : 8)] = 0;
    }
    cells[fromIdx] = 0;
    cells[toIdx] = moverCode;

    const gains = [capturedVal];
    let currentTargetVal = PIECE_VAL[moverType];
    let side = -moverSign;
    for(let ply = 0; ply < 16; ply++) {
        const atk = cheapestPinAwareAttacker(cells, toIdx, side);
        if(atk < 0) break;
        const atkCode = cells[atk];
        const atkType = Math.abs(atkCode);
        // King cannot recapture if target is still defended by opponent!
        if(atkType === 6) {
            const oppBack = cheapestPinAwareAttacker(cells, toIdx, -side);
            if(oppBack >= 0) break;
        }
        gains.push(currentTargetVal - gains[gains.length - 1]);
        currentTargetVal = PIECE_VAL[atkType];
        cells[atk] = 0;
        cells[toIdx] = atkCode;
        side = -side;
    }
    for(let i = gains.length - 1; i > 0; i--) {
        gains[i - 1] = -Math.max(-gains[i - 1], gains[i]);
    }
    return gains[0];
}

export { chess, py };
