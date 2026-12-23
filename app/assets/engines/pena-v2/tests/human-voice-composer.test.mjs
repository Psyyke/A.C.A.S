import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
    composeWarmCoachingReply,
    buildVerifiedSocraticSpark,
    isOpenEndedConversationQuestion,
    buildOpenEndedMentorPrompt,
    buildOfflineSocialReply,
    deduplicateRepeatedThemeSentences,
    applyElo1000RegisterCleanup,
    isElo1000Plus
} from '../legacy/human-voice-composer.js';

const OPENING_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const DEVELOPED_MIDDLEGAME_FEN = 'r2q1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';
const FULLY_DEVELOPED_FEN = '2r2rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NPBN2/PPP2PPP/R2Q1RK1 w - - 4 10';
const ISOLATED_PAWN_FEN = '3r2k1/pp3ppp/2n5/8/3P4/2N2N2/PP3PPP/3R2K1 w - - 0 18';
const CENTRAL_CHAIN_FEN = 'r2q1rk1/pp3ppp/2n1pn2/2ppP3/3P4/2P2N2/PP3PPP/R1BQ1RK1 w - - 0 10';
const NO_ROOKS_FEN = '4k3/ppp2ppp/2n2n2/3pp3/3PP3/2N2N2/PPP2PPP/4K3 w - - 0 12';
const KP_ENDGAME_FEN = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 40';
const CHECK_ESCAPE_FEN = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30';
const OPEN_FILE_TRADE_FEN = 'r2q1rk1/ppp2ppp/2n2n2/3p4/4P3/2NPBN2/PPP2PPP/R2Q1RK1 w - - 0 10';
const MATE_IN_1_FEN = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30'; // Re8# is mate!
const NON_MATE_CHECK_FEN = '6k1/6pp/5p2/8/8/8/5PPP/4R1K1 w - - 0 30'; // Re8+ forces Kf7 (1 escape)
const TWO_ESCAPE_CHECK_FEN = '6k1/7p/8/8/8/8/5PPP/4R1K1 w - - 0 30'; // Re8+ -> Kf7, Kg7 (2 escapes!)
const MATE_IN_2_FEN = '5rk1/5ppp/8/8/8/5Q2/5PPP/4R1K1 w - - 0 30';
const LATE_MOVE_UNDEV_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 23'; // fullmove 23 > 14
const LOW_PIECE_UNDEV_FEN = '4k3/ppp2ppp/8/8/8/5N2/PPP2PPP/RNB1K3 w - - 0 10'; // fullmove 10, nonKingCount = 15 < 18, Nb1/Bc1 on back rank
const BARE_KING_DEFENSE_FEN = '8/8/8/4k3/8/4q3/8/4K3 w - - 0 50'; // White has 0 non-king pieces (defending bare king)
const KQ_ATTACK_FEN = '8/8/8/4k3/8/4Q3/8/4K3 w - - 0 50'; // White has Q vs bare Black king
const LATE_MIDDLEGAME_FEN = 'r2q1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NPBN2/PPP2PPP/R2Q1RK1 w - - 4 22'; // fullmove 22 > 16, nonKingCount = 28
const SMALL_ENDGAME_FEN = '4r1k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 14'; // fullmove 14 <= 16, nonKingCount = 8 <= 8

test('Step 1: cleans parenthetical SAN echoes, unclosed parens, and robotic stutters without mutating SANs', () => {
    const autoBrief = { isAutomatic: true };

    assert.equal(
        composeWarmCoachingReply('Win material with Bxg6 (Bxg6) right away.', autoBrief),
        'Win material with Bxg6 right away.'
    );
    assert.equal(
        composeWarmCoachingReply('Just play Bf3 (Bf3) and keep O-O (O-O) ready.', autoBrief),
        'Just play Bf3 and keep O-O ready.'
    );
    // Keep meaningful non-echo parentheticals untouched
    assert.equal(
        composeWarmCoachingReply('Win material with Bxg6 (attacking the rook).', autoBrief),
        'Win material with Bxg6 (attacking the rook).'
    );
    // Unclosed parentheses fixed cleanly
    assert.equal(
        composeWarmCoachingReply('Play Nf3 (developing toward the center.', autoBrief),
        'Play Nf3 (developing toward the center).'
    );
    assert.equal(
        composeWarmCoachingReply('Play Nf3 (covers e5. Castle next.', autoBrief),
        'Play Nf3 (covers e5). Castle next.'
    );
    // Stiff "Best move X: ..." -> "Play X—..."
    assert.equal(
        composeWarmCoachingReply('Best move Nf3: It develops your knight and guards e5.', autoBrief),
        'Play Nf3—it develops your knight and guards e5.'
    );
    // Preserves SAN capitalization after em-dash
    assert.equal(
        composeWarmCoachingReply('Best move d4: Bg4 is no longer dangerous.', autoBrief),
        'Play d4—Bg4 is no longer dangerous.'
    );
    // Robotic "runs into trouble—after X, ..." when X repeats
    assert.equal(
        composeWarmCoachingReply('Qh5 runs into trouble—after Qh5, g6 chases your queen.', autoBrief),
        'Qh5 runs into trouble because g6 chases your queen.'
    );
    // Robotic "doesn't work here—after X, pushing X"
    assert.equal(
        composeWarmCoachingReply("g4 doesn't work here—after g4, pushing g4 leaves f4 wide open.", autoBrief),
        "g4 doesn't work here because pushing g4 leaves f4 wide open."
    );
    // Contradictory "before pushing pawns" fixed when recommending a pawn move or promotion
    const pawnReply = composeWarmCoachingReply(
        'Play d4 to claim the center before pushing pawns.',
        autoBrief
    );
    assert.ok(pawnReply.includes('d4'), pawnReply);
    assert.ok(!/before pushing pawns/i.test(pawnReply), pawnReply);

    const promoReply = composeWarmCoachingReply(
        'Promote with e8=Q before pushing pawns or attacking elsewhere.',
        autoBrief
    );
    assert.ok(promoReply.includes('e8=Q'), promoReply);
    assert.ok(!/before pushing pawns/i.test(promoReply), promoReply);

    // Kept intact when recommending a piece move like Nf3
    const knightReply = composeWarmCoachingReply(
        'Play Nf3 to develop your knight before pushing pawns.',
        autoBrief
    );
    assert.ok(/before pushing pawns/i.test(knightReply), knightReply);
});

test('Step 1 (v20): converts arrow-heavy notation chains to smooth spoken English while preserving all SANs', () => {
    const autoBrief = { isAutomatic: true };

    assert.equal(
        composeWarmCoachingReply('Try a5 -> bxa5 -> bxa5 to open the a-file.', autoBrief),
        'Try a5, then bxa5, bxa5 to open the a-file.'
    );
    assert.equal(
        composeWarmCoachingReply('Finish with Kg6 -> Kg8 -> Rb8#.', autoBrief),
        'Finish with Kg6, forcing Kg8 and Rb8#.'
    );
    assert.equal(
        composeWarmCoachingReply('Calculate Rh8+ → Kxh8 → Qh7# to win on the spot.', autoBrief),
        'Calculate Rh8+, forcing Kxh8 and Qh7# to win on the spot.'
    );
    assert.equal(
        composeWarmCoachingReply('Line: Re8+ -> Kf7 wins the rook.', autoBrief),
        'Line: Re8+, forcing Kf7 wins the rook.'
    );
    assert.equal(
        composeWarmCoachingReply('Start with d4 -> exd4 to challenge the center.', autoBrief),
        'Start with d4, then exd4 to challenge the center.'
    );
    assert.equal(
        composeWarmCoachingReply('Line: Qh5+ -> g6 -> Qxe5+ -> Qe7 wins a pawn.', autoBrief),
        'Line: Qh5+, forcing g6, Qxe5+, and Qe7 wins a pawn.'
    );
});

test('Step 1 (v20): repairs broken fragments and deduplicates near-duplicate adjacent clauses without dropping SANs', () => {
    const autoBrief = { isAutomatic: true };

    // Dangling "Keep your active." -> "Keep your pieces active."
    assert.equal(
        composeWarmCoachingReply('Keep your active.', autoBrief),
        'Keep your pieces active.'
    );
    assert.equal(
        composeWarmCoachingReply('Play Nf3 to control e5. Keep your active.', autoBrief),
        'Play Nf3 to control e5. Keep your pieces active.'
    );
    // Preserves valid noun phrase "Keep your active bishop"
    assert.equal(
        composeWarmCoachingReply('Keep your active bishop on the long diagonal.', autoBrief),
        'Keep your active bishop on the long diagonal.'
    );
    // Dangling "Keep your ." / "Keep your." removed cleanly
    assert.equal(
        composeWarmCoachingReply('Play Nf3 to control e5. Keep your .', autoBrief),
        'Play Nf3 to control e5.'
    );
    assert.equal(
        composeWarmCoachingReply('Play Nf3 and keep your .', autoBrief),
        'Play Nf3.'
    );
    assert.equal(
        composeWarmCoachingReply('Keep your . Play Nf3 to control e5.', autoBrief),
        'Play Nf3 to control e5.'
    );

    // Adjacent near-duplicate sentence (>= 55% content-word overlap, no new SAN) is deduped cleanly
    assert.equal(
        composeWarmCoachingReply(
            'Play Nf3 to develop your knight and control the center. Developing your knight controls the center.',
            autoBrief
        ),
        'Play Nf3 to develop your knight and control the center.'
    );
    assert.equal(
        composeWarmCoachingReply(
            'Play O-O to tuck your king safely away. Tucking your king away keeps your king safe.',
            autoBrief
        ),
        'Play O-O to tuck your king safely away.'
    );

    // Adjacent sentence with a NEW SAN is NEVER dropped even with high word overlap
    const twoSanReply = composeWarmCoachingReply(
        'Play Bb5 to pressure the knight on c6. Play d4 to attack the center and pressure the knight on c6.',
        autoBrief
    );
    assert.ok(twoSanReply.includes('Bb5') && twoSanReply.includes('d4'), twoSanReply);

    // Distinct non-duplicate follow-up sentence is preserved
    const distinctReply = composeWarmCoachingReply(
        'Play O-O to tuck your king safely away. Your rooks will connect on the back rank next.',
        autoBrief
    );
    assert.equal(
        distinctReply,
        'Play O-O to tuck your king safely away. Your rooks will connect on the back rank next.'
    );

    // Question following statement is NEVER falsely dropped by duplicate filter
    const withQuestion = composeWarmCoachingReply(
        'Play Re8+ to drive their king off the back rank. After Re8+, which safe square is left for their king?',
        autoBrief
    );
    assert.ok(withQuestion.includes('which safe square is left for their king?'), withQuestion);

    // Intra-sentence redundant clause cleanup
    assert.equal(
        composeWarmCoachingReply('Play Nf3 to guard the e5 square; guard the e5 square immediately.', autoBrief),
        'Play Nf3 to guard the e5 square.'
    );
});

test('Guardrails: never adds openers or Socratic questions in auto, debrief, sensitive emotions, or honest realism', () => {
    const raw = 'Best move O-O: Tuck your king away safely.';
    const blockedBriefs = [
        { isAutomatic: true },
        { isDebrief: true },
        { emotional: { state: 'tilt_spiral' } },
        { emotional: { state: 'time_trouble' } },
        { emotional: { state: 'session_tilt_rage_queue' } },
        { emotional: { state: 'composure_reset' } },
        { emotional: { state: 'cognitive_overload' } },
        { emotional: { state: 'excited_breakthrough' } },
        { emotional: { resignNote: 'Down a full queen with no counterplay.' } },
        { emotional: { resignGuidance: 'honest_realism' } }
    ];

    for (const brief of blockedBriefs) {
        const out = composeWarmCoachingReply(raw, brief, {
            fen: OPENING_FEN,
            playerColor: 'w',
            question: 'What should I play here?'
        });
        assert.equal(out, 'Play O-O—tuck your king away safely.', JSON.stringify(brief));
        assert.ok(!out.includes('?'), `Unexpected question for ${JSON.stringify(brief)}: ${out}`);
    }

    assert.equal(composeWarmCoachingReply('', {}), '');
    assert.equal(composeWarmCoachingReply(null, {}), '');
});

test('Step 2: opener variety is deterministic, Elo-calibrated, context-aware, and avoids double-openers', () => {
    const body = 'Play O-O to tuck your king safely away.';

    // Never double-open when rawReply already starts with a conversational lead
    const existingLeads = [
        'Yes, castling right away keeps your king safe.',
        'No, that drops the e5 pawn.',
        'Careful—your bishop on c4 is loose.',
        'Watch out for their fork on c2.',
        'Hold on, their rook is aiming at e1.',
        'Wait—your queen is attacked.',
        'Nice eye spotting the pin on f6.',
        'Great idea activating the rook.',
        'Good plan putting pressure on d5.',
        'Sharp tactic—Nxf7 forks queen and rook.',
        'Urgent: stop mate on h7 first.',
        'Honestly, trading queens helps them.',
        'Take a breath and play Kg1.',
        'Stay calm and guard f2.',
        'Ouch, that drops the exchange.',
        'Pause and check what their bishop hits.',
        'Common trap—avoid taking on b2.',
        'Easy fix: play c3 to cover d4.',
        'Actually, your knight is pinned.',
        "Don't grab the pawn on b7.",
        'Checkmate in one with Qh7#.',
        'Free knight on f6—take it.',
        'Attraction drags the king to h8.',
        'Deflection pulls the queen off e8.',
        'Removing the defender wins d5.',
        'Skip a4 and develop Nf3.',
        'Avoid h3 right now.',
        'Play Qh7#! That ends the game.'
    ];
    for (const lead of existingLeads) {
        const out = composeWarmCoachingReply(lead, { pedagogy: { eloBand: '600-1000' }, allowQuestions: false }, {
            fen: FULLY_DEVELOPED_FEN,
            playerColor: 'w',
            question: 'What do you think?'
        });
        assert.equal(out, lead, `Should not prepend opener to "${lead}" -> got "${out}"`);
    }

    // Skips opener when wordCount(rawReply) > 68
    const longText = Array.from({ length: 70 }, (_, i) => `word${i}`).join(' ') + '.';
    const longOut = composeWarmCoachingReply(longText, { pedagogy: { eloBand: '600-1000' }, allowQuestions: false }, {
        fen: FULLY_DEVELOPED_FEN,
        question: 'Explain this?'
    });
    assert.equal(longOut, longText);

    // Discouraged student + tactic/save reply -> deterministic encouraging save opener variety
    const seenDiscouraged = new Set();
    for (let i = 0; i < 12; i++) {
        const out = composeWarmCoachingReply(
            'You still have a perpetual check starting with Qd5+.',
            { pedagogy: { eloBand: '1000-1300' }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, question: `Am I completely doomed and lost? Variant ${i}` }
        );
        assert.match(out, /^(?:Don't give up yet—|Hold on—you're very much alive here! |Stay in the fight—)/, out);
        seenDiscouraged.add(out.split(/you still/i)[0]);
    }
    assert.ok(seenDiscouraged.size >= 2, `Expected >= 2 discouraged openers, got ${seenDiscouraged.size}`);

    // Counterfactual bad move -> deterministic bad-move check opener variety
    const seenCfBad = new Set();
    for (let i = 0; i < 12; i++) {
        const out = composeWarmCoachingReply(
            'Ng5 drops a piece after Qxg5.',
            { causal: { counterfactual: { askedSan: 'Ng5', verdict: 'blunder' } }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, question: `What if I play Ng5? Variant ${i}` }
        );
        assert.match(out, /^(?:Good thing you checked first—|Good eye pausing to check—|Glad you asked before playing—)/, out);
        assert.ok(out.includes('Ng5'), 'SAN must preserve capitalization');
        seenCfBad.add(out.split('Ng5')[0]);
    }
    assert.ok(seenCfBad.size >= 2, `Expected >= 2 counterfactual bad-move openers, got ${seenCfBad.size}`);

    // Myth-bust moment -> "Common myth—"
    const mythOut = composeWarmCoachingReply(
        'Context matters—sometimes keeping queens on helps your attack.',
        { pedagogy: { eloBand: '1000-1300' }, allowQuestions: false },
        { fen: FULLY_DEVELOPED_FEN, question: 'Should I always trade queens when ahead?' }
    );
    assert.equal(mythOut, 'Common myth—context matters—sometimes keeping queens on helps your attack.');

    // User actually proposed a good candidate move (askedSan present, non-direct lead) -> "Good instinct checking that—"
    const cfGoodOut = composeWarmCoachingReply(
        'Developing toward the center strengthens your grip on e5.',
        { causal: { counterfactual: { askedSan: 'Nf3', verdict: 'good' } }, allowQuestions: false },
        { fen: OPENING_FEN, question: 'Should I play Nf3?' }
    );
    assert.equal(cfGoodOut, 'Good instinct checking that—developing toward the center strengthens your grip on e5.');

    // v20: NEVER prepend "Good instinct checking that—" or "Good eye checking this spot—" without a proposed candidate move/square
    for (const eloBand of ['0-600', '600-1000', '1000-1300', '1300-1600']) {
        const genericOut = composeWarmCoachingReply(
            'Centralizing your rook on d1 increases control over the center.',
            { pedagogy: { eloBand }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, question: 'What should I do here?' }
        );
        assert.equal(genericOut, 'Centralizing your rook on d1 increases control over the center.');
        assert.ok(!/Good instinct checking that|Good eye checking this spot|Great positional question/i.test(genericOut), genericOut);
    }

    // v20: NEVER prepend "Great positional question—" on tactical capture/fork/checkmate/hanging-piece replies
    const tacticalOut = composeWarmCoachingReply(
        'Nxf7 forks their queen and rook immediately.',
        { pedagogy: { eloBand: '1300-1600' }, allowQuestions: false },
        { fen: OPENING_FEN, question: 'What is the best move here?' }
    );
    assert.equal(tacticalOut, 'Nxf7 forks their queen and rook immediately.');

    // v20: NEVER prepend "Here's the clean trick:" or "Nice spot to look closely—" on mate-in-1 (#) or strong direct leads
    const directLeads = [
        'Deliver Re8# right away.',
        'Your knight on f6 is undefended.',
        'Their own pawns block the king from escaping.',
        'Castle kingside to tuck your king safely away.',
        'Trading queens simplifies into a winning endgame.',
        'Promoting on e8 decides the game immediately.',
        'Step your king up to e4 to seize the opposition.',
        'Play O-O to tuck your king safely away.'
    ];
    for (const direct of directLeads) {
        for (const eloBand of ['0-600', '600-1000', '1000-1300', '1300-1600']) {
            const out = composeWarmCoachingReply(
                direct,
                { pedagogy: { eloBand }, allowQuestions: false },
                { fen: FULLY_DEVELOPED_FEN, question: 'What should I play?' }
            );
            assert.equal(out, direct, `Should let direct lead speak for itself (${eloBand}): "${out}"`);
        }
    }
});

test('Step 3 (Source 1): rejects self-answering Socratic cues cleanly', () => {
    // 1. "which central break..." rejected when d4 is already in reply
    const breakSpark = buildVerifiedSocraticSpark(
        'Play d4 to strike the center and open lines for your bishops.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'With both your bishops active, which central break opens the longest diagonals for them?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(breakSpark, '', `Expected self-answering central break cue to be rejected, got "${breakSpark}"`);

    // 2. "which move..." / "how can you..." rejected when Ncxd4 is already in reply
    const moveSpark = buildVerifiedSocraticSpark(
        'Play Ncxd4 to win the central pawn.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which move wins the central pawn right away?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(moveSpark, '', `Expected self-answering move cue to be rejected, got "${moveSpark}"`);

    const howSpark = buildVerifiedSocraticSpark(
        'Play f5 to crack open their kingside.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'How can you crack open their kingside?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(howSpark, '', `Expected self-answering how-can-you cue to be rejected, got "${howSpark}"`);

    // 3. "what is their threat?" rejected when threat is already stated
    const threatSpark = buildVerifiedSocraticSpark(
        'Their bishop is aiming at h7, so play g6 to blunt the threat.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'What is their threat here?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(threatSpark, '', `Expected self-answering threat cue to be rejected, got "${threatSpark}"`);

    // 4. "which square..." rejected when h7 / b4 is already answered in text
    const sqSpark = buildVerifiedSocraticSpark(
        'Pulling their knight off f6 leaves h7 completely unguarded.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'If their knight leaves f6, which square loses its only guard?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(sqSpark, '', `Expected self-answering square cue to be rejected, got "${sqSpark}"`);

    const knightSqSpark = buildVerifiedSocraticSpark(
        'Play Nb4 to jump into their queenside.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which square does your knight jump to next?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(knightSqSpark, '', `Expected self-answering Nb4 square cue to be rejected, got "${knightSqSpark}"`);
});

test('Step 3 (Source 1): rejects phantom board claims (pawn chain, missing pieces, castling, recapture, sleeping piece)', () => {
    // 1. "pawn chain" rejected on isolated d4 pawn, accepted on real central chain (d4+e5 / c3+d4)
    const isolatedSpark = buildVerifiedSocraticSpark(
        'Keep your pieces active around the center.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Where is the base of your pawn chain?'
                }
            }
        },
        { fen: ISOLATED_PAWN_FEN, playerColor: 'w' }
    );
    assert.equal(isolatedSpark, '', `Expected phantom pawn chain cue rejected on isolated pawn, got "${isolatedSpark}"`);

    const realChainSpark = buildVerifiedSocraticSpark(
        'Keep your pieces active around the center.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Where is the base of your pawn chain?'
                }
            }
        },
        { fen: CENTRAL_CHAIN_FEN, playerColor: 'w' }
    );
    assert.equal(realChainSpark, 'Where is the base of your pawn chain?');

    // 2. "rook" rejected when player has 0 rooks
    const noRookSpark = buildVerifiedSocraticSpark(
        'Centralize your pieces carefully.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which open file should your rook claim next?'
                }
            }
        },
        { fen: NO_ROOKS_FEN, playerColor: 'w' }
    );
    assert.equal(noRookSpark, '');

    // 3. "bishop" and "queen" rejected when player has 0 bishops / 0 queens (NO_ROOKS_FEN has only K, N, P)
    const noBishopSpark = buildVerifiedSocraticSpark(
        'Keep your pieces coordinated.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which diagonal gives your bishop the widest scope?'
                }
            }
        },
        { fen: NO_ROOKS_FEN, playerColor: 'w' }
    );
    assert.equal(noBishopSpark, '');

    const noQueenSpark = buildVerifiedSocraticSpark(
        'Keep your pieces coordinated.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Where can your queen join the attack safely?'
                }
            }
        },
        { fen: NO_ROOKS_FEN, playerColor: 'w' }
    );
    assert.equal(noQueenSpark, '');

    // 4. "knight" rejected when player has 0 knights (KP_ENDGAME_FEN)
    const noKnightSpark = buildVerifiedSocraticSpark(
        'Activate your king carefully.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which outpost can your knight hop toward?'
                }
            }
        },
        { fen: KP_ENDGAME_FEN, playerColor: 'w' }
    );
    assert.equal(noKnightSpark, '');

    // 5. "recapture" rejected when no capture is discussed
    const noCaptureSpark = buildVerifiedSocraticSpark(
        'Improve your king safety first.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which piece keeps the better structure if you recapture?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(noCaptureSpark, '');

    // 6. "castle" rejected when castling rights are unavailable ('-')
    const noCastleSpark = buildVerifiedSocraticSpark(
        'Keep your pieces active.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which wing is safer when you castle?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(noCastleSpark, '');

    // 7. "sleeping piece" rejected when all minor pieces already left rank 1
    const noSleepingSpark = buildVerifiedSocraticSpark(
        'Keep pressuring the center.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which sleeping piece on your back rank should join next?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(noSleepingSpark, '');

    // 8. (v20) "knight reroutes with <SAN>" rejected when <SAN> is NOT a knight move, accepted when it IS
    const badKnightSanSpark = buildVerifiedSocraticSpark(
        'Keep your pieces flexible around the center.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Once your knight reroutes with Bd3, which weak square opens?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(badKnightSanSpark, '', 'Expected non-knight SAN in knight reroute cue to be rejected');

    const badKnightPawnSanSpark = buildVerifiedSocraticSpark(
        'Keep your pieces flexible around the center.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'After your knight reroutes with e5, what diagonal opens?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(badKnightPawnSanSpark, '', 'Expected pawn SAN in knight reroute cue to be rejected');

    const validKnightSanSpark = buildVerifiedSocraticSpark(
        'Improve your minor piece coordination.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Once your knight reroutes with Nd2, which outpost does it aim for?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(validKnightSanSpark, 'Once your knight reroutes with Nd2, which outpost does it aim for?');

    // 9. (v20) Bare-king defense (0 non-king pieces) rejects "which remaining escape squares do you need to take away from their king?"
    const bareKingSpark = buildVerifiedSocraticSpark(
        'Step your king toward the center to stay away from the edge.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which remaining escape squares do you need to take away from their king?'
                }
            }
        },
        { fen: BARE_KING_DEFENSE_FEN, playerColor: 'w' }
    );
    assert.equal(bareKingSpark, '', 'Bare king defender must not be asked to take away escape squares from enemy king');

    // Allowed when player actually has attacking material (K+Q vs K)
    const kqHuntSpark = buildVerifiedSocraticSpark(
        'Bring your queen closer to restrict the enemy king.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which remaining escape squares do you need to take away from their king?'
                }
            }
        },
        { fen: KQ_ATTACK_FEN, playerColor: 'w' }
    );
    assert.equal(kqHuntSpark, 'Which remaining escape squares do you need to take away from their king?');

    // 10. (v20) "which piece is doing the least work" rejected when nonKingCount <= 8 OR fullmove > 16
    const leastWorkEndgame = buildVerifiedSocraticSpark(
        'Keep your king active.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which piece is doing the least work right now?'
                }
            }
        },
        { fen: SMALL_ENDGAME_FEN, playerColor: 'w' }
    );
    assert.equal(leastWorkEndgame, '', 'Should reject least-work cue when nonKingCount <= 8');

    const leastWorkLateMove = buildVerifiedSocraticSpark(
        'Improve your coordination.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which piece is doing the least work right now?'
                }
            }
        },
        { fen: LATE_MIDDLEGAME_FEN, playerColor: 'w' }
    );
    assert.equal(leastWorkLateMove, '', 'Should reject least-work cue when fullmove > 16');

    const leastWorkEarlyMid = buildVerifiedSocraticSpark(
        'Improve your coordination.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Which piece is doing the least work right now?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(leastWorkEarlyMid, 'Which piece is doing the least work right now?');
});

test('Step 3 (Source 2): board-simulated forward Socratic sparks (Cases A-D) & clean no-fake-question fallback', () => {
    // Case A: Non-mate check forcing 1 escape (singular) vs 2+ escapes (plural)
    const checkSpark = buildVerifiedSocraticSpark(
        'Play Re8+ to drive their king off the back rank.',
        { bestMove: { san: 'Re8+' } },
        { fen: NON_MATE_CHECK_FEN, playerColor: 'w' }
    );
    assert.equal(checkSpark, 'After Re8+, which safe square is left for their king?');

    const multiEscapeSpark = buildVerifiedSocraticSpark(
        'Play Re8+ to drive their king off the back rank.',
        { bestMove: { san: 'Re8+' } },
        { fen: TWO_ESCAPE_CHECK_FEN, playerColor: 'w' }
    );
    assert.equal(multiEscapeSpark, 'After Re8+, which safe squares are left for their king?');

    // Case A suppressed if escape square f7 is already named in text
    const checkAlreadyAnswered = buildVerifiedSocraticSpark(
        'Play Re8+ to force their king onto f7.',
        { bestMove: { san: 'Re8+' } },
        { fen: NON_MATE_CHECK_FEN, playerColor: 'w' }
    );
    assert.equal(checkAlreadyAnswered, '');

    // Immediate mate-in-1 (MATE_IN_1_FEN: Re8# is checkmate!) -> NO question!
    const mate1Spark = buildVerifiedSocraticSpark(
        'Play Re8 to finish the attack.',
        { bestMove: { san: 'Re8#' } },
        { fen: MATE_IN_1_FEN, playerColor: 'w' }
    );
    assert.equal(mate1Spark, '');

    // Completely solved mate-in-2 with # in text -> NO question!
    const solvedMate2 = buildVerifiedSocraticSpark(
        'Play Rh8+ and after Kxh8, Qh7# is checkmate.',
        {},
        { fen: MATE_IN_2_FEN, playerColor: 'w' }
    );
    assert.equal(solvedMate2, '');

    // Case B: Castling / developing with real sleeping minor piece on rank 1 (OPENING_FEN has fullmove 4, nonKingCount 30, Nb1 & Bc1)
    const sleepingSpark = buildVerifiedSocraticSpark(
        'Play O-O to tuck your king safely away.',
        { bestMove: { san: 'O-O' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(sleepingSpark, 'Once O-O is in, which sleeping piece on your back rank wants to join the game next?');

    // Case B (v20) suppressed on move 23 (fullmove > 14) even with back-rank minor pieces
    const move23Spark = buildVerifiedSocraticSpark(
        'Play O-O to tuck your king safely away.',
        { bestMove: { san: 'O-O' } },
        { fen: LATE_MOVE_UNDEV_FEN, playerColor: 'w' }
    );
    assert.equal(move23Spark, '', `Case B must not fire on move 23, got "${move23Spark}"`);

    // Case B (v20) suppressed when nonKingCount < 18 (late middlegame / endgame) even on move 10
    const lowPieceSpark = buildVerifiedSocraticSpark(
        'Play d3 to stabilize your pawns.',
        { bestMove: { san: 'd3' } },
        { fen: LOW_PIECE_UNDEV_FEN, playerColor: 'w' }
    );
    assert.equal(lowPieceSpark, '', `Case B must not fire when nonKingCount < 18, got "${lowPieceSpark}"`);

    // Case B (v20) suppressed on forcing capture/check/fork sequence
    const captureCaseBSpark = buildVerifiedSocraticSpark(
        'Play Nxe5 to win a central pawn.',
        { bestMove: { san: 'Nxe5' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(captureCaseBSpark, '', `Case B must not fire on capture Nxe5, got "${captureCaseBSpark}"`);

    const forkTextCaseBSpark = buildVerifiedSocraticSpark(
        'Play d4 to set up the center_fork_trick tactic.',
        { bestMove: { san: 'd4' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(forkTextCaseBSpark, '', `Case B must not fire during fork/center_fork_trick text, got "${forkTextCaseBSpark}"`);

    const mateTextCaseBSpark = buildVerifiedSocraticSpark(
        'Play d3 to defend against their mate threat.',
        { bestMove: { san: 'd3' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(mateTextCaseBSpark, '', `Case B must not fire during mate text, got "${mateTextCaseBSpark}"`);

    // Case B suppressed when all back-rank minors are already developed (DEVELOPED_MIDDLEGAME_FEN after Be3 leaves 0 minors on rank 1!)
    const lastMinorSpark = buildVerifiedSocraticSpark(
        'Play Be3 to finish development.',
        { bestMove: { san: 'Be3' } },
        { fen: DEVELOPED_MIDDLEGAME_FEN, playerColor: 'w' }
    );
    assert.equal(lastMinorSpark, '', `Should not claim sleeping back-rank minor after Be3 develops the last one, got "${lastMinorSpark}"`);

    // Case C: Trade opening a file (!myP on e-file) with rooks available (OPEN_FILE_TRADE_FEN: exd5)
    const openFileSpark = buildVerifiedSocraticSpark(
        'Play exd5 to clarify the central tension.',
        { bestMove: { san: 'exd5' } },
        { fen: OPEN_FILE_TRADE_FEN, playerColor: 'w' }
    );
    assert.match(openFileSpark, /Once exd5 opens the e-file, .*rook/i, openFileSpark);

    // Case D: Pure K+P endgame king step (KP_ENDGAME_FEN: Ke4)
    const kpSpark = buildVerifiedSocraticSpark(
        'Play Ke4 to advance your king.',
        { bestMove: { san: 'Ke4' } },
        { fen: KP_ENDGAME_FEN, playerColor: 'w' }
    );
    assert.equal(kpSpark, 'Once your king steps up with Ke4, which key square in front of the pawn do you want to reach next?');

    // Guardrails: followUpDepth > 1 or already has '?' or > 72 words -> no spark
    assert.equal(
        buildVerifiedSocraticSpark('Play O-O to castle.', { followUpDepth: 2 }, { fen: OPENING_FEN, playerColor: 'w' }),
        ''
    );
    assert.equal(
        buildVerifiedSocraticSpark('Play O-O—ready to castle?', {}, { fen: OPENING_FEN, playerColor: 'w' }),
        ''
    );
    const over72 = Array.from({ length: 74 }, (_, i) => `tok${i}`).join(' ') + ' Play O-O.';
    assert.equal(
        buildVerifiedSocraticSpark(over72, {}, { fen: OPENING_FEN, playerColor: 'w' }),
        ''
    );

    // Clean fallback: quiet move in fully developed middlegame -> no fake question forced!
    const quietSpark = buildVerifiedSocraticSpark(
        'Play Qd2 to connect your rooks smoothly.',
        { bestMove: { san: 'Qd2' } },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(quietSpark, '');
});

test('End-to-end composeWarmCoachingReply: combines Step 1 + Step 2 + Step 3 cleanly for White & Black', () => {
    const outWhite = composeWarmCoachingReply(
        'Best move O-O (O-O): Tuck your king safely away.',
        { pedagogy: { eloBand: '600-1000' }, bestMove: { san: 'O-O' } },
        { fen: OPENING_FEN, playerColor: 'w', question: 'What should I play here?' }
    );
    assert.ok(!outWhite.includes('(O-O)'), outWhite);
    assert.ok(!outWhite.includes('Best move O-O:'), outWhite);
    assert.ok(outWhite.includes('O-O—tuck your king safely away.'), outWhite);
    assert.ok(outWhite.includes('Once O-O is in, which sleeping piece on your back rank wants to join the game next?'), outWhite);

    // Black perspective: Black to move with Nb8 and Bc8 still on rank 8
    const blackOpeningFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4';
    const outBlack = composeWarmCoachingReply(
        'Best move O-O: Get your king tucked safely away.',
        { pedagogy: { eloBand: '1000-1300' }, bestMove: { san: 'O-O' } },
        { fen: blackOpeningFen, playerColor: 'b', question: 'What is my best plan here?' }
    );
    assert.ok(outBlack.includes('O-O—get your king tucked safely away.'), outBlack);
    assert.ok(outBlack.includes('Once O-O is in, which undeveloped piece on your back rank wants to join the game next?'), outBlack);
});

test('isOpenEndedConversationQuestion: high precision across 28 realistic utterances', () => {
    const expectedTrue = [
        'What does prophylaxis mean in plain English?',
        'What does zugzwang mean in plain English?',
        'What does tempo mean?',
        'What does opposition mean in plain English?',
        "Explain tactics vs strategy like I'm 10",
        'I keep tilting after losing on time, how do I stop?',
        'How do I study chess to go from 800 to 1200?',
        'Tell me about Paul Morphy',
        'Tell me about Capablanca',
        'Can you explain that again even simpler?',
        "I'm nervous about my first tournament",
        'Thanks coach, that finally clicked!',
        'What is the difference between rapid and blitz?',
        'Hello',
        'Hi',
        'Hey there!',
        'How are you?',
        'Who are you?',
        'What can you do?',
        "What's your favorite opening?",
        'Tell me a joke',
        'Do you like coffee?',
        'Just testing',
        'Bye!'
    ];

    for (const q of expectedTrue) {
        assert.equal(isOpenEndedConversationQuestion(q), true, `Expected TRUE for: "${q}"`);
    }

    const expectedFalse = [
        'Should I play Nf3?',
        'Why not Qxg7?',
        'What should I do here?',
        'Is my rook pinned?',
        'Can I castle?',
        'Am I in time trouble?',
        'Should I resign?',
        'How do I win this?',
        'How do I draw this endgame?',
        'What is their threat?',
        'Review my game — what was my biggest mistake?',
        'Thanks coach, now what about my knight on d7?',
        'What does prophylaxis mean in this position?',
        'Should I trade queens here?',
        'Tell me about my bishop',
        'What if I push e5?',
        'Help',
        'Hint?',
        'Best move?',
        'Do I have a tactic?',
        'Why?',
        'Explain this?'
    ];

    for (const q of expectedFalse) {
        assert.equal(isOpenEndedConversationQuestion(q), false, `Expected FALSE for: "${q}"`);
    }

    // Brief-level overrides must always force false
    assert.equal(
        isOpenEndedConversationQuestion('Tell me about Paul Morphy', { isAutomatic: true }),
        false
    );
    assert.equal(
        isOpenEndedConversationQuestion('Thanks coach, that finally clicked!', { isDebrief: true }),
        false
    );
    assert.equal(
        isOpenEndedConversationQuestion('Can you explain that again even simpler?', {
            causal: { counterfactual: { verdict: 'blunder' } }
        }),
        false
    );
    assert.equal(
        isOpenEndedConversationQuestion('Thanks coach, that finally clicked!', {
            emotional: { resignGuidance: 'honest_realism' }
        }),
        false
    );

    // Casual social prompt stays relaxed (1-2 short sentences, no lecture) + offline social fallback works
    const hiMsgs = buildOpenEndedMentorPrompt('Hello');
    assert.match(hiMsgs[0].content, /1 to 2 short, warm sentences/i);
    assert.match(buildOfflineSocialReply('Hello'), /Hey!/);
    assert.match(buildOfflineSocialReply('Who are you?'), /Pena/);
    assert.match(buildOfflineSocialReply('Thanks!'), /Anytime!/);
});

test('Performance benchmark: composeWarmCoachingReply + isOpenEndedConversationQuestion avg < 1.0 ms/call', () => {
    const cases = [
        {
            raw: 'Best move O-O: Tuck your king safely away (O-O).',
            brief: { pedagogy: { eloBand: '600-1000' }, bestMove: { san: 'O-O' } },
            opts: { fen: OPENING_FEN, playerColor: 'w', question: 'What should I play here?' }
        },
        {
            raw: 'Play exd5 to clarify the center.',
            brief: { pedagogy: { eloBand: '1300-1600' }, bestMove: { san: 'exd5' } },
            opts: { fen: OPEN_FILE_TRADE_FEN, playerColor: 'w', question: 'Should I trade pawns?' }
        },
        {
            raw: 'Play Ke4 to activate your king.',
            brief: { pedagogy: { eloBand: '1000-1300' }, bestMove: { san: 'Ke4' } },
            opts: { fen: KP_ENDGAME_FEN, playerColor: 'w', question: 'How do I win this endgame?' }
        },
        {
            raw: 'Play Re8+ to drive their king off the back rank.',
            brief: { pedagogy: { eloBand: '600-1000' }, bestMove: { san: 'Re8+' } },
            opts: { fen: NON_MATE_CHECK_FEN, playerColor: 'w', question: 'Do I have a tactic?' }
        },
        {
            raw: "g4 doesn't work here—after g4, pushing g4 leaves f4 weak. Keep your active.",
            brief: { causal: { counterfactual: { askedSan: 'g4', verdict: 'mistake' } }, pedagogy: { eloBand: '1000-1300' } },
            opts: { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'What if I push g4?' }
        },
        {
            raw: 'Calculate Rh8+ → Kxh8 → Qh7# to win cleanly. Winning cleanly finishes the attack.',
            brief: { pedagogy: { eloBand: '1000-1300' } },
            opts: { fen: MATE_IN_2_FEN, playerColor: 'w', question: 'Do I have a tactic?' }
        }
    ];

    // Warm up JIT
    for (let i = 0; i < 20; i++) {
        const c = cases[i % cases.length];
        composeWarmCoachingReply(c.raw, c.brief, c.opts);
        isOpenEndedConversationQuestion(c.opts.question, c.brief);
    }

    const iterations = 500;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
        const c = cases[i % cases.length];
        const out = composeWarmCoachingReply(c.raw, c.brief, c.opts);
        assert.ok(out.length > 0);
        isOpenEndedConversationQuestion(c.opts.question, c.brief);
    }
    const elapsedMs = performance.now() - t0;
    const avgMs = elapsedMs / iterations;
    assert.ok(avgMs < 1.0, `Expected < 1.0 ms avg per call, got ${avgMs.toFixed(3)} ms (${elapsedMs.toFixed(1)} ms for ${iterations} calls)`);
});

test('v21: global endgame Socratic sanitizer strips least-work / sleeping-minor / least-active-piece cues in low-piece endgames', () => {
    const loneQueenEndgame = '6k1/8/8/8/8/5Q2/8/6K1 w - - 0 42'; // 1 player piece, 1 total piece
    const twoPieceEndgame = '4r1k1/5ppp/5n2/8/8/5B2/5PPP/4R1K1 w - - 0 28'; // 2 player pieces, 4 total pieces

    // 1. Lone queen endgame strips upstream "which of your pieces is doing the least work..."
    const loneQOut = composeWarmCoachingReply(
        'Play Qf6 to shrink the box around their king. After this move, which of your pieces is doing the least work and needs a better square next?',
        { allowQuestions: false },
        { fen: loneQueenEndgame, playerColor: 'w' }
    );
    assert.equal(loneQOut, 'Play Qf6 to shrink the box around their king.');

    // 2. Strips trailing ", then improve your least active piece." cleanly without harming the main sentence
    const trailingClauseOut = composeWarmCoachingReply(
        'Watch what their next move threatens, then improve your least active piece.',
        { allowQuestions: false },
        { fen: twoPieceEndgame, playerColor: 'w' }
    );
    assert.equal(trailingClauseOut, 'Watch what their next move threatens.');

    // 3. Strips "which sleeping minor piece..." sentence in low-piece endgames
    const sleepingOut = composeWarmCoachingReply(
        'Play Re8+ to fight for the back rank. Which sleeping minor piece on your back rank wants to join next?',
        { allowQuestions: false },
        { fen: twoPieceEndgame, playerColor: 'w' }
    );
    assert.equal(sleepingOut, 'Play Re8+ to fight for the back rank.');

    // 4. Rejects Source 1 strategic socraticCue with "which of your pieces is doing the least work" in endgames
    const source1Rejected = buildVerifiedSocraticSpark(
        'Play Qf6 to cut off their king.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'After this move, which of your pieces is doing the least work and needs a better square next?'
                }
            }
        },
        { fen: twoPieceEndgame, playerColor: 'w' }
    );
    assert.equal(source1Rejected, '');

    // 5. Does NOT falsely strip valid cues in a full early middlegame (>2 player pieces, >4 total pieces)
    const midOut = composeWarmCoachingReply(
        'Play O-O to tuck your king safely away. After this move, which of your pieces is doing the least work and needs a better square next?',
        { allowQuestions: false },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.ok(midOut.includes('which of your pieces is doing the least work'), midOut);
});

test('v21: rook-already-on-file Socratic guard rewrites swing-over question when player already has a rook on that file', () => {
    const rookAlreadyOnC = 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/2RQ1RK1 w - - 0 10'; // Rc1 + Rf1 (2 rooks, 1 on c-file)
    const singleRookOnC = '4r1k1/pp3ppp/8/2p5/8/2P5/PP3PPP/2R3K1 w - - 0 25'; // Only Rc1 (1 rook on c-file)
    const noRookOnC = 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/R2Q1RK1 w - - 0 10'; // Ra1 + Rf1 (no rook on c-file)

    // 1. Direct trailing question with explicit "<X>-file"
    const directOut = composeWarmCoachingReply(
        'Play c4 to challenge the center. Which of your rooks should swing over to the c-file first?',
        { allowQuestions: false },
        { fen: rookAlreadyOnC, playerColor: 'w' }
    );
    assert.equal(
        directOut,
        'Play c4 to challenge the center. Once that opens the c-file, how can your rooks double up or pile pressure along it?'
    );

    // 2. Upstream phrasing "Once <SAN> helps open the <X>-file, which of your rooks should swing over to that file first?"
    const onceOut = composeWarmCoachingReply(
        'Play dxc5 to clarify the structure. Once dxc5 helps open the c-file, which of your rooks should swing over to that file first?',
        { allowQuestions: false },
        { fen: rookAlreadyOnC, playerColor: 'w' }
    );
    assert.equal(
        onceOut,
        'Play dxc5 to clarify the structure. Once that opens the c-file, how can your rooks double up or pile pressure along it?'
    );

    // 3. Source 1 strategic socraticCue rewritten cleanly when rook is already on c-file
    const sparkRewritten = buildVerifiedSocraticSpark(
        'Play dxc5 to challenge their pawn structure.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'Once dxc5 helps open the c-file, which of your rooks should swing over to that file first?'
                }
            }
        },
        { fen: rookAlreadyOnC, playerColor: 'w' }
    );
    assert.equal(
        sparkRewritten,
        'Once that opens the c-file, how can your rooks double up or pile pressure along it?'
    );

    // 4. Single rook already on the file -> singular rook wording (never claims two rooks)
    const singleRookOut = composeWarmCoachingReply(
        'Play c4 to crack the queenside. Which of your rooks should swing over to the c-file first?',
        { allowQuestions: false },
        { fen: singleRookOnC, playerColor: 'w' }
    );
    assert.equal(
        singleRookOut,
        'Play c4 to crack the queenside. Once that opens the c-file, how can your rook invade or pile pressure along it?'
    );

    // 5. When NO rook is on the c-file yet -> preserved untouched
    const noRookOut = composeWarmCoachingReply(
        'Play c4 to challenge the center. Which of your rooks should swing over to the c-file first?',
        { allowQuestions: false },
        { fen: noRookOnC, playerColor: 'w' }
    );
    assert.equal(
        noRookOut,
        'Play c4 to challenge the center. Which of your rooks should swing over to the c-file first?'
    );
});

test('v21: kills double-em-dash chains, mid-sentence capitalization seams, subject-verb slip, and redundant Skipping-first-matters leads', () => {
    const autoBrief = { isAutomatic: true };

    // 1. Double em-dash opener chain collapsed cleanly while preserving "after <SAN>, "
    assert.equal(
        composeWarmCoachingReply(
            'Good thing you checked first—skipping Nxf7 first matters—after Nxf7, Kxf7 wins your knight. Play O-O instead.',
            autoBrief
        ),
        'Good thing you checked first: after Nxf7, Kxf7 wins your knight. Play O-O instead.'
    );

    // 1b. Counterfactual blunder opener + bare "Skipping X first matters—after X," -> single colon, zero double em-dash
    const cfCollapsed = composeWarmCoachingReply(
        'Skipping c5 first matters—after c5, dxc5 leaves your center shaky. Play O-O instead.',
        { causal: { counterfactual: { askedSan: 'c5', verdict: 'blunder' } }, allowQuestions: false },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'Should I play c5?' }
    );
    assert.match(cfCollapsed, /^(?:Good thing you checked first|Good eye pausing to check|Glad you asked before playing): after c5, dxc5 leaves your center shaky\. Play O-O instead\.$/);
    assert.ok(!/—.*—/.test(cfCollapsed), `Must not contain double em-dash: ${cfCollapsed}`);

    // 2. Lowercase verb after em-dash, while preserving SANs & proper nouns (White, Black, Stage, Philidor, Lucena, Alekhine)
    assert.equal(
        composeWarmCoachingReply('Skip Nxf7 — Keep your bishop active.', autoBrief),
        'Skip Nxf7 — keep your bishop active.'
    );
    assert.equal(
        composeWarmCoachingReply('Play Rd7 — Stage 2 swings your rook to the back rank.', autoBrief),
        'Play Rd7 — Stage 2 swings your rook to the back rank.'
    );
    assert.equal(
        composeWarmCoachingReply('Play Rd7 — Philidor defense holds cleanly.', autoBrief),
        'Play Rd7 — Philidor defense holds cleanly.'
    );
    assert.equal(
        composeWarmCoachingReply('Play Re8 — Lucena bridge wins on the spot.', autoBrief),
        'Play Re8 — Lucena bridge wins on the spot.'
    );
    assert.equal(
        composeWarmCoachingReply("Play Nf6 — Alekhine's defense invites e5.", autoBrief),
        "Play Nf6 — Alekhine's defense invites e5."
    );
    assert.equal(
        composeWarmCoachingReply('Play d4 — White controls the center and Black must react.', autoBrief),
        'Play d4 — White controls the center and Black must react.'
    );
    assert.equal(
        composeWarmCoachingReply('Watch out — Bxd4 wins a pawn.', autoBrief),
        'Watch out — Bxd4 wins a pawn.'
    );

    // 3. Fix "it cut off their king" -> "it cuts off their king"
    assert.equal(
        composeWarmCoachingReply('Play Rd7 — it cut off their king along the seventh rank.', autoBrief),
        'Play Rd7 — it cuts off their king along the seventh rank.'
    );

    // 4. Redundant "Skipping <SAN> first matters—after <SAN>," dropped when NEXT sentence already rejects <SAN>
    assert.equal(
        composeWarmCoachingReply(
            'Skipping f5 first matters—after f5, exf5 hurts your structure. Not yet — pushing f5 right now leaves your king exposed.',
            { causal: { counterfactual: { askedSan: 'f5', verdict: 'mistake' } }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'Should I push f5?' }
        ),
        'Not yet — pushing f5 right now leaves your king exposed.'
    );
    assert.equal(
        composeWarmCoachingReply(
            "Good thing you checked first—skipping g4 first matters—after g4, Bg6 stays solid. Don't push g4 while your king is castled kingside.",
            { causal: { counterfactual: { askedSan: 'g4', verdict: 'mistake' } }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'What about g4?' }
        ),
        "Don't push g4 while your king is castled kingside."
    );
    assert.equal(
        composeWarmCoachingReply(
            'Skipping Nxf7 first matters—after Nxf7, Kxf7 wins your knight. Skip Nxf7 — Keep your pieces coordinated and play O-O.',
            { causal: { counterfactual: { askedSan: 'Nxf7', verdict: 'blunder' } }, allowQuestions: false },
            { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'Why not Nxf7?' }
        ),
        'Skip Nxf7 — keep your pieces coordinated and play O-O.'
    );
});

test('v22 (1): deduplicateRepeatedThemeSentences compresses intra-reply echoes while preserving S0, Stage 1/2, questions, and new SANs', () => {
    const autoBrief = { isAutomatic: true };

    // 1. Non-adjacent echo via distinctive 3-word phrase ("always check myth")
    const mythReply = composeWarmCoachingReply(
        "Don't fall for the always check myth — only give checks with a concrete point. Play Nf3 to build your center smoothly. Remember, the always check myth traps players into pointless checks.",
        autoBrief
    );
    assert.ok(mythReply.includes('always check myth'), mythReply);
    assert.equal((mythReply.match(/always check myth/gi) || []).length, 1, mythReply);
    assert.ok(mythReply.includes('Play Nf3'), mythReply);

    // 2. Repeated queen-and-bishop battery / Bh6 / dark-square holes (bare target square h6 already covered by Bh6)
    const batteryReply = composeWarmCoachingReply(
        'Play Bh6 to form a queen-and-bishop battery against their dark-square holes. That queen-and-bishop battery on h6 punishes all those dark-square holes around their king.',
        autoBrief
    );
    assert.equal(
        batteryReply,
        'Play Bh6 to form a queen-and-bishop battery against their dark-square holes.'
    );

    // 3. Repeated "cramped", "shatter", "trapped in the center", "hemmed-in dark-squared bishop", "box... stalemate... king"
    const crampedReply = composeWarmCoachingReply(
        'Play e5 to clamp down and leave their camp cramped with no space. Bring your rook to d1 next. Their cramped position leaves them no space to coordinate.',
        autoBrief
    );
    assert.ok(crampedReply.includes('Play e5') && crampedReply.includes('d1'), crampedReply);
    assert.equal((crampedReply.match(/cramped/gi) || []).length, 1, crampedReply);

    const shatterReply = composeWarmCoachingReply(
        'Play Bxf6 to shatter their kingside pawn structure. Shattering their kingside pawns exposes their king immediately. Once their kingside structure is shattered, your attack rolls forward.',
        autoBrief
    );
    assert.equal(shatterReply, 'Play Bxf6 to shatter their kingside pawn structure.');

    const trappedCenterReply = composeWarmCoachingReply(
        'Play Re1 to keep their king trapped in the center. Keeping their king trapped in the center stops them from castling. A king trapped in the center becomes an easy target.',
        autoBrief
    );
    assert.equal(trappedCenterReply, 'Play Re1 to keep their king trapped in the center.');

    const hemmedBishopReply = composeWarmCoachingReply(
        'Play e5 to turn their dark-squared bishop into a hemmed-in bystander. Their hemmed-in dark-squared bishop can barely participate in the fight.',
        autoBrief
    );
    assert.equal(hemmedBishopReply, 'Play e5 to turn their dark-squared bishop into a hemmed-in bystander.');

    const boxStalemateReply = composeWarmCoachingReply(
        'Play Qf6 to shrink the box around their king while avoiding stalemate. Avoid stalemate while shrinking the box around their king.',
        autoBrief
    );
    assert.equal(boxStalemateReply, 'Play Qf6 to shrink the box around their king while avoiding stalemate.');

    // 4. NEVER drop Stage 1 or Stage 2 multi-stage plan sentences even with heavy overlap & no new SAN
    const stagePlan = 'Hold the third rank with Rd6. Stage 1: keep your rook on the sixth rank to stop their king from advancing. Stage 2: once their pawn advances, swing your rook behind their king to give checks from behind.';
    const stageOut = composeWarmCoachingReply(stagePlan, autoBrief);
    assert.ok(stageOut.includes('Stage 1:'), stageOut);
    assert.ok(stageOut.includes('Stage 2:'), stageOut);

    // 5. NEVER drop a sentence introducing a brand-new concrete move/refutation SAN
    const refutation = 'Play Bh6 to target the dark-square holes around their king. Follow up with Qd2 to reinforce the dark-square holes around their king.';
    const refutationOut = composeWarmCoachingReply(refutation, autoBrief);
    assert.ok(refutationOut.includes('Bh6') && refutationOut.includes('Qd2'), refutationOut);

    // 6. NEVER drop trailing Socratic questions and NEVER drop the only sentence
    const singleOut = deduplicateRepeatedThemeSentences('Play Nf3 to control the center.');
    assert.equal(singleOut, 'Play Nf3 to control the center.');
    const withQ = deduplicateRepeatedThemeSentences('Play Bh6 to attack the dark-square holes. Which defender guards those dark-square holes?');
    assert.ok(withQ.endsWith('Which defender guards those dark-square holes?'), withQ);
});

test('v22 (2): stutter & clunky phrasing cleaner fixes seams without touching SANs or after <SAN>, exemptions', () => {
    const autoBrief = { isAutomatic: true };

    // 1. "rear checks from behind" -> "checks from behind"
    assert.equal(
        composeWarmCoachingReply('Swing your rook to deliver rear checks from behind.', autoBrief),
        'Swing your rook to deliver checks from behind.'
    );
    assert.equal(
        composeWarmCoachingReply('Rear checks from behind hold the draw cleanly.', autoBrief),
        'Checks from behind hold the draw cleanly.'
    );

    // 2. "100% completely legal" -> "completely legal"
    assert.equal(
        composeWarmCoachingReply('Play exd6 — en passant is 100% completely legal here.', autoBrief),
        'Play exd6 — en passant is completely legal here.'
    );
    assert.equal(
        composeWarmCoachingReply('100% completely legal. Play exd6 right away.', autoBrief),
        'Completely legal. Play exd6 right away.'
    );

    // 3. "keeping your queen active keeping pressure" -> "keeping your queen active with pressure"
    assert.equal(
        composeWarmCoachingReply('Play Qa4, keeping your queen active keeping pressure on c6.', autoBrief),
        'Play Qa4, keeping your queen active with pressure on c6.'
    );

    // 4. Repeated "safely" collapsed within same sentence, preserving SANs and "after <SAN>, "
    assert.equal(
        composeWarmCoachingReply('Play Qb3 to retreat safely with Qb3, tucking safely behind your pawns.', autoBrief),
        'Play Qb3 to retreat safely with Qb3, tucking behind your pawns.'
    );
    assert.equal(
        composeWarmCoachingReply('After Qb3, retreat safely with Qb3, tucking safely away.', autoBrief),
        'After Qb3, retreat safely with Qb3, tucking away.'
    );
    // Separate sentences each keep their own "safely"
    assert.equal(
        composeWarmCoachingReply('Castle safely with O-O. Your rook can step to e1 safely next.', autoBrief),
        'Castle safely with O-O. Your rook can step to e1 safely next.'
    );

    // 5. Double parenthetical color tags -> at most one per color per sentence
    assert.equal(
        composeWarmCoachingReply('Trade your bishop (light-squared) for their bishop (light-squared) cleanly.', autoBrief),
        'Trade your bishop (light-squared) for their bishop cleanly.'
    );
    assert.equal(
        composeWarmCoachingReply('Your dark-squared bishop (dark-squared) outclasses their bishop (dark-squared).', autoBrief),
        'Your dark-squared bishop outclasses their bishop.'
    );
    // Distinct colors once each are preserved
    assert.equal(
        composeWarmCoachingReply('Your bishop (light-squared) dominates while their bishop (dark-squared) is stuck.', autoBrief),
        'Your bishop (light-squared) dominates while their bishop (dark-squared) is stuck.'
    );

    // 6. Strips leaked generic endgame coordination question both inline and in Source 1 strategic cues
    assert.equal(
        composeWarmCoachingReply(
            'Play Ke4 to take the opposition. After this move, how can your king and remaining pieces coordinate to support your pawns or restrict their king?',
            autoBrief
        ),
        'Play Ke4 to take the opposition.'
    );
    const leakedSource1 = buildVerifiedSocraticSpark(
        'Play Qd2 to connect your rooks smoothly.',
        {
            strategic: {
                primaryConcept: {
                    socraticCue: 'After this move, how can your king and remaining pieces coordinate to support your pawns or restrict their king?'
                }
            }
        },
        { fen: FULLY_DEVELOPED_FEN, playerColor: 'w' }
    );
    assert.equal(leakedSource1, '');
});

test('v22 (3): Elo >= 1000 spoken register cleanup upgrades childish phrases while leaving sub-1000 intact', () => {
    // Helper detection checks
    assert.equal(isElo1000Plus({}, { eloBand: '1000-1300' }), true);
    assert.equal(isElo1000Plus({}, { eloBand: '1300-1600' }), true);
    assert.equal(isElo1000Plus({}, { elo: 1000 }), true);
    assert.equal(isElo1000Plus({}, { elo: 1450 }), true);
    assert.equal(isElo1000Plus({ pedagogy: { eloBand: '1300-1600' } }), true);
    assert.equal(isElo1000Plus({}, { eloBand: '600-1000' }), false);
    assert.equal(isElo1000Plus({}, { eloBand: '0-600' }), false);
    assert.equal(isElo1000Plus({}, { elo: 950 }), false);
    assert.equal(isElo1000Plus({}), false);

    // 1. Sleeping teammates / piece / minor piece -> undeveloped pieces / piece / minor piece (with a -> an agreement)
    const elo1100 = composeWarmCoachingReply(
        'Play Nc3 to wake up your sleeping teammates and develop a sleeping minor piece. Bring your sleeping piece into the game.',
        { isAutomatic: true },
        { eloBand: '1000-1300' }
    );
    assert.ok(!/sleeping/i.test(elo1100), elo1100);
    assert.ok(elo1100.includes('activate your undeveloped pieces'), elo1100);
    assert.ok(elo1100.includes('an undeveloped minor piece'), elo1100);

    // 2. "Look both ways like crossing a street before every move"
    const streetStandalone = composeWarmCoachingReply(
        'Play Be2 to guard f3. Look both ways like crossing a street before every move.',
        { isAutomatic: true },
        { elo: 1350 }
    );
    assert.equal(
        streetStandalone,
        'Play Be2 to guard f3. Before committing to a move, scan opponent threats and confirm your target square is safe.'
    );
    const streetClause = applyElo1000RegisterCleanup(
        'Remember to look both ways like crossing a street before every move.'
    );
    assert.equal(
        streetClause,
        'Remember to scan opponent threats and confirm your target square is safe before committing to a move.'
    );

    // 3. "patzer" and juvenile phrasing
    const patzerCleaned = composeWarmCoachingReply(
        'Avoid a patzer move like Qh5; patzers rush attacks with baby steps.',
        { isAutomatic: true },
        { eloBand: '1300-1600' }
    );
    assert.ok(!/patzer|baby steps/i.test(patzerCleaned), patzerCleaned);
    assert.ok(patzerCleaned.includes('an impulsive move'), patzerCleaned);
    assert.ok(patzerCleaned.includes('Qh5'), 'Must preserve SANs');

    // 4. Sub-1000 Elo preserves friendly beginner phrasing untouched
    const sub1000 = composeWarmCoachingReply(
        'Play Nc3 to bring out your sleeping teammates. Look both ways like crossing a street before every move.',
        { isAutomatic: true },
        { eloBand: '600-1000' }
    );
    assert.ok(sub1000.includes('sleeping teammates'), sub1000);
    assert.ok(sub1000.includes('Look both ways like crossing a street before every move'), sub1000);

    // 5. Step 3 Socratic spark also uses "undeveloped piece" at Elo >= 1000 and "sleeping piece" below 1000
    const sparkHigh = buildVerifiedSocraticSpark(
        'Play O-O to tuck your king safely away.',
        { bestMove: { san: 'O-O' }, pedagogy: { eloBand: '1300-1600' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(sparkHigh, 'Once O-O is in, which undeveloped piece on your back rank wants to join the game next?');

    const sparkLow = buildVerifiedSocraticSpark(
        'Play O-O to tuck your king safely away.',
        { bestMove: { san: 'O-O' }, pedagogy: { eloBand: '600-1000' } },
        { fen: OPENING_FEN, playerColor: 'w' }
    );
    assert.equal(sparkLow, 'Once O-O is in, which sleeping piece on your back rank wants to join the game next?');
});

test('v22 (4): zero-invention guarantee & < 1.0 ms/call benchmark across all v22 upgrades', () => {
    const v22Cases = [
        {
            raw: "Don't fall for the always check myth — checks need a real point. Play Bh6 to form a queen-and-bishop battery against their dark-square holes. That queen-and-bishop battery on h6 punishes all those dark-square holes. Look both ways like crossing a street before every move.",
            brief: { pedagogy: { eloBand: '1300-1600' } },
            opts: { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'Should I always check?' },
            allowedSans: new Set(['Bh6'])
        },
        {
            raw: 'Play Qb3 to retreat safely with Qb3, tucking safely away while keeping your queen active keeping pressure on b7. Trade your bishop (light-squared) for their bishop (light-squared). It is 100% completely legal. After this move, how can your king and remaining pieces coordinate to support your pawns or restrict their king?',
            brief: { pedagogy: { eloBand: '1000-1300' }, allowQuestions: false },
            opts: { fen: FULLY_DEVELOPED_FEN, playerColor: 'w', question: 'Where should my queen go?' },
            allowedSans: new Set(['Qb3', 'b7'])
        },
        {
            raw: 'Play Rd6 to hold the rank. Stage 1: keep your rook on the sixth rank. Stage 2: swing behind their pawn for rear checks from behind.',
            brief: { isAutomatic: true },
            opts: { eloBand: '1300-1600' },
            allowedSans: new Set(['Rd6'])
        }
    ];

    const sanRx = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h]x[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h][1-8](?:=[QRBN])?[+#]?)\b/g;
    for (const c of v22Cases) {
        const out = composeWarmCoachingReply(c.raw, c.brief, c.opts);
        const found = out.match(sanRx) || [];
        for (const tok of found) {
            const clean = tok.replace(/[+#!?]+$/g, '');
            assert.ok(c.allowedSans.has(clean), `Unexpected invented SAN/square "${tok}" in: ${out}`);
        }
    }

    // Warm up JIT & benchmark 500 calls
    for (let i = 0; i < 30; i++) {
        const c = v22Cases[i % v22Cases.length];
        composeWarmCoachingReply(c.raw, c.brief, c.opts);
    }
    const iterations = 500;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
        const c = v22Cases[i % v22Cases.length];
        composeWarmCoachingReply(c.raw, c.brief, c.opts);
    }
    const avgMs = (performance.now() - t0) / iterations;
    assert.ok(avgMs < 1.0, `Expected v22 avg < 1.0 ms/call, got ${avgMs.toFixed(3)} ms`);
});
