import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

const [file, player, ...flags] = process.argv.slice(2);
if(!file || !player) throw new Error('Usage: node tests\\personality-fit-study.mjs games.pgn player [--moves=6000] [--evaluation=3000] [--fit-depth] [--depth=5] [--lanes=N] [--binprop] [--output=report.json]');
const value = (name, fallback) => flags.find(flag => flag.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const text = readFileSync(resolve(file), 'utf8');
const options = { maxSamples:Number(value('moves', 6000)), evaluationMoves:Number(value('evaluation', 3000)),
    fitDepth:flags.includes('--fit-depth'), fitSettings:flags.includes('--fit-settings') || flags.includes('--fit-depth'),
    focus:value('focus', 'middlegame'), binprop:flags.includes('--binprop'),
    compareMaia:flags.includes('--compare-maia') || flags.includes('--compare-fusion'), compareFusion:flags.includes('--compare-fusion'),
    engineSettings:{ engine:value('engine', flags.includes('--compare-fusion') ? 'stockfish-18-lite-single' : 'stockfish-17-lite-single'),
        threads:Number(value('threads', 1)), hashMb:Number(value('hash', flags.includes('--compare-fusion') ? 32 : 16)) },
    searchLimits:flags.some(flag => flag.startsWith('--nodes=')) ? { nodes:Number(value('nodes')) }
        : flags.some(flag => flag.startsWith('--time=')) ? { movetimeMs:Number(value('time')) } : null,
    ...(value('depth') ? { depth:Number(value('depth')) } : {}), ...(value('lanes') ? { lanes:Number(value('lanes')) } : {}),
    tolerance:Number(value('loss', 200)), maiaProvider:value('maia-provider', 'wasm'), maiaBatch:Number(value('maia-batch', 32)),
    ...(flags.includes('--board') ? { contextModels:[{ version:3, board:true, hidden:32 }] } : {}) };
const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
let browser;
try {
    browser = await chromium.launch(options.maiaProvider === 'webgpu'
        ? { headless:false, args:['--enable-unsafe-webgpu'] } : {});
    const page = await browser.newPage();
    await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
    await page.route('https://**', route => route.abort());
    await page.goto(`${url}/tools/booksmith/personality/`);
    await page.exposeFunction('studyProgress', progress => {
        if(progress.completed === 1 || progress.completed === progress.total || progress.completed % 100 === 0)
            console.error(`${progress.stage}: ${progress.completed}/${progress.total}`);
    });
    const result = await page.evaluate(async ({ text, player, options }) => {
        const { estimatePersonality } = await import('/tools/booksmith/personalityGames.js');
        const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
        const Maia = options.compareMaia ? (await import('/tools/booksmith/personalityMaia.js')).PersonalityMaia : null;
        const PolicyEngine = Maia ? class extends Maia {
            constructor() { super({ provider:options.maiaProvider, batchSize:options.maiaBatch }); }
        } : null;
        const { profile, report } = await estimatePersonality(text, player, { ...options, Engine:PersonalityEngine,
            PolicyEngine, onProgress:progress => window.studyProgress(progress) });
        return { protocol:{ options, independentGames:true, target:'Held-out move agreement, not playing strength' }, profile, report };
    }, { text, player, options });
    const output = value('output', '');
    if(output) writeFileSync(resolve(output), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result.report, null, 2));
} finally {
    await browser?.close();
    await new Promise(resolveClose => server.close(resolveClose));
}
