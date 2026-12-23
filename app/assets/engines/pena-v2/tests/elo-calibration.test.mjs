import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bandFromElo,
    eloBandToLegacyRange,
    estimateEloFromMoveStats,
    summarizeGameAccuracy,
    estimateLiveElo,
    readEloEyePrior,
    LiveEloCalibrator,
    adaptCoachingVocabulary
} from '../elo-calibration.js';
import { ensureKnowledgePackLoaded } from '../knowledge-loader.js';
import { executeChipAction, evaluateSelectiveAutoAlert, resolveCoachingElo } from '../chip-engine.js';

await ensureKnowledgePackLoaded();

function makeMemoryStorage() {
    const map = new Map();
    return {
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: k => { map.delete(k); },
        clear: () => { map.clear(); }
    };
}

function makeHistory(losses, color = 'w') {
    const out = [];
    for (let i = 0; i < losses.length; i++) {
        out.push({ color, wpLoss: losses[i], fen: `f${i}` });
        out.push({ color: color === 'w' ? 'b' : 'w', wpLoss: 1.5, fen: `o${i}` });
    }
    return out;
}

test('estimateEloFromMoveStats is monotonic across clean, average, and blunder-heavy play', () => {
    const adv = estimateEloFromMoveStats({ avgWpLoss: 1.8, blunderRate: 0.0, cleanRate: 0.9, count: 12 });
    const mid = estimateEloFromMoveStats({ avgWpLoss: 5.5, blunderRate: 0.08, cleanRate: 0.5, count: 12 });
    const club = estimateEloFromMoveStats({ avgWpLoss: 13.5, blunderRate: 0.35, cleanRate: 0.2, count: 12 });
    assert.ok(adv > 1700, `Expected ADVANCED > 1700, got ${adv}`);
    assert.equal(bandFromElo(adv), 'ADVANCED');
    assert.ok(mid > 1250 && mid < 1650, `Expected INTERMEDIATE, got ${mid}`);
    assert.equal(bandFromElo(mid), 'INTERMEDIATE');
    assert.ok(club < 1050, `Expected CLUB < 1050, got ${club}`);
    assert.equal(bandFromElo(club), 'CLUB');
    assert.ok(adv > mid && mid > club);
    assert.equal(eloBandToLegacyRange('CLUB'), '600-1000');
    assert.equal(eloBandToLegacyRange('INTERMEDIATE'), '1000-1300');
    assert.equal(eloBandToLegacyRange('ADVANCED'), '1600-2000');
});

test('estimateLiveElo applies Bayesian shrinkage and calibrates after 4+ graded moves', () => {
    // 1 lucky crisp move must NOT jump straight to 2000+
    const oneMove = estimateLiveElo({ gameHistory: makeHistory([0.2]), playerColor: 'w' });
    assert.equal(oneMove.source, 'default');
    assert.equal(oneMove.eloBand, 'INTERMEDIATE');

    // 4 moves with crisp play blend gently upward without extreme spike
    const fourClean = estimateLiveElo({ gameHistory: makeHistory([0.5, 0.8, 1.0, 0.4]), playerColor: 'w' });
    assert.equal(fourClean.source, 'live-accuracy');
    assert.ok(fourClean.elo > 1600 && fourClean.elo < 2000, `Expected shrunk Elo, got ${fourClean.elo}`);

    // 8 blunder-heavy moves calibrate to CLUB
    const clubHist = makeHistory([16, 12, 18, 9, 15, 22, 11, 14]);
    const accClub = summarizeGameAccuracy(clubHist, 'w');
    assert.equal(accClub.count, 8);
    const clubCal = estimateLiveElo({ gameHistory: clubHist, playerColor: 'w' });
    assert.equal(clubCal.eloBand, 'CLUB');
    assert.ok(clubCal.elo < 1150, `Expected CLUB < 1150, got ${clubCal.elo}`);

    // 8 very clean moves calibrate to ADVANCED
    const advHist = makeHistory([0.5, 1.0, 0.8, 1.2, 0.4, 0.9, 1.5, 0.6]);
    const advCal = estimateLiveElo({ gameHistory: advHist, playerColor: 'w' });
    assert.equal(advCal.eloBand, 'ADVANCED');
    assert.ok(advCal.elo > 1700, `Expected ADVANCED > 1700, got ${advCal.elo}`);
});

test('LiveEloCalibrator persists EMA across games and warm-starts from EloEye storage', () => {
    const prevLS = globalThis.localStorage;
    const prevSS = globalThis.sessionStorage;
    const memLS = makeMemoryStorage();
    const memSS = makeMemoryStorage();
    globalThis.localStorage = memLS;
    globalThis.sessionStorage = memSS;
    try {
        memSS.setItem('acasEloResult', JSON.stringify({ estimate: { rating: 980 } }));
        assert.equal(readEloEyePrior(), 980);

        const cal1 = new LiveEloCalibrator();
        const priorEst = cal1.estimate({ gameHistory: [], playerColor: 'w' });
        assert.equal(priorEst.source, 'eloeye-prior');
        assert.equal(priorEst.elo, 980);
        assert.equal(priorEst.eloBand, 'CLUB');

        // Record strong play across a game and confirm persistence into a fresh calibrator instance
        const cleanGame = makeHistory([0.4, 0.7, 0.5, 0.9, 0.6, 0.8, 0.3, 0.5, 0.6, 0.4]);
        const n = cal1.recordGame(cleanGame, 'w', 'g1');
        assert.equal(n, 10);
        assert.equal(cal1.recordGame(cleanGame, 'w', 'g1'), 0, 'duplicate game key must not double count');

        const cal2 = new LiveEloCalibrator();
        assert.equal(cal2.state.totalMoves, 10);
        assert.equal(cal2.state.gamesRecorded, 1);
        const est2 = cal2.estimate({ gameHistory: [], playerColor: 'w' });
        assert.equal(est2.eloBand, 'ADVANCED');
        assert.ok(est2.elo > 1750, `Expected persisted ADVANCED Elo > 1750, got ${est2.elo}`);
    } finally {
        globalThis.localStorage = prevLS;
        globalThis.sessionStorage = prevSS;
    }
});

test('adaptCoachingVocabulary simplifies bare jargon for CLUB while leaving INTERMEDIATE/ADVANCED intact', () => {
    const sample = 'Prophylaxis matters here: play a prophylactic move before any zwischenzug hits your dark-square color complex or leaves you in zugzwang.';
    const club = adaptCoachingVocabulary(sample, 'CLUB');
    assert.match(club, /Stopping their threat early/i);
    assert.match(club, /preventive move/i);
    assert.match(club, /in-between move/i);
    assert.match(club, /weak dark squares/i);
    assert.match(club, /being forced into a bad move/i);
    assert.equal(/[\u2014\u2013\u00b7]/.test(club), false);

    assert.equal(adaptCoachingVocabulary(sample, 'INTERMEDIATE'), sample);
    assert.equal(adaptCoachingVocabulary(sample, 'ADVANCED'), sample);
    assert.equal(adaptCoachingVocabulary(sample, 'CLUB', { skip: true }), sample);
});

test('executeChipAction and evaluateSelectiveAutoAlert adapt cleanly for CLUB vs ADVANCED histories', () => {
    const fen = 'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 4 9';
    const clubHist = makeHistory([15, 14, 18, 12, 16, 13, 19, 11]);
    const advHist = makeHistory([0.5, 0.8, 0.4, 1.1, 0.6, 0.9, 0.5, 0.7]);

    assert.equal(resolveCoachingElo({ gameHistory: clubHist, playerColor: 'w' }).eloBand, 'CLUB');
    assert.equal(resolveCoachingElo({ gameHistory: advHist, playerColor: 'w' }).eloBand, 'ADVANCED');

    for (const hist of [clubHist, advHist]) {
        const plan = executeChipAction('MAIN_PLAN', {
            fen,
            playerColor: 'w',
            gameHistory: hist,
            topLines: [{ uci: 'd1c2', cp: 25, pvTokens: ['d1c2', 'd5c4'] }]
        });
        assert.ok(plan.ok);
        assert.equal(/[\u2014\u2013\u00b7]/.test(plan.text), false);

        const alert = evaluateSelectiveAutoAlert({
            fen,
            playerColor: 'w',
            chattiness: 'chatty',
            pliesSinceLastAuto: 6,
            gameHistory: hist,
            topLines: [
                { uci: 'd1c2', cp: 140, pvTokens: ['d1c2'] },
                { uci: 'c4d5', cp: -90, pvTokens: ['c4d5'] }
            ]
        });
        if (alert?.text) {
            assert.equal(/[\u2014\u2013\u00b7]/.test(alert.text), false);
        }
    }

    const clubPlan = executeChipAction('MAIN_PLAN', {
        fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21',
        playerColor: 'w',
        eloBand: 'CLUB',
        topLines: [{ uci: 'b4b5', cp: 90, pvTokens: ['b4b5', 'a6b5', 'a4b5'] }]
    });
    assert.ok(clubPlan.ok);
    assert.equal(/\b(?:prophylaxis|prophylactic|zwischenzug|zugzwang|color complex)\b/i.test(clubPlan.text), false, clubPlan.text);
});
