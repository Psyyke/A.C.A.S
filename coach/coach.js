/**
 * Standalone /coach/ page controller for A.C.A.S.
 * Runs the exact same Pena coaching engine and 8-shard Knowledge Pack as /app/:
 * deterministic board analysis, Stockfish 18 MultiPV verification, progressive Why? streaks,
 * What-if move picker, 26 interactive concept lessons, PGN + FEN loading, Game Review slides,
 * authentic BoardDrawer polygon arrows, and browser or ZONOS3 voice synthesis.
 */

import { Chessground } from '../assets/libraries/chessgroundx/chessground.js';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';
import { moveArrowConfig } from '../app/assets/js/misc/arrowStyle.js';
import { ensureKnowledgePackLoaded, lookupOpeningAtlas } from '../app/assets/engines/pena-v2/knowledge-loader.js';
import {
    CHIP_CATALOG,
    buildWhatIfPickerCandidates,
    computeAdaptiveChipRow,
    executeChipAction,
    evaluateSelectiveAutoAlert
} from '../app/assets/engines/pena-v2/chip-engine.js';
import { PhraseSelector } from '../app/assets/engines/pena-v2/phrase-selector.js';
import { GameArcTracker, extractInlinePgnEntries } from '../app/assets/engines/pena-v2/game-arc.js';
import { buildDebriefBrief, realizeDebrief } from '../app/assets/engines/pena-v2/game-debrief.js';
import { LiveEloCalibrator, eloBandToLegacyRange } from '../app/assets/engines/pena-v2/elo-calibration.js';
import { flipTurnFen, safeChess, resolveMove } from '../app/assets/engines/pena-v2/board-analysis.js';
import { CONCEPT_DEMOS, getConceptDemo, buildConceptDemoSlides } from '../app/assets/engines/pena-v2/concept-demos.js';
import { findExplainableTerms, getGlossaryTerm } from '../app/assets/engines/pena-v2/chess-glossary.js';
import { buildSentenceSlides, createSlidePlaybackController } from '../app/assets/engines/pena-v2/slide-director.js';
import { spokenText, splitBrowserTtsClauses } from '../app/assets/engines/pena-v2/formatting.js';
import { pickFallbackBrowserVoice, BROWSER_FALLBACK_SPEECH_RATE, DEFAULT_ZONOS_VOICE } from '../app/assets/engines/pena-v2/zonos-voices.js';
import { PenaSpeech } from '../app/assets/engines/pena-v2/speech.js';
import { zonosControlsForText } from '../app/assets/engines/pena-v2/zonos-numbers.js';
import { buildDynamicWelcome, readLocalMatchStats } from '../app/assets/engines/pena-v2/personality.js';
import { mountVoiceAura } from '../app/assets/engines/pena-v2/voice-aura.js';

const PRESETS = {
    'back-rank': {
        fen: '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 w - - 0 24',
        orientation: 'white'
    },
    'removing-defender': {
        fen: 'r1bq1rk1/p4ppp/1ppp1n2/8/6P1/3QP3/PPB2P1P/R1B2RK1 w - - 0 13',
        orientation: 'white'
    },
    'tall-pawn': {
        fen: 'r3k2r/pp1qbp1p/1np1p1b1/5p2/3P3N/1BP2QP1/PP1B1P1P/R4RK1 w kq - 0 16',
        orientation: 'white'
    },
    'minority-attack': {
        fen: 'r2qrnk1/1p3p2/p1p1b1n1/3p3p/PP1P2p1/2NBP1P1/2QN1PP1/R4RK1 w - h6 0 21',
        orientation: 'white'
    },
    'greek-gift': {
        fen: 'r4rk1/pp2bppp/2n5/q2p4/3P4/3B1N2/PPQ2PPP/R3R1K1 w - - 0 16',
        orientation: 'white'
    },
    'opposite-castling': {
        fen: 'r1b2rk1/1p1nbppp/p2ppn2/q7/3NP3/2N1B3/PPPQBPPP/2KR3R w - - 2 11',
        orientation: 'white'
    },
    'kid-attack': {
        fen: 'r1bq1rk1/pp1n2b1/2pp1npp/3Pp3/2P1Pp2/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 13',
        orientation: 'black'
    },
    'anti-iqp': {
        fen: 'r1bq1rk1/pp2bppp/2n2n2/8/3P4/2NB1N2/PP3PPP/R1BQ1RK1 b - - 0 10',
        orientation: 'black'
    },
    'good-knight': {
        fen: '4r1k1/1p1b1ppp/p1p1p3/3p4/3N4/1P2P3/P4PPP/2R3K1 w - - 0 25',
        orientation: 'white'
    },
    'rook-endgame': {
        fen: '2r3k1/pp1R1ppp/4p3/8/8/4P3/PP3PPP/6K1 w - - 0 28',
        orientation: 'white'
    },
    'pawn-endgame': {
        fen: '8/5k2/8/2P5/8/6K1/8/8 w - - 0 50',
        orientation: 'white'
    },
    'opera-game': {
        fen: '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#',
        orientation: 'white',
        isPgn: true
    },
    'start': {
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        orientation: 'white'
    }
};

const MORE_GROUPS = [
    {
        title: 'Moves & tactics',
        actions: ['HINT', 'DEEPER_CLUE', 'SHOW_MOVE', 'BEST_MOVE', 'WHY', 'SHOW_LINE', 'SECOND_OPTION', 'THREATS', 'WHAT_IF_PICKER', 'MY_LAST_MOVE', 'THEIR_LAST_MOVE']
    },
    {
        title: 'Position & plans',
        actions: ['MAIN_PLAN', 'WORST_PIECE', 'PAWN_BREAKS', 'TRADES', 'KING_SAFETY', 'TARGETS_OUTPOSTS']
    },
    {
        title: 'Evaluation & learning',
        actions: ['WHO_IS_BETTER', 'ENDGAME_GUIDE', 'CONCEPT_DEMOS', 'GAME_REVIEW']
    }
];

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const CHECK_SHIELD_SVG = '<svg class="coach-check-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect class="coach-check-box" x="1.5" y="1.5" width="13" height="13" rx="3.5"/><path d="M4.8 8.2 7 10.4 11.4 5.8"/></svg>';
const CHECK_CHEVRON_SVG = '<svg class="coach-check-chevron" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>';

const el = {
    boardShell: document.getElementById('coach-board-shell'),
    board: document.getElementById('coach-board'),
    overlay: document.getElementById('coach-overlay-svg'),
    boardStatus: document.getElementById('board-status'),
    exitDemoBtn: document.getElementById('exit-demo-btn'),
    presetSelect: document.getElementById('preset-select'),
    btnFlip: document.getElementById('btn-flip'),
    btnUndo: document.getElementById('btn-undo'),
    btnRedo: document.getElementById('btn-redo'),
    btnReset: document.getElementById('btn-reset'),
    btnCopyFen: document.getElementById('btn-copy-fen'),
    btnShare: document.getElementById('btn-share'),
    fenForm: document.getElementById('fen-form'),
    fenInput: document.getElementById('fen-input'),
    btnLoadFen: document.getElementById('btn-load-fen'),
    pgnFileInput: document.getElementById('pgn-file-input'),
    povSelect: document.getElementById('pov-select'),
    autoCoachSelect: document.getElementById('auto-coach-select'),
    voiceSelect: document.getElementById('voice-select'),
    loadBar: document.getElementById('coach-load-bar'),
    loadLabel: document.getElementById('coach-load-label'),
    loadMeta: document.getElementById('coach-load-meta'),
    loadFill: document.getElementById('coach-load-fill'),
    feed: document.getElementById('coach-feed'),
    btnReplaySpeech: document.getElementById('btn-replay-speech'),
    btnStopSpeech: document.getElementById('btn-stop-speech'),
    btnClearChat: document.getElementById('btn-clear-chat'),
    quickBar: document.getElementById('coach-quick-bar'),
    quickAskChips: document.getElementById('quick-ask-chips'),
    btnMoreChips: document.getElementById('btn-more-chips'),
    moreDrawer: document.getElementById('coach-more-drawer'),
    moreGroups: document.getElementById('coach-more-groups'),
    whatIfDrawer: document.getElementById('coach-whatif-drawer'),
    whatIfMoves: document.getElementById('coach-whatif-moves'),
    conceptsDrawer: document.getElementById('coach-concepts-drawer'),
    conceptsList: document.getElementById('coach-concepts-list')
};

const WELCOME_HTML = el.feed?.innerHTML || '';
const COACH_STORAGE_KEY = 'acas.pena.coach.v1';
const MAX_STORED_INPUT_LEN = 20000;
const VALID_VOICES = new Set(['browser', 'zonos', 'off']);
const VALID_POVS = new Set(['auto', 'w', 'b']);
const VALID_AUTO_COACH = new Set(['quiet', 'normal', 'chatty']);
const VALID_ORIENTATIONS = new Set(['white', 'black']);
const VALID_PRESETS = new Set([...Object.keys(PRESETS), 'custom']);

// State
const game = new Chess();
const phraseSelector = new PhraseSelector();
const eloCalibrator = new LiveEloCalibrator();
let gameArc = new GameArcTracker({ playerColor: 'w' });
let orientation = 'white';
let baseFen = PRESETS['back-rank'].fen;
let lastLoadedInput = PRESETS['back-rank'].fen;
// Full timeline for Prev / Next stepping (both manual moves and loaded PGNs)
let timeline = [{ fen: baseFen, beforeFen: '', san: '', uci: '', color: '', lastMove: null }];
let timelineIndex = 0;
let lastTurnRecord = null;
let lastActionId = '';
let lastAutoCommentPly = -99;
let whatIfFilter = 'all';
let activeDemo = false;
let activeDemoSession = null;
let savedLiveFen = '';
let currentSlides = [];
let currentSentenceEls = [];
let speechRunToken = 0;
let boardEpoch = 0;
let activeActionToken = 0;
let isBusy = false;
let zonosAutoWarmup = false;

function fenBoardKey(fen) {
    return String(fen || '').trim().split(/\s+/).slice(0, 2).join(' ');
}

function hasWebGpuSupport() {
    return typeof navigator !== 'undefined' && Boolean(navigator.gpu);
}

function isConstrainedConnection() {
    const conn = typeof navigator !== 'undefined'
        ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
        : null;
    if(!conn) return false;
    if(conn.saveData === true) return true;
    const effectiveType = String(conn.effectiveType || '').toLowerCase();
    return effectiveType === 'slow-2g' || effectiveType === '2g';
}

function loadCoachPrefs() {
    try {
        const raw = window.localStorage?.getItem(COACH_STORAGE_KEY);
        if(!raw) return {};
        const parsed = JSON.parse(raw);
        if(!parsed || typeof parsed !== 'object') return {};
        const out = {};
        if(VALID_VOICES.has(parsed.voice)) out.voice = parsed.voice;
        if(VALID_POVS.has(parsed.pov)) out.pov = parsed.pov;
        if(VALID_AUTO_COACH.has(parsed.autoCoach)) out.autoCoach = parsed.autoCoach;
        if(VALID_PRESETS.has(parsed.preset)) out.preset = parsed.preset;
        if(VALID_ORIENTATIONS.has(parsed.orientation)) out.orientation = parsed.orientation;
        if(typeof parsed.lastInput === 'string' && parsed.lastInput.trim() && parsed.lastInput.length <= MAX_STORED_INPUT_LEN) {
            out.lastInput = parsed.lastInput.trim();
        }
        return out;
    } catch {
        return {};
    }
}

function saveCoachPrefs() {
    try {
        const inputToSave = (typeof lastLoadedInput === 'string' && lastLoadedInput.trim() && lastLoadedInput.length <= MAX_STORED_INPUT_LEN)
            ? lastLoadedInput.trim()
            : game.fen();
        const payload = {
            voice: VALID_VOICES.has(el.voiceSelect.value) ? el.voiceSelect.value : 'browser',
            pov: VALID_POVS.has(el.povSelect.value) ? el.povSelect.value : 'auto',
            autoCoach: VALID_AUTO_COACH.has(el.autoCoachSelect.value) ? el.autoCoachSelect.value : 'quiet',
            preset: VALID_PRESETS.has(el.presetSelect.value) ? el.presetSelect.value : 'back-rank',
            orientation: VALID_ORIENTATIONS.has(orientation) ? orientation : 'white',
            lastInput: inputToSave
        };
        window.localStorage?.setItem(COACH_STORAGE_KEY, JSON.stringify(payload));
    } catch {}
}

// ============================================================================
// Zero-Shift Overlay Progress Bar Controller (priority: zonos > stockfish > knowledge)
// ============================================================================
const LOAD_TASK_PRIORITY = ['zonos', 'stockfish', 'knowledge'];
const activeLoadTasks = new Map();
let zonosReadyHideTimer = null;

function renderLoadBar() {
    if(!el.loadBar || !el.loadLabel || !el.loadMeta || !el.loadFill) return;
    const activeId = LOAD_TASK_PRIORITY.find(id => activeLoadTasks.has(id));
    if(!activeId) {
        el.loadBar.hidden = true;
        return;
    }
    const task = activeLoadTasks.get(activeId);
    el.loadBar.hidden = false;
    el.loadLabel.textContent = task.label || 'Loading...';
    const total = Number(task.total);
    const loaded = Number(task.loaded ?? 0);
    if(Number.isFinite(total) && total > 0) {
        const clamped = Math.max(0, Math.min(loaded, total));
        const pct = Math.round((clamped / total) * 100);
        el.loadFill.classList.remove('is-indeterminate');
        el.loadFill.style.width = `${pct}%`;
        el.loadMeta.textContent = total >= 1024 * 1024
            ? `${(clamped / 1024 ** 2).toFixed(0)} / ${(total / 1024 ** 2).toFixed(0)} MB (${pct}%)`
            : `${pct}%`;
    } else if(Number.isFinite(task.percent)) {
        const pct = Math.max(0, Math.min(100, Math.round(task.percent)));
        el.loadFill.classList.remove('is-indeterminate');
        el.loadFill.style.width = `${pct}%`;
        el.loadMeta.textContent = task.meta || `${pct}%`;
    } else {
        el.loadFill.classList.add('is-indeterminate');
        el.loadFill.style.width = '';
        el.loadMeta.textContent = task.meta || '';
    }
}

function setLoadTask(id, state) {
    activeLoadTasks.set(id, state);
    renderLoadBar();
}

function clearLoadTask(id) {
    if(activeLoadTasks.delete(id)) renderLoadBar();
}

// ============================================================================
// Knowledge Pack Preload + Local Stockfish 18 WASM Engine (MultiPV=3)
// ============================================================================
const kpSlowTimer = setTimeout(() => {
    setLoadTask('knowledge', { label: 'Loading Pena knowledge pack...' });
}, 180);
const knowledgePackReady = ensureKnowledgePackLoaded()
    .catch(err => console.warn('[Pena Knowledge Pack]', err))
    .finally(() => {
        clearTimeout(kpSlowTimer);
        clearLoadTask('knowledge');
    });

const COACH_SF_WORKER_URL = new URL('../app/assets/engines/stockfish-18-lite-single/stockfish-18-lite-single.js', import.meta.url).href;
const COACH_SF_DEPTH = 16;
const COACH_SF_MOVETIME_MS = 1800;

class CoachStockfishEngine {
    constructor() {
        this.worker = null;
        this.readyPromise = null;
        this.queue = Promise.resolve();
        this.cache = new Map();
        this.failed = false;
        this.latestBackgroundFen = '';
        this.activeBackgroundCancel = null;
    }

    cancelBackground() {
        this.latestBackgroundFen = '';
        const cancel = this.activeBackgroundCancel;
        if(cancel) cancel();
    }

    init() {
        if(this.failed) return Promise.reject(new Error('Stockfish unavailable'));
        if(this.readyPromise) return this.readyPromise;
        const sfSlowTimer = setTimeout(() => {
            setLoadTask('stockfish', { label: 'Loading Stockfish 18 engine...' });
        }, 180);
        const clearSfLoad = () => {
            clearTimeout(sfSlowTimer);
            clearLoadTask('stockfish');
        };
        this.readyPromise = new Promise((resolve, reject) => {
            try {
                const worker = new Worker(COACH_SF_WORKER_URL);
                this.worker = worker;
                const timeout = setTimeout(() => {
                    clearSfLoad();
                    this.failed = true;
                    worker.terminate();
                    this.worker = null;
                    reject(new Error('Stockfish startup timed out'));
                }, 45000);
                const onMsg = event => {
                    const line = String(event.data || '').trim();
                    if(line === 'uciok') {
                        worker.postMessage('setoption name Hash value 32');
                        worker.postMessage('setoption name MultiPV value 3');
                        worker.postMessage('isready');
                    } else if(line === 'readyok') {
                        clearTimeout(timeout);
                        clearSfLoad();
                        worker.removeEventListener('message', onMsg);
                        resolve(worker);
                    }
                };
                worker.addEventListener('message', onMsg);
                worker.addEventListener('error', err => {
                    clearTimeout(timeout);
                    clearSfLoad();
                    this.failed = true;
                    reject(err);
                });
                worker.postMessage('uci');
            } catch(err) {
                clearSfLoad();
                this.failed = true;
                reject(err);
            }
        });
        return this.readyPromise;
    }

    lines(fen, { depth = COACH_SF_DEPTH, multipv = 3, movetime = COACH_SF_MOVETIME_MS, background = false } = {}) {
        const targetDepth = Math.max(8, Math.min(20, Number(depth) || COACH_SF_DEPTH));
        const targetMultiPv = Math.max(1, Math.min(4, Number(multipv) || 3));
        const cacheKey = `${fen}|${targetDepth}|${targetMultiPv}`;
        if(this.cache.has(cacheKey)) return Promise.resolve(this.cache.get(cacheKey));

        if(background) {
            this.latestBackgroundFen = fen;
        } else {
            this.cancelBackground();
        }

        const run = async () => {
            if(background && this.latestBackgroundFen !== fen) return [];
            if(this.cache.has(cacheKey)) return this.cache.get(cacheKey);
            const worker = await this.init();
            if(background && this.latestBackgroundFen !== fen) return [];
            let cancelled = false;
            const parsed = await new Promise(resolve => {
                const byPv = new Map();
                let settled = false;
                let cancelStopTimer = null;
                const finish = () => {
                    if(settled) return;
                    settled = true;
                    clearTimeout(timer);
                    clearTimeout(cancelStopTimer);
                    worker.removeEventListener('message', onMsg);
                    if(background && this.activeBackgroundCancel === cancelNow) {
                        this.activeBackgroundCancel = null;
                    }
                    const result = [...byPv.entries()]
                        .sort((a, b) => a[0] - b[0])
                        .map(([, entry]) => {
                            const uci = entry.pv[0] || '';
                            return {
                                firstMoveUci: uci,
                                uci,
                                pvUci: entry.pv,
                                pv: entry.pv,
                                depth: entry.depth,
                                cp: entry.cp,
                                mate: entry.mate,
                                score: { cp: entry.cp, mate: entry.mate }
                            };
                        })
                        .filter(item => item.firstMoveUci);
                    resolve(result);
                };
                const cancelNow = () => {
                    if(cancelled || settled) return;
                    cancelled = true;
                    try { worker.postMessage('stop'); } catch {}
                    clearTimeout(cancelStopTimer);
                    cancelStopTimer = setTimeout(finish, 180);
                };
                if(background) this.activeBackgroundCancel = cancelNow;
                const onMsg = event => {
                    const line = String(event.data || '').trim();
                    if(line.startsWith('info ') && line.includes(' pv ')) {
                        const dMatch = line.match(/\bdepth\s+(\d+)/);
                        const pvIdxMatch = line.match(/\bmultipv\s+(\d+)/);
                        const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
                        const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
                        const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
                        if(pvMatch) {
                            const idx = pvIdxMatch ? Number(pvIdxMatch[1]) : 1;
                            const d = dMatch ? Number(dMatch[1]) : 1;
                            const prev = byPv.get(idx);
                            if(!prev || d >= prev.depth) {
                                byPv.set(idx, {
                                    depth: d,
                                    cp: cpMatch ? Number(cpMatch[1]) : null,
                                    mate: mateMatch ? Number(mateMatch[1]) : null,
                                    pv: pvMatch[1].trim().split(/\s+/)
                                });
                            }
                        }
                    } else if(line.startsWith('bestmove ')) {
                        finish();
                    }
                };
                const timer = setTimeout(() => {
                    try { worker.postMessage('stop'); } catch {}
                    setTimeout(finish, 180);
                }, Math.max(700, movetime));
                worker.addEventListener('message', onMsg);
                worker.postMessage(`setoption name MultiPV value ${targetMultiPv}`);
                worker.postMessage(`position fen ${fen}`);
                worker.postMessage(`go depth ${targetDepth} movetime ${Math.max(700, movetime)}`);
            });
            if(parsed.length && (!background || !cancelled)) {
                if(this.cache.size > 64) {
                    this.cache.delete(this.cache.keys().next().value);
                }
                this.cache.set(cacheKey, parsed);
            }
            return cancelled ? [] : parsed;
        };

        this.queue = this.queue.then(run, run);
        return this.queue;
    }
}

const stockfishEngine = new CoachStockfishEngine();
stockfishEngine.init().catch(() => {});

async function gatherCoachTopLines(targetFen, { needMultiPv = true, timeoutMs = 2000 } = {}) {
    const atlas = lookupOpeningAtlas(targetFen);
    if(atlas?.bestUci && atlas.sfVerified && (!needMultiPv || atlas.secondUci)) {
        const atlasLines = [{ firstMoveUci: atlas.bestUci, cp: atlas.evalCp, mate: null, pvUci: [atlas.bestUci], depth: 18 }];
        if(atlas.secondUci) {
            atlasLines.push({ firstMoveUci: atlas.secondUci, cp: atlas.evalCp !== null ? atlas.evalCp - 18 : null, mate: null, pvUci: [atlas.secondUci], depth: 18 });
        }
        return atlasLines;
    }
    try {
        const raw = await Promise.race([
            stockfishEngine.lines(targetFen, { depth: COACH_SF_DEPTH, multipv: needMultiPv ? 3 : 2, movetime: timeoutMs }),
            new Promise(resolve => setTimeout(() => resolve([]), timeoutMs + 350))
        ]);
        if(Array.isArray(raw) && raw.length) return raw;
    } catch {}
    return [];
}

async function gatherCoachMoveEvalOracle(analysisFen, moveUci, timeoutMs = 1000) {
    const b = safeChess(analysisFen);
    if(!b) return null;
    const mv = resolveMove(b, moveUci);
    if(!mv) return null;
    b.move(mv);
    if(b.in_checkmate()) return { playedCp: 10000, playedMate: 1, refutUci: '' };
    if(b.in_stalemate() || b.in_draw()) return { playedCp: 0, playedMate: null, refutUci: '' };
    try {
        const oppLines = await Promise.race([
            stockfishEngine.lines(b.fen(), { depth: 12, multipv: 1, movetime: timeoutMs }),
            new Promise(resolve => setTimeout(() => resolve([]), timeoutMs + 300))
        ]);
        const top = Array.isArray(oppLines) ? oppLines[0] : null;
        if(!top) return null;
        return {
            playedCp: Number.isFinite(top.cp) ? -top.cp : null,
            playedMate: Number.isFinite(top.mate) ? -top.mate : null,
            refutUci: top.firstMoveUci || '',
            refutPvUci: Array.isArray(top.pvUci) ? top.pvUci : (top.firstMoveUci ? [top.firstMoveUci] : [])
        };
    } catch {
        return null;
    }
}

// ============================================================================
// Board Geometry & Authentic A.C.A.S Polygon Arrow Overlay
// ============================================================================
function activePlayerColor() {
    const pov = el.povSelect.value;
    if(pov === 'w' || pov === 'b') return pov;
    return game.turn();
}

function legalDestsFor(chessInstance) {
    const dests = new Map();
    for(const move of chessInstance.moves({ verbose: true })) {
        if(!dests.has(move.from)) dests.set(move.from, []);
        dests.get(move.from).push(move.to);
    }
    return dests;
}

function isKingInCheck(chessInstance) {
    if(typeof chessInstance.in_check === 'function') return chessInstance.in_check();
    if(typeof chessInstance.inCheck === 'function') return chessInstance.inCheck();
    return false;
}

function squareCenter(sq, orient) {
    const file = FILES.indexOf(String(sq || '')[0]);
    const rank = Number(String(sq || '')[1]);
    if(file < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
    const col = orient === 'black' ? 7 - file : file;
    const row = orient === 'black' ? rank - 1 : 8 - rank;
    return { x: col * 100, y: row * 100, cx: col * 100 + 50, cy: row * 100 + 50 };
}

function highlightFill(role) {
    switch(String(role || 'context').toLowerCase()) {
        case 'warn': case 'danger': case 'threat': case 'blunder': return 'rgba(220, 38, 38, 0.42)';
        case 'relation': case 'idea': case 'plan': return 'rgba(30, 144, 255, 0.38)';
        case 'good': case 'best': case 'move': return 'rgba(50, 205, 50, 0.40)';
        default: return 'rgba(234, 179, 8, 0.42)';
    }
}

function highlightStroke(role) {
    switch(String(role || 'context').toLowerCase()) {
        case 'warn': case 'danger': case 'threat': case 'blunder': return 'rgba(185, 28, 28, 0.85)';
        case 'relation': case 'idea': case 'plan': return 'rgba(29, 78, 216, 0.80)';
        case 'good': case 'best': case 'move': return 'rgba(21, 128, 61, 0.82)';
        default: return 'rgba(180, 120, 10, 0.82)';
    }
}

function renderAcasArrowPolygon(from, to, arrow, scale = 0.85) {
    const dx = from.cx - to.cx;
    const dy = from.cy - to.cy;
    const distance = Math.hypot(dx, dy);
    if(distance < 8) return '';
    const angleDeg = Math.atan2(dy, dx) * (180 / Math.PI) - 90;
    const role = String(arrow?.role || arrow?.kind || arrow?.tone || 'move').toLowerCase();

    let arrowType = 'best';
    let fillColor = 'limegreen';
    let opacity = 0.62;
    if(role === 'threat' || role === 'warn' || role === 'danger' || role === 'attack' || role === 'pin' || role === 'skewer') {
        arrowType = 'opponent';
        fillColor = 'crimson';
        opacity = 0.58;
    } else if(role === 'plan' || role === 'relation' || role === 'idea' || role === 'control') {
        arrowType = arrow?.dashed || role === 'plan' ? 'futureTinted' : 'secondary';
        fillColor = arrow?.color || 'dodgerblue';
        opacity = role === 'plan' ? 0.56 : 0.54;
    }

    const cfg = moveArrowConfig(arrowType, fillColor, opacity, scale);
    const lineWidth = cfg.lineWidth;
    const arrowheadWidth = cfg.arrowheadWidth;
    const arrowheadHeight = Math.min(cfg.arrowheadHeight, distance * 0.65);
    const startOffset = Math.min(cfg.startOffset, distance * 0.25);

    const fromX = from.cx;
    const fromY = from.cy;
    const pts = [
        [fromX - lineWidth / 2, fromY - startOffset],
        [fromX - lineWidth / 2, fromY - distance + arrowheadHeight],
        [fromX - arrowheadWidth / 2, fromY - distance + arrowheadHeight],
        [fromX, fromY - distance],
        [fromX + arrowheadWidth / 2, fromY - distance + arrowheadHeight],
        [fromX + lineWidth / 2, fromY - distance + arrowheadHeight],
        [fromX + lineWidth / 2, fromY - startOffset]
    ].map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');

    return `<polygon points="${pts}" transform="rotate(${angleDeg.toFixed(2)} ${fromX} ${fromY})" style="${cfg.style.replace(/\n/g, ' ')}"/>`;
}

function renderRegionShapes(region) {
    const sqs = Array.isArray(region?.squares) ? region.squares : [];
    const coords = sqs.map(sq => squareCenter(sq, orientation)).filter(Boolean);
    if(!coords.length) return { shapes: '', label: '' };
    const color = region.color || '#5f8895';
    const minX = Math.min(...coords.map(c => c.x));
    const maxX = Math.max(...coords.map(c => c.x + 100));
    const minY = Math.min(...coords.map(c => c.y));
    const maxY = Math.max(...coords.map(c => c.y + 100));

    const isRect = ((maxX - minX) / 100) * ((maxY - minY) / 100) === coords.length;
    const shapeParts = coords.map(c => isRect
        ? `<rect x="${c.x}" y="${c.y}" width="100" height="100" fill="${color}" fill-opacity="0.28" shape-rendering="crispEdges"/>`
        : `<rect x="${c.x}" y="${c.y}" width="100" height="100" fill="${color}" fill-opacity="0.28" shape-rendering="crispEdges"/><rect x="${c.x + 1}" y="${c.y + 1}" width="98" height="98" fill="none" stroke="${color}" stroke-width="2" opacity="0.65" shape-rendering="crispEdges"/>`);
    if(isRect) {
        shapeParts.push(`<rect x="${minX + 3.5}" y="${minY + 3.5}" width="${maxX - minX - 7}" height="${maxY - minY - 7}" rx="6" fill="none" stroke="rgba(0, 0, 0, 0.45)" stroke-width="7" stroke-dasharray="16 10"/>`);
        shapeParts.push(`<rect x="${minX + 3.5}" y="${minY + 3.5}" width="${maxX - minX - 7}" height="${maxY - minY - 7}" rx="6" fill="none" stroke="${color}" stroke-width="4.5" stroke-dasharray="16 10" opacity="0.95"/>`);
    }
    let labelMarkup = '';
    if(region.label) {
        const labelText = String(region.label).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const anchorPos = !isRect ? (squareCenter(region.anchor, orientation) || coords[Math.floor(coords.length / 2)]) : null;
        const cx = anchorPos ? anchorPos.cx : (minX + maxX) / 2;
        const ty = anchorPos ? (anchorPos.y + 28) : (minY + 28);
        labelMarkup = `<g class="coach-region-label" data-cx="${cx.toFixed(1)}" data-ty="${ty.toFixed(1)}" data-min-x="${minX.toFixed(1)}" data-max-x="${maxX.toFixed(1)}" data-min-y="${minY.toFixed(1)}" data-max-y="${maxY.toFixed(1)}">`
            + `<text x="${cx.toFixed(1)}" y="${(ty + 0.5).toFixed(1)}" text-anchor="middle" font-family="'Mona Sans', 'Rubik', sans-serif" font-size="21" font-weight="700" fill="rgba(18, 24, 28, 0.5)" stroke="rgba(18, 24, 28, 0.5)" stroke-width="3.6" stroke-linejoin="round" style="paint-order: stroke;">${labelText}</text>`
            + `<text x="${cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" font-family="'Mona Sans', 'Rubik', sans-serif" font-size="21" font-weight="700" fill="#ffffff" stroke="#12181c" stroke-width="3.2" stroke-linejoin="round" style="paint-order: stroke;">${labelText}</text>`
            + `</g>`;
    }
    return { shapes: shapeParts.join(''), label: labelMarkup };
}

function clearOverlay() {
    el.overlay.innerHTML = '';
}

function renderArrowsAndSquares({ arrows = [], squares = [], regions = [] } = {}) {
    const baseParts = [];
    const arrowParts = [];
    const labelParts = [];

    for(const region of regions) {
        const rendered = renderRegionShapes(region);
        if(rendered.shapes) baseParts.push(rendered.shapes);
        if(rendered.label) labelParts.push(rendered.label);
    }
    for(const sqItem of squares) {
        const sq = typeof sqItem === 'string' ? sqItem : sqItem?.square || sqItem?.sq;
        const pos = squareCenter(sq, orientation);
        if(!pos) continue;
        const role = typeof sqItem === 'object' ? (sqItem.role || sqItem.kind || sqItem.tone) : 'context';
        baseParts.push(`<rect x="${pos.x}" y="${pos.y}" width="100" height="100" fill="${highlightFill(role)}" shape-rendering="crispEdges"/>`);
        baseParts.push(`<rect x="${pos.x + 2}" y="${pos.y + 2}" width="96" height="96" fill="none" stroke="${highlightStroke(role)}" stroke-width="4" opacity="0.85" shape-rendering="crispEdges"/>`);
    }
    const normalizedArrows = arrows.map((a, idx) => Array.isArray(a)
        ? { from: a[0], to: a[1], role: idx === 0 ? 'move' : 'threat' }
        : a);
    const hasDistinctPrimaryMove = normalizedArrows.length > 1 && normalizedArrows[0]?.role === 'move' && normalizedArrows.slice(1).some(a => a?.role !== 'move');
    normalizedArrows.forEach((arrow, idx) => {
        const from = squareCenter(arrow?.from, orientation);
        const to = squareCenter(arrow?.to, orientation);
        if(!from || !to) return;
        const scale = (hasDistinctPrimaryMove && idx === 0) ? 0.84 : 0.78;
        arrowParts.push(renderAcasArrowPolygon(from, to, arrow, scale));
    });

    el.overlay.innerHTML = [...baseParts, ...arrowParts, ...labelParts].join('');
    const placedBoxes = [];
    for(const group of el.overlay.querySelectorAll('.coach-region-label')) {
        const texts = group.querySelectorAll('text');
        const fg = texts[texts.length - 1];
        if(!fg) continue;
        const measured = typeof fg.getComputedTextLength === 'function' ? fg.getComputedTextLength() : 0;
        const textLen = measured || ((fg.textContent || '').length * 11.5);
        const halfW = (textLen / 2) + 5;
        const desiredCx = Number(group.dataset.cx);
        const desiredTy = Number(group.dataset.ty);
        if(!Number.isFinite(desiredCx) || !Number.isFinite(desiredTy)) continue;

        const minX = halfW + 6;
        const maxX = 800 - halfW - 6;
        const clampX = x => Math.max(minX, Math.min(maxX, x));
        const clampY = y => Math.max(26, Math.min(792, y));
        const makeBox = (x, y) => ({ left: x - halfW, right: x + halfW, top: y - 19, bottom: y + 7 });
        const overlapsAny = box => placedBoxes.some(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top);
        const firstCollision = box => placedBoxes.find(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top);

        let finalX = clampX(desiredCx);
        let finalY = clampY(desiredTy);
        if(overlapsAny(makeBox(finalX, finalY))) {
            let placed = false;
            for(const dy of [28, -28, 56, -56, 84, -84, 112, -112]) {
                const candY = clampY(finalY + dy);
                if(!overlapsAny(makeBox(finalX, candY))) {
                    finalY = candY;
                    placed = true;
                    break;
                }
            }
            if(!placed) {
                const hit = firstCollision(makeBox(finalX, finalY));
                if(hit) {
                    for(const candX of [clampX(hit.left - halfW - 6), clampX(hit.right + halfW + 6)]) {
                        if(!overlapsAny(makeBox(candX, finalY))) {
                            finalX = candX;
                            break;
                        }
                    }
                }
            }
        }

        if(Math.abs(finalX - desiredCx) > 0.25 || Math.abs(finalY - desiredTy) > 0.25) {
            texts.forEach((t, idx) => {
                t.setAttribute('x', finalX.toFixed(1));
                t.setAttribute('y', (idx === 0 && texts.length > 1 ? finalY + 0.5 : finalY).toFixed(1));
            });
        }
        placedBoxes.push(makeBox(finalX, finalY));
    }
}

function slideHasVisuals(slide) {
    if(!slide) return false;
    return (slide.regions || slide.references?.regions || []).length > 0
        || (slide.squares || slide.references?.squares || []).length > 0
        || (slide.arrows || slide.references?.arrows || []).length > 0;
}

function renderSlideOverlay(slide) {
    if(!slide) { clearOverlay(); return; }
    renderArrowsAndSquares({
        arrows: slide.arrows || slide.references?.arrows || [],
        squares: slide.squares || slide.references?.squares || [],
        regions: slide.regions || slide.references?.regions || []
    });
}

let coachToastEl = null;
let coachToastTimer = null;

function showCoachToast(message, { error = false, duration = 3600 } = {}) {
    const text = String(message || '').trim();
    if(!text) return;
    if(!coachToastEl) {
        coachToastEl = document.createElement('div');
        coachToastEl.id = 'coach-toast';
        coachToastEl.className = 'coach-toast';
        coachToastEl.setAttribute('role', 'status');
        coachToastEl.setAttribute('aria-live', 'polite');
        coachToastEl.addEventListener('click', () => {
            clearTimeout(coachToastTimer);
            coachToastEl?.classList.remove('is-visible');
        });
        document.body.appendChild(coachToastEl);
    }
    coachToastEl.textContent = text;
    coachToastEl.dataset.error = error ? 'true' : 'false';
    coachToastEl.classList.add('is-visible');
    clearTimeout(coachToastTimer);
    coachToastTimer = setTimeout(() => {
        coachToastEl?.classList.remove('is-visible');
    }, duration);
}

function setBoardStatus(text, { error = false, demo = false } = {}) {
    el.boardStatus.textContent = text;
    el.boardStatus.dataset.error = error ? 'true' : 'false';
    el.boardStatus.dataset.demo = demo ? 'true' : 'false';
}

function updateNavButtons() {
    el.btnUndo.disabled = activeDemo || timelineIndex <= 0;
    el.btnRedo.disabled = activeDemo || timelineIndex >= timeline.length - 1;
    el.btnReset.disabled = activeDemo || (timelineIndex === 0 && game.fen() === baseFen);
}

function clearAllActiveSentenceHighlights() {
    el.feed?.querySelectorAll('.coach-sentence.is-active').forEach(node => {
        node.classList.remove('is-active');
    });
}

function setActiveSentenceHighlight(index) {
    clearAllActiveSentenceHighlights();
    if(index >= 0 && currentSentenceEls[index]) {
        currentSentenceEls[index].classList.add('is-active');
    }
}

function resetVisualStateForPositionChange({ advanceEpoch = true } = {}) {
    if(advanceEpoch) {
        boardEpoch++;
        activeActionToken++;
    }
    stopSpeaking();
    slideController.clear('position-change');
    clearAllActiveSentenceHighlights();
    currentSlides = [];
    currentSentenceEls = [];
    el.btnReplaySpeech.disabled = true;
    el.feed?.querySelectorAll('.coach-msg-ghost').forEach(node => node.remove());
    syncClearChatButton();
    isBusy = false;
    setControlsDisabled(false);
    el.feed?.classList.remove('is-thinking');
    clearOverlay();
}

function enterDemoSlide(slide) {
    if(!activeDemo) {
        savedLiveFen = game.fen();
        activeDemo = true;
    }
    el.exitDemoBtn.hidden = false;
    const badge = slide?.badgeText || 'Concept lesson';
    const title = slide?.title || '';
    const statusLabel = (!title || title.toLowerCase() === badge.toLowerCase()) ? badge : `${badge}: ${title}`;
    setBoardStatus(statusLabel, { demo: true });
    if(slide?.fen) {
        cg.set({
            fen: slide.fen,
            turnColor: slide.fen.split(' ')[1] === 'b' ? 'black' : 'white',
            movable: { color: undefined, dests: new Map() },
            lastMove: slide.highlightFrom && slide.highlightTo ? [slide.highlightFrom, slide.highlightTo] : undefined
        });
    }
    updateNavButtons();
    renderSlideOverlay(slide);
}

function exitDemoMode() {
    if(!activeDemo) return;
    activeDemo = false;
    if(activeDemoSession) {
        activeDemoSession.pillButtons?.forEach(btn => {
            btn.classList.remove('is-active-slide');
            btn.setAttribute('aria-pressed', 'false');
        });
        activeDemoSession = null;
    }
    el.exitDemoBtn.hidden = true;
    slideController.clear('demo-exit');
    clearAllActiveSentenceHighlights();
    syncBoardFromGame(savedLiveFen || game.fen());
    setBoardStatus(turnStatusText());
    updateNavButtons();
    clearOverlay();
}

function turnStatusText(prefix = '') {
    if(game.in_checkmate()) return `${prefix}Checkmate (${game.turn() === 'w' ? 'Black' : 'White'} won)`;
    if(game.in_stalemate()) return `${prefix}Stalemate (draw)`;
    if(game.in_draw()) return `${prefix}Draw`;
    return `${prefix}${game.turn() === 'w' ? 'White' : 'Black'} to move`;
}

const slideController = createSlidePlaybackController({
    onShowSlide(slide) {
        if(!slide) { clearOverlay(); return; }
        const directIdx = currentSlides.indexOf(slide);
        const idx = directIdx >= 0 ? directIdx : (Number.isInteger(slide.index) ? slide.index : -1);
        if(slide.isDemo) {
            enterDemoSlide(slide);
            if(activeDemoSession && idx >= 0 && idx < activeDemoSession.slides.length) {
                activeDemoSession.currentIndex = idx;
                activeDemoSession.pillButtons?.forEach((p, i) => {
                    p.classList.toggle('is-active-slide', i === idx);
                    p.setAttribute('aria-pressed', String(i === idx));
                });
                activeDemoSession.pillButtons?.[idx]?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
                if(activeDemoSession.prevBtn) activeDemoSession.prevBtn.disabled = idx <= 0;
                if(activeDemoSession.nextBtn) activeDemoSession.nextBtn.disabled = idx >= activeDemoSession.slides.length - 1;
            }
        } else {
            if(slide.boardFenKey && slide.boardFenKey !== fenBoardKey(game.fen())) {
                clearOverlay();
                clearAllActiveSentenceHighlights();
                return;
            }
            if(activeDemo) exitDemoMode();
            if(slideHasVisuals(slide)) renderSlideOverlay(slide);
            else clearOverlay();
        }
        if(idx >= 0) setActiveSentenceHighlight(idx);
    },
    onClear() {
        clearOverlay();
        clearAllActiveSentenceHighlights();
    }
});

function showSlideNow(slide, { speechDriven = false } = {}) {
    slideController.activateSlide(slide, { persistent: true, speechDriven });
}

// ============================================================================
// ChessgroundX Board & FEN / PGN Timeline
// ============================================================================
const cg = Chessground(el.board, {
    fen: baseFen,
    orientation,
    coordinates: true,
    animation: { enabled: true, duration: 140 },
    movable: {
        free: false,
        color: 'both',
        dests: new Map(),
        events: { after: onBoardMove }
    }
});

function syncBoardFromGame(fenOverride = '') {
    const fen = fenOverride || game.fen();
    const turnColor = game.turn() === 'b' ? 'black' : 'white';
    const entry = timeline[timelineIndex];
    cg.set({
        fen,
        orientation,
        turnColor,
        check: isKingInCheck(game),
        lastMove: entry?.lastMove || undefined,
        animation: { enabled: true, duration: 140 },
        movable: {
            free: false,
            color: turnColor,
            dests: legalDestsFor(game)
        }
    });
    el.fenInput.value = fen;
    updateNavButtons();
}

function rebuildGameArcTo(index) {
    const me = activePlayerColor();
    gameArc = new GameArcTracker({ playerColor: me });
    for(let i = 1; i <= index; i++) {
        const entry = timeline[i];
        if(entry?.beforeFen && entry?.uci) {
            gameArc.recordPly({
                beforeFen: entry.beforeFen,
                fen: entry.fen,
                uci: entry.uci,
                san: entry.san,
                color: entry.color
            });
        }
    }
}

const STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function isLikelyCompleteFen(raw) {
    const text = String(raw || '').trim();
    if(!text) return false;
    const parts = text.split(/\s+/);
    if(parts.length < 4 || parts.length > 6) return false;
    const ranks = parts[0].split('/');
    if(ranks.length !== 8) return false;
    return /^[wb]$/.test(parts[1]);
}

function looksLikePgn(raw) {
    const text = String(raw || '').trim();
    if(!text) return false;
    return /\b1\.\s*[a-hKQRBNO]/i.test(text) || /^\[[A-Za-z0-9_]+\s+"[^"]*"\]/m.test(text) || text.includes('\n');
}

function extractFirstPgnGame(raw) {
    const text = String(raw || '').replace(/^\uFEFF/, '').trim();
    if(!text) return '';
    // Keep only the first game when a .pgn file bundles multiple games
    const secondEventIdx = text.search(/(?:\r?\n){2,}\[Event\s+"/);
    return secondEventIdx >= 0 ? text.slice(0, secondEventIdx).trim() : text;
}

function parsePgnWithChessJs(raw) {
    let firstGame = extractFirstPgnGame(raw);
    if(!firstGame) return null;
    // chess.js requires [SetUp "1"] whenever a [FEN "..."] header is used
    if(/^\s*\[FEN\s+"[^"]+"\]/mi.test(firstGame) && !/^\s*\[SetUp\s+"1"\]/mi.test(firstGame)) {
        firstGame = firstGame.replace(/^\s*\[FEN\s+"[^"]+"\]/mi, match => `[SetUp "1"]\n${match.trim()}`);
    }
    const probe = new Chess();
    let ok = false;
    try {
        ok = Boolean(probe.load_pgn(firstGame, { sloppy: true }));
    } catch {
        return null;
    }
    if(!ok) return null;
    const verboseMoves = probe.history({ verbose: true });
    if(!verboseMoves?.length) {
        // Handle PGNs containing only headers (e.g. a custom [FEN "..."] setup position)
        const fenMatch = firstGame.match(/^\s*\[FEN\s+"([^"]+)"\]/mi);
        if(fenMatch) {
            return { startFen: fenMatch[1].trim(), entries: [] };
        }
        return null;
    }
    const headers = typeof probe.header === 'function' ? probe.header() : {};
    const fenMatch = firstGame.match(/^\s*\[FEN\s+"([^"]+)"\]/mi);
    const startFen = (headers?.FEN || fenMatch?.[1] || STANDARD_START_FEN).trim();
    const replayer = new Chess();
    try {
        if(replayer.load(startFen) === false) return null;
    } catch {
        return null;
    }
    const entries = [];
    for(const mv of verboseMoves) {
        const beforeFen = replayer.fen();
        const played = replayer.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
        if(!played) break;
        entries.push({
            beforeFen,
            fen: replayer.fen(),
            san: played.san,
            uci: `${played.from}${played.to}${played.promotion || ''}`,
            color: played.color
        });
    }
    if(!entries.length) return null;
    return { startFen, entries };
}

function applyParsedPgn(parsed, cleaned, { persist = true, statusLabel = '', notify = true } = {}) {
    baseFen = parsed.startFen || parsed.entries[0]?.beforeFen || STANDARD_START_FEN;
    timeline = [{ fen: baseFen, beforeFen: '', san: '', uci: '', color: '', lastMove: null }];
    for(const e of parsed.entries) {
        timeline.push({
            fen: e.fen,
            beforeFen: e.beforeFen,
            san: e.san,
            uci: e.uci,
            color: e.color,
            lastMove: e.uci ? [e.uci.slice(0, 2), e.uci.slice(2, 4)] : null
        });
    }
    timelineIndex = timeline.length - 1;
    game.load(timeline[timelineIndex].fen);
    lastLoadedInput = cleaned.length <= MAX_STORED_INPUT_LEN ? cleaned : game.fen();
    lastTurnRecord = null;
    lastActionId = '';
    lastAutoCommentPly = -99;
    rebuildGameArcTo(timelineIndex);
    syncBoardFromGame();
    renderAdaptiveQuickRow();
    const count = parsed.entries.length;
    setBoardStatus(turnStatusText());
    if(notify) {
        const toastMsg = statusLabel
            ? (count ? `Loaded ${statusLabel} (${count} ${count === 1 ? 'ply' : 'plies'})` : `Loaded ${statusLabel}`)
            : (count ? `Loaded ${count} ${count === 1 ? 'ply' : 'plies'}` : 'Loaded position');
        showCoachToast(toastMsg);
    }
    if(persist) saveCoachPrefs();
    stockfishEngine.lines(game.fen(), { depth: COACH_SF_DEPTH, multipv: 3 }).catch(() => {});
    return true;
}

function loadInputPositionOrPgn(rawInput, { recordBase = true, persist = true, silent = false, statusLabel = '', notify = true } = {}) {
    const cleaned = String(rawInput || '').trim();
    if(!cleaned) return false;

    const resetViewState = () => {
        cancelPendingTimelineWork();
        exitDemoMode();
        closeAllDrawers();
        resetVisualStateForPositionChange();
    };

    // 1. Auto-detect inline PGN move list (e.g. "1. e4 e5 2. Nf3 ..." or "[Event ...] 1. d4 ...")
    const pgnParsed = extractInlinePgnEntries(cleaned);
    if(pgnParsed?.entries?.length) {
        resetViewState();
        return applyParsedPgn({ startFen: pgnParsed.entries[0].beforeFen, entries: pgnParsed.entries }, cleaned, { persist, statusLabel, notify });
    }

    // 2. Fallback to chess.js PGN parser (supports [FEN "..."] headers, short PGNs, and multi-game .pgn files)
    if(looksLikePgn(cleaned)) {
        const chessJsPgn = parsePgnWithChessJs(cleaned);
        if(chessJsPgn) {
            resetViewState();
            return applyParsedPgn(chessJsPgn, cleaned, { persist, statusLabel, notify });
        }
    }

    // 3. Otherwise parse as FEN
    const probe = new Chess();
    let loaded = false;
    try {
        loaded = probe.load(cleaned) !== false;
    } catch(error) {
        if(!silent) showCoachToast(`Invalid FEN or PGN: ${error?.message || 'check formatting.'}`, { error: true, duration: 4800 });
        return false;
    }
    if(!loaded) {
        if(!silent) showCoachToast('Invalid FEN or PGN: check piece placement and kings.', { error: true, duration: 4800 });
        return false;
    }

    resetViewState();
    game.load(probe.fen());
    if(recordBase) {
        baseFen = game.fen();
        timeline = [{ fen: baseFen, beforeFen: '', san: '', uci: '', color: '', lastMove: null }];
        timelineIndex = 0;
        gameArc = new GameArcTracker({ playerColor: activePlayerColor() });
    }
    lastLoadedInput = game.fen();
    lastTurnRecord = null;
    lastActionId = '';
    lastAutoCommentPly = -99;
    syncBoardFromGame();
    renderAdaptiveQuickRow();
    setBoardStatus(turnStatusText());
    if(notify && statusLabel) showCoachToast(`Loaded ${statusLabel}`);
    if(persist) saveCoachPrefs();
    stockfishEngine.lines(game.fen(), { depth: COACH_SF_DEPTH, multipv: 3 }).catch(() => {});
    return true;
}

async function onBoardMove(from, to) {
    cancelPendingTimelineWork();
    exitDemoMode();
    closeAllDrawers();
    resetVisualStateForPositionChange();
    const myEpoch = boardEpoch;

    const beforeFen = game.fen();
    const played = game.move({ from, to, promotion: 'q' });
    if(!played) {
        syncBoardFromGame();
        return;
    }
    const uci = `${played.from}${played.to}${played.promotion || ''}`;
    timeline = timeline.slice(0, timelineIndex + 1);
    timeline.push({
        fen: game.fen(),
        beforeFen,
        san: played.san,
        uci,
        color: played.color,
        lastMove: [from, to]
    });
    timelineIndex = timeline.length - 1;
    lastAutoLoadedRaw = '';
    lastTurnRecord = null;
    lastActionId = '';
    gameArc.playerColor = activePlayerColor();
    gameArc.recordPly({ beforeFen, fen: game.fen(), uci, san: played.san, color: played.color });
    syncBoardFromGame();
    lastLoadedInput = game.fen();
    el.presetSelect.value = 'custom';
    saveCoachPrefs();
    renderAdaptiveQuickRow();
    setBoardStatus(turnStatusText(`Played ${played.san}, `));

    // Optional selective auto-alerts (matches /app/ behavior!)
    const autoMode = el.autoCoachSelect.value;
    if(autoMode === 'quiet') return;
    if((game.in_checkmate() || game.in_stalemate()) && gameArc.entries.length >= 6) {
        await runCoachAction('GAME_REVIEW', { isAutomatic: true });
        return;
    }
    const me = activePlayerColor();
    const prevTop = await gatherCoachTopLines(beforeFen, { needMultiPv: false, timeoutMs: 900 });
    if(myEpoch !== boardEpoch) return;
    const currTop = await gatherCoachTopLines(game.fen(), { needMultiPv: false, timeoutMs: 900 });
    if(myEpoch !== boardEpoch) return;
    const prevSide = beforeFen.split(' ')[1];
    const currSide = game.fen().split(' ')[1];
    const prevCp = Number.isFinite(prevTop[0]?.cp) ? (prevSide === me ? prevTop[0].cp : -prevTop[0].cp) : null;
    const currCp = Number.isFinite(currTop[0]?.cp) ? (currSide === me ? currTop[0].cp : -currTop[0].cp) : null;
    gameArc.updateEntryEval(game.fen(), {
        evalCp: Number.isFinite(currCp) ? currCp : null,
        prevEvalCp: Number.isFinite(prevCp) ? prevCp : null,
        bestUci: prevTop[0]?.firstMoveUci || ''
    });
    if(played?.color === me && Number.isFinite(prevCp) && Number.isFinite(currCp)) {
        eloCalibrator.recordMove({ evalBefore: prevCp, evalAfter: currCp });
    }
    const autoCal = eloCalibrator.estimate({ gameHistory: gameArc?.entries || [], playerColor: me });
    const currentPly = gameArc.entries.length;
    const pliesSinceLastAuto = Math.max(0, currentPly - lastAutoCommentPly);
    const alert = evaluateSelectiveAutoAlert({
        fen: game.fen(),
        beforeFen,
        playerColor: me,
        playedMove: played,
        prevEvalCp: prevCp,
        currEvalCp: currCp,
        prevBestUci: prevTop[0]?.firstMoveUci || '',
        topLines: currTop,
        chattiness: autoMode,
        pliesSinceLastAuto,
        gameHistory: gameArc?.entries || [],
        playerElo: autoCal.elo,
        eloBand: autoCal.eloBand,
        phraseSelector
    });
    if(alert) {
        lastAutoCommentPly = currentPly;
        lastTurnRecord = alert.turnRecord || null;
        lastActionId = 'AUTO_ALERT';
        const alertFenKey = fenBoardKey(game.fen());
        const slides = buildSentenceSlides(alert.text, game.fen(), {
            playerColor: me,
            visualAnchors: { arrows: (alert.arrows || []).map(([f, t]) => ({ from: f, to: t, role: 'threat' })), squares: alert.squares || [] }
        }).map(s => ({ ...s, boardFenKey: alertFenKey }));
        appendPenaMessage({ text: alert.text, slides, checkedPredicates: alert.checkedPredicates, boardFenKey: alertFenKey });
        renderAdaptiveQuickRow();
        speakSlides(slides);
    }
}

// ============================================================================
// Speech Synthesis: Instant Browser Voice OR Optional Local ZONOS3 Voice
// ============================================================================
const penaSpeech = new PenaSpeech(
    () => {},
    err => {
        clearTimeout(zonosReadyHideTimer);
        clearLoadTask('zonos');
        if(zonosAutoWarmup) {
            setBoardStatus(turnStatusText());
        } else {
            showCoachToast(`Voice fallback: ${err?.message || 'switched to browser voice'}`);
        }
        if(welcomePending) renderDynamicWelcome({ speak: true });
    },
    progress => {
        clearTimeout(zonosReadyHideTimer);
        const status = progress?.status;
        if(!status || status === 'preparing') {
            const total = Number(progress?.total);
            const loaded = Number(progress?.loaded ?? progress?.received ?? 0);
            const known = Number.isFinite(total) && total > 0;
            setLoadTask('zonos', {
                label: known ? 'Downloading ZONOS3 voice...' : 'Warming up ZONOS3 voice...',
                loaded,
                total: known ? total : NaN
            });
        } else if(status === 'ready') {
            zonosAutoWarmup = false;
            setLoadTask('zonos', { label: 'ZONOS3 voice ready', percent: 100, meta: '100%' });
            zonosReadyHideTimer = setTimeout(() => clearLoadTask('zonos'), 1100);
            if(welcomePending) renderDynamicWelcome({ speak: true });
        } else if(status === 'fallback') {
            clearLoadTask('zonos');
            el.voiceSelect.value = 'browser';
            if(savedPrefs.voice === 'zonos' || !zonosAutoWarmup) {
                saveCoachPrefs();
            }
            if(!zonosAutoWarmup) {
                showCoachToast('WebGPU unavailable, switched to browser voice');
            }
            if(welcomePending) renderDynamicWelcome({ speak: true });
        } else {
            clearLoadTask('zonos');
        }
    }
);

function stopSpeaking() {
    speechRunToken++;
    penaSpeech.stop();
    if(typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch {}
    }
    el.btnStopSpeech.disabled = true;
}

const coachAura = mountVoiceAura(el.feed?.parentElement, { theme: 'auto', height: 36 });
coachAura.attachSpeech(penaSpeech);

async function speakSlides(slides) {
    stopSpeaking();
    if(!Array.isArray(slides) || !slides.length) return;
    const voiceMode = el.voiceSelect.value;
    const myToken = ++speechRunToken;
    const myEpoch = boardEpoch;
    if(voiceMode === 'off') {
        const initialSlide = slides.find(slideHasVisuals) || slides[0];
        showSlideNow(initialSlide, { speechDriven: false });
        el.btnStopSpeech.disabled = true;
        return;
    }

    if(voiceMode === 'zonos' && !penaSpeech.gpuFallback && hasWebGpuSupport()) {
        el.btnStopSpeech.disabled = false;
        if(!penaSpeech.zonosReady) {
            await penaSpeech.prepare();
            if(myToken !== speechRunToken || myEpoch !== boardEpoch || el.voiceSelect.value !== 'zonos') return;
        }
        if(penaSpeech.zonosReady) {
            const joinedText = slides.map(s => spokenText(s.spokenText || s.text || '')).join(' ').trim();
            const controls = zonosControlsForText(joinedText);
            const zonosSettings = {
                penaSpeech: 'zonos',
                penaZonosVoice: DEFAULT_ZONOS_VOICE,
                penaSpeechRate: 1,
                languageCode: 'en',
                languageName: 'English'
            };
            slides.forEach((slide, idx) => {
                const phrase = spokenText(slide.spokenText || slide.text || '');
                if(!phrase) return;
                penaSpeech.say(phrase, zonosSettings, () => {}, [], {
                    controls,
                    isWelcome: slide.id === 'welcome',
                    expressionEligible: idx === 0,
                    onStart: () => {
                        if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
                        coachAura.wake();
                        showSlideNow(slide, { speechDriven: true });
                    },
                    onEnd: () => {
                        if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
                        if(idx === slides.length - 1) el.btnStopSpeech.disabled = true;
                    }
                });
            });
            return;
        }
        if(!penaSpeech.gpuFallback) {
            el.btnStopSpeech.disabled = true;
            return;
        }
    }

    showSlideNow(slides[0], { speechDriven: true });

    if(typeof window === 'undefined' || !('speechSynthesis' in window)) {
        el.btnStopSpeech.disabled = true;
        return;
    }
    const voices = window.speechSynthesis.getVoices() || [];
    const chosenVoice = pickFallbackBrowserVoice(voices, 'en');
    el.btnStopSpeech.disabled = false;

    const speakClauses = (clauses, cIdx, onDone) => {
        if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
        if(cIdx >= clauses.length) { onDone(); return; }
        const clause = clauses[cIdx];
        const utter = new SpeechSynthesisUtterance(clause.text);
        utter.lang = chosenVoice?.lang || 'en-US';
        if(chosenVoice) utter.voice = chosenVoice;
        utter.rate = BROWSER_FALLBACK_SPEECH_RATE;
        utter.onstart = () => {
            if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
            coachAura.wake({ pulse: 0.78 });
        };
        utter.onboundary = () => {
            if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
            coachAura.wake({ pulse: 0.78 });
        };
        utter.onend = () => {
            if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
            const pauseMs = cIdx < clauses.length - 1 ? clause.pauseAfterMs : 0;
            if(pauseMs > 0) {
                setTimeout(() => {
                    if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
                    speakClauses(clauses, cIdx + 1, onDone);
                }, pauseMs);
            } else {
                speakClauses(clauses, cIdx + 1, onDone);
            }
        };
        utter.onerror = () => {
            if(myToken === speechRunToken && myEpoch === boardEpoch) {
                el.btnStopSpeech.disabled = true;
            }
        };
        window.speechSynthesis.speak(utter);
    };

    const speakIndex = idx => {
        if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
        if(idx >= slides.length) {
            el.btnStopSpeech.disabled = true;
            return;
        }
        const slide = slides[idx];
        const rawSentence = slide.spokenText || slide.text || '';
        const clauses = splitBrowserTtsClauses(spokenText(rawSentence) || rawSentence);
        if(!clauses.length) { speakIndex(idx + 1); return; }
        showSlideNow(slide, { speechDriven: true });
        speakClauses(clauses, 0, () => {
            if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
            if(idx + 1 < slides.length) {
                setTimeout(() => {
                    if(myToken !== speechRunToken || myEpoch !== boardEpoch) return;
                    speakIndex(idx + 1);
                }, 260);
            } else {
                el.btnStopSpeech.disabled = true;
            }
        });
    };
    speakIndex(0);
}

// ============================================================================
// Chat Feed, Verified `checked` Badge & Multi-Slide Demo/Review Controls
// ============================================================================
function syncFeedScrollFade() {
    const wrap = el.feed?.parentElement;
    if(!wrap || !wrap.classList.contains('coach-feed-wrap')) return;
    const topFade = Math.min(1, Math.max(0, el.feed.scrollTop / 24));
    const remaining = Math.max(0, el.feed.scrollHeight - el.feed.clientHeight - el.feed.scrollTop);
    const bottomFade = Math.min(1, Math.max(0, remaining / 24));
    wrap.style.setProperty('--feed-top-fade', topFade.toFixed(3));
    wrap.style.setProperty('--feed-bottom-fade', bottomFade.toFixed(3));
    wrap.classList.toggle('has-scroll-above', el.feed.scrollTop > 1);
    wrap.classList.toggle('has-scroll-below', remaining > 1);
}

let welcomePending = false;
let initialPositionSource = 'preset';
let firstCoachVisitPending = false;

function syncClearChatButton() {
    if(el.btnClearChat) el.btnClearChat.disabled = !el.feed?.querySelector('.coach-msg:not(.coach-welcome)');
}

function renderDynamicWelcome({ speak = false, isClearChat = false, silentPositionSwap = false } = {}) {
    if(!el.feed) return;
    if(el.feed.querySelector('.coach-msg:not(.coach-welcome)')) {
        welcomePending = false;
        return;
    }
    const waitingForZonos = el.voiceSelect?.value === 'zonos'
        && hasWebGpuSupport()
        && !penaSpeech.zonosReady
        && !penaSpeech.gpuFallback;
    if(waitingForZonos) {
        welcomePending = true;
        el.feed.querySelectorAll('.coach-welcome').forEach(node => node.remove());
        syncClearChatButton();
        return;
    }
    welcomePending = false;
    el.feed.querySelectorAll('.coach-welcome').forEach(node => node.remove());
    const useFirstTime = firstCoachVisitPending && !isClearChat && !silentPositionSwap;
    if(useFirstTime) firstCoachVisitPending = false;
    const text = buildDynamicWelcome({
        ...readLocalMatchStats(),
        mode: 'coach',
        fen: game.fen(),
        isPgn: timeline.length > 1,
        restoredFromSave: initialPositionSource === 'saved',
        fromUrl: initialPositionSource === 'url',
        isClearChat,
        silentPositionSwap,
        ...(useFirstTime ? { isFirstTime: true } : {})
    });
    const bubble = document.createElement('div');
    bubble.className = 'coach-msg coach-msg-pena coach-welcome';
    bubble.textContent = text;
    el.feed.appendChild(bubble);
    el.feed.scrollTop = el.feed.scrollHeight;
    syncFeedScrollFade();
    syncClearChatButton();
    if(speak && el.voiceSelect?.value !== 'off') {
        speakSlides([{ id: 'welcome', text, spokenText: text, arrows: [], squares: [] }]);
    }
}

function refreshWelcomeForPositionSwap() {
    initialPositionSource = 'preset';
    if(welcomePending || !el.feed) return;
    if(el.feed.querySelector('.coach-msg:not(.coach-welcome)')) return;
    if(!el.feed.querySelector('.coach-welcome')) return;
    renderDynamicWelcome({ speak: false, silentPositionSwap: true });
}

function clearChatHistory() {
    activeActionToken++;
    isBusy = false;
    setControlsDisabled(false);
    stopSpeaking();
    if(activeDemo) exitDemoMode();
    slideController.clear('clear-chat');
    clearAllActiveSentenceHighlights();
    clearOverlay();
    closeAllDrawers();
    currentSlides = [];
    currentSentenceEls = [];
    lastTurnRecord = null;
    lastActionId = '';
    phraseSelector.reset();
    if(el.feed) {
        el.feed.innerHTML = '';
        coachFeedExtraPad = 0;
        el.feed.style.paddingBottom = '';
        el.feed.scrollTop = 0;
        el.feed.classList.remove('is-thinking');
    }
    welcomePending = false;
    el.btnReplaySpeech.disabled = true;
    el.btnStopSpeech.disabled = true;
    syncFeedScrollFade();
    syncClearChatButton();
    renderAdaptiveQuickRow();
}

let coachFeedExtraPad = 0;

function scrollFeedToTurn(anchorNode) {
    if(!el.feed) return;
    if(!anchorNode || !el.feed.contains(anchorNode)) {
        if(coachFeedExtraPad) {
            coachFeedExtraPad = 0;
            el.feed.style.paddingBottom = '';
        }
        el.feed.scrollTop = Math.max(0, el.feed.scrollHeight - el.feed.clientHeight);
        return;
    }
    const anchorRect = anchorNode.getBoundingClientRect();
    const feedRect = el.feed.getBoundingClientRect();
    const anchorTop = Math.max(0, el.feed.scrollTop + (anchorRect.top - feedRect.top) - 14);
    const naturalHeight = Math.max(0, el.feed.scrollHeight - coachFeedExtraPad);
    const tailHeight = Math.max(0, naturalHeight - anchorTop);
    const extraPad = anchorTop > 1 ? Math.ceil(Math.max(0, el.feed.clientHeight - tailHeight)) : 0;
    if(Math.abs(extraPad - coachFeedExtraPad) > 1) {
        coachFeedExtraPad = extraPad;
        el.feed.style.paddingBottom = extraPad ? `${14 + extraPad}px` : '';
    }
    const maxScroll = Math.max(0, el.feed.scrollHeight - el.feed.clientHeight);
    el.feed.scrollTop = Math.min(maxScroll, anchorTop);
}

function appendUserMessage(text) {
    welcomePending = false;
    el.feed.querySelector('.coach-welcome')?.remove();
    const div = document.createElement('div');
    div.className = 'coach-msg coach-msg-user';
    div.textContent = text;
    el.feed.appendChild(div);
    scrollFeedToTurn(div);
    syncFeedScrollFade();
    syncClearChatButton();
}

function appendPenaGhost() {
    welcomePending = false;
    el.feed.querySelector('.coach-welcome')?.remove();
    const wrapper = document.createElement('div');
    wrapper.className = 'coach-msg coach-msg-pena coach-msg-ghost';
    wrapper.setAttribute('aria-label', 'Analyzing position');
    wrapper.innerHTML = '<span class="coach-ghost-line" style="width:92%;"></span><span class="coach-ghost-line" style="width:78%;"></span><span class="coach-ghost-line" style="width:46%;"></span>';
    el.feed.appendChild(wrapper);
    const ghostAnchor = wrapper.previousElementSibling?.classList.contains('coach-msg-user')
        ? wrapper.previousElementSibling
        : wrapper;
    scrollFeedToTurn(ghostAnchor);
    syncFeedScrollFade();
    syncClearChatButton();
    return wrapper;
}

let lastPointerX = null;
let lastPointerY = null;
let hoverGuardOrigin = null;

function armSentenceHoverGuard() {
    hoverGuardOrigin = { x: lastPointerX, y: lastPointerY };
    el.feed?.classList.add('is-hover-suppressed');
}

function clearSentenceHoverGuard() {
    hoverGuardOrigin = null;
    el.feed?.classList.remove('is-hover-suppressed');
}

document.addEventListener('pointermove', event => {
    const x = event.clientX;
    const y = event.clientY;
    if(hoverGuardOrigin) {
        if(hoverGuardOrigin.x === null || hoverGuardOrigin.y === null) {
            hoverGuardOrigin = { x, y };
        } else if(Math.hypot(x - hoverGuardOrigin.x, y - hoverGuardOrigin.y) >= 6) {
            clearSentenceHoverGuard();
        }
    }
    lastPointerX = x;
    lastPointerY = y;
}, { passive: true });

function explainGlossaryTerm(termId) {
    const term = getGlossaryTerm(termId);
    if(!term) return;
    closeAllDrawers();
    stopSpeaking();
    appendUserMessage(`What is ${term.questionLabel}?`);
    const related = term.relatedDemoId ? getConceptDemo(term.relatedDemoId) : null;
    let relatedControls = null;
    if(related) {
        const bar = document.createElement('div');
        bar.className = 'coach-glossary-actions';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'coach-demo-pill coach-glossary-demo-btn';
        btn.innerHTML = `<i class="bi bi-easel2" aria-hidden="true"></i><span>Show ${related.title} on board</span>`;
        btn.addEventListener('click', () => runCoachAction('CONCEPT_DEMOS', { conceptId: related.id }));
        bar.appendChild(btn);
        relatedControls = { element: bar };
    }
    const text = term.explanation;
    const slides = [{
        id: `glossary-${term.id}`,
        index: 0,
        total: 1,
        text,
        spokenText: text,
        conceptId: term.id,
        references: { arrows: [], squares: [], regions: [], moves: [], plans: [], relations: [], frames: [] }
    }];
    appendPenaMessage({ text, slides, demoControls: relatedControls });
    speakSlides(slides);
}

function appendLinkedConceptText(container, text, { excludeId = '' } = {}) {
    const raw = String(text || '');
    const hits = findExplainableTerms(raw, { excludeId });
    if(!hits.length) {
        container.textContent = raw;
        return;
    }
    let cursor = 0;
    for(const hit of hits) {
        if(hit.start > cursor) container.appendChild(document.createTextNode(raw.slice(cursor, hit.start)));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'coach-concept-term';
        btn.dataset.conceptId = hit.id;
        btn.dataset.termKind = hit.kind;
        btn.textContent = hit.text;
        btn.title = hit.kind === 'lesson'
            ? `${hit.title}: ${hit.summary} (Click to see on the board)`
            : `${hit.title}: ${hit.summary} (Click to explain)`;
        btn.addEventListener('click', event => {
            event.stopPropagation();
            if(hit.kind === 'lesson') {
                runCoachAction('CONCEPT_DEMOS', { conceptId: hit.demoId });
            } else {
                explainGlossaryTerm(hit.id);
            }
        });
        container.appendChild(btn);
        cursor = hit.end;
    }
    if(cursor < raw.length) container.appendChild(document.createTextNode(raw.slice(cursor)));
}

function appendPenaMessage({ text, slides = [], checkedPredicates = [], demoControls = null, replaceNode = null, boardFenKey = '' }) {
    welcomePending = false;
    el.feed.querySelector('.coach-welcome')?.remove();
    const wrapper = document.createElement('div');
    wrapper.className = 'coach-msg coach-msg-pena';

    const msgFenKey = demoControls ? '' : (boardFenKey || fenBoardKey(game.fen()));
    const boundSlides = slides.map(s => {
        if(s && !s.isDemo && !s.boardFenKey && msgFenKey) s.boardFenKey = msgFenKey;
        return s;
    });

    const body = document.createElement('div');
    body.className = 'coach-sentences';
    const sentenceNodes = [];
    if(boundSlides.length) {
        boundSlides.forEach((slide, idx) => {
            if(idx > 0) body.appendChild(document.createTextNode(' '));
            const span = document.createElement('span');
            span.className = 'coach-sentence';
            appendLinkedConceptText(span, slide.spokenText || slide.text || '', { excludeId: slide.conceptId || '' });
            span.title = 'Click to show this step on the board';
            span.addEventListener('click', () => {
                clearSentenceHoverGuard();
                if(!slide.isDemo && msgFenKey && msgFenKey !== fenBoardKey(game.fen())) return;
                if(slide.isDemo && demoControls?.onJump) {
                    stopSpeaking();
                    demoControls.onJump(idx);
                    return;
                }
                clearAllActiveSentenceHighlights();
                span.classList.add('is-active');
                showSlideNow(slide, { speechDriven: false });
            });
            body.appendChild(span);
            sentenceNodes.push(span);
        });
    } else {
        appendLinkedConceptText(body, text);
    }
    wrapper.appendChild(body);

    if(demoControls?.element) {
        wrapper.appendChild(demoControls.element);
    }

    const facts = (checkedPredicates || []).filter(Boolean);
    if(facts.length) {
        const details = document.createElement('details');
        details.className = 'coach-checks';
        const summary = document.createElement('summary');
        summary.innerHTML = `${CHECK_SHIELD_SVG}<span>${facts.length} checked</span>${CHECK_CHEVRON_SVG}`;
        const ul = document.createElement('ul');
        for(const fact of facts) {
            const li = document.createElement('li');
            li.textContent = fact;
            ul.appendChild(li);
        }
        details.append(summary, ul);
        wrapper.appendChild(details);
    }

    if(replaceNode && replaceNode.parentNode === el.feed) {
        el.feed.replaceChild(wrapper, replaceNode);
    } else {
        el.feed.appendChild(wrapper);
    }
    armSentenceHoverGuard();
    const turnAnchor = wrapper.previousElementSibling?.classList.contains('coach-msg-user')
        ? wrapper.previousElementSibling
        : wrapper;
    scrollFeedToTurn(turnAnchor);
    syncFeedScrollFade();
    currentSlides = boundSlides;
    currentSentenceEls = sentenceNodes;
    el.btnReplaySpeech.disabled = !boundSlides.length;
    syncClearChatButton();
}

// ============================================================================
// Adaptive Quick Chips & Zero-Shift Drawers (More, What if..., Concept lessons)
// ============================================================================
function closeAllDrawers() {
    const hadOpenDrawer = !el.moreDrawer.hidden || !el.whatIfDrawer.hidden || !el.conceptsDrawer.hidden;
    el.moreDrawer.hidden = true;
    el.whatIfDrawer.hidden = true;
    el.conceptsDrawer.hidden = true;
    if(hadOpenDrawer) armSentenceHoverGuard();
    el.btnMoreChips.setAttribute('aria-expanded', 'false');
    el.quickAskChips.querySelectorAll('[data-chip-action="WHAT_IF_PICKER"], [data-chip-action="CONCEPT_DEMOS"]').forEach(b => {
        b.setAttribute('aria-expanded', 'false');
    });
}

function syncQuickRowOverflow() {
    const row = el.quickAskChips;
    if(!row) return;
    const chips = [...row.querySelectorAll('.coach-quick-btn')];
    for(const chip of chips) chip.hidden = false;
    if(row.clientWidth <= 0) return;
    for(let i = chips.length - 1; i >= 1 && row.scrollWidth > row.clientWidth + 1; i--) {
        chips[i].hidden = true;
    }
}

function renderAdaptiveQuickRow() {
    const me = activePlayerColor();
    const gameOver = game.in_checkmate() || game.in_stalemate() || game.in_draw();
    const entries = gameArc.entries || [];
    const actions = computeAdaptiveChipRow({
        fen: game.fen(),
        playerColor: me,
        lastActionId,
        gameOver,
        hasLastPlayerMove: entries.some(e => e.color === me),
        hasLastOpponentMove: entries.some(e => e.color !== me),
        whyStreak: lastTurnRecord?.whyStreak || 0,
        unrevealedHint: Boolean(lastTurnRecord?.withheldDestination)
    });
    el.quickAskChips.replaceChildren();
    for(const actId of actions) {
        const meta = CHIP_CATALOG[actId];
        if(!meta) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'coach-quick-btn';
        btn.dataset.chipAction = actId;
        btn.textContent = meta.fallback;
        btn.disabled = isBusy;
        el.quickAskChips.appendChild(btn);
    }
    syncQuickRowOverflow();
}

function renderMoreDrawer() {
    if(el.moreGroups.childElementCount > 0) return;
    for(const group of MORE_GROUPS) {
        const section = document.createElement('div');
        const heading = document.createElement('h3');
        heading.className = 'coach-more-group-title';
        heading.textContent = group.title;
        const grid = document.createElement('div');
        grid.className = 'coach-drawer-grid';
        for(const actId of group.actions) {
            const meta = CHIP_CATALOG[actId];
            if(!meta) continue;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'coach-quick-btn';
            btn.dataset.chipAction = actId;
            btn.textContent = meta.fallback;
            grid.appendChild(btn);
        }
        section.append(heading, grid);
        el.moreGroups.appendChild(section);
    }
}

function renderWhatIfDrawer() {
    const me = activePlayerColor();
    const cand = buildWhatIfPickerCandidates(game.fen(), me);
    el.whatIfDrawer.querySelectorAll('.coach-filter-pill').forEach(pill => {
        pill.setAttribute('aria-pressed', String(pill.dataset.pieceFilter === whatIfFilter));
    });
    const filtered = (cand.moves || []).filter(m => whatIfFilter === 'all' || m.piece === whatIfFilter);
    el.whatIfMoves.replaceChildren();
    if(!filtered.length) {
        const empty = document.createElement('span');
        empty.className = 'coach-whatif-empty';
        empty.textContent = 'No legal moves for that piece filter.';
        el.whatIfMoves.appendChild(empty);
        return;
    }
    for(const m of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `coach-quick-btn${m.isTopTempting ? ' is-top-tempting' : ''}`;
        btn.dataset.chipAction = 'WHAT_IF_MOVE';
        btn.dataset.moveUci = m.uci;
        btn.dataset.moveSan = m.san;
        btn.textContent = m.san;
        btn.addEventListener('pointerenter', event => {
            if(event.pointerType === 'touch' || activeDemo) return;
            renderArrowsAndSquares({ arrows: [[m.from, m.to]], squares: [m.to] });
        });
        btn.addEventListener('pointerleave', () => {
            if(!activeDemo) clearOverlay();
        });
        el.whatIfMoves.appendChild(btn);
    }
}

function renderConceptsDrawer() {
    if(el.conceptsList.childElementCount > 0) return;
    for(const demo of CONCEPT_DEMOS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'coach-quick-btn';
        btn.dataset.conceptDemoId = demo.id;
        btn.textContent = demo.title;
        btn.title = demo.summary || demo.title;
        el.conceptsList.appendChild(btn);
    }
}

function setControlsDisabled(disabled) {
    for(const btn of el.quickBar.querySelectorAll('button')) {
        btn.disabled = disabled;
    }
}

function launchSlideSession(title, slides, { labelText = title, badgeText = 'Concept lesson' } = {}) {
    if(!slides?.length) return;
    const controls = document.createElement('div');
    controls.className = 'coach-demo-controls';
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', `${title} slides`);

    const steps = document.createElement('div');
    steps.className = 'coach-demo-steps';
    steps.addEventListener('wheel', event => {
        if(steps.scrollWidth <= steps.clientWidth) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if(!delta) return;
        event.preventDefault();
        steps.scrollLeft += delta;
    }, { passive: false });

    const session = { slides, currentIndex: 0, pillButtons: [], prevBtn: null, nextBtn: null };
    const activate = idx => {
        activeDemoSession = session;
        const clamped = Math.max(0, Math.min(slides.length - 1, idx));
        session.currentIndex = clamped;
        session.pillButtons.forEach((p, i) => {
            p.classList.toggle('is-active-slide', i === clamped);
            p.setAttribute('aria-pressed', String(i === clamped));
        });
        session.pillButtons[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        if(session.prevBtn) session.prevBtn.disabled = clamped <= 0;
        if(session.nextBtn) session.nextBtn.disabled = clamped >= slides.length - 1;
        const target = slides[clamped];
        showSlideNow({ ...target, badgeText }, { speechDriven: false });
    };
    session.activate = activate;

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'coach-demo-pill coach-demo-nav';
    prevBtn.innerHTML = '<i class="bi bi-chevron-left" aria-hidden="true"></i>';
    prevBtn.title = 'Previous slide';
    prevBtn.setAttribute('aria-label', 'Previous slide');
    prevBtn.addEventListener('click', () => { stopSpeaking(); activate(session.currentIndex - 1); });
    session.prevBtn = prevBtn;
    controls.appendChild(prevBtn);

    slides.forEach((_, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'coach-demo-pill';
        pill.textContent = `${idx + 1}`;
        pill.setAttribute('aria-label', `Slide ${idx + 1} of ${slides.length}`);
        pill.title = `Slide ${idx + 1} of ${slides.length}`;
        pill.setAttribute('aria-pressed', String(idx === 0));
        pill.addEventListener('click', () => { stopSpeaking(); activate(idx); });
        session.pillButtons.push(pill);
        steps.appendChild(pill);
    });
    controls.appendChild(steps);

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'coach-demo-pill coach-demo-nav';
    nextBtn.innerHTML = '<i class="bi bi-chevron-right" aria-hidden="true"></i>';
    nextBtn.title = 'Next slide';
    nextBtn.setAttribute('aria-label', 'Next slide');
    nextBtn.addEventListener('click', () => { stopSpeaking(); activate(session.currentIndex + 1); });
    session.nextBtn = nextBtn;
    controls.appendChild(nextBtn);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'coach-demo-pill coach-demo-back';
    backBtn.innerHTML = '<i class="bi bi-arrow-return-left" aria-hidden="true"></i>';
    backBtn.title = 'Back to board';
    backBtn.setAttribute('aria-label', 'Back to board');
    backBtn.addEventListener('click', () => {
        stopSpeaking();
        exitDemoMode();
        backBtn.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>';
        backBtn.classList.add('is-confirmed');
        clearTimeout(backBtn._confirmTimer);
        backBtn._confirmTimer = setTimeout(() => {
            backBtn.innerHTML = '<i class="bi bi-arrow-return-left" aria-hidden="true"></i>';
            backBtn.classList.remove('is-confirmed');
        }, 1200);
    });
    controls.appendChild(backBtn);

    activeDemoSession = session;
    const enrichedSlides = slides.map(s => ({ ...s, isDemo: true, badgeText }));
    const fullText = enrichedSlides.map(s => s.spokenText || s.text || '').join(' ');
    appendUserMessage(labelText);
    appendPenaMessage({ text: fullText, slides: enrichedSlides, demoControls: { element: controls, onJump: activate, session } });
    const waitingForZonos = el.voiceSelect.value === 'zonos' && !penaSpeech.zonosReady && !penaSpeech.gpuFallback && hasWebGpuSupport();
    if(!waitingForZonos) activate(0);
    speakSlides(enrichedSlides);
}

// ============================================================================
// Unified Action Runner (1:1 Parity with /app/ `service.js` `runPenaAction`)
// ============================================================================
async function runCoachAction(actionId, { moveUci = '', moveSan = '', conceptId = '', isAutomatic = false } = {}) {
    flushPendingTimelineCommit();
    if(actionId === 'WHAT_IF_PICKER') {
        const willOpen = el.whatIfDrawer.hidden;
        closeAllDrawers();
        if(willOpen) {
            renderWhatIfDrawer();
            el.whatIfDrawer.hidden = false;
            el.quickAskChips.querySelector('[data-chip-action="WHAT_IF_PICKER"]')?.setAttribute('aria-expanded', 'true');
        }
        return;
    }
    if(actionId === 'CONCEPT_DEMOS' && !conceptId) {
        const willOpen = el.conceptsDrawer.hidden;
        closeAllDrawers();
        if(willOpen) {
            renderConceptsDrawer();
            el.conceptsDrawer.hidden = false;
            el.quickAskChips.querySelector('[data-chip-action="CONCEPT_DEMOS"]')?.setAttribute('aria-expanded', 'true');
        }
        return;
    }

    if(isBusy) return;
    closeAllDrawers();
    stopSpeaking();

    if(conceptId) {
        const demoMeta = getConceptDemo(conceptId);
        const slides = buildConceptDemoSlides(conceptId);
        if(demoMeta && slides?.length) {
            launchSlideSession(demoMeta.title, slides, { labelText: `Lesson: ${demoMeta.title}`, badgeText: 'Concept lesson' });
            return;
        }
    }

    if(activeDemo) exitDemoMode();
    const myEpoch = boardEpoch;
    const myActionToken = ++activeActionToken;
    isBusy = true;
    setControlsDisabled(true);
    el.feed.classList.add('is-thinking');

    let ghostEl = null;
    let questionShown = false;
    let pendingTimer = null;
    const clearPendingTimer = () => {
        if(pendingTimer !== null) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
        }
    };
    try {
        await ensureKnowledgePackLoaded().catch(() => {});
        if(myEpoch !== boardEpoch) return;
        const fen = game.fen();
        const actionBoardFenKey = fenBoardKey(fen);
        const me = activePlayerColor();
        gameArc.playerColor = me;

        if(actionId === 'GAME_REVIEW') {
            if(!gameArc.entries.length) {
                appendUserMessage('Review game');
                appendPenaMessage({
                    text: 'Play a few moves on the board or paste a full PGN into the box at the top, then click "Review game" to step through the turning points.',
                    slides: []
                });
                return;
            }
            const gameResult = game.in_checkmate()
                ? { over: true, winner: game.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' }
                : (game.in_stalemate() ? { over: true, winner: null, reason: 'stalemate' } : (game.in_draw() ? { over: true, winner: null, reason: 'draw' } : null));
            const debrief = gameArc.buildGameDebrief(me, { result: gameResult });
            lastActionId = 'GAME_REVIEW';
            if(debrief?.tooEarly) {
                const text = debrief.summary || 'Play a few moves on the board or paste a full PGN into the box at the top, then click "Review game" to step through the turning points.';
                appendUserMessage('Review game');
                appendPenaMessage({ text, slides: [{ id: 's0', text, spokenText: text, arrows: [], squares: [], boardFenKey: actionBoardFenKey }], boardFenKey: actionBoardFenKey });
                return;
            }
            if(Array.isArray(debrief?.reviewSlides) && debrief.reviewSlides.length) {
                launchSlideSession('Game Review', debrief.reviewSlides, { labelText: isAutomatic ? 'Automatic game review' : 'Review game', badgeText: 'Game Review' });
            } else {
                const reviewCal = eloCalibrator.estimate({ gameHistory: gameArc?.entries || [], playerColor: me });
                if(gameResult?.over) eloCalibrator.recordGame(gameArc?.entries || [], me);
                const brief = buildDebriefBrief({ debrief, playerColor: me, studentEloBand: eloBandToLegacyRange(reviewCal.eloBand), result: gameResult, isAutomatic });
                const text = brief.realizedFallback || realizeDebrief(debrief, null, { result: gameResult, playerColor: me });
                const reviewSlides = buildSentenceSlides(text, fen, { playerColor: me }).map(s => ({ ...s, boardFenKey: actionBoardFenKey }));
                appendUserMessage('Review game');
                appendPenaMessage({ text, slides: reviewSlides, boardFenKey: actionBoardFenKey });
            }
            renderAdaptiveQuickRow();
            return;
        }

        const meta = CHIP_CATALOG[actionId];
        const userLabel = actionId === 'WHAT_IF_MOVE'
            ? `What if ${moveSan || moveUci}?`
            : (meta?.fallback || actionId);
        pendingTimer = setTimeout(() => {
            pendingTimer = null;
            if(myEpoch !== boardEpoch || myActionToken !== activeActionToken) return;
            questionShown = true;
            appendUserMessage(userLabel);
            ghostEl = appendPenaGhost();
        }, 140);

        setBoardStatus('Checking board with Stockfish 18...');
        const rawBoard = safeChess(fen);
        const analysisFen = (rawBoard && rawBoard.turn() !== me) ? (flipTurnFen(fen, me) || fen) : fen;
        const needMultiPv = ['SECOND_OPTION', 'WHAT_IF_MOVE', 'WHY', 'WORST_PIECE', 'TRADES', 'BEST_MOVE', 'SHOW_MOVE', 'SHOW_LINE'].includes(actionId);
        const topLines = await gatherCoachTopLines(analysisFen, { needMultiPv, timeoutMs: 1800 });
        if(myEpoch !== boardEpoch) {
            clearPendingTimer();
            return;
        }

        let moveEvalOracle = null;
        if(actionId === 'WHAT_IF_MOVE' && moveUci) {
            const alreadyInTop = topLines.some(l => l.firstMoveUci === moveUci && Number.isFinite(l.cp));
            const atlas = lookupOpeningAtlas(analysisFen);
            if(!alreadyInTop && !(atlas?.humanTrapUci === moveUci && atlas.trapWpLoss > 0)) {
                moveEvalOracle = await gatherCoachMoveEvalOracle(analysisFen, moveUci, 1000);
                if(myEpoch !== boardEpoch) {
                    clearPendingTimer();
                    return;
                }
            }
        }

        const currentEntry = timeline[timelineIndex];
        const beforeFen = currentEntry?.beforeFen || '';

        const actionCal = eloCalibrator.estimate({ gameHistory: gameArc?.entries || [], playerColor: me });
        const result = executeChipAction(actionId, {
            fen,
            beforeFen,
            playerColor: me,
            topLines,
            moveUci,
            moveEvalOracle,
            gameHistory: gameArc.entries || [],
            parentTurnRecord: lastTurnRecord,
            playerElo: actionCal.elo,
            eloBand: actionCal.eloBand,
            phraseSelector
        });

        lastTurnRecord = result.turnRecord || null;
        lastActionId = result.actionId || actionId;

        const anchorBoard = safeChess(result.analysisFen || analysisFen);
        const mappedArrows = (result.visual?.arrows || []).map(([from, to], idx) => {
            const moverColor = anchorBoard?.get(from)?.color;
            const role = (moverColor && moverColor !== me) ? 'threat' : (idx === 0 ? 'move' : 'plan');
            return { from, to, role };
        });
        const visualAnchors = result.visual
            ? {
                primaryMove: mappedArrows.find(a => a.role === 'move') || null,
                arrows: mappedArrows,
                squares: result.visual.squares || []
            }
            : null;
        const slides = buildSentenceSlides(result.text, result.analysisFen || analysisFen, {
            beforeFen,
            playerColor: me,
            visualAnchors,
            hideMoves: actionId === 'HINT' || actionId === 'DEEPER_CLUE' || Boolean(result.turnRecord?.withheldDestination)
        });

        // Guarantee every sentence slide inherits the result's exact verified arrows if sentence-level extraction found none!
        const enrichedSlides = slides.map((s, idx) => {
            const base = (idx === 0 && !slideHasVisuals(s) && visualAnchors && (visualAnchors.arrows.length || visualAnchors.squares.length))
                ? {
                    ...s,
                    arrows: visualAnchors.arrows,
                    squares: visualAnchors.squares,
                    references: { ...(s.references || {}), arrows: visualAnchors.arrows, squares: visualAnchors.squares }
                }
                : s;
            return { ...base, boardFenKey: actionBoardFenKey };
        });

        const sfDepth = topLines?.[0]?.depth;
        setBoardStatus(turnStatusText() + (sfDepth ? ` (Stockfish d${sfDepth})` : ''));
        clearPendingTimer();
        if(!questionShown) {
            questionShown = true;
            appendUserMessage(userLabel);
        }
        appendPenaMessage({
            text: result.text,
            slides: enrichedSlides,
            checkedPredicates: result.checkedPredicates || [],
            replaceNode: ghostEl,
            boardFenKey: actionBoardFenKey
        });
        ghostEl = null;
        renderAdaptiveQuickRow();
        speakSlides(enrichedSlides);
    } catch(error) {
        if(myEpoch !== boardEpoch) return;
        clearPendingTimer();
        appendPenaMessage({
            text: `Could not analyze that position: ${error?.message || 'unexpected error'}.`,
            slides: [],
            replaceNode: ghostEl
        });
        ghostEl = null;
    } finally {
        clearPendingTimer();
        if(ghostEl && ghostEl.parentNode) ghostEl.remove();
        if(myActionToken === activeActionToken) {
            isBusy = false;
            setControlsDisabled(false);
            el.feed.classList.remove('is-thinking');
        }
    }
}

// ============================================================================
// Wire UI Events
// ============================================================================
el.btnFlip.addEventListener('click', () => {
    flushPendingTimelineCommit();
    orientation = orientation === 'white' ? 'black' : 'white';
    cg.set({ orientation });
    saveCoachPrefs();
    const activeIdx = currentSentenceEls.findIndex(n => n.classList.contains('is-active'));
    const activeSlide = activeIdx >= 0 ? currentSlides[activeIdx] : null;
    if(activeSlide && (activeSlide.isDemo || !activeSlide.boardFenKey || activeSlide.boardFenKey === fenBoardKey(game.fen()))) {
        renderSlideOverlay(activeSlide);
    }
});

const TIMELINE_SETTLE_DELAY_MS = 180;
const FAST_SCRUB_THRESHOLD_MS = 110;
let timelineSettleTimer = null;
let enginePrefetchTimer = null;
let timelineScrubPending = false;
let pendingCommitOpts = null;
let lastTimelineStepAt = 0;

let autoLoadTimer = null;
let lastAutoLoadedRaw = '';

function cancelPendingTimelineWork() {
    clearTimeout(timelineSettleTimer);
    clearTimeout(enginePrefetchTimer);
    timelineSettleTimer = null;
    enginePrefetchTimer = null;
    timelineScrubPending = false;
    pendingCommitOpts = null;
    stockfishEngine.cancelBackground();
}

function scheduleEnginePrefetch(fen) {
    clearTimeout(enginePrefetchTimer);
    if(!fen || isBusy) return;
    const cacheKey = `${fen}|${COACH_SF_DEPTH}|3`;
    if(stockfishEngine.cache.has(cacheKey)) return;
    if(game.in_checkmate() || game.in_stalemate() || game.in_draw()) return;
    enginePrefetchTimer = setTimeout(() => {
        enginePrefetchTimer = null;
        if(isBusy || game.fen() !== fen) return;
        if(game.in_checkmate() || game.in_stalemate() || game.in_draw()) return;
        stockfishEngine.lines(fen, { depth: COACH_SF_DEPTH, multipv: 3, background: true }).catch(() => {});
    }, TIMELINE_SETTLE_DELAY_MS);
}

function renderBoardScrubFrame(entry, movedForward) {
    if(!entry) return;
    const turnColor = entry.fen.split(' ')[1] === 'b' ? 'black' : 'white';
    cg.set({
        fen: entry.fen,
        orientation,
        turnColor,
        check: false,
        lastMove: entry.lastMove || undefined,
        animation: { enabled: true, duration: 45 },
        movable: {
            free: false,
            color: undefined,
            dests: new Map()
        }
    });
    el.fenInput.value = entry.fen;
    updateNavButtons();
    const prefix = movedForward && entry.san ? `Move ${entry.san}, ` : '';
    setBoardStatus(`${prefix}${turnColor === 'black' ? 'Black' : 'White'} to move`);
}

function commitTimelinePosition({ movedForward = false, persistOnStart = false } = {}) {
    clearTimeout(timelineSettleTimer);
    timelineSettleTimer = null;
    timelineScrubPending = false;
    pendingCommitOpts = null;
    const entry = timeline[timelineIndex];
    if(!entry) return;
    game.load(entry.fen);
    if(timelineIndex === 0 && persistOnStart) {
        lastLoadedInput = baseFen;
        syncPresetSelectorForCurrentPosition();
    }
    rebuildGameArcTo(timelineIndex);
    lastTurnRecord = null;
    lastActionId = '';
    lastAutoCommentPly = -99;
    syncBoardFromGame();
    renderAdaptiveQuickRow();
    if(timelineIndex === 0 && persistOnStart) saveCoachPrefs();
    setBoardStatus(turnStatusText(movedForward && entry.san ? `Move ${entry.san}, ` : ''));
    scheduleEnginePrefetch(game.fen());
}

function flushPendingTimelineCommit() {
    if(!timelineScrubPending) return;
    commitTimelinePosition(pendingCommitOpts || {});
}

function syncPresetSelectorForCurrentPosition() {
    const trimmedInput = String(lastLoadedInput || '').trim();
    const matchedPreset = Object.entries(PRESETS).find(([, p]) =>
        p.isPgn ? p.fen.trim() === trimmedInput : (p.fen === baseFen && timeline.length === 1)
    );
    el.presetSelect.value = matchedPreset ? matchedPreset[0] : 'custom';
}

function tryAutoLoadFromField(raw) {
    const trimmed = String(raw || '').trim();
    if(!trimmed || trimmed === lastAutoLoadedRaw) return false;
    if(trimmed === game.fen() && !looksLikePgn(trimmed)) return false;
    const loaded = loadInputPositionOrPgn(trimmed, { recordBase: true, persist: true, silent: true });
    if(loaded) {
        lastAutoLoadedRaw = trimmed;
        syncPresetSelectorForCurrentPosition();
        refreshWelcomeForPositionSwap();
    }
    return loaded;
}

function jumpToTimelineIndex(nextIdx, { persistOnStart = false, rapid = false, allowFastScrub = true } = {}) {
    const clamped = Math.max(0, Math.min(timeline.length - 1, nextIdx));
    if(clamped === timelineIndex) return false;
    const now = performance.now();
    const isFast = allowFastScrub && (rapid || (now - lastTimelineStepAt < FAST_SCRUB_THRESHOLD_MS));
    lastTimelineStepAt = now;

    clearTimeout(enginePrefetchTimer);
    enginePrefetchTimer = null;
    stockfishEngine.cancelBackground();

    boardEpoch++;
    activeActionToken++;
    if(!timelineScrubPending) {
        exitDemoMode();
        closeAllDrawers();
        resetVisualStateForPositionChange({ advanceEpoch: false });
    } else {
        clearOverlay();
        clearAllActiveSentenceHighlights();
    }

    const movedForward = clamped > timelineIndex;
    timelineIndex = clamped;
    lastAutoLoadedRaw = '';
    lastTurnRecord = null;
    lastActionId = '';

    if(isFast) {
        renderBoardScrubFrame(timeline[timelineIndex], movedForward);
        timelineScrubPending = true;
        pendingCommitOpts = { movedForward, persistOnStart };
        clearTimeout(timelineSettleTimer);
        timelineSettleTimer = setTimeout(() => {
            commitTimelinePosition(pendingCommitOpts || {});
        }, TIMELINE_SETTLE_DELAY_MS);
    } else {
        clearTimeout(timelineSettleTimer);
        timelineSettleTimer = null;
        timelineScrubPending = false;
        pendingCommitOpts = null;
        commitTimelinePosition({ movedForward, persistOnStart });
    }
    return true;
}

el.btnUndo.addEventListener('click', () => {
    jumpToTimelineIndex(timelineIndex - 1);
});

el.btnRedo.addEventListener('click', () => {
    jumpToTimelineIndex(timelineIndex + 1);
});

el.btnReset.addEventListener('click', () => {
    jumpToTimelineIndex(0, { persistOnStart: true, allowFastScrub: false });
});

el.btnCopyFen.addEventListener('click', async () => {
    flushPendingTimelineCommit();
    try {
        await navigator.clipboard.writeText(game.fen());
        showCoachToast('Copied FEN to clipboard');
    } catch {
        el.fenInput.select();
    }
});

el.btnShare.addEventListener('click', async () => {
    flushPendingTimelineCommit();
    const url = new URL(window.location.href);
    url.searchParams.set('fen', game.fen());
    url.searchParams.set('o', orientation === 'black' ? 'b' : 'w');
    history.replaceState({}, '', url);
    try {
        await navigator.clipboard.writeText(url.toString());
        showCoachToast('Copied shareable link');
    } catch {
        showCoachToast('Updated URL with current position');
    }
});

el.fenForm.addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(autoLoadTimer);
    el.presetSelect.value = 'custom';
    const raw = el.fenInput.value;
    if(loadInputPositionOrPgn(raw, { recordBase: true })) {
        lastAutoLoadedRaw = raw.trim();
        syncPresetSelectorForCurrentPosition();
        refreshWelcomeForPositionSwap();
    }
});

el.fenInput.addEventListener('paste', event => {
    const pasted = event.clipboardData?.getData('text') || '';
    if(!pasted.trim()) return;
    clearTimeout(autoLoadTimer);
    if(tryAutoLoadFromField(pasted)) {
        event.preventDefault();
    }
});

el.fenInput.addEventListener('input', () => {
    clearTimeout(autoLoadTimer);
    const val = el.fenInput.value;
    const trimmed = val.trim();
    if(!trimmed) {
        lastAutoLoadedRaw = '';
        return;
    }
    if(isLikelyCompleteFen(trimmed)) {
        tryAutoLoadFromField(trimmed);
        return;
    }
    if(looksLikePgn(trimmed)) {
        autoLoadTimer = setTimeout(() => {
            tryAutoLoadFromField(el.fenInput.value);
        }, 120);
    }
});

el.btnLoadFen?.addEventListener('click', () => {
    el.pgnFileInput?.click();
});

el.pgnFileInput?.addEventListener('change', async () => {
    const file = el.pgnFileInput.files?.[0];
    el.pgnFileInput.value = '';
    if(!file) return;
    let text = '';
    try {
        text = await file.text();
    } catch {
        showCoachToast(`Could not read ${file.name}.`, { error: true, duration: 4800 });
        return;
    }
    clearTimeout(autoLoadTimer);
    lastAutoLoadedRaw = '';
    if(loadInputPositionOrPgn(text, { recordBase: true, persist: true, silent: false, statusLabel: file.name })) {
        el.presetSelect.value = 'custom';
        refreshWelcomeForPositionSwap();
    }
});

el.presetSelect.addEventListener('change', () => {
    const preset = PRESETS[el.presetSelect.value];
    if(!preset) return;
    clearTimeout(autoLoadTimer);
    lastAutoLoadedRaw = '';
    orientation = preset.orientation;
    loadInputPositionOrPgn(preset.fen, { recordBase: true, notify: false });
    refreshWelcomeForPositionSwap();
});

el.povSelect.addEventListener('change', () => {
    flushPendingTimelineCommit();
    gameArc.playerColor = activePlayerColor();
    lastTurnRecord = null;
    lastActionId = '';
    renderAdaptiveQuickRow();
    if(!el.whatIfDrawer.hidden) renderWhatIfDrawer();
    saveCoachPrefs();
});

el.autoCoachSelect.addEventListener('change', saveCoachPrefs);

el.voiceSelect.addEventListener('change', () => {
    if(el.voiceSelect.value === 'zonos') {
        zonosAutoWarmup = false;
        penaSpeech.prepare();
    } else {
        stopSpeaking();
        penaSpeech.unload();
        clearTimeout(zonosReadyHideTimer);
        clearLoadTask('zonos');
        if(welcomePending) renderDynamicWelcome({ speak: el.voiceSelect.value !== 'off' });
    }
    saveCoachPrefs();
});

el.exitDemoBtn.addEventListener('click', () => {
    stopSpeaking();
    exitDemoMode();
});

el.btnReplaySpeech.addEventListener('click', () => {
    if(currentSlides.length) speakSlides(currentSlides);
});

el.btnStopSpeech.addEventListener('click', () => {
    stopSpeaking();
});

el.btnClearChat?.addEventListener('click', clearChatHistory);

el.btnMoreChips.addEventListener('click', () => {
    const willOpen = el.moreDrawer.hidden;
    closeAllDrawers();
    if(willOpen) {
        renderMoreDrawer();
        el.moreDrawer.hidden = false;
        el.btnMoreChips.setAttribute('aria-expanded', 'true');
    }
});

document.getElementById('coach-chat-pane').addEventListener('click', event => {
    if(event.target.closest('[data-close-drawer]')) {
        closeAllDrawers();
        return;
    }
    const filterBtn = event.target.closest('.coach-filter-pill');
    if(filterBtn) {
        whatIfFilter = filterBtn.dataset.pieceFilter || 'all';
        renderWhatIfDrawer();
        return;
    }
    const demoBtn = event.target.closest('[data-concept-demo-id]');
    if(demoBtn) {
        runCoachAction('CONCEPT_DEMOS', { conceptId: demoBtn.dataset.conceptDemoId });
        return;
    }
    const chipBtn = event.target.closest('[data-chip-action]');
    if(chipBtn) {
        runCoachAction(chipBtn.dataset.chipAction, {
            moveUci: chipBtn.dataset.moveUci || '',
            moveSan: chipBtn.dataset.moveSan || ''
        });
    }
});

document.addEventListener('keydown', event => {
    if(event.defaultPrevented) return;
    const target = event.target;
    const isEditable = Boolean(
        target instanceof HTMLElement &&
        (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    );

    if(event.key === 'Escape') {
        if(isEditable) {
            target.blur();
            return;
        }
        const anyDrawerOpen = !el.moreDrawer.hidden || !el.whatIfDrawer.hidden || !el.conceptsDrawer.hidden;
        if(anyDrawerOpen) {
            closeAllDrawers();
            return;
        }
        if(activeDemo) {
            stopSpeaking();
            exitDemoMode();
            return;
        }
        stopSpeaking();
        return;
    }

    if(isEditable || event.ctrlKey || event.metaKey || event.altKey) return;

    const inSlideDemo = Boolean(activeDemo && activeDemoSession && typeof activeDemoSession.activate === 'function');
    if(event.key === 'ArrowLeft') {
        event.preventDefault();
        if(inSlideDemo) {
            stopSpeaking();
            activeDemoSession.activate(activeDemoSession.currentIndex - 1);
        } else {
            jumpToTimelineIndex(timelineIndex - 1, { rapid: event.repeat });
        }
        return;
    }
    if(event.key === 'ArrowRight') {
        event.preventDefault();
        if(inSlideDemo) {
            stopSpeaking();
            activeDemoSession.activate(activeDemoSession.currentIndex + 1);
        } else {
            jumpToTimelineIndex(timelineIndex + 1, { rapid: event.repeat });
        }
        return;
    }
    if(event.key === 'ArrowUp' || event.key === 'Home') {
        event.preventDefault();
        if(inSlideDemo) {
            stopSpeaking();
            activeDemoSession.activate(0);
        } else {
            jumpToTimelineIndex(0, { allowFastScrub: false });
        }
        return;
    }
    if(event.key === 'ArrowDown' || event.key === 'End') {
        event.preventDefault();
        if(inSlideDemo) {
            stopSpeaking();
            activeDemoSession.activate(activeDemoSession.slides.length - 1);
        } else {
            jumpToTimelineIndex(timeline.length - 1, { allowFastScrub: false });
        }
        return;
    }

    if(event.repeat) return;
    const key = event.key.toLowerCase();
    if(key === 'f') {
        el.btnFlip.click();
        return;
    }
    if(key === 'r') {
        if(currentSlides.length) speakSlides(currentSlides);
        return;
    }
    if(isBusy) return;
    if(key === 'h') runCoachAction('HINT');
    else if(key === 'w') runCoachAction('WHY');
    else if(key === 't') runCoachAction('THREATS');
    else if(key === 'p') runCoachAction('MAIN_PLAN');
    else if(key === 'b') runCoachAction('BEST_MOVE');
    else if(key === 'q') runCoachAction('WHAT_IF_PICKER');
    else if(key === 'm') el.btnMoreChips.click();
});

el.feed.addEventListener('scroll', syncFeedScrollFade, { passive: true });
if(typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
        syncFeedScrollFade();
        syncQuickRowOverflow();
    }).observe(el.feed);
}
syncFeedScrollFade();

// Boot from URL params (?fen=... | ?pgn=... | ?o=w|b), saved localStorage prefs, or default back-rank showcase
const savedPrefs = loadCoachPrefs();
firstCoachVisitPending = !Object.keys(savedPrefs).length
    && !window.localStorage?.getItem('penaFirstVisitSeenV1')
    && !window.localStorage?.getItem('penaRecentWelcomesV1')
    && !window.localStorage?.getItem('penaEloCalibrationV1');
if(savedPrefs.pov) el.povSelect.value = savedPrefs.pov;
if(savedPrefs.autoCoach) el.autoCoachSelect.value = savedPrefs.autoCoach;
if(savedPrefs.voice) {
    el.voiceSelect.value = (savedPrefs.voice === 'zonos' && !hasWebGpuSupport()) ? 'browser' : savedPrefs.voice;
} else {
    el.voiceSelect.value = (hasWebGpuSupport() && !isConstrainedConnection()) ? 'zonos' : 'browser';
}

const params = new URLSearchParams(window.location.search);
const urlFen = params.get('fen');
const urlPgn = params.get('pgn');
const urlOrient = (params.get('o') || params.get('orientation') || '').toLowerCase();
const hasUrlPosition = Boolean(urlPgn || urlFen);

if(urlOrient === 'b' || urlOrient === 'black') orientation = 'black';
else if(urlOrient === 'w' || urlOrient === 'white') orientation = 'white';
else if(!hasUrlPosition && savedPrefs.orientation) orientation = savedPrefs.orientation;

if(hasUrlPosition) {
    el.presetSelect.value = 'custom';
    if(loadInputPositionOrPgn(urlPgn || urlFen, { recordBase: true, persist: false, notify: false })) {
        initialPositionSource = 'url';
    } else {
        el.presetSelect.value = 'back-rank';
        orientation = 'white';
        initialPositionSource = 'preset';
        loadInputPositionOrPgn(PRESETS['back-rank'].fen, { recordBase: true, persist: false, notify: false });
    }
} else {
    el.presetSelect.value = savedPrefs.preset || 'back-rank';
    const hasSavedInput = Boolean(savedPrefs.lastInput);
    const initialInput = savedPrefs.lastInput || PRESETS[el.presetSelect.value]?.fen || PRESETS['back-rank'].fen;
    if(loadInputPositionOrPgn(initialInput, { recordBase: true, persist: false, notify: false })) {
        initialPositionSource = hasSavedInput ? 'saved' : 'preset';
    } else {
        el.presetSelect.value = 'back-rank';
        orientation = 'white';
        initialPositionSource = 'preset';
        loadInputPositionOrPgn(PRESETS['back-rank'].fen, { recordBase: true, persist: false, notify: false });
    }
}
el.boardShell?.classList.remove('is-loading');
renderDynamicWelcome({ speak: true });

// Defer ZONOS3 background download until core coaching pack + Stockfish finish loading
if(el.voiceSelect.value === 'zonos' && hasWebGpuSupport()) {
    zonosAutoWarmup = !savedPrefs.voice;
    Promise.allSettled([knowledgePackReady, stockfishEngine.init().catch(() => {})]).then(() => {
        if(el.voiceSelect.value === 'zonos' && !penaSpeech.zonosReady && !penaSpeech.preparing && !penaSpeech.gpuFallback) {
            penaSpeech.prepare();
        }
    });
}
