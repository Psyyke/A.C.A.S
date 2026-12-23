import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Chess } from '../../libraries/chessjs/chess.js';
import {
    analyzeStrategicConcepts,
    analyzeProphylaxis,
    analyzeImbalances,
    computeStaticExchangeEval,
    flipFenTurn,
    getSquareColor
} from '../legacy/strategic-concepts.js';
import {
    PROPHYLAXIS_AND_REALTIME_HABITS,
    getPedagogyGuidance
} from '../legacy/pedagogy-knowledge.js';
import {
    classifyMoveVerdict,
    describeVerifiedMoveReason,
    evaluateAttackedSquare,
    explainCausalSequence,
    probeCausalTruth
} from '../legacy/causal-why.js';
import { analyzeGameArc } from '../game-arc.js';

function assertValidConcept(concept) {
    assert.ok(concept, 'Expected a concept object');
    assert.equal(typeof concept.id, 'string');
    assert.ok(concept.id.length > 0);
    assert.equal(typeof concept.title, 'string');
    assert.equal(typeof concept.priority, 'number');
    assert.equal(typeof concept.explanation, 'string');
    assert.ok(concept.explanation.length > 10);
    assert.equal(typeof concept.habit, 'string');
    assert.ok(concept.habit.length > 10);
    assert.ok(Array.isArray(concept.squares));
    for(const sq of concept.squares) {
        assert.match(sq, /^[a-h][1-8]$/, `Invalid square: ${sq}`);
    }
    assert.ok(Array.isArray(concept.sans));
    assert.ok(Array.isArray(concept.motifs));
}

// ===========================================================================
// 1. Mate-in-1, Back-Rank Mate, Battery Mate & Danger Levels
// ===========================================================================

test('Mate-in-1: detects back-rank mate cleanly', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Rd8#', mate: 1 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'mate_in_one');
    assert.equal(res.primaryConcept.priority, 100);
    assert.equal(res.primaryConcept.recommendedMove, 'Rd8#');
    assert.ok(res.primaryConcept.motifs.includes('back_rank'));
    assert.match(res.primaryConcept.explanation, /back-rank checkmate/i);
});

test('Mate-in-1: detects Q+B battery checkmate', () => {
    const fen = 'r1bq1rk1/ppp2ppp/2n5/3p4/2B5/5Q2/PPPP1PPP/RNB2RK1 w - - 0 1';
    // Put White queen on f3, bishop on c4? Wait: Qxf7+ is not mate; let's build clean Q+B battery mate on g7
    const batteryFen = '6k1/5p1p/6p1/8/8/1B6/5Q2/6K1 w - - 0 1';
    // Q on f2 + B on b3 -> Qxf7+ not mate; Q on h6 + B on c3 -> Qg7#
    const mateFen = '5rk1/5p1p/6pQ/8/8/2B5/8/6K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen: mateFen,
        playerColor: 'w',
        eloBand: '0-600'
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'mate_in_one');
    assert.equal(res.primaryConcept.recommendedMove, 'Qg7#');
    assert.ok(res.primaryConcept.motifs.includes('battery'));
    assert.match(res.primaryConcept.explanation, /Qg7#/);
});

test('Danger Levels: forced checkmate outranks saving a hanging piece', () => {
    // White's knight on c3 is attacked by Black's b4 pawn, while White has Rd8# back-rank mate!
    const fen = '6k1/5ppp/8/8/1p6/2N5/5PPP/3R2K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Ne4',
        question: 'Should I save my attacked knight with Ne4?',
        bestMove: { san: 'Rd8#', mate: 1 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'danger_levels_counterthreat');
    assert.equal(res.primaryConcept.recommendedMove, 'Rd8#');
    assert.equal(res.primaryConcept.avoidMove, 'Ne4');
    assert.match(res.primaryConcept.explanation, /forget saving your attacked knight/i);
    assert.match(res.primaryConcept.explanation, /danger level/i);
    assert.match(res.primaryConcept.explanation, /Rd8#/);
});

// ===========================================================================
// 2. Stalemate Trap Detector
// ===========================================================================

test('Stalemate Trap: flags askedMoveSan that creates stalemate immediately', () => {
    // Black king on h8, White king on f7, White queen on d6 -> Qg7# is mate, whereas Qg6 leaves zero legal moves -> stalemate!
    const fen = '7k/5K2/3Q4/8/8/8/8/8 w - - 0 1';
    const board = new Chess(fen);
    board.move('Qg6');
    assert.equal(board.in_stalemate(), true, 'Sanity check: Qg6 must be stalemate');

    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'Qg6',
        bestMove: { san: 'Qh6#', mate: 1 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'stalemate_trap');
    assert.ok(res.primaryConcept.priority >= 100);
    assert.equal(res.primaryConcept.avoidMove, 'Qg6');
    assert.equal(res.primaryConcept.recommendedMove, 'Qh6#');
    assert.match(res.primaryConcept.explanation, /stalemate/i);
    assert.ok(res.primaryConcept.motifs.includes('stalemate'));
});

test('Stalemate Trap: extracts candidate SAN directly from question text', () => {
    const fen = '7k/5K2/3Q4/8/8/8/8/8 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'Can I play Qg6 here?',
        bestMove: { san: 'Qh6#', mate: 1 }
    });
    assert.equal(res.primaryConcept.id, 'stalemate_trap');
    assert.equal(res.primaryConcept.avoidMove, 'Qg6');
});

// ===========================================================================
// 3. Check-Escape Filter (Capture / Block / Run + Knight Check + Double Check)
// ===========================================================================

test('Check-Escape Filter: blocking keeps castling rights over moving king', () => {
    // White king on e1 with castling rights, Black queen checks from h4; g3 blocks & keeps castling, Ke2 loses castling
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5P2/PPPP2PP/RNBQKBNR w KQkq - 1 3';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'Ke2',
        bestMove: { san: 'g3', cp: 100 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'check_escape_filter');
    assert.equal(res.primaryConcept.recommendedMove, 'g3');
    assert.equal(res.primaryConcept.avoidMove, 'Ke2');
    assert.match(res.primaryConcept.explanation, /castle/i);
});

test('Check-Escape Filter: explains knight check cannot be blocked', () => {
    const fen = 'r1bqkbnr/pppppppp/8/8/8/5n2/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        bestMove: { san: 'gxf3', cp: 300 }
    });
    assert.equal(res.primaryConcept.id, 'check_escape_filter');
    assert.ok(res.primaryConcept.motifs.includes('knight_check'));
    assert.match(res.primaryConcept.explanation, /knight.*jumps right over blockers/i);
});

test('Check-Escape Filter: explains double check forces a king move', () => {
    // White king on e1 checked simultaneously by Black Re8 and Bf2? Wait: Re8 (open e-file) + Nd3!
    const fen = '4r1k1/8/8/8/8/3n4/8/4K3 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Kd2' }
    });
    assert.equal(res.primaryConcept.id, 'check_escape_filter');
    assert.ok(res.primaryConcept.motifs.includes('double_check'));
    assert.match(res.primaryConcept.explanation, /double check.*only moving your king/i);
});

// ===========================================================================
// 4. Free Hanging Piece, Cheapest-Attacker-First & Material Point Math
// ===========================================================================

test('Free Hanging Piece: spots undefended enemy piece captured by bestMove', () => {
    // Black bishop on g4 is completely undefended (Black knight is on e7, not f6); White Bxg4 wins it cleanly!
    const hangFen = 'r2qk2r/ppp1nppp/2n5/3p4/6b1/2N5/PPPNBPPP/R1BQ1RK1 w kq - 0 8';
    const res = analyzeStrategicConcepts({
        fen: hangFen,
        playerColor: 'w',
        eloBand: '0-600',
        bestMove: { san: 'Bxg4', cp: 320 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'free_hanging_piece');
    assert.equal(res.primaryConcept.recommendedMove, 'Bxg4');
    assert.match(res.primaryConcept.explanation, /free bishop on g4/i);
});

test('Cheapest-Attacker-First: prefers pawn capture over knight capture on defended square', () => {
    // White pawn on d4 and knight on f3 both attack Black's pawn on e5 (defended by d6 pawn)
    const fen = 'r1bqkbnr/ppp2ppp/3p4/4p3/3P4/5N2/PPP1PPPP/RNBQKB1R w KQkq - 0 4';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Nxe5',
        bestMove: { san: 'dxe5', cp: 50 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'cheapest_attacker_first');
    assert.equal(res.primaryConcept.recommendedMove, 'dxe5');
    assert.equal(res.primaryConcept.avoidMove, 'Nxe5');
    assert.match(res.primaryConcept.explanation, /cheapest attacker/i);
});

test('Trade Point Math: queen (9) for rook (5) + bishop (3) = 8 comes out behind', () => {
    // Black rook on e8 defended diagonally by bishop on d7; White has Queen on e4 and Rook on e1
    const fen = '4r1k1/3b1ppp/8/8/4Q3/8/5PPP/4R1K1 w - - 0 1';
    const see = computeStaticExchangeEval(fen, 'e4', 'e8');
    assert.equal(see.score, -100);

    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Qxe8',
        bestMove: { san: 'Qe3', cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'trade_point_math');
    assert.equal(res.primaryConcept.avoidMove, 'Qxe8+');
    assert.match(res.primaryConcept.explanation, /queen \(9\)/i);
    assert.match(res.primaryConcept.explanation, /8/);
});

// ===========================================================================
// 5. Pinned Piece Pile-On & Bad-Pin Capture Along Ray
// ===========================================================================

test('Bad-Pin Rule: warns when askedMove places Queen directly on pin ray', () => {
    // White Rook on e1 pins Black Rook on e6 to Black King on e8; White asks about Qe4?? which Black Rxe4 takes along the pin line!
    const fen = '4k3/8/4r3/8/8/3Q4/8/4R1K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Qe4',
        askedMoveEval: { san: 'Qe4', deltaCp: -500, refutation: 'Rxe4' },
        bestMove: { san: 'Rxe6+', cp: 500 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'bad_pin_capture_along_ray');
    assert.equal(res.primaryConcept.avoidMove, 'Qe4');
    assert.match(res.primaryConcept.explanation, /pinned piece can still capture right along the pin line/i);
    assert.match(res.primaryConcept.explanation, /Rxe4/);
});

test('Pile-On Pinned Piece: recommends adding pressure (Nd5 / d5) instead of trading early', () => {
    // White Bg5 pins Black Nf6 to Qd8; White plays Nd5 piling onto f6 instead of trading Bxf6
    const fen = 'r1bqkb1r/ppp2ppp/2np1n2/4p1B1/2B1P3/2N2N2/PPP2PPP/R2QK2R w KQkq - 0 6';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Bxf6',
        bestMove: { san: 'Nd5', cp: 120 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'pile_on_pinned_piece');
    assert.equal(res.primaryConcept.recommendedMove, 'Nd5');
    assert.equal(res.primaryConcept.avoidMove, 'Bxf6');
    assert.match(res.primaryConcept.explanation, /PP on the PP/i);
});

// ===========================================================================
// 6. Zwischenzug (In-Between Check)
// ===========================================================================

test('Zwischenzug: spots in-between check Bxh7+ before recapturing', () => {
    // White can capture Nxd4 immediately OR slip in Bxh7+ first!
    const zwFen = 'r4rk1/ppp2ppp/2n5/8/3q4/3B1N2/PPP2PPP/R2Q1RK1 w - - 0 12';
    const res = analyzeStrategicConcepts({
        fen: zwFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Nxd4',
        askedMoveEval: { san: 'Nxd4', deltaCp: -200 },
        bestMove: { san: 'Bxh7+', cp: 400 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'zwischenzug_in_between');
    assert.equal(res.primaryConcept.recommendedMove, 'Bxh7+');
    assert.equal(res.primaryConcept.avoidMove, 'Nxd4');
    assert.match(res.primaryConcept.explanation, /zwischenzug/i);

    // Beginner band avoids "zwischenzug" jargon
    const resBeg = analyzeStrategicConcepts({
        fen: zwFen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'Nxd4',
        askedMoveEval: { san: 'Nxd4', deltaCp: -200 },
        bestMove: { san: 'Bxh7+', cp: 400 }
    });
    assert.equal(resBeg.primaryConcept.id, 'zwischenzug_in_between');
    assert.doesNotMatch(resBeg.primaryConcept.explanation, /zwischenzug/i);
});

// ===========================================================================
// 7. Opening Principles (Scholar's Mate Defense, Castle, Early Queen, Move Twice, c3)
// ===========================================================================

test('Opening: Scholar\'s Mate defense catches g6?? hanging Qxe5+ fork', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '0-600',
        askedMoveSan: 'g6',
        bestMove: { san: 'Nc6', cp: 20 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'scholars_mate_defense');
    assert.equal(res.primaryConcept.recommendedMove, 'Nc6');
    assert.equal(res.primaryConcept.avoidMove, 'g6');
    assert.match(res.primaryConcept.explanation, /e5/i);
});

test('Opening: Scholar\'s Mate immediate Qxf7# threat detection', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '0-600',
        askedMoveSan: 'Nf6',
        bestMove: { san: 'g6', cp: 10 }
    });
    assert.equal(res.primaryConcept.id, 'scholars_mate_defense');
    assert.match(res.primaryConcept.explanation, /f7/i);
    assert.match(res.primaryConcept.explanation, /Qxf7#/);
});

test('Opening: castling early preferred over flank pawn push h4', () => {
    const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'h4',
        bestMove: { san: 'O-O', cp: 40 }
    });
    assert.equal(res.primaryConcept.id, 'opening_castle_safety');
    assert.equal(res.primaryConcept.recommendedMove, 'O-O');
    assert.equal(res.primaryConcept.avoidMove, 'h4');
});

test('Opening: warns against unsupported early queen raid', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'Qh5',
        bestMove: { san: 'Nf3', cp: 30 }
    });
    assert.equal(res.primaryConcept.id, 'opening_early_queen_raid');
    assert.equal(res.primaryConcept.avoidMove, 'Qh5');
    assert.equal(res.primaryConcept.recommendedMove, 'Nf3');
});

test('Opening: warns against moving the same minor piece twice while others sleep', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Ng5',
        bestMove: { san: 'Bb5', cp: 35 }
    });
    assert.equal(res.primaryConcept.id, 'opening_dont_move_twice');
    assert.equal(res.primaryConcept.avoidMove, 'Ng5');
    assert.equal(res.primaryConcept.recommendedMove, 'Bb5');
});

test('Opening: recognizes c3 central pawn support in London/Queen\'s Pawn', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR w KQkq - 0 3';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Nc3',
        bestMove: { san: 'c3', cp: 20 }
    });
    assert.equal(res.primaryConcept.id, 'opening_central_support');
    assert.equal(res.primaryConcept.recommendedMove, 'c3');
    assert.equal(res.primaryConcept.avoidMove, 'Nc3');
});

// ===========================================================================
// 8. Geometric Endgames (Rule of Square, Opposition, Tarrasch, Philidor, Lucena, Q vs 7th c/f Pawn, Up Material)
// ===========================================================================

test('Endgame: Rule of the Square detects unstoppable passed pawn race', () => {
    // White pawn on h4 (4 steps to h8), Black king on c4 (dist 5 > 4) -> h5 wins!
    const fen = '8/8/8/8/2k4P/8/8/K7 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'h5', cp: 500 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'rule_of_the_square');
    assert.equal(res.primaryConcept.recommendedMove, 'h5');
    assert.match(res.primaryConcept.explanation, /rule of the square/i);
});

test('Endgame: K+P Opposition & King-in-Front prefers king move over premature pawn push', () => {
    // Classic K+P vs K: White Ke5, pawn e4; Black Ke7 -> White plays Kd5/Kf5? Or White Kd5, e4 vs Black Kd7 -> Kd5-e5?
    // Clean direct opposition: White Kd4, pawn e3; Black Ke7 -> White plays Ke5 taking direct opposition (file e, rank 5 vs 7)!
    const fen = '8/4k3/8/8/3K4/4P3/8/8 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'e4',
        bestMove: { san: 'Ke5', cp: 300 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'kp_opposition');
    assert.equal(res.primaryConcept.recommendedMove, 'Ke5');
    assert.equal(res.primaryConcept.avoidMove, 'e4');
    assert.match(res.primaryConcept.explanation, /opposition/i);
});

test('Endgame: Rook Behind Passed Pawn (Tarrasch Rule)', () => {
    // White has passed a5 pawn, Rook on b1 -> Ra1 puts rook behind own passed pawn instead of Ra7 in front
    const fen = '6k1/r4pp1/7p/P7/8/8/5PPP/1R4K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'Ra1', cp: 150 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'rook_behind_passed_pawn');
    assert.equal(res.primaryConcept.recommendedMove, 'Ra1');
    assert.match(res.primaryConcept.explanation, /behind passed pawns/i);
});

test('Endgame: Philidor Defense (6th-rank rook cutoff for Black)', () => {
    // White King e5, pawn e4, Rook h7; Black King e8, Rook a1 -> Ra6 cuts White's king off the 6th rank!
    const fen = '4k3/7R/8/4K3/4P3/8/8/r7 b - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Ra6', cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'philidor_defense');
    assert.equal(res.primaryConcept.recommendedMove, 'Ra6');
    assert.match(res.primaryConcept.explanation, /Philidor/i);
});

test('Endgame: Lucena Bridge (4th-rank rook lift for White)', () => {
    // Classic Lucena: White Ke8, pawn e7, Rd1; Black Kg7, Ra2 -> Rd4 builds the 4th-rank bridge!
    const fen = '4K3/4P1k1/8/8/8/8/r7/3R4 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Rd4', cp: 500 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'lucena_bridge');
    assert.equal(res.primaryConcept.recommendedMove, 'Rd4');
    assert.match(res.primaryConcept.explanation, /Lucena bridge/i);
});

test('Endgame: Queen vs 7th-Rank c-Pawn stalemate corner fortress', () => {
    // Black King b1, pawn c2; White King d4, Queen b4 -> Ka1! (if Qxc2 -> stalemate!)
    const fen = '8/8/8/8/1Q1K4/8/2p5/1k6 b - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Ka1', cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'queen_vs_7th_rank_cf_pawn');
    assert.equal(res.primaryConcept.recommendedMove, 'Ka1');
    assert.match(res.primaryConcept.explanation, /stalemate/i);
});

test('Endgame/Middlegame: Up Material -> Trade Pieces, Not Pawns', () => {
    // White is up a full rook + bishop (Bc4 clear of e-file); Black's Re8 is defended by Kf8, so Rxe8+ Kxe8 trades rooks cleanly!
    const fen = '4rk2/5pp1/7p/8/2B5/8/5PPP/R3R1K1 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Rxe8+', cp: 800 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'up_material_trade_pieces_not_pawns');
    assert.equal(res.primaryConcept.recommendedMove, 'Rxe8+');
    assert.match(res.primaryConcept.explanation, /trade pieces/i);
});

// ===========================================================================
// 9. Prophylaxis Engine (ALL 5 Archetypes + Non-Confusion Test)
// ===========================================================================

test('Prophylaxis: h3 prevents Black Bg4 pinning Nf3 to Qd1', () => {
    const fen = 'rnbq1rk1/ppp2ppp/3p1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 0 6';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'h3',
        flippedTurnTopMoves: [{ san: 'Bg4', cp: -40 }],
        afterCandidateTopMoves: [{ san: 'Nc6', cp: 10 }],
        playerColor: 'w',
        eloBand: '1000-1300'
    });
    assert.ok(proph, 'Expected prophylaxis detection for h3');
    assert.equal(proph.preventedThreatSan, 'Bg4');
    assert.equal(proph.threatKind, 'pin_threat');
    assert.match(proph.explanation, /Bg4/);
    assert.match(proph.explanation, /pinning your knight on f3/i);
    assert.doesNotMatch(proph.explanation, /Nc6/, 'Must NEVER confuse post-move reply with prevented threat');
});

test('Prophylaxis: a3 prevents Black Nb4 hunting White\'s Bd3', () => {
    const fen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'a3',
        flippedTurnTopMoves: [{ san: 'Nb4', cp: -20 }],
        afterCandidateTopMoves: [{ san: 'b6', cp: 20 }],
        playerColor: 'w',
        eloBand: '1000-1300'
    });
    assert.ok(proph, 'Expected prophylaxis detection for a3');
    assert.equal(proph.preventedThreatSan, 'Nb4');
    assert.equal(proph.threatKind, 'piece_hunt');
    assert.match(proph.explanation, /Nb4/);
    assert.match(proph.explanation, /bishop on d3/i);
    assert.match(proph.explanation, /a3/);
});

test('Prophylaxis: Kh8 steps off Bc4 a2-g8 pin diagonal unlocking f5', () => {
    const fen = 'r1bq1rk1/ppppnppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b - - 5 5';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'Kh8',
        playerColor: 'b',
        eloBand: '1300-1600'
    });
    assert.ok(proph, 'Expected prophylaxis detection for Kh8');
    assert.equal(proph.threatKind, 'king_diagonal_unpin');
    assert.match(proph.explanation, /Kh8|h8/i);
    assert.match(proph.explanation, /a2-g8/);
    assert.match(proph.explanation, /f5/);
});

test('Prophylaxis: Rb1 defends b2 against Qxb2 and steps off g7 bishop diagonal', () => {
    // Classic Grunfeld/Dragon motif: Black Qb6 eyeing b2 + Bg7 eyeing a1; White plays Rb1!
    const fen = 'r1b2rk1/pp2ppbp/1qn3p1/8/3NP3/2N1B3/PPP2PPP/R2QKB1R w KQ - 0 10';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'Rb1',
        flippedTurnTopMoves: [{ san: 'Qxb2', cp: -180 }],
        afterCandidateTopMoves: [{ san: 'Rd8', cp: 30 }],
        playerColor: 'w',
        eloBand: '1300-1600'
    });
    assert.ok(proph, 'Expected prophylaxis detection for Rb1');
    assert.equal(proph.preventedThreatSan, 'Qxb2');
    assert.equal(proph.threatKind, 'capture_threat');
    assert.match(proph.explanation, /Qxb2/);
    assert.match(proph.explanation, /Rb1 defends b2/i);
    assert.match(proph.explanation, /g7 bishop's diagonal/i);
    assert.doesNotMatch(proph.explanation, /Rd8/);
});

test('Prophylaxis: Bf5 clamps down on White\'s f5 kingside break before it happens', () => {
    // White has f4 ready to push f5 breaking open Black's kingside; Black plays Bf5!
    const fen = 'r2q1rk1/ppp1bppp/2n1p3/3p4/3P1P2/2N1PN2/PPP3PP/R1BQ1RK1 b - - 0 10';
    // Move Black c8 bishop to f5 (path c8-d7-e6-f5 is blocked by e6! Put e6 pawn on e7 or bishop on d7 -> Bf5? No, d7-e6-f5 blocked by e6; put Black bishop on c8 and Black pawn on d6 instead of e6!)
    const bf5Fen = 'r1bq1rk1/ppp1bppp/2np4/4p3/3PPP2/2N2N2/PPP3PP/R1BQ1RK1 b - - 0 9';
    const proph = analyzeProphylaxis({
        fen: bf5Fen,
        candidateSan: 'Bf5',
        flippedTurnTopMoves: [{ san: 'f5', cp: 90 }],
        afterCandidateTopMoves: [{ san: 'Be3', cp: 10 }],
        playerColor: 'b',
        eloBand: '1300-1600'
    });
    assert.ok(proph, 'Expected prophylaxis detection for Bf5');
    assert.equal(proph.preventedThreatSan, 'f5');
    assert.equal(proph.threatKind, 'pawn_break');
    assert.match(proph.explanation, /f5/);
    assert.match(proph.explanation, /Bf5 clamps down on f5/i);
});

test('Prophylaxis integrates into analyzeStrategicConcepts as plain_english_prophylaxis', () => {
    const fen = 'rnbq1rk1/ppp2ppp/3p1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 0 6';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'Why play h3 here?',
        bestMove: { san: 'h3', cp: 40 },
        flippedTurnTopMoves: [{ san: 'Bg4', cp: -30 }]
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'plain_english_prophylaxis');
    assert.ok(res.prophylaxis);
    assert.equal(res.prophylaxis.preventedThreatSan, 'Bg4');
});

// ===========================================================================
// 10. Silman Imbalances & Strategic Detectors
// ===========================================================================

test('Strategy: Opposite-Colored Bishops in middlegame warns against trading queens', () => {
    // White has light-squared Bc4, Black has dark-squared Bb6, both have Q+R
    const fen = '2r2rk1/pp3ppp/1b2p3/3q4/2BQ4/8/PP3PPP/2R2RK1 w - - 0 20';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Qxd5',
        bestMove: { san: 'Qg4', cp: 80 }
    });
    assert.equal(res.imbalances.ocb.middlegame, true);
    assert.equal(res.primaryConcept.id, 'opposite_colored_bishops');
    assert.equal(res.primaryConcept.avoidMove, 'Qxd5');
    assert.match(res.primaryConcept.explanation, /opposite-colored bishops/i);
});

test('Strategy: Permanent Knight Outpost on d5', () => {
    // Classic Boleslavsky/Sveshnikov d5 hole: White pawns on c4+e4, Black pawns on d6+e5 (no c/e pawns behind d5) -> Nd5!
    const fen = 'r2q1rk1/pp3ppp/3p1b2/4p3/2P1P3/2N5/PP3PPP/R2Q1RK1 w - - 0 15';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'Nd5', cp: 140 }
    });
    assert.ok(res.imbalances.outposts.own.includes('d5'));
    assert.equal(res.primaryConcept.id, 'permanent_knight_outpost');
    assert.equal(res.primaryConcept.recommendedMove, 'Nd5');
    assert.match(res.primaryConcept.explanation, /permanent d5 outpost/i);
});

test('Strategy: Bad Bishop vs Good Knight', () => {
    // Black's light-squared bishop on c8 is hemmed in by Black's light-squared pawns d5, e6, f7, b7; White has active Knight!
    const fen = '2b2rk1/1p3ppp/p3p3/3pP3/3P4/2N5/PP3PPP/2R2RK1 w - - 0 18';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Na4', cp: 110 }
    });
    assert.ok(res.imbalances.badBishops.opp.includes('c8'));
    assert.ok(res.concepts.some(c => c.id === 'bad_bishop_vs_good_knight'));
});

test('Strategy: Space Advantage warns against trading minor pieces', () => {
    // White has space wedge d4+e5+c4+f4; Black is cramped; askedMove trades knights
    const fen = 'r1bq1rk1/pp1nbppp/2p1p3/3pP3/2PP1P2/2N2N2/PP4PP/R1BQ1RK1 w - - 0 12';
    // Put White knight on e5? Wait: put Black knight on e4 or bishop on g5 so White can trade Nxd7/Bxf6 -> let's place White Bg5 & Black Nf6/Be7
    const spaceFen = 'r1bq1rk1/pp2bppp/2p1pn2/3pP1B1/2PP1P2/2N2N2/PP4PP/R2Q1RK1 w - - 0 12';
    const res = analyzeStrategicConcepts({
        fen: spaceFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Bxf6',
        bestMove: { san: 'Rc1', cp: 90 }
    });
    assert.ok(res.imbalances.space.diff >= 3);
    assert.ok(res.concepts.some(c => c.id === 'space_advantage_avoid_trades'));
    assert.equal(res.primaryConcept.id, 'space_advantage_avoid_trades');
    assert.equal(res.primaryConcept.avoidMove, 'Bxf6');
});

test('Strategy: Pawn Chain Base Break (c5 undermining d4-e5 chain)', () => {
    // Classic French pawn chain d4-e5: Black plays c5 striking the base d4!
    const fen = 'rnbqkbnr/ppp2ppp/4p3/3pP3/3P4/2N5/PPP2PPP/R1BQKBNR b KQkq - 0 5';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '1000-1300',
        bestMove: { san: 'c5', cp: 10 }
    });
    assert.equal(res.primaryConcept.id, 'pawn_chain_base_break');
    assert.equal(res.primaryConcept.recommendedMove, 'c5');
    assert.match(res.primaryConcept.explanation, /base of their pawn chain/i);
    assert.match(res.primaryConcept.explanation, /d4/);
});

test('Strategy: Keep Tension Against Cramped Opponent (don\'t play cxd5)', () => {
    // White has c4+d4 tension against Black's d5+e6+c6 (Black Bc8 hemmed in by e6); White asks cxd5 which frees Bc8 after exd5!
    const fen = 'r1bqk2r/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w kq - 0 9';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'cxd5',
        bestMove: { san: 'Bf4', cp: 45 }
    });
    assert.equal(res.primaryConcept.id, 'keep_tension_against_cramped');
    assert.equal(res.primaryConcept.avoidMove, 'cxd5');
    assert.equal(res.primaryConcept.recommendedMove, 'Bf4');
});

test('Strategy: IQP Strategy (blockade d5 in front of isolated d4 pawn)', () => {
    // White has isolated d4 pawn; Black plays Nd5 blockading directly in front!
    const fen = 'r2q1rk1/pp2bppp/2n1pn2/8/3P4/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 13';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Nd5', cp: 20 }
    });
    assert.ok(res.imbalances.iqp.opp.includes('d4'));
    assert.equal(res.primaryConcept.id, 'iqp_strategy');
    assert.equal(res.primaryConcept.recommendedMove, 'Nd5');
    assert.match(res.primaryConcept.explanation, /isolated d4 pawn/i);
});

test('Strategy: Backward Pawn Blockade on half-open d-file', () => {
    // Black has backward d6 pawn (e5 pawn advanced, no White d-pawn); White plays Nd5 occupying the d5 hole!
    const fen = 'r2q1rk1/pp2bppp/2np1n2/4p3/4P3/2N2N2/PPP2PPP/R1BQR1K1 w - - 0 13';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'Nd5', cp: 80 }
    });
    assert.ok(res.imbalances.backwardPawns.opp.includes('d6'));
    assert.ok(res.concepts.some(c => c.id === 'backward_pawn_blockade'));
});

test('Strategy: Passed Pawn Knight Blockade', () => {
    // Black has passed d4 pawn; White plays Nd3 blockading right in front!
    const fen = '4r1k1/pp3ppp/8/8/3p1N2/8/PP3PPP/3R2K1 w - - 0 25';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'Nd3', cp: 0 }
    });
    assert.ok(res.imbalances.passedPawns.opp.includes('d4'));
    assert.equal(res.primaryConcept.id, 'passed_pawn_knight_blockade');
    assert.equal(res.primaryConcept.recommendedMove, 'Nd3');
});

test('Strategy: Minority Attack in Carlsbad structure (b4!)', () => {
    // White has a2,b2,d4 (no c-pawn); Black has a7,b7,c6,d5 -> White plays b4 launching minority attack!
    const fen = 'r2q1rk1/pp2bppp/2p1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 13';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'b4', cp: 45 }
    });
    assert.equal(res.primaryConcept.id, 'minority_attack');
    assert.equal(res.primaryConcept.recommendedMove, 'b4');
    assert.match(res.primaryConcept.explanation, /minority attack/i);
});

test('Strategy: Pawn-Push Permanent Hole Warning (b4? leaves c4 hole)', () => {
    // White has pawns on a2, b2, d4 (no c-pawn) -> pushing b4 leaves c4 permanently unguardable!
    const fen = 'r2q1rk1/pp3ppp/2n1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 14';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'b4',
        askedMoveEval: { san: 'b4', deltaCp: -90 },
        bestMove: { san: 'Bd2', cp: 30 }
    });
    assert.ok(res.concepts.some(c => c.id === 'pawn_push_permanent_hole'));
    const hole = res.concepts.find(c => c.id === 'pawn_push_permanent_hole');
    assert.equal(hole.avoidMove, 'b4');
    assert.match(hole.explanation, /permanent hole/i);
});

test('Strategy: Development Lead & Uncastled Enemy King -> Open the Center', () => {
    // White castled & developed, Black king still stuck on e8 -> White plays e5 ripping open the center!
    const fen = 'rnbqk2r/ppp2ppp/3p4/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQR1K1 w kq - 0 8';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'd4', cp: 120 }
    });
    assert.equal(res.primaryConcept.id, 'development_lead_open_center');
    assert.equal(res.primaryConcept.recommendedMove, 'd4');
    assert.match(res.primaryConcept.explanation, /uncastled|center/i);
});

test('Strategy: Same-Side Castling warns against g4? and recommends 3rd-rank rook lift Rf3', () => {
    // Both kings castled kingside; White asks about g4? while Rf3 lifts rook safely
    const liftFen = 'r2q1rk1/pp2bppp/2np1n2/4p3/4PP2/2NP4/PPP1N1PP/R1BQ1RK1 w - - 0 13';
    const res = analyzeStrategicConcepts({
        fen: liftFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'g4',
        bestMove: { san: 'Rf3', cp: 60 }
    });
    assert.equal(res.imbalances.kingSafety.sameSideCastled, true);
    assert.equal(res.primaryConcept.id, 'same_side_rook_lift');
    assert.equal(res.primaryConcept.recommendedMove, 'Rf3');
    assert.equal(res.primaryConcept.avoidMove, 'g4');
    assert.match(res.primaryConcept.explanation, /same side/i);
});

test('Strategy: Rook-First Open-File Battery prefers Rd7/Qd1 over Queen in front Qd3', () => {
    // Open d-file: White has Rd1 + Qc2; asking about Qd3 puts Q in front of R on open d-file, while Rd7/Qd2+Rd6 keeps R first!
    const fen = '2r2rk1/pp3ppp/2n1p3/8/8/2N1P3/PPQ2PPP/3R1RK1 w - - 0 18';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Qd3',
        bestMove: { san: 'Rd7', cp: 90 }
    });
    assert.equal(res.primaryConcept.id, 'rook_first_open_file_battery');
    assert.equal(res.primaryConcept.avoidMove, 'Qd3');
    assert.equal(res.primaryConcept.recommendedMove, 'Rd7');
    assert.match(res.primaryConcept.explanation, /rook in front/i);
});

test('Strategy: Passive Piece Improvement activates rim knight or back-rank rook', () => {
    const fen = '2r2rk1/pp3ppp/4p3/3p4/3P4/4P3/PP3PPP/N4RK1 w - - 0 20';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Nb3', cp: 30 }
    });
    assert.ok(res.concepts.some(c => c.id === 'passive_piece_improvement'));
    assert.equal(res.primaryConcept.id, 'passive_piece_improvement');
    assert.equal(res.primaryConcept.recommendedMove, 'Nb3');
});

// ===========================================================================
// 11. Helpers & Latency Benchmark (< 2.0 ms avg)
// ===========================================================================

test('flipFenTurn flips turn and clears en passant cleanly', () => {
    assert.equal(
        flipFenTurn('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'),
        'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1'
    );
});

test('Gracefully handles invalid/empty FEN without throwing', () => {
    const res = analyzeStrategicConcepts({ fen: 'not-a-valid-fen' });
    assert.equal(res.primaryConcept, null);
    assert.deepEqual(res.concepts, []);
    assert.equal(res.prophylaxis, null);
    assert.equal(res.imbalances, null);
});

test('Strategy: Cramped Pawn Break fights back against enemy space wedge', () => {
    // White has advanced space pawns c4+d4+e4+f4; Black is cramped and plays c5 or f5 to break out!
    const fen = 'r2q1rk1/pp2bppp/2np1n2/4p3/2PPP3/2N2N2/PP3PPP/R1BQ1RK1 b - - 0 10';
    // Give White extra space on d5/e4/c4 and Black cramped -> Black plays f5!
    const crampedFen = 'r2q1rk1/pp1nbppp/3p4/2pPp3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 12';
    const res = analyzeStrategicConcepts({
        fen: crampedFen,
        playerColor: 'b',
        eloBand: '1000-1300',
        bestMove: { san: 'f5', cp: 0 }
    });
    assert.ok(res.concepts.some(c => c.id === 'cramped_pawn_break' || c.id === 'pawn_chain_base_break'));
});

test('Prophylaxis: a4 clamps down on Black\'s b5 queenside expansion', () => {
    const fen = 'r1bq1rk1/1p2bppp/p1np1n2/4p3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'a4',
        flippedTurnTopMoves: [{ san: 'b5', cp: -30 }],
        afterCandidateTopMoves: [{ san: 'Be6', cp: 20 }],
        playerColor: 'w',
        eloBand: '1000-1300'
    });
    assert.ok(proph, 'Expected prophylaxis detection for a4 stopping b5');
    assert.equal(proph.preventedThreatSan, 'b5');
    assert.match(proph.explanation, /b5/);
    assert.match(proph.explanation, /a4/);
});

test('Prophylaxis: h3 creates luft stopping back-rank checkmate', () => {
    // White's rook is up on a7 so Black threatens Rd1# back-rank mate; h3 creates luft!
    const luftFen = '3r2k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 30';
    const proph = analyzeProphylaxis({
        fen: luftFen,
        candidateSan: 'h3',
        playerColor: 'w',
        eloBand: '600-1000'
    });
    assert.ok(proph, 'Expected luft prophylaxis for h3 stopping Rd1#');
    assert.equal(proph.threatKind, 'mate_threat');
    assert.equal(proph.preventedThreatSan, 'Rd1#');
    assert.match(proph.explanation, /Rd1#/);
});

test('Prophylaxis: falls back to geometric pin scan even if flippedTurnTopMoves lists a different move', () => {
    const fen = 'rnbq1rk1/ppp2ppp/3p1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 0 6';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'h3',
        flippedTurnTopMoves: [{ san: 'Nc6', cp: 0 }],
        afterCandidateTopMoves: [{ san: 'Nc6', cp: 0 }],
        playerColor: 'w',
        eloBand: '1000-1300'
    });
    assert.ok(proph, 'Expected geometric fallback to catch Bg4 pin');
    assert.equal(proph.preventedThreatSan, 'Bg4');
    assert.doesNotMatch(proph.explanation, /Nc6/);
});

test('Endgame symmetry: Philidor Defense works for White defending on 3rd rank too', () => {
    // Black King e4, pawn e5, Rook h2; White King e1, Rook a8 -> Ra3 cuts Black king off the 3rd rank!
    const fen = 'R7/8/8/4p3/4k3/8/7r/4K3 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Ra3', cp: 0 }
    });
    assert.equal(res.primaryConcept.id, 'philidor_defense');
    assert.equal(res.primaryConcept.recommendedMove, 'Ra3');
});

test('Performance benchmark: average latency < 2.0 ms across diverse positions', () => {
    const benchmarkCases = [
        { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', bestMove: { san: 'Rd8#', mate: 1 } },
        { fen: '7k/5K2/8/8/3Q4/8/8/8 w - - 0 1', askedMoveSan: 'Qf6', bestMove: { san: 'Qg7#', mate: 1 } },
        { fen: 'rnbq1rk1/ppp2ppp/3p1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 0 6', bestMove: { san: 'h3' }, flippedTurnTopMoves: [{ san: 'Bg4' }] },
        { fen: 'r1b2rk1/pp2ppbp/1qn3p1/8/3NP3/2N1B3/PPP2PPP/R2QKB1R w KQ - 0 10', bestMove: { san: 'Rb1' }, flippedTurnTopMoves: [{ san: 'Qxb2' }] },
        { fen: 'r1bqk2r/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w kq - 0 9', askedMoveSan: 'cxd5', bestMove: { san: 'Bf4' } },
        { fen: 'r2q1rk1/pp2bppp/2p1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 13', bestMove: { san: 'b4' } },
        { fen: '4K3/4P1k1/8/8/8/8/r7/3R4 w - - 0 1', bestMove: { san: 'Rd4' } },
        { fen: 'r2q1rk1/pp2bppp/2np1n2/4p3/4PP2/2NP1N2/PPP3PP/R1BQ1RK1 w - - 0 13', askedMoveSan: 'g4', bestMove: { san: 'Rf3' } }
    ];

    // Warm up JIT
    for(const c of benchmarkCases) analyzeStrategicConcepts(c);

    const iterations = 15;
    const totalCalls = benchmarkCases.length * iterations;
    const t0 = performance.now();
    for(let i = 0; i < iterations; i++) {
        for(const c of benchmarkCases) analyzeStrategicConcepts(c);
    }
    const elapsed = performance.now() - t0;
    const avgMs = elapsed / totalCalls;
    assert.ok(avgMs < 2.0, `Expected average latency < 2.0 ms, got ${avgMs.toFixed(3)} ms`);
});

// ===========================================================================
// 12. v13 General Fixes: Normalization, Relevance Boost, Prophylaxis Habit & New Detectors
// ===========================================================================

test('v13: Clean natural prophylaxis habit text in pedagogy-knowledge.js (zero prompt boilerplate)', () => {
    const expected = 'Before launching your own plan, pause and ask what your opponent wants if it were their turn again.';
    assert.equal(PROPHYLAXIS_AND_REALTIME_HABITS.prophylaxis.habit, expected);
    assert.equal(getPedagogyGuidance({ eloBand: '1000-1300', conceptFamily: 'prophylaxis' }).habit, expected);
    assert.equal(getPedagogyGuidance({ eloBand: '1300-1600', conceptFamily: 'prophylaxis' }).habit, expected);
    assert.doesNotMatch(expected, /distinguish real liberating breaks|phantom threats|extinguish counterplay/i);
});

test('v13: Normalizes bestMove & topMoves across pvSan[0], pv[0], and pvUci[0] formats', () => {
    // Free undefended bishop on g4 captured by Bxg4 (e2g4)
    const hangFen = 'r2qk2r/ppp1nppp/2n5/3p4/6b1/2N5/PPPNBPPP/R1BQ1RK1 w kq - 0 8';

    const byPvSan = analyzeStrategicConcepts({
        fen: hangFen,
        playerColor: 'w',
        eloBand: '0-600',
        bestMove: { pvSan: ['Bxg4', 'Nxg4'], cp: 320 }
    });
    assert.equal(byPvSan.primaryConcept.id, 'free_hanging_piece');
    assert.equal(byPvSan.primaryConcept.recommendedMove, 'Bxg4');

    const byPvUci = analyzeStrategicConcepts({
        fen: hangFen,
        playerColor: 'w',
        eloBand: '0-600',
        topMoves: [{ pvUci: ['e2g4', 'c6e5'], cp: 320 }]
    });
    assert.equal(byPvUci.primaryConcept.id, 'free_hanging_piece');
    assert.equal(byPvUci.primaryConcept.recommendedMove, 'Bxg4');

    const byPvString = analyzeStrategicConcepts({
        fen: hangFen,
        playerColor: 'w',
        eloBand: '0-600',
        topMoves: [{ pv: ['e2g4'], cp: 320 }]
    });
    assert.equal(byPvString.primaryConcept.id, 'free_hanging_piece');
    assert.equal(byPvString.primaryConcept.recommendedMove, 'Bxg4');
});

test('v13: Question-intent relevance boost prevents plain_english_prophylaxis from hijacking OCB, IQP, and space questions', () => {
    // 1. Opposite-colored bishops even with flippedTurnTopMoves + quiet bestMove a3
    const ocbFen = '2r2rk1/pp3ppp/1b2p3/3q4/2BQ4/8/PP3PPP/2R2RK1 w - - 0 20';
    const ocbRes = analyzeStrategicConcepts({
        fen: ocbFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        question: 'We have opposite-colored bishops — should I trade off all the rooks and queens?',
        bestMove: { pvSan: ['Qg4'], cp: 80 },
        flippedTurnTopMoves: [{ san: 'Qxd4', cp: -50 }]
    });
    assert.equal(ocbRes.primaryConcept.id, 'opposite_colored_bishops');

    // 2. IQP middlegame even when bestMove is a quiet rook move & flippedTurnTopMoves is supplied
    const iqpFen = 'r2q1rk1/pp2bppp/2n1pn2/8/3P4/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 13';
    const iqpRes = analyzeStrategicConcepts({
        fen: iqpFen,
        playerColor: 'b',
        eloBand: '1300-1600',
        question: 'How should I play against their isolated d4 pawn?',
        bestMove: { pvSan: ['Rc8'], cp: 20 },
        flippedTurnTopMoves: [{ san: 'd5', cp: 60 }]
    });
    assert.equal(iqpRes.primaryConcept.id, 'iqp_strategy');
    // Ordinary IQP middlegame must NOT falsely trigger bad_bishop_vs_good_knight
    assert.equal(iqpRes.concepts.some(c => c.id === 'bad_bishop_vs_good_knight'), false);

    // 3. Space advantage question must NOT be hijacked by prophylaxis
    const spaceFen = 'r1bq1rk1/pp2bppp/2p1pn2/3pP1B1/2PP1P2/2N2N2/PP4PP/R2Q1RK1 w - - 0 12';
    const spaceRes = analyzeStrategicConcepts({
        fen: spaceFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'I have a big space advantage — should I keep retreating or trade pieces?',
        bestMove: { pvSan: ['Rc1'], cp: 90 },
        flippedTurnTopMoves: [{ san: 'c5', cp: -10 }]
    });
    assert.equal(spaceRes.primaryConcept.id, 'space_advantage_avoid_trades');

    // 4. Genuine prophylaxis question ("why waste a tempo on a3?") STILL keeps plain_english_prophylaxis on top!
    const prophFen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const prophRes = analyzeStrategicConcepts({
        fen: prophFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'Why waste a tempo on a3 here?',
        bestMove: { pvSan: ['a3'], cp: 30 },
        flippedTurnTopMoves: [{ san: 'Nb4', cp: -20 }]
    });
    assert.equal(prophRes.primaryConcept.id, 'plain_english_prophylaxis');
});

test('v13: Discovered Check Tactic detects Ra6+ (Bc3->Kg7 winning Q) and Nb5+ (Bb2->Kg7 hitting Qc7)', () => {
    // 1. White Re6 moves to a6+ uncovering Bc3 check on Kg7 while attacking Black's undefended Queen on a5!
    const discRookFen = '6k1/5pkp/8/q7/8/2B5/5PPP/6K1 w - - 0 1';
    // Fix FEN: only one Black king (on g7) and White Rook on f6 blocking Bc3-g7!
    const ra6Fen = '8/5pkp/5R2/q7/8/2B5/5PPP/6K1 w - - 0 1';
    const res1 = analyzeStrategicConcepts({
        fen: ra6Fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'Do I still have a winning shot here?',
        bestMove: { pvSan: ['Ra6+', 'Kh7', 'Rxa5'], cp: 900 }
    });
    assertValidConcept(res1.primaryConcept);
    assert.equal(res1.primaryConcept.id, 'discovered_check_tactic');
    assert.equal(res1.primaryConcept.recommendedMove, 'Ra6+');
    assert.match(res1.primaryConcept.explanation, /discovered check/i);
    assert.match(res1.primaryConcept.explanation, /bishop on c3/i);
    assert.match(res1.primaryConcept.explanation, /queen on a5/i);

    // 2. White Nd4 moves to b5+ uncovering Bb2 check on Kg7 while attacking Black's Queen on c7!
    const nb5Fen = '5r2/2q2pkp/6p1/8/3N4/8/1B3PPP/4R1K1 w - - 0 1';
    const res2 = analyzeStrategicConcepts({
        fen: nb5Fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'Is there a tactical trick here?',
        bestMove: { pvSan: ['Nb5+', 'Kg8', 'Nxc7'], cp: 900 }
    });
    assertValidConcept(res2.primaryConcept);
    assert.equal(res2.primaryConcept.id, 'discovered_check_tactic');
    assert.equal(res2.primaryConcept.recommendedMove, 'Nb5+');
    assert.match(res2.primaryConcept.explanation, /discovered check/i);
    assert.match(res2.primaryConcept.explanation, /bishop on b2/i);
    assert.match(res2.primaryConcept.explanation, /queen on c7/i);
});

test('v13: Two-Rook Ladder Mate Rook Safety catches Rf3+ dropping Re4 to Kxe4 and teaches sliding to the far end', () => {
    // White rooks on e4 and f1, King on a1; Black lone king on e5 -> Rf3+?? allows Kxe4! Best: Ra4!
    const ladderFen = '8/8/8/4k3/4R3/8/8/K4R2 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen: ladderFen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'Can I keep pushing their king back with Rf3+?',
        bestMove: { pvSan: ['Ra4'], cp: 1000 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'ladder_mate_rook_safety');
    assert.equal(res.primaryConcept.recommendedMove, 'Ra4');
    assert.equal(res.primaryConcept.avoidMove, 'Rf3+');
    assert.match(res.primaryConcept.explanation, /Kxe4/);
    assert.match(res.primaryConcept.explanation, /diagonally/i);
    assert.match(res.primaryConcept.explanation, /Ra4/);
});

test('v13: Dark-Square Weaknesses Mate detects Q+B color-complex mating net (Qf6 + Bh6 -> Qg7#)', () => {
    // Black castled kingside with g6 dark-square holes and no dark-squared bishop; White Qd4 + Be3 -> Qf6 / Bh6 / Qg7#
    const darkSqFen = 'r4rk1/ppp2p1p/6p1/8/3Q4/4B3/PPP2PPP/R4RK1 w - - 0 18';
    const res = analyzeStrategicConcepts({
        fen: darkSqFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'How do I win this attack against their king?',
        bestMove: { pvSan: ['Qf6', 'Rfe8', 'Bh6', 'Re6', 'Qg7#'], mate: 3 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'dark_square_weaknesses_mate');
    assert.equal(res.primaryConcept.recommendedMove, 'Qf6');
    assert.match(res.primaryConcept.explanation, /dark-square holes/i);
    assert.match(res.primaryConcept.explanation, /Qf6.*Bh6.*Qg7#/);
});

test('v13: Natural-language Cheapest-Attacker-First & Trade Point Math work without explicit SANs', () => {
    // 1. "Should I take with my knight first?" resolves Nxd5 vs legal pawn capture cxd5
    const cheapFen = 'r1bqkbnr/ppp2ppp/4p3/3p4/2P5/2N5/PP1PPPPP/R1BQKBNR w KQkq - 0 4';
    const cheapRes = analyzeStrategicConcepts({
        fen: cheapFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Should I take with my knight first?',
        bestMove: { pvSan: ['cxd5', 'exd5'], cp: 40 }
    });
    assertValidConcept(cheapRes.primaryConcept);
    assert.equal(cheapRes.primaryConcept.id, 'cheapest_attacker_first');
    assert.equal(cheapRes.primaryConcept.recommendedMove, 'cxd5');
    assert.equal(cheapRes.primaryConcept.avoidMove, 'Nxd5');

    // 2. "Should I trade my queen for a rook and bishop?" without SAN
    const queenMathFen = '4r1k1/3b1ppp/8/8/4Q3/8/5PPP/4R1K1 w - - 0 1';
    const queenRes = analyzeStrategicConcepts({
        fen: queenMathFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Should I trade my queen for a rook and bishop?',
        bestMove: { pvSan: ['Qe3'], cp: 0 }
    });
    assert.equal(queenRes.primaryConcept.id, 'trade_point_math');
    assert.match(queenRes.primaryConcept.explanation, /queen \(9\)/i);
    assert.match(queenRes.primaryConcept.explanation, /8/);

    // 3. Optional-trade stopping: "bishop takes, pawn takes, rook takes..."
    const optTradeFen = 'r1bqkbnr/ppp2ppp/3p4/4p3/2B1P3/8/PPPP1PPP/RNBQR1K1 w kq - 0 5';
    // Put White bishop on c4 attacking f7? No, put White bishop on b2 or c3 attacking e5, Rook on e1 behind e4? Put open e-file: White Bc3 + Re1 attacking Black e5 defended by d6 pawn!
    const optFen = 'r1bqk1nr/ppp2ppp/3p4/4p3/8/2B5/PPPP1PPP/RN1QR1K1 w kq - 0 7';
    const optRes = analyzeStrategicConcepts({
        fen: optFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'If bishop takes, pawn takes, rook takes, do I come out ahead?',
        bestMove: { pvSan: ['d4'], cp: 20 }
    });
    assert.equal(optRes.primaryConcept.id, 'trade_point_math');
    assert.equal(optRes.primaryConcept.avoidMove, 'Bxe5');
    assert.match(optRes.primaryConcept.explanation, /optional|stop trading ahead/i);
});

// ===========================================================================
// 13. v15 Blind-Audit Systemic Fixes: Prophylaxis, Castling Myth, Knight Check,
//     Back-Rank, Lone-King Mates, Rule of Square, Philidor, Center Fork Trick,
//     Bishop Pair, Elo Jargon, Causal-Why & Game-Arc
// ===========================================================================

test('v15: Prophylaxis diagonal step-off says "steps off" (NEVER "blocks") and names quiet move + prevented threat', () => {
    // 1. Classic Rb1 defending b2 against Qxb2 and stepping off g7-a1 long diagonal
    const fen = 'r1b2rk1/pp2ppbp/1qn3p1/8/3NP3/2N1B3/PPP2PPP/R2QKB1R w KQ - 0 10';
    const proph = analyzeProphylaxis({
        fen,
        candidateSan: 'Rb1',
        flippedTurnTopMoves: [{ san: 'Qxb2', cp: -180 }],
        playerColor: 'w',
        eloBand: '1300-1600'
    });
    assert.ok(proph);
    assert.match(proph.explanation, /Rb1/);
    assert.match(proph.explanation, /Qxb2/);
    assert.match(proph.explanation, /steps off the g7-a1 long diagonal/i);
    assert.doesNotMatch(proph.explanation, /blocks? (?:the )?diagonal/i);

    // 2. Pure rook step-off off enemy bishop diagonal even without an immediate capture threat
    const pureStepOffFen = 'r4rk1/pp2ppbp/2np2p1/8/3NP3/2N1B3/PPP2PPP/R2Q1RK1 w - - 0 12';
    const proph2 = analyzeProphylaxis({
        fen: pureStepOffFen,
        candidateSan: 'Rb1',
        playerColor: 'w',
        eloBand: '1000-1300'
    });
    assert.ok(proph2, 'Expected diagonal_step_off prophylaxis for Rb1 stepping off Bg7-a1');
    assert.match(proph2.explanation, /Rb1/);
    assert.match(proph2.explanation, /steps off the g7-a1 long diagonal/i);
    assert.doesNotMatch(proph2.explanation, /blocks? (?:the )?diagonal/i);
});

test('v15: Castling Rules Myth Detector explains exact FIDE rule when rook is attacked', () => {
    // White has legal O-O-O while Black's bishop on g7 directly attacks White's a1 rook along g7-a1!
    const fen = '4k3/ppp2pbp/8/8/8/4B3/P1P2PPP/R3K2R w KQ - 0 12';
    const board = new Chess(fen);
    assert.ok(board.moves().includes('O-O-O'), 'Sanity check: O-O-O must be legal while a1 rook is attacked');

    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Can I still castle queenside even though my rook on a1 is under attack?',
        bestMove: { san: 'O-O-O', cp: 60 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'castling_rules_myth');
    assert.equal(res.primaryConcept.recommendedMove, 'O-O-O');
    assert.match(res.primaryConcept.explanation, /completely legal/i);
    assert.match(res.primaryConcept.explanation, /only.*king|king starts in check, passes through check, or lands in check/i);
    assert.match(res.primaryConcept.explanation, /attacked rook never blocks castling/i);
});

test('v15: Knight-Check Escape Filter with ZERO captures never confuses colors or suggests capturing', () => {
    // Black knight on f3 checks White king on e1; nothing can capture Nf3! Only king moves (Ke2, Kd1, Kf1) are legal!
    const fen = '4k3/8/8/8/8/5n2/PPPP3P/RNB1K2R w KQ - 0 1';
    const board = new Chess(fen);
    assert.equal(board.in_check(), true);
    const legal = board.moves({ verbose: true });
    assert.equal(legal.filter(m => m.to === 'f3').length, 0, 'Sanity check: zero legal captures on f3');

    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'How do I get out of this knight check?',
        bestMove: { san: 'Kf1', cp: -100 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'check_escape_filter');
    assert.match(res.primaryConcept.explanation, /Their knight on f3 is checking your king/i);
    assert.match(res.primaryConcept.explanation, /cannot block a knight check/i);
    assert.doesNotMatch(res.primaryConcept.explanation, /your knight/i);
    assert.doesNotMatch(res.primaryConcept.explanation, /\bcapture\b/i, 'Must NEVER suggest capturing when captures.length === 0');
    assert.match(res.primaryConcept.explanation, /Kf1/);
});

test('v15: Back-Rank Mate Threat Defense avoids "luft" for Elo 400, never lies about escape squares, and never fires in pawnless endgames', () => {
    // 1. White king trapped on g1 behind f2/g2/h2; Black Rd8 threatens Rd1#; h3 stops mate!
    const backRankFen = '3r2k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 30';
    const resLow = analyzeStrategicConcepts({
        fen: backRankFen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'What is the danger here and what should I play?',
        bestMove: { san: 'h3', cp: 10 }
    });
    assertValidConcept(resLow.primaryConcept);
    assert.equal(resLow.primaryConcept.id, 'back_rank_mate_threat');
    assert.equal(resLow.primaryConcept.recommendedMove, 'h3');
    assert.match(resLow.primaryConcept.explanation, /zero escape squares/i);
    assert.match(resLow.primaryConcept.explanation, /breathing room|escape square/i);
    assert.doesNotMatch(resLow.primaryConcept.explanation, /\bluft\b/i);
    assert.doesNotMatch(resLow.primaryConcept.habit, /\bluft\b/i);
    assert.doesNotMatch(resLow.primaryConcept.title, /\bluft\b/i);
    assert.doesNotMatch(resLow.primaryConcept.explanation, /clear escape/i);

    // 2. Pawnless K+R vs K endgame MUST NEVER trigger back_rank_mate_threat or mention luft
    const pawnlessFen = '6k1/8/6K1/8/8/8/8/R7 w - - 0 1';
    const resPawnless = analyzeStrategicConcepts({
        fen: pawnlessFen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Ra8#', mate: 1 }
    });
    assert.equal(resPawnless.concepts.some(c => c.id === 'back_rank_mate_threat'), false);
    for(const c of resPawnless.concepts) {
        assert.doesNotMatch(c.explanation, /\bluft\b/i);
    }
});

test('v15: Lone-King Endgames (K+2R ladder finish, K+R box/opposition, K+Q teamwork)', () => {
    // 1. K+2R vs Lone K mate-in-1 (Rh3# while Rg2 seals g-file, Black king on h5)
    const twoRookFen = '8/8/8/7k/8/8/6R1/K6R w - - 0 1';
    const twoRookRes = analyzeStrategicConcepts({
        fen: twoRookFen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'How do I checkmate with two rooks?',
        bestMove: { san: 'Rh3#', mate: 1 }
    });
    // Wait: h5 king can escape to h4/h6 unless Rg2 + Rh1 -> let's use exact edge mate: Black Kh8, White Ra7 (guards 7th rank) + Rb1 -> Rb8#!
    const exactLadderFen = '7k/R7/8/8/8/8/8/K1R5 w - - 0 1';
    const ladderRes = analyzeStrategicConcepts({
        fen: exactLadderFen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'How do I finish this two-rook checkmate?',
        bestMove: { san: 'Rc8#', mate: 1 }
    });
    void twoRookRes;
    assertValidConcept(ladderRes.primaryConcept);
    assert.equal(ladderRes.primaryConcept.id, 'two_rook_ladder_finish');
    assert.equal(ladderRes.primaryConcept.recommendedMove, 'Rc8#');
    assert.match(ladderRes.primaryConcept.explanation, /Rc8#/);
    assert.match(ladderRes.primaryConcept.explanation, /their king on h8/i);
    assert.doesNotMatch(ladderRes.primaryConcept.explanation, /\bqueen\b/i);
    assert.doesNotMatch(ladderRes.primaryConcept.explanation, /your king on h8/i);
    assert.match(ladderRes.primaryConcept.habit, /one rook guards.*other rook delivers checkmate/i);

    // 2. K+R vs Lone K (not mate-in-1: White Kg5, Ra7 vs Black Kg8 -> Kg6 takes direct opposition!)
    const krFen = '6k1/R7/8/6K1/8/8/8/8 w - - 0 1';
    const krRes = analyzeStrategicConcepts({
        fen: krFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'How do I checkmate with a king and rook?',
        bestMove: { san: 'Kg6', mate: 2 }
    });
    assertValidConcept(krRes.primaryConcept);
    assert.equal(krRes.primaryConcept.id, 'lone_king_kr_box_mate');
    assert.equal(krRes.primaryConcept.recommendedMove, 'Kg6');
    assert.match(krRes.primaryConcept.explanation, /box/i);
    assert.match(krRes.primaryConcept.explanation, /direct opposition/i);
    assert.doesNotMatch(krRes.primaryConcept.habit, /unguarded pieces|forks/i);

    // 3. K+Q vs Lone K (White Ka1, Qd2 vs Black Ke5 -> Qf3/Qd3 shrinking box; NEVER checkmate in 10 moves!)
    const kqFen = '8/8/8/4k3/8/8/3Q4/K7 w - - 0 1';
    const kqRes = analyzeStrategicConcepts({
        fen: kqFen,
        playerColor: 'w',
        eloBand: '0-600',
        question: 'How do I checkmate with my queen?',
        bestMove: { san: 'Qd3', mate: 10 }
    });
    assertValidConcept(kqRes.primaryConcept);
    assert.equal(kqRes.primaryConcept.id, 'lone_king_kq_teamwork_mate');
    assert.equal(kqRes.primaryConcept.recommendedMove, 'Qd3');
    assert.match(kqRes.primaryConcept.explanation, /knight's jump/i);
    assert.match(kqRes.primaryConcept.explanation, /teamwork|walk your king in/i);
    assert.doesNotMatch(kqRes.primaryConcept.explanation, /checkmate in 10/i);
});

test('v15: Rule of the Square suggests legal 1-square king step and explains the visual box', () => {
    // Black passed pawn on a5 (4 steps to a1); White king on f5 -> legal 1-square step Ke5 steps INSIDE the 4x4 box!
    const fen = '8/8/8/p4K2/8/8/8/7k w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Can my king catch their passed pawn?',
        bestMove: { san: 'Ke5', cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'rule_of_the_square');
    assert.equal(res.primaryConcept.recommendedMove, 'Ke5');
    // Verify recommendedMove is genuinely legal on the board
    const verifyBoard = new Chess(fen);
    assert.ok(verifyBoard.move(res.primaryConcept.recommendedMove), 'Recommended king step must be a legal 1-square move');
    assert.match(res.primaryConcept.explanation, /count 4 squares.*sideways.*box/i);

    // Also test king ALREADY inside the box stepping horizontally closer (White Ke5 -> Kd5 vs Black a5)
    const inBoxFen = '8/8/8/p3K3/8/8/8/7k w - - 0 1';
    const inBoxRes = analyzeStrategicConcepts({
        fen: inBoxFen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'Kd5', cp: 0 }
    });
    assert.equal(inBoxRes.primaryConcept.id, 'rule_of_the_square');
    assert.equal(inBoxRes.primaryConcept.recommendedMove, 'Kd5');
});

test('v15: Philidor 6th-rank defense explains cutoff + waiting for pawn push and NEVER says "claiming the open b-file" when rook is on b-file', () => {
    // Black king e8, rook b1 (ALREADY on b-file!); White king e5, pawn e4, rook h7 -> Black plays Rb6!
    const philFen = '4k3/7R/8/4K3/4P3/8/8/1r6 b - - 0 1';
    const res = analyzeStrategicConcepts({
        fen: philFen,
        playerColor: 'b',
        eloBand: '1300-1600',
        question: 'How do I defend this rook endgame?',
        bestMove: { san: 'Rb6', cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'philidor_defense');
    assert.equal(res.primaryConcept.recommendedMove, 'Rb6');
    assert.match(res.primaryConcept.explanation, /6th rank/i);
    assert.match(res.primaryConcept.explanation, /wait.*pawn pushes|drop.*behind.*checks/i);
    assert.doesNotMatch(res.primaryConcept.explanation, /claiming the open b-file/i);

    // Also verify causal-why.js describeVerifiedMoveReason NEVER says "claims the open b-file" for Rb6 from b1!
    const moveReason = describeVerifiedMoveReason(philFen, 'Rb6', 'b');
    assert.doesNotMatch(moveReason, /claims the open b-file/i);
    assert.match(moveReason, /6th rank|Philidor/i);
});

test('v15: Center Fork Trick detects ...Nxe4 -> Nxe4 -> ...d5 as temporary tactic, NOT a real sacrifice', () => {
    // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Nc3 -> Black plays 4...Nxe4!
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 5 4';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        eloBand: '1000-1300',
        askedMoveSan: 'Nxe4',
        question: 'Is Nxe4 a real sacrifice here?',
        bestMove: { san: 'Nxe4', cp: 15 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'center_fork_trick');
    assert.equal(res.primaryConcept.recommendedMove, 'Nxe4');
    assert.match(res.primaryConcept.explanation, /NOT a real piece sacrifice/i);
    assert.match(res.primaryConcept.explanation, /d5/);
    assert.match(res.primaryConcept.explanation, /forking/i);
    assert.equal(res.concepts.some(c => c.id === 'trade_point_math'), false, 'Must NOT misclassify Center Fork Trick as bad trade');
});

test('v15: Bishop Pair strategy & Good vs Bad Bishop guidance', () => {
    // 1. Neutralizing opponent's fianchettoed Bg7 with classic Qd2+Be3 -> Bh6!
    const bh6Fen = 'r1bq1rk1/ppp1ppbp/2np1np1/8/3PP3/2N1BP2/PPPQ2PP/R3KBNR w KQ - 0 7';
    const bh6Res = analyzeStrategicConcepts({
        fen: bh6Fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        question: 'How do I neutralize their strong bishop?',
        bestMove: { san: 'Bh6', cp: 50 }
    });
    assertValidConcept(bh6Res.primaryConcept);
    assert.equal(bh6Res.primaryConcept.id, 'bishop_pair_strategy');
    assert.equal(bh6Res.primaryConcept.recommendedMove, 'Bh6');
    assert.match(bh6Res.primaryConcept.explanation, /g7/);

    // 2. Good bishop vs bad bishop: warn NOT to trade White's good light-squared bishop for Black's bad light-squared bishop on d7!
    const goodBadFen = '4r1k1/1p1b1ppp/p3p3/3pP3/3P4/3B4/PP3PPP/3R2K1 w - - 0 20';
    // White has light-squared Bd3? Wait: d3 is dark, c2/e4/f5/a6 is light! Put White good light-squared bishop on b5 attacking Black's bad light-squared bishop on d7!
    const gbFen = '4r1k1/1p1b1ppp/p3p3/1B1pP3/3P4/8/PP3PPP/3R2K1 w - - 0 20';
    const gbRes = analyzeStrategicConcepts({
        fen: gbFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Bxd7',
        question: 'Should I trade bishops with Bxd7?',
        bestMove: { san: 'Rc1', cp: 140 }
    });
    assertValidConcept(gbRes.primaryConcept);
    assert.equal(gbRes.primaryConcept.id, 'good_vs_bad_bishop');
    assert.equal(gbRes.primaryConcept.avoidMove, 'Bxd7');
    assert.equal(gbRes.primaryConcept.recommendedMove, 'Rc1');
    assert.match(gbRes.primaryConcept.explanation, /Don't trade your active good bishop.*bad bishop on d7/i);
});

test('v15: Elo-band jargon sanitizer strips unexplained luft/prophylaxis/zwischenzug/outpost for 0-600', () => {
    const outpostFen = 'r2q1rk1/pp3ppp/3p1b2/4p3/2P1P3/2N5/PP3PPP/R2Q1RK1 w - - 0 15';
    const res = analyzeStrategicConcepts({
        fen: outpostFen,
        playerColor: 'w',
        eloBand: '0-600',
        bestMove: { san: 'Nd5', cp: 140 }
    });
    assertValidConcept(res.primaryConcept);
    assert.doesNotMatch(res.primaryConcept.explanation, /\boutpost\b/i);
    assert.doesNotMatch(res.primaryConcept.title, /\boutpost\b/i);
    assert.doesNotMatch(res.primaryConcept.habit, /\boutpost\b/i);
});

test('v15: causal-why.js never praises evalDrop >= 60 cp as solid/strong, suppresses routine null-move pawn pushes, and avoids raw PV dumps', async () => {
    // 1. classifyMoveVerdict: evalDrop >= 60 cp must NEVER return solid or strong
    assert.equal(classifyMoveVerdict({ deltaCp: -60, evalBeforeCp: 50, evalAfterCp: -10 }), 'inaccuracy');
    assert.equal(classifyMoveVerdict({ deltaCp: -75, evalBeforeCp: 250, evalAfterCp: 175 }), 'inaccuracy');
    assert.equal(classifyMoveVerdict({ deltaCp: -90, evalBeforeCp: 20, evalAfterCp: -70 }), 'inaccuracy');
    assert.notEqual(classifyMoveVerdict({ deltaCp: -65, evalBeforeCp: 200, evalAfterCp: 135 }), 'solid');
    assert.notEqual(classifyMoveVerdict({ deltaCp: -65, evalBeforeCp: 200, evalAfterCp: 135 }), 'strong');

    // 2. Null-move boilerplate suppressed when engine's null-move top move is a routine pawn push (b5)
    const quietFen = 'r1bq1rk1/1pp1bppp/p1np1n2/4p3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 9';
    const mockEngine = {
        async lines(fenStr) {
            if(fenStr.includes(' b ')) {
                return [{ move: 'b7b5', pv: ['b7b5', 'c4b5', 'a6b5'], depth: 10, score: { cp: 260, mate: null } }];
            }
            return [{ move: 'b2b3', pv: ['b2b3', 'b7b6'], depth: 10, score: { cp: 20, mate: null } }];
        }
    };
    const probe = await probeCausalTruth({
        fen: quietFen,
        playerColor: 'w',
        question: 'What is my general plan here?',
        engine: mockEngine,
        depth: 10
    });
    assert.equal(probe.nullMoveThreat?.isRealThreat, false, 'Routine pawn push b5 must NOT fire as a real null-move threat');
    assert.equal(probe.nullMoveThreat?.summary || '', '', 'Routine pawn push b5 must NOT emit null-move boilerplate summary');
    for(const f of probe.verifiedFacts) {
        assert.doesNotMatch(f, /If you ignore the threat/i);
    }
});

test('v15: game-arc.js never misclassifies ...h6 kicking Ng5 as a central pawn break and stays faithful to losing eval sign', () => {
    const playLine = (moves, evals) => {
        const board = new Chess();
        const out = [];
        let prev = 0;
        for(let i = 0; i < moves.length; i++) {
            const beforeFen = board.fen();
            const mv = board.move(moves[i]);
            assert.ok(mv, `Illegal move ${moves[i]}`);
            const ev = i < evals.length ? evals[i] : prev;
            out.push({
                ply: i + 1,
                beforeFen,
                fen: board.fen(),
                san: mv.san,
                uci: mv.from + mv.to + (mv.promotion || ''),
                evalCp: ev,
                prevEvalCp: prev,
                deltaCp: ev - prev
            });
            prev = ev;
        }
        return out;
    };

    // 1. Black plays ...h6 kicking Ng5 as top move -> must NOT be called a "central pawn break" or "pawn break"
    const kickLine = playLine(
        ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Nc3', 'Bc5', 'd3', 'd6', 'Ng5', 'h6'],
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -20, 40]
    );
    const kickArc = analyzeGameArc(kickLine, { playerColor: 'b' });
    assert.doesNotMatch(kickArc.debrief.summary, /pawn break/i);
    assert.doesNotMatch(kickArc.debrief.takeawayHabit, /pawn break/i);

    // 2. Losing game (-350 eval throughout): turning-point context must NEVER claim player was "in control" or "balanced"
    const losingLine = playLine(
        ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'O-O', 'd6', 'Re1', 'O-O'],
        [-350, -350, -350, -350, -350, -350, -350, -350, -350, -350, -350, -350]
    );
    losingLine[0].prevEvalCp = -350;
    losingLine[0].deltaCp = 0;
    const losingArc = analyzeGameArc(losingLine, { playerColor: 'w' });
    assert.doesNotMatch(losingArc.debrief.summary, /in control|kept the position balanced|on the back foot/i);
    assert.match(losingArc.debrief.summary, /pressure|resistance|defensive/i);
});

// ===========================================================================
// 14. Multi-Ply Causality, Phantom-Threat Guards,
//     New & Fixed Strategic Detectors, and Elo-Calibrated Socratic Micro-Hooks
// ===========================================================================

test('v16: explainCausalSequence synthesizes forced mate, double attack, trapped piece, zwischenzug, and optional-recapture math', () => {
    // 1. Forced mate payoff: Qg4+ -> Kh8 -> Bf6# (White Qf4 + Bh4 vs Black Kg8, Rf8, f7/h7!)
    const mate3Fen = '5rk1/5p1p/8/8/5Q1B/8/5PPP/6K1 w - - 0 1';
    const m3Board = new Chess(mate3Fen);
    assert.ok(m3Board.move('Qg4+'));
    assert.ok(m3Board.move('Kh8'));
    assert.ok(m3Board.move('Bf6#'));
    const mateSeq = explainCausalSequence(mate3Fen, ['Qg4+', 'Kh8', 'Bf6#'], 'w');
    assert.ok(mateSeq);
    assert.equal(mateSeq.kind, 'forced_mate');
    assert.equal(mateSeq.isForcedMate, true);
    assert.match(mateSeq.summary, /Qg4\+.*Kh8.*Bf6#.*checkmate/i);

    // 2. Double attack / fork payoff: Blackburne Shilling Nxe5 -> Qg5 hitting BOTH Ne5 AND g2 pawn (threatening Qxg2 + Rh1)!
    const bsBoard = new Chess();
    for(const s of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4']) bsBoard.move(s);
    const daSeq = explainCausalSequence(bsBoard.fen(), ['Nxe5', 'Qg5'], 'w');
    assert.ok(daSeq);
    assert.equal(daSeq.kind, 'double_attack');
    assert.match(daSeq.summary, /Qg5/);
    assert.match(daSeq.summary, /knight on e5/i);
    assert.match(daSeq.summary, /g2 pawn/i);
    assert.match(daSeq.summary, /Qxg2.*rook on h1/i);

    // 3. Trapped piece payoff: Bxb2 -> Nc3 trapping the bishop on b2 (a3 defended by Ra1, c1 by Q/R, c3 by B/d2, Bxa1 -> Qxa1)!
    const trapFen = 'rnbqk2r/pppp1p2/7p/4b1P1/2P5/P7/1P1BPPP1/RN1QKB1R b KQkq - 0 9';
    const trapSeq = explainCausalSequence(trapFen, ['Bxb2', 'Nc3'], 'b');
    assert.ok(trapSeq);
    assert.equal(trapSeq.kind, 'trapped_piece');
    assert.equal(trapSeq.trappedPiece?.square, 'b2');
    assert.match(trapSeq.summary, /Nc3.*traps.*bishop on b2/i);
    assert.match(trapSeq.summary, /Bxa1.*Qxa1/i);

    // 4. Zwischenzug / in-between check payoff: Bxh7+ -> Kxh7 -> Rxd4
    const zwFen = 'r4rk1/ppp2ppp/2n5/8/3q4/3B4/PPP2PPP/R2R2K1 w - - 0 12';
    const zwSeqAdv = explainCausalSequence(zwFen, ['Bxh7+', 'Kxh7', 'Rxd4'], 'w', { eloBand: '1300-1600' });
    assert.ok(zwSeqAdv);
    assert.equal(zwSeqAdv.kind, 'zwischenzug');
    assert.match(zwSeqAdv.summary, /zwischenzug/i);
    assert.match(zwSeqAdv.summary, /Bxh7\+.*Kxh7.*Rxd4.*queen on d4/i);
    const zwSeqBeg = explainCausalSequence(zwFen, ['Bxh7+', 'Kxh7', 'Rxd4'], 'w', { eloBand: '0-600' });
    assert.equal(zwSeqBeg.kind, 'zwischenzug');
    assert.doesNotMatch(zwSeqBeg.summary, /zwischenzug/i);
    assert.match(zwSeqBeg.summary, /in-between check/i);

    // 5. Optional recapture ("Grocery Store Rule"): Bxa6 -> bxa6 -> Rxa6 where Black is NOT forced to recapture Qxa6!
    const optCapFen = '2rq1rk1/1p3ppp/b7/8/8/3B4/5PPP/R4RK1 w - - 0 20';
    const optSeq = explainCausalSequence(optCapFen, ['Bxa6', 'bxa6', 'Rxa6'], 'w');
    assert.ok(optSeq);
    assert.equal(optSeq.kind, 'optional_recapture');
    assert.equal(optSeq.pointsWon, 4); // bishop (3) + pawn (1)
    assert.equal(optSeq.pointsLost, 3); // bishop (3)
    assert.equal(optSeq.opponentForcedToRecapture, false);
    assert.match(optSeq.summary, /NOT forced/i);
});

test('v16: causal-why never calls deltaCp <= -60 a tactical sacrifice and eliminates phantom threats (Bb2->e5, Kg8->g7, Qh5->Qxh7#)', async () => {
    // 1. Never call an inaccurate/losing move (deltaCp <= -60) a "strong tactical sacrifice" (e.g. Qxd4 vs Bxh7+!)
    const fl21Fen = 'r4rk1/ppp2ppp/2n5/8/3q4/5N2/PPB2PPP/R2Q1RK1 w - - 0 12';
    const mockZwEngine = {
        async lines(fenStr) {
            if(fenStr.includes(' w ')) {
                return [
                    { move: 'c2h7', pv: ['c2h7', 'g8h7', 'd1d4'], depth: 12, score: { cp: 550, mate: null } },
                    { move: 'd1d4', pv: ['d1d4', 'c6d4'], depth: 12, score: { cp: 200, mate: null } }
                ];
            }
            // After Qxd4, Black replies Nxd4
            return [{ move: 'c6d4', pv: ['c6d4', 'f3d4'], depth: 12, score: { cp: -200, mate: null } }];
        }
    };
    const fl21Probe = await probeCausalTruth({
        fen: fl21Fen,
        playerColor: 'w',
        question: 'Should I play Qxd4 here?',
        engine: mockZwEngine,
        depth: 12
    });
    assert.equal(fl21Probe.counterfactual?.isTacticalSacrifice, false);
    assert.doesNotMatch(fl21Probe.counterfactual?.comparisonSummary || '', /strong tactical sacrifice/i);

    // 2. evaluateAttackedSquare: Bb2 defending e5 against Nxe5 -> defenders >= attackers, lacksDefenders === false!
    const bb2DefFen = 'r2q1rk1/ppp2ppp/2n2n2/4p3/4P3/1P3N2/PBP2PPP/RN1Q1RK1 w - - 0 9';
    // Put White knight on e5 defended by Bb2 and attacked by Black Nc6!
    const e5DefFen = 'r2q1rk1/ppp2ppp/2n5/4N3/8/1P6/PBP2PPP/RN1Q1RK1 b - - 0 10';
    const e5Eval = evaluateAttackedSquare(e5DefFen, 'e5', 'w');
    assert.ok(e5Eval.realDefenders.includes('b2'));
    assert.equal(e5Eval.isAdequatelyDefended, true);
    assert.equal(e5Eval.lacksDefenders, false);

    // 3. evaluateAttackedSquare: Kg8 defending g7 -> NEVER "no real defenders" / isUndefended === false!
    const g7DefFen = 'r4rk1/ppp2ppp/8/8/8/1B6/PPP2PPP/R4RK1 w - - 0 15';
    const g7Eval = evaluateAttackedSquare(g7DefFen, 'g7', 'b');
    assert.ok(g7Eval.realDefenders.includes('g8'));
    assert.equal(g7Eval.isUndefended, false);

    // 4. Mate battery (Qh5 + Bd3 -> Qxh7#) must NEVER be mislabeled as a "pin on h7"!
    const mateBatFen = 'r1bq1rk1/ppp2ppp/2n5/3p3Q/8/3B4/PPP2PPP/RNB2RK1 w - - 0 10';
    const batProbe = await probeCausalTruth({
        fen: mateBatFen,
        playerColor: 'w',
        question: 'What is my threat here?',
        depth: 8
    });
    assert.equal(batProbe.playerMateIn1San, 'Qxh7#');
    for(const f of batProbe.verifiedFacts) {
        assert.doesNotMatch(f, /pawn on h7 is pinned/i);
    }
    const qh5Reason = describeVerifiedMoveReason('r1bq1rk1/ppp2ppp/2n5/3p4/8/3B4/PPP2PPP/RNBQ1RK1 w - - 0 9', 'Qh5', 'w');
    assert.match(qh5Reason, /Qxh7#|checkmate/i);
});

test('v16: development_lead_open_center NEVER calls a castled king on g8/g1/c8/c1 uncastled', () => {
    // Black king is CASTLED on g8; White is ahead in development (e4, Nf3, Nc3, Bc4, O-O, Re1) and plays d4!
    const fen = 'rnbq1rk1/pppp1ppp/8/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQR1K1 w - - 0 7';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'd4', cp: 110 }
    });
    assert.equal(res.imbalances.kingSafety.oppCastled, true);
    assert.equal(res.imbalances.kingSafety.oppUncastledCenter, false);
    const devConcept = res.concepts.find(c => c.id === 'development_lead_open_center');
    assert.ok(devConcept, 'Expected development_lead_open_center to fire on development lead >= 2');
    assert.doesNotMatch(devConcept.explanation, /uncastled|before they can castle|sits in the center/i);
    assert.match(devConcept.explanation, /lead in development/i);
});

test('v16: Scholar\'s Mate battery explains Nf6 blocks f-file (NEVER escape square) and Nc6 guards e5 before g6', () => {
    // 1. Qf3 + Bc4 eyeing f7: Nf6 blocks the f-file against Qxf7# (never claims Nf6 gives an escape square!)
    const qf3Fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const resNf6 = analyzeStrategicConcepts({
        fen: qf3Fen,
        playerColor: 'b',
        eloBand: '0-600',
        bestMove: { san: 'Nf6', cp: 0 }
    });
    assertValidConcept(resNf6.primaryConcept);
    assert.equal(resNf6.primaryConcept.id, 'scholars_mate_defense');
    assert.equal(resNf6.primaryConcept.recommendedMove, 'Nf6');
    assert.match(resNf6.primaryConcept.explanation, /blocks? the f-file/i);
    assert.match(resNf6.primaryConcept.explanation, /Qxf7#/);
    assert.doesNotMatch(resNf6.primaryConcept.explanation, /escape square/i);

    // 2. Qh5 before Bc4: Nc6 guards e5 against Qxe5+ before g6!
    const qh5Fen = 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2';
    const resNc6 = analyzeStrategicConcepts({
        fen: qh5Fen,
        playerColor: 'b',
        eloBand: '0-600',
        askedMoveSan: 'g6',
        bestMove: { san: 'Nc6', cp: 10 }
    });
    assert.equal(resNc6.primaryConcept.id, 'scholars_mate_defense');
    assert.match(resNc6.primaryConcept.explanation, /Nc6.*guard e5.*Qxe5\+.*before.*g6/i);
});

test('v16: Philidor Defense, Lucena Bridge (no 7th-rank check mislabel), and Q vs 7th-rank c/f Pawn coverage', () => {
    // 1. Philidor: Black rook on back rank a8 while White king advancing & e5 pawn -> recommends Ra6!
    const philBackRankFen = 'r3k3/7R/8/4P3/4K3/8/8/8 b - - 0 1';
    const philRes1 = analyzeStrategicConcepts({
        fen: philBackRankFen,
        playerColor: 'b',
        eloBand: '1300-1600',
        question: 'How do I defend this rook endgame?'
    });
    assert.equal(philRes1.primaryConcept.id, 'philidor_defense');
    assert.equal(philRes1.primaryConcept.recommendedMove, 'Ra6');
    assert.match(philRes1.primaryConcept.explanation, /6th rank/i);

    // 2. Philidor: Black rook ALREADY on 6th rank (Rb6) with king wait move Kd8
    const philOn6thFen = '4k3/7R/1r6/4P3/4K3/8/8/8 b - - 0 1';
    const philRes2 = analyzeStrategicConcepts({
        fen: philOn6thFen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Kd8', cp: 0 }
    });
    assert.equal(philRes2.primaryConcept.id, 'philidor_defense');
    assert.match(philRes2.primaryConcept.explanation, /already cuts their king off/i);

    // 3. Lucena: Enemy king cut off by 1 file (Kf7 vs e7 pawn), Rc2+ pushes king off -> NOT labeled "invading 7th rank"!
    const lucenaPushFen = '4K3/4Pk2/8/8/8/8/2R5/r7 w - - 0 1';
    // Put White rook on f1 checking? No, put White rook on c1 -> Rf1+? Let's put White Ke8, e7, Rc1; Black Kf7, Ra2 -> Rc2? Wait: Rf1+ pushes Kf7 off! Or White Kd8, d7, Rc1; Black Kc6? Let's test Black Lucena with Rc2+ or White Lucena with Rf4 / Rc2+!
    const lucenaCheckFen = '4K3/4P1k1/8/8/8/8/r7/5R2 w - - 0 1';
    const lucRes = analyzeStrategicConcepts({
        fen: lucenaCheckFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Rf4', cp: 500 }
    });
    assert.equal(lucRes.primaryConcept.id, 'lucena_bridge');
    assert.equal(lucRes.primaryConcept.recommendedMove, 'Rf4');
    assert.match(lucRes.primaryConcept.explanation, /4th rank/i);
    assert.doesNotMatch(describeVerifiedMoveReason('4K3/4P1k1/8/8/8/8/8/2r2R2 b - - 0 1', 'Rc2', 'b'), /invades the 7th rank/i);

    // 4. Queen vs 7th-rank f-pawn for White (Kh8! Qxf7 = stalemate) even without bestMove passed!
    const qVs7WhiteFen = '6K1/5P2/8/4k3/8/6q1/8/8 w - - 0 1';
    const q7Res = analyzeStrategicConcepts({
        fen: qVs7WhiteFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Kf8'
    });
    assert.equal(q7Res.primaryConcept.id, 'queen_vs_7th_rank_cf_pawn');
    assert.equal(q7Res.primaryConcept.recommendedMove, 'Kh8');
    assert.equal(q7Res.primaryConcept.avoidMove, 'Kf8');
    assert.match(q7Res.primaryConcept.explanation, /Kh8/);
    assert.match(q7Res.primaryConcept.explanation, /Qxf7.*stalemate/i);
});

test('v16: Upgraded Zwischenzug (3-ply check), Queen vs Two Minors (9 vs 6), and Bad Trade Active vs Asleep', () => {
    // 1. Zwischenzug: Bxd7+ -> Qxd7 -> cxd4 (Priority 96)
    const zwCheckFen = 'r2qk2r/pppb1ppp/5n2/1B6/3n4/2P2N2/PP3PPP/R2Q1RK1 w kq - 0 12';
    const zwCheckRes = analyzeStrategicConcepts({
        fen: zwCheckFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'cxd4',
        askedMoveEval: { san: 'cxd4', deltaCp: -180 },
        bestMove: { san: 'Bxd7+', cp: 320 }
    });
    assertValidConcept(zwCheckRes.primaryConcept);
    assert.equal(zwCheckRes.primaryConcept.id, 'zwischenzug_in_between');
    assert.equal(zwCheckRes.primaryConcept.priority, 96);
    assert.equal(zwCheckRes.primaryConcept.recommendedMove, 'Bxd7+');
    assert.equal(zwCheckRes.primaryConcept.avoidMove, 'cxd4');
    assert.match(zwCheckRes.primaryConcept.explanation, /[NQK]xd7.*cxd4/i);

    // 2. Queen vs Two Minors Trade Math (9 vs 6)
    const qTwoMinorsFen = 'r4rk1/ppp2ppp/2n2n2/8/4Q3/8/PPP2PPP/R4RK1 w - - 0 15';
    const q2Res = analyzeStrategicConcepts({
        fen: qTwoMinorsFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Should I trade my queen for a bishop and knight here?',
        bestMove: { san: 'Rfe1', cp: 30 }
    });
    assertValidConcept(q2Res.primaryConcept);
    assert.equal(q2Res.primaryConcept.id, 'queen_vs_two_pieces_trade_math');
    assert.match(q2Res.primaryConcept.explanation, /9 vs 6/i);
    assert.equal(q2Res.primaryConcept.recommendedMove, 'Rfe1');

    // 3. Bad Trade: Active Centralized Piece vs Asleep Undeveloped Enemy Piece (White active Bf5 vs asleep Bc8!)
    const actFen = 'rnbq1rk1/pp2bppp/2p2n2/3p1B2/3P4/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 9';
    const actRes = analyzeStrategicConcepts({
        fen: actFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Bxc8',
        askedMoveEval: { san: 'Bxc8', deltaCp: -85 },
        bestMove: { san: 'Re1', cp: 45 }
    });
    assertValidConcept(actRes.primaryConcept);
    assert.equal(actRes.primaryConcept.id, 'bad_trade_active_vs_asleep');
    assert.equal(actRes.primaryConcept.avoidMove, 'Bxc8');
    assert.equal(actRes.primaryConcept.recommendedMove, 'Re1');
    assert.match(actRes.primaryConcept.explanation, /active.*bishop on f5.*asleep.*bishop on c8/i);
    assert.match(actRes.primaryConcept.explanation, /activity beats/i);
});

test('v16: Castling Into Pawn Storm, Fear of Ghosts, Wrong Side of Board, Castling Rules Myth (non-top castle), Check Escape No-Tangent & Socratic Micro-Hook', () => {
    // 1. Castling Into a Ready-Made Pawn Storm (O-O-O vs O-O when Black already has a5/b5 + Qa6/Rb8!)
    const stormFen = '1r3rk1/2p2ppp/q1np1n2/pp2p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQ - 0 11';
    const stormRes = analyzeStrategicConcepts({
        fen: stormFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'O-O-O',
        askedMoveEval: { san: 'O-O-O', deltaCp: -110 },
        question: 'Should I castle queenside (O-O-O) or kingside (O-O)?',
        bestMove: { san: 'O-O', cp: 40 }
    });
    assertValidConcept(stormRes.primaryConcept);
    assert.equal(stormRes.primaryConcept.id, 'castling_into_pawn_storm');
    assert.equal(stormRes.primaryConcept.recommendedMove, 'O-O');
    assert.equal(stormRes.primaryConcept.avoidMove, 'O-O-O');
    assert.match(stormRes.primaryConcept.explanation, /pawn storm/i);

    // 2. Fear of Ghosts: retreating unattacked active centralized Qd4 -> Qd1 drops >= 40 cp
    const ghostFen = 'r1b2rk1/pp1nbppp/4pn2/8/3Q4/2N2N2/PP2BPPP/R1B2RK1 w - - 0 12';
    const ghostRes = analyzeStrategicConcepts({
        fen: ghostFen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Qd1',
        askedMoveEval: { san: 'Qd1', deltaCp: -65 },
        question: 'Should I retreat my queen with Qd1 before they attack me?',
        bestMove: { san: 'Rd1', cp: 35 }
    });
    assertValidConcept(ghostRes.primaryConcept);
    assert.equal(ghostRes.primaryConcept.id, 'fear_of_ghosts_active_piece');
    assert.equal(ghostRes.primaryConcept.avoidMove, 'Qd1');
    assert.equal(ghostRes.primaryConcept.recommendedMove, 'Rd1');
    assert.match(ghostRes.primaryConcept.explanation, /imaginary ghosts/i);

    // 3. Wrong Side of Board Pawn Chain (White e4-d5 points queenside, user proposes Ne2 for kingside attack!)
    const chainFen = 'r1bq1rk1/pp1n1ppp/3p1n2/2pPp3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const chainRes = analyzeStrategicConcepts({
        fen: chainFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Ne1',
        askedMoveEval: { san: 'Ne1', deltaCp: -55 },
        question: 'Should I play Ne1 to start a kingside attack?',
        bestMove: { san: 'a3', cp: 45 }
    });
    // Wait: let's test Ne2 from Nc3 (c3->e2 -> Ne2!) which is legal when e2 is empty!
    const chainNe2Fen = 'r1bq1rk1/pp1n1ppp/3p1n2/2pPp3/2P1P3/2N2N2/PP3PPP/R1BQ1RK1 w - - 0 10';
    const chainNe2Res = analyzeStrategicConcepts({
        fen: chainNe2Fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Ne2',
        askedMoveEval: { san: 'Ne2', deltaCp: -55 },
        question: 'Should I play Ne2 to launch a kingside attack?',
        bestMove: { san: 'b4', cp: 55 }
    });
    void chainRes;
    assertValidConcept(chainNe2Res.primaryConcept);
    assert.equal(chainNe2Res.primaryConcept.id, 'wrong_side_of_board_pawn_chain');
    assert.equal(chainNe2Res.primaryConcept.recommendedMove, 'b4');
    assert.equal(chainNe2Res.primaryConcept.avoidMove, 'Ne2');
    assert.match(chainNe2Res.primaryConcept.explanation, /pawn chain points/i);
    assert.match(chainNe2Res.primaryConcept.explanation, /queenside/i);

    // 4. Castling Rules Myth fires EVEN WHEN Stockfish's #1 move is NOT castling!
    const mythFen = '4k3/ppp2pbp/8/8/8/4B3/P1P2PPP/R3K2R w KQ - 0 12';
    const mythRes = analyzeStrategicConcepts({
        fen: mythFen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'Can I still castle queenside when my a1 rook is attacked?',
        bestMove: { san: 'Rb1', cp: 80 }
    });
    assert.equal(mythRes.primaryConcept.id, 'castling_rules_myth');
    assert.match(mythRes.primaryConcept.explanation, /O-O-O.*completely legal/i);

    // 5. Check-Escape Filter No-Tangent Guard: Queen check Qh4+ MUST NEVER mention knight check in explanation OR habit!
    const qCheckFen = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5P2/PPPP2PP/RNBQKBNR w KQkq - 1 3';
    const qCheckRes = analyzeStrategicConcepts({
        fen: qCheckFen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'Ke2',
        bestMove: { san: 'g3', cp: 100 }
    });
    assert.equal(qCheckRes.primaryConcept.id, 'check_escape_filter');
    assert.doesNotMatch(qCheckRes.primaryConcept.explanation, /knight/i);
    assert.doesNotMatch(qCheckRes.primaryConcept.habit, /knight/i);

    // 6. Opening Pawn-Chain Plan: c3 reinforcing d4 against c5 -> cxd4 cxd4!
    const c3PlanFen = 'rnbqkbnr/pp2pppp/8/2pp4/3P1B2/8/PPP1PPPP/RN1QKBNR w KQkq - 0 4';
    const c3PlanRes = analyzeStrategicConcepts({
        fen: c3PlanFen,
        playerColor: 'w',
        eloBand: '600-1000',
        bestMove: { san: 'c3', cp: 25 }
    });
    assert.equal(c3PlanRes.primaryConcept.id, 'opening_central_support');
    assert.ok(c3PlanRes.primaryConcept.motifs.includes('opening_pawn_chain_plan'));
    assert.match(c3PlanRes.primaryConcept.explanation, /cxd4.*cxd4/i);

    // 7. Crisp Socratic Micro-Hook: present on normal coaching turns, suppressed in 9-second time scrambles and mate-in-1!
    assert.ok(ghostRes.primaryConcept.socraticCue.length > 15, 'Expected crisp 1-line socraticCue on normal concept');
    const scrambleRes = analyzeStrategicConcepts({
        fen: ghostFen,
        playerColor: 'w',
        eloBand: '600-1000',
        askedMoveSan: 'Qd1',
        askedMoveEval: { san: 'Qd1', deltaCp: -65 },
        question: 'I have 9 seconds left, should I retreat Qd1?',
        timeLeftSec: 9,
        bestMove: { san: 'Rd1', cp: 35 }
    });
    assert.equal(scrambleRes.primaryConcept.socraticCue, '', 'Socratic micro-hook MUST be suppressed during 9-second time scrambles');
});

// ===========================================================================
// 15. v17 Complete 0-2000 Elo Upgrades: 13 Detectors/Fixes + Square Color Math + Latency
// ===========================================================================

test('v17: 1. castling_rules_myth (Priority 104) beats plain_english_prophylaxis when rook is attacked', () => {
    // Black Bb7 directly attacks White's h1 rook along b7-h1; O-O is 100% legal even though bestMove is Rg1!
    const fen = 'r2qk2r/pb3ppp/4pn2/8/8/2N5/PPPB1P1P/R2QK2R w KQkq - 0 10';
    const board = new Chess(fen);
    assert.ok(board.moves().includes('O-O'), 'Sanity check: O-O must be legal');

    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'w',
        eloBand: '600-1000',
        question: 'My rook is attacked, can I still castle?',
        bestMove: { san: 'Rg1', cp: 40 },
        flippedTurnTopMoves: [{ san: 'Bxh1', cp: -500 }]
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'castling_rules_myth');
    assert.ok(res.primaryConcept.priority >= 104, `Expected priority >= 104, got ${res.primaryConcept.priority}`);
    assert.match(res.primaryConcept.explanation, /Yes.*castling with O-O.*100%.*legal/i);
    assert.match(res.primaryConcept.explanation, /only your king cannot start in check, pass through check, or land in check/i);
    assert.match(res.primaryConcept.explanation, /attacked rook never blocks castling/i);
});

test('v17: 2. pawn_push_permanent_hole NEVER condemns sound Carlsbad minority attack b4', () => {
    const carlsbadFen = 'r2q1rk1/pp2bppp/2p1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 14';

    // 1. b4 is Stockfish's #1 move -> minority_attack wins, pawn_push_permanent_hole MUST NOT fire!
    const top1Res = analyzeStrategicConcepts({
        fen: carlsbadFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'b4',
        bestMove: { san: 'b4', cp: 45 }
    });
    assert.equal(top1Res.primaryConcept.id, 'minority_attack');
    assert.equal(top1Res.concepts.some(c => c.id === 'pawn_push_permanent_hole'), false);

    // 2. b4 is Stockfish's #2 move (deltaCp = -15 > -45) -> pawn_push_permanent_hole MUST NOT fire!
    const top2Res = analyzeStrategicConcepts({
        fen: carlsbadFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'b4',
        askedMoveEval: { san: 'b4', deltaCp: -15 },
        bestMove: { san: 'Rb1', cp: 50 },
        topMoves: [{ san: 'Rb1', cp: 50 }, { san: 'b4', cp: 35 }]
    });
    assert.equal(top2Res.concepts.some(c => c.id === 'pawn_push_permanent_hole'), false);

    // 3. When Stockfish DOES reject b4 (deltaCp <= -45), pawn_push_permanent_hole fires cleanly!
    const badHoleFen = 'r2q1rk1/pp3ppp/2n1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 14';
    const badRes = analyzeStrategicConcepts({
        fen: badHoleFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'b4',
        askedMoveEval: { san: 'b4', deltaCp: -90 },
        bestMove: { san: 'Bd2', cp: 30 }
    });
    assert.equal(badRes.concepts.some(c => c.id === 'pawn_push_permanent_hole'), true);
});

test('v17: 3. attacked_piece_rescue_plan (Priority 92) explains safe retreat + purpose without prophylaxis hijack', () => {
    // 1. Qh5 attacked by g6 pawn -> Qd1 lining up behind doubled rooks Rd2/Rd3 on d-file!
    const qd1Fen = '2r2rk1/pp3p1p/4p1p1/7Q/8/3R4/PP1R1PPP/6K1 w - - 0 22';
    const res1 = analyzeStrategicConcepts({
        fen: qd1Fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        question: 'My queen on h5 is attacked, where should I retreat?',
        bestMove: { san: 'Qd1', cp: 60 },
        flippedTurnTopMoves: [{ san: 'gxh5', cp: -900 }]
    });
    assertValidConcept(res1.primaryConcept);
    assert.equal(res1.primaryConcept.id, 'attacked_piece_rescue_plan');
    assert.equal(res1.primaryConcept.recommendedMove, 'Qd1');
    assert.match(res1.primaryConcept.explanation, /queen on h5 is under fire from their pawn on g6/i);
    assert.match(res1.primaryConcept.explanation, /Qd1/);
    assert.match(res1.primaryConcept.explanation, /behind.*rook|d-file/i);
    assert.equal(res1.concepts.some(c => c.id === 'plain_english_prophylaxis'), false, 'Prophylaxis must NEVER hijack attacked-queen retreat');

    // 2. Qd5 attacked by Nc3 -> Qa5 keeping active pressure (pinning Nc3 to Ke1!)
    const qa5Fen = 'r1b1kbnr/ppp2ppp/4p3/3q4/3P4/2N5/PPP2PPP/R1BQKBNR b KQkq - 0 5';
    const res2 = analyzeStrategicConcepts({
        fen: qa5Fen,
        playerColor: 'b',
        eloBand: '1000-1300',
        question: 'Where should I move my attacked queen?',
        bestMove: { san: 'Qa5', cp: 0 }
    });
    assertValidConcept(res2.primaryConcept);
    assert.equal(res2.primaryConcept.id, 'attacked_piece_rescue_plan');
    assert.equal(res2.primaryConcept.recommendedMove, 'Qa5');
    assert.match(res2.primaryConcept.explanation, /queen on d5.*knight on c3/i);
    assert.match(res2.primaryConcept.explanation, /Qa5/);
});

test('v17: 4. removing_defender_deflection_attraction detects Attraction Sacrifice, Removing the Defender & Deflection', () => {
    // 1. Attraction Sacrifice: f8 is empty so Qh7+ allows Kf8! Rh8+! forces Kxh8 (only legal move!), then Qh7# checkmate!
    const attractFen = 'r2r2k1/ppp2pp1/8/6N1/8/3Q4/PPP2PP1/5K1R w - - 0 20';
    const b1 = new Chess(attractFen);
    assert.ok(b1.move('Rh8+'));
    assert.deepEqual(b1.moves(), ['Kxh8'], 'Sanity check: Kxh8 must be the only legal move');
    assert.ok(b1.move('Kxh8'));
    assert.ok(b1.move('Qh7#'));

    const resAttract = analyzeStrategicConcepts({
        fen: attractFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        question: 'Is there a winning tactic here?',
        bestMove: { san: 'Rh8+', pvSan: ['Rh8+', 'Kxh8', 'Qh7#'], mate: 2 }
    });
    assertValidConcept(resAttract.primaryConcept);
    assert.equal(resAttract.primaryConcept.id, 'removing_defender_deflection_attraction');
    assert.equal(resAttract.primaryConcept.recommendedMove, 'Rh8+');
    assert.match(resAttract.primaryConcept.explanation, /Attraction sacrifice/i);
    assert.match(resAttract.primaryConcept.explanation, /Rh8\+/);
    assert.match(resAttract.primaryConcept.explanation, /forces Kxh8.*no other legal square/i);
    assert.match(resAttract.primaryConcept.explanation, /Qh7#/);

    // 2. Removing the Defender: g5! kicking Nf6 guarding h7 against Qxh7# (open Bd3-h7 diagonal + Qh3-h7 file!)
    const remDefFen = 'r1bq1rk1/ppp2ppp/2np1n2/8/3P2P1/3B1P1Q/PPP4P/RNB2RK1 w - - 0 12';
    const resRem = analyzeStrategicConcepts({
        fen: remDefFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'g5', pvSan: ['g5', 'Nd7', 'Qxh7#'], cp: 650 }
    });
    assertValidConcept(resRem.primaryConcept);
    assert.equal(resRem.primaryConcept.id, 'removing_defender_deflection_attraction');
    assert.equal(resRem.primaryConcept.recommendedMove, 'g5');
    assert.match(resRem.primaryConcept.explanation, /Removing the defender/i);
    assert.match(resRem.primaryConcept.explanation, /knight on f6/i);
    assert.match(resRem.primaryConcept.explanation, /Qxh7#/);
    assert.match(resRem.primaryConcept.explanation, /gxf6/);

    // 3. Deflection / Overloaded Defender: Qc7 hitting Qd7 (guarding e8) + Ra5; Qxc7 allows Rxe8#!
    const deflFen = '4r1k1/3q1ppp/8/r7/8/2Q5/5PPP/4R1K1 w - - 0 25';
    const resDefl = analyzeStrategicConcepts({
        fen: deflFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Qc7', pvSan: ['Qc7', 'Qb5', 'Rxe8+'], cp: 520 }
    });
    assertValidConcept(resDefl.primaryConcept);
    assert.equal(resDefl.primaryConcept.id, 'removing_defender_deflection_attraction');
    assert.equal(resDefl.primaryConcept.recommendedMove, 'Qc7');
    assert.match(resDefl.primaryConcept.explanation, /Deflection/i);
    assert.match(resDefl.primaryConcept.explanation, /queen on d7/i);
    assert.match(resDefl.primaryConcept.explanation, /rook on a5/i);
    assert.match(resDefl.primaryConcept.explanation, /Qxc7.*Rxe8#/i);
});

test('v17: 5. opening_tempo_punishment (Priority 88) detects Vienna e5 kicking Nf6 back to g8', () => {
    // 1. e4 e5 2. Nc3 Nf6 3. f4 exf4 4. e5! kicks Nf6 all the way back to g8!
    const viennaFen = 'rnbqkb1r/pppp1ppp/5n2/8/4Pp2/2N5/PPPP2PP/R1BQKBNR w KQkq - 0 4';
    const res = analyzeStrategicConcepts({
        fen: viennaFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'e5', pvSan: ['e5', 'Ng8', 'Nf3'], cp: 140 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'opening_tempo_punishment');
    assert.equal(res.primaryConcept.priority, 88);
    assert.equal(res.primaryConcept.recommendedMove, 'e5');
    assert.match(res.primaryConcept.explanation, /knight on f6/i);
    assert.match(res.primaryConcept.explanation, /g8/);
    assert.match(res.primaryConcept.explanation, /Nf3/);
});

test('v17: 6. underpromotion_tactic (Priority 102) refutes f8=Q (allows Qxg2#) and explains f8=N+ check-fork', () => {
    // White f7 pawn promotes: f8=Q allows Qxg2# checkmate! f8=N+ checks Kh7 and forks Qg6!
    const promoFen = '8/1b3Ppk/6qp/8/8/8/5PPP/5RK1 w - - 0 40';
    const checkQ = new Chess(promoFen);
    assert.ok(checkQ.move('f8=Q'));
    assert.ok(checkQ.move('Qxg2#'), 'Sanity check: f8=Q must allow Qxg2#');

    const res = analyzeStrategicConcepts({
        fen: promoFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'f8=Q',
        askedMoveEval: { san: 'f8=Q', deltaCp: -900 },
        bestMove: { san: 'f8=N+', cp: 550 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'underpromotion_tactic');
    assert.equal(res.primaryConcept.priority, 102);
    assert.equal(res.primaryConcept.recommendedMove, 'f8=N+');
    assert.equal(res.primaryConcept.avoidMove, 'f8=Q');
    assert.match(res.primaryConcept.explanation, /f8=Q.*Qxg2#/i);
    assert.match(res.primaryConcept.explanation, /f8=N\+.*check.*forks.*queen on g6/i);
});

test('v17: 7. perpetual_check_resource (Priority 99) teaches forcing repeating checks when down heavy material', () => {
    // White is down a rook + bishop (-800 cp) but Qf6+ -> Kg8 -> Qg5+ -> Kh8 forces perpetual check draw (~0.00)!
    const perpFen = 'r1b2r1k/pp3p1p/8/4Q3/8/8/PP2q1PP/6K1 w - - 0 30';
    const res = analyzeStrategicConcepts({
        fen: perpFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        bestMove: { san: 'Qf6+', pvSan: ['Qf6+', 'Kg8', 'Qg5+', 'Kh8'], cp: 0 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'perpetual_check_resource');
    assert.equal(res.primaryConcept.priority, 99);
    assert.equal(res.primaryConcept.recommendedMove, 'Qf6+');
    assert.match(res.primaryConcept.explanation, /Perpetual check draw/i);
    assert.match(res.primaryConcept.explanation, /down heavy material/i);
    assert.match(res.primaryConcept.explanation, /Qf6\+.*Kg8.*Qg5\+.*Kh8/);
});

test('v17: 8. philidor_defense ALWAYS includes BOTH Stage 1 (6th/3rd rank cutoff) and Stage 2 (wait for pawn push then back-rank checks)', () => {
    // Stage 1 setup (Rb1 -> Rb6)
    const stage1Fen = '4k3/7R/8/4K3/4P3/8/8/1r6 b - - 0 1';
    const res1 = analyzeStrategicConcepts({
        fen: stage1Fen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Rb6', cp: 0 }
    });
    assert.equal(res1.primaryConcept.id, 'philidor_defense');
    assert.match(res1.primaryConcept.explanation, /Stage 1.*6th rank.*Rb6/i);
    assert.match(res1.primaryConcept.explanation, /Stage 2.*e6.*ONLY THEN.*Rb1.*rear checks/i);

    // Stage 1 holding (rook already on b6)
    const holdFen = '4k3/7R/1r6/4P3/4K3/8/8/8 b - - 0 1';
    const res2 = analyzeStrategicConcepts({
        fen: holdFen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Kd8', cp: 0 }
    });
    assert.equal(res2.primaryConcept.id, 'philidor_defense');
    assert.match(res2.primaryConcept.explanation, /Stage 1.*6th rank/i);
    assert.match(res2.primaryConcept.explanation, /Stage 2.*e6.*ONLY THEN.*Rb1.*rear checks/i);

    // Stage 2 triggered (White pawn already pushed to e6 -> Rb1!)
    const stage2Fen = '4k3/7R/1r2P3/4K3/8/8/8/8 b - - 0 1';
    const res3 = analyzeStrategicConcepts({
        fen: stage2Fen,
        playerColor: 'b',
        eloBand: '1300-1600',
        bestMove: { san: 'Rb1', cp: 0 }
    });
    assert.equal(res3.primaryConcept.id, 'philidor_defense');
    assert.match(res3.primaryConcept.explanation, /Stage 1.*6th rank/i);
    assert.match(res3.primaryConcept.explanation, /Stage 2.*back rank.*Rb1.*rear checks/i);
});

test('v17: 9. outside_passed_pawn_decoy (Priority 91) in pawn-only endgame', () => {
    const oppFen = '8/5ppp/3k4/8/P2K4/8/5PPP/8 w - - 0 40';
    const res = analyzeStrategicConcepts({
        fen: oppFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'a5', cp: 450 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'outside_passed_pawn_decoy');
    assert.equal(res.primaryConcept.priority, 91);
    assert.equal(res.primaryConcept.recommendedMove, 'a5');
    assert.match(res.primaryConcept.explanation, /Outside passed pawn decoy/i);
    assert.match(res.primaryConcept.explanation, /drags their king.*invade and gobble/i);
});

test('v17: 10. six_not_equal_six_trade (Priority 90) rejects B+N for R+P in opening/middlegame', () => {
    // Classic Nxf7 Rxf7 Bxf7+ Kxf7 (6 vs 6) trap in Italian/Two Knights
    const sixFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p1N1/2B1P3/8/PPPP1PPP/RNBQ1RK1 w - - 6 6';
    const res = analyzeStrategicConcepts({
        fen: sixFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Nxf7',
        askedMoveEval: { san: 'Nxf7', deltaCp: -85 },
        question: 'Should I play Nxf7 to trade my bishop and knight for their rook and pawn?',
        bestMove: { san: 'd3', cp: 30 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'six_not_equal_six_trade');
    assert.equal(res.primaryConcept.avoidMove, 'Nxf7');
    assert.equal(res.primaryConcept.recommendedMove, 'd3');
    assert.match(res.primaryConcept.explanation, /6 does not equal 6/i);
    assert.match(res.primaryConcept.explanation, /two active minor pieces/i);
});

test('v17: 11. Exact bishop square color math, trade_bad_bishop_for_good_piece & upgraded bad_bishop_vs_good_knight (Priority 92)', () => {
    // 1. Exact square color verification
    assert.equal(getSquareColor('a1'), 'dark');
    assert.equal(getSquareColor('h1'), 'light');
    assert.equal(getSquareColor('g7'), 'dark');
    assert.equal(getSquareColor('h6'), 'dark');
    assert.equal(getSquareColor('c4'), 'light');

    // 2. trade_bad_bishop_for_good_piece: White's hemmed-in dark-squared Bc1 -> Ba3 eyeing Black's active dark-squared Bd6!
    const ba3Fen = 'r1bq1rk1/pp3ppp/2nbpn2/3p4/3P1P2/1PP1PN2/P5PP/RNBQ1RK1 w - - 0 10';
    const resBa3 = analyzeStrategicConcepts({
        fen: ba3Fen,
        playerColor: 'w',
        eloBand: '1300-1600',
        bestMove: { san: 'Ba3', cp: 45 }
    });
    assertValidConcept(resBa3.primaryConcept);
    assert.equal(resBa3.primaryConcept.id, 'trade_bad_bishop_for_good_piece');
    assert.equal(resBa3.primaryConcept.priority, 92);
    assert.equal(resBa3.primaryConcept.recommendedMove, 'Ba3');
    assert.match(resBa3.primaryConcept.explanation, /dark-squared/i);
    assert.match(resBa3.primaryConcept.explanation, /d6/);

    // 3. Upgraded bad_bishop_vs_good_knight: refuse Nxg6 against entombed light-squared Bg6 ("tall pawn") -> Ng2 heading to f4!
    const tallPawnFen = '4r1k1/1p4pp/4p1b1/3pPp2/3P3N/6P1/PP3P1P/2R3K1 w - - 0 28';
    const resTall = analyzeStrategicConcepts({
        fen: tallPawnFen,
        playerColor: 'w',
        eloBand: '1300-1600',
        askedMoveSan: 'Nxg6',
        askedMoveEval: { san: 'Nxg6', deltaCp: -75 },
        bestMove: { san: 'Ng2', pvSan: ['Ng2', 'Kf7', 'Nf4'], cp: 140 }
    });
    assertValidConcept(resTall.primaryConcept);
    assert.equal(resTall.primaryConcept.id, 'bad_bishop_vs_good_knight');
    assert.equal(resTall.primaryConcept.priority, 92);
    assert.equal(resTall.primaryConcept.avoidMove, 'Nxg6');
    assert.equal(resTall.primaryConcept.recommendedMove, 'Ng2');
    assert.match(resTall.primaryConcept.explanation, /light-squared bishop on g6/i);
    assert.match(resTall.primaryConcept.explanation, /tall pawn/i);
    assert.match(resTall.primaryConcept.explanation, /Ng2.*f4/);
});

test('v17: 12. two_rook_ladder_finish uses exact rank/file math (Rg2 = rank 2 / g-file, Rh3# = rank 3 / h-file)', () => {
    const exactLadderFen = '8/8/8/7k/8/R7/6R1/K7 w - - 0 1';
    const res = analyzeStrategicConcepts({
        fen: exactLadderFen,
        playerColor: 'w',
        eloBand: '0-600',
        bestMove: { san: 'Rh3#', mate: 1 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'two_rook_ladder_finish');
    assert.equal(res.primaryConcept.recommendedMove, 'Rh3#');
    assert.match(res.primaryConcept.explanation, /rook on g2 seals off the g-file \(from rank 2\)/i);
    assert.match(res.primaryConcept.explanation, /Rh3# delivers checkmate on the h-file \(on rank 3\)/i);
});

test('v17: 13. space_advantage_avoid_trades describes equal trade Bxe4 (dxe4) accurately without claiming unguarded loss', () => {
    const spaceEqualFen = 'r1bq1rk1/pp2bppp/2p1p3/3pP3/2PPnP2/2NB1N2/PP1B2PP/R2Q1RK1 w - - 0 12';
    const res = analyzeStrategicConcepts({
        fen: spaceEqualFen,
        playerColor: 'w',
        eloBand: '1000-1300',
        askedMoveSan: 'Bxe4',
        bestMove: { san: 'Rc1', cp: 90 }
    });
    assertValidConcept(res.primaryConcept);
    assert.equal(res.primaryConcept.id, 'space_advantage_avoid_trades');
    assert.equal(res.primaryConcept.avoidMove, 'Bxe4');
    assert.equal(res.primaryConcept.recommendedMove, 'Rc1');
    assert.match(res.primaryConcept.explanation, /equal piece trade/i);
    assert.match(res.primaryConcept.explanation, /dxe4/);
    assert.match(res.primaryConcept.explanation, /cramped opponent tangled/i);
    assert.doesNotMatch(res.primaryConcept.explanation, /unguarded|hangs|loses a piece/i);
});

test('v17: Performance benchmark (< 2.0 ms avg across all v17 scenarios)', () => {
    const v17Cases = [
        { fen: 'r2qk2r/pb3ppp/4pn2/8/8/2N5/PPPB1P1P/R2QK2R w KQkq - 0 10', question: 'My rook is attacked, can I still castle?', bestMove: { san: 'Rg1', cp: 40 } },
        { fen: 'r2q1rk1/pp2bppp/2p1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 14', askedMoveSan: 'b4', bestMove: { san: 'b4', cp: 45 } },
        { fen: '2r2rk1/pp3p1p/4p1p1/7Q/8/3R4/PP1R1PPP/6K1 w - - 0 22', question: 'My queen on h5 is attacked, where should I retreat?', bestMove: { san: 'Qd1', cp: 60 } },
        { fen: 'r2r2k1/ppp2pp1/8/6N1/8/3Q4/PPP2PP1/5K1R w - - 0 20', bestMove: { san: 'Rh8+', pvSan: ['Rh8+', 'Kxh8', 'Qh7#'], mate: 2 } },
        { fen: 'r1bq1rk1/ppp2ppp/2np1n2/8/3P2P1/3B1P1Q/PPP4P/RNB2RK1 w - - 0 12', bestMove: { san: 'g5', pvSan: ['g5', 'Nd7', 'Qxh7#'], cp: 650 } },
        { fen: '4r1k1/3q1ppp/8/r7/8/2Q5/5PPP/4R1K1 w - - 0 25', bestMove: { san: 'Qc7', cp: 520 } },
        { fen: 'rnbqkb1r/pppp1ppp/5n2/8/4Pp2/2N5/PPPP2PP/R1BQKBNR w KQkq - 0 4', bestMove: { san: 'e5', pvSan: ['e5', 'Ng8', 'Nf3'], cp: 140 } },
        { fen: '8/1b3Ppk/6qp/8/8/8/5PPP/5RK1 w - - 0 40', askedMoveSan: 'f8=Q', bestMove: { san: 'f8=N+', cp: 550 } },
        { fen: 'r1b2r1k/pp3p1p/8/4Q3/8/8/PP2q1PP/6K1 w - - 0 30', bestMove: { san: 'Qf6+', pvSan: ['Qf6+', 'Kg8', 'Qg5+', 'Kh8'], cp: 0 } },
        { fen: '4k3/7R/8/4K3/4P3/8/8/1r6 b - - 0 1', bestMove: { san: 'Rb6', cp: 0 } },
        { fen: '8/5ppp/3k4/8/P2K4/8/5PPP/8 w - - 0 40', bestMove: { san: 'a5', cp: 450 } },
        { fen: 'r1bq1rk1/pppp1ppp/2n2n2/2b1p1N1/2B1P3/8/PPPP1PPP/RNBQ1RK1 w - - 6 6', askedMoveSan: 'Nxf7', askedMoveEval: { san: 'Nxf7', deltaCp: -85 }, bestMove: { san: 'd3', cp: 30 } },
        { fen: '4r1k1/1p4pp/4p1b1/3pPp2/3P3N/6P1/PP3P1P/2R3K1 w - - 0 28', askedMoveSan: 'Nxg6', askedMoveEval: { san: 'Nxg6', deltaCp: -75 }, bestMove: { san: 'Ng2', pvSan: ['Ng2', 'Kf7', 'Nf4'], cp: 140 } }
    ];
    for(const c of v17Cases) analyzeStrategicConcepts(c);
    const iterations = 15;
    const t0 = performance.now();
    for(let i = 0; i < iterations; i++) {
        for(const c of v17Cases) analyzeStrategicConcepts(c);
    }
    const avgMs = (performance.now() - t0) / (v17Cases.length * iterations);
    assert.ok(avgMs < 2.0, `Expected v17 average latency < 2.0 ms, got ${avgMs.toFixed(3)} ms`);
});
