// Self-contained post-game debrief realization extracted from coaching-brief.js
// so live /app/ and /coach/ runtimes never parse the 724 KB legacy v1 brief monolith.

const PATTERN_KEY_TO_DEBRIEF_HABIT = Object.freeze({
    'loose-pieces': 'run a quick landing-square safety check before releasing a move',
    'missed-checks': 'scan your forcing checks first before settling on a quiet move',
    'early-queen': 'bring your knights and bishops out before sending the queen in early',
    'king-shield-weakening': 'keep the pawn shield in front of your king intact unless a concrete tactic demands pushing it',
    'ignored-opponent-threat': 'ask what their last move threatens before playing your own idea',
    'premature-flank-push': 'develop your minor pieces toward the center before pushing edge pawns',
    'bad-trade': 'pause before trading pieces to check who benefits after the swap',
    'passive-king-endgame': 'activate your king toward the center right away once queens come off',
    'repeated-opening-piece': 'bring a fresh piece into the game instead of moving the same piece twice early'
});

function wordCount(text = '') {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function estimateTokens(text = '') {
    const clean = String(text || '').trim();
    if (!clean) return 0;
    const words = wordCount(clean);
    return Math.max(Math.ceil(clean.length / 4), Math.ceil(words * 1.3));
}

function normalizeEloBand(raw = '') {
    const s = String(raw || '').trim().toUpperCase();
    if (s === 'CLUB' || s === '0-600' || s === '600-1000') return '600-1000';
    if (s === 'ADVANCED' || s === '1600-2000' || s === '1800+' || s === '2000+') return '1600-2000';
    if (s === '1300-1600') return '1300-1600';
    return '1000-1300';
}

function lowercaseLead(str = '') {
    const s = String(str || '').trim();
    if (!s) return '';
    if (/^(?:White|Black|I\b|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8])/.test(s)) return s;
    return s[0].toLowerCase() + s.slice(1);
}

export function stripEngineJargon(text = '') {
    return String(text || '')
        .replace(/\s*\([^)]*[+-]?\d+\s*cp[^)]*\)/gi, '')
        .replace(/\s*\([^)]*\bcp\b[^)]*\)/gi, '')
        .replace(/\s*[+-]?\d+\s*cp\b/gi, '')
        .replace(/\bΔcp\s*=\s*[+-]?\d+/gi, '')
        .replace(/\bhas\s+\d+\s+(?:safe\s+|legal\s+)?moves?\b/gi, 'has active options')
        .replace(/\bwith\s+\d+\s+(?:safe\s+|legal\s+)?moves?\b/gi, 'with active options')
        .replace(/\b\d+\s+legal\s+moves?\b/gi, 'active options')
        .replace(/\s*\(\s*\d+\.(?:\.\.)?\s*[^)]{8,}\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([.,!?;:])/g, '$1')
        .trim();
}

function humanizePlyRefs(text = '') {
    return String(text || '')
        .replace(/\(\s*ply\s*(\d+)\s*\)/gi, (_, n) => `(around move ${Math.max(1, Math.ceil(Number(n) / 2))})`)
        .replace(/\b(?:at|on)\s+ply\s*(\d+)\b/gi, (_, n) => `around move ${Math.max(1, Math.ceil(Number(n) / 2))}`)
        .replace(/\bply\s*(\d+)\b/gi, (_, n) => `around move ${Math.max(1, Math.ceil(Number(n) / 2))}`);
}

function cleanHumanSpeech(text = '') {
    let out = stripEngineJargon(text)
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/\*\*/g, '')
        .replace(/\bthreatens\s+(?:White|Black)\s+(?:replies|plays)\s+/gi, 'threatens ')
        .replace(/^Habit:\s*(?:then\s+)?/i, '')
        .replace(/\bthe\s+([a-h][1-8])\s+(queen|rook|bishop|knight|pawn|king)\s+is\s+NOT\s+(pinned|attacked|defended|trapped|hanging)\b/gi,
            (_, sq, pc, st) => `the ${pc.toLowerCase()} on ${sq.toLowerCase()} isn't ${st.toLowerCase()}`)
        .replace(/\b(is|are|was|were)\s+NOT\s+(pinned|attacked|defended|trapped|hanging|legal|safe|free)\b/g,
            (_, v, st) => `${v === 'is' ? "isn't" : v === 'are' ? "aren't" : v === 'was' ? "wasn't" : "weren't"} ${st.toLowerCase()}`)
        .replace(/\bkeeping\s+spot\b/gi, 'keeping a sharp eye')
        .replace(/\b(would|could|can|will|may|might|should|to)\s+(trades|captures|exchanges|grabs|wins)\b/gi, (_, modal, verb) => {
            const baseMap = { trades: 'trade', captures: 'capture', exchanges: 'exchange', grabs: 'grab', wins: 'win' };
            return `${modal} ${baseMap[verb.toLowerCase()] || verb}`;
        })
        .replace(/\s*[\u2014\u2013]\s*/g, ', ')
        .replace(/\u00b7/g, ',')
        .replace(/(\b(?:Skip|Avoid|Play|Try|Push)\s+(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]?)\s+-\s+)(Keep|Play|Hold|Use|Build|Take|Stay|Save|Bring|Move|Focus|Leave|Push|Trade|Castle|Defend|Attack|Don't)\b/g,
            (_, pre, word) => `${pre}${word[0].toLowerCase()}${word.slice(1)}`)
        .replace(/(^|\s)\.{2,3}(?=(?:O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]))/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (out && /^[a-z]/.test(out) && !/^[a-h][1-8]\b/.test(out) && !/^[a-h]x[a-h][1-8]\b/.test(out)) {
        out = out[0].toUpperCase() + out.slice(1);
    }

    let seenQ = false;
    out = out.replace(/\?/g, () => {
        if (!seenQ) {
            seenQ = true;
            return '?';
        }
        return '.';
    });

    return out.replace(/\.\.+/g, '.').replace(/\s+([.,!?])/g, '$1').trim();
}

function extractTopPatternHabit(patterns) {
    if (!patterns) return '';
    if (typeof patterns === 'string') return stripEngineJargon(patterns.trim());
    if (typeof patterns.summary === 'function') {
        try {
            const s = patterns.summary();
            if (typeof s === 'string' && s.trim()) return stripEngineJargon(s.trim());
            if (s && typeof s === 'object') {
                const text = s.topHabit || s.summary || s.comment || s.label || '';
                if (text) return stripEngineJargon(String(text).trim());
            }
        } catch {}
    }
    if (typeof patterns === 'object') {
        const direct = patterns.topHabit || patterns.comment || (typeof patterns.summary === 'string' ? patterns.summary : '') || patterns.label || '';
        if (direct) return stripEngineJargon(String(direct).trim());
        const counts = patterns.data?.counts || patterns.counts;
        if (counts && typeof counts === 'object') {
            let bestKey = null;
            let bestScore = 0;
            for (const [key, entry] of Object.entries(counts)) {
                const count = Number(entry?.count) || 0;
                const games = Number(entry?.games) || 0;
                if (count < 2 && games < 2) continue;
                const score = games * 10 + count;
                if (score > bestScore) {
                    bestScore = score;
                    bestKey = key;
                }
            }
            if (bestKey && PATTERN_KEY_TO_DEBRIEF_HABIT[bestKey]) {
                return PATTERN_KEY_TO_DEBRIEF_HABIT[bestKey];
            }
        }
    }
    return '';
}

function formatResultLead(result, playerColor = 'w') {
    const me = playerColor === 'b' ? 'b' : 'w';
    if (!result || !result.over) {
        return 'Here is your game recap so far.';
    }
    if (result.reason === 'checkmate') {
        return result.winner === me
            ? 'Nice win by checkmate!'
            : 'Tough finish by checkmate, with clear lessons to take from this one.';
    }
    if (result.reason === 'stalemate') {
        return 'That one ended in a stalemate, a classic lesson in double-checking the final squeeze.';
    }
    return `Well fought to a draw${result.reason && result.reason !== 'draw' ? ` (${result.reason})` : ''}.`;
}

/**
 * Deterministic, warm 3-part post-game coaching summary (Game Story, Key Turning Point, 1 Takeaway Habit).
 */
export function realizeDebrief(debrief = null, patterns = null, {
    result = null,
    playerColor = 'w',
    question = ''
} = {}) {
    if (!debrief || debrief.tooEarly || debrief.plyCount === 0) {
        return debrief?.summary || 'No moves have been played yet. Play a few moves first, then click "Review game" to walk through the key moments.';
    }
    const lead = formatResultLead(result, playerColor);
    const turningPoints = Array.isArray(debrief?.turningPoints) ? debrief.turningPoints : [];
    const rootCauseSummary = debrief?.rootCause?.summary ? humanizePlyRefs(stripEngineJargon(String(debrief.rootCause.summary).trim())) : '';
    const takeawayHabit = debrief?.takeawayHabit ? humanizePlyRefs(stripEngineJargon(String(debrief.takeawayHabit).trim())) : '';
    const patternHabit = extractTopPatternHabit(patterns);
    const hasZeroPlayerBlunders = Boolean(
        debrief && (
            'biggestMistake' in debrief
                ? debrief.biggestMistake === null
                : (turningPoints.length > 0 && turningPoints.every(tp => tp?.kind === 'player_breakthrough'))
        )
    );

    let storyPart = '';
    if (hasZeroPlayerBlunders) {
        const keyMomentLine = turningPoints.length > 0
            ? humanizePlyRefs(stripEngineJargon(String(turningPoints[0].summary || '').trim()))
            : '';
        storyPart = keyMomentLine
            ? `Clean, disciplined game with no major blunders! ${keyMomentLine}`
            : 'Clean, disciplined game with no major blunders!';
    } else if (turningPoints.length > 0) {
        const primaryTp = humanizePlyRefs(stripEngineJargon(String(turningPoints[0].summary || '').trim()));
        const secondaryTp = turningPoints[1]?.summary ? humanizePlyRefs(stripEngineJargon(String(turningPoints[1].summary).trim())) : '';
        const combinedTp = secondaryTp ? `${primaryTp} ${secondaryTp}` : primaryTp;
        storyPart = /\bturning\s+point\b/i.test(combinedTp)
            ? combinedTp
            : `The biggest turning point came here: ${lowercaseLead(combinedTp)}`;
    } else if (debrief?.summary && !rootCauseSummary) {
        const cleanedSummary = humanizePlyRefs(stripEngineJargon(String(debrief.summary).replace(/\s*Next game habit:.*$/i, '').trim()));
        storyPart = /\b(?:turning\s+point|blunder|mistake)\b/i.test(cleanedSummary)
            ? cleanedSummary
            : `No single blunder swung this game, ${lowercaseLead(cleanedSummary)}`;
    } else {
        storyPart = 'No single blunder swung this game, because both sides kept their pieces coordinated cleanly.';
    }

    const tpContextPart = debrief?.turningPointContext
        ? humanizePlyRefs(stripEngineJargon(String(debrief.turningPointContext).trim()))
        : '';
    const rootPart = rootCauseSummary && !storyPart.toLowerCase().includes(rootCauseSummary.toLowerCase().slice(0, 24))
        ? rootCauseSummary
        : '';
    const detailPart = [
        tpContextPart && !storyPart.toLowerCase().includes(tpContextPart.toLowerCase().slice(0, 24)) ? tpContextPart : '',
        rootPart
    ].filter(Boolean).join(' ');

    const habitBase = takeawayHabit || 'After each opponent move, check their immediate threat first, then improve your worst-placed piece.';
    const hasCauseCue = /\b(?:because|since|left|allowed|opened|exposed|weakened|removed|created|led\s+to|reason|why|so\s+that|once|after)\b|,\s+so\s+/i.test(`${storyPart} ${detailPart} ${habitBase}`);
    const habitTail = hasCauseCue ? '' : ', helping you spot forcing replies before committing.';
    let habitPart = `For your next game, practice one concrete habit: ${lowercaseLead(habitBase).replace(/\.$/, '')}${habitTail ? habitTail : '.'}`;
    if (patternHabit && !habitPart.toLowerCase().includes(patternHabit.toLowerCase().slice(0, 20))) {
        const cleanPattern = patternHabit.replace(/\.$/, '');
        if (!/^for your next game/i.test(cleanPattern) && wordCount(habitPart) < 30) {
            habitPart = `${habitPart.replace(/\.$/, '')}, tying right into your recurring focus to ${lowercaseLead(cleanPattern)}.`;
        }
    }

    const parts = [lead, storyPart, detailPart, habitPart].filter(Boolean);
    return cleanHumanSpeech(humanizePlyRefs(parts.join(' ')));
}

/**
 * Builds a structured debrief payload for post-game coaching & Game Review.
 */
export function buildDebriefBrief({
    debrief = null,
    patterns = null,
    playerColor = 'w',
    studentEloBand = '600-1000',
    result = null,
    question = '',
    isAutomatic = false
} = {}) {
    const me = playerColor === 'b' ? 'b' : 'w';
    const eloBand = normalizeEloBand(studentEloBand);
    const turningPoints = Array.isArray(debrief?.turningPoints) ? debrief.turningPoints : [];
    const rootCauseSummary = debrief?.rootCause?.summary ? humanizePlyRefs(stripEngineJargon(String(debrief.rootCause.summary).trim())) : '';
    const takeawayHabit = debrief?.takeawayHabit
        ? humanizePlyRefs(stripEngineJargon(String(debrief.takeawayHabit).trim()))
        : 'After each opponent move, check their immediate threat first, then improve your worst-placed piece.';
    const patternHabit = extractTopPatternHabit(patterns);
    const hasZeroPlayerBlunders = Boolean(
        debrief && (
            'biggestMistake' in debrief
                ? debrief.biggestMistake === null
                : (turningPoints.length > 0 && turningPoints.every(tp => tp?.kind === 'player_breakthrough'))
        )
    );

    const storyFact = hasZeroPlayerBlunders
        ? (() => {
            const keyMomentLine = turningPoints.length > 0
                ? humanizePlyRefs(stripEngineJargon(String(turningPoints[0].summary || '').trim()))
                : '';
            return keyMomentLine
                ? `Clean, disciplined game with no major blunders! ${keyMomentLine}`
                : 'Clean, disciplined game with no major blunders!';
        })()
        : (turningPoints.length
            ? `Key turning point(s): ${turningPoints.map(tp => humanizePlyRefs(stripEngineJargon(tp.summary || ''))).filter(Boolean).join(' ')}`
            : 'Game story: The match stayed fairly balanced without one huge evaluation cliff.');

    const tpContext = debrief?.turningPointContext ? humanizePlyRefs(stripEngineJargon(String(debrief.turningPointContext).trim())) : '';
    const causalFacts = [storyFact];
    if (tpContext && !storyFact.toLowerCase().includes(tpContext.toLowerCase().slice(0, 24))) {
        causalFacts.push(tpContext);
    }
    if (rootCauseSummary) {
        causalFacts.push(`Root cause: ${rootCauseSummary}`);
    }
    causalFacts.push(`Next-game habit: ${takeawayHabit}`);
    if (patternHabit && !takeawayHabit.toLowerCase().includes(patternHabit.toLowerCase().slice(0, 20))) {
        causalFacts.push(`Recurring cross-game pattern: ${patternHabit}`);
    }

    const resultLine = result?.over
        ? (result.reason === 'checkmate'
            ? (result.winner === me ? 'Player won by checkmate.' : 'Player lost by checkmate.')
            : `Game ended in ${result.reason || 'a draw'}.`)
        : '';

    const forbiddenClaims = [
        'NEVER invent moves, blunders, or turning points not listed in CAUSAL_TRUTH.',
        'NEVER recite raw centipawns (cp), lecture harshly, or ask generic therapist questions.'
    ];
    const tpRawSan = String(debrief?.turningPoint?.rawSan || '');
    const tpDestSq = (tpRawSan.match(/x([a-h][1-8])/i)?.[1] || '').toLowerCase();
    if (/^[abgh]x|x[abgh]/i.test(tpRawSan) && !(tpDestSq && 'cdef'.includes(tpDestSq[0]) && (tpDestSq[1] === '4' || tpDestSq[1] === '5'))) {
        forbiddenClaims.unshift(`NEVER describe flank capture ${tpRawSan} as "taking control of the center", it is a flank/wing capture.`);
    }

    const emotional = {
        state: 'steady_focus',
        confidence: 0.9,
        tone: 'warm-reflective',
        verbosityCapWords: 75,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Give a warm, encouraging 3-part post-game review: 1) brief game story, 2) key turning point or root cause, 3) one concrete takeaway habit for the next game.',
        forbiddenTones: ['harsh', 'clinical', 'lecturing']
    };

    const pedagogy = {
        eloBand,
        principle: takeawayHabit,
        socraticNudge: '',
        avoidJargon: eloBand === '0-600' || eloBand === '600-1000' ? ['prophylaxis', 'zugzwang', 'imbalance'] : [],
        maxWords: 75
    };

    const lines = [
        'ROLE: Warm, encouraging human chess coach giving a crisp 3-part post-game debrief (1. Game story, 2. Key turning point/root cause, 3. One concrete habit for the next game). 2-3 natural spoken sentences max. No cp numbers, no PGN dumps, no therapist questions.',
        'ACTIVE_TOPIC: post-game debrief (game story, key turning point, and 1 takeaway habit)'
    ];
    if (resultLine) lines.push(`GAME_RESULT: ${resultLine}`);
    lines.push('CAUSAL_TRUTH:');
    for (const f of causalFacts) lines.push(`- ${f}`);
    lines.push(`FORBIDDEN: ${forbiddenClaims.join(' | ')}`);
    lines.push(`EMOTIONAL_TONE: warm-reflective (max 75 words, NO questions). ${emotional.promptDirective}`);
    lines.push(`PEDAGOGY: Elo ${eloBand} | ${takeawayHabit}`);
    lines.push('REVEAL_POLICY: direct');

    let briefText = lines.join('\n');
    let estimatedTokens = estimateTokens(briefText);
    if (estimatedTokens > 345) {
        const trimmed = lines.map(l => {
            if (l.startsWith('PEDAGOGY:')) return `PEDAGOGY: Elo ${eloBand}`;
            if (l.startsWith('EMOTIONAL_TONE:')) return 'EMOTIONAL_TONE: warm-reflective (max 75 words, NO questions).';
            if (l.startsWith('REVEAL_POLICY:')) return 'REVEAL_POLICY: direct';
            return l;
        });
        briefText = trimmed.join('\n');
        estimatedTokens = estimateTokens(briefText);
    }

    let realizedFallback = '';
    try {
        realizedFallback = realizeDebrief(debrief, patterns, { result, playerColor: me, question });
    } catch {
        realizedFallback = '';
    }

    return {
        isDebrief: true,
        valueGate: {
            speak: true,
            score: 90,
            category: 'post_game_debrief',
            reason: 'Post-game coaching debrief'
        },
        activeTopic: 'post-game debrief',
        boardRoster: '',
        legalTopicMovesLine: '',
        causalFacts,
        forbiddenClaims,
        gameArcLine: rootCauseSummary,
        requiresGameArc: false,
        followUpDepth: 1,
        secondTurnDepthText: '',
        emotional,
        pedagogy,
        includeNudge: false,
        socraticNudge: '',
        revealPolicy: 'direct',
        doNotRepeat: [],
        deixisRef: null,
        briefText,
        estimatedTokens,
        realizedFallback,
        verifiedDraft: realizedFallback,
        isAutomatic: Boolean(isAutomatic),
        question: String(question || ''),
        playerColor: me,
        debrief,
        patterns,
        result,
        visualAnchors: {
            fen: '',
            beforeFen: '',
            playerColor: me,
            primaryMove: '',
            primarySan: tpRawSan || '',
            avoidMove: '',
            refutationMove: '',
            threatMove: '',
            conceptSquares: [],
            conceptSans: tpRawSan ? [tpRawSan] : [],
            prophylaxisSquares: []
        },
        allowedWhitelist: { sans: tpRawSan ? [tpRawSan] : [] },
        allowedSans: tpRawSan ? [tpRawSan] : []
    };
}
