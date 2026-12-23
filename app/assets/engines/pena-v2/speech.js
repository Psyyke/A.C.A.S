import { ZonosSpeech } from './zonos.js';
import { DEFAULT_ZONOS_VOICE, isBuiltinZonosVoice, isZonosClipVoice, normalizeZonosVoice } from './zonos-voices.js';
import { decorateSpokenExpression, detectZonosEmotionMood, stableZonosSeed, stripSpeechEmotionTags, zonosControlsForText } from './zonos-numbers.js';
import { penaText } from './i18n.js';
import { formatForBrowserTts, splitBrowserTtsClauses } from './formatting.js';
import { createVocalizationPicker, fetchVocalizationBytes, decodeVocalizationBuffer } from './vocalizations.js';

const CONTINUATION_START_RX = /^\s*(?:it|it's|its|that|that's|this|these|those|they|they're|he|she|so|and|but|or|because|since|instead|otherwise|still|yet|though|even\s+if|if\s+(?:they|you|white|black)\s+(?:take|capture|play\s+it|do|don't)|after\s+that|from\s+there|taking\s+it|take\s+it|play\s+it|once\s+you)\b/i;
const TOPIC_PIVOT_START_RX = /^\s*(?:meanwhile|also|separately|on\s+the\s+(?:other\s+side|kingside|queenside)|as\s+for|one\s+more\s+thing|by\s+the\s+way|for\s+your\s+next|next\s+up|speaking\s+of|besides\s+that|watch\s+out|careful|don't\s+forget|remember\s+to|another\s+thing)\b/i;
const OPPONENT_ACTION_RX = /\b(?:white|black|they|their|opponent)\b/i;
const PLAYER_SUBJECT_START_RX = /^\s*(?:your|you\b|bring\s+your|get\s+your|develop\s+your|castle|watch\s+your|keep\s+your|don't\s+leave\s+your)\b/i;
const NEW_PIECE_SUBJECT_START_RX = /^\s*(?:your|their|white's|black's|the)\s+(?:king|queen|rook|bishop|knight|pawn|center|kingside|queenside)\b/i;

function spokenSquares(text) {
    const out = new Set();
    for(const m of String(text || '').matchAll(/\b([a-hA-H])[\s-]?([1-8])\b/g)) {
        out.add(`${m[1].toLowerCase()}${m[2]}`);
    }
    return out;
}

function isTopicShift(previous, next) {
    const prev = String(previous || '').trim();
    const nxt = String(next || '').trim();
    if(!prev || !nxt) return false;
    const prevWords = (prev.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    const nextWords = (nxt.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    if(prevWords < 5 || nextWords < 4) return false;
    if(CONTINUATION_START_RX.test(nxt)) return false;
    if(TOPIC_PIVOT_START_RX.test(nxt)) return true;
    // Perspective shift: opponent's move/idea -> your own piece/plan (or vice versa).
    if(OPPONENT_ACTION_RX.test(prev) && !/^\s*your\b/i.test(prev) && PLAYER_SUBJECT_START_RX.test(nxt)) return true;
    if(/^\s*(?:your|you)\b/i.test(prev) && /^\s*(?:white|black|their|opponent)\b/i.test(nxt)) return true;
    // New piece subject on a completely different square than the previous sentence.
    if(NEW_PIECE_SUBJECT_START_RX.test(nxt)) {
        const prevSq = spokenSquares(prev), nextSq = spokenSquares(nxt);
        if(prevSq.size && nextSq.size && ![...nextSq].some(sq => prevSq.has(sq))) return true;
    }
    return false;
}

export function speechPause(previous, next = '') {
    const end = String(previous || '').trimEnd();
    if(!end) return 0;
    if(/[.!?…]["”»')]*$/.test(end)) return isTopicShift(end, next) ? 620 : 300;
    if(/[—–-]["”»')]*$/.test(end)) return 480;
    if(/[:;]["”»')]*$/.test(end)) return 400;
    if(/["”»]$/.test(end) || /^\s*["“«]/.test(next)) return 160;
    return /,$/.test(end) ? 100 : 0;
}

export function speechSegments(text, marks = []) {
    const breaks = new Set([0, text.length, ...marks]);
    // A move number like "12." or "12..." leads into its move rather than ending a phrase.
    for(const match of text.matchAll(/(?!(?<=(?:^|\s)\d{1,3}\.*)\.)[.!?…;,]+(?:["”»')]+)?(?=\s|$)|:(?=\s|$)|[—–]|--+|\s-(?=\s)/g))
        breaks.add(match.index + match[0].length);
    let straightQuoteOpen = false;
    for(const match of text.matchAll(/["“”«»]/g)) {
        const char = match[0];
        const opening = char === '“' || char === '«' || char === '"' && !straightQuoteOpen;
        if(char === '"') straightQuoteOpen = !straightQuoteOpen;
        if(opening) breaks.add(match.index);
        else if(!/[.!?…;,:]/.test(text[match.index + 1] || '')) breaks.add(match.index + 1);
    }
    const segments = [];
    let prefix = '';
    const boundaries = [...breaks].filter(at => Number.isInteger(at) && at >= 0 && at <= text.length).sort((a, b) => a - b);
    for(let i = 0; i < boundaries.length - 1; i++) {
        const from = boundaries[i];
        const part = text.slice(from, boundaries[i + 1]);
        if(!/[^\s.,!?…;:"“”«»—–-]/.test(part)) {
            if(segments.length) segments.at(-1).text += part;
            else prefix += part;
        } else {
            segments.push({ from: prefix ? 0 : from, text: prefix + part });
            prefix = '';
        }
    }
    // A voice reading one bare word on its own stretches it out, so it rides with a neighbor.
    // A bare lead word joins what follows, and a punctuated tail like "check," joins what came before.
    for(const punctuated of [false, true]) for(let index = 0; index < segments.length && segments.length > 1; index++) {
        const segment = segments[index];
        const word = segment.text.trim();
        if(/\s/.test(word) || /^\d+\.+$/.test(word) || /[^\p{L}\p{N}'’-]$/u.test(word) !== punctuated) continue;
        const previous = segments[index - 1], next = segments[index + 1];
        if(previous && (!next || punctuated && !/[.!?…]["”»')]*\s*$/.test(previous.text))) previous.text += segment.text;
        else Object.assign(next, { from: segment.from, anchor: next.anchor ?? next.from, text: segment.text + next.text });
        segments.splice(index--, 1);
    }
    // Also merge isolated 2-word comma fragments and short 2-word reaction openers into their neighbor,
    // while keeping explicit quote, colon, and dash pauses intact.
    const wordCount = chunk => (chunk.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    for(let index = 0; index < segments.length && segments.length > 1; index++) {
        const segment = segments[index];
        const trimmed = segment.text.trim();
        if(wordCount(trimmed) > 2 || /["“”«»—–:]|--|\s-/.test(trimmed)) continue;
        const previous = segments[index - 1], next = segments[index + 1];
        if(/,$/.test(trimmed) && next) {
            Object.assign(next, { from: segment.from, anchor: next.anchor ?? next.from, text: segment.text + next.text });
            segments.splice(index--, 1);
        } else if(previous && /,$/.test(previous.text.trimEnd())) {
            previous.text += segment.text;
            segments.splice(index--, 1);
        } else if(/[.!?…]$/.test(trimmed) && next && wordCount(next.text) >= 3 && !/^\s*["“«—–-]/.test(next.text)
            && (!previous || /[.!?…]["”»')]*$/.test(previous.text.trimEnd()))) {
            Object.assign(next, { from: segment.from, anchor: next.anchor ?? next.from, text: segment.text + next.text });
            segments.splice(index--, 1);
        } else if(!next && previous && /[.!?…]$/.test(trimmed) && wordCount(previous.text) >= 4
            && /[.!?…:]["”»')]*$/.test(previous.text.trimEnd())
            && !/["“”«»—–]|--|\s-/.test(previous.text) && !marks.includes(segment.from)) {
            previous.text += segment.text;
            segments.splice(index--, 1);
        }
    }
    return segments;
}

// Neural speech (ZONOS3) sounds far more natural and never chokes on trailing commas or square names
// when sentences stay unbroken; Live Board Teaching marks fire proportionally across the audio duration.
export function neuralSpeechSegments(text) {
    const raw = String(text || '');
    if(!raw.trim()) return [];
    const breaks = new Set([0, raw.length]);
    for(const match of raw.matchAll(/(?!(?<=(?:^|\s)\d{1,3}\.*)\.)[.!?…]+(?:["”»')]+)?(?=\s|$)/g))
        breaks.add(match.index + match[0].length);
    const segments = [];
    let prefix = '';
    const boundaries = [...breaks].filter(at => Number.isInteger(at) && at >= 0 && at <= raw.length).sort((a, b) => a - b);
    for(let i = 0; i < boundaries.length - 1; i++) {
        const from = boundaries[i];
        const part = raw.slice(from, boundaries[i + 1]);
        if(!/[^\s.,!?…;:"“”«»—–-]/.test(part)) {
            if(segments.length) segments.at(-1).text += part;
            else prefix += part;
        } else {
            segments.push({ from: prefix ? 0 : from, text: prefix + part });
            prefix = '';
        }
    }
    const wordCount = chunk => (chunk.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    for(let index = 0; index < segments.length && segments.length > 1; index++) {
        const segment = segments[index];
        const isLast = index === segments.length - 1;
        const previous = segments[index - 1], next = segments[index + 1];
        const wc = wordCount(segment.text);
        const mergeShortTail = isLast && previous && wc <= 4 && wordCount(previous.text) <= 22;
        if(wc > 2 && !mergeShortTail) continue;
        if(next) {
            Object.assign(next, { from: segment.from, anchor: next.anchor ?? next.from, text: segment.text + next.text });
            segments.splice(index--, 1);
        } else if(previous) {
            previous.text += segment.text;
            segments.splice(index--, 1);
        }
    }
    // Split multi-word parenthetical asides "(...)" into their own spoken clips with a real
    // physical silence gap (~420ms) so ZONOS3 never rushes straight from a square/move into the aside.
    const capFirst = s => s.replace(/^([a-z])/, (_, c) => c.toUpperCase());
    const ensureEnd = (s, fallback = '.') => {
        const t = s.trim().replace(/[,;:\s]+$/, '');
        if(!t) return '';
        return /[.!?…]["”»')]*$/.test(t) ? t : `${t}${fallback}`;
    };
    const expanded = [];
    for(const seg of segments) {
        const txt = seg.text;
        const parenRe = /\s*\(([^()]+)\)(\s*[.,;:!?…]*)/g;
        let match;
        let cursor = 0;
        let didSplit = false;
        const pieces = [];
        while((match = parenRe.exec(txt)) !== null) {
            const innerRaw = match[1].trim();
            const trailingPunct = (match[2] || '').trim();
            const beforeSlice = txt.slice(cursor, match.index);
            if(wordCount(innerRaw) < 2) continue;
            if(!didSplit && wordCount(beforeSlice) < 2) continue;
            if(beforeSlice.trim()) {
                pieces.push({
                    from: seg.from + cursor,
                    text: ensureEnd(didSplit ? capFirst(beforeSlice.replace(/^[,;:\s]+/, '')) : beforeSlice),
                    pauseBefore: didSplit ? 320 : (seg.pauseBefore || 0)
                });
            }
            const endPunct = /^[.!?…]/.test(trailingPunct) ? trailingPunct[0] : '.';
            pieces.push({
                from: seg.from + match.index,
                text: ensureEnd(capFirst(innerRaw), endPunct),
                pauseBefore: 420,
                isParenAside: true
            });
            cursor = match.index + match[0].length;
            didSplit = true;
        }
        if(!didSplit) {
            expanded.push(seg);
        } else {
            const tail = txt.slice(cursor).replace(/^[,;:\s]+/, '').trim();
            if(tail && wordCount(tail) >= 1) {
                pieces.push({
                    from: seg.from + cursor,
                    text: ensureEnd(capFirst(tail)),
                    pauseBefore: 320
                });
            }
            expanded.push(...pieces);
        }
    }
    // Split only genuinely long sentences (> 22 words) at natural clause boundaries so normal
    // sentences stay 1 fast ZONOS3 call while very long sentences don't drift into tail distortion.
    const MAX_ZONOS_WORDS = 22;
    const MIN_SPLIT_WORDS = 6;
    const splitLongClause = seg => {
        const txt = seg.text.trim();
        const totalWords = wordCount(txt);
        if(totalWords <= MAX_ZONOS_WORDS) return [seg];
        const mid = Math.floor(txt.length / 2);
        const pickBest = (re, pauseMs, includeMatchInLeft) => {
            let best = null;
            for(const m of txt.matchAll(re)) {
                const splitAt = includeMatchInLeft ? (m.index + m[0].length) : m.index;
                const left = txt.slice(0, splitAt).trim();
                const right = txt.slice(splitAt).replace(/^[,;:\s]+/, '').trim();
                if(wordCount(left) < MIN_SPLIT_WORDS || wordCount(right) < MIN_SPLIT_WORDS) continue;
                const dist = Math.abs(splitAt - mid);
                if(!best || dist < best.dist) best = { splitAt, left, right, pauseMs, dist };
            }
            return best;
        };
        const chosen = pickBest(/[;:](?=\s)/g, 260, true)
            || pickBest(/,(?=\s)/g, 160, true)
            || pickBest(/\s+(?=(?:because|while|which|where|when|since|though|although|before|after|so|but|and)\b)/gi, 140, false)
            || pickBest(/\s+(?=(?:without|against|toward|towards|across|around|through|into|onto|with|from|for|to)\b)/gi, 110, false);
        if(!chosen) return [seg];
        const leftSeg = {
            from: seg.from,
            text: ensureEnd(chosen.left),
            pauseBefore: seg.pauseBefore || 0,
            ...(seg.isParenAside ? { isParenAside: true } : {})
        };
        const rightSeg = {
            from: seg.from + chosen.splitAt,
            text: ensureEnd(capFirst(chosen.right)),
            pauseBefore: chosen.pauseMs
        };
        return [...splitLongClause(leftSeg), ...splitLongClause(rightSeg)];
    };
    const chunked = [];
    for(const seg of expanded) {
        chunked.push(...splitLongClause(seg));
    }
    return chunked;
}

// Spoken-only ZONOS3 micro-nudges: turns clipped parenthetical fragments like
// "(moves your knight out of the line of fire...)" into natural spoken coaching
// ("Umm, it moves your knight...", "Basically, it moves...", "Which, umm, moves...")
// so the voice adds a brief reflective beat and flows like a real human coach.
const BARE_ASIDE_VERB_RX = /^(?:moves|opens|attacks|defends|controls|puts|brings|keeps|threatens|trades|clears|blocks|pins|forks|skewers|creates|improves|protects|targets|challenges|pressures|activates|develops|secures|prepares|gains|claims|seizes|supports|takes|captures|forces|prevents|stops|covers|wins|saves|frees|connects|centralizes|centralises|tucks|pushes|slides|drops|lifts|steps|swings|shifts|pulls|retreats|eyes|hits|guards|holds|locks|seals|breaks|loses|hangs|walks|allows|leaves|gives|gets|makes|sets|builds|reroutes|unblocks|strikes|undermines|ties|traps|eliminates|removes|sidesteps|dodges|escapes|answers|meets|counters|neutralizes|stabilizes|reinforces|strengthens|weakens|complicates|simplifies|liquidates|unpins|redirects|deflects|regains|recaptures|presses|clamps|fixes|severs|cuts|splits)\b/i;
const ALREADY_NUDGED_RX = /^\s*(?:umm|uh+|well|so\b|basically|meaning|which|that\b|it\b|you know|honestly|hey|wait|oh\b|alright|okay|careful|watch)\b/i;
const REFLECTIVE_PIVOT_RX = /^\s*(?:another\s+(?:candidate|option|idea)|alternatively|the\s+(?:catch|deeper\s+point|real\s+issue|tricky\s+part)|on\s+the\s+other\s+hand|keep\s+in\s+mind)\b/i;

const VERB_ASIDE_NUDGES = Object.freeze([
    'Umm, it ',
    'Basically, it ',
    'Which, umm, ',
    'So, it ',
    'Meaning it ',
    'That basically ',
    'Which ',
    'It basically '
]);

const NOUN_ASIDE_NUDGES = Object.freeze([
    'Umm, ',
    'Basically, ',
    'So, ',
    'Meaning, '
]);

const PIVOT_NUDGES = Object.freeze([
    'Umm, ',
    'Well, ',
    'So, ',
    'Now, '
]);

export function naturalizeSpokenFlow(text, {
    isParenAside = false,
    allowPivotNudge = false,
    rng = Math.random,
    lastNudgeIndex = null
} = {}) {
    const raw = String(text || '').trim();
    if(!raw || ALREADY_NUDGED_RX.test(raw)) return raw;

    const pickNudge = (pool, key) => {
        const n = pool.length;
        let idx = Math.floor(rng() * n) % n;
        if(lastNudgeIndex && lastNudgeIndex.get(key) === idx && n > 1) idx = (idx + 1) % n;
        if(lastNudgeIndex) lastNudgeIndex.set(key, idx);
        return pool[idx];
    };

    const lowerLead = s => {
        if(/^(?:White|Black|I\b|A-|B-|C-|D-|E-|F-|G-|H-|O-O|[A-H]\s+[1-8]\b)/.test(s)) return s;
        return s[0].toLowerCase() + s.slice(1);
    };

    if(isParenAside) {
        if(BARE_ASIDE_VERB_RX.test(raw)) {
            const nudge = pickNudge(VERB_ASIDE_NUDGES, 'verb');
            return `${nudge}${raw[0].toLowerCase()}${raw.slice(1)}`;
        }
        if(rng() < 0.45 && raw.split(/\s+/).length >= 3) {
            const nudge = pickNudge(NOUN_ASIDE_NUDGES, 'noun');
            return `${nudge}${lowerLead(raw)}`;
        }
        return raw;
    }

    if(allowPivotNudge && REFLECTIVE_PIVOT_RX.test(raw) && rng() < 0.42) {
        const nudge = pickNudge(PIVOT_NUDGES, 'pivot');
        return `${nudge}${lowerLead(raw)}`;
    }

    return raw;
}

// Keep every ZONOS3 sentence at one consistent, comfortable speaking loudness and prevent
// occasional neural-codec hot peaks/distortion with active-speech RMS normalization + soft limiting.
export function normalizeZonosAudio(pcm, sampleRate = 44100) {
    if(!(pcm instanceof Float32Array) || !pcm.length) return pcm;
    const out = new Float32Array(pcm.length);
    let activeSumSq = 0;
    let activeCount = 0;
    let totalSumSq = 0;
    for(let i = 0; i < pcm.length; i++) {
        const s = Number.isFinite(pcm[i]) ? pcm[i] : 0;
        out[i] = s;
        totalSumSq += s * s;
        if(Math.abs(s) >= 0.01) {
            activeSumSq += s * s;
            activeCount++;
        }
    }
    if(out.length < 64) return out;
    const rms = activeCount >= 32
        ? Math.sqrt(activeSumSq / activeCount)
        : Math.sqrt(totalSumSq / out.length);
    const TARGET_RMS = 0.085;
    const gain = rms > 0.002 ? Math.max(0.42, Math.min(1.75, TARGET_RMS / rms)) : 1;
    // Smooth 200ms local-RMS leveler tames progressive loudness swell toward the end of longer clips.
    const alpha = 1 - Math.exp(-1 / Math.max(1, sampleRate * 0.2));
    const MAX_LOCAL_RMS = TARGET_RMS * 1.45;
    let envSq = TARGET_RMS * TARGET_RMS;
    const KNEE = 0.78;
    const HEADROOM = 0.14; // Hard ceiling = 0.78 + 0.14 = 0.92
    for(let i = 0; i < out.length; i++) {
        let v = out[i] * gain;
        envSq += alpha * (v * v - envSq);
        const localRms = Math.sqrt(Math.max(0, envSq));
        if(localRms > MAX_LOCAL_RMS) {
            v *= MAX_LOCAL_RMS / localRms;
        }
        const abs = Math.abs(v);
        if(abs > KNEE) {
            v = Math.sign(v) * (KNEE + HEADROOM * Math.tanh((abs - KNEE) / HEADROOM));
        }
        out[i] = v;
    }
    const fadeIn = Math.min(Math.floor(sampleRate * 0.01), Math.floor(out.length / 8));
    const fadeOut = Math.min(Math.floor(sampleRate * 0.035), Math.floor(out.length / 4));
    for(let i = 0; i < fadeIn; i++) {
        out[i] *= i / Math.max(1, fadeIn);
    }
    for(let i = 0; i < fadeOut; i++) {
        const idx = out.length - 1 - i;
        out[idx] *= i / Math.max(1, fadeOut);
    }
    return out;
}

export class PenaSpeech {
    constructor(onSentence, onError, onProgress = () => {}) {
        this.onSentence = onSentence;
        this.onError = onError;
        this.onProgress = onProgress;
        this.epoch = 0;
        this.queue = Promise.resolve();
        this.sources = new Set();
        this.starting = new Set();
        this.lastStart = Promise.resolve();
        this.reportedErrors = new WeakSet();
        this.preparedCustomVoices = new Set();
        this.activeEnds = new Set();
        this.zonosInFlight = 0;
        this.pickVocalization = createVocalizationPicker();
        this.vocalizationRawCache = new Map();
        this.vocalizationBufferCache = new Map();
        this.lastNudgeIndex = new Map();
        this.analyser = null;
        this.analyserBins = null;
        this.browserPulse = 0;
        this.browserPulseAt = 0;
        this.lastAudioEndedAt = 0;
        this._bands = { active: false, rms: 0, low: 0, mid: 0, high: 0, spectrum: new Float32Array(10) };
    }

    ensureAnalyser() {
        if(this.analyser || !this.context || typeof this.context.createAnalyser !== 'function') return this.analyser;
        try {
            const node = this.context.createAnalyser();
            node.fftSize = 256;
            node.smoothingTimeConstant = 0.72;
            node.connect(this.context.destination);
            this.analyser = node;
            this.analyserBins = new Uint8Array(node.frequencyBinCount);
        } catch {
            this.analyser = null;
            this.analyserBins = null;
        }
        return this.analyser;
    }

    isSpeaking() {
        return Boolean(this.sources.size > 0 || this.browserSpeaking);
    }

    getAudioBands() {
        const out = this._bands;
        const spec = out.spectrum;
        if(this.sources.size > 0 && this.analyser && this.analyserBins) {
            this.analyser.getByteFrequencyData(this.analyserBins);
            const bins = this.analyserBins;
            const len = bins.length;
            const ranges = [[1, 2], [2, 3], [3, 5], [5, 7], [7, 10], [10, 14], [14, 19], [19, 26], [26, 35], [35, 46]];
            for(let b = 0; b < 10; b++) {
                const start = Math.min(len - 1, ranges[b][0]);
                const end = Math.min(len, Math.max(start + 1, ranges[b][1]));
                let sum = 0;
                for(let i = start; i < end; i++) sum += bins[i];
                const denom = 230 - b * 8;
                const raw = Math.max(0, Math.min(1, sum / (Math.max(1, end - start) * denom)));
                spec[b] = Math.pow(raw, 0.85);
            }
            let low = 0, mid = 0, high = 0;
            const lowEnd = Math.min(len, 6);
            const midEnd = Math.min(len, 19);
            const highEnd = Math.min(len, 43);
            for(let i = 1; i < lowEnd; i++) low += bins[i];
            for(let i = lowEnd; i < midEnd; i++) mid += bins[i];
            for(let i = midEnd; i < highEnd; i++) high += bins[i];
            const nl = Math.max(0, Math.min(1, low / (Math.max(1, lowEnd - 1) * 235)));
            const nm = Math.max(0, Math.min(1, mid / (Math.max(1, midEnd - lowEnd) * 205)));
            const nh = Math.max(0, Math.min(1, high / (Math.max(1, highEnd - midEnd) * 165)));
            out.active = true;
            out.low = nl;
            out.mid = nm;
            out.high = nh;
            out.rms = Math.max(0, Math.min(1, nl * 0.45 + nm * 0.40 + nh * 0.15));
            return out;
        }
        if(this.browserSpeaking) {
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const dt = Math.max(0, now - (this.browserPulseAt || now));
            const env = this.browserPulse * Math.exp(-dt / 280);
            const t = now * 0.0085;
            for(let b = 0; b < 10; b++) {
                const mod = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (0.85 + b * 0.29) + b * 1.17));
                const tilt = 1 - b * 0.055;
                spec[b] = Math.max(0, Math.min(1, env * mod * tilt));
            }
            out.active = true;
            out.low = Math.max(0, Math.min(1, env * (0.72 + 0.28 * Math.sin(t))));
            out.mid = Math.max(0, Math.min(1, env * (0.68 + 0.32 * Math.sin(t * 1.63 + 1.1))));
            out.high = Math.max(0, Math.min(1, env * (0.55 + 0.45 * Math.sin(t * 2.41 + 2.2))));
            out.rms = Math.max(0, Math.min(1, env * 0.82));
            return out;
        }
        spec.fill(0);
        out.active = false;
        out.rms = 0;
        out.low = 0;
        out.mid = 0;
        out.high = 0;
        return out;
    }

    reportError(error) {
        if(error && typeof error === 'object') {
            if(this.reportedErrors.has(error)) return;
            this.reportedErrors.add(error);
        }
        this.onError(error);
    }

    async unlock() {
        this.context ??= new AudioContext();
        this.ensureAnalyser();
        let timer;
        try {
            await Promise.race([this.context.resume(), new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error(penaText('audioBlocked'))), 1500);
            })]);
        } finally { clearTimeout(timer); }
    }

    stop() {
        this.epoch++;
        if(this.browserSpeaking) window.speechSynthesis?.cancel();
        if(this.sources.size > 0 || this.browserSpeaking) this.lastAudioEndedAt = Date.now();
        this.browserSpeaking = false;
        this.browserPulse = 0;
        for(const source of this.sources) source.stop();
        this.sources.clear();
        for(const resolve of this.starting) resolve();
        this.starting.clear();
        const pendingEnds = [...this.activeEnds];
        this.activeEnds.clear();
        for(const finish of pendingEnds) {
            try { finish({ interrupted: true }); } catch {}
        }
        this.lastStart = Promise.resolve();
        this.nextTime = 0;
        this.lastText = '';
        // Keep the ZONOS iframe and GPU weights warm across message interrupts,
        // while cancelling any stale in-flight speak request so new slides start right away.
        this.zonos?.cancelPending?.();
        this.queue = Promise.resolve();
    }

    unload() {
        const hadVoice = Boolean(this.zonos);
        this.zonos?.dispose();
        this.zonos = null;
        this.zonosBusy = false;
        this.zonosInFlight = 0;
        this.zonosReady = false;
        this.preparedCustomVoices.clear();
        this.preparing = null;
        this.gpuFallback = false;
        if(hadVoice) this.onProgress({ status: 'idle' });
    }

    voice() {
        this.zonos ??= new ZonosSpeech(this.onProgress, error => {
            if(error.gpuUnavailable) {
                this.gpuFallback = true;
                this.onProgress({ status: 'fallback', message: error.message });
            } else if(!this.zonosBusy && !this.preparing) this.reportError(error);
            this.zonos = null;
            this.zonosBusy = false;
            this.zonosInFlight = 0;
            this.zonosReady = false;
        });
        return this.zonos;
    }

    async prepare() {
        if(this.gpuFallback || this.zonosReady) return;
        if(this.preparing) return this.preparing;
        const zonos = this.voice();
        this.onProgress({ status: 'preparing', file: 'ZONOS3' });
        const pending = (async () => {
            try {
                await zonos.prepare();
                if(this.zonos === zonos) {
                    this.zonosReady = true;
                    this.onProgress({ status: 'ready' });
                }
            } catch(error) {
                if(error.name === 'AbortError') return;
                if(this.zonos === zonos) {
                    this.zonos = null;
                    zonos.dispose(error);
                }
                if(error.gpuUnavailable) {
                    if(!this.gpuFallback) this.onProgress({ status: 'fallback', message: error.message });
                    this.gpuFallback = true;
                } else {
                    this.onProgress({ status: 'error', message: error.message });
                    this.reportError(error);
                }
            }
        })();
        this.preparing = pending;
        try { await pending; }
        finally { if(this.preparing === pending) this.preparing = null; }
    }

    async request({ text, voiceId, controls, seed }) {
        this.voice();
        const zonos = this.zonos;
        const wasReady = Boolean(this.zonosReady);
        this.zonosInFlight++;
        this.zonosBusy = true;
        const selected = voiceId ?? DEFAULT_ZONOS_VOICE;
        const preparingClip = isZonosClipVoice(selected) && !isBuiltinZonosVoice(selected) && !this.preparedCustomVoices.has(selected);
        if((!wasReady && !this.preparing) || preparingClip)
            this.onProgress({ status: 'preparing', file: 'ZONOS3' });
        try {
            const result = await zonos.speak(text, voiceId, { controls, seed });
            if(this.zonos === zonos) {
                if(preparingClip) this.preparedCustomVoices.add(selected);
                this.zonosReady = true;
                if(!wasReady || preparingClip) this.onProgress({ status: 'ready' });
            }
            return result;
        }
        finally {
            if(this.zonos === zonos) {
                this.zonosInFlight = Math.max(0, this.zonosInFlight - 1);
                this.zonosBusy = this.zonosInFlight > 0;
            }
        }
    }

    // Marks are { at, run } pairs. Each runs once when speech reaches that character.
    say(text, settings, onStart = () => this.onSentence(text), marks = [], {
        pauseBefore = 0,
        minimumStartDelay = () => 0,
        controls = null,
        seed = null,
        userText = '',
        isAutomatic = false,
        isWelcome = false,
        isParenAside = false,
        allowPivotNudge = false,
        expressionEligible = false,
        onStart: onAudioStart = null,
        onEnd: onAudioEnd = null
    } = {}) {
        if(settings.penaSpeech === 'off') return;
        const rawRate = Number(settings?.penaSpeechRate);
        const speechRate = (Number.isFinite(rawRate) && rawRate > 0) ? Math.max(0.5, Math.min(2, rawRate)) : 1;
        const langCode = String(settings?.languageCode || 'en').toLowerCase();
        const replySeed = Number.isInteger(seed) ? seed : stableZonosSeed(settings.penaZonosVoice || DEFAULT_ZONOS_VOICE);
        const replyControls = controls || zonosControlsForText(text);
        const useNeural = settings.penaSpeech !== 'browser' && !this.gpuFallback;
        const segments = useNeural ? neuralSpeechSegments(text) : speechSegments(text, marks.map(mark => mark.at));
        if(segments.length > 1) {
            let startFired = false, endFired = false;
            const onceStart = typeof onAudioStart === 'function'
                ? () => { if(!startFired) { startFired = true; onAudioStart(); } } : null;
            const onceEnd = typeof onAudioEnd === 'function'
                ? info => { if(!endFired) { endFired = true; onAudioEnd(info); } } : null;
            segments.forEach((segment, index) => {
                const to = segments[index + 1]?.from ?? Infinity;
                const own = marks.filter(mark => index === 0 ? mark.at < to : mark.at >= segment.from && mark.at < to)
                    .map(mark => ({ ...mark, at: Math.max(0, mark.at - (segment.anchor ?? segment.from)) }));
                // Keep ONE consistent calm vocal register across all sentences in a reply so the
                // final sentence never jumps in pitch or energy mid-explanation.
                const segControls = replyControls;
                this.say(segment.text, settings, index ? () => {} : onStart, own, {
                    pauseBefore: index ? (segment.pauseBefore || 0) : Math.max(pauseBefore, segment.pauseBefore || 0),
                    minimumStartDelay: own.length || !marks.length && !index ? minimumStartDelay : () => 0,
                    controls: segControls,
                    seed: replySeed,
                    userText: index === 0 ? userText : '',
                    isAutomatic,
                    isWelcome: Boolean(isWelcome && index === 0),
                    isParenAside: Boolean(segment.isParenAside),
                    allowPivotNudge: !isWelcome && index > 0 && !segment.isParenAside,
                    expressionEligible: Boolean(expressionEligible && index === 0),
                    onStart: index === 0 ? onceStart : null,
                    onEnd: index === segments.length - 1 ? onceEnd : null
                });
            });
            return;
        }
        const epoch = this.epoch;
        const live = () => epoch === this.epoch && !(typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE);
        let audioStarted = false;
        let audioEnded = false;
        const fireAudioStart = () => {
            if(audioStarted) return;
            audioStarted = true;
            onAudioStart?.();
        };
        const fireAudioEnd = (info = { interrupted: false }) => {
            if(audioEnded) return;
            audioEnded = true;
            this.activeEnds.delete(cancelEnd);
            onAudioEnd?.(info);
        };
        const cancelEnd = info => fireAudioEnd(info || { interrupted: true });
        if(typeof onAudioEnd === 'function') this.activeEnds.add(cancelEnd);
        const pending = [...marks].sort((a, b) => a.at - b.at);
        const reach = index => { while(pending.length && pending[0].at <= index) { const mark = pending.shift(); if(live()) mark.run(); } };
        const schedule = duration => {
            for(const mark of [...pending]) setTimeout(() => reach(mark.at), duration * mark.at / Math.max(1, text.length));
        };
        this.queue = this.queue.then(async () => {
            if(epoch !== this.epoch || this.failedEpoch === epoch
                || (typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE)) {
                fireAudioEnd({ interrupted: true });
                return;
            }
            const speakBrowser = async () => {
                if(!window.speechSynthesis) throw new Error(penaText('browserSpeechUnavailable'));
                const voices = window.speechSynthesis.getVoices();
                const selected = settings.penaBrowserVoice;
                let voice;
                if(selected && selected !== 'auto') {
                    voice = voices.find(item => item.voiceURI === selected);
                    if(!voice) throw new Error(penaText('browserVoiceUnavailable'));
                } else {
                    voice = voices.find(item => item.voiceURI && item.voiceURI === this.browserVoiceId)
                        || voices.find(item => item.lang?.toLowerCase().split(/[-_]/)[0] === langCode);
                    this.browserVoiceId = voice?.voiceURI;
                }
                if(!voice) throw new Error(penaText('browserVoiceMissing', { language: settings.languageName }));
                await this.lastStart;
                const remaining = this.context ? Math.max(0, ((this.nextTime || 0) - this.context.currentTime) * 1000) : 0;
                const pause = Math.max(pauseBefore, minimumStartDelay(), remaining + speechPause(this.lastText, text));
                if(pause) await new Promise(resolve => setTimeout(resolve, pause));
                if(!live()) { fireAudioEnd({ interrupted: true }); return; }
                const clauses = splitBrowserTtsClauses(stripSpeechEmotionTags(text));
                let startedOnce = false;
                for(let c = 0; c < clauses.length; c++) {
                    if(!live()) { fireAudioEnd({ interrupted: true }); return; }
                    const clause = clauses[c];
                    const isLast = c === clauses.length - 1;
                    await new Promise((resolve, reject) => {
                        const utterance = new SpeechSynthesisUtterance(clause.text);
                        utterance.voice = voice;
                        utterance.lang = voice.lang;
                        utterance.rate = speechRate;
                        utterance.onstart = () => {
                            if(epoch !== this.epoch) return;
                            this.browserPulse = 0.78;
                            this.browserPulseAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
                            if(!startedOnce) {
                                startedOnce = true;
                                this.lastText = text;
                                onStart();
                                fireAudioStart();
                                reach(0);
                                schedule(text.length / (14 * speechRate) * 1000);
                            }
                        };
                        utterance.onboundary = event => {
                            if(epoch !== this.epoch) return;
                            this.browserPulse = 0.78;
                            this.browserPulseAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
                            reach(event.charIndex + (event.charLength || 1) - 1);
                        };
                        utterance.onend = () => {
                            if(epoch === this.epoch && isLast) {
                                this.browserSpeaking = false;
                                this.browserPulse = 0;
                                this.lastAudioEndedAt = Date.now();
                                reach(Infinity);
                            }
                            resolve();
                        };
                        utterance.onerror = event => {
                            if(epoch === this.epoch) {
                                this.browserSpeaking = false;
                                this.browserPulse = 0;
                                this.lastAudioEndedAt = Date.now();
                            }
                            if(epoch !== this.epoch) resolve();
                            else reject(new Error(`Speech failed: ${event.error}.`));
                        };
                        this.browserSpeaking = true;
                        window.speechSynthesis.speak(utterance);
                    });
                    if(!isLast && clause.pauseAfterMs > 0 && live()) {
                        await new Promise(resolve => setTimeout(resolve, clause.pauseAfterMs));
                    }
                }
                fireAudioEnd({ interrupted: epoch !== this.epoch });
            };
            if(settings.penaSpeech === 'browser' || this.gpuFallback) {
                await speakBrowser();
                return;
            }
            if(!this.zonosReady && !this.gpuFallback) {
                await this.prepare();
                if(epoch !== this.epoch || this.failedEpoch === epoch
                    || (typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE)) {
                    fireAudioEnd({ interrupted: true });
                    return;
                }
                if(this.gpuFallback) {
                    await speakBrowser();
                    return;
                }
                if(!this.zonosReady) {
                    fireAudioEnd({ interrupted: true });
                    return;
                }
            }
            let result;
            const builtinPenaVoice = isBuiltinZonosVoice(normalizeZonosVoice(settings?.penaZonosVoice));
            const cue = (expressionEligible && builtinPenaVoice)
                ? this.pickVocalization({ text, userText, isAutomatic, isWelcome })
                : null;
            if(cue) {
                // Warm the tiny Ogg/Opus bytes in parallel with ZONOS synthesis (zero added wait).
                fetchVocalizationBytes(cue, this.vocalizationRawCache).catch(() => null);
            }
            const expr = expressionEligible
                ? decorateSpokenExpression(text, { userText, isAutomatic, sentenceIndex: 0 })
                : { text, controls: null };
            // Avoid double-stacking two spoken lead-ins when a vocalization already supplies a fitted bridge.
            const rawSpoken = cue?.spokenPrefix ? text : (expr.text || text);
            const flowedSpoken = (!cue?.spokenPrefix && builtinPenaVoice && (isParenAside || allowPivotNudge))
                ? naturalizeSpokenFlow(rawSpoken, { isParenAside, allowPivotNudge, lastNudgeIndex: this.lastNudgeIndex })
                : rawSpoken;
            const spokenForZonos = cue?.spokenPrefix ? `${cue.spokenPrefix} ${flowedSpoken}` : flowedSpoken;
            const effectiveControls = expr.controls || replyControls;
            try { result = await this.request({ text: spokenForZonos, voiceId: settings.penaZonosVoice, controls: effectiveControls, seed: replySeed }); }
            catch(error) {
                if(epoch !== this.epoch || error?.name === 'AbortError') { fireAudioEnd({ interrupted: true }); return; }
                if(error.gpuUnavailable) {
                    this.zonos?.dispose(error);
                    this.zonos = null;
                    this.zonosReady = false;
                    this.preparedCustomVoices.clear();
                    if(!this.gpuFallback) this.onProgress({ status: 'fallback', message: error.message });
                    this.gpuFallback = true;
                    await speakBrowser();
                    return;
                }
                if(!this.zonosReady) {
                    this.zonos?.dispose(error);
                    this.zonos = null;
                    this.zonosReady = false;
                    this.preparedCustomVoices.clear();
                    throw error;
                }
                // ZONOS is already warm: keep it alive for subsequent slides and fall back to
                // browser speech for this single utterance instead of killing the rest of the message.
                try {
                    await speakBrowser();
                } catch {
                    if(live()) {
                        onStart();
                        fireAudioStart();
                        reach(Infinity);
                    }
                    fireAudioEnd({ interrupted: !live() });
                }
                return;
            }
            if(epoch !== this.epoch || (typeof CONCEAL_ASSISTANCE_ACTIVE !== 'undefined' && CONCEAL_ASSISTANCE_ACTIVE)) {
                fireAudioEnd({ interrupted: true });
                return;
            }
            if(!this.zonosReady) {
                this.zonosReady = true;
                this.onProgress({ status: 'ready' });
            }
            if(!result?.audio?.length) {
                try {
                    await speakBrowser();
                } catch {
                    if(live()) {
                        onStart();
                        fireAudioStart();
                        reach(Infinity);
                    }
                    fireAudioEnd({ interrupted: !live() });
                }
                return;
            }
            await this.unlock();
            if(epoch !== this.epoch) { fireAudioEnd({ interrupted: true }); return; }
            const cueBuffer = cue
                ? await decodeVocalizationBuffer(this.context, cue, this.vocalizationRawCache, this.vocalizationBufferCache)
                : null;
            if(epoch !== this.epoch) { fireAudioEnd({ interrupted: true }); return; }
            await this.lastStart;
            if(!live()) { fireAudioEnd({ interrupted: true }); return; }
            const baseSampleRate = Number.isFinite(Number(result?.sampleRate)) && Number(result.sampleRate) > 0
                ? Number(result.sampleRate)
                : 44100;
            const targetSampleRate = Math.max(8000, Math.min(192000, baseSampleRate * speechRate));
            const audioData = normalizeZonosAudio(result.audio, targetSampleRate);
            const buffer = this.context.createBuffer(1, audioData.length, targetSampleRate);
            buffer.copyToChannel(audioData, 0);
            const sink = this.ensureAnalyser() || this.context.destination;
            const source = this.context.createBufferSource();
            source.buffer = buffer;
            source.connect(sink);
            const gap = speechPause(this.lastText, text) / 1000;
            this.lastText = text;
            const start = Math.max(Math.max(this.context.currentTime + 0.02, this.nextTime || 0) + pauseBefore / 1000,
                (this.nextTime || 0) + gap, this.context.currentTime + minimumStartDelay() / 1000);
            let speechStart = start;
            let cueSource = null;
            if(cueBuffer && cueBuffer.duration > 0) {
                cueSource = this.context.createBufferSource();
                cueSource.buffer = cueBuffer;
                cueSource.connect(sink);
                this.sources.add(cueSource);
                cueSource.onended = () => {
                    this.sources.delete(cueSource);
                    if(this.sources.size === 0) this.lastAudioEndedAt = Date.now();
                };
                speechStart = start + cueBuffer.duration + (cue.gapMs || 140) / 1000;
            }
            this.nextTime = speechStart + buffer.duration;
            this.sources.add(source);
            source.onended = () => {
                this.sources.delete(source);
                if(this.sources.size === 0) this.lastAudioEndedAt = Date.now();
                const stillLive = live();
                if(stillLive) reach(Infinity);
                fireAudioEnd({ interrupted: !stillLive });
            };
            const delay = (start - this.context.currentTime) * 1000;
            let started;
            this.lastStart = new Promise(resolve => { started = resolve; this.starting.add(resolve); });
            setTimeout(() => {
                try {
                    if(!live()) return;
                    onStart();
                    fireAudioStart();
                    reach(0);
                    if(pending.length) schedule(((speechStart - start) + buffer.duration) * 1000);
                } catch(error) {
                    this.failedEpoch = epoch;
                    this.reportError(error);
                } finally {
                    this.starting.delete(started);
                    started();
                }
            }, delay);
            if(cueSource) cueSource.start(start);
            source.start(speechStart);
            // Bound look-ahead to one sentence instead of accumulating an entire spoken essay.
            await new Promise(resolve => setTimeout(resolve, Math.max(0, (this.nextTime - this.context.currentTime - 1) * 1000)));
        }).catch(error => {
            fireAudioEnd({ interrupted: true });
            if(epoch === this.epoch) {
                this.failedEpoch = epoch;
                this.reportError(error);
            }
        });
    }

    async dispose() {
        this.stop();
        this.unload();
        this.analyser = null;
        this.analyserBins = null;
        this.browserPulse = 0;
        this.lastAudioEndedAt = Date.now();
        return this.context?.close();
    }
}
