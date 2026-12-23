import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import { GameArcTracker } from '../game-arc.js';
import { realizeDebrief } from '../game-debrief.js';
import { ensureKnowledgePackLoaded } from '../knowledge-loader.js';

function playMovesIntoTracker(moves, { playerColor = 'w', evals = [] } = {}) {
    const chess = new Chess();
    const tracker = new GameArcTracker({ playerColor });
    moves.forEach((san, idx) => {
        const beforeFen = chess.fen();
        const mv = chess.move(san);
        assert.ok(mv, `Expected legal move ${san} at ply ${idx + 1}`);
        const fen = chess.fen();
        const ev = evals[idx] || {};
        tracker.recordPly({
            beforeFen,
            fen,
            san: mv.san,
            evalCp: Number.isFinite(ev.evalCp) ? ev.evalCp : null,
            prevEvalCp: Number.isFinite(ev.prevEvalCp) ? ev.prevEvalCp : null,
            bestUci: ev.bestUci || ''
        });
    });
    return { tracker, chess };
}

function assertCleanProse(text, label) {
    assert.ok(text && text.length >= 12, `${label}: text too short`);
    assert.doesNotMatch(text, /[—–·]/, `${label}: contains forbidden dash/middledot: ${text}`);
    assert.doesNotMatch(text, /\bGood battle\b/i, `${label}: contains stale "Good battle": ${text}`);
    assert.doesNotMatch(text, /\bevaluation cliff\b|\bcolor-complex\b|\bwin probability\b/i, `${label}: contains engine jargon: ${text}`);
    assert.doesNotMatch(text, /\bto ([a-h][1-8]) with [NBRQK]?[a-h]?[1-8]?x?\1\b/i, `${label}: contains redundant move+square phrasing: ${text}`);
}

test('empty game (0 plies) never says "Good battle" and honestly asks for moves first', () => {
    const tracker = new GameArcTracker({ playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w');
    assert.equal(debrief.tooEarly, true);
    assert.equal(debrief.plyCount, 0);
    assert.equal(debrief.reviewSlides.length, 0);
    assertCleanProse(debrief.summary, 'empty debrief.summary');
    assert.match(debrief.summary, /No moves have been played yet/i);

    const realized = realizeDebrief(debrief, null, { playerColor: 'w' });
    assertCleanProse(realized, 'empty realizeDebrief');
    assert.match(realized, /No moves have been played yet/i);
});

test('ultra-early opening (2 plies, no blunder) stays honest and avoids fake turning points', () => {
    const { tracker } = playMovesIntoTracker(['e4', 'e5'], { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w');
    assert.equal(debrief.tooEarly, true);
    assert.equal(debrief.plyCount, 2);
    assert.equal(debrief.reviewSlides.length, 0);
    assertCleanProse(debrief.summary, 'early debrief.summary');
    assert.match(debrief.summary, /Play a few more moves/i);

    const realized = realizeDebrief(debrief, null, { playerColor: 'w' });
    assertCleanProse(realized, 'early realizeDebrief');
    assert.match(realized, /Play a few more moves/i);
});

test("Fool's Mate (2-move checkmate loss) is caught and reviewed with concrete slides", () => {
    const { tracker } = playMovesIntoTracker(['f3', 'e5', 'g4', 'Qh4#'], { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w', { result: { over: true, winner: 'b', reason: 'checkmate' } });
    assert.equal(debrief.tooEarly, false);
    assert.equal(debrief.result, 'loss');
    assert.ok(debrief.biggestMistake, 'expected biggestMistake on g4');
    assert.equal(debrief.biggestMistake.rawSan, 'g4');
    assert.match(debrief.biggestMistake.summary, /Qh4#/);
    assert.ok(debrief.reviewSlides.length >= 1);
    for(const slide of debrief.reviewSlides) {
        assertCleanProse(slide.spokenText, `fools mate slide ${slide.index}`);
        assert.ok(new Chess(slide.fen), 'valid slide FEN');
    }
});

test("Scholar's Mate (4-move checkmate win) celebrates opponent slip and Qxf7# finish", () => {
    const { tracker } = playMovesIntoTracker(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w', { result: { over: true, winner: 'w', reason: 'checkmate' } });
    assert.equal(debrief.tooEarly, false);
    assert.equal(debrief.result, 'win');
    assert.ok(debrief.opponentBlunders.length >= 1, 'should detect Black Nf6 allowing Qxf7#');
    assert.equal(debrief.opponentBlunders[0].kind, 'opp_blunder_punished');
    assert.ok(debrief.reviewSlides.length >= 1);
    assert.match(debrief.reviewSlides.map(s => s.spokenText).join(' '), /Qxf7#/);
    for(const slide of debrief.reviewSlides) assertCleanProse(slide.spokenText, `scholars mate slide ${slide.index}`);
});

test('detects opponent piece hang punished by player even without engine evals', () => {
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Ng4', 'h3', 'Nxf2', 'Kxf2'];
    // Move 5...Nxf2?? hangs the knight to 6.Kxf2 (after 5.h3, actually Nxf2 wins a pawn and forks? Wait: let's hang a queen cleanly!)
    const queenHangMoves = ['e4', 'e5', 'Nf3', 'Qf6', 'Bc4', 'Qg5', 'Nxg5'];
    const { tracker } = playMovesIntoTracker(queenHangMoves, { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w');
    assert.equal(debrief.tooEarly, false);
    assert.ok(debrief.opponentBlunders.length >= 1, 'expected opponent queen hang Qg5 detected');
    assert.equal(debrief.opponentBlunders[0].kind, 'opp_blunder_punished');
    assert.match(debrief.opponentBlunders[0].summary, /Qg5.*Nxg5/i);
    assert.ok(debrief.reviewSlides.length >= 1);
    for(const slide of debrief.reviewSlides) assertCleanProse(slide.spokenText, `punished hang slide ${slide.index}`);
});

test('detects opponent piece hang MISSED by player even without engine evals', () => {
    const missedHangMoves = ['e4', 'e5', 'Nf3', 'Qf6', 'Bc4', 'Qg5', 'O-O', 'Nf6'];
    const { tracker } = playMovesIntoTracker(missedHangMoves, { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w');
    assert.equal(debrief.tooEarly, false);
    assert.ok(debrief.opponentBlunders.length >= 1, 'expected missed queen hang Qg5 detected');
    assert.equal(debrief.opponentBlunders[0].kind, 'missed_chance');
    assert.match(debrief.opponentBlunders[0].summary, /Missed chance.*Qg5.*queen.*Nxg5/i);
    for(const slide of debrief.reviewSlides) assertCleanProse(slide.spokenText, `missed hang slide ${slide.index}`);
});

test('clean Italian Game recognizes opening, tracks castling, and produces clean chronological slides', async () => {
    await ensureKnowledgePackLoaded();
    const moves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6',
        'd3', 'd6', 'O-O', 'O-O', 'Re1', 'a6', 'Bb3', 'Ba7'
    ];
    const { tracker } = playMovesIntoTracker(moves, { playerColor: 'w' });
    const debrief = tracker.buildGameDebrief('w');
    assert.equal(debrief.tooEarly, false);
    assert.equal(debrief.castledMove, 6);
    assert.equal(debrief.playerBlunderCount, 0);
    assert.ok(debrief.openingName.length > 0, `expected recognized opening name, got "${debrief.openingName}"`);
    assert.ok(debrief.reviewSlides.length >= 2, `expected >= 2 slides, got ${debrief.reviewSlides.length}`);
    for(const slide of debrief.reviewSlides) {
        assertCleanProse(slide.spokenText, `italian slide ${slide.index}`);
        assert.ok(new Chess(slide.fen), 'valid slide FEN');
    }
    const realized = realizeDebrief(debrief, null, { playerColor: 'w' });
    assertCleanProse(realized, 'italian realizeDebrief');
});
