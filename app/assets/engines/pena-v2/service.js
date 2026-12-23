import { getPenaPreferences } from './preferences.js';
import { PenaSpeech } from './speech.js';
import { zonosControlsForText } from './zonos-numbers.js';
import { PenaTeacher } from './teacher.js';
import { bridgeLoneWords, joinSentenceCues, narrationParts, narrationPhrases, compileTeaching, teachingPreview, splitTeachingSentences } from './narration.js';
import { glossaryMentions, glossary, hasDemo, demoId, demo as glossaryDemo } from './glossary.js';
import { penaPosition, readPenaPosition } from './input.js';
import { explanationBody, markdownPlain, sourceSentences, spokenAppName, spokenFileNames, spokenText } from './formatting.js';
import { PenaVariation } from './variation.js';
import { friendlyPenaError } from './runtime.js';
import { findPlayedMove, boardResult } from './fen-utils.js';
import MoveEvaluator from '../../js/MoveEvaluator.js';
import { penaText, setPenaText, initializePenaTranslations } from './i18n.js';
import { Chess } from '../libraries/chessjs/chess.js';
import { GameArcTracker, extractInlinePgnEntries } from './game-arc.js';
import { buildDebriefBrief, realizeDebrief } from './game-debrief.js';
import { LiveEloCalibrator, eloBandToLegacyRange } from './elo-calibration.js';
import { buildSentenceSlides, createSlidePlaybackController } from './slide-director.js';
import { CONCEPT_DEMO_BADGE, CONCEPT_DEMOS, getConceptDemo, matchConceptDemoQuery, buildConceptDemoSlides } from './concept-demos.js';
import { findExplainableTerms, getGlossaryTerm } from './chess-glossary.js';
import { LOCAL_PLAY_DOMAIN } from '../../js/gui/localPlayTranslations.js';
import { ensureKnowledgePackLoaded, lookupOpeningAtlas } from './knowledge-loader.js';
import { PhraseSelector } from './phrase-selector.js';
import {
    CHIP_CATALOG,
    buildWhatIfPickerCandidates,
    computeAdaptiveChipRow,
    executeChipAction,
    evaluateSelectiveAutoAlert
} from './chip-engine.js';
import { flipTurnFen, safeChess, resolveMove } from './board-analysis.js';
import { buildDynamicWelcome, buildVoiceHelloReply, buildVoiceThanksReply, readLocalMatchStats } from './personality.js';
import { mountVoiceAura } from './voice-aura.js';
import { createVoiceCommandListener, isVoiceCommandsSupported } from './voice-commands.js';

// One Pena instance for the whole app. It follows the newest open match.
// Runs deterministically using board analysis and pre-computed knowledge pack shards (no runtime LLM).
const READ_ALOUD_KEY = 'penaReadAloud';
const VOICE_LISTEN_KEY = 'penaVoiceListening';
const POSITION_KEY = 'penaWindowPosition';
const HEIGHT_KEY = 'penaWindowHeight';
const MIN_HEIGHT = 200;
const MIN_WIDTH = 240;
const ICONS = {
    speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="pena-speaker-body" d="M4 9h4l5-4v14l-5-4H4z"/><path class="pena-sound-waves" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="pena-mic-capsule" x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/></svg>',
    clear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v4.5h4.5"/></svg>',
    minimize: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',
    checked: '<svg class="pena-check-icon" viewBox="0 0 16 16" aria-hidden="true"><rect class="pena-check-box" x="1.5" y="1.5" width="13" height="13" rx="3.5"/><path d="M4.8 8.2 7 10.4 11.4 5.8"/></svg>',
    checkChevron: '<svg class="pena-check-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>',
    removed: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
    chevronLeft: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
    chevronRight: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    backToBoard: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg>'
};
const EMPTY_REFERENCES = Object.freeze({ squares: [], regions: [], relations: [], frames: [], moves: [], plans: [] });

function demoSteps(citation) {
    if(!citation?.id?.startsWith('D:')) return [];
    const shown = glossaryDemo(citation.fact?.term);
    if(!shown) return [];
    const refs = value => ({ ...EMPTY_REFERENCES, ...(value || {}) });
    const frames = [{ san: shown.title || citation.fact.term, fen: shown.fen, beforeFen: shown.fen }, ...shown.frames];
    const pace = shown.frames.length > 4 ? 800 : 1300;
    return [
        { references: refs(shown.frames.length ? {} : shown.references), line: { frames, index: 0 }, duration: shown.frames.length ? 1200 : 3200 },
        ...shown.frames.map((frame, index) => ({ references: refs({ moves: [[frame.from, frame.to]] }), line: { frames, index: index + 1, before: true }, duration: pace })),
        ...(shown.frames.length ? [{ references: refs(shown.references), line: { frames, index: frames.length - 1 }, duration: 3200 }] : [])
    ];
}

function createEmotionWindow() {
    return {
        evalHistory: [],
        gradeHistory: [],
        moveTimesMs: [],
        recentQuestions: [],
        lastPlyAt: 0,
        playerTurnStartedAt: 0,
        consecutiveMistakes: 0,
        consecutiveAccurate: 0
    };
}

function buildLiveClockAndThinkingContext({ fen = '', playerColor = 'w', moveTimeMs = null, instance = null, isAutomatic = false, eventStartedAt = null } = {}) {
    const parts = String(fen || '').trim().split(/\s+/);
    const turn = parts[1] === 'b' ? 'b' : 'w';
    const moveNumber = Number(parts[5]) || 1;
    const win = pena.emotionWindow || createEmotionWindow();
    const recentMoveDurationsSec = (win.moveTimesMs || [])
        .slice(-6)
        .filter(ms => Number.isFinite(ms) && ms >= 0)
        .map(ms => Number((ms / 1000).toFixed(1)));
    const moveDurationSec = Number.isFinite(moveTimeMs) && moveTimeMs >= 0
        ? Number((moveTimeMs / 1000).toFixed(1))
        : (recentMoveDurationsSec.length ? recentMoveDurationsSec[recentMoveDurationsSec.length - 1] : null);

    // Read live site clock if the active board connector exposes one (never fabricate fake remaining seconds).
    const rawClock = instance?.boardState?.clock || instance?.clock || null;
    const rawTimeLeft = Number.isFinite(instance?.boardState?.playerClockSec)
        ? instance.boardState.playerClockSec
        : (Number.isFinite(rawClock?.[playerColor])
            ? rawClock[playerColor]
            : (Number.isFinite(rawClock?.playerSec) ? rawClock.playerSec : null));

    const clockContext = (moveDurationSec !== null || recentMoveDurationsSec.length > 0 || rawTimeLeft !== null)
        ? {
            moveNumber,
            ...(moveDurationSec !== null ? { moveDurationSec } : {}),
            ...(recentMoveDurationsSec.length ? { recentMoveDurationsSec } : {}),
            ...(rawTimeLeft !== null ? { timeLeftSec: rawTimeLeft } : {})
        }
        : null;

    // Live thinking duration measured when the event fired (not after Pena's own Stockfish/probe latency),
    // so slow analysis never falsely trips the >= 8s active-calculation silence gate.
    const refNow = Number.isFinite(eventStartedAt) && eventStartedAt > 0 ? eventStartedAt : Date.now();
    const userThinkingMs = (isAutomatic && turn === playerColor && win.playerTurnStartedAt > 0)
        ? Math.max(0, refNow - win.playerTurnStartedAt)
        : null;

    return { clockContext, userThinkingMs };
}

function recordCompletedGameForSession({ gameEnd = null, playerColor = 'w' } = {}) {
    if(pena.gameResultRecorded) return;
    const plies = pena.gameArc?.entries?.length || 0;
    if(plies < 4 && !gameEnd?.over) return;
    const win = pena.emotionWindow || {};
    const grades = Array.isArray(win.gradeHistory) ? win.gradeHistory : [];
    const blunderCount = grades.filter(g => /\b(?:blunder|miss)\b/i.test(String(g || ''))).length;
    let result = 'unknown';
    if(gameEnd?.over) {
        if(gameEnd.outcome === 'draw') result = 'draw';
        else if(gameEnd.winner) result = gameEnd.winner === playerColor ? 'win' : 'loss';
    } else if(Array.isArray(win.evalHistory) && win.evalHistory.length > 0) {
        // Infer likely resignation/timeout loss or win when a new game starts after a decisive position.
        const lastCp = win.evalHistory[win.evalHistory.length - 1];
        if(Number.isFinite(lastCp)) {
            if(lastCp <= -250) result = 'loss';
            else if(lastCp >= 250) result = 'win';
        }
    }
    if(result === 'unknown' && blunderCount === 0) return;
    pena.gameResultRecorded = true;
    pena.patterns?.recordGameResult?.({
        result,
        hadBlunder: blunderCount > 0,
        blunderCount,
        timestamp: Date.now()
    });
}

function recordEmotionSample(win, { evalCp = null, grade = '', moveTimeMs = null } = {}) {
    if(!win) return;
    if(Number.isFinite(evalCp)) {
        win.evalHistory.push(evalCp);
        if(win.evalHistory.length > 20) win.evalHistory.shift();
    }
    if(grade && typeof grade === 'string') {
        win.gradeHistory.push(grade);
        if(win.gradeHistory.length > 20) win.gradeHistory.shift();
        if(/\b(?:blunder|mistake|miss|missed\s+win)\b/i.test(grade)) {
            win.consecutiveMistakes = (win.consecutiveMistakes || 0) + 1;
            win.consecutiveAccurate = 0;
        } else if(/\b(?:brilliant|great|best|excellent|good|book|strong|accurate)\b/i.test(grade)) {
            win.consecutiveAccurate = (win.consecutiveAccurate || 0) + 1;
            win.consecutiveMistakes = 0;
        }
    }
    if(Number.isFinite(moveTimeMs) && moveTimeMs >= 0 && moveTimeMs <= 180000) {
        win.moveTimesMs.push(Math.round(moveTimeMs));
        if(win.moveTimesMs.length > 20) win.moveTimesMs.shift();
    }
}

function detectFinishedGameResult(fen) {
    if(!fen || typeof fen !== 'string') return { over: false };
    try {
        const res = boardResult(fen);
        if(res?.over) return res;
        const board = new Chess();
        if(!board.load(fen)) return { over: false };
        const isMate = typeof board.in_checkmate === 'function' ? board.in_checkmate() : Boolean(board.isCheckmate?.());
        const isStale = typeof board.in_stalemate === 'function' ? board.in_stalemate() : Boolean(board.isStalemate?.());
        const isDraw = typeof board.in_draw === 'function' ? board.in_draw() : Boolean(board.isDraw?.());
        const isOver = typeof board.game_over === 'function' ? board.game_over() : Boolean(board.isGameOver?.() || isMate || isStale || isDraw);
        if(isOver) {
            if(isMate) return { over: true, winner: board.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
            if(isStale) return { over: true, winner: null, reason: 'stalemate' };
            if(isDraw) return { over: true, winner: null, reason: 'draw' };
            return { over: true, winner: null, reason: 'game over' };
        }
    } catch {}
    return { over: false };
}

function syncPenaPlayerColor(instance) {
    if(!instance) return null;
    if(instance.domain === LOCAL_PLAY_DOMAIN) {
        const orient = String(instance.boardState?.boardOrientation || '').toLowerCase()[0];
        if(orient === 'w' || orient === 'b') return orient;
        const engineSide = String(instance.boardState?.playerColor || '').toLowerCase()[0];
        if(engineSide === 'w' || engineSide === 'b') return engineSide === 'b' ? 'w' : 'b';
        return 'w';
    }
    const side = String(instance.boardState?.playerColor || '').toLowerCase()[0];
    return side === 'b' ? 'b' : (side === 'w' ? 'w' : null);
}

async function resolvePenaPlayerColor(instance) {
    if(!instance) return 'w';
    if(instance.domain === LOCAL_PLAY_DOMAIN) {
        const orient = String(instance.boardState?.boardOrientation || '').toLowerCase()[0];
        if(orient === 'w' || orient === 'b') return orient;
        const engineSide = String(await instance.getPlayerColor()).toLowerCase()[0];
        return engineSide === 'b' ? 'w' : 'b';
    }
    return String(await instance.getPlayerColor()).toLowerCase()[0] === 'b' ? 'b' : 'w';
}

function syncGameArcFromHistory(instance, fen, playerColor, { skipLast = false } = {}) {
    pena.gameArc ??= new GameArcTracker({ playerColor });
    pena.gameArc.playerColor = playerColor === 'b' ? 'b' : 'w';
    if(!instance || instance.idle) return;
    const fens = gameFens(instance, fen);
    const targetCount = Math.max(0, fens.length - 1 - (skipLast ? 1 : 0));
    const existing = pena.gameArc.entries || [];
    const samePrefix = existing.length <= targetCount
        && existing.every((entry, idx) => entry.fen && fens[idx + 1] && sameSquares(entry.fen, fens[idx + 1]));
    if(samePrefix && existing.length === targetCount) return;

    const prevByFen = new Map(existing.filter(e => e?.fen).map(e => [e.fen.split(' ').slice(0, 4).join(' '), e]));
    const gradedByPly = new Map((pena.game?.moves || []).map(m => [m.ply, m]));
    if(!samePrefix) {
        pena.gameArc.reset({ playerColor });
    }
    const startIdx = samePrefix ? existing.length : 0;
    for(let i = startIdx; i < targetCount; i++) {
        const before = fens[i];
        const after = fens[i + 1];
        const played = findPlayedMove(before, after);
        if(!played) continue;
        const prev = prevByFen.get(after.split(' ').slice(0, 4).join(' '));
        const graded = gradedByPly.get(i + 1);
        const evalCp = Number.isFinite(prev?.evalCp)
            ? prev.evalCp
            : (graded && Number.isFinite(graded.value)
                ? (playerColor === 'b' ? -graded.value : graded.value)
                : null);
        pena.gameArc.recordPly({
            beforeFen: before,
            fen: after,
            uci: played.from + played.to + (played.promotion || ''),
            san: played.san,
            color: played.color,
            evalCp,
            label: prev?.label || graded?.label || '',
            bestUci: prev?.bestUci || graded?.bestUci || '',
            moveTimeMs: Number.isFinite(prev?.moveTimeMs) ? prev.moveTimeMs : null
        });
    }
}

function buildGameDebriefPayload({ fen, playerColor, question = '', isAutomatic = false, instance = null, result = null } = {}) {
    const inlinePgn = extractInlinePgnEntries(question);
    if(inlinePgn?.entries?.length) {
        pena.gameArc = new GameArcTracker({ playerColor });
        for(const entry of inlinePgn.entries) pena.gameArc.recordPly(entry);
    } else {
        syncGameArcFromHistory(instance, fen, playerColor);
    }
    const effectiveFen = inlinePgn?.finalFen || fen;
    const gameResult = result || detectFinishedGameResult(effectiveFen);
    const debrief = typeof pena.gameArc.buildGameDebrief === 'function'
        ? pena.gameArc.buildGameDebrief(playerColor, { result: gameResult?.over ? gameResult : null })
        : (typeof pena.gameArc.buildDebrief === 'function' ? pena.gameArc.buildDebrief(playerColor) : null);
    const patterns = typeof pena.patterns?.summary === 'function'
        ? pena.patterns.summary()
        : (pena.patterns || null);
    const cal = resolveLiveCalibration(playerColor, instance);
    if(gameResult?.over) pena.eloCalibrator?.recordGame?.(pena.gameArc?.entries || [], playerColor);
    const studentEloBand = eloBandToLegacyRange(cal.eloBand);
    const debriefBrief = buildDebriefBrief({
        debrief,
        patterns,
        playerColor,
        studentEloBand,
        result: gameResult?.over ? gameResult : null,
        question,
        isAutomatic
    });
    const fallbackText = debriefBrief.realizedFallback || realizeDebrief(debrief, patterns, {
        result: gameResult?.over ? gameResult : null,
        playerColor,
        question
    });
    return { debrief, debriefBrief, fallbackText, result: gameResult };
}

const AUTO_DEBRIEF_DELAY_MS = 1100;

const pena = {
    enabled: false,
    verifier: null,
    canChat: false,
    minimalMode: false,
    minimalOptIn: false,
    browserLoading: false,
    gameArc: new GameArcTracker(),
    debriefShownForGame: false,
    autoDebriefTimer: null,
    welcomePending: true,
    lastSpokenPly: -10,
    recentAutoThreats: [],
    emotionWindow: createEmotionWindow(),
    modelId: null,
    state: 'off',
    instance: null,
    fen: null,
    playerColor: null,
    previousFen: null,
    withheldMoveFen: null,
    response: null,
    // Chats of tabs Pena stopped following, by instance ID. A reconnecting tab gets its own chat back.
    paused: new Map(),
    // What Pena remembers about the player, kept in this browser only. Created in initializePena.
    player: null,
    recentVoice: [],
    patterns: null,
    eloCalibrator: new LiveEloCalibrator(),
    settings: null,
    readAloud: (localStorage.getItem(READ_ALOUD_KEY) ?? 'true') === 'true',
    voiceWanted: localStorage.getItem(VOICE_LISTEN_KEY) === 'true',
    voiceAutoPaused: false,
    followChat: true,
    chatScrollTop: 0,
    chatBottomPad: 0,
    speechInterrupted: false,
    spokenOffset: 0,
    slideController: null,
    activeDemo: null,
    activeSlideElement: null,
    pinnedSlide: null,
    phraseSelector: new PhraseSelector(),
    lastTurnRecord: null,
    lastActionId: '',
    whatIfFilter: 'all'
};
let ui;

const concealed = () => typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE;
const latestInstance = () => [...(window.AcasInstances || [])].reverse()
    .map(entry => entry.instance).find(instance => instance && !instance.instanceClosed) || null;

// With no match open, Pena still chats. She gets the starting position and a note that nothing is being played.
const IDLE_BOARD = Object.freeze({ idle: true, currentFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    gameStateHistory: [], pV: {}, getPlayerColor: async () => 'w' });
const boardFen = () => pena.instance ? pena.instance.currentFen : IDLE_BOARD.currentFen;
const askBoard = () => pena.instance ? (pena.instance.currentFen ? pena.instance : null) : pena.canChat ? IDLE_BOARD : null;

function setStatus(text, values) {
    setPenaText(ui.status, text, values);
    ui.status.title = '';
    ui.status.hidden = !text;
}

// The one visible line for when a message can't be sent. The status line stays for screen readers.
function notice(text, values = {}, { sticky = false } = {}) {
    clearTimeout(pena.noticeTimer);
    setPenaText(ui.notice, text, values);
    ui.notice.hidden = !text;
    if(text && !sticky) pena.noticeTimer = setTimeout(() => notice(''), 6000);
}

function syncQuickRowOverflow() {
    const row = ui?.quickRow;
    if(!row || ui.quickBar?.hidden || ui.window?.hidden) return;
    const chips = [...row.querySelectorAll('.pena-quick-chip:not(.pena-quick-more)')];
    for(const chip of chips) chip.hidden = false;
    let hiddenCount = 0;
    if(row.clientWidth > 0) {
        for(let i = chips.length - 1; i >= 0 && row.scrollWidth > row.clientWidth; i--) {
            chips[i].hidden = true;
            hiddenCount++;
        }
    }
    const overflowGroup = ui.quickDrawer?.querySelector('[data-overflow-group="secondary"]');
    if(overflowGroup) overflowGroup.hidden = hiddenCount === 0;
}

function syncChatSuggestionsOverflow() {
    const container = ui?.chatSuggestions;
    if(!container || container.hidden || ui.window?.hidden) return;
    const chips = [...container.querySelectorAll('.pena-chat-suggestion')];
    for(const chip of chips) chip.hidden = false;
    if(container.clientWidth <= 0) return;
    const style = getComputedStyle(container);
    const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const gap = parseFloat(style.columnGap || style.gap) || 0;
    const avail = container.clientWidth - pad;
    let used = 0;
    for(let i = 0; i < chips.length; i++) {
        const w = chips[i].offsetWidth;
        const next = used + (i > 0 ? gap : 0) + w;
        if(i > 0 && next > avail) {
            for(let j = i; j < chips.length; j++) chips[j].hidden = true;
            break;
        }
        used = next;
    }
}

function closeAllQuickDrawers() {
    if(!ui) return;
    if(ui.quickDrawer) ui.quickDrawer.hidden = true;
    if(ui.whatIfDrawer) ui.whatIfDrawer.hidden = true;
    if(ui.conceptsDrawer) ui.conceptsDrawer.hidden = true;
    ui.quickMore?.setAttribute('aria-expanded', 'false');
    ui.window?.querySelectorAll('[data-chip-action="WHAT_IF_PICKER"], [data-chip-action="CONCEPT_DEMOS"]').forEach(btn => {
        btn.setAttribute('aria-expanded', 'false');
    });
}

function renderAdaptiveQuickRow() {
    const container = ui?.chatSuggestions;
    if(!container) return;
    const liveFen = pena.studyBoard?.fen || pena.instance?.currentFen || '';
    const me = pena.playerColor || syncPenaPlayerColor(pena.instance) || 'w';
    const gameOver = liveFen ? detectFinishedGameResult(liveFen).over : false;
    const entries = pena.gameArc?.entries || [];
    const actions = computeAdaptiveChipRow({
        fen: liveFen,
        playerColor: me,
        lastActionId: pena.lastActionId || '',
        gameOver,
        hasLastPlayerMove: entries.some(e => e.color === me),
        hasLastOpponentMove: entries.some(e => e.color !== me),
        whyStreak: pena.lastTurnRecord?.whyStreak || 0,
        unrevealedHint: Boolean(pena.lastTurnRecord?.withheldDestination)
    });

    const buttons = [];
    for(const actId of actions) {
        const meta = CHIP_CATALOG[actId];
        if(!meta) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pena-chat-suggestion';
        btn.dataset.chipAction = actId;
        setPenaText(btn, meta.labelKey);
        if(actId === 'WHAT_IF_PICKER') {
            btn.setAttribute('aria-expanded', String(Boolean(ui.whatIfDrawer && !ui.whatIfDrawer.hidden)));
        }
        btn.disabled = pena.state !== 'ready' && !pena.minimalMode;
        buttons.push(btn);
    }
    container.replaceChildren(...buttons);
    container.hidden = !buttons.length || !liveFen;
    if(ui.log && container.parentElement === ui.log) {
        ui.log.append(container);
    }
    syncQuickRowOverflow();
    syncChatSuggestionsOverflow();
}

function renderWhatIfDrawer() {
    if(!ui?.whatIfMoves) return;
    const liveFen = pena.studyBoard?.fen || pena.instance?.currentFen || '';
    const me = pena.playerColor || syncPenaPlayerColor(pena.instance) || 'w';
    const cand = buildWhatIfPickerCandidates(liveFen, me);
    const activeFilter = pena.whatIfFilter || 'all';

    ui.whatIfDrawer?.querySelectorAll('.pena-whatif-filter').forEach(pill => {
        pill.setAttribute('aria-pressed', String(pill.dataset.pieceFilter === activeFilter));
    });

    const filtered = cand.moves.filter(m => activeFilter === 'all' || m.piece === activeFilter);
    ui.whatIfMoves.replaceChildren();
    if(!filtered.length) {
        const empty = document.createElement('span');
        empty.className = 'pena-whatif-empty';
        setPenaText(empty, 'whatIfEmpty');
        ui.whatIfMoves.append(empty);
        return;
    }

    for(const m of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pena-quick-chip${m.isTopTempting ? ' is-top-tempting' : ''}`;
        btn.dataset.chipAction = 'WHAT_IF_MOVE';
        btn.dataset.moveUci = m.uci;
        btn.dataset.moveSan = m.san;
        btn.textContent = m.san;
        btn.addEventListener('pointerenter', event => {
            if(event.pointerType === 'touch') return;
            if(!pena.settings?.penaTeacher || concealed() || !pena.teacher || !pena.instance) return;
            pena.teacher.profile = Object.keys(pena.instance.pV || {})[0] || 'default';
            pena.teacher.show(m.san, liveFen, {
                references: { ...EMPTY_REFERENCES, moves: [[m.from, m.to]], squares: [m.to] },
                duration: 4000,
                persistent: true,
                replace: true
            });
        });
        btn.addEventListener('pointerleave', () => {
            if(!pena.activeDemo && !pena.pinnedSlide) pena.teacher?.clear();
        });
        ui.whatIfMoves.append(btn);
    }
}

function renderConceptsDrawer() {
    if(!ui?.conceptsList || ui.conceptsList.childElementCount > 0) return;
    for(const demo of CONCEPT_DEMOS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pena-quick-chip';
        btn.dataset.conceptDemoId = demo.id;
        btn.textContent = demo.title;
        btn.title = demo.summary || demo.title;
        ui.conceptsList.append(btn);
    }
}

function syncInputSurface() {
    if(!ui) return;
    const hasLiveInstance = Boolean(pena.instance && !pena.instance.idle);
    const hasStudyFen = Boolean(pena.studyBoard?.fen);
    if(ui.quickBar) {
        ui.quickBar.hidden = !hasLiveInstance && !hasStudyFen;
        if(ui.quickBar.hidden) {
            closeAllQuickDrawers();
        } else {
            renderAdaptiveQuickRow();
        }
    }
}

function setState(state) {
    pena.state = state;
    ui.window.dataset.state = state;
    const down = state !== 'ready' && !pena.minimalMode;
    if(ui.quickBar) {
        ui.quickBar.querySelectorAll('button').forEach(btn => { btn.disabled = down; });
        if(down) closeAllQuickDrawers();
    }
    syncInputSurface();
}

function failure(error) {
    if(error?.name === 'AbortError') return;
    console.error('[Pena]', error);
    setStatus(friendlyPenaError(error));
    toast.error(`Pena: ${friendlyPenaError(error)}`, 10000);
    // A question that failed still gets a reply bubble, so the chat doesn't look like it ate the message.
    if(ui.answer && ui.turn?.querySelector('.pena-message-user') && !ui.answer.textContent.trim()) {
        ui.answer.hidden = false;
        ui.answer.classList.add('pena-answer-error');
        ui.answer.textContent = friendlyPenaError(error);
    }
}

// When nothing is left to say, the bubble still answers in quiet grey text. It is shown, never spoken.
function quietAnswer(response, withheld) {
    if(pena.shown !== response || pena.text.trim() || !withheld && response.event) return;
    const note = document.createElement('span');
    note.className = 'pena-quiet-note';
    setPenaText(note, withheld ? 'moveHiddenNote' : 'nothingNew');
    ui.answer.replaceChildren(note);
    ui.answer.classList.add('pena-answer-quiet');
    ui.answer.hidden = false;
}

function stopSpeech() {
    pena.speech?.stop();
    pena.spokenOffset = 0;
}

function clearActiveSlideHighlight() {
    if(pena.activeSlideElement) {
        pena.activeSlideElement.classList.remove('is-active-slide');
        pena.activeSlideElement = null;
    }
    if(ui?.log) {
        ui.log.querySelectorAll('.pena-slide-sentence.is-active-slide').forEach(el => el.classList.remove('is-active-slide'));
    }
}

function clearAutoDebriefTimer() {
    if(pena.autoDebriefTimer !== null) {
        clearTimeout(pena.autoDebriefTimer);
        pena.autoDebriefTimer = null;
    }
}

function exitConceptDemo({ clearController = true, clearVisuals = true, smooth = false } = {}) {
    const session = pena.activeDemo;
    if(session) {
        pena.activeDemo = null;
        if(session.speaking) {
            session.speaking = false;
            stopSpeech();
        }
        session.pillButtons?.forEach(btn => {
            btn.classList.remove('is-active-slide');
            btn.setAttribute('aria-pressed', 'false');
        });
        session.sentenceSpans?.forEach(el => el.classList.remove('is-active-slide'));
    }
    if(clearController) pena.slideController?.clear('demo-exit', { smooth });
    if(clearVisuals) clearBoard(false, { smooth });
}

function renderConceptDemoSlide(slide, meta = {}) {
    const session = slide?._demoSession || pena.activeDemo;
    if(!session) return;
    pena.activeDemo = session;
    if(!meta.isHover) session.currentIndex = slide.index;
    session.pillButtons?.forEach((btn, idx) => {
        const active = idx === slide.index;
        btn.classList.toggle('is-active-slide', active);
        btn.setAttribute('aria-pressed', String(active));
        if(active) btn.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    });
    session.sentenceSpans?.forEach((el, idx) => {
        const active = idx === slide.index;
        el.classList.toggle('is-active-slide', active);
        if(active) pena.activeSlideElement = el;
    });
    if(session.prevBtn) session.prevBtn.disabled = slide.index <= 0;
    if(session.nextBtn) session.nextBtn.disabled = slide.index >= session.slides.length - 1;
    if(slide._response) {
        flash(slide._response, slide.spokenText || slide.text || '', slide.references, 0, slide.line || null, true, { replace: true });
    }
}

function showBoardSlide(slide, meta = {}) {
    clearActiveSlideHighlight();
    if(!slide) return;
    if(slide.isDemo) {
        pena.pinnedSlide = null;
        renderConceptDemoSlide(slide, meta);
        return;
    }
    if(!meta.isHover && pena.pinnedSlide && pena.pinnedSlide.id !== slide.id) {
        pena.pinnedSlide = null;
    }
    if(pena.activeDemo) {
        exitConceptDemo({ clearController: false, clearVisuals: false });
    }
    const response = slide._response;
    const matchEl = response?.slideElements?.get(slide.id)
        || response?.slideElements?.get(slide.index)
        || (slide._answerEl || ui?.answer)?.querySelector(`.pena-slide-sentence[data-slide-index="${slide.index}"]`)
        || null;
    if(matchEl) {
        matchEl.classList.add('is-active-slide');
        pena.activeSlideElement = matchEl;
    }
    if(response) {
        flash(response, slide.text || '', slide.references || EMPTY_REFERENCES, 0, slide.line || null, true, { replace: true });
    }
}

function pinBoardSlide(slide, liveFen = null) {
    if(!slide) return;
    const controller = ensureSlideController();
    pena.pinnedSlide = slide;
    controller.clear('pin');
    pena.pinnedSlide = slide;
    controller.activateSlide(slide, { persistent: true, speechDriven: false, liveFen: liveFen || slide._response?.fen || null });
}

function clearBoardSlide(info = {}) {
    clearActiveSlideHighlight();
    if(info?.reason !== 'pin' && info?.reason !== 'hover-restore') {
        pena.pinnedSlide = null;
    }
    if(pena.activeDemo && info?.reason !== 'demo-step') {
        exitConceptDemo({ clearController: false, clearVisuals: false });
    }
    if(info?.reason !== 'pin' && info?.reason !== 'hover-restore') {
        clearBoard(false, { smooth: Boolean(info?.smooth) });
    }
}

function ensureSlideController() {
    pena.slideController ??= createSlidePlaybackController({
        onShowSlide: (slide, meta) => showBoardSlide(slide, meta),
        onClear: info => clearBoardSlide(info)
    });
    return pena.slideController;
}

function interruptSpeech(answer) {
    if(pena.shown !== answer) return;
    pena.speechInterrupted = true;
    stopSpeech();
    pena.slideController?.clear('interrupted');
    clearBoard();
}

function clearBoard(fade = false, { smooth = false } = {}) {
    pena.hover = null;
    clearTimeout(pena.followTimer);
    clearTimeout(pena.stepTimer);
    pena.stepsEnd = 0;
    if(fade && pena.teacher?.fade) {
        pena.teacher.fade();
        pena.followTimer = setTimeout(() => { pena.variation?.clear({ smooth }); pena.following = false; }, 180);
        return;
    }
    pena.following = false;
    pena.teacher?.clear();
    pena.variation?.clear({ smooth });
}

function resetAnswer() {
    clearAutoDebriefTimer();
    stopSpeech();
    clearBoard();
    pena.text = '';
    if(![...ui.turn.querySelectorAll('.pena-message:not([hidden])')].some(message => message.textContent.trim())) ui.turn.remove();
    ui.turn = document.createElement('div');
    ui.turn.className = 'pena-turn';
    ui.answer = document.createElement('div');
    ui.answer.className = 'pena-answer pena-message pena-message-assistant';
    ui.answer.hidden = true;
    ui.meta = ui.meta.cloneNode(true);
    ui.thinking = ui.meta.querySelector('.pena-thinking');
    ui.thinking.hidden = true;
    ui.thought = ui.meta.querySelector('.pena-thought');
    ui.thought.textContent = '';
    ui.checks = ui.meta.querySelector('.pena-checks');
    ui.checks.removeAttribute('open');
    ui.checkSummary = ui.checks.querySelector('summary');
    ui.checkSummary.replaceChildren();
    ui.checkList = ui.checks.querySelector('ul');
    ui.turn.append(ui.answer, ui.meta);
    ui.log.append(ui.turn);
    if(ui.chatSuggestions) ui.log.append(ui.chatSuggestions);
    while(ui.log.children.length > 42) ui.log.querySelector('.pena-turn')?.remove();
    ui.raw.textContent = '';
    ui.checks.hidden = true;
    ui.checkList.replaceChildren();
}

function syncChatScrollFade() {
    const body = ui.log?.parentElement;
    if(!body) return;
    const topFade = Math.min(1, Math.max(0, ui.log.scrollTop / 24));
    const remaining = Math.max(0, ui.log.scrollHeight - ui.log.clientHeight - ui.log.scrollTop);
    const bottomFade = Math.min(1, Math.max(0, remaining / 24));
    body.style.setProperty('--chat-top-fade', topFade.toFixed(3));
    body.style.setProperty('--chat-bottom-fade', bottomFade.toFixed(3));
    body.classList.toggle('has-scroll-above', ui.log.scrollTop > 1);
    body.classList.toggle('has-scroll-below', remaining > 1);
}

function computeTurnScrollTarget() {
    const anchor = ui.turn?.querySelector('.pena-message-user, .pena-message-assistant:not([hidden])') || ui.turn;
    if(!ui.turn || !ui.log.contains(ui.turn) || !anchor) {
        if(pena.chatBottomPad) {
            pena.chatBottomPad = 0;
            ui.log.style.paddingBottom = '';
        }
        return Math.max(0, ui.log.scrollHeight - ui.log.clientHeight);
    }
    const anchorRect = anchor.getBoundingClientRect();
    const logRect = ui.log.getBoundingClientRect();
    if(!anchorRect.height) return Math.max(0, ui.log.scrollHeight - ui.log.clientHeight);
    const anchorTop = Math.max(0, ui.log.scrollTop + (anchorRect.top - logRect.top) - 8);
    const naturalHeight = Math.max(0, ui.log.scrollHeight - (pena.chatBottomPad || 0));
    const tailHeight = Math.max(0, naturalHeight - anchorTop);
    // Keep enough empty bottom space so the active user message can always sit flush at the top
    // once there is prior content above it (zero extra space on the very first turn).
    const neededPad = anchorTop > 1 ? Math.ceil(Math.max(0, ui.log.clientHeight - tailHeight)) : 0;
    if(Math.abs(neededPad - (pena.chatBottomPad || 0)) > 1) {
        pena.chatBottomPad = neededPad;
        ui.log.style.paddingBottom = neededPad ? `${neededPad}px` : '';
    }
    const maxScroll = Math.max(0, ui.log.scrollHeight - ui.log.clientHeight);
    return Math.min(maxScroll, anchorTop);
}

function scrollToTurn(force = false) {
    if(force) pena.followChat = true;
    if(pena.followChat === false) {
        syncChatScrollFade();
        return;
    }
    const target = computeTurnScrollTarget();
    ui.log.scrollTop = target;
    pena.chatScrollTop = ui.log.scrollTop;
    syncChatScrollFade();
}

function initializeChatScroll() {
    let frame = null;
    const follow = () => {
        if(frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            scrollToTurn();
        });
    };
    const observed = new Set();
    const resize = new ResizeObserver(follow);
    resize.observe(ui.log);
    const update = () => {
        const children = new Set(ui.log.children);
        for(const child of observed) if(!children.has(child)) {
            resize.unobserve(child);
            observed.delete(child);
        }
        for(const child of children) if(!observed.has(child)) {
            resize.observe(child, { box: 'border-box' });
            observed.add(child);
        }
        follow();
        syncChatScrollFade();
    };
    new MutationObserver(update).observe(ui.log, { childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['hidden', 'open'] });
    ui.log.addEventListener('scroll', () => {
        const top = ui.log.scrollTop;
        const maxScroll = Math.max(0, ui.log.scrollHeight - ui.log.clientHeight);
        const bottom = maxScroll - top <= 8;
        if(Math.abs(top - pena.chatScrollTop) > 1) {
            if(top < pena.chatScrollTop - 1) pena.followChat = false;
            else if(bottom && top > pena.chatScrollTop + 1 && computeTurnScrollTarget() >= maxScroll - 2) pena.followChat = true;
        }
        pena.chatScrollTop = top;
        syncChatScrollFade();
    }, { passive: true });
    ui.log.addEventListener('wheel', event => {
        if(event.deltaY !== 0 && ui.log.scrollHeight > ui.log.clientHeight) pena.followChat = false;
    }, { passive: true });
    update();
}

function setBusy(busy) {
    pena.busy = busy;
    ui.thinking.hidden = !busy;
    if(busy) ui.checks.hidden = true;
}

function cancel(message = '', { keepAnalysis = false, keepPreview = false } = {}) {
    clearAutoDebriefTimer();
    pena.requestRevision = (pena.requestRevision || 0) + 1;
    pena.response?.controller?.abort();
    pena.response = null;
    if(!keepAnalysis) pena.verifier?.cancelPending();
    exitConceptDemo({ clearController: false, clearVisuals: false });
    if(!keepPreview) pena.slideController?.clear('cancel');
    stopSpeech();
    if(!keepPreview) clearBoard();
    setBusy(false);
    if(message) setStatus(message);
}

// Board cues are worked out on the position being discussed and drawn on the live board.
function teachingFor(response, text, context, fen = response.analysisFen || response.fen, citations = []) {
    response.teaching ||= new Map();
    const key = JSON.stringify([fen, text, context, citations.map(citation => citation.id), response.hideMoves]);
    if(!response.teaching.has(key)) response.teaching.set(key, compileTeaching(text, fen, context, {
        rootColor: response.playerColor, beforeFen: response.beforeFen, history: response.history || [], citations,
        hideMoves: response.hideMoves,
        question: response.question,
        evidenceLines: fen === response.fen ? (response.prepared?.sheet?.facts || []).filter(fact => fact.line?.length).map(fact => fact.line) : [],
        antecedent: response.prepared?.history?.at(-1)?.pena || ''
    }));
    return response.teaching.get(key);
}

function cueFor(response, text, context) {
    const cues = narrationParts(text, response.analysisFen || response.fen, context, { compiled: teachingFor(response, text, context) })
        .filter(item => item.cue).map(item => item.cue.references);
    if(!cues.length) return null;
    return Object.fromEntries(Object.keys(EMPTY_REFERENCES).map(key =>
        [key, cues.flatMap(references => references[key] || [])]));
}

// Later moves use a temporary board over the instance without changing the live position.
function followLine(response, text, context, cue, compiled = teachingFor(response, text, context)) {
    if(response.analysisFen !== response.fen || !cue || !context) return null;
    return teachingPreview(compiled, cue, response.fen);
}

function flash(response, text, references, duration = 1500, line = null, persistent = false, { replace = false } = {}) {
    if(pena.settings?.penaCoaching === false || (!response.isDemo && !pena.settings?.penaTeacher) || concealed() || !pena.teacher || !pena.instance || (!response.isDemo && pena.instance.currentFen !== response.fen)) return;
    if(pena.hover && !persistent) return;
    clearTimeout(pena.followTimer);
    if(!line && pena.following) {
        pena.following = false;
        pena.variation?.clear();
    }
    pena.teacher.profile = Object.keys(pena.instance.pV || {})[0] || 'default';
    pena.teacher.show(text, response.fen, { references, duration, line, persistent, replace });
    if(persistent) clearTimeout(pena.variation?.timeout);
    if(line) {
        pena.following = true;
        if(!persistent) {
            // Hand the picture back to the live position once the talk moves on.
            pena.followTimer = setTimeout(() => { if(pena.following) pena.variation?.clear(); pena.following = false; }, duration + 3000);
        }
    }
}

function narrationEnabled() {
    return Boolean(pena.settings && pena.readAloud && !pena.speechInterrupted
        && !pena.speechUnavailable && pena.settings.penaSpeech !== 'off');
}

function responseEvidenceLines(response, fen) {
    return fen === response.fen
        ? (response.prepared?.sheet?.facts || []).filter(fact => fact.line?.length).map(fact => fact.line)
        : [];
}

function attachSlideMeta(slide, response, indexOverride = null) {
    const idx = Number.isInteger(indexOverride) ? indexOverride : slide.index;
    const prefix = response.chatId || 'slide';
    const enriched = {
        ...slide,
        index: idx,
        id: `${prefix}:slide-${idx}`,
        _response: response,
        _answerEl: response.answerEl || ui?.answer || null
    };
    return enriched;
}

function compileSentenceSlide(response, text, context, fen, citations = [], slideIndex = null, compiled = null) {
    const targetFen = fen || response.analysisFen || response.fen;
    const cleanText = String(text || '').trim();
    const existingList = (response.slides ||= []);
    const idx = Number.isInteger(slideIndex) ? slideIndex : existingList.length;
    if(existingList[idx] && existingList[idx].text.trim() === cleanText) {
        return existingList[idx];
    }
    const built = buildSentenceSlides(cleanText, targetFen, {
        beforeFen: response.beforeFen || '',
        playerColor: response.playerColor || 'w',
        visualAnchors: response.visualAnchors || null,
        citations,
        compiled: compiled || undefined,
        question: response.question || '',
        history: response.history || [],
        antecedent: response.prepared?.history?.at(-1)?.pena || '',
        hideMoves: Boolean(response.hideMoves),
        evidenceLines: responseEvidenceLines(response, targetFen)
    });
    const baseSlide = built.length > 1
        ? { ...built[0], text: cleanText }
        : (built[0] || {
            id: `slide-${idx}`,
            index: idx,
            total: idx + 1,
            text: cleanText,
            positionFen: targetFen,
            references: { ...EMPTY_REFERENCES, arrows: [] },
            line: null,
            demo: null,
            carriedForward: false,
            verified: false,
            holdUntilSpeechEnd: true
        });
    const slide = attachSlideMeta(baseSlide, response, idx);
    existingList[idx] = slide;
    return slide;
}

function compileDeckForSentences(response, sentences, fallbackFen = response.analysisFen || response.fen) {
    const cleanSentences = sentences.map(item => typeof item === 'string'
        ? { text: markdownPlain(item).trim(), citations: [], analysisFen: fallbackFen }
        : { text: markdownPlain(item.text).trim(), citations: item.citations || [], analysisFen: item.analysisFen || fallbackFen });
    const sharedFen = cleanSentences.every(s => s.analysisFen === (cleanSentences[0]?.analysisFen || fallbackFen))
        ? (cleanSentences[0]?.analysisFen || fallbackFen)
        : null;
    if(sharedFen && cleanSentences.length) {
        const joined = cleanSentences.map(s => s.text).filter(Boolean).join(' ');
        const allCitations = cleanSentences.flatMap(s => s.citations || []);
        const deck = buildSentenceSlides(joined, sharedFen, {
            beforeFen: response.beforeFen || '',
            playerColor: response.playerColor || 'w',
            visualAnchors: response.visualAnchors || null,
            citations: allCitations,
            question: response.question || '',
            history: response.history || [],
            antecedent: response.prepared?.history?.at(-1)?.pena || '',
            hideMoves: Boolean(response.hideMoves),
            evidenceLines: responseEvidenceLines(response, sharedFen)
        });
        if(deck.length === cleanSentences.length) {
            response.slides = deck.map((slide, idx) => attachSlideMeta(slide, response, idx));
            return response.slides;
        }
    }
    response.slides = cleanSentences.map((item, idx) => {
        const context = cleanSentences.slice(0, idx + 1).map(s => s.text).join(' ');
        return compileSentenceSlide(response, item.text, context, item.analysisFen, item.citations, idx);
    });
    return response.slides;
}

function spokenSlideText(text, fen, context = text, compiled = null) {
    try {
        // Keep parentheses intact so neuralSpeechSegments() inserts real physical silence gaps around "(...)" asides.
        const parts = narrationParts(text, fen, context, compiled ? { compiled } : undefined);
        const spoken = parts.map(part => spokenFileNames(spokenAppName(part.text))).join('').replace(/\s{2,}/g, ' ').trim();
        if(spoken) return { text: spoken, pauseBefore: 0 };
    } catch {}
    return { text: spokenText(text), pauseBefore: 0 };
}

function queueNarration(response, text, context, fen = response.analysisFen || response.fen, citations = [], options = {}) {
    const controller = ensureSlideController();
    const targetFen = fen || response.analysisFen || response.fen;
    const compiled = teachingFor(response, text, context, targetFen, citations);
    let slides = [];
    if(options.slide) {
        slides = [options.slide];
    } else if(Array.isArray(options.slides) && options.slides.length) {
        slides = options.slides;
    } else {
        const built = buildSentenceSlides(text, targetFen, {
            beforeFen: response.beforeFen || '',
            playerColor: response.playerColor || 'w',
            visualAnchors: response.visualAnchors || null,
            citations,
            compiled,
            question: response.question || '',
            history: response.history || [],
            antecedent: response.prepared?.history?.at(-1)?.pena || '',
            hideMoves: Boolean(response.hideMoves),
            evidenceLines: responseEvidenceLines(response, targetFen)
        });
        const baseIdx = Number.isInteger(options.slideIndex) ? options.slideIndex : (response.slides?.length || 0);
        slides = built.map((slide, offset) => {
            const idx = baseIdx + offset;
            const existing = response.slides?.[idx];
            if(existing && existing.text.trim() === slide.text.trim()) return existing;
            const enriched = attachSlideMeta(slide, response, idx);
            (response.slides ||= [])[idx] = enriched;
            return enriched;
        });
    }
    if(!slides.length) {
        const fallback = spokenText(text);
        if(fallback) {
            const firstSentence = !response.spokenExpressionUsed;
            response.spokenExpressionUsed = true;
            pena.speech.say(fallback, pena.settings, () => {}, [], {
                controls: response.speechControls || null,
                userText: response.question || '',
                isAutomatic: Boolean(response.event),
                expressionEligible: firstSentence
            });
        }
        return;
    }
    const wantsLine = /\b(?:show|play|walk|line|variation|continuation)\b/i.test(response.question || '');
    for(let slideIdx = 0; slideIdx < slides.length; slideIdx++) {
        const slide = slides[slideIdx];
        const hasFollowingSlide = slideIdx < slides.length - 1 || Boolean(options.hasMoreSlides);
        const activeSlide = slide._response ? slide : attachSlideMeta(slide, response);
        if(!activeSlide.line && wantsLine && targetFen === response.fen) {
            const firstCue = compiled.cues?.find(c => c.references?.frames?.length);
            if(firstCue) activeSlide.line = followLine(response, activeSlide.text, context, firstCue, compiled);
        }
        const { text: spokenPhrase, pauseBefore } = spokenSlideText(activeSlide.text, activeSlide.positionFen || targetFen, context || activeSlide.text, compiled);
        if(!spokenPhrase.trim()) continue;
        const slideId = activeSlide.id;
        const firstSentence = !response.spokenExpressionUsed;
        response.spokenExpressionUsed = true;
        pena.speech.say(spokenPhrase, pena.settings, () => {}, [], {
            pauseBefore,
            controls: response.speechControls || null,
            userText: response.question || '',
            isAutomatic: Boolean(response.event),
            expressionEligible: firstSentence,
            onStart: () => {
                pena.aura?.wake();
                if(!narrationEnabled() || (pena.response !== response && pena.shown !== response)) return;
                if(!activeSlide.isDemo && !response.studyMode && pena.instance?.currentFen && pena.instance.currentFen !== response.fen) return;
                controller.onSentenceSpeechStart(activeSlide, { liveFen: response.fen });
            },
            onEnd: info => {
                if(pena.response !== response && pena.shown !== response && !info?.interrupted) return;
                // Hold the current preview board across the inter-sentence pause so it never flashes back to the live board before the next slide starts.
                const holdForNext = !info?.interrupted && (hasFollowingSlide || Boolean(pena.speech?.queue?.length));
                controller.onSentenceSpeechEnd(slideId, { holdMs: holdForNext ? 6000 : 0 });
            }
        });
    }
}

function streamSpeech(response, text) {
    if(!narrationEnabled()) return;
    const body = response.idle ? text : explanationBody(text);
    if(!response.speechControls && body.trim()) {
        response.speechControls = zonosControlsForText(body);
    }
    if(pena.spokenOffset && (!response.spokenText || !body.startsWith(response.spokenText))) {
        stopSpeech();
        response.spokenSlideCursor = 0;
    }
    if(response.idle) {
        if(pena.spokenOffset >= text.length) return;
        pena.spokenOffset = text.length;
        response.spokenText = text;
        const firstSentence = !response.spokenExpressionUsed;
        response.spokenExpressionUsed = true;
        pena.speech.say(spokenText(text), pena.settings, () => {}, [], {
            controls: response.speechControls || null,
            userText: response.question || '',
            isAutomatic: Boolean(response.event),
            expressionEligible: firstSentence
        });
        return;
    }
    if(body.length <= pena.spokenOffset) return;
    const start = pena.spokenOffset;
    pena.spokenOffset = body.length;
    response.spokenText = body;
    response.spokenSlideCursor ??= 0;
    const sentences = splitTeachingSentences(body.slice(start));
    for(const sentence of sentences) {
        const foundAt = body.indexOf(sentence.text, start + sentence.index);
        const end = (foundAt >= 0 ? foundAt : start + sentence.index) + sentence.text.length;
        const context = body.slice(0, end);
        let matchedSlide = null;
        if(Array.isArray(response.slides)) {
            const needle = sentence.text.trim();
            for(let i = response.spokenSlideCursor; i < response.slides.length; i++) {
                const candidate = response.slides[i];
                if(candidate && (candidate.text.trim() === needle || candidate.text.trim().includes(needle) || needle.includes(candidate.text.trim()))) {
                    matchedSlide = candidate;
                    response.spokenSlideCursor = i + 1;
                    break;
                }
            }
        }
        queueNarration(response, sentence.text, context, undefined, response.spokenCitations?.get(sentence.text) || [],
            matchedSlide ? { slide: matchedSlide } : {});
    }
}

function appendLinkedConceptTextApp(container, text, { excludeId = '', usedIds = null } = {}) {
    const raw = String(text || '');
    const hits = findExplainableTerms(raw, { excludeId });
    const filtered = usedIds ? hits.filter(h => !usedIds.has(h.id)) : hits;
    if(!filtered.length) {
        container.append(raw);
        return;
    }
    let cursor = 0;
    for(const hit of filtered) {
        if(usedIds) usedIds.add(hit.id);
        if(hit.start > cursor) container.append(raw.slice(cursor, hit.start));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pena-concept-term';
        btn.dataset.conceptId = hit.id;
        btn.dataset.termKind = hit.kind;
        btn.textContent = hit.text;
        btn.title = hit.kind === 'lesson'
            ? `${hit.title}: ${hit.summary} (Click to see on the board)`
            : `${hit.title}: ${hit.summary} (Click to explain)`;
        btn.addEventListener('click', event => {
            event.stopPropagation();
            if(hit.kind === 'lesson') {
                runPenaAction('CONCEPT_DEMOS', { conceptId: hit.demoId }).catch(failure);
            } else {
                runPenaAction('EXPLAIN_TERM', { termId: hit.id }).catch(failure);
            }
        });
        container.append(btn);
        cursor = hit.end;
    }
    if(cursor < raw.length) container.append(raw.slice(cursor));
}

function referenceSentence(response, text, context, cited = [], fen = response.analysisFen || response.fen, { slide = null, slideIndex = null } = {}) {
    const span = document.createElement('span');
    span.className = 'pena-sentence pena-slide-sentence';
    const compiled = teachingFor(response, text, context, fen, cited);
    const slideObj = slide || compileSentenceSlide(response, text, context, fen, cited, slideIndex, compiled);
    span.dataset.slideIndex = String(slideObj.index);
    span.dataset.slideId = slideObj.id;
    response.slideElements ??= new Map();
    response.slideElements.set(slideObj.id, span);
    response.slideElements.set(slideObj.index, span);

    const cues = compiled.cues.map(cue => ({ ...cue }));
    for(const mention of glossaryMentions(text)) {
        const resolution = compiled.mentions.find(item => item.kind === 'concept' && item.index === mention.index);
        if(resolution?.status === 'not board-specific') continue;
        const resolved = resolution?.status === 'resolved';
        const citation = cited.find(item => item.id.startsWith('D:') && item.fact.term === mention.term)
            || (!resolved && hasDemo(mention.term)
                ? { id: `D:${demoId(mention.term)}`, fact: { term: mention.term } } : null);
        const existing = cues.find(cue => cue.index < mention.end && cue.end > mention.index);
        const definition = glossary[mention.term].meaning;
        if(existing) { existing.demo ||= citation; existing.definition = definition; }
        else cues.push({ index: mention.index, end: mention.end, references: EMPTY_REFERENCES, demo: citation, definition,
            positionFen: fen, status: resolution?.status || 'unsupported' });
    }
    let end = 0;
    const linkedConceptIds = new Set();
    for(const cue of joinSentenceCues(text, bridgeLoneWords(text, cues))) {
        appendLinkedConceptTextApp(span, text.slice(end, cue.index), { usedIds: linkedConceptIds });
        const term = document.createElement('span');
        term.className = 'pena-reference';
        appendLinkedConceptTextApp(term, text.slice(cue.index, cue.end), { usedIds: linkedConceptIds });
        term.tabIndex = 0;
        const interactive = cue.demo || Object.values(cue.references).some(values => Array.isArray(values) && values.length);
        if(interactive) term.setAttribute('role', 'button');
        term.dataset.penaPosition = cue.positionFen || fen;
        term.dataset.penaResolution = cue.status || 'resolved';
        if(cue.demo) term.dataset.penaHasDemo = 'true';
        if(cue.definition) term.title = (cue.demo ? 'Example, not the live position: ' : '') + cue.definition;
        const showDemoOrCue = (preview = false, persistent = false) => {
            if(cue.demo && preview) {
                const matched = matchConceptDemoQuery(`what is ${cue.demo.fact.term}?`);
                const demoSlides = matched ? buildConceptDemoSlides(matched.id) : null;
                if(matched && demoSlides?.length) {
                    startConceptDemo(matched, demoSlides, {
                        fen: response.fen,
                        playerColor: response.playerColor || 'w',
                        question: `What is ${cue.demo.fact.term}?`,
                        instance: pena.instance
                    });
                    return;
                }
            }
            const demo = cue.demo && !response.event && preview;
            const line = preview || response.input && cue.positionFen !== fen
                ? followLine(response, text, context, cue, compiled) : null;
            if(response.input && !samePlacement(cue.positionFen, fen) && !line) return;
            const steps = demo ? demoSteps(cue.demo)
                : [{ references: cue.references, line, duration: 2400 }];
            playSteps(response, term.textContent, steps, persistent);
        };
        term.addEventListener('focus', () => {
            if(term.matches(':focus-visible')) ensureSlideController().onHoverSlide(slideObj);
        });
        term.addEventListener('blur', () => {
            const controller = ensureSlideController();
            if(pena.pinnedSlide && controller.getState().hoverSlide) {
                const pinned = pena.pinnedSlide;
                controller.clear('hover-restore');
                controller.activateSlide(pinned, { persistent: true, speechDriven: false, liveFen: pinned._response?.fen || null });
            } else {
                controller.onLeaveSlide();
            }
        });
        term.addEventListener('click', event => {
            if(cue.demo) {
                event.stopPropagation();
                showDemoOrCue(true, true);
            }
        });
        term.addEventListener('keydown', event => {
            if(event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if(cue.demo) showDemoOrCue(true, true);
            else pinBoardSlide(slideObj, response.fen);
        });
        span.append(term);
        end = cue.end;
    }
    appendLinkedConceptTextApp(span, text.slice(end), { usedIds: linkedConceptIds });

    // Click a sentence to pin/activate its verified slide on the board; hovering only shows a subtle CSS tint.
    span.addEventListener('click', event => {
        if(event.target.closest('.pena-concept-term, .pena-reference[data-pena-has-demo="true"]')) return;
        pinBoardSlide(slideObj, response.fen);
    });
    return span;
}

function renderChecks(assessments) {
    if(!assessments.length) {
        ui.checks.hidden = true;
        ui.checkSummary.replaceChildren();
        ui.checkList.replaceChildren();
        return;
    }
    const blocked = item => item.status === 'contradicted' || item.rejectedLine;
    const false_ = assessments.filter(blocked).length;
    const checked_ = assessments.filter(item => blocked(item)
        || item.status === 'verified' || item.status === 'screened' || item.moveChecks?.length).length;
    if(checked_ === 0 && false_ === 0) {
        ui.checks.hidden = true;
        ui.checkSummary.replaceChildren();
        ui.checkList.replaceChildren();
        return;
    }
    ui.checks.hidden = Boolean(pena.busy);
    const checked = document.createElement('span');
    checked.className = 'pena-check-count';
    checked.innerHTML = ICONS.checked;
    const checkedLabel = document.createElement('span');
    setPenaText(checkedLabel, 'checkedCount', { count: checked_ });
    checked.append(checkedLabel);
    ui.checkSummary.replaceChildren(checked);
    if(false_) {
        const removed = document.createElement('span');
        removed.className = 'pena-check-count';
        removed.innerHTML = ICONS.removed;
        const removedLabel = document.createElement('span');
        setPenaText(removedLabel, 'removedCount', { count: false_ });
        removed.append(removedLabel);
        ui.checkSummary.append(removed);
    }
    const caret = document.createElement('span');
    caret.className = 'pena-check-caret';
    caret.innerHTML = ICONS.checkChevron;
    ui.checkSummary.append(caret);
    ui.checkSummary.dataset.penaTitle = pena.settings?.penaCoaching !== false ? 'checksEnabled' : 'coachingUnchecked';
    ui.checkSummary.title = penaText(ui.checkSummary.dataset.penaTitle);
    ui.checkList.replaceChildren(...assessments.map(item => {
        const row = document.createElement('li');
        const wrong = Boolean(blocked(item));
        row.dataset.state = wrong ? 'removed' : item.shown ? 'shown' : 'skipped';
        row.textContent = item.source;
        const title = wrong || item.repairedTactic ? item.reason || 'contradictsBoard' : item.replacement
            ? 'replacedPick'
            : item.status === 'screened' ? 'checksEnabled'
                : item.shown ? item.moveChecks?.length ? 'moveChecked' : 'shown' : item.omitted || 'skipped';
        row.dataset.penaTitle = title;
        row.title = penaText(title);
        return row;
    }));
}

function chatEngine() {
    const verifier = () => {
        if(pena.settings?.penaCoaching === false) throw new DOMException('Chess coaching is off.', 'AbortError');
        return pena.verifier ??= new MoveEvaluator(true, 'stockfish-18-lite-single');
    };
    return {
        lines: (fen, options) => verifier().lines(fen, options),
        compare: (...args) => verifier().compare(...args)
    };
}

// The game so far, read for the chat.
const sameSquares = (a, b) => a.split(' ').slice(0, 4).join(' ') === b.split(' ').slice(0, 4).join(' ');
const samePlacement = (a, b) => a.split(' ')[0] === b.split(' ')[0];

function gameFens(instance, fen) {
    try { return [...readPenaPosition(penaPosition(fen, instance.gameStateHistory).command, fen).history, fen]; }
    catch { return [fen]; }
}

function playSteps(response, text, steps, persistent = false) {
    clearTimeout(pena.stepTimer);
    if(!steps.length) { clearBoard(true); return; }
    const lines = steps.some(step => step.line);
    const wait = step => step.duration;
    pena.stepsEnd = lines ? Date.now() + steps.reduce((total, step) => total + wait(step), 0) : 0;
    let index = 0;
    const next = () => {
        if(pena.shown !== response) return;
        if(index >= steps.length) {
            if(lines && !persistent) clearBoard();
            return;
        }
        const step = steps[index++];
        flash(response, text, step.references, step.duration, step.line, persistent);
        if(!persistent || index < steps.length) pena.stepTimer = setTimeout(next, wait(step));
    };
    next();
}

function chatSentenceContext(response, sentences, index) {
    const fenOf = sentence => sentence.analysisFen || response.analysisFen || response.fen;
    const fen = fenOf(sentences[index]);
    let start = index;
    while(start > 0 && fenOf(sentences[start - 1]) === fen) start--;
    return sentences.slice(start, index + 1).map(sentence => sentence.text.trim()).join(' ');
}

function renderChatAnswer(response, checked) {
    if(concealed() || (!response.studyMode && boardFen() !== response.fen)) return;
    pena.shown = response;
    pena.text = checked.text;
    response.slides = [];
    response.slideElements = new Map();
    response.spokenSlideCursor = 0;
    response.answerEl = ui.answer;
    const slides = compileDeckForSentences(response, checked.sentences, response.analysisFen || response.fen);
    ui.answer.hidden = !checked.text.trim();
    ui.answer.replaceChildren(...checked.sentences.flatMap((sentence, index) => {
        const context = chatSentenceContext(response, checked.sentences, index);
        const span = referenceSentence(response, markdownPlain(sentence.text).trim(), context, sentence.citations,
            sentence.analysisFen || response.analysisFen || response.fen, { slide: slides[index], slideIndex: index });
        return index ? [document.createTextNode(' '), span] : [span];
    }));
    scrollToTurn();
}

function stripForbiddenPunctuation(text) {
    return String(text || '')
        .replace(/\s*—\s*([A-Z])/g, '. $1')
        .replace(/\s*—\s*/g, ', ')
        .replace(/\s*·\s*/g, ', ')
        .replace(/,\s*,+/g, ',')
        .replace(/\.\s*\./g, '.')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

function speakChat(response, checked) {
    const fullText = String(checked?.text || '').trim();
    if(fullText && !response.speechControls) {
        response.speechControls = zonosControlsForText(fullText);
    }
    checked.sentences.forEach((sentence, index) => {
        const context = chatSentenceContext(response, checked.sentences, index);
        const analysisFen = sentence.analysisFen || response.analysisFen || response.fen;
        const slide = response.slides?.[index] || null;
        const hasMoreSlides = index < checked.sentences.length - 1;
        queueNarration(response, markdownPlain(sentence.text), context, analysisFen, sentence.citations,
            slide ? { slide, slideIndex: index, hasMoreSlides } : { slideIndex: index, hasMoreSlides });
    });
}

function resolveLiveCalibration(playerColor, instance = null) {
    const rawEngineElo = Number(instance?.pV?.engineElo ?? pena.settings?.engineElo);
    const engineEloHint = Number.isFinite(rawEngineElo) && rawEngineElo >= 600 && rawEngineElo <= 3200 ? rawEngineElo : null;
    if(!pena.eloCalibrator) pena.eloCalibrator = new LiveEloCalibrator();
    return pena.eloCalibrator.estimate({
        gameHistory: pena.gameArc?.entries || [],
        playerColor,
        skillLevel: pena.settings?.penaSkillLevel || 'auto',
        engineEloHint
    });
}

function finishMinimalChat(response, rawText, verifiedChecks = []) {
    const raw = stripForbiddenPunctuation(rawText);
    const withheld = false;
    const parts = sourceSentences(raw).map(s => String(s?.text ?? s ?? '').trim()).filter(Boolean);
    const sentences = (parts.length ? parts : (raw ? [raw] : [])).map(text => ({ text, status: 'screened', citations: [] }));
    const checked = { text: sentences.map(s => s.text).join(' ').trim(), sentences };
    pena.withheldMoveFen = withheld || response.keepMoveOffer ? response.fen : null;
    if(response.event && checked.text.trim()) {
        pena.recentVoice = [...(pena.recentVoice || []), checked.text.trim()].slice(-40);
    }
    pena.lastChat = { response, checked };
    pena.response = null;
    setBusy(false);
    ui.thinking.hidden = true;
    ui.raw.textContent = raw;
    renderChecks(Array.isArray(verifiedChecks) ? verifiedChecks : []);
    renderChatAnswer(response, checked);
    scrollToTurn(true);
    quietAnswer(response, withheld);
    setStatus(!checked.text.trim() ? (response.event ? '' : withheld ? 'moveHidden' : '') : '');
    if(narrationEnabled() && pena.shown === response) speakChat(response, checked);
}

async function startWorker() {
    stopWorker(false);
    if(!pena.enabled) {
        setState('unavailable');
        return;
    }
    pena.minimalMode = true;
    pena.canChat = true;
    pena.modelId = 'pena-knowledge-pack-v1';
    pena.setupAction = null;
    ui.status.classList.remove('is-error', 'is-setup');
    setStatus('');
    setState('ready');
    ensureKnowledgePackLoaded().catch(err => console.warn('[Pena Knowledge Pack]', err));
    pena.fen = null;
    tick();
}

function failWorker(error) {
    failure(error);
}

function stopWorker(resetState = true) {
    cancel();
    pena.verifier?.terminate();
    pena.verifier = null;
    pena.canChat = false;
    pena.minimalMode = false;
    pena.browserLoading = false;
    ui.status.classList.remove('is-error', 'is-setup');
    pena.setupAction = null;
    ui.thinking.hidden = true;
    if(resetState) setState('off');
}

const PAUSED_TABS = 6, PAUSED_FOR = 30 * 60 * 1000;

// Leaving a tab, or losing its connection, puts its chat aside instead of throwing it away.
function pauseChat(instance) {
    if(!instance?.instanceID || !pena.fen) return;
    const log = [...ui.log.children].filter(node => node !== ui.status && node !== ui.chatSuggestions && node.textContent.trim());
    pena.paused.delete(instance.instanceID);
    pena.paused.set(instance.instanceID, { domain: instance.domain, at: Date.now(), fen: pena.fen, previousFen: pena.previousFen,
        settings: pena.settings, game: pena.game, lastChat: pena.lastChat,
        
        recentVoice: pena.recentVoice,
        debriefShownForGame: Boolean(pena.debriefShownForGame),
        lastTurnRecord: pena.lastTurnRecord, lastActionId: pena.lastActionId,
        log, fens: gameFens(instance, pena.fen) });
    while(pena.paused.size > PAUSED_TABS) pena.paused.delete(pena.paused.keys().next().value);
}

// The same tab coming back with the same game gets its chat back. A board that didn't change gets no new comment.
function resumeChat(instance, fen) {
    const saved = pena.paused.get(instance.instanceID);
    pena.paused.delete(instance.instanceID);
    if(!saved || saved.domain !== instance.domain || Date.now() - saved.at > PAUSED_FOR) return false;
    const same = sameSquares(saved.fen, fen), fens = gameFens(instance, fen);
    const continues = saved.fens.length <= fens.length && saved.fens.every((item, index) => sameSquares(item, fens[index]));
    if(!continues && !(same && fens.length === 1)) return false;
    Object.assign(pena, { previousFen: saved.previousFen, settings: saved.settings,
        game: saved.game, lastChat: saved.lastChat, welcomePending: false,
        
        recentVoice: saved.recentVoice || [],
        
        lastTurnRecord: saved.lastTurnRecord || null, lastActionId: saved.lastActionId || '',
        debriefShownForGame: Boolean(saved.debriefShownForGame) });
    ui.log.replaceChildren(ui.status, ...saved.log, ui.turn, ui.chatSuggestions);
    scrollToTurn();
    renderAdaptiveQuickRow();
    if(!same) return false;
    pena.fen = pena.previousFen = fen;
    if(pena.state === 'ready') setStatus('');
    return true;
}

function attach(instance) {
    clearAutoDebriefTimer();
    cancel();
    clearBoard();
    pauseChat(pena.instance);
    pena.instance = instance;
    pena.studyBoard = null;
    pena.fen = null;
    pena.playerColor = null;
    pena.previousFen = null;
    pena.withheldMoveFen = null;
            pena.game = null;
    pena.lastChat = null;
        pena.recentVoice = [];
                    pena.newPatternGame = false;
    pena.gameArc = new GameArcTracker();
    pena.debriefShownForGame = false;
    pena.gameResultRecorded = false;
    pena.lastSpokenPly = -10;
    pena.recentAutoThreats = [];
    pena.emotionWindow = createEmotionWindow();
        pena.lastTurnRecord = null;
    pena.lastActionId = '';
    pena.whatIfFilter = 'all';
        pena.phraseSelector.reset();
    pena.idleApp = null;
    resetAnswer();
    ui.log.replaceChildren(ui.status, ui.turn, ui.chatSuggestions);
    syncInputSurface();
    if(!instance) {
        pena.teacher = null;
        pena.variation = null;
        if(pena.state === 'ready') setStatus('openMatch');
        return;
    }
    pena.teacher = new PenaTeacher(instance);
    pena.variation = new PenaVariation(instance, () => Boolean(pena.settings?.penaTeacher || pena.activeDemo), () => 6000);
    pena.teacher.showVariation = (frames, index, before) => {
        if(!pena.instance?.instanceElem?.querySelector('.chessboard-components > .chessground-x')) {
            return pena.instance?.BoardDrawer || null;
        }
        return pena.variation.show(frames, pena.fen, index, before);
    };
    pena.variation.actions?.querySelector('[data-close]')?.addEventListener('click', () => {
        if(pena.activeDemo) exitConceptDemo({ smooth: true });
    });
    pena.variation.actions?.querySelectorAll('[data-step]')?.forEach(button => {
        button.addEventListener('click', () => {
            if(!pena.activeDemo) return;
            const session = pena.activeDemo;
            const nextIdx = Math.max(0, Math.min(session.slides.length - 1, pena.variation.index));
            if(session.speaking) {
                session.speaking = false;
                stopSpeech();
            }
            ensureSlideController().activateSlide(session.slides[nextIdx], { persistent: true, speechDriven: false, liveFen: session.liveFen });
        });
    });
}

function maybeShowWelcomeGreeting({ speak = true } = {}) {
    if(!pena.welcomePending || !pena.enabled || concealed() || !ui?.log || !ui?.turn) return;
    if(pena.shown || pena.response || ui.log.querySelector('.pena-message:not(.pena-welcome):not([hidden])')) {
        pena.welcomePending = false;
        return;
    }
    const waitingForZonos = pena.settings?.penaSpeech === 'neural'
        && pena.readAloud
        && !pena.speechUnavailable
        && !pena.speech?.zonosReady
        && !pena.speech?.gpuFallback;
    if(waitingForZonos) return;

    pena.welcomePending = false;
    ui.log.querySelectorAll('.pena-welcome').forEach(node => node.remove());
    const text = buildDynamicWelcome(readLocalMatchStats());
    const greeting = document.createElement('div');
    greeting.className = 'pena-message pena-message-assistant pena-welcome';
    greeting.textContent = text;
    ui.log.insertBefore(greeting, ui.turn);
    scrollToTurn(true);
    if(speak && narrationEnabled()) {
        pena.aura?.wake();
        pena.speech?.say(spokenText(text), pena.settings, () => {}, [], {
            isWelcome: true,
            expressionEligible: true,
            controls: zonosControlsForText(text)
        });
    }
}

// A fresh start: every message and everything Pena remembers from this chat is dropped.
function clearChat() {
    cancel();
    closeAllQuickDrawers();
        if(!pena.instance || pena.instance.idle) pena.studyBoard = null;
        pena.lastChat = null;
        pena.recentVoice = [];
        pena.paused.clear();
    pena.withheldMoveFen = null;
    pena.lastTurnRecord = null;
    pena.lastActionId = '';
        pena.phraseSelector.reset();
    resetAnswer();
    ui.log.replaceChildren(ui.status, ui.turn, ui.chatSuggestions);
    pena.chatBottomPad = 0;
    ui.log.style.paddingBottom = '';
    pena.welcomePending = false;
    syncChatScrollFade();
    syncInputSurface();
    scrollToTurn(true);
    notice('');
    if(pena.state === 'ready') setStatus(pena.instance ? '' : 'openMatch');
}

async function gatherFastTopLines(instance, targetFen, { needMultiPv = false, timeoutMs = 850 } = {}) {
    const out = [];
    // 1. Check active instance's already-calculated bestMoves if they match targetFen!
    if(instance && instance.currentFen === targetFen && Array.isArray(instance.lastBestMoves)) {
        for(const m of instance.lastBestMoves) {
            const uci = m?.playerUci || (Array.isArray(m?.player) ? m.player.join('') : '');
            if(!uci) continue;
            out.push({
                firstMoveUci: uci,
                cp: Number.isFinite(m?.cp) ? m.cp : null,
                mate: Number.isFinite(m?.mate) ? m.mate : null,
                pvUci: Array.isArray(m?.pv) && m.pv.length ? m.pv : [uci]
            });
        }
    }
    if(out.length >= (needMultiPv ? 2 : 1) && Number.isFinite(out[0]?.cp)) {
        return out;
    }

    // 2. Check 440,000-entry pre-computed Zobrist Opening & Trap Atlas (< 0.02 ms) — chain up to 3 plies!
    const atlas = lookupOpeningAtlas(targetFen);
    if(atlas?.bestUci && atlas.sfVerified && (!needMultiPv || atlas.secondUci)) {
        const pvChain = [atlas.bestUci];
        try {
            const simPv = new Chess(targetFen);
            const mv1 = simPv.move({ from: atlas.bestUci.slice(0, 2), to: atlas.bestUci.slice(2, 4), promotion: atlas.bestUci[4] || undefined });
            if (mv1) {
                for (let step = 0; step < 2; step++) {
                    const nxt = lookupOpeningAtlas(simPv.fen());
                    if (!nxt?.bestUci) break;
                    const nxtMv = simPv.move({ from: nxt.bestUci.slice(0, 2), to: nxt.bestUci.slice(2, 4), promotion: nxt.bestUci[4] || undefined });
                    if (!nxtMv) break;
                    pvChain.push(nxt.bestUci);
                }
            }
        } catch {}
        const atlasLines = [{ firstMoveUci: atlas.bestUci, cp: atlas.evalCp, mate: null, pvUci: pvChain }];
        if(atlas.secondUci) {
            atlasLines.push({ firstMoveUci: atlas.secondUci, cp: atlas.evalCp !== null ? atlas.evalCp - 18 : null, mate: null, pvUci: [atlas.secondUci] });
        }
        return atlasLines;
    }

    // 3. Query fast local Stockfish 18 Lite verifier with tight timeout race
    try {
        const enginePromise = chatEngine().lines(targetFen, { depth: 10, multipv: needMultiPv ? 3 : 2 });
        const rawLines = await Promise.race([
            enginePromise,
            new Promise(resolve => setTimeout(() => resolve(null), timeoutMs))
        ]);
        if(Array.isArray(rawLines) && rawLines.length > 0) {
            return rawLines.map(l => ({
                firstMoveUci: l.uci || l.pv?.[0] || l.moves?.[0] || '',
                cp: Number.isFinite(l.cp) ? l.cp : (Number.isFinite(l.score?.cp) ? l.score.cp : null),
                mate: Number.isFinite(l.mate) ? l.mate : (Number.isFinite(l.score?.mate) ? l.score.mate : null),
                pvUci: l.pv || l.moves || (l.uci ? [l.uci] : [])
            })).filter(l => l.firstMoveUci);
        }
    } catch {}

    return out;
}

async function gatherMoveEvalOracle(analysisFen, moveUci, timeoutMs = 650) {
    const b = safeChess(analysisFen);
    if(!b) return null;
    const mv = resolveMove(b, moveUci);
    if(!mv) return null;
    b.move(mv);
    if(b.in_checkmate()) return { playedCp: 10000, playedMate: 1, refutUci: '' };
    if(b.in_stalemate() || b.in_draw()) return { playedCp: 0, playedMate: null, refutUci: '' };
    try {
        const oppLines = await Promise.race([
            chatEngine().lines(b.fen(), { depth: 8, multipv: 1 }),
            new Promise(resolve => setTimeout(() => resolve(null), timeoutMs))
        ]);
        const top = Array.isArray(oppLines) ? oppLines[0] : null;
        if(!top) return null;
        const oppCp = Number.isFinite(top.cp) ? top.cp : (Number.isFinite(top.score?.cp) ? top.score.cp : null);
        const oppMate = Number.isFinite(top.mate) ? top.mate : (Number.isFinite(top.score?.mate) ? top.score.mate : null);
        return {
            playedCp: oppCp !== null ? -oppCp : null,
            playedMate: oppMate !== null ? -oppMate : null,
            refutUci: top.uci || top.pv?.[0] || top.moves?.[0] || '',
            refutPvUci: Array.isArray(top.pvUci) ? top.pvUci : (Array.isArray(top.pv) ? top.pv : (Array.isArray(top.moves) ? top.moves : (top.uci ? [top.uci] : [])))
        };
    } catch {
        return null;
    }
}

function presentChipEngineReply(response, result) {
    pena.welcomePending = false;
    ui.log?.querySelectorAll('.pena-welcome').forEach(node => node.remove());
    const raw = stripForbiddenPunctuation(result.text || '');
    const parts = sourceSentences(raw).map(s => String(s?.text ?? s ?? '').trim()).filter(Boolean);
    const sentences = (parts.length ? parts : (raw ? [raw] : [])).map(text => ({ text, status: 'verified', citations: [] }));
    const checked = { text: sentences.map(s => s.text).join(' ').trim(), sentences };

    // Convert verified predicates into honest `checked` assessments (hidden automatically when 0!)
    const verifiedAssessments = (result.checkedPredicates || []).map(fact => ({
        status: 'verified',
        shown: true,
        source: fact
    }));

    if(result.visual) {
        const anchorBoard = safeChess(result.analysisFen || response.fen || '');
        const meColor = response.playerColor || 'w';
        const mappedArrows = (result.visual.arrows || []).map(([from, to], idx) => {
            const moverColor = anchorBoard?.get(from)?.color;
            const role = (moverColor && moverColor !== meColor) ? 'threat' : (idx === 0 ? 'move' : 'plan');
            return { from, to, role };
        });
        response.visualAnchors = {
            primaryMove: mappedArrows.find(a => a.role === 'move') || null,
            arrows: mappedArrows,
            squares: result.visual.squares || []
        };
    }

    pena.lastTurnRecord = result.turnRecord || null;
    pena.lastActionId = result.actionId || '';
    pena.lastChat = { response, checked };
    pena.response = null;
    setBusy(false);
    ui.thinking.hidden = true;
    ui.raw.textContent = raw;
    renderChecks(verifiedAssessments);
    renderChatAnswer(response, checked);
    setStatus('');
    renderAdaptiveQuickRow();
    scrollToTurn(true);
    if(ui.whatIfDrawer && !ui.whatIfDrawer.hidden) renderWhatIfDrawer();

    // Prepare optional variation line payload for Slide 1 / silent mode.
    let linePayload = null;
    if(pena.settings?.penaTeacher && !concealed() && pena.teacher && pena.instance && pena.instance.currentFen === response.fen) {
        if(result.visual?.variationUcis?.length >= 2) {
            const sim = safeChess(result.analysisFen || response.fen);
            if(sim && sim.fen() === response.fen) {
                const frames = [];
                for(const u of result.visual.variationUcis) {
                    const beforeF = sim.fen();
                    const mv = resolveMove(sim, u);
                    if(!mv) break;
                    sim.move(mv);
                    frames.push({ fen: sim.fen(), beforeFen: beforeF, san: mv.san, from: mv.from, to: mv.to });
                }
                if(frames.length >= 2) linePayload = { frames, index: frames.length - 1, before: false };
            }
        }
        if(linePayload && response.slides?.[0] && !response.slides[0].line) {
            response.slides[0].line = linePayload;
        }
    }

    const willSpeak = narrationEnabled() && pena.shown === response;
    if(willSpeak) {
        // Wait for Slide 1's speech onStart so text highlight and board visuals appear together without an abrupt pre-speech flash.
        clearBoard();
        speakChat(response, checked);
    } else if(pena.settings?.penaTeacher && !concealed() && pena.teacher && pena.instance && pena.instance.currentFen === response.fen) {
        const firstSlide = response.slides?.find(s =>
            s?.references?.moves?.length || s?.references?.squares?.length
            || s?.references?.zones?.length || s?.references?.files?.length
            || s?.references?.ranks?.length || s?.references?.diagonals?.length
            || s?.line
        ) || response.slides?.[0] || null;
        if(firstSlide) {
            const controller = ensureSlideController();
            controller.activateSlide(firstSlide, { persistent: true, speechDriven: false, liveFen: response.fen });
        } else {
            const arrows = result.visual?.arrows || [];
            const squares = result.visual?.squares || [];
            if(arrows.length || squares.length || linePayload) {
                flash(
                    response,
                    checked.text,
                    { ...EMPTY_REFERENCES, moves: arrows, squares },
                    2800,
                    linePayload,
                    false,
                    { replace: true }
                );
            }
        }
    }
}

async function onPosition(fen) {
    clearAutoDebriefTimer();
    exitConceptDemo({ clearController: false, clearVisuals: false });
    closeAllQuickDrawers();
    pena.slideController?.onBoardPositionChanged(fen);
    const instance = pena.instance;
    const previousFen = pena.previousFen;
    pena.previousFen = fen;
    pena.withheldMoveFen = null;
    pena.lastActionId = '';
    cancel();
    const revision = pena.requestRevision;
    resetAnswer();
    if(previousFen && !sameSquares(previousFen, fen)
        && sameSquares(fen, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')) {
        recordCompletedGameForSession({ playerColor: pena.gameArc?.playerColor || 'w' });
        pena.game = pena.lastChat = null;
        if(!pena.instance || pena.instance.idle) pena.studyBoard = null;
        pena.recentVoice = [];
        pena.gameArc = new GameArcTracker();
        pena.lastAutoCommentPly = -99;
        pena.debriefShownForGame = false;
        pena.gameResultRecorded = false;
        pena.emotionWindow = createEmotionWindow();
        pena.lastTurnRecord = null;
        pena.lastActionId = '';
        pena.phraseSelector.reset();
        ui.log.replaceChildren(ui.status, ui.turn, ui.chatSuggestions);
        pena.chatBottomPad = 0;
        ui.log.style.paddingBottom = '';
    }
    if((pena.state !== 'ready' && !pena.minimalMode) || concealed()) return;
    setStatus('');
    if(instance.detectedChessVariant && !/^(?:chess|standard)$/i.test(instance.detectedChessVariant)) {
        setStatus('standardOnly');
        return;
    }
    await ensureKnowledgePackLoaded().catch(() => {});
    const settings = await getPenaPreferences(instance.instanceID);
    const playerColor = await resolvePenaPlayerColor(instance);
    if(pena.requestRevision !== revision || pena.fen !== fen || pena.instance !== instance || boardFen() !== fen) return;
    pena.playerColor = playerColor;
    pena.settings = settings;
    const turn = fen.split(' ')[1];
    pena.emotionWindow ??= createEmotionWindow();
    if(turn === playerColor) {
        pena.emotionWindow.playerTurnStartedAt = Date.now();
    }
    pena.gameArc ??= new GameArcTracker({ playerColor });
    pena.gameArc.playerColor = playerColor === 'b' ? 'b' : 'w';
    const played = previousFen ? findPlayedMove(previousFen, fen) : null;
    const gameEnd = detectFinishedGameResult(fen);
    if(!gameEnd.over && (pena.debriefShownForGame || pena.gameResultRecorded)) {
        pena.debriefShownForGame = false;
        pena.gameResultRecorded = false;
    }

    syncGameArcFromHistory(instance, fen, playerColor, {
        skipLast: Boolean(played && played.color === playerColor && !gameEnd.over)
    });
    if(gameEnd.over) {
        recordCompletedGameForSession({ gameEnd, playerColor });
    }
    if(played && pena.gameArc.entries.at(-1)?.fen !== fen) {
        pena.gameArc.recordPly({
            beforeFen: previousFen,
            fen,
            uci: played.from + played.to + (played.promotion || ''),
            san: played.san,
            color: played.color
        });
    }
    renderAdaptiveQuickRow();

    if(pena.settings.penaOnlyWhenAsked) {
        setStatus('');
        return;
    }

    // 1. Automatic End-of-Game Interactive Historical Review once per finished match (>= 6 plies).
    if(gameEnd.over && !pena.debriefShownForGame && (pena.gameArc?.entries?.length || 0) >= 6) {
        clearAutoDebriefTimer();
        pena.autoDebriefTimer = setTimeout(() => {
            pena.autoDebriefTimer = null;
            if(!pena.enabled || concealed() || pena.debriefShownForGame || pena.settings?.penaOnlyWhenAsked) return;
            if(pena.requestRevision !== revision || pena.fen !== fen || pena.instance !== instance || boardFen() !== fen) return;
            pena.debriefShownForGame = true;
            triggerGameReview({ fen, playerColor, instance, isAutomatic: true, gameResult: gameEnd }).catch(failure);
        }, AUTO_DEBRIEF_DELAY_MS);
        return;
    }

    // 2. Selective, Zero-Wolf-Crying Automatic Alert (ONLY fires on genuine blunders or hanging tactical gifts!)
    if(!played || !previousFen) return;
    const prevTopLines = await gatherFastTopLines(instance, previousFen, { needMultiPv: false, timeoutMs: 450 });
    const currTopLines = await gatherFastTopLines(instance, fen, { needMultiPv: true, timeoutMs: 650 });
    if(pena.requestRevision !== revision || pena.fen !== fen || boardFen() !== fen) return;

    const prevSide = previousFen.split(' ')[1];
    const currSide = fen.split(' ')[1];
    const prevRawCp = prevTopLines[0]?.cp ?? null;
    const currRawCp = currTopLines[0]?.cp ?? null;
    const prevPlayerCp = Number.isFinite(prevRawCp) ? (prevSide === playerColor ? prevRawCp : -prevRawCp) : null;
    const currPlayerCp = Number.isFinite(currRawCp) ? (currSide === playerColor ? currRawCp : -currRawCp) : null;

    // Update last gameArc entry via updateEntryEval so deltaCp, winProb, wpLoss & turningPoints stay synchronized!
    pena.gameArc.updateEntryEval(fen, {
        evalCp: Number.isFinite(currPlayerCp) ? currPlayerCp : null,
        prevEvalCp: Number.isFinite(prevPlayerCp) ? prevPlayerCp : null,
        bestUci: prevTopLines[0]?.firstMoveUci || ''
    });
    if(played?.color === playerColor && Number.isFinite(prevPlayerCp) && Number.isFinite(currPlayerCp)) {
        pena.eloCalibrator?.recordMove?.({ evalBefore: prevPlayerCp, evalAfter: currPlayerCp });
    }
    const autoCal = resolveLiveCalibration(playerColor, instance);

    const currentPly = pena.gameArc?.entries?.length || 0;
    const pliesSinceLastAuto = currentPly - (Number.isFinite(pena.lastAutoCommentPly) ? pena.lastAutoCommentPly : -99);
    const alertResult = evaluateSelectiveAutoAlert({
        fen,
        beforeFen: previousFen,
        playerColor,
        playedMove: played,
        prevEvalCp: prevPlayerCp,
        currEvalCp: currPlayerCp,
        prevBestUci: prevTopLines[0]?.firstMoveUci || '',
        topLines: currTopLines,
        chattiness: pena.settings?.penaChattiness || 'normal',
        pliesSinceLastAuto,
        gameHistory: pena.gameArc?.entries || [],
        playerElo: autoCal.elo,
        eloBand: autoCal.eloBand,
        phraseSelector: pena.phraseSelector
    });
    if(!alertResult) return;
    pena.lastAutoCommentPly = currentPly;

    const response = {
        chatId: crypto.randomUUID(),
        fen,
        analysisFen: fen,
        beforeFen: previousFen,
        playerColor,
        event: true,
        hideMoves: false
    };
    presentChipEngineReply(response, {
        ok: true,
        actionId: 'AUTO_ALERT',
        fen,
        analysisFen: fen,
        text: alertResult.text,
        checkedPredicates: alertResult.checkedPredicates,
        visual: { arrows: alertResult.arrows || [], squares: alertResult.squares || [], variationUcis: alertResult.variationUcis || [] },
        turnRecord: alertResult.turnRecord
    });
}

function startConceptDemo(demoMeta, rawSlides, { fen, playerColor = 'w', question = '' } = {}) {
    const controller = ensureSlideController();
    exitConceptDemo({ clearController: false, clearVisuals: false });
    const liveFen = pena.instance?.currentFen || fen;
    const response = {
        chatId: crypto.randomUUID(),
        fen: liveFen,
        analysisFen: liveFen,
        playerColor,
        question,
        chat: true,
        isDemo: true,
        demoId: demoMeta.id,
        answerEl: ui.answer
    };
    const demoFrames = rawSlides.map((s, idx) => ({
        fen: s.fen,
        beforeFen: s.beforeFen || s.fen,
        san: `${s.title} (${idx + 1}/${s.total})${s.moveSan ? `: ${s.moveSan}` : ''}`,
        from: s.highlightFrom || (idx > 0 && rawSlides[idx - 1].moveUci ? rawSlides[idx - 1].moveUci.slice(0, 2) : undefined),
        to: s.highlightTo || (idx > 0 && rawSlides[idx - 1].moveUci ? rawSlides[idx - 1].moveUci.slice(2, 4) : undefined),
        demo: true
    }));
    const session = {
        id: response.chatId,
        demo: demoMeta,
        response,
        slides: [],
        currentIndex: 0,
        shownSlideIndex: -1,
        answerEl: ui.answer,
        pillButtons: [],
        sentenceSpans: [],
        prevBtn: null,
        nextBtn: null,
        liveFen,
        speaking: false
    };
    session.slides = rawSlides.map((s, idx) => ({
        ...s,
        id: `${response.chatId}:demo-${idx}`,
        index: idx,
        total: rawSlides.length,
        text: s.spokenText,
        positionFen: s.fen,
        line: { frames: demoFrames, index: idx, before: false },
        _response: response,
        _answerEl: ui.answer,
        _demoSession: session
    }));

    const activateDemoSlide = (targetIdx, { fromSpeech = false } = {}) => {
        const clamped = Math.max(0, Math.min(session.slides.length - 1, targetIdx));
        if(fromSpeech && session.shownSlideIndex === clamped && pena.variation?.isVisible?.()) return;
        const currentLive = pena.instance?.currentFen || session.liveFen;
        session.liveFen = currentLive;
        session.response.fen = currentLive;
        session.response.analysisFen = currentLive;
        if(!fromSpeech && session.speaking) {
            session.speaking = false;
            stopSpeech();
        }
        session.shownSlideIndex = clamped;
        pena.activeDemo = session;
        if(fromSpeech) {
            controller.onSentenceSpeechStart(session.slides[clamped], { liveFen: currentLive });
        } else {
            controller.activateSlide(session.slides[clamped], { persistent: true, speechDriven: false, liveFen: currentLive });
        }
    };

    const fullText = session.slides.map(s => s.spokenText).join(' ');
    pena.activeDemo = session;
    pena.shown = response;
    pena.response = null;
    pena.text = fullText;
    setBusy(false);
    ui.thinking.hidden = true;
    ui.raw.textContent = fullText;
    renderChecks([]);
    setStatus('');

    const prose = document.createElement('div');
    prose.className = 'pena-demo-prose';
    session.slides.forEach((slide, idx) => {
        if(idx) prose.append(document.createTextNode(' '));
        const sentenceSpan = document.createElement('span');
        sentenceSpan.className = 'pena-sentence pena-slide-sentence pena-demo-sentence';
        sentenceSpan.dataset.slideIndex = String(idx);
        sentenceSpan.dataset.slideId = slide.id;
        sentenceSpan.textContent = String(slide.spokenText || '').trim();
        sentenceSpan.addEventListener('click', () => activateDemoSlide(idx));
        session.sentenceSpans.push(sentenceSpan);
        prose.append(sentenceSpan);
    });

    const controls = document.createElement('div');
    controls.className = 'pena-concept-demo-controls';
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', penaText('conceptDemoSlidesLabel', { title: demoMeta.title }));

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'pena-demo-pill pena-demo-nav';
    prevBtn.dataset.demoNav = 'prev';
    const prevLabel = penaText('conceptDemoPrev');
    prevBtn.setAttribute('aria-label', prevLabel);
    prevBtn.title = prevLabel;
    prevBtn.innerHTML = ICONS.chevronLeft;
    prevBtn.addEventListener('click', () => activateDemoSlide(session.currentIndex - 1));
    session.prevBtn = prevBtn;
    controls.append(prevBtn);

    const steps = document.createElement('div');
    steps.className = 'pena-demo-steps';
    steps.addEventListener('wheel', event => {
        if(steps.scrollWidth <= steps.clientWidth) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if(!delta) return;
        event.preventDefault();
        steps.scrollLeft += delta;
    }, { passive: false });

    session.slides.forEach((slide, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'pena-demo-pill';
        pill.dataset.slideIndex = String(idx);
        pill.setAttribute('aria-pressed', String(idx === 0));
        const slideTitle = penaText('conceptDemoSlide', { current: idx + 1, total: session.slides.length });
        pill.textContent = String(idx + 1);
        pill.title = slideTitle;
        pill.setAttribute('aria-label', slideTitle);
        pill.addEventListener('click', () => activateDemoSlide(idx));
        session.pillButtons.push(pill);
        steps.append(pill);
    });
    controls.append(steps);

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'pena-demo-pill pena-demo-nav';
    nextBtn.dataset.demoNav = 'next';
    const nextLabel = penaText('conceptDemoNext');
    nextBtn.setAttribute('aria-label', nextLabel);
    nextBtn.title = nextLabel;
    nextBtn.innerHTML = ICONS.chevronRight;
    nextBtn.addEventListener('click', () => activateDemoSlide(session.currentIndex + 1));
    session.nextBtn = nextBtn;
    controls.append(nextBtn);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'pena-demo-pill pena-demo-back';
    backBtn.dataset.demoBack = 'true';
    const exitLabel = penaText('conceptDemoExit');
    backBtn.innerHTML = ICONS.backToBoard;
    backBtn.title = exitLabel;
    backBtn.setAttribute('aria-label', exitLabel);
    backBtn.addEventListener('click', () => {
        exitConceptDemo({ smooth: true });
        backBtn.innerHTML = ICONS.check;
        backBtn.classList.add('is-confirmed');
        clearTimeout(backBtn._confirmTimer);
        backBtn._confirmTimer = setTimeout(() => {
            backBtn.innerHTML = ICONS.backToBoard;
            backBtn.classList.remove('is-confirmed');
        }, 1200);
    });
    controls.append(backBtn);

    ui.answer.hidden = false;
    ui.answer.replaceChildren(prose, controls);
    scrollToTurn(true);

    const willSpeak = narrationEnabled();
    session.speaking = willSpeak;

    let queuedSpeechCount = 0;
    if(willSpeak) {
        session.slides.forEach((slide, idx) => {
            const { text: spokenPhrase, pauseBefore } = spokenSlideText(slide.spokenText, slide.fen, slide.spokenText);
            if(!spokenPhrase.trim()) return;
            queuedSpeechCount++;
            pena.speech.say(spokenPhrase, pena.settings, () => {}, [], {
                pauseBefore,
                onStart: () => {
                    if(pena.activeDemo !== session) return;
                    activateDemoSlide(idx, { fromSpeech: true });
                },
                onEnd: info => {
                    if(pena.activeDemo !== session) return;
                    if(info?.interrupted) {
                        session.speaking = false;
                        return;
                    }
                    if(idx === 0 && session.shownSlideIndex < 0) {
                        activateDemoSlide(0, { fromSpeech: false });
                    }
                    if(idx === session.slides.length - 1) {
                        session.speaking = false;
                    }
                }
            });
        });
    }
    if(!willSpeak || queuedSpeechCount === 0) {
        session.speaking = false;
        activateDemoSlide(0, { fromSpeech: false });
    }
}

async function triggerGameReview({ fen, playerColor, instance, isAutomatic = false, gameResult = null } = {}) {
    const response = {
        chatId: crypto.randomUUID(),
        fen,
        analysisFen: fen,
        playerColor,
        event: isAutomatic,
        debrief: true,
        hideMoves: false
    };
    const { debrief, fallbackText } = buildGameDebriefPayload({
        fen,
        playerColor,
        question: 'Review my game so far and point out the key turning point.',
        isAutomatic,
        instance,
        result: gameResult
    });
    pena.lastActionId = 'GAME_REVIEW';
    renderAdaptiveQuickRow();
    if(debrief?.tooEarly) {
        const clean = stripForbiddenPunctuation(debrief.summary || 'No moves have been played yet. Play a few moves first, then click "Review game" to walk through the key moments.');
        finishMinimalChat(response, clean, []);
        return;
    }
    if(Array.isArray(debrief?.reviewSlides) && debrief.reviewSlides.length >= 1
        && instance && !instance.idle
        && instance.instanceElem?.querySelector('.chessboard-components > .chessground-x')) {
        startConceptDemo({ id: 'game_review', title: 'Game Review' }, debrief.reviewSlides, {
            fen,
            playerColor,
            question: 'Review game'
        });
        return;
    }
    const clean = stripForbiddenPunctuation(fallbackText || 'Play a few more moves first so there are real turning points to review.');
    finishMinimalChat(response, clean, []);
}

async function runPenaAction(actionId, { moveUci = '', moveSan = '', conceptId = '', termId = '' } = {}) {
    const liveInstance = askBoard();
    const studyMode = Boolean((!liveInstance?.currentFen || liveInstance.idle) && pena.studyBoard?.fen);
    const instance = studyMode
        ? {
            instanceID: 'pena-study',
            domain: 'study',
            currentFen: pena.studyBoard.fen,
            gameStateHistory: [],
            boardState: { playerColor: pena.studyBoard.playerColor },
            idle: false,
            getPlayerColor: async () => pena.studyBoard.playerColor
        }
        : liveInstance;
    const fen = studyMode ? pena.studyBoard.fen : instance?.currentFen;
    if(!fen || (instance?.idle && !studyMode)) {
        notice('matchRequired');
        return;
    }

    // UI drawer toggles (`WHAT_IF_PICKER` and `CONCEPT_DEMOS` without a chosen conceptId)
    if(actionId === 'WHAT_IF_PICKER') {
        const willOpen = Boolean(ui.whatIfDrawer?.hidden);
        closeAllQuickDrawers();
        if(willOpen && ui.whatIfDrawer) {
            ui.whatIfDrawer.hidden = false;
            renderWhatIfDrawer();
            ui.window?.querySelectorAll('[data-chip-action="WHAT_IF_PICKER"]').forEach(b => b.setAttribute('aria-expanded', 'true'));
        }
        return;
    }
    if(actionId === 'CONCEPT_DEMOS' && !conceptId) {
        const willOpen = Boolean(ui.conceptsDrawer?.hidden);
        closeAllQuickDrawers();
        if(willOpen && ui.conceptsDrawer) {
            renderConceptsDrawer();
            ui.conceptsDrawer.hidden = false;
            ui.quickBar?.querySelectorAll('[data-chip-action="CONCEPT_DEMOS"]').forEach(b => b.setAttribute('aria-expanded', 'true'));
        }
        return;
    }

    closeAllQuickDrawers();
    const keepPreview = Boolean(actionId === 'CONCEPT_DEMOS' && conceptId);
    cancel('', { keepAnalysis: true, keepPreview });
    const revision = pena.requestRevision;
    resetAnswer();

    const meta = CHIP_CATALOG[actionId];
    const demoMeta = conceptId ? getConceptDemo(conceptId) : null;
    const glossaryMeta = (actionId === 'EXPLAIN_TERM' && termId) ? getGlossaryTerm(termId) : null;
    const userLabel = glossaryMeta
        ? `What is ${glossaryMeta.questionLabel}?`
        : (demoMeta
            ? demoMeta.title
            : (actionId === 'WHAT_IF_MOVE'
                ? `What if ${moveSan || moveUci}?`
                : (meta ? penaText(meta.labelKey) : actionId)));

    let questionShown = false;
    let pendingTimer = null;
    const clearPendingTimer = () => {
        if(pendingTimer !== null) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
        }
    };
    const showQuestionNow = ({ withBusy = false } = {}) => {
        clearPendingTimer();
        pena.welcomePending = false;
        ui.log?.querySelectorAll('.pena-welcome').forEach(node => node.remove());
        if(!questionShown) {
            questionShown = true;
            const message = document.createElement('div');
            message.className = 'pena-message pena-message-user';
            message.textContent = userLabel;
            ui.turn.insertBefore(message, ui.answer);
            scrollToTurn(true);
        }
        if(withBusy) setBusy(true);
    };
    pendingTimer = setTimeout(() => {
        pendingTimer = null;
        if(pena.requestRevision !== revision || (!studyMode && instance.currentFen !== fen)) return;
        showQuestionNow({ withBusy: true });
    }, 140);
    pena.speechInterrupted = false;

    try {
        await ensureKnowledgePackLoaded().catch(() => {});
        const settings = await getPenaPreferences(instance.instanceID);
        const playerColor = studyMode ? pena.studyBoard.playerColor : await resolvePenaPlayerColor(instance);
        if(pena.requestRevision !== revision || (!studyMode && instance.currentFen !== fen)) {
            clearPendingTimer();
            return;
        }
        pena.settings = settings;
        pena.playerColor = playerColor;

        if(glossaryMeta) {
            showQuestionNow();
            ui.answer.hidden = false;
            ui.answer.replaceChildren();
            const body = document.createElement('span');
            appendLinkedConceptTextApp(body, glossaryMeta.explanation, { excludeId: glossaryMeta.id, usedIds: new Set([glossaryMeta.id]) });
            ui.answer.append(body);
            const related = glossaryMeta.relatedDemoId ? getConceptDemo(glossaryMeta.relatedDemoId) : null;
            if(related) {
                const bar = document.createElement('div');
                bar.className = 'pena-glossary-actions';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'pena-quick-chip';
                btn.textContent = `Show ${related.title} on board`;
                btn.addEventListener('click', () => runPenaAction('CONCEPT_DEMOS', { conceptId: related.id }).catch(failure));
                bar.append(btn);
                ui.answer.append(bar);
            }
            scrollToTurn(true);
            if(narrationEnabled()) {
                pena.speech?.say(spokenText(glossaryMeta.explanation), settings, () => {}, []);
            }
            return;
        }

        if(conceptId && demoMeta) {
            const slides = buildConceptDemoSlides(conceptId);
            if(slides?.length) {
                showQuestionNow();
                startConceptDemo(demoMeta, slides, { fen, playerColor, question: demoMeta.title });
                return;
            }
        }

        if(actionId === 'GAME_REVIEW') {
            showQuestionNow();
            syncGameArcFromHistory(instance, fen, playerColor);
            if(detectFinishedGameResult(fen).over) pena.debriefShownForGame = true;
            await triggerGameReview({ fen, playerColor, instance, isAutomatic: false });
            return;
        }

        syncGameArcFromHistory(instance, fen, playerColor);
        const rawBoard = safeChess(fen);
        const analysisFen = (rawBoard && rawBoard.turn() !== playerColor)
            ? (flipTurnFen(fen, playerColor) || fen)
            : fen;

        const needsLines = !['CONCEPT_DEMOS', 'GAME_REVIEW', 'WHAT_IF_PICKER'].includes(actionId);
        const needMultiPv = ['SECOND_OPTION', 'WHAT_IF_MOVE', 'WHY', 'WORST_PIECE', 'TRADES'].includes(actionId);
        const topLines = needsLines
            ? await gatherFastTopLines(instance, analysisFen, { needMultiPv, timeoutMs: 850 })
            : [];
        if(pena.requestRevision !== revision || (!studyMode && instance.currentFen !== fen)) {
            clearPendingTimer();
            return;
        }

        let moveEvalOracle = null;
        if(actionId === 'WHAT_IF_MOVE' && moveUci) {
            const alreadyInTop = topLines.some(l => l.firstMoveUci === moveUci && Number.isFinite(l.cp));
            const atlas = lookupOpeningAtlas(analysisFen);
            const alreadyTrap = atlas?.humanTrapUci === moveUci && atlas.trapWpLoss > 0;
            if(!alreadyInTop && !alreadyTrap) {
                moveEvalOracle = await gatherMoveEvalOracle(analysisFen, moveUci, 650);
                if(pena.requestRevision !== revision || (!studyMode && instance.currentFen !== fen)) {
                    clearPendingTimer();
                    return;
                }
            }
        }

        const gameHistory = pena.gameArc?.entries || [];
        const lastEntry = gameHistory.at(-1);
        const beforeFen = lastEntry?.fen === fen ? (lastEntry.beforeFen || '') : '';

        const actionCal = resolveLiveCalibration(playerColor, instance);
        const result = executeChipAction(actionId, {
            fen,
            beforeFen,
            playerColor,
            topLines,
            moveUci,
            moveEvalOracle,
            gameHistory,
            parentTurnRecord: pena.lastTurnRecord,
            playerElo: actionCal.elo,
            eloBand: actionCal.eloBand,
            phraseSelector: pena.phraseSelector
        });

        const response = {
            chatId: crypto.randomUUID(),
            fen,
            analysisFen: result.analysisFen || analysisFen,
            beforeFen,
            playerColor,
            question: userLabel,
            chat: true,
            event: false,
            studyMode,
            hideMoves: actionId === 'HINT' || actionId === 'DEEPER_CLUE'
        };
        showQuestionNow();
        presentChipEngineReply(response, result);
    } finally {
        clearPendingTimer();
    }
}

async function refreshSettings(changedKey) {
    const instance = latestInstance();
    const settings = await getPenaPreferences(instance?.instanceID);
    const active = pena.response || pena.shown;
    const askedOnly = settings.penaOnlyWhenAsked && !pena.settings?.penaOnlyWhenAsked;
    if(askedOnly && (!active || active.event)) {
        cancel();
        resetAnswer();
    }
    if(!settings.penaTeacher && !pena.activeDemo) pena.variation?.clear();
    if(pena.settings && settings.penaSpeech !== pena.settings.penaSpeech) {
        stopSpeech();
        pena.speech?.unload?.();
        voiceProgress({ status: 'idle' });
        pena.speechUnavailable = false;
    }
    if(pena.settings && (settings.penaZonosVoice !== pena.settings.penaZonosVoice
        || settings.penaBrowserVoice !== pena.settings.penaBrowserVoice)) {
        stopSpeech();
        pena.speechUnavailable = false;
    }
    const startup = !pena.settings;
    pena.settings = settings;
    const enabled = Boolean(settings.penaEnabled);
    if(enabled !== pena.enabled) {
        pena.enabled = enabled;
        ui.window.hidden = !enabled;
        if(!enabled) {
            stopWorker();
            pena.voiceCommands?.stop?.();
            pena.speech?.unload?.();
            voiceProgress({ status: 'idle' });
            attach(null);
            pena.paused.clear();
            return;
        }
        restorePosition();
    }
    if(settings.penaSpeech === 'neural' && (changedKey === 'penaSpeech'
        || (startup || changedKey === 'penaEnabled') && enabled && pena.readAloud)) {
        pena.speechUnavailable = false;
        pena.speech.prepare();
    }
    if(enabled) {
        maybeShowWelcomeGreeting({ speak: true });
        maybeAutoStartVoice();
    }
    if(enabled && !pena.minimalMode) {
        await startWorker();
    }
}

function maybeAutoStartVoice() {
    if(!pena.enabled || concealed() || !pena.voiceWanted || !pena.voiceCommands
        || pena.voiceCommands.isActive?.() || !isVoiceCommandsSupported()) return;
    pena.voiceCommands.start({ silent: true });
}

function tick() {
    if(!pena.enabled) return;
    ui.window.classList.toggle('pena-concealed', concealed());
    if(concealed()) {
        if(pena.voiceCommands?.isActive?.()) {
            pena.voiceAutoPaused = true;
            pena.voiceCommands.stop();
        }
        if(pena.response || pena.text) { cancel(); resetAnswer(); }
        return;
    }
    if(pena.voiceAutoPaused) {
        pena.voiceAutoPaused = false;
        maybeAutoStartVoice();
    }
    const instance = latestInstance();
    if(instance !== pena.instance) attach(instance);
    const fen = instance?.currentFen;
    const side = instance ? syncPenaPlayerColor(instance) : null;
    // The GUI board is normally built when an engine loads. Pena still needs it with every engine off.
    if(instance && !instance.environmentSetupRun && instance.boardState?.fen && window.ChessgroundX)
        instance.setupEnvironment(instance.boardState.fen, GET_BOARD_DIMENSIONS_FROM_FEN(instance.boardState.fen)).catch(console.error);
    if(!fen) return;
    if(fen === pena.fen) {
        if(side && pena.playerColor && side !== pena.playerColor) {
            pena.playerColor = side;
            clearBoard(true);
            onPosition(fen).catch(failure);
        }
        return;
    }
    if(!pena.fen && resumeChat(instance, fen)) {
        pena.playerColor = side;
        return;
    }
    pena.fen = fen;
    pena.playerColor = side;
    onPosition(fen).catch(failure);
}

const COMPACT_QUERY = '(max-width: 700px), (pointer: coarse) and (max-width: 1100px)';
const compact = () => matchMedia(COMPACT_QUERY).matches;

function savedHeights() {
    try { return JSON.parse(localStorage.getItem(HEIGHT_KEY) || '{}') || {}; }
    catch(error) {
        console.error('Pena panel height could not be restored.', error);
        return {};
    }
}

function restorePosition() {
    const height = Number(savedHeights()[compact() ? 'compact' : 'desktop']);
    const maxHeight = Math.max(0, innerHeight - (compact() ? 8 : 16));
    ui.window.style.height = height > 0 ? `${Math.min(height, maxHeight)}px` : '';
    // On small screens Pena is a full width sheet, so a saved desktop spot would push it off screen.
    if(compact()) {
        ui.window.classList.remove('is-minimized');
        ui.minimize.setAttribute('aria-expanded', 'true');
        ui.window.style.width = '';
        ui.window.style.left = ui.window.style.top = '';
        ui.window.classList.remove('is-dragged');
        return;
    }
    try {
        const saved = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
        if(!saved || !Number.isFinite(saved.left) || !Number.isFinite(saved.top)) return;
        if(Number.isFinite(saved.width) && saved.width > 0)
            ui.window.style.width = `${Math.max(Math.min(MIN_WIDTH, innerWidth - 16), Math.min(saved.width, innerWidth - 16))}px`;
        const rect = ui.window.getBoundingClientRect();
        const left = Math.max(0, Math.min(saved.left, innerWidth - rect.width));
        const top = Math.max(0, Math.min(saved.top, innerHeight - rect.height));
        ui.window.style.left = `${left}px`;
        ui.window.style.top = `${top}px`;
        ui.window.classList.add('is-dragged');
    } catch(error) {
        console.error('Pena panel position could not be restored.', error);
    }
}

function savePosition(rect = ui.window.getBoundingClientRect()) {
    try {
        localStorage.setItem(POSITION_KEY, JSON.stringify({ left: rect.left, top: rect.top, width: rect.width ?? ui.window.getBoundingClientRect().width }));
    } catch(error) {
        console.error('Pena panel position could not be saved.', error);
    }
}

function pin() {
    const rect = ui.window.getBoundingClientRect();
    ui.window.style.left = `${rect.left}px`;
    ui.window.style.top = `${rect.top}px`;
    ui.window.classList.add('is-dragged');
}

function pointerGesture(target, { start, move, end }) {
    let active = null;
    target.addEventListener('pointerdown', event => {
        if(event.button !== 0 || (target === ui.header && event.target.closest('button'))) return;
        active = { id: event.pointerId, state: start(event) };
        if(!active.state) { active = null; return; }
        target.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    target.addEventListener('pointermove', event => {
        if(active && event.pointerId === active.id) move(event, active.state);
    });
    const stop = event => {
        if(!active || event.pointerId !== active.id) return;
        const { state } = active;
        active = null;
        end(state);
    };
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
}

function resizeTo(height, top = ui.window.getBoundingClientRect().top) {
    const limit = compact() ? innerHeight - 8 : innerHeight - top - 8;
    ui.window.style.height = `${Math.round(Math.max(Math.min(MIN_HEIGHT, limit), Math.min(height, limit)))}px`;
}

function saveHeight() {
    try {
        localStorage.setItem(HEIGHT_KEY, JSON.stringify({ ...savedHeights(),
            [compact() ? 'compact' : 'desktop']: ui.window.getBoundingClientRect().height }));
    } catch(error) {
        console.error('Pena panel height could not be saved.', error);
    }
}

function makeDraggable() {
    // The compact sheet keeps a small resize grip in place of its header.
    pointerGesture(ui.header, {
        start(event) {
            const rect = ui.window.getBoundingClientRect();
            if(compact()) return ui.window.classList.contains('is-minimized') ? null : { sheet: true, y: event.clientY, height: rect.height };
            ui.window.classList.add('is-dragged');
            return { x: event.clientX - rect.left, y: event.clientY - rect.top };
        },
        move(event, state) {
            if(state.sheet) return resizeTo(state.height - (event.clientY - state.y));
            const rect = ui.window.getBoundingClientRect();
            ui.window.style.left = `${Math.max(0, Math.min(event.clientX - state.x, innerWidth - rect.width))}px`;
            ui.window.style.top = `${Math.max(0, Math.min(event.clientY - state.y, innerHeight - rect.height))}px`;
        },
        end(state) {
            if(state.sheet) return saveHeight();
            savePosition();
        }
    });
    pointerGesture(ui.sheetResize, {
        start(event) {
            return { y: event.clientY, height: ui.window.getBoundingClientRect().height };
        },
        move(event, state) { resizeTo(state.height - (event.clientY - state.y)); },
        end: saveHeight
    });
    ui.sheetResize.addEventListener('keydown', event => {
        if(!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        resizeTo(ui.window.getBoundingClientRect().height + (event.key === 'ArrowUp' ? 10 : -10));
        saveHeight();
    });
    const resizeCorner = (corner, rect, dx, dy) => {
        const maxHeight = Math.max(0, innerHeight - rect.top - 8);
        const height = Math.min(maxHeight, Math.max(Math.min(MIN_HEIGHT, maxHeight), rect.height + dy));
        ui.window.style.height = `${height}px`;
        if(corner === 'left') {
            const left = Math.max(0, Math.min(rect.right - Math.min(MIN_WIDTH, rect.right), rect.left + dx));
            ui.window.style.left = `${left}px`;
            ui.window.style.width = `${rect.right - left}px`;
        } else {
            const maxWidth = Math.max(0, innerWidth - rect.left - 8);
            ui.window.style.width = `${Math.min(maxWidth, Math.max(Math.min(MIN_WIDTH, maxWidth), rect.width + dx))}px`;
        }
    };
    ui.resize.forEach(handle => {
        const corner = handle.dataset.corner;
        pointerGesture(handle, {
            start(event) {
                if(ui.window.classList.contains('is-minimized')) return null;
                pin();
                const rect = ui.window.getBoundingClientRect();
                return { x: event.clientX, y: event.clientY, rect };
            },
            move: (event, state) => resizeCorner(corner, state.rect, event.clientX - state.x, event.clientY - state.y),
            end() {
                saveHeight();
                savePosition();
            }
        });
        handle.addEventListener('keydown', event => {
            if(!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            pin();
            const dx = event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0;
            const dy = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0;
            resizeCorner(corner, ui.window.getBoundingClientRect(), dx, dy);
            saveHeight();
            savePosition();
        });
    });
    matchMedia(COMPACT_QUERY).addEventListener('change', restorePosition);
    window.addEventListener('resize', () => {
        if(ui.window.hidden) return;
        if(compact()) {
            restorePosition();
            return;
        }
        if(!ui.window.classList.contains('is-dragged')) return;
        const width = ui.window.getBoundingClientRect().width;
        if(width > innerWidth - 16) ui.window.style.width = `${Math.max(0, innerWidth - 16)}px`;
        const rect = ui.window.getBoundingClientRect();
        const left = Math.max(0, Math.min(rect.left, innerWidth - rect.width));
        const top = Math.max(0, Math.min(rect.top, innerHeight - rect.height));
        ui.window.style.left = `${left}px`;
        ui.window.style.top = `${top}px`;
        savePosition({ left, top });
    });
}

function createWindow() {
    const element = document.createElement('section');
    element.id = 'pena-window';
    element.className = 'pena-window';
    element.dataset.runtime = 'knowledge-pack';
    element.hidden = true;
    element.dataset.penaLabel = 'settingsTitle';
    element.innerHTML = `
        <div class="floaty-container pena-container">
            <button type="button" class="pena-sheet-resize" data-pena-label="resize" data-pena-title="resize" aria-label="Resize Pena" title="Resize Pena"></button>
            <header class="floaty-header pena-window-header">
                <div class="pena-heading">
                    <span class="pena-title" data-pena-text="settingsTitle" data-pena-title="settingsTitle">Pena</span>
                    <span class="pena-beta">BETA</span>
                </div>
                <button type="button" class="pena-icon-btn pena-clear" data-pena-label="clearChat" data-pena-title="clearChat" aria-label="New chat" title="New chat">${ICONS.clear}</button>
                <button type="button" class="pena-icon-btn pena-mic" data-pena-label="voiceCommandsLabel" data-pena-title="voiceCommandsTitle" aria-label="Always-listening voice commands" title="Voice commands (say button names)" aria-pressed="false">${ICONS.mic}</button>
                <button type="button" class="pena-icon-btn pena-read-aloud" data-pena-label="readAloud" data-pena-title="readAloud" aria-label="Read aloud" title="Read aloud" aria-pressed="false">${ICONS.speaker}</button>
                <button type="button" class="pena-icon-btn pena-minimize" data-pena-label="minimize" data-pena-title="minimize" aria-label="Minimize Pena" title="Minimize Pena" aria-expanded="true">${ICONS.minimize}</button>
            </header>
            <div class="floaty-body pena-window-body">
                <div class="pena-voice-progress" hidden>
                    <progress data-pena-label="voiceProgress" aria-label="Pena voice loading"></progress>
                    <div role="status" aria-live="polite"></div>
                </div>
                <div class="pena-chat-wrap">
                    <div class="pena-chat-log" role="log" aria-live="polite">
                        <span class="pena-feedback" role="status" aria-live="polite" hidden></span>
                        <div class="pena-turn">
                            <div class="pena-answer pena-message pena-message-assistant" hidden></div>
                            <div class="pena-answer-meta">
                                <div class="pena-thinking" hidden aria-hidden="true"><span></span><span></span><span></span><small class="pena-thought"></small></div>
                                <details class="pena-checks" hidden><summary></summary><ul></ul></details>
                            </div>
                        </div>
                        <div class="pena-chat-suggestions" role="group" data-pena-label="quickPromptsLabel" aria-label="Quick coaching questions" hidden></div>
                    </div>
                    <p class="pena-language-note" data-pena-english-note data-pena-text="englishOnly" hidden>Coaching and chat are English only</p>
                    <p class="pena-notice" role="alert" hidden></p>
                </div>
                <div class="pena-raw" hidden></div>
                <div class="pena-quick-prompts" role="group" data-pena-label="quickPromptsLabel" aria-label="Quick coaching questions">
                    <div class="pena-whatif-drawer" hidden>
                        <div class="pena-drawer-header">
                            <span class="pena-drawer-title" data-pena-text="whatIfTitle">Test any legal move</span>
                            <button type="button" class="pena-drawer-close" data-close-drawer data-pena-text="whatIfClose">Close</button>
                        </div>
                        <div class="pena-whatif-filters" role="group" data-pena-label="filterMovesLabel" aria-label="Filter moves by piece">
                            <button type="button" class="pena-whatif-filter" data-piece-filter="all" aria-pressed="true" data-pena-text="filterAll">All</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="p" aria-pressed="false" data-pena-text="filterPawn">Pawn</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="n" aria-pressed="false" data-pena-text="filterKnight">N</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="b" aria-pressed="false" data-pena-text="filterBishop">B</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="r" aria-pressed="false" data-pena-text="filterRook">R</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="q" aria-pressed="false" data-pena-text="filterQueen">Q</button>
                            <button type="button" class="pena-whatif-filter" data-piece-filter="k" aria-pressed="false" data-pena-text="filterKing">K</button>
                        </div>
                        <div class="pena-whatif-moves"></div>
                    </div>
                    <div class="pena-concepts-drawer" hidden>
                        <div class="pena-drawer-header">
                            <span class="pena-drawer-title" data-pena-text="conceptPickerTitle">Interactive Concept Mini-Boards</span>
                        </div>
                        <div class="pena-concepts-list"></div>
                    </div>
                    <div class="pena-quick-drawer" hidden>
                        <div class="pena-quick-group">
                            <span class="pena-quick-group-title" data-pena-text="quickGroupMoves">Moves &amp; Tactics</span>
                            <div class="pena-quick-group-list">
                                <button type="button" class="pena-quick-chip" data-pena-text="quickBestMove" data-chip-action="BEST_MOVE">Best move</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickHint" data-chip-action="HINT">Hint</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickWhy" data-chip-action="WHY">Why?</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickWhatIf" data-chip-action="WHAT_IF_PICKER">What if...</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickThreats" data-chip-action="THREATS">Threats</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickMyLastMove" data-chip-action="MY_LAST_MOVE">My last move</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickTheirLastMove" data-chip-action="THEIR_LAST_MOVE">Their last move</button>
                            </div>
                        </div>
                        <div class="pena-quick-group">
                            <span class="pena-quick-group-title" data-pena-text="quickGroupStrategy">Strategy &amp; Position</span>
                            <div class="pena-quick-group-list">
                                <button type="button" class="pena-quick-chip" data-pena-text="quickMainPlan" data-chip-action="MAIN_PLAN">Main plan</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickWorstPiece" data-chip-action="WORST_PIECE">Worst piece</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickPawnBreak" data-chip-action="PAWN_BREAKS">Pawn breaks</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickTrades" data-chip-action="TRADES">Trade or keep?</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickKingSafety" data-chip-action="KING_SAFETY">King safety</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickTargets" data-chip-action="TARGETS_OUTPOSTS">Targets &amp; outposts</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickEndgame" data-chip-action="ENDGAME_GUIDE">Endgame guide</button>
                            </div>
                        </div>
                        <div class="pena-quick-group" data-overflow-group="secondary" hidden>
                            <span class="pena-quick-group-title" data-pena-text="quickGroupGame">Evaluation &amp; Review</span>
                            <div class="pena-quick-group-list">
                                <button type="button" class="pena-quick-chip" data-pena-text="quickWhoBetter" data-chip-action="WHO_IS_BETTER">Who is better?</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickGameRecap" data-chip-action="GAME_REVIEW">Review game</button>
                                <button type="button" class="pena-quick-chip" data-pena-text="quickConceptDemos" data-chip-action="CONCEPT_DEMOS">Concept lessons</button>
                            </div>
                        </div>
                    </div>
                    <div class="pena-quick-row">
                        <button type="button" class="pena-quick-chip" data-pena-text="quickWhoBetter" data-chip-action="WHO_IS_BETTER">Who is better?</button>
                        <button type="button" class="pena-quick-chip" data-pena-text="quickGameRecap" data-chip-action="GAME_REVIEW">Review game</button>
                        <button type="button" class="pena-quick-chip" data-pena-text="quickConceptDemos" data-chip-action="CONCEPT_DEMOS" aria-expanded="false">Concept lessons</button>
                        <button type="button" class="pena-quick-chip pena-quick-more" data-pena-text="quickMore" aria-expanded="false">More</button>
                    </div>
                </div>
            </div>
            <button class="pena-resize-handle pena-resize-left" data-corner="left" type="button" data-pena-label="resize" data-pena-title="resize" aria-label="Resize Pena" title="Resize Pena"></button>
            <button class="pena-resize-handle pena-resize-right" data-corner="right" type="button" data-pena-label="resize" data-pena-title="resize" aria-label="Resize Pena" title="Resize Pena"></button>
        </div>`;
    document.body.appendChild(element);
    const $ = selector => element.querySelector(selector);
    return {
        window: element, header: $('.pena-window-header'), sheetResize: $('.pena-sheet-resize'),
        status: $('.pena-feedback'), log: $('.pena-chat-log'), turn: $('.pena-turn'), answer: $('.pena-answer'), meta: $('.pena-answer-meta'), thinking: $('.pena-thinking'), thought: $('.pena-thought'),
        checks: $('.pena-checks'), checkSummary: $('.pena-checks summary'), checkList: $('.pena-checks ul'),
        raw: $('.pena-raw'), notice: $('.pena-notice'),
        quickBar: $('.pena-quick-prompts'), quickRow: $('.pena-quick-row'), chatSuggestions: $('.pena-chat-suggestions'), quickDrawer: $('.pena-quick-drawer'), quickMore: $('.pena-quick-more'),
        whatIfDrawer: $('.pena-whatif-drawer'), whatIfMoves: $('.pena-whatif-moves'),
        conceptsDrawer: $('.pena-concepts-drawer'), conceptsList: $('.pena-concepts-list'),
        readAloud: $('.pena-read-aloud'), mic: $('.pena-mic'), clear: $('.pena-clear'), minimize: $('.pena-minimize'), resize: [...element.querySelectorAll('.pena-resize-handle')]
    };
}

function voiceProgress(update) {
    const loading = !update.status || update.status === 'preparing';
    const total = Number(update.total);
    const loaded = Number(update.loaded ?? update.received ?? 0);
    const known = loading && Number.isFinite(total) && total > 0;
    const key = update.status === 'fallback' ? 'zonosFallback'
        : update.status === 'cancelled' ? 'zonosCancelled'
        : update.status === 'error' ? 'zonosError'
        : known ? 'zonosLoading' : 'zonosPreparing';
    const values = { loaded: (loaded / 1024 ** 2).toFixed(0), total: (total / 1024 ** 2).toFixed(0), error: update.message || '' };
    for(const element of document.querySelectorAll('.pena-voice-progress')) {
        element.hidden = update.status === 'idle' || update.status === 'ready';
        if(element.hidden) continue;
        const bar = element.querySelector('progress');
        const group = element.querySelector('.pena-model-progress');
        if(group) group.hidden = !loading;
        else bar.hidden = !loading;
        if(known) { bar.max = total; bar.value = Math.max(0, Math.min(loaded, total)); }
        else bar.removeAttribute('value');
        setPenaText(element.querySelector('[role="status"]'), key, values);
    }
    if(update.status === 'fallback') {
        console.warn('[Pena ZONOS]', update.message);
        toast.error(`Pena: ${penaText('zonosFallback')}`, 10000);
    }
    if(update.status === 'ready' || update.status === 'fallback' || update.status === 'error') {
        maybeShowWelcomeGreeting({ speak: true });
    }
}

export function initializePena() {
    if(ui) return;
    ui = createWindow();
    initializeChatScroll();
    for(const key of ['acas.pena.memory.v1', 'acas.pena.memory.enabled', 'acas.queen.memory.v1', 'acas.queen.memory.enabled']) localStorage.removeItem(key);
    initializePenaTranslations();
    document.addEventListener('acas-translations-updated', () => {
        syncQuickRowOverflow();
        syncChatSuggestionsOverflow();
    });
    ensureSlideController();
    pena.speech = new PenaSpeech(() => {}, error => {
        pena.speechUnavailable = true;
        if(error.name === 'AbortError') setStatus('voiceCancelled');
        else {
            if(pena.settings?.penaSpeech === 'neural') voiceProgress({ status: 'error', message: error.message });
            failure(error);
        }
    }, voiceProgress);
    const chatWrap = ui.log?.parentElement || ui.window.querySelector('.pena-window-body');
    pena.aura = mountVoiceAura(chatWrap, { theme: 'dark', height: 34 });
    pena.aura.attachSpeech(pena.speech);
    const flashAppVoiceButton = actionId => {
        const match = ui.window?.querySelector(`[data-chip-action="${actionId}"]`);
        if(!match) return;
        match.classList.remove('is-voice-triggered');
        void match.offsetWidth;
        match.classList.add('is-voice-triggered');
        setTimeout(() => match.classList.remove('is-voice-triggered'), 520);
    };
    const allAppVoiceActions = () => [...Object.keys(CHIP_CATALOG), 'STOP', 'CLEAR_CHAT', 'WHAT_IF_MOVE', 'HELLO', 'THANKS'];
    const formatGreetingLabel = (phrase, actionId = 'HELLO') => {
        const clean = String(phrase || (actionId === 'THANKS' ? 'Thanks' : 'Hello')).trim().toLowerCase();
        if(!clean) return actionId === 'THANKS' ? 'Thanks' : 'Hello';
        if(clean === 'tanks' || clean === 'thx') return 'Thanks';
        if(clean === 'tank you' || clean === 'thank u') return 'Thank You';
        return clean.replace(/\b[a-z]/g, c => c.toUpperCase());
    };
    pena.voiceCommands = createVoiceCommandListener({
        isSpeaking: () => Boolean(pena.speech?.isSpeaking?.()),
        getLastSpokeAt: () => pena.speech?.lastAudioEndedAt || 0,
        getAvailableActions: allAppVoiceActions,
        getLegalMoves: () => {
            const liveInst = askBoard();
            const curFen = (liveInst?.currentFen && !liveInst.idle) ? liveInst.currentFen : (pena.studyBoard?.fen || '');
            return curFen ? (safeChess(curFen)?.moves({ verbose: true }) || []) : [];
        },
        onCommand: cmd => {
            pena.aura?.pulseCommand();
            if(cmd.actionId === 'STOP') {
                stopSpeech();
                return;
            }
            if(cmd.actionId === 'CLEAR_CHAT') {
                clearChat();
                return;
            }
            if(cmd.actionId === 'HELLO' || cmd.actionId === 'THANKS') {
                stopSpeech();
                pena.welcomePending = false;
                ui.log?.querySelectorAll('.pena-welcome').forEach(node => node.remove());
                resetAnswer();
                const userMsg = document.createElement('div');
                userMsg.className = 'pena-message pena-message-user';
                userMsg.textContent = formatGreetingLabel(cmd.phrase, cmd.actionId);
                ui.turn.insertBefore(userMsg, ui.answer);
                const reply = cmd.actionId === 'THANKS'
                    ? buildVoiceThanksReply()
                    : buildVoiceHelloReply({ userPhrase: cmd.phrase });
                ui.answer.textContent = reply;
                ui.answer.hidden = false;
                scrollToTurn(true);
                if(narrationEnabled()) {
                    pena.aura?.wake();
                    pena.speech?.say(spokenText(reply), pena.settings, () => {}, [], {
                        isWelcome: true,
                        expressionEligible: false,
                        controls: zonosControlsForText(reply)
                    });
                }
                return;
            }
            flashAppVoiceButton(cmd.actionId);
            runPenaAction(cmd.actionId, { moveUci: cmd.moveUci || '', moveSan: cmd.moveSan || '' }).catch(failure);
        },
        onStateChange: isListening => {
            ui.mic?.setAttribute('aria-pressed', String(isListening));
            ui.mic?.classList.toggle('is-listening', isListening);
            pena.aura?.setListening(isListening, pena.voiceCommands?.getMicLevel, pena.voiceCommands?.getMicSpectrum);
        },
        onError: err => {
            pena.voiceWanted = false;
            localStorage.setItem(VOICE_LISTEN_KEY, 'false');
            const text = typeof err === 'string'
                ? err
                : (err?.key ? penaText(err.key, err.values) : err?.message);
            if(text) toast.error(`Pena: ${text}`, 6000);
        },
        onStatus: status => {
            if(status) {
                if(typeof status === 'string') notice(status, {}, { sticky: true });
                else if(status.key) notice(status.key, status.values || {}, { sticky: true });
            } else if(['voiceLoadingLocal', 'voiceLoadingLocalProgress'].includes(ui.notice?.dataset?.penaText)) {
                notice('');
            }
        }
    });
    if(ui.mic) {
        if(!isVoiceCommandsSupported()) {
            ui.mic.disabled = true;
            ui.mic.dataset.penaTitle = 'voiceCommandsUnsupported';
            ui.mic.title = penaText('voiceCommandsUnsupported');
        } else {
            ui.mic.addEventListener('click', () => {
                const want = !pena.voiceCommands.isActive();
                pena.voiceWanted = want;
                pena.voiceAutoPaused = false;
                localStorage.setItem(VOICE_LISTEN_KEY, String(want));
                if(want) pena.voiceCommands.start();
                else pena.voiceCommands.stop();
            });
        }
    }
    document.querySelector('#pena-floaty .pena-voice-progress .pena-cancel-button')?.addEventListener('click', () => {
        stopSpeech();
        pena.speech.unload();
        voiceProgress({ status: 'cancelled' });
    });
    ui.readAloud.setAttribute('aria-pressed', String(pena.readAloud));
    ui.readAloud.addEventListener('click', () => {
        pena.readAloud = !pena.readAloud;
        pena.speechInterrupted = false;
        pena.speechUnavailable = false;
        localStorage.setItem(READ_ALOUD_KEY, String(pena.readAloud));
        ui.readAloud.setAttribute('aria-pressed', String(pena.readAloud));
        stopSpeech();
        if(!pena.readAloud) pena.speech.unload();
        if(!pena.readAloud) {
            if(pena.activeDemo) {
                pena.activeDemo.speaking = false;
            } else {
                pena.slideController?.clear('read-aloud-off');
                clearBoard();
            }
        }
        if(pena.readAloud && pena.settings?.penaSpeech === 'neural') pena.speech.prepare();
        if(pena.readAloud && pena.shown && !pena.shown.isDemo) pena.speech.unlock()
            .then(() => streamSpeech(pena.shown, pena.text)).catch(error => failure(error));
    });
    ui.quickBar?.addEventListener('click', event => {
        if(event.target.closest('[data-close-drawer]')) {
            closeAllQuickDrawers();
            return;
        }
        const filterBtn = event.target.closest('.pena-whatif-filter[data-piece-filter]');
        if(filterBtn) {
            pena.whatIfFilter = filterBtn.dataset.pieceFilter || 'all';
            renderWhatIfDrawer();
            return;
        }
        const demoBtn = event.target.closest('[data-concept-demo-id]');
        if(demoBtn && !demoBtn.disabled) {
            runPenaAction('CONCEPT_DEMOS', { conceptId: demoBtn.dataset.conceptDemoId }).catch(failure);
            return;
        }
        const moreBtn = event.target.closest('.pena-quick-more');
        if(moreBtn && ui.quickDrawer) {
            const willOpen = ui.quickDrawer.hidden;
            closeAllQuickDrawers();
            ui.quickDrawer.hidden = !willOpen;
            moreBtn.setAttribute('aria-expanded', String(willOpen));
            return;
        }
        const chip = event.target.closest('.pena-quick-chip[data-chip-action]');
        if(!chip || chip.disabled) return;
        const actionId = chip.dataset.chipAction;
        if(!actionId) return;
        runPenaAction(actionId, {
            moveUci: chip.dataset.moveUci || '',
            moveSan: chip.dataset.moveSan || ''
        }).catch(failure);
    });

    ui.chatSuggestions?.addEventListener('click', event => {
        const chip = event.target.closest('.pena-chat-suggestion[data-chip-action]');
        if(!chip || chip.disabled) return;
        const actionId = chip.dataset.chipAction;
        if(!actionId) return;
        runPenaAction(actionId).catch(failure);
    });

    if(ui.quickRow && typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => syncQuickRowOverflow()).observe(ui.quickRow);
    }
    if(ui.chatSuggestions && typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => syncChatSuggestionsOverflow()).observe(ui.chatSuggestions);
    }
    document.addEventListener('acas-translations-updated', () => {
        syncQuickRowOverflow();
        syncChatSuggestionsOverflow();
    });
    document.fonts?.ready?.then(() => {
        syncQuickRowOverflow();
        syncChatSuggestionsOverflow();
    });

    ui.clear.addEventListener('click', clearChat);
    ui.minimize.addEventListener('click', () => {
        const minimized = ui.window.classList.toggle('is-minimized');
        ui.minimize.setAttribute('aria-expanded', String(!minimized));
    });
    makeDraggable();
    const channel = new BroadcastChannel(GUI_BROADCAST_NAME);
    channel.addEventListener('message', ({ data }) => {
        if(data?.type !== 'settingSave' || !String(data.data?.key).startsWith('pena')) return;
        refreshSettings(data.data.isDirectlyCausedByUser ? data.data.key : undefined).catch(failure);
        if(['penaTeacher', 'penaOnlyWhenAsked'].includes(data.data.key)) pena.fen = null;
    });
    refreshSettings().catch(failure);
    document.addEventListener('acas-board-position', tick);
    setInterval(tick, 300);
    if(typeof window !== 'undefined') {
        Object.defineProperty(window, '__penaSlideDebug', {
            configurable: true,
            get() {
                const ctrl = pena.slideController?.getState?.() || null;
                return Object.freeze({
                    state: pena.state,
                    minimalMode: pena.minimalMode,
                    readAloud: pena.readAloud,
                    fen: pena.fen,
                    playerColor: pena.playerColor,
                    lastActionId: pena.lastActionId,
                    activeSlideId: ctrl?.activeSlideId || null,
                    activeSlideIndex: ctrl?.activeSlide?.index ?? null,
                    activeSlideText: ctrl?.activeSlide?.text || ctrl?.activeSlide?.spokenText || null,
                    activeSlideArrows: ctrl?.activeSlide?.references?.arrows || [],
                    activeSlideSquares: ctrl?.activeSlide?.references?.squares || [],
                    hoverSlideId: ctrl?.hoverSlide?.id || null,
                    speechActive: Boolean(ctrl?.speechActive),
                    activeDemo: pena.activeDemo ? {
                        id: pena.activeDemo.demo.id,
                        title: pena.activeDemo.demo.title,
                        currentIndex: pena.activeDemo.currentIndex,
                        total: pena.activeDemo.slides.length,
                        fen: pena.activeDemo.slides[pena.activeDemo.currentIndex]?.fen || null,
                        liveFen: pena.activeDemo.liveFen
                    } : null,
                    markingCount: pena.teacher?.markings?.length || 0,
                    markings: (pena.teacher?.markings || []).map(m => ({
                        type: m.shape.shapeType,
                        square: m.shape.shapeSquare,
                        persistent: Boolean(m.persistent)
                    })),
                    variationFen: pena.variation?.element?.dataset?.fen || null,
                    variationVisible: Boolean(pena.variation && !pena.variation.container.hidden)
                });
            }
        });
    }
}

export function activePenaModel() {
    return pena.canChat ? pena.modelId : null;
}
