import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureKnowledgePackLoaded } from '../knowledge-loader.js';
import { executeChipAction, computeAdaptiveChipRow } from '../chip-engine.js';
import { evaluateImmediateThreats, analyzeMoveCausality, analyzeReplyFollowup, diagnoseCandidateMove } from '../board-analysis.js';
import { PhraseSelector } from '../phrase-selector.js';
import { CONCEPT_DEMOS } from '../concept-demos.js';
import { CHESS_GLOSSARY } from '../chess-glossary.js';
import { GameArcTracker, extractInlinePgnEntries } from '../game-arc.js';
import { Chess } from '../../libraries/chessjs/chess.js';

const BACK_RANK_FEN = '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 w - - 0 24';
const BACK_RANK_LINES = [
    { firstMoveUci: 'c1c8', cp: 0, mate: null, pvUci: ['c1c8', 'd8c8', 'd3f5', 'c8f5'] },
    { firstMoveUci: 'd3f1', cp: -10, mate: null, pvUci: ['d3f1', 'c8c1'] }
];
const BB5_FEN = 'r1bk3r/2pp1ppp/1pn3n1/p7/4P3/2P2P2/P2KB1PP/4R2R w - - 0 17';
const BB5_LINES = [
    { firstMoveUci: 'e2b5', cp: 140, mate: null, pvUci: ['e2b5', 'c6e5', 'h1d1'] },
    { firstMoveUci: 'd2e3', cp: 80, mate: null, pvUci: ['d2e3', 'c6e5'] }
];
const ENDGAME_FEN = '8/5k2/8/2P5/8/6K1/8/8 w - - 0 50';
const ENDGAME_LINES = [
    { firstMoveUci: 'g3f4', cp: 450, mate: null, pvUci: ['g3f4', 'f7e6', 'f4e4'] }
];

test('evaluateImmediateThreats detects 3-ply back-rank mate net Rxc1+ and Rxc8 parries it', () => {
    const th = evaluateImmediateThreats(BACK_RANK_FEN, 'w');
    assert.equal(th.ok, true);
    assert.ok(th.threats.length >= 1);
    assert.equal(th.threats[0].kind, 'BACK_RANK_MATE_NET');
    assert.equal(th.threats[0].san, 'Rxc1+');
    assert.equal(th.threats[0].mateIn, 3);
    assert.deepEqual(th.threats[0].blockingShelterSquares, ['f2', 'g2', 'h2']);

    const rxc8 = analyzeMoveCausality(BACK_RANK_FEN, 'Rxc8', { playerColor: 'w' });
    assert.equal(rxc8.parriesMate, true);
    assert.equal(rxc8.parryKind, 'captured_attacker');
    assert.equal(rxc8.parriedThreat?.san, 'Rxc1+');
});

test('BEST_MOVE avoids tautological capture/recapture descriptions on Rxc8 Qxc8', async () => {
    await ensureKnowledgePackLoaded();
    const res = executeChipAction('BEST_MOVE', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        phraseSelector: new PhraseSelector()
    });
    assert.match(res.text, /Rxc8/);
    assert.match(res.text, /Rxc1\+/);
    assert.doesNotMatch(res.text, /If Black replies Qxc8, it captures your rook on c8/i);
    assert.doesNotMatch(res.text, /[\u2014\u00b7]/);
    assert.ok(res.nextRowChips.includes('WHY'));
});

test('THREATS -> 6x consecutive WHY drills cleanly through all 6 distinct pedagogical tiers', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    let cur = executeChipAction('THREATS', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        phraseSelector: ps
    });
    assert.match(cur.text, /Rxc1\+/);
    assert.match(cur.text, /back-rank checkmate/i);
    assert.ok(cur.nextRowChips.includes('WHY'));

    const replies = [];
    const expectedTiers = [
        'DIRECT_CAUSAL',
        'COUNTERFACTUAL_PROOF',
        'BOARD_GEOMETRY',
        'MASTER_PRINCIPLE',
        'CORE_MECHANICS_MATH',
        'FIRST_PRINCIPLES_CCT'
    ];
    for (let i = 0; i < 6; i++) {
        cur = executeChipAction('WHY', {
            fen: BACK_RANK_FEN,
            playerColor: 'w',
            topLines: BACK_RANK_LINES,
            parentTurnRecord: cur.turnRecord,
            phraseSelector: ps
        });
        assert.equal(cur.turnRecord.whyStreak, i + 1);
        assert.equal(cur.turnRecord.explainedTiers.at(-1), expectedTiers[i]);
        if (i < 5) {
            assert.ok(cur.nextRowChips.includes('WHY'), `WHY disappeared early at streak ${i + 1}`);
        } else {
            assert.ok(!cur.nextRowChips.includes('WHY'), `WHY should be cleanly removed after tier 6 exhaustion`);
        }
        assert.doesNotMatch(cur.text, /[\u2014\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/);
        replies.push(cur.text);
    }
    assert.equal(new Set(replies).size, 6, 'All 6 consecutive Why? replies must be distinct');
    assert.match(replies[0], /Rxc1\+.*Rxc8/i);
    assert.match(replies[1], /Bxf5.*Rxc1#/i);
    assert.match(replies[2], /f2.*g2.*h2/i);
    assert.match(replies[3], /back-rank safety|luft/i);
    assert.match(replies[4], /three legal ways to escape check/i);
    assert.match(replies[5], /Checks, Captures, Threats|forcing moves|Back-Rank Mate/i);
});

test('HINT -> WHY stays strictly spoiler-free without revealing destination square or SAN', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    let res = executeChipAction('HINT', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        phraseSelector: ps
    });
    assert.doesNotMatch(res.text, /\b(?:Rxc8|c8)\b/);
    assert.ok(res.nextRowChips.includes('WHY'));
    assert.equal(res.turnRecord.withheldDestination, 'c8');

    for (let i = 1; i <= 4; i++) {
        res = executeChipAction('WHY', {
            fen: BACK_RANK_FEN,
            playerColor: 'w',
            topLines: BACK_RANK_LINES,
            parentTurnRecord: res.turnRecord,
            phraseSelector: ps
        });
        assert.doesNotMatch(res.text, /\b(?:Rxc8|c8)\b/, `Spoiler leaked at HINT->WHY #${i}: ${res.text}`);
        assert.ok(res.nextRowChips.includes('WHY'));
    }
});

test('WHY works cleanly immediately after every explainable coaching topic', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const topics = [
        ['BEST_MOVE', BB5_FEN, BB5_LINES, {}],
        ['SHOW_MOVE', BB5_FEN, BB5_LINES, {}],
        ['SECOND_OPTION', BB5_FEN, BB5_LINES, {}],
        ['SHOW_LINE', BB5_FEN, BB5_LINES, {}],
        ['THREATS', BB5_FEN, BB5_LINES, {}],
        ['WHAT_IF_MOVE', BACK_RANK_FEN, BACK_RANK_LINES, { moveUci: 'd3f5' }],
        ['WORST_PIECE', BB5_FEN, BB5_LINES, {}],
        ['MAIN_PLAN', BB5_FEN, BB5_LINES, {}],
        ['PAWN_BREAKS', BB5_FEN, BB5_LINES, {}],
        ['TRADES', BB5_FEN, BB5_LINES, {}],
        ['KING_SAFETY', BB5_FEN, BB5_LINES, {}],
        ['TARGETS_OUTPOSTS', BB5_FEN, BB5_LINES, {}],
        ['WHO_IS_BETTER', BB5_FEN, BB5_LINES, {}],
        ['ENDGAME_GUIDE', ENDGAME_FEN, ENDGAME_LINES, {}]
    ];

    for (const [topic, fen, topLines, extra] of topics) {
        const first = executeChipAction(topic, { fen, playerColor: 'w', topLines, phraseSelector: ps, ...extra });
        assert.ok(first.ok && first.text.length > 15, `${topic} failed`);
        assert.ok(first.nextRowChips.includes('WHY'), `WHY missing after ${topic}`);

        const why1 = executeChipAction('WHY', {
            fen,
            playerColor: 'w',
            topLines,
            parentTurnRecord: first.turnRecord,
            phraseSelector: ps
        });
        assert.ok(why1.ok && why1.text.length > 20, `${topic}->WHY failed`);
        assert.equal(why1.turnRecord.whyStreak, 1, `${topic}->WHY did not set whyStreak=1`);
        assert.doesNotMatch(why1.text, /[\u2014\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/, `${topic}->WHY leaked forbidden token: ${why1.text}`);
        assert.ok(why1.nextRowChips.includes('WHY'), `WHY missing after ${topic}->WHY`);
    }

    const row = computeAdaptiveChipRow({ fen: BB5_FEN, playerColor: 'w', lastActionId: 'WHY', whyStreak: 2 });
    assert.equal(row[0], 'WHY');
});

test('WHY#4 matches curated move-and-board-aware principles across previously mismatched book positions', async () => {
    await ensureKnowledgePackLoaded();
    const cases = [
        { name: 'book-80 Benoni e4', fen: 'rnbqkb1r/pp3ppp/3p1n2/2pP4/8/2N5/PP2PPPP/R1BQKBNR w KQkq - 0 6', me: 'w', uci: 'e2e4', expectRx: /center|central|space/i, forbidRx: /1\.e4 e5 frameworks|repertoire/i },
        { name: 'book-185 Rb8 mate parry', fen: '2r1k2r/1P2ppbp/p4np1/1p2p3/5P2/4BN2/PPP3PP/R3K2R b KQk - 0 16', me: 'b', uci: 'c8b8', expectRx: /checkmate|mate|back-rank|mating/i, forbidRx: /winning material|consolidate/i },
        { name: 'book-206 quiet a3', fen: 'r1bqk2r/pp2bppp/2n1p3/3n4/3P4/2NB1N2/PPQ2PPP/R1B1K2R w KQkq - 4 10', me: 'w', uci: 'a2a3', expectRx: /prophylactic|pin|wing|retreat|prevent/i, forbidRx: /burning fuse|evaporates/i },
        { name: 'book-227 Qxd4 winning capture', fen: 'rn1qk2r/pp3ppp/2p1p3/4N3/PbpPn3/2N5/1P1B2PP/R2QKB1R b KQkq - 1 10', me: 'b', uci: 'd8d4', expectRx: /material|undefended|free piece|capture|attack/i, forbidRx: /outpost/i },
        { name: 'book-269 quiet h3', fen: 'rnbq1rk1/ppp1bppp/3p1n2/8/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 3 8', me: 'w', uci: 'h2h3', expectRx: /prophylactic|pin|wing|retreat|prevent/i, forbidRx: /stranded in the center/i },
        { name: 'book-542 Rfe8 rook move', fen: 'r4rk1/1b1nqpp1/2p4p/1p2p2n/p3P3/2QB1N2/PPP1NPPP/3R1RK1 b - - 1 18', me: 'b', uci: 'f8e8', expectRx: /rook|open file|half-open|file|center/i, forbidRx: /knight on a/i },
        { name: 'book-626 O-O castling', fen: 'r3k1nr/1p4pp/p1nqpp2/3p1b2/3P4/2P2N2/PP1NBPPP/R2QK2R w KQkq - 0 12', me: 'w', uci: 'e1g1', expectRx: /castle|develop|safety|rooks/i, forbidRx: /burning fuse/i },
        { name: 'book-647 Ne5 knight jump', fen: 'r2q1k1r/1p3p1p/p1b2bp1/3p4/3P1Q2/2N2N2/PP3PPP/R3R1K1 w - - 4 17', me: 'w', uci: 'f3e5', expectRx: /knight|center|outpost|pressure|attack|open/i, forbidRx: /respectable.*3rd-rank/i },
        { name: 'book-731 Nxe4 fork trick', fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 5 4', me: 'b', uci: 'f6e4', expectRx: /sacrifice|fork|material|forcing/i, forbidRx: /passive opening retreat/i },
        { name: 'preset-kp-endgame', fen: '8/5k2/8/2P5/8/6K1/8/8 w - - 0 50', me: 'w', uci: 'g3f4', expectRx: /king-and-pawn|opposition|Rule of the Square|king/i, forbidRx: /rooks and queens/i }
    ];

    const ps = new PhraseSelector();
    for (const c of cases) {
        const topLines = [{ firstMoveUci: c.uci, cp: 30, mate: null, pvUci: [c.uci] }];
        let cur = executeChipAction('BEST_MOVE', { fen: c.fen, playerColor: c.me, topLines, phraseSelector: ps });
        for (let step = 0; step < 4; step++) {
            cur = executeChipAction('WHY', { fen: c.fen, playerColor: c.me, topLines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
        }
        assert.equal(cur.turnRecord.explainedTiers.at(-1), 'MASTER_PRINCIPLE', `${c.name}: expected MASTER_PRINCIPLE at WHY#4`);
        assert.match(cur.text, c.expectRx, `${c.name}: WHY#4 did not match expected topic: ${cur.text}`);
        assert.doesNotMatch(cur.text, c.forbidRx, `${c.name}: WHY#4 matched forbidden mismatch: ${cur.text}`);
        assert.doesNotMatch(cur.text, /[\u2014\u00b7]/, `${c.name}: forbidden punctuation in ${cur.text}`);
    }
});

test('Pass 4 regression fixes: removing-defender, forcing count, X-ray king escapes, pin-aware trade math, in-check worst-piece, and sacrifice hints', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. preset-removing-defender (g5): WHY#4 matches REMOVING_DEFENDER_OVERLOAD, WHY#2 flags Bxg4
    {
        const fen = 'r1bq1rk1/p4ppp/1ppp1n2/8/6P1/3QP3/PPB2P1P/R1B2RK1 w - - 0 13';
        const lines = [{ firstMoveUci: 'g4g5', cp: 20, mate: null, pvUci: ['g4g5'] }];
        let cur = executeChipAction('THREATS', { fen, playerColor: 'w', topLines: lines, phraseSelector: ps });
        const why1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
        const why2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: why1.turnRecord, phraseSelector: ps });
        const why3 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: why2.turnRecord, phraseSelector: ps });
        const why4 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: why3.turnRecord, phraseSelector: ps });
        assert.match(why2.text, /Bxg4/i, `Expected WHY#2 to flag Bxg4, got: ${why2.text}`);
        assert.match(why4.text, /defender|overloaded|foundation/i, `Expected REMOVING_DEFENDER_OVERLOAD in WHY#4, got: ${why4.text}`);
        assert.doesNotMatch(why4.text, /Preserve a useful piece/i);
    }

    // 2. book-332 (h5): THREATS -> WHY#1 mentions 5 captures or checks (includes Ba4+)
    {
        const fen = 'r1b1kb1r/pp2qp1p/3pp1p1/4n3/3NPN1P/1B2P3/PPP3P1/R2QK2R b KQkq h3 0 12';
        const lines = [{ firstMoveUci: 'h7h5', cp: 20, mate: null, pvUci: ['h7h5'] }];
        const root = executeChipAction('THREATS', { fen, playerColor: 'b', topLines: lines, phraseSelector: ps });
        const why1 = executeChipAction('WHY', { fen, playerColor: 'b', topLines: lines, parentTurnRecord: root.turnRecord, phraseSelector: ps });
        assert.match(why1.text, /5 captures or checks/i, `Expected 5 captures or checks on book-332, got: ${why1.text}`);
    }

    // 3. book-290 (Rxe1, PV ['a1e1', 'f6d5', 'c2c3']): WHY#5 says no safe adjacent squares; WORST_PIECE->WHY pauses for check and omits c3
    {
        const fen = 'r4bk1/pp1b1ppp/1q1p1n2/8/1Q1N4/P2B3P/1PP2PPB/R3r1K1 w - - 0 19';
        const lines = [{ firstMoveUci: 'a1e1', cp: 20, mate: null, pvUci: ['a1e1', 'f6d5', 'c2c3'] }];
        let cur = executeChipAction('THREATS', { fen, playerColor: 'w', topLines: lines, phraseSelector: ps });
        for (let i = 0; i < 5; i++) {
            cur = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
        }
        assert.match(cur.text, /no safe adjacent squares/i, `Expected no safe adjacent squares on book-290 WHY#5, got: ${cur.text}`);
        assert.doesNotMatch(cur.text, /only h1 open/i);
        assert.doesNotMatch(cur.text, /only no safe/i);

        const wp = executeChipAction('WORST_PIECE', { fen, playerColor: 'w', topLines: lines, phraseSelector: ps });
        const wpWhy = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wp.turnRecord, phraseSelector: ps });
        assert.match(wpWhy.text, /in check/i, `Expected in-check pause explanation, got: ${wpWhy.text}`);
        assert.doesNotMatch(wpWhy.text, /\bc3\b/, `Expected blunder c3 to be omitted, got: ${wpWhy.text}`);
    }

    // 4. book-479 (exd4): WHY#5 excludes pinned Nc6 from Black's attackers on d4
    {
        const fen = 'r1bqk2r/1pp1bppp/p1np1n2/4p3/B2PP3/2P2N2/PP3PPP/RNBQK2R b KQkq - 0 7';
        const lines = [{ firstMoveUci: 'e5d4', cp: 20, mate: null, pvUci: ['e5d4'] }];
        let cur = executeChipAction('BEST_MOVE', { fen, playerColor: 'b', topLines: lines, phraseSelector: ps });
        for (let i = 0; i < 5; i++) {
            cur = executeChipAction('WHY', { fen, playerColor: 'b', topLines: lines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
        }
        assert.doesNotMatch(cur.text, /your attackers\/defenders are pawn \(1\), knight \(3\)/i, `Pinned Nc6 should be excluded on book-479 WHY#5: ${cur.text}`);
        assert.match(cur.text, /your attackers\/defenders are pawn \(1\);/i, `Expected only pawn (1) attacking d4 on book-479 WHY#5: ${cur.text}`);
    }

    // 5. book-731 (Nxe4): HINT and HINT->WHY reflect a tactical sacrifice without spoilers
    {
        const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 5 4';
        const lines = [{ firstMoveUci: 'f6e4', cp: 20, mate: null, pvUci: ['f6e4'] }];
        const hint = executeChipAction('HINT', { fen, playerColor: 'b', topLines: lines, phraseSelector: ps });
        const hintWhy = executeChipAction('WHY', { fen, playerColor: 'b', topLines: lines, parentTurnRecord: hint.turnRecord, phraseSelector: ps });
        assert.match(hint.text, /material|forcing tactical/i, `Expected sacrifice hint on book-731, got: ${hint.text}`);
        assert.doesNotMatch(hint.text, /\b(?:e4|Nxe4)\b/, `Spoiler leaked in book-731 HINT: ${hint.text}`);
        assert.match(hintWhy.text, /sacrifice/i, `Expected sacrifice explanation on book-731 HINT->WHY, got: ${hintWhy.text}`);
        assert.doesNotMatch(hintWhy.text, /\b(?:e4|Nxe4)\b/, `Spoiler leaked in book-731 HINT->WHY: ${hintWhy.text}`);
    }

    // 6. book-248 (Nc6): HINT->WHY does NOT say "concrete tactical motif"
    {
        const fen = 'rnbqkbnr/pp3ppp/8/2pp4/3P4/5N2/PPPN1PPP/R1BQKB1R b KQkq - 1 5';
        const lines = [{ firstMoveUci: 'b8c6', cp: 20, mate: null, pvUci: ['b8c6'] }];
        const hint = executeChipAction('HINT', { fen, playerColor: 'b', topLines: lines, phraseSelector: ps });
        const hintWhy = executeChipAction('WHY', { fen, playerColor: 'b', topLines: lines, parentTurnRecord: hint.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(hintWhy.text, /concrete tactical motif/i, `book-248 Nc6 should not claim concrete tactical motif: ${hintWhy.text}`);
    }
});

test('WHAT_IF_MOVE answers strictly about the tested move without spoilers or win-probability stats', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
    const topLines = [{ firstMoveUci: 'c3e2', cp: 90, mate: null, pvUci: ['c3e2'] }];
    const res = executeChipAction('WHAT_IF_MOVE', {
        fen,
        playerColor: 'w',
        topLines,
        moveUci: 'd2b1',
        moveEvalOracle: { playedCp: 5, refutUci: 'h5h4' },
        phraseSelector: ps
    });
    assert.match(res.text, /Ndb1/);
    assert.doesNotMatch(res.text, /\bNe2\b|instead\b/i, `WHAT_IF_MOVE must not spoil alternative move: ${res.text}`);
    assert.doesNotMatch(res.text, /win probability/i, `WHAT_IF_MOVE must not print ambiguous win probability stats: ${res.text}`);
    assert.match(res.text, /1st rank|retreat|back to/i, `Expected back-rank retreat diagnosis: ${res.text}`);
    assert.match(res.text, /rook on a1|blocks.*a1/i, `Expected blocked Ra1 diagnosis: ${res.text}`);
    assert.match(res.text, /h4.*castled king|tempo for h4/i, `Expected h4 kingside tempo diagnosis: ${res.text}`);

    const why1 = executeChipAction('WHY', {
        fen,
        playerColor: 'w',
        topLines,
        parentTurnRecord: res.turnRecord,
        phraseSelector: ps
    });
    assert.doesNotMatch(why1.text, /\bNe2\b/i, `WHAT_IF_MOVE -> WHY must not spoil Ne2: ${why1.text}`);
    assert.match(why1.text, /Ndb1/);
});

test('WHAT_IF_MOVE -> 5x WHY stays verdict-consistent and deep on Minority Attack Qc1 (no stub, balanced tradeoff)', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
    const topLines = [{ firstMoveUci: 'b4b5', cp: 90, mate: null, pvUci: ['b4b5', 'a6b5'] }];

    const res = executeChipAction('WHAT_IF_MOVE', {
        fen,
        playerColor: 'w',
        topLines,
        moveUci: 'c2c1',
        moveEvalOracle: { playedCp: 55, refutUci: 'd8g5' },
        phraseSelector: ps
    });
    assert.ok(['WHAT_IF:SOUND', 'WHAT_IF:CLOSE_ALT'].includes(res.turnRecord.whatIfContext?.verdict), `Expected SOUND or CLOSE_ALT, got ${res.turnRecord.whatIfContext?.verdict}`);

    let cur = res;
    const replies = [];
    for (let i = 0; i < 5; i++) {
        cur = executeChipAction('WHY', {
            fen,
            playerColor: 'w',
            topLines,
            parentTurnRecord: cur.turnRecord,
            phraseSelector: ps
        });
        assert.doesNotMatch(cur.text, /[\u2014\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/);
        replies.push(cur.text);
    }
    assert.equal(new Set(replies).size, 5, `All 5 Qc1 WHY replies must be distinct: ${JSON.stringify(replies)}`);
    assert.doesNotMatch(replies[0], /^Qc1:\s*it\b/i, `WHY#1 must not be a bare stub: ${replies[0]}`);
    assert.match(replies[0], /playable|safe|refutation/i, `WHY#1 must stay consistent with SOUND verdict: ${replies[0]}`);
    assert.match(replies[0], /tradeoff|rook|a1/i, `WHY#1 should explain the rook-blocking tradeoff honestly: ${replies[0]}`);
    assert.match(replies[1], /Qc1.*b5|b5.*Qc1/i, `WHY#2 should compare Qc1 vs top move constructively: ${replies[1]}`);
    assert.doesNotMatch(replies[2], /L-jumps \(knights\), and blocked pawn chains/i, `WHY#3 must give real board geometry, not generic boilerplate: ${replies[2]}`);
    assert.doesNotMatch(replies[4], /king cannot be captured at all/i, `WHY#5 must give real material/center math, not generic filler: ${replies[4]}`);
});

test('THEIR_LAST_MOVE omits filler openers, duplicate SAN stutters, reflexive possessives, and awkward check-evasion wording', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const beforeFen = '1R4k1/5pp1/7p/8/8/8/5PPP/6K1 b - - 0 1';
    const fen = '1R6/5ppk/7p/8/8/8/5PPP/6K1 w - - 1 2';
    const gameHistory = [{ beforeFen, fen, uci: 'g8h7', san: 'Kh7', color: 'b' }];
    const topLines = [{ firstMoveUci: 'b8b7', cp: 500, mate: null, pvUci: ['b8b7'] }];

    const seen = new Set();
    for (let i = 0; i < 16; i++) {
        const res = executeChipAction('THEIR_LAST_MOVE', {
            fen,
            beforeFen,
            playerColor: 'w',
            gameHistory,
            topLines,
            phraseSelector: ps
        });
        assert.doesNotMatch(
            res.text,
            /Look at what|had a clear purpose|changed the board concretely|Here is the idea behind/i,
            `Unexpected filler opener in THEIR_LAST_MOVE: ${res.text}`
        );
        assert.doesNotMatch(
            res.text,
            /\bKh7\b[^.!?]*[.!?]\s+Kh7\b/i,
            `Unexpected duplicate SAN stutter in THEIR_LAST_MOVE: ${res.text}`
        );
        assert.doesNotMatch(
            res.text,
            /out of check from your rook on b8 to h7/i,
            `Awkward check-evasion wording remained: ${res.text}`
        );
        assert.doesNotMatch(
            res.text,
            /\bBlack\b[^.!?;]*\bBlack's\b/i,
            `Reflexive Black ... Black's phrasing remained: ${res.text}`
        );
        assert.match(res.text, /\bKh7\b/i, `Expected move Kh7 in reply: ${res.text}`);
        assert.match(res.text, /rook on b8/i, `Expected checking piece rook on b8 in reply: ${res.text}`);
        seen.add(res.text);
    }
    assert.ok(seen.size >= 3, `Expected varied THEIR_LAST_MOVE phrasings across rotations, got ${seen.size}`);
});

test('knowledge pack contains zero empty throat-clearing opener sentences or canned meta-wrappers', () => {
    const pp = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/phrase-pack.json', import.meta.url), 'utf8'));
    const ap = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/archetype-paragraphs.json', import.meta.url), 'utf8'));
    const fillerRx = /^(?:Look at what (?:White's|Black's|your|their|\{oppSide\}'s) \S+ just did\.|(?:\{oppSide\}|White|Black)'s last move \S+ had a clear purpose\.|With \S+, (?:\{oppSide\}|White|Black) changed the board concretely\.|Here is (?:the idea behind|the concrete reason behind|why) [^.!?\n]+\.|(?:Look at|Watch) (?:how the board shifts|what changes on the board|what shifts on the board) after \S+\.|(?:What actually changes after \S+|Why(?: pick)? \S+)\?|(?:The point of \S+ is concrete|Trace the board one step ahead after \S+)\.)/i;
    const cannedWrapperRx = /(?:Look at the board's main feature|The board's main feature here is|Shelter report puts|Structural check shows this clearly|Follow a coherent thread|Orient your next sequence|On the target front|Pair that with this outpost note|Board-only candidate:|Board-only read|On a quick board-only|Quick check on \{san\}:|Compare the numbers directly:)/i;

    const offenders = [];
    for (const [k, arr] of Object.entries(pp.banks || {})) {
        for (const tmpl of arr) {
            const text = typeof tmpl === 'string' ? tmpl : tmpl?.text || '';
            if (fillerRx.test(text.trim()) || cannedWrapperRx.test(text)) offenders.push(`phrase-pack:${k}: ${text}`);
        }
    }
    for (const [k, val] of Object.entries(ap.buckets || {})) {
        const arr = Array.isArray(val) ? val : (val?.variants || []);
        for (const item of arr) {
            const text = typeof item === 'string' ? item : item?.text || '';
            if (fillerRx.test(text.trim()) || cannedWrapperRx.test(text)) offenders.push(`archetype:${k}: ${text}`);
        }
    }
    assert.deepEqual(offenders, [], `Found empty throat-clearing openers or canned meta-wrappers:\n${offenders.join('\n')}`);
});

test('MAIN_PLAN delivers varied direct/dry coaching without repetitive wrappers and covers dedicated theme buckets', async () => {
    await ensureKnowledgePackLoaded();
    const ap = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/archetype-paragraphs.json', import.meta.url), 'utf8'));
    const requiredThemeBuckets = [
        'MAIN_PLAN:REROUTE_PASSIVE_PIECE',
        'MAIN_PLAN:CENTRAL_SPACE_CONTROL',
        'MAIN_PLAN:CALM_MANEUVERING_BALANCE',
        'MAIN_PLAN:KINGSIDE_ATTACK_BUILDUP',
        'MAIN_PLAN:QUEENSIDE_MINORITY_PRESSURE',
        'MAIN_PLAN:BAD_BISHOP_IMPROVEMENT',
        'MAIN_PLAN:BISHOP_PAIR_OPEN_LINES',
        'MAIN_PLAN:OUTPOST_KNIGHT_ANCHOR',
        'MAIN_PLAN:SIMPLIFY_MATERIAL_LEAD',
        'MAIN_PLAN:COMPLICATE_MATERIAL_DEFICIT',
        'MAIN_PLAN:ENDGAME_KING_CENTRALIZATION',
        'MAIN_PLAN:PAWN_CHAIN_BASE_BREAK',
        'MAIN_PLAN:ISOLATED_PAWN_BLOCKADE',
        'MAIN_PLAN:SEVENTH_RANK_INVASION',
        'MAIN_PLAN:OPPOSITE_CASTLING_STORM',
        'MAIN_PLAN:ROOK_BEHIND_PASSED_PAWN'
    ];
    for (const key of requiredThemeBuckets) {
        const list = ap.buckets?.[key] || [];
        assert.ok(list.length >= 10, `Expected >= 10 variants in ${key}, got ${list.length}`);
    }

    const ps = new PhraseSelector();
    const samples = [
        { fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21', lines: [{ firstMoveUci: 'b4b5', cp: 90, mate: null, pvUci: ['b4b5'] }] },
        { fen: 'r1bq1rk1/pp3ppp/2ppnn2/4p3/4P3/2NBB3/PPP2PPP/R2Q1RK1 w - - 2 11', lines: [{ firstMoveUci: 'f1e1', cp: 30, mate: null, pvUci: ['f1e1'] }] },
        { fen: 'r1b1r1k1/1pq2pp1/4n2p/p3p3/P3B3/1PP2P2/4Q1PP/5RK1 w - - 1 20', lines: [{ firstMoveUci: 'f1d1', cp: 15, mate: null, pvUci: ['f1d1'] }] },
        { fen: 'rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3', lines: [{ firstMoveUci: 'b1c3', cp: 20, mate: null, pvUci: ['b1c3'] }] },
        { fen: 'r1bq1rk1/p4ppp/1ppp1n2/8/6P1/3QP3/PPB2P1P/R1B2RK1 w - - 0 13', lines: [{ firstMoveUci: 'g4g5', cp: 150, mate: null, pvUci: ['g4g5'] }] },
        { fen: 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16', lines: [{ firstMoveUci: 'h4g6', cp: 50, mate: null, pvUci: ['h4g6'] }] },
        { fen: '8/5k2/8/2P5/8/6K1/8/8 w - - 0 50', lines: [{ firstMoveUci: 'g3f4', cp: 450, mate: null, pvUci: ['g3f4'] }] },
        { fen: 'r2q1rk1/ppp2ppp/2n1bn2/3pp3/3PP3/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 8', lines: [{ firstMoveUci: 'd4e5', cp: 40, mate: null, pvUci: ['d4e5'] }] },
        { fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', lines: [{ firstMoveUci: 'd2d3', cp: 30, mate: null, pvUci: ['d2d3'] }] },
        { fen: '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 w - - 0 24', lines: [{ firstMoveUci: 'c1c8', cp: 0, mate: null, pvUci: ['c1c8'] }] },
        { fen: 'r1b2rk1/1p1nbppp/p2ppn2/q7/3NP3/2N1B3/PPPQBPPP/2KR3R w - - 2 11', lines: [{ firstMoveUci: 'g2g4', cp: 60, mate: null, pvUci: ['g2g4'] }] },
        { fen: '4r1k1/pp3ppp/2p5/8/3P4/2P2P2/PP3KPP/4R3 w - - 0 20', lines: [{ firstMoveUci: 'e1e8', cp: 0, mate: null, pvUci: ['e1e8'] }] }
    ];

    const replies = samples.map(s => executeChipAction('MAIN_PLAN', {
        fen: s.fen,
        playerColor: 'w',
        topLines: s.lines,
        phraseSelector: ps
    }).text);

    assert.equal(new Set(replies).size, samples.length, `Expected all ${samples.length} MAIN_PLAN replies to be unique:\n${replies.join('\n')}`);
    for (const r of replies) {
        assert.doesNotMatch(r, /[\u2014\u00b7]|Look at the board's main feature|The board's main feature here is/i, `Unexpected filler in MAIN_PLAN: ${r}`);
    }
    const startWithCount = replies.filter(r => /^Start with\b/i.test(r)).length;
    const theMainPlanCount = replies.filter(r => /^The main plan\b/i.test(r)).length;
    assert.ok(startWithCount < samples.length, `Expected varied concreteSteps lead-ins, got ${startWithCount}/${samples.length} "Start with"`);
    assert.ok(theMainPlanCount < samples.length, `Expected varied MAIN_PLAN openers, got ${theMainPlanCount}/${samples.length} "The main plan"`);
});

test('TARGETS_OUTPOSTS -> 6x WHY stays strictly on isolated edge pawn & outpost blockers (no random move jump)', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const fen = 'r1bq1rk1/pp3p1p/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 11';
    const topLines = [{ firstMoveUci: 'f3e5', cp: 90, mate: null, pvUci: ['f3e5', 'c6e5', 'd4e5'] }, { firstMoveUci: 'a2a3', cp: 40, mate: null, pvUci: ['a2a3'] }];

    const start = executeChipAction('TARGETS_OUTPOSTS', { fen, playerColor: 'w', topLines, phraseSelector: ps });
    assert.doesNotMatch(start.text, /isolated pawn on h7[^.]*blockade the square in front of it/i, `Edge pawn h7 should not suggest blockading ahead: ${start.text}`);

    let cur = start;
    const whys = [];
    for (let i = 0; i < 6; i++) {
        cur = executeChipAction('WHY', { fen, playerColor: 'w', topLines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(cur.text, /What happens if you ignore\s+\S+\s+and play\b|moves your knight/i, `TARGETS_OUTPOSTS WHY#${i + 1} drifted to an unrelated move: ${cur.text}`);
        whys.push(cur.text);
    }
    assert.equal(new Set(whys).size, 6, `All 6 TARGETS_OUTPOSTS WHY replies must be unique: ${JSON.stringify(whys)}`);
    assert.match(whys[0], /h7|isolated|adjacent|file/i, `WHY#1 must explain the isolated h7 target directly: ${whys[0]}`);
    assert.match(whys[5], /covers|unpack|not much more/i, `WHY#6 should close honestly when the target lens is exhausted: ${whys[5]}`);
});

test('non-move & special topics keep WHY strictly on topic across Minority Attack & calm boards', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
    const topLines = [
        { firstMoveUci: 'b4b5', cp: 90, mate: null, pvUci: ['b4b5', 'a6b5', 'a4b5'] },
        { firstMoveUci: 'c3e2', cp: 55, mate: null, pvUci: ['c3e2', 'h5h4'] }
    ];
    const hist = [
        { beforeFen: 'r2qrnk1/1p3p1p/p1p1b1n1/3p4/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 b - - 0 20', fen, uci: 'h7h5', san: 'h5', color: 'b' },
        { beforeFen: 'r2qrnk1/1p3p1p/p1p1b1n1/3p4/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - - 0 20', fen: 'r2qrnk1/1p3p1p/p1p1b1n1/3p4/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 b - - 0 20', uci: 'b2b4', san: 'b4', color: 'w' }
    ];

    for (const act of ['KING_SAFETY', 'PAWN_BREAKS', 'TRADES', 'WHO_IS_BETTER', 'ENDGAME_GUIDE', 'WORST_PIECE', 'THREATS', 'SECOND_OPTION', 'SHOW_LINE', 'MY_LAST_MOVE', 'THEIR_LAST_MOVE']) {
        const first = executeChipAction(act, { fen, playerColor: 'w', topLines, gameHistory: hist, phraseSelector: ps });
        const why1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines, gameHistory: hist, parentTurnRecord: first.turnRecord, phraseSelector: ps });
        const why2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines, gameHistory: hist, parentTurnRecord: why1.turnRecord, phraseSelector: ps });
        assert.notEqual(why1.text, why2.text, `${act} WHY#1 and WHY#2 must differ`);
        if (['KING_SAFETY', 'PAWN_BREAKS', 'TRADES', 'WHO_IS_BETTER', 'ENDGAME_GUIDE', 'THREATS'].includes(act)) {
            assert.doesNotMatch(why2.text, /What happens if you ignore\s+b5\s+and play\s+Ne2/i, `${act} WHY#2 drifted to unrelated b5 vs Ne2: ${why2.text}`);
        }
        if (act === 'SECOND_OPTION') {
            assert.doesNotMatch(why2.text, /why Ne2 has to come first/i, `SECOND_OPTION WHY#2 contradicted top move ranking: ${why2.text}`);
        }
        if (act === 'THEIR_LAST_MOVE') {
            assert.doesNotMatch(first.text, /firms up central control/i, `Wing pawn h5 must not claim central control: ${first.text}`);
        }
    }
});

test('hanging or losing moves never falsely claim to shut down mate threats (back-rank trap & check interposition)', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. Back-rank trap: undefended c-file moves (Rc2/Rc3/Rc5/Rc6/Rc7) hang the rook;
    // Bf1/h3/g3 drop Rc1 for free; Rxc8 genuinely parries via equal rook trade.
    // (Note: Rc4 is defended by Bd3 and Bc4 is defended by Rc1, so those are NOT hanging pieces.)
    const hangingParries = [
        ['c1c2', 'Rxc2'],
        ['c1c3', 'Rxc3'],
        ['c1c5', 'Rxc5'],
        ['c1c6', 'Rxc6'],
        ['c1c7', 'Rxc7']
    ];
    for (const [uci, expectedRecap] of hangingParries) {
        const causal = analyzeMoveCausality(BACK_RANK_FEN, uci, { playerColor: 'w' });
        assert.equal(causal.parriesMate, false, `${uci} must not set parriesMate when it hangs the moved piece`);
        assert.equal(causal.interposesRay, null, `${uci} must not set interposesRay when it hangs the moved piece`);
        const wi = executeChipAction('WHAT_IF_MOVE', { fen: BACK_RANK_FEN, playerColor: 'w', topLines: BACK_RANK_LINES, moveUci: uci, phraseSelector: ps });
        assert.doesNotMatch(wi.text, /shut(?:s|ting)? down|neutraliz/i, `WHAT_IF_MOVE(${uci}) falsely praised a blunder: ${wi.text}`);
        assert.match(wi.text, new RegExp(expectedRecap), `WHAT_IF_MOVE(${uci}) must name concrete recapture ${expectedRecap}: ${wi.text}`);
    }

    for (const uci of ['d3f1', 'h2h3', 'g2g3']) {
        const causal = analyzeMoveCausality(BACK_RANK_FEN, uci, { playerColor: 'w' });
        assert.equal(causal.parriesMate, false, `${uci} must not set parriesMate when it drops Rc1 for free`);
        const wi = executeChipAction('WHAT_IF_MOVE', { fen: BACK_RANK_FEN, playerColor: 'w', topLines: BACK_RANK_LINES, moveUci: uci, phraseSelector: ps });
        assert.doesNotMatch(wi.text, /shut(?:s|ting)? down|neutraliz/i, `WHAT_IF_MOVE(${uci}) falsely claimed to shut down the attack: ${wi.text}`);
    }

    const rxc8 = analyzeMoveCausality(BACK_RANK_FEN, 'c1c8', { playerColor: 'w' });
    assert.equal(rxc8.parriesMate, true, 'Rxc8 must still be recognized as a genuine mate-threat parry');
    assert.equal(rxc8.parryKind, 'captured_attacker');

    // 2. Suicidal check-evasion interposition: What if Qe2? must warn about Rxe2 hanging the queen.
    const checkFen = '4r1k1/5ppp/8/8/8/8/3Q1PPP/4K3 w - - 0 1';
    const checkLines = [{ firstMoveUci: 'e1d1', cp: -100, mate: null, pvUci: ['e1d1'] }];
    const wiQe2 = executeChipAction('WHAT_IF_MOVE', { fen: checkFen, playerColor: 'w', topLines: checkLines, moveUci: 'd2e2', phraseSelector: ps });
    assert.match(wiQe2.text, /Rxe2/, `WHAT_IF_MOVE(Qe2) must warn about Rxe2: ${wiQe2.text}`);
    assert.match(wiQe2.text, /queen|open to|hangs|drops|blunder|costs|avoid/i, `WHAT_IF_MOVE(Qe2) must flag hanging the queen: ${wiQe2.text}`);
});

test('WHAT_IF_MOVE -> WHY explains WHY the named reply works (overloaded mate, pinned defender, pileup) and what happens next', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. User-reported Back-rank trap: What if Rd1? -> Qxd3 -> Why? -> Why?
    const wiRd1 = executeChipAction('WHAT_IF_MOVE', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        moveUci: 'c1d1',
        moveEvalOracle: { playedCp: -190, refutUci: 'd8d3', refutPvUci: ['d8d3', 'h2h3'] },
        phraseSelector: ps
    });
    assert.match(wiRd1.text, /Qxd3/, `Turn 0 must name Qxd3: ${wiRd1.text}`);
    assert.doesNotMatch(wiRd1.text, /pawns is on the line/i, `Turn 0 grammar bug remained: ${wiRd1.text}`);
    assert.doesNotMatch(wiRd1.text, /shrinks your rook's reach/i, `Tactical blunder should not cite rook mobility nitpick: ${wiRd1.text}`);

    const why1 = executeChipAction('WHY', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        parentTurnRecord: wiRd1.turnRecord,
        phraseSelector: ps
    });
    assert.match(why1.text, /Qxd3/, `WHY#1 must stay locked onto Qxd3: ${why1.text}`);
    assert.doesNotMatch(why1.text, /\bBxd3\b/, `WHY#1 must NOT switch from Qxd3 to Bxd3: ${why1.text}`);
    assert.match(why1.text, /overloaded/i, `WHY#1 must explain Rd1 is overloaded: ${why1.text}`);
    assert.match(why1.text, /Rc1\+/, `WHY#1 must name the Rc1+ back-rank mate after Rxd3: ${why1.text}`);
    assert.match(why1.text, /decline|skip/i, `WHY#1 must explain declining the recapture: ${why1.text}`);

    const why2 = executeChipAction('WHY', {
        fen: BACK_RANK_FEN,
        playerColor: 'w',
        topLines: BACK_RANK_LINES,
        parentTurnRecord: why1.turnRecord,
        phraseSelector: ps
    });
    assert.notEqual(why2.text, why1.text, 'WHY#2 must differ from WHY#1');
    assert.doesNotMatch(why2.text, /ignore\s+Rxc8\s+and\s+play/i, `WHY#2 must not spoil Rxc8: ${why2.text}`);
    assert.match(why2.text, /Qxd3|Rxd3|h3/i, `WHY#2 must explore what happens next after Qxd3: ${why2.text}`);

    // 2. Pinned geometric defender: Black rook e8 pins White bishop e2 to Ke1 (no g2 pawn to recapture); Black rook f8 takes f3!
    const rookPinFen = '4rrk1/6pp/8/8/8/5P2/4B2P/4K3 b - - 0 1';
    const rpReply = analyzeMoveCausality(rookPinFen, 'f8f3', { playerColor: 'w' });
    const rpFollow = analyzeReplyFollowup(rookPinFen, rpReply, { playerColor: 'w' });
    assert.equal(rpFollow.ok, true);
    assert.equal(rpFollow.kind, 'PINNED_DEFENDER', `Expected PINNED_DEFENDER when Be2 is pinned to Ke1: ${JSON.stringify(rpFollow)}`);
    assert.match(rpFollow.whyReplyWorks, /pinned/i);

    // 3. Attacker-count pileup: White pawn on d4 defended by Nf3, attacked by Nc6 and Qb6 -> Black plays Nxd4.
    const cleanPileupFen = 'r5k1/5ppp/1qn5/8/3P4/5N2/5PPP/R5K1 b - - 0 1';
    const pReply = analyzeMoveCausality(cleanPileupFen, 'c6d4', { playerColor: 'w' });
    const pFollow = analyzeReplyFollowup(cleanPileupFen, pReply, { playerColor: 'w' });
    assert.equal(pFollow.ok, true);
    assert.ok(['PILEUP_WIN', 'OVERLOADED_MATE', 'OVERLOADED_TACTIC'].includes(pFollow.kind), `Expected pileup/overloaded verdict on Nxd4: ${JSON.stringify(pFollow)}`);
});

test('WHAT_IF_MOVE on inaccurate piece trade (Nxg6 hxg6) never calls a capture passive and explains positional recapture consequences', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const fen = 'r2qk2r/pp1nbppp/2p1p1b1/3p4/3P3N/2P1PQ2/PP1NBPPP/R4RK1 w kq - 2 12';
    const topLines = [{ firstMoveUci: 'f1e1', cp: 110, mate: null, pvUci: ['f1e1'] }];

    const wi = executeChipAction('WHAT_IF_MOVE', {
        fen,
        playerColor: 'w',
        topLines,
        moveUci: 'h4g6',
        moveEvalOracle: { playedCp: 20, refutUci: 'h7g6', refutPvUci: ['h7g6', 'f1e1', 'a7a5'] },
        phraseSelector: ps
    });
    assert.doesNotMatch(wi.text, /too passive/i, `Capture Nxg6 must never be called passive: ${wi.text}`);
    assert.match(wi.text, /h-file.*rook on h8/i, `Expected h-file opening for Rh8 in WHAT_IF Nxg6: ${wi.text}`);

    const why1 = executeChipAction('WHY', {
        fen,
        playerColor: 'w',
        topLines,
        parentTurnRecord: wi.turnRecord,
        phraseSelector: ps
    });
    assert.match(why1.text, /h-file.*rook on h8/i, `Expected h-file opening for Rh8 in WHY#1: ${why1.text}`);
    assert.doesNotMatch(why1.text, /recaptures on g6 to complete the trade/i, `WHY#1 must explain positional consequence, not tautology: ${why1.text}`);
});

test('WHAT_IF_MOVE -> WHY -> WHY generalized coaching invariants (PV reply, even recapture, material win, mate, castling, threat echo, losing tone)', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. Top-line WHAT_IF_MOVE uses matchLine.pvUci[1]
    {
        const fen = '4k3/ppp2ppp/8/8/8/5N2/PPP2PPP/4K3 w - - 0 25';
        const lines = [{ uci: 'b2b4', firstMoveUci: 'b2b4', cp: 520, mate: null, pvUci: ['b2b4', 'e8f8', 'a2a4'] }];
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: 'b2b4', phraseSelector: ps });
        assert.equal(wi.turnRecord.whatIfContext?.refutCausal?.uci, 'e8f8', `Expected SF PV reply e8f8, got ${wi.turnRecord.whatIfContext?.refutCausal?.uci}`);
    }

    // 2. Equal capture with higher-value defender (Bxg6 Nxg6 with Qc2 eyeing g6) -> EVEN_RECAPTURE (never PILEUP_WIN +3)
    {
        const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
        const cand = analyzeMoveCausality(fen, 'd3g6', { playerColor: 'w' });
        const reply = analyzeMoveCausality(cand.fenAfter, 'f8g6', { playerColor: 'w' });
        const follow = analyzeReplyFollowup(cand.fenAfter, reply, { playerColor: 'w', candCausal: cand });
        assert.equal(follow.kind, 'EVEN_RECAPTURE', `Expected EVEN_RECAPTURE on Bxg6 Nxg6, got ${follow.kind}`);
        assert.doesNotMatch(follow.whyReplyWorks, /ahead by roughly 3/i);
    }

    // 3. Lower-value piece winning higher-value piece on another square -> MATERIAL_WIN_CAPTURE (never EQUAL_EXCHANGE)
    {
        // White Q on d1 (defended by Ke1), Black N on c3 (after White plays a2a3).
        const mWinFen = '4k3/8/8/8/8/2n5/P7/3QK3 w - - 0 20';
        const cM = analyzeMoveCausality(mWinFen, 'a2a3', { playerColor: 'w' });
        const rM = analyzeMoveCausality(cM.fenAfter, 'c3d1', { playerColor: 'w' });
        const fM = analyzeReplyFollowup(cM.fenAfter, rM, { playerColor: 'w', candCausal: cM });
        assert.equal(fM.kind, 'MATERIAL_WIN_CAPTURE', `Expected MATERIAL_WIN_CAPTURE on Nxd1, got ${fM.kind}`);
        assert.doesNotMatch(fM.whyReplyWorks, /trades cleanly/i);
    }

    // 4. Checkmate WHAT_IF_MOVE -> WHY#1 explains mate, WHY#2 never prints "93.0 pawns"
    {
        const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30';
        const lines = [
            { uci: 'e1e8', firstMoveUci: 'e1e8', cp: 9990, mate: 1, pvUci: ['e1e8'] },
            { uci: 'h2h3', firstMoveUci: 'h2h3', cp: 691, mate: null, pvUci: ['h2h3', 'h7h6'] }
        ];
        const wiMate = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: 'e1e8', moveEvalOracle: { playedCp: 10000, playedMate: 1, refutUci: '' }, phraseSelector: ps });
        const w1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wiMate.turnRecord, phraseSelector: ps });
        const w2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
        assert.match(w1.text, /checkmate|zero legal escape/i, `Mate WHY#1 must explain checkmate: ${w1.text}`);
        assert.doesNotMatch(w1.text, /no immediate tactical punishment/i);
        assert.doesNotMatch(w2.text, /\d+\.\d+\s*pawns/i, `Mate WHY#2 must never leak pawn sentinel: ${w2.text}`);

        // Missed forced mate (h3 instead of Re8#)
        const wiMiss = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: 'h2h3', phraseSelector: ps });
        assert.match(wiMiss.text, /passes up a forced checkmate/i, wiMiss.text);
        assert.doesNotMatch(wiMiss.text, /runs into tactics costing a forced checkmate/i, wiMiss.text);
        const wm1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wiMiss.turnRecord, phraseSelector: ps });
        const wm2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wm1.turnRecord, phraseSelector: ps });
        assert.match(wm1.text, /misses a forced checkmate/i, wm1.text);
        assert.doesNotMatch(wm2.text, /trying to contest|the engine's/i, wm2.text);
    }

    // 5. Losing-position WHAT_IF:BEST never says "keeps you firmly on top"
    {
        const wiLosing = executeChipAction('WHAT_IF_MOVE', {
            fen: BACK_RANK_FEN,
            playerColor: 'w',
            topLines: [{ uci: 'c1c8', firstMoveUci: 'c1c8', cp: -426, mate: null, pvUci: ['c1c8', 'f5c8', 'h2h3'] }],
            moveUci: 'c1c8',
            phraseSelector: ps
        });
        const wl1 = executeChipAction('WHY', { fen: BACK_RANK_FEN, playerColor: 'w', topLines: [{ uci: 'c1c8', firstMoveUci: 'c1c8', cp: -426, mate: null, pvUci: ['c1c8', 'f5c8', 'h2h3'] }], parentTurnRecord: wiLosing.turnRecord, phraseSelector: ps });
        const wl2 = executeChipAction('WHY', { fen: BACK_RANK_FEN, playerColor: 'w', topLines: [{ uci: 'c1c8', firstMoveUci: 'c1c8', cp: -426, mate: null, pvUci: ['c1c8', 'f5c8', 'h2h3'] }], parentTurnRecord: wl1.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(wl2.text, /firmly on top/i, `Losing BEST WHY#2 must not claim firmly on top: ${wl2.text}`);
        assert.match(wl2.text, /resistance|difficult/i, wl2.text);
    }

    // 6. Castling O-O never flags blocking Rh1 or shrinking king reach
    {
        const fen = 'r3k2r/ppp2ppp/2n5/3q4/8/2N5/PPP2PPP/4K2R w Kkq - 0 18';
        const cOO = analyzeMoveCausality(fen, 'e1g1', { playerColor: 'w' });
        const dOO = diagnoseCandidateMove(fen, cOO, null, { playerColor: 'w' });
        assert.equal(dOO.mobilityDrop, 0, 'Castling must not report king mobility drop');
        assert.equal(dOO.blockedOwnPieces.some(p => p.sq === 'h1'), false, 'Castling must not report blocking Rh1');
    }

    // 7. CREATES_THREAT (e4 Nf6) has zero duplicate threat echo in WHY#1
    {
        const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        const lines = [{ uci: 'e2e4', firstMoveUci: 'e2e4', cp: 35, mate: null, pvUci: ['e2e4', 'g8f6', 'e4e5'] }];
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: 'e2e4', phraseSelector: ps });
        const w1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
        const w2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(w1.text, /Next,\s+(?:White|Black)\s+also\s+threatens/i, `Duplicate threat echo in e4 Nf6 WHY#1: ${w1.text}`);
        assert.doesNotMatch(w2.text, /the engine's|trying to contest/i, w2.text);
    }

    // 8. INACCURACY never prints "while brings out" grammar defect
    {
        const fen = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
        const lines = [
            { uci: 'd7d5', firstMoveUci: 'd7d5', cp: -20, mate: null, pvUci: ['d7d5', 'c2c4'] },
            { uci: 'c7c6', firstMoveUci: 'c7c6', cp: -100, mate: null, pvUci: ['c7c6', 'e2e4'] }
        ];
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'b', topLines: lines, moveUci: 'c7c6', phraseSelector: ps });
        const w1 = executeChipAction('WHY', { fen, playerColor: 'b', topLines: lines, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(w1.text, /\bwhile (?:brings|clears|pushes|gains|moves)\b/i, w1.text);
    }
});

test('Positional storytelling & edge-case fixes: no stays playable, move-order detour, book-434 ROYAL_FORK_CHECK, book-672 multi-recap overload, Bxg6 dedup', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. "stays playable" never appears across quiet SOUND / CLOSE_ALT / INACCURACY positions
    const quietProbes = [
        {
            name: 'losing-down-rook g3',
            fen: '4k3/ppp2ppp/8/8/8/5N2/PPP2PPP/4K3 w - - 0 25',
            lines: [
                { uci: 'b2b4', firstMoveUci: 'b2b4', cp: 520, mate: null, pvUci: ['b2b4', 'e8f8', 'a2a4'] },
                { uci: 'g2g3', firstMoveUci: 'g2g3', cp: 472, mate: null, pvUci: ['g2g3', 'e8f8', 'b2b4', 'a7a6'] },
                { uci: 'c2c4', firstMoveUci: 'c2c4', cp: 495, mate: null, pvUci: ['c2c4', 'e8f8', 'b2b4'] }
            ],
            uci: 'g2g3',
            bestSan: 'b4'
        },
        {
            name: 'minority-attack Ne2',
            fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21',
            lines: [
                { uci: 'b4b5', firstMoveUci: 'b4b5', cp: 75, mate: null, pvUci: ['b4b5', 'a6b5', 'a4b5'] },
                { uci: 'c3e2', firstMoveUci: 'c3e2', cp: 56, mate: null, pvUci: ['c3e2', 'd8g5'] }
            ],
            uci: 'c3e2',
            bestSan: 'b5'
        },
        {
            name: 'italian d3',
            fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
            lines: [
                { uci: 'd2d3', firstMoveUci: 'd2d3', cp: 30, mate: null, pvUci: ['d2d3', 'f8c5'] },
                { uci: 'b1c3', firstMoveUci: 'b1c3', cp: 15, mate: null, pvUci: ['b1c3', 'f6e4'] }
            ],
            uci: 'b1c3',
            bestSan: 'd3'
        }
    ];
    for (const qp of quietProbes) {
        const wi = executeChipAction('WHAT_IF_MOVE', { fen: qp.fen, playerColor: 'w', topLines: qp.lines, moveUci: qp.uci, phraseSelector: ps });
        const w1 = executeChipAction('WHY', { fen: qp.fen, playerColor: 'w', topLines: qp.lines, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
        const w2 = executeChipAction('WHY', { fen: qp.fen, playerColor: 'w', topLines: qp.lines, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
        const bestRx = new RegExp(`\\b${qp.bestSan}\\b`);
        assert.doesNotMatch(wi.text, /stays playable/i, `${qp.name} t0: ${wi.text}`);
        assert.doesNotMatch(w1.text, /stays playable/i, `${qp.name} w1: ${w1.text}`);
        assert.doesNotMatch(wi.text, bestRx, `${qp.name} t0 spoiled ${qp.bestSan}: ${wi.text}`);
        assert.doesNotMatch(w1.text, bestRx, `${qp.name} w1 spoiled ${qp.bestSan}: ${w1.text}`);
        assert.doesNotMatch(w1.text, /repositions (?:White's|Black's) king to/i, `${qp.name} w1 robotic king phrasing: ${w1.text}`);
        if (qp.name === 'losing-down-rook g3') {
            assert.equal(wi.turnRecord.whatIfContext?.posNarrative?.contrastAxis, 'MOVE_ORDER_DETOUR', `Expected MOVE_ORDER_DETOUR for g3->Kf8->b4 vs b4, got ${wi.turnRecord.whatIfContext?.posNarrative?.contrastAxis}`);
            assert.match(w2.text, /b4/, `Expected WHY#2 to discuss b4 move order: ${w2.text}`);
            assert.doesNotMatch(wi.text, /bishop from f1/i, `g3 must NOT hallucinate missing bishop on f1: ${wi.text}`);
        }
    }

    // 2. book-434 (Nc2 -> Qxd1+): king recaptures Qxd1+, NOT a ROYAL_FORK_CHECK!
    {
        const b434 = 'r1bqk2r/ppn1bppp/2p5/4P3/3N4/1P6/PB3PPP/RN1QK2R b KQkq - 0 11';
        const cAfter = analyzeMoveCausality(b434, 'c6c5', { playerColor: 'b' });
        const nc2 = analyzeMoveCausality(cAfter.fenAfter, 'd4c2', { playerColor: 'w' });
        const th434 = evaluateImmediateThreats(nc2.fenAfter, 'w');
        assert.equal(th434.threats.some(t => t.kind === 'ROYAL_FORK_CHECK' && t.san === 'Qxd1+'), false, `Qxd1+ must NOT trigger ROYAL_FORK_CHECK when Qxd1+ can be captured`);
    }

    // 3. book-672 (e5 -> Nxe5): safe recapture Nxe5 exists even though Bxe5 allows Bxg4!
    {
        const b672 = 'r2qk2r/ppbn1ppp/2p1pn2/2Pp4/3P2b1/P1N1PN2/1P2BPPP/R1BQK2R w KQkq - 1 9';
        const afterB4 = analyzeMoveCausality(b672, 'b2b4', { playerColor: 'w' });
        const e5 = analyzeMoveCausality(afterB4.fenAfter, 'e6e5', { playerColor: 'b' });
        const nxe5 = analyzeMoveCausality(e5.fenAfter, 'f3e5', { playerColor: 'b' });
        const f672 = analyzeReplyFollowup(e5.fenAfter, nxe5, { playerColor: 'b', candCausal: e5 });
        assert.notEqual(f672.kind, 'OVERLOADED_TACTIC', `e5 Nxe5 has safe recapture Nxe5; must not report OVERLOADED_TACTIC: ${JSON.stringify(f672)}`);
        assert.equal(f672.recapSan, 'Nxe5', `Expected safe recapture Nxe5, got ${f672.recapSan}`);

        const lines672 = [{ uci: 'e6e5', firstMoveUci: 'e6e5', cp: -43, mate: null, pvUci: ['e6e5', 'f3e5', 'g4e2'] }];
        const wi = executeChipAction('WHAT_IF_MOVE', { fen: afterB4.fenAfter, playerColor: 'b', topLines: lines672, moveUci: 'e6e5', phraseSelector: ps });
        const w1 = executeChipAction('WHY', { fen: afterB4.fenAfter, playerColor: 'b', topLines: lines672, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
        const w2 = executeChipAction('WHY', { fen: afterB4.fenAfter, playerColor: 'b', topLines: lines672, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
        assert.doesNotMatch(w1.text, /overloaded/i, `BEST move e5 WHY#1 must not claim overload: ${w1.text}`);
        assert.doesNotMatch(w2.text, /why e5 fails/i, `BEST move e5 WHY#2 must never contradict verdict: ${w2.text}`);
    }

    // 4. Bxg6 -> Nxg6 inaccuracy has no duplicate tension-release sentence echo
    {
        const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
        const lines = [
            { uci: 'b4b5', firstMoveUci: 'b4b5', cp: 75, mate: null, pvUci: ['b4b5', 'a6b5'] },
            { uci: 'd3g6', firstMoveUci: 'd3g6', cp: -16, mate: null, pvUci: ['d3g6', 'f8g6', 'b4b5'] }
        ];
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: 'd3g6', phraseSelector: ps });
        assert.doesNotMatch(wi.text, /releases tension too early/i, `Bxg6 must not echo duplicate tension release clause: ${wi.text}`);
    }
});

test('BOARD_GEOMETRY (t3): rookless awareness, pawn diagonal control, capture trade skip, variety, and spoiler safety', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();

    // 1. losing-down-rook (rookless board): g3, c4, c3
    {
        const fen = '4k3/ppp2ppp/8/8/8/5N2/PPP2PPP/4K3 w - - 0 25';
        const lines = [
            { uci: 'b2b4', firstMoveUci: 'b2b4', cp: 520, mate: null, pvUci: ['b2b4', 'e8f8', 'a2a4'] },
            { uci: 'c2c4', firstMoveUci: 'c2c4', cp: 495, mate: null, pvUci: ['c2c4', 'e8f8', 'b2b4'] },
            { uci: 'g2g3', firstMoveUci: 'g2g3', cp: 472, mate: null, pvUci: ['g2g3', 'e8f8', 'b2b4', 'a7a6'] },
            { uci: 'c2c3', firstMoveUci: 'c2c3', cp: 465, mate: null, pvUci: ['c2c3', 'e8f8', 'b2b4'] }
        ];
        const expectedControls = [
            { uci: 'g2g3', sqs: ['f4', 'h4'] },
            { uci: 'c2c4', sqs: ['b5', 'd5'] },
            { uci: 'c2c3', sqs: ['b4', 'd4'] }
        ];
        const t3Texts = [];
        for (const item of expectedControls) {
            const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: item.uci, phraseSelector: ps });
            const w1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
            const w2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
            const w3 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w2.turnRecord, phraseSelector: ps });
            assert.equal(w3.turnRecord.explainedTiers.at(-1), 'BOARD_GEOMETRY');
            assert.doesNotMatch(w3.text, /\b(?:limits|slows|quiet)\s+rooks?\b/i, `Rookless board must not mention rooks: ${w3.text}`);
            for (const sq of item.sqs) {
                assert.match(w3.text, new RegExp(`\\b${sq}\\b`), `Expected ${item.uci} WHY#3 to name controlled square ${sq}: ${w3.text}`);
            }
            assert.doesNotMatch(w3.text, /[\u2014\u2013\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/, w3.text);
            t3Texts.push(w3.text);
        }
        assert.equal(new Set(t3Texts).size, 3, `Expected 3 distinct WHY#3 texts on g3/c4/c3, got: ${JSON.stringify(t3Texts)}`);
    }

    // 2. minority-attack (Ne2, Qc1, Bxg6): no repeated closed b-file boilerplate & skip Bxg6 mobility shrink
    {
        const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21';
        const lines = [
            { uci: 'b4b5', firstMoveUci: 'b4b5', cp: 75, mate: null, pvUci: ['b4b5', 'a6b5', 'a4b5'] },
            { uci: 'c3e2', firstMoveUci: 'c3e2', cp: 56, mate: null, pvUci: ['c3e2', 'd8g5'] },
            { uci: 'c2c1', firstMoveUci: 'c2c1', cp: 45, mate: null, pvUci: ['c2c1', 'h5h4'] },
            { uci: 'd3g6', firstMoveUci: 'd3g6', cp: -16, mate: null, pvUci: ['d3g6', 'f8g6', 'b4b5'] }
        ];
        const t3Map = {};
        for (const uci of ['c3e2', 'c2c1', 'd3g6']) {
            const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: lines, moveUci: uci, phraseSelector: ps });
            const w1 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: wi.turnRecord, phraseSelector: ps });
            const w2 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w1.turnRecord, phraseSelector: ps });
            const w3 = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: w2.turnRecord, phraseSelector: ps });
            assert.equal(w3.turnRecord.explainedTiers.at(-1), 'BOARD_GEOMETRY');
            assert.doesNotMatch(w3.text, /The b-file holds pawns from both sides/i, `Old hardcoded b-file boilerplate leaked for ${uci}: ${w3.text}`);
            assert.doesNotMatch(w3.text, /[\u2014\u2013\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/, w3.text);
            t3Map[uci] = w3.text;
        }
        assert.equal(new Set(Object.values(t3Map)).size, 3, `Expected distinct WHY#3 for Ne2/Qc1/Bxg6: ${JSON.stringify(t3Map)}`);
        assert.doesNotMatch(t3Map.d3g6, /(?:from|drops|shrinks|trades)\s+7\b|\bto\s+6\b|\b6\s+on\s+g6\b/i, `Bxg6 must skip bogus mobility shrink before Nxg6: ${t3Map.d3g6}`);
    }

    // 3. HINT -> WHY#1..4 stays spoiler-free on BACK_RANK_FEN and BB5_FEN
    for (const [label, fen, lines, secretRx] of [
        ['BACK_RANK_FEN', BACK_RANK_FEN, BACK_RANK_LINES, /\bRxc8\b|\bc8\b/i],
        ['BB5_FEN', BB5_FEN, BB5_LINES, /\bBb5\b|\bb5\b/i]
    ]) {
        let cur = executeChipAction('HINT', { fen, playerColor: 'w', topLines: lines, phraseSelector: ps });
        for (let step = 1; step <= 4; step++) {
            cur = executeChipAction('WHY', { fen, playerColor: 'w', topLines: lines, parentTurnRecord: cur.turnRecord, phraseSelector: ps });
            assert.doesNotMatch(cur.text, secretRx, `${label} HINT -> WHY#${step} leaked destination/move: ${cur.text}`);
            assert.doesNotMatch(cur.text, /[\u2014\u2013\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/, cur.text);
        }
    }
});

test('WHAT_IF_MOVE catastrophic blunders, unnatural openers removal, and WHY#1/#2 severity calibration', async () => {
    await ensureKnowledgePackLoaded();
    const ps = new PhraseSelector();
    const badOpenerRx = /On a second look|looks natural|natural reply is|drops material right away \(your queen\)|\binstead\b|[\u2014\u2013\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/i;

    // 1. User-reported Qxc6 blunder BOTH with engine eval and without engine eval
    const qxc6Fen = 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16';
    const qxc6LinesWithEval = [
        { uci: 'h4g6', firstMoveUci: 'h4g6', cp: 80, mate: null, pvUci: ['h4g6', 'h7g6'] },
        { uci: 'f3c6', firstMoveUci: 'f3c6', cp: -850, mate: null, pvUci: ['f3c6', 'b7c6'] }
    ];
    for (const [label, topLines] of [['with engine eval', qxc6LinesWithEval], ['without engine eval', []]]) {
        const wi = executeChipAction('WHAT_IF_MOVE', { fen: qxc6Fen, playerColor: 'w', topLines, moveUci: 'f3c6', phraseSelector: new PhraseSelector() });
        const w1 = executeChipAction('WHY', { fen: qxc6Fen, playerColor: 'w', topLines, parentTurnRecord: wi.turnRecord, phraseSelector: new PhraseSelector() });
        const w2 = executeChipAction('WHY', { fen: qxc6Fen, playerColor: 'w', topLines, parentTurnRecord: w1.turnRecord, phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /Qxc6/, `Qxc6 (${label}) t0: ${wi.text}`);
        assert.match(wi.text, /bxc6/, `Qxc6 (${label}) t0 must name bxc6: ${wi.text}`);
        assert.match(wi.text, /queen/i, `Qxc6 (${label}) t0 must name queen: ${wi.text}`);
        assert.match(wi.text, /pawn/i, `Qxc6 (${label}) t0 must name pawn: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `Qxc6 (${label}) t0 bad phrasing: ${wi.text}`);
        assert.doesNotMatch(w1.text, /keeps the initiative|without enough compensation/i, `Qxc6 (${label}) w1 soft phrasing: ${w1.text}`);
        assert.match(w1.text, /completely winning|with nothing to show for it/i, `Qxc6 (${label}) w1 severity: ${w1.text}`);
        assert.match(w2.text, /completely winning/i, `Qxc6 (${label}) w2 severity: ${w2.text}`);
        assert.doesNotMatch(w2.text, /cleanly ahead/i, `Qxc6 (${label}) w2 meek phrasing: ${w2.text}`);
    }

    // 2. QUEEN_FREE: moving queen onto empty square controlled by pawn b7
    {
        const fen = '4k3/ppp2ppp/8/8/8/3Q4/PPP2PPP/4K3 w - - 0 20';
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: [], moveUci: 'd3a6', phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /Qa6.*queen|queen.*Qa6/i, `QUEEN_FREE t0: ${wi.text}`);
        assert.match(wi.text, /bxa6/, `QUEEN_FREE t0 must name bxa6: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `QUEEN_FREE t0 bad phrasing: ${wi.text}`);
    }

    // 3. QUEEN_LEFT_HANGING: ignoring attacked queen on e4
    {
        const fen = '4k3/ppp2ppp/8/3p4/4Q3/8/PPP2PPP/4K3 w - - 0 20';
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: [], moveUci: 'a2a3', phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /queen.*e4|e4.*queen/i, `QUEEN_LEFT_HANGING t0: ${wi.text}`);
        assert.match(wi.text, /dxe4/, `QUEEN_LEFT_HANGING t0 must name dxe4: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `QUEEN_LEFT_HANGING t0 bad phrasing: ${wi.text}`);
    }

    // 4. ROOK_SELF: throwing rook onto square defended by pawn c7
    {
        const fen = '4k3/ppp2ppp/8/8/8/8/PPP2PPP/3R2K1 w - - 0 20';
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: [], moveUci: 'd1d6', phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /rook/i, `ROOK_SELF t0: ${wi.text}`);
        assert.match(wi.text, /cxd6/, `ROOK_SELF t0 must name cxd6: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `ROOK_SELF t0 bad phrasing: ${wi.text}`);
    }

    // 5. MINOR_SELF: throwing knight onto pawn-defended square e5
    {
        const fen = '4k3/ppp3pp/3p1p2/4p3/8/5N2/PPP2PPP/4K3 w - - 0 20';
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: [], moveUci: 'f3e5', phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /knight/i, `MINOR_SELF t0: ${wi.text}`);
        assert.match(wi.text, /dxe5|fxe5/, `MINOR_SELF t0 must name recapture: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `MINOR_SELF t0 bad phrasing: ${wi.text}`);
    }

    // 6. WALKS_INTO_MATE: leaving back rank open to Rc1#
    {
        const fen = '2r3k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30';
        const wi = executeChipAction('WHAT_IF_MOVE', { fen, playerColor: 'w', topLines: [], moveUci: 'a1a7', phraseSelector: new PhraseSelector() });
        assert.match(wi.text, /Ra7/, `WALKS_INTO_MATE t0: ${wi.text}`);
        assert.match(wi.text, /Rc1#/, `WALKS_INTO_MATE t0 must name Rc1#: ${wi.text}`);
        assert.match(wi.text, /mate|mated/i, `WALKS_INTO_MATE t0 must say mate: ${wi.text}`);
        assert.doesNotMatch(wi.text, badOpenerRx, `WALKS_INTO_MATE t0 bad phrasing: ${wi.text}`);
    }

    // 7. Genuine engine sacrifice (isBest + trueHang) must NEVER route to WHAT_IF_BLUNDER:*
    {
        const sacLines = [{ uci: 'f3c6', firstMoveUci: 'f3c6', cp: 350, mate: null, pvUci: ['f3c6', 'b7c6'] }];
        const wiSac = executeChipAction('WHAT_IF_MOVE', { fen: qxc6Fen, playerColor: 'w', topLines: sacLines, moveUci: 'f3c6', phraseSelector: ps });
        assert.equal(wiSac.turnRecord.whatIfContext?.isEngineSacrifice, true, 'Expected isEngineSacrifice=true when top engine move hangs queen');
        assert.equal(wiSac.turnRecord.whatIfContext?.verdict, 'WHAT_IF:SOUND');
        assert.doesNotMatch(wiSac.text, /Hard no|Hard pass|throws your queen away|Do not play/i, `Engine sacrifice must not get blunder reaction: ${wiSac.text}`);
    }

    // 8. Global compiled archetype-paragraphs.json hygiene check
    const pack = JSON.parse(fs.readFileSync('app/assets/engines/pena-v2/knowledge-pack/archetype-paragraphs.json', 'utf8'));
    for (const [bKey, list] of Object.entries(pack.buckets || {})) {
        for (const item of list) {
            const txt = typeof item === 'string' ? item : item.text;
            assert.doesNotMatch(txt, /On a second look/i, `Found banned "On a second look" in ${bKey}: ${txt}`);
            assert.doesNotMatch(txt, /worth \{lossLabel\}/i, `Found "worth {lossLabel}" in ${bKey}: ${txt}`);
            if (bKey.startsWith('WHAT_IF:BLUNDER')) {
                assert.doesNotMatch(txt, /looks natural/i, `Found "looks natural" in ${bKey}: ${txt}`);
            }
            if (bKey.startsWith('WHAT_IF:BLUNDER_HANG')) {
                assert.doesNotMatch(txt, /\(\{lossLabel\}\)/, `Found parenthetical ({lossLabel}) in ${bKey}: ${txt}`);
            }
        }
    }
});

test('Naturalness & anti-filler pass across all buttons, WHY#1..2, THEIR_LAST_MOVE, and compiled packs', async () => {
    await ensureKnowledgePackLoaded();
    const bannedRx = /cleanest response|keeps things healthier|do its job cleanly|nearby units|around cutoff king|matches how the pawns and pieces sit right now|That evaluation adds material together with activity and structure|ranked lowest|you keep control with/i;

    const positions = [
        {
            name: 'Italian Move 5',
            fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5',
            beforeFen: 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 4',
            lm: { uci: 'f8c5', san: 'Bc5', color: 'b' },
            me: 'w',
            lines: [
                { uci: 'c2c3', firstMoveUci: 'c2c3', cp: 25, mate: null, pvUci: ['c2c3', 'd7d6', 'e1g1'] },
                { uci: 'e1g1', firstMoveUci: 'e1g1', cp: 15, mate: null, pvUci: ['e1g1', 'd7d6', 'c2c3'] }
            ]
        },
        {
            name: 'Carlsbad Minority Attack',
            fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21',
            beforeFen: 'r2qrnk1/1p3p1p/p1p1b1n1/3p4/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 b - - 0 20',
            lm: { uci: 'h7h5', san: 'h5', color: 'b' },
            me: 'w',
            lines: [
                { uci: 'b4b5', firstMoveUci: 'b4b5', cp: 75, mate: null, pvUci: ['b4b5', 'a6b5', 'a4b5'] },
                { uci: 'c3e2', firstMoveUci: 'c3e2', cp: 56, mate: null, pvUci: ['c3e2', 'd8g5'] }
            ]
        },
        {
            name: 'Back-Rank Tactical',
            fen: BACK_RANK_FEN,
            beforeFen: '3q2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 b - - 0 23',
            lm: null,
            me: 'w',
            lines: BACK_RANK_LINES
        },
        {
            name: 'KID Locked Chain',
            fen: 'r1bq1rk1/ppp1n1bp/3p2p1/3Ppp2/2P1P3/2N2NP1/PP2BP1P/R1BQ1RK1 b - - 0 10',
            beforeFen: 'r1bq1rk1/ppp1n1bp/3p2p1/3Ppp2/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 10',
            lm: { uci: 'g2g3', san: 'g3', color: 'w' },
            me: 'b',
            lines: [
                { uci: 'f5f4', firstMoveUci: 'f5f4', cp: 10, mate: null, pvUci: ['f5f4', 'b2b4', 'h7h6'] },
                { uci: 'h7h6', firstMoveUci: 'h7h6', cp: -15, mate: null, pvUci: ['h7h6', 'b2b4'] }
            ]
        },
        {
            name: 'User Qxc6 Position',
            fen: 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16',
            beforeFen: 'r3k2r/pp1qbp1p/1n2p1b1/2p2p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 b kq - 0 15',
            lm: null,
            me: 'w',
            lines: [
                { uci: 'h4g6', firstMoveUci: 'h4g6', cp: 90, mate: null, pvUci: ['h4g6', 'h7g6', 'f1e1'] },
                { uci: 'f1e1', firstMoveUci: 'f1e1', cp: 75, mate: null, pvUci: ['f1e1', 'b6d5'] }
            ]
        },
        {
            name: 'Rook Endgame',
            fen: '6k1/5ppp/8/2P5/8/5PK1/6PP/r4R2 w - - 0 38',
            beforeFen: 'r5k1/5ppp/8/2P5/8/5PK1/6PP/5R2 b - - 0 37',
            lm: { uci: 'a8a1', san: 'Ra1', color: 'b' },
            me: 'w',
            lines: [
                { uci: 'f1a1', firstMoveUci: 'f1a1', cp: 420, mate: null, pvUci: ['f1a1', 'g8f8', 'a1a8'] },
                { uci: 'c5c6', firstMoveUci: 'c5c6', cp: 380, mate: null, pvUci: ['c5c6', 'a1a7'] }
            ]
        }
    ];

    const buttons = ['BEST_MOVE', 'HINT', 'MAIN_PLAN', 'THREATS', 'WORST_PIECE', 'PAWN_BREAKS', 'TRADES', 'KING_SAFETY', 'TARGETS_OUTPOSTS', 'WHO_IS_BETTER', 'ENDGAME_GUIDE'];
    for (const pos of positions) {
        const ps = new PhraseSelector();
        const gameHistory = pos.lm ? [{ beforeFen: pos.beforeFen, fen: pos.fen, uci: pos.lm.uci, san: pos.lm.san, color: pos.lm.color }] : [];
        for (const act of [...buttons, ...(pos.lm ? ['THEIR_LAST_MOVE'] : [])]) {
            const res = executeChipAction(act, { fen: pos.fen, playerColor: pos.me, topLines: pos.lines, gameHistory, phraseSelector: ps });
            assert.doesNotMatch(res.text, bannedRx, `${pos.name} [${act}] filler leaked: ${res.text}`);
            assert.doesNotMatch(res.text, /[\u2014\u2013\u00b7]|undefined|NaN|\{[a-zA-Z]+\}/, `${pos.name} [${act}] bad char: ${res.text}`);
            const w1 = executeChipAction('WHY', { fen: pos.fen, playerColor: pos.me, topLines: pos.lines, parentTurnRecord: res.turnRecord, gameHistory, phraseSelector: ps });
            const w2 = executeChipAction('WHY', { fen: pos.fen, playerColor: pos.me, topLines: pos.lines, parentTurnRecord: w1.turnRecord, gameHistory, phraseSelector: ps });
            assert.doesNotMatch(w1.text, bannedRx, `${pos.name} [${act} -> WHY#1] filler leaked: ${w1.text}`);
            assert.doesNotMatch(w2.text, bannedRx, `${pos.name} [${act} -> WHY#2] filler leaked: ${w2.text}`);

            if (pos.name === 'Back-Rank Tactical' && act === 'BEST_MOVE') {
                assert.doesNotMatch(res.text, /for pin pressure/i, `Rxc8 must not route to PIN: ${res.text}`);
            }
            if (pos.name === 'Back-Rank Tactical' && act === 'WORST_PIECE') {
                assert.doesNotMatch(w1.text, /sits out of play|only reaches 7/i, `Healthy Bd3 (7 safe sq) must not say out of play: ${w1.text}`);
            }
            if ((pos.name === 'Italian Move 5' || pos.name === 'Carlsbad Minority Attack' || pos.name === 'User Qxc6 Position' || pos.name === 'Rook Endgame') && act === 'WORST_PIECE') {
                assert.doesNotMatch(w1.text, /\bdiagonal\b/i, `${pos.name} rook WORST_PIECE WHY#1 must not mention diagonals: ${w1.text}`);
            }
            if (pos.name === 'Italian Move 5' && act === 'MAIN_PLAN') {
                assert.doesNotMatch(w1.text, /\bC50\b/, `Italian Move 5 MAIN_PLAN WHY#1 must not leak ECO code C50: ${w1.text}`);
            }
            if (pos.name === 'Carlsbad Minority Attack' && act === 'MAIN_PLAN') {
                assert.match(w1.text, /pawn|file/i, `Carlsbad MAIN_PLAN WHY#1 should surface WHY_DEEP_1 structural reasoning: ${w1.text}`);
            }
            if (pos.name === 'User Qxc6 Position' && act === 'TRADES') {
                assert.doesNotMatch(res.text, /since it trades off Black's bishop on g6/i, `Nxg6 TRADES tautology leaked: ${res.text}`);
            }
        }
    }

    // Global JSON pack audit across all 3 compiled knowledge packs
    const packFiles = [
        'app/assets/engines/pena-v2/knowledge-pack/archetype-paragraphs.json',
        'app/assets/engines/pena-v2/knowledge-pack/phrase-pack.json',
        'app/assets/engines/pena-v2/knowledge-pack/situation-knowledge.json'
    ];
    const globalBannedRx = /cleanest response|nearby units|keeps things healthier|do its job cleanly|around cutoff king/i;
    for (const pf of packFiles) {
        const raw = fs.readFileSync(pf, 'utf8');
        assert.doesNotMatch(raw, globalBannedRx, `Banned filler remained inside ${pf}`);
    }
});

test('CONCEPT_DEMOS and CHESS_GLOSSARY contain zero em/en dashes, middle dots, ellipses, double hyphens, or AI filler tells', () => {
    const bannedPunctRx = /[\u2014\u2013\u00b7\u2026]|--/;
    const bannedFillerRx = /\b(?:cleanly|cleanest|unleash(?:ed|es)?|textbook|simultaneously|crucial)\b/i;

    for (const demo of CONCEPT_DEMOS) {
        for (const [field, val] of [['title', demo.title], ['summary', demo.summary]]) {
            if (!val) continue;
            assert.doesNotMatch(val, bannedPunctRx, `Demo ${demo.id}.${field} has forbidden punctuation: ${val}`);
            assert.doesNotMatch(val, bannedFillerRx, `Demo ${demo.id}.${field} has banned filler: ${val}`);
        }
        for (const [i, step] of (demo.steps || []).entries()) {
            for (const [field, val] of [['spokenText', step.spokenText], ['caption', step.caption], ['label', step.label]]) {
                if (!val) continue;
                assert.doesNotMatch(val, bannedPunctRx, `Demo ${demo.id}.steps[${i}].${field} has forbidden punctuation: ${val}`);
                assert.doesNotMatch(val, bannedFillerRx, `Demo ${demo.id}.steps[${i}].${field} has banned filler: ${val}`);
            }
        }
    }

    for (const entry of CHESS_GLOSSARY) {
        for (const [field, val] of [['title', entry.title], ['explanation', entry.explanation], ['questionLabel', entry.questionLabel]]) {
            if (!val) continue;
            assert.doesNotMatch(val, bannedPunctRx, `Glossary ${entry.id}.${field} has forbidden punctuation: ${val}`);
            assert.doesNotMatch(val, bannedFillerRx, `Glossary ${entry.id}.${field} has banned filler: ${val}`);
        }
    }
});

test('SAN-vs-prose redundancy guards cover castling, promotions, checks, king moves, development, and reflexive possessives', async () => {
    await ensureKnowledgePackLoaded();
    const sel = new PhraseSelector();
    const checkClean = (label, text) => {
        assert.doesNotMatch(text, /\bO-O(?:-O)?[^.!?;]{0,55}\bcastl(?:es?|ing)\b/i, `[${label}] castling double: ${text}`);
        assert.doesNotMatch(text, /\bit\s+castles\b/i, `[${label}] "it castles": ${text}`);
        assert.doesNotMatch(text, /\bcastle\s+O-O(?:-O)?\b/i, `[${label}] "castle O-O": ${text}`);
        assert.doesNotMatch(text, /(?<!')\b(White|Black)\b(?!'s)[^.!?;]{0,100}\b\1's\b/, `[${label}] reflexive side possessive: ${text}`);
        assert.doesNotMatch(text, /\b(O-O(?:-O)?[+#]?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\.\s+\1\s+/, `[${label}] consecutive SAN repeat: ${text}`);
        assert.doesNotMatch(text, /\b([KQRBN]?[a-h]?[1-8]?x?([a-h][1-8])(?:=[QRBN])?[+#]?)\s+(?:(?:it|that|this|which)\s+)?(?:moves?|steps?|shifts?|repositions?|reroutes?|develops?|brings out|activates?|lifts?|pushes?|marches?|interposes?|plants?|anchors?|centralizes?|fianchettoes?|captures?|wins?|trades? off|takes?|eliminates?|delivers checkmate|checks?|claims|stakes|gains|promotes?)\b[^.!?;]{0,45}\b(?:to|on|onto|from)\s+\2\b/i, `[${label}] target square echo: ${text}`);
    };

    const cases = [
        {
            name: 'Sicilian O-O-O reply',
            fen: 'r3kbnr/pppqpppp/2np4/8/3PP3/2N2N2/PPP2PPP/R1BQK2R w KQkq - 2 6',
            lines: [{ firstMoveUci: 'f1e2', cp: 45, mate: null, pvUci: ['f1e2', 'e8c8', 'e1g1'] }]
        },
        {
            name: 'Italian O-O vs O-O',
            fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
            lines: [
                { firstMoveUci: 'e1g1', cp: 30, mate: null, pvUci: ['e1g1', 'e8g8', 'c2c3'] },
                { firstMoveUci: 'd2d3', cp: 20, mate: null, pvUci: ['d2d3', 'd7d6', 'c2c3'] }
            ]
        },
        {
            name: 'Promo d8=Q',
            fen: '8/3P2k1/8/8/8/8/6K1/8 w - - 0 50',
            lines: [
                { firstMoveUci: 'd7d8q', cp: 900, mate: null, pvUci: ['d7d8q', 'g7f7', 'd8d6'] },
                { firstMoveUci: 'g2f3', cp: 700, mate: null, pvUci: ['g2f3', 'g7f7'] }
            ]
        },
        {
            name: 'Bb5+ check',
            fen: 'rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3',
            lines: [
                { firstMoveUci: 'f1b5', cp: 35, mate: null, pvUci: ['f1b5', 'c7c6', 'b5a4'] },
                { firstMoveUci: 'd2d4', cp: 30, mate: null, pvUci: ['d2d4', 'e5d4', 'f3d4'] }
            ]
        },
        {
            name: 'Opening Nc6 dev',
            fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
            lines: [
                { firstMoveUci: 'b8c6', cp: 30, mate: null, pvUci: ['b8c6', 'g1f3', 'e7e5'] },
                { firstMoveUci: 'e7e5', cp: 20, mate: null, pvUci: ['e7e5', 'g1f3', 'b8c6'] }
            ]
        }
    ];

    for (const c of cases) {
        const playerColor = c.fen.split(' ')[1];
        for (const actionId of ['BEST_MOVE', 'SECOND_OPTION', 'SHOW_LINE', 'MAIN_PLAN', 'THREATS', 'WORST_PIECE']) {
            const res = executeChipAction(actionId, { fen: c.fen, playerColor, topLines: c.lines, phraseSelector: sel, elo: 1400 });
            checkClean(`${c.name}:${actionId}`, res.text);
            if (res.turnRecord) {
                const w1 = executeChipAction('WHY', { fen: c.fen, playerColor, topLines: c.lines, phraseSelector: sel, elo: 1400, parentTurnRecord: res.turnRecord, whyDepth: 1 });
                checkClean(`${c.name}:${actionId}->WHY1`, w1.text);
            }
        }
    }

    // Check WORST_PIECE castling advice directly
    const wpCastle = executeChipAction('WORST_PIECE', {
        fen: '4k3/8/8/8/8/8/5PPP/4K2R w K - 0 1',
        playerColor: 'w',
        topLines: [{ firstMoveUci: 'e1g1', cp: 500, mate: null, pvUci: ['e1g1'] }],
        phraseSelector: sel,
        elo: 1400
    });
    checkClean('WORST_PIECE:castleReady', wpCastle.text);
    assert.doesNotMatch(wpCastle.text, /Castle with O-O|castle \(O-O\)/i, wpCastle.text);
});

test('knowledge packs contain zero "rushing tactics", "solid", or vague "keeps things" filler and every bank/bucket has at least 4 variants', () => {
    const ap = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/archetype-paragraphs.json', import.meta.url), 'utf8'));
    const pp = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/phrase-pack.json', import.meta.url), 'utf8'));
    const bp = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/book-principles.json', import.meta.url), 'utf8'));
    const op = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/opening-plans.json', import.meta.url), 'utf8'));
    const sk = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/situation-knowledge.json', import.meta.url), 'utf8'));

    assert.doesNotMatch(JSON.stringify(ap), /rushing tactics/i, 'archetype-paragraphs.json still contains "rushing tactics"');
    assert.doesNotMatch(JSON.stringify(pp), /rushing tactics/i, 'phrase-pack.json still contains "rushing tactics"');
    const solidOrVagueRx = /\bsolid(?:ly)?\b|keeps?\s+things\s+(?:solid|protected|safe|steady|together|tidy|boring|unglamorous|coordinated)/i;
    for (const [name, pack] of [['archetype-paragraphs.json', ap], ['phrase-pack.json', pp], ['book-principles.json', bp], ['opening-plans.json', op], ['situation-knowledge.json', sk]]) {
        assert.doesNotMatch(JSON.stringify(pack), solidOrVagueRx, `${name} still contains "solid" or vague "keeps things" filler`);
    }

    const lowAp = Object.entries(ap.buckets || ap).filter(([, arr]) => Array.isArray(arr) && arr.length < 4).map(([k, arr]) => `${k}:${arr.length}`);
    const lowPp = Object.entries(pp.banks || pp).filter(([, arr]) => Array.isArray(arr) && arr.length < 4).map(([k, arr]) => `${k}:${arr.length}`);
    assert.deepEqual(lowAp, [], `archetype-paragraphs buckets < 4 variants: ${lowAp.join(', ')}`);
    assert.deepEqual(lowPp, [], `phrase-pack banks < 4 variants: ${lowPp.join(', ')}`);
});

test('all 13 PenaCoach tool presets produce clean, spoiler-free, non-redundant coaching across all buttons and WHAT_IF -> WHY chains', async () => {
    await ensureKnowledgePackLoaded();
    const presets = [
        { id: 'back-rank', fen: '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 w - - 0 24', lines: [
            { firstMoveUci: 'c1c8', cp: 0, mate: null, pvUci: ['c1c8', 'd8c8', 'd3f5', 'c8f5'] },
            { firstMoveUci: 'd3f1', cp: -15, mate: null, pvUci: ['d3f1', 'c8c1', 'g2g3'] }
        ]},
        { id: 'removing-defender', fen: 'r1bq1rk1/p4ppp/1ppp1n2/8/6P1/3QP3/PPB2P1P/R1B2RK1 w - - 0 13', lines: [
            { firstMoveUci: 'g4g5', cp: 260, mate: null, pvUci: ['g4g5', 'g7g6', 'g5f6'] },
            { firstMoveUci: 'b2b3', cp: 90, mate: null, pvUci: ['b2b3', 'c8a6', 'c1b2'] }
        ]},
        { id: 'tall-pawn', fen: 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16', lines: [
            { firstMoveUci: 'h4g6', cp: 80, mate: null, pvUci: ['h4g6', 'h7g6', 'a1e1'] },
            { firstMoveUci: 'f1e1', cp: 45, mate: null, pvUci: ['f1e1', 'e8c8', 'a2a4'] }
        ]},
        { id: 'minority-attack', fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21', lines: [
            { firstMoveUci: 'b4b5', cp: 70, mate: null, pvUci: ['b4b5', 'a6b5', 'a4b5'] },
            { firstMoveUci: 'd2b3', cp: 35, mate: null, pvUci: ['d2b3', 'e6d7', 'b3c5'] }
        ]},
        { id: 'greek-gift', fen: 'r4rk1/pp2bppp/2n5/q2p4/3P4/3B1N2/PPQ2PPP/R3R1K1 w - - 0 16', lines: [
            { firstMoveUci: 'd3h7', cp: 220, mate: null, pvUci: ['d3h7', 'g8h8', 'f3g5'] },
            { firstMoveUci: 'a2a3', cp: 85, mate: null, pvUci: ['a2a3', 'f8e8', 'b2b4'] }
        ]},
        { id: 'opposite-castling', fen: 'r1b2rk1/1p1nbppp/p2ppn2/q7/3NP3/2N1B3/PPPQBPPP/2KR3R w - - 2 11', lines: [
            { firstMoveUci: 'g2g4', cp: 65, mate: null, pvUci: ['g2g4', 'b7b5', 'g4g5'] },
            { firstMoveUci: 'f2f3', cp: 40, mate: null, pvUci: ['f2f3', 'b7b5', 'g2g4'] }
        ]},
        { id: 'kid-attack', fen: 'r1bq1rk1/pp1n2b1/2pp1npp/3Pp3/2P1Pp2/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 13', lines: [
            { firstMoveUci: 'g6g5', cp: 40, mate: null, pvUci: ['g6g5', 'b2b4', 'g5g4'] },
            { firstMoveUci: 'f8f7', cp: 15, mate: null, pvUci: ['f8f7', 'b2b4', 'g7f8'] }
        ]},
        { id: 'anti-iqp', fen: 'r1bq1rk1/pp2bppp/2n2n2/8/3P4/2NB1N2/PP3PPP/R1BQ1RK1 b - - 0 10', lines: [
            { firstMoveUci: 'c8g4', cp: 20, mate: null, pvUci: ['c8g4', 'c1e3', 'f8e8'] },
            { firstMoveUci: 'c6b4', cp: 10, mate: null, pvUci: ['c6b4', 'd3b1', 'b7b6'] }
        ]},
        { id: 'good-knight', fen: '4r1k1/1p1b1ppp/p1p1p3/3p4/3N4/1P2P3/P4PPP/2R3K1 w - - 0 25', lines: [
            { firstMoveUci: 'f2f4', cp: 140, mate: null, pvUci: ['f2f4', 'g8f8', 'g1f2'] },
            { firstMoveUci: 'b3b4', cp: 120, mate: null, pvUci: ['b3b4', 'e6e5', 'd4b3'] }
        ]},
        { id: 'rook-endgame', fen: '2r3k1/pp1R1ppp/4p3/8/8/4P3/PP3PPP/6K1 w - - 0 28', lines: [
            { firstMoveUci: 'g2g3', cp: 140, mate: null, pvUci: ['g2g3', 'g8f8', 'd7b7'] },
            { firstMoveUci: 'd7b7', cp: -9999, mate: -2, pvUci: ['d7b7', 'c8c1', 'd7d1'] }
        ]},
        { id: 'pawn-endgame', fen: '8/5k2/8/2P5/8/6K1/8/8 w - - 0 50', lines: [
            { firstMoveUci: 'g3f4', cp: 450, mate: null, pvUci: ['g3f4', 'f7e6', 'f4e4'] },
            { firstMoveUci: 'c5c6', cp: 420, mate: null, pvUci: ['c5c6', 'f7e7', 'g3f4'] }
        ]},
        { id: 'start', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', lines: [
            { firstMoveUci: 'e2e4', cp: 25, mate: null, pvUci: ['e2e4', 'e7e5', 'g1f3'] },
            { firstMoveUci: 'd2d4', cp: 20, mate: null, pvUci: ['d2d4', 'd7d5', 'c2c4'] }
        ]}
    ];

    const checkText = (tag, text, isHint = false, bestSan = '') => {
        assert.ok(text && text.trim().length >= 20, `[${tag}] too short: ${text}`);
        assert.doesNotMatch(text, /[\u2014\u2013\u00b7]/, `[${tag}] forbidden dash/middledot: ${text}`);
        assert.doesNotMatch(text, /\{[a-zA-Z0-9_]+\}/, `[${tag}] template leak: ${text}`);
        assert.doesNotMatch(text, /\b(?:undefined|null|NaN)\b/, `[${tag}] null leak: ${text}`);
        assert.doesNotMatch(text, /rushing tactics|cleanest response|nearby units|keeps things healthier|do its job cleanly|around cutoff king/i, `[${tag}] banned filler: ${text}`);
        assert.doesNotMatch(text, /,\s+From there,\s+/, `[${tag}] double transition lead: ${text}`);
        assert.doesNotMatch(text, /\bHere \(level\),/i, `[${tag}] awkward parenthetical: ${text}`);
        assert.doesNotMatch(text, /Bg4 pressures White's knight on f3[^.]*pins White's knight on f3/i, `[${tag}] Bg4 pin double mention: ${text}`);
        const refl = text.match(/(?<!')\b(White|Black)\b(?!'s)[^.!?;]{0,90}\b\1's\b/);
        if (refl && !new RegExp(`\\b${refl[1] === 'White' ? 'Black' : 'White'}\\b`).test(refl[0])) {
            assert.fail(`[${tag}] reflexive side possessive: ${refl[0]}`);
        }
        if (isHint && bestSan) {
            assert.doesNotMatch(text, new RegExp(`\\b${bestSan.replace(/[+#=]/g, '\\$&')}\\b`), `[${tag}] HINT leaked ${bestSan}: ${text}`);
        }
    };

    const actions = ['HINT', 'DEEPER_CLUE', 'BEST_MOVE', 'SHOW_MOVE', 'SECOND_OPTION', 'SHOW_LINE', 'MAIN_PLAN', 'THREATS', 'WORST_PIECE', 'PAWN_BREAKS', 'TRADES', 'KING_SAFETY', 'TARGETS_OUTPOSTS', 'WHO_IS_BETTER', 'ENDGAME_GUIDE'];
    for (const pr of presets) {
        const b = new Chess(pr.fen);
        const me = b.turn();
        const sel = new PhraseSelector();
        const bestMv = b.move({ from: pr.lines[0].firstMoveUci.slice(0, 2), to: pr.lines[0].firstMoveUci.slice(2, 4), promotion: pr.lines[0].firstMoveUci[4] });
        const bestSan = bestMv?.san || '';
        b.undo();
        const base = { fen: pr.fen, playerColor: me, topLines: pr.lines, phraseSelector: sel, elo: 1400 };
        for (const act of actions) {
            const r = executeChipAction(act, base);
            checkText(`${pr.id}:${act}`, r.text, act === 'HINT' || act === 'DEEPER_CLUE', bestSan);
            if (pr.id === 'pawn-endgame' && act === 'MAIN_PLAN') {
                assert.doesNotMatch(r.text, /piece play/i, `[pawn-endgame:MAIN_PLAN] mentioned pieces in K+P endgame: ${r.text}`);
            }
            if (r.turnRecord) {
                let prev = r.turnRecord;
                for (let d = 1; d <= 3; d++) {
                    const w = executeChipAction('WHY', { ...base, parentTurnRecord: prev, whyDepth: d });
                    checkText(`${pr.id}:${act}->WHY${d}`, w.text, act === 'HINT' || act === 'DEEPER_CLUE', bestSan);
                    prev = w.turnRecord || prev;
                }
            }
        }
        const wiUci = pr.lines[1].firstMoveUci;
        const wi = executeChipAction('WHAT_IF_MOVE', { ...base, moveUci: wiUci, candidateMoveEval: pr.lines[1].cp });
        checkText(`${pr.id}:WHAT_IF(${wiUci})`, wi.text);
        if (wi.turnRecord) {
            const w1 = executeChipAction('WHY', { ...base, parentTurnRecord: wi.turnRecord, whyDepth: 1 });
            checkText(`${pr.id}:WHAT_IF(${wiUci})->WHY1`, w1.text);
            const w2 = executeChipAction('WHY', { ...base, parentTurnRecord: w1.turnRecord || wi.turnRecord, whyDepth: 2 });
            checkText(`${pr.id}:WHAT_IF(${wiUci})->WHY2`, w2.text);
        }
    }

    // Opera Game PGN preset debrief sanity check
    const operaPgn = '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#';
    const parsed = extractInlinePgnEntries(operaPgn);
    assert.equal(parsed.entries.length, 33);
    const arc = new GameArcTracker({ playerColor: 'w' });
    for (const e of parsed.entries) arc.recordPly(e);
    const debrief = arc.buildGameDebrief('w', { result: 'win' });
    assert.ok(debrief.reviewSlides.length >= 2, 'Expected Opera Game review slides');
    for (const s of debrief.reviewSlides) {
        checkText('opera-game:GAME_REVIEW', s.spokenText);
    }
});

test('Direct-answer WHO_IS_BETTER and coherent deep WHY chains across bands and endgames', async () => {
    await ensureKnowledgePackLoaded();

    // 1. Every WHO_IS_BETTER rotation directly answers who is better in sentence 1
    //    and never pairs a non-equal evaluation with "balanced pawn structure" or "for White" echoes.
    const eqFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const blFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4';
    const bands = [
        { name: 'WINNING', fen: eqFen, turn: 'w', cp: 450, uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'], expect: /White/i },
        { name: 'CLEAR_EDGE', fen: eqFen, turn: 'w', cp: 200, uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'], expect: /White/i },
        { name: 'SLIGHT_EDGE', fen: eqFen, turn: 'w', cp: 70, uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'], expect: /White/i },
        { name: 'EQUAL', fen: eqFen, turn: 'w', cp: 5, uci: 'c1g5', pv: ['c1g5', 'h7h6', 'g5h4'], expect: /neither|equal|level|both/i },
        { name: 'SLIGHT_DOWN', fen: blFen, turn: 'b', cp: -70, uci: 'd7d6', pv: ['d7d6', 'c2c3', 'e8g8'], expect: /White/i },
        { name: 'CLEAR_DOWN', fen: blFen, turn: 'b', cp: -200, uci: 'd7d6', pv: ['d7d6', 'c2c3', 'e8g8'], expect: /White/i },
        { name: 'LOST', fen: blFen, turn: 'b', cp: -450, uci: 'd7d6', pv: ['d7d6', 'c2c3', 'e8g8'], expect: /White/i }
    ];
    for (const b of bands) {
        const ps = new PhraseSelector();
        for (let i = 0; i < 8; i++) {
            const r = executeChipAction('WHO_IS_BETTER', {
                fen: b.fen,
                playerColor: b.turn,
                topLines: [{ firstMoveUci: b.uci, cp: b.cp, mate: null, pvUci: b.pv }],
                phraseSelector: ps
            });
            const s1 = (r.text || '').split(/(?<=[.!?])\s+/)[0] || '';
            assert.match(s1, b.expect, `[WHO_IS_BETTER ${b.name} #${i}] sentence 1 missing owner: ${s1}`);
            assert.doesNotMatch(r.text, /(White|Black).*\bfor \1\b/i, `[WHO_IS_BETTER ${b.name} #${i}] duplicated side: ${r.text}`);
            if (b.name !== 'EQUAL') {
                assert.doesNotMatch(r.text, /balanced pawn structure/i, `[WHO_IS_BETTER ${b.name} #${i}] non-equal edge blamed balanced pawn structure: ${r.text}`);
            }
            assert.doesNotMatch(r.text, /[\u2014\u2013\u00b7]/);
        }
    }

    // 2. Eval-divergent K+P endgame: WHO_IS_BETTER -> WHY#1 -> WHY#2 must not claim
    //    the raw pawn deficit drives White's advantage or advise trading pieces.
    const kpFen = '8/5pk1/4p1p1/3pP3/3P2P1/5K2/8/8 w - - 0 40';
    const kpLines = [{ firstMoveUci: 'f3f4', cp: 140, mate: null, pvUci: ['f3f4', 'g7f8', 'g4g5'] }];
    const kpPs = new PhraseSelector();
    let kpCur = executeChipAction('WHO_IS_BETTER', { fen: kpFen, playerColor: 'w', topLines: kpLines, phraseSelector: kpPs });
    kpCur = executeChipAction('WHY', { fen: kpFen, playerColor: 'w', topLines: kpLines, phraseSelector: kpPs, parentTurnRecord: kpCur.turnRecord });
    assert.doesNotMatch(kpCur.text, /leans on Black's 1-point lead/i, `[K+P WHO_IS_BETTER->WHY1] ${kpCur.text}`);
    assert.match(kpCur.text, /White.*ahead|centralization/i, `[K+P WHO_IS_BETTER->WHY1] ${kpCur.text}`);
    kpCur = executeChipAction('WHY', { fen: kpFen, playerColor: 'w', topLines: kpLines, phraseSelector: kpPs, parentTurnRecord: kpCur.turnRecord });
    assert.doesNotMatch(kpCur.text, /trade down/i, `[K+P WHO_IS_BETTER->WHY2] ${kpCur.text}`);

    // 3. Equal-material / attacking OCB middlegame: TRADES -> WHY#1 -> WHY#2 must never
    //    contradict a keep-queens/keep-pieces directive or claim a material lead when tied.
    const ocbFen = 'r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2NB1N2/PP3PPP/R1BQ1RK1 w - - 0 11';
    const ocbLines = [{ firstMoveUci: 'c1f4', cp: 220, mate: null, pvUci: ['c1f4', 'e7d6', 'f4d6'] }];
    const trPs = new PhraseSelector();
    const tr0 = executeChipAction('TRADES', { fen: ocbFen, playerColor: 'w', topLines: ocbLines, phraseSelector: trPs });
    const tr1 = executeChipAction('WHY', { fen: ocbFen, playerColor: 'w', topLines: ocbLines, phraseSelector: trPs, parentTurnRecord: tr0.turnRecord });
    const tr2 = executeChipAction('WHY', { fen: ocbFen, playerColor: 'w', topLines: ocbLines, phraseSelector: trPs, parentTurnRecord: tr1.turnRecord });
    assert.match(tr1.text, /Keeping queens|Keeping pieces/i, `[OCB TRADES->WHY1] ${tr1.text}`);
    assert.doesNotMatch(tr1.text, /cuts out Black's tactical tricks/i, `[OCB TRADES->WHY1] ${tr1.text}`);
    assert.doesNotMatch(tr2.text, /keeping too many active enemy pieces/i, `[OCB TRADES->WHY2] ${tr2.text}`);

    // 4. KING_SAFETY -> WHY#1 -> WHY#2 must be board-specific on castled-safe and K+P positions.
    for (const cfg of [
        { name: 'castled-safe', fen: eqFen, turn: 'w', lines: [{ firstMoveUci: 'c1g5', cp: 70, mate: null, pvUci: ['c1g5', 'h7h6', 'g5h4'] }] },
        { name: 'kp-endgame', fen: kpFen, turn: 'w', lines: kpLines }
    ]) {
        const ksPs = new PhraseSelector();
        const ks0 = executeChipAction('KING_SAFETY', { fen: cfg.fen, playerColor: cfg.turn, topLines: cfg.lines, phraseSelector: ksPs });
        const ks1 = executeChipAction('WHY', { fen: cfg.fen, playerColor: cfg.turn, topLines: cfg.lines, phraseSelector: ksPs, parentTurnRecord: ks0.turnRecord });
        const ks2 = executeChipAction('WHY', { fen: cfg.fen, playerColor: cfg.turn, topLines: cfg.lines, phraseSelector: ksPs, parentTurnRecord: ks1.turnRecord });
        assert.doesNotMatch(ks1.text, /King safety comes from three concrete checks/i, `[${cfg.name} KS->WHY1] ${ks1.text}`);
        assert.doesNotMatch(ks2.text, /before you get shelter in place/i, `[${cfg.name} KS->WHY2] ${ks2.text}`);
    }

    // 5. Black losing with higher legal-move mobility: WHO_IS_BETTER -> WHY#1 must not claim
    //    Black's mobility explains why White is winning.
    const blPs = new PhraseSelector();
    const bl0 = executeChipAction('WHO_IS_BETTER', {
        fen: blFen,
        playerColor: 'b',
        topLines: [{ firstMoveUci: 'd7d6', cp: -180, mate: null, pvUci: ['d7d6', 'c2c3', 'e8g8'] }],
        phraseSelector: blPs
    });
    const bl1 = executeChipAction('WHY', {
        fen: blFen,
        playerColor: 'b',
        topLines: [{ firstMoveUci: 'd7d6', cp: -180, mate: null, pvUci: ['d7d6', 'c2c3', 'e8g8'] }],
        phraseSelector: blPs,
        parentTurnRecord: bl0.turnRecord
    });
    assert.match(bl1.text, /leave White better/i, `[BLACK -180 WHO_IS_BETTER->WHY1] ${bl1.text}`);
});
