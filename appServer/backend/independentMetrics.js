import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { metricFlags } from './independentSettings.js';

const backend = path.dirname(fileURLToPath(import.meta.url));
const flags = ['renderOnExternalSite', ...metricFlags];
const drawingFlags = flags.filter(key => !['renderOnExternalSite', 'renderSquareAsDots'].includes(key));

// Keep this allowlist in sync with the browser modules' imports and packaging.
export const metricBrowserFiles = [
    'app/assets/js/BoardAnalyzer.js', 'app/assets/js/PieceEvaluator.js', 'app/assets/js/FairyAnalysis.js',
    'app/assets/js/instance/metricGeometry.js', 'app/assets/js/instance/tacticalVision.js', 'app/assets/js/instance/engineWorker.js',
    'app/assets/js/misc/captureExchange.js', 'app/assets/js/misc/variantAttacks.js',
    'app/assets/js/misc/variantPosition.js', 'app/assets/js/misc/variantSpeech.js',
    'app/assets/js/misc/moveNotation.js', 'app/assets/js/misc/fusionIdentity.js',
    'app/assets/js/gui/stats.js', 'app/assets/js/gui/elementDeclarations.js',
    'app/assets/engines/libraries/chessjs/chess.js', 'app/assets/engines/Fusion/identity.js',
    'app/assets/engines/lc0/worker-tree.js', 'app/assets/engines/text-files.js',
    ...['stockfishWorker.js', 'stockfish.js', 'stockfish.worker.js', 'stockfish.wasm']
        .map(name => `app/assets/engines/fairy-stockfish-nnue.wasm/${name}`)
];

function normalizeInput(input) {
    if(typeof input?.fen !== 'string' || !input.fen.length || input.fen.length > 16384
        || !['w', 'b'].includes(input.playerColor)
        || typeof input.variant !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.variant))
        throw new Error('Invalid independent metric position.');
    const squareSize = input.squareSize ?? 100;
    if(!Number.isFinite(squareSize) || squareSize <= 0 || squareSize > 20000)
        throw new Error('Invalid independent metric square size.');
    const settings = Object.fromEntries(flags.map(key => [key, input.settings?.[key] === true]));
    settings.renderVisionSide = ['both', 'own', 'enemy'].includes(input.settings?.renderVisionSide)
        ? input.settings.renderVisionSide : 'both';
    return { fen: input.fen, playerColor: input.playerColor, variant: input.variant, settings, squareSize,
        useChess960: input.useChess960 === true, variantText: typeof input.variantText === 'string' ? input.variantText : '' };
}

/**
 * Independent, lazy analysis lane. update resolves the final shapes; onShapes
 * also receives attack maps immediately, before counterfactual piece searches.
 * Superseded updates resolve []; only current failures reject and call report.
 */
export class IndependentMetrics {
    constructor({ report = error => console.warn('[IndependentMetrics]', error),
        createTransport = createHiddenMetricsTransport, timeout = 300000 } = {}) {
        this.report = report;
        this.createTransport = createTransport;
        this.timeout = timeout;
        this.revision = 0;
        this.shapes = [];
    }

    publish(shapes) {
        clearTimeout(this.retentionTimer);
        this.retentionTimer = null;
        this.retained = false;
        this.shapes = shapes;
        try { this.onShapes?.(shapes); }
        catch(error) { this.report(error); }
    }

    retain() {
        if(!this.shapes.length) { this.publish([]); return; }
        this.retained = true;
        if(this.retentionTimer) return;
        this.retentionTimer = setTimeout(() => this.publish([]), 2000);
    }

    update(input, onShapes) {
        if(this.closed) return Promise.resolve([]);
        this.onShapes = onShapes;
        let normalized;
        try { normalized = normalizeInput(input); }
        catch(error) {
            this.clear();
            this.report(error);
            return Promise.reject(error);
        }
        const key = JSON.stringify(normalized);
        if(this.key === key) {
            if(!this.retained && !this.pending?.retained) this.publish(this.shapes);
            return this.pending?.promise || Promise.resolve(this.shapes);
        }
        const retained = this.retained && this.shapes.length > 0;
        this.cancel();
        this.key = key;
        if(!normalized.settings.renderOnExternalSite || !drawingFlags.some(flag => normalized.settings[flag])) {
            this.publish([]);
            return Promise.resolve([]);
        }
        if(retained) {
            // A confirmed board keeps its last complete paint until the next one is ready.
            clearTimeout(this.retentionTimer);
            this.retentionTimer = null;
        } else this.publish([]);
        const revision = this.revision;
        const pending = { revision, retained };
        pending.promise = new Promise((resolve, reject) => Object.assign(pending, { resolve, reject }));
        this.pending = pending;
        pending.timer = setTimeout(() => this.fail(new Error('Independent metric analysis timed out.')), this.timeout);
        if(!this.loading) {
            this.loading = Promise.resolve().then(() => this.createTransport({
                onMessage: message => this.receive(message), onFailure: error => this.fail(error)
            }));
        }
        const loading = this.loading;
        loading.then(transport => {
            if(this.closed) { transport.close(); return; }
            this.transport = transport;
            if(this.pending === pending) transport.request(normalized, revision);
        }).catch(error => {
            if(this.pending === pending) this.fail(error);
            else if(!this.closed && this.loading === loading) this.loading = null;
        });
        return pending.promise;
    }

    receive(message) {
        const pending = this.pending;
        if(!pending || message.revision !== pending.revision) return;
        if(message.error) { this.fail(new Error(message.error)); return; }
        if(Array.isArray(message.shapes) && (!pending.retained || message.done))
            this.publish(message.shapes);
        if(message.done && this.pending === pending) {
            clearTimeout(pending.timer);
            this.pending = null;
            pending.resolve(this.shapes);
        }
    }

    fail(error) {
        const pending = this.pending;
        if(!pending) {
            if(!this.closed) {
                this.key = null;
                this.release();
                this.report(error);
            }
            return;
        }
        clearTimeout(pending.timer);
        this.pending = null;
        this.key = null;
        // Keep already-computed attack maps visible when contributions fail.
        this.release();
        this.report(error);
        pending.reject(error);
    }

    cancel() {
        this.revision++;
        if(this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.resolve([]);
            this.pending = null;
        }
        this.transport?.cancel(this.revision);
    }

    clear({ retain = false } = {}) {
        this.cancel();
        this.key = null;
        if(retain) this.retain();
        else this.publish([]);
    }

    release() {
        const loading = this.loading;
        this.loading = null;
        this.transport = null;
        loading?.then(transport => transport.close()).catch(() => {});
    }

    close() {
        this.closed = true;
        this.clear();
        this.release();
        this.onShapes = null;
    }
}

export async function createHiddenMetricsTransport({ onMessage, onFailure }) {
    const { app, BrowserWindow } = await import('electron');
    const sharedRoot = app.isPackaged ? path.join(process.resourcesPath, 'acas') : path.resolve(backend, '..', '..');
    const prefix = `/${randomUUID()}/`;
    const files = new Map(metricBrowserFiles.map(file => [file, path.join(sharedRoot, ...file.split('/'))]));
    files.set('renderer.html', path.resolve(backend, '..', 'ui', 'independentMetrics.html'));
    files.set('renderer.js', path.resolve(backend, '..', 'ui', 'independentMetricsRenderer.js'));
    let origin, win, closed = false, started = false;
    const server = createServer((request, response) => {
        let pathname;
        try { pathname = new URL(request.url, 'http://localhost').pathname; }
        catch { response.writeHead(400).end(); return; }
        const file = pathname.startsWith(prefix) ? files.get(pathname.slice(prefix.length)) : null;
        if(!['GET', 'HEAD'].includes(request.method) || request.headers.host !== new URL(origin).host || !file) {
            response.writeHead(404).end();
            return;
        }
        response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Security-Policy',
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'none'");
        response.setHeader('Content-Type', file.endsWith('.html') ? 'text/html; charset=utf-8'
            : file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8');
        const stream = createReadStream(file);
        stream.on('error', () => {
            if(!response.headersSent) response.writeHead(404);
            response.end();
        });
        if(request.method === 'HEAD') { stream.destroy(); response.end(); }
        else stream.pipe(response);
    });
    const close = () => {
        if(closed) return;
        closed = true;
        if(win && !win.isDestroyed()) win.destroy();
        server.close();
        server.closeAllConnections();
    };
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        origin = `http://127.0.0.1:${server.address().port}`;
        win = new BrowserWindow({
            show: false, skipTaskbar: true,
            webPreferences: {
                preload: path.join(backend, 'independentMetricsPreload.cjs'),
                partition: `acas-independent-metrics-${randomUUID()}`,
                contextIsolation: true, sandbox: true, nodeIntegration: false,
                backgroundThrottling: false, webSecurity: true
            }
        });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', event => event.preventDefault());
        win.webContents.on('render-process-gone', () => {
            if(!closed) {
                onFailure(new Error('Independent metric renderer stopped.'));
                close();
            }
        });
        win.on('unresponsive', () => {
            if(!closed) {
                onFailure(new Error('Independent metric renderer stopped responding.'));
                close();
            }
        });
        const ready = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Independent metric renderer did not initialize.')), 15000);
            win.webContents.on('ipc-message', (event, channel, message) => {
                if(closed || event.senderFrame !== win.webContents.mainFrame || channel !== 'independentMetricsResult') return;
                if(message.ready) { clearTimeout(timer); started = true; resolve(); }
                else if(!started && message.error) { clearTimeout(timer); reject(new Error(message.error)); }
                else onMessage(message);
            });
            win.once('closed', () => {
                clearTimeout(timer);
                if(!started) reject(new Error('Independent metric renderer closed before initialization.'));
                else if(!closed) {
                    onFailure(new Error('Independent metric renderer closed.'));
                    close();
                }
            });
        });
        // Reject handler must be installed before a load failure can close the window.
        ready.catch(() => {});
        await win.loadURL(`${origin}${prefix}renderer.html`);
        await ready;
        return {
            request(input, revision) { if(!closed) win.webContents.send('independentMetricsRequest', { input, revision }); },
            cancel(revision) { if(!closed) win.webContents.send('independentMetricsRequest', { revision, cancel: true }); },
            close
        };
    } catch(error) { close(); throw error; }
}
