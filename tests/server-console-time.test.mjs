import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { startServer } from './maia-elo/serve.mjs';

const script = readFileSync(new URL('../appServer/ui/js/console.js', import.meta.url), 'utf8');
const i18n = readFileSync(new URL('../appServer/ui/js/i18n.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../appServer/ui/css/main.css', import.meta.url), 'utf8');
const key = 'acas-server-log-compact-time';

async function consoleAppearanceFixture(t, saved = {}) {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const errors = [], warnings = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if(message.type() === 'warning') warnings.push(message.text()); });
    const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
    const load = async seed => {
        await page.goto(`${url}/appServer/ui/index.html`);
        if(seed) await page.evaluate(values => {
            Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value));
        }, seed);
        await page.addScriptTag({ url: `${url}/appServer/ui/js/i18n.js` });
        await page.evaluate(() => window.serverI18n.ready);
        await page.evaluate(() => {
            window.consolesContainer = document.getElementById('consoles-container');
            window.savedEngines = [];
        });
        await page.addScriptTag({ url: `${url}/appServer/ui/js/console.js` });
        await page.evaluate(() => {
            window.consoleTestId = { engineId: 'e', profileName: 'p', identifierKey: 'appearance' };
            addConsoleView(consoleTestId);
            appendConsoleLogs(['engine', 'user', 'error', 'info', 'system', 'savedConfig', 'defaultStartCommand']
                .map(type => ({ type, text: type, timestamp: 10000 })), consoleTestId);
            document.getElementById('portSettingsDialog').showModal();
        });
    };
    await load(saved);
    return { page, load, errors, warnings };
}

test('console appearance controls match engine swatches, update all logs and survive restart', async t => {
    const { page, load, errors, warnings } = await consoleAppearanceFixture(t);
    const section = page.locator('#consoleAppearanceSettings');
    assert.equal(await section.isVisible(), true, 'available outside Independence mode');
    const inputWidths = await section.locator('.server-settings-row').evaluateAll(rows =>
        rows.map(row => row.querySelector('input, select').getBoundingClientRect().width));
    assert.ok(inputWidths.every((width, index) => index === 0 || width >= inputWidths[index - 1]),
        `controls run from narrowest to widest: ${inputWidths}`);
    assert.deepEqual(await section.evaluate(element => ({
        before: element.previousElementSibling.id,
        after: element.nextElementSibling.querySelector('button').id,
        divider: getComputedStyle(element).borderBottom
    })), { before: 'boardRenderingSettings', after: 'serverBackgroundPick', divider: '1px solid rgba(255, 255, 255, 0.1)' });
    const swatches = section.locator('input[type="color"]');
    assert.equal(await swatches.count(), 8);
    const controls = await swatches.evaluateAll(inputs => inputs.map(input => ({
        width: getComputedStyle(input).width, height: getComputedStyle(input).height,
        border: getComputedStyle(input).border, padding: getComputedStyle(input).padding
    })));
    const engineStyle = await page.locator('#engineSettingsColor-best').evaluate(input => ({
        width: getComputedStyle(input).width, height: getComputedStyle(input).height,
        border: getComputedStyle(input).border, padding: getComputedStyle(input).padding
    }));
    controls.forEach(style => assert.deepEqual(style, engineStyle));
    const checkbox = await page.locator('#server-independence').evaluate(input => ({
        width: getComputedStyle(input).width, height: getComputedStyle(input).height
    }));
    assert.deepEqual({ width: controls[0].width, height: controls[0].height }, checkbox);
    const swatch = swatches.first();
    const border = () => swatch.evaluate(element => getComputedStyle(element).borderColor);
    const normalBorder = await border();
    await section.locator('label[for="serverLogColor-engine"]').hover();
    await page.waitForTimeout(150);
    assert.equal(await border(), normalBorder, 'hovering the title must not activate its swatch');
    await swatch.hover();
    await page.waitForTimeout(150);
    assert.notEqual(await border(), normalBorder);

    assert.deepEqual(await page.locator('.log').evaluate(element => ({
        size: getComputedStyle(element).fontSize, weight: getComputedStyle(element).fontWeight
    })), { size: '14px', weight: '400' });
    const palette = await swatches.evaluateAll(inputs => inputs.map((input, index) => {
        const value = `#${(index + 1).toString(16).repeat(6)}`;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        return { key: input.dataset.logColor, value, rgb: `rgb(${(index + 1) * 17}, ${(index + 1) * 17}, ${(index + 1) * 17})` };
    }));
    const checkPalette = async () => {
        for(const { key, rgb } of palette) {
            const selector = key === 'timestamp' ? '.timestamp' : `.type-${key} .msg-body`;
            const colors = await page.locator(selector).evaluateAll(elements => elements.map(element => getComputedStyle(element).color));
            assert.ok(colors.length > 0);
            assert.ok(colors.every(color => color === rgb), key);
        }
    };
    await checkPalette();
    await page.evaluate(() => {
        const future = { ...consoleTestId, identifierKey: 'future' };
        addConsoleView(future);
        appendConsoleLogs(['engine', 'user', 'error', 'info', 'system', 'savedConfig', 'defaultStartCommand']
            .map(type => ({ type, text: type, timestamp: 10000 })), future);
        appendConsoleLogs(Array.from({ length: 100 }, (_, i) => ({
            timestamp: 10000, type: 'engine', text: `line ${i}`
        })), consoleTestId);
        const log = document.querySelector('[data-console-key="appearance"] .log');
        log.scrollTop = log.scrollHeight;
    });
    await checkPalette();
    await page.locator('#serverLogFontSize').evaluate(input => {
        input.value = '20'; input.dispatchEvent(new Event('input'));
    });
    await page.locator('#serverLogFontWeight').selectOption('700');
    const logState = () => page.locator('.log').evaluateAll(logs => logs.map(log => ({
        size: getComputedStyle(log).fontSize, weight: getComputedStyle(log).fontWeight
    })));
    assert.deepEqual(await logState(), [{ size: '20px', weight: '700' }, { size: '20px', weight: '700' }]);
    const scroll = await page.locator('[data-console-key="appearance"] .log').evaluate(log => ({
        height: log.clientHeight, content: log.scrollHeight, top: log.scrollTop
    }));
    assert.ok(scroll.height > 0 && scroll.content > scroll.height && scroll.content - scroll.height - scroll.top <= 1,
        `font changes preserve bottom anchoring: ${JSON.stringify(scroll)}`);
    await page.evaluate(() => document.documentElement.style.setProperty('--server-font-scale', '1.5'));
    assert.equal((await logState())[0].size, '30px', 'console size still follows global text scaling');
    await page.evaluate(() => document.documentElement.style.removeProperty('--server-font-scale'));
    await page.locator('.log').first().evaluate(log => log.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -120, ctrlKey: true, cancelable: true
    })));
    assert.equal(await page.locator('#serverLogFontSize').inputValue(), '21', 'Ctrl-scroll synchronizes Settings');
    assert.equal(await page.evaluate(() => localStorage.getItem('acas-server-log-font-size')), '21');

    const translations = await page.evaluate(async () => {
        const result = [];
        for(const option of document.querySelector('#server-language').options) {
            await window.serverI18n.setLanguage(option.value);
            result.push([...document.querySelectorAll('#consoleAppearanceSettings label[data-i18n]')]
                .map(label => label.textContent));
        }
        await window.serverI18n.setLanguage('en');
        return result;
    });
    assert.equal(translations.length, 42);
    translations.forEach(labels => {
        assert.equal(labels.length, 11);
        assert.ok(labels.every(label => label && !label.startsWith('console')));
    });
    assert.ok(translations.slice(1).every(labels => labels[0] !== translations[0][0]));
    await load();
    assert.equal(await page.locator('#serverLogFontSize').inputValue(), '21');
    assert.equal(await page.locator('#serverLogFontWeight').inputValue(), '700');
    for(const { key, value } of palette)
        assert.equal(await page.locator(`[data-log-color="${key}"]`).inputValue(), value);
    await checkPalette();
    assert.deepEqual(await logState(), [{ size: '21px', weight: '700' }]);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings.filter(message => !message.startsWith('A preload for ')), []);
});

test('console appearance rejects invalid saved values and reports storage failures', async t => {
    const sizeKey = 'acas-server-log-font-size', appearanceKey = 'acas-server-console-appearance';
    const { page, load, errors, warnings } = await consoleAppearanceFixture(t, { [sizeKey]: '19' });
    assert.equal(await page.locator('#serverLogFontSize').inputValue(), '19', 'existing Ctrl-scroll preference is kept');
    for(const [size, appearance] of [
        ['NaN', 'not json'],
        ['25', JSON.stringify({ weight: 9000, colors: {} })],
        ['9', JSON.stringify({ weight: 700, colors: { engine: 'url(https://example.invalid)' } })]
    ]) {
        const before = warnings.length;
        await load({ [sizeKey]: size, [appearanceKey]: appearance });
        assert.equal(await page.locator('#serverLogFontSize').inputValue(), '14');
        assert.equal(await page.locator('#serverLogFontWeight').inputValue(), '400');
        assert.equal(await page.locator('[data-log-color="engine"]').inputValue(), '#4fc3f7');
        assert.equal(warnings.slice(before).filter(message => message.startsWith('Could not restore console ')).length, 2,
            `invalid stored preferences are reported: ${warnings.slice(before).join('\n')}`);
    }
    const before = warnings.length;
    await page.evaluate(() => {
        Storage.prototype.setItem = () => { throw new DOMException('Storage denied', 'SecurityError'); };
        const color = document.querySelector('[data-log-color="engine"]');
        color.value = '#123456'; color.dispatchEvent(new Event('input'));
        const size = document.getElementById('serverLogFontSize');
        size.value = '18'; size.dispatchEvent(new Event('input'));
    });
    assert.equal(await page.locator('.type-engine').evaluate(element => getComputedStyle(element).color), 'rgb(18, 52, 86)');
    assert.equal(await page.locator('.log').evaluate(element => getComputedStyle(element).fontSize), '18px');
    assert.ok(warnings.slice(before).some(message => message.startsWith('Could not save console appearance:')));
    assert.ok(warnings.slice(before).some(message => message.startsWith('Could not save console font size:')));
    assert.deepEqual(errors, []);
});

test('console font choices apply loaded fonts, preserve scrolling and restore compatible preferences', async t => {
    const { page, load, errors, warnings } = await consoleAppearanceFixture(t);
    const select = page.locator('#serverLogFontFamily');
    assert.equal(await select.inputValue(), 'default');
    await page.evaluate(() => {
        setLogWrapMode('wrap');
        appendConsoleLogs(Array.from({ length: 100 }, (_, i) => ({
            timestamp: 10000, type: 'engine', text: `line ${i} ${'a long console message '.repeat(15)}`
        })), consoleTestId);
        const log = document.querySelector('.log');
        log.scrollTop = log.scrollHeight;
    });
    await select.selectOption('Mona Sans');
    await page.waitForFunction(() => !document.getElementById('serverLogFontFamily').disabled);
    assert.ok(await page.evaluate(() => [...document.fonts]
        .some(face => face.family === 'Mona Sans' && face.status === 'loaded')), 'load the chosen bundled font before applying it');
    const families = () => page.locator('.log, .log .msg-body, .log .timestamp')
        .evaluateAll(elements => elements.map(element => getComputedStyle(element).fontFamily));
    assert.ok((await families()).every(family => family.startsWith('"Mona Sans"')));
    const scroll = await page.locator('.log').evaluate(log => ({
        height: log.clientHeight, content: log.scrollHeight, top: log.scrollTop
    }));
    assert.ok(scroll.height > 0 && scroll.content > scroll.height && scroll.content - scroll.height - scroll.top <= 1,
        `font-family changes preserve bottom anchoring: ${JSON.stringify(scroll)}`);
    await page.evaluate(() => addConsoleView({ ...consoleTestId, identifierKey: 'future' }));
    assert.ok((await families()).every(family => family.startsWith('"Mona Sans"')), 'new panes inherit the font');
    await page.locator('#serverLogFontWeight').selectOption('700');
    await page.locator('[data-log-color="engine"]').evaluate(input => {
        input.value = '#123456'; input.dispatchEvent(new Event('input'));
    });
    await load();
    assert.equal(await select.inputValue(), 'Mona Sans');
    assert.ok((await families()).every(family => family.startsWith('"Mona Sans"')));

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('acas-server-console-appearance')));
    delete saved.font;
    await load({ 'acas-server-console-appearance': JSON.stringify(saved) });
    assert.equal(await select.inputValue(), 'default', 'older preferences without a family keep the original font');
    assert.equal(await page.locator('#serverLogFontWeight').inputValue(), '700');
    assert.equal(await page.locator('[data-log-color="engine"]').inputValue(), '#123456');
    const before = warnings.length;
    await load({ 'acas-server-console-appearance': JSON.stringify({ ...saved, font: 'url(https://example.invalid)' }) });
    assert.equal(await select.inputValue(), 'default');
    assert.equal(await page.locator('#serverLogFontWeight').inputValue(), '700', 'invalid fonts do not discard other preferences');
    assert.equal(await page.locator('[data-log-color="engine"]').inputValue(), '#123456');
    assert.ok(warnings.slice(before).some(message => message.startsWith('Could not restore console font:')));
    await page.evaluate(() => { document.fonts.load = async () => { throw new Error('Font unavailable'); }; });
    await select.selectOption('Rubik');
    await page.waitForFunction(() => !document.getElementById('serverLogFontFamily').disabled);
    assert.equal(await select.inputValue(), 'default', 'failed font loads keep the previous font');
    assert.ok(warnings.some(message => message.startsWith('Could not load console font:')));
    assert.deepEqual(errors, []);
});

test('log-only toggle keeps the normal toolbar border in either mode', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto(url);
        await page.setContent(`<style>${css} #console-toolbar button { transition: none; }</style>
            <div id="console-toolbar">
                <button id="logOnlyToggle" class="acas-fancy-button" aria-pressed="false">L</button>
                <button id="alwaysOnTopToggle" class="acas-fancy-button" aria-pressed="false">P</button>
            </div>`);
        const logButton = page.locator('#logOnlyToggle');
        const pinButton = page.locator('#alwaysOnTopToggle');
        const border = button => button.evaluate(element => getComputedStyle(element).borderColor);
        const normal = await border(pinButton);
        for(const pressed of ['false', 'true']) {
            await logButton.evaluate((element, value) => element.setAttribute('aria-pressed', value), pressed);
            assert.equal(await border(logButton), normal);
            await logButton.hover();
            const hovered = await border(logButton);
            await pinButton.hover();
            assert.equal(hovered, await border(pinButton));
            await page.mouse.move(0, 0);
        }
        await pinButton.evaluate(element => element.setAttribute('aria-pressed', 'true'));
        assert.notEqual(await border(pinButton), normal, 'the pinned window remains highlighted');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('compact filter ellipsizes its placeholder and UCI scrolling moves overflowing log panes', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
        await page.goto(url);
        await page.setContent(`<link rel="stylesheet" href="${url}/appServer/ui/css/custom-scroll.css">
            <style>${css}</style><select id="server-language" hidden></select><div id="consoles-container"></div>`);
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = [{ engineId: 'e', title: 'A very long engine name for this console' }]; ${script}` });
        await page.evaluate(() => addConsoleView({ engineId: 'e', profileName: 'p', identifierKey: 'a' }));
        await page.setViewportSize({ width: 500, height: 600 });
        await page.evaluate(() => addConsoleView({ engineId: 'e', profileName: 'p', identifierKey: 'b' }));
        assert.equal(await page.locator('.console-engine-name').count(), 0);
        assert.deepEqual(await page.locator('.log').first().evaluate(element => ({
            button: getComputedStyle(element, '::-webkit-scrollbar-button').display,
            corner: getComputedStyle(element, '::-webkit-scrollbar-corner').backgroundColor
        })), { button: 'none', corner: 'rgba(0, 0, 0, 0)' });
        await page.evaluate(() => window.serverI18n.setLanguage('fi'));
        const compactFilter = page.locator('.logFilter').first();
        const placeholder = page.locator('.log-filter-placeholder').first();
        await compactFilter.evaluate(element => { element.parentElement.style.flex = '0 0 95px'; });
        await compactFilter.focus();
        const placeholderState = await placeholder.evaluate(element => ({
            text: element.textContent, ellipsis: getComputedStyle(element).textOverflow,
            overflow: element.scrollWidth > element.clientWidth
        }));
        assert.deepEqual(placeholderState, { text: 'Suodata (depth, pv, ...)', ellipsis: 'ellipsis', overflow: true });
        assert.notEqual(await compactFilter.evaluate(element => getComputedStyle(element).caretColor), 'rgba(0, 0, 0, 0)');
        await compactFilter.fill('depth');
        assert.equal(await placeholder.isVisible(), false);
        await compactFilter.fill('');
        assert.equal(await placeholder.isVisible(), true);
        for(const language of ['jp', 'arab']) {
            await page.evaluate(value => window.serverI18n.setLanguage(value), language);
            assert.equal(await placeholder.textContent(), await compactFilter.getAttribute('placeholder'), language);
            assert.equal(await placeholder.evaluate(element => getComputedStyle(element).textOverflow), 'ellipsis', language);
        }
        await page.evaluate(() => document.documentElement.style.setProperty('--server-font-scale', '1.5'));
        assert.equal(await placeholder.evaluate(element => element.scrollWidth > element.clientWidth), true, 'scaled text is ellipsized');
        await page.evaluate(() => document.documentElement.style.removeProperty('--server-font-scale'));
        await compactFilter.evaluate(element => { element.parentElement.style.flex = '0 0 300px'; });
        assert.equal(await placeholder.evaluate(element => element.scrollWidth > element.clientWidth), false);
        await compactFilter.evaluate(element => { element.parentElement.style.flex = ''; });

        const input = page.locator('.cmdInput').first();
        assert.equal(await input.getAttribute('placeholder'), 'UCI "A very long engine name for this console"');
        assert.equal(await input.getAttribute('aria-label'), await input.getAttribute('placeholder'));
        await page.evaluate(() => {
            savedEngines[0].title = 'My engine';
            document.dispatchEvent(new Event('engine-grid-rendered'));
        });
        assert.equal(await input.getAttribute('placeholder'), 'UCI "My engine"');
        const container = page.locator('#consoles-container');
        for(const direction of ['ltr', 'rtl']) {
            await page.evaluate(direction => { document.documentElement.dir = direction; }, direction);
            await input.fill('position fen ' + 'abcdefghijklm '.repeat(100));
            await input.hover();
            await container.evaluate(element => { element.scrollLeft = 0; });
            await page.mouse.wheel(0, 120);
            await page.waitForFunction(() => document.querySelector('#consoles-container').scrollLeft !== 0);
            assert.equal(Math.sign(await container.evaluate(element => element.scrollLeft)), direction === 'rtl' ? -1 : 1);
            await page.mouse.wheel(0, -120);
            await page.waitForFunction(() => document.querySelector('#consoles-container').scrollLeft === 0);
            await page.mouse.wheel(direction === 'rtl' ? -120 : 120, 0);
            await page.waitForFunction(() => document.querySelector('#consoles-container').scrollLeft !== 0);
            assert.equal(await input.evaluate(element => element.dispatchEvent(new WheelEvent('wheel', {
                deltaY: 120, ctrlKey: true, cancelable: true
            }))), true, 'Ctrl-wheel keeps its default behavior');
        }
        await page.evaluate(() => { document.documentElement.dir = 'ltr'; });
        await container.evaluate(element => { element.scrollLeft = 0; });
        assert.equal(await input.evaluate(element => element.dispatchEvent(new WheelEvent('wheel', {
            deltaY: 2, deltaMode: WheelEvent.DOM_DELTA_LINE, cancelable: true
        }))), false);
        assert.equal(await container.evaluate(element => element.scrollLeft), 26, 'line deltas use the input font size');
        await container.evaluate(element => { element.scrollLeft = 0; });
        assert.equal(await input.evaluate(element => element.dispatchEvent(new WheelEvent('wheel', {
            deltaY: 1, deltaMode: WheelEvent.DOM_DELTA_PAGE, cancelable: true
        }))), false);
        assert.equal(await container.evaluate(element => element.scrollLeft), await container.evaluate(element => element.scrollWidth - element.clientWidth));
        await page.setViewportSize({ width: 1000, height: 600 });
        assert.equal(await input.evaluate(element => element.dispatchEvent(new WheelEvent('wheel', {
            deltaY: 120, cancelable: true
        }))), true, 'a non-overflowing pane does not consume wheel events');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('one console shares its header with the toolbar without hiding controls', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
        await page.goto(url);
        await page.setContent(`<style>${css}</style><select id="server-language" hidden></select><div style="height: 40px; flex-shrink: 0"></div>
            <div id="console-toolbar"><div id="panelResizer" tabindex="0"></div>
                <button id="logOnlyToggle">L</button><button id="alwaysOnTopToggle">P</button>
                <button id="consoleLayoutToggle"><i></i></button><button id="panelsToggle">C</button>
            </div><div id="consoles-container"></div>`);
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = [{ engineId: 'e', title: 'Engine' }]; ${script}` });
        const first = { engineId: 'e', profileName: 'default', instanceId: '1', identifierKey: 'a' };
        const second = { engineId: 'e', profileName: 'default', instanceId: '2', identifierKey: 'b' };
        const toolbarHeight = () => page.locator('#console-toolbar').evaluate(el => el.getBoundingClientRect().height);
        assert.ok(await toolbarHeight() > 0, 'No console keeps the normal toolbar');
        await page.evaluate(item => addConsoleView(item), first);
        assert.equal(await toolbarHeight(), 0, 'One console merges the rows');
        assert.ok(await page.locator('.logFilter').evaluate(element => {
            const style = getComputedStyle(element);
            return parseFloat(style.borderBottomWidth) > parseFloat(style.borderTopWidth);
        }), 'The filter has a subtle bottom border');
        const filter = page.locator('.logFilter');
        await filter.evaluate(element => { element.style.transition = 'none'; });
        const unfocused = await filter.evaluate(element => {
            const style = getComputedStyle(element);
            return { background: style.backgroundColor, border: style.borderColor };
        });
        assert.equal(unfocused.background, await page.locator('.clearBtn').evaluate(element =>
            getComputedStyle(element).backgroundColor), 'the filter matches the console buttons');
        await page.evaluate(() => document.documentElement.classList.add('has-background'));
        const surfaces = await page.locator('.logFilter, .clearBtn').evaluateAll(elements => elements.map(element => {
            const style = getComputedStyle(element);
            return [style.backgroundColor, style.backdropFilter];
        }));
        assert.deepEqual(surfaces[0], surfaces[1], 'the filter also matches over a custom background');
        await page.evaluate(() => document.documentElement.classList.remove('has-background'));
        await filter.focus();
        const focused = await filter.evaluate(element => {
            const style = getComputedStyle(element);
            return { background: style.backgroundColor, border: style.borderColor,
                outline: style.outlineStyle, visibleFocus: element.matches(':focus-visible') };
        });
        assert.equal(focused.visibleFocus, true);
        assert.equal(focused.outline, 'none');
        assert.equal(focused.border, unfocused.border);
        const opacity = color => Number(color.match(/,\s*([\d.]+)\)$/)[1]);
        assert.ok(opacity(focused.background) > opacity(unfocused.background)
            && opacity(focused.background) - opacity(unfocused.background) <= 0.08, 'focus subtly lightens the filter background');
        await page.locator('.cmdInput').evaluate(element => { element.style.transition = 'none'; });
        await filter.blur();
        const backgrounds = await page.locator('.log, .input-area, .cmdInput').evaluateAll(elements =>
            elements.map(el => {
                const style = getComputedStyle(el);
                return [style.backgroundColor, style.backgroundImage, style.backgroundSize];
            }));
        assert.deepEqual(backgrounds[1], backgrounds[0], 'The command row matches the log background');
        assert.deepEqual(backgrounds[2], backgrounds[0], 'The command input matches the log background');
        for(const width of [700, 900]) {
            await page.setViewportSize({ width, height: 650 });
            for(const scale of [0.8, 1, 1.5]) {
                for(const direction of ['ltr', 'rtl']) {
                    await page.evaluate(({ dir, scale }) => {
                        document.documentElement.dir = dir;
                        document.documentElement.style.setProperty('--server-font-scale', scale);
                    }, { dir: direction, scale });
                    assert.equal(await page.locator('.console-engine-name').count(), 0);
                    for(const selector of ['#logOnlyToggle', '#alwaysOnTopToggle', '#panelsToggle', '.logFilter', '.clearBtn', '.pauseBtn', '.timeBtn', '.wrapBtn', '.kill-engine-btn']) {
                        const result = await page.locator(selector).evaluate(el => {
                            const rect = el.getBoundingClientRect(), header = document.querySelector('.console-header').getBoundingClientRect();
                            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                            return { width: rect.width, y: rect.y, bottom: rect.bottom, headerY: header.y, headerBottom: header.bottom,
                                reachable: el === hit || el.contains(hit) };
                        });
                        assert.ok(result.width > 0 && result.y >= result.headerY - 1 && result.bottom <= result.headerBottom, `${width} ${scale} ${direction} ${selector}`);
                        assert.equal(result.reachable, true, `${width} ${scale} ${direction} ${selector} remains clickable`);
                    }
                }
            }
        }
        await page.locator('#panelResizer').focus();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'panelResizer');
        assert.equal(await page.locator('#panelResizer').evaluate(el => {
            const rect = el.getBoundingClientRect();
            return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el;
        }), true, 'The resize handle remains usable');
        await page.evaluate(() => {
            window.toolbarClicks = 0;
            document.querySelector('#logOnlyToggle').addEventListener('click', () => window.toolbarClicks++);
        });
        await page.locator('#logOnlyToggle').click();
        assert.equal(await page.evaluate(() => window.toolbarClicks), 1);
        await page.locator('.pauseBtn').click();
        assert.equal(await page.locator('.pauseBtn').getAttribute('aria-pressed'), 'true');
        await page.evaluate(item => addConsoleView(item), second);
        assert.ok(await toolbarHeight() > 0, 'Multiple consoles retain the separate toolbar');
        for(const width of [700, 900]) {
            await page.setViewportSize({ width, height: 650 });
            for(const direction of ['ltr', 'rtl']) {
                for(const logsOnly of [false, true]) {
                    await page.evaluate(({ direction, logsOnly }) => {
                        document.documentElement.dir = direction;
                        document.body.classList.toggle('logs-only', logsOnly);
                    }, { direction, logsOnly });
                    const panes = await page.locator('.console-section').evaluateAll(elements => elements.map(el => {
                        const rect = el.getBoundingClientRect();
                        const log = el.querySelector('.log').getBoundingClientRect();
                        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                            logTop: log.top, logBottom: log.bottom };
                    }).sort((a, b) => a.left - b.left));
                    assert.ok(Math.abs(panes[1].left - panes[0].right) < 1,
                        `${width} ${direction} logs-only=${logsOnly}: panes meet without a background gap`);
                    assert.equal(panes[0].top, panes[1].top);
                    assert.equal(panes[0].bottom, panes[1].bottom);
                    assert.equal(panes[0].logTop, panes[1].logTop);
                    assert.equal(panes[0].logBottom, panes[1].logBottom);
                }
            }
        }
        await page.evaluate(() => document.body.classList.remove('logs-only'));
        await page.evaluate(item => removeConsoleView(item), second);
        assert.equal(await toolbarHeight(), 0, 'Returning to one console merges the rows again');
        await page.evaluate(() => document.body.classList.add('logs-only'));
        assert.ok(await toolbarHeight() > 0, 'Logs-only mode keeps its toolbar');
        await page.evaluate(() => { document.body.classList.remove('logs-only'); document.body.classList.add('panels-collapsed'); });
        assert.equal(await page.locator('#console-toolbar').evaluate(el => getComputedStyle(el).position), 'fixed');
        await page.evaluate(() => document.body.classList.remove('panels-collapsed'));
        await page.setViewportSize({ width: 500, height: 650 });
        assert.ok(await toolbarHeight() > 0, 'Narrow windows keep separate rows');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('console timestamp modes cycle, synchronize, filter and persist', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
        await page.goto(url);
        await page.setContent(`<style>${css}\n.timeBtn { transition: none !important; }</style><select id="server-language"></select><div id="consoles-container"></div>`);
        await page.evaluate(() => localStorage.clear());
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = [{ engineId: 'e', title: 'Engine' }]; ${script}` });
        await page.evaluate(async () => {
            const a = { engineId: 'e', profileName: 'a', instanceId: '1', identifierKey: 'a' };
            const b = { engineId: 'e', profileName: 'b', instanceId: '2', identifierKey: 'b' };
            addConsoleView(a); addConsoleView(b);
            await log('info depth 20 pv e2e4', 'engine', a);
            await log('bestmove e2e4', 'engine', b);
        });
        const sections = page.locator('.console-section');
        const button = sections.first().locator('.timeBtn');
        const colors = new Set(), widths = [];
        for(const mode of ['full', 'compact', 'seconds', 'none']) {
            await page.mouse.move(0, 0);
            const result = await sections.evaluateAll((elements, mode) => elements.map(section => {
                const button = section.querySelector('.timeBtn'), time = section.querySelector('.timestamp');
                return { mode: button.dataset.timeMode, title: button.title, aria: button.getAttribute('aria-label'),
                    value: time.textContent, full: time.title, width: time.getBoundingClientRect().width,
                    color: getComputedStyle(button).color, border: getComputedStyle(button).borderColor,
                    background: getComputedStyle(button).backgroundColor,
                    display: getComputedStyle(time).display };
            }), mode);
            for(const item of result) {
                assert.equal(item.mode, mode);
                assert.ok(item.title && item.aria === item.title);
                assert.ok(item.full);
                if(mode === 'full') assert.ok(item.value.length > 6);
                if(mode === 'compact') assert.match(item.value, /^\d{2}\.\d{3}$/);
                if(mode === 'seconds') assert.match(item.value, /^\d{2}$/);
                if(mode === 'none') assert.equal(item.display, 'none');
            }
            colors.add(`${result[0].color}|${result[0].border}|${result[0].background}`);
            widths.push(result[0].width);
            assert.equal(await page.evaluate(key => localStorage.getItem(key), key), mode === 'full' ? null : mode);
            await button.click();
        }
        assert.equal(colors.size, 1, 'timestamp modes share the same button colors');
        assert.ok(widths[0] > widths[1] && widths[1] > widths[2] && widths[2] > widths[3], widths);
        assert.equal(await button.getAttribute('data-time-mode'), 'full');
        await button.click();
        await button.click();
        await button.click();
        const filter = sections.first().locator('.logFilter');
        await filter.fill('bestmove');
        assert.equal(await sections.first().locator('.log-entry').evaluate(entry => getComputedStyle(entry).display), 'flex');
        await filter.fill('not-present');
        assert.equal(await sections.first().locator('.log-entry').evaluate(entry => getComputedStyle(entry).display), 'none');
        await page.evaluate(() => {
            addConsoleView({ engineId: 'e', profileName: 'c', instanceId: '3', identifierKey: 'c' });
        });
        assert.equal(await sections.first().locator('.timeBtn').getAttribute('data-time-mode'), 'none');
        await page.evaluate(() => log('new info', 'engine',
            { engineId: 'e', profileName: 'c', instanceId: '3', identifierKey: 'c' }));
        assert.equal(await sections.first().locator('.timestamp').textContent(), '');
        assert.equal(await sections.first().locator('.timestamp').evaluate(time => getComputedStyle(time).display), 'none');
        await page.reload();
        await page.setContent(`<style>${css}</style><select id="server-language"></select><div id="consoles-container"></div>`);
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = []; ${script}` });
        await page.evaluate(() => addConsoleView({ engineId: 'e', profileName: 'a', instanceId: '1', identifierKey: 'a' }));
        assert.equal(await page.locator('.timeBtn').getAttribute('data-time-mode'), 'none');
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('legacy compact timestamp preferences restore their original modes', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    try {
        for(const [stored, expected] of [['true', 'compact'], ['false', 'full']]) {
            const page = await browser.newPage();
            await page.goto(url);
            await page.evaluate(([key, stored]) => localStorage.setItem(key, stored), [key, stored]);
            await page.setContent('<select id="server-language"></select><div id="consoles-container"></div>');
            await page.addScriptTag({ content: i18n });
            await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
                const savedEngines = []; ${script}` });
            await page.evaluate(() => addConsoleView({ engineId: 'e', profileName: 'a', instanceId: '1', identifierKey: 'a' }));
            assert.equal(await page.locator('.timeBtn').getAttribute('data-time-mode'), expected);
            await page.close();
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});

test('a console burst keeps the newest 2000 rows in order with their timestamps and active filter', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.setContent('<select id="server-language"></select><div id="consoles-container"></div>');
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = []; ${script}` });
        const result = await page.evaluate(() => {
            const id = { engineId: 'test', profileName: 'engine', identifierKey: 'burst' };
            addConsoleView(id);
            document.querySelector('.logFilter').value = 'bestmove';
            const entries = Array.from({ length: 2050 }, (_, i) => ({
                timestamp: 10000 + i, type: 'engine', text: i === 2049 ? 'bestmove e2e4' : `info ${i}`
            }));
            for(let i = 0; i < entries.length; i += 250) appendConsoleLogs(entries.slice(i, i + 250), id);
            document.querySelector('.pauseBtn').click();
            appendConsoleLogs([{ ...entries[0], text: 'not shown' }], id);
            const rows = [...document.querySelectorAll('.log-entry')];
            return [rows.length, rows[0].querySelector('.msg-body').textContent, rows[0].style.display,
                rows.at(-1).querySelector('.msg-body').textContent, rows.at(-1).style.display,
                rows.at(-1).querySelector('.timestamp').dataset.timestamp];
        });

        assert.deepEqual(result, [2000, 'info 50', 'none', 'bestmove e2e4', '', '12049']);
    } finally { await browser.close(); }
});

test('aligned UCI columns are the default, follow growing fields and preserve raw filtering and line modes', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => localStorage.clear());
    const load = async () => {
        await page.setContent(`<style>${css}</style><select id="server-language" hidden></select><div id="consoles-container"></div>`);
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = []; ${script}
            const id = { engineId: 'e', profileName: 'p', identifierKey: 'a' }; addConsoleView(id);` });
    };
    await load();
    const raw = [
        'info depth 9 seldepth 12 multipv 1 score cp 20 nodes 40 nps 999 pv e2e4',
        'info nps 120000 nodes 10000 score mate -2 multipv 10 depth 120 pv g1f3',
        'info depth 4 multipv 2 pv a2a4',
        'info string pv and depth are just text here',
        'bestmove e2e4'
    ];
    await page.evaluate(raw => appendConsoleLogs(raw.map(text => ({ timestamp: 10000, type: 'engine', text })), id), raw);
    const button = page.locator('.wrapBtn'), messages = page.locator('.msg-body');
    assert.equal(await button.getAttribute('data-wrap-mode'), 'aligned');
    let rows = await messages.allTextContents();
    for(const key of ['multipv', 'score', 'nodes', 'nps', 'pv']) {
        const offsets = rows.slice(0, 3).filter(row => row.includes(key + ' ')).map(row => row.indexOf(key + ' '));
        assert.equal(new Set(offsets).size, 1, `${key}: ${rows}`);
    }
    assert.match(rows[0], /score cp 20(?: |$)/);
    assert.match(rows[1], /score mate -2(?: |$)/);
    assert.deepEqual(rows.slice(3), raw.slice(3), 'free text and non-info messages are untouched');
    await page.evaluate(() => appendConsoleLogs([{
        timestamp: 10001, type: 'engine', text: 'info depth 1 hashfull 999 time 1000000 multipv 3 pv d2d4'
    }], id));
    rows = await messages.allTextContents();
    assert.equal(new Set([rows[0], rows[1], rows[2], rows[5]].map(row => row.indexOf('pv '))).size, 1);
    await page.locator('.logFilter').fill('score cp 20 nodes 40');
    assert.deepEqual(await page.locator('.log-entry').evaluateAll(rows => rows.map(row => getComputedStyle(row).display)),
        ['flex', 'none', 'none', 'none', 'none', 'none']);
    await page.locator('.logFilter').fill('');
    await button.click();
    assert.equal(await button.getAttribute('data-wrap-mode'), 'wrap');
    assert.equal(await page.locator('.log.no-wrap').count(), 0);
    assert.deepEqual((await messages.allTextContents()).slice(0, 5), raw);
    await button.click();
    assert.equal(await button.getAttribute('data-wrap-mode'), 'overflow');
    assert.equal(await page.locator('.log.no-wrap').count(), 1);
    assert.deepEqual((await messages.allTextContents()).slice(0, 5), raw);
    await button.click();
    assert.equal(await button.getAttribute('data-wrap-mode'), 'aligned');
    assert.equal(await page.evaluate(() => localStorage.getItem('acas-server-log-wrap-lines')), 'aligned');
    await page.reload();
    await load();
    assert.equal(await button.getAttribute('data-wrap-mode'), 'aligned');
    for(const [stored, expected] of [['true', 'wrap'], ['false', 'overflow']]) {
        await page.evaluate(value => localStorage.setItem('acas-server-log-wrap-lines', value), stored);
        await page.reload();
        await load();
        assert.equal(await button.getAttribute('data-wrap-mode'), expected);
    }
});

test('console layout switches icons without a selected style and resizes either axis with divider cleanup', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    await page.goto(url);
    await page.evaluate(() => localStorage.clear());
    const load = async () => {
        await page.setContent(`<style>${css} button { transition: none !important; }</style>
            <select id="server-language" hidden></select><div id="console-toolbar">
            <button id="consoleLayoutToggle" class="acas-fancy-button"><i></i></button></div><div id="consoles-container"></div>`);
        await page.addScriptTag({ content: i18n });
        await page.addScriptTag({ content: `const consolesContainer = document.getElementById('consoles-container');
            const savedEngines = []; ${script}
            const a = { engineId: 'a', identifierKey: 'a' }, b = { engineId: 'b', identifierKey: 'b' };
            addConsoleView(a); addConsoleView(b);` });
    };
    await load();
    const toggle = page.locator('#consoleLayoutToggle'), divider = page.locator('.console-splitter');
    assert.equal(await toggle.isVisible(), true);
    await page.evaluate(() => removeConsoleView(b));
    assert.equal(await toggle.isVisible(), false);
    await page.evaluate(() => addConsoleView(b));
    assert.equal(await toggle.isVisible(), true);
    const first = page.locator('.console-section').first(), second = page.locator('.console-section').last();
    const normal = await toggle.evaluate(element => getComputedStyle(element).backgroundColor);
    for(const layout of ['horizontal', 'vertical']) {
        if(layout === 'vertical') {
            const previousIcon = await toggle.locator('i').getAttribute('class');
            await toggle.click();
            await page.mouse.move(0, 0);
            assert.notEqual(await toggle.locator('i').getAttribute('class'), previousIcon);
            assert.equal(await toggle.getAttribute('aria-pressed'), null);
            assert.equal(await toggle.evaluate(element => getComputedStyle(element).backgroundColor), normal);
        }
        assert.equal(await divider.getAttribute('aria-orientation'), layout === 'vertical' ? 'horizontal' : 'vertical');
        const before = await first.boundingBox(), other = await second.boundingBox();
        const x = layout === 'vertical' ? before.x + before.width / 2 : before.x + before.width;
        const y = layout === 'vertical' ? before.y + before.height : before.y + before.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (layout === 'horizontal' ? 70 : 0), y + (layout === 'vertical' ? 70 : 0), { steps: 4 });
        await page.mouse.up();
        const after = await first.boundingBox(), resizedOther = await second.boundingBox();
        const axis = layout === 'vertical' ? 'height' : 'width';
        assert.ok(Math.abs(after[axis] - before[axis] - 70) < 2, `${layout}: first pane resizes`);
        assert.ok(Math.abs(resizedOther[axis] - other[axis] + 70) < 2, `${layout}: neighbor resizes`);
        await divider.press(layout === 'vertical' ? 'ArrowUp' : 'ArrowLeft');
        assert.ok(Math.abs((await first.boundingBox())[axis] - after[axis] + 24) < 2);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('acas-server-console-layout')), 'vertical');
    await page.reload();
    await load();
    assert.equal(await page.locator('#consoles-container').evaluate(element => element.classList.contains('stacked')), true);
    await page.evaluate(() => removeConsoleView(b));
    assert.equal(await divider.count(), 0);
    assert.equal(await toggle.isVisible(), false);
    assert.ok((await first.boundingBox()).height > 700);
    await page.evaluate(() => removeConsoleView(a));
    assert.equal(await toggle.isVisible(), false);
});
