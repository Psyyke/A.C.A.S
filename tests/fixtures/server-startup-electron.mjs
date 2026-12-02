import { app, ipcMain } from 'electron';
import { registerHooks, createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Real main window and preload, but no desktop capture, engine process or listening server.
const require = createRequire(new URL('../../appServer/package.json', import.meta.url));
const fake = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
    if(context.parentURL?.includes('/appServer/backend/')) {
        if(specifier === './screenOverlay.js') return fake(`
            export const desktopBoardReader = { control(){}, disconnect(){} };
            export const screenOverlayInput = { configureShortcuts(){}, disconnectShortcuts(){} };
            export const screenOverlays = { sweep(){}, touch(){}, disconnect(){}, receive(){} };
            export const setOverlayDither = () => {};`);
        if(specifier === './server.js') return fake(`
            export const startLocalWSS = () => {}, stopLocalWSS = () => {}, sendEnginesList = () => {};
            export const getServerPort = () => 2800, setServerPort = () => true;
            export const sendUciLineToClient = () => {}, sendEngineDeathCertificateToClient = () => {};
            export const localAIHost = { stop: async () => {} }, localAISetup = {
                on(){}, configure: async () => {}, cancel(){}, fullStatus: () => ({state:'offline',setup:{}})
            };`);
    }
    return next(specifier, context);
} });

const hidden = !process.argv.includes('--drawings-visible');
const linked = process.argv.includes('--linked');
const profile = process.argv.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
assert.equal(app.getPath('userData'), profile, 'only the isolated profile may be modified');
const Store = (await import(pathToFileURL(require.resolve('electron-store')))).default;
const store = new Store();
store.set('termsAccepted', true);
store.set('independenceMode', !linked);
store.set('independentHidden', hidden);
store.set('chessEngines', [{ engineId: 'fixture', name: 'Startup fixture', path: process.execPath }]);

let releaseHidden, requestedHidden, finishLoad, ready, window;
const hiddenGate = new Promise(resolve => { releaseHidden = resolve; });
const hiddenRequested = new Promise(resolve => { requestedHidden = resolve; });
const loaded = new Promise(resolve => { finishLoad = resolve; });
const shown = new Promise(resolve => { ready = resolve; });
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, channel === (linked ? 'getIndependenceMode' : 'getIndependentHidden') ? async (...args) => {
    requestedHidden();
    await hiddenGate;
    return handler(...args);
} : handler);
let shows = 0;
let captures = 0;
const errors = [];
app.on('browser-window-created', (_event, win) => {
    assert.equal(window, undefined, 'this fixture opens only the app window');
    window = win;
    win.show = () => { shows++; ready(); };
    win.webContents.capturePage = async () => {
        captures++;
        throw new Error('UnknownVizError');
    };
    win.webContents.on('did-finish-load', finishLoad);
    win.webContents.on('console-message', event => { if(event.level === 'error') errors.push(event.message); });
});

setTimeout(() => { console.error('Server startup fixture timed out.'); app.exit(1); }, 15000).unref();
async function run() {
    await import('../../appServer/backend/main.js');
    await Promise.all([loaded, hiddenRequested]);
    assert.equal(shows, 0, 'loading the HTML must not expose the unconcealed UI');
    assert.equal(window.isVisible(), false);
    releaseHidden();
    await shown;
    assert.equal(shows, 1);
    assert.equal(captures, 0, 'startup must not depend on screenshot support');
    const state = await window.webContents.executeJavaScript(`(() => {
        const notice = document.getElementById('independent-hidden-notice');
        const style = getComputedStyle(notice);
        return { open: notice.matches(':popover-open'), text: notice.textContent.trim(),
            blur: style.backdropFilter, animations: notice.getAnimations().length,
            fonts: document.fonts.status, cards: document.querySelectorAll('.engine-card').length,
            versionTag: document.getElementById('acas-version-tag').textContent, title: document.title,
            expected: serverI18n.text('hideShortcutHint', {key:'Q'}) };
    })()`);
    const displayVersion = app.getVersion().split('.').slice(0, 2).join('.');
    assert.equal(state.versionTag, `v${displayVersion}`);
    assert.equal(state.title, `Advanced Chess Assistance Server v${app.getVersion()}`);
    assert.equal(window.getTitle(), state.title);
    assert.equal(state.open, hidden && !linked);
    assert.equal(state.text, hidden && !linked ? state.expected : '');
    assert.equal(state.blur, 'blur(4px)');
    assert.equal(state.animations, 0);
    assert.equal(state.fonts, 'loaded');
    assert.equal(state.cards, 1);
    const labels = await window.webContents.executeJavaScript(`(async () => {
        const english = await independentAPI.getTranslations('en');
        const finnish = await independentAPI.getTranslations('fi');
        const invalid = [];
        for(const id of ['../us', 'meta', 'zzzz']) {
            try { await independentAPI.getTranslations(id); }
            catch { invalid.push(id); }
        }
        return { english: english.configTranslations.renderSquarePlayer[0],
            finnish: finnish.configTranslations.renderSquarePlayer[0], invalid };
    })()`);
    assert.ok(labels.english.length > 0);
    assert.notEqual(labels.english, labels.finnish);
    assert.deepEqual(labels.invalid, ['../us', 'meta', 'zzzz']);
    assert.deepEqual(errors, []);
    assert.equal(window.isVisible(), false, 'the fixture never exposes a desktop window');
    if(process.argv.includes('--check-saved-size'))
        assert.deepEqual(window.getSize(), [480, 640], 'restore the size saved by the previous process');
    if(process.argv.includes('--save-window-size')) {
        window.setSize(520, 700);
        window.setSize(480, 640);
        window.close();
        assert.deepEqual(store.get('windowState'), { width: 480, height: 640, maximized: false });
    }
    console.log(`Startup ready before show, ${linked ? 'linked mode' : hidden ? 'drawings hidden' : 'drawings visible'}.`);
    app.exit(0);
}
run().catch(error => { console.error(error); app.exit(1); });
