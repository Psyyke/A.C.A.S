const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
    'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const scales = ['', 'thousand', 'million', 'billion', 'trillion'];
const ordinal = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth',
    nine: 'ninth', twelve: 'twelfth', twenty: 'twentieth', thirty: 'thirtieth', forty: 'fortieth',
    fifty: 'fiftieth', sixty: 'sixtieth', seventy: 'seventieth', eighty: 'eightieth', ninety: 'ninetieth' };

export const ZONOS_PAUSE_SHORT = '\uE003';  // ~0.25s natural breath/beat pause
export const ZONOS_PAUSE_MEDIUM = '\uE004'; // ~0.50s thoughtful beat pause

const INLINE_EMOTION_TAG_RX = /\[(calm|warm|proud|happy|serious|warning|surprised|thoughtful|pause)\]/gi;
const REACTION_OPENER_RX = /^(\s*(?:nice find|well played|good catch|well spotted|sharp find|careful there|careful|watch out|hold on|not so fast|easy there|wait a second|look at that|well,\s*look at that|take a breath|good news|bad news|heads up|hang on)[.!?,])(\s+)(?=\S)/i;

// Reference-safe ZONOS3-Mini steering presets calibrated from /v2/controls.
// Doses are kept intentionally light (no emphasis spikes and no generic US
// delivery.conversational steering) so Pena's Finnish Rally English reference
// cadence comes through strongly and pitch never climbs on trailing sentences.
const ZONOS_EMOTION_PRESETS = Object.freeze({
    comfort: Object.freeze({ 'emotions.serene': 0.65, 'emotions.content': 0.25 }),
    warning: Object.freeze({ 'emotions.serene': 0.25, 'emotions.interested': 0.35 }),
    praise: Object.freeze({ 'emotions.happy': 0.35, 'emotions.serene': 0.25 }),
    amused: Object.freeze({ 'emotions.happy': 0.55, 'emotions.content': 0.35, 'emotions.serene': 0.2 }),
    surprised: Object.freeze({ 'emotions.interested': 0.35, 'emotions.serene': 0.2 }),
    thoughtful: Object.freeze({ 'emotions.serene': 0.45 }),
    default: Object.freeze({ 'emotions.serene': 0.35 })
});

const LEADING_INTERJECTION_RX = /^\s*(?:heh|haha+|hehe+|hmm+|ooh+|oof|ouch|whew|whoa|wait|hold\s+on|hold\s+up|hold\s+everything|careful|watch\s+out|nice|alright|okay|ok\b|well\b|hey\b|hi\b|hello\b|yes\b|yeah\b|yep\b|no\b|oh\b|ah\b|aha\b|uh\b|yikes|oops|whoops|phew)\b/i;
const PLAYFUL_USER_RX = /\b(?:lol|lmao|lmfao|haha+|hehe+|rofl|jk|joking|kidding|funny|hilarious|destroy\s+the\s+board|crush\s+the\s+board|eat\s+(?:the|my|their)\s+pieces|rage\s*quit|brib(?:e|ing)|rigged|plot\s+twist|goofy|silly|meme|troll(?:ing)?)\b|[😂🤣😆😄😁]|(?:\s|^)(?::\)|:D|;\))(?:\s|$)/i;
const PLAYFUL_COACH_RX = /\b(?:keep\s+the\s+board\s+intact|fair\s+point|can'?t\s+argue\s+with\s+that|bold\s+strategy|santa\s+came\s+early|no\s+complaints\s+from\s+the\s+back\s+seat|adult\s+chess|loose\s+bolt|wheels\s+on\s+the\s+road)\b/i;
const RELIEF_COACH_RX = /\b(?:dodged|escaped|survived|saved\s+it|stopped\s+their\s+.*mate|close\s+call|still\s+in\s+the\s+fight|breathe\s+easy|way\s+to\s+stay\s+alive)\b/i;
const WINCE_COACH_RX = /\b(?:that\s+one\s+stings|painful\s+drop|dropping\s+(?:your|the)\s+(?:queen|rook)|blundered\s+(?:your|a)\s+(?:queen|rook)|hangs\s+your\s+queen|costly\s+slip)\b/i;
const DEEP_STRATEGY_RX = /\b(?:pawn\s+break|outpost|structure|prophylaxis|endgame|diagonal|minority\s+attack|long-term|strategic\s+plan|trade\s+off|weak\s+squares?)\b/i;

function expressionHash(str) {
    let h = 2166136261;
    for(let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Adds subtle, spoken-only human non-verbal cues (chuckle, thoughtful hmm, relieved whew,
 * empathetic oof) for ZONOS3 neural voice synthesis without ever altering displayed chat text.
 * Keeps delivery understated and natural for Pena's calm Finnish Rally English cadence.
 */
export function decorateSpokenExpression(text, { userText = '', isAutomatic = false, sentenceIndex = 0 } = {}) {
    const raw = String(text || '').trim();
    if(!raw || sentenceIndex !== 0) {
        return { text: raw, controls: null, expression: null };
    }
    if(LEADING_INTERJECTION_RX.test(raw)) {
        // Still allow warm amused mood steering when the player joked, without double-stacking vocalizations.
        if(PLAYFUL_USER_RX.test(String(userText || '')) || PLAYFUL_COACH_RX.test(raw)) {
            return { text: raw, controls: { ...ZONOS_EMOTION_PRESETS.amused }, expression: 'amused-tone' };
        }
        return { text: raw, controls: null, expression: null };
    }
    const h = expressionHash(`${userText}|${raw}`);
    const userPlayful = PLAYFUL_USER_RX.test(String(userText || ''));
    const coachPlayful = PLAYFUL_COACH_RX.test(raw);
    if(userPlayful || coachPlayful) {
        const cue = (h % 4 === 0) ? 'Haha' : 'Heh';
        return {
            text: `${cue}, ${ZONOS_PAUSE_SHORT} ${raw}`,
            controls: { ...ZONOS_EMOTION_PRESETS.amused },
            expression: 'chuckle'
        };
    }
    if(RELIEF_COACH_RX.test(raw)) {
        return {
            text: `Whew, ${ZONOS_PAUSE_SHORT} ${raw}`,
            controls: { ...ZONOS_EMOTION_PRESETS.praise },
            expression: 'relief'
        };
    }
    if(WINCE_COACH_RX.test(raw)) {
        const cue = (h % 2 === 0) ? 'Oof' : 'Ooh';
        return {
            text: `${cue}, ${ZONOS_PAUSE_SHORT} ${raw}`,
            controls: { ...ZONOS_EMOTION_PRESETS.comfort },
            expression: 'wince'
        };
    }
    const wordCount = (raw.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    if(!isAutomatic && wordCount >= 12 && DEEP_STRATEGY_RX.test(raw) && (h % 3 === 0)) {
        return {
            text: `Hmm, ${ZONOS_PAUSE_SHORT} ${raw}`,
            controls: { ...ZONOS_EMOTION_PRESETS.thoughtful },
            expression: 'thoughtful'
        };
    }
    return { text: raw, controls: null, expression: null };
}

const COMFORT_RX = /\b(?:don'?t\s+(?:beat\s+yourself\s+up|worry|panic|quit|tilt|stress)|everyone\s+does\s+it|take\s+a\s+breath|keep\s+it\s+light|happens\s+to\s+everyone|shake\s+it\s+off|stay\s+calm|no\s+big\s+deal|easy\s+there|deep\s+breath|rough\s+(?:game|loss|streak))\b/i;
const WARNING_RX = /\b(?:careful|watch\s+out|hold\s+on|heads\s+up|blunder|trouble|hangs|hanging|checkmate|mate\s+in|trapped|loses\s+(?:the|a|your)|falling\s+for|danger|urgent|asking\s+for\s+trouble|not\s+so\s+fast|getting\s+mated)\b/i;
const PRAISE_RX = /\b(?:nice\s+find|well\s+played|brilliant|great\s+move|love\s+that|crushing|clean\s+(?:win|find|finish|shot)|well\s+spotted|sharp\s+find|killer\s+move|beauty|spot\s+on|good\s+catch|fantastic|nailed\s+it|strong\s+move)\b/i;
const SURPRISE_RX = /\b(?:look\s+at\s+that|gifted|handed\s+you|free\s+(?:piece|queen|rook|bishop|knight)|wow|whoa|wild|surprise|what\s+a\s+gift)\b/i;

export function stripSpeechEmotionTags(text) {
    return String(text || '').replace(INLINE_EMOTION_TAG_RX, '').replace(/\s{2,}/g, ' ').trim();
}

export function detectZonosEmotionMood(text, { critical = false, mood = null } = {}) {
    const raw = String(text || '');
    const tag = raw.match(/\[(calm|warm|proud|happy|serious|warning|surprised|thoughtful)\]/i)?.[1]?.toLowerCase();
    if(tag) {
        if(tag === 'warm' || tag === 'calm') return 'comfort';
        if(tag === 'proud' || tag === 'happy') return 'praise';
        if(tag === 'serious' || tag === 'warning') return 'warning';
        if(tag === 'surprised') return 'surprised';
        if(tag === 'thoughtful') return 'thoughtful';
    }
    if(mood && ZONOS_EMOTION_PRESETS[mood]) return mood;
    if(COMFORT_RX.test(raw)) return 'comfort';
    if(critical || WARNING_RX.test(raw)) return 'warning';
    if(PRAISE_RX.test(raw)) return 'praise';
    if(SURPRISE_RX.test(raw)) return 'surprised';
    return 'default';
}

export function zonosControlsForText(text, options = {}) {
    const mood = detectZonosEmotionMood(text, options);
    return { ...ZONOS_EMOTION_PRESETS[mood] };
}

export function formatZonosPauses(text) {
    let out = String(text || '')
        .replace(/\[pause\]/gi, ` ${ZONOS_PAUSE_SHORT} `)
        .replace(INLINE_EMOTION_TAG_RX, '');
    // Ellipsis mid-utterance becomes a natural ~0.5s beat pause.
    out = out.replace(/(?:\.\.\.|…)\s+(?=\S)/g, `, ${ZONOS_PAUSE_MEDIUM} `);
    // Em-dash / en-dash / double-hyphen (spaced OR unspaced, e.g. "first—Qf4" or "Careful — that") becomes a noticeable ~0.5s pause.
    out = out.replace(/\s*(?:[—–]|--)\s*(?=\S)/g, `, ${ZONOS_PAUSE_MEDIUM} `);
    // Semicolons and colons mid-utterance (skipping clock times like 10:30) also get a clear ~0.5s pause.
    out = out.replace(/\s*;\s+(?=\S)|\s*:(?!\d)\s+(?=\S)/g, `, ${ZONOS_PAUSE_MEDIUM} `);
    // Convert parentheticals into natural spoken clauses with a clear breath pause beforehand so
    // ZONOS3 never blurs a preceding square/number into the aside or ends with rising uptalk on ").".
    out = out.replace(/\s*\(([^()]+)\)\s*([.!?…])(?=\s|$)/g, (_, inner, endPunct) => `, ${ZONOS_PAUSE_MEDIUM} ${inner.trim().replace(/[.,;:\s]+$/, '')}${endPunct}`);
    out = out.replace(/\s*\(([^()]+)\)\s*/g, (_, inner) => `, ${ZONOS_PAUSE_MEDIUM} ${inner.trim().replace(/[.,;:\s]+$/, '')}, `);
    // Give short coaching reaction openers a brief natural beat before the explanation.
    out = out.replace(REACTION_OPENER_RX, `$1 ${ZONOS_PAUSE_SHORT}$2`);
    out = out
        .replace(new RegExp(`[${ZONOS_PAUSE_SHORT}${ZONOS_PAUSE_MEDIUM}]\\s*[${ZONOS_PAUSE_SHORT}${ZONOS_PAUSE_MEDIUM}]+`, 'g'), ZONOS_PAUSE_MEDIUM)
        .replace(new RegExp(`^[\\s${ZONOS_PAUSE_SHORT}${ZONOS_PAUSE_MEDIUM}]+|[\\s${ZONOS_PAUSE_SHORT}${ZONOS_PAUSE_MEDIUM}]+$`, 'g'), '')
        // Clean doubled commas from converted parentheticals.
        .replace(/,\s*,+/g, ',')
        // Never feed a dangling trailing comma/semicolon/colon to ZONOS3 (causes rising tone or early EOS).
        .replace(/[,;:]\s*$/, '.')
        .replace(/\s{2,}/g, ' ')
        .trim();
    // Ensure non-empty utterances end with terminal punctuation so ZONOS3 drops into a falling cadence.
    if(out && !/[.!?…]["”»')]*$/.test(out)) out += '.';
    return out;
}

export function zonosSpeechPlan(text, options = {}) {
    const mood = detectZonosEmotionMood(text, options);
    const controls = options.controls && Object.keys(options.controls).length
        ? { ...options.controls }
        : { ...ZONOS_EMOTION_PRESETS[mood] };
    const normalized = normalizeZonosText(formatZonosPauses(text));
    return { text: normalized, mood, controls };
}

// Deterministic per-voice seed so multi-sentence Live Board Teaching clips keep a locked timbre.
export function stableZonosSeed(voiceId = '') {
    const input = String(voiceId || 'default');
    let hash = 2166136261;
    for(let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return ((hash >>> 0) % 0x7ffffffe) + 1;
}

const RANK_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

export function normalizeZonosText(text) {
    // Keep the A-file unambiguous from the English article "a", and hyphenate squares
    // ("A-six", "C-eight", "D-five") so ZONOS3 speaks every file and rank cleanly.
    const squares = String(text || '')
        .replace(/\bvs\.?(?=\s|$)/gi, 'versus')
        .replace(/\bfrom\s+A(?=\s+to\b)/g, 'from the A-file')
        .replace(/\b([A-H])\s+([1-8])(?![\w-])/g, (_, file, rank) => `${file}-${RANK_WORDS[Number(rank)]}`)
        .replace(/\b([a-hA-H])([1-8])(?![\w-])/g, (_, file, rank) => `${file.toUpperCase()}-${RANK_WORDS[Number(rank)]}`);
    return normalizeZonosNumbers(squares);
}

function cardinal(digits) {
    let number = BigInt(digits);
    if(number === 0n) return 'zero';
    const groups = [];
    for(let scale = 0; number > 0n; scale++, number /= 1000n) {
        const group = Number(number % 1000n);
        if(!group) continue;
        const words = [];
        if(group >= 100) words.push(small[Math.floor(group / 100)], 'hundred');
        const rest = group % 100;
        if(rest >= 20) {
            words.push(tens[Math.floor(rest / 10)]);
            if(rest % 10) words.push(small[rest % 10]);
        } else if(rest) words.push(small[rest]);
        if(scales[scale]) words.push(scales[scale]);
        groups.unshift(words.join(' '));
    }
    return groups.join(' ');
}

// The ZONOS web runtime has no text normalization. Leave ambiguous identifiers and
// formats such as times, version numbers and leading-zero codes alone.
export function normalizeZonosNumbers(text) {
    return text.replace(/(?<![\w.,:/$])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:st|nd|rd|th)?(?![\w%]|[.,:/]\d)/gi, token => {
        const match = token.match(/^([\d,]+)(?:\.(\d+))?(st|nd|rd|th)?$/i);
        const digits = match[1].replace(/,/g, '');
        if(digits.length > 15 || digits.length > 1 && digits.startsWith('0') || match[2] && match[3]) return token;
        if(match[3]) {
            const lastTwo = Number(digits.slice(-2)), last = lastTwo % 10;
            const suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[last] || 'th');
            if(match[3].toLowerCase() !== suffix) return token;
        }
        let words = cardinal(digits);
        if(match[2]) words += ` point ${[...match[2]].map(digit => small[Number(digit)]).join(' ')}`;
        if(match[3]) words = words.replace(/\b\w+$/, word => ordinal[word] || `${word}th`);
        return words;
    });
}
