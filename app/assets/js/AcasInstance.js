import loadEngine from './instance/loadEngine.js';
import engineMessageProcessor from './instance/engineMessageProcessor.js';
import renderMetric from './instance/renderMetric.js';
import { LOCAL_PLAY_DOMAIN } from './gui/localPlayTranslations.js';
import renderFeedback, { clearFeedback, syncFeedbackContainerState } from './instance/renderFeedback.js';
import Interface from './instance/Interface.js';
import updateSettings from './instance/updateSettings.js';
import calculateBestMoves from './instance/calculateBestMoves.js';
import setupEnvironment from './instance/setupEnvironment.js';
import engineStartNewGame from './instance/engineStartNewGame.js';
import syncDynamicSettings from './instance/syncDynamicSettings.js';
import applyDynamicOption from './instance/applyDynamicOption.js';
import { setDynamicSettingsContext, removeDynamicSettingsContext } from './gui/dynamicSettings.js';
import { sendUciToExternalEngine, closeAllExternalEnginesWithId, sendScreenOverlay, clearScreenOverlay } from './AcasWebSocketClient.js';
import { removeInstance } from './instanceManager.js';
import { updatePipData, updatePipHints, syncPictureInPicture, pipSettingKeys } from './gui/pip.js';
import { formatMoveNotationAsync, getMoveSpeechConfig, variantLegalRootMoves } from './misc/moveNotation.js';
import { variantConfig } from './misc/variantPosition.js';
import { legalBookMoves, legalRootMoves } from './instance/enginePosition.js';
import { feedbackQualityText } from './misc/feedbackText.js';
import { isActivityLoggingEnabled, logActivity } from './misc/activityLog.js';
import { hintSettingKeys, getHintSettings, filterHintMoves, presentHintMove } from './misc/learningHints.js';
import SuggestionMix, { suggestionMixKeys } from './instance/suggestionMix.js';
import { removeMetricShapes } from './instance/metricShapes.js';
import { hasPersonalityBias, parsePersonalitySetting, rankProfileMoves } from './personality/profile.js';
import { watchPieceTheme } from './misc/pieceThemes.js';
import { collectFutureMoves, futureMoveKeys } from './instance/futureMoves.js';
import FutureLine from './instance/futureLine.js';

const logEngineMessages = false,
      debugLogsEnabled = false;

const ALL_MOVES_MULTIPV = 200;

const configKeys = Object.freeze([
    'engineElo', 'engineEnemyElo', 'moveSuggestionAmount', 'arrowOpacity',
    'displayMovesOnExternalSite', 'showMoveGhost', 'onlyShowTopMoves', 'maxMovetime',
    'chessVariant', 'chessEngine', 'useExternalChessEngine', 'lc0Weight', 'modernLc0Weight', 'maia3Model', 'maia3Provider',
    'engineNodes', 'chessFont', 'useChess960', 'alwaysMyTurn', 'openingBookName', 'personality',
    'onlyCalculateOwnTurn', 'ttsVoiceEnabled', 'ttsVoiceName',
    'ttsVoiceSpeed', 'ttsTranslateAudio', 'ttsAnnounceEnemyMoves', 'ttsAnnounceEvaluation', 'chessEngineProfile', 'primaryArrowColorHex',
    'secondaryArrowColorHex', 'opponentArrowColorHex', 'bookMoveColorHex',
    'mistakeArrowColorHex', 'blunderArrowColorHex', 'missArrowColorHex', 'onlyShowWarningMoves',
    'markMistakeMoves', 'markBlunderMoves', 'markMissMoves',
    'bookMoveOpacity', 'reverseSide', 'engineEnabled', 'autoMove', 'autoMoveLegit',
    'autoMoveRandom', 'autoMoveAfterUser', 'legitModeType', 'enableEveryPieceEvals',
    'moveDisplayDelay', 'renderSquarePlayer', 'renderSquareEnemy',
    'renderSquareContested', 'renderSquareSafe', 'renderSquareAsDots', 'renderPiecePlayerCapture',
        'renderPieceEnemyCapture', 'renderPieceLongRange', 'renderPieceLongRangeStraight', 'renderKnightVision', 'renderVisionSide', 'renderOnExternalSite', 'feedbackOnExternalSite',
    'enableMoveRatings', 'enableEnemyFeedback', 'feedbackEngineDepth', 'learningMode', 'learningPvAnimation',
    'learningPvAnimationStopOnEnemyMove', 'feedbackInPip', 'feedbackMoveCounts', 'feedbackEloEstimate', 'feedbackEmojis',
    'enableAdvancedElo', 'advancedEloDepth', 'advancedSearchMode', 'advancedSearchMovetime', 'moveAsFilledSquares',
    'movesOnDemand', ...hintSettingKeys, ...pipSettingKeys, ...suggestionMixKeys, ...futureMoveKeys, 'externalChessEngine'
].reduce((o, k) => (o[k] = k, o), {}));

export default class AcasInstance {
    constructor(domain, instanceID, chessVariant, onLoadCallbackFunction, transport = null) {
        this.configKeys = configKeys;
        this.loadEngine = loadEngine;
        this.engineMessageProcessor = engineMessageProcessor;
        this.renderMetric = renderMetric;
        this.renderFeedback = renderFeedback;
        this.updateSettings = updateSettings;
        this.syncDynamicSettings = syncDynamicSettings;
        this.applyDynamicOption = applyDynamicOption;
        this.calculateBestMoves = calculateBestMoves;
        this.setupEnvironment = setupEnvironment;
        this.engineStartNewGame = engineStartNewGame;
        this.logEngineMessages = logEngineMessages;
        this.debugLogsEnabled = debugLogsEnabled;
        this.Interface = new Interface(this);
        this.suggestionMix = new SuggestionMix(this);
        this.config = {};

        Object.values(this.configKeys).forEach(key => { // setup config getters/setters
            this.config[key] = {
                get: profile => GET_GM_CFG_VALUE(key, this.instanceID, profile),
                set: null
            };
        });

        this.getConfigValue = async (key, profile) => {
            const name = typeof profile === 'object' ? profile?.name : profile;
            const snapshot = this.applyingSettings?.get(name)
                ?? (!this.pV?.[name]?.engineSettingsReady ? this.pV?.[name]?.startupConfig : null);
            if(snapshot && Object.hasOwn(snapshot, key)) return snapshot[key];
            return await this.config[key]?.get(profile);
        }

        this.getConfigValues = async (keys, profile) => {
            const name = typeof profile === 'object' ? profile?.name : profile;
            const snapshot = this.applyingSettings?.get(name)
                ?? (!this.pV?.[name]?.engineSettingsReady ? this.pV?.[name]?.startupConfig : null);
            const missing = keys.filter(key => !snapshot || !Object.hasOwn(snapshot, key));
            const values = missing.length ? await GET_GM_CFG_VALUES(missing, this.instanceID, profile) : {};
            for(const key of keys) {
                if(snapshot && Object.hasOwn(snapshot, key)) values[key] = snapshot[key];
            }
            return values;
        };

        this.isLearningProfile = profile => Boolean(this.pV?.[profile]?.learningMode);
    
        this.setConfigValue = (key, val, profile) => { // not used currently
            return this.config[key]?.set(val, profile);
        }

        this.instanceReady = false;
        this.instanceClosed = false;
        this.environmentSetupRun = false;

        this.domain = domain;
        this.instanceID = instanceID;
        logActivity('instance', `Instance created for ${domain}.`, { instanceID, site: domain });

        this.onLoadCallbackFunction = onLoadCallbackFunction;

        this.chessground = null;
        this.instanceElem = null;
        this.BoardDrawer = null;
        this.boardDimensions = { 'width': 8, 'height': 8 };

        this.currentFen = null;
        this.defaultStartpos = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        this.detectedChessVariant = FORMAT_VARIANT(chessVariant);
        this.activeVariant = '';
        this.variantStartPosFen = null;
        this.lastOrientation = null;
        this.lastTurn = null;
        this.lastAcceptedBasicFen = null;

        this.engines = [];
        this.activeEnginesAmount = 0;
        this.variantNotSupportedByEngineAmount = 0;
        this.freezeEngineKilling = {};
        this.MoveEval = null;
        this.BoardPiecesEval = null;

        this.pV = {}; // profile variables

        this.unprocessedPackets = [];
        this.interfacePollingActive = false;

        this.gameStateHistory = [];
        // Latest board state received from the userscript (getBoardState in acas.user.js)
        this.boardState = { rev: -1, playerColor: null, boardOrientation: null, turn: null, fen: null, history: [] };
        
        this.profileVariables = class {
            constructor() {
                this.chessVariants = ['chess'];
        
                this.chessVariant = null;
                this.useChess960 = null;
                this.lc0WeightName = null;
        
                this.searchDepth = null;
                this.engineNodes = null;

                this.multiPV = 2;
        
                this.currentMovetimeTimeout = null;
                this.currentStopTimeout = null;
        
                this.pastMoveObjects = [];
                this.bestMoveMarkingElem = null;
                this.activeGuiMoveMarkings = [];
                this.bookMoveMarkings = [];
                this.activeMetrics = [];
                this.activeFeedbackDisplays = [];
                this.pendingMoveDisplay = null;
        
                this.lastCalculatedFen = null;
                this.pendingCalculations = [];
        
                this.lastFen = null;
                this.lastFeedbackFen = null;

                this.activePieceEvalDisplays = [];

                this.usingAdvancedMode = null;

                this.futureMoves = [];
                this.activeFutureMoveMarkings = [];
        
                this.currentSpeeches = [];
            }
        
            static async create(t, profileName, resolvedConfig) {
                const instance = new this();
        
                const variantFromConfig = await t.getConfigValue(t.configKeys.chessVariant, profileName);
                const use960FromConfig = await t.getConfigValue(t.configKeys.useChess960, profileName);

                const detectedVariant = resolvedConfig?.dynamicSettings?.chessVariant?.enabled
                    ? variantFromConfig : t.detectedChessVariant || variantFromConfig;

                instance.chessVariant = IS_VARIANT_960(detectedVariant)
                    ? FORMAT_VARIANT('chess')
                    : FORMAT_VARIANT(detectedVariant || 'chess');
                instance.useChess960 = IS_VARIANT_960(detectedVariant) ? true : use960FromConfig;
                instance.lc0WeightName = await t.getConfigValue(t.configKeys.lc0Weight, profileName);
                instance.modernLc0Weight = await t.getConfigValue(t.configKeys.modernLc0Weight, profileName);
                instance.maia3Model = await t.getConfigValue(t.configKeys.maia3Model, profileName);
                instance.maia3Provider = await t.getConfigValue(t.configKeys.maia3Provider, profileName);
                instance.useExternalChessEngine = await t.getConfigValue(t.configKeys.useExternalChessEngine, profileName);
                instance.requestedEngine = await t.getConfigValue(t.configKeys.chessEngine, profileName);
                instance.externalChessEngine = await t.getConfigValue(t.configKeys.externalChessEngine, profileName);
                instance.learningMode = Boolean(await t.getConfigValue(t.configKeys.learningMode, profileName));
                try {
                    instance.personality = parsePersonalitySetting(await t.getConfigValue(t.configKeys.personality, profileName));
                } catch(error) {
                    console.error('Invalid personality:', error);
                    toast.error(`Invalid personality for "${profileName}". Re-import it.`, 8000);
                }
                instance.learningPvAnimation = Boolean(await t.getConfigValue(t.configKeys.learningPvAnimation, profileName));
                instance.learningPvAnimationStopOnEnemyMove = await t.getConfigValue(t.configKeys.learningPvAnimationStopOnEnemyMove, profileName) !== false;

                for(const key of ['feedbackInPip', 'feedbackMoveCounts', 'feedbackEloEstimate', 'enableMoveRatings', 'enableEnemyFeedback']) {
                    instance[key] = Boolean(await t.getConfigValue(t.configKeys[key], profileName));
                }

                for(const key of pipSettingKeys) {
                    instance[key] = await t.getConfigValue(key, profileName);
                }
        
                return instance;
            }
        };

        this.CommLink = transport || new CommLinkHandler(`backend_${this.instanceID}`, {
            'singlePacketResponseWaitTime': 1500,
            'maxSendAttempts': 3,
            'statusCheckInterval': 1,
            'silentMode': true,
            'functions': {
                'getValue': USERSCRIPT.getValue,
                'setValue': USERSCRIPT.setValue,
                'deleteValue': USERSCRIPT.deleteValue,
                'listValues': USERSCRIPT.listValues,
                'addValueChangeListener': USERSCRIPT.addValueChangeListener,
            }
        });

        this.CommLink.registerSendCommand('ping');
        this.CommLink.registerSendCommand('getFen');
        this.CommLink.registerSendCommand('getBoardState');
        this.CommLink.registerSendCommand('renderVisualsToSite');
        // Historical hints must never reach the live site (or trigger Auto Move).
        const renderVisualsToSite = this.CommLink.commands.renderVisualsToSite.bind(this.CommLink.commands);
        this.CommLink.commands.renderVisualsToSite = entries => renderVisualsToSite(entries?.map(entry =>
            this.isLearningProfile(entry.profileID) && ['move', 'book', 'feedback'].includes(entry.category) ? {
                profileID: entry.profileID, category: entry.category, isFuture: true,
                positionFen: this.currentFen,
                feedbackFen: this.currentFen, feedbackRevision: entry.feedbackRevision
            } : entry
        ));
        this.CommLink.registerSendCommand('updateDynamicContext');
        this.CommLink.registerSendCommand('updateRestartListener');
        this.CommLink.registerSendCommand('updateConcealAssistanceListener');
        this.CommLink.registerSendCommand('applyAssistanceConcealment');
        this.CommLink.registerSendCommand('updateServerInputActions');

        this.CommLinkReceiver = this.CommLink.registerListener(`frontend_${this.instanceID}`, packet => {
            try {
                if(this.instanceReady)
                    return this.processPacket(packet);

                this.unprocessedPackets.push(packet);

                return true;
            } catch(e) {
                console.error('Instance:', this.domain, this.instanceID, e);
                return null;
            }
        });

        this.externalEngineStatusChannel = new BroadcastChannel(EXTERNAL_STATUS_BROADCAST_NAME);
        this.externalEngineStatusChannel.onmessage = (event) => {
            const { statusType, reason, engineId, profileName, instanceId, recoverable, restartOnRequest } = event.data;
            const profileVariables = this.pV[profileName];
            const isCurrentEngine = this.instanceID === instanceId && !this.instanceClosed
                && profileVariables?.useExternalChessEngine
                && String(profileVariables.externalChessEngine) === String(engineId);

            if(!isCurrentEngine) return;

            const identifierKey = JSON.stringify([profileVariables.externalChessEngine, profileName, this.instanceID]);
            const isRecoveryShutdown = reason === 'Relaunch'
                || reason === `All engines with identifierKey "${identifierKey}" were closed by client`;
            const shouldNotifyClosing = !profileVariables.recoveringSearch || !isRecoveryShutdown;

            switch(statusType) {
                case 'engineDeathCertificate':
                    if(recoverable || reason === 'Engine process closed') {
                        this.recoverExternalEngineSearch(profileName, null, reason).catch(console.error);
                    } else if(shouldNotifyClosing) {
                        this.notifyAcasAboutEngineClosing(profileName, restartOnRequest === true);
                    }

                    break;
            }
        };

        this.externalEngineUciChannel = new BroadcastChannel(EXTERNAL_UCI_BROADCAST_NAME);
        this.externalEngineUciChannel.onmessage = (event) => {
            const { line, profileName, engineId, instanceId, optionsRestored } = event.data;
            const profileVariables = this.pV[profileName];
            const isCurrentEngine = this.instanceID === instanceId && !this.instanceClosed
                && profileVariables?.useExternalChessEngine
                && String(profileVariables.externalChessEngine) === String(engineId);

            if(!isCurrentEngine) return;

            if(line.trim() === 'uciok')
                profileVariables.externalEngineOptionsRestored = optionsRestored === true;

            this.engineMessageProcessor(line, profileName).catch(console.error);
        };

        this.guiBroadcastChannel = new BroadcastChannel(GUI_BROADCAST_NAME);
        this.guiBroadcastChannel.onmessage = async e => {
            if(this.instanceClosed) return;
            const msg = e.data;
            // These saves can supply the missing engine or weights needed for startup.
            if(!this.instanceReady && !(msg.type === 'settingSave'
                && ['externalChessEngine', 'modernLc0Weight', 'maia3Model', 'maia3Provider'].includes(msg.data?.key))) return;

            switch(msg.type) {
                case 'settingSave': {
                    const isFirstTime = msg?.data?.isFirstTime;
                    if(msg.data?.instanceID != null && String(msg.data.instanceID) !== String(this.instanceID)) break;
                    if(msg.data?.key === CONCEAL_ASSISTANCE_ACTIVE_KEY) {
                        await SYNC_ASSISTANCE_CONCEALMENT();
                        break;
                    }
                    if(['isUserscriptGhost', 'ghostScreenOverlay', 'ghostScreenCapture', 'ghostScreenOffsetX', 'ghostScreenOffsetY'].includes(msg.data?.key)) break;
                    if(!isFirstTime && !msg.data?.noProfile && msg.data?.profile?.name)
                        await this.syncDynamicSettings(msg.data.profile.name, [msg.data.key], msg.data.isDirectlyCausedByUser);
                    else if(!isFirstTime) await this.updateSettings(msg);
                    break;
                }
                case 'dynamicSettingsChange': {
                    const data = msg.data;
                    if(data?.instanceID != null && String(data.instanceID) !== String(this.instanceID)) break;
                    if(!data?.profile || !data?.key) break;
                    const isPresentationSetting = hintSettingKeys.includes(data.key) || data.key === this.configKeys.renderSquareAsDots
                        || data.key === CONCEAL_ASSISTANCE_ACTIVE_KEY;
                    if(isPresentationSetting) {
                        await this.syncDynamicSettings(data.profile, [data.key]);
                        break;
                    }
                    this.engineStopCalculating(data.profile, 'Dynamic graph changed');
                    await this.syncDynamicSettings(data.profile, [data.key]);
                    if(this.currentFen && this.pV[data.profile]?.engineSettingsReady) {
                        this.engineStopCalculating(data.profile, 'Dynamic graph changed');
                        await this.renderMetric(this.currentFen).catch(console.error);
                        this.pV[data.profile]?.pendingCalculations?.forEach(calculation => { calculation.fen = null; });
                        this.calculateBestMoves(this.currentFen, { specificProfileName: data.profile, skipValidityChecks: true });
                    }
                    break;
                }
                case 'profilesChanged': {
                    if(msg.data?.instanceID != null && String(msg.data.instanceID) !== String(this.instanceID)) break;
                    const profiles = await GET_PROFILES(this.instanceID);
                    if(this.instanceClosed) break;
                    const names = new Set(profiles.filter(Boolean).map(profile => profile.name));
                    for(const name of Object.keys(this.pV)) {
                        if(!names.has(name)) this.killEngine(name);
                    }
                    await this.suggestionMix?.configure();
                    break;
                }
                case 'newProfileMade':
                    if(msg.data?.instanceID != null && String(msg.data.instanceID) !== String(this.instanceID)) break;
                    const profileName = msg?.data?.profileName;
                    if(await GET_PROFILE_FOR_INSTANCE(profileName, this.instanceID))
                        await this.createAndLoadSpecificEngine(profileName);

                    break;
            }
        };

        this.dynamicButtonPressChannel = new BroadcastChannel(DYNAMIC_BUTTONPRESS_BROADCAST_NAME);
        this.dynamicButtonPressChannel.onmessage = async e => {
            const { uciOptionName, profileName } = e.data;

            if(typeof uciOptionName === 'string' && typeof profileName === 'string')
                this.setEngineOption(uciOptionName, null, true, profileName);
            else
                toast.error(TRANS_OBJ?.dynamicButtonPressParseError ?? 'Failed to activate the button press, parsing the option failed.', 1000);
        };

        this.loadOpeningBook();
        this.loadEngines();
    }

    async updateAdvancedModeStatus(profileName, value) {
        this.pV[profileName].usingAdvancedMode = value
            ? value
            : await this.getConfigValue(this.configKeys.enableAdvancedElo, profileName);
    }

    async createAndLoadSpecificEngine(profileName, resolvedConfig) {
        this.currentFen = this.boardState.fen;
        if(this.instanceClosed) return;
        if(this.currentFen && DynamicSettingsCore.getVariableValue('pieceCount', DynamicSettingsCore.getContext(this.instanceID)) === null) {
            const playerColor = await this.getPlayerColor();
            if(this.instanceClosed) return;

            setDynamicSettingsContext(this.instanceID, this.currentFen, { playerColor });
        }
        this.killEngine(profileName);

        this.pV[profileName] = await this.profileVariables.create(this, profileName, resolvedConfig);
        this.analysisRevision = (this.analysisRevision || 0) + 1;
        this.pV[profileName].analysisKey = this.analysisRevision;
        this.pV[profileName].startupConfig = resolvedConfig;
        if(this.instanceClosed) { delete this.pV[profileName]; return; }
        syncFeedbackContainerState(this);
        this.effectiveSettings ??= new Map();
        const profile = resolvedConfig ? { config: resolvedConfig } : await GET_PROFILE_FOR_INSTANCE(profileName, this.instanceID);
        if(profile) this.effectiveSettings.set(profileName, structuredClone(profile.config));
        if(profile && !this.pendingDynamicSettingChanges?.has(profileName)) {
            this.pendingDynamicSettingChanges ??= new Map();
            this.pendingDynamicSettingChanges.set(profileName, { previous: null, current: profile.config,
                keys: Object.keys(profile.config.dynamicSettings ?? {}) });
        }

        await this.updateAdvancedModeStatus(profileName);

        await this.loadEngine(profileName);
    }

    notifyAcasAboutEngineClosing(profileName, restartOnRequest = false) {
        const variables = this.pV[profileName];
        clearTimeout(variables?.currentMovetimeTimeout);
        clearTimeout(variables?.currentStopTimeout);
        variables?.pendingCalculations?.forEach(x => x.finished = true);
        if(variables) {
            variables.engineSettingsReady = false;
            variables.externalRestartPending = restartOnRequest;
            variables.externalCommandGeneration = (variables.externalCommandGeneration ?? 0) + 1;
            if(variables.recoveringSearch) variables.externalRecoveryCancelled = true;
            delete variables.externalCrashPending;
            delete variables.pendingCalculationRequest;
        }
        this.engineMessageProcessor('error Engine closed!', profileName).catch(console.error);
    }

    async getSelectedExternalEngineId(profileName) {
        const externalChessEngine = await this.getConfigValue(this.configKeys.externalChessEngine, profileName);

        return externalChessEngine;
    }

    get screenTurnUnknown() {
        return this.domain === 'Screenshare' && this.boardState.turn === null;
    }

    applyBoardState(encodedState) {
        const state = DECODE_BOARD_STATE(encodedState);
        if(state?.version !== 1 || typeof state.revision !== 'number' || state.revision < this.boardState.rev) return false;

        this.boardState = {
            rev: state.revision,
            playerColor: state.playerColor,
            boardOrientation: state.boardOrientation,
            turn: state.turn,
            fen: state.fen,
            history: state.history
        };

        return true;
    }

    async refreshBoardState() {
        this.applyBoardState(await this.CommLink.commands.getBoardState());
    }

    async loadEngines() {
        await this.refreshBoardState();
        if(this.instanceClosed) return;

        const profiles = await GET_PROFILES(this.instanceID);
        const activeProfiles = profiles.filter(p => p.config.engineEnabled);

        for(const profileObj of activeProfiles) {
            await this.createAndLoadSpecificEngine(profileObj.name);
        }
    }

    async processPacket(packet) {
        switch(packet.command) {
            case 'ping':
                return `pong (took ${Date.now() - packet.date}ms)`;
            case 'log':
                this.Interface.frontLog(packet.data);
                return true;
            case 'screenOverlay':
                if(packet.data?.instanceId !== this.instanceID || this.instanceClosed) return false;
                return sendScreenOverlay(packet.data);
            case 'updateBoardOrientation':
                this.boardState.boardOrientation = packet.data;
                this.Interface.updateBoardOrientation(packet.data);
                return true;
            case 'updateBoardFen':
                if(this.applyBoardState(packet.data)) this.Interface.updateBoardFen();
                return true;
            case 'newMatchStarted':
                this.applyBoardState(packet.data);
                this.startNewMatch().catch(console.error);
                return true;
            case 'calculateBestMoves':
                this.calculateBestMoves(packet.data);
                return true;
            case 'calculateSpecificMoves':
                this.calculateBestMoves(this.currentFen, { 'specificMovesObj': packet.data });
                return true;
            case 'forceInstanceRestart':
                if(packet.data?.input) HANDLE_INPUT_ACTION('instanceRestart', 'userscript');
                else FORCE_CLOSE_ALL_INSTANCES();
                return true;
            case 'toggleConcealAssistance':
                HANDLE_INPUT_ACTION('concealAssistance', 'userscript');
                return true;
        }
    }

    startNewMatch() {
        if(this.newMatchPromise) return this.newMatchPromise;
        logActivity('game', 'New game started; resetting dynamic settings and engines.', { instanceID: this.instanceID });
        this.newMatchPromise = (async () => {
            this.dynamicEvaluationFen = null;
            DynamicSettingsCore.setContext(this.instanceID, { gameStart: 1, evaluation: null, opponentMoveTime: null, materialBalance: null });
            await this.syncDynamicSettings();
            await this.engineStartNewGame();
            this.Interface.lastAcceptedBasicFen = null;
            await this.Interface.updateBoardFen({ skipValidityChecks: true });
        })().finally(() => { this.newMatchPromise = null; });
        return this.newMatchPromise;
    }

    async setEngineElo(elo, didUserUpdateSetting, profile) {
        if(typeof elo === 'number') {
            const profileVariables = this.pV[profile];
            if(!profileVariables) return false;
            const limitStrength = 0 < elo && elo <= 2300;
            const engineType = await this.getEngineName(profile);
            const isExternal = await this.getConfigValue(this.configKeys.useExternalChessEngine, profile);

            const isFusionEngine = engineType === 'acas-fusion';
            const isMaiaEngine = engineType.includes('maia');
            const engineEnemyElo = await this.getConfigValue(this.configKeys.engineEnemyElo, profile);
            if(this.pV[profile] !== profileVariables || this.instanceClosed) return false;
            const appliedSettings = profileVariables.appliedSettings ??= {};
            const maiaEloRanges = {
                maia2: [1100, 2000],
                maia3: [600, 2600]
            };

            if(engineType === 'rodent-v' && !isExternal) {
                const rodentElo = Math.max(800, Math.min(3000, elo));
                const limited = elo !== 3200;
                if(await this.sendMsgToEngine(`setoption name UCI_Elo value ${rodentElo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                if(await this.sendMsgToEngine(`setoption name UCI_LimitStrength value ${limited}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                appliedSettings.engineElo = limited ? rodentElo : 3200;
                profileVariables.searchDepth = null;
                updatePipData({ 'goalDepth': null }, this, profile);
                const warningKey = limited && rodentElo !== elo ? String(elo) : null;
                if(warningKey && (didUserUpdateSetting || profileVariables.rodentEloWarning !== warningKey))
                    toast.warning('Rodent V supports 800-3000 Elo. Choose 3200 for unlimited strength.', 5000);
                profileVariables.rodentEloWarning = warningKey;
                if(didUserUpdateSetting && !warningKey)
                    toast.message(limited ? `Rodent V ELO: ${rodentElo}` : 'Rodent V: unlimited strength', 3000);
                return { appliedValue: appliedSettings.engineElo };
            } else if(isFusionEngine && !isExternal) {
                const ownElo = Math.max(600, Math.min(3200, elo));
                const opponentElo = Math.max(600, Math.min(3200, Number(engineEnemyElo) || 1500));
                if(await this.sendMsgToEngine(`setoption name Enemy_Elo value ${opponentElo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                if(await this.sendMsgToEngine(`setoption name UCI_Elo value ${ownElo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                appliedSettings.engineElo = ownElo;
                appliedSettings.engineEnemyElo = opponentElo;
            } else if(isMaiaEngine && !isExternal) {
                const [min, max] = maiaEloRanges[engineType];

                const clampedEngineElo = Math.max(min, Math.min(max, elo));
                const clampedEnemyElo = Math.max(min, Math.min(max, engineEnemyElo));

                const outsideRange = clampedEngineElo !== elo || clampedEnemyElo !== engineEnemyElo;
                const warningKey = `${engineType}|${elo}|${engineEnemyElo}`;
                if(outsideRange && (didUserUpdateSetting || profileVariables.maiaEloWarning !== warningKey)) {
                    toast.warning(`Maia ${engineType === 'maia3' ? 3 : 2}: ${min}–${max} Elo`, 5000);
                }
                profileVariables.maiaEloWarning = outsideRange ? warningKey : null;

                if(await this.sendMsgToEngine(`setoption name Enemy_Elo value ${clampedEnemyElo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                if(await this.sendMsgToEngine(`setoption name UCI_Elo value ${clampedEngineElo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                appliedSettings.engineElo = clampedEngineElo;
                appliedSettings.engineEnemyElo = clampedEnemyElo;

                if(didUserUpdateSetting) {
                    toast.message(`Maia ELO: ${clampedEngineElo} (${clampedEnemyElo})`, 3000);
                }
            } else {
                if(await this.sendMsgToEngine(`setoption name UCI_Elo value ${elo}`, profile) === false
                    || this.pV[profile] !== profileVariables || this.instanceClosed) return false;
                appliedSettings.engineElo = elo;
            }

            const skillLevelMsg = TRANS_OBJ?.engineSkillLevel ?? 'Engine skill level';
            const searchDepthMsg = TRANS_OBJ?.engineSearchDepth ?? 'Search depth';
            const engineNotLimitedSkillLevel = TRANS_OBJ?.engineNotLimitedSkillLevel ?? "Engine's skill level not limited";
            const engineNoLimitations = TRANS_OBJ?.engineNoLimitations ?? 'Engine has no strength limitations, running infinite depth!';
            
            if(limitStrength) {
                this.setEngineLimitStrength(true, profile);
    
                const skillLevel = GET_SKILL_FROM_ELO(elo);
                this.setEngineSkillLevel(skillLevel, profile);
    
                const depth = GET_DEPTH_FROM_ELO(elo);
                this.pV[profile].searchDepth = depth;

                if(didUserUpdateSetting && !isMaiaEngine)
                    toast.message(`${skillLevelMsg} ${skillLevel} | ${searchDepthMsg} ${depth}`, 8000);

            } else {
                this.setEngineLimitStrength(false, profile);
                this.setEngineSkillLevel(20, profile);

                if(elo !== 3200) {
                    const depth = GET_DEPTH_FROM_ELO(elo);
                    this.pV[profile].searchDepth = depth;

                    if(didUserUpdateSetting && !isMaiaEngine)
                        toast.message(`${engineNotLimitedSkillLevel} | ${searchDepthMsg} ${depth}`, 8000);
                } else {
                    this.pV[profile].searchDepth = null;
                    updatePipData({ 'goalDepth': null }, this, profile);

                    if(didUserUpdateSetting && !isMaiaEngine)
                        toast.message(engineNoLimitations, 8000);
                }
            }
            return { appliedValue: appliedSettings.engineElo };
        }
    }

    async setEngineWeight(weightName, profile) {
        // legacy support, convert 1100 -> maia-1100.pb etc.
        if(/^\d{4}(,\d{3})*$/.test(weightName)) {
            weightName = `maia-${weightName}.pb`;
        }

        this.pV[profile].lc0WeightName = weightName;

        this.contactEngine('setZeroWeights', [await LOAD_FILE_AS_UINT8_ARRAY(`assets/lc0-nets/${weightName}`)], profile);
    }

    setEngineOption(name, value = null, isDynamicOption, profile) {
        if(Number.isNaN(value) || value === undefined) return;

        return this.sendMsgToEngine(`setoption name ${name}${value === null ? '' : ' value ' + value}`, profile, isDynamicOption);
    }

    disableEngineElo(profile) {
        this.sendMsgToEngine(`setoption name UCI_LimitStrength value false`, profile);
    }

    setEngineMultiPV(amount, profile, isDynamicOption = false) {
        if(typeof amount !== 'number') return;

        const variables = this.pV[profile];
        // Bad moves rank last, so warning-only mode asks for every legal move.
        // Engines clamp MultiPV to the number of legal moves.
        const searchAmount = variables.onlyShowWarningMoves && amount > 0 ? Math.max(amount, ALL_MOVES_MULTIPV)
            : hasPersonalityBias(variables.personality) && !variables.learningMode && amount > 0
                ? Math.max(amount, variables.personality.repertoire?.length ? 16 : 8) : amount;

        variables.suggestionAmount = amount;
        variables.multiPV = searchAmount;
        this.sendMsgToEngine(`setoption name MultiPV value ${Math.max(1, searchAmount)}`, profile, isDynamicOption);
    }

    setEngineThreads(amount, profile) {
        if(typeof amount === 'number') {
            this.sendMsgToEngine(`setoption name Threads value ${amount}`, profile);
        }
    }

    setEngineNodesTime(amount, profile) {
        if(typeof amount === 'number') {
            this.sendMsgToEngine(`setoption name nodestime value ${amount}`, profile);
        }
    }

    setEngineMaxError(amount, profile) {
        if(typeof amount === 'number') {
            this.sendMsgToEngine(`setoption name Skill Level Maximum Error value ${amount}`, profile);
        }
    }

    setEngineProbability(amount, profile) {
        if(typeof amount === 'number') {
            this.sendMsgToEngine(`setoption name Skill Level Probability value ${amount}`, profile);
        }
    }
    
    setEngineHashSize(amount, profile) {
        if(typeof amount === 'number') {
            this.sendMsgToEngine(`setoption name Hash value ${amount}`, profile);
        }
    }

    setEngineSkillLevel(amount, profile) {
        if(typeof amount === 'number' && -20 <= amount && amount <= 20) {
            this.sendMsgToEngine(`setoption name Skill Level value ${amount}`, profile);
        }
    }

    setEngineLimitStrength(bool, profile) {
        if(typeof bool === 'boolean') {
            this.sendMsgToEngine(`setoption name UCI_LimitStrength value ${bool}`, profile);
        }
    }

    setEngineShowWDL(bool, profile) {
        if(typeof bool === 'boolean') {
            this.sendMsgToEngine(`setoption name UCI_ShowWDL value ${bool}`, profile);
        }
    }

    set960Mode(val, profile, isDynamicOption = false) {
        const bool = val ? true : false;

        this.sendMsgToEngine(`setoption name UCI_Chess960 value ${bool}`, profile, isDynamicOption);

        this.pV[profile].useChess960 = bool;
    }

    async setEngineVariant(variant, profile, isDynamicOption = false) {
        if(typeof variant === 'string') {
            this.sendMsgToEngine(`setoption name UCI_Variant value ${variant}`, profile, isDynamicOption);

            this.pV[profile].chessVariant = FORMAT_VARIANT(variant);
            this.pV[profile].useChess960 = IS_VARIANT_960(variant) || await this.getConfigValue(this.configKeys.useChess960, profile);
        }
    }

    setChessFont(chessFontStr) {
        // setupEnvironment applies the saved font once the board exists.
        if(!this.instanceElem) return;
        chessFontStr = RESOLVE_CHESS_FONT(chessFontStr);
        // Staunty has no fairy pieces.
        if(chessFontStr === 'staunty' && this.fairyPiecesOnBoard) chessFontStr = 'merida';

        const chessboardElems = [
            this.instanceElem.querySelector('.chessboard-components'),
            this.instanceElem.querySelector('.pseudoground-x')?.parentElement
        ];

        const chessFonts = ['merida', 'cburnett', 'staunty', 'letters'];

        chessFonts.forEach(str => {
            if(str === chessFontStr) {
                chessboardElems.forEach(x => x?.classList?.add(str));
            } else {
                chessboardElems.forEach(x => x?.classList?.remove(str));
            }
        });
        const container = chessboardElems[0];
        if(container) watchPieceTheme(container, chessFontStr);
    }

    async getEngineName(profile) {
        return this.getEngineAcasObj(profile)?.type ?? await this.getConfigValue(this.configKeys.chessEngine, profile);
    }

    getEngineActivityContext(profile) {
        const profileVariables = this.pV[profile];
        if(!profileVariables) return { site: this.domain };
        if(profileVariables.useExternalChessEngine) {
            const engineId = profileVariables.externalChessEngine;
            const engineItem = [...document.querySelectorAll('#external-engine-dropdown .dropdown-item')]
                .find(item => item.dataset.value === engineId);
            const engine = engineItem?.querySelector('.engine-type-tag.list-tag')?.textContent?.trim()
                || 'External engine';
            return { engine, engineId, site: this.domain };
        }
        return {
            engine: this.getEngineAcasObj(profile)?.type ?? profileVariables.requestedEngine,
            site: this.domain
        };
    }

    clearHistoryVariables(profileName) {
        this.pV[profileName].lastFen = null;
        delete this.pV[profileName].spokenAdvantage;
        delete this.pV[profileName].spokenEvaluationFen;
    }

    engineStopCalculating(profile, reason) {
        const profileStopCalculating = p => {
            const profileVariables = this.pV[p];
            const calculation = profileVariables?.pendingCalculations.find(x => !x.finished);
            const fusion = !profileVariables?.useExternalChessEngine && profileVariables?.requestedEngine === 'acas-fusion';

            if(!calculation || profileVariables.recoveringSearch || (calculation.stopRequested
                && !(fusion && calculation.stopReason === 'Max movetime!' && reason !== 'Max movetime!'))) return;

            calculation.stopRequested = true;
            calculation.stopReason = reason;
            clearTimeout(profileVariables.currentMovetimeTimeout);

            // A search still sending its position/go will either cancel or stop after go is sent.
            if(profileVariables.useExternalChessEngine && calculation.goSent === false) return;

            const stopCommand = fusion && reason === 'Max movetime!' ? 'acas_stop_waitmaia' : 'stop';
            this.sendMsgToEngine(stopCommand, p).catch(console.error);

            if(profileVariables.useExternalChessEngine) {
                // UCI requires bestmove after stop, but some external engines never send it.
                // Restart only this engine/profile/instance, don't attribute late output to a new search.
                profileVariables.currentStopTimeout = setTimeout(() => {
                    if(this.instanceClosed || this.pV[p] !== profileVariables || calculation.finished) return;
                    
                    this.recoverExternalEngineSearch(p, calculation).catch(console.error);
                }, 5000);
            }
                
            if(this.debugLogsEnabled) console.error('STOP CALCULATION ORDERED!', 'Reason:', reason, 'Profile:', profile);
        }

        if(!profile) {
            Object.keys(this.pV).forEach(profileName => {
                profileStopCalculating(profileName);
            });
        } else {
            profileStopCalculating(profile);
        }
    }

    async recoverExternalEngineSearch(profile, calculation, crashReason, restartOnRequest = false) {
        const variables = this.pV[profile];
        const cannotRecover = this.instanceClosed || !variables?.useExternalChessEngine
            || variables?.externalRecoveryCancelled || (!crashReason && calculation?.finished);
        const isCurrentRecovery = () => !this.instanceClosed && this.pV[profile] === variables
            && !variables.externalRecoveryCancelled;

        if(cannotRecover) return;

        if(variables.recoveringSearch) {
            // A replacement can crash during startup. Retain it for the recovery owner, not a parallel restart.
            if(crashReason) {
                variables.externalCrashPending = crashReason;
                variables.engineSettingsReady = false;
                variables.externalCommandGeneration = (variables.externalCommandGeneration ?? 0) + 1;
                variables.pendingCalculations.forEach(x => x.finished = true);
            }

            return;
        }

        const recoveryMessage = restartOnRequest ? 'Restarting the killed external engine for a new calculation request.'
            : crashReason ? `${crashReason}; attempting automatic recovery.`
            : 'External engine did not finish after stop; restarting its search.';
        const identifierKey = JSON.stringify([variables.externalChessEngine, profile, this.instanceID]);

        variables.recoveringSearch = true;
        variables.externalCommandGeneration = (variables.externalCommandGeneration ?? 0) + 1;
        variables.engineSettingsReady = false;
        clearTimeout(variables.currentMovetimeTimeout);
        clearTimeout(variables.currentStopTimeout);
        variables.pendingCalculations.forEach(x => x.finished = true);

        logActivity('warning', recoveryMessage, {
            instanceID: this.instanceID, profile
        });

        try {
            if(await closeAllExternalEnginesWithId(identifierKey, 'identifierKey') === false) return;
            if(!isCurrentRecovery()) return;

            if(crashReason) {
                const now = Date.now();

                if(now - (variables.externalLastCrashAt ?? 0) > 60000) variables.externalCrashRecoveryAttempts = 0;

                variables.externalLastCrashAt = now;

                if((variables.externalCrashRecoveryAttempts ?? 0) >= 3) {
                    delete variables.pendingCalculationRequest;
                    delete variables.externalCrashPending;

                    logActivity('error', 'External engine keeps crashing; automatic recovery paused after three retries. Reload the engine to retry.', {
                        instanceID: this.instanceID, profile
                    });

                    return;
                }

                variables.externalCrashRecoveryAttempts = (variables.externalCrashRecoveryAttempts ?? 0) + 1;
                await new Promise(resolve => setTimeout(resolve, 200 * 2 ** (variables.externalCrashRecoveryAttempts - 1)));

                if(!isCurrentRecovery()) return;
            } else if(!restartOnRequest && (variables.externalSearchRecoveryAttempts ?? 0) >= 2) {
                delete variables.pendingCalculationRequest;

                logActivity('error', 'External engine repeatedly failed to stop; automatic recovery paused. Reload the engine to retry.', {
                    instanceID: this.instanceID, profile
                });

                return;
            } else if(!restartOnRequest) {
                variables.externalSearchRecoveryAttempts = (variables.externalSearchRecoveryAttempts ?? 0) + 1;
            }

            await this.engineStartNewGame(variables.chessVariant, profile);
        } catch(error) {
            variables.engineSettingsReady = false;

            logActivity('error', `External engine recovery failed: ${error?.message ?? error}`, {
                instanceID: this.instanceID, profile
            });
        } finally {
            variables.recoveringSearch = false;

            const shouldRestartForPendingRequest = !this.instanceClosed && this.pV[profile] === variables
                && variables.externalRestartPending && variables.pendingCalculationRequest;

            // A manual kill may cancel an in-flight recovery. A request arriving
            // during that cancellation must still be able to start its replacement.
            if(shouldRestartForPendingRequest) {
                const request = variables.pendingCalculationRequest;

                delete variables.pendingCalculationRequest;
                this.calculateBestMoves(this.currentFen, request.fen === this.currentFen
                    ? request.config : { specificProfileName: profile }).catch(console.error);
            }
        }

        if(!isCurrentRecovery()) return;
        if(variables.externalCrashPending) {
            const reason = variables.externalCrashPending;

            delete variables.externalCrashPending;
            variables.engineSettingsReady = false;

            return this.recoverExternalEngineSearch(profile, null, reason);
        }

        const canResumeCalculation = isCurrentRecovery() && variables.engineSettingsReady;
        const request = variables.pendingCalculationRequest;

        if(!canResumeCalculation) return;

        delete variables.pendingCalculationRequest;
        await this.calculateBestMoves(this.currentFen, request?.fen === this.currentFen
            ? request.config : { specificProfileName: profile });
    }

    async isPlayerTurn(profile) {
        const playerColor = await this.getPlayerColor(profile);
        const turn = await this.getCurrentTurn();

        this.lastTurn = turn;

        return turn === playerColor;
    }

    async speak(moveObj, profile, settingKey = 'ttsVoiceEnabled', options = {}) {
        const variables = this.pV[profile];
        const isFeedback = Boolean(moveObj?.feedbackResult);
        // Reviews announce only the move's grade, never position commentary,
        // suggested moves or advantage changes.
        if(options.review && !isFeedback) return;
        const speechFen = options.review ? this.learningReviewPostFen : this.currentFen;
        const hintRevision = variables?.hintRevision;
        const allowed = () => !this.isLearningProfile(profile) || options.review && isFeedback;
        if(!variables || this.instanceClosed || CONCEAL_ASSISTANCE_ACTIVE || !allowed()) return;
        const isTTSEnabled = await this.getConfigValue(this.configKeys[settingKey], profile);

        if(isTTSEnabled) {
            const [ttsVoiceName, ttsVoiceSpeed, translateAudio] = await Promise.all([
                this.getConfigValue(this.configKeys.ttsVoiceName, profile),
                this.getConfigValue(this.configKeys.ttsVoiceSpeed, profile),
                this.getConfigValue(this.configKeys.ttsTranslateAudio, profile)
            ]);
            if(this.pV[profile] !== variables || this.instanceClosed || CONCEAL_ASSISTANCE_ACTIVE
                || options.isCurrent && !options.isCurrent()) return;
            if(!await this.getConfigValue(this.configKeys[settingKey], profile)) return;
            if(this.pV[profile] !== variables || this.instanceClosed || CONCEAL_ASSISTANCE_ACTIVE
                || options.isCurrent && !options.isCurrent()) return;
            const speech = getMoveSpeechConfig(translateAudio);
            const useSan = options.useSan ?? (await this.getConfigValue(this.configKeys.pipSan, profile) !== false);
            const isCurrent = () => this.pV[profile] === variables && !this.instanceClosed && !CONCEAL_ASSISTANCE_ACTIVE && allowed()
                && (isFeedback || variables.hintRevision === hintRevision)
                && (!options.isCurrent || options.isCurrent())
                // Opponent annotations use the preceding FEN; turn overrides
                // also differ from the displayed board. Track the live board,
                // not the notation root, while conversion is asynchronous.
                && (options.review ? this.learningReviewPostFen : this.currentFen) === speechFen
                && (isFeedback || (options.useSan ?? (variables.pipSan !== false)) === useSan);
            let spokenText = isFeedback ? feedbackQualityText(moveObj.feedbackResult, Boolean(translateAudio))
                : moveObj.advantageBand !== undefined ? speech.advantage[moveObj.advantageBand]
                : await formatMoveNotationAsync(moveObj, useSan, true, speech, isCurrent);
            if(!isCurrent() || !await this.getConfigValue(this.configKeys[settingKey], profile) || !isCurrent()) return;
            // Do not queue speech in the old language if Translate Audio changed while preparing it.
            const latestTranslateAudio = await this.getConfigValue(this.configKeys.ttsTranslateAudio, profile);
            if(!isCurrent() || Boolean(latestTranslateAudio) !== Boolean(translateAudio)) return;
            if(options.opponent && !isFeedback) spokenText = speech.opponent.replace('{move}', spokenText);
            if(!spokenText) return;

            const suggestionIndex = options.suggestionIndex;
            if(suggestionIndex !== undefined) {
                if(variables.spokenSuggestions?.fen !== speechFen)
                    variables.spokenSuggestions = { fen: speechFen, slots: new Map() };
                if(variables.spokenSuggestions.slots.get(suggestionIndex) === spokenText) return;
            }

            const speechConfig = {
                rate: ttsVoiceSpeed / 10,
                pitch: 1,
                volume: 1,
                lang: speech.lang,
                preferLanguage: Boolean(translateAudio)
            };

            if(ttsVoiceName?.toLowerCase() !== 'default') {
                speechConfig.voiceName = ttsVoiceName;
            }

            // Streaming reviews can revise a grade on the same move. Suppress
            // unchanged grades, not later corrections (including A -> B -> A).
            const feedbackAnnouncement = isFeedback && options.announcementKey
                ? `${options.announcementKey}|${feedbackQualityText(moveObj.feedbackResult)}` : null;
            const announcementKey = feedbackAnnouncement || options.announcementKey;
            if(announcementKey) {
                this.audioAnnouncementKeys ??= new Set();
                if(this.audioAnnouncementKeys.has(announcementKey)) return;
                if(feedbackAnnouncement) this.audioAnnouncementKeys.delete(variables.spokenFeedbackAnnouncement);
                this.audioAnnouncementKeys.add(announcementKey);
                if(this.audioAnnouncementKeys.size > 64) this.audioAnnouncementKeys.delete(this.audioAnnouncementKeys.values().next().value);
            }
            const synthesis = SPEAK_TEXT(spokenText, speechConfig);
            if(!synthesis && announcementKey) this.audioAnnouncementKeys.delete(announcementKey);
            if(synthesis) {
                if(suggestionIndex !== undefined)
                    variables.spokenSuggestions.slots.set(suggestionIndex, spokenText);
                if(feedbackAnnouncement) variables.spokenFeedbackAnnouncement = feedbackAnnouncement;
                variables.currentSpeeches.push(synthesis);
            }
        }
    }

    isPawnOnPromotionSquare(currentFen) {
        if(!currentFen) return false;

        currentFen = currentFen.split(' ')[0].replace(/\[[^\]]*\]$/, '');

        const ranks = currentFen.split('/');
        const boardHeight = ranks.length;

        const topRank = ranks[0];
        const bottomRank = ranks[boardHeight - 1];

        const pawnOnPromotionSquare = (topRank.match(/\+?[a-zA-Z]~?/g) || []).includes('P')
            || (bottomRank.match(/\+?[a-zA-Z]~?/g) || []).includes('p');

        if(pawnOnPromotionSquare)
            return true;

        return false;
    }

    getHumanPlayerColor() {
        if(this.domain === LOCAL_PLAY_DOMAIN) {
            const orientation = String(this.boardState.boardOrientation || '').toLowerCase()[0];
            if(orientation === 'w' || orientation === 'b') return orientation;
            const engineSide = String(this.boardState.playerColor || '').toLowerCase()[0];
            if(engineSide === 'w' || engineSide === 'b') return engineSide === 'b' ? 'w' : 'b';
            return 'w';
        }
        const playerColor = String(this.boardState.playerColor || '').toLowerCase()[0];
        return playerColor === 'b' ? 'b' : 'w';
    }

    async getPlayerColor(profile) {
        const playerColor = this.boardState.playerColor;

        if(!playerColor) console.log('No playerColor value found for instance ID:', this.instanceID);

        if(profile && playerColor) {
            const reverseSide = await this.getConfigValue(this.configKeys.reverseSide, profile);

            if(reverseSide) {
                return playerColor.toLowerCase() === 'w' ? 'b' : 'w'; 
            }
        }

        return playerColor || 'w';
    }

    async getCurrentTurn() {
        const turn = this.boardState.turn;
        if(this.screenTurnUnknown) return null;

        if(!turn) console.log('No turn value found for instance ID:', this.instanceID);

        return turn || 'w';
    }

    getEngineAcasObj(i) {
        if(typeof i === 'object' && i !== null) {
            return this.engines.find(obj => obj.profileName === i.name);
        }

        else if(typeof i === 'string') {
            return this.engines.find(obj => obj.profileName === i);
        }

        return this.engines[typeof i === 'number' ? i : this.engines.length - 1];
    }

    getProfileName(i) {
        if(typeof i === 'string') return i;

        if(typeof i === 'object' && i !== null) {
            return i.name ?? this.engines[this.engines.length - 1]?.profileName ?? 'engine';
        }

        const index = (typeof i === 'number') ? i : this.engines.length - 1;
        return this.engines[index]?.profileName ?? 'engine';
    }

    contactEngine(method, args, i) {
        return this.getEngineAcasObj(i)['engine'](method, args);
    }

    async sendMsgToEngine(msg, i, isDynamicOption, isCurrent = () => true, optionsInitialized = false) {
        if(this.instanceClosed || !isCurrent()) return false;

        const profileVariables = typeof i === 'string' ? this.pV[i] : null;
        const engineExists = this.getEngineAcasObj(i)?.sendMsg;
        const isBannedOptionSet = msg.startsWith('setoption name')
            && profileVariables?.usingAdvancedMode && !isDynamicOption;

        if(isBannedOptionSet) return false;

        const profile = this.getEngineAcasObj(i)?.profileName ?? this.getProfileName(i);
        const context = { instanceID: this.instanceID, profile };
        const logEngineInput = () => {
            if(!isActivityLoggingEnabled()) return;

            logActivity('engine-input', msg, {
                ...context,
                ...this.getEngineActivityContext(profile)
            });
        };
        
        if(profileVariables?.useExternalChessEngine) {
            const profileName = this.getProfileName(i);
            const engineId = profileVariables.externalChessEngine;
            const generation = profileVariables.externalCommandGeneration;
            const isWaitingForCalculation = profileVariables.externalRestartPending && !profileVariables.recoveringSearch;
            const recoveryOptions = {
                resumeEngineOptions: profileVariables.recoveringSearch === true,
                optionsInitialized,
                siteDomain: this.domain
            };
            const isCurrentCommand = () => {
                const isCurrentProfile = !this.instanceClosed && this.pV[i] === profileVariables
                    && profileVariables.externalCommandGeneration === generation;
                const isRecoveryInterrupted = profileVariables.externalRecoveryCancelled
                    || profileVariables.recoveringSearch && profileVariables.externalCrashPending;

                return isCurrentProfile && !isRecoveryInterrupted && isCurrent();
            };

            if(isWaitingForCalculation) return false;

            const sent = await sendUciToExternalEngine(msg, engineId, profileName, this.instanceID,
                isCurrentCommand, recoveryOptions);

            if(sent === false) return false;

            logEngineInput();

            return true;

        }

        if(!engineExists && profileVariables) {
            let elapsed = 0;

            return new Promise(resolve => {
                const waitForEngineToLoad = setInterval(() => {
                    if(this.instanceClosed || this.pV[i] !== profileVariables) {
                        clearInterval(waitForEngineToLoad);
                        resolve(false);
                        return;
                    }

                    if(this.getEngineAcasObj(i)?.sendMsg) {
                        clearInterval(waitForEngineToLoad);

                        try {
                            this.getEngineAcasObj(i).sendMsg(msg);
                            logEngineInput();
                            resolve(true);
                        } catch(error) {
                            console.error('Could not send engine input:', context, msg, error);
                            resolve(false);
                        }

                        return;
                    }

                    // Wait max 10 seconds.
                    if(elapsed++ <= 100) return;

                    logActivity('error', `Engine input timed out while waiting for the engine: ${msg}`, context);

                    if(this.debugLogsEnabled) console.warn('Attempted to send message to non existing engine?', `(${i})`);

                    clearInterval(waitForEngineToLoad);
                    resolve(false);
                }, 100);
            });
        }

        if(engineExists) {
            this.getEngineAcasObj(i).sendMsg(msg);
            logEngineInput();
            return true;
        }

        logActivity('warning', `Cannot send input to a missing engine: ${msg}`, context);

        if(this.debugLogsEnabled) console.warn('Attempted to send message to non existing engine?', `(${i})`);

        return false;
    }

    isEngineCalculating(profile) {
        const profileObj = this.pV[profile];

        if(!profileObj) return false;

        return this.pV[profile].pendingCalculations.find(x => !x.finished) ? true : false;
    }

    async getAndDisplayBookMoves(fen = this.currentFen, profile) {
        const liveFen = this.currentFen;
        const variables = this.pV[profile];
        if(!fen || !variables || !this.BoardDrawer || this.instanceClosed || this.screenTurnUnknown) return;
        if(this.isLearningProfile(profile) && (!this.learningReviewFen || fen !== this.displayFen)) return;
        if(this.domain === 'Screenshare' && !this.isLearningProfile(profile) && fen !== liveFen) return;
        if(this.suggestionMix?.filtersBooks(profile)) {
            await this.suggestionMix.render(true);
            return;
        }
        const book = this.openingBooks?.get(profile);

        if(!book) {
            variables.bookHintRevision = (variables.bookHintRevision || 0) + 1;
            this.Interface.removeBookMarkings(profile);
            if(variables.bookHintsExternal) {
                this.CommLink.commands.renderVisualsToSite([{ profileID: profile, category: 'book', positionFen: fen }]);
                variables.bookHintsExternal = false;
            }
            return;
        }

        const bookMoves = await this.getBookMoves(fen, profile);
        if(this.pV[profile] !== variables || this.instanceClosed || this.currentFen !== liveFen
            || this.openingBooks?.get(profile) !== book || this.isLearningProfile(profile) && this.displayFen !== fen) return;

        await this.Interface.displayBookMoves(bookMoves, profile);
    }

    async getBookMoves(fen, profile) {
        const variables = this.pV[profile];
        const book = this.openingBooks?.get(profile);
        if(!fen || !variables || !book || this.screenTurnUnknown) return [];

        const moveSuggestionAmount = variables.suggestionAmount ?? variables.multiPV;

        const screenshare = this.domain === 'Screenshare';
        if(!screenshare && !this.isLearningProfile(profile) && await this.getConfigValue(this.configKeys.alwaysMyTurn, profile)
            && fen.split(' ')[1] !== await this.getPlayerColor()) fen = REVERSE_FEN_TURN(fen);

        // Allow variant books with compatible keys/moves; the reader safely
        // returns no moves for positions its format cannot represent.
        const bookContext = {
            chessVariant: variables.chessVariant || this.activeVariant || this.detectedChessVariant,
            useChess960: variables.useChess960
        };
        let moves = book.getMoves(fen, bookContext);
        if(screenshare && moves.length) {
            const current = () => this.pV[profile] === variables && !this.instanceClosed && !this.screenTurnUnknown
                && (this.isLearningProfile(profile) ? this.displayFen : this.currentFen) === fen;
            if(!current()) return [];
            const context = variantConfig({ ...bookContext, variantText: variables.variantText });
            const standard = context.variant === 'chess' && !context.useChess960;
            let legal;
            try { legal = standard ? legalRootMoves(fen) : await variantLegalRootMoves(fen, context, current); }
            catch(error) {
                console.warn('[Screenshare] Book moves could not be verified:', error);
                return [];
            }
            if(!current()) return [];
            moves = legalBookMoves(moves, legal, standard);
        }
        return moves
            .slice(0, moveSuggestionAmount)
            .map(move => ({ ...move, profile, fen, ...bookContext, ...(screenshare ? { positionFen: fen } : {}) }));
    }

    async loadOpeningBook() {
        this.openingBooks ??= new Map();
        const profiles = await GET_PROFILES(this.instanceID);

        for(const profileObj of profiles) {
            const profileName = profileObj.name;
            const savedFileName = await this.getConfigValue(this.configKeys.openingBookName, profileName);

            if(!savedFileName || typeof savedFileName !== 'string' || !savedFileName.trim()) {
                const hadBook = this.openingBooks.get(profileName);
                this.openingBooks.set(profileName, null);
                this.Interface.removeBookMarkings(profileName);
                if(hadBook) this.CommLink?.commands?.renderVisualsToSite?.([{
                    profileID: profileName, category: 'book', positionFen: this.currentFen
                }]);
                continue;
            }

            const book = await POLYGLOT_BOOK.loadFromStorage(savedFileName);

            if(!book) {
                const openingBookMissingText = (TRANS_OBJ?.openingBookMissingProfile ?? 'Opening book missing for profile "{profile}". Please re-import it.')
                    .replace('{profile}', profileName);

                toast.error(openingBookMissingText, 8000);
                this.openingBooks.set(profileName, null);
                continue;
            }

            this.openingBooks.set(profileName, book);
        }
    }

    async refreshHints(profile) {
        const variables = this.pV[profile];
        if(!variables || this.instanceClosed) return;
        variables.hintRevision = (variables.hintRevision || 0) + 1;
        variables.currentSpeeches.forEach(speech => speech.cancel());
        variables.currentSpeeches = [];
        if(this.isLearningProfile(profile)) {
            await this.Interface.updateLearningBoard(profile);
            return;
        }
        const cached = variables.hintCandidates;
        const hasCurrentMoves = cached?.fen === this.currentFen;
        if(this.suggestionMix?.handles(profile)) await this.suggestionMix.render(true);
        else if(hasCurrentMoves) await this.displayMoves(cached.moves, profile, false, true);
        if(this.pV[profile] === variables && !this.instanceClosed)
            await this.getAndDisplayBookMoves(this.currentFen, profile);
    }

    async displayMoves(moveObjects, profile, bypassConcealmentCheck, silent = false, review = false, mixCurrent = null) {
        const variables = this.pV[profile];
        if(!variables || this.instanceClosed) return;
        if(this.isLearningProfile(profile) && !review) {
            variables.pastMoveObjects = [];
            return;
        }
        const fen = review ? this.displayFen : this.currentFen;
        if(this.screenTurnUnknown || this.domain === 'Screenshare' && !review && moveObjects.some(move => move.positionFen !== fen)) return;
        const revision = (variables.hintDisplayRevision || 0) + 1;
        variables.hintDisplayRevision = revision;
        const learning = this.isLearningProfile(profile);
        const isCurrent = () => this.pV[profile] === variables && !this.instanceClosed && !this.screenTurnUnknown && this.isLearningProfile(profile) === learning
            && (review ? this.displayFen : this.currentFen) === fen && variables.hintDisplayRevision === revision
            && (!mixCurrent || mixCurrent());
        if(!review && !mixCurrent) variables.hintCandidates = { fen, moves: moveObjects.filter(move => !move.isFuture) };
        if(CONCEAL_ASSISTANCE_ACTIVE && !bypassConcealmentCheck) {
            this.pV[profile].pendingMoveDisplay = [moveObjects, profile, true, silent, review];
            return;
        }

        this.pV[profile].pendingMoveDisplay = null;

        if(!review && !mixCurrent && this.suggestionMix?.handles(profile)) {
            await this.suggestionMix.render(silent);
            return;
        }

        const normalMoveOpacity = await this.getConfigValue(this.configKeys.arrowOpacity, profile);
        const hints = await getHintSettings(this, profile);
        if(!isCurrent()) return;

        const suggestionAmount = Math.max(0, variables.multiPV ?? 0);
        const candidates = moveObjects.filter(move => !move.isFuture).slice(0, suggestionAmount);
        let normalMoves = filterHintMoves(candidates, hints, fen, true);
        if(!review && !mixCurrent) {
            normalMoves = rankProfileMoves(this, profile, fen, normalMoves);
            if(variables.personality && !variables.onlyShowWarningMoves)
                normalMoves = normalMoves.slice(0, variables.suggestionAmount ?? suggestionAmount);
        }
        moveObjects = normalMoves;

        const futureSettings = await this.getConfigValues([...futureMoveKeys, 'moveAsFilledSquares',
            'primaryArrowColorHex', 'secondaryArrowColorHex', 'opponentArrowColorHex'], profile);
        if(!isCurrent()) return;
        const futureAllowed = !review && hints.detail === 'full' && !futureSettings.moveAsFilledSquares;
        const { moves: validFutureMoves, lines } = await collectFutureMoves(
            futureAllowed ? normalMoves : [],
            futureAllowed && !mixCurrent ? variables.futureMoves : [],
            { enabled: futureAllowed && futureSettings.showFutureMoves, count: futureSettings.futureMoveCount,
                fen, hints, isCurrent }
        );
        if(!isCurrent()) return;

        // Remove normal moves completely when opacity is <= 1 (1 - 100)
        // Only remove moves belonging to the current profile.
        if (normalMoveOpacity <= 1) {
            moveObjects = [
                ...moveObjects.filter(move => move?.profile !== profile),
                ...validFutureMoves
            ];
        } else {
            moveObjects = [...moveObjects, ...validFutureMoves];
        }

        await this.Interface.markMoves(moveObjects, profile, hints, isCurrent, silent);
        if(!isCurrent()) return;
        const visibleLines = variables.onlyShowWarningMoves
            ? lines.filter(line => variables.pipWarningMoves?.includes(line.move)) : lines;
        if(futureAllowed && futureSettings.showFutureMoves && futureSettings.futureMoveCount > 3 && visibleLines.length
            && normalMoveOpacity > 1) {
            this.futureLine ??= new FutureLine(this);
            this.futureLine.update(visibleLines, profile, futureSettings.futureMoveCount, {
                player: futureSettings.primaryArrowColorHex, secondary: futureSettings.secondaryArrowColorHex,
                opponent: futureSettings.opponentArrowColorHex, opacity: normalMoveOpacity / 100,
                styles: variables.moveStyles });
        } else if(!this.futureLine?.active) this.futureLine?.clear(profile);
        if(!silent) variables.pastMoveObjects = [];

        const presentedMoves = moveObjects.filter(move => !move.isFuture && !move.playerHidden)
            .map(move => presentHintMove(move.opponentHidden ? { ...move, opponent: [null, null], opponentUci: null, opponentPromotion: null } : move,
                move.hintDetail ?? hints.detail));

        // Warning-only mode searches every move, so only the displayed warnings may be shown or spoken.
        const visibleMoves = variables.onlyShowWarningMoves
            ? (variables.pipWarningMoves ?? []).map(move => presentHintMove(move, move.hintDetail ?? hints.detail))
            : presentedMoves;

        if(!learning || review) updatePipHints(this, profile, {
            moveObjects: visibleMoves,
            hintsFiltered: !variables.onlyShowWarningMoves && presentedMoves.length === 0 && candidates.length > 0
        });

        if(review || silent) return;
        visibleMoves
            .forEach((moveObj, suggestionIndex) => {
                if(moveObj?.isFuture) return;

                this.speak(moveObj, profile, 'ttsVoiceEnabled', { isCurrent, suggestionIndex });
            });
    }

    startInterfacePolling() {
        if(this.interfacePollingActive) return;

        const g = setInterval(() => {
            if(this.instanceClosed) {
                clearInterval(g);

                this.interfacePollingActive = false;
                return;
            }

            const additionalInfoElem = this.instanceElem?.querySelector('.instance-additional-info');
            const lastActiveEnginesAmount = this.activeEnginesAmount;
            const lastVariantNotSupportedByEngineAmount = this.variantNotSupportedByEngineAmount;

            let newInfoStr = '';

            this.activeEnginesAmount = Object.keys(this.pV).length;
            this.variantNotSupportedByEngineAmount = 0;

            Object.keys(this.pV).forEach(profileName => {
                const profileVars = this.pV[profileName];
                const profileVariant = FORMAT_VARIANT(profileVars.chessVariant);
                const profileVariants = profileVars.chessVariants;

                const profileVariantExists = profileVariants.includes(profileVariant);

                if(!profileVariantExists) {
                    this.variantNotSupportedByEngineAmount++;
                }
            });

            if(this.activeEnginesAmount !== lastActiveEnginesAmount || this.variantNotSupportedByEngineAmount !== lastVariantNotSupportedByEngineAmount || this.interfaceTranslations !== TRANS_OBJ) {
                const correctedActiveAmount = this.activeEnginesAmount - this.variantNotSupportedByEngineAmount;

                // In "supported/total engines", the noun describes the total count.
                const engineForms = TRANS_OBJ?.engineWordForms;
                const engineCategory = engineForms
                    ? new Intl.PluralRules(engineForms.locale).select(this.activeEnginesAmount)
                    : null;
                const engineWord = engineForms?.[engineCategory] ?? (this.activeEnginesAmount === 1
                    ? (TRANS_OBJ?.engineWord ?? 'engine')
                    : (TRANS_OBJ?.enginesWord ?? 'engines'));
                const variantNotSupportedMsg = TRANS_OBJ?.variantNotSupported ?? 'Variant not supported';

                this.interfaceTranslations = TRANS_OBJ;

                if(correctedActiveAmount === this.activeEnginesAmount) {
                    newInfoStr += ` (${this.activeEnginesAmount} ${engineWord})`;
                }
                else if(correctedActiveAmount > 0) {
                    newInfoStr += ` (${correctedActiveAmount}/${this.activeEnginesAmount} ${engineWord})`;
                } else {
                    newInfoStr += ` (${variantNotSupportedMsg})`;
                }
            }

            if(newInfoStr.length > 0) {
                if(additionalInfoElem) additionalInfoElem.innerText = newInfoStr;

                updatePipData({ 'engineText': newInfoStr }, this);
            }
        }, 500);

        this.interfacePollingActive = true;
    }

    async processEarlyPackets() {
        for(let packet of this.unprocessedPackets) {
            await this.processPacket(packet);

            this.unprocessedPackets = this.unprocessedPackets.filter(p => p !== packet);
        }
    }

    killEngine(i) {
        if(this.debugLogsEnabled) console.warn('Killing engine', i);
        const removedProfile = typeof i === 'string' ? i : this.engines[i]?.profileName;
        if(!this.freezeEngineKilling?.[removedProfile]) this.futureLine?.clear(removedProfile);

        if(typeof i === 'string') {
            if(this.freezeEngineKilling?.[i]) return;
            if(this.pV[i] || this.engines.some(engine => engine.profileName === i))
                logActivity('engine', 'Stopping engine.', { instanceID: this.instanceID, profile: i });
            this.pendingEngineLoads?.forEach(entry => {
                if(entry.profileName !== i) return;
                clearInterval(entry.intervalId);
                entry.abort?.abort();
                entry.worker?.terminate?.();
                this.pendingEngineLoads.delete(entry);
            });
            clearTimeout(this.pV[i]?.currentMovetimeTimeout);
            clearTimeout(this.pV[i]?.currentStopTimeout);
            const variables = this.pV[i];
            if(variables) {
                if(variables.useExternalChessEngine) {
                    variables.externalRecoveryCancelled = true;
                    variables.externalCommandGeneration = (variables.externalCommandGeneration ?? 0) + 1;
                    const key = JSON.stringify([variables.externalChessEngine, this.getProfileName(i), this.instanceID]);
                    closeAllExternalEnginesWithId(key, 'identifierKey').catch(console.error);
                }
                variables.feedbackRequest = (variables.feedbackRequest || 0) + 1;
                clearFeedback.call(this, i);
                removeMetricShapes(this.BoardDrawer, variables.activeMetrics);
                removeMetricShapes(this.BoardDrawer, variables.activePieceEvalDisplays);
                variables.activeFeedbackDisplays?.forEach(marking => (marking.elem ?? marking)?.remove?.());
                variables.currentSpeeches?.forEach(speech => speech.cancel());
                this.Interface.removeBookMarkings(i);
                this.Interface.removeMarkings(i, 'Killing engine');
            }

            const engineIndex = this.engines.findIndex(obj => obj.profileName === i);
            
            if(engineIndex !== -1) {
                this.engines[engineIndex].worker?.terminate();
                delete this.engines?.[engineIndex];

                this.engines.splice(engineIndex, 1);

                if(this.pV[i]) {
                    this.Interface.removeMarkings(i, 'Killing engine');
                }

                delete this.pV[i];
            }
            delete this.pV[i];
            syncFeedbackContainerState(this);
        } else if(typeof i === 'number') {
            if(i >= 0 && i < this.engines.length) {
                // Engine objects are built with profileName, not profile. This was always
                // undefined, so pV[undefined] was falsy and closing an instance left its
                // markings on the board and the whole pV map in memory.
                const profileName = this.engines[i].profileName;
                clearFeedback.call(this, profileName);
                clearTimeout(this.pV[profileName]?.currentMovetimeTimeout);
                clearTimeout(this.pV[profileName]?.currentStopTimeout);
                logActivity('engine', 'Stopping engine.', { instanceID: this.instanceID, profile: profileName });

                this.engines[i].worker?.terminate();
                delete this.engines[i].worker;

                this.engines.splice(i, 1);

                if(this.pV[profileName]) {
                    this.Interface.removeMarkings(profileName, 'Killing engine');
                }

                delete this.pV[profileName];
            }
        }
        this.suggestionMix?.remove(removedProfile);
        this.MoveEval?.cancelStaleRequests();
        this.BoardPiecesEval?.cancelStaleRequests();
        updatePipHints(this);
        syncPictureInPicture().catch(console.error);
    }

    async killEngines() {
        for(let i = this.engines.length - 1; i >= 0; i--) {
            this.killEngine(i);
        }
    }

    close() {
        if(!this.instanceClosed) logActivity('instance', 'Instance closed.', { instanceID: this.instanceID });
        this.instanceClosed = true;
        this.futureLine?.destroy();
        SYNC_ASSISTANCE_CONCEALMENT().catch(console.error);
        clearScreenOverlay(this.instanceID);
        updatePipHints(this);
        removeDynamicSettingsContext(this.instanceID);

        if(this.externalEngineStatusChannel) {
            this.externalEngineStatusChannel.onmessage = null;
            this.externalEngineStatusChannel.close();
            this.externalEngineStatusChannel = null;
        }

        if(this.externalEngineUciChannel) {
            this.externalEngineUciChannel.onmessage = null;
            this.externalEngineUciChannel.close();
            this.externalEngineUciChannel = null;
        }

        if(this.guiBroadcastChannel) {
            this.guiBroadcastChannel.onmessage = null;
            this.guiBroadcastChannel.close();
            this.guiBroadcastChannel = null;
        }

        if(this.dynamicButtonPressChannel) {
            this.dynamicButtonPressChannel.onmessage = null;
            this.dynamicButtonPressChannel.close();
            this.dynamicButtonPressChannel = null;
        }

        this?.killEngines();
        // External profiles have no worker in this.engines.
        Object.keys(this.pV).forEach(profile => this.killEngine(profile));

        // Engines still in their load handshake are not in this.engines yet, so killEngines
        // can't reach them and both the worker and its poller would outlive the instance
        this.pendingEngineLoads?.forEach(entry => {
            clearInterval(entry.intervalId);
            entry.abort?.abort();
            entry.worker?.terminate?.();
        });
        this.pendingEngineLoads?.clear();

        this.boardResizeObserver?.disconnect();
        this.boardResizeObserver = null;

        // Chessground binds scroll/resize listeners on document and window; without
        // destroy() every opened and closed instance leaks them plus the whole board state
        this.chessground?.destroy?.();
        this.chessground = null;

        this?.CommLink?.kill();

        if(this.MoveEval) {
            this.MoveEval.terminate();
            this.MoveEval = null;
        }

        if(this.metricState) {
            clearTimeout(this.metricState.stalePieceEvalTimer);
            this.metricState.stalePieceEvalTimer = null;
            removeMetricShapes(this.BoardDrawer, this.metricState.activeMetrics);
            removeMetricShapes(this.BoardDrawer, this.metricState.activePieceEvalDisplays);
            this.metricState.activeMetrics = [];
            this.metricState.activePieceEvalDisplays = [];
        }

        if(this.BoardPiecesEval) {
            this.BoardPiecesEval.terminate();
            this.BoardPiecesEval = null;
        }

        this?.BoardDrawer?.terminate();
        this?.instanceElem?.remove();

        closeAllExternalEnginesWithId(this.instanceID, 'instanceId').catch(console.error);

        removeInstance(this);
    }
}