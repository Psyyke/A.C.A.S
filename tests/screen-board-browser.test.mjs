import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';
import { buildUserscript } from './elo-tool/userscriptHarness.mjs';
import { readFileSync } from 'node:fs';
import { screenBoardStrings } from '../app/assets/js/screenBoard/translations.js';
import { DesktopBoardReader } from '../appServer/backend/desktopBoardReader.js';

const locale = code => JSON.parse(readFileSync(new URL(`../assets/i18n/${code}.json`, import.meta.url), 'utf8'));
const languages = locale('meta').availableLanguages;

for(const pull of [false, true]) test(`Screenshare ${pull ? 'pull' : 'stream fallback'} hunts paused frames aggressively and skips false boards`,
{ timeout: 45000 }, async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async pull => {
        const base = new URL('/app/assets/js/screenBoard/', location.href);
        const [meta, weights] = await Promise.all([
            fetch(new URL('model/model.json', base)).then(response => response.json()),
            fetch(new URL('model/model.bin', base)).then(response => response.arrayBuffer())
        ]);
        const wrapper = URL.createObjectURL(new Blob([`
            let now = 1000;
            performance.now = () => now;
            const timers = [];
            self.setInterval = callback => timers.push(callback);
            const getImageData = OffscreenCanvasRenderingContext2D.prototype.getImageData;
            OffscreenCanvasRenderingContext2D.prototype.getImageData = function(...args) {
                if(this.canvas.width >= 960)
                    postMessage({ type: 'sample', width: this.canvas.width, at: now });
                return getImageData.apply(this, args);
            };
            await import(${JSON.stringify(new URL('worker.js', base).href)});
            const receive = self.onmessage;
            self.onmessage = ({ data }) => {
                if(data.type === 'tick') {
                    now = data.now;
                    for(const callback of timers) callback();
                } else receive({ data });
                postMessage({ type: 'ack' });
            };
            postMessage({ type: 'loaded' });
        `], { type: 'text/javascript' }));
        const worker = new Worker(wrapper, { type: 'module' }), events = [];
        try {
            let acknowledge;
            const loaded = new Promise(resolve => {
                worker.onmessage = ({ data }) => {
                    events.push(data);
                    if(data.type === 'loaded') resolve();
                    if(data.type === 'ack') acknowledge();
                };
            });
            const send = (data, transfer = []) => new Promise(resolve => {
                acknowledge = resolve;
                worker.postMessage(data, transfer);
            });
            await loaded;
            await send({ type: 'init', meta, weights, pull }, [weights]);
            const canvas = new OffscreenCanvas(1920, 1080), ctx = canvas.getContext('2d');
            const blank = () => {
                ctx.fillStyle = '#2b2b2b';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            };
            blank();
            let now = 1000, timestamp = 7;
            const frame = async () => {
                const bitmap = new VideoFrame(canvas, { timestamp });
                await send({ type: 'frame', bitmap, streamRevision: 0 }, [bitmap]);
            };
            const tick = async at => {
                now = at;
                const count = events.length;
                await send({ type: 'tick', now });
                if(events.slice(count).some(event => event.type === 'pull')) await frame();
            };
            await tick(now);
            for(const at of [1149, 1150, 1299, 1300, 11000, 11150]) await tick(at);
            const blankSamples = events.filter(event => event.type === 'sample');
            const images = Object.fromEntries(await Promise.all([...'KQRBNPkqrbnp'].map(async ch => {
                const image = new Image();
                image.src = `/assets/images/pieces/staunty/${ch === ch.toUpperCase() ? 'w' : 'b'}${ch.toUpperCase()}.svg`;
                await image.decode();
                return [ch, image];
            })));
            const placement = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R';
            const { expandPlacement } = await import(new URL('game.js', base));
            const drawBoard = (left, size, squares) => {
                for(let i = 0; i < 64; i++) {
                    const x = left + i % 8 * size, y = 100 + Math.floor(i / 8) * size;
                    ctx.fillStyle = (i + Math.floor(i / 8)) % 2 ? '#b58863' : '#f0d9b5';
                    ctx.fillRect(x, y, size, size);
                    if(squares?.[i] && squares[i] !== '.') ctx.drawImage(images[squares[i]], x, y, size, size);
                }
            };
            drawBoard(1100, 64);
            drawBoard(360, 32, expandPlacement(placement, 8, 8));
            timestamp++;
            for(let i = 0; i < 50 && !events.some(event => event.type === 'state'); i++) await tick(now + 150);
            const states = events.filter(event => event.type === 'state').map(event => event.state[5].split(' ')[0]);
            const geometry = events.findLast(event => event.type === 'geometry')?.geometry;
            const confirmedSamples = events.filter(event => event.type === 'sample').length;
            for(let i = 0; i < 4; i++) await tick(now + 100);
            const trackingSamples = events.filter(event => event.type === 'sample').length - confirmedSamples;
            blank();
            timestamp++;
            await tick(now + 1600);
            const lossStart = events.length;
            for(let i = 0; i < 4; i++) await tick(now + 150);
            return { blankSamples, states, placement, geometry, trackingSamples,
                recovery: events.slice(lossStart).filter(event => event.type === 'sample'),
                errors: events.filter(event => event.type === 'error') };
        } finally {
            worker.terminate();
            URL.revokeObjectURL(wrapper);
        }
    }, pull);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.blankSamples, [
        { type: 'sample', width: 960, at: 1000 },
        { type: 'sample', width: 1440, at: 1150 },
        { type: 'sample', width: 1920, at: 1300 },
        { type: 'sample', width: 960, at: 11000 },
        { type: 'sample', width: 1440, at: 11150 }
    ], 'held timestamps still get each due 150ms scan, at every scale and beyond ten seconds');
    assert.deepEqual(result.states, [result.placement], 'an empty larger board cannot prevent confirming a paused middlegame');
    assert.ok(result.geometry?.rect.left < 400 && result.geometry.rect.width < 260);
    assert.equal(result.trackingSamples, 0, 'confirming a board stops the extra full-screen hunts');
    assert.ok(result.recovery.length >= 3, 'a lost confirmed board resumes aggressive hunting automatically');
    assert.ok(result.recovery.some(sample => sample.width === 1920), 'recovery also reaches the finest search scale');
});

test('cold middlegame acquisition retries queen-like extra kings without inventing pieces', async t => {
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage();
    await page.goto(url);
    const { results, disappearance } = await page.evaluate(async () => {
        const base = '/app/assets/js/screenBoard/';
        const [{ ScreenReader }, { SquareClassifier }, { createPixelReader }, { expandPlacement }] = await Promise.all([
            import(base + 'reader.js'), import(base + 'classifier.js'), import(base + 'pixels.js'), import(base + 'game.js')
        ]);
        const classifier = await SquareClassifier.load(base + 'model');
        const canvas = document.createElement('canvas');
        canvas.width = 1280; canvas.height = 720;
        const ctx = canvas.getContext('2d'), pixels = createPixelReader(), results = [];
        const images = Object.fromEntries(await Promise.all([...'KQRBNPkqrbnp'].map(async ch => {
            const image = new Image(), white = ch === ch.toUpperCase();
            image.src = `/assets/images/pieces/staunty/${white ? 'w' : 'b'}${ch.toUpperCase()}.svg`;
            await image.decode();
            return [ch, image];
        })));
        const middlegame = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R';
        const extraKing = '4k3/8/8/8/8/8/4K3/4K3';
        for(const size of [32, 64]) for(const { placement, flipped, expected, thorough = false } of [
            { placement: middlegame, flipped: false, expected: middlegame },
            { placement: extraKing, flipped: false, expected: null },
            { placement: extraKing, flipped: true, expected: null },
            ...(size === 32 ? [{ placement: middlegame, flipped: false, expected: middlegame, thorough: true }] : [])
        ]) {
            ctx.fillStyle = '#2b2b2b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
            if(thorough) for(let y = 0; y < 8; y++) for(let x = 0; x < 8; x++) {
                ctx.fillStyle = (x + y) % 2 ? '#b58863' : '#f0d9b5';
                ctx.fillRect(700 + x * 64, 100 + y * 64, 64, 64);
            }
            const squares = expandPlacement(placement, 8, 8);
            const display = flipped ? squares.slice().reverse() : squares;
            display.forEach((ch, i) => {
                const x = 360 + i % 8 * size, y = 100 + Math.floor(i / 8) * size;
                ctx.fillStyle = (i + Math.floor(i / 8)) % 2 ? '#b58863' : '#f0d9b5';
                ctx.fillRect(x, y, size, size);
                if(ch !== '.') ctx.drawImage(images[ch], x, y, size, size);
            });
            let now = 1000;
            const states = [];
            const reader = new ScreenReader(classifier, { now: () => now, thorough,
                emit: event => { if(event.type === 'state') states.push(event.state[5].split(' ')[0]); } });
            reader.frame(pixels.frame(canvas));
            const firstLock = reader.lock;
            if(thorough) for(let i = 0; i < 50 && !states.length; i++) {
                now += 150;
                reader.frame(pixels.frame(canvas));
                reader.idle();
            }
            else for(let i = 0; i < 5; i++) { now += 100; reader.idle(); }
            const labels = reader.game?.readObservation(reader.tracker.probs).display;
            results.push({ size, flipped, expected, states, thorough, firstLock,
                actual: reader.game?.position?.fen.split(' ')[0] ?? null, lock: reader.lock,
                mismatches: labels?.flatMap((ch, i) => ch !== display[i] ? [{ i, ch, want: display[i] }] : []) });
        }
        const { readDesktopBoards } = await import('/appServer/ui/desktopBoardRenderer.js');
        ctx.fillStyle = '#2b2b2b';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        expandPlacement(middlegame, 8, 8).forEach((ch, i) => {
            const x = 360 + i % 8 * 64, y = 100 + Math.floor(i / 8) * 64;
            ctx.fillStyle = (i + Math.floor(i / 8)) % 2 ? '#b58863' : '#f0d9b5';
            ctx.fillRect(x, y, 64, 64);
            if(ch !== '.') ctx.drawImage(images[ch], x, y, 64, 64);
        });
        let now = 1000;
        performance.now = () => now;
        Object.assign(canvas, { displayWidth: canvas.width, displayHeight: canvas.height, timestamp: 1 });
        const frames = [{ display: { id: 1, scaleFactor: 1,
            bounds: { x: 0, y: 0, width: canvas.width, height: canvas.height } }, frame: canvas }];
        const read = () => readDesktopBoards(frames, new URL(base, location.href).href, 'disappearance-test');
        let reading;
        for(let i = 0; i < 10; i++) {
            reading = await read();
            if(reading.locked) break;
            now += 50;
        }
        const confirmed = reading.locked;
        ctx.fillStyle = '#2b2b2b';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        canvas.timestamp++;
        now += 16;
        const moving = await read();
        now += 250;
        const gone = await read();
        return { results, disappearance: { confirmed, moving: moving.events, gone: gone.events, hunting: gone.hunting } };
    });
    assert.deepEqual(results.filter(result => result.actual !== result.expected || result.states.some(state => state !== result.expected)), []);
    const recovery = results.find(result => result.thorough);
    assert.ok(recovery.firstLock?.x > 690 && recovery.lock?.x < 400,
        'forced recovery skips a larger empty checkerboard and confirms the real paused middlegame');
    assert.ok(disappearance.confirmed);
    assert.deepEqual(disappearance.moving, [{ type: 'lost', unconfirmed: true }]);
    assert.deepEqual(disappearance.gone, [{ type: 'lost' }],
        'a real board disappearing from the pixels becomes a hard loss within 250ms, not a two-second stale wait');
    assert.equal(disappearance.hunting, true);
});

async function replyInOneMs(page, placement, bestmove) {
    await page.waitForFunction(() => {
        const profile = window.AcasInstances[0]?.instance.pV.default;
        return profile?.engineSettingsReady && !profile.pendingCalculations.some(calc => !calc.finished);
    });
    await page.evaluate(([target, move]) => {
        const instance = window.AcasInstances[0].instance, send = instance.sendMsgToEngine;
        instance.sendMsgToEngine = function(cmd, profile, ...args) {
            if(cmd.startsWith('go ') && this.currentFen.startsWith(target + ' ')) {
                this.sendMsgToEngine = send;
                window.testGo = performance.now();
                const calculation = this.pV[profile].pendingCalculations.find(calc => !calc.finished);
                void this.engineMessageProcessor('info depth 1 multipv 1 score cp 10 pv e4e3', profile);
                window.queuedBackwardPawn = [...(calculation.eloeyeMoves?.values() || [])]
                    .some(candidate => candidate.playerUci === 'e4e3');
                void this.engineMessageProcessor(`info depth 2 score cp 10 pv ${move} e5e6 c4b3`, profile);
                setTimeout(() => this.engineMessageProcessor('bestmove ' + move, profile), 1);
                return true;
            }
            return send.call(this, cmd, profile, ...args);
        };
    }, [placement, bestmove]);
}

test('every supported Screenshare locale has complete strings and preserves placeholders', () => {
    const placeholders = text => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
    assert.deepEqual(locale('us').translations.screenBoard, screenBoardStrings);
    for(const [code] of languages) {
        const language = locale(code);
        const translations = language.translations.screenBoard;
        assert.ok(language.configTranslations.ghostScreenCapture.every(text => typeof text === 'string' && text.trim()),
            `${code}: desktop reader setting`);
        assert.deepEqual(Object.keys(translations).sort(), Object.keys(screenBoardStrings).sort(), code);
        for(const [key, source] of Object.entries(screenBoardStrings)) {
            assert.ok(typeof translations[key] === 'string' && translations[key].trim(), `${code}: ${key}`);
            assert.deepEqual(placeholders(translations[key]), placeholders(source), `${code}: ${key}`);
        }
    }
});

test('Ghost server reading opens and closes an instance without asking the browser to capture', { timeout: 45000 }, async () => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const controls = [], overlays = [], errors = [];
    let serverSocket, suggestionAt;
    const next = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    try {
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(message => {
            serverSocket = socket;
            const packet = JSON.parse(message);
            if(packet.type === 'screenOverlayCapabilities') socket.send(JSON.stringify({
                type: 'screenOverlayStatus', msg: { supported: true, offsets: true, capture: true, desktopCapture: true }
            }));
            if(packet.type === 'screenOverlay') {
                overlays.push(packet.msg);
                if(packet.msg.positionId === next && packet.msg.visible && packet.msg.shapes.some(shape => !shape.persist))
                    suggestionAt ??= performance.now();
            }
            if(packet.type === 'screenBoardControl') {
                controls.push(packet.msg.enabled);
                socket.send(JSON.stringify({ type: 'screenBoardStatus', msg: { active: packet.msg.enabled, locked: packet.msg.enabled } }));
                if(packet.msg.enabled) {
                    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
                    socket.send(JSON.stringify({ type: 'screenBoardEvent', msg: {
                        type: 'state', event: 'new', cols: 8, rows: 8,
                        state: [1, 1, 'w', 'w', 'w', fen, [[fen, null, null, null, null]]]
                    } }));
                    const geometry = { browser: 'capture', readerId: 'native-test', innerWidth: 1920, innerHeight: 1080,
                        rect: { left: 100, top: 100, width: 512, height: 512 } };
                    socket.send(JSON.stringify({ type: 'screenBoardEvent', msg: { type: 'geometry', geometry } }));
                }
            }
        }));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(!localStorage.getItem('gm:isTosAccepted')) {
                localStorage.setItem('gm:isTosAccepted', 'true');
                localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                    isUserscriptGhost: true, ghostScreenOverlay: true, ghostScreenCapture: false,
                    chessEngineProfile: 'default', profiles: { default: {
                        engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100,
                        alwaysMyTurn: true, onlyCalculateOwnTurn: false,
                        displayMovesOnExternalSite: true, showOpponentMoveGuess: true, showOpponentMoveGuessConstantly: true
                    } }
                } }));
            }
            window.browserCaptureCalls = 0;
            navigator.mediaDevices.getDisplayMedia = () => {
                window.browserCaptureCalls++;
                throw new Error('The server reader must not use browser capture');
            };
        });
        const page = await context.newPage();
        await page.addInitScript(await buildUserscript());
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('http://localhost/A.C.A.S/app/');
        const input = page.locator('input[data-key="ghostScreenCapture"]');
        await page.waitForFunction(() => window.wsConnectionOpen);
        assert.equal(await input.isChecked(), false);
        assert.deepEqual(controls, []);
        await input.evaluate(element => element.click());
        await page.waitForFunction(() => window.AcasInstances?.some(entry =>
            entry.domain === 'Screenshare' && entry.instance?.boardState?.fen?.includes('4P3')));
        await page.waitForFunction(() => document.querySelector('#ghost-screen-reader-status').textContent.includes('reading'));
        const deadline = Date.now() + 10000;
        while(!overlays.some(snapshot => snapshot.visible && snapshot.geometry.readerId === 'native-test') && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 50));
        assert.ok(overlays.some(snapshot => snapshot.visible && snapshot.geometry.readerId === 'native-test'),
            JSON.stringify({ errors, overlays: overlays.map(snapshot => ({ visible: snapshot.visible, shapes: snapshot.shapes.length })),
                sessions: await page.evaluate(() => window.AcasInstances.map(({ instance }) => ({
                    geometry: Boolean(instance.CommLink.session?.overlay.geometry),
                    groups: instance.CommLink.session?.overlay.groups.size,
                    concealed: instance.CommLink.session?.overlay.concealed,
                    fen: instance.boardState?.fen
                }))) }));
        assert.equal(await page.evaluate(() => window.browserCaptureCalls), 0);
        assert.ok(overlays.filter(snapshot => snapshot.geometry.readerId === 'native-test')
            .every(snapshot => !Object.hasOwn(snapshot.geometry, 'reference')));
        await replyInOneMs(page, next.split(' ')[0], 'f1c4');
        const old = await page.evaluate(() => {
            const s = window.AcasInstances[0].instance.CommLink.session;
            return { state: s.state, geometry: s.overlay.geometry };
        });
        const event = msg => serverSocket.send(JSON.stringify({ type: 'screenBoardEvent', msg }));
        event({ type: 'lost', unconfirmed: true });
        event({ type: 'geometry', geometry: old.geometry });
        await page.waitForFunction(() => window.AcasInstances[0].instance.CommLink.session.awaitingState);
        assert.equal(await page.evaluate(() => {
            const s = window.AcasInstances[0].instance.CommLink.session;
            s.overlay.publish();
            return s.overlay.geometry;
        }), null, 'late visuals and geometry cannot reopen the board while it is moving');
        event({ type: 'state', event: 'resume', cols: 8, rows: 8, state: old.state });
        event({ type: 'geometry', geometry: old.geometry });
        await page.waitForFunction(() => !!window.AcasInstances[0].instance.CommLink.session.overlay.geometry);
        event({ type: 'lost', unconfirmed: true });
        const sentAt = performance.now();
        serverSocket.send(JSON.stringify({ type: 'screenBoardEvent', msg: {
            type: 'state', event: 'move', cols: 8, rows: 8,
            state: [1, 2, 'w', 'w', 'w', next, [[next, null, null, null, null]]]
        } }));
        event({ type: 'geometry', geometry: old.geometry });
        while(!suggestionAt && performance.now() - sentAt < 5000) await new Promise(resolve => setTimeout(resolve, 10));
        assert.ok(suggestionAt, 'a new native position gets a matching GUI suggestion');
        assert.equal(await page.evaluate(() => window.queuedBackwardPawn), false);
        for(const packet of overlays.filter(packet => packet.positionId === next && packet.visible))
            for(const shape of packet.shapes.filter(shape => !shape.persist))
                assert.deepEqual(shape.positions, ['f1', 'c4'], 'neither the backwards reply nor its continuation may flash');
        console.log(`native state through GUI to overlay socket (1ms engine): ${(suggestionAt - sentAt).toFixed(1)} ms`);
        const books = await page.evaluate(async () => {
            const instance = window.AcasInstances[0].instance, fen = instance.currentFen;
            instance.openingBooks.set('default', { getMoves: () => [
                { from: 'e4', to: 'e3', piece: 'P' }, { from: 'f1', to: 'b5', piece: 'B' }
            ] });
            await instance.getAndDisplayBookMoves(fen, 'default');
            return instance.CommLink.session.overlay.groups.get(JSON.stringify(['default', 'book']))
                ?.map(entry => [entry.shapeSquare, entry.positionFen]);
        });
        assert.deepEqual(books, [[['f1', 'b5'], next]], 'an illegal first book record must not displace a legal drawing');
        const black = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
        await page.evaluate(fen => {
            const instance = window.AcasInstances[0].instance, send = instance.sendMsgToEngine;
            window.screenSearches = [];
            instance.sendMsgToEngine = function(cmd, profile, ...args) {
                if(cmd.startsWith('go ') && this.currentFen === fen) {
                    window.screenSearches.push(this.pV[profile].pendingCalculations.at(-1).analyzedFen);
                    const reply = window.screenSearches.length === 1 ? 'e5e6' : 'd7d6';
                    setTimeout(() => this.engineMessageProcessor(`bestmove ${reply}`, profile), 1);
                    return true;
                }
                return send.call(this, cmd, profile, ...args);
            };
        }, black);
        event({ type: 'state', event: 'move', cols: 8, rows: 8, state: [1, 3, 'w', 'w', 'b', black, [[black, null, null, null, null]]] });
        event({ type: 'geometry', geometry: old.geometry });
        const drawn = () => overlays.filter(packet => packet.positionId === black && packet.visible)
            .flatMap(packet => packet.shapes.filter(shape => !shape.persist).map(shape => shape.positions));
        const until = Date.now() + 5000;
        while(!drawn().length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual(await page.evaluate(() => window.screenSearches), [black, black], 'retry the observed turn, not Always my turn');
        assert.ok(drawn().length, 'the legal retry must reach the native overlay');
        for(const arrow of drawn()) assert.deepEqual(arrow, ['d7', 'd6']);
        const reportTurn = turn => event({ type: 'state', event: 'resync', cols: 8, rows: 8,
            state: [1, 4, 'w', 'w', turn, black, [[black, null, null, null, null]]] });
        reportTurn(null);
        assert.equal(await page.locator('.screen-diagram-turn').count(), 0, 'there is no manual turn selector');
        await page.waitForFunction(() => document.querySelector('.instance-pgn').innerText.includes('[ACASTurn "assumed"]'));
        const guessed = await page.evaluate(() => {
            const i = window.AcasInstances[0].instance, overlay = i.CommLink.session.overlay;
            return { turn: i.boardState.turn, searches: window.screenSearches.length,
                drew: overlay.groups.has('["default","move"]') };
        });
        assert.deepEqual(guessed, { turn: 'b', searches: 2, drew: true },
            'an unproven turn keeps analysing the side its FEN guesses, without a restart or a blink');
        reportTurn('b');
        await page.waitForFunction(() => !document.querySelector('.instance-pgn').innerText.includes('ACASTurn'));
        reportTurn(null);
        await page.waitForFunction(() => document.querySelector('.instance-pgn').innerText.includes('[ACASTurn "assumed"]'));
        reportTurn('b');
        await page.waitForFunction(() => !document.querySelector('.instance-pgn').innerText.includes('ACASTurn'));
        assert.deepEqual(await page.evaluate(() => ({ searches: window.screenSearches.length,
            drew: window.AcasInstances[0].instance.CommLink.session.overlay.groups.has('["default","move"]') })),
            { searches: 2, drew: true }, 'confirming the same side keeps the running analysis');
        await page.locator('input[data-key="concealAssistanceActive"]').evaluate(input => {
            if(!input.checked) input.click();
        });
        await page.waitForFunction(async () => CONCEAL_ASSISTANCE_ACTIVE
            && (await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey)).global.concealAssistanceActive);
        await page.evaluate(async () => {
            const config = await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey);
            config.global.concealAssistanceAutoDelayMs = 4000;
            config.global.profiles.default.moveDisplayDelay = 2000;
            await USERSCRIPT.setValue(USERSCRIPT_SHARED_VARS.gmConfigKey, config);
            await window.AcasInstances[0].instance.syncDynamicSettings();
        });
        const timedPacketsStart = overlays.length;
        event({ type: 'state', event: 'move', cols: 8, rows: 8,
            state: [1, 5, 'w', 'w', 'w', next, [[next, null, null, null, null]]] });
        event({ type: 'geometry', geometry: old.geometry });
        await page.waitForFunction(fen => CONCEAL_POSITION?.fen === fen && CONCEAL_ASSISTANCE_ACTIVE, next);
        assert.equal(await page.locator('.chessboard-components.assistance-concealment-active').count(), 1);
        assert.equal(await page.locator('input[data-key="concealAssistanceActive"]').isChecked(), true);
        await page.waitForFunction(() => CONCEAL_ASSISTANCE_ACTIVE === false);
        const revealedAt = await page.evaluate(() => Date.now() - CONCEAL_POSITION.startedAt);
        assert.ok(revealedAt >= 2000 && revealedAt < 4000, `revealed at ${revealedAt}ms`);
        assert.equal(await page.locator('input[data-key="concealAssistanceActive"]').isChecked(), false);
        await page.evaluate(async () => (await import('./assets/js/gui/settings.js')).loopThroughAndUpdateSettingsValues());
        assert.equal(await page.locator('input[data-key="concealAssistanceActive"]').isChecked(), false,
            'refreshing settings shows live concealment instead of restoring a hidden master switch');
        await page.waitForFunction(() => {
            const instance = window.AcasInstances[0].instance;
            return !instance.CommLink.session.overlay.concealed
                && instance.CommLink.session.overlay.groups.has('["default","move"]');
        });
        assert.ok(overlays.slice(timedPacketsStart).some(packet => packet.positionId === next && packet.visible),
            'the timed reveal reaches external screen drawing');
        await page.waitForFunction(() => CONCEAL_ASSISTANCE_ACTIVE === true);
        const concealedAt = await page.evaluate(() => Date.now() - CONCEAL_POSITION.startedAt);
        assert.ok(concealedAt >= 4000 && concealedAt < 5500, `concealed at ${concealedAt}ms`);
        await page.waitForFunction(() => window.AcasInstances[0].instance.CommLink.session.overlay.concealed);
        assert.equal(await page.locator('.chessboard-components.assistance-concealment-active').count(), 1);
        assert.equal(await page.locator('input[data-key="concealAssistanceActive"]').isChecked(), true);
        assert.equal(await page.evaluate(async () =>
            Boolean((await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey)).global.concealAssistanceActive)),
        true, 'automatic timing leaves the saved starting choice alone');
        await page.reload();
        await page.waitForFunction(() => window.AcasInstances?.some(entry =>
            entry.domain === 'Screenshare' && entry.instance?.boardState?.fen?.includes('4P3')));
        assert.equal(await input.isChecked(), true, 'the saved checkbox resumes after a GUI reload');
        assert.equal(await page.evaluate(() => window.browserCaptureCalls), 0);
        await page.evaluate(() => window.AcasInstances.find(entry => entry.domain === 'Screenshare').instance.close());
        await page.waitForFunction(() => !document.querySelector('input[data-key="ghostScreenCapture"]').checked);
        await page.waitForFunction(() => !window.AcasInstances.some(entry => entry.domain === 'Screenshare'));
        assert.ok(controls.filter(Boolean).length >= 2);
        assert.equal(controls.at(-1), false);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});

test('linked server searches stationary A-B-A boards independently of drawing settings', { timeout: 90000 }, async t => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const userscript = await buildUserscript();
    const boards = [
        { fen: '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R w - - 0 1',
            rect: { left: 100, top: 100, width: 512, height: 512 } },
        { fen: '6k1/5ppp/3p4/1p1P4/1P2P3/5K2/6PP/8 b - - 0 1',
            rect: { left: 700, top: 80, width: 640, height: 640 } }
    ];
    try {
        for(const settings of [
            { name: 'visible', external: true, overlay: true, concealed: false },
            { name: 'external move drawings off', external: false, overlay: true, concealed: false },
            { name: 'Draw on screen off', external: true, overlay: false, concealed: false },
            { name: 'Q concealment on', external: true, overlay: true, concealed: true }
        ]) await t.test(settings.name, async () => {
            const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
            const overlays = [], errors = [], events = [];
            let board = boards[0], revision = 0, client;
            // Only capture is synthetic. Native ownership, event forwarding, the GUI instance
            // and its Stockfish worker all use their production paths.
            const reader = new DesktopBoardReader({
                authorize: async () => true,
                capture: async () => ({ reader: { readerId: 'linked-switch', bounds: board.rect,
                    locked: true, events: events.splice(0) } }),
                send: (owner, type, msg) => owner.send(JSON.stringify({ type, msg }))
            });
            const show = next => {
                board = next;
                events.push({ type: 'lost', unconfirmed: true },
                    { type: 'state', event: 'resync', cols: 8, rows: 8,
                        state: [1, ++revision, 'w', 'w', null, board.fen, [[board.fen, null, null, null, null]]] },
                    { type: 'geometry', geometry: { browser: 'capture', readerId: 'linked-switch',
                        innerWidth: 1920, innerHeight: 1080, rect: board.rect } });
            };
            try {
                await context.routeWebSocket('ws://localhost:2800/', socket => {
                    client = { readyState: 1, send: message => socket.send(message) };
                    socket.onMessage(message => {
                        const packet = JSON.parse(message);
                        if(packet.type === 'screenOverlayCapabilities') socket.send(JSON.stringify({
                            type: 'screenOverlayStatus', msg: { supported: true, offsets: true, capture: true, desktopCapture: true }
                        }));
                        if(packet.type === 'screenBoardControl') reader.control(client, packet.msg);
                        if(packet.type === 'screenOverlay') overlays.push(packet.msg);
                    });
                });
                await context.route('http://localhost/A.C.A.S/**', async route => {
                    const request = new URL(route.request().url());
                    const response = await route.fetch({ url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
                    await route.fulfill({ response });
                });
                await context.addInitScript(settings => {
                    localStorage.setItem('gm:isTosAccepted', 'true');
                    localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                        isUserscriptGhost: true, ghostScreenCapture: false, ghostScreenOverlay: settings.overlay,
                        concealAssistanceActive: settings.concealed,
                        chessEngineProfile: 'default', profiles: { default: {
                            engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 100,
                            alwaysMyTurn: true, onlyCalculateOwnTurn: false,
                            displayMovesOnExternalSite: settings.external, showOpponentMoveGuess: false
                        } }
                    } }));
                    navigator.mediaDevices.getDisplayMedia = () => { throw new Error('Unexpected browser capture'); };
                }, settings);
                const page = await context.newPage();
                await page.addInitScript(userscript);
                page.on('pageerror', error => errors.push(error.message));
                await page.goto('http://localhost/A.C.A.S/app/');
                await page.waitForFunction(() => document.querySelector('input[data-key="isUserscriptGhost"]').checked);
                await page.evaluate(async () => {
                    const { default: AcasInstance } = await import('./assets/js/AcasInstance.js');
                    const send = AcasInstance.prototype.sendMsgToEngine;
                    let positionCommand;
                    window.linkedSearches = [];
                    window.linkedPositions = [];
                    AcasInstance.prototype.sendMsgToEngine = async function(command, ...args) {
                        const fen = this.pV[args[0]]?.pendingCalculations.at(-1)?.analyzedFen;
                        const sent = await send.call(this, command, ...args);
                        if(command.startsWith('position ') && sent !== false) positionCommand = command;
                        if(command.startsWith('go ') && sent !== false) {
                            window.linkedSearches.push(fen);
                            window.linkedPositions.push(positionCommand);
                        }
                        return sent;
                    };
                });
                show(boards[0]);
                await page.locator('input[data-key="ghostScreenCapture"]').evaluate(element => element.click());
                await page.waitForFunction(() => window.wsConnectionOpen);
                let instanceId;
                for(const [index, next] of [boards[0], boards[1], boards[0]].entries()) {
                    const snapshotStart = index ? overlays.length : 0;
                    if(index) show(next);
                    await page.waitForFunction(({ fen, count, concealed }) => {
                        const instance = window.AcasInstances?.[0]?.instance, profile = instance?.pV.default;
                        return window.linkedSearches.length === count && instance.currentFen === fen
                            && profile?.pendingCalculations.at(-1)?.finished
                            && profile.hintCandidates?.fen === fen
                            && (concealed ? profile.pendingMoveDisplay?.[0]?.length > 0 : profile.activeGuiMoveMarkings.length > 0);
                    }, { fen: next.fen, count: index + 1, concealed: settings.concealed });
                    const state = await page.evaluate(() => {
                        const instance = window.AcasInstances[0].instance, session = instance.CommLink.session;
                        return { id: instance.instanceID, assumed: session.reading.state[4] === null,
                            turn: instance.boardState.turn, fen: instance.currentFen,
                            hasMove: session.overlay.groups.has('["default","move"]'),
                            concealed: session.overlay.concealed };
                    });
                    assert.equal(state.assumed, true);
                    assert.equal(state.turn, next.fen.split(' ')[1]);
                    assert.equal(state.fen, next.fen);
                    instanceId ??= state.id;
                    assert.equal(state.id, instanceId, 'switching boards reuses the loaded engine instance');
                    assert.equal(state.hasMove, settings.external && !settings.concealed);
                    assert.equal(state.concealed, settings.concealed);
                    if(settings.external && settings.overlay && !settings.concealed) {
                        const drawn = () => overlays.slice(snapshotStart).some(packet =>
                            packet.visible && packet.positionId === next.fen && packet.shapes.length);
                        const deadline = Date.now() + 2000;
                        while(!drawn() && Date.now() < deadline)
                            await new Promise(resolve => setTimeout(resolve, 10));
                        assert.ok(drawn(), 'the stationary board receives its new suggestion');
                    } else assert.ok(overlays.every(packet => !packet.visible || !packet.shapes.length),
                        'analysis must not override a drawing restriction');
                }
                assert.deepEqual(await page.evaluate(() => window.linkedSearches), [boards[0].fen, boards[1].fen, boards[0].fen],
                    'returning to an unchanged board starts a new search without a move or manual restart');
                assert.deepEqual(await page.evaluate(() => window.linkedPositions),
                    [boards[0], boards[1], boards[0]].map(board => `position fen ${board.fen}`),
                    'each search receives the current board and its guessed turn, not Always my turn or the previous board');
                assert.equal(await page.evaluate(() => window.AcasInstances.length), 1);
                assert.deepEqual(errors, []);
            } finally {
                reader.stop();
                if(client) client.readyState = 3;
                await context.close();
            }
        });
    } finally { await browser.close(); server.close(); }
});

test('Screenshare can verify compound-piece roots and PVs with Capablanca rules', { timeout: 45000 }, async () => {
    const { server, url } = await startServer({ host: '127.0.0.1' });
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto(`${url}/app/assets/js/screenBoard/model/model.json`);
        const result = await page.evaluate(async () => {
            const { variantLegalRootMoves, replayPvAsync } = await import('/app/assets/js/misc/moveNotation.js');
            const config = { chessVariant: 'capablanca', fen: '5k4/10/10/10/10/10/10/A4K4 w - - 0 1' };
            const legal = await variantLegalRootMoves(config.fen, config, () => true);
            return [legal.has('a1b3'), legal.has('a1a2'),
                (await replayPvAsync(['a1b3', 'f8f6', 'b3c5'], config)).map(node => node.lastMove)];
        });
        assert.deepEqual(result, [true, false, [['a1', 'b3']]]);
    } finally { await browser.close(); server.close(); }
});

test('wide diagram PGN identifies its rules and replays only the segment after a gap', async () => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.routeWebSocket('**/*', () => {});
        await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
        await page.addInitScript(await buildUserscript());
        await page.goto(`${url}/app/index.html`);
        const result = await page.evaluate(async () => {
            const { default: Interface } = await import('/app/assets/js/instance/Interface.js');
            const fen = '5k4/10/10/10/10/10/10/A4K4 w - - 0 7';
            const root = document.createElement('div');
            root.innerHTML = '<pre class="instance-pgn"></pre><div class="instance-opening-container"><span></span></div>';
            document.body.append(root);
            const instance = { instanceElem: root, domain: 'Screenshare', activeVariant: 'capablanca', pV: {},
                boardState: { fen }, screenTurnUnknown: true, gameStateHistory: [
                    { fen: { full: '5k4/10/10/10/10/10/10/5K3C b - - 0 1' } },
                    { fen: { full: fen }, historyIncomplete: true },
                    { fen: { full: '5k4/10/10/10/10/1A8/10/5K4 b - - 1 7' }, boardChanges: { from: 'a1', to: 'b3' } }
                ] };
            const ui = new Interface(instance), pgn = root.querySelector('pre');
            await ui.updatePgn();
            const unknown = pgn.innerText;
            instance.screenTurnUnknown = false;
            await ui.updatePgn();
            return { unknown, known: pgn.innerText, fen };
        });
        const setup = `[Variant "capablanca"]\n[SetUp "1"]\n[FEN "${result.fen}"]\n`;
        assert.equal(result.unknown, setup + '[ACASTurn "unknown"]\n\n*');
        assert.equal(result.known, setup + '\n7. Ab3 *');
    } finally { await browser.close(); server.close(); }
});

test('wide screen games follow Fairy FENs and move records in either orientation', { timeout: 90000 }, async () => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.goto(`${url}/app/assets/js/screenBoard/model/model.json`);
        const errors = await page.evaluate(async () => {
            const { default: Fairy } = await import('/app/assets/js/FairyAnalysis.js');
            const { ScreenGame, expandPlacement, CLASSES } = await import('/app/assets/js/screenBoard/game.js');
            const { wideRoots } = await import('/app/assets/js/screenBoard/wideMoves.js');
            const fairy = new Fairy(), errors = [];
            try {
                await fairy.readyPromise;
                for(const variant of ['capablanca', 'grand']) {
                    await fairy.configure({ variant, useChess960: false });
                    const start = (await fairy.query(['position startpos', 'd', 'isready']))
                        .find(line => line.startsWith('Fen: ')).slice(5);
                    const rows = variant === 'grand' ? 10 : 8, cols = 10;
                    const diagrams = variant === 'grand' ? [
                        '5k4/1P8/2P7/3P6/10/10/10/10/P9/5K4 w - - 0 1',
                        '5k4/10/10/10/10/10/1p8/2p7/3p6/5K4 b - - 0 1',
                        '4k5/1P8/10/10/10/10/10/10/1NBQ1CABN1/R4K3R w - - 0 1'
                    ] : [
                        'r4k3r/10/10/10/10/10/10/R4K3R b KQkq - 0 1',
                        'k3r5/10/10/3pP5/10/10/10/4K5 w - d6 0 1',
                        '5k4/10/10/10/10/2a7/10/R4K3R w KQ - 0 1'
                    ];
                    for(const fen of diagrams) {
                        const fields = fen.split(' '), legal = await fairy.legalMoves({ fen });
                        const local = wideRoots(expandPlacement(fields[0], cols, rows), fields);
                        if(legal.length !== local.size || legal.some(move => !local.has(move)))
                            errors.push(`${variant} ${fen}: missing ${legal.filter(m => !local.has(m))}, extra ${[...local].filter(m => !legal.includes(m))}`);
                    }
                    const scenarios = variant === 'grand' ? [
                        ['5k4/10/10/2P7/10/10/10/10/10/5K4 w - - 0 1', ['c7c8a']],
                        ['5k4/10/10/10/10/3p6/10/4P5/10/5K4 w - - 0 1', ['e3e5', 'd5e4']],
                        ['3k6/8P1/10/10/10/10/10/10/10/5K4 w - - 0 1', ['i9i10c']]
                    ] : [
                        [start, ['h2h3', 'a7a5', 'h1g3', 'a5a4', 'i1j3', 'b7b6', 'f2f3', 'b6b5', 'g1f2', 'b5b4', 'f1i1']],
                        ['5k4/10/10/10/3p6/10/4P5/5K4 w - - 0 1', ['e2e4', 'd4e3']],
                        ['5k4/8P1/10/10/10/10/10/5K4 w - - 0 1', ['i7i8c']]
                    ];
                    for(let seed = 1; seed <= 4; seed++) scenarios.push([start, null]);
                    let sequence = 0;
                    for(const [initial, scripted] of scenarios) {
                        let fen = initial, random = ++sequence;
                        const games = [false, true].map(flipped => {
                            const game = new ScreenGame({ cols, rows });
                            return { game, read(fen) {
                                const labels = expandPlacement(fen.split(' ')[0], cols, rows);
                                if(flipped) labels.reverse();
                                const p = new Float32Array(labels.length * CLASSES.length);
                                labels.forEach((ch, i) => { p[i * CLASSES.length + (ch === '.' ? 0 : CLASSES.indexOf(ch))] = 1; });
                                return game.observe(p);
                            } };
                        });
                        for(const { game, read } of games) {
                            read(fen);
                            if(initial === start && (game.state?.[5] !== fen || game.state[4] !== 'w'))
                                errors.push(`${variant} starting state: ${game.state?.[5]}, turn ${game.state?.[4]}`);
                        }
                        for(let i = 0; i < (scripted?.length ?? 48); i++) {
                            const legal = await fairy.legalMoves({ fen });
                            const fields = fen.split(' ');
                            const local = wideRoots(expandPlacement(fields[0], cols, rows), fields);
                            if(legal.length !== local.size || legal.some(move => !local.has(move)))
                                errors.push(`${variant} ${fen}: missing ${legal.filter(m => !local.has(m))}, extra ${[...local].filter(m => !legal.includes(m))}`);
                            if(!legal.length) break;
                            random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
                            const move = scripted ? scripted[i] : legal[random % legal.length];
                            if(!legal.includes(move)) throw new Error(`Invalid fixture: ${variant} ${fen} ${move}`);
                            fen = await fairy.moveFen({ fen }, move);
                            for(const { game, read } of games) {
                                const event = read(fen);
                                const h = game.history.at(-1), recorded = h?.slice(1, 4).join('');
                                if(event.type !== 'move' || game.state?.[5] !== fen || recorded !== move
                                    || game.state[4] !== fen.split(' ')[1])
                                    errors.push(`${variant} ${move}: ${fen} -> ${game.state?.[5]} (${recorded})`);
                            }
                        }
                    }
                }
            } finally { fairy.terminate(); }
            return { count: errors.length, first: errors.slice(0, 3) };
        });
        assert.deepEqual(errors, { count: 0, first: [] });
    } finally { await browser.close(); server.close(); }
});

// The real button, capture, worker and model, with getDisplayMedia swapped for a canvas
// that plays a short game with sliding pieces next to some page clutter.
for(const scenario of ['start', 'midgame', 'image']) test(`Screenshare follows ${scenario === 'image'
    ? 'a still middlegame image and commentary seeks' : scenario === 'midgame' ? 'a mid-game join' : 'a game from the start'}`,
{ timeout: 90000 }, async () => {
    const midgame = scenario === 'midgame', image = scenario === 'image';
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
        const overlays = [], received = new Map();
        await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(message => {
            const packet = JSON.parse(message);
            if(packet.type === 'screenOverlayCapabilities') socket.send(JSON.stringify({
                type: 'screenOverlayStatus', msg: { supported: true, offsets: true, capture: true }
            }));
            if(packet.type === 'screenOverlay') {
                overlays.push(packet.msg);
                if(packet.msg.visible && packet.msg.shapes.some(shape => !shape.persist)
                    && !received.has(packet.msg.positionId)) received.set(packet.msg.positionId, Date.now());
            }
        }));
        await context.route('http://localhost/A.C.A.S/**', async route => {
            const request = new URL(route.request().url());
            const response = await route.fetch({ url: `${url}${request.pathname.slice('/A.C.A.S'.length)}${request.search}` });
            await route.fulfill({ response });
        });
        await context.addInitScript(() => {
            if(localStorage.getItem('gm:isTosAccepted')) return;
            localStorage.setItem('gm:isTosAccepted', 'true');
            localStorage.setItem('gm:AcasConfig', JSON.stringify({ global: {
                isUserscriptGhost: true, ghostScreenOverlay: true,
                chessEngineProfile: 'default', profiles: { default: {
                    engineEnabled: true, chessEngine: 'stockfish-18-lite-single', maxMovetime: 1,
                    onlyCalculateOwnTurn: false,
                    displayMovesOnExternalSite: true
                } }
            } }));
        });
        const gui = await context.newPage(), errors = [];
        await gui.addInitScript(await buildUserscript());
        if(midgame) await gui.addInitScript(() => { window.MediaStreamTrackProcessor = undefined; });
        await gui.addInitScript(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 1280;
            canvas.height = 720;
            const ctx = canvas.getContext('2d');
            const images = {};
            const ready = Promise.all([...'KQRBNPkqrbnp'].map(ch => new Promise((resolve, reject) => {
                const image = new Image();
                image.onload = resolve;
                image.onerror = reject;
                image.src = `/A.C.A.S/assets/images/pieces/merida/${ch === ch.toUpperCase() ? 'w' : 'b'}${ch.toUpperCase()}.svg`;
                images[ch] = image;
            })));
            const X = 360, Y = 110, S = 64;
            let shown = null;
            // A live page keeps repainting, here a ticking clock, so the final position of a move
            // always reaches the stream even if the capture rate swallowed the draw itself.
            setInterval(() => { if(shown) window.__screen.draw(...shown); }, 100);
            window.__screen = {
                ready,
                draw(placement, slide) {
                    shown = [placement, slide];
                    ctx.fillStyle = '#2b2b2b';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.fillStyle = '#3d6fb4';
                    ctx.fillRect(40, 40, 220, 36);
                    ctx.fillStyle = '#ddd';
                    ctx.font = '20px sans-serif';
                    ctx.fillText(`3:00   2:${String(59 - Math.floor(performance.now() / 1000) % 60).padStart(2, '0')}`, X + 8 * S + 40, Y + 30);
                    const rows = placement.split('/');
                    for(let r = 0; r < 8; r++) for(let c = 0; c < 8; c++) {
                        ctx.fillStyle = (r + c) % 2 ? '#b58863' : '#f0d9b5';
                        ctx.fillRect(X + c * S, Y + r * S, S, S);
                    }
                    rows.forEach((row, r) => {
                        let c = 0;
                        for(const ch of row) {
                            if(/\d/.test(ch)) { c += +ch; continue; }
                            ctx.drawImage(images[ch], X + c * S, Y + r * S, S, S);
                            c++;
                        }
                    });
                    if(slide) ctx.drawImage(images[slide.piece], X + slide.c * S, Y + slide.r * S, S, S);
                }
            };
            navigator.mediaDevices.getDisplayMedia = async ({ video }) => canvas.captureStream(video.frameRate.ideal);
            window.screenTimings = [];
            document.addEventListener('acas-board-position', event => {
                if(event.detail.instance.domain === 'Screenshare') window.screenTimings.push({
                    fen: event.detail.instance.currentFen, at: performance.now()
                });
            });
        });
        gui.on('pageerror', error => errors.push(error.message));
        gui.on('console', message => {
            if(message.type() === 'error') errors.push(message.text());
            if(process.env.DEBUG_SCREEN_BOARD) console.log('  [page]', message.text());
        });
        await gui.goto('http://localhost/A.C.A.S/app/');
        await gui.evaluate(() => window.__screen.ready);

        const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
        const e4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
        const reply = midgame ? 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR'
            : 'rnbqkbnr/ppppppp1/7p/8/4P3/8/PPPP1PPP/RNBQKBNR';
        const nf3 = reply.replace('4P3/8', '4P3/5N2').replace('RNBQKBNR', 'RNBQKB1R');
        const diagram = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R';
        const initial = image ? diagram : midgame ? e4 : start;
        await gui.evaluate(placement => window.__screen.draw(placement), initial);

        const button = gui.locator('#screen-board-btn');
        await button.waitFor({ state: 'visible' });
        const setLanguage = async code => {
            await gui.evaluate(() => {
                window.screenBoardTranslationUpdated = new Promise(resolve =>
                    document.addEventListener('acas-translations-updated', resolve, { once: true }));
            });
            await gui.locator(`.dropdown-item[title$=" (${code})"]`).first().evaluate(element => element.click());
            await gui.evaluate(() => window.screenBoardTranslationUpdated);
        };
        const initialLocale = locale(midgame ? 'arab' : 'us');
        if(midgame) await setLanguage('arab');
        assert.equal(await button.innerText(), initialLocale.translations.screenBoard.name);
        await gui.evaluate(() => {
            window.screenBoardInstanceToasts = [];
            const original = toast.instance.bind(toast);
            toast.instance = (...args) => {
                window.screenBoardInstanceToasts.push(args[0]);
                return original(...args);
            };
        });
        await button.click();

        const seen = [];
        const placementNow = () => gui.evaluate(() => {
            const entry = window.AcasInstances.find(entry => entry.domain === 'Screenshare');
            return entry?.instance?.boardState?.fen?.split(' ')[0] ?? null;
        });
        const waitFor = async placement => {
            const until = Date.now() + 15000;
            while(Date.now() < until) {
                const now = await placementNow();
                if(now && seen.at(-1) !== now) seen.push(now);
                if(now === placement) return;
                await new Promise(resolve => setTimeout(resolve, 30));
            }
            const debug = await gui.evaluate(() => {
                const entry = window.AcasInstances.find(entry => entry.domain === 'Screenshare');
                return JSON.stringify({ instances: window.AcasInstances.length, state: entry?.instance?.boardState ?? null });
            });
            assert.fail(`expected ${placement}, saw ${seen.join(' | ')} ${debug}`);
        };
        // Keeps a few frames flowing so the stream starts, like a live page would.
        const play = (placement, slides = []) => gui.evaluate(async ([p, slides]) => {
            // Advance by source time. A slow test-driver round trip must not leave the
            // pawn parked on a legal intermediate square for an extra hundred milliseconds.
            const start = performance.now();
            for(let i = 0; i < slides.length; i = Math.floor((performance.now() - start) / 20)) {
                window.__screen.draw(slides[i].base, slides[i]);
                await new Promise(resolve => setTimeout(resolve, Math.max(1, start + (i + 1) * 20 - performance.now())));
            }
            const at = performance.now();
            window.__screen.draw(p);
            return at;
        }, [placement, slides]);

        await play(initial);
        await waitFor(initial);
        await gui.locator('.dropdown-item[data-domain="Screenshare"] .dropdown-item-title').waitFor({ state: 'attached' });
        const initialLabels = await gui.evaluate(() => ({
            name: document.querySelector('.instance-domain').textContent,
            direction: document.querySelector('.instance-domain').dir,
            dropdownDirection: document.querySelector('.dropdown-item[data-domain="Screenshare"] .dropdown-item-title').dir,
            toasts: window.screenBoardInstanceToasts
        }));
        assert.equal(initialLabels.name, initialLocale.translations.screenBoard.name);
        assert.equal(initialLabels.direction, initialLocale.textDirection ?? 'auto');
        assert.equal(initialLabels.dropdownDirection, initialLocale.textDirection ?? 'auto');
        assert.ok(initialLabels.toasts.some(text => text.endsWith(`(${initialLabels.name})`)));
        if(image) {
            await gui.locator('.instance-pgn-btn').click();
            assert.match(await gui.locator('.instance-pgn').innerText(), /\[SetUp "1"\][\s\S]*\[FEN "/);
            assert.match(await gui.locator('.instance-pgn').innerText(), /\[ACASTurn "assumed"\]/);
            const endgame = '6k1/5ppp/3p4/1p1P4/1P2P3/5K2/6PP/8';
            const rewound = '2rq1rk1/pp2bppp/2n1pn2/3p4/3P4/2N1PN2/PPQ2PPP/2R1KB1R';
            for(const position of Array.from({ length: 3 }, () => [endgame, diagram, rewound, endgame]).flat()) {
                await play(position);
                await new Promise(resolve => setTimeout(resolve, 500));
                assert.equal(await placementNow(), position, 'commentary positions are followed at two changes per second');
            }
            for(const placement of [endgame, diagram, rewound])
                assert.ok([...received.keys()].some(id => id?.startsWith(`${placement} `)),
                    `a newly seen board starts the engine without waiting for a move: ${placement}`);
            const moved = '6k1/5ppp/3p4/1p1P4/1P2P3/5KP1/7P/8';
            await play(moved);
            await waitFor(moved);
            await gui.evaluate(() => window.AcasInstances[0].instance.Interface.updatePgn());
            const pgn = await gui.locator('.instance-pgn').innerText();
            assert.ok(pgn.includes(`[FEN "${endgame} `));
            assert.match(pgn, /g3/);
            await gui.locator('#screen-board-status .screen-board-stop').click();
            assert.deepEqual(errors.filter(message => /screen|worker/i.test(message)), []);
            return;
        }
        const pawnFrom = 'rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR';
        if(!midgame) {
            const settledAt = await play(e4, [0.25, 0.5, 0.5, 0.75].map(k => ({ base: pawnFrom, piece: 'P', c: 4, r: 6 - 2 * k })));
            await waitFor(e4);
            const timings = await gui.evaluate(() => window.screenTimings);
            assert.ok(timings.every(({ fen }) => [start, e4].includes(fen.split(' ')[0])), JSON.stringify(timings));
            const delay = timings.find(({ fen }) => fen.startsWith(e4 + ' ')).at - settledAt;
            console.log(`browser final pawn frame to GUI board update: ${delay.toFixed(1)} ms`);
        }
        if(midgame) {
            await replyInOneMs(gui, reply, 'g1f3');
            const drawnAt = await play(reply);
            await waitFor(reply);
            const { fen, at, origin } = await gui.evaluate(p => ({
                ...window.screenTimings.find(({ fen }) => fen.startsWith(p + ' ')), origin: performance.timeOrigin
            }), reply);
            const until = Date.now() + 5000;
            while(!received.has(fen) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
            assert.ok(received.has(fen), 'the pulled frame produces a move suggestion for this FEN');
            const go = await gui.evaluate(() => window.testGo);
            assert.ok(go >= at);
            console.log(`browser pull final frame to GUI: ${(at - drawnAt).toFixed(1)} ms, GUI to go: ${(go - at).toFixed(1)} ms, GUI to overlay socket (1ms engine): ${(received.get(fen) - origin - at).toFixed(1)} ms`);
        }
        // A missed h6 cannot also be two successive black pawn pushes through an unseen square.
        await play(nf3);
        await waitFor(nf3);

        assert.deepEqual(seen, midgame ? [e4, reply, nf3] : [start, e4, nf3]);
        const history = await gui.evaluate(() =>
            window.AcasInstances.find(entry => entry.domain === 'Screenshare').instance.boardState.history);
        assert.deepEqual(history.map(entry => entry.fen.basic), midgame ? [e4, reply, nf3] : [start, e4, reply, nf3]);
        assert.deepEqual(history.slice(-2).map(entry => [entry.boardChanges.from, entry.boardChanges.to]), [
            midgame ? ['e7', 'e5'] : ['h7', 'h6'], ['g1', 'f3']
        ]);
        if(!midgame) assert.equal(history.at(-2).opponentMoveTime, null);
        const turn = await gui.evaluate(() => window.AcasInstances.find(entry => entry.domain === 'Screenshare').instance.boardState.fen.split(' ')[1]);
        assert.equal(turn, 'b');
        assert.equal(await gui.locator('#screen-board-status').isVisible(), true);
        const until = Date.now() + 15000;
        while(!overlays.some(snapshot => snapshot.visible && snapshot.shapes.length) && Date.now() < until)
            await new Promise(resolve => setTimeout(resolve, 50));
        const overlay = overlays.findLast(snapshot => snapshot.visible && snapshot.shapes.length);
        assert.ok(overlay, 'engine visuals reach the local server');
        assert.equal(overlay.geometry.browser, 'capture');
        assert.equal(typeof overlay.positionId, 'string');
        assert.ok(overlay.positionId.includes(' '), 'capture visuals identify their FEN for early mouse clearing');
        assert.equal(overlay.geometry.reference.length, 64 * 64 * 3);
        for(const [key, expected] of Object.entries({ left: 360, top: 110, width: 512, height: 512 }))
            assert.ok(Math.abs(overlay.geometry.rect[key] - expected) <= 2, `${key}: ${overlay.geometry.rect[key]}`);
        assert.equal(overlay.geometry.innerWidth, 1280);
        assert.equal(overlay.geometry.innerHeight, 720);
        assert.equal(overlay.orientation, 'w');
        await gui.locator('.instance-pgn-btn').click();
        const pgn = await gui.locator('.instance-pgn').innerText();
        if(midgame) assert.match(pgn, /\[SetUp "1"\][\s\S]*\[FEN "/);
        assert.match(pgn, midgame ? /e5 2\. Nf3/ : /h6 2\. Nf3/);
        const partialFen = await gui.evaluate(async () => {
            const instance = window.AcasInstances.find(entry => entry.domain === 'Screenshare').instance;
            const gap = instance.gameStateHistory.at(-2);
            gap.historyIncomplete = true;
            await instance.Interface.updatePgn();
            return gap.fen.full;
        });
        const partialPgn = await gui.locator('.instance-pgn').innerText();
        assert.ok(partialPgn.includes(`[FEN "${partialFen}"]`));
        assert.match(partialPgn, /2\. Nf3$/);

        if(!midgame) {
            await play(nf3.replace('rnbqkbnr', 'rnbq1bnr'));
            await gui.waitForFunction(() => window.AcasInstances[0].instance.CommLink.session.overlay.geometry === null);
            assert.equal(overlays.at(-1).visible, false, 'a diagram with a missing king retires the last external arrows');
            await play(nf3);
            await gui.waitForFunction(() => Boolean(window.AcasInstances[0].instance.CommLink.session.overlay.geometry));
            assert.equal(await placementNow(), nf3, 'a clearer frame resumes the same game');
        }
        if(midgame) for(const [code] of languages) {
            await setLanguage(code);
            const catalog = locale(code), expected = catalog.translations.screenBoard;
            const actual = await gui.evaluate(() => ({
                name: document.querySelector('#screen-board-btn').textContent,
                title: document.querySelector('#screen-board-btn').title,
                active: document.querySelector('[data-screen-board-active]').textContent,
                stop: document.querySelector('.screen-board-stop').textContent,
                domain: document.querySelector('.instance-domain').textContent,
                dropdown: document.querySelector('.dropdown-item[data-domain="Screenshare"] .dropdown-item-title').textContent,
                direction: document.querySelector('#screen-board-btn').dir,
                identity: window.AcasInstances[0].domain
            }));
            for(const key of ['name', 'title', 'active', 'stop']) assert.equal(actual[key], expected[key], `${code}: ${key}`);
            assert.equal(actual.domain, expected.name, `${code}: instance label`);
            assert.ok(actual.dropdown.endsWith(`(${expected.name})`), `${code}: instance selector`);
            assert.equal(actual.direction, catalog.textDirection ?? 'auto', code);
            assert.equal(actual.identity, 'Screenshare', 'the transport identity is never translated');
        }
        await gui.locator('#screen-board-status .screen-board-stop').click();
        await gui.waitForFunction(() => !window.AcasInstances.some(entry => entry.domain === 'Screenshare'), null, { timeout: 15000 });
        assert.equal(overlays.at(-1).visible, false);
        const stopped = locale(midgame ? languages.at(-1)[0] : 'us').translations.screenBoard.stopped;
        assert.ok((await gui.locator('.acas-toast-content').allTextContents()).includes(stopped));
        assert.deepEqual(errors.filter(message => /screen|worker/i.test(message)), []);
    } finally {
        await context.close();
        await browser.close();
        server.close();
    }
});
