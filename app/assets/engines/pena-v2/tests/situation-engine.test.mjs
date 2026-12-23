import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureKnowledgePackLoaded, lookupSituationParagraph, getSituationForests } from '../knowledge-loader.js';
import { executeChipAction } from '../chip-engine.js';
import { mirrorFenColors } from '../board-analysis.js';
import {
    SITUATION_IDS,
    extractSituationFeatures128,
    analyzeChessSituations,
    analyzeQuietMoveDelta
} from '../situation-analyzer.js';
import { evalForest } from '../situation-forest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_DIR = path.resolve(__dirname, '../knowledge-pack');

test('situation-forest.bin loads cleanly and runs < 1.0 ms/board across all 4 forests', async () => {
    await ensureKnowledgePackLoaded();
    const forests = getSituationForests();
    assert.ok(forests, 'Expected situation-forest.bin to be loaded');
    const fen = 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - - 0 21';
    const x128 = extractSituationFeatures128(fen, 'w');
    const x131 = new Float32Array(131);
    x131.set(x128, 0);
    x131[129] = 1;

    const t0 = performance.now();
    for (let i = 0; i < 50; i++) {
        const sr = evalForest(forests.situationForest, x128, { trackAttribution: true });
        const tr = evalForest(forests.tradeForest, x128);
        const mr = evalForest(forests.misconceptionForest, x131);
        assert.equal(sr.scores.length, SITUATION_IDS.length);
        assert.equal(tr.scores.length, 9);
        assert.equal(mr.scores.length, 16);
    }
    const avgMs = (performance.now() - t0) / 50;
    assert.ok(avgMs < 1.0, `Expected forest inference < 1.0 ms/board, got ${avgMs.toFixed(3)} ms`);
});

test('situation-knowledge.json has zero duplicates, zero dashes/middledots, zero fortune-cookie tails, and all 33 situations + pairs', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(PACK_DIR, 'situation-knowledge.json'), 'utf8'));
    assert.equal(raw.situationCount, 33);
    assert.ok(raw.pairCount >= 15, `Expected >= 15 compound situation pairs, got ${raw.pairCount}`);
    const seen = new Set();
    const bannedTails = [
        /Keep pawn tension flexible/i,
        /Weigh prophylaxis against initiative/i,
        /Check whether a piece trade helps or hurts/i
    ];
    for (const sitId of SITUATION_IDS) {
        const sit = raw.situations[sitId];
        assert.ok(sit, `Missing situation ${sitId}`);
        for (const [axis, bands] of Object.entries(sit.axes)) {
            for (const [elo, list] of Object.entries(bands)) {
                assert.ok(list.length >= 1, `Empty list at ${sitId}.${axis}.${elo}`);
                for (const text of list) {
                    assert.ok(!seen.has(text), `Duplicate text in ${sitId}.${axis}.${elo}: ${text}`);
                    seen.add(text);
                    assert.doesNotMatch(text, /[\u2014\u2013\u00b7]/);
                    for (const rx of bannedTails) assert.doesNotMatch(text, rx, `Found generic tail in ${sitId}.${axis}.${elo}: ${text}`);
                }
            }
        }
    }
    for (const [pairKey, pair] of Object.entries(raw.situationPairs || {})) {
        for (const [axis, bands] of Object.entries(pair.axes || {})) {
            for (const [elo, list] of Object.entries(bands)) {
                assert.ok(list.length >= 1, `Empty pair list at ${pairKey}.${axis}.${elo}`);
                for (const text of list) {
                    assert.doesNotMatch(text, /[\u2014\u2013\u00b7]/);
                    for (const rx of bannedTails) assert.doesNotMatch(text, rx);
                }
            }
        }
    }
});

test('extractSituationFeatures128 & analyzeChessSituations are White/Black mirror symmetric', async () => {
    await ensureKnowledgePackLoaded();
    const pairs = [
        ['r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP3PPP/R1BQ1RK1 w - - 0 10', 'IQP_OWNER_ATTACK'],
        ['r1bq1rk1/pp2bppp/2n2n2/8/3P4/2NB1N2/PP3PPP/R1BQ1RK1 b - - 0 10', 'ANTI_IQP_BLOCKADE'],
        ['r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - - 0 21', 'CARLSBAD_MINORITY_ATTACK'],
        ['r4rk1/pp2bppp/2n5/q2p4/3P4/3B1N2/PPQ2PPP/R3R1K1 w - - 0 16', 'OPPOSITE_BISHOPS_MIDDLEGAME_ATTACK'],
        ['8/pp2bkpp/8/3p4/3P4/3B4/PP3PPP/6K1 w - - 0 36', 'OPPOSITE_BISHOPS_ENDGAME_DRAW'],
        ['r1b2rk1/1p1nbppp/p2ppn2/q7/3NP3/2N1B3/PPPQBPPP/2KR3R w - - 2 11', 'OPPOSITE_CASTLING_PAWN_STORM']
    ];

    for (const [fen, expectedSit] of pairs) {
        const wSide = fen.split(' ')[1];
        const mFen = mirrorFenColors(fen);
        const mSide = mFen.split(' ')[1];
        const s1 = analyzeChessSituations(fen, wSide);
        const s2 = analyzeChessSituations(mFen, mSide);
        assert.equal(s1.primary?.id, expectedSit, `Expected ${expectedSit} on ${fen}, got ${s1.primary?.id}`);
        assert.equal(s2.primary?.id, expectedSit, `Mirror failed on ${mFen}: got ${s2.primary?.id}`);
        // Feature vectors match closely across mirrored twins (except square-color parity dims)
        const f1 = extractSituationFeatures128(fen, wSide);
        const f2 = extractSituationFeatures128(mFen, mSide);
        for (const idx of [66, 67, 70, 71, 77, 78, 86, 87, 88, 97, 108, 114, 115, 117]) {
            assert.equal(f1[idx], f2[idx], `Mirror feature mismatch at idx=${idx} for ${expectedSit}`);
        }
    }
});

test('quiet prophylaxis h3 distinguishes bishop pin-prevention from back-rank luft', async () => {
    await ensureKnowledgePackLoaded();
    // Move 7 h3 stops Black's bishop on c8 from coming to g4!
    const qh3 = analyzeQuietMoveDelta('r1bq1rk1/ppp1bppp/2n2n2/3pp3/4P3/2NP1N2/PPP1BPPP/R1BQ1RK1 w - - 0 7', 'h2h3', { playerColor: 'w' });
    assert.equal(qh3?.kind, 'PROPHYLAXIS_PIN_STOP');
    assert.equal(qh3?.detailPiece, 'bishop');
    assert.equal(qh3?.isTruePin, true);

    const bm = executeChipAction('BEST_MOVE', {
        fen: 'r1bq1rk1/ppp1bppp/2n2n2/3pp3/4P3/2NP1N2/PPP1BPPP/R1BQ1RK1 w - - 0 7',
        playerColor: 'w',
        topLines: [{ uci: 'h2h3', san: 'h3', cp: 25, mate: null, pvUci: ['h2h3', 'd5d4', 'c3b1'] }]
    });
    assert.match(bm.text, /stops Black's bishop from coming to g4 pinning your knight on f3/i);
});

test('ENDGAME_GUIDE prioritizes mate-in-1 before king-activity prose', async () => {
    await ensureKnowledgePackLoaded();
    const res = executeChipAction('ENDGAME_GUIDE', {
        fen: '3r2k1/p4ppp/1p6/8/8/1P3P2/P4PPP/3R2K1 w - - 0 28',
        playerColor: 'w',
        topLines: [{ uci: 'd1d8', san: 'Rxd8#', cp: 9999, mate: 1, pvUci: ['d1d8'] }]
    });
    assert.match(res.text, /Rxd8#/);
    assert.match(res.text, /checkmate/i);
    assert.doesNotMatch(res.text, /activate your king/i);
});

test('OCB defense recommends trading queens, KID pawn breaks pick g5, and Bh6 mentions dark squares', async () => {
    await ensureKnowledgePackLoaded();

    // 1. OCB Middlegame Defense (Black defending White's Bd3 + Qc2 + Re1 attack)
    const ocbDefFen = 'r4rk1/pp2bppp/2n5/q2p4/3P4/3B1N2/PPQ2PPP/R3R1K1 b - - 1 16';
    const ocbSit = analyzeChessSituations(ocbDefFen, 'b', { topLines: [{ uci: 'h7h6', san: 'h6', cp: -40 }] });
    assert.equal(ocbSit.primary?.id, 'OPPOSITE_BISHOPS_MIDDLEGAME_DEFENSE');
    const ocbTr = executeChipAction('TRADES', {
        fen: ocbDefFen,
        playerColor: 'b',
        topLines: [{ uci: 'h7h6', san: 'h6', cp: -40 }]
    });
    assert.match(ocbTr.text, /trade queens|queen trades/i);
    assert.doesNotMatch(ocbTr.text, /Do not rush to trade queens/i);

    // 2. KID Locked Chain PAWN_BREAKS picks g5 storm ahead of wrong-wing cxd5
    const kidPb = executeChipAction('PAWN_BREAKS', {
        fen: 'r1bq1rk1/pp1n2bp/2pp1np1/3Pp3/2P1Pp2/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 12',
        playerColor: 'b',
        topLines: [{ uci: 'g6g5', san: 'g5', cp: 35, mate: null, pvUci: ['g6g5', 'b2b4', 'g5g4'] }]
    });
    assert.match(kidPb.text, /\bg5\b/);
    assert.doesNotMatch(kidPb.text, /\bcxd5\b/);

    // 3. Fianchetto missing bishop: Bh6 mentions dark-square invasion around g8 even while attacking f8
    const bh6 = executeChipAction('BEST_MOVE', {
        fen: 'r2q1rk1/pp2pp1p/2np2p1/8/3NP3/2N1BP2/PPPQ2PP/R3K2R w KQ - 0 11',
        playerColor: 'w',
        topLines: [{ uci: 'e3h6', san: 'Bh6', cp: 120, mate: null, pvUci: ['e3h6', 'f8e8', 'h2h4'] }]
    });
    assert.match(bh6.text, /weakened dark squares around Black's king on g8/i);
});

test('compound situationPairs resolve cleanly with zero unfilled slots', async () => {
    await ensureKnowledgePackLoaded();
    const res = lookupSituationParagraph('CARLSBAD_MINORITY_ATTACK', 'MAIN_PLAN', {
        bindings: { minorityPawnSq: 'b5', minorityTargetSq: 'c6', halfOpenFile: 'c', goodKnightSq: 'd4', badBishopSq: 'd6' },
        secondaryId: 'GOOD_KNIGHT_VS_BAD_BISHOP',
        secondaryBindings: { goodKnightSq: 'd4', badBishopSq: 'd6', oppSide: 'Black' }
    });
    assert.ok(res?.text, 'Expected compound situation pair paragraph');
    assert.equal(res.situationId, 'CARLSBAD_MINORITY_ATTACK+GOOD_KNIGHT_VS_BAD_BISHOP');
    assert.doesNotMatch(res.text, /\{[a-zA-Z0-9_]+\}/);
});
