import Store from 'electron-store';
import { app } from 'electron';
import path from 'path';
import { startEngine, sendToProcess, findAliveEngineObj, killAllBy, savedEngines, setEngineLineHandler,
    clearSavedEngineOptions, getSavedEngineOptions, saveEngineOptions, replaceSavedEngineOptions } from './engine.js';
import { findUciOption, formatSetOption, getSavedUciOptionsToReplay } from './engineOptions.js';
import { desktopBoardReader, screenOverlayInput, screenOverlays } from './screenOverlay.js';
import { arrangeMoves, moveShapes, futureLines, bookCode, legalBookMoves, screenVariant, screenRoots, screenEnginePosition, loadBook, loadPersonality, evaluationBar, confirmedGameResult, parseSpeechMove, recoverScreenMove } from './independentPicks.js';
import { toast, createEngineID } from './util.js';
import { createEngineConfig, readEngineConfig } from './independentConfig.js';
import { mainWindow } from './main.js';
import { normalizeEngineSettings, normalizeBoardRenderingSettings, analysisPosition, metricFlags, turnFlags,
    boardRenderingKeys, boardRenderingDefinitions, engineDynamicSettingDefinitions } from './independentSettings.js';
import { dynamicCore, dynamicOptionDefinition, normalizeDynamicCurve, resolveDynamicSettings,
    optionDefault, resolveDynamicOption } from './independentDynamicSettings.js';
import { IndependentWebhook, discordWebhookUrl, webhookPayload } from './independentWebhook.js';
export { normalizeEngineSettings } from './independentSettings.js';

const store = new Store();
const PROFILE = 'independent';
const INSTANCE_ID = 'independent';
const ENGINE_KEY = 'independentEngineId';
const ACTIVE_ENGINES_KEY = 'independentActiveEngineIds';
const SETTINGS_KEY = 'independentEngineSettings';
const CURVES_KEY = 'independentDynamicSettings';
const BOARD_SETTINGS_ID = 'board-rendering';
const BOARD_RECOVERY_MS = 5000;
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

function completedScore(primary, fen, playerColor) {
    const value = primary?.mate != null && Number.isFinite(primary.mate)
        ? (primary.mate > 0 ? 10000 : -10000) : primary?.cp;
    return Number.isFinite(value) ? Math.max(-10000, Math.min(10000, value))
        * (fen.split(' ')[1] === playerColor ? 1 : -1) : null;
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
    constructor(parent = null, engineId = null) {
        // The root keeps capture and its first engine. Later selections get their own runners.
        this.parent = parent;
        this.runners = new Map();
        this.runtimeEngineId = engineId;
        this.suspended = false;
        this.client = null;
        this.sessions = new Map();
        this.openedEngines = parent?.openedEngines ?? new Set();
        this.files = new Map();
        this.lines = [];
        this.fallbackLines = [];
        this.recentLines = new Map();
        this.books = [];
        this.engineId = engineId ?? store.get(ENGINE_KEY, null);
        this.hidden = store.get(HIDDEN_KEY, false) === true && Boolean(this.shortcuts().concealAssistance);
        this.webhook = new IndependentWebhook({ report: message => toast('warning', message, 6000) });
        this.metricShapes = [];
        this.resultSerial = 0;
        this.resultKeys = new Set();
        this.completedEvaluations = new Map();
        this.dynamicContext = {};
        this.dynamicCurves = new Map();
        this.dynamicGameVersion = 0;
        this.boardLostAt = null;
    }

    get active() { return Boolean(this.client); }

    get overlayId() { return this.parent ? `${INSTANCE_ID}:${this.runtimeEngineId}` : INSTANCE_ID; }

    runnerFor(engineId) {
        const root = this.parent ?? this;
        return root.runners.get(engineId) ?? root;
    }

    engine() {
        return savedEngines.find(engine => engine.engineId === (this.runtimeEngineId ?? this.engineId))
            ?? (this.runtimeEngineId ? null : savedEngines[0]) ?? null;
    }

    analysisEngineId() { return this.engine()?.engineId ?? null; }

    selectedEngineId() {
        return savedEngines.find(engine => engine.engineId === this.engineId)?.engineId
            ?? this.analysisEngineId();
    }

    rememberOpenedEngines() {
        store.set(ACTIVE_ENGINES_KEY, [...this.openedEngines]
            .filter(engineId => savedEngines.some(engine => engine.engineId === engineId)));
    }

    selectEngine(engineId, rememberSelection = true) {
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        if(this.client) this.runtimeEngineId ??= this.state || this.isRunning(this.analysisEngineId())
            ? this.analysisEngineId() ?? engineId : engineId;
        if(rememberSelection) {
            store.set(ENGINE_KEY, engineId);
            this.engineId = engineId;
        }
        if(!this.client) return { engineId, alreadyActive: false };
        let runner = this.runnerFor(engineId);
        if(engineId !== this.runtimeEngineId && runner === this) {
            runner = new IndependentRunner(this, engineId);
            this.runners.set(engineId, runner);
            const key = identifier(engineId).identifierKey;
            const session = this.sessions.get(key);
            if(session) {
                this.sessions.delete(key);
                runner.sessions.set(key, session);
            }
        }
        const alreadyActive = this.openedEngines.has(engineId) && runner.isRunning(engineId);
        if(!this.openedEngines.has(engineId)) {
            this.openedEngines.add(engineId);
            this.rememberOpenedEngines();
        }
        runner.client = this.client;
        runner.hidden = this.hidden;
        runner.geometry = this.geometry;
        runner.awaitingState = this.awaitingState;
        if(alreadyActive) return { engineId, alreadyActive: true };
        runner.suspended = false;
        if(this.state) runner.position({ state: this.state, cols: this.dims[0], rows: this.dims[1], event: 'new' }, false);
        else runner.ensureEngine(savedEngines.find(engine => engine.engineId === engineId))
            .catch(error => toast('error', `Independence mode could not start the engine: ${error.message}`, 8000));
        runner.scheduleConceal();
        this.syncPresses();
        return { engineId, alreadyActive: false };
    }

    isRunning(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).isRunning(engineId);
        const id = identifier(engineId);
        const session = this.sessions.get(id.identifierKey);
        const alive = findAliveEngineObj(id);
        return Boolean(session && (session.starting || alive && session.process === alive.engineProcess));
    }

    savedSettings(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).savedSettings(engineId);
        if(engineId === BOARD_SETTINGS_ID) {
            if(!this.cachedBoardSettings) {
                const byEngine = store.get(SETTINGS_KEY, {});
                let raw = byEngine[BOARD_SETTINGS_ID];
                if(raw === undefined) {
                    const curves = store.get(CURVES_KEY, {});
                    const hasVision = id => metricFlags.some(key => key !== 'renderSquareAsDots'
                        && (byEngine[id]?.[key] === true || curves[id]?.[key]?.enabled === true));
                    const source = hasVision(this.engineId) ? this.engineId : Object.keys(byEngine).find(hasVision);
                    raw = normalizeBoardRenderingSettings(byEngine[source]);
                    store.set(SETTINGS_KEY, { ...byEngine, [BOARD_SETTINGS_ID]: raw });
                    if(!Object.hasOwn(curves, BOARD_SETTINGS_ID)) {
                        const inherited = Object.fromEntries(Object.entries(curves[source] ?? {})
                            .filter(([key]) => boardRenderingKeys.includes(key)));
                        store.set(CURVES_KEY, { ...curves, [BOARD_SETTINGS_ID]: inherited });
                        this.dynamicCurves.delete(BOARD_SETTINGS_ID);
                    }
                }
                this.cachedBoardSettings = normalizeBoardRenderingSettings(raw);
            }
            return this.cachedBoardSettings;
        }
        if(!this.cachedSettings || this.cachedSettings.engineId !== engineId)
            this.cachedSettings = { engineId, value: normalizeEngineSettings(store.get(SETTINGS_KEY, {})[engineId]) };
        return this.cachedSettings.value;
    }

    curves(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).curves(engineId);
        if(engineId === BOARD_SETTINGS_ID) this.savedSettings(engineId);
        if(!this.dynamicCurves.has(engineId))
            this.dynamicCurves.set(engineId, store.get(CURVES_KEY, {})[engineId] ?? {});
        return this.dynamicCurves.get(engineId);
    }

    currentDynamicContext() {
        if(!this.awaitingState) return this.dynamicContext;
        if(this.boardLostAt == null) return {};
        const elapsed = Date.now() - this.boardLostAt;
        return elapsed >= 0 && elapsed <= BOARD_RECOVERY_MS ? this.dynamicContext : {};
    }

    pauseDynamicContext() {
        if(!this.state || this.boardLostAt != null) return;
        this.boardLostAt = Date.now();
        this.boardContextTimer = setTimeout(() => {
            this.boardContextTimer = null;
            this.syncDynamicContext();
        }, BOARD_RECOVERY_MS + 1);
        this.boardContextTimer.unref?.();
    }

    settings(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).settings(engineId);
        return resolveDynamicSettings(this.savedSettings(engineId), this.curves(engineId),
            engineId === BOARD_SETTINGS_ID ? { ...this.currentDynamicContext(), evaluation: null }
                : engineId === this.analysisEngineId() ? this.currentDynamicContext() : {},
            engineId === BOARD_SETTINGS_ID ? boardRenderingDefinitions : engineDynamicSettingDefinitions);
    }

    dynamicState(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).dynamicState(engineId);
        if(engineId !== BOARD_SETTINGS_ID && !savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        return { engineId, curves: this.curves(engineId),
            definitions: engineId === BOARD_SETTINGS_ID ? boardRenderingDefinitions : engineDynamicSettingDefinitions,
            context: engineId === BOARD_SETTINGS_ID ? { ...this.currentDynamicContext(), evaluation: null }
                : engineId === this.analysisEngineId() ? this.currentDynamicContext() : {} };
    }

    syncDynamicContext() {
        const delay = this.settings(this.analysisEngineId()).autoConceal;
        if(delay !== this.scheduledConcealDelay) this.scheduleConceal();
        if(!mainWindow || mainWindow.isDestroyed()) return;
        if(!this.parent) mainWindow.webContents.send('independentDynamicContext',
            { engineId: BOARD_SETTINGS_ID, context: this.dynamicState(BOARD_SETTINGS_ID).context });
        if(!this.analysisEngineId()) return;
        const { engineId, context } = this.dynamicState(this.analysisEngineId());
        mainWindow.webContents.send('independentDynamicContext', { engineId, context });
    }

    async saveDynamicCurve(engineId, key, curve) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).saveDynamicCurve(engineId, key, curve);
        if(engineId !== BOARD_SETTINGS_ID && !savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        if(typeof key !== 'string' || key.length > 300 || /[\r\n\0]/.test(key))
            throw new Error('Invalid dynamic setting.');
        const definitions = engineId === BOARD_SETTINGS_ID ? boardRenderingDefinitions : engineDynamicSettingDefinitions;
        let definition = Object.hasOwn(definitions, key) ? definitions[key] : null;
        if(engineId !== BOARD_SETTINGS_ID && key.startsWith('uci:')) {
            const { options } = await this.engineOptions(engineId);
            definition = dynamicOptionDefinition(options.find(option => option.name === key.slice(4)));
        }
        if(!definition) throw new Error('This setting does not support curves.');
        const normalized = curve === null ? null : normalizeDynamicCurve(curve, definition);
        const previous = this.settings(engineId);
        const curves = { ...this.curves(engineId) };
        if(normalized) curves[key] = normalized;
        else delete curves[key];
        if(Object.keys(curves).length > 256) throw new Error('Too many dynamic curves.');
        store.set(CURVES_KEY, { ...store.get(CURVES_KEY, {}), [engineId]: curves });
        this.dynamicCurves.set(engineId, curves);
        this.settingsChanged(engineId, previous, this.settings(engineId), true);
        this.syncDynamicContext();
        return this.dynamicState(engineId);
    }

    resetSettings(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).resetSettings(engineId);
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        const byEngine = { ...store.get(SETTINGS_KEY, {}) };
        delete byEngine[engineId];
        store.set(SETTINGS_KEY, byEngine);
        const curves = { ...store.get(CURVES_KEY, {}) };
        delete curves[engineId];
        store.set(CURVES_KEY, curves);
        this.dynamicCurves.delete(engineId);
        this.completedEvaluations.delete(engineId);
        if(engineId === this.analysisEngineId()) this.dynamicContext = { ...this.dynamicContext, evaluation: null };
        this.cachedSettings = null;
        clearSavedEngineOptions(identifier(engineId).savedOptionsIdentifierKey);

        // A fresh process restores even UCI options without an advertised default.
        const opened = this.openedEngines.has(engineId);
        this.release(engineId, true, 'Relaunch');
        if(opened) this.openedEngines.add(engineId);
        if(engineId === this.analysisEngineId()) {
            this.updateAnalysis();
            this.clearCandidates();
            this.publish();
            this.recoveryState = null;
            this.newGame = true;
            void this.search();
            this.scheduleConceal();
            this.webhook.clear();
        }
        return this.savedSettings(engineId);
    }

    async configEngineHash(engineId) {
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!engine) throw new Error('Unknown engine.');
        const hash = await createEngineID(engine.path);
        if(hash !== engineId) throw new Error('The engine file has changed. Remove it and add it again before transferring settings.');
        return hash;
    }

    async exportConfig(engineId) {
        const hash = await this.configEngineHash(engineId);
        const { options, values } = await this.engineOptions(engineId);
        return createEngineConfig(hash, this.savedSettings(engineId), this.curves(engineId), options, values);
    }

    async importConfig(engineId, config) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).importConfig(engineId, config);
        const hash = await this.configEngineHash(engineId);
        const { options } = await this.engineOptions(engineId);
        const { settings, curves, values } = readEngineConfig(config, hash, this.savedSettings(engineId), options);
        if(settings.webhookEnabled) {
            if(settings.webhookUrl) discordWebhookUrl(settings.webhookUrl);
            webhookPayload(settings, { event: 'validation', version: app.getVersion() });
        }
        const previous = this.settings(engineId);
        replaceSavedEngineOptions(identifier(engineId).savedOptionsIdentifierKey, values);
        store.set(SETTINGS_KEY, { ...store.get(SETTINGS_KEY, {}), [engineId]: settings });
        store.set(CURVES_KEY, { ...store.get(CURVES_KEY, {}), [engineId]: curves });
        this.cachedSettings = null;
        this.dynamicCurves.set(engineId, curves);
        const opened = this.openedEngines.has(engineId);
        this.release(engineId, true, 'Relaunch');
        if(opened) this.openedEngines.add(engineId);
        this.settingsChanged(engineId, previous, this.settings(engineId), true);
        this.syncDynamicContext();
        return this.savedSettings(engineId);
    }

    // File paths only change through setFile, which gets them from a native file picker.
    saveSettings(engineId, raw, files = false) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).saveSettings(engineId, raw, files);
        if(engineId === BOARD_SETTINGS_ID) {
            const settings = normalizeBoardRenderingSettings(raw);
            this.savedSettings(engineId);
            store.set(SETTINGS_KEY, { ...store.get(SETTINGS_KEY, {}), [engineId]: settings });
            this.cachedBoardSettings = settings;
            this.publish();
            return settings;
        }
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        const previous = this.settings(engineId);
        const saved = this.savedSettings(engineId);
        const settings = normalizeEngineSettings(files ? raw
            : { ...raw, book: saved.book, personality: saved.personality });
        if(settings.webhookEnabled) {
            if(settings.webhookUrl) discordWebhookUrl(settings.webhookUrl);
            webhookPayload(settings, { event: 'validation', version: app.getVersion() });
        }
        store.set(SETTINGS_KEY, { ...store.get(SETTINGS_KEY, {}), [engineId]: settings });
        this.cachedSettings = { engineId, value: settings };
        this.settingsChanged(engineId, previous, this.settings(engineId));
        return settings;
    }

    settingsChanged(engineId, previous, settings, forceSearch = false) {
        if(engineId === BOARD_SETTINGS_ID) {
            this.publish();
            return;
        }
        if(previous.movesOnDemand !== settings.movesOnDemand) this.syncPresses();
        if(engineId !== this.analysisEngineId()) return;
        this.recentLines.clear();
        const turnChanged = turnFlags.some(key => previous[key] !== settings[key]);
        const searchChanged = ['searchMode', 'depth', 'nodes', 'movetime', 'suggestions', 'onlyShowWarningMoves', 'sendMoveHistory', 'movesOnDemand']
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
            for(const runner of [(this.parent ?? this), ...(this.parent ?? this).runners.values()])
                if(runner !== this) runner.publish();
        }
        if(searchChanged || turnChanged || forceSearch) void this.search();
        if(policyChanged) void this.refreshBooks().then(() => this.publish());
        if(previous.autoConceal !== settings.autoConceal) this.scheduleConceal();
        if(Object.keys(settings).some(key => key.startsWith('webhook') && previous[key] !== settings[key])) this.webhook.clear();
    }

    async setFile(engineId, kind, file) {
        if(!['book', 'personality'].includes(kind)) throw new Error('Invalid file type.');
        if(file) await this.asset(kind, file, true);
        return this.saveSettings(engineId, { ...this.savedSettings(engineId), [kind]: file || '' }, true);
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
            this.setHidden(false);
        }
        this.notifyVisibility();
        this.scheduleConceal();
        for(const runner of this.runners.values()) runner.scheduleConceal();
        this.configureShortcuts();
        return shortcuts;
    }

    notifyVisibility() {
        if(this.parent) return;
        if(!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.webContents.send('independentVisibility', {
            hidden: Boolean(this.client && this.hidden), key: this.shortcuts().concealAssistance
        });
    }

    scheduleConceal() {
        clearTimeout(this.concealTimer);
        const delay = this.settings(this.analysisEngineId()).autoConceal;
        this.scheduledConcealDelay = delay;
        if(!this.client || this.hidden || this.suspended || !delay || !this.shortcuts().concealAssistance) return;
        this.concealTimer = setTimeout(() => {
            if(!this.client || this.hidden) return;
            (this.parent ?? this).setHidden(true);
        }, delay);
        this.concealTimer.unref?.();
    }

    setHidden(hidden) {
        store.set(HIDDEN_KEY, hidden);
        for(const runner of [this, ...this.runners.values()]) {
            runner.hidden = hidden;
            runner.publish();
            runner.scheduleConceal();
        }
        this.notifyVisibility();
    }

    configureShortcuts() {
        clearTimeout(this.shortcutRetry);
        if(!this.client) return;
        const client = this.client;
        screenOverlayInput.configureShortcuts(client,
            Object.fromEntries(Object.entries(this.shortcuts()).filter(([, code]) => code)), {
                allowWhileFocused: action => this.client === client && this.hidden && action === 'concealAssistance'
            });
    }

    start() {
        if(this.client) return;
        const client = this.client = { readyState: 1, send: raw => {
            if(this.client === client) this.receive(JSON.parse(raw));
        } };
        const previousEngines = store.get(ACTIVE_ENGINES_KEY, null);
        if(Array.isArray(previousEngines)) {
            const engineIds = [...new Set(previousEngines)]
                .filter(engineId => savedEngines.some(engine => engine.engineId === engineId));
            this.runtimeEngineId = engineIds[0] ?? null;
            this.suspended = !engineIds.length;
            engineIds.forEach(engineId => this.openedEngines.add(engineId));
            engineIds.forEach(engineId => this.selectEngine(engineId, false));
        }
        this.notifyVisibility();
        this.sweepTimer = setInterval(() => {
            screenOverlays.touch(client, INSTANCE_ID);
            for(const runner of this.runners.values()) screenOverlays.touch(client, runner.overlayId);
            screenOverlays.sweep();
        }, 250);
        this.sweepTimer.unref?.();
        desktopBoardReader.control(client, { enabled: true });
        this.configureShortcuts();
        this.syncPresses();
        this.scheduleConceal();
    }

    // Moves On Demand hears clicks on the real board. The server maps the click to a square of the read position.
    pressesWanted() {
        const root = this.parent ?? this;
        return [root, ...root.runners.values()].some(runner => runner.settings(runner.analysisEngineId()).movesOnDemand);
    }

    syncPresses() {
        const root = this.parent ?? this;
        if(!root.client) return;
        screenOverlayInput.configurePresses(root.client, this.pressesWanted());
    }

    demandFor(engineId) {
        if(!this.settings(engineId).movesOnDemand) return undefined;
        return this.demand?.fen === this.analysis?.fen ? this.demand : null;
    }

    press({ positionId, square } = {}) {
        if(!this.parent) for(const runner of this.runners.values())
            if(this.openedEngines.has(runner.analysisEngineId())) runner.press({ positionId, square });
        const state = this.state, fen = this.analysis?.fen;
        if(!state || !fen || positionId !== state[5] || !this.settings(this.analysisEngineId()).movesOnDemand) return;
        // legalMoves already belong to the analyzed side, so only those pieces answer a press.
        const moves = [...this.legalMoves].filter(code => code.startsWith(square) && !/\d/.test(code[square.length]));
        if(!moves.length || this.demand?.fen === fen && this.demand.square === square) return;
        this.rememberLines();
        this.demand = { fen, square, moves };
        // The old arrows stay up until this piece's own results replace them.
        this.keepCandidates();
        this.recallLines();
        this.publish();
        void this.search();
    }

    stop() {
        const client = this.client;
        if(!client) return;
        for(const runner of this.runners.values()) runner.stop();
        this.runners.clear();
        this.client = null;
        this.notifyVisibility();
        if(!this.parent) client.readyState = 3;
        clearInterval(this.sweepTimer);
        clearTimeout(this.shortcutRetry);
        clearTimeout(this.recoveryTimer);
        clearTimeout(this.concealTimer);
        clearTimeout(this.rawOutputTimer);
        clearTimeout(this.resultTimer);
        clearTimeout(this.boardContextTimer);
        this.boardResult = null;
        this.resultKeys.clear();
        this.rawOutputTimer = null;
        this.webhook.clear();
        this.metrics?.close();
        this.metrics = this.metricKey = null;
        this.metricShapes = [];
        this.demand = null;
        if(!this.parent) {
            screenOverlayInput.configurePresses(client, false);
            screenOverlayInput.disconnectShortcuts(client);
            desktopBoardReader.disconnect(client);
            screenOverlays.disconnect(client);
        }
        for(const [key, session] of this.sessions) {
            this.retire(session);
            setEngineLineHandler(key, null);
        }
        this.sessions.clear();
        if(!this.parent) {
            this.openedEngines.clear();
            killAllBy('instanceId', INSTANCE_ID, 'Independence mode turned off');
        }
        this.state = this.geometry = this.lastError = this.overlayError = this.lastDrawing = null;
        this.awaitingState = false;
        this.suspended = false;
        this.dynamicContext = {};
        this.boardLostAt = null;
        this.completedEvaluations.clear();
        this.dynamicGameVersion++;
        this.opponentTurnStarted = this.opponentMoveTime = null;
        this.syncDynamicContext();
        if(!this.parent) this.runtimeEngineId = null;
        this.metricPause = false;
        this.clearCandidates();
    }

    receive({ type, msg }) {
        if(type === 'screenBoardStatus' || type === 'screenBoardEvent' && msg.type !== 'state') {
            for(const runner of this.runners.values()) {
                if(this.openedEngines.has(runner.analysisEngineId())) runner.receive({ type, msg });
            }
        }
        if(type === 'screenBoardStatus') this.status(msg);
        else if(type === 'screenOverlayStatus') {
            if(msg.error && msg.error !== this.overlayError) toast('warning', msg.error, 8000);
            this.overlayError = msg.error;
        }
        else if(type === 'screenBoardPress') this.press(msg);
        else if(type === 'screenShortcut') this.shortcut(msg.action);
        else if(type === 'screenShortcutStatus') this.shortcutStatus(msg);
        else if(type !== 'screenBoardEvent') return;
        else if(msg.type === 'geometry' && !this.awaitingState) {
            this.geometry = msg.geometry;
            this.metricPause = false;
            if(this.lastDrawing && this.drawingRevision === this.publishRevision && this.lastDrawing.geometry)
                screenOverlays.receive(this.client, { ...this.lastDrawing, geometry: this.geometry },
                    this.drawingOptions(this.lastDrawing));
            else this.publish();
        }
        else if(msg.type === 'lost' && msg.held && this.pressesWanted()) {
            // Holding a piece for Moves On Demand pauses reading until release, but its arrows stay up.
        }
        else if(msg.type === 'lost') {
            this.pauseDynamicContext();
            this.metricPause = Boolean(msg.unconfirmed === true && this.state && !this.restartPending);
            this.awaitingState = true;
            this.syncDynamicContext();
            this.geometry = null;
            this.metricKey = null;
            this.metrics?.clear({ retain: this.metricPause });
            this.publish();
        }
        else if(msg.type === 'state') this.position(msg);
    }

    shortcut(action) {
        if(action === 'concealAssistance') {
            this.setHidden(!this.hidden);
        } else if(action === 'instanceRestart') {
            for(const runner of this.runners.values()) {
                if(this.openedEngines.has(runner.analysisEngineId())) void runner.restart();
            }
            void this.restart();
        }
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
        this.suspended = false;
        this.metricPause = false;
        this.restartPending = true;
        clearTimeout(this.boardContextTimer);
        this.boardLostAt = null;
        this.dynamicContext = {};
        this.completedEvaluations.clear();
        this.dynamicGameVersion++;
        this.opponentTurnStarted = this.opponentMoveTime = null;
        // The restart key is also a recovery key when no board has been found yet.
        if(!this.parent && !desktopBoardReader.rescan(this.client))
            desktopBoardReader.control(this.client, { enabled: true, rescan: true });
        this.geometry = null;
        this.awaitingState = true;
        this.syncDynamicContext();
        this.clearCandidates();
        this.publish();
        if(engine) {
            this.release(engine.engineId, true);
            this.openedEngines.add(engine.engineId);
            this.rememberOpenedEngines();
        }
        this.recoveryState = null;
        this.newGame = true;
        // A fresh confirmed reading starts the next search.
    }

    status({ active, error }) {
        if(error && error !== this.lastError) toast(active ? 'warning' : 'error', error, 6000);
        this.lastError = error || null;
        if(!active && (this.geometry || this.metricPause)) {
            this.metricPause = false;
            this.geometry = null;
            this.awaitingState = true;
            this.pauseDynamicContext();
            this.syncDynamicContext();
            this.publish();
        }
    }

    position({ state, cols, rows, event }, broadcast = true) {
        this.runtimeEngineId ??= this.analysisEngineId();
        if(!this.parent && broadcast) {
            for(const runner of this.runners.values()) {
                if(this.openedEngines.has(runner.analysisEngineId()))
                    runner.position({ state, cols, rows, event });
            }
        }
        const previousTurnAssumed = this.turnAssumed;
        this.turnAssumed = !state[4];
        const previous = this.state;
        const lostFor = this.boardLostAt == null ? null : Date.now() - this.boardLostAt;
        const recoveryExpired = lostFor != null && (lostFor < 0 || lostFor > BOARD_RECOVERY_MS);
        const sameBoard = Boolean(previous && !this.restartPending
            && this.dims?.[0] === cols && this.dims?.[1] === rows
            && previous[2] === state[2] && previous[3] === state[3]);
        const resuming = Boolean(this.awaitingState && lostFor != null && !recoveryExpired && sameBoard
            && (previousTurnAssumed || this.turnAssumed || previous[4] === state[4])
            && previous[5].split(' ')[0] === state[5].split(' ')[0]);
        if(resuming && !previousTurnAssumed) {
            // A fresh reading of the same board must not erase its proven turn or move record.
            state = [...state.slice(0, 4), previous[4], previous[5], previous[6].map(entry => entry.slice())];
            this.turnAssumed = false;
        }
        const historyContinues = previous && state[6]?.length === previous[6]?.length + 1
            && previous[6].every((entry, index) => entry[0].split(' ')[0] === state[6][index][0].split(' ')[0]);
        const sourceEvent = event;
        if(sameBoard && !resuming && !recoveryExpired && (event === 'resync'
            || (event === 'move' && !historyContinues) || (this.awaitingState && event === 'new'))) {
            const move = recoverScreenMove(previous, state, screenVariant(cols, rows), !previousTurnAssumed);
            if(move) {
                const history = previous[6].map(entry => entry.slice());
                if(history.length) history.at(-1)[0] = move.base;
                history.push([move.fen, move.from, move.to, move.promotion, null]);
                state = [...state.slice(0, 4), move.fen.split(' ')[1], move.fen, history];
                this.turnAssumed = false;
                event = 'move';
            }
        }
        this.awaitingState = false;
        clearTimeout(this.boardContextTimer);
        this.boardLostAt = null;
        const retainMetrics = Boolean(previous && previous[3] === state[3]
            && this.dims?.[0] === cols && this.dims?.[1] === rows && !this.restartPending
            && (event !== 'new' || resuming));
        const fen = state[5];
        // Without turn evidence the FEN's best guess is searched anyway, so a board seen for the
        // first time still gets a suggestion. A move, check or highlight corrects it.
        if(!state[4]) state = [...state.slice(0, 4), fen.split(' ')[1], ...state.slice(5)];
        if(previous && previous[5] === fen && previous[2] === state[2]
            && previous[3] === state[3] && previous[4] === state[4]
            && this.dims?.[0] === cols && this.dims?.[1] === rows
            && (resuming ? event === 'resume' : event !== 'new') && !this.restartPending && !recoveryExpired) {
            this.syncDynamicContext();
            return;
        }
        clearTimeout(this.resultTimer);
        this.boardResult = null;
        if(event === 'new' && !resuming) this.resultKeys.clear();
        const canConfirmResult = !this.restartPending && !previousTurnAssumed && !this.turnAssumed
            && this.dims?.[0] === cols && this.dims?.[1] === rows;
        this.restartPending = false;
        this.state = state;
        this.dims = [cols, rows];
        this.variant = screenVariant(cols, rows);
        const observedMove = event === 'move' && previous && !recoveryExpired
            && previous[2] === state[2] && previous[3] === state[3] && retainMetrics
            && state[6]?.length === previous[6]?.length + 1
            && previous[6].every((entry, index) => entry[0].split(' ')[0] === state[6][index][0].split(' ')[0]);
        const continuous = observedMove && !previousTurnAssumed && !this.turnAssumed;
        if(!continuous && !resuming) {
            this.completedEvaluations.clear();
            this.dynamicGameVersion++;
            this.opponentTurnStarted = this.opponentMoveTime = null;
        } else if(!resuming) {
            if(previous[4] !== state[2] && state[4] === state[2] && this.opponentTurnStarted != null)
                this.opponentMoveTime = Math.max(1, Date.now() - this.opponentTurnStarted);
            this.opponentTurnStarted = state[4] !== state[2] ? Date.now() : null;
        }
        if(!resuming) {
            const context = dynamicCore.getContextFromFen(fen, state[2]);
            if(observedMove && Number.isSafeInteger(this.dynamicContext.moveNumber)) {
                const previousMove = dynamicCore.getContextFromFen(previous[5], previous[2]).moveNumber;
                // A recovered reader can restart its FEN clock, but observed black moves still count.
                context.moveNumber = this.dynamicContext.moveNumber + Math.max(0,
                    context.moveNumber - previousMove, !this.turnAssumed && state[4] === 'w' ? 1 : 0);
            }
            if(!broadcast && this.parent?.state?.[5] === fen
                && Number.isSafeInteger(this.parent.dynamicContext.moveNumber))
                context.moveNumber = this.parent.dynamicContext.moveNumber;
            this.dynamicContext = { ...context,
                evaluation: this.completedEvaluations.get(this.analysisEngineId()) ?? null,
                opponentMoveTime: this.opponentMoveTime };
        }
        this.syncDynamicContext();
        const previousFen = this.analysis?.fen;
        this.rememberLines();
        this.updateAnalysis({ retainMetrics, boardChanged: true });
        const result = canConfirmResult && this.variant === 'chess'
            ? confirmedGameResult(previous, state, sourceEvent, this.analysis.playerColor) : null;
        const resultKey = result ? state[6].map(entry => entry[0]).join('\n') : null;
        if(result && !this.resultKeys.has(resultKey)) {
            this.resultKeys.add(resultKey);
            if(this.resultKeys.size > 16) this.resultKeys.delete(this.resultKeys.values().next().value);
            const client = this.client, playerColor = this.analysis.playerColor;
            this.resultTimer = setTimeout(() => {
                if(this.client !== client || this.state !== state || this.hidden || !this.geometry
                    || this.analysis.playerColor !== playerColor) return;
                this.boardResult = { id: ++this.resultSerial, kind: result, playerColor, positionId: fen, at: Date.now() };
                this.publish();
            }, 450);
            this.resultTimer.unref?.();
        }
        // Another board (a different tab, video or window) is another game for the engine too.
        this.newGame = this.newGame || (!resuming && (event === 'new' || event === 'resync')) || !previous;
        // Selecting or hovering a piece can change site highlights without changing the position.
        // Keep those drawings up until the new search replaces them, instead of blinking.
        if(previous && previousFen === this.analysis.fen) this.keepCandidates();
        else this.clearCandidates({ keepRecent: true });
        this.recallLines();
        void this.refreshBooks().then(() => this.publish());
        this.publish();
        void this.search();
    }

    updateAnalysis({ retainMetrics = false, boardChanged = false } = {}) {
        if(!this.state) return;
        this.analysis = analysisPosition(this.state, this.settings(this.analysisEngineId()));
        this.legalMoves = this.variant ? screenRoots(this.analysis.fen, this.variant) : new Set();
        if(!this.parent && boardChanged) {
            this.metricKey = null;
            if(!retainMetrics) this.metricShapes = [];
            this.metrics?.clear({ retain: retainMetrics });
        }
        if(!retainMetrics) this.lastEvalBar = null;
    }

    message(extra = {}) {
        const engine = this.engine(), state = this.state;
        if(!engine || !this.client) return;
        const settings = this.settings(engine.engineId);
        const data = { source: 'appServer', event: 'analysis', engine: engine.name, variant: this.variant,
            observedFen: state?.[5] || '', fen: this.analysis?.fen || '', turn: this.analysis?.fen.split(' ')[1] || '',
            playerColor: this.analysis?.playerColor || '', turnAssumed: Boolean(this.turnAssumed),
            concealed: this.hidden, ...extra, version: app.getVersion() };
        this.webhook.enqueue(settings, data, () => this.client && this.state === state && this.analysisEngineId() === engine.engineId
            && this.settings(engine.engineId).webhookEnabled && this.settings(engine.engineId).webhookUrl === settings.webhookUrl);
    }

    testWebhook(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).testWebhook(engineId);
        if(!savedEngines.some(engine => engine.engineId === engineId)) throw new Error('Unknown engine.');
        return this.webhook.test(this.settings(engineId), { event: 'test', engine: 'A.C.A.S',
            source: 'appServer', version: app.getVersion(), bestMove: 'Test message', fen: this.analysis?.fen || '' });
    }

    keepCandidates() {
        const shown = this.lines.filter(Boolean);
        if(shown.length) this.fallbackLines = shown;
        this.lines = [];
        this.done = false;
    }

    // A brief misread, like a click highlight flipping the turn, can return to a position that was just shown.
    // Its last results come straight back while the engine checks them again.
    linesKey() {
        return `${this.analysis?.fen}|${this.demandFor(this.analysisEngineId())?.square ?? ''}`;
    }

    rememberLines() {
        const shown = this.lines.filter(Boolean);
        const lines = shown.length ? shown : this.fallbackLines;
        if(!this.analysis || !lines.length) return;
        const key = this.linesKey();
        this.recentLines.delete(key);
        this.recentLines.set(key, lines);
        if(this.recentLines.size > 16) this.recentLines.delete(this.recentLines.keys().next().value);
    }

    recallLines() {
        const lines = this.analysis && this.recentLines.get(this.linesKey());
        if(lines) this.fallbackLines = lines;
    }

    clearCandidates({ keepRecent = false } = {}) {
        if(!keepRecent) this.recentLines.clear();
        this.notifySpeech(null);
        this.lines = [];
        this.fallbackLines = [];
        this.books = [];
        this.pick = null;
        this.done = false;
    }

    async ensureEngine(engine) {
        if(this.runnerFor(engine.engineId) !== this) return this.runnerFor(engine.engineId).ensureEngine(engine);
        const id = identifier(engine.engineId);
        const alive = findAliveEngineObj(id);
        const existing = this.sessions.get(id.identifierKey);
        if(existing && (existing.starting || alive && existing.process === alive.engineProcess)) return existing.ready;
        const session = { id, engineId: engine.engineId, waiters: [], multiPv: null, starting: true };
        this.sessions.set(id.identifierKey, session);
        setEngineLineHandler(id.identifierKey, line => this.runnerFor(engine.engineId).line(session, line));
        session.ready = (async () => {
            try {
                session.process = await startEngine(engine.path, id);
                const owner = this.runnerFor(engine.engineId);
                if(owner.sessions.get(id.identifierKey) !== session) {
                    if(!owner.sessions.has(id.identifierKey) && findAliveEngineObj(id)?.engineProcess === session.process)
                        killAllBy('identifierKey', id.identifierKey, 'Engine settings closed');
                    throw new Error('Engine session closed.');
                }
                session.process.once('close', (code, signal) => {
                    const owner = this.runnerFor(engine.engineId);
                    if(owner.sessions.get(id.identifierKey) !== session) return;
                    const active = session.searchState === owner.state && Boolean(owner.state);
                    const error = session.process.acasTerminated ? new Error('Engine session closed.')
                        : new Error(`Engine process closed (${code ?? signal}).`);
                    if(session.process.acasTerminated && owner.analysisEngineId() === engine.engineId) owner.searchToken++;
                    owner.retire(session, error);
                    if(session.process.acasTerminated) {
                        if(owner.openedEngines.delete(engine.engineId)) owner.rememberOpenedEngines();
                        if(owner.analysisEngineId() === engine.engineId) {
                            owner.suspended = true;
                            owner.scheduleConceal();
                            owner.clearCandidates();
                            owner.publish();
                        }
                        for(const runner of [(owner.parent ?? owner), ...(owner.parent ?? owner).runners.values()])
                            if(runner !== owner) runner.publish();
                    }
                    owner.sessions.delete(id.identifierKey);
                    setEngineLineHandler(id.identifierKey, null);
                    if((active || session.optionsReady) && !session.process.acasTerminated) owner.retrySearch(engine.engineId, error);
                });
                await this.request(session, 'uci', 'uciok');
                await this.request(session, 'isready', 'readyok');
                return session;
            } finally { session.starting = false; }
        })();
        session.ready.catch(() => {
            const owner = this.runnerFor(engine.engineId);
            if(owner.sessions.get(id.identifierKey) === session) owner.release(engine.engineId, true);
        });
        return session.ready;
    }

    send(session, command, type = 'system') {
        if(this.runnerFor(session.engineId) !== this) return this.runnerFor(session.engineId).send(session, command, type);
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
        if(!this.client || this.analysisEngineId() !== engineId || !this.state?.[4] || !this.legalMoves.size) return;
        const state = this.state;
        toast('error', `Independence mode could not start the search: ${error.message}`, 8000);
        if(this.recoveryState === state && this.recoveryEngine === engineId) {
            // Out of retries, so nothing remembered for this board is confirmed anymore.
            this.recentLines.clear();
            this.fallbackLines = [];
            this.publish();
            return;
        }
        this.recoveryState = state;
        this.recoveryEngine = engineId;
        const token = this.searchToken;
        clearTimeout(this.recoveryTimer);
        this.recoveryTimer = setTimeout(() => {
            if(this.searchToken !== token || this.state !== state || this.analysisEngineId() !== engineId || !this.client) return;
            this.openedEngines.add(engineId);
            this.newGame = true;
            void this.search();
        }, 200);
        this.recoveryTimer.unref?.();
    }

    line(session, line) {
        if(this.sessions.get(session.id.identifierKey) === session) {
            session.outputLines ??= [];
            session.outputLines.push(line.replace(/\r/g, '').replace(/\t/g, '    ').slice(0, 512));
            if(session.outputLines.length > 40) session.outputLines.shift();
            const settings = this.client && session.engineId === this.analysisEngineId() ? this.settings(session.engineId) : null;
            if(settings?.renderRawEngineOutput && settings.renderOnExternalSite && !this.hidden && !this.rawOutputTimer) {
                this.rawOutputTimer = setTimeout(() => {
                    this.rawOutputTimer = null;
                    const settings = this.settings(this.analysisEngineId());
                    if(this.client && !this.hidden && settings.renderRawEngineOutput && settings.renderOnExternalSite) this.publish();
                }, 100);
                this.rawOutputTimer.unref?.();
            }
        }
        const text = line.trim();
        const bestmove = /^bestmove\s/.test(text);
        const waiter = session.waiters.find(item => item.token === (bestmove ? 'bestmove' : text));
        if(waiter) {
            const primary = session.primaryScore;
            if(bestmove && primary?.value != null && primary.code === text.split(/\s+/)[1]
                && this.sessions.get(session.id.identifierKey) === session
                && primary.gameVersion === this.dynamicGameVersion)
                this.completedEvaluations.set(session.engineId, primary.value);
            waiter.resolve();
            return;
        }
        const state = session.searchState;
        if(bestmove) {
            clearTimeout(session.deadline);
            session.searchState = null;
        }
        if(!state || state !== this.state || session.engineId !== this.analysisEngineId()
            || this.sessions.get(session.id.identifierKey) !== session) return;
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
            const score = completedScore(this.lines[0], this.analysis.fen, state[2]);
            if(score != null) this.completedEvaluations.set(session.engineId, score);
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
        const entry = { code, cp: value('cp'), mate: value('mate'), pv: tokens.slice(pv + 1, pv + 4) };
        if(rank === 1) {
            session.primaryScore = { code, value: completedScore(entry, this.analysis.fen, state[2]),
                gameVersion: this.dynamicGameVersion };
            session.lastRawInfo = text.slice(0, 8192);
            const info = key => { const at = tokens.indexOf(key); return at >= 0 ? tokens[at + 1] : ''; };
            session.lastInfo = Object.fromEntries(['depth', 'seldepth', 'nodes', 'nps', 'time', 'hashfull', 'tbhits', 'multipv',
                'currmove', 'currmovenumber'].map(key => [key, info(key)]));
            session.lastInfo.pv = tokens.slice(pv + 1).join(' ');
        }
        const previous = this.lines[rank - 1];
        if(previous?.code === entry.code && previous.cp === entry.cp && previous.mate === entry.mate
            && previous.pv?.join(' ') === entry.pv.join(' ')) return;
        this.lines[rank - 1] = entry;
        if(!settings.onlyTopMoves || settings.searchMode === 'infinite'
            || settings.renderOnExternalSite && settings.renderEvalBar && rank === 1) this.publish();
    }

    async refreshBooks() {
        const state = this.state;
        const engineId = this.analysisEngineId();
        const settings = this.settings(engineId);
        const analysis = this.analysis;
        const fen = analysis?.fen;
        const book = this.variant === 'chess' && state && analysis?.allowed ? await this.asset('book', settings.book) : null;
        if(this.state !== state || this.analysis !== analysis || this.analysisEngineId() !== engineId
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
        if(!this.client || !state || this.suspended || this.parent && !this.openedEngines.has(engine?.engineId)) return;
        if(!engine) {
            if(!this.warnedEngine) toast('warning', 'Add an engine to get suggestions in independence mode.', 6000);
            this.warnedEngine = true;
            return;
        }
        const token = this.searchToken = (this.searchToken || 0) + 1;
        let session;
        try {
            const demand = this.demandFor(engine.engineId);
            if(!state[4] || !variant || !this.analysis?.allowed || !this.legalMoves.size || this.awaitingState || demand === null) {
                session = this.sessions.get(identifier(engine.engineId).identifierKey);
                if(session) await this.stopSearch(session);
                return;
            }
            if(!this.openedEngines.has(engine.engineId)) {
                this.openedEngines.add(engine.engineId);
                this.rememberOpenedEngines();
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
            const requested = Math.min(settings.onlyShowWarningMoves ? Math.min(200, this.legalMoves.size) : settings.suggestions,
                demand?.moves.length ?? Infinity);
            const count = Math.max(multi?.min ?? 1, Math.min(requested, multi?.max ?? requested));
            const changeMulti = multi && session.multiPv !== count;
            if(changeMulti) {
                this.send(session, formatSetOption(multi.name, count));
                session.multiPv = count;
            }
            if(this.newGame) this.send(session, 'ucinewgame');
            const changeDynamic = this.applyDynamicOptions(session, options);
            if(this.newGame || changeMulti || changeDynamic) {
                this.newGame = false;
                session.setupReady = this.request(session, 'isready', 'readyok').finally(() => { session.setupReady = null; });
                await session.setupReady;
                if(token !== this.searchToken || !this.client || this.state !== state) return;
            }
            if(this.lines.length && (this.done || !settings.onlyTopMoves || settings.searchMode === 'infinite'))
                this.fallbackLines = this.lines.filter(Boolean).slice(0, requested);
            this.done = false;
            this.lines = [];
            this.send(session, screenEnginePosition(state, this.analysis.fen, variant, settings.sendMoveHistory));
            session.searchState = state;
            session.startedAt = Date.now();
            session.lastInfo = {};
            session.lastRawInfo = '';
            session.primaryScore = null;
            this.send(session, goCommand(settings) + (demand ? ` searchmoves ${demand.moves.join(' ')}` : ''));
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
        if(!this.client || this.hidden || !this.geometry || !this.state || !this.settings(this.analysisEngineId()).speechEnabled)
            this.notifySpeech(null);
        const revision = this.publishRevision = (this.publishRevision || 0) + 1;
        this.render(revision).catch(error => console.error('Independence mode drawing failed:', error));
    }

    notifySpeech(value) {
        const key = value ? JSON.stringify(value) : '';
        if(key === (this.speechKey || '')) return;
        this.speechKey = key;
        if(mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('independentSpeech', value);
    }

    refreshMetrics() {
        if(this.parent) return;
        const settings = this.settings(BOARD_SETTINGS_ID), state = this.state;
        if(!state || !settings.renderOnExternalSite || !metricFlags.some(key => key !== 'renderSquareAsDots' && settings[key])) {
            this.metricKey = null;
            this.metricShapes = [];
            this.metrics?.clear();
            return;
        }
        if(this.metricPause || !this.geometry) return;
        const input = { fen: state[5], playerColor: state[2], variant: this.variant, settings,
            squareSize: this.geometry?.rect?.width / (this.dims?.[0] || 8) || 100 };
        const key = JSON.stringify([input.fen, input.playerColor, input.variant, input.squareSize,
            settings.renderVisionSide, ...metricFlags.map(flag => settings[flag])]);
        if(key === this.metricKey) return;
        const replacing = Boolean(this.metricKey);
        this.metricKey = key;
        if(replacing) this.metrics?.clear({ retain: true });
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
                    if(this.client !== client || this.metricKey !== key) return;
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

    drawingOptions(snapshot) {
        const result = this.boardResult;
        const settings = this.settings(this.analysisEngineId());
        const offsets = { left: 0, right: 0, top: 0, bottom: 0 };
        const root = this.parent ?? this;
        for(const runner of [root, ...root.runners.values()]) {
            if(runner === this) break;
            if(!this.openedEngines.has(runner.analysisEngineId())) continue;
            const other = runner.settings(runner.analysisEngineId());
            if(!other.renderOnExternalSite) continue;
            if(other.renderEvalBar) offsets[other.evalBarSide] += 29;
            if(other.renderRawEngineOutput) offsets[other.rawEngineOutputSide] += other.rawEngineOutputSide === 'bottom' ? 165 : 325;
        }
        return { boardCorners: !this.parent, boardIntro: !this.parent, inputGroup: INSTANCE_ID,
            panelLayout: {
                evalBarSide: settings.renderOnExternalSite && settings.renderEvalBar ? settings.evalBarSide : null,
                rawEngineOutputSide: settings.renderOnExternalSite && settings.renderRawEngineOutput ? settings.rawEngineOutputSide : null,
                offsets
            },
            boardResult: !this.parent && result && snapshot.visible && !this.hidden && result.positionId === snapshot.positionId
                && result.playerColor === this.analysis?.playerColor
                && Date.now() - result.at < 3000 ? { id: result.id, kind: result.kind } : null,
            retainMetrics: this.metricPause && !this.hidden && !this.restartPending };
    }

    async render(revision) {
        const client = this.client;
        if(!client) return;
        const [cols, rows] = this.dims || [8, 8];
        const state = this.state;
        this.refreshMetrics();
        const boardSettings = !this.parent ? this.settings(BOARD_SETTINGS_ID) : null;
        const engineVisible = !this.suspended && (!this.parent || this.openedEngines.has(this.analysisEngineId()));
        const snapshot = { instanceId: this.overlayId,
            visible: Boolean(this.geometry && state && !this.hidden
                && (engineVisible || boardSettings?.renderOnExternalSite)), geometry: this.geometry,
            orientation: state?.[3] === 'b' ? 'b' : 'w', dimensions: [cols, rows], shapes: [] };
        if(snapshot.visible && state[4]) {
            snapshot.positionId = state[5];
            const settings = this.settings(this.analysisEngineId());
            const ready = this.done || !settings.onlyTopMoves || settings.searchMode === 'infinite';
            const lines = ready && this.lines.length ? this.lines.filter(Boolean).slice(0, settings.onlyShowWarningMoves ? 200 : settings.suggestions)
                : this.fallbackLines;
            let moves = [];
            const demand = this.demandFor(this.analysisEngineId());
            const books = demand === undefined ? this.books : this.books.filter(book => demand?.moves.includes(book.code));
            if(engineVisible && settings.useForSuggestions && this.analysis?.allowed && (lines.length || books.length)) {
                const personality = this.variant === 'chess' ? await this.asset('personality', settings.personality) : null;
                const kept = this.pick?.fen === state[5] ? this.pick.move : null;
                moves = await arrangeMoves({ lines: ready || lines.length ? lines : null, books, fen: this.analysis.fen,
                    settings: { ...settings, playerColor: this.analysis.playerColor }, personality, kept });
            }
            if(revision !== this.publishRevision || client !== this.client || state !== this.state) return;
            const spokenMove = moves[0];
            const speechMove = spokenMove && parseSpeechMove(spokenMove.code);
            this.notifySpeech(settings.speechEnabled && this.analysis?.allowed && speechMove ? {
                key: `${this.dynamicGameVersion}:${this.analysisEngineId()}:${state[5]}:${spokenMove.code}:${spokenMove.detail}`,
                move: { ...speechMove, fen: this.analysis.fen, chessVariant: this.variant,
                    useChess960: this.variant === 'chess960', hintDetail: spokenMove.detail },
                opponent: this.analysis.fen.split(' ')[1] !== this.analysis.playerColor,
                rate: settings.speechRate, voice: settings.speechVoice
            } : null);
            if(settings.funnel !== 'off' && moves.length === 1) this.pick = { fen: state[5], move: moves[0] };
            const opacity = settings.renderingOpacity / 100;
            const boardOpacity = (boardSettings?.renderingOpacity ?? 100) / 100;
            const metrics = (boardSettings?.renderOnExternalSite ? this.metricShapes : []).map(shape => ({ ...shape, config: { ...shape.config,
                style: `opacity: ${boardOpacity};${(shape.config.style || '').replace(
                    /opacity\s*:\s*([\d.]+)\s*;/g, (_match, value) => `opacity: ${Number(value) * boardOpacity};`)}`
            } }));
            const opponentTurn = this.analysis?.fen.split(' ')[1] !== this.analysis?.playerColor;
            const futures = moves.length ? await futureLines(moves, { fen: this.analysis.fen, variant: this.variant,
                settings: { ...settings, playerColor: this.analysis.playerColor } }) : [];
            if(revision !== this.publishRevision || client !== this.client || state !== this.state) return;
            snapshot.shapes = [...metrics, ...moveShapes(moves, settings, opponentTurn, futures)];
            if(engineVisible && settings.renderEvalBar && settings.renderOnExternalSite && this.analysis?.allowed) {
                const bar = evaluationBar(this.lines[0], this.analysis.fen, settings.renderingOpacity);
                if(bar) this.lastEvalBar = bar;
                if(this.lastEvalBar) snapshot.evalBar = { ...this.lastEvalBar,
                    opacity: settings.renderingOpacity / 100, side: settings.evalBarSide };
            } else this.lastEvalBar = null;
            if(engineVisible && settings.renderRawEngineOutput && settings.renderOnExternalSite && this.analysis?.allowed) {
                const session = this.sessions.get(identifier(this.analysisEngineId()).identifierKey);
                snapshot.rawEngineOutput = { lines: session?.outputLines || [],
                    side: settings.rawEngineOutputSide, opacity };
            }
        }
        if(revision !== this.publishRevision || client !== this.client) return;
        this.lastDrawing = snapshot;
        this.drawingRevision = revision;
        screenOverlays.receive(client, snapshot, this.drawingOptions(snapshot));
    }

    async engineOptions(engineId) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).engineOptions(engineId);
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!engine) throw new Error('Unknown engine.');
        const { id } = await this.ensureEngine(engine);
        const definitions = findAliveEngineObj(id)?.uciOptions;
        const options = [...(definitions?.values() ?? [])]
            .filter(option => !MANAGED_OPTIONS.has(option.name.toLowerCase()))
            .map(option => ({ ...option, dynamic: Boolean(dynamicOptionDefinition(option)) }));
        const values = Object.fromEntries(getSavedUciOptionsToReplay(getSavedEngineOptions(id.savedOptionsIdentifierKey), definitions));
        return { options, values };
    }

    applyDynamicOptions(session, definitions) {
        const curves = this.curves(session.engineId);
        const names = new Set([...Object.keys(curves).filter(key => key.startsWith('uci:')).map(key => key.slice(4)),
            ...session.dynamicOptions?.keys() ?? []]);
        if(!names.size) return false;
        const values = Object.fromEntries(getSavedUciOptionsToReplay(
            getSavedEngineOptions(session.id.savedOptionsIdentifierKey), definitions));
        session.dynamicOptions ??= new Map();
        let changed = false;
        for(const name of names) {
            const option = findUciOption(definitions, name);
            if(!dynamicOptionDefinition(option)) continue;
            const base = optionDefault(option, values);
            const value = resolveDynamicOption(option, base, curves[`uci:${name}`], this.dynamicContext);
            if(!validOptionValue(option, value) || /[\r\n\0]/.test(String(value)))
                throw new Error(`Invalid dynamic value for ${option.name}.`);
            if(session.dynamicOptions.get(name) !== value) {
                this.send(session, formatSetOption(option.name, value));
                changed = true;
            }
            if(curves[`uci:${name}`]) session.dynamicOptions.set(name, value);
            else session.dynamicOptions.delete(name);
        }
        return changed;
    }

    async setEngineOption(engineId, name, value) {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).setEngineOption(engineId, name, value);
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!engine) throw new Error('Unknown engine.');
        const session = await this.ensureEngine(engine);
        const option = findUciOption(findAliveEngineObj(session.id)?.uciOptions, name);
        if(!option || MANAGED_OPTIONS.has(name.toLowerCase()) || !validOptionValue(option, value) || /[\r\n\0]/.test(String(value)))
            throw new Error('Invalid engine option.');
        if(engineId === this.analysisEngineId() && this.state) this.searchToken++;
        const apply = (session.optionsReady ?? Promise.resolve()).then(async () => {
            if(session.setupReady) await session.setupReady;
            await this.stopSearch(session);
            const command = formatSetOption(option.name, value);
            this.send(session, command);
            await this.request(session, 'isready', 'readyok');
            if(this.sessions.get(session.id.identifierKey) !== session) throw new Error('Engine session closed.');
            saveEngineOptions(command, session.id);
            session.dynamicOptions?.delete(option.name);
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
                if(this.sessions.get(session.id.identifierKey) === session && engineId === this.analysisEngineId()) void this.search();
            }
        }
        return true;
    }

    // Engines opened only to show their options should not keep running.
    release(engineId, force = false, reason = 'Engine settings closed') {
        if(this.runnerFor(engineId) !== this) return this.runnerFor(engineId).release(engineId, force, reason);
        if(!force && this.client && (this.openedEngines.has(engineId)
            || engineId === this.selectedEngineId() && !this.parent && !this.suspended)) return;
        this.openedEngines.delete(engineId);
        const { identifierKey } = identifier(engineId);
        const session = this.sessions.get(identifierKey);
        if(session) this.retire(session);
        setEngineLineHandler(identifierKey, null);
        this.sessions.delete(identifierKey);
        killAllBy('identifierKey', identifierKey, reason);
    }
}

export const independentRunner = new IndependentRunner();
