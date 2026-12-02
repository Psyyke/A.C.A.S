import { app } from 'electron';
import { registerHooks, createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../../appServer/package.json', import.meta.url));
const fake = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
    if(context.parentURL?.includes('/appServer/backend/')) {
        if(specifier === './screenOverlay.js') return fake(`
            export const desktopBoardReader = { control(_client, options) {
                if(options.enabled) globalThis.testIndependenceStarts++;
            }, disconnect(){} };
            export const screenOverlayInput = { configureShortcuts(){}, disconnectShortcuts(){} };
            export const screenOverlays = { sweep(){}, touch(){}, disconnect(){}, receive(){} };
            export const setOverlayDither = () => {};`);
        if(specifier === './server.js') return fake(`
            export const startLocalWSS = () => { globalThis.testServiceStarts++; };
            export const stopLocalWSS = () => {}, sendEnginesList = () => {};
            export const getServerPort = () => 2800, setServerPort = () => true;
            export const sendUciLineToClient = () => {}, sendEngineDeathCertificateToClient = () => {};
            export const localAIHost = { stop: async () => {} }, localAISetup = {
                on(){}, configure: async () => {}, cancel(){}, fullStatus: () => ({state:'offline',setup:{}})
            };`);
    }
    return next(specifier, context);
} });

const mode = process.argv.find(arg => arg.startsWith('--terms-mode=')).slice('--terms-mode='.length);
const profile = process.argv.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
assert.equal(app.getPath('userData'), profile);
const Store = (await import(pathToFileURL(require.resolve('electron-store')))).default;
const store = new Store();
const independent = process.argv.includes('--independent');
if(independent) {
    store.set('independenceMode', true);
    store.set('independentHidden', true);
}
if(mode === 'failure') {
    const set = Store.prototype.set;
    Store.prototype.set = function(key, value) {
        if(key === 'termsAccepted') throw new Error('test storage failure');
        return set.call(this, key, value);
    };
}
globalThis.testServiceStarts = 0;
globalThis.testIndependenceStarts = 0;
const starts = () => independent ? globalThis.testIndependenceStarts : globalThis.testServiceStarts;
let window;
let show;
const shown = new Promise(resolve => { show = resolve; });
app.on('browser-window-created', (_event, win) => {
    window = win;
    win.show = show;
});
setTimeout(() => { console.error('Terms fixture timed out.'); app.exit(1); }, 15000).unref();

async function evaluate(code) {
    return window.webContents.executeJavaScript(code);
}
async function run() {
    await import('../../appServer/backend/main.js');
    await shown;
    const state = await evaluate(`({
        open: document.getElementById('server-terms').open,
        disabled: document.getElementById('server-terms-continue').disabled,
        checked: document.getElementById('server-terms-checkbox').checked,
        privacyLinks: document.querySelectorAll('#server-terms a[href*="privacy"]').length
    })`);
    if(mode === 'restart') {
        assert.equal(state.open, false);
        assert.equal(store.get('termsAccepted'), true);
        assert.equal(starts(), 1);
        console.log('Terms restart passed.');
        return app.exit(0);
    }
    assert.deepEqual(state, { open: true, disabled: true, checked: false, privacyLinks: 0 });
    assert.equal(store.has('termsAccepted'), false);
    assert.equal(starts(), 0);
    if(independent) assert.equal(await evaluate(`getComputedStyle(document.getElementById('independent-hidden-notice')).visibility`), 'hidden');

    const translated = await evaluate(`(async () => {
        const select = document.getElementById('server-terms-language');
        select.value = 'fi';
        select.dispatchEvent(new Event('change'));
        await serverI18n.ready;
        const web = await independentAPI.getTranslations('fi');
        return {
            title: document.getElementById('server-terms-title').textContent,
            expected: web.domTranslations['#tos-title'],
            agreement: document.getElementById('server-terms-link').textContent,
            expectedAgreement: web.domTranslations['.tos-link']
        };
    })()`);
    assert.equal(translated.title, translated.expected);
    assert.equal(translated.agreement, translated.expectedAgreement);

    if(mode === 'decline' || mode === 'close') {
        app.once('will-quit', () => {
            assert.equal(store.has('termsAccepted'), false);
            assert.equal(starts(), 0);
            console.log('Terms refusal passed.');
        });
        if(mode === 'close') window.close();
        else await evaluate(`document.getElementById('server-terms-decline').click()`);
        return;
    }
    await evaluate(`document.getElementById('server-terms-checkbox').click()`);
    assert.equal(await evaluate(`document.getElementById('server-terms-continue').disabled`), false);
    await evaluate(`document.getElementById('server-terms-checkbox').click()`);
    assert.equal(await evaluate(`document.getElementById('server-terms-continue').disabled`), true);
    assert.equal(store.has('termsAccepted'), false);
    await evaluate(`document.getElementById('server-terms-checkbox').click()`);
    await evaluate(`document.getElementById('server-terms-continue').click()`);
    await evaluate(`new Promise((resolve, reject) => {
        const deadline = Date.now() + 5000;
        const check = () => {
            if(!document.getElementById('server-terms').open || !document.getElementById('server-terms-error').hidden) return resolve();
            if(Date.now() > deadline) return reject(new Error('Terms response timed out'));
            setTimeout(check, 10);
        };
        check();
    })`);
    if(mode === 'failure') {
        assert.equal(await evaluate(`document.getElementById('server-terms').open`), true);
        assert.equal(await evaluate(`document.getElementById('server-terms-continue').disabled`), false);
        assert.ok(await evaluate(`document.getElementById('server-terms-error').textContent.length > 0`));
        assert.equal(store.has('termsAccepted'), false);
        assert.equal(starts(), 0);
        console.log('Terms storage failure passed.');
    } else {
        assert.equal(await evaluate(`document.getElementById('server-terms').open`), false);
        assert.equal(store.get('termsAccepted'), true);
        assert.equal(starts(), 1);
        console.log('Terms acceptance passed.');
    }
    app.exit(0);
}
run().catch(error => { console.error(error); app.exit(1); });
