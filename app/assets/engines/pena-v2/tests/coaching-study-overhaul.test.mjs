import test from 'node:test';
import assert from 'node:assert/strict';

import { ensureKnowledgePackLoaded } from '../knowledge-loader.js';
import { executeChipAction, evaluateSelectiveAutoAlert } from '../chip-engine.js';
import { PhraseSelector } from '../phrase-selector.js';
import { GameArcTracker } from '../game-arc.js';
import { analyzeMoveCausality, evaluateWorstPieces, evaluateImmediateThreats, safeChess } from '../board-analysis.js';
import { analyzeChessSituations, analyzeQuietMoveDelta } from '../situation-analyzer.js';

const BAN_CHECK_FILLER_RX = /deal with the check(?: on your king)? first|answer the check first|chess rules forbid ignoring check/i;

test('study overhaul 1: zero "Deal with the check first" in evaluateSelectiveAutoAlert across normal and chatty', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1-evasion forced check (White Kg1, Rf1, pawns f2/g2; Black Kg8, Rh8, pawns f7/g7 -> Rh1+ forces Kxh1 ONLY legal move)
    const forcedBefore = '6kr/5pp1/8/8/8/8/5PP1/5RK1 b - - 0 1';
    const forcedBoard = safeChess(forcedBefore);
    const forcedMove = forcedBoard.move('Rh1+');
    assert.ok(forcedMove, 'Rh1+ must be legal');
    assert.equal(forcedBoard.moves().length, 1, 'White must have exactly 1 legal check evasion (Kxh1)');

    for (const chattiness of ['normal', 'chatty']) {
        const res = evaluateSelectiveAutoAlert({
            fen: forcedBoard.fen(),
            beforeFen: forcedBefore,
            playerColor: 'w',
            playedMove: forcedMove,
            prevEvalCp: -300,
            currEvalCp: -50,
            prevBestUci: 'h8h1',
            topLines: [{ firstMoveUci: 'g1h1', cp: -50, mate: null, pvUci: ['g1h1'] }],
            chattiness,
            pliesSinceLastAuto: 5,
            phraseSelector: ps
        });
        if (res?.text) {
            assert.doesNotMatch(res.text, BAN_CHECK_FILLER_RX);
        }
        // Forced 1-evasion check should stay silent in auto-alert
        assert.equal(res, null, `Expected silent auto-alert on 1-evasion forced check in ${chattiness} mode`);
    }

    // Multi-evasion check (Qd1-h5+ style: 1.e4 e5 2.Nf3 Nc6 3.Bc4 d6 4.Qh5?)
    // Black king on e8 checked by White queen on h5 (blocked by g6 or king moves? Or White Bb5+ with c6/Bd7/Nc6/Nbd7/Kd8/Ke7)
    const multiBefore = 'rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3';
    const mb = safeChess(multiBefore);
    const checkMove = mb.move('Bb5+');
    assert.ok(checkMove && mb.in_check() && mb.moves().length >= 3);

    for (const chattiness of ['normal', 'chatty']) {
        const res = evaluateSelectiveAutoAlert({
            fen: mb.fen(),
            beforeFen: multiBefore,
            playerColor: 'b',
            playedMove: checkMove,
            prevEvalCp: -20,
            currEvalCp: -35,
            prevBestUci: 'f1b5',
            topLines: [{ firstMoveUci: 'c7c6', cp: 35, mate: null, pvUci: ['c7c6', 'b5a4'] }],
            chattiness,
            pliesSinceLastAuto: 5,
            phraseSelector: ps
        });
        if (res?.text) {
            assert.doesNotMatch(res.text, BAN_CHECK_FILLER_RX);
            assert.doesNotMatch(res.text, /\bc6\b/, 'Check auto-alert must not spoil exact evasion move c6');
        }
    }
});

test('study overhaul 2: opponent-turn (!isMyTurnNow) perspective prefixes and eval sign negation', async () => {
    await ensureKnowledgePackLoaded();
    const fenBlackToMove = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
    // Opponent (Black) POV: +40cp means Black is slightly better (-40cp for White).
    const oppLines = [
        { firstMoveUci: 'f8c5', cp: 40, mate: null, pvUci: ['f8c5', 'c2c3', 'g8f6'] },
        { firstMoveUci: 'g8f6', cp: 20, mate: null, pvUci: ['g8f6', 'd2d3', 'f8c5'] }
    ];
    for (const act of ['BEST_MOVE', 'SECOND_OPTION', 'MAIN_PLAN', 'THREATS']) {
        const ps = new PhraseSelector();
        const res = executeChipAction(act, {
            fen: fenBlackToMove,
            playerColor: 'w',
            topLines: oppLines,
            phraseSelector: ps
        });
        assert.ok(res.text && res.text.length > 10, `${act} must return coaching text on opponent turn`);
        assert.doesNotMatch(res.text, BAN_CHECK_FILLER_RX);
        assert.match(res.text, /(?:it is|once|after)\s+Black/i, `${act} should frame opponent-turn guidance cleanly: "${res.text}"`);
    }
});

test('study overhaul 3: fallback capture SEE catches undefended piece attacked by higher-value piece', async () => {
    await ensureKnowledgePackLoaded();
    // Black queen on d8 can capture White's undefended knight on d5 (Qxd5)!
    const fen = '3qk3/8/8/3N4/8/8/8/4K3 b - - 0 1';
    const ps = new PhraseSelector();
    const res = executeChipAction('BEST_MOVE', {
        fen,
        playerColor: 'b',
        topLines: [],
        phraseSelector: ps
    });
    assert.match(res.text, /\bQxd5\b/, `Expected fallback BEST_MOVE to find Qxd5 on undefended Nd5, got: "${res.text}"`);
});

test('study overhaul 4: promotion causality never mislabels promotion as a pawn sacrifice', async () => {
    await ensureKnowledgePackLoaded();
    const fen = '4k3/1P6/8/8/8/8/8/4K3 w - - 0 1';
    const c = analyzeMoveCausality(fen, 'b7b8q');
    assert.ok(c, 'Promotion causality must exist');
    assert.equal(c.promotion, 'q');
    const ps = new PhraseSelector();
    const res = executeChipAction('BEST_MOVE', {
        fen,
        playerColor: 'w',
        topLines: [{ firstMoveUci: 'b7b8q', cp: 900, mate: null, pvUci: ['b7b8q'] }],
        phraseSelector: ps
    });
    assert.match(res.text, /promot\w*.*queen|b8=Q/i, `Expected promotion wording, got: "${res.text}"`);
    assert.doesNotMatch(res.text, /pawn sacrifice|sacrifices? (?:your|the|a) pawn/i, `Must not call promotion a pawn sacrifice: "${res.text}"`);
});

test('study overhaul 5: skewer detection and discovered-pin attribution in analyzeMoveCausality', () => {
    // Skewer: Black king e5 in front of Black rook e8; White rook moves a1-e1+ (White king on g1)
    const skewerFen = '4r3/8/8/4k3/8/8/8/R5K1 w - - 0 1';
    const skewerC = analyzeMoveCausality(skewerFen, 'a1e1');
    assert.ok(skewerC?.createdSkewer, `Expected createdSkewer on Ra1-e1+ (Ke5 -> Re8), got: ${JSON.stringify(skewerC?.createdSkewer)}`);
    assert.equal(skewerC.createdSkewer.frontPiece, 'king');
    assert.equal(skewerC.createdSkewer.behindPiece, 'rook');

    // Discovered pin: Black king h8, Black rook f6, White knight d4, White bishop a1. Moving Nd4-f5 uncovers Ba1 pinning Rf6 to Kh8.
    const discPinFen = '7k/8/5r2/8/3N4/8/8/B3K3 w - - 0 1';
    const discC = analyzeMoveCausality(discPinFen, 'd4f5');
    assert.ok(discC?.createdPin, 'Expected createdPin when moving Nd4 off a1-h8 diagonal');
    assert.equal(discC.createdPin.isDiscoveredPin, true, 'Discovered pin must set createdPin.isDiscoveredPin=true');
});

test('study overhaul 6: WORST_PIECE surfaces unblockingPawnMoves for blocked bishop and castleAdvice for corner rook', () => {
    // Starting position: Rh1 / Bc1 blocked
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const wp = evaluateWorstPieces(startFen, 'w');
    assert.ok(wp && Array.isArray(wp.pieces));

    // Home-rank blocked bishop with castle gone so bishop Bc1 is highlighted
    const blockedBishopFen = '4k3/8/8/8/8/8/PPPPP3/RNBQK3 w - - 0 1';
    const wpB = evaluateWorstPieces(blockedBishopFen, 'w');
    const c1 = wpB.pieces.find(p => p.sq === 'c1');
    assert.ok(c1, 'Expected Bc1 in pieces');
    assert.ok(c1.unblockingPawnMoves?.length > 0, `Expected unblockingPawnMoves for blocked Bc1, got: ${JSON.stringify(c1)}`);

    // Home-corner rook eligible to castle
    const castleFen = '4k3/8/8/8/8/8/5PPP/4K2R w K - 0 1';
    const wpR = evaluateWorstPieces(castleFen, 'w');
    const h1 = wpR.pieces.find(p => p.sq === 'h1');
    assert.ok(h1?.castleAdvice, `Expected castleAdvice for Rh1 with castling rights, got: ${JSON.stringify(h1)}`);
});

test('study overhaul 7: GameArcTracker.updateEntryEval logs turning points, preserves uppercase piece SAN, and avoids "also" on Slide 1', () => {
    const tracker = new GameArcTracker({ playerColor: 'w' });
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const b = safeChess(start);
    const seq = [
        ['e4', 20],
        ['e5', 30],
        ['Nf3', 35],
        ['Nc6', 35],
        ['Bc4', 40],
        ['Bc5', 40],
        ['Nxe5', -280], // blunder drops knight
        ['Nxe5', -290],
        ['d4', -260],
        ['Bxd4', -460]
    ];
    for (const [san] of seq) {
        const beforeFen = b.fen();
        const mv = b.move(san);
        tracker.recordPly({ beforeFen, fen: b.fen(), san: mv.san, color: mv.color });
    }
    let prevCp = 0;
    seq.forEach(([, cp], i) => {
        tracker.updateEntryEval(i + 1, { evalCp: cp, prevEvalCp: prevCp });
        prevCp = cp;
    });
    const debrief = tracker.buildGameDebrief('w');
    assert.ok(debrief.turningPoints.length >= 1, 'updateEntryEval must log turning points');
    assert.ok(debrief.reviewSlides.length >= 1, 'Expected review slides');
    const slide1Text = debrief.reviewSlides[0].spokenText || debrief.reviewSlides[0].text || '';
    assert.doesNotMatch(slide1Text, /\b(?:Earlier|Later),.*\balso\b/i, `Slide 1 must not say "also": "${slide1Text}"`);
    for (const sl of debrief.reviewSlides) {
        const t = sl.spokenText || sl.text || '';
        assert.doesNotMatch(t, /\b(?:ng4|bxa7|bxd4|nxe5|bc4|bc5)\b/, `Piece SAN must keep uppercase: "${t}"`);
    }
});

test('study overhaul 8: rammed d4/d5 non-IQP skips IQP_OWNER_ATTACK and queenless OCB avoids queen-trade advice', async () => {
    await ensureKnowledgePackLoaded();
    const rammedFen = 'r1bq1rk1/pp2bppp/2n2n2/3p4/3P4/2NB1N2/PP3PPP/R1BQ1RK1 w - - 0 10';
    const rammedSit = analyzeChessSituations(rammedFen, 'w');
    assert.notEqual(rammedSit.primary?.id, 'IQP_OWNER_ATTACK', 'Rammed d4/d5 with no c/e pawns must not emit IQP_OWNER_ATTACK');
    assert.ok(!rammedSit.all?.some(x => x.id === 'IQP_OWNER_ATTACK'), 'IQP_OWNER_ATTACK must not appear in rammed d4/d5 situation list');

    // Queenless opposite-colored bishops middlegame/endgame
    const queenlessOcb = 'r4rk1/pp2bppp/2n5/3p4/3P4/3B1N2/PP3PPP/R3R1K1 w - - 0 18';
    const ocbSit = analyzeChessSituations(queenlessOcb, 'w');
    assert.notEqual(ocbSit.primary?.id, 'OPPOSITE_BISHOPS_MIDDLEGAME_ATTACK', 'Queenless OCB must not trigger queen-heavy OCB attack');
    const ps = new PhraseSelector();
    const trades = executeChipAction('TRADES', { fen: queenlessOcb, playerColor: 'w', topLines: [], phraseSelector: ps });
    assert.doesNotMatch(trades.text, /queen trade|trade queens|trading queens/i, `Queenless OCB must never advise queen trades: "${trades.text}"`);
});

test('study overhaul 9: scrubSpoiler avoids corrupting pawn push and never prints "the target square"', async () => {
    await ensureKnowledgePackLoaded();
    const fen = 'r2q1rk1/pp1n1pp1/2pb3p/3ppb2/3Pn3/P1N1BNPP/1PP1PPB1/R2Q1RK1 w - - 1 11';
    const ps = new PhraseSelector();
    const hint = executeChipAction('HINT', {
        fen,
        playerColor: 'w',
        topLines: [{ firstMoveUci: 'a3a4', cp: 20, mate: null, pvUci: ['a3a4', 'a7a6'] }],
        phraseSelector: ps
    });
    const why = executeChipAction('WHY', {
        fen,
        playerColor: 'w',
        topLines: [{ firstMoveUci: 'a3a4', cp: 20, mate: null, pvUci: ['a3a4', 'a7a6'] }],
        parentTurnRecord: hint.turnRecord,
        phraseSelector: ps
    });
    assert.doesNotMatch(why.text, /to moving your pawn|the target square/i, `scrubSpoiler corrupted text: "${why.text}"`);
    assert.doesNotMatch(why.text, /\ba4\b/, 'WHY after HINT must still withhold destination a4');
});

test('study overhaul 10: ROYAL_FORK_CHECK requires SEE >= 0 and marks isTrueRoyal strictly for K+Q', () => {
    // M19 Qxd1+ is immediately recaptured by Rxd1/Kxd1 (SEE < 0) -> must NOT trigger ROYAL_FORK_CHECK
    const qxd1Fen = 'rnbr2k1/p3b1pp/3ppp2/1p6/q2Np3/3PB1P1/PP1KPP1P/R2Q1B1R w - - 0 15';
    const th1 = evaluateImmediateThreats(qxd1Fen, 'w');
    assert.ok(!th1.threats?.some(t => t.kind === 'ROYAL_FORK_CHECK' && t.san === 'Qxd1+'), 'Recapturable Qxd1+ must not be a ROYAL_FORK_CHECK');

    // True K+Q fork vs K+R fork: White Nxc7+ forks Ke8 + Ra8 (no queen on a8) -> isTrueRoyal must be false!
    const krForkFen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const th2 = evaluateImmediateThreats(krForkFen, 'b');
    const forkT = th2.threats?.find(t => t.san === 'Nxc7+' || t.san === 'Nc7+');
    if (forkT) {
        assert.equal(forkT.isTrueRoyal, false, 'King+Rook fork must set isTrueRoyal=false');
    }
});

test('study overhaul 11: PROPHYLAXIS_PIN_STOP rejects empty diagonal rays and knight non-attacks', () => {
    // M23: d2 and e1 are EMPTY, Kf2 and Qe3 are NOT on a5-e1!
    const emptyRayFen = 'r2q1r2/5kpp/pp1bp3/2p2p2/5Pb1/2N1Q1P1/PPP2K1P/1R3R2 w - - 0 21';
    const qa3 = analyzeQuietMoveDelta(emptyRayFen, 'a2a3', { playerColor: 'w' });
    if (qa3?.kind === 'PROPHYLAXIS_PIN_STOP') {
        assert.equal(qa3.isTruePin, false, 'Empty d2/e1 diagonal behind Nc3 must not be marked isTruePin=true');
    }
    // M24: c3 is a pawn and a knight on b4 does NOT attack c3!
    const knightPawnFen = '3r1b1r/pp1kp1pp/2n1b3/2qp1p2/5P2/2P1PKP1/PP1N3P/R1B1QR2 w - - 0 17';
    const na3 = analyzeQuietMoveDelta(knightPawnFen, 'a2a3', { playerColor: 'w' });
    if (na3?.kind === 'PROPHYLAXIS_PIN_STOP' && na3.detailPiece === 'knight') {
        assert.notEqual(na3.protectedSq, 'c3', 'Knight on b4 cannot attack pawn on c3');
        assert.notEqual(na3.protectedPiece, 'piece', 'Pawn must never be labeled as "piece"');
    }
});

test('study overhaul 12: GameArcTracker avoids "When you are ahead" on huge collapses, fixes "Later, key moment:", and handles draws while ahead', () => {
    const t = new GameArcTracker({ playerColor: 'w' });
    const b = safeChess('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const line = [
        ['e4', 20], ['e5', 25], ['Nf3', 30], ['Nc6', 30], ['Bc4', 210], ['Bc5', 220],
        ['d3', -600], ['g6', -610], ['O-O', -600], ['Nf6', -610]
    ];
    let prev = 0;
    for (const [san, cp] of line) {
        const bf = b.fen();
        const mv = b.move(san);
        assert.ok(mv, `Expected ${san} legal at ${bf}`);
        t.recordPly({ beforeFen: bf, fen: b.fen(), san: mv.san, color: mv.color, evalCp: cp, prevEvalCp: prev });
        prev = cp;
    }
    const deb = t.buildGameDebrief('w');
    const joined = deb.reviewSlides.map(s => s.spokenText || '').join(' ');
    assert.doesNotMatch(joined, /When you are ahead/i, 'Collapsing from +2.1 to -6.0 must not say "When you are ahead"');
    assert.doesNotMatch(joined, /Later,\s+Key moment:/, 'Must lowercase "Key moment:" after "Later,"');
    assert.doesNotMatch(joined, /no major blunders/i, 'Game at -6.1 must not say "no major blunders"');

    // Draw while clearly ahead (+4.1)
    const dDeb = t.buildGameDebrief('w', { result: { over: true, outcome: 'draw', reason: 'repetition', winner: null } });
    // Build a clean winning-eval draw tracker
    const td = new GameArcTracker({ playerColor: 'w' });
    const bd = safeChess('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    for (const [san, cp] of [['e4', 30], ['e5', 40], ['Nf3', 420], ['Nc6', 410], ['Bc4', 410], ['Nf6', 410]]) {
        const bf = bd.fen();
        const mv = bd.move(san);
        td.recordPly({ beforeFen: bf, fen: bd.fen(), san: mv.san, color: mv.color, evalCp: cp, prevEvalCp: 410 });
    }
    const drawDeb = td.buildGameDebrief('w', { result: { over: true, outcome: 'draw', reason: 'repetition', winner: null } });
    const drawText = drawDeb.reviewSlides.map(s => s.spokenText || '').join(' ');
    assert.doesNotMatch(drawText, /Both sides held things level/i, `Draw at +4.1 must not say "held things level": "${drawText}"`);
    void dDeb;
});

test('study overhaul 13: live auto-coaching explains absolute pin, actionable response, and future prediction on exd3', async () => {
    await ensureKnowledgePackLoaded();
    const beforeFen = 'r1b1kbnr/ppp2ppp/2n5/4q3/4p3/1N1P4/PPP1BPPP/RNBQK2R b KQkq - 0 7';
    const board = safeChess(beforeFen);
    const mv = board.move('exd3');
    const afterFen = board.fen();

    for (const chattiness of ['normal', 'chatty']) {
        const res = evaluateSelectiveAutoAlert({
            fen: afterFen,
            beforeFen,
            playerColor: 'w',
            playedMove: mv,
            prevEvalCp: -100,
            currEvalCp: -250,
            topLines: [{ firstMoveUci: 'c2d3', cp: -250, mate: null, pvUci: ['c2d3', 'f8b4', 'b1c3'] }],
            chattiness,
            pliesSinceLastAuto: 5,
            phraseSelector: new PhraseSelector()
        });
        assert.ok(res?.text, `Expected live coaching alert in ${chattiness} mode on exd3`);
        assert.doesNotMatch(res.text, /^Alert after /i, `Must not use robotic "Alert after" opener: ${res.text}`);
        assert.match(res.text, /pinned to your king on e1 by Black's queen on e5/i, `Expected absolute pin explanation: ${res.text}`);
        assert.match(res.text, /removing the attacking pawn on d3/i, `Expected actionable defense: ${res.text}`);
        assert.match(res.text, /Bb4\+/i, `Expected future prediction Bb4+: ${res.text}`);
        assert.doesNotMatch(res.text, /[\u2014\u2013\u00b7]/);
    }

    // Without PV follow-up, still warns about uncastled king / future plan
    const noPv = evaluateSelectiveAutoAlert({
        fen: afterFen,
        beforeFen,
        playerColor: 'w',
        playedMove: mv,
        prevEvalCp: -100,
        currEvalCp: -250,
        topLines: [{ firstMoveUci: 'c2d3', cp: -250, mate: null, pvUci: ['c2d3'] }],
        chattiness: 'normal',
        pliesSinceLastAuto: 5,
        phraseSelector: new PhraseSelector()
    });
    assert.ok(noPv?.text, 'Expected alert without PV too');
    assert.match(noPv.text, /pinned to your king on e1/i);
    assert.match(noPv.text, /castl|Bb4\+|Beyond this turn/i);
});

test('study overhaul 14: chattiness tiers (quiet / normal / chatty) scale commenting volume cleanly', async () => {
    await ensureKnowledgePackLoaded();

    // 1. Calm developing move (no concrete target/pin/fork)
    const calmBefore = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4';
    const calmBoard = safeChess(calmBefore);
    const calmMove = calmBoard.move('d6');
    const calmAfter = calmBoard.fen();
    const calmOpts = {
        fen: calmAfter,
        beforeFen: calmBefore,
        playerColor: 'w',
        playedMove: calmMove,
        prevEvalCp: 25,
        currEvalCp: 25,
        topLines: [{ firstMoveUci: 'c2c3', cp: 30, mate: null, pvUci: ['c2c3'] }],
        pliesSinceLastAuto: 10
    };
    assert.equal(evaluateSelectiveAutoAlert({ ...calmOpts, chattiness: 'quiet', phraseSelector: new PhraseSelector() }), null, 'quiet must stay silent on calm move');
    assert.equal(evaluateSelectiveAutoAlert({ ...calmOpts, chattiness: 'normal', phraseSelector: new PhraseSelector() }), null, 'normal must stay silent on calm developing move with no concrete shift');

    // 2. Player moderate mistake (22.57% win-prob loss: +100cp -> -150cp)
    const mistakeBefore = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    const mistakeBoard = safeChess(mistakeBefore);
    const mistakeMove = mistakeBoard.move('Bc4');
    const mistakeAfter = mistakeBoard.fen();
    const moderateOpts = {
        fen: mistakeAfter,
        beforeFen: mistakeBefore,
        playerColor: 'w',
        playedMove: mistakeMove,
        prevEvalCp: 100,
        currEvalCp: -150, // 22.57% win probability loss
        prevBestUci: 'f1b5',
        topLines: [{ firstMoveUci: 'g8f6', cp: 150, mate: null, pvUci: ['g8f6', 'd2d3', 'f8c5'] }],
        pliesSinceLastAuto: 6
    };
    assert.equal(evaluateSelectiveAutoAlert({ ...moderateOpts, chattiness: 'quiet', phraseSelector: new PhraseSelector() }), null, 'quiet must stay silent on moderate mistake');
    assert.ok(evaluateSelectiveAutoAlert({ ...moderateOpts, chattiness: 'normal', phraseSelector: new PhraseSelector() })?.text, 'normal should alert on moderate mistake (~22.6% wp loss)');
    assert.ok(evaluateSelectiveAutoAlert({ ...moderateOpts, chattiness: 'chatty', phraseSelector: new PhraseSelector() })?.text, 'chatty should alert on moderate mistake');

    // 3. Player small mistake (13.63% wp loss: +30 -> -120)
    const smallOpts = { ...moderateOpts, prevEvalCp: 30, currEvalCp: -120 };
    assert.equal(evaluateSelectiveAutoAlert({ ...smallOpts, chattiness: 'quiet', phraseSelector: new PhraseSelector() }), null, 'quiet must stay silent on small mistake');
    assert.equal(evaluateSelectiveAutoAlert({ ...smallOpts, chattiness: 'normal', phraseSelector: new PhraseSelector() }), null, 'normal must stay silent on small mistake');
    assert.ok(evaluateSelectiveAutoAlert({ ...smallOpts, chattiness: 'chatty', phraseSelector: new PhraseSelector() })?.text, 'chatty should alert on small mistake (~13.6% wp loss)');

    // 4. Catastrophic blunder (34.98% wp loss: +150 -> -250) triggers quiet when cooldown passed
    const bigBlunderOpts = { ...moderateOpts, prevEvalCp: 150, currEvalCp: -250, pliesSinceLastAuto: 4 };
    assert.ok(evaluateSelectiveAutoAlert({ ...bigBlunderOpts, chattiness: 'quiet', phraseSelector: new PhraseSelector() })?.text, 'quiet must alert on catastrophic blunder');
    assert.equal(evaluateSelectiveAutoAlert({ ...bigBlunderOpts, chattiness: 'quiet', pliesSinceLastAuto: 2, phraseSelector: new PhraseSelector() }), null, 'quiet respects 4-ply cooldown on blunders');

    // 5. Opponent threatens immediate mate-in-1 (Scholar's mate setup: Qh5 / Bc4 threatening Qxf7#)
    const mateThreatBefore = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 3';
    const mateThreatBoard = safeChess(mateThreatBefore);
    const mateThreatMove = mateThreatBoard.move('Qh5');
    const mateThreatAfter = mateThreatBoard.fen();
    const mateThreatOpts = {
        fen: mateThreatAfter,
        beforeFen: mateThreatBefore,
        playerColor: 'b',
        playedMove: mateThreatMove,
        prevEvalCp: 0,
        currEvalCp: 0,
        topLines: [{ firstMoveUci: 'g7g6', cp: 0, mate: null, pvUci: ['g7g6', 'h5f3', 'g8f6'] }],
        pliesSinceLastAuto: 1
    };
    assert.ok(evaluateSelectiveAutoAlert({ ...mateThreatOpts, chattiness: 'quiet', phraseSelector: new PhraseSelector() })?.text, 'quiet must alert on immediate mate-in-1 threat');

    // 6. exd3 pin threat on minor piece (seeGain < 5) stays silent in quiet, alerts in normal & chatty
    const exd3Before = 'r1b1kbnr/ppp2ppp/2n5/4q3/4p3/1N1P4/PPP1BPPP/RNBQK2R b KQkq - 0 7';
    const exd3Board = safeChess(exd3Before);
    const exd3Move = exd3Board.move('exd3');
    const exd3Opts = {
        fen: exd3Board.fen(),
        beforeFen: exd3Before,
        playerColor: 'w',
        playedMove: exd3Move,
        prevEvalCp: -100,
        currEvalCp: -250,
        topLines: [{ firstMoveUci: 'c2d3', cp: -250, mate: null, pvUci: ['c2d3', 'f8b4', 'b1c3'] }],
        pliesSinceLastAuto: 5
    };
    assert.equal(evaluateSelectiveAutoAlert({ ...exd3Opts, chattiness: 'quiet', phraseSelector: new PhraseSelector() }), null, 'quiet must stay silent on minor-piece pin threat (seeGain < 5)');
    assert.ok(evaluateSelectiveAutoAlert({ ...exd3Opts, chattiness: 'normal', phraseSelector: new PhraseSelector() })?.text, 'normal must still alert on exd3 pin threat');
});
