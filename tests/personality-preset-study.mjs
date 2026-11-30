import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

const [file, output] = process.argv.slice(2);
if(!file) throw new Error('Usage: node tests\\personality-preset-study.mjs games.pgn [report.json]');
const text = readFileSync(resolve(file), 'utf8');
const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    await page.route('https://**', route => route.abort());
    await page.goto(`${url}/tools/booksmith/`);
    const results = await page.evaluate(async text => {
        const { readGames, playMove } = await import('/tools/booksmith/book.js');
        const { Chess } = await import('/app/assets/engines/libraries/chessjs/chess.js');
        const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
        const { personalityPresets } = await import('/app/assets/js/personality/rules.js');
        const { createPersonality, encodePersonality, decodePersonality, preparePersonalityPosition,
            rankPreparedPersonality, rankPersonality, styleScore } = await import('/app/assets/js/personality/personality.js');
        const { rankProfileMoves } = await import('/app/assets/js/personality/profile.js');
        const positions = new Map();
        for(const game of readGames(text).slice(0, 20)) {
            const chess = new Chess(game.fen), history = [];
            for(const token of game.moves) {
                const fen = chess.fen();
                if(history.length >= 8 && history.length % 5 === 0 && chess.moves().length > 1)
                    positions.set(fen, { fen, history:[...history], amount:Math.min(16, chess.moves().length) });
                if(!playMove(chess, token)) throw new Error('Unreadable preset study game.');
                history.push(fen);
            }
        }
        const all = [...positions.values()];
        if(all.length < 40) throw new Error('Preset verification needs at least 40 varied positions.');
        const samples = Array.from({ length:Math.min(160, all.length) }, (_, index) =>
            all[Math.floor((index + 0.5) * all.length / Math.min(160, all.length))]);
        const engines = Array.from({ length:4 }, () => new PersonalityEngine());
        const prepared = new Array(samples.length);
        let next = 0;
        try {
            await Promise.all(engines.map(async engine => {
                while(next < samples.length) {
                    const index = next++, position = samples[index];
                    const candidates = await engine.search(position.fen, { depth:5, amount:position.amount });
                    prepared[index] = { ...position, ...preparePersonalityPosition(position.fen, candidates, { history:position.history, window:50 }) };
                }
            }));
        } finally { engines.forEach(engine => engine.close()); }
        return Object.entries(personalityPresets).map(([id, preset]) => {
            const profile = { ...createPersonality(preset.name, preset.weights), engineWeight:25 };
            const restored = decodePersonality(encodePersonality(profile));
            let changed = 0, biasGain = 0, runtimeMismatches = 0, exportMismatches = 0;
            const signals = {};
            for(const position of prepared) {
                const ranked = rankPreparedPersonality(restored, position);
                const selected = ranked[0], base = position.candidates[0];
                const runtime = rankProfileMoves({ pV:{ test:{ personality:restored } },
                    gameStateHistory:position.history.map(full => ({ fen:{ full } })) }, 'test', position.fen,
                    position.candidates.map(candidate => ({ ...candidate, playerUci:candidate.code })));
                if(runtime[0].playerUci !== selected.code) runtimeMismatches++;
                if(rankPersonality(profile, position.fen, position.candidates, { history:position.history })[0].code !== selected.code)
                    exportMismatches++;
                if(selected.code !== base.code) {
                    changed++;
                    const actual = position.featuresByCode.get(selected.code), neutral = position.featuresByCode.get(base.code);
                    biasGain += styleScore(profile, actual.features, position.phase).bias
                        - styleScore(profile, neutral.features, position.phase).bias;
                    for(const key of Object.keys(preset.weights))
                        signals[key] = (signals[key] || 0) + actual.features[key] - neutral.features[key];
                }
            }
            return { id, name:preset.name, positions:prepared.length, changed,
                meanBiasGain:biasGain / prepared.length, signals, runtimeMismatches, exportMismatches,
                kind:preset.description ? 'Handcrafted historical inspiration, not a player fit' : 'Handcrafted style' };
        });
    }, text);
    for(const result of results) {
        assert.equal(result.runtimeMismatches, 0, `${result.name}: app runtime mismatch`);
        assert.equal(result.exportMismatches, 0, `${result.name}: PBIN round-trip mismatch`);
        if(result.id === 'neutral') assert.equal(result.changed, 0);
        else {
            assert.ok(result.changed >= 2, `${result.name}: personality not visible`);
            assert.ok(result.meanBiasGain > 0, `${result.name}: choices do not favor its intended style`);
        }
    }
    const report = { method:'160 sampled real positions, Stockfish 17 lite depth 5, MultiPV 16, Max loss 50 cp, engine priority 25.',
        limitation:'Checks intended slider biases and PBIN/app parity, not historical-player fidelity or playing strength.', results };
    if(output) writeFileSync(resolve(output), JSON.stringify(report, null, 2));
    console.table(results.map(({ name, positions, changed, meanBiasGain }) => ({ name, positions, changed, meanBiasGain })));
} finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
}
