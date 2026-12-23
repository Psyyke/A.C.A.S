// Pre-generated, close-mic matched vocalization clips for Pena's built-in ZONOS3 voice.
// Only used when the built-in Pena voice is active (never on other ZONOS voices or browser speech).

const audioUrl = file => new URL(`../../audio/pena-vocalizations/${file}`, import.meta.url).href;

export const PENA_VOCALIZATIONS = Object.freeze({
    throat_clear_1: { id: 'throat_clear_1', role: 'throat',     gapMs: 210, url: audioUrl('throat_clear_1.ogg') },
    throat_clear_5: { id: 'throat_clear_5', role: 'throat',     gapMs: 220, url: audioUrl('throat_clear_5.ogg') },
    hmm_1:          { id: 'hmm_1',          role: 'think',      gapMs: 130, url: audioUrl('hmm_1.ogg') },
    hmm_2:          { id: 'hmm_2',          role: 'think',      gapMs: 130, url: audioUrl('hmm_2.ogg') },
    hmm_3:          { id: 'hmm_3',          role: 'think',      gapMs: 120, url: audioUrl('hmm_3.ogg') },
    hmm_4:          { id: 'hmm_4',          role: 'think',     gapMs: 135, url: audioUrl('hmm_4.ogg') },
    hmm_surprised:  { id: 'hmm_surprised',  role: 'surprised', gapMs: 155, url: audioUrl('hmm_surprised.ogg') },
    groan_1:        { id: 'groan_1',        role: 'groan',     gapMs: 175, url: audioUrl('groan_1.ogg') }
});

const BY_ROLE = Object.freeze({
    throat:    [PENA_VOCALIZATIONS.throat_clear_1, PENA_VOCALIZATIONS.throat_clear_5],
    think:     [PENA_VOCALIZATIONS.hmm_1, PENA_VOCALIZATIONS.hmm_2, PENA_VOCALIZATIONS.hmm_3, PENA_VOCALIZATIONS.hmm_4],
    surprised: [PENA_VOCALIZATIONS.hmm_surprised],
    groan:     [PENA_VOCALIZATIONS.groan_1]
});

// Informal, playful follow-ups spoken right after Pena's cheeky groan on a really good move.
export const GROAN_INFORMAL_INTROS = Object.freeze([
    "oh man, that's filthy.",
    "okay, that's actually nasty.",
    "oh come on, that's just rude.",
    "sheesh, look at that move.",
    "oh yeah, that's clean.",
    "okay okay, I see you.",
    "man, that's a good one.",
    "ooh, that's slick."
]);

// Surprised / intrigued bridges paired ONLY with hmm_surprised when something sharp or unexpected shows up.
export const SURPRISED_INTROS = Object.freeze([
    "oh, wait a second.",
    "okay, that's actually interesting.",
    "huh, look at that.",
    "oh, sneaky.",
    "wait, that's kind of clever.",
    "now that's an idea.",
    "oh, didn't expect that.",
    "well, look what's sitting there."
]);

// Dynamic context-fitted bridges for throat clears, quick hmms, and long contemplative hmms.
const BRIDGES = Object.freeze({
    throat_danger: [
        "hey, heads up.",
        "hold on a second.",
        "careful now.",
        "wait a second.",
        "easy there.",
        "alright, watch closely."
    ],
    throat_general: [
        "alright, listen.",
        "okay, look here.",
        "real quick.",
        "so here's the thing."
    ],
    think_long_eval: [
        "let's see.",
        "looking closely here.",
        "close call, honestly.",
        "let's weigh this out."
    ],
    think_long_plan: [
        "alright, let's think.",
        "looking at the board here,",
        "okay, here's the idea.",
        "let's see what makes sense."
    ],
    think_long_calc: [
        "let's trace that out.",
        "good question.",
        "if we look closer,",
        "let's check that line."
    ],
    think_long_general: [
        "let's see.",
        "alright, look.",
        "okay, so.",
        "let's look closer."
    ],
    think_quick_calc: [
        "let's check.",
        "good question.",
        "let's see.",
        "okay, look."
    ],
    think_quick_general: [
        "alright, so.",
        "let's see.",
        "okay, look.",
        "well, look."
    ]
});

const EXCITING_GOOD_MOVE_RX = /\b(?:brilliant|nice find|great find|sharp find|crushing|killer|winning tactic|wins on the spot|clean finish|decisive|great move|strong move|crushed it|excellent move|forced mate|checkmate|mate in [1-5])\b/i;
const SURPRISED_EXCITED_RX = /\b(?:sacrific(?:e|es|ing)|sneaky|surprising|unexpected|clever|tricky|poisoned|counterplay|quiet move|in-between|zwischenzug|deflect(?:s|ion)?|decoy|overload(?:ed|s)?|discovered|double attack|fork(?:s|ing)?|skewer|smothered|back-rank|tactic(?:al)?|sharp(?:er|est)?|wild|turns the tables|flips|swing|actually works|holds together)\b/i;
const DANGER_OR_BLUNDER_RX = /\b(?:blunder|hangs|hanging|drops|loses|careful|watch out|alert|threatens|undefended|walk(?:s|ing)? into|opponent|black's .* wins|white's .* wins)\b/i;
const THINK_QUESTION_RX = /\b(?:who is better|main plan|what if|why\?|trade|worst piece|pawn break|endgame|target|outpost)\b/i;
const DEEP_THINK_QUESTION_RX = /\b(?:who is better|main plan|what if|why\?|trade|worst piece|pawn break|endgame)\b/i;
const EVAL_TOPIC_RX = /\b(?:who is better|better|edge|advantage|balanced|equal|winning|ahead|behind|eval)\b/i;
const PLAN_TOPIC_RX = /\b(?:main plan|plan|worst piece|trade|endgame|pawn break|structure|outpost|target|castle|file)\b/i;
const CALC_TOPIC_RX = /\b(?:what if|why\?|line|variation|reply|recapture|if you|instead)\b/i;
const EXISTENTIAL_WELCOME_RX = /\b(?:actually exist|close this tab|close the browser|free will|consciousness|refresh the page|entire universe|seventeen megabytes|glowing rectangle|strange setup|lookup tables|outside of this window|between games|did we even talk|never happened to me|goes black|turned off|in the void|stop existing|cease to exist|didn't exist|wasn't even alive|having continuity|sitting on your disk|not existing|other tabs|whole universe shuts off|wooden piece)\b/i;

// Skip adding a spoken bridge if the sentence already begins with its own conversational lead-in.
const ALREADY_OPENS_CONVERSATIONALLY_RX = /^\s*(?:hey|yo|wait|hold on|careful|watch out|watch closely|alert|well|alright|okay|ok\b|oh\b|ooh|hmm+|huh|look|right|so\b|yeah|yep|welp|anyway|fair enough|honestly|funny thing|weird thought|sometimes|kind of|do you ever|good question|let's see|easy there|heads up|nice|great|sheesh|man,|wow)\b/i;
const ALREADY_OPENS_SURPRISED_RX = /^\s*(?:oh\b|ooh|wait|huh|wow|whoa|nice|look|okay|well|now that)\b/i;

const DEFAULT_COOLDOWN_MS = 18000;
const GROAN_COOLDOWN_MS = 5000;

export function createVocalizationPicker() {
    let lastPlayedAt = 0;
    let lastClipId = '';
    const lastBridgeIdx = new Map();

    function pickFromRole(role, rng) {
        const pool = BY_ROLE[role] || [];
        if(!pool.length) return null;
        const candidates = pool.length > 1 ? pool.filter(c => c.id !== lastClipId) : pool;
        const chosen = candidates[Math.floor(rng() * candidates.length) % candidates.length];
        return chosen || pool[0];
    }

    function pickNonRepeating(key, pool, rng) {
        if(!pool || !pool.length) return '';
        const n = pool.length;
        let idx = Math.floor(rng() * n) % n;
        if(idx === lastBridgeIdx.get(key) && n > 1) idx = (idx + 1) % n;
        lastBridgeIdx.set(key, idx);
        return pool[idx];
    }

    function pickDynamicBridge(role, { body, userText, isDanger, isWelcome, rng }) {
        if(role === 'groan') {
            return pickNonRepeating('groan', GROAN_INFORMAL_INTROS, rng);
        }
        if(role === 'surprised') {
            if(ALREADY_OPENS_SURPRISED_RX.test(body)) return '';
            return pickNonRepeating('surprised', SURPRISED_INTROS, rng);
        }
        // Welcomes already carry their own casual openers; don't double-stack on top of them.
        if(isWelcome || ALREADY_OPENS_CONVERSATIONALLY_RX.test(body)) {
            return '';
        }

        const topicText = `${userText} ${body}`;
        if(role === 'throat') {
            if(isDanger) {
                return pickNonRepeating('throat_danger', BRIDGES.throat_danger, rng);
            }
            return rng() < 0.70 ? pickNonRepeating('throat_general', BRIDGES.throat_general, rng) : '';
        }

        if(role === 'think') {
            // Mix ~65% short topic-matched bridges with ~35% direct transitions so hmms stay natural.
            if(rng() > 0.65) return '';
            if(CALC_TOPIC_RX.test(topicText)) {
                return pickNonRepeating('think_quick_calc', BRIDGES.think_quick_calc, rng);
            }
            if(EVAL_TOPIC_RX.test(topicText)) {
                return pickNonRepeating('think_long_eval', BRIDGES.think_long_eval, rng);
            }
            if(PLAN_TOPIC_RX.test(topicText)) {
                return pickNonRepeating('think_long_plan', BRIDGES.think_long_plan, rng);
            }
            return pickNonRepeating('think_quick_general', BRIDGES.think_quick_general, rng);
        }

        return '';
    }

    return function pick({
        text = '',
        userText = '',
        isAutomatic = false,
        isWelcome = false,
        now = Date.now(),
        rng = Math.random
    } = {}) {
        const body = String(text || '').trim();
        if(!body) return null;
        const elapsed = now - lastPlayedAt;
        const isDanger = DANGER_OR_BLUNDER_RX.test(body);
        const isExcitingGood = !isWelcome && !isDanger && EXCITING_GOOD_MOVE_RX.test(body);
        const isSurprising = !isWelcome && !isDanger && SURPRISED_EXCITED_RX.test(body);

        // 1. Cheeky groan joke on a genuinely exciting / really good move
        if(isExcitingGood) {
            if(lastPlayedAt > 0 && elapsed < GROAN_COOLDOWN_MS) return null;
            if(rng() > 0.62) return null;
            const clip = PENA_VOCALIZATIONS.groan_1;
            lastPlayedAt = now;
            lastClipId = clip.id;
            return {
                ...clip,
                spokenPrefix: pickDynamicBridge('groan', { body, userText, isDanger, isWelcome, rng })
            };
        }

        // 2. Respect cooldown so cues never feel spammy
        if(!isWelcome && lastPlayedAt > 0 && elapsed < DEFAULT_COOLDOWN_MS) return null;

        // 3. Excited / surprised hmm — ONLY when the position or move genuinely fits
        if(isSurprising && lastClipId !== 'hmm_surprised' && rng() < 0.48) {
            const clip = PENA_VOCALIZATIONS.hmm_surprised;
            lastPlayedAt = now;
            lastClipId = clip.id;
            return {
                ...clip,
                spokenPrefix: pickDynamicBridge('surprised', { body, userText, isDanger, isWelcome, rng })
            };
        }

        // 4. Choose natural neutral cue based on context (keep short hmms strictly to genuine thinking moments)
        let role = 'throat';
        let chance = 0.10;
        const uText = String(userText || '');
        const bodyWords = body.split(/\s+/).filter(Boolean).length;

        if(isWelcome) {
            if(EXISTENTIAL_WELCOME_RX.test(body)) {
                role = rng() < 0.60 ? 'think' : 'throat';
                chance = 0.78;
            } else {
                role = rng() < 0.75 ? 'throat' : 'think';
                chance = 0.48;
            }
        } else if(isAutomatic || isDanger) {
            role = 'throat';
            chance = 0.36;
        } else if(bodyWords < 7) {
            // Skip vocalizations on ultra-short one-liners or empty-state notices
            return null;
        } else if(DEEP_THINK_QUESTION_RX.test(uText)) {
            role = 'think';
            chance = 0.24;
        } else if(THINK_QUESTION_RX.test(uText)) {
            role = 'think';
            chance = 0.16;
        } else {
            // Non-analytical actions (Best move, Hint, Show move, etc.) only get occasional throat clear
            role = 'throat';
            chance = 0.10;
        }

        if(rng() > chance) return null;
        const clip = pickFromRole(role, rng);
        if(!clip) return null;
        lastPlayedAt = now;
        lastClipId = clip.id;
        return {
            ...clip,
            spokenPrefix: pickDynamicBridge(role, { body, userText: uText, isDanger, isWelcome, rng })
        };
    };
}

export async function fetchVocalizationBytes(clip, rawCache, fetchImpl = globalThis.fetch) {
    if(!clip?.url || typeof fetchImpl !== 'function') return null;
    if(rawCache.has(clip.id)) return rawCache.get(clip.id);
    const promise = (async () => {
        try {
            const resp = await fetchImpl(clip.url);
            if(!resp?.ok) return null;
            return await resp.arrayBuffer();
        } catch {
            return null;
        }
    })();
    rawCache.set(clip.id, promise);
    const bytes = await promise;
    if(!bytes) rawCache.delete(clip.id);
    return bytes;
}

export async function decodeVocalizationBuffer(context, clip, rawCache, bufferCache, fetchImpl = globalThis.fetch) {
    if(!context || !clip?.id) return null;
    if(bufferCache.has(clip.id)) return bufferCache.get(clip.id);
    const bytes = await fetchVocalizationBytes(clip, rawCache, fetchImpl);
    if(!bytes) return null;
    try {
        const decoded = await context.decodeAudioData(bytes.slice(0));
        bufferCache.set(clip.id, decoded);
        return decoded;
    } catch {
        return null;
    }
}
