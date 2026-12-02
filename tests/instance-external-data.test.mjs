import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

test('external instance metadata remains text and selectors handle special characters', async () => {
    const setup = readFileSync(new URL('../app/assets/js/instance/setupEnvironment.js', import.meta.url), 'utf8');
    const start = setup.indexOf('        const escapedInstanceID =');
    const endMarker = '        acasInstanceElem.style.width = instanceWidth;';
    const end = setup.indexOf(endMarker, start) + endMarker.length;
    assert.ok(start >= 0 && end > start);
    const instances = readFileSync(new URL('../app/assets/js/gui/instances.js', import.meta.url), 'utf8');
    const first = instances.indexOf('export function addInstanceToSettingsDropdown(');
    const last = instances.indexOf('\nexport function removeInstanceFromSettingsDropdown', first);
    assert.ok(first >= 0 && last > first);
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.setContent('<div id="instances"></div><div id="dropdown"></div>');
        const result = await page.evaluate(({ setupSource, dropdownSource }) => {
            const id = 'x"]</style><img src=x onerror="window.injected=true">';
            const run = new Function('TRANS_OBJ', 'GET_PIECE_STYLE_DIMENSIONS', 'GET_BACKGROUND_STYLE_DIMENSION',
                'localStorage', 'INSTANCE_SIZE_KEY', 'BOARD_SIZE_MODIFIER_KEY', 'IS_INSTANCE_SETTING_BTN_DISABLED',
                'isConcealAssistanceActive', 'fen', 'boardDimensions',
                `${setupSource}\nreturn acasInstanceElem;`);
            const element = run.call({ instanceID: id }, {}, () => ({ width: 12.5, height: 12.5 }),
                () => 100, { getItem: () => '1' }, 'size', 'modifier', false, false, 'fen', { width: 8, height: 8 });
            document.querySelector('#instances').append(element);
            const dropdown = document.querySelector('#dropdown');
            const add = new Function('settingsInstanceDropdownContentElem',
                `${dropdownSource.replace('export ', '')}\nreturn addInstanceToSettingsDropdown;`)(dropdown);
            add(id, '<img src=x>', '<svg onload=alert(1)>', element);
            const title = dropdown.querySelector('.dropdown-item-title');
            const subtitle = dropdown.querySelector('.dropdown-item-subtitle');
            return {
                id,
                selected: document.querySelector(`.acas-instance[data-instance-id="${CSS.escape(id)}"]`) === element,
                styleText: element.querySelector('style').textContent,
                styleRules: element.querySelector('style').sheet.cssRules.length,
                title: title.textContent,
                subtitle: subtitle.textContent,
                injectedElements: document.querySelectorAll('img, svg').length,
                injected: window.injected === true
            };
        }, { setupSource: setup.slice(start, end), dropdownSource: instances.slice(first, last) });
        assert.equal(result.selected, true);
        assert.ok(result.styleText.includes('cg-board'));
        assert.equal(result.styleRules, 3);
        assert.equal(result.title, '<svg onload=alert(1)> (<img src=x>)');
        assert.equal(result.subtitle, result.id);
        assert.equal(result.injectedElements, 0);
        assert.equal(result.injected, false);
    } finally { await browser.close(); }
});

test('pressing instance header buttons leaves the instance and board layout unchanged', async () => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route('**/button-layout', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
            <link rel="stylesheet" href="/assets/css/custom-inputs.css">
            <link rel="stylesheet" href="/app/gui.css">
            <div class="acas-instance" style="width:300px">
                <div class="instance-header">
                    <div class="instance-basic-info">
                        <div class="instance-variant">Chess</div><div class="instance-domain">example.test</div>
                        <div class="instance-buttons">
                            <div class="instance-fen-btn acas-fancy-button">Show FEN</div>
                            <div class="instance-pgn-btn acas-fancy-button">Show PGN</div>
                        </div>
                    </div>
                    <div class="instance-misc">
                        <div class="instance-settings-btn acas-fancy-button">Settings</div>
                    </div>
                </div>
                <div class="chessboard-components" style="height:300px"></div>
            </div>` }));
        await page.goto(`${url}/button-layout`);
        await page.evaluate(() => document.fonts.ready);
        const layout = () => page.locator('.acas-instance, .instance-header, .instance-buttons, .chessboard-components')
            .evaluateAll(elements => elements.map(element => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return { x, y, width, height };
            }));
        // Browser zoom snaps borders to device pixels but not margins, so 110% caught the old press.
        for(const [width, zoom] of [[1200, 1], [1200, 1.1], [1200, 1.25], [375, 1], [320, 1]]) {
            await page.setViewportSize({ width, height: 800 });
            await page.evaluate(value => { document.documentElement.style.zoom = value; }, String(zoom));
            await page.locator('.acas-instance').evaluate(element =>
                Promise.all(element.getAnimations().map(animation => animation.finished)));
            const selectors = ['.instance-fen-btn', '.instance-pgn-btn'];
            assert.equal(await page.locator('.instance-settings-btn').isVisible(), width > 700);
            if(width > 700) selectors.push('.instance-settings-btn');
            for(const selector of selectors) {
                const button = page.locator(selector);
                await button.hover();
                const before = await layout();
                await page.mouse.down();
                assert.equal(await button.evaluate(element => element.matches(':active')), true);
                assert.deepEqual(await layout(), before, `${width}px ${selector} pressed layout`);
                await page.mouse.move(0, 0);
                await page.mouse.up();
                assert.deepEqual(await layout(), before, `${width}px ${selector} released layout`);
            }
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
