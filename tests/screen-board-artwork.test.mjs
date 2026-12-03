import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

const artwork = process.env.SCREEN_BOARD_ARTWORK_DIR;

test('real artwork survives small shifts, backgrounds and held-frame acquisition in web and native readers',
{ skip: !artwork, timeout: 900000 }, async t => {
    const images = Object.fromEntries([...'KQRBNPkqrbnp'].map(piece => {
        const name = (piece === piece.toUpperCase() ? 'w' : 'b') + piece.toLowerCase();
        return [piece, 'data:image/png;base64,' + readFileSync(resolve(artwork, name + '.png')).toString('base64')];
    }));
    const { server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' });
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); });
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async images => {
        const base = '/app/assets/js/screenBoard/';
        const [{ ScreenReader }, { SquareClassifier }, { createPixelReader }, { expandPlacement }, { readDesktopBoards }, { Chess }] =
            await Promise.all([import(base + 'reader.js'), import(base + 'classifier.js'), import(base + 'pixels.js'),
                import(base + 'game.js'), import('/appServer/ui/desktopBoardRenderer.js'),
                import('/app/assets/engines/libraries/chessjs/chess.js')]);
        const classifier = await SquareClassifier.load(base + 'model');
        const pieces = Object.fromEntries(await Promise.all(Object.entries(images).map(async ([name, src]) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            return [name, image];
        })));
        const palettes = [
            ['green', '#eeeed2', '#769656'], ['brown', '#f0d9b5', '#b58863'],
            ['blue', '#dee3e6', '#8ca2ad'], ['gray', '#eeeeee', '#888888'],
            ['highlight', '#f6f669', '#baca44']
        ];
        const shifts = [[0, 0], ...[-1, 0, 1].flatMap(x => [-1, 0, 1].filter(y => x || y).map(y => [x, y])),
            [-0.5, 0.5], [0.5, -0.5]];
        const placements = [
            'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
            '2rq1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2R1KB1R',
            'r3k2r/ppp2ppp/2npbn2/3qp3/3PP3/2N1BN2/PPP2PPP/R2QKB1R'
        ];
        const canvas = new OffscreenCanvas(1200, 1200), ctx = canvas.getContext('2d'), pixels = createPixelReader();
        const draw = (placement, size, light, dark, flipped, dx = 0, dy = 0) => {
            canvas.width = canvas.height = size * 8 + 100;
            ctx.fillStyle = '#303030';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            const squares = expandPlacement(placement, 8, 8);
            if(flipped) squares.reverse();
            squares.forEach((piece, i) => {
                const x = 50 + i % 8 * size, y = 50 + Math.floor(i / 8) * size;
                ctx.fillStyle = (i + Math.floor(i / 8)) % 2 ? dark : light;
                ctx.fillRect(x, y, size, size);
                if(piece !== '.') ctx.drawImage(pieces[piece], x + dx, y + dy, size, size);
            });
        };
        let now = 1000, serial = 0;
        performance.now = () => now;
        const raw = { cold: { count: 0, correct: 0, wrongColor: 0, bishopWrongColor: 0 },
            learned: { count: 0, correct: 0, wrongColor: 0, bishopWrongColor: 0 } };
        for(const size of [24, 32, 40, 48, 63, 80, 128]) for(const [, light, dark] of palettes) {
            draw(placements[0], size, light, dark, false);
            const reader = new ScreenReader(classifier, { now: () => now, thorough: true });
            reader.frame(pixels.frame(canvas));
            for(let i = 0; i < 5; i++) { now += 100; reader.idle(0); }
            if(!reader.memory || !reader.game.position) throw new Error('Cannot learn the actual starting board.');
            for(const background of [light, dark]) for(const [piece, image] of Object.entries(pieces))
                for(const [dx, dy] of shifts) {
                    ctx.fillStyle = background;
                    ctx.fillRect(0, 0, size, size);
                    ctx.drawImage(image, dx, dy, size, size);
                    const rgba = pixels.frame(canvas).board({ x: 0, y: 0, w: size, h: size }, 1, 1);
                    for(const [name, memory] of [['cold', null], ['learned', reader.memory]]) {
                        const probs = new Float32Array(classifier.numClasses);
                        classifier.classifyTile(rgba, 32, 0, 0, probs, 0, memory);
                        const predicted = classifier.classes[probs.indexOf(Math.max(...probs))], stats = raw[name];
                        stats.count++;
                        if(predicted === piece) stats.correct++;
                        else if(!['unknown', 'empty'].includes(predicted)
                            && (predicted === predicted.toUpperCase()) !== (piece === piece.toUpperCase())) {
                            stats.wrongColor++;
                            if(piece.toLowerCase() === 'b') stats.bishopWrongColor++;
                        }
                    }
                }
        }
        const stats = Object.fromEntries(['web', 'native'].map(kind => [kind,
            { count: 0, confirmed: 0, alignedConfirmed: 0, wrong: [], held: [], maxConfirmMs: 0,
                recovered: 0, recoveryMaxMs: 0, recoveryFailures: [] }]));
        for(const size of [24, 32, 48, 63, 80]) for(const [palette, light, dark] of palettes)
            for(const placement of placements) for(const flipped of [false, true]) for(const [dx, dy] of shifts) {
                for(const kind of ['web', 'native']) {
                    draw(placement, size, light, dark, flipped, dx, dy);
                    const states = [], began = now, id = `artwork-${serial++}`, record = stats[kind];
                    const reader = kind === 'web' ? new ScreenReader(classifier, { now: () => now, thorough: true,
                        emit: event => { if(event.type === 'state') states.push({ at: now - began, placement: event.state[5].split(' ')[0] }); } }) : null;
                    Object.assign(canvas, { displayWidth: canvas.width, displayHeight: canvas.height, timestamp: serial });
                    const frames = [{ display: { id: 1, scaleFactor: 1,
                        bounds: { x: 0, y: 0, width: canvas.width, height: canvas.height } }, frame: canvas }];
                    for(let i = 0; i < 24; i++) {
                        if(reader) {
                            if(i === 0 || i % 4 === 0) reader.frame(pixels.frame(canvas));
                            else reader.idle(0);
                        } else {
                            const result = await readDesktopBoards(frames, new URL(base, location.href).href, id);
                            for(const event of result.events) if(event.type === 'state')
                                states.push({ at: now - began, placement: event.state[5].split(' ')[0] });
                        }
                        now += 75;
                    }
                    record.count++;
                    const info = { size, palette, placement, flipped, dx, dy };
                    const confirmed = states.find(state => state.placement === placement);
                    if(confirmed) {
                        record.confirmed++;
                        if(!dx && !dy) record.alignedConfirmed++;
                        record.maxConfirmMs = Math.max(record.maxConfirmMs, confirmed.at);
                    } else {
                        record.held.push(info);
                        draw(placement, size, light, dark, flipped);
                        canvas.timestamp++;
                        const releasedAt = now;
                        for(let i = 0; i < 20 && !states.some(state => state.placement === placement); i++) {
                            if(reader) { reader.frame(pixels.frame(canvas)); reader.idle(0); }
                            else {
                                const result = await readDesktopBoards(frames, new URL(base, location.href).href, id);
                                for(const event of result.events) if(event.type === 'state')
                                    states.push({ at: now - began, placement: event.state[5].split(' ')[0] });
                            }
                            now += 25;
                        }
                        if(states.some(state => state.placement === placement)) {
                            record.recovered++;
                            record.recoveryMaxMs = Math.max(record.recoveryMaxMs, now - releasedAt);
                        } else record.recoveryFailures.push(info);
                    }
                    if(states.some(state => state.placement !== placement)) record.wrong.push({ ...info, states });
                }
            }
        const chess = new Chess(), positions = [chess.fen()];
        for(const move of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Be7', 'O-O', 'O-O']) {
            if(!chess.move(move)) throw new Error('Invalid artwork test move.');
            positions.push(chess.fen());
        }
        const games = Object.fromEntries(['web', 'native'].map(kind =>
            [kind, { games: 0, moves: 0, maxMs: 0, wrong: [], held: [] }]));
        for(const size of [24, 32, 48, 63, 80]) for(const [palette, light, dark] of palettes)
            for(const flipped of [false, true]) for(const [dx, dy] of shifts) for(const kind of ['web', 'native']) {
                draw(placements[0], size, light, dark, flipped);
                Object.assign(canvas, { displayWidth: canvas.width, displayHeight: canvas.height, timestamp: serial++ });
                const states = [], id = `game-${serial}`, record = games[kind];
                const reader = kind === 'web' ? new ScreenReader(classifier, { now: () => now, thorough: true,
                    emit: event => { if(event.type === 'state') states.push(event.state[5]); } }) : null;
                const frames = [{ display: { id: 1, scaleFactor: 1,
                    bounds: { x: 0, y: 0, width: canvas.width, height: canvas.height } }, frame: canvas }];
                const read = async () => {
                    if(reader) { reader.frame(pixels.frame(canvas)); reader.idle(0); }
                    else {
                        const result = await readDesktopBoards(frames, new URL(base, location.href).href, id);
                        for(const event of result.events) if(event.type === 'state') states.push(event.state[5]);
                    }
                };
                for(let i = 0; i < 8; i++) { await read(); now += 75; }
                if(states.at(-1) !== positions[0]) throw new Error('Cannot start the artwork test game.');
                record.games++;
                for(let move = 1; move < positions.length; move++) {
                    const fen = positions[move], began = now, index = states.length;
                    draw(fen.split(' ')[0], size, light, dark, flipped, dx, dy);
                    canvas.timestamp++;
                    for(let i = 0; i < 12; i++) {
                        await read();
                        if(states.at(-1) === fen) break;
                        now += 25;
                    }
                    record.moves++;
                    const info = { size, palette, flipped, dx, dy, move, fen };
                    if(states.slice(index).some(state => state !== fen)) record.wrong.push({ ...info, states: states.slice(index) });
                    if(states.at(-1) !== fen) record.held.push(info);
                    else record.maxMs = Math.max(record.maxMs, now - began);
                    now += 75;
                }
            }
        return { raw, stats, games };
    }, images);
    t.diagnostic(JSON.stringify({ raw: result.raw, stats: Object.fromEntries(Object.entries(result.stats).map(([name, stats]) =>
        [name, { ...stats, held: stats.held.length, wrong: stats.wrong.length, recoveryFailures: stats.recoveryFailures.length }])) }));
    for(const stats of Object.values(result.raw)) assert.equal(stats.bishopWrongColor, 0, 'shifted bishops retain their side');
    for(const [kind, stats] of Object.entries(result.stats)) {
        assert.deepEqual(stats.wrong, [], `${kind} must never publish an incorrect placement`);
        assert.equal(stats.alignedConfirmed, 150, `${kind} must recognize every aligned board`);
        assert.deepEqual(stats.recoveryFailures, [], `${kind} must heal every held case within 500ms after the shift ends`);
    }
    t.diagnostic(JSON.stringify({ games: Object.fromEntries(Object.entries(result.games).map(([kind, stats]) =>
        [kind, { ...stats, wrong: stats.wrong.length, held: stats.held.length }])) }));
    for(const [kind, stats] of Object.entries(result.games)) {
        assert.deepEqual(stats.wrong, [], `${kind} must retain the exact legal FEN and move history through persistent shifts`);
        assert.deepEqual(stats.held, [], `${kind} must follow each shifted move within 300ms without waiting for realignment`);
    }
});
