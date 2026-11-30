import test from 'node:test';
import assert from 'node:assert/strict';
import { chess, binPropPerspective } from '../binprop-chess.js';
import { binPropValues, pcfBinPropMotifs } from '../binprop-full.js';
import { Chess } from '../../libraries/chessjs/chess.js';
import { positions, representativePositions } from './binprop-benchmark.mjs';

test('BinProp compatibility keeps geometric attacks and absolute pins distinct', () => {
    const board = new chess.Board('4r2k/8/8/8/8/8/4R3/4K3 w - - 0 1');
    assert.equal(board.is_pinned(chess.WHITE, chess.square(4, 1)), true);
    assert.ok(board.attacks(chess.square(4, 1)).has(chess.square(3, 1)));
    assert.ok(!board.legal_moves.some(move => move.from_square === chess.square(4, 1) && move.to_square === chess.square(3, 1)));
    assert.ok(board.attackers(chess.WHITE, chess.square(3, 1)).has(chess.square(4, 1)));
});

test('BinProp move replay preserves castling, en-passant and promotion semantics', () => {
    const castle = new chess.Board('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const move = castle.legal_moves.find(item => item.from_square === 4 && item.to_square === 6);
    assert.ok(move);
    castle.push(move);
    assert.deepEqual(castle.piece_at(5), { piece_type: 'r', color: true });
    castle.pop();
    assert.equal(castle.has_kingside_castling_rights(chess.WHITE), true);
    assert.deepEqual(castle.piece_at(7), { piece_type: 'r', color: true });

    const fen = 'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
    const ep = new chess.Board(fen), capture = ep.legal_moves.find(item => ep.is_en_passant(item));
    assert.ok(capture);
    ep.push(capture);
    assert.equal(ep.piece_at(chess.square(3, 4)), null);
    ep.pop();
    assert.equal(binPropPerspective(fen, 'w').split(' ')[3], 'd6');
    assert.equal(binPropPerspective(fen, 'b').split(' ')[3], '-');

    const promotion = new chess.Board('7k/P7/8/8/8/8/8/K7 w - - 0 1');
    const moves = promotion.legal_moves.filter(item => item.from_square === chess.square(0, 6));
    assert.deepEqual(new Set(moves.map(item => item.promotion)), new Set(['q', 'r', 'b', 'n']));
    promotion.push(moves.find(item => item.promotion === 'n'));
    assert.equal(promotion.piece_type_at(chess.square(0, 7)), 'n');
    promotion.pop();
    assert.equal(promotion.piece_type_at(chess.square(0, 6)), 'p');
});

test('the complete pinned Opus catalog produces booleans for each perspective', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    assert.equal(pcfBinPropMotifs.length, 30);
    for(const side of ['w', 'b']) assert.ok(binPropValues(fen, side).every(value => typeof value === 'boolean'));
});

test('cached board queries remain isolated and invalidate after moves, null moves and perspective changes', () => {
    const fen = 'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
    const board = new chess.Board(fen);
    const snapshot = board => ({
        pieces:[...board.piece_map()],
        pawns:[...board.pieces(chess.PAWN, chess.WHITE)],
        attacks:Array.from({ length:64 }, (_, square) => [...board.attacks(square)]),
        attackers:Array.from({ length:64 }, (_, square) =>
            [chess.WHITE, chess.BLACK].map(color => [...board.attackers(color, square)])),
        legal:board.legal_moves
    });
    const before = snapshot(board);
    const pieces = board.piece_map();
    pieces.values().next().value.color = false;
    pieces.clear();
    board.pieces(chess.PAWN, chess.WHITE).clear();
    board.attackers(chess.WHITE, chess.square(4, 4)).clear();
    board.attacks(chess.square(4, 4)).clear();
    board.legal_moves[0].to_square = -1;
    board.cachedLegalMoves()[0].to_square = -1;
    board.board.clear();
    assert.deepEqual(snapshot(board), before);
    assert.deepEqual(snapshot(new chess.Board(fen)), before);
    board.push(board.legal_moves.find(move => board.is_en_passant(move)));
    assert.deepEqual(snapshot(board), snapshot(new chess.Board(board.board.fen())));
    board.pop();
    assert.deepEqual(snapshot(board), before);
    board.push(null);
    assert.deepEqual(snapshot(board), snapshot(new chess.Board(board.board.fen())));
    board.pop();
    assert.deepEqual(snapshot(board), before);
    board.turn = chess.BLACK;
    assert.deepEqual(snapshot(board), snapshot(new chess.Board(board.board.fen())));
});

test('SAN-free numeric legal generation matches Chess.js through diverse saved and played positions', () => {
    const square = name => (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97;
    for(const fen of representativePositions()) {
        const reference = new Chess(fen), board = new chess.Board(fen);
        const expected = reference.moves({ verbose:true }).map(move => ({
            from_square:square(move.from), to_square:square(move.to), promotion:move.promotion || null, flags:move.flags
        }));
        assert.deepEqual(board.legal_moves, expected, fen);
        assert.equal(board.is_check(), reference.in_check(), fen);
        assert.equal(board.is_insufficient_material(), reference.insufficient_material(), fen);
        for(const move of expected) {
            const code = name => 'abcdefgh'[name % 8] + ((name >> 3) + 1);
            reference.move({ from:code(move.from_square), to:code(move.to_square), promotion:move.promotion || undefined });
            board.push(move);
            assert.equal(board.board.fen(), reference.fen(), fen);
            // Diagnostic collections cannot mutate the actual stack or cached board.
            board.saved.length = 0;
            board.pop();
            reference.undo();
            assert.equal(board.board.fen(), fen);
        }
    }
});

test('failed pushes preserve the stack and null moves preserve python-chess clocks and EP semantics', () => {
    const fen = 'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 7 3';
    const board = new chess.Board(fen);
    assert.throws(() => board.push({ from_square:0, to_square:63 }), /illegal move/);
    assert.equal(board.board.fen(), fen);
    assert.throws(() => board.pop(), /underflow/);
    board.push(null);
    assert.equal(board.board.fen(), fen.replace(' b ', ' w ').replace(' 7 3', ' 8 4'));
    board.pop();
    assert.equal(board.board.fen(), fen);
    const pinned = '4k3/8/8/r4pPK/8/8/8/8 w - f6 0 1';
    assert.equal(binPropPerspective(pinned, 'w').split(' ')[3], '-');
    assert.ok(!new chess.Board(pinned).legal_moves.some(move => move.flags.includes('e')));
});

test('rook captures update both castling rights and promotion captures retain capture flags', () => {
    const castle = new chess.Board('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    castle.push(castle.legal_moves.find(move => move.from_square === 0 && move.to_square === 56));
    assert.equal(castle.has_queenside_castling_rights(chess.WHITE), false);
    assert.equal(castle.has_queenside_castling_rights(chess.BLACK), false);
    assert.equal(castle.has_kingside_castling_rights(chess.WHITE), true);
    castle.pop();
    assert.equal(castle.has_queenside_castling_rights(chess.BLACK), true);
    const promotion = new chess.Board('1r5k/P7/8/8/8/8/8/K7 w - - 0 1');
    const move = promotion.legal_moves.find(move => move.to_square === 57 && move.promotion === 'n');
    assert.equal(move.flags, 'cp');
    assert.equal(promotion.is_capture(move), true);
    promotion.push(move);
    assert.deepEqual(promotion.piece_at(57), { piece_type:'n', color:true });
    promotion.pop();
    assert.deepEqual(promotion.piece_at(57), { piece_type:'r', color:false });
});

test('all 30 motif results retain pre-acceleration outputs across saved positions and both perspectives', () => {
    const expected = [
        ['000000000001000000000000000000', '000000000001000000000000000000'],
        ['000000000001000001000000000001', '010000100000000010010000000000'],
        ['000111100000000000000001000000', '000000000001001000000000000000'],
        ['000000000000000000000100100000', '010001011001000000110000000000'],
        ['000000000000000000000000100000', '011011101111000111000000000000'],
        ['000000000000001001000000000000', '010101100000000100000000000000'],
        ['000000000000001001000000000000', '010001000000000000000000000000'],
        ['000010000001000000000000000000', '000000100001000000000000000000'],
        ['000000000000000000000000000000', '000001100000000000000000000000'],
        ['000000000000000000000000000000', '000000000000000000000000000000'],
        ['010001100010000101000000000000', '000000000000000000000000000000'],
        ['100000100010001001000000000000', '000000000000000000000000000001'],
        ['100001101010001001000000000000', '000000000000000000000000000000'],
        ['100001101010001001000000000000', '000000000000000000000000000000'],
        ['000000000000000000000000000000', '000000000000000000000000000000']
    ];
    for(const [index, fen] of positions.entries()) for(const [sideIndex, side] of ['w', 'b'].entries()) {
        const values = binPropValues(fen, side);
        assert.equal(values.map(Number).join(''), expected[index][sideIndex], `${side}: ${fen}`);
        assert.ok(Object.isFrozen(values));
    }
});

test('selective BinProps preserve vector indices and expand partial caches without claiming completeness', () => {
    const selected = ['PS', 'KZ', 'FORK'];
    const selectedIndices = pcfBinPropMotifs.map((motif, index) => selected.includes(motif.code) ? index : -1)
        .filter(index => index >= 0);
    for(const fen of positions) for(const side of ['w', 'b']) {
        const fields = fen.split(' ');
        fields[5] = String(Number(fields[5]) + 5000);
        const cold = fields.join(' '), expected = binPropValues(fen, side);
        const partial = binPropValues(cold, side, selected);
        assert.equal(partial.length, 30);
        assert.ok(Object.isFrozen(partial));
        for(let index = 0; index < 30; index++)
            assert.equal(partial[index], selectedIndices.includes(index) ? expected[index] : undefined);
        const materialIndex = pcfBinPropMotifs.findIndex(motif => motif.code === 'MAT');
        const material = binPropValues(cold, side, [pcfBinPropMotifs[materialIndex].id, 'MAT']);
        assert.equal(material[materialIndex], expected[materialIndex]);
        assert.equal(material[selectedIndices[0]], undefined);
        const full = binPropValues(cold, side);
        assert.deepEqual(full, expected);
        assert.equal(binPropValues(cold, side), full);
        assert.deepEqual(binPropValues(cold, side, selected), partial);
        assert.equal(partial[materialIndex], undefined);
        assert.deepEqual(binPropValues(cold, side, []), Array(30).fill(undefined));
        assert.deepEqual(binPropValues(cold, side, pcfBinPropMotifs.map(motif => motif.code)), full);
    }
});

test('selective BinProp requests reject malformed or unknown selections explicitly', () => {
    const fen = positions[0];
    for(const selection of ['MAT', null, new Set(['MAT'])])
        assert.throws(() => binPropValues(fen, 'w', selection), /selection must be an array/);
    for(const selection of [['UNKNOWN'], ['MAT', 0], [undefined], Array(1)])
        assert.throws(() => binPropValues(fen, 'w', selection), /Unknown BinProp predicate/);
    assert.throws(() => binPropValues(fen, 'invalid', []), /valid perspective/);
    assert.ok(binPropValues(fen, 'w').every(value => typeof value === 'boolean'));
});
