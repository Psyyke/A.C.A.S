// Live streaming loop guard, board-inventory dump detector, and 3-tier recovery ladder for Pena AI.

export const DEFAULT_CHAT_PENALTIES = Object.freeze({
    repeat_penalty: 1.12,
    frequency_penalty: 0.2,
    presence_penalty: 0.15
});

export const RETRY_CHAT_PENALTIES = Object.freeze({
    repeat_penalty: 1.18,
    frequency_penalty: 0.35,
    presence_penalty: 0.25
});

export const DIRECT_ANSWER_RETRY_INSTRUCTION =
    'Answer directly in 1 or 2 calm, plain spoken English sentences with NO thinking tags, NO piece-by-piece board inventory, and NO repeated sentence templates.';

const PIECE_WORDS = 'pawns?|knights?|bishops?|rooks?|queens?|kings?|pieces?';
const OWNER_WORDS = "(?:the|your|their|white(?:'s)?|black(?:'s)?|opponent(?:'s)?|my|his|her)";
const ADJ_WORDS = '(?:(?:light-squared|dark-squared|extra|passed|isolated|backward|doubled|hanging|loose|undefended|unprotected|pinned|active|passive)\\s+)*';

const PLACEMENT_CLAUSE = new RegExp(
    `(?:and\\s+)?${OWNER_WORDS}\\s+${ADJ_WORDS}(?:pawn|knight|bishop|rook|queen|king)\\s+(?:(?:is|sits?|stands?)\\s+)?(?:on|at)\\s+[a-h][1-8]`,
    'i'
);

const INVENTORY_PLACEMENT_RX = new RegExp(
    `^${PLACEMENT_CLAUSE.source}(?:\\s*,?\\s*(?:and\\s+)?${PLACEMENT_CLAUSE.source})*$`,
    'i'
);

const INVENTORY_DEFENSE_RX = new RegExp(
    `^(?:and\\s+)?${OWNER_WORDS}\\s+${ADJ_WORDS}(?:pawn|knight|bishop|rook|queen|king)\\s+(?:on\\s+[a-h][1-8]\\s+)?`
    + `(?:is\\s+(?:(?:not|also|still|currently|only)\\s+)?(?:defended|guarded|protected|attacked|undefended|unprotected|hanging|backward|isolated|doubled|passed|pinned|loose|safe)`
    + `(?:\\s+by\\s+(?:nobody|nothing|no\\s+one|(?:${OWNER_WORDS}\\s+)?(?:pawn|knight|bishop|rook|queen|king)(?:\\s+on\\s+[a-h][1-8])?|[a-h][1-8](?:\\s+and\\s+[a-h][1-8])?))?`
    + `|(?:attacks?|guards?|defends?|protects?|controls?)\\s+(?:nobody|nothing|no\\s+enemy\\s+piece|(?:${OWNER_WORDS}\\s+)?(?:pawn|knight|bishop|rook|queen|king)\\s+on\\s+[a-h][1-8]|[a-h][1-8]))$`,
    'i'
);

const RAW_TABLE_LINE_RX = /^(?:white|black)\s+(?:pawn|knight|bishop|rook|queen|king)\s+[a-h][1-8]:/i;

function splitWithOffsets(text, separatorRx) {
    const out = [];
    let start = 0;
    for(const match of text.matchAll(separatorRx)) {
        const end = match.index;
        const segment = text.slice(start, end).trim();
        if(segment) out.push({ text: segment, index: start, end });
        start = match.index + match[0].length;
    }
    const tail = text.slice(start).trim();
    if(tail) out.push({ text: tail, index: start, end: text.length });
    return out;
}

function normalizeTemplate(segment) {
    return segment
        .toLowerCase()
        .replace(/\b[a-h][1-8]\b/g, '<sq>')
        .replace(new RegExp(`\\b(?:${PIECE_WORDS})\\b`, 'g'), '<pc>')
        .replace(/\b(?:white'?s?|black'?s?|opponent'?s?|your|their|the|my|his|her)\b/g, '<side>')
        .replace(/\b\d+\b/g, '<num>')
        .replace(/[^a-z0-9<>' ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isInventorySentence(segment) {
    const cleaned = segment.replace(/[.!?;,]+$/g, '').replace(/\s+/g, ' ').trim();
    if(!cleaned) return false;
    return INVENTORY_PLACEMENT_RX.test(cleaned)
        || INVENTORY_DEFENSE_RX.test(cleaned)
        || RAW_TABLE_LINE_RX.test(cleaned);
}

/**
 * Detects structural template loops, exact/near-exact n-gram repetition loops,
 * and board-inventory narration dumps (safe to run live on streaming output).
 */
export function detectRepetitionOrDump(text = '') {
    const source = String(text || '');
    if(source.trim().length < 36) {
        return { detected: false, reason: '', match: '', cleanPrefix: source.trim() };
    }

    const sentences = splitWithOffsets(source, /(?:[.!?]+(?:\s+|$)|\r?\n+)/g);

    // 1. Structural template loops across sentences (or comma/semicolon clauses).
    const templateCounts = new Map();
    const templateFirstAt = new Map();
    for(const sent of sentences) {
        const tpl = normalizeTemplate(sent.text);
        const tokens = tpl.split(' ').filter(Boolean);
        if(tokens.length < 4) continue;
        const count = (templateCounts.get(tpl) || 0) + 1;
        templateCounts.set(tpl, count);
        if(!templateFirstAt.has(tpl)) templateFirstAt.set(tpl, sent.index);
        if(count >= 3) {
            return {
                detected: true,
                reason: 'template_loop',
                match: tpl,
                cleanPrefix: source.slice(0, templateFirstAt.get(tpl)).trim()
            };
        }
    }

    // Also catch comma/semicolon-chained template loops within one run-on sentence.
    const clauses = splitWithOffsets(source, /(?:[.!?;,]+(?:\s+|$)|\r?\n+)/g);
    const clauseCounts = new Map();
    const clauseFirstAt = new Map();
    for(const clause of clauses) {
        const tpl = normalizeTemplate(clause.text);
        const tokens = tpl.split(' ').filter(Boolean);
        if(tokens.length < 4) continue;
        const count = (clauseCounts.get(tpl) || 0) + 1;
        clauseCounts.set(tpl, count);
        if(!clauseFirstAt.has(tpl)) clauseFirstAt.set(tpl, clause.index);
        if(count >= 3) {
            return {
                detected: true,
                reason: 'template_loop',
                match: tpl,
                cleanPrefix: source.slice(0, clauseFirstAt.get(tpl)).trim()
            };
        }
    }

    // 2. Board-inventory dump (>= 3 consecutive pure piece-location / defense-table sentences, or >= 4 total).
    let consecutive = 0;
    let totalInventory = 0;
    let runStart = -1;
    let firstInventoryAt = -1;
    for(const sent of sentences) {
        if(isInventorySentence(sent.text)) {
            if(consecutive === 0) runStart = sent.index;
            if(firstInventoryAt < 0) firstInventoryAt = sent.index;
            consecutive++;
            totalInventory++;
            if(consecutive >= 3 || totalInventory >= 4) {
                const cutAt = consecutive >= 3 ? runStart : firstInventoryAt;
                return {
                    detected: true,
                    reason: 'board_inventory_dump',
                    match: sent.text,
                    cleanPrefix: source.slice(0, Math.max(0, cutAt)).trim()
                };
            }
        } else {
            consecutive = 0;
            runStart = -1;
        }
    }

    // 3. Exact or normalized 5+ word n-gram repetition loops (>= 3 occurrences).
    const wordMatches = [...source.toLowerCase().matchAll(/[a-z0-9']+/g)];
    if(wordMatches.length >= 15) {
        const words = wordMatches.map(m => m[0]);
        const exactCounts = new Map();
        const exactFirst = new Map();
        for(let i = 0; i <= words.length - 5; i++) {
            const gram = words.slice(i, i + 5).join(' ');
            const prev = exactCounts.get(gram) || { count: 0, lastEnd: -1 };
            if(i >= prev.lastEnd) {
                const nextCount = prev.count + 1;
                exactCounts.set(gram, { count: nextCount, lastEnd: i + 5 });
                if(!exactFirst.has(gram)) exactFirst.set(gram, wordMatches[i].index);
                if(nextCount >= 3) {
                    return {
                        detected: true,
                        reason: 'ngram_loop',
                        match: gram,
                        cleanPrefix: source.slice(0, exactFirst.get(gram)).trim()
                    };
                }
            }
        }

        // Unpunctuated structural n-gram loops (normalized squares & pieces repeating >= 4 times).
        const normWords = words.map(w => /^[a-h][1-8]$/.test(w) ? '<sq>'
            : /^(?:pawns?|knights?|bishops?|rooks?|queens?|kings?|pieces?)$/.test(w) ? '<pc>' : w);
        const normCounts = new Map();
        const normFirst = new Map();
        for(let i = 0; i <= normWords.length - 5; i++) {
            const gram = normWords.slice(i, i + 5).join(' ');
            const prev = normCounts.get(gram) || { count: 0, lastEnd: -1 };
            if(i >= prev.lastEnd) {
                const nextCount = prev.count + 1;
                normCounts.set(gram, { count: nextCount, lastEnd: i + 5 });
                if(!normFirst.has(gram)) normFirst.set(gram, wordMatches[i].index);
                if(nextCount >= 4) {
                    return {
                        detected: true,
                        reason: 'template_loop',
                        match: gram,
                        cleanPrefix: source.slice(0, normFirst.get(gram)).trim()
                    };
                }
            }
        }
    }

    return { detected: false, reason: '', match: '', cleanPrefix: source.trim() };
}

/**
 * Checks whether a generation result needs recovery (empty answer, stuck thinking, or repetition/dump loop).
 */
export function needsRecovery(result) {
    if(!result || result.cancelled) return false;
    if(result.emptyThinking || result.loopDetected) return true;
    const text = String(result.answer || '').trim();
    if(!text) return true;
    return detectRepetitionOrDump(text).detected;
}

/**
 * Computes Tier 2 retry temperature: preserves 0 -> 0.4 and bumps warmer defaults distinctly.
 */
export function retryTemperature(baseTemperature = 0) {
    const temp = Number.isFinite(baseTemperature) ? baseTemperature : 0;
    if(temp <= 0) return 0.4;
    return Math.min(0.75, Math.max(0.45, Number((temp + 0.2).toFixed(2))));
}

/**
 * 3-Tier Automatic Recovery Ladder:
 *   Tier 1: Primary generation (`tier1`)
 *   Tier 2: Genuinely different retry (`tier2`: warmer temp, thinking off + explicit non-thinking instruction,
 *           higher anti-repetition penalties, bypassing stuck factGenerate/liveGenerate paths)
 *   Tier 3: Board-question Zero-LLM Coaching Director fallback (`tier3Board`) OR minimal-prompt plain retry (`tier3Plain`).
 */
export async function runRecoveryLadder({
    isBoard = false,
    tier1,
    tier2,
    tier3Board = null,
    tier3Plain = null
}) {
    const first = await tier1();
    if(first?.cancelled || !needsRecovery(first)) {
        return { ...first, recoveryTier: 1 };
    }

    const second = await tier2(first);
    const tokensAfterSecond = (first?.tokens || 0) + (second?.tokens || 0);
    if(second?.cancelled) {
        return { ...second, tokens: tokensAfterSecond, recoveryTier: 2 };
    }
    if(second?.overflow) {
        return { ...second, tokens: tokensAfterSecond, recoveryTier: 2 };
    }
    if(!needsRecovery(second)) {
        return { ...second, tokens: tokensAfterSecond, recoveryTier: 2 };
    }

    if(isBoard && typeof tier3Board === 'function') {
        const fallback = await tier3Board(second, first);
        if(fallback && String(fallback.answer || '').trim()) {
            return {
                ...fallback,
                tokens: tokensAfterSecond + (fallback.tokens || 0),
                recoveryTier: 3,
                recoveredByDirector: true
            };
        }
    }

    // For plain/no-board chat, retry cleanly once more with minimal prompt unless both attempts were pure chat-markup aborts.
    if(!isBoard && typeof tier3Plain === 'function' && !(first?.markupAbort && second?.markupAbort)) {
        const third = await tier3Plain(second, first);
        const totalTokens = tokensAfterSecond + (third?.tokens || 0);
        if(third?.cancelled) return { ...third, tokens: totalTokens, recoveryTier: 3 };
        if(!needsRecovery(third)) return { ...third, tokens: totalTokens, recoveryTier: 3 };
    }

    throw new Error('Pena got stuck thinking and never reached an answer. Try asking again, or lower the thinking effort.');
}
