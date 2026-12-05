import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

let server, url, browser;
before(async () => {
    ({ server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' }));
    browser = await chromium.launch();
});
after(async () => {
    await browser?.close();
    if(server) await new Promise(resolve => server.close(resolve));
});

async function openApp(t, { mobile = false, supported = true } = {}) {
    const context = await browser.newContext(mobile ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } });
    t.after(() => context.close());
    await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
    await context.addInitScript(({ supported }) => {
        window.captureRequests = 0;
        window.settingsReady = false;
        document.addEventListener('acas-settings-updated', () => { window.settingsReady = true; });
        Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
            configurable: true,
            value: supported ? async () => {
                window.captureRequests++;
                throw new DOMException('A user gesture is required', 'InvalidStateError');
            } : undefined
        });
        window.installFlashes = 0;
        new MutationObserver(() => {
            const install = document.getElementById('install-notification');
            if(install && !install.classList.contains('hidden')) window.installFlashes++;
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    }, { supported });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, [], 'no unhandled browser errors'));
    await page.goto(`${url}/app/`);
    return { page, context };
}

async function waitForSettings(page) {
    await page.waitForFunction(() => window.settingsReady);
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
}

async function seedSettings(page, config) {
    await page.locator('#tos-container:not(.hidden)').waitFor();
    await page.evaluate(async config => {
        await USERSCRIPT.setValue('isTosAccepted', true);
        await USERSCRIPT.setValue('acasGhostWelcomePending', false);
        if(config) await USERSCRIPT.setValue('AcasConfig', config);
    }, config);
    await page.reload();
    await waitForSettings(page);
}

for(const stylesheetFailures of [0, 2]) test(`piece images recover with ${stylesheetFailures} stylesheet failures without reloading the board`, { timeout: 30000 }, async t => {
    const context = await browser.newContext();
    t.after(() => context.close());
    let stylesheetRequests = 0, imageRequests = 0;
    await context.route('**/theme-staunty.css*', route =>
        ++stylesheetRequests <= stylesheetFailures ? route.abort() : route.continue());
    await context.route('**/pieces/staunty/wP.svg*', route =>
        ++imageRequests <= 1 ? route.abort() : route.continue());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${url}/app/`);
    await page.waitForFunction(() => typeof RESOLVE_CHESS_FONT === 'function' && window.ChessgroundX, null, { timeout: 5000 });
    await page.evaluate(async () => {
        const { default: AcasInstance } = await import('./assets/js/AcasInstance.js');
        const instance = Object.create(AcasInstance.prototype);
        instance.instanceElem = document.createElement('section');
        instance.instanceElem.innerHTML = '<div class="chessboard-components staunty"><div class="cg-wrap chessground-x"></div></div>';
        const container = instance.instanceElem.firstElementChild;
        container.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:320px;z-index:99999;background:white';
        document.body.append(instance.instanceElem);
        const ground = ChessgroundX(container.firstElementChild, {
            fen: '8/8/8/8/8/8/P7/8 w - - 0 1',
            animation: { enabled: false }
        });
        window.pieceTest = { instance, ground };
    });
    const piece = page.locator('section > .chessboard-components piece.p-piece.white');
    await piece.waitFor({ timeout: 5000 });
    const missing = await piece.screenshot();
    await page.evaluate(() => pieceTest.instance.setChessFont('Staunty'));
    await page.waitForFunction(() => {
        const piece = document.querySelector('section > .chessboard-components piece.p-piece.white');
        return piece && getComputedStyle(piece).backgroundImage.includes('blob:');
    }, null, { timeout: 10000 });
    await page.evaluate(async () => {
        const piece = document.querySelector('section > .chessboard-components piece.p-piece.white');
        const image = new Image();
        image.src = getComputedStyle(piece).backgroundImage.slice(5, -2);
        await image.decode();
    });
    assert.notDeepEqual(await piece.screenshot(), missing, 'the recovered image is actually painted');
    assert.ok(stylesheetRequests > stylesheetFailures, 'failed stylesheet retried');
    assert.ok(imageRequests > 1, 'failed image retried');
    for(const font of ['Merida', 'Cburnett', 'Letters']) {
        await page.evaluate(font => {
            pieceTest.instance.setChessFont(font);
            pieceTest.ground.set({ fen: '8/8/8/8/8/8/Q7/8 w - - 0 1' });
        }, font);
        await page.waitForFunction(font => {
            const piece = document.querySelector('section > .chessboard-components piece.q-piece.white');
            return piece && piece.closest(`.${font.toLowerCase()}`)
                && getComputedStyle(piece).backgroundImage.includes(font === 'Letters' ? 'data:' : 'blob:');
        }, font);
        await page.evaluate(async () => {
            const piece = document.querySelector('section > .chessboard-components piece.q-piece.white');
            const image = new Image();
            image.src = getComputedStyle(piece).backgroundImage.slice(5, -2);
            await image.decode();
        });
    }
    assert.deepEqual(errors, [], 'no unhandled errors during recovery or font changes');
});

test('all languages have short mode guidance with both installation links', async () => {
    const meta = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    const english = JSON.parse(await readFile(new URL('../assets/i18n/us.json', import.meta.url), 'utf8')).translations.screenOnly;
    for(const [code] of meta.availableLanguages) {
        const text = JSON.parse(await readFile(new URL(`../assets/i18n/${code}.json`, import.meta.url), 'utf8')).translations.screenOnly;
        assert.deepEqual(Object.keys(text), Object.keys(english), code);
        for(const [key, value] of Object.entries(text)) {
            assert.ok(value.trim(), `${code} ${key}`);
            if(key !== 'tos') assert.doesNotMatch(value.replaceAll('A.C.A.S', ''), key === 'welcome' ? /[—;|]/u : /[—;:.|]/u, `${code} ${key}`);
        }
        for(const placeholder of ['{userscript}', '{server}'])
            assert.equal(text.welcome.split(placeholder).length, 2, code);
    }
});

for(const mobile of [false, true]) {
    test(`standalone terms welcome and automatic capture ${mobile ? 'mobile' : 'desktop'}`, { timeout: 60000 }, async t => {
        const { page } = await openApp(t, { mobile });
        await page.locator('#tos-container:not(.hidden)').waitFor();
        await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#install-notification').isVisible(), false);
        assert.equal(await page.locator('#tos-continue-button').isDisabled(), true);
        const english = JSON.parse(await readFile(new URL('../assets/i18n/us.json', import.meta.url), 'utf8'));
        assert.equal(await page.locator('.tos-description').textContent(), english.translations.screenOnly.tos);
        assert.equal(await page.evaluate(() => captureRequests), 0);
        await page.locator('#tos-checkbox').check();
        await page.locator('#tos-continue-button').click();
        await page.waitForURL(/\?t=/);
        await page.locator('#ghost-welcome[open]').waitFor();
        await waitForSettings(page);
        const welcome = page.locator('[data-screen-only-welcome]');
        assert.equal(await welcome.isVisible(), true);
        assert.equal(await welcome.locator('[data-screen-only-link="userscript"]').getAttribute('href'),
            'https://greasyfork.org/en/scripts/459137');
        assert.equal(await welcome.locator('[data-screen-only-link="server"]').getAttribute('href'),
            'https://github.com/Psyyke/A.C.A.S/releases');
        assert.equal(await page.locator('#see-supported-sites-btn').isVisible(), false);
        assert.equal(await page.title(), 'Chess Analysis with A.C.A.S');
        assert.equal(await page.evaluate(() => captureRequests), 0, 'capture waits for the welcome dialog');
        await page.locator('[data-ghost-welcome-dismiss]').click();
        await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => captureRequests), 0, 'no automatic capture right after accepting the terms');
        await page.locator('#screen-board-btn').click();
        await page.waitForFunction(() => captureRequests === 1);
        await page.getByText('Press Screenshare to choose your board', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => installFlashes), 0);
        const banner = page.locator('#screen-only-banner');
        const bounds = await banner.boundingBox();
        assert.equal(bounds.x, 0);
        assert.equal(Math.round(bounds.width), Math.round((await page.locator('#acas-header').boundingBox()).width));
        assert.ok(bounds.height <= (mobile ? 120 : 60), JSON.stringify(bounds));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator('[data-screen-only-dismiss]').click();
        await banner.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('.greasyfork-button').getAttribute('href'), 'https://greasyfork.org/en/scripts/459137');
        assert.equal(await page.locator('.greasyfork-button .bi-download').count(), 1);
        await page.reload();
        await waitForSettings(page);
        await page.waitForFunction(() => captureRequests === 1);
        await banner.waitFor({ state: 'visible' });
        assert.equal(await page.locator('#ghost-welcome').isVisible(), false);
        await page.locator('[data-screen-only-dismiss]').click();
        await banner.waitFor({ state: 'hidden' });
        await page.reload();
        await waitForSettings(page);
        await page.waitForFunction(() => captureRequests === 1);
        assert.equal(await banner.isVisible(), false, 'banner waits 30 days after the reminder');
        assert.equal(await page.locator('.greasyfork-button .bi-download').count(), 1);
        assert.equal(await page.evaluate(() => installFlashes), 0);
    });
}

test('unsupported capture keeps the installation flow without requesting storage', { timeout: 30000 }, async t => {
    const { page } = await openApp(t, { mobile: true, supported: false });
    await page.locator('#install-notification:not(.hidden)').waitFor();
    assert.equal(await page.locator('#tos-container').isVisible(), false);
    assert.equal(await page.locator('#screen-only-banner').isVisible(), false);
    assert.equal(await page.evaluate(() => captureRequests), 0);
    assert.equal(await page.evaluate(() => window.ACAS_SCREENSHARE_ONLY), undefined);
});

test('minimal mode follows every language and fits a narrow mobile screen', { timeout: 120000 }, async t => {
    const { page } = await openApp(t, { mobile: true });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('#tos-container:not(.hidden)').waitFor();
    await page.evaluate(async () => USERSCRIPT.setValue('isTosAccepted', true));
    await page.reload();
    await page.locator('#ghost-welcome[open]').waitFor();
    await waitForSettings(page);
    const meta = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    for(const [code, name] of meta.availableLanguages) {
        const locale = JSON.parse(await readFile(new URL(`../assets/i18n/${code}.json`, import.meta.url), 'utf8'));
        const text = locale.translations.screenOnly;
        await page.locator(`.dropdown-item[title="${name} (${code})"]`).first().evaluate(element => element.click());
        await page.waitForFunction(title => document.title === title, text.title);
        assert.equal(await page.locator('[data-screen-only-welcome]').textContent(),
            text.welcome.replace('{userscript}', text.userscript).replace('{server}', text.server), code);
        assert.equal(await page.locator('#screen-only-banner > span').textContent(),
            text.banner.replace('{userscript}', text.install).replace('{server}', text.server), code);
        assert.equal(await page.locator('.tos-description').textContent(), text.tos, code);
        const layout = await page.evaluate(() => {
            const welcome = document.getElementById('ghost-welcome');
            const content = welcome.querySelector('.ghost-welcome-content');
            const banner = document.getElementById('screen-only-banner');
            const rect = welcome.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                width: innerWidth, height: innerHeight, bannerHeight: banner.offsetHeight,
                overflow: content.scrollWidth > content.clientWidth || banner.scrollWidth > banner.clientWidth };
        });
        assert.ok(layout.left >= 0 && layout.right <= layout.width
            && layout.top >= 0 && layout.bottom <= layout.height && !layout.overflow, `${code} ${JSON.stringify(layout)}`);
        assert.ok(layout.bannerHeight <= 130, `${code} ${JSON.stringify(layout)}`);
        if(['arab', 'ir', 'il'].includes(code))
            assert.equal(await page.locator('[data-screen-only-welcome]').getAttribute('dir'), 'rtl', code);
    }
});

test('disabled settings preserve imported choices while screen analysis ignores moves on demand', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    const config = { global: { chessEngineProfile: 'default', isUserscriptGhost: false, profiles: { default: {
        movesOnDemand: true, alwaysMyTurn: true, autoMove: true, engineElo: 1712,
        dynamicSettings: { movesOnDemand: { enabled: true, variable: 'pieceCount', points: [{ x: 32, y: 1 }] } }
    } } } };
    await seedSettings(page, config);
    for(const key of ['movesOnDemand', 'alwaysMyTurn', 'autoMove', 'renderOnExternalSite']) {
        const input = page.locator(`input[data-key="${key}"]`);
        assert.equal(await input.isDisabled(), true, key);
        assert.equal(await input.evaluate(element => element.closest('.custom-input').inert), true, key);
        assert.equal(await input.evaluate(element => getComputedStyle(element.closest('.custom-input')).filter), 'blur(2px)', key);
    }
    const demand = page.locator('input[data-key="movesOnDemand"]');
    assert.equal(await demand.isChecked(), true);
    await demand.evaluate(element => element.click());
    assert.equal(await demand.isChecked(), true);
    const values = await page.evaluate(async () => ({
        saved: (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default,
        effective: await GET_GM_CFG_VALUE('movesOnDemand', 'screen-test', 'default'),
        profile: (await GET_PROFILE_FOR_INSTANCE('default', 'screen-test')).config.movesOnDemand
    }));
    assert.equal(values.saved.movesOnDemand, true);
    assert.equal(values.saved.autoMove, true);
    assert.equal(values.effective, false);
    assert.equal(values.profile, false);
    const elo = page.locator('input[data-key="engineElo"]');
    await elo.evaluate(element => { element.value = '1850'; element.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(async () => (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.engineElo === 1850);
    await page.reload();
    await waitForSettings(page);
    assert.equal(await elo.inputValue(), '1850');
    assert.equal(await demand.isChecked(), true);

    await page.locator('[data-key="ghostScreenOverlay"]').evaluate(element => element.click());
    await page.waitForFunction(() => !document.querySelector('input[data-key="renderOnExternalSite"]').disabled);
    assert.equal(await page.locator('input[data-key="displayMovesOnExternalSite"]').isDisabled(), false);
    // Server board presses drive Moves On Demand, so drawing on screen makes it usable without the userscript.
    assert.equal(await demand.isDisabled(), false);
    assert.equal(await page.evaluate(() => GET_GM_CFG_VALUE('movesOnDemand', 'screen-test', 'default')), true);
    await page.locator('[data-key="ghostScreenOverlay"]').evaluate(element => element.click());
    await page.waitForFunction(() => document.querySelector('input[data-key="renderOnExternalSite"]').disabled);
    assert.equal(await demand.isDisabled(), true);
});

test('a standalone screen session analyzes a real position with saved moves on demand enabled', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: { default: {
        engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100,
        movesOnDemand: true, onlyCalculateOwnTurn: false
    } } } });
    await page.evaluate(async () => {
        const { ScreenBoardSession } = await import('./assets/js/screenBoard/session.js');
        const fen = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R w - - 0 1';
        window.testScreenSession = new ScreenBoardSession(() => {});
        window.testScreenSession.receive({
            type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]]
        });
    });
    await page.waitForFunction(() => {
        const instance = window.AcasInstances.find(entry => entry.domain === 'Screenshare')?.instance;
        const profile = instance?.pV?.default;
        return profile?.engineSettingsReady && profile.activeGuiMoveMarkings?.length > 0;
    }, null, { timeout: 30000 });
    assert.equal(await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.movesOnDemand), true);
    await page.evaluate(() => window.testScreenSession.close());
    await page.waitForFunction(() => !window.AcasInstances.some(entry => entry.domain === 'Screenshare'));
});

test('removing a profile stays removed after reload while other profiles keep their settings', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await page.locator('#tos-container:not(.hidden)').waitFor();
    const keys = await page.evaluate(() => ['default', 'extra', 'spare'].map(name => GET_PROFILE_STORAGE_KEY(name)));
    const [main, extra, spare] = keys;
    await seedSettings(page, { global: { chessEngineProfile: main, profileOrder: [spare, main, extra], profiles: {
        [main]: { engineElo: 1500 }, [extra]: { engineElo: 1700 }, [spare]: { engineElo: 1900 }
    } } });
    page.on('dialog', dialog => dialog.accept());
    const stored = () => page.evaluate(async () => Object.keys((await USERSCRIPT.getValue('AcasConfig')).global.profiles).sort());
    await page.locator(`.profile-tab[data-value="${extra}"] .profile-removal-button`).evaluate(element => element.click());
    await page.waitForFunction(async extra => !(await USERSCRIPT.getValue('AcasConfig')).global.profiles[extra], extra);
    // Let the follow-up tab switch and its setting saves settle before reloading.
    await page.waitForTimeout(1000);
    assert.deepEqual(await stored(), [main, spare].sort());
    await page.reload();
    await waitForSettings(page);
    assert.deepEqual(await page.locator('.profile-tab').evaluateAll(tabs => tabs.map(tab => tab.dataset.value).sort()), [main, spare].sort());
    assert.deepEqual(await stored(), [main, spare].sort());
    assert.equal(await page.evaluate(async spare => (await USERSCRIPT.getValue('AcasConfig')).global.profiles[spare].engineElo, spare), 1900);
});

test('profile creation and removal update running screen analysis without orphan engines', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: { default: {
        engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100, onlyCalculateOwnTurn: false
    } } } });
    await page.evaluate(async () => {
        const { ScreenBoardSession } = await import('./assets/js/screenBoard/session.js');
        const fen = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R w - - 0 1';
        window.profileSession = new ScreenBoardSession(() => {});
        window.profileSession.receive({ type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]] });
    });
    await page.waitForFunction(() => window.AcasInstances[0]?.instance.pV.default?.engineSettingsReady);
    for(let iteration = 0; iteration < 2; iteration++) {
        page.once('dialog', dialog => dialog.accept('Live engine'));
        await page.locator('#add-new-profile-button').evaluate(element => element.click());
        await page.waitForFunction(() => window.AcasInstances[0]?.instance.pV['Live engine']?.engineSettingsReady);
        const key = await page.evaluate(() => GET_PROFILE_STORAGE_KEY('Live engine'));
        page.once('dialog', dialog => dialog.accept());
        await page.locator(`.profile-tab[data-value="${key}"] .profile-removal-button`).evaluate(element => element.click());
        await page.waitForFunction(() => {
            const instance = window.AcasInstances[0]?.instance;
            return instance && !instance.pV['Live engine'] && instance.engines.every(engine => engine.profileName === 'default');
        });
        assert.equal(await page.evaluate(() => window.AcasInstances[0].instance.pV.default.engineSettingsReady), true);
    }
    await page.evaluate(() => window.profileSession.close());
});

test('screen sessions retire external engines on restart engine changes and stop', { timeout: 60000 }, async t => {
    const { page, context } = await openApp(t);
    const alive = new Set(), closes = [];
    await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(message => {
        const { type, msg } = JSON.parse(message);
        if(type === 'getEngines') socket.send(JSON.stringify({ type: 'enginesList', msg: [
            { engineId: 'native-a', name: 'Native A', path: 'a.exe' },
            { engineId: 'native-b', name: 'Native B', path: 'b.exe' }
        ] }));
        if(type === 'uci') {
            const key = JSON.stringify([msg.engineId, msg.profileName, msg.instanceId]);
            alive.add(key);
            const reply = line => socket.send(JSON.stringify({ type: 'uci', msg: { ...msg, line, optionsRestored: true } }));
            if(msg.command === 'uci') {
                reply('id name Test native engine');
                reply('option name Hash type spin default 16 min 1 max 1024');
                reply('uciok');
            } else if(msg.command === 'isready') reply('readyok');
            else if(msg.command.startsWith('go ')) reply('bestmove e2e4');
        }
        if(type === 'closeEnginesByIdentifier') {
            closes.push(msg);
            for(const key of alive) {
                const values = JSON.parse(key);
                if(msg.type === 'identifierKey' ? key === msg.identifier
                    : values[['engineId', 'profileName', 'instanceId'].indexOf(msg.type)] === msg.identifier)
                    alive.delete(key);
            }
        }
    }));
    await page.locator('#tos-container:not(.hidden)').waitFor();
    const second = await page.evaluate(() => GET_PROFILE_STORAGE_KEY('Second'));
    const engine = { engineEnabled: true, useExternalChessEngine: true, externalChessEngine: 'native-a',
        maxMovetime: 100, onlyCalculateOwnTurn: false };
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: { default: engine, [second]: { ...engine } } } });
    await page.waitForFunction(() => window.wsConnectionOpen && document.querySelectorAll('#external-engine-dropdown .dropdown-item').length === 2);
    await page.evaluate(async () => {
        const { ScreenBoardSession } = await import('./assets/js/screenBoard/session.js');
        const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        window.externalSession = new ScreenBoardSession(() => {});
        window.externalSession.receive({ type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]] });
    });
    const ready = () => page.waitForFunction(() => {
        const instance = window.AcasInstances[0]?.instance;
        return instance && Object.keys(instance.pV).length === 2
            && Object.values(instance.pV).every(profile => profile.engineSettingsReady);
    });
    const waitForCount = async count => {
        const until = Date.now() + 5000;
        while(alive.size !== count && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(alive.size, count, JSON.stringify([...alive]));
    };
    await ready();
    await waitForCount(2);
    const oldID = await page.evaluate(() => window.externalSession.instance.instanceID);
    await page.evaluate(() => window.externalSession.restart());
    await page.waitForFunction(id => window.externalSession.instance?.instanceID !== id && window.externalSession.instance, oldID);
    await ready();
    await waitForCount(2);
    assert.ok([...alive].every(key => JSON.parse(key)[2] !== oldID), 'the old capture owns no idle engines');
    await page.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const input = document.querySelector('input[data-key="externalChessEngine"]');
        input.value = 'native-b';
        await saveSetting(input, true, { type: 'global', instanceID: null, profileID: 'default' });
    });
    await page.waitForFunction(() => window.externalSession.instance?.pV.default?.externalChessEngine === 'native-b'
        && window.externalSession.instance.pV.default.engineSettingsReady);
    await waitForCount(2);
    assert.deepEqual([...alive].map(key => JSON.parse(key).slice(0, 2)).sort(),
        [['native-a', 'Second'], ['native-b', 'default']]);
    await page.evaluate(() => window.externalSession.close());
    await waitForCount(0);
    assert.ok(closes.length >= 5, 'restart replacement and stop each retire the old process');
});

test('switching a profile between external and browser engines works live without a reload', { timeout: 60000 }, async t => {
    const { page, context } = await openApp(t);
    const alive = new Set();
    let connections = 0;
    await context.routeWebSocket('ws://localhost:2800/', socket => {
        connections++;
        socket.onMessage(message => {
            const { type, msg } = JSON.parse(message);
            if(type === 'getEngines') socket.send(JSON.stringify({ type: 'enginesList', msg: [
                { engineId: 'native-a', name: 'Native A', path: 'a.exe' }
            ] }));
            if(type === 'uci') {
                alive.add(JSON.stringify([msg.engineId, msg.profileName, msg.instanceId]));
                const reply = line => socket.send(JSON.stringify({ type: 'uci', msg: { ...msg, line, optionsRestored: true } }));
                if(msg.command === 'uci') { reply('id name Test native engine'); reply('uciok'); }
                else if(msg.command === 'isready') reply('readyok');
                else if(msg.command.startsWith('go ')) reply('bestmove e2e4');
            }
            if(type === 'closeEnginesByIdentifier') for(const key of alive) {
                const values = JSON.parse(key);
                if(msg.type === 'identifierKey' ? key === msg.identifier
                    : values[['engineId', 'profileName', 'instanceId'].indexOf(msg.type)] === msg.identifier) alive.delete(key);
            }
        });
    });
    await page.locator('#tos-container:not(.hidden)').waitFor();
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: { default: {
        engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100, onlyCalculateOwnTurn: false } } } });
    const dialogs = [];
    page.on('dialog', dialog => { dialogs.push(dialog.type()); dialog.dismiss(); });
    await page.evaluate(async () => {
        window.sameDocument = true;
        const { ScreenBoardSession } = await import('./assets/js/screenBoard/session.js');
        const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        window.liveSession = new ScreenBoardSession(() => {});
        window.liveSession.receive({ type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]] });
    });
    const engineReady = external => page.waitForFunction(external => {
        const variables = window.liveSession.instance?.pV.default;
        return variables?.engineSettingsReady && Boolean(variables.useExternalChessEngine) === external;
    }, external);
    await engineReady(false);
    assert.equal(connections, 0, 'browser engines leave the local server alone');
    const toggle = page.locator('input[data-key="useExternalChessEngine"]');
    await toggle.evaluate(input => input.click());
    await engineReady(true);
    assert.equal(await page.inputValue('input[data-key="externalChessEngine"]'), 'native-a');
    assert.equal(alive.size, 1);
    assert.equal(await page.locator('#chess-engine-dropdown').evaluate(elem => elem.classList.contains('blurred')), true);
    await toggle.evaluate(input => input.click());
    await engineReady(false);
    const until = Date.now() + 5000;
    while(alive.size && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(alive.size, 0, 'the external engine closes when switching back');
    assert.equal(await page.evaluate(() => window.sameDocument && Boolean(window.liveSession.instance)), true, 'no page reload');
    assert.equal(await page.locator('#chess-engine-dropdown').evaluate(elem => elem.classList.contains('blurred')), false);
    assert.deepEqual(dialogs, []);
    assert.equal(await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.useExternalChessEngine), false);
});

test('mobile numeric settings advertise integer and decimal keyboards without changing control types', { timeout: 60000 }, async t => {
    const { page } = await openApp(t, { mobile: true });
    await seedSettings(page);
    const numeric = await page.locator('input[data-between], input[data-spin], input[type="number"][data-key]').evaluateAll(inputs =>
        inputs.map(input => ({ key: input.dataset.key, mode: input.inputMode })));
    const signed = ['ghostScreenOffsetX', 'ghostScreenOffsetY'];
    assert.ok(numeric.length > 10);
    for(const input of numeric) {
        if(signed.includes(input.key)) assert.equal(input.mode, '', `${input.key} keeps the minus key`);
        else assert.ok(['numeric', 'decimal'].includes(input.mode), input.key);
    }
    assert.equal(await page.locator('input[data-key="moveDisplayDelay"]').getAttribute('inputmode'), 'numeric');
    assert.equal(await page.locator('input[data-key="concealAssistanceAutoDelayMs"]').getAttribute('inputmode'), 'numeric');
    const decimal = await page.evaluate(async () => {
        const { initializeSettingInputElem } = await import('./assets/js/gui/domInputs.js');
        const input = document.createElement('input');
        input.type = 'textfield';
        input.dataset.defaultValue = '0.5';
        input.dataset.between = '0-2';
        input.step = '0.05';
        initializeSettingInputElem(input);
        const numericOption = document.createElement('input');
        numericOption.type = 'textfield';
        numericOption.dataset.defaultValue = '1';
        numericOption.dataset.dynamicValueType = 'number';
        numericOption.dataset.uciOptionType = 'string';
        initializeSettingInputElem(numericOption);
        const signedSpin = document.createElement('input');
        signedSpin.type = 'textfield';
        signedSpin.dataset.defaultValue = '0';
        signedSpin.dataset.spin = 'true';
        signedSpin.dataset.between = '-100-100';
        signedSpin.dataset.dynamicValueType = 'number';
        initializeSettingInputElem(signedSpin);
        return { mode: input.inputMode, type: input.type, value: input.value, engineMode: numericOption.inputMode,
            signedMode: signedSpin.inputMode };
    });
    assert.deepEqual(decimal, { mode: 'decimal', type: 'text', value: '0.5', engineMode: 'decimal', signedMode: '' });
});

test('settings hydration only fills missing defaults and stale reads cannot overwrite a user edit', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: {
        default: { engineElo: 1712, enableAdvancedElo: true, chessEngine: 'maia2' }
    } } });
    const until = Date.now() + 5000;
    while(Date.now() < until && await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig'))
        .global.profiles.default.displayMovesOnExternalSite === undefined)) await page.waitForTimeout(25);
    const snapshot = await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig'));
    // The userscript reads stored values directly, so defaults it relies on must be saved.
    assert.equal(snapshot.global.profiles.default.displayMovesOnExternalSite, true);
    assert.equal(snapshot.global.profiles.default.engineElo, 1712);
    assert.equal(snapshot.global.profiles.default.enableAdvancedElo, true);
    assert.equal(Object.keys(snapshot.global.profiles.default).some(key => key.startsWith('DYNAMIC_')), false);
    await page.evaluate(async () => {
        const { loopThroughAndUpdateSettingsValues, saveSetting } = await import('./assets/js/gui/settings.js');
        const get = USERSCRIPT.getValue;
        const update = USERSCRIPT.updateValue;
        let readStarted;
        const reading = new Promise(resolve => { readStarted = resolve; });
        let writes = 0;
        USERSCRIPT.updateValue = (...args) => { writes++; return update(...args); };
        await loopThroughAndUpdateSettingsValues();
        await new Promise(resolve => setTimeout(resolve, 100));
        if(writes) throw new Error('Loading settings wrote to storage');
        USERSCRIPT.getValue = async key => {
            const value = await get(key);
            if(key === 'AcasConfig') {
                USERSCRIPT.getValue = get;
                await new Promise(resolve => { window.releaseSettingsRead = resolve; readStarted(); });
            }
            return value;
        };
        window.pendingHydration = loopThroughAndUpdateSettingsValues();
        await reading;
        const input = document.querySelector('input[data-key="engineElo"]');
        input.value = '1850';
        await saveSetting(input, true);
        window.releaseSettingsRead();
        await window.pendingHydration;
        if(input.value !== '1850') throw new Error('An outdated settings read replaced the edit');
        USERSCRIPT.updateValue = update;
    });
    snapshot.global.profiles.default.engineElo = 1850;
    assert.deepEqual(await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig')), snapshot);
    await page.reload();
    await waitForSettings(page);
    assert.equal(await page.locator('input[data-key="engineElo"]').inputValue(), '1850');
    assert.deepEqual(await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig')), snapshot);
    assert.equal(await page.evaluate(async () => GET_GM_CFG_VALUE('enableAdvancedElo', null, 'default')), false);
    assert.equal(await page.evaluate(async () => (await GET_PROFILE_FOR_INSTANCE('default', null)).config.enableAdvancedElo), false);
});

test('concurrent tabs preserve edits and cannot resurrect deleted profiles', { timeout: 60000 }, async t => {
    const { page, context } = await openApp(t);
    await seedSettings(page);
    const other = await context.newPage();
    await other.goto(`${url}/app/`);
    await waitForSettings(other);
    await Promise.all([page, other].map((tab, index) => tab.evaluate(async index => {
        const { updateConfig } = await import('./assets/js/misc/configStorage.js');
        await Promise.all(Array.from({ length: 12 }, (_, key) => updateConfig(config => {
            config.global[`concurrent${index}_${key}`] = key;
        })));
    }, index)));
    const config = await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig'));
    for(let tab = 0; tab < 2; tab++)
        for(let key = 0; key < 12; key++) assert.equal(config.global[`concurrent${tab}_${key}`], key);

    page.once('dialog', dialog => dialog.accept('Disposable'));
    await page.locator('#add-new-profile-button').evaluate(element => element.click());
    const key = await page.evaluate(() => GET_PROFILE_STORAGE_KEY('Disposable'));
    await page.locator(`.profile-tab[data-value="${key}"]`).waitFor();
    await other.locator(`.profile-tab[data-value="${key}"]`).waitFor();
    await other.locator(`.profile-tab[data-value="${key}"]`).evaluate(element => element.click());
    await other.waitForFunction(key => SETTING_FILTER_OBJ.profileID === key, key);
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('.profile-tab[data-value="default"] .profile-status-bubble').evaluate(element => element.click());
    await page.locator(`.profile-tab[data-value="${key}"] .profile-removal-button`).evaluate(element => element.click());
    assert.deepEqual(await page.evaluate(() => ({
        selected: document.querySelector('.profile-tab.selected-tab-item').dataset.value,
        owner: SETTING_FILTER_OBJ.profileID
    })), { selected: 'default', owner: 'default' });
    await other.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const update = USERSCRIPT.updateValue;
        USERSCRIPT.updateValue = async (...args) => {
            USERSCRIPT.updateValue = update;
            await new Promise(resolve => { window.releaseProfileSave = resolve; });
            return update(...args);
        };
        const elo = document.querySelector('input[data-key="engineElo"]');
        elo.value = '2100';
        window.pendingProfileSave = saveSetting(elo, true);
    });
    page.once('dialog', dialog => dialog.accept());
    await page.locator(`.profile-tab[data-value="${key}"] .profile-removal-button`).evaluate(element => element.click());
    await page.waitForFunction(async key => !(await USERSCRIPT.getValue('AcasConfig')).global.profiles[key], key);
    assert.equal(await other.evaluate(async () => {
        window.releaseProfileSave();
        return window.pendingProfileSave;
    }), false);
    await other.locator(`.profile-tab[data-value="${key}"]`).waitFor({ state: 'detached' });
    await other.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const elo = document.querySelector('input[data-key="engineElo"]');
        elo.value = '1950';
        await saveSetting(elo, true, { type: 'global', instanceID: null, profileID: 'default' });
    });
    await page.reload();
    await waitForSettings(page);
    const saved = await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig'));
    assert.equal(saved.global.profiles[key], undefined);
    assert.equal(saved.global.profiles.default.engineElo, 1950);
    for(let tab = 0; tab < 2; tab++)
        for(let key = 0; key < 12; key++) assert.equal(saved.global[`concurrent${tab}_${key}`], key);
});

test('dynamic curve saves preserve other edits and reject a removed profile', { timeout: 60000 }, async t => {
    const { page, context } = await openApp(t);
    await page.locator('#tos-container:not(.hidden)').waitFor();
    const profile = await page.evaluate(() => GET_PROFILE_STORAGE_KEY('Curves'));
    await seedSettings(page, { global: { chessEngineProfile: profile, profiles: {
        default: { engineElo: 1500 }, [profile]: { maxMovetime: 1000 }
    } } });
    const other = await context.newPage();
    await other.goto(`${url}/app/`);
    await waitForSettings(other);
    await page.locator('.dynamic-setting-shortcut[data-key="maxMovetime"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(async key =>
        (await USERSCRIPT.getValue('AcasConfig')).global.profiles[key]?.dynamicSettings?.maxMovetime?.enabled, profile);
    await page.evaluate(() => {
        const update = USERSCRIPT.updateValue;
        USERSCRIPT.updateValue = async (...args) => {
            USERSCRIPT.updateValue = update;
            await new Promise(resolve => { window.releaseCurveSave = resolve; });
            return update(...args);
        };
    });
    await page.locator('#dynamic-lines-list input[type="checkbox"]').uncheck();
    await page.waitForFunction(() => window.releaseCurveSave);
    await other.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const elo = document.querySelector('input[data-key="engineElo"]');
        elo.value = '1850';
        await saveSetting(elo, true, { type: 'global', instanceID: null, profileID: 'default' });
    });
    await page.evaluate(() => window.releaseCurveSave());
    await page.waitForFunction(async key =>
        (await USERSCRIPT.getValue('AcasConfig')).global.profiles[key].dynamicSettings.maxMovetime.enabled === false, profile);
    assert.equal(await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.engineElo), 1850);
    await page.evaluate(() => {
        delete window.releaseCurveSave;
        const update = USERSCRIPT.updateValue;
        USERSCRIPT.updateValue = async (...args) => {
            USERSCRIPT.updateValue = update;
            await new Promise(resolve => { window.releaseCurveSave = resolve; });
            try { return await update(...args); }
            finally { window.curveSaveFinished = true; }
        };
    });
    await page.locator('#dynamic-lines-list input[type="checkbox"]').check();
    await page.waitForFunction(() => window.releaseCurveSave);
    other.once('dialog', dialog => dialog.accept());
    await other.locator(`.profile-tab[data-value="${profile}"] .profile-removal-button`).evaluate(element => element.click());
    await other.waitForFunction(async key => !(await USERSCRIPT.getValue('AcasConfig')).global.profiles[key], profile);
    await page.evaluate(() => window.releaseCurveSave());
    await page.waitForFunction(() => window.curveSaveFinished);
    await page.reload();
    await waitForSettings(page);
    const saved = await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig'));
    assert.equal(saved.global.profiles[profile], undefined);
    assert.equal(saved.global.profiles.default.engineElo, 1850);
});

test('external engine list reads cannot redirect selection into another profile', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await page.locator('#tos-container:not(.hidden)').waitFor();
    const spare = await page.evaluate(() => GET_PROFILE_STORAGE_KEY('External'));
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: {
        default: { externalChessEngine: 'missing' }, [spare]: { externalChessEngine: 'second' }
    } } });
    await page.evaluate(async () => {
        const { updateEnginesList } = await import('./assets/js/gui/externalEngine.js');
        const get = USERSCRIPT.getValue;
        USERSCRIPT.getValue = async key => {
            const config = await get(key);
            USERSCRIPT.getValue = get;
            await new Promise(resolve => { window.releaseEngineList = resolve; });
            return config;
        };
        window.engineListUpdate = updateEnginesList([
            { engineId: 'first', name: 'First', path: 'first.exe' },
            { engineId: 'second', name: 'Second', path: 'second.exe' }
        ]);
    });
    await page.waitForFunction(() => window.releaseEngineList);
    await page.locator(`.profile-tab[data-value="${spare}"]`).evaluate(element => element.click());
    await page.waitForFunction(key => SETTING_FILTER_OBJ.profileID === key, spare);
    await page.evaluate(async () => { window.releaseEngineList(); await window.engineListUpdate; });
    const saved = await page.evaluate(async () => USERSCRIPT.getValue('AcasConfig'));
    assert.equal(saved.global.profiles.default.externalChessEngine, 'missing');
    assert.equal(saved.global.profiles[spare].externalChessEngine, 'second');
    assert.equal(await page.locator('input[data-key="externalChessEngine"]').inputValue(), 'second');
});

test('pending writes guard refresh and failed writes release the guard without partial config changes', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await seedSettings(page);
    const result = await page.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const { updateConfig } = await import('./assets/js/misc/configStorage.js');
        const update = USERSCRIPT.updateValue;
        let release;
        USERSCRIPT.updateValue = async (...args) => {
            await new Promise(resolve => { release = resolve; });
            return update(...args);
        };
        const input = document.querySelector('input[data-key="engineElo"]');
        input.value = '1800';
        const pending = saveSetting(input, true);
        const before = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(before);
        release();
        await pending;
        USERSCRIPT.updateValue = update;
        const committed = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(committed);
        let failed = false;
        try {
            await updateConfig(config => {
                config.global.profiles.default.engineElo = 9999;
                throw new Error('Simulated config edit failure');
            });
        } catch { failed = true; }
        const afterFailure = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(afterFailure);
        input.value = '1900';
        await saveSetting(input, true);
        return { guarded: before.defaultPrevented, committed: committed.defaultPrevented, failed,
            failureGuard: afterFailure.defaultPrevented,
            elo: (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.engineElo };
    });
    assert.deepEqual(result, { guarded: true, committed: false, failed: true, failureGuard: false, elo: 1900 });
    await page.locator('input[data-key="engineElo"]').click();
    await page.evaluate(async () => {
        const { saveSetting } = await import('./assets/js/gui/settings.js');
        const update = USERSCRIPT.updateValue;
        USERSCRIPT.updateValue = async (...args) => {
            USERSCRIPT.updateValue = update;
            await new Promise(resolve => { window.releaseReloadSave = resolve; });
            return update(...args);
        };
        const input = document.querySelector('input[data-key="engineElo"]');
        input.value = '2000';
        window.reloadSave = saveSetting(input, true);
    });
    const dialog = page.waitForEvent('dialog');
    const reload = page.reload({ timeout: 2000 }).catch(error => error);
    const warning = await dialog;
    assert.equal(warning.type(), 'beforeunload');
    await warning.dismiss();
    assert.ok(await reload instanceof Error);
    await page.evaluate(async () => { window.releaseReloadSave(); await window.reloadSave; });
    await page.reload();
    await waitForSettings(page);
    assert.equal(await page.locator('input[data-key="engineElo"]').inputValue(), '2000');
});

test('large browser configs export import and hand off to userscript storage only once', { timeout: 120000 }, async t => {
    const { page, context } = await openApp(t);
    await seedSettings(page);
    await page.evaluate(async () => {
        const config = await USERSCRIPT.getValue('AcasConfig');
        config.global.largeConfig = 'x'.repeat(6 * 1024 * 1024);
        config.global.profiles.default.engineElo = 1666;
        await USERSCRIPT.setValue('AcasConfig', config);
    });
    await page.reload();
    await waitForSettings(page);
    assert.equal(await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig')).global.largeConfig.length), 6 * 1024 * 1024);

    const downloadPromise = page.waitForEvent('download');
    await page.evaluate(async () => (await import('./assets/js/gui/settings.js')).exportSettings());
    const download = await downloadPromise;
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(exported.global.largeConfig.length, 6 * 1024 * 1024);
    assert.equal(exported.instance, undefined);
    exported.global.profiles.default.engineElo = 1555;
    const pickerPromise = page.waitForEvent('filechooser');
    await page.evaluate(async () => (await import('./assets/js/gui/settings.js')).importSettings());
    const picker = await pickerPromise;
    const importReload = page.waitForEvent('load');
    await picker.setFiles({ name: 'config.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
    await importReload;
    await waitForSettings(page);
    assert.equal(await page.evaluate(async () => (await USERSCRIPT.getValue('AcasConfig')).global.profiles.default.engineElo), 1555);

    const gm = new Map([['AcasConfig', { global: { oldConfig: true } }]]);
    let termsHandoffs = 0;
    await context.exposeBinding('testGmGet', (_, key) => gm.get(key));
    await context.exposeBinding('testGmSet', async (_, key, value) => {
        if(key === 'isTosAccepted') termsHandoffs++;
        await new Promise(resolve => setTimeout(resolve, 10));
        gm.set(key, value);
    });
    await context.exposeBinding('testGmDelete', (_, key) => { gm.delete(key); });
    await context.exposeBinding('testGmList', () => [...gm.keys()]);
    await context.addInitScript(() => {
        window.USERSCRIPT = {
            getValue: key => window.testGmGet(key),
            setValue: (key, value) => window.testGmSet(key, value),
            deleteValue: key => window.testGmDelete(key),
            listValues: () => window.testGmList(),
            getInfo: () => ({ scriptHandler: 'Tampermonkey', script: { version: '2.6.1' } })
        };
    });
    const handoffReload = page.waitForEvent('load');
    await page.evaluate(() => { window.isUserscriptActive = true; });
    const other = await context.newPage();
    await other.goto(`${url}/app/`);
    await handoffReload;
    await other.waitForFunction(() => SETTING_FILTER_OBJ.profileID, null, { timeout: 90000 });
    await page.waitForFunction(() => SETTING_FILTER_OBJ.profileID, null, { timeout: 90000 });
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
    assert.equal(gm.get('AcasConfig').global.largeConfig.length, 6 * 1024 * 1024);
    assert.equal(gm.get('AcasConfig').global.profiles.default.engineElo, 1555);
    assert.equal(gm.get('isTosAccepted'), true);
    assert.equal(termsHandoffs, 1, 'concurrent tabs hand browser settings over only once');
    assert.equal(await page.locator('#tos-container').isVisible(), false);
    assert.equal(await page.locator('#screen-only-banner').isVisible(), false);
    assert.equal(await page.evaluate(() => window.ACAS_SCREENSHARE_ONLY), undefined);
    assert.equal(await page.locator('input[data-key="movesOnDemand"]').isDisabled(), false);
    assert.equal(await page.evaluate(() => captureRequests), 0);
    await page.evaluate(async () => {
        const config = await USERSCRIPT.getValue('AcasConfig');
        config.global.profiles.default.engineElo = 1444;
        await USERSCRIPT.setValue('AcasConfig', config);
    });
    await page.reload();
    await page.waitForFunction(() => SETTING_FILTER_OBJ.profileID);
    assert.equal(gm.get('AcasConfig').global.profiles.default.engineElo, 1444);

    const browserCopy = () => page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.open('acas-browser-settings');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const tx = request.result.transaction(['values', 'meta']);
            const config = tx.objectStore('values').get('AcasConfig');
            const pending = tx.objectStore('meta').get('pendingHandoff');
            tx.oncomplete = () => {
                request.result.close();
                resolve({ elo: config.result?.global?.profiles?.default?.engineElo, pending: pending.result });
            };
        };
    }));
    const mirrored = async elo => {
        const until = Date.now() + 5000;
        while((await browserCopy()).elo !== elo && Date.now() < until) await page.waitForTimeout(25);
        assert.deepEqual(await browserCopy(), { elo, pending: undefined });
    };
    // Userscript edits stay in the browser copy, so settings survive removing the userscript.
    await mirrored(1444);
    await page.evaluate(async () => {
        const { updateConfig } = await import('./assets/js/misc/configStorage.js');
        await updateConfig(config => { config.global.profiles.default.engineElo = 1333; });
    });
    await mirrored(1333);
    gm.get('AcasConfig').global.profiles.default.engineElo = 1300;
    await page.reload();
    await page.waitForFunction(() => SETTING_FILTER_OBJ.profileID);
    await mirrored(1300);
});

test('message bridge handoff keeps the browser copy after a failed migration', { timeout: 60000 }, async t => {
    const { page, context } = await openApp(t);
    await seedSettings(page);
    await page.evaluate(async () => {
        const config = await USERSCRIPT.getValue('AcasConfig');
        config.global.profiles.default.engineElo = 1222;
        await USERSCRIPT.setValue('AcasConfig', config);
    });
    const gm = new Map();
    let fail = true;
    await context.exposeBinding('testGmMessage', (_, { type, args }) => {
        if(type === 'USERSCRIPT_getValue') return gm.get(args[0]);
        if(type === 'USERSCRIPT_listValues') return [...gm.keys()];
        if(type === 'USERSCRIPT_getInfo') return { scriptHandler: 'Tampermonkey', script: { version: '2.6.1' } };
        if(type === 'USERSCRIPT_setValue') {
            if(fail) return { failed: true };
            gm.set(args[0], args[1]);
            return true;
        }
        if(type === 'USERSCRIPT_deleteValue') gm.delete(args[0]);
        return true;
    });
    await context.addInitScript(() => {
        window.isUserscriptActive = true;
        window.addEventListener('message', async event => {
            if(event.data?.sender !== 'GUI' || !event.data.messageId) return;
            const value = await window.testGmMessage(event.data);
            if(!value?.failed) window.postMessage({ messageId: event.data.messageId, value }, '*');
        });
    });
    await page.reload();
    await page.getByText(/Could not (?:load|save) your settings/).waitFor();
    assert.equal(gm.has('AcasConfig'), false);
    fail = false;
    await page.reload();
    await waitForSettings(page);
    assert.equal(gm.get('AcasConfig').global.profiles.default.engineElo, 1222);
    assert.equal(gm.get('isTosAccepted'), true);
    assert.equal(await page.evaluate(() => window.ACAS_SCREENSHARE_ONLY), undefined);
});

test('server board presses ask Moves On Demand screen profiles for either side', { timeout: 60000 }, async t => {
    const { page } = await openApp(t);
    await seedSettings(page, { global: { chessEngineProfile: 'default', profiles: { default: {
        engineEnabled: true, movesOnDemand: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100
    } } } });
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    await page.locator('[data-key="ghostScreenOverlay"]').evaluate(element => element.click());
    await page.evaluate(async fen => {
        // Screen-only mode has no userscript, the server overlay reports the presses.
        const { ScreenBoardSession } = await import('./assets/js/screenBoard/session.js');
        window.modSession = new ScreenBoardSession(() => {});
        window.modSession.receive({ type: 'state', event: 'new', cols: 8, rows: 8,
            state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]] });
    }, fen);
    await page.waitForFunction(() => window.modSession.movesOnDemand && window.modSession.instance);
    const requests = await page.evaluate(fen => {
        const requests = [], instance = window.modSession.instance;
        instance.calculateBestMoves = (_fen, config) => requests.push(config.specificMovesObj);
        for(const detail of [{ positionId: fen, square: 'e7' }, { positionId: fen, square: 'g1' },
            { positionId: 'old', square: 'e2' }, { positionId: fen, square: 'e4' }])
            document.dispatchEvent(new CustomEvent('acas-screen-board-press', { detail }));
        window.modSession.close();
        return requests;
    }, fen);
    assert.deepEqual(requests, [
        { moves: ['e7e6', 'e7e5'], isOpponent: true },
        { moves: ['g1f3', 'g1h3'], isOpponent: false }
    ]);
});