import { Chess, SQUARES } from '../../libraries/chessjs/chess.js';
import CaptureExchange from '../../../js/misc/captureExchange.js';
import { effectiveDefenders } from '../binprop-chess.js';

// Checks what a reply says about one piece's state on the board: hanging, loose or pinned.

const TYPES = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k', piece: null };
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const OWNER = String.raw`(?:the|your|my|our|their|that|this|white's|black's|(?:the\s+)?opponent's|white|black)`;
const ADJECTIVE = String.raw`(?:poor|lone|last|extra|backward|isolated|passed|doubled|advanced|central|whole|[a-h]-|light-squared|dark-squared)`;
const NOUN = String.raw`(?:pawn|knight|bishop|rook|queen|king|piece)`;
const PIECE = String.raw`(?:(?:${OWNER})\s+)?(?:${ADJECTIVE}\s+)*(?:${NOUN}(?:\s+(?:on|at)\s+[a-h][1-8])?|[a-h][1-8][- ]${NOUN})(?![\w-])|\b[a-h][1-8](?![\w-])`;
const SOFTENER = String.raw`(?:(?:still|now|already|just|simply|basically|completely|totally|quite|pretty|left|kind of|a bit|a little|clearly|actually|really|also|too|very|somewhat|slightly|fairly|rather|currently)\s+)*`;
const LOOSE = String.raw`(?:hanging|loose|undefended|unprotected|unguarded|en prise)`;
// "the bishop on c4, which is pinned" says the same as "the bishop on c4 is pinned".
const LINK = String.raw`(?:,?\s+(?:which|that|who))?`;

const claims = [
    { kind: 'state', pattern: new RegExp(String.raw`(${PIECE})${LINK}\s+(?:is|looks|seems|stays|remains|sits|'s)\s+${SOFTENER}(${LOOSE})\b`, 'gi') },
    { kind: 'state', pattern: new RegExp(String.raw`\b(?:leaves?|leaving|left)\s+(${PIECE})\s+${SOFTENER}(${LOOSE})\b`, 'gi') },
    { kind: 'state', pattern: new RegExp(String.raw`(${PIECE})\s+(hangs)(?=\s*(?:[.,;:!?]|$|\s+(?:to|now|here|there|again|too|and|but|so|because|since)\b))`, 'gi') },
    { kind: 'state', pattern: new RegExp(String.raw`\b(hangs)\s+(${PIECE})`, 'gi'), swapped: true },
    { kind: 'state', pattern: new RegExp(String.raw`\b(?:the|that|this|your|their)\s+(?:(?:one|only)\s+)?(loose|hanging|undefended|unprotected|unguarded)\s+(${NOUN}(?:\s+on\s+[a-h][1-8])?)\b`, 'gi'), swapped: true },
    { kind: 'pin', pattern: new RegExp(String.raw`\b(pins?|pinning)\s+(${PIECE})`, 'gi'), swapped: true },
    { kind: 'pin', pattern: new RegExp(String.raw`\b(pin)\s+on\s+(${PIECE})`, 'gi'), swapped: true },
    { kind: 'pin', pattern: new RegExp(String.raw`(${PIECE})${LINK}\s+(?:is|are|'s|stays|remains|looks)\s+${SOFTENER}(pinned)\b`, 'gi') },
    { kind: 'pin', pattern: new RegExp(String.raw`\b(?:leaves?|leaving|left|keeps?|keeping)\s+(${PIECE})\s+${SOFTENER}(pinned)\b`, 'gi') },
    { kind: 'pin', pattern: new RegExp(String.raw`\b(?:the|that|this|your|their)\s+(pinned)\s+(${NOUN}(?:\s+on\s+[a-h][1-8])?)\b`, 'gi'), swapped: true }
];

// Words that put the claim on a later, imagined or conditional board. Leading conditions reach across clauses, modals only within one.
const condition = /\b(?:if|after|once|when|whenever|unless|until|before|imagine|suppose|otherwise|instead)\b/i;
const modal = /\b(?:would|could|might|will|can|may|then|next|later|soon|eventually|allows?|allowing|lets?|letting|threat\w*|try\w*|want\w*|aim\w*|going to|about to|risk\w*|chance|plan\w*|idea)\b/i;
const clauseOf = text => text.split(/[,;:]|\b(?:and|but|so|while|because|since|though|although|whereas)\b/i).at(-1);
const negated = /(?:\b(?:not|never|no longer|no|nothing|none|hardly|barely)\b|n't)\s+(?:\w+\s+){0,2}$/i;
const pastTense = /\b(?:was|were|had been|hung)\b/i;
const pieceMove = /(?<![\w-])([KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=?[QRBN])?|O-O(?:-O)?)[+#]?(?![\w-])/g;
const ownerColor = (text, playerColor) => {
    const owner = (text.match(new RegExp(String.raw`^(${OWNER})\s`, 'i'))?.[1] || '').toLowerCase();
    if(/^(?:your|my|our)$/.test(owner)) return playerColor || null;
    if(/^(?:their|(?:the\s+)?opponent's)$/.test(owner)) return playerColor ? (playerColor === 'w' ? 'b' : 'w') : null;
    if(/^white/.test(owner)) return 'w';
    if(/^black/.test(owner)) return 'b';
    return null;
};

function describe(text, playerColor) {
    const noun = text.match(new RegExp(String.raw`\b(${NOUN})\b`, 'i'))?.[1].toLowerCase();
    const square = text.match(/\b([a-h][1-8])\b/i)?.[1].toLowerCase() || null;
    return { type: noun ? TYPES[noun] : undefined, square, color: ownerColor(text, playerColor) };
}

const at = (board, square) => { try { return board.get(square) || null; } catch { return null; } };
const fits = (piece, { type, color }) => piece && (!type || piece.type === type) && (!color || piece.color === color);

// Which pieces the words could mean on this board. An unnamed square falls back to the nearest one named earlier.
function candidates(board, piece, before) {
    if(piece.square) {
        const found = at(board, piece.square);
        return fits(found, piece) && (piece.type !== undefined || found) ? [{ square: piece.square, ...found }] : [];
    }
    if(!piece.type) return [];
    const earlier = [...before.matchAll(/\b([a-h][1-8])\b/gi)].map(match => match[1].toLowerCase()).reverse()
        .find(square => fits(at(board, square), piece));
    if(earlier) return [{ square: earlier, ...at(board, earlier) }];
    return SQUARES.filter(square => fits(at(board, square), piece)).map(square => ({ square, ...at(board, square) }));
}

const files = 'abcdefgh';
const coords = square => [files.indexOf(square[0]), Number(square[1]) - 1];
const name = (x, y) => x >= 0 && x < 8 && y >= 0 && y < 8 ? files[x] + (y + 1) : null;
const LINES = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

// A real pin: an enemy slider, then this piece, then a more valuable piece of its own side, on one line.
function pinned(board, square, piece) {
    const [x, y] = coords(square);
    for(const [dx, dy] of LINES) {
        const look = sign => {
            for(let step = 1; step < 8; step++) {
                const to = name(x + dx * sign * step, y + dy * sign * step);
                if(!to) return null;
                if(at(board, to)) return at(board, to);
            }
            return null;
        };
        const slider = look(1), shielded = look(-1);
        const slides = slider && (slider.type === 'q' || slider.type === (dx && dy ? 'b' : 'r'));
        if(!slides || slider.color === piece.color || shielded?.color !== piece.color) continue;
        if(shielded.type === 'k' || VALUES[shielded.type] > VALUES[piece.type]) return true;
    }
    return false;
}

function holds(kind, word, board, fen, square, piece) {
    if(piece.type === 'k') return kind !== 'pin';
    if(kind === 'pin') return pinned(board, square, piece);
    const exchange = new CaptureExchange(fen);
    const defended = exchange.attackersTo(SQUARES.indexOf(square), piece.color).length > 0;
    if(/^(?:loose|undefended|unprotected|unguarded)$/i.test(word)) return !defended;
    return (exchange.captureLoss(square) ?? 1) > 0;
}

// Boards the sentence could mean: the one on screen, plus the board after any move it names that can be played now.
function boardsFor(fen, sentence) {
    const boards = [{ board: new Chess(fen), fen }];
    for(const [san] of sentence.matchAll(pieceMove)) {
        try {
            const board = new Chess(fen);
            if(board.move(san.replace(/[+#]$/, ''))) boards.push({ board, fen: board.fen() });
        } catch {}
    }
    return boards;
}

const withTurn = (fen, turn) => { const fields = fen.split(' '); fields[1] = turn; fields[3] = '-'; return fields.join(' '); };

// "f6 hangs the knight on g5" when f6 is already on the board and that knight is the other side's:
// a move only hangs its own side's pieces, so the reply mixed up attacking and hanging.
function hangsForeignPiece(board, before, piece) {
    if(piece.color) return false;
    const lead = before.match(/(?:^|[\s(])([KQRBN]?[a-h]?[1-8]?x?([a-h][1-8]))(?:=?[QRBN])?[+#]?\s+(?:(?:just|simply|also|basically|now|then|really|actually)\s+)*$/);
    if(!lead) return false;
    const mover = at(board, lead[2]);
    if(!mover || mover.type !== (/^[KQRBN]/.test(lead[1]) ? lead[1][0].toLowerCase() : 'p')) return false;
    const found = candidates(board, piece, '');
    return found.length > 0 && found.every(other => other.color !== mover.color);
}

// "hangs the knight to Nxc6" when Nxc6 is only a trade: the capture wins nothing and uncovers no new target.
// The uncovered check matters, since a capture that opens a line onto another piece is a real tactic.
function emptyCapture(fen, san, piece) {
    if(/[+#=]/.test(san)) return false;
    for(const turn of ['w', 'b']) {
        const start = withTurn(fen, turn);
        const board = new Chess(start);
        let move;
        try { move = board.move(san); } catch { continue; }
        if(!move) continue;
        const square = move.to;
        if(!move.captured || piece.square && piece.square !== square || piece.type && piece.type !== move.captured
            || piece.color && piece.color === move.color) return false;
        if(VALUES[move.captured] - (new CaptureExchange(board.fen()).captureLoss(square) ?? 0) > 0) return false;
        // Compare with the capture square empty on both boards, so only lines opened by leaving the origin count.
        const cleared = (chess, ...squares) => { const copy = new Chess(chess.fen()); squares.forEach(at => copy.remove(at)); return new CaptureExchange(copy.fen()); };
        const before = cleared(new Chess(start), square), opened = cleared(board, square);
        return !SQUARES.some(other => other !== square && board.get(other) && board.get(other).color !== move.color
            && (opened.captureLoss(other) ?? 0) > Math.max(0, before.captureLoss(other) ?? 0));
    }
    return false;
}

// "hangs the queen to Ng4" when Ng4 only attacks it: every such piece can still step to a safe square.
function quietAttack(fen, san, piece) {
    if(/[x+#=]/.test(san)) return false;
    for(const turn of ['w', 'b']) {
        const board = new Chess(withTurn(fen, turn));
        let move;
        try { move = board.move(san); } catch { continue; }
        if(!move) continue;
        const color = piece.color || (move.color === 'w' ? 'b' : 'w');
        if(color === move.color) return false;
        const replies = new Chess(withTurn(board.fen(), color));
        const targets = SQUARES.filter(square => (!piece.square || piece.square === square) && fits(at(replies, square), { ...piece, color }));
        const safe = square => (new CaptureExchange(replies.fen()).captureLoss(square) ?? 1) <= 0
            || replies.moves({ square, verbose: true }).some(reply => {
                const next = new Chess(replies.fen());
                next.move(reply);
                return (new CaptureExchange(next.fen()).captureLoss(reply.to) ?? 1) <= 0;
            });
        return targets.length > 0 && targets.every(safe);
    }
    return false;
}

/** True when a sentence says an actually undefended piece is "not short of cover" OR a pawn-defended safe piece is "not defended well". */
function wrongSafeClaim(plain, { fen, playerColor = '' } = {}) {
    if(!fen) return false;
    const board = new Chess(fen);
    const exchange = new CaptureExchange(fen);
    if(/\bnot\s+(?:short\s+of\s+cover|undefended|unguarded|unprotected)\b/i.test(plain)) {
        const rx = new RegExp(String.raw`(${PIECE})\s+(?:is|'s)\s+not\s+(?:short\s+of\s+cover|undefended|unguarded|unprotected)\b`, 'gi');
        for(const match of plain.matchAll(rx)) {
            const before = plain.slice(0, match.index);
            if(condition.test(before) || pastTense.test(before)) continue;
            const piece = describe(match[1], playerColor);
            const found = candidates(board, piece, before);
            if(found.length && found.every(p => p.type !== 'k' && exchange.attackersTo(SQUARES.indexOf(p.square), p.color).length === 0)) return true;
        }
    }
    if(/\b(?:not\s+defended\s+well|poorly\s+defended|barely\s+defended)\b/i.test(plain)) {
        const rx = new RegExp(String.raw`(${PIECE})(?:\s+(?:is|'s)\s+(?:the\s+one\s+piece\s+that(?:'s|\s+is)\s+)?)?(?:not\s+defended\s+well|poorly\s+defended|barely\s+defended)\b`, 'gi');
        for(const match of plain.matchAll(rx)) {
            const before = plain.slice(0, match.index);
            if(condition.test(before) || pastTense.test(before)) continue;
            const piece = describe(match[1], playerColor);
            const found = candidates(board, piece, before);
            if(found.length && found.every(p => p.type !== 'k'
                && exchange.attackersTo(SQUARES.indexOf(p.square), p.color).some(i => at(board, SQUARES[i])?.type === 'p')
                && (exchange.captureLoss(p.square) ?? 0) <= 0)) return true;
        }
    }
    // "eat/take/win your c3 pawn for free" when c3 IS defended by a same-or-lower-value piece (e.g. b2 pawn)!
    if(/\b(?:takes?|eats?|wins?|grabs?|captures?|snatches?)\s+[^.!?]{0,36}\bfor\s+free\b/i.test(plain)) {
        const freeRx = new RegExp(String.raw`\b(?:takes?|eats?|wins?|grabs?|captures?|snatches?)\s+(${PIECE})\s+for\s+free\b`, 'gi');
        for(const match of plain.matchAll(freeRx)) {
            const before = plain.slice(0, match.index);
            if(condition.test(before) || pastTense.test(before)) continue;
            const piece = describe(match[1], playerColor);
            const found = candidates(board, piece, before);
            // Pin-aware: only reject "for free" if the square has a REAL (unpinned!) same-or-lower-value defender!
            if(found.length && found.every(p => p.type !== 'k'
                && effectiveDefenders(fen, p.square, p.color).real.some(sqDef => VALUES[at(board, sqDef)?.type] <= VALUES[p.type]))) return true;
        }
    }
    return false;
}

/** True when a sentence says a piece on the current board is hanging, loose or pinned and no reading of it is. */
export function wrongPieceClaim(plain, options = {}) {
    return wrongStateClaim(plain, options) || wrongSafeClaim(plain, options) || wrongForkClaim(plain, options) || wrongExchangeClaim(plain, options);
}

const other = color => color === 'w' ? 'b' : 'w';

// Boards a tactic claim could mean: the one on screen, after any named move by either side, and along the named line.
// A claim about a threat may also mean the board after any one move of the side making it.
function claimBoards(fen, sentence, threatBy = []) {
    const boards = [fen];
    const sans = [...sentence.matchAll(pieceMove)].map(([san]) => san.replace(/[+#]$/, ''));
    const play = (start, san) => { try { const board = new Chess(start); return board.move(san) ? board.fen() : null; } catch { return null; } };
    for(const san of sans) for(const turn of ['w', 'b']) { const next = play(withTurn(fen, turn), san); if(next) boards.push(next); }
    let line = fen;
    for(const san of sans) {
        const next = play(line, san) || play(withTurn(line, other(line.split(' ')[1])), san);
        if(!next) break;
        boards.push(line = next);
    }
    for(const color of threatBy) {
        try { for(const move of new Chess(withTurn(fen, color)).moves({ verbose: true })) boards.push(play(withTurn(fen, color), move.san)); } catch {}
    }
    return boards.filter(Boolean);
}

// For every piece, the squares of the enemy pieces it attacks right now.
function attackMap(boardFen) {
    const board = new Chess(boardFen), exchange = new CaptureExchange(boardFen), hits = new Map();
    for(const square of SQUARES) {
        const piece = at(board, square);
        if(!piece) continue;
        for(const from of exchange.attackersTo(SQUARES.indexOf(square), other(piece.color))) {
            const attacker = SQUARES[from];
            hits.set(attacker, [...(hits.get(attacker) || []), square]);
        }
    }
    return { board, hits };
}

const sideOf = (word, playerColor) => {
    const side = String(word || '').toLowerCase();
    if(/^(?:you|your|we|our|i|my)$/.test(side)) return playerColor ? [playerColor] : ['w', 'b'];
    if(/^(?:they|their|them|opponent|opponent's)$/.test(side)) return playerColor ? [other(playerColor)] : ['w', 'b'];
    if(/^white/.test(side)) return ['w'];
    if(/^black/.test(side)) return ['b'];
    return ['w', 'b'];
};
const SIDE_WORD = /\b(you|your|we|our|i|my|they|their|them|opponent's|opponent|white's|white|black's|black)\b/gi;
const lastSide = text => [...text.matchAll(SIDE_WORD)].at(-1)?.[1];
const skipped = (before, word) => negated.test(before) || /\b(?:not|never|no longer)\b|n't/i.test(word) || /\b(?:if|unless|whether)\b/i.test(clauseOf(before));

// "Nc7 forks the king and rook": some piece on that board, or after a move the sentence names, really hits both.
function wrongForkClaim(plain, { fen, playerColor = '' } = {}) {
    if(!fen || !/\bfork/i.test(plain)) return false;
    for(const match of plain.matchAll(/\b(forks?|forking)\b(\s+on\s+([a-h][1-8]))?/gi)) {
        const before = plain.slice(0, match.index);
        if(skipped(before, match[0])) continue;
        const clause = clauseOf(before);
        const rest = plain.slice(match.index + match[0].length).split(/[.;:!?]|,\s+(?:so|but|which|while)\b|\s+(?:so|but|because|while|since)\s/i)[0];
        const forkSquare = match[3]?.toLowerCase();
        const lead = [...clause.matchAll(pieceMove)].at(-1)?.[1];
        // "The knight on e5 forks" or "a knight fork", never "your queen walks into a fork".
        const leadPiece = clause.match(new RegExp(String.raw`\b(${NOUN})(?:\s+on\s+([a-h][1-8]))?\s+(?:(?:can|could|would|will|then|also|now|just|might|still)\s+)*$`, 'i'));
        const forker = {
            square: forkSquare || (lead && !lead.startsWith('O') ? lead.match(/[a-h][1-8]/g).at(-1) : leadPiece?.[2]?.toLowerCase()) || null,
            type: lead ? (/^[KQRBN]/.test(lead) ? lead[0].toLowerCase() : 'p') : leadPiece && TYPES[leadPiece[1].toLowerCase()] || null
        };
        let owner = null;
        const named = [...rest.matchAll(new RegExp(String.raw`(?:\b(${OWNER})\s+)?\b(?:(${NOUN})(?:\s+on\s+([a-h][1-8]))?|([a-h][1-8])\b)`, 'gi'))].map(target => {
            owner = target[1] ? ownerColor(`${target[1]} `, playerColor) : owner;
            return { type: target[2] ? TYPES[target[2].toLowerCase()] : undefined, square: (target[3] || target[4])?.toLowerCase() || null, color: owner };
        });
        // "A fork is a double attack" talks about the idea, not this board.
        if(!forker.square && !forker.type && !named.length) continue;
        // "it can take f7 and fork..." or "It takes their knight on d7 and forks..." describes a 1-move fork across "and".
        const describedMove = /\b(?:can|could|would|will|might|may|takes?|taking|captures?|capturing|grabs?|grabbing|moves?|moving|jumps?|jumping|lands?|landing|plays?|playing)\b[^.!?]*$/i.test(before);
        const threat = modal.test(clause) || describedMove || /\b(?:threat\w*|set\w* up|ideas?|chance|allow\w*|lets?|for|into|heading|aim\w*|looking|eyeing|wants?|tries|trying|avoid\w*|watch\w*|careful|beware|danger\w*)\b/i.test(clause);
        const holds = claimBoards(fen, plain, threat ? ['w', 'b'] : []).some(boardFen => {
            const { board, hits: map } = attackMap(boardFen);
            return [...map].some(([square, targets]) => {
                const piece = at(board, square);
                if(forker.square && forker.square !== square || forker.type && forker.type !== piece.type) return false;
                const hits = targets.map(target => ({ square: target, ...at(board, target) }));
                if(hits.length < 2) return false;
                if(!named.length) return hits.filter(hit => hit.type !== 'p').length >= 2;
                return named.every(target => hits.some(hit => fits(hit, target) && (!target.square || target.square === hit.square)));
            });
        });
        if(!holds) return true;
    }
    return false;
}

const minors = (board, color) => SQUARES.filter(square => { const piece = at(board, square); return piece?.color === color && /^[nb]$/.test(piece.type); }).length;
const rooks = (board, color) => SQUARES.filter(square => { const piece = at(board, square); return piece?.color === color && piece.type === 'r'; }).length;

// A rook can be lost for a minor piece when a pawn or minor piece hits it, or when it takes a guarded minor piece itself.
function exchangeInPlay(boardFen, loser) {
    const { board, hits } = attackMap(boardFen);
    const rook = square => at(board, square)?.color === loser && at(board, square).type === 'r';
    return [...hits].some(([from, targets]) => rook(from) && targets.some(target => /^[nb]$/.test(at(board, target).type))
        || /^[pnb]$/.test(at(board, from).type) && at(board, from).color !== loser && targets.some(rook));
}

// "You lose the exchange" in what is really an even rook trade: no rook of that side can go for a minor piece.
function wrongExchangeClaim(plain, { fen, playerColor = '' } = {}) {
    if(!fen || !/\bexchange\b/i.test(plain)) return false;
    const action = /\b(lose|loses|losing|drop|drops|dropping|give|gives|giving|sacrifice|sacrifices|sacrificing|sac|sacs|win|wins|winning|pick|picks|picking|grab|grabs|grabbing|cost|costs|costing)\s+(?:(you|them|white|black|us|me)\s+)?(?:up\s+)?the\s+exchange\b/gi;
    const state = /\b(up|down|ahead|behind)\s+(?:by\s+)?(?:the|an)\s+exchange\b|\b(?:the|an)\s+exchange\s+(up|down|ahead|behind)\b/gi;
    for(const match of plain.matchAll(action)) {
        const before = plain.slice(0, match.index);
        if(skipped(before, match[0])) continue;
        const verb = match[1].toLowerCase();
        const subject = /^cost/.test(verb) ? match[2] || 'you' : lastSide(clauseOf(before));
        const sides = sideOf(subject, playerColor);
        const losers = /^(?:win|pick|grab)/.test(verb) ? sides.map(other) : sides;
        const threat = modal.test(clauseOf(before)) || /\b(?:threat\w*|risk\w*)\b/i.test(clauseOf(before));
        const boards = claimBoards(fen, plain, threat ? ['w', 'b'] : []);
        if(!boards.some(boardFen => losers.some(loser => exchangeInPlay(boardFen, loser)))) return true;
    }
    for(const match of plain.matchAll(state)) {
        const before = plain.slice(0, match.index);
        if(skipped(before, match[0])) continue;
        const down = /^(?:down|behind)$/i.test(match[1] || match[2]);
        const sides = sideOf(lastSide(clauseOf(before)), playerColor);
        const holds = claimBoards(fen, plain).some(boardFen => {
            const board = new Chess(boardFen);
            return sides.some(side => {
                const [behind, ahead] = down ? [side, other(side)] : [other(side), side];
                return rooks(board, ahead) > rooks(board, behind) && minors(board, behind) > minors(board, ahead);
            });
        });
        if(!holds) return true;
    }
    return false;
}

function wrongStateClaim(plain, { fen, playerColor = '' } = {}) {
    if(!fen || !/\b(?:hang\w*|loose|undefended|unprotected|unguarded|en prise|pin\w*)\b/i.test(plain)) return false;
    let boards;
    try { boards = boardsFor(fen, plain); } catch { return false; }
    for(const { kind, pattern, swapped } of claims) for(const match of plain.matchAll(pattern)) {
        const [pieceText, word] = swapped ? [match[2], match[1]] : [match[1], match[2]];
        const before = plain.slice(0, match.index);
        const after = plain.slice(match.index + match[0].length);
        if(condition.test(before) || modal.test(clauseOf(before)) || negated.test(before)
            || kind === 'pin' && /\b(?:break\w*|escap\w*|releas\w*|out of|undo\w*|unpin\w*|end\w*|lift\w*|get\w* rid of)\s+(?:the\s+|that\s+|this\s+|a\s+)?$/i.test(before) || /\b(?:not|never|no longer)\b|n't/i.test(match[0])
            || pastTense.test(match[0]) || /^\s*,?\s*(?:if|once|after|when|unless|until)\b/i.test(after)) continue;
        const piece = describe(pieceText, playerColor);
        if(swapped && /^hangs$/i.test(word) && hangsForeignPiece(boards[0].board, before, piece)) return true;
        // "hangs f4 to Qe5+" names a concrete move. Only a plain capture of that piece can be judged here.
        const named = after.match(/^\s+to\s+(?:\.\.\.\s*)?((?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|O-O)\S*)/);
        if(named) {
            const san = named[1].replace(/[.,;:!?]+$/, '');
            if(kind === 'state' && !/^(?:loose|undefended|unprotected|unguarded)$/i.test(word)
                && (emptyCapture(fen, san, piece) || quietAttack(fen, san, piece))) return true;
            continue;
        }
        let judged = false, true_ = false;
        for(const { board, fen: boardFen } of boards) for(const found of candidates(board, piece, before)) {
            judged = true;
            if(holds(kind, word, board, boardFen, found.square, found)) true_ = true;
        }
        if(judged && !true_) return true;
    }
    return false;
}
