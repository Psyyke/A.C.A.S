const types = ' pnbrqk';
export const matrixPieceValues = [0, 100, 320, 330, 500, 900, 0];
const directions = [[-1,-1], [-1,0], [-1,1], [0,-1], [0,1], [1,-1], [1,0], [1,1]];
const knightSteps = [[1,2], [1,-2], [-1,2], [-1,-2], [2,1], [2,-1], [-2,1], [-2,-1]];
const inside = (file, rank) => file >= 0 && file < 8 && rank >= 0 && rank < 8;
const squareOf = square => (Number(square[1]) - 1) * 8 + square.charCodeAt(0) - 97;
const squareName = square => 'abcdefgh'[square % 8] + (Math.floor(square / 8) + 1);
const rays = Array.from({ length:64 }, (_, square) => directions.map(([dx, dy]) => {
    const targets = [];
    for(let file = square % 8 + dx, rank = Math.floor(square / 8) + dy; inside(file, rank); file += dx, rank += dy)
        targets.push(rank * 8 + file);
    return Uint8Array.from(targets);
}));
const jumps = Array.from({ length:64 }, (_, square) => [
    [[-1,1], [1,1]], [[-1,-1], [1,-1]], knightSteps, directions
].map(steps => Uint8Array.from(steps.flatMap(([dx, dy]) => {
    const file = square % 8 + dx, rank = Math.floor(square / 8) + dy;
    return inside(file, rank) ? [rank * 8 + file] : [];
}))));

export function matrixBoard(fen) {
    if(typeof fen !== 'string') throw new Error('Invalid personality matrix position.');
    const parts = fen.split(' '), ranks = parts[0]?.split('/');
    if(parts.length !== 6 || ranks.length !== 8 || !/^[wb]$/.test(parts[1])
        || !parts[2] || !/^(?:-|K?Q?k?q?)$/.test(parts[2]) || !/^(?:-|[a-h][36])$/.test(parts[3])
        || !/^\d+$/.test(parts[4]) || !/^[1-9]\d*$/.test(parts[5]))
        throw new Error('Invalid personality matrix position.');
    const pieces = new Int8Array(64);
    for(let row = 0; row < 8; row++) {
        if(/[1-8]{2}/.test(ranks[row])) throw new Error('Invalid personality matrix rank.');
        let file = 0;
        for(const token of ranks[row]) {
            if(/[1-8]/.test(token)) file += Number(token);
            else {
                const type = types.indexOf(token.toLowerCase());
                if(type < 1 || file >= 8) throw new Error('Invalid personality matrix piece.');
                pieces[(7 - row) * 8 + file++] = token === token.toUpperCase() ? type : -type;
            }
        }
        if(file !== 8) throw new Error('Invalid personality matrix rank.');
    }
    return { pieces, parts, color:parts[1] === 'w' ? 1 : -1 };
}

export function attackMatrix(pieces) {
    const attacks = new Uint8Array(64 * 64), counts = new Uint8Array(128);
    for(let from = 0; from < 64; from++) {
        const piece = pieces[from], type = Math.abs(piece);
        if(!piece) continue;
        const offset = from * 64, colorOffset = piece > 0 ? 0 : 64;
        const add = target => { attacks[offset + target] = 1; counts[colorOffset + target]++; };
        if(type === 1 || type === 2 || type === 6) {
            const kind = type === 1 ? Number(piece < 0) : type === 2 ? 2 : 3;
            for(const target of jumps[from][kind]) add(target);
        } else for(let direction = 0; direction < 8; direction++) {
            const [dx, dy] = directions[direction];
            if(type === 3 && (!dx || !dy) || type === 4 && dx && dy) continue;
            for(const target of rays[from][direction]) {
                add(target);
                if(pieces[target]) break;
            }
        }
    }
    return { attacks, counts };
}

export function matrixSummary(pieces, graph, color) {
    const own = [], pawns = [], enemyPawns = [], files = new Uint8Array(8);
    let king = -1, opponentKing = -1, bishops = 0, material = 0;
    for(let square = 0; square < 64; square++) {
        const piece = pieces[square], type = Math.abs(piece);
        if(!piece) continue;
        if(Math.sign(piece) === color) {
            own.push(square); material += matrixPieceValues[type];
            if(type === 1) { pawns.push(square); files[square % 8]++; }
            if(type === 3) bishops++;
            if(type === 6) king = square;
        } else {
            if(type === 1) enemyPawns.push(square);
            if(type === 6) opponentKing = square;
        }
    }
    const relativeRank = square => color > 0 ? Math.floor(square / 8) : 7 - Math.floor(square / 8);
    const ownOffset = color > 0 ? 0 : 64, enemyOffset = color > 0 ? 64 : 0;
    let activity = 0, center = 0, space = 0, threats = 0, kingAttack = 0;
    for(let target = 0; target < 64; target++) {
        const count = graph.counts[ownOffset + target];
        activity += count;
        if(target === 27 || target === 28 || target === 35 || target === 36) center += count;
        if(count && relativeRank(target) >= 4) space++;
        if(opponentKing >= 0 && Math.max(Math.abs(target % 8 - opponentKing % 8),
            Math.abs(Math.floor(target / 8) - Math.floor(opponentKing / 8))) <= 1) kingAttack += count;
    }
    let outposts = 0, openFiles = 0, seventh = 0;
    for(const square of own) {
        const type = Math.abs(pieces[square]);
        if(type === 4) {
            if(!files[square % 8]) openFiles++;
            if(relativeRank(square) === 6) seventh++;
        }
        if((type === 2 || type === 3) && relativeRank(square) >= 4
            && pawns.some(pawn => graph.attacks[pawn * 64 + square])
            && !enemyPawns.some(pawn => Math.abs(pawn % 8 - square % 8) === 1
                && relativeRank(pawn) > relativeRank(square))) outposts++;
        for(let target = 0; target < 64; target++) {
            if(graph.attacks[square * 64 + target] && pieces[target]
                && Math.sign(pieces[target]) !== color && Math.abs(pieces[target]) !== 6) {
                threats++; break;
            }
        }
    }
    const weak = files.reduce((sum, count, file) => sum + Math.max(0, count - 1)
        + (count && !files[file - 1] && !files[file + 1] ? count : 0), 0);
    const passed = pawns.filter(square => !enemyPawns.some(enemy => Math.abs(enemy % 8 - square % 8) <= 1
        && relativeRank(enemy) > relativeRank(square)))
        .reduce((sum, square) => sum + (relativeRank(square) + 1) / 7, 0);
    const shelter = king < 0 ? 0 : pawns.filter(pawn => Math.abs(pawn % 8 - king % 8) <= 1
        && relativeRank(pawn) > relativeRank(king) && relativeRank(pawn) <= relativeRank(king) + 2).length;
    return { activity:activity / 80, center:center / 12, space:space / 32, pawnStructure:-weak / 8,
        passedPawns:passed / 4, bishopPair:Number(bishops >= 2), openFiles:openFiles / 2, outposts:outposts / 2,
        rookSeventh:seventh / 2, kingSafety:king < 0 ? 0 : -graph.counts[enemyOffset + king] + shelter / 3,
        kingAttack:kingAttack / 12, kingActivity:king < 0 ? 0
            : (7 - Math.abs(king % 8 - 3.5) - Math.abs(Math.floor(king / 8) - 3.5)) / 7,
        threats:threats / 8, material, king, opponentKing };
}

export function matrixMove(board, move) {
    const pieces = board.pieces.slice(), parts = board.parts.slice(), from = squareOf(move.from), to = squareOf(move.to);
    const color = board.color, type = types.indexOf(move.piece);
    pieces[from] = 0;
    pieces[to] = color * types.indexOf(move.promotion || move.piece);
    if(move.flags.includes('e')) pieces[to - color * 8] = 0;
    if(move.flags.includes('k')) { pieces[to - 1] = pieces[to + 1]; pieces[to + 1] = 0; }
    if(move.flags.includes('q')) { pieces[to + 1] = pieces[to - 2]; pieces[to - 2] = 0; }
    let rights = parts[2].replace('-', '');
    if(type === 6) rights = rights.replace(color > 0 ? /[KQ]/g : /[kq]/g, '');
    for(const [square, right] of [['a1','Q'], ['h1','K'], ['a8','q'], ['h8','k']]) {
        const own = (right === right.toUpperCase()) === (color > 0);
        if(own && move.from === square || !own && move.to === square) rights = rights.replace(right, '');
    }
    parts[2] = rights || '-';
    parts[3] = move.flags.includes('b') ? squareName(to - color * 8) : '-';
    parts[4] = String(type === 1 || move.captured ? 0 : Number(parts[4]) + 1);
    parts[5] = String(Number(parts[5]) + Number(color < 0));
    parts[1] = color > 0 ? 'b' : 'w';
    return { pieces, parts, color:-color, from, to };
}

export function matrixFen(board) {
    const ranks = [];
    for(let rank = 7; rank >= 0; rank--) {
        let line = '', empty = 0;
        for(let file = 0; file < 8; file++) {
            const piece = board.pieces[rank * 8 + file];
            if(!piece) empty++;
            else {
                if(empty) { line += empty; empty = 0; }
                const type = types[Math.abs(piece)];
                line += piece > 0 ? type.toUpperCase() : type;
            }
        }
        if(empty) line += empty;
        ranks.push(line);
    }
    return [ranks.join('/'), ...board.parts.slice(1)].join(' ');
}
