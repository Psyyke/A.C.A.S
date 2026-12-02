import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

async function fixture(t) {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(`${url}/appServer/ui/index.html`);
    await page.addScriptTag({ url: `${url}/appServer/ui/js/i18n.js` });
    await page.evaluate(async () => {
        await window.serverI18n.ready;
        const defaults = {
            searchMode: 'standard', funnel: 'off', hintDetail: 'full', depth: 10, nodes: 0,
            movetime: 1000, suggestions: 2, opacity: 50, autoConceal: 0, webhookInterval: 5000,
            renderVisionSide: 'both', webhookUrl: '', webhookAvatar: '',
            webhookMessageTemplate: '{engine}: {bestMove}\n{fen}',
            weights: { best: 90, alternative: 10, secondary: 0, mistake: 0, blunder: 0, miss: 0, other: 0 },
            colors: { best: '#32cd32', secondary: '#1e90ff', mistake: '#ff8c00', blunder: '#ff0000',
                miss: '#9b30ff', opponent: '#ff0000', book: '#ffff00' }
        };
        document.querySelectorAll('[data-flag]').forEach(input => {
            defaults[input.dataset.flag] = /^(suggest|mark)/.test(input.dataset.flag);
        });
        const fixture = window.settingsFixture = {
            settings: { e: structuredClone(defaults), f: structuredClone(defaults) }, saves: [], tests: [], toasts: []
        };
        window.engineUiGrid = document.getElementById('engineGrid');
        window.savedEngines = [{ engineId: 'e', name: 'Engine E' }, { engineId: 'f', name: 'Engine F' }];
        window.t = (...args) => window.serverI18n.text(...args);
        window.toast = { error: text => fixture.toasts.push(text), message: text => fixture.toasts.push(text) };
        window.independentAPI = {
            getMode: async () => true, getEngine: async () => 'e', getHidden: async () => false,
            getShortcuts: async () => ({}), onVisibility() {},
            getSettings: async id => structuredClone(fixture.settings[id]),
            setSettings: async (id, settings) => {
                if(fixture.failSave) throw new Error(`SECRET ${settings.webhookUrl}`);
                fixture.settings[id] = structuredClone(settings);
                fixture.saves.push({ id, settings: structuredClone(settings) });
                return structuredClone(settings);
            },
            getOptions: async () => ({ options: [], values: {} }),
            release: async () => {},
            testWebhook: async id => {
                fixture.tests.push(id);
                if(fixture.failTest) throw new Error(`SECRET ${fixture.settings[id].webhookUrl}`);
                return { ok: true };
            }
        };
    });
    await page.addScriptTag({ url: `${url}/appServer/ui/js/independence.js` });
    await page.waitForFunction(() => document.getElementById('server-independence').checked);
    const open = async (id = 'e') => {
        await page.evaluate(id => document.dispatchEvent(new CustomEvent('engine-settings-open', { detail: id })), id);
        await page.waitForFunction(() => !document.getElementById('engineSettingsReset').disabled);
    };
    await open();
    return { page, errors, open };
}

test('engine settings header spans the dialog above the separate scrollbar', async t => {
    const { page } = await fixture(t);
    const scroller = page.locator('#engineSettingsDialog .settings-scroll');
    for(const [width, scale, language] of [[1000, 1, 'en'], [320, 1.5, 'fi'], [320, 1.5, 'de'], [320, 1.5, 'arab']]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(async ({ scale, language }) => {
            document.documentElement.style.setProperty('--server-font-scale', scale);
            await window.serverI18n.setLanguage(language);
        }, { scale, language });
        const state = await scroller.evaluate(element => {
            const dialog = element.parentElement;
            const header = dialog.querySelector('.server-settings-header');
            const before = header.getBoundingClientRect();
            element.scrollTop = 0;
            const atTop = element.scrollTop === 0;
            element.scrollTop = element.scrollHeight;
            const track = getComputedStyle(element, '::-webkit-scrollbar-track');
            const after = header.getBoundingClientRect();
            return {
                scrollable: element.scrollHeight > element.clientHeight,
                scrolled: element.scrollTop > 0,
                separate: header.parentElement === dialog,
                fullWidth: Math.abs(after.width - dialog.clientWidth) < 1,
                belowHeader: element.getBoundingClientRect().top >= after.bottom,
                stationary: before.top === after.top,
                atTop,
                atBottom: Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop) < 1,
                insetTop: parseFloat(track.marginTop),
                insetBottom: parseFloat(track.marginBottom)
            };
        });
        assert.ok(state.scrollable && state.scrolled, `${language}: settings remain scrollable`);
        assert.ok(state.separate && state.fullWidth && state.belowHeader && state.stationary,
            `${language}: the full-width header stays above the scrollbar`);
        assert.ok(state.atTop && state.atBottom && state.insetTop === 0 && state.insetBottom === 0,
            `${language}: the scrollbar reaches both ends`);
        assert.equal(await page.locator('#engineSettingsClose').isVisible(), true);
    }
    const previousHeight = await page.locator('#engineSettingsDialog .server-settings-header').evaluate(element => element.offsetHeight);
    await page.locator('#engineSettingsTitle').evaluate(element => {
        element.textContent = 'A longer engine settings heading that needs several lines of space';
    });
    await page.waitForFunction(previous => {
        const dialog = document.querySelector('#engineSettingsDialog');
        const element = dialog.querySelector('.settings-scroll');
        const header = dialog.querySelector('.server-settings-header');
        return header.offsetHeight > previous
            && element.getBoundingClientRect().top >= header.getBoundingClientRect().bottom
            && Math.abs(header.getBoundingClientRect().width - dialog.clientWidth) < 1;
    }, previousHeight);
});

test('independent settings persist every new control per engine and reject invalid edits', async t => {
    const { page, errors, open } = await fixture(t);
    await page.locator('.engine-settings-section').evaluateAll(sections => sections.forEach(section => { section.open = true; }));
    const flags = await page.locator('.engine-settings-section [data-flag]').evaluateAll(inputs =>
        inputs.map(input => ({ key: input.dataset.flag, checked: input.checked })));
    assert.equal(flags.length, 36);
    for(const { key, checked } of flags) {
        const saves = await page.evaluate(() => window.settingsFixture.saves.length);
        await page.locator(`[data-flag="${key}"]`).setChecked(!checked);
        await page.waitForFunction(count => window.settingsFixture.saves.length > count, saves);
        assert.equal(await page.evaluate(key => window.settingsFixture.settings.e[key], key), !checked, key);
    }
    const edit = async (selector, value) => {
        const saves = await page.evaluate(() => window.settingsFixture.saves.length);
        await page.locator(selector).fill(value);
        await page.locator(selector).press('Tab');
        await page.waitForFunction(count => window.settingsFixture.saves.length > count, saves);
    };
    await page.locator('[data-text-setting="renderVisionSide"]').selectOption('enemy');
    await edit('[data-setting="autoConceal"]', '3600000');
    await edit('[data-setting="webhookInterval"]', '1000');
    await edit('[data-text-setting="webhookUrl"]', 'https://discord.com/api/webhooks/123/private-token');
    await edit('[data-text-setting="webhookAvatar"]', 'https://example.test/avatar.png');
    await edit('[data-text-setting="webhookMessageTemplate"]', '{source}: {engine}\n{observedFen}\n{rawUci}');
    for(const [selector, value] of [
        ['[data-setting="webhookInterval"]', '999'], ['[data-setting="webhookInterval"]', '1000.5'],
        ['[data-setting="autoConceal"]', '3600001'], ['[data-setting="autoConceal"]', ''],
        ['[data-text-setting="webhookUrl"]', 'not a URL']
    ]) {
        const input = page.locator(selector);
        const previous = await input.inputValue();
        const saves = await page.evaluate(() => window.settingsFixture.saves.length);
        await input.evaluate((input, value) => {
            input.value = value;
            input.dispatchEvent(new Event('change'));
        }, value);
        assert.equal(await input.evaluate(input => input.checkValidity()), false);
        assert.equal(await page.evaluate(() => window.settingsFixture.saves.length), saves);
        await input.evaluate((input, value) => { input.value = value; }, previous);
    }
    const saved = await page.evaluate(() => window.settingsFixture.settings.e);
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('[data-text-setting="webhookUrl"]').inputValue(), '');
    assert.equal(await page.locator('[data-setting="webhookInterval"]').inputValue(), '5000');
    assert.equal(await page.locator('[data-flag="suggestPawn"]').isChecked(), true);
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('[data-text-setting="renderVisionSide"]').inputValue(), 'enemy');
    assert.equal(await page.locator('[data-text-setting="webhookMessageTemplate"]').inputValue(), saved.webhookMessageTemplate);
    assert.equal(await page.locator('[data-setting="autoConceal"]').inputValue(), '3600000');
    assert.equal(await page.locator('[data-flag="suggestPawn"]').isChecked(), false);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.tests), [], 'editing never sends a test message');
    assert.deepEqual(errors, []);
});

test('webhook tests require explicit clicks and never display or log secret errors', async t => {
    const { page, errors } = await fixture(t);
    const logs = [];
    page.on('console', message => logs.push(message.text()));
    await page.locator('#engineSettingsWebhook > summary').click();
    assert.match(await page.locator('#engineSettingsWebhookVariables').textContent(), /\{rawUci\}/);
    assert.equal(await page.locator('[data-flag="webhookIncludeRawUci"]').count(), 0);
    const url = page.locator('[data-text-setting="webhookUrl"]');
    await url.fill('https://discord.com/api/webhooks/123/private-token');
    await url.dispatchEvent('change');
    await page.waitForFunction(() => window.settingsFixture.settings.e.webhookUrl.includes('private-token'));
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.tests), []);
    await page.locator('#engineSettingsTestWebhook').click();
    await page.waitForFunction(() => document.getElementById('engineSettingsWebhookStatus').textContent === window.t('webhookTestSuccess'));
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.tests), ['e']);
    await page.evaluate(() => { window.settingsFixture.failTest = true; });
    await page.locator('#engineSettingsTestWebhook').click();
    await page.waitForFunction(() => document.getElementById('engineSettingsWebhookStatus').textContent === window.t('webhookTestError'));
    assert.equal(await page.locator('#engineSettingsTestWebhook').isEnabled(), true);
    await page.evaluate(() => { window.settingsFixture.failSave = true; });
    await page.locator('#engineSettingsTestWebhook').click();
    await page.waitForFunction(() => window.settingsFixture.toasts.length === 1);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.tests), ['e', 'e'], 'failed saves do not send stale settings');
    assert.ok(!logs.some(text => /private-token|SECRET/.test(text)));
    assert.doesNotMatch(await page.locator('#engineSettingsWebhookStatus').textContent(), /private-token|SECRET/);
    assert.deepEqual(errors, []);
});

test('enabling messages before entering a URL shows guidance and keeps settings editable', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('#engineSettingsWebhook > summary').click();
    const enabled = page.locator('[data-flag="webhookEnabled"]');
    const url = page.locator('[data-text-setting="webhookUrl"]');
    const status = page.locator('#engineSettingsWebhookStatus');
    await enabled.check();
    await page.waitForFunction(() => window.settingsFixture.settings.e.webhookEnabled);
    assert.equal(await enabled.isChecked(), true);
    assert.match(await status.textContent(), /Discord.*URL/);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.toasts), []);
    await page.locator('[data-setting="webhookInterval"]').fill('2000');
    await page.locator('[data-setting="webhookInterval"]').dispatchEvent('change');
    await page.waitForFunction(() => window.settingsFixture.settings.e.webhookInterval === 2000);
    await page.locator('#engineSettingsTestWebhook').click();
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.tests), []);
    assert.match(await status.textContent(), /Discord.*URL/);
    await url.fill('https://discord.com/api/webhooks/123/private-token');
    await url.dispatchEvent('change');
    await page.waitForFunction(() => window.settingsFixture.settings.e.webhookUrl.includes('private-token'));
    assert.equal(await status.textContent(), '');
    await page.locator('#engineSettingsTestWebhook').click();
    await page.waitForFunction(() => document.getElementById('engineSettingsWebhookStatus').textContent === window.t('webhookTestSuccess'));
    await page.evaluate(() => { window.settingsFixture.failSave = true; });
    await enabled.click();
    await page.waitForFunction(() => window.settingsFixture.toasts.length === 1);
    assert.equal(await enabled.isChecked(), true);
    assert.equal(await page.evaluate(() => window.settingsFixture.toasts[0]), 'Could not save engine settings.');
    assert.deepEqual(errors, []);
});

test('piece filter checkboxes stay compact and align at the end of each column', async t => {
    const { page, errors } = await fixture(t);
    await page.evaluate(() => {
        document.querySelector('.engine-piece-filters').closest('details').open = true;
        document.querySelector('#ind-renderSquarePlayer').closest('details').open = true;
    });
    for(const width of [1000, 735, 480, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const layout = await page.locator('.engine-piece-filters').evaluate(filters => {
            const reference = document.querySelector('#ind-renderSquarePlayer').getBoundingClientRect();
            return [...filters.querySelectorAll('label')].map(label => {
                const row = label.getBoundingClientRect();
                const text = label.querySelector('span').getBoundingClientRect();
                const box = label.querySelector('input').getBoundingClientRect();
                return {
                    compact: Math.abs(box.width - reference.width) < 0.1 && Math.abs(box.height - reference.height) < 0.1,
                    aligned: Math.abs(box.right - row.right) < 0.1,
                    separated: text.right <= box.left
                };
            });
        });
        assert.equal(layout.length, 14);
        assert.ok(layout.every(item => item.compact && item.aligned && item.separated), `${width}px: ${JSON.stringify(layout)}`);
    }
    assert.deepEqual(errors, []);
});

test('piece filter checkboxes highlight only when directly hovered', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.engine-piece-filters').evaluate(filters => { filters.closest('details').open = true; });
    await page.addStyleTag({ content: '.settings-panel input { transition: none !important; }' });
    const label = page.locator('.engine-piece-filters label').first();
    const text = label.locator('span');
    const checkbox = label.locator('input');
    await label.scrollIntoViewIfNeeded();
    const border = () => checkbox.evaluate(input => getComputedStyle(input).borderTopColor);
    await page.mouse.move(0, 0);
    const idle = await border();
    await text.hover();
    assert.equal(await border(), idle, 'hovering the piece name does not highlight the checkbox');
    const rects = await label.evaluate(element => {
        const text = element.querySelector('span').getBoundingClientRect();
        const box = element.querySelector('input').getBoundingClientRect();
        return { x: (text.right + box.left) / 2, y: box.top + box.height / 2 };
    });
    await page.mouse.move(rects.x, rects.y);
    assert.equal(await border(), idle, 'hovering the space between name and checkbox does not highlight it');
    await checkbox.hover();
    assert.notEqual(await border(), idle, 'hovering the checkbox highlights it');
    await text.click();
    await page.waitForFunction(() => window.settingsFixture.settings.e.suggestPawn === false);
    assert.equal(await checkbox.isChecked(), false, 'clicking the piece name still toggles it');
    assert.deepEqual(errors, []);
});

test('shared labels localize from web catalogs and settings fit normal windows with established controls', async t => {
    const { page, errors } = await fixture(t);
    await page.exposeFunction('nativeTranslations', id =>
        JSON.parse(readFileSync(new URL(`../assets/i18n/${id === 'en' ? 'us' : id}.json`, import.meta.url), 'utf8')));
    await page.evaluate(() => { window.independentAPI.getTranslations = window.nativeTranslations; });
    const languages = JSON.parse(readFileSync(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8')).availableLanguages;
    for(const [id] of languages) {
        const web = JSON.parse(readFileSync(new URL(`../assets/i18n/${id}.json`, import.meta.url), 'utf8'));
        const language = id === 'us' ? 'en' : id;
        await page.evaluate(language => window.serverI18n.setLanguage(language), language);
        assert.equal(await page.locator('label[for="ind-renderSquarePlayer"]').textContent(), web.configTranslations.renderSquarePlayer[0], language);
        assert.equal(await page.locator('label[for="ind-autoConceal"]').textContent(),
            web.configTranslations.concealAssistanceAutoDelayMs[0], language);
        assert.deepEqual(await page.locator('[data-i18n]').evaluateAll(elements => elements
            .filter(element => element.textContent.includes('\u00b7')).map(element => element.dataset.i18n)), [], language);
        assert.equal(await page.locator('#engineSettingsWebhookVariables > span').textContent(),
            web.domTranslations['*[data-translation-webhook-available-variables]'], language);
        assert.doesNotMatch(await page.locator('label[for="ind-webhookIncludeBoard"]').textContent(), /FEN/, language);
        assert.notEqual(await page.locator('#engineSettingsTestWebhook').textContent(), 'webhookTest', language);
    }
    await page.evaluate(() => {
        window.serverI18n.setLanguage('en');
        document.querySelectorAll('.engine-settings-section').forEach(section => { section.open = true; });
    });
    assert.equal(await page.locator('#engineSettingsWebhook > summary').textContent(), 'Discord Messages');
    assert.equal(await page.locator('label[for="ind-webhookIncludeBoard"]').textContent(), 'Include board');
    for(const width of [1000, 735, 480]) {
        await page.setViewportSize({ width, height: 800 });
        assert.deepEqual(await page.locator('#engineSettingsDialog').evaluate(dialog => {
            const scroll = dialog.querySelector('.settings-scroll');
            const rect = dialog.getBoundingClientRect();
            return { fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
                noOverflow: scroll.scrollWidth <= scroll.clientWidth, radius: getComputedStyle(dialog).borderRadius,
                matchingControls: getComputedStyle(dialog.querySelector('[data-setting="webhookInterval"]')).border
                    === getComputedStyle(dialog.querySelector('[data-setting="depth"]')).border };
        }), { fits: true, noOverflow: true, radius: '6px', matchingControls: true }, String(width));
    }
    assert.match(await page.locator('#engineSettingsWebhook').textContent(), /FEN-generated text only. No screen pixels./);
    assert.deepEqual(errors, []);
});
