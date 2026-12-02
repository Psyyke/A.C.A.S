import test from 'node:test';
import assert from 'node:assert/strict';
import { createTacticalShapes, findTactics, tacticalFlags } from '../app/assets/js/instance/tacticalVision.js';

const fen = pieces => {
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for(const [square, piece] of Object.entries(pieces)) board[8 - Number(square[1])][square.charCodeAt(0) - 97] = piece;
    return board.map(row => {
        let text = '', empty = 0;
        for(const piece of [...row, '*']) {
            if(!piece) empty++;
            else { if(empty) text += empty; empty = 0; if(piece !== '*') text += piece; }
        }
        return text;
    }).join('/') + ' w - - 0 1';
};
const index = square => (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;

test('pin threads distinguish absolute pins, relative pins, x-rays and ordinary blocked lines', () => {
    const position = { e8: 'k', e7: 'n', e1: 'R', g1: 'K' };
    const pins = pieces => findTactics(fen(pieces), { renderPins: true }).pins.filter(item => item.from === index('e1'));
    assert.equal(pins(position).length, 1);
    assert.equal(pins(position)[0].xray, false);
    assert.equal(pins({ ...position, e7: 'N' })[0].xray, true);
    assert.equal(pins({ ...position, e6: 'q' }).length, 0, 'a second blocker breaks the absolute pin');
    assert.equal(pins({ ...position, e8: 'q', a8: 'k' }).length, 1, 'a knight can be relatively pinned to a queen');
    assert.equal(pins({ ...position, e8: 'p', a8: 'k' }).length, 0, 'a less valuable piece is not a pin target');
});

test('forks require legal attacks on two valuable enemy pieces, not pawn coverage or a pinned attacker', () => {
    const position = { a1: 'K', h8: 'k', d4: 'N', c6: 'r', e6: 'q' };
    const forks = pieces => findTactics(fen(pieces), { renderForks: true }).forks.filter(item => item.from === index('d4'));
    assert.deepEqual(forks(position)[0].targets.sort((a, b) => a - b), [index('c6'), index('e6')]);
    assert.equal(forks({ ...position, e6: 'p' }).length, 0);
    assert.equal(forks({ ...position, a1: null, d1: 'K', d8: 'r' }).length, 0, 'a knight pinned to its king cannot fork');
});

test('overload markers require two threatened pieces that lose their protection when the defender is removed', () => {
    const position = { g1: 'K', h8: 'k', b8: 'r', f8: 'r', d5: 'B', b3: 'R', d3: 'P', f3: 'R' };
    const defenders = pieces => findTactics(fen(pieces), { renderOverloaded: true }).overloaded;
    const bishop = defenders(position).find(item => item.from === index('d5'));
    assert.deepEqual(bishop.targets.sort((a, b) => a - b), [index('b3'), index('f3')]);
    assert.equal(defenders({ ...position, d1: 'Q' }).some(item => item.from === index('d5')), false,
        'independent backup defenders remove the overload');
    assert.equal(defenders({ ...position, f8: null }).some(item => item.from === index('d5')), false,
        'defending two pieces is not enough when only one is under attack');
});

test('passed-pawn runways look ahead on adjacent files, stop at blockers and mirror for black', () => {
    const position = { a1: 'K', h8: 'k', d5: 'P' };
    const pawns = pieces => findTactics(fen(pieces), { renderPassedPawns: true }).passed;
    assert.deepEqual(pawns(position)[0].path, ['d6', 'd7', 'd8'].map(index));
    assert.equal(pawns({ ...position, e6: 'p' }).length, 0);
    assert.equal(pawns({ ...position, e4: 'p' }).some(item => item.from === index('d5')), true,
        'an enemy pawn behind cannot stop a passed pawn');
    const blocked = pawns({ ...position, d7: 'n' })[0];
    assert.deepEqual(blocked.path, [index('d6')]);
    assert.equal(blocked.promotes, false);
    const black = pawns({ a1: 'K', h8: 'k', d4: 'p' })[0];
    assert.deepEqual(black.path, ['d3', 'd2', 'd1'].map(index));
    assert.equal(black.promotes, true);
});

test('king gates use the resulting board, including discovered attacks, captures and opposing king control', () => {
    const targets = pieces => findTactics(fen(pieces), { renderKingEscapes: true }).escapes
        .find(item => item.from === index('e1'))?.targets || [];
    assert.ok(!targets({ e1: 'K', h8: 'k', a1: 'r' }).includes(index('f1')),
        'moving the king cannot uncover a rook attack on its destination');
    assert.ok(targets({ e1: 'K', h8: 'k', e2: 'r' }).includes(index('e2')), 'an undefended checking rook can be captured');
    assert.ok(!targets({ e1: 'K', h8: 'k', e2: 'r', e8: 'r' }).includes(index('e2')), 'a defended rook cannot be captured');
    assert.ok(!targets({ e1: 'K', e3: 'k' }).includes(index('e2')));
    assert.ok(!targets({ e1: 'K', h8: 'k', d2: 'P' }).includes(index('d2')));
});

test('tactical shapes are opt-in, orthodox-only, side-filtered and carry hover-only defensive links', () => {
    const position = fen({ g1: 'K', h8: 'k', b8: 'r', f8: 'r', d5: 'B', b3: 'R', d3: 'P', f3: 'R' });
    const settings = Object.fromEntries(tacticalFlags.map(flag => [flag, true]));
    assert.deepEqual(createTacticalShapes({ fen: position }), []);
    assert.deepEqual(createTacticalShapes({ fen: position, variant: 'atomic', settings }), []);
    const shapes = createTacticalShapes({ fen: position, settings: { ...settings, renderVisionSide: 'own' } });
    assert.ok(shapes.length);
    assert.ok(shapes.every(shape => shape.shapeConfig.style.includes('#8fc6b2')));
    assert.ok(shapes.some(shape => shape.pixelArt === 'defender' && shape.hoverSquare === 'd5'));
    assert.ok(shapes.some(shape => shape.pixelArt === 'chain'));
    const reversed = createTacticalShapes({ fen: position, playerColor: 'b', settings: { ...settings, renderVisionSide: 'enemy' } });
    assert.deepEqual(reversed.map(shape => shape.shapeSquare), shapes.map(shape => shape.shapeSquare));
    assert.ok(reversed.every(shape => shape.shapeConfig.style.includes('#d78e86')));
    assert.throws(() => createTacticalShapes({ fen: 'invalid', settings }), /requires a valid orthodox board/);
});
