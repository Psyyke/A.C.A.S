import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';
import { createPersonality, encodePersonality, decodePersonality, moveFeatures, rankPersonality, preparePersonalityPosition, rankPreparedPersonality } from '../app/assets/js/personality/personality.js';
import { personalityRules, personalityPresets } from '../app/assets/js/personality/rules.js';
import { parsePersonalitySetting, rankProfileMoves } from '../app/assets/js/personality/profile.js';
import { estimatePersonality, playPersonalityBatch } from '../tools/booksmith/personalityGames.js';
import { readWorkspace, writeWorkspace } from '../tools/booksmith/workspace.js';
import { startFen, readGames } from '../tools/booksmith/book.js';
import { gameYears, periodGames } from '../tools/booksmith/personalityGamePeriods.js';
import { startServer } from './maia-elo/serve.mjs';
import { buildUserscript } from './elo-tool/userscriptHarness.mjs';
import { estimateStageSeconds } from '../tools/booksmith/personalityAutofit.js';
import { PersonalityEngine, validatePersonalityEngineSettings } from '../app/assets/js/personality/engine.js';
import { personalityTrainingMatrix, personalityChoiceLoss, fitPersonalityWeights, personalityChoiceTemperature } from '../tools/booksmith/personalityFit.js';
import { matrixBoard, matrixMove, matrixFen, attackMatrix } from '../app/assets/js/personality/boardFeatures.js';
import { chess as binChess } from '../app/assets/engines/pena-v2/binprop-chess.js';
import { personalityContextInputs, personalityBoardInputs, contextModelBias, contextModelInputs, candidateEngineInputs } from '../app/assets/js/personality/contextModel.js';
import { personalityModelMatrix, personalityModelLoss, fitPersonalityModel } from '../tools/booksmith/personalityModelFit.js';
import { playedMoveCategories, fitMistakeRates, mistakeSelectionWeights, mistakeBucket, selectMistakeCandidate } from '../app/assets/js/personality/mistakes.js';
import { positions as personalityPositions } from '../app/assets/engines/pena-v2/tests/binprop-benchmark.mjs';

const knight = () => createPersonality('Knight', personalityPresets.knight.weights);
const inputGames = Array.from({ length: 10 }, (_, index) =>
    `[White "Hero"]\n[Black "Other ${index}"]\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 *`).join('\n\n');
const setPersonalityDepth = (page, depth) => page.locator('#personality-rule-depth').evaluate((input, value) => {
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
}, depth);

test('PBIN roundtrip preserves future rules and PGN repertoire while rejecting corruption and invalid data', () => {
    const profile = knight();
    profile.weights['future:rule'] = 73;
    profile.repertoire = [[startFen.split(' ').slice(0, 4).join(' '), [['g1f3', 3], ['e2e4', 1]]]];
    const encoded = encodePersonality(profile);
    assert.deepEqual(decodePersonality(encoded), profile);
    const padded = new Uint8Array(encoded.length + 10);
    padded.set(encoded, 3);
    assert.deepEqual(decodePersonality(padded.subarray(3, encoded.length + 3)), profile);
    for(const offset of [0, 8, 12, 20, encoded.length - 1]) {
        const broken = encoded.slice(); broken[offset] ^= 0xff;
        assert.throws(() => decodePersonality(broken));
    }
    assert.throws(() => decodePersonality('invalid'));
    for(const tolerance of [301, 1000]) {
        const expanded = { ...profile, tolerance };
        assert.deepEqual(decodePersonality(encodePersonality(expanded)), expanded);
    }
    assert.throws(() => encodePersonality({ ...profile, tolerance: 1001 }));
    assert.throws(() => encodePersonality({ ...profile, engineWeight: -1 }));
    assert.throws(() => encodePersonality({ ...profile, engineWeight: 101 }));
    for(const depth of [1, 2, 18]) assert.equal(decodePersonality(encodePersonality({ ...profile, depth })).depth, depth);
    for(const depth of [0, 19, 2.5]) assert.throws(() => encodePersonality({ ...profile, depth }));
    const older = { ...profile };
    delete older.engineWeight;
    assert.deepEqual(decodePersonality(encodePersonality(older)), older);
    assert.throws(() => encodePersonality({ ...profile, repertoire:[['bad fen', [['g1f3', 1]]]] }));
    assert.throws(() => encodePersonality({ ...profile, repertoire:[['position', [['badmove', 1]]]] }));
    assert.throws(() => parsePersonalitySetting('{'));
});

test('Auto-fit selects depth on validation games and uses it for the held-out report', async () => {
    const chosen = new Map(), chess = new Chess(), searches = [];
    for(const san of ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2']) {
        const fen = chess.fen(), move = chess.move(san);
        chosen.set(fen, move.from + move.to + (move.promotion || ''));
    }
    class DepthEngine {
        async search(fen, { depth }) {
            searches.push(depth);
            const moves = new Chess(fen).moves({ verbose:true }).map(move => move.from + move.to + (move.promotion || ''));
            const correct = chosen.get(fen), other = moves.find(move => move !== correct);
            return (depth === 3 ? [correct, other] : [other, correct]).map(code => ({ code, cp:0, mate:null }));
        }
        close() {}
    }
    const result = await estimatePersonality(inputGames, 'Hero', { Engine:DepthEngine, maxSamples:80, fitDepth:true });
    assert.equal(result.profile.depth, 3);
    assert.equal(result.report.depth, 3);
    assert.equal(result.report.depthRating, null);
    assert.equal(result.report.depthStart, 5);
    assert.equal(result.report.match, 1);
    assert.deepEqual([...new Set(searches)], [5, 2, 1, 3, 4, 6, 8]);
    class LowestDepthEngine extends DepthEngine {
        async search(fen, options) { return super.search(fen, { ...options, depth:options.depth === 1 ? 3 : 2 }); }
    }
    const lowest = await estimatePersonality(inputGames, 'Hero', { Engine:LowestDepthEngine, maxSamples:80, fitDepth:true });
    assert.equal(lowest.profile.depth, 1);
    assert.equal(decodePersonality(encodePersonality(lowest.profile)).depth, 1);
    const fixedLowest = await estimatePersonality(inputGames, 'Hero', { Engine:LowestDepthEngine, maxSamples:80, depth:1 });
    assert.equal(fixedLowest.report.depth, 1);
    class TieEngine extends DepthEngine {
        async search(fen, options) { return super.search(fen, { ...options, depth:3 }); }
    }
    const tied = await estimatePersonality(inputGames, 'Hero', { Engine:TieEngine, maxSamples:80, fitDepth:true });
    assert.equal(tied.profile.depth, 5);
    const controller = new AbortController();
    let closed = false;
    class StoppedEngine extends DepthEngine { close() { closed = true; } }
    await assert.rejects(estimatePersonality(inputGames, 'Hero', { Engine:StoppedEngine, maxSamples:80, fitDepth:true,
        signal:controller.signal, onProgress:progress => { if(progress.stage.startsWith('Comparing depth ')) controller.abort(); } }), { name:'AbortError' });
    assert.equal(closed, true);
});

test('Auto-fit starts near the selected player rating and compares nearby depths', async () => {
    const chosen = new Map(), chess = new Chess(), searches = [];
    for(const san of ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2']) {
        const fen = chess.fen(), move = chess.move(san);
        chosen.set(fen, move.from + move.to + (move.promotion || ''));
    }
    let bestDepth = 9;
    class RatedEngine {
        async search(fen, { depth }) {
            searches.push(depth);
            const moves = new Chess(fen).moves({ verbose:true }).map(move => move.from + move.to + (move.promotion || ''));
            const correct = chosen.get(fen), other = moves.find(move => move !== correct);
            return (depth === bestDepth ? [correct, other] : [other, correct]).map(code => ({ code, cp:0, mate:null }));
        }
        close() {}
    }
    const games = Array.from({ length:10 }, (_, index) => {
        const white = index % 2 === 0;
        const rating = [0, 1, 2, 5, 6].includes(index) ? '3200' : index === 3 ? '?' : '2500';
        return `[White "${white ? 'Hero' : `Other ${index}`}"]\n[Black "${white ? `Other ${index}` : 'Hero'}"]`
            + `\n[WhiteElo "${white ? rating : '800'}"]\n[BlackElo "${white ? '800' : rating}"]`
            + '\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 *';
    }).join('\n\n');
    const options = { Engine:RatedEngine, maxSamples:80, fitDepth:true, contextModels:[] };
    const result = await estimatePersonality(games, 'Hero', options);
    assert.equal(result.report.depthRating, 2500);
    assert.equal(result.report.depthStart, 8);
    assert.equal(result.profile.depth, 9);
    assert.deepEqual([...new Set(searches)], [8, 7, 9, 6, 10]);
    for(const [rating, expected, depths] of [
        [1000, 2, [2, 1, 3, 4]], [1600, 3, [3, 2, 4, 1, 5]], [2000, 5, [5, 4, 6, 3, 7]],
        [2700, 10, [10, 9, 11, 8, 12]], [2900, 14, [14, 13, 15, 12, 16]], [3100, 18, [18, 17, 16]]
    ]) {
        searches.length = 0;
        bestDepth = expected;
        const ratedGames = inputGames.replaceAll('[White "Hero"]', `[White "Hero"]\n[WhiteElo "${rating}"]`);
        const fitted = await estimatePersonality(ratedGames, 'Hero', options);
        assert.equal(fitted.report.depthStart, expected);
        assert.equal(fitted.profile.depth, expected);
        assert.deepEqual([...new Set(searches)], depths);
    }
});

test('budgeted Auto-fit saves an estimated depth only from training player ratings', async () => {
    const trainingRatings = { 2:800, 3:1200, 4:1600, 7:2000, 8:2400, 9:2800 };
    const games = withRatings => Array.from({ length:10 }, (_, index) => {
        const white = index % 2 === 0;
        const rating = index in trainingRatings ? (withRatings ? trainingRatings[index] : '?') : 3100;
        return `[White "${white ? 'Hero' : `Other ${index}`}"]\n[Black "${white ? `Other ${index}` : 'Hero'}"]`
            + `\n[WhiteElo "${white ? rating : '500'}"]\n[BlackElo "${white ? '500' : rating}"]`
            + '\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 *';
    }).join('\n\n');
    let expectedLimits;
    class BudgetEngine {
        async search(fen, options) {
            assert.equal(options.depth, undefined);
            assert.deepEqual(options.limits, expectedLimits);
            this.lastSearch = { achievedDepth:6 };
            return new Chess(fen).moves({ verbose:true }).slice(0, 2)
                .map(move => ({ code:move.from + move.to + (move.promotion || ''), cp:0, mate:null }));
        }
        close() {}
    }
    for(const limits of [{ nodes:100000 }, { nodes:1000000 }, { movetimeMs:250 }]) {
        expectedLimits = limits;
        const fitted = await estimatePersonality(games(true), 'Hero', {
            Engine:BudgetEngine, maxSamples:40, contextModels:[], searchLimits:limits
        });
        assert.equal(fitted.profile.depth, 4);
        assert.equal(decodePersonality(encodePersonality(fitted.profile)).depth, 4);
        assert.equal(fitted.report.estimatedDepth, 4);
        assert.equal(fitted.report.depthRating, 1800);
        assert.equal(fitted.report.depth, null);
        assert.deepEqual(fitted.report.recommendation.settings.limits, limits);
        assert.equal(fitted.report.recommendation.settings.depth, null);
        assert.deepEqual(fitted.report.achievedDepth, { min:6, max:6, mean:6 });
    }
    const unrated = await estimatePersonality(games(false), 'Hero', {
        Engine:BudgetEngine, maxSamples:40, contextModels:[], searchLimits:expectedLimits
    });
    assert.equal(unrated.profile.depth, undefined);
    assert.equal(unrated.report.estimatedDepth, undefined);
    assert.equal(unrated.report.depthRating, undefined);
});

test('depth slider persists and controls board analysis and test games', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        for(const width of [375, 1280]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.locator('#personality-main-controls').evaluate(container => {
                const depth = container.children[0].getBoundingClientRect();
                const influence = container.children[1].getBoundingClientRect();
                const input = container.querySelector('#personality-rule-depth').getBoundingClientRect();
                return { depth:depth.toJSON(), influence:influence.toJSON(), input:input.toJSON(), scroll:document.documentElement.scrollWidth };
            });
            assert.ok(layout.depth.bottom <= layout.influence.top && layout.input.width > 0 && layout.input.right <= width
                && layout.scroll <= width + 1, JSON.stringify({ width, layout }));
        }
        await page.setViewportSize({ width:375, height:800 });
        await setPersonalityDepth(page, 18);
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '18');
        await setPersonalityDepth(page, 1);
        await page.waitForFunction(() => /^Depth 1\b/.test(document.querySelector('#personality-analysis-status').textContent), null, { timeout:30000 });
        const fusionDepth = await page.evaluate(async () => {
            const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
            const engine = new PersonalityEngine({ engine:'stockfish-18-lite-single' });
            try {
                const candidates = await engine.search('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
                    { amount:16, depth:1 });
                return { count:candidates.length, depth:engine.lastSearch.achievedDepth };
            } finally { engine.close(); }
        });
        assert.deepEqual(fusionDepth, { count:16, depth:1 });
        await page.locator('#saved-status').getByText('Saved in this browser', { exact:true }).waitFor();
        await page.reload();
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '1');
        const download = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        const chunks = [];
        for await(const chunk of await (await download).createReadStream()) chunks.push(chunk);
        assert.equal(decodePersonality(Buffer.concat(chunks)).depth, 1);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.depthWorker = { postMessage(message) { window.depthRequest = message; }, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.evaluate(() => window.depthRequest.options.depth), 1);
        await page.evaluate(() => window.depthWorker.onmessage({ data:{ type:'stopped' } }));
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality intro heading stays in place while Whisper loads', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    let releaseFont;
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        const fontGate = new Promise(resolve => { releaseFont = resolve; });
        let fontRequested;
        const requested = new Promise(resolve => { fontRequested = resolve; });
        await page.route('**/Whisper-Regular.ttf', async route => {
            fontRequested(); await fontGate; await route.continue();
        });
        await page.goto(`${url}/tools/booksmith/personality/`, { waitUntil:'domcontentloaded' });
        await requested;
        await page.evaluate(() => Promise.all([
            document.fonts.load('600 15px "Mona Sans"'), document.fonts.load('500 15px Rubik')
        ]));
        const layout = () => page.evaluate(() => {
            const title = document.querySelector('.personality-intro-title');
            const intro = document.querySelector('.personality-intro');
            const range = document.createRange(); range.selectNodeContents(title);
            return { title:title.getBoundingClientRect().toJSON(), intro:intro.getBoundingClientRect().toJSON(),
                text:range.getBoundingClientRect().toJSON(), font:getComputedStyle(title).fontFamily,
                fontSize:parseFloat(getComputedStyle(title).fontSize),
                stroke:getComputedStyle(title).webkitTextStrokeWidth, scroll:document.documentElement.scrollWidth };
        });
        const before = await layout();
        releaseFont();
        await page.evaluate(() => document.fonts.ready);
        const after = await layout();
        assert.equal(await page.locator('.personality-intro-title').textContent(), 'Personalized books');
        assert.equal(await page.title(), 'Chess Personality Books / A.C.A.S');
        assert.match(await page.locator('meta[name="description"]').getAttribute('content'), /chess personalities/i);
        assert.equal(after.font, '"PBookSmith Whisper", cursive');
        assert.equal(after.stroke, '0.5px');
        assert.ok(Math.abs(before.title.top - after.title.top) < 0.1
            && Math.abs(before.intro.top - after.intro.top) < 0.1
            && Math.abs(before.title.height - after.title.height) < 0.1, JSON.stringify({ before, after }));
        for(const width of [1280, 375, 256, 200]) {
            await page.setViewportSize({ width, height:800 });
            const state = await layout();
            const gap = state.intro.top - state.title.bottom + state.fontSize * 0.1;
            assert.ok(gap >= 6 && gap <= 8 && state.fontSize > Math.min(40, Math.max(24, width * 0.1))
                && state.text.left >= 0 && state.text.right <= width && state.scroll <= width + 1,
            JSON.stringify({ width, state }));
        }
    } finally { releaseFont?.(); await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality page saves into the shared BookSmith workspace', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        assert.equal(new URL(page.url()).search, '');
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://acaschess.com/tools/booksmith/personality/');
        assert.equal(await page.locator('h1 > span').textContent(), 'PBookSmith');
        assert.deepEqual(await page.locator('.personality-title-prefix').evaluate(prefix => ({
            font:getComputedStyle(prefix).fontFamily, weight:getComputedStyle(prefix).fontWeight,
            size:getComputedStyle(prefix).fontSize, stroke:getComputedStyle(prefix).webkitTextStrokeWidth
        })), { font:'Whisper, cursive', weight:'700', size:'60px', stroke:'0.5px' });
        assert.equal(await page.locator('.personality-intro a').getAttribute('href'), '#autofit-panel');
        await page.locator('#personality-preset').selectOption('knight');
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');

        const openingPage = await context.newPage();
        await openingPage.route('https://**', route => route.abort());
        await openingPage.goto(`${url}/tools/booksmith/`);
        await openingPage.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        const downloadEvent = openingPage.waitForEvent('download');
        await openingPage.locator('#backup-workspace').click();
        const chunks = [];
        for await(const chunk of await (await downloadEvent).createReadStream()) chunks.push(chunk);
        const backup = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        assert.equal(backup.personality.name, 'Knight fan');
        assert.equal(backup.personality.weights.knight, 100);
        await context.close();
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality learning links to Auto-fit without a Wrapped page', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:800 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/`);
        assert.equal(await page.locator('a[href="wrapped/"]').count(), 0);
        assert.equal((await page.request.get(`${url}/tools/wrapped/`)).status(), 404);
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#clear-all:not([disabled])').waitFor();
        await page.locator('.personality-intro a').click();
        assert.equal(await page.locator('#autofit-panel').evaluate(panel => panel.open), true);
        assert.equal(await page.locator('#autofit-player').isVisible(), true);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality page keeps PBIN import and clear workspace actions', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#clear-all').waitFor({ state:'visible' });
        assert.equal(await page.locator('#backup-workspace, #restore-workspace').count(), 0);
        await page.evaluate(() => new Promise((resolve, reject) => {
            const request = indexedDB.open('A.C.A.S-BookSmith', 1);
            request.onsuccess = () => {
                const db = request.result, transaction = db.transaction('state', 'readwrite');
                transaction.objectStore('state').put({
                    mode:'blend', orientation:'black', active:'seed',
                    layers:[{ id:'seed', name:'Opening book', color:'#60aaa5', enabled:true,
                        book:new Map([['0000000000000000', new Map([['e2e4', 42]])]]) }]
                }, 'stack');
                transaction.oncomplete = () => { db.close(); resolve(); };
                transaction.onabort = () => reject(transaction.error);
            };
            request.onerror = () => reject(request.error);
        }));
        await page.reload();
        await page.locator('#personality-preset').selectOption('knight');
        const downloadPromise = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        const chunks = [];
        for await(const chunk of await (await downloadPromise).createReadStream()) chunks.push(chunk);
        await page.locator('#personality-preset').selectOption('default');
        await page.locator('#personality-import').setInputFiles({
            name:'personality.pbin', mimeType:'application/octet-stream', buffer:Buffer.concat(chunks)
        });
        await page.waitForFunction(() => document.querySelector('#personality-title').value === 'Knight fan');
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        const stored = () => page.evaluate(() => new Promise((resolve, reject) => {
            const request = indexedDB.open('A.C.A.S-BookSmith', 1);
            request.onsuccess = () => {
                const db = request.result, transaction = db.transaction('state');
                const get = transaction.objectStore('state').get('stack');
                get.onsuccess = () => resolve({ name:get.result.personality?.name ?? null, book:get.result.layers[0].name });
                get.onerror = () => reject(get.error);
                transaction.oncomplete = () => db.close();
            };
            request.onerror = () => reject(request.error);
        }));
        page.once('dialog', dialog => dialog.dismiss());
        await page.locator('#clear-all').click();
        assert.deepEqual(await stored(), { name:'Knight fan', book:'Opening book' });
        await page.locator('#personality-preset').selectOption('default');
        page.once('dialog', dialog => dialog.accept());
        await page.locator('#clear-all').click();
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser'
            && document.querySelector('#clear-all').disabled === false);
        assert.deepEqual(await stored(), { name:null, book:'My book' });
        await page.locator('body').click({ position:{ x:1, y:1 } });
        await page.keyboard.press('Control+z');
        await page.waitForFunction(() => document.querySelector('#personality-title').value === 'Default');
        assert.deepEqual(await stored(), { name:'Default', book:'Opening book' });
        await page.keyboard.press('Control+Shift+z');
        await page.waitForFunction(() => document.querySelector('#clear-all').disabled === false);
        assert.deepEqual(await stored(), { name:null, book:'My book' });
        await page.reload();
        await page.locator('#clear-all').waitFor({ state:'visible' });
        assert.deepEqual(await stored(), { name:null, book:'My book' });

        for(const width of [1280, 375, 256, 200]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.locator('#clear-all').evaluate(element => {
                const rect = element.getBoundingClientRect();
                return { left:rect.left, right:rect.right, width:rect.width, scroll:document.documentElement.scrollWidth };
            });
            assert.ok(layout.scroll <= width + 1 && layout.left >= 0 && layout.right <= width && layout.width > 0,
                JSON.stringify({ width, layout }));
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

function checksum(bytes) {
    let crc = 0xffffffff;
    for(const byte of bytes) {
        crc ^= byte;
        for(let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
test('legacy preferences apply footer multipliers, preserve phase flags and validate headers', () => {
    const bytes = new Uint8Array(476), view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('LLYPBIN\0'));
    view.setUint16(8, 0x0200, true);
    bytes.set(new TextEncoder().encode('Legacy'), 12);
    bytes[67] = 50; bytes[177] = 255; bytes[182] = 255;
    view.setUint32(384, checksum(bytes.subarray(0, 384)), true);
    view.setUint32(388, 0x45554c52, true);
    for(let index = 0; index < 40; index++) view.setInt16(392 + index * 2, index === 2 ? -1000 : 1000, true);
    view.setUint32(472, checksum(bytes.subarray(388, 472)), true);
    const decoded = decodePersonality(bytes);
    assert.equal(decoded.weights.checks, -50);
    assert.deepEqual(decoded.phases, [100, 100, 100]);
    assert.equal(decoded.legacy.ruleWeights.length, 40);
    assert.match(decoded.legacy.notice, /approximately/);
    bytes[48] = 2;
    view.setUint32(384, checksum(bytes.subarray(0, 384)), true);
    assert.throws(() => decodePersonality(bytes), /header/);
});

test('engine loading failures, incomplete sets and cancellation reject and release their workers', async () => {
    const workers = [];
    class WorkerMock {
        constructor() { workers.push(this); }
        postMessage(command) {
            if(command === 'uci') queueMicrotask(() => this.onmessage({ data:'uciok' }));
            if(command === 'isready') queueMicrotask(() => this.onmessage({ data:'readyok' }));
        }
        terminate() { this.closed = true; }
    }
    const engine = new PersonalityEngine({ WorkerClass:WorkerMock });
    const pending = engine.search(startFen, { amount:2 });
    await engine.ready; await Promise.resolve();
    engine.message('info depth 2 multipv 1 score cp 10 pv e2e4');
    engine.message('bestmove e2e4');
    await assert.rejects(pending, /complete candidate/);
    assert.ok(workers[0].closed);
    const next = new PersonalityEngine({ WorkerClass:WorkerMock }), controller = new AbortController();
    const search = next.search(startFen, { signal:controller.signal });
    controller.abort();
    await assert.rejects(search, { name:'AbortError' });
    assert.ok(workers[1].closed);
    const failed = new PersonalityEngine({ WorkerClass:WorkerMock });
    workers[2].onerror({ message:'Loading failed' });
    await assert.rejects(failed.search(startFen), /Loading failed/);
    assert.ok(workers[2].closed);
    const complete = new PersonalityEngine({ WorkerClass:WorkerMock });
    const result = complete.search(startFen, { amount:1, depth:5 });
    await complete.ready; await Promise.resolve();
    complete.message('info depth 5 multipv 1 score cp 30 pv e2e4 e7e5 g1f3');
    complete.message('bestmove e2e4');
    assert.deepEqual((await result)[0].pv, ['e2e4', 'e7e5', 'g1f3']);
    complete.close();
});

test('engine runtime validates settings, limits and positions before allocating or searching', async () => {
    const single = { wasm:true, simd:true, isolated:false, sharedMemory:false, hardwareConcurrency:8 };
    const shared = { ...single, isolated:true, sharedMemory:true };
    assert.equal(validatePersonalityEngineSettings({ engine:'auto' }, single).engine, 'stockfish-19-lite-single');
    assert.equal(validatePersonalityEngineSettings({ engine:'auto' }, shared).threads, 2);
    assert.throws(() => validatePersonalityEngineSettings({ engine:'stockfish-19' }, single), /COOP\/COEP/);
    for(const settings of [{ threads:2 }, { hashMb:0 }, { engine:'gpu' }, { searchTimeoutMs:NaN }, { hash:64 }])
        assert.throws(() => validatePersonalityEngineSettings(settings, single));
    class WorkerMock {
        postMessage(command) {
            if(command === 'uci') queueMicrotask(() => this.onmessage({ data:'uciok' }));
            if(command === 'isready') queueMicrotask(() => this.onmessage({ data:'readyok' }));
        }
        terminate() {}
    }
    const engine = new PersonalityEngine({ WorkerClass:WorkerMock });
    for(const options of [{ depth:0 }, { amount:21 }, { limits:{} }, { limits:{ nodes:0 } },
        { limits:{ nodes:50, movetimeMs:10 } }, { limits:{ time:10 } }, { timeoutMs:0 }])
        await assert.rejects(engine.search(startFen, options));
    await assert.rejects(engine.search('invalid'), /FEN/);
    await assert.rejects(engine.search('8/8/8/8/8/8/8/4K3 w - - 0 1', { amount:1 }), /king/);
    await assert.rejects(engine.search(startFen + '\ngo infinite'), /FEN/);
    engine.close();
});

test('engine runtime exact depth rejects early bestmove and duplicate or bound-only candidate sets', async () => {
    class WorkerMock {
        postMessage(command) {
            if(command === 'uci') queueMicrotask(() => this.onmessage({ data:'uciok' }));
            if(command === 'isready') queueMicrotask(() => this.onmessage({ data:'readyok' }));
        }
        terminate() { this.closed = true; }
    }
    for(const kind of ['depth', 'duplicate', 'bound']) {
        const engine = new PersonalityEngine({ WorkerClass:WorkerMock });
        const pending = engine.search(startFen, { depth:6, amount:kind === 'depth' ? 1 : 2 });
        await engine.ready; await Promise.resolve();
        engine.message(`info depth ${kind === 'depth' ? 5 : 6} multipv 1 score cp 30 pv e2e4`);
        if(kind !== 'depth') engine.message(`info depth 6 multipv 2 score cp 20 ${kind === 'bound' ? 'lowerbound ' : ''}pv e2e4`);
        engine.message('bestmove e2e4');
        await assert.rejects(pending, kind === 'depth' ? /requested depth 6/ : /complete candidate/);
        assert.ok(engine.worker.closed);
    }
});

test('engine runtime preserves hash, reports bounded achieved depth and rejects competing searches safely', async () => {
    class WorkerMock {
        commands = [];
        postMessage(command) {
            this.commands.push(command);
            if(command === 'uci') queueMicrotask(() => this.onmessage({ data:'uciok' }));
            if(command === 'isready') queueMicrotask(() => this.onmessage({ data:'readyok' }));
        }
        terminate() { this.closed = true; }
    }
    const engine = new PersonalityEngine({ WorkerClass:WorkerMock, hashMb:64 });
    const first = engine.search(startFen, { amount:2, limits:{ nodes:1000 }, newGame:false });
    const controller = new AbortController();
    await assert.rejects(engine.search(startFen, { signal:controller.signal }), /already running/);
    controller.abort();
    await engine.ready; await Promise.resolve();
    engine.message('info depth 3 multipv 1 score cp 30 nodes 1000 pv e2e4 e7e5');
    engine.message('info depth 3 multipv 2 score cp 20 nodes 1000 pv d2d4 d7d5');
    engine.message('info depth 4 multipv 1 score cp 35 nodes 1024 pv e2e4');
    engine.message('info depth 4 multipv 2 score cp 30 lowerbound nodes 1040 pv d2d4');
    engine.message('bestmove e2e4');
    assert.deepEqual((await first).map(move => move.depth), [3, 3]);
    assert.equal(engine.lastSearch.achievedDepth, 3);
    assert.deepEqual(engine.lastSearch.limits, { nodes:1000 });
    assert.equal(engine.lastSearch.nodes, 1040);
    assert.ok(engine.worker.commands.includes('go nodes 1000'));
    assert.ok(engine.worker.commands.includes('setoption name Hash value 64'));
    assert.ok(!engine.worker.commands.includes('ucinewgame'));
    const second = engine.search(startFen, { amount:1, depth:2, newGame:true });
    await Promise.resolve();
    engine.message('info depth 2 score cp 10 pv e2e4');
    engine.message('bestmove e2e4');
    await second;
    assert.equal(engine.worker.commands.filter(command => command === 'ucinewgame').length, 1);
    const capped = engine.search(startFen, { amount:1, depth:8, limits:{ movetimeMs:100 } });
    await Promise.resolve();
    engine.message('info depth 2 score cp 10 pv e2e4');
    engine.message('bestmove e2e4');
    assert.equal((await capped)[0].depth, 2);
    assert.ok(engine.worker.commands.includes('go depth 8 movetime 100'));
    assert.equal(engine.lastSearch.requestedDepth, 8);
    engine.close();
});

test('engine runtime loading/search timeouts and transport failures terminate and reject', async () => {
    class WorkerMock {
        postMessage(command) {
            if(command === 'uci') queueMicrotask(() => this.onmessage({ data:'uciok' }));
            if(command === 'isready') queueMicrotask(() => this.onmessage({ data:'readyok' }));
        }
        terminate() { this.closed = true; }
    }
    const engine = new PersonalityEngine({ WorkerClass:WorkerMock, searchTimeoutMs:10 });
    await assert.rejects(engine.search(startFen), /search timed out/);
    assert.ok(engine.worker.closed);
    class LoadingWorker extends WorkerMock { postMessage() {} }
    const loading = new PersonalityEngine({ WorkerClass:LoadingWorker, loadTimeoutMs:10 });
    await assert.rejects(loading.search(startFen), /loading timed out/);
    assert.ok(loading.worker.closed);
    class ThrowingWorker extends WorkerMock {
        postMessage(command) { if(command.startsWith('go ')) throw new Error('Transport failed'); super.postMessage(command); }
    }
    const failed = new PersonalityEngine({ WorkerClass:ThrowingWorker });
    await assert.rejects(failed.search(startFen), /Transport failed/);
    assert.ok(failed.worker.closed);
    const diagnostic = new PersonalityEngine({ WorkerClass:WorkerMock });
    const search = diagnostic.search(startFen);
    await diagnostic.ready; await Promise.resolve();
    diagnostic.message('info string CRITICAL ERROR: Command position failed. Reason: Unsupported position');
    await assert.rejects(search, /Unsupported position/);
    assert.ok(diagnostic.worker.closed);
});

test('engine runtime browsers run complete single/multi candidates with honest limits and isolation errors', async () => {
    const previous = process.env.ISOLATE;
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless:true });
    const cdp = await browser.newBrowserCDPSession();
    try {
        for(const isolated of [false, true]) {
            process.env.ISOLATE = isolated ? '1' : '0';
            const page = await browser.newPage();
            await page.goto(`${url}/tools/booksmith/`);
            const result = await page.evaluate(async () => {
                const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
                const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
                const runs = [];
                for(const options of [{}, { engine:'auto' }]) {
                    const engine = new PersonalityEngine(options);
                    try {
                        const exact = await engine.search(fen, { amount:8, depth:8 });
                        const bounded = await engine.search(fen, { amount:8, limits:{ nodes:30000 } });
                        const metadata = engine.lastSearch;
                        let freshStable = null;
                        if(!options.engine) {
                            const repeat = await engine.search(fen, { amount:8, depth:8 });
                            freshStable = JSON.stringify(repeat) === JSON.stringify(exact);
                        }
                        runs.push({ engine:engine.settings.engine, threads:engine.settings.threads,
                            exact:exact.map(move => ({ code:move.code, depth:move.depth })),
                            bounded:bounded.map(move => ({ code:move.code, depth:move.depth })), metadata, freshStable });
                    } finally { engine.close(); }
                }
                let isolationError = null;
                if(!crossOriginIsolated) {
                    try { new PersonalityEngine({ engine:'stockfish-19', threads:2 }); }
                    catch(error) { isolationError = error.message; }
                }
                const failures = [];
                for(const options of [{}, { engine:'auto' }]) {
                    const cancelled = new PersonalityEngine(options);
                    const controller = new AbortController();
                    await cancelled.ready;
                    const search = cancelled.search(fen, { amount:8, depth:30, signal:controller.signal });
                    setTimeout(() => controller.abort(), 20);
                    let abort;
                    try { await search; } catch(error) { abort = error.name; }
                    finally { cancelled.close(); }
                    const timed = new PersonalityEngine({ ...options, searchTimeoutMs:20 });
                    let timeout;
                    try { await timed.search(fen, { amount:8, depth:30 }); }
                    catch(error) { timeout = error.message; }
                    finally { timed.close(); }
                    failures.push({ abort, timeout });
                }
                return { isolated:crossOriginIsolated, runs, isolationError, failures };
            });
            assert.equal(result.isolated, isolated);
            assert.equal(result.runs[1].engine, isolated ? 'stockfish-19' : 'stockfish-19-lite-single');
            assert.equal(result.runs[0].freshStable, true);
            for(const run of result.runs) {
                assert.equal(new Set(run.exact.map(move => move.code)).size, 8);
                assert.ok(run.exact.every(move => move.depth >= 8));
                assert.equal(new Set(run.bounded.map(move => move.code)).size, 8);
                assert.ok(run.bounded.every(move => move.depth === run.metadata.achievedDepth));
                assert.deepEqual(run.metadata.limits, { nodes:30000 });
            }
            if(!isolated) assert.match(result.isolationError, /COOP\/COEP/);
            for(const failure of result.failures) {
                assert.equal(failure.abort, 'AbortError');
                assert.match(failure.timeout, /search timed out/);
            }
            const deadline = Date.now() + 5000;
            let workers;
            do {
                await page.waitForTimeout(100);
                workers = (await cdp.send('Target.getTargets')).targetInfos
                    .filter(target => target.type === 'worker' && target.url.startsWith(url));
            } while(workers.length && Date.now() < deadline);
            assert.deepEqual(workers.map(worker => worker.url), [], 'close/abort/timeout must terminate every pthread worker');
            await page.close();
        }
    } finally {
        if(previous === undefined) delete process.env.ISOLATE;
        else process.env.ISOLATE = previous;
        await cdp.detach();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('policy weight ranks Maia probabilities, survives PBIN and stays inactive without them', () => {
    const profile = { ...createPersonality(), tolerance:0, policyWeight:100 };
    const maia = [{ code:'e2e4', cp:0, mate:null, policy:0.2 }, { code:'d2d4', cp:0, mate:null, policy:0.7 }];
    assert.equal(rankPersonality(profile, startFen, maia)[0].code, 'd2d4');
    assert.equal(decodePersonality(encodePersonality(profile)).policyWeight, 100);
    const partial = [maia[0], { code:'d2d4', cp:0, mate:null }];
    assert.equal(rankPersonality(profile, startFen, partial)[0].code, 'e2e4');
    assert.throws(() => rankPersonality({ ...profile, policyWeight:101 }, startFen, maia), /personality/i);
    const instance = { pV:{ maia:{ personality:profile } } };
    assert.deepEqual(rankProfileMoves(instance, 'maia', startFen, [{ playerUci:'e2e4', cp:0, policy:0.2 },
        { playerUci:'d2d4', cp:0, policy:0.7 }]).map(move => move.playerUci), ['d2d4', 'e2e4']);
});

test('measured preferences change choices without mutating scores, exceeding loss bounds or displacing mates', () => {
    const candidates = [{ code:'e2e4', cp:20, mate:null }, { code:'g1f3', cp:10, mate:null }, { code:'b1c3', cp:-100, mate:null }];
    const profile = knight(), original = structuredClone(candidates);
    const ranked = rankPersonality(profile, startFen, candidates);
    assert.equal(ranked[0].code, 'g1f3');
    assert.equal(ranked[0].cp, 10);
    assert.equal(ranked[0].personality.bias, 15);
    assert.deepEqual(candidates, original);
    assert.deepEqual(rankPersonality(profile, startFen, candidates), ranked);
    profile.tolerance = 5;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'e2e4');
    assert.equal(rankPersonality(createPersonality(), startFen, candidates), candidates);
    const mate = [{ code:'e2e4', cp:null, mate:2 }, candidates[1]];
    assert.equal(rankPersonality(knight(), startFen, mate), mate);
    const unscored = [{ code:'e2e4' }, candidates[1]];
    assert.equal(rankPersonality(knight(), startFen, unscored), unscored);
});

test('expanded loss limits allow but do not require weaker moves', () => {
    const candidates = [{ code:'e2e4', cp:20, mate:null }, { code:'g1f3', cp:-380, mate:null }];
    const profile = knight();
    profile.tolerance = 399;
    profile.engineWeight = 0;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'e2e4');
    profile.tolerance = 400;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'g1f3');
    profile.engineWeight = 100;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'e2e4');
    assert.equal(rankPersonality(profile, startFen, [{ ...candidates[0], mate:1 }, candidates[1]])[0].code, 'e2e4');
});

test('learned opening repertoire overrides style only for known positions within the loss limit', () => {
    const position = startFen.split(' ').slice(0, 4).join(' ');
    const profile = createPersonality('Opening');
    profile.tolerance = 100;
    profile.repertoire = [[position, [['g1f3', 4], ['e2e4', 1]]]];
    const candidates = [{ code:'e2e4', cp:30, mate:null }, { code:'g1f3', cp:-60, mate:null }];
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'g1f3');
    profile.tolerance = 50;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'e2e4');
    profile.tolerance = 100;
    assert.equal(rankPersonality(profile, startFen.replace(/ 0 1$/, ' 8 26'), candidates)[0].code, 'g1f3');
    assert.equal(rankPersonality(profile, startFen, [{ ...candidates[0], mate:1 }, candidates[1]])[0].code, 'e2e4');
    profile.repertoire = [[position, [['g1f3', 4], ['e2e4', 1]]]];
    const otherPosition = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq -';
    const otherCandidates = [{ code:'e7e5', cp:0, mate:null }, { code:'d7d5', cp:-10, mate:null }];
    assert.equal(rankPersonality(profile, otherPosition, otherCandidates), otherCandidates);
});

test('prepared choices match runtime with engine priority, phase scaling, loss bounds and BinProp', () => {
    const candidates = [{ code:'e2e4', cp:30, mate:null }, { code:'g1f3', cp:0, mate:null }];
    const profile = createPersonality('Preferences', { knight:100 });
    const prepared = preparePersonalityPosition(startFen, candidates, { binprop:true });
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'e2e4');
    profile.engineWeight = 25;
    assert.equal(rankPersonality(profile, startFen, candidates)[0].code, 'g1f3');
    profile.weights[personalityRules.find(rule => rule.motif).id] = 30;
    for(const tolerance of [5, 100]) for(const strength of [0, 50, 100]) {
        profile.tolerance = tolerance; profile.strength = strength;
        assert.deepEqual(rankPreparedPersonality(profile, prepared), rankPersonality(profile, startFen, candidates));
    }
    profile.tolerance = 100; profile.strength = 100; profile.phases[0] = 0;
    assert.equal(rankPreparedPersonality(profile, prepared)[0].code, 'e2e4');
    profile.phases[0] = 100;
    assert.throws(() => rankPreparedPersonality(profile, preparePersonalityPosition(startFen, candidates)), /BinProp/);
    const mates = [{ ...candidates[0], mate:2 }, candidates[1]];
    assert.equal(rankPreparedPersonality(profile, preparePersonalityPosition(startFen, mates)), mates);
    assert.deepEqual(candidates.map(candidate => candidate.cp), [30, 0]);
});

test('PBIN global controls affect the app profile in each game phase', () => {
    for(const [phase, fen, pawn, knightMove] of [
        [0, startFen, 'e2e4', 'g1f3'],
        [1, startFen.replace(' 0 1', ' 0 13'), 'e2e4', 'g1f3'],
        [2, '4k3/8/8/8/8/8/4P3/1N2K3 w - - 0 30', 'e2e4', 'b1c3']
    ]) {
        const moves = [pawn, knightMove].map((code, index) => ({
            player:[code.slice(0, 2), code.slice(2, 4)], playerUci:code, cp:index ? 10 : 30, mate:null
        }));
        const profile = { ...createPersonality('Phase', { knight:100, pawn:-100 }), engineWeight:0, tolerance:50 };
        const instance = { pV:{ main:{ chessVariant:'chess' } }, gameStateHistory:[] };
        const pick = () => {
            instance.pV.main.personality = decodePersonality(encodePersonality(profile));
            return rankProfileMoves(instance, 'main', fen, moves)[0].playerUci;
        };
        assert.equal(pick(), knightMove);
        profile.phases[phase] = 0;
        assert.equal(pick(), pawn);
        profile.phases[phase] = 100;
        profile.strength = 0;
        assert.equal(pick(), pawn);
        profile.strength = 100;
        profile.tolerance = 19;
        assert.equal(pick(), pawn);
        profile.tolerance = 50;
        profile.engineWeight = 100;
        profile.weights.pawn = 0;
        assert.equal(pick(), pawn);
    }
});

test('matrix cross-entropy gradients include bias saturation and fitting improves runtime choices', async () => {
    const rules = personalityRules.filter(rule => ['pawn', 'knight'].includes(rule.id));
    const candidates = [{ code:'e2e4', cp:30, mate:null }, { code:'g1f3', cp:0, mate:null }];
    const position = { ...preparePersonalityPosition(startFen, candidates), chosen:'g1f3' };
    const matrix = personalityTrainingMatrix([position], rules);
    const weights = new Float64Array([0.2, -0.3]), gradient = new Float64Array(2);
    for(const saturate of [false, true]) {
        matrix.features[0] = saturate ? 20 : 1;
        personalityChoiceLoss(matrix, weights, 25, gradient, 0.01);
        for(let column = 0; column < weights.length; column++) {
            const value = weights[column], epsilon = 1e-5;
            weights[column] = value + epsilon;
            const high = personalityChoiceLoss(matrix, weights, 25, null, 0.01);
            weights[column] = value - epsilon;
            const low = personalityChoiceLoss(matrix, weights, 25, null, 0.01);
            weights[column] = value;
            assert.ok(Math.abs(gradient[column] - (high - low) / (2 * epsilon)) < 1e-6);
        }
    }
    matrix.features[0] = 1;
    const baseline = personalityChoiceLoss(matrix, new Float64Array(2), 25);
    let learned;
    await fitPersonalityWeights(matrix, rules, { engineWeight:25, onCheckpoint:value => learned = value });
    const fitted = Float64Array.from(rules.map(rule => learned[rule.id] / 100));
    assert.ok(personalityChoiceLoss(matrix, fitted, 25) < baseline - 0.1);
    const profile = createPersonality('Learned', learned);
    profile.engineWeight = 25;
    const ranked = rankPreparedPersonality(profile, position);
    assert.equal(ranked[0].code, 'g1f3');
    const scores = ranked.map(candidate => candidate.selectionScore / personalityChoiceTemperature), top = Math.max(...scores);
    const runtimeLoss = top + Math.log(scores.reduce((sum, score) => sum + Math.exp(score - top), 0))
        - scores[ranked.findIndex(candidate => candidate.code === position.chosen)];
    assert.ok(Math.abs(runtimeLoss - personalityChoiceLoss(matrix, fitted, 25)) < 1e-10);
    const controller = new AbortController();
    await assert.rejects(fitPersonalityWeights(matrix, rules, { signal:controller.signal,
        onProgress:() => controller.abort() }), { name:'AbortError' });
});

test('features include legal captures, promotion, castling, repetition and BinProp deltas', () => {
    const start = moveFeatures(startFen, ['e2e4', 'g1f3']);
    assert.equal(start[0].features.pawn, 1);
    assert.equal(start[1].features.knight, 1);
    assert.deepEqual(moveFeatures(startFen.replace(' w ', ' b '), ['e7e5'])[0].features, start[0].features);
    assert.throws(() => moveFeatures(startFen, ['e2e5']), /Illegal/);
    const castle = moveFeatures('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', ['e1g1']);
    assert.equal(castle[0].features.castling, 1);
    const promote = moveFeatures('8/P6k/8/8/8/8/6K1/8 w - - 0 1', ['a7a8n']);
    assert.match(promote[0].san, /=N/);
    const bins = moveFeatures(startFen, ['e2e4'], { binprop:true });
    const binKeys = Object.keys(bins[0].features).filter(id => id.startsWith('binprop:'));
    assert.equal(binKeys.length, 30);
    assert.ok(Object.values(bins[0].features).every(Number.isFinite));
    const checkingBins = moveFeatures('7k/8/8/8/8/8/8/R6K w - - 0 1', ['a1a8'], { binprop:true });
    assert.equal(checkingBins[0].features.checks, 1);
    assert.ok(Object.values(checkingBins[0].features).every(Number.isFinite));
    const afterE4 = new Chess(); afterE4.move('e4');
    assert.equal(moveFeatures(startFen, ['e2e4'], { history:[afterE4.fen()] })[0].features.repetition, 1);
});

test('matrix boards match canonical attacks and legal move state including special moves', () => {
    const fens = [
        'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
        'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 9 7',
        'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3',
        'rnbqkbnr/pppp1ppp/8/8/3Pp3/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 3',
        '1r5k/P7/8/8/8/8/8/K7 w - - 0 1',
        'k7/8/8/8/8/8/p7/1R5K b - - 0 3',
        'N3k3/8/8/8/8/8/8/4K3 w q - 0 1'
    ];
    const game = new Chess();
    let seed = 883;
    for(let ply = 0; ply < 80 && !game.game_over(); ply++) {
        if(ply % 3 === 0) fens.push(game.fen());
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const moves = game.moves();
        game.move(moves[seed % moves.length]);
    }
    for(const fen of fens) {
        const board = matrixBoard(fen), graph = attackMatrix(board.pieces), reference = new binChess.Board(fen);
        const expected = new Uint8Array(4096), counts = new Uint8Array(128);
        for(let from = 0; from < 64; from++) for(const target of reference.attacks(from)) expected[from * 64 + target] = 1;
        for(let square = 0; square < 64; square++) {
            counts[square] = reference.attackers(true, square).size;
            counts[64 + square] = reference.attackers(false, square).size;
        }
        assert.deepEqual(graph.attacks, expected, fen);
        assert.deepEqual(graph.counts, counts, fen);
        const chess = new Chess(fen);
        for(const move of chess.moves({ verbose:true })) {
            const next = matrixMove(board, move);
            chess.move(move);
            assert.equal(matrixFen(next), chess.fen(), move.san);
            chess.undo();
        }
        assert.equal(matrixFen(board), fen);
    }
    for(const fen of [null, startFen.replace('KQkq', ''), startFen.replace('8', '44')])
        assert.throws(() => matrixBoard(fen), /Invalid personality matrix/);
});

test('context model gradients match runtime and learn nonlinear choices that linear rules cannot separate', async () => {
    const positions = [];
    for(let index = 0; index < 80; index++) {
        const sign = index % 2 ? 1 : -1;
        const candidates = [1, -1].map((choice, candidate) => {
            const context = new Float32Array(personalityContextInputs);
            context[0] = sign; context[1] = choice;
            return { code:`choice${candidate}`, cp:candidate * -20, context };
        });
        positions.push({ eligible:candidates, chosen:sign > 0 ? 'choice0' : 'choice1',
            featuresByCode:new Map(candidates.map(candidate => [candidate.code, { context:candidate.context }])) });
    }
    const matrix = personalityModelMatrix(positions, 4), size = matrix.hidden * (matrix.inputs + 2);
    const weights = Float64Array.from({ length:size }, (_, index) => Math.sin(index * 1.7) * 0.1);
    const gradient = new Float64Array(size), engineWeight = 0.5;
    const objective = personalityModelLoss(matrix, weights, engineWeight, { gradient, regularization:0.003 });
    for(const index of [0, 4, matrix.inputs * 4, size - 1]) {
        const original = weights[index], epsilon = 1e-6;
        weights[index] = original + epsilon;
        const plus = personalityModelLoss(matrix, weights, engineWeight, { regularization:0.003 }).loss;
        weights[index] = original - epsilon;
        const minus = personalityModelLoss(matrix, weights, engineWeight, { regularization:0.003 }).loss;
        weights[index] = original;
        assert.ok(Math.abs(gradient[index] - (plus - minus) / (2 * epsilon)) < 1e-6);
    }
    const epsilon = 1e-6;
    const engineDerivative = (personalityModelLoss(matrix, weights, engineWeight + epsilon).loss
        - personalityModelLoss(matrix, weights, engineWeight - epsilon).loss) / (2 * epsilon);
    assert.ok(Math.abs(engineDerivative - objective.engineGradient) < 1e-6);
    let learned;
    await fitPersonalityModel(matrix, { passes:60, regularization:0.001, onCheckpoint:result => learned = result });
    assert.ok(personalityModelLoss(matrix, Float64Array.from(learned.model.weights), learned.engineWeight / 100).loss < 0.4);
    for(const position of positions.slice(0, 2)) {
        const model = learned.model;
        const expected = position.eligible.map(candidate => {
            const synthetic = { eligible:[candidate], chosen:candidate.code, featuresByCode:position.featuresByCode };
            const single = personalityModelMatrix([synthetic], model.hidden);
            personalityModelLoss(single, Float64Array.from(model.weights), learned.engineWeight / 100);
            assert.ok(Math.abs(contextModelBias(model, candidate.context) - 50 * single.outputs[0]) < 1e-10);
            return { code:candidate.code, score:candidate.cp * learned.engineWeight / 100 + contextModelBias(model, candidate.context) };
        }).sort((a, b) => b.score - a.score);
        assert.equal(expected[0].code, position.chosen);
    }
    const controller = new AbortController(); controller.abort();
    await assert.rejects(fitPersonalityModel(matrix, { signal:controller.signal }), { name:'AbortError' });
});

test('context models train on top of slider weights with the runtime style offset and limit', () => {
    const positions = Array.from({ length:12 }, (_, index) => {
        const candidates = [0, 1].map(candidate => {
            const context = new Float32Array(personalityContextInputs);
            context[0] = index % 3 - 1; context[1] = candidate ? 1 : -1;
            return { code:`choice${candidate}`, cp:-15 * candidate, context, features:{ knight:candidate * (index % 4) } };
        });
        return { eligible:candidates, chosen:index % 2 ? 'choice1' : 'choice0',
            featuresByCode:new Map(candidates.map(candidate => [candidate.code, candidate])) };
    });
    const plain = personalityModelMatrix(positions, 4);
    const matrix = personalityModelMatrix(positions, 4, 1, { ruleWeights:{ knight:100, unknownFutureRule:40 } });
    assert.deepEqual(Array.from(plain.styles), Array(24).fill(0));
    assert.deepEqual(Array.from(matrix.styles), positions.flatMap((_, index) => [0, index % 4 * 15]));
    const size = matrix.hidden * (matrix.inputs + 2);
    const weights = Float64Array.from({ length:size }, (_, index) => Math.cos(index * 1.3) * 0.2);
    const gradient = new Float64Array(size);
    const objective = personalityModelLoss(matrix, weights, 0.5, { gradient });
    assert.notEqual(objective.loss, personalityModelLoss(plain, weights, 0.5).loss);
    for(const index of [0, 5, matrix.inputs * 4 + 1, size - 2]) {
        const original = weights[index], epsilon = 1e-6;
        weights[index] = original + epsilon;
        const plus = personalityModelLoss(matrix, weights, 0.5).loss;
        weights[index] = original - epsilon;
        const minus = personalityModelLoss(matrix, weights, 0.5).loss;
        weights[index] = original;
        assert.ok(Math.abs(gradient[index] - (plus - minus) / (2 * epsilon)) < 1e-6);
    }
});

test('learned PBIN models preserve profile isolation, manual controls, prepared parity and safety bounds', () => {
    const prepared = preparePersonalityPosition(startFen, [{ code:'e2e4', cp:0 }, { code:'g1f3', cp:-5 }, { code:'d2d4', cp:-80 }]);
    const model = { version:1, inputs:personalityContextInputs, hidden:4, weights:Array(personalityContextInputs * 4 + 8).fill(0) };
    const knightInput = prepared.featuresByCode.get('g1f3').context.findIndex((value, index) =>
        value === 1 && prepared.featuresByCode.get('e2e4').context[index] === 0);
    model.weights[knightInput * 4] = 2;
    model.weights[(model.inputs + 1) * 4] = 2;
    const profile = { ...createPersonality('Learned'), model, tolerance:50 };
    const decoded = decodePersonality(encodePersonality(profile));
    assert.deepEqual(decoded, profile);
    const ranked = rankPreparedPersonality(decoded, prepared);
    assert.equal(ranked[0].code, 'g1f3');
    assert.deepEqual(ranked, rankPersonality(decoded, startFen, prepared.candidates));
    assert.ok(ranked.every(candidate => Math.abs(candidate.personality?.bias || 0) <= 50));
    assert.equal(ranked.at(-1).code, 'd2d4');
    assert.deepEqual(rankPersonality(createPersonality(), startFen, prepared.candidates), prepared.candidates);
    for(const inactive of [{ ...decoded, modelWeight:0 }, { ...decoded, strength:0 }, { ...decoded, phases:[0, 0, 0] }])
        assert.deepEqual(rankPreparedPersonality(inactive, prepared), prepared.candidates);
    const mates = [{ code:'e2e4', cp:null, mate:3 }, { code:'g1f3', cp:100, mate:null }];
    assert.equal(rankPersonality(decoded, startFen, mates), mates);
    for(const bad of [{ ...model, inputs:model.inputs + 1 }, { ...model, hidden:100 },
        { ...model, weights:[NaN, ...model.weights.slice(1)] }, { ...model, weights:Array(model.weights.length) }])
        assert.throws(() => encodePersonality({ ...profile, model:bad }), /learned model/);
    assert.throws(() => encodePersonality({ ...profile, modelWeight:101 }), /settings/);
    assert.throws(() => contextModelBias(model, null), /context/);
});

test('piece-square models use sparse board planes with matching gradients and both player perspectives', () => {
    const profile = createPersonality('Piece squares');
    profile.model = { version:2, inputs:personalityBoardInputs, hidden:4,
        weights:Array((personalityBoardInputs + 2) * 4).fill(0) };
    const input = personalityContextInputs + 21 * 12 + 1;
    profile.model.weights[input * 4] = 2;
    profile.model.weights[(personalityBoardInputs + 1) * 4] = 2;
    const black = new Chess(); black.move('Nf3');
    for(const [fen, pawn, knightCode] of [[startFen, 'e2e4', 'g1f3'], [black.fen(), 'e7e5', 'g8f6']]) {
        const position = preparePersonalityPosition(fen, [{ code:pawn, cp:0 }, { code:knightCode, cp:-5 }]);
        position.chosen = knightCode;
        const matrix = personalityModelMatrix([position], 4, 2), weights = Float64Array.from(profile.model.weights);
        const gradient = new Float64Array(weights.length);
        personalityModelLoss(matrix, weights, 1, { gradient });
        for(let row = 0; row < position.eligible.length; row++)
            assert.ok(Math.abs(50 * matrix.outputs[row] - contextModelBias(profile.model,
                position.featuresByCode.get(position.eligible[row].code).context)) < 1e-10);
        const epsilon = 1e-6, index = input * 4, original = weights[index];
        weights[index] = original + epsilon;
        const plus = personalityModelLoss(matrix, weights, 1).loss;
        weights[index] = original - epsilon;
        const minus = personalityModelLoss(matrix, weights, 1).loss;
        assert.ok(Math.abs(gradient[index] - (plus - minus) / (2 * epsilon)) < 1e-6);
        assert.equal(rankPersonality(decodePersonality(encodePersonality(profile)), fen, position.candidates)[0].code, knightCode);
    }
});

test('retreats, flank pawns and early queen preferences distinguish legal choices for either color', () => {
    const flank = createPersonality('Flank', { flankPawns:100 });
    for(const [fen, central, wing] of [[startFen, 'e2e4', 'a2a4'],
        [startFen.replace(' w ', ' b '), 'e7e5', 'a7a5']]) {
        const candidates = [central, wing].map(code => ({ code, cp:0, mate:null }));
        assert.equal(rankPersonality(flank, fen, candidates)[0].code, wing);
    }
    const chess = new Chess();
    chess.move('Nf3'); chess.move('d5');
    assert.equal(moveFeatures(chess.fen(), ['f3g1'])[0].features.retreats, 1);
    const mirrored = new Chess();
    mirrored.move('d4'); mirrored.move('Nf6'); mirrored.move('Nc3');
    assert.equal(moveFeatures(mirrored.fen(), ['f6g8'])[0].features.retreats, 1);
    const queen = new Chess();
    queen.move('e4'); queen.move('e5');
    const profile = createPersonality('Early queen', { earlyQueen:100 });
    const candidates = ['b1c3', 'd1h5'].map(code => ({ code, cp:0, mate:null }));
    assert.equal(rankPersonality(profile, queen.fen(), candidates)[0].code, 'd1h5');
});

test('human habits read the last moves for recaptures, rescues, loose pieces and replies', () => {
    const play = sans => {
        const chess = new Chess(), history = [];
        for(const san of sans) { history.push(chess.fen()); chess.move(san); }
        return (codes, options = { history }) => Object.fromEntries(moveFeatures(chess.fen(), codes, options).map(move => [move.code, move.features]));
    };
    const scandi = play(['e4', 'd5', 'exd5'])(['d8d5', 'g8f6', 'b8c6']);
    assert.deepEqual([scandi.d8d5.recapture, scandi.d8d5.freeCaptures, scandi.d8d5.nearReply], [1, 100 / 900, 1]);
    assert.deepEqual([scandi.g8f6.recapture, scandi.g8f6.development, scandi.g8f6.nearReply], [0, 1, 0.5]);
    assert.ok(scandi.b8c6.loosePieces > 0);
    const knight = play(['e4', 'e5', 'Nf3', 'Nc6'])(['f3g5', 'd2d4']);
    assert.deepEqual([knight.f3g5.samePiece, knight.d2d4.samePiece], [1, 0]);
    const attacked = play(['Nf3', 'e5', 'd3', 'e4']);
    assert.equal(attacked(['f3d4']).f3d4.rescue, 320 / 900);
    assert.equal(attacked(['b1c3']).b1c3.rescue, 0);
    const pinned = play(['e4', 'e5', 'Nf3', 'd6', 'Nc3', 'Bg4']);
    assert.equal(pinned(['f3h4']).f3h4.loosePieces, 1);
    assert.deepEqual([pinned(['f3h4'], {}).f3h4.nearReply, pinned(['f3h4'], {}).f3h4.samePiece], [0, 0]);
});

test('named-extra context models match training columns, engine inputs and validation', () => {
    const extras = ['recapture', 'samePiece', 'nearReply'];
    const chess = new Chess();
    const history = [];
    for(const san of ['e4', 'd5', 'exd5']) { history.push(chess.fen()); chess.move(san); }
    const candidates = [{ code:'d8d5', cp:0 }, { code:'g8f6', cp:-30 }, { code:'b8c6', cp:-60 }];
    const position = preparePersonalityPosition(chess.fen(), candidates, { history, window:200 });
    position.chosen = 'g8f6';
    const matrix = personalityModelMatrix([position], 4, 3, { extras });
    assert.equal(matrix.inputs, contextModelInputs(3, extras, false));
    let seed = 5;
    const weights = Array.from({ length:matrix.hidden * (matrix.inputs + 2) }, () =>
        ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5));
    const profile = { ...createPersonality('Extras'), tolerance:200, engineWeight:0,
        model:{ version:3, extras, board:false, inputs:matrix.inputs, hidden:4, weights } };
    personalityModelLoss(matrix, Float64Array.from(weights), 0);
    const engine = candidateEngineInputs(position.eligible);
    position.eligible.forEach((candidate, row) => {
        const prepared = position.featuresByCode.get(candidate.code);
        const bias = contextModelBias(profile.model, prepared.context, prepared.features, engine[row]);
        assert.ok(Math.abs(50 * matrix.outputs[row] - bias) < 1e-10);
    });
    const decoded = decodePersonality(encodePersonality(profile));
    assert.deepEqual(decoded.model.extras, extras);
    assert.equal(rankPreparedPersonality(decoded, position)[0].code, rankPersonality(decoded, chess.fen(), candidates, { history })[0].code);
    for(const bad of [['captures'], ['recapture', 'recapture'], ['1bad'], Array(65).fill(0).map((_, index) => `x${index}`)])
        assert.throws(() => encodePersonality({ ...profile, model:{ ...profile.model, extras:bad } }));
    assert.throws(() => encodePersonality({ ...profile, model:{ ...profile.model, board:'yes' } }));
});

test('selective BinProp preserves ranks and learned motif inputs without calculating unused motifs', () => {
    const fen = '4k3/8/8/8/8/8/q7/R3K3 w Q - 0 1';
    const rule = personalityRules.find(rule => rule.motif?.code === 'MAT');
    const candidates = [{ code:'a1b1', cp:0 }, { code:'a1a2', cp:0 }];
    const full = preparePersonalityPosition(fen, candidates, { binprop:true, window:200 });
    const selective = preparePersonalityPosition(fen, candidates, { binprop:true, binpropIds:['MAT'], window:200 });
    for(const candidate of candidates) {
        assert.equal(selective.featuresByCode.get(candidate.code).features[rule.id], full.featuresByCode.get(candidate.code).features[rule.id]);
        assert.equal(Object.keys(selective.featuresByCode.get(candidate.code).features).filter(id => id.startsWith('binprop:')).length, 1);
    }
    const profile = { ...createPersonality('Material', { [rule.id]:100 }), tolerance:200 };
    assert.equal(rankPersonality(profile, fen, candidates)[0].code, rankPreparedPersonality(profile, full)[0].code);
    const extras = [rule.id], inputs = contextModelInputs(3, extras, false);
    const weights = Array(inputs * 4 + 8).fill(0);
    weights[personalityContextInputs * 4] = 1;
    weights[(inputs + 1) * 4] = 1;
    const learned = decodePersonality(encodePersonality({ ...createPersonality('Learned material'), tolerance:200,
        model:{ version:3, inputs, hidden:4, weights, extras, board:false } }));
    assert.equal(rankPersonality(learned, fen, candidates)[0].code, 'a1a2');
    assert.equal(rankPreparedPersonality(learned, full)[0].code, 'a1a2');
    const missing = preparePersonalityPosition(fen, candidates, { binprop:true, binpropIds:['PS'] });
    assert.throws(() => rankPreparedPersonality(learned, missing), /Missing prepared BinProp/);
});

test('every rule slider in a PBIN can change live profile choices on a legal position', { timeout:120000 }, () => {
    const remaining = new Set(personalityRules.map(rule => rule.id));
    const check = (fen, history = []) => {
        const legal = new Chess(fen).moves({ verbose:true });
        if(legal.length < 2) return;
        const ids = personalityRules.filter(rule => rule.motif && remaining.has(rule.id)).map(rule => rule.motif.code);
        const features = moveFeatures(fen, legal.map(move => move.from + move.to + (move.promotion || '')),
            { history, binprop:ids.length > 0, binpropIds:ids });
        for(const rule of personalityRules) {
            if(!remaining.has(rule.id)) continue;
            const first = features[0], second = features.find(item =>
                (item.features[rule.id] || 0) !== (first.features[rule.id] || 0));
            if(!second) continue;
            const moves = [first, second].map(item => ({ player:[item.code.slice(0, 2), item.code.slice(2, 4)],
                playerUci:item.code, cp:0, mate:null }));
            const instance = { pV:{ main:{ chessVariant:'chess' } },
                gameStateHistory:history.map(full => ({ fen:{ full } })) };
            const chosen = weight => {
                const profile = createPersonality(rule.id, { [rule.id]:weight });
                instance.pV.main.personality = decodePersonality(encodePersonality(profile));
                return rankProfileMoves(instance, 'main', fen, moves)[0].playerUci;
            };
            const higher = (first.features[rule.id] || 0) > (second.features[rule.id] || 0) ? first.code : second.code;
            assert.equal(chosen(100), higher, `${rule.label}: positive setting`);
            assert.notEqual(chosen(-100), higher, `${rule.label}: negative setting`);
            remaining.delete(rule.id);
        }
    };
    for(const fen of personalityPositions) check(fen);
    let seed = 38123;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const game = new Chess(), history = [game.fen()];
    for(let ply = 0; ply < 140 && !game.game_over() && remaining.size; ply++) {
        if(ply > 3) check(game.fen(), history);
        const moves = game.moves({ verbose:true });
        game.move(moves[Math.floor(random() * moves.length)]);
        history.push(game.fen());
    }
    assert.deepEqual([...remaining], [], 'rules need a legal position where they distinguish moves');
});

test('profile selection isolates personalities and leaves learning, warnings, variants and hidden hints alone', () => {
    const moves = [{ player:['e2','e4'], playerUci:'e2e4', cp:20, mate:null },
        { player:['g1','f3'], playerUci:'g1f3', cp:10, mate:null }];
    const instance = { pV:{ a:{ personality:knight(), chessVariant:'chess' }, b:{} }, gameStateHistory:[] };
    assert.equal(rankProfileMoves(instance, 'a', startFen, moves)[0].playerUci, 'g1f3');
    assert.equal(rankProfileMoves(instance, 'b', startFen, moves), moves);
    for(const [key, value] of [['learningMode',true], ['onlyShowWarningMoves',true], ['useChess960',true], ['chessVariant','atomic']]) {
        instance.pV.a[key] = value;
        assert.equal(rankProfileMoves(instance, 'a', startFen, moves), moves);
        delete instance.pV.a[key];
    }
    assert.equal(rankProfileMoves(instance, 'a', startFen, [{ ...moves[0], hintDetail:'piece' }, moves[1]])[0].playerUci, 'e2e4');
});

test('profile personality ranks candidates at their turn-overridden search position', () => {
    const position = new Chess();
    position.move('e4');
    const actualFen = position.fen();
    const parts = actualFen.split(' ');
    parts[1] = 'w';
    parts[3] = '-';
    const analyzedFen = parts.join(' ');
    const moves = ['d2d4', 'g1f3'].map(playerUci => ({
        player:[playerUci.slice(0, 2), playerUci.slice(2, 4)], playerUci, fen:analyzedFen, cp:0, mate:null
    }));
    const instance = { pV:{ main:{ personality:knight(), chessVariant:'chess' } },
        gameStateHistory:[{ fen:{ full:startFen } }, { fen:{ full:actualFen } }] };
    assert.equal(rankProfileMoves(instance, 'main', actualFen, moves)[0].playerUci, 'g1f3');
    assert.equal(rankProfileMoves(instance, 'main', analyzedFen, moves)[0].playerUci, 'g1f3');
    const blackFen = startFen.replace(' w ', ' b ');
    const blackMoves = ['e7e6', 'g8f6'].map(playerUci => ({
        player:[playerUci.slice(0, 2), playerUci.slice(2, 4)], playerUci, fen:blackFen, cp:0, mate:null
    }));
    assert.equal(rankProfileMoves(instance, 'main', startFen, blackMoves)[0].playerUci, 'g8f6');
    const withoutEnPassant = actualFen.split(' ');
    withoutEnPassant[3] = '-';
    const sameTurnMoves = ['e7e6', 'g8f6'].map(playerUci => ({
        player:[playerUci.slice(0, 2), playerUci.slice(2, 4)], playerUci,
        fen:withoutEnPassant.join(' '), cp:0, mate:null
    }));
    assert.equal(rankProfileMoves(instance, 'main', actualFen, sameTurnMoves)[0].playerUci, 'g8f6');
    assert.throws(() => rankProfileMoves(instance, 'main', actualFen,
        [moves[0], { ...moves[1], fen:actualFen }]), /inconsistent search positions/);
    assert.throws(() => rankProfileMoves(instance, 'main', startFen, moves), /inconsistent search positions/);
});

test('workspace version two preserves personalities and old workspaces stay version one', () => {
    const stack = { mode:'priority', orientation:'white', active:'a',
        layers:[{ id:'a', name:'Book', color:'#527783', enabled:true, book:new Map() }] };
    assert.equal(JSON.parse(writeWorkspace(stack)).version, 1);
    stack.personality = knight();
    const text = writeWorkspace(stack);
    assert.equal(JSON.parse(text).version, 2);
    assert.deepEqual(readWorkspace(text), stack);
});

test('PGN estimates compare engine choices on separate games and report incomplete games and cancellation', async () => {
    const chosen = new Map(), chess = new Chess();
    for(const san of ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'e6', 'O-O', 'Be7', 'd3', 'O-O', 'Nbd2', 'c5', 'e4']) {
        const fen = chess.fen(), move = chess.move(san);
        chosen.set(fen, move.from + move.to + (move.promotion || ''));
    }
    const engines = [];
    class MockEngine {
        constructor() { engines.push(this); this.searches = 0; }
        async search(fen) {
            this.searches++;
            const moves = new Chess(fen).moves({ verbose:true }).map(move => move.from + move.to + (move.promotion || ''));
            return [moves.find(move => move !== chosen.get(fen)), chosen.get(fen)].map(code => ({ code, cp:0, mate:null }));
        }
        close() { this.closed = true; }
    }
    const options = { maxSamples:80, Engine:MockEngine };
    const result = await estimatePersonality(inputGames, 'Hero', options);
    assert.ok(result.report.match > result.report.baseline);
    assert.equal(result.report.games, 10);
    assert.equal(result.report.heldout, 6);
    assert.equal(result.report.validation, 6);
    assert.equal(result.report.training, 18);
    assert.equal(Object.hasOwn(result.report, 'styleFit'), false);
    assert.equal(Object.hasOwn(result.report, 'wrapped'), false);
    assert.equal(result.report.coverage, 1);
    assert.equal(result.report.eligible, 1);
    assert.equal(result.report.repertoireMatch, 1);
    assert.ok(result.report.repertoireCoverage > 0);
    assert.equal(result.report.phases.opening.moves, result.report.heldout);
    assert.equal(result.report.phases.middlegame.match, null);
    assert.equal(result.report.phases.endgame.match, null);
    assert.equal(result.report.primary.scope, 'all');
    assert.equal(result.profile.tolerance, 200);
    assert.equal(engines.reduce((sum, engine) => sum + engine.searches, 0), 3);
    const replay = new Chess(), checker = new MockEngine();
    let runtimeMatches = 0, playerMoves = 0;
    for(const san of ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2']) {
        const fen = replay.fen(), playerTurn = replay.turn() === 'w', move = replay.move(san);
        if(playerTurn) {
            const ranked = rankPersonality(result.profile, fen, await checker.search(fen));
            runtimeMatches += Number(ranked[0].code === move.from + move.to + (move.promotion || ''));
            playerMoves++;
        }
    }
    checker.close();
    assert.equal(result.report.match, runtimeMatches / playerMoves);
    assert.ok(engines.every(engine => engine.closed));
    class AlreadyBestEngine extends MockEngine {
        async search(fen) { return (await super.search(fen)).reverse(); }
    }
    const neutral = await estimatePersonality(inputGames, 'Hero', { ...options, Engine:AlreadyBestEngine });
    assert.equal(neutral.report.neutral, true);
    assert.equal(neutral.report.match, neutral.report.baseline);
    assert.equal(neutral.profile.tolerance, 200);
    assert.ok(neutral.profile.repertoire.length > 0);
    const manyGames = Array.from({ length:200 }, (_, index) =>
        `[White "Hero"]\n[Black "Opponent ${index}"]\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 e6 4. O-O Be7 5. d3 O-O 6. Nbd2 c5 7. e4 *`).join('\n\n');
    const expanded = await estimatePersonality(manyGames, 'Hero', { Engine:MockEngine });
    assert.equal(expanded.report.training, 840);
    assert.equal(expanded.report.validation, 280);
    assert.equal(expanded.report.heldout, 280);
    assert.equal(expanded.report.mistakes.rates.secondary, 1);
    assert.ok(expanded.report.mistakes.logLoss < expanded.report.mistakes.baselineLogLoss);
    assert.ok(expanded.profile.mistakes.weights.every(row => row[1] / (row[0] + row[1]) > 0.99));
    const fiveGames = Array.from({ length:5 }, (_, index) =>
        `[White "Hero"]\n[Black "Opponent ${index}"]\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 e6 4. O-O Be7 5. d3 O-O 6. Nbd2 c5 7. e4 *`).join('\n\n');
    const minimum = await estimatePersonality(fiveGames, 'Hero', options);
    assert.equal(minimum.report.heldout, 7);
    assert.equal(minimum.report.validation, 7);
    const withBinProp = await estimatePersonality(fiveGames, 'Hero', { ...options, binprop:true });
    assert.ok(withBinProp.report.usable >= 10);
    class FailingEngine extends MockEngine {
        async search() { throw new Error('Search failed'); }
    }
    await assert.rejects(estimatePersonality(inputGames, 'Hero', { ...options, Engine:FailingEngine }), /Search failed/);
    assert.ok(engines.every(engine => engine.closed));
    await assert.rejects(estimatePersonality(inputGames, 'Nobody', options), /five/);
    const incomplete = await estimatePersonality(inputGames.replace('3. Bg2', '3. BadMove'), 'Hero', options);
    assert.equal(incomplete.report.issues.length, 1);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(estimatePersonality(inputGames, 'Hero', { ...options, signal:controller.signal }), { name:'AbortError' });
});

test('PGN fitting learns a shared preference on genuinely new positions instead of opening memory', async () => {
    const choices = new Map(), games = [];
    for(let game = 0; game < 30; game++) {
        const chess = new Chess();
        let seed = game + 1;
        for(let ply = 0; ply < 50 && !chess.game_over(); ply++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const legal = chess.moves({ verbose:true });
            const preferred = legal.filter(move => move.piece === (chess.turn() === 'w' ? 'n' : 'p'));
            const pool = preferred.length ? preferred : legal;
            const move = pool[seed % pool.length];
            if(chess.turn() === 'w') choices.set(chess.fen(), move.from + move.to + (move.promotion || ''));
            chess.move(move);
        }
        chess.header('White', 'Hero', 'Black', `Opponent ${game}`);
        games.push(chess.pgn());
    }
    class PreferenceEngine {
        async search(fen) {
            const chosen = choices.get(fen);
            const legal = new Chess(fen).moves({ verbose:true });
            const code = move => move.from + move.to + (move.promotion || '');
            const alternatives = legal.filter(move => code(move) !== chosen);
            const alternative = alternatives.find(move => move.piece === 'p') || alternatives[0];
            return [{ code:code(alternative), cp:20, mate:null }, { code:chosen, cp:0, mate:null }];
        }
        close() {}
    }
    const result = await estimatePersonality(games.join('\n\n'), 'Hero', { Engine:PreferenceEngine, maxSamples:120 });
    assert.equal(result.report.neutral, false);
    assert.ok(result.report.styleSamples >= 10);
    assert.ok(result.report.unseenMoves >= 5);
    assert.ok(result.report.unseenMatch > result.report.unseenBaseline);
    assert.ok(result.report.logLoss < result.report.baselineLogLoss);
    assert.ok(result.profile.weights.knight > 0, 'learned preference must reach the sliders');
    assert.equal(result.report.selectionFocus, 'middlegame');
    assert.equal(result.report.primary.phase, 'middlegame');
    assert.equal(result.report.primary.scope, 'unseen');
    assert.equal(result.report.primary.match, result.report.phases.middlegame.unseenMatch);
    assert.equal(Object.values(result.report.phases).reduce((sum, phase) => sum + phase.moves, 0), result.report.heldout);
    assert.ok(Math.abs(Object.values(result.report.phases).reduce((sum, phase) => sum + (phase.match || 0) * phase.moves, 0)
        / result.report.heldout - result.report.match) < 1e-12);
    assert.equal(result.report.recommendation.personality.tolerance, result.profile.tolerance);
    assert.equal(result.report.recommendation.selection.moves, result.report.validationStyleMoves);
    const searches = [];
    for(const [gap, ceiling, expected] of [[150, 400, 200], [250, 400, 300], [250, 225, 225]]) {
        let searchCount = 0;
        class LossStepEngine {
            async search(fen) {
                searchCount++;
                const chosen = choices.get(fen), legal = new Chess(fen).moves({ verbose:true });
                const code = move => move.from + move.to + (move.promotion || '');
                const alternative = legal.find(move => code(move) !== chosen && move.piece === 'p')
                    || legal.find(move => code(move) !== chosen);
                const decoy = legal.find(move => code(move) !== chosen && code(move) !== code(alternative) && move.piece === 'n')
                    || legal.find(move => code(move) !== chosen && code(move) !== code(alternative));
                return [{ code:code(alternative), cp:0, mate:null }, { code:chosen, cp:-gap, mate:null },
                    ...(decoy ? [{ code:code(decoy), cp:-350, mate:null }] : [])];
            }
            close() {}
        }
        const fitted = await estimatePersonality(games.join('\n\n'), 'Hero', {
            Engine:LossStepEngine, maxSamples:120, tolerance:ceiling, fitSettings:true, contextModels:[]
        });
        assert.equal(fitted.profile.tolerance, expected);
        assert.equal(fitted.report.recommendation.personality.tolerance, expected);
        searches.push(searchCount);
    }
    assert.equal(searches[0], searches[1]);
    const policyCalls = [];
    let policyClosed = false;
    class PolicyEngine {
        async predict(positions, { elo }) {
            policyCalls.push({ elo, fens:positions.map(position => position.fen) });
            return positions.map(position => elo === 1300 && policyCalls.length <= 3 ? position.chosen
                : position.candidates.find(candidate => candidate.code !== position.chosen).code);
        }
        async policies(positions) {
            return positions.map(position => [[position.chosen, 0.7],
                [position.candidates.find(candidate => candidate.code !== position.chosen).code, 0.3]]);
        }
        close() { policyClosed = true; }
    }
    const compared = await estimatePersonality(games.join('\n\n'), 'Hero', { Engine:PreferenceEngine, PolicyEngine, maxSamples:120 });
    assert.equal(compared.report.policyComparison.settings.elo, 1300);
    assert.equal(compared.report.policyComparison.validation.match, 1);
    assert.equal(compared.report.policyComparison.heldout.match, 0);
    const blend = compared.report.policyBlend;
    assert.equal(blend.elo, 1300);
    assert.equal(blend.validation.maiaMatch, 1);
    assert.equal(blend.heldout.maiaMatch, 1);
    assert.equal(blend.profile, undefined);
    assert.equal(compared.report.recommendation.engine, blend.preferred ? 'Maia 3' : 'Stockfish 17 lite');
    assert.equal(compared.profile.policyWeight ?? 0, blend.preferred ? blend.policyWeight : 0);
    assert.equal(policyCalls.length, 4);
    assert.deepEqual(policyCalls[0].fens, policyCalls[1].fens);
    assert.deepEqual(policyCalls[0].fens, policyCalls[2].fens);
    assert.notDeepEqual(policyCalls[0].fens, policyCalls[3].fens);
    assert.equal(policyClosed, true);
    let cancelPolicy = false;
    const controller = new AbortController();
    class FailedPolicyEngine {
        async predict(positions, { signal }) {
            if(cancelPolicy) {
                controller.abort(new DOMException('Stopped during Maia comparison', 'AbortError'));
                signal.throwIfAborted();
            }
            return [];
        }
        close() { policyClosed = true; }
    }
    const failedPolicyOptions = { Engine:PreferenceEngine, PolicyEngine:FailedPolicyEngine,
        maxSamples:40, evaluationMoves:16, contextModels:[], signal:controller.signal };
    policyClosed = false;
    await assert.rejects(estimatePersonality(games.join('\n\n'), 'Hero', failedPolicyOptions), /invalid comparison/);
    assert.equal(policyClosed, true);
    cancelPolicy = true;
    policyClosed = false;
    await assert.rejects(estimatePersonality(games.join('\n\n'), 'Hero', failedPolicyOptions), { name:'AbortError' });
    assert.equal(policyClosed, true);
    await assert.rejects(estimatePersonality(games.join('\n\n'), 'Hero', {
        Engine:PreferenceEngine, fitDepth:true, searchLimits:{ nodes:100000 }
    }), /not both/);
    class BudgetEngine extends PreferenceEngine {
        async search(fen, options) {
            assert.equal(options.depth, undefined);
            assert.deepEqual(options.limits, { nodes:100000 });
            this.lastSearch = { achievedDepth:6 };
            return super.search(fen);
        }
    }
    const budgeted = await estimatePersonality(games.join('\n\n'), 'Hero', {
        Engine:BudgetEngine, maxSamples:120, searchLimits:{ nodes:100000 }, fitSettings:true
    });
    assert.equal(budgeted.profile.depth, undefined);
    assert.equal(budgeted.report.depth, null);
    assert.deepEqual(budgeted.report.achievedDepth, { min:6, max:6, mean:6 });
    assert.deepEqual(budgeted.report.recommendation.settings.limits, { nodes:100000 });
});

test('fitting Max loss is a ceiling even when settings fitting is enabled', async () => {
    class MockEngine {
        async search(fen, { amount }) {
            return new Chess(fen).moves({ verbose:true }).slice(0, amount).map((move, index) =>
                ({ code:move.from + move.to + (move.promotion || ''), cp:-index * 60, mate:null }));
        }
        close() {}
    }
    const { profile, report } = await estimatePersonality(inputGames, 'Hero', {
        Engine:MockEngine, maxSamples:80, tolerance:0, fitSettings:true, contextModels:[]
    });
    assert.equal(profile.tolerance, 0);
    assert.equal(report.maxLoss, 0);
    assert.match(report.styleReason, /Max loss/);
    assert.ok(profile.repertoire.length);
});

test('cached personality features isolate mutations and distinguish history, context and motif requests', () => {
    const options = { binprop:true, binpropIds:['MAT'], context:true };
    const first = moveFeatures(startFen, ['e2e4'], options)[0];
    const original = structuredClone(first);
    first.features.pawn = -999;
    first.context.fill(0);
    first.san = 'changed';
    assert.deepEqual(moveFeatures(startFen, ['e2e4'], options)[0], original);
    assert.equal(moveFeatures(startFen, ['e2e4'])[0].context, undefined);
    const [withHistory] = moveFeatures(startFen, ['e2e4'], { history:[new Chess().fen()] });
    assert.equal(withHistory.features.repetition, 0);
    const different = moveFeatures(startFen, ['e2e4'], { binprop:true, binpropIds:['PS'] })[0];
    assert.equal(different.features['binprop:b4aed44d54bd1356'], undefined);
    assert.throws(() => moveFeatures('invalid', []), /position/i);
});

test('stage ETA waits for a useful rate and estimates remaining rather than elapsed time', () => {
    assert.equal(estimateStageSeconds(1, 100, 1000), null);
    assert.equal(estimateStageSeconds(25, 100, 10000), 30);
    assert.equal(estimateStageSeconds(100, 100, 10000), 0);
    assert.equal(estimateStageSeconds(101, 100, 10000), null);
});

test('PBIN habit tests can reproduce bad choices and still allow a style-only test', async () => {
    const profile = createPersonality('Mistake learner');
    profile.tolerance = 0;
    profile.mistakes = { moves:[], officers:[], weights:[[0, 0, 0, 100, 0, 0]] };
    const restored = decodePersonality(encodePersonality(profile));
    class MockEngine {
        async search(fen) {
            return new Chess(fen).moves({ verbose:true }).slice(0, 2).map((move, index) =>
                ({ code:move.from + move.to + (move.promotion || ''), cp:index ? -900 : 0, mate:null }));
        }
        close() {}
    }
    const options = { games:2, lanes:1, maxPlies:1, Engine:MockEngine, random:() => 0.5 };
    const habits = await playPersonalityBatch(restored, { ...options, followHabits:true });
    const styleOnly = await playPersonalityBatch(restored, options);
    assert.equal(habits.changed, 1);
    assert.equal(habits.cpLoss, 900);
    assert.equal(styleOnly.changed, 0);
    assert.equal(styleOnly.cpLoss, 0);
});

test('habit tests select style-ranked candidates for both personalities', async () => {
    const profile = knight(), baseline = createPersonality('Pawn', { pawn:100 });
    const mistakes = { moves:[], officers:[], weights:[[100, 0, 0, 0, 0, 0]] };
    profile.mistakes = mistakes;
    baseline.mistakes = structuredClone(mistakes);
    class MockEngine {
        async search() {
            return [{ code:'e2e4', cp:0, mate:null }, { code:'g1f3', cp:0, mate:null }];
        }
        close() {}
    }
    const result = await playPersonalityBatch(profile, {
        games:2, lanes:1, maxPlies:1, Engine:MockEngine, followHabits:true, baselineProfile:baseline, random:() => 0.5
    });
    assert.equal(result.changed, 1);
    assert.equal(result.comparison.changed, 1);
    assert.match(result.games[0].pgn, /1\. Nf3/);
});

test('habit tests prepare scored groups even when other candidates have mate or missing scores', async () => {
    const profile = knight(), baseline = createPersonality('Pawn', { pawn:100 });
    const options = { games:2, lanes:1, maxPlies:1, followHabits:true, baselineProfile:baseline, random:() => 0.5 };
    for(const kind of ['mate-last', 'mate-first', 'unscored']) {
        const mateIsBest = kind === 'mate-first';
        const mistakes = { moves:[], officers:[], weights:[mateIsBest ? [0, 0, 0, 0, 100, 0] : [100, 0, 0, 0, 0, 0]] };
        profile.mistakes = mistakes;
        baseline.mistakes = structuredClone(mistakes);
        class MockEngine {
            async search() {
                const scored = [{ code:'e2e4', cp:0, mate:null }, { code:'g1f3', cp:-5, mate:null }];
                const other = { code:'d2d4', cp:null, mate:kind === 'unscored' ? null : mateIsBest ? 2 : -3 };
                return mateIsBest ? [other, ...scored] : [...scored, other];
            }
            close() {}
        }
        const result = await playPersonalityBatch(profile, { ...options, Engine:MockEngine });
        assert.match(result.games[0].pgn, /1\. Nf3/);
        assert.equal(result.comparison.changed, 1);
        const styleOnly = await playPersonalityBatch(profile, { ...options, Engine:MockEngine, followHabits:false });
        assert.equal(styleOnly.changed, 0);
        assert.match(styleOnly.games[0].pgn, mateIsBest ? /1\. d4/ : /1\. e4/);
    }
});

test('habit selection maps ranked copies to the selected category including promotions', () => {
    const fen = '7k/4P3/8/8/8/8/8/7K w - - 0 1';
    const candidates = [
        { code:'h1g1', cp:0, mate:null },
        { code:'e7e8q', cp:-900, mate:null },
        { code:'e7e8n', cp:-950, mate:null }
    ];
    const rates = { moves:[], officers:[], weights:[[0, 0, 0, 100, 0, 0]] };
    const options = { random:() => 0.5, pickFromGroup:group => ({ ...group[1] }) };
    assert.equal(selectMistakeCandidate(rates, fen, candidates, options), candidates[2]);
    assert.throws(() => selectMistakeCandidate(rates, fen, candidates, {
        ...options, pickFromGroup:() => ({ ...candidates[0] })
    }), /outside the selected category/);
});

test('Fusion fitting candidates agree with the native Fusion engine', { timeout:120000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const gpu = process.env.MAIA3_RUNTIME_GPU === '1';
    const browser = await chromium.launch(gpu ? { headless:false, args:['--enable-unsafe-webgpu'] } : {});
    try {
        const page = await browser.newPage();
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/`);
        const results = await page.evaluate(async gpu => {
            const { default:FusionEngine } = await import('/app/assets/engines/Fusion/fusionEngine.js');
            const { PersonalityFusion } = await import('/tools/booksmith/personalityFusion.js');
            const options = { 'Personal Variation':0, Randomness:0, MultiPV:16, 'Candidate Moves':16,
                UCI_Elo:1500, Enemy_Elo:1500, Personality:'Solid', 'Stockfish Weight':25, 'Score Window':150 };
            const adapter = new PersonalityFusion({ provider:gpu ? 'webgpu' : 'wasm', options });
            let finish, reject, lines = [];
            const failed = new Promise((_, fail) => { reject = fail; });
            const native = new FusionEngine(line => {
                if(line.startsWith('info depth') && line.includes(' pv ')) {
                    if(/\bmultipv 1\b/.test(line)) lines = [];
                    lines.push(line);
                }
                if(line.startsWith('bestmove ')) {
                    if(finish) finish({ code:line.split(' ')[1], lines });
                    else reject(new Error('Unexpected Fusion move during initialization.'));
                }
            }, error => reject(error), 123);
            const timeout = setTimeout(() => reject(new Error('Native Fusion parity timed out')), 90000);
            const fens = [start(), 'r1bq1rk1/p4ppp/n1pb4/1p1pN3/1P6/P2PB1P1/4PPBP/RN1Q1RK1 b - - 0 12',
                '3r4/1p3pk1/p5p1/3p3p/3b1r2/P6P/1PR1BPK1/5R2 w - - 2 5'];
            function start() { return 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'; }
            try {
                await Promise.race([Promise.all([native.stockfish.ready, native.neural]), failed]);
                for(const [name, value] of Object.entries(options)) native.command(`setoption name ${name} value ${value}`);
                const results = [];
                for(const fen of fens) {
                    lines = [];
                    const promise = new Promise(resolve => { finish = resolve; });
                    native.command('ucinewgame'); native.command(`position fen ${fen}`); native.command('go depth 5');
                    const [actual, expected] = await Promise.race([
                        Promise.all([promise, adapter.search(fen, { amount:16, depth:5 })]), failed]);
                    results.push({ fen, native:actual.code, fitted:expected[0].code,
                        nativeOrder:actual.lines.filter(line => line.includes(' multipv ')).map(line => line.match(/\bpv (\S+)/)[1]),
                        fittedOrder:expected.map(candidate => candidate.code) });
                }
                return results;
            } finally { clearTimeout(timeout); native.dispose(); adapter.close(); }
        }, gpu);
        for(const result of results) {
            assert.equal(result.fitted, result.native, result.fen);
            assert.deepEqual(result.fittedOrder, result.nativeOrder, result.fen);
        }
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('recommended Maia and Fusion drive the real BookSmith preview and batch worker', { timeout:120000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.addInitScript(() => {
            window.engineWorkers = [];
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                window.engineWorkers.push(String(args[0]));
                return Reflect.construct(target, args);
            } });
        });
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.waitForFunction(() => document.querySelector('#personality-analysis-status').textContent.startsWith('Depth')
            && document.querySelector('#personality-moves button'));
        for(const engine of ['Maia 3', 'Fusion']) {
            const profile = createPersonality(engine);
            profile.depth = 2;
            if(engine === 'Maia 3') profile.policyWeight = 100;
            profile.estimate = { recommendation:{ engine, settings:engine === 'Maia 3'
                ? { elo:1500, candidates:16 }
                : { depth:2, candidates:16, options:{ 'Personal Variation':0, Randomness:0, 'Stockfish Weight':25 } } } };
            await page.evaluate(() => { window.engineWorkers.length = 0; });
            await page.locator('#personality-import').setInputFiles({
                name:'recommended.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
            });
            await page.waitForFunction(engine => document.querySelector('#personality-title').value === engine
                && document.querySelector('#personality-analysis-status').textContent.startsWith(engine === 'Maia 3' ? 'Maia 3 Elo' : 'Depth 2')
                && document.querySelector('#personality-moves button'), engine, { timeout:60000 });
            const workers = await page.evaluate(() => window.engineWorkers);
            if(engine === 'Maia 3') {
                assert.match(await page.locator('#personality-analysis-status').innerText(), /Maia 3 Elo 1500/);
                assert.ok(workers.some(worker => worker.includes('maiaWorker.js')));
                assert.ok(!workers.some(worker => worker.includes('stockfish-')));
            } else assert.ok(workers.some(worker => worker.includes('stockfish-18-lite-single')));
            const result = await page.evaluate(async profile => {
                const worker = new Worker('/tools/booksmith/personalityWorker.js', { type:'module' });
                let timer;
                try {
                    return await new Promise((resolve, reject) => {
                        timer = setTimeout(() => reject(new Error('Recommended batch timed out')), 60000);
                        worker.onerror = error => reject(new Error(error.message));
                        worker.onmessage = ({ data }) => {
                            if(data.type === 'error') reject(new Error(data.message));
                            if(data.type === 'done') resolve({ policyEngine:data.result.policyEngine,
                                scoredChoices:data.result.scoredChoices, choices:data.result.choices });
                        };
                        worker.postMessage({ type:'batch', profile, options:{ games:2, lanes:1, depth:2, maxPlies:2, followHabits:true } });
                    });
                } finally { clearTimeout(timer); worker.terminate(); }
            }, profile);
            assert.ok(result.choices > 0);
            assert.equal(result.policyEngine, engine === 'Maia 3');
            if(engine === 'Maia 3') assert.equal(result.scoredChoices, 0);
        }
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('batch play reports actual changed choices, preserves capped games and closes every engine', async () => {
    const engines = [];
    class MockEngine {
        constructor() { engines.push(this); }
        async search(fen, { amount }) {
            const moves = new Chess(fen).moves({ verbose:true });
            return moves.sort((a, b) => (a.piece === 'p' ? 0 : a.piece === 'n' ? 1 : 2)
                - (b.piece === 'p' ? 0 : b.piece === 'n' ? 1 : 2))
                .slice(0, amount).map((move, index) => ({ code:move.from + move.to + (move.promotion || ''), cp:10 - index, mate:null }));
        }
        close() { this.closed = true; }
    }
    const result = await playPersonalityBatch(knight(), { games:2, lanes:2, maxPlies:6, Engine:MockEngine });
    assert.equal(result.games.length, 2);
    assert.ok(result.games.every(game => game.capped && game.score === null && game.result === '*'));
    assert.ok(result.choices > 0);
    assert.ok(result.cpLoss <= 50 && result.scoredChoices > 0);
    assert.ok(engines.every(engine => engine.closed));
    const depths = [];
    class DepthEngine extends MockEngine {
        async search(fen, options) { depths.push(options.depth); return super.search(fen, options); }
    }
    for(const depth of [1, 18]) {
        depths.length = 0;
        await playPersonalityBatch(knight(), { games:2, lanes:1, maxPlies:1, depth, Engine:DepthEngine });
        assert.deepEqual(depths, [depth, depth]);
    }
    await assert.rejects(playPersonalityBatch(knight(), { games:2, depth:19, Engine:DepthEngine }), /depth 1–18/);
    await assert.rejects(playPersonalityBatch(knight(), { games:2, lanes:17, Engine:MockEngine }), /1–16 boards/);
    engines.length = 0;
    const activeLanes = new Set();
    const parallel = await playPersonalityBatch(knight(), { games:18, lanes:16, maxPlies:1, Engine:MockEngine,
        onProgress:progress => activeLanes.add(progress.lane) });
    assert.equal(parallel.games.length, 18);
    assert.equal(engines.length, 16);
    assert.equal(activeLanes.size, 16);
    assert.ok(engines.every(engine => engine.closed));
    engines.length = 0;
    await playPersonalityBatch(knight(), { games:2, lanes:16, maxPlies:1, Engine:MockEngine });
    assert.equal(engines.length, 2);
    assert.ok(engines.every(engine => engine.closed));
    const controller = new AbortController(); controller.abort();
    await assert.rejects(playPersonalityBatch(knight(), { Engine:MockEngine, signal:controller.signal }), { name:'AbortError' });
    assert.ok(engines.every(engine => engine.closed));
});

test('personality tests can run and remember 16 boards', { timeout:120000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.addInitScript(() => {
            window.batchLanesSeen = [];
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                const worker = Reflect.construct(target, args);
                if(String(args[0]).includes('personalityWorker.js')) {
                    const post = worker.postMessage.bind(worker);
                    worker.postMessage = data => {
                        if(data.type === 'batch') {
                            window.batchOptions = data.options;
                            post({ ...data, options:{ ...data.options, maxPlies:1 } });
                        } else post(data);
                    };
                    worker.addEventListener('message', ({ data }) => {
                        if(data.type === 'progress') window.batchLanesSeen.push(data.lane);
                        if(data.type === 'done') window.batchResult = data.result;
                    });
                }
                return worker;
            } });
        });
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-panel:not([inert])').waitFor();
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-lanes').selectOption('16');
        await page.reload();
        await page.locator('#personality-panel:not([inert])').waitFor();
        assert.equal(await page.locator('#personality-batch-lanes').inputValue(), '16');
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-games').fill('16');
        await setPersonalityDepth(page, 1);
        await page.locator('#personality-batch-run').click();
        await page.locator('#personality-results-actions:not([hidden])').waitFor({ timeout:90000 });
        assert.equal(await page.locator('#personality-batch-error').isHidden(), true);
        const result = await page.evaluate(() => ({ lanes:window.batchOptions.lanes,
            seen:[...new Set(window.batchLanesSeen)], games:window.batchResult.games.length }));
        assert.equal(result.lanes, 16);
        assert.equal(result.seen.length, 16);
        assert.equal(result.games, 16);
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('batch style fit credits equivalent preferences and partial alignment without extra searches', async () => {
    const profile = createPersonality('Center', { center:100 });
    const cases = [
        { codes:['e2e4', 'g1f3', 'a2a3'], scores:[10, 0, 0], expected:0.5 },
        { codes:['g1f3', 'b1c3', 'a2a3'], scores:[10, 9, 0], expected:1 },
        { codes:['b1c3', 'g1f3', 'a2a3'], scores:[10, 9, 0], expected:1 },
        { codes:['a2a3', 'e2e4', 'g1f3'], scores:[10, 0, 0], expected:0 },
        { codes:['e2e4', 'g1h3', 'g1f3'], scores:[10, 9, -90], expected:1 }
    ];
    for(const { codes, scores, expected } of cases) {
        let searches = 0;
        class MockEngine {
            async search() {
                searches++;
                return codes.map((code, index) => ({ code, cp:scores[index], mate:null }));
            }
            close() {}
        }
        const result = await playPersonalityBatch(profile, {
            games:2, lanes:1, maxPlies:1, initialFen:startFen, Engine:MockEngine
        });
        assert.equal(searches, 2);
        assert.equal(result.styleFit.choices, 1);
        assert.ok(Math.abs(result.styleFit.score - expected) < 1e-12, JSON.stringify({ codes, expected, actual:result.styleFit }));
    }
});

test('batch style fit skips indistinguishable and unscored choices and supports policy preferences', async () => {
    const center = createPersonality('Center', { center:100 });
    const candidates = [
        { code:'e2e4', cp:10, mate:null },
        { code:'g1f3', cp:0, mate:null }
    ];
    const disabled = { ...center, strength:0 };
    const cases = [
        [createPersonality(), candidates],
        [disabled, candidates],
        [center, candidates.slice(0, 1)],
        [center, [{ code:'g1f3', cp:0, mate:null }, { code:'b1c3', cp:0, mate:null }]],
        [center, candidates.map(move => ({ ...move, cp:null }))],
        [center, candidates.map(move => ({ ...move, mate:1 }))]
    ];
    for(const [profile, moves] of cases) {
        class MockEngine {
            async search() { return moves; }
            close() {}
        }
        const result = await playPersonalityBatch(profile, {
            games:2, lanes:1, maxPlies:1, initialFen:startFen, Engine:MockEngine
        });
        assert.deepEqual(result.styleFit, { score:null, choices:0 });
    }
    const policy = { ...createPersonality('Policy'), policyWeight:100 };
    class PolicyEngine {
        policyEngine = true;
        async search() {
            return candidates.map((move, index) => ({ ...move, cp:0, policy:index ? 0.9 : 0.1 }));
        }
        close() {}
    }
    const result = await playPersonalityBatch(policy, {
        games:2, lanes:1, maxPlies:1, initialFen:startFen, Engine:PolicyEngine
    });
    assert.deepEqual(result.styleFit, { score:1, choices:1 });
});

test('batch default allows 320 plies before marking games unfinished', async () => {
    const chess = new Chess(), moves = [];
    let seed = 1;
    for(let ply = 0; ply < 321 && !chess.game_over(); ply++) {
        let legal = chess.moves({ verbose:true });
        const halfMoves = Number(chess.fen().split(' ')[4]);
        const preferred = halfMoves < 70 ? legal.filter(move => move.piece !== 'p' && !move.captured)
            : legal.filter(move => move.piece === 'p' || move.captured);
        if(preferred.length) legal = preferred;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        for(let i = 0; i < legal.length; i++) {
            const move = legal[(seed % legal.length + i) % legal.length];
            chess.move(move);
            if(!chess.in_threefold_repetition()) {
                moves.push(move.from + move.to + (move.promotion || ''));
                break;
            }
            chess.undo();
        }
    }
    assert.equal(moves.length, 321);
    let searches = 0;
    class LongGameEngine {
        index = 0;
        async search() { searches++; return [{ code:moves[this.index++], cp:0, mate:null }]; }
        close() {}
    }
    const result = await playPersonalityBatch(createPersonality('Long game'), {
        games:2, lanes:2, initialFen:startFen, Engine:LongGameEngine
    });
    assert.equal(searches, 640);
    assert.ok(result.games.every(game => game.capped && game.score === null));
});

test('A/B batch compares choices on the same positions without extra searches', async () => {
    let searches = 0;
    class MockEngine {
        async search(fen, { amount }) {
            searches++;
            return new Chess(fen).moves({ verbose:true }).sort((a, b) =>
                (a.piece === 'n' ? 0 : a.piece === 'p' ? 1 : 2) - (b.piece === 'n' ? 0 : b.piece === 'p' ? 1 : 2))
                .slice(0, amount).map((move, index) => ({ code:move.from + move.to + (move.promotion || ''), cp:10 - index, mate:null }));
        }
        close() {}
    }
    const a = createPersonality('A', { pawn:100 }), b = knight();
    a.engineWeight = b.engineWeight = 0;
    const options = { games:2, lanes:1, maxPlies:6, Engine:MockEngine };
    const regular = await playPersonalityBatch(b, options), regularSearches = searches;
    searches = 0;
    const result = await playPersonalityBatch(b, { ...options, baselineProfile:a });
    assert.equal(searches, regularSearches);
    assert.deepEqual(result.games, regular.games);
    assert.deepEqual(result.styleFit, regular.styleFit);
    assert.equal(result.comparison.choices, result.choices);
    assert.ok(result.comparison.changed > 0);
    assert.ok(result.comparison.metrics.knight.b > result.comparison.metrics.knight.a);
    assert.ok(result.comparison.metrics.pawn.b < result.comparison.metrics.pawn.a);
    assert.deepEqual(result.comparison.profileA, a);
    const single = await playPersonalityBatch(b, { ...options, initialFen:startFen, maxPlies:1, baselineProfile:a });
    const candidates = await new MockEngine().search(startFen, { amount:8 });
    const aMove = rankPersonality(a, startFen, candidates)[0], bMove = rankPersonality(b, startFen, candidates)[0];
    const [aFeature, bFeature] = moveFeatures(startFen, [aMove.code, bMove.code]);
    assert.equal(single.comparison.choices, 1);
    for(const rule of personalityRules) {
        assert.equal(single.comparison.metrics[rule.id].a, aFeature.features[rule.id] || 0);
        assert.equal(single.comparison.metrics[rule.id].b, bFeature.features[rule.id] || 0);
    }
    const same = await playPersonalityBatch(b, { ...options, baselineProfile:b });
    assert.equal(same.comparison.changed, 0);
    for(const values of Object.values(same.comparison.metrics)) assert.equal(values.a, values.b);
    const finished = await playPersonalityBatch(b, { ...options, initialFen:'7k/6Q1/6K1/8/8/8/8/8 b - - 0 1', baselineProfile:a });
    assert.equal(finished.comparison.choices, 0);
    await assert.rejects(playPersonalityBatch(b, { ...options, baselineProfile:{ ...a, strength:-1 } }), /Invalid personality settings/);
});

test('batch mean loss excludes moves without centipawn scores', async () => {
    class MixedScoreEngine {
        constructor() { this.calls = 0; }
        async search(fen) {
            this.calls++;
            const moves = new Chess(fen).moves({ verbose:true });
            const pawn = moves.find(move => move.piece === 'p');
            const knightMove = moves.find(move => move.piece === 'n');
            const unscored = this.calls === 3 || this.calls === 8;
            return [pawn, knightMove].map((move, index) => ({
                code:move.from + move.to + (move.promotion || ''), cp:unscored ? null : 10 - index * 10,
                mate:unscored ? 1 : null
            }));
        }
        close() {}
    }
    const result = await playPersonalityBatch(knight(), { games:2, lanes:1, maxPlies:4, Engine:MixedScoreEngine });
    assert.equal(result.choices, 4);
    assert.equal(result.scoredChoices, 2);
    assert.equal(result.cpLoss, 10);
});

test('fit engine reminder follows applied and imported personalities', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const reminder = page.locator('#personality-engine-reminder');
        const guideHabits = page.locator('#personality-guide-habits');
        const guideUse = page.locator('#personality-guide .tool-steps > li').nth(5);
        const bottomBorder = locator => locator.evaluate(node => getComputedStyle(node).borderBottomWidth);
        const guideCandidates = page.locator('#personality-guide-candidates');
        await page.locator('#personality-panel:not([inert])').waitFor();
        assert.match(await reminder.innerText(), /Apply or import a fit/);
        assert.equal(await reminder.evaluate(node => getComputedStyle(node).fontSize), '15px');
        assert.equal(await reminder.locator('p').evaluate(node => getComputedStyle(node).fontSize), '15px');
        assert.equal(await guideHabits.isHidden(), true);
        assert.equal(await bottomBorder(guideUse), '2px');
        assert.equal(await guideCandidates.isHidden(), true);
        const setupLink = page.locator('#personality-setup-details-link');
        const waitForVisibleReminder = () => page.waitForFunction(() => {
            const rect = document.querySelector('#personality-engine-reminder').getBoundingClientRect();
            const header = document.querySelector('main > header').getBoundingClientRect();
            return rect.top >= header.bottom && rect.top < innerHeight;
        }, null, { timeout:3000 });
        await setupLink.click();
        assert.equal(await page.evaluate(() => location.hash), '#personality-engine-reminder');
        assert.equal(await reminder.locator('details').count(), 0);
        await waitForVisibleReminder();
        await setupLink.evaluate(node => node.scrollIntoView({ block:'start' }));
        assert.ok(await reminder.evaluate(node => node.getBoundingClientRect().bottom < 0));
        await setupLink.click();
        await waitForVisibleReminder();
        const gaps = {};
        const guideGap = () => page.evaluate(() => document.querySelector('#personality-guide').getBoundingClientRect().top
            - document.querySelector('#personality-panel').getBoundingClientRect().bottom);
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            gaps[width] = await guideGap();
        }
        const checkGap = async () => {
            for(const width of [1280, 375, 256]) {
                await page.setViewportSize({ width, height:800 });
                const gap = await guideGap();
                assert.ok(Math.abs(gap - gaps[width]) <= 25, JSON.stringify({ width, before:gaps[width], after:gap }));
                const layout = await reminder.evaluate(node => ({ width:node.getBoundingClientRect().width, scroll:node.scrollWidth, client:node.clientWidth }));
                assert.ok(layout.width <= width && layout.scroll <= layout.client, JSON.stringify({ width, layout }));
            }
            await page.setViewportSize({ width:1280, height:800 });
        };
        await page.setViewportSize({ width:1280, height:800 });
        const mistakes = { moves:[], officers:[], weights:[[40, 20, 10, 10, 10, 10]] };
        const importProfile = async (name, recommendation, habits) => {
            const profile = { ...createPersonality(name), depth:3, estimate:{ recommendation },
                ...(habits ? { mistakes:habits } : {}) };
            await page.locator('#personality-import').setInputFiles({
                name:'fit.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
            });
            await page.waitForFunction(value => document.querySelector('#personality-title').value === value, name);
        };
        await importProfile('Habits only', undefined, mistakes);
        assert.equal(await guideHabits.isVisible(), true);
        assert.equal(await bottomBorder(guideUse), '2px');
        assert.equal(await bottomBorder(guideHabits), '2px');
        assert.equal(await guideCandidates.isHidden(), true);
        await importProfile('Fusion fit', { engine:'Fusion', settings:{ depth:3, candidates:16, options:{
            UCI_Elo:1800, Enemy_Elo:1600, Personality:'Solid', 'Stockfish Weight':25,
            'Score Window':150, 'Max Centipawn Loss':100, MultiPV:16, 'Candidate Moves':16, 'Personal Variation':0, Randomness:0,
            'Maia Temperature':100, 'Personality Strength':100, 'Human Plausibility':50, 'Tactical Safety':true, 'Top P':95, 'Random Seed':0
        } } }, mistakes);
        assert.match(await reminder.innerText(), /For this fit, use Fusion at "Depth" 3, using 16 candidates/);
        assert.equal(await reminder.locator(':scope > p').evaluate(node => getComputedStyle(node).fontSize), '15px');
        assert.equal(await reminder.locator('summary').evaluate(node => getComputedStyle(node).fontSize), '15px');
        assert.equal(await reminder.locator('details p').evaluate(node => getComputedStyle(node).fontSize), '14px');
        assert.equal(await guideHabits.isVisible(), true);
        assert.match(await guideHabits.innerText(), /Your personality has learned mistake rates\./);
        assert.equal(await guideCandidates.innerText(), ' Your Auto-fit recommends 16 move suggestions.');
        assert.equal(await reminder.locator('details').evaluate(details => details.open), false);
        const fusionText = await reminder.textContent();
        assert.match(fusionText, /"UCI_Elo" 1800.*"Enemy_Elo" 1600.*"Personality" Solid.*"Stockfish Weight" 25.*"Score Window" 150.*"Max Centipawn Loss" 100/);
        assert.match(fusionText, /enable "Advanced Elo" and set the Fusion options/);
        assert.match(fusionText, /"MultiPV" 16/);
        assert.match(fusionText, /other Fusion style options use their defaults/);
        assert.doesNotMatch(fusionText, /·|PBIN depth|not set automatically|Fit recommendation:/);
        assert.deepEqual(await reminder.locator('a').evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('shl'))),
            ['chessEngine', 'enableAdvancedElo', 'enableAdvancedElo']);
        await checkGap();
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            assert.ok(await guideHabits.evaluate(node => node.scrollWidth <= node.clientWidth));
            await setupLink.click();
            assert.equal(await reminder.locator('details').evaluate(details => details.open), true);
            assert.ok(await reminder.evaluate(node => node.scrollWidth <= node.clientWidth));
            await waitForVisibleReminder();
            await setupLink.evaluate(node => node.scrollIntoView({ block:'start' }));
            assert.ok(await reminder.evaluate(node => node.getBoundingClientRect().bottom < 0));
            await setupLink.click();
            assert.equal(await reminder.locator('details').evaluate(details => details.open), true);
            await waitForVisibleReminder();
            await reminder.locator('summary').click();
        }
        await page.setViewportSize({ width:1280, height:800 });
        await reminder.locator('summary').click();
        await setPersonalityDepth(page, 4);
        assert.equal(await reminder.locator('details').evaluate(details => details.open), true);
        assert.match(await reminder.innerText(), /"Depth" 3/);
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        await reminder.waitFor({ state:'visible' });
        assert.match(await reminder.innerText(), /Fusion.*"Depth" 3/);
        assert.equal(await guideHabits.isVisible(), true);
        assert.equal(await guideCandidates.innerText(), ' Your Auto-fit recommends 16 move suggestions.');
        assert.equal(await reminder.locator('details').evaluate(details => details.open), false);
        await importProfile('Maia fit', { engine:'Maia 3', settings:{ elo:2400, candidates:8 } });
        assert.match(await reminder.textContent(), /Maia 3.*"Engine Elo" and "Enemy Elo" to 2,400/);
        assert.equal(await guideHabits.isHidden(), true);
        assert.equal(await bottomBorder(guideUse), '2px');
        assert.equal(await guideCandidates.innerText(), ' Your Auto-fit recommends 8 move suggestions.');
        assert.doesNotMatch(await reminder.textContent(), /PBIN depth|depth searches/);
        await checkGap();
        await importProfile('Nodes fit', { engine:'Stockfish 17 lite', settings:{ limits:{ nodes:100000 }, candidates:16 } });
        assert.match(await reminder.textContent(), /100,000 nodes.*"Advanced Elo".*"Depth \/ nodes" and set "Search Nodes" to 100,000.*"MultiPV" to 16/);
        assert.match(await reminder.textContent(), /"UCI_LimitStrength" to false and "Skill Level" to 20/);
        await checkGap();
        await importProfile('Time fit', { engine:'Stockfish 17 lite', settings:{ limits:{ movetimeMs:250 }, candidates:16 } });
        assert.match(await reminder.textContent(), /250 ms per move.*"Engine movetime" and set "Engine movetime \(ms\)" to 250/);
        await checkGap();
        await importProfile('Fit without count', { engine:'Stockfish 17 lite', settings:{ depth:3 } }, mistakes);
        assert.equal(await guideHabits.isVisible(), true);
        assert.equal(await guideCandidates.isHidden(), true);
        await importProfile('Fit with one candidate', { engine:'Stockfish 17 lite', settings:{ depth:3, candidates:1 } }, mistakes);
        assert.equal(await guideCandidates.innerText(), ' Your Auto-fit recommends 1 move suggestion.');
        await importProfile('Fit with invalid count', { engine:'Stockfish 17 lite', settings:{ depth:3, candidates:0 } }, mistakes);
        assert.equal(await guideCandidates.isHidden(), true);
        await page.locator('#personality-preset').selectOption('default');
        assert.match(await reminder.innerText(), /Apply or import a fit/);
        assert.equal(await guideHabits.isHidden(), true);
        assert.equal(await guideCandidates.isHidden(), true);
        assert.equal(await bottomBorder(guideUse), '2px');

        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.fitReminderWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('#autofit-panel > summary').click();
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        await page.locator('#autofit-learn').click();
        const recommendation = { engine:'Stockfish 18 lite', settings:{ depth:5, candidates:16 }, personality:{ tolerance:50 } };
        const profile = { ...createPersonality('Applied fit'), depth:5, estimate:{ recommendation }, mistakes };
        await page.evaluate(({ profile, recommendation }) => window.fitReminderWorker.onmessage({ data:{ type:'done',
            result:{ profile, report:{ match:0.5, heldout:20, issues:[], recommendation } } } }), { profile, recommendation });
        assert.match(await reminder.innerText(), /Apply or import a fit/);
        await page.locator('#autofit-apply').click();
        assert.match(await reminder.innerText(), /using 16 candidates/);
        assert.equal(await guideHabits.isVisible(), true);
        assert.equal(await guideCandidates.innerText(), ' Your Auto-fit recommends 16 move suggestions.');
        assert.match(await reminder.textContent(), /Stockfish 18 lite.*"Depth" 5.*"Search Nodes" set to 0/);
        await checkGap();
        await page.locator('#autofit-learn').click();
        const refitted = { ...createPersonality('Refitted'), depth:5, estimate:{ recommendation } };
        await page.evaluate(({ profile, recommendation }) => window.fitReminderWorker.onmessage({ data:{ type:'done',
            result:{ profile, report:{ match:0.5, heldout:20, issues:[], recommendation } } } }), { profile:refitted, recommendation });
        assert.equal(await guideHabits.isVisible(), true);
        await page.locator('#autofit-apply').click();
        assert.equal(await guideHabits.isHidden(), true);
        assert.equal(await bottomBorder(guideUse), '2px');
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        await page.locator('#personality-panel:not([inert])').waitFor();
        assert.equal(await guideHabits.isHidden(), true);
        assert.equal(await bottomBorder(guideUse), '2px');
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('fit reminder app links highlight their settings', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url:`${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.route('https://**', route => route.abort());
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global:{ chessEngineProfile:'default',
                profiles:{ default:{ chessEngine:'acas-fusion', engineElo:1800, engineEnemyElo:1600 } } } }));
        });
        const page = await context.newPage();
        await page.addInitScript(await buildUserscript());
        for(const key of ['chessEngine', 'engineElo', 'engineEnemyElo', 'moveSuggestionAmount', 'enableAdvancedElo']) {
            await page.goto(`http://localhost/A.C.A.S/app/?shl=${key}`);
            await page.locator(`.custom-input.setting-highlight:has(input[data-key="${key}"])`).waitFor();
            if(key === 'enableAdvancedElo') assert.equal(await page.locator('#elo-floaty').evaluate(dialog => dialog.open), true);
        }
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('Auto-fit uses game files and applies only an accepted result', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        const errors = [];
        page.on('pageerror', failure => errors.push(failure.message));
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        assert.deepEqual(await page.locator('#personality-main-controls input').evaluateAll(inputs =>
            inputs.slice(0, 2).map(input => ({ id:input.id, min:input.min, max:input.max }))),
        [{ id:'personality-rule-depth', min:'1', max:'18' }, { id:'personality-rule-strength', min:'0', max:'100' }]);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.fitWorker = { postMessage(message) { window.fitRequest = message; }, terminate() { this.terminated = true; } };
            } });
        });
        const dock = page.locator('#autofit-panel');
        assert.ok((await dock.boundingBox()).x < 20);
        assert.equal(await dock.locator('.autofit-toggle h2').innerText(), 'Auto-fit personality');
        assert.equal(await dock.locator('.autofit-toggle > i').first().getAttribute('class'), 'bi bi-lightbulb');
        assert.equal(await page.locator('#personality-test-heading').innerText(), 'Test personality');
        await dock.locator('.autofit-toggle').click();
        assert.equal(await page.locator('#autofit-games-help').isVisible(), true);
        assert.equal(await page.locator('#autofit-status').innerText(), 'Waiting for games.');
        assert.equal(await page.locator('#autofit-mode, #autofit-engine').count(), 0);
        assert.equal(await page.locator('#autofit-file').isVisible(), true);
        assert.equal(await page.locator('#autofit-file').evaluate(input => getComputedStyle(input).opacity), '0');
        await page.evaluate(() => {
            window.fitFileClicks = 0;
            document.querySelector('#autofit-file').addEventListener('click', () => window.fitFileClicks++);
        });
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const selects = await page.locator('.book-page select').evaluateAll(nodes => nodes.map(node => {
                const style = getComputedStyle(node);
                return { id:node.id, padding:parseFloat(style.paddingRight), overflow:style.textOverflow };
            }));
            assert.ok(selects.every(select => select.padding >= 36 && select.overflow === 'ellipsis'), JSON.stringify({ width, selects }));
            const point = await page.locator('#autofit-file').evaluate(input => {
                const button = input.nextElementSibling.getBoundingClientRect();
                const row = input.closest('.tool-field').getBoundingClientRect();
                return { x:(button.right + row.right) / 2, y:(button.top + button.bottom) / 2, gap:row.right - button.right };
            });
            assert.ok(point.gap > 2, JSON.stringify({ width, point }));
            await page.mouse.click(point.x, point.y);
            assert.equal(await page.evaluate(() => window.fitFileClicks), 0);
        }
        await page.setViewportSize({ width:1280, height:800 });
        const chooser = page.waitForEvent('filechooser');
        await page.locator('#autofit-file').click();
        await chooser;
        assert.equal(await page.evaluate(() => window.fitFileClicks), 1);
        await page.locator('#autofit-file').setInputFiles({ name:'bad.pdf', mimeType:'application/pdf', buffer:Buffer.from('bad') });
        assert.match(await page.locator('#autofit-error').innerText(), /Choose a \.pgn or \.txt/);
        assert.equal(await page.locator('#autofit-games-help').isVisible(), true);
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.txt', mimeType:'text/plain', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
        assert.equal(await page.locator('#autofit-status').innerText(), 'Ready to learn.');
        assert.equal(await page.locator('#autofit-filename').innerText(), 'Hero.txt');
        assert.equal(await page.locator('#autofit-player-name').inputValue(), 'Hero');
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.waitForFunction(() => document.querySelector('#autofit-filename').textContent === 'Hero.pgn');
        assert.equal(await page.locator('#autofit-filename').innerText(), 'Hero.pgn');
        assert.equal(await page.locator('#autofit-player-name').inputValue(), 'Hero');
        assert.equal(await page.locator('#autofit-game-count').innerText(), '10 games in period (5 different games minimum).');
        await page.locator('#autofit-player-name').selectOption('Other 0');
        assert.equal(await page.locator('#autofit-game-count').innerText(), '1 game in period (5 different games minimum).');
        await page.locator('#autofit-player-name').selectOption('Hero');
        assert.ok(Number(await page.locator('#autofit-player button[type="submit"]').evaluate(node => getComputedStyle(node).fontWeight)) >= 700);
        const boardStyle = () => page.locator('#personality-board').evaluate(node =>
            ({ opacity:getComputedStyle(node).opacity, filter:getComputedStyle(node).filter }));
        const labelOpacity = () => page.locator('#personality-panel .maia-field-label:not(.personality-summary-row .maia-field-label)').evaluateAll(nodes =>
            nodes.map(node => getComputedStyle(node).opacity));
        const summaryOpacity = () => page.locator('.personality-summary-row').evaluate(node => getComputedStyle(node).opacity);
        const headingOpacity = () => page.locator('.personality-rule-jump, .personality-rule-group-phases h3, .personality-rule-group h3.maia-field-label')
            .evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
        assert.ok((await headingOpacity()).length > 2 && (await headingOpacity()).every(opacity => opacity === '1'));
        assert.ok((await labelOpacity()).every(opacity => opacity === '1'));
        assert.equal(await summaryOpacity(), '1');
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        await page.locator('#autofit-moves').selectOption('1200');
        await page.locator('#personality-rule-tolerance').evaluate(input => {
            input.value = '100'; input.dispatchEvent(new Event('input'));
        });
        await page.locator('#autofit-player button[type="submit"]').click();
        assert.deepEqual(await boardStyle(), { opacity:'0.45', filter:'grayscale(1)' });
        assert.ok((await labelOpacity()).every(opacity => opacity === '0.45'));
        assert.ok((await headingOpacity()).every(opacity => opacity === '0.45'));
        assert.equal(await summaryOpacity(), '0.45');
        assert.equal(await page.locator('#personality-summary').evaluate(node => getComputedStyle(node).opacity), '1');
        assert.equal(await page.locator('#personality-rule-strength').evaluate(input =>
            getComputedStyle(input.closest('.personality-control').querySelector('.maia-field-label label')).opacity), '1');
        await page.setViewportSize({ width:375, height:800 });
        assert.deepEqual(await boardStyle(), { opacity:'0.45', filter:'grayscale(1)' });
        assert.ok((await headingOpacity()).every(opacity => opacity === '0.45'));
        await page.setViewportSize({ width:1280, height:800 });
        assert.equal(await page.locator('#autofit-eta').isVisible(), true);
        assert.match(await page.locator('#autofit-eta').innerText(), /^Estimating \| \d+s elapsed$/);
        assert.equal(await page.locator('#personality-batch-run').isDisabled(), true);
        assert.deepEqual(await page.evaluate(() => ({ type:window.fitRequest.type, player:window.fitRequest.player,
            moves:window.fitRequest.maxSamples, fitDepth:window.fitRequest.fitDepth, tolerance:window.fitRequest.tolerance })),
            { type:'estimate', player:'Hero', moves:1200, fitDepth:true, tolerance:100 });
        const estimates = await page.evaluate(() => {
            let now = performance.now();
            Object.defineProperty(performance, 'now', { configurable:true, value:() => now });
            try {
                const progress = (stage, completed, total) => {
                    window.fitWorker.onmessage({ data:{ type:'progress', stage, completed, total } });
                    return document.querySelector('#autofit-eta').textContent;
                };
                const output = [progress('Analyzing moves', 1, 100)];
                now += 1000; output.push(progress('Analyzing moves', 25, 100));
                now += 100; output.push(progress('Analyzing moves', 26, 100));
                now += 100; output.push(progress('Analyzing moves', 30, 100));
                now += 4900; output.push(progress('Analyzing moves', 35, 100));
                output.push(progress('Analyzing moves', 100, 100));
                output.push(progress('Comparing depth 4', 1, 100));
                now += 1000; output.push(progress('Comparing depth 4', 20, 100));
                return output;
            } finally { delete performance.now; }
        });
        assert.match(estimates[0], /^Estimating/);
        assert.ok(estimates.slice(1, 4).every(text => text.startsWith('~3s left')), estimates.join('\n'));
        assert.match(estimates[4], /^~12s left \| \d+s elapsed$/);
        assert.match(estimates[5], /^~0s left/);
        assert.match(estimates[6], /^Estimating/);
        assert.match(estimates[7], /^~4s left/);
        await page.locator('#autofit-stop').click();
        assert.equal(await page.evaluate(() => window.fitRequest.type), 'stop');
        await page.evaluate(() => window.fitWorker.onmessage({ data:{ type:'stopped' } }));
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        assert.ok((await labelOpacity()).every(opacity => opacity === '1'));
        assert.ok((await headingOpacity()).every(opacity => opacity === '1'));
        assert.equal(await summaryOpacity(), '1');
        assert.equal(await page.locator('#autofit-eta').isHidden(), true);
        assert.match(await page.locator('#autofit-status').innerText(), /not changed/);
        await page.locator('#autofit-search').selectOption('nodes-100000');
        await page.locator('#autofit-compare-maia').check();
        await page.locator('#autofit-learn').click();
        assert.deepEqual(await page.evaluate(() => ({ fitDepth:window.fitRequest.fitDepth,
            searchLimits:window.fitRequest.searchLimits, compareMaia:window.fitRequest.compareMaia })),
        { fitDepth:false, searchLimits:{ nodes:100000 }, compareMaia:true });
        await page.evaluate(() => window.fitWorker.onmessage({ data:{ type:'stopped' } }));
        await page.locator('#autofit-search').selectOption('depth');
        await page.locator('#autofit-compare-maia').uncheck();
        await page.locator('#autofit-player button[type="submit"]').click();
        await page.evaluate(() => window.fitWorker.onmessage({ data:{ type:'error', message:'Fit unavailable' } }));
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        assert.equal(await page.locator('#autofit-error').innerText(), 'Fit unavailable');
        assert.equal(await page.locator('#personality-rule-knight').inputValue(), '100');
        await page.locator('#autofit-player button[type="submit"]').click();
        const learned = createPersonality('Hero', { pawn:60 });
        learned.depth = 3;
        await page.evaluate(profile => window.fitWorker.onmessage({ data:{ type:'done', result:{ profile, report:{
            match:0.396, heldout:1200, issues:[], estimatedDepth:3, depthRating:1600,
            primary:{ phase:'middlegame', scope:'unseen', moves:100, match:0.6 },
            phases:{ opening:{ moves:200, match:0.8 }, middlegame:{ moves:700, match:0.5, unseenMoves:100, unseenMatch:0.6 },
                endgame:{ moves:300, match:0.4 } },
            recommendation:{ engine:'Stockfish 17 lite', settings:{ depth:3, candidates:16, limits:{ nodes:100000 } }, personality:{ tolerance:200 } },
            policyComparison:{ heldout:{ match:0.4, moves:1200 }, phases:{ middlegame:{ unseenMoves:100, unseenMatch:0.5 } },
                preferred:false, settings:{ elo:1600 } }
        } } } }), learned);
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        assert.equal(await page.locator('#autofit-status').textContent(), 'Fit complete.');
        assert.equal(await page.locator('#autofit-results').isHidden(), false);
        assert.equal(await page.locator('#autofit-results summary').count(), 0);
        assert.equal(await page.locator('#autofit-results > strong').innerText(), 'Here are your results! :)');
        assert.doesNotMatch(await page.locator('#autofit-results').innerText(), /Style fit/);
        assert.match(await page.locator('#autofit-phase-results').innerText(), /Opening[\s\S]*80\.0%[\s\S]*Middlegame[\s\S]*50\.0%[\s\S]*Endgame[\s\S]*40\.0%/);
        assert.deepEqual(await page.locator('#autofit-phase-results > div').evaluateAll(rows =>
            rows.map(row => [...row.children].map(cell => cell.textContent))), [
            ['Opening', '80.0% (200 moves)'], ['Middlegame', '50.0% (700 moves)'], ['Endgame', '40.0% (300 moves)']
        ]);
        assert.doesNotMatch(await page.locator('#autofit-results').innerText(), /New middlegame|Opening is the first 12 moves|New positions exclude/);
        assert.match(await page.locator('#autofit-recommendation').innerText(), /Board analysis and Test personality use the Depth slider\./);
        assert.match(await page.locator('#autofit-recommendation').innerText(), /Depth 3 is an estimate from Elo 1600, not a tested depth/);
        assert.match(await page.locator('#autofit-maia-result').innerText(), /Maia 3 without PBIN: 40\.0%/);
        await page.locator('#autofit-clear').click();
        await page.locator('#autofit-learn').click();
        await page.evaluate(profile => window.fitWorker.onmessage({ data:{ type:'done', result:{ profile, report:{
            match:0.5, heldout:1200, issues:[], selectionFocus:'middlegame', estimatedDepth:3, depthRating:1600,
            primary:{ phase:'middlegame', scope:'unseen', moves:100, match:0.6 },
            phases:{ opening:{ moves:200, match:0.8 }, middlegame:{ moves:700, match:0.5, unseenMoves:100, unseenMatch:0.6 },
                endgame:{ moves:300, match:0.4 } },
            policyBlend:{ elo:2400, preferred:true, heldout:{ moves:800, match:0.57 },
                phases:{ opening:{ moves:200, match:0.55 }, middlegame:{ moves:300, match:0.54, unseenMoves:300, unseenMatch:0.54 },
                    endgame:{ moves:300, match:0.61 } } },
            recommendation:{ engine:'Maia 3', settings:{ elo:2400, candidates:16 },
                stockfish:{ settings:{ depth:10, candidates:16 } } }
        } } } }), learned);
        assert.equal(await page.locator('#autofit-status').textContent(), 'Fit complete.');
        assert.match(await page.locator('#autofit-recommendation').innerText(), /^Maia 3 at Elo 2400, 16 candidates/);
        assert.match(await page.locator('#autofit-recommendation').innerText(), /Depth 3 is an estimate from Elo 1600, not a tested depth/);
        assert.match(await page.locator('#autofit-maia-result').innerText(), /depth 10: 50\.0%[\s\S]*Maia 3 with this PBIN: 57\.0% on 800/);
        assert.match(await page.locator('#autofit-phase-results').innerText(), /Opening[\s\S]*55\.0%[\s\S]*Middlegame[\s\S]*54\.0%[\s\S]*Endgame[\s\S]*61\.0%/);
        await page.locator('#autofit-clear').click();
        await page.locator('#autofit-learn').click();
        await page.evaluate(profile => window.fitWorker.onmessage({ data:{ type:'done', result:{ profile, report:{
            match:0.5, heldout:20, issues:[],
            fusionComparison:{ preferred:true, heldout:{ moves:20, match:0.65 }, fallbackMoves:2,
                settings:{ Personality:'Solid', UCI_Elo:1500, 'Stockfish Weight':25, 'Score Window':150, 'Max Centipawn Loss':100 },
                phases:{ opening:{ moves:0, match:null }, middlegame:{ moves:120, match:0.35, unseenMoves:20, unseenMatch:0.65 } } },
            recommendation:{ engine:'Fusion', settings:{ depth:3, candidates:16 },
                stockfish:{ settings:{ depth:3, candidates:16 } } }
        } } } }), learned);
        assert.match(await page.locator('#autofit-recommendation').innerText(), /^Fusion at depth 3, 16 candidates, Solid/);
        assert.match(await page.locator('#autofit-maia-result').innerText(), /65\.0%.*2 positions.*bypasses tactical safety/);
        assert.deepEqual(await page.locator('#autofit-phase-results > div').evaluateAll(rows =>
            rows.map(row => [...row.children].map(cell => cell.textContent))), [['Opening', 'No moves'], ['Middlegame', '35.0% (120 moves)']]);
        assert.equal(await page.locator('#autofit-eta').isHidden(), true);
        for(const width of [1280, 500, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.locator('.autofit-card').evaluate(card => {
                const bounds = card.getBoundingClientRect();
                const results = card.querySelector('#autofit-results'), rect = results.getBoundingClientRect();
                const apply = card.querySelector('#autofit-apply').getBoundingClientRect(), style = getComputedStyle(results);
                const controls = card.querySelector('#autofit-player-controls').getBoundingClientRect();
                const header = card.closest('#autofit-panel').querySelector('.autofit-toggle').getBoundingClientRect();
                const phases = card.querySelector('#autofit-phase-results').getBoundingClientRect();
                const recommendation = card.querySelector('#autofit-recommendation').getBoundingClientRect();
                return { left:bounds.left, right:bounds.right,
                    results:rect.toJSON(), apply:apply.toJSON(), fontSize:style.fontSize,
                    headingSize:getComputedStyle(results.querySelector(':scope > strong')).fontSize, border:style.borderTopWidth,
                    controls:controls.toJSON(), header:header.toJSON(), phaseGap:recommendation.top - phases.bottom,
                    statusWidth:card.querySelector('#autofit-status').getBoundingClientRect().width, overflow:results.scrollWidth > results.clientWidth,
                    cells:[...card.querySelectorAll('.autofit-phase-results > div > span')].map(cell => cell.getBoundingClientRect().toJSON()) };
            });
            assert.ok(layout.cells.every(cell => cell.left >= layout.left && cell.right <= layout.right), JSON.stringify({ width, layout }));
            assert.ok(layout.results.bottom <= layout.apply.top && layout.results.left >= layout.left && layout.results.right <= layout.right
                && layout.fontSize === '14px' && layout.headingSize === '15px' && layout.border === '1px' && layout.statusWidth === 1 && !layout.overflow,
            JSON.stringify({ width, layout }));
            assert.ok(Math.abs(layout.results.left - layout.controls.left) < 1
                && Math.abs(layout.results.right - layout.controls.right) < 1
                && Math.abs(layout.results.top - layout.controls.top) < 1
                && Math.abs(layout.results.top - layout.header.bottom) < 1
                && Math.abs(layout.apply.top - layout.results.bottom - 10) < 1 && layout.phaseGap >= 8,
            JSON.stringify({ width, layout }));
        }
        await page.setViewportSize({ width:1280, height:800 });
        assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
        assert.equal(await page.locator('#personality-title').inputValue(), 'Knight fan');
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '5');
        await page.locator('#autofit-apply').click();
        assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
        assert.equal(await page.locator('#autofit-file').isVisible(), true);
        assert.equal(await page.locator('#autofit-player-name').isVisible(), true);
        assert.equal(await page.locator('#personality-title').inputValue(), 'Hero');
        assert.equal(await page.locator('#personality-rule-pawn').inputValue(), '60');
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '3');
        await page.waitForFunction(() => document.querySelector('#personality-analysis-status').textContent.startsWith('Depth 3'), null, { timeout:30000 });
        await page.locator('#autofit-file').setInputFiles({ name:'bad.pdf', mimeType:'application/pdf', buffer:Buffer.from('bad') });
        assert.match(await page.locator('#autofit-error').innerText(), /Choose a \.pgn or \.txt/);
        assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
        assert.equal(await page.locator('#autofit-player-name').inputValue(), 'Hero');
        await page.locator('#autofit-period').selectOption('custom');
        await page.locator('#autofit-from').fill('2025-01-01');
        await page.locator('#autofit-to').fill('2024-01-01');
        assert.match(await page.locator('#autofit-error').innerText(), /valid date range/);
        await page.locator('#autofit-period').selectOption('all');
        await page.locator('#autofit-player button[type="submit"]').click();
        const newer = createPersonality('Hero', { pawn:35 });
        await page.evaluate(profile => window.fitWorker.onmessage({ data:{ type:'done',
            result:{ profile, report:{ match:0.5, heldout:20, issues:[] } } } }), newer);
        await page.locator('#personality-rule-pawn').evaluate(input => {
            input.value = '50'; input.dispatchEvent(new Event('input'));
        });
        assert.equal(await page.locator('#autofit-apply').isHidden(), true);
        await page.locator('#autofit-player button[type="submit"]').click();
        await page.evaluate(() => document.dispatchEvent(new Event('booksmith-personality-restored')));
        assert.equal(await page.evaluate(() => window.fitWorker.terminated), true);
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        await page.evaluate(profile => window.fitWorker.onmessage({ data:{ type:'done',
            result:{ profile, report:{ match:0.5, heldout:20, issues:[] } } } }), newer);
        assert.equal(await page.locator('#autofit-apply').isHidden(), true);
        assert.equal(await page.locator('#personality-batch-run').isDisabled(), false);
        await page.evaluate(() => {
            const NativeWorker = window.Worker;
            window.Worker = new Proxy(NativeWorker, { construct(target, args) {
                if(String(args[0]).includes('personalityWorker.js')) throw new Error('Worker unavailable');
                return Reflect.construct(target, args);
            } });
        });
        await page.locator('#autofit-player button[type="submit"]').click();
        assert.equal(await page.locator('#autofit-error').innerText(), 'Worker unavailable');
        assert.equal(await page.locator('#personality-batch-run').isDisabled(), false);
        await page.evaluate(() => {
            document.querySelector('.personality-autofit').open = false;
            document.querySelector('.personality-bench').open = false;
        });
        for(const width of [256, 375, 480, 481]) {
            await page.setViewportSize({ width, height:800 });
            assert.equal(await dock.isVisible(), true);
            assert.equal(await page.locator('.personality-bench').isVisible(), true);
            const [fit, test] = await Promise.all([dock.boundingBox(), page.locator('.personality-bench').boundingBox()]);
            assert.ok(fit.y + fit.height <= test.y || fit.x + fit.width <= test.x, JSON.stringify({ width, fit, test }));
        }
        await page.setViewportSize({ width:256, height:800 });
        await dock.locator('.autofit-toggle').focus();
        await page.keyboard.press('Enter');
        assert.equal(await dock.evaluate(element => element.open), true);
        await page.setViewportSize({ width:375, height:800 });
        const bounds = await dock.boundingBox();
        assert.ok(bounds.x === 0 && bounds.width === 375 && bounds.y + bounds.height <= 800);
        assert.equal(await page.locator('.personality-bench').isVisible(), false);
        for(const [width, height] of [[256, 400], [375, 800], [480, 800], [481, 800], [650, 800], [851, 800], [1280, 800]]) {
            await page.setViewportSize({ width, height });
            const [fit, test] = await Promise.all([dock.boundingBox(), page.locator('.personality-bench').boundingBox()]);
            assert.ok(fit.x >= 0 && fit.x + fit.width <= width + 1 && fit.y >= 0 && fit.y + fit.height <= height + 1,
                JSON.stringify({ width, height, fit }));
            assert.equal(await dock.locator('.autofit-toggle').isVisible(), true);
            if(width <= 480) {
                assert.equal(test, null);
                for(const selector of ['#autofit-file', '#autofit-player-name']) {
                    const control = page.locator(selector);
                    await control.scrollIntoViewIfNeeded();
                    assert.equal(await control.evaluate(node => {
                        const rect = node.getBoundingClientRect();
                        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                        return hit === node || node.contains(hit);
                    }), true, `${selector} at ${width}x${height}`);
                }
                assert.notEqual(await page.locator('.personality-docks').evaluate(node => getComputedStyle(node).borderTopWidth), '0px');
            } else {
                assert.ok(test && test.x >= 0 && test.x + test.width <= width + 1
                    && (fit.y + fit.height <= test.y + 1 || fit.x + fit.width <= test.x + 1), JSON.stringify({ width, height, fit, test }));
            }
        }
        await page.reload();
        assert.equal(await page.locator('#personality-title').inputValue(), 'Hero');
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Auto-fit uses its own Max loss ceiling and applies the fitted value', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-panel:not([inert])').waitFor();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.maxLossWorker = { postMessage(message) { window.maxLossRequest = message; }, terminate() {} };
            } });
        });
        await page.locator('.autofit-toggle').click();
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        const input = page.locator('#autofit-max-loss'), slider = page.locator('#personality-rule-tolerance');
        const influence = page.locator('#personality-rule-strength'), priority = page.locator('#personality-rule-engineWeight');
        assert.equal(await input.inputValue(), '50');
        await slider.evaluate(node => { node.value = '100'; node.dispatchEvent(new Event('input')); });
        assert.equal(await input.inputValue(), '100');
        await input.fill('300');
        await slider.evaluate(node => { node.value = '125'; node.dispatchEvent(new Event('input')); });
        assert.equal(await input.inputValue(), '300');
        assert.equal(await slider.inputValue(), '125');
        for(const value of ['', '-1', '1001', '12.5']) {
            await input.fill(value);
            assert.equal(await input.evaluate(node => node.checkValidity()), false);
            await page.locator('#autofit-player').evaluate(form => form.requestSubmit());
            assert.equal(await page.evaluate(() => window.maxLossRequest), undefined);
        }
        for(const value of ['0', '1000']) {
            await input.fill(value);
            assert.equal(await input.evaluate(node => node.checkValidity()), true);
        }
        await input.fill('300');
        await page.locator('#autofit-learn').click();
        assert.equal(await page.evaluate(() => window.maxLossRequest.tolerance), 300);
        assert.equal(await slider.inputValue(), '125');
        const profile = { ...createPersonality('Fitted'), tolerance:90, strength:50, engineWeight:0 };
        await page.evaluate(profile => window.maxLossWorker.onmessage({ data:{ type:'done',
            result:{ profile, report:{ match:0.5, heldout:20, issues:[] } } } }), profile);
        assert.equal(await slider.inputValue(), '125');
        assert.equal(await influence.inputValue(), '100');
        assert.equal(await priority.inputValue(), '25');
        await page.locator('#autofit-apply').click();
        assert.equal(await slider.inputValue(), '90');
        assert.equal(await influence.inputValue(), '50');
        assert.equal(await priority.inputValue(), '0');
        assert.equal(await input.inputValue(), '90');
        await input.fill('240');
        const imported = { ...createPersonality('Imported'), tolerance:65.5 };
        await page.locator('#personality-import').setInputFiles({
            name:'profile.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(imported))
        });
        await page.waitForFunction(() => document.querySelector('#personality-title').value === 'Imported');
        assert.equal(await input.inputValue(), '66');
        assert.equal(await slider.inputValue(), '66');
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await input.inputValue(), '50');
    } finally {
        await browser.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('Auto-fit filters and submits shorter player periods', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.periodWorker = { postMessage(message) { window.periodRequest = message; }, terminate() {} };
            } });
        });
        await page.locator('.autofit-toggle').click();
        const dates = ['2024.03.31', '2024.02.29', '2024.02.28', '2023.12.31', '2023.12.30', '2023.09.30', '2023.09.29'];
        const pgn = dates.map((date, index) =>
            `[White "Hero"]\n[Black "Opponent ${index}"]\n[UTCDate "${date}"]\n\n1. e4 e5 *`).join('\n\n');
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(pgn) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        assert.deepEqual(await page.locator('#autofit-period option').evaluateAll(options =>
            options.slice(0, 5).map(option => option.value)), ['recent-1', 'recent-3', 'recent-6', 'recent', 'all']);
        assert.equal(await page.locator('#autofit-period').inputValue(), 'recent-3');
        assert.match(await page.locator('#autofit-game-count').innerText(), /^4 games in period/);
        await page.locator('#autofit-learn').click();
        assert.equal(await page.evaluate(() => window.periodRequest.timeframe.period), 'recent-3');
        await page.evaluate(() => window.periodWorker.onmessage({ data:{ type:'stopped' } }));
        for(const [period, count] of [['recent-1', 2], ['recent-3', 4], ['recent-6', 6]]) {
            await page.locator('#autofit-period').selectOption(period);
            assert.match(await page.locator('#autofit-game-count').innerText(), new RegExp(`^${count} games in period`));
            await page.locator('#autofit-learn').click();
            assert.equal(await page.evaluate(() => window.periodRequest.timeframe.period), period);
            await page.evaluate(() => window.periodWorker.onmessage({ data:{ type:'stopped' } }));
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Auto-fit keeps actions in one slot and expands on mobile', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.addInitScript(() => {
            window.fitTones = 0;
            window.fitAudioResumes = 0;
            window.AudioContext = class {
                constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
                resume() { window.fitAudioResumes++; return Promise.resolve(); }
                createOscillator() { return { frequency:{}, connect() {}, disconnect() {},
                    start() { window.fitTones++; }, stop() {} }; }
                createGain() { return { gain:{ setValueAtTime() {}, linearRampToValueAtTime() {},
                    exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
            };
        });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.fitSlotWorker = { postMessage(message) { window.fitSlotRequest = message; }, terminate() {} };
            } });
        });
        await page.locator('.autofit-toggle').click();
        const idleGap = () => page.locator('.autofit-card').evaluate(card => {
            const status = card.querySelector('#autofit-status').getBoundingClientRect();
            return card.scrollHeight - (status.bottom - card.getBoundingClientRect().top + card.scrollTop);
        });
        for(const [width, height] of [[1280, 800], [375, 800], [256, 400]]) {
            await page.setViewportSize({ width, height });
            assert.equal(await page.locator('#autofit-status').innerText(), 'Waiting for games.');
            assert.equal(await page.locator('#autofit-eta').evaluate(node => getComputedStyle(node).display), 'none');
            assert.ok(await idleGap() <= 11, `waiting gap at ${width}px`);
        }
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        const profile = createPersonality('Hero', { pawn:60 });
        const geometry = id => page.locator(id).evaluate(node => {
            const rect = node.getBoundingClientRect(), form = node.closest('form').getBoundingClientRect(), style = getComputedStyle(node);
            return { top:rect.top - form.top, width:rect.width, height:rect.height, weight:style.fontWeight, background:style.backgroundColor };
        });
        let tones = 0;
        for(const [width, height] of [[1280, 800], [850, 800], [650, 800], [520, 800], [481, 800],
            [375, 800], [360, 800], [300, 400], [256, 400], [200, 400]]) {
            await page.setViewportSize({ width, height });
            const maxLossLayout = await page.locator('#autofit-max-loss').evaluate(input => {
                const card = input.closest('.autofit-card'), field = input.parentElement;
                const cardRect = card.getBoundingClientRect(), fieldRect = field.getBoundingClientRect();
                return { card:cardRect.toJSON(), field:fieldRect.toJSON(), overflow:field.scrollWidth > field.clientWidth };
            });
            assert.ok(!maxLossLayout.overflow && maxLossLayout.field.left >= maxLossLayout.card.left
                && maxLossLayout.field.right <= maxLossLayout.card.right, JSON.stringify({ width, maxLossLayout }));
            await page.locator('#autofit-features').selectOption('basic');
            assert.equal(await page.locator('#autofit-status').innerText(), 'Ready to learn.');
            assert.ok(await idleGap() <= 11, `idle gap at ${width}px`);
            const learn = await geometry('#autofit-learn');
            await page.locator('#autofit-learn').click();
            assert.equal(await page.locator('#autofit-eta').isVisible(), true);
            const request = await page.evaluate(() => structuredClone(window.fitSlotRequest));
            await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'progress', stage:'Analyzing moves', completed:6885, total:12000 } }));
            const progressStart = () => page.locator('#autofit-status').evaluate(node => {
                const range = document.createRange();
                const text = [...node.querySelectorAll('.autofit-progress-full, .autofit-progress-short')]
                    .find(child => getComputedStyle(child).display !== 'none').firstChild;
                range.setStart(text, 0); range.setEnd(text, 'Analyzing'.length);
                return range.getBoundingClientRect().left;
            });
            const firstProgressStart = await progressStart();
            await page.waitForTimeout(550);
            await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'progress', stage:'Analyzing moves', completed:6888, total:12000 } }));
            assert.equal(await progressStart(), firstProgressStart);
            assert.match(await page.locator('#autofit-eta').innerText(), /^~\d+[smhdy] left \| \d+[smhdy] elapsed$/);
            assert.equal(await page.locator('#autofit-status').getAttribute('title'), 'Analyzing moves (6888/12000)');
            assert.equal(await page.locator('.autofit-progress-full').textContent(), 'Analyzing moves (6888/12000)');
            assert.equal(await page.locator('.autofit-progress-accessible').textContent(), 'Analyzing moves (6888/12000)');
            for(const stage of ['Reading games', 'Analyzing moves', 'Comparing depth 18', 'Estimating style',
                'Comparing Maia 3 Elo 2600', 'Maia 3 training', 'Maia 3 validation', 'Maia 3 check',
                'Preparing Fusion policies', 'Comparing Fusion settings', 'Learning context']) {
                await page.evaluate(stage => {
                    window.fitSlotWorker.onmessage({ data:{ type:'progress', stage, completed:59999, total:60000 } });
                    document.querySelector('#autofit-eta').textContent = '~>999y left | >999y elapsed';
                }, stage);
                assert.match(await page.locator('.autofit-progress-full').textContent(), / \(59999\/60000\)$/);
                const layout = await page.locator('.autofit-progress-line').evaluate(node => {
                    const line = node.getBoundingClientRect(), status = node.querySelector('#autofit-status').getBoundingClientRect();
                    const eta = node.querySelector('#autofit-eta').getBoundingClientRect();
                    return { line:line.toJSON(), status:status.toJSON(), eta:eta.toJSON(),
                        overflow:node.scrollWidth > node.clientWidth, lineHeight:parseFloat(getComputedStyle(node).lineHeight) };
                });
                assert.ok(!layout.overflow && layout.eta.right <= layout.line.right + 1
                    && Math.abs(layout.eta.right - layout.line.right) < 1
                    && Math.abs(layout.status.top - layout.eta.top) < 1
                    && layout.line.height <= layout.lineHeight + 1,
                `Progress layout at ${width}px (${stage}): ${JSON.stringify(layout)}`);
            }
            await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'progress', stage:'Analyzing moves', completed:6888, total:12000 } }));
            await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'progress', stage:'Analyzing moves', completed:10000, total:12000 } }));
            assert.equal(await progressStart(), firstProgressStart);
            assert.equal(await page.evaluate(() => window.fitTones), tones);
            assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
            assert.equal(await page.locator('#autofit-learn').isHidden(), true);
            assert.equal(await page.locator('#autofit-stop').isEnabled(), true);
            assert.deepEqual(await geometry('#autofit-stop'), learn);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'autofit-stop');
            if(width <= 480) {
                const card = await page.locator('.autofit-card').evaluate(node => {
                    const rect = node.getBoundingClientRect();
                    const bottom = Math.max(...[...node.children].filter(child => child.getClientRects().length)
                        .map(child => child.getBoundingClientRect().bottom));
                    return { height:rect.height, maxHeight:parseFloat(getComputedStyle(node).maxHeight),
                        overflow:node.scrollHeight > node.clientHeight, gap:rect.bottom - bottom };
                });
                assert.ok(card.maxHeight > Math.min(height - 120, 400), JSON.stringify(card));
                if(!card.overflow) assert.ok(card.gap <= 11, JSON.stringify(card));
                const bounds = await page.locator('#autofit-panel').boundingBox();
                assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height + 1, JSON.stringify(bounds));
            }
            if(width === 375) await page.locator('#autofit-player-name').focus();
            await page.evaluate(profile => window.fitSlotWorker.onmessage({ data:{ type:'done',
                result:{ profile, report:{ match:0.5, heldout:20, issues:['Incomplete game'] } } } }), profile);
            assert.equal(await page.evaluate(() => window.fitTones), ++tones);
            assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
            assert.equal(await page.locator('#autofit-status').textContent(), 'Fit complete.');
            assert.match(await page.locator('#autofit-results').innerText(), /50\.0% match \(20 held-out moves\)/);
            assert.equal(await page.locator('#autofit-player > p').isHidden(), true);
            assert.equal(await page.locator('#autofit-file').isHidden(), true);
            assert.equal(await page.locator('#autofit-player-name').isHidden(), true);
            assert.equal(await page.locator('#autofit-compare-maia').isHidden(), true);
            assert.equal(await page.locator('#autofit-game-count').isHidden(), true);
            assert.equal(await page.locator('#autofit-error').isVisible(), true);
            const appliedGeometry = await geometry('#autofit-apply');
            assert.deepEqual({ ...appliedGeometry, top:learn.top }, learn);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'autofit-apply');
            const apply = await page.locator('#autofit-apply').boundingBox(), clear = await page.locator('#autofit-clear').boundingBox();
            assert.equal(clear.width, apply.width);
            assert.ok(clear.y >= apply.y + apply.height);
            const title = await page.locator('#personality-title').inputValue();
            await page.evaluate(() => { window.completedFitWorker = window.fitSlotWorker; });
            await page.locator('#autofit-clear').click();
            assert.equal(await page.locator('#autofit-results').isHidden(), true);
            assert.equal(await page.locator('#autofit-file').isVisible(), true);
            assert.equal(await page.locator('#autofit-player-name').isVisible(), true);
            assert.equal(await page.locator('#autofit-compare-maia').isVisible(), true);
            assert.equal(await page.locator('#autofit-game-count').isVisible(), true);
            assert.equal(await page.evaluate(() => window.fitSlotWorker === window.completedFitWorker), true);
            assert.equal(await page.locator('#autofit-status').innerText(), 'Ready to learn.');
            assert.ok(await idleGap() <= 11, `ready gap at ${width}px`);
            assert.equal(await page.locator('#autofit-error').isHidden(), true);
            assert.equal(await page.locator('#personality-title').inputValue(), title);
            assert.equal(await page.locator('#autofit-player-name').inputValue(), request.player);
            assert.equal(await page.locator('#autofit-moves').inputValue(), String(request.maxSamples));
            assert.equal(await page.locator('#autofit-learn').isVisible(), true);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'autofit-learn');
            assert.equal(await page.locator('#autofit-games-help').isHidden(), true);
            assert.equal(await page.locator('#autofit-apply').isHidden(), true);
            assert.equal(await page.locator('#autofit-clear').isHidden(), true);
            await page.locator('#autofit-learn').click();
            assert.deepEqual(await page.evaluate(() => window.fitSlotRequest), request);
            await page.locator('#autofit-stop').click();
            assert.equal(await page.evaluate(() => window.fitSlotRequest.type), 'stop');
            await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'stopped' } }));
            assert.equal(await page.evaluate(() => window.fitTones), tones);
            assert.equal(await page.locator('#autofit-learn').isVisible(), true);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'autofit-learn');
            assert.equal(await page.locator('#autofit-eta').evaluate(node => getComputedStyle(node).display), 'none');
            assert.ok(await idleGap() <= 11, `stopped gap at ${width}px`);
        }
        assert.equal(await page.evaluate(() => window.fitAudioResumes), 2 * tones);
        await page.locator('#autofit-learn').click();
        await page.evaluate(() => window.fitSlotWorker.onmessage({ data:{ type:'error', message:'Fit unavailable' } }));
        assert.equal(await page.evaluate(() => window.fitTones), tones);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality sliders distinguish mobile scrolling from touch adjustments', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ viewport:{ width:375, height:800 }, hasTouch:true, isMobile:true });
        const page = await context.newPage();
        await context.addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const input = page.locator('#personality-rule-kingAttack'), overlay = input.locator('..').locator('.personality-slider-touch');
        await overlay.scrollIntoViewIfNeeded();
        const client = await context.newCDPSession(page);
        const start = async (x, y) => client.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{ x, y }] });
        const move = async (x, y) => client.send('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[{ x, y }] });
        const end = async (type = 'touchEnd') => client.send('Input.dispatchTouchEvent', { type, touchPoints:[] });
        let rect = await overlay.boundingBox();
        const before = await input.inputValue(), scrollBefore = await page.evaluate(() => scrollY);
        await start(rect.x + rect.width * 0.8, rect.y + rect.height / 2);
        assert.equal(await input.inputValue(), before);
        for(let distance = 15; distance <= 120; distance += 15) {
            await move(rect.x + rect.width * 0.8, rect.y + rect.height / 2 - distance);
            await page.waitForTimeout(20);
        }
        await end();
        await page.waitForTimeout(300);
        assert.equal(await input.inputValue(), before);
        assert.ok(await page.evaluate(() => scrollY) > scrollBefore);
        await overlay.scrollIntoViewIfNeeded();
        rect = await overlay.boundingBox();
        const y = rect.y + rect.height / 2;
        await start(rect.x + rect.width * 0.5, y);
        await move(rect.x + rect.width * 0.8, y);
        await end();
        assert.ok(Number(await input.inputValue()) > 40);
        await start(rect.x + rect.width * 0.8, y);
        await move(rect.x + rect.width * 0.51, y);
        await end();
        assert.equal(await input.inputValue(), '0');
        await start(rect.x + rect.width * 0.7, y);
        await end();
        assert.ok(Number(await input.inputValue()) > 20);
        const changed = await input.inputValue();
        await start(rect.x + rect.width * 0.2, y);
        await end('touchCancel');
        assert.equal(await input.inputValue(), changed);
        await input.focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(Number(await input.inputValue()), Number(changed) + 1);
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        assert.equal(Number(await input.inputValue()), Number(changed) + 1);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.touchWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.touchWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
        await page.locator('#personality-ab-save').click();
        await page.locator('.personality-test-toggle').click();
        await input.evaluate(node => {
            node.value = '-50'; node.dispatchEvent(new Event('input', { bubbles:true }));
            node.dispatchEvent(new Event('change', { bubbles:true }));
        });
        await overlay.scrollIntoViewIfNeeded();
        rect = await overlay.boundingBox();
        const baseline = Number(changed) + 1;
        const referenceX = rect.x + 9 + (baseline + 100) / 200 * (rect.width - 18);
        await start(rect.x + rect.width * 0.2, rect.y + rect.height / 2);
        await move(referenceX + 2, rect.y + rect.height / 2);
        await end();
        assert.equal(Number(await input.inputValue()), baseline);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality slider tracks color only the distance from the default', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        for(const width of [375, 1280]) {
            await page.setViewportSize({ width, height:800 });
            for(const [id, value, start, end, color] of [
                ['kingAttack', 0, 0.5, 0.5, '#288b5a'],
                ['kingAttack', -50, 0.25, 0.5, '#c64b4b'],
                ['kingAttack', 50, 0.5, 0.75, '#288b5a'],
                ['kingAttack', -100, 0, 0.5, '#c64b4b'],
                ['kingAttack', 100, 0.5, 1, '#288b5a'],
                ['tolerance', 50, 0.05, 0.05, '#288b5a'],
                ['tolerance', 0, 0, 0.05, '#c64b4b'],
                ['tolerance', 150, 0.05, 0.15, '#288b5a'],
                ['tolerance', 1000, 0.05, 1, '#288b5a'],
                ['strength', 0, 0, 1, '#c64b4b'],
                ['strength', 78, 0.78, 1, '#c64b4b'],
                ['strength', 100, 1, 1, '#288b5a']
            ]) {
                const actual = await page.locator(`#personality-rule-${id}`).evaluate((input, value) => {
                    input.value = value;
                    input.dispatchEvent(new Event('input'));
                    return { background:getComputedStyle(input).backgroundImage, output:input.closest('.personality-control').querySelector('output').value };
                }, value);
                const expected = await page.evaluate(({ start, end, color }) => {
                    const position = fraction => fraction === 0 ? '0%' : fraction === 1 ? '100%'
                        : `calc(${fraction * 100}% + ${9 - 18 * fraction}px)`;
                    const reference = document.createElement('div');
                    reference.style.backgroundImage = `linear-gradient(90deg, #dfe5e7 ${position(start)}, ${color} ${position(start)}, ${color} ${position(end)}, #dfe5e7 ${position(end)})`;
                    document.body.append(reference);
                    const background = getComputedStyle(reference).backgroundImage;
                    reference.remove();
                    return background;
                }, { start, end, color });
                assert.match(actual.background, /^linear-gradient/);
                assert.equal(actual.background, expected, JSON.stringify({ width, id, value }));
                assert.equal(actual.output, String(value));
            }
        }
        const slider = page.locator('#personality-rule-kingAttack');
        await slider.dblclick();
        assert.equal(await slider.inputValue(), '0');
        assert.equal(await slider.evaluate(input => input.style.getPropertyValue('--range-start')),
            await slider.evaluate(input => input.style.getPropertyValue('--range-end')));
        const tolerance = page.locator('#personality-rule-tolerance');
        assert.equal(await tolerance.getAttribute('max'), '1000');
        await tolerance.evaluate(input => {
            input.value = '950'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
        });
        await page.reload();
        assert.equal(await tolerance.inputValue(), '950');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('new BookSmith personalities favor style while saved engine priority is preserved', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const priority = page.locator('#personality-rule-engineWeight');
        assert.equal(await priority.inputValue(), '25');
        assert.equal(await page.locator('#personality-rule-strength').inputValue(), '100');
        assert.equal(await page.locator('#personality-rule-tolerance').inputValue(), '50');
        await page.locator('#personality-preset').selectOption('knight');
        const download = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        const stream = await (await download).createReadStream(), chunks = [];
        for await(const chunk of stream) chunks.push(chunk);
        const profile = decodePersonality(Buffer.concat(chunks));
        const moves = [{ code:'e2e4', cp:30, mate:null }, { code:'g1f3', cp:0, mate:null }];
        assert.equal(profile.engineWeight, 25);
        assert.equal(rankPersonality(profile, startFen, moves)[0].code, 'g1f3');
        assert.equal(rankPersonality({ ...profile, engineWeight:100 }, startFen, moves)[0].code, 'e2e4');
        await priority.evaluate(input => {
            input.value = '100'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
        });
        await page.reload();
        assert.equal(await priority.inputValue(), '100');
        await priority.dblclick();
        assert.equal(await priority.inputValue(), '25');
        const legacy = createPersonality('Older', { knight:100 });
        delete legacy.engineWeight;
        await page.locator('#personality-import').setInputFiles({ name:'older.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(legacy)) });
        await page.waitForFunction(() => document.querySelector('#personality-title').value === 'Older');
        assert.equal(await priority.inputValue(), '100');
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        assert.equal(await priority.inputValue(), '100');
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await priority.inputValue(), '25');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Auto-fit comparison help stays usable on desktop and mobile', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('.autofit-toggle').click();
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        const checkbox = page.locator('#autofit-compare-maia'), tip = page.locator('#autofit-compare-maia-help');
        const trigger = page.getByRole('button', { name:'Help for Compare Maia 3 + Fusion' });
        assert.equal(await checkbox.getAttribute('aria-describedby'), 'autofit-compare-maia-help');
        assert.match(await tip.textContent(), /Fusion.*Fit depth.*validation.*engine.*44 MiB.*GPU/);
        for(const [width, height] of [[1280, 800], [375, 800], [256, 400]]) {
            await page.setViewportSize({ width, height });
            await trigger.scrollIntoViewIfNeeded();
            await trigger.focus();
            await tip.waitFor({ state:'visible' });
            const rect = await tip.boundingBox();
            assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height,
                JSON.stringify({ width, height, rect }));
            assert.equal(await tip.evaluate(element => {
                element.style.pointerEvents = 'auto';
                const range = document.createRange();
                range.selectNodeContents(element);
                const visible = [...range.getClientRects()].every(line => {
                    const hit = document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2);
                    return hit === element || element.contains(hit);
                });
                element.style.pointerEvents = '';
                return visible;
            }), true, `tooltip text at ${width}px`);
            assert.equal(await checkbox.isChecked(), false);
            await page.keyboard.press('Escape');
            assert.equal(await tip.isHidden(), true);
        }
        await page.getByText('Compare Maia 3 + Fusion', { exact:true }).click();
        assert.equal(await checkbox.isChecked(), true);
        await trigger.click();
        assert.equal(await checkbox.isChecked(), true);
        assert.equal(await tip.isVisible(), true);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('learned rates tooltip follows the board and fits alongside the summary', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const panel = page.locator('#personality-learned'), trigger = panel.locator('button'), tip = page.locator('#personality-learned-help');
        assert.equal(await panel.isHidden(), true);
        const inputs = contextModelInputs(3, [], false);
        const model = { version:3, inputs, hidden:4, extras:[], board:false, weights:Array((inputs + 2) * 4).fill(0) };
        model.weights[model.inputs * 4] = 1;
        model.weights[(model.inputs + 1) * 4] = 1;
        const mistakes = { moves:[10], officers:[4], weights:[
            [70, 10, 5, 5, 5, 5], [60, 20, 5, 5, 5, 5],
            [30, 20, 10.11, 15.11, 19.48, 5.3], [40, 20, 10, 10, 10, 10]
        ] };
        const profile = { ...createPersonality('Learned'), model, modelWeight:50, mistakes };
        const importProfile = async value => {
            await page.locator('#personality-import').setInputFiles({
                name:'learned.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(value))
            });
            await page.waitForFunction(name => document.querySelector('#personality-title').value === name, value.name);
        };
        await importProfile(profile);
        assert.equal(await panel.isVisible(), true);
        assert.equal(await panel.evaluate(node => node.firstChild.textContent), 'Learned rates');
        assert.equal(await trigger.getAttribute('class'), 'bi bi-info-circle');
        assert.equal(await trigger.getAttribute('aria-label'), 'Help for Learned rates');
        assert.equal(await panel.evaluate(node => {
            const summary = getComputedStyle(document.querySelector('#personality-summary')), rates = getComputedStyle(node);
            return ['fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'lineHeight', 'color'].every(property => summary[property] === rates[property]);
        }), true);
        assert.equal(await tip.isVisible(), false);
        await trigger.hover();
        assert.equal(await tip.isVisible(), true);
        assert.deepEqual(await tip.locator('[role="cell"]').allTextContents(), ['60%', '20%', '5%', '5%', '5%', '5%']);
        assert.equal(await tip.locator('.personality-learned-note').textContent(), 'Turn on Follow personality habits in Funneling, or check "Include learned mistake rates" in the "Test personality" tool at the bottom right.');
        assert.doesNotMatch(await tip.textContent(), /Move-quality|choice weights|Learned style/);
        await page.locator('#personality-fen').fill('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 50');
        assert.deepEqual(await tip.locator('[role="cell"]').allTextContents(), ['30%', '20%', '10.11%', '15.11%', '19.48%', '5.3%']);
        await page.evaluate(() => document.fonts.ready);
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            await trigger.scrollIntoViewIfNeeded();
            await trigger.focus();
            const layout = await page.evaluate(() => {
                const summary = document.querySelector('#personality-summary').getBoundingClientRect();
                const trigger = document.querySelector('#personality-learned button').getBoundingClientRect();
                const tip = document.querySelector('#personality-learned-help').getBoundingClientRect();
                return { summary:summary.toJSON(), trigger:trigger.toJSON(), tip:tip.toJSON(), width:innerWidth, height:innerHeight };
            });
            assert.ok(layout.summary.right <= layout.trigger.left && Math.abs((layout.summary.top + layout.summary.bottom) / 2
                - (layout.trigger.top + layout.trigger.bottom) / 2) < 1, JSON.stringify(layout));
            assert.ok(layout.tip.left >= 0 && layout.tip.right <= width && layout.tip.top >= 0 && layout.tip.bottom <= 800, JSON.stringify(layout));
            const rows = await tip.locator('[role="row"]').evaluateAll(nodes => nodes.map(node => {
                const row = node.getBoundingClientRect(), label = node.firstElementChild, value = node.lastElementChild;
                const range = document.createRange();
                range.selectNodeContents(label);
                return { lines:range.getClientRects().length, row:row.toJSON(), label:label.getBoundingClientRect().toJSON(),
                    value:value.getBoundingClientRect().toJSON() };
            }));
            for(const row of rows) assert.ok(row.lines === 1 && row.label.right <= row.value.left
                && row.value.right <= row.row.right + 0.1, JSON.stringify({ width, row }));
            assert.equal(Math.abs(rows[0].row.top - rows[1].row.top) < 1, width !== 256);
            const divider = await tip.locator('.personality-learned-rates').evaluate(node => {
                const style = getComputedStyle(node, '::before');
                return { content:style.content, width:style.width, color:style.backgroundColor };
            });
            if(width === 256) assert.equal(divider.content, 'none');
            else {
                assert.equal(divider.content, '""');
                assert.equal(divider.width, '1px');
                assert.match(divider.color, /^rgba\(255, 255, 255, 0\.[1-3]\)$/);
                const center = (rows[0].row.right + rows[1].row.left) / 2;
                assert.ok(center - rows[0].value.right >= 9.5 && rows[1].label.left - center >= 9.5, JSON.stringify(rows));
            }
            await page.keyboard.press('Escape');
        }
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        await panel.waitFor({ state:'visible' });
        await importProfile({ ...createPersonality('Habits'), mistakes });
        assert.equal(await panel.evaluate(node => node.firstChild.textContent), 'Learned rates');
        await page.setViewportSize({ width:375, height:800 });
        assert.ok(await page.locator('#personality-summary').evaluate(node => node.getBoundingClientRect().height) < 25);
        await importProfile({ ...createPersonality('Style'), model });
        assert.equal(await panel.isHidden(), true);
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await panel.isHidden(), true);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('disabled personality sliders fade and cannot be changed by touch', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:800 }, isMobile:true, hasTouch:true });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.testDisabledWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        const analysisElements = page.locator('.personality-studio :is(#personality-analysis-status, .book-moves-region)');
        const analysisStyles = () => analysisElements.evaluateAll(nodes => nodes.map(node =>
            ({ opacity:getComputedStyle(node).opacity, filter:getComputedStyle(node).filter })));
        const boardStyle = () => page.locator('#personality-board').evaluate(node =>
            ({ opacity:getComputedStyle(node).opacity, filter:getComputedStyle(node).filter }));
        const headingOpacity = () => page.locator('.personality-rule-jump, .personality-rule-group-phases h3, .personality-rule-group h3.maia-field-label')
            .evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
        assert.ok((await headingOpacity()).length > 2 && (await headingOpacity()).every(opacity => opacity === '1'));
        assert.deepEqual(await analysisStyles(), Array(2).fill({ opacity:'1', filter:'none' }));
        await page.locator('#personality-batch-run').click();
        assert.deepEqual(await analysisStyles(), Array(2).fill({ opacity:'0.45', filter:'grayscale(1)' }));
        assert.deepEqual(await boardStyle(), { opacity:'1', filter:'none' });
        for(const width of [375, 1280]) {
            await page.setViewportSize({ width, height:800 });
            assert.ok((await headingOpacity()).every(opacity => opacity === '0.45'));
        }
        await page.setViewportSize({ width:375, height:800 });
        for(const id of ['strength', 'knight']) {
            const input = page.locator(`#personality-rule-${id}`);
            const row = input.locator('xpath=../..'), track = input.locator('..'), touch = track.locator('.personality-slider-touch');
            assert.equal(await input.isDisabled(), true);
            assert.deepEqual(await track.evaluate(node => ({ opacity:getComputedStyle(node).opacity, filter:getComputedStyle(node).filter })),
                { opacity:'0.45', filter:'grayscale(1)' });
            assert.equal(await row.locator('label').first().evaluate(node => getComputedStyle(node).opacity), '0.45');
            assert.equal(await touch.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
            assert.equal(await input.evaluate(node => getComputedStyle(node).cursor), 'not-allowed');
        }
        const input = page.locator('#personality-rule-strength'), touch = input.locator('..').locator('.personality-slider-touch');
        await input.evaluate(node => node.scrollIntoView({ block:'center' }));
        const original = await input.inputValue(), rect = await touch.boundingBox();
        await page.touchscreen.tap(rect.x + rect.width * 0.1, rect.y + rect.height / 2);
        await input.dispatchEvent('dblclick');
        assert.equal(await input.inputValue(), original);
        await page.evaluate(() => window.testDisabledWorker.onmessage({ data:{ type:'stopped' } }));
        assert.deepEqual(await analysisStyles(), Array(2).fill({ opacity:'1', filter:'none' }));
        assert.ok((await headingOpacity()).every(opacity => opacity === '1'));
        assert.equal(await input.isDisabled(), false);
        assert.equal(await input.locator('..').evaluate(node => getComputedStyle(node).opacity), '1');
        assert.equal(await touch.evaluate(node => getComputedStyle(node).pointerEvents), 'auto');
        await input.evaluate(node => node.scrollIntoView({ block:'center' }));
        const enabledRect = await touch.boundingBox();
        await page.touchscreen.tap(enabledRect.x + enabledRect.width * 0.4, enabledRect.y + enabledRect.height / 2);
        assert.notEqual(await input.inputValue(), original);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality help and disabled controls stay consistent on desktop and mobile', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        await page.locator('.personality-test-toggle').click();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.testDisabledWorker = { postMessage() {}, terminate() {} };
            } });
        });
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            const help = page.locator('button[aria-describedby="personality-batch-games-help"]');
            const tip = page.locator('#personality-batch-games-help');
            await help.scrollIntoViewIfNeeded();
            await page.mouse.move(0, 0);
            assert.equal(await help.evaluate(node => getComputedStyle(node).opacity), '0.35');
            await help.hover();
            assert.equal(await help.evaluate(node => getComputedStyle(node).opacity), '1');
            assert.equal(await tip.evaluate(node => getComputedStyle(node).opacity), '1');
            await help.focus();
            await page.mouse.move(0, 0);
            assert.equal(await help.evaluate(node => getComputedStyle(node).opacity), '1');
            assert.equal(await tip.isVisible(), true);
            await page.keyboard.press('Escape');

            const fields = ['personality-title', 'personality-preset', 'personality-batch-games', 'personality-batch-lanes'];
            const styles = () => page.evaluate(ids => Object.fromEntries(ids.map(id => {
                const node = document.getElementById(id), style = getComputedStyle(node);
                return [id, { disabled:node.disabled, opacity:style.opacity, cursor:style.cursor, color:style.color,
                    fill:style.webkitTextFillColor, border:style.borderTopColor, background:style.backgroundColor }];
            })), fields);
            const enabled = await styles();
            await page.locator('#personality-batch-run').click();
            const disabled = await styles();
            for(const id of fields) {
                assert.equal(disabled[id].disabled, true, id);
                assert.equal(disabled[id].opacity, '0.45', id);
                assert.equal(disabled[id].cursor, 'not-allowed', id);
                assert.equal(disabled[id].fill, enabled[id].color, id);
                assert.equal(disabled[id].border, enabled[id].border, id);
                assert.equal(disabled[id].background, 'rgb(255, 255, 255)', id);
            }
            assert.equal(await page.locator('#personality-export').evaluate(node => getComputedStyle(node).opacity), '0.45');
            assert.equal(await page.locator('#autofit-file').evaluate(node => getComputedStyle(node.nextElementSibling).opacity), '0.45');
            await page.evaluate(() => window.testDisabledWorker.onmessage({ data:{ type:'stopped' } }));
            for(const value of Object.values(await styles())) {
                assert.equal(value.disabled, false);
                assert.equal(value.opacity, '1');
            }
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('dock tooltips stay near their icon when space permits and otherwise fit the screen', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        await page.locator('.autofit-toggle').click();
        await page.locator('.personality-test-toggle').click();
        const checkPositions = async (ids, width, height, panelSelector) => {
            for(const id of ids) {
                const trigger = page.locator(`[aria-describedby="${id}-help"].bi-info-circle`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                const icon = await trigger.boundingBox();
                const tip = page.locator(`[id="${id}-help"]`);
                await tip.waitFor({ state:'visible' });
                const { rect, textVisible, placement } = await tip.evaluate((element, panelSelector) => {
                    element.style.pointerEvents = 'auto';
                    const rect = element.getBoundingClientRect(), range = document.createRange();
                    range.selectNodeContents(element);
                    const textVisible = [...range.getClientRects()].every(line => {
                        const hit = document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2);
                        return hit === element || element.contains(hit);
                    });
                    element.style.pointerEvents = '';
                    const panel = document.querySelector(panelSelector);
                    const heights = [...panel.querySelectorAll('.maia-field-tip')]
                        .filter(tip => tip.getClientRects().length).map(tip => tip.offsetHeight);
                    const bottom = Math.min(innerHeight - 12, panel.getBoundingClientRect().top - 6);
                    return { rect:rect.toJSON(), textVisible, placement:{ bottom, fitsAbove:bottom >= Math.max(...heights) + 12 } };
                }, panelSelector);
                assert.ok(rect.left >= 0 && rect.top >= 0 && rect.right <= width && rect.bottom <= height, JSON.stringify({ id, rect, width, height }));
                assert.ok(textVisible, JSON.stringify({ id, rect, width, height }));
                const rightFits = icon.x + icon.width + 6 + rect.width <= width - 12;
                const leftFits = icon.x - 6 - rect.width >= 12;
                const aboveFits = icon.y - 6 - rect.height >= 12;
                const belowFits = icon.y + icon.height + 6 + rect.height <= height - 12;
                if(rightFits || leftFits) {
                    assert.ok(Math.abs((rightFits ? rect.left - icon.x - icon.width : icon.x - rect.right) - 6) < 1,
                        JSON.stringify({ id, rect, icon }));
                    const expectedTop = Math.max(12, Math.min(icon.y, height - rect.height - 12));
                    assert.ok(Math.abs(rect.top - expectedTop) < 1, JSON.stringify({ id, rect, icon }));
                } else if(aboveFits || belowFits) {
                    assert.ok(Math.abs((aboveFits ? icon.y - rect.bottom : rect.top - icon.y - icon.height) - 6) < 1,
                        JSON.stringify({ id, rect, icon }));
                } else {
                    assert.ok(placement.fitsAbove ? Math.abs(rect.bottom - placement.bottom) < 1 : Math.abs(rect.top - 12) < 1,
                        JSON.stringify({ id, rect, placement }));
                }
                await page.keyboard.press('Escape');
            }
        };
        for(const [width, height] of [[256, 300], [256, 400], [375, 800], [700, 800], [1280, 800]]) {
            await page.setViewportSize({ width, height });
            await checkPositions(['personality-batch-games', 'personality-batch-lanes'], width, height, '.personality-bench');
        }
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.testDockWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('#personality-batch-run').click();
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.testDockWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], changed:0, choices:0, cpLoss:0, metrics } } }), metrics);
        await checkPositions(['personality-batch-games', 'personality-batch-events-feature',
            'personality-batch-events-change', 'personality-batch-stat-0'], 1280, 800, '.personality-bench');
        await page.locator('.personality-bench').evaluate(panel =>
            panel.style.setProperty('--personality-test-card-height', '500px'));
        const distance = await page.locator('#personality-batch-rule-4-help').evaluate(tip =>
            tip.parentElement.getBoundingClientRect().top - tip.closest('.personality-bench').getBoundingClientRect().top);
        assert.ok(distance > 150, `Expected a tall panel, got ${distance}px`);
        await checkPositions(['personality-batch-rule-4'], 1280, 800, '.personality-bench');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Test games hides an empty feature table', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.emptyTestWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        assert.deepEqual(await page.locator('#personality-batch-placeholder .personality-stat-label').evaluateAll(nodes =>
            nodes.map(node => node.firstChild.textContent)), ['Changed', 'Loss', 'Win %', 'Style fit']);
        assert.equal(await page.locator('#personality-batch-placeholder .personality-batch-table-scroll').isHidden(), true);
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.emptyTestWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], changed:0, choices:0, cpLoss:0, metrics } } }), metrics);
        assert.equal(await page.locator('#personality-report .personality-batch-table-scroll').isHidden(), true);
        assert.equal(await page.locator('#personality-results-json').isVisible(), true);
        assert.equal(await page.locator('#personality-batch-stat-0').locator('..').locator('strong').innerText(), '—');
        assert.match(await page.locator('#personality-batch-stat-0-help').textContent(), /0 of 0 moves differed/);
        assert.equal(await page.locator('#personality-batch-stat-2').first().evaluate(node => node.firstChild.textContent), 'Unfinished');
        assert.equal(await page.locator('#personality-batch-stat-2').locator('..').locator('strong').innerText(), '1');
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '—');
        assert.equal(await page.locator('#personality-batch-stat-4').locator('..').locator('strong').innerText(), '—');
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.emptyTestWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:0 }, { score:0.5 }, { score:null }], changed:31, choices:569, cpLoss:0, metrics,
                styleFit:{ score:0.875, choices:45 } } } }), metrics);
        assert.equal(await page.locator('#personality-batch-stat-0').locator('..').locator('strong').innerText(), '5.4%');
        assert.match(await page.locator('#personality-batch-stat-0-help').textContent(), /31 of 569 moves differed/);
        assert.equal(await page.locator('#personality-batch-stat-2').locator('..').locator('strong').innerText(), '1');
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '0%');
        assert.equal(await page.locator('#personality-batch-stat-4').first().evaluate(node => node.firstChild.textContent), 'Style fit');
        assert.equal(await page.locator('#personality-batch-stat-4').locator('..').locator('strong').innerText(), '88%');
        assert.match(await page.locator('#personality-batch-stat-4-help').textContent(), /searched candidates inside Max loss/);
        assert.match(await page.locator('#personality-batch-stat-4-help').textContent(), /Across 45 decisions/);
        assert.match(await page.locator('#personality-batch-stat-4-help').textContent(), /does not judge which moves a human would consider good/);
        for(const width of [1280, 700, 500, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.locator('#personality-report .personality-report-grid').evaluate(grid => ({
                width:innerWidth, scroll:document.documentElement.scrollWidth,
                cells:[...grid.children].map(cell => ({ width:cell.clientWidth, scroll:cell.scrollWidth }))
            }));
            assert.ok(layout.scroll <= width && layout.cells.every(cell => cell.scroll <= cell.width + 1), JSON.stringify(layout));
        }
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.emptyTestWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }, { score:null }], changed:0, choices:0, cpLoss:0, metrics } } }), metrics);
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '100%');
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.emptyTestWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }, { score:0.5 }], changed:0, choices:0, cpLoss:0, metrics } } }), metrics);
        assert.equal(await page.locator('#personality-batch-stat-2').count(), 0);
        assert.equal(await page.locator('#personality-report .personality-report-grid > span').count(), 4);
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '50%');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Test personality shows event rates alongside their reference', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const ids = ['checks', 'exchanges', 'castling', 'retreats', 'flankPawns', 'development', 'captures', 'threats'];
        const profile = createPersonality('Rates', Object.fromEntries(ids.map(id => [id, 25])));
        await page.locator('#personality-import').setInputFiles({ name:'rates.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile)) });
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.rateWorker = { postMessage(data) { window.rateRequest = data; }, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        Object.assign(metrics, {
            checks:{ personality:0.08, neutral:0.135 }, exchanges:{ personality:0.2, neutral:0.1 },
            castling:{ personality:0.05, neutral:0.05 }, retreats:{ personality:0, neutral:0 },
            flankPawns:{ personality:0.0005, neutral:0 }, development:{ personality:0, neutral:0.05 },
            captures:{ personality:0.029, neutral:0.023 }, threats:{ personality:-0.002, neutral:-0.003 }
        });
        const complete = async comparison => {
            await page.locator('#personality-batch-run').click();
            const reference = await page.evaluate(() => window.rateRequest.options.baselineProfile);
            await page.evaluate(({ metrics, comparison, reference }) => {
                const result = { games:[{ score:null, pgn:'*' }], choices:10, changed:2, cpLoss:1, metrics };
                if(comparison) result.comparison = { profileA:reference, choices:10, changed:2,
                    metrics:Object.fromEntries(Object.entries(metrics).map(([id, values]) => [id, { a:values.neutral, b:values.personality }])) };
                window.rateWorker.onmessage({ data:{ type:'done', result } });
            }, { metrics, comparison, reference });
        };
        const verify = async comparison => {
            const table = page.locator('#personality-report .personality-batch-table-scroll');
            await table.waitFor({ state:'visible' });
            assert.deepEqual(await table.locator('.personality-feature-group-heading').first().locator('th')
                .evaluateAll(cells => cells.map(cell => cell.firstChild.textContent)),
            ['Events', comparison ? 'B %' : 'New %', comparison ? 'A %' : 'Base %']);
            const rows = [
                ['Checks', '8.0%', '13.5%', 'lower'], ['Exchanges', '20.0%', '10.0%', 'higher'],
                ['Castling', '5.0%', '5.0%', 'unchanged'], ['Retreats', '0.0%', '0.0%', 'unchanged'],
                ['Flank pawns', '<0.1%', '0.0%', 'higher'], ['Development', '0.0%', '5.0%', 'lower'],
                ['Captures', '+26%', '2.3', 'higher'], ['Threats', '+33%', '-0.3', 'higher']
            ];
            for(const [name, value, base, direction] of rows) {
                const cells = table.locator('tr.personality-feature-row')
                    .filter({ has:page.getByText(name, { exact:true }) }).locator('td');
                assert.equal(await cells.nth(1).innerText(), value);
                assert.equal(await cells.nth(2).innerText(), base);
                assert.equal(await cells.nth(1).getAttribute('class'), `personality-feature-${direction}`);
                if(name === 'Checks') assert.equal(await cells.nth(1).getAttribute('aria-label'),
                    `8.0% of ${comparison ? 'B' : 'personality'} moves, lower than ${comparison ? 'A' : 'base'}`);
            }
            for(const width of [256, 375, 481, 500, 560, 561, 700, 1280]) {
                await page.setViewportSize({ width, height:800 });
                const layout = await table.evaluate(node => ({
                    pageWidth:document.documentElement.scrollWidth,
                    labels:[...node.querySelectorAll('.personality-feature-group-heading th, .personality-feature-row td:first-child')].map(cell => {
                        const bounds = cell.getBoundingClientRect(), text = document.createRange();
                        text.selectNodeContents(cell.firstChild);
                        return { left:bounds.left, right:bounds.right,
                            lines:[...text.getClientRects()].map(rect => ({ left:rect.left, right:rect.right })),
                            icon:cell.querySelector('button').getBoundingClientRect().toJSON() };
                    }),
                    cells:[...node.querySelectorAll('.personality-feature-row td:nth-child(2)')].map(cell => {
                        const bounds = cell.getBoundingClientRect(), span = cell.firstElementChild;
                        const text = span.getBoundingClientRect(), arrow = getComputedStyle(span, '::before');
                        return { left:bounds.left, right:bounds.right, textLeft:text.left, textRight:text.right,
                            arrowLeft:text.left - 3 - parseFloat(arrow.width || 0), arrow:arrow.content };
                    })
                }));
                assert.ok(layout.pageWidth <= width && layout.labels.every(label =>
                    label.lines.every(line => line.left >= label.left - 1 && line.right <= label.right + 1)
                    && label.icon.left >= label.left - 1 && label.icon.right <= label.right + 1)
                    && layout.cells.every(cell => cell.textRight <= cell.right + 1
                    && (cell.arrow === 'none' || cell.arrowLeft >= cell.left - 1)), JSON.stringify({ width, layout }));
            }
        };
        await complete(false);
        await verify(false);
        await page.locator('#personality-ab-save').click();
        await complete(true);
        await verify(true);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Test personality displays all weighted BinProps with a learned model, including in A/B', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('.personality-test-toggle').click();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.binpropWorker = { postMessage(data) { window.binpropRequest = data; }, terminate() {} };
            } });
        });
        const motifs = personalityRules.filter(rule => rule.motif);
        const profile = createPersonality('Learned', Object.fromEntries(motifs.slice(0, 15).map(rule => [rule.id, 25])));
        profile.model = { version:1, inputs:personalityContextInputs, hidden:4,
            weights:Array((personalityContextInputs + 2) * 4).fill(0) };
        const load = async personality => page.locator('#personality-import').setInputFiles({
            name:'style.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(personality))
        });
        await load(profile);
        await page.locator('#personality-rule-modelWeight').waitFor();
        const metrics = Object.fromEntries(personalityRules.map(rule =>
            [rule.id, { personality:rule.motif ? 0.01 : 1, neutral:0 }]));
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.binpropWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
        const labels = () => page.locator('#personality-report tr.personality-feature-row .personality-feature-name')
            .allTextContents();
        let visible = await labels();
        assert.equal(visible.length, 15);
        for(const rule of motifs.slice(0, 15)) assert.ok(visible.includes(rule.label), rule.label);

        await page.locator('#personality-ab-save').click();
        await load(createPersonality('B', { [motifs[15].id]:30 }));
        await page.locator('#personality-rule-modelWeight').waitFor({ state:'detached' });
        await page.locator('#personality-batch-run').click();
        const comparison = Object.fromEntries(personalityRules.map(rule => [rule.id, { a:0, b:0.01 }]));
        await page.evaluate(metrics => window.binpropWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0,
                metrics:Object.fromEntries(Object.keys(metrics).map(id => [id, { personality:0, neutral:0 }])),
                comparison:{ profileA:window.binpropRequest.options.baselineProfile, choices:10, changed:0, metrics } } } }), comparison);
        visible = await labels();
        assert.equal(visible.length, 16);
        for(const rule of motifs.slice(0, 16)) assert.ok(visible.includes(rule.label), rule.label);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Test personality only offers learned habits when a tested personality has them', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('.personality-test-toggle').click();
        const option = page.locator('#personality-batch-habits-option');
        const checkbox = page.locator('#personality-batch-habits');
        assert.equal(await option.isHidden(), true);

        const profile = knight();
        profile.mistakes = fitMistakeRates(Array.from({ length:20 }, () =>
            ({ fen:startFen, category:'best', available:['best', 'mistake'] })));
        await page.locator('#personality-import').setInputFiles({
            name:'habits.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await option.waitFor({ state:'visible' });
        assert.equal(await checkbox.isChecked(), true);
        await checkbox.uncheck();

        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.habitWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('#personality-batch-run').click();
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.habitWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
        await page.locator('#personality-ab-save').click();
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await option.isVisible(), true, 'saved A still has habits');
        assert.equal(await checkbox.isChecked(), false, 'the user choice is preserved');
        await page.locator('#personality-ab-save').click();
        assert.equal(await option.isHidden(), true);
        await page.locator('#personality-import').setInputFiles({
            name:'habits.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await option.waitFor({ state:'visible' });
        assert.equal(await checkbox.isChecked(), false, 'hiding does not reset the checkbox');
        await page.setViewportSize({ width:375, height:800 });
        assert.equal(await option.isVisible(), true);
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await option.isHidden(), true);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality checkboxes match the dock inputs and align their labels', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const profile = knight();
        profile.mistakes = fitMistakeRates(Array.from({ length:20 }, () =>
            ({ fen:startFen, category:'best', available:['best', 'mistake'] })));
        await page.locator('#personality-import').setInputFiles({
            name:'habits.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        const checkOption = async (id, optionId) => {
            const option = page.locator(`#${optionId}`), input = page.locator(`#${id}`);
            for(const width of [1280, 375, 256]) {
                await page.setViewportSize({ width, height:800 });
                const geometry = await option.evaluate(node => {
                    const box = node.querySelector('.checkbox-container');
                    const text = node.querySelector('label > span:last-child');
                    const rect = box.getBoundingClientRect(), label = text.getBoundingClientRect(), style = getComputedStyle(box);
                    return { width:rect.width, height:rect.height, center:rect.top + rect.height / 2,
                        textCenter:label.top + label.height / 2, border:style.borderTopColor,
                        bottom:style.borderBottomWidth, check:decodeURIComponent(getComputedStyle(box.querySelector('.checkbox-fill'), '::after').backgroundImage) };
                });
                assert.equal(geometry.width, 24);
                assert.equal(geometry.height, 24);
                assert.ok(Math.abs(geometry.center - geometry.textCenter) < 0.1, JSON.stringify({ width, geometry }));
                assert.equal(geometry.border, 'rgb(141, 167, 173)');
                assert.equal(geometry.bottom, '4px');
                assert.match(geometry.check, /stroke-width='3'.*stroke-linecap='round'.*stroke-linejoin='round'/);
            }
            const before = await input.isChecked();
            await option.locator('label > span:last-child').click();
            assert.equal(await input.isChecked(), !before);
            await option.locator('.maia-field-help button').focus();
            await page.keyboard.press('Shift+Tab');
            assert.equal(await input.evaluate(node => document.activeElement === node), true);
            assert.equal(await input.evaluate(node => node.matches(':focus-visible')), true);
            await page.keyboard.press('Space');
            assert.equal(await input.isChecked(), before);
            await option.locator('.maia-field-help button').click();
            assert.equal(await input.isChecked(), before);
            assert.equal(await page.locator(`#${id}-help`).isVisible(), true);
            await page.keyboard.press('Escape');
        };
        await page.locator('.autofit-toggle').click();
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn', buffer:Buffer.from(inputGames) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        await checkOption('autofit-compare-maia', 'autofit-maia-heading');
        await page.locator('.autofit-toggle').click();
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-habits-option').waitFor({ state:'visible' });
        assert.match(await page.locator('#personality-batch-habits-help').textContent(), /mistakes and blunders.*not specific repeated mistakes.*Max loss.*Off still uses.*Maia/);
        await checkOption('personality-batch-habits', 'personality-batch-habits-option');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality guide links to the app and explains every style effect on desktop and mobile', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const steps = page.locator('#personality-guide .tool-steps');
        const app = steps.getByRole('link', { name:'Open app', exact:true });
        assert.equal(await app.getAttribute('href'), '../../../app/');
        assert.equal(new URL(await app.getAttribute('href'), page.url()).pathname, '/app/');
        assert.equal(await steps.locator(':scope > li').count(), 8);
        const elo = steps.locator(':scope > li').last().getByRole('link', { name:'EloEye', exact:true });
        assert.equal(new URL(await elo.getAttribute('href'), page.url()).pathname, '/tools/eloeye/');
        assert.equal((await page.request.get(new URL(await elo.getAttribute('href'), page.url()).href)).status(), 200);
        assert.match(await elo.locator('..').innerText(), /final app configuration.*estimate against it/);
        for(const width of [1280, 375, 320]) {
            await page.setViewportSize({ width, height:800 });
            for(const [id, label, expected] of [
                ['small', 'Small', /increasing Influence or Max loss/],
                ['subtle', 'Subtle', /feature breakdown/],
                ['clear', 'Clear', /Compare Style fit with Loss/],
                ['strong', 'Strong', /learned mistake rates/]
            ]) {
                const cell = page.locator(`#personality-effect-${id}`);
                const trigger = cell.getByRole('button', { name:`Help for ${label}` });
                const tip = cell.getByRole('tooltip');
                assert.equal(await trigger.getAttribute('aria-describedby'), `personality-effect-${id}-help`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                await tip.waitFor({ state:'visible' });
                assert.match(await tip.textContent(), expected);
                assert.equal(await tip.evaluate(element => {
                    const rect = element.getBoundingClientRect();
                    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
                        && (hit === element || element.contains(hit));
                }), true, `${id} tooltip should be visible inside the viewport at ${width}px`);
                await page.keyboard.press('Escape');
                assert.equal(await tip.isVisible(), false);
            }
        }
        await page.locator('#personality-effect-small button').click();
        assert.equal(await page.locator('#personality-effect-small [role="tooltip"]').isVisible(), true);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality controls use soft borders without changing opening books', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.waitForSelector('#personality-panel:not([inert])');
        const soft = 'rgb(141, 167, 173)';
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            const colors = await page.evaluate(() => {
                const ids = ['personality-title', 'personality-export', 'personality-add', 'personality-preset',
                    'personality-start', 'personality-flip', 'personality-ab-save', 'autofit-clear'];
                return Object.fromEntries(ids.map(id => [id, getComputedStyle(document.getElementById(id)).borderTopColor]));
            });
            assert.ok(Object.values(colors).every(color => color === soft), JSON.stringify({ width, colors }));
            const container = await page.locator('.book-studio.personality-container').evaluate(node => {
                const style = getComputedStyle(node);
                return { color:style.borderTopColor, top:style.borderTopWidth, bottom:style.borderBottomWidth };
            });
            if(width > 480) assert.deepEqual(container, { color:soft, top:'2px', bottom:'5px' });
            else {
                assert.equal(container.top, '0px');
                assert.equal(await page.locator('.personality-toolbar').evaluate(node => getComputedStyle(node).borderTopColor), soft);
            }
            assert.equal(await page.locator('#autofit-learn').evaluate(node => getComputedStyle(node).borderTopColor),
                'rgba(0, 0, 0, 0)');
            for(const id of ['personality-add', 'personality-export', 'personality-flip']) {
                const button = page.locator(`#${id}`);
                await button.scrollIntoViewIfNeeded();
                await button.hover();
                await page.mouse.down();
                assert.equal(await button.evaluate(node => getComputedStyle(node).borderTopColor), soft, `${id} active at ${width}px`);
                await page.mouse.move(0, 0);
                await page.mouse.up();
            }
        }
        await page.goto(`${url}/tools/booksmith/`);
        assert.equal(await page.locator('#nav-start').evaluate(node => getComputedStyle(node).borderTopColor), 'rgb(33, 58, 67)');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality side-panel help icons are subtle until hovered or focused', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.waitForSelector('#personality-panel:not([inert])');
        const motif = personalityRules.find(rule => rule.motif).id;
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            for(const id of ['personality-rule-checks', `personality-rule-${motif}`,
                'personality-rule-phase-0', 'personality-binprop-controls']) {
                const tip = page.locator(`[id="${id}-help"]`);
                const trigger = tip.locator('..').locator('button');
                await trigger.scrollIntoViewIfNeeded();
                await page.mouse.move(0, 0);
                assert.equal(await trigger.evaluate(node => getComputedStyle(node).opacity), '0.2', `${id} at ${width}px`);
                await trigger.focus();
                assert.equal(await trigger.evaluate(node => getComputedStyle(node).opacity), '1');
                assert.equal(await tip.isVisible(), true);
                await page.keyboard.press('Escape');
                assert.equal(await tip.isVisible(), false);
                await trigger.hover();
                assert.equal(await trigger.evaluate(node => getComputedStyle(node).opacity), '1');
                assert.equal(await tip.isVisible(), true);
            }
            await page.mouse.move(0, 0);
            assert.equal(await page.locator('#personality-rule-strength-help').locator('..').locator('button')
                .evaluate(node => getComputedStyle(node).opacity), '0.35');
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality side panels have narrow usable scrollbars', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1440, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.waitForSelector('#personality-panel:not([inert])');
        const wings = await page.locator('.personality-rule-wing').evaluateAll(nodes => nodes.map(node => {
            const style = getComputedStyle(node), scrollbar = getComputedStyle(node, '::-webkit-scrollbar');
            node.scrollTop = node.scrollHeight;
            return { width:node.offsetWidth - node.clientWidth, styledWidth:scrollbar.width,
                scrollTop:node.scrollTop, overflow:node.scrollHeight > node.clientHeight, tabIndex:node.tabIndex,
                overflowY:style.overflowY };
        }));
        assert.equal(wings.length, 2);
        assert.ok(wings.every(wing => wing.styledWidth === '4px' && wing.width <= 4 && wing.overflow
            && wing.scrollTop > 0 && wing.tabIndex === 0 && wing.overflowY === 'auto'), JSON.stringify(wings));
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('test result tooltip icons align visually with their labels', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-import').setInputFiles({ name:'rules.pbin', mimeType:'application/octet-stream',
            buffer:Buffer.from(encodePersonality(createPersonality('Rules', { checks:25, pawn:25 }))) });
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.alignmentWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.alignmentWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
        await page.evaluate(() => document.fonts.ready);
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            for(const cell of [
                page.locator('#personality-report .personality-feature-group-heading').first().locator('th').nth(1),
                page.locator('#personality-report .personality-feature-group-heading').first().locator('th').nth(2),
                page.locator('#personality-report .personality-stat-label').first()
            ]) {
                const image = (await cell.screenshot()).toString('base64');
                const split = await cell.evaluate(node => node.querySelector('button').getBoundingClientRect().left - node.getBoundingClientRect().left);
                const centers = await page.evaluate(async ({ image, split }) => {
                    const img = new Image(); img.src = `data:image/png;base64,${image}`; await img.decode();
                    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
                    const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
                    const pixels = context.getImageData(0, 0, img.width, img.height).data;
                    const bounds = [[Infinity, -Infinity], [Infinity, -Infinity]];
                    for(let y = 0; y < img.height; y++) for(let x = 0; x < img.width; x++) {
                        const i = (y * img.width + x) * 4;
                        if(pixels[i] < 160 && pixels[i + 1] < 170 && pixels[i + 2] < 180) {
                            const region = bounds[x < split ? 0 : 1];
                            region[0] = Math.min(region[0], y); region[1] = Math.max(region[1], y);
                        }
                    }
                    return bounds.map(([top, bottom]) => (top + bottom) / 2);
                }, { image, split });
                assert.ok(centers.every(Number.isFinite) && Math.abs(centers[0] - centers[1]) <= 0.5,
                    `Tooltip pixels at ${width}px: ${JSON.stringify(centers)}`);
            }
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('comparison save icon reflects the saved state', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.alignmentWorker = { postMessage() {}, terminate() {} };
            } });
        });
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        await page.evaluate(() => document.fonts.ready);
        const iconHeight = async selector => {
            const image = (await page.locator(selector).screenshot()).toString('base64');
            return page.evaluate(async image => {
                const img = new Image(); img.src = `data:image/png;base64,${image}`; await img.decode();
                const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
                const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
                const pixels = context.getImageData(0, 0, img.width, img.height).data;
                let top = img.height, bottom = -1;
                for(let y = 0; y < img.height; y++) for(let x = 0; x < img.width; x++) {
                    const index = (y * img.width + x) * 4;
                    if(pixels[index] < 110 && pixels[index + 1] < 130 && pixels[index + 2] < 140) {
                        top = Math.min(top, y); bottom = Math.max(bottom, y);
                    }
                }
                return bottom - top + 1;
            }, image);
        };
        const stopHeight = await iconHeight('#personality-stop i');
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.alignmentWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
        const button = page.locator('#personality-ab-save');
        assert.equal(await button.innerText(), '');
        assert.equal(await button.locator('i').getAttribute('class'), 'bi bi-bookmark');
        assert.equal(await button.getAttribute('aria-pressed'), 'false');
        assert.equal(await button.locator('i').evaluate(node => getComputedStyle(node, '::before').webkitTextStrokeWidth), '0.35px');
        const bookmarkHeight = await iconHeight('#personality-ab-save i');
        const playHeight = await iconHeight('#personality-batch-run i');
        assert.ok(bookmarkHeight > 0 && playHeight >= bookmarkHeight * 0.65 && playHeight <= bookmarkHeight * 0.9
            && stopHeight >= bookmarkHeight * 0.65 && stopHeight <= bookmarkHeight * 0.9
            && Math.abs(stopHeight - playHeight) <= 2, JSON.stringify({ bookmarkHeight, playHeight, stopHeight }));
        for(const [state, width] of ['save', 'clear'].flatMap(state => [1280, 500, 375, 256].map(width => [state, width]))) {
            if(state === 'clear' && width === 1280) {
                await button.click();
                assert.equal(await button.innerText(), '');
                assert.equal(await button.locator('i').getAttribute('class'), 'bi bi-bookmark-fill');
                assert.equal(await button.getAttribute('aria-pressed'), 'true');
                assert.equal(await button.getAttribute('aria-label'), 'Clear A and return to the normal test');
            }
            await page.setViewportSize({ width, height:800 });
            const geometry = await button.evaluate(node => {
                const button = node.getBoundingClientRect(), icon = node.querySelector('i').getBoundingClientRect();
                return { button:button.toJSON(), icon:icon.toJSON() };
            });
            assert.ok(Math.abs((geometry.button.left + geometry.button.right - geometry.icon.left - geometry.icon.right) / 2) < 1,
                JSON.stringify({ state, width, geometry }));
        }
        await button.click();
        assert.equal(await button.isHidden(), true);
        assert.equal(await button.getAttribute('aria-pressed'), 'false');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('A/B summary arrows compare B to the saved test', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.summaryWorker = { postMessage(data) { window.summaryRequest = data; }, terminate() {} };
            } });
        });
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        const paired = Object.fromEntries(personalityRules.map(rule => [rule.id, { a:0, b:0 }]));
        await page.locator('.personality-test-toggle').click();
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.summaryWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }, { score:0 }], choices:10, changed:0, cpLoss:10, metrics,
                styleFit:{ score:0.6, choices:10 } } } }), metrics);
        assert.deepEqual(await page.locator('#personality-report .personality-report-grid strong').allTextContents(),
            ['0.0%', '10.0 cp', '50%', '60%']);
        assert.equal(await page.locator('#personality-report .personality-report-grid .personality-feature-value').count(), 0);
        await page.locator('#personality-ab-save').click();
        await page.locator('#personality-batch-run').click();
        await page.evaluate(({ metrics, paired }) => window.summaryWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }, { score:1 }, { score:1 }, { score:0 }], choices:10, changed:1, cpLoss:7.5, metrics,
                styleFit:{ score:0.6, choices:10 }, comparison:{ profileA:window.summaryRequest.options.baselineProfile,
                    choices:10, changed:2, metrics:paired } } } }), { metrics, paired });
        assert.deepEqual(await page.locator('#personality-report .personality-report-grid strong').allTextContents(),
            ['20.0%', '7.5 cp', '75%', '60%']);
        for(const [index, direction, color] of [[1, 'lower', 'rgb(198, 75, 75)'], [3, 'higher', 'rgb(40, 139, 90)'],
            [4, 'unchanged', 'rgb(154, 175, 179)']]) {
            const label = page.locator(`#personality-batch-stat-${index}`), cell = label.locator('..'), value = cell.locator('strong');
            assert.equal(await cell.evaluate((node, direction) => node.classList.contains(`personality-feature-${direction}`), direction), true);
            assert.match(await cell.locator('.personality-stat-direction').textContent(), /saved A/);
            assert.equal(await value.evaluate(node => getComputedStyle(node, '::before').color), color);
            assert.match(await page.locator(`#personality-batch-stat-${index}-help`).textContent(), /separate batches, not paired games/);
        }
        for(const width of [1280, 500, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.locator('#personality-report .personality-report-grid .personality-feature-value')
                .evaluateAll(nodes => nodes.map(node => {
                    const cell = node.parentElement.getBoundingClientRect(), value = node.getBoundingClientRect();
                    return { cell:cell.toJSON(), value:value.toJSON() };
                }));
            assert.ok(layout.every(({ cell, value }) => value.left >= cell.left - 1 && value.right <= cell.right + 1),
                JSON.stringify({ width, layout }));
        }
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#personality-results-json').click()]);
        const chunks = [];
        for await(const chunk of await download.createReadStream()) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()).comparison.baselineStats, { loss:10, win:50, fit:60 });
        await page.locator('#personality-batch-run').click();
        await page.evaluate(({ metrics, paired }) => window.summaryWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], choices:10, changed:1, cpLoss:0, policyEngine:true, metrics,
                styleFit:{ score:0.8, choices:10 }, comparison:{ profileA:window.summaryRequest.options.baselineProfile,
                    choices:10, changed:2, metrics:paired } } } }), { metrics, paired });
        assert.equal(await page.locator('#personality-batch-stat-1').locator('..').locator('strong').innerText(), 'Not measured');
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '—');
        assert.equal(await page.locator('#personality-batch-stat-1').locator('..').locator('.personality-feature-value').count(), 0);
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('.personality-feature-value').count(), 0);
        assert.equal(await page.locator('#personality-batch-stat-4').locator('..').evaluate(node => node.classList.contains('personality-feature-higher')), true);
        await page.locator('#personality-ab-save').click();
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.summaryWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], choices:0, changed:0, cpLoss:0, metrics,
                styleFit:{ score:null, choices:0 } } } }), metrics);
        await page.locator('#personality-ab-save').click();
        await page.locator('#personality-batch-run').click();
        await page.evaluate(({ metrics, paired }) => window.summaryWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }], choices:10, changed:1, cpLoss:4, metrics,
                styleFit:{ score:0.8, choices:10 }, comparison:{ profileA:window.summaryRequest.options.baselineProfile,
                    choices:10, changed:2, metrics:paired } } } }), { metrics, paired });
        assert.equal(await page.locator('#personality-report .personality-report-grid .personality-feature-value').count(), 0);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Test personality saves A and compares the edited B', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:400 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.evaluate(() => {
            window.realWorker = window.Worker;
            window.Worker = new Proxy(window.Worker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.abWorker = { postMessage(data) { window.abRequest = data; }, terminate() {} };
            } });
        });
        const setRule = (id, value) => page.locator(`#personality-rule-${id}`).evaluate((input, value) => {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles:true }));
            input.dispatchEvent(new Event('change', { bubbles:true }));
        }, value);
        await setRule('threats', '25');
        await setRule('checks', '40');
        await setRule('strength', '80');
        await setRule('tolerance', '150');
        await setRule('engineWeight', '60');
        await setRule('phase-1', '35');
        await page.locator('.personality-test-toggle').click();
        assert.equal(await page.locator('#personality-ab-save').isHidden(), true);
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.locator('#personality-ab-save').isHidden(), true);
        assert.equal(await page.locator('#personality-stop').innerText(), '');
        assert.equal(await page.locator('#personality-stop').getAttribute('aria-label'), 'Stop test');
        const initialMetrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        await page.evaluate(metrics => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), initialMetrics);
        assert.equal(await page.locator('#personality-ab-save').isVisible(), true);
        assert.equal(await page.locator('#personality-ab-save i').getAttribute('class'), 'bi bi-bookmark');
        assert.equal(await page.locator('#personality-ab-save').innerText(), '');
        assert.match(await page.locator('#personality-ab-save').getAttribute('aria-label'), /Save/);
        for(const width of [1280, 700, 500, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const alignment = await page.locator('.personality-test-buttons').evaluate(node => {
                const buttons = [...node.querySelectorAll('button:not([hidden])')];
                const select = document.querySelector('#personality-batch-lanes').getBoundingClientRect();
                return buttons.map(button => {
                    const rect = button.getBoundingClientRect(), text = button.querySelector('span, i').getBoundingClientRect();
                    const style = getComputedStyle(button);
                    return { bottom:rect.bottom, selectBottom:select.bottom, left:rect.left, right:rect.right,
                        textLeft:text.left, textRight:text.right, scroll:button.scrollWidth, client:button.clientWidth,
                        font:style.fontSize, family:style.fontFamily, stretch:style.fontStretch };
                });
            });
            assert.ok(alignment.length === 2 && alignment.every(button => Math.abs(button.bottom - alignment[0].bottom) <= 1
                && (width <= 480 ? button.bottom > button.selectBottom : Math.abs(button.bottom - button.selectBottom) <= 1)
                && button.textLeft >= button.left && button.textRight <= button.right && button.scroll <= button.client + 1
                && button.font === alignment[0].font && button.family === alignment[0].family && button.stretch === alignment[0].stretch),
            JSON.stringify({ width, alignment }));
        }
        await page.setViewportSize({ width:375, height:400 });
        await page.locator('#personality-ab-save').click();
        const references = await page.locator('.personality-control input[type="range"]').evaluateAll(inputs => inputs.map(input => ({
            id:input.id, value:input.value, reference:input.dataset.default,
            start:input.style.getPropertyValue('--range-start'), end:input.style.getPropertyValue('--range-end'),
            marker:input.parentElement.querySelector('.personality-default-marker').style.left,
            expectedMarker:`${(Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100}%`
        })));
        assert.ok(references.every(item => item.reference === item.value && item.start === item.end
            && item.marker === item.expectedMarker), JSON.stringify(references));
        for(const [id, value] of [['threats', '25'], ['checks', '40'], ['strength', '80'],
            ['tolerance', '150'], ['engineWeight', '60'], ['phase-1', '35']])
            assert.equal(await page.locator(`#personality-rule-${id}`).getAttribute('data-default'), value);
        assert.equal(await page.locator('#personality-ab-save').innerText(), '');
        assert.equal(await page.locator('#personality-ab-save i').getAttribute('class'), 'bi bi-bookmark-fill');
        assert.match(await page.locator('#personality-ab-save').getAttribute('aria-label'), /Clear/);
        assert.equal(await page.locator('#personality-batch-run').innerText(), '');
        assert.match(await page.locator('#personality-batch-run').getAttribute('aria-label'), /Test B/);
        await page.setViewportSize({ width:1280, height:800 });
        const threats = page.locator('#personality-rule-threats');
        await threats.evaluate(input => {
            input.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true }));
            input.value = '28';
            input.dispatchEvent(new Event('input', { bubbles:true }));
            input.dispatchEvent(new PointerEvent('pointerup', { bubbles:true }));
        });
        assert.equal(await threats.inputValue(), '25');
        await setRule('threats', '10');
        assert.equal(await threats.evaluate(input => input.style.getPropertyValue('--range-tone')), '#c64b4b');
        await setRule('threats', '75');
        assert.equal(await threats.evaluate(input => input.style.getPropertyValue('--range-tone')), '#288b5a');
        await threats.dblclick();
        assert.equal(await threats.inputValue(), '25');
        assert.equal(await threats.evaluate(input => input.style.getPropertyValue('--range-start')),
            await threats.evaluate(input => input.style.getPropertyValue('--range-end')));
        await setRule('threats', '75');
        await setRule('checks', '0');
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.locator('#personality-ab-save').isDisabled(), true);
        const request = await page.evaluate(() => window.abRequest);
        assert.equal(request.options.baselineProfile.weights.threats, 25);
        assert.equal(request.profile.weights.threats, 75);
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        metrics.threats = { personality:0.03, neutral:0.02 };
        metrics.checks = { personality:0.1, neutral:0.2 };
        const comparisonMetrics = Object.fromEntries(Object.entries(metrics).map(([id, values]) =>
            [id, { a:values.neutral, b:values.personality }]));
        await page.evaluate(({ metrics, comparisonMetrics, a }) => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:2, cpLoss:1, metrics,
                comparison:{ profileA:a, choices:10, changed:3, metrics:comparisonMetrics } } } }),
        { metrics, comparisonMetrics, a:request.options.baselineProfile });
        assert.equal(await page.locator('#personality-batch-stat-0').locator('..').locator('strong').innerText(), '30.0%');
        assert.equal(await page.locator('#personality-batch-stat-0').first().evaluate(node => node.firstChild.textContent), 'A/B');
        assert.match(await page.locator('#personality-batch-stat-0-help').textContent(), /same positions and engine candidates/);
        assert.match(await page.locator('#personality-batch-stat-0-help').textContent(), /3 of 10 moves differed/);
        assert.deepEqual(await page.locator('#personality-report .personality-feature-group-heading th')
            .evaluateAll(cells => cells.map(cell => cell.firstChild.textContent)),
        ['Events', 'B %', 'A %', 'Position changes', 'B change', 'A pts']);
        const checks = page.locator('#personality-report tr.personality-feature-row')
            .filter({ has:page.getByText('Checks', { exact:true }) }).locator('td');
        assert.equal(await checks.nth(1).innerText(), '10.0%');
        assert.equal(await checks.nth(2).innerText(), '20.0%');
        const cells = page.locator('#personality-report tr.personality-feature-row')
            .filter({ has:page.getByText('Threats', { exact:true }) }).locator('td');
        assert.equal(await cells.nth(1).innerText(), '+50%');
        assert.equal(await cells.nth(2).innerText(), '2');
        for(const [width, height] of [[375,400], [256,400], [500,400], [1280,800]]) {
            await page.setViewportSize({ width, height });
            const layout = await page.locator('.personality-test-card').evaluate(node => {
                const panel = node.getBoundingClientRect(), table = node.querySelector('.personality-batch-table-scroll').getBoundingClientRect();
                const buttons = [...node.querySelectorAll('#personality-results-actions button')].map(button => button.getBoundingClientRect().toJSON());
                const controls = [...node.querySelectorAll('.personality-test-buttons button:not([hidden])')]
                    .map(button => ({ scroll:button.scrollWidth, client:button.clientWidth,
                        font:getComputedStyle(button).fontSize, family:getComputedStyle(button).fontFamily,
                        stretch:getComputedStyle(button).fontStretch, rect:button.getBoundingClientRect().toJSON(),
                        text:button.querySelector('span, i').getBoundingClientRect().toJSON() }));
                const board = node.querySelector('#personality-batch-lanes').getBoundingClientRect().toJSON();
                const headers = [...node.querySelectorAll('#personality-report .personality-feature-group-heading th')].map(cell => {
                    const rect = cell.getBoundingClientRect(), text = document.createRange();
                    text.selectNodeContents(cell.firstChild);
                    const label = text.getBoundingClientRect(), icon = cell.querySelector('button').getBoundingClientRect();
                    return { rect:rect.toJSON(), label:label.toJSON(), icon:icon.toJSON() };
                });
                return { panel:panel.toJSON(), table:table.toJSON(), buttons, controls, headers, board,
                    scrollTop:node.scrollTop, scrollHeight:node.scrollHeight };
            });
            assert.ok(layout.table.height >= 20 && layout.buttons.every(button => width <= 480
                ? button.bottom - layout.panel.top + layout.scrollTop <= layout.scrollHeight + 1
                : button.bottom <= layout.panel.bottom + 1)
                && layout.controls.every(control => control.scroll <= control.client + 1)
                && layout.controls.every(control => Math.abs(control.rect.bottom - layout.controls[0].rect.bottom) <= 1
                    && (width <= 480 ? control.rect.bottom > layout.board.bottom : Math.abs(control.rect.bottom - layout.board.bottom) <= 1)
                    && control.text.left >= control.rect.left && control.text.right <= control.rect.right)
                && layout.controls.every(control => control.font === layout.controls[0].font
                    && control.family === layout.controls[0].family && control.stretch === layout.controls[0].stretch)
                && layout.headers.every(({ rect, label, icon }) => label.left >= rect.left - 1 && label.right <= rect.right + 1
                    && icon.left >= rect.left - 1 && icon.right <= rect.right + 1),
                JSON.stringify({ width, layout }));
        }
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#personality-results-json').click()]);
        const chunks = [];
        for await(const chunk of await download.createReadStream()) chunks.push(chunk);
        const exported = JSON.parse(Buffer.concat(chunks).toString());
        assert.equal(exported.profile.weights.threats, 75);
        assert.equal(exported.comparison.profileA.weights.threats, 25);
        assert.deepEqual(exported.comparison.metrics.threats, { a:0.02, b:0.03 });
        await page.locator('#personality-batch-run').click();
        await page.evaluate(({ metrics, a }) => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:2, cpLoss:1, metrics,
                comparison:{ profileA:a, choices:10, changed:3, metrics } } } }), { metrics, a:request.options.baselineProfile });
        assert.equal(await page.locator('#personality-report').innerText().then(text => text.includes('NaN')), false);
        assert.equal(await page.locator('#personality-report tr.personality-feature-row')
            .filter({ has:page.getByText('Threats', { exact:true }) }).locator('td').nth(1).innerText(), '+50%');
        await page.locator('#personality-batch-run').click();
        const broken = structuredClone(comparisonMetrics);
        broken.threats.a = null;
        await page.evaluate(({ metrics, broken, a }) => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], choices:10, changed:2, cpLoss:1, metrics,
                comparison:{ profileA:a, choices:10, changed:3, metrics:broken } } } }), { metrics, broken, a:request.options.baselineProfile });
        assert.equal(await page.locator('#personality-report').isHidden(), true);
        assert.match(await page.locator('#personality-error').innerText(), /Invalid A\/B results/);
        assert.match(await page.locator('#personality-batch-error').innerText(), /Invalid A\/B results/);
        await page.locator('#personality-ab-save').click();
        assert.equal(await page.locator('#personality-report').isHidden(), true);
        assert.equal(await page.locator('#personality-ab-save').isHidden(), true);
        for(const [id, value, reference] of [['threats', '75', '0'], ['checks', '0', '0'], ['strength', '80', '100'],
            ['tolerance', '150', '50'], ['engineWeight', '60', '25'], ['phase-1', '35', '100']]) {
            const input = page.locator(`#personality-rule-${id}`);
            assert.equal(await input.inputValue(), value);
            assert.equal(await input.getAttribute('data-default'), reference);
        }
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.evaluate(() => 'baselineProfile' in window.abRequest.options), false);
        await page.evaluate(() => window.abWorker.onmessage({ data:{ type:'stopped' } }));
        assert.equal(await page.locator('#personality-ab-save').isHidden(), true);
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], choices:10, changed:0, cpLoss:0, metrics } } }), initialMetrics);
        await page.locator('#personality-ab-save').click();
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.evaluate(() => window.abRequest.options.baselineProfile.weights.threats), 75);
        await page.evaluate(() => window.abWorker.onmessage({ data:{ type:'stopped' } }));
        await page.evaluate(() => {
            window.Worker = new Proxy(window.realWorker, { construct(target, args) {
                const worker = Reflect.construct(target, args);
                if(String(args[0]).includes('personalityWorker.js')) {
                    const post = worker.postMessage.bind(worker);
                    worker.postMessage = data => post(data.type === 'batch' ? { ...data, options:{ ...data.options, maxPlies:4 } } : data);
                }
                return worker;
            } });
        });
        await page.locator('#personality-batch-games').fill('2');
        await setPersonalityDepth(page, 2);
        await page.locator('#personality-batch-run').click();
        await page.locator('#personality-results-actions:not([hidden])').waitFor({ timeout:60000 });
        assert.equal(await page.locator('#personality-batch-error').isHidden(), true);
        assert.equal((await page.locator('#personality-report').innerText()).includes('NaN'), false);
        assert.equal(await page.locator('#personality-batch-stat-0').locator('..').locator('strong').innerText(), '0.0%');
        await page.locator('#personality-preset').selectOption('knight');
        assert.equal(await threats.getAttribute('data-default'), '75');
        assert.equal(await threats.inputValue(), '0');
        assert.equal(await threats.evaluate(input => input.style.getPropertyValue('--range-tone')), '#c64b4b');
        const learned = { ...createPersonality('Learned'), modelWeight:43,
            model:{ version:1, inputs:personalityContextInputs, hidden:4, weights:Array((personalityContextInputs + 2) * 4).fill(0) } };
        await page.locator('#personality-import').setInputFiles({ name:'learned.pbin', mimeType:'application/octet-stream',
            buffer:Buffer.from(encodePersonality(learned)) });
        const modelWeight = page.locator('#personality-rule-modelWeight');
        await modelWeight.waitFor();
        assert.equal(await modelWeight.getAttribute('data-default'), '100');
        await page.locator('#personality-ab-save').click();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.realWorker, { construct(target, args) {
                if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                return window.abWorker = { postMessage(data) { window.abRequest = data; }, terminate() {} };
            } });
        });
        await page.locator('#personality-batch-run').click();
        await page.evaluate(metrics => window.abWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], choices:10, changed:0, cpLoss:0, metrics } } }), initialMetrics);
        await page.locator('#personality-ab-save').click();
        assert.equal(await modelWeight.getAttribute('data-default'), '43');
        assert.equal(await modelWeight.evaluate(input => input.style.getPropertyValue('--range-start')),
            await modelWeight.evaluate(input => input.style.getPropertyValue('--range-end')));
        await setRule('modelWeight', '65');
        assert.equal(await modelWeight.evaluate(input => input.style.getPropertyValue('--range-tone')), '#288b5a');
        await modelWeight.dblclick();
        assert.equal(await modelWeight.inputValue(), '43');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('Auto-fit learns from player games using the real worker', { timeout:120000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        const errors = [];
        page.on('pageerror', failure => errors.push(failure.message));
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#autofit-panel > summary').click();
        await page.locator('#autofit-file').setInputFiles({ name:'Hero.pgn', mimeType:'application/x-chess-pgn',
            buffer:Buffer.from(inputGames.replaceAll('[White "Hero"]', '[White "Hero"]\n[WhiteElo "1600"]')) });
        await page.locator('#autofit-player-controls:not([hidden])').waitFor();
        await page.locator('#autofit-moves').selectOption('1200');
        await page.locator('#autofit-max-loss').fill('0');
        assert.equal(await page.locator('#personality-rule-tolerance').inputValue(), '50');
        await page.locator('#autofit-player button[type="submit"]').click();
        await page.locator('#autofit-apply:not([hidden])').waitFor({ timeout:90000 });
        assert.equal(await page.locator('#autofit-status').textContent(), 'Fit complete.');
        assert.match(await page.locator('#autofit-phase-results').innerText(), /Opening|Middlegame|Endgame/);
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        await page.locator('#autofit-apply').click();
        assert.equal(await page.locator('#personality-title').inputValue(), 'Hero');
        assert.equal(await page.locator('#personality-rule-tolerance').inputValue(), '0');
        assert.equal(await page.locator('#autofit-max-loss').inputValue(), '0');
        assert.ok([1, 2, 3, 4, 5].includes(Number(await page.locator('#personality-rule-depth').inputValue())));
        assert.match(await page.locator('#personality-summary').innerText(), /\d+ positions?/);
        await setPersonalityDepth(page, 1);
        await page.locator('#autofit-search').selectOption('nodes-100000');
        await page.locator('#autofit-learn').click();
        await page.locator('#autofit-apply:not([hidden])').waitFor({ timeout:90000 });
        assert.match(await page.locator('#autofit-recommendation').innerText(), /Depth 3 is an estimate from Elo 1600, not a tested depth/);
        await page.locator('#autofit-apply').click();
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '3');
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('BookSmith personality dock stays behind the cookie notice', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#klaro .cn-buttons').waitFor({ state:'visible' });
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            for(const open of [false, true]) {
                await page.locator('.personality-bench').evaluate((panel, open) => panel.open = open, open);
                const state = await page.evaluate(() => {
                    const notice = document.querySelector('#klaro .cookie-notice').getBoundingClientRect();
                    const dock = document.querySelector('.personality-bench').getBoundingClientRect();
                    const buttons = [...document.querySelectorAll('#klaro .cn-buttons button')].map(button => {
                        const rect = button.getBoundingClientRect();
                        const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
                        return button === hit || button.contains(hit);
                    });
                    return { inset:innerWidth - dock.right, overlap:dock.left < notice.right && dock.right > notice.left && dock.top < notice.bottom && dock.bottom > notice.top, buttons };
                });
                const inset = width <= 480 ? 0 : 14;
                assert.ok(Math.abs(state.inset - inset) < 1 && state.overlap && state.buttons.length === 2 && state.buttons.every(Boolean), JSON.stringify({ width, open, state }));
            }
        }
        await page.getByRole('button', { name:'I decline' }).click();
        assert.equal(await page.locator('#klaro .cookie-notice').isVisible(), false);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality result table contains wheel and touch scrolling at its edges', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        for(const mobile of [false, true]) {
            const page = await browser.newPage({ viewport:{ width:mobile ? 375 : 1280, height:500 }, hasTouch:mobile, isMobile:mobile });
            await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
            await page.route('https://**', route => route.abort());
            await page.goto(`${url}/tools/booksmith/personality/`);
            const profile = createPersonality('Many rules', Object.fromEntries(personalityRules.map(rule => [rule.id, 25])));
            await page.locator('#personality-import').setInputFiles({ name:'rules.pbin', mimeType:'application/octet-stream',
                buffer:Buffer.from(encodePersonality(profile)) });
            await page.evaluate(() => {
                window.Worker = new Proxy(window.Worker, { construct(target, args) {
                    if(!String(args[0]).includes('personalityWorker.js')) return Reflect.construct(target, args);
                    return window.scrollWorker = { postMessage() {}, terminate() {} };
                } });
            });
            await page.locator('.personality-test-toggle').click();
            await page.locator('#personality-batch-run').click();
            const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
            await page.evaluate(metrics => window.scrollWorker.onmessage({ data:{ type:'done',
                result:{ games:[{ score:null, pgn:'*' }], choices:10, changed:0, cpLoss:0, metrics } } }), metrics);
            const table = page.locator('#personality-report .personality-batch-table-scroll');
            await table.scrollIntoViewIfNeeded();
            const client = await page.context().newCDPSession(page);
            const gesture = async direction => {
                const rect = await table.boundingBox(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
                if(mobile) {
                    await client.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{ x, y }] });
                    for(const distance of [20, 40, 60, 80]) {
                        await client.send('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[{ x, y:y - direction * distance }] });
                        await page.waitForTimeout(50);
                    }
                    await client.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
                } else {
                    await page.mouse.move(x, y);
                    await page.mouse.wheel(0, direction * 120);
                }
                await page.waitForTimeout(300);
            };
            const state = () => table.evaluate(node => ({ table:node.scrollTop, max:node.scrollHeight - node.clientHeight,
                card:node.closest('.personality-test-card').scrollTop, page:window.scrollY }));
            await table.evaluate(node => node.scrollTop = 0);
            const initial = await state();
            assert.ok(initial.max > 150, JSON.stringify({ mobile, initial }));
            await gesture(1);
            assert.ok((await state()).table > 0, `table did not scroll: mobile=${mobile}`);
            await page.evaluate(() => window.scrollTo(0, 400));
            await page.waitForTimeout(100);
            for(const [edge, direction] of [['top', -1], ['bottom', 1]]) {
                await table.evaluate((node, edge) => node.scrollTop = edge === 'top' ? 0 : node.scrollHeight, edge);
                const before = await state();
                assert.ok(before.page > 120, JSON.stringify({ mobile, edge, before }));
                await gesture(direction);
                const after = await state();
                assert.ok(Math.abs(after.card - before.card) < 1 && Math.abs(after.page - before.page) < 1
                    && Math.abs(after.table - before.table) < 1, JSON.stringify({ mobile, edge, before, after }));
            }
            await table.focus();
            await page.keyboard.press('Home');
            await page.waitForFunction(() => document.querySelector('#personality-report .personality-batch-table-scroll').scrollTop === 0);
            await table.evaluate(node => node.scrollTop = node.scrollHeight);
            const beforeKey = await state();
            await page.keyboard.press('ArrowDown');
            await page.waitForTimeout(300);
            const afterKey = await state();
            assert.ok(Math.abs(afterKey.card - beforeKey.card) < 1 && Math.abs(afterKey.page - beforeKey.page) < 1,
                JSON.stringify({ mobile, beforeKey, afterKey }));
            await page.close();
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('BookSmith long test tables scroll independently during and after testing', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.addInitScript(() => {
            window.testCompletionTones = 0;
            window.AudioContext = class {
                constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
                resume() { return Promise.resolve(); }
                createOscillator() { return { frequency:{}, connect() {}, disconnect() {},
                    start() { window.testCompletionTones++; }, stop() {} }; }
                createGain() { return { gain:{ setValueAtTime() {}, linearRampToValueAtTime(value) { window.testCompletionPeak = value; },
                    exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
            };
        });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        const profile = createPersonality('Many rules', Object.fromEntries(personalityRules.map(rule => [rule.id, 25])));
        await page.locator('#personality-import').setInputFiles({ name:'many-rules.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile)) });
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            const alignment = await page.evaluate(() => [...document.querySelectorAll(
                '.personality-control .personality-label-ending, .personality-rule-group h3, #personality-summary'
            )].map(heading => {
                const help = heading.querySelector('.maia-field-help'), label = help?.previousSibling;
                if(!label || !heading.getClientRects().length) return null;
                const range = document.createRange(); range.selectNodeContents(label);
                const lines = [...range.getClientRects()], text = lines[lines.length - 1];
                const icon = help.querySelector('button').getBoundingClientRect();
                return text && { label:heading.textContent.trim(), offset:Math.abs((text.top + text.bottom - icon.top - icon.bottom) / 2) };
            }).filter(Boolean));
            assert.ok(alignment.length > 10 && alignment.every(item => item.offset <= 2), JSON.stringify({ width, alignment }));
        }
        const trap = personalityRules.find(rule => rule.motif?.code === 'TRAP');
        for(const width of [256, 375, 1280]) {
            await page.setViewportSize({ width, height:400 });
            for(const id of ['personality-rule-strength', 'personality-rule-tolerance', 'personality-rule-engineWeight',
                'personality-rule-phase-2', 'personality-rule-threats', `personality-rule-${trap.id}`, 'personality-binprop-controls']) {
                const tip = page.locator(`[id="${id}-help"]`);
                const trigger = page.locator(`[aria-describedby="${id}-help"].bi-info-circle`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                await tip.waitFor({ state:'visible' });
                const bounds = await tip.evaluate(node => {
                    const rect = node.getBoundingClientRect(), range = document.createRange();
                    range.selectNodeContents(node);
                    return { rect:rect.toJSON(), viewport:[innerWidth, innerHeight],
                        textFits:[...range.getClientRects()].every(line => line.left >= rect.left - 1
                            && line.right <= rect.right + 1 && line.top >= rect.top - 1 && line.bottom <= rect.bottom + 1) };
                });
                assert.ok(bounds.rect.left >= 0 && bounds.rect.right <= width && bounds.rect.top >= 0
                    && bounds.rect.bottom <= 400 && bounds.textFits, JSON.stringify({ width, id, bounds }));
                await page.keyboard.press('Escape');
            }
        }
        await page.setViewportSize({ width:1280, height:800 });
        const fen = '7k/8/5K1Q/8/8/8/8/8 b - - 0 1';
        await page.locator('#personality-fen').fill(fen);
        await page.locator('.personality-test-toggle').click();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, {
                construct(target, args) {
                    if(String(args[0]).includes('personalityWorker.js')) {
                        window.testBatchWorker = { postMessage() {}, terminate() {} };
                        return window.testBatchWorker;
                    }
                    return Reflect.construct(target, args);
                }
            });
        });
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.evaluate(() => window.testCompletionTones), 0);
        const ghost = page.locator('#personality-batch-placeholder .personality-batch-table-scroll');
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            await ghost.scrollIntoViewIfNeeded();
            const bounds = await ghost.evaluate(node => ({ height:node.clientHeight, scrollHeight:node.scrollHeight }));
            assert.ok(bounds.height <= 200 && bounds.scrollHeight > bounds.height, JSON.stringify({ width, bounds }));
            await ghost.evaluate(node => node.scrollTop = 0);
            await ghost.hover();
            await page.mouse.wheel(0, 150);
            await page.waitForFunction(() => document.querySelector('#personality-batch-placeholder .personality-batch-table-scroll').scrollTop > 0);
        }
        await page.setViewportSize({ width:256, height:400 });
        const ghostLayout = await ghost.evaluate(node => {
            const card = node.closest('.personality-test-card'), bounds = card.getBoundingClientRect();
            const actions = document.querySelector('#personality-batch-placeholder .personality-results-actions').getBoundingClientRect();
            return { table:node.clientHeight, card:bounds.toJSON(), actions:actions.toJSON(), scroll:card.scrollHeight, top:card.scrollTop };
        });
        assert.ok(ghostLayout.table > 0
            && ghostLayout.actions.bottom - ghostLayout.card.top + ghostLayout.top <= ghostLayout.scroll + 1, JSON.stringify(ghostLayout));
        const eventIds = ['checks', 'exchanges', 'castling', 'retreats', 'flankPawns', 'earlyQueen', 'forks',
            'recapture', 'development', 'samePiece', 'repetition', 'pawn', 'knight', 'bishop', 'rook', 'queen'];
        const weightedIds = ['captures', 'sacrifice', 'rescue', 'freeCaptures', 'nearReply'];
        const groups = [
            personalityRules.filter(rule => eventIds.includes(rule.id)),
            personalityRules.filter(rule => weightedIds.includes(rule.id)),
            personalityRules.filter(rule => !eventIds.includes(rule.id) && !weightedIds.includes(rule.id))
        ];
        const expectedOrder = groups.flat().map(rule => rule.label);
        const placeholderOrder = await ghost.locator('tr.personality-feature-row').evaluateAll(rows => rows.map(row => row.cells[0].firstChild.textContent));
        assert.deepEqual(placeholderOrder, expectedOrder);
        const metrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        metrics[personalityRules[0].id] = { personality:0.08, neutral:0.04 };
        metrics[personalityRules[1].id] = { personality:0.052074, neutral:0.066 };
        metrics[personalityRules[2].id] = { personality:0.029, neutral:0.023 };
        metrics[personalityRules[3].id] = { personality:0, neutral:0 };
        metrics.threats = { personality:-0.002, neutral:-0.003 };
        metrics.exchanges = { personality:0.02, neutral:0 };
        metrics.recapture = { personality:0, neutral:0.05 };
        metrics.rescue = { personality:0.001, neutral:0 };
        metrics.activity = { personality:0.02, neutral:-0.01 };
        metrics.center = { personality:-0.00001, neutral:0 };
        metrics.kingAttack = { personality:0.0001, neutral:0.05 };
        metrics.pawnStructure = { personality:-0.0001, neutral:0.05 };
        metrics.passedPawns = { personality:0, neutral:-0.01 };
        metrics.kingSafety = { personality:-0.01, neutral:-0.02 };
        metrics.openFiles = { personality:0.01, neutral:0.000000001 };
        metrics.outposts = { personality:0.010001, neutral:-0.01 };
        metrics.development = { personality:0.0005, neutral:0.1 };
        metrics.castling = { personality:0.05, neutral:0.05 };
        metrics.bishopPair = { personality:0.01001, neutral:0.01 };
        metrics.rookSeventh = { personality:-0.01001, neutral:-0.01 };
        metrics.loosePieces = { personality:-0.01, neutral:0.000000001 };
        metrics.kingActivity = { personality:-0.02, neutral:0.01 };
        await page.evaluate(metrics => window.testBatchWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:1 }, { score:0.5 }, { score:0 }, { score:null }], changed:0, choices:0, cpLoss:0, metrics } } }),
        metrics);
        assert.equal(await page.locator('#personality-batch-stat-3').locator('..').locator('strong').innerText(), '33%');
        assert.match(await page.locator('#personality-batch-stat-3-help').textContent(), /Draws count as games, not wins\. Unfinished games are excluded/);
        const result = page.locator('#personality-report .personality-batch-table-scroll');
        await result.waitFor({ state:'visible' });
        assert.equal(await page.evaluate(() => window.testCompletionTones), 1);
        assert.ok(await page.evaluate(() => window.testCompletionPeak > 0.06 && window.testCompletionPeak <= 0.25));
        const resultOrder = await result.locator('tr.personality-feature-row').evaluateAll(rows => rows.map(row => row.cells[0].firstChild.textContent));
        assert.deepEqual(resultOrder, expectedOrder);
        const featureTips = await result.locator('tr.personality-feature-row').evaluateAll(rows => rows.map(row => {
            const cell = row.cells[0], button = cell.querySelector('button'), tip = cell.querySelector('[role="tooltip"]');
            return { name:cell.firstChild.textContent, help:tip.textContent, label:button.getAttribute('aria-label'),
                describedBy:button.getAttribute('aria-describedby'), id:tip.id };
        }));
        assert.deepEqual(featureTips.map(({ name, help, label, describedBy, id }) => ({ name, help, label, linked:describedBy === id })),
            groups.flat().map(rule => ({ name:rule.label, help:rule.help, label:`Help for ${rule.label}`, linked:true })));
        const headings = await result.locator('.personality-feature-group-heading').evaluateAll(rows =>
            rows.map(row => [...row.cells].map(cell => ({ label:cell.firstChild.textContent,
                border:getComputedStyle(cell).borderTopWidth, scope:cell.scope,
                hasHelp:cell.querySelector('button')?.getAttribute('aria-describedby') === `${cell.id}-help` }))));
        assert.deepEqual(headings, [
            ['Events', 'New %', 'Base %'].map(label => ({ label, border:'0px', scope:'col', hasHelp:true })),
            ['Weighted signals', 'Change', 'Base pts'].map(label => ({ label, border:'2px', scope:'col', hasHelp:true })),
            ['Position changes', 'Change', 'Base pts'].map(label => ({ label, border:'2px', scope:'col', hasHelp:true }))
        ]);
        assert.deepEqual(await ghost.locator('.personality-feature-group-heading').evaluateAll(rows =>
            rows.map(row => [...row.cells].map(cell => cell.firstChild.textContent))), headings.map(row => row.map(cell => cell.label)));
        assert.equal(await result.locator('tr.personality-feature-row').evaluateAll(rows => rows.every(row =>
            [...row.cells].every((cell, index) => cell.getAttribute('headers') === row.parentElement.rows[0].cells[index].id))), true);
        const comparisons = await result.locator('tr.personality-feature-row').evaluateAll(rows => [
            'Checks', 'Captures', 'Material risk', 'Double attacks', 'Threats', 'Exchanges', 'Recaptures', 'Free captures'
        ].map(label => {
            const row = rows.find(item => item.cells[0].firstChild.textContent === label);
            const cell = row.cells[1];
            return { text:cell.textContent, className:cell.className, label:cell.getAttribute('aria-label'),
                neutral:row.cells[2].textContent, icon:getComputedStyle(cell.firstElementChild, '::before').content,
                color:getComputedStyle(cell.firstElementChild, '::before').color };
        }));
        assert.deepEqual(comparisons.map(cell => [cell.text, cell.className, cell.label]), [
            ['8.0%', 'personality-feature-higher', '8.0% of personality moves, higher than base'],
            ['-21%', 'personality-feature-lower', '-21% compared with base average signal, 5.21 feature points per 100 personality moves, lower than base'],
            ['+26%', 'personality-feature-higher', '+26% compared with base average signal, 2.9 feature points per 100 personality moves, higher than base'],
            ['0.0%', 'personality-feature-unchanged', '0.0% of personality moves, same as base'],
            ['+33%', 'personality-feature-higher', '+33% compared with base average change, -0.2 feature points per 100 personality moves, higher than base'],
            ['2.0%', 'personality-feature-higher', '2.0% of personality moves, higher than base'],
            ['0.0%', 'personality-feature-lower', '0.0% of personality moves, lower than base'],
            ['None', 'personality-feature-unchanged', 'Both signals are zero, 0 feature points per 100 personality moves, same as base']
        ]);
        assert.deepEqual(comparisons.map(cell => cell.neutral), ['4.0%', '6.6', '2.3', '0.0%', '-0.3', '0.0%', '5.0%', '0']);
        const featureRow = label => result.getByText(label, { exact:true }).locator('..').locator('..');
        const rowValues = async label => featureRow(label).locator('td').evaluateAll(cells =>
            cells.map((cell, index) => index ? cell.textContent : cell.firstChild.textContent));
        assert.deepEqual(await rowValues('Saving attacked pieces'), ['Saving attacked pieces', '0.1', '0']);
        assert.deepEqual(await rowValues('Piece activity'), ['Piece activity', '+300%', '-1']);
        assert.deepEqual(await rowValues('Center control'), ['Center control', '>-0.01', '0']);
        assert.deepEqual(await rowValues('Space'), ['Space', '0', '0']);
        assert.deepEqual(await rowValues('Pawn structure'), ['Pawn structure', '≈-100%', '5']);
        assert.deepEqual(await rowValues('King attacks'), ['King attacks', '≈-100%', '5']);
        assert.deepEqual(await rowValues('Passed pawns'), ['Passed pawns', '+100%', '-1']);
        assert.deepEqual(await rowValues('King safety'), ['King safety', '+50%', '-2']);
        assert.deepEqual(await rowValues('Open files'), ['Open files', '>1M%', '<0.01']);
        assert.deepEqual(await rowValues('Outposts'), ['Outposts', '+200%', '-1']);
        assert.deepEqual(await rowValues('Bishop pair'), ['Bishop pair', '≈0%', '1']);
        assert.deepEqual(await rowValues('Rooks on the seventh'), ['Rooks on the seventh', '≈0%', '-1']);
        assert.deepEqual(await rowValues('Loose pieces'), ['Loose pieces', '<-1M%', '<0.01']);
        assert.deepEqual(await rowValues('Endgame king activity'), ['Endgame king activity', '-300%', '1']);
        assert.deepEqual(await rowValues('Castling'), ['Castling', '5.0%', '5.0%']);
        assert.match(await featureRow('Bishop pair').locator('td').nth(1).getAttribute('aria-label'), /higher than base/);
        assert.match(await featureRow('Rooks on the seventh').locator('td').nth(1).getAttribute('aria-label'), /lower than base/);
        assert.match(await featureRow('Center control').locator('td').nth(1).getAttribute('aria-label'),
            /Base average change is zero, percentage change unavailable/);
        const development = featureRow('Development').locator('td').nth(1);
        assert.equal(await development.innerText(), '<0.1%');
        assert.match(await development.getAttribute('aria-label'), /<0.1% of personality moves/);
        assert.notEqual(comparisons[0].icon, 'none');
        assert.notEqual(comparisons[1].icon, 'none');
        assert.notEqual(comparisons[3].icon, 'none');
        assert.notEqual(comparisons[0].color, comparisons[1].color);
        assert.notEqual(comparisons[3].color, comparisons[0].color);
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            await result.scrollIntoViewIfNeeded();
            const headings = await result.locator('.personality-feature-group-heading th').evaluateAll(cells => cells.map(cell => {
                const text = document.createRange(); text.selectNodeContents(cell.firstChild);
                const lines = [...text.getClientRects()], label = lines[lines.length - 1];
                const icon = cell.querySelector('button').getBoundingClientRect(), bounds = cell.getBoundingClientRect();
                return { label:label.toJSON(), icon:icon.toJSON(), bounds:bounds.toJSON(), lines:lines.length };
            }));
            assert.ok(headings.every(({ label, icon, bounds }) =>
                label.left >= bounds.left - 1 && label.right <= bounds.right + 1
                && icon.left >= bounds.left - 1 && icon.right <= bounds.right + 1
                && (width <= 320 || Math.abs((icon.top + icon.bottom - label.top - label.bottom) / 2) <= 2)), JSON.stringify({ width, headings }));
            const helpAlignment = await page.evaluate(() => [...document.querySelectorAll(
                '#personality-batch-form .maia-field-label, #personality-report .personality-stat-label, #personality-report th'
            )].map(heading => {
                const help = heading.querySelector('.maia-field-help');
                const label = help?.previousSibling;
                if(!label) return null;
                const range = document.createRange(); range.selectNodeContents(label);
                const lines = [...range.getClientRects()], text = lines[lines.length - 1];
                const icon = help.querySelector('button').getBoundingClientRect();
                return text && { label:heading.textContent.trim(), offset:Math.abs((text.top + text.bottom - icon.top - icon.bottom) / 2),
                    sameLine:icon.top < text.bottom && icon.bottom > text.top };
            }).filter(Boolean));
            assert.ok(helpAlignment.every(item => width <= 320 && !item.sameLine || item.offset <= 2),
                JSON.stringify({ width, helpAlignment }));
            const markers = await result.locator('tr.personality-feature-row').evaluateAll(rows => rows.slice(0, 4).map(row => {
                const cell = row.cells[1], rect = cell.getBoundingClientRect();
                const text = document.createRange(); text.selectNodeContents(cell.firstElementChild);
                const value = text.getBoundingClientRect(), span = cell.firstElementChild.getBoundingClientRect();
                const icon = getComputedStyle(cell.firstElementChild, '::before');
                return { right:rect.right - span.left, left:span.left - 3 - parseFloat(icon.width),
                    iconRight:span.left - 3, cellLeft:rect.left, valueLeft:value.left };
            }));
            assert.ok(markers.every(marker => Math.abs(marker.right - markers[0].right) < 0.1
                && marker.left >= marker.cellLeft - 1 && marker.iconRight <= marker.valueLeft + 1), JSON.stringify({ width, markers }));
            const valuesFit = await result.locator('tr.personality-feature-row td:nth-child(2)').evaluateAll(cells => cells.every(cell => {
                const bounds = cell.getBoundingClientRect(), span = cell.firstElementChild;
                const text = document.createRange(); text.selectNodeContents(span);
                const value = text.getBoundingClientRect(), icon = getComputedStyle(span, '::before');
                return span.getBoundingClientRect().left - 3 - parseFloat(icon.width) >= bounds.left - 1
                    && value.right <= bounds.right + 1;
            }));
            assert.equal(valuesFit, true, `comparison values fit at ${width}px`);
            const namesFit = await result.locator('tr.personality-feature-row td:first-child').evaluateAll(cells => cells.every(cell => {
                const bounds = cell.getBoundingClientRect(), name = document.createRange();
                name.selectNodeContents(cell.firstChild);
                const icon = cell.querySelector('button').getBoundingClientRect();
                return [...name.getClientRects()].every(line => line.left >= bounds.left - 1 && line.right <= bounds.right + 1)
                    && icon.left >= bounds.left - 1 && icon.right <= bounds.right + 1;
            }));
            assert.equal(namesFit, true, `feature names and help icons fit at ${width}px`);
            for(const rule of [personalityRules.find(item => item.id === 'exchanges'), personalityRules.find(item => item.motif)]) {
                const cell = featureRow(rule.label).locator('td').first();
                const trigger = cell.locator('button'), tip = cell.locator('[role="tooltip"]');
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                await tip.waitFor({ state:'visible' });
                assert.equal(await tip.evaluate(node => {
                    const rect = node.getBoundingClientRect(), range = document.createRange();
                    range.selectNodeContents(node);
                    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
                        && [...range.getClientRects()].every(line => {
                            const hit = document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2);
                            return line.left >= rect.left && line.right <= rect.right && (hit === node || node.contains(hit));
                        });
                }), true, `${rule.label} tooltip at ${width}px`);
                await page.keyboard.press('Escape');
                assert.equal(await tip.isVisible(), false);
            }
            const bounds = await result.evaluate(node => ({ height:node.clientHeight, scrollHeight:node.scrollHeight }));
            assert.ok(bounds.height <= 200 && bounds.scrollHeight > bounds.height, JSON.stringify({ width, bounds }));
            const gap = await result.evaluate(node => node.getBoundingClientRect().top
                - node.parentElement.querySelector('.personality-report-grid').getBoundingClientRect().bottom);
            assert.ok(gap <= 11, JSON.stringify({ width, gap }));
            const overlappingHeaders = await result.evaluate(async node => {
                const bodies = [...node.querySelectorAll('tbody')], failures = [];
                for(const body of bodies.slice(1)) {
                    node.scrollTop = 0;
                    const boundary = body.getBoundingClientRect().top - node.getBoundingClientRect().top;
                    const previous = body.previousElementSibling.querySelector('.personality-feature-group-heading th');
                    const next = body.querySelector('.personality-feature-group-heading th');
                    for(const offset of [24, 16, 8, 2, 0, -2, -8, 2, 8, 16, 24]) {
                        node.scrollTop = boundary - offset;
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        const oldRect = previous.getBoundingClientRect(), nextRect = next.getBoundingClientRect();
                        if(nextRect.top < oldRect.bottom - 0.5 && nextRect.bottom > oldRect.top + 0.5
                            && getComputedStyle(previous).visibility === 'visible'
                            && getComputedStyle(next).visibility === 'visible')
                            failures.push({ offset, old:oldRect.toJSON(), next:nextRect.toJSON() });
                    }
                }
                return failures;
            });
            assert.deepEqual(overlappingHeaders, [], JSON.stringify({ width, overlappingHeaders }));
            await result.evaluate(node => node.scrollTop = 0);
            await result.hover();
            await page.mouse.wheel(0, 150);
            await page.waitForFunction(() => document.querySelector('#personality-report .personality-batch-table-scroll').scrollTop > 0);
            await result.focus();
            await page.keyboard.press('End');
            await page.waitForFunction(() => {
                const node = document.querySelector('#personality-report .personality-batch-table-scroll');
                return node.scrollTop >= node.scrollHeight - node.clientHeight - 1;
            });
            for(const id of ['events-feature', 'events-change', 'events-neutral', 'weighted-feature', 'weighted-change',
                'weighted-neutral', 'position-feature', 'position-change', 'position-neutral']) {
                const trigger = page.locator(`#personality-batch-${id} .maia-field-help > button`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                const tip = page.locator(`#personality-batch-${id}-help`);
                await tip.waitFor({ state:'visible' });
                assert.equal(await tip.evaluate(node => {
                    const rect = node.getBoundingClientRect();
                    const text = document.createRange(); text.selectNodeContents(node);
                    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
                        && [...text.getClientRects()].every(line => {
                            const hit = document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2);
                            return line.left >= rect.left && line.right <= rect.right && (hit === node || node.contains(hit));
                        })
                        && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === node;
                }), true, `${id} tooltip at ${width}px`);
                await page.keyboard.press('Escape');
            }
            await result.focus();
            await page.keyboard.press('Home');
            await page.waitForFunction(() => document.querySelector('#personality-report .personality-batch-table-scroll').scrollTop === 0);
            assert.equal(await page.locator('#personality-fen').inputValue(), fen);
        }
        const panel = page.locator('.personality-test-card');
        for(const width of [500, 375, 256]) {
            await page.setViewportSize({ width, height:400 });
            await page.locator('#personality-results-actions button').last().scrollIntoViewIfNeeded();
            const layout = await panel.evaluate(node => {
                const panel = node.getBoundingClientRect(), table = node.querySelector('.personality-batch-table-scroll').getBoundingClientRect();
                const buttons = [...node.querySelectorAll('#personality-results-actions button')].map(button => {
                    const rect = button.getBoundingClientRect(), hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                    return { rect:rect.toJSON(), clickable:button === hit || button.contains(hit) };
                });
                return { panel:panel.toJSON(), scroll:node.scrollHeight, client:node.clientHeight, table:table.toJSON(), buttons };
            });
            assert.ok((width <= 480 || layout.scroll <= layout.client + 1) && layout.table.height > 0
                && layout.buttons.every(button => button.clickable && button.rect.top >= layout.panel.top
                    && button.rect.bottom <= layout.panel.bottom + 1 && button.rect.bottom <= 401), JSON.stringify({ width, layout }));
            for(const id of ['events-feature', 'events-change', 'events-neutral', 'weighted-feature', 'weighted-change',
                'weighted-neutral', 'position-feature', 'position-change', 'position-neutral']) {
                await page.locator(`#personality-batch-${id} button`).scrollIntoViewIfNeeded();
                await page.locator(`#personality-batch-${id} button`).focus();
                const tip = page.locator(`#personality-batch-${id}-help`);
                await tip.waitFor({ state:'visible' });
                assert.equal(await tip.evaluate(node => {
                    const range = document.createRange(); range.selectNodeContents(node);
                    return [...range.getClientRects()].every(line => {
                        const hit = document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2);
                        return hit === node || node.contains(hit);
                    });
                }), true, `${id} tooltip layered at ${width}px`);
                await page.keyboard.press('Escape');
            }
        }
        await page.setViewportSize({ width:1280, height:800 });
        const resize = page.locator('.personality-test-resize'), dock = page.locator('.personality-bench');
        assert.equal(await resize.isVisible(), true);
        const initial = await panel.boundingBox(), initialTable = await result.evaluate(node => node.clientHeight);
        const handle = await resize.boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        assert.equal(await resize.evaluate(node => getComputedStyle(node, '::after').backgroundColor),
            await dock.evaluate(node => getComputedStyle(node).borderTopColor));
        await page.mouse.down();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - 100, { steps:5 });
        await page.mouse.up();
        const expanded = await panel.boundingBox();
        assert.ok(Math.abs(expanded.height - initial.height - 100) < 2);
        assert.ok(await result.evaluate(node => node.clientHeight) >= initialTable + 98);
        assert.notEqual(await dock.getAttribute('open'), null);
        await resize.focus();
        await page.keyboard.press('ArrowDown');
        assert.ok(Math.abs((await panel.boundingBox()).height - expanded.height + 20) < 2);
        assert.equal(await page.locator('#personality-fen').inputValue(), fen);
        await page.keyboard.press('End');
        const maxDock = await dock.evaluate(node => ({ dock:node.getBoundingClientRect().toJSON(),
            card:node.querySelector('.personality-test-card').getBoundingClientRect().toJSON(),
            max:getComputedStyle(node.querySelector('.personality-test-card')).maxHeight }));
        assert.ok(maxDock.dock.top >= 0, JSON.stringify(maxDock));
        await page.keyboard.press('Home');
        const minimum = Number(await resize.getAttribute('aria-valuemin'));
        assert.equal(Math.round((await panel.boundingBox()).height), minimum);
        assert.equal(await page.locator('#personality-results-json').isVisible(), true);
        await page.locator('.personality-test-toggle').click();
        assert.equal(await resize.isVisible(), false);
        await page.locator('.personality-test-toggle').click();
        assert.equal(Math.round((await panel.boundingBox()).height), minimum);
        await page.setViewportSize({ width:375, height:400 });
        assert.equal(await resize.isVisible(), false);
        const mobileDock = await dock.evaluate(node => {
            const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
            return { left:rect.left, right:rect.right, bottom:rect.bottom, border:style.borderWidth, radius:style.borderRadius };
        });
        assert.deepEqual(mobileDock, { left:0, right:375, bottom:400, border:'1px', radius:'0px' });
        await page.locator('#personality-batch-run').click();
        await page.evaluate(() => window.testBatchWorker.onmessage({ data:{ type:'stopped' } }));
        assert.equal(await page.evaluate(() => window.testCompletionTones), 1);
        await page.locator('#personality-batch-run').click();
        await page.evaluate(() => window.testBatchWorker.onmessage({ data:{ type:'error', message:'Test failed' } }));
        assert.equal(await page.evaluate(() => window.testCompletionTones), 1);
        await page.setViewportSize({ width:1280, height:800 });
        await resize.focus();
        await page.keyboard.press('End');
        const assertActionsBottom = async selector => {
            const placement = await panel.evaluate((node, selector) => {
                const card = node.getBoundingClientRect(), actions = node.querySelector(selector).getBoundingClientRect();
                return { gap:card.bottom - actions.bottom, padding:parseFloat(getComputedStyle(node).paddingBottom),
                    scroll:node.scrollHeight, client:node.clientHeight };
            }, selector);
            assert.ok(Math.abs(placement.gap - placement.padding) < 1 && placement.scroll <= placement.client + 1,
                JSON.stringify(placement));
        };
        for(const [weights, expectedGroups] of [
            [{ checks:30, knight:25 }, ['Events']],
            [{ checks:30, threats:30 }, ['Events', 'Position changes']],
            [{}, []]
        ]) {
            const profile = createPersonality('Groups', weights);
            await page.locator('#personality-import').setInputFiles({ name:'groups.pbin',
                mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile)) });
            await page.locator('#personality-batch-run').click();
            await assertActionsBottom('#personality-batch-placeholder .personality-results-actions');
            await page.evaluate(metrics => window.testBatchWorker.onmessage({ data:{ type:'done',
                result:{ games:[{ score:null }], changed:0, choices:0, cpLoss:0, metrics } } }), metrics);
            assert.deepEqual(await result.locator('.personality-feature-group-heading th:first-child').evaluateAll(cells =>
                cells.map(cell => cell.firstChild.textContent)), expectedGroups);
            await assertActionsBottom('#personality-results-actions');
        }
        const learned = { ...createPersonality('Learned', { knight:75 }), strength:40, tolerance:123, engineWeight:30,
            phases:[20, 40, 60], modelWeight:50, repertoire:[[startFen.split(' ').slice(0, 4).join(' '), [['g1f3', 1]]]],
            model:{ version:1, inputs:personalityContextInputs, hidden:4, weights:Array((personalityContextInputs + 2) * 4).fill(0) } };
        await page.locator('#personality-import').setInputFiles({ name:'learned.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(learned)) });
        await page.locator('#personality-rule-modelWeight').waitFor();
        await page.locator('#personality-batch-run').click();
        const learnedMetrics = Object.fromEntries(personalityRules.map(rule => [rule.id, { personality:0, neutral:0 }]));
        for(const [id, value] of Object.entries({ knight:0.9, pawn:0.8, sacrifice:0.7, captures:0.6,
            activity:0.5, center:0.4, threats:0.3, bishop:0.2 })) learnedMetrics[id].personality = value;
        await page.evaluate(metrics => window.testBatchWorker.onmessage({ data:{ type:'done',
            result:{ games:[{ score:null }], changed:0, choices:0, cpLoss:0, metrics } } }), learnedMetrics);
        assert.deepEqual(await result.locator('tr.personality-feature-row').evaluateAll(rows => rows.map(row => row.cells[0].firstChild.textContent)),
            ['Knight moves', 'Pawn moves', 'Bishop moves', 'Material risk', 'Captures', 'Piece activity', 'Center control', 'Threats']);
        assert.deepEqual(await result.locator('.personality-feature-group-heading th:first-child').evaluateAll(cells =>
            cells.map(cell => cell.firstChild.textContent)),
            ['Events', 'Weighted signals', 'Position changes']);
        await page.locator('#personality-preset').selectOption('default');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Default');
        assert.equal(await page.locator('#personality-rule-modelWeight').count(), 0);
        assert.equal(await page.locator('#personality-results-actions').isHidden(), true);
        await page.locator('.personality-test-toggle').click();
        const download = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        assert.equal(await page.locator('#personality-error').innerText(), '');
        const stream = await (await download).createReadStream(), chunks = [];
        for await(const chunk of stream) chunks.push(chunk);
        assert.deepEqual(decodePersonality(Buffer.concat(chunks)), { ...createPersonality('Default'), engineWeight:25 });
        await page.reload();
        assert.equal(await page.locator('#personality-preset').inputValue(), 'default');
        await page.locator('#personality-rule-knight').evaluate(input => {
            input.value = '10'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
        });
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('BookSmith personality dock hides loading state after errors', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:375, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('.personality-test-toggle').click();
        await page.evaluate(() => {
            window.Worker = new Proxy(window.Worker, {
                construct(target, args) {
                    if(String(args[0]).includes('personalityWorker.js')) return {
                        postMessage() { setTimeout(() => this.onmessage({ data:{ type:'error', message:'Test worker failed' } }), 200); },
                        terminate() {}
                    };
                    return Reflect.construct(target, args);
                }
            });
        });
        await page.locator('#personality-batch-run').click();
        assert.equal(await page.locator('#personality-batch-placeholder').isVisible(), true);
        await page.waitForFunction(() => document.querySelector('#personality-progress').textContent === '(Test failed)');
        assert.equal(await page.locator('#personality-batch-placeholder').isHidden(), true);
        assert.equal(await page.locator('#personality-batch-output').evaluate(node => node.getBoundingClientRect().height), 0);
        assert.equal(await page.locator('#personality-error').innerText(), 'Test worker failed');
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('BookSmith personality controls persist, export, restore and remain usable on mobile', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ viewport:{ width:375, height:800 } });
        const page = await context.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        assert.deepEqual(await page.locator('.personality-bench .personality-bench-head > h2').evaluateAll(headings =>
            headings.map(heading => getComputedStyle(heading).fontWeight)), ['600']);
        const testPanel = page.locator('.personality-bench');
        const testToggle = testPanel.locator('summary');
        assert.equal(await testPanel.getAttribute('open'), null);
        assert.equal(await page.locator('#personality-batch-form').isVisible(), false);
        assert.equal(await page.locator('.personality-container').evaluate(container => getComputedStyle(container).borderWidth), '0px');
        const mobileBoard = await page.evaluate(() => {
            const toolbar = document.querySelector('.personality-toolbar'), board = document.querySelector('#personality-board');
            const title = document.querySelector('#personality-title'), exportButton = document.querySelector('#personality-export');
            const first = document.querySelector('#personality-start'), last = document.querySelector('#personality-flip');
            return { gap:board.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom,
                borders:[toolbar, title, exportButton].map(node => {
                    const style = getComputedStyle(node);
                    return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
                }), corners:[getComputedStyle(first).borderTopLeftRadius, getComputedStyle(last).borderTopRightRadius] };
        });
        assert.ok(mobileBoard.gap >= 12 && mobileBoard.borders.every(sides => sides.some(side => parseFloat(side) > 0))
            && mobileBoard.corners.every(corner => parseFloat(corner) > 0), JSON.stringify(mobileBoard));
        const collapsed = await testPanel.boundingBox();
        const fitCollapsed = await page.locator('.personality-autofit').boundingBox();
        assert.ok(collapsed.width < 210 && Math.abs(collapsed.x + collapsed.width - 375) < 1
            && Math.abs(collapsed.y - fitCollapsed.y) < 1 && Math.abs(collapsed.height - fitCollapsed.height) < 1
            && Math.abs(fitCollapsed.x + fitCollapsed.width - collapsed.x) <= 3, JSON.stringify({ collapsed, fitCollapsed }));
        assert.equal((await page.locator('#personality-batch-run').textContent()).trim(), '');
        assert.equal(await page.locator('#personality-batch-run').getAttribute('aria-label'), 'Test personality');
        await testToggle.focus();
        await page.keyboard.press('Enter');
        assert.notEqual(await testPanel.getAttribute('open'), null);
        assert.deepEqual(await testToggle.evaluate(toggle => ({
            outline:getComputedStyle(toggle).outlineStyle,
            headingSize:getComputedStyle(toggle.querySelector('h2')).fontSize
        })), { outline:'none', headingSize:'15px' });
        assert.equal(await page.locator('#personality-batch-placeholder').isHidden(), true);
        assert.equal(await page.locator('#personality-batch-placeholder').getAttribute('aria-hidden'), 'true');
        for(const [width, height] of [[1280, 800], [700, 800], [375, 800], [256, 800], [375, 400], [256, 400]]) {
            await page.setViewportSize({ width, height });
            for(const id of ['games', 'lanes']) {
                const trigger = page.locator(`#personality-batch-${id}`).locator('..').locator('.maia-field-help > button');
                await trigger.hover();
                const tip = page.locator(`#personality-batch-${id}-help`);
                await tip.waitFor({ state:'visible' });
                const placement = await tip.evaluate(node => {
                    const tip = node.getBoundingClientRect(), button = document.querySelector('#personality-batch-run');
                    const rect = button.getBoundingClientRect();
                    const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
                    const toggle = document.querySelector('.personality-test-toggle'), toggleRect = toggle.getBoundingClientRect();
                    const toggleHit = document.elementFromPoint((toggleRect.left + toggleRect.right) / 2, (toggleRect.top + toggleRect.bottom) / 2);
                    return { tip:tip.toJSON(), button:rect.toJSON(), clickable:button === hit || button.contains(hit),
                        toggleClickable:toggle === toggleHit || toggle.contains(toggleHit),
                        overlap:tip.left < rect.right && tip.right > rect.left && tip.top < rect.bottom && tip.bottom > rect.top };
                });
                assert.ok(placement.clickable && placement.toggleClickable && !placement.overlap, JSON.stringify({ width, height, id, placement }));
                await page.mouse.move(0, 0);
            }
        }
        for(const width of [256, 375, 700, 768, 1400]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await page.evaluate(() => {
                const form = document.querySelector('#personality-batch-form').getBoundingClientRect();
                const heading = document.querySelector('#personality-test-heading').getBoundingClientRect();
                const card = document.querySelector('.personality-test-card').getBoundingClientRect();
                const output = document.querySelector('#personality-batch-output').getBoundingClientRect();
                const panel = document.querySelector('.personality-bench').getBoundingClientRect();
                const toggle = document.querySelector('.personality-test-toggle').getBoundingClientRect();
                const icon = document.querySelector('.personality-test-toggle > i').getBoundingClientRect();
                const fields = [...document.querySelector('#personality-batch-form').children]
                    .map(element => element.getBoundingClientRect().toJSON());
                const input = document.querySelector('#personality-batch-games').getBoundingClientRect();
                return { form:form.toJSON(), heading:heading.toJSON(), card:card.toJSON(), output:output.toJSON(), panel:panel.toJSON(), toggle:toggle.toJSON(), icon:icon.toJSON(), input:input.toJSON(), fields,
                    fonts:['personality-batch-games', 'personality-batch-lanes']
                        .map(id => getComputedStyle(document.getElementById(id)).fontFamily),
                    scroll:document.documentElement.scrollWidth };
            });
            assert.ok(layout.fields.every(field => field.left >= layout.form.left - 1 && field.right <= layout.form.right + 1)
                && layout.scroll <= width + 1 && layout.card.width <= 401 && layout.output.height === 0
                && layout.panel.top >= 0 && layout.panel.bottom <= 800
                && layout.panel.left >= 0 && Math.abs(width - layout.panel.right - (width <= 480 ? 0 : 14)) < 1
                && Math.abs(layout.panel.width - layout.toggle.width - (width <= 480 ? 2 : 4)) < 1
                && Math.abs(layout.icon.left - layout.form.left) <= (width <= 480 ? 2 : 1)
                && layout.fonts.every(font => font.startsWith('Rubik')), JSON.stringify({ width, layout }));
            assert.ok(layout.heading.bottom <= layout.form.top, JSON.stringify({ width, layout }));
        }
        assert.equal(await testPanel.isVisible(), false);
        await page.setViewportSize({ width:375, height:800 });
        await page.locator('#personality-preset').selectOption('knight');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Knight fan');
        await page.locator('#personality-add:not([disabled])').waitFor();
        for(const id of ['personality-add', 'personality-export', 'personality-title']) {
            await page.locator(`#${id}`).hover();
            await page.waitForFunction(id => getComputedStyle(document.getElementById(id)).backgroundColor === 'rgb(240, 245, 246)', id);
        }
        await page.locator('#personality-preset').hover();
        assert.equal(await page.locator('#personality-preset').evaluate(select => getComputedStyle(select).backgroundColor), 'rgb(240, 245, 246)');
        assert.equal(await page.locator('#personality-preset option').first().evaluate(option => getComputedStyle(option).backgroundColor), 'rgb(255, 255, 255)');
        await page.locator('#personality-preset').click();
        assert.equal(await page.locator('#personality-preset').evaluate(select => select.matches(':open') && getComputedStyle(select).backgroundColor === 'rgb(255, 255, 255)'), true);
        await page.keyboard.press('Escape');
        await page.mouse.move(0, 0);
        await page.locator('#personality-preset').focus();
        assert.deepEqual(await page.locator('#personality-preset').evaluate(select => ({
            outline:getComputedStyle(select).outlineStyle, background:getComputedStyle(select).backgroundColor
        })), { outline:'none', background:'rgb(255, 255, 255)' });
        await page.locator('#personality-preset').selectOption('');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        assert.match(await page.locator('#personality-summary').innerText(), /^5 rules/);
        assert.equal(await page.locator('#personality-rule-knight').inputValue(), '100');
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        assert.equal(await page.locator('#personality-rule-knight').inputValue(), '100');
        await page.locator('#personality-preset').selectOption('knight');
        await page.locator('#personality-rule-knight').evaluate(input => {
            input.value = '90'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
        });
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        assert.match(await page.locator('#personality-summary').innerText(), /^\d+ rules?/);
        await page.locator('#personality-board').focus();
        await page.keyboard.press('Control+z');
        assert.equal(await page.locator('#personality-preset').inputValue(), 'knight');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Knight fan');
        await page.keyboard.press('Control+y');
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        await page.locator('#personality-title').fill('My style');
        await page.locator('#personality-title').press('Tab');
        await page.locator('#personality-rule-knight').evaluate(input => {
            input.value = '80'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
        });
        assert.equal(await page.locator('#personality-title').inputValue(), 'My style');
        await page.locator('#personality-preset').selectOption('knight');
        await page.locator('#personality-title').fill('Renamed preset');
        await page.locator('#personality-title').press('Tab');
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        assert.match(await page.locator('#personality-summary').innerText(), /^\d+ rules?/);
        await page.locator('#personality-preset').selectOption('knight');
        const exported = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        const download = await exported;
        const stream = await download.createReadStream();
        const chunks = []; for await(const chunk of stream) chunks.push(chunk);
        const profile = decodePersonality(Buffer.concat(chunks));
        assert.equal(profile.weights.knight, 100);
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        await page.locator('#personality-title').waitFor();
        assert.equal(await page.locator('#personality-title').inputValue(), 'Knight fan');
        const width = await page.evaluate(() => ({ scroll:document.documentElement.scrollWidth, viewport:innerWidth }));
        assert.ok(width.scroll <= width.viewport + 1, JSON.stringify(width));
        const controls = await page.evaluate(() => {
            const ids = ['personality-title', 'personality-preset', 'personality-add', 'personality-export', 'personality-fen'];
            const controls = ids.map(id => {
                const el = document.getElementById(id), rect = el.getBoundingClientRect(), style = getComputedStyle(el);
                return { height:rect.height, font:style.fontFamily, size:style.fontSize, weight:style.fontWeight, stretch:style.fontStretch };
            });
            return { controls, slider:document.querySelector('#personality-rule-checks').getBoundingClientRect().width };
        });
        assert.ok(controls.controls.every(control => control.height === 44), JSON.stringify(controls));
        assert.ok(controls.controls.every(control => control.font === controls.controls[0].font), JSON.stringify(controls));
        assert.ok([0, 1, 2, 3].every(index => controls.controls[index].size === '14px'
            && controls.controls[index].weight === '800' && controls.controls[index].stretch === '125%'), JSON.stringify(controls));
        assert.ok(controls.controls[4].size === '13px' && controls.controls[4].weight === '600'
            && controls.controls[4].stretch === '100%', JSON.stringify(controls));
        assert.equal(await page.locator('#personality-batch-games').evaluate(input => getComputedStyle(input).fontSize), '15px');
        assert.ok(controls.slider >= 80, JSON.stringify(controls));
        const checkDefaultMarkers = async () => {
            const markers = await page.evaluate(() => ['strength', 'tolerance', 'kingAttack'].map(id => {
                const input = document.getElementById(`personality-rule-${id}`);
                const track = input.getBoundingClientRect();
                const markerElement = input.parentElement.querySelector('.personality-default-marker');
                const marker = markerElement.getBoundingClientRect();
                const fraction = (Number(input.dataset.default) - Number(input.min)) / (Number(input.max) - Number(input.min));
                return { id, actual:marker.left + marker.width / 2, expected:track.left + 9 + fraction * (track.width - 18),
                    color:getComputedStyle(markerElement).backgroundColor, trackBackground:getComputedStyle(input).backgroundImage };
            }));
            assert.ok(markers.every(marker => Math.abs(marker.actual - marker.expected) < 1
                && marker.trackBackground.includes(marker.color)), JSON.stringify(markers));
        };
        await checkDefaultMarkers();
        const dragSlider = async (id, fraction) => {
            const slider = page.locator(`#personality-rule-${id}`);
            await slider.scrollIntoViewIfNeeded();
            const box = await slider.boundingBox();
            const y = box.y + box.height / 2;
            await page.mouse.move(box.x + box.width / 2, y);
            await page.mouse.down();
            await page.mouse.move(box.x + 9 + fraction * (box.width - 18), y, { steps:8 });
            await page.mouse.up();
            return slider.inputValue();
        };
        assert.equal(await dragSlider('kingAttack', 0), '-100');
        assert.equal(await dragSlider('kingAttack', 1), '100');
        await page.locator('#personality-rule-kingAttack').dblclick();
        assert.equal(await dragSlider('strength', 0), '0');
        assert.equal(await dragSlider('strength', 0.98), '100');
        const mobileLayout = await page.evaluate(() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect();
            const board = rect('#personality-board'), fen = rect('#personality-fen');
            const moves = rect('.personality-studio .book-side'), editor = rect('.personality-editor');
            const nav = rect('.personality-position .book-nav');
            const first = rect('#personality-rule-strength'), second = rect('#personality-rule-tolerance');
            return { board:board.toJSON(), fen:fen.toJSON(), moves:moves.toJSON(), editor:editor.toJSON(),
                nav:nav.toJSON(), first:first.toJSON(), second:second.toJSON() };
        });
        assert.ok(Math.abs(mobileLayout.fen.top - mobileLayout.nav.bottom) < 1
            && Math.abs(mobileLayout.board.right - mobileLayout.fen.right) < 1
            && Math.abs(mobileLayout.nav.top - mobileLayout.board.bottom - 10) < 1
            && Math.abs(mobileLayout.nav.left - mobileLayout.fen.left) < 1
            && Math.abs(mobileLayout.nav.right - mobileLayout.fen.right) < 1
            && mobileLayout.moves.top >= mobileLayout.fen.bottom && mobileLayout.editor.top >= mobileLayout.moves.bottom, JSON.stringify(mobileLayout));
        assert.equal(await page.locator('#personality-fen').getAttribute('aria-label'), 'FEN');
        assert.equal(await page.locator('#personality-fen-help').count(), 0);
        assert.equal(await page.locator('.personality-slider-help').count(), 0);
        assert.match(await page.locator('#personality-guide').textContent(), /Positive favors, negative avoids\. Double-click resets\. Sliders snap near their defaults\./);
        assert.ok(mobileLayout.second.top > mobileLayout.first.bottom, JSON.stringify(mobileLayout));
        const overflowingLabels = await page.locator('.personality-control').evaluateAll(rows => rows.flatMap(row => {
            const bounds = row.getBoundingClientRect();
            return Array.from(row.querySelectorAll('.maia-field-label > label, .maia-field-help > button'))
                .filter(element => {
                    const rect = element.getBoundingClientRect();
                    return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
                }).map(element => element.textContent);
        }));
        assert.deepEqual(overflowingLabels, []);
        assert.equal(await page.locator('#personality-analyze').count(), 0);
        assert.equal(await page.locator('#books-details-guide').count(), 0);
        assert.equal(await page.locator('#personality-details-guide').isVisible(), true);
        assert.match(await page.locator('#personality-rule-threats-help').textContent(), /pieces attacking enemy non-king pieces/);
        assert.doesNotMatch(await page.locator('#personality-rule-threats-help').textContent(), /Double-click|Positive favors/);
        assert.match(await page.locator('#personality-rule-phase-2-help').textContent(), /six or fewer/);
        assert.equal(await page.locator('.book-tabs a').count(), 2);
        assert.equal((await page.locator('.book-tabs a[aria-current="page"]').innerText()).trim(), 'Personality Books');
        assert.equal(new URL(page.url()).pathname, new URL(`${url}/tools/booksmith/personality/`).pathname);
        assert.equal(new URL(page.url()).search, '');
        assert.equal((await page.locator('#personality-add').innerText()).trim(), 'Import (.pbin)');
        const chooser = page.waitForEvent('filechooser');
        await page.locator('#personality-add').click();
        assert.equal(await (await chooser).element().getAttribute('accept'), '.pbin');
        assert.equal(await page.locator('#personality-add-dialog').count(), 0);
        await page.locator('#personality-import').setInputFiles({ name:'bad.pbin', mimeType:'application/octet-stream', buffer:Buffer.from('bad') });
        await page.locator('#personality-error:not([hidden])').waitFor();
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        assert.equal(await page.locator('#personality-rule-controls details').count(), 0);
        assert.ok(await page.locator('#personality-rule-controls input[type="range"]').count() >= 65);
        await page.locator('#personality-title').fill('Renamed');
        await page.locator('#personality-title').press('Tab');
        await page.locator('#personality-board').focus();
        await page.keyboard.press('Control+z');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Custom');
        await page.keyboard.press('Control+y');
        assert.equal(await page.locator('#personality-title').inputValue(), 'Renamed');
        await page.locator('#personality-rule-engineWeight').evaluate(input => {
            input.value = '25';
            input.dispatchEvent(new Event('input', { bubbles:true }));
            input.dispatchEvent(new Event('change', { bubbles:true }));
        });
        const backupEvent = page.waitForEvent('download');
        await page.locator('#personality-export').click();
        const backupStream = await (await backupEvent).createReadStream(), backupChunks = [];
        for await(const chunk of backupStream) backupChunks.push(chunk);
        const backup = Buffer.concat(backupChunks);
        assert.equal(decodePersonality(backup).name, 'Renamed');
        assert.equal(decodePersonality(backup).engineWeight, 25);
        await page.locator('#personality-preset').selectOption('neutral');
        await page.locator('#personality-import').setInputFiles({ name:'personality.pbin', mimeType:'application/octet-stream', buffer:backup });
        await page.waitForFunction(() => document.querySelector('#personality-title').value === 'Renamed');
        assert.equal(await page.locator('#personality-rule-knight').inputValue(), '100');
        assert.equal(await page.locator('#personality-rule-engineWeight').inputValue(), '25');
        const learned = { ...createPersonality('Learned'), model:{ version:1, inputs:personalityContextInputs, hidden:4,
            weights:Array((personalityContextInputs + 2) * 4).fill(0) } };
        await page.locator('#personality-import').setInputFiles({ name:'learned.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(learned)) });
        await page.locator('#personality-rule-modelWeight').waitFor();
        assert.equal(await page.locator('#personality-preset').inputValue(), '');
        await page.locator('#personality-rule-modelWeight').evaluate(input => {
            input.value = '0';
            input.dispatchEvent(new Event('input', { bubbles:true }));
            input.dispatchEvent(new Event('change', { bubbles:true }));
        });
        await page.waitForFunction(() => document.querySelector('#saved-status').textContent === 'Saved in this browser');
        await page.reload();
        assert.equal(await page.locator('#personality-rule-modelWeight').inputValue(), '0');
        await testToggle.click();
        await setPersonalityDepth(page, 4);
        await page.reload();
        assert.equal(await page.locator('#personality-rule-depth').inputValue(), '4');
        const kingSlider = page.locator('#personality-rule-kingAttack');
        await kingSlider.evaluate(input => {
            input.dispatchEvent(new PointerEvent('pointerdown'));
            input.value = '3'; input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new PointerEvent('pointerup'));
        });
        assert.equal(await kingSlider.inputValue(), '0');
        await kingSlider.evaluate(input => { input.value = '3'; input.dispatchEvent(new Event('input')); });
        assert.equal(await kingSlider.inputValue(), '3');
        await kingSlider.evaluate(input => { input.value = '30'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); });
        await kingSlider.dblclick();
        assert.equal(await kingSlider.inputValue(), '0');
        const fen = await page.locator('#personality-fen').inputValue();
        await page.locator('#personality-fen').focus();
        const fenFocus = await page.locator('#personality-fen').evaluate(input => ({
            outline:getComputedStyle(input).outlineStyle, background:getComputedStyle(input).backgroundColor
        }));
        assert.deepEqual(fenFocus, { outline:'none', background:'rgb(240, 245, 246)' });
        await page.locator('#personality-fen').fill('not a fen');
        assert.equal(await page.locator('#personality-fen').getAttribute('aria-invalid'), 'true');
        assert.equal(await page.locator('#personality-fen').evaluate(input => getComputedStyle(input).backgroundColor), 'rgb(255, 241, 241)');
        await page.locator('#personality-fen').fill(fen);
        assert.equal(await page.locator('#personality-fen').getAttribute('aria-invalid'), null);
        const expandedWidth = await page.evaluate(() => ({ scroll:document.documentElement.scrollWidth, viewport:innerWidth }));
        assert.ok(expandedWidth.scroll <= expandedWidth.viewport + 1, JSON.stringify(expandedWidth));
        await page.setViewportSize({ width:256, height:800 });
        const toolbarBounds = await page.evaluate(() => {
            const card = document.querySelector('.personality-container').getBoundingClientRect();
            return ['personality-title', 'personality-preset', 'personality-add', 'personality-export'].map(id => {
                const rect = document.getElementById(id).getBoundingClientRect();
                return { id, left:rect.left, right:rect.right, cardLeft:card.left, cardRight:card.right };
            });
        });
        assert.ok(toolbarBounds.every(item => item.left >= item.cardLeft && item.right <= item.cardRight), JSON.stringify(toolbarBounds));
        const narrowControls = await page.evaluate(() => {
            const first = document.querySelector('#personality-rule-strength').getBoundingClientRect();
            const second = document.querySelector('#personality-rule-tolerance').getBoundingClientRect();
            const nav = document.querySelector('.personality-position .book-nav').getBoundingClientRect();
            const fen = document.querySelector('#personality-fen').getBoundingClientRect();
            const buttons = Array.from(document.querySelectorAll('.personality-position .book-nav button'), button => button.getBoundingClientRect().width);
            return { first:first.toJSON(), second:second.toJSON(), nav:nav.toJSON(), fen:fen.toJSON(), buttons,
                scroll:document.documentElement.scrollWidth, viewport:innerWidth };
        });
        assert.ok(narrowControls.second.top > narrowControls.first.bottom && narrowControls.scroll <= narrowControls.viewport + 1, JSON.stringify(narrowControls));
        assert.ok(Math.abs(narrowControls.fen.top - narrowControls.nav.bottom) < 1
            && narrowControls.buttons.every(width => width >= 40), JSON.stringify(narrowControls));
        const fallbackWidths = [];
        for(const [width, height] of [[375,800], [480,800], [481,800], [600,800], [768,800], [769,800], [800,800], [900,800],
            [959,800], [960,800], [1024,800], [1200,800], [960,399]]) {
            await page.setViewportSize({ width, height });
            const wide = width >= 960 && height >= 400;
            await page.waitForFunction(wide => Boolean(document.querySelector('.personality-workspace > #personality-rule-controls')) === wide, wide);
            const layout = await page.evaluate(() => {
                const container = document.querySelector('.personality-container'), rules = document.querySelector('#personality-rule-controls');
                const workspace = document.querySelector('.personality-workspace').getBoundingClientRect();
                const board = document.querySelector('#personality-board').getBoundingClientRect();
                const rails = [...document.querySelectorAll('.personality-rule-frame')].map(node => node.getBoundingClientRect().toJSON());
                return { width:container.getBoundingClientRect().width, border:getComputedStyle(container).borderWidth,
                    workspace:workspace.toJSON(), board:board.toJSON(), rails,
                    wide:rules.parentElement.id === 'personality-workspace', scroll:document.documentElement.scrollWidth };
            });
            assert.equal(layout.wide, wide);
            assert.ok(layout.scroll <= width + 1 && layout.workspace.left >= -1 && layout.workspace.right <= width + 1,
                JSON.stringify({ width, height, layout }));
            assert.ok(layout.board.left >= layout.workspace.left - 1 && layout.board.right <= layout.workspace.right + 1,
                JSON.stringify({ width, height, layout }));
            if(width <= 480) assert.equal(layout.border, '0px');
            else assert.notEqual(layout.border, '0px');
            if(wide) assert.ok(layout.rails[0].right <= layout.board.left + 1 && layout.rails[1].left >= layout.board.right - 1,
                JSON.stringify({ width, height, layout }));
            if(height === 800 && [600, 800, 900].includes(width)) fallbackWidths.push(layout.width);
        }
        assert.ok(fallbackWidths[0] > 400 && fallbackWidths[1] > fallbackWidths[0] && fallbackWidths[2] >= fallbackWidths[1],
            JSON.stringify(fallbackWidths));
        await page.setViewportSize({ width:960, height:800 });
        await page.waitForFunction(() => document.querySelector('.personality-workspace > #personality-rule-controls'));
        await page.locator('#personality-rule-checks').focus();
        await page.setViewportSize({ width:959, height:800 });
        await page.waitForFunction(() => document.querySelector('.personality-editor > #personality-rule-controls'));
        assert.equal(await page.locator('#personality-rule-checks').evaluate(node => document.activeElement === node), true);
        await page.setViewportSize({ width:960, height:800 });
        await page.waitForFunction(() => document.querySelector('.personality-workspace > #personality-rule-controls'));
        assert.equal(await page.locator('#personality-rule-checks').evaluate(node => document.activeElement === node), true);
        for(const width of [768, 900]) {
            await page.setViewportSize({ width, height:900 });
            const layout = await page.evaluate(() => {
                const board = document.querySelector('#personality-board').getBoundingClientRect();
                const fen = document.querySelector('#personality-fen').getBoundingClientRect();
                const moves = document.querySelector('.personality-studio .book-side').getBoundingClientRect();
                const nav = document.querySelector('.personality-position .book-nav').getBoundingClientRect();
                const status = document.querySelector('#personality-analysis-status').getBoundingClientRect();
                const header = document.querySelector('.personality-move-header').getBoundingClientRect();
                return { board:board.toJSON(), fen:fen.toJSON(), moves:moves.toJSON(), nav:nav.toJSON(), status:status.toJSON(), header:header.toJSON(),
                    scroll:document.documentElement.scrollWidth, viewport:innerWidth };
            });
            assert.ok(Math.abs(layout.fen.top - layout.nav.bottom) < 1 && Math.abs(layout.status.top - layout.fen.bottom - 6) < 1
                && Math.abs(layout.board.right - layout.fen.right) < 1
                && Math.abs(layout.fen.width - layout.nav.width - (width > 768 ? 16 : 0)) < 1 && layout.moves.top >= layout.fen.bottom
                && Math.abs(layout.nav.top - layout.board.bottom - 10) < 1
                && layout.status.top >= layout.fen.bottom && layout.header.top - layout.status.bottom >= 8
                && layout.scroll <= layout.viewport + 1, JSON.stringify(layout));
        }
        await page.setViewportSize({ width:1400, height:900 });
        await checkDefaultMarkers();
        const desktopLayout = await page.evaluate(() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect();
            const studio = rect('.personality-studio'), board = rect('#personality-board');
            const squares = rect('#personality-board cg-board');
            const fen = rect('#personality-fen'), moves = rect('.personality-studio .book-side'), footer = rect('.personality-export');
            const region = rect('.personality-studio .book-moves-region');
            const regionStyle = getComputedStyle(document.querySelector('.personality-studio .book-moves-region'));
            const nav = rect('.personality-studio .book-nav');
            const fenStyle = getComputedStyle(document.querySelector('#personality-fen'));
            const boardRadius = getComputedStyle(document.querySelector('.personality-studio .book-board-surface')).borderBottomLeftRadius;
            const squaresRadius = getComputedStyle(document.querySelector('#personality-board cg-board')).borderBottomLeftRadius;
            const buttons = Array.from(document.querySelectorAll('.personality-position .book-nav button'), button => {
                const bounds = button.getBoundingClientRect(), style = getComputedStyle(button);
                return { left:bounds.left, right:bounds.right, topLeft:style.borderTopLeftRadius,
                    topRight:style.borderTopRightRadius, bottomLeft:style.borderBottomLeftRadius, bottomRight:style.borderBottomRightRadius };
            });
            const first = rect('#personality-rule-strength'), second = rect('#personality-rule-tolerance');
            const wingCorners = Array.from(document.querySelectorAll('.personality-rule-frame, .personality-rule-wing'), element => {
                const style = getComputedStyle(element);
                return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
            });
            return { studio:studio.toJSON(), board:board.toJSON(), squares:squares.toJSON(), fen:fen.toJSON(), moves:moves.toJSON(),
                region:region.toJSON(), nav:nav.toJSON(), boardRadius, squaresRadius, buttons,
                fenTopLeft:fenStyle.borderTopLeftRadius, fenTopRight:fenStyle.borderTopRightRadius,
                fenBottomLeft:fenStyle.borderBottomLeftRadius, fenBottomRight:fenStyle.borderBottomRightRadius,
                fenBorder:[fenStyle.borderTopWidth, fenStyle.borderRightWidth, fenStyle.borderBottomWidth, fenStyle.borderLeftWidth],
                fenBorderStyle:fenStyle.borderStyle, regionPadding:[regionStyle.paddingTop, regionStyle.paddingLeft, regionStyle.paddingRight],
                footer:footer.toJSON(), first:first.toJSON(), second:second.toJSON(), wingCorners };
        });
        assert.deepEqual(desktopLayout.wingCorners, [
            ['5px', '0px', '0px', '5px'], ['5px', '0px', '0px', '5px'],
            ['0px', '5px', '5px', '0px'], ['0px', '5px', '0px', '0px']
        ]);
        const basicHeadings = await page.locator('.personality-rule-wing-basic').evaluate(wing => {
            wing.scrollTop = 0;
            const bounds = wing.getBoundingClientRect();
            return Array.from(wing.querySelectorAll('h3'), heading => {
                const rect = heading.getBoundingClientRect();
                return { top:rect.top - bounds.top, bottom:rect.bottom - bounds.top, height:rect.height };
            });
        });
        assert.ok(basicHeadings.length > 1 && Math.abs(basicHeadings[0].top) < 1
            && basicHeadings.slice(1).every((heading, index, remaining) =>
                Math.abs(heading.height - 40) < 1 && (index === 0 || (heading.top - remaining[index - 1].bottom <= 0.1
                    && heading.top - remaining[index - 1].bottom >= -1.1))),
        JSON.stringify(basicHeadings));
        const basicWing = page.locator('.personality-rule-wing-basic');
        await basicWing.scrollIntoViewIfNeeded();
        const tinyGaps = await basicWing.evaluate(wing => {
            const headings = [...wing.querySelectorAll('h3')], gaps = [], bounds = wing.getBoundingClientRect();
            let checked = 0;
            for(let offset = 0; offset <= wing.scrollHeight - wing.clientHeight; offset += 1) {
                wing.scrollTop = offset;
                for(let index = 1; index < headings.length; index++) {
                    const previous = headings[index - 1].getBoundingClientRect(), current = headings[index].getBoundingClientRect();
                    const gap = current.top - previous.bottom;
                    if(gap > 0.1 && gap <= 1.1 && current.top > Math.max(0, bounds.top) && current.top < Math.min(innerHeight, bounds.bottom)) {
                        const hit = document.elementFromPoint(current.left + 20, previous.bottom + gap / 2);
                        if(hit?.closest('header')) continue;
                        checked++;
                        if(hit !== headings[index] && !headings[index].contains(hit)) gaps.push({ offset, gap, hit:hit?.tagName });
                    }
                }
            }
            wing.scrollTop = 0;
            return { checked, gaps:gaps.slice(0, 5) };
        });
        assert.ok(tinyGaps.checked > 0 && !tinyGaps.gaps.length, JSON.stringify(tinyGaps));
        for(const [name, keyboard] of [['King', false], ['Choices', true], ['Pieces', false]]) {
            const jump = basicWing.getByRole('button', { name, exact:true });
            await basicWing.evaluate(wing => wing.scrollTop = 0);
            if(keyboard) {
                await jump.focus();
                await basicWing.evaluate(wing => wing.scrollTop = 0);
            }
            const expected = await jump.evaluate(button => {
                const wing = button.closest('.personality-rule-wing');
                const grid = button.closest('.personality-rule-group').querySelector('.personality-rule-grid');
                return Math.min(wing.scrollHeight - wing.clientHeight,
                    wing.scrollTop + grid.getBoundingClientRect().top - wing.getBoundingClientRect().top - button.parentElement.offsetHeight);
            });
            const pageTop = await page.evaluate(() => window.scrollY);
            if(keyboard) await jump.press('Enter');
            else await jump.click();
            const position = await jump.evaluate(button => {
                const wing = button.closest('.personality-rule-wing');
                const grid = button.closest('.personality-rule-group').querySelector('.personality-rule-grid');
                const bounds = wing.getBoundingClientRect(), control = grid.querySelector('input').getBoundingClientRect();
                return { top:grid.getBoundingClientRect().top - bounds.top, heading:button.parentElement.offsetHeight,
                    controlVisible:control.top >= bounds.top && control.bottom <= bounds.bottom,
                    scroll:wing.scrollTop, pageTop:window.scrollY };
            });
            assert.ok(position.scroll > 0 && Math.abs(position.scroll - expected) < 2 && position.controlVisible
                && Math.abs(position.pageTop - pageTop) < 1, JSON.stringify({ name, position }));
        }
        await page.setViewportSize({ width:375, height:800 });
        assert.equal(await basicWing.getByRole('button', { name:'King', exact:true }).isDisabled(), true);
        await page.setViewportSize({ width:1400, height:900 });
        assert.equal(await basicWing.getByRole('button', { name:'King', exact:true }).isEnabled(), true);
        await basicWing.evaluate(wing => wing.scrollTop = 0);
        await page.waitForFunction(() => document.querySelector('.personality-rule-wing-basic').parentElement.classList.contains('has-more'));
        const initialFade = await basicWing.evaluate(wing => parseFloat(getComputedStyle(wing.parentElement, '::after').bottom));
        assert.ok(Math.abs(initialFade - ((basicHeadings.length - 2) * 39 + 40)) < 1);
        await basicWing.evaluate(wing => wing.scrollTop = (wing.scrollHeight - wing.clientHeight) / 2);
        await page.waitForFunction(initial => parseFloat(getComputedStyle(document.querySelector('.personality-rule-wing-basic').parentElement, '::after').bottom) < initial, initialFade);
        const middleFade = await basicWing.evaluate(wing => parseFloat(getComputedStyle(wing.parentElement, '::after').bottom));
        assert.ok(middleFade > 0 && middleFade < initialFade);
        await basicWing.evaluate(wing => wing.scrollTop = wing.scrollHeight);
        await page.waitForFunction(() => !document.querySelector('.personality-rule-wing-basic').parentElement.classList.contains('has-more'));
        const footerRow = await page.evaluate(() => {
            const summary = document.querySelector('#personality-summary').getBoundingClientRect();
            const input = document.querySelector('#personality-title').getBoundingClientRect();
            return { summary:summary.toJSON(), input:input.toJSON() };
        });
        assert.ok(footerRow.input.top >= footerRow.summary.bottom, JSON.stringify(footerRow));
        assert.equal(await page.locator('#personality-title').getAttribute('title'), 'Name of the personality exported as a PBIN file.');
        assert.equal(await page.locator('.personality-export-toolbar .tool-field').count(), 0);
        assert.deepEqual(await page.locator('#personality-title').evaluate(input => ({
            color:getComputedStyle(input).color, border:getComputedStyle(input).borderTopColor
        })), { color:'rgb(33, 58, 67)', border:'rgb(141, 167, 173)' });
        await page.locator('#personality-title').focus();
        assert.deepEqual(await page.locator('#personality-title').evaluate(input => ({
            outline:getComputedStyle(input).outlineStyle, background:getComputedStyle(input).backgroundColor
        })), { outline:'none', background:'rgb(240, 245, 246)' });
        const tooltipFonts = await page.evaluate(() => ['#personality-binprop-controls-help', '#personality-rule-checks-help'].map(selector => {
            const style = getComputedStyle(document.querySelector(selector));
            return [style.fontFamily, style.fontStretch, style.fontSize, style.fontWeight];
        }));
        assert.deepEqual(tooltipFonts[0], tooltipFonts[1]);
        const phaseSection = await page.locator('.personality-rule-wing-advanced').evaluate(wing => {
            const frame = wing.parentElement;
            const phase = frame.querySelector('.personality-rule-group-phases');
            wing.scrollTop = 0;
            const before = phase.getBoundingClientRect();
            wing.scrollTop = wing.scrollHeight;
            const scrolled = wing.scrollTop;
            const after = phase.getBoundingClientRect();
            const bounds = frame.getBoundingClientRect();
            const controls = Array.from(phase.querySelectorAll('input'), input => input.getBoundingClientRect());
            const shadow = getComputedStyle(frame, '::before').zIndex;
            wing.scrollTop = 0;
            return { scrolled, topShift:after.top - before.top, bottomGap:bounds.bottom - after.bottom,
                controlsVisible:controls.length === 3 && controls.every(rect => rect.top >= bounds.top && rect.bottom <= bounds.bottom), shadow };
        });
        assert.ok(phaseSection.scrolled > 0 && Math.abs(phaseSection.topShift) < 1 && Math.abs(phaseSection.bottomGap - 1) < 1
            && phaseSection.controlsVisible && Number(phaseSection.shadow) > 2, JSON.stringify(phaseSection));
        const advancedWing = page.locator('.personality-rule-wing-advanced');
        await advancedWing.evaluate(wing => wing.scrollTop = 0);
        await page.waitForFunction(() => document.querySelector('.personality-rule-wing-advanced').parentElement.classList.contains('has-more'));
        const fade = await advancedWing.evaluate(wing => {
            const style = getComputedStyle(wing.parentElement, '::after');
            return { display:style.display, row:style.gridRowStart, height:style.height, background:style.backgroundImage };
        });
        assert.ok(fade.display !== 'none' && fade.row === '1' && fade.height === '48px'
            && fade.background.includes('linear-gradient'), JSON.stringify(fade));
        await advancedWing.evaluate(wing => wing.scrollTop = wing.scrollHeight);
        await page.waitForFunction(() => !document.querySelector('.personality-rule-wing-advanced').parentElement.classList.contains('has-more'));
        assert.ok(Math.abs(desktopLayout.board.width - desktopLayout.studio.width - 16) < 1, JSON.stringify(desktopLayout));
        assert.ok(Math.abs(desktopLayout.fen.width - desktopLayout.nav.width - 16) < 1
            && Math.abs(desktopLayout.nav.top - desktopLayout.board.bottom - 10) < 1, JSON.stringify(desktopLayout));
        assert.equal(await page.locator('.personality-studio .book-path').count(), 0);
        assert.ok(Math.abs(desktopLayout.moves.left - desktopLayout.board.left - 8) < 1
            && Math.abs(desktopLayout.board.right - desktopLayout.moves.right - 8) < 1
            && desktopLayout.moves.top >= desktopLayout.fen.bottom
            && Math.abs(desktopLayout.nav.left - desktopLayout.board.left - 8) < 1
            && Math.abs(desktopLayout.nav.left - desktopLayout.fen.left - 8) < 1
            && Math.abs(desktopLayout.fen.top - desktopLayout.nav.bottom) < 1
            && Math.abs(desktopLayout.moves.top - desktopLayout.fen.bottom - 6) < 1
            && Math.abs(desktopLayout.squares.right - desktopLayout.nav.right - 8) < 1
            && Math.abs(desktopLayout.nav.top - desktopLayout.squares.bottom - 10) < 1
            && Math.abs(desktopLayout.fen.right - desktopLayout.nav.right - 8) < 1
            && desktopLayout.boardRadius === '0px' && desktopLayout.squaresRadius === '0px'
            && desktopLayout.fenTopLeft === '0px' && desktopLayout.fenTopRight === '0px'
            && desktopLayout.fenBottomLeft === '0px' && desktopLayout.fenBottomRight === '0px'
            && desktopLayout.fenBorder.join(',') === '0px,0px,0px,0px' && desktopLayout.fenBorderStyle === 'none'
            && desktopLayout.regionPadding.every(value => parseFloat(value) === 0)
            && desktopLayout.buttons.every((button, index) => button.bottomLeft === (index === 0 ? '5px' : '0px') && button.bottomRight === (index === 3 ? '5px' : '0px')
                && (index === 0 || Math.abs(desktopLayout.buttons[index - 1].right - button.left - 2) < 1)
                && (index === 0 || button.topLeft === '0px') && (index === 3 || button.topRight === '0px')), JSON.stringify(desktopLayout));
        assert.ok(desktopLayout.footer.top >= desktopLayout.moves.bottom, JSON.stringify(desktopLayout));
        assert.ok(desktopLayout.second.top > desktopLayout.first.bottom, JSON.stringify(desktopLayout));
        const personalityNav = await page.locator('#personality-flip').evaluate(element => {
            const style = getComputedStyle(element), icon = getComputedStyle(element.querySelector('i'));
            return { minHeight:style.minHeight, fontSize:style.fontSize, padding:style.padding, iconSize:icon.fontSize,
                border:style.borderBottomWidth, borderColor:style.borderColor };
        });
        assert.equal(personalityNav.border, '4px');
        assert.equal(personalityNav.borderColor, 'rgb(141, 167, 173)');
        await page.locator('#personality-flip').scrollIntoViewIfNeeded();
        const flipBounds = await page.locator('#personality-flip').boundingBox();
        await page.mouse.move(flipBounds.x + flipBounds.width / 2, flipBounds.y + flipBounds.height / 2);
        await page.mouse.down();
        const pressedNav = await page.locator('#personality-flip').evaluate(element => {
            const style = getComputedStyle(element);
            return { border:style.borderBottomWidth, borderColor:style.borderColor, transform:style.transform, margin:style.marginBottom };
        });
        assert.deepEqual(pressedNav, { border:'4px', borderColor:'rgb(141, 167, 173)', transform:'none', margin:'0px' });
        await page.waitForFunction(() => getComputedStyle(document.querySelector('#personality-flip i')).transform === 'matrix(1, 0, 0, 1, 0, 2)');
        await page.mouse.up();
        const openingPage = await context.newPage();
        await openingPage.route('https://**', route => route.abort());
        await openingPage.goto(`${url}/tools/booksmith/`);
        const openingNav = await openingPage.locator('#nav-flip').evaluate(element => {
            const style = getComputedStyle(element), icon = getComputedStyle(element.querySelector('i'));
            return { minHeight:style.minHeight, fontSize:style.fontSize, padding:style.padding, iconSize:icon.fontSize,
                border:style.borderBottomWidth, borderColor:style.borderColor };
        });
        await openingPage.close();
        assert.equal(personalityNav.minHeight, '36px');
        assert.equal(personalityNav.fontSize, '14px');
        assert.equal(personalityNav.iconSize, '18px');
        assert.equal(personalityNav.padding, openingNav.padding);
        assert.equal(openingNav.borderColor, 'rgb(33, 58, 67)');
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality import errors remain visible in the studio', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-panel:not([inert])').waitFor();
        await page.locator('#personality-import').setInputFiles({
            name:'invalid.pbin', mimeType:'application/octet-stream', buffer:Buffer.from('invalid')
        });
        const notice = page.locator('#personality-error');
        await notice.waitFor({ state:'visible' });
        assert.match(await notice.innerText(), /Invalid PBIN/);
        assert.equal(await notice.getAttribute('role'), 'alert');
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const layout = await notice.evaluate(node => {
                const card = node.closest('.personality-container').getBoundingClientRect();
                const editor = node.parentElement.querySelector('.personality-studio').getBoundingClientRect();
                const notice = node.getBoundingClientRect();
                const settings = node.parentElement.querySelector('.personality-export').getBoundingClientRect();
                return { card:card.toJSON(), editor:editor.toJSON(), notice:notice.toJSON(), settings:settings.toJSON(),
                    overflow:node.scrollWidth > node.clientWidth };
            });
            assert.ok(!layout.overflow && layout.notice.left >= layout.card.left && layout.notice.right <= layout.card.right
                && layout.notice.top >= layout.editor.bottom && layout.notice.bottom <= layout.settings.top, JSON.stringify({ width, layout }));
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality position restores from older or invalid saved lines', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const chess = new Chess();
        chess.move('e4');
        const fen = chess.fen();
        for(const line of [undefined, { start:startFen, moves:['d4'], future:[] },
            { start:startFen, moves:['e4'], future:['e5', 'not-a-move'] }]) {
            const page = await browser.newPage();
            try {
                await page.addInitScript(settings => {
                    localStorage.setItem('booksmith-personality-ui', JSON.stringify(settings));
                }, { fen, line });
                await page.route('https://**', route => route.abort());
                await page.goto(`${url}/tools/booksmith/personality/`);
                await page.waitForFunction(expected => document.querySelector('#personality-fen').value === expected, fen);
                assert.equal(await page.locator('#personality-back').isDisabled(), true);
                if(line) {
                    assert.match(await page.locator('#personality-restore-warning').innerText(), /saved move line was invalid/);
                    assert.equal(await page.locator('#personality-fen').inputValue(), fen);
                }
            } finally { await page.close(); }
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('personality suggestion arrows match the positive slider color', { timeout:30000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        await setPersonalityDepth(page, 3);
        await page.locator('#personality-play:not([disabled])').waitFor();
        const colors = async () => page.evaluate(() => {
            const probe = document.createElement('span');
            probe.style.color = document.querySelector('#personality-rule-strength').style.getPropertyValue('--range-tone');
            return { slider:probe.style.color, arrows:[...document.querySelectorAll('#personality-board .book-arrows polygon')]
                .map(arrow => getComputedStyle(arrow).fill) };
        });
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            for(let flip = 0; flip < 2; flip++) {
                const result = await colors();
                assert.equal(result.arrows.length, 3);
                assert.ok(result.arrows.every(color => color === result.slider), JSON.stringify(result));
                await page.locator('#personality-flip').click();
            }
        }
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('WASM analysis and batch play run through the real browser worker and stop cleanly', { timeout:120000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.context().addCookies([{ name:'klaro', value:encodeURIComponent(JSON.stringify({ adsense:false })), url }]);
        await page.addInitScript(() => {
            const NativeWorker = window.Worker;
            window.testBatchPositions = 0;
            window.Worker = class extends NativeWorker {
                postMessage(data, ...rest) {
                    if(data?.type === 'batch' && window.testBatchCap)
                        data = { ...data, options:{ ...data.options, maxPlies:window.testBatchCap } };
                    return super.postMessage(data, ...rest);
                }
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', event => {
                        if(event.data?.type === 'progress' && event.data.fen && event.data.lane === 0)
                            window.testBatchPositions++;
                    });
                }
            };
        });
        await page.route('https://**', route => route.abort());
        await page.goto(`${url}/tools/booksmith/personality/`);
        await page.locator('#personality-preset').selectOption('knight');
        await page.locator('.personality-test-toggle').click();
        await setPersonalityDepth(page, 3);
        await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        assert.ok(await page.locator('#personality-moves .personality-candidate').count() >= 3);
        const checkSuggestionArrows = async () => {
            const arrows = await page.evaluate(async () => {
                const { Chess } = await import('/app/assets/engines/libraries/chessjs/chess.js');
                const chess = new Chess(document.querySelector('#personality-fen').value);
                const flipped = document.querySelector('#personality-board .cg-wrap').classList.contains('orientation-black');
                const squares = square => {
                    const file = square.charCodeAt(0) - 97, rank = Number(square[1]) - 1;
                    return flipped ? [(7.5 - file) * 100, (rank + 0.5) * 100] : [(file + 0.5) * 100, (7.5 - rank) * 100];
                };
                const moves = [...document.querySelectorAll('#personality-moves .book-move-san')].slice(0, 3).map(button => {
                    const move = chess.move(button.textContent); chess.undo();
                    return { from:squares(move.from), to:squares(move.to) };
                });
                const polygons = [...document.querySelectorAll('#personality-board .book-arrows polygon')].reverse().map(arrow => {
                    const first = arrow.points.getItem(0), tip = arrow.points.getItem(3), last = arrow.points.getItem(6);
                    return { start:[(first.x + last.x) / 2, (first.y + last.y) / 2], tip:[tip.x, tip.y],
                        width:Math.hypot(first.x - last.x, first.y - last.y), opacity:Number(getComputedStyle(arrow).opacity) };
                });
                return { moves, polygons, flipped };
            });
            assert.equal(arrows.polygons.length, Math.min(3, arrows.moves.length), JSON.stringify(arrows));
            for(const [index, move] of arrows.moves.entries()) {
                const arrow = arrows.polygons[index], distance = Math.hypot(move.to[0] - move.from[0], move.to[1] - move.from[1]);
                const start = move.from.map((value, axis) => value + 30 * (move.to[axis] - value) / distance);
                assert.ok(Math.abs(arrow.width - [30, 22.5, 16.5][index]) < 0.01
                    && Math.abs(arrow.opacity - [0.75, 0.55, 0.4][index]) < 0.01
                    && arrow.tip.every((value, axis) => Math.abs(value - move.to[axis]) < 0.01)
                    && arrow.start.every((value, axis) => Math.abs(value - start[axis]) < 0.01), JSON.stringify({ arrows, index }));
            }
            return arrows.flipped;
        };
        assert.equal(await checkSuggestionArrows(), false);
        assert.equal(await page.locator('#personality-board .book-arrows polygon').count(), 3);
        await page.locator('#personality-rule-knight').evaluate(input => {
            input.value = '-100'; input.dispatchEvent(new Event('input'));
        });
        await checkSuggestionArrows();
        await page.locator('#personality-flip').click();
        assert.equal(await checkSuggestionArrows(), true);
        await page.locator('#personality-flip').click();
        await page.locator('#personality-rule-knight').evaluate(input => {
            input.value = '100'; input.dispatchEvent(new Event('input'));
        });
        await checkSuggestionArrows();
        assert.ok(await page.locator('#personality-moves .personality-candidate').first().evaluate(row =>
            Math.abs(row.querySelector('.book-move-san').getBoundingClientRect().left - row.getBoundingClientRect().left - 10) < 1));
        assert.deepEqual(await page.locator('.personality-move-header span').allTextContents(), ['Move', 'Eval (cp)', 'Style']);
        const displayedValues = await page.locator('#personality-moves .personality-candidate small').allTextContents();
        assert.ok(displayedValues.every(value => !/\b(cp|style)\b/i.test(value)), JSON.stringify(displayedValues));
        assert.equal(await page.locator('#personality-analysis-status').innerText(), 'Depth 3 (White to move)');
        await setPersonalityDepth(page, 2);
        await page.waitForFunction(() => document.querySelector('#personality-analysis-status').textContent === 'Depth 2 (White to move)');
        await setPersonalityDepth(page, 3);
        await page.waitForFunction(() => document.querySelector('#personality-analysis-status').textContent === 'Depth 3 (White to move)');
        await page.locator('.personality-test-toggle').click();
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            await checkSuggestionArrows();
            const board = page.locator('#personality-board');
            await board.evaluate(element => element.scrollIntoView({ block:'center', behavior:'instant' }));
            await page.waitForFunction(() => {
                const board = document.querySelector('#personality-board').getBoundingClientRect();
                const squares = document.querySelector('#personality-board cg-board').getBoundingClientRect();
                return Math.abs(board.right - squares.right) < 1 && Math.abs(board.bottom - squares.bottom) < 1;
            });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const box = await board.boundingBox();
            const hit = await page.evaluate(({ x, y }) => {
                const element = document.elementFromPoint(x, y);
                return { tag:element?.tagName, classes:element?.className, board:!!element?.closest('#personality-board') };
            }, { x:box.x + box.width * 4.5 / 8, y:box.y + box.height * 6.5 / 8 });
            assert.ok(hit.board, JSON.stringify({ width, box, hit }));
            await page.mouse.click(box.x + box.width * 4.5 / 8, box.y + box.height * 6.5 / 8);
            await page.locator('#personality-board square.selected').waitFor();
            await page.mouse.click(box.x + box.width * 4.5 / 8, box.y + box.height * 4.5 / 8);
            await page.waitForFunction(() => document.querySelector('#personality-fen').value.includes('4P3/8/PPPP1PPP'));
            await page.locator('#personality-start').evaluate(element => element.scrollIntoView({ block:'center', behavior:'instant' }));
            await page.locator('#personality-start').click();
            await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        }
        await page.locator('#personality-moves .personality-candidate').evaluateAll(rows => {
            const scores = ['-9', '-1000', 'M12'];
            const styles = ['+1.0', '-100.0', '+29.5'];
            rows.forEach((row, index) => {
                const values = row.querySelectorAll('small');
                values[0].textContent = scores[index % scores.length];
                values[1].textContent = styles[index % styles.length];
            });
        });
        for(const width of [1280, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const columns = await page.locator('#personality-moves .personality-candidate').evaluateAll(rows => rows.filter(row => !row.hidden).map(row => {
                const values = row.querySelectorAll('small');
                const rect = row.getBoundingClientRect();
                const move = row.querySelector('.book-move-san').getBoundingClientRect();
                const text = document.createRange();
                text.selectNodeContents(values[1]);
                return { scoreCenter:(values[0].getBoundingClientRect().left + values[0].getBoundingClientRect().right) / 2,
                    rowCenter:(rect.left + rect.right) / 2, styleRight:text.getBoundingClientRect().right,
                    right:values[1].getBoundingClientRect().right, rowRight:rect.right, moveLeft:move.left - rect.left };
            }));
            assert.ok(columns.every(row => Math.abs(row.scoreCenter - row.rowCenter) < 1
                && Math.abs(row.moveLeft - 10) < 1 && Math.abs(row.styleRight - columns[0].styleRight) < 1
                && row.right <= row.rowRight + 1), JSON.stringify({ width, columns }));
        }
        await page.setViewportSize({ width:375, height:800 });
        const mobileMoves = await page.evaluate(() => {
            const fen = document.querySelector('#personality-fen').getBoundingClientRect();
            const board = document.querySelector('#personality-board').getBoundingClientRect();
            const moves = document.querySelector('#personality-moves').getBoundingClientRect();
            const side = document.querySelector('.personality-studio .book-side').getBoundingClientRect();
            const nav = document.querySelector('.personality-position .book-nav').getBoundingClientRect();
            const editor = document.querySelector('.personality-editor').getBoundingClientRect();
            return { fen:fen.toJSON(), board:board.toJSON(), moves:moves.toJSON(), side:side.toJSON(), nav:nav.toJSON(), editor:editor.toJSON(),
                scroll:document.documentElement.scrollWidth, viewport:innerWidth };
        });
        assert.ok(mobileMoves.moves.height > 0 && Math.abs(mobileMoves.fen.top - mobileMoves.nav.bottom) < 1
            && mobileMoves.side.top >= mobileMoves.fen.bottom && mobileMoves.editor.top >= mobileMoves.side.bottom
            && mobileMoves.scroll <= mobileMoves.viewport + 1, JSON.stringify(mobileMoves));
        const beforeMove = await page.locator('#personality-fen').inputValue();
        await page.locator('#personality-moves .book-move-san').first().click();
        assert.notEqual(await page.locator('#personality-fen').inputValue(), beforeMove);
        await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        assert.equal(await page.locator('#personality-analysis-status').innerText(), 'Depth 3 (Black to move)');
        await page.locator('#personality-play').click();
        const secondMoveFen = await page.locator('#personality-fen').inputValue();
        await page.reload();
        await page.waitForFunction(fen => document.querySelector('#personality-fen').value === fen, secondMoveFen);
        await page.locator('#personality-back:not([disabled])').click();
        const firstMoveFen = await page.locator('#personality-fen').inputValue();
        assert.notEqual(firstMoveFen, secondMoveFen);
        await page.reload();
        await page.waitForFunction(fen => document.querySelector('#personality-fen').value === fen, firstMoveFen);
        await page.locator('#personality-play:not([disabled])').waitFor();
        await page.locator('#personality-play').click();
        assert.equal(await page.locator('#personality-fen').inputValue(), secondMoveFen);
        await page.locator('#personality-fen').fill('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 25');
        await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        await page.locator('#personality-play').click();
        const customFen = await page.locator('#personality-fen').inputValue();
        await page.reload();
        await page.waitForFunction(fen => document.querySelector('#personality-fen').value === fen, customFen);
        await page.locator('#personality-back').click();
        assert.equal(await page.locator('#personality-fen').inputValue(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 25');
        await page.locator('#personality-fen').fill('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
        assert.equal(await page.locator('#personality-analysis-status').innerText(), 'Checkmate');
        assert.equal(await page.locator('#personality-board .book-arrows polygon').count(), 0);
        await page.locator('#personality-fen').fill('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
        assert.equal(await page.locator('#personality-analysis-status').innerText(), 'Draw');
        const forcedFen = '7k/8/5K1Q/8/8/8/8/8 b - - 0 1';
        assert.equal(new Chess(forcedFen).moves().length, 1);
        await page.locator('#personality-fen').fill(forcedFen);
        await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        assert.equal(await page.locator('#personality-board .book-arrows polygon').count(), 1);
        await checkSuggestionArrows();
        await page.locator('#personality-start').click();
        await page.locator('#personality-play:not([disabled])').waitFor({ timeout:60000 });
        await page.setViewportSize({ width:1280, height:720 });
        const batch = await page.evaluate(async () => {
            const { playPersonalityBatch } = await import('/tools/booksmith/personalityGames.js');
            const { PersonalityEngine } = await import('/app/assets/js/personality/engine.js');
            const { createPersonality } = await import('/app/assets/js/personality/personality.js');
            return playPersonalityBatch(createPersonality('Knight', { knight:100, pawn:-100 }), {
                games:2, depth:3, lanes:2, maxPlies:6, Engine:PersonalityEngine
            });

        });
        assert.equal(batch.games.length, 2);
        assert.ok(batch.changed > 0);
        const paired = await page.evaluate(async () => {
            const { createPersonality } = await import('/app/assets/js/personality/personality.js');
            const worker = new Worker('/tools/booksmith/personalityWorker.js', { type:'module' });
            return new Promise((resolve, reject) => {
                worker.onerror = event => { worker.terminate(); reject(new Error(event.message)); };
                worker.onmessage = ({ data }) => {
                    if(data.type === 'progress') return;
                    worker.terminate();
                    if(data.type !== 'done') reject(new Error(data.message || data.type));
                    else resolve(data.result);
                };
                worker.postMessage({ type:'batch', profile:createPersonality('B', { knight:100 }),
                    options:{ games:2, depth:2, lanes:1, maxPlies:4, baselineProfile:createPersonality('A', { pawn:100 }) } });
            });
        });
        assert.equal(paired.comparison.choices, paired.choices);
        assert.ok(paired.comparison.choices > 0);
        await page.locator('.personality-test-toggle').click();
        // Enough games that the batch is still running when Stop is checked.
        await page.locator('#personality-batch-games').fill('10');
        const ghost = page.locator('#personality-batch-placeholder');
        const ghostHeights = {};
        assert.equal(await ghost.isHidden(), true);
        await page.locator('#personality-board .book-arrows polygon').first().waitFor({ state:'attached', timeout:60000 });
        const runBox = await page.locator('#personality-batch-run').boundingBox();
        await page.locator('#personality-batch-run').click();
        await page.locator('#personality-stop:not([disabled])').waitFor();
        assert.equal(await ghost.isVisible(), true);
        assert.equal(await ghost.locator('tr.personality-feature-row').count(), 5);
        for(const width of [1280, 700, 600, 500, 481, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            ghostHeights[width] = await ghost.evaluate(node => node.getBoundingClientRect().bottom
                - node.querySelector('.personality-report-grid').getBoundingClientRect().top);
        }
        await page.setViewportSize({ width:1280, height:720 });
        assert.equal(await page.locator('#personality-board .book-arrows').locator('polygon').count(), 0);
        await page.waitForFunction(() => window.testBatchPositions > 0, null, { timeout:20000 });
        assert.equal(await page.locator('#personality-board .book-arrows').locator('polygon').count(), 0);
        for(const width of [256, 375]) {
            await page.setViewportSize({ width, height:800 });
            assert.equal(await page.locator('.personality-test-toggle').evaluate(toggle => {
                const heading = toggle.querySelector('h2').getBoundingClientRect();
                const progress = toggle.querySelector('#personality-progress').getBoundingClientRect();
                const arrow = toggle.querySelector('.personality-test-chevron').getBoundingClientRect();
                return progress.left >= heading.right && progress.right <= arrow.left && progress.top < heading.bottom && progress.bottom > heading.top;
            }), true);
        }
        await page.setViewportSize({ width:1280, height:720 });
        assert.equal(await ghost.evaluate(node => node.classList.contains('is-loading')), true);
        assert.equal(await page.locator('#personality-progress').evaluate(node => {
            const heading = document.querySelector('#personality-test-heading').getBoundingClientRect(), progress = node.getBoundingClientRect();
            return node.parentElement.matches('.personality-test-toggle') && progress.top < heading.bottom && progress.bottom > heading.top
                && /^\(Playing \d+\/\d+\)$/.test(node.textContent);
        }), true);
        await page.emulateMedia({ reducedMotion:'reduce' });
        assert.equal(await ghost.evaluate(node => getComputedStyle(node, '::after').animationName), 'none');
        await page.emulateMedia({ reducedMotion:'no-preference' });
        await page.locator('.personality-test-toggle').click();
        assert.equal(await page.locator('#personality-stop').isVisible(), false);
        await page.locator('.personality-test-toggle').click();
        assert.equal(await page.locator('#personality-stop').isEnabled(), true);
        const stopBox = await page.locator('#personality-stop').boundingBox();
        assert.equal(await page.locator('#personality-batch-run').isHidden(), true);
        assert.deepEqual([stopBox.width, stopBox.height], [runBox.width, runBox.height]);
        await page.locator('#personality-stop').click();
        await page.locator('#personality-stop').waitFor({ state:'hidden', timeout:20000 });
        assert.equal(await page.locator('#personality-progress').innerText(), '(Stopped)');
        assert.ok(await page.locator('#personality-board .book-arrows').locator('polygon').count() > 0);
        assert.equal(await ghost.isHidden(), true);
        assert.equal(await page.locator('#personality-batch-output').evaluate(node => node.getBoundingClientRect().height), 0);
        assert.equal(await ghost.evaluate(node => node.classList.contains('is-loading')), false);
        await setPersonalityDepth(page, 2);
        await page.evaluate(() => window.testBatchCap = 24);
        await page.locator('#personality-batch-games').fill('2');
        await page.locator('#personality-batch-run').click();
        await page.locator('#personality-results-actions:not([hidden])').waitFor({ timeout:60000 });
        assert.equal(await ghost.isHidden(), true);
        assert.equal(await page.locator('#personality-progress').innerText(), '(Test complete)');
        assert.deepEqual(await page.locator('#personality-report .personality-stat-label').evaluateAll(nodes =>
            nodes.map(node => node.firstChild.textContent)), ['Changed', 'Loss', 'Unfinished', 'Win %', 'Style fit']);
        await page.locator('#personality-board .book-arrows polygon').first().waitFor({ state:'attached', timeout:60000 });
        for(const width of [1280, 700, 600, 500, 481, 375, 256]) {
            await page.setViewportSize({ width, height:800 });
            const resultHeight = await page.evaluate(() => {
                const grid = document.querySelector('#personality-report .personality-report-grid');
                const unfinished = document.querySelector('#personality-batch-stat-2').parentElement;
                const next = unfinished.nextSibling;
                unfinished.remove();
                const height = document.querySelector('#personality-results-actions').getBoundingClientRect().bottom - grid.getBoundingClientRect().top;
                grid.insertBefore(unfinished, next);
                return height;
            });
            assert.ok(Math.abs(ghostHeights[width] - resultHeight) <= 2, JSON.stringify({ width, ghostHeight:ghostHeights[width], resultHeight }));
            const layout = await page.evaluate(() => {
                const table = document.querySelector('#personality-report .personality-report-table');
                const rows = [...table.rows].filter(row => row === table.rows[0]
                    || row.classList.contains('personality-feature-row')).map(row => [...row.cells].map(cell => {
                    const rect = cell.getBoundingClientRect(), text = document.createRange();
                    text.selectNodeContents(cell.firstChild);
                    return { left:rect.left, right:rect.right, textLeft:text.getBoundingClientRect().left,
                        textRight:text.getBoundingClientRect().right, lines:text.getClientRects().length, font:getComputedStyle(cell).fontFamily };
                }));
                const grid = document.querySelector('#personality-report .personality-report-grid');
                const card = document.querySelector('.personality-test-card').getBoundingClientRect();
                const cards = [...grid.children].map(card => {
                    const rect = card.getBoundingClientRect();
                    return { left:rect.left, right:rect.right, top:rect.top, scrollWidth:card.scrollWidth, clientWidth:card.clientWidth,
                        font:getComputedStyle(card.querySelector('strong')).fontFamily };
                });
                return { rows, cards, cardWidth:card.width, tableWidth:table.getBoundingClientRect().width, viewport:innerWidth, scroll:document.documentElement.scrollWidth };
            });
            if(![600, 500, 481].includes(width)) assert.ok(layout.rows.every((row, rowIndex) => row.every((cell, index) =>
                Math.abs(cell.left - layout.rows[0][index].left) < 1
                && Math.abs(cell.right - layout.rows[0][index].right) < 1
                && cell.textLeft >= cell.left - 1 && cell.textRight <= cell.right + 1
                && (index === 0 || rowIndex === 0 || (cell.lines === 1 && cell.font.startsWith('Rubik'))))), JSON.stringify({ width, layout }));
            assert.ok(layout.cards.every(card => card.scrollWidth <= card.clientWidth + 1 && card.font.startsWith('Rubik'))
                && layout.cardWidth <= 401 && layout.tableWidth <= layout.cardWidth && layout.scroll <= layout.viewport + 1, JSON.stringify({ width, layout }));
            assert.equal(layout.cards[0].top, layout.cards[2].top);
        }
        for(const width of [1280, 500, 375]) {
            await page.setViewportSize({ width, height:800 });
            const featureIds = await page.locator('#personality-report .personality-feature-group-heading th')
                .evaluateAll(cells => cells.map(cell => cell.id.replace('personality-batch-', '')));
            for(const id of featureIds) {
                const trigger = page.locator(`#personality-batch-${id} .maia-field-help > button`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                const tip = page.locator(`#personality-batch-${id}-help`);
                await tip.waitFor({ state:'visible' });
                assert.equal(await tip.evaluate(node => {
                    const rect = node.getBoundingClientRect();
                    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
                        && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === node;
                }), true);
                await page.keyboard.press('Escape');
            }
            for(let index = 0; index < 4; index++) {
                const trigger = page.locator(`#personality-batch-stat-${index} .maia-field-help > button`);
                await trigger.scrollIntoViewIfNeeded();
                await trigger.focus();
                const tip = page.locator(`#personality-batch-stat-${index}-help`);
                await tip.waitFor({ state:'visible' });
                assert.equal(await tip.evaluate(node => {
                    const rect = node.getBoundingClientRect();
                    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
                        && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === node;
                }), true);
                await page.keyboard.press('Escape');
            }
        }
        await page.setViewportSize({ width:375, height:400 });
        const scrollable = await page.locator('.personality-test-card').evaluate(panel => ({
            scrollHeight:panel.scrollHeight, clientHeight:panel.clientHeight,
            top:panel.closest('details').getBoundingClientRect().top,
            toggleAccessible:(() => {
                const toggle = panel.closest('details').querySelector('summary'), rect = toggle.getBoundingClientRect();
                return rect.top >= 0 && rect.bottom <= innerHeight
                    && toggle.contains(document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2));
            })()
        }));
        assert.ok(scrollable.scrollHeight > scrollable.clientHeight && scrollable.top >= 0 && scrollable.toggleAccessible, JSON.stringify(scrollable));
        await page.locator('#personality-results-json').scrollIntoViewIfNeeded();
        assert.equal(await page.locator('#personality-results-json').isVisible(), true);
        assert.equal(await page.locator('#personality-results-json').evaluate(button => {
            const rect = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        }), true);
        const help = page.getByRole('button', { name:'Help for Games' });
        await help.scrollIntoViewIfNeeded();
        await help.focus();
        const tooltip = page.locator('#personality-batch-games-help');
        await tooltip.waitFor({ state:'visible' });
        assert.equal(await tooltip.evaluate(tip => {
            const rect = tip.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
        }), true);
        for(const id of ['games', 'lanes']) {
            const trigger = page.locator(`#personality-batch-${id}`).locator('..').locator('.maia-field-help > button');
            await trigger.scrollIntoViewIfNeeded();
            await trigger.focus();
            const placement = await page.locator(`#personality-batch-${id}-help`).evaluate(tip => {
                const tooltip = tip.getBoundingClientRect(), button = document.querySelector('#personality-batch-run');
                const rect = button.getBoundingClientRect(), hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
                return { tooltip:tooltip.toJSON(), button:rect.toJSON(), clickable:button === hit || button.contains(hit),
                    overlap:tooltip.left < rect.right && tooltip.right > rect.left && tooltip.top < rect.bottom && tooltip.bottom > rect.top };
            });
            assert.ok(placement.clickable && !placement.overlap, JSON.stringify({ id, placement }));
            await page.keyboard.press('Escape');
        }
        await page.setViewportSize({ width:1280, height:720 });
        const resultDownload = page.waitForEvent('download');
        await page.locator('#personality-results-json').click();
        const resultStream = await (await resultDownload).createReadStream(), chunks = [];
        for await(const chunk of resultStream) chunks.push(chunk);
        const result = JSON.parse(Buffer.concat(chunks).toString());
        assert.equal(result.games.length, 2);
        assert.equal(result.profile.weights.knight, 100);
        const learned = { ...createPersonality('Learned'), model:{ version:2, inputs:personalityBoardInputs, hidden:4,
            weights:Array((personalityBoardInputs + 2) * 4).fill(0) } };
        await page.locator('#personality-import').setInputFiles({ name:'learned.pbin',
            mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(learned)) });
        await page.locator('#personality-rule-modelWeight').waitFor();
        assert.equal(await ghost.isHidden(), true);
        await page.locator('#personality-batch-run').click();
        assert.equal(await ghost.isVisible(), true);
        assert.equal(await ghost.locator('tr.personality-feature-row').count(), 8);
        await page.locator('#personality-results-actions:not([hidden])').waitFor({ timeout:60000 });
        assert.equal(await ghost.isHidden(), true);
        assert.equal(await page.locator('#personality-report table tr.personality-feature-row').count(), 8);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('profile saves apply each personality to its own profile and survive a broken neighbour', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route('https://**', route => route.abort());
        await page.route('**/sync-test', route => route.fulfill({ contentType:'text/html', body:'<body></body>' }));
        await page.goto(`${url}/sync-test`);
        const result = await page.evaluate(async ({ first, second }) => {
            window.toast = { error:() => {}, warning:() => {} };
            const stored = { a:first, b:second, c:'{broken' };
            window.GET_PROFILES = async () => Object.keys(stored).map(name => ({ name,
                config:{ engineEnabled:true, chessEngine:'stockfish', personality:stored[name] } }));
            const { default: syncDynamicSettings } = await import('/app/assets/js/instance/syncDynamicSettings.js');
            const { default: updateSettings } = await import('/app/assets/js/instance/updateSettings.js');
            const multiPV = {}, refreshed = [];
            const pV = Object.fromEntries(Object.keys(stored).map(name => [name, {
                engineSettingsReady:true, requestedEngine:'stockfish', suggestionAmount:1, multiPV:1 }]));
            const instance = { instanceID:1, pV, configKeys:{ personality:'personality' },
                getConfigValue: async (key, profile) => stored[profile],
                setEngineMultiPV: (amount, profile) => { multiPV[profile] = amount; },
                suggestionMix:{ selections:new Map() }, refreshHints: async profile => refreshed.push(profile),
                Interface:{ updateLearningBoard: async () => {} }, killEngine: () => {} };
            instance.syncDynamicSettings = syncDynamicSettings;
            instance.updateSettings = updateSettings;
            await instance.syncDynamicSettings();
            stored.a = '';
            await instance.syncDynamicSettings('a', ['personality'], true);
            return { names:Object.fromEntries(Object.entries(pV).map(([name, value]) => [name, value.personality?.name ?? null])),
                refreshed:[...new Set(refreshed)].sort() };
        }, { first:JSON.stringify(knight()), second:JSON.stringify(createPersonality('Checker', { checks:80 })) });
        assert.deepEqual(result.names, { a:null, b:'Checker', c:null });
        assert.deepEqual(result.refreshed, ['a', 'b', 'c']);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('app personality imports retain their original profile owner when settings change during file reading', { timeout:60000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route('**/app/assets/js/gui/settings.js', route => route.fulfill({
            contentType:'text/javascript', body:`export async function saveSetting(input, direct, owner) {
                window.saved.push({ owner, value:input.value });
            }`
        }));
        await page.route('**/app/assets/js/gui/domInputs.js', route => route.fulfill({
            contentType:'text/javascript', body:`export function setInputValue(input, value) {
                input.value = value; input.dispatchEvent(new Event('acas-value-set'));
            }`
        }));
        await page.route('**/loader-test', route => route.fulfill({ contentType:'text/html', body:`
            <link rel="stylesheet" href="/assets/css/custom-inputs.css">
            <link rel="stylesheet" href="/app/gui.css">
            <input data-key="personality"><input type="file" id="personality-file">
            <div class="file-input"><input class="book-file-name" id="book-file-name" placeholder="No book loaded">
            <button id="personality-name" class="book-file-name"></button><button id="personality-remove"></button></div>
            <script type="module">
                window.SETTING_FILTER_OBJ = { type:'global', profileID:'first', instanceID:null };
                window.saved = []; window.errors = [];
                window.toast = { error:message => errors.push(message), warning:() => {} };
                import { initializePersonalityLoader } from '/app/assets/js/gui/personality.js';
                initializePersonalityLoader();
                const read = File.prototype.arrayBuffer;
                File.prototype.arrayBuffer = function() {
                    return new Promise(resolve => { window.resumeRead = async () => resolve(await read.call(this)); });
                };
                window.loaded = true;
            </script>` }));
        await page.goto(`${url}/loader-test`);
        await page.waitForFunction(() => window.loaded);
        const colors = () => page.evaluate(() => ({
            placeholder:getComputedStyle(document.querySelector('#book-file-name'), '::placeholder').color,
            personality:getComputedStyle(document.querySelector('#personality-name')).color
        }));
        const empty = await colors();
        assert.equal(empty.personality, empty.placeholder);
        assert.equal(await page.locator('#personality-name').evaluate(node => getComputedStyle(node).textAlign), 'left');
        await page.locator('#personality-file').setInputFiles({ name:'knight.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(knight())) });
        await page.waitForFunction(() => window.resumeRead);
        await page.evaluate(() => {
            SETTING_FILTER_OBJ.profileID = 'second';
            document.querySelector('[data-key="personality"]').value = '';
            document.querySelector('[data-key="personality"]').dispatchEvent(new Event('acas-value-set'));
            resumeRead();
        });
        await page.waitForFunction(() => window.saved.length === 1);
        const saved = await page.evaluate(() => window.saved[0]);
        assert.equal(saved.owner.profileID, 'first');
        assert.equal(JSON.parse(saved.value).name, 'Knight');
        assert.equal(await page.locator('[data-key="personality"]').inputValue(), '');
        await page.evaluate(profile => {
            const input = document.querySelector('[data-key="personality"]');
            input.value = JSON.stringify(profile); input.dispatchEvent(new Event('acas-value-set'));
        }, createPersonality('Second', { checks:80 }));
        assert.notEqual((await colors()).personality, empty.placeholder);
        assert.equal(await page.locator('#personality-name').evaluate(node => getComputedStyle(node).textAlign), 'left');
        await page.locator('#personality-remove').click();
        await page.waitForFunction(() => window.saved.length === 2);
        assert.deepEqual(await page.evaluate(() => window.saved[1]), { owner:{ type:'global', profileID:'second', instanceID:null }, value:'' });
        assert.equal((await colors()).personality, empty.placeholder);
        assert.deepEqual(await page.evaluate(() => window.errors), []);
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

test('learned mistake rates follow move number and pieces left, respect availability and survive PBIN', () => {
    const candidates = [{ code:'e2e4', cp:0, mate:null }, { code:'d2d4', cp:-30, mate:null }, { code:'a2a3', cp:-600, mate:null }];
    assert.deepEqual(playedMoveCategories(candidates, 'd2d4'), { category:'secondary', available:['best', 'secondary', 'blunder'] });
    assert.equal(playedMoveCategories(candidates, 'h2h4').category, 'blunder');
    assert.equal(playedMoveCategories(candidates.slice(0, 2), 'h2h4').category, 'other');
    const early = startFen, late = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 50';
    const rows = [];
    for(let index = 0; index < 1000; index++) {
        rows.push({ fen:early, category:index % 50 ? 'best' : 'blunder', available:['best', 'blunder'] });
        rows.push({ fen:late, category:index % 5 ? 'best' : 'blunder', available:['best', 'blunder'] });
        // Positions without a blunder on offer must not dilute the blunder rate.
        rows.push({ fen:late, category:'best', available:['best'] });
    }
    const rates = fitMistakeRates(rows);
    const blunderShare = fen => { const weights = mistakeSelectionWeights(rates, fen); return weights.blunder / (weights.best + weights.blunder); };
    assert.ok(Math.abs(blunderShare(early) - 0.02) < 0.01);
    assert.ok(Math.abs(blunderShare(late) - 0.2) < 0.02);
    assert.notEqual(mistakeBucket(rates, early), mistakeBucket(rates, late));
    const merged = mistakeSelectionWeights(rates, early, { mergeSafe:true });
    assert.equal(merged.secondary, 0);
    assert.ok(Math.abs(Object.values(merged).reduce((sum, value) => sum + value, 0) - 100) < 1e-9);
    const profile = createPersonality('Habits');
    profile.mistakes = rates;
    assert.deepEqual(decodePersonality(encodePersonality(profile)).mistakes, rates);
    profile.mistakes = { ...rates, weights:rates.weights.slice(1) };
    assert.throws(() => encodePersonality(profile), /mistake rates/);
    profile.mistakes = { ...rates, moves:[20, 10] };
    assert.throws(() => encodePersonality(profile), /mistake rates/);
});

test('short recent periods use calendar months from the selected player’s latest game', () => {
    const dates = ['2024.03.31', '2024.02.29', '2024.02.28', '2023.12.31', '2023.12.30', '2023.09.30', '2023.09.29'];
    const games = readGames([...dates.map(date =>
        `[White "Hero"]\n[Black "Opponent"]\n[UTCDate "${date}"]\n\n1. e4 e5 *`),
    '[White "Someone"]\n[Black "Else"]\n[UTCDate "2025.04.01"]\n\n1. e4 e5 *',
    '[White "Hero"]\n[Black "Opponent"]\n\n1. e4 e5 *'].join('\n\n'));
    for(const [period, count] of [['recent-1', 2], ['recent-3', 4], ['recent-6', 6]]) {
        assert.deepEqual(periodGames(games, { period, player:'Hero' }).map(game => game.tags.UTCDate), dates.slice(0, count));
        assert.deepEqual(periodGames(games, { period, player:'Missing' }), []);
    }
});

test('game periods exclude undated games and validate date ranges', () => {
    const games = readGames([
        '[White "Hero"]\n[Black "A"]\n[Result "1-0"]\n[UTCDate "2023.12.31"]\n[WhiteElo "1200"]\n[TimeControl "60+0"]\n\n1. e4 e5 1-0',
        '[White "Hero"]\n[Black "B"]\n[Result "1-0"]\n[UTCDate "2024.01.01"]\n[WhiteElo "1700"]\n[TimeControl "600+0"]\n\n1. d4 d5 1-0',
        '[White "Hero"]\n[Black "C"]\n[Result "1-0"]\n[UTCDate "2024.02.30"]\n\n1. c4 e5 1-0'
    ].join('\n\n'));
    assert.deepEqual(gameYears(games, 'Hero'), [2024, 2023]);
    assert.equal(periodGames(games, { period:'all' }).length, 3);
    assert.equal(periodGames(games, { period:'2024' }).length, 1);
    assert.equal(periodGames(games, { period:'recent', player:'Hero' }).length, 2);
    assert.equal(periodGames(games, { period:'custom', from:'2023-12-31', to:'2023-12-31' }).length, 1);
    assert.throws(() => periodGames(games, { period:'custom', from:'2025-01-01', to:'2024-01-01' }), /date range/);
});
