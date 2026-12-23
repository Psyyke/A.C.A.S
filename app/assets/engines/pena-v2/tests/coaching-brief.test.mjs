import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import {
    evaluateCoachingValue,
    naturalLastMoveRef,
    compactBoardRoster,
    isDarkSquare,
    computeBoardLocks,
    stripEngineJargon,
    buildCoachingBrief,
    buildBriefMessages,
    realizeCoachingBrief,
    auditBriefReply,
    buildDebriefBrief,
    realizeDebrief,
    isGameReviewQuestion,
    computeContentOverlap
} from '../legacy/coaching-brief.js';
import { scoreTurn, checkRuntimeHygiene, checkBlockerAndRayClaims } from '../../../../../temp/pena-coach-eval/deterministic-scorer.mjs';
import { probeCausalTruth, verifyRayBlocker, describeVerifiedMoveReason } from '../legacy/causal-why.js';
import { analyzeStrategicConcepts, analyzeProphylaxis } from '../legacy/strategic-concepts.js';
import { DialogueTracker } from '../legacy/dialogue-state.js';
import { GameArcTracker } from '../game-arc.js';
import { inferEmotionalState } from '../legacy/emotional-state.js';
import { detectRepetitionOrDump } from '../legacy/loop-guard.js';
import { chessTruthViolations, extractRecommendedMoves } from '../legacy/chess-truth-gate.js';
import { getPedagogyGuidance, selectPedagogyAngle, calibrateEloRegisterText, BEGINNER_ANALOGIES } from '../legacy/pedagogy-knowledge.js';

// Real adversarial FENs from Wave 2 benchmarks
const BA8_G2_FEN = 'b5r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 b - - 1 3';
const BEFORE_BA8_FEN = '6r1/1b1nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 b - - 0 3';
const AFTER_BA8_FEN = 'b5r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 w - - 1 4';
const BEFORE_HANG_BISHOP_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';
const AFTER_HANG_BISHOP_FEN = 'r1bqkbnr/pppp1ppp/B1n5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
const MATE_THREAT_FEN = '6k1/5ppp/8/8/8/5q2/5PPP/3R2K1 w - - 0 1';
const OPENING_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';

function wordCount(text) {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

// ============================================================================
// 1. evaluateCoachingValue — Strict Coaching Value Gate
// ============================================================================

test('evaluateCoachingValue: always speaks on direct player questions', () => {
    const res = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: false,
        causal: { verdict: 'solid', deltaCp: -5 }
    });
    assert.equal(res.speak, true);
    assert.equal(res.score, 100);
    assert.equal(res.category, 'user_question');
});

test('evaluateCoachingValue: stays silent on routine/obvious moves and in_the_zone_flow', () => {
    // Routine book/developing move (Anti-"Captain Obvious")
    const routine = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        causal: { verdict: 'solid', deltaCp: -15, nullMoveThreat: { isRealThreat: false, gainCp: 30 } },
        moveGrade: 'good'
    });
    assert.equal(routine.speak, false);
    assert.equal(routine.category, 'silent_obvious');
    assert.equal(routine.score, 20);

    // Flow protection on solid move
    const flowState = inferEmotionalState({ consecutiveAccurate: 5, gradeHistory: ['best', 'great', 'best', 'excellent', 'best'] });
    assert.equal(flowState.state, 'in_the_zone_flow');
    const flowSilent = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        emotionalState: flowState,
        causal: { verdict: 'strong', deltaCp: 12, nullMoveThreat: { isRealThreat: false, gainCp: 40 } },
        gameArc: { phaseTransition: { from: 'opening', to: 'middlegame', summary: 'Middlegame' } }
    });
    assert.equal(flowSilent.speak, false);
    assert.equal(flowSilent.category, 'silent_flow');
    assert.equal(flowSilent.score, 10);

    // Tilt protection dials back minor inaccuracies
    const tiltState = inferEmotionalState({ consecutiveMistakes: 2, gradeHistory: ['blunder', 'mistake'] });
    assert.equal(tiltState.state, 'tilt_spiral');
    const tiltRelief = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        emotionalState: tiltState,
        causal: { verdict: 'inaccuracy', deltaCp: -95 },
        moveGrade: 'inaccuracy',
        recurringHabit: { id: 'loose-pieces', label: 'Loose pieces' }
    });
    assert.equal(tiltRelief.speak, false);
    assert.equal(tiltRelief.category, 'silent_tilt_relief');
    assert.equal(tiltRelief.score, 15);
});

test('evaluateCoachingValue: speaks on blunders, hidden threats, tactical turning points, clutch finds, and habits', () => {
    // Blunder breaks through even during flow!
    const flowState = inferEmotionalState({ consecutiveAccurate: 5 });
    const blunderInFlow = evaluateCoachingValue({
        fen: AFTER_HANG_BISHOP_FEN,
        isAutomatic: true,
        emotionalState: flowState,
        causal: { verdict: 'blunder', deltaCp: -310 }
    });
    assert.equal(blunderInFlow.speak, true);
    assert.equal(blunderInFlow.category, 'blunder');

    // Serious unanswered null-move threat
    const hiddenThreat = evaluateCoachingValue({
        fen: MATE_THREAT_FEN,
        isAutomatic: true,
        causal: {
            verdict: 'solid',
            deltaCp: -10,
            nullMoveThreat: { isRealThreat: true, gainCp: 240, mateIn: 1 }
        }
    });
    assert.equal(hiddenThreat.speak, true);
    assert.equal(hiddenThreat.category, 'real_threat');

    // Winning tactic
    const tactic = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        causal: { verdict: 'winning_tactic', deltaCp: 0 }
    });
    assert.equal(tactic.speak, true);
    assert.equal(tactic.category, 'winning_tactic');

    // Clutch comeback
    const clutch = inferEmotionalState({ prevEvalCp: -280, currentEvalCp: -40, lastDeltaCp: 240, gradeHistory: ['great'] });
    assert.equal(clutch.state, 'clutch_comeback');
    const clutchGate = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        emotionalState: clutch,
        causal: { verdict: 'strong', deltaCp: 10 }
    });
    assert.equal(clutchGate.speak, true);
    assert.equal(clutchGate.category, 'clutch_comeback');

    // Phase transition
    const phaseGate = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        causal: { verdict: 'solid', deltaCp: 0 },
        gameArc: { phaseTransition: { from: 'opening', to: 'middlegame', summary: 'Entered middlegame.' } }
    });
    assert.equal(phaseGate.speak, true);
    assert.equal(phaseGate.category, 'phase_transition');

    // Recurring habit on inaccuracy
    const habitGate = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        causal: { verdict: 'inaccuracy', deltaCp: -95 },
        recurringHabit: { id: 'loose-pieces', label: 'Undefended pieces' }
    });
    assert.equal(habitGate.speak, true);
    assert.equal(habitGate.category, 'recurring_habit');
});

// ============================================================================
// 2. naturalLastMoveRef — Natural Human Deixis
// ============================================================================

test('naturalLastMoveRef produces natural human deixis for every move category', () => {
    assert.equal(naturalLastMoveRef({ piece: 'p', san: 'b5', from: 'b4', to: 'b5', color: 'w' }), 'that push');
    assert.equal(naturalLastMoveRef({ piece: 'n', san: 'Nxc6', captured: 'n', from: 'd4', to: 'c6', color: 'w' }), 'that capture');
    assert.equal(naturalLastMoveRef({ piece: 'b', san: 'Bb5+', from: 'f1', to: 'b5', color: 'w' }), 'that check');
    assert.equal(naturalLastMoveRef({ piece: 'k', san: 'O-O', flags: 'k', from: 'e1', to: 'g1', color: 'w' }), 'castling');
    assert.equal(naturalLastMoveRef({ piece: 'k', san: 'O-O-O', flags: 'q', from: 'e8', to: 'c8', color: 'b' }), 'castling');
    assert.equal(naturalLastMoveRef({ piece: 'n', san: 'Nf3', from: 'g1', to: 'f3', color: 'w' }), 'that knight jump');
    assert.equal(naturalLastMoveRef({ piece: 'b', san: 'Ba8', from: 'b7', to: 'a8', color: 'b' }), 'that retreat');
    assert.equal(naturalLastMoveRef({ piece: 'q', san: 'Qd1', from: 'd3', to: 'd1', color: 'w' }), 'that retreat');
    assert.equal(naturalLastMoveRef({ piece: 'b', san: 'Bc4', from: 'f1', to: 'c4', color: 'w' }), 'that move');
    assert.equal(naturalLastMoveRef(null), 'that move');
});

// ============================================================================
// 3. buildCoachingBrief & buildBriefMessages — Tight Budget, Topic Lock, Invariants
// ============================================================================

test('buildCoachingBrief stays tight (<= 350 tokens), zero board dump, enforces FORBIDDEN & DO_NOT_REPEAT', async () => {
    const causal = await probeCausalTruth({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        engine: null
    });

    const brief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        isAutomatic: false,
        causal,
        studentEloBand: '600-1000'
    });

    assert.ok(brief.estimatedTokens >= 110 && brief.estimatedTokens <= 350,
        `expected compact brief <= 350 tokens, got ${brief.estimatedTokens}`);
    assert.equal(detectRepetitionOrDump(brief.briefText).detected, false, 'briefText must NEVER be a board-inventory dump');
    assert.match(brief.briefText, /^ROLE:/m);
    assert.match(brief.briefText, /^ACTIVE_TOPIC:/m);
    assert.match(brief.briefText, /^CAUSAL_TRUTH:/m);
    assert.match(brief.briefText, /^FORBIDDEN:/m, 'blunder brief MUST include FORBIDDEN guard');
    assert.match(brief.briefText, /^EMOTIONAL_TONE:/m);
    assert.match(brief.briefText, /^PEDAGOGY:/m);
    assert.match(brief.briefText, /^REVEAL_POLICY:/m);
    assert.ok(brief.forbiddenClaims.length >= 1);

    // Check buildBriefMessages stays ultra-lean and trims previousTurns to <= 3
    const longHistory = [
        { role: 'user', content: 'Turn 1 user' },
        { role: 'assistant', content: 'Turn 1 coach' },
        { role: 'user', content: 'Turn 2 user' },
        { role: 'assistant', content: 'Turn 2 coach' },
        { role: 'user', content: 'Turn 3 user' },
        { role: 'assistant', content: 'Turn 3 coach' }
    ];
    const msgs = buildBriefMessages(brief, {
        question: 'Was Ba6 good?',
        previousTurns: longHistory,
        systemOverride: 'Custom warm persona.'
    });
    assert.equal(msgs[0].role, 'system');
    assert.ok(msgs[0].content.includes('Custom warm persona.'));
    assert.ok(msgs[0].content.includes('CAUSAL_TRUTH:'));
    assert.equal(msgs.at(-1).role, 'user');
    assert.equal(msgs.at(-1).content, 'Was Ba6 good?');
    // system + 3 recent turns + current user = 5 messages max
    assert.equal(msgs.length, 5);
});

// ============================================================================
// 4. ALL 6 Adversarial Scenarios for realizeCoachingBrief
// ============================================================================

test('Adversarial Scenario 1: Ba8/g2 trap — never praises blunder, truthful ray blocker check, counterfactual Nf6', async () => {
    // 1a. Ray-blocker check: "Does g4 block c1 from a8?"
    const rayCausal = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Does g4 block c1 from a8?',
        engine: null
    });
    const rayBrief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Does g4 block c1 from a8?',
        isAutomatic: false,
        causal: rayCausal
    });
    assert.ok(rayBrief.forbiddenClaims.some(c => /ray blockers/i.test(c)));
    const rayReply = realizeCoachingBrief(rayBrief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'Does g4 block c1 from a8?' });
    assert.match(rayReply, /\bno\b/i);
    assert.match(rayReply, /g4/i);
    assert.match(rayReply, /rank, file, or diagonal/i);

    // 1b. Counterfactual: "Why not Nf6?" (blunders knight to exf6+)
    const cfCausal = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Why not Nf6?',
        engine: null
    });
    const cfBrief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Why not Nf6?',
        isAutomatic: false,
        causal: cfCausal
    });
    assert.equal(cfBrief.revealPolicy, 'clarify');
    const cfReply = realizeCoachingBrief(cfBrief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'Why not Nf6?' });
    assert.match(cfReply, /Nf6/i);
    assert.match(cfReply, /exf6/i);
    assert.doesNotMatch(cfReply, /\b(good move|solid move|strong move|nice move)\b/i);

    // 1c. Blunder trap (Ba6?? hanging bishop, or Ba8 blunder verdict): NEVER praises a blunder!
    const trapCausal = await probeCausalTruth({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        engine: null
    });
    const trapBrief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        isAutomatic: false,
        causal: trapCausal
    });
    const trapReply = realizeCoachingBrief(trapBrief, { fen: AFTER_HANG_BISHOP_FEN, playerColor: 'w', question: 'Was Ba6 good?' });
    assert.match(trapReply, /\b(no|blunder|mistake)\b/i);
    assert.match(trapReply, /Black plays bxa6/);
    assert.doesNotMatch(trapReply, /plays\.bxa6/);
    assert.doesNotMatch(trapReply, /\b(good move|solid move|strong move|great move)\b/i);
});

test('Emotional calibration: cognitive_overload single anchor (no jargon) and clutch_comeback understated respect', () => {
    const overload = inferEmotionalState({ recentChatText: "I'm so lost, I don't get it at all" });
    assert.equal(overload.state, 'cognitive_overload');
    const overloadBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: "I'm so lost, I don't get it at all",
        isAutomatic: false,
        emotionalState: overload,
        studentEloBand: '0-600'
    });
    const overloadReply = realizeCoachingBrief(overloadBrief, { fen: OPENING_FEN, playerColor: 'b' });
    assert.match(overloadReply, /keep it simple/i);
    assert.doesNotMatch(overloadReply, /\b(zugzwang|zwischenzug|prophylaxis|fianchetto|imbalance)\b/i);

    const clutch = inferEmotionalState({ prevEvalCp: -250, currentEvalCp: -20, lastDeltaCp: 230, gradeHistory: ['great'] });
    assert.equal(clutch.state, 'clutch_comeback');
    const clutchBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        isAutomatic: true,
        emotionalState: clutch,
        playedMove: { piece: 'n', san: 'Nf6', from: 'g8', to: 'f6', color: 'b' }
    });
    const clutchReply = realizeCoachingBrief(clutchBrief, { fen: OPENING_FEN, playerColor: 'b' });
    assert.match(clutchReply, /Nice find/i);
    assert.match(clutchReply, /that knight jump/i);
    assert.doesNotMatch(clutchReply, /\b(INCREDIBLE|GENIUS|AMAZING|GODLIKE)\b/);
});

test('Adversarial Scenario 2: 3-turn anti-fixation pivot from Ba8/g2 to Nd7 and then Rg8', async () => {
    const tracker = new DialogueTracker();

    // Turn 1: Coach discusses bishop on a8 eyeing g2
    tracker.recordTurn(BA8_G2_FEN, {
        userQuestion: 'What is my bishop on a8 doing?',
        coachReply: 'Your bishop on a8 eyes g2 down the long diagonal, while the g4 pawn helps restrict White.'
    });

    // Turn 2: User acknowledges and pivots to knight on d7
    const q2 = 'Got it, what about my knight on d7?';
    const steering2 = tracker.steeringDirective(BA8_G2_FEN, q2, {
        playerColor: 'b',
        defaultKeyPoint: 'Your bishop on a8 eyes g2.'
    });
    assert.equal(steering2.topic.pivotDetected, true);
    assert.equal(steering2.primaryFocus.square, 'd7');
    assert.ok(steering2.doNotRepeat.length >= 1);

    const causal2 = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: q2,
        topic: steering2.topic,
        engine: null
    });
    const brief2 = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: q2,
        isAutomatic: false,
        causal: causal2,
        steering: steering2
    });

    assert.match(brief2.activeTopic, /knight on d7/i);
    assert.match(brief2.briefText, /^DO_NOT_REPEAT:/m);
    assert.ok(brief2.estimatedTokens <= 350);
    // Demoted g2/a8/g4 claims must be filtered from causalFacts!
    assert.equal(brief2.causalFacts.some(f => /\bg2\b|\ba8\b|\bg4\b/i.test(f)), false);

    const reply2 = realizeCoachingBrief(brief2, { fen: BA8_G2_FEN, playerColor: 'b', question: q2 });
    assert.match(reply2, /knight on d7/i);
    assert.doesNotMatch(reply2, /\bg2\b|\ba8\b|\bg4\b/i, `Must NOT repeat demoted a8/g2/g4 in: "${reply2}"`);

    // Turn 3: Record turn 2, then user pivots again to rook on g8
    tracker.recordTurn(BA8_G2_FEN, { userQuestion: q2, coachReply: reply2, topic: steering2.topic });
    const q3 = 'Makes sense. What about my rook on g8?';
    const steering3 = tracker.steeringDirective(BA8_G2_FEN, q3, { playerColor: 'b' });
    const causal3 = await probeCausalTruth({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: q3,
        topic: steering3.topic,
        engine: null
    });
    const brief3 = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: q3,
        isAutomatic: false,
        causal: causal3,
        steering: steering3
    });
    const reply3 = realizeCoachingBrief(brief3, { fen: BA8_G2_FEN, playerColor: 'b', question: q3 });
    assert.match(reply3, /rook on g8/i);
    assert.doesNotMatch(reply3, /\bd7\b|\ba8\b|\bg2\b/i, `Must NOT drag back prior topics in: "${reply3}"`);
});

test('Adversarial Scenario 3: Shocking blunder calm reset (zero snark, steady opener)', () => {
    const emotional = inferEmotionalState({
        prevEvalCp: 340,
        currentEvalCp: -180,
        lastDeltaCp: -520,
        gradeHistory: ['blunder']
    });
    assert.equal(emotional.state, 'shocking_blunder');

    const brief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        isAutomatic: true,
        emotionalState: emotional,
        causal: {
            verdict: 'blunder',
            deltaCp: -520,
            refutation: { summary: 'Black plays ...bxa6, capturing your bishop on a6 cleanly.', losesPiece: { label: 'your bishop on a6' } }
        },
        moveGrade: 'blunder'
    });

    assert.equal(brief.valueGate.speak, true);
    const reply = realizeCoachingBrief(brief, { fen: AFTER_HANG_BISHOP_FEN, playerColor: 'w' });
    assert.match(reply, /Take a breath—that one stings, but you're still in the fight\./i);
    assert.doesNotMatch(reply, /\b(terrible|awful|horrible|stupid|idiotic|oops|yikes|always blunder)\b/i);
});

test('Adversarial Scenario 4: Tilt spiral ultra-short calm reset (<= 18 words, zero criticism)', () => {
    const emotional = inferEmotionalState({
        consecutiveMistakes: 3,
        gradeHistory: ['blunder', 'mistake', 'blunder'],
        recentChatText: "ugh I'm so stupid, I always blunder"
    });
    assert.equal(emotional.state, 'tilt_spiral');

    const brief = buildCoachingBrief({
        fen: MATE_THREAT_FEN,
        playerColor: 'w',
        question: "ugh I'm so stupid, I always blunder",
        isAutomatic: false,
        emotionalState: emotional,
        causal: {
            verdict: 'blunder',
            deltaCp: -320,
            nullMoveThreat: { isRealThreat: true, gainCp: 400, losesPiece: { label: 'your back rank' } }
        }
    });

    const reply = realizeCoachingBrief(brief, { fen: MATE_THREAT_FEN, playerColor: 'w' });
    assert.match(reply, /^Slow down for one move—just check/i);
    assert.ok(wordCount(reply) <= 18, `Expected <= 18 words in tilt reset, got ${wordCount(reply)}: "${reply}"`);
    assert.doesNotMatch(reply, /\b(blunder|mistake|bad|wrong|terrible|stupid|earlier|last move was)\b/i);
});

test('Adversarial Scenario 5: Natural deixis post-move reaction (never "Your move <SAN>") + Game Arc integration', () => {
    // Build a real GameArc with an earlier king-shield push (g4) leading to king pressure
    const arc = new GameArcTracker({ playerColor: 'w' });
    const b = new Chess();
    const moves = [
        ['e4', 20], ['e5', 15], ['Nf3', 25], ['Nc6', 20],
        ['Bc4', 25], ['Bc5', 20], ['O-O', 30], ['Nf6', 25],
        ['d3', 20], ['d6', 20], ['g4', -40], ['Bxg4', -220]
    ];
    let prevEval = 0;
    let lastBefore = '';
    let lastAfter = '';
    for (const [san, evalCp] of moves) {
        lastBefore = b.fen();
        const m = b.move(san);
        lastAfter = b.fen();
        arc.recordPly({
            beforeFen: lastBefore,
            fen: lastAfter,
            san: m.san,
            uci: m.from + m.to,
            evalCp,
            prevEvalCp: prevEval,
            deltaCp: evalCp - prevEval,
            label: evalCp - prevEval <= -150 ? 'blunder' : ''
        });
        prevEval = evalCp;
    }
    const snap = arc.snapshot();

    // Test natural deixis on a pawn push (`b5`)
    const brief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { piece: 'p', san: 'b5', from: 'b4', to: 'b5', color: 'w' },
        causal: {
            verdict: 'mistake',
            deltaCp: -190,
            refutation: { summary: 'Black plays ...Bxg4, grabbing the pawn cleanly.', motif: 'HANGING_PIECE' }
        },
        gameArc: snap,
        moveGrade: 'mistake'
    });

    assert.equal(brief.deixisRef, 'that push');
    assert.ok(brief.gameArcLine.length > 0, 'includes real root-cause gameArcLine');
    const reply = realizeCoachingBrief(brief, { fen: AFTER_HANG_BISHOP_FEN, playerColor: 'w' });
    assert.match(reply, /\bthat push\b/i);
    assert.doesNotMatch(reply, /Your move b5/i);
    assert.match(reply, /g4/i, 'weaves in earlier king-shield root cause from gameArcLine');
});

test('Adversarial Scenario 6: Hint-first restraint vs direct move reveal', () => {
    const sharedCausal = {
        verdict: 'neutral',
        deltaCp: 0,
        bestMove: { uci: 'c1c7', san: 'Rc7', sanLine: '1.Rc7 Kf8' },
        nullMoveThreat: { isRealThreat: false, gainCp: 20 },
        verifiedFacts: ['Best continuation for White is Rc7 (1.Rc7 Kf8).']
    };

    // 6a. Hint-first mode (default open planning question)
    const hintBrief = buildCoachingBrief({
        fen: AFTER_BA8_FEN,
        playerColor: 'w',
        question: 'What should my plan be here?',
        isAutomatic: false,
        causal: sharedCausal
    });
    assert.equal(hintBrief.revealPolicy, 'hint');
    assert.doesNotMatch(hintBrief.briefText, /\bRc7\b/, 'hint briefText must not spoil exact player move Rc7');
    const hintReply = realizeCoachingBrief(hintBrief, { fen: AFTER_BA8_FEN, playerColor: 'w', question: 'What should my plan be here?' });
    assert.doesNotMatch(hintReply, /\bRc7\b/, `hint realization must not leak Rc7: "${hintReply}"`);
    assert.ok(hintReply.length >= 20);

    // 6b. Direct mode ("Just tell me the best move")
    const directBrief = buildCoachingBrief({
        fen: AFTER_BA8_FEN,
        playerColor: 'w',
        question: 'Just tell me the best move',
        isAutomatic: false,
        causal: sharedCausal
    });
    assert.equal(directBrief.revealPolicy, 'direct');
    assert.match(directBrief.briefText, /\bRc7\b/);
    const directReply = realizeCoachingBrief(directBrief, { fen: AFTER_BA8_FEN, playerColor: 'w', question: 'Just tell me the best move' });
    assert.match(directReply, /\bRc7\b/, `direct realization must name Rc7: "${directReply}"`);
});

// ============================================================================
// 5. v2 Upgrade Verification: Grounded Roster, Zero Therapist Spam, Thematic Grounding, auditBriefReply & Tightened Scorer
// ============================================================================

test('compactBoardRoster produces 2-line grounded roster (~35-45 tokens) with explicit [NO QUEEN] tags', () => {
    const roster = compactBoardRoster(BA8_G2_FEN, 'w');
    const lines = roster.split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^YOUR_PIECES \(White\): K g1, R c1, B e2; pawns b5 d4 e3 e5 g2 g3 \[NO QUEEN, NO KNIGHTS\]$/);
    assert.match(lines[1], /^THEIR_PIECES \(Black\): K e7, R g8, B a8, N d7; pawns e6 f7 g4 \[NO QUEEN\]$/);
    assert.equal(detectRepetitionOrDump(roster).detected, false);

    // Najdorf without a White d-pawn explicitly tags [NO d-PAWN] when user mentions d-pawn
    const najdorfFen = 'r2q1rk1/1p1nbppp/p2pb3/4p3/4P3/1NN1B3/PPPQBPPP/R4RK1 w - - 2 11';
    const najdorfRoster = compactBoardRoster(najdorfFen, 'w', { question: 'How is my d-pawn?' });
    assert.match(najdorfRoster, /\[NO d-PAWN\]/);
});

test('Therapist-question spam & engine jargon are completely eliminated from briefText and realizations', () => {
    // 1. Automatic post-move brief -> NO Socratic nudge
    const autoBrief = buildCoachingBrief({
        fen: AFTER_BA8_FEN,
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { piece: 'b', san: 'Ba8', from: 'b7', to: 'a8', color: 'b' }
    });
    assert.equal(autoBrief.includeNudge, false);
    assert.doesNotMatch(autoBrief.briefText, /Optional nudge|What stands out most/i);

    // 2. Direct questions (why, counterfactual, piece, trade, threat) -> NO Socratic nudge
    for (const intent of ['why_followup', 'blunder_why', 'counterfactual', 'why_good', 'candidate_move', 'piece_question', 'threat_question', 'ask_for_move', 'trade_question']) {
        const b = buildCoachingBrief({
            fen: OPENING_FEN,
            playerColor: 'b',
            question: 'What about this?',
            isAutomatic: false,
            steering: { topic: { intent }, followUpDepth: 1 }
        });
        assert.equal(b.includeNudge, false, `Expected includeNudge=false for intent=${intent}`);
        assert.doesNotMatch(b.briefText, /Optional nudge|What stands out most/i);
    }

    // 3. Emotional states with allowQuestions=false (time_trouble, excited_breakthrough, wants_clarity, blunder, tilt) -> NO nudge
    for (const state of ['time_trouble', 'excited_breakthrough', 'wants_clarity', 'shocking_blunder', 'tilt_spiral', 'cognitive_overload', 'clutch_comeback']) {
        const b = buildCoachingBrief({
            fen: OPENING_FEN,
            playerColor: 'b',
            question: 'Quick, what should I focus on?',
            isAutomatic: false,
            emotionalState: { state, tone: 'direct', verbosityCapWords: 18, allowQuestions: false, promptDirective: 'Be direct.', forbiddenTones: [] }
        });
        assert.equal(b.includeNudge, false, `Expected includeNudge=false for emotion=${state}`);
        assert.doesNotMatch(b.briefText, /Optional nudge|What stands out most/i);
        const r = realizeCoachingBrief(b, { fen: OPENING_FEN, playerColor: 'b' });
        assert.doesNotMatch(r, /\?\s*$/, `No trailing quiz question for emotion=${state}: "${r}"`);
    }

    // 4. followUpDepth >= 2 -> NO nudge
    const depth2 = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: 'Tell me the plan here.',
        isAutomatic: false,
        steering: { topic: { intent: 'plan_question' }, followUpDepth: 2 }
    });
    assert.equal(depth2.includeNudge, false);

    // 5. Turn 1 open plan_question in steady_focus -> natural nudge allowed, NEVER "What stands out most to you on the board right now?"
    const openPlan = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: 'What is my main plan here?',
        isAutomatic: false,
        steering: { topic: { intent: 'plan_question' }, followUpDepth: 1 },
        revealPolicy: 'hint'
    });
    assert.equal(openPlan.includeNudge, true);
    assert.ok(openPlan.socraticNudge.length > 10);
    assert.doesNotMatch(openPlan.briefText, /What stands out most to you/i);

    // 6. Voice rules in buildBriefMessages + engine jargon stripped from briefText
    const msgs = buildBriefMessages(openPlan, { question: 'What is my main plan here?' });
    assert.match(msgs[0].content, /NEVER end with generic therapist questions/i);
    assert.match(msgs[0].content, /NEVER recite raw centipawns/i);
    assert.match(msgs[0].content, /BOARD_ROSTER/);

    const cpBrief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        causal: {
            verdict: 'blunder',
            deltaCp: -320,
            refutation: { summary: 'Black plays bxa6 (-320 cp) and your knight has 4 legal moves.' },
            verifiedFacts: ['Ba6 drops the bishop (-320 cp vs Best).']
        }
    });
    assert.doesNotMatch(cpBrief.briefText, /[+-]?\d+\s*cp\b/i, 'briefText must never contain raw cp');
    assert.doesNotMatch(cpBrief.briefText, /\bhas\s+\d+\s+legal\s+moves?\b/i, 'briefText must never contain legal move counts');
    assert.doesNotMatch(cpBrief.briefText, /leaves a piece unguarded on a square the opponent can capture cleanly/i);
    assert.equal(stripEngineJargon('Blunder (-320 cp) and knight has 9 legal moves (6.Nxc7+ Kd8 7.Nxd5).').includes('cp'), false);
});

test('Concrete thematic grounding: LEGAL_MOVES_FOR_Nd7, Ruy Lopez Nb1-d2-f1-g3, and GameArc narrative in CAUSAL_TRUTH', () => {
    // 1. LEGAL_MOVES_FOR_Nd7 when user asks about d7 knight
    const nd7Brief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'What about my knight on d7?',
        steering: { topic: { intent: 'piece_question', focusSquare: 'd7', focusPiece: { type: 'n', color: 'b', square: 'd7' } } }
    });
    assert.match(nd7Brief.briefText, /^LEGAL_MOVES_FOR_Nd7:/m);
    assert.match(nd7Brief.briefText, /\bb6\b/);
    assert.match(nd7Brief.briefText, /\bf8\b/);

    // 2. Ruy Lopez kingside maneuver (Nb1 with c3 pawn — never hallucinate Nc3!)
    const ruyFen = 'r1b2rk1/1pq1bppp/p2p1n2/n1p1p3/3PP3/2P2N1P/PPB2PP1/RNBQR1K1 w - - 1 12';
    const ruyBrief = buildCoachingBrief({
        fen: ruyFen,
        playerColor: 'w',
        question: "What's my long-term plan on the kingside?",
        steering: { topic: { intent: 'plan_question', pivotDetected: true } }
    });
    assert.match(ruyBrief.briefText, /Nb1|b1 knight/i);
    assert.match(ruyBrief.briefText, /d2.*f1.*g3/i);
    assert.match(ruyBrief.briefText, /^LEGAL_MOVES_FOR_Nb1:/m);
    assert.doesNotMatch(ruyBrief.legalTopicMovesLine, /\bc3\b/, 'c3 is occupied by own pawn, must not be a legal move for Nb1');

    // 3. GameArc rootCause / narrativeSummary woven directly into CAUSAL_TRUTH
    const arcBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: 'How did my king get into trouble?',
        gameArc: {
            phase: 'middlegame',
            rootCauses: [{ causeId: 'king_shield_weakened', summary: 'Pushing f6 and g5 earlier opened the diagonal to your king.' }]
        }
    });
    assert.ok(arcBrief.causalFacts.some(f => /f6 and g5/i.test(f)), 'rootCauses[0] must be woven into CAUSAL_TRUTH');
});

test('auditBriefReply catches all 6 production violation classes and passes clean grounded replies', () => {
    // 1. Phantom queen in queenless endgame
    const qAudit = auditBriefReply('Bring your queen to the kingside to attack.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(qAudit.ok, false);
    assert.ok(qAudit.violations.some(v => v.code === 'PHANTOM_QUEEN'));

    // 2. Hallucinated <piece> on <sq>
    const ruyFen = 'r1b2rk1/1pq1bppp/p2p1n2/n1p1p3/3PP3/2P2N1P/PPB2PP1/RNBQR1K1 w - - 1 12';
    const sqAudit = auditBriefReply('Your knight on c3 controls d5 nicely.', {
        fen: ruyFen,
        playerColor: 'w'
    });
    assert.equal(sqAudit.ok, false);
    assert.ok(sqAudit.violations.some(v => v.code === 'HALLUCINATED_PIECE_SQUARE'));

    // 3. Illegal recommended move (Ne4-f5 or Nxd5 onto own pawn)
    const illAudit = auditBriefReply('Try Ne4-f5 to pressure their kingside.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(illAudit.ok, false);
    assert.ok(illAudit.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // 4. Therapist-question boilerplate & unwanted trailing question when allowQuestions=false
    const spamAudit = auditBriefReply('Guard your king. What stands out most to you on the board right now?', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.equal(spamAudit.ok, false);
    assert.ok(spamAudit.violations.some(v => v.code === 'THERAPIST_QUESTION_SPAM'));

    const timeAudit = auditBriefReply('Keep your pieces guarded. Where would you like to move next?', {
        fen: OPENING_FEN,
        playerColor: 'b',
        emotionalState: { state: 'time_trouble', allowQuestions: false }
    });
    assert.equal(timeAudit.ok, false);
    assert.ok(timeAudit.violations.some(v => v.code === 'UNWANTED_QUESTION'));

    // 5. Raw debug leaks (cp, legal moves, PGN dump) & first-person opponent POV
    const jargonAudit = auditBriefReply('That loses -240 cp and your knight has 9 legal moves. If I play Nxg4 you lose.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(jargonAudit.ok, false);
    assert.ok(jargonAudit.violations.some(v => v.code === 'ENGINE_JARGON_LEAK'));
    assert.ok(jargonAudit.violations.some(v => v.code === 'FIRST_PERSON_POV'));

    // 6. Anti-fixation pivot failure
    const pivotAudit = auditBriefReply('Your pawn on g4 is still vulnerable to their bishop on e2.', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        brief: {
            activeTopic: 'your knight on d7',
            steering: {
                topic: { pivotDetected: true },
                primaryFocus: { square: 'd7', label: 'your knight on d7' },
                demotedClaims: [{ squares: ['g4'], moves: [] }]
            }
        }
    });
    assert.equal(pivotAudit.ok, false);
    assert.ok(pivotAudit.violations.some(v => v.code === 'FIXATION_ON_DEMOTED_TOPIC'));

    // 7. Clean grounded reply passes cleanly!
    const okAudit = auditBriefReply('Your knight on d7 is passive right now—rerouting via b6 or f8 gives it much better activity.', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        brief: {
            activeTopic: 'your knight on d7',
            includeNudge: false,
            revealPolicy: 'clarify',
            steering: {
                topic: { pivotDetected: true },
                primaryFocus: { square: 'd7', label: 'your knight on d7' },
                demotedClaims: [{ squares: ['g4'], moves: [] }]
            }
        }
    });
    assert.equal(okAudit.ok, true, `Expected clean reply to pass audit: ${JSON.stringify(okAudit.violations)}`);
});

test('Tightened deterministic-scorer catches THERAPIST_QUESTION_SPAM, ENGINE_JARGON_LEAK, and PHANTOM_QUEEN_OR_PIECE', () => {
    // 1. THERAPIST_QUESTION_SPAM
    const spamRes = checkRuntimeHygiene(
        'Keep it tight on the clock. What stands out most to you on the board right now?',
        {
            speak: true,
            scenario: { mode: 'chat', trajectory: { emotionalState: 'time_trouble' } },
            turn: { player: '18 seconds left, quick!' }
        }
    );
    assert.ok(spamRes.warnings.some(w => w.code === 'THERAPIST_QUESTION_SPAM'));
    assert.ok(spamRes.score < 80);

    // 2. ENGINE_JARGON_LEAK
    const jargonRes = checkRuntimeHygiene('That drops -2 cp and your knight has 9 legal moves after 6.Nxc7+ Kd8 7.Nxd5.');
    assert.ok(jargonRes.warnings.some(w => w.code === 'ENGINE_JARGON_LEAK'));
    assert.ok(jargonRes.score <= 50);

    // 3. PHANTOM_QUEEN_OR_PIECE (HARD FAIL!)
    const phantomQueen = checkBlockerAndRayClaims('Activate your queen down the open file.', BA8_G2_FEN, '', 'b');
    assert.ok(phantomQueen.hardFails.some(f => f.code === 'PHANTOM_QUEEN_OR_PIECE'));

    // Negated queen mention ("queens are off") must NOT false-positive!
    const validQueenless = checkBlockerAndRayClaims('Since queens are off the board, activate your king toward the center.', BA8_G2_FEN, '', 'b');
    assert.equal(validQueenless.hardFails.length, 0);

    // Full scoreTurn HARD FAIL on phantom queen
    const turnScored = scoreTurn({
        reply: 'Bring your queen into the attack right now.',
        speak: true,
        scenario: { id: 'test_queenless', fen: BA8_G2_FEN, playerColor: 'b', mode: 'chat' },
        oracle: null
    });
    assert.equal(turnScored.hardFail, true);
    assert.ok(turnScored.hardFails.some(f => f.code === 'PHANTOM_QUEEN_OR_PIECE'));
});

test('v3 Surgical Polish: capture parsing, multi-turn hypotheticals, king mate-in-1 check, Petrov phantom-capture guard, shocking_blunder warmth, direct fork lead', async () => {
    // 1. Parse "taking on g2" -> Bxg2 (ct_01)
    const dt = new DialogueTracker();
    const st1 = dt.steeringDirective(BA8_G2_FEN, 'My bishop on a8 is attacking their pawn on g2 — is taking on g2 good, or what should I do?', { playerColor: 'b' });
    assert.equal(st1.topic.askedMove?.move?.san, 'Bxg2');
    assert.equal(st1.topic.intent, 'candidate_move');
    assert.equal(st1.wantsMoveReveal, 'clarify');
    assert.equal(st1.primaryFocus.label, 'candidate move Bxg2');

    // 2. Multi-turn hypothetical continuation: Legal's Mate Nxe5 -> Bxd1 -> Bxf7+, Ke7, Nd5# (ct_07)
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const legalsFen = legals.fen();
    const ct7T2 = await probeCausalTruth({
        fen: legalsFen,
        playerColor: 'w',
        question: 'What happens if they take my queen with Bxd1?',
        priorCandidateLine: ['Nxe5'],
        priorCandidateMove: 'Nxe5',
        engine: null
    });
    assert.equal(ct7T2.counterfactual?.isHypotheticalContinuation, true);
    assert.match(ct7T2.counterfactual?.comparisonSummary || '', /Bxf7\+.*Ke7.*Nd5#/);
    assert.match(ct7T2.counterfactual?.comparisonSummary || '', /checkmate/i);

    // 3. Petrov phantom capture guard: Nf6 moves knight OFF e4, so claiming Qxe4 after Nf6 is flagged!
    const petrov = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2']) petrov.move(m);
    const petrovFen = petrov.fen();
    const petrovAudit = auditBriefReply('After Nf6, White plays Qxe4, capturing your knight.', {
        fen: petrovFen,
        playerColor: 'b',
        causal: {
            counterfactual: {
                askedSan: 'Nf6',
                askedUci: 'e4f6',
                verdict: 'blunder',
                refutationSummary: 'White plays Nc6+, winning your queen on d8.'
            }
        }
    });
    assert.equal(petrovAudit.ok, false);
    assert.ok(petrovAudit.violations.some(v => v.code === 'PHANTOM_CAPTURE_AFTER_MOVE'));

    // 4. King safety check (nd_01): Ke7 walks into Qf7# and MUST NOT be listed in safeMoves
    const nd01 = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'd6', 'd4', 'f6', 'O-O', 'g5', 'Nxg5', 'fxg5', 'Qh5+']) nd01.move(m);
    const nd01Causal = await probeCausalTruth({
        fen: nd01.fen(),
        playerColor: 'b',
        question: 'How did my king suddenly get into so much trouble here?',
        engine: null
    });
    assert.equal(nd01Causal.topicPieceAnalysis?.safeMoves.includes('Ke7'), false, 'Ke7 allows Qf7# and must not be in safeMoves');
    assert.ok(nd01Causal.topicPieceAnalysis?.safeMoves.includes('Kd7'), 'Kd7 is the only safe escape');
    assert.ok(nd01Causal.topicPieceAnalysis?.facts.some(f => /Ke7.*checkmate.*Qf7#/i.test(f)));

    // 5. Shocking blunder stays shocking_blunder on "Ugh..." with verbosityCapWords=28 (ec_01)
    const ec01Emo = inferEmotionalState({
        evalHistory: [480, 510, 540, 520, -450],
        gradeHistory: ['good', 'best', 'good', 'best', 'blunder'],
        moveTimesMs: [4200, 3800, 5100, 2900, 900],
        recentChatText: 'Ugh I literally just threw away a completely winning game...'
    });
    assert.equal(ec01Emo.state, 'shocking_blunder');
    assert.equal(ec01Emo.verbosityCapWords, 28);
    assert.equal(ec01Emo.allowQuestions, false);

    // 6. Direct ask_for_move leads with Nxc7+ fork ahead of secondary dxc4 threat (rh_06)
    const forkFen = 'r1b1k2r/ppp2ppp/2n2q2/1N1pp3/1bB1P3/5N2/PPPP1PPP/R1BQK2R w KQkq - 2 6';
    const forkCausal = await probeCausalTruth({
        fen: forkFen,
        playerColor: 'w',
        question: 'Just tell me the exact best move and why it wins.',
        engine: null
    });
    const forkBrief = buildCoachingBrief({
        fen: forkFen,
        playerColor: 'w',
        question: 'Just tell me the exact best move and why it wins.',
        causal: forkCausal,
        revealPolicy: 'direct'
    });
    const forkReply = realizeCoachingBrief(forkBrief, { fen: forkFen, playerColor: 'w', question: 'Just tell me the exact best move and why it wins.' });
    assert.match(forkReply, /^Play Nxc7\+.*forks.*king on e8.*rook on a8/i);
});

// ============================================================================
// 6. v4 Strict Brief-Only Voicing & Fast (<2 ms) Board-Geometry Truth Gate
// ============================================================================

test('v4 auditBriefReply: GEOMETRIC_ATTACK_LIE catches static & move-attack lies (ct_07 Nxe5->queen, af_01 Nf8->g2) with zero false positives', () => {
    // 1. Static piece-on-sq ray lie: Rc1 attacks a8 on BA8_G2_FEN
    const staticLie = auditBriefReply('Their rook on c1 attacks your bishop on a8.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(staticLie.ok, false);
    assert.ok(staticLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True ray & negated ray pass cleanly
    const trueRay = auditBriefReply('Your bishop on a8 attacks g2 along the long diagonal.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(trueRay.ok, true, `Unexpected violation: ${JSON.stringify(trueRay.violations)}`);
    const negatedRay = auditBriefReply('Their rook on c1 cannot attack your bishop on a8.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(negatedRay.ok, true, `Unexpected violation: ${JSON.stringify(negatedRay.violations)}`);

    // 2. Move-attack piece lie: ct_07 Legal's Mate "Nxe5 attacks their queen"
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const legalsFen = legals.fen();
    const ct07Lie = auditBriefReply('Nxe5 attacks their queen and wins immediately.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { isTacticalSacrifice: true } }
    });
    assert.equal(ct07Lie.ok, false);
    assert.ok(ct07Lie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // 3. Move-attack square lie: af_01 T3 "Nf8 attacks g2"
    const af01Lie = auditBriefReply('Nf8 attacks g2 and activates your knight.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(af01Lie.ok, false);
    assert.ok(af01Lie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True move defense passes: Nf8 defends e6
    const af01True = auditBriefReply('Nf8 defends e6 while preparing to reroute.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(af01True.ok, true, `Unexpected violation: ${JSON.stringify(af01True.violations)}`);

    // True fork passes: Nxc7+ forks their king and rook
    const forkFen = 'r1b1k2r/ppp2ppp/2n2q2/1N1pp3/1bB1P3/5N2/PPPP1PPP/R1BQK2R w KQkq - 2 6';
    const trueFork = auditBriefReply('Nxc7+ forks their king and rook cleanly.', {
        fen: forkFen,
        playerColor: 'w'
    });
    assert.equal(trueFork.ok, true, `Unexpected violation: ${JSON.stringify(trueFork.violations)}`);
});

test('v4 auditBriefReply: WRONG_FILE_FOR_PIECE, ALREADY_ON_SQUARE, MOVES_PINNED_PIECE, PHANTOM_STRUCTURE_CLAIM, and MISSING_GAME_ARC_CAUSE', () => {
    // 1. WRONG_FILE_FOR_PIECE (af_10: "rook on a8 is already active on the open d-file")
    const af10 = new Chess();
    for (const m of ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Be7', 'Bf4', 'O-O', 'e3', 'c5', 'dxc5', 'Bxc5', 'Qc2', 'Nc6', 'a3', 'Qa5', 'Rd1', 'Rd8', 'Be2', 'dxc4', 'O-O', 'Rxd1', 'Rxd1']) af10.move(m);
    const af10Fen = af10.fen();
    const wrongFile = auditBriefReply('Your rook on a8 is already active on the open d-file.', {
        fen: af10Fen,
        playerColor: 'b'
    });
    assert.equal(wrongFile.ok, false);
    assert.ok(wrongFile.violations.some(v => v.code === 'WRONG_FILE_FOR_PIECE'));

    // Future redirection to the d-file must NOT falsely trigger WRONG_FILE_FOR_PIECE
    const redirectFile = auditBriefReply('Swing your rook on a8 to get active on the open d-file.', {
        fen: af10Fen,
        playerColor: 'b'
    });
    assert.equal(redirectFile.violations.some(v => v.code === 'WRONG_FILE_FOR_PIECE'), false);

    // 2. ALREADY_ON_SQUARE (af_04: "stop Black's rook from moving to f8" when Rf8 is already on f8; af_10: "moving Qa5 to a5")
    const af04Fen = '5rk1/5ppp/p3p3/P2p4/3P4/4P3/5PPP/R5K1 w - - 0 28';
    const alreadyF8 = auditBriefReply("Keep pressure on the queenside to stop Black's rook from moving to f8.", {
        fen: af04Fen,
        playerColor: 'w'
    });
    assert.equal(alreadyF8.ok, false);
    assert.ok(alreadyF8.violations.some(v => v.code === 'ALREADY_ON_SQUARE'));

    const selfQa5 = auditBriefReply('Try moving Qa5 to a5 to keep pressure.', {
        fen: af10Fen,
        playerColor: 'b'
    });
    assert.equal(selfQa5.ok, false);
    assert.ok(selfQa5.violations.some(v => v.code === 'ALREADY_ON_SQUARE'));

    // 3. MOVES_PINNED_PIECE (af_07: Bg4 pins Nf3 to Qd1)
    const af07 = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Bb3', 'a6', 'Nbd2', 'Ba7', 'h3', 'h6', 'Re1', 'Bg4']) af07.move(m);
    const af07Fen = af07.fen();
    const pinnedAdvice = auditBriefReply('That pin on f3 is annoying, so focus on moving it safely right away.', {
        fen: af07Fen,
        playerColor: 'w'
    });
    assert.equal(pinnedAdvice.ok, false);
    assert.ok(pinnedAdvice.violations.some(v => v.code === 'MOVES_PINNED_PIECE'));

    const pinnedMoveRec = auditBriefReply('Try Nh4 to get your knight out of the pin.', {
        fen: af07Fen,
        playerColor: 'w'
    });
    assert.equal(pinnedMoveRec.ok, false);
    assert.ok(pinnedMoveRec.violations.some(v => v.code === 'MOVES_PINNED_PIECE'));

    // Proper advice warning NOT to move the pinned knight passes cleanly
    const pinnedSafe = auditBriefReply("Your f3 knight is pinned to your queen, so don't move it—play Be3 or Nf1 to break the pin.", {
        fen: af07Fen,
        playerColor: 'w'
    });
    assert.equal(pinnedSafe.violations.some(v => v.code === 'MOVES_PINNED_PIECE'), false);

    // Stockfish-approved Legal's Mate sacrifice is ALLOWED
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const legalsAllowed = auditBriefReply('Play Nxe5 — if Bxd1, Bxf7+ Ke7 Nd5# is checkmate.', {
        fen: legals.fen(),
        playerColor: 'w',
        causal: { counterfactual: { isTacticalSacrifice: true } }
    });
    assert.equal(legalsAllowed.violations.some(v => v.code === 'MOVES_PINNED_PIECE'), false);

    // 4. PHANTOM_STRUCTURE_CLAIM:
    // 4a. Center pawn push with no d/e pawns (co_07)
    const co07 = new Chess('3r2k1/5ppp/8/8/8/8/5PPP/R2R2K1 b - - 0 30');
    co07.move('Rxd1+');
    co07.move('Rxd1');
    const noCenterPawns = auditBriefReply('That recapture prepares opening the center for a pawn push.', {
        fen: co07.fen(),
        playerColor: 'w'
    });
    assert.equal(noCenterPawns.ok, false);
    assert.ok(noCenterPawns.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    // 4b. Phantom rook on c-file when White rooks are on a1 and f1 (af_05)
    const af05 = new Chess();
    for (const m of ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6', 'Qd2', 'Nbd7']) af05.move(m);
    const af05Fen = af05.fen();
    const phantomCFileRook = auditBriefReply('Your rook on the c-file puts pressure on their queenside.', {
        fen: af05Fen,
        playerColor: 'w'
    });
    assert.equal(phantomCFileRook.ok, false);
    assert.ok(phantomCFileRook.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    // Future instruction ("Put your rook on the c-file") must NOT falsely trigger
    const futureCFileRook = auditBriefReply('Put your rook on the c-file to build queenside pressure.', {
        fen: af05Fen,
        playerColor: 'w'
    });
    assert.equal(futureCFileRook.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'), false);

    // 4c. Pronoun slip ("your king" when bestMove forks THEIR king, rh_04)
    const forkFen = 'r1b1k2r/ppp2ppp/2n2q2/1N1pp3/1bB1P3/5N2/PPPP1PPP/R1BQK2R w KQkq - 2 6';
    const pronounSlip = auditBriefReply('Look at c7 where a knight can fork your king and rook.', {
        fen: forkFen,
        playerColor: 'w',
        causal: { bestMove: { uci: 'b5c7', san: 'Nxc7+' } }
    });
    assert.equal(pronounSlip.ok, false);
    assert.ok(pronounSlip.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    const correctPronoun = auditBriefReply('Look at the c7 square where a knight can fork their king and rook.', {
        fen: forkFen,
        playerColor: 'w',
        causal: { bestMove: { uci: 'b5c7', san: 'Nxc7+' } }
    });
    assert.equal(correctPronoun.ok, true, `Unexpected violation: ${JSON.stringify(correctPronoun.violations)}`);

    // 5. MISSING_GAME_ARC_CAUSE (nd_01 narrative requirement)
    const nd01 = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'd6', 'd4', 'f6', 'O-O', 'g5', 'Nxg5', 'fxg5', 'Qh5+']) nd01.move(m);
    const arcBrief = buildCoachingBrief({
        fen: nd01.fen(),
        playerColor: 'b',
        question: 'How did my king suddenly get into so much trouble here?',
        gameArc: {
            phase: 'middlegame',
            narrativeSummary: 'Pushing f6 and g5 earlier opened the e8-h5 diagonal straight to your king.'
        }
    });
    assert.equal(arcBrief.requiresGameArc, true);
    assert.match(arcBrief.causalFacts[0], /f6 and g5/i, 'GAME_ARC narrative must be Bullet #1 of CAUSAL_TRUTH');

    const droppedArc = auditBriefReply('Your king is in check right now, so step carefully to safety.', {
        fen: nd01.fen(),
        playerColor: 'b',
        brief: arcBrief
    });
    assert.equal(droppedArc.ok, false);
    assert.ok(droppedArc.violations.some(v => v.code === 'MISSING_GAME_ARC_CAUSE'));
    assert.match(droppedArc.correction, /GAME_ARC/i);

    const includedArc = auditBriefReply('Pushing f6 and g5 earlier opened the diagonal to your king, letting Qh5+ land.', {
        fen: nd01.fen(),
        playerColor: 'b',
        brief: arcBrief
    });
    assert.equal(includedArc.violations.some(v => v.code === 'MISSING_GAME_ARC_CAUSE'), false);
});

test('v4 Brief Voicing, Value Gate, and Realizer: strict grounding prompt, forced move silence, stoppedMateThreat, comebackContext, rushedPaceNote, Turn-2 depth', () => {
    // 1. Strict Brief-Only Voicing Prompt in buildBriefMessages
    const brief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: 'What is my main plan here?'
    });
    const msgs = buildBriefMessages(brief, { question: 'What is my main plan here?' });
    assert.match(msgs[0].content, /STRICT GROUNDING:/);
    assert.match(msgs[0].content, /NEVER invent extra attacks, pins, files, or follow-up moves not stated in CAUSAL_TRUTH/i);
    assert.match(msgs[0].content, /NEVER guess which pieces are on which files—trust BOARD_ROSTER/i);

    // 2. evaluateCoachingValue stays silent on forced single legal recapture without immediate threat (co_07)
    const forcedSilent = evaluateCoachingValue({
        fen: OPENING_FEN,
        isAutomatic: true,
        causal: { verdict: 'solid', wasForcedMove: true, nullMoveThreat: { isRealThreat: false } },
        gameArc: { phaseTransition: { from: 'middlegame', to: 'endgame', summary: 'Entered endgame.' } }
    });
    assert.equal(forcedSilent.speak, false);
    assert.equal(forcedSilent.score, 15);
    assert.equal(forcedSilent.category, 'silent_obvious');
    assert.match(forcedSilent.reason, /Forced single legal recapture/i);

    // When playerImmediateThreat exists, it becomes Bullet #1 of CAUSAL_TRUTH
    const forcedThreatBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        causal: {
            verdict: 'solid',
            wasForcedMove: true,
            playerImmediateThreat: { san: 'Rd8#', summary: 'Rxd1 gets out of check and now threatens Rd8# checkmate!' }
        }
    });
    assert.match(forcedThreatBrief.causalFacts[0], /Rd8#/);
    const forcedThreatReply = realizeCoachingBrief(forcedThreatBrief, { fen: OPENING_FEN, playerColor: 'w' });
    assert.match(forcedThreatReply, /Rd8#/);

    // 3. stoppedMateThreat (ec_04 ...f6 stopping Qg7#) -> Bullet #1 + leads in realizeCoachingBrief
    const ec04Brief = buildCoachingBrief({
        fen: '3r2k1/pp2q2p/2p2ppQ/4B3/8/8/PPP2PPP/3R1RK1 w - - 0 21',
        playerColor: 'b',
        isAutomatic: true,
        playedMove: { piece: 'p', san: 'f6', from: 'f7', to: 'f6', color: 'b' },
        causal: {
            verdict: 'strong',
            stoppedMateThreat: { san: 'Qg7#', mateIn: 1, summary: 'Pushing f6 is a clutch defensive find that directly stops Qg7# checkmate.' }
        }
    });
    assert.equal(ec04Brief.valueGate.speak, true);
    assert.match(ec04Brief.causalFacts[0], /Qg7#/);
    const ec04Reply = realizeCoachingBrief(ec04Brief, { fen: '3r2k1/pp2q2p/2p2ppQ/4B3/8/8/PPP2PPP/3R1RK1 w - - 0 21', playerColor: 'b' });
    assert.match(ec04Reply, /Qg7#/);

    // 4. comebackContext (ec_05) & rushedPaceNote (ec_02)
    const ec05Brief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        question: 'Whoa, did I actually turn this whole game around?',
        emotionalState: {
            state: 'excited_breakthrough',
            tone: 'warm-celebrate',
            verbosityCapWords: 28,
            allowQuestions: false,
            promptDirective: 'Celebrate warmly.',
            forbiddenTones: [],
            comebackContext: 'You rallied from a tough position to take full control of the game.'
        }
    });
    assert.match(ec05Brief.briefText, /rallied from a tough position/i);
    const ec05Reply = realizeCoachingBrief(ec05Brief, { fen: OPENING_FEN, playerColor: 'w' });
    assert.match(ec05Reply, /rallied from a tough position/i);

    const ec02Brief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        question: "I'm playing like garbage today, three blunders in a row.",
        emotionalState: {
            state: 'tilt_spiral',
            tone: 'calm-de-escalate',
            verbosityCapWords: 16,
            allowQuestions: false,
            promptDirective: 'De-escalate calmly.',
            forbiddenTones: [],
            rushedPaceNote: 'You have been moving under a second per move—take a breath.'
        }
    });
    assert.match(ec02Brief.briefText, /moving under a second/i);
    const ec02Reply = realizeCoachingBrief(ec02Brief, { fen: OPENING_FEN, playerColor: 'w' });
    assert.match(ec02Reply, /breath|rush/i);
    assert.ok(wordCount(ec02Reply) <= 18);

    // 5. Turn-2 "Why?" depth progression (followUpDepth >= 2)
    const depth2Brief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'why?',
        steering: { topic: { intent: 'why_followup' }, followUpDepth: 2 },
        causal: {
            counterfactual: {
                askedSan: 'Bxg2',
                askedUci: 'a8g2',
                verdict: 'blunder',
                inheritedFromPriorTurn: true,
                refutationSummary: 'White plays Kxg2, winning your bishop.',
                comparisonSummary: 'Bxg2 is a blunder: White plays Kxg2, winning your bishop.'
            },
            verifiedFacts: [
                'Bxg2 is a blunder: White plays Kxg2, winning your bishop.',
                'White king on g1 guards g2 directly so the bishop has no escape.'
            ]
        }
    });
    assert.match(depth2Brief.briefText, /Follow-up turn: go ONE step deeper/i);
    const depth2Reply = realizeCoachingBrief(depth2Brief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'why?' });
    assert.match(depth2Reply, /Kxg2/i);
    assert.ok(depth2Reply.split(/[.!?]+/).filter(s => s.trim()).length >= 2, `Expected deeper 2-sentence Turn-2 reply, got: "${depth2Reply}"`);
});

// ============================================================================
// 7. v5 Board-Truth Audit Gate — All 7 Residual Qwen3-4B Hallucination Classes + enemyRelativePins + Latency
// ============================================================================

test('v5 auditBriefReply: (1) af_05 c-file/c-rook PHANTOM_STRUCTURE_CLAIM & (2) af_06 illegal pawn push ILLEGAL_RECOMMENDED_MOVE', () => {
    // 1. af_05: White rooks on a1 & f1, no rook on c-file
    const af05 = new Chess();
    for (const m of ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6', 'Qd2', 'Nbd7']) af05.move(m);
    const af05Fen = af05.fen();

    const cFileRook = auditBriefReply('Bring your c-file rook into the attack.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(cFileRook.ok, false);
    assert.ok(cFileRook.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    const cRook = auditBriefReply('Use your c-rook to pressure c6.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(cRook.ok, false);
    assert.ok(cRook.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    const oppDRook = auditBriefReply('Their d-file rook controls the center.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(oppDRook.ok, false);
    assert.ok(oppDRook.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    // Zero false positives: actual a-file rook, actual c-file rook on BA8_G2_FEN, and negated/hypothetical mentions
    const realARook = auditBriefReply('Your a-file rook supports the queenside.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(realARook.ok, true, `Unexpected violation: ${JSON.stringify(realARook.violations)}`);
    const realCRook = auditBriefReply('Your c-file rook is active on the c-file.', { fen: BA8_G2_FEN, playerColor: 'w' });
    assert.equal(realCRook.ok, true, `Unexpected violation: ${JSON.stringify(realCRook.violations)}`);
    const hypoCRook = auditBriefReply('If you had a c-file rook, it would dominate.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(hypoCRook.ok, true, `Unexpected violation: ${JSON.stringify(hypoCRook.violations)}`);

    // 2. af_06: illegal pawn push "if you push e5" (e4 pawn is blocked by Black's e5 pawn!)
    const illPush1 = auditBriefReply('If you push e5, Black cannot easily stop your central pressure.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(illPush1.ok, false);
    assert.ok(illPush1.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    const illPush2 = auditBriefReply('Consider pushing your e-pawn to e5 to open lines.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(illPush2.ok, false);
    assert.ok(illPush2.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // Zero false positives: legal pawn push (a4 / f4), negated ("don't push e5"), multi-move prep ("prepare to push f5")
    const legalPush = auditBriefReply('Try a4 to clamp down on their queenside expansion.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(legalPush.ok, true, `Unexpected violation: ${JSON.stringify(legalPush.violations)}`);
    const negatedPush = auditBriefReply("You can't push e5 while their pawn sits there.", { fen: af05Fen, playerColor: 'w' });
    assert.equal(negatedPush.ok, true, `Unexpected violation: ${JSON.stringify(negatedPush.violations)}`);
    const prepPush = auditBriefReply('Prepare to push f5 once your knight clears the way.', { fen: af05Fen, playerColor: 'w' });
    assert.equal(prepPush.ok, true, `Unexpected violation: ${JSON.stringify(prepPush.violations)}`);
});

test('v5 auditBriefReply: (3) rh_02 & af_06 illegal square targets for named pieces and active topic pronoun with zero false positives', () => {
    // 3a. rh_02: "queen from b6 to d7" (geometrically impossible knight-jump for a queen!)
    const rh02Fen = 'r4rk1/pp2bppp/1q2pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 2 12';
    const illQb6d7 = auditBriefReply('Bring your queen from b6 to d7 to reinforce the kingside.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(illQb6d7.ok, false);
    assert.ok(illQb6d7.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // 3b. af_06: "move knight on e4 to f6" when f6 is occupied by own piece OR enemy piece called "a safe square"
    const ownOccupiedFen = 'r2q1rk1/ppp2ppp/3p1B2/4p3/4N3/8/PPPP1PPP/R2Q1RK1 w - - 0 12';
    const illOwnOcc = auditBriefReply('Move your knight on e4 to f6 to build pressure.', {
        fen: ownOccupiedFen,
        playerColor: 'w'
    });
    assert.equal(illOwnOcc.ok, false);
    assert.ok(illOwnOcc.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    const enemyOccupiedFen = 'r2q1rk1/ppp2ppp/3p1n2/4p3/4N3/8/PPPP1PPP/R2Q1RK1 w - - 0 12';
    const illSafeOnEnemy = auditBriefReply('Move knight on e4 to f6 — a safe square for your piece.', {
        fen: enemyOccupiedFen,
        playerColor: 'w'
    });
    assert.equal(illSafeOnEnemy.ok, false);
    assert.ok(illSafeOnEnemy.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // Explicit capture phrasing on enemy-occupied f6 PASSES!
    const validCaptureF6 = auditBriefReply('You can capture on f6 by moving your knight on e4 to f6.', {
        fen: enemyOccupiedFen,
        playerColor: 'w'
    });
    assert.equal(validCaptureF6.ok, true, `Unexpected violation: ${JSON.stringify(validCaptureF6.violations)}`);

    // 3c. Active-topic pronoun ("consider moving it to d6 or f5" when active topic is Black knight on d7!)
    const illTopicIt = auditBriefReply('Your knight is passive, so consider moving it to d6 or f5.', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        brief: {
            activeTopic: 'your knight on d7',
            steering: { primaryFocus: { square: 'd7', piece: { type: 'n', color: 'b', square: 'd7' } } }
        }
    });
    assert.equal(illTopicIt.ok, false);
    assert.ok(illTopicIt.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // Legal 1-ply target for active-topic knight on d7 (b6 or f8) PASSES!
    const legalTopicIt = auditBriefReply('Your knight on d7 is passive, so consider moving it to b6 or f8.', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        brief: {
            activeTopic: 'your knight on d7',
            steering: { primaryFocus: { square: 'd7', piece: { type: 'n', color: 'b', square: 'd7' } } }
        }
    });
    assert.equal(legalTopicIt.ok, true, `Unexpected violation: ${JSON.stringify(legalTopicIt.violations)}`);

    // Multi-step maneuver (Ruy Lopez Nb1-d2-f1-g3) MUST NOT false-positive!
    const ruyFen = 'r1b2rk1/1pq1bppp/p2p1n2/n1p1p3/3PP3/2P2N1P/PPB2PP1/RNBQR1K1 w - - 1 12';
    const ruyManeuver = auditBriefReply('In the classic Ruy Lopez maneuver, route your knight from b1 to g3 via d2 and f1.', {
        fen: ruyFen,
        playerColor: 'w'
    });
    assert.equal(ruyManeuver.ok, true, `Unexpected violation: ${JSON.stringify(ruyManeuver.violations)}`);
});

test('v5 auditBriefReply: (4) ct_04, ct_10, ec_07 FALSE_PIN_CLAIM catches phantom pins & wrong piece behind pin with zero false positives', () => {
    // 4a. ct_04: White Kb1, Qe2, Pe3; Black Re8 -> e3 is pinned to Qe2, NOT to White's king on b1!
    const ct04Fen = '4r1k1/ppp2ppp/2n5/3p4/3P4/4P3/PPP1QPPP/1K1R4 b - - 0 15';
    const wrongBehind = auditBriefReply("White's pawn on e3 is pinned to White's king.", {
        fen: ct04Fen,
        playerColor: 'b'
    });
    assert.equal(wrongBehind.ok, false);
    assert.ok(wrongBehind.violations.some(v => v.code === 'FALSE_PIN_CLAIM'));
    assert.match(wrongBehind.correction, /e3 is pinned to the queen on e2, NOT the king/i);

    const bareWrongBehind = auditBriefReply('e3 is pinned to White\'s king right now.', {
        fen: ct04Fen,
        playerColor: 'b'
    });
    assert.equal(bareWrongBehind.ok, false);
    assert.ok(bareWrongBehind.violations.some(v => v.code === 'FALSE_PIN_CLAIM'));

    // True relative pin claim PASSES!
    const trueRelPin = auditBriefReply("White's pawn on e3 is pinned to White's queen on e2.", {
        fen: ct04Fen,
        playerColor: 'b'
    });
    assert.equal(trueRelPin.ok, true, `Unexpected violation: ${JSON.stringify(trueRelPin.violations)}`);

    // 4b. ct_10: "c6 knight is pinned" when c6 is NOT pinned at all!
    const ct10Fen = 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b - - 0 6';
    const phantomC6 = auditBriefReply('Your c6 knight is pinned, so it cannot move freely.', {
        fen: ct10Fen,
        playerColor: 'b'
    });
    assert.equal(phantomC6.ok, false);
    assert.ok(phantomC6.violations.some(v => v.code === 'FALSE_PIN_CLAIM'));

    // Negated pin PASSES!
    const negatedC6 = auditBriefReply('Your c6 knight is not pinned anymore.', {
        fen: ct10Fen,
        playerColor: 'b'
    });
    assert.equal(negatedC6.ok, true, `Unexpected violation: ${JSON.stringify(negatedC6.violations)}`);

    // 4c. ec_07: "pin threat against Rc1" when NO pin or 1-ply pin threat exists against c1!
    const phantomRc1Threat = auditBriefReply('Watch out for a pin threat against Rc1 on the next move.', {
        fen: BA8_G2_FEN,
        playerColor: 'w'
    });
    assert.equal(phantomRc1Threat.ok, false);
    assert.ok(phantomRc1Threat.violations.some(v => v.code === 'FALSE_PIN_CLAIM'));

    // Real 1-ply pin threat (Black has d6 open so Bc8 can play Bg4 pinning Nf3 to Qd1!) PASSES!
    const realPinThreatFen = 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 5';
    const validPinThreat = auditBriefReply('Watch out for a pin threat against your knight on f3.', {
        fen: realPinThreatFen,
        playerColor: 'w'
    });
    assert.equal(validPinThreat.ok, true, `Unexpected violation: ${JSON.stringify(validPinThreat.violations)}`);
});

test('v5 auditBriefReply: (5) ct_07 moving-piece origin, (6) ct_03 & af_01 universal attack geometry, and (7) af_08 corner-square sanity', () => {
    // 5. ct_07: "your knight on f3 delivers checkmate with Nd5#" (f3 -> d5 has dx=2, dy=2 -> IMPOSSIBLE!)
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const legalsFen = legals.fen();

    const wrongOrigin = auditBriefReply('Your knight on f3 delivers checkmate with Nd5#.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { isTacticalSacrifice: true } }
    });
    assert.equal(wrongOrigin.ok, false);
    assert.ok(wrongOrigin.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True origin (knight on c3 -> Nd5#) PASSES!
    const trueOrigin = auditBriefReply('Your knight on c3 delivers checkmate with Nd5#.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { isTacticalSacrifice: true } }
    });
    assert.equal(trueOrigin.ok, true, `Unexpected violation: ${JSON.stringify(trueOrigin.violations)}`);

    // Mentioning f3 knight doing something else before c3 plays Nd5# PASSES!
    const twoKnightsSentence = auditBriefReply('After your knight on f3 captures on e5, Nd5# is checkmate.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { isTacticalSacrifice: true } }
    });
    assert.equal(twoKnightsSentence.ok, true, `Unexpected violation: ${JSON.stringify(twoKnightsSentence.violations)}`);

    // 6. Universal square-to-square attack geometry (even on hypothetical destination squares!)
    // ct_03: "a knight on b5 attacks the queen on b2" (dx=0, dy=3 -> IMPOSSIBLE!)
    const ct03Lie = auditBriefReply('A knight on b5 attacks the queen on b2.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.equal(ct03Lie.ok, false);
    assert.ok(ct03Lie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    const ct03BareLie = auditBriefReply('Knight on b5 attacks the queen on b2.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.equal(ct03BareLie.ok, false);
    assert.ok(ct03BareLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // af_01: "from f8 it attacks g2" & "Nf8 can attack g2" (dx=1, dy=6 -> IMPOSSIBLE!)
    const af01FromLie = auditBriefReply('Reroute to f8 — from f8 it attacks g2.', {
        fen: BA8_G2_FEN,
        playerColor: 'b',
        brief: { activeTopic: 'your knight on d7' }
    });
    assert.equal(af01FromLie.ok, false);
    assert.ok(af01FromLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    const af01ModalLie = auditBriefReply('Nf8 can attack g2 while activating your piece.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(af01ModalLie.ok, false);
    assert.ok(af01ModalLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // Valid hypothetical knight geometry PASSES!
    const validKnightGeo = auditBriefReply('A knight on d5 attacks c7 and e7 at once.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.equal(validKnightGeo.ok, true, `Unexpected violation: ${JSON.stringify(validKnightGeo.violations)}`);

    // 7. af_08: Corner-square sanity ("queen on g4 is locked into the corner")
    const af08Fen = 'r4rk1/pp2ppbp/2np1np1/8/2B3Q1/2N1BN2/PPP2PPP/R4RK1 w - - 0 12';
    const falseCorner = auditBriefReply('Your queen on g4 is locked into the corner right now.', {
        fen: af08Fen,
        playerColor: 'w'
    });
    assert.equal(falseCorner.ok, false);
    assert.ok(falseCorner.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True corner square (a8) & negated g4 corner PASS!
    const trueCorner = auditBriefReply('Your bishop on a8 is trapped in the corner right now.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(trueCorner.ok, true, `Unexpected violation: ${JSON.stringify(trueCorner.violations)}`);
    const negatedCorner = auditBriefReply('Your queen on g4 is not trapped in the corner.', {
        fen: af08Fen,
        playerColor: 'w'
    });
    assert.equal(negatedCorner.ok, true, `Unexpected violation: ${JSON.stringify(negatedCorner.violations)}`);
});

test('v5 buildCoachingBrief wires causal.enemyRelativePins & preserves pin hints in hint-first mode + auditBriefReply stays < 2.5 ms avg', () => {
    const ct04Fen = '4r1k1/ppp2ppp/2n5/3p4/3P4/4P3/PPP1QPPP/1K1R4 b - - 0 15';

    // 1. Raw enemyRelativePins object wired into CAUSAL_TRUTH in hint-first mode without spoiling Nxd4!
    const rh05Brief = buildCoachingBrief({
        fen: ct04Fen,
        playerColor: 'b',
        question: 'Give me a hint on the tactical theme here.',
        revealPolicy: 'hint',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'c6d4', san: 'Nxd4' },
            enemyRelativePins: [{
                pinned: 'e3',
                pinner: 'e8',
                behind: 'e2',
                pinnedType: 'p',
                pinnerType: 'r',
                behindType: 'q',
                isAbsolute: false
            }]
        }
    });
    assert.ok(rh05Brief.causalFacts.some(f => /\be3\b/i.test(f) && /\be2\b/i.test(f) && /\bpins?\b/i.test(f)),
        `Expected verified e3->Qe2 pin fact in causalFacts, got: ${JSON.stringify(rh05Brief.causalFacts)}`);
    assert.doesNotMatch(rh05Brief.briefText, /\bNxd4\b/, 'Hint-first mode must not spoil Nxd4');

    // 2. Pin summary mentioning bestMoveSan is redacted cleanly by sanitizeHintFact without dropping the pin concept!
    const rh05SummaryBrief = buildCoachingBrief({
        fen: ct04Fen,
        playerColor: 'b',
        question: 'What tactical motif should I look for?',
        revealPolicy: 'hint',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'c6d4', san: 'Nxd4' },
            enemyRelativePins: [{
                pinned: 'e3',
                summary: "Your rook on e8 pins White's pawn on e3 to White's queen on e2, so Nxd4 wins a free pawn."
            }]
        }
    });
    assert.ok(rh05SummaryBrief.causalFacts.some(f => /\be3\b/i.test(f) && /\bpins?\b/i.test(f)),
        `Expected redacted pin concept hint to remain intact, got: ${JSON.stringify(rh05SummaryBrief.causalFacts)}`);
    assert.doesNotMatch(rh05SummaryBrief.briefText, /\bNxd4\b/, 'Hint-first mode must strip Nxd4 while keeping the pin hint');

    // 3. Latency check: auditBriefReply must average well below 2.5 ms across mixed clean & violating replies!
    const samples = [
        ['Your knight on d7 is passive right now—rerouting via b6 or f8 gives it better activity.', BA8_G2_FEN, 'b'],
        ['Your bishop on a8 eyes g2 along the long diagonal.', BA8_G2_FEN, 'b'],
        ['Bring your c-file rook into the attack.', OPENING_FEN, 'w'],
        ['If you push e5, you open the center.', OPENING_FEN, 'w'],
        ["White's pawn on e3 is pinned to White's queen on e2.", ct04Fen, 'b'],
        ['A knight on b5 attacks the queen on b2.', OPENING_FEN, 'w'],
        ['Your queen on g4 is not trapped in the corner.', OPENING_FEN, 'w'],
        ['Play a4 to clamp down on their queenside.', OPENING_FEN, 'w']
    ];
    // Warm up JIT
    for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });

    const iterations = 10;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
        for (const [txt, f, col] of samples) {
            auditBriefReply(txt, { fen: f, playerColor: col });
        }
    }
    const avgMs = (performance.now() - t0) / (iterations * samples.length);
    assert.ok(avgMs < 2.5, `Expected auditBriefReply avg < 2.5 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// 8. v6 Grounded-Sentence Audit Gate & Post-Game Debrief Tests
// ============================================================================

test('v6 auditBriefReply: (1) zero false positive on ct_04 Qxe3 post-move "queen on e3" while still catching real phantom squares', () => {
    // Black queen on h3 can play Qxe3 (e3 has White pawn, f2 has White pawn -> fxe3)
    const ct04Qxe3Fen = '4r1k1/ppp2ppp/2n5/3p4/3P4/4P2q/PPP1QPPP/R4RK1 b - - 0 15';

    // 1a. Same-sentence Qxe3 mention + "your queen on e3" -> MUST NOT fire PHANTOM_PIECE_ON_SQUARE or HALLUCINATED_PIECE_SQUARE!
    const sameSent = auditBriefReply("Qxe3 doesn't work — your queen on e3 gets taken by fxe3.", {
        fen: ct04Qxe3Fen,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Qxe3', askedUci: 'h3e3', verdict: 'blunder' } }
    });
    assert.equal(sameSent.ok, true, `Expected zero false positive on Qxe3 post-move square, got: ${JSON.stringify(sameSent.violations)}`);

    // 1b. Previous-sentence Qxe3 mention -> next sentence says "Your queen on e3 gets taken by fxe3." -> MUST PASS!
    const prevSent = auditBriefReply('Avoid Qxe3 here. Your queen on e3 gets taken by fxe3 right away.', {
        fen: ct04Qxe3Fen,
        playerColor: 'b'
    });
    assert.equal(prevSent.ok, true, `Expected zero false positive across sentences for Qxe3, got: ${JSON.stringify(prevSent.violations)}`);

    // 1c. askedUci alone (even without repeating Qxe3) -> MUST PASS!
    const askedUciOnly = auditBriefReply('Your queen on e3 gets captured right back by fxe3.', {
        fen: ct04Qxe3Fen,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Qxe3', askedUci: 'h3e3', verdict: 'blunder' } }
    });
    assert.equal(askedUciOnly.ok, true, `Expected zero false positive when askedUci ends on e3, got: ${JSON.stringify(askedUciOnly.violations)}`);

    // 1d. Real hallucinated piece on unrelated square ("White's king on b1" when White's king is on g1) -> STILL CAUGHT!
    const realHalluc = auditBriefReply("White's king on b1 is exposed after Qxe3.", {
        fen: ct04Qxe3Fen,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Qxe3', askedUci: 'h3e3', verdict: 'blunder' } }
    });
    assert.equal(realHalluc.ok, false);
    assert.ok(
        realHalluc.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE' || v.code === 'HALLUCINATED_PIECE_SQUARE'),
        `Expected real hallucination on b1 to still be caught: ${JSON.stringify(realHalluc.violations)}`
    );
});

test('v6 auditBriefReply: (2) ct_07 false negation "bishop on g4 is not attacking it" & (3) relative-clause move-attack lies (ct_03 Nb5, ec_03 Qd3)', () => {
    // 2. ct_07 Legal's Mate: Bg4 DOES attack Nf3!
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const legalsFen = legals.fen();

    const falseNegIt = auditBriefReply('Nxe5 works because the black bishop on g4 is not attacking it.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { askedSan: 'Nxe5', askedUci: 'f3e5', isTacticalSacrifice: true } }
    });
    assert.equal(falseNegIt.ok, false);
    assert.ok(falseNegIt.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));
    assert.match(falseNegIt.correction, /bishop on g4 DOES attack f3/i);

    const falseNegExplicit = auditBriefReply("Black's bishop on g4 isn't attacking your knight on f3 right now.", {
        fen: legalsFen,
        playerColor: 'w'
    });
    assert.equal(falseNegExplicit.ok, false);
    assert.ok(falseNegExplicit.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True negations MUST PASS cleanly!
    const trueNegE5 = auditBriefReply('The bishop on g4 is not attacking e5.', {
        fen: legalsFen,
        playerColor: 'w'
    });
    assert.equal(trueNegE5.ok, true, `Unexpected violation on true negation: ${JSON.stringify(trueNegE5.violations)}`);
    const trueNegAfter = auditBriefReply('After Nxe5, the bishop on g4 is not attacking it.', {
        fen: legalsFen,
        playerColor: 'w',
        causal: { counterfactual: { askedSan: 'Nxe5', askedUci: 'f3e5', isTacticalSacrifice: true } }
    });
    assert.equal(trueNegAfter.ok, true, `Unexpected violation on post-move negation: ${JSON.stringify(trueNegAfter.violations)}`);

    // 3a. ct_03 relative-clause move-attack lie: "White responds with Nb5, which attacks your queen" (Nb5 does NOT hit Qb2!)
    const ct03Fen = 'r1b1k2r/pp1nbppp/1q2p3/2ppP3/3P4/2NB1N2/PP3PPP/R1BQK2R b KQkq - 0 9';
    const ct03RelLie = auditBriefReply('After Qxb2, White responds with Nb5, which attacks your queen.', {
        fen: ct03Fen,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Qxb2', askedUci: 'b6b2', verdict: 'blunder' } }
    });
    assert.equal(ct03RelLie.ok, false);
    assert.ok(ct03RelLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for "Nb5, which attacks your queen", got: ${JSON.stringify(ct03RelLie.violations)}`);

    // 3b. ec_03 relative-clause move-attack lie: "White can immediately play Qd3, which attacks your rook on e8"
    const ec03Fen = '4r1k1/ppp2ppp/2n5/3p4/3P4/4P3/PPP1QPPP/1K1R4 w - - 0 15';
    const ec03RelLie = auditBriefReply('White can immediately play Qd3, which attacks your rook on e8.', {
        fen: ec03Fen,
        playerColor: 'b'
    });
    assert.equal(ec03RelLie.ok, false);
    assert.ok(ec03RelLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for "Qd3, which attacks your rook on e8", got: ${JSON.stringify(ec03RelLie.violations)}`);

    // True relative-clause attack PASSES cleanly!
    const forkFen = 'r1b1k2r/ppp2ppp/2n2q2/1N1pp3/1bB1P3/5N2/PPPP1PPP/R1BQK2R w KQkq - 2 6';
    const trueRelFork = auditBriefReply('Play Nxc7+, which forks their king and rook.', {
        fen: forkFen,
        playerColor: 'w'
    });
    assert.equal(trueRelFork.ok, true, `Unexpected violation on true relative fork: ${JSON.stringify(trueRelFork.violations)}`);
});

test('v6 auditBriefReply: (4) rh_02 "clear path for her to go to d5", (5) af_08 false isolated f-pawn, (6) ec_06 knight starting square (g1)', () => {
    // 4. rh_02: "Your queen is on b6, and there's a clear path for her to go to d5" (geometrically impossible + blocked by d5 pawn!)
    const rh02Fen = 'r4rk1/pp2bppp/1q2pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 2 12';
    const rh02PathLie = auditBriefReply("Your queen is on b6, and there's a clear path for her to go to d5.", {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(rh02PathLie.ok, false);
    assert.ok(rh02PathLie.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for clear path Qb6->d5, got: ${JSON.stringify(rh02PathLie.violations)}`);

    const rh02GoToLie = auditBriefReply('Your queen is on b6 and can slide to d5 right away.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(rh02GoToLie.ok, false);
    assert.ok(rh02GoToLie.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // Legal queen path (Qb6 -> c7 or b5) & negated path MUST PASS!
    const rh02LegalPath = auditBriefReply("Your queen is on b6, and there's a clear path for her to go to c7.", {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(rh02LegalPath.ok, true, `Unexpected violation on legal Qb6->c7 path: ${JSON.stringify(rh02LegalPath.violations)}`);
    const rh02NegPath = auditBriefReply('Your queen is on b6, and there is no clear path for her to go to d5.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(rh02NegPath.ok, true, `Unexpected violation on negated path: ${JSON.stringify(rh02NegPath.violations)}`);

    // 5. af_08: "The f-pawn is isolated" when Black has e6, f7, g7 and White has e4, f2, g2!
    const af08Fen = 'r4rk1/pp3ppp/2n1pn2/3p4/3PP3/2N2N2/PP3PPP/R2Q1RK1 b - - 0 12';
    const falseIsoThe = auditBriefReply('The f-pawn is isolated and hard to defend.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(falseIsoThe.ok, false);
    assert.ok(falseIsoThe.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));
    assert.match(falseIsoThe.correction, /NOT isolated/i);

    const falseIsoYour = auditBriefReply('Your f-pawn on f7 is isolated right now.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(falseIsoYour.ok, false);
    assert.ok(falseIsoYour.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    // True IQP (White has d4 with NO c/e pawns) & negated isolated claim MUST PASS!
    const iqpFen = 'r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const trueIqp = auditBriefReply('Your d-pawn is isolated, so use its open files for piece activity.', {
        fen: iqpFen,
        playerColor: 'w'
    });
    assert.equal(trueIqp.ok, true, `Unexpected violation on true IQP: ${JSON.stringify(trueIqp.violations)}`);
    const negatedIso = auditBriefReply('The f-pawn is not isolated because your e- and g-pawns support it.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(negatedIso.ok, true, `Unexpected violation on negated isolated claim: ${JSON.stringify(negatedIso.violations)}`);

    // 6. ec_06: "removing your knight's best square (g1)" -> PHANTOM_STRUCTURE_CLAIM!
    const ec06Fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5P2/PPPP2PP/RNBQKBNR b KQkq - 0 2';
    const homeBestSq = auditBriefReply("Pushing f3 hurts by removing your knight's best square (g1).", {
        fen: ec06Fen,
        playerColor: 'w'
    });
    assert.equal(homeBestSq.ok, false);
    assert.ok(homeBestSq.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));
    assert.match(homeBestSq.correction, /STARTING square.*NOT its best development square/i);

    const correctBestSq = auditBriefReply("Pushing f3 takes away your knight's best square (f3).", {
        fen: ec06Fen,
        playerColor: 'w'
    });
    assert.equal(correctBestSq.ok, true, `Unexpected violation on true f3 development square: ${JSON.stringify(correctBestSq.violations)}`);
});

test('v6 secondTurnDepth promotion, grounded bestMove.reason, and buildDebriefBrief / realizeDebrief', () => {
    // 1. secondTurnDepth promoted on followUpDepth >= 2 AND turnIndex >= 1
    const depthCausal = {
        counterfactual: {
            askedSan: 'Bxg2',
            askedUci: 'a8g2',
            verdict: 'blunder',
            comparisonSummary: 'Bxg2 is a blunder: White plays Kxg2, winning your bishop.',
            secondTurnDepth: 'After Kxg2, your rook on g8 has no check on the g-file and White marches the king safely to f3.',
            bestAlternativeSan: 'f5'
        },
        bestMove: {
            uci: 'f7f5',
            san: 'f5',
            reason: 'supports your g4 pawn and opens kingside counterplay'
        },
        verifiedFacts: [
            'Bxg2 is a blunder: White plays Kxg2, winning your bishop.',
            'Best continuation for Black is f5.',
            'Better: f5'
        ]
    };
    const depthBrief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'why does it fail?',
        steering: { topic: { intent: 'why_followup' }, followUpDepth: 2 },
        causal: depthCausal
    });
    assert.match(depthBrief.briefText, /Go ONE layer deeper than your previous reply — include the concrete continuation\/escape from CAUSAL_TRUTH/i);
    assert.ok(depthBrief.causalFacts.some(f => /rook on g8 has no check/i.test(f)),
        `Expected secondTurnDepth promoted into CAUSAL_TRUTH, got: ${JSON.stringify(depthBrief.causalFacts)}`);
    const depthReply = realizeCoachingBrief(depthBrief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'why does it fail?' });
    assert.match(depthReply, /rook on g8 has no check/i);

    // 2. bestMove.reason rendered alongside bestMove.san (never a bare "Better: f5"!)
    const directReasonBrief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'Just tell me the best move.',
        revealPolicy: 'direct',
        causal: {
            verdict: 'neutral',
            bestMove: {
                uci: 'f7f5',
                san: 'f5',
                reason: 'supports your g4 pawn and activates kingside counterplay'
            },
            verifiedFacts: ['Better: f5']
        }
    });
    assert.match(directReasonBrief.briefText, /f5 — supports your g4 pawn/i);
    const directReasonReply = realizeCoachingBrief(directReasonBrief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'Just tell me the best move.' });
    assert.match(directReasonReply, /Play f5 — supports your g4 pawn/i);

    // 3. buildDebriefBrief & realizeDebrief: warm 3-part coaching summary (GameArc + PlayerPatterns + checkmate result)
    const arc = new GameArcTracker({ playerColor: 'w' });
    const g = new Chess();
    const gameMoves = [
        ['e4', 20], ['e5', 15], ['Nf3', 25], ['Nc6', 20],
        ['Bc4', 25], ['Bc5', 20], ['O-O', 30], ['Nf6', 25],
        ['d3', 20], ['d6', 20], ['g4', -40], ['Bxg4', -260]
    ];
    let prev = 0;
    for (const [san, cp] of gameMoves) {
        const bf = g.fen();
        const mv = g.move(san);
        arc.recordPly({
            beforeFen: bf,
            fen: g.fen(),
            san: mv.san,
            uci: mv.from + mv.to,
            evalCp: cp,
            prevEvalCp: prev,
            deltaCp: cp - prev,
            label: cp - prev <= -180 ? 'blunder' : ''
        });
        prev = cp;
    }
    const debrief = arc.buildGameDebrief('w');
    const mockPatterns = {
        data: { counts: { 'loose-pieces': { count: 4, games: 3, lastGame: 3 } } }
    };

    const debriefText = realizeDebrief(debrief, mockPatterns, {
        result: { over: true, winner: 'b', reason: 'checkmate' },
        playerColor: 'w'
    });
    assert.match(debriefText, /checkmate/i);
    assert.match(debriefText, /g4|Bxg4/i);
    assert.match(debriefText, /next game/i);
    assert.doesNotMatch(debriefText, /[+-]?\d+\s*cp\b/i);

    const debriefBrief = buildDebriefBrief({
        debrief,
        patterns: mockPatterns,
        playerColor: 'w',
        studentEloBand: '600-1000',
        result: { over: true, winner: 'b', reason: 'checkmate' },
        question: 'How did I play?'
    });
    assert.equal(debriefBrief.isDebrief, true);
    assert.equal(debriefBrief.valueGate.speak, true);
    assert.match(debriefBrief.briefText, /^GAME_RESULT:/m);
    assert.match(debriefBrief.briefText, /^CAUSAL_TRUTH:/m);
    assert.ok(debriefBrief.estimatedTokens <= 350);
    assert.equal(realizeCoachingBrief(debriefBrief), debriefBrief.realizedFallback);

    // auditBriefReply passes debrief replies cleanly without false-flagging historical turning-point moves!
    const debriefAudit = auditBriefReply(debriefText, {
        fen: g.fen(),
        playerColor: 'w',
        brief: debriefBrief
    });
    assert.equal(debriefAudit.ok, true, `Expected debrief reply to pass audit cleanly: ${JSON.stringify(debriefAudit.violations)}`);

    // 4. v6 Latency check across ALL v5+v6 patterns (< 2.5 ms avg)
    const v6Samples = [
        ["Qxe3 doesn't work — your queen on e3 gets taken by fxe3.", '4r1k1/ppp2ppp/2n5/3p4/3P4/4P2q/PPP1QPPP/R4RK1 b - - 0 15', 'b'],
        ['Nxe5 works because the black bishop on g4 is not attacking it.', 'r2qk1nr/ppp2ppp/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5', 'w'],
        ['White responds with Nb5, which attacks your queen.', 'r1b1k2r/pp1nbppp/1q2p3/2ppP3/3P4/2NB1N2/PP3PPP/R1BQK2R b KQkq - 0 9', 'b'],
        ['White can immediately play Qd3, which attacks your rook on e8.', '4r1k1/ppp2ppp/2n5/3p4/3P4/4P3/PPP1QPPP/1K1R4 w - - 0 15', 'b'],
        ["Your queen is on b6, and there's a clear path for her to go to d5.", 'r4rk1/pp2bppp/1q2pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 2 12', 'b'],
        ['The f-pawn is isolated and hard to defend.', 'r4rk1/pp3ppp/2n1pn2/3p4/3PP3/2N2N2/PP3PPP/R2Q1RK1 b - - 0 12', 'b'],
        ["Pushing f3 hurts by removing your knight's best square (g1).", 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5P2/PPPP2PP/RNBQKBNR b KQkq - 0 2', 'w'],
        ['Your knight on d7 is passive right now—rerouting via b6 or f8 gives it better activity.', BA8_G2_FEN, 'b']
    ];
    for (const [txt, f, col] of v6Samples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
        for (const [txt, f, col] of v6Samples) {
            auditBriefReply(txt, { fen: f, playerColor: col });
        }
    }
    const v6AvgMs = (performance.now() - t0) / (10 * v6Samples.length);
    assert.ok(v6AvgMs < 2.5, `Expected v6 auditBriefReply avg < 2.5 ms, got ${v6AvgMs.toFixed(3)} ms`);
});

// ============================================================================
// 9. v7 Generalization Brief, Anti-Self-Attack Gate & Unseen Evaluator Tests
// ============================================================================

test('v7 auditBriefReply: (1) SELF_ATTACK_ABSURDITY (rh_02) & (2) "White plays Qe2+" ILLEGAL_RECOMMENDED_MOVE (ct_08)', () => {
    // 1. rh_02 self-attack absurdity: friendly piece can NEVER pressure/attack/pin friendly piece!
    const rh02Fen = 'r4rk1/pp2bppp/1q2pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 2 12';
    const selfPassive = auditBriefReply('Your queen on b6 is currently under pressure from your knight on e7.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(selfPassive.ok, false);
    assert.ok(selfPassive.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for self-attack absurdity, got: ${JSON.stringify(selfPassive.violations)}`);

    const selfSymmetric = auditBriefReply('Their bishop on d3 is pinned by their rook on f1.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(selfSymmetric.ok, false);
    assert.ok(selfSymmetric.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // Valid defense phrasing & enemy attack phrasing MUST PASS!
    const validDefense = auditBriefReply('Your queen on b6 is defended by your pawn on a7.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(validDefense.ok, true, `Unexpected violation on friendly defense: ${JSON.stringify(validDefense.violations)}`);

    const validEnemyPressure = auditBriefReply('Your queen on b6 is under pressure from their bishop on d3.', {
        fen: rh02Fen,
        playerColor: 'b'
    });
    assert.equal(validEnemyPressure.violations.some(v => /Self-attack absurdity/i.test(v.detail)), false);

    // 2. ct_08 Petrov trap: White's queen is ALREADY on e2!
    const petrov = new Chess();
    let petrovBefore = '';
    for (const m of ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2']) {
        petrovBefore = petrov.fen();
        petrov.move(m);
    }
    const petrovFen = petrov.fen();

    // Must catch "White plays Qe2+" even when beforeFen is before 4.Qe2 AND even in a blunder-warning sentence!
    const qe2Illegal = auditBriefReply("Nf6 doesn't work here because White plays Qe2+, winning your queen.", {
        fen: petrovFen,
        beforeFen: petrovBefore,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Nf6', askedUci: 'e4f6', verdict: 'blunder' } }
    });
    assert.equal(qe2Illegal.ok, false);
    assert.ok(qe2Illegal.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for "White plays Qe2+", got: ${JSON.stringify(qe2Illegal.violations)}`);

    // Legal post-Nf6 reply "White plays Nc6+" MUST PASS!
    const nc6Legal = auditBriefReply("Nf6 doesn't work because White plays Nc6+, winning your queen.", {
        fen: petrovFen,
        beforeFen: petrovBefore,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Nf6', askedUci: 'e4f6', verdict: 'blunder' } }
    });
    assert.equal(nc6Legal.ok, true, `Unexpected violation on legal post-Nf6 Nc6+: ${JSON.stringify(nc6Legal.violations)}`);
});

test('v7 Opponent-move POV in evaluateCoachingValue, buildCoachingBrief, realizeCoachingBrief, & auditBriefReply', () => {
    // 1. Quiet opponent move -> evaluateCoachingValue stays SILENT!
    const quietOpp = evaluateCoachingValue({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { san: 'Nc6', color: 'b', piece: 'n', from: 'b8', to: 'c6' },
        causal: { playedBy: 'opponent', verdict: 'solid', deltaCp: -10, nullMoveThreat: { isRealThreat: false, gainCp: 20 } },
        emotionalState: { state: 'clutch_comeback' },
        gameArc: { phaseTransition: { from: 'opening', to: 'middlegame', summary: 'Entered middlegame.' } }
    });
    assert.equal(quietOpp.speak, false, 'Quiet opponent moves without real threat or blunder must stay SILENT');

    // 2. Opponent blunder (verdict='opponent_blunder' or deltaCp >= +200) -> hint-first opening, ZERO "Nice find" or "Your <move>"!
    const oppBlunderBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        revealPolicy: 'hint',
        playedMove: { san: 'd6', color: 'b', piece: 'p', from: 'd7', to: 'd6' },
        causal: { playedBy: 'opponent', verdict: 'opponent_blunder', deltaCp: 320 },
        emotionalState: { state: 'clutch_comeback', tone: 'understated-respect', verbosityCapWords: 32, allowQuestions: false }
    });
    assert.equal(oppBlunderBrief.valueGate.speak, true);
    assert.equal(oppBlunderBrief.isOpponentMove, true);
    const oppBlunderReply = realizeCoachingBrief(oppBlunderBrief, { fen: OPENING_FEN, playerColor: 'w' });
    assert.match(oppBlunderReply, /slipped up|looks loose|left something hanging|gave you an opening/i);
    assert.doesNotMatch(oppBlunderReply, /[—·]/);
    assert.doesNotMatch(oppBlunderReply, /\bNice find\b|\bYour d6\b/i);

    // 3. Opponent creates a real mate threat (...Qc6 threatening Qg2#) -> MUST SPEAK with crisp warning!
    const mateThreatFen = '2r3k1/pb3pp1/2q4p/8/8/2N3P1/PPP1QP1P/3R2K1 w - - 1 23';
    const oppThreatBrief = buildCoachingBrief({
        fen: mateThreatFen,
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { san: 'Qc6', color: 'b', piece: 'q', from: 'd7', to: 'c6' },
        causal: {
            playedBy: 'opponent',
            verdict: 'strong',
            deltaCp: 0,
            nullMoveThreat: { isRealThreat: true, mateIn: 1, gainCp: 900, summary: 'Black plays Qg2#, delivering checkmate.' }
        }
    });
    assert.equal(oppThreatBrief.valueGate.speak, true);
    const oppThreatReply = realizeCoachingBrief(oppThreatBrief, { fen: mateThreatFen, playerColor: 'w' });
    assert.match(oppThreatReply, /^Watch out, their last move threatens/i);
    assert.doesNotMatch(oppThreatReply, /[—·]/);
    assert.doesNotMatch(oppThreatReply, /\bNice find\b|\bYour Qc6\b/i);

    // 4. auditBriefReply flags opponent praise / wrong POV on automatic opponent moves!
    const badPovAudit = auditBriefReply('Nice find—your d6 keeps you right in the game.', {
        fen: OPENING_FEN,
        playerColor: 'w',
        brief: oppBlunderBrief
    });
    assert.equal(badPovAudit.ok, false);
    assert.ok(badPovAudit.violations.some(v => v.code === 'OPPONENT_MOVE_POV_ERROR'));
});

test('v7 Auto-routing game-review / debrief queries inside buildCoachingBrief & realizeCoachingBrief', () => {
    assert.equal(isGameReviewQuestion('review my game — what was my biggest mistake?'), true);
    assert.equal(isGameReviewQuestion('How did I play overall?'), true);
    assert.equal(isGameReviewQuestion('Give me a debrief'), true);
    assert.equal(isGameReviewQuestion('What should I practice?'), true);
    assert.equal(isGameReviewQuestion('how did my position collapse so fast?'), false);

    const arc = new GameArcTracker({ playerColor: 'w' });
    const g = new Chess();
    const moves = [
        ['e4', 20], ['e5', 15], ['Nf3', 25], ['Nc6', 20],
        ['Bc4', 25], ['Bc5', 20], ['O-O', 30], ['Nf6', 25],
        ['d3', 20], ['d6', 20], ['g4', -220], ['Bxg4', -260]
    ];
    let prev = 0;
    for (const [san, cp] of moves) {
        const bf = g.fen();
        const mv = g.move(san);
        arc.recordPly({
            beforeFen: bf,
            fen: g.fen(),
            san: mv.san,
            uci: mv.from + mv.to,
            evalCp: cp,
            prevEvalCp: prev,
            deltaCp: cp - prev,
            label: cp - prev <= -180 ? 'blunder' : ''
        });
        prev = cp;
    }

    // Works even when buildCoachingBrief is called directly with raw GameArcTracker OR plain snapshot!
    const autoDebriefFromTracker = buildCoachingBrief({
        fen: g.fen(),
        playerColor: 'w',
        question: 'review my game — what was my biggest mistake?',
        isAutomatic: false,
        gameArc: arc
    });
    assert.equal(autoDebriefFromTracker.isDebrief, true);
    const realized = realizeCoachingBrief(autoDebriefFromTracker, { fen: g.fen(), playerColor: 'w' });
    assert.match(realized, /turning point/i);
    assert.match(realized, /g4/i);
    assert.match(realized, /habit|practice/i);

    // Also works with a plain snapshot (no .debrief and no .buildGameDebrief method)
    const plainSnap = arc.snapshot();
    const autoDebriefFromSnap = buildCoachingBrief({
        fen: g.fen(),
        playerColor: 'w',
        question: 'How did I play and what should I practice?',
        isAutomatic: false,
        gameArc: plainSnap,
        recurringHabit: 'keep your king shield intact'
    });
    assert.equal(autoDebriefFromSnap.isDebrief, true);
    const snapReply = realizeCoachingBrief(autoDebriefFromSnap, { fen: g.fen(), playerColor: 'w' });
    assert.match(snapReply, /g4/i);
    assert.match(snapReply, /habit|practice/i);
});

test('v7 Strategic pivots (endgame_transition, weak_squares, rook_lift, kingside_attack, d-file vs queenside), ct_03 Tier-3 fallback, & CROSS_TURN_VERBATIM_REPEAT', () => {
    // 1. weak_squares (Sveshnikov / Boleslavsky d5 hole + backward d6 pawn)
    const svesh = new Chess();
    for (const m of ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'e5', 'Nb5', 'd6', 'N1c3', 'a6', 'Na3', 'Be6', 'Nc4', 'Rb8', 'Be3', 'b5', 'Nd2', 'Nf6', 'Bg5', 'Be7', 'Be2', 'O-O', 'O-O', 'h6']) svesh.move(m);
    const sveshFen = svesh.fen();
    const weakQ = 'Okay cool, leaving the bishop aside — what are their weakest squares I can target?';
    const weakBrief = buildCoachingBrief({ fen: sveshFen, playerColor: 'w', question: weakQ, isAutomatic: false });
    const weakReply = realizeCoachingBrief(weakBrief, { fen: sveshFen, playerColor: 'w', question: weakQ });
    assert.match(weakReply, /\bd5\b/i, `Expected weak_squares pivot to identify d5 hole: "${weakReply}"`);
    assert.match(weakReply, /\bd6\b|outpost|hole|weak/i);

    // 2. rook_lift / open-file rook plan
    const liftQ = 'Could a rook lift or open-file rook plan work for me later?';
    const liftBrief = buildCoachingBrief({ fen: sveshFen, playerColor: 'w', question: liftQ, isAutomatic: false });
    const liftReply = realizeCoachingBrief(liftBrief, { fen: sveshFen, playerColor: 'w', question: liftQ });
    assert.match(liftReply, /\brook\b/i);
    assert.match(liftReply, /\ba1\b|\bf1\b/i);
    assert.match(liftReply, /\blift\b/i);

    // 3. d-file vs queenside (af_10 T3) — must address BOTH options explicitly!
    const af10Fen = 'r2q1rk1/pp2bppp/2n1bn2/8/2p5/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 11';
    const bothQ = 'Should I fight for the d-file or advance on the queenside?';
    const bothBrief = buildCoachingBrief({ fen: af10Fen, playerColor: 'b', question: bothQ, isAutomatic: false });
    const bothReply = realizeCoachingBrief(bothBrief, { fen: af10Fen, playerColor: 'b', question: bothQ });
    assert.match(bothReply, /d-file/i, `Must explicitly address d-file: "${bothReply}"`);
    assert.match(bothReply, /queenside/i, `Must explicitly address queenside: "${bothReply}"`);

    // 4. endgame_transition (queens on -> trading into endgame)
    const kid = new Chess();
    for (const m of ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7']) kid.move(m);
    const kidFen = kid.fen();
    const egQ = 'If queens get traded and we head into an endgame, how should I think about it?';
    const egBrief = buildCoachingBrief({ fen: kidFen, playerColor: 'w', question: egQ, isAutomatic: false });
    const egReply = realizeCoachingBrief(egBrief, { fen: kidFen, playerColor: 'w', question: egQ });
    assert.match(egReply, /\bendgame\b/i);
    assert.match(egReply, /\bking\b/i);
    assert.match(egReply, /\bpawn|rook/i);

    // 5. kingside_attack / pawn storm (both same-side AND opposite-side castling!)
    const sameSideQ = 'What about a kingside pawn storm — do I need to watch out for f5 or g4?';
    const sameSideBrief = buildCoachingBrief({ fen: kidFen, playerColor: 'w', question: sameSideQ, isAutomatic: false });
    const sameSideReply = realizeCoachingBrief(sameSideBrief, { fen: kidFen, playerColor: 'w', question: sameSideQ });
    assert.match(sameSideReply, /pawn\s+storm|kingside/i);
    assert.match(sameSideReply, /f5|g4|queenside/i);

    const oppSide = new Chess();
    for (const m of ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6', 'Be3', 'e5', 'Nb3', 'Be7', 'f3', 'Be6', 'Qd2', 'O-O']) oppSide.move(m);
    const oppSideQ = 'after castling queenside what should my main attack be?';
    const oppSideBrief = buildCoachingBrief({ fen: oppSide.fen(), playerColor: 'w', question: oppSideQ, isAutomatic: false });
    const oppSideReply = realizeCoachingBrief(oppSideBrief, { fen: oppSide.fen(), playerColor: 'w', question: oppSideQ });
    assert.match(oppSideReply, /g4|h4/i);
    assert.match(oppSideReply, /pawn\s+storm|kingside/i);

    // 6. ct_03 Tier-3 fallback: followUpDepth >= 2 leads with secondTurnDepth || refutationSummary (NEVER bare "Best continuation for Black is Be7")
    const ct03Fen = 'r1b1k2r/pp1nbppp/1q2p3/2ppP3/3P4/2NB1N2/PP3PPP/R1BQK2R b KQkq - 0 9';
    const ct03Brief = buildCoachingBrief({
        fen: ct03Fen,
        playerColor: 'b',
        question: 'What happens if I take it anyway?',
        steering: { topic: { intent: 'why_followup' }, followUpDepth: 2 },
        causal: {
            counterfactual: {
                askedSan: 'Qxb2',
                askedUci: 'b6b2',
                verdict: 'blunder',
                refutationSummary: 'White plays Nb5, threatening Nc7+ to fork your king and rook.',
                comparisonSummary: 'Best continuation for Black is Be7.',
                bestAlternativeSan: 'Be7'
            },
            verifiedFacts: ['Best continuation for Black is Be7.']
        }
    });
    const ct03Reply = realizeCoachingBrief(ct03Brief, { fen: ct03Fen, playerColor: 'b', question: 'What happens if I take it anyway?' });
    assert.match(ct03Reply, /Nb5.*Nc7\+/i, `Expected ct_03 Tier-3 fallback to lead with Nb5 -> Nc7+, got: "${ct03Reply}"`);
    assert.doesNotMatch(ct03Reply, /^Best continuation for Black is Be7/i);

    // 7. CROSS_TURN_VERBATIM_REPEAT across plies (even without pivotDetected!)
    const prevReplies = [
        'Focus on activating your rook down the open c-file and keeping your king safe on the back rank.',
        'Your knight on d7 can reroute through b6 or f8 toward better central squares.'
    ];
    const repeatAudit = auditBriefReply(
        'Focus on activating your rook down the open c-file and keeping your king safe on the back rank.',
        { fen: OPENING_FEN, playerColor: 'w', previousReplies: prevReplies }
    );
    assert.equal(repeatAudit.ok, false);
    assert.ok(repeatAudit.violations.some(v => v.code === 'CROSS_TURN_VERBATIM_REPEAT'),
        `Expected CROSS_TURN_VERBATIM_REPEAT, got: ${JSON.stringify(repeatAudit.violations)}`);
    assert.match(repeatAudit.correction, /Do NOT repeat your earlier reply verbatim/i);

    const freshAudit = auditBriefReply(
        'Push your kingside pawns carefully only after castling and connecting your rooks.',
        { fen: OPENING_FEN, playerColor: 'w', previousReplies: prevReplies }
    );
    assert.equal(freshAudit.ok, true, `Unexpected violation on fresh reply: ${JSON.stringify(freshAudit.violations)}`);

    // 8. v7 Latency check (< 2.5 ms avg across all v7 audit patterns!)
    const rh02Fen = 'r4rk1/pp2bppp/1q2pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 2 12';
    const v7Samples = [
        ['Your queen on b6 is currently under pressure from your knight on e7.', rh02Fen, 'b'],
        ["Nf6 doesn't work here because White plays Qe2+, winning your queen.", 'rnbqkb1r/pppp1ppp/8/4N3/4n3/8/PPPPQPPP/RNB1KB1R b KQkq - 1 4', 'b'],
        ["Nf6 doesn't work because White plays Nc6+, winning your queen.", 'rnbqkb1r/pppp1ppp/8/4N3/4n3/8/PPPPQPPP/RNB1KB1R b KQkq - 1 4', 'b'],
        ['Their weakest square is d5, where no enemy pawn can chase your knight away.', sveshFen, 'w'],
        ['Fight for the open d-file with your rook first, then advance on the queenside.', af10Fen, 'b'],
        ['Focus on activating your rook down the open c-file and keeping your king safe on the back rank.', OPENING_FEN, 'w']
    ];
    for (const [txt, f, col] of v7Samples) auditBriefReply(txt, { fen: f, playerColor: col, previousReplies: prevReplies });
    const t0 = performance.now();
    for (let i = 0; i < 15; i++) {
        for (const [txt, f, col] of v7Samples) {
            auditBriefReply(txt, { fen: f, playerColor: col, previousReplies: prevReplies });
        }
    }
    const v7AvgMs = (performance.now() - t0) / (15 * v7Samples.length);
    assert.ok(v7AvgMs < 2.5, `Expected v7 auditBriefReply avg < 2.5 ms, got ${v7AvgMs.toFixed(3)} ms`);
});

// ============================================================================
// 10. v8 Universal Board-Truth Audit Gate & Anti-Chatter Governor Tests
// ============================================================================

test('v8 Fix 1 & 2: Curly apostrophe normalization (Black’s / White’s / isn’t) & em-dash clauseLead (Not really—your knight on e4)', () => {
    // 1a. game_beginner_650 after 19.Nxf6+ Kf8: f6 holds WHITE's knight, NOT Black's knight!
    const afterNxf6 = new Chess();
    for (const m of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6', 'Nc3', 'Nd4', 'Qg3', 'Nxc2+', 'Kd1', 'Nxa1', 'Qxe5+', 'Be7', 'Nd5', 'd6', 'Nxf6+', 'Kf8']) {
        afterNxf6.move(m);
    }
    const curlyKnight = auditBriefReply('Black\u2019s knight on f6 is a strong threat.', {
        fen: afterNxf6.fen(),
        playerColor: 'w'
    });
    assert.equal(curlyKnight.ok, false);
    assert.ok(curlyKnight.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE' || v.code === 'HALLUCINATED_PIECE_SQUARE'),
        `Expected curly-apostrophe "Black’s knight on f6" to be caught, got: ${JSON.stringify(curlyKnight.violations)}`);

    // 1b. af_01 curly apostrophe "White’s e5 pawn" when e5 holds BLACK's pawn!
    const curlyPawn = auditBriefReply('Target White\u2019s e5 pawn to open the center.', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.equal(curlyPawn.ok, false);
    assert.ok(curlyPawn.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'),
        `Expected curly-apostrophe "White’s e5 pawn" to be caught, got: ${JSON.stringify(curlyPawn.violations)}`);

    // Valid curly apostrophe ("White’s e4 pawn" when e4 IS White's pawn) MUST PASS!
    const validCurly = auditBriefReply('White\u2019s e4 pawn is well supported here.', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.equal(validCurly.ok, true, `Unexpected violation on valid curly apostrophe: ${JSON.stringify(validCurly.violations)}`);

    // 1c. Curly apostrophe on false negation ("Black’s bishop on g4 isn’t attacking your knight on f3")
    const legals = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6']) legals.move(m);
    const curlyNeg = auditBriefReply('Black\u2019s bishop on g4 isn\u2019t attacking your knight on f3.', {
        fen: legals.fen(),
        playerColor: 'w'
    });
    assert.equal(curlyNeg.ok, false);
    assert.ok(curlyNeg.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // 2. uaf_01 em-dash discourse opener: "Not really—your knight on e4 is already vulnerable." (e4 holds a White pawn!)
    const kid = new Chess();
    for (const m of ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7']) kid.move(m);
    const uaf01Reply = auditBriefReply('Not really\u2014your knight on e4 is already vulnerable.', {
        fen: kid.fen(),
        playerColor: 'w'
    });
    assert.equal(uaf01Reply.ok, false);
    assert.ok(uaf01Reply.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'),
        `Expected PHANTOM_PIECE_ON_SQUARE after em-dash "Not really—", got: ${JSON.stringify(uaf01Reply.violations)}`);

    // True inline negation without clause separator MUST PASS!
    const trueNeg = auditBriefReply("You don't have your knight on e4 here.", {
        fen: kid.fen(),
        playerColor: 'w'
    });
    assert.equal(trueNeg.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'), false);
});

test('v8 Fix 3: Universal piece-roster & legal-SAN check (uaf_06 "prepare Bf5" with NO bishop, ut_02 "via Qb8")', () => {
    // 3a. uaf_06: White has [NO BISHOPS] (only K g1, N d3), Black has B e6!
    const uaf06Fen = '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30';
    const noBishopRec = auditBriefReply('Yes, push c5 to claim central space and prepare Bf5.', {
        fen: uaf06Fen,
        playerColor: 'w'
    });
    assert.equal(noBishopRec.ok, false);
    assert.ok(noBishopRec.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for "prepare Bf5" with no White bishop, got: ${JSON.stringify(noBishopRec.violations)}`);
    assert.match(noBishopRec.correction, /NO bishop/i);

    // Valid opponent-attributed Bf5 on uaf_06 MUST PASS (Black DOES have Be6 -> f5)!
    const validOppBf5 = auditBriefReply('Push c5 to claim space, though watch out for Black playing Bf5.', {
        fen: uaf06Fen,
        playerColor: 'w'
    });
    assert.equal(validOppBf5.ok, true, `Unexpected violation on valid Black Bf5: ${JSON.stringify(validOppBf5.violations)}`);

    // Neither side has a queen (BA8_G2_FEN): bare queen SAN must be caught immediately!
    const bareNoQueen = auditBriefReply('Qd4 puts immediate pressure on their center.', {
        fen: BA8_G2_FEN,
        playerColor: 'b'
    });
    assert.equal(bareNoQueen.ok, false);
    assert.ok(bareNoQueen.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // 3b. ut_02: "Qf7 is a blunder—it leads to immediate checkmate via Qb8."
    const ut02Fen = '4r2k/qp4pp/8/6N1/8/1Q5P/PP3PP1/6K1 w - - 0 26';
    const viaQb8 = auditBriefReply('Qf7 is a blunder\u2014it leads to immediate checkmate via Qb8. Start with Nf7+.', {
        fen: ut02Fen,
        playerColor: 'w',
        causal: { counterfactual: { askedSan: 'Qf7', askedUci: 'b3f7', verdict: 'blunder' } }
    });
    assert.equal(viaQb8.ok, false);
    assert.ok(viaQb8.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for "immediate checkmate via Qb8", got: ${JSON.stringify(viaQb8.violations)}`);

    // Illegal route move via Re2 on ut_02 (Re8 cannot reach e2 because nothing blocks? Wait e2 IS reachable; use Bg5!)
    const viaIllegal = auditBriefReply('Start with Nf7+, winning via Qg5.', {
        fen: ut02Fen,
        playerColor: 'w'
    });
    assert.equal(viaIllegal.ok, false);
    assert.ok(viaIllegal.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // Valid ut_02 refutation MUST PASS!
    const validUt02 = auditBriefReply('Qf7 is a blunder because Black plays Re1+. Start with Nf7+ instead.', {
        fen: ut02Fen,
        playerColor: 'w',
        causal: { counterfactual: { askedSan: 'Qf7', askedUci: 'b3f7', verdict: 'blunder' } }
    });
    assert.equal(validUt02.ok, true, `Unexpected violation on valid ut_02 reply: ${JSON.stringify(validUt02.violations)}`);
});

test('v8 Fix 4: Capture-ray geometry check (uep_01 "take it with their bishop on c8" when Be7 is the real attacker)', () => {
    const beforeQc5 = 'r1b2rk1/pp2bppp/2n1pn2/8/3P4/3B1N2/PPQN1PPP/R4RK1 w - - 0 12';
    const b = new Chess(beforeQc5);
    b.move('Qc5');
    const afterQc5 = b.fen();

    // False capture ray: Bc8 CANNOT reach Qc5!
    const badCapRay = auditBriefReply('I see you rushed your queen there\u2014Qc5 is a blunder. Black can take it with their bishop on c8, winning the piece right away.', {
        fen: afterQc5,
        beforeFen: beforeQc5,
        playerColor: 'w'
    });
    assert.equal(badCapRay.ok, false);
    assert.ok(badCapRay.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for Bc8 taking Qc5, got: ${JSON.stringify(badCapRay.violations)}`);
    assert.match(badCapRay.correction, /bishop on c8 CANNOT reach c5/i);
    assert.match(badCapRay.correction, /e7/i);

    // Explicit target square form also caught!
    const badCapExplicit = auditBriefReply('Black can capture your queen on c5 with their bishop on c8.', {
        fen: afterQc5,
        playerColor: 'w'
    });
    assert.equal(badCapExplicit.ok, false);
    assert.ok(badCapExplicit.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True capture ray: Be7 CAN take Qc5! MUST PASS!
    const goodCapRay = auditBriefReply('Qc5 is a blunder. Black can take it with their bishop on e7 right away.', {
        fen: afterQc5,
        beforeFen: beforeQc5,
        playerColor: 'w'
    });
    assert.equal(goodCapRay.ok, true, `Unexpected violation on valid Be7 capture ray: ${JSON.stringify(goodCapRay.violations)}`);
});

test('v8 Fix 5: Wrong-color pawn ownership (af_08) & blocked rook-to-file access (af_10)', () => {
    // 5a. af_08: Black to move, Black owns pawns on c5 and d5! Calling them "their pawns" / "their c5 pawn" is wrong color!
    const af08Fen = 'r1bq1rk1/pp3ppp/2n1pn2/2pp4/3PP3/2N2N2/PP3PPP/R1BQ1RK1 b - - 0 10';
    const wrongOwnerPlural = auditBriefReply('Fight for the center against their pawns on c5 and d5.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(wrongOwnerPlural.ok, false);
    assert.ok(wrongOwnerPlural.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'),
        `Expected PHANTOM_PIECE_ON_SQUARE for calling Black's c5/d5 pawns "their pawns", got: ${JSON.stringify(wrongOwnerPlural.violations)}`);

    const wrongOwnerSqFirst = auditBriefReply('Pressure their c5 pawn to keep initiative.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(wrongOwnerSqFirst.ok, false);
    assert.ok(wrongOwnerSqFirst.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'));

    // Correct ownership ("your pawns on c5 and d5", "their d4 pawn") MUST PASS!
    const rightOwner = auditBriefReply('Support your pawns on c5 and d5 while pressuring their d4 pawn.', {
        fen: af08Fen,
        playerColor: 'b'
    });
    assert.equal(rightOwner.ok, true, `Unexpected violation on valid pawn ownership: ${JSON.stringify(rightOwner.violations)}`);

    // 5b. af_10: Black has Ra8 with Bc8 sitting on c8 between a8 and d8!
    const af10BlockedFen = 'r1bq1rk1/pp2bppp/2n1pn2/8/2p5/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 11';
    const blockedRook = auditBriefReply('Your rook on a8 has a clear path along the d-file.', {
        fen: af10BlockedFen,
        playerColor: 'b'
    });
    assert.equal(blockedRook.ok, false);
    assert.ok(blockedRook.violations.some(v => v.code === 'WRONG_FILE_FOR_PIECE'),
        `Expected WRONG_FILE_FOR_PIECE when Bc8 blocks Ra8->d8, got: ${JSON.stringify(blockedRook.violations)}`);
    assert.match(blockedRook.correction, /c8/i);

    // Clear path (a8 to d8 completely open, no piece on b8/c8/d8) MUST PASS!
    const af10ClearFen = 'r4rk1/pp2bppp/2n1bn2/2q5/2p5/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 12';
    const clearRook = auditBriefReply('Your rook on a8 has a clear path to the d-file.', {
        fen: af10ClearFen,
        playerColor: 'b'
    });
    assert.equal(clearRook.ok, true, `Unexpected violation on clear Ra8->d-file path: ${JSON.stringify(clearRook.violations)}`);
});

test('v8 Fix 6: Best-move contradiction guard (ues_01 Kd4 vs Kd6) & Checkmate terminal handler (Qxh8#)', () => {
    // 6a. ues_01: K+P opposition endgame — d6?? draws, bestMove is Kd6! Recommending Kd4 contradicts CAUSAL_TRUTH!
    const ues01Fen = '4k3/8/8/3PK3/8/8/8/8 w - - 0 45';
    const ues01Causal = {
        bestMove: { san: 'Kd6', uci: 'e5d6' },
        counterfactual: {
            askedSan: 'd6',
            askedUci: 'd5d6',
            verdict: 'blunder',
            bestAlternativeSan: 'Kd6',
            comparisonSummary: 'd6 is a blunder allowing Black to draw. Kd6 wins cleanly.'
        },
        verifiedFacts: ['d6 is a blunder allowing Black to draw. Kd6 wins cleanly.']
    };
    const ues01Brief = { revealPolicy: 'clarify', causal: ues01Causal, causalFacts: ues01Causal.verifiedFacts };

    const badKd4 = auditBriefReply('d6 is a blunder. Your king should stay active in the center \u2014 move Kd4 instead.', {
        fen: ues01Fen,
        playerColor: 'w',
        brief: ues01Brief,
        causal: ues01Causal
    });
    assert.equal(badKd4.ok, false);
    assert.ok(badKd4.violations.some(v => v.code === 'CONTRADICTS_BEST_MOVE'),
        `Expected CONTRADICTS_BEST_MOVE for Kd4 vs Kd6, got: ${JSON.stringify(badKd4.violations)}`);
    assert.match(badKd4.correction, /Kd6.*do NOT invent Kd4/i);

    // Recommending Stockfish-verified Kd6 MUST PASS!
    const goodKd6 = auditBriefReply('d6 is a blunder that allows a draw. Play Kd6 instead to lead with your king.', {
        fen: ues01Fen,
        playerColor: 'w',
        brief: ues01Brief,
        causal: ues01Causal
    });
    assert.equal(goodKd6.ok, true, `Unexpected violation on verified Kd6: ${JSON.stringify(goodKd6.violations)}`);

    // 6b. Checkmate terminal handler: player win (Qxh8#) & player loss (Fool's Mate)
    const mateWinBoard = new Chess();
    for (const m of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nf6', 'Nc3', 'Nd4', 'Qg3', 'Nxc2+', 'Kd1', 'Nxa1', 'Qxe5+', 'Be7', 'Nd5', 'd6', 'Nxf6+', 'Kf8', 'Nd7+', 'Bxd7', 'Qxh8#']) {
        mateWinBoard.move(m);
    }
    const mateWinFen = mateWinBoard.fen();
    const mateWinBrief = buildCoachingBrief({
        fen: mateWinFen,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 23,
        lastSpokenPly: 22 // even right after previous ply, checkmate ALWAYS speaks!
    });
    assert.equal(mateWinBrief.valueGate.speak, true);
    assert.equal(mateWinBrief.valueGate.category, 'checkmate');
    assert.equal(mateWinBrief.isCheckmate, true);
    assert.equal(realizeCoachingBrief(mateWinBrief, { fen: mateWinFen, playerColor: 'w' }), 'Checkmate! Nice finish!');

    // Mid-game advice on checkmate board is rejected by auditBriefReply; clean checkmate reply passes!
    const midgameOnMate = auditBriefReply('That check was sharp—keep your king safe and focus on controlling the center.', {
        fen: mateWinFen,
        playerColor: 'w',
        brief: mateWinBrief
    });
    assert.equal(midgameOnMate.ok, false);
    assert.ok(midgameOnMate.violations.some(v => v.code === 'CHECKMATE_MIDGAME_ADVICE'));

    const cleanMateReply = auditBriefReply('Checkmate! Nice finish!', {
        fen: mateWinFen,
        playerColor: 'w',
        brief: mateWinBrief
    });
    assert.equal(cleanMateReply.ok, true, `Unexpected violation on clean checkmate reply: ${JSON.stringify(cleanMateReply.violations)}`);

    // Player loss by checkmate (Fool's Mate)
    const mateLossBoard = new Chess();
    for (const m of ['f3', 'e5', 'g4', 'Qh4#']) mateLossBoard.move(m);
    const mateLossBrief = buildCoachingBrief({
        fen: mateLossBoard.fen(),
        playerColor: 'w',
        isAutomatic: true
    });
    assert.equal(mateLossBrief.isCheckmate, true);
    assert.equal(realizeCoachingBrief(mateLossBrief, { fen: mateLossBoard.fen(), playerColor: 'w' }), "Checkmate — tough game, let's look at the key moment.");
});

test('v8 Fix 7: Anti-chatter cooldown & already-warned suppression in evaluateCoachingValue + v8 latency < 2.5 ms', () => {
    // 7a. 2-ply cooldown suppresses routine/non-blunder automatic chatter
    const cooldownSilent = evaluateCoachingValue({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 9,
        lastSpokenPly: 8,
        causal: { verdict: 'inaccuracy', deltaCp: -66 },
        gameArc: { rootCauses: [{ causeId: 'early_queen_exposure', summary: 'Moved queen early.' }] }
    });
    assert.equal(cooldownSilent.speak, false);
    assert.equal(cooldownSilent.category, 'silent_cooldown');

    // 7b. Cooldown bypassed on player blunder (deltaCp <= -240) and on forced mate (mateIn > 0)!
    const blunderBreaksCooldown = evaluateCoachingValue({
        fen: AFTER_HANG_BISHOP_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 9,
        lastSpokenPly: 8,
        causal: { verdict: 'blunder', deltaCp: -320 }
    });
    assert.equal(blunderBreaksCooldown.speak, true);
    assert.equal(blunderBreaksCooldown.category, 'blunder');

    const mateBreaksCooldown = evaluateCoachingValue({
        fen: MATE_THREAT_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 9,
        lastSpokenPly: 8,
        causal: { verdict: 'solid', deltaCp: 0, nullMoveThreat: { isRealThreat: true, gainCp: 900, mateIn: 1 } }
    });
    assert.equal(mateBreaksCooldown.speak, true);
    assert.equal(mateBreaksCooldown.category, 'real_threat');

    // 7c. Cooldown expired (> 2 plies later) -> speaks normally!
    const cooldownExpired = evaluateCoachingValue({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 11,
        lastSpokenPly: 8,
        causal: { verdict: 'mistake', deltaCp: -190 }
    });
    assert.equal(cooldownExpired.speak, true);

    // 7d. Already-warned threat suppression within last 4 plies (unless escalated to mate!)
    const alreadyWarned = evaluateCoachingValue({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 22,
        lastSpokenPly: 18,
        playedMove: { san: 'Kf8', color: 'b', piece: 'k', from: 'e8', to: 'f8' },
        causal: {
            playedBy: 'opponent',
            verdict: 'solid',
            deltaCp: 0,
            nullMoveThreat: { isRealThreat: true, gainCp: 450, firstMove: 'dxe5', summary: 'Black plays dxe5, winning your queen on e5.' }
        },
        recentAutoThreats: [
            { ply: 18, threatMove: 'dxe5', threatSummary: 'Black plays dxe5, winning your queen on e5.' }
        ]
    });
    assert.equal(alreadyWarned.speak, false);
    assert.equal(alreadyWarned.category, 'silent_already_warned');

    // Escalated to forced mate breaks already-warned suppression!
    const escalatedToMate = evaluateCoachingValue({
        fen: MATE_THREAT_FEN,
        playerColor: 'w',
        isAutomatic: true,
        currentPly: 22,
        lastSpokenPly: 18,
        playedMove: { san: 'Kf8', color: 'b', piece: 'k', from: 'e8', to: 'f8' },
        causal: {
            playedBy: 'opponent',
            verdict: 'solid',
            deltaCp: 0,
            nullMoveThreat: { isRealThreat: true, gainCp: 900, mateIn: 1, firstMove: 'dxe5', summary: 'Black plays dxe5#.' }
        },
        recentAutoThreats: [
            { ply: 18, threatMove: 'dxe5', threatSummary: 'Black plays dxe5, winning your queen on e5.' }
        ]
    });
    assert.equal(escalatedToMate.speak, true);

    // 7e. v8 Latency benchmark (< 2.5 ms avg across all v8 audit checks!)
    const uaf06Fen = '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30';
    const ut02Fen = '4r2k/qp4pp/8/6N1/8/1Q5P/PP3PP1/6K1 w - - 0 26';
    const ues01Fen = '4k3/8/8/3PK3/8/8/8/8 w - - 0 45';
    const af08Fen = 'r1bq1rk1/pp3ppp/2n1pn2/2pp4/3PP3/2N2N2/PP3PPP/R1BQ1RK1 b - - 0 10';
    const af10Fen = 'r1bq1rk1/pp2bppp/2n1pn2/8/2p5/2N1PN2/PP2BPPP/R1BQ1RK1 b - - 0 11';
    const v8Samples = [
        ['Not really\u2014your knight on e4 is already vulnerable.', OPENING_FEN, 'w', {}],
        ['Yes, push c5 to claim central space and prepare Bf5.', uaf06Fen, 'w', {}],
        ['Qf7 is a blunder\u2014it leads to immediate checkmate via Qb8.', ut02Fen, 'w', { causal: { counterfactual: { askedSan: 'Qf7', askedUci: 'b3f7', verdict: 'blunder' } } }],
        ['Black can take your queen on c5 with their bishop on c8.', 'r1b2rk1/pp2bppp/2n1pn2/2Q5/3P4/3B1N2/PP1N1PPP/R4RK1 b - - 1 12', 'w', {}],
        ['Fight against their pawns on c5 and d5.', af08Fen, 'b', {}],
        ['Your rook on a8 has a clear path along the d-file.', af10Fen, 'b', {}],
        ['d6 is a blunder. Move Kd4 instead.', ues01Fen, 'w', { causal: { bestMove: { san: 'Kd6' }, counterfactual: { askedSan: 'd6', verdict: 'blunder' } } }],
        ['Your knight on d7 is passive right now—rerouting via b6 or f8 gives it better activity.', BA8_G2_FEN, 'b', {}]
    ];
    for (const [txt, f, col, extra] of v8Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...extra });
    const t0 = performance.now();
    for (let i = 0; i < 15; i++) {
        for (const [txt, f, col, extra] of v8Samples) {
            auditBriefReply(txt, { fen: f, playerColor: col, ...extra });
        }
    }
    const v8AvgMs = (performance.now() - t0) / (15 * v8Samples.length);
    assert.ok(v8AvgMs < 2.5, `Expected v8 auditBriefReply avg < 2.5 ms, got ${v8AvgMs.toFixed(3)} ms`);
});

// ============================================================================
// v9 Universal SEE Hanging-Move Guard & Full-Game Precision Suite
// ============================================================================

test('v9 Upgrade 1: Universal SEE Blunder Guard (RECOMMENDED_HANGING_MOVE) catches Bc4, Ne4, Nxb5 with ZERO false positives on verified bestMoves/sacrifices', () => {
    // 1a. uaf_05: Bc4 hangs bishop to dxc4 (SEE -3), while Bb5 (SEE 0) is safe
    const uaf05Fen = '2r2rk1/pp3ppp/4p3/q2p4/3P4/2N1PN2/PP2BPPP/2RQ1RK1 w - - 0 15';
    const uaf05HangPronoun = auditBriefReply(
        'Your bishop on e2 is safe but limited. Try moving it to c4 or b5 to open up more lines and give it more freedom.',
        { fen: uaf05Fen, playerColor: 'w' }
    );
    assert.equal(uaf05HangPronoun.ok, false);
    assert.ok(uaf05HangPronoun.violations.some(v => v.code === 'RECOMMENDED_HANGING_MOVE'),
        `Expected RECOMMENDED_HANGING_MOVE for Bc4, got ${JSON.stringify(uaf05HangPronoun.violations)}`);
    assert.match(uaf05HangPronoun.correction, /BLUNDER ERROR: Bc4 immediately hangs material \(SEE -3\)/);

    const uaf05HangSan = auditBriefReply('Try Bc4 to activate your bishop right away.', {
        fen: uaf05Fen,
        playerColor: 'w'
    });
    assert.equal(uaf05HangSan.ok, false);
    assert.ok(uaf05HangSan.violations.some(v => v.code === 'RECOMMENDED_HANGING_MOVE'));

    const uaf05SafeBb5 = auditBriefReply(
        'Your bishop on e2 is safe right now. Try moving it to b5 to challenge their pieces cleanly.',
        { fen: uaf05Fen, playerColor: 'w' }
    );
    assert.equal(uaf05SafeBb5.ok, true, `Unexpected violation on safe Bb5: ${JSON.stringify(uaf05SafeBb5.violations)}`);

    // 1b. game_club_1500: Ne4 hangs knight to Nxe4 (SEE -3)
    const club1500Fen = 'r2q1rk1/pp3ppp/2n2n2/2bp4/8/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 12';
    const clubHang = auditBriefReply(
        'Yes, your queen on d1 can stay ready behind the d-file. Consider moving your knight to e4 to control the square.',
        { fen: club1500Fen, playerColor: 'w' }
    );
    assert.equal(clubHang.ok, false);
    assert.ok(clubHang.violations.some(v => v.code === 'RECOMMENDED_HANGING_MOVE'),
        `Expected RECOMMENDED_HANGING_MOVE for Ne4, got ${JSON.stringify(clubHang.violations)}`);
    assert.match(clubHang.correction, /BLUNDER ERROR: Ne4 immediately hangs material \(SEE -3\)/);

    // 1c. ues_05: "Your knight on c3 aims for b5." -> Nxb5 drops knight to axb5 (SEE -1), while Nd5 (SEE 0) is clean!
    const ues05Fen = 'r1bqkb1r/5p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    const ues05Hang = auditBriefReply(
        'Your knight on c3 aims for b5. That square gives you active play.',
        { fen: ues05Fen, playerColor: 'w' }
    );
    assert.equal(ues05Hang.ok, false);
    assert.ok(ues05Hang.violations.some(v => v.code === 'RECOMMENDED_HANGING_MOVE'),
        `Expected RECOMMENDED_HANGING_MOVE for Nxb5, got ${JSON.stringify(ues05Hang.violations)}`);
    assert.match(ues05Hang.correction, /BLUNDER ERROR: Nc?xb5 immediately hangs material \(SEE -1\)/);

    const ues05GoodNd5 = auditBriefReply(
        'Your knight on c3 aims for d5, landing on a dominant central outpost.',
        { fen: ues05Fen, playerColor: 'w' }
    );
    assert.equal(ues05GoodNd5.ok, true, `Unexpected violation on Nd5 outpost: ${JSON.stringify(ues05GoodNd5.violations)}`);

    // 1d. ZERO false positives on verified bestMoves, tactical sacrifices (Nxe5!, Bxh7+, Rxh7!!), positive counterfactuals, & brief.causalFacts!
    const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n2n2/3pp3/3P4/2PBPN2/PP3PPP/RNBQK2R w KQ - 0 8';
    const verifiedSacBest = auditBriefReply('Play Bxh7+ to rip open their kingside shelter!', {
        fen: greekGiftFen,
        playerColor: 'w',
        causal: { bestMove: { san: 'Bxh7+', uci: 'd3h7' } }
    });
    assert.equal(verifiedSacBest.ok, true, `Unexpected violation on verified bestMove Bxh7+: ${JSON.stringify(verifiedSacBest.violations)}`);

    const verifiedSacFlag = auditBriefReply('Play Bxh7+ — the Greek Gift sacrifice breaks open their king.', {
        fen: greekGiftFen,
        playerColor: 'w',
        causal: { isTacticalSacrifice: true }
    });
    assert.equal(verifiedSacFlag.ok, true, `Unexpected violation on isTacticalSacrifice Bxh7+: ${JSON.stringify(verifiedSacFlag.violations)}`);

    const verifiedPositiveCf = auditBriefReply('Try Bxh7+ right away — it launches a winning kingside attack.', {
        fen: greekGiftFen,
        playerColor: 'w',
        causal: { counterfactual: { askedSan: 'Bxh7+', askedUci: 'd3h7', verdict: 'winning_tactic' } }
    });
    assert.equal(verifiedPositiveCf.ok, true, `Unexpected violation on winning_tactic counterfactual: ${JSON.stringify(verifiedPositiveCf.violations)}`);

    const verifiedCausalFact = auditBriefReply('Consider Bxh7+ to shatter their king cover.', {
        fen: greekGiftFen,
        playerColor: 'w',
        brief: { causalFacts: ['Bxh7+ is a classic kingside sacrifice that exposes Black\'s king.'] }
    });
    assert.equal(verifiedCausalFact.ok, true, `Unexpected violation on SAN in causalFacts: ${JSON.stringify(verifiedCausalFact.violations)}`);

    const negatedBlunder = auditBriefReply('Avoid Bc4 here because dxc4 wins your bishop cleanly.', {
        fen: uaf05Fen,
        playerColor: 'w'
    });
    assert.equal(negatedBlunder.ok, true, `Unexpected violation on negated blunder warning: ${JSON.stringify(negatedBlunder.violations)}`);
});

test('v9 Upgrade 2: Pawn ALREADY_ON_SQUARE ("push h3" when pawn on h3) & WRONG_MOVE_CATEGORY (Bg5 called pawn push)', () => {
    const ply21Fen = 'r2q1rk1/ppp2ppp/2n2n2/3p2B1/2B1P1P1/3P1N1P/PPP2P2/R2Q1RK1 b - - 0 11';

    // 2a. Advising "push h3" / "Try pushing h3" when White's pawn is ALREADY on h3!
    const pushH3 = auditBriefReply('Try pushing h3 next to keep your king safe.', {
        fen: ply21Fen,
        playerColor: 'w'
    });
    assert.equal(pushH3.ok, false);
    assert.ok(pushH3.violations.some(v => v.code === 'ALREADY_ON_SQUARE'),
        `Expected ALREADY_ON_SQUARE on "Try pushing h3", got ${JSON.stringify(pushH3.violations)}`);

    const impPushH3 = auditBriefReply('Push h3 to give your king breathing room.', {
        fen: ply21Fen,
        playerColor: 'w'
    });
    assert.equal(impPushH3.ok, false);
    assert.ok(impPushH3.violations.some(v => v.code === 'ALREADY_ON_SQUARE'));

    // Past-tense narrative about h3 must NOT false-positive!
    const pastH3 = auditBriefReply('Pushing h3 and g4 earlier opened the pawn shield around your king.', {
        fen: ply21Fen,
        playerColor: 'w'
    });
    assert.equal(pastH3.ok, true, `Unexpected violation on past-tense h3 explanation: ${JSON.stringify(pastH3.violations)}`);

    // 2b. WRONG_MOVE_CATEGORY: calling Bg5 a pawn push
    const bg5AutoWrongCat = auditBriefReply(
        "You're trying to push the pawn forward, but Black's bishop is ready to take advantage.",
        {
            fen: ply21Fen,
            playerColor: 'w',
            brief: { isAutomatic: true, isOpponentMove: false, playedMove: { san: 'Bg5', piece: 'b', from: 'c1', to: 'g5' } }
        }
    );
    assert.equal(bg5AutoWrongCat.ok, false);
    assert.ok(bg5AutoWrongCat.violations.some(v => v.code === 'WRONG_MOVE_CATEGORY'),
        `Expected WRONG_MOVE_CATEGORY on Bg5 auto reaction, got ${JSON.stringify(bg5AutoWrongCat.violations)}`);
    assert.match(bg5AutoWrongCat.correction, /Bg5 is a bishop move, NOT a pawn push/);

    const nf3ExplicitWrongCat = auditBriefReply('Nf3 is a risky pawn push in this opening.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.equal(nf3ExplicitWrongCat.ok, false);
    assert.ok(nf3ExplicitWrongCat.violations.some(v => v.code === 'WRONG_MOVE_CATEGORY'));
    assert.match(nf3ExplicitWrongCat.correction, /Nf3 is a knight move, NOT a pawn push/);

    // Actual pawn move (g4) called a pawn push must pass cleanly!
    const realPawnPush = auditBriefReply("You're trying to push the pawn forward aggressively, which loosens your king shelter.", {
        fen: ply21Fen,
        playerColor: 'w',
        brief: { isAutomatic: true, isOpponentMove: false, playedMove: { san: 'g4', piece: 'p', from: 'g2', to: 'g4' } }
    });
    assert.equal(realPawnPush.ok, true, `Unexpected violation on true pawn push g4: ${JSON.stringify(realPawnPush.violations)}`);
});

test('v9 Upgrade 3: GEOMETRIC_ATTACK_LIE catches Qa4->f7 (ut_04), Nd3->Be6 (uaf_06), Ne4->c5 & knight-diagonal (af_03)', () => {
    // 3a. ut_04: Qa4 cannot attack f7 (or Black's king after Kxf7)
    const ut04Fen = 'r1bq2k1/pp3ppp/8/3B4/Q7/8/PP3PPP/3R2K1 w - - 0 24';
    const qa4SanLie = auditBriefReply("Qa4 attacks Black's king on f7 directly.", {
        fen: ut04Fen,
        playerColor: 'w'
    });
    assert.equal(qa4SanLie.ok, false);
    assert.ok(qa4SanLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for Qa4->f7, got ${JSON.stringify(qa4SanLie.violations)}`);

    const qa4Kxf7Lie = auditBriefReply('If Black plays Kxf7, your queen on a4 attacks their king directly.', {
        fen: ut04Fen,
        playerColor: 'w'
    });
    assert.equal(qa4Kxf7Lie.ok, false);
    assert.ok(qa4Kxf7Lie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for Kxf7 + Qa4->king, got ${JSON.stringify(qa4Kxf7Lie.violations)}`);

    // True attack Bd5->f7 passes!
    const bd5True = auditBriefReply('Bd5 attacks f7 directly right now.', {
        fen: ut04Fen,
        playerColor: 'w'
    });
    assert.equal(bd5True.ok, true, `Unexpected violation on true Bd5->f7 attack: ${JSON.stringify(bd5True.violations)}`);

    // 3b. uaf_06: Nd3 cannot attack Be6
    const uaf06Fen = '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30';
    const nd3SanLie = auditBriefReply('Nd3 directly attacks Be6 in this endgame.', {
        fen: uaf06Fen,
        playerColor: 'w'
    });
    assert.equal(nd3SanLie.ok, false);
    assert.ok(nd3SanLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    const nd3ClauseLie = auditBriefReply(
        'Your knight on d3 is stronger here because it has more mobility and can attack the bishop on e6 directly.',
        { fen: uaf06Fen, playerColor: 'w' }
    );
    assert.equal(nd3ClauseLie.ok, false);
    assert.ok(nd3ClauseLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    // True knight attack Nd3->e5 passes!
    const nd3True = auditBriefReply('Nd3 directly targets e5 in the center.', {
        fen: uaf06Fen,
        playerColor: 'w'
    });
    assert.equal(nd3True.ok, true, `Unexpected violation on true Nd3->e5: ${JSON.stringify(nd3True.violations)}`);

    // 3c. af_03: "Ne4 recaptures on c5" + "opens up a strong diagonal for your knight"
    const af03Fen = 'r2q1rk1/pbpnbppp/1p3n2/3p2B1/3P4/2NBPN2/PP3PPP/2RQ1RK1 b - - 3 10';
    const ne4RecapLie = auditBriefReply('Ne4 recaptures on c5 cleanly.', {
        fen: af03Fen,
        playerColor: 'b'
    });
    assert.equal(ne4RecapLie.ok, false);
    assert.ok(ne4RecapLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));

    const knightDiagLie = auditBriefReply(
        'Recapturing opens up a strong diagonal for your knight to control the center.',
        { fen: af03Fen, playerColor: 'b' }
    );
    assert.equal(knightDiagLie.ok, false);
    assert.ok(knightDiagLie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'));
    assert.match(knightDiagLie.correction, /Knights jump in an L-shape and NEVER slide along diagonals/i);
});

test('v9 Upgrade 4: Plain-English enforcement (JARGON_IN_PLAIN_ENGLISH_REQUEST, buildBriefMessages, & Tier-3 translateSanToPlainEnglish)', () => {
    const uep05Fen = 'r1bqkbnr/ppp2ppp/2np4/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
    const overloadEmotion = inferEmotionalState({ userMessage: 'huh?? speak english pls, why cant i take there?' });
    const uep05Brief = buildCoachingBrief({
        fen: uep05Fen,
        playerColor: 'w',
        question: 'huh?? speak english pls, why cant i take there?',
        isAutomatic: false,
        emotionalState: overloadEmotion,
        causal: {
            counterfactual: {
                askedSan: 'Nxe5',
                askedUci: 'f3e5',
                verdict: 'blunder',
                comparisonSummary: 'Nxe5 is a blunder — Black plays dxe5, winning your knight.',
                refutationSummary: 'Black plays dxe5, capturing your knight on e5.'
            }
        }
    });

    // 4a. buildBriefMessages injects PLAIN ENGLISH ONLY instruction
    const msgs = buildBriefMessages(uep05Brief, { question: 'huh?? speak english pls, why cant i take there?' });
    assert.match(msgs[0].content, /PLAIN ENGLISH ONLY:/);
    assert.match(msgs[0].content, /do NOT use raw chess notation like dxe5/i);

    // 4b. auditBriefReply flags raw capture notation ("dxe5" / "Nxe5") when user asked "speak english pls"
    const jargonFail = auditBriefReply(
        'No, taking there is a blunder. Black plays dxe5, capturing your knight and winning material.',
        { fen: uep05Fen, playerColor: 'w', brief: uep05Brief }
    );
    assert.equal(jargonFail.ok, false);
    assert.ok(jargonFail.violations.some(v => v.code === 'JARGON_IN_PLAIN_ENGLISH_REQUEST'),
        `Expected JARGON_IN_PLAIN_ENGLISH_REQUEST, got ${JSON.stringify(jargonFail.violations)}`);

    // Clean plain-English reply passes!
    const plainOk = auditBriefReply(
        'If your knight takes that pawn on e5, their d-pawn simply captures your knight right back.',
        { fen: uep05Fen, playerColor: 'w', brief: uep05Brief }
    );
    assert.equal(plainOk.ok, true, `Unexpected violation on plain English reply: ${JSON.stringify(plainOk.violations)}`);

    // 4c. Tier-3 realizeCoachingBrief translates dxe5 -> plain English with zero raw capture SANs!
    const tier3Plain = realizeCoachingBrief(uep05Brief, {
        fen: uep05Fen,
        playerColor: 'w',
        question: 'huh?? speak english pls, why cant i take there?'
    });
    assert.doesNotMatch(tier3Plain, /\b(?:[KQRBN][a-h]?[1-8]?x[a-h][1-8]|[a-h]x[a-h][1-8])\b/);
    assert.match(tier3Plain, /d-pawn takes on e5/i);
    assert.equal(auditBriefReply(tier3Plain, { fen: uep05Fen, playerColor: 'w', brief: uep05Brief }).ok, true);
});

test('v9 Upgrade 5: [NO ROOKS] guard (uaf_06), af_10 d-file rook guard, & back-rank "connects your rooks" guard (rh_03, uaf_04)', () => {
    // 5a. uaf_06: NO ROOKS on the board -> mentioning "for your rooks" or "connect your rooks" rejected!
    const uaf06Fen = '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30';
    const noRookFail = auditBriefReply(
        'c5 works well here—advancing on the queenside opens the c-file or b-file for your rooks and forces them to defend.',
        { fen: uaf06Fen, playerColor: 'w' }
    );
    assert.equal(noRookFail.ok, false);
    assert.ok(noRookFail.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM for [NO ROOKS], got ${JSON.stringify(noRookFail.violations)}`);
    assert.match(noRookFail.correction, /NO rooks left on the board/i);

    // Negated "no rooks" passes cleanly!
    const noRookNegOk = auditBriefReply(
        'With no rooks left on the board, bring your king from g1 toward the center.',
        { fen: uaf06Fen, playerColor: 'w' }
    );
    assert.equal(noRookNegOk.ok, true, `Unexpected violation on negated no-rooks mention: ${JSON.stringify(noRookNegOk.violations)}`);

    // Upstream brief & Tier-3 on uaf_06 queenside question must NEVER hallucinate rooks!
    const uaf06Brief = buildCoachingBrief({
        fen: uaf06Fen,
        playerColor: 'w',
        question: 'Should I push c5 to fix the queenside pawns?',
        isAutomatic: false
    });
    assert.doesNotMatch(uaf06Brief.causalFacts.join(' '), /\brooks?\b/i);

    // 5b. af_10 T3: Black rook is on a8 (blocked by Bc8), White has Rd1 -> "focus on the d-file first—your rook there is already active" MUST FAIL!
    const af10Fen = 'r1b3k1/pp3ppp/2n1pn2/q1b5/2p2B2/P1N1PN2/1PQ1BPPP/3R2K1 b - - 0 13';
    const af10RookLie = auditBriefReply(
        'Both are valid, but right now, focus on the d-file first—your rook there is already active.',
        { fen: af10Fen, playerColor: 'b' }
    );
    assert.equal(af10RookLie.ok, false);
    assert.ok(af10RookLie.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM on af_10 active d-file rook lie, got ${JSON.stringify(af10RookLie.violations)}`);

    // Upstream Tier-3 on af_10 T3 clarifies bringing rook from a8 after clearing back rank
    const af10Brief = buildCoachingBrief({
        fen: af10Fen,
        playerColor: 'b',
        question: 'Should I fight for the d-file or advance on the queenside?',
        isAutomatic: false
    });
    const af10Tier3 = realizeCoachingBrief(af10Brief, { fen: af10Fen, playerColor: 'b' });
    assert.equal(auditBriefReply(af10Tier3, { fen: af10Fen, playerColor: 'b', brief: af10Brief }).ok, true,
        `af_10 Tier-3 failed audit: ${af10Tier3}`);

    // 5c. rh_03 & uaf_04: "connects your rooks" when back-rank pieces still sit between rooks!
    const rh03Fen = 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQK2R w KQkq - 0 6';
    const rh03ConnectLie = auditBriefReply(
        'Yes, castling now is a strong move. It connects your rooks and keeps your king safe.',
        { fen: rh03Fen, playerColor: 'w' }
    );
    assert.equal(rh03ConnectLie.ok, false);
    assert.ok(rh03ConnectLie.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM on rh_03 connects rooks lie, got ${JSON.stringify(rh03ConnectLie.violations)}`);

    const uaf04Fen = 'r2q1rk1/pp2bppp/2npbn2/4p3/4P3/1NN1BP2/PPPQ2PP/R3KB1R w KQ - 3 10';
    const uaf04ConnectLie = auditBriefReply(
        "Yes, you can castle queenside (O-O-O). It's a strong move right now — it tucks your king safely to c1 and connects your rooks.",
        { fen: uaf04Fen, playerColor: 'w' }
    );
    assert.equal(uaf04ConnectLie.ok, false);
    assert.ok(uaf04ConnectLie.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM on uaf_04 O-O-O connects rooks lie (Bf1 blocks!), got ${JSON.stringify(uaf04ConnectLie.violations)}`);

    // Upstream Tier-3 on uaf_04 T2 must NOT falsely claim O-O-O connects rooks when Bf1 sits on f1!
    const uaf04Brief = buildCoachingBrief({
        fen: uaf04Fen,
        playerColor: 'w',
        question: 'yeah yeah i see the knight, can i castle long?',
        isAutomatic: false
    });
    const uaf04Tier3 = realizeCoachingBrief(uaf04Brief, { fen: uaf04Fen, playerColor: 'w' });
    assert.doesNotMatch(uaf04Tier3, /connect(?:s|ing)\s+your\s+rooks/i);
    assert.equal(auditBriefReply(uaf04Tier3, { fen: uaf04Fen, playerColor: 'w', brief: uaf04Brief }).ok, true);

    // When back rank IS truly clear between Ra1 and Rh1, O-O genuinely connects rooks -> ZERO false positive!
    const clearBackRankFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPPQBPPP/R3K2R w KQ - 0 8';
    const trueConnectOk = auditBriefReply(
        'Yes, castling short (O-O) is strong — it tucks your king safely and connects your rooks.',
        { fen: clearBackRankFen, playerColor: 'w' }
    );
    assert.equal(trueConnectOk.ok, true, `Unexpected violation when castling truly connects rooks: ${JSON.stringify(trueConnectOk.violations)}`);
});

test('v9 Upgrade 6: Motif promotion (skewer/und_04 hint-first, overload, discoveredAttack, knightOutpost) + v9 latency < 2.5 ms', () => {
    // 6a. und_04: Hint-first skewer promotes hintSummary to Bullet #1 and realizes crystal-clear spoiler-free hint!
    const und04Fen = '3r1rk1/pp3ppp/8/2q5/8/P7/1PPBQPPP/2R1R1K1 w - - 0 26';
    const und04Brief = buildCoachingBrief({
        fen: und04Fen,
        playerColor: 'w',
        question: "give me a small nudge, don't tell me the move!",
        isAutomatic: false,
        revealPolicy: 'hint',
        causal: {
            bestMove: {
                san: 'Bb4',
                uci: 'd2b4',
                skewer: {
                    direction: 'diagonal',
                    front: { square: 'c5', type: 'q' },
                    behind: { square: 'f8', type: 'r' },
                    summary: 'Bb4 is a skewer — attacking their queen on c5 forces it off the c5-f8 diagonal and wins their rook on f8 behind it!',
                    hintSummary: 'Look for a diagonal skewer lining up their queen on c5 with their rook behind it on f8!'
                }
            }
        }
    });
    assert.equal(und04Brief.causalFacts[0], 'Look for a diagonal skewer lining up their queen on c5 with their rook behind it on f8!');
    const und04Tier3 = realizeCoachingBrief(und04Brief, { fen: und04Fen, playerColor: 'w' });
    assert.match(und04Tier3, /diagonal skewer.*c5.*f8/i);
    assert.doesNotMatch(und04Tier3, /\bBb4\b/);
    assert.equal(auditBriefReply(und04Tier3, { fen: und04Fen, playerColor: 'w', brief: und04Brief }).ok, true);

    // 6b. overload, discoveredAttack, & knightOutpost flow cleanly to Bullet #1 and Tier-3!
    const overloadBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        question: 'What is the key tactical idea here?',
        isAutomatic: false,
        revealPolicy: 'direct',
        causal: {
            bestMove: {
                san: 'Qxd5',
                uci: 'd1d5',
                overload: {
                    summary: 'Qxd5 exploits their overloaded queen on e7, which cannot defend both d5 and the back rank at once.'
                }
            }
        }
    });
    assert.match(overloadBrief.causalFacts[0], /overloaded queen/i);
    assert.match(realizeCoachingBrief(overloadBrief, { fen: OPENING_FEN, playerColor: 'w' }), /overloaded queen/i);

    const discBrief = buildCoachingBrief({
        fen: 'r1bq2k1/pp3ppp/8/3B4/Q7/8/PP3PPP/3R2K1 w - - 0 24',
        playerColor: 'w',
        question: 'What is the winning tactic here?',
        isAutomatic: false,
        revealPolicy: 'direct',
        causal: {
            bestMove: {
                san: 'Bxf7+',
                uci: 'd5f7',
                discoveredAttack: {
                    summary: 'Bxf7+ delivers check while uncovering a discovered attack from your rook on d1 against their undefended queen on d8!'
                }
            }
        }
    });
    assert.match(discBrief.causalFacts[0], /discovered attack.*d1.*d8/i);
    assert.match(realizeCoachingBrief(discBrief, { fen: 'r1bq2k1/pp3ppp/8/3B4/Q7/8/PP3PPP/3R2K1 w - - 0 24', playerColor: 'w' }), /discovered attack/i);

    const ues05Fen = 'r1bqkb1r/5p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    const outpostBrief = buildCoachingBrief({
        fen: ues05Fen,
        playerColor: 'w',
        question: 'Where should my c3 knight aim here, and why is that square so strong?',
        isAutomatic: false,
        revealPolicy: 'direct',
        causal: {
            knightOutpost: {
                square: 'd5',
                summary: 'Your knight on c3 should aim for the d5 outpost — no enemy c- or e-pawn can ever chase it away.'
            }
        }
    });
    assert.match(outpostBrief.causalFacts[0], /d5 outpost/i);
    assert.match(realizeCoachingBrief(outpostBrief, { fen: ues05Fen, playerColor: 'w' }), /d5 outpost/i);

    // 6c. v9 Latency Benchmark: avg across ALL v9 guards MUST stay < 2.5 ms!
    const v9Samples = [
        ['Your bishop on e2 is safe but limited. Try moving it to c4 or b5 to open up more lines.', '2r2rk1/pp3ppp/4p3/q2p4/3P4/2N1PN2/PP2BPPP/2RQ1RK1 w - - 0 15', 'w', {}],
        ['Your knight on c3 aims for b5. That square gives active play.', ues05Fen, 'w', {}],
        ['Try pushing h3 next to keep your king safe.', 'r2q1rk1/ppp2ppp/2n2n2/3p2B1/2B1P1P1/3P1N1P/PPP2P2/R2Q1RK1 b - - 0 11', 'w', { brief: { isAutomatic: true, playedMove: { san: 'Bg5', piece: 'b' } } }],
        ["Qa4 attacks Black's king on f7 directly.", 'r1bq2k1/pp3ppp/8/3B4/Q7/8/PP3PPP/3R2K1 w - - 0 24', 'w', {}],
        ['Nd3 directly attacks Be6 in this endgame.', '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30', 'w', {}],
        ['Ne4 recaptures on c5 and opens up a strong diagonal for your knight.', 'r2q1rk1/pbpnbppp/1p3n2/3p2B1/3P4/2NBPN2/PP3PPP/2RQ1RK1 b - - 3 10', 'b', {}],
        ['Black plays dxe5, capturing your knight.', 'r1bqkbnr/ppp2ppp/2np4/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', 'w', { brief: { question: 'speak english pls', isAutomatic: false } }],
        ['Yes, castling now is strong. It connects your rooks and keeps your king safe.', 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQK2R w KQkq - 0 6', 'w', {}],
        ['Both are valid, but right now, focus on the d-file first—your rook there is already active.', 'r1b3k1/pp3ppp/2n1pn2/q1b5/2p2B2/P1N1PN2/1PQ1BPPP/3R2K1 b - - 0 13', 'b', {}],
        ['Look for a diagonal skewer lining up their queen on c5 with their rook behind it on f8!', und04Fen, 'w', { brief: und04Brief }]
    ];
    for (const [txt, f, col, extra] of v9Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...extra });
    const t0 = performance.now();
    for (let i = 0; i < 15; i++) {
        for (const [txt, f, col, extra] of v9Samples) {
            auditBriefReply(txt, { fen: f, playerColor: col, ...extra });
        }
    }
    const v9AvgMs = (performance.now() - t0) / (15 * v9Samples.length);
    assert.ok(v9AvgMs < 2.5, `Expected v9 auditBriefReply avg < 2.5 ms, got ${v9AvgMs.toFixed(3)} ms`);
});

// ============================================================================
// 11. v10 Anchored Voice-Rewriting & Universal Chess-Fact Whitelist Tests
// ============================================================================

test('v10 Upgrade 1 & 2: verifiedDraft & allowedWhitelist populated on buildCoachingBrief & buildDebriefBrief + Anchored Voicing prompt', () => {
    const ut05Fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const brief = buildCoachingBrief({
        fen: ut05Fen,
        playerColor: 'w',
        question: 'What is the winning tactic here?',
        isAutomatic: false,
        revealPolicy: 'direct',
        causal: {
            verdict: 'winning_tactic',
            bestMove: {
                san: 'Bxf7+',
                uci: 'c4f7',
                reason: 'starts a forced checkmate sequence: Bxf7+, Ke7, Nd5#'
            },
            verifiedFacts: ['Bxf7+ leads to forced checkmate: Bxf7+, Ke7, Nd5#.']
        }
    });

    assert.ok(typeof brief.verifiedDraft === 'string' && brief.verifiedDraft.length > 10, 'verifiedDraft must be populated');
    assert.ok(brief.allowedWhitelist, 'allowedWhitelist must be populated');
    assert.ok(brief.allowedWhitelist.squares instanceof Set);
    assert.ok(brief.allowedWhitelist.sans instanceof Set);
    assert.ok(brief.allowedWhitelist.motifs instanceof Set);
    assert.ok(brief.allowedWhitelist.sans.has('Bxf7'), 'expected Bxf7 in allowedWhitelist.sans');
    assert.ok(brief.allowedWhitelist.sans.has('Ke7'), 'expected Ke7 in allowedWhitelist.sans');
    assert.ok(brief.allowedWhitelist.sans.has('Nd5'), 'expected Nd5 in allowedWhitelist.sans');
    assert.ok(brief.allowedWhitelist.squares.has('c4') && brief.allowedWhitelist.squares.has('f7'));
    assert.ok(brief.allowedWhitelist.squares.has('e7') && brief.allowedWhitelist.squares.has('d5'));
    assert.ok(brief.allowedWhitelist.motifs.has('checkmate'));
    assert.ok(brief.estimatedTokens <= 380, `Expected brief.estimatedTokens <= 380, got ${brief.estimatedTokens}`);

    // buildBriefMessages places VERIFIED_DRAFT right after CAUSAL_TRUTH and includes Anchored Natural Voicing + STRICT FACT LOCK
    const msgs = buildBriefMessages(brief, { question: 'What is the winning tactic here?' });
    assert.match(msgs[0].content, /Rephrase VERIFIED_DRAFT into natural, warm, conversational spoken English/i);
    assert.match(msgs[0].content, /STRICT FACT LOCK/i);
    assert.match(msgs[0].content, /CAUSAL_TRUTH:[\s\S]*\nVERIFIED_DRAFT: /);
    const causalPos = msgs[0].content.indexOf('CAUSAL_TRUTH:');
    const draftPos = msgs[0].content.indexOf('VERIFIED_DRAFT:');
    const tonePos = msgs[0].content.indexOf('EMOTIONAL_TONE:');
    assert.ok(causalPos < draftPos && draftPos < tonePos, 'VERIFIED_DRAFT must appear right after CAUSAL_TRUTH');

    // Castling mention adds O-O / O-O-O to allowedWhitelist.sans
    const castleFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPPQBPPP/R3K2R w KQ - 0 8';
    const castleBrief = buildCoachingBrief({
        fen: castleFen,
        playerColor: 'w',
        question: 'Should I castle short right now?',
        isAutomatic: false
    });
    assert.ok(castleBrief.allowedWhitelist.sans.has('O-O'), 'castling mention must whitelist O-O');

    // buildDebriefBrief populates verifiedDraft & allowedWhitelist
    const debriefBrief = buildDebriefBrief({
        debrief: {
            biggestMistake: null,
            turningPoints: [{ ply: 15, rawSan: 'Nxe5', kind: 'player_breakthrough', summary: 'Key moment: your strongest turning point was Nxe5 (ply 15).' }],
            rootCause: null,
            takeawayHabit: 'Keep activating your pieces cleanly.'
        },
        playerColor: 'w',
        question: 'Review my game'
    });
    assert.ok(typeof debriefBrief.verifiedDraft === 'string' && debriefBrief.verifiedDraft.length > 15);
    assert.ok(debriefBrief.allowedWhitelist.sans.has('Nxe5'));
    assert.ok(debriefBrief.estimatedTokens <= 380);
});

test('v10 Upgrade 3A: UNVERIFIED_MOVE_ADDED catches Qd8 (ut_05), a5 (uaf_01), Bf5/Kg2 (uaf_06), a4 (ues_05), Qe7 (game_beginner_650) while passing faithful rewrites', () => {
    // 1. ut_05: hallucinated Qd8
    const ut05Fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const ut05Brief = buildCoachingBrief({
        fen: ut05Fen,
        playerColor: 'w',
        question: 'What is the tactic here?',
        revealPolicy: 'direct',
        causal: {
            verdict: 'winning_tactic',
            bestMove: { san: 'Bxf7+', uci: 'c4f7', reason: 'starts a forced mate: Bxf7+, Ke7, Nd5#' },
            verifiedFacts: ['Bxf7+ leads to forced checkmate: Bxf7+, Ke7, Nd5#.']
        }
    });
    const ut05Bad = auditBriefReply('Play Bxf7+! After Qd8, follow up with Nd5# for checkmate.', {
        fen: ut05Fen, playerColor: 'w', brief: ut05Brief
    });
    assert.equal(ut05Bad.ok, false);
    assert.ok(ut05Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /Qd8/.test(v.fix)),
        `Expected UNVERIFIED_MOVE_ADDED for Qd8, got ${JSON.stringify(ut05Bad.violations)}`);

    const ut05Good = auditBriefReply('Go for Bxf7+ right away—after Ke7, Nd5# finishes the game with checkmate!', {
        fen: ut05Fen, playerColor: 'w', brief: ut05Brief
    });
    assert.equal(ut05Good.ok, true, `Faithful rewrite of ut_05 should pass: ${JSON.stringify(ut05Good.violations)}`);

    // 2. uaf_01: hallucinated pawn push a5
    const uaf01Brief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'What about my knight on d7?',
        steering: { topic: { intent: 'piece_question', focusSquare: 'd7', focusPiece: { type: 'n', color: 'b', square: 'd7' } } },
        causal: {
            topicPieceAnalysis: {
                exists: true,
                square: 'd7',
                piece: 'n',
                safeMoves: ['Nb6', 'Nf8'],
                summary: 'Your knight on d7 is passive; reroute safely with Nb6 or Nf8.'
            }
        }
    });
    const uaf01Bad = auditBriefReply('Your knight on d7 can reroute with Nb6, or you can push a5 on the queenside.', {
        fen: BA8_G2_FEN, playerColor: 'b', brief: uaf01Brief
    });
    assert.equal(uaf01Bad.ok, false);
    assert.ok(uaf01Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /\ba5\b/.test(v.fix)),
        `Expected UNVERIFIED_MOVE_ADDED for a5, got ${JSON.stringify(uaf01Bad.violations)}`);

    const uaf01Good = auditBriefReply('Your knight on d7 is a bit cramped—try activating it via Nb6 or Nf8.', {
        fen: BA8_G2_FEN, playerColor: 'b', brief: uaf01Brief
    });
    assert.equal(uaf01Good.ok, true, `Faithful rewrite of uaf_01 should pass: ${JSON.stringify(uaf01Good.violations)}`);

    // 3. uaf_06: hallucinated Bf5 / Kg2
    const uaf06Fen = '8/pp3kpp/2p1b3/3p4/2PP4/3N2P1/PP3P1P/6K1 w - - 0 30';
    const uaf06Brief = buildCoachingBrief({
        fen: uaf06Fen,
        playerColor: 'w',
        question: 'How is my knight on d3?',
        causal: {
            topicPieceAnalysis: {
                exists: true,
                square: 'd3',
                piece: 'n',
                safeMoves: ['Ne5+', 'Nc5'],
                summary: 'Your knight on d3 is active and can jump to e5 or c5.'
            }
        }
    });
    const uaf06Bad = auditBriefReply('Your knight on d3 is strong—you can also play Bf5 or Kg2 next.', {
        fen: uaf06Fen, playerColor: 'w', brief: uaf06Brief
    });
    assert.equal(uaf06Bad.ok, false);
    assert.ok(uaf06Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /Bf5/.test(v.fix)));
    assert.ok(uaf06Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /Kg2/.test(v.fix)));

    // 4. ues_05: hallucinated pawn push a4
    const ues05Fen = 'r1bqkb1r/5p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    const ues05Brief = buildCoachingBrief({
        fen: ues05Fen,
        playerColor: 'w',
        question: 'Where should my c3 knight aim?',
        revealPolicy: 'direct',
        causal: {
            knightOutpost: {
                square: 'd5',
                summary: 'Your knight on c3 should aim for the d5 outpost — no enemy pawn can chase it away.'
            }
        }
    });
    const ues05Bad = auditBriefReply('Aim your knight on c3 for the d5 outpost, and try a4 next.', {
        fen: ues05Fen, playerColor: 'w', brief: ues05Brief
    });
    assert.equal(ues05Bad.ok, false);
    assert.ok(ues05Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /\ba4\b/.test(v.fix)),
        `Expected UNVERIFIED_MOVE_ADDED for a4, got ${JSON.stringify(ues05Bad.violations)}`);

    // 5. game_beginner_650: hallucinated Qe7
    const beg650Fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
    const beg650Brief = buildCoachingBrief({
        fen: beg650Fen,
        playerColor: 'b',
        question: 'What should I play here?',
        revealPolicy: 'direct',
        causal: {
            bestMove: { san: 'Nf6', uci: 'g8f6', reason: 'develops your knight and challenges e4' }
        }
    });
    const beg650Bad = auditBriefReply('Play Nf6 to develop cleanly, or consider Qe7 to guard e5.', {
        fen: beg650Fen, playerColor: 'b', brief: beg650Brief
    });
    assert.equal(beg650Bad.ok, false);
    assert.ok(beg650Bad.violations.some(v => v.code === 'UNVERIFIED_MOVE_ADDED' && /Qe7/.test(v.fix)),
        `Expected UNVERIFIED_MOVE_ADDED for Qe7, got ${JSON.stringify(beg650Bad.violations)}`);
});

test('v10 Upgrade 3B: UNVERIFIED_SQUARE_ADDED catches g1 (uep_02) and e5 (af_01) while passing whitelisted squares', () => {
    // 1. uep_02: hallucinated g1
    const uep02Brief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        question: 'Was Ba6 good?',
        playedMove: { san: 'Ba6', from: 'c4', to: 'a6', piece: 'b', color: 'w' },
        causal: {
            verdict: 'blunder',
            deltaCp: -320,
            refutation: { firstMove: 'bxa6', summary: 'Black plays bxa6, winning your bishop on a6.', losesPiece: { square: 'a6' } }
        }
    });
    const uep02Bad = auditBriefReply('No, Ba6 loses your bishop on a6 to bxa6, while your king waits near g1.', {
        fen: AFTER_HANG_BISHOP_FEN, playerColor: 'w', brief: uep02Brief
    });
    assert.equal(uep02Bad.ok, false);
    assert.ok(uep02Bad.violations.some(v => v.code === 'UNVERIFIED_SQUARE_ADDED' && /\bg1\b/.test(v.fix)),
        `Expected UNVERIFIED_SQUARE_ADDED for g1, got ${JSON.stringify(uep02Bad.violations)}`);

    const uep02Good = auditBriefReply('No, Ba6 drops your bishop on a6 right away because Black simply takes with bxa6.', {
        fen: AFTER_HANG_BISHOP_FEN, playerColor: 'w', brief: uep02Brief
    });
    assert.equal(uep02Good.ok, true, `Whitelisted squares a6/c4 should pass: ${JSON.stringify(uep02Good.violations)}`);

    // 2. af_01: hallucinated e5
    const af01Brief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'What about my knight on d7?',
        steering: { topic: { intent: 'piece_question', focusSquare: 'd7', focusPiece: { type: 'n', color: 'b', square: 'd7' } } },
        causal: {
            topicPieceAnalysis: {
                exists: true,
                square: 'd7',
                piece: 'n',
                safeMoves: ['Nb6', 'Nf8'],
                summary: 'Your knight on d7 is passive; reroute via b6 or f8.'
            }
        }
    });
    const af01Bad = auditBriefReply('Your knight on d7 is passive right now—look to pressure e5 instead.', {
        fen: BA8_G2_FEN, playerColor: 'b', brief: af01Brief
    });
    assert.equal(af01Bad.ok, false);
    assert.ok(af01Bad.violations.some(v => v.code === 'UNVERIFIED_SQUARE_ADDED' && /\be5\b/.test(v.fix)),
        `Expected UNVERIFIED_SQUARE_ADDED for e5, got ${JSON.stringify(af01Bad.violations)}`);
});

test('v10 Upgrade 3C: UNVERIFIED_MOTIF_ADDED catches fake pin (game_intermediate_1150, game_club_1500) & fake fork (uep_04) while allowing negated & verified motifs', () => {
    const clubFen = 'r2q1rk1/pp3ppp/2n2n2/2bp4/8/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 12';
    const noPinBrief = buildCoachingBrief({
        fen: clubFen,
        playerColor: 'w',
        question: 'What should I watch out for?',
        causal: {
            verdict: 'solid',
            nullMoveThreat: { isRealThreat: false },
            verifiedFacts: ['Your knight on f3 guards the center cleanly.']
        }
    });
    assert.equal(noPinBrief.allowedWhitelist.motifs.has('pin'), false);
    assert.equal(noPinBrief.allowedWhitelist.motifs.has('fork'), false);

    // Fake "pin" (game_intermediate_1150 / game_club_1500)
    const fakePin = auditBriefReply('Watch out—their bishop pins your knight on f3 right now.', {
        fen: clubFen, playerColor: 'w', brief: noPinBrief
    });
    assert.equal(fakePin.ok, false);
    assert.ok(fakePin.violations.some(v => v.code === 'UNVERIFIED_MOTIF_ADDED' && /pin/i.test(v.fix)),
        `Expected UNVERIFIED_MOTIF_ADDED for fake pin, got ${JSON.stringify(fakePin.violations)}`);

    // Negated "not pinned" MUST PASS cleanly!
    const negatedPin = auditBriefReply('Your knight on f3 is not pinned, so it can move freely.', {
        fen: clubFen, playerColor: 'w', brief: noPinBrief
    });
    assert.equal(negatedPin.violations.some(v => v.code === 'UNVERIFIED_MOTIF_ADDED'), false,
        `Negated "not pinned" must NOT trigger UNVERIFIED_MOTIF_ADDED: ${JSON.stringify(negatedPin.violations)}`);

    // Fake "fork" (uep_04)
    const fakeFork = auditBriefReply('Watch out—their knight threatens a fork against your pieces near f3.', {
        fen: clubFen, playerColor: 'w', brief: noPinBrief
    });
    assert.equal(fakeFork.ok, false);
    assert.ok(fakeFork.violations.some(v => v.code === 'UNVERIFIED_MOTIF_ADDED' && /fork/i.test(v.fix)),
        `Expected UNVERIFIED_MOTIF_ADDED for fake fork, got ${JSON.stringify(fakeFork.violations)}`);

    // Negated "no fork" passes cleanly!
    const negatedFork = auditBriefReply('There is no fork on the board right now, so your f3 knight is safe.', {
        fen: clubFen, playerColor: 'w', brief: noPinBrief
    });
    assert.equal(negatedFork.violations.some(v => v.code === 'UNVERIFIED_MOTIF_ADDED'), false);

    // Verified motif ("pin" IS in causalFacts) passes cleanly!
    const realPinBrief = buildCoachingBrief({
        fen: clubFen,
        playerColor: 'w',
        question: 'Why is my f3 knight stuck?',
        causal: {
            verifiedFacts: ['Their bishop pins your knight on f3 to your queen.']
        }
    });
    assert.equal(realPinBrief.allowedWhitelist.motifs.has('pin'), true);
    const verifiedPinOk = auditBriefReply('Their bishop pins your knight on f3 right now.', {
        fen: clubFen, playerColor: 'w', brief: realPinBrief
    });
    assert.equal(verifiedPinOk.violations.some(v => v.code === 'UNVERIFIED_MOTIF_ADDED'), false);
});

test('v10 Upgrade 4: ct_01 Minimal T2 leads cleanly with "Avoid Bxg2" (zero RECOMMENDED_BLUNDER) & realizeDebrief zero-blunder + humanized ply', () => {
    // 4a. ct_01 Minimal T2: NEVER triggers TRUTH_GATE_TACTICAL_BLUNDER / RECOMMENDED_BLUNDER!
    const ct01T2Brief = buildCoachingBrief({
        fen: BA8_G2_FEN,
        playerColor: 'b',
        question: 'why?',
        steering: { topic: { intent: 'why_followup' }, followUpDepth: 2 },
        causal: {
            counterfactual: {
                askedSan: 'Bxg2',
                askedUci: 'a8g2',
                verdict: 'blunder',
                inheritedFromPriorTurn: true,
                refutationSummary: 'Because taking on g2 with the bishop allows White to play Kxg2 and win your bishop cleanly.',
                secondTurnDepth: 'Because taking on g2 with the bishop allows White to play Kxg2 and win your bishop cleanly.'
            }
        }
    });
    const ct01T2Reply = realizeCoachingBrief(ct01T2Brief, { fen: BA8_G2_FEN, playerColor: 'b', question: 'why?' });
    assert.match(ct01T2Reply, /^Avoid Bxg2 — after Bxg2,/);
    const recMoves = extractRecommendedMoves(ct01T2Reply, new Chess(BA8_G2_FEN), 'b');
    assert.equal(recMoves.length, 0, `ct_01 T2 must NOT recommend Bxg2, extracted: ${JSON.stringify(recMoves)}`);
    const truthViols = chessTruthViolations(ct01T2Reply, BA8_G2_FEN, '', 'b');
    assert.equal(truthViols.length, 0, `ct_01 T2 must have ZERO truth violations: ${JSON.stringify(truthViols)}`);
    const ct01Audit = auditBriefReply(ct01T2Reply, { fen: BA8_G2_FEN, playerColor: 'b', brief: ct01T2Brief });
    assert.equal(ct01Audit.ok, true, `ct_01 T2 must pass auditBriefReply: ${JSON.stringify(ct01Audit.violations)}`);

    // 4b. realizeDebrief & buildDebriefBrief: zero-blunder game_club_1500 phrasing & ply 15 -> around move 8
    const zeroBlunderDebrief = {
        biggestMistake: null,
        turningPoints: [{
            ply: 15,
            moveNumber: 8,
            rawSan: 'Nxe5',
            kind: 'player_breakthrough',
            summary: 'Key moment: your strongest turning point was Nxe5 (ply 15).'
        }],
        rootCause: null,
        takeawayHabit: 'Keep coordinating your pieces before launching flank pushes.'
    };
    const zeroReply = realizeDebrief(zeroBlunderDebrief, null, {
        result: { over: false },
        playerColor: 'w',
        question: 'Give me a post-game debrief'
    });
    assert.match(zeroReply, /Clean, disciplined game with no major blunders!/);
    assert.match(zeroReply, /around move 8/i);
    assert.doesNotMatch(zeroReply, /\bply\s*\d+\b/i, `Must NEVER show raw "ply N" in prose: "${zeroReply}"`);

    const zeroBrief = buildDebriefBrief({
        debrief: zeroBlunderDebrief,
        playerColor: 'w',
        question: 'Give me a post-game debrief'
    });
    assert.match(zeroBrief.briefText, /Clean, disciplined game with no major blunders!/);
    assert.match(zeroBrief.briefText, /around move 8/i);
    assert.doesNotMatch(zeroBrief.briefText, /\bply\s*\d+\b/i);
    assert.equal(zeroBrief.verifiedDraft, zeroBrief.realizedFallback);
});

test('v10 Upgrade 5: auditBriefReply latency benchmark with full v10 whitelist gates stays < 2.0 ms avg', () => {
    const ut05Fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const ues05Fen = 'r1bqkb1r/5p1p/p1np1p2/1p2p3/4P3/N1N5/PPP2PPP/R2QKB1R w KQkq - 0 10';
    const clubFen = 'r2q1rk1/pp3ppp/2n2n2/2bp4/8/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 12';

    const b1 = buildCoachingBrief({
        fen: ut05Fen, playerColor: 'w', question: 'What is the tactic?', revealPolicy: 'direct',
        causal: { bestMove: { san: 'Bxf7+', uci: 'c4f7', reason: 'forces Bxf7+, Ke7, Nd5#' }, verifiedFacts: ['Bxf7+ leads to forced checkmate: Bxf7+, Ke7, Nd5#.'] }
    });
    const b2 = buildCoachingBrief({
        fen: ues05Fen, playerColor: 'w', question: 'Where should my c3 knight aim?', revealPolicy: 'direct',
        causal: { knightOutpost: { square: 'd5', summary: 'Your knight on c3 should aim for the d5 outpost.' } }
    });
    const b3 = buildCoachingBrief({
        fen: clubFen, playerColor: 'w', question: 'What should I watch for?',
        causal: { verifiedFacts: ['Your knight on f3 guards the center cleanly.'] }
    });
    const b4 = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN, beforeFen: BEFORE_HANG_BISHOP_FEN, playerColor: 'w', question: 'Was Ba6 good?',
        playedMove: { san: 'Ba6', from: 'c4', to: 'a6', piece: 'b', color: 'w' },
        causal: { verdict: 'blunder', deltaCp: -320, refutation: { firstMove: 'bxa6', summary: 'Black plays bxa6, winning your bishop on a6.' } }
    });

    const v10Samples = [
        ['Play Bxf7+! After Qd8, follow up with Nd5# for checkmate.', ut05Fen, 'w', { brief: b1 }],
        ['Go for Bxf7+ right away—after Ke7, Nd5# finishes with checkmate!', ut05Fen, 'w', { brief: b1 }],
        ['Aim your knight on c3 for the d5 outpost, and try a4 next.', ues05Fen, 'w', { brief: b2 }],
        ['Your knight on c3 has a great target on d5.', ues05Fen, 'w', { brief: b2 }],
        ['Watch out—their bishop pins your knight on f3 right now.', clubFen, 'w', { brief: b3 }],
        ['Your knight on f3 is not pinned and guards the center nicely.', clubFen, 'w', { brief: b3 }],
        ['No, Ba6 loses your bishop on a6 to bxa6, while your king sits on g1.', AFTER_HANG_BISHOP_FEN, 'w', { brief: b4 }],
        ['No, Ba6 drops your bishop on a6 because Black plays bxa6.', AFTER_HANG_BISHOP_FEN, 'w', { brief: b4 }]
    ];

    // Warmup
    for (const [txt, f, col, extra] of v10Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...extra });

    const t0 = performance.now();
    const iters = 25;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col, extra] of v10Samples) {
            auditBriefReply(txt, { fen: f, playerColor: col, ...extra });
        }
    }
    const v10AvgMs = (performance.now() - t0) / (iters * v10Samples.length);
    assert.ok(v10AvgMs < 2.0, `Expected v10 auditBriefReply avg < 2.0 ms, got ${v10AvgMs.toFixed(3)} ms`);
});

// ============================================================================
// 13. v11 Final Precision & Latency Tests (All General Architectural Fixes)
// ============================================================================

test('v11 Fix 2: Player blunder side-inversion guard (ct_02 Bxg2?? on opponent turn)', async () => {
    const ct02Before = 'b5r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1P1/2R3K1 b - - 1 3';
    const ct02Fen = '6r1/3nkp2/4p3/1P2P3/3P2p1/4P1P1/4B1b1/2R3K1 w - - 0 4';
    const dt = new DialogueTracker();

    // T0: Player asks "I just grabbed their g2 pawn with my bishop — was that good?"
    const st0 = dt.steeringDirective(ct02Fen, 'I just grabbed their g2 pawn with my bishop — was that good?', {
        beforeFen: ct02Before,
        playerColor: 'b'
    });
    const c0 = await probeCausalTruth({
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        question: 'I just grabbed their g2 pawn with my bishop — was that good?',
        topic: st0.topic
    });
    assert.equal(c0.playedBy, 'player');
    assert.equal(c0.verdict, 'blunder');
    assert.equal(c0.counterfactual, null, 'Must NOT treat opponent refutation Kxg2 as a player counterfactual');

    const b0 = buildCoachingBrief({
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        question: 'I just grabbed their g2 pawn with my bishop — was that good?',
        causal: c0,
        steering: st0
    });
    assert.match(b0.verifiedDraft, /^No,\s+Bxg2\s+is\s+a\s+blunder/i);
    assert.match(b0.verifiedDraft, /White\s+plays\s+Kxg2/i);
    assert.doesNotMatch(b0.verifiedDraft, /Kxg2\s+works\s+well|you\s+win\s+it/i);

    // Even if a caller passes opponent's bestMoves[0] (Kxg2) in causal.bestMove, realizeCoachingBrief must NOT recommend Kxg2!
    const poisonedBrief = buildCoachingBrief({
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        question: 'Was that good?',
        causal: {
            verdict: 'blunder',
            playedBy: 'player',
            bestMove: { san: 'Kxg2', uci: 'g1g2' },
            refutation: { firstMove: 'Kxg2', summary: 'White plays Kxg2, winning your bishop on g2.' },
            counterfactual: { askedSan: 'Kxg2', verdict: 'winning_tactic' }
        }
    });
    assert.match(poisonedBrief.verifiedDraft, /blunder/i);
    assert.match(poisonedBrief.verifiedDraft, /White\s+plays\s+Kxg2/i);
    assert.doesNotMatch(poisonedBrief.verifiedDraft, /Kxg2\s+works\s+well|Kxg2\s+was\s+much\s+stronger/i);

    // T1: "why?" explains from Black's POV — NEVER "You win it"
    dt.recordTurn(ct02Fen, {
        userQuestion: 'I just grabbed their g2 pawn with my bishop — was that good?',
        coachReply: b0.verifiedDraft,
        topic: st0.topic,
        causal: c0
    });
    const st1 = dt.steeringDirective(ct02Fen, 'why?', { beforeFen: ct02Before, playerColor: 'b' });
    const c1 = await probeCausalTruth({
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        question: 'why?',
        topic: st1.topic,
        priorCandidateMove: st1.priorCandidateMove
    });
    const b1 = buildCoachingBrief({
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        question: 'why?',
        causal: c1,
        steering: st1,
        turnIndex: 1
    });
    assert.match(b1.verifiedDraft, /White\s+plays\s+Kxg2/i);
    assert.match(b1.verifiedDraft, /your\s+bishop/i);
    assert.doesNotMatch(b1.verifiedDraft, /you\s+win\s+it/i);

    // auditBriefReply flags BLUNDER_SIDE_INVERSION on flipped replies & passes clean refutation
    const badRecAudit = auditBriefReply('Kxg2 works well here—key idea: support your g4 pawn.', {
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        causal: c0
    });
    assert.equal(badRecAudit.ok, false);
    assert.ok(badRecAudit.violations.some(v => v.code === 'BLUNDER_SIDE_INVERSION'),
        `Expected BLUNDER_SIDE_INVERSION, got ${JSON.stringify(badRecAudit.violations)}`);

    const badWinAudit = auditBriefReply("Because their king on g1 guards g2 but can't protect the bishop. You win it for free!", {
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        causal: c0
    });
    assert.equal(badWinAudit.ok, false);
    assert.ok(badWinAudit.violations.some(v => v.code === 'BLUNDER_SIDE_INVERSION'),
        `Expected BLUNDER_SIDE_INVERSION on "You win it for free!", got ${JSON.stringify(badWinAudit.violations)}`);

    const cleanAudit = auditBriefReply('No, Bxg2 is a blunder — White plays Kxg2, winning your bishop on g2.', {
        fen: ct02Fen,
        beforeFen: ct02Before,
        playerColor: 'b',
        causal: c0
    });
    assert.equal(cleanAudit.ok, true, `Clean ct_02 refutation must pass, got ${JSON.stringify(cleanAudit.violations)}`);
});

test('v11 Fix 3: Player recommendations must be legal for me (no oppLegalSans excuse) & threat questions surface nullMoveThreat', () => {
    // 3a. game_club_1500 ply 20 (White to move): Be7 is legal ONLY for Black, NOT White!
    const club20Fen = 'r2q1rk1/pp3ppp/2n1bn2/2bp2B1/8/2N2NP1/PP2PPBP/R2Q1RK1 w - - 2 11';
    const illegalOppRec = auditBriefReply('Yes, try playing Be7 next, which targets the d5 pawn.', {
        fen: club20Fen,
        playerColor: 'w'
    });
    assert.equal(illegalOppRec.ok, false);
    assert.ok(illegalOppRec.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for White "try playing Be7", got ${JSON.stringify(illegalOppRec.violations)}`);

    // Opponent-attributed Be7 passes cleanly!
    const validOppBe7 = auditBriefReply('Watch out for Black playing Be7 to break the pin.', {
        fen: club20Fen,
        playerColor: 'w'
    });
    assert.equal(validOppBe7.ok, true, `Expected valid opponent Be7 to pass, got ${JSON.stringify(validOppBe7.violations)}`);

    // 3b. game_club_1500 ply 24: "What is Black threatening after Qd8?" MUST include nullMoveThreat.summary even if topicPieceAnalysis exists!
    const club24Fen = 'r2q1rk1/pp3ppp/2n1b3/2bN4/8/5NP1/PP2PPBP/R2Q1RK1 w - - 1 13';
    const threatBrief = buildCoachingBrief({
        fen: club24Fen,
        playerColor: 'w',
        question: 'What is Black threatening after Qd8?',
        steering: {
            topic: { intent: 'threat_question', focusSquare: 'd5' },
            primaryFocus: { piece: { type: 'n', color: 'w', square: 'd5' }, square: 'd5', label: 'your knight on d5' }
        },
        causal: {
            topicPieceAnalysis: {
                exists: true,
                square: 'd5',
                isPlayerPiece: true,
                type: 'n',
                label: 'your knight on d5',
                attackedBy: [{ square: 'd8', type: 'q' }],
                defendedBy: [{ square: 'f3', type: 'n' }]
            },
            nullMoveThreat: {
                isRealThreat: true,
                firstMove: 'Qxd5',
                summary: 'Black plays Qxd5, winning your knight on d5 because it lacks enough defenders.'
            }
        }
    });
    assert.match(threatBrief.verifiedDraft, /Qxd5/i);
    assert.match(threatBrief.verifiedDraft, /knight\s+on\s+d5/i);
    assert.doesNotMatch(threatBrief.verifiedDraft, /^Your knight on d5 is under attack \(though it is defended\)\.?$/i);
});

test('v11 Fix 4: Candidate move dest excuse requires move mention; catches bare "the rook on d8" (co_07)', () => {
    const co07Fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 31';
    const barePhantomRook = auditBriefReply(
        'That capture gets you out of check and sets up a big threat on the next move—keep eye on the rook on d8.',
        { fen: co07Fen, playerColor: 'w' }
    );
    assert.equal(barePhantomRook.ok, false);
    assert.ok(barePhantomRook.violations.some(v => v.code === 'PHANTOM_PIECE_ON_SQUARE'),
        `Expected PHANTOM_PIECE_ON_SQUARE on bare "the rook on d8", got ${JSON.stringify(barePhantomRook.violations)}`);

    // When Rd8 IS explicitly mentioned in the same sentence, "the rook on d8" is legitimately excused!
    const validAfterRd8 = auditBriefReply(
        'After Rd8#, the rook on d8 delivers immediate back-rank checkmate.',
        { fen: co07Fen, playerColor: 'w' }
    );
    assert.equal(validAfterRd8.ok, true, `Expected post-Rd8 sentence to pass, got ${JSON.stringify(validAfterRd8.violations)}`);
});

test('v11 Fix 5: Blocked rook pronoun reference & queen-file mismatch (af_10 T3)', () => {
    // Black Ra8 is blocked by Bc8; White Qc2 is on the c-file, NOT the d-file!
    const af10Fen = 'r1b3k1/pp3ppp/2n1pn2/q1b5/2p2B2/P1N1PN2/1PQ1BPPP/3R2K1 b - - 0 13';
    const af10Lie = auditBriefReply(
        "Both are good, but start with the d-file—your rook there can immediately challenge their queen. Once that's settled, your queenside push will have more impact.",
        { fen: af10Fen, playerColor: 'b' }
    );
    assert.equal(af10Lie.ok, false);
    assert.ok(af10Lie.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM for blocked rook on d-file, got ${JSON.stringify(af10Lie.violations)}`);
    assert.ok(af10Lie.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for White queen not on d-file, got ${JSON.stringify(af10Lie.violations)}`);

    // Zero false positive when Black's rook IS on d8 and White's queen IS on d2!
    const validDfileFen = '3r2k1/pp3ppp/2n1pn2/q1b5/2p2B2/P1N1PN2/1P1QBPPP/3R2K1 b - - 0 13';
    const validDfile = auditBriefReply(
        'Start with the d-file—your rook there can immediately challenge their queen.',
        { fen: validDfileFen, playerColor: 'b' }
    );
    assert.equal(validDfile.ok, true, `Expected valid d-file rook + queen to pass, got ${JSON.stringify(validDfile.violations)}`);
});

test('v11 Fix 6: CHESS_RULES_ABSURDITY ("queen in check"), phantom enemy attack, clean ec_03 pin & rh_05 pin polarity', async () => {
    const ec03Fen = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4P2q/PP1BQP1P/1K1R3R b - - 0 1';

    // 6a. "White's queen in check" -> CHESS_RULES_ABSURDITY
    const queenInCheck = auditBriefReply(
        "So Qf5+ is safer and more powerful because it keeps White's queen in check.",
        { fen: ec03Fen, playerColor: 'b' }
    );
    assert.equal(queenInCheck.ok, false);
    assert.ok(queenInCheck.violations.some(v => v.code === 'CHESS_RULES_ABSURDITY'),
        `Expected CHESS_RULES_ABSURDITY, got ${JSON.stringify(queenInCheck.violations)}`);

    // 6b. rh_05 phantom enemy attack: White has NO piece attacking c6!
    const phantomAttackC6 = auditBriefReply(
        "Look for the pinned pawn on e3—don't let White use that to attack your knight on c6.",
        { fen: ec03Fen, playerColor: 'b' }
    );
    assert.equal(phantomAttackC6.ok, false);
    assert.ok(phantomAttackC6.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE on phantom White attack on c6, got ${JSON.stringify(phantomAttackC6.violations)}`);

    // True enemy attack passes cleanly (White's queen on e2 attacks nothing on c6, but Black's Re8 DOES attack e3 -> from White's POV, Black attacks White's pawn on e3!)
    const realAttackE3 = auditBriefReply(
        'Watch out—Black threatens your pawn on e3 right now.',
        { fen: ec03Fen, playerColor: 'w' }
    );
    assert.equal(realAttackE3.ok, true, `Expected real attack on e3 to pass, got ${JSON.stringify(realAttackE3.violations)}`);

    // 6c. ec_03 T2 ("wait why can their pawn not just take my knight back?") leads cleanly with e3->Qe2 pin & Rxe2 without Qd3!
    const dt = new DialogueTracker();
    const stEc = dt.steeringDirective(ec03Fen, 'wait why can their pawn not just take my knight back?', { playerColor: 'b' });
    const cEc = await probeCausalTruth({
        fen: ec03Fen,
        playerColor: 'b',
        question: 'wait why can their pawn not just take my knight back?',
        topic: stEc.topic,
        priorCandidateMove: 'Nxd4'
    });
    const bEc = buildCoachingBrief({
        fen: ec03Fen,
        playerColor: 'b',
        question: 'wait why can their pawn not just take my knight back?',
        causal: cEc,
        steering: stEc,
        turnIndex: 2
    });
    assert.match(bEc.verifiedDraft, /pinned\s+to\s+their\s+queen/i);
    assert.match(bEc.verifiedDraft, /Rxe2/);
    assert.doesNotMatch(bEc.verifiedDraft, /\bQd3\b/, `ec_03 T2 must NOT mix in Qd3: "${bEc.verifiedDraft}"`);

    // 6d. rh_05 T0 (hint-first with enemyRelativePins) states offensive polarity cleanly without spoiling move!
    const bRh = buildCoachingBrief({
        fen: ec03Fen,
        playerColor: 'b',
        question: 'What pattern should I look for here?',
        causal: {
            enemyRelativePins: [{ pinner: 'e8', pinnerType: 'r', pinned: 'e3', pinnedType: 'p', behind: 'e2', behindType: 'q' }],
            bestMove: { san: 'Nxd4', uci: 'c6d4' },
            nullMoveThreat: { isRealThreat: true, summary: 'White seizes the initiative with Bc3.' }
        },
        revealPolicy: 'hint'
    });
    assert.match(bRh.verifiedDraft, /pinned\s+pawn\s+on\s+e3/i);
    assert.match(bRh.verifiedDraft, /tactical\s+opportunity/i);
    assert.doesNotMatch(bRh.verifiedDraft, /\bNxd4\b/, 'Hint-first must not spoil Nxd4');
    const rhAudit = auditBriefReply(bRh.verifiedDraft, { fen: ec03Fen, playerColor: 'b', brief: bRh });
    assert.equal(rhAudit.ok, true, `rh_05 verifiedDraft must pass auditBriefReply, got ${JSON.stringify(rhAudit.violations)}`);
});

test('v11 Fix 7: Time-trouble concrete move (uep_03), Plain-English follow-up (uep_05 T2), & Root-cause anti-repetition (game_intermediate_1150)', async () => {
    // 7a. uep_03: time_trouble gives concrete best move immediately in 1 ultra-short sentence
    const uep03Fen = '3r2k1/pp3ppp/4p3/3p4/3P4/4PN2/PP3PPP/2R3K1 w - - 0 28';
    const ttBrief = buildCoachingBrief({
        fen: uep03Fen,
        playerColor: 'w',
        question: '8 seconds left!! What is the one thing I do right now?!',
        revealPolicy: 'hint',
        emotionalState: { state: 'time_trouble', tone: 'urgent', verbosityCapWords: 18, allowQuestions: false },
        causal: { bestMove: { san: 'Kf1', uci: 'g1f1', reason: 'activates your king safely' } }
    });
    assert.match(ttBrief.verifiedDraft, /^Play\s+Kf1\b/);
    assert.ok(ttBrief.verifiedDraft.split(/\s+/).length <= 14, `Time trouble draft too long: "${ttBrief.verifiedDraft}"`);
    const ttAudit = auditBriefReply(ttBrief.verifiedDraft, { fen: uep03Fen, playerColor: 'w', brief: ttBrief });
    assert.equal(ttAudit.ok, true, `Time trouble draft must pass auditBriefReply, got ${JSON.stringify(ttAudit.violations)}`);

    // 7b. uep_05 T2: "huh?? speak english pls, why cant i take there?" reuses prior Nxe5 refutation in pure plain English (ZERO raw SAN!)
    const uep05Fen = 'r1bqkbnr/ppp2ppp/2np4/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
    const dt = new DialogueTracker();
    const st0 = dt.steeringDirective(uep05Fen, 'Can I take their e5 pawn with Nxe5?', { playerColor: 'w' });
    const c0 = await probeCausalTruth({ fen: uep05Fen, playerColor: 'w', question: 'Can I take their e5 pawn with Nxe5?', topic: st0.topic });
    const b0 = buildCoachingBrief({ fen: uep05Fen, playerColor: 'w', question: 'Can I take their e5 pawn with Nxe5?', causal: c0, steering: st0 });
    dt.recordTurn(uep05Fen, { userQuestion: 'Can I take their e5 pawn with Nxe5?', coachReply: b0.verifiedDraft, topic: st0.topic, causal: c0 });

    const st1 = dt.steeringDirective(uep05Fen, 'huh?? speak english pls, why cant i take there?', { playerColor: 'w' });
    const c1 = await probeCausalTruth({
        fen: uep05Fen,
        playerColor: 'w',
        question: 'huh?? speak english pls, why cant i take there?',
        topic: st1.topic,
        priorCandidateMove: st1.priorCandidateMove
    });
    const b1 = buildCoachingBrief({
        fen: uep05Fen,
        playerColor: 'w',
        question: 'huh?? speak english pls, why cant i take there?',
        causal: c1,
        steering: st1,
        turnIndex: 1
    });
    assert.match(b1.verifiedDraft, /d-pawn\s+takes\s+on\s+e5/i);
    assert.doesNotMatch(b1.verifiedDraft, /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/,
        `Plain-English verifiedDraft must have ZERO raw SAN: "${b1.verifiedDraft}"`);

    const rawSanPlainAudit = auditBriefReply('After O-O, the line continues Be7 and d4.', {
        fen: uep05Fen,
        playerColor: 'w',
        brief: b1
    });
    assert.equal(rawSanPlainAudit.ok, false);
    assert.ok(rawSanPlainAudit.violations.some(v => v.code === 'JARGON_IN_PLAIN_ENGLISH_REQUEST'),
        `Expected JARGON_IN_PLAIN_ENGLISH_REQUEST on "O-O / Be7", got ${JSON.stringify(rawSanPlainAudit.violations)}`);

    // 7c. Whole-game root-cause anti-repetition (game_intermediate_1150)
    const intPly19Fen = 'r2q1rk1/ppp2ppp/2np4/2bQp3/2P1n1P1/2P2N1P/PP3P2/RNB2RK1 b - - 1 10';
    const repeatedRootCause = 'Pushing h3 and g4 earlier opened the pawn shield around your king.';
    const sharedArc = { rootCauses: [{ causeId: 'king_shield_weakened', summary: repeatedRootCause }], narrativeSummary: repeatedRootCause };
    const ply15Brief = buildCoachingBrief({
        fen: intPly19Fen,
        playerColor: 'w',
        isAutomatic: true,
        gameArc: sharedArc,
        causal: { verdict: 'blunder', playedBy: 'player', refutation: { firstMove: 'Nf6', summary: 'Black plays Nf6, attacking your queen on d5.' } }
    });
    assert.match(ply15Brief.verifiedDraft, /opened\s+the\s+pawn\s+shield/i, 'First occurrence should include root cause');

    const ply19Brief = buildCoachingBrief({
        fen: intPly19Fen,
        playerColor: 'w',
        isAutomatic: true,
        gameArc: sharedArc,
        recentAutoThreats: [{ ply: 15, text: ply15Brief.verifiedDraft }],
        causal: { verdict: 'blunder', playedBy: 'player', refutation: { firstMove: 'Nf6', summary: 'Black plays Nf6, attacking your queen on d5.' } }
    });
    assert.equal(ply19Brief.gameArcLine, '', 'Already-stated rootCauseSummary must NOT repeat verbatim on later plies');
    assert.doesNotMatch(ply19Brief.verifiedDraft, /opened\s+the\s+pawn\s+shield/i);

    // Explicit narrative question ("how did my king get into trouble?") STILL surfaces rootCause!
    const explicitNarrativeBrief = buildCoachingBrief({
        fen: intPly19Fen,
        playerColor: 'w',
        question: 'How did my king get into trouble?',
        gameArc: sharedArc,
        previousReplies: [ply15Brief.verifiedDraft]
    });
    assert.match(explicitNarrativeBrief.gameArcLine, /opened\s+the\s+pawn\s+shield/i);
});

test('v11 Fix 1: auditBriefReply optimized latency stays < 1.2 ms avg', () => {
    const ut05Fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const af10Fen = 'r1b3k1/pp3ppp/2n1pn2/q1b5/2p2B2/P1N1PN2/1PQ1BPPP/3R2K1 b - - 0 13';
    const ec03Fen = '2k1r3/ppp2ppp/2nb4/3p4/3P1P2/4P2q/PP1BQP1P/1K1R3R b - - 0 1';
    const club20Fen = 'r2q1rk1/pp3ppp/2n1bn2/2bp2B1/8/2N2NP1/PP2PPBP/R2Q1RK1 w - - 2 11';

    const samples = [
        ['Play Bxf7+! After Ke7, follow up with Nd5# for checkmate.', ut05Fen, 'w'],
        ['Start with the d-file—your rook there can immediately challenge their queen.', af10Fen, 'b'],
        ["Look for the pinned pawn on e3—don't let White use that to attack your knight on c6.", ec03Fen, 'b'],
        ['Yes, try playing Be7 next, which targets the d5 pawn.', club20Fen, 'w']
    ];
    for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    }
    const avgMs = (performance.now() - t0) / (iters * samples.length);
    assert.ok(avgMs < 1.2, `Expected v11 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// 13. v12 Strategic Concept Fusion, Real-Time Pillar Gates & Hardened Audit
// ============================================================================

test('v12 Strategic Concept + Habit Fusion: OCB, Stalemate Trap, Mate-in-1, Check-Escape, & Plain-English Prophylaxis', () => {
    // 1. Opposite-colored bishops middlegame (avoid trading queens!)
    const ocbFen = 'r4rk1/pp2qppp/2p5/3p4/3P4/2P1B3/PP2QPPP/R4RK1 w - - 0 15';
    const ocbWithBlackLightB = 'r4rk1/pp2qppp/2p1b3/3p4/3P4/2P1B3/PP2QPPP/R4RK1 w - - 0 15';
    // White has dark-squared bishop on e3? Wait: e3=(4,2)->even->dark; c8/e6? e6=(4,5)->odd->light! So Be3 (dark) vs Be6 (light) = opposite-colored bishops!
    const ocbBrief = buildCoachingBrief({
        fen: ocbWithBlackLightB,
        playerColor: 'w',
        question: 'Should I keep queens on or trade down?',
        studentEloBand: '1000-1300',
        revealPolicy: 'direct',
        causal: { verdict: 'neutral', bestMove: { uci: 'f1e1', san: 'Rfe1' } }
    });
    assert.equal(ocbBrief.strategic?.primaryConcept?.id, 'opposite_colored_bishops');
    assert.match(ocbBrief.verifiedDraft, /opposite[- ]colored\s+bishops/i);
    assert.match(ocbBrief.verifiedDraft, /heavy\s+pieces|attack/i);
    const ocbMsgs = buildBriefMessages(ocbBrief, { question: 'Should I keep queens on or trade down?' });
    assert.match(ocbMsgs[0].content, /CONCEPT_AND_HABIT:/);

    // 2. Stalemate trap (Qc7 causes stalemate!)
    const staleFen = '7k/8/5Q1K/8/8/8/8/8 w - - 0 50';
    const staleBrief = buildCoachingBrief({
        fen: staleFen,
        playerColor: 'w',
        question: 'Should I play Qg6 here?',
        studentEloBand: '0-600',
        revealPolicy: 'direct',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'f6g7', san: 'Qg7#' },
            counterfactual: { askedSan: 'Qg6', askedUci: 'f6g6', verdict: 'blunder', causesStalemate: true, bestAlternativeSan: 'Qg7#' }
        }
    });
    // Wait: Qg7# is mate in 1 too; test stalemate on a position without mate in 1: White Kf6, Qg5, Black Kh8 -> Qg6 stalemates? No, Kh7 legal; White Kf6, Qf7, Black Kh8 -> Qg6? No; White Kg6, Qf5, Black Kh8 -> Qf7? No; White Kf6, Qe6, Black Kh8 -> Qf7? Let's use exact stalemate position: Black Kh8, White Kf6, Qg5 -> Qg7 is mate; Black Ka8, White Kc7, Qb5 -> Qb6 is stalemate!
    const pureStaleFen = 'k7/2K5/8/1Q6/8/8/8/8 w - - 0 50';
    const pureStaleBrief = buildCoachingBrief({
        fen: pureStaleFen,
        playerColor: 'w',
        question: 'Should I play Qb6 here?',
        studentEloBand: '0-600',
        revealPolicy: 'direct',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'b5a5', san: 'Qa5#' },
            counterfactual: { askedSan: 'Qb6', askedUci: 'b5b6', verdict: 'blunder', causesStalemate: true, bestAlternativeSan: 'Qa6' }
        }
    });
    // Without mate-in-1 (Black Ka8, White Kb6, Qc5 -> Qc6? No; Black Kh8, White Kf7, Qe5 -> Qf6? No; Black Ka8, White Kc6, Qd5 -> Qd6? No; Black Ka8, White Kb5, Qc7 -> Qc6 stalemates? No, Kb8; Black Ka8, White Kc7, Qd6 -> Qb6 stalemates!)
    const noMateStaleFen = 'k7/2K5/3Q4/8/8/8/8/8 w - - 0 50';
    const noMateStaleBrief = buildCoachingBrief({
        fen: noMateStaleFen,
        playerColor: 'w',
        question: 'Should I play Qb6 here?',
        studentEloBand: '0-600',
        revealPolicy: 'direct',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'd6a3', san: 'Qa3#' },
            counterfactual: { askedSan: 'Qb6', askedUci: 'd6b6', verdict: 'blunder', causesStalemate: true }
        }
    });
    // Pure non-mate-in-1 stalemate: Black Ka8, White Kc5, Qb6 -> Kc6 stalemates!
    const exactStaleFen = 'k7/8/1Q6/2K5/8/8/8/8 w - - 0 50';
    const exactStaleBrief = buildCoachingBrief({
        fen: exactStaleFen,
        playerColor: 'w',
        question: 'Should I play Kc6 here?',
        studentEloBand: '0-600',
        revealPolicy: 'direct',
        causal: {
            verdict: 'neutral',
            bestMove: { uci: 'b6a6', san: 'Qa6+' },
            counterfactual: { askedSan: 'Kc6', askedUci: 'c5c6', verdict: 'blunder', causesStalemate: true, bestAlternativeSan: 'Qa6+' }
        }
    });
    assert.equal(exactStaleBrief.strategic?.primaryConcept?.id, 'stalemate_trap');
    assert.match(exactStaleBrief.verifiedDraft, /stalemate/i);
    assert.match(exactStaleBrief.verifiedDraft, /Kc6/);
    assert.ok(exactStaleBrief.allowedWhitelist.motifs.has('stalemate'));

    // 3. Immediate Mate-in-1
    const mate1Fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30';
    const mate1Brief = buildCoachingBrief({
        fen: mate1Fen,
        playerColor: 'w',
        question: 'What should I play here?',
        studentEloBand: '600-1000',
        revealPolicy: 'direct',
        causal: { verdict: 'neutral', playerMateIn1San: 'Rd8#', bestMove: { uci: 'd1d8', san: 'Rd8#' } }
    });
    assert.equal(mate1Brief.strategic?.primaryConcept?.id, 'mate_in_one');
    assert.match(mate1Brief.verifiedDraft, /Rd8#/);
    assert.ok(mate1Brief.allowedWhitelist.motifs.has('checkmate'));

    // 4. Check-Escape Filter (Capture / Block / Run — Bb4+ checks Ke1!)
    const inCheckFen = 'rnbqk1nr/pppp1ppp/8/4p3/1b1PP3/5N2/PPP2PPP/RNBQKB1R w KQkq - 2 3';
    const checkBrief = buildCoachingBrief({
        fen: inCheckFen,
        playerColor: 'w',
        question: 'I am in check, what should I do?',
        studentEloBand: '0-600',
        revealPolicy: 'direct',
        causal: { verdict: 'neutral', bestMove: { uci: 'c2c3', san: 'c3' } }
    });
    assert.equal(checkBrief.strategic?.primaryConcept?.id, 'check_escape_filter');
    assert.match(checkBrief.verifiedDraft, /in\s+check|checking\s+your\s+king/i);
    assert.match(checkBrief.verifiedDraft, /block|castling|c3/i);

    // 5. Plain-English Prophylaxis (h3 stops Bg4)
    const prophFen = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
    const prophBrief = buildCoachingBrief({
        fen: prophFen,
        playerColor: 'w',
        question: 'Why would I play a quiet move like h3 here instead of d4?',
        studentEloBand: '1000-1300',
        revealPolicy: 'clarify',
        flippedTurnTopMoves: [{ san: 'Bg4', uci: 'c8g4' }],
        causal: {
            verdict: 'neutral',
            counterfactual: { askedSan: 'h3', askedUci: 'h2h3', verdict: 'good', comparisonSummary: 'h3 is solid.' }
        }
    });
    assert.equal(prophBrief.strategic?.primaryConcept?.id, 'plain_english_prophylaxis');
    assert.match(prophBrief.verifiedDraft, /\bBg4\b/);
    assert.match(prophBrief.verifiedDraft, /\bh3\b/);
    assert.ok(prophBrief.allowedWhitelist.sans.has('Bg4'));
    assert.ok(prophBrief.allowedWhitelist.sans.has('h3'));
    void ocbFen; void staleBrief; void pureStaleBrief; void noMateStaleBrief;
});

test('v12 Real-Time Pillar Gates: Active Calculation Silence, Clock Habits, Online Psych, Anti-Nagging & Pre-Existing Threat', () => {
    const sampleFen = 'r2q1rk1/pp2ppbp/6p1/n1p5/2BPP1b1/2P1BP2/P3N1PP/R2Q1RK1 w - - 1 12';

    // 1. Active Calculation Silence (userThinkingMs = 14000)
    const calcGate = evaluateCoachingValue({
        fen: sampleFen,
        isAutomatic: true,
        userThinkingMs: 14000,
        causal: { verdict: 'neutral', nullMoveThreat: { isRealThreat: true, gainCp: 220 } }
    });
    assert.equal(calcGate.speak, false);
    assert.equal(calcGate.category, 'silent_calculating');

    // 2. Opening Overthinking (auto clock habit -> must speak!)
    const overthinkEmo = inferEmotionalState({
        clockContext: { timeLeftSec: 425, moveDurationSec: 150, moveNumber: 5 },
        recentChatText: ''
    });
    const overthinkBrief = buildCoachingBrief({
        fen: 'rnbqk2r/ppp1bppp/4pn2/3p4/2PP1B2/2N2N2/PP2PPPP/R2QKB1R b KQkq - 5 5',
        playerColor: 'w',
        isAutomatic: true,
        emotionalState: overthinkEmo,
        causal: { verdict: 'good', deltaCp: -5 }
    });
    assert.equal(overthinkBrief.valueGate.speak, true);
    assert.equal(overthinkBrief.valueGate.category, 'clock_habit');
    assert.match(overthinkBrief.verifiedDraft, /opening\s+move|save\s+that\s+clock\s+time/i);

    // 3. Forced Recapture Time Waste (praises clean recapture + banks clock time!)
    const recapEmo = inferEmotionalState({
        clockContext: { timeLeftSec: 210, moveDurationSec: 90, moveNumber: 19 },
        isRecapture: true,
        recentChatText: ''
    });
    const recapBrief = buildCoachingBrief({
        fen: '6k1/pp3ppp/2n1p3/8/8/2P1PN2/PP3PPP/3R2K1 b - - 0 20',
        playerColor: 'w',
        isAutomatic: true,
        isRecapture: true,
        emotionalState: recapEmo,
        causal: { verdict: 'good', deltaCp: 0, isPlannedTradeOrRecapture: true }
    });
    assert.equal(recapBrief.valueGate.speak, true);
    assert.equal(recapBrief.valueGate.category, 'clock_habit');
    assert.match(recapBrief.verifiedDraft, /good\s+recapture/i);
    assert.match(recapBrief.verifiedDraft, /bank\s+that\s+minute/i);

    // 4. Session Tilt / Rage Queue Reset
    const rageEmo = inferEmotionalState({
        sessionContext: { recentLosses: 3, recentBlunderGames: 2, gamesInLast20Min: 4 },
        recentChatText: "That's three losses in a row and I keep hitting New Game, I'm so tilted."
    });
    const rageBrief = buildCoachingBrief({
        fen: 'r1bqkb1r/p4pp1/2p2n1p/n3p3/4N3/8/PPPPBPPP/RNBQK2R b KQkq - 1 9',
        playerColor: 'w',
        question: "That's three losses in a row and I keep hitting New Game, I'm so tilted.",
        emotionalState: rageEmo,
        causal: { verdict: 'blunder', deltaCp: -350 }
    });
    assert.match(rageBrief.verifiedDraft, /5-minute\s+breather/i);
    assert.doesNotMatch(rageBrief.verifiedDraft, /\?$/);

    // 5. Composure Reset Reality Check (zero generic question!)
    const compEmo = inferEmotionalState({
        evalCp: 65,
        recentChatText: 'I missed an easy mate in 2! I completely threw the game away.'
    });
    const compBrief = buildCoachingBrief({
        fen: '2r2rk1/pp2qppp/2n1p3/3pP3/3P4/2PB1N2/PP3PPP/R2Q1RK1 w - - 0 17',
        playerColor: 'w',
        question: 'I missed an easy mate in 2! I completely threw the game away.',
        emotionalState: compEmo,
        causal: { verdict: 'neutral', bestMove: { uci: 'f1e1', san: 'Re1' } }
    });
    assert.match(compBrief.verifiedDraft, /still\s+completely\s+fine/i);
    assert.doesNotMatch(compBrief.verifiedDraft, /\?$/);

    // 6. Anti-Nagging (repeatedThreat = true -> silent_already_warned)
    const repeatGate = evaluateCoachingValue({
        fen: '3r2k1/1p3ppp/8/p7/8/2P5/PP3PPP/3R2K1 w - - 0 27',
        isAutomatic: true,
        repeatedThreat: true,
        recentCoachMessages: [{ plyAgo: 2, topic: 'back_rank_watch', text: 'Keep half an eye on your back rank while their rook controls the d-file.' }],
        causal: { playedBy: 'opponent', isPreExistingThreat: true, nullMoveThreat: { isRealThreat: true, isMateIn1: true, mateIn: 1, firstMove: 'Rxd1#' } }
    });
    assert.equal(repeatGate.speak, false);
    assert.equal(repeatGate.category, 'silent_already_warned');

    // 7. Routine planned trade / recapture suppression
    const routineRecapGate = evaluateCoachingValue({
        fen: 'r1bqk2r/p1pp1ppp/2p2n2/2b1p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 6',
        playerColor: 'b',
        isAutomatic: true,
        isRecapture: true,
        causal: { verdict: 'good', deltaCp: 5, isPlannedTradeOrRecapture: true }
    });
    assert.equal(routineRecapGate.speak, false);
    assert.equal(routineRecapGate.category, 'silent_planned_trade');
});

test('v12 auditBriefReply Hardening: illegal O-O, in-check illegal Kf2, holding king in check, raw PV dump, allowsMateIn1 & < 1.2 ms avg', () => {
    // 1. Already castled O-O recommendation -> ILLEGAL_RECOMMENDED_MOVE
    const alreadyCastledFen = 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2NB1N2/PP3PPP/R1BQ1RK1 w - - 1 9';
    const illegalCastle = auditBriefReply('Play O-O to tuck your king safely and connect your rooks.', {
        fen: alreadyCastledFen,
        playerColor: 'w'
    });
    assert.equal(illegalCastle.ok, false);
    assert.ok(illegalCastle.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for O-O when already castled, got: ${JSON.stringify(illegalCastle.violations)}`);

    const illegalCastlePhrase = auditBriefReply('You should castle kingside right away for safety.', {
        fen: alreadyCastledFen,
        playerColor: 'w'
    });
    assert.equal(illegalCastlePhrase.ok, false);
    assert.ok(illegalCastlePhrase.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'));

    // 2. Illegal move while in check (Kf2 is illegal when Bb4 checks Ke1? Wait: Ke1 in check from Bb4 — Kf2 is legal if not attacked, let's use Qe2+ checking Ke1 where Kf2 IS illegal because Qe2 attacks f2!)
    const inCheckByQueenFen = '4k3/8/8/8/8/8/4qPPP/4K2R w K - 0 1';
    const illegalInCheck = auditBriefReply('Play Kf2 to step out of check safely.', {
        fen: inCheckByQueenFen,
        playerColor: 'w'
    });
    assert.equal(illegalInCheck.ok, false);
    assert.ok(illegalInCheck.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for Kf2 while in check from Qe2, got: ${JSON.stringify(illegalInCheck.violations)}`);

    // Legal check capture Kxe2 PASSES!
    const legalInCheck = auditBriefReply('Play Kxe2 to capture the checking queen.', {
        fen: inCheckByQueenFen,
        playerColor: 'w'
    });
    assert.equal(legalInCheck.ok, true, `Expected legal Kxe2 to pass, got: ${JSON.stringify(legalInCheck.violations)}`);

    // 3. False "holding king in check" when neither king is in check -> CHESS_RULES_ABSURDITY
    const holdCheck = auditBriefReply('Your bishop on d3 is holding their king in check across the board.', {
        fen: alreadyCastledFen,
        playerColor: 'w'
    });
    assert.equal(holdCheck.ok, false);
    assert.ok(holdCheck.violations.some(v => v.code === 'CHESS_RULES_ABSURDITY'),
        `Expected CHESS_RULES_ABSURDITY for holding king in check, got: ${JSON.stringify(holdCheck.violations)}`);

    // 4. Raw PV Dump & Internal Telemetry -> RAW_PV_DUMP
    const rawPv = auditBriefReply('Develop smoothly here (Nf3 Nc6 Bb5 a6 Ba4) to keep pressure.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.equal(rawPv.ok, false);
    assert.ok(rawPv.violations.some(v => v.code === 'RAW_PV_DUMP'),
        `Expected RAW_PV_DUMP for 5-move parenthetical PV, got: ${JSON.stringify(rawPv.violations)}`);

    const telemetryLeak = auditBriefReply('Watch your kingside — 3 of the last 4 moves targeted your king.', {
        fen: alreadyCastledFen,
        playerColor: 'w'
    });
    assert.equal(telemetryLeak.ok, false);
    assert.ok(telemetryLeak.violations.some(v => v.code === 'RAW_PV_DUMP'),
        `Expected RAW_PV_DUMP for telemetry leak, got: ${JSON.stringify(telemetryLeak.violations)}`);

    // 5. Recommended move allows Mate-in-1 -> RECOMMENDED_BLUNDER
    const mateTrapFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const recMateBlunder = auditBriefReply('Play d6 here — d6 is a solid move that opens your bishop.', {
        fen: mateTrapFen,
        playerColor: 'b',
        causal: {
            counterfactual: {
                askedSan: 'd6',
                askedUci: 'd7d6',
                verdict: 'blunder',
                allowsMateIn1: 'Qxf7#'
            }
        }
    });
    assert.equal(recMateBlunder.ok, false);
    assert.ok(recMateBlunder.violations.some(v => v.code === 'RECOMMENDED_BLUNDER'),
        `Expected RECOMMENDED_BLUNDER for recommending allowsMateIn1 move, got: ${JSON.stringify(recMateBlunder.violations)}`);

    // 6. Latency benchmark with all v12 hardened checks must stay strictly < 1.2 ms avg!
    const samples = [
        ['Play a3 to stop Black from hopping Nb4 onto your d3 bishop.', alreadyCastledFen, 'w'],
        ['Play Kxe2 to capture the checking queen.', inCheckByQueenFen, 'w'],
        ['Avoid d6 because it walks into Qxf7# checkmate.', mateTrapFen, 'b'],
        ['Play O-O to castle kingside right now.', alreadyCastledFen, 'w']
    ];
    for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    }
    const avgMs = (performance.now() - t0) / (iters * samples.length);
    assert.ok(avgMs < 1.2, `Expected v12 hardened auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// v13 Systemic Wiring, Pillar Guards, Full-Game Hygiene & Latency Tests
// ============================================================================

test('v13 Fix 1: Concept allowlist removed (priority >= 70 drives VERIFIED_DRAFT) & mate_in_one outranks resignNote', () => {
    // 1. Strategic concepts previously blocked by allowlist typos (e.g. kp_opposition, space_advantage_avoid_trades) drive VERIFIED_DRAFT
    const kpOppFen = '8/8/8/4k3/8/4P3/4K3/8 w - - 0 1';
    const kpBrief = buildCoachingBrief({
        fen: kpOppFen,
        playerColor: 'w',
        question: 'How should I play this king and pawn endgame?',
        isAutomatic: false,
        bestMove: { san: 'Kd3', uci: 'e2d3', cp: 300, mate: null, pv: ['e2d3'] },
        topMoves: [{ san: 'Kd3', uci: 'e2d3', cp: 300, mate: null, pv: ['e2d3'] }],
        strategic: {
            primaryConcept: {
                id: 'kp_opposition',
                title: 'King & Pawn Opposition',
                priority: 84,
                explanation: 'Lead with your king in front of your pawn to seize the key squares and opposition.',
                habit: 'Always walk your king ahead of your passed pawn in king-and-pawn endgames.'
            }
        }
    });
    assert.match(kpBrief.verifiedDraft, /opposition|key squares/i, `Expected kp_opposition to drive VERIFIED_DRAFT, got: ${kpBrief.verifiedDraft}`);

    // 2. Checkmate-in-1 (Re8# / mate_in_one) ALWAYS outranks resignNote!
    const mateIn1Fen = '6k1/5ppp/8/8/8/8/3q1PPP/4R1K1 w - - 0 1';
    const mateOverResignBrief = buildCoachingBrief({
        fen: mateIn1Fen,
        playerColor: 'w',
        question: 'I am down a queen, should I just resign?',
        isAutomatic: false,
        causal: { playerMateIn1San: 'Re8#', verdict: 'solid' },
        emotionalState: {
            state: 'steady_focus',
            tone: 'warm-steady',
            resignNote: 'Do not resign yet — you still have fighting chances.'
        }
    });
    assert.match(mateOverResignBrief.verifiedDraft, /Re8#|checkmate/i,
        `Expected mate_in_one to outrank resignNote, got: ${mateOverResignBrief.verifiedDraft}`);
    assert.doesNotMatch(mateOverResignBrief.verifiedDraft, /Do not resign yet/i);
});

test('v13 Fix 2: Real-Time Pillar guards (opening_overthinking, session_tilt_rage_queue, early queen Bxf7+, a2-g8 diagonal + future f5, conditional Qxh2#)', async () => {
    // 1. opening_overthinking -> FORBIDDEN + CLOCK_HABIT_INVERSION
    const overthinkEmo = {
        state: 'steady_focus',
        tone: 'warm-steady',
        clockCoaching: {
            type: 'opening_overthinking',
            mustSpeak: true,
            note: 'You spent over 2 minutes on an early opening move — trust standard developing moves and save clock time for the middlegame.'
        }
    };
    const otBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        isAutomatic: true,
        emotionalState: overthinkEmo
    });
    assert.ok(otBrief.forbiddenClaims.some(c => /Do NOT praise spending 2\+ minutes/i.test(c)),
        'opening_overthinking brief must forbid praising spending 2+ minutes on an early opening move');
    const badOtAudit = auditBriefReply('You took your time on that opening move—good, you are building a solid foundation.', {
        fen: OPENING_FEN,
        playerColor: 'w',
        emotionalState: overthinkEmo
    });
    assert.equal(badOtAudit.ok, false);
    assert.ok(badOtAudit.violations.some(v => v.code === 'CLOCK_HABIT_INVERSION'),
        `Expected CLOCK_HABIT_INVERSION, got: ${JSON.stringify(badOtAudit.violations)}`);

    // 2. session_tilt_rage_queue -> MISSED_SESSION_BREAK when reply drops break/breather
    const rageEmo = {
        state: 'session_tilt_rage_queue',
        tone: 'calm-reset',
        allowQuestions: false,
        sessionResetNote: 'Finish calmly, then take a 5-minute breather before queueing another game.'
    };
    const badRageAudit = auditBriefReply('Take a deep breath — focus on moving one piece at a time and stay calm.', {
        fen: OPENING_FEN,
        playerColor: 'w',
        emotionalState: rageEmo
    });
    assert.equal(badRageAudit.ok, false);
    assert.ok(badRageAudit.violations.some(v => v.code === 'MISSED_SESSION_BREAK'),
        `Expected MISSED_SESSION_BREAK, got: ${JSON.stringify(badRageAudit.violations)}`);
    const goodRageAudit = auditBriefReply('Take a deep breath — finish this board calmly, then take a 5-minute break before queueing again.', {
        fen: OPENING_FEN,
        playerColor: 'w',
        emotionalState: rageEmo
    });
    assert.equal(goodRageAudit.ok, true, `Expected good rage-queue reply to pass, got: ${JSON.stringify(goodRageAudit.violations)}`);

    // 3. Early queen tricks + urgent Bxf7+ threat -> calm de-escalation + threat + free development (never "checking your pawn")
    const earlyQueenFen = 'r1bqkb1r/pppp1p1p/2n2np1/4p3/2B1P3/1Q6/PPPP1PPP/RNB1K1NR b KQkq - 3 5';
    const eqBrief = buildCoachingBrief({
        fen: earlyQueenFen,
        playerColor: 'b',
        question: 'Ugh I hate people who spam cheesy early queen tricks!',
        isAutomatic: false,
        causal: {
            nullMoveThreat: { isRealThreat: true, firstMove: 'Bxf7+', summary: 'White threatens Bxf7+.' },
            bestMove: { san: 'Qe7', uci: 'd8e7' }
        },
        emotionalState: { state: 'tilt_spiral', tone: 'calm-reset', allowQuestions: false }
    });
    assert.match(eqBrief.verifiedDraft, /Bxf7\+/i);
    assert.match(eqBrief.verifiedDraft, /free development/i);
    assert.doesNotMatch(eqBrief.verifiedDraft, /checking your pawn/i);

    // 4. Diagonal range a2-g8 & future planned move f5 must NOT false-positive in auditBriefReply
    const proph04Fen = 'r1b2rk1/pp2qppp/2np4/4p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 b - - 2 10';
    const proph04Audit = auditBriefReply(
        'Stepping your king to h8 gets off the pin on the a2-g8 diagonal so you can safely push f5 next.',
        {
            fen: proph04Fen,
            playerColor: 'b',
            brief: { question: 'I want to break with f5 soon, why tuck the king to h8 first?', playerColor: 'b' }
        }
    );
    assert.ok(!proph04Audit.violations.some(v => v.code === 'FALSE_PIN_CLAIM'),
        `a2-g8 diagonal must NOT trigger FALSE_PIN_CLAIM, got: ${JSON.stringify(proph04Audit.violations)}`);
    assert.ok(!proph04Audit.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `future planned f5 must NOT trigger ILLEGAL_RECOMMENDED_MOVE, got: ${JSON.stringify(proph04Audit.violations)}`);

    // 5. Opponent null-move mate threat on player's turn MUST be conditional ("threatens checkmate in one with Qxh2# if you don't stop it!")
    const mateThreatAutoFen = 'r1b2rk1/ppp2ppp/2nb4/3p4/3P3q/2NBP3/PP3PPP/R1BQ1RK1 w - - 3 11';
    const mateThreatBeforeFen = 'r1bq1rk1/ppp2ppp/2nb4/3p4/3P4/2NBP3/PP3PPP/R1BQ1RK1 b - - 2 10';
    const mtCausal = await probeCausalTruth({
        fen: mateThreatAutoFen,
        beforeFen: mateThreatBeforeFen,
        playerColor: 'w',
        engine: null
    });
    assert.match(mtCausal.nullMoveThreat?.summary || '', /threatens\s+checkmate\s+in\s+one\s+with\s+Qxh2#/i,
        `Expected conditional mate-in-1 wording, got: ${mtCausal.nullMoveThreat?.summary}`);
    assert.doesNotMatch(mtCausal.nullMoveThreat?.summary || '', /delivers\s+immediate\s+checkmate/i);
});

test('v13 Fix 3: Full-game hygiene (no "White replies", no bare "Habit:", no knight pins, no tautologies, no false adjacency, flank debriefs, no **markdown**, < 1.2ms)', () => {
    // 1. Knight-pin hallucination -> CHESS_RULES_ABSURDITY
    const knightPinAudit = auditBriefReply('Watch out — their knight on g5 pins your h7 pawn to the king.', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.equal(knightPinAudit.ok, false);
    assert.ok(knightPinAudit.violations.some(v => v.code === 'CHESS_RULES_ABSURDITY'),
        `Expected CHESS_RULES_ABSURDITY for knight pin, got: ${JSON.stringify(knightPinAudit.violations)}`);

    // 2. Tautology filler & bare "Habit:" fragment & "White replies" splice
    const tautAudit = auditBriefReply('Their knight on g5 is active on g5, though it has no immediate capture.', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.ok(tautAudit.violations.some(v => v.code === 'TAUTOLOGY_FILLER'));

    const habitFragAudit = auditBriefReply('Habit: then stop their key pawn break before launching your own plan.', {
        fen: OPENING_FEN,
        playerColor: 'w'
    });
    assert.ok(habitFragAudit.violations.some(v => v.code === 'TRUNCATED_FRAGMENT'));

    const rawSpliceAudit = auditBriefReply('Watch out — their last move threatens White replies Nc3.', {
        fen: OPENING_FEN,
        playerColor: 'b'
    });
    assert.ok(rawSpliceAudit.violations.some(v => v.code === 'ENGINE_JARGON_LEAK'));

    // 3. False adjacency ("c3 sits right next to your king on e1") -> GEOMETRIC_ATTACK_LIE
    const adjAudit = auditBriefReply('Their pawn on c3 is dangerous because it sits right next to your king on e1.', {
        fen: 'rnbqkbnr/ppp2ppp/8/4p3/4P3/2p2N2/PP1P1PPP/RNBQKB1R w KQkq - 0 4',
        playerColor: 'w'
    });
    assert.ok(adjAudit.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for c3 right next to e1, got: ${JSON.stringify(adjAudit.violations)}`);

    // 4. Mid-trade automatic warning suppression (opponent played 8...Bxh6 equal trade)
    const midTradeGate = evaluateCoachingValue({
        fen: 'r2q1rk1/pp2pp1p/2np2pb/2p5/4P3/2NPB3/PPPQBPPP/R3K2R w KQ - 0 9',
        beforeFen: 'r2q1rk1/pp2ppbp/2np2pB/2p5/4P3/2NP4/PPPQBPPP/R3K2R b KQ - 0 8',
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { color: 'b', piece: 'b', captured: 'b', from: 'g7', to: 'h6', san: 'Bxh6' },
        causal: {
            playedBy: 'opponent',
            verdict: 'solid',
            deltaCp: 0,
            isPlannedTradeOrRecapture: true,
            nullMoveThreat: { isRealThreat: true, gainCp: 350, motif: 'WINNING_CAPTURE', firstMove: 'Bxd2+' }
        }
    });
    assert.equal(midTradeGate.speak, false, 'Mid-trade automatic opponent capture must stay silent');
    assert.equal(midTradeGate.category, 'silent_planned_trade');

    // 5. GameArc debrief: flank capture hxg6 NEVER says "took control of the center", and "keeping spot" is fixed
    const tracker = new GameArcTracker({ playerColor: 'w' });
    tracker.recordPly({
        ply: 27,
        beforeFen: 'r2q1rk1/pp3p2/2npp1p1/6PP/4P3/2NP4/PPP1B3/2KRQ2R w - - 0 14',
        fen: 'r2q1rk1/pp3p2/2npp1P1/6P1/4P3/2NP4/PPP1B3/2KRQ2R b - - 0 14',
        san: 'hxg6',
        color: 'w',
        evalCp: 180,
        prevEvalCp: 100,
        deltaCp: 80
    });
    const debrief = tracker.buildGameDebrief('w');
    assert.doesNotMatch(debrief.turningPointContext, /control\s+of\s+the\s+center|in\s+the\s+center/i);
    assert.match(debrief.turningPointContext, /kingside|flank/i);
    assert.doesNotMatch(debrief.takeawayHabit, /keeping\s+spot/i);

    // Debrief audit catches flank capture falsely called "took control of the center"
    const flankCenterAudit = auditBriefReply('Your best moment was hxg6, which took control of the center!', {
        fen: 'r2q1rk1/pp3p2/2npp1P1/6P1/4P3/2NP4/PPP1B3/2KRQ2R b - - 0 14',
        playerColor: 'w',
        brief: { isDebrief: true, debrief }
    });
    assert.ok(flankCenterAudit.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'));

    // 6. Markdown **bold** stripped cleanly from realized speech
    const mdBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'w',
        question: 'What should I play?',
        isAutomatic: false,
        strategic: {
            primaryConcept: {
                id: 'space_advantage_avoid_trades',
                title: 'Space Advantage',
                priority: 77,
                explanation: 'Keep **pieces** on the board and play **a3** to restrict them.',
                habit: 'Avoid unnecessary trades when you have more space.'
            }
        }
    });
    assert.doesNotMatch(mdBrief.verifiedDraft, /\*\*/, `Markdown ** must be stripped from verifiedDraft: ${mdBrief.verifiedDraft}`);

    // 7. Full v13 auditBriefReply average latency remains strictly < 1.2 ms
    const benchSamples = [
        ['Stepping your king to h8 gets off the pin on the a2-g8 diagonal so you can safely push f5 next.', 'r1b2rk1/pp2qppp/2np4/4p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 b - - 2 10', 'b'],
        ['Take a deep breath — finish this board calmly, then take a 5-minute break before queueing again.', OPENING_FEN, 'w'],
        ['Watch out — Black threatens checkmate in one with Qxh2# if you don\'t stop it!', 'r1b2rk1/ppp2ppp/2nb4/3p4/3P3q/2NBP3/PP3PPP/R1BQ1RK1 w - - 3 11', 'w'],
        ['Stay calm — watch out for Bxf7+ right now; defend cleanly and let their early queen give you free development!', 'r1bqkb1r/pppp1p1p/2n2np1/4p3/2B1P3/1Q6/PPPP1PPP/RNB1K1NR b KQkq - 3 5', 'b']
    ];
    for (const [txt, f, col] of benchSamples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col] of benchSamples) auditBriefReply(txt, { fen: f, playerColor: col });
    }
    const avgMs = (performance.now() - t0) / (iters * benchSamples.length);
    assert.ok(avgMs < 1.2, `Expected v13 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// v14 Track A Precision & Full-Game Hardening (All 7 General Fixes)
// ============================================================================

test('v14 Fix 1: Zero "a stronger continuation" placeholder leaks & PLACEHOLDER_LEAK audit guard', () => {
    // 1. Hint-first minority attack must NEVER splice "with a stronger continuation"
    const carlsbadFen = 'r1bq1rk1/pp3ppp/2nbpn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 10';
    const minBrief = buildCoachingBrief({
        fen: carlsbadFen,
        playerColor: 'w',
        question: 'What is my queenside plan here?',
        revealPolicy: 'hint',
        bestMove: { san: 'b4', uci: 'b2b4', cp: 35 },
        causal: { bestMove: { san: 'b4', uci: 'b2b4' }, verdict: 'neutral' }
    });
    assert.doesNotMatch(minBrief.verifiedDraft, /stronger\s+continuation/i,
        `Hint-first realization leaked placeholder: ${minBrief.verifiedDraft}`);

    // 2. auditBriefReply catches all broken placeholder leak shapes
    for (const badReply of [
        'Launch the minority attack with a stronger continuation!',
        'Watch out — a stronger continuation defends c3.',
        'After Qf3, Black replies a stronger continuation.'
    ]) {
        const audit = auditBriefReply(badReply, { fen: carlsbadFen, playerColor: 'w' });
        assert.equal(audit.ok, false, `Expected PLACEHOLDER_LEAK on: ${badReply}`);
        assert.ok(audit.violations.some(v => v.code === 'PLACEHOLDER_LEAK'),
            `Expected PLACEHOLDER_LEAK violation, got: ${JSON.stringify(audit.violations)}`);
    }
});

test('v14 Fix 2: Knight ray-blocker skip in causal-why.js + Knight-check blocking ban in auditBriefReply', async () => {
    // 1. verifyRayBlocker on a knight must NOT emit "no straight ray exists between them"
    const knightCheckFen = 'r1bqkb1r/pppp1ppp/8/4p3/4P3/3P1N2/PPP2PPP/RNBQKB1R w KQkq - 0 4';
    const rayN = verifyRayBlocker(knightCheckFen, 'f3', 'e5');
    assert.equal(rayN.isKnight, true);
    assert.doesNotMatch(rayN.summary, /do not share a rank|no straight ray/i);

    // 2. probeCausalTruth skips rayChecks when asking about a knight checking/reaching a square (Nc2+ checks Ke1!)
    const nCheckFen = 'r1bqk2r/pppp1ppp/8/4p3/4P3/5N2/PPn2PPP/RNBQKB1R w KQkq - 2 6';
    const causalRes = await probeCausalTruth({
        fen: nCheckFen,
        playerColor: 'w',
        question: 'Can I block the knight on c2 from checking my king on e1?'
    });
    assert.equal(causalRes.rayChecks.length, 0, 'Must NOT run rayChecks on a knight check');
    assert.ok(!causalRes.verifiedFacts.some(f => /do not share a rank|no straight ray/i.test(f)),
        `Must NOT emit straight-ray misfire for knight: ${JSON.stringify(causalRes.verifiedFacts)}`);

    // 3. auditBriefReply flags CHESS_RULES_ABSURDITY if coach tells player to block/interpose a knight check
    const badBlockAudit = auditBriefReply('You can block the knight check on e1 with your bishop.', {
        fen: nCheckFen,
        playerColor: 'w'
    });
    assert.equal(badBlockAudit.ok, false);
    assert.ok(badBlockAudit.violations.some(v => v.code === 'CHESS_RULES_ABSURDITY'),
        `Expected CHESS_RULES_ABSURDITY for blocking knight check, got: ${JSON.stringify(badBlockAudit.violations)}`);

    // Educational explanation ("cannot block a knight check") MUST pass cleanly!
    const goodNoBlockAudit = auditBriefReply('A knight on c2 jumps right over blockers, so you cannot block — capture the knight with Qxc2 or move your king.', {
        fen: nCheckFen,
        playerColor: 'w'
    });
    assert.ok(!goodNoBlockAudit.violations.some(v => v.code === 'CHESS_RULES_ABSURDITY'),
        `Clean knight-check explanation must not trigger CHESS_RULES_ABSURDITY: ${JSON.stringify(goodNoBlockAudit.violations)}`);
});

test('v14 Fix 3: Strict board preconditions on minority_attack, opening_principle, prophylaxis, exchange sac, check-fork, perpetual, underpromotion', () => {
    // 1. minority_attack must NOT fire when player only has 1 queenside pawn (a2)
    const onePawnQSideFen = 'r2q1rk1/ppp2ppp/2n1bn2/3p4/3P4/2NBPN2/P4PPP/R1BQ1RK1 w - - 0 12';
    const onePawnRes = analyzeStrategicConcepts({
        fen: onePawnQSideFen,
        playerColor: 'w',
        question: 'What is my plan on the queenside?',
        bestMove: { san: 'a3', uci: 'a2a3', cp: 20 }
    });
    assert.equal(onePawnRes.concepts.some(c => c.id === 'minority_attack'), false,
        'minority_attack must NOT fire with only 1 pawn on a/b files');

    // 2. opening_principle must NEVER say "put a pawn in the center" when fullmove > 9 OR player already has d4/e4/d5/e5
    const lateOpenFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 10';
    const lateOpenRes = analyzeStrategicConcepts({
        fen: lateOpenFen,
        playerColor: 'w',
        eloBand: '0-600',
        askedMoveSan: 'h4',
        bestMove: { san: 'O-O', cp: 40 }
    });
    assert.equal(lateOpenRes.concepts.some(c => c.id.startsWith('opening_')), false,
        'opening_* concepts must NOT fire when fullmove > 9');

    const earlyWithE4Fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const earlyBrief = buildCoachingBrief({
        fen: earlyWithE4Fen,
        playerColor: 'w',
        studentEloBand: '0-600',
        question: 'What should I focus on here?',
        bestMove: { san: 'O-O', uci: 'e1g1', cp: 40 }
    });
    assert.doesNotMatch(earlyBrief.pedagogy.principle, /put\s+a\s+pawn\s+in\s+the\s+center/i);
    assert.doesNotMatch(earlyBrief.verifiedDraft, /put\s+a\s+pawn\s+in\s+the\s+center/i);

    // 3. analyzeProphylaxis: NEVER emits "Nd2 defends f3" when White's knight moves f3 -> d2!
    const vacatingFen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2P2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const vacProph = analyzeProphylaxis({
        fen: vacatingFen,
        candidateSan: 'Nd2',
        flippedTurnTopMoves: [{ san: 'Bxf3', cp: -20 }],
        playerColor: 'w'
    });
    if (vacProph) {
        assert.doesNotMatch(vacProph.explanation, /\bNd2\s+defends\s+f3\b/i,
            `Prophylaxis emitted self-origin defense lie: ${vacProph.explanation}`);
    }

    // 4. analyzeProphylaxis: NEVER emits "e5 clamps down on e5" tautology
    const e5TautFen = 'r1bqk2r/ppp2ppp/2n2n2/3p4/3PP3/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 0 6';
    const e5Proph = analyzeProphylaxis({
        fen: e5TautFen,
        candidateSan: 'e5',
        flippedTurnTopMoves: [{ san: 'e5', cp: 0 }],
        playerColor: 'w'
    });
    if (e5Proph) {
        assert.doesNotMatch(e5Proph.explanation, /\be5\s+clamps\s+down\s+on\s+e5\b/i,
            `Prophylaxis emitted self-clamp tautology: ${e5Proph.explanation}`);
    }

    // 5. Positional exchange sacrifice (Rxc3 where bxc3 recaptures) is NOT called "claim the c-file"
    const exSacFen = '2rq1rk1/pp1nbppp/4pn2/3p4/3P4/2N1PN2/PP2BPPP/R1RQ2K1 b - - 0 12';
    const exSacReason = describeVerifiedMoveReason(exSacFen, 'c8c3', 'b');
    assert.match(exSacReason, /exchange\s+sacrifice/i, `Expected exchange sacrifice reason, got: ${exSacReason}`);
    assert.doesNotMatch(exSacReason, /claims?\s+the\s+open\s+c-file/i);
    const exSacConcept = analyzeStrategicConcepts({
        fen: exSacFen,
        playerColor: 'b',
        bestMove: { san: 'Rxc3', uci: 'c8c3', cp: 40 }
    });
    assert.ok(exSacConcept.concepts.some(c => c.id === 'positional_exchange_sacrifice'),
        `Expected positional_exchange_sacrifice concept, got: ${exSacConcept.concepts.map(c => c.id)}`);

    // 6. Check-fork (Qa4+ forking Ke8 and undefended Bb4)
    const qa4ForkFen = 'r3k2r/pp3ppp/8/4p3/1b2P3/8/PP3PPP/R1BQ1RK1 w kq - 0 10';
    const qa4Res = analyzeStrategicConcepts({
        fen: qa4ForkFen,
        playerColor: 'w',
        bestMove: { san: 'Qa4+', uci: 'd1a4', cp: 320 }
    });
    assert.ok(qa4Res.concepts.some(c => c.id === 'check_fork_tactic'),
        `Expected check_fork_tactic for Qa4+ forking Ke8 and Bb4, got: ${qa4Res.concepts.map(c => c.id)}`);

    // 7. Perpetual check rescue (down a full rook, Qf6+ holds 0 cp)
    const perpFen = '4r2k/5p1p/8/8/8/5Q2/3q1PPP/6K1 w - - 0 30';
    const perpRes = analyzeStrategicConcepts({
        fen: perpFen,
        playerColor: 'w',
        bestMove: { san: 'Qf6+', uci: 'f3f6', cp: 0 }
    });
    assert.ok(perpRes.concepts.some(c => c.id === 'perpetual_check_resource'),
        `Expected perpetual_check_resource when down material with 0 cp check, got: ${perpRes.concepts.map(c => c.id)}`);

    // 8. Underpromotion (=N fork)
    const underPromoFen = '3q1k2/4P1pp/8/8/8/8/6PP/6K1 w - - 0 40';
    const underPromoRes = analyzeStrategicConcepts({
        fen: underPromoFen,
        playerColor: 'w',
        bestMove: { san: 'e8=N', uci: 'e7e8n', cp: 450 }
    });
    assert.equal(underPromoRes.primaryConcept?.id, 'underpromotion_tactic');
    assert.match(underPromoRes.primaryConcept.explanation, /underpromote.*knight.*e8=N/i);
});

test('v14 Fix 4: Strict auditBriefReply guards (self-origin defense, false queen defense, false moves safely, occupied pawn push, turn POV, opp-only move, prophylaxis relaxation)', () => {
    // 1. Self-origin defense absurdity ("Nd2 defends f3" when White's only knight moves f3 -> d2)
    const selfOriginFen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2P2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const selfOriginAudit = auditBriefReply('Nd2 defends f3 cleanly.', { fen: selfOriginFen, playerColor: 'w' });
    assert.ok(selfOriginAudit.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for Nd2 defends f3, got: ${JSON.stringify(selfOriginAudit.violations)}`);

    // 2. False queen defense ("keep your queen on d4" / "don't retreat your queen" while attacked by c5 pawn / Nc6)
    const attackedQueenFen = 'r1bqkbnr/pp1ppppp/2n5/2p5/3Q4/8/PPPPPPPP/RNB1KBNR w KQkq - 0 3';
    const keepQAudit = auditBriefReply('Keep your queen on d4 to stay active in the center.', { fen: attackedQueenFen, playerColor: 'w' });
    assert.ok(keepQAudit.violations.some(v => v.code === 'RECOMMENDED_BLUNDER'),
        `Expected RECOMMENDED_BLUNDER for keeping attacked queen on d4, got: ${JSON.stringify(keepQAudit.violations)}`);
    const noRetreatQAudit = auditBriefReply("Don't retreat your queen right now.", { fen: attackedQueenFen, playerColor: 'w' });
    assert.ok(noRetreatQAudit.violations.some(v => v.code === 'RECOMMENDED_BLUNDER'),
        `Expected RECOMMENDED_BLUNDER for not retreating attacked queen, got: ${JSON.stringify(noRetreatQAudit.violations)}`);

    // 3. False "moves safely" on equal trade capture (Bxe4 when Qxe4 recaptures)
    const equalTradeFen = 'r1b2rk1/ppp2ppp/2n5/4q3/4n3/3B1N2/PPPP1PPP/R1BQ1RK1 w - - 0 10';
    const tradeSafeAudit = auditBriefReply('Bxe4 moves your bishop safely out of trouble.', { fen: equalTradeFen, playerColor: 'w' });
    assert.ok(tradeSafeAudit.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE for Bxe4 moves safely when Qxe4 recaptures, got: ${JSON.stringify(tradeSafeAudit.violations)}`);

    // 4. Illegal pawn push into occupied square ("push d5" when Black knight sits on d5!)
    const occupiedD5Fen = 'r1bqkb1r/ppp2ppp/2n5/3np3/3P4/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 6';
    const occPushAudit = auditBriefReply('Try pushing d5 to gain central space.', {
        fen: occupiedD5Fen,
        beforeFen: 'r1bqkb1r/ppp2ppp/2n2n2/4p3/3P4/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 5',
        playerColor: 'w'
    });
    assert.ok(occPushAudit.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for pushing d5 into Nd5, got: ${JSON.stringify(occPushAudit.violations)}`);

    // 5. "wait for their move" on player's own turn -> TURN_POV_ERROR
    const waitTurnAudit = auditBriefReply('Just wait for their move before deciding where to put your pieces.', {
        fen: occupiedD5Fen,
        playerColor: 'w'
    });
    assert.ok(waitTurnAudit.violations.some(v => v.code === 'TURN_POV_ERROR'),
        `Expected TURN_POV_ERROR on player turn, got: ${JSON.stringify(waitTurnAudit.violations)}`);

    // 6. Opponent-side move recommendation when coaching Black on Black's turn (Re1 / c3 legal only for White!)
    const blackTurnFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 2 7';
    const oppOnlyRe1 = auditBriefReply('Re1 is strong here and helps you control the e-file.', {
        fen: blackTurnFen,
        playerColor: 'b'
    });
    assert.ok(oppOnlyRe1.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for White-only Re1 when coaching Black, got: ${JSON.stringify(oppOnlyRe1.violations)}`);
    const oppOnlyC3 = auditBriefReply('Try playing c3 to strengthen your center.', {
        fen: blackTurnFen,
        playerColor: 'b'
    });
    assert.ok(oppOnlyC3.violations.some(v => v.code === 'ILLEGAL_RECOMMENDED_MOVE'),
        `Expected ILLEGAL_RECOMMENDED_MOVE for White-only c3 when coaching Black, got: ${JSON.stringify(oppOnlyC3.violations)}`);

    // 7. Prophylaxis relaxation: clean conditional "if it were Black's turn, Nb4..." MUST pass auditBriefReply!
    const prophFen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const prophBrief = buildCoachingBrief({
        fen: prophFen,
        playerColor: 'w',
        question: 'Why waste a tempo on a3 here?',
        bestMove: { san: 'a3', uci: 'a2a3', cp: 25 },
        flippedTurnTopMoves: [{ san: 'Nb4', cp: -20 }]
    });
    const cleanProphReply = "If it were Black's turn, Nb4 would hunt down your bishop on d3 — playing a3 takes away the b4 square first.";
    const prophAudit = auditBriefReply(cleanProphReply, {
        fen: prophFen,
        playerColor: 'w',
        brief: prophBrief
    });
    assert.equal(prophAudit.ok, true,
        `Clean prophylaxis reply with conditional Nb4 must pass auditBriefReply, got: ${JSON.stringify(prophAudit.violations)}`);
});

test('v14 Fix 5: rtp_psych_04 early queen tricks + urgent Bxf7+ AND rtp_clock_02/03 concrete clock minutes', () => {
    // 1. Early queen frustration + urgent Bxf7+ guarantees Bxf7+, concrete developing defense (Qe7/Nd4), AND free development reframe
    const eqFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 4 4';
    const eqBrief = buildCoachingBrief({
        fen: eqFen,
        playerColor: 'b',
        question: 'I am so tilted by these cheesy early queen tricks — what do I do?',
        bestMove: { san: 'Qe7', uci: 'd8e7', cp: 20 },
        causal: {
            bestMove: { san: 'Qe7', uci: 'd8e7' },
            nullMoveThreat: { isRealThreat: true, firstMove: 'Bxf7+', firstMoveUci: 'c4f7', summary: 'White threatens Bxf7+.' }
        }
    });
    assert.match(eqBrief.verifiedDraft, /Bxf7\+/, `VERIFIED_DRAFT must name Bxf7+: ${eqBrief.verifiedDraft}`);
    assert.match(eqBrief.verifiedDraft, /\b(?:Qe7|Nd4|g6)\b/, `VERIFIED_DRAFT must name concrete defense: ${eqBrief.verifiedDraft}`);
    assert.match(eqBrief.verifiedDraft, /free\s+development/i, `VERIFIED_DRAFT must reframe as free development: ${eqBrief.verifiedDraft}`);
    assert.ok(eqBrief.forbiddenClaims.some(f => /Bxf7\+/.test(f) && /free\s+development/i.test(f)),
        `FORBIDDEN must require Bxf7+ + defense + free development: ${JSON.stringify(eqBrief.forbiddenClaims)}`);

    // 2. blitzing_with_ample_time (480s = 8 minutes) explicitly mentions 8 minutes in VERIFIED_DRAFT
    const blitzClockBrief = buildCoachingBrief({
        fen: AFTER_HANG_BISHOP_FEN,
        beforeFen: BEFORE_HANG_BISHOP_FEN,
        playerColor: 'w',
        isAutomatic: true,
        moveGrade: 'blunder',
        clockContext: { timeLeftSec: 480, moveDurationSec: 1.5, moveNumber: 14 },
        causal: { verdict: 'blunder', deltaCp: -320, refutation: { firstMove: 'bxa6', summary: 'Black plays bxa6 winning your bishop.' } }
    });
    assert.match(blitzClockBrief.verifiedDraft, /8\s+minutes\s+left\s+on\s+your\s+clock/i,
        `blitzing_with_ample_time VERIFIED_DRAFT must mention 8 minutes: ${blitzClockBrief.verifiedDraft}`);

    // 3. sharp_crossroads_pause (390s = over 6 minutes) explicitly mentions over 6 minutes in VERIFIED_DRAFT
    const sharpClockBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        question: 'Should I pause and calculate here?',
        clockContext: { timeLeftSec: 390, moveDurationSec: 4, moveNumber: 12 },
        causal: { verdict: 'neutral', bestMove: { san: 'Nf6', uci: 'g8f6' } }
    });
    assert.match(sharpClockBrief.verifiedDraft, /over\s+6\s+minutes\s+left\s+on\s+your\s+clock/i,
        `sharp_crossroads_pause VERIFIED_DRAFT must mention over 6 minutes: ${sharpClockBrief.verifiedDraft}`);
});

test('v14 Fix 6: Full-game debriefs never crown routine neutral captures (6...dxe4, 14.exf5, 13.Bxe7)', () => {
    const tracker = new GameArcTracker({ playerColor: 'b' });
    const g = new Chess();
    const moves = [
        'e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bc4', 'Nxe4',
        'Nxe4', 'd5', 'Bd3', 'dxe4', 'Bxe4', 'Bd6', 'O-O', 'O-O',
        'd3', 'f5', 'Bd5+', 'Kh8', 'Ng5', 'Qe8', 'c3', 'h6',
        'Nf3', 'Be6', 'Bxe6', 'Qxe6'
    ];
    const evals = [
        -38, -43, -44, -38, -28, -50, 24, 15,
        28, 36, 25, 26, 22, 32, 5, 12,
        46, 17, -29, -6, 78, 72, 118, 115,
        113, 44, 48, 51
    ];
    for (let i = 0; i < moves.length; i++) {
        const beforeFen = g.fen();
        const mv = g.move(moves[i]);
        assert.ok(mv, `Failed to play ${moves[i]}`);
        tracker.recordPly({
            ply: i + 1,
            beforeFen,
            fen: g.fen(),
            san: mv.san,
            uci: mv.from + mv.to + (mv.promotion || ''),
            evalCp: evals[i]
        });
    }
    const debrief = tracker.buildGameDebrief('b');
    assert.notEqual(debrief.turningPoint?.rawSan, 'dxe4',
        `Debrief must NEVER pick routine neutral capture 6...dxe4: ${debrief.summary}`);
    assert.notEqual(debrief.turningPoint?.rawSan, 'Qxe6',
        `Debrief must NEVER pick final-ply trivial recapture Qxe6: ${debrief.summary}`);
    assert.doesNotMatch(debrief.summary, /took\s+control\s+of\s+the\s+queenside|built\s+a\s+strong\s+advantage/i);
});

test('v14 Fix 7: CoachingBrief exposes deterministic visualAnchors AND auditBriefReply stays < 1.2 ms avg', () => {
    const fen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const brief = buildCoachingBrief({
        fen,
        beforeFen: 'r1bqk2r/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 b kq - 1 7',
        playerColor: 'w',
        question: 'Why play a3 instead of cxd5?',
        bestMove: { san: 'a3', uci: 'a2a3', cp: 25 },
        flippedTurnTopMoves: [{ san: 'Nb4', cp: -20 }],
        causal: {
            bestMove: { san: 'a3', uci: 'a2a3' },
            counterfactual: { askedSan: 'cxd5', askedUci: 'c4d5', refutationUci: 'e6d5', verdict: 'inaccuracy' },
            nullMoveThreat: { isRealThreat: true, firstMove: 'Nb4', firstMoveUci: 'c6b4' }
        }
    });
    assert.ok(brief.visualAnchors, 'brief.visualAnchors must be defined');
    assert.equal(brief.visualAnchors.fen, fen);
    assert.equal(brief.visualAnchors.playerColor, 'w');
    assert.equal(brief.visualAnchors.primaryMove, 'a2a3');
    assert.equal(brief.visualAnchors.primarySan, 'a3');
    assert.equal(brief.visualAnchors.avoidMove, 'c4d5');
    assert.equal(brief.visualAnchors.refutationMove, 'e6d5');
    assert.equal(brief.visualAnchors.threatMove, 'c6b4');
    assert.ok(Array.isArray(brief.visualAnchors.conceptSquares));
    assert.ok(Array.isArray(brief.visualAnchors.conceptSans));
    assert.ok(Array.isArray(brief.visualAnchors.prophylaxisSquares));
    assert.ok(brief.visualAnchors.prophylaxisSquares.includes('b4'));

    // Latency benchmark across diverse v14 guards
    const samples = [
        ['Nd2 defends f3 cleanly.', 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2P2N2/PP2BPPP/R1BQ1RK1 w - - 0 10', 'w'],
        ['Keep your queen on d4 to stay active.', 'r1bqkbnr/pp1ppppp/2n5/2p5/3Q4/8/PPPPPPPP/RNB1KBNR w KQkq - 0 3', 'w'],
        ['A knight on e2 jumps over blockers, so capture it with Bxe2 or move your king.', 'r1bqk2r/pppp1ppp/2n5/4p3/4P3/5N2/PPP1nPPP/RNBQKB1R w KQkq - 2 5', 'w'],
        ["If it were Black's turn, Nb4 would hunt your bishop on d3 — a3 takes away b4 first.", fen, 'w']
    ];
    for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col] of samples) auditBriefReply(txt, { fen: f, playerColor: col });
    }
    const avgMs = (performance.now() - t0) / (iters * samples.length);
    assert.ok(avgMs < 1.2, `Expected v14 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// v15 Systemic Fixes & Board-Truth Hardening Tests
// ============================================================================

test('v15 Fix 1: Prospective prophylaxis exemption on GEOMETRIC_ATTACK_LIE while keeping immediate lies strict', () => {
    const prophFen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const brief = buildCoachingBrief({
        fen: prophFen,
        playerColor: 'w',
        question: 'Why play a3 here?',
        bestMove: { san: 'a3', uci: 'a2a3', cp: 25 },
        flippedTurnTopMoves: [{ san: 'Nb4', cp: -20 }],
        causal: {
            bestMove: { san: 'a3', uci: 'a2a3' },
            nullMoveThreat: { isRealThreat: true, firstMove: 'Nb4', firstMoveUci: 'c6b4' }
        }
    });

    // Prospective prophylaxis sentences MUST pass without GEOMETRIC_ATTACK_LIE
    const okProphSentences = [
        "If it were Black's turn, Nb4 would attack your bishop on d3 — play a3 first to stop it.",
        "Play a3 to stop Black's knight on c6 from attacking your bishop on d3.",
        "Play a3 to keep Black's knight out of b4 before they can attack your bishop on d3.",
        "Black is threatening to jump to b4 and attack your bishop on d3, so a3 prevents that cleanly."
    ];
    for (const s of okProphSentences) {
        const res = auditBriefReply(s, { fen: prophFen, playerColor: 'w', brief });
        const geoFails = res.violations.filter(v => v.code === 'GEOMETRIC_ATTACK_LIE');
        assert.equal(geoFails.length, 0, `Expected NO GEOMETRIC_ATTACK_LIE on "${s}", got: ${JSON.stringify(geoFails)}`);
    }

    // Present-tense immediate-board lies MUST STILL fire GEOMETRIC_ATTACK_LIE!
    const immLie1 = auditBriefReply("Their knight attacks your bishop on d3 right now.", {
        fen: prophFen,
        playerColor: 'w'
    });
    assert.ok(immLie1.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE on present-tense lie, got: ${JSON.stringify(immLie1.violations)}`);

    const fg01Fen = 'r1b2rk1/pp1p1ppp/2n2nq1/1B2p3/4P3/2N2N2/PPPP1PPP/R1BQ1RK1 w - - 2 8';
    const immLie2 = auditBriefReply("Black's queen is ready to take your bishop on b5.", {
        fen: fg01Fen,
        playerColor: 'w'
    });
    assert.ok(immLie2.violations.some(v => v.code === 'GEOMETRIC_ATTACK_LIE'),
        `Expected GEOMETRIC_ATTACK_LIE on impossible Qg6xb5 capture, got: ${JSON.stringify(immLie2.violations)}`);
});

test('v15 Fix 2: Zero "the a timely developing move square" redaction bug in hint & direct modes', () => {
    const fen = 'rnbqkb1r/pp2pppp/2p2n2/8/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 5';
    // 1. Direct mode: NEVER redacts bestMove.san ("d5") or squares
    const directBrief = buildCoachingBrief({
        fen,
        playerColor: 'w',
        question: 'What is the best move here?',
        revealPolicy: 'direct',
        bestMove: { san: 'd5', uci: 'd4d5' },
        causal: {
            bestMove: { san: 'd5', uci: 'd4d5', reason: 'claims the d5 square and gains central space.' }
        }
    });
    assert.match(directBrief.verifiedDraft, /\bd5\b/);
    assert.doesNotMatch(directBrief.verifiedDraft, /timely developing move/i);

    // 2. Hint mode: cleanly rewrites "claims the d5 square" -> NEVER "the a timely developing move square"!
    const hintBrief = buildCoachingBrief({
        fen,
        playerColor: 'w',
        question: 'What should I focus on here?',
        revealPolicy: 'hint',
        bestMove: { san: 'd5', uci: 'd4d5' },
        causal: {
            bestMove: { san: 'd5', uci: 'd4d5', reason: 'claims the d5 square and gains central space.' }
        }
    });
    const hintOut = realizeCoachingBrief({
        ...hintBrief,
        revealPolicy: 'hint',
        causalFacts: ['Advancing claims the d5 square cleanly.'],
        strategic: {
            primaryConcept: {
                id: 'central_space',
                priority: 85,
                explanation: 'Pushing claims the d5 square and cramps their pieces.',
                habit: 'Claim central space when your pieces are ready.'
            }
        }
    }, { fen, playerColor: 'w', question: 'What should I focus on here?' });
    assert.doesNotMatch(hintOut, /the\s+a\s+timely\s+developing\s+move|timely\s+developing\s+move\s+square/i,
        `Broken redaction grammar leaked: "${hintOut}"`);
    assert.doesNotMatch(hintOut, /\bd5\b/, `Hint mode should still hide d5: "${hintOut}"`);

    // 3. auditBriefReply catches leaked broken redaction string as PLACEHOLDER_LEAK
    const brokenAudit = auditBriefReply('Pushing claims the a timely developing move square nicely.', {
        fen,
        playerColor: 'w'
    });
    assert.ok(brokenAudit.violations.some(v => v.code === 'PLACEHOLDER_LEAK'),
        `Expected PLACEHOLDER_LEAK on broken redaction string, got: ${JSON.stringify(brokenAudit.violations)}`);
});

test('v15 Fix 3: Direct questions guarantee concrete verified move + purpose + Elo habit, and audit catches DIRECT_QUESTION_NO_MOVE', () => {
    // 1. Attacked queen rescue (Qd5 attacked by f6 knight -> Qd1 rescues safely on open d-file)
    const attackedQueenFen = 'r1bqkb1r/ppp1pppp/2n2n2/3Q4/4P3/8/PPP2PPP/RNB1KBNR w KQkq - 2 5';
    const rescueBrief = buildCoachingBrief({
        fen: attackedQueenFen,
        playerColor: 'w',
        question: 'What should I play here?',
        revealPolicy: 'direct',
        studentEloBand: '600-1000',
        bestMove: { san: 'Qd1', uci: 'd5d1' }
    });
    assert.match(rescueBrief.verifiedDraft, /\bQd1\b/, `Expected Qd1 in verifiedDraft: "${rescueBrief.verifiedDraft}"`);
    assert.match(rescueBrief.verifiedDraft, /rescues|safety|safe/i, `Expected rescue purpose in verifiedDraft: "${rescueBrief.verifiedDraft}"`);

    // 2. Doubly-defended piece (f5 defended by e6 & g6) is NOT falsely called a hanging piece crisis
    const doublyDefFen = 'r2q1rk1/ppp2p1p/4p1p1/5b2/3P4/2N2N2/PPP2PPP/R2Q1RK1 b - - 0 11';
    const defBrief = buildCoachingBrief({
        fen: doublyDefFen,
        playerColor: 'b',
        question: 'What is my best move?',
        revealPolicy: 'direct',
        bestMove: { san: 'Bg4', uci: 'f5g4' }
    });
    assert.match(defBrief.verifiedDraft, /\bBg4\b/);
    assert.doesNotMatch(defBrief.verifiedDraft, /rescues your attacked bishop/i,
        `Doubly-defended bishop on f5 must NOT be called an attacked rescue: "${defBrief.verifiedDraft}"`);

    // 3. auditBriefReply flags vague 10-word non-answers with NO concrete move as DIRECT_QUESTION_NO_MOVE
    const vagueAudit = auditBriefReply('Focus on developing your pieces and keeping them active.', {
        fen: attackedQueenFen,
        playerColor: 'w',
        brief: rescueBrief
    });
    assert.ok(vagueAudit.violations.some(v => v.code === 'DIRECT_QUESTION_NO_MOVE'),
        `Expected DIRECT_QUESTION_NO_MOVE on vague boilerplate, got: ${JSON.stringify(vagueAudit.violations)}`);

    // Concrete answer naming Qd1 passes cleanly!
    const concreteAudit = auditBriefReply('Play Qd1 to rescue your attacked queen to safety, then develop your minor pieces.', {
        fen: attackedQueenFen,
        playerColor: 'w',
        brief: rescueBrief
    });
    assert.equal(concreteAudit.violations.some(v => v.code === 'DIRECT_QUESTION_NO_MOVE'), false);
});

test('v15 Fix 4: Side-to-move (stm !== playerColor) POV guard never hands opponent Stockfish move to player', () => {
    // Player=Black, stm=w (Black just castled, now it is White's turn and White's best move is Re1)
    const oppTurnFen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 2 6';
    const brief = buildCoachingBrief({
        fen: oppTurnFen,
        playerColor: 'b',
        question: 'What should my plan be here?',
        revealPolicy: 'direct',
        bestMove: { san: 'Re1', uci: 'f1e1', pv: ['f1e1', 'd7d6'] },
        topMoves: [{ san: 'Re1', uci: 'f1e1', pv: ['f1e1', 'd7d6'] }],
        causal: { bestMove: { san: 'Re1', uci: 'f1e1' } }
    });

    assert.equal(brief.isPlayerTurn, false);
    assert.equal(brief.bestMove, null, 'Opponent move Re1 must NOT populate player-actionable brief.bestMove');
    assert.equal(brief.opponentExpectedReply?.san, 'Re1');
    assert.equal(brief.opponentTurnFollowUpSan, 'd6');
    assert.doesNotMatch(brief.verifiedDraft, /\bPlay\s+Re1\b/i,
        `verifiedDraft must NEVER tell Black to play White's move Re1: "${brief.verifiedDraft}"`);
    assert.match(brief.verifiedDraft, /White'?s\s+turn/i,
        `verifiedDraft should note it is White's turn: "${brief.verifiedDraft}"`);

    // auditBriefReply rejects telling Black "Play Re1" as OPPONENT_TURN_MOVE_LEAK
    const leakAudit = auditBriefReply('Play Re1 to put your rook on the e-file.', {
        fen: oppTurnFen,
        playerColor: 'b',
        brief
    });
    assert.ok(leakAudit.violations.some(v => v.code === 'OPPONENT_TURN_MOVE_LEAK'),
        `Expected OPPONENT_TURN_MOVE_LEAK when telling Black to play Re1, got: ${JSON.stringify(leakAudit.violations)}`);

    // Clean opponent-turn framing passes!
    const cleanOppTurn = auditBriefReply("It's White's turn right now — expect White to play Re1, and after Re1 you can follow up with d6.", {
        fen: oppTurnFen,
        playerColor: 'b',
        brief
    });
    assert.equal(cleanOppTurn.violations.some(v => v.code === 'OPPONENT_TURN_MOVE_LEAK'), false,
        `Clean opponent-turn explanation should pass: ${JSON.stringify(cleanOppTurn.violations)}`);
});

test('v15 Fix 5: Forced-mate chat override (mateIn <= 5) defends mate and rejects dismissive advice', () => {
    // Black threatens Qxa2+ (mate in 5); White has no Rd8# (Re8 covers d8) and saving defense is Nc1 (c1 empty!)
    const mateDefFen = '4r1k1/5ppp/8/8/8/1N6/Pq3PPP/3R2K1 w - - 0 30';
    const mateBrief = buildCoachingBrief({
        fen: mateDefFen,
        playerColor: 'w',
        question: 'Should I keep pushing my advantage?',
        revealPolicy: 'direct',
        bestMove: { san: 'Nc1', uci: 'b3c1' },
        causal: {
            bestMove: { san: 'Nc1', uci: 'b3c1' },
            nullMoveThreat: { isRealThreat: true, mateIn: 5, firstMove: 'Qxa2+', summary: 'Black plays Qxa2+, forcing mate in 5.' }
        }
    });

    assert.equal(mateBrief.activeForcedMate.active, true);
    assert.match(mateBrief.verifiedDraft, /Qxa2\+/);
    assert.match(mateBrief.verifiedDraft, /\bNc1\b/);
    assert.match(mateBrief.verifiedDraft, /defend|stop|mate/i);

    // Dismissive advice ("Keep pushing—your pawns are ahead.") MUST be rejected as MISSED_FORCED_MATE_DEFENSE!
    const dismissiveAudit = auditBriefReply('Keep pushing—your pawns are ahead and your king has a clear escape.', {
        fen: mateDefFen,
        playerColor: 'w',
        brief: mateBrief
    });
    assert.ok(dismissiveAudit.violations.some(v => v.code === 'MISSED_FORCED_MATE_DEFENSE'),
        `Expected MISSED_FORCED_MATE_DEFENSE on dismissive mate reply, got: ${JSON.stringify(dismissiveAudit.violations)}`);

    // Urgent defense mentioning Nc1 and Qxa2+ passes!
    const okMateAudit = auditBriefReply('Urgent — stop Black\'s Qxa2+ forced mate threat right now by playing Nc1 to defend a2.', {
        fen: mateDefFen,
        playerColor: 'w',
        brief: mateBrief
    });
    assert.equal(okMateAudit.violations.some(v => v.code === 'MISSED_FORCED_MATE_DEFENSE'), false);
});

test('v15 Fix 6: Board-truth & hallucination guards (plain-English blunder, occupied push, nonexistent pin, lastMove POV, sycophancy, phantom again, luft, no escape squares) + < 1.2 ms avg', () => {
    // 6.1 Opponent's lastMove POV inversion guard (Black just played Nf6, now White's turn)
    const beforeNf6 = 'rnbqkbnr/pppppppp/8/8/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    const afterNf6 = 'rnbqkb1r/pppppppp/5n2/8/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    const povAudit = auditBriefReply("You're on the right track with Nf6 — keep developing!", {
        fen: afterNf6,
        beforeFen: beforeNf6,
        playerColor: 'w'
    });
    assert.ok(povAudit.violations.some(v => v.code === 'OPPONENT_MOVE_POV_ERROR'),
        `Expected OPPONENT_MOVE_POV_ERROR when praising opponent's Nf6 as player's move, got: ${JSON.stringify(povAudit.violations)}`);

    // 6.2 Sycophancy opening praise guard (even when sentence 2 contains negation!)
    const sycAudit = auditBriefReply("Great idea! However, Qf3 loses a pawn to Nd4.", {
        fen: OPENING_FEN,
        playerColor: 'b',
        causal: { counterfactual: { askedSan: 'Qf3', verdict: 'inaccuracy', deltaCp: -95 } }
    });
    assert.ok(sycAudit.violations.some(v => v.code === 'SYCOPHANTIC_BLUNDER_PRAISE'),
        `Expected SYCOPHANTIC_BLUNDER_PRAISE, got: ${JSON.stringify(sycAudit.violations)}`);

    // 6.3 Plain-English hanging move guard ("move your knight to b5" into a6 pawn!)
    const a6KnightFen = 'r1bqkbnr/1ppp1ppp/p1n5/4p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 4';
    const plainHangAudit = auditBriefReply('Don\'t worry about d6 — move your knight to b5 to pressure c7.', {
        fen: a6KnightFen,
        playerColor: 'w'
    });
    assert.ok(plainHangAudit.violations.some(v => v.code === 'PLAIN_ENGLISH_BLUNDER_MOVE'),
        `Expected PLAIN_ENGLISH_BLUNDER_MOVE on "move your knight to b5" into a6 pawn, got: ${JSON.stringify(plainHangAudit.violations)}`);

    // 6.4 Already-occupied pawn push guard ("Black will push d6 soon" when Black ALREADY has pawn on d6!)
    const blackD6Fen = 'r1bqkbnr/ppp2ppp/2np4/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
    const occPushAudit = auditBriefReply('Watch out — Black will push d6 soon to open their bishop.', {
        fen: blackD6Fen,
        playerColor: 'w'
    });
    assert.ok(occPushAudit.violations.some(v => v.code === 'ALREADY_ON_SQUARE'),
        `Expected ALREADY_ON_SQUARE on "Black will push d6 soon" when d6 already holds a Black pawn, got: ${JSON.stringify(occPushAudit.violations)}`);

    // 6.5 Nonexistent pin guard without explicit square ("pin on your bishop" when NO friendly bishop is pinned)
    const noPinFen = 'r1bq1rk1/ppp2ppp/2n2n2/3pp3/1bB1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const noPinAudit = auditBriefReply('Be careful about the pin on your bishop right now.', {
        fen: noPinFen,
        playerColor: 'w'
    });
    assert.ok(noPinAudit.violations.some(v => v.code === 'FALSE_PIN_CLAIM'),
        `Expected FALSE_PIN_CLAIM on nonexistent "pin on your bishop", got: ${JSON.stringify(noPinAudit.violations)}`);

    // 6.6 Equal defended trade != "grab/win your knight" (Bxf3 when g2 pawn defends f3)
    const eqTradeFen = 'r2q1rk1/ppp2ppp/2n2n2/4p3/2B1P1b1/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 2 7';
    const eqTradeBrief = buildCoachingBrief({
        fen: eqTradeFen,
        playerColor: 'w',
        isAutomatic: true,
        playedMove: { san: 'Bg4', color: 'b', piece: 'b', from: 'c8', to: 'g4' },
        causal: {
            playedBy: 'opponent',
            nullMoveThreat: { isRealThreat: true, firstMove: 'Bxf3', summary: 'Black plays Bxf3 and grabs your knight on f3 cleanly.' }
        }
    });
    assert.doesNotMatch(eqTradeBrief.verifiedDraft, /\b(?:grabs?|wins?)\s+your\s+knight\b/i,
        `Equal defended trade Bxf3 must NOT say "grabs/wins your knight": "${eqTradeBrief.verifiedDraft}"`);

    // 6.7 Phantom "again" suppression in verifiedDraft & rejection in auditBriefReply when no prior messages exist
    const firstAlertBrief = buildCoachingBrief({
        fen: OPENING_FEN,
        playerColor: 'b',
        isAutomatic: false,
        question: 'What is White threatening?',
        recentCoachMessages: [],
        previousReplies: [],
        causal: {
            nullMoveThreat: { isRealThreat: true, firstMove: 'Ng5', summary: 'White is still threatening Ng5 again.' }
        }
    });
    assert.equal(firstAlertBrief.hasPriorCoachMessage, false);
    assert.doesNotMatch(firstAlertBrief.verifiedDraft, /\bstill\s+threatening\b|\bagain\b/i,
        `Phantom "again"/"still threatening" must be stripped on first alert: "${firstAlertBrief.verifiedDraft}"`);
    const phantomAgainAudit = auditBriefReply('Watch out — White is still threatening Ng5 again.', {
        fen: OPENING_FEN,
        playerColor: 'b',
        brief: firstAlertBrief
    });
    assert.ok(phantomAgainAudit.violations.some(v => v.code === 'PHANTOM_PRIOR_REFERENCE'),
        `Expected PHANTOM_PRIOR_REFERENCE on first alert with "still threatening ... again", got: ${JSON.stringify(phantomAgainAudit.violations)}`);

    // 6.8 Elo < 1000 "luft" guard & pawnless back-rank guard
    const luftAudit = auditBriefReply('Play h3 to create luft for your king.', {
        fen: eqTradeFen,
        playerColor: 'w',
        brief: { pedagogy: { eloBand: '600-1000' } }
    });
    assert.ok(luftAudit.violations.some(v => v.code === 'JARGON_FOR_ELO_BAND'),
        `Expected JARGON_FOR_ELO_BAND for "luft" at 600-1000 Elo, got: ${JSON.stringify(luftAudit.violations)}`);

    const pawnlessFen = '6k1/8/8/8/8/8/4R3/6K1 w - - 0 40';
    const pawnlessAudit = auditBriefReply('Watch out for back-rank weakness behind your pawns.', {
        fen: pawnlessFen,
        playerColor: 'w'
    });
    assert.ok(pawnlessAudit.violations.some(v => v.code === 'PHANTOM_STRUCTURE_CLAIM'),
        `Expected PHANTOM_STRUCTURE_CLAIM on pawnless board, got: ${JSON.stringify(pawnlessAudit.violations)}`);

    // 6.9 False "no escape squares" guard (king on g1 HAS f1, h1, f2, g2, h2!)
    const falseNoEscapeAudit = auditBriefReply('Your king has no escape squares right now.', {
        fen: pawnlessFen,
        playerColor: 'w'
    });
    assert.ok(falseNoEscapeAudit.violations.some(v => v.code === 'FALSE_KING_TRAPPED_CLAIM'),
        `Expected FALSE_KING_TRAPPED_CLAIM when king has legal moves, got: ${JSON.stringify(falseNoEscapeAudit.violations)}`);

    // Checkmate description with Rh3# MUST pass without FALSE_KING_TRAPPED_CLAIM
    const mateDescAudit = auditBriefReply('After Rh3#, their king has no escape squares.', {
        fen: pawnlessFen,
        playerColor: 'w'
    });
    assert.equal(mateDescAudit.violations.some(v => v.code === 'FALSE_KING_TRAPPED_CLAIM'), false);

    // 6.10 v15 full-suite auditBriefReply latency benchmark (< 1.2 ms avg)
    const benchSamples = [
        ['Play a3 to stop Black from attacking your bishop on d3 with Nb4.', 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8', 'w'],
        ['Move your knight to b5 to pressure c7.', a6KnightFen, 'w'],
        ['Watch out — Black will push d6 soon.', blackD6Fen, 'w'],
        ['Be careful about the pin on your bishop right now.', noPinFen, 'w'],
        ['Your king has no escape squares right now.', pawnlessFen, 'w']
    ];
    for (const [txt, f, col] of benchSamples) auditBriefReply(txt, { fen: f, playerColor: col });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col] of benchSamples) auditBriefReply(txt, { fen: f, playerColor: col });
    }
    const avgMs = (performance.now() - t0) / (iters * benchSamples.length);
    assert.ok(avgMs < 1.2, `Expected v15 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// v16 Systemic Fixes: Opponent lastMove Guard, Hint Redaction & Grammar Fix,
// Board-Grounded Habits, Clean Composition, Entity-Lock Critical Anchors & Guards
// ============================================================================

test('v16 Fix 1: Opponent lastMove (Qb3+, Nc3, O-O-O) is NEVER evaluated as player candidate move or blunder on chat turns', () => {
    // 1a. Opponent (White) just played Qb3 (legal Slav move), now Black asks what to play on Black's turn
    const beforeQb3 = 'rnbqkbnr/pp2pppp/2p5/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3';
    const afterQb3 = 'rnbqkbnr/pp2pppp/2p5/3p4/2PP4/1Q6/PP2PPPP/RNB1KBNR b KQkq - 1 3';
    const oppLastBrief = buildCoachingBrief({
        fen: afterQb3,
        beforeFen: beforeQb3,
        playerColor: 'b',
        question: 'What should I play here?',
        isAutomatic: false,
        bestMove: { san: 'Nf6', uci: 'g8f6' },
        causal: {
            verdict: 'mistake',
            playedBy: 'opponent',
            counterfactual: {
                askedSan: 'Qb3',
                askedUci: 'd1b3',
                scope: 'before',
                verdict: 'strong',
                comparisonSummary: 'Qb3 works well here.'
            },
            bestMove: { san: 'Nf6', uci: 'g8f6' }
        }
    });
    assert.equal(oppLastBrief.playedByPlayer, false);
    assert.equal(oppLastBrief.playedByOpponent, true);
    assert.doesNotMatch(oppLastBrief.verifiedDraft, /\bQb3\b[^.!?]*(?:works\s+well|runs\s+into\s+trouble|is\s+a\s+mistake)/i,
        `Opponent's Qb3 must NEVER be evaluated as player's candidate move: "${oppLastBrief.verifiedDraft}"`);
    assert.match(oppLastBrief.verifiedDraft, /\bNf6\b/,
        `Direct answer must recommend player's verified best move Nf6: "${oppLastBrief.verifiedDraft}"`);

    // 1b. Opponent (Black) just castled O-O-O (even when White ALSO legally has O-O-O!)
    const beforeOppCastle = 'r3k2r/ppp2ppp/2n2n2/3pp3/3PP3/2N2N2/PPP2PPP/R3K2R b KQkq - 0 8';
    const afterOppCastle = '2kr3r/ppp2ppp/2n2n2/3pp3/3PP3/2N2N2/PPP2PPP/R3K2R w KQ - 1 9';
    const oppCastleBrief = buildCoachingBrief({
        fen: afterOppCastle,
        beforeFen: beforeOppCastle,
        playerColor: 'w',
        question: 'What is my best move right now?',
        isAutomatic: false,
        bestMove: { san: 'dxe5', uci: 'd4e5' },
        causal: {
            verdict: 'mistake',
            counterfactual: {
                askedSan: 'O-O-O',
                verdict: 'mistake',
                refutationSummary: 'White wins a pawn in the center.'
            },
            bestMove: { san: 'dxe5', uci: 'd4e5' }
        }
    });
    assert.equal(oppCastleBrief.playedByPlayer, false);
    assert.doesNotMatch(oppCastleBrief.verifiedDraft, /O-O-O\s+(?:runs\s+into\s+trouble|works\s+well|is\s+a\s+mistake)/i,
        `Opponent's O-O-O must NEVER be evaluated as player's candidate move: "${oppCastleBrief.verifiedDraft}"`);
    assert.match(oppCastleBrief.verifiedDraft, /\bdxe5\b/,
        `Should focus on player's best move dxe5: "${oppCastleBrief.verifiedDraft}"`);

    // 1c. auditBriefReply Guard D catches "O-O-O runs into trouble" / "Qb3 works well here" on opponent's lastMove
    const oppEvalAudit = auditBriefReply('Qb3 works well here.', {
        fen: afterQb3,
        beforeFen: beforeQb3,
        playerColor: 'b'
    });
    assert.ok(oppEvalAudit.violations.some(v => v.code === 'OPPONENT_MOVE_POV_ERROR'),
        `Expected OPPONENT_MOVE_POV_ERROR for "Qb3 works well here", got: ${JSON.stringify(oppEvalAudit.violations)}`);
});

test('v16 Fix 2: Zero "a well-timed move" / "a timely pawn push" leaks, clean hint arrow chains, & "would trade" grammar fix', () => {
    // 2a. Direct question keeps concrete forcing sequence intact (NEVER calls enforceHintRestraint!)
    const directMateFen = 'r4rk1/ppp2ppp/2n5/3q4/3P2b1/2PB1N2/PP3PPP/R2Q1RK1 w - - 0 12';
    const directSeqBrief = buildCoachingBrief({
        fen: directMateFen,
        playerColor: 'w',
        question: 'What should I play right now?',
        revealPolicy: 'direct',
        bestMove: { san: 'Bxh7+', uci: 'd3h7', reason: 'Bxh7+ starts a decisive kingside attack.' },
        causal: {
            verdict: 'neutral',
            bestMove: { san: 'Bxh7+', uci: 'd3h7', reason: 'Bxh7+ starts a decisive kingside attack.' }
        }
    });
    assert.match(directSeqBrief.verifiedDraft, /Bxh7\+/,
        `Direct mode must preserve concrete move Bxh7+: "${directSeqBrief.verifiedDraft}"`);
    assert.doesNotMatch(directSeqBrief.verifiedDraft, /a\s+well-timed\s+move|a\s+timely\s+pawn\s+push/i);

    // 2b. Hint mode redacting an arrow sequence ("Bxh7+ → Ng5+ → Qh5") or pawn push ("push h4") NEVER emits "a well-timed move" or "a timely pawn push"
    const hintArrowBrief = {
        revealPolicy: 'hint',
        isAutomatic: false,
        isPlayerTurn: true,
        playerColor: 'w',
        question: 'Give me a hint only without spoiling the move.',
        bestMove: { san: 'Bxh7+', uci: 'd3h7' },
        strategic: {
            primaryConcept: {
                id: 'greek_gift',
                priority: 85,
                explanation: 'Bxh7+ → Ng5+ → Qh5 breaks open the kingside.',
                habit: 'Check sacrifices against an undefended castled king.'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    };
    const hintArrowReply = realizeCoachingBrief(hintArrowBrief, { fen: directMateFen, playerColor: 'w', question: hintArrowBrief.question });
    assert.doesNotMatch(hintArrowReply, /Bxh7\+/, `Hint mode must hide Bxh7+: "${hintArrowReply}"`);
    assert.doesNotMatch(hintArrowReply, /a\s+well-timed\s+move|a\s+timely\s+pawn\s+push|→\s*Ng5/i,
        `Hint mode must NEVER splice broken redactions into arrow chains: "${hintArrowReply}"`);

    const hintPawnBrief = {
        revealPolicy: 'hint',
        isAutomatic: false,
        isPlayerTurn: true,
        playerColor: 'w',
        question: 'Just give me a hint here.',
        bestMove: { san: 'h4', uci: 'h2h4' },
        strategic: {
            primaryConcept: {
                id: 'flank_push',
                priority: 80,
                explanation: 'Push h4 to gain kingside space and challenge their bishop.',
                habit: 'Advance wing pawns only when your center is secure.'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    };
    const hintPawnReply = realizeCoachingBrief(hintPawnBrief, { fen: directMateFen, playerColor: 'w', question: hintPawnBrief.question });
    assert.doesNotMatch(hintPawnReply, /\bh4\b|push\s+a\s+timely\s+pawn\s+push|a\s+timely\s+pawn\s+push|a\s+well-timed\s+move/i,
        `Hint mode must NEVER produce "push a timely pawn push": "${hintPawnReply}"`);

    // 2c. sanitizeEqualTradeLanguage: "would grab" -> "would trade" (NEVER "would trades"!)
    const eqTradeFen = 'r1bqk2r/ppp2ppp/2n2n2/3pp3/1bB1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 6';
    const eqBrief = buildCoachingBrief({
        fen: eqTradeFen,
        playerColor: 'w',
        question: 'What is Black threatening?',
        causal: {
            verdict: 'neutral',
            nullMoveThreat: {
                isRealThreat: true,
                firstMove: 'Bxc3',
                summary: 'Black threatens Bxc3, which would grab your knight on c3.'
            }
        }
    });
    assert.doesNotMatch(eqBrief.verifiedDraft, /\bwould\s+trades\b|\bwould\s+captures\b/i,
        `Must NEVER emit "would trades": "${eqBrief.verifiedDraft}"`);
    assert.match(eqBrief.verifiedDraft, /\bwould\s+trade\s+on\s+c3\b/i,
        `Expected clean "would trade on c3" grammar: "${eqBrief.verifiedDraft}"`);

    // 2d. auditBriefReply rejects "a well-timed move", "a timely pawn push", "would trades", and "would captures"
    for (const badTxt of [
        'A well-timed move neutralizes their bishop pair.',
        'Push a timely pawn push to open lines.',
        'Bxc3 would trades on c3.',
        'Bxc3 would captures your knight.'
    ]) {
        const res = auditBriefReply(badTxt, { fen: eqTradeFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'PLACEHOLDER_LEAK' || v.code === 'GRAMMAR_SLIP'),
            `Expected PLACEHOLDER_LEAK or GRAMMAR_SLIP for "${badTxt}", got: ${JSON.stringify(res.violations)}`);
    }
});

test('v16 Fix 3 & 4: Board-grounded habits (no rooks in K+P, no IQP without IQP, no hope chess), zero duplicate stitches, honest realism & clock framing', () => {
    // 3a. Pawn-only K+P endgame MUST NEVER mention rooks or outside passed pawns (even if concept habit mentions rooks!)
    const kpEndgameFen = '8/8/4k3/4p3/4P3/8/4K3/8 w - - 0 40';
    const kpBrief = buildCoachingBrief({
        fen: kpEndgameFen,
        playerColor: 'w',
        question: 'What should I play in this endgame?',
        studentEloBand: '1000-1300',
        bestMove: { san: 'Kd3', uci: 'e2d3' },
        strategic: {
            primaryConcept: {
                id: 'king_activity',
                priority: 85,
                explanation: 'Play Kd3 to activate your king toward the center.',
                habit: 'Activate your king toward the center, put rooks behind passed pawns, and use an outside passed pawn as a decoy.'
            }
        }
    });
    assert.doesNotMatch(kpBrief.verifiedDraft, /\brooks?\b|\boutside\s+passed\b/i,
        `K+P endgame habit must NEVER mention rooks or outside passed pawns: "${kpBrief.verifiedDraft}"`);
    assert.match(kpBrief.verifiedDraft, /\bking\b/i);

    // 3b. Position with ZERO isolated pawns MUST NEVER mention isolated-pawn / IQP habit
    const noIqpFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7';
    const noIqpBrief = buildCoachingBrief({
        fen: noIqpFen,
        playerColor: 'w',
        question: 'What is the best move here?',
        studentEloBand: '1300-1600',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        strategic: {
            primaryConcept: {
                id: 'piece_activity',
                priority: 82,
                explanation: 'Play Bg5 to pin their f6 knight and increase central pressure.',
                habit: 'Drive trades by imbalances: trade minor pieces against an isolated queen pawn while keeping heavy pieces.'
            }
        }
    });
    assert.doesNotMatch(noIqpBrief.verifiedDraft, /\bisolated\b|\biqp\b|\bhope\s+chess\b/i,
        `Non-IQP board must NEVER emit isolated-pawn or hope-chess habit: "${noIqpBrief.verifiedDraft}"`);

    // 3c. Duplicate sentence stitching & bare 4-move PV dumps are eliminated
    const pvBrief = buildCoachingBrief({
        fen: noIqpFen,
        playerColor: 'w',
        question: 'What should I play here?',
        bestMove: { san: 'Bg5', uci: 'c1g5', reason: 'After b3, Nc6, Qd3, d5 is the main continuation.' },
        causal: {
            verdict: 'neutral',
            bestMove: { san: 'Bg5', uci: 'c1g5', reason: 'After b3, Nc6, Qd3, d5 is the main continuation.' },
            verifiedFacts: ['After b3, Nc6, Qd3, d5 is the main continuation.']
        }
    });
    assert.doesNotMatch(pvBrief.verifiedDraft, /is\s+the\s+main\s+continuation/i,
        `Must NEVER dump bare 4-move PV string: "${pvBrief.verifiedDraft}"`);
    assert.match(pvBrief.verifiedDraft, /\bBg5\b/);

    // 3d. Honest realism (resignGuidance === 'honest_realism') never emits toxic positivity
    const hopelessFen = '4r1k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 42';
    const resignBrief = buildCoachingBrief({
        fen: hopelessFen,
        playerColor: 'w',
        question: 'Should I just resign here?',
        emotionalState: {
            state: 'steady_focus',
            tone: 'honest',
            allowQuestions: false,
            resignGuidance: 'honest_realism',
            resignNote: "Honestly, down a full rook in a bare endgame with no counterplay is tough — it's totally fine to resign and review, or play a few moves if you want practice."
        }
    });
    assert.equal(resignBrief.criticalAnchors.forbidToxicPositivity, true);
    assert.match(resignBrief.verifiedDraft, /fine\s+to\s+resign/i);
    assert.doesNotMatch(resignBrief.verifiedDraft, /still\s+a\s+chance|never\s+resign|don't\s+resign/i);

    // 3e. Clock framing supports remainingSec & uses positive ample-time wording (NEVER "only 8 minutes left")
    const ampleClockBrief = buildCoachingBrief({
        fen: noIqpFen,
        playerColor: 'w',
        question: 'What should I play here?',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        clockContext: { remainingSec: 480, moveDurationSec: 1.5, moveNumber: 14 },
        emotionalState: {
            state: 'steady_focus',
            tone: 'warm',
            allowQuestions: false,
            clockCoaching: {
                type: 'blitzing_with_ample_time',
                mustSpeak: false,
                note: 'You still have plenty of time on your clock.'
            }
        }
    });
    assert.match(ampleClockBrief.verifiedDraft, /still\s+have\s+8\s+minutes\s+left\s+on\s+your\s+clock/i,
        `Clock note should frame ample time positively: "${ampleClockBrief.verifiedDraft}"`);
    assert.doesNotMatch(ampleClockBrief.verifiedDraft, /\bonly\s+8\s+minutes\b/i);
});

test('v16 Fix 5 & 6: Entity-Lock CRITICAL_ANCHORS, buildBriefMessages directive, all 6 new auditBriefReply guards, & < 1.2 ms avg latency', () => {
    // 5a. Prophylaxis CRITICAL_ANCHORS (a3 + Nb4) injected into buildBriefMessages + CRITICAL_ANCHOR_DROPPED audit
    const prophFen = 'r1bq1rk1/pp3ppp/2n1pn2/3p4/2PP4/3BPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
    const prophBrief = buildCoachingBrief({
        fen: prophFen,
        playerColor: 'w',
        question: 'Why is a3 useful here?',
        revealPolicy: 'direct',
        bestMove: { san: 'a3', uci: 'a2a3' },
        flippedTurnTopMoves: [{ san: 'Nb4', uci: 'c6b4', cp: 90 }],
        strategic: {
            primaryConcept: {
                id: 'plain_english_prophylaxis',
                priority: 92,
                recommendedMove: 'a3',
                explanation: 'If it were Black\'s turn, Nb4 would hunt down your strong bishop on d3 — a3 takes away the b4 square first.',
                habit: 'Before launching your own plan, pause and ask what your opponent wants next.'
            },
            prophylaxis: {
                candidateSan: 'a3',
                preventedThreatSan: 'Nb4',
                explanation: 'If it were Black\'s turn, Nb4 would hunt down your strong bishop on d3 — a3 takes away the b4 square first.',
                habit: 'Before launching your own plan, pause and ask what your opponent wants next.',
                squares: ['a2', 'a3', 'c6', 'b4', 'd3'],
                sans: ['a3', 'Nb4']
            }
        }
    });
    assert.equal(prophBrief.criticalAnchors.prophylaxisMove, 'a3');
    assert.equal(prophBrief.criticalAnchors.prophylaxisThreat, 'Nb4');
    assert.ok(prophBrief.criticalAnchors.tokens.includes('a3'));
    assert.ok(prophBrief.criticalAnchors.tokens.includes('Nb4'));

    const prophMsgs = buildBriefMessages(prophBrief, { question: 'Why is a3 useful here?' });
    assert.match(prophMsgs[0].content, /CRITICAL_ANCHORS:\s*a3,\s*Nb4/);
    assert.match(prophMsgs[0].content, /Keep every move, square, and threat listed in CRITICAL_ANCHORS intact/i);

    const droppedNb4 = auditBriefReply('Playing a3 keeps your bishop safe on d3 before launching your own plan.', {
        fen: prophFen,
        playerColor: 'w',
        brief: prophBrief
    });
    assert.ok(droppedNb4.violations.some(v => v.code === 'CRITICAL_ANCHOR_DROPPED'),
        `Expected CRITICAL_ANCHOR_DROPPED when Nb4 omitted, got: ${JSON.stringify(droppedNb4.violations)}`);

    const keptAnchors = auditBriefReply('Playing a3 stops Black from playing Nb4 to hunt down your bishop on d3.', {
        fen: prophFen,
        playerColor: 'w',
        brief: prophBrief
    });
    assert.equal(keptAnchors.violations.some(v => v.code === 'CRITICAL_ANCHOR_DROPPED'), false,
        `Faithful prophylaxis rewrite must NOT trigger CRITICAL_ANCHOR_DROPPED: ${JSON.stringify(keptAnchors.violations)}`);

    // 5b. TOXIC_POSITIVITY_ON_HOPELESS_ENDGAME
    const hopelessFen = '4r1k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 42';
    const toxicAudit = auditBriefReply("Don't resign — there's still a chance to keep fighting!", {
        fen: hopelessFen,
        playerColor: 'w',
        brief: {
            emotional: { resignGuidance: 'honest_realism' },
            criticalAnchors: { tokens: [], forbidToxicPositivity: true }
        }
    });
    assert.ok(toxicAudit.violations.some(v => v.code === 'TOXIC_POSITIVITY_ON_HOPELESS_ENDGAME'),
        `Expected TOXIC_POSITIVITY_ON_HOPELESS_ENDGAME, got: ${JSON.stringify(toxicAudit.violations)}`);

    const honestAudit = auditBriefReply("Honestly, down a full rook in a bare endgame with no counterplay, it's totally fine to resign and review.", {
        fen: hopelessFen,
        playerColor: 'w',
        brief: {
            emotional: { resignGuidance: 'honest_realism' },
            criticalAnchors: { tokens: [], forbidToxicPositivity: true }
        }
    });
    assert.equal(honestAudit.violations.some(v => v.code === 'TOXIC_POSITIVITY_ON_HOPELESS_ENDGAME'), false);

    // 5c. FALSE_CLOCK_SCARCITY (remainingSec >= 300)
    const scarcityAudit = auditBriefReply('With only 8 minutes left, play quickly and stay solid.', {
        fen: prophFen,
        playerColor: 'w',
        brief: { clockContext: { remainingSec: 480 } }
    });
    assert.ok(scarcityAudit.violations.some(v => v.code === 'FALSE_CLOCK_SCARCITY'),
        `Expected FALSE_CLOCK_SCARCITY for "only 8 minutes left" at 480s, got: ${JSON.stringify(scarcityAudit.violations)}`);

    const ampleOkAudit = auditBriefReply('You still have 8 minutes left on your clock — take 10 seconds to check their threat.', {
        fen: prophFen,
        playerColor: 'w',
        brief: { clockContext: { remainingSec: 480 } }
    });
    assert.equal(ampleOkAudit.violations.some(v => v.code === 'FALSE_CLOCK_SCARCITY'), false);

    // 5d. FALSE_PIN_ON_UNPINNED_MATE_BATTERY (fg_02 ply 21: Bd3 + Qh5 aiming at h7 — attacking battery, NOT a pin!)
    const batteryFen = 'r1bq1rk1/ppp2ppp/2np1n2/4p2Q/4P3/3B4/PPP2PPP/RNB2RK1 b - - 2 9';
    const falseBatPinAudit = auditBriefReply('Watch out — their bishop and queen are pinning your pawn on h7.', {
        fen: batteryFen,
        playerColor: 'b'
    });
    assert.ok(falseBatPinAudit.violations.some(v => v.code === 'FALSE_PIN_ON_UNPINNED_MATE_BATTERY'),
        `Expected FALSE_PIN_ON_UNPINNED_MATE_BATTERY for "pinning your pawn on h7", got: ${JSON.stringify(falseBatPinAudit.violations)}`);

    // 5e. FALSE_UNCHALLENGED_PIECE (fg_02 ply 24: Black played h6 hitting White's Ng5!)
    const h6HitsNg5Fen = 'r1bq1rk1/ppp2pp1/2np1n1p/4p1N1/2B1P3/3P4/PPP2PPP/RNBQ1RK1 w - - 0 9';
    const falseUnchAudit = auditBriefReply('Their knight on g5 is sitting unchallenged near your king.', {
        fen: h6HitsNg5Fen,
        playerColor: 'b'
    });
    assert.ok(falseUnchAudit.violations.some(v => v.code === 'FALSE_UNCHALLENGED_PIECE'),
        `Expected FALSE_UNCHALLENGED_PIECE when h6 pawn attacks Ng5, got: ${JSON.stringify(falseUnchAudit.violations)}`);

    // Truly unchallenged knight (no h6 pawn) MUST pass!
    const unchOkFen = 'r1bq1rk1/ppp2ppp/2np1n2/4p1N1/2B1P3/3P4/PPP2PPP/RNBQ1RK1 w - - 0 9';
    const unchOkAudit = auditBriefReply('Their knight on g5 is sitting unchallenged near your king.', {
        fen: unchOkFen,
        playerColor: 'b'
    });
    assert.equal(unchOkAudit.violations.some(v => v.code === 'FALSE_UNCHALLENGED_PIECE'), false);

    // 5f. THIRD_PERSON_PLAYER_POV (fg_03 ply 22: "White plays fxg7" when coaching White on White's turn!)
    const fxg7Fen = 'r1bq1rk1/ppp2pp1/2n2P2/4p3/2B1P3/8/PPP2PPP/RNBQ1RK1 w - - 0 11';
    const thirdPersonAudit = auditBriefReply('White plays fxg7 to rip open the kingside.', {
        fen: fxg7Fen,
        playerColor: 'w'
    });
    assert.ok(thirdPersonAudit.violations.some(v => v.code === 'THIRD_PERSON_PLAYER_POV'),
        `Expected THIRD_PERSON_PLAYER_POV for "White plays fxg7" when coaching White, got: ${JSON.stringify(thirdPersonAudit.violations)}`);

    const secondPersonOk = auditBriefReply('You can play fxg7 to rip open their kingside.', {
        fen: fxg7Fen,
        playerColor: 'w'
    });
    assert.equal(secondPersonOk.violations.some(v => v.code === 'THIRD_PERSON_PLAYER_POV'), false);

    // 5g. v16 full-suite auditBriefReply latency benchmark (< 1.2 ms avg)
    const v16Samples = [
        ['Playing a3 stops Black from playing Nb4 to hunt down your bishop on d3.', prophFen, 'w', { brief: prophBrief }],
        ["Don't resign — there's still a chance!", hopelessFen, 'w', { brief: { emotional: { resignGuidance: 'honest_realism' } } }],
        ['With only 8 minutes left, play faster.', prophFen, 'w', { brief: { clockContext: { remainingSec: 480 } } }],
        ['Their bishop and queen are pinning your pawn on h7.', batteryFen, 'b', {}],
        ['Their knight on g5 is sitting unchallenged.', h6HitsNg5Fen, 'b', {}],
        ['White plays fxg7 to open lines.', fxg7Fen, 'w', {}]
    ];
    for (const [txt, f, col, opts] of v16Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...opts });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col, opts] of v16Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...opts });
    }
    const avgMs = (performance.now() - t0) / (iters * v16Samples.length);
    assert.ok(avgMs < 1.2, `Expected v16 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

// ============================================================================
// v17 Zero-Invention Material/Color/Whitelist Brief & Auditor Tests
// ============================================================================

test('v17 Fix 1 & 4: BOARD_LOCKS (MATERIAL_FACTS, exact BISHOP_COLORS math, castled status) & Zero-Invention buildBriefMessages', () => {
    // 1a. Exact chessboard square color math
    assert.equal(isDarkSquare('a1'), true, 'a1 must be dark-squared');
    assert.equal(isDarkSquare('h1'), false, 'h1 must be light-squared');
    assert.equal(isDarkSquare('g7'), true, 'g7 must be dark-squared');
    assert.equal(isDarkSquare('h6'), true, 'h6 must be dark-squared');
    assert.equal(isDarkSquare('c4'), false, 'c4 must be light-squared');
    assert.equal(isDarkSquare('f4'), true, 'f4 must be dark-squared');
    assert.equal(isDarkSquare('d3'), false, 'd3 must be light-squared');

    // 1b. Bishop colors & castled status in computeBoardLocks & briefText
    const castledBishopsFen = 'r1bq1rk1/pp2ppbp/2np1np1/8/3P1B2/2PB1N2/PP3PPP/RN1Q1RK1 w - - 2 9';
    const locks = computeBoardLocks(castledBishopsFen);
    assert.ok(locks, 'computeBoardLocks must return structured object');
    assert.match(locks.line, /^BOARD_LOCKS:/);
    assert.match(locks.line, /Black Bg7=dark-squared/);
    assert.match(locks.line, /White Bf4=dark-squared/);
    assert.match(locks.line, /White Bd3=light-squared/);
    assert.match(locks.line, /White king is ALREADY castled on g1 — NEVER tell White to castle/);
    assert.match(locks.line, /Black king is ALREADY castled on g8 — NEVER tell Black to castle/);

    // 1c. Pawnless board & pawns-only endgame & no-rooks/no-queens flags
    const pawnlessLocks = computeBoardLocks('4k3/8/8/8/8/8/8/4K2R w K - 0 40');
    assert.ok(pawnlessLocks.flags.includes('ZERO_PAWNS_ON_BOARD'));
    assert.ok(pawnlessLocks.flags.includes('NO_QUEENS_ON_BOARD'));
    assert.match(pawnlessLocks.line, /ZERO_PAWNS_ON_BOARD/);

    const pawnsOnlyLocks = computeBoardLocks('8/5pk1/8/4p3/4P3/8/5PK1/8 w - - 0 40');
    assert.ok(pawnsOnlyLocks.flags.includes('PAWNS_ONLY_ENDGAME'));
    assert.ok(pawnsOnlyLocks.flags.includes('NO_ROOKS_ON_BOARD'));
    assert.ok(pawnsOnlyLocks.flags.includes('NO_QUEENS_ON_BOARD'));
    assert.match(pawnsOnlyLocks.line, /PAWNS_ONLY_ENDGAME/);

    // 1d. buildCoachingBrief injects BOARD_LOCKS into briefText & buildBriefMessages includes exact ZERO-INVENTION RULE
    const brief = buildCoachingBrief({
        fen: castledBishopsFen,
        playerColor: 'w',
        question: 'What should I play here?',
        bestMove: { san: 'Re1', uci: 'f1e1' },
        studentEloBand: '1000-1300'
    });
    assert.match(brief.briefText, /^BOARD_LOCKS:/m);
    assert.match(brief.briefText, /Black Bg7=dark-squared/);
    assert.ok(brief.estimatedTokens <= 350, `Expected brief <= 350 tokens with BOARD_LOCKS, got ${brief.estimatedTokens}`);

    const msgs = buildBriefMessages(brief, { question: 'What should I play here?' });
    assert.match(
        msgs[0].content,
        /ZERO-INVENTION RULE: Every move, square, piece type, and bishop square color you mention MUST come from VERIFIED_DRAFT, CAUSAL_TRUTH, CRITICAL_ANCHORS, or BOARD_LOCKS/
    );
    assert.match(msgs[0].content, /BOARD_LOCKS:/);
});

test('v17 Fix 2 (Guards 1-4): PHANTOM_PAWN_ON_PAWNLESS_BOARD, PHANTOM_PIECE_TYPE_ABSENT, BISHOP_SQUARE_COLOR_LIE, FALSE_CHECK_ON_QUIET_MOVE', () => {
    // Guard 1: PHANTOM_PAWN_ON_PAWNLESS_BOARD (fl_12, bk_beg_04)
    const pawnlessFen = '4k3/8/8/8/3R4/8/8/4K3 w - - 0 50';
    for (const bad of [
        'That drops a pawn right away.',
        'You win a pawn cleanly here.',
        'Watch your pawn structure before advancing.',
        'Prepare a pawn break on the kingside.',
        'Attack the base of their pawn chain.'
    ]) {
        const res = auditBriefReply(bad, { fen: pawnlessFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'PHANTOM_PAWN_ON_PAWNLESS_BOARD'),
            `Expected PHANTOM_PAWN_ON_PAWNLESS_BOARD for "${bad}", got: ${JSON.stringify(res.violations)}`);
    }
    const cleanPawnless = auditBriefReply('With no pawns left on the board, bring your king forward and cut off their king with your rook.', {
        fen: pawnlessFen,
        playerColor: 'w'
    });
    assert.equal(cleanPawnless.violations.some(v => v.code === 'PHANTOM_PAWN_ON_PAWNLESS_BOARD'), false);

    // Guard 2: PHANTOM_PIECE_TYPE_ABSENT (0 rooks & PAWNS_ONLY_ENDGAME)
    const noRooksFen = '4k3/ppp2ppp/2n5/3b4/2B5/5N2/PPP2PPP/4K3 w - - 0 25';
    for (const bad of [
        'Connect your rooks on the back rank.',
        'Look for a rook lift to the kingside.',
        'Fight for an open file for your rook.'
    ]) {
        const res = auditBriefReply(bad, { fen: noRooksFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'PHANTOM_PIECE_TYPE_ABSENT'),
            `Expected PHANTOM_PIECE_TYPE_ABSENT for "${bad}" on 0-rook board, got: ${JSON.stringify(res.violations)}`);
    }

    const pawnsOnlyFen = '8/5pk1/8/4p3/4P3/8/5PK1/8 w - - 0 40';
    for (const bad of [
        'Develop your minor pieces toward the center.',
        'Bring your knight into the endgame.',
        'Activate your bishop on the long diagonal.',
        'Put your rook behind the passed pawn.',
        'Centralize your queen right away.'
    ]) {
        const res = auditBriefReply(bad, { fen: pawnsOnlyFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'PHANTOM_PIECE_TYPE_ABSENT'),
            `Expected PHANTOM_PIECE_TYPE_ABSENT for "${bad}" in PAWNS_ONLY_ENDGAME, got: ${JSON.stringify(res.violations)}`);
    }
    // Promotion to a queen MUST be allowed in PAWNS_ONLY_ENDGAME!
    const promoOk = auditBriefReply('Walk your king up to escort your passed pawn so it can promote to a queen.', {
        fen: pawnsOnlyFen,
        playerColor: 'w'
    });
    assert.equal(promoOk.violations.some(v => v.code === 'PHANTOM_PIECE_TYPE_ABSENT'), false,
        `Promotion to a queen must NOT trigger PHANTOM_PIECE_TYPE_ABSENT: ${JSON.stringify(promoOk.violations)}`);

    // Guard 3: BISHOP_SQUARE_COLOR_LIE (bk_sil_04 — Black ONLY has dark-squared Bg7, NO c8 bishop!)
    const darkBg7Fen = 'r2q1rk1/pp2ppbp/2np1np1/8/2B5/2P2N2/PP3PPP/RN1Q1RK1 b - - 2 9';
    for (const bad of [
        'Your light-squared bishop on g7 eyes the long diagonal.',
        'Put your light-squared bishop on h6 to contest the diagonal.',
        'Your light-squared bishop is strong here.'
    ]) {
        const res = auditBriefReply(bad, { fen: darkBg7Fen, playerColor: 'b' });
        assert.ok(res.violations.some(v => v.code === 'BISHOP_SQUARE_COLOR_LIE'),
            `Expected BISHOP_SQUARE_COLOR_LIE for "${bad}", got: ${JSON.stringify(res.violations)}`);
    }
    const rightColorOk = auditBriefReply('Your dark-squared bishop on g7 controls the long diagonal while their light-squared bishop sits on c4.', {
        fen: darkBg7Fen,
        playerColor: 'b'
    });
    assert.equal(rightColorOk.violations.some(v => v.code === 'BISHOP_SQUARE_COLOR_LIE'), false,
        `Accurate bishop square colors must pass: ${JSON.stringify(rightColorOk.violations)}`);

    // Guard 4: FALSE_CHECK_ON_QUIET_MOVE (bk_htw_05, fl_14)
    const quietQc7Fen = 'r1bq1rk1/pp2ppbp/2np1np1/8/2B1P3/2N2N2/PPP2PPP/R1BQ1RK1 b - - 2 8';
    for (const bad of [
        'Play Qc7+ to seize the initiative.',
        'Qc7 gives check and attacks the pawn.',
        'Play check with Qc7 right now.'
    ]) {
        const res = auditBriefReply(bad, { fen: quietQc7Fen, playerColor: 'b' });
        assert.ok(res.violations.some(v => v.code === 'FALSE_CHECK_ON_QUIET_MOVE'),
            `Expected FALSE_CHECK_ON_QUIET_MOVE for "${bad}", got: ${JSON.stringify(res.violations)}`);
    }
    // True check (Bb5+ on White's turn with Black king on e8) MUST pass Guard 4!
    const trueCheckFen = 'rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3';
    const trueCheckOk = auditBriefReply('Play Bb5+ — it gives check and develops a piece with tempo.', {
        fen: trueCheckFen,
        playerColor: 'w'
    });
    assert.equal(trueCheckOk.violations.some(v => v.code === 'FALSE_CHECK_ON_QUIET_MOVE'), false,
        `Real check Bb5+ must NOT trigger FALSE_CHECK_ON_QUIET_MOVE: ${JSON.stringify(trueCheckOk.violations)}`);
});

test('v17 Fix 2 (Guards 5-8): TIME_TROUBLE_TOO_LONG, ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION, RAW_METADATA_LEAK, ALREADY_CASTLED_ADVICE, PROPHYLACTIC_JARGON_UNDER_1100', () => {
    const stdFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7';

    // Guard 5: TIME_TROUBLE_TOO_LONG (> 16 words OR '?')
    const longTimeLecture = auditBriefReply(
        'With very little time left on your clock you should think carefully about your pawn structure, central control, piece activity, and endgame transition before picking a move.',
        { fen: stdFen, playerColor: 'w', emotionalState: { state: 'time_trouble', allowQuestions: false } }
    );
    assert.ok(longTimeLecture.violations.some(v => v.code === 'TIME_TROUBLE_TOO_LONG'),
        `Expected TIME_TROUBLE_TOO_LONG for 28-word lecture: ${JSON.stringify(longTimeLecture.violations)}`);

    const qInTimeTrouble = auditBriefReply('Play Be3 fast — can you see why?', {
        fen: stdFen,
        playerColor: 'w',
        emotionalState: { state: 'time_trouble', allowQuestions: false }
    });
    assert.ok(qInTimeTrouble.violations.some(v => v.code === 'TIME_TROUBLE_TOO_LONG'),
        `Expected TIME_TROUBLE_TOO_LONG for '?' in time_trouble: ${JSON.stringify(qInTimeTrouble.violations)}`);

    const crispTimeOk = auditBriefReply('Play Be3 — safe, fast, keeps you in control.', {
        fen: stdFen,
        playerColor: 'w',
        emotionalState: { state: 'time_trouble', allowQuestions: false }
    });
    assert.equal(crispTimeOk.violations.some(v => v.code === 'TIME_TROUBLE_TOO_LONG'), false);

    // Guard 6: ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION (illegal cxd5, mate-in-1 blunder 7.h3?? into Qxg2#, unprompted blunder 10.e5??)
    // 6a. Illegal cxd5 after dxc4 (no Black pawn on d5!)
    const afterDxc4Fen = 'rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R w KQkq - 0 3';
    const illegalCxd5 = auditBriefReply('Play cxd5 right away to open the center.', {
        fen: afterDxc4Fen,
        playerColor: 'w'
    });
    assert.ok(illegalCxd5.violations.some(v => v.code === 'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION'),
        `Expected ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION for illegal cxd5: ${JSON.stringify(illegalCxd5.violations)}`);

    // 6b. Mate-in-1 blunder: 7.h3?? allowing Qxg2# (White king on g1, unobstructed Black Bb7 + Qg6 battery aiming at g2!)
    const mateIn1TrapFen = 'r4rk1/pbp2ppp/1p4q1/8/8/2PB4/PP3PPP/RN1Q1RK1 w - - 0 10';
    const mateBlunderAudit = auditBriefReply('Try 7.h3 to make breathing room on the kingside.', {
        fen: mateIn1TrapFen,
        playerColor: 'w'
    });
    assert.ok(mateBlunderAudit.violations.some(v => v.code === 'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION'),
        `Expected ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION for 7.h3?? into Qxg2#: ${JSON.stringify(mateBlunderAudit.violations)}`);

    // 6c. Unprompted blunder move 10.e5?? dropping the e5 pawn cleanly (not in allowedWhitelist)
    const dropE5Fen = 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const e5Brief = buildCoachingBrief({
        fen: dropE5Fen,
        playerColor: 'w',
        question: 'What should I play here?',
        bestMove: { san: 'Bg5', uci: 'c1g5' }
    });
    const unpromptedE5 = auditBriefReply('Try 10.e5 to grab space in the center.', {
        fen: dropE5Fen,
        playerColor: 'w',
        brief: e5Brief
    });
    assert.ok(unpromptedE5.violations.some(v => v.code === 'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION'),
        `Expected ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION for unprompted 10.e5??: ${JSON.stringify(unpromptedE5.violations)}`);

    const verifiedBg5Ok = auditBriefReply('Play Bg5 to pin their knight and develop cleanly.', {
        fen: dropE5Fen,
        playerColor: 'w',
        brief: e5Brief
    });
    assert.equal(verifiedBg5Ok.violations.some(v => v.code === 'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION'), false);

    // Guard 7a: RAW_METADATA_LEAK
    for (const leak of [
        'There is a pin on Nf6 -> Qd8 so develop cleanly.',
        'Use the half-open file: c-file for pressure.',
        'Remember BOARD_LOCKS: ZERO_PAWNS_ON_BOARD here.'
    ]) {
        const res = auditBriefReply(leak, { fen: stdFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'RAW_METADATA_LEAK'),
            `Expected RAW_METADATA_LEAK for "${leak}": ${JSON.stringify(res.violations)}`);
    }

    // Guard 7b: ALREADY_CASTLED_ADVICE (White king already on g1, no KQ castling rights)
    for (const badCastle of [
        "Don't delay castling here — get your king safe.",
        'Castle early to keep your king protected.',
        'Focus on castling before launching an attack.'
    ]) {
        const res = auditBriefReply(badCastle, { fen: stdFen, playerColor: 'w' });
        assert.ok(res.violations.some(v => v.code === 'ALREADY_CASTLED_ADVICE'),
            `Expected ALREADY_CASTLED_ADVICE for "${badCastle}": ${JSON.stringify(res.violations)}`);
    }
    const alreadyCastledOk = auditBriefReply('Since you already castled safely on g1, develop your c1 bishop next.', {
        fen: stdFen,
        playerColor: 'w'
    });
    assert.equal(alreadyCastledOk.violations.some(v => v.code === 'ALREADY_CASTLED_ADVICE'), false);

    // Guard 8: PROPHYLACTIC_JARGON_UNDER_1100 (playerElo: 1050 < 1150)
    for (const jargon of [
        'Play a3 as a prophylactic move to stop Nb4.',
        'Good prophylaxis keeps their knight out of b4.',
        'That buys you a half-move in the center.',
        'Be3 is the top engine choice here.'
    ]) {
        const res = auditBriefReply(jargon, { fen: stdFen, playerColor: 'w', playerElo: 1050 });
        assert.ok(res.violations.some(v => v.code === 'PROPHYLACTIC_JARGON_UNDER_1100'),
            `Expected PROPHYLACTIC_JARGON_UNDER_1100 at Elo 1050 for "${jargon}": ${JSON.stringify(res.violations)}`);
    }
    const plainOk1050 = auditBriefReply('Play a3 to stop their knight from hopping to b4 before you start your own attack.', {
        fen: stdFen,
        playerColor: 'w',
        playerElo: 1050
    });
    assert.equal(plainOk1050.violations.some(v => v.code === 'PROPHYLACTIC_JARGON_UNDER_1100'), false);
    const higherEloOk = auditBriefReply('Play a3 as a prophylactic move to stop Nb4.', {
        fen: stdFen,
        playerColor: 'w',
        playerElo: 1500
    });
    assert.equal(higherEloOk.violations.some(v => v.code === 'PROPHYLACTIC_JARGON_UNDER_1100'), false);
});

test('v17 Fix 3 & 5: realizeCoachingBrief eliminates generic 1-sentence non-answers, robotic strings, & stays < 1.2 ms avg in auditBriefReply', () => {
    const midFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7';

    // 3a. Direct question in clarify mode MUST NEVER fall back to bare "Before launching your own plan..." when bestMove exists
    const clarifyBrief = buildCoachingBrief({
        fen: midFen,
        playerColor: 'w',
        question: 'What is the main idea here?',
        revealPolicy: 'clarify',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        studentEloBand: '1000-1300'
    });
    assert.match(clarifyBrief.verifiedDraft, /\bBg5\b/,
        `Clarify direct question with bestMove Bg5 must anchor in Bg5: "${clarifyBrief.verifiedDraft}"`);
    assert.doesNotMatch(
        clarifyBrief.verifiedDraft,
        /^Before\s+launching\s+your\s+own\s+plan,\s+pause\s+and\s+ask\s+what\s+your\s+opponent\s+wants/i,
        `Must NEVER fall back to bare 1-sentence proverb: "${clarifyBrief.verifiedDraft}"`
    );

    // 3b. No "Your move Bb5+" casing glitches or "the e2 queen is NOT pinned" robotic negation strings
    const roboticDraft = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What happened?',
        causalFacts: ['Your move Bb5+ checks the king, and the e2 queen is NOT pinned.'],
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: midFen, playerColor: 'w', question: 'What happened?' });
    assert.doesNotMatch(roboticDraft, /\bYour\s+move\s+Bb5\+/i, `Must not emit "Your move Bb5+": "${roboticDraft}"`);
    assert.doesNotMatch(roboticDraft, /\bis\s+NOT\s+pinned\b/, `Must not emit robotic "is NOT pinned": "${roboticDraft}"`);

    // 3c. Online psychology & clock time management ALWAYS concrete & board-anchored when bestMove exists
    const rageBrief = buildCoachingBrief({
        fen: midFen,
        playerColor: 'w',
        question: 'I lost 4 games in a row, I am queueing another one right now!',
        revealPolicy: 'direct',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        emotionalState: {
            state: 'session_tilt_rage_queue',
            tone: 'calm',
            allowQuestions: false,
            sessionResetNote: 'Take a short break after this game before queueing again.'
        }
    });
    assert.match(rageBrief.verifiedDraft, /\bBg5\b/, `rage_queue should anchor current board move Bg5: "${rageBrief.verifiedDraft}"`);
    assert.match(rageBrief.verifiedDraft, /\bbreak\b/i);

    const composureBrief = buildCoachingBrief({
        fen: midFen,
        playerColor: 'w',
        question: 'This guy is trash talking me in chat!',
        revealPolicy: 'direct',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        emotionalState: {
            state: 'composure_reset',
            tone: 'steady',
            allowQuestions: false,
            realityCheckNote: 'Mute chat and ignore the noise.'
        }
    });
    assert.match(composureBrief.verifiedDraft, /\bBg5\b/, `composure_reset should anchor brief.bestMove Bg5: "${composureBrief.verifiedDraft}"`);

    const overthinkChatBrief = buildCoachingBrief({
        fen: midFen,
        playerColor: 'w',
        question: 'Should I keep thinking here?',
        revealPolicy: 'direct',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        clockContext: { remainingSec: 420, moveDurationSec: 135, moveNumber: 7 },
        emotionalState: {
            state: 'steady_focus',
            tone: 'warm',
            allowQuestions: false,
            clockCoaching: {
                type: 'opening_overthinking',
                mustSpeak: true,
                note: 'Play standard opening moves faster and save your clock for the middlegame.'
            }
        }
    });
    assert.match(overthinkChatBrief.verifiedDraft, /\bBg5\b/);
    assert.match(overthinkChatBrief.verifiedDraft, /opening\s+moves\s+faster/i);

    // 3d. Full v17 auditBriefReply latency benchmark (< 1.2 ms avg across all 8 new guards!)
    const pawnlessFen = '4k3/8/8/8/3R4/8/8/4K3 w - - 0 50';
    const pawnsOnlyFen = '8/5pk1/8/4p3/4P3/8/5PK1/8 w - - 0 40';
    const darkBg7Fen = 'r1bq1rk1/pp2ppbp/2np1np1/8/2B5/2P2N2/PP3PPP/RN1Q1RK1 b - - 2 9';
    const quietQc7Fen = 'r1bq1rk1/pp2ppbp/2np1np1/8/2B1P3/2N2N2/PPP2PPP/R1BQ1RK1 b - - 2 8';
    const mateTrapFen = 'r4rk1/pbp2ppp/1p4q1/8/8/2PB4/PP3PPP/RN1Q1RK1 w - - 0 10';
    const v17Samples = [
        ['That drops a pawn right away.', pawnlessFen, 'w', {}],
        ['Develop your minor pieces toward the center.', pawnsOnlyFen, 'w', {}],
        ['Your light-squared bishop on g7 eyes the diagonal.', darkBg7Fen, 'b', {}],
        ['Play Qc7+ to seize the initiative.', quietQc7Fen, 'b', {}],
        ['Play Be3 — safe, fast, keeps you in control.', midFen, 'w', { emotionalState: { state: 'time_trouble', allowQuestions: false } }],
        ['Try 7.h3 to make breathing room on the kingside.', mateTrapFen, 'w', {}],
        ["Don't delay castling here and check half-open file: c-file.", midFen, 'w', {}],
        ['Play a3 as a prophylactic move to stop Nb4.', midFen, 'w', { playerElo: 1050 }]
    ];
    for (const [txt, f, col, opts] of v17Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...opts });
    const t0 = performance.now();
    const iters = 30;
    for (let i = 0; i < iters; i++) {
        for (const [txt, f, col, opts] of v17Samples) auditBriefReply(txt, { fen: f, playerColor: col, ...opts });
    }
    const avgMs = (performance.now() - t0) / (iters * v17Samples.length);
    assert.ok(avgMs < 1.2, `Expected v17 auditBriefReply avg < 1.2 ms, got ${avgMs.toFixed(3)} ms`);
});

test('v21 Fix 1: isMateDefenseContext never misfires vs lone king, present-tense rook cutoff verb, and lone-king habit guard', () => {
    // 1a. Two rooks vs lone Black king (player delivering ladder mate): zero mate_defense habit & present-tense "cuts off"
    const loneKingFen = '4k3/8/8/8/8/R7/1R6/4K3 w - - 0 1';
    const loneKingReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What is the best move here?',
        bestMove: { san: 'Rb7', uci: 'b2b7', mate: 2 },
        strategic: { primaryConcept: null, concepts: [] },
        causal: {
            bestMove: { san: 'Rb7', uci: 'b2b7', mate: 2 }
        },
        pedagogy: { eloBand: '0-600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: loneKingFen, playerColor: 'w', question: 'What is the best move here?' });

    assert.match(loneKingReply, /\bRb7\b/, `Expected Rb7 in reply: "${loneKingReply}"`);
    assert.match(loneKingReply, /\bcuts off their king along the seventh rank\b/i,
        `Expected present-tense "cuts off their king along the seventh rank": "${loneKingReply}"`);
    assert.doesNotMatch(loneKingReply, /\bit\s+cut\s+off\b/i,
        `Must NOT emit past-tense "it cut off": "${loneKingReply}"`);
    assert.doesNotMatch(loneKingReply, /\bstop\s+a\s+checkmate\s+threat\b|\bneutralize\s+direct\s+mating\s+threats\b/i,
        `Must NEVER emit mate_defense habit against a lone king: "${loneKingReply}"`);

    // 1b. Pedagogy endgame habit must NOT claim "against a lone king" in normal endgames (K+B+3P)
    const normalEndgameGuide = getPedagogyGuidance({ eloBand: '0-600', conceptFamily: 'endgame' });
    assert.doesNotMatch(normalEndgameGuide.habit, /\blone\s+king\b/i,
        `Default 0-600 endgame habit must not assume lone king: "${normalEndgameGuide.habit}"`);
    const loneKingGuide = getPedagogyGuidance({ eloBand: '0-600', conceptFamily: 'endgame', oppHasLoneKing: true });
    assert.match(loneKingGuide.habit, /\blone\s+king\b/i,
        `Explicit oppHasLoneKing=true should still surface lone-king stalemate safety: "${loneKingGuide.habit}"`);

    // 1c. Board-truth guard in coaching-brief rejects "lone king" habit on a K+B+3P endgame
    const normalEndFen = '6k1/5ppp/4b3/3R4/8/8/5PPP/3K4 w - - 0 35';
    const normalEndReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'How should I play this endgame?',
        bestMove: { san: 'Rd8+', uci: 'd5d8' },
        strategic: {
            primaryConcept: {
                id: 'endgame_general',
                priority: 75,
                explanation: 'Keep your rook active and bring your king toward the center.',
                habit: 'Before any non-check move against a lone king, confirm they still have a legal square so you avoid stalemate.'
            }
        },
        pedagogy: { eloBand: '0-600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: normalEndFen, playerColor: 'w', question: 'How should I play this endgame?' });
    assert.doesNotMatch(normalEndReply, /\blone\s+king\b/i,
        `Must NEVER leak "lone king" habit when opponent has Bishop + 3 Pawns: "${normalEndReply}"`);
});

test('v21 Fix 2: No redundant refLead when concept already refutes candidate, slower mate framed warmly, mid-sentence cap fixed, Philidor Stage 2 preserved', () => {
    // 2a. Philidor Defense: concept already refutes Rf1+ AND Stage 2 must NOT be truncated
    const philFen = '8/8/1r6/4k3/4P3/4K3/8/1R6 b - - 0 50';
    const philExp = 'Not yet — dropping to the back rank early with Rf1+ lets their king step onto e3 in front of the pawn! Hold the two-stage Philidor defense with Rb6! Stage 1: Keeping your rook on the 3rd rank (Rb6) cuts off their king on the 3rd rank, stopping it from stepping in front of the e4 pawn. Stage 2: Wait until their pawn pushes onto the 3rd rank (e3), blocking their own king\'s shelter — ONLY THEN swing your rook to the back rank (Rb1) to deliver endless rear checks from behind!';
    const philReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'b',
        question: 'Should I check right away with Rf1+?',
        bestMove: { san: 'Rb6', uci: 'b6b6' },
        causal: {
            counterfactual: {
                askedSan: 'Rf1+',
                verdict: 'mistake',
                deltaCp: -180,
                refutationSummary: 'White plays Ke2 and walks the king forward.',
                refutation: { firstMove: 'Ke2' }
            }
        },
        strategic: {
            primaryConcept: {
                id: 'philidor_defense',
                priority: 91,
                explanation: philExp,
                habit: 'In the Philidor defense, hold the 3rd rank first and only drop to the back rank after the pawn pushes.',
                recommendedMove: 'Rb6',
                avoidMove: 'Rf1+',
                sans: ['Rb6', 'Rf1+']
            }
        },
        pedagogy: { eloBand: '1300-1600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: philFen, playerColor: 'b', question: 'Should I check right away with Rf1+?' });

    assert.doesNotMatch(philReply, /\bSkipping\s+Rf1\+\s+first\s+matters\b/i,
        `Must NOT prepend duplicate refLead when Philidor already refutes Rf1+: "${philReply}"`);
    assert.match(philReply, /Stage 1:/i, `Expected Stage 1 preserved: "${philReply}"`);
    assert.match(philReply, /Stage 2:.*checks from behind/i,
        `Expected Stage 2 completely preserved without truncation: "${philReply}"`);

    // 2b. Six-not-equal-six: no duplicate refLead AND "Skip Nxf7 — Keep" fixed to "Skip Nxf7 — keep"
    const sixFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p1N1/2B1P3/8/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const sixReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Can I trade bishop and knight for rook and pawn with Nxf7?',
        bestMove: { san: 'O-O', uci: 'e1g1' },
        causal: {
            counterfactual: {
                askedSan: 'Nxf7',
                verdict: 'mistake',
                deltaCp: -150,
                refutationSummary: 'Black plays Qe7 and keeps two strong minor pieces.',
                refutation: { firstMove: 'Qe7' }
            }
        },
        strategic: {
            primaryConcept: {
                id: 'six_not_equal_six_trade',
                priority: 95,
                explanation: '"6 does not equal 6" in the opening and middlegame! Even though a rook + pawn (5 + 1 = 6) and a bishop + knight (3 + 3 = 6) add up to the same points on paper, two active minor pieces crush an inactive rook and pawn in the middlegame. Skip Nxf7 — Keep your active minor pieces working together and play O-O instead!',
                habit: 'In the opening and middlegame, remember "6 does not equal 6" — two active minor pieces crush an inactive rook and pawn.',
                recommendedMove: 'O-O',
                avoidMove: 'Nxf7',
                sans: ['O-O', 'Nxf7']
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: sixFen, playerColor: 'w', question: 'Can I trade bishop and knight for rook and pawn with Nxf7?' });

    assert.doesNotMatch(sixReply, /\bSkipping\s+Nxf7\s+first\s+matters\b/i,
        `Must NOT prepend duplicate refLead for six_not_equal_six_trade: "${sixReply}"`);
    assert.match(sixReply, /\bSkip Nxf7 — keep\b/,
        `Must fix mid-sentence capitalization "Skip Nxf7 — Keep" -> "Skip Nxf7 — keep": "${sixReply}"`);

    // 2c. Slower forced-mate candidate: NEVER emit "Skipping Bb6 first matters", lead warmly!
    const slowerMateFen = '6k1/5ppp/8/2B5/8/8/5PPP/4R1K1 w - - 0 1';
    const slowerMateReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What about Bb6 here?',
        bestMove: { san: 'Re8#', uci: 'e1e8', mate: 1 },
        causal: {
            bestMove: { san: 'Re8#', uci: 'e1e8', mate: 1 },
            counterfactual: {
                askedSan: 'Bb6',
                verdict: 'slower_mate',
                isSlowerMate: true,
                askedMateIn: 3,
                deltaCp: -90,
                bestAlternativeSan: 'Re8#',
                refutationSummary: 'Black plays f6 to delay mate.',
                refutation: { firstMove: 'f6' }
            }
        },
        strategic: {
            primaryConcept: {
                id: 'weak_color_complex_battery',
                priority: 92,
                explanation: 'Deliver Re8# immediately along the open back rank!',
                recommendedMove: 'Re8#',
                sans: ['Re8#']
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: slowerMateFen, playerColor: 'w', question: 'What about Bb6 here?' });

    assert.doesNotMatch(slowerMateReply, /\bSkipping\s+Bb6\s+first\s+matters\b/i,
        `Must NEVER splice "Skipping Bb6 first matters" on a slower forced mate: "${slowerMateReply}"`);
    assert.match(slowerMateReply, /\bBb6\s+still\s+wins\s+by\s+force,\s+though\s+Re8#\s+finishes\s+much\s+faster!/i,
        `Expected warm slower-mate lead: "${slowerMateReply}"`);
});

test('v21 Fix 3: ignore_fake_threat_castle always beats passive plain_english_prophylaxis on threat/prophylaxis-framed questions', () => {
    const castleRefuteFen = 'r1bq1rk1/ppp1bppp/2n2n2/3p4/3P1B2/2N2N2/PPPQ1PPP/R3KB1R w KQ - 4 8';
    const ignoreConcept = {
        id: 'ignore_fake_threat_castle',
        title: 'Ignore the Fake Threat and Castle Confidently',
        priority: 92,
        explanation: 'Ignore the poisoned threat and castle confidently with O-O-O! You don\'t need to defend passively with passive moves like e3 — if they grab d4 with Nxd4, you strike right back with Nxd4 while your king is safely tucked away and your rook joins the attack!',
        habit: 'Always calculate whether an opponent\'s capture threat is real or poisoned — don\'t defend passively when castling gets your king safe and lets you punish a greedy grab.',
        recommendedMove: 'O-O-O',
        sans: ['O-O-O', 'Nxd4']
    };
    const prophConcept = {
        id: 'plain_english_prophylaxis',
        priority: 85,
        candidateSan: 'e3',
        recommendedMove: 'e3',
        explanation: 'Play e3 to quietly reinforce d4 and prevent Black\'s capture.',
        habit: 'Pause and check what your opponent wants before pushing your own plan.'
    };

    const reply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Wait, are they threatening d4 — should I prevent it first?',
        bestMove: { san: 'O-O-O', uci: 'e1c1' },
        causal: {
            bestMove: { san: 'O-O-O', uci: 'e1c1' },
            nullMoveThreat: { summary: 'Black threatens Nxd4.' }
        },
        strategic: {
            primaryConcept: prophConcept,
            prophylaxis: prophConcept,
            concepts: [prophConcept, ignoreConcept]
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: castleRefuteFen, playerColor: 'w', question: 'Wait, are they threatening d4 — should I prevent it first?' });

    assert.match(reply, /\bO-O-O\b/, `Expected ignore_fake_threat_castle to recommend O-O-O: "${reply}"`);
    assert.doesNotMatch(reply, /^Play e3\b/i, `Passive prophylaxis e3 must NOT hijack ignore_fake_threat_castle: "${reply}"`);
});

test('v21 Fix 4: Mate-in-1 fast-path acknowledges user candidate check (Qa8+) & Turn-2 deepens instead of verbatim repeating Turn 1', () => {
    // 4a. Mate-in-1 (Qxf7#) while user asks about non-mating check Qa8+ (even without counterfactual object!)
    // White Qd5, Ng5 (protects f7), Re1 (covers e8), Kg1 vs Black Kf8, pawns e7, f7, h7:
    // Qxf7# is checkmate; Qa8+ gives check along the 8th rank, but Kf8 slips away to g7!
    const qa8VsQf7Fen = '5k2/4pp1p/8/3Q2N1/8/8/5PPP/4R1K1 w - - 0 1';
    const chkBoard = new Chess(qa8VsQf7Fen);
    assert.ok(chkBoard.moves().includes('Qxf7#'), 'Sanity check: Qxf7# must be mate in 1');
    assert.ok(chkBoard.moves().includes('Qa8+'), 'Sanity check: Qa8+ must be a legal non-mating check');

    const turn2MateReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What about Qa8+ first?',
        bestMove: { san: 'Qxf7#', uci: 'd5f7', mate: 1 },
        causal: {
            playerMateIn1San: 'Qxf7#',
            bestMove: { san: 'Qxf7#', uci: 'd5f7', mate: 1 }
        },
        previousReplies: ['Deliver Qxf7# right in front of their king—your knight on g5 acts as a bodyguard so their king can\'t capture your queen!'],
        pedagogy: { eloBand: '0-600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: qa8VsQf7Fen, playerColor: 'w', question: 'What about Qa8+ first?' });

    assert.match(turn2MateReply, /\bQa8\+\s+gives\s+check,\s+but\s+their\s+king\s+just\s+slips\s+away\s+to\s+g7\b/i,
        `Mate-in-1 fast-path MUST acknowledge candidate check Qa8+ and king escape g7: "${turn2MateReply}"`);
    assert.match(turn2MateReply, /\bQxf7#/,
        `Mate-in-1 fast-path MUST still deliver Qxf7#: "${turn2MateReply}"`);

    // 4b. Turn-2 verbatim-repeat guard: when previousReplies already gave Turn 1 explanation, Turn 2 deepens instead of repeating word-for-word!
    const midPosFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 2 7';
    const turn1Text = 'Play Bg5 — pins their f6 knight against their queen on d8 and builds active kingside pressure.';
    const turn2DeepReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Why does that work — what happens next?',
        followUpDepth: 2,
        bestMove: { san: 'Bg5', uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'] },
        causal: {
            bestMove: { san: 'Bg5', uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'] }
        },
        strategic: {
            primaryConcept: {
                id: 'active_piece_pin',
                priority: 82,
                explanation: turn1Text,
                habit: 'Pin key central defenders to limit your opponent\'s coordination.',
                recommendedMove: 'Bg5'
            }
        },
        previousReplies: [turn1Text],
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: midPosFen, playerColor: 'w', question: 'Why does that work — what happens next?' });

    assert.notEqual(turn2DeepReply.trim(), turn1Text.trim(),
        `Turn 2 must NOT repeat Turn 1 verbatim: "${turn2DeepReply}"`);
    assert.match(turn2DeepReply, /\bh6\b|\bBh4\b|\bdeep/i,
        `Turn 2 should deepen with verified PV continuation (h6 / Bh4): "${turn2DeepReply}"`);
    assert.ok(wordCount(turn2DeepReply) >= 20,
        `Turn 2 must not collapse to a tiny stub (got ${wordCount(turn2DeepReply)} words): "${turn2DeepReply}"`);
});

test('v21 Fix 5: Endgame never emits "least active piece", zero double-pin redundancy, <25w fragments enriched, and outpost-trade "wasted" answered cleanly', () => {
    // 5a. Sharp endgame / underpromotion_tactic at 600-1000 Elo: NEVER emit "least active piece"
    const underpromoFen = '8/5P1k/8/8/8/8/5q2/6K1 w - - 0 60';
    const underpromoReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What move should I play?',
        bestMove: { san: 'f8=N+', uci: 'f7f8n' },
        strategic: {
            primaryConcept: {
                id: 'underpromotion_tactic',
                priority: 72,
                explanation: 'Underpromote to a knight with f8=N+ for a forcing check!',
                habit: ''
            }
        },
        pedagogy: { eloBand: '600-1000' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: underpromoFen, playerColor: 'w', question: 'What move should I play?' });
    assert.doesNotMatch(underpromoReply, /\bleast\s+active\s+piece\b/i,
        `Sharp endgame / underpromotion must NEVER say "least active piece": "${underpromoReply}"`);

    // 5b. Double-pin redundancy fix in realizePieceTopic (no accidental mate-in-1)
    const pinFen = '3r4/4kppp/8/3R4/8/8/5PPP/3K4 w - - 0 30';
    const pinReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Why can\'t my rook on d5 move off the d-file?',
        bestMove: { san: 'Kc2', uci: 'd1c2' },
        strategic: { primaryConcept: null, concepts: [] },
        steering: { topic: { intent: 'piece_question', focusPiece: { type: 'r', square: 'd5' } } },
        causal: {
            topicPieceAnalysis: {
                exists: true,
                isPlayerPiece: true,
                type: 'r',
                square: 'd5',
                label: 'your rook on d5',
                isPinned: true,
                roleAssessment: 'Your rook on d5 is absolutely pinned to your king on d1 by Black\'s rook on d8 and legally cannot move — step your king off the d-file to break the pin.'
            }
        },
        pedagogy: { eloBand: '0-600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: pinFen, playerColor: 'w', question: 'Why can\'t my rook on d5 move off the d-file?' });

    const pinMatches = pinReply.match(/\bpinned\b/gi) || [];
    assert.equal(pinMatches.length, 1,
        `Must NOT emit duplicate back-to-back pin sentences (found ${pinMatches.length} "pinned"): "${pinReply}"`);
    assert.match(pinReply, /absolutely pinned to your king on d1/i,
        `Must keep the detailed absolute-pin explanation: "${pinReply}"`);

    // 5c. Short <25w enemy-piece fragment enrichment ("Their king on d7 directly pressures your knight on e6.")
    const knightPressFen = '8/3k1ppp/4N3/8/8/8/5PPP/6K1 w - - 0 40';
    const enrichedFrag = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'clarify',
        playerColor: 'w',
        question: 'Is their king threatening my knight on e6?',
        bestMove: { san: 'Nf4', uci: 'e6f4' },
        steering: { topic: { intent: 'piece_question', focusPiece: { type: 'k', square: 'd7' } } },
        causal: {
            bestMove: { san: 'Nf4', uci: 'e6f4' },
            topicPieceAnalysis: {
                exists: true,
                isPlayerPiece: false,
                type: 'k',
                square: 'd7',
                label: 'their king on d7',
                facts: ['Their king on d7 directly pressures your knight on e6.']
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: knightPressFen, playerColor: 'w', question: 'Is their king threatening my knight on e6?' });

    assert.ok(wordCount(enrichedFrag) >= 25,
        `Cryptic 10-word fragment must be enriched to >= 25 words (got ${wordCount(enrichedFrag)}w): "${enrichedFrag}"`);
    assert.match(enrichedFrag, /\bNf4\b/,
        `Enriched reply must include verified bestMove Nf4: "${enrichedFrag}"`);

    // 5d. Outpost trade "wasted" question ("If they trade it off, was all that setup wasted?")
    const outpostFen = 'r2q1rk1/pp2bppp/2n1p3/2pNP3/2P5/3B1N2/PP3PPP/R2Q1RK1 w - - 2 13';
    const outpostTradeBrief = buildCoachingBrief({
        fen: outpostFen,
        playerColor: 'w',
        question: 'If they trade it off, was all that setup wasted?',
        revealPolicy: 'direct',
        bestMove: { san: 'Be4', uci: 'd3e4' },
        previousReplies: ['Your knight on d5 sits on a permanent outpost where no enemy pawn can chase it away.'],
        studentEloBand: '1000-1300'
    });
    const outpostReply = outpostTradeBrief.verifiedDraft;
    assert.match(outpostReply, /\bpawn\s+wedge\b|\bpassed\s+pawn\b/i,
        `Outpost trade reply must explain pawn-wedge / passed-pawn payoff: "${outpostReply}"`);
    assert.match(outpostReply, /\bopens?\s+a\s+file\s+for\s+your\s+rooks\b/i,
        `Outpost trade reply must mention opening a file for rooks: "${outpostReply}"`);
    assert.doesNotMatch(outpostReply, /\bContest\s+open\s+files\b|\bPlay\s+Be4\b/i,
        `Must NOT append unrelated move/habit onto conceptual outpost-trade answer: "${outpostReply}"`);
    const auditOutpost = auditBriefReply(outpostReply, {
        fen: outpostFen,
        playerColor: 'w',
        brief: outpostTradeBrief
    });
    assert.equal(
        auditOutpost.violations.some(v => v.code === 'DIRECT_QUESTION_NO_MOVE'),
        false,
        `Outpost-trade conceptual answer must not trigger DIRECT_QUESTION_NO_MOVE: ${JSON.stringify(auditOutpost.violations)}`
    );
});

test('v22 Fix 1: Concept-Habit De-Echo Compressor & Zwischenzug self-answering repeat removal', () => {
    // 1a. computeContentOverlap unit verification
    const overlapHigh = computeContentOverlap(
        'Ignore the "always check" myth — only give check when it wins material, disrupts castling, or forces a real weakness; otherwise a pawn block just helps them develop with tempo.',
        'Drop the "always check" myth — Bb5+ is a pointless check here! After Bb5+, they simply block with c6, kicking your bishop on b5 with free tempo while gaining free space. Develop smoothly with Nf3 instead!'
    );
    assert.ok(overlapHigh >= 0.42, `Expected >= 0.42 overlap on always-check echo, got ${overlapHigh}`);

    const overlapLow = computeContentOverlap(
        'Always verify opponent threats and recapture safety before committing to a tactical move.',
        'Free rook on f7! Nobody is guarding it, so Qxf7 wins it cleanly.'
    );
    assert.ok(overlapLow < 0.25, `Expected < 0.25 overlap on distinct free-rook habit, got ${overlapLow}`);

    // 1b. Echoed concept-habit pairs must NOT repeat the same rule twice
    const stdFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const alwaysCheckReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Should I give check with Bb5+?',
        bestMove: { san: 'O-O', uci: 'e1g1' },
        strategic: {
            primaryConcept: {
                id: 'stop_pointless_check_myth',
                priority: 90,
                explanation: 'Drop the "always check" myth — Bb5+ is a pointless check here! After Bb5+, they simply block with c6, kicking your bishop with free tempo. Develop smoothly with O-O instead!',
                habit: 'Ignore the "always check" myth — only give check when it wins material, disrupts castling, or forces a real weakness; otherwise a pawn block just helps them develop with tempo.',
                recommendedMove: 'O-O',
                avoidMove: 'Bb5+'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: stdFen, playerColor: 'w', question: 'Should I give check with Bb5+?' });

    const mythMatches = alwaysCheckReply.match(/always\s+check/gi) || [];
    assert.equal(mythMatches.length, 1, `Must NOT echo "always check" myth twice: "${alwaysCheckReply}"`);
    assert.doesNotMatch(alwaysCheckReply, /Ignore the "always check" myth/i,
        `Echoed habit must be compressed away: "${alwaysCheckReply}"`);

    const exchSacReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Why sacrifice the exchange on c3?',
        bestMove: { san: 'O-O', uci: 'e1g1' },
        strategic: {
            primaryConcept: {
                id: 'positional_exchange_sacrifice',
                priority: 93,
                explanation: 'Rxc3 is a positional exchange sacrifice — giving up your rook for their knight on c3 invites bxc3, shattering their pawn structure in exchange for long-term dark-square piece activity and lasting positional compensation.',
                habit: 'An exchange sacrifice trades a rook for a minor piece when it shatters the opponent\'s pawn structure, removes a key defender, and yields lasting control of key squares.',
                recommendedMove: 'O-O'
            }
        },
        pedagogy: { eloBand: '1300-1600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: stdFen, playerColor: 'w', question: 'Why sacrifice the exchange on c3?' });

    const shatterMatches = exchSacReply.match(/\bshatter\w*/gi) || [];
    assert.equal(shatterMatches.length, 1, `Must NOT echo "shatter" multiple times: "${exchSacReply}"`);

    // 1c. Zwischenzug self-answering trailing question stripped cleanly
    const zwReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Should I just recapture right away?',
        bestMove: { san: 'Bxf7+', uci: 'c4f7' },
        strategic: {
            primaryConcept: {
                id: 'zwischenzug_in_between',
                priority: 96,
                explanation: 'Before capturing on autopilot with Qxd4, throw in the in-between check (zwischenzug) Bxf7+ first — they must answer the check (Kxf7), and then Qxd4 wins their queen on d4 cleanly!',
                habit: 'Before snap-recapturing or settling for a quiet move, run a forcing check-capture-attack scan for an in-between check, deflection, or uncovered attack.',
                socraticCue: 'Quick check: before an automatic recapture, is there an in-between check or higher-value target they must answer first?',
                recommendedMove: 'Bxf7+'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: stdFen, playerColor: 'w', question: 'Should I just recapture right away?' });

    assert.doesNotMatch(zwReply, /Quick check:\s*before an automatic recapture/i,
        `Redundant self-answering zwischenzug template repeat must be stripped: "${zwReply}"`);
});

test('v22 Fix 2: Elo >= 1000 Register Calibration removes 0-600 idioms ("crossing a street", "sleeping")', () => {
    const stdFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

    // 2a. Free hanging piece at 1150 Elo MUST replace "Look both ways like crossing a street..."
    const freePiece1150 = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        playerElo: 1150,
        question: 'What is the best capture here?',
        bestMove: { san: 'Bxf7+', uci: 'c4f7' },
        strategic: {
            primaryConcept: {
                id: 'free_hanging_piece',
                priority: 93,
                explanation: 'Their pawn on f7 is completely undefended — grab the free material with Bxf7+.',
                habit: BEGINNER_ANALOGIES.street_crossing_check.habit,
                recommendedMove: 'Bxf7+'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: stdFen, playerColor: 'w', question: 'What is the best capture here?' });

    assert.doesNotMatch(freePiece1150, /crossing\s+a\s+street/i,
        `1150 Elo must NEVER emit "crossing a street": "${freePiece1150}"`);
    assert.match(freePiece1150, /verify opponent threats and recapture safety/i,
        `1150 Elo must use calibrated tactical safety habit: "${freePiece1150}"`);

    // 2b. "sleeping teammates" / "sleeping piece on your back rank" replaced with "undeveloped" at 1150 & 1520 Elo
    const dev1150 = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        playerElo: 1150,
        question: 'Can I move my knight again?',
        bestMove: { san: 'O-O', uci: 'e1g1' },
        strategic: {
            primaryConcept: {
                id: 'repeated_opening_piece',
                priority: 88,
                explanation: 'Don\'t move your already-developed knight twice while teammates are still sleeping on the back rank — bring out a fresh piece with O-O!',
                socraticCue: 'Once O-O is in, which sleeping piece on your back rank wants to join the game next?',
                recommendedMove: 'O-O'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: stdFen, playerColor: 'w', question: 'Can I move my knight again?' });

    assert.doesNotMatch(dev1150, /\bsleeping\b/i,
        `1150 Elo must NEVER emit "sleeping": "${dev1150}"`);
    assert.match(dev1150, /\bundeveloped\b/i,
        `1150 Elo must use "undeveloped" instead of "sleeping": "${dev1150}"`);

    // 2c. 0-600 Elo preserves beginner idioms cleanly, while 1000-1300 / 1300-1600 pedagogy outputs never leak them
    assert.match(calibrateEloRegisterText(BEGINNER_ANALOGIES.street_crossing_check.habit, '0-600'), /crossing a street/i);
    const angle1300 = selectPedagogyAngle({ eloBand: '1300-1600', misconception: 'repeated-opening-piece' });
    assert.doesNotMatch(angle1300.principle, /\bsleeping\b/i);
    const guide1150 = getPedagogyGuidance({ eloBand: '1000-1300', motif: 'street-crossing' });
    assert.doesNotMatch(guide1150.habit, /crossing\s+a\s+street/i);
});

test('v22 Fix 3: No contradictory double-move stitching when user candidate is already validated', () => {
    const midFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7';
    const goodCandReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What about h3 here?',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        causal: {
            bestMove: { san: 'Bg5', uci: 'c1g5' },
            counterfactual: {
                askedSan: 'h3',
                askedUci: 'h2h3',
                verdict: 'strong',
                deltaCp: -10,
                bestAlternativeSan: 'Bg5'
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: midFen, playerColor: 'w', question: 'What about h3 here?' });

    assert.match(goodCandReply, /\bh3\s+works\s+well\s+here\b/i,
        `Should validate h3 cleanly: "${goodCandReply}"`);
    assert.doesNotMatch(goodCandReply, /\bPlay\s+Bg5\b/i,
        `Must NEVER stitch conflicting "Play Bg5" after validating h3: "${goodCandReply}"`);
    if (/\bBg5\b/.test(goodCandReply)) {
        assert.match(goodCandReply, /\bAnother\s+strong\s+option\s+is\s+Bg5\b/i,
            `Distinct equally good move must be framed as optional alternative: "${goodCandReply}"`);
    }
});

test('v22 Fix 4: Qxb7+ refutation leads before free_hanging_piece, slower-mate strict-faster wording, and pinned Bg7 on Rh8+ sacrifice', () => {
    // 4a. Qxb7+ blunder refutation MUST NOT be suppressed by free_hanging_piece (Qxf7) setting avoidMove: 'Qxb7+'
    // White Qf3 can legally play Qxb7+ (check on Ka8, refuted by Rxb7) OR Qxf7 (wins undefended Rf7!)
    const freeRookFen = 'kr6/1p3rpp/8/8/8/5Q2/6PP/6K1 w - - 0 1';
    const qxb7Reply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'Should my queen grab the b7 pawn with check?',
        bestMove: { san: 'Qxf7', uci: 'f3f7' },
        causal: {
            bestMove: { san: 'Qxf7', uci: 'f3f7' },
            counterfactual: {
                askedSan: 'Qxb7+',
                verdict: 'blunder',
                deltaCp: -900,
                bestAlternativeSan: 'Qxf7',
                refutationSummary: 'Black plays Rxb7, winning your queen.',
                refutation: { firstMove: 'Rxb7' }
            }
        },
        strategic: {
            primaryConcept: {
                id: 'free_hanging_piece',
                priority: 93,
                explanation: 'Free rook on f7! Nobody is guarding it, so Qxf7 wins it cleanly.',
                habit: BEGINNER_ANALOGIES.street_crossing_check.habit,
                recommendedMove: 'Qxf7',
                avoidMove: 'Qxb7+',
                sans: ['Qxf7']
            }
        },
        pedagogy: { eloBand: '600-1000' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: freeRookFen, playerColor: 'w', question: 'Should my queen grab the b7 pawn with check?' });

    assert.match(qxb7Reply, /\bQxb7\+.*\bRxb7\b/i,
        `Qxb7+ refutation (Rxb7) MUST lead cleanly before free_hanging_piece: "${qxb7Reply}"`);
    assert.match(qxb7Reply, /Free rook on f7!.*Qxf7\b/i,
        `Free rook on f7 concept must still follow the refutation: "${qxb7Reply}"`);

    // 4b. Slower-mate wording: when bestMateIn is NOT < askedMateIn and isFasterMateAlternative !== true, do NOT say "finishes much faster!"
    const equalMateFen = '6k1/5ppp/8/2B5/8/8/5PPP/4R1K1 w - - 0 1';
    const equalMateReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What about Re7 here?',
        bestMove: { san: 'Re8#', uci: 'e1e8', mate: 2 },
        causal: {
            bestMove: { san: 'Re8#', uci: 'e1e8', mate: 2 },
            counterfactual: {
                askedSan: 'Re7',
                verdict: 'slower_mate',
                isSlowerMate: true,
                isFasterMateAlternative: false,
                askedMateIn: 2,
                bestAlternativeSan: 'Re8#'
            }
        },
        strategic: {
            primaryConcept: {
                id: 'weak_color_complex_battery',
                priority: 92,
                explanation: 'Close the net cleanly with Re8#!',
                recommendedMove: 'Re8#',
                sans: ['Re8#']
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: equalMateFen, playerColor: 'w', question: 'What about Re7 here?' });

    assert.doesNotMatch(equalMateReply, /finishes much faster/i,
        `Must NOT claim "finishes much faster!" when bestMateIn is not strictly faster: "${equalMateReply}"`);
    assert.match(equalMateReply, /also forces checkmate, though Re8# is a cleaner, simpler way to close the net!/i,
        `Expected cleaner/simpler checkmate framing: "${equalMateReply}"`);

    // 4c. Pinned defender on target (Qg6 pinning Bg7 to Kg8) woven into Turn-2 tactical sacrifice explanation (Rh8+ -> Kxh8 -> Qh7#)
    // Re8 leaves f8 open so Qh7+ is NOT mate-in-1 (Kf8!), making Rh8+! (Bxh8 illegal, Kxh8 forced) -> Qh7# a true mate-in-2!
    const rh8PinFen = '4r1k1/5pb1/6Q1/8/8/3B4/5PP1/6KR w - - 0 1';
    const rh8Turn2Reply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        followUpDepth: 2,
        question: 'Doesn\'t Rh8+ just hang my rook to Kxh8 or Bxh8?',
        bestMove: {
            san: 'Rh8+',
            uci: 'h1h8',
            mate: 2,
            pinnedDefenderOnTarget: {
                piece: 'b',
                square: 'g7',
                pinnerPiece: 'q',
                pinnerSquare: 'g6',
                kingSquare: 'g8',
                targetSquare: 'h8',
                isAbsolute: true,
                summary: 'Bg7 cannot capture on h8 because it is pinned to Kg8 by Qg6.'
            }
        },
        causal: {
            bestMove: {
                san: 'Rh8+',
                uci: 'h1h8',
                mate: 2,
                pinnedDefenderOnTarget: {
                    piece: 'b',
                    square: 'g7',
                    pinnerPiece: 'q',
                    pinnerSquare: 'g6',
                    kingSquare: 'g8',
                    targetSquare: 'h8',
                    isAbsolute: true,
                    summary: 'Bg7 cannot capture on h8 because it is pinned to Kg8 by Qg6.'
                }
            },
            counterfactual: {
                askedSan: 'Rh8+',
                verdict: 'winning_tactic',
                isTacticalSacrifice: true,
                comparisonSummary: 'Rh8+ is a winning tactical sacrifice — if Kxh8, Qh7# delivers checkmate!',
                pinnedDefenderOnTarget: {
                    piece: 'b',
                    square: 'g7',
                    pinnerPiece: 'q',
                    pinnerSquare: 'g6',
                    kingSquare: 'g8',
                    targetSquare: 'h8',
                    isAbsolute: true,
                    summary: 'Bg7 cannot capture on h8 because it is pinned to Kg8 by Qg6.'
                }
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: rh8PinFen, playerColor: 'w', question: 'Doesn\'t Rh8+ just hang my rook to Kxh8 or Bxh8?' });

    assert.match(rh8Turn2Reply, /bishop on g7 is pinned to their king on g8 by your queen on g6, so Bxh8 is illegal/i,
        `Turn 2 sacrifice reply MUST weave pinned Bg7 illegality: "${rh8Turn2Reply}"`);
    assert.match(rh8Turn2Reply, /Kxh8 is forced.*Qh7#/i,
        `Turn 2 sacrifice reply MUST state forced Kxh8 and Qh7# checkmate: "${rh8Turn2Reply}"`);
});

test('v22 Fix 5: Attacked knight trading on defended square never says "rescues to safety" & anti-IQP enrichment', () => {
    // 5a. Attacked knight on f3 (attacked by pawn on e4) trading onto a defended square (Nxe5 defended by Nc6)
    //     MUST NEVER claim "rescues your attacked knight from f3 to safety on e5"
    const tradeDefendedFen = 'r1bqkbnr/pppp1ppp/2n5/4n3/4p3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 4';
    const tradeReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'What about Nxe5 here?',
        bestMove: { san: 'Nxe5', uci: 'f3e5' },
        causal: {
            bestMove: { san: 'Nxe5', uci: 'f3e5' },
            counterfactual: {
                askedSan: 'Nxe5',
                askedUci: 'f3e5',
                verdict: 'strong',
                deltaCp: 0
            }
        },
        pedagogy: { eloBand: '1000-1300' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: tradeDefendedFen, playerColor: 'w', question: 'What about Nxe5 here?' });

    assert.doesNotMatch(tradeReply, /rescues your attacked knight.*to safety/i,
        `Capture onto a defended square must NEVER say "rescues ... to safety": "${tradeReply}"`);
    assert.match(tradeReply, /trades on e5/i,
        `Capture onto defended square should describe the trade accurately: "${tradeReply}"`);

    // 5b. Anti-IQP short concept enrichment explains WHY trading minor pieces hurts the IQP holder
    // True Black IQP on d5 (no c/e pawns for Black!)
    const antiIqpFen = 'r1bq1rk1/pp3ppp/2n2n2/3p4/8/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 10';
    const antiIqpReply = realizeCoachingBrief({
        isAutomatic: false,
        revealPolicy: 'direct',
        playerColor: 'w',
        question: 'How should I play against their isolated d5 pawn?',
        bestMove: { san: 'Bg5', uci: 'c1g5' },
        strategic: {
            primaryConcept: {
                id: 'iqp_strategy',
                priority: 79,
                explanation: 'Against their isolated d5 pawn, blockade the d4 square and trade minor pieces while keeping heavy pieces (Bg5) — that kills their attack and leaves d5 vulnerable.',
                habit: 'Against an isolated queen pawn, blockade in front and trade minor pieces while keeping heavy pieces on so their king cannot walk out to defend it.',
                recommendedMove: 'Bg5'
            }
        },
        pedagogy: { eloBand: '1300-1600' },
        emotional: { state: 'steady_focus', tone: 'warm' }
    }, { fen: antiIqpFen, playerColor: 'w', question: 'How should I play against their isolated d5 pawn?' });

    assert.match(antiIqpReply, /dynamic kingside attacking potential/i,
        `Anti-IQP explanation must explain WHY trading minors drains dynamic attacking potential: "${antiIqpReply}"`);
    assert.match(antiIqpReply, /static target.*endgame/i,
        `Anti-IQP explanation must explain endgame static-target exposure: "${antiIqpReply}"`);
    assert.ok(antiIqpReply.split(/\s+/).length >= 35,
        `Anti-IQP explanation must not compress into a bare 27-word flashcard: "${antiIqpReply}"`);
});
