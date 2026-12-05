import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';
import { buildUserscript } from './elo-tool/userscriptHarness.mjs';
import { createPersonality, encodePersonality, decodePersonality } from '../app/assets/js/personality/personality.js';
import { personalityRules } from '../app/assets/js/personality/rules.js';
import { contextModelInputs } from '../app/assets/js/personality/contextModel.js';

test('Funneling disables percentages only while learned habits are available', { timeout: 60000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                chessEngineProfile:'default', profiles:{ default:{ engineEnabled:false, suggestionMixMode:'all' } }
            } }));
        });
        const page = await context.newPage();
        await page.addInitScript(await buildUserscript());
        await page.goto('http://localhost/A.C.A.S/app/');
        await page.waitForFunction(() => window.USERSCRIPT
            && document.querySelector('input[data-key="suggestionMixMode"]').value === 'all');
        assert.equal(await page.locator('#personality-setting .input-title').textContent(), 'Personality');
        assert.equal(await page.locator('#personality-setting [data-personality-text="subtitle"]').count(), 0);
        assert.equal(await page.locator('#personality-setting a').getAttribute('href'), '../tools/booksmith/personality/');
        assert.equal(await page.locator('#polyglot-book-input > div > .input-subtitle a').count(), 0);
        for(const width of [1280, 375, 320]) {
            await page.setViewportSize({ width, height:800 });
            for(const profile of [null, createPersonality('A'), createPersonality('A long personality name that should not resize the field')]) {
                await page.evaluate(profile => {
                    const input = document.querySelector('input[data-key="personality"]');
                    input.value = profile ? JSON.stringify(profile) : '';
                    input.dispatchEvent(new Event('acas-value-set'));
                }, profile);
                const bounds = await page.evaluate(() => {
                    const book = document.querySelector('#polyglot-book-input > .book-upload-row').getBoundingClientRect();
                    const personality = document.querySelector('#personality-setting .book-upload-row').getBoundingClientRect();
                    const bookInput = document.querySelector('#book-file-name').getBoundingClientRect();
                    const personalityInput = document.querySelector('#personality-name').getBoundingClientRect();
                    return { book:book.toJSON(), personality:personality.toJSON(),
                        bookInput:bookInput.toJSON(), personalityInput:personalityInput.toJSON() };
                });
                assert.ok(Math.abs(bounds.book.width - bounds.personality.width) < 1
                    && Math.abs(bounds.bookInput.width - bounds.personalityInput.width) < 1,
                JSON.stringify({ width, name:profile?.name, bounds }));
            }
        }
        await page.evaluate(() => {
            const input = document.querySelector('input[data-key="personality"]');
            input.value = ''; input.dispatchEvent(new Event('acas-value-set'));
        });
        await page.setViewportSize({ width:1280, height:720 });
        const dialog = page.locator('#suggestion-mix-floaty');
        await page.locator('[aria-controls="suggestion-mix-floaty"]').click();
        const follow = dialog.locator('input[data-key="suggestionMixPersonality"]');
        const best = dialog.locator('[data-mix-category="best"]');
        const detailed = dialog.locator('#suggestion-mix-detailed');
        await best.fill('73');
        await best.press('Tab');
        assert.equal(await follow.isDisabled(), true);
        assert.equal(await best.isEnabled(), true);
        assert.deepEqual(await follow.locator('xpath=../..').evaluate(row => ({
            aria:row.getAttribute('aria-disabled'), opacity:getComputedStyle(row).opacity, filter:getComputedStyle(row).filter
        })), { aria:'true', opacity:'0.5', filter:'blur(0.5px)' });

        const plain = createPersonality('No rates');
        await page.locator('#personality-file').setInputFiles({
            name:'plain.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(plain))
        });
        await page.waitForFunction(() => document.querySelector('input[data-key="personality"]').value.includes('No rates'));
        assert.equal(await follow.isDisabled(), true);
        assert.equal(await best.isEnabled(), true);

        const profile = createPersonality('Learned');
        profile.mistakes = { moves:[10], officers:[4], weights:Array.from({ length:4 }, () => [0, 0, 0, 100, 0, 0]) };
        await page.locator('#personality-file').setInputFiles({
            name:'learned.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await page.waitForFunction(() => document.querySelector('input[data-key="personality"]').value.includes('Learned'));
        assert.equal(await follow.isEnabled(), true);
        await follow.check();
        for(const width of [1280, 375]) {
            await page.setViewportSize({ width, height:800 });
            assert.equal(await best.isDisabled(), true);
            assert.equal(await detailed.isDisabled(), true);
            const disabled = await best.locator('..').evaluate(row => ({
                aria:row.getAttribute('aria-disabled'), opacity:getComputedStyle(row).opacity, filter:getComputedStyle(row).filter
            }));
            assert.deepEqual(disabled, { aria:'true', opacity:'0.5', filter:'blur(0.5px)' });
            assert.equal(await dialog.locator('#suggestion-mix-habits-note').isVisible(), true);
        }
        await follow.uncheck();
        assert.equal(await best.isEnabled(), true);
        assert.equal(await best.inputValue(), '73');
        await detailed.check();
        assert.equal(await dialog.locator('[data-mix-category="secondary"]').isEnabled(), true);
        await follow.check();
        assert.equal(await dialog.locator('[data-mix-category="secondary"]').isDisabled(), true);
        assert.equal(await detailed.isChecked(), true);
        assert.deepEqual(await detailed.locator('xpath=../..').evaluate(row => ({
            aria:row.getAttribute('aria-disabled'), opacity:getComputedStyle(row).opacity, filter:getComputedStyle(row).filter
        })), { aria:'true', opacity:'0.5', filter:'blur(0.5px)' });
        await follow.uncheck();
        assert.equal(await detailed.isEnabled(), true);
        assert.equal(await dialog.locator('[data-mix-category="secondary"]').isEnabled(), true);
        await follow.check();
        await page.waitForFunction(() => {
            const profile = JSON.parse(localStorage.getItem('gm:AcasConfig')).global.profiles.default;
            return profile.suggestionMixPersonality === true && JSON.parse(profile.personality).name === 'Learned';
        });
        await page.reload();
        await page.waitForFunction(() => document.querySelector('input[data-key="suggestionMixMode"]').value === 'all'
            && document.querySelector('input[data-key="personality"]').value.includes('Learned')
            && document.querySelector('input[data-key="suggestionMixPersonality"]').checked);
        await page.locator('[aria-controls="suggestion-mix-floaty"]').click();
        assert.equal(await best.isDisabled(), true);
        assert.equal(await detailed.isDisabled(), true);
        assert.equal(await detailed.isChecked(), true);
        await dialog.locator('.floaty-close-btn').click();
        await page.locator('#personality-remove').click();
        await page.locator('[aria-controls="suggestion-mix-floaty"]').click();
        assert.equal(await follow.isChecked(), true);
        assert.equal(await follow.isDisabled(), true);
        assert.equal(await best.isEnabled(), true);
        assert.equal(await detailed.isEnabled(), true);
        assert.equal(await best.inputValue(), '73');
        await page.locator('#personality-file').setInputFiles({
            name:'learned.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await page.waitForFunction(() => document.querySelector('input[data-key="personality"]').value.includes('Learned'));
        assert.equal(await follow.isEnabled(), true);
        assert.equal(await follow.isChecked(), true);
        assert.equal(await best.isDisabled(), true);
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('external engine parameters fill their row and floaty notes are centered', { timeout: 60000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                chessEngineProfile: 'default', profiles: { default: { engineEnabled: false } }
            } }));
        });
        const page = await context.newPage();
        await page.addInitScript(await buildUserscript());
        await page.goto('http://localhost/A.C.A.S/app/');
        await page.waitForFunction(() => window.USERSCRIPT && SETTING_FILTER_OBJ.profileID);
        await page.evaluate(async () => {
            const { updateEnginesList } = await import('./assets/js/gui/externalEngine.js');
            await updateEnginesList([{ engineId: 'test-engine', title: 'Test', name: 'engine.exe', path: 'C:\\engine.exe' }]);
            document.querySelector('#engine-floaty').showModal();
        });
        const input = page.locator('#external-engine-dropdown .direct-ees-input');
        assert.equal(await input.getAttribute('placeholder'), '--name=value (Launch parameters)');
        assert.equal(await input.getAttribute('aria-label'), 'Launch parameters');
        assert.equal(await page.locator('#external-engine-dropdown .dynamic-param-input .input-title').count(), 0);
        const noteAlignments = await page.locator('.floaty-note').evaluateAll(notes => notes.map(note => getComputedStyle(note).textAlign));
        assert.ok(noteAlignments.length > 1 && noteAlignments.every(align => align === 'center'));
        await input.fill('--threads=4');
        for(const width of [1280, 375, 320]) {
            await page.setViewportSize({ width, height: 800 });
            for(const dir of ['ltr', 'rtl']) {
                await page.evaluate(dir => { document.documentElement.dir = dir; }, dir);
                const bounds = await input.evaluate(el => {
                    const input = el.getBoundingClientRect(), row = el.parentElement.getBoundingClientRect();
                    const style = getComputedStyle(el.parentElement);
                    return { input: input.toJSON(), row: row.toJSON(), sizing: getComputedStyle(el).boxSizing,
                        padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) };
                });
                assert.ok(Math.abs(bounds.input.width - (bounds.row.width - bounds.padding)) < 1, JSON.stringify({ width, dir, bounds }));
                assert.equal(bounds.sizing, 'border-box');
                const note = await page.locator('.external-engine-setting-panel .floaty-note').evaluate(el => {
                    const rect = el.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect();
                    return { center: (rect.left + rect.right) / 2, parentCenter: (parent.left + parent.right) / 2,
                        align: getComputedStyle(el).textAlign };
                });
                assert.ok(Math.abs(note.center - note.parentCenter) < 1, JSON.stringify({ width, dir, note }));
                assert.equal(note.align, 'center');
            }
        }
        assert.equal(await input.inputValue(), '--threads=4');
        await input.dispatchEvent('change');
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('gm:AcasConfig')).global.profiles.default
            ['EXTERNAL_PARAMS_test-engine'] === '--threads=4');
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('Move Delay is the last Visual #2 setting and retains its saved value', { timeout: 60000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless:true });
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url:`${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global:{
                chessEngineProfile:'default', profiles:{ default:{ engineEnabled:false, moveDisplayDelay:500 } }
            } }));
        });
        const page = await context.newPage();
        await page.addInitScript(await buildUserscript());
        await page.goto('http://localhost/A.C.A.S/app/');
        const delay = page.locator('input[data-key="moveDisplayDelay"]');
        await page.waitForFunction(() => document.querySelector('input[data-key="moveDisplayDelay"]').value === '500');
        assert.equal(await delay.count(), 1);
        assert.deepEqual(await delay.evaluate(input => {
            const row = input.closest('.custom-input'), panel = row.parentElement;
            return { last:panel.lastElementChild === row, title:panel.querySelector(':scope > .setting-panel-title').textContent.trim() };
        }), { last:true, title:'Visual #2 👀' });
        await delay.fill('750');
        await delay.press('Tab');
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('gm:AcasConfig')).global.profiles.default.moveDisplayDelay === 750);
        await page.reload();
        await page.waitForFunction(() => document.querySelector('input[data-key="moveDisplayDelay"]').value === '750');
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('imported PBIN habits funnel 16 real engine suggestions in the app', { timeout: 90000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless:true });
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url:`${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global:{
                chessEngineProfile:'default', profiles:{ default:{
                    engineEnabled:true, chessEngine:'stockfish-18-lite-single', maxMovetime:0,
                    moveSuggestionAmount:16, hintDetail:'full', arrowOpacity:90,
                    displayMovesOnExternalSite:true, onlyCalculateOwnTurn:true, onlyShowTopMoves:true,
                    suggestionMixMode:'all', suggestionMixShared:false, suggestionMixPersonality:true
                } }
            } }));
        });
        const gui = await context.newPage();
        await gui.addInitScript(await buildUserscript());
        await gui.goto('http://localhost/A.C.A.S/app/');
        await gui.waitForFunction(() => window.USERSCRIPT
            && document.querySelector('input[data-key="moveSuggestionAmount"]').value === '16');
        const profile = createPersonality('Sixteen');
        profile.depth = 3;
        profile.mistakes = { moves:[10], officers:[4], weights:Array.from({ length:4 }, () => [100, 0, 0, 0, 0, 0]) };
        await gui.locator('#personality-file').setInputFiles({
            name:'sixteen.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await gui.waitForFunction(() => document.querySelector('input[data-key="personality"]').value.includes('Sixteen'));
        await gui.waitForFunction(() => JSON.parse(localStorage.getItem('gm:AcasConfig')).global.profiles.default.personality?.includes('Sixteen'));
        const page = await context.newPage();
        await page.route('**/personality-mix-fixture', route => route.fulfill({
            contentType:'text/html', body:`<div id="mount" style="width:400px;height:400px"></div>
                <script type="module">
                import { BoardSession } from '/A.C.A.S/tools/eloeye/boardSession.js';
                import { Chess } from '/A.C.A.S/app/assets/engines/libraries/chessjs/chess.js';
                window.board = new BoardSession(document.getElementById('mount'));
                window.board.setPosition({ fen:new Chess().fen(), turn:'w' });
                </script>`
        }));
        await page.goto('http://localhost/A.C.A.S/personality-mix-fixture');
        await gui.waitForFunction(() => {
            const instance = window.AcasInstances?.[0]?.instance;
            const vars = instance?.pV?.default;
            return vars?.personality?.name === 'Sixteen' && vars.hintCandidates?.moves.length === 16
                && instance.suggestionMix.selections.get('profile:default')?.delivered;
        }, null, { timeout:45000 }).catch(async error => {
            const state = await gui.evaluate(() => {
                const instance = window.AcasInstances?.[0]?.instance, vars = instance?.pV?.default;
                return { instance:!!instance, fen:instance?.currentFen, profile:vars?.personality?.name,
                    count:vars?.hintCandidates?.moves?.length, requested:vars?.suggestionAmount,
                    searched:vars?.multiPV, depth:vars?.personality?.depth,
                    moves:vars?.hintCandidates?.moves.map(move => [move.ranking, move.playerUci]),
                    pending:vars?.pendingCalculations?.map(calc => ({ finished:calc.finished,
                        moves:[...(calc.eloeyeMoves?.values() ?? [])].map(move => [move.ranking, move.playerUci]) })),
                    selection:instance?.suggestionMix?.selections.get('profile:default'),
                    settings:instance?.suggestionMix?.settings.get('default') };
            });
            throw new Error(`16-move funneling did not finish: ${JSON.stringify(state)}`, { cause:error });
        });
        const actual = await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance, vars = instance.pV.default;
            const pool = await instance.suggestionMix.collect('default', vars, instance.currentFen);
            const selected = instance.suggestionMix.selections.get('profile:default');
            return { requested:vars.suggestionAmount, searched:vars.multiPV, learned:pool.settings.learned,
                candidates:pool.candidates.length, best:pool.candidates[0].source.playerUci,
                selected:selected.key, delivered:selected.delivered };
        });
        assert.deepEqual(actual, { requested:16, searched:16, learned:true, candidates:16,
            best:actual.best, selected:`default|${actual.best}`, delivered:true });
        assert.equal((await page.evaluate(() => window.board.hints.moves)).length, 1);
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('all edited BookSmith sliders survive PBIN export and affect live app suggestions', { timeout:90000 }, async () => {
    const { server, url } = await startServer({ outFile:process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless:true });
    const context = await browser.newContext();
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url:`${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global:{
                chessEngineProfile:'default', profiles:{ default:{
                    engineEnabled:true, chessEngine:'stockfish-18-lite-single', maxMovetime:0,
                    moveSuggestionAmount:1, hintDetail:'full', arrowOpacity:90,
                    displayMovesOnExternalSite:true, onlyCalculateOwnTurn:true, onlyShowTopMoves:true,
                    suggestionMixMode:'off'
                } }
            } }));
        });
        const builder = await context.newPage();
        await builder.goto('http://localhost/A.C.A.S/tools/booksmith/personality/');
        const profile = createPersonality('All sliders');
        const inputs = contextModelInputs(3, [], false);
        const weights = Array(inputs * 4 + 8).fill(0);
        weights[0] = 1;
        weights[(inputs + 1) * 4] = 1;
        profile.model = { version:3, extras:[], board:false, inputs, hidden:4, weights };
        await builder.locator('#personality-import').setInputFiles({
            name:'sliders.pbin', mimeType:'application/octet-stream', buffer:Buffer.from(encodePersonality(profile))
        });
        await builder.locator('#personality-rule-modelWeight').waitFor();
        const values = Object.fromEntries(personalityRules.map((rule, index) => [rule.id, index % 2 ? -25 : 25]));
        Object.assign(values, { pawn:-100, knight:100, depth:3, strength:85, tolerance:1000, engineWeight:0,
            modelWeight:70, 'phase-0':90, 'phase-1':80, 'phase-2':70 });
        await builder.evaluate(values => {
            for(const [id, value] of Object.entries(values)) {
                const input = document.getElementById(`personality-rule-${id}`);
                if(!input) throw new Error(`Missing slider ${id}`);
                input.value = String(value);
                input.dispatchEvent(new Event('input', { bubbles:true }));
                input.dispatchEvent(new Event('change', { bubbles:true }));
            }
        }, values);
        const [download] = await Promise.all([builder.waitForEvent('download'), builder.locator('#personality-export').click()]);
        const chunks = [];
        for await(const chunk of await download.createReadStream()) chunks.push(chunk);
        const pbin = Buffer.concat(chunks), exported = decodePersonality(pbin);
        assert.deepEqual(exported.weights, Object.fromEntries(personalityRules.map(rule => [rule.id, values[rule.id]])));
        assert.deepEqual([exported.depth, exported.strength, exported.tolerance, exported.engineWeight,
            exported.modelWeight, ...exported.phases], [3, 85, 1000, 0, 70, 90, 80, 70]);

        const gui = await context.newPage();
        await gui.addInitScript(await buildUserscript());
        await gui.goto('http://localhost/A.C.A.S/app/');
        await gui.waitForFunction(() => window.USERSCRIPT
            && document.querySelector('input[data-key="moveSuggestionAmount"]').value === '1');
        await gui.locator('#personality-file').setInputFiles({
            name:'all-sliders.pbin', mimeType:'application/octet-stream', buffer:pbin
        });
        await gui.waitForFunction(() => JSON.parse(localStorage.getItem('gm:AcasConfig')).global.profiles.default.personality?.includes('All sliders'));
        const page = await context.newPage();
        await page.route('**/personality-sliders-fixture', route => route.fulfill({
            contentType:'text/html', body:`<div id="mount" style="width:400px;height:400px"></div>
                <script type="module">
                import { BoardSession } from '/A.C.A.S/tools/eloeye/boardSession.js';
                import { Chess } from '/A.C.A.S/app/assets/engines/libraries/chessjs/chess.js';
                window.game = new Chess();
                window.board = new BoardSession(document.getElementById('mount'));
                window.board.setPosition({ fen:window.game.fen(), turn:'w' });
                </script>`
        }));
        await page.goto('http://localhost/A.C.A.S/personality-sliders-fixture');
        const verifyPosition = async () => {
            await page.waitForFunction(() => window.board?.profilesReady && window.board.hints?.moves.length === 1,
                null, { timeout:30000 });
            const result = await gui.evaluate(async () => {
                const instance = window.AcasInstances[0].instance, vars = instance.pV.default;
                const { rankProfileMoves } = await import('./assets/js/personality/profile.js');
                const ranked = rankProfileMoves(instance, 'default', instance.currentFen, vars.hintCandidates.moves);
                return { profile:vars.personality, fen:instance.currentFen, count:vars.hintCandidates.moves.length,
                    engine:vars.hintCandidates.moves[0].playerUci, selected:ranked[0].playerUci,
                    bias:ranked[0].personality?.bias, history:instance.gameStateHistory.length,
                    depth:vars.pendingCalculations.find(calculation => calculation.fen === instance.currentFen)?.lastData?.depth };
            });
            assert.deepEqual(result.profile, exported);
            assert.ok(result.count >= 2 && Number.isFinite(result.bias), JSON.stringify(result));
            assert.equal(result.depth, 3, 'the engine should use the exported depth');
            const displayed = await page.evaluate(() => window.board.hints.moves[0]);
            assert.equal(displayed[0] + displayed[1] + (displayed[2] || ''), result.selected);
            return result;
        };
        const first = await verifyPosition();
        await page.evaluate(() => {
            for(const san of ['e4', 'e5']) {
                window.game.move(san);
                window.board.setPosition({ fen:window.game.fen(), turn:window.game.turn() });
            }
        });
        const nextFen = await page.evaluate(() => window.game.fen());
        await gui.waitForFunction(fen => window.AcasInstances[0].instance.currentFen === fen, nextFen);
        const second = await verifyPosition();
        assert.notEqual(first.fen, second.fen);
        assert.ok(second.history >= 3, 'the app should retain the played game history');
        assert.ok(first.engine !== first.selected || second.engine !== second.selected,
            'edited personality must change a real engine suggestion');
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('GUI migrates global funneling and supports profile scopes and shared engine arrows', { timeout: 90000 }, async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const errors = [];

    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({
                url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}`
            });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            window.spokenMoves = [];
            const captureStream = HTMLCanvasElement.prototype.captureStream;
            HTMLCanvasElement.prototype.captureStream = function(...args) {
                window.pipCanvas = this;
                return captureStream.apply(this, args);
            };
            const setTransform = CanvasRenderingContext2D.prototype.setTransform;
            CanvasRenderingContext2D.prototype.setTransform = function(...args) {
                this.canvas.fixturePipTexts = [];
                if(this.canvas === window.pipCanvas) {
                    window.pipTexts = [];
                    window.pipPanels = [];
                }
                return setTransform.apply(this, args);
            };
            const fillText = CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
                (this.canvas.fixturePipTexts ??= []).push(text);
                if(this.canvas === window.pipCanvas) window.pipTexts.push(text);
                return fillText.call(this, text, ...args);
            };
            const drawImage = CanvasRenderingContext2D.prototype.drawImage;
            CanvasRenderingContext2D.prototype.drawImage = function(source, ...args) {
                if(this.canvas === window.pipCanvas) {
                    window.pipTexts.push(...(source.fixturePipTexts || []));
                    window.pipPanels.push({ texts: source.fixturePipTexts || [], height: args[7] });
                }
                return drawImage.call(this, source, ...args);
            };
            speechSynthesis.speak = utterance => window.spokenMoves.push({
                text: utterance.text, rate: utterance.rate, lang: utterance.lang,
                fen: window.AcasInstances?.[0]?.instance.currentFen
            });
            if(localStorage.getItem('gm:isTosAccepted')) return;
            const profile = {
                engineEnabled: true, chessEngine: 'stockfish-18-lite-single',
                displayMovesOnExternalSite: true, onlyCalculateOwnTurn: true,
                maxMovetime: 150, moveSuggestionAmount: 3, hintDetail: 'full',
                arrowOpacity: 90, moveAsFilledSquares: true, showFutureMoves: true,
                futureMoveCount: 1, futureMovesOnHover: false, primaryArrowColorHex: '#123456',
                ttsVoiceEnabled: true, ttsVoiceName: 'Default', ttsVoiceSpeed: 12,
                ttsTranslateAudio: false, pipSan: true,
                pip: true, pipBoard: false, pipEval: false
            };
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                chessEngineProfile: 'default', suggestionMix: true,
                suggestionMixWeights: JSON.stringify({
                    best: 0, alternative: 100, secondary: 0, mistake: 0, blunder: 0, miss: 0, other: 0
                }),
                profiles: {
                    default: profile,
                    slow: { ...profile, maxMovetime: 300, moveDisplayDelay: 500 },
                    target: { ...profile, hintDetail: 'destination', ttsVoiceEnabled: false }
                }
            } }));
        });
        const gui = await context.newPage();
        await gui.addInitScript(await buildUserscript());
        gui.on('pageerror', error => errors.push(error.message));
        await gui.goto('http://localhost/A.C.A.S/app/?shl=suggestionMix');
        await gui.waitForFunction(() => window.USERSCRIPT && document.querySelector('input[data-key="suggestionMixMode"]').value === 'all');
        await gui.waitForFunction(() => !new URL(location.href).searchParams.has('shl'));
        const migrated = await gui.evaluate(() => JSON.parse(localStorage.getItem('gm:AcasConfig')));
        assert.equal(migrated.global.suggestionMix, undefined);
        assert.ok(Object.values(migrated.global.profiles).every(profile =>
            profile.suggestionMixMode === 'all' && profile.suggestionMixShared === true));
        const migration = await gui.evaluate(async () => {
            const { migrateSuggestionMixSettings } = await import('/A.C.A.S/app/assets/js/gui/settings.js');
            const config = { global: { suggestionMix: true, profiles: { default: {}, other: {} } },
                instance: { scoped: { suggestionMix: false, profiles: { local: {} } },
                    inherited: { profiles: { local: {} } } } };
            const changed = migrateSuggestionMixSettings(config);
            return { config, changed, repeated: migrateSuggestionMixSettings(config) };
        });
        assert.equal(migration.changed, true);
        assert.equal(migration.repeated, false);
        assert.equal(migration.config.instance.scoped.profiles.other.suggestionMixMode, 'off');
        assert.equal(migration.config.instance.inherited.profiles.local.suggestionMixMode, 'all');

        const pendingPipProfiles = await gui.evaluate(async () => {
            const { createPipRenderer } = await import('/A.C.A.S/app/assets/js/gui/pipRenderer.js');
            const results = [];
            for(const enabled of [false, true]) {
                const instanceElem = document.createElement('div');
                instanceElem.innerHTML = '<div class="instance-feedback-container"><div data-profile-id="default"'
                    + ' data-feedback-text="Initialized profile feedback"></div></div>';
                const instance = {
                    pV: {}, instanceElem, gameStateHistory: [],
                    currentFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
                    suggestionMix: { enabled },
                    isLearningProfile: profile => Boolean(instance.pV[profile]?.learningMode)
                };
                const settings = { pipBoard: false, pipEval: false, feedbackInPip: true,
                    feedbackMoveCounts: true, feedbackEloEstimate: true, enableMoveRatings: true };
                const renderer = createPipRenderer(instance, 'default', settings, () => {});
                const frames = [];
                try {
                    for(const initialized of [false, true, false]) {
                        if(initialized) instance.pV.default = { ...settings };
                        else delete instance.pV.default;
                        renderer.setSettings(settings);
                        renderer.resetHints(instance);
                        renderer.updateHints(instance);
                        await renderer.refresh();
                        frames.push({
                            ready: renderer.ready,
                            feedback: renderer.canvas.fixturePipTexts.includes('Initialized profile feedback'),
                            height: renderer.height
                        });
                    }
                    results.push(frames);
                } finally {
                    renderer.destroy();
                }
            }
            return results;
        });
        for(const frames of pendingPipProfiles) {
            assert.deepEqual(frames.map(frame => frame.ready), [true, true, true],
                'PiP must render before profile initialization and after profile removal');
            assert.deepEqual(frames.map(frame => frame.feedback), [false, true, false],
                'Feedback must appear when the profile initializes and clear when it is removed');
            assert.ok(frames.every(frame => frame.height === frames[0].height),
                'Pending profiles must retain their configured PiP layout');
        }

        const dialog = gui.locator('#suggestion-mix-floaty');
        const language = gui.locator('.acas-social-actions .language-dropdown-input .dropdown-input-container');
        const normalBackground = await language.evaluate(element => getComputedStyle(element).backgroundColor);
        if(await dialog.isVisible()) await dialog.locator('.floaty-close-btn').click();
        await language.hover();
        assert.notEqual(await language.evaluate(element => getComputedStyle(element).backgroundColor), normalBackground);

        const opener = gui.locator('[aria-controls="suggestion-mix-floaty"]');
        const mode = gui.locator('input[data-key="suggestionMixMode"]');
        if(!await dialog.isVisible()) await opener.click();
        await dialog.waitFor({ state: 'visible' });
        const best = dialog.locator('[data-mix-category="best"]');
        const alternative = dialog.locator('[data-mix-category="alternative"]');
        const secondary = dialog.locator('[data-mix-category="secondary"]');
        const rowOrder = await dialog.locator('.suggestion-mix-controls > .custom-input').evaluateAll(rows =>
            rows.slice(0, 3).map(row => {
                const input = row.querySelector('input');
                return input.id || input.dataset.key || input.dataset.mixCategory;
            }));
        assert.deepEqual(rowOrder, ['suggestionMixMode', 'suggestionMixShared', 'suggestionMixPreferBook']);
        const divider = dialog.locator('.suggestion-mix-divider');
        assert.equal(await divider.evaluate(element => getComputedStyle(element).borderTopStyle), 'dashed');
        assert.equal(await divider.evaluate(element =>
            element.previousElementSibling.contains(document.getElementById('suggestion-mix-detailed'))
            && element.nextElementSibling.contains(document.querySelector('[data-mix-category="best"]'))), true);
        await dialog.locator('#mix-detailed-title').click({ force: true });
        assert.equal(await dialog.locator('#suggestion-mix-detailed').isChecked(), false,
            'Clicking alternative types text must not toggle the checkbox');

        async function assertMixedPipAndSpeech(expectSpeech = true) {
            await gui.waitForFunction(() => {
                const instance = window.AcasInstances[0].instance;
                const selected = instance.suggestionMix.selection;
                return selected && instance.pV[selected.profile].pipHints?.moveObjects?.some(move => move.suggestionMix);
            });
            const result = await gui.evaluate(async () => {
                const { createPipRenderer } = await import('/A.C.A.S/app/assets/js/gui/pipRenderer.js');
                const { formatMoveNotationAsync } = await import('/A.C.A.S/app/assets/js/misc/moveNotation.js');
                const { captureBoardLayers } = await import('/A.C.A.S/app/assets/js/gui/boardCapture.js');
                const instance = window.AcasInstances[0].instance;
                const profile = instance.suggestionMix.selection.profile;
                const moves = Object.values(instance.pV).flatMap(variables => variables.pipHints?.moveObjects || []);
                const fullMoves = moves.filter(move => move.hintDetail === 'full');
                const pick = fullMoves[0];
                const spoken = await formatMoveNotationAsync(pick, true, true);
                const textModes = [];

                for(const pipSan of [true, false]) {
                    const renderer = createPipRenderer(instance, profile, {
                        pipBoard: false, pipSan, pipEval: false
                    }, () => {});
                    const texts = [];
                    const originalFillText = CanvasRenderingContext2D.prototype.fillText;
                    CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
                        if(this.canvas === renderer.canvas) texts.push(text);
                        return originalFillText.call(this, text, ...args);
                    };
                    try {
                        renderer.updateHints(instance, profile);
                        await renderer.refresh();
                        const expected = await formatMoveNotationAsync(pick, pipSan);
                        textModes.push({ expected, texts, ready: renderer.ready });
                    } finally {
                        CanvasRenderingContext2D.prototype.fillText = originalFillText;
                        renderer.destroy();
                    }
                }

                const { boardCanvas, overlayCanvas } = await captureBoardLayers(instance.instanceID, 300, null, profile);
                const pixels = overlayCanvas.getContext('2d')
                    .getImageData(0, 0, overlayCanvas.width, overlayCanvas.height).data;
                const hasOverlay = pixels.some((value, index) => index % 4 === 3 && value > 0);

                return { fullMoves, spoken, textModes, hasOverlay, boardWidth: boardCanvas.width };
            });
            assert.equal(result.fullMoves.length, 1, 'PiP must receive only one full mixed move');
            assert.deepEqual(result.fullMoves[0].player, (await page.evaluate(() => window.board.hints.moves))[0].slice(0, 2));
            for(const mode of result.textModes) {
                assert.equal(mode.ready, true);
                assert.ok(mode.texts.includes(mode.expected), JSON.stringify(mode));
            }
            assert.ok(result.boardWidth > 0, 'PiP board capture must be available');
            assert.equal(result.hasOverlay, true, 'PiP board capture must include the selected arrow');
            if(expectSpeech) {
                await gui.waitForFunction(text => window.spokenMoves.some(move => move.text === text), result.spoken);
            }
            const utterances = await gui.evaluate(text => window.spokenMoves.filter(move => move.text === text), result.spoken);
            assert.equal(utterances.length, expectSpeech ? 1 : 0,
                `Speak a fresh pick once, but keep settings redraws silent: ${JSON.stringify(utterances)}`);
            if(expectSpeech) assert.ok(Math.abs(utterances[0].rate - 1.2) < 0.0001);
            await gui.waitForFunction(() => window.pipTexts?.includes('Funneling'));
            const labels = await gui.evaluate(() => window.pipTexts.filter(text =>
                ['Funneling', 'Default Profile', 'Slow', 'Target'].includes(text)));
            assert.deepEqual(labels, ['Funneling'], 'PiP must show one combined profile section');
        }
        async function assertPercentageControls() {
            await best.focus();
            const title = dialog.locator('#mix-best-title');
            assert.match(await title.textContent(), / \(%\)$/);
            await dialog.locator('h1').click();
            await title.click({ force: true });
            assert.equal(await best.evaluate(input => document.activeElement === input), false,
                'Clicking the title must not focus the percentage field');
            const titles = await dialog.locator('.textfield-input .input-title').allTextContents();
            assert.equal(titles.length, 7);
            assert.ok(titles.every(text => text.endsWith(' (%)')));
        }
        await assertPercentageControls();
        assert.equal(await dialog.locator('.floaty-close-btn').textContent(), '💾');
        assert.equal(await dialog.locator('[data-translation-learn-more-here]').getAttribute('href'),
            '../usage/#funneling');
        assert.equal(await secondary.isVisible(), false);
        assert.equal(await secondary.isDisabled(), true);
        assert.equal(await best.inputValue(), '0');
        await best.fill('80');
        await best.press('Tab');
        assert.equal(await alternative.inputValue(), '20');
        await dialog.locator('#suggestion-mix-detailed').check();
        assert.equal(await alternative.isVisible(), false);
        assert.equal(await alternative.isDisabled(), true);
        assert.equal(await secondary.isDisabled(), false);
        assert.equal(await dialog.locator('[data-mix-category="secondary"]').inputValue(), '20');
        await dialog.locator('#suggestion-mix-detailed').uncheck();
        assert.equal(await alternative.isDisabled(), false);
        assert.equal(await secondary.isDisabled(), true);
        await best.fill('0');
        await best.press('Tab');
        await gui.waitForFunction(() => {
            const config = JSON.parse(localStorage.getItem('gm:AcasConfig'));
            return JSON.parse(config.global.profiles.default.suggestionMixWeights).alternative === 100;
        });
        await dialog.locator('.floaty-close-btn').click();

        const preferBook = dialog.locator('input[data-key="suggestionMixPreferBook"]');
        async function openMixInMode(value) {
            if(!await dialog.isVisible()) await opener.click();
            await mode.locator('..').locator('.dropdown-icon').click();
            await gui.locator(`#suggestion-mix-setting .dropdown-item[data-value="${value}"]`).click();
            await gui.waitForFunction(expected => {
                const input = document.querySelector('input[data-key="suggestionMixMode"]');
                return input.value === expected && JSON.parse(localStorage.getItem('gm:AcasConfig'))
                    .global.profiles.default.suggestionMixMode === expected;
            }, value);
        }
        await openMixInMode('all');
        await preferBook.check();
        await best.fill('30');
        await best.press('Tab');
        await gui.waitForFunction(() => JSON.parse(JSON.parse(localStorage.getItem('gm:AcasConfig'))
            .global.profiles.default.suggestionMixWeights).best === 30);
        await dialog.locator('.floaty-close-btn').click();

        await openMixInMode('off');
        assert.equal(await dialog.locator('#suggestion-mix-off-note').isVisible(), true);
        assert.equal(await preferBook.isVisible(), false);
        assert.equal(await dialog.locator('#suggestion-mix-engine-settings').isVisible(), false);
        await dialog.locator('.floaty-close-btn').click();

        await openMixInMode('books');
        assert.equal(await dialog.locator('#suggestion-mix-books-note').isVisible(), true);
        assert.equal(await preferBook.isDisabled(), true);
        assert.equal(await preferBook.isChecked(), true);
        assert.equal(await best.inputValue(), '30');
        assert.equal(await preferBook.isVisible(), false);
        assert.equal(await dialog.locator('#suggestion-mix-engine-settings').isVisible(), false);
        await dialog.locator('.floaty-close-btn').click();

        await openMixInMode('all');
        assert.equal(await dialog.locator('#suggestion-mix-books-note').isVisible(), false);
        assert.equal(await dialog.locator('#suggestion-mix-off-note').isVisible(), false);
        assert.equal(await preferBook.isEnabled(), true);
        assert.equal(await preferBook.isChecked(), true);
        assert.equal(await best.inputValue(), '30');
        await preferBook.uncheck();
        await best.fill('0');
        await best.press('Tab');
        await gui.waitForFunction(() => JSON.parse(JSON.parse(localStorage.getItem('gm:AcasConfig'))
            .global.profiles.default.suggestionMixWeights).best === 0);
        await dialog.locator('.floaty-close-btn').click();

        const quality = gui.locator('#pip-quality');
        const pipDialog = gui.locator('dialog').filter({ has: quality });
        await gui.locator('.floaty-wrapper').filter({ has: pipDialog }).locator('.open-floaty-btn').click();
        await pipDialog.waitFor({ state: 'visible' });
        const qualitySpacing = await quality.evaluate(input => {
            const row = input.closest('.range-input');
            const subtitle = row.querySelector('.input-subtitle').getBoundingClientRect();
            const slider = input.getBoundingClientRect();
            return slider.top - subtitle.bottom;
        });
        assert.ok(qualitySpacing >= 0 && qualitySpacing <= 16,
            `PiP quality slider must stay close to its subtitle, gap was ${qualitySpacing}px`);
        await pipDialog.locator('.floaty-close-btn').click();

        const page = await context.newPage();
        await page.route('**/mix-fixture', route => route.fulfill({
            contentType: 'text/html',
            body: `<div id="mount" style="width:400px;height:400px"></div>
                <script type="module">
                import { BoardSession } from '/A.C.A.S/tools/eloeye/boardSession.js';
                import { Chess } from '/A.C.A.S/app/assets/engines/libraries/chessjs/chess.js';
                import { channelName } from '/A.C.A.S/tools/eloeye/sessionProtocol.js';
                window.markingPackets = [];
                const monitor = new BroadcastChannel(channelName);
                monitor.onmessage = ({ data }) => {
                    if(data.type === 'markings') window.markingPackets.push(...data.entries);
                };
                window.board = new BoardSession(document.getElementById('mount'));
                window.board.setPosition({ fen: new Chess().fen(), turn: 'w' });
                </script>`
        }));
        await page.goto('http://localhost/A.C.A.S/mix-fixture');
        await page.waitForFunction(() => window.board?.profilesReady && window.board.hints?.moves.length === 1,
            null, { timeout: 25000 });

        const shapes = await gui.evaluate(() => {
            const instance = window.AcasInstances[0].instance;
            return Object.values(instance.pV).flatMap(variables => variables.pipMoveShapes || []);
        });
        const arrows = shapes.filter(shape => shape.shapeType === 'arrow');
        assert.equal(arrows.length, 1, JSON.stringify(shapes));
        assert.equal(arrows[0].shapeConfig.lineWidth, 30);

        const reservedPip = await gui.evaluate(async () => {
            const pip = await import('/A.C.A.S/app/assets/js/gui/pip.js');
            const instance = window.AcasInstances[0].instance;
            const savedConfig = JSON.stringify(await USERSCRIPT.getValue('AcasConfig'));
            const config = JSON.parse(savedConfig);
            const variables = instance.pV.slow;
            const keys = ['feedbackInPip', 'feedbackMoveCounts', 'feedbackEloEstimate',
                'enableEnemyFeedback', 'enableMoveRatings'];
            const savedVariables = Object.fromEntries(keys.map(key => [key, variables[key]]));
            const savedLearningMode = variables.learningMode;
            const savedDisplayFen = instance.displayFen;
            const selection = instance.suggestionMix.selection;
            const historyLength = instance.gameStateHistory.length;
            const row = document.createElement('div');
            row.dataset.profileId = 'slow';
            row.dataset.feedbackText = 'Reserved feedback fixture';
            const frames = [];
            const waitFor = async predicate => {
                for(let attempt = 0; attempt < 200; attempt++) {
                    if(predicate()) return;
                    await new Promise(resolve => setTimeout(resolve, 25));
                }
                throw new Error(`Mixed PiP did not publish the expected frame: ${JSON.stringify(window.pipTexts)}`);
            };
            const record = () => frames.push([window.pipCanvas.width, window.pipCanvas.height]);
            try {
                keys.forEach(key => {
                    config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')][key] = true;
                    variables[key] = true;
                });
                await USERSCRIPT.setValue('AcasConfig', config);
                instance.suggestionMix.selection = { ...selection, profile: 'default' };
                await pip.syncPictureInPicture();
                instance.instanceElem.querySelector('.instance-feedback-container').append(row);
                pip.updatePipFeedback(instance);
                await waitFor(() => window.pipTexts.includes('Reserved feedback fixture'));
                assertNoStats();
                record();

                instance.gameStateHistory.push(...[7, 8].map(loss => ({
                    fen: { full: instance.currentFen }, feedbackLoss: { slow: loss }
                })));
                pip.updatePipFeedback(instance);
                await waitFor(() => window.pipTexts.some(text => /^Elo \d+ \(\d+%\)$/.test(text)));
                if(instance.suggestionMix.selection.profile !== 'default') {
                    throw new Error('Late feedback must not change the mixed move source');
                }
                record();

                instance.suggestionMix.selection = { ...selection, profile: 'slow' };
                pip.updatePipData({ calculationTimeElapsed: 4321 }, instance, 'slow');
                await waitFor(() => window.pipTexts.some(text => text.includes('4.3s'))
                    && window.pipTexts.some(text => /^Elo \d+ \(\d+%\)$/.test(text)));
                record();

                instance.suggestionMix.selection = null;
                pip.updatePipData({ calculationTimeElapsed: 5432 }, instance, 'default');
                await waitFor(() => window.pipTexts.some(text => text.includes('5.4s')));
                record();

                instance.suggestionMix.selection = { ...selection, profile: 'slow' };
                instance.gameStateHistory.length = historyLength;
                row.dataset.feedbackText = 'Blank stats fixture';
                pip.updatePipFeedback(instance);
                await waitFor(() => window.pipTexts.includes('Blank stats fixture'));
                assertNoStats();
                record();

                config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')].learningMode = true;
                variables.learningMode = true;
                instance.suggestionMix.selection = { ...selection, profile: 'default' };
                row.dataset.feedbackText = 'Played e4 (+0.2)\nBest d4 (+0.4)';
                instance.gameStateHistory.push(...[7, 8].map(loss => ({
                    fen: { full: instance.currentFen },
                    feedback: { slow: '👍' }, feedbackLoss: { slow: loss }
                })));
                await USERSCRIPT.setValue('AcasConfig', config);
                await pip.syncPictureInPicture();
                pip.updatePipFeedback(instance);
                await waitFor(() => window.pipTexts.includes('Played e4')
                    && window.pipTexts.includes('Best d4')
                    && window.pipTexts.includes('👍2')
                    && window.pipTexts.some(text => /^Elo \d+ \(\d+%\)$/.test(text)));
                if(!window.pipTexts.includes('Slow') || window.pipPanels.length !== 2
                    || window.pipPanels[0].texts.includes('Played e4')
                    || !window.pipPanels[1].texts.includes('Played e4')) {
                    throw new Error('Learning feedback must appear in its own section below the mix');
                }
                const suggestionHeight = window.pipPanels[0].height;
                const textLearningHeight = window.pipCanvas.height;
                instance.displayFen = instance.currentFen;
                config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')].pipBoard = true;
                await USERSCRIPT.setValue('AcasConfig', config);
                await pip.syncPictureInPicture();
                await waitFor(() => window.pipCanvas.height > textLearningHeight
                    && window.pipTexts.includes('Played e4'));
                if(window.pipPanels[0].height !== suggestionHeight
                    || window.pipPanels.length !== 2) {
                    throw new Error('The learning board must not resize the suggestion-mix section');
                }
                const learningHeight = window.pipCanvas.height;
                row.dataset.waitingForMove = 'true';
                row.dataset.feedbackText = 'Learning prompt fixture';
                pip.updatePipFeedback(instance);
                await waitFor(() => window.pipTexts.includes('Learning prompt fixture'));
                if(window.pipCanvas.height !== learningHeight || window.pipTexts.includes('👍2')
                    || instance.suggestionMix.selection.profile !== 'default') {
                    throw new Error('Learning feedback must retain the mixed move and layout while waiting');
                }
                return frames;
            } finally {
                row.remove();
                instance.gameStateHistory.length = historyLength;
                await USERSCRIPT.setValue('AcasConfig', JSON.parse(savedConfig));
                Object.assign(variables, savedVariables);
                variables.learningMode = savedLearningMode;
                instance.displayFen = savedDisplayFen;
                instance.suggestionMix.selection = selection;
                await pip.syncPictureInPicture();
                pip.updatePipFeedback(instance);
                if(frames.length) await waitFor(() => window.pipCanvas.height < frames[0][1]);
            }
            function assertNoStats() {
                if(window.pipTexts.some(text => /^Elo \d+/.test(text))) {
                    throw new Error('Unavailable Elo estimates must leave a blank row');
                }
            }
        });
        reservedPip.forEach(dimensions => assert.deepEqual(dimensions, reservedPip[0],
            'Mixed PiP must reserve enabled footer rows before results, between profiles and while waiting'));
        assert.match(arrows[0].shapeConfig.style, /#123456/);
        assert.equal(arrows[0].isOpponent, undefined);
        assert.ok(shapes.some(shape => shape.shapeType === 'rectangle'), 'Partial hints stay visible');
        await assertMixedPipAndSpeech();
        const speechesBeforeRedraw = await gui.evaluate(() => window.spokenMoves);

        const before = await page.evaluate(() => window.board.hints.moves);
        await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            await Promise.all(Object.keys(instance.pV).map(profile => instance.refreshHints(profile)));
        });
        assert.deepEqual(await page.evaluate(() => window.board.hints.moves), before);
        const automaticPicks = await page.evaluate(() => window.markingPackets.filter(entry =>
            entry.shapeType === 'arrow' && !entry.isFuture && !entry.isOpponent && !entry.suppressAutoMove).length);
        assert.equal(automaticPicks, 1, 'Only the first delivered pick may trigger Auto Move');
        assert.deepEqual(await gui.evaluate(() => window.spokenMoves), speechesBeforeRedraw,
            'Redraws must not repeat TTS');

        const selectedProfile = await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            const profile = instance.suggestionMix.selection.profile;
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles[GET_PROFILE_STORAGE_KEY(profile)].displayMovesOnExternalSite = false;
            await USERSCRIPT.setValue('AcasConfig', config);
            await instance.refreshHints(profile);
            return profile;
        });
        await page.waitForFunction(() => window.board.hints.moves.length === 0);
        assert.equal(await gui.evaluate(() =>
            Object.values(window.AcasInstances[0].instance.pV)
                .flatMap(variables => variables.pipMoveShapes || [])
                .filter(shape => shape.shapeType === 'arrow').length), 1,
        'Turning external arrows off must keep the GUI pick');
        await gui.evaluate(async profile => {
            const instance = window.AcasInstances[0].instance;
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles[GET_PROFILE_STORAGE_KEY(profile)].displayMovesOnExternalSite = true;
            await USERSCRIPT.setValue('AcasConfig', config);
            await instance.refreshHints(profile);
        }, selectedProfile);
        await page.waitForFunction(() => window.board.hints.moves.length === 1);

        const cachedBeforeConcealment = await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            const cached = Object.fromEntries(Object.entries(instance.pV).map(([profile, variables]) =>
                [profile, structuredClone(variables.hintCandidates)]));
            APPLY_ASSISTANCE_CONCEALMENT(true);
            await instance.suggestionMix.render(true);
            APPLY_ASSISTANCE_CONCEALMENT(false);
            return cached;
        });
        await gui.waitForFunction(() => window.AcasInstances.every(entry =>
            Object.values(entry.instance.pV).every(variables => !variables.pendingMoveDisplay)));
        assert.deepEqual(await gui.evaluate(() =>
            Object.fromEntries(Object.entries(window.AcasInstances[0].instance.pV)
                .map(([profile, variables]) => [profile, variables.hintCandidates]))),
        cachedBeforeConcealment, 'Concealment must not replace original candidates with the mixed result');
        assert.deepEqual(await gui.evaluate(() => window.spokenMoves), speechesBeforeRedraw,
            'Revealing the retained mix must not repeat TTS');

        await gui.evaluate(() => {
            const instance = window.AcasInstances[0].instance;
            instance.openingBooks.set('default', {
                getMoves: () => [{ from: 'c2', to: 'c4', promotion: null }]
            });
        });
        await opener.click();
        await dialog.locator('input[data-key="suggestionMixPreferBook"]').check();
        await page.waitForFunction(() =>
            JSON.stringify(window.board.hints.moves) === JSON.stringify([['c2', 'c4', null]]));
        assert.equal(await gui.evaluate(() => {
            const instance = window.AcasInstances[0].instance;
            return Object.values(instance.pV).flatMap(variables => variables.bookMoveMarkings || []).length;
        }), 0, 'Preferred book moves replace full book markings with one primary arrow');
        await assertMixedPipAndSpeech(false);
        const nextFen = await page.evaluate(async () => {
            const { Chess } = await import('/A.C.A.S/app/assets/engines/libraries/chessjs/chess.js');
            const chess = new Chess();
            chess.move('e4');
            window.board.setPosition({ fen: chess.fen(), turn: 'b' });
            chess.move('e5');
            window.board.setPosition({ fen: chess.fen(), turn: 'w' });
            return chess.fen();
        });
        await gui.waitForFunction(fen => {
            const instance = window.AcasInstances[0].instance;
            return instance.currentFen === fen && instance.suggestionMix.selection?.fen === fen
                && instance.suggestionMix.selection.delivered;
        }, nextFen);
        await assertMixedPipAndSpeech();
        const bookOnlyCache = await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            const cached = instance.pV.default.hintCandidates;
            instance.pV.default.hintCandidates = null;
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles.default.suggestPawn = false;
            await USERSCRIPT.setValue('AcasConfig', config);
            await instance.refreshHints('default');
            return cached;
        });
        await page.waitForFunction(() =>
            JSON.stringify(window.board.hints.moves) !== JSON.stringify([['c2', 'c4', null]]));
        await gui.evaluate(async cached => {
            const instance = window.AcasInstances[0].instance;
            instance.pV.default.hintCandidates = cached;
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles.default.suggestPawn = true;
            await USERSCRIPT.setValue('AcasConfig', config);
            await instance.refreshHints('default');
        }, bookOnlyCache);
        await page.waitForFunction(() =>
            JSON.stringify(window.board.hints.moves) === JSON.stringify([['c2', 'c4', null]]));
        await dialog.locator('input[data-key="suggestionMixPreferBook"]').uncheck();
        await gui.waitForFunction(() =>
            window.AcasInstances[0].instance.suggestionMix.settings.get('default')?.preferBook === false);
        assert.equal(await page.evaluate(() => window.board.hints.moves.length), 1);
        await dialog.locator('.floaty-close-btn').click();

        await opener.click();
        await mode.click();
        await mode.locator('..').locator('[data-value="off"]').click();
        await gui.waitForFunction(() =>
            window.AcasInstances[0].instance.suggestionMix.settings.get('default')?.mode === 'off');
        await dialog.locator('.floaty-close-btn').click();
        await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            const config = await USERSCRIPT.getValue('AcasConfig');
            Object.assign(config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')], {
                suggestionMixMode: 'off', suggestionMixShared: false, bookMoveOpacity: 90,
                dynamicSettings: { suggestionMixMode: {
                    enabled: true, variable: 'pieceCount', interpolation: 'step',
                    values: ['off', 'books', 'all'], points: [{ x: 0, y: 1 }, { x: 32, y: 1 }]
                } }
            });
            Object.assign(config.global.profiles[GET_PROFILE_STORAGE_KEY('target')], {
                suggestionMixMode: 'all', suggestionMixShared: false, hintDetail: 'full'
            });
            await USERSCRIPT.setValue('AcasConfig', config);
            instance.openingBooks.set('slow', { getMoves: () => [
                { from: 'c2', to: 'c4', weight: 100 },
                { from: 'g2', to: 'g4', weight: 0 }
            ] });
            await instance.syncDynamicSettings();
            await instance.refreshHints('default');
            await instance.refreshHints('slow');
            await instance.suggestionMix.render(true);
        });
        await gui.waitForFunction(() => {
            const instance = window.AcasInstances[0].instance;
            const full = profile => (instance.pV[profile].pipHints?.moveObjects || [])
                .filter(move => !move.isFuture && move.hintDetail === 'full');
            return full('default').length > 1 && full('slow').length > 1
                && full('target').length === 1 && instance.pV.slow.bookMoveMarkings.length === 1;
        });
        const independent = await gui.evaluate(() => {
            const instance = window.AcasInstances[0].instance;
            return { groups: [...instance.suggestionMix.selections.keys()],
                booksOnlyHasEnginePick: (instance.pV.slow.pipHints?.moveObjects || [])
                    .some(move => move.suggestionMix) };
        });
        assert.deepEqual(independent.groups.sort(), ['profile:slow', 'profile:target']);
        assert.equal(independent.booksOnlyHasEnginePick, false);
        await gui.evaluate(async () => {
            const instance = window.AcasInstances[0].instance;
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')].suggestionMixShared = true;
            config.global.profiles[GET_PROFILE_STORAGE_KEY('target')].suggestionMixShared = true;
            await USERSCRIPT.setValue('AcasConfig', config);
            const random = Math.random;
            Math.random = () => 0;
            try {
                await instance.syncDynamicSettings();
                await instance.suggestionMix.render(true);
            } finally {
                Math.random = random;
            }
        });
        await gui.waitForFunction(() => {
            const instance = window.AcasInstances[0].instance;
            return instance.suggestionMix.selections.size === 1
                && instance.suggestionMix.selection?.profile === 'slow'
                && !instance.pV.target.pipHints.moveObjects.some(move => move.hintDetail === 'full')
                && instance.pV.default.pipHints.moveObjects.filter(move => move.hintDetail === 'full').length > 1;
        });
        await gui.evaluate(async () => {
            const config = await USERSCRIPT.getValue('AcasConfig');
            config.global.profiles[GET_PROFILE_STORAGE_KEY('slow')].dynamicSettings.suggestionMixMode
                .points.forEach(point => { point.y = 2; });
            await USERSCRIPT.setValue('AcasConfig', config);
            await window.AcasInstances[0].instance.syncDynamicSettings();
        });
        await gui.waitForFunction(() => {
            const instance = window.AcasInstances[0].instance;
            const full = profile => instance.pV[profile].pipHints.moveObjects
                .filter(move => !move.isFuture && move.hintDetail === 'full').length;
            return instance.suggestionMix.handles('slow') && full('slow') + full('target') === 1
                && instance.pV.slow.bookMoveMarkings.length === 0 && full('default') > 1;
        });
        await gui.evaluate(async () => {
            const config = await USERSCRIPT.getValue('AcasConfig');
            for(const profile of Object.values(config.global.profiles)) {
                profile.suggestionMixMode = 'off';
                if(profile.dynamicSettings) delete profile.dynamicSettings.suggestionMixMode;
            }
            await USERSCRIPT.setValue('AcasConfig', config);
            await window.AcasInstances[0].instance.syncDynamicSettings();
        });
        await page.waitForFunction(() => window.board.hints.moves.length > 1);
        await gui.waitForFunction(() => window.pipTexts?.includes('Slow') && window.pipTexts.includes('Target'));
        assert.equal(await gui.evaluate(() => window.pipTexts.includes('Funneling')), false,
            'Disabling the mix restores individual PiP profile sections');
        const config = await gui.evaluate(() => JSON.parse(localStorage.getItem('gm:AcasConfig')));
        assert.equal(config.global.suggestionMix, undefined);
        assert.ok(Object.values(config.global.profiles).every(profile => profile.suggestionMixMode === 'off'));
        assert.ok(Object.values(config.global.profiles).every(profile => profile.suggestionMix === undefined));
        assert.deepEqual(errors, []);
        await page.evaluate(() => window.board.destroy());
        await gui.setViewportSize({ width: 390, height: 844 });
        await gui.evaluate(() => localStorage.setItem('selectedLanguage', 'fi'));
        await gui.reload();
        await gui.waitForFunction(() =>
            document.getElementById('suggestion-mix-title').textContent === 'Suppiloi');
        await opener.click();
        assert.equal(await dialog.locator('.floaty-close-btn').textContent(), '💾');
        await openMixInMode('all');
        await assertPercentageControls();
        assert.equal(await dialog.locator('[data-mix-category="alternative"]').inputValue(), '100');
        const fits = await dialog.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            return bounds.left >= 0 && bounds.right <= innerWidth
                && element.scrollWidth <= element.clientWidth;
        });
        assert.equal(fits, true, 'The translated popup must fit a mobile viewport');
    } finally {
        await context.close();
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
