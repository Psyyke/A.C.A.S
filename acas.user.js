// ==UserScript==
// @name        🏆 [#1 Chess Assistant] A.C.A.S (Advanced Chess Assistance System)
// @name:en     🏆 [#1 Chess Assistant] A.C.A.S (Advanced Chess Assistance System)
// @name:fi     🏆 [#1 Chess Assistant] A.C.A.S (Edistynyt shakkiavustusjärjestelmä)
// @name:sw     🏆 [#1 Chess Assistant] A.C.A.S (Advanserad Schack Assitant System)
// @name:zh-CN  🏆 [#1 Chess Assistant] A.C.A.S（高级国际象棋辅助系统）
// @name:es     🏆 [#1 Chess Assistant] A.C.A.S (Sistema Avanzado de Asistencia al Ajedrez)
// @name:hi     🏆 [#1 Chess Assistant] A.C.A.S (उन्नत शतरंज सहायता प्रणाली)
// @name:ar     🏆 [#1 Chess Assistant] A.C.A.S (نظام المساعدة المتقدم في الشطرنج)
// @name:pt     🏆 [#1 Chess Assistant] A.C.A.S (Sistema Avançado de Assistência ao Xadrez)
// @name:ja     🏆 [#1 Chess Assistant] A.C.A.S（先進的なチェス支援システム）
// @name:de     🏆 [#1 Chess Assistant] A.C.A.S (Fortgeschrittenes Schach-Hilfesystem)
// @name:fr     🏆 [#1 Chess Assistant] A.C.A.S (Système Avancé d'Assistance aux Échecs)
// @name:it     🏆 [#1 Chess Assistant] A.C.A.S (Sistema Avanzato di Assistenza agli Scacchi)
// @name:ko     🏆 [#1 Chess Assistant] A.C.A.S (고급 체스 보조 시스템)
// @name:nl     🏆 [#1 Chess Assistant] A.C.A.S (Geavanceerd Schaakondersteuningssysteem)
// @name:pl     🏆 [#1 Chess Assistant] A.C.A.S (Zaawansowany System Pomocy Szachowej)
// @name:tr     🏆 [#1 Chess Assistant] A.C.A.S (Gelişmiş Satranç Yardım Sistemi)
// @name:vi     🏆 [#1 Chess Assistant] A.C.A.S (Hệ Thống Hỗ Trợ Cờ Vua Nâng Cao)
// @name:uk     🏆 [#1 Chess Assistant] A.C.A.S (Система передової допомоги в шахах)
// @name:ru     🏆 [#1 Chess Assistant] A.C.A.S (Система расширенной помощи в шахматах)
// @description        Enhance your chess performance with a cutting-edge real-time move analysis and strategy assistance system
// @description:en     Enhance your chess performance with a cutting-edge real-time move analysis and strategy assistance system
// @description:fi     Paranna shakkipelisi suorituskykyä huippuluokan reaaliaikaisen siirtoanalyysin ja strategisen avustusjärjestelmän avulla
// @description:sw     Förbättra dina schackprestationer med ett banbrytande rörelseanalys i realtid och strategiassistans
// @description:zh-CN  利用尖端实时走法分析和策略辅助系统，提升您的国际象棋水平
// @description:es     Mejora tu rendimiento en ajedrez con un sistema de análisis de movimientos en tiempo real y asistencia estratégica de vanguardia
// @description:hi     अपने शतरंज प्रदर्शन को उन्नत करें, एक कटिंग-एज रियल-टाइम मूव विश्लेषण और रणनीति सहायता प्रणाली के साथ
// @description:ar     قم بتحسين أداءك في الشطرنج مع تحليل حركات اللعب في الوقت الحقيقي ونظام مساعدة استراتيجية حديث
// @description:pt     Melhore seu desempenho no xadrez com uma análise de movimentos em tempo real e um sistema avançado de assistência estratégica
// @description:ja     最新のリアルタイムのムーブ分析と戦略支援システムでチェスのパフォーマンスを向上させましょう
// @description:de     Verbessern Sie Ihre Schachleistung mit einer hochmodernen Echtzeitzug-Analyse- und Strategiehilfe-System
// @description:fr     Améliorez vos performances aux échecs avec une analyse de mouvement en temps réel de pointe et un système d'assistance stratégique
// @description:it     Migliora le tue prestazioni agli scacchi con un sistema all'avanguardia di analisi dei movimenti in tempo reale e assistenza strategica
// @description:ko     최첨단 실시간 움직임 분석 및 전략 지원 시스템으로 체스 성과 향상
// @description:nl     Verbeter je schaakprestaties met een geavanceerd systeem voor realtime zetanalyse en strategische ondersteuning
// @description:pl     Popraw swoje osiągnięcia w szachach dzięki zaawansowanemu systemowi analizy ruchów w czasie rzeczywistym i wsparciu strategicznemu
// @description:tr     Keskinleşmiş gerçek zamanlı hareket analizi ve strateji yardım sistemiyle satranç performansınızı artırın
// @description:vi     Nâng cao hiệu suất cờ vua của bạn với hệ thống phân tích nước đi và hỗ trợ chiến thuật hiện đại
// @description:uk     Покращуйте свою шахову гру з використанням передової системи аналізу ходів в режимі реального часу та стратегічної підтримки
// @description:ru     Слава Украине
// @homepageURL https://acaschess.com/
// @supportURL  https://acaschess.com/troubleshoot/
// @match       https://acaschess.com/*
// @match       http://localhost/*
// @match       https://www.chess.com/*
// @match       https://lichess.org/*
// @match       https://playstrategy.org/*
// @match       https://www.pychess.org/*
// @match       https://chess.org/*
// @match       https://papergames.io/*
// @match       https://chess.coolmathgames.com/*
// @match       https://www.coolmathgames.com/0-chess/*
// @match       https://immortal.game/*
// @match       https://worldchess.com/*
// @match       http://chess.net/*
// @match       https://chess.net/*
// @match       https://*.freechess.club/*
// @match       https://*.chessclub.com/*
// @match       https://gameknot.com/*
// @match       https://www.chessanytime.com/*
// @match       https://app.edchess.io/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_deleteValue
// @grant       GM_listValues
// @grant       GM_addValueChangeListener
// @grant       GM_openInTab
// @grant       GM.getValue
// @grant       GM.setValue
// @grant       GM.deleteValue
// @grant       GM.listValues
// @grant       GM.openInTab
// @grant       GM_registerMenuCommand
// @grant       GM_setClipboard
// @grant       GM_notification
// @grant       unsafeWindow
// @run-at      document-start
// @version     2.6.3
// @namespace   HKR
// @author      HKR
// @license     GPL-3.0
// @require     https://update.greasyfork.org/scripts/534637/LegacyGMjs.js?acasv=2
// @require     https://update.greasyfork.org/scripts/470418/CommLinkjs.js?acasv=7
// @require     https://update.greasyfork.org/scripts/470417/UniversalBoardDrawerjs.js?acasv=11
// @require     https://update.greasyfork.org/scripts/591079/1919285/AutomaticMove.js
// @require     https://update.greasyfork.org/scripts/604137/1988721/DynamicSettingsjs.js
// @require     https://update.greasyfork.org/scripts/604162/1988934/BoardChangeParserjs.js
// @icon        https://acaschess.com/assets/images/logo-192.png
// ==/UserScript==

/*
     e            e88~-_            e           ,d88~~\
    d8b         d888    \          d8b          8888
   /Y88b        8888              /Y88b         `Y88b
  /  Y88b       8888             /  Y88b         `Y88b
 /____Y88b   d88b Y88   / d88b  /____Y88b  d88b    8888
/      Y88b  Y88P "88Y-~   Y88P/      Y88b Y88P \__88P'
Advanced Chess Assistance System (A.C.A.S) v2 | Q3 2023

[WARNING]
- Please be advised that the use of A.C.A.S may violate the rules and lead to disqualification or banning from tournaments and online platforms.
- The developers of A.C.A.S and related systems will NOT be held accountable for any consequences resulting from its use.
- We strongly advise to use A.C.A.S only in a controlled environment ethically.

[ADDITIONAL]
- Big fonts created with: https://www.patorjk.com/software/taag/ (Tmplr)

DANGER ZONE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING*\
\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\
//////////////////////////////////////////////////////////////////
DANGER ZONE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING*/

(async () => { try { await LOAD_LEGACY_GM_SUPPORT();
/*
┏┓┓ ┏┓┳┓┏┓┓
┃┓┃ ┃┃┣┫┣┫┃
┗┛┗┛┗┛┻┛┛┗┗┛
============
Code below this point runs on any site, including the GUI.
*/

const backendConfig = {
    'hosts': { 'prod': 'acaschess.com', 'dev': 'localhost' },
    'path': '/',
    'devPath': '/A.C.A.S/'
};

const currentBackendUrlKey = 'currentBackendURL';
const currentBackendUrl = typeof GM_getValue === 'function'
    ? GM_getValue(currentBackendUrlKey)
    : await GM.getValue(currentBackendUrlKey);
const isBackendUrlUpToDate = Object.values(backendConfig.hosts)
    .some(host => currentBackendUrl === constructBackendURL(host));
const isDevPage = window?.location?.pathname?.includes('/dev');

function constructBackendURL(host = backendConfig.hosts.prod) {
    const isDevHost = host === backendConfig.hosts.dev;
    const protocol = isDevHost ? 'http:' : 'https:';
    const path = isDevHost ? backendConfig.devPath : backendConfig.path;

    return `${protocol}//${host}${path}`;
}

function isRunningOnBackend(skipGM) {
    const hostsArr = Object.values(backendConfig.hosts);

    const foundHost = hostsArr.find(host => {
        const backendUrl = new URL(constructBackendURL(host));
        return window.location.origin === backendUrl.origin
            && window.location.pathname.startsWith(backendUrl.pathname);
    });

    const isBackend = typeof foundHost === 'string';

    if(isBackend && !skipGM)
        GM_setValue(currentBackendUrlKey, constructBackendURL(foundHost));

    return isBackend;
}

const runningOnBackend = isRunningOnBackend();
const runningOnDevPage = runningOnBackend && isDevPage;
const devTaskErrors = [];

function recordDevTaskError(error) {
    if(!runningOnDevPage) return;
    devTaskErrors.push({ at: new Date().toISOString(), message: String(error?.message || error),
        stack: typeof error?.stack === 'string' ? error.stack : null });
    if(devTaskErrors.length > 20) devTaskErrors.shift();
}

const activeInputListeners = [];
let serverInputActions = new Set();
let serverInputActionsUntil = 0;

// KEEP THESE AS FALSE ON PRODUCTION
const debugModeActivated = false;
const onlyUseDevelopmentBackend = false;

const domain = window.location.hostname.replace('www.', '');
const greasyforkURL = 'https://greasyfork.org/en/scripts/459137';

function prependProtocolWhenNeeded(url) {
    if(!url.startsWith('http://') && !url.startsWith('https://')) {
        return 'http://' + url;
    }

    return url;
}

function getCurrentBackendURL(skipGmStorage) {
    if(onlyUseDevelopmentBackend) {
        return constructBackendURL(backendConfig.hosts?.dev);
    }

    const gmStorageUrl = GM_getValue(currentBackendUrlKey);

    if(skipGmStorage || !gmStorageUrl) {
        return constructBackendURL();
    }

    return prependProtocolWhenNeeded(gmStorageUrl);
}

if(!isBackendUrlUpToDate && !runningOnBackend) {
    GM_setValue(currentBackendUrlKey, getCurrentBackendURL(true));
}

const dbValues = {
    AcasConfig: 'AcasConfig'
};

const valueChangeListenerKeys = new Set();

function exposeViaMessages() {
    const handlers = {
        USERSCRIPT_getValue: (args, messageId) => {
            const [key] = args;
            const value = GM_getValue(key);
            window.postMessage({ messageId, value }, '*');
        },
        USERSCRIPT_setValue: (args, messageId) => {
            const [key, value] = args;
            GM_setValue(key, value);
            window.postMessage({ messageId, value: true }, '*');
        },
        USERSCRIPT_deleteValue: (args, messageId) => {
            const [key] = args;
            GM_deleteValue(key);
            window.postMessage({ messageId, value: true }, '*');
        },
        USERSCRIPT_listValues: (args, messageId) => {
            const value = GM_listValues();
            window.postMessage({ messageId, value }, '*');
        },
        USERSCRIPT_addValueChangeListener: (args) => {
            const [key] = args;

            if(typeof GM_addValueChangeListener !== 'function' || typeof key !== 'string') return;
            if(valueChangeListenerKeys.has(key)) return;

            valueChangeListenerKeys.add(key);

            try {
                GM_addValueChangeListener(key, () => {
                    window.postMessage({ type: 'USERSCRIPT_valueChanged', key }, '*');
                });
            } catch(e) { valueChangeListenerKeys.delete(key); }
        },
        USERSCRIPT_getInfo: (args, messageId) => {
            const value = typeof GM_info !== 'undefined' ? JSON.parse(JSON.stringify(GM_info)) : {};
            window.postMessage({ messageId, value }, '*');
        }
    };

    window.addEventListener('message', (event) => {
        const handler = handlers[event.data?.type];
        if(handler) handler(event.data.args, event.data.messageId);
    });

    const script = document.createElement('script');
    script.innerHTML = 'window.isUserscriptActive = true;';

    document.head.appendChild(script);
}

function exposeViaUnsafe() {
    if(typeof unsafeWindow !== 'object') return;

    unsafeWindow.USERSCRIPT = {
        'getValue': val => GM_getValue(val),
        'setValue': (val, data) => GM_setValue(val, data),
        'deleteValue': val => GM_deleteValue(val),
        'listValues': val => GM_listValues(val),
        'addValueChangeListener': typeof GM_addValueChangeListener === 'function'
            ? (key, callback) => {
                try {
                    GM_addValueChangeListener(key, () => { try { callback(key); } catch(e) {} });
                } catch(e) {}
            }
            : undefined,
        'getInfo': () => GM_info
    };

    unsafeWindow.isUserscriptActive = true;
}

if(runningOnBackend && !isDevPage) {
    if(typeof unsafeWindow === 'object')
        exposeViaUnsafe();
    else
        exposeViaMessages();

    return;
}

/*ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING*\
\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\
////////////////////////////////////////////////////////////////////
/!ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING!/

┏┓┓┏┏┓┏┓┏┓  ┏┓┳┏┳┓┏┓┏┓
┃ ┣┫┣ ┗┓┗┓  ┗┓┃ ┃ ┣ ┗┓
┗┛┛┗┗┛┗┛┗┛  ┗┛┻ ┻ ┗┛┗┛
======================
Code below this point only runs on chess sites, not on the GUI itself.
*/

function getUniqueID() {
    return ([1e7]+-1e3+4e3+-8e3+-1e11).replace(/[018]/g, c =>
        (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)
    )
}

function getBoardChangesObjTemplate() {
    return {
            changedSquaresAmount: 0,
            movedPieces: [],
            removed: [],
            added: [],
            pieceAmountChange: 0,

            from: null,
            to: null,
            movedPiece: null,
            movedPieceColor: null,

            capturedPiece: null,
            capturedSquare: null,

            isPromotion: false,
            promotionPiece: null,
            isEnPassant: false,

            missedFen: null
    };
}

function getGameStateObjTemplate() {
    return {
        fen: { 'full': null, 'basic': null },
        turn: null,

        pieceAmountChange: 0,

        boardChanges: getBoardChangesObjTemplate(),

        movedPiece: null,

        enPassantTarget: '-',
        castlingRights: 'KQkq',
        lostCastlingRights: [],

        isCapture: false,
        isPawnMove: false,
        isCastling: false,
        castlingSide: null,

        halfmoveClock: -1,
        plyCount: -1,
        fullmoveNumber: 1
    };
}

const commLinkInstanceID = getUniqueID();

const blacklistedURLs = [
    constructBackendURL(backendConfig?.hosts?.prod),
    constructBackendURL(backendConfig?.hosts?.dev),
    'https://www.chess.com/play',
    'https://lichess.org/',
    'https://chess.org/',
    'https://papergames.io/en/chess',
    'https://playstrategy.org/',
    'https://www.pychess.org/',
    'https://www.coolmathgames.com/0-chess',
    'https://chess.net/'
];

const configKeys = Object.freeze([
    'engineElo', 'moveSuggestionAmount', 'arrowOpacity',
    'displayMovesOnExternalSite', 'showMoveGhost', 'showOpponentMoveGuess',
    'showOpponentMoveGuessConstantly', 'onlyShowTopMoves', 'maxMovetime',
    'chessVariant', 'chessEngine', 'lc0Weight',
    'engineNodes', 'chessFont', 'useChess960',
    'onlyCalculateOwnTurn', 'ttsVoiceEnabled', 'ttsVoiceName',
    'ttsVoiceSpeed', 'ttsTranslateAudio', 'ttsAnnounceEnemyMoves', 'ttsAnnounceEvaluation', 'chessEngineProfile', 'primaryArrowColorHex',
    'secondaryArrowColorHex', 'opponentArrowColorHex', 'bookMoveColorHex',
    'bookMoveOpacity', 'reverseSide', 'engineEnabled', 'autoMove', 'autoMoveLegit',
    'autoMoveRandom', 'autoMoveAfterUser', 'legitModeType',
    'moveDisplayDelay', 'renderSquarePlayer', 'renderSquareEnemy',
    'renderSquareContested', 'renderSquareSafe', 'renderPiecePlayerCapture',
    'renderPieceEnemyCapture', 'renderOnExternalSite', 'feedbackOnExternalSite',
    'enableMoveRatings', 'enableEnemyFeedback', 'feedbackEngineDepth',
    'enableAdvancedElo', 'moveAsFilledSquares',
    'movesOnDemand', 'onlySuggestPieces', 'isUserscriptGhost', 'ghostScreenOverlay'
].reduce((o, k) => (o[k] = k, o), {}));

const config = {};
const supportedSites = {};
const pieceNameToFen = {
    'pawn': 'p',
    'knight': 'n',
    'bishop': 'b',
    'rook': 'r',
    'queen': 'q',
    'king': 'k'
};
const defaultPosBasicFens = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
];

// The board state only lives in this page's memory. It reaches the GUI inside the updateBoardFen and
// newMatchStarted packets, and the GUI asks for it (getBoardState) when it creates the instance.
// Userscript manager storage is not used for it: every GM write is copied to every tab running the script.
const boardState = { playerColor: null, boardOrientation: null, turn: null, fen: null };
let boardStateRevision = 0;
let storedStateHistory = []; // [newest, ..., initial]

function setBoardState(changes) {
    Object.assign(boardState, changes);
    boardStateRevision++;
}

const gameStateHistory = {
    set: val => {
        storedStateHistory = structuredClone(val || []);
        boardStateRevision++;
    },
    get: () => storedStateHistory.slice()
};

// The board state is sent as positional arrays to keep packets small. The GUI decodes them with the
// same field lists (DECODE_BOARD_STATE in app/assets/js/globals.js). Only ever append new fields to
// the end of both lists; older decoders ignore extra values and missing trailing values decode as null.
// Bump the version only if the meaning of an existing field changes.
const BOARD_STATE_FORMAT_VERSION = 1;
const BOARD_STATE_FIELDS = ['version', 'revision', 'playerColor', 'boardOrientation', 'turn', 'fen', 'history'];
const BOARD_STATE_HISTORY_FIELDS = ['fen', 'from', 'to', 'promotion', 'opponentMoveTime', 'basic', 'historyIncomplete'];

function encodeBoardStateFields(fields, obj) {
    const values = fields.map(field => obj[field] ?? null);

    while(values.length && values.at(-1) === null) values.pop();

    return values;
}

function getBoardState() {
    // [initial, ..., newest], the order the GUI keeps it in
    const history = storedStateHistory.map(state => {
        const changes = state.boardChanges;
        const fen = state.fen?.full;

        return encodeBoardStateFields(BOARD_STATE_HISTORY_FIELDS, {
            fen,
            from: changes?.from,
            to: changes?.to,
            promotion: changes?.isPromotion ? changes.promotionPiece : null,
            opponentMoveTime: state.opponentMoveTime,
            // Only sent when it can't be derived from the full FEN
            basic: state.fen?.basic && state.fen.basic !== fen?.split(' ')[0] ? state.fen.basic : null,
            historyIncomplete: state.historyIncomplete ? true : null
        });
    }).reverse();

    return encodeBoardStateFields(BOARD_STATE_FIELDS, {
        version: BOARD_STATE_FORMAT_VERSION,
        revision: boardStateRevision,
        ...boardState,
        history
    });
}

const MAX_CONSECUTIVE_REJECTED_FENS = 5;
const UNRESOLVED_POSITION_SETTLE_MS = 500;
let unresolvedPosition = null;

let BoardDrawer = null;
let chessBoardElem = null;
let chesscomVariantPlayerColorsTable = null;
let activeVisuals = [];
let boardObserver = null;
let dumbBoardObservingInterval = null;

let lastMutationObservationDate = 0;
let lastBoardRanks = null;
let lastBoardFiles = null;
let lastBoardSize = null;
let lastPieceSize = null;
let lastBoardMatrix = null;
let lastBoardOrientation = null;
let lastMoveRequestTime = 0;
let lastAllowedFen = '';
let lastRejectedFen = '';
let rejectedFenStreak = new Set();

let gameState = getGameStateObjTemplate();

let backendTabOpenedOnceAlready = false;
// A new board element re-runs start(); the previous loops must not keep running alongside the new ones
let keepAliveLoop = null;
let backendReadyLoop = null;
let matchFirstSuggestionGiven = false;
let isUserMouseDown = false;
let windowPointerResetBound = false;
let modListeners = [];
let modDrawerListeners = [];
let modLastEnteredSquare = { 'squareIndex': null, 'squareFen': null, 'pieceFen': null };
let isMovesOnDemandActive = false;

Object.values(configKeys).forEach(key => {
    config[key] = {
        get:  profile => getGmConfigValue(key, commLinkInstanceID, profile),
        set: null
    };
});

// Dynamic settings are optional: missing/older @require files or malformed
// stored data must never interrupt normal userscript board processing.
function withDynamicSettings(callback, fallback = () => undefined) {
    try { return callback(); }
    catch(e) { return fallback(); }
}

function getDynamicSettingsCore() {
    return withDynamicSettings(() => typeof DynamicSettingsCore !== 'undefined' ? DynamicSettingsCore : null, () => null);
}

function resolveDynamicSetting(baseValue, curve, instanceID) {
    return withDynamicSettings(() => {
        const core = getDynamicSettingsCore();
        if(!curve || typeof curve !== 'object' || Array.isArray(curve)
            || typeof core?.resolveValue !== 'function' || typeof core?.getContext !== 'function') return baseValue;
        const resolved = core.resolveValue(baseValue, curve, core.getContext(instanceID));
        return typeof resolved === typeof baseValue && (typeof resolved === 'boolean' || typeof resolved === 'string'
            || typeof resolved === 'number' && Number.isFinite(resolved)) ? resolved : baseValue;
    }, () => baseValue);
}

function updateUserscriptDynamicContext(context, fen) {
    return withDynamicSettings(() => {
        const core = getDynamicSettingsCore();
        let updated = false;
        if(typeof core?.setContext === 'function') {
            const fenContext = typeof fen === 'string' && typeof core.getContextFromFen === 'function'
                ? core.getContextFromFen(fen, getPlayerColor()) : {};
            const state = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
            core.setContext(commLinkInstanceID, { ...fenContext, ...state });
            updated = true;
        }
        refreshSettings();
        return updated;
    }, () => false);
}

function getGmConfigValue(key, instanceID, profileID, baseOnly = false) {
    let baseValue;
    return withDynamicSettings(() => {
        if(typeof profileID === 'object') profileID = profileID?.name;
        if(typeof key !== 'string' || (profileID != null && typeof profileID !== 'string')) return null;
        const config = GM_getValue(dbValues.AcasConfig);
        const profileKey = profileID ? getProfileStorageKey(profileID) : null;
        const globalProfile = profileKey ? config?.global?.profiles?.[profileKey] : null;
        const instanceProfile = profileKey ? config?.instance?.[instanceID]?.profiles?.[profileKey] : null;

        if(instanceProfile?.[key] !== undefined) baseValue = instanceProfile[key];
        else if(globalProfile?.[key] !== undefined) baseValue = globalProfile[key];
        else if(config?.instance?.[instanceID]?.[key] !== undefined) baseValue = config.instance[instanceID][key];
        else baseValue = config?.global?.[key];

        if(baseValue === undefined || baseOnly) return baseValue ?? null;
        const curve = instanceProfile?.dynamicSettings?.[key] ?? globalProfile?.dynamicSettings?.[key];
        return resolveDynamicSetting(baseValue, curve, instanceID);
    }, () => baseValue ?? null);
}

function getProfileStorageKey(profileName) {
    if(profileName === 'default') return 'default';
    if(typeof profileName !== 'string' || profileName.startsWith('__B64__')) return profileName;
    const encoded = btoa(unescape(encodeURIComponent(profileName)));
    return `__B64__${encoded}`;
}

function getProfileStorageName(profileKey) {
    if(typeof profileKey !== 'string' || !profileKey.startsWith('__B64__')) return profileKey;
    try { return decodeURIComponent(escape(atob(profileKey.slice(7)))); }
    catch(e) { return profileKey; }
}

function resolveProfileConfig(profile) {
    return withDynamicSettings(() => {
        const config = profile?.config;
        if(!config || typeof config !== 'object' || Array.isArray(config)) return profile;
        const curves = config.dynamicSettings;
        if(!curves || typeof curves !== 'object' || Array.isArray(curves)) return profile;
        Object.entries(curves).forEach(([key, curve]) => {
            if(key === '__proto__' || key === 'constructor' || key === 'prototype' || !Object.hasOwn(config, key)) return;
            const baseValue = config[key];
            if(baseValue === undefined) return;
            const resolved = resolveDynamicSetting(baseValue, curve, commLinkInstanceID);
            if(!Object.is(resolved, baseValue)) config[key] = resolved;
        });
        return profile;
    }, () => profile);
}

function getConfigValue(key, profile) {
    return getGmConfigValue(key, commLinkInstanceID, profile);
}

function setConfigValue(key, val) {
    return config[key]?.set(val);
}

const CommLink = new CommLinkHandler(`frontend_${commLinkInstanceID}`, {
    'singlePacketResponseWaitTime': 250,
    'maxSendAttempts': 3,
    'statusCheckInterval': 1,
    'silentMode': true
});

// manually register a command so that the variables are dynamic
CommLink.commands['createInstance'] = async () => {
    const created = await CommLink.send('mum', 'createInstance', {
        'domain': domain,
        'instanceID': commLinkInstanceID,
        'chessVariant': getChessVariant(),
        'playerColor': getPlayerColor()
    });
    return created;
}

CommLink.registerSendCommand('ping', { commlinkID: 'mum', data: 'ping' });
CommLink.registerSendCommand('pingInstance', { data: 'ping' });
CommLink.registerSendCommand('log');
CommLink.registerSendCommand('updateBoardOrientation');
CommLink.registerSendCommand('updateBoardFen');
CommLink.registerSendCommand('newMatchStarted');
CommLink.registerSendCommand('calculateBestMoves');
CommLink.registerSendCommand('calculateSpecificMoves');
CommLink.registerSendCommand('forceInstanceRestart');
CommLink.registerSendCommand('toggleConcealAssistance');
CommLink.registerSendCommand('screenOverlay');

CommLink.registerListener(`backend_${commLinkInstanceID}`, packet => {
    try {
        switch(packet.command) {
            case 'ping':
                return `pong (took ${Date.now() - packet.date}ms)`;
            case 'getFen':
                return getFen();
            case 'getBoardState':
                return getBoardState();
            case 'updateDynamicContext':
                if(!packet.data || typeof packet.data !== 'object' || Array.isArray(packet.data)) return false;
                if(packet.data.fen && packet.data.fen !== gameState?.fen?.full) return false;
                return updateUserscriptDynamicContext({ ...packet.data, gameStart: 0 });
            case 'renderVisualsToSite':
                if(Array.isArray(packet.data) && ['feedback', 'pena-teaching'].includes(packet.data[0]?.category)) {
                    if(packet.data[0].feedbackFen && packet.data[0].feedbackFen !== gameState?.fen?.full) return false;
                    renderStuffToBoard(packet.data);
                    return true;
                }
                renderStuffToBoard(packet.data);
                handleAutoMove(packet.data);

                matchFirstSuggestionGiven = true;

                return true;
            case 'updateRestartListener':
                createInputListener('instanceRestart', packet.data, restartInstanceWithCurrentFen);
                return true;
            case 'updateConcealAssistanceListener':
                createInputListener('concealAssistance', packet.data, toggleConcealAssistance);
                return true;
            case 'applyAssistanceConcealment':
                applyAssistanceConcealment(packet.data);
                return true;
            case 'updateServerInputActions':
                if(!Array.isArray(packet.data) || packet.data.length > 2
                    || packet.data.some(action => !['instanceRestart', 'concealAssistance'].includes(action))) return false;
                serverInputActions = new Set(packet.data);
                serverInputActionsUntil = Date.now() + 2500;
                return true;
        }
    } catch(e) {
        return null;
    }
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Timer/event callers do not await their work. Handle both sync failures and
// rejected promises locally, without installing page-wide error suppressors.
function runUserscriptTask(callback) {
    try { Promise.resolve(callback()).catch(recordDevTaskError); }
    catch(error) { recordDevTaskError(error); }
}

// Chessground sets this class even when coordinates are hidden, unlike the coords element.
function getChessgroundOrientation() {
    const wrap = getBoardElem()?.closest('.cg-wrap');

    if(wrap?.classList.contains('orientation-black')) return 'b';
    if(wrap?.classList.contains('orientation-white')) return 'w';

    return null;
}

function getChessgroundCoordsFromPiece(pieceElem) {
    const key = pieceElem?.cgKey;

    if(key) return chessCoordinatesToIndex(key);

    if(!pieceElem || !chessBoardElem || !lastBoardOrientation) return;

    const [x, y] = extractElemTransformData(pieceElem) || [];
    let rectWidth = 0;
    let rectHeight = 0;
    try {
        const rect = chessBoardElem.getBoundingClientRect?.();
        rectWidth = rect?.width || 0;
        rectHeight = rect?.height || 0;
    } catch(error) {}

    const width = Number.isFinite(rectWidth) && rectWidth > 0 ? rectWidth : chessBoardElem.clientWidth;
    const height = Number.isFinite(rectHeight) && rectHeight > 0 ? rectHeight : chessBoardElem.clientHeight;
    const ranks = lastBoardRanks || 8;
    const files = lastBoardFiles || 8;
    const squareWidth = width / ranks;
    const squareHeight = height / files;

    if(!Number.isFinite(x) || !Number.isFinite(y)
        || !Number.isFinite(squareWidth) || !Number.isFinite(squareHeight)
        || squareWidth <= 0 || squareHeight <= 0) return;

    const file = Math.round(x / squareWidth);
    const rank = Math.round(y / squareHeight);
    const tol = Math.max(2, Math.min(squareWidth, squareHeight) * 0.06);

    if(
        file < 0 || file >= ranks ||
        rank < 0 || rank >= files ||
        Math.abs(x - file * squareWidth) > tol ||
        Math.abs(y - rank * squareHeight) > tol
    ) return;

    return BoardCoordinates.fromDom([file, rank], [ranks, files], lastBoardOrientation);
}

function createInputListener(listenerType, targetValue, callback) {
    if(typeof listenerType !== 'string' || typeof targetValue !== 'string' || !callback) return;

    const existingIndex = activeInputListeners
        .findIndex(l => l.listenerType === listenerType);

    if(existingIndex !== -1) {
        const existing = activeInputListeners[existingIndex];
        if(existing.targetValue === targetValue) return;

        existing.listeners.forEach(({ type, fn }) => document.removeEventListener(type, fn));
        activeInputListeners.splice(existingIndex, 1);
    }

    let holdTimer = null;
    let lastTapTime = 0;
    const dblTapThreshold = 300;
    const listeners = [];

    const addListener = (type, fn) => {
        document.addEventListener(type, fn);
        listeners.push({ type, fn });
    };

    addListener('keydown', (e) => {
        if(serverInputActions.has(listenerType) && Date.now() < serverInputActionsUntil) return;
        if(!e.repeat && !targetValue.startsWith("Interact") && e.code === targetValue
            && !e.composedPath().some(node => node?.isContentEditable || node?.matches?.('input, textarea, select')))
            runUserscriptTask(() => callback(e));
    });

    const startPress = (e) => {
        if(!targetValue.startsWith("Interact")) return;

        const match = targetValue.match(/^InteractLongPress(\d+)$/);
        if(match) holdTimer = setTimeout(() => {
            runUserscriptTask(() => callback(e)); holdTimer = null;
        }, parseInt(match[1], 10) * 1000);

        if(targetValue === "InteractDoubleClick" && e.type.startsWith("touch")) {
            const now = performance.now();
            if(now - lastTapTime < dblTapThreshold) {
                runUserscriptTask(() => callback(e));
                lastTapTime = 0;
            }
            else lastTapTime = now;
        }
    };

    const endPress = () => { if(holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
    }};

    addListener('mousedown', startPress);
    addListener('mouseup', endPress);
    addListener('touchstart', startPress);
    addListener('touchend', endPress);
    addListener('dblclick', (e) => {
        if(targetValue === "InteractDoubleClick") runUserscriptTask(() => callback(e));
    });

    activeInputListeners.push({
        listenerType,
        targetValue,
        callback,
        listeners
    });
}

function announceToPage(name, value) {
    if(!runningOnDevPage) return;

    (typeof unsafeWindow === 'object' ? unsafeWindow : window).postMessage({ name, value });
}

if(runningOnDevPage) {
    window.addEventListener('message', event => {
        const pageWindow = typeof unsafeWindow === 'object' ? unsafeWindow : window;
        if((event.source !== window && event.source !== pageWindow) || event.origin !== window.location.origin
            || event.data?.type !== 'acas-dev-diagnostics-request'
            || typeof event.data.requestId !== 'string') return;
        const snapshot = {
            requestId: event.data.requestId, instanceID: commLinkInstanceID,
            boardConnected: Boolean(chessBoardElem?.isConnected), taskErrors: [...devTaskErrors],
            lastAllowedFen, lastRejectedFen, turn: gameState.turn,
            isUserMouseDown, lastMutationObservationDate, lastMoveRequestTime
        };
        try {
            const history = gameStateHistory.get();
            snapshot.history = history.slice(0, 4);
            snapshot.observedFen = chessBoardElem?.isConnected ? getFen(true) : null;
            snapshot.validation = snapshot.observedFen ? getBoardChanges(lastAllowedFen, snapshot.observedFen, history[0]?.turn, {
                conservative: true, variant: getSiteData('chessVariant'),
                castlingRights: history[0]?.castlingRights,
                enPassantTarget: history[0]?.movedPiece ? history[0].enPassantTarget : undefined
            }) : null;
        } catch(error) {
            recordDevTaskError(error);
            snapshot.error = String(error?.message || error);
            snapshot.taskErrors = [...devTaskErrors];
        }
        announceToPage('acas-dev-diagnostics', snapshot);
    });
}

function maybeAnnounceMarkingsToPage() {
    if(!runningOnDevPage) return;

    const markings = activeVisuals
        .map(({ marking }) => marking)
        .filter(marking =>
            marking?.category === 'move' &&
            !marking.isOpponent &&
            !marking.isFuture
        );

    let selectedMarking = null;

    if(markings.length > 0) {
        const marking = markings.length === 1
            ? markings[0]
            : markings[Math.floor(Math.random() * markings.length)];

        selectedMarking = [marking.from, marking.to];
    }

    announceToPage('bestMoveArr', selectedMarking);
}

async function makeMove(profile, fenMoveArr, isLegit) {
    // Drop suggestions are display-only: AutomaticMove expects two board squares.
    if(!Array.isArray(fenMoveArr) || fenMoveArr.length !== 2
        || !fenMoveArr.every(square => /^[a-z]\d+$/.test(square))) return;
    const moveDomCoords = fenCoordArrToDomCoord(fenMoveArr);
    if(moveDomCoords.length !== 2 || !moveDomCoords.every(coord => coord.every(Number.isFinite))) return;

    const move = new AutomaticMove({
        profile,
        fenMoveArr,
        isLegit,
        pieceAmount: getPieceAmount(),
        moveDomCoords,
        isPromotion: isPawnPromotion(fenMoveArr),
        legitModeType: getConfigValue(configKeys.legitModeType, profile),
        debugModeActivated: debugModeActivated,
        getRandomOwnPieceDomCoord: getRandomOwnPieceDomCoord,
        lastPieceSize: lastPieceSize,
        lastMoveRequestTime: lastMoveRequestTime,
        boardMatrix: getBoardMatrix(),
        domain: domain
    }, e => {
        // This is ran when the move finished

    });
}

function handleAutoMove(markings) {
    if(!Array.isArray(markings) || !markings.length) {
        return;
    }

    const filteredMarkings = markings.filter(marking =>
        marking?.category === 'move' &&
        !marking.isOpponent &&
        !marking.isFuture &&
        !marking.suppressAutoMove
    );

    if(!filteredMarkings.length) {
        return;
    }

    const profileID = filteredMarkings[0]?.profileID;
    const isAutoMove = getConfigValue(configKeys.autoMove, profileID);

    const isAutoMoveAfterUser = getConfigValue(configKeys.autoMoveAfterUser, profileID);

    if(isAutoMove && (!isAutoMoveAfterUser || matchFirstSuggestionGiven)) {
        AutomaticMove.stopAll();

        const isLegit = getConfigValue(configKeys.autoMoveLegit, profileID);
        const isRandom = getConfigValue(configKeys.autoMoveRandom, profileID);

        const marking = isRandom
            ? filteredMarkings[
                Math.floor(
                    Math.random() * Math.random() * filteredMarkings.length
                )
            ]
            : filteredMarkings[0];

        const move = [marking.from, marking.to];

        runUserscriptTask(() => makeMove(profileID, move, isLegit));
    }
}

const feedbackVisualRevisions = new Map();
const penaVisualRevisions = new Map();

// Keep the site's existing visual lifecycle while the actual SVG is drawn by
// UniversalBoardDrawer in the local server's click-through window.
class ScreenBoardDrawer {
    constructor(boardElem, dimensions, orientation) {
        this.boardElem = boardElem;
        this.boardDimensions = { width: dimensions[0], height: dimensions[1] };
        this.orientation = orientation;
        this.addedShapes = [];
        this.order = [];
        this.customActivityListeners = [];
        this.nextID = 1;
        this.lastInputPositionStr = null;
        this.lastInputPosition = null;
        this.isInputDown = false;
        this.hidden = false;
        this.inFlight = false;
        this.publishPending = false;
        this.finalPublishPending = false;
        this.lastSnapshot = '';
        this.lastSentAt = 0;
        this.terminated = false;
        this.boardContainerElem = { style: {} };
        Object.defineProperty(this.boardContainerElem.style, 'display', {
            set: value => { this.hidden = value === 'none'; this.publish(); },
            get: () => this.hidden ? 'none' : 'block'
        });
        this.onMove = event => this.handleInput(event);
        this.onTouchStart = event => {
            this.isInputDown = false;
            this.handleInput(event, true);
        };
        this.onDown = event => {
            this.isInputDown = false;
            this.handleInput(event, true);
            this.isInputDown = true;
        };
        this.onUp = () => { this.isInputDown = false; };
        this.onVisibility = () => {
            if(document.hidden || !document.hasFocus()) this.isInputDown = false;
            this.publish();
        };
        document.addEventListener('mousemove', this.onMove);
        document.addEventListener('touchstart', this.onTouchStart);
        document.addEventListener('mousedown', this.onDown);
        document.addEventListener('mouseup', this.onUp);
        document.addEventListener('visibilitychange', this.onVisibility);
        window.addEventListener('focus', this.onVisibility);
        window.addEventListener('blur', this.onVisibility);
        this.timer = setInterval(() => this.publish(), 100);
        this.publish();
    }

    setOrientation(orientation) { this.orientation = orientation; this.publish(); }
    setBoardDimensions([width, height]) {
        this.boardDimensions = { width, height };
        this.publish();
    }
    updateDimensions() { this.publish(); }

    createShape(type, positions, config) {
        const squares = Array.isArray(positions) ? positions : [positions];
        if(!squares.every(square => {
            const match = /^(.)(\d+)$/.exec(square);
            return match && match[1].charCodeAt(0) > 96
                && match[1].charCodeAt(0) - 96 <= this.boardDimensions.width
                && Number(match[2]) >= 1 && Number(match[2]) <= this.boardDimensions.height;
        })) return null;

        const drawer = this;
        const item = {
            id: this.nextID++, type, positions, config,
            display: /(?:^|;)\s*display\s*:\s*none\s*(?:;|$)/i.test(config?.style || '') ? 'none' : '',
            animations: [], animationTimers: new Map(), ariaLabel: null, title: null, unsupported: null
        };
        const unsupported = operation => {
            if(item.unsupported === operation) return;
            item.unsupported = operation;
            drawer.publish();
        };
        const shape = {
            style: new Proxy({}, {
                get: (_, property) => property === 'display' ? item.display : undefined,
                set: (_, property, value) => {
                    if(property === 'display') {
                        item.display = value;
                        drawer.publish();
                    } else unsupported(`style.${String(property)}`);
                    return true;
                }
            }),
            setAttribute(name, value) {
                if(name !== 'aria-label') return unsupported(`attribute.${name}`);
                item.ariaLabel = String(value);
                drawer.publish();
            },
            setDescription(value) {
                item.ariaLabel = String(value);
                item.title = String(value);
                drawer.publish();
            },
            appendChild(child) {
                if(child?.localName !== 'title') return unsupported('appendChild');
                item.title = child.textContent;
                drawer.publish();
            },
            remove() {
                for(const timer of item.animationTimers.values()) clearTimeout(timer);
                item.animationTimers.clear();
                drawer.order = drawer.order.filter(entry => entry !== item);
                drawer.publish();
            },
            animate(keyframes, options) {
                const animation = { keyframes, options, start: Date.now() };
                item.animations.push(animation);
                const duration = Number(options?.duration);
                if(Number.isFinite(duration) && duration >= 0 && !['forwards', 'both'].includes(options?.fill)) {
                    item.animationTimers.set(animation, setTimeout(() => {
                        item.animations = item.animations.filter(entry => entry !== animation);
                        item.animationTimers.delete(animation);
                        drawer.publish();
                    }, duration));
                }
                drawer.publish();
                return { cancel() {
                    clearTimeout(item.animationTimers.get(animation));
                    item.animationTimers.delete(animation);
                    item.animations = item.animations.filter(entry => entry !== animation);
                    drawer.publish();
                } };
            },
            parentElement: {
                appendChild() {
                    drawer.order = drawer.order.filter(entry => entry !== item);
                    drawer.order.push(item);
                    drawer.publish();
                },
                prependChild() {
                    drawer.order = drawer.order.filter(entry => entry !== item);
                    drawer.order.unshift(item);
                    drawer.publish();
                }
            }
        };
        item.element = shape;
        this.addedShapes.push({ type, positions, config, element: shape });
        this.order.unshift(item);
        this.publish();
        return shape;
    }

    addSquareListener(square, callback) {
        const listener = { square, cb: callback };
        this.customActivityListeners.push(listener);
        return { remove: () => {
            this.customActivityListeners = this.customActivityListeners.filter(item => item !== listener);
        } };
    }

    handleInput(event, refresh = false) {
        if(event.touches && !event.touches[0]) return;
        const rect = this.getDrawingRect();
        this.squareWidth = rect.width / this.boardDimensions.width;
        this.squareHeight = rect.height / this.boardDimensions.height;
        if(refresh && !this.isInputDown) {
            const position = this.getCoordinatesFromInputPosition(event);
            if(position.toString() === this.lastInputPositionStr && position[0] !== null) {
                const square = this.coordinateToFen(position);
                this.customActivityListeners.filter(item => item.square === square).forEach(item => item.cb('enter'));
                return;
            }
        }
        UniversalBoardDrawer.prototype.handleMouseEvent.call(this, event);
    }

    coordinateToFen(coordinates) {
        return UniversalBoardDrawer.prototype.coordinateToFen.call(this, coordinates);
    }

    getCoordinatesFromInputPosition(event) {
        const { left, top, width, height } = this.getDrawingRect();
        const { clientX, clientY } = event.touches ? event.touches[0] : event;
        if(!Number.isFinite(clientX) || !Number.isFinite(clientY) || width <= 0 || height <= 0
            || clientX < left || clientX >= left + width || clientY < top || clientY >= top + height)
            return [null, null];
        return [Math.floor((clientX - left) / this.squareWidth) + 1,
            Math.floor((clientY - top) / this.squareHeight) + 1];
    }

    getDrawingRect() {
        const rect = this.boardElem.getBoundingClientRect();
        const dimensions = [this.boardDimensions.width, this.boardDimensions.height];
        let { left, top, width, height } = rect;
        if(domain === 'chess.com' && window.location.pathname.includes('/variants')) {
            if(dimensions[0] > dimensions[1]) {
                const adjustedHeight = width * dimensions[1] / dimensions[0];
                top += (height - adjustedHeight) / 2;
                height = adjustedHeight;
            }
            else width = width * dimensions[0] / dimensions[1];
        }
        return { left, top, width, height };
    }

    snapshot() {
        const { left, top, width, height } = this.getDrawingRect();
        const dimensions = [this.boardDimensions.width, this.boardDimensions.height];
        const browser = /Firefox\//.test(navigator.userAgent) ? 'firefox' : 'chromium';
        const geometry = {
            screenX: window.screenX, screenY: window.screenY,
            outerWidth: window.outerWidth, outerHeight: window.outerHeight,
            innerWidth: window.innerWidth, innerHeight: window.innerHeight,
            dpr: window.devicePixelRatio, rect: { left, top, width, height }, browser
        };
        if(browser === 'firefox') {
            geometry.mozInnerScreenX = window.mozInnerScreenX;
            geometry.mozInnerScreenY = window.mozInnerScreenY;
        }
        const viewport = window.visualViewport;
        const viewportStable = !viewport || Math.abs(viewport.scale - 1) < 0.001
            && Math.abs(viewport.offsetLeft) < 0.001 && Math.abs(viewport.offsetTop) < 0.001;
        const visible = !this.hidden && !this.terminated && this.boardElem.isConnected && viewportStable
            && !document.hidden && document.hasFocus() && window.top === window
            && width > 0 && height > 0 && left >= 0 && top >= 0
            && left + width <= window.innerWidth && top + height <= window.innerHeight;
        return {
            instanceId: commLinkInstanceID, visible, geometry, orientation: this.orientation,
            dimensions, shapes: this.order.map(({ id, type, positions, config, display, animations, ariaLabel, title, unsupported }) => ({
                id, type, positions, config, display, animations,
                ...(ariaLabel !== null ? { ariaLabel } : {}),
                ...(title !== null ? { title } : {}),
                ...(unsupported !== null ? { unsupported } : {})
            })).sort((a, b) => Number(a.type === 'text') - Number(b.type === 'text'))
        };
    }

    publish(final = false) {
        if(this.terminated && !final) return;
        this.publishPending = true;
        if(final) this.finalPublishPending = true;
        if(this.inFlight) return;
        this.inFlight = true;
        Promise.resolve().then(async () => {
            const isFinal = this.finalPublishPending;
            this.finalPublishPending = this.publishPending = false;
            if(this.terminated && !isFinal) return;
            const snapshot = this.snapshot();
            const serialized = JSON.stringify(snapshot);
            if(serialized === this.lastSnapshot && Date.now() - this.lastSentAt < 1000) return;
            if(await CommLink.commands.screenOverlay(snapshot)) {
                this.lastSnapshot = serialized;
                this.lastSentAt = Date.now();
            }
        }).catch(recordDevTaskError).finally(() => {
            this.inFlight = false;
            if(this.publishPending || this.finalPublishPending) this.publish(this.finalPublishPending);
        });
    }

    terminate() {
        this.hidden = true;
        this.publish(true);
        this.terminated = true;
        clearInterval(this.timer);
        document.removeEventListener('mousemove', this.onMove);
        document.removeEventListener('touchstart', this.onTouchStart);
        document.removeEventListener('mousedown', this.onDown);
        document.removeEventListener('mouseup', this.onUp);
        document.removeEventListener('visibilitychange', this.onVisibility);
        window.removeEventListener('focus', this.onVisibility);
        window.removeEventListener('blur', this.onVisibility);
        this.customActivityListeners = [];
    }
}

function animateTeachingShape(shape, marking, previous = null) {
    if(marking.persistent) return null;
    const now = Date.now();
    const duration = Math.max(0, marking.expiresAt - now);
    const fadeAt = marking.fadeAt ?? now + duration * 0.8;
    const opacityOf = item => item.persistent ? 1 : Math.max(0, Math.min(1,
        (item.expiresAt - now) / Math.max(1, item.expiresAt - (item.fadeAt ?? now))));
    const opacity = Math.min(opacityOf({ ...marking, fadeAt }),
        previous && fadeAt <= now && marking.expiresAt <= previous.expiresAt ? opacityOf(previous) : 1);
    return shape.animate?.([{ opacity }, { opacity, offset: Math.max(0, Math.min(1,
        (fadeAt - now) / Math.max(1, duration))) }, { opacity: 0 }], { duration, fill: 'forwards' });
}

function renderStuffToBoard(markings) {
    if(!BoardDrawer || !Array.isArray(markings) || !markings.length) {
        return;
    }

    const profileID = markings[0]?.profileID;
    const category = markings[0]?.category;

    if(category === 'pena-teaching') {
        const { teachingRevision, positionFen } = markings[0];
        if(!Number.isFinite(teachingRevision) || teachingRevision <= (penaVisualRevisions.get(profileID) || 0)) return;
        penaVisualRevisions.set(profileID, teachingRevision);
        if(!getConfigValue(configKeys.displayMovesOnExternalSite, profileID)
            || positionFen !== gameState?.fen?.full || positionFen?.split(' ')[0] !== getFen(true)) {
            clearVisuals({ profileID, category });
            return;
        }
        markings = markings.filter(marking => marking.shapeType && marking.expiresAt > Date.now());
        const retainTeachingIDs = new Set(markings.map(marking => marking.teachingID).filter(Number.isFinite));
        clearVisuals({ profileID, category, retainTeachingIDs });
        if(!markings.length) return;
    }

    // A rating can cross the CommLink after another move has already reached
    // the DOM. Never draw it (or clear newer feedback) on that newer position.
    if(category === 'feedback' && markings[0]?.feedbackFen
        && markings[0].feedbackFen !== gameState?.fen?.full) return;
    if(category === 'feedback' && markings[0]?.feedbackFen
        && markings[0].feedbackFen.split(' ')[0] !== getFen(true)) return;
    if(category === 'feedback' && Number.isFinite(markings[0]?.feedbackRevision)) {
        const revision = markings[0].feedbackRevision;
        // Settings can produce a replacement/clear on the SAME board. A late
        // packet must not undo a newer toggle or resurrect its old rating.
        if(revision <= (feedbackVisualRevisions.get(profileID) || 0)) return;
        feedbackVisualRevisions.set(profileID, revision);
    }

    // Suggestions computed for an older position can arrive after the board
    // moved on. Drawing them would leave arrows that no board change clears.
    const boardFen = getFen(true);
    if(markings.some(marking => marking?.shapeType && marking.positionFen
        && marking.positionFen.split(' ')[0] !== boardFen)) return;

    let metricMatches = null;
    let metricOrderChanged = false;
    if(category === 'metric' && profileID) {
        const previous = activeVisuals.filter(item => item.marking.profileID === profileID && item.marking.category === category);
        const available = new Map();
        for(const entry of previous) {
            const key = JSON.stringify(entry.marking);
            if(!available.has(key)) available.set(key, []);
            available.get(key).push(entry);
        }
        metricMatches = markings.map(marking => {
            if(!marking?.shapeType || !marking?.shapeSquare || !marking?.shapeConfig) return null;
            return available.get(JSON.stringify(marking))?.shift() || null;
        });
        const removed = [...available.values()].flat();
        if(removed.length) clearVisuals({ profileID, category, shapes: new Set(removed.map(entry => entry.shape)) });
        metricOrderChanged = removed.length > 0 || metricMatches.length !== previous.length
            || metricMatches.some((entry, index) => entry !== previous[index]);
    } else if(category !== 'pena-teaching') clearVisuals({
        profileID,
        category
    });

    const orderedMetrics = [];
    markings.forEach((marking, index) => {
        const {
            shapeType,
            shapeSquare,
            shapeConfig,
            forceHoverOnly,
            bringToFront,
            from
        } = marking || {};

        if(!shapeType || !shapeSquare || !shapeConfig) {
            return;
        }

        const matchingMetric = metricMatches?.[index];
        if(matchingMetric) {
            matchingMetric.marking = marking;
            matchingMetric.boardFen = boardFen;
            orderedMetrics.push(matchingMetric);
            return;
        }

        const existing = category === 'pena-teaching' && Number.isFinite(marking.teachingID)
            && activeVisuals.find(item => item.marking.category === category && item.marking.profileID === profileID
                && item.marking.teachingID === marking.teachingID);
        if(existing) {
            if(marking.teachingPulse > existing.marking.teachingPulse && shapeType !== 'text')
                existing.shape.animate?.([{ strokeOpacity: 0.4 }, { strokeOpacity: 1 }, { strokeOpacity: 0.4 }],
                    { duration: 320 });
            if(marking.expiresAt !== existing.marking.expiresAt || marking.persistent !== existing.marking.persistent
                || marking.fadeAt !== existing.marking.fadeAt) {
                clearTimeout(existing.expiryTimer);
                const previousAnimation = existing.animation;
                existing.animation = animateTeachingShape(existing.shape, marking, existing.marking);
                previousAnimation?.cancel();
                existing.expiryTimer = setTimeout(() => {
                    if(activeVisuals.includes(existing)) clearVisuals({ profileID, category, shapes: new Set([existing.shape]) });
                }, Math.max(0, marking.expiresAt - Date.now()));
            }
            existing.marking = marking;
            return;
        }

        const shape = BoardDrawer.createShape(
            shapeType,
            shapeSquare,
            shapeConfig
        );

        if(!shape) {
            return;
        }
        const animation = category === 'pena-teaching' ? animateTeachingShape(shape, marking) : null;

        if(marking.feedbackDescription) {
            if(BoardDrawer instanceof ScreenBoardDrawer) {
                shape.setDescription(marking.feedbackDescription);
            } else {
                shape.setAttribute('aria-label', marking.feedbackDescription);
                const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
                title.textContent = marking.feedbackDescription;
                shape.appendChild(title);
            }
        }

        let hoverListener = null;

        if(forceHoverOnly && from) {
            hoverListener = BoardDrawer.addSquareListener(
                from,
                type => {
                    if(type === 'enter') {
                        shape.style.display = 'inherit';
                    } else if(type === 'leave') {
                        shape.style.display = 'none';
                    }
                }
            );
        }

        if(bringToFront) {
            shape.parentElement?.appendChild(shape);
        }

        const entry = {
            marking,
            shape,
            animation,
            hoverListener,
            boardFen
        };
        activeVisuals.push(entry);
        if(metricMatches) orderedMetrics.push(entry);
        if(category === 'pena-teaching') entry.expiryTimer = setTimeout(() => {
            if(activeVisuals.includes(entry)) clearVisuals({ profileID, category, shapes: new Set([shape]) });
        }, Math.max(0, marking.expiresAt - Date.now()));
    });

    if(metricOrderChanged) {
        for(const { shape } of orderedMetrics) {
            if(shape.parentElement?.prependChild) shape.parentElement.prependChild();
            else shape.parentElement?.prepend(shape);
        }
        for(const { shape, marking } of orderedMetrics) {
            if(marking.bringToFront) shape.parentElement?.appendChild(shape);
        }
        activeVisuals = activeVisuals.filter(entry =>
            entry.marking.profileID !== profileID || entry.marking.category !== category).concat(orderedMetrics);
    }
    maybeAnnounceMarkingsToPage();
}

function clearVisuals({
    noMetricsRemoval = false,
    profileID = null,
    category = null,
    staleForFen = null,
    retainTeachingIDs = null,
    shapes = null
} = {}) {
    const shouldRemove = (marking, boardFen, shape) => {
        if(staleForFen && boardFen === staleForFen) {
            return false;
        }

        if(profileID && marking?.profileID !== profileID) {
            return false;
        }

        if(category && marking?.category !== category) {
            return false;
        }

        if(noMetricsRemoval && marking?.category === 'metric') {
            return false;
        }
        if(retainTeachingIDs?.has(marking?.teachingID) || shapes && !shapes.has(shape)) return false;

        return true;
    };

    const removalArr = activeVisuals.filter(
        item => shouldRemove(item.marking, item.boardFen, item.shape)
    );

    activeVisuals = activeVisuals.filter(
        item => !shouldRemove(item.marking, item.boardFen, item.shape)
    );

    removalArr.forEach(({ shape, hoverListener, expiryTimer, animation }) => {
        clearTimeout(expiryTimer);
        // Removing first prevents the screen drawer publishing the unfaded base shape.
        shape?.remove();
        animation?.cancel();
        hoverListener?.remove();
    });
    if(BoardDrawer?.addedShapes) {
        const removed = new Set(removalArr.map(item => item.shape));
        BoardDrawer.addedShapes = BoardDrawer.addedShapes.filter(item => !removed.has(item.element));
    }
}

function displayImportantNotification(title, text) {
    if(typeof GM_notification === 'function') {
        GM_notification({ title: title, text: text });
    } else {
        alert(`[${title}]` + '\n\n' + text);
    }
}

function filterInvisibleElems(elementArr, inverse) {
    return Array.from(elementArr || []).filter(elem => {
        // childNodes includes text/comments. Never pass those to DOM style APIs,
        // even in inverse mode; they are not hidden chessboard elements.
        if(elem?.nodeType !== 1 || typeof elem.getBoundingClientRect !== 'function') return false;
        try {
            const style = (elem.ownerDocument?.defaultView || window).getComputedStyle(elem);
            const bounds = elem.getBoundingClientRect();

            const isHidden =
                style.visibility === 'hidden' ||
                style.display === 'none' ||
                style.opacity === '0' ||
                bounds.width == 0 ||
                bounds.height == 0;

            return inverse ? isHidden : !isHidden;
        } catch(error) { return false; }
    });
}

function getElementSize(elem) {
    if(elem?.nodeType !== 1 || typeof elem.getBoundingClientRect !== 'function')
        return { width: 0, height: 0 };
    try {
        const rect = elem.getBoundingClientRect();
        if(rect.width !== 0 && rect.height !== 0)
            return { width: rect.width, height: rect.height };
        const style = (elem.ownerDocument?.defaultView || window).getComputedStyle(elem);
        return { width: parseFloat(style.width) || 0, height: parseFloat(style.height) || 0 };
    } catch(error) { return { width: 0, height: 0 }; }
}

function extractElemTransformData(elem) {
    if(elem?.nodeType !== 1) return [NaN, NaN];
    try {
        const style = (elem.ownerDocument?.defaultView || window).getComputedStyle(elem);
        const matrix = new DOMMatrix(style.transform);
        return [matrix.e, matrix.f];
    } catch(error) { return [NaN, NaN]; }
}

function getElemCoordinatesFromTransform(elem, config) {
    lastBoardSize = getElementSize(chessBoardElem);

    const dimensions = getBoardDimensions();

    // World Chess transforms remain white-relative even when its board is rotated.
    const boardOrientation = config?.onlyFlipY ? 'w' : getBoardOrientation();

    let [x, y] = extractElemTransformData(elem);

    const boardDimensions = lastBoardSize;
    const squareWidth = boardDimensions.width / lastBoardRanks;
    const squareHeight = boardDimensions.height / lastBoardFiles;

    const normalizedX = Math.round(x / squareWidth);
    const normalizedY = Math.round(y / squareHeight);

    return BoardCoordinates.fromDom([normalizedX, normalizedY], dimensions, boardOrientation);
}

function getElemCoordinatesFromLeftBottomPercentages(elem) {
    if(!lastBoardRanks || !lastBoardFiles) getBoardDimensions();

    const boardOrientation = getBoardOrientation();

    const leftPercentage = parseFloat(elem?.style?.left);
    const bottomPercentage = parseFloat(elem?.style?.bottom);

    const x = Math.max(Math.round(leftPercentage / (100 / lastBoardRanks)), 0);
    const y = Math.max(Math.round(bottomPercentage / (100 / lastBoardFiles)), 0);

    const dimensions = [lastBoardRanks, lastBoardFiles];
    const domIndex = BoardCoordinates.toMatrix([x, y], dimensions);

    return BoardCoordinates.fromDom(domIndex, dimensions, boardOrientation);
}

function getElemCoordinatesFromLeftTopPixels(elem) {
    const pieceSize = getElementSize(elem);

    lastPieceSize = pieceSize;

    if(!lastBoardRanks || !lastBoardFiles) getBoardDimensions();

    const leftPixels = parseFloat(elem?.style?.left);
    const topPixels = parseFloat(elem?.style?.top);

    const x = Math.max(Math.round(leftPixels / pieceSize.width), 0);
    const y = Math.max(Math.round(topPixels / pieceSize.height), 0);

    const boardOrientation = getBoardOrientation();

    return BoardCoordinates.fromDom([x, y], [lastBoardRanks, lastBoardFiles], boardOrientation);
}

function updateChesscomVariantPlayerColorsTable() {
    let colors = [];

    document.querySelectorAll('*[data-color]').forEach(pieceElem => {
        const colorCode = Number(pieceElem?.dataset?.color);

        if(!colors?.includes(colorCode)) {
            colors.push(colorCode);
        }
    });

    if(colors?.length > 1) {
        colors = colors.sort((a, b) => a - b);

        chesscomVariantPlayerColorsTable = { [colors[0]]: 'w', [colors[1]]: 'b' };
    }
}

function getBoardDimensionsFromSize() {
    const boardDimensions = getElementSize(chessBoardElem);

    lastBoardSize = boardDimensions;

    const boardWidth = boardDimensions?.width;
    const boardHeight = boardDimensions.height;

    const boardPiece = getPieceElem();

    if(boardPiece) {
        const pieceDimensions = getElementSize(boardPiece);

        lastPieceSize = getElementSize(boardPiece);

        const boardPieceWidth = pieceDimensions?.width;
        const boardPieceHeight = pieceDimensions?.height;

        const boardRanks = Math.floor(boardWidth / boardPieceWidth);
        const boardFiles = Math.floor(boardHeight / boardPieceHeight);

        const ranksInAllowedRange = 0 < boardRanks && boardRanks <= 69;
        const filesInAllowedRange = 0 < boardFiles && boardFiles <= 69;

        if(ranksInAllowedRange && filesInAllowedRange) {
            return [boardRanks, boardFiles];
        }
    }
}

// Logical squares: [file, rank], a1 = [0, 0], independent of orientation.
// Matrices: board[row][column], white's top-left first (FEN order).
// DOM indices: [column, row], the displayed top-left first.
// Dimensions are [width, height]; legacy lastBoardRanks/Files mean width/height.
const BoardCoordinates = Object.freeze({
    invalid(value) {
        recordDevTaskError(new Error('Invalid board coordinates.'));
        // Keep the pair shape for callers that destructure; never use a real square as fallback.
        return [NaN, NaN];
    },

    isIndex(coord, dimensions = [69, 69]) {
        return Array.isArray(coord) && coord.length === 2
            && Array.isArray(dimensions) && dimensions.length === 2
            && [0, 1].every(axis => Number.isInteger(dimensions[axis])
                && dimensions[axis] > 0 && dimensions[axis] <= 69
                && Number.isInteger(coord[axis]) && coord[axis] >= 0 && coord[axis] < dimensions[axis]);
    },

    fromChess(coord) {
        if(typeof coord !== 'string' || !/^(?:[1-9]\d*|:)$/.test(coord.slice(1)))
            return BoardCoordinates.invalid(coord);

        const index = [coord.charCodeAt(0) - 97, coord.slice(1) === ':' ? 9 : Number(coord.slice(1)) - 1];
        return BoardCoordinates.isIndex(index) ? index : BoardCoordinates.invalid(coord);
    },

    toChess(coord) {
        if(!BoardCoordinates.isIndex(coord)) {
            BoardCoordinates.invalid(coord);
            return null;
        }

        return `${String.fromCharCode(97 + coord[0])}${coord[1] + 1}`;
    },

    toMatrix(coord, dimensions = []) {
        if(!BoardCoordinates.isIndex(coord, dimensions)) return BoardCoordinates.invalid(coord);
        return [coord[0], dimensions[1] - 1 - coord[1]];
    },

    fromMatrix(coord, dimensions) {
        return BoardCoordinates.toMatrix(coord, dimensions);
    },

    toDom(coord, dimensions = [], orientation) {
        if(!BoardCoordinates.isIndex(coord, dimensions)) return BoardCoordinates.invalid(coord);
        return orientation === 'w'
            ? BoardCoordinates.toMatrix(coord, dimensions)
            : [dimensions[0] - 1 - coord[0], coord[1]];
    },

    fromDom(coord, dimensions, orientation) {
        // Both orientation transforms are their own inverse.
        return BoardCoordinates.toDom(coord, dimensions, orientation);
    }
});

function chessCoordinatesToIndex(coord) {
    return BoardCoordinates.fromChess(coord);
}

function chessCoordinatesToMatrixIndex(coord) {
    const dimensions = getBoardDimensions();
    return BoardCoordinates.toMatrix(chessCoordinatesToIndex(coord), dimensions);
}

function chessCoordinatesToDomIndex(coord) {
    const dimensions = getBoardDimensions();
    return BoardCoordinates.toDom(chessCoordinatesToIndex(coord), dimensions, getBoardOrientation());
}

function indexToChessCoordinates(coord) {
    const dimensions = getBoardDimensions();
    return BoardCoordinates.toChess(BoardCoordinates.fromMatrix(coord, dimensions));
}

function isPawnPromotion(bestMove) {
    const [fenCoordFrom, fenCoordTo] = bestMove;
    const piece = getBoardPiece(fenCoordFrom);

    if(typeof piece !== 'string' || piece.toLowerCase() !== 'p')
        return false;

    const endingRow = chessCoordinatesToIndex(fenCoordTo)[1] + 1;

    // Check if the pawn reaches the promotion row
    if ((piece === 'P' && endingRow === (lastBoardFiles ?? 8)) || (piece === 'p' && endingRow === 1)) {
        return true;
    }

    return false;
}

function isPawnOnPromotionSquareFen(fenStr) {
    if(!fenStr || typeof fenStr !== 'string') return false;

    const board = fenStr.split(' ')[0].replace(/\[[^\]]*\]$/, '');
    if(!board) return false;

    const ranks = board.split('/');

    return (ranks[0]?.match(/\+?[a-zA-Z]~?/g) || []).includes('P')
        || (ranks[ranks.length - 1]?.match(/\+?[a-zA-Z]~?/g) || []).includes('p');
}

function fenCoordArrToDomCoord(fenCoordArr) {
    // fenCoordArr e.g. ["e6", "e5"]

    const boardClientRect = chessBoardElem?.getBoundingClientRect?.();

    const pieceElem = getPieceElem();
    const pieceDimensions = getElementSize(pieceElem);
    const pieceWidth = pieceDimensions?.width;
    const pieceHeight = pieceDimensions?.height;

    lastPieceSize = pieceDimensions;

    if(!Array.isArray(fenCoordArr) || !Number.isFinite(boardClientRect?.x)
        || !Number.isFinite(boardClientRect?.y) || !Number.isFinite(pieceWidth)
        || !Number.isFinite(pieceHeight) || pieceWidth <= 0 || pieceHeight <= 0) {
        BoardCoordinates.invalid(fenCoordArr);
        return [];
    }

    getBoardDimensions();

    // Array to hold the center coordinates of each square
    const centerCoordinates = fenCoordArr.map(coord => {
        const [x, y] = chessCoordinatesToDomIndex(coord);

        const centerX = boardClientRect.x + (x * pieceWidth) + (pieceWidth / 2);
        const centerY = boardClientRect.y + (y * pieceHeight) + (pieceHeight / 2);

        return [centerX, centerY];
    });

    return centerCoordinates;
}

function coordinatesFromMoves(board, piecePos, moves, isPieceWhite) { // piecePos [x, y], moves [[x, y], ...]
    const result = [];

    for(let i = 0; i < moves.length; i++) {
        const x = piecePos[0] + moves[i][0];
        const y = piecePos[1] + moves[i][1];
        const square = board?.[y]?.[x];

        if(!square) continue;

        if(square === 1) {
            result.push([x, y]);
        } else {
            const squareIsWhite = square === square.toUpperCase();

            if(squareIsWhite !== isPieceWhite)
                result.push([x, y]);
        }
    }

    return result;
}

// Called by addMovesOnDemandListeners()
function getPiecePaths(board, piecePos, pieceFen, isPieceWhite) {
    const [xPos, yPos] = piecePos;

    if(!pieceFen || typeof pieceFen !== 'string') return;

    const pieceType = pieceFen.toUpperCase();

    const isLinearMovingPiece = pieceType === 'R' || pieceType === 'Q';
    const isDiagonalMovingPiece = pieceType === 'B' || pieceType === 'Q';

    const boardHeight = board.length;
    const boardWidth = board[0]?.length || 0;
    const longerBoardSide = Math.max(boardWidth, boardHeight);
    const shorterBoardSide = Math.min(boardWidth, boardHeight);

    function cast(directions, length) {
        const moves = [];

        for(let direction of directions) {
            for(let i = 1; i < length; i++) {
                const x = xPos + direction[0] * i;
                const y = yPos + direction[1] * i;

                const square = board?.[y]?.[x];
                if(!square) break;

                if(square === 1) {
                    moves.push([x, y]);
                } else {
                    const squareIsWhite = square === square.toUpperCase();

                    if(squareIsWhite !== isPieceWhite) {
                        moves.push([x, y]);
                        break;
                    } else
                        break;
                }
            }
        }

        return moves;
    }

    function castDiagonal() {
        return cast(
            [
                [1, -1], [-1, -1], // top right, top left
                [1, 1], [-1, 1]    // bottom right, bottom left
            ],
            shorterBoardSide
        );
    }

    function castStraight() {
        return cast(
            [
                [0, -1], [0, 1], // top, bottom
                [-1, 0], [1, 0]  // left, right
            ],
            longerBoardSide
        );
    }

    if(pieceType === 'P') {
        const direction = isPieceWhite ? [[-1, -1], [1, -1], [0, -1], [0, -2]] : [[-1, 1], [1, 1], [0, 1], [0, 2]];
        return coordinatesFromMoves(board, piecePos, direction, isPieceWhite);
    }

    if(pieceType === 'N') {
        return coordinatesFromMoves(board, piecePos, [
            [-2, -1], [-2, 1], [2, -1], [2, 1],
            [-1, -2], [-1, 2], [1, -2], [1, 2]
        ], isPieceWhite);
    }

    if(pieceType === 'K') {
        return coordinatesFromMoves(board, piecePos, [
            [-1, 0], [-2, 0], [1, 0], [2, 0], [0, -1],
            [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]
        ], isPieceWhite);
    }

    if(pieceType === 'B') return castDiagonal();
    if(pieceType === 'R') return castStraight();
    if(pieceType === 'Q') return [...castDiagonal(), ...castStraight()];

    return [0, 0];
}

function addMovesOnDemandListeners() {
    let lastProcessedSquareFen = null;

    if(!BoardDrawer) return;

    function handle() {
        if(!isMovesOnDemandActive) return;
        if((lastProcessedSquareFen !== modLastEnteredSquare.squareFen) || !modLastEnteredSquare.squareFen) {
            const lastIdx = modLastEnteredSquare.squareIndex;

            if(!modLastEnteredSquare.squareFen && lastIdx) {
                const lastPieceFen = modLastEnteredSquare.pieceFen;

                modLastEnteredSquare.squareFen = indexToChessCoordinates(lastIdx);
                modLastEnteredSquare.pieceFen = lastBoardMatrix?.[lastIdx?.[1]]?.[lastIdx?.[0]];

                if(lastPieceFen === 1) return;
            }

            lastProcessedSquareFen = modLastEnteredSquare.squareFen;

            const pieceFen = modLastEnteredSquare.pieceFen;
            const isPieceWhite = pieceFen >= 'A' && pieceFen <= 'Z';
            const isPlayerPiece = (getPlayerColor() === 'w') === isPieceWhite;

            if(!pieceFen) return;

            const legalMovesArr = getPiecePaths(lastBoardMatrix, modLastEnteredSquare.squareIndex, pieceFen, isPieceWhite)
                ?.map(pathArr => lastProcessedSquareFen + indexToChessCoordinates(pathArr));

            if(legalMovesArr?.length > 0)
                CommLink.commands.calculateSpecificMoves({ 'moves': legalMovesArr, 'isOpponent': !isPlayerPiece });
        }
    }

    // Clear existing listeners
    modListeners.forEach(({ type, handler }) => {
        document.removeEventListener(type, handler);
    }); modListeners.length = 0;

    modDrawerListeners.forEach(x => x?.remove());
    modDrawerListeners.length = 0;

    const mouseDownHandler = () => handle(true);
    const touchStartHandler = () => handle(true);

    [
        ['mousedown', mouseDownHandler],
        ['touchstart', touchStartHandler]
    ].forEach(([type, handler]) => {
        document.addEventListener(type, handler);
        modListeners.push({ type, handler });
    });

    for (let y = 0; y < lastBoardMatrix.length; y++)
        for (let x = 0; x < lastBoardMatrix[y].length; x++) {
                const squareFen = indexToChessCoordinates([x, y]);

                const squareListener = BoardDrawer.addSquareListener(squareFen, type => {
                    if(!isMovesOnDemandActive) return;

                    switch(type) {
                        case 'enter':
                            modLastEnteredSquare.pieceFen = lastBoardMatrix[y][x];
                            modLastEnteredSquare.squareFen = squareFen;
                            modLastEnteredSquare.squareIndex = [x, y];

                            break;
                        case 'leave':
                            if(modLastEnteredSquare.squareFen === squareFen) {
                                modLastEnteredSquare.pieceFen = null;
                                modLastEnteredSquare.squareFen = null;
                                modLastEnteredSquare.squareIndex = null;
                            }
                            break;
                    }
                });

                modDrawerListeners.push(squareListener);
            }
}

function getRandomOwnPieceDomCoord(fenCoord, boardMatrix) {
    let [x, y] = chessCoordinatesToMatrixIndex(fenCoord);

    const pieceAtFenCoord = boardMatrix?.[y]?.[x];

    if(typeof pieceAtFenCoord !== 'string' || !pieceAtFenCoord) {
        return null;
    }

    const isWhitePiece = pieceAtFenCoord === pieceAtFenCoord.toUpperCase();

    const getDistance = (row1, col1, row2, col2) => {
        return Math.abs(row1 - row2) + Math.abs(col1 - col2);
    };

    let candidatePieces = [];

    // Loop through the board matrix to find all close own pieces
    for(let row = 0; row < boardMatrix.length; row++) {
        for(let col = 0; col < boardMatrix[row].length; col++) {
            const currentPiece = boardMatrix[row][col];

            // Skip if no piece is found or if the piece is of the wrong color
            if(typeof currentPiece !== 'string' || !currentPiece || (isWhitePiece && currentPiece === currentPiece.toLowerCase()) || (!isWhitePiece && currentPiece === currentPiece.toUpperCase())) {
                continue;
            }

            const distance = getDistance(y, x, row, col);

            if(distance < 6) {
                candidatePieces.push({ distance, coord: [col, row], piece: currentPiece });
            }
        }
    }

    if(candidatePieces.length > 0) {
        // Choose a random piece from the candidates
        const randomIndex = Math.floor(Math.random() * candidatePieces.length);
        const chosenPiece = candidatePieces[randomIndex];

        return fenCoordArrToDomCoord([indexToChessCoordinates(chosenPiece.coord)])[0];
    }

    return null;
}

function getPieceAmount() {
    return getPieceElem(true)?.length ?? 0;
}

function isBoardDrawerNeeded() {
    return withDynamicSettings(() => {
        const config = GM_getValue(dbValues.AcasConfig);
        const gP = config?.global?.['profiles'];
        const iP = config?.instance?.[commLinkInstanceID]?.['profiles'];
        if(config?.global?.[configKeys.isUserscriptGhost]
            && !config?.global?.[configKeys.ghostScreenOverlay]) return false;

        function check(cfg) {
            if(!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
            for(const profile of Object.values(cfg)) {
                if(!profile || typeof profile !== 'object' || Array.isArray(profile)) continue;
                const externalMoves = profile[configKeys.displayMovesOnExternalSite];
                const renderingNeeded = profile[configKeys.renderOnExternalSite];
                const feedbackNeeded = profile[configKeys.feedbackOnExternalSite];
                const movesOnDemand = profile[configKeys.movesOnDemand];
                const curves = profile.dynamicSettings;
                const mayEnableDynamically = curves && typeof curves === 'object' && !Array.isArray(curves)
                    && [configKeys.displayMovesOnExternalSite, configKeys.renderOnExternalSite,
                        configKeys.feedbackOnExternalSite, configKeys.movesOnDemand].some(key => {
                        const curve = curves[key];
                        return curve && typeof curve === 'object' && !Array.isArray(curve) && curve.enabled;
                    });

                if(externalMoves || renderingNeeded || feedbackNeeded || movesOnDemand || mayEnableDynamically) return true;
            }
            return false;
        }

        return check(gP) || check(iP);
    }, () => false);
}

function squeezeEmptySquares(fenStr) {
    return fenStr.replace(/1+/g, match => match.length);
}

function getFenPieceColor(pieceFenStr) {
    return pieceFenStr == pieceFenStr.toUpperCase() ? 'w' : 'b';
}

function getFenPieceOppositeColor(pieceFenStr) {
    return getFenPieceColor(pieceFenStr) == 'w' ? 'b' : 'w';
}

function convertPieceStrToFen(str) {
    if(!str || str.length !== 2) {
        return null;
    }

    const firstChar = str[0].toLowerCase();
    const secondChar = str[1];

    if(firstChar === 'w') {
        return secondChar.toUpperCase();
    } else if (firstChar === 'b') {
        return secondChar.toLowerCase();
    }

    return null;
}

function getCanvasPixelColor(canvas, [xPercentage, yPercentage], debug) {
    const ctx = canvas.getContext('2d');

    const x = xPercentage * canvas.width;
    const y = yPercentage * canvas.height;

    const imageData = ctx.getImageData(x, y, 1, 1);
    const pixel = imageData.data;
    const brightness = (pixel[0] + pixel[1] + pixel[2]) / 3;

    if(debug) {
        const clonedCanvas = document.createElement('canvas');
                clonedCanvas.width = canvas.width;
                clonedCanvas.height = canvas.height;

        const clonedCtx = clonedCanvas.getContext('2d');
                clonedCtx.drawImage(canvas, 0, 0);

        clonedCtx.fillStyle = 'red';
        clonedCtx.beginPath();
        clonedCtx.arc(x, y, 1, 0, Math.PI * 2);
        clonedCtx.fill();

        const dataURL = clonedCanvas.toDataURL();
    }

    return brightness < 128 ? 'b' : 'w';
}

function canvasHasPixelAt(canvas, [xPercentage, yPercentage], debug) {
    xPercentage = Math.min(Math.max(xPercentage, 0), 100);
    yPercentage = Math.min(Math.max(yPercentage, 0), 100);

    const ctx = canvas.getContext('2d');
    const x = xPercentage * canvas.width;
    const y = yPercentage * canvas.height;

    const imageData = ctx.getImageData(x, y, 1, 1);
    const pixel = imageData.data;

    if(debug) {
        const clonedCanvas = document.createElement('canvas');
                clonedCanvas.width = canvas.width;
                clonedCanvas.height = canvas.height;

        const clonedCtx = clonedCanvas.getContext('2d');
                clonedCtx.drawImage(canvas, 0, 0);

        clonedCtx.fillStyle = 'red';
        clonedCtx.beginPath();
        clonedCtx.arc(x, y, 1, 0, Math.PI * 2);
        clonedCtx.fill();

        const dataURL = clonedCanvas.toDataURL();
    }

    return pixel[3] !== 0;
}

function getSiteData(dataType, obj) {
    const pathname = window.location.pathname;

    let dataObj = { pathname };

    if(obj && typeof obj === 'object') {
        dataObj = { ...dataObj, ...obj };
    }

    const dataHandlerFunction = supportedSites[domain]?.[dataType];

    if(typeof dataHandlerFunction !== 'function') {
        return null;
    }

    // Sites replace DOM fragments during navigation/animation. An adapter may
    // temporarily have nothing to read; let the next poll retry instead.
    try { return dataHandlerFunction(dataObj); }
    catch(error) { return null; }
}

function addSupportedChessSite(domains, typeHandlerObj) {
    const domainList = Array.isArray(domains) ? domains : [domains];

    domainList.forEach(domain => {
        supportedSites[domain] = typeHandlerObj;
    });
}

function getBoardElem() {
    const boardElem = getSiteData('boardElem');

    return boardElem || null;
}

function getPieceElem(getAll) {
    const boardElem = getBoardElem();

    const boardQuerySelector = (getAll ? query => {
        const elems = boardElem?.querySelectorAll(query);

        return elems?.length ? [...elems] : null;
    } : boardElem?.querySelector?.bind(boardElem));

    if(typeof boardQuerySelector !== 'function')
        return null;

    const pieceElem = getSiteData('pieceElem', { boardQuerySelector, getAll });

    return pieceElem || null;
}

function getSquareElems(element) {
    const squareElems = getSiteData('squareElems', { element });

    return squareElems || null;
}

function getChessVariant() {
    const chessVariant = getSiteData('chessVariant');

    return chessVariant || null;
}

function getBoardOrientation() {
    const boardOrientation = getSiteData('boardOrientation');

    return boardOrientation || null;
}

// The player's side and the board's visual orientation are independent.
function getPlayerColor() {
    const playerColor = getSiteData('playerColor');

    return playerColor === 'w' || playerColor === 'b'
        ? playerColor
        : getBoardOrientation();
}

function getPieceElemFen(pieceElem) {
    const pieceFen = getSiteData('pieceElemFen', { pieceElem });

    return pieceFen || null;
}

// this function gets called a lot, needs to be optimized
function getPieceElemCoords(pieceElem) {
    const pieceCoords = getSiteData('pieceElemCoords', { pieceElem });

    return pieceCoords || null;
}

function getBoardDimensions() {
    const boardDimensionArr = getSiteData('boardDimensions');

    if(Array.isArray(boardDimensionArr) && boardDimensionArr.length === 2
        && boardDimensionArr.every(value => Number.isInteger(value) && value > 0 && value <= 69)) {
        lastBoardRanks = boardDimensionArr[0];
        lastBoardFiles = boardDimensionArr[1];

        return boardDimensionArr;
    } else {
        lastBoardRanks = 8;
        lastBoardFiles = 8;

        return [8, 8];
    }
}

function isMutationNewMove(mutationArr) {
    return getSiteData('isMutationNewMove', { mutationArr }) || false;
}

function getBoardMatrix() {
    const [boardRanks, boardFiles] = getBoardDimensions();

    const board = Array.from({ length: boardFiles }, () => Array(boardRanks).fill(1));
    const pieceElems = getPieceElem(true);
    const isValidPieceElemsArray = Array.isArray(pieceElems) || pieceElems instanceof NodeList;

    if(isValidPieceElemsArray) {
        pieceElems.forEach(pieceElem => {
            try {
                const pieceFenCode = getPieceElemFen(pieceElem);
                const pieceCoordsArr = getPieceElemCoords(pieceElem);

                if(typeof pieceFenCode !== 'string' || !pieceFenCode) return;

                if(!Array.isArray(pieceCoordsArr)) return;
                const [xIdx, yIdx] = pieceCoordsArr;
                if(!Number.isInteger(xIdx) || !Number.isInteger(yIdx)
                    || xIdx < 0 || xIdx >= boardRanks || yIdx < 0 || yIdx >= boardFiles) return;

                const [column, row] = BoardCoordinates.toMatrix(pieceCoordsArr, [boardRanks, boardFiles]);
                board[row][column] = pieceFenCode;
            } catch(e) {
                recordDevTaskError(e);
            }
        });
    }

    lastBoardMatrix = board;

    return board;
}

function getBoardPiece(fenCoord, boardMatrix) {
    const [column, row] = chessCoordinatesToMatrixIndex(fenCoord);

    const matrix = boardMatrix ?? getBoardMatrix();

    return matrix?.[row]?.[column];
}

function getBasicFen(boardMatrix) {
    const matrix = boardMatrix ?? getBoardMatrix();

    return squeezeEmptySquares(matrix.map(x => x.join('')).join('/')) + (getSiteData('pocket') || '');
}

function getChessgroundPocket() {
    // Lichess and ChessgroundX expose counts and actual colors explicitly. Do not
    // infer reserves from captures or visual top/bottom (the board can be flipped).
    const root = getBoardElem()?.closest('.round__app, .analyse__board, #main-wrap, main');
    const pieces = root?.querySelectorAll('.pocket piece[data-role][data-color][data-nb]');
    if(!pieces?.length) return null;
    const counts = new Map();
    for(const piece of pieces) {
        const role = piece.dataset.role;
        const letter = pieceNameToFen[role] || role?.replace(/-piece$/, '');
        const color = piece.dataset.color;
        const count = /^\d+$/.test(piece.dataset.nb) ? Number(piece.dataset.nb) : NaN;
        if(!/^[a-z]$/.test(letter) || !['white', 'black'].includes(color)
            || !Number.isInteger(count) || count < 0 || count > 128) return null;
        const fenPiece = color === 'white' ? letter.toUpperCase() : letter;
        counts.set(fenPiece, count);
    }
    return '[' + [...counts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([piece, count]) => piece.repeat(count)).join('') + ']';
}

function getChessgroundPieceFen(pieceElem) {
    if(pieceElem?.nodeType !== 1) return null;
    const role = [...pieceElem.classList].find(name => /^[a-z]{1,2}-piece$/.test(name));
    if(!role) return null;
    const name = role.replace(/-piece$/, '');
    const orientation = getBoardOrientation();
    const isWhite = pieceElem.classList.contains('white') ? true
        : pieceElem.classList.contains('black') ? false
        : pieceElem.classList.contains('ally') ? orientation === 'w' : orientation !== 'w';
    // ChessgroundX represents Shogi promotions as pp-piece, pb-piece, etc.
    const letter = isWhite ? name.slice(-1).toUpperCase() : name.slice(-1);
    return name.length === 2 && name[0] === 'p' ? `+${letter}`
        : letter + (pieceElem.classList.contains('promoted') ? '~' : '');
}

function getFen(onlyBasic, turn, basicFenToUse, state = gameState) {
    const basicFen = typeof basicFenToUse === 'string'
        ? basicFenToUse
        : getBasicFen(getBoardMatrix());

    if(onlyBasic) return basicFen;

    const rawTurn = turn || getSiteData('turn') || state?.turn;
    const sideToMove = rawTurn === 'w' || rawTurn === 'b' ? rawTurn : 'w'; // not the player's color
    const castlingRights = typeof state?.castlingRights === 'string' && state.castlingRights
        ? state.castlingRights : '-';
    const rawEp = typeof state?.enPassantTarget === 'string' ? state.enPassantTarget : '-';
    const isStandard8x8 = (lastBoardRanks || 8) === 8 && (lastBoardFiles || 8) === 8;
    const epTarget = rawEp === '-' ? '-'
        : isStandard8x8
            ? (/^[a-h][36]$/.test(rawEp) && ((sideToMove === 'w' && rawEp[1] === '6') || (sideToMove === 'b' && rawEp[1] === '3'))
                ? rawEp : '-')
            : (/^[a-z]\d+$/.test(rawEp) ? rawEp : '-');
    const rawHalfmove = Number(state?.halfmoveClock);
    const rawFullmove = Number(state?.fullmoveNumber);
    const halfmove = Number.isFinite(rawHalfmove) ? Math.max(0, Math.floor(rawHalfmove)) : 0;
    const fullmove = Number.isFinite(rawFullmove) ? Math.max(1, Math.floor(rawFullmove)) : 1;

    // FEN structure: [fen] [player color] [castling rights] [en passant targets] [halfmove clock] [fullmove clock]
    return `${basicFen} ${sideToMove} ${castlingRights} ${epTarget} ${halfmove} ${fullmove}`;
}

function resetStoredMatchVariables() {
    chesscomVariantPlayerColorsTable = null;
    gameStateHistory.set(); // reset

    gameState = getGameStateObjTemplate();
    forceUpdateGameState();
}

const boardChangeParser = new BoardChangeParser({
    getBoardChangesObjTemplate,
    getFenPieceColor
});

function getBoardChanges(lastBasicFen, newBasicFen, turn, context) {
    return boardChangeParser.getBoardChanges(lastBasicFen, newBasicFen, turn, context);
}

// Which castling rights can still exist, judged from piece placement alone
function inferCastlingRightsFromFen(fen) {
    try {
        const ranks = String(fen).trim().split(/\s+/)[0].replace(/\[[^\]]*\]$/, '').split('/');
        if(ranks.length !== 8) return '-';

        const expand = rank => rank.replace(/[1-8]/g, d => '1'.repeat(d));
        const rank8 = expand(ranks[0]); // black back rank
        const rank1 = expand(ranks[7]); // white back rank

        if(rank8.length !== 8 || rank1.length !== 8) return '-';

        let rights = '';
        if(rank1[4] === 'K') {
            if(rank1[7] === 'R') rights += 'K';
            if(rank1[0] === 'R') rights += 'Q';
        }
        if(rank8[4] === 'k') {
            if(rank8[7] === 'r') rights += 'k';
            if(rank8[0] === 'r') rights += 'q';
        }

        return rights || '-';
    } catch(e) {
        return '-';
    }
}

function seedLostCastlingRights(basicFen) {
    const possible = inferCastlingRightsFromFen(basicFen);

    for(const right of ['K', 'Q', 'k', 'q']) {
        if(!possible.includes(right) && !gameState.lostCastlingRights.includes(right)) {
            gameState.lostCastlingRights.push(right);
        }
    }
}

function markRejectedFen(fen, skipDuplicate = true) {
    if(skipDuplicate) lastRejectedFen = fen;
    rejectedFenStreak.add(fen);

    if(rejectedFenStreak.size >= MAX_CONSECUTIVE_REJECTED_FENS) {
        rejectedFenStreak.clear();
        restartInstanceWithCurrentFen();
    }
}

function clearRejectedFenStreak() {
    lastRejectedFen = '';
    rejectedFenStreak.clear();
    unresolvedPosition = null;
}

// This is called by observeNewMoves()
// Note: gameStateHistory.get()[0].fen.full / gameStateHistory.get()[0].fen.basic is the last FEN, from the previous board position.
async function determineBoardPositionValidity() {
    const observedBoardElem = chessBoardElem;
    if(!observedBoardElem?.isConnected || getBoardElem() !== observedBoardElem) return;
    const pieceAmount = getPieceAmount(); // this depends on the current DOM, not from FEN.

    // A new board just appeared and is still loading, most likely a new match!
    if(pieceAmount === 0) {
        gameStateHistory.set(); // reset
        clearRejectedFenStreak();

        return; // The existing 250ms poll retries; do not spawn recursive retry chains.
    }

    // A flip changes coordinate mapping, even when the actual position is unchanged.
    await checkBoardOrientationChange();
    if(chessBoardElem !== observedBoardElem || !observedBoardElem.isConnected || getBoardElem() !== observedBoardElem) return;

    const premoveState = determineBoardPositionValidity._premoveState
        ??= { active: false, awaitingClockSync: false, mismatchSince: 0 };
    // Chess.com visually relocates .piece nodes to queued premove squares while red premove highlights are active.
    if(getSiteData('hasPendingPremove')) {
        premoveState.active = true;
        premoveState.awaitingClockSync = false;
        premoveState.mismatchSince = 0;
        return;
    }
    if(premoveState.active) {
        premoveState.active = false;
        premoveState.awaitingClockSync = true;
        premoveState.mismatchSince = 0;
    }

    // Defer mid-animation or dragged Chessground frames until pieces snap to exact squares.
    if(getSiteData('hasBoardTransition')) return;

    const history = gameStateHistory.get();
    const currentBasicFen = getFen(true);
    const curVariant = getSiteData('chessVariant');
    const isStandardKingVariant = curVariant === 'chess' || curVariant === 'chess960'
        || (domain === 'chess.com' && !curVariant);
    const previousPlacement = typeof lastAllowedFen === 'string' && lastAllowedFen
        ? lastAllowedFen.split('[')[0] : '';
    const previousHadBothKings = previousPlacement.match(/K/g)?.length === 1
        && previousPlacement.match(/k/g)?.length === 1;
    const missingKingState = determineBoardPositionValidity._missingKingState ??= { fen: '', since: 0 };
    let missingKingFirstSeen = 0;
    if(lastBoardRanks === 8 && lastBoardFiles === 8 && (isStandardKingVariant || (!curVariant && previousHadBothKings))) {
        const placement = typeof currentBasicFen === 'string' ? currentBasicFen.split('[')[0] : '';
        const hasBothKings = placement.match(/K/g)?.length === 1 && placement.match(/k/g)?.length === 1;
        if(!hasBothKings) {
            if(isStandardKingVariant) return;
            const settleMs = typeof UNRESOLVED_POSITION_SETTLE_MS === 'number' ? UNRESOLVED_POSITION_SETTLE_MS : 500;
            if(missingKingState.fen !== currentBasicFen) {
                missingKingState.fen = currentBasicFen;
                missingKingState.since = Date.now();
            }
            if(Date.now() - missingKingState.since < settleMs) return;
            missingKingFirstSeen = missingKingState.since;
        } else {
            missingKingState.fen = '';
            missingKingState.since = 0;
        }
    } else {
        missingKingState.fen = '';
        missingKingState.since = 0;
    }
    // Rejected or still-settling positions return before processBoardPosition,
    // so drop any markings drawn for a different position right away.
    clearVisuals({ noMetricsRemoval: true, staleForFen: currentBasicFen });
    if(unresolvedPosition?.fen !== currentBasicFen)
        unresolvedPosition = { fen: currentBasicFen, since: missingKingFirstSeen || Date.now() };
    const lastTurn = history[0]?.turn;
    let recoveryTurn = null;

    const observedPly = getSiteData('ply');
    const observedTurn = getSiteData('turn');
    const reconciled = removeTakeback(history, { basicFen: currentBasicFen, ply: observedPly, turn: observedTurn });
    if(reconciled !== history) {
        Object.assign(gameState, reconciled[0]);
        gameState.lostCastlingRights = ['K', 'Q', 'k', 'q']
            .filter(right => !reconciled[0].castlingRights?.includes(right));
        gameStateHistory.set(reconciled);
        lastAllowedFen = currentBasicFen;
        clearRejectedFenStreak();
        await processBoardPosition();
        return;
    }

    // Promotion positions are not valid to process or store.
    if(isPawnOnPromotionSquareFen(currentBasicFen)) {
        markRejectedFen(currentBasicFen);
        return;
    }

    // Do not continue if FEN did not change!
    if(currentBasicFen === lastAllowedFen) {
        if(rejectedFenStreak.size) clearRejectedFenStreak();
        if(premoveState.awaitingClockSync && ['w', 'b'].includes(observedTurn) && history[0]?.turn) {
            if(observedTurn === history[0].turn) {
                premoveState.awaitingClockSync = false;
                premoveState.mismatchSince = 0;
            } else if(!premoveState.mismatchSince) {
                premoveState.mismatchSince = Date.now();
            } else if(Date.now() - premoveState.mismatchSince >= 150) {
                premoveState.awaitingClockSync = false;
                premoveState.mismatchSince = 0;
                const corrected = {
                    ...history[0],
                    turn: observedTurn,
                    fen: { basic: currentBasicFen, full: getFen(false, observedTurn, currentBasicFen, history[0]) }
                };
                Object.assign(gameState, corrected);
                gameStateHistory.set([corrected, ...history.slice(1)]);
                await processBoardPosition();
            }
        }
        return;
    }
    premoveState.mismatchSince = 0;
    if(lastRejectedFen === currentBasicFen) return;

    const boardChanges = getBoardChanges(lastAllowedFen, currentBasicFen, lastTurn, {
        castlingRights: history[0]?.castlingRights,
        enPassantTarget: history[0]?.movedPiece ? history[0].enPassantTarget : undefined,
        lastMoveSquares: getSiteData('lastMoveSquares'),
        conservative: domain === 'lichess.org',
        variant: getSiteData('chessVariant'),
        currentTurn: getSiteData('turn')
    });

    if(boardChanges.pieceAmountChange === -1 && boardChanges.changedSquaresAmount === 1) {
        markRejectedFen(currentBasicFen);
        return;
    }

    // A two-ply endpoint can exceed four changed squares, especially after castling.
    if(!boardChanges.missedFen) {
        const verified = getBoardChanges(lastAllowedFen, currentBasicFen, lastTurn, {
            conservative: true, variant: getSiteData('chessVariant'),
            enPassantTarget: history[0]?.movedPiece ? history[0].enPassantTarget : undefined
        });
        const knownGapTurn = boardChanges.changedSquaresAmount > 4 && ['w', 'b'].includes(observedTurn);
        const startingPosition = defaultPosBasicFens.includes(currentBasicFen)
            || (boardChanges.changedSquaresAmount > 6 && boardChanges.pieceAmountChange > 0);
        if(verified.recovery?.status === 'unresolved' && !knownGapTurn && !startingPosition) {
            const preservesMaterial = boardChanges.changedSquaresAmount > 4
                && boardChanges.pieceAmountChange === 0
                && boardChanges.removed.every(({ piece }) =>
                    boardChanges.removed.filter(change => change.piece === piece).length
                        === boardChanges.added.filter(change => change.piece === piece).length);
            if(!preservesMaterial && Date.now() - unresolvedPosition.since < UNRESOLVED_POSITION_SETTLE_MS) {
                // Do not let a burst of partial frames force an immediate rebase.
                rejectedFenStreak.add(currentBasicFen);
                return;
            }
            const additions = { w: 0, b: 0 };
            for(const change of boardChanges.added) additions[getFenPieceColor(change.piece)]++;
            recoveryTurn = ['w', 'b'].includes(observedTurn) ? observedTurn
                : additions.w > additions.b ? 'b'
                : additions.b > additions.w ? 'w' : lastTurn || 'w';
            boardChanges.recovery = { ...verified.recovery, turnGuessed: !['w', 'b'].includes(observedTurn) };
        }
        if(verified.recovery?.status === 'unresolved' && knownGapTurn && !startingPosition)
            boardChanges.recovery = verified.recovery;
    }

    // Board and reserve counts can settle in separate DOM updates. A reserve-only
    // correction replaces the current snapshot, not another ply/history entry.
    if(!boardChanges.changedSquaresAmount && history.length && currentBasicFen.includes('[')) {
        const turn = getSiteData('turn') || lastTurn;
        const updated = { ...history[0], turn, boardChanges,
            fen: { basic: currentBasicFen, full: getFen(false, turn, currentBasicFen, history[0]) } };
        Object.assign(gameState, updated);
        gameStateHistory.set([updated, ...history.slice(1)]);
        lastAllowedFen = currentBasicFen;
        clearRejectedFenStreak();
        await processBoardPosition();
        return;
    }

    /* Possible "pieceAmountChange" value explanations,
        (change < -1) -> multiple pieces have disappeared (atomic chess variant or a faulty newFen?)
        (change = -1) -> piece has been eaten
        (change = 0)  -> piece moved
        (change = 1)  -> piece has spawned
        (change > 1)  -> multiple pieces have spawned (possibly a new game?)
    */

    // When moves are done very quickly, two moves can happen at once on the DOM.
    // If that happens, we generate the missing move and its fen ourselves.
    if(boardChanges.missedFen) {
        const missedFen = boardChanges.missedFen;
        const turnAfterMissedMove = lastTurn === 'w' ? 'b' : 'w';

        const missedChanges = getBoardChanges(lastAllowedFen, missedFen);
        updateGameState(missedFen, missedChanges, true, turnAfterMissedMove);

        const actualChanges = getBoardChanges(missedFen, currentBasicFen);
        updateGameState(currentBasicFen, actualChanges, true);

        await processBoardPosition();
    } else {
        updateGameState(currentBasicFen, boardChanges, false, recoveryTurn);

        await processBoardPosition();
    }

    // IMPORTANT: lastAllowedFen must remain the previous FEN while processing
    // so that we get this path (lastAllowedFen → missedFen → currentBasicFen)
    // (Keep this declaration at the bottom of this function, will ya'?)
    if(chessBoardElem !== observedBoardElem || !observedBoardElem.isConnected || getBoardElem() !== observedBoardElem) return;
    lastAllowedFen = currentBasicFen;
    clearRejectedFenStreak();
}

async function restartInstanceWithCurrentFen(event) {
    try {
        clearRejectedFenStreak();
        resetStoredMatchVariables();
        lastAllowedFen = gameState.fen.basic || getFen(true);
        setBoardState({ fen: gameState.fen.full, ...(gameState.turn && { turn: gameState.turn }) });
        await CommLink.commands.forceInstanceRestart(event?.type ? { input: true } : null);
    } catch(error) {
        recordDevTaskError(error);
    }
}

function forceUpdateGameState() {
    const currentBasicFen = getFen(true);
    if(gameStateHistory.get()[0]?.fen?.basic === currentBasicFen) return;
    if(!gameStateHistory.get().length) {
        const startFen = defaultPosBasicFens[0];
        const firstMove = getBoardChanges(startFen, currentBasicFen, 'w', {
            conservative: true, variant: getSiteData('chessVariant')
        });
        // The first move may finish before a new board or match is initialized.
        if(firstMove.recovery?.status === 'single') {
            updateGameState(startFen, getBoardChanges(startFen, startFen), true, 'w');
            updateGameState(currentBasicFen, firstMove, true, 'b');
            return;
        }
    }
    const boardChanges = getBoardChanges(currentBasicFen, currentBasicFen);

    updateGameState(currentBasicFen, boardChanges);
}

function removeTakeback(history, observation) {
    return boardChangeParser.reconcileHistory(history, observation).history;
}

function updateGameState(basicFenToProcess, boardChanges, forceFen, forcedTurn) {
    const stateHistory = gameStateHistory.get();
    const previousBasicFen = stateHistory[0]?.fen?.basic;
    const isTurnForced = typeof forcedTurn === 'string';

    const previousState = stateHistory[0];
    const positionChanged = previousBasicFen !== basicFenToProcess;
    const observedAt = positionChanged ? Date.now() : previousState?.observedAt ?? Date.now();
    const isTakeback = positionChanged && boardChanges?.movedPieceColor !== previousState?.turn
        && stateHistory.some(state => state.fen?.basic === basicFenToProcess);

    const movedPieceColor = boardChanges?.movedPieceColor;
    const historyGap = ['ambiguous', 'unresolved'].includes(boardChanges.recovery?.status);
    const turn = forcedTurn || (historyGap && getSiteData('turn')) || (movedPieceColor === 'w' ? 'b' : movedPieceColor === 'b' ? 'w' :
        getSiteData('turn') || stateHistory[0]?.turn || 'w');

    const isStandardChessBoard =
        lastBoardRanks === 8 &&
        lastBoardFiles === 8;

    const movedPiece =
        boardChanges?.movedPiece;

    const isCapture =
        boardChanges.pieceAmountChange === -1;

    const isPawnMove =
        movedPiece?.toLowerCase() === 'p';

    const isCastling =
        isStandardChessBoard &&
        boardChanges?.changedSquaresAmount === 4 &&
        movedPiece?.toLowerCase() === 'k' &&
        boardChanges.movedPieces.some(piece =>
            piece.toLowerCase() === 'r'
        );

    const castlingSide =
        isCastling
            ? movedPiece === 'K'
                ? 'white'
                : 'black'
            : null;

    const isDoublePawnPush =
        isPawnMove &&
        boardChanges.from &&
        boardChanges.to &&
        Math.abs(
            Number(boardChanges.from[1]) -
            Number(boardChanges.to[1])
        ) === 2;

    const enPassantTarget =
        isDoublePawnPush
            ? `${boardChanges.from[0]}${
                (
                    Number(boardChanges.from[1]) +
                    Number(boardChanges.to[1])
                ) / 2
            }`
            : '-';

    const isWhiteKingMove =
        movedPiece === 'K';

    const isBlackKingMove =
        movedPiece === 'k';

    const isWhiteKingsideRookMove =
        movedPiece === 'R' &&
        boardChanges.from === 'h1';

    const isWhiteQueensideRookMove =
        movedPiece === 'R' &&
        boardChanges.from === 'a1';

    const isBlackKingsideRookMove =
        movedPiece === 'r' &&
        boardChanges.from === 'h8';

    const isBlackQueensideRookMove =
        movedPiece === 'r' &&
        boardChanges.from === 'a8';

    const isWhiteKingsideRookCapture =
        boardChanges.capturedPiece === 'R' &&
        boardChanges.capturedSquare === 'h1';

    const isWhiteQueensideRookCapture =
        boardChanges.capturedPiece === 'R' &&
        boardChanges.capturedSquare === 'a1';

    const isBlackKingsideRookCapture =
        boardChanges.capturedPiece === 'r' &&
        boardChanges.capturedSquare === 'h8';

    const isBlackQueensideRookCapture =
        boardChanges.capturedPiece === 'r' &&
        boardChanges.capturedSquare === 'a8';

    const halfmoveClock =
        isCapture || isPawnMove
            ? 0
            : gameState.halfmoveClock + 1;

    const plyCount =
        gameState.plyCount + 1;

    const fullmoveNumber =
        Math.floor((plyCount / 2) + 1);

    const loseCastlingRights = (...rights) => {
        for(const right of rights) {
            if(!gameState.lostCastlingRights.includes(right)) {
                gameState.lostCastlingRights.push(right);
            }
        }
    };

    // Missing moves can include castling, king moves or rook captures.
    if(!stateHistory.length || historyGap) seedLostCastlingRights(basicFenToProcess);
    
    if(isWhiteKingMove) loseCastlingRights('K', 'Q');
    if(isBlackKingMove) loseCastlingRights('k', 'q');

    if(isWhiteKingsideRookMove || isWhiteKingsideRookCapture) loseCastlingRights('K');
    if(isWhiteQueensideRookMove || isWhiteQueensideRookCapture) loseCastlingRights('Q');
    if(isBlackKingsideRookMove || isBlackKingsideRookCapture) loseCastlingRights('k');
    if(isBlackQueensideRookMove || isBlackQueensideRookCapture) loseCastlingRights('q');

    const castlingRights =
        isStandardChessBoard
            ? ['K', 'Q', 'k', 'q']
                .filter(right => !gameState.lostCastlingRights.includes(right))
                .join('') || '-'
            : '-';

    // Only time a reply if the beginning of the opponent's turn was observed.
    // Refreshes preserve the timestamp; takebacks and skipped positions are not samples.
    const turnStartedByMove = positionChanged
        ? Boolean(!historyGap && !forceFen && movedPieceColor && (!previousState || previousState.turn === movedPieceColor)
            && !isTakeback && !boardChanges.missedFen && boardChanges.changedSquaresAmount <= 4)
        : previousState?.turnStartedByMove ?? false;
    const completeOpponentTurn = positionChanged && !historyGap && !forceFen && !isTakeback && previousState?.turnStartedByMove
        && previousState.turn === movedPieceColor && movedPieceColor !== getPlayerColor()
        && ['w', 'b'].includes(movedPieceColor) && !boardChanges.missedFen
        && boardChanges.changedSquaresAmount <= 4;
    const moveTime = observedAt - previousState?.observedAt;
    const opponentMoveTime = isTakeback ? null : completeOpponentTurn && moveTime > 0
        ? moveTime : previousState?.opponentMoveTime ?? null;

    const stateObj = {
        observedPly: forceFen && previousState && isTurnForced ? undefined : getSiteData('ply'),
        historyIncomplete: Boolean(previousState?.historyIncomplete || historyGap),
        observedAt,
        turnStartedByMove,
        opponentMoveTime,
        turn,
        movedPiece,
        enPassantTarget,
        castlingRights,
        isCapture,
        isPawnMove,
        isCastling,
        castlingSide,
        halfmoveClock,
        plyCount,
        fullmoveNumber,
        boardChanges,
        'pieceAmountChange': boardChanges.pieceAmountChange
    };

    const currentFullFen = getFen(
        false,
        turn,
        basicFenToProcess,
        stateObj
    );

    const currentBasicFen = currentFullFen?.split(' ', 1)?.[0];

    stateObj.fen = {
        'full': currentFullFen,
        'basic': currentBasicFen
    };

    const tempStateHistory = [
        structuredClone(stateObj),
        ...stateHistory
    ];

    const filteredStateHistory = removeTakeback(tempStateHistory);
    const currentStateObj = filteredStateHistory?.[0];

    Object.assign(gameState, currentStateObj);
    gameStateHistory.set(filteredStateHistory);
}

async function processBoardPosition() {
    const observedBoardElem = chessBoardElem;
    if(!observedBoardElem?.isConnected || getBoardElem() !== observedBoardElem) return;
    clearVisuals({ noMetricsRemoval: true });

    const stateHistory = gameStateHistory.get();
    const latestState = stateHistory[0];
    const squareChangeAmount = latestState?.boardChanges?.changedSquaresAmount || 0;

    updateUserscriptDynamicContext({ gameStart: 0, opponentMoveTime: latestState?.opponentMoveTime ?? null }, gameState?.fen?.full);

    await checkBoardOrientationChange();
    if(chessBoardElem !== observedBoardElem || !observedBoardElem.isConnected || getBoardElem() !== observedBoardElem) return;

    lastMoveRequestTime = Date.now();
    modLastEnteredSquare.squareFen = null;

    if(BoardDrawer)
        BoardDrawer.setBoardDimensions(getBoardDimensions());

    if(!modListeners.length)
        addMovesOnDemandListeners();

    const knownHistoryGap = ['ambiguous', 'unresolved'].includes(latestState?.boardChanges?.recovery?.status)
        && latestState.boardChanges.pieceAmountChange <= 0;
    const observedPly = latestState?.observedPly, previousObservedPly = stateHistory[1]?.observedPly;
    const verifiedForwardObservation = Number.isSafeInteger(observedPly) && observedPly >= 0 &&
        Number.isSafeInteger(previousObservedPly) && previousObservedPly >= 0 && observedPly > previousObservedPly;
    const knownContinuation = ['single', 'unique-within-two-plies'].includes(latestState?.boardChanges?.recovery?.status);
    const isNewMatch = !verifiedForwardObservation && ((squareChangeAmount > 6 && !knownHistoryGap) ||
        (!knownContinuation && defaultPosBasicFens.includes(gameState.fen.basic.replace(/\[[^\]]*\]$/, '')) &&
            squareChangeAmount > 1));

    if(isNewMatch) {
        resetStoredMatchVariables();
        updateUserscriptDynamicContext({ evaluation: null, opponentMoveTime: null, materialBalance: null, gameStart: 1 });

        matchFirstSuggestionGiven = false;
    }

    // Publish the same state after any reset; never derive the turn from orientation.
    setBoardState({ fen: gameState.fen.full, ...(gameState.turn && { turn: gameState.turn }) });
    if(isNewMatch) await CommLink.commands.newMatchStarted(getBoardState());

    await CommLink.commands.updateBoardFen(getBoardState());
}

// This also updates the turn instanceVariable that the GUI uses to determine the turn!
function observeNewMoves() {
    if(boardObserver?.disconnect) boardObserver.disconnect();
    if(dumbBoardObservingInterval) clearInterval(dumbBoardObservingInterval);

    let checking = false;
    let positionPending = false;
    const observedBoardElem = chessBoardElem;
    const checkPosition = () => runUserscriptTask(async () => {
        if(chessBoardElem !== observedBoardElem || !observedBoardElem.isConnected) return;
        positionPending = true;
        if(checking) return;
        checking = true;
        try {
            do {
                positionPending = false;
                await determineBoardPositionValidity();
            } while(positionPending && chessBoardElem === observedBoardElem && observedBoardElem.isConnected);
        }
        finally { checking = false; }
    });

    // A board can settle on its real orientation shortly after it was first read, without any move happening.
    const checkOrientation = () => runUserscriptTask(async () => {
        if(checking || !lastBoardOrientation || getBoardOrientation() === lastBoardOrientation) return;
        checking = true;
        try {
            await checkBoardOrientationChange();
            await CommLink.commands.updateBoardFen(getBoardState());
        } finally {
            checking = false;
            if(positionPending) checkPosition();
        }
    });

    dumbBoardObservingInterval = setInterval(() => {
        if(isUserMouseDown) return;

        checkPosition();
        checkOrientation();
    }, 250);

    boardObserver = new MutationObserver(mutationArr => {
        try {
            lastMutationObservationDate = Date.now();

            // Do not continue if mutation was not detected as a possible new move! (Different for each chess site)
            // We later compare FENs to detect if it was actually a new valid move!
            if(!isMutationNewMove(mutationArr)) return;

            checkPosition();
        } catch(e) {
            recordDevTaskError(e);
        }
    });

    boardObserver.observe(chessBoardElem, { childList: true, subtree: true, attributes: true });
}

async function checkBoardOrientationChange(forceUpdate = false) {
    const boardOrientation = getBoardOrientation();
    const playerColor = getPlayerColor();

    // Identity can become available after the board, without an orientation change.
    if(boardState.playerColor !== playerColor)
        setBoardState({ playerColor });

    const boardOrientationChanged = lastBoardOrientation !== boardOrientation;
    const boardOrientationDiffers = BoardDrawer && BoardDrawer?.orientation !== boardOrientation;

    if(forceUpdate || boardOrientationChanged || boardOrientationDiffers) {
        lastBoardOrientation = boardOrientation;

        setBoardState({ boardOrientation });

        if(BoardDrawer) BoardDrawer.setOrientation(boardOrientation);

        await CommLink.commands.updateBoardOrientation(boardOrientation);
    }

    return boardOrientationChanged;
}

/*ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING*\
\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\
////////////////////////////////////////////////////////////////////
/!ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING!/

┏┓┳┏┳┓┏┓  ┏┓┏┓┳┓┏┓┳┏┓
┗┓┃ ┃ ┣   ┃ ┃┃┃┃┣ ┃┃┓
┗┛┻ ┻ ┗┛  ┗┛┗┛┛┗┻ ┻┗┛
=====================
Code below this point handles chess site specific things. (e.g. which element is the board or the pieces)
*/

addSupportedChessSite('chess.com', {
    'boardElem': obj => {
        const pathname = obj.pathname;

        if(pathname?.includes('/variants')) {
            return document.querySelector('.TheBoard-layers');
        }

        return document.querySelector('#board-layout-chessboard > .board');
    },

    'pieceElem': obj => {
        const pathname = obj.pathname;
        const getAll = obj.getAll;

        if(pathname?.includes('/variants')) {
            const filteredPieceElems = filterInvisibleElems(
                document.querySelectorAll('.TheBoard-layers *[data-piece]')
            )
                .filter(elem => {
                    if(elem?.dataset?.piece?.toLowerCase() === 'x') return false;

                    return !elem.closest('[class*="captured-pieces"]');
                });

            return getAll ? filteredPieceElems : filteredPieceElems[0];
        }

        return obj.boardQuerySelector('.piece');
    },

    'squareElems': obj => {
        const pathname = obj.pathname;
        const element = obj.element;

        if(pathname?.includes('/variants')) {
            return [...element.querySelectorAll('.square')];
        }
    },

    'chessVariant': obj => {
        const pathname = obj.pathname;

        if(pathname?.includes('/variants')) {
            const variant = pathname.match(/variants\/([^\/]*)/)?.[1]
                .replaceAll('-chess', '')
                .replaceAll('-', '');

            const replacementTable = {
                'doubles-bughouse': 'bughouse',
                'paradigm-chess30': 'paradigm'
            };

            return replacementTable[variant] || variant;
        }
    },

    'boardOrientation': obj => {
        const pathname = obj.pathname;

        if(pathname?.includes('/variants')) {
            const playerNumberStr = document.querySelector('.playerbox-bottom [data-player]')?.dataset?.player;

            if(!playerNumberStr)
                return 'w';

            return playerNumberStr === '0' ? 'w' : 'b';
        }

        const boardElem = getBoardElem();

        return boardElem?.classList.contains('flipped') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pathname = obj.pathname;
        const pieceElem = obj.pieceElem;

        let pieceColor = null;
        let pieceName = null;

        if(pathname?.includes('/variants')) {
            if(!chesscomVariantPlayerColorsTable) {
                updateChesscomVariantPlayerColorsTable();
            }

            const pieceFenStr = pieceElem?.dataset?.piece;

            pieceColor = chesscomVariantPlayerColorsTable?.[pieceElem?.dataset?.color];
            pieceName = pieceElem?.dataset?.piece;

            if(pieceName?.length > 1) {
                pieceName = pieceName[0];
            }
        } else {
            const pieceStr = [...pieceElem.classList].find(x => x.match(/^(b|w)[prnbqk]{1}$/));

            [pieceColor, pieceName] = pieceStr.split('');
        }

        return pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
    },

    'pieceElemCoords': obj => {
        const pathname = obj.pathname;
        const pieceElem = obj.pieceElem;

        if(pathname?.includes('/variants')) {
            const coords = getElemCoordinatesFromTransform(pieceElem);

            return coords;
        }

        return pieceElem.classList.toString()
            ?.match(/square-(\d)(\d)/)
            ?.slice(1)
            ?.map(x => Number(x) - 1);
    },

    'boardDimensions': obj => {
        const pathname = obj.pathname;

        if(pathname?.includes('/variants')) {
            const squaresContainerElem = document.querySelector('.TheBoard-squares');

            let ranks = 0;
            let files = 0;

            if(!squaresContainerElem) return null;
            [...squaresContainerElem.children].forEach(x => {
                const visibleChildElems = filterInvisibleElems(x.children);

                if(visibleChildElems?.length > 0) {
                    ranks = ranks + 1;

                    if(visibleChildElems.length > files) {
                        files = visibleChildElems.length;
                    }
                }
            });

            return ranks > 0 && files > 0 ? [ranks, files] : null;
        } else {
            return [8, 8];
        }
    },

    'lastMoveSquares': obj => {
        if(obj.pathname?.includes('/variants')) return null;
        const boardElem = getBoardElem();
        if(!boardElem) return null;
        const isRedHighlight = bg => {
            if(!bg) return false;
            const norm = bg.replace(/\s+/g, '').toLowerCase();
            return norm.includes('244,42,50') || norm.includes('235,97,80') || norm.includes('213,45,45');
        };
        const squares = [...boardElem.querySelectorAll('.highlight')]
            .filter(el => !isRedHighlight(el.style?.backgroundColor))
            .map(el => el.className?.toString().match(/square-(\d)(\d)/))
            .filter(Boolean)
            .map(m => `${String.fromCharCode(96 + Number(m[1]))}${m[2]}`);
        const unique = [...new Set(squares)];
        return unique.length === 2 ? unique : null;
    },

    'turn': obj => {
        if(obj.pathname?.includes('/variants')) return null;
        const whiteActive = document.querySelector('.clock-white.clock-player-turn, [class*="clock-white"][class*="clock-player-turn"]');
        const blackActive = document.querySelector('.clock-black.clock-player-turn, [class*="clock-black"][class*="clock-player-turn"]');
        if(whiteActive && !blackActive) return 'w';
        if(blackActive && !whiteActive) return 'b';
        return null;
    },

    'hasPendingPremove': obj => {
        if(obj.pathname?.includes('/variants')) return false;
        const boardElem = getBoardElem();
        if(!boardElem) return false;
        return [...boardElem.querySelectorAll('.highlight')].some(el => {
            const bg = el.style?.backgroundColor?.replace(/\s+/g, '').toLowerCase() || '';
            return bg.includes('244,42,50');
        });
    },

    'isMutationNewMove': obj => {
        const pathname = obj.pathname;
        const mutationArr = obj.mutationArr;

        // Process variant boards...
        if(pathname?.includes('/variants')) {
            if(isUserMouseDown) return false;
            return true; // allow everything
        }

        // Trigger immediately on any piece change or highlight clear, even if a premove highlight clears in the same batch.
        const hasPieceOrHighlightClear = mutationArr.some(m => {
            if(m?.target?.classList?.contains('piece')) return true;
            for(const list of [m?.addedNodes, m?.removedNodes]) {
                if(!list) continue;
                for(const node of list) {
                    if(node?.nodeType === 1 && (node.classList?.contains('piece') || node.querySelector?.('.piece')))
                        return true;
                }
            }
            if(m?.removedNodes) {
                for(const node of m.removedNodes) {
                    if(node?.nodeType === 1 && node.classList?.contains('highlight')) return true;
                }
            }
            return false;
        });
        if(hasPieceOrHighlightClear) return true;

        if(mutationArr.length === 1)
            return false;

        const isPremove = mutationArr.filter(m => m?.target?.classList?.contains('highlight'))
            .map(x => x?.target?.style?.['background-color'])
            .find(x => x === 'rgb(244, 42, 50)') ? true : false;

        const isNewMove = mutationArr.length >= 3 && !isPremove;

        return isNewMove;
    }
});

addSupportedChessSite('lichess.org', {
    'ply': obj => {
        const round = getBoardElem()?.closest('.round__app');
        if(!round) return null;

        const activeMoves = round.querySelectorAll('.a1t');
        const moveNumber = element => {
            const text = element?.textContent?.trim() || '';
            if(!/^[1-9]\d*\.?$/.test(text)) return null;
            const number = Number(text.replace(/\.$/, ''));
            return Number.isSafeInteger(number * 2) ? number : null;
        };
        if(activeMoves.length === 1) {
            const previous = activeMoves[0].previousElementSibling;
            const whiteNumber = moveNumber(previous);
            if(whiteNumber !== null) return whiteNumber * 2 - 1;
            const blackNumber = moveNumber(previous?.previousElementSibling);
            if(blackNumber !== null) return blackNumber * 2;
        }
        if(activeMoves.length) return null;

        // Fallback when Lichess rotates the active-move class or is at the start position:
        // replay controls carry exact data-ply values [JumpFirst, JumpPrev (ply-1), JumpNext (ply+1), JumpLast].
        const buttons = [...round.querySelectorAll('button.repeatable[data-ply]')];
        if(buttons.length === 4 && buttons.every(button => button.parentElement === buttons[0].parentElement)) {
            // Lichess shows this start-of-game message only while game.turns is zero.
            if(buttons.every(button => button.disabled && button.getAttribute('data-ply') === '-') &&
                buttons[0].parentElement?.parentElement?.querySelector(':scope > .message')) return 0;
            if(!buttons[1].disabled) {
                const prev = buttons[1].getAttribute('data-ply');
                if(!/^\d+$/.test(prev || '')) return null;
                const ply = Number(prev) + 1;
                if(!buttons[2].disabled) {
                    const next = buttons[2].getAttribute('data-ply');
                    if(!/^[1-9]\d*$/.test(next || '') || Number(next) - 1 !== ply) return null;
                }
                return Number.isSafeInteger(ply) ? ply : null;
            }
            if(buttons[0].disabled && buttons[1].disabled && !buttons[2].disabled) {
                const next = buttons[2].getAttribute('data-ply');
                if(/^[1-9]\d*$/.test(next || '')) {
                    const ply = Number(next) - 1;
                    if(Number.isSafeInteger(ply)) return ply;
                }
            }
        }

        const analysisHref = round.querySelector('a.fbt.analysis[href*="#"]')?.getAttribute('href');
        const hashPly = analysisHref?.match(/#(\d+)$/)?.[1];
        if(hashPly !== undefined) {
            const ply = Number(hashPly);
            if(Number.isSafeInteger(ply)) return ply;
        }
        return null;
    },
    'lastMoveSquares': obj => {
        const squares = [...(getBoardElem()?.querySelectorAll('square.last-move') || [])]
            .filter(el => el?.style?.visibility !== 'hidden')
            .map(element => getChessgroundCoordsFromPiece(element))
            .map(coords => BoardCoordinates.isIndex(coords, [8, 8]) ? BoardCoordinates.toChess(coords) : null);
        return squares.length === 2 && squares.every(Boolean) && squares[0] !== squares[1] ? squares : null;
    },
    'pocket': getChessgroundPocket,
    'boardElem': obj => {
        return document.querySelector('.main-board cg-board')
            || document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        const board = getBoardElem();
        if(!board) return obj.getAll ? [] : null;
        const pieces = [...board.querySelectorAll('piece:not(.ghost):not(.fading)')]
            .filter(el => el?.style?.visibility !== 'hidden');
        return obj.getAll ? pieces : pieces[0] || null;
    },

    'hasBoardTransition': obj => {
        const board = getBoardElem();
        if(!board) return false;
        const pieces = [...board.querySelectorAll('piece:not(.ghost):not(.fading)')]
            .filter(el => el?.style?.visibility !== 'hidden');
        if(!pieces.length) return false;
        if(pieces.some(el => el?.classList?.contains('anim') || el?.classList?.contains('dragging'))) return true;
        if(typeof getChessgroundCoordsFromPiece !== 'function') return false;
        let rectWidth = 0;
        let rectHeight = 0;
        try {
            const rect = board.getBoundingClientRect?.();
            rectWidth = rect?.width || 0;
            rectHeight = rect?.height || 0;
        } catch(error) {}
        const width = Number.isFinite(rectWidth) && rectWidth > 0 ? rectWidth : board.clientWidth;
        const height = Number.isFinite(rectHeight) && rectHeight > 0 ? rectHeight : board.clientHeight;
        if(!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
        return pieces.some(el => !getChessgroundCoordsFromPiece(el));
    },

    'chessVariant': obj => {
        const round = getBoardElem()?.closest('.round__app');
        const variantClass = round?.classList ? [...round.classList].find(c => c.startsWith('variant-')) : null;
        if(variantClass) {
            const key = variantClass.slice(8).toLowerCase();
            const map = {
                'standard': 'chess',
                'fromposition': 'chess',
                'chess960': 'chess960',
                'kingofthehill': 'kingofthehill',
                'threecheck': '3check',
                'antichess': 'antichess',
                'atomic': 'atomic',
                'horde': 'horde',
                'racingkings': 'racingkings',
                'crazyhouse': 'crazyhouse'
            };
            if(map[key]) return map[key];
        }

        const variantLinkElem = document.querySelector('.variant-link');

        if(variantLinkElem) {
            let variant = variantLinkElem?.innerText?.toLowerCase()?.replaceAll(' ', '-');

            const replacementTable = {
                'correspondence': 'chess',
                'koth': 'kingofthehill',
                'three-check': '3check'
            };

            return replacementTable[variant] || variant;
        }
    },

    'boardOrientation': obj => {
        const boardWrap = getBoardElem()?.closest('.cg-wrap');

        // Chessground sets these even when coordinates are hidden or inside squares.
        if(boardWrap?.classList.contains('orientation-black')) return 'b';
        if(boardWrap?.classList.contains('orientation-white')) return 'w';

        // Keep the legacy fallback on this board, not an unrelated preview board.
        const filesElem = boardWrap?.querySelector('coords.files');

        return filesElem?.classList?.contains('black') ? 'b' : 'w';
    },

    'playerColor': obj => {
        const round = getBoardElem()?.closest('main.round');
        const userId = document.body?.dataset?.user?.toLowerCase();
        if(!round || !userId) return null;

        // The sidebar labels each player by actual color, independent of flips.
        for(const player of round.querySelectorAll('.game__meta__players .player')) {
            const href = player.querySelector('a[href]')?.getAttribute('href');
            const playerId = href?.match(/^\/@\/([^/?#]+)/)?.[1]?.toLowerCase();
            if(playerId !== userId) continue;
            if(player.classList.contains('white')) return 'w';
            if(player.classList.contains('black')) return 'b';
        }
        return null;
    },

    'turn': obj => {
        const round = getBoardElem()?.closest('.round__app');
        if(!round) return null;

        const ply = getSiteData('ply');
        if(Number.isSafeInteger(ply)) return ply % 2 ? 'b' : 'w';

        // Live games also expose the active side on the clock, including reloads.
        const clocks = round.querySelectorAll('.rclock.running');
        if(clocks.length !== 1) return null;
        if(clocks[0].classList.contains('rclock-white')) return 'w';
        if(clocks[0].classList.contains('rclock-black')) return 'b';
        return null;
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;
        if(!pieceElem?.classList) return null;

        const pieceColor = pieceElem.classList.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem.classList].find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            const letter = pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
            const isCrazyhouse = getSiteData('chessVariant') === 'crazyhouse'
                || (typeof getChessgroundPocket === 'function' && Boolean(getChessgroundPocket()));
            return letter + (pieceElem.classList.contains('promoted') && isCrazyhouse ? '~' : '');
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;
        if(!Array.isArray(mutationArr)) return false;

        const isActivePiece = node => node?.tagName === 'PIECE'
            && !node.classList?.contains('ghost')
            && !node.classList?.contains('fading')
            && !node.classList?.contains('dragging');
        const isLastMoveSquare = node => node?.tagName === 'SQUARE'
            && Boolean(node.classList?.contains('last-move'));

        const hasBoardMutation = mutationArr.some(m => {
            const t = m?.target;
            if(isActivePiece(t) || isLastMoveSquare(t)) return true;
            for(const list of [m?.addedNodes, m?.removedNodes]) {
                if(!list) continue;
                for(const node of list) {
                    if(node?.nodeType === 1 && (isActivePiece(node) || isLastMoveSquare(node)))
                        return true;
                }
            }
            return false;
        });

        return hasBoardMutation || mutationArr.length >= 3;
    }
});

addSupportedChessSite('playstrategy.org', {
    'pocket': getChessgroundPocket,
    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece[class*="-piece"]:not(.ghost)');
    },

    'chessVariant': obj => {
        const variantLinkElem = document.querySelector('.variant-link');

        if(variantLinkElem) {
            let variant = variantLinkElem?.innerText
                ?.toLowerCase()
                ?.replaceAll(' ', '-');

            const replacementTable = {
                'correspondence': 'chess',
                'koth': 'kingofthehill',
                'three-check': '3check',
                'five-check': '5check',
                'no-castling': 'nocastle'
            };

            return replacementTable[variant] || variant;
        }
    },

    'boardOrientation': obj => {
        const cgWrapElem = document.querySelector('.cg-wrap');

        return cgWrapElem?.classList.contains('orientation-p1') ? 'w' : 'b';
    },

    'pieceElemFen': obj => {
        return getChessgroundPieceFen(obj.pieceElem);
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return getBoardDimensionsFromSize();
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 4
            || mutationArr.find(m => m.type === 'childList') ? true : false
            || mutationArr.find(m => m?.target?.classList?.contains('last-move')) ? true : false;

        return isNewMove;
    }
});

addSupportedChessSite('pychess.org', {
    'pocket': getChessgroundPocket,
    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece[class*="-piece"]:not(.ghost)');
    },

    'chessVariant': obj => {
        const variantLinkElem = document.querySelector('#main-wrap .tc .user-link');

        if(variantLinkElem) {
            let variant = variantLinkElem?.innerText
                ?.toLowerCase()
                ?.replaceAll(' ', '')
                ?.replaceAll('-', '');

            const replacementTable = {
                'correspondence': 'chess',
                'koth': 'kingofthehill',
                'nocastling': 'nocastle',
                'gorogoro+': 'gorogoro',
                'oukchaktrang': 'cambodian'
            };

            return replacementTable[variant] || variant;
        }
    },

    'boardOrientation': obj => {
        const cgWrapElem = document.querySelector('.cg-wrap');

        return cgWrapElem?.classList.contains('orientation-black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        return getChessgroundPieceFen(obj.pieceElem);
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return getBoardDimensionsFromSize();
    },


    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 4
            || mutationArr.find(m => m.type === 'childList') ? true : false
            || mutationArr.find(m => m?.target?.classList?.contains('last-move')) ? true : false;

        return isNewMove;
    }
});

addSupportedChessSite('chess.org', {
    'boardElem': obj => {
        return document.querySelector('.cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece:not(.ghost)');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const cgOrientation = getChessgroundOrientation();
        if(cgOrientation) return cgOrientation;

        const filesElem = document.querySelector('coords.files');

        return filesElem?.classList?.contains('black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem?.classList]?.find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            return pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getElemCoordinatesFromTransform(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        if(isUserMouseDown) {
            return false;
        }

        const isNewMove = true; // laggy but this is a non-popular site

        return isNewMove;
    }
});

addSupportedChessSite('chess.coolmathgames.com', {
    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece:not(.ghost)');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const boardElem = getBoardElem();

        return document.querySelector('.ranks.black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem?.classList]?.find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            return pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        if(isUserMouseDown) {
            return false;
        }

        const isNewMove = true; // laggy but this is a non-popular site

        // NOTE! IF YOU'RE TRYING TO FIX DISAPPEARING MOVES, IT IS CAUSED BY THE BOARD CHANGING
        // AND THE USERSCRIPT TRIGGERING A WHOLE NEW MATCH STARTING. THIS IS A NON-POPULAR SITE
        // SO FIX HAS NOT BEEN MADE...

        return isNewMove;
    }
});

addSupportedChessSite('papergames.io', {
    'boardElem': obj => {
        return document.querySelector('.cm-chessboard');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('*[data-piece][data-square]');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const boardElem = getBoardElem();

        if(boardElem) {
            const firstRankText = [...boardElem.querySelector('.coordinates').childNodes]?.[0].textContent;

            return firstRankText == 'h' ? 'b' : 'w';
        }
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        return convertPieceStrToFen(pieceElem?.dataset?.piece);
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        const key = pieceElem?.dataset?.square;

        if(key) {
            return chessCoordinatesToIndex(key);
        }
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 12;

        return isNewMove;
    }
});

addSupportedChessSite('immortal.game', {
    'boardElem': obj => {
        return document.querySelector('div.pawn.relative, div.knight.relative, div.bishop.relative, div.rook.relative, div.queen.relative, div.king.relative')?.parentElement?.parentElement;
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('div.pawn.relative, div.knight.relative, div.bishop.relative, div.rook.relative, div.queen.relative, div.king.relative');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const coordA = [...document.querySelectorAll('svg text[x]')]
            .find(elem => elem?.textContent == 'a');

        const coordAX = Number(coordA?.getAttribute('x')) || 10;

        return coordAX < 15 ? 'w' : 'b';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem?.classList]?.find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            return pieceColor === 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getElemCoordinatesFromTransform(pieceElem?.parentElement);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        if(isUserMouseDown) {
            return false;
        }

        const isNewMove = mutationArr.length >= 5;

        return isNewMove;
    }
});

addSupportedChessSite('worldchess.com', {
    'boardElem': obj => {
        return document.querySelector('*[data-component="GameBoard"] cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('cg-piece:not(*[style*="visibility: hidden;"])');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const titlesElem = document.querySelector('cg-titles');

        return titlesElem?.classList?.contains('rotated') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.className?.[0];
        const elemPieceName = pieceElem?.className?.[1];

        if(pieceColor && elemPieceName) {
            const pieceName = elemPieceName; // pieceNameToFen[elemPieceName]

            return pieceColor === 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getElemCoordinatesFromTransform(pieceElem, { 'onlyFlipY': true });
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        if(isUserMouseDown) {
            return false;
        }

        const isNewMove = mutationArr.find(m => m?.attributeName === 'style') ? true : false;

        return isNewMove;
    }
});

addSupportedChessSite('chess.net', {
    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece:not(.ghost)');
    },

    'chessVariant': obj => {
        const variantLinkElem = document.querySelector('.variant-link');

        if(variantLinkElem) {
            let variant = variantLinkElem?.innerText?.toLowerCase()?.replaceAll(' ', '-');

            const replacementTable = {
                'correspondence': 'chess',
                'koth': 'kingofthehill',
                'three-check': '3check'
            };

            return replacementTable[variant] || variant;
        }
    },

    'boardOrientation': obj => {
        const cgOrientation = getChessgroundOrientation();
        if(cgOrientation) return cgOrientation;

        const filesElem = document.querySelector('coords.files');

        return filesElem?.classList?.contains('black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem?.classList]?.find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            return pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 3;

        return isNewMove;
    }
});

addSupportedChessSite('freechess.club', {
    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece:not(.ghost)');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        const cgOrientation = getChessgroundOrientation();
        if(cgOrientation) return cgOrientation;

        const filesElem = document.querySelector('coords.files');

        return filesElem?.classList?.contains('black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';
        const elemPieceName = [...pieceElem?.classList]?.find(className => Object.keys(pieceNameToFen).includes(className));

        if(pieceColor && elemPieceName) {
            const pieceName = pieceNameToFen[elemPieceName];

            return pieceColor == 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 3;

        return isNewMove;
    }
});

addSupportedChessSite('play.chessclub.com', {
    'boardElem': obj => {
        return document.querySelector('[data-boardid]');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('[data-piece]');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        return document.querySelector('[data-square]')?.dataset?.square === 'a8'
            ? 'w' : 'b';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;
        const [pieceColor, pieceName] = (pieceElem?.dataset?.piece || 'wp');

        if(pieceColor && pieceName) {
            return pieceColor === 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        const parentParent = pieceElem?.parentElement?.parentElement;

        if(parentParent) {
            return chessCoordinatesToIndex(parentParent?.dataset?.square);
        }
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.find(mutation => mutation?.type === 'childList')
            ? true : false;

        return isNewMove;
    }
});

addSupportedChessSite('gameknot.com', {
    'boardElem': obj => {
        return document.querySelector('#chess-board-acboard');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('*[class*="chess-board-piece"] > img[src*="chess56."][style*="visible"]');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        return document.querySelector('#chess-board-my-side-color .player_white') ? 'w' : 'b';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const left = Number(pieceElem.style.left.replace('px', ''));
        const top = Number(pieceElem.style.top.replace('px', ''));

        const pieceColor = left >= 0 ? 'w' : 'b';
        const pieceName = 'kqrnbp'[(top * -1) / 60];

        return pieceColor === 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getElemCoordinatesFromLeftTopPixels(pieceElem.parentElement);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.find(m => m.type === 'childList') ? true : false
            || mutationArr.find(m => m?.target?.classList?.contains('last-move')) ? true : false;

        return isNewMove;
    }
});

addSupportedChessSite('app.edchess.io', {
    'boardElem': obj => {
        return document.querySelector('*[data-boardid="chessboard"]');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('*[data-piece]');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        return document.querySelector('*[data-square]')?.dataset?.square == 'h1' ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;
        const [pieceColor, pieceName] = pieceElem?.dataset?.piece?.split('');

        return pieceColor === 'w' ? pieceName.toUpperCase() : pieceName.toLowerCase();
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return chessCoordinatesToIndex(pieceElem?.parentElement?.parentElement?.dataset?.square);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;

        const isNewMove = mutationArr.length >= 2;

        return isNewMove;
    }
});

addSupportedChessSite([
    backendConfig?.hosts?.prod || 'acaschess.com',
    backendConfig?.hosts?.dev || 'localhost'
], {
    'turn': obj => {
        const turn = getBoardElem()?.closest('.cg-wrap')?.dataset.turn;
        return turn === 'w' || turn === 'b' ? turn : null;
    },

    'boardElem': obj => {
        return document.querySelector('cg-board');
    },

    'pieceElem': obj => {
        return obj.boardQuerySelector('piece:not(.ghost)');
    },

    'chessVariant': obj => {
        return 'chess';
    },

    'boardOrientation': obj => {
        // Chessground sets this class even when coordinates are hidden.
        const cgWrapElem = document.querySelector('cg-board')?.closest('.cg-wrap');
        if(cgWrapElem?.classList.contains('orientation-black')) return 'b';
        if(cgWrapElem?.classList.contains('orientation-white')) return 'w';

        const filesElem = document.querySelector('coords.side');

        return filesElem?.classList?.contains('black') ? 'b' : 'w';
    },

    'pieceElemFen': obj => {
        const pieceElem = obj.pieceElem;

        const pieceColor = pieceElem?.classList?.contains('white') ? 'w' : 'b';

        const elemPieceName = [...(pieceElem?.classList ?? [])]
          .map(cls => cls.replace('-piece', ''))
          .find(cls => Object.values(pieceNameToFen).includes(cls));

        if(pieceColor && elemPieceName) {
            return pieceColor == 'w' ? elemPieceName.toUpperCase() : elemPieceName.toLowerCase();
        }
    },

    'pieceElemCoords': obj => {
        const pieceElem = obj.pieceElem;

        return getChessgroundCoordsFromPiece(pieceElem);
    },

    'boardDimensions': obj => {
        return [8, 8];
    },

    'isMutationNewMove': obj => {
        const mutationArr = obj.mutationArr;
        const isNewMove = mutationArr.length >= 2;

        return isNewMove;
    }
});

/*ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING*\
\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\
////////////////////////////////////////////////////////////////////
/!ZONE CHANGE - DO NOT PROCEED IF YOU DON'T KNOW WHAT YOU'RE DOING!/

┳┓┏┓┏┓┏┳┓  ┏┓┏┓┏┓┳┳┏┓┳┓┏┓┏┓
┣┫┃┃┃┃ ┃   ┗┓┣ ┃┃┃┃┣ ┃┃┃ ┣
┻┛┗┛┗┛ ┻   ┗┛┗┛┗┻┗┛┗┛┛┗┗┛┗┛
===========================
Code below this point is related to initialization. (e.g. wait for chess board and create the instance)
*/

async function isAcasBackendReady() {
    const res = await CommLink.commands.ping();

    return res ? true : false;
}

function refreshSettings() {
    // This work is synchronous; do not create an unobserved rejected promise
    // when invoked by a timer or a board-context update.
    return withDynamicSettings(() => {
        const config = GM_getValue(dbValues.AcasConfig);
        const globalProfiles = config?.global?.profiles;
        const instanceProfiles = config?.instance?.[commLinkInstanceID]?.profiles;
        const names = new Set([
            ...Object.keys(globalProfiles && typeof globalProfiles === 'object' && !Array.isArray(globalProfiles) ? globalProfiles : {}),
            ...Object.keys(instanceProfiles && typeof instanceProfiles === 'object' && !Array.isArray(instanceProfiles) ? instanceProfiles : {})
        ]);
        isMovesOnDemandActive = [...names].some(profileName =>
            getGmConfigValue(configKeys.movesOnDemand, commLinkInstanceID, profileName) === true);
        return true;
    }, () => false);
}

async function start(boardElem = chessBoardElem) {
    if(!boardElem?.isConnected || boardElem !== chessBoardElem) return false;
    const pathname = window.location.pathname;
    const boardOrientation = getBoardOrientation();

    // Seed identity, coordinate mapping and turn before the backend reads them.
    lastBoardOrientation = boardOrientation;
    if(!gameStateHistory.get().length) {
        forceUpdateGameState();
        lastAllowedFen = gameState.fen.basic;
        clearRejectedFenStreak();
    }
    const initialFen = gameState.fen.full || getFen();
    setBoardState({ boardOrientation, playerColor: getPlayerColor(), fen: initialFen, turn: initialFen.split(' ')[1] });

    const created = await CommLink.commands.createInstance(commLinkInstanceID);
    if(!created || !boardElem.isConnected || boardElem !== chessBoardElem) return false;

    clearVisuals();
    BoardDrawer?.terminate();
    BoardDrawer = null;
    if(isBoardDrawerNeeded()) {
        const globalConfig = GM_getValue(dbValues.AcasConfig)?.global;
        const screenOverlay = globalConfig?.[configKeys.isUserscriptGhost] && globalConfig?.[configKeys.ghostScreenOverlay];
        BoardDrawer = screenOverlay ? new ScreenBoardDrawer(chessBoardElem, getBoardDimensions(), boardOrientation)
            : new UniversalBoardDrawer(chessBoardElem, {
            'window': window,
            'boardDimensions': getBoardDimensions(),
            'playerColor': getBoardOrientation(),
            'zIndex': Math.floor(Math.random() * 90) + 10,
            'prepend': true,
            'debugMode': debugModeActivated,
            'onError': recordDevTaskError,
            'adjustSizeByDimensions': domain === 'chess.com' && pathname?.includes('/variants'),
            'adjustSizeConfig': {
                'noLeftAdjustment': true
            },
            'ignoreBodyRectLeft': domain === 'app.edchess.io'
            });

        const waitForBoardMatrix = setInterval(() => {
            if(lastBoardMatrix) {
                clearInterval(waitForBoardMatrix);

                runUserscriptTask(addMovesOnDemandListeners);
            }
        }, 50);
    }

    await checkBoardOrientationChange(true);
    if(!boardElem.isConnected || boardElem !== chessBoardElem) return false;

    refreshSettings();
    observeNewMoves();

    keepAliveLoop?.stop();
    keepAliveLoop = CommLink.setIntervalAsync(async () => {
        if(!boardElem.isConnected || boardElem !== chessBoardElem) return;

        try {
            refreshSettings();
            await CommLink.commands.createInstance(commLinkInstanceID);
        } catch(error) { }
    }, 1000);

    createInputListener(
        'concealAssistance',
        await getGmConfigValue('concealAssistanceTriggerCode'),
        toggleConcealAssistance
    );

    createInputListener(
        'instanceRestart',
        await getGmConfigValue('instanceRestartTriggerCode'),
        restartInstanceWithCurrentFen
    );

    return true;
}

function applyAssistanceConcealment(isConcealed = false) {
    const BoardDrawerSvg = BoardDrawer?.boardContainerElem;
    if(!BoardDrawerSvg) return;

    if(isConcealed) BoardDrawerSvg.style.display = 'none';
    else BoardDrawerSvg.style.display = 'block';
}

function toggleConcealAssistance() {
    return CommLink.commands.toggleConcealAssistance();
}

function startWhenBackendReady() {
    const startedAt = Date.now();
    const boardElem = chessBoardElem;
    const BACKEND_WAIT_MS = 5000; // Slow devices need time to detect an already open GUI.

    backendReadyLoop?.stop();
    const interval = backendReadyLoop = CommLink.setIntervalAsync(async () => {
        try {
            if(await isAcasBackendReady()) {
                if(backendReadyLoop !== interval || !boardElem?.isConnected || boardElem !== chessBoardElem) return;

                if(await start(boardElem)) interval.stop();
            } else if(!backendTabOpenedOnceAlready && Date.now() - startedAt >= BACKEND_WAIT_MS) {
                backendTabOpenedOnceAlready = true;

                const config = GM_getValue(dbValues.AcasConfig);
                const isGhost = config?.global?.[configKeys.isUserscriptGhost];

                if(!isGhost) GM_openInTab(getCurrentBackendURL(), true);
            }
        } catch(error) { } // Retry on the next scheduled tick, not an unhandled rejection.
    }, 100);
}

function initializeIfSiteReady() {
    const boardElem = getBoardElem();
    const firstPieceElem = getPieceElem();

    const bothElemsExist = boardElem && firstPieceElem;
    const isChessComImageBoard = domain === 'chess.com' && boardElem?.className.includes('webgl-2d');
    const boardElemChanged = chessBoardElem != boardElem;

    if((bothElemsExist || isChessComImageBoard) && boardElemChanged) {
        boardObserver?.disconnect();
        if(dumbBoardObservingInterval) clearInterval(dumbBoardObservingInterval);
        keepAliveLoop?.stop();
        backendReadyLoop?.stop();
        chessBoardElem = boardElem;
        lastAllowedFen = gameState.fen.basic || lastAllowedFen;
        clearRejectedFenStreak();
        lastBoardMatrix = null;
        isUserMouseDown = false;
        chessBoardElem.addEventListener('mousedown', () => { isUserMouseDown = true; });
        chessBoardElem.addEventListener('touchstart', () => { isUserMouseDown = true; });
        if(!windowPointerResetBound) {
            windowPointerResetBound = true;
            const clearUserMouseDown = () => { isUserMouseDown = false; };
            window.addEventListener('mouseup', clearUserMouseDown, true);
            window.addEventListener('touchend', clearUserMouseDown, true);
            window.addEventListener('touchcancel', clearUserMouseDown, true);
            window.addEventListener('pointercancel', clearUserMouseDown, true);
            window.addEventListener('blur', clearUserMouseDown);
        }

        if(!blacklistedURLs.includes(window.location.href)) {
            startWhenBackendReady();
        }
    }
}

if(typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('[u] Open GreasyFork Page', e => {
        GM_openInTab(greasyforkURL, true);
    }, 'u');

    GM_registerMenuCommand('[o] Open GUI Manually', e => {
        GM_openInTab(getCurrentBackendURL(), true);
    }, 'o');

    GM_registerMenuCommand('[s] Start Manually', e => {
        if(chessBoardElem) {
            runUserscriptTask(start);
        } else {
            displayImportantNotification('Failed to start manually', 'No chessboard element found!');
        }
    }, 's');

    GM_registerMenuCommand('[g] Get Moves Manually', e => {
        if(chessBoardElem) {
            runUserscriptTask(processBoardPosition);
        } else {
            displayImportantNotification('Failed to get moves', 'No chessboard element found!');
        }
    }, 'g');

    GM_registerMenuCommand('[r] Render BoardDrawer Manually', e => {
        if(typeof BoardDrawer?.updateDimensions === 'function') {
            BoardDrawer.updateDimensions();
        } else {
            displayImportantNotification('Failed to render BoardDrawer', 'BoardDrawer not initialized or something else went wrong!');
        }
    }, 'r');

    if(typeof GM_setClipboard === 'function') {
        GM_registerMenuCommand('[c] Copy FEN to Clipboard', e => {
            if(chessBoardElem) {
                GM_setClipboard(getFen());
            } else {
                displayImportantNotification('Failed to get FEN', 'No chessboard element found!');
            }
        }, 'c');
    }
}

setInterval(() => runUserscriptTask(initializeIfSiteReady), 100);
// This slow rate might cause users to complain that settings aren't being applied fast enough
setInterval(refreshSettings, 2500);

} catch(e) { // Attempt to catch all errors on userscript (Note: ONLY LOG DURING DEVELOPMENT. ERRORS EXPOSE USERSCRIPT TO THE PAGE!)
}})(); // Wraps around the whole userscript to enable async.

/*////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////

Thank you for reading through this userscript! Please visit GitHub
Contributions are absolutely welcome >>> github.com/Psyyke/A.C.A.S

//////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////
000000000000000000000000000000000000000000000000000000000000000000
777777770000000007777777777777770000000077777777700000000077777777
777777777000000777777777777777777700000077777777770000007777777777
777077777000007777777000000077777700000777777777777000007777770000
777077777700007777770000000000000000007777770077777000007777777777
770007777770077777700000000000000000077777700077777700000777777777
700000777777007777770000000000000000077777700007777770000000007777
777777777777007777770000000077777700777777777777777777077777700000
777777777777700777777777777777777707777777777777777777007777777777
000000007777770007777777777777770077777770000000077777700777777777
000000007777777000007777777770000077777700000000007777770000777777
000000000000000000000000000000000000000000000000000000000000000000
//////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////*/