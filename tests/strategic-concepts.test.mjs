import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStrategicConcepts } from '../app/assets/engines/pena-v2/strategic-concepts.js';

test('1. two_rook_ladder_finish: 7th/2nd-rank and edge-file cutoff fence moves', () => {
    // White K+2R vs lone K: Rb7 cuts off Ke8 on rank 8 so Ra8# mates next move
    const resW = analyzeStrategicConcepts({
        fen: '4k3/8/8/8/8/R7/1R6/4K3 w - - 0 1',
        bestMove: { san: 'Rb7', uci: 'b2b7', mate: 2 },
        question: 'What is the best move?'
    });
    assert.equal(resW.primaryConcept?.id, 'two_rook_ladder_finish');
    assert.ok(resW.primaryConcept.priority >= 96);
    assert.match(resW.primaryConcept.explanation, /\bRb7\b/);
    assert.match(resW.primaryConcept.explanation, /\bfence\b/i);
    assert.match(resW.primaryConcept.explanation, /\bRa8#/);
    assert.match(resW.primaryConcept.explanation, /lawnmower|ladder/i);
    assert.match(resW.primaryConcept.explanation, /pointless checks/i);

    // Works even without bestMove supplied (auto-detects mate-in-2 rook cutoff!)
    const resAuto = analyzeStrategicConcepts({
        fen: '4k3/8/8/8/8/R7/1R6/4K3 w - - 0 1',
        question: 'How do I checkmate with two rooks?'
    });
    assert.equal(resAuto.primaryConcept?.id, 'two_rook_ladder_finish');
    assert.ok(resAuto.primaryConcept.priority >= 96);

    // Black symmetry: Rb2 cuts off Ke1 on rank 1 so Ra1# mates next move
    const resB = analyzeStrategicConcepts({
        fen: '4k3/1r6/r7/8/8/8/8/4K3 b - - 0 1',
        bestMove: { san: 'Rb2', uci: 'b7b2' },
        question: 'How should Black finish this endgame?'
    });
    assert.equal(resB.primaryConcept?.id, 'two_rook_ladder_finish');
    assert.match(resB.primaryConcept.explanation, /\bRb2\b/);
    assert.match(resB.primaryConcept.explanation, /\bRa1#/);

    // Edge-file cutoff: lone Black king on h4, White rook cuts off g-file with Rg7 so Rh1# mates next move
    const resFileExact = analyzeStrategicConcepts({
        fen: '8/2R5/8/8/7k/1K6/8/R7 w - - 0 1',
        bestMove: { san: 'Rg7', uci: 'c7g7' },
        question: 'How do I finish with two rooks?'
    });
    assert.equal(resFileExact.primaryConcept?.id, 'two_rook_ladder_finish');
    assert.match(resFileExact.primaryConcept.explanation, /\bRg7\b/);
    assert.match(resFileExact.primaryConcept.explanation, /h-file/i);
    assert.match(resFileExact.primaryConcept.explanation, /\bRh1#/);
});

test('2. lone_king_kr_box_mate: quiet king waiting / direct-opposition mate-in-2 step', () => {
    // 7k/1R6/5K2/8/8/8/8/8 w: Kg6 forces Kg8 -> Rb8#
    const res = analyzeStrategicConcepts({
        fen: '7k/1R6/5K2/8/8/8/8/8 w - - 0 1',
        bestMove: { san: 'Kg6', uci: 'f6g6', mate: 2 },
        question: 'How do I checkmate with king and rook?'
    });
    assert.equal(res.primaryConcept?.id, 'lone_king_kr_box_mate');
    assert.ok(res.primaryConcept.priority >= 96);
    assert.match(res.primaryConcept.explanation, /\bKg6\b/);
    assert.match(res.primaryConcept.explanation, /\bKg8\b/);
    assert.match(res.primaryConcept.explanation, /\bRb8#/);
    assert.match(res.primaryConcept.explanation, /direct opposition/i);
    assert.match(res.primaryConcept.explanation, /escape squares/i);

    // Direct opposition immediately: 6k1/1R6/5K2/8/8/8/8/8 w -> Kg6 takes direct opposition facing Kg8
    const resDirect = analyzeStrategicConcepts({
        fen: '6k1/1R6/5K2/8/8/8/8/8 w - - 0 1',
        bestMove: { san: 'Kg6', uci: 'f6g6' },
        question: 'What should I play here?'
    });
    assert.equal(resDirect.primaryConcept?.id, 'lone_king_kr_box_mate');
    assert.ok(resDirect.primaryConcept.priority >= 96);
    assert.match(resDirect.primaryConcept.explanation, /direct opposition/i);
    assert.match(resDirect.primaryConcept.explanation, /\bKg6\b/);

    // Black symmetry: Kb3 forces Kb1 -> Rg1#
    const resB = analyzeStrategicConcepts({
        fen: '8/8/8/8/8/2k5/6r1/K7 b - - 0 1',
        bestMove: { san: 'Kb3', uci: 'c3b3' },
        question: 'How does Black force checkmate?'
    });
    assert.equal(resB.primaryConcept?.id, 'lone_king_kr_box_mate');
    assert.match(resB.primaryConcept.explanation, /\bKb3\b/);
    assert.match(resB.primaryConcept.explanation, /\bKb1\b/);
    assert.match(resB.primaryConcept.explanation, /\bRg1#/);
});

test('3. underpromotion_tactic: names underpromotion SAN, catches Qh7# after f8=Q, explains knight fork & endgame habit', () => {
    const fen = '6K1/3q1P2/6k1/8/8/8/8/8 w - - 0 1';

    for(const bestMove of [{ san: 'f8=N+', uci: 'f7f8n' }, 'f8N+', null]) {
        const res = analyzeStrategicConcepts({
            fen,
            bestMove,
            question: 'Should I promote to a queen here?'
        });
        assert.equal(res.primaryConcept?.id, 'underpromotion_tactic');
        assert.match(res.primaryConcept.explanation, /Promoting to a queen \(f8=Q\) loses immediately to Qh7#!/);
        assert.match(res.primaryConcept.explanation, /with f8=N\+/);
        assert.match(res.primaryConcept.explanation, /king on g6 and queen on d7/);
        assert.doesNotMatch(res.primaryConcept.habit, /least active piece/i);
        assert.doesNotMatch(res.primaryConcept.socraticCue, /least work|least active piece/i);
    }

    // Stalemate-avoidance underpromotion: 8/1P6/8/8/8/8/5K2/7k w (b8=Q stalemates Kh1; b8=R avoids stalemate)
    const resStale = analyzeStrategicConcepts({
        fen: '8/1P6/8/8/8/8/5K2/7k w - - 0 1',
        bestMove: { san: 'b8=R', uci: 'b7b8r' },
        askedMoveSan: 'b8=Q',
        question: 'Should I promote to a queen with b8=Q?'
    });
    assert.equal(resStale.primaryConcept?.id, 'underpromotion_tactic');
    assert.match(resStale.primaryConcept.explanation, /b8=Q.*stalemate/i);
    assert.match(resStale.primaryConcept.explanation, /b8=R/);
});

test('4. alekhines_gun_backward_pawn: attacked queen retreats to back rank on half-open file to triple against fixed pawn', () => {
    const fen = '1r1qr1k1/1p3pb1/3p1npp/p2Q4/PpP1P3/1P2R1PP/R4PB1/4B1K1 w - - 0 1';

    // When asked about retreating the attacked queen
    const resRetreat = analyzeStrategicConcepts({
        fen,
        bestMove: { san: 'Qd1', uci: 'd5d1' },
        question: 'Where should I retreat my queen?'
    });
    assert.equal(resRetreat.primaryConcept?.id, 'alekhines_gun_backward_pawn');
    assert.match(resRetreat.primaryConcept.explanation, /queen on d5 is attacked by their knight on f6/i);
    assert.match(resRetreat.primaryConcept.explanation, /\bQd1\b/);
    assert.match(resRetreat.primaryConcept.explanation, /Alekhine's Gun/i);
    assert.match(resRetreat.primaryConcept.explanation, /\bd6\b/);

    // When asked generally about the strategic plan
    const resPlan = analyzeStrategicConcepts({
        fen,
        bestMove: { san: 'Qd1', uci: 'd5d1' },
        question: 'What is White\'s best move and strategic plan here?'
    });
    assert.equal(resPlan.primaryConcept?.id, 'alekhines_gun_backward_pawn');
    assert.match(resPlan.primaryConcept.explanation, /\bQd1\b/);
    assert.match(resPlan.primaryConcept.explanation, /rooks.*double in front/i);
});

test('5. activate_blocked_bishop: hemmed-in fianchetto bishop + tempo kick preparing central break', () => {
    const res = analyzeStrategicConcepts({
        fen: 'r1q3k1/1b3pbp/p1p2np1/1pPpr3/1P6/2N3P1/P1QBPPBP/1R1R2K1 w - - 0 1',
        bestMove: { san: 'Bf4', uci: 'd2f4' },
        question: 'What is the plan to activate my bishop?'
    });
    assert.equal(res.primaryConcept?.id, 'activate_blocked_bishop');
    assert.match(res.primaryConcept.explanation, /\bBf4\b/);
    assert.match(res.primaryConcept.explanation, /rook on e5/i);
    assert.match(res.primaryConcept.explanation, /\be4\b/);
    assert.match(res.primaryConcept.explanation, /\bg2\b/);
    assert.match(res.primaryConcept.explanation, /d5\/c6/);
    assert.ok(res.primaryConcept.explanation.split(/\s+/).length >= 30, 'explanation should be rich 2 sentences, not a short stub');
    assert.match(res.primaryConcept.habit, /central pawn break|outside the pawn chain/i);

    // Direct central break e4 unlocking Bg2 staring into d5/c6
    const resBreak = analyzeStrategicConcepts({
        fen: 'r1q1r1k1/1b3pbp/p1p2np1/1pPp4/1P3B2/2N3P1/P1Q1PPBP/1R1R2K1 w - - 0 1',
        bestMove: { san: 'e4', uci: 'e2e4' },
        question: 'How do I bring my g2 bishop back into the game?'
    });
    assert.equal(resBreak.primaryConcept?.id, 'activate_blocked_bishop');
    assert.match(resBreak.primaryConcept.explanation, /\be4\b/);
    assert.match(resBreak.primaryConcept.explanation, /\bg2\b/);
});

test('6. False "Tall Pawn" Bishop Guard: rejects Carlsbad Bc8 with passive knight, accepts true trapped tall pawn vs strong knight', () => {
    // Carlsbad after Bxe7 Qxe7: White plays Bxe4 with passive knight on c3/f3 — Bc8 is NOT a "trapped tall pawn"
    const resCarlsbad = analyzeStrategicConcepts({
        fen: 'r1b2rk1/pp1nqppp/2p1p3/3p4/3Pn3/2NBPN2/PP3PPP/R2Q1RK1 w - - 0 12',
        bestMove: { san: 'Bxe4', uci: 'd3e4' },
        question: 'Why should White play Bxe4 here?'
    });
    assert.ok(
        !resCarlsbad.concepts.some(c => c.id === 'tall_pawn_bad_bishop_vs_knight' || c.id === 'bad_bishop_vs_good_knight'),
        `Carlsbad Bxe4 with passive knight should not trigger tall pawn concepts, got: ${resCarlsbad.concepts.map(c => c.id).join(', ')}`
    );

    // Genuine tall pawn: Black bishop on g6 trapped behind d5/e6/f5/h7 vs strong White knight on e5 (rank 5)
    const resRealTallPawn = analyzeStrategicConcepts({
        fen: '2r3k1/pp4pp/2p1p1b1/3pNp2/3P4/4P1P1/PP3PKP/2R5 w - - 0 24',
        bestMove: { san: 'Rc5', uci: 'c1c5' },
        askedMoveSan: 'Nxg6',
        askedMoveEval: { verdict: 'mistake', deltaCp: -120 },
        question: 'Should I trade my knight for their bishop with Nxg6?'
    });
    assert.ok(
        resRealTallPawn.concepts.some(c => c.id === 'tall_pawn_bad_bishop_vs_knight'),
        'Genuine trapped tall pawn Bg6 vs strong e5 knight should still trigger tall_pawn_bad_bishop_vs_knight'
    );
});

test('7. Minority Attack vs Slow Wing Storm: reassures student and explains seizing initiative faster', () => {
    // Carlsbad minority break b5 attacking c6-d5 while Black pushed kingside h5/g5
    const resB5 = analyzeStrategicConcepts({
        fen: 'r2q1rk1/pp1n1p2/2p1p3/3p2pp/1P1P4/2NBPN2/P4PPP/R2Q1RK1 w - - 0 16',
        bestMove: { san: 'b5', uci: 'b4b5' },
        question: 'They are pushing h5 and g5 on my kingside, what should I play?'
    });
    assert.ok(['pawn_chain_base_break', 'minority_attack'].includes(resB5.primaryConcept?.id));
    assert.match(resB5.primaryConcept.explanation, /Don't panic/i);
    assert.match(resB5.primaryConcept.explanation, /\bb5\b/);
    assert.match(resB5.primaryConcept.explanation, /\bc6\b/);
    assert.match(resB5.primaryConcept.explanation, /initiative.*faster/i);

    // Preparatory b4 against kingside h5/g5 storm
    const resB4 = analyzeStrategicConcepts({
        fen: 'r2q1rk1/pp1n1p2/2p1p3/3p2pp/3P4/2NBPN2/PP3PPP/R2Q1RK1 w - - 0 15',
        bestMove: { san: 'b4', uci: 'b2b4' },
        question: 'What is my queenside plan against their kingside pawns?'
    });
    assert.equal(resB4.primaryConcept?.id, 'minority_attack');
    assert.match(resB4.primaryConcept.explanation, /Don't panic/i);
    assert.match(resB4.primaryConcept.explanation, /\bb4\b/);
    assert.match(resB4.primaryConcept.explanation, /initiative.*faster/i);
});

test('8a. opening_tempo_punishment: never calls a pawn capture "rapid development"', () => {
    // Central push e5 (supported by f4, g4 covered by h3) kicks Nf6 backward/to rim, testing legal pawn capture PV (exd6) vs piece PV (Nf3)
    const fen = 'rnbqkb1r/ppp1pppp/3p1n2/8/2P1PP2/2N4P/PP1P2P1/R1BQKBNR w KQkq - 0 5';
    const resPawnFollow = analyzeStrategicConcepts({
        fen,
        bestMove: { san: 'e5', uci: 'e4e5', pvSan: ['e5', 'Ng8', 'exd6'] },
        question: 'Why push e5 to kick the knight?'
    });
    const tempoPawn = resPawnFollow.concepts.find(c => c.id === 'opening_tempo_punishment');
    assert.ok(tempoPawn, 'expected opening_tempo_punishment');
    assert.doesNotMatch(tempoPawn.explanation, /rapid development like exd6/i);
    assert.match(tempoPawn.explanation, /strong follow-up pressure like exd6/i);

    const resPieceFollow = analyzeStrategicConcepts({
        fen,
        bestMove: { san: 'e5', uci: 'e4e5', pvSan: ['e5', 'Ng8', 'Nf3'] },
        question: 'Why push e5 to kick the knight?'
    });
    const tempoPiece = resPieceFollow.concepts.find(c => c.id === 'opening_tempo_punishment');
    assert.ok(tempoPiece, 'expected opening_tempo_punishment');
    assert.match(tempoPiece.explanation, /rapid development like Nf3/i);
});

test('8b. open_file_for_rooks_trade: adapts socraticCue when a rook is already on the target file', () => {
    // White ALREADY has a rook on the c-file (Rc1) and plays c5/cxd5 to open the c-file
    const resHasRook = analyzeStrategicConcepts({
        fen: 'r2q1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N2NP1/PP2PPBP/2RR2K1 w - - 0 12',
        bestMove: { san: 'cxd5', uci: 'c4d5' },
        question: 'How do I open a file for my rooks?'
    });
    const openFileHasRook = resHasRook.concepts.find(c => c.id === 'open_file_for_rooks_trade');
    assert.ok(openFileHasRook, 'expected open_file_for_rooks_trade');
    assert.match(openFileHasRook.socraticCue, /double up or pile pressure along it/i);
    assert.doesNotMatch(openFileHasRook.socraticCue, /which of your rooks should swing over/i);

    // White has NO rook on the c-file (Ra1/Rf1)
    const resNoRook = analyzeStrategicConcepts({
        fen: 'r2q1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N2NP1/PP2PPBP/R2Q1RK1 w - - 0 12',
        bestMove: { san: 'cxd5', uci: 'c4d5' },
        question: 'How do I open a file for my rooks?'
    });
    const openFileNoRook = resNoRook.concepts.find(c => c.id === 'open_file_for_rooks_trade');
    assert.ok(openFileNoRook, 'expected open_file_for_rooks_trade');
    assert.match(openFileNoRook.socraticCue, /which of your rooks should swing over/i);
});

test('8c. Endgame fallback Socratic cue never asks about "least work" / "least active piece"', () => {
    // Pure endgame with 2 non-king non-pawn pieces: K+R+pawns vs K+R+pawns
    const resEndgame = analyzeStrategicConcepts({
        fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 40',
        bestMove: { san: 'Kf1', uci: 'g1f1' },
        eloBand: '0-600',
        question: 'How should I play this endgame?'
    });
    for(const c of resEndgame.concepts) {
        assert.doesNotMatch(c.socraticCue, /least work|least active piece/i);
    }
});

test('8d. Kingside prophylaxis (g3 blunting kingside storm f4/g4) is never hijacked by minor-piece terrain', () => {
    // White castled kingside with knight on f3/c3, Black has kingside pawn storm f4/g4 and a hemmed-in bishop on c8; bestMove = g3
    const res = analyzeStrategicConcepts({
        fen: 'r1bq1rk1/pp1n3p/2p1p3/3p4/3P1pp1/2N2N2/PPP1BPPP/R2Q1RK1 w - - 0 15',
        bestMove: { san: 'g3', uci: 'g2g3' },
        question: 'Why is g3 the right defensive move here?'
    });
    assert.notEqual(res.primaryConcept?.id, 'bad_bishop_vs_good_knight');
    assert.notEqual(res.primaryConcept?.id, 'tall_pawn_bad_bishop_vs_knight');
    assert.doesNotMatch(res.primaryConcept?.habit || '', /Compare minor pieces by terrain/i);
    assert.ok(
        res.primaryConcept?.id === 'blunt_kingside_pawn_storm' || res.primaryConcept?.id === 'plain_english_prophylaxis',
        `expected kingside prophylaxis concept, got ${res.primaryConcept?.id}`
    );
});

test('9. tall_pawn_bad_bishop_vs_knight: Subcase (a) rim knight refusing Nxg6 & Subcase (b) Bxc5 leaving Nd5 vs trapped Bd8', () => {
    // Subcase (a): Rim knight on h4 refusing Nxg6 vs hemmed-in Bg6 (bestMove Ng2 rerouting to f4)
    const resSubA = analyzeStrategicConcepts({
        fen: 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w - - 0 15',
        bestMove: { san: 'Ng2', uci: 'h4g2' },
        askedMoveSan: 'Nxg6',
        askedMoveEval: { verdict: 'mistake', deltaCp: -90 },
        question: 'Should I trade my knight for their bishop with Nxg6?'
    });
    assert.equal(resSubA.primaryConcept?.id, 'tall_pawn_bad_bishop_vs_knight');
    assert.equal(resSubA.primaryConcept.recommendedMove, 'Ng2');
    assert.equal(resSubA.primaryConcept.avoidMove, 'Nxg6');
    assert.match(resSubA.primaryConcept.explanation, /tall pawn.*g6/i);
    assert.match(resSubA.primaryConcept.explanation, /\bNg2\b/);

    // Subcase (b): Bxc5 trades Black's good knight to leave dominant Nd5 vs trapped back-rank Bd8
    const resSubB = analyzeStrategicConcepts({
        fen: 'r2br1k1/1p3ppp/p2pb3/2nNp1P1/4P2P/1B1RBP2/PPP5/2K4R w - - 0 20',
        bestMove: { san: 'Bxc5', uci: 'b3c5' },
        question: 'Why should I play Bxc5 here?'
    });
    assert.equal(resSubB.primaryConcept?.id, 'tall_pawn_bad_bishop_vs_knight');
    assert.equal(resSubB.primaryConcept.recommendedMove, 'Bxc5');
    assert.match(resSubB.primaryConcept.explanation, /\bNd5\b|knight on d5/i);
    assert.match(resSubB.primaryConcept.explanation, /d8/);
});

test('10. minority_attack NEVER fires or hallucinates on kingside prophylaxis moves (h3, g3, Kh1)', () => {
    const carlsbadFen = 'r2q1rk1/pp2bppp/2p1pn2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 14';
    for(const kMove of [{ san: 'h3', uci: 'h2h3' }, { san: 'g3', uci: 'g2g3' }, { san: 'Kh1', uci: 'g1h1' }]) {
        const res = analyzeStrategicConcepts({
            fen: carlsbadFen,
            bestMove: kMove,
            question: `Should I start the minority attack now or play ${kMove.san}?`
        });
        assert.ok(
            !res.concepts.some(c => c.id === 'minority_attack'),
            `minority_attack must NOT fire on kingside move ${kMove.san}, got: ${res.concepts.map(c => c.id).join(', ')}`
        );
        for(const c of res.concepts) {
            assert.doesNotMatch(c.explanation, new RegExp(`Launch the minority attack with ${kMove.san}`, 'i'));
        }
    }
});

test('11. ignore_fake_threat_castle fires on Turn 1 (priority 98) even when student only asks about passive e3 without naming O-O-O', () => {
    // Black Nc6 + Bg7 attack d4 twice; O-O-O is within 35 cp (or #1) and after Nxd4, White has tactical counterstrike
    const fen = 'r1bq1rk1/ppp1ppbp/2n3p1/8/3P4/2N2N1P/PPP1BPP1/R1BQK2R w KQ - 0 9';
    const resTop2Castle = analyzeStrategicConcepts({
        fen,
        bestMove: { san: 'Be3', cp: 70 },
        topMoves: [{ san: 'Be3', cp: 70 }, { san: 'O-O', cp: 55 }],
        askedMoveSan: 'd5',
        question: 'Black just attacked my d4-pawn twice with Nc6! Do I have to play a passive move like Be3 to defend d4?'
    });
    const fakeThreatConcept = resTop2Castle.concepts.find(c => c.id === 'ignore_fake_threat_castle');
    assert.ok(fakeThreatConcept, 'expected ignore_fake_threat_castle to fire when O-O is within 35 cp of #1');
    assert.ok(fakeThreatConcept.priority >= 98, `expected priority >= 98, got ${fakeThreatConcept.priority}`);
    assert.equal(fakeThreatConcept.recommendedMove, 'O-O');

    // Direct O-O-O #1 where Black attacks d4 twice and student asks about passive e3 without mentioning castling
    const qCastleFen = 'r1bq1rk1/ppp1pp1p/2n3p1/4Q3/3P4/2N2N2/PPP1PPPP/R3KB1R w KQ - 0 10';
    const resTurn1 = analyzeStrategicConcepts({
        fen: qCastleFen,
        bestMove: { san: 'O-O-O', uci: 'e1c1', cp: 120 },
        askedMoveSan: 'e3',
        question: 'Black just attacked my d4-pawn twice with Nc6! Do I have to play a passive move like e3 to defend d4?'
    });
    assert.equal(resTurn1.primaryConcept?.id, 'ignore_fake_threat_castle');
    assert.ok(resTurn1.primaryConcept.priority >= 98);
    assert.equal(resTurn1.primaryConcept.recommendedMove, 'O-O-O');
    assert.equal(resTurn1.primaryConcept.avoidMove, 'e3');
});

test('12. poisoned_pawn_vs_development (Priority 97) outranks attacked_piece_rescue_plan (92) and weaves safe retreat', () => {
    // Black king uncastled on e8, Black queen on a4 attacked by White Bc2; c4 is undefended; student asks Qxc4 instead of safe retreat Qd7
    const fen = 'r1b1kbnr/pp2pppp/3p4/8/q1P5/8/PPB1PPPP/RNBQK1NR b KQkq - 0 6';
    const res = analyzeStrategicConcepts({
        fen,
        playerColor: 'b',
        bestMove: { san: 'Qd7', uci: 'a4d7', cp: 10 },
        askedMoveSan: 'Qxc4',
        askedMoveEval: { verdict: 'mistake', deltaCp: -130 },
        question: 'My queen is attacked — can I grab the hanging c4 pawn with Qxc4?'
    });
    assert.equal(res.primaryConcept?.id, 'poisoned_pawn_vs_development');
    assert.ok(res.primaryConcept.priority >= 97, `expected priority >= 97, got ${res.primaryConcept.priority}`);
    assert.equal(res.primaryConcept.recommendedMove, 'Qd7');
    assert.equal(res.primaryConcept.avoidMove, 'Qxc4');
    assert.match(res.primaryConcept.explanation, /poisoned pawn.*Qxc4/i);
    assert.match(res.primaryConcept.explanation, /attacked queen safely back with Qd7/i);
});

test('13. Kill generic endgame coordination Socratic cue and eliminate "sleeping piece/teammates" in Socratic cues', () => {
    const resEndgame = analyzeStrategicConcepts({
        fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 40',
        bestMove: { san: 'Kf1', uci: 'g1f1' },
        eloBand: '0-600',
        question: 'How should I play this endgame?'
    });
    for(const c of resEndgame.concepts) {
        assert.doesNotMatch(c.socraticCue, /coordinate to support your pawns/i);
    }
    assert.equal(resEndgame.primaryConcept?.socraticCue || '', '');

    // Opening castle safety Socratic cue uses "undeveloped" instead of "sleeping"
    const resCastle = analyzeStrategicConcepts({
        fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
        bestMove: { san: 'O-O', cp: 40 },
        askedMoveSan: 'h4',
        eloBand: '1000-1300'
    });
    for(const c of resCastle.concepts) {
        assert.doesNotMatch(c.socraticCue, /sleeping\s+(?:piece|teammate|minor|knight)/i);
    }
});

test('14. General concept upgrades: pinned attraction sac, bishop-pair loose pawn, backward-pawn restraint, dynamics-vs-statics, flank-hook g3 & wording polishes', () => {
    // 14a: removing_defender_deflection_attraction detects pinned Bg7 on g7 pinned to Kg8 by Qg6 (Qh7+ allows Kf8, Re7 guards f7, so Rh8+! Kxh8 Qh7#)
    const resPinSac = analyzeStrategicConcepts({
        fen: '6k1/4rpb1/6Q1/8/8/8/2B5/6KR w - - 0 30',
        bestMove: { san: 'Rh8+', uci: 'h1h8', mate: 2, pvSan: ['Rh8+', 'Kxh8', 'Qh7#'] },
        question: 'How does White win immediately?'
    });
    assert.equal(resPinSac.primaryConcept?.id, 'removing_defender_deflection_attraction');
    assert.match(resPinSac.primaryConcept.explanation, /bishop on g7 is pinned to their king on g8 by your queen on g6 and cannot capture/i);
    assert.match(resPinSac.primaryConcept.explanation, /Kxh8.*Qh7#/i);

    // 14b: dont_lock_center_with_bishop_pair (Priority 95) explains both keeping lines open & defending loose c5 pawn
    // Black holds the bishop pair (Bc8 + Bg7 vs White's single Bf1); f5 closes lines AND drops loose c5 to dxc5; Qb6 defends c5!
    const resBpLooseValid = analyzeStrategicConcepts({
        fen: 'r1bqk2r/pp4bp/4pp2/2p5/3PP3/2N2N2/PP3PPP/R2QKB1R b KQkq - 0 8',
        playerColor: 'b',
        bestMove: { san: 'Qb6', uci: 'd8b6', cp: 20 },
        askedMoveSan: 'f5',
        askedMoveEval: { verdict: 'mistake', deltaCp: -140 },
        question: 'Should I push f5 here?'
    });
    assert.equal(resBpLooseValid.primaryConcept?.id, 'dont_lock_center_with_bishop_pair');
    assert.ok(resBpLooseValid.primaryConcept.priority >= 95);
    assert.match(resBpLooseValid.primaryConcept.explanation, /bishop pair/i);
    assert.match(resBpLooseValid.primaryConcept.explanation, /c5-pawn.*dxc5/i);
    assert.match(resBpLooseValid.primaryConcept.explanation, /Qb6/);

    // 14c: backward_pawn_blockade restraint (Na4 restraining c5 & clearing c-file vs premature Qa4 met by Bd7)
    const resRestraintClean = analyzeStrategicConcepts({
        fen: 'r1bq1rk1/3nbppp/p1p1pn2/1p1p4/3P4/2NBPN2/PP3PPP/2RQ1RK1 w - - 0 12',
        bestMove: { san: 'Na4', uci: 'c3a4', cp: 70 },
        askedMoveSan: 'Qa4',
        askedMoveEval: { verdict: 'inaccuracy', deltaCp: -65 },
        question: 'Should I attack c6 right away with Qa4?'
    });
    assert.equal(resRestraintClean.primaryConcept?.id, 'backward_pawn_blockade');
    assert.ok(resRestraintClean.primaryConcept.priority >= 92);
    assert.match(resRestraintClean.primaryConcept.explanation, /Na4 restrains their c5 freeing break first/i);
    assert.match(resRestraintClean.primaryConcept.explanation, /clearing the c-file for your rook/i);

    // 14d: development_lead_open_center dynamics-vs-statics (f5 break vs uncastled Ke8 while student asks quiet Be3)
    const resDyn = analyzeStrategicConcepts({
        fen: 'r1bqk2r/pp1nbppp/2p1p3/3p4/3P1P2/2N2N2/PPP3PP/R1BQ1RK1 w kq - 0 10',
        bestMove: { san: 'f5', uci: 'f4f5', cp: 90 },
        askedMoveSan: 'Be3',
        askedMoveEval: { verdict: 'inaccuracy', deltaCp: -55 },
        question: 'Should I develop quietly with Be3?'
    });
    assert.equal(resDyn.primaryConcept?.id, 'development_lead_open_center');
    assert.ok(resDyn.primaryConcept.priority >= 90);
    assert.match(resDyn.primaryConcept.explanation, /Don't play quietly with Be3 while their king is still stuck on e8/i);
    assert.match(resDyn.primaryConcept.explanation, /convert your dynamic lead immediately with f5/i);

    // 14e: blunt_kingside_pawn_storm explicitly rejects flank-hook h3 before recommending g3
    const resBlunt = analyzeStrategicConcepts({
        fen: 'r1bq1rk1/pp1n3p/2p1p3/3p1pp1/3P4/2N2N2/PPP1BPPP/R2Q1RK1 w - - 0 15',
        bestMove: { san: 'g3', uci: 'g2g3', cp: 50 },
        askedMoveSan: 'h3',
        askedMoveEval: { verdict: 'mistake', deltaCp: -100 },
        question: 'Should I push h3 to stop their kingside attack?'
    });
    assert.equal(resBlunt.primaryConcept?.id, 'blunt_kingside_pawn_storm');
    assert.ok(resBlunt.primaryConcept.priority >= 95);
    assert.match(resBlunt.primaryConcept.explanation, /Skip h3 — pushing h3 hands them a hook to pry open your kingside with g4/i);
    assert.match(resBlunt.primaryConcept.explanation, /preventive move g3/i);

    // 14f: Wording polishes
    // (i) opening_tempo_punishment NEVER calls Qe2 "rapid development"
    const resTempoQ = analyzeStrategicConcepts({
        fen: 'rnbqkb1r/ppp1pppp/3p1n2/8/2P1PP2/2N4P/PP1P2P1/R1BQKBNR w KQkq - 0 5',
        bestMove: { san: 'e5', uci: 'e4e5', pvSan: ['e5', 'Ng8', 'Qe2'] },
        question: 'Why push e5?'
    });
    const tempoQ = resTempoQ.concepts.find(c => c.id === 'opening_tempo_punishment');
    assert.ok(tempoQ);
    assert.doesNotMatch(tempoQ.explanation, /rapid development like Qe2/i);

    // (ii) weak_color_complex_battery recognizes Qd2+Be3 ALREADY lined up for Bh6
    const resBattery = analyzeStrategicConcepts({
        fen: 'r1bq1rk1/pp1nppbp/3p1np1/8/3NP3/2N1B3/PPPQ1PPP/R3KB1R w KQ - 0 9',
        bestMove: { san: 'O-O-O', uci: 'e1c1', cp: 80 },
        question: 'How do I crack their fianchetto kingside?'
    });
    const batConcept = resBattery.concepts.find(c => c.id === 'weak_color_complex_battery');
    assert.ok(batConcept, 'expected weak_color_complex_battery');
    assert.match(batConcept.explanation, /your queen-and-bishop battery is already lined up for Bh6/i);
    assert.doesNotMatch(batConcept.explanation, /build a queen-and-bishop battery/i);

    // (iii) castling_rules_myth never says "100% completely legal" & philidor_defense never says "rear checks from behind"
    const resCastleMyth = analyzeStrategicConcepts({
        fen: 'r2qk2r/pb3ppp/4pn2/8/8/2N5/PPPB1P1P/R2QK2R w KQkq - 0 10',
        bestMove: { san: 'Rg1', cp: 40 },
        question: 'My rook is attacked, can I still castle?'
    });
    assert.doesNotMatch(resCastleMyth.primaryConcept.explanation, /100% completely legal/i);

    const resPhil = analyzeStrategicConcepts({
        fen: '4k3/7R/8/4K3/4P3/8/8/1r6 b - - 0 1',
        bestMove: { san: 'Rb6', cp: 0 }
    });
    assert.doesNotMatch(resPhil.primaryConcept.explanation, /rear checks from behind/i);
    assert.doesNotMatch(resPhil.primaryConcept.habit, /rear checks from behind/i);
});
