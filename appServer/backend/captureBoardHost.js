import { BrowserWindow, desktopCapturer, ipcMain, screen, session, systemPreferences } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const page = path.resolve(root, '..', 'ui', 'captureBoard.html');

// DesktopCapturer thumbnails block Electron's main thread on some desktops.
// Enumerate source IDs without thumbnails, then keep video and pixels entirely
// in an isolated hidden renderer. Only references and matched bounds cross IPC.
export class CaptureBoardHost {
    constructor(visionUrl) {
        this.visionUrl = visionUrl;
        this.dirty = true;
        this.invalidate = () => { this.dirty = true; };
        for(const event of ['display-added', 'display-removed', 'display-metrics-changed'])
            screen.on(event, this.invalidate);
        ipcMain.handle('captureBoardSource', (event, id) => {
            if(event.sender !== this.window?.webContents || event.senderFrame !== this.window.webContents.mainFrame
                || !this.sources?.some(source => source.id === id)) throw new Error('Rejected screen capture source request.');
            this.selectedSource = id;
        });
    }

    process(requests, readerId, exclusion, gesture) {
        const next = (this.processing ?? Promise.resolve()).then(() => this.processNext(requests, readerId, exclusion, gesture));
        // Callers receive the rejection, but it must not poison the next queued batch.
        this.processing = next.catch(() => {});
        return next;
    }

    async processNext(requests, readerId, exclusion, gesture) {
        if(this.closed) throw Object.assign(new Error('Screen capture is closed.'), { screenBoardCode: 'captureClosed' });
        clearTimeout(this.idleTimer);
        if(process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen')))
            throw Object.assign(new Error('Allow Screen Recording for the Calculation Server in macOS settings.'),
                { screenBoardCode: 'screenPermission' });
        if(this.dirty) {
            this.dirty = false;
            try {
                this.sources = await desktopCapturer.getSources({
                    types: ['screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false
                });
            } catch(error) { this.dirty = true; throw error; }
        }
        if(this.closed) throw Object.assign(new Error('Screen capture is closed.'), { screenBoardCode: 'captureClosed' });
        const displays = screen.getAllDisplays().flatMap(display => {
            const source = this.sources.find(source => source.display_id === String(display.id));
            return source ? [{ id: display.id, bounds: display.bounds, scaleFactor: display.scaleFactor, sourceId: source.id }] : [];
        });
        if(!displays.length) {
            this.dirty = true;
            throw Object.assign(new Error('No display images available. Check screen recording permissions.'),
                { screenBoardCode: 'noDisplays' });
        }
        await this.ready();
        return new Promise((resolve, reject) => {
            this.pending = { resolve, reject };
            this.requestTimer = setTimeout(() => this.release(Object.assign(new Error('Screen capture did not respond.'),
                { screenBoardCode: 'captureTransient' })), 5000);
            this.window.webContents.send('captureBoardRequest', { requests, displays, visionUrl: this.visionUrl, readerId, exclusion, gesture });
        });
    }

    ready() {
        if(this.loading) return this.loading;
        const captureSession = session.fromPartition('acas-screen-matching');
        captureSession.setDisplayMediaRequestHandler((request, callback) => {
            const source = this.sources?.find(source => source.id === this.selectedSource);
            callback(request.frame === this.window?.webContents.mainFrame && source ? { video: source } : {});
        });
        const win = this.window = new BrowserWindow({
            show: false, skipTaskbar: true,
            webPreferences: { partition: 'acas-screen-matching', preload: path.join(root, 'captureBoardPreload.cjs'),
                contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false }
        });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', event => event.preventDefault());
        win.webContents.on('render-process-gone', () => {
            if(this.window === win) this.release(Object.assign(new Error('Screen capture renderer stopped.'),
                { screenBoardCode: 'captureTransient' }));
        });
        win.on('unresponsive', () => {
            if(this.window === win) this.release(Object.assign(new Error('Screen capture renderer stopped responding.'),
                { screenBoardCode: 'captureTransient' }));
        });
        win.webContents.on('ipc-message', (event, channel, message) => {
            if(this.window !== win || channel !== 'captureBoardResult'
                || event.senderFrame !== win.webContents.mainFrame || !this.pending) return;
            clearTimeout(this.requestTimer);
            const pending = this.pending;
            this.pending = null;
            if(message.error) {
                const error = Object.assign(new Error(message.error),
                    message.errorCode === 'captureTransient' ? { screenBoardCode: 'captureTransient' } : {});
                pending.reject(error);
                if(error.screenBoardCode === 'captureTransient') {
                    this.release(error);
                    return;
                }
            } else pending.resolve(message);
            this.idleTimer = setTimeout(() => this.release(), 1500);
        });
        this.loading = win.loadFile(page).catch(error => {
            if(this.window === win) this.release(error);
            throw error;
        });
        return this.loading;
    }

    release(error = new Error('Screen capture stopped.')) {
        clearTimeout(this.requestTimer);
        clearTimeout(this.idleTimer);
        this.pending?.reject(error);
        this.pending = null;
        const win = this.window;
        this.window = this.loading = null;
        if(win && !win.isDestroyed()) win.destroy();
    }

    close() {
        this.closed = true;
        this.release();
        ipcMain.removeHandler('captureBoardSource');
        for(const event of ['display-added', 'display-removed', 'display-metrics-changed'])
            screen.removeListener(event, this.invalidate);
    }
}
