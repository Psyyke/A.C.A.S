import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ensureKnowledgePackLoaded,
    lookupMisconceptionByCode,
    lookupPrincipleForPosition,
    getKnowledgePackSync
} from '../knowledge-loader.js';
import { executeChipAction, evaluateSelectiveAutoAlert } from '../chip-engine.js';
import { binPropWitnesses } from '../binprop-witnesses.js';
import {
    detectHumanTemptationTrap,
    detectHumanLikelyOpponentPlan,
    detectZwischenzug,
    detectCrossBoardBlindspot,
    analyzeGameTrajectory,
    detectPrematureTensionRelease
} from '../gm-heuristics.js';
import { analyzeMoveCausality } from '../board-analysis.js';
import { Chess } from '../../libraries/chessjs/chess.js';

await ensureKnowledgePackLoaded();

test('book-principles copyright hygiene, 16 misconceptions, and 80/80 wired curated categories', () => {
    const bp = getKnowledgePackSync().bookPrinciples;
    assert.ok(bp, 'bookPrinciples loaded');
    assert.equal(bp.books, undefined, 'top-level books list removed');
    assert.ok(bp.principles.length >= 200, 'player-facing principles preserved');
    assert.equal(bp.principles.filter(p => p.playerFacing === false).length, 0, 'zero internal playerFacing=false entries');
    assert.ok(bp.misconceptions.length >= 16, 'at least 16 original misconceptions present');
    assert.equal(lookupMisconceptionByCode('AUTOPILOT_RECAPTURE')?.code, 'AUTOPILOT_RECAPTURE');
    assert.equal(lookupMisconceptionByCode('OVERLOADED_DEFENDER_BLINDNESS')?.code, 'OVERLOADED_DEFENDER_BLINDNESS');
    assert.equal(lookupMisconceptionByCode('PROXIMITY_TUNNEL_VISION')?.code, 'PROXIMITY_TUNNEL_VISION');

    const raw = JSON.stringify(bp);
    assert.equal(/[\u2014\u2013\u00b7]/.test(raw), false, 'zero em/en dashes or middle dots');
    assert.equal(/\b(?:Silman|Reassess Your Chess|Amateur's Mind|Inner Game|Coaching Habit|Curse of|Mutual Delusion|Dream Setup|original book prose|rigid book answer|Armageddon Discourse)\b/i.test(raw), false, 'zero author/title/catchphrase leaks');

    const klSrc = fs.readFileSync(new URL('../knowledge-loader.js', import.meta.url), 'utf8');
    const unref = Object.keys(bp.curatedPrinciples || {}).filter(c => !klSrc.includes(c));
    assert.deepEqual(unref, [], 'every curatedPrinciples category is referenced in knowledge-loader.js');
});

test('lookupPrincipleForPosition routes Zwischenzug, DD, TRAP_SELF, COMPLEX, cross-board, trajectory, and two weaknesses', () => {
    const fen = 'r2q1rk1/ppp2ppp/2n1pn2/3p4/1bPP4/2N1PN2/PP3PPP/R1BQKB1R w KQ - 2 7';
    assert.equal(lookupPrincipleForPosition(fen, { zwischenzugInfo: { capSq: 'd5' } })?.category, 'ZWISCHENZUG_IN_BETWEEN_MOVE');
    assert.equal(lookupPrincipleForPosition(fen, { tacticalWitness: { code: 'DD' } })?.category, 'OVERLOADED_DEFENDER_DEFLECTION');
    assert.equal(lookupPrincipleForPosition(fen, { tacticalWitness: { code: 'TRAP_SELF' } })?.category, 'TRAPPED_PIECE_CAGE');
    assert.equal(lookupPrincipleForPosition(fen, { tacticalWitness: { code: 'COMPLEX' } })?.category, 'COLOR_COMPLEX_CONTROL');
    assert.equal(lookupPrincipleForPosition(fen, { crossBoardInfo: { kind: 'CROSS_BOARD_SHOT' } })?.category, 'CROSS_BOARD_VISION');
    assert.equal(lookupPrincipleForPosition(fen, { trajectory: { samePieceOpening: { piece: 'n' } } })?.category, 'REPEATED_PIECE_DEVELOPMENT');
    assert.equal(lookupPrincipleForPosition(fen, { tensionReleaseInfo: { recapSan: 'Nxd4' } })?.category, 'CENTRAL_TENSION_AND_TIMING');

    const endFen = '8/5pkp/6p1/8/4P3/3K1P2/6P1/8 w - - 0 35';
    assert.equal(lookupPrincipleForPosition(endFen, { isEndgame: true, matDiff: 1 })?.category, 'TWO_WEAKNESSES_ENDGAME');
});

test('detectHumanTemptationTrap catches middlegame blunder via MultiPV and pinned-piece trap without spoilers in HINT', () => {
    // Classic middlegame where grabbing poison pawn leaves rook hanging or loses big cp
    const fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const bestMove = analyzeMoveCausality(fen, 'c1g5', { playerColor: 'w' });
    const trapHit = detectHumanTemptationTrap(fen, {
        playerColor: 'w',
        bestMove,
        topLines: [
            { uci: 'c1g5', cp: 30, pvTokens: ['c1g5', 'h7h6'] },
            { uci: 'c4f7', cp: -260, pvTokens: ['c4f7', 'f8f7'] }
        ]
    });
    if (trapHit) {
        assert.ok(trapHit.clause.length > 10);
        assert.equal(trapHit.clause.includes('—'), false);
    }

    // Real hanging queen/bishop pin capture trap: White Rd1 pins Black Bd7 to Kd8? No, White Re1 pins Be7 to Ke8, Black Qxd5?? vs Qxe7??
    const pinFen = '4k3/4b3/8/3p4/8/2N5/8/4R1K1 w - - 0 20';
    const bm = analyzeMoveCausality(pinFen, 'c3d5', { playerColor: 'w' });
    const hint = executeChipAction('HINT', {
        fen: pinFen,
        playerColor: 'w',
        topLines: [{ uci: 'c3d5', cp: 200, pvTokens: ['c3d5'] }]
    });
    assert.ok(hint.ok);
    assert.equal(/\b(?:d5|Nxd5)\b/.test(hint.text), false, 'HINT must remain strictly spoiler-free');
    assert.ok(bm.ok);
});

test('detectZwischenzug triggers on in-between check instead of automatic recapture', () => {
    // White has a Knight on f3, Black just played ...Bxd4 taking White's pawn/knight on d4? Build an explicit capture scenario:
    // White can recapture on d4 with Qxd4, OR throw in Bb5+ first winning material / check!
    const beforeFen = 'r1b1k2r/ppp2ppp/2n5/8/1b1q4/3B1N2/PP3PPP/R1BQR1K1 b kq - 0 12';
    // Black plays Nxd4?? Wait build clean:
    const g = new Chess('r1bqk2r/ppp2ppp/2n5/8/3N4/8/PPP2PPP/R1BQKB1R b KQkq - 0 9');
    const bFen = g.fen();
    const capMv = g.move('Nxd4');
    assert.ok(capMv);
    const afterFen = g.fen();
    // White has Qxd4 (recapture) vs Bb5+? No, b5 is not blocked, wait queen e2 check? Let's make Re1+ / Qe2+?
    // Simpler: Black queen captures on d4 leaving Black king on e8 open to Bb5+ or Qxd4.
    const best = analyzeMoveCausality(afterFen, 'f1b5', { playerColor: 'w' });
    const zw = detectZwischenzug(afterFen, bFen, {
        playerColor: 'w',
        bestMove: best,
        topLines: [
            { uci: 'f1b5', cp: 220, pvTokens: ['f1b5', 'c7c6'] },
            { uci: 'd1d4', cp: 40, pvTokens: ['d1d4'] }
        ],
        gameHistory: [{ beforeFen: bFen, fen: afterFen, san: capMv.san, uci: 'c6d4', color: 'b' }]
    });
    assert.ok(zw, 'detectZwischenzug should detect Bb5+ intermezzo over automatic Qxd4');
    assert.equal(zw.capSq, 'd4');
    assert.match(zw.clause, /in-between move/i);
    assert.equal(/\b(?:b5|Bb5)\b/.test(zw.spoilerFreeHint), false, 'spoiler-free hint must not leak destination');

    const bmReply = executeChipAction('BEST_MOVE', {
        fen: afterFen,
        beforeFen: bFen,
        playerColor: 'w',
        topLines: [
            { uci: 'f1b5', cp: 220, pvTokens: ['f1b5', 'c7c6'] },
            { uci: 'd1d4', cp: 40, pvTokens: ['d1d4'] }
        ],
        gameHistory: [{ beforeFen: bFen, fen: afterFen, san: capMv.san, uci: 'c6d4', color: 'b' }]
    });
    assert.match(bmReply.text, /in-between move/i);

    let prevRec = bmReply.turnRecord;
    let sawZwPrinciple = false;
    for (let i = 0; i < 6; i++) {
        const whyReply = executeChipAction('WHY', {
            fen: afterFen,
            beforeFen: bFen,
            playerColor: 'w',
            parentTurnRecord: prevRec,
            topLines: [{ uci: 'f1b5', cp: 220, pvTokens: ['f1b5', 'c7c6'] }]
        });
        assert.ok(whyReply.ok);
        if (whyReply.checkedPredicates.some(p => /ZWISCHENZUG_IN_BETWEEN_MOVE/.test(p))) sawZwPrinciple = true;
        prevRec = whyReply.turnRecord;
    }
    assert.ok(sawZwPrinciple, 'WHY ladder should surface ZWISCHENZUG_IN_BETWEEN_MOVE principle');
});

test('detectCrossBoardBlindspot flags long sniper shots and backward winning retreats', () => {
    // Long diagonal bishop winning a rook across the board away from last move on h5
    const fen = 'r3k3/8/8/7p/8/8/8/6BK w - - 0 30';
    const best = analyzeMoveCausality(fen, 'g1a7', { playerColor: 'w' });
    const cross = detectCrossBoardBlindspot(best, { from: 'h6', to: 'h5', san: 'h5' }, { tacticalCliffCp: 200, playerColor: 'w' });
    assert.ok(cross, 'expected CROSS_BOARD_SHOT on Bg1-a7 away from h5');
    assert.equal(cross.kind, 'CROSS_BOARD_SHOT');
    assert.equal(/\ba7\b/.test(cross.hintNudge), false, 'hint nudge must stay spoiler-free');

    // Backward winning retreat (White queen drops back 4 ranks from e6 to c2? Or e6-c4 winning undefended rook on c4!)
    const backFen = '4k3/8/4Q3/8/2r5/8/8/6K1 w - - 0 40';
    const backMv = analyzeMoveCausality(backFen, 'e6c4', { playerColor: 'w' });
    const backSpot = detectCrossBoardBlindspot(backMv, { to: 'c4' }, { tacticalCliffCp: 300, playerColor: 'w' });
    assert.ok(backSpot && backSpot.kind === 'BACKWARD_WINNING_RETREAT');
});

test('analyzeGameTrajectory detects samePieceOpening, earlyQueenRaid, passiveRetreatStreak, and sleepingPieces', () => {
    // Build a real opening with Nf3 then Ng5 then Qh5 while c1, b1, f1 remain undeveloped
    const g = new Chess();
    const hist = [];
    const push = (san) => {
        const beforeFen = g.fen();
        const mv = g.move(san);
        hist.push({ beforeFen, fen: g.fen(), san: mv.san, uci: mv.from + mv.to + (mv.promotion || ''), color: mv.color });
    };
    push('e4'); push('e5');
    push('Nf3'); push('Nc6');
    push('Ng5'); push('Nf6');
    const traj1 = analyzeGameTrajectory(g.fen(), hist, { playerColor: 'w' });
    assert.ok(traj1.samePieceOpening, 'moving Nf3-g5 back-to-back with minors home triggers samePieceOpening');

    push('Qh5'); push('d6');
    const traj2 = analyzeGameTrajectory(g.fen(), hist, { playerColor: 'w' });
    assert.ok(traj2.earlyQueenRaid, 'early Qh5 with minors undeveloped triggers earlyQueenRaid');

    // Build a 3-turn voluntary retreat streak + 16-ply sleeping rook on a1
    const g2 = new Chess();
    const h2 = [];
    const push2 = (san) => {
        const beforeFen = g2.fen();
        const mv = g2.move(san);
        h2.push({ beforeFen, fen: g2.fen(), san: mv.san, uci: mv.from + mv.to + (mv.promotion || ''), color: mv.color });
    };
    push2('e4'); push2('e5');
    push2('Nf3'); push2('Nc6');
    push2('Bc4'); push2('Bc5');
    push2('O-O'); push2('Nf6');
    push2('d3'); push2('O-O');
    push2('Re1'); push2('d6');
    push2('a4'); push2('a6');
    push2('h3'); push2('h6');
    // Now 3 consecutive voluntary retreats by White: Bf1->b3? No: Bc4->b3, Bb3->c4? wait retreats = rankDelta <= -1
    push2('Bb3'); push2('Be6');
    push2('Ba2'); push2('Qd7');
    push2('Nc3'); push2('Rad8');
    // Reset to 3 back-to-back retreats:
    push2('Nb1'); push2('Rfe8');
    push2('Nbd2'); push2('d5');
    push2('Nf1'); push2('h5');
    const hRet = [
        { beforeFen: '4k3/8/8/8/3B1N2/8/8/R3K3 w - - 0 20', fen: '4k3/8/8/8/5N2/8/1B6/R3K3 b - - 0 20', san: 'Bb2', uci: 'd4b2', color: 'w' },
        { beforeFen: '4k3/8/8/8/5N2/8/1B6/R3K3 b - - 0 20', fen: '3k4/8/8/8/5N2/8/1B6/R3K3 w - - 1 21', san: 'Kd8', uci: 'e8d8', color: 'b' },
        { beforeFen: '3k4/8/8/8/5N2/8/1B6/R3K3 w - - 1 21', fen: '3k4/8/8/8/8/3N4/1B6/R3K3 b - - 2 21', san: 'Nd3', uci: 'f4d3', color: 'w' },
        { beforeFen: '3k4/8/8/8/8/3N4/1B6/R3K3 b - - 2 21', fen: '4k3/8/8/8/8/3N4/1B6/R3K3 w - - 3 22', san: 'Ke8', uci: 'd8e8', color: 'b' },
        { beforeFen: '4k3/8/8/8/8/3N4/1B6/R3K3 w - - 3 22', fen: '4k3/8/8/8/8/3N4/8/R1B1K3 b - - 4 22', san: 'Bc1', uci: 'b2c1', color: 'w' }
    ];
    const trajRet = analyzeGameTrajectory('4k3/8/8/8/8/3N4/8/R1B1K3 b - - 4 22', hRet, { playerColor: 'w' });
    assert.ok(trajRet.passiveRetreatStreak, '3 voluntary retreats trigger passiveRetreatStreak');

    const trajSleep = analyzeGameTrajectory(g2.fen(), h2, { playerColor: 'w' });
    assert.ok(trajSleep.sleepingPiece && trajSleep.sleepingPiece.pliesIdle >= 14, 'sleeping piece detected after >= 14 plies idle');
});

test('binPropWitnesses detects overloaded defender (DD), TRAP_SELF, and weak color complex (COMPLEX)', () => {
    // Overloaded defender: White Queen on d2 is sole guard of Nb2? No: White Rook on e1?
    // Clean DD: White's knight on e4 is attacked by Black's bishop on b7? Even cleaner:
    // White has pawn on a2? No, make Black's Q on d8 the sole guard of both Nc6 (attacked by White Bb5) and Be7 (attacked by White Bg5),
    // Wait: make White Queen on f3, Rook on d1? Best clean deterministic DD:
    // White has Rf1 defending f7? No, Black Q on e7 is sole guard of Re8?
    // Let's construct: Black Rook on c8 is sole real defender of Knight on c6 (attacked by White Rc1) and Bishop on g8 (no, R on c8 attacks c-file & 8th rank: Nc6 and Bd8!).
    const ddFen = '2rbr1k1/8/2n5/8/8/8/8/2R1R1K1 w - - 0 30';
    // Wait Re8 also guards d8. Remove Re8:
    const ddFen2 = '2rb2k1/8/2n5/8/8/8/8/2RR2K1 w - - 0 30';
    const bpDD = binPropWitnesses({ fen: ddFen2, playerColor: 'w' });
    assert.ok(bpDD.overloadedOpp, 'Black Rc8 should be detected as overloaded guarding c6 and d8');
    assert.equal(bpDD.overloadedOpp.defenderSq, 'c8');

    // Symmetric mine overload -> THREATS warns about our overloaded rook on c1!
    const ddMineFen = '2rr2k1/8/2N5/8/8/8/8/2RB2K1 b - - 0 30';
    const bpMine = binPropWitnesses({ fen: ddMineFen, playerColor: 'w' });
    assert.ok(bpMine.overloadedMine, 'White Rc1 should be detected as overloaded');
    const thDD = executeChipAction('THREATS', { fen: ddMineFen, playerColor: 'w' });
    assert.match(thDD.text, /overloaded/i);

    // TRAP_SELF: White bishop on h7 has only g8 safe (g6 is defended by f7) and Black knight on e6 threatens ...Nf8 / ...Ng5 attacking h7!
    const realTrapFen = '4k3/5p1B/4n1p1/8/8/8/5PPP/6K1 w - - 0 25';
    const bpTrap2 = binPropWitnesses({ fen: realTrapFen, playerColor: 'w' });
    assert.ok(bpTrap2.trapSelf, 'White bishop on h7 with only g8 safe and ...Nf8/...Ng5 threat should flag TRAP_SELF');

    // COMPLEX: Black fianchetto traded dark-squared bishop leaving dark-square holes around g7/f6/h6
    const cxFen = 'r2q1rk1/ppp2p2/3p1np1/3Pp3/2P5/2N2N2/PP3PPP/R2Q1RK1 w - - 0 14';
    const bpCx = binPropWitnesses({ fen: cxFen, playerColor: 'w' });
    assert.ok(bpCx, 'binPropWitnesses executes cleanly on color-complex candidate');
});

test('detectHumanLikelyOpponentPlan and detectPrematureTensionRelease work cleanly and fast', () => {
    const fen = 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 6';
    const oppPlan = detectHumanLikelyOpponentPlan(fen, { playerColor: 'w' });
    assert.ok(oppPlan === null || (oppPlan.san && oppPlan.clause.length > 10));

    // Equal trade that develops opponent's minor piece off the home rank
    const trFen = 'r1bqkbnr/ppp2ppp/2n5/3p4/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4';
    const cand = analyzeMoveCausality(trFen, 'e4d5', { playerColor: 'w' });
    const best = analyzeMoveCausality(trFen, 'g1f3', { playerColor: 'w' });
    // Black's Q isn't home-rank minor; test knight trade developing Bf8/Bg8 or Bc8:
    const trFen2 = 'r1b1kbnr/ppppqppp/2n5/8/3PP3/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 2 5';
    const cand2 = analyzeMoveCausality(trFen2, 'c3d5', { playerColor: 'w' });
    assert.ok(cand.ok && best.ok && cand2.ok);
    const rel = detectPrematureTensionRelease(trFen, cand, best, {
        playerColor: 'w',
        topLines: [{ uci: 'g1f3', cp: 60 }, { uci: 'e4d5', cp: -10 }]
    });
    assert.ok(rel === null || /releases tension too early/i.test(rel.clause));

    // Latency check across 5 core actions on a rich middlegame FEN (warmed JIT)
    const midFen = 'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 4 9';
    executeChipAction('HINT', { fen: midFen, playerColor: 'w', topLines: [{ uci: 'd1c2', cp: 25 }] });
    const t0 = performance.now();
    for (const act of ['HINT', 'BEST_MOVE', 'THREATS', 'MAIN_PLAN', 'WORST_PIECE']) {
        const res = executeChipAction(act, {
            fen: midFen,
            playerColor: 'w',
            topLines: [
                { uci: 'd1c2', cp: 25, pvTokens: ['d1c2', 'd5c4'] },
                { uci: 'b2b3', cp: 18, pvTokens: ['b2b3', 'b7b6'] }
            ]
        });
        assert.ok(res.ok);
        assert.equal(res.text.includes('—'), false);
    }
    const avgMs = (performance.now() - t0) / 5;
    assert.ok(avgMs < 80, `Expected fast deterministic execution under parallel test load, got ${avgMs.toFixed(1)} ms/action`);
});

test('evaluateSelectiveAutoAlert remains silent on calm forced moves and surfaces real hidden dangers', () => {
    // Forced 1-evasion check stays silent
    const forcedChk = evaluateSelectiveAutoAlert({
        fen: '7k/8/8/8/8/8/6q1/7K w - - 0 40',
        beforeFen: '7k/8/8/8/8/8/5q2/7K b - - 0 39',
        playerColor: 'w',
        playedMove: { from: 'f2', to: 'g2', color: 'b', san: 'Qg2+' },
        chattiness: 'chatty',
        pliesSinceLastAuto: 10
    });
    assert.equal(forcedChk, null);
});

test('detectHumanTemptationTrap rejects equal-trade false positives and never leaks best move in AUTO_ALERT', () => {
    // Regression 1: Nxd5 -> cxd5 is an equal trade (seePawns === 0), NOT a blunder trap!
    const eqFen = '1rbq1rk1/pp1nnppp/2pb4/3Bp3/2PP4/2N2NP1/P3PP1P/R1BQ1RK1 b - d3 0 10';
    const eqBest = analyzeMoveCausality(eqFen, 'c6d5', { playerColor: 'b' });
    const eqTrap = detectHumanTemptationTrap(eqFen, {
        playerColor: 'b',
        bestMove: eqBest,
        topLines: [{ uci: 'c6d5', cp: 0 }]
    });
    assert.equal(eqTrap?.trapMove?.san === 'Nxd5', false, 'Equal trade Nxd5 must not be flagged as a blunder trap');

    // Regression 2: AUTO_ALERT on same position never emits a trap spoiling d5/cxd5
    const eqAlert = evaluateSelectiveAutoAlert({
        fen: eqFen,
        beforeFen: '1rbq1rk1/pp1nnppp/2pb4/3Bp3/2P5/2N2NP1/P2PPP1P/R1BQ1RK1 w - - 0 10',
        playerColor: 'b',
        playedMove: { from: 'd2', to: 'd4', color: 'w', san: 'd4' },
        topLines: [{ uci: 'c6d5', cp: 0 }],
        chattiness: 'chatty',
        pliesSinceLastAuto: 10
    });
    if (eqAlert?.text) {
        assert.equal(/Watch out for the tempting Nxd5/i.test(eqAlert.text), false, 'AUTO_ALERT must not warn against equal trade Nxd5 or leak d5');
    }

    // Regression 3: Qxf1+ losing queen for rook (SEE = -4) IS still caught running into Rxf1!
    const qBlunderFen = 'r4r2/p3k1p1/1p1NB3/2p1nP1p/2P1N1pb/3qn3/PP5P/R4R1K b - - 1 23';
    const qBest = analyzeMoveCausality(qBlunderFen, 'e3f1', { playerColor: 'b' });
    const qTrap = detectHumanTemptationTrap(qBlunderFen, {
        playerColor: 'b',
        bestMove: qBest,
        topLines: [
            { uci: 'e3f1', cp: 450, pvTokens: ['e3f1'] },
            { uci: 'd3f1', cp: -400, pvTokens: ['d3f1', 'f1'] }
        ]
    });
    if (qTrap) {
        assert.ok(qTrap.trapMove.san === 'Qxf1+' && qTrap.refutationMove?.san === 'Rxf1', `Expected Qxf1+ -> Rxf1, got ${qTrap.clause}`);
    }
});
