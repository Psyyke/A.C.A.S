/**
 * Large, curated pool of deadpan-friendly automatic coaching alerts & reactions
 * tuned specifically for Pena's calm, neutral Finnish Rally English delivery.
 *
 * Design rules:
 * - Zero em dashes, zero middle dots, zero vague filler ("improve your pieces").
 * - Mix of formal club-coach, casual/informal, dry-wit, and understated GothamChess-style lines.
 * - Every line sounds natural when spoken neutrally (no forced hype or exclamation spam).
 * - Per-category Fisher-Yates shuffle deck prevents hearing repeats across long sessions.
 */

export const QUIET_WATCH_AUTO_ALERTS = Object.freeze([
    // Calm / classic club coach
    'Careful now.',
    'Hold on, look closely here.',
    'Tricky move from them.',
    'Pause a second on this one.',
    'Watch their last move.',
    'Easy to slip right here.',
    'Something just shifted.',
    'Take a beat here.',
    'Slow down for this move.',
    'Give this position a second look.',
    'Stay alert here.',
    'Do not rush this one.',
    'Check what just changed on the board.',
    'Worth taking a moment here.',
    'Keep your eyes open on this turn.',
    'Look carefully before you move.',
    'Quiet move, sharp position.',
    'There is a point behind that move.',
    'Take a quick look around the board.',
    'Do not play on autopilot here.',
    'Check all their ideas first.',
    'Stay sharp on this turn.',
    'Think twice before clicking.',
    'Good moment to double check.',
    'There is more going on here than it looks.',
    'Read their last move carefully.',
    'Subtle move from them.',
    'Small change, big difference.',
    'Check what that move just opened up.',
    'Worth pausing for five seconds here.',

    // Casual / informal / dry club banter
    'Hang on a second.',
    'Wait a minute here.',
    'Not so fast.',
    'Hold up, check the board.',
    'Slow down a bit here.',
    'Easy there, take a look.',
    'Alright, pay attention on this one.',
    'Let us see what they are up to.',
    'That move looks quiet, maybe too quiet.',
    'Hold on, something is brewing.',
    'Do not blink right here.',
    'Check the whole board first.',
    'Wait, look at what they just aimed at.',
    'Okay, no autopilot from here.',
    'Take a breath and scan the board.',
    'Looks innocent, probably is not.',
    'Time to wake up a bit here.',
    'Wait a second, read that again.',
    'Stay focused on this turn.',
    'Let us not walk into anything.',
    'Hold on, check the details.',
    'That one deserves a real look.',
    'Pause and check for traps.',
    'No rushing this one.',
    'Check what just got loosened.',
    'Take it slow right here.',
    'Let us check what they actually want.',
    'Easy moment to get careless.',
    'Stay switched on.',
    'Give that move a proper check.',

    // Understated GothamChess-style / dry wit (sounds great said neutrally)
    'Hold everything.',
    'Okay, we have a game now.',
    'Interesting choice from them.',
    'Alright, what are they cooking here.',
    'Wait a second, look at that move.',
    'Spicy little move from them.',
    'Okay, now it gets interesting.',
    'They are definitely up to something.',
    'Sneaky move, check it carefully.',
    'Alright, time to actually calculate.',
    'Bold move from them, look closely.',
    'Okay, do not ignore that.',
    'Plot twist, look at the board.',
    'Hold the phone for a second.',
    'Wait, what is their idea there.',
    'They just turned up the heat a notch.',
    'Alright, respect that move and check it.',
    'Suspiciously quiet move.',
    'Let us see if they are bluffing.',
    'Okay, eyes on the board now.',
    'That move has teeth if you ignore it.',
    'Careful, there might be a trick hiding here.',
    'They are setting something up.',
    'Alright, sharp moment coming up.',
    'Do not let them get away with a cheap one.',
    'Wait, check the tactics before anything else.',
    'Okay, things just got real.',
    'Look closely, that is not a random move.',
    'Good time to check checks, captures, and threats.',
    'Stay calm and check their plan.',
    'Hold on, smell a trap here.',
    'Wait a second, something feels off about that move.',
    'Alright, hands off the mouse for two seconds.',
    'Let us see what they are aiming at.',
    'Quiet on the surface, sharp underneath.'
]);

export const STEADY_PLAYER_AUTO_ALERTS = Object.freeze([
    // Ultra-short (1-3 words), crystal-clear, never distracting or confusing
    'Solid.',
    'Clean.',
    'Steady.',
    'Sound.',
    'Tidy.',
    'Smooth.',
    'Nice.',
    'Crisp.',
    'Good.',
    'Calm.',
    'Sharp.',
    'Sensible.',
    'Composed.',
    'Solid move.',
    'Clean move.',
    'Good move.',
    'Nice move.',
    'Sound move.',
    'Tidy move.',
    'Calm move.',
    'Crisp move.',
    'Smart move.',
    'Healthy move.',
    'Safe move.',
    'Strong move.',
    'Active move.',
    'Useful move.',
    'Practical move.',
    'Logical move.',
    'Natural move.',
    'Accurate move.',
    'Disciplined move.',
    'Steady play.',
    'Clean chess.',
    'Solid chess.',
    'Good chess.',
    'Calm play.',
    'Sound play.',
    'Tight play.',
    'Balanced play.',
    'Proper chess.',
    'Honest chess.',
    'Quietly strong.',
    'Looks steady.',
    'Looks solid.',
    'Looks clean.',
    'Looks good.',
    'Looks sound.',
    'Holds well.',
    'Holds cleanly.',
    'All good.',
    'All solid.',
    'All clear.',
    'No issues.',
    'No complaints.',
    'No problems.',
    'Zero drama.',
    'Good pace.',
    'Good rhythm.',
    'Good tempo.',
    'Good call.',
    'Good choice.',
    'Good judgment.',
    'Good restraint.',
    'Good discipline.',
    'Good stuff.',
    'Sensible choice.',
    'Sound choice.',
    'Clean work.',
    'Nice control.',
    'Nice tempo.',
    'Nice pace.',
    'Well played.',
    'Well handled.',
    'Solidly played.',
    'Very tidy.',
    'Very clean.',
    'Very solid.',
    'Very playable.',
    'Very reasonable.',
    'Solid enough.',
    'Fair enough.',
    'Locked in.',
    'On track.',
    'Textbook.',
    'Works well.',
    'Works cleanly.',
    'Fits nicely.',
    'Nice and solid.',
    'Nice and clean.',
    'Nice and calm.',
    'Clean and tidy.',
    'Calm and steady.',
    'Smart and simple.',
    'Simple and clean.',
    'Yep, solid.',
    'Yep, clean.',
    'Not bad.',
    'Clean enough.',
    'All in order.'
]);

export const OPP_BLUNDER_HIDDEN_ALERTS = Object.freeze([
    // Classic / neutral
    'Wait, they just slipped up. Look for the punish.',
    'Hold on, that last move looks loose.',
    'They may have left something hanging there.',
    'Look closely, they just gave you an opening.',
    'Pause right here. They just made a real mistake.',
    'Check the board carefully, they just dropped their guard.',
    'Something on their side is vulnerable now.',
    'Take your time here, there is a concrete punish.',
    'They just handed you a tactical chance.',
    'Scan their pieces closely, something is undefended.',
    'Hold on, that move just created a big target.',
    'Look at checks and captures right now.',
    'They just gave you a serious opportunity.',
    'Stop and calculate, they slipped up.',
    'Check what their last move stopped defending.',
    'There is a strong punish on the board right now.',
    'Look carefully, that move has a big flaw.',
    'Take a moment, you can punish that.',
    'Check every forcing move here.',
    'They just left a key square or piece unguarded.',
    'Slow down and find the refutation.',
    'That move just swung the position in your favor.',
    'Look for the sharpest reply right here.',
    'They missed something tactical on that turn.',
    'Check if one of their pieces is loose right now.',

    // Casual / informal
    'Wait a second, they just opened a door.',
    'Hold on, check what they just left sitting there.',
    'Uh oh for them. Look closely.',
    'Hang on, that move looks very suspicious.',
    'Check the board, they may have just gifted you something.',
    'Wait, is something hanging for them right now.',
    'Take a good look, they just made a slip.',
    'Alright, slow down and grab the punish.',
    'They just got careless. Look closely.',
    'Hold everything, check their last move.',
    'Something just went loose on their side.',
    'Wait a minute, you might have a big shot here.',
    "Don't miss this one, look carefully.",
    'They just left a piece or tactic wide open.',
    'Check the forcing moves, they slipped.',
    'Hold up, they just gave you a chance.',
    'Pause and look for the cleanest punish.',
    'That move looks way too greedy from them.',
    'Look closely, you can make them pay for that.',
    'Take five seconds here, there is a gift on the board.',

    // Dry GothamChess-style / understated wit
    'Hold on, did they just allow that.',
    'Wait a second, can they actually do that.',
    'Alright, punish time. Look closely.',
    'Ooh, they might regret that one.',
    'Free material alert, scan the board.',
    'Wait, did they forget what was defending that.',
    'Okay, stop everything and check captures.',
    'Big mistake from them, find the killer move.',
    'They just walked right into a tactic.',
    'Look closely, that move breaks the rules of safety.',
    'Wait a minute, they just dropped the ball.',
    'Alright, put on the tactics hat right now.',
    'Oh, that is loose. Find the punish.',
    'They just left the front door wide open.',
    'Check the board, they just gave away a tactic.',
    'Wait, is that actually legal for them to survive.',
    'Bold choice from them, now punish it.',
    'Okay, cash in on that slip.',
    'They just gave you the initiative, find the shot.',
    'Hold on, that one looks like a blunder.',
    'Look closely, there is a clean shot waiting.',
    'Wait, check what just became unprotected.',
    'Alright, time to make them pay.',
    'They missed a tactic there, look for it.',
    'Take a deep breath and find the winning shot.'
]);

export const OPP_BLUNDER_LEAD_INS = Object.freeze([
    'They just slipped up.',
    'Wait, they just slipped up.',
    'Hold on, they just left an opening.',
    'Big slip from them.',
    'Alright, punish time.',
    'They just dropped their guard.',
    'Hold everything, they missed a tactic.',
    'That last move is loose.',
    'They just handed you a chance.',
    'Clean punish right here.',
    'Wait a second, they just gave you a shot.',
    'Ooh, they might regret that one.',
    'They left the door wide open.',
    'That move backfires on them.',
    'Big opportunity right here.',
    'They just walked into a tactic.',
    'Hold on, you can punish that immediately.',
    'Nice gift from them.',
    'That one is a real mistake.',
    'Look closely, they just blundered.',
    'They missed a sharp reply there.',
    'Time to cash in.',
    'Wait, they cannot get away with that.',
    'They just gave you the initiative.',
    'Good chance to strike right now.',
    'That leaves them exposed.',
    'Hold up, they just dropped something.',
    'They got careless on that move.',
    'Sharp punish available here.',
    'They just gave you a clean target.',
    'Alright, make them pay for that.',
    'Wait a minute, that move hangs.',
    'They overlooked a tactic there.',
    'That one hurts them right away.',
    'Clean opening for you here.',
    'They just handed over the advantage.',
    'You can punish that on the spot.',
    'Hold on, look at that slip.',
    'They just gave away too much.',
    'Instant punish on the board.'
]);

export const THREAT_LEAD_INS = Object.freeze([
    'Watch out,',
    'Careful,',
    'Heads up,',
    'Hold on,',
    'Wait,',
    'Alert here,',
    'Look out,',
    'Easy there,',
    'Stop and check,',
    'Red flag here,',
    'Pay attention,',
    'Careful now,',
    'Hold everything,',
    'Wait a second,',
    'Danger on the board,',
    'First things first,',
    'Do not miss this,',
    'Stay sharp,',
    'Pause right here,',
    'Check this first,',
    'Urgent one,',
    'Quick warning,',
    'Hold up,',
    'Slow down,',
    'Watch closely,',
    'Be careful here,',
    'Not so fast,',
    'Eyes open,',
    'Check the threat first,',
    'Wait a minute,'
]);

export const BLUNDER_OPENERS = Object.freeze([
    'Careful,',
    'Watch out,',
    'Hold on,',
    'Wait,',
    'Ooh, careful,',
    'Easy there,',
    'Heads up,',
    'Not quite,',
    'Troubled waters,',
    'Careful there,',
    'Hang on,',
    'Wait a second,',
    'Rough spot,',
    'Watch that one,',
    'Slow down,',
    'Hold up,',
    'Tricky slip,',
    'Oof, careful,',
    'That one is risky,',
    'Be careful there,',
    'Wait a minute,',
    'Look closely,',
    'Danger there,',
    'Small slip,',
    'Check that again,'
]);

export const SHOCKING_BLUNDER_OPENERS = Object.freeze([
    'Ouch, take a breath. That one stings, but you are still in the fight.',
    'Rough break. Shake it off, there is still plenty of chess left.',
    'Okay, that one hurt, no sugarcoating it. Take a breath and keep playing.',
    'Happens to everyone, even grandmasters. Reset and stay in the game.',
    'Oof, tough slip. Do not tilt, make them work to convert it.',
    'That one stings a bit. Slow down for a second and keep fighting.',
    'Bad bump in the road. Eyes forward, games turn around all the time.',
    'Ouch, painful drop. Take a breath and keep making practical problems.',
    'Tough moment. Do not resign in your head, keep playing solid moves.',
    'Alright, that was a big slip. Dust it off and stay composed.',
    'Painful one. Take two seconds, reset your brain, and keep battling.',
    'Well, that did not go to plan. Stay calm and make them prove it.',
    'Oof, that hurts. Shake it off right now and protect what is left.',
    'Rough turn. Keep your head cool and look for counterplay.',
    'Okay, deep breath. One blunder does not mean you stop thinking.',
    'Stings, I know. Stay calm and complicate things if you can.',
    'Tough break there. Reset on the next move and stay stubborn.',
    'Ooh, that was costly. No panic, just focus on the next solid move.',
    'Not ideal at all. Take a beat, stay calm, and keep fighting.',
    'Alright, absorb the hit and stay steady. Plenty of traps left in chess.',
    'Hard one to swallow. Keep your composure and make them earn the point.',
    'Oof, big drop. Shake it off, play smart, and wait for their mistake.',
    'That went sideways fast. Slow down and stabilize first.',
    'Ouch, rough slip. Keep cool, opponents blunder winning positions too.',
    'Tough loss of material there. Breathe, reset, and stay in the fight.'
]);

export const CLUTCH_COMEBACK_OPENERS = Object.freeze([
    'Nice find',
    'Clutch defense',
    'Sharp eyes',
    'Great spot',
    'Clean save',
    'Cold-blooded defense',
    'Right on time',
    'Well spotted',
    'Good catch',
    'Smart resource',
    'Ice in the veins',
    'Huge save',
    'Solid survival',
    'Sharp resource',
    'Great composure',
    'Way to stay alive',
    'Clean calculation',
    'Nailed it',
    'Strong find',
    'Big defensive find',
    'Clutch move',
    'Well read',
    'Steady under pressure',
    'Excellent catch',
    'Just in time'
]);

// Per-pool Fisher-Yates shuffle decks so a player cycles through the entire pool
// before hearing a repeat, even across hundreds of moves.
const shuffleDecks = new Map();

function seededRandom(seed) {
    let x = (seed >>> 0) || 0x9e3779b9;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
}

function createShuffledDeck(length, seedBase) {
    const indices = Array.from({ length }, (_, i) => i);
    let state = (seedBase >>> 0) ^ (Date.now() & 0xffffffff) ^ (Math.floor(Math.random() * 0xffffffff));
    for (let i = indices.length - 1; i > 0; i--) {
        state = Math.imul(state ^ 0x85ebca6b, 0xc2b2ae35) >>> 0;
        const j = Math.floor(seededRandom(state + i) * (i + 1));
        const tmp = indices[i];
        indices[i] = indices[j];
        indices[j] = tmp;
    }
    return indices;
}

function recentNormalizedSet(brief) {
    const recentRaw = Array.isArray(brief?.recentCoachMessages) ? brief.recentCoachMessages : [];
    const out = [];
    for (const item of recentRaw) {
        const text = typeof item === 'string' ? item : String(item?.text || '');
        const low = text.trim().toLowerCase();
        if (low) out.push(low);
    }
    return out;
}

function hashSeed(str) {
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

/**
 * Picks a fresh, non-repeating line from a named alert pool using a per-pool
 * Fisher-Yates shuffle deck + recentCoachMessages collision guard.
 *
 * When `deterministic` is true (or `fen` is passed with no session deck desired),
 * still rotates cleanly across different FENs and avoids anything in `recentCoachMessages`.
 */
export function pickAutoAlert(poolName, pool, brief = null, fen = '') {
    if (!Array.isArray(pool) || !pool.length) return '';
    const recentTexts = recentNormalizedSet(brief);
    const key = String(poolName || 'default');
    const seed = hashSeed(`${key}|${fen}|${brief?.playedMove?.san || ''}|${recentTexts.length}`);

    let deck = shuffleDecks.get(key);
    if (!deck || deck.length === 0) {
        deck = createShuffledDeck(pool.length, seed);
        shuffleDecks.set(key, deck);
    }

    // Try to pop a candidate from the shuffle deck that is not in recentCoachMessages
    for (let tries = 0; tries < deck.length; tries++) {
        const idx = deck.pop();
        const candidate = pool[idx];
        const low = candidate.toLowerCase();
        if (!recentTexts.some(r => r === low || r.includes(low))) {
            return candidate;
        }
        // Put collided recent item back at the front so it's delayed as long as possible
        deck.unshift(idx);
    }

    // If entire remaining deck was in recentTexts, build a fresh deck and pick first non-recent
    const fresh = createShuffledDeck(pool.length, seed ^ 0x27d4eb2d);
    shuffleDecks.set(key, fresh);
    for (let i = fresh.length - 1; i >= 0; i--) {
        const candidate = pool[fresh[i]];
        const low = candidate.toLowerCase();
        if (!recentTexts.some(r => r === low || r.includes(low))) {
            fresh.splice(i, 1);
            return candidate;
        }
    }
    return pool[fresh.pop() ?? (seed % pool.length)];
}

export function resetAutoAlertDecks() {
    shuffleDecks.clear();
}

export function getAutoAlertStats() {
    const pools = {
        quietWatch: QUIET_WATCH_AUTO_ALERTS.length,
        steadyPlayer: STEADY_PLAYER_AUTO_ALERTS.length,
        oppBlunderHidden: OPP_BLUNDER_HIDDEN_ALERTS.length,
        oppBlunderLeadIns: OPP_BLUNDER_LEAD_INS.length,
        threatLeadIns: THREAT_LEAD_INS.length,
        blunderOpeners: BLUNDER_OPENERS.length,
        shockingBlunderOpeners: SHOCKING_BLUNDER_OPENERS.length,
        clutchComebackOpeners: CLUTCH_COMEBACK_OPENERS.length
    };
    const total = Object.values(pools).reduce((a, b) => a + b, 0);
    return { pools, total };
}
