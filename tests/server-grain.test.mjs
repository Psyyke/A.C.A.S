import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

test('console floor stays across the viewport while scrolling multiple engines', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 300, height: 400 } });
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div id="serverBackground"></div><div id="consoles-container">
                <div class="console-section"><div class="log"></div></div>
                <div class="console-section"><div class="log"></div></div>
                <div class="console-section"><div class="log"></div></div>
            </div>`);
        await page.addStyleTag({ content: `
            #serverBackground { background: rgb(70, 65, 60); }
            /* Compare the stationary floor, not the textures on scrolling console surfaces. */
            .console-section, .log { background-image: none; }
        ` });
        await page.evaluate(async () => {
            document.documentElement.classList.add('has-background');
            const image = new Image();
            image.src = '/appServer/ui/images/checkerboard-floor.svg';
            await image.decode();
        });
        const container = page.locator('#consoles-container');
        const difference = async (before, after) => page.evaluate(async ([first, second]) => {
            async function pixels(base64) {
                const image = new Image();
                image.src = `data:image/png;base64,${base64}`;
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext('2d');
                context.drawImage(image, 0, 0);
                return context.getImageData(30, 100, 220, 200).data;
            }
            const a = await pixels(first), b = await pixels(second);
            let total = 0;
            for(let i = 0; i < a.length; i += 4) total += Math.abs(a[i] - b[i]);
            return total / (a.length / 4);
        }, [before.toString('base64'), after.toString('base64')]);
        for(const direction of ['ltr', 'rtl']) {
            await page.evaluate(direction => { document.documentElement.dir = direction; }, direction);
            await container.evaluate(element => { element.scrollLeft = 0; });
            const before = await container.screenshot();
            await container.evaluate((element, direction) => {
                element.scrollLeft = direction === 'rtl' ? -element.scrollWidth : element.scrollWidth;
            }, direction);
            const after = await container.screenshot();
            assert.ok(await difference(before, after) < 0.5, `${direction}: floor should stay visible across the scrolled viewport`);
        }
        const withFloor = await container.screenshot();
        await page.addStyleTag({ content: '#consoles-container::before { background: none !important; }' });
        const withoutFloor = await container.screenshot();
        assert.ok(await difference(withFloor, withoutFloor) > 0.5, 'the floor is actually visible after scrolling');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('narrow controls hide the connection indicator and give AI its own full row', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 601, height: 600 } });
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        const port = page.locator('#portDisplay');
        const status = page.locator('#serverConnectionInfo');
        await port.evaluate(element => { delete element.dataset.i18n; element.textContent = '2800'; });
        await status.evaluate(element => element.setAttribute('aria-label', 'Connected, local port 2800'));
        assert.equal(await status.evaluate(element => getComputedStyle(element).clipPath), 'none');
        for(const width of [600, 534, 500, 320]) {
            await page.setViewportSize({ width, height: 600 });
            assert.equal(await status.evaluate(element => getComputedStyle(element).clipPath), 'inset(50%)', `indicator is hidden at ${width}px`);
            assert.equal(await page.getByRole('status', { name: 'Connected, local port 2800' }).count(), 1);
        }
        for(const width of [500, 412, 320]) {
            await page.setViewportSize({ width, height: 600 });
            for(const direction of ['ltr', 'rtl']) {
                for(const scale of [1, 1.5]) {
                    await page.evaluate(({ direction, scale }) => {
                        document.documentElement.dir = direction;
                        document.documentElement.style.setProperty('--server-font-scale', scale);
                    }, { direction, scale });
                    const boxes = await page.locator('.server-controls-end, #open-local-ai, #portSettingsBtn').evaluateAll(elements =>
                        elements.map(element => {
                            const rect = element.getBoundingClientRect();
                            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
                        }));
                    assert.ok(Math.abs(boxes[0].left - boxes[1].left) < 1 && Math.abs(boxes[0].right - boxes[1].right) < 1,
                        `${width} ${direction} ${scale}: AI fills its row`);
                    assert.ok(Math.abs(boxes[0].left - boxes[2].left) < 1 && Math.abs(boxes[0].right - boxes[2].right) < 1
                        && boxes[1].bottom <= boxes[2].top, `${width} ${direction} ${scale}: settings remains below AI`);
                }
            }
        }
        await page.evaluate(() => document.body.classList.add('independent'));
        assert.equal(await page.locator('#open-local-ai').isVisible(), false);
        assert.equal(await page.locator('#portSettingsBtn').isVisible(), true);
        await page.evaluate(() => document.body.classList.remove('independent'));
        const colors = async () => page.locator('#acas-header, #server-controls').evaluateAll(elements =>
            elements.map(element => getComputedStyle(element).backgroundColor));
        const blurs = async () => page.locator('#acas-header, #server-controls').evaluateAll(elements =>
            elements.map(element => getComputedStyle(element).backdropFilter));
        assert.deepEqual(await colors(), ['rgb(20, 20, 20)', 'rgb(20, 20, 20)']);
        assert.deepEqual(await blurs(), ['blur(6px)', 'blur(6px)']);
        await page.evaluate(() => document.documentElement.classList.add('has-background'));
        assert.deepEqual(await colors(), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
        assert.deepEqual(await blurs(), ['blur(6px)', 'blur(6px)']);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('main settings header stays above the full-height content scrollbar', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 450 } });
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        await page.addScriptTag({ url: `${url}/appServer/ui/js/i18n.js` });
        await page.evaluate(() => document.getElementById('portSettingsDialog').showModal());
        for(const [width, scale, language] of [[1000, 1, 'en'], [320, 1.5, 'fi'], [320, 1.5, 'de'], [320, 1.5, 'arab']]) {
            await page.setViewportSize({ width, height: 450 });
            await page.evaluate(async ({ scale, language }) => {
                document.documentElement.style.setProperty('--server-font-scale', scale);
                await window.serverI18n.setLanguage(language);
            }, { scale, language });
            const state = await page.locator('#portSettingsDialog .settings-scroll').evaluate(scroller => {
                const dialog = scroller.parentElement;
                const header = dialog.querySelector('.server-settings-header');
                const before = header.getBoundingClientRect();
                scroller.scrollTop = 0;
                const atTop = scroller.scrollTop === 0;
                scroller.scrollTop = scroller.scrollHeight;
                const after = header.getBoundingClientRect();
                const content = scroller.getBoundingClientRect();
                const outer = dialog.getBoundingClientRect();
                const track = getComputedStyle(scroller, '::-webkit-scrollbar-track');
                return {
                    separate: header.parentElement === dialog,
                    fullWidth: Math.abs(after.width - dialog.clientWidth) < 1,
                    belowHeader: content.top >= after.bottom,
                    atDialogBottom: Math.abs(content.bottom - (outer.bottom - parseFloat(getComputedStyle(dialog).borderBottomWidth))) < 1,
                    stationary: before.top === after.top,
                    scrollable: scroller.scrollHeight > scroller.clientHeight,
                    atTop,
                    atBottom: Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) < 1,
                    trackTop: parseFloat(track.marginTop),
                    trackBottom: parseFloat(track.marginBottom)
                };
            });
            assert.ok(state.separate && state.fullWidth && state.belowHeader && state.atDialogBottom && state.stationary,
                `${language}: ${JSON.stringify(state)}`);
            assert.ok(state.scrollable && state.atTop && state.atBottom && state.trackTop === 0 && state.trackBottom === 0,
                `${language}: ${JSON.stringify(state)}`);
            assert.equal(await page.locator('#portSettingsCancel').isVisible(), true);
        }
        const previousHeight = await page.locator('#serverSettingsTitle').evaluate(element => element.parentElement.offsetHeight);
        await page.locator('#serverSettingsTitle').evaluate(element => {
            element.textContent = 'A longer settings heading that needs several lines of space';
        });
        const expanded = await page.locator('#portSettingsDialog').evaluate(dialog => {
            const header = dialog.querySelector('.server-settings-header');
            const scroller = dialog.querySelector('.settings-scroll');
            return { height: header.offsetHeight, below: scroller.getBoundingClientRect().top >= header.getBoundingClientRect().bottom };
        });
        assert.ok(expanded.height > previousHeight && expanded.below);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('settings close icons are bolder at different text sizes', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        for(const scale of [0.8, 1, 1.5]) {
            await page.evaluate(scale => document.documentElement.style.setProperty('--server-font-scale', scale), scale);
            const stroke = selector => page.locator(selector).first().evaluate(element =>
                parseFloat(getComputedStyle(element, '::before').webkitTextStrokeWidth));
            const main = await stroke('#portSettingsCancel .bi');
            const engine = await stroke('#engineSettingsClose .bi');
            assert.equal(main, engine);
            assert.ok(main > await stroke('#engineSettingsDialog .file-control .bi-x-lg'), `scale ${scale}`);
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('settings controls highlight only under the pointer, not their labels or gaps', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        await page.addStyleTag({ content: '* { transition: none !important; }' });
        await page.evaluate(() => {
            document.getElementById('boardRenderingSettings').hidden = false;
            document.querySelectorAll('[data-background-setting]').forEach(row => { row.hidden = false; });
            document.querySelectorAll('details').forEach(details => { details.open = true; });
            document.querySelectorAll('.settings-panel :disabled, .local-ai :disabled')
                .forEach(control => { control.disabled = false; });
            document.getElementById('serverBackgroundPick').textContent = 'Choose image';
        });
        for(const panelId of ['portSettingsDialog', 'engineSettingsDialog', 'local-ai']) {
            const panel = page.locator(`#${panelId}`);
            await panel.evaluate(dialog => dialog.showModal());
            const labels = await panel.locator('label').all();
            for(let index = 0; index < labels.length; index++) {
                const label = labels[index];
                const controlId = `hover-control-${panelId}-${index}`;
                const hasControl = await label.evaluate((element, controlId) => {
                    const control = element.control || element.querySelector('input, select, textarea');
                    if(!control || control.hidden || control.type === 'file') return false;
                    control.dataset.hoverControl = controlId;
                    return true;
                }, controlId);
                if(!hasControl) continue;
                const control = panel.locator(`[data-hover-control="${controlId}"]`);
                if(!await control.isVisible()) continue;
                const title = await label.locator('span').count() ? label.locator('span').first() : label;
                await control.scrollIntoViewIfNeeded();
                await page.mouse.move(0, 0);
                const appearance = async () => {
                    if(await control.getAttribute('type') === 'range')
                        return control.screenshot({ animations: 'disabled' });
                    return control.evaluate(element => {
                        const style = getComputedStyle(element);
                        return [style.borderColor, style.backgroundColor, style.color, style.transform, style.boxShadow];
                    });
                };
                const name = await label.textContent();
                const idle = await appearance();
                await title.hover();
                assert.deepEqual(await appearance(), idle, `${panelId}: ${name} title hover`);
                const gap = await label.evaluate(element => {
                    const control = element.control || element.querySelector('input, select, textarea');
                    const title = element.querySelector('span') || element;
                    const a = title.getBoundingClientRect(), b = control.getBoundingClientRect();
                    if(b.left > a.right + 2)
                        return { x: (a.right + b.left) / 2, y: b.top + b.height / 2 };
                    if(b.top > a.bottom + 2)
                        return { x: b.left + b.width / 2, y: (a.bottom + b.top) / 2 };
                    return null;
                });
                if(gap) {
                    await page.mouse.move(gap.x, gap.y);
                    assert.deepEqual(await appearance(), idle, `${panelId}: ${name} gap hover`);
                }
                await control.hover();
                assert.notDeepEqual(await appearance(), idle, `${panelId}: ${name} direct hover`);
            }
            await panel.evaluate(dialog => dialog.close());
        }
        await page.locator('#portSettingsDialog').evaluate(dialog => dialog.showModal());
        await page.evaluate(() => {
            window.backgroundClicks = 0;
            document.getElementById('serverBackgroundPick').addEventListener('click', () => window.backgroundClicks++);
        });
        await page.locator('label[for="serverBackgroundPick"]').click();
        assert.equal(await page.evaluate(() => window.backgroundClicks), 1, 'labels still activate their controls when clicked');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('Pena inputs match engine settings and highlight only when hovered', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
        const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
        await page.goto(`${url}/appServer/ui/index.html`);
        await page.addStyleTag({ content: '.local-ai :is(input, select) { transition: none !important; }' });
        await page.evaluate(() => {
            document.querySelector('.ai-advanced').open = true;
            document.getElementById('local-ai').showModal();
        });
        const appearance = selector => page.locator(selector).evaluate(element => {
            const style = getComputedStyle(element);
            return [style.borderTopWidth, style.borderBottomWidth, style.borderColor, style.borderRadius, style.backgroundColor];
        });
        const numberStyle = await appearance('#engineSettingsDepth');
        const selectStyle = await appearance('#ind-renderVisionSide');
        for(const selector of ['#ai-executable', '#ai-model', '#ai-lora', '#ai-context', '#ai-gpu-layers', '#ai-threads'])
            assert.deepEqual(await appearance(selector), numberStyle, selector);
        for(const selector of ['#ai-backend', '#ai-vram-mode'])
            assert.deepEqual(await appearance(selector), selectStyle, selector);

        for(const selector of ['#ai-executable', '#ai-context', '#ai-backend']) {
            const input = page.locator(selector);
            const normal = (await appearance(selector))[2];
            await input.hover();
            assert.equal((await appearance(selector))[2], 'rgba(255, 255, 255, 0.38)', selector);
            const label = selector === '#ai-executable' ? page.locator('label[for="ai-executable"]')
                : input.locator('..').locator('span');
            await label.hover();
            assert.equal((await appearance(selector))[2], normal, `${selector} label hover`);
        }
        await page.keyboard.press('Tab');
        await page.locator('#ai-context').focus();
        assert.equal(await page.locator('#ai-context').evaluate(element =>
            getComputedStyle(element).outlineWidth), '2px');
        await page.setViewportSize({ width: 320, height: 600 });
        await page.evaluate(() => document.documentElement.style.setProperty('--server-font-scale', '1.5'));
        const layout = await page.locator('#local-ai').evaluate(dialog => {
            const bounds = dialog.getBoundingClientRect();
            return [...dialog.querySelectorAll('input, select')].map(element => {
                const rect = element.getBoundingClientRect();
                return { id: element.id, left: rect.left - bounds.left, right: rect.right - bounds.right, height: rect.height };
            });
        });
        assert.ok(layout.every(control => control.left >= 0 && control.right <= 0), JSON.stringify(layout));
        assert.equal(new Set(layout.map(control => control.height)).size, 1, 'Pena controls retain matching heights');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('active selected engine cards use the same color for the border and inset', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div class="engine-grid">
                <div class="engine-card active independent-selected" style="flex:none;width:280px;height:120px;transition:none"></div>
                <div class="engine-card active" style="flex:none;width:280px;height:120px;transition:none"></div>
            </div>`);
        await page.evaluate(() => document.body.classList.add('independent'));
        const selected = page.locator('.independent-selected');
        const active = page.locator('.engine-card').nth(1);
        const border = locator => locator.evaluate(element => getComputedStyle(element).borderBottomColor);
        const activeColor = await border(active);
        const opacity = color => Number(color.match(/,\s*([\d.]+)\)$/)[1]);
        assert.ok(opacity(activeColor) > 0.22 && opacity(activeColor) < 0.55);
        assert.equal(await border(selected), activeColor);
        const inset = await selected.evaluate(element => getComputedStyle(element).boxShadow);
        assert.ok(inset.startsWith(activeColor), inset);

        const image = (await selected.screenshot()).toString('base64');
        const borderWidth = await selected.evaluate(element => parseFloat(getComputedStyle(element).borderBottomWidth));
        const colors = await page.evaluate(async ({ base64, borderWidth }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            const { data } = context.getImageData(0, 0, image.width, image.height);
            const average = y => {
                let sum = 0;
                for(let x = 20; x < image.width - 20; x++) sum += data[(y * image.width + x) * 4];
                return sum / (image.width - 40);
            };
            return { inset: average(image.height - borderWidth - 1), bottom: average(image.height - 1) };
        }, { base64: image, borderWidth });
        assert.ok(Math.abs(colors.inset - colors.bottom) < 4, JSON.stringify(colors));

        await selected.hover();
        await active.hover();
        const activeHoverColor = await border(active);
        assert.ok(opacity(activeHoverColor) > opacity(activeColor) && opacity(activeHoverColor) < 0.7);
        await selected.hover();
        assert.equal(await border(selected), activeHoverColor);
        await page.mouse.move(0, 0);
        await selected.evaluate(element => element.classList.remove('active'));
        assert.notEqual(await border(selected), activeColor, 'inactive selection remains distinct from an active engine');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('empty library hint uses a bolder font', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div class="engine-empty-state"><b>No engines added yet</b><span>Add an engine binary</span></div>`);
        assert.ok(await page.locator('.engine-empty-state span').evaluate(element =>
            Number(getComputedStyle(element).fontWeight) > 400));
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('engine card has a thicker bottom edge without clipping the path', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div class="engine-grid"><div class="engine-card">
                <div class="top">Engine</div><div class="bottom">
                    <div class="engine-filename">engine.exe</div><p class="engine-path">C:\\engines\\engine.exe</p>
                </div>
            </div></div>`);
        const card = page.locator('.engine-card');
        for(const scale of [1, 1.5]) {
            await page.evaluate(scale => document.documentElement.style.setProperty('--server-font-scale', scale), scale);
            await card.hover();
            const state = await card.evaluate(element => ({
                border: parseFloat(getComputedStyle(element).borderBottomWidth),
                gap: element.getBoundingClientRect().bottom - element.querySelector('.engine-path').getBoundingClientRect().bottom
            }));
            assert.ok(state.border >= 5 && state.gap >= state.border, `path must remain above the thicker border: ${JSON.stringify(state)}`);
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('engine cards keep woven backgrounds without changing their base color or blur', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div id="serverBackground"></div><div class="engine-grid">
                <div class="engine-card" style="flex:none;width:280px;height:120px"></div>
            </div>`);
        await page.evaluate(async () => {
            await Promise.all(['background-grain.png', 'background-weave.svg'].map(async name => {
                const image = new Image();
                image.src = `/appServer/ui/images/${name}`;
                await image.decode();
            }));
        });
        const card = page.locator('.engine-card');
        await card.evaluate(element => { element.style.backgroundImage = 'none'; });
        const plain = (await card.screenshot()).toString('base64');
        await card.evaluate(element => {
            element.style.backgroundImage = 'var(--weave), -webkit-cross-fade(url("/appServer/ui/images/background-grain.png"), linear-gradient(transparent, transparent), 80%)';
            element.style.backgroundSize = 'var(--grain-size)';
        });
        const previous = (await card.screenshot()).toString('base64');
        await card.evaluate(element => { element.style.backgroundSize = ''; });
        await card.evaluate(element => { element.style.backgroundImage = ''; });
        const grain = (await card.screenshot()).toString('base64');
        const difference = await page.evaluate(async ([plain, grain, previous]) => {
            async function pixels(base64) {
                const image = new Image();
                image.src = `data:image/png;base64,${base64}`;
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext('2d');
                context.drawImage(image, 0, 0);
                return context.getImageData(0, 0, image.width, image.height).data;
            }
            const before = await pixels(plain), after = await pixels(grain), old = await pixels(previous);
            let total = 0, changed = 0;
            for(let i = 0; i < before.length; i += 4) {
                const delta = Math.abs(before[i] - after[i]);
                total += delta;
                if(delta > 0) changed++;
            }
            const contrast = data => {
                let total = 0, count = 0;
                for(let y = 10; y < 100; y++) for(let x = 10; x < 260; x++) {
                    total += Math.abs(data[(y * 280 + x) * 4] - data[(y * 280 + x + 2) * 4]);
                    count++;
                }
                return total / count;
            };
            return { mean: total / (before.length / 4), changed: changed / (before.length / 4),
                previousContrast: contrast(old), contrast: contrast(after) };
        }, [plain, grain, previous]);
        assert.ok(difference.changed > 0.1 && difference.mean > 0.5 && difference.mean < 12,
            `woven background should remain visible: ${JSON.stringify(difference)}`);
        assert.ok(difference.contrast > difference.previousContrast * 1.1,
            `the card weave is a little more distinct than before: ${JSON.stringify(difference)}`);
        for(const customBackground of [false, true]) {
            await page.evaluate(enabled => document.documentElement.classList.toggle('has-background', enabled), customBackground);
            const style = await card.evaluate(element => {
                const css = getComputedStyle(element);
                return { image: css.backgroundImage, color: css.backgroundColor, size: css.backgroundSize, blur: css.backdropFilter };
            });
            assert.match(style.image, /background-grain\.png/);
            assert.equal(style.color, 'rgba(0, 0, 0, 0.15)');
            assert.equal(style.size, '80px 100%, 80px 100%, 80px 80px');
            assert.equal(style.blur, 'blur(10px)');
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('custom background has no shaded strip above the engine library', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1.25 });
    await page.goto(url);
    await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
        <div id="serverBackground"></div><header id="server-controls" style="height:60px"></header>
        <div id="engine-library-heading" class="engine-library-heading" style="height:60px"></div>`);
    await page.evaluate(async () => {
        document.documentElement.classList.add('has-background');
        document.documentElement.style.setProperty('--background-image', 'linear-gradient(#808080, #808080)');
        document.documentElement.style.setProperty('--background-dim', '0');
        await Promise.all(['background-grain.png', 'background-weave.svg'].map(async name => {
            const image = new Image();
            image.src = `/appServer/ui/images/${name}`;
            await image.decode();
        }));
    });
    const heading = await page.locator('#engine-library-heading').boundingBox();
    const strips = await Promise.all([heading.y - 12, heading.y + 4].map(y =>
        page.screenshot({ clip: { x: 20, y, width: 360, height: 8 } })));
    const brightness = await page.evaluate(async images => Promise.all(images.map(async base64 => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        let total = 0;
        for(let i = 0; i < pixels.length; i += 4) total += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
        return total / (pixels.length / 4);
    })), strips.map(image => image.toString('base64')));
    assert.ok(Math.abs(brightness[0] - brightness[1]) < 1,
        `the strip above the library should match the background below: ${JSON.stringify(brightness)}`);
});

test('woven backgrounds stay visible through blur at fractional DPI without painting over text', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1.25 });
    await page.goto(url);
    await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
        <div id="serverBackground"></div><header id="acas-header" style="height:80px;position:relative">
            <button id="texture-control">Test control</button>
            <span id="texture-ink" style="position:absolute;left:125px;top:50px;color:#fff;font:24px monospace">MMMM</span>
        </header><div class="engine-grid"><div class="engine-card" style="height:120px;transition:none"></div></div>`);
    await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(['background-grain.png', 'background-weave.svg'].map(async name => {
            const image = new Image();
            image.src = `/appServer/ui/images/${name}`;
            await image.decode();
        }));
    });
    for(const custom of [false, true]) {
        await page.evaluate(custom => {
            document.documentElement.classList.toggle('has-background', custom);
            document.documentElement.style.setProperty('--background-image', 'linear-gradient(120deg, #916477, #397d8c)');
            document.documentElement.style.setProperty('--background-blur', '0px');
            document.documentElement.style.setProperty('--background-dim', '20');
        }, custom);
        const headerBounds = await page.locator('#acas-header').boundingBox();
        const clip = { x: 200, y: headerBounds.y + 8, width: 180, height: headerBounds.height - 16 };
        const styled = await page.screenshot({ clip });
        const inkStyled = await page.locator('#texture-ink').screenshot();
        assert.ok((await page.screenshot({ clip })).equals(styled), `${custom ? 'custom' : 'plain'} texture must not animate`);
        await page.evaluate(() => document.documentElement.style.setProperty('--weave', 'linear-gradient(transparent, transparent)'));
        const plain = await page.screenshot({ clip });
        const inkPlain = await page.locator('#texture-ink').screenshot();
        const difference = await page.evaluate(async ([a, b, inkA, inkB]) => {
            const pixels = async base64 => {
                const image = new Image();
                image.src = `data:image/png;base64,${base64}`;
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = image.width; canvas.height = image.height;
                const context = canvas.getContext('2d');
                context.drawImage(image, 0, 0);
                return context.getImageData(0, 0, image.width, image.height);
            };
            const firstImage = await pixels(a), secondImage = await pixels(b);
            const first = firstImage.data, second = secondImage.data, width = firstImage.width;
            const texturedInk = (await pixels(inkA)).data, plainInk = (await pixels(inkB)).data;
            let inkCore = 0, inkChanged = 0;
            for(let i = 0; i < plainInk.length; i += 4) {
                if(plainInk[i] !== 255 || plainInk[i + 1] !== 255 || plainInk[i + 2] !== 255) continue;
                inkCore++;
                if(texturedInk[i] !== 255 || texturedInk[i + 1] !== 255 || texturedInk[i + 2] !== 255) inkChanged++;
            }
            let total = 0, brightness = 0, changed = 0, top = 0, bottom = 0, horizontal = 0, vertical = 0;
            const third = Math.floor(first.length / 4 / 3);
            for(let i = 0; i < first.length; i += 4) {
                const delta = Math.abs(first[i] - second[i]);
                total += delta;
                if(delta) changed++;
                if(i / 4 < third) top += delta;
                if(i / 4 >= first.length / 4 - third) bottom += delta;
                const signed = first[i] - second[i];
                brightness += (signed + first[i + 1] - second[i + 1] + first[i + 2] - second[i + 2]) / 3;
                if(i / 4 % width < width - 1) horizontal += Math.abs(signed - (first[i + 4] - second[i + 4]));
                if(i + width * 4 < first.length) vertical += Math.abs(signed - (first[i + width * 4] - second[i + width * 4]));
            }
            return { mean: total / (first.length / 4), brightness: brightness / (first.length / 4), changed: changed / (first.length / 4),
                top: top / third, bottom: bottom / third, directionRatio: horizontal / vertical, inkCore, inkChanged };
        }, [styled.toString('base64'), plain.toString('base64'), inkStyled.toString('base64'), inkPlain.toString('base64')]);
        assert.ok(difference.changed > 0.8 && difference.mean > 1 && difference.mean < (custom ? 22 : 6),
            `${custom ? 'custom' : 'plain'} background texture should remain subtle: ${JSON.stringify(difference)}`);
        assert.ok(difference.brightness < -1, `weave should darken backgrounds instead of brightening them: ${JSON.stringify(difference)}`);
        if(!custom) assert.ok(Math.abs(difference.bottom - difference.top) < 0.5,
            `texture strength should stay uniform from top to bottom: ${JSON.stringify(difference)}`);
        assert.ok(difference.top > 0.8, 'the header keeps a visible texture');
        assert.ok(difference.inkCore > 20);
        assert.equal(difference.inkChanged, 0, 'weave must not darken or pattern opaque text pixels');
        assert.ok(difference.directionRatio > 0.8 && difference.directionRatio < 1.2,
            `woven pixels must alternate in both directions, not form vertical stripes: ${JSON.stringify(difference)}`);
        await page.evaluate(() => document.documentElement.style.removeProperty('--weave'));
    }
    let clicks = 0;
    await page.exposeFunction('textureClicked', () => { clicks++; });
    await page.locator('#texture-control').evaluate(button => button.addEventListener('click', () => window.textureClicked()));
    await page.locator('#texture-control').click();
    assert.equal(clicks, 1);
    await page.evaluate(() => {
        const floor = document.createElement('div');
        floor.id = 'consoles-container';
        document.body.appendChild(floor);
    });
    const floor = page.locator('#consoles-container');
    const texturedFloor = await floor.screenshot();
    await page.evaluate(() => document.documentElement.style.setProperty('--weave', 'none'));
    assert.ok(!(await floor.screenshot()).equals(texturedFloor), 'the empty log floor also keeps its background texture in view');
    await page.evaluate(() => document.documentElement.style.removeProperty('--weave'));
    await page.evaluate(() => {
        const dialog = document.createElement('dialog');
        dialog.className = 'prompt-dialog settings-panel';
        dialog.style.cssText = 'width:300px;height:180px';
        dialog.innerHTML = '<header class="server-settings-header" style="height:80px"><button id="modal-texture-control">Modal control</button></header>';
        document.body.appendChild(dialog);
        dialog.showModal();
        document.getElementById('modal-texture-control').addEventListener('click', () => window.textureClicked());
    });
    const header = page.locator('.server-settings-header');
    const textured = await header.screenshot();
    await page.evaluate(() => document.documentElement.style.setProperty('--weave', 'none'));
    assert.ok(!(await header.screenshot()).equals(textured), 'modal headers keep their background texture above the backdrop blur too');
    await page.locator('#modal-texture-control').click();
    assert.equal(clicks, 2);
});

test('server surfaces layer fine grain with the weave and keep darker engine cards', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/main.css">
            <div id="acas-header"></div><header id="server-controls"></header>
            <div class="engine-library-heading"></div><div class="engine-grid">
                <div class="engine-card" id="idle"></div><div class="engine-card active" id="active"></div>
            </div><div id="console-toolbar"></div><div id="consoles-container"></div>
            <div class="console-section"><div class="console-header"></div><div class="log"></div></div>
            <div class="prompt-dialog server-settings"></div>`);
        await page.addStyleTag({ content: '.engine-card { transition: none; }' });
        for(const selector of ['body', '#acas-header', '#server-controls', '.engine-library-heading', '.engine-grid',
            '.console-section', '.console-header', '.log', '.prompt-dialog.server-settings']) {
            const style = await page.locator(selector).evaluate(element => ({
                image: getComputedStyle(element).backgroundImage, size: getComputedStyle(element).backgroundSize
            }));
            assert.match(style.image, /background-grain\.png/, selector);
            assert.deepEqual(style.size.split(',').slice(0, 2).map(size => size.trim()),
                ['80px 100%', '80px 80px'], selector);
        }
        const floatingToolbar = await page.locator('#console-toolbar').evaluate(element => {
            const style = getComputedStyle(element, '::before');
            return { image: style.backgroundImage, size: style.backgroundSize, color: style.backgroundColor };
        });
        assert.match(floatingToolbar.image, /background-grain\.png/);
        assert.equal(floatingToolbar.size, '80px 100%, 80px 80px');
        assert.equal(floatingToolbar.color, 'rgba(18, 18, 18, 0.55)');
        for(const selector of ['.engine-library-heading', '.engine-grid']) {
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(20, 20, 20)');
        }
        assert.equal(await page.locator('.console-header').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(16, 16, 16)');
        for(const selector of ['#idle', '#active'])
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0.15)');
        const toolbar = await page.locator('#console-toolbar').evaluate(element => {
            const style = getComputedStyle(element);
            return { width: style.borderTopWidth, color: style.borderTopColor };
        });
        assert.deepEqual(toolbar, { width: '1px', color: 'rgb(28, 28, 28)' });
        const emptyConsole = await page.locator('#consoles-container').evaluate(element => {
            const style = getComputedStyle(element);
            const floor = getComputedStyle(element, '::before');
            return { background: style.backgroundColor, image: floor.backgroundImage, size: floor.backgroundSize,
                transform: floor.transform, position: floor.position,
                fade: getComputedStyle(element, '::after').backgroundImage, pointerEvents: floor.pointerEvents };
        });
        assert.equal(emptyConsole.background, 'rgb(20, 20, 20)');
        assert.match(emptyConsole.image, /checkerboard-floor\.svg/);
        const [floorWidth, floorHeight] = emptyConsole.size.split(' ').map(value => parseFloat(value));
        assert.ok(floorWidth > 0 && floorHeight > 0 && Math.abs(floorWidth / floorHeight - 1000 / 600) < 0.01,
            `floor keeps its aspect ratio: ${emptyConsole.size}`);
        assert.equal(emptyConsole.transform, 'none');
        assert.equal(emptyConsole.position, 'sticky');
        assert.match(emptyConsole.fade, /linear-gradient/);
        assert.match(emptyConsole.fade, /background-grain\.png/);
        assert.equal(await page.locator('#consoles-container').evaluate(element =>
            getComputedStyle(element, '::after').backgroundSize), '80px 100%, 80px 80px, 100% 100%');
        assert.equal(emptyConsole.pointerEvents, 'none');
        await page.locator('#consoles-container').evaluate(element => {
            const consoleSection = document.querySelector('.console-section');
            element.appendChild(consoleSection);
        });
        assert.equal(await page.locator('.console-section').evaluate(element =>
            getComputedStyle(element).backgroundColor), 'rgba(20, 20, 20, 0.88)');
        assert.equal(await page.locator('.log').evaluate(element =>
            getComputedStyle(element).backgroundColor), 'rgb(15, 15, 15)');
        assert.match(await page.locator('#consoles-container').evaluate(element =>
            getComputedStyle(element, '::before').backgroundImage), /checkerboard-floor/);
        await page.evaluate(() => document.body.classList.add('panels-collapsed'));
        const collapsedToolbar = await page.locator('#console-toolbar').evaluate(element => {
            const style = getComputedStyle(element);
            return [style.backgroundImage, style.backgroundColor, style.borderTopWidth];
        });
        assert.deepEqual(collapsedToolbar, ['none', 'rgba(0, 0, 0, 0)', '0px']);
        await page.evaluate(() => document.body.classList.remove('panels-collapsed'));
        const floorSize = await page.evaluate(async () => {
            const image = new Image();
            image.src = '/appServer/ui/images/checkerboard-floor.svg';
            await image.decode();
            return [image.naturalWidth, image.naturalHeight];
        });
        assert.deepEqual(floorSize, [1000, 600]);
        for(const selector of ['#idle', '#active']) {
            await page.locator(selector).hover();
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0.15)');
        }

        const source = readFileSync(new URL('../app/assets/js/gui/backgroundGrain.js', import.meta.url), 'utf8')
            .replaceAll('export function ', 'function ');
        await page.addScriptTag({ content: source });
        const matches = await page.evaluate(async () => {
            const img = new Image();
            img.src = '/appServer/ui/images/background-grain.png';
            await img.decode();
            const expected = getBackgroundGrainTile();
            const actual = document.createElement('canvas');
            actual.width = img.width;
            actual.height = img.height;
            const context = actual.getContext('2d');
            context.drawImage(img, 0, 0);
            const expectedPixels = expected.getContext('2d').getImageData(0, 0, expected.width, expected.height).data;
            return img.width === expected.width && img.height === expected.height &&
                context.getImageData(0, 0, img.width, img.height).data.every((value, index) => value === expectedPixels[index]);
        });
        assert.equal(matches, true);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
