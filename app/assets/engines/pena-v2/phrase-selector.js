// Anti-repetition phrase and paragraph selector for Pena's pre-computed knowledge pack.
// Keeps selections varied across a coaching session while remaining deterministic under a position+turn seed.

export class PhraseSelector {
    constructor({ windowSize = 40 } = {}) {
        this.windowSize = windowSize;
        this.skeletonWindowSize = 16;
        this.closeWindowSize = 24;
        this.recentTemplateIds = [];
        this.recentLeadPrefixes = [];
        this.recentSkeletonIds = [];
        this.recentCloseSuffixes = [];
        this.recentTailKeys = [];
        this.turnCounter = 0;
    }

    reset() {
        this.recentTemplateIds = [];
        this.recentLeadPrefixes = [];
        this.recentSkeletonIds = [];
        this.recentCloseSuffixes = [];
        this.recentTailKeys = [];
        this.turnCounter = 0;
    }

    shouldUseTail(tailText) {
        if (!tailText) return false;
        const key = String(tailText).toLowerCase().trim().slice(0, 48);
        if (this.recentTailKeys.includes(key)) return false;
        this.recentTailKeys.push(key);
        if (this.recentTailKeys.length > 10) this.recentTailKeys.shift();
        return true;
    }

    _hashSeed(str) {
        let h = 2166136261 >>> 0;
        const s = String(str || '');
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
        }
        return h >>> 0;
    }

    _extractCloseSuffix(text) {
        const cleaned = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
        if (!cleaned) return '';
        return cleaned.split(/\s+/).slice(-4).join(' ');
    }

    /**
     * Picks the highest-freshness variant from `variants` (array of strings or `{ id, skeleton, text }`)
     * avoiding any recently used template ID, rhetorical skeleton, opening 3-word prefix, or closing 4-word cadence!
     * When `slots` is provided, templates are preview-filled before extracting lead/close words so `{san}` / `{oppSide}`
     * openers are scored on their realized words.
     */
    pick(bankKey, variants, { seedKey = '', advanceTurn = true, slots = null } = {}) {
        if (!Array.isArray(variants) || variants.length === 0) return '';
        const previewText = (tmpl) => {
            if (!slots || typeof tmpl !== 'string' || !tmpl.includes('{')) return String(tmpl || '');
            return tmpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (slots[k] !== undefined && slots[k] !== null ? String(slots[k]) : ''));
        };
        const recordChosen = (chosenId, chosenSkeleton, chosenRawText) => {
            if (!advanceTurn) return;
            const realized = previewText(chosenRawText);
            const chosenLead = realized.split(/\s+/).slice(0, 4).join(' ').toLowerCase();
            const chosenClose = this._extractCloseSuffix(realized);
            this.turnCounter++;
            this.recentTemplateIds.push(chosenId);
            if (this.recentTemplateIds.length > this.windowSize) this.recentTemplateIds.shift();
            if (chosenLead) {
                this.recentLeadPrefixes.push(chosenLead);
                if (this.recentLeadPrefixes.length > this.windowSize) this.recentLeadPrefixes.shift();
            }
            if (chosenSkeleton) {
                this.recentSkeletonIds.push(chosenSkeleton);
                if (this.recentSkeletonIds.length > this.skeletonWindowSize) this.recentSkeletonIds.shift();
            }
            if (chosenClose) {
                this.recentCloseSuffixes.push(chosenClose);
                if (this.recentCloseSuffixes.length > this.closeWindowSize) this.recentCloseSuffixes.shift();
            }
        };
        if (variants.length === 1) {
            const raw0 = variants[0];
            const v = typeof raw0 === 'string' ? raw0 : raw0.text;
            const id0 = typeof raw0 === 'string' ? `${bankKey}#0` : (raw0.id || `${bankKey}#0`);
            const sk0 = typeof raw0 === 'object' && raw0?.skeleton ? String(raw0.skeleton) : '';
            recordChosen(id0, sk0, v || '');
            return v || '';
        }

        const baseHash = this._hashSeed(`${bankKey}:${seedKey}:${this.turnCounter}`);
        let bestIdx = baseHash % variants.length;
        let bestScore = -1e9;

        for (let offset = 0; offset < variants.length; offset++) {
            const idx = (baseHash + offset * 7) % variants.length;
            const raw = variants[idx];
            const text = typeof raw === 'string' ? raw : raw.text;
            const id = typeof raw === 'string' ? `${bankKey}#${idx}` : (raw.id || `${bankKey}#${idx}`);
            const skeleton = typeof raw === 'object' && raw?.skeleton ? String(raw.skeleton) : '';
            const realized = previewText(text);
            const lead = realized.split(/\s+/).slice(0, 4).join(' ').toLowerCase();
            const close = this._extractCloseSuffix(realized);

            let score = 0;
            const recIdPos = this.recentTemplateIds.lastIndexOf(id);
            if (recIdPos >= 0) {
                const age = this.recentTemplateIds.length - recIdPos;
                score -= (42 - age) * 12;
            }
            if (skeleton) {
                const recSkelPos = this.recentSkeletonIds.lastIndexOf(skeleton);
                if (recSkelPos >= 0) {
                    const age = this.recentSkeletonIds.length - recSkelPos;
                    score -= (20 - age) * 8;
                }
            }
            if (lead) {
                const recLeadPos = this.recentLeadPrefixes.lastIndexOf(lead);
                if (recLeadPos >= 0) {
                    const age = this.recentLeadPrefixes.length - recLeadPos;
                    score -= (30 - age) * 5;
                }
            }
            if (close) {
                const recClosePos = this.recentCloseSuffixes.lastIndexOf(close);
                if (recClosePos >= 0) {
                    const age = this.recentCloseSuffixes.length - recClosePos;
                    score -= (26 - age) * 5;
                }
            }
            // Small deterministic jitter from hash
            score += ((baseHash >>> (offset % 16)) & 7) * 0.1;

            if (score > bestScore) {
                bestScore = score;
                bestIdx = idx;
            }
        }

        const chosen = variants[bestIdx];
        const chosenText = typeof chosen === 'string' ? chosen : chosen.text;
        const chosenId = typeof chosen === 'string' ? `${bankKey}#${bestIdx}` : (chosen.id || `${bankKey}#${bestIdx}`);
        const chosenSkeleton = typeof chosen === 'object' && chosen?.skeleton ? String(chosen.skeleton) : '';
        recordChosen(chosenId, chosenSkeleton, chosenText);
        return chosenText;
    }
}

/**
 * Flattens inner parentheticals so wrapping `(${vp})` never emits double parens like `((...))`.
 */
export function flattenNestedParens(str) {
    const s = String(str || '').trim();
    if (!s.includes('(')) return s;
    return s
        .replace(/\s*\(([^()]*)\)/g, (_, inner) => {
            const cleaned = inner.trim();
            return cleaned ? `, ${cleaned}` : '';
        })
        .replace(/,\s*,+/g, ',')
        .replace(/\s+,/g, ',')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

/**
 * Safe typed slot filler (`{san}`, `{piece}`, `{from}`, `{to}`, etc.) with automatic punctuation & article cleanup.
 */
export function fillPhraseSlots(template, slots = {}) {
    if (!template || typeof template !== 'string') return '';
    let out = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => {
        const val = slots[key];
        return val === undefined || val === null ? '' : String(val);
    });
    // Fix indefinite articles ("a open" -> "an open", "a isolated" -> "an isolated", "a e-file" -> "an e-file")
    // while keeping "a one-move", "a once", "a unique", "a useful", etc.
    out = out
        .replace(/\b([Aa])\s+(?!(?:one|once|uni|use|eu)\b)([aeiouAEIOU]|e-file|f-file|a-file|h-file|8th|11|18)/g, (_, a, nxt) => `${a === 'A' ? 'An' : 'an'} ${nxt}`)
        .replace(/[\u2014\u2013]/g, ', ')
        .replace(/\u00b7/g, '/')
        .replace(/,{2,}/g, ',')
        .replace(/\b(?:about|roughly)\s+(?:about|roughly)\b/gi, 'about')
        .replace(/\s+,/g, ',')
        .replace(/,\s*\./g, '.')
        .replace(/(?:\.\s*)+\./g, '.')
        .replace(/([!?])\s*\./g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
    if (out && !/[.!?]$/.test(out)) out += '.';
    return out;
}
