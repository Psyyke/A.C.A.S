import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { penaStrings } from '../app/assets/engines/pena-v2/i18n.js';
import { createPersonality } from '../app/assets/js/personality/personality.js';
import { startServer } from './maia-elo/serve.mjs';

const locale = async code => JSON.parse(await readFile(new URL(`../assets/i18n/${code}.json`, import.meta.url), 'utf8'));

test('every supported Pena locale has all strings and preserves placeholders', async () => {
    const meta = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    for(const [code] of meta.availableLanguages) {
        if(code === 'us') continue;
        const translations = (await locale(code)).translations.pena;
        for(const [key, source] of Object.entries(penaStrings)) {
            if(key === 'settingsTitle') continue;
            const translated = translations[key];
            assert.ok(typeof translated === 'string' && translated.trim(), `${code}: missing ${key}`);
            const placeholders = text => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
            assert.deepEqual(placeholders(translated), placeholders(source), `${code}: ${key}`);
        }
    }
});

test('every supported locale has personality and learned-habit translations', async () => {
    const meta = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    for(const [code] of meta.availableLanguages) {
        const catalog = await locale(code);
        for(const key of ['title', 'choose', 'invalid', 'remove', 'loadFailed', 'removeFailed', 'build', 'legacyNotice']) {
            assert.ok(catalog.translations?.personality?.[key]?.trim(), `${code}: missing personality.${key}`);
        }
        assert.ok(catalog.translations.personality.build.includes('(.pbin)'), `${code}: missing personality format`);
        for(const selector of ['[data-translation-mix-personality]', '[data-translation-mix-personality-hint]',
            '[data-translation-mix-habits-note]']) {
            assert.ok(catalog.domTranslations?.[selector]?.trim(), `${code}: missing ${selector}`);
        }
    }
});

let server, url, browser;
before(async () => {
    ({ server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' }));
    browser = await chromium.launch();
});
after(async () => {
    await browser?.close();
    if(server) await new Promise(resolve => server.close(resolve));
});

test('Pena settings, book labels and progress messages update in every supported language', { timeout: 120000 }, async t => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    t.after(() => context.close());
    await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
    await context.addInitScript(() => {
        localStorage.setItem('selectedLanguage', 'cn');
        const values = { isTosAccepted: true, AcasConfig: { global: {
            chessEngineProfile: 'default', profiles: { default: {} }
        } }, acasGhostWelcomePending: false };
        window.USERSCRIPT = {
            getValue: key => values[key], setValue: (key, value) => { values[key] = value; },
            deleteValue: key => { delete values[key]; }, listValues: () => Object.keys(values),
            getInfo: () => ({ scriptHandler: 'Tampermonkey', script: { version: '2.6.0' } })
        };
    });
    const page = await context.newPage();
    await page.goto(`${url}/app/`);
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
    const root = page.locator('#pena-floaty');
    await root.locator('[data-pena-text="visualDuration"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#suggestion-mix-source-note').evaluate(element => getComputedStyle(element).textAlign), 'center');
    await page.evaluate(async () => {
        const { setPenaText } = await import('./assets/engines/pena-v2/i18n.js');
        const status = document.createElement('div');
        status.id = 'test-pena-status';
        document.querySelector('#pena-floaty').appendChild(status);
        setPenaText(status, 'readingBoardProgress', { percent: 42 });
    });
    const check = async code => {
        const catalog = await locale(code);
        const text = code === 'us' ? penaStrings : catalog.translations.pena;
        const mismatches = await root.evaluate((element, expected) => {
            const mismatches = [];
            for(const key of ['thinking', 'prompt', 'evidence', 'visualDuration', 'voicePause', 'importZonosVoice',
                'customZonosHint', 'evidenceLines', 'evidenceReplies', 'evidenceCompare', 'evidenceWhatIf',
                'evidenceHistory', 'evidenceAmount', 'effort', 'systemPrompt', 'chattiness', 'chattinessHint',
                'chattinessQuiet', 'chattinessNormal', 'chattinessChatty']) {
                if(element.querySelector(`[data-pena-text="${key}"]`)?.textContent !== expected[key])
                    mismatches.push(key);
            }
            if(element.querySelector('[data-pena-label="importZonosVoice"]')?.getAttribute('aria-label') !== expected.importZonosVoice)
                mismatches.push('importZonosVoice aria-label');
            if(element.querySelector('#test-pena-status')?.textContent !== expected.readingBoardProgress.replace('{percent}', '42'))
                mismatches.push('readingBoardProgress');
            return mismatches;
        }, text);
        assert.deepEqual(mismatches, [], `${code}: untranslated live UI`);
        const titles = await page.locator('[data-pena-text="settingsTitle"]').allTextContents();
        assert.ok(titles.length >= 2 && titles.every(title => title === 'Pena'), `${code}: Pena keeps its product name`);
        const size = await root.evaluate(async element => {
            element.showModal();
            await document.fonts.ready;
            const control = element.querySelector('[data-key="penaChattiness"]').parentElement;
            const measure = document.createElement('span');
            Object.assign(measure.style, { position: 'absolute', whiteSpace: 'pre',
                font: getComputedStyle(control, '::before').font });
            element.appendChild(measure);
            const longest = Math.max(...[...control.querySelectorAll('.dropdown-item')].map(item => {
                measure.textContent = item.textContent;
                return measure.getBoundingClientRect().width;
            }));
            const width = control.getBoundingClientRect().width;
            measure.remove();
            element.close();
            return { width, longest };
        });
        assert.ok(size.width >= size.longest + 38 && size.width <= size.longest + 50,
            `${code}: dropdown should fit its longest translated option: ${JSON.stringify(size)}`);
        const subtitle = catalog.configTranslations.openingBookName[1];
        assert.ok(subtitle.includes('(.bin)') && subtitle.includes('(.epd)'), `${code}: missing book format`);
        await page.waitForFunction(expected => {
            const subtitle = document.querySelector('#polyglot-book-input .input-subtitle');
            return subtitle.textContent.trim() === expected && !subtitle.querySelector('a');
        }, subtitle);
        const personalityLink = page.locator('#personality-setting [data-personality-text="build"]');
        assert.equal(await personalityLink.getAttribute('href'), '../tools/booksmith/personality/');
        assert.equal(await personalityLink.textContent(), catalog.translations.personality.build);
        assert.equal(await page.locator('#personality-setting [data-personality-text="title"]').textContent(),
            catalog.translations.personality.title);
        assert.equal(await page.locator('#personality-name').textContent(), catalog.translations.personality.choose);
        assert.equal(await page.locator('#personality-remove').getAttribute('aria-label'), catalog.translations.personality.remove);
        for(const selector of ['[data-translation-mix-personality]', '[data-translation-mix-personality-hint]',
            '[data-translation-mix-habits-note]']) {
            assert.equal(await page.locator(selector).textContent(), catalog.domTranslations[selector], `${code}: ${selector}`);
        }
        const legacy = createPersonality('Legacy');
        legacy.legacy = { notice:'Legacy preferences converted approximately.' };
        await page.evaluate(profile => {
            const input = document.querySelector('input[data-key="personality"]');
            input.value = JSON.stringify(profile);
            input.dispatchEvent(new Event('acas-value-set'));
        }, legacy);
        assert.equal(await page.locator('#personality-name').getAttribute('title'), catalog.translations.personality.legacyNotice);
        await page.evaluate(() => {
            const input = document.querySelector('input[data-key="personality"]');
            input.value = '';
            input.dispatchEvent(new Event('acas-value-set'));
        });
    };
    await check('cn');
    const meta = JSON.parse(await readFile(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    for(const [code] of meta.availableLanguages) {
        await page.evaluate(() => {
            window.penaTranslationUpdated = new Promise(resolve =>
                document.addEventListener('acas-translations-updated', resolve, { once: true }));
        });
        await page.locator(`.dropdown-item[title$=" (${code})"]`).first().evaluate(element => element.click());
        await page.evaluate(() => window.penaTranslationUpdated);
        await check(code);
    }
});
