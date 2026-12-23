import test from 'node:test';
import assert from 'node:assert/strict';
import { ScreenGame, CLASSES, compressPlacement, expandPlacement, START_PLACEMENT } from '../app/assets/js/screenBoard/game.js';
import { ScreenReader } from '../app/assets/js/screenBoard/reader.js';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';
import { BoardTracker } from '../app/assets/js/screenBoard/tracker.js';
import { highlightedPair, imageSampler, locateOnScreen } from '../app/assets/js/screenBoard/vision.js';
import { WIDE_START, wideMove } from '../app/assets/js/screenBoard/wideMoves.js';
import { SiteMemory } from '../app/assets/js/screenBoard/memory.js';
import { SquareClassifier, TILE } from '../app/assets/js/screenBoard/classifier.js';
import fs from 'node:fs';

const N = CLASSES.length;

test('a disputed piece color gets alignment votes instead of trusting one shifted look', () => {
    const classifier = Object.create(SquareClassifier.prototype);
    classifier.classes = CLASSES;
    classifier.numClasses = N;
    classifier.mirrored = new Float32Array(N);
    const tile = new Uint8ClampedArray(TILE * TILE * 4);
    for(let i = 0; i < tile.length; i++) tile[i] = i % 251;
    for(const [leading, opposite, confidence, rival, vote, expected] of [
        ['B', 'b', 0.66, 0.2, [0.05, 0.95], 'b'],
        ['b', 'B', 0.66, 0.2, [0.05, 0.95], 'B'],
        ['B', 'b', 0.97, 0.02, [0.05, 0.95], 'B'],
        ['k', 'K', 0.68, 0.18, [0.3, 0.48], 'k']
    ]) {
        let calls = 0;
        classifier.classifyAt = (_rgba, _width, _x, _y, out, offset = 0) => {
            out.fill(0, offset, offset + N);
            out[offset + CLASSES.indexOf(leading)] = calls === 0 ? confidence : vote[0];
            out[offset + CLASSES.indexOf(opposite)] = calls++ === 0 ? rival : vote[1];
            out[offset + N - 1] = 1 - out[offset + CLASSES.indexOf(leading)] - out[offset + CLASSES.indexOf(opposite)];
        };
        const probs = new Float32Array(N);
        classifier.classifyTile(tile, TILE, 0, 0, probs);
        assert.equal(CLASSES[probs.indexOf(Math.max(...probs))], expected);
        assert.equal(calls, confidence > 0.95 ? 1 : 5, 'clear colors skip the extra reads');
    }
});

test('an alternate grid strengthens unknown evidence only when the piece and color agree', () => {
    const board = new Uint8ClampedArray(TILE * TILE * 4), aligned = board.slice();
    for(const [prior, alternate, expected] of [
        [{ unknown: 0.8, q: 0.2 }, { unknown: 0.6, q: 0.4 }, { unknown: 0.6, q: 0.4 }],
        [{ unknown: 0.8, q: 0.2 }, { unknown: 0.1, Q: 0.9 }, { unknown: 0.8, q: 0.2 }],
        [{ unknown: 0.8, q: 0.2 }, { unknown: 0.4, q: 0.35, b: 0.25 }, { unknown: 0.8, q: 0.2 }],
        [{ unknown: 0.8, empty: 0.11, p: 0.09 }, { unknown: 0.3, empty: 0.05, p: 0.65 },
            { unknown: 0.3, empty: 0.05, p: 0.65 }]
    ]) {
        const tracker = new BoardTracker({ numClasses: N, classifyTile(source, _width, _c, _r, out, offset) {
            out.fill(0, offset, offset + N);
            for(const [piece, confidence] of Object.entries(source === aligned ? alternate : prior))
                out[offset + CLASSES.indexOf(piece)] = confidence;
        } }, 1, 1);
        tracker.alignmentBoard = aligned;
        tracker.update(board, 1000);
        for(const [piece, confidence] of Object.entries(expected))
            assert.ok(Math.abs(tracker.probs[CLASSES.indexOf(piece)] - confidence) < 1e-6);
        assert.deepEqual(tracker.reference, board, 'learning keeps the primary tile, not mixed crop geometry');
    }
});

test('a disputed unknown-leading king color heals on a still frame without flipping the clear king', () => {
    for(const clear of ['K', 'k']) for(const confidence of [0.85, 0.45]) {
        const opposite = clear === 'K' ? 'k' : 'K';
        const board = new Uint8ClampedArray(2 * TILE * TILE * 4), aligned = board.slice();
        const classifier = { classes: CLASSES, numClasses: N, recheckAlignment() {},
            classifyTile(source, _width, c, _r, out, offset) {
                out.fill(0, offset, offset + N);
                const values = c === 0 ? { [clear]: 0.98, unknown: 0.02 }
                    : source === aligned ? { [opposite]: confidence, [clear]: 0.1, unknown: 0.9 - confidence }
                    : { [clear]: 0.42, [opposite]: 0.08, unknown: 0.5 };
                for(const [piece, p] of Object.entries(values)) out[offset + CLASSES.indexOf(piece)] = p;
            } };
        const tracker = new BoardTracker(classifier, 2, 1, { sameGlyph: () => false });
        tracker.alignmentBoard = aligned;
        tracker.update(board, 1000);
        const first = tracker.probs.slice(N);
        tracker.update(board, 1100);
        assert.equal(CLASSES[tracker.argmax(0)], clear);
        if(confidence > 0.6) assert.equal(CLASSES[tracker.argmax(1)], opposite, 'a held frame heals in 100ms');
        else assert.deepEqual(tracker.probs.slice(N), first, 'inconclusive alternate colors keep the original evidence');
    }
});

test('learned pieces survive a persistent pixel shift, but captures, color and glyph changes do not freeze', () => {
    const draw = (pieces, dx = 0, dy = 0) => {
        const rgba = new Uint8ClampedArray(4 * TILE * TILE * 4);
        for(let r = 0; r < 2; r++) for(let c = 0; c < 2; c++) {
            const piece = pieces[r * 2 + c], background = (r + c) % 2 ? 160 : 120;
            for(let y = 0; y < TILE; y++) for(let x = 0; x < TILE; x++) {
                const gx = x - dx, gy = y - dy;
                const glyph = piece.toLowerCase() === 'p'
                    ? gx >= 11 && gx < 21 && gy >= 6 && gy < 25
                    : gx >= 7 && gx < 24 && gy >= 7 && gy < 25 && gx + gy > 26;
                const ink = piece !== '.' && glyph;
                const value = ink ? piece === piece.toUpperCase() ? 240 : 30 : background;
                rgba.set([value, value, value, 255], ((r * TILE + y) * TILE * 2 + c * TILE + x) * 4);
            }
        }
        return rgba;
    };
    const memory = new SiteMemory(N), pieces = ['P', 'p', 'N', 'n'];
    const tracker = new BoardTracker({ numClasses: N, classifyTile(_rgba, _width, _c, _r, out, offset) {
        out.fill(0, offset, offset + N);
        out[offset + N - 1] = 1;
    } }, 2, 2, memory);
    tracker.update(draw(pieces), 1000);
    tracker.markAccepted();
    memory.learn(tracker.accepted, TILE * 2, 2, 2, pieces.map(piece => CLASSES.indexOf(piece)));
    const shifted = draw(pieces, -1, 1);
    tracker.update(shifted, 1100);
    assert.ok(tracker.movedSinceAccept[0] && tracker.movedSinceAccept[1],
        'both pawn tiles really changed, not just the model output');
    tracker.update(shifted, 1125);
    assert.deepEqual([...tracker.frozenSquares()], [1, 1, 1, 1]);
    const changed = draw(['p', '.', 'P', 'n'], -1, 1);
    tracker.update(changed, 1200);
    tracker.update(changed, 1225);
    assert.deepEqual([...tracker.frozenSquares()], [0, 0, 0, 1],
        'cached glyph matches are invalidated when the piece changes or disappears');
});

// Builds classifier-like output for what the screen shows. Display order is top row first,
// so a board seen from black is the FEN order reversed.
function observe(placement, { flipped = false, confidence = 0.97, blur = {}, cols = 8, rows = 8 } = {}) {
    const squares = expandPlacement(placement.split(' ')[0], cols, rows);
    const display = flipped ? squares.slice().reverse() : squares;
    const probs = new Float32Array(squares.length * N).fill((1 - confidence) / (N - 1));
    display.forEach((ch, i) => {
        probs[i * N + CLASSES.indexOf(ch === '.' ? 'empty' : ch)] = confidence;
        if(blur[i]) {
            probs.fill(0.01, i * N, i * N + N);
            for(const [name, p] of Object.entries(blur[i])) probs[i * N + CLASSES.indexOf(name)] = p;
        }
    });
    return probs;
}

function clock() {
    let t = 1000;
    return { now: () => t, tick: ms => { t += ms; } };
}

const after = (...moves) => {
    const chess = new Chess();
    moves.forEach(move => chess.move(move));
    return chess.fen();
};

test('start position locks at once with the orientation the screen shows', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    assert.equal(game.observe(observe(START_PLACEMENT, { flipped: true })).type, 'new');
    assert.equal(game.bottom, 'b');
    assert.equal(game.state[5], `${START_PLACEMENT} w KQkq - 0 1`);
    assert.equal(game.state[2], 'b');
    assert.equal(game.observe(observe(START_PLACEMENT)).type, 'new');
    assert.equal(game.state[3], 'w', 'flipping an unchanged board still updates its orientation');
});

test('a Black-facing opening keeps the player side separate from the side to move', () => {
    const game = new ScreenGame();
    const board = new Chess();
    for(const san of [null, 'e4', 'e5', 'Nf3', 'Nc6']) {
        if(san) board.move(san);
        game.observe(observe(board.fen(), { flipped: true }));
        assert.equal(game.state[2], 'b', 'The bottom side remains the player');
        assert.equal(game.state[3], 'b');
        assert.equal(game.state[4], board.turn(), 'The turn is tracked independently of orientation');
        assert.equal(game.state[5], board.fen());
    }
    // Joining mid-opening has no start position to anchor on, only where the armies stand.
    for(const line of [['e4', 'c5', 'Nf3', 'd6', 'd4'], ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4']]) for(const flipped of [false, true]) {
        const joined = new Chess();
        line.forEach(san => joined.move(san));
        const time = clock(), late = new ScreenGame({ now: time.now });
        for(let i = 0; i < 4 && !late.state; i++, time.tick(1000)) late.observe(observe(joined.fen(), { flipped }));
        assert.equal(late.state?.[2], flipped ? 'b' : 'w', `${line.join(' ')} joined, flipped: ${flipped}`);
    }
});

test('a pair of tinted squares can identify the last mover on a seek without inventing a move', () => {
    for(const [flipped, fen, pair] of [
        [false, after('e4', 'Nf6', 'Nf3'), [62, 45]],
        [true, after('e4', 'Nf6'), [63 - 6, 63 - 21]]
    ]) {
        const read = marked => {
            const tracker = new BoardTracker({ numClasses: N }, 8, 8), game = new ScreenGame();
            for(let i = 0; i < 64; i++) {
                const color = (i + (i >> 3)) % 2 ? [128, 92, 54] : [220, 196, 163];
                const paint = marked.includes(i) ? color.map((v, k) => (v + [250, 210, 0][k]) / 2) : color;
                for(let y = 0; y < TILE; y++) for(let x = 0; x < TILE; x++)
                    tracker.reference.set(paint, (((i >> 3) * TILE + y) * tracker.width + (i % 8) * TILE + x) * 4);
            }
            assert.equal(game.observe(observe(fen, { flipped }), null, Infinity, 0, null, tracker).type, 'resync');
            assert.equal(game.state[6][0][1], null);
            return game.state[4];
        };
        assert.equal(read(pair), fen.split(' ')[1]);
        assert.equal(read([pair[0]]), null, 'one selected square is not a last move');
        assert.equal(read([...pair, 34]), null, 'extra commentary highlights are ambiguous');
        assert.equal(read([24, pair[1]]), null, 'the knight could not have moved from that square');
    }
});

test('a same-checker highlight fading away is not evidence of a new last move', () => {
    const board = marked => {
        const width = 8 * TILE, data = new Uint8ClampedArray(width * width * 4);
        for(let y = 0; y < width; y++) for(let x = 0; x < width; x++) {
            const r = Math.floor(y / TILE), c = Math.floor(x / TILE);
            data.set(marked.includes(r * 8 + c) ? [221, 193, 72] : (r+c)%2 ? [119, 90, 60] : [210, 190, 150],
                (y * width + x) * 4);
        }
        return { width, height: width, data };
    };
    const clear = board([]), tinted = board([36, 52]);
    assert.deepEqual(highlightedPair(tinted, clear)?.sort((a,b) => a-b), [36,52]);
    assert.equal(highlightedPair(clear, tinted), null);
});

test('moves are followed legally, two plies at once when a frame was missed', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    assert.equal(game.observe(observe(after('e4'))).type, 'move');
    assert.equal(game.observe(observe(after('e4', 'Nc6', 'Nf3'))).type, 'move');
    const state = game.state;
    assert.equal(state[5], after('e4', 'Nc6', 'Nf3'));
    assert.deepEqual(state[6].slice(1).map(entry => entry[1] + entry[2]), ['e2e4', 'b8c6', 'g1f3']);
    assert.equal(state[4], 'b');
});

test('a missed capture and recapture reconstruct both full FENs without inventing move times', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    game.observe(observe(after('e4')));
    game.observe(observe(after('e4', 'd5')));
    time.tick(900);
    const outcome = game.observe(observe(after('e4', 'd5', 'exd5', 'Qxd5')),
        changedOnly('e4', 'd5', 'd8'));
    assert.deepEqual(outcome.moves, ['e4d5', 'd8d5']);
    assert.deepEqual(game.state[6].slice(-2), [
        [after('e4', 'd5', 'exd5'), 'e4', 'd5', null, null],
        [after('e4', 'd5', 'exd5', 'Qxd5'), 'd8', 'd5', null, null]
    ]);
    time.tick(500);
    game.observe(observe(after('e4', 'd5', 'exd5', 'Qxd5', 'Nc3')));
    time.tick(250);
    game.observe(observe(after('e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5')));
    assert.equal(game.state[6].at(-1)[4], 250);
});

test('a multi-move recovery waits when other changed squares contradict it', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    const look = observe(after('a3', 'Nf6'), {
        blur: { 37: { P: 0.55 }, 53: { empty: 0.55 } }
    });
    assert.equal(game.observe(look).type, 'hold');
    assert.equal(game.state[5], `${START_PLACEMENT} w KQkq - 0 1`);
});

test('a missed double pawn move retains its en passant target in the generated FEN', () => {
    const game = new ScreenGame();
    // d6 followed later by d5 would look the same, except that d6 leaves the king in check.
    const chess = new Chess('8/3p4/4k3/4P3/8/1B6/8/4K1N1 b - - 0 1');
    game.observe(observe(chess.fen()));
    chess.move('d5');
    const missing = chess.fen();
    chess.move('Nf3');
    const final = chess.fen();
    assert.deepEqual(game.observe(observe(final), changedOnly('d7', 'd5', 'g1', 'f3')).moves, ['d7d5', 'g1f3']);
    assert.deepEqual(game.state[6].slice(-2).map(entry => entry[0]), [missing, final]);
    assert.equal(missing.split(' ')[3], 'd6');
});

test('a missed castle preserves the move and castling rights in history', () => {
    const game = new ScreenGame();
    const setup = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'];
    game.observe(observe(START_PLACEMENT));
    for(let i = 1; i <= setup.length; i++) game.observe(observe(after(...setup.slice(0, i))));
    const missing = after(...setup, 'O-O');
    const final = after(...setup, 'O-O', 'Be7');
    assert.deepEqual(game.observe(observe(final)).moves, ['e1g1', 'f8e7']);
    assert.deepEqual(game.state[6].slice(-2).map(entry => entry[0]), [missing, final]);
    assert.equal(missing.split(' ')[2], 'kq');
});

test('a capture indistinguishable from en passant leaves an explicit history gap', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    for(const line of [['e4'], ['e4', 'a6'], ['e4', 'a6', 'e5']])
        game.observe(observe(after(...line)));
    const final = after('e4', 'a6', 'e5', 'd5', 'exd6');
    const outcome = game.observe(observe(final), changedOnly('d7', 'd5', 'e5', 'd6'));
    assert.equal(outcome.historyIncomplete, true);
    assert.deepEqual(game.state[6].at(-1), [final, null, null, null, null, null, true]);
});

test('a mid-game gap with equally plausible opposite turn orders is not guessed', () => {
    const game = new ScreenGame();
    const base = 'r3kbnr/pp2ppp1/q1pp4/2n2b1p/Q5PP/2P2NR1/PP1PPP2/RNB1KB2 w Qkq - 2 11';
    const chess = new Chess(base);
    chess.move('e3');
    chess.move('O-O-O');
    assert.equal(game.observe(observe(base)).type, 'resync');
    const initial = game.state[5];
    assert.equal(game.observe(observe(chess.fen())).type, 'hold');
    assert.equal(game.state[6].length, 1);
    assert.equal(game.state[5], initial);
});

test('legal moves outvote a blurry square and nothing changes for noise', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    // e4 is half hidden by a highlight, so the classifier leans to empty.
    const blurred = observe(after('e4'), { blur: { 36: { empty: 0.55, P: 0.3 } } });
    assert.equal(game.observe(blurred).type, 'move');
    assert.equal(game.state[5], after('e4'));
    const revision = game.state[1];
    // An unknown blob over g1 is not a move.
    assert.equal(game.observe(observe(after('e4'), { blur: { 62: { unknown: 0.9 } } })).type, 'none');
    assert.equal(game.state[1], revision);
});

test('promotion and castling come out as real moves', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    const base = '4k3/1P6/8/8/8/8/8/R3K2R w KQ - 0 1';
    assert.equal(game.observe(observe(base)).type, 'resync');
    assert.equal(game.state[5], base.replace(' KQ ', ' - '), 'home pieces do not prove that either castle is legal');
    assert.ok(!new Chess(game.state[5]).moves().some(move => move.startsWith('O-O')));
    game.observe(observe('1Q2k3/8/8/8/8/8/8/R3K2R b KQ - 0 1'));
    assert.deepEqual(game.state[6].at(-1).slice(1, 4), ['b7', 'b8', 'q']);
    game.observe(observe('1Q6/4k3/8/8/8/8/8/R3K2R w KQ - 1 2'));
    assert.equal(game.observe(observe('1Q6/4k3/8/8/8/8/8/R4RK1 b - - 2 2')).type, 'move');
    assert.deepEqual(game.state[6].at(-1).slice(1, 3), ['e1', 'g1']);
    assert.equal(game.state[6][0][0], base.replace(' KQ ', ' K '), 'an observed castle proves just that right in the PGN setup');
});

test('an unsure mid game lock needs two matching looks, then guesses the turn from the next change', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    const mid = after('e4', 'e5', 'Nf3', 'Nc6');
    const unsure = { confidence: 0.7 };
    assert.equal(game.observe(observe(mid, unsure)).type, 'hold');
    time.tick(100);
    assert.equal(game.observe(observe(mid, unsure)).type, 'hold');
    time.tick(200);
    assert.equal(game.observe(observe(mid, unsure)).type, 'resync');
    // The turn was a guess, a black move must still be followed.
    const chess = new Chess(mid);
    chess.load(mid.replace(' w ', ' b '));
    chess.move('Nf6');
    assert.equal(game.observe(observe(chess.fen())).type, 'move');
    assert.equal(game.state[4], 'w');
    // A clear look at an unrelated position is trusted straight away.
    assert.equal(game.observe(observe(after('d4', 'd5', 'c4', 'e6'))).type, 'resync');
});

test('a flipped mid-game join marks its guessed turn unproven, then follows a legal move', () => {
    const game = new ScreenGame();
    const base = after('e4', 'e5', 'Nf3', 'Nc6');
    assert.equal(game.observe(observe(base, { flipped: true })).type, 'resync');
    assert.equal(game.state[4], null);
    assert.equal(game.state[5].split(' ')[1], 'b');
    const chess = new Chess(game.state[5]);
    chess.move('Nf6');
    assert.equal(game.observe(observe(chess.fen(), { flipped: true })).type, 'move');
    assert.equal(game.state[4], 'w');
});

test('check proves the active side without a highlight, and a marked double step recovers en passant', () => {
    const game = new ScreenGame();
    assert.equal(game.observe(observe(after('e4','d5','Bb5+'))).type, 'resync');
    assert.equal(game.state[4], 'b');
    const mid = new ScreenGame(), fen = after('e4','a6','e5','d5');
    assert.equal(mid.observe(observe(fen)).type, 'resync');
    assert.equal(mid.state[4], null);
    const tracker = { hasMotionFrame: true, lastMoveHighlights: () => [11,27] };
    assert.equal(mid.observe(observe(fen), changedOnly('d7','d5'), Infinity, 0, null, tracker).type, 'resume');
    assert.equal(mid.state[4], 'w');
    assert.equal(mid.state[5].split(' ')[3], 'd6');
    assert.equal(mid.history.length, 1, 'a highlight is not a recorded move');
});

test('a still mid-game image starts despite one uncertain or unknown-leading square', () => {
    const placement = after('e4', 'e5', 'Nf3', 'Nc6');
    for(const blur of [{ N: 0.48, unknown: 0.45 }, { N: 0.35, unknown: 0.6 }]) {
        const time = clock(), game = new ScreenGame({ now: time.now });
        const look = observe(placement, { blur: { 45: blur } });
        assert.equal(game.observe(look).type, 'hold');
        time.tick(220);
        assert.equal(game.observe(look).type, 'resync');
        assert.equal(game.state[5].split(' ')[0], placement.split(' ')[0]);
    }
});

test('stable uncertain piece labels use plausible material instead of blocking the entire board', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const placement = after('e4', 'e5', 'Nf3', 'Nc6');
    const look = observe(placement, { blur: { 45: { R: 0.52, N: 0.43 } } });
    assert.equal(game.observe(look).type, 'hold');
    time.tick(220);
    assert.equal(game.observe(look).type, 'resync');
    assert.equal(game.state[5].split(' ')[0], placement.split(' ')[0]);
});

test('ambiguous unseen move orders recover the visible position after settling, without invented moves', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const base = 'r3kbnr/pp2ppp1/q1pp4/2n2b1p/Q5PP/2P2NR1/PP1PPP2/RNB1KB2 w Qkq - 2 11';
    const chess = new Chess(base);
    chess.move('e3');
    chess.move('O-O-O');
    game.observe(observe(base));
    const look = observe(chess.fen());
    assert.equal(game.observe(look).type, 'hold');
    time.tick(220);
    assert.equal(game.observe(look).type, 'resync');
    assert.equal(game.state[5].split(' ')[0], chess.fen().split(' ')[0]);
    assert.equal(game.state[6].length, 1);
    assert.deepEqual(game.state[6][0].slice(1, 4), [null, null, null]);
});

test('mid-game joins allow promoted pieces but reject impossible promotion budgets', () => {
    for(const placement of [
        '4k3/8/8/8/8/8/PPPPPPP1/RNN1KBNR',
        '4k3/8/8/8/8/8/PPPPPPP1/RR2K2R',
        '4k3/8/8/8/8/8/PPPPPPP1/2B1K1B1'
    ]) {
        const game = new ScreenGame();
        assert.equal(game.observe(observe(placement)).type, 'resync', placement);
    }
    for(const placement of [
        '4k3/8/8/8/8/8/PPPPPPPP/RNN1KBNR',
        '4k3/8/8/8/8/8/PPPPPPP1/RNN1KRRN'
    ]) assert.equal(new ScreenGame().observe(observe(placement)).type, 'hold', placement);
});

test('a disputed third rook in a midgame join is not treated as an observed promotion', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const placement = '4k3/8/8/8/8/8/PPPPPPP1/RR2K2R';
    const look = observe(placement, { blur: { 57: { R: 0.84, N: 0.12 } } });
    for(let i = 0; i < 4; i++) {
        assert.equal(game.observe(look).type, 'hold');
        time.tick(300);
    }
    assert.equal(game.position, null);
    assert.equal(game.observe(observe(placement)).type, 'resync');
});

test('commentary seeks, rewinds and unrelated diagrams keep following the screen within 250ms', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const positions = [
        after('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'),
        '6k1/5ppp/3p4/1p1P4/1P2P3/5K2/6PP/8 w - - 0 1',
        after('d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'),
        after('e4', 'e5', 'Nf3', 'Nc6'),
        after('d4', 'd5'),
        '6k1/5ppp/3p4/1p1P4/1P2P3/5K2/6PP/8 w - - 0 1'
    ];
    for(let cycle = 0; cycle < 3; cycle++) for(const [index, fen] of positions.entries()) {
        const look = observe(fen, index % 2 ? { confidence: 0.55 } : {});
        game.observe(look);
        time.tick(220);
        game.observe(look);
        assert.equal(game.state[5].split(' ')[0], fen.split(' ')[0], `seek ${cycle}:${index}`);
        assert.ok(new Chess().load(game.state[5]), 'the engine receives a usable FEN');
        time.tick(100);
    }
});

test('a commentator removing one piece replaces an approximately matching old position', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const before = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R';
    const diagram = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P4/2N1PN2/PPQ2PPP/2R1KB1R';
    game.observe(observe(before));
    const look = observe(diagram, { confidence: 0.55 }), frozen = changedOnly('f4');
    assert.equal(game.observe(look, frozen).type, 'hold');
    time.tick(220);
    assert.equal(game.observe(look, frozen).type, 'resync');
    assert.equal(game.state[5].split(' ')[0], diagram);
});

test('isolated impossible color and type swaps wait briefly, but persistent diagram edits still work', () => {
    const before = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R';
    for(const piece of ['b', 'N']) {
        const time = clock(), game = new ScreenGame({ now: time.now });
        const edited = before.replace('3P1B2', `3P1${piece}2`);
        game.observe(observe(before));
        const revision = game.state[1];
        assert.equal(game.observe(observe(edited), changedOnly('f4')).type, 'hold');
        time.tick(180);
        assert.equal(game.observe(observe(edited), changedOnly('f4')).type, 'hold');
        assert.equal(game.observe(observe(before)).type, 'none', 'a transient misread heals without reporting a fake position');
        assert.equal(game.state[1], revision);
        assert.equal(game.observe(observe(edited), changedOnly('f4')).type, 'hold');
        time.tick(320);
        assert.equal(game.observe(observe(edited), changedOnly('f4')).type, 'resync');
        assert.equal(game.state[5].split(' ')[0], edited, 'a deliberate edit is not blocked forever');
    }
});

test('going back on an analysis board rewinds and a fresh start position is a new game', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    game.observe(observe(after('d4')));
    game.observe(observe(after('d4', 'd5')));
    game.observe(observe(after('d4', 'd5', 'c4')));
    assert.equal(game.observe(observe(after('d4', 'd5'))).type, 'rewind');
    assert.equal(game.state[6].length, 3);
    assert.equal(game.observe(observe(START_PLACEMENT, { flipped: true })).type, 'new');
    assert.equal(game.bottom, 'b');
    assert.equal(game.state[6].length, 1);
});

test('switching back to a remembered board restores its turn, castling rights and record, even after moves meanwhile', () => {
    const opening = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'];
    for(const meanwhile of [[], ['Nf6'], ['Nf6', 'O-O']]) {
        const time = clock(), game = new ScreenGame({ now: time.now });
        game.observe(observe(START_PLACEMENT));
        opening.forEach((_, i) => { time.tick(300); game.observe(observe(after(...opening.slice(0, i + 1)))); });
        const other = after('d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6');
        for(let look = 0; look < 2; look++) { time.tick(300); game.observe(observe(other)); }
        assert.equal(game.state[4], null, 'the other tab has no turn evidence of its own');
        const back = after(...opening, ...meanwhile);
        time.tick(300);
        assert.equal(game.observe(observe(back)).type, 'resync');
        assert.equal(game.state[5], back, `returning after ${meanwhile.length} plies`);
        assert.equal(game.state[4], back.split(' ')[1]);
        assert.equal(game.state[6].length, 1 + opening.length + meanwhile.length);
        for(const entry of game.state[6].slice(1 + opening.length)) {
            assert.ok(entry[1] && entry[2], 'plies played while away are recorded as moves');
            assert.equal(entry[4], null, 'but nobody timed them');
        }
    }
});

test('a seek back into a remembered game resumes from that point with its turn', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
    game.observe(observe(START_PLACEMENT));
    moves.forEach((_, i) => { time.tick(300); game.observe(observe(after(...moves.slice(0, i + 1)))); });
    for(let look = 0; look < 2; look++) { time.tick(300); game.observe(observe('6k1/5ppp/3p4/1p1P4/1P2P3/5K2/6PP/8 w - - 0 1')); }
    time.tick(300);
    assert.equal(game.observe(observe(after('e4', 'e5', 'Nf3'))).type, 'resync');
    assert.equal(game.state[5], after('e4', 'e5', 'Nf3'));
    assert.equal(game.state[6].length, 4);
    time.tick(300);
    assert.equal(game.observe(observe(after('e4', 'e5', 'Nf3', 'Nc6'))).type, 'move');
    assert.equal(game.state[4], 'w');
});

test('a new game tracker sharing the memory recognises a board it never saw itself', () => {
    const time = clock(), archive = [], first = new ScreenGame({ now: time.now, archive });
    const moves = ['d4', 'd5', 'c4', 'e6', 'Nc3'];
    first.observe(observe(START_PLACEMENT));
    moves.forEach((_, i) => { time.tick(300); first.observe(observe(after(...moves.slice(0, i + 1)))); });
    first.stash();
    const second = new ScreenGame({ now: time.now, archive });
    const look = observe(after(...moves, 'Nf6'));
    second.observe(look);
    time.tick(300);
    second.observe(look);
    assert.equal(second.state[5], after(...moves, 'Nf6'));
    assert.equal(second.state[4], 'w');
    assert.equal(second.state[6].length, moves.length + 2);
    assert.equal(archive.length, 0, 'a recalled game is taken out of the memory');
});

// Display squares that changed on screen since the last accepted position. Everything else is frozen.
const changedOnly = (...squares) => {
    const frozen = new Uint8Array(64).fill(1);
    for(const sq of squares) frozen[(8 - Number(sq[1])) * 8 + sq.charCodeAt(0) - 97] = 0;
    return frozen;
};

test('a start position in a piece style the vision gets wrong still locks by its shape', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    // White pawns read as bishops, a black rook as a white one and the queens as rooks.
    const blur = { 0: { R: 0.85, r: 0.1 }, 3: { r: 0.9 }, 59: { R: 0.9 } };
    for(let i = 48; i < 56; i++) blur[i] = { B: 0.9, P: 0.05 };
    const look = observe(START_PLACEMENT, { blur });
    assert.equal(game.observe(look).type, 'hold');
    time.tick(200);
    assert.equal(game.observe(look).type, 'new');
    assert.equal(game.state[5], `${START_PLACEMENT} w KQkq - 0 1`);
    assert.equal(game.bottom, 'w');
});

test('a clearly read Chess960 setup is not mistaken for the regular start', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe('bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/BBQNNRKR'));
    assert.equal(game.state[5].split(' ')[0], 'bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/BBQNNRKR');
});

test('a double push never publishes its intermediate legal single push, from either side', () => {
    for(const flipped of [false, true]) {
        const game = new ScreenGame();
        const read = (fen, changed, quiet) => game.observe(observe(fen, { flipped }),
            flipped ? changed?.reverse() : changed, quiet);
        read(START_PLACEMENT);
        for(const ms of [19, 40, 65]) assert.equal(read(after('e3'), changedOnly('e2', 'e3'), ms).type, 'hold');
        assert.deepEqual(read(after('e4'), changedOnly('e2', 'e3', 'e4'), 19).moves, ['e2e4']);
        assert.equal(read(after('e4', 'd6'), changedOnly('d7', 'd6'), 48).type, 'hold');
        assert.deepEqual(read(after('e4', 'd6'), changedOnly('d7', 'd6'), 80).moves, ['d7d6']);
        assert.deepEqual(game.history.slice(1).map(entry => entry[1] + entry[2]), ['e2e4', 'd7d6']);
    }
});

test('a midgame board rotation preserves turn, castling rights and move history', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    game.observe(observe(after('e4')));
    const history = structuredClone(game.history);
    assert.equal(game.observe(observe(after('e4'), { flipped: true })).type, 'resume');
    assert.deepEqual(game.history, history);
    assert.equal(game.bottom, 'b');
    assert.deepEqual(game.observe(observe(after('e4', 'c5'), { flipped: true })).moves, ['c7c5']);
});

test('the inverted armies from the pawn-arrow reports cannot seed an engine FEN', () => {
    for(const placement of ['R1BK3R/PPP1BPPP/2N2N2/2Q5/3P4/1p3nn1/pbppp1pp/1kr1qb1r',
        'R1BK1BNR/PPP2PPP/2N5/7Q/3Pn3/1p3n2/p1ppp1pp/r1bkqb1r']) {
        const game = new ScreenGame(), squares = expandPlacement(placement, 8, 8);
        assert.equal(game.buildFen(squares, null), null);
        assert.ok(game.buildFen(squares.reverse(), null), 'the correctly oriented board is still usable');
    }
});

test('squares that never changed on screen keep their piece, and a landing piece only needs the right side', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    game.observe(observe(after('e4')));
    // The pawn landing on e5 reads as a bishop and the untouched g1 knight reads as a rook.
    const look = observe(after('e4', 'e5'), { blur: { 28: { b: 0.9 }, 62: { R: 0.9 } } });
    assert.equal(game.observe(look, changedOnly('e7', 'e5')).type, 'move');
    assert.equal(game.state[5], after('e4', 'e5'));
    // Without knowing what changed, the same look is too unsure to call.
    const fresh = new ScreenGame({ now: time.now });
    fresh.observe(observe(START_PLACEMENT));
    fresh.observe(observe(after('e4')));
    assert.notEqual(fresh.observe(look).type, 'move');
});

test('a quick flurry of moves between two looks is found among the squares that changed', () => {
    const time = clock();
    const game = new ScreenGame({ now: time.now });
    game.observe(observe(START_PLACEMENT));
    game.observe(observe(after('e4')));
    game.observe(observe(after('e4', 'e5')));
    const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'];
    const outcome = game.observe(observe(after(...line)), changedOnly('g1', 'f3', 'b8', 'c6', 'f1', 'b5'));
    assert.equal(outcome.type, 'move');
    assert.equal(game.state[5], after(...line));
    // Both white moves could have happened first, so do not invent their order.
    assert.equal(outcome.historyIncomplete, true);
    assert.equal(game.state[6].at(-1)[6], true);
});

test('three-ply recovery includes invisible transit squares, and never assigns individual times', () => {
    for(const { line, changed, moves } of [
        { line: ['Nf3', 'd5', 'Ne5'], changed: ['g1', 'e5', 'd7', 'd5'], moves: ['g1f3', 'd7d5', 'f3e5'] },
        { line: ['e4', 'd5', 'exd5'], changed: ['e2', 'd7', 'd5'], moves: ['e2e4', 'd7d5', 'e4d5'] }
    ]) {
        const game = new ScreenGame();
        game.observe(observe(START_PLACEMENT));
        assert.deepEqual(game.observe(observe(after(...line)), changedOnly(...changed)).moves, moves);
        assert.deepEqual(game.history.slice(1).map(entry => [entry[0], entry[4]]),
            line.map((_, i) => [after(...line.slice(0, i + 1)), null]));
    }
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    const target = after('Nc3', 'a6', 'Nb5');
    assert.equal(target, after('Na3', 'a6', 'Nb5'));
    assert.equal(game.observe(observe(target), changedOnly('b1', 'b5', 'a7', 'a6')).historyIncomplete, true);
    assert.deepEqual(game.history.at(-1), [target, null, null, null, null, null, true]);
});

test('a different hidden turn or an incomplete three-ply search cannot prove a move list', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    assert.equal(game.observe(observe(after('e4', 'e5')), changedOnly('e2', 'e4', 'e7', 'e5')).type, 'hold');
    assert.equal(game.history.length, 1, 'e3 e5 e4 would give exactly these pixels with black to move');
    game.searchThree = () => false;
    assert.equal(game.observe(observe(after('Nc3', 'Nc6'))).type, 'hold');
    assert.equal(game.history.length, 1, 'even an exact two-ply candidate must wait if alternatives were not exhausted');
});

test('ambiguous histories keep a corroborated landing piece without inventing its move order', () => {
    const time = clock(), game = new ScreenGame({ now: time.now });
    const chess = new Chess('4k3/7p/P2br3/8/P2K4/3P2PP/4B1Q1/6R1 b - - 0 9');
    game.push(chess.fen());
    assert.ok(chess.move('Kf8'));
    assert.equal(game.observe(observe(chess.fen())).type, 'move');
    assert.ok(chess.move('Qf2'));
    assert.ok(chess.move('Rf6'));
    const probs = observe(chess.fen(), { blur: { 53: { R: 0.46, Q: 0.17 } } });
    const read = () => game.observe(probs, changedOnly('f2', 'g2', 'e6', 'f6'));
    assert.equal(read().type, 'hold');
    time.tick(320);
    assert.equal(read().type, 'resync');
    assert.equal(game.state[5].split(' ')[0], chess.fen().split(' ')[0]);
    assert.equal(game.state[6][0][1], null);
});

test('pruned recovery agrees with exhaustive legal histories for castling, en passant and underpromotion', () => {
    for(const [base, line] of [
        ['4k3/P7/8/8/8/8/8/4K3 w - - 0 1', ['a8=N', 'Kd7', 'Nc7']],
        ['4k3/8/8/8/8/8/8/4K2R w K - 0 1', ['O-O', 'Kd7', 'Rf7+']],
        ['4k2r/8/8/8/8/8/8/R3K3 w k - 0 1', ['Ra7', 'O-O', 'Ra8']],
        ['4k3/3p4/8/4P3/8/8/8/4K1N1 w - - 0 1', ['Nf3', 'd5', 'exd6']]
    ]) {
        const chess = new Chess(base), targetBoard = new Chess(base), game = new ScreenGame();
        for(const m of line) assert.ok(targetBoard.move(m), m);
        const pieceMap = fen => expandPlacement(fen.split(' ')[0], 8, 8);
        const target = pieceMap(targetBoard.fen()), first = [], truth = [], found = [];
        game.push(base);
        const visit = (moves = []) => {
            for(const move of chess.moves({ verbose: true })) {
                chess.move(move);
                const next = [...moves, move], fen = chess.fen();
                if(!moves.length) first.push({ base, move, fen, squares: pieceMap(fen) });
                if(next.length < 3) visit(next);
                else if(fen.split(' ')[0] === targetBoard.fen().split(' ')[0]) truth.push([fen, next.map(m => m.san).join(' ')]);
                chess.undo();
            }
        };
        visit();
        assert.ok(truth.length);
        assert.equal(game.searchThree(first, target, (_s, _apply, _landing, _suffix, line) => {
            const replay = new Chess(base);
            const san = line.signature.slice(base.length + 1).split(' ').map(code =>
                replay.move({ from: code.slice(0, 2), to: code.slice(2, 4), promotion: code[4] }).san);
            found.push([line.fen, san.join(' ')]);
        }), true);
        assert.deepEqual(found.sort(), truth.sort(), line.join(' '));
    }
});

test('ambiguous slides adapt to measured motion cadence, not to an arbitrary click or a stale drop', () => {
    for(const flipped of [false, true]) {
        const game = new ScreenGame(), look = fen => observe(fen, { flipped });
        game.observe(look(START_PLACEMENT));
        const gesture = { positionId: game.position.fen, orientation: game.bottom, from: game.displayIndex(52),
            to: game.displayIndex(44), confirmedFrames: true };
        const read = (ms, interval, hint) => game.observe(look(after('e3')), flipped ? changedOnly('e2', 'e3').reverse()
            : changedOnly('e2', 'e3'), ms, interval, hint);
        assert.equal(read(85, 80).type, 'hold');
        assert.equal(read(40, 0, { ...gesture, positionId: after('d4') }).type, 'hold');
        assert.equal(read(100, 0, { ...gesture, to: game.displayIndex(36) }).type, 'hold');
        assert.equal(read(16, 0, gesture).type, 'hold');
        assert.equal(read(40, 0, { ...gesture, confirmedFrames: false }).type, 'hold');
        assert.deepEqual(read(34, 80, gesture).moves, ['e2e3']);
    }
});

test('a landed knight does not publish an intermediate ply while the answering pawn is moving', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    const moving = changedOnly('g1', 'f3', 'd7', 'd6'), movedAt = new Float64Array(64);
    movedAt[11] = 100;
    assert.equal(game.observe(observe(after('Nf3')), moving, 20, 33, null, { movedAt, lastMotionAt: 100 }).type, 'hold');
    assert.deepEqual(game.observe(observe(after('Nf3', 'd6')), moving).moves, ['g1f3', 'd7d6']);
});

test('the appearance cache identifies the same ink across checker colors, not the background', () => {
    const memory = new SiteMemory(N);
    const draw = (background, ink) => {
        const rgba = new Uint8ClampedArray(TILE * TILE * 4);
        for(let y = 0; y < TILE; y++) for(let x = 0; x < TILE; x++) {
            const v = x >= 9 && x < 23 && y >= 7 && y < 25 ? ink : background;
            rgba.set([v, v, v, 255], (y * TILE + x) * 4);
        }
        return rgba;
    };
    memory.learn(draw(125, 45), TILE, 1, 1, [CLASSES.indexOf('q')]);
    memory.learn(draw(125, 185), TILE, 1, 1, [CLASSES.indexOf('Q')]);
    const probs = new Float32Array(N);
    probs[CLASSES.indexOf('Q')] = 0.83;
    probs[CLASSES.indexOf('q')] = 0.17;
    assert.ok(memory.refine(draw(240, 46), TILE, 0, 0, probs, 0));
    assert.ok(probs[CLASSES.indexOf('q')] > 0.95);
});

test('approximate whole-square matches do not reverse a confident side or substitute a different glyph', () => {
    const tile = (side, ink) => {
        const rgba = new Uint8ClampedArray(TILE * TILE * 4).fill(125);
        for(let y = 10; y < 22; y++) for(let x = 10; x < 10 + side; x++)
            rgba.fill(ink, (y * TILE + x) * 4, (y * TILE + x) * 4 + 3);
        return rgba;
    };
    for(const [cached, width, ink, confidence] of [['Q', 12, 72, 0.98], ['p', 8, 40, 0.85]]) {
        const memory = new SiteMemory(N), probs = new Float32Array(N);
        memory.learn(tile(width, ink), TILE, 1, 1, [CLASSES.indexOf(cached)]);
        probs[CLASSES.indexOf('q')] = confidence;
        probs[CLASSES.indexOf(cached)] = 1 - confidence;
        memory.refine(tile(12, 40), TILE, 0, 0, probs, 0);
        assert.equal(CLASSES[probs.indexOf(Math.max(...probs))], 'q');
    }
});

test('a larger unsupported grid does not mask a smaller supported board', () => {
    const width = 900, height = 510, data = new Uint8ClampedArray(width * height * 4).fill(48);
    for(const [left, side, files, ranks] of [[10, 40, 12, 12], [540, 30, 10, 8]]) {
        for(let y = 0; y < side * ranks; y++) for(let x = 0; x < side * files; x++) {
            const shade = ((Math.floor(y / side) + Math.floor(x / side)) % 2) ? 135 : 214;
            const offset = ((y + 10) * width + x + left) * 4;
            data.fill(shade, offset, offset + 3);
        }
    }
    const sample = imageSampler({ data, width, height });
    assert.equal(locateOnScreen(sample, width, height).cols, 12);
    const reader = new ScreenReader({ numClasses: N, classifyTile() {} });
    reader.frame({ width, height, sample, board: r => sample(r.x, r.y, r.w, r.h, 10 * TILE, 8 * TILE).data });
    assert.deepEqual([reader.lock?.cols, reader.lock?.rows], [10, 8]);
});

test('the alternate grid preserves square boundaries, including boards touching capture edges', () => {
    for(const [width, height, left, top] of [[320, 320, 32, 32], [320, 320, 0, 0],
        [320, 320, 64, 64], [256, 256, 0, 0]]) {
        const data = new Uint8ClampedArray(width * height * 4).fill(48);
        for(let y = 0; y < 256; y++) for(let x = 0; x < 256; x++) {
            const shade = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 ? 135 : 214;
            const offset = ((y + top) * width + x + left) * 4;
            data.set([shade, shade, shade, 255], offset);
        }
        const sample = imageSampler({ data, width, height }), rects = [];
        const reader = new ScreenReader({ numClasses: N, classifyTile() {} });
        reader.frame({ width, height, sample, board(rect, cols, rows) {
            rects.push(rect);
            return sample(rect.x, rect.y, rect.w, rect.h, cols * TILE, rows * TILE).data;
        } });
        const rect = rects.at(-1);
        assert.ok(rect && Math.abs(rect.x - left) < 0.1 && Math.abs(rect.y - top) < 0.1,
            `sampling starts at the real pixel edge for ${left},${top}`);
        assert.ok(Math.abs(rect.w - 256) < 0.1 && Math.abs(rect.h - 256) < 0.1,
            'the outer files and ranks are not stretched or shifted');
        assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= width && rect.y + rect.h <= height);
    }
});

test('force rescan drops learned geometry and immediately rediscovers the largest board, retaining game memory', () => {
    const time = clock(), archive = [], events = [];
    const reader = new ScreenReader({ numClasses: N, classifyTile() {} },
        { now: time.now, archive, emit: event => events.push(event) });
    const width = 900, height = 510;
    const frame = boards => {
        const data = new Uint8ClampedArray(width * height * 4).fill(48);
        for(const [left, side] of boards)
            for(let y = 0; y < side * 8; y++) for(let x = 0; x < side * 8; x++) {
                const shade = ((Math.floor(y / side) + Math.floor(x / side)) % 2) ? 135 : 214;
                const offset = ((y + 10) * width + x + left) * 4;
                data.fill(shade, offset, offset + 3);
            }
        const sample = imageSampler({ data, width, height });
        return { width, height, sample, board: r => sample(r.x, r.y, r.w, r.h, 8 * TILE, 8 * TILE).data };
    };
    reader.frame(frame([[10, 30]]));
    assert.ok(reader.lock.w < 250);
    reader.game.observe(observe(START_PLACEMENT));
    reader.game.observe(observe(after('e4')));
    const history = structuredClone(reader.game.history);
    reader.gesture = { from: 52, to: null };
    reader.rescan();
    assert.equal(reader.lock, null);
    assert.equal(reader.game, null);
    assert.equal(reader.gesture, null);
    assert.equal(reader.memory, null);
    assert.equal(reader.tracker, null);
    assert.equal(events.at(-1).type, 'lost');
    assert.equal(reader.archive, archive);
    assert.deepEqual(archive[0].history, history);
    reader.frame(frame([[10, 30], [350, 50]]));
    assert.ok(reader.lock.x > 340 && reader.lock.w > 390, 'no recovery throttle or stale crop survives reset');
    assert.equal(reader.game.observe(observe(after('e4'))).type, 'resync');
    assert.deepEqual(reader.game.history, history, 'known turn, castling rights and moves survive the rescan');
    reader.exclude = rect => rect.x > 340;
    time.tick(1);
    reader.frame(frame([[10, 30], [350, 50]]));
    assert.ok(reader.lock && reader.lock.x < 20, 'a newly excluded lock hunts elsewhere without waiting for recovery');
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Be7', 'O-O', 'O-O'];
    for(let i = 1; i <= moves.length; i++) {
        reader.game.observe(observe(START_PLACEMENT));
        for(let ply = 1; ply <= i; ply++) reader.game.observe(observe(after(...moves.slice(0, ply))));
        reader.rescan();
        reader.frame(frame([[10, 30]]));
    }
    assert.equal(archive.length, 6, 'rescan uses the existing bounded game archive');
});

test('active search keeps retrying a still screen at multiple resolutions without a timeout', () => {
    const time = clock(), widths = [];
    const reader = new ScreenReader({ numClasses: N }, { now: time.now, thorough: true });
    const frame = { width: 1920, height: 1080,
        sample: (_x, _y, _w, _h, width, height) => {
            widths.push(width);
            return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(48) };
        }, board: () => assert.fail('a blank screen cannot be classified as a board') };
    reader.frame(frame);
    assert.equal(reader.huntAt, time.now() + 150);
    time.tick(149);
    reader.frame(frame);
    assert.equal(widths.length, 1);
    time.tick(1);
    reader.frame(frame);
    time.tick(150);
    reader.frame(frame);
    assert.deepEqual(widths, [960, 1440, 1920]);
    time.tick(9700);
    reader.frame(frame);
    time.tick(150);
    reader.frame(frame);
    assert.equal(widths.at(-1), 1440, 'higher-resolution searches continue after ten seconds');
    assert.equal(reader.huntAt, time.now() + 150);
    const normal = new ScreenReader({ numClasses: N }, { now: time.now });
    normal.frame(frame);
    assert.equal(normal.huntAt, time.now() + 500, 'readers without thorough mode retain their normal idle CPU policy');
});

test('forced search finds a stationary small board missed by the normal coarse scan and keeps its working resolution', () => {
    const width = 3840, height = 2160, side = 16;
    const data = new Uint8ClampedArray(width * height * 4).fill(48);
    for(let y = 0; y < side * 8; y++) for(let x = 0; x < side * 8; x++) {
        const shade = ((Math.floor(y / side) + Math.floor(x / side)) % 2) ? 135 : 214;
        const offset = ((y + 100) * width + x + 500) * 4;
        data.fill(shade, offset, offset + 3);
    }
    const sample = imageSampler({ data, width, height });
    const display = expandPlacement(START_PLACEMENT, 8, 8);
    const classifier = { numClasses: N, classifyTile(_data, _width, x, y, probs, offset) {
        probs.fill(0, offset, offset + N);
        const ch = display[y * 8 + x];
        probs[offset + CLASSES.indexOf(ch === '.' ? 'empty' : ch)] = 1;
    } };
    const frame = { width, height, sample,
        board: r => sample(r.x, r.y, r.w, r.h, 8 * TILE, 8 * TILE).data };
    const time = clock(), states = [];
    const normal = new ScreenReader(classifier, { now: time.now });
    normal.frame(frame);
    assert.equal(normal.lock, null);
    const reader = new ScreenReader(classifier, { now: time.now, thorough: true,
        emit: event => { if(event.type === 'state') states.push(event.state[5]); } });
    for(let i = 0; i < 3; i++) {
        reader.frame(frame);
        time.tick(150);
    }
    reader.idle();
    assert.ok(reader.lock && Math.abs(reader.lock.w - 128) < 2);
    assert.equal(states.length, 1, 'the unchanged board publishes a position without waiting for screen motion');
    assert.equal(reader.lockLocateSide, 1920);
    assert.equal(reader.searching, false, 'successful confirmation ends the extra recovery work');
    time.tick(1501);
    reader.frame(frame);
    assert.ok(reader.lock && Math.abs(reader.lock.w - 128) < 2, 'routine rechecks do not lose the recovered small board');
});

test('multi-square motion hides once, a held ghost never advances history, and a cancelled drag resumes', () => {
    const events = [], reader = new ScreenReader({ numClasses: N, classifyTile(board, width, x, y, probs, offset) {
        probs.fill(0, offset, offset + N);
        probs[offset + board[(y * TILE * width + x * TILE) * 4] / 12] = 1;
    } }, { emit: event => events.push(event), memory: false });
    reader.lock = { cols: 8, rows: 8 };
    reader.tracker = new BoardTracker(reader.classifier, 8, 8);
    reader.game = new ScreenGame();
    const draw = fen => {
        reader.lastBoard = new Uint8ClampedArray((8 * TILE) ** 2 * 4);
        expandPlacement(fen.split(' ')[0], 8, 8).forEach((ch, i) => {
            const value = ch === '.' ? 0 : CLASSES.indexOf(ch) * 12;
            for(let y = 0; y < TILE; y++) {
                const start = ((Math.floor(i / 8) * TILE + y) * 8 + i % 8) * TILE * 4;
                reader.lastBoard.fill(value, start, start + TILE * 4);
            }
        });
    };
    draw(START_PLACEMENT); reader.track(0); reader.track(100);
    assert.equal(events.at(-1).event, 'new');
    reader.gesture = { from: 52, to: null, orientation: 'w', positionId: reader.game.position.fen };
    draw(after('e3')); reader.track(140); reader.track(250); reader.track(800);
    assert.deepEqual(events.map(e => e.type), ['state', 'lost']);
    draw(START_PLACEMENT); reader.gesture = null; reader.track(820); reader.track(850); reader.track(940);
    assert.equal(events.at(-1).event, 'resume');
    assert.equal(reader.game.history.length, 1);
    draw(START_PLACEMENT.replace('PPPPPPPP', 'PPPP1PPP')); reader.track(1000);
    assert.equal(events.at(-1).event, 'resume', 'one disturbed square alone does not blank the board');
    draw(after('e3')); reader.track(1010); reader.track(1030);
    assert.equal(events.at(-1).type, 'lost');
    draw(after('e4')); reader.track(1040); reader.track(1060);
    assert.equal(events.at(-1).state[5], after('e4'));
    assert.deepEqual(events.filter(e => e.type === 'state').map(e => e.state[5]),
        [after(), after(), after('e4')]);
});

test('wide boards carry compound identities across a supported landing and preserve history on rotation', () => {
    for(const rows of [8, 10]) for(const flipped of [false, true]) for(const ch of 'ACac') {
        const cols = 10, game = new ScreenGame({ cols, rows }), s = new Array(cols * rows).fill('.');
        const white = ch === ch.toUpperCase(), from = white ? s.length - cols : 9;
        const to = from + (white ? 1 - 2 * cols : 2 * cols - 1);
        s[4] = 'k'; s[s.length - 6] = 'K'; s[cols] = 'p'; s[s.length - cols - 1] = 'P'; s[from] = ch;
        const read = (reverse, blur) => game.observe(observe(compressPlacement(s, cols, rows), { cols, rows, flipped: reverse, blur }));
        assert.equal(read(flipped).type, 'resync');
        assert.equal(game.bottom, flipped ? 'b' : 'w');
        s[from] = '.'; s[to] = ch;
        const other = white ? 'N' : 'n';
        assert.equal(read(flipped, { [flipped ? s.length - 1 - to : to]: { [ch]: 0.39, [other]: 0.55 } }).type, 'move');
        assert.equal(game.position.fen.split(' ')[0], compressPlacement(s, cols, rows));
        assert.equal(game.history.at(-1)[1], white ? 'a1' : `j${rows}`);
        const history = structuredClone(game.history);
        assert.equal(read(!flipped).type, 'resume');
        assert.deepEqual(game.history, history);
        s[to] = '.'; s[to + 1] = ch; s[white ? s.length - 6 : 4] = '.'; s[white ? s.length - 5 : 5] = white ? 'K' : 'k';
        assert.equal(read(!flipped).historyIncomplete, true, 'two same-side arrivals do not identify a move');
        assert.equal(game.history.at(-1)[1], null);
    }
});

test('variant boards track placements and moves by difference', () => {
    const time = clock();
    const game = new ScreenGame({ cols: 10, rows: 8, now: time.now });
    const probsFor = placement => {
        const squares = expandPlacement(placement, 10, 8);
        const probs = new Float32Array(80 * N).fill(0.002);
        squares.forEach((ch, i) => { probs[i * N + CLASSES.indexOf(ch === '.' ? 'empty' : ch)] = 0.97; });
        return probs;
    };
    const start = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR';
    assert.equal(game.observe(probsFor(start)).type, 'resync');
    assert.equal(game.state[4], 'w');
    const next = 'rnabqkbcnr/pppppppppp/10/10/4P5/10/PPPP1PPPPP/RNABQKBCNR';
    assert.equal(game.observe(probsFor(next)).type, 'move');
    assert.deepEqual(game.state[6].at(-1).slice(1, 3), ['e2', 'e4']);
    assert.equal(game.state[4], 'b');
});

test('a black move on an unmarked wide diagram corrects its setup without guessing earlier move numbers', () => {
    const game = new ScreenGame({ cols: 10, rows: 8 });
    const base = '5k4/1p8/10/10/10/10/4P5/5K4', next = '5k4/10/1p8/10/10/10/4P5/5K4';
    const read = placement => game.observe(observe(placement, { cols: 10 }));
    assert.equal(read(base).type, 'resync');
    assert.equal(game.state[4], null);
    assert.equal(read(next).type, 'move');
    assert.deepEqual(game.history.map(h => h[0]), [`${base} b - - 0 1`, `${next} w - - 0 2`]);
});

test('a disputed compound glyph cannot jump a blocker or turn an unknown landing into a move', () => {
    const time = clock(), game = new ScreenGame({ cols: 10, rows: 8, now: time.now });
    const s = new Array(80).fill('.');
    s[4] = 'k'; s[74] = 'K'; s[70] = 'C'; s[60] = 'P'; s[12] = 'p';
    const look = blur => observe(compressPlacement(s, 10, 8), { cols: 10, blur });
    game.observe(look());
    const base = game.position.fen;
    s[70] = '.'; s[50] = 'C';
    for(const blur of [{ C: 0.39, R: 0.56 }, { C: 0.15, unknown: 0.8 }]) {
        game.observe(look({ 50: blur }));
        time.tick(350);
        assert.equal(game.observe(look({ 50: blur })).type, 'hold');
        assert.equal(game.position.fen, base);
    }
    assert.equal(game.observe(look()).historyIncomplete, true, 'a clear diagram edit is not a recorded chancellor move');
});

test('wide double pushes and knight jumps publish on the first settled look, but a slow half-push cannot flash', () => {
    for(const rows of [8, 10]) for(const flipped of [false, true]) {
        const game = new ScreenGame({ cols: 10, rows }), s = expandPlacement(WIDE_START[rows], 10, rows);
        const read = (frozen, ms) => game.observe(observe(compressPlacement(s, 10, rows), { cols: 10, rows, flipped }),
            frozen, ms, 80);
        const dirty = (...idx) => Uint8Array.from(s, (_, i) => +!idx.includes(flipped ? s.length - 1 - i : i));
        read(null, Infinity);
        const src = s.indexOf('P') + 4, mid = src - 10, dst = mid - 10;
        s[src] = '.'; s[mid] = 'P';
        assert.deepEqual(read(dirty(src, mid), 80), { type: 'hold', retryAfter: 40 });
        assert.deepEqual(read(dirty(src, mid, src + 1), 20), { type: 'hold', retryAfter: 100 },
            'a third recently touched checker cannot bypass the animation hold');
        assert.equal(game.history.length, 1);
        s[mid] = '.'; s[dst] = 'P';
        assert.equal(read(dirty(src, dst), 12).type, 'move');
        const knight = s.indexOf('n'), landing = knight + 21;
        s[knight] = '.'; s[landing] = 'n';
        assert.equal(read(dirty(knight, landing), 12).type, 'move');
    }
});

test('a disputed wide landing needs the mover as a clear favorite and a visibly empty origin', () => {
    for(const flipped of [false, true]) {
        const s = expandPlacement(WIDE_START[8], 10, 8), from = s.indexOf('C'), to = from - 21;
        const d = i => flipped ? 79 - i : i;
        const frozen = Uint8Array.from(s, (_, i) => +![d(from), d(to)].includes(i));
        const tracker = new BoardTracker({ numClasses: N }, 10, 8);
        const pos = (squares, blur) => observe(compressPlacement(squares, 10, 8), { cols: 10, flipped, blur });
        const moved = s.slice(); moved[from] = '.'; moved[to] = 'C';
        const apply = (dest, occupied = false) => {
            const game = new ScreenGame({ cols: 10 });
            game.observe(pos(s));
            tracker.hasAccepted = true;
            const paintPiece = (frame, i, brightness) => {
                for(let y = 8; y < 24; y++) for(let x = 8; x < 24; x++)
                    frame[((Math.floor(d(i) / 10) * TILE + y) * tracker.width + (d(i) % 10) * TILE + x) * 4] = brightness;
            };
            paintPiece(tracker.accepted, from, 180);
            paintPiece(tracker.previous, to, 180);
            paintPiece(tracker.previous, from, occupied ? 80 : 0);
            tracker.reference.set(tracker.previous);
            return game.observe(pos(moved, { [d(from)]: { empty: 0.54, unknown: 0.40 }, [d(to)]: dest }),
                frozen, 16, 33, null, tracker).type;
        };
        const favorite = { C: 0.65, R: 0.10, N: 0.09 };
        assert.equal(apply(favorite), 'move');
        assert.equal(apply(favorite, true), 'hold');
        assert.equal(apply({ C: 0.60, R: 0.33 }), 'hold');
        assert.equal(apply({ c: 0.66, r: 0.12, n: 0.08 }), 'hold');
    }
});

test('orthodox fallback cannot publish a blurry e3 in the middle of e2e4', () => {
    const game = new ScreenGame();
    game.observe(observe(START_PLACEMENT));
    const dirty = to => Uint8Array.from({ length: 64 }, (_, i) => +(i !== 52 && i !== to));
    const half = observe(after('e3'), { blur: { 44: { P: 0.49, N: 0.45 } } });
    assert.equal(game.observe(half, dirty(44), 20, 33).type, 'hold');
    assert.equal(game.state[5], after());
    const landed = observe(after('e4'), { blur: { 36: { P: 0.67, R: 0.11, N: 0.08 } } });
    assert.deepEqual(game.observe(landed, dirty(36), 20, 33).moves, ['e2e4']);
});

test('a wide missed ply needs two legal moves in known order and a completed reply', () => {
    for(const rows of [8, 10]) for(const flipped of [false, true]) {
        const game = new ScreenGame({ cols: 10, rows }), s = expandPlacement(WIDE_START[rows], 10, rows);
        const position = () => observe(compressPlacement(s, 10, rows), { cols: 10, rows, flipped });
        game.observe(position());
        const w = s.indexOf('P') + 4, b = s.indexOf('p') + 3;
        const read = dest => game.observe(position(),
            Uint8Array.from(s, (_, d) => +![w, w - 20, b, dest].includes(flipped ? s.length - 1 - d : d)), 20, 80);
        s[w] = '.'; s[w - 20] = 'P';
        const intermediate = compressPlacement(s, 10, rows);
        s[b] = '.'; s[b + 10] = 'p';
        assert.equal(read(b + 10).type, 'hold');
        assert.equal(game.history.length, 1, 'no partial move or arrow during the reply');
        s[b + 10] = '.'; s[b + 20] = 'p';
        const white = rows === 8 ? 'e2e4' : 'e3e5', black = rows === 8 ? 'd7d5' : 'd8d6';
        assert.deepEqual(read(b + 20).moves, [white, black]);
        const rights = rows === 8 ? 'KQkq' : '-';
        assert.deepEqual(game.history.slice(1).map(h => h[0]), [
            `${intermediate} b ${rights} - 0 1`, `${compressPlacement(s, 10, rows)} w ${rights} - 0 2`]);
        assert.deepEqual(game.history.slice(1).map(h => h[4]), [null, null], 'unseen timings stay unknown');
    }
});

test('Grand waits through a provisional pawn on an optional promotion rank', () => {
    const game = new ScreenGame({ cols: 10, rows: 10 });
    const s = expandPlacement('5k4/10/10/2P7/10/10/10/10/10/5K4', 10, 10);
    const probs = () => observe(compressPlacement(s, 10, 10), { cols: 10, rows: 10 });
    game.observe(probs());
    s[32] = '.'; s[22] = 'P';
    const dirty = Uint8Array.from(s, (_, i) => +(i !== 32 && i !== 22));
    assert.equal(game.observe(probs(), dirty, 20).type, 'hold');
    assert.equal(game.history.length, 1, 'no search for the pawn while the promotion artwork is changing');
    s[22] = 'A';
    assert.equal(game.observe(probs(), dirty, 20).type, 'move');
    assert.deepEqual(game.history.at(-1).slice(1, 4), ['c7', 'c8', 'a']);
});

test('variant history rejects impossible moves, pins, castles through check and unavailable Grand promotions', () => {
    const invalid = (fen, from, to, { promoted, rook } = {}) => {
        const fields = fen.split(' '), rows = fields[0].split('/').length;
        const before = expandPlacement(fields[0], 10, rows), after = before.slice();
        const i = square => (rows - Number(square.slice(1))) * 10 + square.charCodeAt(0) - 97;
        after[i(to)] = promoted || before[i(from)]; after[i(from)] = '.';
        if(rook) { after[i(rook[1])] = after[i(rook[0])]; after[i(rook[0])] = '.'; }
        assert.equal(wideMove(before, after, fields, true), null, `${from}${to}`);
    };
    const diagram = '5k4/10/10/10/10/10/4P5/R4K3R w - - 0 1';
    invalid(diagram, 'e2', 'e1');
    invalid(diagram, 'e2', 'd3');
    invalid(diagram, 'a1', 'b2');
    invalid(diagram, 'f1', 'i1', { rook: ['j1', 'h1'] });
    invalid('5kr3/10/10/10/10/10/10/R4K3R w KQ - 0 1', 'f1', 'i1', { rook: ['j1', 'h1'] });
    invalid('4rk4/10/10/10/10/10/4C5/4K5 w - - 0 1', 'e2', 'f4');
    invalid('5k4/10/10/2P7/10/10/10/10/10/5K3A w - - 0 1', 'c7', 'c8', { promoted: 'A' });
    invalid('5k4/4P5/10/10/10/10/10/10/10/5K4 w - - 0 1', 'e9', 'e10');

    const game = new ScreenGame({ cols: 10, rows: 8 });
    const read = fen => game.observe(observe(fen, { cols: 10 }));
    read(diagram);
    const edited = diagram.replace('4P5/R4K3R', '1R2P5/5K3R');
    assert.equal(read(edited).historyIncomplete, true);
    assert.equal(game.state[4], null, 'a rook placed on a diagonal does not identify a mover');
    assert.equal(read(diagram).type, 'rewind');
    assert.equal(game.history.length, 1);
});

test('tinted squares on ten-file boards must describe a possible last move, even at rank ten', () => {
    for(const rows of [8, 10]) for(const flipped of [false, true]) {
        const s = Array(10 * rows).fill('.');
        s[4] = 'k'; s[s.length - 5] = 'K'; s[21] = 'c'; s[s.length - 17] = 'P';
        const fen = compressPlacement(s, 10, rows);
        const marked = pair => {
            const tracker = new BoardTracker({ numClasses: N }, 10, rows), game = new ScreenGame({ cols: 10, rows });
            for(let d = 0; d < s.length; d++) {
                const x = d % 10, y = Math.floor(d / 10), i = flipped ? s.length - 1 - d : d;
                const color = (x + y) % 2 ? [120, 90, 60] : [220, 195, 160];
                const fill = pair.includes(i) ? color.map((v, k) => (v + [244, 215, 8][k]) / 2) : color;
                for(let row = 0; row < TILE; row++) for(let col = 0; col < TILE; col++)
                    tracker.reference.set(fill, ((y * TILE + row) * tracker.width + x * TILE + col) * 4);
            }
            game.observe(observe(fen, { cols: 10, rows, flipped }), null, Infinity, 0, null, tracker);
            return game.state;
        };
        assert.equal(marked([0, 21])[4], 'w', 'a chancellor can jump like a knight');
        assert.equal(marked([3, 21])[4], null, 'it cannot slide diagonally');
        assert.equal(marked([21])[4], null);
    }
});

test('the tracker only reads squares that hold still, and ignores decoration that never does', () => {
    const cols = 2, rows = 1, width = cols * TILE;
    // Each read records the square and the pixel value it saw.
    const reads = [];
    const classifier = { numClasses: N, classifyTile: (board, w, c, r) => reads.push(`${c}:${board[c * TILE * 4]}`) };
    const tracker = new BoardTracker(classifier, cols, rows);
    const board = new Uint8ClampedArray(width * TILE * 4);
    const paint = (c, value) => {
        for(let y = 0; y < TILE; y++) board.fill(value, (y * width + c * TILE) * 4, (y * width + c * TILE + TILE) * 4);
    };
    let t = 0;
    tracker.update(board, t);
    reads.length = 0;
    // A piece passing over square 0 is never read, even when it lingers for a frame.
    paint(0, 200); assert.equal(tracker.update(board, t += 16).settled, false);
    assert.equal(tracker.update(board, t += 8).settled, false);
    paint(0, 0); assert.equal(tracker.update(board, t += 16).settled, false);
    assert.equal(tracker.update(board, t += 100).settled, true);
    assert.ok(!reads.includes('0:200'));
    reads.length = 0;
    // Square 1 pulses forever and is never read. Square 0 still is, but a fresh change on it
    // is waited out first.
    for(let i = 0; i < 50; i++) { paint(1, i % 2 ? 90 : 60); tracker.update(board, t += 16); }
    paint(0, 200);
    assert.equal(tracker.update(board, t += 16).settled, false);
    paint(1, 60);
    assert.equal(tracker.update(board, t += 10).settled, false);
    assert.ok(!reads.includes('0:200'));
    paint(1, 90);
    const result = tracker.update(board, t += 50);
    assert.equal(result.settled, true);
    assert.ok(reads.includes('0:200'));
    assert.ok(!reads.some(read => read.startsWith('1:')));
});

test('the tracker knows which squares have not changed since the last accepted position', () => {
    const cols = 3, rows = 1, width = cols * TILE;
    const classifier = { numClasses: N, classifyTile: () => {} };
    const tracker = new BoardTracker(classifier, cols, rows);
    const board = new Uint8ClampedArray(width * TILE * 4);
    const paint = (c, value) => {
        for(let y = 0; y < TILE; y++) board.fill(value, (y * width + c * TILE) * 4, (y * width + c * TILE + TILE) * 4);
    };
    let t = 0;
    tracker.update(board, t);
    tracker.update(board, t += 100);
    assert.equal(tracker.frozenSquares(), null);
    tracker.markAccepted();
    // Square 1 changes for good, square 2 flickers and comes back looking the same.
    paint(1, 120); tracker.update(board, t += 16);
    paint(2, 200); tracker.update(board, t += 16);
    paint(2, 0); tracker.update(board, t += 100);
    assert.deepEqual([...tracker.frozenSquares()], [1, 0, 0]);
    tracker.markAccepted();
    assert.deepEqual([...tracker.frozenSquares()], [1, 1, 1]);
});

test('a mouse pointer gliding over the pieces never hides the suggestion, even where a move landed under it', () => {
    const events = [], reader = new ScreenReader({ numClasses: N, classifyTile(board, width, x, y, probs, offset) {
        probs.fill(0, offset, offset + N);
        probs[offset + board[(y * TILE * width + x * TILE) * 4] / 12] = 1;
    } }, { emit: event => events.push(event), memory: false });
    reader.lock = { cols: 8, rows: 8 };
    reader.tracker = new BoardTracker(reader.classifier, 8, 8, null, { squarePx: 80 });
    reader.game = new ScreenGame();
    const width = 8 * TILE;
    let fen = after(), pointer = null, t = 0;
    // An arrow pointer with its tip on a board pixel, in a color that reads as a black queen
    // whenever a square is read through the tip.
    const show = () => {
        const board = new Uint8ClampedArray(width * width * 4);
        expandPlacement(fen.split(' ')[0], 8, 8).forEach((ch, i) => {
            const value = ch === '.' ? 0 : CLASSES.indexOf(ch) * 12;
            for(let y = 0; y < TILE; y++) {
                const start = ((Math.floor(i / 8) * TILE + y) * width + i % 8 * TILE) * 4;
                board.fill(value, start, start + TILE * 4);
            }
        });
        if(pointer) for(let dy = 0; dy < 10; dy++) for(let dx = 0; dx <= dy; dx++) {
            const x = pointer[0] + dx, y = pointer[1] + dy;
            if(x < width && y < width) board.fill(CLASSES.indexOf('q') * 12, (y * width + x) * 4, (y * width + x) * 4 + 3);
        }
        reader.lastBoard = board;
        reader.track(t += 16);
    };
    const glide = (x, y) => {
        const [x0, y0] = pointer, steps = Math.ceil(Math.max(Math.abs(x - x0), Math.abs(y - y0)) / 4);
        for(let k = 1; k <= steps; k++) {
            pointer = [Math.round(x0 + (x - x0) * k / steps), Math.round(y0 + (y - y0) * k / steps)];
            show();
        }
    };
    const rest = () => { for(const wait of [20, 100, 200]) reader.track(t += wait); };

    show(); rest();
    assert.equal(events.at(-1).event, 'new');
    // Corner to corner, across tile corners where the tip covers what the classifier looks at.
    pointer = [4, 252];
    glide(252, 4); rest();
    glide(70, 200); rest();
    assert.deepEqual(events.map(e => e.type), ['state']);

    fen = after('e4'); show(); rest();
    assert.equal(events.at(-1).state[5], after('e4'));
    glide(106, 104); rest();
    fen = after('e4', 'd5'); show(); rest();
    assert.equal(events.at(-1).state[5], after('e4', 'd5'));
    // The pointer that stood on d5 as the pawn landed leaves, then comes back to its tile corner.
    const settled = events.length;
    glide(230, 236); rest();
    glide(96, 96); rest();
    assert.equal(events.length, settled);
    assert.ok(reader.tracker.frozenSquares().every(Boolean));
});

test('small real changes are never mistaken for a mouse pointer', () => {
    const cols = 2, width = cols * TILE, reads = [];
    // Each read is sure of itself and records the square and what it showed in the middle of the art.
    const classifier = { numClasses: N, classifyTile(board, w, c, r, probs, offset) {
        probs.fill(0, offset, offset + N);
        probs[offset] = 1;
        reads.push(`${c}:${board[(14 * w + c * TILE + 14) * 4]}`);
    } };
    const tracker = new BoardTracker(classifier, cols, 1, null, { squarePx: 80 });
    const board = new Uint8ClampedArray(width * TILE * 4).fill(100);
    const paint = (c, x0, y0, w, h, value) => {
        for(let y = y0; y < y0 + h; y++) board.fill(value, (y * width + c * TILE + x0) * 4, (y * width + c * TILE + x0 + w) * 4);
    };
    paint(1, 11, 6, 9, 20, 30);
    let t = 0;
    tracker.update(board, t);
    tracker.update(board, t += 100);
    tracker.markAccepted();
    // Every update below comes sooner than the next periodic refresh, so only change detection reads.
    // A glyph as small as thin letter pieces get appears on the empty square.
    paint(0, 10, 10, 9, 10, 20);
    tracker.update(board, t += 16);
    assert.equal(tracker.lastMoving, 1);
    tracker.update(board, t += 16);
    assert.ok(reads.includes('0:20'));
    // A slim pawn changes color in one frame. Between frames that has the shape of two pointers.
    paint(1, 12, 7, 6, 18, 220);
    tracker.update(board, t += 16);
    assert.ok(reads.includes('1:220'));
    assert.deepEqual([...tracker.frozenSquares()], [0, 0]);
});

// A 40px board read by a classifier that looks at the middle of each square. Pieces fill their whole
// square, or with `glyphs` only a pawn-sized patch in the middle. Next to squares this small, an arrow
// pointer covers a good part of a square, and reads as a black queen wherever it is looked at.
function smallBoard({ glyphs = false } = {}) {
    const events = [], reader = new ScreenReader({ numClasses: N, classifyTile(board, width, x, y, probs, offset) {
        probs.fill(0, offset, offset + N);
        probs[offset + board[((y * TILE + 16) * width + x * TILE + 16) * 4] / 12] = 1;
    } }, { emit: event => events.push(event), memory: false });
    const width = 8 * TILE, view = { events, reader, fen: after(), pointer: null, t: 0 };
    reader.lock = { cols: 8, rows: 8 };
    reader.tracker = new BoardTracker(reader.classifier, 8, 8, null, { squarePx: 40 });
    reader.game = new ScreenGame({ now: () => view.t });
    const [left, right, top, bottom] = glyphs ? [9, 23, 7, 25] : [0, TILE, 0, TILE];
    const paint = (board, ch, x0, y0) => {
        for(let y = top; y < bottom; y++) {
            const start = ((y0 + y) * width + x0 + left) * 4;
            board.fill(CLASSES.indexOf(ch) * 12, start, start + (right - left) * 4);
        }
    };
    view.show = () => {
        const board = new Uint8ClampedArray(width * width * 4);
        expandPlacement(view.fen.split(' ')[0], 8, 8).forEach((ch, i) => {
            if(ch !== '.') paint(board, ch, i % 8 * TILE, Math.floor(i / 8) * TILE);
        });
        if(view.pointer) for(let dy = 0; dy < 22; dy++) for(let dx = 0; dx <= dy * 0.65; dx++) {
            const x = view.pointer[0] + dx, y = view.pointer[1] + dy;
            if(x < width && y < width) board.fill(CLASSES.indexOf('q') * 12, (y * width + x) * 4, (y * width + x) * 4 + 3);
        }
        reader.lastBoard = board;
        reader.track(view.t += 16);
    };
    view.glide = (x, y, pause = 0) => {
        const [x0, y0] = view.pointer, steps = Math.ceil(Math.max(Math.abs(x - x0), Math.abs(y - y0)) / 6);
        for(let k = 1; k <= steps; k++) {
            view.pointer = [Math.round(x0 + (x - x0) * k / steps), Math.round(y0 + (y - y0) * k / steps)];
            view.show();
            if(pause) reader.track(view.t += pause);
        }
    };
    view.rest = () => { for(const wait of [20, 100, 200]) reader.track(view.t += wait); };
    return view;
}

test('on a small board a gliding pointer keeps the suggestion up, but a sliding piece still hides it', () => {
    const board = smallBoard(), { events } = board;
    board.show(); board.rest();
    assert.equal(events.at(-1).event, 'new');
    // Resting spots keep the pointer off the middle of a square, so every read stays right.
    board.pointer = [18, 210];
    board.glide(210, 18); board.rest();
    board.glide(114, 146); board.rest();
    board.glide(242, 242); board.rest();
    assert.deepEqual(events.map(e => e.type), ['state']);

    // A pawn hopping square by square changes whole squares at once.
    board.fen = after('e3'); board.show();
    board.fen = after('e4'); board.show(); board.rest();
    assert.deepEqual(events.map(e => e.type), ['state', 'lost', 'state']);
    assert.equal(events.at(-1).state[5], after('e4'));
});

test('on a small board a pointer resting where a square is read is looked past, even while a move lands', () => {
    const board = smallBoard(), { events, reader } = board;
    board.show(); board.rest();
    // The tip drifts over the middle of empty squares, holding still for a moment at every step,
    // and comes to rest on the middle of e5, which then reads as a black queen.
    board.pointer = [18, 210];
    board.glide(14, 100);
    board.glide(142, 100, 20);
    board.glide(142, 106); board.rest(); board.rest();
    assert.deepEqual(events.map(e => e.type), ['state']);
    assert.equal(reader.game.position.fen, after());

    // A pawn jumps to e4 right next to it.
    board.fen = after('e4'); board.show(); board.rest();
    assert.deepEqual(events.map(e => e.type), ['state', 'lost', 'state']);
    assert.equal(events.at(-1).state[5], after('e4'));
    // The pointer moves onto that pawn and stays while black replies.
    board.glide(142, 138); board.rest();
    assert.equal(events.length, 3);
    board.fen = after('e4', 'e5'); board.show(); board.rest();
    assert.equal(events.at(-1).state[5], after('e4', 'e5'));
    // Once the pointer leaves, every square reads as the position says.
    const settled = events.length;
    board.glide(18, 210); board.rest();
    assert.equal(events.length, settled);
    const squares = expandPlacement(after('e4', 'e5').split(' ')[0], 8, 8);
    assert.ok(squares.every((ch, d) => reader.tracker.argmax(d) === (ch === '.' ? 0 : CLASSES.indexOf(ch))));
});

test('a pawn stepping one square on a small board is a move, even though each square changes like a pointer', () => {
    const board = smallBoard({ glyphs: true }), { events } = board;
    board.show(); board.rest();
    board.fen = after('e4'); board.show(); board.rest();
    const before = events.length;
    // A dark pawn stands out from its square as much as a pointer, and leaves a pointer-sized patch behind.
    board.fen = after('e4', 'e6'); board.show(); board.rest();
    assert.deepEqual(events.slice(before).map(e => e.type), ['state']);
    assert.equal(events.at(-1).state[5], after('e4', 'e6'));
});

// The placement of `fen` with a few squares changed, as in { e7: '.' }.
const edited = (fen, changes) => {
    const squares = expandPlacement(fen.split(' ')[0], 8, 8);
    for(const [sq, ch] of Object.entries(changes)) squares[(8 - Number(sq[1])) * 8 + sq.charCodeAt(0) - 97] = ch;
    return compressPlacement(squares, 8, 8);
};

test('on a small board a piece taken off the diagram is not mistaken for a pointer', () => {
    const board = smallBoard({ glyphs: true }), { events } = board;
    board.show(); board.rest();
    board.fen = after('Nf3'); board.show(); board.rest();
    // A knight this small changes its square like a pointer would, but a pointer never empties a square.
    board.fen = edited(after('Nf3'), { b8: '.' }); board.show(); board.rest(); board.rest();
    assert.equal(events.at(-1).type, 'state');
    assert.equal(events.at(-1).state[5].split(' ')[0], board.fen);
});

test('three quick plies are found past a resting pointer, even when they could have come in either order', () => {
    const board = smallBoard({ glyphs: true }), { events } = board;
    board.show(); board.rest();
    board.fen = after('Nf3'); board.show(); board.rest();
    // The pointer comes to rest on the middle of e5, which then reads as a black queen.
    board.pointer = [18, 210];
    board.glide(14, 100);
    board.glide(142, 100, 20);
    board.glide(142, 106); board.rest(); board.rest();
    const before = events.length;
    // ...d6 Nc3 ...Nf6 and ...Nf6 Nc3 ...d6 meet here, and only the halfmove clock tells them apart.
    board.fen = after('Nf3', 'Nf6', 'Nc3', 'd6'); board.show(); board.rest();
    const states = events.slice(before).filter(e => e.type === 'state');
    assert.deepEqual(states.map(e => e.state[5]), [after('Nf3', 'Nf6', 'Nc3', 'd6')]);
});

test('a flat last-move highlight cannot inherit a piece from the appearance cache', () => {
    const dir = new URL('../app/assets/js/screenBoard/model/', import.meta.url);
    const weights = fs.readFileSync(new URL('model.bin', dir));
    const model = new SquareClassifier(JSON.parse(fs.readFileSync(new URL('model.json', dir))),
        weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength));
    const board = new Uint8ClampedArray(TILE * TILE * 4);
    for(let i = 0; i < TILE * TILE; i++) board.set([199 + i % 4, 201, 60, 255], i * 4);
    const memory = new SiteMemory(N);
    memory.learn(board, TILE, 1, 1, [CLASSES.indexOf('n')]);
    const tracker = new BoardTracker(model, 1, 1, memory);
    tracker.update(board, 0);
    assert.equal(tracker.argmax(0), CLASSES.indexOf('empty'));
});

test('the SIMD classifier gives the same answers as the plain JS one', () => {
    const dir = new URL('../app/assets/js/screenBoard/model/', import.meta.url);
    const meta = JSON.parse(fs.readFileSync(new URL('model.json', dir)));
    const bin = fs.readFileSync(new URL('model.bin', dir));
    const weights = () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length);
    const simd = new SquareClassifier(meta, weights()), js = new SquareClassifier(meta, weights(), { simd: false });
    assert.ok(simd.kernels, 'WebAssembly SIMD should be available in Node');
    // A checkered board with blobby "pieces" so every layer sees zeros and non zeros.
    const width = 8 * TILE, board = new Uint8ClampedArray(width * width * 4);
    for(let y = 0; y < width; y++)
        for(let x = 0; x < width; x++) {
            const light = ((x >> 5) + (y >> 5)) % 2 === 0, dx = (x % TILE) - 16, dy = (y % TILE) - 14;
            const piece = (x >> 5) % 3 !== 0 && dx * dx + dy * dy < 90;
            const v = piece ? ((y >> 5) < 4 ? 30 : 235) : light ? 238 : 118;
            board.set([v, piece ? v : light ? 238 : 150, piece ? v : light ? 210 : 86, 255], (y * width + x) * 4);
        }
    const a = new Float32Array(meta.classes.length), b = new Float32Array(meta.classes.length);
    for(let s = 0; s < 64; s++) {
        simd.classifyTile(board, width, s % 8, s >> 3, a);
        js.classifyTile(board, width, s % 8, s >> 3, b);
        for(let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-4, `square ${s} class ${i}: ${a[i]} vs ${b[i]}`);
    }
});
