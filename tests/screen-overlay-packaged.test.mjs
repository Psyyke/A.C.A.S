import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { realProducerSnapshot } from './screen-overlay-fixture.mjs';

test('unpacked packaged binary loads shared drawer and clears WebSocket overlays', async t => {
    const directory = process.env.ACAS_SCREEN_OVERLAY_PACKAGED_DIR;
    if(!directory || process.platform !== 'win32') return t.skip('Set ACAS_SCREEN_OVERLAY_PACKAGED_DIR on Windows');
    const exe = path.resolve(directory, 'ACAS.exe');
    assert.ok(existsSync(exe));
    assert.deepEqual(readFileSync(path.resolve(directory, 'resources', 'userscript-components', 'UniversalBoardDrawer.js')),
        readFileSync(path.resolve('userscript-components', 'UniversalBoardDrawer.js')));
    for(const file of ['vision.js', 'reader.js', 'classifier.js', 'pixels.js', 'game.js', 'wideMoves.js', 'model\\model.json', 'model\\model.bin'])
        assert.deepEqual(readFileSync(path.resolve(directory, 'resources', 'screen-board', 'js', 'screenBoard', file)),
            readFileSync(path.resolve('app', 'assets', 'js', 'screenBoard', file)));
    assert.deepEqual(readFileSync(path.resolve(directory, 'resources', 'screen-board', 'engines', 'libraries', 'chessjs', 'chess.js')),
        readFileSync(path.resolve('app', 'assets', 'engines', 'libraries', 'chessjs', 'chess.js')));
    const profile = path.resolve('tests', `screen-overlay-packaged-profile-${process.pid}`);
    assert.equal(existsSync(profile), false);
    const probe = createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const debugPort = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const isolatedServerPort = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    mkdirSync(profile);
    writeFileSync(path.join(profile, 'config.json'), JSON.stringify({ serverPort: isolatedServerPort }));
    const wait = async (predicate, label, timeout = 10000) => {
        const end = Date.now() + timeout;
        while(Date.now() < end) {
            try { const value = await predicate(); if(value) return value; } catch {}
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`Timed out: ${label}`);
    };
    const child = spawn(exe, [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`],
        { stdio: 'ignore' });
    let browser, client;
    const h = realProducerSnapshot();
    try {
        await wait(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 'packaged CDP');
        const { chromium } = await import('../app/assets/engines/lc0/node_modules/playwright/index.mjs');
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
        const main = await wait(() => browser.contexts()[0].pages().find(page => /\/ui\/index.html$/.test(page.url())), 'main renderer');
        const serverPort = await main.evaluate(() => window.serverAPI.getPort());
        assert.equal(serverPort, isolatedServerPort, 'Never connect the packaged smoke test to an existing server');
        const { WebSocket } = await import('../appServer/node_modules/ws/wrapper.mjs');
        client = new WebSocket(`ws://127.0.0.1:${serverPort}`, { origin: 'http://localhost' });
        const readerErrors = [];
        client.on('message', raw => {
            const packet = JSON.parse(String(raw));
            if(packet.type === 'screenOverlayStatus' && packet.msg.error) t.diagnostic(packet.msg.error);
            if(packet.type === 'screenBoardStatus' && packet.msg.error) readerErrors.push(packet.msg.error);
        });
        await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
        client.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: true } }));
        const capture = await wait(() => browser.contexts()[0].pages().find(page => /\/ui\/captureBoard.html$/.test(page.url())),
            'packaged desktop reader');
        await capture.evaluate(() => {
            window.readerRequests = 0;
            window.captureBoard.onRequest(request => { if(request.readerId) window.readerRequests++; });
        });
        await wait(async () => {
            assert.deepEqual(readerErrors, []);
            return await capture.evaluate(() => window.readerRequests >= 2);
        }, 'packaged model loading and repeated desktop recognition').catch(error => {
            t.diagnostic(JSON.stringify({ readerErrors }));
            throw error;
        });
        client.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: false } }));
        await wait(() => capture.isClosed(), 'packaged desktop capture release');
        client.send(JSON.stringify({ type: 'screenOverlay', msg: h.snapshot }));
        const overlay = await wait(() => browser.contexts()[0].pages().find(page => /\/ui\/screenOverlay.html$/.test(page.url())),
            'packaged overlay').catch(async error => {
                t.diagnostic(JSON.stringify(browser.contexts()[0].pages().map(page => page.url())));
                throw error;
            });
        await wait(() => overlay.locator('svg > *').count().then(count => count === h.snapshot.shapes.length), 'packaged SVG shapes');
        assert.equal(await overlay.evaluate(() => typeof UniversalBoardDrawer), 'function');
        assert.ok(await overlay.locator('svg text').allTextContents().then(texts => texts.includes('×')));
        client.close();
        await wait(() => overlay.isClosed(), 'packaged disconnect cleanup');
    } finally {
        client?.terminate();
        if(browser) await browser.close();
        if(child.exitCode === null) child.kill();
        await new Promise(resolve => {
            if(child.exitCode !== null) resolve();
            else child.once('exit', resolve);
        });
        h.clear();
        h.drawer.terminate();
        rmSync(profile, { recursive: true, force: true });
    }
});
