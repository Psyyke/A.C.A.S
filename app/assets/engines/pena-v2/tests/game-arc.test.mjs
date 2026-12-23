import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import { GameArcTracker, analyzeGameArc, detectGamePhase } from '../game-arc.js';
import { realizeDebrief } from '../game-debrief.js';

function playLine(moves, { evals = [], labels = [] } = {}) {
    const board = new Chess();
    const entries = [];
    let prevEval = 0;
    for (let i = 0; i < moves.length; i++) {
        const beforeFen = board.fen();
        const move = board.move(moves[i]);
        assert.ok(move, `Illegal test move: ${moves[i]} at ply ${i + 1}`);
        const evalCp = i < evals.length ? evals[i] : prevEval;
        entries.push({
            ply: i + 1,
            beforeFen,
            fen: board.fen(),
            san: move.san,
            uci: move.from + move.to + (move.promotion || ''),
            evalCp,
            prevEvalCp: prevEval,
            deltaCp: evalCp - prevEval,
            label: labels[i] || ''
        });
        prevEval = evalCp;
    }
    return entries;
}

test('v21 game-arc: biggest turning point ALWAYS precedes earlier secondary slip, with zero colon stacks in debrief', () => {
    // Move 9 Bb5 (secondary slip, -190 cp) and Move 13 Bh5 (biggest mistake dropping bishop on h5 to Nxh5, -480 cp)
    const bh5Moves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6',
        'Nc3', 'd6', 'Be2', 'Be7', 'O-O', 'O-O', 'Bg5', 'h6',
        'Bb5', 'Bd7', 'Be3', 'a6', 'Be2', 'Re8', 'Qd2', 'Kh8',
        'Bh5', 'Nxh5'
    ];
    const evals = new Array(bh5Moves.length).fill(30);
    // Ply 17 (move 9): White plays Bb5 (-190 cp slip)
    evals[16] = -160;
    for (let i = 17; i < 24; i++) evals[i] = -150;
    // Ply 25 (move 13): White plays Bh5?? dropping bishop on h5 to Nxh5 (-480 cp blunder)
    evals[24] = -630;
    evals[25] = -630;

    const entries = playLine(bh5Moves, { evals });
    const debrief = analyzeGameArc(entries, { playerColor: 'w' }).debrief;

    assert.equal(debrief.turningPoints.length, 2, 'Should capture biggest mistake and earlier secondary slip');
    assert.equal(debrief.turningPoints[0].rawSan, 'Bh5', 'BIGGEST turning point (Bh5) must come FIRST');
    assert.equal(debrief.turningPoints[1].rawSan, 'Bb5', 'Earlier secondary slip (Bb5) must come SECOND');

    assert.match(debrief.turningPoints[0].summary, /^The biggest turning point was Bh5 on move 13, which dropped your bishop on h5 to Nxh5\.$/);
    assert.match(debrief.turningPoints[1].summary, /^Earlier, Bb5 on move 9 also let Black back into the fight\.$/);

    // End-to-end through realizeDebrief: ZERO double colons, ZERO "came here: another...", ZERO "so that"
    const realized = realizeDebrief(debrief, null, { playerColor: 'w' });
    assert.ok(realized.includes('The biggest turning point was Bh5 on move 13, which dropped your bishop on h5 to Nxh5.'), realized);
    assert.ok(realized.includes('Earlier, Bb5 on move 9 also let Black back into the fight.'), realized);
    assert.doesNotMatch(realized, /came here:|biggest mistake:|another costly slip/i, realized);
    assert.doesNotMatch(realized, /\bso that\b/i, realized);
});

test('v21 game-arc: single-blunder debrief (Qh6 style) eliminates double-colon "came here: biggest mistake:" completely', () => {
    const moves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4', 'Bb4+',
        'c3', 'dxc3', 'O-O', 'cxb2', 'Bxb2', 'Nf6', 'Ng5', 'O-O',
        'e5', 'd5', 'exf6', 'dxc4', 'Qh5', 'Bf5', 'fxg7', 'Bg6',
        'Qh6', 'Re8'
    ];
    const evals = new Array(moves.length).fill(260);
    evals[24] = -110; // Ply 25 (move 13): Qh6 misses winning edge / drops advantage
    evals[25] = -110;

    const debrief = analyzeGameArc(playLine(moves, { evals }), { playerColor: 'w' }).debrief;
    assert.equal(debrief.turningPoints.length, 1);
    assert.equal(debrief.turningPoints[0].rawSan, 'Qh6');
    assert.match(debrief.turningPoints[0].summary, /^The biggest turning point was Qh6 on move 13,/);
    assert.doesNotMatch(debrief.turningPoints[0].summary, /:/, 'Turning point summary must not contain colons');

    const realized = realizeDebrief(debrief, null, { playerColor: 'w' });
    assert.doesNotMatch(realized, /came here:|biggest mistake:|:\s*[^.]*:/i, `Must eliminate double colons: ${realized}`);
    assert.doesNotMatch(realized, /\bso that\b/i, `Must eliminate awkward "so that": ${realized}`);
});

test('v21 game-arc: zero-blunder debriefs connect turning points to board-verified strategic themes (tempo kick, central strike, kingside storm, central outpost)', () => {
    // 1. Tempo-kicking pawn move (...h6 kicking Ng5 near Black's castled king)
    const kickMoves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bc4', 'Nxe4',
        'Nxe4', 'd5', 'Bd3', 'dxe4', 'Bxe4', 'Bd6', 'O-O', 'O-O',
        'd3', 'f5', 'Bd5+', 'Kh8', 'Ng5', 'Qe8', 'c3', 'h6',
        'Nf3', 'Be6', 'Bxe6', 'Qxe6'
    ];
    const kickEvals = [
        -38, -43, -44, -38, -28, -50, 24, 15,
        28, 36, 25, 26, 22, 32, 5, 12,
        46, 17, -29, -6, 78, 72, 118, 125,
        113, 44, 48, 51
    ];
    const kickDebrief = analyzeGameArc(playLine(kickMoves, { evals: kickEvals }), { playerColor: 'b' }).debrief;
    assert.equal(kickDebrief.biggestMistake, null);
    assert.equal(kickDebrief.turningPoint?.rawSan, 'h6');
    assert.match(kickDebrief.turningPointContext, /drove White's knight away from your king zone/i);
    assert.doesNotMatch(kickDebrief.turningPointContext, /improved your coordination/i);
    assert.doesNotMatch(realizeDebrief(kickDebrief, null, { playerColor: 'b' }), /\bso that\b/i);

    // 2. Central pawn strike (exf5 breaking tension toward castled kingside)
    const centralStrikeMoves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6',
        'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O',
        'd4', 'Kh8', 'Be3', 'Nd7', 'Nbd2', 'f5', 'exf5', 'Rxf5'
    ];
    const centralStrikeEvals = new Array(centralStrikeMoves.length).fill(30);
    centralStrikeEvals[22] = 180;
    centralStrikeEvals[23] = 180;
    const strikeDebrief = analyzeGameArc(playLine(centralStrikeMoves, { evals: centralStrikeEvals }), { playerColor: 'w' }).debrief;
    assert.equal(strikeDebrief.biggestMistake, null);
    assert.equal(strikeDebrief.turningPoint?.rawSan, 'exf5');
    assert.match(strikeDebrief.turningPointContext, /central strike exf5/i);
    assert.doesNotMatch(realizeDebrief(strikeDebrief, null, { playerColor: 'w' }), /\bso that\b/i);

    // 3. Kingside pawn storm (hxg6 ripping open castled Black king)
    const stormMoves = [
        'e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7',
        'Qd2', 'O-O', 'f3', 'c6', 'O-O-O', 'b5', 'Bh6', 'Bxh6',
        'Qxh6', 'Qa5', 'Kb1', 'Nbd7', 'h4', 'Nb6', 'h5', 'b4',
        'Nce2', 'e5', 'hxg6', 'fxg6', 'g4', 'Be6', 'Nc1', 'Rae8'
    ];
    const stormEvals = [
        32, 50, 58, 54, 58, 71, 63, 59,
        51, 71, 61, 87, 48, 47, 37, 33,
        87, 82, 54, 132, 137, 116, 128, 162,
        154, 144, 129, 151, 130, 170, 154, 290
    ];
    const stormDebrief = analyzeGameArc(playLine(stormMoves, { evals: stormEvals }), { playerColor: 'w' }).debrief;
    assert.equal(stormDebrief.biggestMistake, null);
    assert.equal(stormDebrief.turningPoint?.rawSan, 'hxg6');
    assert.match(stormDebrief.turningPointContext, /kingside pawn storm with hxg6.*castled king/i);
    assert.doesNotMatch(realizeDebrief(stormDebrief, null, { playerColor: 'w' }), /\bso that\b/i);

    // 4. Board-verified true knight outpost (Ne5 supported by d4 pawn with NO Black d/f pawns able to kick e5!)
    const outpostTracker = new GameArcTracker({ playerColor: 'w' });
    outpostTracker.recordPly({
        ply: 25,
        beforeFen: 'r2q1rk1/pp2b1pp/2n1p3/2p5/3P4/2P2N2/PP3PPP/R1BQ1RK1 w - - 0 13',
        fen: 'r2q1rk1/pp2b1pp/2n1p3/2p1N3/3P4/2P5/PP3PPP/R1BQ1RK1 b - - 1 13',
        san: 'Ne5',
        evalCp: 160,
        prevEvalCp: 40,
        deltaCp: 120
    });
    const outpostDebrief = outpostTracker.buildGameDebrief('w');
    assert.equal(outpostDebrief.biggestMistake, null);
    assert.equal(outpostDebrief.turningPoint?.rawSan, 'Ne5');
    assert.match(outpostDebrief.turningPointContext, /Planting your knight on the e5 outpost anchored your central control/i);
    assert.doesNotMatch(outpostDebrief.turningPointContext, /improved your coordination/i);
    assert.doesNotMatch(realizeDebrief(outpostDebrief, null, { playerColor: 'w' }), /\bso that\b/i);

    // 4b. Knight on e5 when Black STILL has f7 pawn (can kick e5!) -> NEVER falsely called an "outpost", uses "central perch"
    const perchTracker = new GameArcTracker({ playerColor: 'w' });
    perchTracker.recordPly({
        ply: 25,
        beforeFen: 'r2q1rk1/pp2bppp/2n1p3/2p5/3P4/2P2N2/PP3PPP/R1BQ1RK1 w - - 0 13',
        fen: 'r2q1rk1/pp2bppp/2n1p3/2p1N3/3P4/2P5/PP3PPP/R1BQ1RK1 b - - 1 13',
        san: 'Ne5',
        evalCp: 140,
        prevEvalCp: 20,
        deltaCp: 120
    });
    const perchDebrief = perchTracker.buildGameDebrief('w');
    assert.doesNotMatch(perchDebrief.turningPointContext, /\boutpost\b/i, 'Must NOT claim outpost when enemy f7 pawn can still kick e5');
    assert.match(perchDebrief.turningPointContext, /Centralizing your knight with Ne5 claimed a strong central perch on e5/i);
    assert.doesNotMatch(realizeDebrief(perchDebrief, null, { playerColor: 'w' }), /\bso that\b/i);
});

test('v21 game-arc: takeaway habits are punchy, crisp, and never contain awkward "so that" phrasing', () => {
    // Check across diverse game states (endgame, shuffling, king shield weakened, skipped castling)
    const shuffleLine = playLine(['e4', 'e5', 'Nf3', 'Nc6', 'Ng5', 'h6', 'Nf3', 'Nf6', 'Ng5', 'Be7', 'Nf3', 'O-O']);
    const shuffleRealized = realizeDebrief(analyzeGameArc(shuffleLine, { playerColor: 'w' }).debrief, null, { playerColor: 'w' });
    assert.doesNotMatch(shuffleRealized, /\bso that\b/i, shuffleRealized);

    const foolLine = playLine(['f3', 'e5', 'g4', 'Qh4#'], { evals: [-60, -80, -900, -1000] });
    const foolRealized = realizeDebrief(analyzeGameArc(foolLine, { playerColor: 'w' }).debrief, null, { playerColor: 'w' });
    assert.doesNotMatch(foolRealized, /\bso that\b/i, foolRealized);

    const endgameTracker = new GameArcTracker({ playerColor: 'w' });
    endgameTracker.recordPly({
        ply: 55,
        beforeFen: '6k1/5ppp/8/8/8/5P2/5KPP/8 w - - 0 28',
        fen: '6k1/5ppp/8/8/8/4KP2/6PP/8 b - - 1 28',
        san: 'Ke3',
        evalCp: 40,
        prevEvalCp: 20,
        deltaCp: 20
    });
    const endgameDebrief = endgameTracker.buildGameDebrief('w');
    assert.equal(detectGamePhase('6k1/5ppp/8/8/8/4KP2/6PP/8 b - - 1 28'), 'endgame');
    assert.match(endgameDebrief.turningPointContext, /Marching your king up with Ke3/i);
    const endgameRealized = realizeDebrief(endgameDebrief, null, { playerColor: 'w' });
    assert.doesNotMatch(endgameRealized, /\bso that\b/i, endgameRealized);
});
