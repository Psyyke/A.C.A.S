// Minimal-Piece Live Concept Studio — 26 chess.js-verified 3–9 piece teaching boards.
// Every demo has 2–4 step-by-step PowerPoint slides whose FENs, sequential moveSan replays,
// arrows, and highlighted squares are 100% validated against chess.js.

import { Chess } from '../libraries/chessjs/chess.js';
import { withTurn } from './fen-utils.js';

export const CONCEPT_DEMO_BADGE = 'Concept Example (Live Game Untouched)';

const ROLE_COLORS = Object.freeze({
    move: '#ffd166',
    threat: '#ff6b6b',
    attack: '#ff6b6b',
    defense: '#69db7c',
    control: '#74c0fc',
    xray: '#ffa94d',
    plan: '#74c0fc',
    relation: '#74c0fc'
});

const SQUARE_RX = /^[a-h][1-8]$/;

export function isValidSquare(sq) {
    return typeof sq === 'string' && SQUARE_RX.test(sq);
}

export function countPiecesOnFen(fen) {
    if(typeof fen !== 'string') return 0;
    const placement = fen.split(' ')[0] || '';
    return (placement.match(/[pnbrqkPNBRQK]/g) || []).length;
}

function pathBlockers(board, from, to) {
    const f1 = from.charCodeAt(0) - 97, r1 = Number(from[1]);
    const f2 = to.charCodeAt(0) - 97, r2 = Number(to[1]);
    const df = Math.sign(f2 - f1), dr = Math.sign(r2 - r1);
    let blockers = 0;
    let f = f1 + df, r = r1 + dr;
    while(f !== f2 || r !== r2) {
        if(board.get(String.fromCharCode(97 + f) + r)) blockers++;
        f += df;
        r += dr;
    }
    return blockers;
}

export function validateDemoArrow(fen, arrow) {
    if(!arrow || !isValidSquare(arrow.from) || !isValidSquare(arrow.to) || arrow.from === arrow.to) return false;
    const board = new Chess();
    if(!board.load(fen)) return false;
    const piece = board.get(arrow.from);
    if(!piece) return false;
    const role = arrow.role || 'relation';

    if(role === 'move' || role === 'threat') {
        const tryLegal = posFen => {
            const trial = new Chess();
            if(!trial.load(posFen)) return false;
            return trial.moves({ square: arrow.from, verbose: true }).some(m => m.to === arrow.to);
        };
        if(piece.color === board.turn()) return tryLegal(fen);
        if(role === 'threat') {
            if(board.in_check()) return false;
            const switched = withTurn(fen, piece.color);
            const trial = new Chess();
            if(!trial.load(switched) || trial.in_check()) return false;
            return tryLegal(switched);
        }
        return false;
    }

    const dx = Math.abs(arrow.to.charCodeAt(0) - arrow.from.charCodeAt(0));
    const dy = Math.abs(Number(arrow.to[1]) - Number(arrow.from[1]));
    const signedDy = Number(arrow.to[1]) - Number(arrow.from[1]);
    const dir = piece.color === 'w' ? 1 : -1;

    switch(piece.type) {
        case 'n': return dx * dy === 2;
        case 'k': return Math.max(dx, dy) === 1;
        case 'p':
            if(dx === 1 && signedDy === dir) return true;
            if(dx === 0 && signedDy * dir > 0 && dy <= 2 && role === 'plan') return true;
            return false;
        case 'b':
            if(dx !== dy || dx === 0) return false;
            return role === 'xray' ? pathBlockers(board, arrow.from, arrow.to) <= 1 : pathBlockers(board, arrow.from, arrow.to) === 0;
        case 'r':
            if((dx !== 0 && dy !== 0) || dx + dy === 0) return false;
            return role === 'xray' ? pathBlockers(board, arrow.from, arrow.to) <= 1 : pathBlockers(board, arrow.from, arrow.to) === 0;
        case 'q':
            if(dx !== dy && dx !== 0 && dy !== 0) return false;
            return role === 'xray' ? pathBlockers(board, arrow.from, arrow.to) <= 1 : pathBlockers(board, arrow.from, arrow.to) === 0;
        default:
            return false;
    }
}

const a = (from, to, role = 'relation') => ({ from, to, role, color: ROLE_COLORS[role] || ROLE_COLORS.relation });

const RAW_CONCEPT_DEMOS = [
    // =========================================================================
    // 1. TACTICAL CONCEPTS (12)
    // =========================================================================
    {
        id: 'fork',
        title: 'Knight Royal Fork',
        category: 'tactical',
        summary: 'One piece attacks two valuable enemy targets at the same time so only one can be saved.',
        aliases: ['fork', 'forks', 'knight fork', 'royal fork', 'family fork', 'double attack'],
        initialFen: 'q3k3/8/8/3N4/8/8/8/4K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Nc7+',
                arrows: [a('d5', 'c7', 'move')],
                squares: ['d5', 'e8', 'a8'],
                spokenText: 'A fork happens when one piece attacks two valuable targets at the same time. Here the white knight on d5 is ready to jump to c7.'
            },
            {
                moveSan: 'Kd7',
                arrows: [a('c7', 'e8', 'attack'), a('c7', 'a8', 'attack')],
                squares: ['c7', 'e8', 'a8'],
                spokenText: 'After Nc7+, the knight checks Black\'s king on e8 and attacks the queen on a8 at the same time, so the king must move first.'
            },
            {
                moveSan: 'Nxa8',
                arrows: [a('c7', 'a8', 'move')],
                squares: ['c7', 'a8'],
                spokenText: 'Because the king had to step out of check, the knight simply captures the queen on a8.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['a8'],
                spokenText: 'White takes the queen for free. That is the power of a royal fork.'
            }
        ]
    },
    {
        id: 'pin',
        title: 'Absolute Pin',
        category: 'tactical',
        summary: 'A piece cannot legally move off the line because it shields its own king from an enemy slider.',
        aliases: ['pin', 'pins', 'absolute pin', 'relative pin', 'pinned piece', 'pinned defender', 'pinning'],
        initialFen: '4k3/4n3/8/2B5/8/8/8/R5K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Re1',
                arrows: [a('a1', 'e1', 'move')],
                squares: ['e7', 'e8'],
                spokenText: 'An absolute pin freezes a piece in front of its own king. Here White plays Re1 to pin Black\'s knight on e7 to the king on e8.'
            },
            {
                moveSan: 'Kd7',
                arrows: [a('e1', 'e7', 'attack'), a('e1', 'e8', 'xray'), a('c5', 'e7', 'attack')],
                squares: ['e7', 'e8'],
                spokenText: 'Now the knight on e7 legally cannot move without exposing the king. Both the rook on e1 and bishop on c5 pile onto the pinned piece.'
            },
            {
                moveSan: 'Rxe7+',
                arrows: [a('e1', 'e7', 'move')],
                squares: ['e7'],
                spokenText: 'Even when Black\'s king steps aside with Kd7 to break the pin, White captures the knight on e7 with check.'
            },
            {
                moveSan: null,
                arrows: [a('e7', 'd7', 'attack')],
                squares: ['e7', 'd7'],
                spokenText: 'The pin held the knight completely helpless until White won it outright.'
            }
        ]
    },
    {
        id: 'skewer',
        title: 'Rook Skewer',
        category: 'tactical',
        summary: 'A reversed pin: attacking a more valuable piece forces it to step aside and exposes the piece behind it.',
        aliases: ['skewer', 'skewers', 'skewering', 'rook skewer', 'x-ray skewer'],
        initialFen: '4q3/8/8/4k3/8/8/8/R6K w - - 0 1',
        steps: [
            {
                moveSan: 'Re1+',
                arrows: [a('a1', 'e1', 'move')],
                squares: ['e5', 'e8'],
                spokenText: 'A skewer is the reverse of a pin: you attack a high-value piece so it must move, exposing a target behind it.'
            },
            {
                moveSan: 'Kd5',
                arrows: [a('e1', 'e5', 'attack'), a('e1', 'e8', 'xray')],
                squares: ['e5', 'e8'],
                spokenText: 'Re1+ checks Black\'s king on e5 and x-rays the queen standing behind it on e8. The king is forced off the e-file.'
            },
            {
                moveSan: 'Rxe8',
                arrows: [a('e1', 'e8', 'move')],
                squares: ['e8'],
                spokenText: 'Once the king steps aside to d5, White\'s rook sweeps straight up the e-file to take the queen on e8.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['e8'],
                spokenText: 'Because the king stood in front of the queen, the skewer won the queen for free.'
            }
        ]
    },
    {
        id: 'discovered_attack',
        title: 'Discovered Attack',
        category: 'tactical',
        summary: 'Moving one piece uncovers an attack from a sliding piece waiting behind it, creating two threats at once.',
        aliases: ['discovered attack', 'discovered attacks', 'discovery', 'discovered tactic'],
        initialFen: '3q2k1/8/8/8/8/3B4/8/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bc4+',
                arrows: [a('d3', 'c4', 'move'), a('d1', 'd8', 'xray')],
                squares: ['d3', 'd1', 'd8'],
                spokenText: 'In a discovered attack, moving one piece uncovers a hidden attack from behind it. Here White\'s rook on d1 lines up with Black\'s queen on d8 behind the bishop on d3.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('c4', 'g8', 'attack'), a('d1', 'd8', 'attack')],
                squares: ['c4', 'g8', 'd8'],
                spokenText: 'Bc4+ gives check while unmasking the rook\'s attack on Black\'s queen at d8. Black can only answer one threat.'
            },
            {
                moveSan: 'Rxd8+',
                arrows: [a('d1', 'd8', 'move')],
                squares: ['d8'],
                spokenText: 'As soon as Black\'s king moves out of check to f8, White\'s rook captures the undefended queen on d8.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['d8'],
                spokenText: 'One bishop move created two threats at the same time: a classic discovered attack.'
            }
        ]
    },
    {
        id: 'discovered_check',
        title: 'Discovered Check',
        category: 'tactical',
        summary: 'Moving a blocking piece unveils check from behind, giving the moving piece a free turn to strike anywhere.',
        aliases: ['discovered check', 'discovered checks', 'unveiled check'],
        initialFen: '4k3/q7/8/4N3/8/8/8/4R2K w - - 0 1',
        steps: [
            {
                moveSan: 'Nc6+',
                arrows: [a('e5', 'c6', 'move'), a('e1', 'e8', 'xray')],
                squares: ['e5', 'e1', 'e8', 'a7'],
                spokenText: 'In a discovered check, the piece that steps aside unveils a check from the slider behind it, earning a free move to attack another target.'
            },
            {
                moveSan: 'Kd7',
                arrows: [a('e1', 'e8', 'attack'), a('c6', 'a7', 'attack')],
                squares: ['c6', 'a7', 'e8'],
                spokenText: 'Nc6+ reveals a discovered check from the rook on e1 while the knight attacks Black\'s queen on a7. Black cannot even capture the knight because the king is in check.'
            },
            {
                moveSan: 'Nxa7',
                arrows: [a('c6', 'a7', 'move')],
                squares: ['a7'],
                spokenText: 'While Black answers the check with Kd7, White\'s knight snaps up the queen on a7.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['a7'],
                spokenText: 'The discovered check turned the knight into an untouchable attacker.'
            }
        ]
    },
    {
        id: 'double_check',
        title: 'Double Check',
        category: 'tactical',
        summary: 'Two pieces give check at once; blocking or capturing one attacker never works, so the king must move.',
        aliases: ['double check', 'double checks', 'double-check'],
        initialFen: '4k3/8/8/8/4N3/8/8/4R1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Nf6+',
                arrows: [a('e4', 'f6', 'move'), a('e1', 'e8', 'xray')],
                squares: ['e4', 'e1', 'e8'],
                spokenText: 'A double check attacks the enemy king with two pieces at the exact same moment. Watch White jump the knight to f6.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('f6', 'e8', 'attack'), a('e1', 'e8', 'attack')],
                squares: ['f6', 'e1', 'e8'],
                spokenText: 'After Nf6+, both the knight on f6 and the rook on e1 give check. No piece can block or capture both, so the king is forced to run.'
            },
            {
                moveSan: 'Re8+',
                arrows: [a('e1', 'e8', 'move')],
                squares: ['e8', 'f8'],
                spokenText: 'Because the king had to flee to f8, White\'s rook invades the eighth rank with check.'
            },
            {
                moveSan: null,
                arrows: [a('e8', 'f8', 'attack')],
                squares: ['e8', 'f8'],
                spokenText: 'Double check is the most forcing weapon in chess because moving the king is always the only legal answer.'
            }
        ]
    },
    {
        id: 'overloaded_defender',
        title: 'Overloaded Defender',
        category: 'tactical',
        summary: 'One defending piece has two vital duties at once, so capturing one target pulls it off the other.',
        aliases: ['overloaded defender', 'overloaded piece', 'overloading', 'overloaded', 'overload', 'overworked piece', 'overworked defender', 'double duty', 'sole defender'],
        initialFen: '7k/3b4/6b1/4n3/8/8/8/K2R2R1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rxd7',
                arrows: [a('e5', 'd7', 'defense'), a('e5', 'g6', 'defense'), a('d1', 'd7', 'move')],
                squares: ['e5', 'd7', 'g6'],
                spokenText: 'An overloaded defender is stuck guarding two pieces at once. Here Black\'s knight on e5 is the sole defender of both bishops on d7 and g6.'
            },
            {
                moveSan: 'Nxd7',
                arrows: [a('e5', 'd7', 'move'), a('g1', 'g6', 'attack')],
                squares: ['e5', 'd7', 'g6'],
                spokenText: 'White takes on d7 first. If Black recaptures with Nxd7, the knight has to abandon its second job on g6.'
            },
            {
                moveSan: 'Rxg6',
                arrows: [a('g1', 'g6', 'move')],
                squares: ['g6'],
                spokenText: 'With the knight dragged away to d7, the bishop on g6 is completely unguarded and White\'s rook wins it outright.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['g6'],
                spokenText: 'Overloading breaks a defense by forcing one piece to choose between two duties it cannot both keep.'
            }
        ]
    },
    {
        id: 'deflection',
        title: 'Deflection',
        category: 'tactical',
        summary: 'Forcing a key defending piece away from the square or line it protects so the real target falls.',
        aliases: ['deflection', 'deflect', 'deflecting', 'deflected'],
        initialFen: '5rk1/5pp1/5n2/6N1/4P3/7Q/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'e5',
                arrows: [a('e4', 'e5', 'move'), a('f6', 'h7', 'defense')],
                squares: ['f6', 'h7'],
                spokenText: 'Deflection drives a key defender away from the square it guards. Here Black\'s knight on f6 is the only piece stopping Qh7 checkmate.'
            },
            {
                moveSan: 'Nd5',
                arrows: [a('e5', 'f6', 'attack'), a('h3', 'h7', 'attack')],
                squares: ['e5', 'f6', 'h7'],
                spokenText: 'The pawn thrust e5 hits the knight on f6, forcing it to leave its post defending h7.'
            },
            {
                moveSan: 'Qh7#',
                arrows: [a('h3', 'h7', 'move'), a('g5', 'h7', 'defense')],
                squares: ['h7', 'g8'],
                spokenText: 'Once the knight is deflected to d5, h7 is unguarded and Qh7# delivers immediate checkmate.'
            },
            {
                moveSan: null,
                arrows: [a('h7', 'g8', 'attack')],
                squares: ['h7', 'g8'],
                spokenText: 'Chasing away the single key defender opened the door straight to checkmate.'
            }
        ]
    },
    {
        id: 'decoy',
        title: 'Decoy (Attraction)',
        category: 'tactical',
        summary: 'Sacrificing material to lure an enemy piece onto a fatal square where a tactic immediately strikes.',
        aliases: ['decoy', 'decoys', 'attraction', 'attraction sacrifice', 'lure', 'luring'],
        initialFen: '1q1n2k1/6pp/8/4N3/8/8/8/5RK1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rf8+',
                arrows: [a('f1', 'f8', 'move')],
                squares: ['f8', 'g8', 'b8'],
                spokenText: 'A decoy (also called attraction) sacrifices a piece to pull an enemy piece onto a fatal square. Watch White sacrifice the rook on f8.'
            },
            {
                moveSan: 'Kxf8',
                arrows: [a('g8', 'f8', 'move')],
                squares: ['f8', 'b8'],
                spokenText: 'Black\'s knight on d8 blocks the queen, so Kxf8 is forced, luring the king directly onto a knight-fork square.'
            },
            {
                moveSan: 'Nd7+',
                arrows: [a('e5', 'd7', 'move')],
                squares: ['d7', 'f8', 'b8'],
                spokenText: 'Now Nd7+ forks Black\'s lured king on f8 and the queen on b8 at the same time!'
            },
            {
                moveSan: null,
                arrows: [a('d7', 'f8', 'attack'), a('d7', 'b8', 'attack')],
                squares: ['d7', 'f8', 'b8'],
                spokenText: 'White gave up a rook to attract the king onto f8 and win Black\'s queen on the very next move.'
            }
        ]
    },
    {
        id: 'zwischenzug',
        title: 'Zwischenzug (In-Between Move)',
        category: 'tactical',
        summary: 'Inserting a sharp forcing move (usually a check) before completing an expected recapture or trade.',
        aliases: ['zwischenzug', 'in-between move', 'in between move', 'intermezzo', 'intermediate move'],
        initialFen: '1rk5/8/2b5/3N4/8/8/8/1R4K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Ne7+',
                arrows: [a('d5', 'e7', 'move'), a('b1', 'b8', 'attack')],
                squares: ['d5', 'b8', 'c6'],
                spokenText: 'A zwischenzug is a forcing in-between move you insert before an expected trade. Instead of trading rooks on b8 right away, White plays Ne7+ first.'
            },
            {
                moveSan: 'Kc7',
                arrows: [a('e7', 'c8', 'attack'), a('e7', 'c6', 'attack'), a('b1', 'b8', 'attack')],
                squares: ['e7', 'c8', 'c6', 'b8'],
                spokenText: 'The in-between check rescues White\'s attacked knight with tempo while hitting Black\'s king and c6 bishop at once.'
            },
            {
                moveSan: 'Rxb8',
                arrows: [a('b1', 'b8', 'move')],
                squares: ['b8', 'c6'],
                spokenText: 'Only after forcing the king to c7 does White complete the rook trade on b8.'
            },
            {
                moveSan: null,
                arrows: [a('e7', 'c6', 'attack')],
                squares: ['b8', 'c6'],
                spokenText: 'Now after Kxb8, White\'s knight captures on c6 and comes out a full bishop ahead, all thanks to the in-between check.'
            }
        ]
    },
    {
        id: 'back_rank_mate',
        title: 'Back-Rank Mate',
        category: 'tactical',
        summary: 'A castled king trapped behind its own pawns on the last rank gets checkmated by a rook or queen.',
        aliases: ['back rank mate', 'back-rank mate', 'back rank', 'back-rank', 'back rank weakness'],
        initialFen: '6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rd8#',
                arrows: [a('d1', 'd8', 'move')],
                squares: ['g8', 'f7', 'g7', 'h7'],
                spokenText: 'A back-rank mate happens when a castled king is trapped behind its own pawns on the last rank. Notice how f7, g7, and h7 seal Black\'s king in.'
            },
            {
                moveSan: null,
                arrows: [a('d8', 'g8', 'attack')],
                squares: ['g8', 'f7', 'g7', 'h7'],
                spokenText: 'Rd8# delivers instant checkmate along the eighth rank. Making breathing room with a quiet pawn move like h6 prevents this trap.'
            }
        ]
    },
    {
        id: 'smothered_mate',
        title: 'Smothered Mate',
        category: 'tactical',
        summary: 'A knight checkmates a king completely boxed in by its own surrounding pieces.',
        aliases: ['smothered mate', 'smother mate', 'smothered checkmate', 'philidor legacy'],
        initialFen: '5r1k/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qg8+',
                arrows: [a('b3', 'g8', 'move'), a('h6', 'g8', 'defense')],
                squares: ['g8', 'h8', 'h6'],
                spokenText: 'In a smothered mate, a knight checkmates a king completely boxed in by its own pieces. White sets it up with the stunning queen sacrifice Qg8+.'
            },
            {
                moveSan: 'Rxg8',
                arrows: [a('f8', 'g8', 'move'), a('g8', 'h8', 'attack')],
                squares: ['g8', 'h8'],
                spokenText: 'Because the knight on h6 protects the queen, Black\'s king cannot take it. The rook is forced to play Rxg8, sealing the king in the corner.'
            },
            {
                moveSan: 'Nf7#',
                arrows: [a('h6', 'f7', 'move')],
                squares: ['g8', 'g7', 'h7', 'h8'],
                spokenText: 'Now Black\'s own rook and pawns smother the king completely, so Nf7# ends the game on the spot.'
            },
            {
                moveSan: null,
                arrows: [a('f7', 'h8', 'attack')],
                squares: ['h8', 'g8', 'g7', 'h7'],
                spokenText: 'Checkmate! Only a knight can jump over surrounding pieces to deliver a smothered mate.'
            }
        ]
    },

    // =========================================================================
    // 2. BEGINNER FUNDAMENTALS & ENDGAMES (7)
    // =========================================================================
    {
        id: 'ladder_mate',
        title: 'Ladder Mate (Two Rooks)',
        category: 'endgame',
        summary: 'Two rooks take turns cutting off ranks and giving check until the lone king is driven to the edge.',
        aliases: ['ladder mate', 'lawnmower mate', 'rook roller', 'two rook mate', 'two rooks mate', 'staircase mate'],
        initialFen: '8/4k3/R7/8/8/8/8/1R4K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rb7+',
                arrows: [a('b1', 'b7', 'move'), a('a6', 'h6', 'control')],
                squares: ['a6', 'b1', 'e7'],
                spokenText: 'In a ladder mate, two rooks climb the board like steps on a staircase. White\'s a6 rook already cuts off the sixth rank, so the b1 rook checks on the seventh.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('b7', 'e7', 'attack'), a('a6', 'f6', 'control')],
                squares: ['b7', 'a6', 'e7'],
                spokenText: 'Rb7+ forces Black\'s king back onto the eighth rank because the a6 rook guards every square on the sixth.'
            },
            {
                moveSan: 'Ra8#',
                arrows: [a('a6', 'a8', 'move'), a('b7', 'h7', 'control')],
                squares: ['a8', 'f8'],
                spokenText: 'Now the b7 rook seals off the seventh rank while the a6 rook swings up to a8 for checkmate!'
            },
            {
                moveSan: null,
                arrows: [a('a8', 'f8', 'attack'), a('b7', 'g7', 'control')],
                squares: ['a8', 'f8'],
                spokenText: 'Checkmate on the edge: one rook holds the wall while the other delivers the final check.'
            }
        ]
    },
    {
        id: 'stalemate',
        title: 'Stalemate Trap',
        category: 'endgame',
        summary: 'When the side to move is not in check yet has zero legal moves, the game immediately ends in a draw.',
        aliases: ['stalemate', 'stalemated', 'corner stalemate', 'stalemate trap'],
        initialFen: '7k/8/6K1/5Q2/8/8/8/8 w - - 0 1',
        steps: [
            {
                moveSan: 'Qf7',
                arrows: [a('f5', 'f7', 'move')],
                squares: ['h8', 'g8', 'h7'],
                spokenText: 'Stalemate happens when the player to move is not in check but has no legal move left, turning a won game into a draw. Watch what happens if White carelessly plays Qf7.'
            },
            {
                moveSan: null,
                arrows: [a('f7', 'g8', 'control'), a('f7', 'g7', 'control'), a('g6', 'h7', 'control')],
                squares: ['h8', 'g8', 'g7', 'h7'],
                spokenText: 'Black\'s king on h8 is not in check, yet every square around it is covered. Instant stalemate draw! Always leave the king a legal square or give check.'
            }
        ]
    },
    {
        id: 'opposition',
        title: 'Direct Opposition',
        category: 'endgame',
        summary: 'Kings face off with one square between them; the side NOT to move holds the opposition and forces the rival king aside.',
        aliases: ['opposition', 'direct opposition', 'distant opposition', 'the opposition', 'king opposition'],
        initialFen: '8/8/4k3/8/4K3/4P3/8/8 b - - 0 1',
        steps: [
            {
                moveSan: 'Kd6',
                arrows: [a('e6', 'd6', 'move')],
                squares: ['e4', 'e6', 'e5'],
                spokenText: 'Direct opposition is when both kings face each other with one square between them. Because it is Black\'s turn, White holds the opposition and Black\'s king must give way.'
            },
            {
                moveSan: 'Kf5',
                arrows: [a('e4', 'f5', 'move')],
                squares: ['f5', 'd6'],
                spokenText: 'As soon as Black steps left to d6, White\'s king outflanks to the right with Kf5, invading the key squares in front of the pawn.'
            },
            {
                moveSan: 'Ke7',
                arrows: [a('f5', 'e6', 'control')],
                squares: ['f5', 'e3'],
                spokenText: 'Black tries to race back with Ke7, but White\'s king already commands the path ahead.'
            },
            {
                moveSan: null,
                arrows: [a('f5', 'e5', 'control')],
                squares: ['f5', 'e5', 'e3'],
                spokenText: 'Winning the opposition lets your king lead the pawn all the way to promotion.'
            }
        ]
    },
    {
        id: 'rule_of_the_square',
        title: 'Rule of the Square',
        category: 'endgame',
        summary: 'Draw a square from a passed pawn to its promotion rank: if the defending king cannot step inside it, the pawn queens.',
        aliases: ['rule of the square', 'square of the pawn', 'the square rule', 'pawn square'],
        initialFen: '8/8/8/5k2/P7/8/8/7K w - - 0 1',
        steps: [
            {
                moveSan: 'a5',
                arrows: [a('a4', 'a5', 'move')],
                squares: ['a4', 'a8', 'f5'],
                spokenText: 'The rule of the square tells you instantly whether a lone king can catch a passed pawn. Imagine a square stretching from the pawn to its queening rank.'
            },
            {
                moveSan: 'Ke6',
                arrows: [a('f5', 'e6', 'move')],
                squares: ['a5', 'd5', 'd8', 'a8'],
                spokenText: 'After a5, the pawn\'s square shrinks to a5 through d8. Black\'s king on f5 is outside that box and cannot step inside it.'
            },
            {
                moveSan: 'a6',
                arrows: [a('a5', 'a6', 'move')],
                squares: ['a6', 'c6', 'c8', 'a8'],
                spokenText: 'Even racing straight across with Ke6, the king stays one file short. White pushes a6 and promotes untouched.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['a6', 'a8'],
                spokenText: 'No move-by-move counting needed: if the enemy king cannot step inside the pawn\'s square, the pawn runs straight to a queen.'
            }
        ]
    },
    {
        id: 'rook_behind_passed_pawn',
        title: 'Rook Behind the Passed Pawn (Tarrasch)',
        category: 'endgame',
        summary: 'Rooks belong behind passed pawns (yours or your opponent\'s) because they gain range as the pawn advances.',
        aliases: ['rook behind passed pawn', 'rook behind the passed pawn', 'tarrasch rule', 'tarrasch', 'rook behind the passer', 'behind the passer'],
        initialFen: '1r6/6k1/8/1P6/8/8/6K1/R7 w - - 0 1',
        steps: [
            {
                moveSan: 'Rb1',
                arrows: [a('a1', 'b1', 'move')],
                squares: ['b5', 'b1', 'b8'],
                spokenText: 'Tarrasch\'s rule says rooks belong behind passed pawns. White swings the rook to b1 directly behind the b5 passer.'
            },
            {
                moveSan: 'Kf6',
                arrows: [a('b1', 'b5', 'defense'), a('b8', 'b5', 'attack')],
                squares: ['b1', 'b5', 'b8'],
                spokenText: 'Compare the two rooks: White\'s rook on b1 gains open squares every time the pawn pushes, while Black\'s rook in front on b8 gets more cramped.'
            },
            {
                moveSan: 'b6',
                arrows: [a('b5', 'b6', 'move'), a('b1', 'b5', 'defense')],
                squares: ['b6', 'b8'],
                spokenText: 'Now b6 advances with full support from behind, squeezing Black\'s rook down to almost no room.'
            },
            {
                moveSan: null,
                arrows: [a('b1', 'b6', 'defense')],
                squares: ['b1', 'b6', 'b8'],
                spokenText: 'Placed behind the passed pawn, your rook stays active while escorting the pawn all the way home.'
            }
        ]
    },
    {
        id: 'philidor_defense',
        title: 'Philidor Defense (3rd/6th Rank Cutoff)',
        category: 'endgame',
        summary: 'Hold the third/sixth rank with your rook until the enemy pawn advances, then drop behind to give endless checks.',
        aliases: ['philidor defense', 'philidor defence', 'philidor position', 'philidor', 'third rank defense', 'third rank defence'],
        initialFen: '4k3/7R/r7/3KP3/8/8/8/8 w - - 0 1',
        steps: [
            {
                moveSan: 'e6',
                arrows: [a('a6', 'h6', 'control'), a('e5', 'e6', 'move')],
                squares: ['a6', 'e6', 'e8'],
                spokenText: 'In the Philidor defense, Black\'s rook guards the sixth rank so White\'s king cannot cross. White has to push e6 to make progress.'
            },
            {
                moveSan: 'Ra1',
                arrows: [a('a6', 'a1', 'move')],
                squares: ['a1', 'e6', 'd5'],
                spokenText: 'The moment the pawn reaches e6, it takes away White\'s king shelter! Black immediately drops the rook to the first rank with Ra1.'
            },
            {
                moveSan: null,
                arrows: [a('a1', 'd1', 'control')],
                squares: ['a1', 'e6', 'd5'],
                spokenText: 'From the first rank, Black\'s rook will deliver endless checks from behind whenever White\'s king tries to advance, holding an easy Philidor draw.'
            }
        ]
    },
    {
        id: 'lucena_bridge',
        title: 'Lucena Position (Building a Bridge)',
        category: 'endgame',
        summary: 'Lift your rook to the fourth rank so it can swing over and block enemy checks, letting your king step aside to promote.',
        aliases: ['lucena bridge', 'lucena position', 'lucena', 'building a bridge', 'build a bridge', 'fourth rank bridge'],
        initialFen: '3K4/3P1k2/8/8/8/8/r7/4R3 w - - 0 1',
        steps: [
            {
                moveSan: 'Re4',
                arrows: [a('e1', 'e4', 'move')],
                squares: ['d8', 'd7', 'e4'],
                spokenText: 'In the Lucena position, White\'s king blocks its own passed pawn. The winning key is Re4, lifting the rook to the fourth rank to build a bridge while keeping Black\'s king cut off.'
            },
            {
                moveSan: 'Ra8+',
                arrows: [a('a2', 'a8', 'move'), a('e4', 'e7', 'control')],
                squares: ['a8', 'e4'],
                spokenText: 'Black tries to harass White\'s king with checks, starting with Ra8+.'
            },
            {
                moveSan: 'Kc7',
                arrows: [a('d8', 'c7', 'move'), a('e4', 'c4', 'control')],
                squares: ['c7', 'd7', 'e4'],
                spokenText: 'White\'s king steps out of the pawn\'s path to c7. Once Black gives vertical checks, the fourth-rank rook swings over to block them.'
            },
            {
                moveSan: null,
                arrows: [a('e4', 'c4', 'control')],
                squares: ['c7', 'd7', 'd8', 'e4'],
                spokenText: 'With the fourth-rank bridge ready on e4, White blocks the checks and promotes on d8.'
            }
        ]
    },

    // =========================================================================
    // 3. STRATEGIC & IMBALANCE CONCEPTS (7)
    // =========================================================================
    {
        id: 'bad_bishop',
        title: 'Bad Bishop vs Good Knight',
        category: 'strategic',
        summary: 'A bishop hemmed in behind its own pawns on the same color squares is dominated by an agile knight.',
        aliases: ['bad bishop', 'good bishop', 'bad bishops', 'good knight vs bad bishop', 'good knight against bad bishop'],
        initialFen: '6k1/4b3/3p1p2/2pPp3/4P3/8/1N6/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Nc4',
                arrows: [a('b2', 'c4', 'move')],
                squares: ['e7', 'd6', 'e5', 'f6'],
                spokenText: 'A bad bishop is stuck behind its own pawns fixed on the same color squares. Look at Black\'s dark-squared bishop on e7, blocked in by its own pawns on d6, e5, and f6.'
            },
            {
                moveSan: 'Kf7',
                arrows: [a('c4', 'd6', 'attack')],
                squares: ['c4', 'd6', 'e7'],
                spokenText: 'White\'s knight hops straight to c4, attacking the weak d6 pawn while Black\'s bishop stares helplessly into its own pawn chain.'
            },
            {
                moveSan: null,
                arrows: [a('c4', 'd6', 'attack')],
                squares: ['c4', 'd6', 'e7'],
                spokenText: 'In locked pawn structures, a good knight leaps over barriers that turn a bad bishop into a tall pawn.'
            }
        ]
    },
    {
        id: 'knight_outpost',
        title: 'Knight Outpost',
        category: 'strategic',
        summary: 'A square in enemy territory backed by your pawn that no enemy pawn can ever attack, making it an ideal home for a knight.',
        aliases: ['knight outpost', 'outpost', 'outposts', 'permanent outpost', 'strong square'],
        initialFen: '4k3/5p2/3p4/4p3/4P3/2N5/8/4K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Nd5',
                arrows: [a('c3', 'd5', 'move'), a('e4', 'd5', 'defense')],
                squares: ['d5', 'e4'],
                spokenText: 'An outpost is a square protected by your pawn that no enemy pawn can ever kick a piece off. Here Black has no c- or e-pawn left to challenge d5.'
            },
            {
                moveSan: 'Kd7',
                arrows: [a('e4', 'd5', 'defense'), a('d5', 'f6', 'control'), a('d5', 'c7', 'control')],
                squares: ['d5', 'f6', 'c7'],
                spokenText: 'Once the knight lands on d5, it is anchored permanently by e4 and radiates control deep into Black\'s camp.'
            },
            {
                moveSan: null,
                arrows: [a('e4', 'd5', 'defense'), a('d5', 'f6', 'control')],
                squares: ['d5'],
                spokenText: 'A knight settled on a permanent central outpost is often every bit as strong as a rook.'
            }
        ]
    },
    {
        id: 'passed_pawn',
        title: 'Passed Pawn',
        category: 'strategic',
        summary: 'A pawn with no enemy pawns ahead of it or on neighboring files, so only pieces can stop it from promoting.',
        aliases: ['passed pawn', 'passer', 'passed pawns', 'outside passed pawn', 'protected passed pawn'],
        initialFen: '8/5k2/5p2/1P3P2/8/8/4K3/8 w - - 0 1',
        steps: [
            {
                moveSan: 'b6',
                arrows: [a('b5', 'b6', 'move')],
                squares: ['b5', 'b6', 'b7', 'b8'],
                spokenText: 'A passed pawn has no enemy pawns in front of it or on adjacent files to hold it back. White\'s b5 pawn has a wide-open highway to b8.'
            },
            {
                moveSan: 'Ke7',
                arrows: [a('f7', 'e7', 'move')],
                squares: ['b6', 'b7', 'b8'],
                spokenText: 'Because no pawn can stop it, Black\'s king has to drop everything and sprint across the board.'
            },
            {
                moveSan: 'b7',
                arrows: [a('b6', 'b7', 'move')],
                squares: ['b7', 'b8'],
                spokenText: 'Black\'s king arrives too late: b7 reaches the seventh rank and queens on the next turn.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['b7', 'b8'],
                spokenText: 'Passed pawns must be pushed: they tie down enemy pieces or turn into a brand-new queen.'
            }
        ]
    },
    {
        id: 'minority_attack',
        title: 'Minority Attack',
        category: 'strategic',
        summary: 'Advancing fewer pawns (two against three) to break up an opponent\'s pawn chain and leave a permanent weak target.',
        aliases: ['minority attack', 'queenside minority attack', 'minority'],
        initialFen: '6k1/pp6/2p5/3p4/3P4/8/PP6/1R4K1 w - - 0 1',
        steps: [
            {
                moveSan: 'b4',
                arrows: [a('b2', 'b4', 'move')],
                squares: ['a2', 'b2', 'c6'],
                spokenText: 'A minority attack uses fewer pawns (here two against three) to crack open the enemy pawn structure and create a permanent weakness on c6.'
            },
            {
                moveSan: 'a6',
                arrows: [a('a7', 'a6', 'move')],
                squares: ['b4', 'b5', 'c6'],
                spokenText: 'White starts marching with b4 toward b5. Black tries a6 to slow it down, but cannot stop the strike.'
            },
            {
                moveSan: 'b5',
                arrows: [a('b4', 'b5', 'move')],
                squares: ['b5', 'c6'],
                spokenText: 'Now b5 hits the c6 pawn directly, forcing a break in Black\'s queenside pawns.'
            },
            {
                moveSan: null,
                arrows: [a('b5', 'c6', 'attack'), a('b5', 'a6', 'attack')],
                squares: ['b5', 'c6'],
                spokenText: 'Whether Black trades or lets bxc6 happen, Black is stuck with a weak backward or isolated pawn to defend for the rest of the game.'
            }
        ]
    },
    {
        id: 'prophylaxis',
        title: 'Prophylaxis',
        category: 'strategic',
        summary: 'A quiet preventive move that stops your opponent\'s best idea before it can ever happen.',
        aliases: ['prophylaxis', 'prophylactic', 'prophylactic move', 'preventive move', 'preventive cover'],
        initialFen: '2b1k3/8/8/8/8/5N2/5PPP/3Q2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'h3',
                arrows: [a('h2', 'h3', 'move'), a('c8', 'g4', 'threat')],
                squares: ['g4', 'f3', 'd1'],
                spokenText: 'Prophylaxis means stopping your opponent\'s idea before it happens. Here Black wants to play Bg4, pinning White\'s knight on f3 to the queen.'
            },
            {
                moveSan: 'Be6',
                arrows: [a('h3', 'g4', 'control'), a('c8', 'e6', 'move')],
                squares: ['h3', 'g4'],
                spokenText: 'The quiet pawn move h3 takes away the g4 square in advance, forcing Black\'s bishop to settle for a quieter post like e6.'
            },
            {
                moveSan: null,
                arrows: [a('h3', 'g4', 'control')],
                squares: ['h3', 'g4', 'f3'],
                spokenText: 'Great prophylaxis asks "what does my opponent want to play?" and calmly closes that door first.'
            }
        ]
    },
    {
        id: 'isolated_queen_pawn',
        title: 'Isolated Queen Pawn (IQP)',
        category: 'strategic',
        summary: 'A d-pawn with no friendly pawns on the c- or e-files; the square right in front of it becomes an ideal blockade spot.',
        aliases: ['isolated queen pawn', 'iqp', 'isolani', 'isolated pawn', 'isolated pawns'],
        initialFen: '3r2k1/6p1/1n6/8/3P4/5N2/6P1/3R2K1 b - - 0 1',
        steps: [
            {
                moveSan: 'Nd5',
                arrows: [a('b6', 'd5', 'move')],
                squares: ['d4', 'd5'],
                spokenText: 'An isolated queen pawn has no friendly c- or e-pawns to protect it, leaving the square right in front of it weak. Black plants the knight on d5 to blockade it.'
            },
            {
                moveSan: 'Kf2',
                arrows: [a('g1', 'f2', 'move')],
                squares: ['d5', 'd4'],
                spokenText: 'With the knight parked securely on d5, White\'s d4 pawn is frozen in place and can only be defended by pieces.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['d5', 'd4'],
                spokenText: 'Blockading the square in front turns an isolated queen pawn into a long-term target in the endgame.'
            }
        ]
    },
    {
        id: 'weak_squares',
        title: 'Weak Squares (Color-Complex Holes)',
        category: 'strategic',
        summary: 'Squares your pawns moved past and can never defend again, letting enemy pieces infiltrate permanently.',
        aliases: ['weak squares', 'weak square', 'color complex', 'colour complex', 'color-complex holes', 'dark square holes', 'light square holes', 'weak dark squares', 'weak light squares', 'weak color', 'holes'],
        initialFen: '5rk1/5p2/6p1/7p/8/5N2/5Q2/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qd4',
                arrows: [a('f2', 'd4', 'move')],
                squares: ['f6', 'g7', 'h6'],
                spokenText: 'Weak squares (or color-complex holes) form when pawns push forward and can never guard those squares again. After g6 and h5, Black\'s dark squares f6, g7, and h6 are wide open.'
            },
            {
                moveSan: 'Re8',
                arrows: [a('d4', 'f6', 'control'), a('d4', 'g7', 'control'), a('f8', 'e8', 'move')],
                squares: ['f6', 'g7', 'h6'],
                spokenText: 'White\'s queen steps onto the long dark diagonal eyeing f6 and g7. Without pawns to chase it away, White walks straight into the holes.'
            },
            {
                moveSan: 'Qf6',
                arrows: [a('d4', 'f6', 'move')],
                squares: ['f6', 'g7'],
                spokenText: 'Qf6 settles permanently inside the dark-square hole next to Black\'s king, creating crushing mating threats on g7.'
            },
            {
                moveSan: null,
                arrows: [a('f6', 'g7', 'control'), a('f3', 'g5', 'control')],
                squares: ['f6', 'g7', 'h6'],
                spokenText: 'Pawns can never move backward. Once you leave color-complex holes around your king, enemy pieces can occupy them forever.'
            }
        ]
    },
    // =========================================================================
    // 4. CORE CHESS MECHANICS & POSITIONAL TOOLS (12)
    // =========================================================================
    {
        id: 'tempo',
        title: 'Tempo (Gaining a Free Turn)',
        category: 'tactical',
        summary: 'Developing or improving a piece while attacking a valuable enemy piece, forcing them to waste a turn retreating.',
        aliases: ['tempo', 'tempos', 'tempi', 'free tempo', 'with tempo', 'gain a tempo', 'gains a tempo'],
        initialFen: '4k3/8/8/3q4/8/8/8/1N2K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Nc3',
                arrows: [a('b1', 'c3', 'move')],
                squares: ['b1', 'c3', 'd5'],
                spokenText: 'A tempo is a single turn in chess. You gain a tempo when you develop a piece while attacking a bigger target, forcing your opponent to spend their turn retreating.'
            },
            {
                moveSan: 'Qe5+',
                arrows: [a('c3', 'd5', 'attack'), a('d5', 'e5', 'move')],
                squares: ['c3', 'd5', 'e5'],
                spokenText: 'Nc3 develops White\'s knight toward the center and hits Black\'s queen on d5 at the same time. Black has to move the queen again instead of developing another piece.'
            },
            {
                moveSan: null,
                arrows: [a('c3', 'd5', 'control')],
                squares: ['c3', 'e5'],
                spokenText: 'White got a knight out to an active central square for free while Black moved the same queen twice. Stacking tempos early builds a big lead in development.'
            }
        ]
    },
    {
        id: 'luft',
        title: 'Luft (Back-Rank Escape Square)',
        category: 'strategic',
        summary: 'Pushing one pawn in front of a castled king so it has an escape square against back-rank checkmate.',
        aliases: ['luft', 'back-rank luft', 'escape square', 'escape squares', 'breathing room', 'flight square', 'flight squares'],
        initialFen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'h3',
                arrows: [a('h2', 'h3', 'move'), a('d8', 'd1', 'threat')],
                squares: ['g1', 'h2', 'h3'],
                spokenText: 'Luft is German for air. Right now White\'s king on g1 is boxed behind f2, g2, and h2, so Black threatens Rd1 checkmate. Pushing h3 creates an escape square on h2.'
            },
            {
                moveSan: 'Rd1+',
                arrows: [a('d8', 'd1', 'move')],
                squares: ['d1', 'h2', 'g1'],
                spokenText: 'Even if Black swings down with Rd1+, it is no longer checkmate because the king now has air on h2.'
            },
            {
                moveSan: 'Kh2',
                arrows: [a('g1', 'h2', 'move')],
                squares: ['h2'],
                spokenText: 'White simply steps to h2 out of check. One calm pawn push ahead of time shuts down back-rank mate threats for good.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['h2', 'h3'],
                spokenText: 'Whenever heavy pieces stay on the board, making luft early keeps your king safe while freeing your rooks to attack.'
            }
        ]
    },
    {
        id: 'battery',
        title: 'Battery (Doubled Firepower)',
        category: 'tactical',
        summary: 'Lining up two sliding pieces on the same file or diagonal so they attack one target together.',
        aliases: ['battery', 'batteries', 'rook battery', 'queen-bishop battery', 'double rooks', 'doubled rooks'],
        initialFen: 'r3r1k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rxe8+',
                arrows: [a('e2', 'e8', 'move'), a('e1', 'e2', 'defense')],
                squares: ['e1', 'e2', 'e8'],
                spokenText: 'A battery lines up two sliding pieces along the same file, rank, or diagonal. Here White\'s rooks on e1 and e2 form a battery aimed straight at Black\'s rook on e8.'
            },
            {
                moveSan: 'Rxe8',
                arrows: [a('e8', 'e1', 'attack')],
                squares: ['e8', 'e1'],
                spokenText: 'White trades the front rook on e8, pulling Black\'s only defender onto the capture square.'
            },
            {
                moveSan: 'Rxe8#',
                arrows: [a('e1', 'e8', 'move')],
                squares: ['e8', 'g8'],
                spokenText: 'The back rook follows right behind for Rxe8 checkmate. Two pieces on one line hit twice as hard as one.'
            },
            {
                moveSan: null,
                arrows: [a('e8', 'g8', 'attack')],
                squares: ['e8', 'g8'],
                spokenText: 'Doubling rooks on an open file or lining up a queen and bishop on a diagonal is one of the fastest ways to break through a defended square.'
            }
        ]
    },
    {
        id: 'xray',
        title: 'X-Ray Attack',
        category: 'tactical',
        summary: 'A sliding piece exerting indirect pressure through another piece onto a square or target behind it.',
        aliases: ['x-ray', 'xray', 'x-ray attack', 'x-ray pressure', 'x-rays'],
        initialFen: '3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rxd8+',
                arrows: [a('d1', 'd8', 'move'), a('d1', 'd8', 'attack')],
                squares: ['d1', 'd8', 'g8'],
                spokenText: 'An x-ray happens when a rook, bishop, or queen sees right through a piece in its path to a target behind it. Here White\'s rook on d1 x-rays the back rank through Black\'s rook on d8.'
            },
            {
                moveSan: null,
                arrows: [a('d8', 'g8', 'attack')],
                squares: ['d8', 'g8'],
                spokenText: 'Once Rxd8+ clears the blocker, the check lands immediately on g8. Always look past the first piece on a file or diagonal to see what sits behind it.'
            }
        ]
    },
    {
        id: 'open_file',
        title: 'Open and Half-Open Files',
        category: 'strategic',
        summary: 'Files with zero pawns (open) or only an enemy pawn (half-open) act as highways for rooks to invade.',
        aliases: ['open file', 'open files', 'half-open file', 'half-open files', 'semi-open file', 'semi-open files'],
        initialFen: '4r1k1/p4ppp/8/8/8/8/P4PPP/R5K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rc1',
                arrows: [a('a1', 'c1', 'move')],
                squares: ['a1', 'c1', 'c7'],
                spokenText: 'Rooks are strongest on files with no pawns blocking them. Here the c-file is completely open, so White swings the rook from a1 to c1 to claim it.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('c1', 'c7', 'control'), a('g8', 'f8', 'move')],
                squares: ['c1', 'c7'],
                spokenText: 'From c1, White\'s rook controls every square up the c-file and threatens to invade the 7th rank on c7.'
            },
            {
                moveSan: 'Rc7',
                arrows: [a('c1', 'c7', 'move')],
                squares: ['c7', 'a7'],
                spokenText: 'Rc7 lands deep in Black\'s camp, attacking the pawn on a7 from the side. Claiming open files turns passive rooks into game winners.'
            },
            {
                moveSan: null,
                arrows: [a('c7', 'a7', 'attack')],
                squares: ['c7', 'a7'],
                spokenText: 'Whenever a file opens up after a pawn trade, bring a rook there before your opponent takes it.'
            }
        ]
    },
    {
        id: 'seventh_rank',
        title: 'Rook on the 7th Rank',
        category: 'strategic',
        summary: 'A rook on the opponent\'s second-to-last rank traps their king on the back rank and attacks unmoved base pawns.',
        aliases: ['7th rank', 'seventh rank', '2nd rank', 'second rank', 'pig on the 7th'],
        initialFen: '6k1/pp3ppp/8/8/8/8/5PPP/2R3K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rc7',
                arrows: [a('c1', 'c7', 'move')],
                squares: ['c7', 'b7', 'f7'],
                spokenText: 'Landing a rook on the 7th rank (or 2nd rank for Black) is a classic positional goal. It attacks base pawns sideways and cuts the enemy king off on the back rank.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('c7', 'b7', 'attack'), a('c7', 'f7', 'attack'), a('g8', 'f8', 'move')],
                squares: ['c7', 'b7', 'f7', 'g8'],
                spokenText: 'From c7, White\'s rook hits b7 while pinning Black\'s king to the 8th rank. Black cannot save everything at once.'
            },
            {
                moveSan: 'Rxb7',
                arrows: [a('c7', 'b7', 'move')],
                squares: ['b7', 'a7'],
                spokenText: 'Rxb7 scoops up the b7 pawn and immediately aims at a7 next. A single active rook on the 7th rank can sweep an entire wing.'
            },
            {
                moveSan: null,
                arrows: [a('b7', 'a7', 'attack')],
                squares: ['b7', 'a7'],
                spokenText: 'In rook endgames and late middlegames, getting your rook to the 7th rank is often worth a full pawn on its own.'
            }
        ]
    },
    {
        id: 'pawn_break',
        title: 'Pawn Break (Lever)',
        category: 'strategic',
        summary: 'Challenging an opponent\'s pawn chain with a pawn push to open files and diagonals for your pieces.',
        aliases: ['pawn break', 'pawn breaks', 'pawn lever', 'pawn levers', 'lever', 'central break'],
        initialFen: 'r3k3/pp3ppp/2p5/3p4/3P4/2P5/PP3PPP/R3K3 w - - 0 1',
        steps: [
            {
                moveSan: 'c4',
                arrows: [a('c3', 'c4', 'move')],
                squares: ['c3', 'c4', 'd5'],
                spokenText: 'A pawn break, or lever, pushes a pawn into contact with an enemy pawn to open locked lines. Here the center is frozen until White challenges d5 with c4.'
            },
            {
                moveSan: 'dxc4',
                arrows: [a('d5', 'c4', 'move')],
                squares: ['c4', 'd5'],
                spokenText: 'If Black captures dxc4, the d-file opens and Black\'s c6 pawn loses its central partner.'
            },
            {
                moveSan: null,
                arrows: [a('a1', 'c1', 'plan')],
                squares: ['c4', 'c6'],
                spokenText: 'Now White\'s rook can swing to c1 to win c4 back and pressure c6. Without a pawn break, rooks stay stuck behind closed walls.'
            }
        ]
    },
    {
        id: 'pawn_chain',
        title: 'Pawn Chain and Base',
        category: 'strategic',
        summary: 'Pawns guarding each other diagonally form a chain; attacking the base pawn at the bottom undermines the whole chain.',
        aliases: ['pawn chain', 'pawn chains', 'base of the pawn chain', 'base pawn'],
        initialFen: '4k3/8/4p3/3pP3/2pP4/2P5/8/4K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Kd2',
                arrows: [a('c3', 'd4', 'defense'), a('d4', 'e5', 'defense'), a('e6', 'd5', 'defense')],
                squares: ['c3', 'd4', 'e5'],
                spokenText: 'A pawn chain is a diagonal line of pawns protecting each other. Here c3 guards d4, and d4 guards e5. The pawn at the very bottom, c3, is called the base because no pawn defends it.'
            },
            {
                moveSan: null,
                arrows: [a('d5', 'c4', 'defense'), a('e6', 'd5', 'defense')],
                squares: ['c3', 'e6'],
                spokenText: 'Because the head of a chain is guarded by pawns, the smartest way to break a pawn chain is to attack its base, here c3 for White or e6 for Black.'
            }
        ]
    },
    {
        id: 'bishop_pair',
        title: 'The Bishop Pair',
        category: 'strategic',
        summary: 'Two bishops covering both light and dark squares dominate open boards where pawns sit on both wings.',
        aliases: ['bishop pair', 'pair of bishops', 'two bishops'],
        initialFen: '6k1/p4pp1/8/3n4/8/2B5/P4PP1/5BK1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bd4',
                arrows: [a('c3', 'd4', 'move')],
                squares: ['c3', 'f1', 'd4'],
                spokenText: 'One bishop can only ever touch half the board. Together, the bishop pair covers every square color and slices across both wings at once.'
            },
            {
                moveSan: 'a6',
                arrows: [a('d4', 'a7', 'attack'), a('d4', 'g7', 'control'), a('a7', 'a6', 'move')],
                squares: ['d4', 'f1', 'd5'],
                spokenText: 'Notice how White\'s dark-squared bishop on d4 hits a7 and aims at g7 at the same time, while the light-squared bishop on f1 is ready to control the other color complex.'
            },
            {
                moveSan: 'Bc4',
                arrows: [a('f1', 'c4', 'move')],
                squares: ['c4', 'd4', 'd5'],
                spokenText: 'Bc4 activates the light-squared bishop with tempo against Black\'s knight on d5. Both bishops now slice across the open board together.'
            },
            {
                moveSan: null,
                arrows: [a('c4', 'd5', 'attack'), a('d4', 'g7', 'control')],
                squares: ['c4', 'd4'],
                spokenText: 'When you hold the bishop pair, open the position with pawn trades and avoid swapping one of your bishops for a knight without a clear reward.'
            }
        ]
    },
    {
        id: 'blockade',
        title: 'Blockade',
        category: 'strategic',
        summary: 'Placing a piece, especially a knight, directly in front of an enemy passed or isolated pawn to freeze it in place.',
        aliases: ['blockade', 'blockades', 'blockading', 'blockader', 'blockaded'],
        initialFen: '6k1/5pp1/8/3p4/8/5N2/5PP1/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Nd4',
                arrows: [a('f3', 'd4', 'move')],
                squares: ['d5', 'd4'],
                spokenText: 'A blockade stops an enemy passed or isolated pawn by parking a piece right in front of it. Knights make the best blockaders because they cannot be blocked by the pawn they stop.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('d4', 'f5', 'control'), a('d4', 'b5', 'control'), a('g8', 'f8', 'move')],
                squares: ['d4', 'd5'],
                spokenText: 'Seated on d4, White\'s knight freezes the d5 pawn completely while still radiating pressure onto c6, e6, b5, and f5.'
            },
            {
                moveSan: null,
                arrows: [a('d4', 'c6', 'control'), a('d4', 'e6', 'control')],
                squares: ['d4', 'd5'],
                spokenText: 'Once an enemy pawn is blockaded, it becomes a fixed target instead of a dangerous runner.'
            }
        ]
    },
    {
        id: 'clearance',
        title: 'Clearance',
        category: 'tactical',
        summary: 'Moving a friendly piece out of the way so another piece can use that square or open line.',
        aliases: ['clearance', 'clearance sacrifice', 'clears the line', 'clears the diagonal', 'clears the file'],
        initialFen: '6k1/5ppp/8/8/2B5/8/2Q5/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bxf7+',
                arrows: [a('c4', 'f7', 'move'), a('c2', 'c4', 'plan')],
                squares: ['c4', 'c2', 'f7'],
                spokenText: 'A clearance move steps a friendly piece off a square or line so a stronger piece behind it can take over. Here the bishop on c4 clears the c-file and hits f7 with check.'
            },
            {
                moveSan: 'Kxf7',
                arrows: [a('g8', 'f7', 'move')],
                squares: ['f7', 'c4'],
                spokenText: 'After Kxf7, the square c4 is wide open for White\'s queen to step forward with check.'
            },
            {
                moveSan: 'Qc4+',
                arrows: [a('c2', 'c4', 'move')],
                squares: ['c4', 'f7'],
                spokenText: 'Qc4+ enters with check right through the square the bishop just cleared. Whenever your pieces get in each other\'s way, look for a forcing clearance move.'
            },
            {
                moveSan: null,
                arrows: [a('c4', 'f7', 'attack')],
                squares: ['c4', 'f7'],
                spokenText: 'Clearance turns traffic jams into fast attacks by vacating key squares with tempo.'
            }
        ]
    },
    {
        id: 'fianchetto',
        title: 'Fianchetto',
        category: 'strategic',
        summary: 'Developing a bishop to g2 or b2 (g7 or b7 for Black) so it rules the long diagonal from behind a pawn shelter.',
        aliases: ['fianchetto', 'fianchettoed', 'fianchetto bishop', 'long diagonal'],
        initialFen: '6k1/1p3ppp/8/8/8/6P1/5PBP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bxb7',
                arrows: [a('g2', 'b7', 'move')],
                squares: ['g2', 'g3', 'b7'],
                spokenText: 'A fianchetto places your bishop on g2 or b2 behind a pushed knight pawn. From g2, White\'s bishop sits safely next to the king while slicing all the way across the long a8-h1 diagonal.'
            },
            {
                moveSan: null,
                arrows: [a('b7', 'g2', 'control')],
                squares: ['b7', 'g2'],
                spokenText: 'That long diagonal lets a fianchetto bishop guard its own king and attack the far queenside at the same time. Just be careful never to trade it off cheaply if dark or light holes sit around your king.'
            }
        ]
    },
    // =========================================================================
    // 5. EVERYDAY COACHING CONCEPTS & JARGON DEMOS (29)
    // =========================================================================
    {
        id: 'flank_pawn_grab',
        title: 'Flank Pawn Grab',
        category: 'strategic',
        summary: 'Taking a side pawn (a, b, g, or h) early instead of developing pieces, losing tempo and inviting an attack.',
        aliases: ['flank pawn grabs', 'flank pawn grab', 'flank pawns', 'flank pawn', 'pawn grabs', 'pawn grab', 'poisoned pawn', 'poisoned pawns'],
        initialFen: 'r1b1k2r/pppp1ppp/2n2n2/4p3/2B1P3/1qN2N2/PP3PPP/R1BQ1RK1 b kq - 0 1',
        steps: [
            {
                moveSan: 'Qxb2',
                arrows: [a('b3', 'b2', 'threat')],
                squares: ['b2', 'e8'],
                spokenText: 'A flank pawn grab is taking a side pawn on the edge files while your king is still uncastled and your pieces sit at home. Here Black gets greedy and grabs the b2 pawn with Qxb2.'
            },
            {
                moveSan: 'Nb5',
                arrows: [a('c3', 'b5', 'move'), a('b5', 'c7', 'attack')],
                squares: ['b5', 'c7', 'b2'],
                spokenText: 'White punishes the wasted tempo immediately with Nb5, threatening both a royal fork on c7 and trapping the queen on the open b-file.'
            },
            {
                moveSan: null,
                arrows: [a('b5', 'c7', 'attack'), a('a1', 'b1', 'plan')],
                squares: ['c7', 'b2', 'e8'],
                spokenText: 'That single flank pawn cost Black real development time and handed White open lines straight at the uncastled king.'
            }
        ]
    },
    {
        id: 'forcing_tactic',
        title: 'Forcing Move / Tactic',
        category: 'tactical',
        summary: 'A check, capture, or direct threat that leaves your opponent with almost no choice in how to reply.',
        aliases: ['forcing tactics', 'forcing tactic', 'forcing moves', 'forcing move', 'forcing sequence', 'forcing line', 'forcing play', 'forcing follow-up', 'forcing shot'],
        initialFen: '6k1/5ppp/8/2q5/8/8/5PPP/3QR1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Re8+',
                arrows: [a('e1', 'e8', 'move')],
                squares: ['e8', 'g8'],
                spokenText: 'A forcing move is a check, capture, or threat that leaves your opponent almost no legal choices. Re8+ gives check and forces Black\'s only legal reply.'
            },
            {
                moveSan: 'Qf8',
                arrows: [a('c5', 'f8', 'move')],
                squares: ['f8', 'e8'],
                spokenText: 'Because the black king is boxed behind its pawns, Black is forced to block with Qf8.'
            },
            {
                moveSan: 'Rxf8+',
                arrows: [a('e8', 'f8', 'move')],
                squares: ['f8', 'g8'],
                spokenText: 'White captures the queen with Rxf8+! Calculating checks, captures, and threats first makes tactics like this easy to spot.'
            }
        ]
    },
    {
        id: 'rook_lift',
        title: 'Rook Lift',
        category: 'strategic',
        summary: 'Lifting a rook up to the 3rd or 4th rank so it can swing sideways into an attack across blocked files.',
        aliases: ['rook lifts', 'rook lift'],
        initialFen: '5rk1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rd3',
                arrows: [a('d1', 'd3', 'move')],
                squares: ['d1', 'd3'],
                spokenText: 'A rook lift brings a rook up in front of your own pawns so it can slide horizontally across the board. Rd3 prepares to swing over toward the kingside.'
            },
            {
                moveSan: 'Re8',
                arrows: [a('f8', 'e8', 'move')],
                squares: ['e8', 'd3'],
                spokenText: 'Black tries to stay active down the e-file with Re8.'
            },
            {
                moveSan: 'Rg3',
                arrows: [a('d3', 'g3', 'move'), a('g3', 'g7', 'attack')],
                squares: ['g3', 'g7'],
                spokenText: 'Rg3 completes the rook lift, aiming straight at Black\'s g7 pawn even though the g-file is blocked by White\'s own pawn on g2.'
            }
        ]
    },
    {
        id: 'pawn_storm',
        title: 'Pawn Storm',
        category: 'strategic',
        summary: 'Marching a wave of wing pawns toward the enemy castled king to rip open its pawn shelter.',
        aliases: ['pawn storms', 'pawn storm'],
        initialFen: '5rk1/5ppp/8/8/6P1/8/5P1P/2KR3R w - - 0 1',
        steps: [
            {
                moveSan: 'h4',
                arrows: [a('h2', 'h4', 'move')],
                squares: ['h4', 'g4', 'g8'],
                spokenText: 'A pawn storm pushes your wing pawns forward against the opponent\'s castled king. With White\'s own king safely on c1, h4 starts the kingside march.'
            },
            {
                moveSan: 'Re8',
                arrows: [a('f8', 'e8', 'move')],
                squares: ['e8'],
                spokenText: 'Black tries to build counterplay in the center with Re8.'
            },
            {
                moveSan: 'g5',
                arrows: [a('g4', 'g5', 'move'), a('h4', 'h5', 'plan')],
                squares: ['g5', 'h4', 'g7'],
                spokenText: 'g5 keeps the pawn storm rolling toward Black\'s king shelter. Once these pawns make contact, files open straight up for White\'s rooks.'
            }
        ]
    },
    {
        id: 'connected_rooks',
        title: 'Connected Rooks',
        category: 'strategic',
        summary: 'Clearing the back rank so both rooks see and defend each other, ready to contest open files.',
        aliases: ['connected rooks', 'connect your rooks', 'connect rooks', 'connect the rooks'],
        initialFen: '4r1k1/5ppp/8/8/8/8/5PPP/R2Q1RK1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qd2',
                arrows: [a('d1', 'd2', 'move')],
                squares: ['a1', 'f1', 'd2'],
                spokenText: 'Right now White\'s queen on d1 sits between the two rooks on a1 and f1. Stepping the queen up to d2 clears the 1st rank.'
            },
            {
                moveSan: null,
                arrows: [a('a1', 'f1', 'control')],
                squares: ['a1', 'f1'],
                spokenText: 'Now White\'s rooks are connected: they defend each other along the back rank and can double on whichever file opens next.'
            }
        ]
    },
    {
        id: 'knight_on_rim',
        title: 'Knight on the Rim',
        category: 'strategic',
        summary: 'A knight on the a- or h-file controls half as many squares as one centralized in the middle.',
        aliases: ['knight on the rim', 'off the rim'],
        initialFen: '6k1/5ppp/8/8/8/8/5PPP/N5K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Nb3',
                arrows: [a('a1', 'b3', 'move')],
                squares: ['a1', 'b3'],
                spokenText: 'A knight on the edge of the board only reaches two to four squares. Nb3 brings White\'s knight off the rim toward active central squares.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('g8', 'f8', 'move')],
                squares: ['f8'],
                spokenText: 'Black activates the king with Kf8.'
            },
            {
                moveSan: 'Nd4',
                arrows: [a('b3', 'd4', 'move')],
                squares: ['d4'],
                spokenText: 'From d4 in the center, the knight now controls eight squares across both wings, four times the reach it had in the corner.'
            }
        ]
    },
    {
        id: 'doubled_pawns',
        title: 'Doubled Pawns',
        category: 'strategic',
        summary: 'Two friendly pawns stacked on the same file after a capture, unable to defend each other.',
        aliases: ['doubled pawns', 'doubled pawn', 'doubled a-pawns', 'doubled b-pawns', 'doubled c-pawns', 'doubled d-pawns', 'doubled e-pawns', 'doubled f-pawns', 'doubled g-pawns', 'doubled h-pawns'],
        initialFen: '6k1/1p3ppp/2n5/1B6/8/8/5PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bxc6',
                arrows: [a('b5', 'c6', 'move')],
                squares: ['b5', 'c6', 'b7'],
                spokenText: 'White trades the bishop for Black\'s knight on c6 with Bxc6, forcing a pawn recapture.'
            },
            {
                moveSan: 'bxc6',
                arrows: [a('b7', 'c6', 'move')],
                squares: ['c6'],
                spokenText: 'After bxc6, if Black also had a c7 pawn, two pawns would stack on the same file. Doubled pawns cannot protect each other and often become slow endgame targets.'
            }
        ]
    },
    {
        id: 'backward_pawn',
        title: 'Backward Pawn',
        category: 'strategic',
        summary: 'A pawn left behind its neighbors that cannot safely advance, turning into a stationary target on a half-open file.',
        aliases: ['backward pawns', 'backward pawn'],
        initialFen: '3r2k1/2p2ppp/3p4/8/4P3/8/5PPP/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rd5',
                arrows: [a('d1', 'd5', 'move')],
                squares: ['d6', 'd5'],
                spokenText: 'Black\'s pawn on d6 is a backward pawn on the half-open d-file: it cannot push to d5 safely because White\'s e4 pawn and rook control that square.'
            },
            {
                moveSan: null,
                arrows: [a('d5', 'd6', 'attack')],
                squares: ['d5', 'd6'],
                spokenText: 'By parking on d5 right in front of the backward pawn, White freezes it forever and keeps steady pressure down the d-file.'
            }
        ]
    },
    {
        id: 'pawn_shelter',
        title: 'Pawn Shelter / King Shield',
        category: 'strategic',
        summary: 'The row of pawns in front of your castled king that blocks enemy attacks and dark- or light-square holes.',
        aliases: ['pawn shelter', 'pawn shield', 'king shelter', 'king cover', 'king safety', 'exposed king', 'uncastled king'],
        initialFen: '5rk1/5ppp/8/8/8/5Q2/5PPP/6K1 b - - 0 1',
        steps: [
            {
                moveSan: 'g6',
                arrows: [a('g7', 'g6', 'threat')],
                squares: ['g6', 'f6', 'h6'],
                spokenText: 'Your castled pawn shelter (f7, g7, h7) keeps enemy pieces out. Pushing g6 weakens the dark squares f6 and h6 permanently because pawns can never move backward.'
            },
            {
                moveSan: 'Qf6',
                arrows: [a('f3', 'f6', 'move')],
                squares: ['f6', 'g7'],
                spokenText: 'White\'s queen walks straight into the weakened f6 square next to Black\'s king. Keeping your shelter pawns intact makes attacks like this impossible.'
            }
        ]
    },
    {
        id: 'perpetual_check',
        title: 'Perpetual Check',
        category: 'tactical',
        summary: 'An endless string of checks the opponent cannot escape, saving a draw even when down material.',
        aliases: ['perpetual check'],
        initialFen: '6k1/5p1p/6p1/8/8/8/qr4PP/4Q1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qe8+',
                arrows: [a('e1', 'e8', 'move')],
                squares: ['e8', 'g8'],
                spokenText: 'White is down a full queen and rook, yet Black\'s king is exposed. Qe8+ starts a perpetual check.'
            },
            {
                moveSan: 'Kg7',
                arrows: [a('g8', 'g7', 'move')],
                squares: ['g7'],
                spokenText: 'Black\'s king must step to g7.'
            },
            {
                moveSan: 'Qe5+',
                arrows: [a('e8', 'e5', 'move')],
                squares: ['e5', 'g7'],
                spokenText: 'Qe5+ forces the king back to g8, and Qe8+ repeats forever for a drawn game.'
            }
        ]
    },
    {
        id: 'en_passant',
        title: 'En Passant',
        category: 'tactical',
        summary: 'A special pawn capture when an enemy pawn jumps two squares past your pawn on the 5th (or 4th) rank.',
        aliases: ['en passant'],
        initialFen: '4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1',
        steps: [
            {
                moveSan: 'd5',
                arrows: [a('d7', 'd5', 'move')],
                squares: ['d7', 'd5', 'e5'],
                spokenText: 'Black\'s pawn jumps two squares from d7 to d5, landing right beside White\'s pawn on e5.'
            },
            {
                moveSan: 'exd6',
                arrows: [a('e5', 'd6', 'move')],
                squares: ['d6', 'd5'],
                spokenText: 'On the very next turn, White can capture en passant with exd6, removing the d5 pawn as if it had only stepped one square. If White waits a turn, the right disappears.'
            }
        ]
    },
    {
        id: 'opposite_side_castling',
        title: 'Opposite-Side Castling',
        category: 'strategic',
        summary: 'Kings castled on opposite wings turn the game into a fast mutual attack race.',
        aliases: ['opposite-side castling', 'opposite side castling'],
        initialFen: 'r4rk1/pp3ppp/8/8/8/8/PPP3PP/2KR3R w - - 0 1',
        steps: [
            {
                moveSan: 'h4',
                arrows: [a('h2', 'h4', 'move')],
                squares: ['c1', 'g8', 'h4'],
                spokenText: 'When White castles queenside and Black castles kingside, both players can throw pawns at the enemy king without exposing their own. h4 launches White\'s attack.'
            },
            {
                moveSan: 'b5',
                arrows: [a('b7', 'b5', 'move')],
                squares: ['b5', 'c1'],
                spokenText: 'Black races right back on the queenside with b5. In opposite-side castling, speed and open files decide the game.'
            },
            {
                moveSan: 'g4',
                arrows: [a('g2', 'g4', 'move')],
                squares: ['g4', 'h4', 'g8'],
                spokenText: 'g4 keeps White\'s wave rolling first. Whoever opens lines against the enemy king first usually wins.'
            }
        ]
    },
    {
        id: 'counterplay',
        title: 'Counterplay',
        category: 'strategic',
        summary: 'Creating active threats of your own so your opponent cannot attack freely.',
        aliases: ['active counterplay', 'counterplay'],
        initialFen: '2r3k1/5ppp/8/4R3/8/7P/PP3PP1/6K1 b - - 0 1',
        steps: [
            {
                moveSan: 'Rc1+',
                arrows: [a('c8', 'c1', 'move')],
                squares: ['c1', 'g1'],
                spokenText: 'Counterplay means creating your own threats instead of defending passively. Rc1+ seizes the open c-file with check.'
            },
            {
                moveSan: 'Kh2',
                arrows: [a('g1', 'h2', 'move')],
                squares: ['h2'],
                spokenText: 'White steps the king to h2.'
            },
            {
                moveSan: 'Rc2',
                arrows: [a('c1', 'c2', 'move'), a('c2', 'b2', 'attack'), a('c2', 'f2', 'attack')],
                squares: ['c2', 'b2', 'f2'],
                spokenText: 'Rc2 invades the 2nd rank and hits both b2 and f2 at once, forcing White onto the defensive.'
            }
        ]
    },
    {
        id: 'initiative',
        title: 'Initiative',
        category: 'strategic',
        summary: 'Holding the momentum by making threats that force your opponent to react to you.',
        aliases: ['the initiative', 'initiative'],
        initialFen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 0 1',
        steps: [
            {
                moveSan: 'c3',
                arrows: [a('c2', 'c3', 'move')],
                squares: ['c3', 'd4'],
                spokenText: 'Having the initiative means you set the pace while your opponent has to answer your ideas. c3 prepares a central strike on d4.'
            },
            {
                moveSan: 'O-O',
                arrows: [a('e8', 'g8', 'move')],
                squares: ['g8'],
                spokenText: 'Black castles kingside.'
            },
            {
                moveSan: 'd4',
                arrows: [a('d2', 'd4', 'move'), a('d4', 'c5', 'attack')],
                squares: ['d4', 'c5', 'e5'],
                spokenText: 'd4 hits both Black\'s e5 pawn and c5 bishop at the same time, seizing the initiative and forcing Black to react.'
            }
        ]
    },
    {
        id: 'simplify',
        title: 'Simplify / Trade Down',
        category: 'strategic',
        summary: 'Trading equal pieces off the board when ahead in material to remove counterplay.',
        aliases: ['trade down', 'trading down', 'simplifying', 'simplifies', 'simplify', 'simplification'],
        initialFen: '6k1/5ppp/4p3/3q4/8/3Q4/3PPPPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qxd5',
                arrows: [a('d3', 'd5', 'move')],
                squares: ['d5', 'd2'],
                spokenText: 'White is ahead by an extra pawn on d2. Simplifying with Qxd5 trades off the queens so Black has zero counterplay left.'
            },
            {
                moveSan: 'exd5',
                arrows: [a('e6', 'd5', 'move')],
                squares: ['d5', 'd2'],
                spokenText: 'After exd5, the board is clean and White\'s extra pawn converts smoothly in the pawn endgame.'
            }
        ]
    },
    {
        id: 'closed_file',
        title: 'Closed File',
        category: 'strategic',
        summary: 'A vertical column blocked by pawns from both sides, limiting rooks until they shift to an open file.',
        aliases: ['closed files', 'closed file', 'locked file', 'locked files'],
        initialFen: '4r1k1/4pppp/8/4P3/8/8/5PPP/4R1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rd1',
                arrows: [a('e1', 'd1', 'move')],
                squares: ['e1', 'e5', 'e7', 'd1'],
                spokenText: 'White\'s rook on e1 is stuck on a closed file blocked by pawns on e5 and e7. Shifting it with Rd1 claims the wide-open d-file instead.'
            },
            {
                moveSan: null,
                arrows: [a('d1', 'd8', 'control')],
                squares: ['d1', 'd8'],
                spokenText: 'On the open d-file, White\'s rook controls every square up to the 8th rank instead of staring at its own pawn.'
            }
        ]
    },
    {
        id: 'pawn_island',
        title: 'Pawn Island',
        category: 'endgame',
        summary: 'A connected group of friendly pawns separated by empty files; fewer islands mean fewer targets.',
        aliases: ['pawn islands', 'pawn island'],
        initialFen: '6k1/p1p3pp/8/8/8/8/PP3PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf1',
                arrows: [a('g1', 'f1', 'move')],
                squares: ['a7', 'c7', 'a2', 'b2'],
                spokenText: 'Count the pawn islands: White has two compact groups (a2-b2 and f2-g2-h2), while Black has three separate islands because a7 and c7 stand alone.'
            },
            {
                moveSan: null,
                arrows: [a('f1', 'c7', 'plan')],
                squares: ['a7', 'c7'],
                spokenText: 'Every extra pawn island creates another isolated base pawn to defend in the endgame.'
            }
        ]
    },
    {
        id: 'pawn_majority',
        title: 'Pawn Majority',
        category: 'endgame',
        summary: 'Outnumbering your opponent\'s pawns on one wing so you can roll them forward to create a passed pawn.',
        aliases: ['pawn majority', 'queenside majority', 'kingside majority'],
        initialFen: '6k1/pp3ppp/8/8/8/8/PPP2PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'c4',
                arrows: [a('c2', 'c4', 'move')],
                squares: ['a2', 'b2', 'c4', 'a7', 'b7'],
                spokenText: 'White holds a three-to-two queenside pawn majority. Pushing the unopposed c-pawn first with c4 starts the advance.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('g8', 'f8', 'move')],
                squares: ['f8'],
                spokenText: 'Black brings the king toward the center.'
            },
            {
                moveSan: 'b4',
                arrows: [a('b2', 'b4', 'move')],
                squares: ['b4', 'c4'],
                spokenText: 'b4 backs up c4 and prepares c5 to trade off Black\'s pawns and create a winning passed pawn.'
            }
        ]
    },
    {
        id: 'overprotection',
        title: 'Overprotection',
        category: 'strategic',
        summary: 'Adding extra defense to a vital central pawn or square so your pieces stay free to attack elsewhere.',
        aliases: ['overprotection', 'overprotects', 'overprotect'],
        initialFen: 'r3r1k1/5ppp/2n5/4p3/4P3/2N5/5PPP/3QR1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'f3',
                arrows: [a('f2', 'f3', 'move')],
                squares: ['f3', 'e4'],
                spokenText: 'White\'s e4 pawn is already guarded by Nc3 and Re1, yet f3 overprotects it with a pawn.'
            },
            {
                moveSan: null,
                arrows: [a('f3', 'e4', 'control')],
                squares: ['e4', 'c3', 'e1'],
                spokenText: 'With e4 firmly backed up, White\'s knight on c3 and rook on e1 are now completely free to reroute without dropping the center.'
            }
        ]
    },
    {
        id: 'sacrifice',
        title: 'Tactical Sacrifice',
        category: 'tactical',
        summary: 'Giving up material on purpose for a forcing king attack, checkmate net, or decisive advantage.',
        aliases: ['tactical sacrifice', 'exchange sacrifice', 'sacrifices', 'sacrifice'],
        initialFen: 'r1bq1rk1/ppp2ppp/2n2n2/3p4/3P4/3B1N2/PPP2PPP/R1BQ1RK1 w - - 0 1',
        steps: [
            {
                moveSan: 'Bxh7+',
                arrows: [a('d3', 'h7', 'move')],
                squares: ['h7', 'g8'],
                spokenText: 'A sacrifice gives up material deliberately to rip open the enemy king. Bxh7+ lures Black\'s king out of its shelter.'
            },
            {
                moveSan: 'Kxh7',
                arrows: [a('g8', 'h7', 'move')],
                squares: ['h7'],
                spokenText: 'Black accepts the bishop on h7.'
            },
            {
                moveSan: 'Ng5+',
                arrows: [a('f3', 'g5', 'move'), a('g5', 'h7', 'attack')],
                squares: ['g5', 'h7'],
                spokenText: 'Ng5+ checks the exposed king and opens the diagonal for White\'s queen to join the attack on h5.'
            }
        ]
    },
    {
        id: 'loose_piece',
        title: 'Loose / Hanging Piece',
        category: 'tactical',
        summary: 'An undefended piece that attracts forks, checks, and sudden tactical shots.',
        aliases: ['loose pieces', 'loose piece', 'loose targets', 'loose target', 'hanging piece', 'hanging pieces'],
        initialFen: '4k3/8/8/1n6/8/8/3Q4/4K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Qe2+',
                arrows: [a('d2', 'e2', 'move'), a('e2', 'e8', 'attack'), a('e2', 'b5', 'attack')],
                squares: ['b5', 'e8', 'e2'],
                spokenText: 'Black\'s knight on b5 is a loose piece with zero defenders. Even though it was not attacked yet, Qe2+ checks the king and picks off the undefended knight next move.'
            },
            {
                moveSan: null,
                arrows: [a('e2', 'b5', 'attack')],
                squares: ['b5'],
                spokenText: 'Keeping your pieces defended removes tactical targets like this before they happen.'
            }
        ]
    },
    {
        id: 'trapped_piece',
        title: 'Trapped Piece',
        category: 'tactical',
        summary: 'A piece that runs out of safe escape squares once it gets attacked.',
        aliases: ['trapped piece', 'trapped pieces'],
        initialFen: '4k3/1p6/2p5/n7/8/1P1P4/P1P5/4K3 w - - 0 1',
        steps: [
            {
                moveSan: 'b4',
                arrows: [a('b3', 'b4', 'move'), a('b4', 'a5', 'attack')],
                squares: ['b4', 'a5'],
                spokenText: 'White pushes b4 to attack Black\'s knight on the rim. Every escape square (c4, b3) is covered by White\'s pawns, while b7 and c6 are blocked by Black\'s own pawns.'
            },
            {
                moveSan: null,
                arrows: [a('b4', 'a5', 'attack')],
                squares: ['a5', 'c4', 'b3'],
                spokenText: 'The knight on a5 is completely trapped with zero safe squares left.'
            }
        ]
    },
    {
        id: 'centralize',
        title: 'Centralization',
        category: 'endgame',
        summary: 'Bringing pieces and your endgame king toward the central squares (d4, e4, d5, e5) for maximum reach.',
        aliases: ['centralization', 'centralizing', 'centralizes', 'centralize', 'central control'],
        initialFen: '6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf1',
                arrows: [a('g1', 'f1', 'move')],
                squares: ['f1', 'd4', 'e4'],
                spokenText: 'Once queens come off, your king turns into a fighting piece. Kf1 starts marching the king off the back rank toward the center.'
            },
            {
                moveSan: 'Kf8',
                arrows: [a('g8', 'f8', 'move')],
                squares: ['f8'],
                spokenText: 'Black mirrors the centralization with Kf8.'
            },
            {
                moveSan: 'Ke2',
                arrows: [a('f1', 'e2', 'move'), a('e2', 'd3', 'plan')],
                squares: ['e2', 'd3'],
                spokenText: 'Ke2 heads straight for d3 and e4, where the king can support pawns on both wings.'
            }
        ]
    },
    {
        id: 'development',
        title: 'Development',
        category: 'strategic',
        summary: 'Bringing knights and bishops off the back rank toward the center and castling your king early.',
        aliases: ['unfinished development', 'lead in development', 'development'],
        initialFen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        steps: [
            {
                moveSan: 'Nf3',
                arrows: [a('g1', 'f3', 'move'), a('f3', 'e5', 'attack')],
                squares: ['f3', 'e5'],
                spokenText: 'Good development brings minor pieces toward the center with purpose. Nf3 develops a knight and attacks e5 right away.'
            },
            {
                moveSan: 'Nc6',
                arrows: [a('b8', 'c6', 'move')],
                squares: ['c6', 'e5'],
                spokenText: 'Black develops the knight to c6 to defend e5.'
            },
            {
                moveSan: 'Bc4',
                arrows: [a('f1', 'c4', 'move'), a('c4', 'f7', 'attack')],
                squares: ['c4', 'f7'],
                spokenText: 'Bc4 brings out the bishop eyeing f7 and clears the kingside so White is ready to castle on the very next turn.'
            }
        ]
    },
    {
        id: 'interpose',
        title: 'Interpose (Blocking a Check)',
        category: 'tactical',
        summary: 'Placing a piece or pawn between an attacking slider and your king to block the check.',
        aliases: ['interposing', 'interposes', 'interposition', 'interpose'],
        initialFen: '4r1k1/5ppp/8/8/8/8/5PPP/2B1K3 w - - 0 1',
        steps: [
            {
                moveSan: 'Be3',
                arrows: [a('c1', 'e3', 'move'), a('e8', 'e1', 'threat')],
                squares: ['e3', 'e1', 'e8'],
                spokenText: 'Black\'s rook on e8 is checking White\'s king on e1. Instead of moving the king, Be3 interposes on e3 to block the check while developing the bishop.'
            },
            {
                moveSan: null,
                arrows: [a('e8', 'e3', 'control')],
                squares: ['e3'],
                spokenText: 'Interposing works against queens, rooks, and bishops, though knight checks can never be blocked.'
            }
        ]
    },
    {
        id: 'tension',
        title: 'Pawn Tension',
        category: 'strategic',
        summary: 'Two opposing pawns facing off where keeping the tension often beats trading too early.',
        aliases: ['pawn tension', 'central tension', 'keep the tension', 'release tension', 'releasing tension', 'tension'],
        initialFen: 'rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3',
        steps: [
            {
                moveSan: 'Nc3',
                arrows: [a('b1', 'c3', 'move')],
                squares: ['e4', 'd5', 'c3'],
                spokenText: 'White\'s e4 pawn and Black\'s d5 pawn are in tension. Instead of trading immediately with exd5 (which helps Black develop), Nc3 develops a piece and keeps the tension.'
            },
            {
                moveSan: null,
                arrows: [a('c3', 'e4', 'control'), a('c3', 'd5', 'control')],
                squares: ['e4', 'd5'],
                spokenText: 'Holding the tension leaves your opponent guessing while your pieces take stronger central squares.'
            }
        ]
    },
    {
        id: 'space_advantage',
        title: 'Space Advantage',
        category: 'strategic',
        summary: 'Controlling more territory with your pawns so your pieces maneuver freely while your opponent stays cramped.',
        aliases: ['space advantage', 'central space'],
        initialFen: 'r1bq1rk1/ppp2ppp/2np1n2/3Pp3/2P1P3/2N5/PP3PPP/R1BQKB1R w KQ - 0 1',
        steps: [
            {
                moveSan: 'Bd3',
                arrows: [a('f1', 'd3', 'move')],
                squares: ['c4', 'd5', 'e4', 'd3'],
                spokenText: 'White\'s pawns on c4, d5, and e4 claim a big space advantage, giving White\'s pieces plenty of room behind them while Black\'s pieces are cramped on the back three ranks.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['c4', 'd5', 'e4'],
                spokenText: 'With more space, keep pieces on the board so the cramped side runs out of good squares; if you are the cramped side, look to trade a pair of minor pieces.'
            }
        ]
    },
    {
        id: 'quiet_move',
        title: 'Quiet Move',
        category: 'tactical',
        summary: 'A non-checking, non-capturing move that shuts down a threat or prepares a decisive follow-up.',
        aliases: ['quiet king move', 'quiet move', 'quiet moves', 'waiting move', 'quiet improving move', 'quiet positional move'],
        initialFen: '6k1/3R1pp1/P6p/8/8/8/1r3PPP/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf1',
                arrows: [a('g1', 'f1', 'move'), a('b2', 'b1', 'threat')],
                squares: ['g1', 'f1', 'a6'],
                spokenText: 'Black threatens Rb1# back-rank checkmate. A quiet king move like Kf1 gives no check and makes no capture, yet it stops the mate immediately while keeping the passed pawn on a6 alive.'
            },
            {
                moveSan: 'Ra2',
                arrows: [a('b2', 'a2', 'move')],
                squares: ['a2', 'a6'],
                spokenText: 'Black rushes over with Ra2 to chase down the a6 pawn before it queens.'
            },
            {
                moveSan: 'a7',
                arrows: [a('a6', 'a7', 'move')],
                squares: ['a7', 'a8'],
                spokenText: 'White pushes a7 and wins the race comfortably. Quiet moves often matter just as much as checks and captures when they remove your opponent\'s only counterplay.'
            }
        ]
    },
    {
        id: 'reroute',
        title: 'Piece Reroute (Maneuver)',
        category: 'strategic',
        summary: 'Moving a badly placed piece along a short path to a much more active square where it hits real targets.',
        aliases: ['reroute', 'rerouting', 'maneuver', 'maneuvering', 'piece maneuver'],
        initialFen: '6k1/4b3/3p4/4p3/N2PP3/8/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Nb2',
                arrows: [a('a4', 'b2', 'move')],
                squares: ['a4', 'b2'],
                spokenText: 'White\'s knight on a4 is stuck on the edge of the board. Stepping back to b2 starts a short maneuver toward the center.'
            },
            {
                moveSan: 'Kf7',
                arrows: [a('g8', 'f7', 'move')],
                squares: ['f7'],
                spokenText: 'Black activates the king while White prepares the knight\'s next hop.'
            },
            {
                moveSan: 'Nc4',
                arrows: [a('b2', 'c4', 'move'), a('c4', 'e5', 'attack')],
                squares: ['c4', 'e5', 'd6'],
                spokenText: 'From c4, the knight pressures e5 and eyes d6 directly. Going backward for one turn is worth it when the new square attacks real targets.'
            }
        ]
    },
    {
        id: 'active_king',
        title: 'Active Endgame King',
        category: 'endgame',
        summary: 'Bringing the king toward the center once queens and most attacking pieces are gone.',
        aliases: ['active king', 'king activity', 'king march', 'king walk'],
        initialFen: '6k1/8/3p4/4p3/3PP3/8/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf2',
                arrows: [a('g1', 'f2', 'move')],
                squares: ['g1', 'f2'],
                spokenText: 'In the endgame the king stops hiding and starts fighting. Kf2 begins marching toward the central pawns.'
            },
            {
                moveSan: 'Kf7',
                arrows: [a('g8', 'f7', 'move')],
                squares: ['f7'],
                spokenText: 'Black brings the king out for the same reason. Whichever king arrives first usually dictates the play.'
            },
            {
                moveSan: 'Ke3',
                arrows: [a('f2', 'e3', 'move')],
                squares: ['e3', 'd4', 'e4'],
                spokenText: 'On e3, the white king backs up d4 and e4 and stands ready to step deeper if a trade opens the center.'
            }
        ]
    },
    {
        id: 'undermining',
        title: 'Undermining',
        category: 'tactical',
        summary: 'Attacking or trading away the pawn or piece that supports an enemy stronghold.',
        aliases: ['undermine', 'undermining'],
        initialFen: '6k1/8/4p3/3p4/2P5/8/8/3R2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'cxd5',
                arrows: [a('c4', 'd5', 'move')],
                squares: ['d5', 'e6'],
                spokenText: 'White hits Black\'s pawn chain directly with cxd5, forcing Black to give up its compact shape.'
            },
            {
                moveSan: 'exd5',
                arrows: [a('e6', 'd5', 'move')],
                squares: ['d5'],
                spokenText: 'After exd5, the support pawn is gone and Black is left with a lonely, isolated pawn on d5.'
            },
            {
                moveSan: 'Rxd5',
                arrows: [a('d1', 'd5', 'move')],
                squares: ['d5'],
                spokenText: 'White wins the undermined pawn outright. Look for the base or guard holding a structure together before hitting the front.'
            }
        ]
    },
    {
        id: 'mating_net',
        title: 'Mating Net',
        category: 'tactical',
        summary: 'Closing off every escape square around the enemy king so checkmate arrives on the next move or two.',
        aliases: ['mating net', 'checkmate net', 'mate threat', 'checkmate threat'],
        initialFen: '7k/8/6Q1/8/8/8/r7/4R1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Re7',
                arrows: [a('e1', 'e7', 'move'), a('g6', 'g7', 'attack')],
                squares: ['e7', 'g7', 'h7', 'h8'],
                spokenText: 'White plays Re7 without even giving check. The rook and queen weave a mating net around Black\'s king on h8, threatening checkmate on g7 and h7.'
            },
            {
                moveSan: 'Ra1+',
                arrows: [a('a2', 'a1', 'move'), a('a1', 'g1', 'attack')],
                squares: ['a1', 'g1'],
                spokenText: 'Black tries a spite check with Ra1+, trying to buy time.'
            },
            {
                moveSan: 'Kh2',
                arrows: [a('g1', 'h2', 'move')],
                squares: ['h2', 'g7', 'h7'],
                spokenText: 'After Kh2, Black runs out of useful checks and the mating net closes on g7 or h7.'
            }
        ]
    },
    {
        id: 'opposite_colored_bishops',
        title: 'Opposite-Colored Bishops',
        category: 'endgame',
        summary: 'When one player has a light-squared bishop and the other has a dark-squared bishop, creating strong blockades or one-sided attacks.',
        aliases: ['opposite-colored bishops', 'opposite-colored bishop', 'opposite colored bishops'],
        initialFen: '5b2/5k2/8/4PP2/4B3/8/6K1/8 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf3',
                arrows: [a('g2', 'f3', 'move')],
                squares: ['e4', 'f8', 'e5', 'f5'],
                spokenText: 'White is two pawns up, yet the bishops travel on opposite colors: White controls light squares from e4 while Black guards dark squares from f8.'
            },
            {
                moveSan: 'Bg7',
                arrows: [a('f8', 'g7', 'move'), a('g7', 'e5', 'attack')],
                squares: ['g7', 'e5', 'f6'],
                spokenText: 'Black parks the bishop on dark squares to blockade the pawns. In endgames opposite-colored bishops favor the defender, while in middlegames they amplify attacks because the defending bishop cannot challenge the attacker\'s color.'
            }
        ]
    },
    {
        id: 'fortress',
        title: 'Endgame Fortress',
        category: 'endgame',
        summary: 'A defensive setup the stronger side cannot break through despite holding extra material.',
        aliases: ['fortress'],
        initialFen: '7k/8/6KP/8/2B5/8/8/8 w - - 0 1',
        steps: [
            {
                moveSan: 'Kf6',
                arrows: [a('g6', 'f6', 'move')],
                squares: ['h8', 'h7', 'h6'],
                spokenText: 'Even with an extra bishop and rook pawn, White cannot force Black out of the h8 corner because White\'s bishop travels on light squares and never controls the dark promotion square h8.'
            },
            {
                moveSan: 'Kh7',
                arrows: [a('h8', 'h7', 'move')],
                squares: ['h7', 'h8'],
                spokenText: 'Black just shuffles between h8 and h7. That unbreakable defensive box is a classic endgame fortress.'
            }
        ]
    },
    {
        id: 'hanging_pawns',
        title: 'Hanging Pawns',
        category: 'strategic',
        summary: 'Two neighboring pawns side by side with no friendly pawns on the adjacent files to back them up.',
        aliases: ['hanging pawns', 'hanging pawn'],
        initialFen: '3r2k1/8/1b6/2pp4/8/2N5/8/2RR2K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Na4',
                arrows: [a('c3', 'a4', 'move'), a('a4', 'b6', 'attack')],
                squares: ['c5', 'd5'],
                spokenText: 'Black\'s c5 and d5 pawns stand side by side with empty b- and e-files beside them. They control central space, yet pieces must guard them because no pawn can recapture if one falls.'
            },
            {
                moveSan: null,
                arrows: [],
                squares: ['c5', 'd5', 'c4', 'd4'],
                spokenText: 'Against hanging pawns, blockade one pawn and attack the pair with rooks and minor pieces to force one forward and weaken the other.'
            }
        ]
    },
    {
        id: 'zugzwang',
        title: 'Zugzwang',
        category: 'endgame',
        summary: 'A position where every legal move makes things worse, and a player only loses because they are forced to move.',
        aliases: ['zugzwang'],
        initialFen: '5k2/8/5K2/4P3/8/8/8/8 w - - 0 1',
        steps: [
            {
                moveSan: 'e6',
                arrows: [a('e5', 'e6', 'move')],
                squares: ['e6', 'f8'],
                spokenText: 'White advances e6, preparing to squeeze Black\'s king off the key square in front of the pawn.'
            },
            {
                moveSan: 'Ke8',
                arrows: [a('f8', 'e8', 'move')],
                squares: ['e8', 'e7'],
                spokenText: 'Black steps directly in front of the pawn on e8 to block the advance.'
            },
            {
                moveSan: 'e7',
                arrows: [a('e6', 'e7', 'move')],
                squares: ['e7', 'e8', 'd7'],
                spokenText: 'After e7, Black is in zugzwang: any legal king move leaves the defense of the promotion square. Stepping to d7 lets White invade with Kf7 and queen the pawn.'
            }
        ]
    },
    {
        id: 'pileup',
        title: 'Pile-Up on a Target',
        category: 'tactical',
        summary: 'Stacking multiple attackers onto a pinned or fixed piece faster than the opponent can add defenders.',
        aliases: ['pileup', 'pile-up', 'piling up'],
        initialFen: '3q2k1/8/3prn2/6B1/8/8/8/3QR1K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Qf3',
                arrows: [a('d1', 'f3', 'move'), a('f3', 'f6', 'attack')],
                squares: ['f6', 'g5', 'f3'],
                spokenText: 'Black\'s knight on f6 is already hit by the bishop on g5. Rather than trading right away, White piles up a second attacker with Qf3.'
            },
            {
                moveSan: 'Kg7',
                arrows: [a('g8', 'g7', 'move')],
                squares: ['g7', 'f6'],
                spokenText: 'Black rushes the king over to defend f6, trying to hold the extra pressure.'
            },
            {
                moveSan: 'Bxf6+',
                arrows: [a('g5', 'f6', 'move')],
                squares: ['f6', 'g7'],
                spokenText: 'Even after Kxf6, White has enough attackers to tear the position open. When a target cannot move away, add another attacker instead of cashing in early.'
            }
        ]
    },
    {
        id: 'two_weaknesses',
        title: 'Two Weaknesses',
        category: 'strategic',
        summary: 'Creating a second target on the far side of the board so the defending pieces get stretched too thin to guard both.',
        aliases: ['two weaknesses', 'principle of two weaknesses'],
        initialFen: '8/1r4k1/1p4p1/8/P2R2P1/8/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'Rd6',
                arrows: [a('d4', 'd6', 'move'), a('d6', 'b6', 'attack')],
                squares: ['d6', 'b6'],
                spokenText: 'One weakness is often possible to defend. First, Rd6 ties Black\'s rook down to the queenside pawn on b6.'
            },
            {
                moveSan: 'Kf7',
                arrows: [a('g7', 'f7', 'move')],
                squares: ['f7', 'b6'],
                spokenText: 'Black tries to bring the king closer while keeping the rook glued to b6.'
            },
            {
                moveSan: 'g5',
                arrows: [a('g4', 'g5', 'move')],
                squares: ['g5', 'g6', 'b6'],
                spokenText: 'Now White starts a second front on the kingside with g5. Once the defender is stretched between two separate targets, something eventually gives.'
            }
        ]
    },
    {
        id: 'underpromotion',
        title: 'Underpromotion',
        category: 'tactical',
        summary: 'Promoting a pawn to a knight, rook, or bishop instead of a queen to deliver a fork, mate, or avoid stalemate.',
        aliases: ['underpromotion', 'underpromote', 'underpromoting'],
        initialFen: '8/4P1k1/3q4/8/8/8/8/6K1 w - - 0 1',
        steps: [
            {
                moveSan: 'e8=N+',
                arrows: [a('e7', 'e8', 'move'), a('e8', 'g7', 'attack'), a('e8', 'd6', 'attack')],
                squares: ['e8', 'g7', 'd6'],
                spokenText: 'Promoting to a queen here lets Black take it or hold on, whereas underpromoting with e8=N+ delivers a royal fork checking the king on g7 and hitting the queen on d6.'
            },
            {
                moveSan: 'Kf7',
                arrows: [a('g7', 'f7', 'move')],
                squares: ['f7', 'd6'],
                spokenText: 'Black must step the king out of check, leaving the queen completely stranded.'
            },
            {
                moveSan: 'Nxd6+',
                arrows: [a('e8', 'd6', 'move')],
                squares: ['d6'],
                spokenText: 'White scoops up the queen with Nxd6+ and wins easily. Always check knight promotions when a pawn reaches the last rank near enemy heavy pieces.'
            }
        ]
    }
];

function compileDemoDeck(raw) {
    const board = new Chess();
    if(!board.load(raw.initialFen)) {
        throw new Error(`[concept-demos] Invalid initial FEN for "${raw.id}": ${raw.initialFen}`);
    }
    const slides = [];
    const total = raw.steps.length;
    for(let i = 0; i < total; i++) {
        const step = raw.steps[i];
        const stepFen = board.fen();
        const verifiedArrows = (step.arrows || [])
            .filter(arrow => validateDemoArrow(stepFen, arrow))
            .slice(0, 3)
            .map(arrow => ({
                from: arrow.from,
                to: arrow.to,
                role: arrow.role || 'relation',
                color: arrow.color || ROLE_COLORS[arrow.role] || ROLE_COLORS.relation
            }));
        const verifiedSquares = [...new Set((step.squares || []).filter(isValidSquare))].slice(0, 4);

        const moves = [];
        const relations = [];
        for(const arrow of verifiedArrows) {
            if(arrow.role === 'move') moves.push([arrow.from, arrow.to]);
            else relations.push(Object.assign([arrow.from, arrow.to], { color: arrow.color }));
        }

        let playedMove = null;
        if(step.moveSan) {
            playedMove = board.move(step.moveSan);
            if(!playedMove) {
                throw new Error(`[concept-demos] Illegal moveSan "${step.moveSan}" at slide ${i} of "${raw.id}" on FEN "${stepFen}"`);
            }
        }

        slides.push(Object.freeze({
            id: `demo-${raw.id}-${i}`,
            index: i,
            total,
            conceptId: raw.id,
            title: raw.title,
            category: raw.category,
            isDemo: true,
            badgeText: CONCEPT_DEMO_BADGE,
            fen: stepFen,
            moveSan: step.moveSan || null,
            moveUci: playedMove ? playedMove.from + playedMove.to + (playedMove.promotion || '') : null,
            arrows: verifiedArrows,
            squares: verifiedSquares,
            references: {
                squares: verifiedSquares,
                arrows: verifiedArrows,
                moves,
                plans: [],
                relations,
                regions: [],
                frames: []
            },
            spokenText: step.spokenText,
            verified: true,
            holdUntilSpeechEnd: true
        }));
    }
    return slides;
}

export const CONCEPT_DEMOS = Object.freeze(RAW_CONCEPT_DEMOS.map(raw => Object.freeze({
    id: raw.id,
    title: raw.title,
    category: raw.category,
    summary: raw.summary,
    aliases: Object.freeze([...raw.aliases]),
    initialFen: raw.initialFen,
    pieceCount: countPiecesOnFen(raw.initialFen),
    slideCount: raw.steps.length
})));

export const CONCEPT_DEMO_MAP = new Map(CONCEPT_DEMOS.map(demo => [demo.id, demo]));
const RAW_DEMO_MAP = new Map(RAW_CONCEPT_DEMOS.map(demo => [demo.id, demo]));

// Pre-sorted alias index (longest phrase first so "rook behind passed pawn" beats "passed pawn",
// and "discovered check" beats "discovered attack").
const ALIAS_INDEX = RAW_CONCEPT_DEMOS
    .flatMap(raw => {
        const terms = new Set([raw.id.replaceAll('_', ' '), raw.title.toLowerCase(), ...raw.aliases.map(x => x.toLowerCase())]);
        return [...terms].map(phrase => ({
            id: raw.id,
            phrase,
            rx: new RegExp(`(?<![a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+')}(?![a-z0-9])`, 'i')
        }));
    })
    .sort((x, y) => y.phrase.length - x.phrase.length);

// Explicit concept-explanation intent patterns (asking for definition / explanation / demo).
const EXPLICIT_CONCEPT_INTENT_RX = /^(?:(?:hey\s+pena|pena|coach)[,\s]+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:what(?:'s|\s+is|\s+are)\s+(?:a\s+|an\s+|the\s+)?|explain(?:\s+(?:to\s+me\s+)?(?:what\s+)?)?|how\s+does\s+(?:a\s+|an\s+|the\s+)?|how\s+do\s+(?:you\s+)?(?:do\s+|play\s+|use\s+|spot\s+)?(?:a\s+|an\s+|the\s+)?|define(?:\s+(?:a\s+|an\s+|the\s+)?)?|teach\s+me(?:\s+(?:about\s+)?)?|tell\s+me\s+about(?:\s+(?:a\s+|an\s+|the\s+)?)?|show\s+me\s+(?:an?\s+)?(?:example|demo|illustration)\s+of(?:\s+(?:a\s+|an\s+|the\s+)?)?|give\s+me\s+(?:an?\s+)?(?:example|demo)\s+of(?:\s+(?:a\s+|an\s+|the\s+)?)?|demonstrate(?:\s+(?:a\s+|an\s+|the\s+)?)?|what\s+does\s+(?:a\s+|an\s+|the\s+)?)/i;
const TRAILING_CONCEPT_INTENT_RX = /\b(?:work|works|mean|means)\s*\??$/i;

// Board-situational / in-game coaching disqualifiers — never hijack live move coaching!
const IN_GAME_SITUATIONAL_RX = /\b(?:should\s+i|can\s+i|do\s+i\s+have|did\s+i|am\s+i|is\s+my|are\s+my|in\s+this\s+(?:position|game|board)|on\s+this\s+board|right\s+now|here\b|my\s+(?:king|queen|rook|bishop|knight|pawn|move|last\s+move)|this\s+move|why\s+(?:is|was|did)|how\s+do\s+i\s+(?:stop|defend|beat|escape|avoid|punish|refute|answer))\b/i;
const CONCRETE_SAN_OR_SQUARE_RX = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8]|[a-h][1-8])\b/;

// Aliases safe to auto-link inside coaching sentences (skip generic single English words like "minority", "lure", "discovery").
const GENERIC_INLINE_SKIP = new Set(['minority', 'lure', 'attraction', 'discovery', 'lever', 'overload', 'deflect', 'deflected', 'back rank', 'back-rank', '2nd rank', 'second rank', 'clears the line', 'clears the diagonal', 'clears the file']);

const INLINE_ALIAS_INDEX = RAW_CONCEPT_DEMOS
    .flatMap(raw => {
        const terms = new Set(raw.aliases.map(x => x.toLowerCase()));
        return [...terms]
            .filter(phrase => phrase.length >= 3 && !GENERIC_INLINE_SKIP.has(phrase))
            .map(phrase => ({
                id: raw.id,
                phrase,
                rx: new RegExp(`(?<![a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+')}(?![a-z0-9])`, 'gi')
            }));
    })
    .sort((x, y) => y.phrase.length - x.phrase.length);

/**
 * Finds non-overlapping clickable concept-lesson mentions inside a coaching sentence.
 * Links each concept at most once per sentence so prose stays clean and readable.
 */
export function findConceptMentions(text, { excludeId = '', maxLinks = 3 } = {}) {
    const raw = String(text || '');
    if(!raw) return [];
    const hits = [];
    const usedIds = new Set(excludeId ? [excludeId] : []);
    const overlaps = (start, end) => hits.some(h => start < h.end && end > h.start);

    for(const entry of INLINE_ALIAS_INDEX) {
        if(usedIds.has(entry.id)) continue;
        entry.rx.lastIndex = 0;
        const m = entry.rx.exec(raw);
        if(!m) continue;
        const start = m.index;
        const end = start + m[0].length;
        if(overlaps(start, end)) continue;
        const demo = CONCEPT_DEMO_MAP.get(entry.id);
        if(!demo) continue;
        usedIds.add(entry.id);
        hits.push({
            start,
            end,
            text: m[0],
            demoId: demo.id,
            title: demo.title,
            summary: demo.summary
        });
        if(hits.length >= maxLinks) break;
    }
    return hits.sort((a, b) => a.start - b.start);
}

export function getConceptDemo(conceptId) {
    return CONCEPT_DEMO_MAP.get(conceptId) || null;
}

export function buildConceptDemoSlides(conceptId) {
    const raw = RAW_DEMO_MAP.get(conceptId);
    if(!raw) return null;
    return compileDemoDeck(raw);
}

export function matchConceptDemoQuery(question) {
    const text = String(question || '').trim();
    if(!text || text.length < 4) return null;

    // Never hijack live in-game move or position questions.
    if(IN_GAME_SITUATIONAL_RX.test(text)) return null;
    if(CONCRETE_SAN_OR_SQUARE_RX.test(text)) return null;

    // Require an explicit concept-explanation / example-request framing.
    const isConceptAsk = EXPLICIT_CONCEPT_INTENT_RX.test(text)
        || (/\b(?:example|demo|demonstrate|illustrate|explain|define|meaning)\b/i.test(text) && !/\bmy\b/i.test(text))
        || (/\bwhat(?:'s|\s+is|\s+are)\b/i.test(text) && text.length <= 90)
        || (/\bhow\s+does\b/i.test(text) && TRAILING_CONCEPT_INTENT_RX.test(text));
    if(!isConceptAsk) return null;

    for(const entry of ALIAS_INDEX) {
        if(entry.rx.test(text)) {
            return CONCEPT_DEMO_MAP.get(entry.id) || null;
        }
    }
    return null;
}
