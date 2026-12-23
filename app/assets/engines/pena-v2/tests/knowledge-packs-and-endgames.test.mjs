import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ensureKnowledgePackLoaded,
    getKnowledgePackSync,
    lookupOpeningAtlas,
    retrieveBookGuidance,
    lookupPrincipleForPosition
} from '../knowledge-loader.js';
import { rankMovesByHumanTemptation, predictBlunderHazard } from '../position-features.js';
import { detectTheoreticalEndgame } from '../endgame-theory.js';
import { executeChipAction, resolveCoachingElo } from '../chip-engine.js';
import { analyzeMoveCausality } from '../board-analysis.js';

await ensureKnowledgePackLoaded();

test('opening-plans.json v2 has >= 100 distinct blueprints and inflates cleanly', () => {
    const raw = JSON.parse(fs.readFileSync(new URL('../knowledge-pack/opening-plans.json', import.meta.url), 'utf8'));
    assert.equal(raw.version, 2);
    assert.ok(raw.blueprints.length >= 100, `Expected >= 100 blueprints, got ${raw.blueprints.length}`);
    assert.ok(raw.plans.length >= 3500);
    const bytes = fs.statSync(new URL('../knowledge-pack/opening-plans.json', import.meta.url)).size;
    assert.ok(bytes < 500 * 1024, `Expected compact v2 opening-plans.json < 500 KB, got ${(bytes / 1024).toFixed(1)} KB`);

    const loaded = getKnowledgePackSync().openingPlans;
    const sicNaj = loaded.find(p => /najdorf/i.test(p.name));
    const frenchAdv = loaded.find(p => /french.*advance/i.test(p.name));
    assert.ok(sicNaj && frenchAdv);
    assert.notEqual(sicNaj.whitePlan, frenchAdv.whitePlan, 'Distinct openings must have distinct plans');
});

test('opening-trap-atlas-0/1.bin contains real Stockfish-verified evals and traps', () => {
    let sfTotal = 0, evalTotal = 0, trapTotal = 0;
    for (const sh of ['opening-trap-atlas-0.bin', 'opening-trap-atlas-1.bin']) {
        const b = fs.readFileSync(new URL(`../knowledge-pack/${sh}`, import.meta.url));
        const n = b.readUInt32LE(8), r = b.readUInt32LE(12);
        for (let i = 0; i < n; i++) {
            const o = 16 + i * r;
            if (b[o + 21] & (1 << 5)) sfTotal++;
            if (b.readInt16LE(o + 18) !== 32767) evalTotal++;
            if (b.readUInt16LE(o + 12)) trapTotal++;
        }
    }
    assert.ok(sfTotal >= 15000, `Expected >= 15000 sfVerified atlas records, got ${sfTotal}`);
    assert.ok(evalTotal >= 15000, `Expected >= 15000 evalCp atlas records, got ${evalTotal}`);
    assert.ok(trapTotal >= 50000);

    const startAtlas = lookupOpeningAtlas('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    assert.ok(startAtlas && startAtlas.bestUci);
    assert.ok(startAtlas.sfVerified, 'Starting position must be Stockfish-verified');
    assert.notEqual(startAtlas.evalCp, null);
});

test('distilled-ml-weights.bin is compact (< 250 KB, prototypeCount=0) and supports multi-Elo inference', () => {
    const mlPath = new URL('../knowledge-pack/distilled-ml-weights.bin', import.meta.url);
    const bytes = fs.statSync(mlPath).size;
    assert.ok(bytes < 250 * 1024, `Expected compact distilled-ml-weights.bin < 250 KB, got ${(bytes / 1024).toFixed(1)} KB`);
    const buf = fs.readFileSync(mlPath);
    assert.equal(buf.readUInt32LE(12), 0, 'Dead prototype table should be dropped (count=0)');

    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
    const low = rankMovesByHumanTemptation(fen, { elo: 900 });
    const high = rankMovesByHumanTemptation(fen, { elo: 2100 });
    assert.ok(low.length > 0 && high.length > 0);
    assert.ok(Number.isFinite(predictBlunderHazard(fen, { elo: 900 })));
    assert.ok(Number.isFinite(predictBlunderHazard(fen, { elo: 2100 })));

    assert.equal(resolveCoachingElo({ playerElo: 950 }).eloBand, 'CLUB');
    assert.equal(resolveCoachingElo({ playerElo: 1450 }).eloBand, 'INTERMEDIATE');
    assert.equal(resolveCoachingElo({ playerElo: 1900 }).eloBand, 'ADVANCED');
    assert.equal(resolveCoachingElo({ eloBand: '600-1000' }).eloBand, 'CLUB');
});

test('book-archetype-vault.bin maps across >= 50 distinct clean player-facing principle IDs', () => {
    const buf = fs.readFileSync(new URL('../knowledge-pack/book-archetype-vault.bin', import.meta.url));
    const count = buf.readUInt32LE(8), rec = buf.readUInt32LE(12);
    const ids = new Set();
    for (let i = 0; i < count; i++) ids.add(buf.readUInt16LE(16 + i * rec + 48));
    assert.ok(ids.size >= 50, `Expected >= 50 distinct vault principle IDs, got ${ids.size}`);

    const bp = getKnowledgePackSync().bookPrinciples;
    const validIds = new Set(bp.principles.map(p => p.id));
    for (const id of ids) assert.ok(validIds.has(id), `Vault principleId ${id} missing from clean book-principles.json`);

    const hit = retrieveBookGuidance('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'w');
    assert.ok(hit && ('replyMoveUci' in hit) && ('worstRerouteUci' in hit) && ('pawnBreakUci' in hit));
});

test('endgame-theory.js detects all 6 theoretical endgame families and wires into ENDGAME_GUIDE, WHO_IS_BETTER, and WHY', () => {
    // 1. Lucena Bridge: White K on e8, P on e7, R on f1; Black K on c7 (cut off >= 2 files), R on a1
    const lucenaFen = '4K3/4P3/8/8/8/8/2k5/r4R2 w - - 0 50';
    const lucena = detectTheoreticalEndgame(lucenaFen, 'w');
    assert.equal(lucena?.id, 'LUCENA_BRIDGE');
    assert.equal(lucena?.isTheoreticalDraw, false);

    // 2. Philidor Defense: White P on e5, R on e1, K on e4; Black K on e8, R on b6
    const philidorFen = '4k3/8/1r6/4P3/4K3/8/8/4R3 b - - 0 50';
    const philidor = detectTheoreticalEndgame(philidorFen, 'b');
    assert.equal(philidor?.id, 'PHILIDOR_DEFENSE');
    assert.equal(philidor?.isTheoreticalDraw, true);

    // 3. Wrong-color bishop + rook pawn draw: White K on g6, B on f5 (light sq), P on h6; Black K on h8 (h8 is dark!)
    const wrongBFen = '7k/8/6KP/5B2/8/8/8/8 b - - 0 60';
    const wrongB = detectTheoreticalEndgame(wrongBFen, 'w');
    assert.equal(wrongB?.id, 'WRONG_COLOR_ROOK_PAWN_DRAW');
    assert.equal(wrongB?.isTheoreticalDraw, true);
    const wbDraw = executeChipAction('WHO_IS_BETTER', { fen: wrongBFen, playerColor: 'w', topLines: [{ uci: 'h8g8', cp: 400 }] });
    assert.match(wbDraw.text, /theoretical draw check/i);

    // 4. KP key squares (b..g pawn)
    const kpFen = '8/4k3/8/4K3/4P3/8/8/8 w - - 0 50';
    const kp = detectTheoreticalEndgame(kpFen, 'w');
    assert.equal(kp?.id, 'KP_KEY_SQUARES');
    assert.equal(kp?.role, 'attacker');

    // 5. Queen vs 7th-rank c-pawn stalemate draw when queen's king is far away
    const q7Fen = '7K/8/8/8/8/8/2p5/1k1Q4 w - - 0 60';
    const q7 = detectTheoreticalEndgame(q7Fen, 'w');
    assert.equal(q7?.id, 'QUEEN_VS_7TH_RANK_PAWN');
    assert.equal(q7?.isTheoreticalDraw, true);

    // 6. Opposite-colored bishop fortress draw (clustered pawns, +1 pawn; Bd3 light vs Be7 dark)
    const ocbFen = '8/4bk2/6p1/4P1P1/5P2/3BK3/8/8 w - - 0 55';
    const ocb = detectTheoreticalEndgame(ocbFen, 'w');
    assert.equal(ocb?.id, 'OCB_FORTRESS_DRAW');
    assert.equal(ocb?.isTheoreticalDraw, true);

    // ENDGAME_GUIDE + WHY Tier 1 & Tier 4 integration
    const egReply = executeChipAction('ENDGAME_GUIDE', { fen: lucenaFen, playerColor: 'w', topLines: [{ uci: 'f1f4', cp: 600 }] });
    assert.match(egReply.text, /Lucena/i);
    const prin = lookupPrincipleForPosition(lucenaFen, { rootTopic: 'ENDGAME_GUIDE', theoreticalEndgame: lucena });
    assert.equal(prin?.category, 'ENDGAME_THEORETICAL_FORTRESS');
});

test('chip-engine supports live eloBand without errors across core actions', () => {
    const fen = 'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 4 9';
    for (const band of ['CLUB', 'INTERMEDIATE', 'ADVANCED']) {
        for (const act of ['MAIN_PLAN', 'TRADES', 'HINT', 'BEST_MOVE', 'THREATS']) {
            const r = executeChipAction(act, {
                fen,
                playerColor: 'w',
                eloBand: band,
                topLines: [{ uci: 'd1c2', cp: 25, pvTokens: ['d1c2', 'd5c4'] }]
            });
            assert.ok(r.ok);
            assert.equal(/[\u2014\u2013\u00b7]/.test(r.text), false);
        }
    }
});

test('THREATENS_CHECK_FORK sets targetSq and never renders "on undefined"', () => {
    // White plays Nb5 (c3->b5), threatening Nxc7+ which captures the c7 pawn with check while forking Ra8 and Ke8
    const fen = 'r3k3/2p5/8/8/8/2N5/7P/4K3 w - - 0 25';
    const causal = analyzeMoveCausality(fen, 'c3b5', 'w');
    const forkThreat = causal?.proactiveNextThreats?.find(t => t.kind === 'THREATENS_CHECK_FORK');
    assert.ok(forkThreat, `Expected THREATENS_CHECK_FORK threat, got ${JSON.stringify(causal?.proactiveNextThreats)}`);
    assert.equal(forkThreat.targetSq, 'c7');

    const bestReply = executeChipAction('BEST_MOVE', {
        fen,
        playerColor: 'w',
        topLines: [{ uci: 'c3b5', cp: 350, pvTokens: ['c3b5'] }]
    });
    assert.ok(bestReply.ok);
    assert.equal(/\bon undefined\b/i.test(bestReply.text), false, bestReply.text);

    const whyReply = executeChipAction('WHY', {
        fen,
        playerColor: 'w',
        topLines: [{ uci: 'c3b5', cp: 350, pvTokens: ['c3b5'] }],
        lastTopic: bestReply.topic || 'BEST_MOVE',
        lastAction: 'BEST_MOVE',
        lastAnswer: bestReply.text
    });
    assert.ok(whyReply.ok);
    assert.equal(/\bon undefined\b/i.test(whyReply.text), false, whyReply.text);
});
