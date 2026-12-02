import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

test('Safari font preparation captures without iteration logs', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
        });
        const page = await context.newPage();
        const messages = [];
        page.on('console', message => messages.push(message.text()));
        await page.goto(url);
        await page.setContent(`<div id="board" style="width: 40px; height: 40px">
            <div style="width: 100%; height: 100%; background-image: linear-gradient(rgb(180, 90, 50), rgb(180, 90, 50))"></div>
        </div>`);
        await page.addScriptTag({ url: `${url}/assets/libraries/SnapDOM/snapdom.min.js` });
        for(const options of [{ embedFonts: true, dpr: 1 }, { fast: true, dpr: 1 }]) {
            const result = await page.evaluate(async options => {
                const canvas = await window.snapdom.toCanvas(document.getElementById('board'), options);
                return { width: canvas.width, height: canvas.height, pixel: [...canvas.getContext('2d').getImageData(20, 20, 1, 1).data] };
            }, options);
            assert.ok(result.width >= 40 && result.height >= 40);
            assert.deepEqual(result.pixel, [180, 90, 50, 255]);
        }
        assert.deepEqual(messages.filter(message => /Iteraci.n n.mero:/.test(message)), []);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
