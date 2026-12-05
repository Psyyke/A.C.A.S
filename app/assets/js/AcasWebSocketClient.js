import { updateEnginesList } from './gui/externalEngine.js';
import { externalEngineServerPortInput as serverPortInput } from './gui/elementDeclarations.js';
import { reportServerVersion } from './gui/serverVersion.js';
import { screenBoardText, screenBoardStrings } from './screenBoard/translations.js';

const SERVER_PORT_STORAGE_KEY = 'acasExternalEngineServerPort';
const DEFAULT_SERVER_PORT = 2800;
const screenOverlaySnapshots = new Map();
const ghostInput = document.querySelector('input[data-key="isUserscriptGhost"]');
const screenOverlayInput = document.querySelector('input[data-key="ghostScreenOverlay"]');
const desktopCaptureInput = document.querySelector('input[data-key="ghostScreenCapture"]');
const desktopCaptureStatus = document.querySelector('#ghost-screen-reader-status');
const screenOffsetXInput = document.querySelector('input[data-key="ghostScreenOffsetX"]');
const screenOffsetYInput = document.querySelector('input[data-key="ghostScreenOffsetY"]');
const screenOverlayStatus = document.querySelector('#ghost-screen-overlay-status');
const mobileDevice = navigator.userAgentData?.mobile === true
    || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let screenOverlaySupported = null;
let screenOverlayOffsetsSupported = false;
let screenOverlayCaptureSupported = false;
let screenOverlayHoverSupported = false;
let screenBoardPressesSupported = false;
let screenBoardPressesSent = false;
let screenOverlayStatusMessage = '';
let screenOverlayStatusCode = null;
let screenOverlayStatusDetail = '';
let screenOverlayStatusTimer = null;
let screenOverlayCapabilitiesRequested = false;
let screenOverlayStatusText = { key: 'inactive', fallback: 'Turn on Ghost Script and the local server.' };
const screenOverlayDeliveryErrors = new Set();
let desktopCaptureSupported = null;
let desktopCaptureUnsupportedReason = '';
let desktopCaptureRequested = false;
let desktopCaptureTimer;
let desktopCaptureExclusionTimer;
let desktopCaptureExclusionKey;
let desktopCaptureGeneration = 0;
let desktopCaptureSession = null;
let desktopCaptureState = { key: 'serverSearching' };
let nativeShortcutsSupported = false;
let nativeShortcutKey = null;
let nativeShortcutSyncTimer;
let nativeShortcutLeaseTimer;
let nativeShortcutError = '';
let screenBoardSessionCount = 0;

// A global hook cannot see text fields in other apps, so it only runs while a screen
// session needs it. Userscript pages keep their own page-aware listeners.
function isNativeShortcutsWanted() {
    return !mobileDevice && screenBoardSessionCount > 0;
}

function publishNativeShortcutOwnership() {
    const actions = [...SERVER_INPUT_ACTIONS];
    for(const { instance } of window.AcasInstances || []) {
        if(instance?.instanceClosed || instance?.CommLink?.session) continue;
        const send = instance?.CommLink?.commands?.updateServerInputActions;
        if(send) Promise.resolve(send(actions)).catch(error => console.warn('[Native shortcuts] Ownership update failed:', error));
    }
}

function setNativeShortcutActions(actions) {
    SERVER_INPUT_ACTIONS.clear();
    for(const action of actions)
        if(['instanceRestart', 'concealAssistance'].includes(action)) SERVER_INPUT_ACTIONS.add(action);
    publishNativeShortcutOwnership();
    clearInterval(nativeShortcutLeaseTimer);
    if(SERVER_INPUT_ACTIONS.size)
        nativeShortcutLeaseTimer = setInterval(publishNativeShortcutOwnership, 1000);
}

function resetNativeShortcuts() {
    clearTimeout(nativeShortcutSyncTimer);
    nativeShortcutsSupported = false;
    nativeShortcutKey = null;
    nativeShortcutError = '';
    setNativeShortcutActions([]);
}

function syncNativeShortcuts() {
    if(ws.socket?.readyState !== WebSocket.OPEN) return;
    const bindings = {};
    if(isNativeShortcutsWanted() && nativeShortcutsSupported) {
        for(const listener of ACTIVE_INPUT_LISTENERS) {
            if(['instanceRestart', 'concealAssistance'].includes(listener.listenerType)
                && !listener.targetValue.startsWith('Interact'))
                bindings[listener.listenerType] = listener.targetValue;
        }
    }
    const key = JSON.stringify(bindings);
    if(key === nativeShortcutKey || !nativeShortcutsSupported) return;
    nativeShortcutKey = key;
    ws.socket.send(JSON.stringify({ type: 'screenShortcutControl', msg: bindings }));
}

// Screen boards have no page pointer, so Moves On Demand asks the server for their square presses.
function syncScreenBoardPresses() {
    if(ws.socket?.readyState !== WebSocket.OPEN || !screenBoardPressesSupported) return;
    const enabled = isNativeShortcutsWanted();
    if(enabled === screenBoardPressesSent) return;
    screenBoardPressesSent = enabled;
    ws.socket.send(JSON.stringify({ type: 'screenPressControl', msg: { enabled } }));
}

function isDesktopCaptureEnabled() {
    return Boolean((window.ACAS_SCREENSHARE_ONLY || ghostInput?.checked) && desktopCaptureInput?.checked);
}

function stopDesktopCaptureSession() {
    clearInterval(desktopCaptureExclusionTimer);
    desktopCaptureGeneration++;
    desktopCaptureSession?.then(session => session?.close());
    desktopCaptureSession = null;
}

function updateDesktopCaptureExclusion(force = false) {
    if(!isDesktopCaptureEnabled() || !desktopCaptureRequested || ws.socket?.readyState !== WebSocket.OPEN) return;
    const exclusion = document.hidden ? null : {
        browser: /Firefox\//.test(navigator.userAgent) ? 'firefox' : 'chromium',
        screenX: window.screenX, screenY: window.screenY,
        outerWidth: window.outerWidth, outerHeight: window.outerHeight,
        innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: window.devicePixelRatio,
        mozInnerScreenX: window.mozInnerScreenX, mozInnerScreenY: window.mozInnerScreenY,
        rect: { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
    };
    const exclusionSoft = Boolean(exclusion) && !document.hasFocus();
    const key = JSON.stringify([exclusion, exclusionSoft]);
    if(!force && desktopCaptureExclusionKey === key) return;
    desktopCaptureExclusionKey = key;
    ws.socket.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: true, exclusion, exclusionSoft } }));
}

for(const event of ['focus', 'blur']) window.addEventListener?.(event, () => updateDesktopCaptureExclusion());

function ensureDesktopCaptureSession() {
    if(desktopCaptureSession) return desktopCaptureSession;
    const generation = desktopCaptureGeneration;
    desktopCaptureSession = import('./screenBoard/session.js').then(({ ScreenBoardSession }) => {
        if(generation !== desktopCaptureGeneration || !isDesktopCaptureEnabled()) return null;
        return new ScreenBoardSession(reason => {
            if(reason === 'instanceFailed') toast.error(screenBoardText(reason));
            if(desktopCaptureInput.checked) desktopCaptureInput.click();
        });
    }).catch(error => {
        console.error('[Screen board] Server session failed:', error);
        desktopCaptureState = { key: 'serverFailed', error: error.message };
        if(ws.socket?.readyState === WebSocket.OPEN)
            ws.socket.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: false } }));
        renderScreenOverlayTranslations();
        return null;
    });
    return desktopCaptureSession;
}

function syncDesktopCapture() {
    if(!isDesktopCaptureEnabled()) {
        clearTimeout(desktopCaptureTimer);
        if(desktopCaptureRequested && ws.socket?.readyState === WebSocket.OPEN)
            ws.socket.send(JSON.stringify({ type: 'screenBoardControl', msg: { enabled: false } }));
        desktopCaptureRequested = false;
        stopDesktopCaptureSession();
    } else if(ws.socket?.readyState === WebSocket.OPEN) {
        if(desktopCaptureSupported === false) desktopCaptureState = desktopCaptureUnsupportedReason
            ? { key: 'serverFailed', error: desktopCaptureUnsupportedReason } : { key: 'serverUpdate' };
        else if(desktopCaptureSupported && !desktopCaptureRequested) {
            desktopCaptureRequested = true;
            desktopCaptureState = { key: 'serverSearching' };
            ensureDesktopCaptureSession();
            updateDesktopCaptureExclusion(true);
            desktopCaptureExclusionTimer = setInterval(updateDesktopCaptureExclusion, 500);
        }
    }
    renderScreenOverlayTranslations();
}

function isScreenOverlayEnabled() {
    return Boolean((window.ACAS_SCREENSHARE_ONLY || ghostInput?.checked) && screenOverlayInput?.checked);
}

function getScreenOverlayOffset() {
    const read = input => {
        if(!input) return 0;
        if(input.value.trim() === '') return null;
        const value = Number(input.value);
        return Number.isInteger(value) && value >= -1000 && value <= 1000 ? value : null;
    };
    const x = read(screenOffsetXInput), y = read(screenOffsetYInput);
    return x === null || y === null ? null : { x, y };
}

function renderScreenOverlayTranslations() {
    const translations = typeof TRANS_OBJ === 'undefined' ? null : TRANS_OBJ?.ghostScreen;
    const configTranslations = typeof FULL_TRANS_OBJ === 'undefined' ? null : FULL_TRANS_OBJ?.configTranslations;
    const title = document.querySelector('#ghost-floaty-title');
    const subtitle = document.querySelector('#ghost-floaty-subtitle');
    const direction = typeof FULL_TRANS_OBJ === 'undefined' ? 'auto' : FULL_TRANS_OBJ?.textDirection ?? 'auto';
    if(title) {
        title.dir = direction;
        const text = configTranslations?.isUserscriptGhost?.[0] ?? 'Ghost Script';
        if(title.textContent !== text) title.textContent = text;
    }
    if(subtitle) {
        subtitle.dir = direction;
        const text = translations?.tagline ?? 'Finetune your ghostly experience';
        if(subtitle.textContent !== text) subtitle.textContent = text;
    }
    if(screenOverlayStatus) {
        const { key, fallback, detail } = screenOverlayStatusText;
        const text = translations?.[key] ?? fallback;
        screenOverlayStatus.dir = direction;
        const translatedDetail = detail && screenOverlayStatusCode && Object.hasOwn(screenBoardStrings, screenOverlayStatusCode)
            ? screenBoardText(screenOverlayStatusCode, { error: screenOverlayStatusDetail }) : detail;
        const displayText = translatedDetail ? `${text} ${translatedDetail}` : text;
        if(screenOverlayStatus.textContent !== displayText) screenOverlayStatus.textContent = displayText;
    }
    if(desktopCaptureStatus) {
        desktopCaptureStatus.classList.toggle('hidden', !isDesktopCaptureEnabled());
        desktopCaptureStatus.dir = direction;
        desktopCaptureStatus.textContent = ws.socket?.readyState !== WebSocket.OPEN
            ? translations?.connecting ?? 'Connecting to the local server...'
            : screenBoardText(desktopCaptureState.key, { error: desktopCaptureState.errorCode
                && Object.hasOwn(screenBoardStrings, desktopCaptureState.errorCode)
                ? screenBoardText(desktopCaptureState.errorCode) : desktopCaptureState.error });
    }
}

function setScreenOverlayStatus(key, fallback, detail = '') {
    screenOverlayStatusText = { key, fallback, detail };
    renderScreenOverlayTranslations();
}

document.addEventListener('acas-translations-updated', renderScreenOverlayTranslations);
document.addEventListener('visibilitychange', () => updateDesktopCaptureExclusion());

function externalEnginesNeeded() {
    return Object.values(IS_EXTERNAL_ENGINE_SETTING_ACTIVE).some(Boolean)
        || Boolean(window.AcasInstances?.some(({ instance }) => !instance?.instanceClosed
            && Object.values(instance?.pV ?? {}).some(profile => profile.useExternalChessEngine)));
}

function externalServerNeeded() {
    return externalClosePending > 0 || isScreenOverlayEnabled() || isDesktopCaptureEnabled() || externalEnginesNeeded();
}

function isOverlayOnlyConnection() {
    return (isScreenOverlayEnabled() || isDesktopCaptureEnabled())
        && !externalEnginesNeeded();
}

function updateScreenOverlayStatus() {
    clearTimeout(screenOverlayStatusTimer);
    if(!isScreenOverlayEnabled()) {
        setScreenOverlayStatus('inactive', 'Turn on Ghost Script and the local server.');
    } else if(ws.socket?.readyState !== WebSocket.OPEN) {
        setScreenOverlayStatus('connecting', 'Connecting to the local server...');
    } else if(!getScreenOverlayOffset()) {
        setScreenOverlayStatus('invalidOffset', 'Enter whole pixel offsets from -1000 to 1000.');
    } else if(screenOverlaySupported === null) {
        setScreenOverlayStatus('connecting', 'Connecting to the local server...');
        screenOverlayStatusTimer = setTimeout(() => {
            if(isScreenOverlayEnabled() && screenOverlaySupported === null)
                setScreenOverlayStatus('update', 'Update the local server and reconnect.');
        }, 4000);
    } else if(screenOverlayDeliveryErrors.size) {
        setScreenOverlayStatus('paused', 'Screen overlay paused. Too many drawings or server busy.');
    } else if(screenOverlaySupported && !screenOverlayOffsetsSupported
        && Object.values(getScreenOverlayOffset()).some(Boolean)) {
        setScreenOverlayStatus('update', 'Update the local server and reconnect.');
    } else if(screenOverlaySupported) {
        if(screenOverlayStatusMessage)
            setScreenOverlayStatus('unavailable', 'Screen overlay unavailable.', screenOverlayStatusMessage);
        else setScreenOverlayStatus('available', 'Screen overlay available.');
    } else {
        setScreenOverlayStatus('unavailable', 'Screen overlay unavailable.', screenOverlayStatusMessage);
    }
}

class AcasWebSocketClient {
    constructor(onEvent = null) {
        const configuredPort = Number(localStorage.getItem(SERVER_PORT_STORAGE_KEY));
        this.port = Number.isInteger(configuredPort) && configuredPort >= 1 && configuredPort <= 65535
            ? configuredPort : DEFAULT_SERVER_PORT;
        this.url = `ws://localhost:${this.port}`;
        this.socket = null;
        this.onEvent = onEvent;
        this.reconnectionAttempts = 0;
        this.reconnectTimer = null;
    }

    setPort(port, reconnect = false) {
        if(!Number.isInteger(port) || port < 1 || port > 65535) return false;
        if(this.port === port) {
            if(reconnect) this.connect();
            return true;
        }

        this.disconnect();
        this.port = port;
        this.url = `ws://localhost:${port}`;
        this.reconnectionAttempts = 0;
        if(reconnect) this.connect();
        return true;
    }

    _emit(type, data = null) {
        if(typeof this.onEvent === 'function') {
            this.onEvent(type, data);
        }
    }

    askEngines() {
        this.send({ "type": "getEngines" });
    }

    connect() {
        if(this.socket && (this.socket.readyState === WebSocket.CONNECTING || this.socket.readyState === WebSocket.OPEN))
            return;

        if(this === ws && !externalServerNeeded()) return;
        clearTimeout(this.reconnectTimer);
        const socket = this.socket = new WebSocket(this.url);
        let versionReported = false;

        this.socket.onopen = () => {
            if(this.socket !== socket) return;
            this.reconnectionAttempts = 0;

            this._emit('open', { status: 'Connected', url: this.url });

            window.wsConnectionOpen = true;

            this.askEngines();
            if(isScreenOverlayEnabled() || isDesktopCaptureEnabled() || isNativeShortcutsWanted()) requestScreenOverlayCapabilities();
        };

        this.socket.onmessage = (event) => {
            if(this.socket !== socket) return;
            let payload;
            try {
                payload = JSON.parse(event.data);
            } catch (e) {
                payload = event.data;
            }
            if(this === ws && !versionReported && ['serverInfo', 'enginesList'].includes(payload?.type)) {
                try {
                    localStorage.setItem('acasLocalServerConnected', 'true');
                } catch(error) {
                    console.warn('Could not remember the local server connection', error);
                }
                document.dispatchEvent(new Event('acas-local-server-connected'));
            }
            if(payload?.type === 'serverInfo') {
                versionReported = true;
                reportServerVersion(payload.version);
            } else if(!versionReported && payload?.type === 'enginesList') {
                versionReported = true;
                reportServerVersion(null);
            }
            this._emit('message', payload);
        };

        this.socket.onclose = (event) => {
            if(this.socket !== socket) return;
            window.wsConnectionOpen = false;
            if(this === ws) resetNativeShortcuts();

            const shouldReconnect = externalServerNeeded()
                && ws === this // global var set at the bottom of this file
                && this.socket && this.socket.readyState !== WebSocket.OPEN; // is still not connected

            if(this.reconnectionAttempts === 0 && shouldReconnect)
                this._emit('close', { status: 'Disconnected' });

            if(!shouldReconnect)
                return;

            this.reconnectionAttempts += 1;

            if(this.reconnectionAttempts < 9999) {
                // Back off between attempts so a refused connection doesn't busy-spin.
                const delay = Math.min(5000, this.reconnectionAttempts * 250);

                this.reconnectTimer = setTimeout(() => this.connect(), delay);
            }
        };

        this.socket.onerror = (error) => {
            if(this.socket !== socket) return;
            if(!isOverlayOnlyConnection()) console.warn('err', error);
            this._emit('error', error);
        };
    }

    async send(data, isCurrent = () => true) {
        const closingEngines = data?.type === 'closeEnginesByIdentifier' && this.socket?.readyState === WebSocket.OPEN;
        if(!isCurrent() || (this === ws && !externalServerNeeded() && !closingEngines)) return false;
        let socket = this.socket;
        if(!socket || socket.readyState !== WebSocket.OPEN) {
            console.warn("Connection missing. Attempting quick reconnect...");
            this.connect();
            socket = this.socket;

            try {
                await this._waitForOpen(2000);
            } catch (err) {
                console.error("Reconnection failed. Message dropped.");
                return false;
            }
        }

        if(!isCurrent()) return false;
        if(!socket || this.socket !== socket || socket.readyState !== WebSocket.OPEN) return false;
        const message = typeof data === 'object' ? JSON.stringify(data) : data;
        try {
            socket.send(message);
        } catch(error) {
            console.error("Could not send the message to the server:", error);
            return false;
        }
        this._emit('sent', data);
        return true;
    }

    _waitForOpen(timeoutMs) {
        const socket = this.socket;
        if(socket?.readyState === WebSocket.OPEN) return Promise.resolve();
        if(socket?.readyState !== WebSocket.CONNECTING) return Promise.reject(new Error('Connection closed'));
        return new Promise((resolve, reject) => {
            const finish = error => {
                clearTimeout(timeout);
                socket.removeEventListener('open', onOpen);
                socket.removeEventListener('close', onClose);
                socket.removeEventListener('error', onClose);
                if(error) reject(error);
                else resolve();
            };
            const onOpen = () => finish(this.socket === socket ? null : new Error('Connection replaced'));
            const onClose = () => finish(new Error('Connection closed'));
            const timeout = setTimeout(() => finish(new Error('Connection timed out')), timeoutMs);
            socket.addEventListener('open', onOpen);
            socket.addEventListener('close', onClose);
            socket.addEventListener('error', onClose);
        });
    }

    disconnect() {
        if(this === ws) flushExternalEngineCloses(this.socket);
        if(this === ws) { stopDesktopCaptureSession(); resetNativeShortcuts(); }
        clearTimeout(this.reconnectTimer);
        externalLaunchParams.clear();
        window.wsConnectionOpen = false;
        if(this.socket) {
            this.socket.close();
            this.socket = null;
        }
    }
}

const uciChannel = new BroadcastChannel(EXTERNAL_UCI_BROADCAST_NAME);
const statusChannel = new BroadcastChannel(EXTERNAL_STATUS_BROADCAST_NAME);
const externalCommandQueues = new Map();
const externalLaunchParams = new Map();
const externalEngineKeys = new Set();
let externalClosePending = 0;
let externalCloseQueue = Promise.resolve();

function flushExternalEngineCloses(socket) {
    if(socket?.readyState !== WebSocket.OPEN) return;
    for(const key of externalEngineKeys) {
        try {
            socket.send(JSON.stringify({
                type: 'closeEnginesByIdentifier', msg: { identifier: key, type: 'identifierKey' }
            }));
            externalEngineKeys.delete(key);
        } catch(error) {
            console.error('Could not close external engine before disconnect:', error);
        }
    }
}

const ws = new AcasWebSocketClient((type, data) => {
    const openText = TRANS_OBJ?.serverOpen ?? 'Connected to the server!';
    const closeText = TRANS_OBJ?.serverClose ?? `Couldn't connect to the external engine server!\n\nPlease install/start the server, trying to reconnect...`;
    const websocketErrorText = TRANS_OBJ?.websocketError ?? 'WebSocket error:';
    const unknownWebsocketErrorText = TRANS_OBJ?.unknownWebsocketError ?? 'Unknown error, maybe connection lost?';

    switch(type) {
        case 'open':
            resetNativeShortcuts();
            desktopCaptureSupported = null;
            desktopCaptureUnsupportedReason = '';
            desktopCaptureRequested = false;
            desktopCaptureState = { key: 'serverSearching' };
            externalLaunchParams.clear();
            screenOverlaySupported = null;
            screenOverlayOffsetsSupported = false;
            screenOverlayCaptureSupported = false;
            screenOverlayHoverSupported = false;
            screenBoardPressesSupported = false;
            screenBoardPressesSent = false;
            screenOverlayStatusMessage = '';
            screenOverlayStatusCode = null;
            screenOverlayStatusDetail = '';
            screenOverlayCapabilitiesRequested = false;
            updateScreenOverlayStatus();
            toast.success(`${openText}\n\n(${data.url})`, 2000);
            break;
        case 'close':
            clearTimeout(desktopCaptureTimer);
            desktopCaptureSupported = null;
            desktopCaptureRequested = false;
            stopDesktopCaptureSession();
            renderScreenOverlayTranslations();
            screenOverlaySupported = null;
            screenOverlayOffsetsSupported = false;
            screenOverlayCaptureSupported = false;
            screenOverlayHoverSupported = false;
            screenBoardPressesSupported = false;
            screenBoardPressesSent = false;
            screenOverlayCapabilitiesRequested = false;
            clearTimeout(screenOverlayStatusTimer);
            if(isScreenOverlayEnabled()) setScreenOverlayStatus('connecting', 'Connecting to the local server...');
            if(externalServerNeeded()) toast.message(closeText, 10000);
            break;
        case 'error':
            if(isOverlayOnlyConnection())
                setScreenOverlayStatus('unavailable', 'Screen overlay unavailable.');
            else console.error(websocketErrorText + ' ' + (data.message || unknownWebsocketErrorText));
            break;
        case 'message':
            const { type, msg } = data;

            switch(type) {
                case 'enginesList':
                    updateEnginesList(msg).catch(console.error);
                    break;
                case 'uci':
                    uciChannel.postMessage(msg);
                    break;
                case 'engineStatusUpdate':
                    externalLaunchParams.delete(JSON.stringify([msg.engineId, msg.profileName, msg.instanceId]));
                    statusChannel.postMessage(msg);
                    break;
                case 'screenOverlayStatus':
                    if(typeof msg?.supported === 'boolean') screenOverlaySupported = msg.supported;
                    if(typeof msg?.offsets === 'boolean') screenOverlayOffsetsSupported = msg.offsets;
                    if(typeof msg?.capture === 'boolean') screenOverlayCaptureSupported = msg.capture;
                    if(typeof msg?.offsets === 'boolean') {
                        screenOverlayHoverSupported = msg.hover === true;
                        screenBoardPressesSupported = msg.presses === true;
                        syncScreenBoardPresses();
                        nativeShortcutsSupported = msg.shortcuts === true;
                        syncNativeShortcuts();
                        clearTimeout(desktopCaptureTimer);
                        desktopCaptureSupported = msg.desktopCapture === true;
                        desktopCaptureUnsupportedReason = typeof msg.error === 'string' ? msg.error : '';
                        syncDesktopCapture();
                    }
                    screenOverlayStatusMessage = typeof msg?.error === 'string' ? msg.error
                        : msg?.supported === false && typeof msg?.message === 'string' ? msg.message : '';
                    screenOverlayStatusCode = typeof msg?.errorCode === 'string' ? msg.errorCode : null;
                    screenOverlayStatusDetail = typeof msg?.errorDetail === 'string' ? msg.errorDetail : '';
                    updateScreenOverlayStatus();
                    break;
                case 'screenBoardStatus':
                    if(!isDesktopCaptureEnabled() || !desktopCaptureRequested) break;
                    desktopCaptureState = msg?.error
                        ? { key: 'serverFailed', error: msg.error, errorCode: msg.errorCode }
                        : { key: msg?.locked ? 'serverReading' : 'serverSearching' };
                    if(!msg?.active) stopDesktopCaptureSession();
                    renderScreenOverlayTranslations();
                    break;
                case 'screenBoardEvent':
                    if(isDesktopCaptureEnabled() && desktopCaptureRequested) {
                        const generation = desktopCaptureGeneration;
                        ensureDesktopCaptureSession().then(session => {
                            if(generation === desktopCaptureGeneration) session?.receive(msg);
                        });
                    }
                    break;
                case 'screenShortcutStatus':
                    setNativeShortcutActions(msg?.active && Array.isArray(msg.actions) ? msg.actions.slice(0, 2) : []);
                    if(msg?.error && msg.retryAfter > 0) {
                        nativeShortcutKey = null;
                        clearTimeout(nativeShortcutSyncTimer);
                        nativeShortcutSyncTimer = setTimeout(syncNativeShortcuts, Math.min(2000, msg.retryAfter) + 50);
                    } else if(msg?.error && nativeShortcutError !== msg.error) {
                        nativeShortcutError = msg.error;
                        console.warn('[Native shortcuts]', msg.error);
                        toast.warning(msg.error, 6000);
                    }
                    break;
                case 'screenShortcut':
                    if(!Number.isFinite(msg?.date) || Math.abs(Date.now() - msg.date) > 2000) break;
                    if(document.hasFocus() && (document.activeElement?.isContentEditable
                        || document.activeElement?.matches?.('input, textarea, select'))) break;
                    HANDLE_INPUT_ACTION(msg.action, 'server');
                    break;
                case 'screenBoardPress':
                    if(typeof msg?.positionId === 'string' && /^[a-z]\d{1,2}$/.test(msg?.square))
                        document.dispatchEvent(new CustomEvent('acas-screen-board-press',
                            { detail: { positionId: msg.positionId, square: msg.square } }));
                    break;
            }

            break;
        case 'sent':
            //console.log('Sent message to A.C.A.S server:', data);

            break;
    }
});

if(serverPortInput) {
    serverPortInput.value = String(ws.port);
    serverPortInput.addEventListener('change', () => {
        const port = Number(serverPortInput.value);

        if(!serverPortInput.reportValidity() || !Number.isInteger(port) || port < 1 || port > 65535) {
            serverPortInput.value = String(ws.port);
            return;
        }

        localStorage.setItem(SERVER_PORT_STORAGE_KEY, String(port));
        ws.setPort(port, externalServerNeeded());
        updateScreenOverlayStatus();
    });
}

function requestScreenOverlayCapabilities() {
    if(ws.socket?.readyState !== WebSocket.OPEN || screenOverlayCapabilitiesRequested
        || screenOverlaySupported !== null && (!isDesktopCaptureEnabled() || desktopCaptureSupported !== null)) return;
    screenOverlayCapabilitiesRequested = true;
    ws.socket.send(JSON.stringify({ type: 'screenOverlayCapabilities' }));
    if(isDesktopCaptureEnabled()) {
        clearTimeout(desktopCaptureTimer);
        desktopCaptureTimer = setTimeout(() => {
            if(isDesktopCaptureEnabled() && desktopCaptureSupported === null) {
                desktopCaptureState = { key: 'serverUpdate' };
                renderScreenOverlayTranslations();
            }
        }, 4000);
    }
}

function updateScreenOverlayControls() {
    if(screenOverlayInput && mobileDevice) screenOverlayInput.checked = false;
    if(desktopCaptureInput && mobileDevice) desktopCaptureInput.checked = false;
    for(const [input, disabled] of [
        [screenOverlayInput, mobileDevice],
        [desktopCaptureInput, mobileDevice],
        [screenOffsetXInput, !screenOverlayInput?.checked],
        [screenOffsetYInput, !screenOverlayInput?.checked]
    ]) {
        if(!input) continue;
        input.disabled = disabled;
        const setting = input.closest('.custom-input');
        if(!setting) continue;
        setting.inert = disabled;
        setting.setAttribute('aria-disabled', String(disabled));
    }
}

function updateScreenOverlayConnection() {
    updateScreenOverlayControls();
    if(isScreenOverlayEnabled()) {
        updateScreenOverlayStatus();
        if(ws.socket?.readyState === WebSocket.OPEN) requestScreenOverlayCapabilities();
        else ws.connect();
    } else {
        if(ws.socket?.readyState === WebSocket.OPEN) {
            for(const snapshot of screenOverlaySnapshots.values())
                ws.socket.send(JSON.stringify({ type: 'screenOverlay', msg: { ...snapshot, visible: false } }));
        }
        screenOverlaySnapshots.clear();
        screenOverlayDeliveryErrors.clear();
        screenOverlayCapabilitiesRequested = false;
        updateScreenOverlayStatus();
        if(!externalServerNeeded()) ws.disconnect();
    }
    if(isDesktopCaptureEnabled()) {
        if(ws.socket?.readyState === WebSocket.OPEN) requestScreenOverlayCapabilities();
        else ws.connect();
    }
    // Sharing alone doesn't need the server, but can use shortcuts while another feature connects it.
    if(isNativeShortcutsWanted() && ws.socket?.readyState === WebSocket.OPEN) requestScreenOverlayCapabilities();
    syncNativeShortcuts();
    syncScreenBoardPresses();
    syncDesktopCapture();
}

updateScreenOverlayControls();
document.addEventListener('acas-input-listeners-changed', () => {
    clearTimeout(nativeShortcutSyncTimer);
    nativeShortcutSyncTimer = setTimeout(syncNativeShortcuts, 1100);
});
document.addEventListener('acas-screen-sessions-changed', event => {
    screenBoardSessionCount = event.detail;
    updateScreenOverlayConnection();
});
for(const input of [ghostInput, screenOverlayInput, desktopCaptureInput]) {
    input?.addEventListener('change', updateScreenOverlayConnection);
    input?.addEventListener('acas-value-set', updateScreenOverlayConnection);
}

function updateScreenOverlayOffsets() {
    updateScreenOverlayStatus();
    for(const snapshot of [...screenOverlaySnapshots.values()]) sendScreenOverlay(snapshot);
}

for(const input of [screenOffsetXInput, screenOffsetYInput]) {
    input?.addEventListener('input', updateScreenOverlayOffsets);
    input?.addEventListener('change', () => queueMicrotask(updateScreenOverlayOffsets));
    input?.addEventListener('acas-value-set', updateScreenOverlayOffsets);
}

export function sendScreenOverlay(snapshot) {
    if(!isScreenOverlayEnabled() || screenOverlaySupported !== true || ws.socket?.readyState !== WebSocket.OPEN) return false;
    if(snapshot.geometry?.browser === 'capture' && !screenOverlayCaptureSupported) {
        setScreenOverlayStatus('update', 'Update the local server and reconnect.');
        return false;
    }
    const offset = getScreenOverlayOffset();
    if(!offset || !screenOverlayOffsetsSupported && (offset.x || offset.y)) {
        if(screenOverlaySnapshots.has(snapshot.instanceId))
            ws.socket.send(JSON.stringify({ type: 'screenOverlay', msg: { ...snapshot, visible: false } }));
        updateScreenOverlayStatus();
        return false;
    }
    const message = JSON.stringify({ type: 'screenOverlay', msg: {
        ...snapshot, ...(screenOverlayOffsetsSupported ? { offset } : {}),
        // Older servers reject hoverSquare, so those hints simply stay hidden there.
        ...(screenOverlayHoverSupported || !snapshot.shapes?.some(shape => shape.hoverSquare) ? {} : {
            shapes: snapshot.shapes.map(({ hoverSquare, ...shape }) => hoverSquare ? { ...shape, display: 'none' } : shape)
        })
    } });
    if(new TextEncoder().encode(message).byteLength > 512 * 1024 || ws.socket.bufferedAmount > 512 * 1024) {
        clearScreenOverlay(snapshot.instanceId);
        screenOverlayDeliveryErrors.add(snapshot.instanceId);
        updateScreenOverlayStatus();
        return false;
    }
    if(screenOverlayDeliveryErrors.delete(snapshot.instanceId)) updateScreenOverlayStatus();
    screenOverlaySnapshots.set(snapshot.instanceId, snapshot);
    ws.socket.send(message);
    return true;
}

export function clearScreenOverlay(instanceId) {
    const snapshot = screenOverlaySnapshots.get(instanceId);
    if(snapshot && ws.socket?.readyState === WebSocket.OPEN)
        ws.socket.send(JSON.stringify({ type: 'screenOverlay', msg: { ...snapshot, visible: false } }));
    screenOverlaySnapshots.delete(instanceId);
    if(screenOverlayDeliveryErrors.delete(instanceId)) updateScreenOverlayStatus();
}

export function connectAcasToServer() {
    // A profile switching to external engines needs the list to pick its engine.
    if(ws.socket?.readyState === WebSocket.OPEN) ws.askEngines();
    else ws.connect();
}

export function disconnectAcasFromServer() {
    if(!externalServerNeeded()) ws.disconnect();
}

export function sendUciToExternalEngine(command, engineId, profileName, instanceId, isCurrent = () => true,
    { resumeEngineOptions = false, optionsInitialized = false, siteDomain } = {}) {
    if(typeof engineId !== 'string' || !engineId.trim()) return Promise.resolve(false);

    const key = JSON.stringify([engineId, profileName, instanceId]);
    const closing = externalCloseQueue;

    // Storage lookups/reconnection must not reorder position, go and stop.
    const operation = (externalCommandQueues.get(key) ?? Promise.resolve()).then(async () => {
        await closing;
        const shouldLoadLaunchParams = !externalLaunchParams.has(key) || command.trim() === 'uci';

        if(!isCurrent()) return false;

        // Launch parameters are only used when spawning, not for each position/go/stop.
        if(shouldLoadLaunchParams) {
            const params = await GET_GM_CFG_VALUE(GET_EXTERNAL_PARAM_DB_KEY(engineId), instanceId, profileName);

            if(!isCurrent()) return false;

            externalLaunchParams.set(key, params);
        }

        const launchParams = externalLaunchParams.get(key);

        if(!isCurrent()) return false;

        const sent = await ws.send({
            'type': 'uci',
            // Fresh starts use the GUI profile; replacements restore only the
            // options actually sent to this engine/profile/instance in this session.
            'msg': {
                command, engineId, profileName, instanceId, launchParams, siteDomain,
                clientManagesOptions: true, resumeEngineOptions, optionsInitialized
            }
        }, isCurrent);
        if(sent) externalEngineKeys.add(key);
        return sent;
    }).catch(error => {
        console.error('Could not send external engine input:', error);
        return false;
    });

    externalCommandQueues.set(key, operation);
    operation.then(() => {
        if(externalCommandQueues.get(key) === operation) externalCommandQueues.delete(key);
    });
    return operation;
}

export async function closeAllExternalEnginesWithId(identifier, type) {
    const fields = ['engineId', 'profileName', 'instanceId'];
    if(type !== 'identifierKey' && !fields.includes(type)) {
        console.error('Invalid external engine close identifier:', type);
        return false;
    }
    const matches = key => type === 'identifierKey'
        ? key === identifier : JSON.parse(key)[fields.indexOf(type)] === identifier;
    const pending = [...externalCommandQueues.entries()].filter(([key]) =>
        matches(key));
    if(!pending.length && ![...externalEngineKeys].some(matches)) return true;

    externalClosePending++;
    // New UCI commands wait behind this close, including replacements using the same identity.
    const operation = externalCloseQueue.then(async () => {
        await Promise.all(pending.map(([, command]) => command));
        if(![...externalEngineKeys].some(matches)) return true;
        const sent = await ws.send({ type: 'closeEnginesByIdentifier', msg: { identifier, type } });
        if(sent) {
            for(const key of externalEngineKeys) {
                if(matches(key)) externalEngineKeys.delete(key);
            }
            for(const key of externalLaunchParams.keys()) {
                if(matches(key)) externalLaunchParams.delete(key);
            }
        }
        return sent;
    }).catch(error => {
        console.error('Could not close external engines:', error);
        return false;
    }).finally(() => {
        externalClosePending--;
        disconnectAcasFromServer();
    });
    externalCloseQueue = operation;
    return operation;
}

window.addEventListener('pagehide', event => {
    if(!event.persisted) flushExternalEngineCloses(ws.socket);
});