import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';
import {
    analyzeRefutation,
    classifyMoveVerdict,
    describeVerifiedMoveReason,
    detectMoveFork,
    detectPinnedDefenderOnTarget,
    detectRecaptureForkTactic,
    probeCausalTruth,
    verifyForkDoubleAttackLoss
} from '../app/assets/engines/pena-v2/causal-why.js';
import { parseUserTopic } from '../app/assets/engines/pena-v2/dialogue-state.js';

function makeMockEngine(tableByBoardPlacement) {
    return {
        async analyze(fen) {
            const key = String(fen || '').trim().split(/\s+/).slice(0, 2).join(' ');
            const lines = tableByBoardPlacement[key];
            return Array.isArray(lines) ? lines : [];
        }
    };
}

test('Fix 1a: slower forced mate candidate never says seizing the initiative and flags isSlowerMate cleanly', async () => {
    // White: Kg1, Qg6, Rh7, pawns a2,b2,c2; Black: Kg8, Bg7, Ra8, pawns f7,a7,b7
    // Rh8+ forces Kxh8 (Bg7 is pinned to Kg8 by Qg6!), then Qh7# (mate in 2).
    // Wait: let's also have Qh7+ legal (from h7? No, let's put Q on e4/f5/g6 -> Qg6 to h7 is legal!).
    // With Qg6 and Rh7? Qh7+ is blocked by Rh7; put Rh4 so Rh8+ isn't blocked:
    // Better: White Kg1, Qg6, Rh4, pawns a2,b2; Black Kg8, Bg7, Ra8, pawns a7,b7,c7.
    // On this board:
    //   - Rh8+! (h4->h8) is mate in 2 (1.Rh8+ Kxh8 2.Qh7#; Bg7 is pinned to Kg8 by Qg6!)
    //   - Qh7+ (g6->h7) is legal, Black replies Kf8, still forced mate for White in 9 (slower mate).
    const baseFen = 'r5k1/ppp3b1/6Q1/8/7R/8/PP6/6K1 w - - 0 1';
    const bAfterQh7 = new Chess(baseFen);
    assert.ok(bAfterQh7.move('Qh7+'), 'Qh7+ must be legal');
    const afterQh7Fen = bAfterQh7.fen();

    const baseKey = baseFen.split(/\s+/).slice(0, 2).join(' ');
    const afterQh7Key = afterQh7Fen.split(/\s+/).slice(0, 2).join(' ');

    // Direct analyzeRefutation check when opponent is getting mated (mate < 0)
    const refMate = analyzeRefutation(
        afterQh7Fen,
        { move: 'g8f8', pv: ['g8f8'], depth: 12, score: { cp: null, mate: -8 } },
        'w',
        'w',
        { baseFen, movedSan: 'Qh7+' }
    );
    assert.equal(refMate.motif, 'FORCED_ESCAPE');
    assert.doesNotMatch(refMate.summary, /seizing the initiative|wins|runs into trouble/i);
    assert.match(refMate.summary, /slips away with Kf8/i);

    // Direct analyzeRefutation check even at shallow depth (-650 cp, king escaping check)
    const refDeepCp = analyzeRefutation(
        afterQh7Fen,
        { move: 'g8f8', pv: ['g8f8'], depth: 10, score: { cp: -650, mate: null } },
        'w',
        'w',
        { baseFen, movedSan: 'Qh7+' }
    );
    assert.doesNotMatch(refDeepCp.summary, /seizing the initiative/i);

    // Full probeCausalTruth counterfactual check for slower mate candidate Qh7+ vs Rh8+
    const engine = makeMockEngine({
        [baseKey]: [
            { move: 'h4h8', pv: ['h4h8', 'g8h8', 'g6h7'], depth: 12, score: { cp: null, mate: 2 } },
            { move: 'g6h7', pv: ['g6h7', 'g8f8'], depth: 12, score: { cp: null, mate: 9 } }
        ],
        [afterQh7Key]: [
            { move: 'g8f8', pv: ['g8f8'], depth: 12, score: { cp: null, mate: -8 } }
        ]
    });

    const result = await probeCausalTruth({
        fen: baseFen,
        playerColor: 'w',
        question: 'What about Qh7+?',
        engine,
        depth: 12
    });

    assert.ok(result.counterfactual, 'counterfactual should be populated for Qh7+');
    assert.equal(result.counterfactual.askedSan, 'Qh7+');
    assert.equal(result.counterfactual.verdict, 'slower_mate');
    assert.equal(result.counterfactual.isSlowerMate, true);
    assert.equal(result.counterfactual.askedMateIn, 9);
    assert.equal(result.counterfactual.bestMateIn, 2);
    assert.equal(result.counterfactual.refutation, null);
    assert.equal(result.counterfactual.refutationSummary, '');
    assert.match(
        result.counterfactual.comparisonSummary,
        /Qh7\+ still wins by force, though Black slips away with Kf8 for a longer chase — Rh8\+ finishes much faster!/
    );
    assert.doesNotMatch(result.counterfactual.comparisonSummary, /seizing the initiative|skipping Qh7\+|runs into trouble/i);

    // classifyMoveVerdict must also never label a +650 cp move as a blunder when beforeMate > 0
    assert.notEqual(
        classifyMoveVerdict({ deltaCp: -9330, evalBeforeCp: 9980, evalAfterCp: 650, beforeMate: 2, afterMate: null }),
        'blunder'
    );
});

test('Fix 1b: detectPinnedDefenderOnTarget identifies absolutely pinned defender on sacrifice square', async () => {
    // White: Kg1, Qg6, Rh4; Black: Kg8, Bg7, Ra8 -> after Rh8+, Bg7 geometrically attacks h8
    // but is absolutely pinned to Kg8 by Qg6, forcing Kxh8.
    const baseFen = 'r5k1/ppp3b1/6Q1/8/7R/8/PP6/6K1 w - - 0 1';
    const bAfterRh8 = new Chess(baseFen);
    assert.ok(bAfterRh8.move('Rh8+'), 'Rh8+ must be legal');
    const afterRh8Fen = bAfterRh8.fen();

    const pinnedDef = detectPinnedDefenderOnTarget(afterRh8Fen, 'h8', 'b');
    assert.ok(pinnedDef, 'Bg7 should be detected as pinned defender on h8');
    assert.equal(pinnedDef.piece, 'b');
    assert.equal(pinnedDef.square, 'g7');
    assert.equal(pinnedDef.pinnerPiece, 'q');
    assert.equal(pinnedDef.pinnerSquare, 'g6');
    assert.equal(pinnedDef.kingSquare, 'g8');
    assert.equal(pinnedDef.isAbsolute, true);
    assert.match(pinnedDef.summary, /Bg7 cannot capture on h8 because it is pinned to Kg8 by Qg6/i);

    // Negative control: remove Qg6 -> Bg7 is NOT pinned, can legally play Bxh8
    const unpinnedFen = 'r5kR/ppp3b1/8/8/8/8/PP6/6K1 b - - 1 1';
    assert.equal(detectPinnedDefenderOnTarget(unpinnedFen, 'h8', 'b'), null);

    // Exposed cleanly on bestMove & counterfactual.bestAlternativePinnedDefender in probeCausalTruth
    const baseKey = baseFen.split(/\s+/).slice(0, 2).join(' ');
    const bAfterQh7 = new Chess(baseFen);
    bAfterQh7.move('Qh7+');
    const afterQh7Key = bAfterQh7.fen().split(/\s+/).slice(0, 2).join(' ');

    const engine = makeMockEngine({
        [baseKey]: [
            { move: 'h4h8', pv: ['h4h8', 'g8h8', 'g6h7'], depth: 12, score: { cp: null, mate: 2 } }
        ],
        [afterQh7Key]: [
            { move: 'g8f8', pv: ['g8f8'], depth: 12, score: { cp: null, mate: -8 } }
        ]
    });

    const result = await probeCausalTruth({
        fen: baseFen,
        playerColor: 'w',
        question: 'What about Qh7+?',
        engine,
        depth: 12
    });
    assert.equal(result.bestMove?.pinnedDefenderOnTarget?.square, 'g7');
    assert.equal(result.bestMove?.pinnedDefenderOnTarget?.pinnerSquare, 'g6');
    assert.equal(result.counterfactual?.bestAlternativePinnedDefender?.square, 'g7');
});

test('Fix 2: verifyForkDoubleAttackLoss blocks phantom "leaves ... to fall next" when a safe retreat saves the second target', () => {
    // Fake fork: White plays Qe4 (from e2) attacking undefended Be6 and undefended Nc6,
    // EXCEPT Black has Be6-d7 (retreating safely AND defending Nc6!) — so moving Be6 out of danger
    // does NOT leave Nc6 to fall next!
    const beforeFakeQe4 = 'r4rk1/p5pp/2n1b3/8/8/8/PP2QPPP/R4RK1 w - - 0 1';
    const bFake2 = new Chess(beforeFakeQe4);
    const qe4 = bFake2.move('Qe4');
    assert.ok(qe4);
    const rawFork = detectMoveFork(bFake2, qe4, 'w');
    assert.ok(rawFork, 'static detectMoveFork sees Qe4 attacking undefended Be6 and Nc6');
    // Moving Be6 -> Bd7 is safe AND defends Nc6, so moving Be6 does NOT leave Nc6 to fall!
    assert.equal(verifyForkDoubleAttackLoss(bFake2.fen(), rawFork, 'b'), false);

    const fakeRef = analyzeRefutation(
        beforeFakeQe4,
        { move: 'e2e4', pv: ['e2e4', 'e6d7'], depth: 10, score: { cp: 30, mate: null } },
        'b',
        'w'
    );
    assert.doesNotMatch(fakeRef.secondTurnDepth || '', /out of danger leaves .* to fall next/i);
    assert.notEqual(fakeRef.motif, 'FORK');

    // Positive control: Genuine royal knight fork Nxc7+ attacking Ke8 and Ra8 — every legal king move leaves Ra8 hanging!
    const beforeRealFork = 'r3k2r/ppp2ppp/8/1N6/8/8/PPP2PPP/R3K2R w KQkq - 0 1';
    const bReal = new Chess(beforeRealFork);
    const nc7 = bReal.move('Nxc7+');
    assert.ok(nc7);
    const realFork = detectMoveFork(bReal, nc7, 'w');
    assert.ok(realFork);
    assert.equal(verifyForkDoubleAttackLoss(bReal.fen(), realFork, 'b'), true);

    const realRef = analyzeRefutation(
        beforeRealFork,
        { move: 'b5c7', pv: ['b5c7', 'e8d8', 'c7a8'], depth: 10, score: { cp: 500, mate: null } },
        'b',
        'w'
    );
    assert.equal(realRef.motif, 'FORK');
    assert.match(realRef.secondTurnDepth, /Moving their king on e8 out of danger leaves their rook on a8 to fall next/i);
});

test('Fix 3: null-move threat never misattributes a trade recapture (Bxf6 gxf6) as losing your bishop', () => {
    // Position where it's Black's turn (null-move flipped from White's turn):
    // Black plays 1...Nxe5 (capturing White's e5 pawn, defended by Nf3 so static SEE = 0),
    // White trades 2.Bxf6, Black recaptures 2...gxf6.
    // Net loss for White is ONLY 1 pawn (e5), NOT White's bishop!
    const nullFen = 'r2q1rk1/ppp2ppp/2nb1n2/4P1B1/8/5N2/PPP2PPP/RN1Q1RK1 b - - 0 1';
    // Verify sequence is legal: 1...Nxe5 2.Bxf6 gxf6
    const checkSim = new Chess(nullFen);
    assert.ok(checkSim.move('Nxe5'));
    assert.ok(checkSim.move('Bxf6'));
    assert.ok(checkSim.move('gxf6'));

    const threat = analyzeRefutation(
        nullFen,
        { move: 'c6e5', pv: ['c6e5', 'g5f6', 'g7f6'], depth: 10, score: { cp: 150, mate: null } },
        'w',
        'w',
        { isNullMoveThreat: true }
    );

    assert.doesNotMatch(threat.summary, /gxf6/i, 'must not blame equal recapture gxf6');
    assert.doesNotMatch(threat.summary, /loss of your bishop/i, 'must not hallucinate losing a bishop when net loss is 1 pawn');
    assert.match(threat.summary, /threatens Nxe5/i);
    assert.match(threat.summary, /pawn on e5/i);

    // Direct winning capture (dxc4 winning an undefended pawn) narrates directly
    const directCapFen = 'r1bqkbnr/ppp2ppp/2n5/3p4/2P5/5N2/PP1PPPPP/RNBQKB1R b KQkq - 0 1';
    const directThreat = analyzeRefutation(
        directCapFen,
        { move: 'd5c4', pv: ['d5c4'], depth: 10, score: { cp: 140, mate: null } },
        'w',
        'w',
        { isNullMoveThreat: true }
    );
    assert.match(directThreat.summary, /Black threatens dxc4, winning your (?:undefended )?pawn on c4/i);
    assert.doesNotMatch(directThreat.summary, /leading to/i);
});

test('Fix 4a: natural-language check and square candidate questions resolve to legal SAN in dialogue-state.js', () => {
    // White: Kg1, Qd5, pawns f4, a2; Black: Kg8, pawns f7, g7, h6 (luft so Qa8+ is check, not #)
    // Qa8+ is legal check on a8; f5 is legal quiet pawn push.
    const fen = '6k1/5pp1/7p/3Q4/5P2/8/P7/6K1 w - - 0 1';

    const checkPrompts = [
        'What about checking on a8?',
        'Should I give check on a8?',
        'Should I give a check at a8?',
        'Can I check at a8?',
        'Can I move my queen to a8?',
        'Can I put my queen on a8?',
        'What about queen to a8?'
    ];
    for (const q of checkPrompts) {
        const topic = parseUserTopic(q, { fen, playerColor: 'w' });
        assert.equal(topic.askedSan, 'Qa8+', `Prompt "${q}" should resolve to Qa8+`);
        assert.deepEqual(topic.explicitCandidates, ['Qa8+'], `Prompt "${q}" should populate explicitCandidates`);
        assert.equal(topic.askedMove?.move?.san, 'Qa8+', `Prompt "${q}" should populate askedMove`);
    }

    const pushTopic = parseUserTopic('What about pushing f5?', { fen, playerColor: 'w' });
    assert.equal(pushTopic.askedSan, 'f5');
    assert.deepEqual(pushTopic.explicitCandidates, ['f5']);
});

test('Fix 4a-end2end: probeCausalTruth resolves natural-language check and queen-move candidates without topic', async () => {
    const fen = '6k1/5pp1/7p/3Q4/5P2/8/P7/6K1 w - - 0 1';
    const afterQa8 = new Chess(fen);
    afterQa8.move('Qa8+');
    const engine = makeMockEngine({
        [fen.split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'd5a8', pv: ['d5a8', 'g8h7'], depth: 10, score: { cp: 800, mate: null } }
        ],
        [afterQa8.fen().split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'g8h7', pv: ['g8h7'], depth: 10, score: { cp: -800, mate: null } }
        ]
    });

    for (const q of ['What about checking on a8?', 'Should I give check on a8?', 'Can I put my queen on a8?', 'What about queen to a8?']) {
        const res = await probeCausalTruth({ fen, playerColor: 'w', question: q, engine, depth: 10 });
        assert.equal(res.counterfactual?.askedSan, 'Qa8+', `probeCausalTruth("${q}") should resolve Qa8+`);
    }
});

test('Fix 4b: never emit "Their bxc6 move is solid." on Turn 2 follow-ups or mismatched playedMove', async () => {
    // Transition: beforeFen -> fen via Black's ...bxc6
    const beforeFen = 'r1bqk2r/pp1ppppp/2N2n2/8/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 1';
    const bAfter = new Chess(beforeFen);
    const played = bAfter.move('bxc6');
    assert.ok(played);
    const fen = bAfter.fen();

    const beforeKey = beforeFen.split(/\s+/).slice(0, 2).join(' ');
    const fenKey = fen.split(/\s+/).slice(0, 2).join(' ');
    const engine = makeMockEngine({
        [beforeKey]: [{ move: 'b7c6', pv: ['b7c6'], depth: 10, score: { cp: 0, mate: null } }],
        [fenKey]: [{ move: 'b1c3', pv: ['b1c3'], depth: 10, score: { cp: 10, mate: null } }]
    });

    // Turn 2 follow-up asking about plan/piece (NOT asking about bxc6)
    const turn2 = await probeCausalTruth({
        fen,
        beforeFen,
        playerColor: 'w',
        question: 'Where should I develop my pieces now?',
        previousTurns: [{ question: 'What happened?', coachReply: 'They recaptured on c6.' }],
        engine,
        depth: 10
    });
    assert.equal(
        turn2.verifiedFacts.some(f => /Their bxc6 move is solid/i.test(f)),
        false,
        'Turn 2 follow-up must not emit "Their bxc6 move is solid."'
    );

    // Mismatched / illegal playedMove passed on static position where beforeFen === fen
    const staticRes = await probeCausalTruth({
        fen,
        beforeFen: fen,
        playedMove: played,
        playerColor: 'w',
        question: 'What is my plan here?',
        engine,
        depth: 10
    });
    assert.equal(
        staticRes.verifiedFacts.some(f => /bxc6/i.test(f)),
        false,
        'Stale/mismatched playedMove on unchanged board must be ignored'
    );
});

test('Fix 5: retreating a bishop along the same diagonal (Bc5->Bb6) or passive f2 x-ray never fires bogus pin refutation', () => {
    // White just played h3; Black already has Bc5 eyeing f2 -> Kg1.
    // Black replies Bb6 (same a7-g1 diagonal!). Must NOT claim "Bb6, pinning your pawn on f2 to your king on g1"!
    const afterH3Fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N1P/PPP2PP1/RNBQ1RK1 b - - 0 1';
    const refBb6 = analyzeRefutation(
        afterH3Fen,
        { move: 'c5b6', pv: ['c5b6'], depth: 10, score: { cp: 20, mate: null } },
        'w',
        'w',
        { movedSan: 'h3' }
    );
    assert.notEqual(refBb6.motif, 'PIN');
    assert.doesNotMatch(refBb6.summary, /pinning your pawn on f2/i);

    // Even when a bishop newly moves to c5 eyeing passive shielded f2 -> Kg1, do not inflate into a dramatic pin refutation
    const beforeBc5Fen = 'r1bq1rk1/ppp1bppp/2np1n2/4p3/2B1P3/3P1N1P/PPP2PP1/RNBQ1RK1 b - - 0 1';
    const refBc5 = analyzeRefutation(
        beforeBc5Fen,
        { move: 'e7c5', pv: ['e7c5'], depth: 10, score: { cp: 15, mate: null } },
        'w',
        'w',
        { movedSan: 'h3' }
    );
    assert.notEqual(refBc5.motif, 'PIN');
    assert.doesNotMatch(refBc5.summary, /pinning your pawn on f2/i);

    // Positive control: genuine new tactical pin (Bg4 pinning Nf3 to Qd1) IS still detected!
    const beforeBg4Fen = 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 1';
    const refBg4 = analyzeRefutation(
        beforeBg4Fen,
        { move: 'c8g4', pv: ['c8g4'], depth: 10, score: { cp: 60, mate: null } },
        'w',
        'w'
    );
    assert.equal(refBg4.motif, 'PIN');
    assert.match(refBg4.summary, /pinning your knight on f3 to your queen on d1/i);
});

test('v22 Fix 1: natural-language extraction resolves "check from a8" and "queen grab the b7 pawn with check"', async () => {
    // 1a. "check from a8", "checking from a8", "attack from a8", "move from d5 to a8" -> Qa8+
    const checkFen = '6k1/5pp1/7p/3Q4/5P2/8/P7/6K1 w - - 0 1';
    for (const q of [
        'How do I checkmate their king right now? Should I check from a8?',
        'Should I try checking from a8?',
        'Can I attack from a8?',
        'Should I move from d5 to a8?'
    ]) {
        const topic = parseUserTopic(q, { fen: checkFen, playerColor: 'w' });
        assert.equal(topic.askedSan, 'Qa8+', `dialogue-state should resolve "${q}" to Qa8+`);
        assert.deepEqual(topic.explicitCandidates, ['Qa8+']);
    }

    const afterQa8 = new Chess(checkFen);
    afterQa8.move('Qa8+');
    const checkEngine = makeMockEngine({
        [checkFen.split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'd5a8', pv: ['d5a8', 'g8h7'], depth: 10, score: { cp: 800, mate: null } }
        ],
        [afterQa8.fen().split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'g8h7', pv: ['g8h7'], depth: 10, score: { cp: -800, mate: null } }
        ]
    });
    const checkProbe = await probeCausalTruth({
        fen: checkFen,
        playerColor: 'w',
        question: 'How do I checkmate their king right now? Should I check from a8?',
        engine: checkEngine,
        depth: 10
    });
    assert.equal(checkProbe.counterfactual?.askedSan, 'Qa8+');

    // 1b. "Should my queen grab the b7 pawn with check, or is there a safer capture?"
    // Place BOTH a White queen (f3) AND a White bishop (a6) able to capture b7 (with Black king on g7 so ONLY Qxb7+ gives check along rank 7).
    const grabFen = '8/1p4k1/B7/8/8/5Q2/8/4K3 w - - 0 1';
    const verifyGrab = new Chess(grabFen);
    const legalSans = verifyGrab.moves();
    assert.ok(legalSans.includes('Qxb7+'), 'Qxb7+ must be legal');
    assert.ok(legalSans.includes('Bxb7'), 'Bxb7 must also be legal as disambiguation test');

    for (const q of [
        'Should my queen grab the b7 pawn with check, or is there a safer capture?',
        'Can the queen snatch the b7 pawn with check?',
        'Should my queen win b7 with check?',
        'Should my queen eat the b7 pawn?'
    ]) {
        const topic = parseUserTopic(q, { fen: grabFen, playerColor: 'w' });
        assert.equal(topic.askedSan, 'Qxb7+', `dialogue-state should resolve "${q}" to Qxb7+`);
        assert.equal(topic.intent, 'candidate_move');
    }

    const afterQxb7 = new Chess(grabFen);
    afterQxb7.move('Qxb7+');
    const grabEngine = makeMockEngine({
        [grabFen.split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'a6b7', pv: ['a6b7'], depth: 10, score: { cp: 900, mate: null } },
            { move: 'f3b7', pv: ['f3b7', 'g7f6'], depth: 10, score: { cp: 880, mate: null } }
        ],
        [afterQxb7.fen().split(/\s+/).slice(0, 2).join(' ')]: [
            { move: 'g7f6', pv: ['g7f6'], depth: 10, score: { cp: -880, mate: null } }
        ]
    });
    const grabProbe = await probeCausalTruth({
        fen: grabFen,
        playerColor: 'w',
        question: 'Should my queen grab the b7 pawn with check, or is there a safer capture?',
        engine: grabEngine,
        depth: 10
    });
    assert.equal(grabProbe.counterfactual?.askedSan, 'Qxb7+');
});

test('v22 Fix 2: never hallucinate phantom cxd5 fork on vacated recapture square or emit bare present-tense hypothetical fork', async () => {
    // 2a. d5 is EMPTY; White has c4 pawn and Nc3; Black has Be6 and Nc6.
    // After Nd5, Bxd5 vacates e6 so cxd5 ONLY attacks Nc6 (and Nxd5 vacates c6 so cxd5 ONLY attacks Be6).
    const baseFen = 'r2q1rk1/pp3ppp/2n1b3/8/2P5/2N5/PP3PPP/R2Q1RK1 w - - 0 1';
    const bAfterNd5 = new Chess(baseFen);
    const nd5 = bAfterNd5.move('Nd5');
    assert.ok(nd5, 'Nd5 must be legal');
    assert.equal(
        detectRecaptureForkTactic(baseFen, bAfterNd5.fen(), nd5, 'w', 'w', 'Bxd5'),
        null,
        'Bxd5 vacates e6 so cxd5 can NEVER fork Be6 and Nc6'
    );
    assert.equal(
        detectRecaptureForkTactic(baseFen, bAfterNd5.fen(), nd5, 'w', 'w', 'Nxd5'),
        null,
        'Nxd5 vacates c6 so cxd5 can NEVER fork Be6 and Nc6'
    );

    // 2b. Even if Black ALSO has Nf6 (so Nf6xd5 would leave both Be6 and Nc6 on board),
    // Black still has equal-value Bxd5 / Nc6xd5 that completely avoid any fork!
    const withNf6Fen = 'r2q1rk1/pp3ppp/2n1bn2/8/2P5/2N5/PP3PPP/R2Q1RK1 w - - 0 1';
    const bAfterNd5Nf6 = new Chess(withNf6Fen);
    const nd5b = bAfterNd5Nf6.move('Nd5');
    assert.ok(nd5b);
    assert.equal(
        detectRecaptureForkTactic(withNf6Fen, bAfterNd5Nf6.fen(), nd5b, 'w', 'w', 'Nxd5'),
        null,
        'Must not claim forced recapture fork when opponent has equal-value Bxd5/Nc6xd5 avoiding any fork'
    );

    // 2c. Positive control: real Center Fork Trick (4...Nxe4 5.Nxe4 d5! forking Bc4 and Ne4) uses conditional wording
    const cftBefore = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 0 4';
    const bCft = new Chess(cftBefore);
    const nxe4 = bCft.move('Nxe4');
    assert.ok(nxe4);
    const cftHit = detectRecaptureForkTactic(cftBefore, bCft.fen(), nxe4, 'b', 'b', 'Nxe4');
    assert.ok(cftHit, 'genuine Center Fork Trick must still be detected');
    assert.match(cftHit.summary, /^if they take with Nxe4, d5 forks/i);

    // 2d. Hypothetical continuation where cxd5 is ONLY legal AFTER Nd5, Nxd5 (d5 is EMPTY on current root FEN!):
    // Must NEVER emit bare present-tense "cxd5 forks ..." without "After Nd5, Nxd5, " framing, and fork must not be exposed as root-legal.
    const hypoFen = 'r2q1rk1/pp3ppp/2n1bn2/8/2P5/2N5/PP3PPP/R2Q1RK1 w - - 0 1';
    const simHypo = new Chess(hypoFen);
    assert.ok(simHypo.move('Nd5'));
    assert.ok(simHypo.move('Nxd5'));
    const afterHypoKey = simHypo.fen().split(/\s+/).slice(0, 2).join(' ');
    const hypoRootKey = hypoFen.split(/\s+/).slice(0, 2).join(' ');
    const hypoEngine = makeMockEngine({
        [hypoRootKey]: [
            { move: 'f1e1', pv: ['f1e1'], depth: 10, score: { cp: 20, mate: null } }
        ],
        [afterHypoKey]: [
            { move: 'c4d5', pv: ['c4d5', 'c6d4'], depth: 10, score: { cp: 30, mate: null } }
        ]
    });
    const hypoRes = await probeCausalTruth({
        fen: hypoFen,
        playerColor: 'w',
        question: 'What happens if Nxd5 after Nd5?',
        priorCandidateLine: ['Nd5'],
        engine: hypoEngine,
        depth: 10
    });
    assert.ok(hypoRes.counterfactual?.isHypotheticalContinuation);
    assert.match(hypoRes.counterfactual.comparisonSummary, /^After Nd5, Nxd5,/i, 'hypothetical fork must be framed conditionally with "After ..."');
    assert.equal(hypoRes.counterfactual.fork, null, 'non-root-legal hypothetical fork must not leak as a root counterfactual.fork');
});

test('v22 Fix 3: never emit "finishes much faster" when bestMateIn >= askedMateIn (fl_05 K+Q mate check)', async () => {
    const fl05Fen = '4k3/8/8/5Q2/8/8/1K6/8 w - - 0 1';
    const afterQe6 = new Chess(fl05Fen);
    assert.ok(afterQe6.move('Qe6+'));

    const baseKey = fl05Fen.split(/\s+/).slice(0, 2).join(' ');
    const afterQe6Key = afterQe6.fen().split(/\s+/).slice(0, 2).join(' ');

    // Case A: Qe6+ is mate in 10 (afterMate = 9), Kc3 is engine #1 mate in 11 (bestMateIn = 11 >= askedMateIn = 10)
    const engineKingApproach = makeMockEngine({
        [baseKey]: [
            { move: 'b2c3', pv: ['b2c3', 'e8e7'], depth: 12, score: { cp: null, mate: 11 } },
            { move: 'f5e6', pv: ['f5e6', 'e8f8'], depth: 12, score: { cp: null, mate: 10 } }
        ],
        [afterQe6Key]: [
            { move: 'e8f8', pv: ['e8f8'], depth: 12, score: { cp: null, mate: -9 } }
        ]
    });
    const resKing = await probeCausalTruth({
        fen: fl05Fen,
        playerColor: 'w',
        question: 'Should I play Qe6+?',
        engine: engineKingApproach,
        depth: 12
    });
    assert.equal(resKing.counterfactual?.askedSan, 'Qe6+');
    assert.equal(resKing.counterfactual?.isFasterMateAlternative, false);
    assert.equal(resKing.counterfactual?.isSlowerMate, false);
    assert.doesNotMatch(resKing.counterfactual.comparisonSummary, /finishes much faster/i);
    assert.match(
        resKing.counterfactual.comparisonSummary,
        /Qe6\+ also forces checkmate, though walking your king in with Kc3 keeps the box tight and avoids pointless check-spam!/
    );

    // Case B: Equal mate depth (both mate in 10) with a non-king alternative (Qd5)
    const engineEqualNonKing = makeMockEngine({
        [baseKey]: [
            { move: 'f5d5', pv: ['f5d5', 'e8e7'], depth: 12, score: { cp: null, mate: 10 } },
            { move: 'f5e6', pv: ['f5e6', 'e8f8'], depth: 12, score: { cp: null, mate: 10 } }
        ],
        [afterQe6Key]: [
            { move: 'e8f8', pv: ['e8f8'], depth: 12, score: { cp: null, mate: -9 } }
        ]
    });
    const resNonKing = await probeCausalTruth({
        fen: fl05Fen,
        playerColor: 'w',
        question: 'Should I play Qe6+?',
        engine: engineEqualNonKing,
        depth: 12
    });
    assert.equal(resNonKing.counterfactual?.isFasterMateAlternative, false);
    assert.equal(resNonKing.counterfactual?.isSlowerMate, false);
    assert.doesNotMatch(resNonKing.counterfactual.comparisonSummary, /finishes much faster/i);
    assert.match(
        resNonKing.counterfactual.comparisonSummary,
        /Qe6\+ also forces checkmate, though Qd5 is a cleaner, simpler way to close the net!/
    );
});

test('v22 Fix 4: capture onto a defended square from an attacked square (Nxf8+) never claims "to safety"', async () => {
    // White knight on e6 is attacked by Black f7 pawn; Black has Bf8 defended by Rh8, and Black Kd7 is checked by Nxf8+ (SEE = 0).
    const tradeFen = '5b1r/3k1p2/4N3/8/8/8/8/4K3 w - - 0 1';
    const bTrade = new Chess(tradeFen);
    const nxf8 = bTrade.move('Nxf8+');
    assert.ok(nxf8, 'Nxf8+ must be legal');

    const tradeReason = describeVerifiedMoveReason(tradeFen, 'Nxf8+', 'w');
    assert.doesNotMatch(tradeReason, /to safety|rescues your attacked/i);
    assert.match(tradeReason, /trades your attacked knight on e6 for their bishop on f8 with check/i);

    // Non-checking defended capture (move King to c8 so Nxf8 is not check, still recaptured by Rh8)
    const quietTradeFen = '2k2b1r/5p2/4N3/8/8/8/8/4K3 w - - 0 1';
    const quietTradeReason = describeVerifiedMoveReason(quietTradeFen, 'Nxf8', 'w');
    assert.doesNotMatch(quietTradeReason, /to safety|rescues your attacked/i);
    assert.match(quietTradeReason, /trades your attacked knight on e6 for their bishop on f8$/i);

    // Winning capture (SEE > 0): attacked knight on e6 captures rook on f8 (defended by Kg8, SEE = 5 - 3 = +2 > 0)
    const winCapFen = '5rk1/5p2/4N3/8/8/8/8/4K3 w - - 0 1';
    const winCapReason = describeVerifiedMoveReason(winCapFen, 'Nxf8', 'w');
    assert.doesNotMatch(winCapReason, /to safety/i);
    assert.match(winCapReason, /wins their rook on f8 while escaping the attack on e6/i);

    // Positive control: safe non-capture retreat to unattacked square (Ng5) still says "moves the knight to safety"
    const safeRetreatReason = describeVerifiedMoveReason(tradeFen, 'Ng5', 'w');
    assert.match(safeRetreatReason, /moves the knight to safety/i);

    // Full probeCausalTruth: forbiddenClaims explicitly blocks claiming Nxf8+ rescues knight "to safety"
    const tradeKey = tradeFen.split(/\s+/).slice(0, 2).join(' ');
    const tradeEngine = makeMockEngine({
        [tradeKey]: [
            { move: 'e6f8', pv: ['e6f8', 'h8f8'], depth: 10, score: { cp: 0, mate: null } }
        ]
    });
    const probeRes = await probeCausalTruth({
        fen: tradeFen,
        playerColor: 'w',
        question: 'What is my best move here?',
        engine: tradeEngine,
        depth: 10
    });
    assert.match(probeRes.bestMove?.reason || '', /trades your attacked knight on e6 for their bishop on f8 with check/i);
    assert.ok(
        probeRes.forbiddenClaims.some(c => /Do NOT claim Nxf8\+ rescues your knight from e6 to safety on f8/i.test(c)),
        'forbiddenClaims must block false rescue-to-safety narration'
    );
});

test('v22 Fix 5: null-move threat scan prefers direct hanging-piece capture (dxc4, SEE >= 3) over roundabout trade (Nxe5)', async () => {
    // White's bishop on c4 is UNDEFENDED and attacked by Black's d5 pawn (dxc4, SEE = 3!).
    // Meanwhile, Black also has a roundabout multi-ply trade line 1...Nxe5 2.Bxf6 gxf6.
    const fen = 'r2q1rk1/ppp2ppp/2n2n2/3pP1B1/2B5/5N2/PPP2PPP/RN1Q1RK1 w - - 0 1';
    const nullFen = fen.replace(' w ', ' b ');

    // Sanity check both moves are legal on nullFen
    const checkB = new Chess(nullFen);
    assert.ok(checkB.moves().includes('dxc4'), 'dxc4 must be legal on nullFen');
    assert.ok(checkB.moves().includes('Nxe5'), 'Nxe5 must be legal on nullFen');

    const curKey = fen.split(/\s+/).slice(0, 2).join(' ');
    const nullKey = nullFen.split(/\s+/).slice(0, 2).join(' ');
    const engine = makeMockEngine({
        [curKey]: [
            { move: 'c4b3', pv: ['c4b3'], depth: 10, score: { cp: 30, mate: null } }
        ],
        [nullKey]: [
            // Engine returns roundabout trade Nxe5 -> Bxf6 -> gxf6 as #1 despite hanging Bc4!
            { move: 'c6e5', pv: ['c6e5', 'g5f6', 'g7f6'], depth: 10, score: { cp: 340, mate: null } }
        ]
    });

    const res = await probeCausalTruth({
        fen,
        playerColor: 'w',
        question: 'What is Black threatening?',
        engine,
        depth: 10
    });
    assert.ok(res.nullMoveThreat, 'nullMoveThreat must be populated');
    assert.equal(res.nullMoveThreat.firstMove, 'dxc4', 'must prefer direct hanging-bishop capture dxc4 over Nxe5 trade');
    assert.equal(res.nullMoveThreat.motif, 'HANGING_PIECE');
    assert.match(res.nullMoveThreat.summary, /Black threatens dxc4, winning your (?:undefended )?bishop on c4/i);
    assert.doesNotMatch(res.nullMoveThreat.summary, /Nxe5/i);

    // Negative control: forced checkmate threat (Ra1#) STILL beats a hanging minor piece (dxc4)!
    const fenWithMateThreat = 'r5k1/5ppp/8/3p4/2B5/3P4/5PPP/6K1 w - - 0 1';
    const nullMateFen = fenWithMateThreat.replace(' w ', ' b ');
    const checkMateB = new Chess(nullMateFen);
    assert.ok(checkMateB.moves().includes('Ra1#'), 'Ra1# must be legal checkmate on nullMateFen');
    assert.ok(checkMateB.moves().includes('dxc4'), 'dxc4 must also be legal on nullMateFen');
    const mCurKey = fenWithMateThreat.split(/\s+/).slice(0, 2).join(' ');
    const mNullKey = nullMateFen.split(/\s+/).slice(0, 2).join(' ');
    const mateEngine = makeMockEngine({
        [mCurKey]: [
            { move: 'g2g3', pv: ['g2g3'], depth: 10, score: { cp: -100, mate: null } }
        ],
        [mNullKey]: [
            { move: 'a8a1', pv: ['a8a1'], depth: 10, score: { cp: null, mate: 1 } }
        ]
    });
    const mateRes = await probeCausalTruth({
        fen: fenWithMateThreat,
        playerColor: 'w',
        question: 'What is Black threatening?',
        engine: mateEngine,
        depth: 10
    });
    assert.equal(mateRes.nullMoveThreat?.firstMove, 'Ra1#', 'forced mate threat must NEVER be overridden by a hanging minor piece');
});
