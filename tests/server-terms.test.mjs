import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

test('terms require explicit acceptance and persist only after it succeeds', async t => {
    const electron = path.resolve('appServer', 'node_modules', 'electron', 'dist', 'electron.exe');
    if(process.platform !== 'win32' || !existsSync(electron)) return t.skip('Requires the Windows appServer runtime');
    const profile = mkdtempSync(path.join(tmpdir(), 'acas-server-terms-'));
    try {
        for(const mode of ['decline', 'close', 'failure', 'accept', 'restart']) {
            const { stdout } = await promisify(execFile)(electron,
                [path.resolve('tests', 'fixtures', 'server-terms-electron.mjs'),
                    `--user-data-dir=${profile}`, `--terms-mode=${mode}`], { timeout: 20000 });
            assert.match(stdout, /Terms (refusal|storage failure|acceptance|restart) passed/);
        }
    } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); }
});

test('independence mode waits for terms acceptance', async t => {
    const electron = path.resolve('appServer', 'node_modules', 'electron', 'dist', 'electron.exe');
    if(process.platform !== 'win32' || !existsSync(electron)) return t.skip('Requires the Windows appServer runtime');
    const profile = mkdtempSync(path.join(tmpdir(), 'acas-server-independent-terms-'));
    try {
        for(const mode of ['decline', 'accept', 'restart']) {
            const { stdout } = await promisify(execFile)(electron,
                [path.resolve('tests', 'fixtures', 'server-terms-electron.mjs'),
                    `--user-data-dir=${profile}`, `--terms-mode=${mode}`, '--independent'], { timeout: 20000 });
            assert.match(stdout, /Terms (refusal|acceptance|restart) passed/);
        }
    } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); }
});

test('terms remain readable and translated in small windows', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 280, height: 320 } });
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        await page.evaluate(() => {
            document.documentElement.style.setProperty('--server-font-scale', '1.5');
            window.electronAPI = { getTermsAccepted: async () => false };
        });
        await page.addScriptTag({ url: `${url}/appServer/ui/js/i18n.js` });
        await page.addScriptTag({ url: `${url}/appServer/ui/js/terms.js` });
        await page.evaluate(() => window.termsReady);
        const radii = await page.evaluate(() => {
            const prompt = document.createElement('dialog');
            prompt.className = 'prompt-dialog acas-prompt';
            document.body.append(prompt);
            return ['#portSettingsDialog', '#engineSettingsDialog', '#serverCredits', '#local-ai', '#server-terms', '.acas-prompt']
                .map(selector => getComputedStyle(document.querySelector(selector)).borderRadius);
        });
        assert.ok(radii.every(radius => radius === radii[0]), `dialog border radii: ${radii}`);
        const controls = await page.evaluate(() => {
            const style = (selector, properties, pseudo = null) => {
                const computed = getComputedStyle(document.querySelector(selector), pseudo);
                return properties.map(property => computed[property]);
            };
            const checkbox = document.getElementById('server-terms-checkbox');
            checkbox.click();
            const result = {
                dialog: style('#server-terms', ['borderTopColor', 'borderTopWidth', 'borderBottomWidth']),
                select: style('#server-terms-language', ['appearance', 'borderColor', 'borderBottomWidth', 'borderRadius', 'backgroundImage']),
                settingsSelect: style('#server-language', ['appearance', 'borderColor', 'borderBottomWidth', 'borderRadius', 'backgroundImage']),
                checkbox: style('#server-terms-checkbox', ['appearance', 'width', 'height', 'borderColor', 'borderBottomWidth', 'borderRadius']),
                settingsCheckbox: style('#server-gpu-acceleration', ['appearance', 'width', 'height', 'borderColor', 'borderBottomWidth', 'borderRadius']),
                checkmark: style('#server-terms-checkbox', ['content', 'backgroundImage'], '::before'),
                button: style('#server-terms-continue', ['borderColor', 'borderBottomWidth', 'borderRadius', 'backgroundColor', 'fontWeight']),
                settingsButton: style('#clearBtn', ['borderColor', 'borderBottomWidth', 'borderRadius', 'backgroundColor', 'fontWeight']),
                enabled: !document.getElementById('server-terms-continue').disabled
            };
            checkbox.click();
            result.disabled = document.getElementById('server-terms-continue').disabled;
            return result;
        });
        assert.deepEqual(controls.dialog, ['rgba(255, 255, 255, 0.15)', '2px', '7px']);
        assert.deepEqual(controls.select, controls.settingsSelect);
        assert.deepEqual(controls.checkbox, controls.settingsCheckbox);
        assert.notEqual(controls.checkmark[0], 'none');
        assert.notEqual(controls.checkmark[1], 'none');
        assert.deepEqual(controls.button, controls.settingsButton);
        assert.ok(controls.enabled && controls.disabled);
        const checkbox = page.locator('#server-terms-checkbox');
        const checkboxBorder = () => checkbox.evaluate(element => getComputedStyle(element).borderColor);
        await page.locator('#server-terms-link').hover();
        await page.waitForTimeout(150);
        const normalBorder = await checkboxBorder();
        await checkbox.hover();
        await page.waitForTimeout(150);
        assert.notEqual(await checkboxBorder(), normalBorder, 'hovering the checkbox highlights its border');
        await page.locator('#server-terms-link').hover();
        await page.waitForTimeout(150);
        assert.equal(await checkboxBorder(), normalBorder, 'hovering the agreement text does not highlight the checkbox');
        const languageSelect = page.locator('#server-terms-language');
        const languageBorder = () => languageSelect.evaluate(element => getComputedStyle(element).borderColor);
        await page.locator('.server-terms-language label').hover();
        await page.waitForTimeout(150);
        const normalLanguageBorder = await languageBorder();
        await languageSelect.hover();
        await page.waitForTimeout(150);
        assert.notEqual(await languageBorder(), normalLanguageBorder, 'hovering the language dropdown highlights its border');
        await page.locator('.server-terms-language label').hover();
        await page.waitForTimeout(150);
        assert.equal(await languageBorder(), normalLanguageBorder, 'hovering the language label does not highlight the dropdown');
        const languages = await page.locator('#server-terms-language option').evaluateAll(options => options.map(option => option.value));
        for(const language of languages) {
            await page.evaluate(language => window.serverI18n.setLanguage(language), language);
            const state = await page.locator('#server-terms').evaluate(dialog => {
                const rect = dialog.getBoundingClientRect();
                return {
                    left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                    scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth,
                    title: dialog.querySelector('#server-terms-title').textContent,
                    agreement: dialog.querySelector('#server-terms-link').textContent,
                    direction: document.documentElement.dir
                };
            });
            assert.ok(state.left >= 0 && state.right <= 280 && state.top >= 0 && state.bottom <= 320, language);
            assert.ok(state.scrollWidth <= state.clientWidth, `${language}: horizontal overflow`);
            assert.ok(state.title && state.agreement, `${language}: missing terms text`);
            assert.equal(state.direction, ['arab', 'ir', 'il'].includes(language) ? 'rtl' : 'ltr');
            await page.locator('#server-terms-decline').scrollIntoViewIfNeeded();
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
