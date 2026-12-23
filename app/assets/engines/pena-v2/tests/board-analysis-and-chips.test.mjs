import test from 'node:test';
import assert from 'node:assert/strict';
import { cpToWinProb, flipTurnFen, safeChess } from '../board-analysis.js';
import { computePolyglotZobrist64 } from '../position-features.js';
import { PhraseSelector } from '../phrase-selector.js';
import { ensureKnowledgePackLoaded, lookupOpeningAtlas } from '../knowledge-loader.js';
import {
    CHIP_CATALOG,
    executeChipAction,
    evaluateSelectiveAutoAlert
} from '../chip-engine.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BB5_FEN = 'r1bk3r/2pp1ppp/1pn3n1/p7/4P3/2P2P2/P2KB1PP/4R2R w - - 0 17';

test('board-analysis helpers produce valid win probabilities and turn flips', () => {
    assert.equal(Math.round(cpToWinProb(0)), 50);
    assert.ok(cpToWinProb(500) > 80);
    assert.ok(cpToWinProb(-500) < 20);
    assert.equal(cpToWinProb(0, 3), 100);
    assert.equal(cpToWinProb(0, -2), 0);
    const flipped = flipTurnFen(START_FEN, 'b');
    assert.ok(flipped && flipped.split(' ')[1] === 'b');
    assert.ok(safeChess(flipped));
});

test('PhraseSelector rotates across distinct variants deterministically', () => {
    const selector = new PhraseSelector();
    const variants = ['Alpha opening.', 'Beta plan.', 'Gamma check.', 'Delta push.'];
    const picks = Array.from({ length: 4 }, (_, i) => selector.pick('TEST:BANK', variants, { seedKey: `s${i}` }));
    assert.equal(new Set(picks).size, 4);
});

test('knowledge pack loads and serves opening atlas lookups', async () => {
    await ensureKnowledgePackLoaded();
    assert.equal(typeof computePolyglotZobrist64(START_FEN), 'bigint');
    const hit = lookupOpeningAtlas(START_FEN);
    assert.ok(hit, 'starting position should resolve in opening atlas');
});

test('chip-engine answers core coaching actions without errors and stays deterministic', async () => {
    await ensureKnowledgePackLoaded();
    const selector = new PhraseSelector();
    const topLines = [{ firstMoveUci: 'e2b5', cp: 180, mate: null, pvUci: ['e2b5', 'c6d4'] }];
    for(const actionId of ['HINT', 'BEST_MOVE', 'MAIN_PLAN', 'THREATS', 'WORST_PIECE', 'KING_SAFETY', 'WHO_IS_BETTER']) {
        assert.ok(CHIP_CATALOG[actionId], `missing catalog entry for ${actionId}`);
        const res = executeChipAction(actionId, {
            fen: BB5_FEN,
            playerColor: 'w',
            topLines,
            phraseSelector: selector
        });
        assert.ok(res?.text && res.text.trim().length > 10, `${actionId} returned empty reply`);
    }
    const quiet = evaluateSelectiveAutoAlert({
        fen: START_FEN,
        beforeFen: START_FEN,
        playerColor: 'w',
        playedMove: null,
        prevEvalCp: 20,
        currEvalCp: 15,
        topLines: [],
        phraseSelector: selector
    });
    assert.equal(quiet, null);
});

test('anti-filler guarantees: no vague activity tails, 1.e4 unblocks bishop f1 first, and concrete board facts', async () => {
    await ensureKnowledgePackLoaded();
    const selector = new PhraseSelector();
    const BANNED_FILLER_RX = /to keep your pieces active|kept things solid|Improve your coordination calmly|Balanced boards reward patient maneuvering|taking one calm improving step|Expect a .+ in reply|claims central space with e4|Watch your piece protection on the next reply/i;

    // 1. 1.e4 opening explanation highlights central pawn + bishop on f1 (not queen on d1) and never stutters.
    const e4Res = executeChipAction('BEST_MOVE', {
        fen: START_FEN,
        playerColor: 'w',
        topLines: [{ firstMoveUci: 'e2e4', cp: 30, mate: null, pvUci: ['e2e4', 'e7e5', 'g1f3'] }],
        phraseSelector: selector
    });
    assert.doesNotMatch(e4Res.text, BANNED_FILLER_RX, `Filler leaked in 1.e4 BEST_MOVE: ${e4Res.text}`);
    assert.match(e4Res.text, /bishop on f1/i, `Expected 1.e4 to note clearing diagonal for bishop on f1: ${e4Res.text}`);
    assert.match(e4Res.text, /center|e4/i, `Expected 1.e4 to mention central stake: ${e4Res.text}`);

    // 2. Chatty turn-start alerts never output "to keep your pieces active" or spoil best move destination/SAN.
    const chattyCases = [
        { before: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4', san: 'd6', bestUci: 'c2c3' },
        { before: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 b - - 2 7', san: 'a6', bestUci: 'h2h3' },
        { before: 'rnbq1rk1/ppp1bppp/3p1n2/8/3PP3/2N2N2/PPP2PPP/R1BQKB1R b KQ - 2 6', san: 'Re8', bestUci: 'f1d3' }
    ];
    for (const c of chattyCases) {
        const b = safeChess(c.before);
        const mv = b.move(c.san);
        const afterFen = b.fen();
        const alert = evaluateSelectiveAutoAlert({
            fen: afterFen,
            beforeFen: c.before,
            playerColor: 'w',
            playedMove: mv,
            prevEvalCp: 25,
            currEvalCp: 25,
            topLines: [{ firstMoveUci: c.bestUci, cp: 30, mate: null, pvUci: [c.bestUci] }],
            chattiness: 'chatty',
            pliesSinceLastAuto: 6,
            phraseSelector: selector
        });
        if (alert) {
            assert.doesNotMatch(alert.text, BANNED_FILLER_RX, `Filler leaked in chatty alert: ${alert.text}`);
            const bestTo = c.bestUci.slice(2, 4);
            assert.doesNotMatch(alert.text, new RegExp(`\\b${bestTo}\\b`), `Spoiler ${bestTo} leaked in chatty alert: ${alert.text}`);
        }
    }

    // 3. Calm THREATS, WHO_IS_BETTER, PAWN_BREAKS (none), and TARGETS_OUTPOSTS (none) cite concrete board facts.
    const quietFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 w - - 0 7';
    const quietLines = [{ firstMoveUci: 'c1e3', cp: 20, mate: null, pvUci: ['c1e3', 'c5b6'] }];
    for (const act of ['THREATS', 'WHO_IS_BETTER', 'PAWN_BREAKS', 'TARGETS_OUTPOSTS']) {
        const res = executeChipAction(act, { fen: quietFen, playerColor: 'w', topLines: quietLines, phraseSelector: selector });
        assert.doesNotMatch(res.text, BANNED_FILLER_RX, `Filler leaked in ${act}: ${res.text}`);
        assert.match(res.text, /\b[a-h][1-8]\b|\b(?:O-O|O-O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8])\b/, `Expected concrete square or move in ${act}: ${res.text}`);
    }
});
