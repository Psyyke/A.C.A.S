import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';
import { collectFutureMoves, migrateFutureMoveSettings } from '../app/assets/js/instance/futureMoves.js';
import { replayPv } from '../app/assets/js/misc/moveNotation.js';
import { parseVariantMove } from '../app/assets/js/misc/variantPosition.js';

const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const pv = ['g1f3', 'g8f6', 'f3g5', 'd7d5', 'g5f3', 'b8c6', 'e2e4', 'e7e5'];
const move = {
    fen, pv, player: ['g1', 'f3'], playerUci: pv[0], opponent: ['g8', 'f6'],
    opponentUci: pv[1], profile: 'main', hintDetail: 'full', chessVariant: 'chess'
};
const legacy = {
    isFuture: true, player: ['f3', 'g5'], playerUci: pv[2], opponent: [null, null],
    parentMove: parseVariantMove(pv[0]), positionFen: fen, afterReply: pv[1]
};
const options = { enabled: true, count: 5, fen };

test('disabled future moves keep only the usual same-piece ghost', async () => {
    const result = await collectFutureMoves([move], [legacy, legacy], { ...options, enabled: false });
    assert.deepEqual(result.moves.map(move => move.playerUci), [pv[2]]);
    assert.deepEqual(result.lines, []);
    const otherPiece = { ...legacy, player: ['e2', 'e4'], playerUci: 'e2e4' };
    assert.deepEqual((await collectFutureMoves([move], [otherPiece], { ...options, enabled: false })).moves, []);
});

test('the live board adds only our next move and the tinted ghost replaces the legacy one', async () => {
    for(const count of [1, 3, 5]) {
        const result = await collectFutureMoves([move], [legacy], { ...options, count });
        assert.equal(result.lines[0].frames.length, count + 1);
        assert.deepEqual(result.moves.map(move => move.playerUci), [pv[2]]);
        assert.equal(result.moves[0].futureLine, true);
    }
    assert.deepEqual((await collectFutureMoves([{ ...move, playerHidden: true }], [legacy], options)).moves, []);
    const pieceOnly = await collectFutureMoves([{ ...move, hintDetail: 'piece' }], [legacy], options);
    assert.deepEqual(pieceOnly, { moves: [], lines: [] }, 'own moves would reveal a hidden suggestion');
    const repeated = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6'];
    const repetition = await collectFutureMoves([{ ...move, pv: repeated }], [], options);
    assert.deepEqual(repetition.moves.map(move => move.playerUci), ['f3g1']);
});

test('long replay is opt-in and future lines stop at illegal or filtered moves', async () => {
    assert.equal(replayPv(pv, move).length, 3);
    assert.equal(replayPv(pv, { ...move, pvLimit: 8 }).length, 8);
    const result = await collectFutureMoves([{ ...move, pv: [...pv.slice(0, 4), 'g5g4', ...pv.slice(5)] }], [], options);
    assert.equal(result.lines[0].frames.length, 4);
    assert.deepEqual(result.moves.map(move => move.playerUci), [pv[2]]);
    const filtered = await collectFutureMoves([move], [], {
        ...options, hints: { detail: 'full', playerColor: 'w', suggestEnemyKnight: false }
    });
    assert.equal(filtered.lines[0].frames.length, 1);
    assert.deepEqual(filtered.moves, []);
});

test('predicted opponent move settings migrate into future moves', () => {
    const config = {
        global: { showOpponentMoveGuess: true, showOpponentMoveGuessConstantly: true, profiles: {
            hover: { showOpponentMoveGuess: true },
            off: { showOpponentMoveGuess: false, showOpponentMoveGuessConstantly: true },
            kept: { showOpponentMoveGuess: true, showFutureMoves: false, futureMoveCount: 6 }
        } },
        instance: { a: { profiles: { curve: { dynamicSettings: {
            showOpponentMoveGuess: { points: [] }, showOpponentMoveGuessConstantly: { points: [] } } } } } }
    };
    assert.equal(migrateFutureMoveSettings(config), true);
    const { global } = config;
    assert.deepEqual([global.showFutureMoves, global.futureMoveCount, global.futureMovesOnHover], [true, 1, false]);
    assert.deepEqual(global.profiles.hover, { showFutureMoves: true, futureMoveCount: 1, futureMovesOnHover: true });
    assert.deepEqual(global.profiles.off, { showFutureMoves: false });
    assert.deepEqual(global.profiles.kept, { showFutureMoves: false, futureMoveCount: 6 });
    assert.deepEqual(config.instance.a.profiles.curve.dynamicSettings, { showFutureMoves: { points: [] } });
    assert.ok(!JSON.stringify(config).includes('showOpponentMoveGuess'));
    assert.equal(migrateFutureMoveSettings(config), false);
});

test('future viewer picks a line, steps with arrow keys, resets on a new position and scrolls its picks', async t => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    });
    const page = await browser.newPage();
    const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    await page.route(`${url}/app/`, route => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(`${url}/app/`);
    await page.addScriptTag({ url: '/userscript-components/UniversalBoardDrawer.js' });
    await page.evaluate(async ({ fen, pv }) => {
        const { Chessground } = await import('/assets/libraries/chessgroundx/chessground.js');
        const { default: FutureLine } = await import('/app/assets/js/instance/futureLine.js');
        const { replayPv } = await import('/app/assets/js/misc/moveNotation.js');
        window.ChessgroundX = Chessground;
        const instanceElem = document.createElement('div');
        instanceElem.className = 'acas-instance staunty';
        instanceElem.innerHTML = `<div class="chessboard-components">
            <div class="chessground-x" style="width:280px;height:280px;position:relative"></div>
            <div data-live-overlay></div></div>`;
        document.body.replaceChildren(instanceElem);
        document.body.style.cssText = 'margin:0;display:block';
        const instance = { instanceElem, currentFen: fen, boardDimensions: { width: 8, height: 8 },
            BoardDrawer: { orientation: 'w', boardContainerElem: instanceElem.querySelector('[data-live-overlay]') } };
        const frames = replayPv(pv, { fen, pvLimit: 8 });
        const other = replayPv(['e2e4', 'e7e5', 'g1f3', 'b8c6'], { fen, pvLimit: 8 });
        const lines = [{ move: { fen }, frames, rank: 0, total: 2 }, { move: { fen }, frames: other, rank: 1, total: 2 }];
        const viewer = new FutureLine(instance);
        // The real Stockfish has its own test, so this one stays timing free.
        viewer.engine = { get() {}, analyse() {}, close() {} };
        window.fixture = { viewer, instance, lines, frames, fen };
        viewer.update(lines, 'main', 3);
    }, { fen, pv });
    const colors = { player: 'rgb(0, 0, 255)', secondary: 'rgb(0, 128, 0)', opponent: 'rgb(255, 0, 0)', opacity: 0.9 };
    const arrows = () => page.evaluate(() => fixture.viewer.drawer.addedShapes
        .map(shape => [shape.positions.join(''), shape.config.style.match(/(?:^|\n)fill: ([^;]+)/)?.[1]]));
    assert.equal(await page.locator('.future-line-actions').count(), 0, 'exact threshold is greater than three');
    const before = await page.locator('.chessboard-components').boundingBox();
    await page.evaluate(colors => fixture.viewer.update(fixture.lines, 'main', 5, colors), colors);
    assert.deepEqual(await page.locator('.chessboard-components').boundingBox(), before, 'the bar does not resize the instance');
    assert.equal(await page.locator('.future-line-board').count(), 0, 'no automatic preview');
    assert.deepEqual(await page.locator('.future-line-pick').allTextContents(), ['Nf3', 'e4'], 'picks like an analysis site');
    for(const width of [360, 480, 1000]) {
        await page.setViewportSize({ width, height: 700 });
        const fits = await page.locator('.future-line-actions').evaluate(element => element.scrollWidth === element.clientWidth);
        assert.ok(fits, `controls fit at ${width}px`);
        const components = await page.locator('.chessboard-components').boundingBox();
        const controls = await page.locator('.future-line-actions').boundingBox();
        assert.ok(controls.y >= components.y + components.height, 'controls sit under the board and its coordinates');
    }
    await page.locator('.future-line-pick', { hasText: 'e4' }).click();
    assert.equal(await page.locator('.future-line-caption').textContent(), '1/4: e4');
    assert.deepEqual((await arrows()).map(([squares]) => squares), ['e7e5'], 'reply hint uses A.C.A.S arrows');
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual((await page.locator('.future-line-pick').allTextContents()), ['Nf3', 'e4'], 'start shows every pick');
    assert.equal(await page.locator('.future-line-pick[aria-pressed="true"]').textContent(), 'e4');
    assert.deepEqual((await arrows()).map(([squares]) => squares).sort(), ['e2e4', 'g1f3']);
    await page.locator('.future-line-pick', { hasText: 'Nf3' }).click();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.future-line-caption').textContent(), '2/8: Nf6');
    assert.deepEqual(await arrows(), [['f3g5', colors.player]], 'our next move keeps the line color');
    await page.locator('[data-step="-1"]').click();
    assert.equal(await page.locator('.future-line-caption').textContent(), '1/8: Nf3');
    await page.locator('[data-close]').click();
    assert.equal(await page.locator('.future-line-board').count(), 0, 'X goes back to the live board');
    assert.deepEqual(await page.locator('.future-line-pick').allTextContents(), ['Nf3', 'e4']);
    assert.equal(await page.locator('[data-close]').isVisible(), false);
    assert.equal(await page.locator('[data-live-overlay]').evaluate(element => getComputedStyle(element).visibility), 'visible');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.future-line-caption').textContent(), '1/8: Nf3', 'arrow keys open the first line');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.future-line-board').count(), 0);
    await page.locator('.future-line-pick', { hasText: 'Nf3' }).click();
    await page.evaluate(() => {
        fixture.instance.currentFen = fixture.frames[1].fen;
        document.dispatchEvent(new CustomEvent('acas-board-position', { detail: { instance: fixture.instance } }));
    });
    assert.equal(await page.locator('.future-line-board, .future-line-actions').count(), 0, 'a new position drops the old line');
    await page.setViewportSize({ width: 360, height: 700 });
    await page.evaluate(colors => {
        const many = Array.from({ length: 8 }, (_, rank) => ({ ...fixture.lines[rank % 2], rank, total: 8 }));
        fixture.viewer.update(many, 'main', 5, colors);
    }, colors);
    const picks = page.locator('.future-line-pick');
    assert.ok((await picks.first().boundingBox()).width > 40, 'picks keep their move text');
    const body = page.locator('.future-line-body');
    assert.ok(await body.evaluate(element => element.scrollWidth > element.clientWidth), 'extra picks overflow');
    assert.equal(await body.evaluate(element => element.scrollLeft), 0, 'the first pick stays reachable');
    await body.hover();
    await page.mouse.wheel(0, 120);
    assert.ok(await body.evaluate(element => element.scrollLeft) > 0, 'the wheel scrolls sideways');
    const scrolled = await body.evaluate(element => element.scrollLeft);
    await page.evaluate(() => fixture.viewer.update(fixture.viewer.lines, 'main', 5, fixture.viewer.colors));
    assert.equal(await body.evaluate(element => element.scrollLeft), scrolled, 'engine updates keep the scroll spot');
    const bar = page.locator('.future-line-actions');
    const chipsHeight = (await bar.boundingBox()).height;
    await page.evaluate(colors => {
        const { instance, lines, fen } = fixture;
        instance.instanceElem.insertAdjacentHTML('beforeend', '<div class="eval-fill" style="height:50%"></div>');
        instance.Interface = { evaluationData: { eval: 0.5 } };
        const scored = Array.from({ length: 8 }, (_, rank) => ({ ...lines[rank % 2], rank, total: 8,
            move: rank % 2 ? { fen, mate: -3 } : { fen, cp: 40 } }));
        fixture.viewer.update(scored, 'main', 5, colors);
    }, colors);
    assert.deepEqual((await picks.allTextContents()).slice(0, 2), ['Nf3+0.4', 'e4-M3'], 'picks show their score');
    await picks.nth(1).click();
    assert.equal(await page.locator('.future-line-caption').textContent(), '1/4: e4 (-M3)');
    assert.equal((await bar.boundingBox()).height, chipsHeight, 'the scrollbar and caption keep one height');
    const fill = page.locator('.eval-fill');
    assert.equal(await fill.evaluate(element => element.style.height), '0%', 'the bar follows the viewed line');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.future-line-caption').textContent(), '2/4: e5 (-M2)', 'mates count down');
    await page.keyboard.press('Escape');
    assert.equal(await fill.evaluate(element => element.style.height), '50%', 'closing restores the live score');
    await page.evaluate(() => {
        fixture.instance.currentFen = fixture.frames[2].fen;
        document.dispatchEvent(new CustomEvent('acas-board-position', { detail: { instance: fixture.instance } }));
    });
    assert.equal(await page.locator('.future-line-actions.future-line-stale').count(), 1, 'the bar waits dimmed for the next hints');
    await page.evaluate(() => fixture.viewer.update(fixture.viewer.lines, 'main', 5, fixture.viewer.colors));
    assert.equal(await page.locator('.future-line-actions:not(.future-line-stale)').count(), 1, 'new hints reuse the bar');
    await page.evaluate(() => {
        fixture.instance.currentFen = fixture.frames[3].fen;
        document.dispatchEvent(new CustomEvent('acas-board-position', { detail: { instance: fixture.instance } }));
    });
    await page.locator('.future-line-actions').waitFor({ state: 'detached', timeout: 4000 });
    const warning = 'rgb(255, 165, 0)';
    await page.evaluate(({ colors, warning }) => {
        const [best, other] = fixture.lines;
        fixture.viewer.update([best, { ...other, move: { ...other.move, playerUci: 'e2e4' } }], 'main', 5,
            { ...colors, styles: new Map([['e2e4', { color: warning, rank: 1, total: 2 }]]) });
    }, { colors, warning });
    assert.deepEqual(await picks.evaluateAll(elements => elements.map(element => element.style.getPropertyValue('--move-color'))),
        [colors.player, warning], 'a pick takes the color its live arrow was drawn with, like a mistake color');
    await page.evaluate(() => fixture.viewer.destroy());
});
test('live future-move checkbox enables its adjacent count and persists without narrowing the layout', async t => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    });
    const page = await browser.newPage();
    await page.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));
    await page.addInitScript(() => {
        document.addEventListener('acas-settings-updated', () => { window.settingsReady = true; });
        Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
            configurable: true,
            value: async () => { throw new DOMException('A user gesture is required', 'InvalidStateError'); }
        });
    });
    await page.goto(`${url}/app/`);
    await page.locator('#tos-container:not(.hidden)').waitFor();
    await page.evaluate(async () => {
        await USERSCRIPT.setValue('isTosAccepted', true);
        await USERSCRIPT.setValue('acasGhostWelcomePending', false);
    });
    await page.reload();
    await page.waitForFunction(() => window.settingsReady);
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden' });
    await page.evaluate(() => {
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
        document.querySelector('#acas-settings-container').classList.remove('hidden');
    });
    const checkbox = page.locator('input[data-key="showFutureMoves"]');
    const count = page.locator('input[data-key="futureMoveCount"]');
    const hover = page.locator('input[data-key="futureMovesOnHover"]');
    assert.equal(await count.isDisabled(), true);
    assert.equal(await hover.isDisabled(), true);
    for(const width of [360, 1000]) {
        await page.setViewportSize({ width, height: 800 });
        await checkbox.check();
        await count.waitFor({ state: 'visible' });
        await page.waitForFunction(() => !document.querySelector('input[data-key="futureMoveCount"]').disabled);
        await count.fill('8');
        await count.press('Tab');
        const numberBox = await count.boundingBox();
        const checkboxBox = await checkbox.boundingBox();
        assert.ok(Math.abs(numberBox.y + numberBox.height / 2 - checkboxBox.y - checkboxBox.height / 2) < 5,
            `number and checkbox are adjacent at ${width}px`);
        const row = checkbox.locator('xpath=ancestor::*[contains(@class,"custom-input")][1]');
        assert.ok(await row.evaluate(element => element.scrollWidth <= element.clientWidth), `row fits at ${width}px`);
        await checkbox.uncheck();
        await page.waitForFunction(() => document.querySelector('input[data-key="futureMoveCount"]').disabled);
    }
    await checkbox.check();
    await page.waitForFunction(() => !document.querySelector('input[data-key="futureMoveCount"]').disabled);
    await page.reload();
    await page.waitForFunction(() => window.settingsReady);
    assert.equal(await checkbox.isChecked(), true);
    assert.equal(await count.inputValue(), '8');
    assert.equal(await count.isDisabled(), false);
    assert.equal(await hover.isDisabled(), false);
    const rendered = await page.evaluate(async ({ fen, pv }) => {
        const { default: AcasInstance } = await import('/app/assets/js/AcasInstance.js');
        const { default: Interface } = await import('/app/assets/js/instance/Interface.js');
        const instanceElem = document.createElement('div');
        instanceElem.innerHTML = '<div class="chessboard-components"><div class="chessground-x"></div></div>';
        document.querySelector('#acas-instance-container').appendChild(instanceElem);
        const shapes = [];
        const config = { showFutureMoves: true, futureMoveCount: 5, arrowOpacity: 90,
            primaryArrowColorHex: '#32ce59', secondaryArrowColorHex: '#58a3dd', opponentArrowColorHex: '#f55454' };
        const variables = { multiPV: 1, futureMoves: [], activeGuiMoveMarkings: [], activeFutureMoveMarkings: [],
            currentSpeeches: [] };
        const instance = Object.assign(Object.create(AcasInstance.prototype), {
            instanceID: 'future-test', currentFen: fen, instanceElem, pV: { main: variables },
            configKeys: new Proxy({}, { get: (_, key) => key }),
            getConfigValue: async key => config[key],
            getConfigValues: async keys => Object.fromEntries(keys.map(key => [key, config[key]])),
            getPlayerColor: async () => 'w', getEngineName: async () => 'stockfish', isLearningProfile: () => false,
            suggestionMix: { handles: () => false },
            BoardDrawer: { createShape(type, square, options) {
                shapes.push({ type, square, options });
                return null;
            } }
        });
        instance.Interface = new Interface(instance);
        const render = async () => {
            shapes.length = 0;
            await instance.displayMoves([{ fen, pv, player: ['g1', 'f3'], playerUci: pv[0], opponent: ['g8', 'f6'],
                opponentUci: pv[1], profile: 'main', cp: 20, chessVariant: 'chess' }], 'main', true, true);
            return shapes.filter(shape => shape.type === 'arrow');
        };
        const arrows = await render();
        const result = { arrows: arrows.map(shape => shape.square.join('')),
            styles: arrows.map(shape => ({ style: shape.options.style, lineWidth: shape.options.lineWidth })),
            navigation: Boolean(instance.futureLine?.actions), active: instance.futureLine?.active };
        config.futureMovesOnHover = true;
        result.hoverOnly = (await render()).map(shape => shape.options.style.includes('display:none'));
        result.hoverSquares = variables.pipMoveShapes.filter(shape => shape.forceHoverOnly).map(shape => shape.from);
        const layer = document.createElement('div');
        Object.assign(instance.BoardDrawer, {
            createShape(type, square, options) {
                const elem = layer.appendChild(document.createElement('div'));
                elem.setAttribute('style', options.style ?? '');
                shapes.push({ type, square, options, elem });
                return elem;
            },
            addSquareListener: () => ({ remove() {} }),
            coordinateToFen: ([x, y]) => String.fromCharCode(96 + x) + (9 - y),
            lastInputPosition: [7, 8]
        });
        result.resting = (await render()).map(shape => shape.elem.style.display !== 'none');
        instance.futureLine?.destroy();
        instanceElem.remove();
        return result;
    }, { fen, pv });
    assert.deepEqual(rendered.arrows, pv.slice(0, 3));
    const [primary, reply, next] = rendered.styles;
    assert.ok(reply.style.includes('fill: #f55454;') && reply.style.includes('fill-opacity'), 'reply is a faint opponent arrow');
    assert.ok(next.style.includes('fill: #32ce59;') && next.style.includes('stroke-dasharray'), 'next move is a faint primary arrow');
    assert.equal(reply.lineWidth, primary.lineWidth);
    assert.equal(next.lineWidth, primary.lineWidth);
    assert.equal(rendered.navigation, true);
    assert.equal(rendered.active, false);
    assert.deepEqual(rendered.hoverOnly, [false, true, true], 'only the future moves wait for hover');
    assert.deepEqual(rendered.hoverSquares, ['g1', 'g1'], 'both reveal from the suggested piece');
    assert.deepEqual(rendered.resting, [true, true, true], 'redraws under a resting cursor stay revealed');
});

test('future step evals stop the old search, keep deeper answers and never run past the cap', async t => {
    const { default: FutureEval } = await import('../app/assets/js/instance/futureEval.js');
    const sent = [], updates = [];
    let worker;
    class FakeWorker {
        constructor() { worker = this; }
        postMessage(command) { sent.push(command); }
        terminate() { this.terminated = true; }
        say(line) { this.onmessage({ data: line }); }
    }
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const engine = new FutureEval(fen => updates.push(fen), { WorkerClass: FakeWorker });
    engine.analyse('A');
    worker.say('uciok');
    worker.say('readyok');
    assert.deepEqual(sent, ['uci', 'isready', 'position fen A', 'go movetime 30000']);
    worker.say('info depth 14 score cp 35 pv e2e4 e7e5');
    worker.say('info depth 14 multipv 2 score cp 10 pv d2d4');
    engine.analyse('B');
    assert.equal(sent.at(-1), 'stop');
    worker.say('info depth 15 score cp 90 pv g1f3');
    worker.say('bestmove e2e4');
    assert.deepEqual(engine.get('A'), { depth: 14, best: 'e2e4', done: false, cp: 35, mate: null }, 'stopped output is ignored');
    assert.deepEqual(sent.slice(-2), ['position fen B', 'go movetime 30000']);
    engine.analyse('A');
    worker.say('bestmove a2a3');
    worker.say('info depth 3 score cp -50 pv a2a3');
    assert.equal(engine.get('A').depth, 14, 'a resumed search keeps the deeper answer');
    assert.deepEqual(updates, ['A']);
    t.mock.timers.tick(35000);
    assert.equal(worker.terminated, true, 'a silent worker is shut down');
    engine.analyse('C');
    assert.equal(sent.includes('position fen C'), false, 'a failed engine stays off until the viewer closes');
    engine.close();
    engine.analyse('C');
    assert.notEqual(worker.terminated, true);
});

test('the bundled Stockfish scores the viewed step and ghosts its own move when it disagrees', { timeout: 60000 }, async t => {
    const { server, url } = await startServer({ host: '127.0.0.1', outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    });
    const page = await browser.newPage();
    await page.goto(`${url}/app/`);
    await page.setContent('<div class="acas-instance"><div class="chessboard-components"><div class="chessground-x" style="width:280px;height:280px;position:relative"></div></div><div class="eval-fill"></div></div>');
    await page.addScriptTag({ url: '/userscript-components/UniversalBoardDrawer.js' });
    await page.evaluate(async fen => {
        const { Chessground } = await import('/assets/libraries/chessgroundx/chessground.js');
        const { default: FutureLine } = await import('/app/assets/js/instance/futureLine.js');
        const { replayPv } = await import('/app/assets/js/misc/moveNotation.js');
        window.ChessgroundX = Chessground;
        const instanceElem = document.querySelector('.acas-instance');
        const instance = { instanceElem, currentFen: fen, boardDimensions: { width: 8, height: 8 }, BoardDrawer: { orientation: 'w' } };
        // The line expects a quiet a3 where White has mate in one.
        const frames = replayPv(['e2e4', 'f7f6', 'd2d4', 'g7g5', 'a2a3'], { fen, pvLimit: 8 });
        const viewer = new FutureLine(instance);
        window.fixture = { viewer };
        viewer.update([{ move: { fen, cp: 20 }, frames, rank: 0, total: 1 }], 'main', 5,
            { player: 'rgb(0, 0, 255)', opponent: 'rgb(255, 0, 0)', opacity: 0.9 });
        viewer.explore(0);
        for(let step = 1; step < 4; step++) viewer.step(1);
    }, fen);
    const caption = page.locator('.future-line-caption');
    assert.equal(await caption.textContent(), '4/5: g5 (+0.2)', 'the root score fills in until Stockfish is deep enough');
    await page.waitForFunction(() => document.querySelector('.future-line-caption').textContent === '4/5: g5 (M1)', null, { timeout: 30000 });
    await page.waitForFunction(() => fixture.viewer.drawer.addedShapes.some(shape => shape.positions.join('') === 'd1h5'), null, { timeout: 30000 });
    assert.ok(await page.evaluate(() => fixture.viewer.drawer.addedShapes.some(shape => shape.positions.join('') === 'a2a3')),
        'the line move stays drawn');
    assert.equal(await page.locator('.eval-fill').evaluate(element => element.style.height), '100%');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => fixture.viewer.engine.worker), null, 'closing shuts the engine down');
});
