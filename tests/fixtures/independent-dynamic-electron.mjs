import assert from 'node:assert/strict';
import { app, BrowserWindow } from 'electron';
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeEngineSettings, dynamicSettingDefinitions } from '../../appServer/backend/independentSettings.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const profile = process.env.ACAS_DYNAMIC_TEST_PROFILE;
app.setPath('userData', profile);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
try {
    const ui = new URL('../../appServer/ui/', import.meta.url);
    const markup = (await readFile(new URL('index.html', ui), 'utf8'))
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        .replace('<head>', `<head><base href="${ui.href}">`);
    const frame = path.join(profile, 'frame.html');
    await writeFile(frame, markup);
    const shared = ['app/assets/js/dynamicSettingsCore.js', 'app/assets/css/dynamicSettings.css',
        'assets/css/dynamic-setting-shortcuts.css', 'app/assets/js/misc/featureTranslations.js',
        'app/assets/js/misc/moveNotation.js', 'app/assets/js/misc/variantSpeech.js',
        'app/assets/js/misc/variantPosition.js', 'app/assets/engines/libraries/chessjs/chess.js',
        ...['dynamicSettingsEditor', 'dynamicSettingsTemplate', 'dynamicGraph', 'dynamicSettingShortcuts',
            'dynamicSettingDefinitions', 'dynamicSettingActions'].map(name => `app/assets/js/gui/${name}.js`)];
    for(const packaged of [false, true]) {
        const resources = path.join(profile, 'resources');
        if(packaged) {
            for(const relative of shared) {
                const target = path.join(resources, 'acas', ...relative.split('/'));
                await mkdir(path.dirname(target), { recursive: true });
                await cp(path.join(root, ...relative.split('/')), target);
            }
            await mkdir(path.join(resources, 'userscript-components'), { recursive: true });
            await cp(new URL('../../userscript-components/DynamicSettings.js', import.meta.url),
                path.join(resources, 'userscript-components', 'DynamicSettings.js'));
        }
        const assets = {
            root: pathToFileURL((packaged ? path.join(resources, 'acas') : root) + path.sep).href,
            core: packaged ? pathToFileURL(path.join(resources, 'userscript-components', 'DynamicSettings.js')).href
                : new URL('../../userscript-components/DynamicSettings.js', import.meta.url).href
        };
        const win = new BrowserWindow({ show: false, width: 1100, height: 800,
            webPreferences: { sandbox: true, contextIsolation: true } });
        await win.loadFile(frame);
        const result = await win.webContents.executeJavaScript(`(async () => {
            const settings = ${JSON.stringify(normalizeEngineSettings({}))};
            const definitions = ${JSON.stringify(dynamicSettingDefinitions)};
            const curves = {}, errors = [];
            window.serverI18n = { ready: Promise.resolve(), getSharedCatalog: () => ({}),
                text: (_key, { button }) => 'Select a setting, then choose "' + button + '".' };
            window.AcasPrompt = { confirm: async () => true };
            const api = {
                getDynamicAssets: async () => (${JSON.stringify(assets)}),
                getSettings: async () => settings,
                getDynamicState: async () => ({ curves, context: { pieceCount: 32 }, definitions }),
                onDynamicContext() {}
            };
            const module = await import(${JSON.stringify(new URL('js/dynamicSettings.js', ui).href)});
            const editor = await module.createIndependentDynamicSettings({
                api, toast: { error: message => errors.push(message), warning: message => errors.push(message) },
                saveCurve: async (_id, key, curve) => { curves[key] = structuredClone(curve); },
                getEngines: () => [{ engineId: 'fixture', name: 'Test engine' }]
            });
            const parent = document.getElementById('engineSettingsDialog');
            parent.showModal();
            document.getElementById('engineSettingsDepth').value = '10';
            await editor.setEngine('fixture', 'Test engine', [], {});
            document.querySelector('.dynamic-setting-shortcut[data-key="depth"]').click();
            const dialog = document.getElementById('dynamic-settings-floaty');
            const until = async check => {
                const deadline = Date.now() + 5000;
                while(!check()) {
                    if(Date.now() > deadline) throw new Error('Native graph did not become ready');
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
            };
            await until(() => dialog.open);
            document.getElementById('dynamic-add-line').click();
            await until(() => curves.depth?.points.length === 2);
            const width = document.getElementById('dynamic-settings-graph').getBoundingClientRect().width;
            const rect = dialog.getBoundingClientRect();
            const fillsWindow = rect.x === 0 && rect.y === 0 && rect.width === innerWidth && rect.height === innerHeight;
            const frameRemoved = getComputedStyle(dialog).borderTopWidth === '0px'
                && getComputedStyle(dialog.querySelector('.dynamic-graph-panel')).borderRadius === '0px';
            const notation = await import(new URL('app/assets/js/misc/moveNotation.js', (${JSON.stringify(assets)}).root).href);
            const spoken = notation.formatMoveNotation({
                fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
                player: ['g1', 'f3'], playerUci: 'g1f3'
            }, true, true);
            await editor.close();
            return { width, fillsWindow, frameRemoved, errors, savedDefault: document.getElementById('engineSettingsDepth').value,
                curve: curves.depth, closed: !dialog.open, sandboxed: typeof require === 'undefined',
                spoken, speechAvailable: typeof window.speechSynthesis?.speak === 'function' };
        })()`);
        assert.deepEqual(result.errors, []);
        assert.ok(result.sandboxed && result.closed && result.width > 500);
        assert.ok(result.fillsWindow && result.frameRemoved);
        assert.equal(result.savedDefault, '10');
        assert.equal(result.curve.enabled, true);
        assert.equal(result.spoken, 'Knight to F 3');
        assert.equal(result.speechAvailable, true);
        win.destroy();
    }
    console.log('INDEPENDENT_DYNAMIC_ELECTRON_OK development and packaged assets');
    app.exit(0);
} catch(error) {
    console.error(error);
    app.exit(1);
}
});
