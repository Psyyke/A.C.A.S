// Deterministic player emotional & psychological state classifier for flow protection,
// non-judgmental resets, restraint, and clarity.
// Zero dependencies; pure ESM.

const BAD_GRADE_RE = /\b(?:blunder|mistake|miss|missed\s+win)\b/i;
const ACCURATE_GRADE_RE = /\b(?:brilliant|great|best|excellent|good|book|strong|accurate)\b/i;
const STRONG_FIND_RE = /\b(?:brilliant|great|best|only\s+move|strong)\b/i;

const FRUSTRATED_CHAT_RE = /(?:^|\W)(?:ugh+|wtf|fml|argh+|gg\s+i\s+throw|i\s+suck|i'?m\s+(?:so\s+)?(?:stupid|dumb|terrible|awful|bad|trash|garbage|hopeless|tilted)|playing\s+like\s+(?:absolute\s+)?(?:trash|garbage|crap)|so\s+stupid|so\s+dumb|idiot|tilted|i\s+always\s+(?:blunder|hang|miss|throw)|hate\s+(?:this|chess|myself)|kill\s+me|what\s+am\s+i\s+doing|three\s+blunders\s+in\s+a\s+row)(?:\W|$)/i;
const SELF_TILT_CHAT_RE = /(?:^|\W)(?:i\s+suck|i'?m\s+(?:so\s+)?(?:stupid|dumb|terrible|awful|trash|garbage|hopeless|tilted)|playing\s+like\s+(?:absolute\s+)?(?:trash|garbage|crap)|idiot|tilted|i\s+always\s+(?:blunder|hang|miss|throw)|hate\s+(?:this|chess|myself)|kill\s+me|three\s+blunders)(?:\W|$)/i;

const TIME_TROUBLE_CHAT_RE = /(?:^|\W)(?:\d+\s*(?:sec(?:ond)?s?|s)\s+left|low\s+on\s+time|time\s+trouble|flagging|about\s+to\s+flag|gonna\s+flag|out\s+of\s+time|no\s+time|clock\s+(?:is\s+)?(?:low|running|down)|(?:quick|fast|hurry)\b[^.!?]{0,20}(?:seconds?|time|clock|focus|what\s+should|move)|\d+\s*seconds?\s+on\s+the\s+clock)(?:\W|$)/i;

const WANTS_CLARITY_CHAT_RE = /(?:^|\W)(?:stop\s+being\s+vague|don'?t\s+be\s+vague|too\s+vague|be\s+(?:more\s+)?specific|tell\s+me\s+(?:clearly|specifically|directly|straight)|just\s+tell\s+me\s+specifically|specifically\s+what|concrete\s+(?:reason|answer)|give\s+me\s+specifics)(?:\W|$)/i;

const EXCITED_DISCOVERY_CHAT_RE = /(?:^|\W)(?:wait\s+did\s+i\s+just|did\s+i\s+just\s+(?:find|fork|spot|win|mate|crush|trap|pull\s+off|turn)|is\s+that\s+a\s+(?:fork|pin|skewer|tactic|mate|checkmate|brilliant)|let'?s\s+go+|omg|no\s+way\s+i\s+(?:found|spotted|just)|whoa[,!\s]+did\s+i\s+(?:actually|just))(?:[\W!?]|$)/i;

const CONFUSED_CHAT_RE = /(?:^|\W)(?:i\s+don'?t\s+(?:get|understand)|don'?t\s+get\s+it|confused|confusing|i'?m\s+lost|so\s+lost|makes?\s+no\s+sense|too\s+much|overwhelmed|no\s+idea|lost\s+me|what\s+do\s+you\s+mean|huh\??$)(?:\W|$)/i;

const BARE_WHY_OR_WHAT_RE = /^\s*(?:why|what|huh)\s*\?*\s*$/i;

const RAGE_QUEUE_CHAT_RE = /(?:^|\W)(?:losing\s+streak|lost\s+(?:two|three|four|five|\d+)\s+(?:\w+\s+)?(?:games?\s+)?in\s+a\s+row|(?:two|three|four|five|\d+)\s+(?:\w+\s+)?losses\s+in\s+a\s+row|rage[\s-]*queu\w*|keep\s+(?:hitting\s+new\s+game|queuing|queueing|playing\s+nonstop)|can'?t\s+stop\s+(?:queuing|queueing|playing)|nonstop\s+after\s+losses|back[\s-]*to[\s-]*back\s+losses)(?:\W|$)/i;

const CATASTROPHIZING_CHAT_RE = /(?:^|\W)(?:threw\s+(?:the\s+game|it|everything)\s+away|i'?m\s+(?:completely\s+|totally\s+|dead\s+)?lost|missed\s+(?:an?\s+(?:easy\s+)?)?(?:mate|checkmate|win)|ruined\s+(?:the\s+whole\s+game|everything)|blown\s+(?:the\s+game|everything))(?:\W|$)/i;

const RESIGN_QUESTION_CHAT_RE = /(?:^|\W)(?:should\s+i\s+(?:just\s+)?resign|is\s+this\s+(?:completely\s+|totally\s+|dead\s+|just\s+)?(?:hopeless|over|lost)|is\s+there\s+any\s+(?:real\s+)?chance\s+left|time\s+to\s+resign|worth\s+(?:playing\s+on|resigning)|give\s+up\s+(?:now|already))(?:\W|$)/i;

function countNonKingPiecesFromFen(fen) {
    if(typeof fen !== 'string' || !fen.trim()) return null;
    const boardPart = fen.trim().split(/\s+/)[0];
    if(!boardPart || !boardPart.includes('/')) return null;
    const matches = boardPart.match(/[qrbnQRBN]/g);
    return matches ? matches.length : 0;
}

function parseNumericElo(elo, eloBand) {
    if(Number.isFinite(elo)) return elo;
    if(typeof eloBand === 'string') {
        if(eloBand === '0-600') return 450;
        if(eloBand === '600-1000') return 850;
        if(eloBand === '1000-1300') return 1150;
        if(eloBand === '1300-1600') return 1450;
    }
    return null;
}

function isBadGrade(grade) {
    return typeof grade === 'string' && BAD_GRADE_RE.test(grade);
}

function isAccurateGrade(grade) {
    return typeof grade === 'string' && ACCURATE_GRADE_RE.test(grade);
}

function isStrongFind(grade) {
    return typeof grade === 'string' && STRONG_FIND_RE.test(grade);
}

function isConfusedPrompt(text) {
    if(typeof text !== 'string') return false;
    const trimmed = text.trim();
    if(!trimmed) return false;
    return CONFUSED_CHAT_RE.test(trimmed) || BARE_WHY_OR_WHAT_RE.test(trimmed) || /\bwhy\?\s*$/i.test(trimmed);
}

function countTrailing(list, predicate) {
    let count = 0;
    for(let i = list.length - 1; i >= 0; i--) {
        if(predicate(list[i])) count++;
        else break;
    }
    return count;
}

function detectRushedPace(moveTimesMs = []) {
    if(!Array.isArray(moveTimesMs) || moveTimesMs.length === 0) return false;
    const n = moveTimesMs.length;
    const last = moveTimesMs[n - 1];
    if(last < 1500) return true;
    if(n >= 3) {
        const a = moveTimesMs[n - 3];
        const b = moveTimesMs[n - 2];
        const c = moveTimesMs[n - 1];
        if(a > b && b > c && c <= 2000 && (a - c) >= 1000) return true;
    }
    return false;
}

function buildResult(state, confidence, config, extra = {}) {
    const promptDirective = extra.promptDirective || config.promptDirective;
    const clockCoaching = extra.clockCoaching || null;
    const onlinePsychology = extra.onlinePsychology || null;
    const allowQuestions = extra.allowQuestions !== undefined
        ? Boolean(extra.allowQuestions)
        : Boolean(config.allowQuestions);
    return Object.freeze({
        state,
        confidence: Number(confidence.toFixed(2)),
        tone: config.tone,
        verbosityCapWords: config.verbosityCapWords,
        allowAutoSpeak: config.allowAutoSpeak,
        allowPlayfulCandor: config.allowPlayfulCandor,
        allowQuestions,
        rushedPace: Boolean(extra.rushedPace),
        rushedPaceNote: typeof extra.rushedPaceNote === 'string' ? extra.rushedPaceNote : '',
        comebackSwingCp: Number.isFinite(extra.comebackSwingCp) ? extra.comebackSwingCp : 0,
        comebackContext: typeof extra.comebackContext === 'string' ? extra.comebackContext : '',
        clockCoaching,
        onlinePsychology,
        sessionResetNote: onlinePsychology?.sessionResetNote || '',
        realityCheckNote: onlinePsychology?.realityCheckNote || '',
        resignGuidance: onlinePsychology?.resignGuidance || null,
        resignNote: onlinePsychology?.resignNote || '',
        promptDirective,
        forbiddenTones: Object.freeze([...config.forbiddenTones])
    });
}

const STATE_PROFILES = Object.freeze({
    time_trouble: {
        tone: 'ultra-crisp-urgent',
        verbosityCapWords: 14,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Player is in severe time trouble. Give ONE immediate practical anchor in <=12 words. Zero questions, zero lectures.',
        forbiddenTones: ['lecturing', 'long_variation', 'questions', 'playful', 'snark', 'filler']
    },
    excited_breakthrough: {
        tone: 'warm-celebrate',
        verbosityCapWords: 28,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Celebrate their find warmly and confirm the exact chess reason in 1-2 short sentences. Zero quizzing.',
        forbiddenTones: ['snark', 'sarcasm', 'quizzing', 'lecturing', 'dismissive']
    },
    wants_clarity: {
        tone: 'direct-concrete',
        verbosityCapWords: 28,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Player wants concrete specifics, not vague advice. Give the exact concrete chess reason and board mechanism directly, calmly, without defensiveness or fluff.',
        forbiddenTones: ['defensive', 'vague', 'lecturing', 'snark', 'sarcasm', 'fluff', 'playful']
    },
    shocking_blunder: {
        tone: 'steady-reset',
        verbosityCapWords: 28,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Stay calm, warm, and genuinely supportive (never blunt like "your queen is dead", never snarky or lecturing). Briefly acknowledge that it stings, name what happened calmly, and point to the simplest practical way to keep fighting. Zero questions.',
        forbiddenTones: ['playful', 'snark', 'sarcasm', 'piling_on', 'lecturing', 'shaming', 'fake_hype', 'blunt']
    },
    tilt_spiral: {
        tone: 'calm-de-escalate',
        verbosityCapWords: 16,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Halve verbosity and drop all criticism and past-error mentions. Offer one quiet, non-judgmental here-and-now anchor check to break the rush.',
        forbiddenTones: ['playful', 'snark', 'sarcasm', 'criticism', 'lecturing', 'piling_on', 'past_error_recap', 'fake_hype']
    },
    session_tilt_rage_queue: {
        tone: 'calm-session-reset',
        verbosityCapWords: 28,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Player is on a multi-game losing stretch or rage-queueing. Stay calm with zero preaching: give one steady practical anchor to finish this game calmly, and suggest taking a 5-minute breather before queueing the next one. Zero questions.',
        forbiddenTones: ['lecturing', 'preachy', 'playful', 'snark', 'sarcasm', 'criticism', 'shaming', 'questions', 'fake_hype']
    },
    composure_reset: {
        tone: 'steady-reassure',
        verbosityCapWords: 28,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Player is catastrophizing over a missed chance even though the position is still fine or better. Reassure calmly with an honest eval reality check, then offer one concrete next-move anchor. Zero questions.',
        forbiddenTones: ['playful', 'snark', 'sarcasm', 'lecturing', 'shaming', 'dismissive', 'questions']
    },
    cognitive_overload: {
        tone: 'simplify-anchor',
        verbosityCapWords: 20,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Stop adding rules. Strip down to ONE dead-simple visual anchor with zero chess jargon, and reassure calmly without condescension.',
        forbiddenTones: ['jargon', 'multi_rule_lecture', 'condescension', 'snark', 'long_variation', 'playful']
    },
    in_the_zone_flow: {
        tone: 'quiet-flow',
        verbosityCapWords: 16,
        allowAutoSpeak: false,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Prefer silence on routine accurate moves so you do not trigger Self-1 self-consciousness. Only speak if a hidden turning point or genuine threat appears.',
        forbiddenTones: ['excessive_praise', 'chatter', 'lecturing', 'interruptive_tips', 'fake_hype']
    },
    clutch_comeback: {
        tone: 'earned-respect',
        verbosityCapWords: 24,
        allowAutoSpeak: true,
        allowPlayfulCandor: false,
        allowQuestions: false,
        promptDirective: 'Give crisp, genuine, understated respect for finding the resource—never over-the-top hype that breaks concentration.',
        forbiddenTones: ['fake_hype', 'exaggeration', 'lecturing', 'snark']
    },
    steady_focus: {
        tone: 'warm-conversational',
        verbosityCapWords: 32,
        allowAutoSpeak: true,
        allowPlayfulCandor: true,
        allowQuestions: true,
        promptDirective: 'Natural, warm, understated club-coach tone. Share one clear chess idea in plain English; light playful candor is allowed on minor slips only.',
        forbiddenTones: ['shaming', 'sarcasm', 'fake_hype', 'lecture_dump']
    }
});

/**
 * Classifies the player's current psychological/emotional coaching state from
 * deterministic game, pacing, and chat signals.
 *
 * Eval convention: positive centipawns favor the player; negative lastDeltaCp
 * means the player lost evaluation on their move.
 */
export function inferEmotionalState(signals = {}) {
    const safe = signals && typeof signals === 'object' ? signals : {};
    const evalHistory = Array.isArray(safe.evalHistory) ? safe.evalHistory.filter(Number.isFinite) : [];
    const gradeHistory = Array.isArray(safe.gradeHistory) ? safe.gradeHistory.filter(item => typeof item === 'string') : [];
    const clockContext = safe.clockContext && typeof safe.clockContext === 'object' ? safe.clockContext : null;
    const sessionContext = safe.sessionContext && typeof safe.sessionContext === 'object' ? safe.sessionContext : null;
    const rawMoveTimesMs = Array.isArray(safe.moveTimesMs)
        ? safe.moveTimesMs.filter(value => Number.isFinite(value) && value >= 0)
        : [];
    const clockRecentMs = Array.isArray(clockContext?.recentMoveDurationsSec)
        ? clockContext.recentMoveDurationsSec.filter(value => Number.isFinite(value) && value >= 0).map(sec => sec * 1000)
        : [];
    const moveTimesMs = rawMoveTimesMs.length
        ? rawMoveTimesMs
        : (clockRecentMs.length
            ? clockRecentMs
            : (Number.isFinite(clockContext?.moveDurationSec) && clockContext.moveDurationSec >= 0 ? [clockContext.moveDurationSec * 1000] : []));
    const recentQuestions = Array.isArray(safe.recentQuestions) ? safe.recentQuestions.filter(item => typeof item === 'string') : [];
    const recentChatText = typeof safe.recentChatText === 'string' && safe.recentChatText.trim()
        ? safe.recentChatText.trim()
        : (typeof safe.chatText === 'string' && safe.chatText.trim()
            ? safe.chatText.trim()
            : (typeof safe.question === 'string' ? safe.question.trim() : ''));
    const hasQuestion = Boolean(
        (typeof safe.question === 'string' && safe.question.trim())
        || recentChatText
    );
    const clockMs = Number.isFinite(safe.clockMs)
        ? safe.clockMs
        : (Number.isFinite(safe.clockSec)
            ? safe.clockSec * 1000
            : (Number.isFinite(clockContext?.timeLeftSec) ? clockContext.timeLeftSec * 1000 : null));
    const causal = safe.causal && typeof safe.causal === 'object' ? safe.causal : null;

    const prevEvalCp = Number.isFinite(safe.prevEvalCp)
        ? safe.prevEvalCp
        : evalHistory.length >= 2 ? evalHistory[evalHistory.length - 2] : null;
    const currentEvalCp = Number.isFinite(safe.evalCp)
        ? safe.evalCp
        : (Number.isFinite(safe.currentEvalCp)
            ? safe.currentEvalCp
            : (evalHistory.length >= 1
                ? evalHistory[evalHistory.length - 1]
                : (Number.isFinite(causal?.evalAfterCp) ? causal.evalAfterCp : null)));
    const lastDeltaCp = Number.isFinite(safe.lastDeltaCp)
        ? safe.lastDeltaCp
        : (Number.isFinite(safe.deltaCp)
            ? safe.deltaCp
            : (prevEvalCp !== null && currentEvalCp !== null
                ? currentEvalCp - prevEvalCp
                : (Number.isFinite(causal?.deltaCp) ? causal.deltaCp : null)));

    // --- Real-Time Pillar 1: Clock-Curve Habits ---
    const timeLeftSec = Number.isFinite(clockContext?.timeLeftSec)
        ? clockContext.timeLeftSec
        : (clockMs !== null ? clockMs / 1000 : null);
    const moveDurationSec = Number.isFinite(clockContext?.moveDurationSec)
        ? clockContext.moveDurationSec
        : (moveTimesMs.length ? moveTimesMs[moveTimesMs.length - 1] / 1000 : null);
    const moveNumber = Number.isFinite(clockContext?.moveNumber)
        ? clockContext.moveNumber
        : (Number.isFinite(safe.moveNumber) ? safe.moveNumber : null);
    const isRecapture = Boolean(safe.isRecapture);

    let clockCoaching = null;
    if(isRecapture && moveDurationSec !== null && moveDurationSec >= 60) {
        clockCoaching = Object.freeze({
            type: 'forced_recapture_time_waste',
            mustSpeak: true,
            note: 'Good recapture — next time play forced recaptures right away so you bank that minute for a critical decision.'
        });
    } else if(moveNumber !== null && moveNumber <= 8 && moveDurationSec !== null && moveDurationSec >= 90 && (timeLeftSec === null || timeLeftSec <= 600)) {
        clockCoaching = Object.freeze({
            type: 'opening_overthinking',
            mustSpeak: true,
            note: 'You spent over a minute and a half on an early opening move — trust standard developing moves and save that clock time for the middlegame.'
        });
    } else if(moveDurationSec !== null && moveDurationSec <= 2.5 && timeLeftSec !== null && timeLeftSec >= 240 && (!hasQuestion || (lastDeltaCp !== null && lastDeltaCp <= -120))) {
        clockCoaching = Object.freeze({
            type: 'blitzing_with_ample_time',
            mustSpeak: false,
            note: 'You still have plenty of time on your clock — take 10 seconds to check what they can capture before clicking.'
        });
    } else if(moveDurationSec !== null && moveDurationSec <= 6 && timeLeftSec !== null && timeLeftSec >= 240 && hasQuestion) {
        clockCoaching = Object.freeze({
            type: 'sharp_crossroads_pause',
            mustSpeak: false,
            note: 'Smart pause — you have plenty of clock left, so this sharp moment is worth 30–45 seconds of calculation.'
        });
    }

    // --- Real-Time Pillar 2: Online Psychology ---
    const recentLosses = Number.isFinite(sessionContext?.recentLosses) ? sessionContext.recentLosses : 0;
    const recentBlunderGames = Number.isFinite(sessionContext?.recentBlunderGames) ? sessionContext.recentBlunderGames : 0;
    const gamesInLast20Min = Number.isFinite(sessionContext?.gamesInLast20Min) ? sessionContext.gamesInLast20Min : 0;
    const isRageQueueTilt = (recentLosses >= 2 && (gamesInLast20Min >= 3 || recentBlunderGames >= 2))
        || RAGE_QUEUE_CHAT_RE.test(recentChatText);
    const sessionResetNote = isRageQueueTilt
        ? "You've had a rough stretch of back-to-back games — finish calmly, then take a 5-minute breather before queueing the next one."
        : '';

    const isCatastrophizingWhileFine = CATASTROPHIZING_CHAT_RE.test(recentChatText)
        && currentEvalCp !== null
        && currentEvalCp >= -60;
    const realityCheckNote = isCatastrophizingWhileFine
        ? "Take a breath — you didn't throw the game away; your position is still completely fine here."
        : '';

    const numericElo = parseNumericElo(safe.elo, safe.eloBand);
    const nonKingPieces = Number.isFinite(safe.nonKingPieces)
        ? safe.nonKingPieces
        : countNonKingPiecesFromFen(safe.fen);
    let resignGuidance = null;
    let resignNote = '';
    if(RESIGN_QUESTION_CHAT_RE.test(recentChatText)) {
        if(currentEvalCp !== null && currentEvalCp <= -700 && nonKingPieces !== null && nonKingPieces <= 6) {
            resignGuidance = 'honest_realism';
            resignNote = "Honestly, down a full rook in a bare endgame with no counterplay is tough — it's totally fine to resign and review, or play a few moves if you want practice.";
        } else if(numericElo !== null && numericElo < 1200 && (nonKingPieces === null || nonKingPieces >= 8) && (currentEvalCp === null || currentEvalCp > -650)) {
            resignGuidance = 'fight_on';
            resignNote = "Don't resign yet — there are still plenty of pieces on the board for counterplay and chances at this level.";
        }
    }

    const onlinePsychology = (sessionResetNote || realityCheckNote || resignGuidance)
        ? Object.freeze({
            sessionResetNote,
            realityCheckNote,
            resignGuidance,
            resignNote
        })
        : null;
    const sharedExtra = { clockCoaching, onlinePsychology };

    const trailingMistakes = countTrailing(gradeHistory, isBadGrade);
    const trailingAccurate = countTrailing(gradeHistory, isAccurateGrade);
    const consecutiveMistakes = Number.isFinite(safe.consecutiveMistakes)
        ? Math.max(safe.consecutiveMistakes, trailingMistakes)
        : trailingMistakes;
    const consecutiveAccurate = Number.isFinite(safe.consecutiveAccurate)
        ? Math.max(safe.consecutiveAccurate, trailingAccurate)
        : trailingAccurate;

    const recentGrades4 = gradeHistory.slice(-4);
    const badInLast4 = recentGrades4.filter(isBadGrade).length;
    const lastGrade = gradeHistory.length ? gradeHistory[gradeHistory.length - 1] : '';
    const prevGrade = gradeHistory.length >= 2 ? gradeHistory[gradeHistory.length - 2] : '';
    const lastMoveTimeMs = moveTimesMs.length ? moveTimesMs[moveTimesMs.length - 1] : null;
    const rushedPace = detectRushedPace(moveTimesMs);

    // Multi-move comeback trajectory swing (e.g. down <= -150 cp earlier, now >= +100 cp with >= +300 cp swing!)
    const priorEvals = evalHistory.length >= 2 ? evalHistory.slice(0, -1) : [];
    const minPriorEvalCp = priorEvals.length ? Math.min(...priorEvals) : null;
    const comebackSwingCp = (minPriorEvalCp !== null && currentEvalCp !== null)
        ? currentEvalCp - minPriorEvalCp
        : 0;
    const isHugeComeback = minPriorEvalCp !== null
        && minPriorEvalCp <= -150
        && currentEvalCp !== null
        && currentEvalCp >= 100
        && comebackSwingCp >= 300
        && !isBadGrade(lastGrade);

    // 0. Time trouble: severe low clock (<= 30s) OR explicit clock/seconds/flagging urgency in chat
    const lowClock = clockMs !== null && clockMs >= 0 && clockMs <= 30000;
    const urgentTimeChat = TIME_TROUBLE_CHAT_RE.test(recentChatText)
        || (/\bquick\b/i.test(recentChatText) && (lowClock || /\b(?:sec|time|clock|left)\b/i.test(recentChatText)));
    if(lowClock || urgentTimeChat) {
        const confidence = lowClock && urgentTimeChat ? 0.96 : (lowClock ? 0.9 : 0.86);
        return buildResult('time_trouble', confidence, STATE_PROFILES.time_trouble, { ...sharedExtra, rushedPace });
    }

    // 0b. Frustrated at vagueness / demanding concrete specifics ("stop being vague", "be specific")
    if(WANTS_CLARITY_CHAT_RE.test(recentChatText)) {
        return buildResult('wants_clarity', 0.9, STATE_PROFILES.wants_clarity, { ...sharedExtra, rushedPace });
    }

    // 0c. Multi-game losing streak / rage-queue tilt reset (calm, zero-preach, no questions)
    if(isRageQueueTilt) {
        const confidence = (recentLosses >= 2 && (gamesInLast20Min >= 3 || recentBlunderGames >= 2)) && RAGE_QUEUE_CHAT_RE.test(recentChatText)
            ? 0.96
            : 0.9;
        return buildResult('session_tilt_rage_queue', confidence, STATE_PROFILES.session_tilt_rage_queue, {
            ...sharedExtra,
            rushedPace,
            rushedPaceNote: rushedPace ? 'Take a breath before moving — no rush.' : ''
        });
    }

    // 0d. Eval Reality-Check Against Catastrophizing (player thinks they threw the game, yet evalCp >= -60!)
    if(isCatastrophizingWhileFine) {
        return buildResult('composure_reset', 0.9, STATE_PROFILES.composure_reset, {
            ...sharedExtra,
            rushedPace
        });
    }

    // 0e. Huge multi-move comeback turnaround (down <= -150 cp earlier -> >= +100 cp now with >= 300 cp swing!)
    //     Takes priority over generic excited_breakthrough when the whole game swung from losing to winning!
    if(isHugeComeback) {
        return buildResult('clutch_comeback', 0.92, STATE_PROFILES.clutch_comeback, {
            ...sharedExtra,
            rushedPace,
            comebackSwingCp,
            comebackContext: 'Huge turnaround from being down earlier — your pieces came alive.',
            promptDirective: 'Match their energized momentum with crisp, genuine respect for the turnaround, and give one concrete chess anchor to stay sharp (e.g. watch trades around the center).'
        });
    }

    // 0f. Excited beginner breakthrough ("wait did I just find...", "is that a fork?!", "let's go", "omg")
    //     ONLY when verified positive by causal verdict (winning_tactic / strong) or strong positive move signals!
    const hasExcitedChat = EXCITED_DISCOVERY_CHAT_RE.test(recentChatText);
    const causalVerifiedGood = causal
        ? (causal.verdict === 'winning_tactic' || causal.verdict === 'strong')
        : (!isBadGrade(lastGrade) && (
            (lastDeltaCp !== null && lastDeltaCp >= 100)
            || (currentEvalCp !== null && currentEvalCp >= 150 && isStrongFind(lastGrade))
            || isStrongFind(lastGrade)
        ));
    if(hasExcitedChat && causalVerifiedGood) {
        const confidence = causal?.verdict === 'winning_tactic' ? 0.94 : 0.88;
        return buildResult('excited_breakthrough', confidence, STATE_PROFILES.excited_breakthrough, { ...sharedExtra, rushedPace });
    }

    // 1. Shocking blunder vs Tilt spiral
    const isShockingBlunder = prevEvalCp !== null && lastDeltaCp !== null && prevEvalCp >= 200 && lastDeltaCp <= -250;
    const hasFrustratedChat = FRUSTRATED_CHAT_RE.test(recentChatText)
        || recentQuestions.slice(-2).some(q => FRUSTRATED_CHAT_RE.test(q));
    const hasSelfTiltChat = SELF_TILT_CHAT_RE.test(recentChatText)
        || recentQuestions.slice(-2).some(q => SELF_TILT_CHAT_RE.test(q));
    const rushedAfterBlunder = lastMoveTimeMs !== null && lastMoveTimeMs < 3000
        && (isBadGrade(prevGrade) || (isBadGrade(lastGrade) && badInLast4 >= 2));
    const multiMistakeSpiral = consecutiveMistakes >= 2 || badInLast4 >= 2;

    // Single catastrophic throw from a winning position (+200+ cp) with < 2 consecutive mistakes -> ALWAYS shocking_blunder
    // (never downgraded to tilt_spiral just because the player said "Ugh"!).
    if(isShockingBlunder && !multiMistakeSpiral && !hasSelfTiltChat) {
        const severityBoost = lastDeltaCp <= -400 ? 0.1 : 0.04;
        return buildResult('shocking_blunder', Math.min(0.96, 0.84 + severityBoost), STATE_PROFILES.shocking_blunder, {
            ...sharedExtra,
            rushedPace,
            rushedPaceNote: rushedPace ? 'Take a quick breath before your next click — you still have active fighting pieces.' : ''
        });
    }

    // Tilt spiral: explicit frustration OR multi-mistake cluster OR rushed move right after blunder.
    if(hasFrustratedChat || multiMistakeSpiral || rushedAfterBlunder) {
        let confidence = 0.78;
        if(hasFrustratedChat) confidence += 0.14;
        if(consecutiveMistakes >= 3 || badInLast4 >= 3) confidence += 0.1;
        if(rushedAfterBlunder || rushedPace) confidence += 0.08;
        const rushedPaceNote = rushedPace
            ? 'You have been clicking faster and faster — take a two-second breath before moving.'
            : '';
        const directive = rushedPace
            ? `${STATE_PROFILES.tilt_spiral.promptDirective} Gently note their rushed pace ("You have been clicking faster and faster — take a two-second breath before moving, you're moving super fast right now.").`
            : STATE_PROFILES.tilt_spiral.promptDirective;
        return buildResult('tilt_spiral', Math.min(0.98, confidence), STATE_PROFILES.tilt_spiral, {
            ...sharedExtra,
            rushedPace,
            rushedPaceNote,
            promptDirective: directive
        });
    }

    // 2. Shocking blunder fallback (if not already caught above)
    if(isShockingBlunder) {
        const severityBoost = lastDeltaCp <= -400 ? 0.1 : 0.04;
        return buildResult('shocking_blunder', Math.min(0.96, 0.84 + severityBoost), STATE_PROFILES.shocking_blunder, {
            ...sharedExtra,
            rushedPace,
            rushedPaceNote: rushedPace ? 'Take a quick breath before your next click — you still have active fighting pieces.' : ''
        });
    }

    // 3. Cognitive overload: explicit confused chat, consecutive repeated "why?" questions, or chaotic multi-piece tension.
    // A single "Why?" follow-up is normal chess curiosity, and asking a new concrete question immediately clears prior "why?" history.
    const currentIsConfusedOrEmpty = !recentChatText || isConfusedPrompt(recentChatText);
    const confusedQuestionCount = currentIsConfusedOrEmpty
        ? countTrailing(recentQuestions.slice(-4), isConfusedPrompt)
        : 0;
    const confusedChat = CONFUSED_CHAT_RE.test(recentChatText);
    const chaoticTension = Boolean(safe.chaoticTension)
        || (currentIsConfusedOrEmpty && Number.isFinite(safe.tensionCount) && safe.tensionCount >= 3 && (confusedChat || confusedQuestionCount >= 1 || (lastMoveTimeMs !== null && lastMoveTimeMs >= 25000)));

    if(confusedChat || confusedQuestionCount >= 2 || chaoticTension) {
        const confidence = confusedChat && confusedQuestionCount >= 1 ? 0.92
            : confusedQuestionCount >= 2 ? 0.88
            : confusedChat ? 0.84 : 0.76;
        return buildResult('cognitive_overload', confidence, STATE_PROFILES.cognitive_overload, { ...sharedExtra, rushedPace });
    }

    // 4. Clutch comeback: strong defensive or counterattacking find from a tough spot.
    const foundBigSwing = prevEvalCp !== null && prevEvalCp <= -150
        && lastDeltaCp !== null && lastDeltaCp >= 120 && !isBadGrade(lastGrade);
    const foundClutchResource = prevEvalCp !== null && prevEvalCp <= -150
        && isStrongFind(lastGrade) && (lastDeltaCp === null || lastDeltaCp >= -20);
    if(foundBigSwing || foundClutchResource) {
        const confidence = foundBigSwing && isStrongFind(lastGrade) ? 0.92 : 0.82;
        return buildResult('clutch_comeback', confidence, STATE_PROFILES.clutch_comeback, {
            ...sharedExtra,
            rushedPace,
            comebackSwingCp: comebackSwingCp > 0 ? comebackSwingCp : (lastDeltaCp || 0),
            comebackContext: foundBigSwing ? 'Strong turnaround from a tough spot — your defensive resource kept you in the fight.' : ''
        });
    }

    // 5. In-the-zone flow: 4+ accurate moves in a row OR steady upward eval streak without errors/confusion.
    let steadyEvalRise = false;
    if(evalHistory.length >= 4 && badInLast4 === 0 && !isBadGrade(lastGrade)) {
        const last4 = evalHistory.slice(-4);
        const nonDropping = last4.every((val, idx) => idx === 0 || val >= last4[idx - 1] - 15);
        const netGain = last4[last4.length - 1] - last4[0];
        steadyEvalRise = nonDropping && netGain >= 40;
    }

    if((consecutiveAccurate >= 4 || steadyEvalRise) && !isBadGrade(lastGrade) && (lastDeltaCp === null || lastDeltaCp > -80)) {
        const confidence = consecutiveAccurate >= 6 ? 0.92 : consecutiveAccurate >= 4 ? 0.86 : 0.78;
        return buildResult('in_the_zone_flow', confidence, STATE_PROFILES.in_the_zone_flow, { ...sharedExtra, rushedPace });
    }

    // 6. Default: steady focus.
    const resignExtra = resignGuidance
        ? {
            allowQuestions: false,
            promptDirective: resignGuidance === 'honest_realism'
                ? 'Give honest, empathetic realism: acknowledge it is a bare losing endgame with no real counterplay and that resigning to review is completely fine.'
                : 'Encourage fighting on with concrete counterplay: point out there are plenty of pieces left on the board and real chances at this level.'
        }
        : {};
    return buildResult('steady_focus', 0.65, STATE_PROFILES.steady_focus, { ...sharedExtra, rushedPace, ...resignExtra });
}

export { STATE_PROFILES as EMOTIONAL_STATE_PROFILES };
