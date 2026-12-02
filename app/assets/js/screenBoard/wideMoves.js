// Verify one observed transition on the two ten-file boards the reader supports.
// No move search here: only try origins and destinations that actually changed.
export const WIDE_START = {
    8: 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR',
    10: 'r8r/1nbqkcabn1/pppppppppp/10/10/10/10/PPPPPPPPPP/1NBQKCABN1/R8R'
};

export function screenVariant(cols, rows) {
    if(cols === 8 && rows === 8) return 'chess';
    if(cols === 10 && rows === 8) return 'capablanca';
    if(cols === 10 && rows === 10) return 'grand';
    return null;
}

const white = ch => ch === ch.toUpperCase();
const square = (i, rows) => String.fromCharCode(97 + i % 10) + (rows - Math.floor(i / 10));

function reaches(board, from, to) {
    const piece = board[from], kind = piece.toLowerCase();
    const dx = to % 10 - from % 10, dy = Math.floor(to / 10) - Math.floor(from / 10);
    if(!dx && !dy) return false;
    if(kind === 'p') return Math.abs(dx) === 1 && dy === (white(piece) ? -1 : 1);
    if(kind === 'k') return Math.max(Math.abs(dx), Math.abs(dy)) === 1;
    if('nac'.includes(kind) && Math.abs(dx * dy) === 2) return true;
    if(!(dx && dy ? 'bqa'.includes(kind) && Math.abs(dx) === Math.abs(dy) : 'rqc'.includes(kind))) return false;
    const step = Math.sign(dx) + Math.sign(dy) * 10;
    for(let i = from + step; i !== to; i += step) if(board[i] !== '.') return false;
    return true;
}

export function wideInCheck(board, isWhite) {
    const king = board.indexOf(isWhite ? 'K' : 'k');
    return king >= 0 && board.some((ch, i) => ch !== '.' && white(ch) !== isWhite && reaches(board, i, king));
}

function availablePromotion(board, kind, isWhite) {
    if(!'qrbnac'.includes(kind)) return false;
    if(board.length === 80) return true;
    const piece = isWhite ? kind.toUpperCase() : kind;
    return board.filter(ch => ch === piece).length < ('rbn'.includes(kind) ? 2 : 1);
}

export function wideMove(before, after, fields, turnKnown) {
    const rows = before.length / 10, diff = [];
    for(let i = 0; i < before.length; i++) if(before[i] !== after[i]) diff.push(i);
    if(diff.length < 2 || diff.length > 4) return null;
    const castle = diff.length === 4;
    const to = diff.find(i => after[i] !== '.' && (!castle || after[i].toLowerCase() === 'k'));
    if(to === undefined) return null;
    const from = diff.find(i => after[i] === '.' && (diff.length === 2 || before[i] === after[to]));
    if(from === undefined) return null;
    const piece = before[from], kind = piece.toLowerCase(), isWhite = white(piece), mover = isWhite ? 'w' : 'b';
    if(turnKnown && fields[1] !== mover || wideInCheck(before, !isWhite)
        || wideInCheck(after, isWhite) || before[to] !== '.' && (white(before[to]) === isWhite || before[to].toLowerCase() === 'k')) return null;
    const target = square(to, rows), home = isWhite ? before.length - 10 : 0;
    const direction = isWhite ? -10 : 10, fileDelta = Math.abs(to % 10 - from % 10);
    let rights = fields[2], ep = '-', promotion = null;
    if(castle) {
        const short = to === home + 8, rook = isWhite ? 'R' : 'r';
        const rookFrom = home + (short ? 9 : 0), rookTo = home + (short ? 7 : 3);
        const right = short ? 'K' : 'Q', step = short ? 1 : -1;
        if(rows !== 8 || from !== home + 5 || !short && to !== home + 2
            || !rights.includes(isWhite ? right : right.toLowerCase()) || before[rookFrom] !== rook
            || after[rookFrom] !== '.' || after[rookTo] !== rook || wideInCheck(before, isWhite)) return null;
        for(let i = from + step; i !== rookFrom; i += step) if(before[i] !== '.') return null;
        const transit = before.slice();
        transit[from] = '.';
        for(let i = from + step; i !== to; i += step) {
            transit[i] = piece;
            if(wideInCheck(transit, isWhite)) return null;
            transit[i] = '.';
        }

    } else if(kind === 'p') {
        const advance = (Math.floor(to / 10) - Math.floor(from / 10)) * (isWhite ? -1 : 1);
        const rank = isWhite ? rows - Math.floor(to / 10) : 1 + Math.floor(to / 10);
        if(!fileDelta) {
            if(diff.length !== 2 || before[to] !== '.') return null;
            if(advance === 2) {
                if(rank !== (rows === 10 ? 5 : 4) || before[from + direction] !== '.') return null;
                if([-1, 1].some(dx => to % 10 + dx >= 0 && to % 10 + dx < 10 && after[to + dx] === (isWhite ? 'p' : 'P')))
                    ep = square(from + direction, rows);
            } else if(advance !== 1) return null;
        } else {
            if(fileDelta !== 1 || advance !== 1) return null;
            if(before[to] === '.') {
                if(diff.length !== 3 || fields[3] !== target || before[to - direction] !== (isWhite ? 'p' : 'P')
                    || after[to - direction] !== '.') return null;
            } else if(diff.length !== 2) return null;
        }
        if(after[to] !== piece) {
            promotion = after[to].toLowerCase();
            if(white(after[to]) !== isWhite || rank < 8 || !availablePromotion(before, promotion, isWhite)) return null;
        } else if(rank === rows) return null;
    } else if(diff.length !== 2 || after[to] !== piece || !reaches(before, from, to)) return null;

    if(kind === 'k') rights = rights.replace(isWhite ? /[KQ]/g : /[kq]/g, '');
    if(rows === 8) for(const [i, right] of [[0, 'q'], [9, 'k'], [70, 'Q'], [79, 'K']])
        if(i === from || i === to) rights = rights.replace(right, '');
    return { from: square(from, rows), to: target, mover, promotion, fields: [
        isWhite ? 'b' : 'w', rights || '-', ep, kind === 'p' || before[to] !== '.' ? 0 : Number(fields[4]) + 1,
        Number(fields[5]) + Number(!isWhite)
    ] };
}

// Independence has no Fairy worker. Check each resulting board with the same
// rules used to decide whether an observed change belongs in the move record.
export function wideRoots(board, fields) {
    const legal = new Set(), rows = board.length / 10, isWhite = fields[1] === 'w';
    const home = isWhite ? board.length - 10 : 0, direction = isWhite ? -10 : 10;
    for(let from = 0; from < board.length; from++) {
        const piece = board[from], kind = piece.toLowerCase();
        if(piece === '.' || white(piece) !== isWhite) continue;
        for(let to = 0; to < board.length; to++) {
            if(board[to] !== '.' && white(board[to]) === isWhite) continue;
            const castle = rows === 8 && kind === 'k' && from === home + 5 && (to === home + 2 || to === home + 8);
            if(kind === 'p') {
                if(to !== from + direction && to !== from + 2 * direction && !reaches(board, from, to)) continue;
            } else if(!castle && !reaches(board, from, to)) continue;
            const after = board.slice();
            after[from] = '.'; after[to] = piece;
            if(castle) {
                const short = to === home + 8;
                after[home + (short ? 9 : 0)] = '.';
                after[home + (short ? 7 : 3)] = isWhite ? 'R' : 'r';
            }
            if(kind === 'p' && to % 10 !== from % 10 && board[to] === '.') {
                if(fields[3] !== square(to, rows)) continue;
                after[to - direction] = '.';
            }
            const rank = isWhite ? rows - Math.floor(to / 10) : 1 + Math.floor(to / 10);
            for(const landing of kind === 'p' && rank >= 8 ? piece + (isWhite ? 'QRBNAC' : 'qrbnac') : piece) {
                after[to] = landing;
                const move = wideMove(board, after, fields, true);
                if(move) legal.add(move.from + move.to + (move.promotion || ''));
            }
        }
    }
    return legal;
}
