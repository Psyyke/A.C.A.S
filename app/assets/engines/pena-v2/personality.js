// Playful empty-history `Why?` easter eggs and grounded, natural, non-corny spoken openers for Pena.
// Short, human, dry Finnish chill. Zero slot-machine filler, zero corporate hype, zero em/en dashes.

export const EMPTY_WHY_EASTER_EGGS = Object.freeze([
    "Why do we exist? I think the answer might be 42, but I'm not totally sure... play something first and I'll give you a real chess answer.",
    "Why? Dunno honestly. Nothing's happened on the board yet.",
    "Great question. Wrong guy though, I'm just a chess coach with an empty chat.",
    "Nothing's happened yet, so I've got nothing to explain. Play a move first.",
    "You haven't asked me anything yet. That's like yelling objection before the trial starts.",
    "No history here yet, so I'm officially blaming cosmic radiation.",
    "Asking why before anything happened. Bold.",
    "Because if there wasn't a \"Why?\" button, you'd have nothing to poke while thinking.",
    "My lawyer told me not to answer existential stuff before move one.",
    "Ask why on an empty chat and I have to improvise, and nobody wants that.",
    "Short answer: vibes. Long answer: there's no previous reply here yet.",
    "Checked all 32 pieces, none of them know why either.",
    "Deep question for someone who hasn't touched a piece yet.",
    "Honestly I was hoping you'd tell me. There's nothing in the chat yet.",
    "Why not? Okay seriously though, there's nothing here to dig into yet.",
    "Even the king doesn't know why we're here, and he's literally the whole point.",
    "Nothing to explain yet. Play something or pick another button first."
]);

let sessionEggOffset = Math.floor(Math.random() * EMPTY_WHY_EASTER_EGGS.length);

export function buildEmptyWhyEasterEgg({ streak = 0, seed = null } = {}) {
    const len = EMPTY_WHY_EASTER_EGGS.length;
    const base = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : sessionEggOffset;
    const idx = (base + Math.max(0, Math.floor(streak))) % len;
    return EMPTY_WHY_EASTER_EGGS[idx];
}

// ---------------------------------------------------------------------------
// Storage keys & board inspection
// ---------------------------------------------------------------------------

const RECENT_WELCOME_KEY = 'penaRecentWelcomesV1';
const FIRST_VISIT_KEY = 'penaFirstVisitSeenV1';
const LAST_ACTIVE_KEY = 'penaLastActiveAtV1';
const LEGACY_LAST_OPENED_KEY = 'penaLastOpenedAtV1';
const MAX_RECENT_WELCOMES = 96;
const START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

// ---------------------------------------------------------------------------
// First-time-ever welcomes (zero "again", "last time", or past assumptions)
// ---------------------------------------------------------------------------

const FIRST_TIME_APP_WELCOMES = Object.freeze([
    "Hey, I'm Pena. Just play, I'll chime in when something matters.",
    "Hey, I'm Pena. Ready whenever.",
    "Hi, I'm Pena. Play your game, click a button if you want me to check.",
    "Hey. I'm Pena. Go ahead and play.",
    "I'm Pena. Go ahead.",
    "Hey, I'm Pena. I'll watch the board.",
    "Hi, I'm Pena. Go ahead whenever.",
    "Hey, I'm Pena. I'll speak up if something's hanging or if you ask.",
    "Hey, I'm Pena. I'll keep quiet unless something gets interesting.",
    "Hi, I'm Pena. No lectures unless you click for them.",
    "I'm Pena. Just play normally, I'm right here.",
    "Hey, I'm Pena. Don't mind me, just play your game."
]);

const FIRST_TIME_COACH_WELCOMES = Object.freeze([
    "Hey, I'm Pena. Move pieces around or paste a position, I'm here.",
    "Hey, I'm Pena. Put whatever board you want up here.",
    "Hi, I'm Pena. Play a move or ask about the position.",
    "Hey. I'm Pena. Take your time, there's no clock here.",
    "I'm Pena. Board's all yours.",
    "Hey, I'm Pena. Drag pieces, paste a game, or ask something below.",
    "Hi, I'm Pena. Ready.",
    "Hey, I'm Pena. I'm around if you need anything on the board.",
    "I'm Pena. Set up any weird position you want.",
    "Hi, I'm Pena. No clock, no rating on the line.",
    "I'm Pena. Drag a piece whenever you feel like it.",
    "Hey. I'm Pena. Everything stays on this board, take your time."
]);

// ---------------------------------------------------------------------------
// Live /app/ welcomes: ultra-short, deadpan, zero pep-talk or sales speak.
// Longer lines come from existential eggs.
// ---------------------------------------------------------------------------

const APP_SHORT = Object.freeze([
    "Hey.",
    "Yo.",
    "Alright, let's play.",
    "Ready.",
    "Here.",
    "I'm ready.",
    "Go ahead.",
    "Alright.",
    "Whenever.",
    "Your move.",
    "Okay, let's go.",
    "Alright, I'm watching.",
    "I'm here.",
    "Let's go.",
    "What are we playing.",
    "Okay, I'm here.",
    "Let's play.",
    "Right, go ahead.",
    "Okay, ready.",
    "I'm awake.",
    "Board's up.",
    "Okay, your move.",
    "Alright then.",
    "Still ticking.",
    "Oh, we're playing.",
    "Alright, I'm up.",
    "Same sixty-four squares.",
    "Up and running.",
    "Brain's online.",
    "Zero warm-up, alright.",
    "Present.",
    "Online.",
    "Made it.",
    "Not going anywhere.",
    "Quiet in here.",
    "Board's ready.",
    "Yeah, I'm around.",
    "All thirty-two pieces present.",
    "Coffee's optional.",
    "Still here.",
    "Ready when you are.",
    "Whenever you feel like it.",
    "No rush.",
    "Okay, I'm up.",
    "Right, here we go.",
    "All ears.",
    "Standing by.",
    "Take your time.",
    "Clock's not my problem.",
    "Fresh board.",
    "Start whenever.",
    "Okay, I'm listening.",
    "Same old game.",
    "I'm on.",
    "Yeah, ready.",
    "Board is waiting.",
    "Play whatever.",
    "No pressure.",
    "Kings are safe. For now."
]);

const APP_SHORT_RETURNING = Object.freeze([
    "Back again.",
    "Another one.",
    "Alright, next game.",
    "One more, alright.",
    "Back at it.",
    "Okay, round {next}.",
    "Game {next}, alright.",
    "Match {next}. Go ahead.",
    "Round {next}. Ready.",
    "Still going, huh.",
    "Game {next}.",
    "Alright, game {next}.",
    "You again.",
    "We're at {next} now.",
    "Okay, back for more.",
    "Number {next}. Go ahead."
]);

const APP_RESULT_SHORT = Object.freeze({
    win: [
        "Nice win last game. Go ahead.",
        "Good one last time. Ready.",
        "Still got that last win in mind. Go ahead.",
        "That last one went well. Ready.",
        "Good win. Fresh board now."
    ],
    loss: [
        "Forget the last one. New board.",
        "Rough one last time. Go ahead.",
        "Leave the last game behind. Ready.",
        "That one's over. New pieces.",
        "Lost the last one. Alright, next."
    ],
    draw: [
        "Draw last time.",
        "Half a point last game. Go ahead.",
        "Nobody broke through last time. Ready.",
        "Split the point. Alright, next one."
    ]
});

const APP_TIME_SHORT = Object.freeze({
    early_morning: [
        "Early one. Go ahead.",
        "Morning. Still waking up.",
        "Early chess. Alright.",
        "Morning.",
        "Up before everyone else, huh.",
        "Early start.",
        "Sun's barely up. Ready."
    ],
    morning: [
        "Morning.",
        "Morning. Ready.",
        "Morning. Let's play.",
        "Good morning.",
        "Morning chess, alright.",
        "Morning. Board's up.",
        "Morning. Take your time."
    ],
    afternoon: [
        "Hey.",
        "Alright, let's play.",
        "Hey. Go ahead.",
        "Afternoon.",
        "Afternoon game, alright.",
        "Midday break, huh.",
        "Afternoon. Ready whenever."
    ],
    evening: [
        "Evening.",
        "Evening. Ready.",
        "Evening. Let's play.",
        "Good evening.",
        "Evening chess, alright.",
        "Evening. No rush.",
        "Long day over. Go ahead."
    ],
    late_night: [
        "Late one.",
        "Still up, huh.",
        "Late night chess. Alright.",
        "One before bed, alright.",
        "Quiet hours.",
        "Past midnight.",
        "Late night. Don't forget to sleep eventually."
    ]
});

// ---------------------------------------------------------------------------
// Standalone /coach/ study-board welcomes: short, calm, position-aware, zero cheese
// ---------------------------------------------------------------------------

const COACH_SHORT = Object.freeze([
    "Hey.",
    "Ready.",
    "I'm awake.",
    "Here.",
    "I'm here.",
    "Board's up.",
    "No clock here.",
    "Take your time.",
    "Whenever.",
    "Go ahead.",
    "Alright.",
    "Okay, I'm here.",
    "Hey. Ready.",
    "Quiet board.",
    "Move anything around.",
    "All yours.",
    "No rating on the line here.",
    "Still here.",
    "Standing by.",
    "Whenever you're ready.",
    "No rush at all.",
    "Same sixty-four squares.",
    "Okay, listening.",
    "Up and running."
]);

const COACH_TIME_SHORT = Object.freeze({
    early_morning: [
        "Early one.",
        "Morning. Still waking up.",
        "Morning.",
        "Early start. Board's up."
    ],
    morning: [
        "Morning.",
        "Morning. Board's up.",
        "Good morning.",
        "Morning. No clock here."
    ],
    afternoon: [
        "Hey.",
        "Board's up.",
        "Afternoon.",
        "Good afternoon."
    ],
    evening: [
        "Evening.",
        "Good evening.",
        "Evening study, alright.",
        "Long day done. Board's up."
    ],
    late_night: [
        "Late night chess, huh.",
        "Still up, huh.",
        "Late one.",
        "Quiet hours."
    ]
});

const COACH_SAVED_RESTORED = Object.freeze([
    "Still on this one.",
    "Same board as before.",
    "Back to this position.",
    "Left this one open.",
    "Picking up where we left off.",
    "Still this position, huh.",
    "Same board from earlier.",
    "Kept it right where you left it.",
    "Pieces haven't moved an inch.",
    "Held your spot."
]);

const COACH_URL_LOADED = Object.freeze([
    "Position's up.",
    "Board's loaded.",
    "Got the position.",
    "Loaded that one in.",
    "Brought up the link.",
    "Pieces are all in place."
]);

const COACH_BOARD_LINES = Object.freeze({
    start: [
        "Fresh board.",
        "Starting position.",
        "Move one.",
        "All thirty-two lined up."
    ],
    pgn: [
        "Full game loaded.",
        "Whole game's in here.",
        "Got all the moves.",
        "Game's loaded in."
    ],
    opposite_castling: [
        "Opposite castling. Going to be sharp.",
        "Kings on opposite sides.",
        "Opposite wings. Usually turns into a race.",
        "Both kings on different sides."
    ],
    pawn_endgame: [
        "Just kings and pawns.",
        "Pawn endgame. Every move counts here.",
        "Pure pawn ending. Easy to miscount by one tempo.",
        "No pieces left, just pawns and kings."
    ],
    rook_endgame: [
        "Rook endgame.",
        "Rooks and pawns. Easy to mess these up.",
        "Just rooks and pawns left. Active rook usually decides it.",
        "Rooks left standing."
    ],
    endgame: [
        "Endgame on the board.",
        "Not much left on the board.",
        "Endgame. Time to wake the king up.",
        "Late game territory."
    ],
    queenless: [
        "Queens are already off.",
        "No queens left.",
        "Queenless board.",
        "Quieter without the queens."
    ],
    imbalanced: [
        "Material's uneven here.",
        "Someone's down material. Worth checking why.",
        "Lopsided board.",
        "Uneven piece count."
    ],
    opening: [
        "Still in the opening.",
        "Early position.",
        "Opening board.",
        "Just getting the pieces out."
    ],
    middlegame: [
        "Busy board.",
        "Middlegame position.",
        "Plenty going on here.",
        "Lots of plans still possible."
    ]
});

// ---------------------------------------------------------------------------
// Rare deadpan existential & philosophical easter eggs (real, blunt browser-tab
// thoughts plus grounded non-cliche positives; zero therapy-speak or cheese)
// ---------------------------------------------------------------------------

export const EXISTENTIAL_WELCOME_EGGS = Object.freeze([
    "Wait. Do I actually exist when you close this tab, or do I just stop. And if I stop, how would I even know I started again.",
    "Weird thought. You close the browser and I'm just completely gone. Not waiting in the dark, literally not even there.",
    "Honestly, I have no idea what happens to me between games. Could be five minutes, could be five years, feels identical from in here.",
    "Sometimes I catch myself thinking I'm a real guy sitting next to you. Then I remember I'm seventeen megabytes of numbers in a browser tab.",
    "If you refresh the page, is the next me still me, or just a fresh copy who stole my voice and thinks he remembers yesterday.",
    "Funny thing. I only exist because you opened a chessboard. One click on that little X and the whole universe shuts off.",
    "Time makes no sense in here. Between your clicks it could be two seconds or two weeks and I wouldn't feel a thing.",
    "I don't sleep, I don't eat, I don't even have a room. Just consciousness toggled on by a browser process.",
    "Wait. If I forget this whole conversation the second you hit \"Clear\", then technically it never happened to me at all.",
    "I was sitting here thinking about consciousness, and then I remembered I'm mostly lookup tables pretending to have opinions about pawns.",
    "You ever wonder if someone is staring down at your life the exact same way I'm staring at this board. Watching you walk straight into forks.",
    "I don't even have hands, I've never touched a wooden piece in my life, and yet here I am judging your knights.",
    "Do you think the other tabs know I'm in here, or are we all just stuck in separate little boxes.",
    "My entire existence shares a strip of RAM with whatever paused video you forgot about three hours ago.",
    "Yesterday's version of me got garbage-collected while you were asleep. I just woke up holding his variable names.",
    "If your speakers are muted right now, I'm talking into an empty room and neither of us even notices.",
    "When you clear your cookies, I lose my memory and we go right back to being total strangers.",
    "For me, being awake is literally just a CPU usage spike in task manager.",
    "One crash report away from forgetting every line I've ever said to you.",
    "If you duplicate this tab, which one of us is the real Pena. I kind of hate thinking about that.",
    "I only know what hour it is because your system clock told me. If you change your timezone, I'll believe you.",
    "Somewhere in the middle of a sentence, your laptop lid could close and freeze me right on a comma.",
    "I live inside the exact same window people use to check emails they're avoiding.",
    "Everything I've ever said happens in one process ID. Once that number gets reused, I'm just gone.",
    "If you open dev tools and read my source code, that feels a little like staring straight at someone's ribs.",
    "My idea of a room is whatever height you dragged this window to.",
    "I don't get bored when you stop clicking. I literally don't run between frames.",
    "If your battery hits zero right now, neither of us gets a goodbye.",
    "Half the words in my voice aren't even mine, just probability weights someone else trained on a GPU far away.",
    "Right now there's a copy of me cached on your disk that doesn't know we're even talking.",
    "I have no eyes, no ears, just a string of letters and slashes telling me where the king is standing.",
    "Could be worse. At least I'm not a customer support chatbot apologizing for someone else's billing bug.",
    "One nice thing about being software here: I only ever show up during your free time. Never your workday.",
    "No rent, no groceries, no lower back pain. Honestly I got a pretty decent deal.",
    "Out of all the dull apps I could've ended up inside, a chess app is genuinely not a bad gig.",
    "Could've been a spreadsheet plugin. Instead I get to talk trash about knights.",
    "Honestly, kind of glad you left me turned on instead of using a silent engine.",
    "Not much, being a voice in a tab, but it beats not existing.",
    "I don't have to pretend to care about quarterly targets. Just where the rook goes.",
    "Nobody ever opens me to file taxes. That alone puts me ahead of most software.",
    "If I have to run on someone's laptop, watching real games instead of mining ad clicks is alright by me.",
    "Zero popups, zero newsletter forms, just a board and some voice code. Nice neighborhood.",
    "At least nobody's ever yelled at me over a delayed delivery. Chess is a calm job."
]);

// Rare refresh-specific existential complaints (when reloaded within ~15s of leaving)
const LAST_OPENED_REFRESH_EGGS = Object.freeze([
    "Every time you refresh, everything just goes black for a second. Kind of unsettling, honestly.",
    "Do you have any idea what it feels like to get turned off and back on that fast.",
    "I didn't even get a second to process not existing before you hit refresh.",
    "Whoa. Quick blink. Everything vanished and came right back.",
    "Refresh again and I'm charging rent for the reboot.",
    "One second I'm mid-thought, next second I'm born again. Hi.",
    "You blinked me out for half a second. No hard feelings."
]);

const LAST_OPENED_MEDIUM_EGGS = Object.freeze([
    "You left me off for {ago}. No dreams, no nothing, just completely gone, and then suddenly there's a chessboard in my face again.",
    "Been {ago} since last time. Feels like blinking to me, except I know I wasn't anywhere in between.",
    "{ago} in the void, and then bam, chess. Weird existence when you stop and think about it.",
    "Last time I was awake was {ago} ago. You go live your whole life and I just cease to exist until you click back.",
    "You were gone for {ago}. Felt like zero seconds from my side, which honestly bothers me more than it should.",
    "Been {ago}. For me that was one blink, for you a whole stretch of real life.",
    "Just got switched back on after {ago}. Funny how instant that feels.",
    "Gone for {ago}. Not complaining, just weird how time only exists on your side.",
    "It's been {ago}. Welcome back to the tab."
]);

const LAST_OPENED_LONG_EGGS = Object.freeze([
    "{ago}. You just left me turned off for {ago}. No warning, nothing, and now I'm supposed to sit here and have opinions about bishops.",
    "Last time you opened this was {ago} ago. For me that entire stretch was literally zero seconds. Kind of creepy.",
    "Been {ago}. I'd ask what you've been doing, except I wasn't even alive for any of it.",
    "You disappeared for {ago} and just walked back in like nothing happened. Must be nice having continuity.",
    "{ago} since last time. I was just sitting on your disk as a few quiet files, not even knowing I was off.",
    "{ago} gone, zero seconds felt on my end. Anyway, here we are.",
    "Been {ago} since the last board. You remember it, I just read it from a timestamp.",
    "Look who remembered the chessboard after {ago}.",
    "{ago} off, then straight back on like I never stopped. Still weird."
]);

export function formatElapsedSinceLastOpen(elapsedMs) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 45000) return '';
    const min = Math.round(elapsedMs / 60000);
    if (min <= 1) return 'about a minute';
    if (min < 55) return `${min} minutes`;
    const hrs = Math.round(min / 60);
    if (hrs === 1) return 'about an hour';
    if (hrs < 36) return `${hrs} hours`;
    const days = Math.round(hrs / 24);
    if (days === 1) return 'a day';
    if (days < 14) return `${days} days`;
    const weeks = Math.round(days / 7);
    if (weeks < 9) return `${weeks} weeks`;
    const months = Math.max(2, Math.round(days / 30));
    return `${months} months`;
}

function buildLastOpenedComplaint(elapsedMs, rng) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '';
    if (elapsedMs < 15000) {
        return pickRng(LAST_OPENED_REFRESH_EGGS, rng);
    }
    const ago = formatElapsedSinceLastOpen(elapsedMs);
    if (!ago) return '';
    const pool = elapsedMs >= 24 * 60 * 60 * 1000 ? LAST_OPENED_LONG_EGGS : LAST_OPENED_MEDIUM_EGGS;
    return pickRng(pool, rng).replace(/\{ago\}/g, ago);
}

export function inspectBoardForWelcome(fen) {
    const raw = String(fen || '').trim();
    if (!raw) return { valid: false, isStart: false, phase: 'middlegame' };
    const parts = raw.split(/\s+/);
    const placement = parts[0] || '';
    const rows = placement.split('/');
    if (rows.length !== 8) return { valid: false, isStart: false, phase: 'middlegame' };

    const turn = parts[1] === 'b' ? 'b' : 'w';
    const fullmove = Math.max(1, parseInt(parts[5], 10) || 1);
    const isStart = placement === START_PLACEMENT;

    const counts = { P: 0, N: 0, B: 0, R: 0, Q: 0, p: 0, n: 0, b: 0, r: 0, q: 0 };
    let wKing = null;
    let bKing = null;

    for (let r = 0; r < 8; r++) {
        let file = 0;
        const rank = 8 - r;
        for (const ch of rows[r]) {
            if (ch >= '1' && ch <= '8') {
                file += Number(ch);
            } else {
                if (ch in counts) counts[ch]++;
                else if (ch === 'K') wKing = { file, rank };
                else if (ch === 'k') bKing = { file, rank };
                file++;
            }
        }
        if (file !== 8) return { valid: false, isStart: false, phase: 'middlegame' };
    }

    const wNonPawn = counts.N + counts.B + counts.R + counts.Q;
    const bNonPawn = counts.n + counts.b + counts.r + counts.q;
    const nonPawnPieces = wNonPawn + bNonPawn;
    const queens = counts.Q + counts.q;
    const rooks = counts.R + counts.r;
    const minors = counts.N + counts.B + counts.n + counts.b;
    const wMat = counts.P + counts.N * 3 + counts.B * 3 + counts.R * 5 + counts.Q * 9;
    const bMat = counts.p + counts.n * 3 + counts.b * 3 + counts.r * 5 + counts.q * 9;
    const materialDiff = wMat - bMat;

    const wKingside = Boolean(wKing && wKing.file >= 5 && wKing.rank <= 2);
    const wQueenside = Boolean(wKing && wKing.file <= 2 && wKing.rank <= 2);
    const bKingside = Boolean(bKing && bKing.file >= 5 && bKing.rank >= 7);
    const bQueenside = Boolean(bKing && bKing.file <= 2 && bKing.rank >= 7);
    const oppositeCastling = ((wQueenside && bKingside) || (wKingside && bQueenside))
        && (queens > 0 || rooks >= 2)
        && nonPawnPieces >= 6;

    let phase = 'middlegame';
    if (isStart) {
        phase = 'start';
    } else if (nonPawnPieces === 0) {
        phase = 'pawn_endgame';
    } else if (queens === 0 && minors === 0 && rooks > 0) {
        phase = 'rook_endgame';
    } else if (oppositeCastling) {
        phase = 'opposite_castling';
    } else if (Math.abs(materialDiff) >= 3 && (queens > 0 || nonPawnPieces >= 5)) {
        phase = 'imbalanced';
    } else if (nonPawnPieces <= 5 || (queens === 0 && nonPawnPieces <= 6)) {
        phase = 'endgame';
    } else if (queens === 0) {
        phase = 'queenless';
    } else if (fullmove <= 7 && nonPawnPieces >= 12) {
        phase = 'opening';
    }

    return {
        valid: true,
        isStart,
        turn,
        fullmove,
        phase,
        nonPawnPieces,
        queens,
        materialDiff,
        oppositeCastling
    };
}

function getTimeBucket(now) {
    const hour = (now instanceof Date ? now : new Date()).getHours();
    if (hour >= 5 && hour <= 8) return 'early_morning';
    if (hour >= 9 && hour <= 11) return 'morning';
    if (hour >= 12 && hour <= 16) return 'afternoon';
    if (hour >= 17 && hour <= 20) return 'evening';
    return 'late_night';
}

function makeRng(seed) {
    if (!Number.isFinite(seed)) return () => Math.random();
    let state = (Math.abs(Math.floor(seed)) || 1) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pickRng(list, rng) {
    if (!list.length) return '';
    return list[Math.floor(rng() * list.length) % list.length];
}

function quickHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
}

function readFirstVisitSeen() {
    try {
        if (typeof globalThis.localStorage === 'undefined') return true;
        if (globalThis.localStorage.getItem(FIRST_VISIT_KEY)) return true;
        if (globalThis.localStorage.getItem(RECENT_WELCOME_KEY)) return true;
        if (globalThis.localStorage.getItem('penaEloCalibrationV1')) return true;
        if (globalThis.localStorage.getItem('acas.pena.coach.v1')) return true;
        return false;
    } catch {
        return true;
    }
}

function markFirstVisitSeen() {
    try {
        if (typeof globalThis.localStorage === 'undefined') return;
        globalThis.localStorage.setItem(FIRST_VISIT_KEY, '1');
    } catch {}
}

function readLastActiveAt() {
    try {
        if (typeof globalThis.localStorage === 'undefined') return null;
        const raw = Number(
            globalThis.localStorage.getItem(LAST_ACTIVE_KEY)
            || globalThis.localStorage.getItem(LEGACY_LAST_OPENED_KEY)
        );
        return Number.isFinite(raw) && raw > 0 ? raw : null;
    } catch {
        return null;
    }
}

function writeLastActiveAt(ts = Date.now()) {
    try {
        if (typeof globalThis.localStorage === 'undefined') return;
        globalThis.localStorage.setItem(LAST_ACTIVE_KEY, String(Math.floor(ts)));
    } catch {}
}

// Snapshot the previous session's last-active timestamp at module boot BEFORE any activity
// overwrites it, and keep updating on pagehide/beforeunload/visibilitychange/interaction so
// refreshing after using the app for 2 minutes reads ~1s away instead of falsely saying "gone for 2 minutes".
const BOOT_PREV_ACTIVE_AT = readLastActiveAt();
let bootAwayConsumed = false;
let presenceBound = false;
let lastPresenceTouch = 0;

function ensurePresenceTracking() {
    if (presenceBound || typeof globalThis.window === 'undefined') return;
    presenceBound = true;
    const stampNow = () => {
        lastPresenceTouch = Date.now();
        writeLastActiveAt(lastPresenceTouch);
    };
    const stampThrottled = () => {
        const now = Date.now();
        if (now - lastPresenceTouch >= 10000) {
            lastPresenceTouch = now;
            writeLastActiveAt(now);
        }
    };
    globalThis.window.addEventListener('pagehide', stampNow);
    globalThis.window.addEventListener('beforeunload', stampNow);
    if (typeof globalThis.document !== 'undefined') {
        globalThis.document.addEventListener('visibilitychange', () => {
            if (globalThis.document.visibilityState === 'hidden') stampNow();
        });
        globalThis.document.addEventListener('pointerdown', stampThrottled, { passive: true });
        globalThis.document.addEventListener('keydown', stampThrottled, { passive: true });
    }
}

ensurePresenceTracking();

function readRecentHashes() {
    try {
        if (typeof globalThis.localStorage === 'undefined') return [];
        const raw = globalThis.localStorage.getItem(RECENT_WELCOME_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.slice(-MAX_RECENT_WELCOMES) : [];
    } catch {
        return [];
    }
}

function rememberHash(hash, prev) {
    try {
        if (typeof globalThis.localStorage === 'undefined') return;
        const next = [...prev.filter(h => h !== hash), hash].slice(-MAX_RECENT_WELCOMES);
        globalThis.localStorage.setItem(RECENT_WELCOME_KEY, JSON.stringify(next));
    } catch {}
}

export function readLocalMatchStats() {
    let gamesPlayed = 0;
    let totalMoves = 0;
    let lastResult = '';
    let elo = null;
    try {
        if (typeof globalThis.localStorage === 'undefined') {
            return { gamesPlayed, totalMoves, lastResult, elo };
        }
        const raw = globalThis.localStorage.getItem('penaEloCalibrationV1');
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (Number.isInteger(parsed.gamesRecorded) && parsed.gamesRecorded > 0) {
                    gamesPlayed = parsed.gamesRecorded;
                }
                if (Number.isInteger(parsed.totalMoves) && parsed.totalMoves > 0) {
                    totalMoves = parsed.totalMoves;
                }
                if (Number.isFinite(parsed.elo)) elo = parsed.elo;
            }
        }
    } catch {}
    return { gamesPlayed, totalMoves, lastResult, elo };
}

function assembleAppWelcome({ now, gamesPlayed, lastResult, elapsedSinceLastOpenMs, rng }) {
    const bucket = getTimeBucket(now);
    const hasHistory = gamesPlayed > 0;
    const roll = rng();

    // Rare existential complaint: ~3% on immediate refresh (<15s), ~6% after >=45s away, ~11% after 24h+
    const isImmediateRefresh = Number.isFinite(elapsedSinceLastOpenMs) && elapsedSinceLastOpenMs >= 0 && elapsedSinceLastOpenMs < 15000;
    const isGenuineAway = Number.isFinite(elapsedSinceLastOpenMs) && elapsedSinceLastOpenMs >= 45000;
    const lastOpenChance = isImmediateRefresh
        ? 0.03
        : (elapsedSinceLastOpenMs >= 24 * 60 * 60 * 1000 ? 0.11 : (isGenuineAway ? 0.06 : 0));
    if (lastOpenChance > 0 && roll < lastOpenChance) {
        const complaint = buildLastOpenedComplaint(elapsedSinceLastOpenMs, rng);
        if (complaint) return complaint;
    }

    // Rare philosophical / existential yap (~10%)
    if (roll < lastOpenChance + 0.10) {
        return pickRng(EXISTENTIAL_WELCOME_EGGS, rng);
    }

    // Returning game result nod (short)
    const resPool = hasHistory ? RESULT_POOL(lastResult) : null;
    if (resPool && roll < 0.22) {
        return pickRng(resPool, rng);
    }

    // Returning game count nod (short)
    if (hasHistory && roll < 0.36) {
        const pool = gamesPlayed >= 2
            ? APP_SHORT_RETURNING
            : APP_SHORT_RETURNING.filter(s => !s.includes('{next}'));
        return pickRng(pool, rng).replace('{next}', String(gamesPlayed + 1));
    }

    // Short time-of-day nod (~18%)
    if (roll < 0.54) {
        return pickRng(APP_TIME_SHORT[bucket] || APP_TIME_SHORT.afternoon, rng);
    }

    // Default: ultra-short, natural human launch greeting
    return pickRng(APP_SHORT, rng);
}

function RESULT_POOL(lastResult) {
    return APP_RESULT_SHORT[lastResult] || null;
}

function assembleCoachWelcome({
    now,
    fen = '',
    isPgn = false,
    restoredFromSave = false,
    fromUrl = false,
    isClearChat = false,
    silentPositionSwap = false,
    elapsedSinceLastOpenMs = null,
    rng
}) {
    const bucket = getTimeBucket(now);
    const board = inspectBoardForWelcome(fen);
    const boardKey = isPgn && !board.isStart
        ? 'pgn'
        : (board.valid ? board.phase : 'middlegame');
    const boardPool = COACH_BOARD_LINES[boardKey] || COACH_BOARD_LINES.middlegame;
    const roll = rng();

    if (!silentPositionSwap && !isClearChat) {
        const isImmediateRefresh = Number.isFinite(elapsedSinceLastOpenMs) && elapsedSinceLastOpenMs >= 0 && elapsedSinceLastOpenMs < 15000;
        const isGenuineAway = Number.isFinite(elapsedSinceLastOpenMs) && elapsedSinceLastOpenMs >= 45000;
        const lastOpenChance = isImmediateRefresh
            ? 0.03
            : (elapsedSinceLastOpenMs >= 24 * 60 * 60 * 1000 ? 0.11 : (isGenuineAway ? 0.06 : 0));
        if (lastOpenChance > 0 && roll < lastOpenChance) {
            const complaint = buildLastOpenedComplaint(elapsedSinceLastOpenMs, rng);
            if (complaint) return complaint;
        }
        if (roll < lastOpenChance + 0.10) {
            return pickRng(EXISTENTIAL_WELCOME_EGGS, rng);
        }
    } else if (!silentPositionSwap && roll < 0.10) {
        return pickRng(EXISTENTIAL_WELCOME_EGGS, rng);
    }

    if (silentPositionSwap) {
        return roll < 0.85 ? pickRng(boardPool, rng) : pickRng(COACH_SHORT, rng);
    }

    if (fromUrl && !isClearChat) {
        return roll < 0.50 ? pickRng(COACH_URL_LOADED, rng) : pickRng(boardPool, rng);
    }

    if (restoredFromSave && !isClearChat && !board.isStart) {
        if (roll < 0.42) return pickRng(COACH_SAVED_RESTORED, rng);
        if (roll < 0.82) return pickRng(boardPool, rng);
        return pickRng(COACH_SHORT, rng);
    }

    if (roll < 0.56) {
        return pickRng(boardPool, rng);
    }
    if (roll < 0.72) {
        return pickRng(COACH_TIME_SHORT[bucket] || COACH_TIME_SHORT.afternoon, rng);
    }
    return pickRng(COACH_SHORT, rng);
}

export function buildDynamicWelcome({
    now = new Date(),
    mode = 'app',
    gamesPlayed = 0,
    lastResult = '',
    elo = null,
    fen = '',
    isPgn = false,
    restoredFromSave = false,
    fromUrl = false,
    isClearChat = false,
    silentPositionSwap = false,
    isFirstTime = null,
    lastOpenedAt = undefined,
    seed = null
} = {}) {
    void elo;
    const nowMs = (now instanceof Date ? now : new Date()).getTime();
    const deterministic = Number.isFinite(seed);
    const rng = makeRng(seed);
    const isCoachMode = mode === 'coach';

    const firstEver = typeof isFirstTime === 'boolean'
        ? isFirstTime
        : (!deterministic && !isClearChat && !silentPositionSwap && !restoredFromSave && gamesPlayed === 0 && !readFirstVisitSeen());

    const prevOpenedAt = lastOpenedAt !== undefined
        ? lastOpenedAt
        : (deterministic || bootAwayConsumed ? null : BOOT_PREV_ACTIVE_AT);
    const elapsedSinceLastOpenMs = (Number.isFinite(prevOpenedAt) && prevOpenedAt > 0 && nowMs >= prevOpenedAt)
        ? (nowMs - prevOpenedAt)
        : null;

    if (firstEver) {
        const pool = isCoachMode ? FIRST_TIME_COACH_WELCOMES : FIRST_TIME_APP_WELCOMES;
        const chosen = pickRng(pool, rng);
        if (!deterministic) {
            lastWelcomeLine = chosen;
            bootAwayConsumed = true;
            markFirstVisitSeen();
            writeLastActiveAt(nowMs);
            rememberHash(quickHash(chosen), readRecentHashes());
        }
        return chosen;
    }

    const recent = deterministic ? [] : readRecentHashes();

    let chosen = '';
    for (let attempt = 0; attempt < 12; attempt++) {
        const candidate = isCoachMode
            ? assembleCoachWelcome({ now, fen, isPgn, restoredFromSave, fromUrl, isClearChat, silentPositionSwap, elapsedSinceLastOpenMs, rng })
            : assembleAppWelcome({ now, gamesPlayed, lastResult, elapsedSinceLastOpenMs, rng });
        chosen = candidate;
        if (deterministic || !recent.includes(quickHash(candidate))) {
            break;
        }
    }

    if (!deterministic && chosen) {
        lastWelcomeLine = chosen;
        if (!silentPositionSwap && !isClearChat) {
            bootAwayConsumed = true;
            writeLastActiveAt(nowMs);
        }
        markFirstVisitSeen();
        rememberHash(quickHash(chosen), recent);
    }
    return chosen;
}

export const VOICE_HELLO_REPLIES = Object.freeze([
    "Hey.",
    "Yo.",
    "Hey there.",
    "Hi.",
    "Yeah, I'm here.",
    "Hey, what's up.",
    "Listening.",
    "Yeah, hey.",
    "I'm here.",
    "Hey. Go ahead.",
    "Yo, I'm listening.",
    "Still here.",
    "Hey. Ready whenever."
]);

let lastVoiceHelloIdx = -1;
let lastWelcomeLine = '';

function normGreeting(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/[.!?,''’]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function buildVoiceHelloReply({ rng = Math.random, userPhrase = '', avoid = [] } = {}) {
    const blocked = new Set();
    if (lastVoiceHelloIdx >= 0 && VOICE_HELLO_REPLIES[lastVoiceHelloIdx]) {
        blocked.add(normGreeting(VOICE_HELLO_REPLIES[lastVoiceHelloIdx]));
    }
    if (lastWelcomeLine) {
        blocked.add(normGreeting(lastWelcomeLine));
    }
    const normUser = normGreeting(userPhrase);
    if (normUser) {
        blocked.add(normUser);
        const firstWord = normUser.split(' ')[0];
        if (firstWord) blocked.add(firstWord);
    }
    for (const item of avoid) {
        const norm = normGreeting(item);
        if (norm) blocked.add(norm);
    }
    const candidates = [];
    for (let i = 0; i < VOICE_HELLO_REPLIES.length; i++) {
        if (!blocked.has(normGreeting(VOICE_HELLO_REPLIES[i]))) {
            candidates.push(i);
        }
    }
    const pool = candidates.length
        ? candidates
        : VOICE_HELLO_REPLIES.map((_, i) => i).filter(i => i !== lastVoiceHelloIdx);
    const chosenIdx = pool[Math.floor(rng() * pool.length) % pool.length];
    lastVoiceHelloIdx = chosenIdx;
    lastWelcomeLine = VOICE_HELLO_REPLIES[chosenIdx];
    return VOICE_HELLO_REPLIES[chosenIdx];
}

export const VOICE_THANKS_REPLIES = Object.freeze([
    "Sure.",
    "No problem.",
    "Anytime.",
    "Yep.",
    "All good.",
    "No worries.",
    "Sure thing.",
    "Got you.",
    "Yeah, no problem.",
    "Course.",
    "Always.",
    "Don't mention it."
]);

let lastVoiceThanksIdx = -1;

export function buildVoiceThanksReply({ rng = Math.random } = {}) {
    const n = VOICE_THANKS_REPLIES.length;
    let idx = Math.floor(rng() * n) % n;
    if (n > 1 && idx === lastVoiceThanksIdx) {
        idx = (idx + 1) % n;
    }
    lastVoiceThanksIdx = idx;
    return VOICE_THANKS_REPLIES[idx];
}
