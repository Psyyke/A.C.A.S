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
        await page.addStyleTag({ content: '#serverBackground { background: rgb(70, 65, 60); }' });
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
        assert.deepEqual(await colors(), ['rgb(16, 16, 16)', 'rgb(20, 20, 20)']);
        await page.evaluate(() => document.documentElement.classList.add('has-background'));
        assert.deepEqual(await colors(), ['rgba(0, 0, 0, 0.32)', 'rgba(20, 20, 20, 0.22)']);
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

test('engine cards add subtle grain without changing their background or blur', async () => {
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
            const image = new Image();
            image.src = '/appServer/ui/images/background-grain.png';
            await image.decode();
        });
        const card = page.locator('.engine-card');
        await card.evaluate(element => { element.style.backgroundImage = 'none'; });
        const plain = (await card.screenshot()).toString('base64');
        await card.evaluate(element => { element.style.backgroundImage = ''; });
        const grain = (await card.screenshot()).toString('base64');
        const difference = await page.evaluate(async ([plain, grain]) => {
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
            const before = await pixels(plain), after = await pixels(grain);
            let total = 0, changed = 0;
            for(let i = 0; i < before.length; i += 4) {
                const delta = Math.abs(before[i] - after[i]);
                total += delta;
                if(delta > 0) changed++;
            }
            return { mean: total / (before.length / 4), changed: changed / (before.length / 4) };
        }, [plain, grain]);
        assert.ok(difference.changed > 0.1 && difference.mean > 0.1 && difference.mean < 4,
            `grain should be visible but subtle: ${JSON.stringify(difference)}`);
        for(const customBackground of [false, true]) {
            await page.evaluate(enabled => document.documentElement.classList.toggle('has-background', enabled), customBackground);
            const style = await card.evaluate(element => {
                const css = getComputedStyle(element);
                return { image: css.backgroundImage, color: css.backgroundColor, size: css.backgroundSize, blur: css.backdropFilter };
            });
            assert.match(style.image, /background-grain\.png/);
            assert.equal(style.color, 'rgba(0, 0, 0, 0.2)');
            assert.equal(style.size, '80px 80px');
            assert.equal(style.blur, 'blur(10px)');
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('server surfaces use a finer grain and darker engine cards', async () => {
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
            '#console-toolbar', '.console-section', '.console-header', '.log', '.prompt-dialog.server-settings']) {
            const style = await page.locator(selector).evaluate(element => ({
                image: getComputedStyle(element).backgroundImage, size: getComputedStyle(element).backgroundSize
            }));
            assert.match(style.image, /background-grain\.png/, selector);
            assert.equal(style.size.split(',')[0], '160px 160px', selector);
        }
        for(const selector of ['.engine-library-heading', '.engine-grid', '#console-toolbar']) {
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(20, 20, 20)');
        }
        assert.equal(await page.locator('.console-header').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(16, 16, 16)');
        for(const selector of ['#idle', '#active'])
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0.2)');
        const toolbar = await page.locator('#console-toolbar').evaluate(element => {
            const style = getComputedStyle(element);
            return { width: style.borderTopWidth, color: style.borderTopColor };
        });
        assert.deepEqual(toolbar, { width: '1px', color: 'rgb(28, 28, 28)' });
        const emptyConsole = await page.locator('#consoles-container').evaluate(element => {
            const style = getComputedStyle(element);
            const floor = getComputedStyle(element, '::before');
            return { background: style.backgroundColor, image: floor.backgroundImage, size: floor.backgroundSize,
                transform: floor.transform, inset: floor.inset,
                fade: getComputedStyle(element, '::after').backgroundImage, pointerEvents: floor.pointerEvents };
        });
        assert.equal(emptyConsole.background, 'rgb(20, 20, 20)');
        assert.match(emptyConsole.image, /checkerboard-floor\.svg/);
        assert.equal(emptyConsole.size, 'cover');
        assert.equal(emptyConsole.transform, 'none');
        assert.equal(emptyConsole.inset, '0px');
        assert.match(emptyConsole.fade, /linear-gradient/);
        assert.match(emptyConsole.fade, /background-grain\.png/);
        assert.equal(await page.locator('#consoles-container').evaluate(element =>
            getComputedStyle(element, '::after').backgroundSize), '160px 160px, 100% 100%');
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
            assert.equal(await page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0.2)');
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
