import { app, BrowserWindow, dialog, screen } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

app.setPath('userData', process.argv[2]);
const mouseIgnored = new WeakMap();
const originalIgnoreMouseEvents = BrowserWindow.prototype.setIgnoreMouseEvents;
BrowserWindow.prototype.setIgnoreMouseEvents = function(ignore, ...args) {
    mouseIgnored.set(this, ignore);
    return originalIgnoreMouseEvents.call(this, ignore, ...args);
};
const waitUntil = async (predicate, label, timeout = 10000) => {
    const deadline = Date.now() + timeout;
    while(Date.now() < deadline) {
        if(await predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out: ${label}`);
};
try {
    const probe = http.createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const { default: Store } = await import(pathToFileURL(path.resolve('appServer', 'node_modules', 'electron-store', 'index.js')));
    const store = new Store();
    store.set('serverPort', port);
    if(process.env.ACAS_SCREEN_OVERLAY_GPU === '1') store.set('hardwareAcceleration', true);
    const main = await import(pathToFileURL(path.resolve('appServer', 'backend', 'main.js')));
    app.whenReady().then(async () => {
        await app.getGPUInfo('basic');
        assert.equal(app.isHardwareAccelerationEnabled(), process.env.ACAS_SCREEN_OVERLAY_GPU === '1',
            'Production startup must use the saved acceleration setting');
        const server = await import(pathToFileURL(path.resolve('appServer', 'backend', 'server.js')));
        await waitUntil(() => main.mainWindow && !main.mainWindow.webContents.isLoading(), 'main window load');
        const wss = server.startLocalWSS();
        await waitUntil(() => wss.httpServer.listening, 'WebSocket listener');
        main.mainWindow.hide();
        const { screenOverlays, desktopBoardReader } = await import(pathToFileURL(path.resolve('appServer', 'backend', 'screenOverlay.js')));
        const { WebSocket } = await import(pathToFileURL(path.resolve('appServer', 'node_modules', 'ws', 'wrapper.mjs')));
        const connect = async () => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://localhost' });
            ws.packets = [];
            ws.on('message', raw => ws.packets.push(JSON.parse(String(raw))));
            await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
            return ws;
        };
        let client = await connect();
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(client.packets.filter(packet => packet.type === 'screenOverlayStatus').length, 0,
            'Legacy connections must receive no unsolicited overlay status');
        client.send(JSON.stringify({ type: 'getEngines' }));
        await waitUntil(() => client.packets.some(packet => packet.type === 'enginesList'), 'legacy engine list');
        client.send(JSON.stringify({ type: 'screenOverlayCapabilities' }));
        await waitUntil(() => client.packets.some(packet => packet.type === 'screenOverlayStatus'), 'requested capability reply');
        assert.equal(client.packets.find(packet => packet.type === 'screenOverlayStatus').msg.supported, true);
        assert.equal(client.packets.find(packet => packet.type === 'screenOverlayStatus').msg.offsets, true);
        assert.equal(client.packets.find(packet => packet.type === 'screenOverlayStatus').msg.capture, true);
        const { realProducerSnapshot } = await import(pathToFileURL(path.resolve('tests', 'screen-overlay-fixture.mjs')));
        const frontend = realProducerSnapshot();
        const data = frontend.snapshot;
        const submit = () => client.send(JSON.stringify({ type: 'screenOverlay', msg: data }));
        const currentEntry = () => [...screenOverlays.clients.values()][0]?.get('smoke');
        submit();
        await waitUntil(() => currentEntry()?.ready, 'overlay renderer load');
        const entry = currentEntry();
        const win = entry.window;
        assert.equal(app.commandLine.hasSwitch('wm-window-animations-disabled'), true,
            'Production startup must disable Chromium native-window fade and scale transitions');
        await waitUntil(() => win.webContents.executeJavaScript("[...document.querySelectorAll('svg text')].some(node => node.textContent === '×')"),
            'UniversalBoardDrawer SVG');
        await waitUntil(() => win.isVisible(), 'fresh overlay paint');
        const result = await win.webContents.executeJavaScript(`({
            text: [...document.querySelectorAll('svg text')].some(node => node.textContent === '×'),
            drawer: typeof UniversalBoardDrawer,
            bridge: typeof window.screenOverlay?.onSnapshot
        })`);
        if(!result.text || result.drawer !== 'function' || result.bridge !== 'function'
            || win.isFocusable() || !win.isAlwaysOnTop() || !win.isVisible()) throw new Error(JSON.stringify(result));
        assert.equal(await win.webContents.executeJavaScript(
            `(async () => (await document.fonts.load('16px Rubik')).length > 0)()`), true);
        const image = await win.webContents.capturePage();
        assert.equal(image.toBitmap()[3], 0, 'Overlay background pixel must be transparent');
        assert.equal(mouseIgnored.get(win), true);
        data.visible = false;
        submit();
        await waitUntil(() => !win.isVisible(), 'hidden snapshot');
        await waitUntil(() => win.webContents.executeJavaScript("document.querySelectorAll('svg > *').length === 0"),
            'hidden arrows cleared before reuse');
        data.visible = true;
        submit();
        await waitUntil(() => win.isVisible(), 'visible snapshot');
        data.shapes = [
            { id: 901, type: 'arrow', positions: ['e2', 'e4'],
                config: { style: 'fill:#c86432;opacity:0.6;stroke:none;' }, display: '', animations: [] },
            { id: 902, type: 'rectangle', positions: 'a1',
                config: { style: 'fill:#c86432;opacity:0.6;stroke:none;' }, display: '', animations: [] }
        ];
        submit();
        await waitUntil(() => win.webContents.executeJavaScript(
            "document.querySelectorAll('svg > *').length === 2 && !!document.querySelector('svg polygon')"), 'color fixtures');
        const sampleColors = async () => {
            const centers = await win.webContents.executeJavaScript(`['polygon', 'rect'].map(tag => {
                const box = document.querySelector('svg ' + tag).getBoundingClientRect();
                return { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) };
            })`);
            const frame = await win.webContents.capturePage();
            const { width } = frame.getSize();
            const pixels = frame.toBitmap();
            for(const { x, y } of centers) {
                const offset = (y * width + x) * 4;
                const actual = [...pixels.subarray(offset, offset + 4)];
                const expected = [30, 60, 120, 153];
                assert.ok(actual.length === expected.length
                    && actual.every((value, i) => Math.abs(value - expected[i]) <= 2),
                    `Translucent drawings must retain premultiplied BGRA, got ${actual}`);
            }
            assert.equal(pixels[3], 0, 'Unused background must stay transparent');
        };
        await sampleColors();
        for(let i = 0; i < 4; i++) {
            submit();
            await sampleColors();
            data.visible = false;
            submit();
            await waitUntil(() => !win.isVisible(), 'color fixture hidden');
            data.visible = true;
            submit();
            await waitUntil(() => win.isVisible(), 'color fixture visible again');
            await sampleColors();
        }
        const colorShapes = data.shapes;
        data.shapes = Array.from({ length: 64 }, (_, i) => ({
            id: 1000 + i, type: 'rectangle',
            positions: `${String.fromCharCode(97 + i % 8)}${Math.floor(i / 8) + 1}`,
            config: { style: 'fill:#c86432;opacity:0.6;stroke:none;' }, display: '', animations: []
        }));
        for(let i = 0; i < 3; i++) {
            data.visible = false;
            submit();
            await waitUntil(() => !win.isVisible(), 'full-board drawings hidden');
            data.visible = true;
            submit();
            await waitUntil(() => win.isVisible(), 'full-board drawings freshly painted');
            const bounds = win.getBounds();
            for(let frame = 0; frame < 3; frame++) {
                const image = await win.webContents.capturePage();
                const { width, height } = image.getSize();
                const pixels = image.toBitmap();
                for(const x of [1, Math.floor(width / 2), width - 2])
                    for(const y of [1, Math.floor(height / 2), height - 2]) {
                        const offset = (y * width + x) * 4;
                        assert.ok([30, 60, 120, 153].every((value, channel) =>
                            Math.abs(pixels[offset + channel] - value) <= 2),
                        'Full-board colors must be fully painted without fading or uncovered edges');
                    }
                assert.deepEqual(win.getBounds(), bounds, 'Reappearing board colors must not resize the native window');
                assert.equal(await win.webContents.executeJavaScript('document.getAnimations().length'), 0);
            }
        }
        data.shapes = colorShapes;
        client.close();
        await waitUntil(() => win.isDestroyed() && screenOverlays.clients.size === 0, 'disconnect cleanup');
        client = await connect();
        let rejection;
        client.on('message', raw => {
            const packet = JSON.parse(String(raw));
            if(packet.type === 'screenOverlayStatus' && packet.msg.error) rejection = packet.msg.error;
        });
        submit();
        await waitUntil(() => currentEntry()?.ready, 'second overlay renderer');
        const rejectedWindow = currentEntry().window;
        client.send(JSON.stringify({ type: 'screenOverlay', msg: {
            ...data, shapes: [{ ...data.shapes[0], config: { ...data.shapes[0].config, futureConfig: true } }]
        } }));
        await waitUntil(() => rejection && rejectedWindow.isDestroyed(), 'explicit schema rejection and cleanup');
        assert.match(rejection, /Unsupported shape config field: futureConfig/);
        submit();
        await waitUntil(() => currentEntry()?.ready, 'replacement overlay renderer');
        const staleWindow = currentEntry().window;
        await waitUntil(() => staleWindow.isDestroyed() && screenOverlays.clients.size === 0, 'stale snapshot cleanup', 4000);
        client.close();
        client = await connect();
        const display = screen.getPrimaryDisplay();
        const origin = { x: display.workArea.x + 40, y: display.workArea.y + 40 };
        const boardWindow = new BrowserWindow({ ...origin, width: 600, height: 600, frame: false,
            show: false, webPreferences: { contextIsolation: true, sandbox: true } });
        await boardWindow.loadURL(`data:text/html,${encodeURIComponent(`<!doctype html>
            <style>body{margin:0;background:#292c30}canvas{position:absolute;left:48px;top:48px}</style>
            <canvas width="400" height="400"></canvas><script>
            const ctx = document.querySelector('canvas').getContext('2d');
            for(let r=0;r<8;r++) for(let c=0;c<8;c++) {
                ctx.fillStyle=(r+c)%2?'#b58863':'#f0d9b5';ctx.fillRect(c*50,r*50,50,50);
                if(r<2||r>5) {ctx.fillStyle=r<2?'#20252a':'#faf5f0';ctx.beginPath();
                    ctx.arc(c*50+25,r*50+25,10+c,0,Math.PI*2);ctx.fill();}
            }
            </script>`)}`);
        boardWindow.showInactive();
        boardWindow.setAlwaysOnTop(true);
        await new Promise(resolve => setTimeout(resolve, 300));
        const referenceImage = (await boardWindow.webContents.capturePage({ x: 48, y: 48, width: 400, height: 400 }))
            .resize({ width: 64, height: 64, quality: 'best' }).toBitmap();
        const reference = [];
        for(let i = 0; i < referenceImage.length; i += 4)
            reference.push(referenceImage[i + 2], referenceImage[i + 1], referenceImage[i]);
        const expected = { x: origin.x + 48, y: origin.y + 48, width: 400, height: 400 };
        for(const surface of ['browser', 'monitor']) {
            const factor = display.scaleFactor;
            const geometry = surface === 'browser'
                ? { innerWidth: 600, innerHeight: 600, rect: { left: 48, top: 48, width: 400, height: 400 } }
                : { innerWidth: Math.round(display.bounds.width * factor), innerHeight: Math.round(display.bounds.height * factor),
                    rect: { left: (expected.x - display.bounds.x) * factor,
                        top: (expected.y - display.bounds.y) * factor, width: 400 * factor, height: 400 * factor } };
            const capture = { ...data, instanceId: 'capture-smoke', positionId: `${surface}-position-1`,
                geometry: { browser: 'capture', reference, ...geometry } };
            const send = () => client.send(JSON.stringify({ type: 'screenOverlay', msg: capture }));
            send();
            const heartbeat = setInterval(send, 500);
            try {
                let entry;
                await waitUntil(() => {
                    entry = [...screenOverlays.clients.values()].map(entries => entries.get(capture.instanceId)).find(Boolean);
                    return entry?.ready && entry.window.isVisible();
                }, `${surface} capture matching`);
                const bounds = entry.window.getBounds();
                for(const key of ['x', 'y', 'width', 'height'])
                    assert.ok(Math.abs(bounds[key] - expected[key]) <= 2,
                        `${surface} native ${key}: ${bounds[key]} vs ${expected[key]}`);
                console.log(`${surface} capture native alignment: ${JSON.stringify(bounds)}`);
                send();
                await new Promise(resolve => setTimeout(resolve, 600));
                assert.equal(entry.window.isVisible(), true, 'Drawings must not break subsequent screen matching');
                if(process.platform === 'win32') {
                    const { uIOhook } = await import('../appServer/node_modules/uiohook-napi/dist/index.js');
                    await waitUntil(() => uIOhook.listenerCount('mousedown') > 0, 'native Screenshare mouse hook startup');
                    const emit = (event, x, y) => uIOhook.emit(event,
                        { ...screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) }), button: 1 });
                    const click = (x, y) => { emit('mousedown', x, y); emit('mouseup', x, y); };
                    click(bounds.x + 25, bounds.y + 25);
                    assert.equal(entry.window.isVisible(), true, 'selecting a piece keeps native hints');
                    click(bounds.x + 75, bounds.y + 25);
                    assert.equal(entry.window.isVisible(), false, 'two native mouse clicks clear immediately');
                    await new Promise(resolve => setTimeout(resolve, 600));
                    assert.equal(entry.window.isVisible(), false, 'native heartbeats cannot restore the cleared position');
                    capture.positionId = `${surface}-position-2`;
                    send();
                    await waitUntil(() => entry.window.isVisible(), 'new-position drawings after click clearing');
                    await waitUntil(() => uIOhook.listenerCount('mousedown') > 0, 'mouse hook restarts for the new position');
                    emit('mousedown', bounds.x + 25, bounds.y + 25);
                    emit('mouseup', bounds.x + 125, bounds.y + 125);
                    assert.equal(entry.window.isVisible(), false, 'native drag clears immediately on release');
                    assert.equal(uIOhook.listenerCount('mousedown'), 0, 'mouse listeners stop when drawings are cleared');
                    capture.positionId = `${surface}-position-3`;
                    send();
                    await waitUntil(() => entry.window.isVisible(), 'new-position drawings after drag clearing');
                }
                if(surface === 'browser') {
                    const gaps = [];
                    let previous = performance.now(), flickers = 0;
                    const tick = setInterval(() => {
                        const now = performance.now();
                        gaps.push(now - previous);
                        previous = now;
                        if(!entry.window.isVisible()) flickers++;
                    }, 8);
                    const burst = setInterval(send, 20);
                    try { await new Promise(resolve => setTimeout(resolve, 1500)); }
                    finally { clearInterval(tick); clearInterval(burst); }
                    gaps.sort((a, b) => a - b);
                    const p95 = gaps[Math.floor(gaps.length * 0.95)], max = gaps.at(-1);
                    assert.equal(flickers, 0, 'unchanged drawings stay visible through repeated native captures');
                    assert.ok(p95 < 34 && max < 100, `Main event loop stalled: p95 ${p95}ms, max ${max}ms`);
                    console.log(`capture UI responsiveness: p95 ${p95.toFixed(2)}ms, max ${max.toFixed(2)}ms`);
                    for(const [dx, dy] of [[7, 5], [167, 95], [0, 0]]) {
                        boardWindow.setPosition(origin.x + dx, origin.y + dy);
                        await waitUntil(() => {
                            const bounds = entry.window.getBounds();
                            return Math.abs(bounds.x - expected.x - dx) <= 2 && Math.abs(bounds.y - expected.y - dy) <= 2;
                        }, 'cropped tracking and full-frame recovery after board movement');
                    }
                }
            } finally { clearInterval(heartbeat); }
        }
        screenOverlays.close();
        const pieces = Object.fromEntries([...'KQRBNPkqrbnp'].map(piece => [piece,
            `data:image/svg+xml;base64,${readFileSync(path.resolve('assets', 'images', 'pieces', 'merida',
                `${piece === piece.toUpperCase() ? 'w' : 'b'}${piece.toUpperCase()}.svg`)).toString('base64')}`]));
        await boardWindow.webContents.executeJavaScript(`(async () => {
            const images = {};
            await Promise.all(Object.entries(${JSON.stringify(pieces)}).map(([piece, src]) => new Promise((resolve, reject) => {
                const image = new Image(); image.onload = resolve; image.onerror = reject; image.src = src; images[piece] = image;
            })));
            window.drawPosition = placement => {
                const ctx = document.querySelector('canvas').getContext('2d');
                placement.split('/').forEach((row, r) => {
                    for(let c = 0; c < 8; c++) {
                        ctx.fillStyle = (c + r) % 2 ? '#b58863' : '#f0d9b5';
                        ctx.fillRect(c * 50, r * 50, 50, 50);
                    }
                    let c = 0;
                    for(const piece of row) {
                        if(/\\d/.test(piece)) c += Number(piece);
                        else { ctx.drawImage(images[piece], c * 50, r * 50, 50, 50); c++; }
                    }
                });
            };
        })()`);
        const middle = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
        const reply = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR';
        await boardWindow.webContents.executeJavaScript(`window.drawPosition('${middle}')`);
        client.packets.length = 0;
        const showMessageBox = dialog.showMessageBox;
        let approvalRequests = 0;
        dialog.showMessageBox = async () => {
            approvalRequests++;
            return { response: 0 };
        };
        client.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: true } }));
        const nativeState = placement => client.packets.find(packet => packet.type === 'screenBoardEvent'
            && packet.msg.type === 'state' && packet.msg.state[5].split(' ')[0] === placement);
        await waitUntil(() => nativeState(middle), 'native desktop reader mid-game recognition').catch(error => {
            console.error(JSON.stringify({ approvalRequests, packets: client.packets.filter(packet =>
                packet.type === 'screenBoardStatus' || packet.type === 'screenBoardEvent') }));
            throw error;
        });
        dialog.showMessageBox = showMessageBox;
        assert.equal(approvalRequests, 0, 'native chess reading must not prompt for local confirmation');
        const nativeGeometry = client.packets.find(packet => packet.type === 'screenBoardEvent'
            && packet.msg.type === 'geometry').msg.geometry;
        assert.ok(nativeGeometry.readerId);
        assert.deepEqual(Object.keys(nativeGeometry).sort(), ['browser', 'innerHeight', 'innerWidth', 'readerId', 'rect']);
        client.send(JSON.stringify({ type: 'screenOverlay', msg: { ...data, instanceId: 'native-reader-smoke',
            positionId: nativeState(middle).msg.state[5], geometry: nativeGeometry,
            shapes: [{ id: 1, type: 'rectangle', positions: 'e4', config: { style: 'fill:gold;' }, display: '', animations: [] }] } }));
        let nativeEntry;
        await waitUntil(() => {
            nativeEntry = [...screenOverlays.clients.values()].map(entries => entries.get('native-reader-smoke')).find(Boolean);
            return nativeEntry?.window.isVisible();
        }, 'native reader drawings without a second desktop match');
        for(const key of ['x', 'y', 'width', 'height'])
            assert.ok(Math.abs(nativeEntry.window.getBounds()[key] - expected[key]) <= 2, `native reader ${key}`);
        await boardWindow.webContents.executeJavaScript(`window.drawPosition('${reply}')`);
        await waitUntil(() => nativeState(reply), 'native desktop reader follows a move beneath drawings');
        client.packets.length = 0;
        client.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: true, exclusion: {
            browser: 'chromium', screenX: origin.x, screenY: origin.y,
            outerWidth: 600, outerHeight: 600, innerWidth: 600, innerHeight: 600, dpr: display.scaleFactor,
            rect: { left: 0, top: 0, width: 600, height: 600 }
        } } }));
        await waitUntil(() => client.packets.some(packet => packet.type === 'screenBoardEvent' && packet.msg.type === 'lost'),
            'native reading excludes a visible GUI viewport instead of reading its own board');
        assert.ok(desktopBoardReader.run, 'GUI exclusions update without restarting display capture');
        client.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: false } }));
        await waitUntil(() => !desktopBoardReader.run, 'native reader disable stops capture');
        console.log('native desktop reader recognized a mid-game board and its next move without a browser picker');
        screenOverlays.close();
        boardWindow.hide();
        const capture = { ...data, instanceId: 'capture-smoke', geometry: {
            browser: 'capture', reference, innerWidth: 600, innerHeight: 600,
            rect: { left: 48, top: 48, width: 400, height: 400 }
        } };
        client.send(JSON.stringify({ type: 'screenOverlay', msg: capture }));
        await waitUntil(() => ![...screenOverlays.clients.values()].some(entries => entries.get('capture-smoke')?.window.isVisible()),
            'hidden capture stops drawing');
        boardWindow.destroy();
        client.close();
        await waitUntil(() => !BrowserWindow.getAllWindows().some(window =>
            !window.isDestroyed() && window.webContents.getURL().endsWith('/captureBoard.html')), 'idle capture stream release', 3000);
        server.stopLocalWSS();
        frontend.clear();
        frontend.drawer.terminate();
        console.log('electron overlay smoke passed: production composition, translucent colors, WebSocket, transparent/click-through configuration, SVG, hide, disconnect, stale cleanup');
        app.quit();
    }).catch(error => {
        console.error(error);
        app.exit(1);
    });
} catch(error) {
    console.error(error);
    app.exit(1);
}
