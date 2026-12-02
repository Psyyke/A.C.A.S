import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

for(const domain of ['example.test', 'Screenshare']) test(`disconnected ${domain} instances close and their warning disappears after about 1.5 seconds`, async () => {
    const manager = readFileSync(new URL('../app/assets/js/instanceManager.js', import.meta.url), 'utf8');
    const toast = readFileSync(new URL('../app/assets/js/misc/toastMessage.js', import.meta.url), 'utf8');
    const translations = ['misc/featureTranslations.js', 'screenBoard/translations.js'].map(path =>
        readFileSync(new URL(`../app/assets/js/${path}`, import.meta.url), 'utf8')
            .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '')).join('\n');
    const catalog = JSON.parse(readFileSync(new URL('../assets/i18n/fi.json', import.meta.url), 'utf8')).translations;
    const start = manager.lastIndexOf('setInterval(() => {');
    assert.ok(start >= 0);
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><body></body>');
        const elapsed = await page.evaluate(async ({ manager, toast, translations, catalog, domain }) => {
            new Function(`${toast}; window.toast = toast;`)();
            window.TRANS_OBJ = catalog;
            window.closedInstance = false;
            window.AcasInstances = [{ domain, date: Date.now() - 11000, instance: {
                close: () => { window.closedInstance = true; }
            } }];
            let check;
            const original = window.setInterval;
            window.setInterval = callback => { check = callback; };
            new Function(`${translations}\n${manager}`)();
            window.setInterval = original;
            const started = performance.now();
            check();
            if(!window.closedInstance) throw new Error('Instance was not closed');
            if(!document.querySelector('.acas-toast')) throw new Error('Warning was not shown');
            const name = domain === 'Screenshare' ? catalog.screenBoard.name : domain;
            if(!document.querySelector('.acas-toast-content').textContent.endsWith(`(${name})`))
                throw new Error('Instance name was not localized');
            await new Promise((resolve, reject) => {
                const timer = original(() => {
                    if(!document.querySelector('.acas-toast')) {
                        clearInterval(timer);
                        resolve();
                    } else if(performance.now() - started > 3000) {
                        clearInterval(timer);
                        reject(new Error('Warning did not disappear'));
                    }
                }, 20);
            });
            return performance.now() - started;
        }, { manager: manager.slice(start), toast, translations, catalog, domain });
        assert.ok(elapsed >= 1400 && elapsed < 2200, `toast lasted ${elapsed}ms`);
    } finally {
        await browser.close();
    }
});
