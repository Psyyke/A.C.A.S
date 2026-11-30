import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

// Game-level preset check: every preset goes through a PBIN round trip, then plays real Test personality
// games with a neutral A on the same positions. Weighted rules should move in the preset's direction.
const flags = process.argv.slice(2);
const value = (name, fallback) => flags.find(flag => flag.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const games = Number(value('games', 20)), depth = Number(value('depth', 5));
const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    await page.route('https://**', route => route.abort());
    await page.goto(`${url}/tools/booksmith/personality/`);
    const report = await page.evaluate(async ({ games, depth }) => {
        const { playPersonalityBatch } = await import('/tools/booksmith/personalityGames.js');
        const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
        const { createPersonality, encodePersonality, decodePersonality } = await import('/app/assets/js/personality/personality.js');
        const { personalityPresets } = await import('/app/assets/js/personality/rules.js');
        const neutral = createPersonality('Neutral');
        const presets = [];
        for(const [id, preset] of Object.entries(personalityPresets)) {
            if(!Object.keys(preset.weights).length) continue;
            const profile = decodePersonality(encodePersonality({ ...createPersonality(preset.name, preset.weights), engineWeight:25 }));
            const started = performance.now();
            const result = await playPersonalityBatch(profile, { games, depth, lanes:4, Engine:PersonalityEngine,
                baselineProfile:neutral, random:() => 0.5 });
            const { choices, changed, metrics } = result.comparison;
            const rules = Object.entries(preset.weights).map(([rule, weight]) => {
                const { a, b } = metrics[rule];
                return { rule, weight, neutral:a, preset:b, agrees:a === b ? null : (b > a) === (weight > 0) };
            });
            const scored = rules.filter(rule => rule.agrees !== null);
            const weighted = scored.reduce((sum, rule) => sum + Math.abs(rule.weight) * (rule.agrees ? 1 : -1), 0);
            presets.push({ id, name:preset.name, seconds:(performance.now() - started) / 1000, choices, changed,
                averageCpLoss:result.cpLoss, styleFit:result.styleFit, agreeing:scored.filter(rule => rule.agrees).length,
                scored:scored.length, weightedAgreement:weighted, pass:weighted > 0 && scored.filter(rule => rule.agrees).length * 2 > scored.length,
                rules });
        }
        return { games, depth, presets };
    }, { games, depth });
    const output = value('output', '');
    if(output) writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n');
    console.table(report.presets.map(({ rules, ...preset }) => preset));
    for(const preset of report.presets.filter(item => !item.pass)) console.log(preset.id, JSON.stringify(preset.rules));
    process.exitCode = report.presets.every(preset => preset.pass) ? 0 : 1;
} finally {
    await browser.close();
    server.closeAllConnections?.();
    await new Promise(resolveClose => server.close(resolveClose));
}
