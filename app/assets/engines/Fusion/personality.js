import { matrixBoard, matrixMove, attackMatrix } from '../../js/personality/boardFeatures.js';

const pieceValues = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const clamp = value => Math.max(-1, Math.min(1, value));
const file = square => square.charCodeAt(0) - 97;
const rank = square => Number(square[1]) - 1;
const distance = (a, b) => Math.max(Math.abs(file(a) - file(b)), Math.abs(rank(a) - rank(b)));

const squareName = square => 'abcdefgh'[square % 8] + ((square >> 3) + 1);
const values = [0, 1, 3, 3, 5, 9, 0];

function defensiveState(board, color) {
    const pieces = board.pieces, graph = attackMatrix(pieces);
    const king = pieces.indexOf(color * 6), enemyKing = pieces.indexOf(-color * 6);
    if(king < 0 || enemyKing < 0) throw new Error('Fusion personality requires both kings.');
    const ownOffset = color > 0 ? 0 : 64, enemyOffset = color > 0 ? 64 : 0;
    let shelter = 0, pressure = 0, exposure = 0, material = 0;
    for(let x = Math.max(0, king % 8 - 1); x <= Math.min(7, king % 8 + 1); x++) {
        for(let y = Math.max(0, (king >> 3) - 1); y <= Math.min(7, (king >> 3) + 1); y++)
            if(graph.counts[enemyOffset + y * 8 + x]) pressure++;
        for(let step = 1; step <= 2; step++) {
            const y = (king >> 3) + color * step;
            if(y >= 0 && y < 8 && pieces[y * 8 + x] === color) shelter += step === 1 ? 1 : 0.5;
        }
    }
    for(let square = 0; square < 64; square++) {
        const piece = pieces[square], type = Math.abs(piece);
        if(type >= 2 && type <= 5) material += values[type];
        if(Math.sign(piece) === color && type !== 6 && graph.counts[enemyOffset + square])
            exposure += values[type] * (graph.counts[ownOffset + square] ? 0.25 : 1);
    }
    return { king:squareName(king), enemyKing:squareName(enemyKing), shelter, pressure, exposure,
        phase:Math.min(1, material / 62) };
}

export function moveFeatures(fen, legal) {
    const board = matrixBoard(fen), color = board.color;
    const before = defensiveState(board, color);
    const fullmove = Number(fen.split(' ')[5]);
    const features = new Map();

    for(const [uci, move] of legal) {
        const after = defensiveState(matrixMove(board, move), color);

        const advance = (rank(move.to) - rank(move.from)) * color;
        const exchange = move.captured ? Math.min(pieceValues[move.piece], pieceValues[move.captured]) / 9 : 0;
        features.set(uci, {
            check: Number(/[+#]/.test(move.san)),
            capture: Number(Boolean(move.captured)),
            advance: clamp(advance / 2),
            retreat: Number(move.piece !== 'p' && advance < 0),
            central: Number(/^[c-f][3-6]$/.test(move.to)),
            development: Number('nb'.includes(move.piece) && move.from[1] === (color > 0 ? '1' : '8') && advance > 0),
            earlyQueen: Number(move.piece === 'q' && fullmove <= 10),
            castle: Number(/[kq]/.test(move.flags)),
            exchange,
            queenTrade: Number(move.piece === 'q' && move.captured === 'q'),
            pawnStorm: move.piece === 'p' && advance > 0
                ? clamp((distance(move.from, before.enemyKing) - distance(move.to, after.enemyKing)) / 2) : 0,
            kingSafety: clamp((before.pressure - after.pressure) / 3) * before.phase,
            shelter: clamp((after.shelter - before.shelter) / 2) * before.phase,
            rescue: clamp((before.exposure - after.exposure) / 5)
        });
    }
    return features;
}

export function personalityAdjustment(features, personality, strength, personalStyle = {}) {
    if(!features) return 0;
    const adjustment = Object.entries(personality.style)
        .reduce((sum, [key, weight]) => sum + weight * (features[key] || 0), 0) * strength / 100;
    const individual = Object.entries(personalStyle)
        .reduce((sum, [key, weight]) => sum + weight * (features[key] || 0), 0);

    // A style can multiply policy odds, but cannot replace the learned policy.
    return Math.max(-2, Math.min(2, adjustment + Math.max(-0.5, Math.min(0.5, individual))));
}