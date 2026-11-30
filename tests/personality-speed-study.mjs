import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

// End-to-end timings for Test personality and Auto-fit, as the BookSmith worker runs them.
const [file, player, ...flags] = process.argv.slice(2);
if(!file || !player) throw new Error('Usage: node tests\\personality-speed-study.mjs games.pgn player [--moves=1200] [--evaluation=300] [--fit-depth] [--maia] [--skip-fit] [--output=report.json]');
const value = (name, fallback) => flags.find(flag => flag.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const text = readFileSync(resolve(file), 'utf8');
const options = { moves:Number(value('moves', 1200)), evaluation:Number(value('evaluation', 300)), fitDepth:flags.includes('--fit-depth'),
    maia:flags.includes('--maia'), skipFit:flags.includes('--skip-fit'), skipBatches:flags.includes('--skip-batches'), games:Number(value('games', 10)) };
const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
const browser = await chromium.launch(options.maia ? { headless:false, args:['--enable-unsafe-webgpu'] } : {});
try {
    const page = await browser.newPage();
    await page.route('https://**', route => route.abort());
    await page.goto(`${url}/tools/booksmith/personality/`);
    page.on('console', message => message.type() === 'error' && console.error(message.text()));
    const cdp = flags.includes('--profile') ? await page.context().newCDPSession(page) : null;
    if(cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval:500 }); await cdp.send('Profiler.start'); }
    const report = await page.evaluate(async ({ text, player, options }) => {
        const { estimatePersonality, playPersonalityBatch } = await import('/tools/booksmith/personalityGames.js');
        const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
        const { createPersonality } = await import('/app/assets/js/personality/personality.js');
        const { personalityPresets, personalityRules } = await import('/app/assets/js/personality/rules.js');
        const motifs = personalityRules.filter(rule => rule.motif).slice(0, 4).map(rule => rule.id);
        let searchTime = 0;
        class TimedEngine extends PersonalityEngine {
            async search(...args) {
                const started = performance.now();
                try { return await super.search(...args); } finally { searchTime += performance.now() - started; }
            }
        }
        const batches = [];
        const knight = createPersonality('Knight fan', personalityPresets.knight.weights);
        const binprop = createPersonality('Knight fan + BinProp', { ...personalityPresets.knight.weights,
            ...Object.fromEntries(motifs.map(id => [id, 60])) });
        for(const [label, profile, lanes] of [['basic, 2 boards', knight, 2], ['basic, 4 boards', knight, 4],
            ['BinProp, 4 boards', binprop, 4], ['A/B basic vs BinProp, 4 boards', binprop, 4, knight]].slice(0, options.skipBatches ? 0 : 4)) {
            const baselineProfile = label.startsWith('A/B') ? knight : null;
            searchTime = 0;
            const started = performance.now();
            const result = await playPersonalityBatch(profile, { games:options.games, depth:5, lanes, Engine:TimedEngine,
                baselineProfile, random:() => 0.5 });
            const wall = (performance.now() - started) / 1000;
            const plies = result.games.reduce((sum, game) => sum + (game.pgn.match(/\d+\./g)?.length || 0) * 2, 0);
            batches.push({ label, games:options.games, lanes, wallSeconds:wall, searchSecondsPerLane:searchTime / 1000 / lanes,
                otherSeconds:wall - searchTime / 1000 / lanes, approxPlies:plies, choices:result.choices, changed:result.changed });
        }
        let fit = null;
        if(!options.skipFit) {
            const stages = [];
            let stage = null;
            const PolicyEngine = options.maia ? class extends (await import('/tools/booksmith/personalityMaia.js')).PersonalityMaia {
                constructor() { super({ provider:navigator.gpu ? 'webgpu' : 'wasm' }); }
            } : null;
            const started = performance.now();
            const result = await estimatePersonality(text, player, { Engine:PersonalityEngine, PolicyEngine,
                maxSamples:options.moves, evaluationMoves:options.evaluation, fitDepth:options.fitDepth, fitSettings:true,
                onProgress:progress => {
                    if(progress.stage !== stage?.name) {
                        if(stage) stage.seconds = (performance.now() - stage.started) / 1000;
                        stage = { name:progress.stage, started:performance.now() };
                        stages.push(stage);
                    }
                } });
            if(stage) stage.seconds = (performance.now() - stage.started) / 1000;
            fit = { wallSeconds:(performance.now() - started) / 1000, training:result.report.training,
                heldout:result.report.heldout, match:result.report.match, depth:result.report.depth, lanes:result.report.lanes,
                timings:result.report.timings,
                stages:stages.map(({ name, seconds }) => ({ name, seconds })).filter(item => item.seconds > 0.05) };
        }
        return { batches, fit, cores:navigator.hardwareConcurrency };
    }, { text, player, options });
    if(cdp) {
        const { profile } = await cdp.send('Profiler.stop'), self = new Map(), step = (profile.endTime - profile.startTime) / profile.samples.length / 1000;
        const byId = new Map(profile.nodes.map(node => [node.id, node]));
        for(const id of profile.samples) {
            const { functionName, url:script, lineNumber } = byId.get(id).callFrame;
            const key = ` :`;
            self.set(key, (self.get(key) || 0) + step);
        }
        console.table([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, ms]) => ({ name, ms:Math.round(ms) })));
    }
    const output = value('output', '');
    if(output) writeFileSync(resolve(output), JSON.stringify({ options, ...report }, null, 2) + '\n');
    console.table(report.batches);
    if(report.fit) { console.table(report.fit.stages); console.log(JSON.stringify({ ...report.fit, stages:undefined }, null, 1)); }
} finally {
    await browser.close();
    server.closeAllConnections?.();
    await new Promise(resolveClose => server.close(resolveClose));
}
