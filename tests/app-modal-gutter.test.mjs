import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

test('modal gutter follows the theme without shading the scrolled page', async () => {
    const styles = await Promise.all([
        readFile(new URL('../app/gui.css', import.meta.url), 'utf8'),
        readFile(new URL('../assets/css/custom-scroll.css', import.meta.url), 'utf8'),
        readFile(new URL('../assets/css/custom-inputs.css', import.meta.url), 'utf8')
    ]);
    const browser = await chromium.launch({ args: ['--disable-features=OverlayScrollbar'] });
    try {
        for(const width of [390, 800]) {
            const page = await browser.newPage({ viewport: { width, height: 600 }, deviceScaleFactor: 1 });
            for(const color of ['#5f8895', '#b04020']) {
                await page.setContent('<div style="height:200vh;flex:none"></div><dialog><div class="floaty-container">Floaty</div></dialog>');
                for(const content of styles) await page.addStyleTag({ content });
                await page.evaluate(color => {
                    document.documentElement.style.setProperty('--background-texture-base', color);
                    document.body.style.backgroundColor = color;
                    scrollTo(0, 200);
                }, color);
                const widthBefore = await page.evaluate(() => document.body.getBoundingClientRect().width);
                await page.evaluate(() => {
                    document.querySelector('dialog').showModal();
                    document.body.style.overflow = 'hidden';
                });
                assert.equal(await page.evaluate(() => document.body.getBoundingClientRect().width), widthBefore);

                const screenshot = await page.screenshot();
                const pixels = await page.evaluate(async data => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${data}`;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const context = canvas.getContext('2d');
                    context.drawImage(image, 0, 0);
                    const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
                    return { top: pixel(10, 100), bottom: pixel(10, 550), gutter: pixel(image.width - 1, 550) };
                }, screenshot.toString('base64'));

                const rgb = color.match(/\w\w/g).map(value => parseInt(value, 16));
                const near = (actual, expected) => actual.every((value, i) => Math.abs(value - expected[i]) <= 1);
                assert.ok(near(pixels.top, rgb.map(value => Math.round(value * 0.84))), `unexpected page color: ${pixels.top}`);
                assert.deepEqual(pixels.bottom, pixels.top);
                assert.ok(near(pixels.gutter, rgb.map(value => Math.round(value * 0.27))), `unexpected gutter color: ${pixels.gutter}`);
            }
            await page.close();
        }
    } finally {
        await browser.close();
    }
});
