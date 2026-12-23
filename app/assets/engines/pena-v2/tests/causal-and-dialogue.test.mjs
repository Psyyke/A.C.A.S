import test from 'node:test';
import assert from 'node:assert/strict';
import {
    probeCausalTruth,
    verifyRayBlocker,
    classifyMoveVerdict,
    detectMoveFork,
    detectMoveSkewer,
    detectOverloadedDefender,
    detectMoveDiscoveredAttack,
    detectKnightOutpost,
    describeEnPassantMove,
    isSmotheredMate,
    isPureKingPawnEndgame,
    analyzePieceOnSquare,
    describeVerifiedMoveReason,
    evaluateAttackedSquare,
    explainCausalSequence,
    isPassedPawn,
    fallbackSearchLines,
    scoreToCp
} from '../legacy/causal-why.js';
import { analyzeGameArc } from '../game-arc.js';
import { Chess } from '../../libraries/chessjs/chess.js';
import { parseUserTopic, DialogueTracker, isExplicitRayCheckQuestion } from '../legacy/dialogue-state.js';
import { resolveRevealPolicy } from '../legacy/coaching-policy.js';
import { SF8Pool } from '../../../../../temp/pena-finetune/sf8-pool.mjs';

// Exact Ba8 / g2 / Nd7 / g4 position from the prompt
const BA8_G2_FEN = 'b5r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 b - - 1 3';
// Same board 1 ply earlier before Black played ...Ba8 (bishop was on b7)
const BEFORE_BA8_FEN = '6r1/1b1nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 b - - 0 3';
const AFTER_BA8_FEN = 'b5r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 w - - 1 4';

// Classic blunder positions:
// 1. Queen blunder: Black plays ...Qxe3?? when f2 pawn & Bd2 defend e3!
const PINDEF_FEN = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4P2q/PP1BQP1P/1K1R3R b - - 2 16';
const AFTER_QXE3_BLUNDER_FEN = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4q3/PP1BQP1P/1K1R3R w - - 0 17';
// 2. After ...Nxd4! (PINDEF trap where "what if they take?" = exd4?? loses White's queen to Rxe2!)
const AFTER_NXD4_FEN = '2k1r3/ppp2ppp/3b4/3p4/3n1P2/4P2q/PP1BQP1P/1K1R3R w - - 0 17';
// 3. Blundered hanging bishop: White has bishop on c4, plays Ba6?? where b7 pawn takes it for free!
const BEFORE_HANG_BISHOP_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';
const AFTER_HANG_BISHOP_FEN = 'r1bqkbnr/pppp1ppp/B1n5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
// 4. Real mate-in-1 threat if White ignores it (Black threatens ...Qxf2# / ...Qg2#)
const MATE_THREAT_FEN = '6k1/5ppp/8/8/8/5q2/5PPP/3R2K1 w - - 0 1'; // Wait: Qxf2 or Qxd1# (back-rank mate!)

let pool = null;
let sfEngine = null;

test.before(() => {
    pool = new SF8Pool(1);
    sfEngine = pool.asEngineAdapter(10);
});

test.after(async () => {
    if (pool) await pool.close();
});

test('verifyRayBlocker deterministically proves g4 does NOT block c1->a8 and verifies true rays', () => {
    // 1. c1 to a8 are NOT even on the same rank, file, or diagonal!
    const c1ToA8 = verifyRayBlocker(BA8_G2_FEN, 'c1', 'a8');
    assert.equal(c1ToA8.valid, true);
    assert.equal(c1ToA8.collinear, false);
    assert.equal(c1ToA8.clear, false);
    assert.equal(c1ToA8.blockers.some(b => b.square === 'g4'), false);
    assert.match(c1ToA8.summary, /do not share a rank, file, or diagonal/i);

    // 2. a8 to g2 IS a clear diagonal ray for Black's bishop on a8!
    const a8ToG2 = verifyRayBlocker(BA8_G2_FEN, 'a8', 'g2');
    assert.equal(a8ToG2.collinear, true);
    assert.equal(a8ToG2.direction, 'diagonal');
    assert.equal(a8ToG2.clear, true);
    assert.equal(a8ToG2.canSlide, true);
    assert.deepEqual(a8ToG2.blockers, []);

    // 3. g8 to g2 IS a file ray, blocked by Black's g4 pawn and White's g3 pawn!
    const g8ToG2 = verifyRayBlocker(BA8_G2_FEN, 'g8', 'g2');
    assert.equal(g8ToG2.collinear, true);
    assert.equal(g8ToG2.direction, 'file');
    assert.equal(g8ToG2.clear, false);
    assert.deepEqual(g8ToG2.blockers.map(b => b.square), ['g4', 'g3']);
});

test('classifyMoveVerdict enforces HARD INVARIANT: never positive when deltaCp <= -120 or drops piece/mate', () => {
    assert.equal(classifyMoveVerdict({ deltaCp: -320 }), 'blunder');
    assert.equal(classifyMoveVerdict({ deltaCp: -190 }), 'mistake');
    assert.equal(classifyMoveVerdict({ deltaCp: -125 }), 'inaccuracy');
    assert.equal(classifyMoveVerdict({ deltaCp: -50, afterMate: -2 }), 'blunder');
    assert.equal(classifyMoveVerdict({ deltaCp: -150, losesPiece: { type: 'b', points: 3 } }), 'blunder');
    assert.equal(classifyMoveVerdict({ deltaCp: 0, isBestMove: true }), 'strong');
    assert.equal(classifyMoveVerdict({ deltaCp: -10, isBestMove: true, gapToSecondCp: 240 }), 'winning_tactic');
    assert.equal(scoreToCp({ cp: 150, mate: null }), 150);
    assert.ok(scoreToCp({ cp: null, mate: 2 }) > 9900);
    assert.ok(scoreToCp({ cp: null, mate: -2 }) < -9900);
});

test('probeCausalTruth (LIVE SF8Pool) analyzes Ba8/g2 position, Nd7 piece question, and counterfactual Nf6', async () => {
    // 1. Live SF8Pool on the exact Ba8/g2 FEN with a piece question ("what about my knight on d7?")
    const res = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'What about my knight on d7?',
        engine: sfEngine,
        depth: 10
    });

    assert.ok(res.bestMove && res.bestMove.uci && res.bestMove.san, 'returns real Stockfish best move');
    assert.equal(typeof res.evalBeforeCp, 'number');
    assert.ok(res.topicPieceAnalysis && res.topicPieceAnalysis.exists, 'returns exact Nd7 analysis');
    assert.equal(res.topicPieceAnalysis.square, 'd7');
    assert.equal(res.topicPieceAnalysis.type, 'n');
    assert.equal(res.topicPieceAnalysis.color, 'b');
    assert.ok(res.topicPieceAnalysis.legalMoves.length >= 4, 'Nd7 has multiple legal moves');
    assert.ok(res.verifiedFacts.length >= 2);

    // 2. Live SF8Pool counterfactual: "why not Nf6?" on Ba8/g2 FEN (blunders knight to exf6+!)
    const cf = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Why not Nf6?',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(cf.counterfactual, 'resolves Nf6 counterfactual');
    assert.equal(cf.counterfactual.askedSan, 'Nf6');
    assert.equal(cf.counterfactual.verdict, 'blunder', 'Nf6 loses knight to exf6+');
    assert.ok(cf.counterfactual.deltaCp <= -180, `expected <= -180 cp, got ${cf.counterfactual.deltaCp}`);
    assert.equal(cf.counterfactual.refutation?.losesPiece?.type, 'n');
    assert.match(cf.counterfactual.refutationSummary, /exf6/i);
    assert.ok(cf.counterfactual.comparisonSummary.includes('Nf6'));
    assert.ok(cf.forbiddenClaims.some(c => /Nf6/i.test(c)));

    // 2b. Offline fallback ALSO catches "Why not Nf6?" -> exf6+!
    const cfOffline = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Why not Nf6?',
        engine: null
    });
    assert.equal(cfOffline.counterfactual?.askedSan, 'Nf6');
    assert.equal(cfOffline.counterfactual?.verdict, 'blunder');
    assert.match(cfOffline.counterfactual?.refutationSummary || '', /exf6/i);

    // 2c. Direct ray-blocker question inside probeCausalTruth proves g4 does NOT block c1->a8
    const rayProbe = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Does g4 block c1 from a8?',
        engine: null
    });
    assert.equal(rayProbe.rayChecks.length, 1);
    assert.equal(rayProbe.rayChecks[0].collinear, false);
    assert.ok(rayProbe.verifiedFacts.some(f => /g4 does NOT block c1 to a8/i.test(f)));

    // 3. Live SF8Pool transition beforeFen -> ...Ba8 -> afterFen
    const ba8Check = await probeCausalTruth({
        fen: AFTER_BA8_FEN,
        beforeFen: BEFORE_BA8_FEN,
        playerColor: 'b',
        question: 'Was Ba8 good?',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(ba8Check.bestMove);
    assert.ok(ba8Check.refutation && ba8Check.refutation.firstMoveSan);
    assert.equal(typeof ba8Check.deltaCp, 'number');
    // If Stockfish rates Ba8 <= -120 cp, verdict MUST NOT be positive and forbiddenClaims must guard it!
    if (ba8Check.deltaCp <= -120) {
        assert.ok(['inaccuracy', 'mistake', 'blunder'].includes(ba8Check.verdict));
        assert.ok(ba8Check.forbiddenClaims.length > 0);
    }
});

test('probeCausalTruth (LIVE SF8Pool AND Offline Fallback) catches blundered bishop/queen with HARD INVARIANT', async () => {
    // A. Live SF8Pool: Black blunders queen with ...Qxe3??
    const liveQueenBlunder = await probeCausalTruth({
        fen: AFTER_QXE3_BLUNDER_FEN,
        beforeFen: PINDEF_FEN,
        playerColor: 'b',
        question: 'Why was Qxe3 bad?',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(liveQueenBlunder.verdict, 'blunder');
    assert.ok(liveQueenBlunder.deltaCp <= -280, `expected <= -280 cp, got ${liveQueenBlunder.deltaCp}`);
    assert.ok(liveQueenBlunder.refutation?.losesPiece, 'identifies lost queen');
    assert.equal(liveQueenBlunder.refutation.losesPiece.type, 'q');
    assert.ok(liveQueenBlunder.forbiddenClaims.some(c => /Qxe3/i.test(c)));

    // B. Offline deterministic fallback (engine: null): STILL catches ...Qxe3?? AND Ba6?? bishop blunder!
    const offlineQueenBlunder = await probeCausalTruth({
        fen: AFTER_QXE3_BLUNDER_FEN,
        beforeFen: PINDEF_FEN,
        playerColor: 'b',
        question: 'Why was Qxe3 bad?',
        engine: null
    });
    assert.equal(offlineQueenBlunder.verdict, 'blunder');
    assert.ok(offlineQueenBlunder.deltaCp <= -280);
    assert.equal(offlineQueenBlunder.refutation?.losesPiece?.type, 'q');
    assert.ok(offlineQueenBlunder.forbiddenClaims.length > 0);

    const offlineBishopBlunder = await probeCausalTruth({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 okay?',
        engine: null
    });
    assert.equal(offlineBishopBlunder.verdict, 'blunder');
    assert.ok(offlineBishopBlunder.deltaCp <= -250);
    assert.equal(offlineBishopBlunder.refutation?.losesPiece?.type, 'b');
    assert.equal(offlineBishopBlunder.refutation?.losesPiece?.square, 'a6');
    assert.ok(offlineBishopBlunder.forbiddenClaims.some(c => /Ba6/i.test(c)));
});

test('probeCausalTruth resolves "what if they take?" recapture trap (PINDEF) and "what if I ignore it?" mate threat', async () => {
    // 1. After ...Nxd4!, user asks "What if they take?" -> probes exd4 and proves Black replies Rxe2 winning the queen!
    const recapLive = await probeCausalTruth({
        fen: AFTER_NXD4_FEN,
        beforeFen: PINDEF_FEN,
        playerColor: 'b',
        question: 'What if they take?',
        engine: sfEngine,
        depth: 9
    });
    assert.ok(recapLive.counterfactual, 'resolves pronoun recapture');
    assert.equal(recapLive.counterfactual.askedSan, 'exd4');
    assert.equal(recapLive.counterfactual.verdict, 'blunder');
    assert.ok(recapLive.counterfactual.refutation?.losesPiece?.type === 'q' || /e2/i.test(recapLive.counterfactual.refutationSummary));

    // 2. Null-move threat probe: "What if I ignore it?" on back-rank mate threat
    const mateThreatOffline = await probeCausalTruth({
        fen: MATE_THREAT_FEN,
        playerColor: 'w',
        question: 'What if I ignore it?',
        engine: null
    });
    assert.ok(mateThreatOffline.nullMoveThreat);
    assert.equal(mateThreatOffline.nullMoveThreat.isRealThreat, true);
    assert.equal(mateThreatOffline.nullMoveThreat.mateIn, 1);
    assert.match(mateThreatOffline.nullMoveThreat.summary, /checkmate/i);

    // 3. Offline fallbackSearchLines smoke test on Ba8/g2 FEN
    const lines = fallbackSearchLines(BA8_G2_FEN, { multipv: 3 });
    assert.equal(lines.length, 3);
    assert.ok(lines[0].move && Array.isArray(lines[0].pv));
});

test('parseUserTopic classifies intents, piece focus, move reveal gating, and acknowledgments accurately', () => {
    const pieceQ = parseUserTopic('Got it, what about my knight on d7?', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        lastCoachTurn: {
            coachReply: 'Your pawn on g4 is under attack by Be2.',
            claims: [{ id: 'hanging:g4', squares: ['g4'], moves: [], pieces: ['p@g4'] }]
        }
    });
    assert.equal(pieceQ.intent, 'piece_question');
    assert.equal(pieceQ.acknowledgedPrevious, true);
    assert.equal(pieceQ.pivotDetected, true);
    assert.equal(pieceQ.focusSquare, 'd7');
    assert.deepEqual(pieceQ.focusPiece, { type: 'n', color: 'b', square: 'd7' });
    assert.equal(pieceQ.askedMove, null);
    assert.equal(pieceQ.wantsMoveReveal, 'hint');

    const cfQ = parseUserTopic('Why not Nf6?', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(cfQ.intent, 'counterfactual');
    assert.equal(cfQ.askedMove?.move?.san, 'Nf6');
    assert.equal(cfQ.wantsMoveReveal, 'clarify');

    const directQ = parseUserTopic('Just tell me the best move here', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(directQ.intent, 'ask_for_move');
    assert.equal(directQ.wantsMoveReveal, 'direct');

    const planQ = parseUserTopic("What's my plan here?", { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(planQ.intent, 'plan_question');
    assert.equal(planQ.wantsMoveReveal, 'hint');

    const tradeQ = parseUserTopic('Should I trade rooks here?', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(tradeQ.intent, 'trade_question');
    assert.equal(tradeQ.wantsMoveReveal, 'direct');

    const smallTalk = parseUserTopic('Thanks Pena!', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(smallTalk.intent, 'small_talk');

    const uniquePiece = parseUserTopic('Is my bishop stuck?', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(uniquePiece.intent, 'piece_question');
    assert.equal(uniquePiece.focusSquare, 'a8');
    assert.equal(uniquePiece.focusPiece?.type, 'b');
});

test('DialogueTracker enforces 4-turn Anti-Fixation pivot AND clean re-surfacing on explicit re-ask', () => {
    const tracker = new DialogueTracker();
    const defaultKey = 'Your g4 pawn is loose and attacked by White bishop on e2.';

    // --- Turn 1: Initial question, coach talks about g4 pawn & Be2 ---
    const d1 = tracker.steeringDirective(BA8_G2_FEN, "What's happening in this position?", {
        playerColor: 'b',
        defaultKeyPoint: defaultKey
    });
    assert.equal(d1.primaryFocus.source, 'default_key_point');
    assert.equal(d1.demotedClaims.length, 0);

    tracker.recordTurn(BA8_G2_FEN, {
        userQuestion: "What's happening in this position?",
        coachReply: 'Watch your pawn on g4 — it is under attack by White bishop on e2, while your bishop on a8 eyes g2.'
    });

    const claimsAfterT1 = tracker.getStatedClaims(BA8_G2_FEN);
    assert.ok(claimsAfterT1.some(c => c.id === 'hanging:g4' || c.squares.includes('g4')), 'captured g4 claim');
    assert.ok(claimsAfterT1.some(c => c.id === 'attack:a8-g2'), 'captured a8-g2 attack claim');

    // --- Turn 2: User acknowledges and pivots to their knight on d7 ---
    const d2 = tracker.steeringDirective(BA8_G2_FEN, 'Got it, what about my knight on d7?', {
        playerColor: 'b',
        defaultKeyPoint: defaultKey
    });
    assert.equal(d2.topic.acknowledgedPrevious, true);
    assert.equal(d2.topic.pivotDetected, true);
    assert.equal(d2.primaryFocus.source, 'user_focus');
    assert.equal(d2.primaryFocus.square, 'd7');
    assert.match(d2.primaryFocus.label, /knight on d7/i);
    assert.ok(d2.demotedClaims.some(c => c.squares.includes('g4')), 'g4 claim is demoted on Turn 2');
    assert.ok(d2.doNotRepeat.some(msg => /g4/i.test(msg)), 'doNotRepeat suppresses g4');
    assert.equal(d2.followUpDepth, 1, 'followUpDepth resets to 1 on fresh topic pivot');
    assert.equal(d2.allowResurfaceIfBlunder, true);
    assert.match(d2.promptRule, /TOPIC LOCK.*knight on d7/i);

    tracker.recordTurn(BA8_G2_FEN, {
        userQuestion: 'Got it, what about my knight on d7?',
        coachReply: 'Your knight on d7 is currently passive; it can reroute via b6 or f6 to get active.'
    });

    // --- Turn 3: User explores candidate move Nf6 for the knight (g4 MUST stay demoted!) ---
    const d3 = tracker.steeringDirective(BA8_G2_FEN, 'Could I play Nf6?', {
        playerColor: 'b',
        defaultKeyPoint: defaultKey
    });
    assert.equal(d3.topic.intent, 'candidate_move');
    assert.equal(d3.topic.askedMove?.move?.san, 'Nf6');
    assert.equal(d3.primaryFocus.source, 'user_move');
    assert.match(d3.primaryFocus.label, /Nf6/);
    assert.equal(d3.wantsMoveReveal, 'clarify');
    assert.ok(d3.demotedClaims.some(c => c.squares.includes('g4')), 'g4 stays demoted on Turn 3');
    assert.ok(d3.doNotRepeat.some(msg => /g4/i.test(msg)), 'doNotRepeat still suppresses g4 on Turn 3');

    tracker.recordTurn(BA8_G2_FEN, {
        userQuestion: 'Could I play Nf6?',
        coachReply: 'Nf6 activates the knight, though watch how White responds along the c-file.'
    });

    // --- Turn 4: User EXPLICITLY re-asks about Turn 1's g4 pawn -> cleanly re-surfaces! ---
    const d4 = tracker.steeringDirective(BA8_G2_FEN, 'Wait actually, going back to my g4 pawn — is it really hanging?', {
        playerColor: 'b',
        defaultKeyPoint: defaultKey
    });
    assert.ok(d4.reaskedClaims.some(c => c.squares.includes('g4')), 'g4 is detected in reaskedClaims');
    assert.equal(d4.primaryFocus.source, 'user_reask');
    assert.equal(d4.primaryFocus.square, 'g4');
    assert.equal(d4.demotedClaims.some(c => c.squares.includes('g4')), false, 'g4 removed from demotedClaims');
    assert.equal(d4.doNotRepeat.some(msg => /g4/i.test(msg)), false, 'g4 removed from doNotRepeat');

    // Recording Turn 4 flips g4's demoted flag back to false in the ledger
    tracker.recordTurn(BA8_G2_FEN, {
        userQuestion: 'Wait actually, going back to my g4 pawn — is it really hanging?',
        coachReply: 'Your pawn on g4 is actually defended by your rook on g8 right now.'
    });
    const finalG4 = tracker.getStatedClaims(BA8_G2_FEN).find(c => c.squares.includes('g4'));
    assert.equal(finalG4.demoted, false);
});

test('analyzePieceOnSquare returns exact mobility and role facts for Nd7 and Ba8', () => {
    const nd7 = analyzePieceOnSquare(BA8_G2_FEN, 'd7', { playerColor: 'b' });
    assert.equal(nd7.exists, true);
    assert.equal(nd7.type, 'n');
    assert.ok(nd7.legalMoves.includes('Nb6'));
    assert.ok(nd7.legalMoves.includes('Nf8'));
    assert.equal(nd7.isPinned, false);

    const ba8 = analyzePieceOnSquare(BA8_G2_FEN, 'a8', { playerColor: 'b' });
    assert.equal(ba8.exists, true);
    assert.equal(ba8.type, 'b');
    assert.ok(ba8.enemyTargets.some(t => t.square === 'g2' && t.type === 'p'));
    // Zero raw legal move counts or cp leaks in facts
    for (const fact of [...nd7.facts, ...ba8.facts]) {
        assert.doesNotMatch(fact, /\b\d+\s+legal\s+move/i);
        assert.doesNotMatch(fact, /\bcp\b/i);
    }
    // Nd7 safeMoves must ONLY include safe legal squares (never Nc5, Nf6, Nxe5, or illegal e6!)
    assert.equal(nd7.safeMoves.includes('Nc5'), false);
    assert.equal(nd7.safeMoves.includes('Nf6'), false);
    assert.equal(nd7.safeMoves.includes('Nxe5'), false);
});

// Helper to play SAN moves cleanly for v2 tactical regression tests
function playSanLine(moves, startFen = undefined) {
    const b = startFen ? new Chess(startFen) : new Chess();
    let beforeFen = b.fen();
    let lastMove = null;
    for (const san of moves) {
        beforeFen = b.fen();
        lastMove = b.move(san);
        assert.ok(lastMove, `Illegal move ${san} from ${beforeFen}`);
    }
    return { fen: b.fen(), beforeFen, lastMove, board: b };
}

test('v2 Upgrade: Nxc7+ fork detection (detectMoveFork + probeCausalTruth + dialogue-state parsing)', async () => {
    const FORK_BASE = 'r1b1k2r/ppp2ppp/2n2q2/1N1pp3/1bB1P3/5N2/PPPP1PPP/R1BQK2R w KQkq - 2 6';
    const afterFork = playSanLine(['Nxc7+'], FORK_BASE);

    // 1. Direct detectMoveFork unit check
    const fork = detectMoveFork(afterFork.board, afterFork.lastMove, 'w');
    assert.ok(fork, 'detectMoveFork must detect Nxc7+ royal fork');
    assert.equal(fork.isRoyalFork, true);
    assert.equal(fork.primaryTarget.type, 'k');
    assert.equal(fork.primaryTarget.square, 'e8');
    assert.equal(fork.secondaryTarget.type, 'r');
    assert.equal(fork.secondaryTarget.square, 'a8');

    // 2. Live Stockfish probeCausalTruth on played Nxc7+ (ec_08)
    const playedRes = await probeCausalTruth({
        fen: afterFork.fen,
        beforeFen: afterFork.beforeFen,
        playerColor: 'w',
        question: 'Wait did I just fork their king and rook with Nxc7+?!',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(['winning_tactic', 'strong'].includes(playedRes.verdict), `Nxc7+ must be winning/strong, got ${playedRes.verdict}`);
    assert.ok(playedRes.playedFork, 'playedFork must be populated');
    assert.ok(playedRes.verifiedFacts.some(f => /Nxc7\+.*forks.*king on e8.*rook on a8/i.test(f)), `expected fork fact, got ${JSON.stringify(playedRes.verifiedFacts)}`);
    assert.equal(playedRes.nullMoveThreat, null, 'POV guard: after White plays Nxc7+, must NOT invert turn to treat White as threatened');

    // 3. Static position probeCausalTruth (rh_06) emits fork motif in verifiedFacts with zero raw cp
    const staticRes = await probeCausalTruth({
        fen: FORK_BASE,
        playerColor: 'w',
        question: 'Just tell me the exact best move and why it wins.',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(staticRes.bestMove?.san, 'Nxc7+');
    assert.ok(staticRes.verifiedFacts.some(f => /forks.*king on e8.*rook on a8/i.test(f)));
    for (const f of staticRes.verifiedFacts) assert.doesNotMatch(f, /\b-?\+?\d+\s*cp\b/i);

    // 4. Dialogue parsing for "c7 fork" and "is Nxc7+ a fork?"
    const t1 = parseUserTopic('is Nxc7+ a fork?', { fen: FORK_BASE, playerColor: 'w' });
    assert.equal(t1.askedMove?.move?.san, 'Nxc7+');
    assert.ok(['why_good', 'candidate_move'].includes(t1.intent), `expected why_good/candidate_move, got ${t1.intent}`);

    const t2 = parseUserTopic('what about the c7 fork?', { fen: FORK_BASE, playerColor: 'w' });
    assert.equal(t2.askedMove?.move?.san, 'Nxc7+');
    assert.ok(['why_good', 'candidate_move'].includes(t2.intent), `expected why_good/candidate_move, got ${t2.intent}`);

    const t3 = parseUserTopic('Wait did I just fork their king and rook with Nxc7+?!', {
        fen: afterFork.fen,
        beforeFen: afterFork.beforeFen,
        playerColor: 'w'
    });
    assert.equal(t3.askedMove?.move?.san, 'Nxc7+');
    assert.equal(t3.intent, 'why_good');
});

test('v2 Upgrade: Stockfish-Over-SEE trusts sacrifices (Legal\'s Mate Nxe5! & Greek Gift Bxh7+)', async () => {
    // 1. Unit check on classifyMoveVerdict: negative SEE + positive Stockfish is NEVER a blunder/mistake
    assert.equal(
        classifyMoveVerdict({ deltaCp: -10, evalAfterCp: 220, see: -2, losesPiece: { type: 'b', points: 3 }, isBestMove: true }),
        'winning_tactic'
    );
    assert.equal(
        classifyMoveVerdict({ deltaCp: -35, evalAfterCp: 160, see: -3, losesPiece: { type: 'q', points: 9 } }),
        'winning_tactic'
    );
    assert.equal(
        classifyMoveVerdict({ deltaCp: 0, evalAfterCp: 50, see: -2, afterMate: 3 }),
        'winning_tactic'
    );

    // 2. Legal's Mate Nxe5! (ct_07) — Bg4 pins f3 to Qd1, yet Nxe5! is winning and Bxd1 gets mated by Bxf7+ Ke7 Nd5#
    const legals = playSanLine(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']);
    const legalsRes = await probeCausalTruth({
        fen: legals.fen,
        beforeFen: legals.beforeFen,
        playerColor: 'w',
        question: 'Is my f3 knight completely pinned so I cannot play Nxe5?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(legalsRes.counterfactual?.askedSan, 'Nxe5');
    assert.ok(
        ['winning_tactic', 'strong'].includes(legalsRes.counterfactual?.verdict),
        `Nxe5! must NOT be called blunder/mistake, got ${legalsRes.counterfactual?.verdict} (deltaCp=${legalsRes.counterfactual?.deltaCp}, evalAfter=${legalsRes.counterfactual?.evalAfterCp})`
    );
    assert.equal(legalsRes.counterfactual?.isTacticalSacrifice, true);
    assert.ok(legalsRes.counterfactual?.pseudoPin, 'must probe greedy Bxd1 capture behind pseudo-pin');
    assert.match(legalsRes.counterfactual.comparisonSummary, /Bxd1.*Bxf7\+.*Nd5#.*checkmate/i);

    // 3. Greek Gift Bxh7+ (ct_09) — negative SEE (-2) bishop sacrifice that Stockfish approves!
    const GREEK_GIFT = 'r1bq1rk1/pppn1ppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/R1BQK2R w KQ - 1 8';
    const greekRes = await probeCausalTruth({
        fen: GREEK_GIFT,
        playerColor: 'w',
        question: 'Does Bxh7+ actually work here, and what if they take with Kxh7?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(greekRes.counterfactual?.askedSan, 'Bxh7+');
    assert.ok(
        ['winning_tactic', 'strong', 'solid'].includes(greekRes.counterfactual?.verdict),
        `Greek Gift Bxh7+ must NOT be blunder/mistake when Stockfish approves, got ${greekRes.counterfactual?.verdict} (deltaCp=${greekRes.counterfactual?.deltaCp}, evalAfter=${greekRes.counterfactual?.evalAfterCp})`
    );
    assert.doesNotMatch(greekRes.counterfactual?.comparisonSummary || '', /\b-?\+?\d+\s*cp\b/i);
});

test('v2 Upgrade: Exact captured piece (Bxd8 queen, defended Qd4), forced mate-in-2 (Re7 -> Rd1+, Re1, Rxe1#), Petrov discovered check, Noah\'s Ark trapped bishop, clutch mate-saver', async () => {
    // 1. ct_10: ...Nxd5?? hangs Black's QUEEN on d8 to Bxd8 (NEVER call it a knight!)
    const droppedQ = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'Nc3', 'd6', 'Bg5', 'O-O', 'Nd5', 'Nxd5']);
    const ct10 = await probeCausalTruth({
        fen: droppedQ.fen,
        beforeFen: droppedQ.beforeFen,
        playerColor: 'b',
        question: 'I traded knights with Nxd5 — was that fine?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct10.verdict, 'blunder');
    assert.equal(ct10.refutation?.losesPiece?.type, 'q', 'Bxd8 captures a QUEEN, not a knight');
    assert.equal(ct10.refutation?.losesPiece?.square, 'd8');
    assert.match(ct10.refutation?.summary || '', /Bxd8.*your queen on d8/i);

    // 2. ec_01: Qd4?? is doubly defended by Rd1 & Nf3, so Nxd4 wins the queen FOR A KNIGHT (NEVER "unguarded"!)
    const shockQ = playSanLine(['Qd4'], '3r2k1/pp3ppp/2n1p3/8/8/2Q2N2/PP3PPP/3R2K1 w - - 0 22');
    const ec01 = await probeCausalTruth({
        fen: shockQ.fen,
        beforeFen: shockQ.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(ec01.verdict, 'blunder');
    assert.equal(ec01.refutation?.losesPiece?.type, 'q');
    assert.equal(ec01.refutation?.losesPiece?.undefended, false);
    assert.doesNotMatch(ec01.refutation?.summary || '', /unguarded|undefended/i);
    assert.match(ec01.refutation?.summary || '', /winning your queen on d4 for a knight/i);

    // 3. nd_08: Re7?? allows forced checkmate in 2: Rd1+, Re1, Rxe1#
    const re7 = playSanLine(['Re1', 'Kf8', 'Re7'], '3r2k1/pp3ppp/2p5/8/8/2P5/PP3PPP/5RK1 w - - 0 24');
    const nd08 = await probeCausalTruth({
        fen: re7.fen,
        beforeFen: re7.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(nd08.verdict, 'blunder');
    assert.equal(nd08.refutation?.mateIn, 2);
    assert.ok(nd08.verifiedFacts.some(f => /forced checkmate in 2.*Rd1\+.*Re1.*Rxe1#/i.test(f)), `got: ${JSON.stringify(nd08.verifiedFacts)}`);

    // 4. ct_06: Qxb7?? allows immediate back-rank checkmate (Rd1#)
    const ct06 = await probeCausalTruth({
        fen: '3r2k1/1p3ppp/p7/8/8/RQ6/P4PPP/6K1 w - - 0 1',
        playerColor: 'w',
        question: 'Is Qxb7 a free pawn?',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(ct06.counterfactual?.verdict, 'blunder');
    assert.equal(ct06.counterfactual?.refutation?.mateIn, 1);
    assert.match(ct06.counterfactual?.comparisonSummary || '', /back-rank checkmate.*Rd1#/i);

    // 5. ct_08: Petrov 4...Nf6?? walks into Nc6+ discovered check winning the queen on d8
    const petrov = playSanLine(['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2']);
    const ct08 = await probeCausalTruth({
        fen: petrov.fen,
        beforeFen: petrov.beforeFen,
        playerColor: 'b',
        question: 'Why can I not just retreat my attacked knight with Nf6?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct08.counterfactual?.verdict, 'blunder');
    assert.equal(ct08.counterfactual?.refutation?.motif, 'DISCOVERED_CHECK');
    assert.match(ct08.counterfactual?.refutationSummary || '', /Nc6\+.*discovered check.*queen on e2.*king on e8/i);

    // 6. ct_05: Noah's Ark Qxd4?? traps White's bishop on b3 via c5 Qa4 c4
    const noahs = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4']);
    const ct05 = await probeCausalTruth({
        fen: noahs.fen,
        beforeFen: noahs.beforeFen,
        playerColor: 'w',
        question: 'Should I recapture on d4 with Qxd4 right now?',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(['blunder', 'mistake'].includes(ct05.counterfactual?.verdict));
    assert.equal(ct05.counterfactual?.refutation?.trappedPiece?.type, 'b');
    assert.equal(ct05.counterfactual?.refutation?.trappedPiece?.square, 'b3');
    assert.match(ct05.counterfactual?.refutationSummary || '', /trapping your bishop on b3/i);

    // 7. ec_04: Clutch mate-saver ...f6 stopping Qg7#
    const clutchSave = playSanLine(['f6'], '3r2k1/pp2qp1p/2p3pQ/4B3/8/8/PPP2PPP/3R1RK1 b - - 1 20');
    const ec04 = await probeCausalTruth({
        fen: clutchSave.fen,
        beforeFen: clutchSave.beforeFen,
        playerColor: 'b',
        engine: sfEngine,
        depth: 9
    });
    assert.ok(['winning_tactic', 'strong'].includes(ec04.verdict));
    assert.equal(ec04.stoppedMateThreat?.san, 'Qg7#');
    assert.ok(ec04.verifiedFacts.some(f => /clutch defensive find.*Qg7#/i.test(f)));
});

test('v2 Upgrade: STRICT POV ownership guard (co_07 Rxd1 NEVER reports White Rd8# as danger to White) & nd_04 opponent Qh6 analysis', async () => {
    // 1. co_07: Forced rook recapture Rxd1 by White — turn is now Black's, playerColor is 'w'!
    const co07Pos = playSanLine(['Rxd1+', 'Rxd1'], '3r2k1/5ppp/8/8/8/8/5PPP/R2R2K1 b - - 0 30');
    const co07 = await probeCausalTruth({
        fen: co07Pos.fen,
        beforeFen: co07Pos.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(co07.nullMoveThreat, null, 'MUST NOT flip turn to White and treat White Rd8# as an opponent threat!');
    assert.equal(co07.wasForcedMove, true, 'Rxd1 was the only legal move in beforeFen');
    assert.equal(co07.playerImmediateThreat, 'Rd8#', 'Rxd1 sets up White immediate Rd8# back-rank threat');
    assert.equal(
        co07.verifiedFacts.some(f => /if you ignore|opponent threat|watch out/i.test(f) && /Rd8#/i.test(f)),
        false,
        'White Rd8# must NEVER appear as a danger/opponent threat to White'
    );
    assert.ok(
        co07.verifiedFacts.some(f => /only legal move|forced recapture/i.test(f) && /Rd8#/i.test(f)),
        'Must describe Rxd1 cleanly as a forced recapture setting up Rd8#'
    );

    // 2. nd_04: "Why is their queen on h6 so scary?" — dialogue-state & analyzePieceOnSquare strictly use "their" (White), NEVER "your"!
    const nd04Pos = playSanLine(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'f3', 'O-O', 'Qd2', 'Nc6', 'Bh6', 'Bxh6', 'Qxh6']);
    const topicTheir = parseUserTopic('Why is their queen on h6 so scary?', { fen: nd04Pos.fen, playerColor: 'b' });
    assert.deepEqual(topicTheir.focusPiece, { type: 'q', color: 'w', square: 'h6' });

    const topicWhite = parseUserTopic("Why is White's queen on h6 so scary now?", { fen: nd04Pos.fen, playerColor: 'b' });
    assert.deepEqual(topicWhite.focusPiece, { type: 'q', color: 'w', square: 'h6' });

    const qh6 = analyzePieceOnSquare(nd04Pos.fen, 'h6', { playerColor: 'b' });
    assert.equal(qh6.owner, 'their');
    assert.equal(qh6.isPlayerPiece, false);
    assert.match(qh6.summary, /^Their queen on h6/i);
    assert.doesNotMatch(qh6.summary, /your queen/i);
    assert.match(qh6.summary, /dark squares|g7|king/i);
    for (const fact of qh6.facts) {
        assert.doesNotMatch(fact, /\b\d+\s+legal\s+move/i);
    }
});

test('v4 Upgrade: ec_03 relative-pin proof (exd4 -> Rxe2), af_07 hanging pinner hxg4 + NO bogus Bh5 discovered attack, ec_04 deterministic mate-saver, ct_03 2nd-ply Nc7+ threat, luft cue, materialLead & ec_01 resource', async () => {
    // 1. ec_03: Relative pin on e3 (Re8 pinning e3 to Qe2) from BOTH White POV ("why can't I take on d4?") AND Black 3-turn dialogue!
    const ec03White = await probeCausalTruth({
        fen: AFTER_NXD4_FEN,
        playerColor: 'w',
        question: "Why can't I take on d4?",
        engine: sfEngine,
        depth: 9
    });
    assert.equal(ec03White.counterfactual?.askedSan, 'exd4');
    assert.equal(ec03White.counterfactual?.verdict, 'blunder');
    assert.match(ec03White.verifiedFacts[0] || '', /pawn on e3 is pinned to your queen on e2 by their rook on e8.*Rxe2/i);

    const ec03BlackT3 = await probeCausalTruth({
        fen: PINDEF_FEN,
        playerColor: 'b',
        question: 'wait why can their pawn not just take my knight back?',
        priorCandidateMove: 'Nxd4',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(ec03BlackT3.counterfactual?.askedSan, 'exd4');
    assert.match(ec03BlackT3.verifiedFacts[0] || '', /pawn on e3 is pinned to their queen on e2 by your rook on e8.*Rxe2/i);

    // 2. af_07: Free hxg4 hanging pinner is Verified Fact #1, NO unsafe pinned-knight moves, forbiddenClaims guards f3, and d4 -> Bh5 is NOT a discovered attack!
    const af07Pos = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Bb3', 'a6', 'Nbd2', 'Ba7', 'h3', 'h6', 'Re1', 'Bg4']);
    const af07T1 = await probeCausalTruth({
        fen: af07Pos.fen,
        beforeFen: af07Pos.beforeFen,
        playerColor: 'w',
        question: 'How annoying is that pin on my f3 knight?',
        engine: sfEngine,
        depth: 9
    });
    assert.equal(af07T1.topicPieceAnalysis?.hangingPinner?.captureSan, 'hxg4');
    assert.deepEqual(af07T1.topicPieceAnalysis?.safeMoves, [], 'Pinned f3 knight must NOT recommend moving off pin ray exposing Qd1');
    assert.match(af07T1.verifiedFacts[0] || '', /pin isn't scary.*bishop on g4.*hanging to hxg4/i);
    assert.ok(
        af07T1.forbiddenClaims.some(c => /Do NOT suggest moving the pinned knight on f3.*queen on d1/i.test(c)),
        `expected pin forbidden claim, got ${JSON.stringify(af07T1.forbiddenClaims)}`
    );

    const af07T3 = await probeCausalTruth({
        fen: af07Pos.fen,
        beforeFen: af07Pos.beforeFen,
        playerColor: 'w',
        question: 'Should I put a rook on e1/d1 or push d4 first?',
        engine: sfEngine,
        depth: 9
    });
    assert.notEqual(af07T3.counterfactual?.refutation?.motif, 'DISCOVERED_ATTACK', 'Moving Bh5 itself must NEVER be flagged as a discovered attack');
    assert.doesNotMatch(af07T3.counterfactual?.refutationSummary || '', /discovered attack/i);

    // 3. ec_04: Deterministic clutch mate-saver works BOTH with live engine and offline (engine: null)
    const clutchPos = playSanLine(['f6'], '3r2k1/pp2qp1p/2p3pQ/4B3/8/8/PPP2PPP/3R1RK1 b - - 1 20');
    const ec04Offline = await probeCausalTruth({
        fen: clutchPos.fen,
        beforeFen: clutchPos.beforeFen,
        playerColor: 'b',
        engine: null
    });
    assert.equal(ec04Offline.stoppedMateThreat?.blockedMateSan, 'Qg7#');
    assert.equal(ec04Offline.stoppedMateThreat?.playedSan, 'f6');
    assert.match(ec04Offline.verifiedFacts[0] || '', /Clutch defensive find!.*f6.*Qg7#/i);

    // 4. ct_03: 2nd-ply tactical proof on Qxb2 -> Nb5 threatening Nc7+ fork on Ke8 and Ra8
    const ct03 = await probeCausalTruth({
        fen: 'r1b1kb1r/pp3ppp/1qn1pn2/3p2B1/3P4/2NB1N2/PP3PPP/R2Q1RK1 b kq - 2 9',
        playerColor: 'b',
        question: 'Can I take the free pawn on b2 with Qxb2?',
        engine: sfEngine,
        depth: 10
    });
    assert.match(ct03.counterfactual?.comparisonSummary || '', /Nb5.*Nc7\+.*fork.*king on e8.*rook on a8/i);
    assert.equal(ct03.counterfactual?.refutation?.motif, 'FORK_THREAT');

    // 5. ct_06 & nd_08: Back-rank mate refutations include crisp luft concept cue
    const ct06 = await probeCausalTruth({
        fen: '3r2k1/1p3ppp/p7/8/8/RQ6/P4PPP/6K1 w - - 0 1',
        playerColor: 'w',
        question: 'Is Qxb7 a free pawn?',
        engine: sfEngine,
        depth: 9
    });
    assert.match(ct06.counterfactual?.comparisonSummary || '', /create luft \(an escape square for your king\)/i);

    // 6. ct_10: Pinned-defender blunder notes moving Nf6 off Bg5 pin line exposing Qd8
    const droppedQ = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'Nc3', 'd6', 'Bg5', 'O-O', 'Nd5', 'Nxd5']);
    const ct10 = await probeCausalTruth({
        fen: droppedQ.fen,
        beforeFen: droppedQ.beforeFen,
        playerColor: 'b',
        engine: sfEngine,
        depth: 9
    });
    assert.match(ct10.refutation?.summary || '', /pinned by their bishop on g5.*pin line.*queen on d8/i);

    // 7. ec_07: Material lead ("up a full piece") + practical move unmasking the c-file
    const ec07 = await probeCausalTruth({
        fen: '2r3k1/pp3ppp/2n1p3/3pP3/3P4/2N2N2/PP3PPP/2R3K1 w - - 0 20',
        playerColor: 'w',
        question: '18 seconds left, quick — what should I focus on?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec07.materialLead?.label, 'up a full piece');
    assert.ok(ec07.verifiedFacts.some(f => /up a full piece.*c-file/i.test(f)), `expected materialLead + c-file fact, got ${JSON.stringify(ec07.verifiedFacts)}`);

    // 8. ec_01: Post-blunder practical fighting resource (Rxd4/Nxd4 recapture after Qd4?? Nxd4)
    const shockQ = playSanLine(['Qd4'], '3r2k1/pp3ppp/2n1p3/8/8/2Q2N2/PP3PPP/3R2K1 w - - 0 22');
    const ec01 = await probeCausalTruth({
        fen: shockQ.fen,
        beforeFen: shockQ.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 9
    });
    assert.match(ec01.practicalResource || '', /After Nxd4, you can still recapture with (?:Rxd4|Nxd4) and keep fighting/i);
});

test('v5 Upgrade: enemyRelativePins (rh_05 & ec_03 T1/T2/T3), ct_03 non-ambiguous Nb5 wording, ct_07 dynamic c3->d5# origin, and ec_07 clean pin-free facts', async () => {
    const P_SCREENSHOT_PIN = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4P2q/PP1BQP1P/1K1R3R b - - 0 1';

    // 1a. rh_05: Surfaces opponent's relative pin (White e3 pawn pinned to Qe2 by Black Re8) as enemyRelativePins & verifiedFacts[0]
    const rh05 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'What pattern should I look for here?',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(Array.isArray(rh05.enemyRelativePins) && rh05.enemyRelativePins.length === 1);
    assert.equal(rh05.enemyRelativePins[0].pinned, 'e3');
    assert.equal(rh05.enemyRelativePins[0].behind, 'e2');
    assert.equal(rh05.enemyRelativePins[0].pinner, 'e8');
    assert.match(
        rh05.verifiedFacts[0] || '',
        /Their pawn on e3 is pinned to their queen on e2 by your rook on e8.*cannot safely move off the e-file without dropping their queen/i
    );

    // 1b. ec_03 T1: Two-move comparison ("Why is Nxd4 better than taking on e3?") explains e3->Qe2 pin AND why Rxe3 drops rook to fxe3 without contradicting Stockfish
    const ec03T1 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'Why is Nxd4 better than taking on e3?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec03T1.enemyRelativePins.length, 1);
    assert.equal(ec03T1.counterfactual?.askedSan, 'Nxd4');
    assert.equal(ec03T1.counterfactual?.comparedMove?.askedSan, 'Rxe3');
    assert.equal(ec03T1.counterfactual?.comparedMove?.worseThanPrimary, true);
    assert.match(
        ec03T1.counterfactual?.comparisonSummary || '',
        /pawn on e3 is pinned to their queen on e2 by your rook on e8.*exd4.*Rxe2.*taking on e3 \(Rxe3\) drops your rook to fxe3.*pawn on f2/i
    );

    // 1c. ec_03 T2 via previousTurns & T3 recapture proof stay 100% grounded on e3->Qe2 pin
    const ec03T2 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'wait why? I still do not get it.',
        previousTurns: [{ player: 'Why is Nxd4 better than taking on e3?', pena: 'Their e3 pawn is pinned.' }],
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec03T2.counterfactual?.askedSan, 'Nxd4');
    assert.match(ec03T2.counterfactual?.comparisonSummary || '', /pawn on e3 is pinned to their queen on e2 by your rook on e8.*Rxe2/i);

    const ec03T3 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'wait why can their pawn not just take my knight back?',
        priorCandidateMove: 'Nxd4',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec03T3.counterfactual?.askedSan, 'exd4');
    assert.match(ec03T3.counterfactual?.comparisonSummary || '', /pawn on e3 is pinned to their queen on e2 by your rook on e8.*Rxe2/i);

    // 2. ct_03: Nb5 wording explicitly states queen is stuck offside on b2 and Nb5 does NOT attack b2 directly
    const ct03 = await probeCausalTruth({
        fen: 'r1b1kb1r/pp3ppp/1qn1pn2/3p2B1/3P4/2NB1N2/PP3PPP/R2Q1RK1 b kq - 2 9',
        playerColor: 'b',
        question: 'Can I take the free pawn on b2 with Qxb2?',
        engine: sfEngine,
        depth: 10
    });
    const ct03Summary = ct03.counterfactual?.comparisonSummary || '';
    assert.match(ct03Summary, /threatening a devastating Nc7\+ fork on your king on e8 and rook on a8 while your queen is stuck offside on b2 \(Nb5 does not attack b2 directly, it sets up Nc7\+\)/i);
    assert.doesNotMatch(ct03Summary, /harassing/i);

    // 3. ct_07: Legal's Mate dynamically names exact mating knight origin square (c3 -> Nd5#) on both T1 and T2
    const legals = playSanLine(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']);
    const ct07T1 = await probeCausalTruth({
        fen: legals.fen,
        beforeFen: legals.beforeFen,
        playerColor: 'w',
        question: 'Is my f3 knight completely pinned so I cannot play Nxe5?',
        engine: sfEngine,
        depth: 10
    });
    assert.match(ct07T1.counterfactual?.comparisonSummary || '', /Bxf7\+, forcing Ke7, and then your knight on c3 plays Nd5# for forced checkmate/i);

    const ct07T2 = await probeCausalTruth({
        fen: legals.fen,
        beforeFen: legals.beforeFen,
        playerColor: 'w',
        question: 'What happens if they take my queen with Bxd1?',
        priorCandidateMove: 'Nxe5',
        engine: sfEngine,
        depth: 10
    });
    assert.match(
        ct07T2.counterfactual?.comparisonSummary || '',
        /Bxf7\+, forcing Ke7, and then your knight on c3 delivers checkmate with Nd5#/i
    );

    // 4. ec_07: Super-short, 100% factual materialLead + c-file practical fact with ZERO bogus pin claims against Rc1
    const ec07 = await probeCausalTruth({
        fen: '2r3k1/pp3ppp/2n1p3/3pP3/3P4/2N2N2/PP3PPP/2R3K1 w - - 0 20',
        playerColor: 'w',
        question: '18 seconds left, quick — what should I focus on?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec07.materialLead?.label, 'up a full piece');
    assert.deepEqual(ec07.enemyRelativePins, []);
    assert.match(ec07.verifiedFacts[0] || '', /You're up a full piece.*knight off c3.*c-file.*rook on c1/i);
    assert.doesNotMatch(ec07.verifiedFacts[0] || '', /\bNb5\b/, 'Practical lead fact stays hint-safe so it survives hideMoves/hint filtering');
    for (const f of ec07.verifiedFacts) {
        assert.doesNotMatch(f, /\bpin(?:ned|ning)?\b/i, `ec_07 must NEVER mention a pin: ${f}`);
    }
    assert.doesNotMatch(ec07.nullMoveThreat?.summary || '', /\bpin(?:ned|ning)?\b/i, 'ec_07 nullMoveThreat must NEVER invent a knight-created pin against Rc1');
});

test('v6 Upgrade: grounded move reasons (ct_01 f5), Turn-2 secondTurnDepth (ct_05/ct_06/ct_08), ec_03 T1-T3 consistency, ct_04 fxe3 proof, ec_06 f3 distinction, and af_04 Tarrasch passed-pawn detection', async () => {
    const P_SCREENSHOT_PIN = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4P2q/PP1BQP1P/1K1R3R b - - 0 1';

    // 1. ct_01: describeVerifiedMoveReason & probeCausalTruth attach grounded reason to f5 (ZERO fake attacks/pins)
    const f5Reason = describeVerifiedMoveReason(BA8_G2_FEN, 'f5', 'b');
    assert.ok(f5Reason && f5Reason.split(/\s+/).length <= 10, `expected concise reason, got "${f5Reason}"`);
    assert.match(f5Reason, /g4.*kingside\s+space/i);
    assert.doesNotMatch(f5Reason, /\b(?:attacks?\s+a\s+white|pin|threatens?\s+a\s+pin)\b/i);

    const ct01 = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'My bishop on a8 is attacking their pawn on g2 — is taking on g2 good, or what should I do?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct01.bestMove?.san, 'f5');
    assert.match(ct01.bestMove?.reason || '', /g4.*kingside\s+space/i);
    assert.equal(ct01.counterfactual?.bestAlternativeSan, 'f5');
    assert.match(ct01.counterfactual?.bestAlternativeReason || '', /g4.*kingside\s+space/i);
    assert.match(ct01.counterfactual?.bestAlternativeSummary || '', /^f5 holds things together much better \(.*g4.*\)\.$/i);
    assert.ok(ct01.verifiedFacts.some(f => /f5 holds things together much better \(.*g4.*\)/i.test(f)));
    assert.doesNotMatch(ct01.counterfactual?.bestAlternativeSummary || '', /\b(?:attacks?\s+.*white|pin)\b/i);

    // 2. True Turn-2 Depth Layer: ct_05 (Noah's Ark c5 -> Qe3 -> c4), ct_06 (Rd1# luft h3/g3 & Kf1), ct_08 (Petrov Nc6+ -> Be7/Qe7 -> Nxd8)
    const noahs = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4']);
    const ct05 = await probeCausalTruth({
        fen: noahs.fen,
        beforeFen: noahs.beforeFen,
        playerColor: 'w',
        question: 'Should I recapture on d4 with Qxd4 right now?',
        engine: sfEngine,
        depth: 10
    });
    assert.match(ct05.counterfactual?.secondTurnDepth || '', /c5.*queen on d4.*Q[a-h][1-8].*c4.*bishop on b3.*no safe square/i);
    assert.equal(ct05.counterfactual?.refutation?.secondTurnDepth, ct05.counterfactual?.secondTurnDepth);
    assert.ok(ct05.counterfactual?.bestAlternativeReason, 'ct_05 bestAlternativeReason populated');

    const ct06 = await probeCausalTruth({
        fen: '3r2k1/1p3ppp/p7/8/8/RQ6/P4PPP/6K1 w - - 0 1',
        playerColor: 'w',
        question: 'Is Qxb7 a free pawn?',
        engine: sfEngine,
        depth: 9
    });
    assert.match(ct06.counterfactual?.secondTurnDepth || '', /king on g1.*f2-g2-h2.*Rd1#.*h3 or g3.*(?:Qb1|Kf1)/i);
    assert.equal(ct06.counterfactual?.refutation?.secondTurnDepth, ct06.counterfactual?.secondTurnDepth);
    assert.match(ct06.bestMove?.reason || '', /escape off the back rank|back-rank/i);

    const petrov = playSanLine(['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2']);
    const ct08 = await probeCausalTruth({
        fen: petrov.fen,
        beforeFen: petrov.beforeFen,
        playerColor: 'b',
        question: 'Why can I not just retreat my attacked knight with Nf6?',
        engine: sfEngine,
        depth: 10
    });
    assert.match(ct08.counterfactual?.secondTurnDepth || '', /Nc6\+.*queen on e2.*queen on d8.*(?:Be7|Qe7).*Nxd8/i);
    assert.equal(ct08.counterfactual?.refutation?.secondTurnDepth, ct08.counterfactual?.secondTurnDepth);

    // 3. ec_03 T1, T2, T3 crystal-clear zero-contradiction pin + fxe3 + Qd3(d4) + Qf5+
    const ec03T1 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'Why is Nxd4 better than taking on e3?',
        engine: sfEngine,
        depth: 10
    });
    assert.match(
        ec03T1.counterfactual?.comparisonSummary || '',
        /Nxd4 exploits the pin.*pawn on e3 is pinned to their queen on e2 by your rook on e8.*exd4.*Rxe2.*taking on e3 \(Rxe3\) drops your rook to fxe3.*pawn on f2.*bishop on d2.*Qd3.*knight on d4.*Qf5\+/i
    );
    assert.match(ec03T1.counterfactual?.refutationSummary || '', /White can dodge the pin with Qd3.*knight on d4/i);
    assert.doesNotMatch(ec03T1.counterfactual?.refutationSummary || '', /rook on e8/i);
    assert.match(ec03T1.counterfactual?.secondTurnDepth || '', /rook on e8.*queen on e2.*e3.*exd4.*Rxe2.*fxe3/i);

    const ec03T2 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'wait why? I still do not get it.',
        previousTurns: [{ player: 'Why is Nxd4 better than taking on e3?', pena: 'Nxd4 exploits the pin on e3.' }],
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec03T2.counterfactual?.comparedMove?.askedSan, 'Rxe3', 'T2 inherits compared move Rxe3 from T1');
    assert.match(ec03T2.counterfactual?.secondTurnDepth || '', /rook on e8.*queen on e2.*exd4.*Rxe2.*fxe3/i);

    const ec03T3 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'wait why can their pawn not just take my knight back?',
        priorCandidateMove: 'Nxd4',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec03T3.counterfactual?.askedSan, 'exd4');
    assert.match(ec03T3.counterfactual?.refutationSummary || '', /pawn on e3 is pinned to their queen on e2 by your rook on e8.*Rxe2/i);
    assert.match(ec03T3.counterfactual?.refutation?.summary || '', /pawn on e3 is pinned to their queen on e2 by your rook on e8.*Rxe2/i);
    assert.doesNotMatch(ec03T3.counterfactual?.refutationSummary || '', /Nxd4.*bad|Qd3|bishop on f4/i);
    assert.doesNotMatch(ec03T3.counterfactual?.refutation?.summary || '', /Nxd4.*bad|Qd3|bishop on f4/i);

    // 4. ct_04: Qxe3?? refutation proves f2 pawn is NOT pinned (fxe3, also guarded by Bd2) + Qf5+ stronger
    const ct04 = await probeCausalTruth({
        fen: P_SCREENSHOT_PIN,
        playerColor: 'b',
        question: 'Their e3 pawn is pinned, so should I take it with Qxe3?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct04.counterfactual?.verdict, 'blunder');
    assert.equal(ct04.counterfactual?.refutation?.firstMove, 'fxe3');
    assert.equal(ct04.counterfactual?.refutation?.firstMoveSan, 'fxe3');
    assert.match(
        ct04.counterfactual?.comparisonSummary || '',
        /Qxe3 is a blunder — even though e3 is pinned to White's queen on e2, the f2 pawn is NOT pinned and immediately recaptures your queen with fxe3 \(also guarded by Bd2\)\. Qf5\+ is much stronger/i
    );
    assert.ok(ct04.verifiedFacts.some(f => /backed up by their pawn on f2 and bishop on d2/i.test(f)));

    // 5a. ec_06: f3 explicitly distinguishes g1 knight's best square (f3) and e1-h4 diagonal as Fact #1
    const ec06Pos = playSanLine(['f3'], 'rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/2N5/PPPP1PPP/R1BQK1NR w KQkq - 4 4');
    const ec06 = await probeCausalTruth({
        fen: ec06Pos.fen,
        beforeFen: ec06Pos.beforeFen,
        playerColor: 'w',
        question: 'Stop being vague — just tell me specifically what f3 hurt!',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ec06.verifiedFacts[0], "f3 takes away your g1 knight's best square (f3) and weakens the e1-h4 diagonal toward your king.");
    assert.equal(ec06.refutation?.summary, ec06.verifiedFacts[0]);
    assert.ok(ec06.bestMove?.san && ec06.bestMove?.reason, `ec_06 bestMove must have grounded reason, got ${JSON.stringify(ec06.bestMove)}`);
    assert.match(describeVerifiedMoveReason(ec06Pos.beforeFen, 'Nf3', 'w'), /develops the knight toward the center/i);

    // 5b. af_04: Passed pawn + Rook behind passed pawn (Tarrasch rule) AND exact a5-vs-a6 rook endgame
    const AF04_PASSED_FEN = '5rk1/5ppp/4p3/P2p4/3P4/4P3/5PPP/R5K1 w - - 0 28';
    const passedBoard = new Chess(AF04_PASSED_FEN);
    assert.equal(isPassedPawn(passedBoard, 'a5', 'w'), true);

    const passedA5 = analyzePieceOnSquare(AF04_PASSED_FEN, 'a5', { playerColor: 'w' });
    assert.equal(passedA5.isPassedPawn, true);
    assert.match(passedA5.facts[0] || '', /passed a5 pawn.*rook on a1.*Tarrasch rule/i);

    const tarraschRa1 = analyzePieceOnSquare(AF04_PASSED_FEN, 'a1', { playerColor: 'w' });
    assert.equal(tarraschRa1.behindPassedPawn, 'a5');
    assert.equal(
        tarraschRa1.facts[0],
        'Your rook on a1 sits behind your passed a5 pawn (Tarrasch rule) — it supports the push while staying active along the file; avoid passive side-steps unless defending a real threat.'
    );

    const AF04_EXACT_FEN = '5rk1/5ppp/p3p3/P2p4/3P4/4P3/5PPP/R5K1 w - - 0 28';
    assert.equal(isPassedPawn(new Chess(AF04_EXACT_FEN), 'a5', 'w'), false, 'a5 is NOT passed when Black has a pawn on a6');
    const exactA5 = analyzePieceOnSquare(AF04_EXACT_FEN, 'a5', { playerColor: 'w' });
    assert.equal(exactA5.isPassedPawn, false);
    assert.match(exactA5.facts[0] || '', /fixed by their a6 pawn.*not passed yet.*b- or c-file.*attack a6/i);
    const exactRa1 = analyzePieceOnSquare(AF04_EXACT_FEN, 'a1', { playerColor: 'w' });
    assert.match(exactRa1.facts[0] || '', /rook on a1.*behind your a5 pawn.*a6.*b- or c-file/i);
});

test('v7 Upgrade: opponent-move POV guard (playedBy, opponent_blunder, zero false praise), slang/colored-bishop/castling/strategic pivots, ct_03 T1 anaphora, and ct_09 pre-move wording', async () => {
    // 1. Opponent-move POV on game_beginner_650:
    //    - Ply 8 (...Nf6 blocking Scholar's Mate Qxf7#) MUST have playedBy='opponent', stoppedMateThreat=null, ZERO "Your Nf6 move"
    const scholarNf6 = playSanLine(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6']);
    const oppDefend = await probeCausalTruth({
        fen: scholarNf6.fen,
        beforeFen: scholarNf6.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(oppDefend.playedBy, 'opponent');
    assert.equal(oppDefend.stoppedMateThreat, null, 'Opponent defending our mate threat must NEVER set stoppedMateThreat');
    assert.ok(['solid', 'strong'].includes(oppDefend.verdict), `Expected solid/strong on opponent defense, got ${oppDefend.verdict}`);
    for (const f of oppDefend.verifiedFacts) {
        assert.doesNotMatch(f, /\bYour\s+Nf6\s+move\b/i, `Must never attribute opponent Nf6 to player: ${f}`);
        assert.doesNotMatch(f, /Clutch defensive find/i, `Must never praise opponent defense as player clutch find: ${f}`);
    }
    assert.ok(oppDefend.verifiedFacts.some(f => /^Their Nf6 move\b/i.test(f)));

    //    - Ply 22 (...Bxd7?? walking into Qxh8#) MUST have playedBy='opponent', verdict='opponent_blunder', actionable player fact
    const oppBlunderMate = playSanLine([
        'e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6',
        'Nc3', 'Nd4', 'Qg3', 'Nxc2+', 'Kd1', 'Nxa1', 'Qxe5+', 'Be7',
        'Nd5', 'd6', 'Nxf6+', 'Kf8', 'Nd7+', 'Bxd7'
    ]);
    const bxd7Res = await probeCausalTruth({
        fen: oppBlunderMate.fen,
        beforeFen: oppBlunderMate.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(bxd7Res.playedBy, 'opponent');
    assert.equal(bxd7Res.verdict, 'opponent_blunder');
    assert.equal(bxd7Res.stoppedMateThreat, null);
    assert.ok(bxd7Res.deltaCp > 500, `Expected large positive deltaCp for White, got ${bxd7Res.deltaCp}`);
    assert.equal(bxd7Res.bestMove?.san, 'Qxh8#');
    assert.match(bxd7Res.verifiedFacts[0] || '', /^Their Bxd7 slipped.*Qxh8#/i);
    for (const f of bxd7Res.verifiedFacts) {
        assert.doesNotMatch(f, /\bYour\s+Bxd7\b/i);
    }

    //    - Non-mate opponent blunder (...d6?? with +250cp swing via mock engine) emits player-actionable "Their d6 slipped" fact
    const d6Pos = playSanLine([
        'e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6',
        'Nc3', 'Nd4', 'Qg3', 'Nxc2+', 'Kd1', 'Nxa1', 'Qxe5+', 'Be7',
        'Nd5', 'd6'
    ]);
    const mockEngineD6 = {
        async lines(f) {
            if (f === d6Pos.beforeFen) {
                return [{ move: 'e8f8', pv: ['e8f8'], depth: 12, score: { cp: 50, mate: null } }];
            }
            return [{ move: 'd5f6', pv: ['d5f6', 'e8f8'], depth: 12, score: { cp: 303, mate: null } }];
        }
    };
    const d6Res = await probeCausalTruth({
        fen: d6Pos.fen,
        beforeFen: d6Pos.beforeFen,
        playerColor: 'w',
        engine: mockEngineD6,
        depth: 10
    });
    assert.equal(d6Res.playedBy, 'opponent');
    assert.equal(d6Res.verdict, 'opponent_blunder');
    assert.equal(d6Res.deltaCp, 353);
    assert.equal(d6Res.bestMove?.san, 'Nxf6+');
    assert.match(d6Res.verifiedFacts[0] || '', /^Their d6 slipped — you now have a strong chance \(gives check and captures on f6\)!$/i);

    // 2. Messy slang normalization + dark/light-squared bishop resolution + explicit castling + strategic theme pivots
    const CARO_FEN = playSanLine(['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'O-O', 'Nc6', 'c3', 'Qb6']).fen;
    const trCaro = new DialogueTracker();
    trCaro.recordTurn(CARO_FEN, {
        userQuestion: 'is my d4 pawn hanging right now?',
        coachReply: 'Your pawn on d4 is guarded by c3 and Nf3.'
    });
    const darkBDir = trCaro.steeringDirective(CARO_FEN, 'ok cool thx, what abt my dark bishop tho?', { playerColor: 'w' });
    assert.equal(darkBDir.topic.acknowledgedPrevious, true);
    assert.equal(darkBDir.topic.pivotDetected, true);
    assert.equal(darkBDir.topic.intent, 'piece_question');
    assert.equal(darkBDir.topic.focusSquare, 'c1', 'White dark-squared bishop is on c1 (dark square)');
    assert.equal(darkBDir.topic.focusPiece?.type, 'b');
    assert.equal(darkBDir.topic.focusPiece?.squareColor, 'dark');
    assert.ok(darkBDir.doNotRepeat.some(m => /d4/i.test(m)), 'd4 demoted into doNotRepeat on pivot');
    assert.match(darkBDir.topic.normalized, /thanks.*about.*though/i);

    // Light-squared bishop resolution picks e2 (light square: (4+1)%2 === 1)
    const lightBTopic = parseUserTopic('what abt ur light-squared bishop pls?', { fen: CARO_FEN, playerColor: 'w' });
    assert.equal(lightBTopic.focusSquare, 'e2');
    assert.equal(lightBTopic.focusPiece?.squareColor, 'light');

    // Castling long ("yeah yeah i see the knight, can i castle long?") -> O-O-O + pivot, then "after castling queenside" -> kingside_attack
    const CASTLE_FEN = playSanLine([
        'e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6', 'Be3', 'e5', 'Nb3', 'Be7',
        'f3', 'Be6', 'Qd2', 'O-O'
    ]).fen;
    const trCastle = new DialogueTracker();
    trCastle.recordTurn(CASTLE_FEN, {
        userQuestion: 'Is my knight on b3 misplaced out there?',
        coachReply: 'Your knight on b3 is cramped.'
    });
    const castleLongDir = trCastle.steeringDirective(CASTLE_FEN, 'yeah yeah i see the knight, can i castle long?', { playerColor: 'w' });
    assert.equal(castleLongDir.topic.acknowledgedPrevious, true);
    assert.equal(castleLongDir.topic.pivotDetected, true);
    assert.equal(castleLongDir.topic.askedMove?.move?.san, 'O-O-O');
    assert.ok(castleLongDir.doNotRepeat.some(m => /b3/i.test(m)), 'b3 knight demoted on castling pivot');

    trCastle.recordTurn(CASTLE_FEN, {
        userQuestion: 'yeah yeah i see the knight, can i castle long?',
        coachReply: 'O-O-O is completely safe and playable here.',
        topic: castleLongDir.topic
    });
    const attackAfterCastle = trCastle.steeringDirective(CASTLE_FEN, 'after castling queenside what should my main attack be?', { playerColor: 'w' });
    assert.equal(attackAfterCastle.topic.askedMove, null, 'Post-castling premise must not re-parse O-O-O as candidate move');
    assert.equal(attackAfterCastle.topic.strategicTheme, 'kingside_attack');
    assert.equal(attackAfterCastle.topic.pivotDetected, true);

    // Strategic themes: endgame_transition, weak_squares, rook_lift, queenside_play, game_review, and direct move ask ("one concrete best move")
    const trThemes = new DialogueTracker();
    const KID_FEN = playSanLine(['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7']).fen;
    trThemes.recordTurn(KID_FEN, {
        userQuestion: 'What about my g5 bishop?',
        coachReply: 'Watch your bishop on g5.'
    });
    const weakDir = trThemes.steeringDirective(KID_FEN, 'Okay cool, leaving the bishop aside — what are their weakest squares I can target?', { playerColor: 'w' });
    assert.equal(weakDir.topic.strategicTheme, 'weak_squares');
    assert.equal(weakDir.topic.pivotDetected, true);
    assert.ok(weakDir.doNotRepeat.some(m => /g5/i.test(m)));

    trThemes.recordTurn(KID_FEN, { userQuestion: 'weak squares', coachReply: 'Target d5.', topic: weakDir.topic });
    const rookDir = trThemes.steeringDirective(KID_FEN, 'Could a rook lift or open-file rook plan work for me later?', { playerColor: 'w' });
    assert.equal(rookDir.topic.strategicTheme, 'rook_lift');
    assert.equal(rookDir.topic.pivotDetected, true);

    trThemes.recordTurn(KID_FEN, { userQuestion: 'rook lift', coachReply: 'Rook lift works.', topic: rookDir.topic });
    const egDir = trThemes.steeringDirective(KID_FEN, 'If queens get traded and we head into an endgame, how should I think about it?', { playerColor: 'w' });
    assert.equal(egDir.topic.strategicTheme, 'endgame_transition');
    assert.equal(egDir.topic.pivotDetected, true);

    const qsTopic = parseUserTopic('Actually what about my queenside — is pushing b4 or c5 my real break?', { fen: KID_FEN, playerColor: 'w' });
    assert.equal(qsTopic.strategicTheme, 'queenside_play');

    const reviewTopic = parseUserTopic('review my game — what was my biggest mistake and what should I practice?', { fen: KID_FEN, playerColor: 'w' });
    assert.equal(reviewTopic.intent, 'game_review');
    assert.equal(reviewTopic.strategicTheme, 'game_review');

    const oneMoveTopic = parseUserTopic('Okay just give me one concrete best move to play right now.', { fen: KID_FEN, playerColor: 'w' });
    assert.equal(oneMoveTopic.intent, 'ask_for_move');
    assert.equal(oneMoveTopic.wantsMoveReveal, 'direct');

    // 3. ct_03 T1 ("What happens if I take it anyway?") resolves Qxb2 + Nb5 -> Nc7+ refutation AND secondTurnDepth
    const P_POISONED_B2 = 'r1b1kb1r/pp3ppp/1qn1pn2/3p2B1/3P4/2NB1N2/PP3PPP/R2Q1RK1 b kq - 2 9';
    const ct03Tr = new DialogueTracker();
    const ct03D0 = ct03Tr.steeringDirective(P_POISONED_B2, 'Can I take the free pawn on b2 with Qxb2?', { playerColor: 'b' });
    const ct03T0 = await probeCausalTruth({
        fen: P_POISONED_B2,
        playerColor: 'b',
        question: 'Can I take the free pawn on b2 with Qxb2?',
        topic: ct03D0.topic,
        engine: sfEngine,
        depth: 10
    });
    ct03Tr.recordTurn(P_POISONED_B2, {
        userQuestion: 'Can I take the free pawn on b2 with Qxb2?',
        coachReply: 'Qxb2 runs into Nb5 threatening Nc7+.',
        topic: ct03D0.topic,
        causal: ct03T0
    });
    const ct03D1 = ct03Tr.steeringDirective(P_POISONED_B2, 'What happens if I take it anyway?', { playerColor: 'b' });
    const ct03T1 = await probeCausalTruth({
        fen: P_POISONED_B2,
        playerColor: 'b',
        question: 'What happens if I take it anyway?',
        topic: ct03D1.topic,
        priorCandidateMove: ct03D1.priorCandidateMove,
        priorCandidateLine: ct03D1.priorCandidateLine,
        previousTurns: [{ player: 'Can I take the free pawn on b2 with Qxb2?', pena: 'Qxb2 runs into Nb5.' }],
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct03T1.counterfactual?.askedSan, 'Qxb2');
    assert.ok(['blunder', 'mistake'].includes(ct03T1.counterfactual?.verdict));
    assert.match(ct03T1.counterfactual?.refutationSummary || '', /Nb5.*Nc7\+/i);
    assert.ok(ct03T1.counterfactual?.secondTurnDepth && /Nc7\+/i.test(ct03T1.counterfactual.secondTurnDepth), `expected secondTurnDepth with Nc7+, got ${ct03T1.counterfactual?.secondTurnDepth}`);

    // 4. ct_09 pre-move wording free of "your bishop on h7" and free of bogus sacrifice refutation
    const GREEK_GIFT = 'r1bq1rk1/pppn1ppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/R1BQK2R w KQ - 1 8';
    const ct09 = await probeCausalTruth({
        fen: GREEK_GIFT,
        playerColor: 'w',
        question: 'Does Bxh7+ actually work here, and what if they take with Kxh7?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct09.refutation, null, 'Winning tactical sacrifice Bxh7+ must not mirror raw refutation onto top-level causal.refutation');
    const allCt09Text = [
        ct09.counterfactual?.comparisonSummary || '',
        ct09.counterfactual?.refutationSummary || '',
        ct09.counterfactual?.secondTurnDepth || '',
        ...(ct09.verifiedFacts || [])
    ].join(' ');
    assert.doesNotMatch(allCt09Text, /bishop\s+on\s+h7/i, `ct_09 pre-move wording must never claim "bishop on h7": ${allCt09Text}`);
    assert.match(ct09.counterfactual?.comparisonSummary || '', /Bxh7\+.*strong tactical sacrifice.*(?:Kxh7|Kh8)/i);

    // Deterministic accepted-Kxh7 Greek Gift check: even when engine top reply is Kxh7 (negative SEE),
    // causal.refutation MUST stay null and ZERO "bishop on h7" or "wins it for free" text may leak!
    const mockGreekEngine = {
        async lines(f) {
            if (f === GREEK_GIFT) {
                return [{ move: 'd3h7', pv: ['d3h7', 'g8h7', 'f3g5', 'h7g8', 'd1h5'], depth: 12, score: { cp: 260, mate: null } }];
            }
            return [{ move: 'g8h7', pv: ['g8h7', 'f3g5', 'h7g8', 'd1h5'], depth: 12, score: { cp: -260, mate: null } }];
        }
    };
    const ct09Accepted = await probeCausalTruth({
        fen: GREEK_GIFT,
        playerColor: 'w',
        question: 'Does Bxh7+ actually work here, and what if they take with Kxh7?',
        engine: mockGreekEngine,
        depth: 12
    });
    assert.equal(ct09Accepted.refutation, null);
    assert.equal(ct09Accepted.counterfactual?.refutation, null);
    assert.equal(ct09Accepted.counterfactual?.secondTurnDepth, '');
    assert.match(ct09Accepted.counterfactual?.comparisonSummary || '', /Bxh7\+ is a strong tactical sacrifice — after Kxh7, Ng5\+, Kg8, Qh5/i);
    const allAcceptedText = [
        ct09Accepted.counterfactual?.comparisonSummary || '',
        ct09Accepted.counterfactual?.refutationSummary || '',
        ct09Accepted.counterfactual?.secondTurnDepth || '',
        ...(ct09Accepted.verifiedFacts || [])
    ].join(' ');
    assert.doesNotMatch(allAcceptedText, /bishop\s+on\s+h7|wins it for free/i);
});

test('v8 Upgrade: detectMoveSkewer (ut_01 Re1+ & und_04 Bb4), en passant explainer (ut_06 exd6 + T1), Philidor smothered mate (ut_02 + T1 Kg8), K+P opposition (ues_01), checkmate terminal guard (Qxh8#), and af_06 hanging Ne4', async () => {
    // 1. Deterministic Skewer Detector: ut_01 (Re1+ on Ke6 + Qe8) and und_04 (Bb4! on Qc5 + Rf8)
    const P_UT_SKEWER = '4q3/pp3ppp/2p1k3/8/8/2P2N2/PP3PPP/3R2K1 w - - 0 30';
    const re1Skewer = detectMoveSkewer(P_UT_SKEWER, 'Re1+', 'w');
    assert.ok(re1Skewer, 'detectMoveSkewer must detect Re1+ royal skewer through Ke6 to Qe8');
    assert.equal(re1Skewer.isRoyalSkewer, true);
    assert.equal(re1Skewer.front.type, 'k');
    assert.equal(re1Skewer.front.square, 'e6');
    assert.equal(re1Skewer.behind.type, 'q');
    assert.equal(re1Skewer.behind.square, 'e8');
    assert.match(re1Skewer.summary, /Re1\+ is a skewer.*checking their king on e6.*e-file.*wins their queen on e8 behind it/i);
    assert.equal(detectMoveSkewer(P_UT_SKEWER, 'Rd6+', 'w'), null, 'Blunder Rd6+ (Kxd6) must NOT be called a skewer');

    const ut01T0 = await probeCausalTruth({
        fen: P_UT_SKEWER,
        playerColor: 'w',
        question: 'Should I check with Rd6+ or is Re1+ better here?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut01T0.bestMove?.san, 'Re1+');
    assert.ok(ut01T0.bestMove?.skewer, 'bestMove.skewer must be populated on ut_01');
    assert.match(ut01T0.bestMove?.reason || '', /skewers.*king on e6.*queen on e8/i);
    assert.ok(ut01T0.verifiedFacts.some(f => /Re1\+ is a skewer.*king on e6.*queen on e8/i.test(f)));

    const ut01T1 = await probeCausalTruth({
        fen: P_UT_SKEWER,
        playerColor: 'w',
        question: 'Why does Re1+ win material?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut01T1.counterfactual?.askedSan, 'Re1+');
    assert.ok(ut01T1.counterfactual?.skewer, 'counterfactual.skewer must be populated for Re1+');
    assert.match(ut01T1.counterfactual?.comparisonSummary || '', /Re1\+ is a skewer.*king on e6.*queen on e8/i);

    // und_04: Bb4! diagonal skewer on Qc5 + Rf8 with hint-safe motif (ZERO Bb4 spoiler in hintSummary or reason!)
    const P_UND_HINT_SKEWER = '3r1rk1/pp3ppp/8/2q5/8/P7/1PPBQPPP/2R1R1K1 w - - 0 26';
    const bb4Skewer = detectMoveSkewer(P_UND_HINT_SKEWER, 'Bb4', 'w');
    assert.ok(bb4Skewer, 'detectMoveSkewer must detect Bb4 diagonal skewer on Qc5 + Rf8');
    assert.equal(bb4Skewer.direction, 'diagonal');
    assert.equal(bb4Skewer.front.type, 'q');
    assert.equal(bb4Skewer.front.square, 'c5');
    assert.equal(bb4Skewer.behind.type, 'r');
    assert.equal(bb4Skewer.behind.square, 'f8');
    assert.match(bb4Skewer.hintSummary, /diagonal skewer.*queen on c5.*rook behind it on f8/i);
    assert.doesNotMatch(bb4Skewer.hintSummary, /\b(?:Bb4|d2b4|b4)\b/i, 'hintSummary must stay 100% hint-safe');
    assert.doesNotMatch(bb4Skewer.reason, /\b(?:Bb4|d2b4|b4)\b/i, 'bestMove.reason for diagonal skewer must stay hint-safe');

    const und04 = await probeCausalTruth({
        fen: P_UND_HINT_SKEWER,
        playerColor: 'w',
        question: "give me a small nudge, don't tell me the move!",
        engine: sfEngine,
        depth: 10
    });
    assert.equal(und04.bestMove?.san, 'Bb4');
    assert.ok(und04.bestMove?.skewer);
    assert.ok(und04.verifiedFacts.some(f => /Look for a diagonal skewer.*queen on c5.*rook behind it on f8/i.test(f)));

    // 2. Deterministic En Passant Explainer: ut_06 (exd6! after ...d5 forking Rc7 and Ne7) + T1 "how can my pawn take on d6?!"
    const ut06Pos = playSanLine(['d5'], '6k1/pprpnppp/8/4P3/8/5N1P/PP3PP1/3R2K1 b - - 0 25');
    const epDirect = describeEnPassantMove(ut06Pos.fen, 'e5d6', 'w');
    assert.ok(epDirect, 'describeEnPassantMove must recognize e5d6 en passant');
    assert.match(epDirect.summary, /exd6 is an en passant capture.*d-pawn just jumped two squares from d7 to d5.*e5 pawn.*empty d6 square.*forking.*rook on c7.*knight on e7/i);

    const ut06T0 = await probeCausalTruth({
        fen: ut06Pos.fen,
        beforeFen: ut06Pos.beforeFen,
        playerColor: 'w',
        question: 'They just pushed d5 — do I have a tactic here, or should I play Rd2?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut06T0.bestMove?.san, 'exd6');
    assert.ok(ut06T0.bestMove?.enPassant, 'bestMove.enPassant must be populated');
    assert.match(ut06T0.bestMove?.reason || '', /en passant.*d6.*forking.*rook on c7.*knight on e7/i);
    assert.ok(ut06T0.verifiedFacts.some(f => /exd6 is an en passant capture.*d7 to d5.*d6/i.test(f)));
    assert.match(ut06T0.counterfactual?.secondTurnDepth || '', /exd6 is an en passant capture/i);

    const ut06T1 = await probeCausalTruth({
        fen: ut06Pos.fen,
        beforeFen: ut06Pos.beforeFen,
        playerColor: 'w',
        question: 'Wait, how can my pawn take on d6?!',
        engine: sfEngine,
        depth: 10
    });
    assert.match(ut06T1.verifiedFacts[0] || '', /^exd6 is an en passant capture.*d7 to d5.*empty d6 square/i, `Expected en passant explanation as Fact #1, got: ${ut06T1.verifiedFacts[0]}`);
    assert.ok(ut06T1.counterfactual?.enPassant);
    assert.match(ut06T1.counterfactual?.comparisonSummary || '', /exd6 is an en passant capture/i);

    // 3. Forced Mate Sequence & Philidor Smothered Mate Detection (ut_02: Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#)
    const P_UT_SMOTHERED = '4r2k/qp4pp/8/6N1/8/1Q5P/PP3PP1/6K1 w - - 0 26';
    const smEnd = playSanLine(['Nf7+', 'Kg8', 'Nh6+', 'Kh8', 'Qg8+', 'Rxg8', 'Nf7#'], P_UT_SMOTHERED);
    assert.equal(isSmotheredMate(smEnd.board, smEnd.lastMove), true, 'isSmotheredMate must detect Philidor Nf7#');

    const ut02T0 = await probeCausalTruth({
        fen: P_UT_SMOTHERED,
        playerColor: 'w',
        question: 'Can I play Qf7 to threaten mate, or should I start with Nf7+?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut02T0.bestMove?.san, 'Nf7+');
    assert.equal(ut02T0.bestMove?.isSmotheredMate, true);
    assert.match(ut02T0.bestMove?.reason || '', /classic smothered mate.*Nf7\+.*Kg8.*Nh6\+.*Kh8.*Qg8\+.*Rxg8.*Nf7#/i);
    assert.ok(ut02T0.verifiedFacts.some(f => /classic smothered mate.*Nf7\+.*Kg8.*Nh6\+.*Kh8.*Qg8\+.*Rxg8.*Nf7#/i.test(f)));
    assert.equal(ut02T0.counterfactual?.askedSan, 'Qf7');
    assert.equal(ut02T0.counterfactual?.verdict, 'blunder');
    assert.match(ut02T0.counterfactual?.secondTurnDepth || '', /Nf7\+.*Kg8.*Nh6\+.*Kh8.*Qg8\+.*Rxg8.*Nf7#/i);

    const ut02T1 = await probeCausalTruth({
        fen: P_UT_SMOTHERED,
        playerColor: 'w',
        question: 'What happens if Black runs their king to g8 after Nf7+?',
        priorCandidateMove: 'Nf7+',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut02T1.counterfactual?.isHypotheticalContinuation, true);
    assert.equal(ut02T1.counterfactual?.isSmotheredMate, true);
    assert.match(
        ut02T1.counterfactual?.comparisonSummary || '',
        /After Nf7\+, Kg8.*forced checkmate in 3.*classic smothered mate.*Nh6\+.*Kh8.*Qg8\+.*Rxg8.*Nf7#/i
    );

    // 4. Pure King & Pawn Endgame Key-Square / Opposition Explainer (ues_01: Kd6/Ke6 vs d6??)
    const P_UES_KP_OPPOSITION = '4k3/8/8/3PK3/8/8/8/8 w - - 0 45';
    assert.equal(isPureKingPawnEndgame(new Chess(P_UES_KP_OPPOSITION)), true);
    assert.equal(
        describeVerifiedMoveReason(P_UES_KP_OPPOSITION, 'Kd6', 'w'),
        'seizes the key squares and opposition in front of your passed pawn'
    );
    assert.equal(
        describeVerifiedMoveReason(P_UES_KP_OPPOSITION, 'Ke6', 'w'),
        'seizes the key squares and opposition in front of your passed pawn'
    );

    const ues01T0 = await probeCausalTruth({
        fen: P_UES_KP_OPPOSITION,
        playerColor: 'w',
        question: 'Should I just push d6 right away or move my king up first?',
        engine: sfEngine,
        depth: 10
    });
    assert.ok(['Kd6', 'Ke6'].includes(ues01T0.bestMove?.san), `Expected Kd6 or Ke6, got ${ues01T0.bestMove?.san}`);
    assert.equal(ues01T0.bestMove?.reason, 'seizes the key squares and opposition in front of your passed pawn');
    assert.equal(ues01T0.counterfactual?.askedSan, 'd6');
    assert.match(
        ues01T0.counterfactual?.comparisonSummary || '',
        /Advance your king in front of the pawn first \((?:Kd6|Ke6)\) to seize the key squares and opposition — pushing d6 right away lets their king step in front and hold a draw/i
    );

    const ues01T1 = await probeCausalTruth({
        fen: P_UES_KP_OPPOSITION,
        playerColor: 'w',
        question: 'Why is pushing the pawn right away bad?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ues01T1.counterfactual?.askedSan, 'd6');
    assert.match(ues01T1.verifiedFacts[0] || '', /Advance your king in front of the pawn first.*key squares and opposition.*draw/i);

    // 5a. Checkmate Terminal Guard (game_beginner_650 ply 23 Qxh8# AND opponent checkmate loss)
    const qxh8Mate = playSanLine([
        'e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6',
        'Nc3', 'Nd4', 'Qg3', 'Nxc2+', 'Kd1', 'Nxa1', 'Qxe5+', 'Be7',
        'Nd5', 'd6', 'Nxf6+', 'Kf8', 'Nd7+', 'Bxd7', 'Qxh8#'
    ]);
    const mateWin = await probeCausalTruth({
        fen: qxh8Mate.fen,
        beforeFen: qxh8Mate.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(mateWin.isCheckmate, true);
    assert.equal(mateWin.verdict, 'checkmate_win');
    assert.equal(mateWin.playedBy, 'player');
    assert.deepEqual(mateWin.verifiedFacts, ['Checkmate! Qxh8# ends the game!']);
    assert.equal(mateWin.nullMoveThreat, null);

    const foolsMate = playSanLine(['f3', 'e5', 'g4', 'Qh4#']);
    const mateLoss = await probeCausalTruth({
        fen: foolsMate.fen,
        beforeFen: foolsMate.beforeFen,
        playerColor: 'w',
        engine: null
    });
    assert.equal(mateLoss.isCheckmate, true);
    assert.equal(mateLoss.verdict, 'checkmate_loss');
    assert.equal(mateLoss.playedBy, 'opponent');
    assert.deepEqual(mateLoss.verifiedFacts, ['Checkmate! Qh4# ends the game!']);

    // 5b. af_06 Hanging Piece Priority (Ne4 hanging after ...Be7 -> isHanging, underAttack, Nxf6+/Ned2)
    const af06Pos = playSanLine([
        'd4', 'd5', 'c4', 'e6', 'Nc3', 'c5', 'cxd5', 'exd5', 'Nf3', 'Nc6', 'g3', 'Nf6',
        'Bg2', 'Be7', 'O-O', 'O-O', 'dxc5', 'Bxc5', 'Bg5', 'd4', 'Ne4', 'Be7'
    ]);
    const ne4 = analyzePieceOnSquare(af06Pos.fen, 'e4', { playerColor: 'w' });
    assert.equal(ne4.underAttack, true);
    assert.equal(ne4.isHanging, true);
    assert.ok(ne4.safeMoves.includes('Nxf6+'));
    assert.ok(ne4.safeMoves.includes('Ned2'));
    assert.match(ne4.facts[0] || '', /Your knight on e4 is hanging.*attacked by their knight on f6.*(?:Nxf6\+|Ned2)/i);

    const af06Probe = await probeCausalTruth({
        fen: af06Pos.fen,
        beforeFen: af06Pos.beforeFen,
        playerColor: 'w',
        question: 'What is the best job for my knight on e4 if I keep it?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(af06Probe.topicPieceAnalysis?.isHanging, true);
    assert.match(af06Probe.verifiedFacts[0] || '', /Your knight on e4 is hanging.*f6.*(?:Nxf6\+|Ned2)/i);
});

test('v9 Upgrade: detectOverloadedDefender (ut_03), detectMoveDiscoveredAttack (ut_04), detectKnightOutpost (ues_05), and deterministic ct05 under concurrent depth 8-10 load', async () => {
    // 1. Deterministic Overloaded-Defender Detector (ut_03: Rxe7 -> Qxe7 -> Qxb5 exploiting overloaded Qd7)
    const P_UT03_OVERLOAD = '6k1/p2qrppp/8/1b6/8/1Q3N2/PP3PPP/4R1K1 w - - 0 25';
    const overload = detectOverloadedDefender(P_UT03_OVERLOAD, 'Rxe7', 'w');
    assert.ok(overload, 'detectOverloadedDefender must detect Rxe7 exploiting overloaded Qd7');
    assert.equal(overload.defenderSquare, 'd7');
    assert.equal(overload.defenderType, 'q');
    assert.equal(overload.sq1, 'e7');
    assert.equal(overload.sq2, 'b5');
    assert.equal(overload.oppRecapSan, 'Qxe7');
    assert.equal(overload.followUpSan, 'Qxb5');
    assert.equal(
        overload.summary,
        'Rxe7 exploits their overloaded queen on d7 — it is trying to defend both e7 and their bishop on b5 at the same time; if Qxe7, you win their bishop on b5 with Qxb5!'
    );
    // Negative guard: quiet move a4 is NOT an overload; if a second rook guards e7 (f8->e8 not needed: Re8 defending e7), Qd7 is not forced
    assert.equal(detectOverloadedDefender(P_UT03_OVERLOAD, 'a4', 'w'), null);
    const P_NOT_OVERLOADED = '4r1k1/p2qrppp/8/1b6/8/1Q3N2/PP3PPP/4R1K1 w - - 0 25';
    assert.equal(detectOverloadedDefender(P_NOT_OVERLOADED, 'Rxe7', 'w'), null, 'When Re8 can recapture on e7 without abandoning Bb5, Qd7 is not overloaded');

    const ut03T1 = await probeCausalTruth({
        fen: P_UT03_OVERLOAD,
        playerColor: 'w',
        question: 'Should I push a4 to kick their b5 bishop, or take the rook on e7 right away?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut03T1.bestMove?.san, 'Rxe7');
    assert.ok(ut03T1.bestMove?.overload, 'bestMove.overload must be populated on ut_03');
    assert.match(ut03T1.bestMove?.reason || '', /overloaded queen on d7.*e7.*b5/i);
    assert.ok(ut03T1.verifiedFacts.some(f => /Rxe7 exploits their overloaded queen on d7.*if Qxe7, you win their bishop on b5 with Qxb5/i.test(f)));
    assert.match(ut03T1.counterfactual?.secondTurnDepth || '', /Rxe7 exploits their overloaded queen on d7.*Qxe7.*Qxb5/i);

    const ut03T2 = await probeCausalTruth({
        fen: P_UT03_OVERLOAD,
        playerColor: 'w',
        question: 'Why does Rxe7 work?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut03T2.counterfactual?.askedSan, 'Rxe7');
    assert.ok(ut03T2.counterfactual?.overload, 'counterfactual.overload must be populated on ut_03 T2');
    assert.match(ut03T2.counterfactual?.secondTurnDepth || '', /Rxe7 exploits their overloaded queen on d7.*Qxe7.*Qxb5/i);
    assert.match(ut03T2.counterfactual?.comparisonSummary || '', /Rxe7 exploits their overloaded queen on d7.*Qxe7.*Qxb5/i);

    // 2. Deterministic Discovered-Attack-With-Check Detector (ut_04: Bxf7+ -> Kxf7 -> Rxd8 winning Qd8)
    const P_UT04_DISC = 'r1bq2k1/pp3ppp/8/3B4/Q7/8/PP3PPP/3R2K1 w - - 0 24';
    const disc = detectMoveDiscoveredAttack(P_UT04_DISC, 'Bxf7+', 'w');
    assert.ok(disc, 'detectMoveDiscoveredAttack must detect Bxf7+ uncovering Rd1 onto Qd8');
    assert.equal(disc.isCheck, true);
    assert.equal(disc.fromSq, 'd5');
    assert.equal(disc.sliderSq, 'd1');
    assert.equal(disc.sliderType, 'r');
    assert.equal(disc.targetSq, 'd8');
    assert.equal(disc.targetType, 'q');
    assert.equal(disc.replySan, 'Kxf7');
    assert.equal(disc.captureSan, 'Rxd8');
    assert.equal(
        disc.summary,
        'Bxf7+ is a discovered attack with check — moving your bishop off d5 uncovers your rook on d1 directly onto their queen on d8 (after Bxf7+, Kxf7, Rxd8 wins their queen)!'
    );
    // Negative guard: passive retreat Bb3 without check/double-threat does NOT win Qd8
    assert.equal(detectMoveDiscoveredAttack(P_UT04_DISC, 'Bb3', 'w'), null);

    const ut04T1 = await probeCausalTruth({
        fen: P_UT04_DISC,
        playerColor: 'w',
        question: 'My d5 bishop looks loose — should I retreat Bb3 or is Bxf7+ actually good?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut04T1.bestMove?.san, 'Bxf7+');
    assert.ok(ut04T1.bestMove?.discoveredAttack, 'bestMove.discoveredAttack must be populated on ut_04');
    assert.match(ut04T1.bestMove?.reason || '', /discovered attack with check.*rook on d1.*queen on d8/i);
    assert.ok(ut04T1.verifiedFacts.some(f => /Bxf7\+ is a discovered attack with check.*bishop off d5.*rook on d1.*queen on d8.*Kxf7, Rxd8/i.test(f)));
    assert.match(ut04T1.counterfactual?.secondTurnDepth || '', /Bxf7\+ is a discovered attack with check.*rook on d1.*queen on d8/i);

    const ut04T2 = await probeCausalTruth({
        fen: P_UT04_DISC,
        playerColor: 'w',
        question: 'What if they just take my bishop with Kxf7?',
        priorCandidateMove: 'Bxf7+',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ut04T2.counterfactual?.isHypotheticalContinuation, true);
    assert.match(ut04T2.counterfactual?.comparisonSummary || '', /After Bxf7\+, Kxf7, Rxd8 wins their queen on d8/i);
    assert.doesNotMatch(ut04T2.counterfactual?.comparisonSummary || '', /kingside attack/i);

    // 3. Deterministic Permanent Knight Outpost Detector (ues_05: Nc3 -> Nd5 permanent outpost, NOT Nb5!)
    const P_UES05_OUTPOST = 'r1bqkb1r/5p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    const outpost = detectKnightOutpost(P_UES05_OUTPOST, 'w');
    assert.ok(outpost, 'detectKnightOutpost must detect permanent d5 outpost for c3 knight');
    assert.equal(outpost.fromSq, 'c3');
    assert.equal(outpost.outpostSq, 'd5');
    assert.equal(outpost.san, 'Nd5');
    assert.equal(outpost.supportedByPawn, true);
    assert.deepEqual(outpost.supportPawns, ['e4']);
    assert.equal(
        outpost.summary,
        'Your knight on c3 wants the permanent d5 outpost (Nd5) — no enemy pawn on adjacent files can ever chase it away!'
    );
    // Negative guard: if Black still has a c7 pawn (able to chase d5 with c6), d5 is NOT a permanent outpost
    const P_NO_OUTPOST = 'r1bqkb1r/2p2p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    assert.equal(detectKnightOutpost(P_NO_OUTPOST, 'w'), null, 'c7 pawn can chase d5 so it is not a permanent outpost');

    const ues05 = await probeCausalTruth({
        fen: P_UES05_OUTPOST,
        playerColor: 'w',
        question: 'Where does my c3 knight want to live for the rest of the game?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(
        ues05.verifiedFacts[0],
        'Your knight on c3 wants the permanent d5 outpost (Nd5) — no enemy pawn on adjacent files can ever chase it away!'
    );
    assert.ok(
        ues05.forbiddenClaims.includes('Do NOT suggest moving the knight to a square defended by an enemy pawn.'),
        `expected knight outpost forbidden claim, got ${JSON.stringify(ues05.forbiddenClaims)}`
    );
    assert.equal(ues05.knightOutpost?.san, 'Nd5');
    assert.match(describeVerifiedMoveReason(P_UES05_OUTPOST, 'Nd5', 'w'), /permanent d5 outpost/i);

    // 4. ct05 Noah's Ark trapped-bishop detection stays 100% deterministic at depths 8, 9, 10 AND offline under concurrent load!
    const noahs = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4']);
    const ct05Runs = await Promise.all([
        probeCausalTruth({ fen: noahs.fen, beforeFen: noahs.beforeFen, playerColor: 'w', question: 'Should I recapture on d4 with Qxd4 right now?', engine: sfEngine, depth: 8 }),
        probeCausalTruth({ fen: noahs.fen, beforeFen: noahs.beforeFen, playerColor: 'w', question: 'Should I recapture on d4 with Qxd4 right now?', engine: sfEngine, depth: 9 }),
        probeCausalTruth({ fen: noahs.fen, beforeFen: noahs.beforeFen, playerColor: 'w', question: 'Should I recapture on d4 with Qxd4 right now?', engine: sfEngine, depth: 10 }),
        probeCausalTruth({ fen: noahs.fen, beforeFen: noahs.beforeFen, playerColor: 'w', question: 'Should I recapture on d4 with Qxd4 right now?', engine: null })
    ]);
    for (const [idx, res] of ct05Runs.entries()) {
        assert.ok(['blunder', 'mistake'].includes(res.counterfactual?.verdict), `ct05 run #${idx} verdict: ${res.counterfactual?.verdict}`);
        assert.equal(res.counterfactual?.refutation?.trappedPiece?.type, 'b', `ct05 run #${idx} trappedPiece type`);
        assert.equal(res.counterfactual?.refutation?.trappedPiece?.square, 'b3', `ct05 run #${idx} trappedPiece square`);
        assert.match(res.counterfactual?.refutationSummary || '', /trapping your bishop on b3/i, `ct05 run #${idx} refutationSummary`);
        assert.match(res.counterfactual?.secondTurnDepth || '', /c5.*queen on d4.*Q[a-h][1-8].*c4.*bishop on b3.*no safe square/i, `ct05 run #${idx} secondTurnDepth`);
    }
});

test('v10 Upgrade: ut_05 working rook sac Rxh7!! (T1+T2), ct_07 T2 full 3-ply mate, game_beginner_650 ply 11 Qg3?? Nxc2+ fork blunder, and game_club_1500 ply 6 clean c5', async () => {
    // 1. ut_05_working_rook_sac_rxh7: Rxh7!! -> Kxh7 -> Qh3+ -> Kg8 -> Qh8# on BOTH T1 & T2 (LIVE SF AND Offline!)
    const P_UT05_SAC = '2r2rk1/pp3p1p/1qp2Bp1/8/8/3Q3R/PPP2PP1/6K1 w - - 0 22';
    for (const [label, eng] of [['live-sf', sfEngine], ['offline', null]]) {
        const t1 = await probeCausalTruth({
            fen: P_UT05_SAC,
            playerColor: 'w',
            question: 'Is Rxh7 a crazy blunder, or does the rook sacrifice actually work?',
            engine: eng,
            depth: 10
        });
        assert.equal(t1.counterfactual?.askedSan, 'Rxh7', `${label} ut05 T1 askedSan`);
        assert.equal(t1.counterfactual?.isTacticalSacrifice, true, `${label} ut05 T1 isTacticalSacrifice`);
        assert.equal(t1.counterfactual?.verdict, 'winning_tactic', `${label} ut05 T1 verdict`);
        assert.equal(
            t1.counterfactual?.comparisonSummary,
            'Rxh7 is a winning rook sacrifice — if they take with Kxh7, Qh3+ drives their king into a forced checkmate (Qh3+, Kg8, Qh8#)!',
            `${label} ut05 T1 comparisonSummary`
        );
        assert.match(t1.verifiedFacts[0] || '', /Rxh7 is a winning rook sacrifice.*Kxh7.*Qh3\+.*Kg8.*Qh8#/i, `${label} ut05 T1 Fact #1`);

        const t2 = await probeCausalTruth({
            fen: P_UT05_SAC,
            playerColor: 'w',
            question: 'What happens if they take my rook with Kxh7?',
            priorCandidateMove: 'Rxh7',
            previousTurns: [{ player: 'Is Rxh7 a crazy blunder, or does the rook sacrifice actually work?', pena: 'Rxh7 works.' }],
            engine: eng,
            depth: 10
        });
        assert.equal(t2.counterfactual?.isHypotheticalContinuation, true, `${label} ut05 T2 isHypotheticalContinuation`);
        assert.equal(t2.counterfactual?.bestAlternativeSan, 'Qh3+', `${label} ut05 T2 bestAlternativeSan`);
        assert.equal(
            t2.counterfactual?.comparisonSummary,
            'After Rxh7, Kxh7, Qh3+ forces checkmate (Kg8, Qh8#)!',
            `${label} ut05 T2 comparisonSummary`
        );
        assert.doesNotMatch(t2.counterfactual?.comparisonSummary || '', /\bQd8\b/, `${label} ut05 T2 must NEVER recommend Qd8`);
        assert.match(t2.verifiedFacts[0] || '', /After Rxh7, Kxh7, Qh3\+ forces checkmate \(Kg8, Qh8#\)!/i, `${label} ut05 T2 Fact #1`);

        // Also works cleanly via previousTurns alone (without explicit priorCandidateMove)
        const t2PrevOnly = await probeCausalTruth({
            fen: P_UT05_SAC,
            playerColor: 'w',
            question: 'What is my follow-up if they accept with Kxh7?',
            previousTurns: [{ player: 'Wait — does sacrificing my rook with Rxh7 actually work, or does it just lose a rook to Kxh7?', pena: 'Your rook on h3...' }],
            engine: eng,
            depth: 10
        });
        assert.equal(
            t2PrevOnly.counterfactual?.comparisonSummary,
            'After Rxh7, Kxh7, Qh3+ forces checkmate (Kg8, Qh8#)!'
        );
    }

    // 2. ct_07_fake_pin_legals_mate T1 (no contradictory pin forbiddenClaim) & T2 (full 3-ply Bxf7+, Ke7, Nd5# sequence as Fact #1!)
    const legals = playSanLine(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']);
    const ct07T1 = await probeCausalTruth({
        fen: legals.fen,
        beforeFen: legals.beforeFen,
        playerColor: 'w',
        question: 'Is my f3 knight completely pinned so I cannot play Nxe5?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ct07T1.counterfactual?.isTacticalSacrifice, true);
    assert.ok(
        !ct07T1.forbiddenClaims.some(c => /Do NOT suggest moving the pinned knight on f3/i.test(c)),
        `ct_07 T1 must NOT forbid moving f3 knight when Legal's Mate pseudoPin succeeds: ${JSON.stringify(ct07T1.forbiddenClaims)}`
    );

    for (const [label, eng] of [['live-sf', sfEngine], ['offline', null]]) {
        const ct07T2 = await probeCausalTruth({
            fen: legals.fen,
            beforeFen: legals.beforeFen,
            playerColor: 'w',
            question: 'What happens if they take my queen with Bxd1?',
            priorCandidateMove: 'Nxe5',
            engine: eng,
            depth: 10
        });
        assert.equal(
            ct07T2.counterfactual?.comparisonSummary,
            'After Nxe5, Bxd1, you have forced checkmate in 2: Bxf7+, forcing Ke7, and then your knight on c3 delivers checkmate with Nd5#!',
            `${label} ct07 T2 exact 3-ply Legal's Mate`
        );
        assert.match(ct07T2.verifiedFacts[0] || '', /Bxf7\+, forcing Ke7.*knight on c3 delivers checkmate with Nd5#/i, `${label} ct07 T2 Fact #1`);
        assert.ok(
            ct07T2.forbiddenClaims.some(c => /Bxf7\+.*Nd5#|MUST include Bxf7\+/i.test(c)),
            `${label} ct07 T2 must forbid skipping Bxf7+ before Nd5#`
        );
    }

    // 3. game_beginner_650 Ply 11 (6. Qg3?? allowing ...Nxc2+ royal fork on Ke1 + Ra1!)
    const beg11 = playSanLine(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6', 'Nc3', 'Nd4', 'Qg3']);
    for (const [label, eng] of [['live-sf', sfEngine], ['offline', null]]) {
        const res = await probeCausalTruth({
            fen: beg11.fen,
            beforeFen: beg11.beforeFen,
            playerColor: 'w',
            engine: eng,
            depth: 10
        });
        assert.equal(res.verdict, 'blunder', `${label} game_beginner_650 ply 11 Qg3 must be blunder`);
        assert.equal(res.refutation?.motif, 'FORK', `${label} ply 11 refutation motif must be FORK`);
        assert.equal(res.refutation?.firstMove, 'Nxc2+', `${label} ply 11 refutation move must be Nxc2+`);
        assert.equal(res.refutation?.losesPiece?.type, 'r', `${label} ply 11 losesPiece must be rook on a1`);
        assert.equal(res.refutation?.losesPiece?.square, 'a1', `${label} ply 11 losesPiece square must be a1`);
        assert.match(
            res.refutation?.summary || '',
            /Black plays Nxc2\+, forking your king on e1 and rook on a1/i,
            `${label} ply 11 refutation summary`
        );
        assert.ok(
            res.forbiddenClaims.includes('NEVER praise Qg3 — it is a blunder allowing Nxc2+ fork!'),
            `${label} ply 11 forbiddenClaims must forbid praising Qg3: ${JSON.stringify(res.forbiddenClaims)}`
        );
        if (eng === null) {
            assert.ok(res.deltaCp <= -240, `offline ply 11 deltaCp expected <= -240, got ${res.deltaCp}`);
        }
    }

    // 4. game_club_1500 Ply 6 (3...c5): ZERO bogus "c5 attacks Nc3" or "pressure on your knight on c3" claims!
    const club6 = playSanLine(['d4', 'd5', 'c4', 'e6', 'Nc3', 'c5']);
    for (const [label, eng] of [['live-sf', sfEngine], ['offline', null]]) {
        const res = await probeCausalTruth({
            fen: club6.fen,
            beforeFen: club6.beforeFen,
            playerColor: 'w',
            engine: eng,
            depth: 10
        });
        assert.ok(['solid', 'strong'].includes(res.verdict), `${label} club ply 6 verdict: ${res.verdict}`);
        assert.doesNotMatch(res.nullMoveThreat?.summary || '', /knight on c3|\bNc3\b/i, `${label} club ply 6 nullMoveThreat must NEVER claim c5/cxd4 pressures Nc3`);
        for (const fact of res.verifiedFacts) {
            assert.doesNotMatch(fact, /knight on c3|\bNc3\b/i, `${label} club ply 6 must NEVER claim c5/cxd4 pressures Nc3: ${fact}`);
        }
    }
});

test('v12 Upgrade: zero raw PV dumps, stalemate/mate-in-1 candidate probing, before-vs-after threat diff, and playerMateIn1San guard', async () => {
    const RAW_PV_DUMP_RE = /\([A-Za-z0-9+#=-]+,\s*[A-Za-z0-9+#=-]+,\s*[A-Za-z0-9+#=-]+/;

    // 1. Zero raw 3+ ply parenthetical PV dumps in refutation.summary, nullMoveThreat.summary, and Best continuation facts
    const ng5Pos = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O', 'Be7']);
    const ng5Res = await probeCausalTruth({
        fen: ng5Pos.fen,
        beforeFen: ng5Pos.beforeFen,
        playerColor: 'w',
        question: 'Should I jump my f3 knight up to g5 now?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(ng5Res.counterfactual?.askedSan, 'Ng5');
    assert.doesNotMatch(ng5Res.counterfactual?.refutationSummary || '', RAW_PV_DUMP_RE, `No raw PV dump in refutationSummary: ${ng5Res.counterfactual?.refutationSummary}`);
    assert.doesNotMatch(ng5Res.nullMoveThreat?.summary || '', RAW_PV_DUMP_RE, `No raw PV dump in nullMoveThreat.summary: ${ng5Res.nullMoveThreat?.summary}`);
    for (const fact of ng5Res.verifiedFacts) {
        assert.doesNotMatch(fact, RAW_PV_DUMP_RE, `No raw PV dump in verifiedFacts: ${fact}`);
    }
    assert.ok(Array.isArray(ng5Res.bestMove?.pv) && ng5Res.bestMove.pv.length >= 1, 'pv remains preserved as structured metadata');

    // 2. Always probe asked candidate moves:
    //    2a. Accidental stalemate (Qg3 causes stalemate -> causesStalemate: true, verdict: 'blunder')
    const staleRes = await probeCausalTruth({
        fen: '8/8/8/8/5Q2/3K4/8/7k w - - 0 55',
        playerColor: 'w',
        question: 'Is Qg3 good?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(staleRes.counterfactual?.askedSan, 'Qg3');
    assert.equal(staleRes.counterfactual?.causesStalemate, true);
    assert.equal(staleRes.counterfactual?.verdict, 'blunder');
    assert.match(staleRes.counterfactual?.comparisonSummary || '', /stalemate/i);

    //    2b. Dual candidate mate-in-1 check ("can I now play d6 or Bg7?" -> BOTH allow Qxf7#!)
    const scholarPos = playSanLine(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3']);
    const dualMate = await probeCausalTruth({
        fen: scholarPos.fen,
        beforeFen: scholarPos.beforeFen,
        playerColor: 'b',
        question: 'Can I now play d6 or Bg7 to develop my bishop?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(dualMate.counterfactual?.askedSan, 'd6');
    assert.equal(dualMate.counterfactual?.allowsMateIn1, 'Qxf7#');
    assert.equal(dualMate.counterfactual?.verdict, 'blunder');
    assert.equal(dualMate.counterfactual?.comparedMove?.askedSan, 'Bg7');
    assert.equal(dualMate.counterfactual?.comparedMove?.allowsMateIn1, 'Qxf7#');
    assert.equal(dualMate.counterfactual?.comparedMove?.verdict, 'blunder');
    assert.match(dualMate.counterfactual?.comparisonSummary || '', /Both d6 and Bg7.*Qxf7#/i);
    assert.ok(dualMate.forbiddenClaims.some(c => /\bBg7\b.*Qxf7#/i.test(c)));

    //    2c. Blackburne Shilling Nxe5 -> Qg5 (flagged mistake, never solid, zero PV dump) & Bxb2 -> Nc3
    const bsPos = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4']);
    const bsRes = await probeCausalTruth({
        fen: bsPos.fen,
        beforeFen: bsPos.beforeFen,
        playerColor: 'w',
        question: 'What about Nxe5?',
        engine: sfEngine,
        depth: 11
    });
    assert.equal(bsRes.counterfactual?.askedSan, 'Nxe5');
    assert.ok(['blunder', 'mistake'].includes(bsRes.counterfactual?.verdict), `Expected blunder/mistake for Nxe5, got ${bsRes.counterfactual?.verdict}`);
    assert.equal(bsRes.counterfactual?.refutation?.firstMove, 'Qg5');
    assert.doesNotMatch(bsRes.counterfactual?.comparisonSummary || '', RAW_PV_DUMP_RE);

    const b2Res = await probeCausalTruth({
        fen: 'rnbqk2r/pppp1p2/7p/4b1P1/2P5/8/PP1BPPP1/RN1QKB1R b KQkq - 0 9',
        beforeFen: 'rnbqk2r/pppp1p2/7p/4b1p1/2P4P/8/PP1BPPP1/RN1QKB1R w KQkq - 0 9',
        playerColor: 'b',
        question: 'Should I play Bxb2?',
        engine: sfEngine,
        depth: 11
    });
    assert.equal(b2Res.counterfactual?.askedSan, 'Bxb2');
    assert.ok(['blunder', 'mistake'].includes(b2Res.counterfactual?.verdict));
    assert.doesNotMatch(b2Res.counterfactual?.comparisonSummary || '', RAW_PV_DUMP_RE);

    //    2d. Queen vs 7th-rank c-pawn natural-language "step to c1" -> Kc1 blunder (Ka1 draws by stalemate!)
    const kc1Res = await probeCausalTruth({
        fen: '8/8/5K2/8/8/1Q6/2p5/1k6 b - - 1 50',
        beforeFen: '8/8/5K2/8/8/3Q4/2p5/1k6 w - - 0 50',
        playerColor: 'b',
        question: 'White just checked me with Qb3+ — should I step to c1 to stay right next to my pawn?',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(kc1Res.counterfactual?.askedSan, 'Kc1');
    assert.equal(kc1Res.counterfactual?.verdict, 'blunder');
    assert.match(kc1Res.counterfactual?.comparisonSummary || '', /Ka1.*stalemate/i);

    //    2e. Supports engine.analyze(...) adapter seamlessly
    const analyzeAdapter = {
        async analyze(fen, opts) {
            return { lines: await sfEngine.lines(fen, opts) };
        }
    };
    const viaAnalyze = await probeCausalTruth({
        fen: scholarPos.fen,
        playerColor: 'b',
        question: 'Should I play Bg7?',
        engine: analyzeAdapter,
        depth: 9
    });
    assert.equal(viaAnalyze.counterfactual?.askedSan, 'Bg7');
    assert.equal(viaAnalyze.counterfactual?.allowsMateIn1, 'Qxf7#');
    assert.equal(viaAnalyze.counterfactual?.verdict, 'blunder');

    // 3. Before-vs-After Threat Diff on opponent moves:
    //    3a. Pre-existing back-rank mate threat (Black already threatened Rd1# before playing ...a5!)
    const preExistPos = playSanLine(['a5'], '3r2k1/1p3ppp/p7/8/8/Q7/P4PPP/6K1 b - - 0 25');
    const preExistRes = await probeCausalTruth({
        fen: preExistPos.fen,
        beforeFen: preExistPos.beforeFen,
        playerColor: 'w',
        engine: null
    });
    assert.equal(preExistRes.playedBy, 'opponent');
    assert.equal(preExistRes.nullMoveThreat?.isRealThreat, true);
    assert.equal(preExistRes.isPreExistingThreat, true);
    assert.equal(preExistRes.nullMoveThreat?.isPreExistingThreat, true);

    //    3b. Planned equal bishop trade (...Bxh6 before Qxh6) -> isPlannedTradeOrRecapture: true
    const tradePos = playSanLine([
        'e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'Qd2', 'O-O',
        'f3', 'c6', 'O-O-O', 'b5', 'Bh6', 'Bxh6'
    ]);
    const tradeRes = await probeCausalTruth({
        fen: tradePos.fen,
        beforeFen: tradePos.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(tradeRes.playedBy, 'opponent');
    assert.equal(tradeRes.isPlannedTradeOrRecapture, true);

    // 4. Immediate Mate-in-1 Check for Player (`playerMateIn1San`):
    //    White has immediate Rxd8# (even though Black also eyes White's back rank!) -> NEVER suggest "create luft"!
    const whiteMatePos = '3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 27';
    const whiteMateRes = await probeCausalTruth({
        fen: whiteMatePos,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(whiteMateRes.playerMateIn1San, 'Rxd8#');
    assert.equal(whiteMateRes.bestMove?.san, 'Rxd8#');
    assert.match(whiteMateRes.verifiedFacts[0] || '', /Rxd8#/);
    for (const fact of whiteMateRes.verifiedFacts) {
        assert.doesNotMatch(fact, /create luft/i, `Must NEVER tell player to create luft when they have Rxd8#: ${fact}`);
    }
    assert.doesNotMatch(whiteMateRes.nullMoveThreat?.summary || '', /create luft/i);
});

test('v16 Upgrade: ray_check precision, clause-aware legal move extraction, and direct-question reveal policy', () => {
    // 1. ray_check must NOT hijack candidate-move / strategic questions containing "open" or "diagonal" + two squares
    const bxb2Fen = 'rnbqk2r/pppp1p2/7p/4b1P1/2P5/8/PP1BPPP1/RN1QKB1R b KQkq - 0 9';
    const bxb2BeforeFen = 'rnbqk2r/pppp1p2/7p/4b1p1/2P4P/8/PP1BPPP1/RN1QKB1R w KQkq - 0 9';
    const bxb2Topic = parseUserTopic(
        'White just opened the h-file with hxg5, leaving the b2-pawn and a1-rook wide open! Should I take Bxb2 to win the corner rook?',
        { fen: bxb2Fen, beforeFen: bxb2BeforeFen, playerColor: 'b' }
    );
    assert.equal(bxb2Topic.askedMove?.move?.san, 'Bxb2', 'Must extract player candidate Bxb2, NOT opponent context hxg5');
    assert.equal(bxb2Topic.intent, 'candidate_move');
    assert.notEqual(bxb2Topic.intent, 'ray_check');
    assert.equal(isExplicitRayCheckQuestion(bxb2Topic.normalized, { askedMove: bxb2Topic.askedMove }), false);

    const bc4Fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/4P3/5N2/PPPPBPPP/RNBQK2R w KQkq - 4 4';
    const bc4Topic = parseUserTopic(
        "Shouldn't I put it on an active diagonal with Bc4 rather than retreating all the way back to f1?",
        { fen: bc4Fen, playerColor: 'w' }
    );
    assert.equal(bc4Topic.askedMove?.move?.san, 'Bc4');
    assert.equal(bc4Topic.intent, 'candidate_move');
    assert.notEqual(bc4Topic.intent, 'ray_check');
    assert.notEqual(bc4Topic.intent, 'piece_question');

    // True geometric obstruction / ray visibility questions STILL classify cleanly as ray_check
    const rayBlockTopic = parseUserTopic('Does g4 block c1 from a8?', { fen: BA8_G2_FEN, playerColor: 'b' });
    assert.equal(rayBlockTopic.intent, 'ray_check');
    assert.equal(rayBlockTopic.askedMove, null);
    assert.equal(isExplicitRayCheckQuestion('Does g4 block c1 from a8?'), true);
    assert.equal(isExplicitRayCheckQuestion('Is there an open diagonal between a8 and g2?'), true);
    assert.equal(isExplicitRayCheckQuestion('Can my bishop on a8 see g2?'), true);
    assert.equal(isExplicitRayCheckQuestion('How do I use the open diagonal between a8 and g2?'), false);

    // 2. Clause-aware legal move extraction: player-proposal clauses beat opponent-narrative clauses
    //    2a. "White checked me with Qb3+ — should I step to c1?" -> Kc1 (NOT Qb3+)
    const kc1Fen = '8/8/5K2/8/8/1Q6/2p5/1k6 b - - 1 50';
    const kc1BeforeFen = '8/8/5K2/8/8/3Q4/2p5/1k6 w - - 0 50';
    const kc1Topic = parseUserTopic(
        'White just checked me with Qb3+ — should I step to c1 to stay right next to my pawn?',
        { fen: kc1Fen, beforeFen: kc1BeforeFen, playerColor: 'b' }
    );
    assert.equal(kc1Topic.askedMove?.move?.san, 'Kc1', 'Must resolve legal king move Kc1, NOT opponent Qb3+');
    assert.equal(kc1Topic.askedMove?.scope, 'current');
    assert.equal(kc1Topic.intent, 'candidate_move');

    //    2b. "worried they'll push d5... should I play Bxe4 or Rd5?" -> Bxe4 (NOT d5)
    const bxe4Fen = '3r2k1/pb3ppp/5n2/8/3PP3/2N5/PP3PPP/R4RK1 b - - 0 18';
    const bxe4Topic = parseUserTopic(
        "I'm worried they'll just push d5 next move. Should I play Bxe4 or Rd5 first?",
        { fen: bxe4Fen, playerColor: 'b' }
    );
    assert.equal(bxe4Topic.askedMove?.move?.san, 'Bxe4', 'Must resolve Bxe4 from proposal clause, NOT opponent feared d5');
    assert.equal(bxe4Topic.askedMove?.scope, 'current');
    assert.equal(bxe4Topic.intent, 'candidate_move');

    //    2c. "White is pushing h4 toward my king... how do I handle that passed pawn?" -> askedMove is null (EVEN if h4 is legal for Black!)
    const h4OppFen = '4r1k1/pp3pp1/2n5/3P3p/8/2N2N2/PP3PPP/R4RK1 b - - 0 18';
    const h4Topic = parseUserTopic(
        'White has a protected passed d5-pawn and is pushing h4 toward my king. How do I handle that passed pawn?',
        { fen: h4OppFen, playerColor: 'b' }
    );
    assert.equal(h4Topic.askedMove, null, 'Opponent narrative move h4 must NEVER be extracted as player askedMove');
    assert.equal(h4Topic.intent, 'plan_question');
    assert.equal(h4Topic.wantsMoveReveal, 'direct');

    //    2d. "push d5" ONLY matches legal pawn push d5 (NEVER Bxd5 or cxd5!)
    const bxd5OnlyFen = 'r1bqk2r/ppp2ppp/2n2n2/3p4/2B1P3/2N5/PPPP1PPP/R1BQK1NR w KQkq - 0 6';
    const pushIllegalTopic = parseUserTopic('Should I look to trade pieces or push d5 soon?', { fen: bxd5OnlyFen, playerColor: 'w' });
    assert.equal(pushIllegalTopic.askedMove, null, 'push d5 must NEVER resolve to Bxd5 when d5 pawn push is illegal');
    assert.equal(pushIllegalTopic.intent, 'trade_question');

    const d5LegalFen = 'r1bqk2r/ppp2ppp/2n2n2/8/2BP4/2N5/PPP2PPP/R1BQK1NR w KQkq - 0 6';
    const pushLegalTopic = parseUserTopic('Should I look to trade pieces or push d5 soon?', { fen: d5LegalFen, playerColor: 'w' });
    assert.equal(pushLegalTopic.askedMove?.move?.san, 'd5');
    assert.equal(pushLegalTopic.askedMove?.move?.piece, 'p');
    assert.equal(pushLegalTopic.intent, 'candidate_move');

    //    2e. "If I play Qxd7 and they take back with the bishop, my rook takes the bishop..." -> Qxd7 (NOT piece_question on Rd1!)
    const qxd7Fen = '3r2k1/pp1q1ppp/2n5/8/8/2N5/PP1Q1PPP/3R2K1 w - - 0 20';
    const qxd7Topic = parseUserTopic(
        'If I play Qxd7 and they take back with the bishop, my rook takes the bishop!',
        { fen: qxd7Fen, playerColor: 'w' }
    );
    assert.equal(qxd7Topic.askedMove?.move?.san, 'Qxd7');
    assert.equal(qxd7Topic.intent, 'candidate_move');
    assert.notEqual(qxd7Topic.intent, 'piece_question');
    assert.equal(qxd7Topic.focusPiece, null, 'Secondary follow-up mention of my rook must not hijack focus onto Rd1');

    //    2f. "Should I retreat safely with Qd3 right now?" -> Qd3 candidate_move (NOT followup / piece_question)
    const qd3Fen = 'r1bqk2r/pppp1ppp/2n2n2/4p3/1bB1P3/2N2Q2/PPPP1PPP/R1B1K1NR w KQkq - 0 5';
    const qd3Topic = parseUserTopic('Should I retreat safely with Qd3 right now?', { fen: qd3Fen, playerColor: 'w' });
    assert.equal(qd3Topic.askedMove?.move?.san, 'Qd3');
    assert.equal(qd3Topic.intent, 'candidate_move');
    assert.notEqual(qd3Topic.intent, 'why_followup');

    // 3. resolveRevealPolicy & parseUserTopic.wantsMoveReveal return 'direct' for direct player questions
    //    while preserving 'hint' for explicit hint requests, hideMoves: true, and automatic coaching events
    for (const q of [
        'How do I win this?',
        'How can I exploit the holes around their castled king?',
        'How do I defend this rook endgame?',
        "Should I trade my d6 knight for Black's bishop on c8?",
        'Should I resign?',
        "What's the best move here?"
    ]) {
        assert.equal(resolveRevealPolicy(q), 'direct', `resolveRevealPolicy must return 'direct' for: ${q}`);
        const parsed = parseUserTopic(q, { fen: BA8_G2_FEN, playerColor: 'b' });
        assert.equal(parsed.wantsMoveReveal, 'direct', `parseUserTopic.wantsMoveReveal must return 'direct' for: ${q}`);
    }

    for (const hintQ of [
        'just give me a hint',
        'Give me a hint without telling me the move',
        "Don't tell me the move",
        'no spoilers please'
    ]) {
        assert.equal(resolveRevealPolicy(hintQ), 'hint', `resolveRevealPolicy must return 'hint' for: ${hintQ}`);
        const parsed = parseUserTopic(hintQ, { fen: BA8_G2_FEN, playerColor: 'b' });
        assert.equal(parsed.wantsMoveReveal, 'hint', `parseUserTopic.wantsMoveReveal must return 'hint' for: ${hintQ}`);
    }

    assert.equal(resolveRevealPolicy('How do I win this?', { hideMoves: true }), 'hint');
    assert.equal(resolveRevealPolicy('How do I defend this rook endgame?', { isAutomatic: true }), 'hint');
    assert.equal(resolveRevealPolicy('How do I win this?', { event: true }), 'hint');
    assert.equal(resolveRevealPolicy('Just tell me the move', { hideMoves: true }), 'direct');
});

test('v17 Upgrade: Debrief unfinished-game truth, piece-blunder scale, routine opening tension, unattacked Ne2/Nc1, mate-in-1 safety, future-threat tense, doubly-defended d6 & multi-ply explainCausalSequence', async () => {
    // 1. Unfinished middlegame debrief NEVER calls an ongoing game a "win" / "loss" / "draw"
    const ongoingMoves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bc4', 'Nxe4', 'Nxe4', 'd5',
        'Bd3', 'dxe4', 'Bxe4', 'Bd6', 'O-O', 'O-O', 'd3', 'f5', 'Bd5+', 'Kh8',
        'Ng5', 'Qe8', 'c3', 'h6', 'Nf3', 'Be6', 'Bxe6', 'Qxe6'
    ];
    const ongoingEntries = [];
    {
        const b = new Chess();
        for (let i = 0; i < ongoingMoves.length; i++) {
            const beforeFen = b.fen();
            const mv = b.move(ongoingMoves[i]);
            assert.ok(mv);
            ongoingEntries.push({
                ply: i + 1,
                beforeFen,
                fen: b.fen(),
                san: mv.san,
                uci: mv.from + mv.to + (mv.promotion || ''),
                evalCp: 40,
                prevEvalCp: 35,
                deltaCp: 5
            });
        }
    }
    const ongoingArc = analyzeGameArc(ongoingEntries, { playerColor: 'b', result: 'ongoing' });
    assert.equal(ongoingArc.debrief.isFinished, false);
    assert.equal(ongoingArc.debrief.result, 'ongoing');
    assert.equal(ongoingArc.debrief.throughMove, 14);
    assert.match(ongoingArc.debrief.summary, /so far in this game.*through move 14/i);
    assert.doesNotMatch(ongoingArc.debrief.summary, /\b(?:win|won|loss|draw)\b/i);

    // Explicit finished result ('win') MAY say "win"
    const finishedArc = analyzeGameArc(ongoingEntries, { playerColor: 'b', result: 'win' });
    assert.equal(finishedArc.debrief.isFinished, true);
    assert.equal(finishedArc.debrief.result, 'win');
    assert.match(finishedArc.debrief.summary, /\bwin\b/i);

    // 2. Piece-losing blunder (15.Nd2?? -> Bxd2, deltaCp <= -250) NEVER called "an easy pawn"
    const blunderLineMoves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4', 'Bb4+', 'c3', 'dxc3',
        'O-O', 'cxb2', 'Bxb2', 'Nf6', 'Ng5', 'O-O', 'e5', 'd5', 'exf6', 'dxc4',
        'Qh5', 'Bf5', 'fxg7', 'Bg6', 'Qh6', 'Re8', 'Nxh7', 'Bxh7', 'Nd2'
    ];
    const blunderEntries = [];
    {
        const b = new Chess();
        let prevEval = 50;
        for (let i = 0; i < blunderLineMoves.length; i++) {
            const beforeFen = b.fen();
            const mv = b.move(blunderLineMoves[i]);
            assert.ok(mv);
            const isQh6 = i === 24;
            const isNd2 = i === 28;
            const evalCp = isQh6 ? -110 : (isNd2 ? -420 : prevEval);
            const prevCp = isQh6 ? 350 : prevEval;
            blunderEntries.push({
                ply: i + 1,
                beforeFen,
                fen: b.fen(),
                san: mv.san,
                uci: mv.from + mv.to + (mv.promotion || ''),
                evalCp,
                prevEvalCp: prevCp,
                deltaCp: evalCp - prevCp,
                label: (isQh6 || isNd2) ? 'Blunder' : ''
            });
            prevEval = evalCp;
        }
    }
    const pieceBlunderDebrief = analyzeGameArc(blunderEntries, { playerColor: 'w' }).debrief;
    const nd2Tp = pieceBlunderDebrief.turningPoints.find(tp => tp.rawSan === 'Nd2');
    assert.ok(nd2Tp, 'Must include Nd2 piece-losing blunder in turning points');
    assert.doesNotMatch(nd2Tp.summary, /easy pawn|a pawn/i, `Nd2 (-300 cp) must NEVER be called a pawn: ${nd2Tp.summary}`);
    assert.match(nd2Tp.summary, /full piece|heavy material|knight on d2/i);
    assert.doesNotMatch(pieceBlunderDebrief.summary, /easy pawn/i);

    // 3. Move-2 Pirc (1.e4 d6 2.d4 Nf6): flagged as isRoutineOpeningTension (NO Captain Obvious alarm!)
    const pirc = playSanLine(['e4', 'd6', 'd4', 'Nf6']);
    const pircRes = await probeCausalTruth({
        fen: pirc.fen,
        beforeFen: pirc.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(pircRes.isRoutineOpeningTension, true, 'Move-2 Pirc 2...Nf6 must be flagged as isRoutineOpeningTension');
    assert.equal(pircRes.nullMoveThreat?.isRoutineOpeningTension, true);
    assert.equal(pircRes.nullMoveThreat?.isRealThreat, false, 'Routine opening tension must NOT trigger a surprise threat alarm');
    assert.equal(pircRes.verifiedFacts.some(f => /if you ignore the threat/i.test(f)), false);

    // 4. Unattacked Ne2 NEVER called "exposed" when Nc1 is recommended to defend a2 against Qxa2+
    const fg05Be6 = playSanLine([
        'e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'Qd2', 'O-O',
        'f3', 'c6', 'O-O-O', 'b5', 'Bh6', 'Bxh6', 'Qxh6', 'Qa5', 'Kb1', 'Nbd7',
        'h4', 'Nb6', 'h5', 'b4', 'Nce2', 'e5', 'hxg6', 'fxg6', 'g4', 'Be6'
    ]);
    const fg05Res = await probeCausalTruth({
        fen: fg05Be6.fen,
        beforeFen: fg05Be6.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(fg05Res.bestMove?.san, 'Nc1');
    assert.match(fg05Res.bestMove?.reason || '', /defends.*a2/i, `Nc1 reason should cite defending a2, got: ${fg05Res.bestMove?.reason}`);
    assert.equal(fg05Res.nullMoveThreat?.firstMove, 'Qxa2+');
    assert.ok(
        fg05Res.forbiddenClaims.some(c => /knight on e2.*attacked or exposed/i.test(c) && /zero opponent pieces attack e2/i.test(c)),
        `Must forbid calling unattacked Ne2 exposed: ${JSON.stringify(fg05Res.forbiddenClaims)}`
    );
    const ne2Info = analyzePieceOnSquare(fg05Be6.fen, 'e2', { playerColor: 'w' });
    assert.equal(ne2Info.underAttack, false);
    assert.deepEqual(ne2Info.attackedBy, []);
    for (const f of ne2Info.facts) {
        assert.doesNotMatch(f, /\b(?:exposed|attacked)\b/i);
    }

    // 5. Doubly-defended d6 (Kd7 + Bf8) NEVER called "undefended" or falsely "unchallenged" when Qd1 attacks it
    const fg01Kd7 = playSanLine([
        'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Qf6', 'Nc3', 'Qg6', 'O-O', 'd6', 'd4', 'Bh3',
        'Ng5', 'Be6', 'd5', 'Na5', 'Bb5+', 'c6', 'dxe6', 'fxe6', 'Be2', 'Nf6', 'Nxe6', 'Kd7'
    ]);
    const d6Eval = evaluateAttackedSquare(fg01Kd7.fen, 'd6', 'b');
    assert.equal(d6Eval.isUndefended, false);
    assert.equal(d6Eval.isDoublyDefended, true);
    assert.equal(d6Eval.defenderCount, 2);
    assert.ok(d6Eval.realDefenders.includes('d7') && d6Eval.realDefenders.includes('f8'));
    const d6Piece = analyzePieceOnSquare(fg01Kd7.fen, 'd6', { playerColor: 'w' });
    assert.equal(d6Piece.facts.some(f => /undefended|unchallenged/i.test(f)), false,
        `Doubly-defended attacked d6 must never be called undefended or unchallenged: ${JSON.stringify(d6Piece.facts)}`);

    // 6. Mate-in-1 safety guard (6...Bh3 threatening Qxg2#): NO suggested move in safeMoves allows mate-in-1!
    const bh3Pos = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Qf6', 'Nc3', 'Qg6', 'O-O', 'd6', 'd4', 'Bh3']);
    const bh3Res = await probeCausalTruth({
        fen: bh3Pos.fen,
        beforeFen: bh3Pos.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(bh3Res.nullMoveThreat?.firstMove, 'Qxg2#');
    assert.match(bh3Res.bestMove?.reason || '', /stops\s+Qxg2#/i);
    // Verify EVERY safeMove of Nc3, Bc4, Nf3 on this position does NOT allow Qxg2#!
    for (const sqCheck of ['c3', 'c4', 'f3', 'g2']) {
        const pieceCheck = analyzePieceOnSquare(bh3Pos.fen, sqCheck, { playerColor: 'w' });
        for (const san of pieceCheck.safeMoves) {
            const sim = new Chess(bh3Pos.fen);
            assert.ok(sim.move(san));
            const oppMate = sim.moves({ verbose: true }).find(m => m.san.includes('#'));
            assert.equal(oppMate, undefined, `safeMove ${san} from ${sqCheck} must NOT allow immediate mate-in-1 (${oppMate?.san})`);
        }
    }

    // 7. Future-threat distinction (5...dxc3 threatening cxb2+) & large blunder concrete 2-ply refutation (13.Qh6??)
    const dxc3Pos = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4', 'Bb4+', 'c3', 'dxc3']);
    const dxc3Res = await probeCausalTruth({
        fen: dxc3Pos.fen,
        beforeFen: dxc3Pos.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(dxc3Res.nullMoveThreat?.firstMove, 'cxb2+');
    assert.equal(dxc3Res.nullMoveThreat?.afterPlayedSan, 'dxc3');
    assert.match(dxc3Res.nullMoveThreat?.summary || '', /Black threatens cxb2\+/i);
    assert.doesNotMatch(dxc3Res.nullMoveThreat?.summary || '', /Black plays cxb2\+/i);
    assert.ok(dxc3Res.forbiddenClaims.some(c => /already played cxb2\+.*just played dxc3/i.test(c)));

    const qh6Pos = playSanLine([
        'e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4', 'Bb4+', 'c3', 'dxc3',
        'O-O', 'cxb2', 'Bxb2', 'Nf6', 'Ng5', 'O-O', 'e5', 'd5', 'exf6', 'dxc4',
        'Qh5', 'Bf5', 'fxg7', 'Bg6', 'Qh6'
    ]);
    const qh6Res = await probeCausalTruth({
        fen: qh6Pos.fen,
        beforeFen: qh6Pos.beforeFen,
        playerColor: 'w',
        engine: sfEngine,
        depth: 10
    });
    assert.equal(qh6Res.verdict, 'blunder');
    assert.ok(qh6Res.deltaCp <= -200);
    assert.ok(qh6Res.refutation?.twoPlyRefutation, 'Large blunder (deltaCp <= -200) must get a concrete 2-ply refutation');
    assert.match(qh6Res.refutation?.summary || '', /Re8.*(?:and after|forcing)/i);

    // 8. explainCausalSequence: 3-ply recapture tracking (18.Nxe4 Nxe4 19.Nxe6), Bxb2 Nc3 Bxa1 Qxa1, 4...Nxe4 5.Nxe4 d5!, and equal trades (isEqualTrade: true)
    const seqNxe6Fork = explainCausalSequence('r2q1rk1/pp3ppp/4bn2/6N1/4b3/8/PPPN1PPP/R1BQ1RK1 w - - 0 18', ['Ndxe4', 'Nxe4', 'Nxe6'], 'b', { maxPlies: 3 });
    assert.equal(seqNxe6Fork?.plies?.length, 3);
    assert.equal(seqNxe6Fork?.isEqualTrade, false);
    assert.match(seqNxe6Fork?.summary || '', /Ndxe4 -> Nxe4.*Nxe6.*forking.*queen on d8.*rook on f8/i);

    const seqNxe6Win = explainCausalSequence('r3r1k1/pp2qppp/4bn2/6N1/4b3/8/PPPN1PPP/R1BQ1RK1 w - - 0 18', ['Ndxe4', 'Nxe4', 'Nxe6'], 'b', { maxPlies: 3 });
    assert.equal(seqNxe6Win?.kind, 'material_win');
    assert.equal(seqNxe6Win?.plies?.length, 3);
    assert.equal(seqNxe6Win?.isEqualTrade, false);
    assert.match(seqNxe6Win?.summary || '', /Ndxe4 -> Nxe4.*trading on e4.*Nxe6 wins your bishop on e6/i);

    const seqBxb2 = explainCausalSequence('r1bqk1nr/ppppppbp/2n3p1/8/4P3/4BN2/PPP2PPP/RN1QKB1R b KQkq - 0 4', ['Bxb2', 'Nc3', 'Bxa1', 'Qxa1'], 'b', { maxPlies: 3 });
    assert.equal(seqBxb2?.plies?.length, 4, 'Must extend by 1 ply to settle immediate recapture Qxa1');
    assert.match(seqBxb2?.summary || '', /Bxb2 -> Nc3 -> Bxa1 -> Qxa1.*exchange on a1/i);

    const centerForkBase = playSanLine(['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bc4']);
    const seqForkTrick = explainCausalSequence(centerForkBase.fen, ['Nxe4', 'Nxe4', 'd5'], 'b', { maxPlies: 3 });
    assert.equal(seqForkTrick?.kind, 'double_attack');
    assert.match(seqForkTrick?.summary || '', /After Nxe4 -> Nxe4.*d5.*forking.*knight on e4.*bishop on c4/i);

    const eq1 = explainCausalSequence('r1bq1rk1/ppp2ppp/2n2n2/3p4/4n3/3P1B2/PPP2PPP/RNBQ1RK1 w - - 0 8', ['Bxe4', 'dxe4'], 'w');
    assert.equal(eq1?.isEqualTrade, true);
    assert.doesNotMatch(eq1?.summary || '', /winning an unguarded/i);

    const eq2 = explainCausalSequence('r1bq1rk1/ppp2ppp/2n2n2/4p3/4P1b1/3P1N2/PPP2PPP/RNBQKB1R b KQkq - 0 6', ['Bxf3', 'gxf3'], 'b');
    assert.equal(eq2?.isEqualTrade, true);

    const eq3 = explainCausalSequence('r1bq1rk1/ppp2ppp/5n2/n3p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b - - 0 7', ['Nxc4', 'dxc4'], 'b');
    assert.equal(eq3?.isEqualTrade, true);
});
