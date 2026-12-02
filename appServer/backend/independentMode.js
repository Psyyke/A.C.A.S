import Store from 'electron-store';
import { app } from 'electron';
import path from 'path';
import { startEngine, sendToProcess, findAliveEngineObj, killAllBy, savedEngines, setEngineLineHandler,
    clearSavedEngineOptions, getSavedEngineOptions, saveEngineOptions } from './engine.js';
import { findUciOption, formatSetOption, getSavedUciOptionsToReplay } from './engineOptions.js';
import { desktopBoardReader, screenOverlayInput, screenOverlays } from './screenOverlay.js';
import { arrangeMoves, moveShapes, bookCode, legalBookMoves, screenVariant, screenRoots, loadBook, loadPersonality } from './independentPicks.js';
import { toast } from './util.js';
import { mainWindow } from './main.js';
import { normalizeEngineSettings, analysisPosition, metricFlags, turnFlags } from './independentSettings.js';
import { IndependentWebhook, discordWebhookUrl, webhookPayload } from './independentWebhook.js';
export { normalizeEngineSettings } from './independentSettings.js';

const store = new Store();
const PROFILE = 'independent';
const INSTANCE_ID = 'independent';
const ENGINE_KEY = 'independentEngineId';
const SETTINGS_KEY = 'independentEngineSettings';
const MANAGED_OPTIONS = new Set(['multipv', 'uci_variant', 'uci_chess960']);
const SHORTCUTS_KEY = 'independentShortcuts';
// Hidden drawings stay hidden across launches until the hide shortcut is pressed again.
const HIDDEN_KEY = 'independentHidden';
const SHORTCUT_DEFAULTS = { concealAssistance: 'KeyQ', instanceRestart: 'KeyR' };
const SHORTCUT_CODE = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Backspace|Escape|Arrow(?:Up|Down|Left|Right))$/;

const identifier = engineId => ({
    engineId, profileName: PROFILE, instanceId: INSTANCE_ID, siteDomain: 'local', launchParams: null,
    identifierKey: JSON.stringify([engineId, PROFILE, INSTANCE_ID]),
    savedOptionsIdentifierKey: `${PROFILE}_${engineId}`, clientManagesOptions: false
});

function goCommand({ searchMode, movetime, depth, nodes }) {
    if(searchMode === 'movetime') return `go movetime ${movetime}`;
    if(searchMode === 'infinite') return 'go infinite';
    return nodes > 0 ? `go nodes ${nodes}` : `go depth ${depth}`;
}

export function normalizeShortcuts(raw) {
    return Object.fromEntries(Object.entries(SHORTCUT_DEFAULTS).map(([action, code]) =>
        [action, raw?.[action] === '' || SHORTCUT_CODE.test(raw?.[action] ?? '') ? raw[action] : code]));
}

function validOptionValue(option, value) {
    switch(option.type) {
        case 'button': return value === null;
        case 'check': return typeof value === 'boolean';
        case 'spin': return Number.isSafeInteger(value) && (option.min === undefined || value >= option.min)
            && (option.max === undefined || value <= option.max);
        case 'combo': return typeof value === 'string' && (!option.vars || option.vars.includes(value));
        case 'string': return typeof value === 'string' && value.length <= 1024;
    }
    return false;
}

// Reads the board from the screen and asks a local engine for moves, without any GUI.
class IndependentRunner {
    constructor() {
        this.client = null;
        this.sessions = new Map();
        this.files = new Map();
        this.lines = [];
        this.books = [];
        this.engineId = store.get(ENGINE_KEY, null);
        this.hidden = store.get(HIDDEN_KEY, false) === true && Boolean(this.shortcuts().concealAssistance);
        this.webhook = new IndependentWebhook({ report: message => toast('warning', message, 6000) });
        this.metricShapes = [];
    }

    get active() { return Boolean(this.client); }

    engine() {
        return savedEngines.find(engine => engine.engineId === this.engineId) ?? savedEngines[0] ?? null;
    }

    selectedEngineId() { return this.engine()?.engineId ?? null; }

    selectEngine(engineId) {
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        const previous = this.selectedEngineId();
        // A running engine is left alone. Restarting it means killing it first.
        if(previous === engineId && this.isRunning(engineId)) return { engineId, alreadyActive: true };
        store.set(ENGINE_KEY, engineId);
        this.engineId = engineId;
        this.webhook.clear();
        if(previous && previous !== engineId) this.release(previous, true);
        // Selecting starts the engine right away, so it is warm before a board shows up.
        if(this.state) {
            this.updateAnalysis();
            this.clearCandidates();
            this.publish();
            void this.refreshBooks().then(() => this.publish());
            void this.search();
        }
        else if(this.client) this.ensureEngine(savedEngines.find(engine => engine.engineId === engineId))
            .catch(error => toast('error', `Independence mode could not start the engine: ${error.message}`, 8000));
        this.scheduleConceal();
        return { engineId, alreadyActive: false };
    }

    isRunning(engineId) {
        const id = identifier(engineId);
        const session = this.sessions.get(id.identifierKey);
        const alive = findAliveEngineObj(id);
        return Boolean(session && (session.starting || alive && session.process === alive.engineProcess));
    }

    settings(engineId) {
        if(!this.cachedSettings || this.cachedSettings.engineId !== engineId)
            this.cachedSettings = { engineId, value: normalizeEngineSettings(store.get(SETTINGS_KEY, {})[engineId]) };
        return this.cachedSettings.value;
    }

    resetSettings(engineId) {
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        const byEngine = { ...store.get(SETTINGS_KEY, {}) };
        delete byEngine[engineId];
        store.set(SETTINGS_KEY, byEngine);
        this.cachedSettings = null;
        clearSavedEngineOptions(identifier(engineId).savedOptionsIdentifierKey);

        // A fresh process restores even UCI options without an advertised default.
        this.release(engineId, true, 'Relaunch');
        if(engineId === this.selectedEngineId()) {
            this.updateAnalysis();
            this.clearCandidates();
            this.publish();
            this.recoveryState = null;
            this.newGame = true;
            void this.search();
            this.scheduleConceal();
            this.webhook.clear();
        }
        return this.settings(engineId);
    }

    // File paths only change through setFile, which gets them from a native file picker.
    saveSettings(engineId, raw, files = false) {
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        const previous = this.settings(engineId);
        const settings = normalizeEngineSettings(files ? raw
            : { ...raw, book: previous.book, personality: previous.personality });
        if(settings.webhookEnabled) {
            if(settings.webhookUrl) discordWebhookUrl(settings.webhookUrl);
            webhookPayload(settings, { event: 'validation', version: app.getVersion() });
        }
        store.set(SETTINGS_KEY, { ...store.get(SETTINGS_KEY, {}), [engineId]: settings });
        this.cachedSettings = { engineId, value: settings };
        if(engineId !== this.selectedEngineId()) return settings;
        const turnChanged = turnFlags.some(key => previous[key] !== settings[key]);
        const searchChanged = ['searchMode', 'depth', 'nodes', 'movetime', 'suggestions', 'onlyShowWarningMoves']
            .some(key => previous[key] !== settings[key]);
        const policyChanged = Object.keys(settings).some(key => !['searchMode', 'depth', 'nodes', 'movetime'].includes(key)
            && JSON.stringify(previous[key]) !== JSON.stringify(settings[key]));
        if(turnChanged && this.state) {
            // Changing the analyzed side also retires every outstanding reply for the old side.
            this.state = this.state.slice();
            this.updateAnalysis();
            this.clearCandidates();
        }
        if(policyChanged) {
            this.pick = null;
            this.fallbackLines = [];
            if(previous.book !== settings.book) this.books = [];
            this.publish();
        }
        if(searchChanged || turnChanged) void this.search();
        if(policyChanged) void this.refreshBooks().then(() => this.publish());
        if(previous.autoConceal !== settings.autoConceal) this.scheduleConceal();
        if(Object.keys(settings).some(key => key.startsWith('webhook') && previous[key] !== settings[key])) this.webhook.clear();
        return settings;
    }

    async setFile(engineId, kind, file) {
        if(!['book', 'personality'].includes(kind)) throw new Error('Invalid file type.');
        if(file) await this.asset(kind, file, true);
        return this.saveSettings(engineId, { ...this.settings(engineId), [kind]: file || '' }, true);
    }

    // Loaded books and personalities stay cached by path. A broken file is reported once.
    asset(kind, file, strict = false) {
        if(!file) return Promise.resolve(null);
        const key = `${kind}:${file}`;
        if(!this.files.has(key)) this.files.set(key, (kind === 'book' ? loadBook : loadPersonality)(file));
        const loaded = this.files.get(key);
        if(strict) return loaded.catch(error => { this.files.delete(key); throw error; });
        return loaded.catch(error => {
            if(this.files.get(key) === loaded) {
                this.files.set(key, Promise.resolve(null));
                toast('error', `Could not load ${path.basename(file)}: ${error.message}`, 8000);
            }
            return null;
        });
    }

    shortcuts() { return normalizeShortcuts(store.get(SHORTCUTS_KEY, {})); }

    saveShortcuts(raw) {
        const shortcuts = normalizeShortcuts(raw);
        store.set(SHORTCUTS_KEY, shortcuts);
        // Without a hide key there would be no way to bring the drawings back.
        if(!shortcuts.concealAssistance && this.hidden) {
            this.hidden = false;
            store.set(HIDDEN_KEY, false);
            this.publish();
        }
        this.notifyVisibility();
        this.scheduleConceal();
        this.configureShortcuts();
        return shortcuts;
    }

    notifyVisibility() {
        if(!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.webContents.send('independentVisibility', {
            hidden: Boolean(this.client && this.hidden), key: this.shortcuts().concealAssistance
        });
    }

    scheduleConceal() {
        clearTimeout(this.concealTimer);
        const delay = this.settings(this.selectedEngineId()).autoConceal;
        if(!this.client || this.hidden || !delay || !this.shortcuts().concealAssistance) return;
        this.concealTimer = setTimeout(() => {
            if(!this.client || this.hidden) return;
            this.hidden = true;
            store.set(HIDDEN_KEY, true);
            this.notifyVisibility();
            this.publish();
        }, delay);
        this.concealTimer.unref?.();
    }

    configureShortcuts() {
        clearTimeout(this.shortcutRetry);
        if(!this.client) return;
        screenOverlayInput.configureShortcuts(this.client,
            Object.fromEntries(Object.entries(this.shortcuts()).filter(([, code]) => code)));
    }

    start() {
        if(this.client) return;
        const client = this.client = { readyState: 1, send: raw => {
            if(this.client === client) this.receive(JSON.parse(raw));
        } };
        this.notifyVisibility();
        this.sweepTimer = setInterval(() => {
            screenOverlays.touch(client, INSTANCE_ID);
            screenOverlays.sweep();
        }, 250);
        this.sweepTimer.unref?.();
        desktopBoardReader.control(client, { enabled: true });
        this.configureShortcuts();
        this.scheduleConceal();
    }

    stop() {
        const client = this.client;
        if(!client) return;
        this.client = null;
        this.notifyVisibility();
        client.readyState = 3;
        clearInterval(this.sweepTimer);
        clearTimeout(this.shortcutRetry);
        clearTimeout(this.recoveryTimer);
        clearTimeout(this.concealTimer);
        this.webhook.clear();
        this.metrics?.close();
        this.metrics = this.metricKey = null;
        this.metricShapes = [];
        screenOverlayInput.disconnectShortcuts(client);
        desktopBoardReader.disconnect(client);
        screenOverlays.disconnect(client);
        for(const [key, session] of this.sessions) {
            this.retire(session);
            setEngineLineHandler(key, null);
        }
        this.sessions.clear();
        killAllBy('instanceId', INSTANCE_ID, 'Independence mode turned off');
        this.state = this.geometry = this.lastError = this.overlayError = this.lastDrawing = null;
        this.awaitingState = false;
        this.clearCandidates();
    }

    receive({ type, msg }) {
        if(type === 'screenBoardStatus') this.status(msg);
        else if(type === 'screenOverlayStatus') {
            if(msg.error && msg.error !== this.overlayError) toast('warning', msg.error, 8000);
            this.overlayError = msg.error;
        }
        else if(type === 'screenShortcut') this.shortcut(msg.action);
        else if(type === 'screenShortcutStatus') this.shortcutStatus(msg);
        else if(type !== 'screenBoardEvent') return;
        else if(msg.type === 'geometry' && !this.awaitingState) {
            this.geometry = msg.geometry;
            if(this.lastDrawing && this.drawingRevision === this.publishRevision && this.lastDrawing.geometry)
                screenOverlays.receive(this.client, { ...this.lastDrawing, geometry: this.geometry }, { boardCorners: true });
            else this.publish();
        }
        else if(msg.type === 'lost') {
            if(msg.unconfirmed) this.awaitingState = true;
            this.geometry = null;
            this.publish();
        }
        else if(msg.type === 'state') this.position(msg);
    }

    shortcut(action) {
        if(action === 'concealAssistance') {
            this.hidden = !this.hidden;
            store.set(HIDDEN_KEY, this.hidden);
            this.notifyVisibility();
            this.publish();
            this.scheduleConceal();
        } else if(action === 'instanceRestart') void this.restart();
    }

    shortcutStatus({ error, retryAfter }) {
        if(retryAfter) {
            clearTimeout(this.shortcutRetry);
            this.shortcutRetry = setTimeout(() => this.configureShortcuts(), retryAfter + 50);
            this.shortcutRetry.unref?.();
        } else if(error && error !== this.shortcutError) toast('warning', error, 6000);
        this.shortcutError = error || null;
    }

    // Starts the engine process over, for engines that crash or stop answering.
    async restart() {
        const engine = this.engine();
        if(!this.client) return;
        // The restart key is also a recovery key when no board has been found yet.
        desktopBoardReader.rescan(this.client);
        this.geometry = null;
        this.awaitingState = true;
        this.restartPending = true;
        this.clearCandidates();
        this.publish();
        if(engine) this.release(engine.engineId, true);
        this.recoveryState = null;
        this.newGame = true;
        // A fresh confirmed reading starts the next search.
    }

    status({ active, error }) {
        if(error && error !== this.lastError) toast(active ? 'warning' : 'error', error, 6000);
        this.lastError = error || null;
        if(!active && this.geometry) {
            this.geometry = null;
            this.awaitingState = true;
            this.publish();
        }
    }

    position({ state, cols, rows, event }) {
        this.awaitingState = false;
        this.turnAssumed = !state[4];
        const previous = this.state;
        const fen = state[5];
        // Without turn evidence the FEN's best guess is searched anyway, so a board seen for the
        // first time still gets a suggestion. A move, check or highlight corrects it.
        if(!state[4]) state = [...state.slice(0, 4), fen.split(' ')[1], ...state.slice(5)];
        if(previous && previous[5] === fen && previous[3] === state[3] && previous[4] === state[4]
            && event !== 'new' && !this.restartPending) return;
        this.restartPending = false;
        this.state = state;
        this.dims = [cols, rows];
        this.variant = screenVariant(cols, rows);
        this.updateAnalysis();
        // Another board (a different tab, video or window) is another game for the engine too.
        this.newGame = this.newGame || event === 'new' || event === 'resync' || !previous;
        this.clearCandidates();
        void this.refreshBooks().then(() => this.publish());
        this.publish();
        void this.search();
    }

    updateAnalysis() {
        if(!this.state) return;
        this.analysis = analysisPosition(this.state, this.settings(this.selectedEngineId()));
        this.legalMoves = this.variant ? screenRoots(this.analysis.fen, this.variant) : new Set();
        this.metricKey = null;
        this.metricShapes = [];
        this.metrics?.clear();
    }

    message(extra = {}) {
        const engine = this.engine(), state = this.state;
        if(!engine || !this.client) return;
        const settings = this.settings(engine.engineId);
        const data = { source: 'appServer', event: 'analysis', engine: engine.name, variant: this.variant,
            observedFen: state?.[5] || '', fen: this.analysis?.fen || '', turn: this.analysis?.fen.split(' ')[1] || '',
            playerColor: this.analysis?.playerColor || '', turnAssumed: Boolean(this.turnAssumed),
            concealed: this.hidden, ...extra, version: app.getVersion() };
        this.webhook.enqueue(settings, data, () => this.client && this.state === state && this.selectedEngineId() === engine.engineId
            && this.settings(engine.engineId).webhookEnabled && this.settings(engine.engineId).webhookUrl === settings.webhookUrl);
    }

    testWebhook(engineId) {
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        return this.webhook.test(this.settings(engineId), { event: 'test', engine: 'A.C.A.S',
            source: 'appServer', version: app.getVersion(), bestMove: 'Test message', fen: this.analysis?.fen || '' });
    }

    clearCandidates() {
        this.lines = [];
        this.fallbackLines = [];
        this.books = [];
        this.pick = null;
        this.done = false;
    }

    async ensureEngine(engine) {
        const id = identifier(engine.engineId);
        const alive = findAliveEngineObj(id);
        const existing = this.sessions.get(id.identifierKey);
        if(existing && (existing.starting || alive && existing.process === alive.engineProcess)) return existing.ready;
        const session = { id, engineId: engine.engineId, waiters: [], multiPv: null, starting: true };
        this.sessions.set(id.identifierKey, session);
        setEngineLineHandler(id.identifierKey, line => this.line(session, line));
        session.ready = (async () => {
            try {
                session.process = await startEngine(engine.path, id);
                if(this.sessions.get(id.identifierKey) !== session) {
                    if(!this.sessions.has(id.identifierKey) && findAliveEngineObj(id)?.engineProcess === session.process)
                        killAllBy('identifierKey', id.identifierKey, 'Engine settings closed');
                    throw new Error('Engine session closed.');
                }
                session.process.once('close', (code, signal) => {
                    if(this.sessions.get(id.identifierKey) !== session) return;
                    const active = session.searchState === this.state && Boolean(this.state);
                    const error = session.process.acasTerminated ? new Error('Engine session closed.')
                        : new Error(`Engine process closed (${code ?? signal}).`);
                    if(session.process.acasTerminated && this.selectedEngineId() === engine.engineId) this.searchToken++;
                    this.retire(session, error);
                    this.sessions.delete(id.identifierKey);
                    setEngineLineHandler(id.identifierKey, null);
                    if((active || session.optionsReady) && !session.process.acasTerminated) this.retrySearch(engine.engineId, error);
                });
                await this.request(session, 'uci', 'uciok');
                await this.request(session, 'isready', 'readyok');
                return session;
            } finally { session.starting = false; }
        })();
        session.ready.catch(() => {
            if(this.sessions.get(id.identifierKey) === session) this.release(engine.engineId, true);
        });
        return session.ready;
    }

    send(session, command, type = 'system') {
        if(this.sessions.get(session.id.identifierKey) !== session || !sendToProcess(command, session.id, type))
            throw new Error('Engine input is no longer available.');
    }

    request(session, command, token) {
        return new Promise((resolve, reject) => {
            const finish = (fn, value) => {
                clearTimeout(timer);
                session.waiters = session.waiters.filter(item => item !== waiter);
                fn(value);
            };
            const waiter = { token, resolve: () => finish(resolve), reject: error => finish(reject, error) };
            const timer = setTimeout(() => waiter.reject(new Error(`The engine did not answer ${token}.`)), 10000);
            timer.unref?.();
            session.waiters.push(waiter);
            try { this.send(session, command); }
            catch(error) { waiter.reject(error); }
        });
    }

    retire(session, error = new Error('Engine session closed.')) {
        clearTimeout(session.deadline);
        session.searchState = null;
        for(const waiter of session.waiters) waiter.reject(error);
    }

    retrySearch(engineId, error) {
        if(!this.client || this.selectedEngineId() !== engineId || !this.state?.[4] || !this.legalMoves.size) return;
        const state = this.state;
        toast('error', `Independence mode could not start the search: ${error.message}`, 8000);
        if(this.recoveryState === state && this.recoveryEngine === engineId) return;
        this.recoveryState = state;
        this.recoveryEngine = engineId;
        const token = this.searchToken;
        clearTimeout(this.recoveryTimer);
        this.recoveryTimer = setTimeout(() => {
            if(this.searchToken !== token || this.state !== state || this.selectedEngineId() !== engineId || !this.client) return;
            this.newGame = true;
            void this.search();
        }, 200);
        this.recoveryTimer.unref?.();
    }

    line(session, line) {
        const text = line.trim();
        const bestmove = /^bestmove\s/.test(text);
        const waiter = session.waiters.find(item => item.token === (bestmove ? 'bestmove' : text));
        if(waiter) {
            waiter.resolve();
            return;
        }
        const state = session.searchState;
        if(bestmove) {
            clearTimeout(session.deadline);
            session.searchState = null;
        }
        if(!state || state !== this.state || this.sessions.get(session.id.identifierKey) !== session) return;
        const tokens = text.split(/\s+/);
        const valid = move => this.legalMoves.has(move);
        if(bestmove) {
            this.done = true;
            if(!valid(tokens[1])) {
                this.publish();
                if(this.legalMoves.size) {
                    console.warn('Independence mode discarded an illegal bestmove:', tokens[1]);
                    if(session.retriedState !== state) {
                        session.retriedState = state;
                        this.newGame = true;
                        void this.search();
                    } else {
                        toast('warning', 'The engine returned an illegal move twice. Waiting for the next position.', 6000);
                    }
                }
                return;
            }
            if(this.lines[0]?.code !== tokens[1]) {
                this.lines = [{ code: tokens[1], cp: null, mate: null }];
                session.lastInfo.pv = tokens[1];
            }
            this.publish();
            this.message({ ...session.lastInfo, bestMove: tokens[1],
                engineOutput: [session.lastRawInfo, text].filter(Boolean).join('\n'),
                evaluation: this.lines[0]?.mate != null ? `#${this.lines[0].mate}`
                    : this.lines[0]?.cp != null ? this.lines[0].cp / 100 : '',
                cp: this.lines[0]?.cp, mate: this.lines[0]?.mate, calculationTime: Date.now() - session.startedAt });
            return;
        }
        if(tokens[0] !== 'info') return;
        const pv = tokens.indexOf('pv');
        const multipv = tokens.indexOf('multipv');
        const score = tokens.indexOf('score');
        const rank = multipv === -1 ? 1 : Number(tokens[multipv + 1]);
        const code = tokens[pv + 1];
        if(pv === -1 || !valid(code) || !Number.isInteger(rank) || rank < 1) return;
        const settings = this.settings(session.engineId);
        if(rank > (settings.onlyShowWarningMoves ? 200 : settings.suggestions)) return;
        if(tokens.includes('lowerbound') || tokens.includes('upperbound')) return;
        const value = kind => score !== -1 && tokens[score + 1] === kind ? Number(tokens[score + 2]) : null;
        const entry = { code, cp: value('cp'), mate: value('mate') };
        if(rank === 1) {
            session.lastRawInfo = text.slice(0, 8192);
            const info = key => { const at = tokens.indexOf(key); return at >= 0 ? tokens[at + 1] : ''; };
            session.lastInfo = Object.fromEntries(['depth', 'seldepth', 'nodes', 'nps', 'time', 'hashfull', 'tbhits', 'multipv',
                'currmove', 'currmovenumber'].map(key => [key, info(key)]));
            session.lastInfo.pv = tokens.slice(pv + 1).join(' ');
        }
        const previous = this.lines[rank - 1];
        if(previous?.code === entry.code && previous.cp === entry.cp && previous.mate === entry.mate) return;
        this.lines[rank - 1] = entry;
        if(!settings.onlyTopMoves || settings.searchMode === 'infinite') this.publish();
    }

    async refreshBooks() {
        const state = this.state;
        const engineId = this.selectedEngineId();
        const settings = this.settings(engineId);
        const analysis = this.analysis;
        const fen = analysis?.fen;
        const book = this.variant === 'chess' && state && analysis?.allowed ? await this.asset('book', settings.book) : null;
        if(this.state !== state || this.analysis !== analysis || this.selectedEngineId() !== engineId
            || this.settings(engineId).book !== settings.book) return;
        try { this.books = book ? legalBookMoves(book.getMoves(fen), this.legalMoves, true)
            .map(move => ({ code: bookCode(move), weight: move.weight })) : []; }
        catch(error) {
            console.error('Opening book lookup failed:', error);
            this.books = [];
        }
    }

    stopSearch(session) {
        if(session.searchState) {
            clearTimeout(session.deadline);
            session.searchState = null;
            // UCI permits readyok *during* a search. Only bestmove retires that go.
            session.stopping = this.request(session, 'stop', 'bestmove').finally(() => { session.stopping = null; });
        }
        return session.stopping;
    }

    async search() {
        const engine = this.engine();
        const state = this.state, variant = this.variant;
        if(!this.client || !state) return;
        if(!engine) {
            if(!this.warnedEngine) toast('warning', 'Add an engine to get suggestions in independence mode.', 6000);
            this.warnedEngine = true;
            return;
        }
        const token = this.searchToken = (this.searchToken || 0) + 1;
        let session;
        try {
            if(!state[4] || !variant || !this.analysis?.allowed || !this.legalMoves.size || this.awaitingState) {
                session = this.sessions.get(identifier(engine.engineId).identifierKey);
                if(session) await this.stopSearch(session);
                return;
            }
            session = await this.ensureEngine(engine);
            if(token !== this.searchToken || this.state !== state) return;
            await this.stopSearch(session);
            if(session.optionsReady) await session.optionsReady;
            if(session.setupReady) await session.setupReady;
            if(token !== this.searchToken || this.state !== state || !this.client) return;
            const options = findAliveEngineObj(session.id)?.uciOptions;
            if(session.variant !== variant) {
                const combo = findUciOption(options, 'UCI_Variant');
                const name = combo?.vars?.find(name => name.toLowerCase() === variant
                    || variant === 'chess' && ['standard', 'normal'].includes(name.toLowerCase()));
                if(!name && (combo || variant !== 'chess')) {
                    if(session.unsupported !== variant)
                        toast('warning', `Select an engine that supports ${variant}.`, 6000);
                    session.unsupported = variant;
                    return;
                }
                session.unsupported = null;
                if(name) this.send(session, formatSetOption(combo.name, name));
                const chess960 = findUciOption(options, 'UCI_Chess960');
                if(chess960) this.send(session, formatSetOption(chess960.name, false));
                session.variant = variant;
                this.newGame = true;
            }
            const settings = this.settings(engine.engineId);
            const multi = findUciOption(options, 'MultiPV');
            if(settings.onlyShowWarningMoves && (!multi || multi.max === 1) && !session.warnedMulti) {
                session.warnedMulti = true;
                toast('warning', 'This engine only reports one move. Warning moves need MultiPV alternatives.', 6000);
            }
            const requested = settings.onlyShowWarningMoves ? Math.min(200, this.legalMoves.size) : settings.suggestions;
            const count = Math.max(multi?.min ?? 1, Math.min(requested, multi?.max ?? requested));
            const changeMulti = multi && session.multiPv !== count;
            if(changeMulti) {
                this.send(session, formatSetOption(multi.name, count));
                session.multiPv = count;
            }
            if(this.newGame) this.send(session, 'ucinewgame');
            if(this.newGame || changeMulti) {
                this.newGame = false;
                session.setupReady = this.request(session, 'isready', 'readyok').finally(() => { session.setupReady = null; });
                await session.setupReady;
                if(token !== this.searchToken || !this.client || this.state !== state) return;
            }
            if(this.lines.length && (this.done || !settings.onlyTopMoves || settings.searchMode === 'infinite'))
                this.fallbackLines = this.lines.filter(Boolean).slice(0, requested);
            this.done = false;
            this.lines = [];
            this.send(session, `position fen ${this.analysis.fen}`);
            session.searchState = state;
            session.startedAt = Date.now();
            session.lastInfo = {};
            session.lastRawInfo = '';
            this.send(session, goCommand(settings));
            if(settings.searchMode === 'movetime' && session.searchState === state) {
                session.deadline = setTimeout(() => {
                    if(session.searchState !== state || this.state !== state || this.sessions.get(session.id.identifierKey) !== session) return;
                    this.release(engine.engineId, true);
                    this.retrySearch(engine.engineId, new Error('No bestmove after the requested move time.'));
                }, settings.movetime + 3000);
                session.deadline.unref?.();
            }
        } catch(error) {
            if(token !== this.searchToken || !this.client) return;
            if(session && this.sessions.get(session.id.identifierKey) === session) this.release(engine.engineId, true);
            this.retrySearch(engine.engineId, error);
        }
    }

    publish() {
        const revision = this.publishRevision = (this.publishRevision || 0) + 1;
        this.render(revision).catch(error => console.error('Independence mode drawing failed:', error));
    }

    refreshMetrics() {
        const settings = this.settings(this.selectedEngineId()), state = this.state;
        if(!state || !settings.renderOnExternalSite || !metricFlags.some(key => key !== 'renderSquareAsDots' && settings[key])) {
            this.metricKey = null;
            this.metricShapes = [];
            this.metrics?.clear();
            return;
        }
        const input = { fen: state[5], playerColor: this.analysis.playerColor, variant: this.variant, settings,
            squareSize: this.geometry?.rect?.width / (this.dims?.[0] || 8) || 100 };
        const key = JSON.stringify([input.fen, input.playerColor, input.variant, input.squareSize,
            settings.renderVisionSide, ...metricFlags.map(flag => settings[flag])]);
        if(key === this.metricKey) return;
        this.metricKey = key;
        this.metricShapes = [];
        const client = this.client;
        void (async () => {
            if(!this.metrics) {
                const { IndependentMetrics } = await import('./independentMetrics.js');
                if(this.client !== client || key !== this.metricKey) return;
                this.metrics = new IndependentMetrics({ report: error => {
                    console.warn('Independence metrics failed:', error);
                    toast('warning', 'Could not render board metrics. Move suggestions are still available.', 6000);
                } });
            }
            try {
                await this.metrics.update(input, shapes => {
                    if(this.client !== client || this.state !== state || this.metricKey !== key) return;
                    this.metricShapes = shapes.map((shape, index) => ({ ...shape, id: 10000 + index, persist: true }));
                    this.publish();
                });
            } catch(error) {
                // The metric host reports current failures through its report callback.
                console.error('Board metric calculation failed:', error);
            }
        })().catch(error => {
            console.error('Could not start board metrics:', error);
            toast('warning', 'Could not start board metrics. Move suggestions are still available.', 6000);
        });
    }

    async render(revision) {
        const client = this.client;
        if(!client) return;
        const [cols, rows] = this.dims || [8, 8];
        const state = this.state;
        this.refreshMetrics();
        const snapshot = { instanceId: INSTANCE_ID, visible: Boolean(this.geometry && state && !this.hidden), geometry: this.geometry,
            orientation: state?.[3] === 'b' ? 'b' : 'w', dimensions: [cols, rows], shapes: [] };
        if(snapshot.visible && state[4]) {
            snapshot.positionId = state[5];
            const settings = this.settings(this.selectedEngineId());
            const ready = this.done || !settings.onlyTopMoves || settings.searchMode === 'infinite';
            const lines = ready && this.lines.length ? this.lines.filter(Boolean).slice(0, settings.onlyShowWarningMoves ? 200 : settings.suggestions)
                : this.fallbackLines;
            let moves = [];
            if(this.analysis?.allowed && (lines.length || this.books.length)) {
                const personality = this.variant === 'chess' ? await this.asset('personality', settings.personality) : null;
                const kept = this.pick?.fen === state[5] ? this.pick.move : null;
                moves = await arrangeMoves({ lines: ready || lines.length ? lines : null, books: this.books, fen: this.analysis.fen,
                    settings: { ...settings, playerColor: this.analysis.playerColor }, personality, kept });
            }
            if(revision !== this.publishRevision || client !== this.client || state !== this.state) return;
            if(settings.funnel !== 'off' && moves.length === 1) this.pick = { fen: state[5], move: moves[0] };
            snapshot.shapes = [...this.metricShapes, ...moveShapes(moves, settings,
                this.analysis?.fen.split(' ')[1] !== this.analysis?.playerColor)];
        }
        if(revision !== this.publishRevision || client !== this.client) return;
        this.lastDrawing = snapshot;
        this.drawingRevision = revision;
        screenOverlays.receive(client, snapshot, { boardCorners: true });
    }

    async engineOptions(engineId) {
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!engine) throw new Error('Unknown engine.');
        const { id } = await this.ensureEngine(engine);
        const definitions = findAliveEngineObj(id)?.uciOptions;
        const options = [...(definitions?.values() ?? [])]
            .filter(option => !MANAGED_OPTIONS.has(option.name.toLowerCase()));
        const values = Object.fromEntries(getSavedUciOptionsToReplay(getSavedEngineOptions(id.savedOptionsIdentifierKey), definitions));
        return { options, values };
    }

    async setEngineOption(engineId, name, value) {
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!engine) throw new Error('Unknown engine.');
        const session = await this.ensureEngine(engine);
        const option = findUciOption(findAliveEngineObj(session.id)?.uciOptions, name);
        if(!option || MANAGED_OPTIONS.has(name.toLowerCase()) || !validOptionValue(option, value) || /[\r\n\0]/.test(String(value)))
            throw new Error('Invalid engine option.');
        if(engineId === this.selectedEngineId() && this.state) this.searchToken++;
        const apply = (session.optionsReady ?? Promise.resolve()).then(async () => {
            if(session.setupReady) await session.setupReady;
            await this.stopSearch(session);
            const command = formatSetOption(option.name, value);
            this.send(session, command);
            await this.request(session, 'isready', 'readyok');
            if(this.sessions.get(session.id.identifierKey) !== session) throw new Error('Engine session closed.');
            saveEngineOptions(command, session.id);
        });
        session.optionsReady = apply;
        try { await apply; }
        catch(error) {
            if(this.sessions.get(session.id.identifierKey) === session) {
                this.release(engineId, true);
                this.retrySearch(engineId, error);
            }
            throw error;
        } finally {
            if(session.optionsReady === apply) {
                session.optionsReady = null;
                if(this.sessions.get(session.id.identifierKey) === session && engineId === this.selectedEngineId()) void this.search();
            }
        }
        return true;
    }

    // Engines opened only to show their options should not keep running.
    release(engineId, force = false, reason = 'Engine settings closed') {
        if(!force && engineId === this.selectedEngineId() && this.client) return;
        const { identifierKey } = identifier(engineId);
        const session = this.sessions.get(identifierKey);
        if(session) this.retire(session);
        setEngineLineHandler(identifierKey, null);
        this.sessions.delete(identifierKey);
        killAllBy('identifierKey', identifierKey, reason);
    }
}

export const independentRunner = new IndependentRunner();
