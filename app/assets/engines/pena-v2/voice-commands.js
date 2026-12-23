// Reusable always-listening voice command matcher & hybrid Web Speech / local Whisper listener for Pena.
// Maps spoken button names (and "what if <move>") strictly to available legal actions.

import { recognitionRequest } from './recognition.js';

const LOCAL_STT_PREF_KEY = 'penaVoiceBackendV1';

function hasLocalSttSupport() {
    if(typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    return Boolean(
        navigator.mediaDevices?.getUserMedia
        && (window.AudioContext || window.webkitAudioContext)
        && typeof AudioWorkletNode !== 'undefined'
        && typeof Worker !== 'undefined'
    );
}

function prefersLocalBackend() {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(LOCAL_STT_PREF_KEY) === 'local';
    } catch {
        return false;
    }
}

function rememberLocalBackend() {
    try {
        if(typeof localStorage !== 'undefined') localStorage.setItem(LOCAL_STT_PREF_KEY, 'local');
    } catch {}
}

const STOP_PHRASES = [
    'stop talking',
    'stop speaking',
    'be quiet',
    'shut up',
    'quiet',
    'silence',
    'cancel',
    'stop'
];

const CLEAR_PHRASES = [
    'clear chat',
    'clear history',
    'new chat',
    'reset chat'
];

const THANKS_PHRASES = [
    'thank you very much',
    'thank you so much',
    'thank you pena',
    'thanks a lot',
    'thanks pena',
    'much appreciated',
    'appreciate it',
    'thank you',
    'thank u',
    'tank you',
    'thanks',
    'tanks',
    'thx',
    'cheers',
    'kiitos',
    'kiitti'
];

const HELLO_PHRASES = [
    'hello pena', 'hey pena', 'hi pena', 'yo pena', 'sup pena',
    'good morning', 'good afternoon', 'good evening',
    'how are you', 'whats up', 'what is up', 'are you there', 'you there',
    'hello there', 'hey there', 'hi there',
    'hello', 'hallo', 'helo', 'hiya', 'hey', 'hi', 'yo', 'sup', 'moi', 'terve', 'moro'
];

// Ordered longest/most-specific phrases first within each action
const ACTION_ALIASES = [
    ['THEIR_LAST_MOVE', ['their last move', 'opponent last move', 'opponents last move', 'his last move', 'her last move', 'what did they play', 'what did black play', 'what did white play', 'why did they play']],
    ['MY_LAST_MOVE', ['my last move', 'last move', 'previous move', 'what did i play', 'how was my move', 'was my move good']],
    ['DEEPER_CLUE', ['deeper clue', 'another hint', 'another clue', 'bigger hint', 'more clue', 'deeper hint', 'next hint']],
    ['SECOND_OPTION', ['second option', '2nd option', 'second move', 'alternative', 'other option', 'another move', 'second best']],
    ['WHO_IS_BETTER', ['who is better', 'whos better', 'who is winning', 'whos winning', 'who has the edge', 'who is ahead', 'whos ahead', 'evaluation', 'eval']],
    ['TARGETS_OUTPOSTS', ['targets and outposts', 'targets outposts', 'outposts', 'outpost', 'targets', 'target', 'weaknesses', 'weakness']],
    ['CONCEPT_DEMOS', ['concept lessons', 'concept demos', 'concept lesson', 'lessons', 'lesson', 'tutorials', 'demos']],
    ['KING_SAFETY', ['king safety', 'my king', 'their king', 'is my king safe', 'safety']],
    ['WORST_PIECE', ['worst piece', 'bad piece', 'lazy piece', 'inactive piece', 'weakest piece']],
    ['PAWN_BREAKS', ['pawn breaks', 'pawn break', 'breaks', 'break']],
    ['ENDGAME_GUIDE', ['endgame guide', 'endgame plan', 'endgame', 'end game']],
    ['GAME_REVIEW', ['review game', 'game review', 'game recap', 'recap', 'review']],
    ['SHOW_LINE', ['show line', 'show the line', 'play line', 'full line', 'line']],
    ['MAIN_PLAN', ['main plan', 'game plan', 'the plan', 'plan']],
    ['BEST_MOVE', ['best move', 'top move', 'engine move', 'best']],
    ['SHOW_MOVE', ['show move', 'show the move', 'reveal move', 'tell me the move']],
    ['WHAT_IF_PICKER', ['what if picker', 'what if menu', 'what if moves', 'test move', 'what if']],
    ['THREATS', ['threats', 'threat', 'threads', 'thread', 'dangers', 'danger', 'whats threatened']],
    ['TRADES', ['trade or keep', 'should i trade', 'trades', 'trade', 'exchanges', 'exchange', 'swap']],
    ['HINT', ['give me a hint', 'need a hint', 'any hint', 'a hint', 'hints', 'hint', 'hent', 'hind', 'int', 'hit', 'clue']],
    ['WHY', ['why though', 'why is that', 'tell me why', 'explain why', 'why', 'white']]
];

// Flat sorted list of { actionId, phrase } with longest phrase first so specific phrases always win.
const SORTED_ALIASES = ACTION_ALIASES
    .flatMap(([actionId, phrases]) => phrases.map(phrase => ({ actionId, phrase })))
    .sort((a, b) => b.phrase.length - a.phrase.length);

const PIECE_WORDS = {
    knight: 'N',
    night: 'N',
    nite: 'N',
    horse: 'N',
    bishop: 'B',
    rook: 'R',
    rock: 'R',
    castle: 'R',
    tower: 'R',
    queen: 'Q',
    king: 'K'
};

const FILE_WORDS = {
    a: 'a', ay: 'a', eh: 'a', hey: 'a',
    b: 'b', be: 'b', bee: 'b',
    c: 'c', see: 'c', sea: 'c',
    d: 'd', dee: 'd', the: 'd',
    e: 'e', ee: 'e',
    f: 'f', ef: 'f', eff: 'f',
    g: 'g', gee: 'g', ji: 'g',
    h: 'h', aitch: 'h', age: 'h', eightch: 'h'
};

const RANK_WORDS = {
    '1': '1', one: '1', won: '1',
    '2': '2', two: '2', to: '2', too: '2',
    '3': '3', three: '3', tree: '3',
    '4': '4', four: '4', for: '4', fore: '4',
    '5': '5', five: '5',
    '6': '6', six: '6',
    '7': '7', seven: '7',
    '8': '8', eight: '8', ate: '8'
};

function normalizeTranscript(raw) {
    return String(raw || '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function escapeRx(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholePhrase(haystack, phrase) {
    const rx = new RegExp(`(?:^|\\s)${escapeRx(phrase)}(?:\\s|$)`);
    return rx.test(haystack);
}

function parseSpokenMove(rawMoveText, legalMoves) {
    if(!rawMoveText || !Array.isArray(legalMoves) || !legalMoves.length) return null;
    const text = normalizeTranscript(rawMoveText);
    if(!text) return null;

    // 1. Castling
    if(/\b(?:castle\s+queen\s*side|queen\s*side\s+castle|long\s+castle|castle\s+long|o\s+o\s+o|zero\s+zero\s+zero)\b/.test(text)) {
        return legalMoves.find(m => m.san?.replace(/[+#!?]/g, '') === 'O-O-O') || null;
    }
    if(/\b(?:castle\s+king\s*side|king\s*side\s+castle|short\s+castle|castle\s+short|castle|o\s+o|zero\s+zero)\b/.test(text)) {
        return legalMoves.find(m => m.san?.replace(/[+#!?]/g, '') === 'O-O') || null;
    }

    const tokens = text.split(' ').filter(t => t && !['to', 'on', 'the', 'move', 'play', 'i', 'with', 'my'].includes(t));
    // Re-allow 'to' when it's literally rank 2 right after a file token!
    const rawTokens = text.split(' ').filter(Boolean);

    let piece = '';
    let isCapture = false;
    let file = '';
    let rank = '';
    let fromFile = '';
    let promo = '';

    for(let i = 0; i < rawTokens.length; i++) {
        const tok = rawTokens[i];
        // Compact algebraic form emitted by STT (e.g. "nf3", "d4", "exd5", "bxf7")
        const compact = tok.match(/^([nbrqk])?(?:([a-h]))?(x)?([a-h])([1-8])(?:([qrbn]))?$/);
        if(compact && tok.length >= 2) {
            if(compact[1]) piece = compact[1].toUpperCase();
            if(compact[2] && !compact[1] && compact[3]) fromFile = compact[2];
            else if(compact[2] && compact[1]) fromFile = compact[2];
            if(compact[3]) isCapture = true;
            file = compact[4];
            rank = compact[5];
            if(compact[6]) promo = compact[6].toUpperCase();
            continue;
        }
        // Compact piece + file only (e.g. "be" -> bishop e?, rare)
        if(!piece && PIECE_WORDS[tok] && !(tok === 'castle' && rawTokens[i + 1] === 'side')) {
            piece = PIECE_WORDS[tok];
            continue;
        }
        if(tok === 'takes' || tok === 'take' || tok === 'captures' || tok === 'capture' || tok === 'by' || tok === 'x') {
            isCapture = true;
            continue;
        }
        if(tok === 'promote' || tok === 'promotes' || tok === 'equals') {
            const nxt = rawTokens[i + 1];
            if(nxt && PIECE_WORDS[nxt]) {
                promo = PIECE_WORDS[nxt];
                i++;
            }
            continue;
        }
        // File + rank pair (checking "to" as rank 2 only when preceded by a file)
        if(!file && FILE_WORDS[tok]) {
            const nextTok = rawTokens[i + 1];
            if(nextTok && RANK_WORDS[nextTok]) {
                file = FILE_WORDS[tok];
                rank = RANK_WORDS[nextTok];
                i++;
                continue;
            }
            if(!fromFile && (tok.length === 1 || isCapture)) {
                fromFile = FILE_WORDS[tok];
            }
            continue;
        }
        if(file && !rank && RANK_WORDS[tok]) {
            rank = RANK_WORDS[tok];
            continue;
        }
    }

    if(!file || !rank) return null;
    const dest = `${file}${rank}`;
    const wantPiece = (piece || 'P').toLowerCase();

    let candidates = legalMoves.filter(m => m.to === dest && (!piece ? m.piece === 'p' : m.piece === wantPiece));
    if(!candidates.length && !piece) {
        // Fallback if STT dropped piece word only when unambiguous capture/destination
        return null;
    }
    if(isCapture) {
        const capMatches = candidates.filter(m => Boolean(m.captured) || m.san?.includes('x'));
        if(capMatches.length) candidates = capMatches;
    }
    if(fromFile) {
        const fileMatches = candidates.filter(m => m.from?.[0] === fromFile);
        if(fileMatches.length) candidates = fileMatches;
    }
    if(promo) {
        const promoMatches = candidates.filter(m => String(m.promotion || '').toUpperCase() === promo);
        if(promoMatches.length) candidates = promoMatches;
    }
    if(!candidates.length) return null;
    return candidates[0];
}

export function isVoiceCommandsSupported() {
    if(typeof window === 'undefined') return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition || hasLocalSttSupport());
}

export function matchVoiceCommand(transcript, availableActions, { legalMoves = [] } = {}) {
    const clean = normalizeTranscript(transcript);
    if(!clean) return null;

    const allowed = availableActions instanceof Set
        ? availableActions
        : new Set(Array.isArray(availableActions) ? availableActions : []);
    const hasFilter = allowed.size > 0;
    const isAllowed = id => !hasFilter || allowed.has(id);

    // 1. Always prioritize STOP barge-in
    for(const phrase of STOP_PHRASES) {
        if(hasWholePhrase(clean, phrase)) {
            return { actionId: 'STOP', phrase, raw: transcript };
        }
    }

    // 2. Clear / new chat
    for(const phrase of CLEAR_PHRASES) {
        if(hasWholePhrase(clean, phrase)) {
            return { actionId: 'CLEAR_CHAT', phrase, raw: transcript };
        }
    }

    // 3. Spoken "what if <move>" resolved strictly against legalMoves
    const whatIfMatch = clean.match(/\bwhat if\s+(.+)$/);
    if(whatIfMatch && isAllowed('WHAT_IF_MOVE')) {
        const spokenMove = whatIfMatch[1].trim();
        if(spokenMove && !/^(?:picker|menu|moves|list)$/.test(spokenMove)) {
            if(legalMoves.length) {
                const mv = parseSpokenMove(spokenMove, legalMoves);
                if(mv) {
                    const uci = `${mv.from}${mv.to}${mv.promotion || ''}`;
                    return {
                        actionId: 'WHAT_IF_MOVE',
                        moveUci: uci,
                        moveSan: mv.san,
                        phrase: `what if ${spokenMove}`,
                        raw: transcript
                    };
                }
                // Explicit illegal "what if <move>" attempt should not fall through to opening the picker unexpectedly
                return null;
            }
        }
    }

    // 4. Button command aliases (longest phrase first)
    for(const { actionId, phrase } of SORTED_ALIASES) {
        if(!isAllowed(actionId)) continue;
        // Avoid matching lone "white" as "why" unless it's the entire utterance (say "why" in English)
        if(phrase === 'white' && clean !== 'white') continue;
        // Only treat "hit" as "hint" when it is the standalone utterance
        if(phrase === 'hit' && clean !== 'hit' && clean !== 'a hit' && clean !== 'give me a hit') continue;
        if(hasWholePhrase(clean, phrase)) {
            return { actionId, phrase, raw: transcript };
        }
    }

    // 5. Thanks / appreciation (after coaching actions, before greetings so "hey thanks" -> THANKS)
    if(isAllowed('THANKS') && clean.split(' ').length <= 6) {
        for(const phrase of THANKS_PHRASES) {
            if(hasWholePhrase(clean, phrase)) {
                return { actionId: 'THANKS', phrase, raw: transcript };
            }
        }
    }

    // 6. Casual greetings (checked after all board/coaching actions so "hey pena give me a hint" triggers HINT)
    if(isAllowed('HELLO') && clean.split(' ').length <= 5) {
        for(const phrase of HELLO_PHRASES) {
            if(hasWholePhrase(clean, phrase)) {
                return { actionId: 'HELLO', phrase, raw: transcript };
            }
        }
    }

    return null;
}

export function createVoiceCommandListener({
    isSpeaking = () => false,
    getLastSpokeAt = () => 0,
    getAvailableActions = () => [],
    getLegalMoves = () => [],
    onCommand = () => {},
    onStateChange = () => {},
    onError = () => {},
    onStatus = () => {}
} = {}) {
    const Recognition = typeof window !== 'undefined'
        ? (window.SpeechRecognition || window.webkitSpeechRecognition)
        : null;
    const localSupported = hasLocalSttSupport();
    const supported = Boolean(Recognition || localSupported);

    let active = false;
    let mode = '';
    let recognition = null;
    let restartTimer = 0;
    let backoffMs = 140;
    let micStream = null;
    let micCtx = null;
    let micSource = null;
    let micWorklet = null;
    let micAnalyser = null;
    let micBins = null;
    let vadWorker = null;
    let localAbort = null;
    let localTranscribeQueue = Promise.resolve();
    const micSpectrum = new Float32Array(10);
    const MIC_SPEC_RANGES = [[1, 2], [2, 3], [3, 4], [4, 6], [6, 8], [8, 11], [11, 14], [14, 18], [18, 24], [24, 31]];
    let lastCmdKey = '';
    let lastCmdAt = 0;
    let lastResultIdx = -1;
    let lastConsumedLen = 0;
    let consecutiveNetworkErrors = 0;
    let consecutiveAbortErrors = 0;
    let triedDefaultLang = false;
    let micStreamDisabled = false;
    let visibilityBound = false;
    let unlockHandler = null;
    let silentStart = false;

    const clearUnlockListener = () => {
        if(!unlockHandler || typeof window === 'undefined') return;
        window.removeEventListener('pointerdown', unlockHandler);
        window.removeEventListener('keydown', unlockHandler);
        unlockHandler = null;
    };

    const armAudioContextUnlock = ctx => {
        if(!ctx) return;
        ctx.resume?.().catch(() => {});
        if(ctx.state !== 'suspended' || typeof window === 'undefined') {
            if(ctx.state === 'running') clearUnlockListener();
            return;
        }
        clearUnlockListener();
        unlockHandler = () => {
            if(!active || !micCtx) {
                clearUnlockListener();
                return;
            }
            micCtx.resume?.().then(() => {
                if(micCtx?.state === 'running') clearUnlockListener();
            }).catch(() => {});
            if(micCtx.state === 'running') clearUnlockListener();
        };
        window.addEventListener('pointerdown', unlockHandler, { passive: true });
        window.addEventListener('keydown', unlockHandler, { passive: true });
    };

    const getMicLevel = () => {
        if(!active || !micAnalyser || !micBins) return 0;
        micAnalyser.getByteFrequencyData(micBins);
        let sum = 0;
        const end = Math.min(micBins.length, 24);
        for(let i = 1; i < end; i++) sum += micBins[i];
        return Math.max(0, Math.min(1, sum / (Math.max(1, end - 1) * 165)));
    };

    const getMicSpectrum = () => {
        if(!active || !micAnalyser || !micBins) {
            micSpectrum.fill(0);
            return micSpectrum;
        }
        micAnalyser.getByteFrequencyData(micBins);
        const len = micBins.length;
        for(let b = 0; b < 10; b++) {
            const start = Math.min(len - 1, MIC_SPEC_RANGES[b][0]);
            const end = Math.min(len, Math.max(start + 1, MIC_SPEC_RANGES[b][1]));
            let sum = 0;
            for(let i = start; i < end; i++) sum += micBins[i];
            const raw = Math.max(0, Math.min(1, sum / (Math.max(1, end - start) * 170)));
            micSpectrum[b] = Math.pow(raw, 0.85);
        }
        return micSpectrum;
    };

    const releaseMicStream = () => {
        clearUnlockListener();
        if(vadWorker) {
            try {
                vadWorker.onmessage = null;
                vadWorker.onerror = null;
                vadWorker.terminate();
            } catch {}
            vadWorker = null;
        }
        if(micWorklet) {
            try {
                micWorklet.port.onmessage = null;
                micWorklet.port.close();
                micWorklet.disconnect();
            } catch {}
            micWorklet = null;
        }
        if(micSource) {
            try { micSource.disconnect(); } catch {}
            micSource = null;
        }
        if(micStream) {
            try { micStream.getTracks().forEach(t => t.stop()); } catch {}
            micStream = null;
        }
        if(micCtx) {
            try { micCtx.close(); } catch {}
            micCtx = null;
        }
        micAnalyser = null;
        micBins = null;
    };

    const dispatchMatchedCommand = matched => {
        if(!matched || !active) return false;
        const speaking = Boolean(isSpeaking());
        const inTailGuard = (Date.now() - (Number(getLastSpokeAt()) || 0)) < 450;
        // Echo-loop guard: while Pena speaks (or within 450ms tail), only allow STOP barge-in.
        if((speaking || inTailGuard) && matched.actionId !== 'STOP') return false;
        const now = Date.now();
        const key = `${matched.actionId}:${matched.moveUci || ''}`;
        if(key === lastCmdKey && (now - lastCmdAt) < 1200) return false;
        lastCmdKey = key;
        lastCmdAt = now;
        console.info('[Pena Voice] command:', matched);
        try { onCommand(matched); } catch {}
        return true;
    };

    const startLocalWhisperMode = async () => {
        if(!active || mode === 'local') return;
        mode = 'local';
        const abort = new AbortController();
        localAbort = abort;
        localTranscribeQueue = Promise.resolve();
        onStatus({ key: 'voiceLoadingLocal', message: 'Loading local voice model...' });

        const handleLocalProgress = progress => {
            if(!active || abort.signal.aborted) return;
            const total = Number(progress?.total) || 0;
            const loaded = Number(progress?.loaded ?? progress?.received ?? 0);
            if(total > 0 && loaded > 0) {
                const pct = Math.min(99, Math.round((loaded / total) * 100));
                onStatus({ key: 'voiceLoadingLocalProgress', values: { percent: pct }, message: `Loading local voice model... ${pct}%` });
            }
        };

        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            micCtx = new Ctx();
            armAudioContextUnlock(micCtx);

            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    echoCancellation: true,
                    noiseSuppression: true
                },
                video: false
            });
            if(!active || abort.signal.aborted || mode !== 'local') {
                stream.getTracks().forEach(t => t.stop());
                return;
            }
            micStream = stream;
            micSource = micCtx.createMediaStreamSource(stream);
            micAnalyser = micCtx.createAnalyser();
            micAnalyser.fftSize = 64;
            micAnalyser.smoothingTimeConstant = 0.7;
            micBins = new Uint8Array(micAnalyser.frequencyBinCount);
            micSource.connect(micAnalyser);

            await micCtx.audioWorklet.addModule(new URL('./microphone-worklet.js', import.meta.url));
            if(!active || abort.signal.aborted || mode !== 'local') return;
            if(micCtx.state === 'suspended') {
                armAudioContextUnlock(micCtx);
            }

            micWorklet = new AudioWorkletNode(micCtx, 'pena-microphone', {
                numberOfInputs: 1,
                numberOfOutputs: 1,
                outputChannelCount: [1],
                channelCount: 1,
                channelCountMode: 'explicit'
            });
            // Worklet outputs pure 0.0 silence so background tabs keep ticking with zero speaker echo.
            micSource.connect(micWorklet);
            micWorklet.connect(micCtx.destination);

            const worker = new Worker(new URL('./vendor/vad-worker.js', import.meta.url), { type: 'module' });
            vadWorker = worker;

            const vadReady = new Promise((resolve, reject) => {
                let settled = false;
                worker.onmessage = ({ data }) => {
                    if(!active || abort.signal.aborted || vadWorker !== worker) return;
                    if(data?.type === 'ready') {
                        settled = true;
                        resolve();
                        return;
                    }
                    if(data?.type === 'error') {
                        const err = new Error(data.message || 'Voice detector failed.');
                        if(!settled) {
                            settled = true;
                            reject(err);
                        } else {
                            console.warn('[Pena Voice] VAD error:', err.message);
                        }
                        return;
                    }
                    if(data?.type === 'utterance' && data.audio instanceof Float32Array && data.audio.length >= 2400) {
                        const audio = data.audio;
                        localTranscribeQueue = localTranscribeQueue.then(async () => {
                            if(!active || abort.signal.aborted || mode !== 'local') return;
                            try {
                                const result = await recognitionRequest({ type: 'transcribe', audio }, { signal: abort.signal });
                                if(!active || abort.signal.aborted || mode !== 'local') return;
                                const text = String(result?.text || '').trim();
                                if(!text) return;
                                console.info('[Pena Voice] (local) heard:', text);
                                const matched = matchVoiceCommand(text, getAvailableActions() || [], {
                                    legalMoves: getLegalMoves() || []
                                });
                                if(matched) dispatchMatchedCommand(matched);
                            } catch(err) {
                                if(err?.name !== 'AbortError') {
                                    console.warn('[Pena Voice] local transcribe error:', err?.message || err);
                                }
                            }
                        });
                    }
                };
                worker.onerror = event => {
                    const err = new Error(event?.message || 'Voice detector worker failed.');
                    if(!settled) {
                        settled = true;
                        reject(err);
                    } else {
                        console.warn('[Pena Voice] VAD worker error:', err.message);
                    }
                };
            });

            worker.postMessage({
                type: 'start',
                port: micWorklet.port,
                previews: false,
                pauseMs: 750
            }, [micWorklet.port]);

            const whisperReady = recognitionRequest({ type: 'prepare' }, {
                signal: abort.signal,
                onProgress: handleLocalProgress
            });

            await Promise.all([vadReady, whisperReady]);
            if(!active || abort.signal.aborted || mode !== 'local') return;
            console.info('[Pena Voice] listening (local Whisper)');
            onStatus(null);
        } catch(err) {
            if(!active || abort.signal.aborted || err?.name === 'AbortError') return;
            const errName = err?.name || '';
            stop();
            if(errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
                onError({ key: 'voiceMicBlocked', message: 'Microphone permission was blocked.' });
            } else if(errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
                onError({ key: 'voiceMicMissing', message: 'No microphone found for voice commands.' });
            } else {
                console.warn('[Pena Voice] local STT failed:', err?.message || err);
                if(!silentStart) {
                    onError({ key: 'voiceLocalError', message: err?.message || 'Could not start local voice model.' });
                }
            }
        }
    };

    const switchToLocalWhisper = reason => {
        if(!active || mode === 'local' || !localSupported) return false;
        console.info(`[Pena Voice] Web Speech unavailable (${reason}), switching to local Whisper`);
        rememberLocalBackend();
        if(restartTimer) {
            clearTimeout(restartTimer);
            restartTimer = 0;
        }
        const rec = recognition;
        recognition = null;
        if(rec) {
            try { rec.onend = null; rec.onerror = null; rec.stop(); } catch {}
        }
        releaseMicStream();
        startLocalWhisperMode();
        return true;
    };

    const acquireMicStream = async () => {
        if(micStream || micStreamDisabled || !navigator?.mediaDevices?.getUserMedia) return;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });
            if(!active || micStreamDisabled) {
                stream.getTracks().forEach(t => t.stop());
                return;
            }
            micStream = stream;
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if(Ctx) {
                micCtx = new Ctx();
                if(micCtx.state === 'suspended') {
                    micCtx.resume().catch(() => {});
                }
                const src = micCtx.createMediaStreamSource(stream);
                micAnalyser = micCtx.createAnalyser();
                micAnalyser.fftSize = 64;
                micAnalyser.smoothingTimeConstant = 0.7;
                micBins = new Uint8Array(micAnalyser.frequencyBinCount);
                // Intentionally NOT connected to micCtx.destination (zero speaker echo!)
                src.connect(micAnalyser);
            }
        } catch {
            // SpeechRecognition can still operate if getUserMedia is unavailable;
            // only surface permission errors via recognition.onerror.
        }
    };

    const scheduleRestart = (delay = backoffMs) => {
        if(!active || mode !== 'web' || restartTimer) return;
        restartTimer = window.setTimeout(() => {
            restartTimer = 0;
            if(!active || mode !== 'web') return;
            startRecognitionInstance();
        }, delay);
    };

    const handleVisibility = () => {
        if(active && mode === 'web' && !recognition) scheduleRestart(60);
    };

    const startRecognitionInstance = () => {
        if(!active || !Recognition) return;
        mode = 'web';
        try {
            const rec = new Recognition();
            recognition = rec;
            rec.continuous = true;
            rec.interimResults = true;
            if(!triedDefaultLang) rec.lang = 'en-US';
            rec.maxAlternatives = 3;

            rec.onstart = () => {
                backoffMs = 140;
                lastResultIdx = -1;
                lastConsumedLen = 0;
                console.info('[Pena Voice] listening');
                if(!micStreamDisabled) {
                    acquireMicStream();
                }
            };

            rec.onspeechstart = () => {
                consecutiveNetworkErrors = 0;
                consecutiveAbortErrors = 0;
            };

            rec.onresult = event => {
                if(!active) return;
                backoffMs = 140;
                consecutiveNetworkErrors = 0;
                consecutiveAbortErrors = 0;
                const speaking = Boolean(isSpeaking());
                const inTailGuard = (Date.now() - (Number(getLastSpokeAt()) || 0)) < 450;
                const available = getAvailableActions() || [];
                const legalMoves = getLegalMoves() || [];

                for(let i = event.resultIndex; i < event.results.length; i++) {
                    const res = event.results[i];
                    if(!res) continue;
                    const primaryRaw = res[0]?.transcript || '';
                    if(primaryRaw.trim()) {
                        console.info('[Pena Voice] heard:', primaryRaw);
                    }
                    if(i !== lastResultIdx) {
                        lastResultIdx = i;
                        lastConsumedLen = 0;
                    } else if(primaryRaw.length < lastConsumedLen) {
                        lastConsumedLen = 0;
                    }
                    // Check up to 3 alternatives for best match (try tail after prior command in continuous speech first)
                    let matched = null;
                    let matchedRawText = '';
                    if(lastConsumedLen > 0) {
                        for(let a = 0; a < res.length; a++) {
                            const fullTxt = res[a]?.transcript || '';
                            const tailTxt = fullTxt.slice(lastConsumedLen);
                            if(!tailTxt.trim()) continue;
                            const cand = matchVoiceCommand(tailTxt, available, { legalMoves });
                            if(cand) {
                                matched = cand;
                                matchedRawText = fullTxt;
                                break;
                            }
                        }
                    } else {
                        for(let a = 0; a < res.length; a++) {
                            const fullTxt = res[a]?.transcript || '';
                            const cand = matchVoiceCommand(fullTxt, available, { legalMoves });
                            if(cand) {
                                matched = cand;
                                matchedRawText = fullTxt;
                                break;
                            }
                        }
                    }
                    if(!matched) continue;
                    const fired = dispatchMatchedCommand(matched);
                    if(fired) {
                        lastResultIdx = i;
                        lastConsumedLen = matchedRawText.length;
                        break;
                    }
                }
            };

            rec.onerror = event => {
                const err = event?.error || '';
                console.warn('[Pena Voice] recognition error:', err);
                if(err === 'not-allowed') {
                    stop();
                    onError({ key: 'voiceMicBlocked', message: 'Microphone permission was blocked.' });
                    return;
                }
                if(err === 'service-not-allowed') {
                    if(switchToLocalWhisper(err)) return;
                    stop();
                    onError({ key: 'voiceMicBlocked', message: 'Microphone permission was blocked.' });
                    return;
                }
                if(err === 'audio-capture') {
                    if(micStream) {
                        micStreamDisabled = true;
                        releaseMicStream();
                        return;
                    }
                    stop();
                    onError({ key: 'voiceMicMissing', message: 'No microphone found for voice commands.' });
                    return;
                }
                if(err === 'language-not-supported' && !triedDefaultLang) {
                    triedDefaultLang = true;
                    return;
                }
                if(err === 'network') {
                    if(switchToLocalWhisper(err)) return;
                    consecutiveNetworkErrors++;
                    if(consecutiveNetworkErrors >= 2) {
                        stop();
                        onError({ key: 'voiceNetworkError', message: 'Browser speech service could not connect (check your connection).' });
                        return;
                    }
                    backoffMs = Math.min(1500, Math.round(backoffMs * 1.5));
                    return;
                }
                if(err === 'aborted') {
                    consecutiveAbortErrors++;
                    if(consecutiveAbortErrors >= 2 && micStream) {
                        micStreamDisabled = true;
                        releaseMicStream();
                    }
                    return;
                }
                if(err === 'no-speech') return;
                backoffMs = Math.min(1500, Math.round(backoffMs * 1.5));
            };

            rec.onend = () => {
                if(recognition === rec) recognition = null;
                if(active && mode === 'web') scheduleRestart(backoffMs);
            };

            rec.start();
        } catch {
            recognition = null;
            backoffMs = Math.min(1500, Math.round(backoffMs * 1.5));
            if(active && mode === 'web') scheduleRestart(backoffMs);
        }
    };

    const start = async ({ silent = false } = {}) => {
        if(!supported) {
            if(!silent) onError({ key: 'voiceCommandsUnsupported', message: 'Voice commands are not supported in this browser.' });
            return false;
        }
        if(active) return true;
        active = true;
        silentStart = Boolean(silent);
        mode = '';
        backoffMs = 140;
        lastCmdKey = '';
        lastCmdAt = 0;
        lastResultIdx = -1;
        lastConsumedLen = 0;
        consecutiveNetworkErrors = 0;
        consecutiveAbortErrors = 0;
        triedDefaultLang = false;
        micStreamDisabled = false;
        if(!visibilityBound && typeof document !== 'undefined') {
            visibilityBound = true;
            document.addEventListener('visibilitychange', handleVisibility);
        }
        onStateChange(true);
        if(!Recognition || (prefersLocalBackend() && localSupported)) {
            startLocalWhisperMode();
        } else {
            startRecognitionInstance();
        }
        return true;
    };

    const stop = () => {
        if(!active && !recognition && !micStream && !vadWorker && !localAbort) return;
        active = false;
        silentStart = false;
        mode = '';
        clearUnlockListener();
        if(localAbort) {
            try { localAbort.abort(); } catch {}
            localAbort = null;
        }
        if(restartTimer) {
            clearTimeout(restartTimer);
            restartTimer = 0;
        }
        const rec = recognition;
        recognition = null;
        if(rec) {
            try { rec.onend = null; rec.onerror = null; rec.stop(); } catch {}
        }
        releaseMicStream();
        if(visibilityBound && typeof document !== 'undefined') {
            visibilityBound = false;
            document.removeEventListener('visibilitychange', handleVisibility);
        }
        onStatus(null);
        onStateChange(false);
    };

    const toggle = () => (active ? (stop(), Promise.resolve(false)) : start());

    return {
        start,
        stop,
        toggle,
        isActive: () => active,
        getMicLevel,
        getMicSpectrum,
        supported
    };
}
