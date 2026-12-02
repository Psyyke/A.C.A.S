import { app } from 'electron';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { screenOverlays, setOverlayDither } from '../appServer/backend/screenOverlay.js';
import { createMetricShapes, createPieceEvalShapes } from '../app/assets/js/instance/metricGeometry.js';
import { createTacticalShapes, tacticalFlags } from '../app/assets/js/instance/tacticalVision.js';

// Exercise the real window and preload without showing it or opening a desktop stream.
app.whenReady().then(async () => {
    const win = screenOverlays.createWindow({ geometry: { browser: 'chromium' } });
    const wc = win.webContents;
    const loaded = Promise.all([once(wc, 'did-finish-load'), once(win, 'ready-to-show')]);
    win.setContentSize(320, 320);
    await loaded;
    await wc.executeJavaScript("document.fonts.load('24px Rubik').then(fonts => fonts.length)");
    const dither = app.commandLine.hasSwitch('overlay-dither');
    assert.equal(screenOverlays.dither, dither, 'the launch switch turns solid pixels on');
    setOverlayDither(true);
    assert.equal(screenOverlays.dither, true);
    setOverlayDither(false);
    assert.equal(screenOverlays.dither, dither, 'the launch switch keeps solid pixels on');
    let solid = dither;
    const shape = (type, positions, config, id) => ({ id, type, positions, config, display: '', animations: [] });
    const style = 'fill:#c86432;opacity:0.6;stroke:none;';
    const shapes = [
        shape('rectangle', 'a8', { style }, 1),
        shape('rectangle', 'b8', { style }, 2),
        shape('rectangle', 'b8', { style: 'fill:#0000ff;opacity:0.5;' }, 3),
        shape('arrow', ['e2', 'e7'], { style, lineWidth: 60 }, 4),
        shape('text', 'h1', { style, size: 3, text: '\u25cf' }, 5)
    ];
    let renderId = 0;
    function rendered(id) {
        return new Promise((resolve, reject) => {
            const listener = (_event, channel, ackId, error) => {
                if(ackId !== id || !['screenOverlayRendered', 'screenOverlayRenderFailed'].includes(channel)) return;
                wc.removeListener('ipc-message', listener);
                if(error) reject(new Error(error));
                else resolve();
            };
            wc.on('ipc-message', listener);
        });
    }
    async function draw(next, boardCorners = false, evalBar = null, orientation = 'w', rawEngineOutput = null, boardResult = null,
        boardRect = null) {
        const ack = rendered(renderId + 1);
        wc.send('screenOverlaySnapshot', { orientation, dimensions: [8, 8], shapes: next, boardCorners,
            ...(evalBar ? { evalBar } : {}),
            ...(rawEngineOutput ? { rawEngineOutput } : {}),
            ...(boardResult ? { boardResult, positionId: boardResult.positionId } : {}),
            ...(boardRect ? { boardRect } : {}),
            ...(solid ? { dither: true } : {}) }, ++renderId);
        await ack;
        await wc.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
        const frame = await wc.capturePage();
        assert.equal(win.isVisible(), false);
        return frame;
    }
    const pixels = (await draw(shapes)).toBitmap();
    const width = Math.sqrt(pixels.length / 4);
    const scale = width / 320;
    function sample(x, y, side, buffer = pixels) {
        let totalAlpha = 0, count = 0, ink;
        for(let row = Math.round(y * scale); row < Math.round((y + side) * scale); row++)
            for(let col = Math.round(x * scale); col < Math.round((x + side) * scale); col++) {
                const i = 4 * (width * row + col);
                totalAlpha += buffer[i + 3];
                count++;
                if(buffer[i + 3]) ink = buffer.subarray(i, i + 4);
            }
        return { alpha: totalAlpha / (255 * count), ink };
    }
    for(const [x, y, coverage, rgb] of [[4, 4, 0.6, [200, 100, 50]], [172, 132, 0.6, [200, 100, 50]],
        [44, 4, 0.8, [75, 38, 178]]]) {
        const { alpha, ink } = sample(x, y, 16);
        assert.ok(Math.abs(alpha - coverage) < 0.02, `${x},${y}: expected ${coverage}, got ${alpha}`);
        const a = dither ? 255 : Math.round(coverage * 255);
        assert.ok(ink && Math.abs(ink[3] - a) <= 1);
        rgb.forEach((v, i) => assert.ok(Math.abs(v * a / 255 - ink[2 - i]) <= 2, `unexpected BGRA ${ink}`));
    }
    assert.equal(sample(80, 0, 40).alpha, 0);
    assert.ok(sample(280, 280, 40).alpha > 0.01, 'centered dot missing');
    if(dither) assert.ok(pixels.every((v, i) => i % 4 !== 3 || v === 0 || v === 255), 'partial window alpha');
    const fade = { start: Date.now() - 6000, keyframes: [{ opacity: 1 }, { opacity: 0.25 }],
        options: { duration: 5000, fill: 'forwards' } };
    const faded = (await draw([{ ...shapes[0], animations: [fade] }])).toBitmap();
    assert.ok(Math.abs(sample(4, 4, 16, faded).alpha - 0.25) < 0.02, 'teaching fade must change coverage');
    const cleared = await draw([]);
    assert.ok(cleared.toBitmap().every(v => v === 0), 'clearing drawings must clear the filter output');
    assert.ok((await draw(shapes)).toBitmap().equals(pixels), 'restoring a snapshot must restore identical ink');
    const corners = (await draw([], true)).toBitmap();
    for(const x of [0, 304]) for(const y of [0, 304]) {
        const { alpha, ink } = sample(x, y, 16, corners);
        assert.ok(alpha > 0.04 && alpha < 0.4, `missing or heavy bracket at ${x},${y}: ${alpha}`);
        assert.ok(ink[0] === ink[1] && ink[1] === ink[2] && ink[0] <= ink[3] * 0.35 + 1,
            `corner brackets must stay dark grey: ${ink}`);
    }
    assert.ok(corners.every((value, i) => {
        if(!value) return true;
        const x = (i >> 2) % width, y = Math.floor((i >> 2) / width), margin = 16 * scale;
        return (x < margin || x >= width - margin) && (y < margin || y >= width - margin);
    }), 'the corner indicator leaves the board and the rest of the edges transparent');
    const withArrow = (await draw([shapes[3]], true)).toBitmap();
    assert.ok(sample(172, 132, 16, withArrow).alpha > 0.55 && sample(0, 0, 16, withArrow).alpha > 0.04);
    assert.ok((await draw([])).toBitmap().every(v => v === 0), 'hiding clears both the arrow and the brackets');
    if(dither) {
        // The same window switches modes live, so the in-app setting needs no reload.
        solid = false;
        const smooth = (await draw(shapes)).toBitmap();
        assert.ok(smooth.some((v, i) => i % 4 === 3 && v > 0 && v < 255), 'smooth mode restores partial alpha');
        assert.ok(Math.abs(sample(4, 4, 16, smooth).ink[3] - Math.round(0.6 * 255)) <= 1);
        solid = true;
        assert.ok((await draw(shapes)).toBitmap().equals(pixels), 'turning solid pixels back on restores the same ink');
    }
    const metricInput = {
        fen: 'r3k1n1/8/2b5/8/8/2B5/8/R3K1N1 w - - 0 1',
        playerColor: 'w', squareSize: 40
    };
    const metricCases = [
        createMetricShapes({ ...metricInput, settings: { renderSquarePlayer: true } }),
        createMetricShapes({ ...metricInput, settings: { renderSquarePlayer: true, renderSquareAsDots: true } }),
        createMetricShapes({ ...metricInput, settings: { renderPieceLongRange: true,
            renderPieceLongRangeStraight: true, renderKnightVision: true } }),
        createMetricShapes({ fen: '4k3/8/8/3r4/3Q4/8/8/4K3 w - - 0 1', squareSize: 40,
            settings: { renderPiecePlayerCapture: true, renderPieceEnemyCapture: true, renderSquareContested: true } }),
        createPieceEvalShapes({ a1: { eval: -2.35 }, c3: { eval: 1.2 }, g8: { eval: -0.5 } }),
        createTacticalShapes({ fen: '4k3/4n3/8/8/8/8/8/4R1K1 w - - 0 1', settings: { renderPins: true } })
            .filter(item => item.pixelArt === 'thread'),
        ...[
            '4k3/4n3/8/8/8/8/8/4R1K1 w - - 0 1',
            '7k/8/2r1q3/8/3N4/8/8/K7 w - - 0 1',
            '1r3r1k/8/8/3B4/P7/1R1P1R2/8/6K1 w - - 0 1'
        ].map(fen => createTacticalShapes({ fen, settings: Object.fromEntries(tacticalFlags.map(flag => [flag, true])) }))
    ];
    const coverage = bitmap => {
        let total = 0;
        for(let i = 3; i < bitmap.length; i += 4) total += bitmap[i] / 255;
        return total;
    };
    for(const descriptors of metricCases) {
        assert.ok(descriptors.length);
        const native = descriptors.map((item, index) => ({
            ...shape(item.shapeType, item.shapeSquare, item.shapeConfig, 1000 + index),
            ...(item.pixelArt ? { pixelArt: item.pixelArt } : {}),
            ...(item.hoverSquare ? { hoverSquare: item.hoverSquare } : {})
        }));
        solid = false;
        const smooth = (await draw(native)).toBitmap();
        solid = true;
        let patterned = (await draw(native)).toBitmap();
        const tactical = descriptors.some(item => ['thread', 'fork', 'chain', 'gate'].includes(item.pixelArt));
        if(tactical) {
            await wc.executeJavaScript(`(() => {
                for(const element of document.querySelectorAll('[data-tactical-art]'))
                    for(const animation of element.getAnimations()) { animation.pause(); animation.currentTime = 90; }
            })()`);
            wc.send('screenOverlayPointer', 'd5');
            await wc.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
            patterned = (await wc.capturePage()).toBitmap();
            wc.send('screenOverlayPointer', null);
        }
        const smoothCoverage = coverage(smooth), solidCoverage = coverage(patterned);
        if(tactical) assert.equal(smoothCoverage, 0, 'new tactics never leak into smooth drawing mode');
        else assert.ok(smoothCoverage > 5, 'smooth metric layer must remain legible');
        assert.ok(solidCoverage > 5, 'solid metric layer must remain legible, including during assembly');
        if(!descriptors.some(item => item.pixelArt))
            assert.ok(Math.abs(solidCoverage - smoothCoverage) / smoothCoverage < 0.2,
                `metric coverage changed too much: ${smoothCoverage} vs ${solidCoverage}`);
        assert.ok(patterned.every((value, i) => i % 4 !== 3 || value === 0 || value === 255));
        if(descriptors.some(item => ['clasp', 'forkMark', 'chain'].includes(item.pixelArt))) {
            const badge = await wc.executeJavaScript(`(() => {
                const element = document.querySelector('[data-pixel-icon="clasp"], [data-pixel-icon="forkMark"], [data-pixel-icon="chain"]');
                for(const animation of element.getAnimations()) animation.finish();
                return { name: element.dataset.pixelIcon, box: element.getBoundingClientRect().toJSON() };
            })()`);
            await wc.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
            const settled = (await wc.capturePage()).toBitmap();
            assert.ok(sample(badge.box.x, badge.box.y, badge.box.width, settled).alpha > (badge.name === 'clasp' ? 0.5 : 0.4),
                `the settled ${badge.name} badge must keep a clear filled silhouette`);
        }
    }
    assert.ok((await draw([])).toBitmap().every(value => value === 0), 'concealment also clears metrics');
    for(const side of ['left', 'right', 'top', 'bottom'])
        for(const mode of [false, true]) for(const orientation of ['w', 'b']) {
        const horizontal = side === 'top' || side === 'bottom';
        win.setContentSize(horizontal ? 320 : 349, horizontal ? 349 : 320);
        solid = mode;
        const frame = await draw([], false, { whiteShare: 0.75, opacity: 0.6, side }, orientation);
        const bitmap = frame.toBitmap(), frameSize = frame.getSize();
        const rects = await wc.executeJavaScript(`(() => {
            const board = document.getElementById('board').getBoundingClientRect();
            const bar = document.getElementById('evaluation-bar').getBoundingClientRect();
            return { board: [board.x, board.y, board.width, board.height],
                bar: [bar.x, bar.y, bar.width, bar.height], width: innerWidth,
                radius: document.querySelector('#evaluation-clip rect').getAttribute('rx') };
        })()`);
        const ratio = frameSize.width / rects.width;
        const [bx, by, bw, bh] = rects.board, [x, y, w, h] = rects.bar;
        assert.ok(Math.abs(bw - 320) <= 1 && Math.abs(bh - 320) <= 1, 'native DPI rounding stays within one DIP');
        assert.equal(rects.radius, '5');
        assert.equal(horizontal ? h : w, 24);
        assert.equal(horizontal ? w : h, horizontal ? bw : bh);
        if(side === 'right') assert.deepEqual([x, y], [bx + bw + 5, by]);
        if(side === 'left') assert.deepEqual([x + w + 5, y], [bx, by]);
        if(side === 'top') assert.deepEqual([x, y + h + 5], [bx, by]);
        if(side === 'bottom') assert.deepEqual([x, y], [bx, by + bh + 5]);
        const area = (x, y) => {
            let alpha = 0, count = 0, red = 0;
            for(let row = Math.round(y * ratio); row < Math.round((y + 16) * ratio); row++)
                for(let col = Math.round(x * ratio); col < Math.round((x + 16) * ratio); col++) {
                    const i = 4 * (frameSize.width * row + col);
                    alpha += bitmap[i + 3] / 255;
                    red += bitmap[i + 2] / 255;
                    count++;
                }
            return { alpha: alpha / count, red: red / alpha };
        };
        for(const end of [0, 1]) {
            const sample = area(x + (horizontal ? end ? w - 32 : 16 : 4),
                y + (horizontal ? 4 : end ? h - 32 : 16));
            assert.ok(Math.abs(sample.alpha - 0.6) < 0.025, `eval bar coverage ${sample.alpha}`);
            const white = orientation === 'w' ? end === (horizontal ? 0 : 1) : end === (horizontal ? 1 : 0);
            assert.ok(white ? sample.red > 0.9 : sample.red < 0.2, 'eval bar follows board orientation');
        }
        const alphaAt = (x, y) => bitmap[(Math.floor(y * ratio) * frameSize.width + Math.floor(x * ratio)) * 4 + 3];
        const gapX = side === 'left' ? x + w + 2 : side === 'right' ? bx + bw + 2 : bx + bw / 2;
        const gapY = side === 'top' ? y + h + 2 : side === 'bottom' ? by + bh + 2 : by + bh / 2;
        assert.equal(alphaAt(gapX, gapY), 0, '5px gap is transparent');
        for(const cx of [x + 0.25, x + w - 0.25]) for(const cy of [y + 0.25, y + h - 0.25])
            assert.equal(alphaAt(cx, cy), 0, 'rounded corner leaves the outer corner transparent');
        if(mode) assert.ok(bitmap.every((value, i) => i % 4 !== 3 || value === 0 || value === 255),
            'solid evaluation bar has no fractional alpha');
    }
    assert.ok((await draw([])).toBitmap().every(value => value === 0), 'hiding clears the evaluation bar');
    for(const side of ['left', 'bottom', 'right']) for(const evalSide of [null, 'left', 'right', 'top', 'bottom'])
        for(const mode of [false, true]) {
        const verticalBar = evalSide === 'left' || evalSide === 'right';
        const horizontalBar = evalSide === 'top' || evalSide === 'bottom';
        win.setContentSize(320 + (verticalBar ? 29 : 0) + (side !== 'bottom' ? 325 : 0),
            320 + (horizontalBar ? 29 : 0) + (side === 'bottom' ? 165 : 0));
        solid = mode;
        const lines = [...Array.from({ length: 30 }, (_, i) => `info depth ${i} score cp 20 pv e2e4`),
            'info string ' + 'x'.repeat(180), 'bestmove e2e4 <script>'];
        const frame = await draw([], false, evalSide ? { whiteShare: 0.6, opacity: 0.6, side: evalSide } : null,
            'w', { lines, side, opacity: 0.6 });
        const bitmap = frame.toBitmap(), frameSize = frame.getSize();
        const rects = await wc.executeJavaScript(`(() => {
            const rect = id => { const r = document.getElementById(id)?.getBoundingClientRect();
                return r ? { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom } : null; };
            const spans = [...document.querySelectorAll('#raw-engine-output text tspan')];
            return { board: rect('board'), output: rect('raw-engine-output'), bar: rect('evaluation-bar'),
                lines: spans.map(span => span.textContent), width: innerWidth,
                textBounds: spans.map(span => { const r = span.getBoundingClientRect();
                    return { top:r.top, bottom:r.bottom, left:r.left, right:r.right }; }),
                unsafeElements: document.querySelectorAll('#raw-engine-output script, #raw-engine-output image').length };
        })()`);
        const { board, output, bar } = rects;
        assert.ok(Math.abs(board.width - 320) <= 1 && Math.abs(board.height - 320) <= 1,
            'panels do not resize the board');
        assert.equal(output.width, side === 'bottom' ? board.width : 320);
        assert.equal(output.height, side === 'bottom' ? 160 : board.height);
        if(side === 'left') assert.equal(output.right + 5, evalSide === side ? bar.x : board.x);
        if(side === 'right') assert.equal(output.x - 5, evalSide === side ? bar.right : board.right);
        if(side === 'bottom') assert.equal(output.y - 5, evalSide === side ? bar.bottom : board.bottom);
        if(side !== 'bottom') assert.equal(output.y, board.y);
        else assert.equal(output.x, board.x);
        assert.equal(rects.unsafeElements, 0);
        assert.ok(rects.lines.join('').includes('bestmove e2e4 <script>'), 'raw responses are visible literal text');
        assert.ok(!rects.lines.join('').includes('info depth 0 '), 'the newest responses stay in view');
        const outside = rects.textBounds.filter(r => r.left < output.x + 9 || r.right > output.right - 9
            || r.top < output.y + 8 || r.bottom > output.bottom - 8);
        assert.equal(outside.length, 0, `wrapped output respects its padding: ${JSON.stringify({ side, evalSide, output, outside })}`);
        assert.ok(rects.textBounds.at(-1).bottom > output.bottom - 28, 'output uses the available bottom rows');
        const ratio = frameSize.width / rects.width;
        let alpha = 0, count = 0;
        for(let y = Math.round((output.bottom - 30) * ratio); y < Math.round((output.bottom - 14) * ratio); y++)
            for(let x = Math.round((output.right - 30) * ratio); x < Math.round((output.right - 14) * ratio); x++) {
                alpha += bitmap[4 * (y * frameSize.width + x) + 3] / 255;
                count++;
            }
        assert.ok(Math.abs(alpha / count - 0.6) < 0.03, 'raw output background uses the full rendering opacity');
        if(mode) assert.ok(bitmap.every((value, i) => i % 4 !== 3 || value === 0 || value === 255),
            'solid raw output, including text, has only binary alpha');
        else assert.ok(bitmap.some((value, i) => i % 4 === 3 && value > 0 && value < 255),
            'smooth output retains translucent pixels');
    }
    assert.ok((await draw([])).toBitmap().every(value => value === 0), 'concealment clears raw output as well');
    win.setContentSize(349, 320);
    const introBoard = { x: 29, y: 0, width: 320, height: 320 };
    solid = true;
    await wc.executeJavaScript(`(() => {
        const draw = BoardIntro.prototype.draw;
        BoardIntro.prototype.draw = function() {
            draw.call(this, this.started + (this.result ? 1100 : 175));
            cancelAnimationFrame(this.frame);
            window.finishBoardAnimation = () => draw.call(this, this.started + 2450);
        };
    })()`);
    const introAck = rendered(renderId + 1);
    wc.send('screenOverlaySnapshot', { orientation: 'w', dimensions: [8, 8], shapes: [],
        positionId: 'p7/8/8/8/8/8/8/6K1 w - - 0 1',
        boardCorners: true, boardIntro: true, dither: true, boardRect: introBoard }, ++renderId);
    await introAck;
    await wc.executeJavaScript('document.fonts.ready');
    const beforePanel = await wc.executeJavaScript(`(() => {
        const r = document.getElementById('board').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    assert.deepEqual(beforePanel, introBoard, 'native board geometry reserves the evaluation slot before any score exists');
    const initialBounds = win.getBounds();
    const intro = await draw([], true, { side: 'left', whiteShare: 0.5, opacity: 1 }, 'w', null, null, introBoard);
    assert.deepEqual(win.getBounds(), initialBounds, 'the first evaluation must not reposition a running animation');
    const introBitmap = intro.toBitmap(), introSize = intro.getSize();
    const aligned = await wc.executeJavaScript(`(() => {
        const board = document.getElementById('board').getBoundingClientRect();
        const canvas = document.getElementById('board-intro').getBoundingClientRect();
        return { width: innerWidth, bounds: [canvas.x - board.x, canvas.y - board.y,
            canvas.width - board.width, canvas.height - board.height] };
    })()`);
    assert.deepEqual(aligned.bounds, [0, 0, 0, 0], 'native intro follows the board when the evaluation bar appears later');
    assert.ok(introBitmap.every((value, i) => i % 4 !== 3 || value === 0 || value === 255),
        'native intro retains binary alpha at the display scale');
    const introScale = introSize.width / aligned.width;
    const gap = Math.floor(26 * introScale);
    for(let y = 0; y < introSize.height; y++)
        assert.equal(introBitmap[(y * introSize.width + gap) * 4 + 3], 0,
            'intro pixels cannot leak into the evaluation gap');
    assert.ok((await draw([])).toBitmap().every(value => value === 0), 'concealment also removes the intro');
    for(const [id, kind] of ['win', 'loss'].entries()) {
        const frame = await draw([], true, { side: 'left', whiteShare: 0.5, opacity: 1 }, 'w', null,
            { id: id + 1, kind, positionId: `mate-${id}` });
        const bitmap = frame.toBitmap();
        assert.ok(bitmap.every((value, i) => i % 4 !== 3 || value === 0 || value === 255),
            'native result pixels, including icon edges, retain binary alpha');
        let visible = 0;
        const ratio = frame.getSize().width / aligned.width;
        for(let y = Math.floor(100 * ratio); y < Math.floor(220 * ratio); y++)
            for(let x = Math.floor(129 * ratio); x < Math.floor(249 * ratio); x++)
                if(bitmap[(y * frame.getSize().width + x) * 4 + 3]) visible++;
        assert.ok(visible > 200 * ratio * ratio, `native ${kind} symbol is visible in the board center`);
        assert.ok((await draw([])).toBitmap().some((value, i) => i % 4 === 3 && value > 0),
            'concealment cannot interrupt a running result');
        const finished = once(wc, 'ipc-message');
        await wc.executeJavaScript('window.finishBoardAnimation()');
        assert.deepEqual((await finished).slice(1), ['screenOverlayResultFinished', id + 1]);
        assert.ok((await draw([])).toBitmap().every(value => value === 0), 'completion removes result pixels');
    }
    app.exit(0);
}).catch(error => {
    console.error(error);
    app.exit(1);
});
