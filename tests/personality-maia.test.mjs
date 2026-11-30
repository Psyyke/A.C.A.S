import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';
import { positions } from '../app/assets/engines/pena-v2/tests/binprop-benchmark.mjs';

test('BookSmith Maia batches and caches preserve policies, candidate scores and opponent Elo', { timeout:180000 }, async () => {
    const gpu = process.env.MAIA3_RUNTIME_GPU === '1';
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch(gpu ? { headless:false, args:['--enable-unsafe-webgpu'] } : {});
    try {
        const page = await browser.newPage();
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/`);
        const result = await page.evaluate(async ({ fens, gpu }) => {
            const { PersonalityMaia } = await import('/tools/booksmith/personalityMaia.js');
            const engines = [new PersonalityMaia({ batchSize:8 }), new PersonalityMaia({ batchSize:32 })];
            if(gpu) engines.push(new PersonalityMaia({ provider:'webgpu', batchSize:32 }));
            const positions = fens.map(fen => ({ fen }));
            const output = [];
            try {
                for(const engine of engines) {
                    await engine.engine.init();
                    const started = performance.now();
                    const policy = await engine.policies(positions, { elo:1500 });
                    const elapsedMs = performance.now() - started;
                    let inferences = 0;
                    const run = engine.engine.maia.runInference.bind(engine.engine.maia);
                    engine.engine.maia.runInference = (...args) => { inferences++; return run(...args); };
                    const repeat = await engine.policies(positions, { elo:1500 });
                    const cachedInferences = inferences;
                    policy[0][0][1] = -1;
                    const isolated = await engine.policies(positions.slice(0, 1), { elo:1500 });
                    await engine.policies(positions.slice(0, 1), { elo:1500, eloOpponent:1600 });
                    const opponentInferences = inferences;
                    const search = await engine.search(fens[0], { amount:4 });
                    output.push({ policy:repeat, elapsedMs, cachedInferences,
                        isolated:isolated[0][0][1] >= 0, opponentInferences,
                        search:search.map(({ code, cp, policy }) => ({ code, cp, policy })) });
                }
                return output;
            } finally { engines.forEach(engine => engine.close()); }
        }, { fens:positions.slice(0, 12), gpu });
        const baseline = result[0];
        console.log('Maia backend probability differences:', result.map(current => {
            let maximum = 0, totalVariation = 0, topChanges = 0;
            baseline.policy.forEach((policy, position) => {
                const actual = new Map(current.policy[position]);
                let difference = 0;
                for(const [move, probability] of policy) {
                    const delta = Math.abs(probability - actual.get(move));
                    maximum = Math.max(maximum, delta);
                    difference += delta / 2;
                }
                totalVariation = Math.max(totalVariation, difference);
                topChanges += Number(current.policy[position][0][0] !== policy[0][0]);
            });
            return { maximum, totalVariation, topChanges };
        }));
        for(const [index, current] of result.entries()) {
            assert.equal(current.cachedInferences, 0);
            assert.equal(current.isolated, true);
            assert.equal(current.opponentInferences, 1);
            assert.equal(current.search.length, 4);
            assert.ok(current.search.every(move => Number.isFinite(move.cp) && move.policy >= 0));
            // GPU uses float32 intermediates instead of the bundled CPU model's float16 casts.
            const tolerance = index === 2 ? 0.005 : 0.00001;
            baseline.policy.forEach((policy, position) => {
                const actual = new Map(current.policy[position]);
                assert.equal(actual.size, policy.length);
                const variation = policy.reduce((sum, [move, probability]) => sum + Math.abs(probability - actual.get(move)) / 2, 0);
                assert.ok(variation <= tolerance, `${index}: total variation ${variation} exceeds ${tolerance}`);
                for(const [move, probability] of policy)
                    assert.ok(Math.abs(probability - actual.get(move)) <= tolerance,
                        `${index}: ${move} ${probability} vs ${actual.get(move)} differs beyond ${tolerance}`);
                if(policy[0][1] - policy[1][1] > tolerance * 2)
                    assert.equal(current.policy[position][0][0], policy[0][0]);
            });
        }
        console.log('Maia cold inference milliseconds (batch 8 CPU, batch 32 CPU, optional GPU):',
            result.map(row => Math.round(row.elapsedMs)));
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});
