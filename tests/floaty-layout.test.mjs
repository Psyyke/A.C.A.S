import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

async function fixture(t, live = false) {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
    t.after(async () => {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    });
    const page = await browser.newPage();
    if(live) {
        await page.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
        await page.addInitScript(() => {
            document.addEventListener('acas-settings-updated', () => { window.settingsReady = true; });
            Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
                configurable: true,
                value: async () => { throw new DOMException('A user gesture is required', 'InvalidStateError'); }
            });
        });
    } else {
        const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
        await page.route(`${url}/app/`, route => route.fulfill({ contentType: 'text/html', body: html }));
    }
    await page.goto(`${url}/app/`);
    if(live) {
        await page.locator('#tos-container:not(.hidden)').waitFor();
        await page.evaluate(async () => {
            await USERSCRIPT.setValue('isTosAccepted', true);
            await USERSCRIPT.setValue('acasGhostWelcomePending', false);
        });
        await page.reload();
        await page.waitForFunction(() => window.settingsReady);
        await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
        await page.evaluate(() => document.fonts.ready);
    }
    await page.evaluate(() => {
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
        document.querySelector('#acas-settings-container').classList.remove('hidden');
    });
    return page;
}

test('floaty save presses keep narrow dialogs free of horizontal overflow', async t => {
    const page = await fixture(t);
    for(const width of [360, 480, 700, 1000]) {
        await page.setViewportSize({ width, height: 800 });
        for(const id of ['accessibility-floaty', 'feedback-floaty']) {
            const dialog = page.locator(`#${id}`);
            await dialog.evaluate(element => element.showModal());
            const measure = () => dialog.evaluate(element => ({
                width: element.clientWidth,
                scrollWidth: element.scrollWidth,
                height: element.getBoundingClientRect().height
            }));
            const before = await measure();
            const button = dialog.locator('.floaty-close-btn');
            await button.hover();
            await page.mouse.down();
            try {
                assert.equal(await button.evaluate(element => element.matches(':active')), true);
                const pressed = await measure();
                assert.equal(pressed.scrollWidth, pressed.width, `${id} at ${width}px while pressed`);
                assert.deepEqual(pressed, before, `${id} at ${width}px keeps its layout`);
            } finally {
                await page.mouse.up();
                await dialog.evaluate(element => element.close());
            }
        }
    }

    const borders = await page.evaluate(() => {
        const elements = [
            document.querySelector('#hide-assist-keybind-dropdown'),
            document.querySelector('[data-key="concealAssistanceAutoDelayMs"]').closest('.custom-input')
        ];
        return elements.map(element => {
            const style = getComputedStyle(element);
            return [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor, style.marginLeft, style.paddingLeft];
        });
    });
    assert.notEqual(borders[0][0], '0px');
    assert.deepEqual(borders[0], borders[1]);
});

test('checkbox presses compress the border without shifting settings or losing edge clicks', async t => {
    const page = await fixture(t, true);
    await page.addStyleTag({ content: `
        *, *::before, *::after { transition: none !important; animation: none !important; }
        .checkbox-container::before { border-color: rgb(255, 0, 255) !important; }
    ` });
    const borderPixels = async container => {
        const box = await container.boundingBox();
        const png = await page.screenshot({ clip: {
            x: Math.floor(box.x), y: Math.floor(box.y),
            width: Math.ceil(box.width), height: Math.ceil(box.height) + 2
        } });
        return page.evaluate(async base64 => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            const { data } = context.getImageData(Math.floor(image.width / 2), 0, 1, image.height);
            let count = 0;
            for(let i = 0; i < data.length; i += 4) {
                if(data[i] - data[i + 1] > 100 && data[i + 2] - data[i + 1] > 100) count++;
            }
            return count;
        }, png.toString('base64'));
    };
    for(const [width, zoom] of [[320, 1], [375, 1], [375, 0.9], [483, 1.1], [700, 1.25], [1000, 1]]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(zoom => { document.documentElement.style.zoom = zoom; }, zoom);
        const concealmentWidths = await page.evaluate(() => [
            document.querySelector('#hide-assist-keybind-dropdown .dropdown-input-container').getBoundingClientRect().width,
            document.querySelector('[data-key="concealAssistanceAutoDelayMs"]').getBoundingClientRect().width
        ]);
        assert.ok(Math.abs(concealmentWidths[0] - concealmentWidths[1]) < 0.1,
            `concealment controls match at ${width}px zoom ${zoom}: ${concealmentWidths}`);
        for(const key of ['reverseSide', 'moveAsFilledSquares']) {
            const input = page.locator(`input[data-key="${key}"]`);
            const container = input.locator('..');
            const dialog = input.locator('xpath=ancestor::dialog');
            if(await dialog.count()) await dialog.evaluate(element => element.showModal());
            await input.scrollIntoViewIfNeeded();
            const measure = () => input.evaluate(element => {
                const container = element.parentElement;
                const rect = container.getBoundingClientRect();
                const inputRect = element.getBoundingClientRect();
                const fillRect = container.querySelector('.checkbox-fill').getBoundingClientRect();
                const face = getComputedStyle(container, '::before');
                const ancestors = [];
                for(let ancestor = container.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    const box = ancestor.getBoundingClientRect();
                    ancestors.push([box.x, box.y, box.width, box.height]);
                }
                return {
                    top: rect.top, bottom: rect.bottom, height: rect.height,
                    inputBox: [inputRect.x, inputRect.y, inputRect.width, inputRect.height],
                    fillTop: fillRect.top,
                    faceBorder: parseFloat(face.borderBottomWidth),
                    faceOutline: [face.outlineWidth, face.outlineStyle, face.borderRadius],
                    border: parseFloat(getComputedStyle(container).borderBottomWidth),
                    checked: element.checked, ancestors,
                    nextRow: [...document.querySelectorAll('.custom-input')]
                        .filter(row => row.querySelector('[data-key="moveDisplayDelay"]'))
                        .map(row => {
                            const box = row.getBoundingClientRect();
                            return [box.x, box.y, box.width, box.height];
                        })
                };
            });

            for(const position of ['center', 'top']) {
                await input.hover();
                const box = await input.boundingBox();
                await page.mouse.move(box.x + box.width / 2, box.y + (position === 'top' ? 1 : box.height / 2));
                const before = await measure();
                const unpressedPixels = await borderPixels(container);
                await page.mouse.down();
                try {
                    const pressed = await measure();
                    const hitsInput = await input.evaluate((element, { x, y }) =>
                        document.elementFromPoint(x, y) === element,
                    { x: box.x + box.width / 2, y: box.y + (position === 'top' ? 1 : box.height / 2) });
                    assert.equal(hitsInput, true, `${key} ${position} hit target at ${width}px zoom ${zoom}`);
                    assert.deepEqual(pressed.ancestors, before.ancestors, `${key} layout at ${width}px zoom ${zoom}`);
                    assert.deepEqual(pressed.inputBox, before.inputBox);
                    assert.equal(pressed.border, before.border);
                    assert.equal(pressed.top, before.top);
                    assert.equal(pressed.bottom, before.bottom);
                    assert.equal(pressed.height, before.height);
                    assert.ok(Math.abs(pressed.fillTop - before.fillTop - 2 * zoom) < 0.02);
                    assert.ok(pressed.faceBorder < before.faceBorder);
                    assert.deepEqual(pressed.faceOutline, before.faceOutline);
                    assert.notEqual(pressed.faceOutline[1], 'none');
                    assert.deepEqual(pressed.nextRow, before.nextRow, `${key} next row at ${width}px`);
                    const pressedPixels = await borderPixels(container);
                    assert.ok(pressedPixels > 0 && pressedPixels < unpressedPixels,
                        `${key} ${position} at ${width}px zoom ${zoom} visible border compresses from ${unpressedPixels} to ${pressedPixels} pixels`);
                    if(zoom === 1) assert.equal(unpressedPixels - pressedPixels, 2);
                } finally {
                    await page.mouse.up();
                }
                const released = await measure();
                assert.equal(released.checked, !before.checked, `${key} ${position} click toggles`);
                assert.deepEqual({ ...released, checked: before.checked }, before);
            }
            if(await dialog.count()) await dialog.evaluate(element => element.close());
        }
    }
});

test('bordered tool checkbox faces fit their unchanged layout slots', async t => {
    const page = await fixture(t);
    await page.addStyleTag({ url: new URL('../tools/tools.css', page.url()).href });
    await page.addStyleTag({ url: new URL('../tools/booksmith/booksmith.css', page.url()).href });
    await page.evaluate(() => {
        const section = document.createElement('section');
        section.style.cssText = 'position:fixed;inset:30px auto auto 30px;z-index:99999';
        section.innerHTML = ['elo-mix-toggle', 'book-checkbox-option'].map(className =>
            `<label class="${className}"><span class="checkbox-container"><input type="checkbox"><span class="checkbox-fill">✔</span></span>Tool setting</label>`
        ).join('');
        document.body.append(section);
    });
    for(const [className, width, height] of [['elo-mix-toggle', 32, 34], ['book-checkbox-option', 24, 24]]) {
        const input = page.locator(`.${className} input`);
        const container = input.locator('..');
        await input.hover();
        const before = await container.boundingBox();
        assert.equal(before.width, width);
        assert.equal(before.height, height);
        const measureFace = () => container.evaluate(element => {
            const slot = getComputedStyle(element);
            const face = getComputedStyle(element, '::before');
            return {
                top: parseFloat(face.top) + parseFloat(slot.borderTopWidth) + parseFloat(face.marginTop),
                left: parseFloat(face.left) + parseFloat(slot.borderLeftWidth),
                bottom: parseFloat(face.bottom) + parseFloat(slot.borderBottomWidth),
                border: parseFloat(face.borderBottomWidth)
            };
        });
        assert.deepEqual(await measureFace(), { top: 0, left: 0, bottom: 0, border: 4 });
        await page.mouse.down();
        try {
            assert.deepEqual(await container.boundingBox(), before);
            assert.deepEqual(await measureFace(), { top: 2, left: 0, bottom: 0, border: 2 });
        } finally {
            await page.mouse.up();
        }
        assert.equal(await input.isChecked(), true);
    }
});
