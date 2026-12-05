import { app, BrowserWindow, dialog, screen, systemPreferences } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { ScreenOverlayManager } from './screenOverlayManager.js';
import { CaptureBoardResolver } from './captureBoardResolver.js';
import { CaptureBoardHost } from './captureBoardHost.js';
import { ScreenOverlayInput } from './screenOverlayInput.js';
import { DesktopBoardReader } from './desktopBoardReader.js';
import { normalizeOverlay, overlayBounds } from './screenOverlayProtocol.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const requireDesktopReadingApproval = false;
const overlayPage = path.resolve(root, '..', 'ui', 'screenOverlay.html');
const ozone = app.commandLine.getSwitchValue('ozone-platform');
const ozoneHint = app.commandLine.getSwitchValue('ozone-platform-hint');
const nativeWayland = process.platform === 'linux' && (ozone === 'wayland'
    || (ozone !== 'x11' && ozoneHint !== 'x11' && process.env.XDG_SESSION_TYPE === 'wayland'));
const visionPath = app.isPackaged
    ? path.join(process.resourcesPath, 'screen-board', 'js', 'screenBoard', 'vision.js')
    : path.resolve(root, '..', '..', 'app', 'assets', 'js', 'screenBoard', 'vision.js');

let captureHost;
let desktopReading = false;
const getCaptureHost = () => captureHost ??= new CaptureBoardHost(pathToFileURL(visionPath).href);
const captureResolver = new CaptureBoardResolver({ processBatch: requests => {
    return getCaptureHost().process(requests);
} });
export const desktopBoardReader = new DesktopBoardReader({
    authorize: async (_client, signal) => {
        if(!requireDesktopReadingApproval) return true;
        const serverPage = pathToFileURL(path.resolve(root, '..', 'ui', 'index.html')).href;
        const parent = BrowserWindow.getAllWindows().find(win => !win.isDestroyed()
            && win.webContents.getURL() === serverPage);
        if(!parent) throw new Error('Open the local server window to approve desktop reading.');
        const { response } = await dialog.showMessageBox(parent, {
            type: 'question', title: 'Desktop chessboard reading',
            message: 'Allow this GUI connection to read chessboards from your displays?',
            detail: 'Only allow this if you just enabled Read screen with server in your GUI. '
                + 'The connection will receive chess positions and board geometry, never screenshots. '
                + 'Access ends when reading stops or the GUI disconnects.',
            buttons: ['Deny', 'Allow'], defaultId: 0, cancelId: 0, noLink: true, signal
        });
        return response === 1;
    },
    capture: (id, exclusion, gesture) => getCaptureHost().process([], id, exclusion, gesture),
    getGesture: client => screenOverlayInput.readerGesture(client),
    confirmDrop: (client, drop) => screenOverlays.confirmDrop(client, drop),
    excludeBounds: geometry => overlayBounds(normalizeOverlay({
        instanceId: 'desktop-gui', visible: false, geometry, orientation: 'w', dimensions: [8, 8], shapes: []
    }).geometry, screen, process.platform),
    unsupported: nativeWayland ? 'Desktop screen reading is unavailable on native Wayland. Run Electron under X11/XWayland.' : null,
    send: (client, type, msg) => {
        if(client.readyState === 1) client.send(JSON.stringify({ type, msg }));
    },
    onInputChange: () => screenOverlayInput.sync(),
    onActive: active => {
        desktopReading = active;
        if(!active) screenOverlayInput.forgetReader();
        if(process.platform === 'win32')
            for(const entries of screenOverlays.clients.values())
                for(const { window, snapshot } of entries.values())
                    if(!window.isDestroyed()) window.setContentProtection(active || snapshot.geometry.browser === 'capture');
    }
});
let nativeKeyCodes;
// The engine runner loads these rules anyway. Until then every click pair may be a move.
let screenMoveFits = () => true;
import('./independentPicks.js').then(picks => { screenMoveFits = picks.screenMoveFits; }).catch(() => {});
export const screenOverlayInput = new ScreenOverlayInput({
    shouldIgnoreShortcuts: () => BrowserWindow.getFocusedWindow() !== null,
    keepListening: () => Boolean(desktopBoardReader.run),
    getTargets: () => {
        const overlays = screenOverlays.inputTargets(), native = desktopBoardReader.inputTarget();
        if(!native) return overlays;
        const matches = t => t.readerId === native.readerId && t.client === native.client;
        const overlay = overlays.find(t => matches(t) && t.positionId === native.positionId);
        return [...overlays.filter(t => !matches(t)), { ...native, clear: drop => {
            if(!overlay) return;
            overlay.clear(drop);
            if(drop) desktopBoardReader.run.blockedDrop = { ...drop, expires: 0 };
        } }];
    },
    loadHook: async () => {
        if(process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false))
            throw new Error('Allow Accessibility for the Calculation Server to handle Ghost Script mouse and keyboard input.');
        const { uIOhook, UiohookKey } = await import('uiohook-napi');
        nativeKeyCodes = UiohookKey;
        return uIOhook;
    },
    keycodeForCode: code => nativeKeyCodes?.[code.replace(/^Key([A-Z])$/, '$1').replace(/^Digit([0-9])$/, '$1')],
    shortcutsUnsupported: nativeWayland ? 'Native shortcuts are unavailable on native Wayland.' : null,
    sendShortcut: (client, type, msg) => {
        if(client.readyState === 1) client.send(JSON.stringify({ type, msg }));
    },
    sendPress: (client, msg) => {
        try { client.send(JSON.stringify({ type: 'screenBoardPress', msg })); } catch {}
    },
    canMove: (fen, from, to) => screenMoveFits(fen, from, to),
    pointForEvent: event => process.platform === 'win32' ? screen.screenToDipPoint({ x: event.x, y: event.y })
        : process.platform === 'darwin' ? { x: event.x, y: event.y } : screen.getCursorScreenPoint(),
    reportError: error => console.error('Ghost Script native input is unavailable:', error.message)
});
app.on('before-quit', () => { desktopBoardReader.stop(); screenOverlayInput.close(); captureResolver.close(); captureHost?.close(); });

function createOverlayWindow(snapshot) {
    const win = new BrowserWindow({
        show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true,
        resizable: false, hasShadow: false, backgroundColor: '#00000000',
        webPreferences: {
            preload: path.join(root, 'screenOverlayPreload.cjs'),
            contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false
        }
    });
    win.setIgnoreMouseEvents(true);
    if(process.platform === 'win32' && (desktopReading || snapshot.geometry.browser === 'capture'))
        win.setContentProtection(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
        try {
            if(path.resolve(fileURLToPath(url)) === overlayPage) return;
        } catch {}
        event.preventDefault();
    });
    win.loadFile(overlayPage).catch(error => {
        if(!win.isDestroyed()) win.emit('screen-overlay-load-error', error);
    });
    return win;
}

const ditherSwitch = app.commandLine.hasSwitch('overlay-dither');
export const screenOverlays = new ScreenOverlayManager({
    createWindow: createOverlayWindow, screen, dither: ditherSwitch,
    onChange: () => screenOverlayInput.sync(),
    resolveCapture: (geometry, dimensions, latestGeometry, client) => geometry.readerId
        ? desktopBoardReader.boundsFor(client, geometry)
        : captureResolver.resolve(geometry, dimensions, latestGeometry),
    unsupported: nativeWayland ? 'Screen overlay is unavailable on native Wayland. Run Electron under X11/XWayland.' : null,
    report: (ws, msg) => {
        if(ws.readyState === 1) {
            try { ws.send(JSON.stringify({ type: 'screenOverlayStatus', msg })); } catch {}
        }
    }
});

// The --overlay-dither launch switch keeps solid pixels on regardless of the saved setting.
export function setOverlayDither(enabled) {
    screenOverlays.setDither(enabled === true || ditherSwitch);
}

export function reportOverlayCapabilities(ws) {
    screenOverlays.status(ws, { supported: !screenOverlays.unsupported,
        offsets: true,
        capture: true,
        desktopCapture: !nativeWayland,
        shortcuts: !nativeWayland,
        hover: true,
        presses: !nativeWayland,
        ...(screenOverlays.unsupported ? { error: screenOverlays.unsupported } : {}) });
}
