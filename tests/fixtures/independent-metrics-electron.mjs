import assert from 'node:assert/strict';
import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const packaged = process.env.ACAS_METRIC_PACKAGED_RESOURCES;
let IndependentMetrics;
try {
    if(packaged) {
        Object.defineProperty(app, 'isPackaged', { value: true });
        Object.defineProperty(process, 'resourcesPath', { value: path.resolve(packaged) });
    }
    ({ IndependentMetrics } = await import(packaged
        ? pathToFileURL(path.join(packaged, 'app.asar', 'backend', 'independentMetrics.js')).href
        : '../../appServer/backend/independentMetrics.js'));
} catch(error) {
    console.error(error);
    app.exit(1);
}

app.setPath('userData', process.env.ACAS_METRIC_TEST_PROFILE);
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});

let metrics;
app.whenReady().then(async () => {
try {
    const errors = [], publications = [];
    metrics = new IndependentMetrics({ report: error => errors.push(error), timeout: 90000 });
    const input = {
        fen: '4k3/7p/8/8/8/8/P7/4K3 w - - 0 1', playerColor: 'w', variant: 'chess', squareSize: 64,
        settings: { renderOnExternalSite: true, renderSquarePlayer: true, enableEveryPieceEvals: true }
    };
    const shapes = await metrics.update(input, shapes => publications.push(shapes));
    assert.deepEqual(errors, []);
    assert.ok(publications.some(shapes => shapes.length > 0 && shapes.every(shape => shape.type === 'rectangle')),
        'Attack maps publish before contributions finish');
    const contributions = shapes.filter(shape => shape.type === 'text');
    assert.deepEqual(contributions.map(shape => shape.positions).sort(), ['a2', 'h7']);
    assert.ok(contributions.every(shape => Number.isFinite(Number(shape.config.text))));
    assert.ok(shapes.every(shape => shape.persist));
    const windows = BrowserWindow.getAllWindows();
    assert.equal(windows.length, 1);
    assert.equal(windows[0].isVisible(), false);
    assert.equal(await windows[0].webContents.executeJavaScript('crossOriginIsolated'), true);

    for(const [variant, fen, expected] of [
        ['capablanca', '5k4/9p/10/10/10/10/P9/5K4 w - - 0 1', ['a2', 'j7']],
        ['grand', '5k4/10/9p/10/10/10/10/P9/10/5K4 w - - 0 1', ['a3', 'j8']]
    ]) {
        const wide = await metrics.update({ ...input, variant, fen }, () => {});
        const labels = wide.filter(shape => shape.type === 'text');
        assert.deepEqual(labels.map(shape => shape.positions).sort(), expected, variant);
        assert.ok(labels.every(shape => Number.isFinite(Number(shape.config.text))), variant);
    }

    // Both alpha and solid-pixel overlay modes use the ordinary drawer types.
    const rays = await metrics.update({
        ...input, fen: 'r3k1n1/8/2b5/8/8/2B5/8/R3K1N1 w - - 0 1',
        settings: { renderOnExternalSite: true, renderPieceLongRange: true,
            renderPieceLongRangeStraight: true, renderKnightVision: true, renderVisionSide: 'enemy' }
    }, () => {});
    assert.ok(rays.length && rays.every(shape => shape.type === 'arrow' && shape.config.style.includes('fill: red;')));
    assert.ok(rays.some(shape => shape.pixelArt === 'knight'));
    const icons = await metrics.update({
        ...input, fen: '4k3/8/8/3r4/3Q4/8/8/4K3 w - - 0 1',
        settings: { renderOnExternalSite: true, renderPiecePlayerCapture: true,
            renderPieceEnemyCapture: true, renderSquareContested: true }
    }, () => {});
    assert.deepEqual([...new Set(icons.map(shape => shape.pixelArt).filter(Boolean))].sort(),
        ['blood', 'drop', 'fire', 'halo']);
    const tactics = await metrics.update({
        ...input, fen: '1r3r1k/8/8/3B4/P7/1R1P1R2/8/6K1 w - - 0 1',
        settings: { renderOnExternalSite: true, renderOverloaded: true, renderPassedPawns: true, renderKingEscapes: true }
    }, () => {});
    assert.ok(tactics.some(shape => shape.pixelArt === 'defender' && shape.hoverSquare === 'd5'));
    for(const kind of ['chain', 'step', 'crown', 'gate']) assert.ok(tactics.some(shape => shape.pixelArt === kind), kind);
    await assert.rejects(metrics.update({ ...input, variant: 'unknown-metrics-variant' }, () => {}),
        /Unsupported Fairy variant: unknownmetricsvariant/);
    assert.equal(errors.length, 1);
    let visionReady;
    const vision = new Promise(resolve => { visionReady = resolve; });
    const cancelledPublications = [];
    const again = metrics.update({
        ...input, fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'
    }, shapes => {
        cancelledPublications.push(shapes);
        if(shapes.length) visionReady();
    });
    await vision;
    metrics.clear();
    assert.deepEqual(await again, []);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(cancelledPublications.at(-1), []);
    const contributionValues = contributions.map(shape => [shape.positions, shape.config.text]);
    metrics.close();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    console.log(`INDEPENDENT_METRICS_OK ${JSON.stringify(contributionValues)}`);
    app.exit(0);
} catch(error) {
    metrics?.close();
    console.error(error);
    app.exit(1);
}
});
