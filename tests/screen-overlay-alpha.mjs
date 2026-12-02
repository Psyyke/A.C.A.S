import { app } from 'electron';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { screenOverlays, setOverlayDither } from '../appServer/backend/screenOverlay.js';
import { createMetricShapes, createPieceEvalShapes } from '../app/assets/js/instance/metricGeometry.js';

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
    async function draw(next, boardCorners = false) {
        const ack = once(wc, 'ipc-message');
        wc.send('screenOverlaySnapshot', { orientation: 'w', dimensions: [8, 8], shapes: next, boardCorners,
            ...(solid ? { dither: true } : {}) }, ++renderId);
        assert.deepEqual((await ack).slice(1), ['screenOverlayRendered', renderId]);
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
        const { alpha } = sample(x, y, 16, corners);
        assert.ok(alpha > 0.04 && alpha < 0.4, `missing or heavy bracket at ${x},${y}: ${alpha}`);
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
        createPieceEvalShapes({ a1: { eval: -2.35 }, c3: { eval: 1.2 }, g8: { eval: -0.5 } })
    ];
    const coverage = bitmap => {
        let total = 0;
        for(let i = 3; i < bitmap.length; i += 4) total += bitmap[i] / 255;
        return total;
    };
    for(const descriptors of metricCases) {
        assert.ok(descriptors.length);
        const native = descriptors.map((item, index) => shape(item.shapeType, item.shapeSquare, item.shapeConfig, 1000 + index));
        solid = false;
        const smooth = (await draw(native)).toBitmap();
        solid = true;
        const patterned = (await draw(native)).toBitmap();
        const smoothCoverage = coverage(smooth), solidCoverage = coverage(patterned);
        assert.ok(smoothCoverage > 5 && solidCoverage > 5, 'metric layer must remain legible in either mode');
        assert.ok(Math.abs(solidCoverage - smoothCoverage) / smoothCoverage < 0.2,
            `metric coverage changed too much: ${smoothCoverage} vs ${solidCoverage}`);
        assert.ok(patterned.every((value, i) => i % 4 !== 3 || value === 0 || value === 255));
    }
    assert.ok((await draw([])).toBitmap().every(value => value === 0), 'concealment also clears metrics');
    app.exit(0);
}).catch(error => {
    console.error(error);
    app.exit(1);
});
