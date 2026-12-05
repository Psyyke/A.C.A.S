import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';
import { metricFlags, boardRenderingKeys, boardRenderingDefinitions, engineDynamicSettingDefinitions }
    from '../appServer/backend/independentSettings.js';

async function fixture(t, options = {}) {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true, args: options.softwareRendering ? ['--disable-gpu'] : [] });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const html = readFileSync(new URL('../appServer/ui/index.html', import.meta.url), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    await page.route(`${url}/appServer/ui/index.html`, route => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(`${url}/appServer/ui/index.html`);
    await page.addScriptTag({ url: `${url}/appServer/ui/js/i18n.js` });
    await page.evaluate(async ({ serverSettings, solidPixels = false, deferSolid = false, globalDefinitions, engineDefinitions,
        globalKeys, metrics, engineOptions = [], speechVoices, noEngines = false }) => {
        await window.serverI18n.ready;
        const defaults = {
            searchMode: 'standard', funnel: 'off', hintDetail: 'full', depth: 10, nodes: 0,
            movetime: 1000, suggestions: 2, opacity: 50, renderingOpacity: 100, autoConceal: 0, webhookInterval: 5000,
            renderVisionSide: 'both', evalBarSide: 'left', rawEngineOutputSide: 'bottom', webhookUrl: '', webhookAvatar: '',
            speechRate: 50, speechVoice: '',
            webhookMessageTemplate: '{engine}: {bestMove}\n{fen}',
            weights: { best: 90, alternative: 10, secondary: 0, mistake: 0, blunder: 0, miss: 0, other: 0 },
            colors: { best: '#32cd32', secondary: '#1e90ff', mistake: '#ff8c00', blunder: '#ff0000',
                miss: '#9b30ff', opponent: '#ff0000', book: '#ffff00' }
        };
        document.querySelectorAll('[data-flag]').forEach(input => {
            defaults[input.dataset.flag] = /^(suggest|mark)/.test(input.dataset.flag)
                || ['renderEvalBar', 'useForSuggestions'].includes(input.dataset.flag);
        });
        const board = Object.fromEntries(globalKeys.map(key => [key, defaults[key]]));
        const engineDefaults = Object.fromEntries(Object.entries(defaults)
            .filter(([key]) => !metrics.includes(key) && key !== 'renderVisionSide'));
        const fixture = window.settingsFixture = {
            settings: { e: structuredClone(engineDefaults), f: structuredClone(engineDefaults), 'board-rendering': board },
            saves: [], tests: [], toasts: [], curves: { e: {}, f: {}, 'board-rendering': {} },
            context: { pieceCount: 32, moveNumber: 1, materialBalance: 0 }
        };
        if(speechVoices) {
            fixture.speech = [];
            fixture.speechVoices = speechVoices;
            const synthesis = new EventTarget();
            synthesis.getVoices = () => fixture.speechVoices;
            synthesis.cancel = () => { fixture.cancellations = (fixture.cancellations || 0) + 1; };
            synthesis.speak = utterance => fixture.speech.push({ text: utterance.text, lang: utterance.lang,
                voice: utterance.voice.voiceURI, rate: utterance.rate });
            Object.defineProperty(window, 'speechSynthesis', { value: synthesis });
            window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        }
        window.engineUiGrid = document.getElementById('engineGrid');
        window.savedEngines = noEngines ? [] : [{ engineId: 'e', name: 'Engine E' }, { engineId: 'f', name: 'Engine F' }];
        window.t = (...args) => window.serverI18n.text(...args);
        window.toast = { error: text => fixture.toasts.push(text), warning: text => fixture.toasts.push(text),
            message: text => fixture.toasts.push(text) };
        window.independentAPI = {
            getMode: async () => fixture.mode !== false, setMode: async value => (fixture.mode = value),
            getEngine: async () => noEngines ? null : 'e', getHidden: async () => false,
            getShortcuts: async () => ({}), onVisibility() {},
            getSettings: async id => structuredClone(fixture.settings[id]),
            getDynamicAssets: async () => ({ root: new URL('/', location).href,
                core: new URL('/userscript-components/DynamicSettings.js', location).href }),
            getDynamicState: async id => ({ engineId: id, definitions: id === 'board-rendering' ? globalDefinitions : engineDefinitions,
                curves: structuredClone(fixture.curves[id]), context: id === 'e' || id === 'board-rendering' ? fixture.context : {} }),
            setDynamicCurve: async (id, key, curve) => {
                if(fixture.failCurve) throw new Error('Curve save rejected');
                if(curve) fixture.curves[id][key] = structuredClone(curve);
                else delete fixture.curves[id][key];
                return {};
            },
            onDynamicContext: callback => { fixture.contextChanged = callback; },
            onSpeech: callback => { fixture.speechChanged = callback; },
            exportConfig: async id => { fixture.exported = id; return true; },
            importConfig: async id => {
                if(fixture.failImport) throw new Error('Rejected config');
                fixture.imported = id;
                fixture.settings[id].depth = 23;
                fixture.curves[id] = {};
                return structuredClone(fixture.settings[id]);
            },
            setSettings: async (id, settings) => {
                if(fixture.failSave) throw new Error(`SECRET ${settings.webhookUrl}`);
                fixture.settings[id] = structuredClone(settings);
                fixture.saves.push({ id, settings: structuredClone(settings) });
                return structuredClone(settings);
            },
            getOptions: async id => ({ options: Array.isArray(engineOptions) ? engineOptions : engineOptions[id], values: {} }),
            setOption: async () => true,
            release: async () => {},
            testWebhook: async id => {
                fixture.tests.push(id);
                if(fixture.failTest) throw new Error(`SECRET ${fixture.settings[id].webhookUrl}`);
                return { ok: true };
            }
        };
        if(serverSettings) {
            fixture.solid = solidPixels;
            window.CONSOLE_OBJS = new Map();
            window.engineAPI = {
                getSavedEngines: async () => window.savedEngines,
                onRefreshEngineCards() {}, onAddConsoleView() {}, onRemoveConsoleView() {},
                onRenderEngineGrid() {}, onLog() {}
            };
            window.serverAPI = {
                getOverlayDither: () => deferSolid
                    ? new Promise(resolve => { fixture.resolveSolid = resolve; }) : Promise.resolve(fixture.solid),
                setOverlayDither: async enabled => { fixture.solid = enabled; return enabled; },
                getHardwareAcceleration: async () => false, getPort: async () => 2800,
                onListening() {}, onClientChange() {}, onUnauthorized() {}
            };
            window.electronAPI = { getAlwaysOnTop: async () => false, getVersion: async () => '1.3.0' };
            window.toastAPI = { onMessage() {} };
        }
    }, { ...options, globalDefinitions: boardRenderingDefinitions, engineDefinitions: engineDynamicSettingDefinitions,
        globalKeys: boardRenderingKeys, metrics: metricFlags });
    await page.addScriptTag({ url: `${url}/appServer/ui/libs/acasPrompt.js` });
    if(options.serverSettings) {
        await page.addScriptTag({ url: `${url}/appServer/ui/elementDeclarations.js` });
        await page.addScriptTag({ url: `${url}/appServer/ui/index.js` });
    }
    await page.addScriptTag({ url: `${url}/appServer/ui/js/independence.js` });
    await page.waitForFunction(() => document.getElementById('server-independence').checked);
    const open = async (id = 'e') => {
        await page.evaluate(id => document.dispatchEvent(new CustomEvent('engine-settings-open', { detail: id })), id);
        await page.waitForFunction(() => !document.getElementById('engineSettingsReset').disabled);
    };
    if(!options.noEngines) await open();
    const openMain = async () => {
        if(await page.locator('#engineSettingsDialog').evaluate(dialog => dialog.open))
            await page.locator('#engineSettingsClose').click();
        await page.locator('#portSettingsDialog').evaluate(dialog => dialog.showModal());
        await page.waitForFunction(() => {
            const button = document.querySelector('#boardRenderingSettings .dynamic-setting-shortcut[data-key="renderingOpacity"]');
            return button && !button.disabled;
        });
    };
    return { page, errors, open, openMain };
}

test('native graph controls match appServer fields and wheel scrolls variable tabs horizontally', async t => {
    const { page, errors } = await fixture(t);
    await page.setViewportSize({ width: 640, height: 800 });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    await page.locator('.independent-graph-exit-area').hover({ position: { x: 40, y: 4 } });
    await page.locator('.independent-graph-exit').focus();
    await page.waitForFunction(() => document.querySelector('.independent-graph-exit').getBoundingClientRect().top === 8);
    const styles = await page.evaluate(() => {
        const style = id => {
            const value = getComputedStyle(document.getElementById(id));
            return { border: value.borderBottomWidth, radius: value.borderRadius, appearance: value.appearance,
                font: value.fontSize, background: value.backgroundColor };
        };
        const close = document.querySelector('#dynamic-settings-floaty .settings-close').getBoundingClientRect();
        return { native: style('engineSettingsDepth'), graph: style('dynamic-point-y'),
            nativeSelect: style('engineSettingsMode'), graphSelect: style('dynamic-add-setting'),
            nativeOption: getComputedStyle(document.querySelector('#engineSettingsMode option')).backgroundColor,
            graphOption: getComputedStyle(document.querySelector('#dynamic-add-setting option')).backgroundColor,
            headerDisplay: getComputedStyle(document.querySelector('#dynamic-settings-floaty .floaty-header')).display,
            close: close.toJSON(), width: innerWidth };
    });
    assert.deepEqual(styles.graph, styles.native);
    assert.deepEqual(styles.graphSelect, styles.nativeSelect);
    assert.equal(styles.graphOption, styles.nativeOption);
    assert.equal(styles.headerDisplay, 'none');
    assert.equal(styles.close.left + styles.close.width / 2, styles.width / 2);
    assert.equal(styles.close.top, 8);
    assert.equal(await page.locator('#dynamic-settings-floaty .title p').count(), 0);
    const closeButton = page.locator('#dynamic-settings-floaty .settings-close');
    await closeButton.hover();
    assert.deepEqual(await closeButton.evaluate(element => {
        const style = getComputedStyle(element);
        return [style.borderLeftWidth, style.borderBottomWidth, style.outlineStyle, style.boxShadow];
    }), ['1px', '1px', 'none', 'none']);
    await closeButton.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await closeButton.evaluate(element => getComputedStyle(element).outlineOffset), '-3px');
    const moveTab = page.locator('#dynamic-tab-moveNumber');
    const tabBackground = await moveTab.evaluate(element => getComputedStyle(element).backgroundColor);
    await moveTab.hover();
    assert.notEqual(await moveTab.evaluate(element => getComputedStyle(element).backgroundColor), tabBackground);
    assert.equal(await moveTab.evaluate(element => getComputedStyle(element).opacity), '1');
    await moveTab.focus();
    const tabs = page.locator('#dynamic-variable-select');
    await tabs.hover();
    await page.mouse.wheel(0, 250);
    await page.waitForFunction(() => document.getElementById('dynamic-variable-select').scrollLeft > 0);
    await page.evaluate(async () => {
        await window.serverI18n.setLanguage('arab');
        document.getElementById('dynamic-variable-select').scrollLeft = 0;
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForFunction(() => {
        const tabs = document.getElementById('dynamic-variable-select');
        return tabs.scrollWidth > tabs.clientWidth;
    });
    await tabs.hover();
    await page.mouse.wheel(0, 250);
    await page.waitForFunction(() => document.getElementById('dynamic-variable-select').scrollLeft < 0);
    assert.deepEqual(errors, []);
});

test('native graph progressively moves controls and hides the whole engine label when space runs out', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    let previousCount = Infinity;
    for(const width of [1600, 1400, 1100, 1024, 850, 700, 640, 521]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const layout = await page.evaluate(() => {
            const dialog = document.getElementById('dynamic-settings-floaty');
            const inspector = dialog.querySelector('.dynamic-point-inspector');
            const legend = dialog.querySelector('.dynamic-lines-list');
            const panel = dialog.querySelector('.dynamic-graph-panel');
            const toolbar = dialog.querySelector('.dynamic-graph-toolbar');
            const indices = selector => [...toolbar.querySelector(selector).children].map(element => Number(element.dataset.actionIndex));
            const row = legend.querySelector('.dynamic-line-row');
            const borderless = element => ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth']
                .every(key => getComputedStyle(element)[key] === '0px');
            return { dialog: dialog.getBoundingClientRect().toJSON(),
                graph: document.getElementById('dynamic-settings-graph').getBoundingClientRect().toJSON(),
                inspector: inspector.getBoundingClientRect().toJSON(), legend: legend.getBoundingClientRect().toJSON(),
                panelTop: panel.getBoundingClientRect().top,
                tabsBottom: document.getElementById('dynamic-variable-control').getBoundingClientRect().bottom,
                panelRadius: getComputedStyle(panel).borderTopLeftRadius,
                woven: getComputedStyle(dialog).backgroundImage.includes('background-weave.svg'),
                inline: toolbar.dataset.coordinates === 'inline',
                legendVisible: getComputedStyle(legend).visibility !== 'hidden',
                legendInert: legend.inert,
                top: indices('.independent-curve-actions'), lower: indices('.independent-lower-actions'),
                labelFits: legend.scrollWidth <= legend.clientWidth
                    && row.querySelector('.dynamic-line-name').scrollWidth <= row.querySelector('.dynamic-line-name').clientWidth,
                rowBorderless: borderless(row), rowBackground: getComputedStyle(row).backgroundColor,
                zoom: ['dynamic-zoom-out', 'dynamic-zoom-in'].map(id => document.getElementById(id).getBoundingClientRect().toJSON()),
                actions: dialog.querySelector('.independent-curve-actions').getBoundingClientRect().toJSON(),
                primary: dialog.querySelector('.independent-primary-row').getBoundingClientRect().toJSON(),
                borderless: borderless(dialog) && borderless(panel),
                inspectorBorder: getComputedStyle(inspector).borderLeftWidth };
        });
        assert.equal(layout.dialog.x, 0);
        assert.equal(layout.dialog.y, 0);
        assert.equal(layout.dialog.width, width);
        assert.equal(layout.dialog.height, 900);
        assert.ok(layout.borderless);
        assert.equal(layout.panelTop, layout.tabsBottom, 'Editor should touch the variable tabs without a gap');
        assert.equal(layout.panelRadius, '0px');
        assert.ok(layout.woven, 'The opaque graph background should retain the native weave');
        assert.equal(layout.inspectorBorder, '0px');
        assert.ok(layout.graph.height >= 150 && layout.graph.bottom <= 900);
        assert.deepEqual([...layout.top, ...layout.lower], [0, 1, 2, 3]);
        assert.ok(layout.top.length <= previousCount, 'Controls should move down from right to left as the window narrows');
        previousCount = layout.top.length;
        if(layout.legendVisible) assert.ok(layout.labelFits, `Visible engine label must fit completely at ${width}px`);
        assert.equal(layout.legendInert, !layout.legendVisible);
        if(width === 1600) assert.ok(layout.legendVisible);
        assert.ok(layout.rowBorderless);
        assert.equal(layout.rowBackground, 'rgba(0, 0, 0, 0)');
        assert.equal(layout.zoom[0].top, layout.zoom[1].top);
        assert.ok(layout.zoom[0].right <= layout.zoom[1].left);
        if(layout.inline) {
            if(layout.legendVisible) assert.ok(layout.inspector.bottom <= layout.legend.top);
        } else assert.ok(layout.inspector.top >= layout.primary.bottom, 'Coordinates should stay below the primary controls');
        if(!layout.inline && layout.top.length) assert.ok(Math.abs(layout.actions.right - layout.inspector.right) < 1);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('.dynamic-line-row input').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#dynamic-lines-list').evaluate(element => element.inert), false);
    assert.equal(await page.locator('#dynamic-fullscreen-toggle').isVisible(), false);
    assert.deepEqual(errors, []);
});

test('native Line and Point actions stay joined with localized icon-only delete buttons', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.addStyleTag({ content: `#dynamic-settings-floaty .independent-delete-button {
        color: white !important; background: black !important; border-color: black !important;
        opacity: 1 !important; box-shadow: none !important;
    }` });
    for(const language of ['en', 'fi', 'arab']) {
        await page.evaluate(language => window.serverI18n.setLanguage(language), language);
        for(const width of [1200, 640, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            for(const kind of ['line', 'point']) {
                const remove = page.locator(`#dynamic-delete-${kind}`);
                const name = await remove.textContent();
                assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1);
                const pair = await remove.evaluate(button => {
                    const add = button.previousElementSibling;
                    const addStyle = getComputedStyle(add), deleteStyle = getComputedStyle(button);
                    const text = document.createRange();
                    text.selectNodeContents(add);
                    const label = text.getBoundingClientRect();
                    const bounds = button.getBoundingClientRect();
                    return { add: add.getBoundingClientRect().toJSON(), remove: button.getBoundingClientRect().toJSON(),
                        labelCenter: label.top + label.height / 2,
                        iconCenter: bounds.top + (bounds.height + parseFloat(deleteStyle.borderTopWidth) - parseFloat(deleteStyle.borderBottomWidth)) / 2,
                        deleteLayout: [deleteStyle.display, deleteStyle.alignItems, deleteStyle.justifyContent],
                        groupWidth: button.parentElement.getBoundingClientRect().width,
                        addDisabled: add.disabled || add.getAttribute('aria-disabled') === 'true',
                        deleteDisabled: button.disabled || button.getAttribute('aria-disabled') === 'true',
                        rtl: getComputedStyle(button).direction === 'rtl',
                        addBorder: addStyle.borderInlineEndWidth, deleteBorder: deleteStyle.borderInlineStartWidth,
                        innerCorners: [addStyle.borderStartEndRadius, addStyle.borderEndEndRadius,
                            deleteStyle.borderStartStartRadius, deleteStyle.borderEndStartRadius],
                        icon: getComputedStyle(button, '::before').maskImage, fontSize: deleteStyle.fontSize };
                });
                assert.ok(Math.abs((pair.rtl ? pair.add.left - pair.remove.right : pair.remove.left - pair.add.right)) < 1);
                assert.equal(pair.add.top, pair.remove.top);
                assert.equal(pair.add.height, pair.remove.height);
                assert.deepEqual(pair.deleteLayout, ['flex', 'center', 'center']);
                assert.ok(Math.abs(pair.labelCenter - pair.iconCenter) <= 2, 'the trash icon must be vertically aligned with the add label');
                assert.equal(pair.addBorder, !pair.addDisabled && pair.deleteDisabled ? '2px' : '0px');
                assert.equal(pair.deleteBorder, pair.addDisabled || pair.deleteDisabled ? '2px' : '0px');
                assert.deepEqual(pair.innerCorners, ['0px', '0px', '0px', '0px']);
                assert.ok(pair.remove.width <= 40);
                assert.ok(Math.abs(pair.add.width + pair.remove.width - pair.groupWidth) < 1,
                    'The buttons must fill their joined group without unused space');
                assert.equal(pair.fontSize, '0px');
                assert.notEqual(pair.icon, 'none');
                const image = (await remove.screenshot()).toString('base64');
                const alignment = await remove.evaluate(async (button, base64) => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${base64}`;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const context = canvas.getContext('2d');
                    context.drawImage(image, 0, 0);
                    const { data } = context.getImageData(0, 0, image.width, image.height);
                    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
                    for(let y = 0; y < image.height; y++) for(let x = 0; x < image.width; x++) {
                        if(data[(y * image.width + x) * 4] < 128) continue;
                        left = Math.min(left, x); right = Math.max(right, x);
                        top = Math.min(top, y); bottom = Math.max(bottom, y);
                    }
                    const style = getComputedStyle(button);
                    return {
                        x: (left + right + 1 - image.width - parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)) / 2,
                        y: (top + bottom + 1 - image.height - parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)) / 2
                    };
                }, image);
                assert.ok(Math.abs(alignment.x) <= 0.75 && Math.abs(alignment.y) <= 0.75,
                    `the painted ${kind} trash icon must be centered at ${width}px in ${language}: ${JSON.stringify(alignment)}`);
            }
        }
    }
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.locator('#dynamic-add-point').click();
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), true);
    assert.equal(await page.locator('#dynamic-delete-point').isDisabled(), false);
    assert.equal(await page.locator('#dynamic-delete-point').evaluate(button =>
        getComputedStyle(button).borderInlineStartWidth), '2px');
    const count = await page.evaluate(() => window.settingsFixture.curves.e.depth.points.length);
    await page.locator('#dynamic-add-point').evaluate(button => button.click());
    assert.equal(await page.evaluate(() => window.settingsFixture.curves.e.depth.points.length), count);
    await page.locator('.dynamic-line-select').click();
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), false);
    assert.equal(await page.locator('#dynamic-delete-point').isDisabled(), true);
    await page.locator('.dynamic-curve-point.is-active:not(.dynamic-curve-hit)').first().click();
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), true);
    await page.locator('#dynamic-delete-point').click();
    await page.waitForFunction(count => window.settingsFixture.curves.e.depth.points.length === count - 1, count);
    await page.locator('#dynamic-delete-line').click();
    await page.locator('#acas-ok').click();
    await page.waitForFunction(() => !window.settingsFixture.curves.e.depth);
    for(const kind of ['line', 'point']) {
        const remove = page.locator(`#dynamic-delete-${kind}`);
        assert.equal(await remove.isDisabled(), true);
        assert.equal(await remove.evaluate(button => getComputedStyle(button).borderInlineStartWidth), '2px');
    }
    assert.deepEqual(errors, []);
});

test('native graph uses compact dropdowns and zoom icons and hides empty guidance once tools wrap', async t => {
    const { page, errors } = await fixture(t);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    const hint = page.locator('.dynamic-legend-empty');
    await hint.waitFor({ state: 'visible' });
    for(const width of [600, 555, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await hint.waitFor({ state: 'hidden' });
    }
    await page.setViewportSize({ width: 555, height: 900 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const sizes = await page.evaluate(() => ({
        setting: document.getElementById('dynamic-add-setting').getBoundingClientRect().width,
        interpolation: document.getElementById('dynamic-interpolation').getBoundingClientRect().width,
        icons: [...document.querySelectorAll('.independent-zoom-actions svg')].map(element => ({
            icon: element.getBoundingClientRect().width,
            button: element.closest('button').getBoundingClientRect().width
        }))
    }));
    assert.ok(sizes.setting <= 170);
    assert.ok(sizes.interpolation <= 115);
    for(const { icon, button } of sizes.icons) {
        assert.equal(icon, 16);
        assert.ok(button >= 30, 'Smaller icons should retain their normal click targets');
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await hint.waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
});

test('narrow native graph stacks controls with shared navigation and coordinate rows in a scrollable toolbar', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    for(const width of [520, 465, 390, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const layout = await page.evaluate(() => {
            const toolbar = document.querySelector('.dynamic-graph-toolbar');
            const style = getComputedStyle(toolbar);
            const controls = [...toolbar.querySelectorAll('button, input, select')]
                .filter(element => element.checkVisibility() && !element.closest('.dynamic-lines-list'))
                .map(element => ({ id: element.id, pair: element.closest('.independent-add-delete-actions')?.getBoundingClientRect().toJSON(),
                    cell: /dynamic-point-[xy]$/.test(element.id) ? element.parentElement.getBoundingClientRect().toJSON() : null,
                    group: /dynamic-(zoom-(out|in)|fit-graph)$/.test(element.id) ? 'navigation'
                        : /dynamic-point-[xy]$/.test(element.id) ? 'coordinates' : null,
                    ...element.getBoundingClientRect().toJSON() }));
            return { controls, width: toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                height: toolbar.getBoundingClientRect().height,
                scrollbar: style.scrollbarWidth, overflow: style.overflowY,
                graph: document.getElementById('dynamic-settings-graph').getBoundingClientRect().toJSON(),
                coordinateLabels: [...toolbar.querySelectorAll('.dynamic-point-inspector > label')].map(label => {
                    const text = document.createRange();
                    text.selectNode(label.firstChild);
                    return { text: text.getBoundingClientRect().toJSON(),
                        input: label.querySelector('input:not([hidden]), select:not([hidden])').getBoundingClientRect().toJSON() };
                }) };
        });
        assert.equal(layout.overflow, 'auto');
        assert.equal(layout.scrollbar, 'thin');
        assert.ok(layout.height <= 320);
        assert.ok(layout.graph.height >= 150 && layout.graph.bottom <= 800);
        assert.equal(await page.locator('.dynamic-line-row').isVisible(), false);
        assert.ok(layout.controls.length >= 10);
        for(const [index, control] of layout.controls.entries()) {
            if(!control.group) assert.ok(Math.abs((control.pair ?? control).width - layout.width) < 1, `${control.id} must fill the toolbar at ${width}px`);
            if(index && !control.id.startsWith('dynamic-delete-')) {
                if(control.group && control.group === layout.controls[index - 1].group) {
                    assert.equal(control.top, layout.controls[index - 1].top, `${control.id} should share its row`);
                } else assert.ok(control.top >= layout.controls[index - 1].bottom,
                    `${control.id} must have its own row at ${width}px`);
            }
        }
        for(const [group, count] of [['navigation', 3], ['coordinates', 2]]) {
            const controls = layout.controls.filter(control => control.group === group);
            assert.equal(controls.length, count);
            assert.ok(Math.abs(controls.reduce((sum, control) => sum + (control.cell ?? control).width, 0) + (count - 1) * 8 - layout.width) < 1);
            if(group === 'navigation') assert.ok(controls.every(control => control.height >= 38));
        }
        const [setting, interpolation, line] = layout.controls;
        assert.deepEqual([setting.id, interpolation.id, line.id], ['dynamic-add-setting', 'dynamic-interpolation', 'dynamic-add-line']);
        assert.ok(setting.bottom <= interpolation.top && interpolation.bottom <= line.top);
        for(const { text, input } of layout.coordinateLabels) {
            assert.ok(text.left < input.left && text.right <= input.left);
            assert.ok(text.top < input.bottom && text.bottom > input.top, 'Coordinate labels should share their input line');
        }
    }
    await page.locator('.independent-graph-splitter').focus();
    await page.keyboard.press('Home');
    assert.ok(await page.locator('.dynamic-graph-toolbar').evaluate(toolbar => toolbar.scrollHeight > toolbar.clientHeight));
    await page.locator('.dynamic-graph-toolbar').hover();
    await page.mouse.wheel(0, 500);
    await page.waitForFunction(() => document.querySelector('.dynamic-graph-toolbar').scrollTop > 0);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.dynamic-graph-toolbar')).overflowY === 'visible');
    assert.deepEqual(errors, []);
});

test('narrow graph divider resizes the toolbar with pointer and keyboard and resets cleanly', async t => {
    const { page, errors } = await fixture(t);
    await page.setViewportSize({ width: 465, height: 800 });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    const divider = page.locator('.independent-graph-splitter');
    const toolbar = page.locator('.dynamic-graph-toolbar');
    const graph = page.locator('#dynamic-settings-graph');
    const initial = await toolbar.boundingBox();
    const graphBefore = await graph.boundingBox();
    const bounds = await divider.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - 100, { steps: 6 });
    await page.mouse.up();
    const reduced = await toolbar.boundingBox();
    assert.ok(Math.abs(reduced.height - (initial.height - 100)) < 2);
    assert.ok((await graph.boundingBox()).height >= graphBefore.height + 98);
    assert.equal(await page.locator('#dynamic-settings-floaty').evaluate(element => element.classList.contains('independent-graph-resizing')), false);
    await divider.focus();
    await page.keyboard.press('ArrowDown');
    assert.ok(Math.abs((await toolbar.boundingBox()).height - reduced.height - 24) < 2);
    await page.keyboard.press('Home');
    assert.ok(Math.abs((await toolbar.boundingBox()).height - 72) < 2);
    await page.keyboard.press('End');
    assert.ok((await graph.boundingBox()).height >= 149);
    assert.ok(Number(await divider.getAttribute('aria-valuenow')) <= Number(await divider.getAttribute('aria-valuemax')));
    await divider.dblclick();
    assert.ok(Math.abs((await toolbar.boundingBox()).height - initial.height) < 2);
    const zoom = page.locator('#dynamic-zoom-out');
    await zoom.scrollIntoViewIfNeeded();
    const beforeHover = await zoom.boundingBox();
    await zoom.hover();
    assert.deepEqual(await zoom.boundingBox(), beforeHover);
    const resetBounds = await divider.boundingBox();
    await page.mouse.move(resetBounds.x + resetBounds.width / 2, resetBounds.y + resetBounds.height / 2);
    await page.mouse.down();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('dynamic-settings-floaty').classList.contains('independent-graph-resizing'));
    await page.mouse.up();
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.setViewportSize({ width: 1200, height: 900 });
    assert.equal(await divider.isVisible(), false);
    assert.deepEqual(errors, []);
});

test('narrow graph button presses highlight without changing borders or geometry', async t => {
    const { page, errors } = await fixture(t);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    const check = async selector => {
        const button = page.locator(selector);
        await button.scrollIntoViewIfNeeded();
        await button.hover();
        const measure = () => button.evaluate(element => {
            const style = getComputedStyle(element);
            return { rect: element.getBoundingClientRect().toJSON(),
                borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
                background: style.backgroundColor };
        });
        const before = await measure();
        await page.mouse.down();
        assert.equal(await button.evaluate(element => element.matches(':active')), true, selector);
        await page.evaluate(() => new Promise(requestAnimationFrame));
        const pressed = await measure();
        assert.notEqual(pressed.background, before.background, selector);
        assert.deepEqual(pressed.borders, before.borders, selector);
        assert.deepEqual(pressed.rect, before.rect, selector);
        await page.mouse.move(1, 790);
        await page.mouse.up();
    };
    await check('#dynamic-add-line');
    await page.locator('#dynamic-add-line').click();
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    for(const id of ['add-point', 'delete-point', 'delete-line', 'zoom-out', 'zoom-in', 'fit-graph'])
        await check(`#dynamic-${id}`);
    assert.deepEqual(errors, []);
});

test('unavailable native curve actions open their existing variable without modifying the curve', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    const saved = await page.evaluate(() => JSON.stringify(window.settingsFixture.curves.e));
    for(const id of ['dynamic-add-line', 'dynamic-delete-line', 'dynamic-add-point', 'dynamic-delete-point']) {
        await page.locator('#dynamic-tab-moveNumber').click();
        const button = page.locator(`#${id}`);
        assert.equal(await button.getAttribute('aria-disabled'), 'true');
        assert.equal(await button.evaluate(element => getComputedStyle(element).cursor), 'not-allowed');
        assert.equal(await page.locator('#dynamic-lines-list').innerText(), '');
        if(id === 'dynamic-delete-point') {
            await button.focus();
            await page.keyboard.press('Enter');
        } else {
            const rect = await button.boundingBox();
            await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
        }
        assert.equal(await page.locator('#dynamic-tab-pieceCount').getAttribute('aria-selected'), 'true');
        assert.equal(await page.evaluate(() => JSON.stringify(window.settingsFixture.curves.e)), saved);
    }
    assert.equal(await page.locator('#dynamic-add-line').evaluate(element => getComputedStyle(element).cursor), 'not-allowed');
    assert.equal(await page.locator('.dynamic-field-label').isVisible(), false);
    assert.deepEqual(errors, []);
});

test('locked interpolation and unselected coordinates show the unavailable cursor on their actual hit targets', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="onlyTopMoves"]').click();
    await page.locator('#dynamic-add-line').click();
    for(const selector of ['#dynamic-interpolation', '#dynamic-interpolation-lock', '#dynamic-point-x', '#dynamic-point-y']) {
        const cursor = await page.locator(selector).evaluate(element => {
            const rect = element.getBoundingClientRect();
            return getComputedStyle(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)).cursor;
        });
        assert.equal(cursor, 'not-allowed', selector);
    }
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    for(const selector of ['#dynamic-point-x', '#dynamic-point-y']) {
        assert.equal(await page.locator(selector).isEnabled(), true);
        assert.notEqual(await page.locator(selector).evaluate(element => getComputedStyle(element).cursor), 'not-allowed');
    }
    assert.equal(await page.locator('#dynamic-interpolation').isDisabled(), true);
    assert.deepEqual(errors, []);
});

test('headerless graph has a top-center exit and respects keyboard and platform cancel requests', async t => {
    const { page, errors } = await fixture(t);
    const shortcut = page.locator('.dynamic-setting-shortcut[data-key="depth"]');
    const dialog = page.locator('#dynamic-settings-floaty');
    await shortcut.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.dynamic-legend-empty').textContent(), 'Select a setting, then choose "＋ Line".');
    await page.locator('.independent-graph-exit-area').hover({ position: { x: 40, y: 4 } });
    const exit = page.locator('.independent-graph-exit');
    await exit.evaluate(element => { element.style.transition = 'none'; });
    const restingBorder = await exit.evaluate(element => getComputedStyle(element).borderTopColor);
    const restingSize = await exit.boundingBox();
    await exit.hover();
    assert.notEqual(await exit.evaluate(element => getComputedStyle(element).borderTopColor), restingBorder);
    assert.equal(await exit.evaluate(element => getComputedStyle(element).borderTopWidth), '1px');
    assert.deepEqual(await exit.boundingBox(), restingSize);
    await exit.click();
    assert.equal(await dialog.evaluate(element => element.open), false);
    assert.equal(await shortcut.evaluate(element => document.activeElement === element), true);
    await page.keyboard.press('Enter');
    await page.locator('#dynamic-add-line').click();
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('24');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth.points[0].y === 24);
    assert.equal(await dialog.evaluate(element => element.open), false);
    assert.equal(await page.locator('#engineSettingsDialog').evaluate(element => element.open), true);
    await shortcut.click();
    await page.evaluate(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }));
    await page.keyboard.press('Meta+.');
    assert.equal(await dialog.evaluate(element => element.open), false);
    await shortcut.click();
    await dialog.evaluate(element => {
        element.addEventListener('cancel', event => event.preventDefault(), { once: true });
        element.requestClose();
    });

    assert.equal(await dialog.evaluate(element => element.open), true);
    await dialog.evaluate(element => element.requestClose());
    assert.equal(await dialog.evaluate(element => element.open), false);
    assert.deepEqual(errors, []);
});

test('native settings headers stay compact, graph shortcuts are borderless and shortcuts follow engine options', async t => {
    const { page, errors } = await fixture(t, {
        engineOptions: [{ name: 'Skill Level', type: 'spin', defaultValue: '10', min: 0, max: 20 }]
    });
    const shortcut = page.locator('.dynamic-setting-shortcut[data-key="depth"]');
    const size = await shortcut.evaluate(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height, top: parseFloat(style.borderTopWidth),
            right: parseFloat(style.borderRightWidth), bottom: parseFloat(style.borderBottomWidth),
            left: parseFloat(style.borderLeftWidth) };
    });
    assert.deepEqual([size.top, size.right, size.bottom, size.left], [0, 0, 0, 0]);
    assert.equal(size.width, size.height);
    const options = await page.locator('#engineOptionsList').boundingBox();
    const shortcuts = await page.locator('#engineSettingsDialog [data-i18n="shortcuts"]').boundingBox();
    assert.ok(shortcuts.y >= options.y + options.height);
    const engineHeader = await page.locator('#engineSettingsDialog > .server-settings-header').boundingBox();
    assert.ok(engineHeader.height <= 45, String(engineHeader.height));
    await page.locator('#engineSettingsClose').click();
    await page.locator('#portSettingsDialog').evaluate(dialog => dialog.showModal());
    const mainHeader = await page.locator('#portSettingsDialog > .server-settings-header').boundingBox();
    assert.ok(mainHeader.height <= 45, String(mainHeader.height));
    assert.deepEqual(errors, []);
});

test('hidden engine libraries expose each console engine settings when the pane has room', async t => {
    const { page, errors } = await fixture(t, { serverSettings: true });
    await page.locator('#engineSettingsClose').click();
    await page.addScriptTag({ url: new URL('js/console.js', page.url()).href });
    await page.evaluate(() => {
        addConsoleView({ engineId: 'e', profileName: 'default', identifierKey: 'settings-header' });
        window.settingsFixture.settings.e.depth = 13;
        window.settingsFixture.settings.f.depth = 23;
        window.settingsFixture.portLoads = 0;
        window.serverAPI.getPort = async () => { window.settingsFixture.portLoads++; return 2800; };
    });
    const settings = page.locator('.consoleSettingsBtn').first();
    assert.equal(await settings.isVisible(), false, 'no duplicate when the library is visible');
    for(const state of ['library-hidden', 'panels-collapsed']) {
        await page.evaluate(state => {
            document.body.classList.remove('library-hidden', 'panels-collapsed');
            document.body.classList.add(state);
        }, state);
        assert.equal(await settings.isVisible(), true, state);
        assert.equal(await settings.getAttribute('aria-haspopup'), 'dialog');
        assert.equal(await settings.getAttribute('aria-controls'), 'engineSettingsDialog');
        await settings.click();
        await page.waitForFunction(() => document.getElementById('engineSettingsDialog').open
            && !document.getElementById('engineSettingsReset').disabled
            && document.getElementById('engineSettingsDepth').value === '13');
        assert.equal(await page.locator('#portSettingsDialog').evaluate(dialog => dialog.open), false);
        await page.locator('#engineSettingsClose').click();
    }
    assert.equal(await page.evaluate(() => window.settingsFixture.portLoads), 0, 'does not open main Settings');
    for(const [language, scale] of [['en', 1], ['arab', 1.5]]) {
        await page.evaluate(async ({ language, scale }) => {
            document.body.classList.remove('panels-collapsed');
            document.body.classList.add('library-hidden');
            document.documentElement.style.setProperty('--server-font-scale', scale);
            await window.serverI18n.setLanguage(language);
        }, { language, scale });
        assert.equal(await settings.getAttribute('aria-label'),
            await page.evaluate(() => window.serverI18n.text('engineSettingsLabel', { name: 'Engine E' })));
        assert.equal(await settings.getAttribute('title'), await page.evaluate(() => window.serverI18n.text('engineSettings')));
        const reachable = await settings.evaluate(button => {
            const rect = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        });
        assert.equal(reachable, true, `${language} ${scale}: the shortcut stays clickable`);
    }
    await page.evaluate(() => {
        document.documentElement.style.removeProperty('--server-font-scale');
        addConsoleView({ engineId: 'f', profileName: 'default', identifierKey: 'narrow-header' });
        document.querySelector('.console-section').style.flexGrow = '0';
    });
    assert.equal(await page.locator('.consoleSettingsBtn').first().isVisible(), false, 'hide in a narrow split pane');
    assert.equal(await page.locator('.consoleSettingsBtn').last().isVisible(), true, 'keep in the wider sibling pane');
    await page.locator('.console-section').first().evaluate(pane => { pane.style.flexGrow = '1'; });
    await page.locator('.consoleSettingsBtn').first().click();
    await page.waitForFunction(() => document.getElementById('engineSettingsDialog').open
        && !document.getElementById('engineSettingsReset').disabled
        && document.getElementById('engineSettingsDepth').value === '23');
    await page.locator('#engineSettingsClose').click();
    await page.evaluate(() => document.body.classList.remove('independent'));
    assert.equal(await page.locator('.consoleSettingsBtn:visible').count(), 0, 'engine settings require Independence mode');
    await page.evaluate(() => document.body.classList.add('independent'));
    await page.setViewportSize({ width: 360, height: 800 });
    assert.equal(await page.locator('.consoleSettingsBtn:visible').count(), 0, 'narrow screens keep the existing compact Settings shortcut');
    assert.deepEqual(errors, []);
});

test('dragging narrow panels closed keeps icon-only Settings beside the pin without the action panel', async t => {
    const { page, errors } = await fixture(t, { serverSettings: true });
    await page.locator('#engineSettingsClose').click();
    await page.evaluate(() => {
        document.querySelector('#consoles-container').innerHTML = '<section class="console-section"></section>';
        document.querySelector('#consoleLayoutToggle').hidden = true;
    });
    await page.addScriptTag({ url: new URL('js/panelResize.js', page.url()).href });
    const compactSettings = page.locator('#consoleSettingsBtn');
    const controls = page.locator('#server-controls');
    const resizer = page.locator('#panelResizer');
    const logHeight = () => page.locator('#consoles-container').evaluate(element => element.offsetHeight);
    const assertToolbarFits = async () => {
        const bounds = await page.locator('#console-toolbar > button:visible').evaluateAll(elements =>
            elements.map(element => {
                const { x, y, right, bottom } = element.getBoundingClientRect();
                return { x, y, right, bottom };
            }));
        const width = page.viewportSize().width;
        assert.ok(bounds.every(rect => rect.x >= 0 && rect.right <= width
            && Math.abs(rect.y - bounds[0].y) < 1 && Math.abs(rect.bottom - bounds[0].bottom) < 1),
        JSON.stringify(bounds));
        const center = (Math.min(...bounds.map(rect => rect.x)) + Math.max(...bounds.map(rect => rect.right))) / 2;
        assert.ok(Math.abs(center - width / 2) < 1, 'compact toolbar buttons should be centered');
    };
    for(const [width, language, scale] of [[320, 'en', 1], [500, 'arab', 1.25]]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(async ({ language, scale }) => {
            document.documentElement.style.setProperty('--server-font-scale', scale);
            await window.serverI18n.setLanguage(language);
        }, { language, scale });
        assert.equal(await controls.isVisible(), true);
        assert.equal(await compactSettings.isVisible(), false);
        const originalLogs = await logHeight();
        const originalControls = await controls.evaluate(element => element.offsetHeight);
        const handle = await resizer.boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down();
        await page.mouse.move(handle.x + handle.width / 2, handle.y - 1000, { steps: 5 });
        await page.mouse.up();
        assert.equal(await controls.isVisible(), false);
        assert.equal(await controls.evaluate(element => element.offsetHeight), 0);
        assert.ok(await logHeight() >= originalLogs + originalControls);
        assert.equal(await compactSettings.isVisible(), true);
        assert.equal((await compactSettings.textContent()).trim(), '');
        assert.equal(await compactSettings.getAttribute('aria-label'), await page.evaluate(() => window.serverI18n.text('settings')));
        await assertToolbarFits();
        await compactSettings.click();
        assert.equal(await page.locator('#portSettingsDialog').evaluate(element => element.open), true);
        await page.locator('#portSettingsCancel').click();
        await page.setViewportSize({ width: 800, height: 800 });
        assert.equal(await controls.isVisible(), true, 'wide windows retain their original action panel');
        assert.equal(await compactSettings.isVisible(), false);
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await controls.isVisible(), false);
        assert.equal(await compactSettings.isVisible(), true);
        await resizer.press('End');
        assert.equal(await controls.isVisible(), true);
        assert.equal(await compactSettings.isVisible(), false);
    }
    await page.locator('#panelsToggle').click();
    assert.equal(await compactSettings.isVisible(), true);
    await page.evaluate(() => {
        document.querySelector('#consoles-container').append(document.querySelector('.console-section').cloneNode());
        document.querySelector('#consoleLayoutToggle').hidden = false;
    });
    await page.locator('#console-toolbar').hover();
    await assertToolbarFits();
    await compactSettings.click();
    assert.equal(await page.locator('#portSettingsDialog').evaluate(element => element.open), true);
    assert.deepEqual(errors, []);
});

test('live native graph remains responsive in software rendering and clears retired contexts', async t => {
    const { page, errors } = await fixture(t, { softwareRendering: true });
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForTimeout(300);
    const performance = await page.evaluate(async () => {
        const fixture = window.settingsFixture;
        const graph = document.getElementById('dynamic-settings-graph');
        const curve = graph.querySelector('.dynamic-curve-line');
        let mutations = 0;
        const observer = new MutationObserver(records => { mutations += records.length; });
        observer.observe(graph, { childList: true, attributes: true, subtree: true });
        for(let index = 0; index < 40; index++) fixture.contextChanged({ engineId: 'e', context: fixture.context });
        await Promise.resolve();
        const duplicateMutations = mutations;
        let active = true, frames = 0, updates = 0;
        function frame() {
            if(!active) return;
            frames++;
            requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
        const timer = setInterval(() => fixture.contextChanged({ engineId: 'e',
            context: { ...fixture.context, pieceCount: 16 + (updates++ % 16) } }), 50);
        await new Promise(resolve => setTimeout(resolve, 1200));
        clearInterval(timer);
        active = false;
        observer.disconnect();
        const curvePreserved = curve === graph.querySelector('.dynamic-curve-line');
        const markerTitle = graph.querySelector('.dynamic-instance-marker title').textContent;
        fixture.contextChanged({ engineId: null, context: {} });
        return { frames, updates, duplicateMutations, curvePreserved, markerTitle,
            cleared: !graph.querySelector('.dynamic-instance-marker') && document.getElementById('dynamic-current-values').hidden };
    });
    assert.equal(performance.duplicateMutations, 0);
    assert.equal(performance.curvePreserved, true);
    assert.ok(performance.frames >= 24, `Expected at least 20 FPS during live updates, got ${performance.frames / 1.2}`);
    assert.ok(performance.updates >= 12);
    assert.ok(performance.markerTitle.endsWith(`: ${16 + (performance.updates - 1) % 16}`));
    assert.equal(performance.cleared, true);
    assert.deepEqual(errors, []);
});

test('native curve removal uses the engine name in translated prompts', async t => {
    const { page, errors } = await fixture(t);
    for(const language of ['en', 'fi', 'arab']) {
        await page.evaluate(language => window.serverI18n.setLanguage(language), language);
        await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
        await page.locator('#dynamic-add-line').click();
        await page.locator('#dynamic-delete-line').click();
        const message = await page.locator('#acas-message').textContent();
        assert.match(message, /Engine E/);
        assert.doesNotMatch(message, /\{\w+\}|profile|profiili/i);
        await page.locator('#acas-cancel').click();
        assert.equal(await page.locator('.dynamic-line-row').count(), 1);
        await page.locator('#dynamic-delete-line').click();
        await page.locator('#acas-ok').click();
        await page.waitForFunction(() => !window.settingsFixture.curves.e.depth);
        await page.keyboard.press('Escape');
    }
    assert.deepEqual(errors, []);
});

test('config transfer buttons reload imported values without disturbing another engine', async t => {
    const { page, open, errors } = await fixture(t);
    assert.equal(await page.locator('#engineSettingsImport').innerText(), 'Upload');
    assert.equal(await page.locator('#engineSettingsExport').innerText(), 'Backup');
    const actionRows = await page.locator('#engineSettingsImport, #engineSettingsExport, #engineSettingsReset')
        .evaluateAll(buttons => buttons.map(button => button.offsetTop));
    assert.ok(actionRows.every(top => top === actionRows[0]), 'Config actions should share a row with Reset settings');
    await page.evaluate(() => { AcasPrompt.confirm = async () => true; });
    await page.locator('#engineSettingsExport').click();
    await page.waitForFunction(() => window.settingsFixture.exported === 'e');
    await page.locator('#engineSettingsImport').click();
    await page.waitForFunction(() => window.settingsFixture.imported === 'e'
        && document.getElementById('engineSettingsDepth').value === '23'
        && !document.getElementById('engineSettingsReset').disabled);
    await open('f');
    assert.equal(await page.locator('#engineSettingsDepth').inputValue(), '10');
    await open('e');
    assert.equal(await page.locator('#engineSettingsDepth').inputValue(), '23');
    await page.evaluate(() => { window.settingsFixture.failImport = true; });
    await page.locator('#engineSettingsImport').click();
    await page.waitForFunction(() => window.settingsFixture.toasts.some(value => value.includes('config')));
    assert.deepEqual(errors, []);
});

test('all offered languages translate tactics and speak chess moves with matching voices', async t => {
    const meta = JSON.parse(readFileSync(new URL('../assets/i18n/meta.json', import.meta.url), 'utf8'));
    const speechVoices = meta.availableLanguages.map(([id]) => {
        const catalog = JSON.parse(readFileSync(new URL(`../assets/i18n/${id}.json`, import.meta.url), 'utf8'));
        const lang = catalog.translations.moveSpeech.lang;
        return { name: lang, voiceURI: lang, lang, localService: true };
    });
    const { page, errors } = await fixture(t, { speechVoices });
    await page.locator('#engineSettingsSpeech').evaluate(section => { section.open = true; });
    for(const [id] of meta.availableLanguages) {
        const language = id === 'us' ? 'en' : id;
        await page.evaluate(async language => { await window.serverI18n.setLanguage(language); }, language);
        const sharedMessages = await page.evaluate(() => {
            const shared = window.serverI18n.getSharedCatalog().translations;
            return {
                unavailable: window.serverI18n.text('speechUnavailable', { language: 'TEST-LANG' }),
                selectedVoiceUnavailable: window.serverI18n.text('speechVoiceUnavailable'),
                speechError: window.serverI18n.text('speechError'),
                imported: window.serverI18n.text('configImported'),
                importError: window.serverI18n.text('configImportError'),
                importConfirm: window.serverI18n.text('importEngineConfirm'),
                exported: window.serverI18n.text('configExported'),
                exportError: window.serverI18n.text('configExportError'),
                graphError: window.serverI18n.text('dynamicGraphSaveError'),
                graphToast: window.serverI18n.localize('Could not save this curve. Please try again.'),
                independenceToast: window.serverI18n.localize('Independence mode could not start the search: Engine not ready.'),
                consoleLabels: ['stackConsoles', 'sideBySideConsoles', 'resizeConsoles', 'alignColumns',
                    'alignedOn', 'engineOrderError', 'engineReorderHint'].map(key => window.serverI18n.text(key)),
                translatedImported: shared.configImportSuccess,
                translatedImportError: shared.configUnknownError,
                translatedGraphError: shared.dynamicSettings.saveError
            };
        });
        assert.ok(sharedMessages.unavailable.includes('TEST-LANG'), language);
        assert.ok(sharedMessages.selectedVoiceUnavailable.length > 10, language);
        if(language === 'en') {
            assert.equal(sharedMessages.unavailable,
                'No voice is installed for TEST-LANG. Install a speech voice for this language in your operating system’s language settings.');
            assert.equal(sharedMessages.selectedVoiceUnavailable,
                'The selected voice is unavailable. Choose Automatic or another voice.');
            assert.equal(sharedMessages.speechError, 'Could not speak this move.');
            assert.equal(sharedMessages.exportError, 'Could not download the engine config.');
        } else {
            assert.notEqual(sharedMessages.unavailable,
                'No voice is installed for TEST-LANG. Install a speech voice for this language in your operating system’s language settings.', language);
            assert.notEqual(sharedMessages.selectedVoiceUnavailable,
                'The selected voice is unavailable. Choose Automatic or another voice.', language);
            assert.notEqual(sharedMessages.speechError, 'Could not speak this move.', language);
            assert.notEqual(sharedMessages.exportError, 'Could not download the engine config.', language);
        }
        assert.equal(sharedMessages.imported, sharedMessages.translatedImported, language);
        assert.equal(sharedMessages.importError, sharedMessages.translatedImportError, language);
        assert.ok(sharedMessages.importConfirm.length > 50, language);
        assert.ok(sharedMessages.exported.length > 5, language);
        if(language !== 'en') {
            assert.notEqual(sharedMessages.importConfirm,
                'Replace this engine’s settings, curves and UCI options from a config? The engine file SHA-256 must match. Local books, personalities and webhook addresses stay unchanged.', language);
            assert.notEqual(sharedMessages.exported, 'Engine config downloaded.', language);
        }
        assert.equal(sharedMessages.graphError, sharedMessages.translatedGraphError, language);
        assert.equal(sharedMessages.graphToast, language === 'en'
            ? 'Could not save this curve. Please try again.' : sharedMessages.translatedGraphError, language);
        if(language !== 'en') assert.notEqual(sharedMessages.independenceToast,
            'Independence mode could not start the search: Engine not ready.', language);
        assert.ok(sharedMessages.consoleLabels.every(label => label.length > 2), language);
        if(language !== 'en') assert.ok(sharedMessages.consoleLabels.every(label => ![
            'Stack consoles vertically', 'Place consoles side by side', 'Drag to resize consoles', 'Align UCI columns',
            'Aligned columns on', 'Could not save engine order.', 'Hold and drag to reorder'
        ].includes(label)), language);
        const labels = await page.locator('[data-i18n="renderPins"], [data-i18n="renderForks"], [data-i18n="renderOverloaded"], [data-i18n="renderPassedPawns"], [data-i18n="renderKingEscapes"]')
            .allTextContents();
        assert.equal(labels.length, 5);
        assert.ok(labels.every(label => label.length > 2), language);
        if(language !== 'en') assert.ok(!labels.includes('Pins and x-rays'), language);
        const count = await page.evaluate(() => window.settingsFixture.speech.length);
        await page.locator('#engineSpeechTest').click();
        await page.waitForFunction(count => window.settingsFixture.speech.length > count, count);
        const spoken = await page.evaluate(() => window.settingsFixture.speech.at(-1));
        const catalog = JSON.parse(readFileSync(new URL(`../assets/i18n/${id}.json`, import.meta.url), 'utf8')).translations.moveSpeech;
        assert.equal(spoken.lang, catalog.lang);
        assert.ok(spoken.text.includes(catalog.pieces.N), `${id}: ${spoken.text}`);
        assert.ok(!spoken.text.includes('G 1'), 'announces the piece and destination, not both coordinates');
    }
    await page.evaluate(() => {
        window.serverI18n.setLanguage('fi');
    });
    await page.waitForFunction(() => window.serverI18n.text('speechUnavailable') !== 'No speech voice is available for the app language.');
    await page.evaluate(() => {
        window.settingsFixture.speechVoices = [];
        window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    assert.equal(await page.locator('#engineSpeechTest').isDisabled(), true);
    const missingVoice = await page.locator('#engineSpeechStatus').textContent();
    assert.equal(missingVoice,
        'Kielelle fi-FI ei ole asennettu puheääntä. Asenna tämän kielen puheääni käyttöjärjestelmän kieliasetuksista.');
    assert.deepEqual(errors, []);
});

test('manual speech voices are available in any language and use that voice language', async t => {
    const voices = [
        { name: 'English', lang: 'en-US', voiceURI: 'english', localService: true },
        { name: 'Finnish', lang: 'fi-FI', voiceURI: 'finnish', localService: true }
    ];
    const { page, errors } = await fixture(t, { speechVoices: voices });
    await page.evaluate(async () => { await window.serverI18n.setLanguage('en'); });
    await page.locator('#engineSettingsSpeech').evaluate(section => { section.open = true; });
    await page.locator('#ind-speechVoice').selectOption('finnish');
    assert.match(await page.locator('#ind-speechVoice option:checked').textContent(), /fi-FI/);
    await page.evaluate(() => {
        window.settingsFixture.speechVoices = [...window.settingsFixture.speechVoices];
        window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    assert.equal(await page.locator('#ind-speechVoice').inputValue(), 'finnish');
    await page.locator('#engineSpeechTest').click();
    await page.waitForFunction(() => window.settingsFixture.speech.length === 1);
    const spoken = await page.evaluate(() => ({
        ...window.settingsFixture.speech[0],
        uiLanguage: document.documentElement.lang
    }));
    const finnish = JSON.parse(readFileSync(new URL('../assets/i18n/fi.json', import.meta.url), 'utf8'))
        .translations.moveSpeech;
    assert.equal(spoken.voice, 'finnish');
    assert.equal(spoken.lang, finnish.lang);
    assert.ok(spoken.text.includes(finnish.pieces.N), spoken.text);
    assert.equal(spoken.uiLanguage, 'en');
    await page.evaluate(() => {
        window.settingsFixture.speechVoices = window.settingsFixture.speechVoices.filter(voice => voice.voiceURI !== 'finnish');
        window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    assert.equal(await page.locator('#ind-speechVoice').inputValue(), 'finnish');
    assert.equal(await page.locator('#engineSpeechTest').isDisabled(), true);
    assert.equal(await page.locator('#engineSpeechStatus').textContent(),
        'The selected voice is unavailable. Choose Automatic or another voice.');
    await page.evaluate(() => {
        window.settingsFixture.speechVoices.push({ name: 'Finnish', lang: 'fi-FI', voiceURI: 'finnish', localService: true });
        window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    assert.equal(await page.locator('#ind-speechVoice').inputValue(), 'finnish');
    assert.equal(await page.locator('#engineSpeechTest').isDisabled(), false);
    assert.deepEqual(errors, []);
});

test('speech coalesces updates, avoids repeats, cancels stale moves and preserves partial hints', async t => {
    const { page, errors } = await fixture(t, {
        speechVoices: [{ name: 'English', lang: 'en-US', voiceURI: 'english', localService: true }]
    });
    await page.evaluate(async () => { await window.serverI18n.setLanguage('en'); });
    const value = { key: 'first', rate: 50, voice: '', move: {
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        player: ['g1', 'f3'], playerUci: 'g1f3' } };
    await page.evaluate(value => window.settingsFixture.speechChanged(value), value);
    await page.waitForFunction(() => window.settingsFixture.speech.length === 1);
    assert.match(await page.evaluate(() => window.settingsFixture.speech[0].text), /Knight to F 3/);
    await page.evaluate(value => {
        window.settingsFixture.speechChanged(value);
        window.settingsFixture.speechChanged({ ...value, key: 'canceled' });
        window.settingsFixture.speechChanged(null);
    }, value);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.settingsFixture.speech.length), 1);
    await page.evaluate(value => window.settingsFixture.speechChanged({
        ...value, key: 'partial', move: { ...value.move, hintDetail: 'piece' }
    }), value);
    await page.waitForFunction(() => window.settingsFixture.speech.length === 2);
    assert.equal(await page.evaluate(() => window.settingsFixture.speech[1].text), 'G 1');
    assert.deepEqual(errors, []);
});

test('shared web graph host preserves global curves when editing and removing instance overrides', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(`${url}/dynamic-web-host.html`, route => route.fulfill({ contentType: 'text/html', body: `
        <link rel="stylesheet" href="/app/gui.css">
        <link rel="stylesheet" href="/app/assets/css/dynamicSettings.css">
        <div id="main-setting-panel"><div class="custom-input">
            <label class="input-title" for="duration">Max Movetime</label>
            <input id="duration" type="number" value="1000" data-key="maxMovetime" data-between="0-100000">
        </div></div>
        <script src="/app/assets/js/gui/dynamicSettingsTemplate.js"></script>
        <script src="/app/assets/js/globals.js"></script>
        <script src="/userscript-components/DynamicSettings.js"></script>
        <script src="/app/assets/js/dynamicSettingsCore.js"></script>` }));
    await page.goto(`${url}/dynamic-web-host.html`);
    await page.evaluate(async () => {
        window.webCurveConfig = { global: { profiles: { default: {
            maxMovetime: 1000, dynamicSettings: { maxMovetime: { enabled: true, variable: 'pieceCount',
                interpolation: 'linear', outsideRange: 'default', points: [{ x: 0, y: 3000 }, { x: 32, y: 3000 }] } }
        } } } };
        window.USERSCRIPT = { getValue: async () => structuredClone(window.webCurveConfig),
            setValue: async (_key, value) => { window.webCurveConfig = structuredClone(value); } };
        window.toast = { error: message => { throw new Error(message); }, warning() {} };
        SETTING_FILTER_OBJ.instanceID = 'board-A';
        SETTING_FILTER_OBJ.profileID = 'default';
        const editor = await import('/app/assets/js/gui/dynamicSettings.js');
        editor.initializeDynamicSettings();
    });
    await page.locator('.dynamic-setting-shortcut').click();
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('7000');
    await page.locator('#dynamic-point-y').press('Tab');
    await page.waitForFunction(() => window.webCurveConfig.instance?.['board-A']
        ?.profiles.default.dynamicSettings.maxMovetime.points[0].y === 7000);
    assert.equal(await page.evaluate(() => window.webCurveConfig.global.profiles.default
        .dynamicSettings.maxMovetime.points[0].y), 3000);
    const preview = await page.evaluate(async () => {
        const editor = await import('/app/assets/js/gui/dynamicSettings.js');
        const graph = document.getElementById('dynamic-settings-graph');
        const curve = graph.querySelector('.dynamic-curve-line');
        editor.setDynamicSettingsContext('board-A', '7k/8/8/8/8/8/P7/K7 w - - 0 42');
        return { preserved: curve === graph.querySelector('.dynamic-curve-line'),
            marker: graph.querySelector('.dynamic-instance-marker title').textContent };
    });
    assert.ok(preview.preserved);
    assert.ok(preview.marker.endsWith(': 3'));
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#dynamic-delete-line').click();
    await page.waitForFunction(() => window.webCurveConfig.instance['board-A']
        .profiles.default.dynamicSettings.maxMovetime.enabled === false);
    assert.equal(await page.evaluate(() => window.webCurveConfig.global.profiles.default.maxMovetime), 1000);
    assert.deepEqual(errors, []);
});

test('dynamic graph saves per engine, previews live values and restores keyboard focus', async t => {
    const { page, open, errors } = await fixture(t);
    const shortcut = page.locator('.dynamic-setting-shortcut[data-key="depth"]');
    await shortcut.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#dynamic-settings-floaty[open]');
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth?.enabled);
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('24');
    await page.locator('#dynamic-point-y').press('Tab');
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth.points[0].y === 24);
    assert.equal(await page.locator('#engineSettingsDepth').inputValue(), '10');
    await page.evaluate(() => {
        window.settingsFixture.context = { pieceCount: 0 };
        window.settingsFixture.contextChanged({ engineId: 'e', context: { pieceCount: 0 } });
    });
    await page.keyboard.press('Escape');
    assert.equal(await shortcut.evaluate(element => document.activeElement === element), true);
    assert.equal(await shortcut.getAttribute('aria-description').then(text => text.includes('24')), true);
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await shortcut.evaluate(element => element.classList.contains('is-dynamic')), false);
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await shortcut.evaluate(element => element.classList.contains('is-dynamic')), true);
    assert.equal(await page.locator('#engineSettingsDepth').inputValue(), '10');
    assert.deepEqual(errors, []);
});

test('live values paint above the settings header and fit narrow LTR and RTL windows', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut').disabled);
    await page.evaluate(() => {
        window.settingsFixture.settings.e.searchMode = 'infinite';
        window.settingsFixture.curves.e.depth = {
            enabled: true, variable: 'pieceCount', interpolation: 'step',
            points: [{ x: 0, y: 24 }, { x: 32, y: 24 }]
        };
    });
    await open();
    const shortcut = page.locator('.dynamic-setting-shortcut[data-key="depth"]');
    const tooltip = shortcut.locator('+ .dynamic-setting-live-value');
    await shortcut.waitFor();
    await page.addStyleTag({ content: '#engineSettingsDialog .dynamic-setting-live-value { background: rgb(233, 0, 211); color: rgb(233, 0, 211); }' });
    for(const dir of ['ltr', 'rtl']) for(const width of [1000, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(dir => {
            document.documentElement.dir = dir;
            const button = document.querySelector('.dynamic-setting-shortcut[data-key="depth"]');
            const scroller = button.closest('.settings-scroll');
            scroller.scrollTop += button.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 2;
        }, dir);
        await shortcut.hover();
        await page.waitForFunction(() => document.querySelector('.dynamic-setting-live-value:popover-open'));
        const bounds = await tooltip.boundingBox();
        const header = await page.locator('#engineSettingsDialog > .server-settings-header').boundingBox();
        assert.ok(bounds.y < header.y + header.height, 'the tooltip must overlap the header in this regression');
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0);
        assert.match(await tooltip.textContent(), /24/);
        const sample = { x: Math.floor(bounds.x + bounds.width / 2), y: Math.floor(bounds.y + bounds.height / 2) };
        const image = (await page.screenshot()).toString('base64');
        const pixel = await page.evaluate(async ({ image, sample }) => {
            const bitmap = new Image();
            bitmap.src = `data:image/png;base64,${image}`;
            await bitmap.decode();
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width; canvas.height = bitmap.height;
            const context = canvas.getContext('2d');
            context.drawImage(bitmap, 0, 0);
            return [...context.getImageData(sample.x, sample.y, 1, 1).data];
        }, { image, sample });
        assert.deepEqual(pixel, [233, 0, 211, 255], 'the actual tooltip must paint over the header, not behind it');
        await page.mouse.move(0, 0);
        await shortcut.focus();
        assert.equal(await tooltip.evaluate(element => element.matches(':popover-open')), true);
        await page.evaluate(() => document.querySelector('#engineSettingsDialog .settings-scroll').scrollTop++);
        await page.waitForFunction(() => !document.querySelector('.dynamic-setting-live-value:popover-open'));
        await shortcut.evaluate(button => button.blur());
    }
    await shortcut.focus();
    await page.locator('#engineSettingsClose').click();
    assert.equal(await page.locator('.dynamic-setting-live-value:popover-open').count(), 0);
    assert.deepEqual(errors, []);
});

test('confirmation and prompt buttons match the native settings action weight', async t => {
    const { page, errors } = await fixture(t);
    const weight = await page.locator('#engineSettingsImport').evaluate(button => getComputedStyle(button).fontWeight);
    for(const confirmation of [true, false]) {
        await page.evaluate(confirmation => {
            window.settingsFixture.prompt = confirmation
                ? AcasPrompt.confirm('Reset settings?', 'Reset')
                : AcasPrompt.prompt('Engine name', 'Engine', { showCancel: true });
        }, confirmation);
        for(const id of ['acas-cancel', 'acas-ok'])
            assert.equal(await page.locator(`#${id}`).evaluate(button => getComputedStyle(button).fontWeight), weight);
        await page.locator('#acas-cancel').click();
    }
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    assert.deepEqual(await page.locator('.prompt-dialog button').evaluateAll(buttons => buttons
        .filter(button => button.textContent.trim() && getComputedStyle(button).fontWeight !== '600')
        .map(button => ({ id: button.id, className: button.className, weight: getComputedStyle(button).fontWeight }))), []);
    assert.deepEqual(errors, []);
});

test('dynamic shortcuts stay clickable when the saved setting is unavailable', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('#engineSettingsMode').selectOption('infinite');
    await page.waitForFunction(() => window.settingsFixture.settings.e.searchMode === 'infinite');
    assert.equal(await page.locator('#engineSettingsDepth').isDisabled(), true);
    assert.equal(await page.locator('.dynamic-setting-shortcut[data-key="depth"] path')
        .evaluate(element => getComputedStyle(element).cursor), 'pointer');
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth?.enabled);
    assert.equal(await page.locator('#dynamic-add-setting').inputValue(), 'depth');
    assert.deepEqual(errors, []);
});

test('foreign UCI curves retain their own bounds without changing either engine', async t => {
    const { page, open, errors } = await fixture(t, { engineOptions: [
        { name: 'Skill', type: 'spin', defaultValue: '5', min: 0, max: 20, dynamic: true }
    ] });
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut').disabled);
    await page.evaluate(() => {
        for(const [id, y, maxY] of [['e', 10, 20], ['f', 120, 200]])
            window.settingsFixture.curves[id]['uci:Skill'] = {
                enabled: true, variable: 'pieceCount', interpolation: 'step',
                boolean: false, text: false, minY: 0, maxY, points: [{ x: 0, y }, { x: 32, y }]
            };
    });
    await open();
    await page.locator('.dynamic-setting-shortcut[data-key="uci:Skill"]').click();
    const foreign = page.locator('.dynamic-curve-point.is-read-only:not(.dynamic-curve-hit)').first();
    assert.equal(await foreign.locator('title').textContent(), '(0, 120)');
    assert.equal(await foreign.evaluate(element => {
        const point = element.getBoundingClientRect(), graph = element.closest('svg').getBoundingClientRect();
        return point.top >= graph.top && point.bottom <= graph.bottom;
    }), true, 'the full foreign value must remain visible in the fitted graph');
    assert.equal(await foreign.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
    await page.locator('.dynamic-curve-point.is-active:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('15');
    await page.locator('#dynamic-point-y').press('Tab');
    await page.waitForFunction(() => window.settingsFixture.curves.e['uci:Skill'].points[0].y === 15);
    assert.equal(await page.evaluate(() => window.settingsFixture.curves.f['uci:Skill'].points[0].y), 120);
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
        const curve = window.settingsFixture.curves.f['uci:Skill'];
        curve.boolean = true;
        curve.minY = 0; curve.maxY = 1;
        curve.points.forEach(point => { point.y = 1; });
    });
    await page.locator('.dynamic-setting-shortcut[data-key="uci:Skill"]').click();
    assert.equal(await page.locator('.dynamic-curve-line').count(), 1, 'incompatible UCI value types must not share an axis');
    assert.deepEqual(errors, []);
});

test('foreign UCI choices stay visible but cannot leak into the opened engine curve', async t => {
    const option = { name: 'Style', type: 'combo', defaultValue: 'Normal', dynamic: true };
    const { page, open, errors } = await fixture(t, { engineOptions: {
        e: [{ ...option, vars: ['Normal', 'Quiet'] }], f: [{ ...option, vars: ['Normal', 'Aggressive'] }]
    } });
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut').disabled);
    await page.evaluate(() => {
        window.settingsFixture.curves.e['uci:Style'] = {
            enabled: true, variable: 'pieceCount', interpolation: 'step',
            values: ['Normal', 'Quiet'], points: [{ x: 0, y: 0 }, { x: 32, y: 1 }]
        };
        window.settingsFixture.curves.f['uci:Style'] = {
            enabled: true, variable: 'pieceCount', interpolation: 'step',
            values: ['Aggressive', 'Normal'], points: [{ x: 0, y: 0 }, { x: 32, y: 1 }]
        };
        const save = window.independentAPI.setDynamicCurve;
        window.independentAPI.setDynamicCurve = (id, key, curve) => {
            if(curve?.values.some(value => value !== null && !['Normal', 'Quiet'].includes(value)))
                throw new Error('Unsupported engine choice');
            return save(id, key, curve);
        };
    });
    await open();
    await page.locator('.dynamic-setting-shortcut[data-key="uci:Style"]').click();
    assert.equal(await page.locator('.dynamic-curve-line').count(), 2);
    assert.equal(await page.locator('.dynamic-curve-point.is-read-only:not(.dynamic-curve-hit)').first()
        .locator('title').textContent(), '(0, Aggressive (unavailable))');
    await page.locator('.dynamic-curve-point.is-active:not(.dynamic-curve-hit)').first().click();
    const choices = page.locator('#dynamic-point-choice');
    assert.equal(await choices.locator('option').filter({ hasText: 'Aggressive' }).isDisabled(), true);
    await choices.selectOption({ label: 'Quiet' });
    await page.waitForFunction(() => {
        const curve = window.settingsFixture.curves.e['uci:Style'];
        return curve.values[curve.points[0].y] === 'Quiet';
    });
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.e['uci:Style'].values), ['Quiet']);
    await choices.selectOption({ label: 'Saved default' });
    await page.locator('#dynamic-settings-graph').focus();
    await page.keyboard.press('ArrowUp');
    assert.equal(await choices.locator('option:checked').textContent(), 'Saved default');
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.f['uci:Style'].values), ['Aggressive', 'Normal']);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.toasts), []);
    assert.deepEqual(errors, []);
});

test('dynamic shortcuts match each settings scope without exposing excluded settings', async t => {
    const { page, errors, openMain } = await fixture(t);
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]'));
    assert.deepEqual(await page.locator('#engineSettingsDialog .dynamic-setting-shortcut')
        .evaluateAll(buttons => buttons.map(button => button.dataset.key).sort()),
    Object.keys(engineDynamicSettingDefinitions).sort());
    await openMain();
    assert.deepEqual(await page.locator('#boardRenderingSettings .dynamic-setting-shortcut')
        .evaluateAll(buttons => buttons.map(button => button.dataset.key).sort()),
    Object.keys(boardRenderingDefinitions).sort());
    assert.deepEqual(errors, []);
});

test('settings loads preserve newer live context and other engines cannot suppress its refresh', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut').disabled);
    await page.evaluate(() => {
        const fixture = window.settingsFixture;
        fixture.context = { moveNumber: 10 };
        const getState = window.independentAPI.getDynamicState;
        let calls = 0;
        window.independentAPI.getDynamicState = async id => {
            const state = await getState(id);
            if(id === 'e' && ++calls === 1) {
                fixture.context = { moveNumber: 14 };
                fixture.contextChanged({ engineId: 'e', context: fixture.context });
            } else if(id === 'e' && calls === 2) {
                fixture.contextDuringReload = AppDynamicSettingsCore.getContext('e').moveNumber;
                fixture.contextChanged({ engineId: 'f', context: { moveNumber: 99 } });
            }
            return state;
        };
    });
    await open();
    await page.waitForFunction(() => window.settingsFixture.contextDuringReload !== undefined);
    assert.equal(await page.evaluate(() => window.settingsFixture.contextDuringReload), 14);
    assert.equal(await page.evaluate(() => AppDynamicSettingsCore.getContext('f').moveNumber), 99);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-tab-moveNumber').click();
    assert.equal(await page.locator('#dynamic-current-values').textContent(), 'Move Number: 14');
    assert.deepEqual(errors, []);
});

test('native Move Number preview advances and never renders missing context as zero', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-tab-moveNumber').click();
    const preview = page.locator('#dynamic-current-values');
    for(const moveNumber of [1, 1, 2, 2, 3]) {
        await page.evaluate(moveNumber =>
            window.settingsFixture.contextChanged({ engineId: 'e', context: { moveNumber } }), moveNumber);
        assert.equal(await preview.textContent(), `Move Number: ${moveNumber}`);
    }
    await page.evaluate(() => window.settingsFixture.contextChanged({ engineId: 'e', context: {} }));
    assert.equal(await preview.isVisible(), false);
    assert.equal(await preview.textContent(), '');
    assert.deepEqual(errors, []);
});

test('native graph shows both engine curves but only edits the opened engine even with identical names', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut').disabled);
    await page.evaluate(() => {
        for(const engine of window.savedEngines) engine.title = 'My engine';
        for(const [id, y] of [['e', 10], ['f', 20]]) window.settingsFixture.curves[id].depth = {
            enabled: true, variable: 'pieceCount', interpolation: 'linear',
            points: [{ x: 0, y }, { x: 32, y: y + 2 }]
        };
    });
    await open();
    await page.waitForFunction(() => !document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    assert.equal(await page.locator('.dynamic-line-row').count(), 2);
    assert.equal(await page.locator('.dynamic-curve-line').count(), 2);
    const comparison = page.locator('.dynamic-curve-line.is-read-only');
    assert.equal(await comparison.isVisible(), true);
    assert.deepEqual(await comparison.evaluate(element => ({
        opacity: getComputedStyle(element).opacity, pointerEvents: getComputedStyle(element).pointerEvents
    })), { opacity: '0.35', pointerEvents: 'none' });
    assert.deepEqual(await page.locator('.dynamic-line-name').allTextContents(), ['My engine', 'My engine']);
    const [firstLine, secondLine] = await page.locator('.dynamic-line-row').evaluateAll(rows =>
        rows.map(row => ({ left: row.getBoundingClientRect().left, right: row.getBoundingClientRect().right })));
    assert.ok(secondLine.left - firstLine.right >= 12, 'engine legend entries should have a clear gap');
    const original = await page.evaluate(() => structuredClone(window.settingsFixture.curves.f));
    assert.equal(await page.locator('.dynamic-line-select').nth(1).isDisabled(), true);
    assert.equal(await page.locator('.dynamic-line-visibility input').nth(1).isDisabled(), true);
    await page.locator('.dynamic-curve-point.is-active:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('27');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth.points[0].y === 27);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.f), original);
    await page.evaluate(() => window.settingsFixture.contextChanged({ engineId: 'f', context: { pieceCount: 4 } }));
    assert.equal(await page.locator('.dynamic-line-value').nth(0).textContent(), '12');
    assert.equal(await page.locator('.dynamic-line-value').nth(1).textContent(), '20');
    assert.equal(await page.locator('#dynamic-point-y').inputValue(), '27');
    await page.locator('.dynamic-line-row input[type="checkbox"]').nth(0).uncheck();
    await page.waitForFunction(() => window.settingsFixture.curves.e.depth.enabled === false);
    assert.equal(await page.evaluate(() => window.settingsFixture.curves.f.depth.enabled), true);
    assert.equal(await page.locator('.dynamic-line-row.is-selected').evaluate(row => row.dataset.lineId.startsWith('e\u0000')), true);
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), true);
    assert.equal(await page.locator('#dynamic-delete-line').isDisabled(), false);
    await page.keyboard.press('Escape');
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open('f');
    await page.waitForFunction(() => !document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    assert.equal(await page.locator('.dynamic-line-select').nth(0).isDisabled(), true);
    assert.equal(await page.locator('.dynamic-line-select').nth(1).isDisabled(), false);
    assert.equal(await page.locator('.dynamic-line-row.is-selected').evaluate(row => row.dataset.lineId.startsWith('f\u0000')), true);
    assert.deepEqual(errors, []);
});

test('native graph action states stay with the opened engine across other engines variable tabs', async t => {
    const { page, open, errors } = await fixture(t);
    await page.evaluate(() => {
        window.settingsFixture.curves.e.depth = {
            enabled: true, variable: 'pieceCount', interpolation: 'linear',
            points: [{ x: 0, y: 10 }, { x: 32, y: 12 }]
        };
        window.settingsFixture.curves.f.depth = {
            enabled: true, variable: 'moveNumber', interpolation: 'linear',
            points: [{ x: 1, y: 20 }, { x: 100, y: 30 }]
        };
    });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    const original = await page.evaluate(() => structuredClone(window.settingsFixture.curves.e));
    await page.locator('#dynamic-tab-opponentMoveTime').click();
    assert.equal(await page.locator('#dynamic-delete-line').getAttribute('aria-disabled'), 'true');
    await page.locator('#dynamic-tab-moveNumber').click();
    assert.equal(await page.locator('.dynamic-line-name').textContent(), 'Engine F');
    assert.equal(await page.locator('.dynamic-line-row.is-selected').count(), 0);
    for(const id of ['dynamic-add-line', 'dynamic-delete-line', 'dynamic-add-point', 'dynamic-delete-point']) {
        assert.equal(await page.locator(`#${id}`).getAttribute('aria-disabled'), 'true');
        assert.equal(await page.locator(`#${id}`).getAttribute('data-curve-variable'), 'pieceCount');
    }
    const navigation = await page.locator('#dynamic-delete-line').boundingBox();
    await page.mouse.click(navigation.x + navigation.width / 2, navigation.y + navigation.height / 2);
    assert.equal(await page.locator('#dynamic-tab-pieceCount').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('.acas-prompt[open]').count(), 0);
    await page.keyboard.press('Escape');
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open('f');
    await page.waitForFunction(() => !document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    assert.equal(await page.locator('#dynamic-tab-moveNumber').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#dynamic-delete-line').isDisabled(), false);
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), false);
    assert.equal(await page.locator('#dynamic-delete-point').isDisabled(), true);
    assert.equal(await page.locator('#dynamic-delete-point').getAttribute('aria-disabled'), null);
    assert.equal(await page.locator('#dynamic-add-line').isDisabled(), true);
    await page.locator('#dynamic-add-point').click();
    await page.waitForFunction(() => window.settingsFixture.curves.f.depth.points.length === 3);
    assert.equal(await page.locator('#dynamic-tab-moveNumber').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#dynamic-delete-point').isDisabled(), false);
    assert.equal(await page.locator('#dynamic-delete-point').getAttribute('aria-disabled'), null);
    await page.locator('#dynamic-delete-point').click();
    await page.waitForFunction(() => window.settingsFixture.curves.f.depth.points.length === 2);
    await page.locator('.dynamic-line-visibility input').uncheck();
    await page.waitForFunction(() => window.settingsFixture.curves.f.depth.enabled === false);
    assert.equal(await page.locator('#dynamic-add-point').isDisabled(), true);
    assert.equal(await page.locator('#dynamic-add-point').getAttribute('aria-disabled'), null);
    await page.locator('#dynamic-delete-line').click();
    assert.match(await page.locator('.acas-prompt').innerText(), /Engine F/);
    await page.locator('#acas-ok').click();
    await page.waitForFunction(() => !window.settingsFixture.curves.f.depth);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.e), original);
    assert.deepEqual(errors, []);
});

test('an engine without a curve has an enabled matching Add Line button and cannot edit another engine', async t => {
    const { page, errors } = await fixture(t);
    await page.addStyleTag({ content: '#dynamic-settings-floaty button { transition: none !important; }' });
    await page.evaluate(() => {
        window.settingsFixture.curves.f.depth = {
            enabled: true, variable: 'pieceCount', interpolation: 'linear',
            points: [{ x: 0, y: 20 }, { x: 32, y: 30 }]
        };
    });
    await page.locator('.dynamic-setting-shortcut[data-key="depth"]').click();
    const original = await page.evaluate(() => structuredClone(window.settingsFixture.curves.f));
    assert.equal(await page.locator('.dynamic-curve-line').count(), 1);
    assert.equal(await page.locator('.dynamic-line-row.is-selected').count(), 0);
    assert.equal(await page.locator('.dynamic-line-select').isDisabled(), true);
    assert.equal(await page.locator('.dynamic-line-visibility input').isDisabled(), true);
    const addLine = page.locator('#dynamic-add-line');
    assert.equal(await addLine.isDisabled(), false);
    assert.equal(await addLine.getAttribute('aria-disabled'), null);
    for(const id of ['dynamic-delete-line', 'dynamic-add-point', 'dynamic-delete-point', 'dynamic-point-y', 'dynamic-interpolation']) {
        assert.equal(await page.locator(`#${id}`).isDisabled(), true, id);
    }
    const point = page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first();
    assert.equal(await point.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
    const position = await point.boundingBox();
    await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2);
    await page.mouse.down();
    await page.mouse.move(position.x + position.width / 2 + 40, position.y + position.height / 2 - 30, { steps: 4 });
    await page.mouse.up();
    await page.locator('#dynamic-settings-graph').focus();
    await page.keyboard.press('Delete');
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.f), original);
    const appearance = button => button.evaluate(element => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, border: style.borderTopColor, color: style.color,
            opacity: style.opacity, weight: style.fontWeight, cursor: style.cursor };
    });
    await page.mouse.move(1, 1);
    const availableLineStyle = await appearance(addLine);
    assert.equal(availableLineStyle.opacity, '1');
    await addLine.hover();
    const hoveredLineStyle = await appearance(addLine);
    await addLine.click();
    await page.waitForFunction(() => Boolean(window.settingsFixture.curves.e.depth));
    const addPoint = page.locator('#dynamic-add-point');
    await page.mouse.move(1, 1);
    assert.deepEqual(await appearance(addPoint), availableLineStyle);
    await addPoint.hover();
    assert.deepEqual(await appearance(addPoint), hoveredLineStyle);
    await page.locator('#dynamic-delete-line').click();
    assert.match(await page.locator('.acas-prompt').innerText(), /Engine E/);
    await page.locator('#acas-ok').click();
    await page.waitForFunction(() => !window.settingsFixture.curves.e.depth);
    assert.equal(await page.locator('#dynamic-delete-line').isDisabled(), true);
    assert.equal(await addLine.isDisabled(), false);
    assert.deepEqual(await page.evaluate(() => window.settingsFixture.curves.f), original);
    assert.deepEqual(errors, []);
});

test('dynamic UCI graphs support spin, check, dropdown and exact text choices', async t => {
    const { page, errors } = await fixture(t, { engineOptions: [
        { name: 'Skill Level', type: 'spin', min: 0, max: 20, defaultValue: '5', dynamic: true },
        { name: 'Ponder', type: 'check', defaultValue: 'false', dynamic: true },
        { name: 'Style', type: 'combo', vars: ['001', '002'], defaultValue: '001', dynamic: true },
        { name: 'Network', type: 'string', defaultValue: '', dynamic: true },
        { name: 'Clear', type: 'button', dynamic: false }
    ] });
    for(const key of ['Skill Level', 'Ponder', 'Style', 'Network']) {
        await page.locator(`.dynamic-setting-shortcut[data-key="uci:${key}"]`).click();
        await page.locator('#dynamic-add-line').click();
        await page.waitForFunction(key => Boolean(window.settingsFixture.curves.e[`uci:${key}`]), key);
        await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
        if(key === 'Network') {
            await page.locator('#dynamic-point-text').fill('value 001');
            await page.locator('#dynamic-apply-text').click();
            await page.waitForFunction(() => window.settingsFixture.curves.e['uci:Network'].values.includes('value 001'));
        } else if(key === 'Style') {
            await page.locator('#dynamic-point-choice').selectOption({ label: '002' });
            await page.waitForFunction(() => {
                const curve = window.settingsFixture.curves.e['uci:Style'];
                return curve.values[curve.points[0].y] === '002';
            });
        } else {
            await page.locator('#dynamic-point-y').fill(key === 'Ponder' ? '1' : '12');
            await page.locator('#dynamic-point-y').press('Tab');
        }
        await page.locator('#dynamic-fit-graph').click();
        await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
        assert.equal(await page.locator('.dynamic-point-tooltip text').getAttribute('textLength'), null,
            `short ${key} point labels should retain their natural font proportions`);
        await page.keyboard.press('Escape');
    }
    assert.equal(await page.locator('[data-option-name="Skill Level"]').inputValue(), '5');
    assert.equal(await page.locator('[data-option-name="Ponder"]').isChecked(), false);
    assert.equal(await page.locator('[data-option-name="Style"]').inputValue(), '001');
    assert.equal(await page.locator('[data-option-name="Network"]').inputValue(), '');
    assert.equal(await page.locator('.dynamic-setting-shortcut[data-key="uci:Clear"]').count(), 0);
    assert.deepEqual(errors, []);
});

test('graph layout stays fullscreen in narrow and scaled windows and reports rejected saves', async t => {
    const { page, errors } = await fixture(t);
    const shortcut = page.locator('.dynamic-setting-shortcut[data-key="depth"]');
    await shortcut.click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => Boolean(window.settingsFixture.curves.e.depth));
    for(const [width, scale, language] of [[1200, 1, 'en'], [360, 1, 'fi'], [390, 1.5, 'arab'], [320, 1.5, 'fi']]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(async ({ scale, language }) => {
            document.documentElement.style.setProperty('--server-font-scale', scale);
            await window.serverI18n.setLanguage(language);
        }, { scale, language });
        assert.equal(await page.locator('#dynamic-settings-floaty h1').textContent(),
            await page.evaluate(() => window.serverI18n.getSharedCatalog().translations.dynamicSettings.title));
        await page.waitForFunction(() => document.getElementById('dynamic-settings-graph').getBoundingClientRect().width > 200);
        const layout = await page.locator('#dynamic-settings-floaty').evaluate(dialog => {
            const rect = dialog.getBoundingClientRect();
            const graph = dialog.querySelector('svg#dynamic-settings-graph').getBoundingClientRect();
            const close = dialog.querySelector('.floaty-close-btn').getBoundingClientRect();
            return { fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
                width: graph.width, height: graph.height, close: close.width };
        });
        assert.ok(layout.fits && layout.width >= 250 && layout.height >= 150 && layout.close >= 32,
            `${width}px scale ${scale}: ${JSON.stringify(layout)}`);
        assert.equal(await page.locator('#dynamic-fullscreen-toggle').isVisible(), false);
    }
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.evaluate(async () => {
        await window.serverI18n.setLanguage('en');
        window.settingsFixture.failCurve = true;
    });
    await shortcut.click();
    await page.locator('.dynamic-curve-point:not(.dynamic-curve-hit)').first().click();
    await page.locator('#dynamic-point-y').fill('50');
    await page.locator('#dynamic-point-y').press('Tab');
    await page.waitForFunction(() => window.settingsFixture.toasts.some(text => text.includes('Could not save this curve')));
    assert.notEqual(await page.evaluate(() => window.settingsFixture.curves.e.depth.points[0].y), 50);
    assert.deepEqual(errors, []);
});

test('Display move suggestions can toggle off and on independently for each engine', async t => {
    const { page, open, errors } = await fixture(t);
    const suggestions = page.locator('#engineSettingsUse');
    assert.equal(await suggestions.isChecked(), true);
    assert.equal(await suggestions.isEnabled(), true);
    await suggestions.uncheck();
    await page.waitForFunction(() => window.settingsFixture.settings.e.useForSuggestions === false);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open('f');
    assert.equal(await suggestions.isChecked(), true);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open('e');
    assert.equal(await suggestions.isChecked(), false);
    await suggestions.check();
    await page.waitForFunction(() => window.settingsFixture.settings.e.useForSuggestions === true);
    assert.equal(await suggestions.isEnabled(), true);
    assert.equal(await page.evaluate(() => window.settingsFixture.settings.f.useForSuggestions), true);
    assert.deepEqual(errors, []);
});

test('Send move history saves per engine, remains editable and has a dynamic shortcut', async t => {
    const { page, open, errors } = await fixture(t);
    const input = page.locator('#engineSettingsHistory');
    assert.equal(await page.locator('#engineSettingsHistoryHint').count(), 0);
    assert.equal(await page.locator('label[for="engineSettingsHistory"]').getAttribute('title'), null);
    assert.equal(await input.isChecked(), false);
    await input.check();
    await page.waitForFunction(() => window.settingsFixture.settings.e.sendMoveHistory === true);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open('f');
    assert.equal(await input.isChecked(), false);
    await page.locator('#engineSettingsClose').click();
    await page.waitForFunction(() => document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').disabled);
    await open();
    assert.equal(await input.isChecked(), true);
    await input.uncheck();
    await page.waitForFunction(() => window.settingsFixture.settings.e.sendMoveHistory === false);
    assert.equal(await page.locator('.dynamic-setting-shortcut[data-key="sendMoveHistory"]').isEnabled(), true);
    assert.deepEqual(errors, []);
});

test('external rendering starts off and saved opt-ins persist per engine', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#ind-renderEvalBar').evaluate(input => { input.closest('details').open = true; });
    assert.equal(await page.locator('#ind-renderOnExternalSite').isChecked(), false);
    assert.equal(await page.locator('#ind-renderEvalBar').isChecked(), true);
    await page.locator('#ind-renderOnExternalSite').check();
    await page.waitForFunction(() => window.settingsFixture.settings.e.renderOnExternalSite === true);
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('#ind-renderOnExternalSite').isChecked(), true);
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('#ind-renderOnExternalSite').isChecked(), false);
    assert.deepEqual(errors, []);
});

test('rendering opacity saves per engine independently of arrow opacity', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#engineSettingsRenderingOpacity').evaluate(input => {
        input.closest('details').open = true;
        input.value = '40';
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => window.settingsFixture.settings.e.renderingOpacity === 40);
    assert.equal(await page.locator('#engineSettingsOpacity').inputValue(), '50');
    assert.equal(await page.locator('#engineSettingsRenderingOpacity').evaluate(input =>
        input.style.getPropertyValue('--fill')), `${39 / 99 * 100}%`);
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('#engineSettingsRenderingOpacity').inputValue(), '100');
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('#engineSettingsRenderingOpacity').inputValue(), '40');
    assert.equal(await page.locator('#engineSettingsRenderingOpacity').evaluate(input =>
        input.closest('.server-settings-row').previousElementSibling.querySelector('select')?.id), 'ind-evalBarSide');
    await page.evaluate(() => window.serverI18n.setLanguage('fi'));
    assert.equal(await page.locator('[for="engineSettingsRenderingOpacity"]').textContent(), 'Piirrosten peittävyys');
    assert.deepEqual(errors, []);
});

test('Auto Conceal is last in move settings and zero arrow opacity persists per engine', async t => {
    const { page, open, errors } = await fixture(t);
    assert.equal(await page.locator('#ind-autoConceal').evaluate(input =>
        input.closest('details').lastElementChild.contains(input)), true);
    await page.locator('#engineSettingsOpacity').evaluate(input => {
        input.value = '0';
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => window.settingsFixture.settings.e.opacity === 0);
    assert.equal(await page.locator('#engineSettingsOpacity').inputValue(), '0');
    assert.equal(await page.locator('#engineSettingsOpacity').evaluate(input => input.style.getPropertyValue('--fill')), '0%');
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('#engineSettingsOpacity').inputValue(), '50');
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('#engineSettingsOpacity').inputValue(), '0');
    assert.deepEqual(errors, []);
});

test('evaluation bar side follows raw output controls and persists separately for each engine', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#ind-evalBarSide').evaluate(input => { input.closest('details').open = true; });
    assert.equal(await page.locator('#ind-evalBarSide').evaluate(input =>
        input.closest('.server-settings-row').previousElementSibling.querySelector('select')?.id), 'ind-rawEngineOutputSide');
    assert.equal(await page.locator('#ind-renderRawEngineOutput').evaluate(input =>
        input.closest('.server-settings-row').previousElementSibling.querySelector('input')?.id), 'ind-renderEvalBar');
    for(const side of ['left', 'top', 'bottom', 'right']) {
        await page.locator('#ind-evalBarSide').selectOption(side);
        await page.waitForFunction(side => window.settingsFixture.settings.e.evalBarSide === side, side);
    }
    await page.locator('#ind-evalBarSide').selectOption('left');
    await page.waitForFunction(() => window.settingsFixture.settings.e.evalBarSide === 'left');
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('#ind-evalBarSide').inputValue(), 'left');
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('#ind-evalBarSide').inputValue(), 'left');
    assert.deepEqual(errors, []);
});

test('raw output toggle and side persist per engine within Rendering settings', async t => {
    const { page, open, errors } = await fixture(t);
    const side = page.locator('#ind-rawEngineOutputSide');
    await side.evaluate(input => { input.closest('details').open = true; });
    assert.equal(await side.evaluate(input =>
        input.closest('.server-settings-row').previousElementSibling.querySelector('input')?.id), 'ind-renderRawEngineOutput');
    assert.deepEqual(await side.locator('option').evaluateAll(options => options.map(option => option.value)),
        ['left', 'bottom', 'right']);
    await page.locator('#ind-renderRawEngineOutput').check();
    for(const value of ['left', 'bottom', 'right', 'left']) {
        await side.selectOption(value);
        await page.waitForFunction(value => window.settingsFixture.settings.e.rawEngineOutputSide === value, value);
    }
    await page.locator('#engineSettingsClose').click();
    await open('f');
    assert.equal(await page.locator('#ind-renderRawEngineOutput').isChecked(), false);
    assert.equal(await side.inputValue(), 'bottom');
    await page.locator('#engineSettingsClose').click();
    await open();
    assert.equal(await page.locator('#ind-renderRawEngineOutput').isChecked(), true);
    assert.equal(await side.inputValue(), 'left');
    await page.evaluate(() => window.serverI18n.setLanguage('fi'));
    assert.equal(await page.locator('[for="ind-renderRawEngineOutput"]').textContent(), 'Moottorin raakatuloste');
    assert.equal(await page.locator('[for="ind-rawEngineOutputSide"]').textContent(), 'Raakatulosteen sijainti');
    assert.deepEqual(errors, []);
});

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

test('global pixel tactics require Solid pixels and persist without an engine', async t => {
    const { page, openMain, errors } = await fixture(t, { serverSettings: true, noEngines: true });
    await openMain();
    const flags = ['renderPins', 'renderForks', 'renderOverloaded', 'renderPassedPawns', 'renderKingEscapes'];
    for(const flag of flags) {
        assert.equal(await page.locator(`#ind-${flag}`).isChecked(), false);
        assert.equal(await page.locator(`#ind-${flag}`).isDisabled(), true);
        await page.locator(`#ind-${flag}`).scrollIntoViewIfNeeded();
        const box = await page.locator(`#ind-${flag}`).boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        assert.equal(await page.locator('#server-overlay-dither').evaluate(input => input.closest('.server-settings-row').classList.contains('blocker')), true);
    }
    await page.locator('#server-overlay-dither').check();
    for(const flag of flags) {
        await page.locator(`#ind-${flag}`).check();
        await page.waitForFunction(flag => window.settingsFixture.settings['board-rendering'][flag] === true, flag);
    }
    await page.locator('#portSettingsCancel').click();
    await openMain();
    for(const flag of flags) assert.equal(await page.locator(`#ind-${flag}`).isChecked(), true);
    await page.locator('#server-overlay-dither').uncheck();
    for(const flag of flags) {
        assert.equal(await page.locator(`#ind-${flag}`).isDisabled(), true);
        assert.equal(await page.locator(`#ind-${flag}`).isChecked(), true);
    }
    assert.deepEqual(errors, []);
});

test('saved Solid pixels load at startup and refresh global settings', async t => {
    const { page, openMain, errors } = await fixture(t, { serverSettings: true, solidPixels: true, deferSolid: true });
    await openMain();
    assert.equal(await page.locator('#ind-renderPins').isDisabled(), true);
    await page.evaluate(() => window.settingsFixture.resolveSolid(true));
    await page.waitForFunction(() => !document.getElementById('ind-renderPins').disabled);
    assert.deepEqual(errors, []);
});

test('global board settings and curves are isolated from engine profiles', async t => {
    const { page, open, openMain, errors } = await fixture(t);
    await page.evaluate(() => {
        window.settingsFixture.curves.f.renderingOpacity = {
            enabled: true, variable: 'pieceCount', interpolation: 'linear',
            points: [{ x: 0, y: 30 }, { x: 32, y: 50 }]
        };
    });
    await openMain();
    assert.equal(await page.locator('#boardRenderingSettings').evaluate(section =>
        section.tagName === 'DIV' && !section.querySelector('summary, details')
        && section.nextElementSibling.id === 'consoleAppearanceSettings'), true,
    'shared controls are expanded directly above console appearance');
    assert.equal(await page.locator('#ind-renderSquarePlayer').isVisible(), true);
    assert.deepEqual(await page.locator('#boardRenderingSettings').evaluate(section => {
        const style = getComputedStyle(section);
        return [style.borderTopWidth, style.borderBottomWidth, style.borderTopColor, style.borderBottomColor];
    }), ['1px', '1px', 'rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0.1)'],
    'faint separators frame the shared controls above and below');
    await page.locator('#ind-renderSquarePlayer').check();
    await page.locator('#ind-renderVisionSide').selectOption('enemy');
    await page.locator('#board-renderOnExternalSite').click();
    await page.locator('#boardRenderingOpacity').evaluate(input => {
        input.value = '42'; input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => window.settingsFixture.settings['board-rendering'].renderingOpacity === 42);
    const settings = await page.evaluate(() => window.settingsFixture.settings);
    assert.equal(settings['board-rendering'].renderSquarePlayer, true);
    assert.equal(settings['board-rendering'].renderVisionSide, 'enemy');
    assert.equal(settings['board-rendering'].renderOnExternalSite, true);
    assert.equal(settings.e.renderOnExternalSite, false);
    assert.equal(settings.e.renderingOpacity, 100);
    await page.locator('#boardRenderingSettings .dynamic-setting-shortcut[data-key="renderingOpacity"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => window.settingsFixture.curves['board-rendering'].renderingOpacity?.enabled);
    assert.equal(await page.locator('.dynamic-line-row').count(), 1);
    assert.equal(await page.locator('.dynamic-curve-line').count(), 1);
    assert.equal(await page.locator('#dynamic-settings-floaty').getByText('Engine E', { exact: false }).count(), 0);
    assert.equal(await page.evaluate(() => Object.keys(window.settingsFixture.curves.e).length), 0);
    await page.locator('.independent-graph-exit-area').hover({ position: { x: 40, y: 4 } });
    await page.locator('#dynamic-settings-floaty .settings-close').click();
    await page.locator('#portSettingsDialog').evaluate(dialog => dialog.close());
    await open('f');
    assert.equal(await page.locator('#engineSettingsRenderingOpacity').inputValue(), '100');
    assert.equal(await page.locator('#ind-renderOnExternalSite').isChecked(), false);
    assert.equal(await page.locator('#engineSettingsDialog #ind-renderSquarePlayer').count(), 0);
    await openMain();
    assert.equal(await page.locator('#boardRenderingOpacity').inputValue(), '42');
    assert.equal(await page.locator('#ind-renderVisionSide').inputValue(), 'enemy');
    assert.deepEqual(errors, []);
});

test('global settings and dynamic curves work without engines and report rejected saves', async t => {
    const { page, openMain, errors } = await fixture(t, { noEngines: true, serverSettings: true });
    await openMain();
    await page.locator('#ind-enableEveryPieceEvals').check();
    await page.waitForFunction(() => window.settingsFixture.settings['board-rendering'].enableEveryPieceEvals);
    await page.locator('#boardRenderingSettings .dynamic-setting-shortcut[data-key="renderVisionSide"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => window.settingsFixture.curves['board-rendering'].renderVisionSide?.enabled);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.settingsFixture.failSave = true; });
    await page.locator('#board-renderOnExternalSite').click();
    await page.waitForFunction(() => window.settingsFixture.toasts.includes(window.t('settingsSaveError')));
    await page.waitForFunction(() => !document.getElementById('board-renderOnExternalSite').checked);
    await page.locator('#server-independence').uncheck();
    assert.equal(await page.locator('#boardRenderingSettings').isHidden(), true);
    await page.locator('#server-independence').check();
    await page.waitForFunction(() => !document.querySelector('#boardRenderingSettings .dynamic-setting-shortcut[data-key="renderingOpacity"]').disabled);
    assert.equal(await page.locator('#ind-enableEveryPieceEvals').isChecked(), true);
    assert.deepEqual(errors, []);
});

test('late global dynamic loads cannot replace the opened engine editor', async t => {
    const { page, open, errors } = await fixture(t);
    await page.locator('#engineSettingsClose').click();
    await page.evaluate(() => {
        const api = window.independentAPI;
        const getState = api.getDynamicState;
        api.getDynamicState = id => id === 'board-rendering'
            ? new Promise(resolve => { window.settingsFixture.resolveBoardState = () => getState(id).then(resolve); })
            : getState(id);
        document.getElementById('portSettingsDialog').showModal();
    });
    await page.waitForFunction(() => window.settingsFixture.resolveBoardState);
    await page.locator('#portSettingsDialog').evaluate(dialog => dialog.close());
    await open('f');
    await page.waitForFunction(() => !document.querySelector('#engineSettingsDialog .dynamic-setting-shortcut[data-key="depth"]').disabled);
    await page.evaluate(() => window.settingsFixture.resolveBoardState());
    await page.locator('#engineSettingsDialog .dynamic-setting-shortcut[data-key="depth"]').click();
    await page.locator('#dynamic-add-line').click();
    await page.waitForFunction(() => window.settingsFixture.curves.f.depth?.enabled);
    assert.equal(await page.evaluate(() => Object.keys(window.settingsFixture.curves['board-rendering']).length), 0);
    assert.deepEqual(errors, []);
});

test('independent settings persist every new control per engine and reject invalid edits', async t => {
    const { page, errors, open } = await fixture(t);
    await page.locator('#server-overlay-dither').evaluate(input => {
        input.checked = true;
        input.dispatchEvent(new Event('change'));
    });
    await page.locator('.engine-settings-section').evaluateAll(sections => sections.forEach(section => { section.open = true; }));
    const flags = await page.locator('#engineSettingsDialog .engine-settings-section [data-flag]').evaluateAll(inputs =>
        inputs.map(input => ({ key: input.dataset.flag, checked: input.checked })));
    assert.equal(flags.length, 31);
    // Future moves step aside for colored squares, so toggle them before that one.
    const future = ['showFutureMoves', 'futureMovesOnHover'];
    flags.sort((a, b) => future.includes(b.key) - future.includes(a.key));
    for(const { key, checked } of flags) {
        const saves = await page.evaluate(() => window.settingsFixture.saves.length);
        await page.locator(`#engineSettingsDialog [data-flag="${key}"]`).setChecked(!checked);
        await page.waitForFunction(count => window.settingsFixture.saves.length > count, saves);
        assert.equal(await page.evaluate(key => window.settingsFixture.settings.e[key], key), !checked, key);
    }
    assert.equal(await page.locator('#ind-showFutureMoves').isDisabled(), true, 'colored squares have no room for future arrows');
    const edit = async (selector, value) => {
        const saves = await page.evaluate(() => window.settingsFixture.saves.length);
        await page.locator(selector).fill(value);
        await page.locator(selector).press('Tab');
        await page.waitForFunction(count => window.settingsFixture.saves.length > count, saves);
    };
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

test('piece filters keep both columns until the panel needs to stack them', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.engine-piece-filters').evaluate(filters => { filters.closest('details').open = true; });
    for(const { width, scale, columns } of [
        { width: 480, scale: 1, columns: 2 },
        { width: 435, scale: 1, columns: 2 },
        { width: 400, scale: 1, columns: 2 },
        { width: 320, scale: 1, columns: 1 },
        { width: 735, scale: 1.5, columns: 2 },
        { width: 400, scale: 1.5, columns: 1 }
    ]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(scale => document.documentElement.style.setProperty('--server-font-scale', scale), scale);
        const layout = await page.locator('.engine-piece-filters').evaluate(filters => {
            const [own, enemy] = [...filters.querySelectorAll('fieldset')].map(fieldset => fieldset.getBoundingClientRect());
            return {
                columns: Math.abs(own.top - enemy.top) < 1 ? 2 : 1,
                fits: filters.scrollWidth <= filters.clientWidth,
                controlsFit: [...filters.querySelectorAll('label')].every(label => {
                    const title = label.querySelector('.dynamic-setting-title-row').getBoundingClientRect();
                    const checkbox = label.querySelector('input').getBoundingClientRect();
                    return title.right <= checkbox.left && checkbox.right <= label.getBoundingClientRect().right + 1;
                })
            };
        });
        assert.deepEqual(layout, { columns, fits: true, controlsFit: true }, `${width}px at ${scale * 100}%`);
    }
    assert.deepEqual(errors, []);
});

test('piece filter checkboxes stay compact and align at the end of each column', async t => {
    const { page, errors } = await fixture(t);
    await page.evaluate(() => {
        document.querySelector('.engine-piece-filters').closest('details').open = true;
    });
    for(const width of [1000, 735, 480, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const layout = await page.locator('.engine-piece-filters').evaluate(filters => {
            const reference = document.querySelector('#engineSettingsUse').getBoundingClientRect();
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
        const headings = await page.locator('.engine-piece-filters').evaluate(filters => {
            const summary = filters.closest('details').querySelector('summary').getBoundingClientRect();
            return [...filters.querySelectorAll('fieldset')].map(fieldset => {
                const heading = fieldset.querySelector('legend').getBoundingClientRect();
                const input = fieldset.querySelector('input').getBoundingClientRect();
                return { sectionGap: heading.top - summary.bottom, inputGap: input.top - heading.bottom };
            });
        });
        assert.ok(headings.every(({ sectionGap, inputGap }) => sectionGap >= 20 && inputGap >= 0
            && inputGap <= 8 && inputGap < sectionGap), `Group headings should sit closer to their inputs at ${width}px: ${JSON.stringify(headings)}`);
    }
    assert.deepEqual(errors, []);
});

test('piece filter checkboxes highlight only when directly hovered', async t => {
    const { page, errors } = await fixture(t);
    await page.locator('.engine-piece-filters').evaluate(filters => { filters.closest('details').open = true; });
    await page.addStyleTag({ content: '.settings-panel input { transition: none !important; }' });
    const label = page.locator('.engine-piece-filters label').first();
    const text = label.locator('[data-i18n]');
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
        const historyLabel = await page.locator('label[for="engineSettingsHistory"]').textContent();
        assert.equal(historyLabel, await page.evaluate(() => window.serverI18n.text('sendMoveHistory')), language);
        if(language !== 'en') assert.notEqual(historyLabel, 'Send move history', language);
        const renderingLabels = await page.locator('label[data-i18n="renderOnExternalSite"]').allTextContents();
        const suggestionLabel = await page.locator('label[for="engineSettingsUse"]').textContent();
        assert.deepEqual(renderingLabels, [
            await page.evaluate(() => window.serverI18n.text('renderOnExternalSite')),
            await page.evaluate(() => window.serverI18n.text('renderOnExternalSite'))
        ], language);
        if(language === 'en') {
            assert.deepEqual(renderingLabels, ['Enable renderings', 'Enable renderings']);
            assert.equal(suggestionLabel, 'Display move suggestions');
        } else {
            assert.notEqual(renderingLabels[0], 'Enable renderings', language);
            assert.notEqual(suggestionLabel, 'Display move suggestions', language);
        }
        assert.notEqual(renderingLabels[0], web.configTranslations.renderOnExternalSite[0],
            `${language}: loading web translations must not restore the external-site wording`);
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
