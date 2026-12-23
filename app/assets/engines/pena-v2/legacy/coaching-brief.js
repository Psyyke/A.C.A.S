// Unified Coaching Brief and value gate for Pena.
// Combines causal-why, dialogue-state, pedagogy-knowledge, game-arc, emotional-state,
// coaching-policy, and loop-guard into a compact structured brief for deterministic coaching output.

import { Chess } from '../../libraries/chessjs/chess.js';
import { relativePins, pinAwareSee } from '../binprop-chess.js';
import { attacksFrom } from '../thought-questions.js';
import { selectPedagogyAngle, normalizeEloBand, calibrateEloRegisterText } from './pedagogy-knowledge.js';
import { detectGamePhase } from '../game-arc.js';
import { inferEmotionalState } from './emotional-state.js';
import { resolveRevealPolicy, shouldHideMoves, hideMoveSuggestions } from './coaching-policy.js';
import { detectRepetitionOrDump } from './loop-guard.js';
import { findPlayedMove } from './questions.js';
import { chessTruthViolations, extractRecommendedMoves } from './chess-truth-gate.js';
import { analyzeStrategicConcepts, analyzeProphylaxis } from './strategic-concepts.js';
import { isExplicitRayCheckQuestion } from './dialogue-state.js';
import { composeWarmCoachingReply } from './human-voice-composer.js';
import {
    QUIET_WATCH_AUTO_ALERTS,
    STEADY_PLAYER_AUTO_ALERTS,
    OPP_BLUNDER_HIDDEN_ALERTS,
    OPP_BLUNDER_LEAD_INS,
    THREAT_LEAD_INS,
    BLUNDER_OPENERS,
    SHOCKING_BLUNDER_OPENERS,
    CLUTCH_COMEBACK_OPENERS,
    pickAutoAlert
} from './auto-alerts.js';

const MOTIF_TO_MISCONCEPTION = Object.freeze({
    HANGING_PIECE: 'loose-pieces',
    WINNING_CAPTURE: 'loose-pieces',
    PINDEF: 'from-square-abandonment',
    BACK_RANK: 'king-shield-weakening',
    BACK_RANK_MATE: 'king-shield-weakening',
    FORCED_MATE: 'ignored-opponent-intent',
    FORK: 'ignored-opponent-intent',
    DISCOVERED_ATTACK: 'from-square-abandonment',
    PIN: 'ignored-opponent-intent',
    TACTICAL_WIN: 'ignored-opponent-intent',
    SEVENTH_RANK_INVASION: 'passive-drift',
    POSITIONAL_DAMAGE: 'passive-drift'
});

const INTENT_TO_SOCRATIC = Object.freeze({
    plan_question: 'plan',
    trade_question: 'tradeoff',
    threat_question: 'opponent_intent',
    piece_question: 'focus',
    acknowledgment_pivot: 'expand',
    general: 'focus'
});

const REVEAL_DIRECTIVES = Object.freeze({
    hint: 'HINT-FIRST: Describe the motif, target, or piece to look at WITHOUT naming or spoiling the player\'s exact best move.',
    clarify: 'CLARIFY: Name concrete moves when needed to prove cause-and-effect, refutations, or counterfactuals clearly.',
    direct: 'DIRECT: Name and explain the concrete move cleanly in plain English.'
});

const NOTABLE_TRAJECTORIES = new Set([
    'aimless_shuffling',
    'aggressive_king_hunt',
    'kingside_pawn_storm',
    'queenside_expansion',
    'endgame_king_march',
    'desperate_defense',
    'central_break_push'
]);

const NO_QUESTION_INTENTS = new Set([
    'why_followup',
    'blunder_why',
    'counterfactual',
    'why_good',
    'candidate_move',
    'piece_question',
    'threat_question',
    'ask_for_move',
    'trade_question'
]);

const NO_QUESTION_EMOTIONS = new Set([
    'shocking_blunder',
    'tilt_spiral',
    'session_tilt_rage_queue',
    'composure_reset',
    'time_trouble',
    'excited_breakthrough',
    'wants_clarity',
    'cognitive_overload',
    'clutch_comeback',
    'in_the_zone_flow'
]);

const THERAPIST_BOILERPLATE_RX = /what\s+stands\s+out\s+most\s+to\s+you|what(?:'s|\s+is)\s+your\s+next\s+thought|what(?:'s|\s+is)\s+the\s+first\s+move\s+you(?:'d|\s+would)\s+like\s+to\s+make|how\s+does\s+that\s+(?:make\s+you\s+)?feel|what\s+do\s+you\s+think\s+about\s+that\s*\?/i;
const CANNED_MACRO_RX = /leaves\s+a\s+piece\s+unguarded\s+on\s+a\s+square\s+the\s+opponent\s+can\s+capture\s+cleanly|you(?:'re|\s+are)\s+focusing\s+on\s+the\s+wrong\s+pieces/i;
const ENGINE_CP_RX = /[+-]?\d+\s*cp\b|\bΔcp\s*=/i;
const MOVE_COUNT_RX = /\b(?:has|with)\s+\d+\s+(?:safe\s+|legal\s+)?moves?\b|\b\d+\s+legal\s+moves?\b/i;
const LONG_PGN_DUMP_RX = /\b\d+\.(?:\.\.)?\s*(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)\s+(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)\s+\d+\./;
const RAW_TELEMETRY_RX = /\b\d+\s+of\s+the\s+last\s+\d+\s+moves?\s+targeted\b/i;
const PAREN_PV_GROUP_RX = /\(([^()]{12,})\)/g;
const PAREN_SAN_TOKEN_RX = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#!?]?\b/g;
const HOLDING_KING_IN_CHECK_RX = /\b(?:hold(?:s|ing)?|keep(?:s|ing)?)\s+(?:their|your|his|her|the|black'?s|white'?s)\s+king\s+in\s+check\b/i;
const CASTLE_REC_NEG_OR_PAST_RX = /\b(?:not|never|can't|cannot|isn't|aren't|no\s+longer|unable|illegal|already|earlier|before|instead|should\s+have|could\s+have|lost\s+castling|prevent(?:s|ed|ing)?|stop(?:s|ped|ping)?|they|their|opponent|white|black)\b/i;
const IN_CHECK_REC_MOVE_RX = /\b(?:play|try|consider|go\s+with|start\s+with|escape\s+with|block\s+with|answer\s+with|reply\s+with|save\s+with|move(?:\s+to)?|push)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/gi;
const IN_CHECK_SUBJ_MOVE_RX = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\s+(?:is\s+(?:best|strong|good|safe|better|the\s+move|your\s+best|a\s+good|a\s+strong)|works\s+well|escapes|blocks|defends|saves)\b/gi;
const FIRST_PERSON_POV_RX = /\b(?:if\s+i\s+(?:play|take|capture|push|move|castle)|i\s+can\s+just\s+(?:take|capture|play)|i(?:'ll|\s+will)\s+(?:just\s+)?(?:play|take|capture)|my\s+best\s+reply)\b/i;
const NARRATIVE_CAUSE_Q_RX = /\b(?:how\s+did|why\s+is\s+(?:their|white'?s|black'?s)\s+\w+[^?]{0,30}scary|how\s+come|why\s+am\s+i\s+(?:suddenly\s+)?(?:in\s+trouble|so\s+behind|losing|cramped|getting\s+crushed|under\s+attack)|why\s+does\s+my\s+position\s+feel\s+(?:so\s+)?(?:loose|bad|cramped|shaky|vulnerable))\b/i;
const PLAIN_ENGLISH_REQ_RX = /\b(?:speak\s+english|plain\s+english|no\s+(?:notation|jargon)|in\s+english)\b/i;
const RAW_CAPTURE_SAN_CHECK_RX = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/;
const CONCEPT_DEF_ONLY_RX = /^\s*(?:what\s+(?:is|does|are)\s+(?:a\s+|an\s+|the\s+)?(?:pin|fork|skewer|prophylaxis|outpost|zugzwang|zwischenzug|fianchetto|en\s+passant|castling|stalemate|tempo|gambit|battery|discovered\s+attack|back[- ]?rank|minority\s+attack|iqp|isolated\s+pawn|passed\s+pawn|luft)\b|explain\s+(?:what\s+)?(?:a\s+|an\s+|the\s+)?(?:pin|fork|skewer|prophylaxis|outpost|zugzwang|zwischenzug)\b)/i;
const OUTPOST_TRADE_WASTED_Q_RX = /\b(?:(?:if\s+they\s+)?(?:trade|swap|take|capture|exchange)\s+(?:it|the\s+knight|my\s+knight|that\s+knight|my\s+outpost)\s*(?:off)?\b[^?]{0,45}\b(?:wasted|worth|pointless|lost|gone|bad)|was\s+(?:all\s+)?(?:that|the|my)\s+(?:setup|maneuver|reroute|work|plan|effort)\s+(?:wasted|pointless|for\s+nothing)|what\s+if\s+they\s+(?:just\s+)?(?:trade|swap|capture|take)\s+(?:it|my\s+knight|the\s+knight)\s+off)\b/i;
const PIECE_VAL_BRIEF = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
const HIGH_PRIORITY_TEACHING_CONCEPTS = new Set([
    'castling_rules_myth',
    'underpromotion_tactic',
    'perpetual_check_resource',
    'outside_passed_pawn_decoy',
    'six_not_equal_six_trade',
    'stop_pointless_check_myth',
    'poisoned_pawn_vs_development',
    'tall_pawn_bad_bishop_vs_knight',
    'weak_color_complex_battery',
    'alekhines_gun_backward_pawn',
    'keep_uncastled_king_trapped',
    'positional_exchange_sacrifice',
    'open_file_for_rooks_trade',
    'counter_flank_attack_in_center',
    'dont_lock_center_with_bishop_pair',
    'space_advantage_avoid_trades',
    'ignore_fake_threat_castle',
    'two_rook_ladder_finish',
    'lone_king_kr_box_mate',
    'philidor_defense',
    'activate_blocked_bishop',
    'blunt_kingside_pawn_storm',
    'hanging_pawns_restraint',
    'backward_pawn_restraint'
]);

function isSub1000Elo(eloBand = '') {
    const norm = normalizeEloBand(eloBand);
    return norm === '0-600' || norm === '600-1000';
}

function resolveNumericElo(eloVal = null) {
    if (typeof eloVal === 'number' && Number.isFinite(eloVal) && eloVal > 0) return eloVal;
    if (typeof eloVal === 'string') {
        const s = eloVal.trim();
        if (/^\d{3,4}$/.test(s)) return Number(s);
    }
    return null;
}

function resolveEloForRegister(eloBand = '', brief = null) {
    const candidates = [
        brief?.playerElo,
        brief?.studentElo,
        brief?.pedagogy?.playerElo,
        brief?.pedagogy?.studentElo,
        eloBand,
        brief?.pedagogy?.eloBand
    ];
    for (const c of candidates) {
        const n = resolveNumericElo(c);
        if (n !== null) return n;
    }
    return String(eloBand || brief?.pedagogy?.eloBand || '1000-1300').trim() || '1000-1300';
}

function calibrateEloRegister(text = '', eloBand = '', brief = null) {
    return calibrateEloRegisterText(text, resolveEloForRegister(eloBand, brief));
}

function isUnder1150Elo({ playerElo = null, studentElo = null, eloBand = '' } = {}, brief = null) {
    const numCandidates = [
        playerElo,
        studentElo,
        brief?.playerElo,
        brief?.studentElo,
        brief?.pedagogy?.playerElo,
        brief?.pedagogy?.studentElo,
        eloBand,
        brief?.pedagogy?.eloBand
    ];
    for (const c of numCandidates) {
        const n = resolveNumericElo(c);
        if (n !== null) return n < 1150;
    }
    const rawBand = String(eloBand || brief?.pedagogy?.eloBand || '').trim();
    if (!rawBand) return false;
    const norm = normalizeEloBand(rawBand);
    return norm === '0-600' || norm === '600-1000' || norm === '1000-1300';
}

const DEDUPE_STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'your', 'their', 'they', 'them',
    'from', 'into', 'onto', 'over', 'then', 'than', 'when', 'what', 'here', 'there',
    'just', 'only', 'also', 'very', 'more', 'most', 'will', 'would', 'could', 'should',
    'have', 'has', 'had', 'are', 'was', 'were', 'been', 'being', 'you', 'not', 'but'
]);

const DEDUPE_MEANINGFUL_STOPWORDS = new Set([
    ...DEDUPE_STOPWORDS,
    'about', 'after', 'before', 'because', 'which', 'while', 'where', 'whose',
    'every', 'other', 'some', 'such', 'still', 'right', 'first', 'next',
    'instead', 'always', 'never', 'since', 'does', 'dont', 'cant', 'wont',
    'isnt', 'arent', 'wasnt', 'werent', 'youre', 'theyre', 'thats',
    'once', 'even', 'much', 'many', 'well', 'good', 'best', 'better',
    'make', 'makes', 'making', 'take', 'takes', 'taking', 'give', 'gives',
    'giving', 'lets', 'letting', 'keep', 'keeps', 'keeping', 'look', 'looks',
    'looking', 'play', 'plays', 'playing', 'turn', 'time', 'into', 'onto'
]);

function contentWordSet(text = '') {
    const words = String(text || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [];
    const out = new Set();
    for (const w of words) {
        if (!DEDUPE_STOPWORDS.has(w)) out.add(w);
    }
    return out;
}

function meaningfulContentWordSet(text = '') {
    const cleaned = String(text || '').toLowerCase().replace(/['’]/g, '');
    const words = cleaned.match(/[a-z0-9]{4,}/g) || [];
    const out = new Set();
    for (const w of words) {
        if (!DEDUPE_MEANINGFUL_STOPWORDS.has(w)) out.add(w);
    }
    return out;
}

const OVERLAP_SAN_STRIP_RX = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][18]=[QRBN])[+#!?]?\b/g;

const STEM_IRREGULAR_MAP = Object.freeze({
    batteries: 'battery',
    central: 'center',
    shattered: 'shatter',
    shattering: 'shatter',
    shatters: 'shatter',
    cramped: 'cramp',
    cramping: 'cramp',
    cramps: 'cramp',
    trapped: 'trap',
    trapping: 'trap',
    traps: 'trap',
    poisoned: 'poison',
    poisoning: 'poison',
    poisons: 'poison',
    fianchettoed: 'fianchetto',
    fianchettoing: 'fianchetto',
    fianchettos: 'fianchetto',
    stalemated: 'stalemate',
    stalemating: 'stalemate',
    stalemates: 'stalemate',
    isolated: 'isolat',
    isolating: 'isolat',
    blockaded: 'blockad',
    blockading: 'blockad',
    blockades: 'blockad',
    sacrificed: 'sacrific',
    sacrificing: 'sacrific',
    sacrifices: 'sacrific',
    sacrifice: 'sacrific',
    exchanged: 'exchang',
    exchanging: 'exchang',
    exchanges: 'exchang',
    exchange: 'exchang',
    developed: 'develop',
    developing: 'develop',
    develops: 'develop',
    development: 'develop',
    recaptured: 'recaptur',
    recapturing: 'recaptur',
    recaptures: 'recaptur',
    recapture: 'recaptur',
    captured: 'captur',
    capturing: 'captur',
    captures: 'captur',
    capture: 'captur',
    checked: 'check',
    checking: 'check',
    checks: 'check',
    traded: 'trade',
    trading: 'trade',
    trades: 'trade',
    weakened: 'weak',
    weakening: 'weak',
    weakens: 'weak',
    weaknesses: 'weak',
    weakness: 'weak',
    castled: 'castl',
    castling: 'castl',
    castles: 'castl',
    uncastled: 'uncastl'
});

function stemOverlapWord(w = '') {
    if (!w) return '';
    if (STEM_IRREGULAR_MAP[w]) return STEM_IRREGULAR_MAP[w];
    if (w.length > 6 && w.endsWith('ing')) return w.slice(0, -3);
    if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2);
    if (w.length > 5 && w.endsWith('es')) return w.slice(0, -2);
    if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
}

function extractOverlapContentWords(text = '') {
    const noSans = String(text || '')
        .replace(OVERLAP_SAN_STRIP_RX, ' ')
        .replace(/\b\d+\.+/g, ' ')
        .replace(/\b[a-h][1-8]\b/g, ' ');
    const cleaned = noSans.toLowerCase().replace(/['’"]/g, '');
    const words = cleaned.match(/[a-z]{4,}/g) || [];
    const out = new Set();
    for (const raw of words) {
        if (DEDUPE_MEANINGFUL_STOPWORDS.has(raw)) continue;
        const stemmed = stemOverlapWord(raw);
        if (stemmed.length >= 4 && !DEDUPE_MEANINGFUL_STOPWORDS.has(stemmed)) {
            out.add(stemmed);
        }
    }
    return out;
}

export function computeContentOverlap(textA = '', textB = '') {
    const setA = extractOverlapContentWords(textA);
    const setB = extractOverlapContentWords(textB);
    const minSize = Math.min(setA.size, setB.size);
    if (minSize === 0) return 0;
    let inter = 0;
    for (const w of setA) {
        if (setB.has(w)) inter++;
    }
    const baseRatio = inter / minSize;
    const distinctiveHits = countDistinctiveConceptStemMatches(textA, textB);
    return distinctiveHits >= 2 ? Math.min(1, baseRatio + 0.25) : baseRatio;
}

const DISTINCTIVE_CONCEPT_STEMS = [
    /\bbatter(?:y|ies)\b/i,
    /\bfianchetto\w*\b/i,
    /\bcolor[- ]?complex|\bholes?\s+(?:around|next\s+to)\b/i,
    /\balways\s+check\b/i,
    /\bmyth\b/i,
    /\bpointless\s+checks?\b/i,
    /\bcramp(?:ed|ing|s)?\b/i,
    /\bspace\s+advantage\b|\bahead\s+in\s+space\b/i,
    /\bavoid\s+(?:unnecessary\s+)?(?:piece\s+)?trades?\b|\bkeep(?:ing)?\s+pieces\s+on\b/i,
    /\bshatter\w*\b/i,
    /\bexchange\s+sacrific\w*\b/i,
    /\btrapp?(?:ed|ing|s)?\b[^.!?]{0,30}\b(?:center|king)\b|\b(?:king|uncastled)\b[^.!?]{0,30}\btrapp?(?:ed|ing)?\b/i,
    /\buncastl\w*\b|\bstuck\s+(?:in\s+the\s+center|on\s+its\s+starting\s+square)\b/i,
    /\bpoisoned\s+pawns?\b/i,
    /\bdevelopment\b/i,
    /\bking\s+safety\b/i,
    /\bstalemate\w*\b/i,
    /\bsmaller\s+box\b|\bshrink\w*\s+the\s+box\b|\bcut\s+the\s+enemy\s+king\b/i,
    /\bopposition\b/i,
    /\bzwischenzug\b|\bin[- ]?between\b/i,
    /\bautopilot\b|\bsnap[- ]?(?:captur|recaptur)\w*\b|\bautomatic\s+recaptur\w*\b|\bbefore\s+(?:captur|recaptur|taking)\w*\b/i,
    /\bisolated\s+(?:queen\s+)?pawn\b|\biqp\b/i,
    /\bblockad\w*\b/i,
    /\bbad\s+bishop\b|\btall\s+pawn\b/i,
    /\boutside\s+passed\s+pawn\b|\bdecoy\b/i,
    /\bperpetual\s+check\b/i,
    /\bphilidor\b/i,
    /\blucena\b|\bbridge\b/i
];

function countDistinctiveConceptStemMatches(textA = '', textB = '') {
    const a = String(textA || '');
    const b = String(textB || '');
    if (!a || !b) return 0;
    let count = 0;
    for (const rx of DISTINCTIVE_CONCEPT_STEMS) {
        if (rx.test(a) && rx.test(b)) count++;
    }
    return count;
}

function stripRedundantHabitHook(hab = '', exp = '') {
    const h = String(hab || '').trim();
    const e = String(exp || '').trim();
    if (!h || !e) return h;
    const dashMatch = h.match(/^([^—–]{6,95})\s*[—–]\s+(.+)$/);
    if (!dashMatch) return h;
    const habPrefix = dashMatch[1].trim();
    const habRest = dashMatch[2].trim();
    if (wordCount(habRest) < 5) return h;
    const expOpening = e.split(/\s+/).slice(0, 16).join(' ');
    const prefixSet = extractOverlapContentWords(habPrefix);
    const expOpenSet = extractOverlapContentWords(expOpening);
    let sharedHook = 0;
    for (const w of prefixSet) {
        if (expOpenSet.has(w)) sharedHook++;
    }
    const prefixOverlap = computeContentOverlap(habPrefix, expOpening);
    const sameMythHook = /\balways\s+check\b/i.test(habPrefix) && /\balways\s+check\b/i.test(expOpening);
    if (sameMythHook || sharedHook >= 2 || prefixOverlap >= 0.45) {
        return habRest[0].toUpperCase() + habRest.slice(1);
    }
    return h;
}

function stripSelfAnsweringTrailingQuestion(text = '') {
    const raw = String(text || '').trim();
    if (!raw || !raw.includes('?')) return raw;
    const sents = raw.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    if (sents.length < 2) return raw;
    const last = sents[sents.length - 1];
    if (!last.endsWith('?')) return raw;
    const body = sents.slice(0, -1).join(' ');
    const isQuickCheckEcho = /^Quick\s+check\b/i.test(last) && (
        computeContentOverlap(last, body) >= 0.28
        || countDistinctiveConceptStemMatches(last, body) >= 1
    );
    const isSelfAnsweringEcho = isQuickCheckEcho
        || computeContentOverlap(last, body) >= 0.42
        || countDistinctiveConceptStemMatches(last, body) >= 2;
    if (isSelfAnsweringEcho && wordCount(body) >= 10) {
        return body;
    }
    return raw;
}

function isNearDuplicateSentence(candidate = '', existingText = '') {
    const cand = String(candidate || '').trim();
    const exist = String(existingText || '').trim();
    if (!cand || !exist) return false;
    const candLow = cand.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const existLow = exist.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!candLow || !existLow) return false;
    if (candLow.length >= 16 && existLow.includes(candLow)) return true;
    const probe = candLow.slice(0, 28);
    if (probe.length >= 18 && existLow.includes(probe)) return true;
    const candWords = contentWordSet(candLow);
    if (candWords.size < 3) return false;
    const existSentences = exist.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const es of existSentences) {
        const esWords = contentWordSet(es);
        if (esWords.size < 3) continue;
        let inter = 0;
        for (const w of candWords) {
            if (esWords.has(w)) inter++;
        }
        const minSize = Math.min(candWords.size, esWords.size);
        if (minSize > 0 && inter / minSize >= 0.72) return true;
    }
    return false;
}

const RAW_INTERNAL_FACT_RX = /^(?:Actual\s+open\/half-open|BOARD_LOCKS|CAUSAL_TRUTH|BOARD_ROSTER|MATERIAL_FACTS|BISHOP_COLORS|CRITICAL_ANCHORS|VERIFIED_DRAFT|CONCEPT_AND_HABIT|LEGAL_MOVES_FOR_|ACTIVE_TOPIC|FORBIDDEN|DO_NOT_REPEAT|ZERO_PAWNS_ON_BOARD|PAWNS_ONLY_ENDGAME|NO_ROOKS_ON_BOARD|NO_QUEENS_ON_BOARD)\b/i;

const REPLY_SAN_EXTRACT_RX = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][18]=[QRBN])[+#!?]?\b/g;
const REDUNDANT_SAN_ACTION_RX = /^(?:(?:play|try|go\s+with|consider)\s+)?(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][2-7][+#]?)\s+(?:moves?|steps?|slides?|jumps?|pulls?|retreats?|rescues?|saves?|defends?|protects?|guards?|covers?|tucks?|gets?|develops?|improves?|activates?|controls?|claims?|invades?|cuts?|gains?|fights?|keeps?|holds?|is\s+(?:a|your|the|much))\b/i;

const REPLY_PAWN_SAN_EXTRACT_RX = /\b(?:play|push|pushing|try|trying|with|after|playing|move\s+to)\s+([a-h][2-7])[+#!?]?\b/gi;

function extractNormalizedReplySans(text = '') {
    const out = new Set();
    const s = String(text || '');
    for (const m of s.matchAll(REPLY_SAN_EXTRACT_RX)) {
        const norm = m[1].replace(/[+#!?]+$/g, '');
        if (norm) out.add(norm);
    }
    for (const m of s.matchAll(REPLY_PAWN_SAN_EXTRACT_RX)) {
        const norm = m[1].toLowerCase();
        if (norm) out.add(norm);
    }
    return out;
}

function deduplicateReplySentences(text = '') {
    let raw = String(text || '')
        .replace(/([!?])\.+/g, '$1')
        .replace(/\.+([!?])/g, '$1')
        .replace(/\.{2,}/g, '.')
        .replace(/[,;—–-]\s*([.!?])/g, '$1')
        .replace(/\s+([.,!?])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
    if (!raw) return raw;

    const sents = raw.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    const kept = [];
    const keptMeaningfulSets = [];
    const seenMeaningfulAll = new Set();
    const seenSans = new Set();

    for (let s of sents) {
        // Capitalize sentence starts unless starting with a lowercase pawn SAN (e.g. "f6", "bxa6", "e4")
        if (/^[a-z]/.test(s) && !/^[a-h][1-8](?:=[QRBN])?[+#!?]?\b/.test(s) && !/^[a-h]x[a-h][1-8](?:=[QRBN])?[+#!?]?\b/.test(s)) {
            s = s[0].toUpperCase() + s.slice(1);
        }

        const sentMeaningful = meaningfulContentWordSet(s);
        if (kept.length > 0) {
            const keptText = kept.join(' ');
            if (isNearDuplicateSentence(s, keptText)) continue;

            const isQuestionSent = /\?\s*$/.test(s);
            const sentSans = extractNormalizedReplySans(s);
            const addsNewSan = [...sentSans].some(tok => !seenSans.has(tok));

            // Drop redundant restatement or near-verbatim clause echo when NO new SAN move is introduced
            if (!isQuestionSent && !addsNewSan) {
                if (sentMeaningful.size >= 3) {
                    const echoesEarlierSentence = keptMeaningfulSets.some(prevSet => {
                        if (prevSet.size < 3) return false;
                        let inter = 0;
                        for (const w of sentMeaningful) {
                            if (prevSet.has(w)) inter++;
                        }
                        return (inter / sentMeaningful.size) >= 0.55;
                    });
                    if (echoesEarlierSentence) continue;

                    let unionInter = 0;
                    for (const w of sentMeaningful) {
                        if (seenMeaningfulAll.has(w)) unionInter++;
                    }
                    if ((unionInter / sentMeaningful.size) >= 0.62) continue;
                }
                const sanActM = s.match(REDUNDANT_SAN_ACTION_RX);
                if (sanActM) {
                    const leadSanNorm = sanActM[1].replace(/[+#!?]+$/g, '');
                    if (seenSans.has(leadSanNorm)) continue;
                }
                // Drop repeated king-tucking / castling safety cliché without new move info
                if (/\btuck(?:s|ing)?\s+your\s+king\b/i.test(s) && /\btuck(?:s|ing)?\s+your\s+king\b/i.test(keptText)) {
                    continue;
                }
            }
        }

        kept.push(s);
        keptMeaningfulSets.push(sentMeaningful);
        for (const w of sentMeaningful) seenMeaningfulAll.add(w);
        for (const tok of extractNormalizedReplySans(s)) seenSans.add(tok);
    }

    return kept.join(' ')
        .replace(/([!?])\.+/g, '$1')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+([.,!?])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function dedupeSentences(text = '') {
    return deduplicateReplySentences(text);
}

function isBarePvDump(text = '') {
    const s = String(text || '').trim();
    if (!s) return false;
    if (/^Best\s+continuation\s+for\s+(?:White|Black)\s+is\b/i.test(s)) return true;
    if (/^After\s+(?:(?:\.{1,3})?(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?),?\s*){3,}\s*is\s+the\s+main\s+continuation/i.test(s)) return true;
    return false;
}

function hasIsolatedCenterPawnOnBoard(board) {
    if (!board) return false;
    const pieces = scanBoardPieces(board);
    for (const col of ['w', 'b']) {
        const pawns = pieces.filter(p => p.color === col && p.type === 'p');
        for (const p of pawns) {
            if (!'cde'.includes(p.square[0])) continue;
            const fIdx = p.square.charCodeAt(0) - 97;
            const hasAdj = pawns.some(o => Math.abs((o.square.charCodeAt(0) - 97) - fIdx) === 1);
            if (!hasAdj) return true;
        }
    }
    return false;
}

function hasOutsidePassedPawnOnBoard(board) {
    if (!board) return false;
    for (const col of ['w', 'b']) {
        const opp = col === 'w' ? 'b' : 'w';
        const passers = findPassedPawns(board, col, opp);
        if (passers.some(sq => 'abgh'.includes(sq[0]))) return true;
    }
    return false;
}

function hasOppositeColoredBishopsOnBoard(board) {
    if (!board) return false;
    const pieces = scanBoardPieces(board);
    const wb = pieces.filter(p => p.color === 'w' && p.type === 'b');
    const bb = pieces.filter(p => p.color === 'b' && p.type === 'b');
    if (wb.length !== 1 || bb.length !== 1) return false;
    const sqColor = sq => ((sq.charCodeAt(0) - 97) + Number(sq[1])) % 2;
    return sqColor(wb[0].square) !== sqColor(bb[0].square);
}

function playerCanStillCastle(fen = '', me = 'w') {
    if (!fen || typeof fen !== 'string') return false;
    const castling = String(fen).trim().split(/\s+/)[2] || '-';
    return me === 'w' ? /[KQ]/.test(castling) : /[kq]/.test(castling);
}

function isOpponentLoneKing(board, me = 'w') {
    if (!board) return false;
    const opp = me === 'w' ? 'b' : 'w';
    const pieces = scanBoardPieces(board);
    const oppNonKing = pieces.filter(p => p.color === opp && p.type !== 'k');
    if (oppNonKing.length === 0) return true;
    if (!oppNonKing.every(p => p.type === 'p')) return false;
    try {
        const oppBoard = board.turn() === opp ? board : boardWithTurn(board.fen(), opp);
        if (!oppBoard) return false;
        return !getCachedVerboseMovesForBoard(oppBoard).some(m => m.piece === 'p');
    } catch {
        return false;
    }
}

function opponentCanDeliverMate(board, me = 'w') {
    if (!board) return true;
    const opp = me === 'w' ? 'b' : 'w';
    const oppNonKing = scanBoardPieces(board).filter(p => p.color === opp && p.type !== 'k');
    if (oppNonKing.length === 0) return false;
    if (oppNonKing.length === 1 && (oppNonKing[0].type === 'n' || oppNonKing[0].type === 'b')) return false;
    return true;
}

function isMateDefenseContext({ board = null, me = 'w', activeForcedMate = null, causal = null, cf = null, bestMove = null } = {}) {
    if (board && !opponentCanDeliverMate(board, me)) return false;
    const oppMateIn = Number.isFinite(activeForcedMate?.mateIn) && activeForcedMate.mateIn > 0
        ? activeForcedMate.mateIn
        : (Number.isFinite(causal?.nullMoveThreat?.mateIn) && causal.nullMoveThreat.mateIn > 0
            ? causal.nullMoveThreat.mateIn
            : null);
    const oppThreatensMateDirect = Boolean(
        activeForcedMate?.active
        || cf?.allowsMateIn1
        || causal?.nullMoveThreat?.isMateIn1
        || causal?.nullMoveThreat?.isMate
        || (oppMateIn !== null && oppMateIn > 0)
    );
    if (oppThreatensMateDirect) return true;
    const playerDeliveringMate = Boolean(
        causal?.playerMateIn1San
        || (Number.isFinite(bestMove?.mate) && bestMove.mate > 0)
        || (Number.isFinite(causal?.bestMove?.mate) && causal.bestMove.mate > 0)
    );
    if (playerDeliveringMate) return false;
    const oppThreatText = `${causal?.nullMoveThreat?.summary || ''} ${cf?.refutationSummary || cf?.refutation?.summary || ''}`.trim();
    if (!oppThreatText) return false;
    if (/\bno\s+(?:checkmate|mate|mating)\s+threat\b/i.test(oppThreatText)) return false;
    return /\b(?:back[- ]?rank\s+(?:check)?mate|checkmate|mate\s+in\s+\d+|mating\s+(?:threat|attack|net))\b/i.test(oppThreatText);
}

function findIgnoreFakeThreatCastleConcept(strategic = null, bestMove = null) {
    if (!strategic) return null;
    const pc = strategic.primaryConcept || null;
    const list = Array.isArray(strategic.concepts) ? strategic.concepts : [];
    const all = pc ? [pc, ...list.filter(c => c && c !== pc)] : list;
    const hit = all.find(c => c && c.id === 'ignore_fake_threat_castle');
    if (!hit) return null;
    if (pc?.id === 'ignore_fake_threat_castle') return hit;
    const bestNorm = stripLeadingDots(bestMove?.san || '').replace(/[+#!?]+$/g, '');
    const recNorm = stripLeadingDots(hit.recommendedMove || '').replace(/[+#!?]+$/g, '');
    if (!bestNorm || !recNorm || bestNorm === recNorm) return hit;
    return null;
}

function isHabitValidForBoard(habitText = '', { board = null, me = 'w', fen = '', strategic = null, phase = '' } = {}) {
    const h = String(habitText || '').trim();
    if (!h) return false;
    if (/\bhope\s+chess\b/i.test(h)) return false;
    const isUnderpromo = strategic?.primaryConcept?.id === 'underpromotion_tactic';
    if (isUnderpromo && /\bimprove\s+your\s+(?:least\s+active|quietest)\s+piece\b/i.test(h)) return false;
    if (!board) return true;
    const pieces = scanBoardPieces(board);
    const hasAnyRook = pieces.some(p => p.type === 'r');
    const myHasRook = pieces.some(p => p.color === me && p.type === 'r');
    const hasAnyQueen = pieces.some(p => p.type === 'q');
    const nonKingCount = pieces.filter(p => p.type !== 'k').length;
    const playerNonKingNonPawnCount = pieces.filter(p => p.color === me && p.type !== 'k' && p.type !== 'p').length;
    if ((nonKingCount <= 6 || playerNonKingNonPawnCount <= 2 || phase === 'endgame')
        && /\bimprove\s+your\s+(?:least\s+active|quietest)\s+piece\b/i.test(h)) {
        return false;
    }
    if (!isOpponentLoneKing(board, me) && /\blone\s+king\b/i.test(h)) return false;
    if (!hasAnyRook && /\b(?:rooks?|philidor|lucena)\b/i.test(h)) return false;
    if (!myHasRook && /\byour\s+rooks?\b/i.test(h)) return false;
    if (!hasAnyQueen && /\bqueens?\b/i.test(h) && !/\b(?:queens?\s+(?:are\s+)?off|without\s+queens?|no\s+queens?)\b/i.test(h)) return false;
    const hasIqp = Boolean(strategic?.imbalances?.iqp?.present || strategic?.imbalances?.iqp === true) || hasIsolatedCenterPawnOnBoard(board);
    if (!hasIqp && /\b(?:iqp|isolated[- ]?(?:queen[- ]?)?pawn)\b/i.test(h)) return false;
    if (!hasOppositeColoredBishopsOnBoard(board) && /\bopposite[- ]?colored\s+bishops?\b/i.test(h)) return false;
    if (!hasOutsidePassedPawnOnBoard(board) && /\boutside\s+passed\s+pawns?\b/i.test(h)) return false;
    if (fen && !playerCanStillCastle(fen, me) && /\bcastle\s+early\b|\bget\s+your\s+king\s+castled\b|\bprioritize\s+castling\b/i.test(h)) return false;
    return true;
}

function eloCalibratedHabit(eloBand = '1000-1300', kind = 'general', ctx = null) {
    const band = normalizeEloBand(eloBand);
    const board = ctx?.board || (ctx?.fen ? safeBoardForBrief(ctx.fen) : null);
    const me = ctx?.me === 'b' ? 'b' : 'w';
    const fen = ctx?.fen || (board ? board.fen() : '');
    const existingText = String(ctx?.existingText || '');

    // 1. Prefer verified strategic.primaryConcept.habit FIRST whenever it is board-valid & not already stated!
    const conceptHabit = ctx?.strategic?.primaryConcept?.habit
        ? stripEngineJargon(String(ctx.strategic.primaryConcept.habit).trim())
        : '';
    if (conceptHabit
        && kind === 'general'
        && isHabitValidForBoard(conceptHabit, { board, me, fen, strategic: ctx?.strategic, phase: ctx?.phase || '' })
        && (!existingText || !isNearDuplicateSentence(conceptHabit, existingText))) {
        return conceptHabit;
    }

    const oppCanMate = !board || opponentCanDeliverMate(board, me);
    const playerHasForcedMate = Number.isFinite(ctx?.bestMove?.mate) && ctx.bestMove.mate > 0;
    if (kind === 'mate_defense' && oppCanMate && (!playerHasForcedMate || ctx?.oppThreatensMate)) {
        const recSan = stripLeadingDots(ctx?.recommendedSan || ctx?.bestMove?.san || '').trim();
        const recIsPawnMove = /^(?:[a-h][1-8]|[a-h]x[a-h][1-8])|=[QRBN]/i.test(recSan);
        const hasAnyPawns = !board || scanBoardPieces(board).some(p => p.type === 'p');
        if (band === '0-600' || band === '600-1000') {
            return (recIsPawnMove || !hasAnyPawns)
                ? 'Always stop a checkmate threat first before chasing other plans.'
                : 'Always stop a checkmate threat first before pushing pawns or attacking elsewhere.';
        }
        return 'Always neutralize direct mating threats before pursuing your own plan.';
    }
    if (kind === 'rescue') {
        return band === '0-600' || band === '600-1000'
            ? 'Before moving, check which of your pieces is attacked and rescue it to a safe square.'
            : 'Spot loose or attacked pieces first and move them to active, defended squares.';
    }
    if (kind === 'capture') {
        return band === '0-600' || band === '600-1000'
            ? 'Count attackers and defenders before capturing so you only win material cleanly.'
            : 'Verify forcing captures and recaptures first before settling on a quiet move.';
    }

    const isUnderpromo = ctx?.strategic?.primaryConcept?.id === 'underpromotion_tactic';
    if (isUnderpromo) {
        return 'In sharp endgames, always check forcing moves—checks, promotions, and forks—before quiet moves.';
    }

    // 2. Ground general habits strictly to actual board pieces & phase!
    if (board) {
        const pieces = scanBoardPieces(board);
        const hasAnyRook = pieces.some(p => p.type === 'r');
        const myHasRook = pieces.some(p => p.color === me && p.type === 'r');
        const hasAnyQueen = pieces.some(p => p.type === 'q');
        const hasAnyMinor = pieces.some(p => p.type === 'b' || p.type === 'n');
        const myHasMinor = pieces.some(p => p.color === me && (p.type === 'b' || p.type === 'n'));
        const hasAnyPawns = pieces.some(p => p.type === 'p');
        const nonKingCount = pieces.filter(p => p.type !== 'k').length;
        const playerNonKingNonPawnCount = pieces.filter(p => p.color === me && p.type !== 'k' && p.type !== 'p').length;
        const isSharpOrLateEndgame = nonKingCount <= 6 || playerNonKingNonPawnCount <= 2 || ctx?.phase === 'endgame';
        const fenFullMoveNum = Number.isFinite(ctx?.fenFullMoveNum)
            ? ctx.fenFullMoveNum
            : (Number(String(fen || '').trim().split(/\s+/)[5]) || 1);
        const isPawnOnlyEndgame = !hasAnyQueen && !hasAnyRook && !hasAnyMinor;
        const isRookEndgame = !hasAnyQueen && hasAnyRook && !hasAnyMinor;

        if (isPawnOnlyEndgame) {
            if (!hasAnyPawns) return 'Keep your king active and central in the endgame.';
            return band === '0-600' || band === '600-1000'
                ? 'In king-and-pawn endgames, walk your king in front of your pawn to clear the path forward.'
                : 'In king-and-pawn endgames, lead with your king and fight for opposition and key squares in front of the pawns.';
        }
        if (isRookEndgame) {
            if (myHasRook && !hasAnyPawns && isOpponentLoneKing(board, me)) {
                return 'Against a lone king, use your rooks to cut off ranks cleanly and herd their king to the edge without giving pointless checks.';
            }
            if (myHasRook) {
                return 'In rook endgames, keep your rook active behind passed pawns and bring your king into the fight.';
            }
            return hasAnyPawns
                ? 'In endgames without rooks of your own, keep your king active and fight for key squares with your pawns.'
                : 'Keep your king active and central in the endgame.';
        }
        if (!hasAnyQueen) {
            if (myHasRook) {
                return 'In queenless endgames, centralize your king and activate your rooks on open files.';
            }
            if (myHasMinor) {
                return hasAnyPawns
                    ? 'In minor-piece endgames, bring your king toward the center and aim your pieces at weak pawns.'
                    : 'In minor-piece endgames, bring your king toward the center and coordinate your pieces.';
            }
            return hasAnyPawns
                ? 'In king-and-pawn endgames, lead with your king and fight for opposition and key squares in front of the pawns.'
                : 'Keep your king active and central in the endgame.';
        }
        if (isSharpOrLateEndgame) {
            return 'In sharp endgames, always check forcing moves—checks, promotions, and forks—before quiet moves.';
        }
        const isOpeningPhase = (ctx?.phase === 'opening' || fenFullMoveNum <= 12) && hasAnyQueen && pieces.length >= 24;
        if (isOpeningPhase && playerCanStillCastle(fen, me)) {
            return 'In the opening, develop your minor pieces toward the center and get your king castled early.';
        }
    } else if (ctx?.phase === 'endgame') {
        return 'In sharp endgames, always check forcing moves—checks, promotions, and forks—before quiet moves.';
    }

    if (band === '0-600') {
        return 'Before clicking, check what they threaten and make sure your landing square is safe.';
    }
    if (band === '600-1000') {
        return 'Scan checks, captures, and threats first, then improve your least active piece.';
    }
    if (band === '1000-1300') {
        return 'Ask what your opponent wants next, then choose a move that answers it while improving a piece.';
    }
    return 'Compare concrete candidate moves by checking opponent counterplay and long-term piece activity.';
}

function groundHabitToBoard(rawHabit = '', ctx = {}) {
    let cleanHab = stripEngineJargon(String(rawHabit || '').trim())
        .replace(/^Habit:\s*(?:then\s+)?/i, '')
        .replace(/^Skip\s+hope\s+chess:\s*/i, '')
        .trim();
    cleanHab = calibrateEloRegister(cleanHab, ctx.eloBand || '1000-1300', ctx.brief || null);
    if (cleanHab && /^[a-z]/.test(cleanHab)) {
        cleanHab = cleanHab[0].toUpperCase() + cleanHab.slice(1);
    }
    if (cleanHab && isHabitValidForBoard(cleanHab, ctx)) {
        return cleanHab;
    }
    return calibrateEloRegister(
        eloCalibratedHabit(ctx.eloBand || '1000-1300', ctx.kind || 'general', {
            ...ctx,
            strategic: null
        }),
        ctx.eloBand || '1000-1300',
        ctx.brief || null
    );
}

function detectActiveForcedMateThreat({ board = null, me = 'w', causal = null, flippedTurnTopMoves = [], bestMove = null, topMoves = [] } = {}) {
    if (!board || board.turn() !== me) return { active: false, mateIn: null, threatSan: '', defenseSan: '' };
    if (!opponentCanDeliverMate(board, me)) return { active: false, mateIn: null, threatSan: '', defenseSan: '' };
    if (causal?.playerMateIn1San) return { active: false, mateIn: null, threatSan: '', defenseSan: '' };
    const nmt = causal?.nullMoveThreat || null;
    let mateIn = null;
    let threatSan = '';
    if (nmt?.isMateIn1 || nmt?.mateIn === 1) {
        mateIn = 1;
        threatSan = stripLeadingDots(nmt.firstMove || nmt.firstMoveSan || nmt.firstSan || '');
    } else if (Number.isFinite(nmt?.mateIn) && nmt.mateIn > 0 && nmt.mateIn <= 5) {
        mateIn = nmt.mateIn;
        threatSan = stripLeadingDots(nmt.firstMove || nmt.firstMoveSan || nmt.firstSan || '');
    } else if (Array.isArray(flippedTurnTopMoves) && flippedTurnTopMoves.length > 0) {
        const ft0 = flippedTurnTopMoves[0];
        if (ft0 && Number.isFinite(ft0.mate) && ft0.mate > 0 && ft0.mate <= 5) {
            mateIn = ft0.mate;
            threatSan = stripLeadingDots(ft0.san || '');
        }
    }
    let mandatoryDefense = false;
    if (Array.isArray(topMoves) && topMoves.length >= 2) {
        const t0 = topMoves[0];
        const t1 = topMoves[1];
        const t0Survives = t0 && (t0.mate == null || t0.mate > 0);
        const t1MatedSoon = t1 && Number.isFinite(t1.mate) && t1.mate < 0 && Math.abs(t1.mate) <= 5;
        if (t0Survives && t1MatedSoon) {
            mandatoryDefense = true;
            if (mateIn == null) mateIn = Math.abs(t1.mate);
        }
    }
    if (mateIn == null || mateIn > 5) {
        return { active: false, mateIn: null, threatSan: '', defenseSan: '' };
    }
    const candDef = stripLeadingDots(bestMove?.san || causal?.bestMove?.san || topMoves?.[0]?.san || '');
    const legalMe = getCachedVerboseMovesForBoard(board);
    const defNorm = candDef.replace(/[+#!?]+$/g, '');
    const defenseSan = defNorm && legalMe.some(m => m.san.replace(/[+#!?]+$/g, '') === defNorm) ? candDef : '';
    return {
        active: Boolean(mateIn <= 5 || mandatoryDefense),
        mateIn,
        threatSan,
        defenseSan
    };
}

function isEqualDefendedTradeCapture(board, moveObj) {
    if (!board || !moveObj || !moveObj.captured || !moveObj.from || !moveObj.to) return false;
    const atkVal = PIECE_VAL_BRIEF[moveObj.piece] || 0;
    const capVal = PIECE_VAL_BRIEF[moveObj.captured] || 0;
    if (atkVal < capVal) return false;
    const defCol = moveObj.color === 'w' ? 'b' : 'w';
    const pieces = scanBoardPieces(board);
    const isDefended = pieces.some(p => p.color === defCol && p.square !== moveObj.to && attacksFrom(board, p.square).includes(moveObj.to));
    if (!isDefended) return false;
    try {
        const seeVal = pinAwareSee(board.fen(), moveObj.from, moveObj.to);
        return seeVal <= 0;
    } catch {
        return true;
    }
}

function sanitizeEqualTradeLanguage(text = '', board = null, me = 'w') {
    let out = String(text || '');
    if (!out || !board) return out;
    if (!/\b(?:grabs?|wins?|snatch(?:es)?|picks?\s+off|takes?\s+cleanly|captures?\s+cleanly|free)\b/i.test(out)) return out;
    const opp = me === 'w' ? 'b' : 'w';
    const oppBoard = board.turn() === opp ? board : boardWithTurn(board.fen(), opp);
    if (!oppBoard) return out;
    const oppMoves = getCachedVerboseMovesForBoard(oppBoard);
    // Find any capture SAN mentioned in text (e.g. Bxf3)
    const capMatches = [...out.matchAll(/\b([KQRBN][a-h]?[1-8]?x([a-h][1-8])|[a-h]x([a-h][1-8]))[+#]?\b/g)];
    for (const cm of capMatches) {
        const sanClean = cm[1].replace(/[+#!?]+$/g, '');
        const mv = oppMoves.find(m => m.san.replace(/[+#!?]+$/g, '') === sanClean);
        if (!mv || !isEqualDefendedTradeCapture(oppBoard, mv)) continue;
        const capName = PIECE_WORD_BY_TYPE[mv.captured] || 'piece';
        out = out
            .replace(
                new RegExp(`\\b(?:(would|could|can|will|may|might|should|to)\\s+)?(grabs?|wins?|snatch(?:es)?|picks?\\s+off)\\s+(?:your|the)\\s+(?:free\\s+)?${capName}(?:\\s+on\\s+${mv.to})?(?:\\s+cleanly)?`, 'gi'),
                (_, modal, verb) => {
                    const isBase = Boolean(modal) || !/(?:s|es)$/i.test(String(verb || '').split(/\s+/)[0]);
                    return `${modal ? `${modal} ` : ''}${isBase ? 'trade' : 'trades'} on ${mv.to}`;
                }
            )
            .replace(
                new RegExp(`\\b(?:(would|could|can|will|may|might|should|to)\\s+)?(takes?|captures?)\\s+(?:your|the)\\s+${capName}(?:\\s+on\\s+${mv.to})?\\s+cleanly`, 'gi'),
                (_, modal, verb) => {
                    const isBase = Boolean(modal) || !/s$/i.test(String(verb || '').trim());
                    return `${modal ? `${modal} ` : ''}${isBase ? 'exchange' : 'exchanges'} on ${mv.to}`;
                }
            );
    }
    return out;
}

const PIECE_WORD_TO_TYPE = Object.freeze({
    pawn: 'p',
    knight: 'n',
    bishop: 'b',
    rook: 'r',
    queen: 'q',
    king: 'k'
});

const PIECE_NAME_FROM_SAN = Object.freeze({
    N: 'n',
    B: 'b',
    R: 'r',
    Q: 'q',
    K: 'k'
});

const PIECE_LETTER_BY_TYPE = Object.freeze({
    k: 'K',
    q: 'Q',
    r: 'R',
    b: 'B',
    n: 'N',
    p: ''
});

const PIECE_WORD_BY_TYPE = Object.freeze({
    p: 'pawn',
    n: 'knight',
    b: 'bishop',
    r: 'rook',
    q: 'queen',
    k: 'king'
});

const CORNER_SQUARES = new Set(['a1', 'h1', 'a8', 'h8', 'a2', 'b1', 'g1', 'h2', 'a7', 'b8', 'g8', 'h7']);

function backRankRookBlockersAfterCastling(board, color, castleSan = 'O-O') {
    if (!board) return { connected: false, blockers: [], hasTwoRooks: false };
    const rank = color === 'w' ? '1' : '8';
    const isLong = castleSan === 'O-O-O';
    const movedRookFileIdx = isLong ? 3 : 5; // d-file for O-O-O, f-file for O-O
    const kingDestFileIdx = isLong ? 2 : 6;  // c-file for O-O-O, g-file for O-O
    const origRookFileIdx = isLong ? 0 : 7;  // a-file for O-O-O, h-file for O-O
    const origKingFileIdx = 4;               // e-file

    const rookFileIndices = [movedRookFileIdx];
    const occByFile = new Map();
    for (let f = 0; f < 8; f++) {
        if (f === origKingFileIdx || f === origRookFileIdx) continue;
        const sq = String.fromCharCode(97 + f) + rank;
        const p = board.get(sq);
        if (!p) continue;
        occByFile.set(f, { square: sq, type: p.type, color: p.color });
        if (p.color === color && p.type === 'r') {
            rookFileIndices.push(f);
        }
    }
    occByFile.set(kingDestFileIdx, { square: String.fromCharCode(97 + kingDestFileIdx) + rank, type: 'k', color });
    occByFile.set(movedRookFileIdx, { square: String.fromCharCode(97 + movedRookFileIdx) + rank, type: 'r', color });

    const uniqueRooks = [...new Set(rookFileIndices)].sort((a, b) => a - b);
    if (uniqueRooks.length < 2) {
        return { connected: false, blockers: [], hasTwoRooks: false };
    }
    const left = uniqueRooks[0];
    const right = uniqueRooks[uniqueRooks.length - 1];
    const blockers = [];
    for (let f = left + 1; f < right; f++) {
        const occ = occByFile.get(f);
        if (occ) {
            blockers.push(`${PIECE_WORD_BY_TYPE[occ.type] || 'piece'} on ${occ.square}`);
        }
    }
    return { connected: blockers.length === 0, blockers, hasTwoRooks: true };
}

function areRooksConnectedNow(board, color) {
    if (!board) return false;
    const rooks = scanBoardPieces(board).filter(p => p.color === color && p.type === 'r');
    if (rooks.length < 2) return false;
    const [r1, r2] = rooks;
    const f1 = r1.square.charCodeAt(0) - 97, rk1 = Number(r1.square[1]);
    const f2 = r2.square.charCodeAt(0) - 97, rk2 = Number(r2.square[1]);
    if (rk1 === rk2) {
        const step = f2 > f1 ? 1 : -1;
        for (let f = f1 + step; f !== f2; f += step) {
            if (board.get(String.fromCharCode(97 + f) + rk1)) return false;
        }
        return true;
    }
    if (f1 === f2) {
        const step = rk2 > rk1 ? 1 : -1;
        for (let rk = rk1 + step; rk !== rk2; rk += step) {
            if (board.get(r1.square[0] + rk)) return false;
        }
        return true;
    }
    return false;
}

function translateSanToPlainEnglish(text = '') {
    let out = String(text || '');
    if (!out) return out;
    // Castling first so O-O-O / O-O never leak as raw notation
    out = out.replace(/\bO-O-O[+#]?\b/g, 'castling queenside');
    out = out.replace(/\bO-O[+#]?\b/g, 'castling kingside');
    // "Black/White plays dxe5[+#]?" -> "their d-pawn takes on e5"
    out = out.replace(
        /\b(?:Black|White|they|the\s+opponent)\s+(?:plays?|replies?\s+with|responds?\s+with|recaptures?\s+with)\s+([a-h])x([a-h][1-8])([+#])?/gi,
        (_, f, sq, chk) => `their ${f.toLowerCase()}-pawn takes on ${sq.toLowerCase()}${chk === '#' ? ' for checkmate' : ''}`
    );
    // "Black/White plays Nxe5[+#]?" -> "their knight takes on e5"
    out = out.replace(
        /\b(?:Black|White|they|the\s+opponent)\s+(?:plays?|replies?\s+with|responds?\s+with|recaptures?\s+with)\s+([KQRBN])[a-h]?[1-8]?x([a-h][1-8])([+#])?/gi,
        (_, p, sq, chk) => `their ${PIECE_WORD_BY_TYPE[PIECE_NAME_FROM_SAN[p.toUpperCase()]] || 'piece'} takes on ${sq.toLowerCase()}${chk === '#' ? ' for checkmate' : ''}`
    );
    // "Black/White plays Be7[+#]?" -> "their bishop moves to e7"
    out = out.replace(
        /\b(?:Black|White|they|the\s+opponent)\s+(?:plays?|replies?\s+with|responds?\s+with)\s+([KQRBN])[a-h]?[1-8]?([a-h][1-8])([+#])?/gi,
        (_, p, sq, chk) => `their ${PIECE_WORD_BY_TYPE[PIECE_NAME_FROM_SAN[p.toUpperCase()]] || 'piece'} moves to ${sq.toLowerCase()}${chk === '#' ? ' for checkmate' : ''}`
    );
    // Standalone pawn capture "dxe5[+#]?" -> "their d-pawn takes on e5"
    out = out.replace(
        /\b([a-h])x([a-h][1-8])([+#])?/g,
        (_, f, sq, chk) => `their ${f.toLowerCase()}-pawn takes on ${sq.toLowerCase()}${chk === '#' ? ' for checkmate' : ''}`
    );
    // Standalone piece capture "Nxe5[+#]?" / "Bxf7+" -> "taking on e5 with the knight"
    out = out.replace(
        /\b([KQRBN])[a-h]?[1-8]?x([a-h][1-8])([+#])?/g,
        (_, p, sq, chk) => `taking on ${sq.toLowerCase()} with the ${PIECE_WORD_BY_TYPE[PIECE_NAME_FROM_SAN[p]] || 'piece'}${chk === '#' ? ' for checkmate' : ''}`
    );
    // Standalone piece move "Be7[+#]?" / "Nf6" / "Qd3" -> "moving the bishop to e7"
    out = out.replace(
        /\b([KQRBN])[a-h]?[1-8]?([a-h][1-8])([+#])?/g,
        (_, p, sq, chk) => `moving the ${PIECE_WORD_BY_TYPE[PIECE_NAME_FROM_SAN[p]] || 'piece'} to ${sq.toLowerCase()}${chk === '#' ? ' for checkmate' : ''}`
    );
    return out.replace(/\s{2,}/g, ' ').trim();
}

function extractMotifFact(motif, { hidePlayerMove = false, kind = '' } = {}) {
    if (!motif) return '';
    if (typeof motif === 'string') return stripEngineJargon(motif.trim());
    if (hidePlayerMove) {
        const hint = motif.hintSummary || motif.hint || '';
        if (hint && String(hint).trim()) return stripEngineJargon(String(hint).trim());
        if (kind === 'skewer' && motif.front?.square && motif.behind?.square) {
            const dir = motif.direction || 'diagonal';
            const frontName = PIECE_WORD_BY_TYPE[motif.front.type] || 'piece';
            const behindName = PIECE_WORD_BY_TYPE[motif.behind.type] || 'piece';
            return `Look for a ${dir} skewer lining up their ${frontName} on ${motif.front.square} with their ${behindName} behind it on ${motif.behind.square}!`;
        }
    }
    const main = motif.summary || motif.reason || motif.hintSummary || '';
    return main ? stripEngineJargon(String(main).trim()) : '';
}

function canPieceGeometricallyReach(pieceType, fromSq, toSq) {
    if (!fromSq || !toSq || fromSq === toSq) return false;
    const dx = Math.abs(fromSq.charCodeAt(0) - toSq.charCodeAt(0));
    const dy = Math.abs(Number(fromSq[1]) - Number(toSq[1]));
    if (pieceType === 'n') return dx * dy === 2;
    if (pieceType === 'b') return dx === dy && dx > 0;
    if (pieceType === 'r') return (dx === 0 || dy === 0) && (dx + dy > 0);
    if (pieceType === 'q') return (dx === dy || dx === 0 || dy === 0) && (dx + dy > 0);
    if (pieceType === 'k') return dx <= 1 && dy <= 1 && (dx + dy > 0);
    return true;
}

function formatEnemyRelativePinFact(pin, playerColor) {
    if (!pin) return '';
    if (typeof pin === 'string') return pin.trim();
    if (pin.summary && String(pin.summary).trim()) return String(pin.summary).trim();
    const oppSide = playerColor === 'b' ? 'White' : 'Black';
    const pinnerName = PIECE_WORD_BY_TYPE[pin.pinnerType] || 'piece';
    const pinnedName = PIECE_WORD_BY_TYPE[pin.pinnedType] || 'piece';
    const behindName = PIECE_WORD_BY_TYPE[pin.behindType] || 'piece';
    if (pin.pinned && pin.behind && pin.pinner) {
        return `Tactical pin: your ${pinnerName} on ${pin.pinner} pins ${oppSide}'s ${pinnedName} on ${pin.pinned} to ${oppSide}'s ${behindName} on ${pin.behind} (so ${pin.pinned} cannot safely move off the line).`;
    }
    return '';
}

function estimateTokens(text = '') {
    const clean = String(text || '').trim();
    if (!clean) return 0;
    const words = clean.split(/\s+/).filter(Boolean).length;
    return Math.max(Math.ceil(clean.length / 4), Math.ceil(words * 1.3));
}

function wordCount(text = '') {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function balanceParentheses(text = '') {
    let s = String(text || '').trim();
    if (!s) return s;
    let depth = 0;
    let lastOpenIdx = -1;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            if (depth === 0) lastOpenIdx = i;
            depth++;
        } else if (s[i] === ')') {
            if (depth > 0) depth--;
        }
    }
    if (depth > 0 && lastOpenIdx >= 0) {
        const before = s.slice(0, lastOpenIdx).replace(/[,;:\-—\s]+$/, '').trim();
        if (before) {
            s = /[.!?]$/.test(before) ? before : `${before}.`;
        } else {
            s = s.replace(/\(/g, '');
        }
    }
    let openSeen = 0;
    let cleaned = '';
    for (const ch of s) {
        if (ch === '(') {
            openSeen++;
            cleaned += ch;
        } else if (ch === ')') {
            if (openSeen > 0) {
                openSeen--;
                cleaned += ch;
            }
        } else {
            cleaned += ch;
        }
    }
    return cleaned.replace(/\s{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
}

const DANGLING_TAIL_WORDS = new Set([
    'your', 'their', 'my', 'our', 'his', 'her', 'its', 'the', 'a', 'an',
    'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'into', 'onto',
    'and', 'or', 'but', 'so', 'nor', 'that', 'which', 'who', 'is', 'are',
    'was', 'were', 'be', 'been', 'can', 'will', 'would', 'should', 'could', 'if'
]);

function capWords(text = '', max = 20) {
    const raw = String(text || '').trim();
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length <= max) return balanceParentheses(words.join(' '));

    // Split on complete sentence boundaries while preserving move numbers like "1. e4"
    const sents = raw
        .replace(/\b(\d+)\.\s+/g, '$1_DOT_ ')
        .split(/(?<=[.!?])\s+/)
        .map(s => s.replace(/_DOT_/g, '.').trim())
        .filter(Boolean);

    const kept = [];
    let used = 0;
    for (const s of sents) {
        const sw = wordCount(s);
        if (used + sw <= max) {
            kept.push(s);
            used += sw;
        } else {
            break;
        }
    }
    if (kept.length > 0) {
        const joined = balanceParentheses(kept.join(' '));
        return /[.!?]$/.test(joined) ? joined : `${joined}.`;
    }

    // For normal coaching budgets (max >= 24), NEVER truncate mid-sentence into a broken fragment!
    if (max >= 24 && sents.length > 0) {
        const wholeFirst = balanceParentheses(sents[0]);
        return /[.!?]$/.test(wholeFirst) ? wholeFirst : `${wholeFirst}.`;
    }

    // Strict brevity caps (e.g. time_trouble <= 16 words, tilt_spiral <= 16 words):
    // cut at the last clean clause boundary if possible, and strip dangling tail words.
    let slice = words.slice(0, max);
    const joinedSlice = slice.join(' ');
    const clauseBreakIdx = Math.max(
        joinedSlice.lastIndexOf(' — '),
        joinedSlice.lastIndexOf(' – '),
        joinedSlice.lastIndexOf('; '),
        joinedSlice.lastIndexOf(', ')
    );
    if (clauseBreakIdx > 0) {
        const beforeClause = joinedSlice.slice(0, clauseBreakIdx).trim();
        if (wordCount(beforeClause) >= 5) {
            slice = beforeClause.split(/\s+/).filter(Boolean);
        }
    }
    while (slice.length > 4) {
        const lastClean = slice[slice.length - 1].toLowerCase().replace(/[^a-z]/g, '');
        if (!DANGLING_TAIL_WORDS.has(lastClean)) break;
        slice.pop();
    }
    const clipped = balanceParentheses(slice.join(' ').replace(/[,;:\-—–]+$/, ''));
    return /[.!?]$/.test(clipped) ? clipped : `${clipped}.`;
}

function lowercaseLead(str = '') {
    const s = String(str || '').trim();
    if (!s) return '';
    if (/^(?:White|Black|I\b|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8])/.test(s)) return s;
    return s[0].toLowerCase() + s.slice(1);
}

export function stripEngineJargon(text = '') {
    return String(text || '')
        // Strip parenthetical cp notes like "(-320 cp)", "(+150 cp vs Best)", "(threat swing: +240 cp for White)"
        .replace(/\s*\([^)]*[+-]?\d+\s*cp[^)]*\)/gi, '')
        .replace(/\s*\([^)]*\bcp\b[^)]*\)/gi, '')
        // Strip bare cp numbers like "-2 cp" or "+150 cp"
        .replace(/\s*[+-]?\d+\s*cp\b/gi, '')
        .replace(/\bΔcp\s*=\s*[+-]?\d+/gi, '')
        // Strip raw legal move-count phrases ("has 9 legal moves", "with 4 safe moves")
        .replace(/\bhas\s+\d+\s+(?:safe\s+|legal\s+)?moves?\b/gi, 'has active options')
        .replace(/\bwith\s+\d+\s+(?:safe\s+|legal\s+)?moves?\b/gi, 'with active options')
        .replace(/\b\d+\s+legal\s+moves?\b/gi, 'active options')
        // Strip multi-ply PGN dumps inside parentheses e.g. "(6.Nxc7+ Kd8 7.Nxd5)"
        .replace(/\s*\(\s*\d+\.(?:\.\.)?\s*[^)]{8,}\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([.,!?;:])/g, '$1')
        .trim();
}

function cleanHumanSpeech(text = '') {
    let out = stripEngineJargon(text)
        // Strip stray markdown bold/italic formatting so ZONOS3 & chat never show **a3**
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/\*\*/g, '')
        // Strip raw engine reply splices like "threatens White replies Nc3"
        .replace(/\bthreatens\s+(?:White|Black)\s+(?:replies|plays)\s+/gi, 'threatens ')
        // Strip bare truncated "Habit:" fragments
        .replace(/^Habit:\s*(?:then\s+)?/i, '')
        // Fix robotic all-caps negation strings like "the e2 queen is NOT pinned"
        .replace(/\bthe\s+([a-h][1-8])\s+(queen|rook|bishop|knight|pawn|king)\s+is\s+NOT\s+(pinned|attacked|defended|trapped|hanging)\b/gi,
            (_, sq, pc, st) => `the ${pc.toLowerCase()} on ${sq.toLowerCase()} isn't ${st.toLowerCase()}`)
        .replace(/\b(is|are|was|were)\s+NOT\s+(pinned|attacked|defended|trapped|hanging|legal|safe|free)\b/g,
            (_, v, st) => `${v === 'is' ? "isn't" : v === 'are' ? "aren't" : v === 'was' ? "wasn't" : "weren't"} ${st.toLowerCase()}`)
        // Fix awkward debrief grammar slip ("keeping spot") and modal + 3rd-person verb slips ("would trades")
        .replace(/\bkeeping\s+spot\b/gi, 'keeping a sharp eye')
        .replace(/\b(would|could|can|will|may|might|should|to)\s+(trades|captures|exchanges|grabs|wins)\b/gi, (_, modal, verb) => {
            const baseMap = { trades: 'trade', captures: 'capture', exchanges: 'exchange', grabs: 'grab', wins: 'win' };
            return `${modal} ${baseMap[verb.toLowerCase()] || verb}`;
        })
        // Fix mid-sentence capitalization after em-dash (e.g. "Skip Nxf7 — Keep" -> "Skip Nxf7 — keep")
        .replace(/(\b(?:Skip|Avoid|Play|Try|Push)\s+(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]?)\s+[—–-]\s+)(Keep|Play|Hold|Use|Build|Take|Stay|Save|Bring|Move|Focus|Leave|Push|Trade|Castle|Defend|Attack|Don't)\b/g,
            (_, pre, word) => `${pre}${word[0].toLowerCase()}${word.slice(1)}`)
        // Turn Black move ellipsis "...bxa6" / "...Kxh7" / "...Nxf6" into natural spoken SAN
        .replace(/(^|\s)\.{2,3}(?=(?:O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]))/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (out && /^[a-z]/.test(out) && !/^[a-h][1-8]\b/.test(out) && !/^[a-h]x[a-h][1-8]\b/.test(out)) {
        out = out[0].toUpperCase() + out.slice(1);
    }

    // Enforce at most 1 question mark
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

function stripLeadingDots(san = '') {
    return String(san || '').replace(/^\.+/, '').trim();
}

function escapeRx(str = '') {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSquares(text = '') {
    const found = new Set();
    for (const m of String(text || '').matchAll(/(?<![a-z0-9])([a-h][1-8])(?![a-z0-9])/gi)) {
        found.add(m[1].toLowerCase());
    }
    return [...found];
}

function humanizePlyRefs(text = '') {
    return String(text || '')
        .replace(/\(\s*ply\s*(\d+)\s*\)/gi, (_, n) => `(around move ${Math.max(1, Math.ceil(Number(n) / 2))})`)
        .replace(/\b(?:at|on)\s+ply\s*(\d+)\b/gi, (_, n) => `around move ${Math.max(1, Math.ceil(Number(n) / 2))}`)
        .replace(/\bply\s*(\d+)\b/gi, (_, n) => `around move ${Math.max(1, Math.ceil(Number(n) / 2))}`);
}

const WHITELIST_SAN_RX = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?)[+#!?]?\b/g;
const WHITELIST_PAWN_CONTEXT_RX = /(?:(?:^|[.!?\n]\s*|(?:\b(?:play(?:ing)?|push(?:ing|ed)?|try(?:ing)?|advanc(?:e|ing)|move\s+to|with|after|better(?:\s+alternative)?\s*:|best\s+move\s*:|instead\s+of|start\s+with)\s+)))([a-h][2-7])(?![a-z0-9-])/gi;
const WHITELIST_MOTIF_PATTERNS = Object.freeze([
    ['pin', /\bpin(?:s|ned|ning)?\b/i],
    ['fork', /\bfork(?:s|ed|ing)?\b|\bdouble\s+attack\b/i],
    ['skewer', /\bskewer(?:s|ed|ing)?\b/i],
    ['discovered', /\bdiscovered\b|\buncover(?:s|ed|ing)?\b/i],
    ['smothered', /\bsmothered\b/i],
    ['checkmate', /\bcheckmate\b|\bmate\b|#/i],
    ['trapped', /\btrapped\b|\bno\s+safe\s+square/i],
    ['en_passant', /\ben\s+passant\b/i],
    ['overload', /\boverload(?:ed|s|ing)?\b|\bdeflect/i],
    ['stalemate', /\bstalemate\b/i]
]);

function normalizeWhitelistSan(raw = '') {
    const s = stripLeadingDots(String(raw || ''))
        .replace(/[+#!?.,;:]+$/g, '')
        .trim();
    if (!s) return '';
    if (/^o-o-o$/i.test(s)) return 'O-O-O';
    if (/^o-o$/i.test(s)) return 'O-O';
    return s;
}

function buildAllowedWhitelist(brief = null, {
    fen = '',
    beforeFen = '',
    question = '',
    verifiedDraft = ''
} = {}) {
    const squares = new Set();
    const sans = new Set();
    const motifs = new Set();
    const me = brief?.playerColor === 'b' ? 'b' : 'w';
    const hidePlayerBest = Boolean(brief && shouldHideMoves(brief.revealPolicy));

    const addSquare = sq => {
        if (typeof sq === 'string' && /^[a-h][1-8]$/i.test(sq.trim())) {
            squares.add(sq.trim().toLowerCase());
        }
    };
    const addUci = uci => {
        if (typeof uci === 'string' && /^[a-h][1-8][a-h][1-8]/i.test(uci.trim())) {
            const cleanUci = uci.trim().toLowerCase();
            squares.add(cleanUci.slice(0, 2));
            squares.add(cleanUci.slice(2, 4));
        }
    };
    const addSan = raw => {
        const norm = normalizeWhitelistSan(raw);
        if (!norm) return;
        sans.add(norm);
        if (norm === 'O-O') {
            squares.add(me === 'w' ? 'g1' : 'g8');
            return;
        }
        if (norm === 'O-O-O') {
            squares.add(me === 'w' ? 'c1' : 'c8');
            return;
        }
        const destM = norm.match(/([a-h][1-8])(?:=[QRBN])?$/);
        if (destM) squares.add(destM[1].toLowerCase());
    };
    const addFromText = text => {
        if (!text || typeof text !== 'string') return;
        for (const sq of extractSquares(text)) squares.add(sq);
        for (const m of text.matchAll(WHITELIST_SAN_RX)) {
            addSan(m[1]);
        }
        for (const m of text.matchAll(WHITELIST_PAWN_CONTEXT_RX)) {
            addSan(m[1].toLowerCase());
        }
        if (/\bcastl(?:e|ed|ing)\b/i.test(text)) {
            const mentionsLong = /\b(?:long|queenside)\b/i.test(text);
            const mentionsShort = /\b(?:short|kingside)\b/i.test(text);
            if (mentionsLong && !mentionsShort) {
                addSan('O-O-O');
            } else if (mentionsShort && !mentionsLong) {
                addSan('O-O');
            } else {
                addSan('O-O');
                addSan('O-O-O');
            }
        }
    };

    const qText = String(question || brief?.question || '');
    const draftText = String(verifiedDraft || brief?.verifiedDraft || '');
    const causalFacts = Array.isArray(brief?.causalFacts) ? brief.causalFacts : [];

    addFromText(draftText);
    for (const f of causalFacts) addFromText(f);
    addFromText(brief?.gameArcLine);
    addFromText(qText);

    // Played move
    const pm = brief?.playedMove;
    if (pm && typeof pm === 'object') {
        addSquare(pm.from);
        addSquare(pm.to);
        addSan(pm.san);
    }

    // Opponent expected reply & player follow-up when stm !== playerColor
    if (brief?.opponentExpectedReply) {
        addSan(brief.opponentExpectedReply.san);
        addUci(brief.opponentExpectedReply.uci);
    }
    if (brief?.opponentTurnFollowUpSan) {
        addSan(brief.opponentTurnFollowUpSan);
    }
    if (brief?.activeForcedMate?.threatSan) {
        addSan(brief.activeForcedMate.threatSan);
    }
    if (brief?.activeForcedMate?.defenseSan && !hidePlayerBest) {
        addSan(brief.activeForcedMate.defenseSan);
    }
    if (brief?.bestMove && brief?.isPlayerTurn !== false) {
        addSquare(brief.bestMove.from);
        addSquare(brief.bestMove.to);
        addUci(brief.bestMove.uci);
        if (!hidePlayerBest) {
            addSan(brief.bestMove.san);
        }
    }

    // Causal structures
    const causal = brief?.causal || null;
    if (causal && typeof causal === 'object') {
        const bm = causal.bestMove;
        if (bm && typeof bm === 'object' && brief?.isPlayerTurn !== false) {
            addSquare(bm.from);
            addSquare(bm.to);
            addUci(bm.uci);
            if (!hidePlayerBest) {
                addSan(bm.san);
                addFromText(bm.reason);
            }
            if (bm.skewer) {
                addSquare(bm.skewer.front?.square);
                addSquare(bm.skewer.behind?.square);
            }
            if (bm.knightOutpost) {
                addSquare(bm.knightOutpost.square || bm.knightOutpost.outpostSq);
            }
        }
        if (causal.knightOutpost) {
            addSquare(causal.knightOutpost.square || causal.knightOutpost.outpostSq);
        }
        const ref = causal.refutation;
        if (ref && typeof ref === 'object') {
            addSan(ref.firstMove || ref.firstMoveSan);
            addUci(ref.firstMoveUci);
            if (Array.isArray(ref.plainSeq)) ref.plainSeq.forEach(addSan);
            else addFromText(ref.plainSeq);
            addSquare(ref.losesPiece?.square);
            addFromText(ref.summary);
            addFromText(ref.secondTurnDepth);
        }
        const nmt = causal.nullMoveThreat;
        if (nmt && typeof nmt === 'object') {
            addSan(nmt.firstMove || nmt.firstMoveSan);
            addUci(nmt.firstMoveUci);
            if (Array.isArray(nmt.plainSeq)) nmt.plainSeq.forEach(addSan);
            else addFromText(nmt.plainSeq);
            addSquare(nmt.losesPiece?.square);
            addFromText(nmt.summary);
        }
        const cf = causal.counterfactual;
        if (cf && typeof cf === 'object') {
            addUci(cf.askedUci);
            addSan(cf.askedSan);
            if (!hidePlayerBest) {
                addSan(cf.bestAlternativeSan);
                addFromText(cf.bestAlternativeReason);
            }
            addFromText(cf.refutationSummary);
            addFromText(cf.comparisonSummary);
            addFromText(cf.secondTurnDepth);
            if (Array.isArray(cf.playedSeq)) cf.playedSeq.forEach(addSan);
            if (cf.refutation && typeof cf.refutation === 'object') {
                addSan(cf.refutation.firstMove || cf.refutation.firstMoveSan);
                addUci(cf.refutation.firstMoveUci);
                if (Array.isArray(cf.refutation.plainSeq)) cf.refutation.plainSeq.forEach(addSan);
                addSquare(cf.refutation.losesPiece?.square);
                addFromText(cf.refutation.summary);
                addFromText(cf.refutation.secondTurnDepth);
            }
        }
        const tpa = causal.topicPieceAnalysis;
        if (tpa && typeof tpa === 'object') {
            addSquare(tpa.square);
            if (Array.isArray(tpa.safeMoves)) {
                for (const sm of tpa.safeMoves) {
                    if (typeof sm === 'string') addSan(sm);
                    else if (sm && typeof sm === 'object') {
                        addSan(sm.san);
                        addSquare(sm.from);
                        addSquare(sm.to);
                    }
                }
            }
            if (Array.isArray(tpa.attackers)) {
                for (const a of tpa.attackers) {
                    if (typeof a === 'string') addFromText(a);
                    else if (a && typeof a === 'object') addSquare(a.square);
                }
            }
            if (Array.isArray(tpa.defenders)) {
                for (const d of tpa.defenders) {
                    if (typeof d === 'string') addFromText(d);
                    else if (d && typeof d === 'object') addSquare(d.square);
                }
            }
        }
        if (Array.isArray(causal.rayChecks)) {
            for (const ray of causal.rayChecks) {
                addSquare(ray?.fromSq);
                addSquare(ray?.toSq);
                if (Array.isArray(ray?.blockers)) {
                    for (const blk of ray.blockers) addSquare(blk?.square);
                }
            }
        }
        if (Array.isArray(causal.enemyRelativePins)) {
            for (const pin of causal.enemyRelativePins) {
                addSquare(pin?.pinner);
                addSquare(pin?.pinned);
                addSquare(pin?.behind);
            }
        }
        if (causal.stoppedMateThreat) {
            if (typeof causal.stoppedMateThreat === 'string') addFromText(causal.stoppedMateThreat);
            else {
                addSan(causal.stoppedMateThreat.san);
                addFromText(causal.stoppedMateThreat.summary);
            }
        }
        if (causal.playerImmediateThreat) {
            if (typeof causal.playerImmediateThreat === 'string') addFromText(causal.playerImmediateThreat);
            else {
                addSan(causal.playerImmediateThreat.san);
                addFromText(causal.playerImmediateThreat.summary);
            }
        }
    }

    // Steering focus
    const st = brief?.steering || null;
    if (st && typeof st === 'object') {
        addSquare(st.primaryFocus?.square);
        addSquare(st.topic?.focusSquare);
        addSquare(st.topic?.askedMove?.move?.from);
        addSquare(st.topic?.askedMove?.move?.to);
        addSan(st.topic?.askedMove?.move?.san);
    }

    // Debrief turning points / moves
    const debrief = brief?.debrief || null;
    if (debrief && typeof debrief === 'object') {
        if (debrief.biggestMistake) {
            addSan(debrief.biggestMistake.rawSan);
            addFromText(debrief.biggestMistake.san);
            addFromText(debrief.biggestMistake.summary);
        }
        if (Array.isArray(debrief.turningPoints)) {
            for (const tp of debrief.turningPoints) {
                addSan(tp?.rawSan);
                addFromText(tp?.san);
                addFromText(tp?.summary);
            }
        }
        addFromText(debrief.rootCause?.summary);
        addFromText(debrief.summary);
    }

    // Strategic concepts & prophylaxis whitelist integration (v12)
    const strategic = brief?.strategic || null;
    if (strategic && typeof strategic === 'object') {
        const addStrategicMotif = m => {
            const key = String(m || '').trim().toLowerCase();
            if (!key) return;
            motifs.add(key);
            if (/mate|checkmate/.test(key)) motifs.add('checkmate');
            if (/stalemate/.test(key)) motifs.add('stalemate');
            if (/pin/.test(key)) motifs.add('pin');
            if (/fork|double_attack/.test(key)) motifs.add('fork');
            if (/skewer/.test(key)) motifs.add('skewer');
            if (/discover/.test(key)) motifs.add('discovered');
            if (/trapped/.test(key)) motifs.add('trapped');
            if (/overload|deflect/.test(key)) motifs.add('overload');
        };
        const pc = strategic.primaryConcept;
        if (pc && typeof pc === 'object') {
            if (Array.isArray(pc.squares)) pc.squares.forEach(addSquare);
            if (Array.isArray(pc.motifs)) pc.motifs.forEach(addStrategicMotif);
            if (pc.avoidMove) addSan(pc.avoidMove);
            if (!hidePlayerBest) {
                if (pc.recommendedMove) addSan(pc.recommendedMove);
                if (Array.isArray(pc.sans)) pc.sans.forEach(addSan);
                addFromText(pc.explanation);
            }
            addFromText(pc.habit);
        }
        const proph = strategic.prophylaxis;
        if (proph && typeof proph === 'object') {
            if (Array.isArray(proph.squares)) proph.squares.forEach(addSquare);
            if (Array.isArray(proph.sans)) proph.sans.forEach(addSan);
            if (Array.isArray(proph.motifs)) proph.motifs.forEach(addStrategicMotif);
            if (proph.candidateSan) addSan(proph.candidateSan);
            if (proph.preventedThreatSan) addSan(proph.preventedThreatSan);
            addFromText(proph.explanation);
            addFromText(proph.habit);
        }
    }

    // Allowed motifs strictly from verifiedDraft + causalFacts + question (+ checkmate terminal flag)
    const motifCorpus = [draftText, ...causalFacts, qText].filter(Boolean).join(' ');
    for (const [motifKey, motifRx] of WHITELIST_MOTIF_PATTERNS) {
        if (motifRx.test(motifCorpus)) {
            motifs.add(motifKey);
        }
    }
    if (brief?.isCheckmate) motifs.add('checkmate');

    return { squares, sans, motifs };
}

function resolvePlayedMoveObj(playedMove, beforeFen, fen) {
    if (playedMove && typeof playedMove === 'object' && (playedMove.san || playedMove.piece || playedMove.to)) {
        if (!playedMove.color && beforeFen && typeof beforeFen === 'string') {
            const stm = beforeFen.trim().split(/\s+/)[1];
            if (stm === 'w' || stm === 'b') {
                return { ...playedMove, color: stm };
            }
        }
        return playedMove;
    }
    if (typeof playedMove === 'string' && playedMove.trim()) {
        const san = stripLeadingDots(playedMove);
        const piece = PIECE_NAME_FROM_SAN[san[0]] || 'p';
        const stm = beforeFen && typeof beforeFen === 'string' ? beforeFen.trim().split(/\s+/)[1] : undefined;
        return { san, piece, color: (stm === 'w' || stm === 'b') ? stm : undefined, captured: /x/.test(san) ? 'p' : undefined };
    }
    if (beforeFen && fen) {
        try {
            const inferred = findPlayedMove(beforeFen, fen);
            if (inferred) return inferred;
        } catch {
            // ignore invalid FENs
        }
    }
    return null;
}

function extractStoppedMateSummary(causal, playedMove, playerColor) {
    const smt = causal?.stoppedMateThreat;
    if (!smt) return '';
    if (typeof smt === 'string') return smt.trim();
    if (smt.summary && String(smt.summary).trim()) return String(smt.summary).trim();
    const movedSan = playedMove?.san ? stripLeadingDots(playedMove.san) : 'That move';
    const oppSide = playerColor === 'b' ? 'White' : 'Black';
    const threatSan = smt.san ? stripLeadingDots(smt.san) : 'checkmate';
    return `${movedSan} is a clutch defensive find — it directly stops ${oppSide}'s checkmate threat (${threatSan}).`;
}

function extractPlayerImmediateThreat(causal) {
    const pit = causal?.playerImmediateThreat;
    if (!pit) return '';
    if (typeof pit === 'string') {
        const s = pit.trim();
        if (/^[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?$/.test(s)) {
            return `That forced recapture gets out of check and now threatens ${stripLeadingDots(s)} on the next move (not check yet).`;
        }
        return s;
    }
    if (pit.summary && String(pit.summary).trim()) return String(pit.summary).trim();
    if (pit.san) return `That forced recapture gets out of check and now threatens ${stripLeadingDots(pit.san)} on the next move (not check yet).`;
    return '';
}

function extractComebackContext(emotional) {
    const cc = emotional?.comebackContext;
    if (!cc) return '';
    if (typeof cc === 'string') return cc.trim();
    if (cc.summary && String(cc.summary).trim()) return String(cc.summary).trim();
    return '';
}

function extractRushedPaceNote(emotional) {
    const rpn = emotional?.rushedPaceNote;
    if (!rpn) return '';
    if (typeof rpn === 'string') return rpn.trim();
    if (rpn.summary && String(rpn.summary).trim()) return String(rpn.summary).trim();
    return '';
}

function extractSecondTurnDepth(causal) {
    const raw = causal?.counterfactual?.secondTurnDepth
        || causal?.counterfactual?.refutation?.secondTurnDepth
        || causal?.refutation?.secondTurnDepth
        || causal?.secondTurnDepth
        || null;
    if (!raw) return '';
    if (typeof raw === 'string') return stripEngineJargon(raw.trim());
    if (typeof raw === 'object' && raw.summary) return stripEngineJargon(String(raw.summary).trim());
    return '';
}

function formatBestMoveWithReason(fen, me, bestMove, { label = 'Best move', hidePlayerMove = false } = {}) {
    if (!bestMove) return '';
    const san = bestMove.san ? stripLeadingDots(bestMove.san) : '';
    const reason = bestMove.reason ? stripEngineJargon(String(bestMove.reason).trim()) : '';
    if (hidePlayerMove) {
        if (reason) return `Key idea: ${reason}`;
        return describeBestMovePurpose(fen, me, bestMove, { hidePlayerMove: true });
    }
    if (san && reason) {
        const cleanReason = reason.replace(/\.$/, '');
        if (new RegExp(`(?<![A-Za-z0-9])${escapeRx(san.replace(/[+#!?]+$/g, ''))}[+#]?(?![A-Za-z0-9])`).test(cleanReason)) {
            return `${cleanReason}.`;
        }
        return `${label}: ${san} — ${lowercaseLead(cleanReason)}.`;
    }
    const purpose = describeBestMovePurpose(fen, me, bestMove, { hidePlayerMove: false });
    if (purpose) return purpose;
    return san ? `${label}: ${san}.` : '';
}

const GAME_REVIEW_Q_RX = /\b(?:review\s+(?:my|this|the)\s+game|how\s+did\s+i\s+play|post[- ]?game\s+(?:debrief|review|summary)|give\s+me\s+(?:a\s+)?(?:concise\s+)?(?:post[- ]?game\s+)?debrief|game\s+debrief|what\s+was\s+my\s+biggest\s+mistake|where\s+did\s+(?:things|i)\s+go\s+(?:wrong|off\s+the\s+rails)|what\s+(?:one\s+habit\s+)?should\s+i\s+practice(?:\s+next)?|what\s+worked\s+well\s+in\s+my\s+\w+\s+strategy)\b/i;

export function isGameReviewQuestion(question = '') {
    const q = String(question || '').trim();
    if (!q) return false;
    return GAME_REVIEW_Q_RX.test(q);
}

function isExplicitStrategicQuestion(question = '') {
    const q = String(question || '').trim();
    if (!q) return false;
    return /\b(?:weak(?:est)?\s+squares?|weaknesses?\s+and\s+targets|holes?|pawn\s+breaks?|rook\s+lift|open[- ]?file\s+rook|endgame|head(?:ing)?\s+into\s+an?\s+endgame|queens?\s+(?:are|get)\s+(?:off|traded)|pawn\s+storm|kingside\s+(?:attack|plan)|after\s+castl(?:e|ing)|can\s+i\s+castle\s+(?:long|short|queenside|kingside)|castle\s+long|where\s+should\s+my\s+king|knight\s+(?:is\s+)?better\s+than\s+(?:their|the)\s+bishop|knight[- ]?(?:vs\.?|versus)[- ]?bishop|iqp|isolated\s+(?:[a-h][1-8]\s+)?(?:[a-h]-?)?pawn)\b/i.test(q)
        || (/\b[a-h]-?file\b/i.test(q) && /\b(?:queenside|kingside)\b/i.test(q));
}

function isOpponentAutoMove({ isAutomatic = false, playerColor = 'w', causal = null, playedMove = null, beforeFen = '', fen = '' } = {}) {
    if (!isAutomatic) return false;
    const me = playerColor === 'b' ? 'b' : 'w';
    if (causal?.playedBy === 'opponent') return true;
    const resolved = resolvePlayedMoveObj(playedMove, beforeFen, fen);
    return Boolean(resolved && resolved.color && resolved.color !== me);
}

function resolveDebriefFromGameArc(gameArc, playerColor = 'w', recurringHabit = null) {
    if (!gameArc || typeof gameArc !== 'object') return null;
    if (gameArc.debrief && typeof gameArc.debrief === 'object') {
        return gameArc.debrief;
    }
    if (typeof gameArc.buildGameDebrief === 'function') {
        try {
            const built = gameArc.buildGameDebrief(playerColor);
            if (built && typeof built === 'object') return built;
        } catch {}
    }
    const turningPoints = Array.isArray(gameArc.turningPoints)
        ? [...gameArc.turningPoints]
            .sort((a, b) => (b.magnitude || 0) - (a.magnitude || 0) || (a.ply || 0) - (b.ply || 0))
            .slice(0, 2)
        : [];
    const rootCause = (Array.isArray(gameArc.rootCauses) && gameArc.rootCauses[0])
        || (gameArc.narrativeSummary ? { summary: gameArc.narrativeSummary } : null);
    const habitFromRecurring = typeof recurringHabit === 'string'
        ? recurringHabit
        : (recurringHabit?.summary || recurringHabit?.habitReframe || recurringHabit?.label || '');
    const takeawayHabit = habitFromRecurring
        || (rootCause?.causeId === 'king_shield_weakened'
            ? 'Keep the pawns in front of your king intact unless a concrete tactic truly requires pushing them.'
            : rootCause?.causeId === 'early_queen_exposure'
                ? 'Develop your knights and bishops off the back rank before bringing your queen out early.'
                : rootCause?.causeId === 'skipped_castling'
                    ? 'Prioritize castling early before opening central lines.'
                    : 'After each opponent move, check their immediate threat first, then improve your worst-placed piece.');
    const tpSummary = turningPoints.length
        ? turningPoints.map(tp => tp.summary).filter(Boolean).join(' ')
        : 'The game stayed balanced without a single decisive evaluation cliff.';
    return {
        turningPoints,
        rootCause,
        takeawayHabit,
        summary: [tpSummary, rootCause?.summary || '', `Next game habit: ${takeawayHabit}`].filter(Boolean).join(' ')
    };
}

function detectCheckmateState(fen, causal = null, playerColor = 'w') {
    const me = playerColor === 'b' ? 'b' : 'w';
    const board = fen ? safeBoardForBrief(fen) : null;
    if (board && board.in_check() && board.in_checkmate()) {
        const winner = board.turn() === 'w' ? 'b' : 'w';
        return { isCheckmate: true, winner, playerWon: winner === me };
    }
    if (causal?.isCheckmate) {
        const winner = causal.winner || causal.checkmateWinner || null;
        return {
            isCheckmate: true,
            winner,
            playerWon: winner ? winner === me : (causal.playedBy !== 'opponent')
        };
    }
    return { isCheckmate: false, winner: null, playerWon: false };
}

function extractThreatSignature(causal = null) {
    if (!causal || typeof causal !== 'object') {
        return { moves: [], summaries: [] };
    }
    const moves = new Set();
    const summaries = [];
    const addMove = raw => {
        const clean = stripLeadingDots(String(raw || '')).replace(/[+#!?]+$/g, '').trim().toLowerCase();
        if (clean.length >= 2) moves.add(clean);
    };
    const addSummary = raw => {
        const clean = stripEngineJargon(String(raw || '')).trim().toLowerCase();
        if (clean.length >= 12) {
            summaries.push(clean);
            const m = clean.match(/\b(?:plays?|replies(?:\s+with)?|threatens?|with)\s+(o-o-o|o-o|[kqrbn][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/i);
            if (m) addMove(m[1]);
        }
    };
    if (causal.nullMoveThreat) {
        addMove(causal.nullMoveThreat.firstMove || causal.nullMoveThreat.firstMoveSan || causal.nullMoveThreat.bestSan);
        addSummary(causal.nullMoveThreat.summary);
    }
    if (causal.refutation) {
        addMove(causal.refutation.firstMove || causal.refutation.firstMoveSan);
        addSummary(causal.refutation.summary);
    }
    return { moves: [...moves], summaries };
}

function threatWarningWordSet(text = '') {
    const stop = new Set(['the', 'a', 'an', 'is', 'are', 'to', 'of', 'in', 'on', 'for', 'with', 'that', 'this', 'it', 'your', 'their', 'you', 'they', 'and', 'or', 'but', 'so', 'still', 'just', 'right', 'now', 'plays', 'black', 'white']);
    return new Set((String(text || '').toLowerCase().match(/[a-z0-9]{2,}/g) || []).filter(w => !stop.has(w)));
}

function matchesRecentThreatWarning(curSig, recentWarnings = [], currentPly = null) {
    if (!Array.isArray(recentWarnings) || recentWarnings.length === 0) return false;
    if (!curSig || (!curSig.moves.length && !curSig.summaries.length)) return false;

    for (const item of recentWarnings) {
        if (!item) continue;
        if (typeof item === 'object' && Number.isFinite(currentPly) && Number.isFinite(item.ply)) {
            const gap = currentPly - item.ply;
            if (gap <= 0 || gap > 4) continue;
        }
        const prevMoves = new Set();
        const prevTexts = [];
        if (typeof item === 'string') {
            const s = item.trim().toLowerCase();
            if (s) prevTexts.push(s);
            for (const m of s.matchAll(/\b(o-o-o|o-o|[kqrbn][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/gi)) {
                prevMoves.add(m[1].toLowerCase());
            }
        } else if (typeof item === 'object') {
            for (const mv of [item.threatMove, item.firstMove, item.move]) {
                const clean = stripLeadingDots(String(mv || '')).replace(/[+#!?]+$/g, '').trim().toLowerCase();
                if (clean.length >= 2) prevMoves.add(clean);
            }
            for (const txt of [item.threatSummary, item.summary, item.text, item.topic]) {
                const clean = String(txt || '').trim().toLowerCase();
                if (clean.length >= 10) {
                    prevTexts.push(clean);
                    const m = clean.match(/\b(?:plays?|replies(?:\s+with)?|threatens?|with)\s+(o-o-o|o-o|[kqrbn][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/i);
                    if (m) prevMoves.add(m[1].toLowerCase());
                }
            }
        }

        if (curSig.moves.some(m => prevMoves.has(m))) return true;
        for (const curSum of curSig.summaries) {
            const curWords = threatWarningWordSet(curSum);
            for (const prevTxt of prevTexts) {
                if (curSum === prevTxt || (curSum.length >= 18 && prevTxt.includes(curSum)) || (prevTxt.length >= 18 && curSum.includes(prevTxt))) {
                    return true;
                }
                if (curWords.size >= 3) {
                    const prevWords = threatWarningWordSet(prevTxt);
                    if (prevWords.size >= 3) {
                        const inter = [...curWords].filter(w => prevWords.has(w)).length;
                        const union = new Set([...curWords, ...prevWords]).size;
                        if (union > 0 && inter / union >= 0.55) return true;
                    }
                }
            }
        }
    }
    return false;
}

function threatAlreadyMentionedRecently(recentCoachMessages = [], nullMoveThreat = null) {
    if (!Array.isArray(recentCoachMessages) || recentCoachMessages.length === 0) return false;
    const recent = recentCoachMessages.filter(m => m && (!Number.isFinite(m.plyAgo) || m.plyAgo <= 4));
    if (!recent.length) return false;
    if (!nullMoveThreat || typeof nullMoveThreat !== 'object') return false;
    const threatSan = stripLeadingDots(String(nullMoveThreat.firstMove || nullMoveThreat.firstMoveSan || nullMoveThreat.bestSan || ''))
        .replace(/[+#!?]+$/g, '')
        .trim()
        .toLowerCase();
    const threatSummary = stripEngineJargon(String(nullMoveThreat.summary || '')).trim().toLowerCase();
    const threatWords = threatWarningWordSet(threatSummary);
    const isBackRankThreat = /back[\s-]?rank|d1|e1|d8|e8|mate/i.test(`${threatSummary} ${threatSan} ${nullMoveThreat.motif || ''}`);

    for (const msg of recent) {
        const text = String(msg.text || msg.summary || '').toLowerCase();
        const topic = String(msg.topic || '').toLowerCase();
        const combined = `${topic} ${text}`.trim();
        if (!combined) continue;
        if (threatSan && threatSan.length >= 2 && new RegExp(`(?<![a-z0-9])${escapeRx(threatSan)}(?![a-z0-9])`, 'i').test(combined)) {
            return true;
        }
        if (isBackRankThreat && /back[\s_-]?rank/i.test(combined)) {
            return true;
        }
        if (threatWords.size >= 3) {
            const msgWords = threatWarningWordSet(combined);
            if (msgWords.size >= 3) {
                const inter = [...threatWords].filter(w => msgWords.has(w)).length;
                const union = new Set([...threatWords, ...msgWords]).size;
                if (union > 0 && inter / union >= 0.45) return true;
            }
        }
    }
    return false;
}

/**
 * 1. Strict Coaching Value Gate (Anti-"Captain Obvious" + Inner-Game Flow Protection + Anti-Chatter Governor).
 * Decides whether Pena should speak automatically or stay respectfully quiet.
 */
export function evaluateCoachingValue({
    fen,
    beforeFen = '',
    playerColor = 'w',
    causal = null,
    gameArc = null,
    emotionalState = null,
    recurringHabit = null,
    isAutomatic = true,
    moveGrade = '',
    playedMove = null,
    currentPly = null,
    lastSpokenPly = null,
    recentAutoPlies = [],
    recentAutoThreats = [],
    recentAutoTopics = [],
    previousReplies = [],
    recentRootCauses = [],
    userThinkingMs = null,
    repeatedThreat = false,
    recentCoachMessages = [],
    clockCoaching = null,
    clockContext = null,
    isRecapture = false
} = {}) {
    const isUserQuestion = isAutomatic === false;
    if (isUserQuestion) {
        return {
            speak: true,
            score: 100,
            category: 'user_question',
            reason: 'Direct player question'
        };
    }

    // Checkmate terminal state ALWAYS speaks cleanly (never silenced by cooldown or flow)
    const mateState = detectCheckmateState(fen, causal, playerColor);
    if (mateState.isCheckmate) {
        return {
            speak: true,
            score: 100,
            category: 'checkmate',
            reason: 'Game ended in checkmate'
        };
    }

    const effClockCoaching = clockCoaching || emotionalState?.clockCoaching || null;
    const hasNullMoveMateIn1 = Boolean(causal?.nullMoveThreat?.isMateIn1 || causal?.nullMoveThreat?.mateIn === 1);

    // Real-Time Pillar 4a: Active Calculation Silence — never interrupt a player actively thinking >= 8s!
    if (!isUserQuestion
        && Number.isFinite(Number(userThinkingMs))
        && Number(userThinkingMs) >= 8000
        && !causal?.isCheckmate
        && !hasNullMoveMateIn1) {
        return {
            speak: false,
            score: 5,
            category: 'silent_calculating',
            reason: 'Player is actively calculating — stay quiet.'
        };
    }

    // Real-Time Pillar 1: Clock Habit Trigger (opening overthinking or wasted time on forced recapture)
    if (!isUserQuestion && effClockCoaching?.mustSpeak) {
        return {
            speak: true,
            score: 85,
            category: 'clock_habit',
            reason: effClockCoaching.type
        };
    }

    const verdict = String(causal?.verdict || '').toLowerCase();
    const deltaCp = Number.isFinite(causal?.deltaCp) ? causal.deltaCp : null;
    const grade = String(moveGrade || '').toLowerCase();
    const isGradeBlunder = /\bblunder\b/.test(grade);
    const threatGainCp = Number.isFinite(causal?.nullMoveThreat?.gainCp) ? causal.nullMoveThreat.gainCp : 0;
    const hasNullMoveMate = Boolean(causal?.nullMoveThreat?.mateIn && causal.nullMoveThreat.mateIn > 0);
    const hasForcedMate = Boolean(
        (causal?.refutation?.mateIn && causal.refutation.mateIn > 0)
        || hasNullMoveMate
    );
    const hasRealThreat = Boolean(
        causal?.nullMoveThreat?.isRealThreat
        && (threatGainCp >= 160 || hasNullMoveMate)
    );
    const isOppMove = isOpponentAutoMove({ isAutomatic, playerColor, causal, playedMove, beforeFen, fen });
    const isPlayerBlunder = !isOppMove && (
        verdict === 'blunder'
        || isGradeBlunder
        || (deltaCp !== null && deltaCp <= -240)
        || Boolean(causal?.refutation?.mateIn && causal.refutation.mateIn > 0)
    );

    // Real-Time Pillar 4b: Anti-Nagging (repeatedThreat / recentCoachMessages, unless brand-new mate-in-1 or player blunder)
    const isBrandNewMateIn1 = Boolean(
        hasNullMoveMateIn1
        && !causal?.isPreExistingThreat
        && repeatedThreat !== true
        && !threatAlreadyMentionedRecently(recentCoachMessages, causal?.nullMoveThreat)
    );
    if (!isUserQuestion
        && !isPlayerBlunder
        && !isBrandNewMateIn1
        && (repeatedThreat === true || threatAlreadyMentionedRecently(recentCoachMessages, causal?.nullMoveThreat))) {
        return {
            speak: false,
            score: 10,
            category: 'silent_already_warned',
            reason: 'Already warned about this threat recently.'
        };
    }

    // Immediate Checkmates for the Player ALWAYS break silence!
    if (!isUserQuestion && causal?.playerMateIn1San) {
        return {
            speak: true,
            score: 95,
            category: 'winning_tactic',
            reason: 'Player has immediate checkmate in 1'
        };
    }

    // Anti-Chatter Governor #1: 2-ply auto-comment cooldown (bypassed ONLY for player blunders, forced mate, or checkmate)
    const effLastSpokenPly = Number.isFinite(lastSpokenPly)
        ? lastSpokenPly
        : (Array.isArray(recentAutoPlies) && recentAutoPlies.length
            ? Math.max(...recentAutoPlies.filter(Number.isFinite))
            : null);
    if (Number.isFinite(currentPly)
        && Number.isFinite(effLastSpokenPly)
        && currentPly > effLastSpokenPly
        && (currentPly - effLastSpokenPly) <= 2
        && !isPlayerBlunder
        && !hasForcedMate) {
        return {
            speak: false,
            score: 12,
            category: 'silent_cooldown',
            reason: `Spoke automatically ${currentPly - effLastSpokenPly} ply(s) ago; stay quiet unless blunder or forced mate`
        };
    }

    // Anti-Chatter Governor #2: Already-warned threat suppression (last 4 plies, unless threat escalated to mate or player blunder)
    const mergedWarnings = [
        ...(Array.isArray(recentAutoThreats) ? recentAutoThreats : []),
        ...(Array.isArray(recentAutoTopics) ? recentAutoTopics : [])
    ];
    const threatAlreadyWarned = !hasNullMoveMate
        && !isPlayerBlunder
        && mergedWarnings.length > 0
        && matchesRecentThreatWarning(extractThreatSignature(causal), mergedWarnings, currentPly);

    // Opponent-move POV gate: NEVER interrupt quietly on routine opponent moves; speak ONLY on real threats or opponent blunders!
    if (isOppMove) {
        const isOpponentBlunder = verdict === 'opponent_blunder' || (deltaCp !== null && deltaCp >= 200);
        if (causal?.playedBy === 'opponent' && causal?.isPreExistingThreat && !isOpponentBlunder) {
            return {
                speak: false,
                score: 12,
                category: 'silent_preexisting_threat',
                reason: 'Threat already existed before opponent move.'
            };
        }
        // Suppress automatic mid-trade null-move warnings right after a bishop/queen/pawn trade (e.g. 8...Bxh6, 14.Bxe6)
        if ((causal?.isPlannedTradeOrRecapture || isRecapture) && !isOpponentBlunder && !hasNullMoveMate) {
            return {
                speak: false,
                score: 15,
                category: 'silent_planned_trade',
                reason: 'Routine planned trade or recapture.'
            };
        }
        if (hasNullMoveMate) {
            return {
                speak: true,
                score: 95,
                category: 'real_threat',
                reason: 'Opponent last move created an immediate checkmate threat'
            };
        }
        if (isOpponentBlunder && causal?.refutation?.mateIn > 0) {
            return {
                speak: true,
                score: 90,
                category: 'opponent_blunder',
                reason: 'Opponent blundered into a forced checkmate for the player'
            };
        }
        if (hasRealThreat) {
            const nmMotif = String(causal?.nullMoveThreat?.motif || '').toUpperCase();
            const nmLoses = causal?.nullMoveThreat?.losesPiece || null;
            const isPositionalOppNoise = nmMotif === 'POSITIONAL_DAMAGE' && !nmLoses && !hasNullMoveMate;
            // Suppress routine opponent pawn-kicks against a single minor piece that has safe escape squares (e.g. 12...b4 kicking Nc3)
            let isRoutinePawnKick = false;
            const resolvedOppMove = playedMove && typeof playedMove === 'object' ? playedMove : null;
            const threatUci0 = causal?.nullMoveThreat?.pv?.[0] || '';
            if (resolvedOppMove
                && resolvedOppMove.piece === 'p'
                && !resolvedOppMove.captured
                && nmMotif === 'WINNING_CAPTURE'
                && !hasNullMoveMate
                && !isOpponentBlunder
                && nmLoses
                && (nmLoses.type === 'n' || nmLoses.type === 'b')
                && resolvedOppMove.to
                && threatUci0.startsWith(resolvedOppMove.to)
                && fen) {
                const oppB = safeBoardForBrief(fen);
                if (oppB && oppB.turn() === playerColor) {
                    const escapeMoves = getCachedVerboseMovesForBoard(oppB).filter(m => m.from === nmLoses.square);
                    if (escapeMoves.some(m => pinAwareSee(fen, m.from, m.to) >= 0)) {
                        isRoutinePawnKick = true;
                    }
                }
            }
            if (isPositionalOppNoise || isRoutinePawnKick) {
                return {
                    speak: false,
                    score: 15,
                    category: 'silent_obvious',
                    reason: isRoutinePawnKick
                        ? 'Routine pawn kick on a minor piece with safe retreat squares'
                        : 'Normal positional opponent move without concrete tactical loss'
                };
            }
            if (threatAlreadyWarned && !isOpponentBlunder) {
                return {
                    speak: false,
                    score: 14,
                    category: 'silent_already_warned',
                    reason: 'Already warned about this threat within the last 4 plies'
                };
            }
            if (!threatAlreadyWarned) {
                return {
                    speak: true,
                    score: 84,
                    category: 'real_threat',
                    reason: 'Opponent last move created a real threat'
                };
            }
        }
        if (isOpponentBlunder) {
            return {
                speak: true,
                score: 86,
                category: 'opponent_blunder',
                reason: 'Opponent blundered, creating a concrete opening for the player'
            };
        }
        return {
            speak: false,
            score: 15,
            category: 'silent_obvious',
            reason: 'Quiet opponent move without immediate threat or blunder'
        };
    }

    // Real-Time Pillar 4c: Routine planned trade or recapture suppression
    if (!isUserQuestion
        && (causal?.isPlannedTradeOrRecapture || isRecapture)
        && Math.abs(causal?.deltaCp || 0) < 100
        && !effClockCoaching?.mustSpeak
        && !isPlayerBlunder
        && !hasNullMoveMate) {
        return {
            speak: false,
            score: 15,
            category: 'silent_planned_trade',
            reason: 'Routine planned trade or recapture.'
        };
    }

    const hasPlayerImmediateThreat = Boolean(extractPlayerImmediateThreat(causal));
    if (isAutomatic && causal?.wasForcedMove && !hasPlayerImmediateThreat && !hasNullMoveMate) {
        return {
            speak: false,
            score: 15,
            category: 'silent_obvious',
            reason: 'Forced single legal recapture'
        };
    }

    const absDelta = deltaCp !== null ? Math.abs(deltaCp) : 0;

    const isGradeMistake = /\bmistake\b/.test(grade);
    const isGradeInaccuracy = /\binaccuracy\b/.test(grade);
    const isGradeClutch = /\b(?:brilliant|great|only\s+move)\b/.test(grade);

    const isBlunder = isPlayerBlunder;
    const isMistake = verdict === 'mistake'
        || isGradeMistake
        || (deltaCp !== null && deltaCp <= -150);
    const isInaccuracy = verdict === 'inaccuracy'
        || isGradeInaccuracy
        || (deltaCp !== null && deltaCp <= -80);

    const hasFlowBreakingThreat = Boolean(
        causal?.nullMoveThreat?.isRealThreat
        && (threatGainCp >= 180 || hasNullMoveMate)
    );

    const isWinningTactic = verdict === 'winning_tactic' || isGradeClutch;
    const isClutchComeback = emotionalState?.state === 'clutch_comeback' || Boolean(causal?.stoppedMateThreat);

    const hasPhaseTransition = Boolean(gameArc?.phaseTransition);
    const latestTurningPoint = Array.isArray(gameArc?.turningPoints) && gameArc.turningPoints.length
        ? gameArc.turningPoints[gameArc.turningPoints.length - 1]
        : null;
    const hasMajorTurningPoint = Boolean(
        latestTurningPoint
        && (
            (Number.isFinite(gameArc?.plyCount) && latestTurningPoint.ply === gameArc.plyCount)
            || (!Number.isFinite(gameArc?.plyCount) && (latestTurningPoint.magnitude || 0) >= 180)
        )
    );
    const hasRootCauseError = Boolean(
        Array.isArray(gameArc?.rootCauses)
        && gameArc.rootCauses.length > 0
        && (isBlunder || isMistake || isInaccuracy)
    );
    const hasRecurringHabitOnError = Boolean(
        recurringHabit && (isBlunder || isMistake || isInaccuracy)
    );

    // 1. Flow Protection (Inner Game): stay silent during accurate flow unless a real turning point occurs
    if (emotionalState?.state === 'in_the_zone_flow') {
        const majorTurningPoint = absDelta >= 180 || isBlunder || isMistake || hasFlowBreakingThreat || hasForcedMate;
        if (!majorTurningPoint) {
            return {
                speak: false,
                score: 10,
                category: 'silent_flow',
                reason: 'Player in flow on solid move; stay quiet'
            };
        }
    }

    // 2. Tilt Protection: dial back nagging on minor inaccuracies during a tilt spiral
    if (emotionalState?.state === 'tilt_spiral') {
        const minorOnly = !isBlunder && !hasForcedMate && !hasRealThreat && (deltaCp === null || deltaCp > -160);
        if (minorOnly) {
            return {
                speak: false,
                score: 15,
                category: 'silent_tilt_relief',
                reason: 'Dial back nagging during tilt spiral'
            };
        }
    }

    // 3. High-Value Triggers
    if (isBlunder || isMistake) {
        return {
            speak: true,
            score: isBlunder ? 95 : 85,
            category: isBlunder ? 'blunder' : 'mistake',
            reason: isBlunder ? 'Major blunder or forced tactical loss' : 'Significant mistake costing evaluation'
        };
    }

    if (hasRealThreat) {
        if (threatAlreadyWarned) {
            return {
                speak: false,
                score: 14,
                category: 'silent_already_warned',
                reason: 'Already warned about this threat within the last 4 plies'
            };
        }
        return {
            speak: true,
            score: causal.nullMoveThreat.mateIn ? 92 : 82,
            category: 'real_threat',
            reason: 'Serious unanswered opponent threat'
        };
    }

    if (isWinningTactic || isClutchComeback) {
        return {
            speak: true,
            score: 80,
            category: isClutchComeback ? 'clutch_comeback' : 'winning_tactic',
            reason: isClutchComeback ? 'Clutch defensive or counterattacking resource' : 'Winning tactical turning point'
        };
    }

    if (hasPhaseTransition || hasMajorTurningPoint || hasRootCauseError) {
        return {
            speak: true,
            score: 75,
            category: hasPhaseTransition ? 'phase_transition' : 'game_arc_inflection',
            reason: hasPhaseTransition
                ? 'Game transitioned into a new phase'
                : 'Significant game-arc inflection or root-cause pattern'
        };
    }

    if (hasRecurringHabitOnError) {
        return {
            speak: true,
            score: 72,
            category: 'recurring_habit',
            reason: 'Recurring cross-game student habit triggered on error'
        };
    }

    // 4. Anti-"Captain Obvious" Silence Rule
    return {
        speak: false,
        score: 20,
        category: 'silent_obvious',
        reason: 'Routine move without non-obvious tactical or strategic inflection'
    };
}

/**
 * 2. Natural human deixis for the literal last move (never "Your move b5"!).
 */
export function naturalLastMoveRef(playedMove) {
    if (!playedMove) return 'that move';

    const san = stripLeadingDots(typeof playedMove === 'string' ? playedMove : (playedMove.san || ''));
    const piece = typeof playedMove === 'object'
        ? String(playedMove.piece || PIECE_NAME_FROM_SAN[san[0]] || '').toLowerCase()
        : (PIECE_NAME_FROM_SAN[san[0]] || (san && /^[a-h]/.test(san) ? 'p' : ''));
    const flags = typeof playedMove === 'object' ? String(playedMove.flags || '') : '';
    const captured = typeof playedMove === 'object'
        ? Boolean(playedMove.captured || /x/.test(san))
        : /x/.test(san);

    if (/^O-O(?:-O)?/i.test(san) || /[kq]/.test(flags)) {
        return 'castling';
    }
    if (san.includes('+') || san.includes('#')) {
        return 'that check';
    }
    if (captured) {
        return 'that capture';
    }
    if (piece === 'p') {
        return 'that push';
    }
    if (piece === 'n') {
        return 'that knight jump';
    }

    // Non-pawn retreating toward home rank
    if (typeof playedMove === 'object' && piece && piece !== 'p' && playedMove.from && playedMove.to) {
        const fromRank = Number(playedMove.from[1]);
        const toRank = Number(playedMove.to[1]);
        const col = playedMove.color === 'b' ? 'b' : 'w';
        if (Number.isFinite(fromRank) && Number.isFinite(toRank)) {
            const movedBack = col === 'w' ? toRank < fromRank : toRank > fromRank;
            if (movedBack) return 'that retreat';
        }
    }

    return 'that move';
}

function buildDemotedSets(steering, activeFocusSquare, askedSan) {
    const blockedSquares = new Set();
    const blockedMoves = new Set();
    const reaskedSquares = new Set((steering?.reaskedClaims || []).flatMap(c => c.squares || []).map(s => s.toLowerCase()));
    const focusSq = activeFocusSquare ? activeFocusSquare.toLowerCase() : null;
    const askedNorm = askedSan ? stripLeadingDots(askedSan).replace(/[+#!?]+$/g, '').toLowerCase() : null;

    for (const claim of steering?.demotedClaims || []) {
        for (const s of claim.squares || []) {
            const low = s.toLowerCase();
            if (low !== focusSq && !reaskedSquares.has(low)) blockedSquares.add(low);
        }
        for (const m of claim.moves || []) {
            const norm = stripLeadingDots(m).replace(/[+#!?]+$/g, '').toLowerCase();
            if (norm && norm !== askedNorm) blockedMoves.add(norm);
        }
    }
    // Also inspect raw doNotRepeat lines if caller supplied doNotRepeat without demotedClaims
    if (!blockedSquares.size && Array.isArray(steering?.doNotRepeat)) {
        for (const line of steering.doNotRepeat) {
            for (const s of extractSquares(line)) {
                if (s !== focusSq && !reaskedSquares.has(s)) blockedSquares.add(s);
            }
        }
    }
    return { blockedSquares, blockedMoves };
}

function isDemotedText(text, blockedSquares, focusSquare) {
    if (!text || !blockedSquares.size) return false;
    const sqs = extractSquares(text);
    if (!sqs.length) return false;
    if (focusSquare && sqs.includes(focusSquare.toLowerCase())) return false;
    return sqs.some(s => blockedSquares.has(s));
}

function sanitizeHintFact(fact, bestMoveSan) {
    let out = String(fact || '').trim();
    if (!out) return '';
    // Strip "; Bc4 was much stronger" or "Best continuation for White is Nf3 (...)" in hint mode
    out = out.replace(/;\s*(?:\.{1,3})?(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)\s+was\s+much\s+stronger/gi, '');
    if (/^Best continuation for /i.test(out)) return '';
    if (bestMoveSan) {
        const cleanBest = stripLeadingDots(bestMoveSan).replace(/[+#!?]+$/g, '');
        if (cleanBest && new RegExp(`(?<![A-Za-z0-9])${escapeRx(cleanBest)}[+#]?(?![A-Za-z0-9])`).test(out)) {
            if (/\bpin(?:s|ned|ning)\b/i.test(out)) {
                const redacted = out
                    .replace(new RegExp(`(?:[,;—–-]\\s*(?:so|making|allowing|letting|enabling|meaning|which\\s+lets?)\\s+)?[^.,;]*?(?<![A-Za-z0-9])${escapeRx(cleanBest)}[+#]?(?![A-Za-z0-9])[^.,;]*`, 'gi'), '')
                    .replace(/[,;:\-—–\s]+$/, '')
                    .trim();
                if (redacted && /\bpin(?:s|ned|ning)\b/i.test(redacted)) {
                    return /[.!?]$/.test(redacted) ? redacted : `${redacted}.`;
                }
            }
            return '';
        }
    }
    return out.replace(/\s{2,}/g, ' ').trim();
}

function boardWithTurn(fen, color) {
    if (!fen || typeof fen !== 'string') return null;
    try {
        const parts = fen.trim().split(/\s+/);
        if (parts.length < 4) return null;
        parts[1] = color === 'b' ? 'b' : 'w';
        parts[3] = '-'; // clear ep if turn flipped
        const b = new Chess();
        return b.load(parts.join(' ')) ? b : null;
    } catch {
        return null;
    }
}

function scanBoardPieces(board) {
    const pieces = [];
    if (!board) return pieces;
    for (const f of 'abcdefgh') {
        for (const r of '12345678') {
            const sq = f + r;
            const p = board.get(sq);
            if (p) pieces.push({ square: sq, type: p.type, color: p.color });
        }
    }
    return pieces;
}

/**
 * Ultra-compact 2-line grounded board roster (~35-45 tokens, zero defense inventory).
 * Explicitly tags absent major/minor pieces ([NO QUEEN], [NO KNIGHTS], etc.) so the LLM
 * never hallucinates pieces or squares not present on the board.
 */
export function compactBoardRoster(fen, playerColor = 'w', { question = '' } = {}) {
    const board = safeBoardForBrief(fen);
    if (!board) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    const pieces = scanBoardPieces(board);

    const askedPawnFile = String(question || '').match(/\b([a-h])[- ]pawn\b/i)?.[1]?.toLowerCase() || null;

    const formatSide = (color, prefix) => {
        const sideLabel = color === 'w' ? 'White' : 'Black';
        const mine = pieces.filter(p => p.color === color);
        const byType = { k: [], q: [], r: [], b: [], n: [], p: [] };
        for (const p of mine) byType[p.type].push(p.square);
        for (const k of Object.keys(byType)) byType[k].sort();

        const majorMinor = [];
        for (const [t, sym] of [['k', 'K'], ['q', 'Q'], ['r', 'R'], ['b', 'B'], ['n', 'N']]) {
            if (byType[t].length) majorMinor.push(`${sym} ${byType[t].join(' ')}`);
        }
        const pawnPart = byType.p.length ? `pawns ${byType.p.join(' ')}` : 'no pawns';

        const absent = [];
        if (!byType.q.length) absent.push('NO QUEEN');
        if (!byType.r.length) absent.push('NO ROOKS');
        if (!byType.b.length) absent.push('NO BISHOPS');
        if (!byType.n.length) absent.push('NO KNIGHTS');
        if (color === me && askedPawnFile && !byType.p.some(s => s[0] === askedPawnFile)) {
            absent.push(`NO ${askedPawnFile}-PAWN`);
        }

        const absentTag = absent.length ? ` [${absent.join(', ')}]` : '';
        return `${prefix} (${sideLabel}): ${majorMinor.join(', ')}; ${pawnPart}${absentTag}`;
    };

    return `${formatSide(me, 'YOUR_PIECES')}\n${formatSide(opp, 'THEIR_PIECES')}`;
}

/**
 * Exact chess square color math: a1=(0+1)%2=1 (dark), h1=(7+1)%2=0 (light),
 * g7=(6+7)%2=1 (dark), h6=(7+6)%2=1 (dark), c4=(2+4)%2=0 (light).
 */
export function isDarkSquare(sq = '') {
    const s = String(sq || '').trim().toLowerCase();
    if (!/^[a-h][1-8]$/.test(s)) return false;
    return ((s.charCodeAt(0) - 97) + Number(s[1])) % 2 === 1;
}

/**
 * Deterministic < 0.1 ms material inventory, bishop square colors, and castled status locks
 * injected into brief.briefText as a compact 1-line `BOARD_LOCKS:` line.
 */
export function computeBoardLocks(fen = '') {
    const board = safeBoardForBrief(fen);
    if (!board) return null;
    const pieces = scanBoardPieces(board);
    const w = { q: 0, r: 0, b: 0, n: 0, p: 0 };
    const b = { q: 0, r: 0, b: 0, n: 0, p: 0 };
    const bishops = [];
    let wKingSq = null;
    let bKingSq = null;

    for (const p of pieces) {
        if (p.type === 'k') {
            if (p.color === 'w') wKingSq = p.square;
            else bKingSq = p.square;
            continue;
        }
        const bucket = p.color === 'w' ? w : b;
        if (bucket[p.type] !== undefined) bucket[p.type]++;
        if (p.type === 'b') {
            const dark = isDarkSquare(p.square);
            bishops.push({
                color: p.color,
                side: p.color === 'w' ? 'White' : 'Black',
                square: p.square,
                isDark: dark,
                label: dark ? 'dark-squared' : 'light-squared'
            });
        }
    }
    bishops.sort((a, c) => (a.color === c.color ? a.square.localeCompare(c.square) : (a.color === 'w' ? -1 : 1)));

    const totalPawns = w.p + b.p;
    const totalQueens = w.q + b.q;
    const totalRooks = w.r + b.r;
    const totalBishops = w.b + b.b;
    const totalKnights = w.n + b.n;
    const totalMinors = totalBishops + totalKnights;
    const totalNonKingNonPawn = totalQueens + totalRooks + totalMinors;

    const flags = [];
    if (totalPawns === 0) flags.push('ZERO_PAWNS_ON_BOARD');
    if (totalNonKingNonPawn === 0) flags.push('PAWNS_ONLY_ENDGAME');
    if (totalRooks === 0) flags.push('NO_ROOKS_ON_BOARD');
    if (totalQueens === 0) flags.push('NO_QUEENS_ON_BOARD');

    const castlingField = String(fen || '').trim().split(/\s+/)[2] || '-';
    const whiteCanCastle = /[KQ]/.test(castlingField);
    const blackCanCastle = /[kq]/.test(castlingField);
    const whiteAlreadyCastled = !whiteCanCastle && (wKingSq === 'g1' || wKingSq === 'c1');
    const blackAlreadyCastled = !blackCanCastle && (bKingSq === 'g8' || bKingSq === 'c8');

    const countsStr = `W(Q${w.q} R${w.r} B${w.b} N${w.n} P${w.p}) B(Q${b.q} R${b.r} B${b.b} N${b.n} P${b.p})`;
    const materialFacts = `${flags.length ? `${flags.join(', ')}; ` : ''}${countsStr}`;
    const bishopColorsStr = bishops.length
        ? bishops.map(bi => `${bi.side} B${bi.square}=${bi.label}`).join(', ')
        : 'none';
    const castleParts = [];
    if (whiteAlreadyCastled) castleParts.push(`White king is ALREADY castled on ${wKingSq} — NEVER tell White to castle`);
    if (blackAlreadyCastled) castleParts.push(`Black king is ALREADY castled on ${bKingSq} — NEVER tell Black to castle`);

    const line = `BOARD_LOCKS: MATERIAL_FACTS[${materialFacts}] | BISHOP_COLORS: ${bishopColorsStr}${castleParts.length ? ` | ${castleParts.join('; ')}` : ''}`;

    return {
        flags,
        counts: { w, b, totalPawns, totalQueens, totalRooks, totalBishops, totalKnights, totalMinors, totalNonKingNonPawn },
        bishops,
        bishopColorsStr,
        castledStatus: {
            whiteCanCastle,
            blackCanCastle,
            whiteAlreadyCastled,
            blackAlreadyCastled,
            wKingSq,
            bKingSq
        },
        materialFacts,
        line
    };
}

function buildLegalTopicMovesLine(fen, playerColor, {
    steering = null,
    causal = null,
    question = '',
    isAutomatic = false,
    hidePlayerMove = false
} = {}) {
    if (isAutomatic || !fen) return '';
    const board = safeBoardForBrief(fen);
    if (!board) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const q = String(question || '');

    let targetSq = null;
    let targetType = null;

    if (causal?.counterfactual?.isHypotheticalContinuation) {
        return '';
    }
    if (causal?.counterfactual?.askedUci && causal.counterfactual.askedUci.length >= 4) {
        const fromSq = causal.counterfactual.askedUci.slice(0, 2);
        const occ = board.get(fromSq);
        if (occ && occ.color === me) {
            targetSq = fromSq;
            targetType = occ.type;
        }
    } else if (causal?.topicPieceAnalysis?.exists && causal.topicPieceAnalysis.piece?.color === me) {
        targetSq = causal.topicPieceAnalysis.square;
        targetType = causal.topicPieceAnalysis.piece.type;
    } else if (steering?.topic?.focusPiece?.color === me && steering.topic.focusPiece.square) {
        targetSq = steering.topic.focusPiece.square;
        targetType = steering.topic.focusPiece.type;
    } else if (/\b(?:knight|maneuver|reroute|land\s+next|kingside|which\s+piece\s+starts)\b/i.test(q)) {
        const myKnights = scanBoardPieces(board).filter(p => p.color === me && p.type === 'n');
        const homeRank = me === 'w' ? '1' : '8';
        const backRank2 = me === 'w' ? '2' : '7';
        const pick = myKnights.find(n => n.square[1] === homeRank)
            || myKnights.find(n => n.square[1] === backRank2)
            || myKnights[0];
        if (pick) {
            targetSq = pick.square;
            targetType = 'n';
        }
    } else if (/\brooks?\b|\b[a-h]-?file\b/i.test(q)) {
        const myRooks = scanBoardPieces(board).filter(p => p.color === me && p.type === 'r');
        if (myRooks.length) {
            targetSq = myRooks[0].square;
            targetType = 'r';
        }
    } else if (/\b(?:queenside|bishop|queen)\b/i.test(q)) {
        const wantType = /\bbishop\b/i.test(q) ? 'b' : /\bqueen\b/i.test(q) ? 'q' : null;
        if (wantType) {
            const match = scanBoardPieces(board).find(p => p.color === me && p.type === wantType);
            if (match) {
                targetSq = match.square;
                targetType = match.type;
            }
        }
    }

    if (!targetSq || !targetType) return '';
    const myBoard = board.turn() === me ? board : boardWithTurn(fen, me);
    if (!myBoard) return '';

    let moves = [];
    try {
        moves = myBoard.moves({ square: targetSq, verbose: true });
    } catch {
        return '';
    }

    const bestUci = causal?.bestMove?.uci || '';
    const bestFrom = bestUci.length >= 4 ? bestUci.slice(0, 2) : '';
    const bestTo = bestUci.length >= 4 ? bestUci.slice(2, 4) : '';
    const dests = [...new Set(
        moves
            .filter(m => !(hidePlayerMove && bestFrom === m.from && bestTo === m.to))
            .map(m => m.to)
    )].slice(0, 8);

    const tag = `${PIECE_LETTER_BY_TYPE[targetType] || ''}${targetSq}`;
    return dests.length
        ? `LEGAL_MOVES_FOR_${tag}: ${dests.join(', ')}`
        : `LEGAL_MOVES_FOR_${tag}: none`;
}

function formatForkTargetsList(targets = []) {
    const items = (Array.isArray(targets) ? targets : [])
        .filter(t => t && t.square && t.type)
        .slice(0, 3)
        .map(t => `${PIECE_WORD_BY_TYPE[t.type] || 'piece'} on ${t.square}`);
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items[0]}, ${items[1]}, and ${items[2]}`;
}

function isCounterfactualLegalForPlayer(cf, { curBoard = null, beforeBoard = null, me = 'w' } = {}) {
    if (!cf || typeof cf !== 'object' || !cf.askedSan) return false;
    if (cf.inferredRecapture || cf.scope === 'hypothetical_recapture' || cf.isHypotheticalContinuation) return true;
    if (cf.scope === 'flipped') return false;
    if (!curBoard && !beforeBoard) return true;
    const cleanAsked = stripLeadingDots(cf.askedSan).replace(/[+#!?]+$/g, '');
    if (!cleanAsked) return false;

    const isLegalOn = (board, color) => Boolean(
        board
        && board.turn() === color
        && getCachedVerboseMovesForBoard(board).some(m => m.san.replace(/[+#!?]+$/g, '') === cleanAsked && m.color === color)
    );

    if (cf.scope === 'before') {
        if (!beforeBoard) return true;
        return isLegalOn(beforeBoard, me);
    }

    if (curBoard) {
        if (curBoard.turn() === me) {
            return isLegalOn(curBoard, me);
        }
        // Currently opponent's turn on curBoard: NEVER treat an opponent move as a player counterfactual!
        const opp = me === 'w' ? 'b' : 'w';
        if (beforeBoard && isLegalOn(beforeBoard, me) && !isLegalOn(curBoard, opp)) {
            return true;
        }
        return false;
    }

    return beforeBoard ? isLegalOn(beforeBoard, me) : true;
}

function describeBestMovePurpose(fen, playerColor, bestMove, { hidePlayerMove = false, eloBand = '1000-1300' } = {}) {
    if (!fen || !bestMove) return '';
    const board = safeBoardForBrief(fen);
    if (!board) return '';
    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    if (board.turn() !== me) return '';

    const legalMoves = getCachedVerboseMovesForBoard(board);
    const rawUci = String(bestMove.uci || '').toLowerCase();
    const rawSanClean = stripLeadingDots(bestMove.san || '').replace(/[+#!?]+$/g, '');
    const matchedMove = (rawUci.length >= 4 && legalMoves.find(m => (m.from + m.to + (m.promotion || '')) === rawUci || (m.from + m.to) === rawUci.slice(0, 4)))
        || (rawSanClean && legalMoves.find(m => m.san.replace(/[+#!?]+$/g, '') === rawSanClean))
        || null;
    if (!matchedMove) return '';

    const from = matchedMove.from;
    const to = matchedMove.to;
    if (!from || !to) return '';
    const piece = board.get(from);
    if (!piece || piece.color !== me) return '';

    const san = stripLeadingDots(matchedMove?.san || bestMove.san || '');
    const prefix = hidePlayerMove ? 'Key idea' : `Best move ${san}`;
    const pieceName = PIECE_WORD_BY_TYPE[piece.type] || 'piece';

    // 1. Castling
    if (piece.type === 'k' && (san.startsWith('O-O') || Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2)) {
        const castleKind = san.startsWith('O-O-O') || (from === 'e1' && to === 'c1') || (from === 'e8' && to === 'c8') ? 'O-O-O' : 'O-O';
        const { connected } = backRankRookBlockersAfterCastling(board, me, castleKind);
        return connected
            ? `${prefix}: tuck your king to safety and connect your rooks.`
            : `${prefix}: tuck your king to safety and activate your rook.`;
    }

    // 2. Classic positional/tactical motifs
    if (piece.type === 'p' && to === 'a4' && me === 'w' && board.get('a6')?.color === opp) {
        return `${prefix}: clamp down on Black's b5 expansion and gain queenside space.`;
    }
    if (piece.type === 'p' && (to === 'f5' || to === 'f6') && me === 'b' && board.get('g4')?.color === me) {
        return `${prefix}: support your g4 pawn and create active kingside counterplay.`;
    }
    if (piece.type === 'n' && from === 'b1' && to === 'd2' && me === 'w' && board.get('c3')?.type === 'p') {
        return `${prefix}: start the classic Ruy Lopez knight maneuver (d2-f1-g3) toward the kingside.`;
    }
    if (piece.type === 'n' && to === 'c7' && me === 'w' && board.get('e8')?.type === 'k' && board.get('a8')?.type === 'r'
        && !['d5', 'b5', 'e6', 'a6'].some(sq => { const p = board.get(sq); return p && p.color === opp && (PIECE_VAL_BRIEF[p.type] || 0) >= 3; })) {
        return hidePlayerMove
            ? 'Key idea: look at the c7 square where a knight can fork their king on e8 and rook on a8.'
            : `${prefix}: forks Black's king on e8 and rook on a8.`;
    }

    // 3. Simulate move with chess.js for 100% general verified purpose
    const sim = safeBoardForBrief(fen);
    const playedSim = sim && matchedMove
        ? sim.move({ from: matchedMove.from, to: matchedMove.to, promotion: matchedMove.promotion })
        : null;

    if (playedSim && sim) {
        if (sim.in_check() && sim.in_checkmate()) {
            return hidePlayerMove
                ? 'Key idea: look for an immediate checkmate on the board right now!'
                : `${prefix}: delivers immediate checkmate!`;
        }
        if (board.in_check()) {
            if (playedSim.captured) {
                return `${prefix}: captures the checking piece to get your king out of check safely.`;
            }
            if (piece.type === 'k') {
                return `${prefix}: steps your king safely out of check to ${to}.`;
            }
            return `${prefix}: blocks the check cleanly with your ${pieceName}.`;
        }

        // Check if moving piece on `from` was genuinely threatened/hanging (SEE-verified; never flag doubly-defended pieces!)
        const piecesBefore = scanBoardPieces(board);
        const oppAtksOnFrom = piecesBefore.filter(p => p.color === opp && attacksFrom(board, p.square).includes(from));
        if (piece.type !== 'p' && piece.type !== 'k' && oppAtksOnFrom.length > 0) {
            const oppBoardBefore = boardWithTurn(fen, opp);
            const oppFenBefore = oppBoardBefore ? oppBoardBefore.fen() : '';
            const trulyThreatened = oppAtksOnFrom.some(atk => {
                if ((PIECE_VAL_BRIEF[atk.type] || 0) < (PIECE_VAL_BRIEF[piece.type] || 0)) return true;
                if (oppFenBefore) {
                    try {
                        if (pinAwareSee(oppFenBefore, atk.square, from) > 0) return true;
                    } catch {}
                }
                return false;
            });
            if (trulyThreatened) {
                let moveSee = 0;
                try { moveSee = pinAwareSee(fen, from, to); } catch {}
                const oppAtksOnToAfter = scanBoardPieces(sim)
                    .filter(p => p.color === opp && attacksFrom(sim, p.square).includes(to));
                const destIsDefendedByOpp = oppAtksOnToAfter.length > 0;
                // Never call a capture onto a defended square "rescues ... to safety" (it's a trade/capture!)
                if (moveSee >= 0 && !(playedSim.captured && destIsDefendedByOpp)) {
                    if (playedSim.captured) {
                        const capNameR = PIECE_WORD_BY_TYPE[playedSim.captured] || 'piece';
                        return `${prefix}: saves your attacked ${pieceName} from ${from} while winning their undefended ${capNameR} on ${to}.`;
                    }
                    if (!destIsDefendedByOpp || moveSee > 0) {
                        return `${prefix}: rescues your attacked ${pieceName} from ${from} to safety on ${to}.`;
                    }
                    return `${prefix}: moves your attacked ${pieceName} off ${from} to a defended square on ${to}.`;
                }
            }
        }

        // Fork detection after move (supports 2-target forks AND 3-target family forks!)
        const hitsAfter = attacksFrom(sim, to);
        const valuableTargets = hitsAfter
            .map(sq => ({ sq, p: sim.get(sq) }))
            .filter(x => x.p && x.p.color === opp && (x.p.type === 'k' || (PIECE_VAL_BRIEF[x.p.type] || 0) >= 3))
            .sort((a, b) => (PIECE_VAL_BRIEF[b.p.type] || 0) - (PIECE_VAL_BRIEF[a.p.type] || 0));
        if (valuableTargets.length >= 2 && (sim.in_check() || valuableTargets.filter(t => (PIECE_VAL_BRIEF[t.p.type] || 0) >= (PIECE_VAL_BRIEF[piece.type] || 0)).length >= 2)) {
            const topTargets = valuableTargets.slice(0, 3).map(t => ({ type: t.p.type, square: t.sq }));
            const targetList = formatForkTargetsList(topTargets);
            const isTriple = topTargets.length >= 3;
            return hidePlayerMove
                ? `Key idea: look for a ${isTriple ? 'family fork' : 'double attack'} hitting their ${targetList} at once.`
                : `${prefix}: ${isTriple ? 'delivers a family fork hitting' : 'forks'} their ${targetList} at the same time.`;
        }

        // Capture purpose (SEE-grounded: never call an equal defended trade "wins"!)
        if (playedSim.captured) {
            let capSee = 0;
            try { capSee = pinAwareSee(fen, from, to); } catch {}
            const capName = PIECE_WORD_BY_TYPE[playedSim.captured] || 'piece';
            if (capSee >= 1) {
                return `${prefix}: wins their ${capName} on ${to} cleanly.`;
            }
            if (piece.type === 'r' && (playedSim.captured === 'n' || playedSim.captured === 'b') && capSee < 0) {
                return `${prefix}: a positional exchange sacrifice on ${to} to damage their structure and seize active play.`;
            }
            return `${prefix}: trades on ${to} to simplify and keep your structure solid.`;
        }

        if (sim.in_check()) {
            return `${prefix}: gives a forcing check on ${to} to seize the initiative.`;
        }
    }

    // 4. Rook-specific strategic purposes
    if (piece.type === 'r') {
        const boardPiecesR = scanBoardPieces(board);
        const oppHasPawns = boardPiecesR.some(p => p.color === opp && p.type === 'p');
        const totalPawnsR = boardPiecesR.filter(p => p.type === 'p').length;
        const oppBack2 = me === 'w' ? '7' : '2';
        if (to[1] === oppBack2) {
            return oppHasPawns
                ? `${prefix}: invades the seventh rank to pressure their pawns and king.`
                : `${prefix}: cuts off their king along the seventh rank.`;
        }
        const myPawnsOnFile = boardPiecesR.some(p => p.color === me && p.type === 'p' && p.square[0] === to[0]);
        if (totalPawnsR > 0 && !myPawnsOnFile) {
            return `${prefix}: claims the open ${to[0]}-file with your rook.`;
        }
        if (totalPawnsR === 0) {
            return `${prefix}: cuts off their king along the ${to[0]}-file with your rook.`;
        }
    }

    // 5. General development, central space, king breathing room, or piece activation
    const homeRank = me === 'w' ? '1' : '8';
    if ((piece.type === 'n' || piece.type === 'b') && from[1] === homeRank) {
        return `${prefix}: develops your ${pieceName} actively to ${to} toward the center.`;
    }
    if (piece.type === 'p') {
        if (['d4', 'd5', 'e4', 'e5', 'c4', 'c5'].includes(to)) {
            return `${prefix}: fights for central space and opens lines for your pieces.`;
        }
        const myKingSq = scanBoardPieces(board).find(p => p.color === me && p.type === 'k')?.square || '';
        const nearCastledKing = myKingSq && 'fgh'.includes(myKingSq[0]) && 'gh'.includes(from[0]) && Math.abs(Number(from[1]) - Number(myKingSq[1])) <= 1;
        if (nearCastledKing) {
            return `${prefix}: gives your king ${isSub1000Elo(eloBand) ? 'breathing room' : 'an escape square'} on ${to}.`;
        }
        return `${prefix}: gains useful space and supports your piece activity.`;
    }
    if (piece.type === 'k') {
        return `${prefix}: activates your king safely to ${to}.`;
    }
    return `${prefix}: improves your ${pieceName} to ${to} and strengthens your piece coordination.`;
}

function findOpponentWeakSquares(board, me, opp) {
    if (!board) return { outposts: [], backwardPawns: [] };
    const pieces = scanBoardPieces(board);
    const oppPawns = pieces.filter(p => p.color === opp && p.type === 'p');
    const myPawns = pieces.filter(p => p.color === me && p.type === 'p');
    const targetRanks = me === 'w' ? [5, 6] : [4, 3];
    const files = ['d', 'e', 'c', 'f', 'b', 'g'];

    const canOppPawnEverAttack = (fIdx, r) => {
        for (const df of [-1, 1]) {
            const nf = fIdx + df;
            if (nf < 0 || nf > 7) continue;
            const adjFile = 'abcdefgh'[nf];
            const blocker = oppPawns.some(p => {
                if (p.square[0] !== adjFile) return false;
                const pr = Number(p.square[1]);
                return opp === 'b' ? pr > r : pr < r;
            });
            if (blocker) return true;
        }
        return false;
    };

    const outposts = [];
    const backwardPawns = [];
    for (const r of targetRanks) {
        for (const f of files) {
            const sq = f + r;
            const occ = board.get(sq);
            if (occ && occ.color === opp && occ.type === 'p') continue;
            const fIdx = f.charCodeAt(0) - 97;
            if (!canOppPawnEverAttack(fIdx, r)) {
                outposts.push(sq);
                const behindRank = me === 'w' ? r + 1 : r - 1;
                if (behindRank >= 2 && behindRank <= 7) {
                    const behindSq = f + behindRank;
                    const behindOcc = board.get(behindSq);
                    if (behindOcc && behindOcc.color === opp && behindOcc.type === 'p' && !myPawns.some(p => p.square[0] === f)) {
                        backwardPawns.push(behindSq);
                    }
                }
            }
        }
    }
    return {
        outposts: outposts.slice(0, 3),
        backwardPawns: [...new Set(backwardPawns)].slice(0, 2)
    };
}

function findPassedPawns(board, side, opp) {
    if (!board) return [];
    const pieces = scanBoardPieces(board);
    const sidePawns = pieces.filter(p => p.color === side && p.type === 'p');
    const oppPawns = pieces.filter(p => p.color === opp && p.type === 'p');
    const passed = [];
    for (const p of sidePawns) {
        const fIdx = p.square.charCodeAt(0) - 97;
        const r = Number(p.square[1]);
        const blocked = oppPawns.some(op => {
            const ofIdx = op.square.charCodeAt(0) - 97;
            const or = Number(op.square[1]);
            if (Math.abs(ofIdx - fIdx) > 1) return false;
            return side === 'w' ? or > r : or < r;
        });
        if (!blocked) passed.push(p.square);
    }
    return passed;
}

function computeBoardStrategicFacts(fen, playerColor, {
    question = '',
    causal = null,
    steering = null,
    hidePlayerMove = false
} = {}) {
    const q = String(question || '').trim();
    if (!fen || !q) return [];
    const board = safeBoardForBrief(fen);
    if (!board) return [];

    const me = playerColor === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    const pieces = scanBoardPieces(board);
    const mine = type => pieces.filter(p => p.color === me && (!type || p.type === type));
    const theirs = type => pieces.filter(p => p.color === opp && (!type || p.type === type));
    const myBoard = board.turn() === me ? board : boardWithTurn(fen, me);
    const myLegal = myBoard ? myBoard.moves({ verbose: true }) : [];

    const facts = [];
    const openFiles = [];
    const halfOpenForMe = [];
    for (const f of 'abcdefgh') {
        const myP = mine('p').some(p => p.square[0] === f);
        const theirP = theirs('p').some(p => p.square[0] === f);
        if (!myP && !theirP) openFiles.push(`${f}-file`);
        else if (!myP && theirP) halfOpenForMe.push(`${f}-file`);
    }

    // -1a. File vs Wing comparison (e.g. af_10 T3: "Should I fight for the d-file or advance on the queenside?")
    const fileMatch = q.match(/\b([a-h])-?file\b/i);
    const wingMatch = q.match(/\b(queenside|kingside)\b/i);
    if (fileMatch && wingMatch) {
        const fLetter = fileMatch[1].toLowerCase();
        const wing = wingMatch[1].toLowerCase();
        const isFileOpen = openFiles.includes(`${fLetter}-file`);
        const isFileHalfOpen = halfOpenForMe.includes(`${fLetter}-file`);
        const myRooks = mine('r').map(r => r.square);
        const rookAlreadyOnFile = myRooks.some(r => r[0] === fLetter);
        const wingFiles = wing === 'queenside' ? 'abc' : 'fgh';
        const wingPushes = myLegal.filter(m => m.piece === 'p' && !m.captured && wingFiles.includes(m.from[0])).map(m => m.to);
        const pushHint = wingPushes.length && !hidePlayerMove ? ` (such as ${wingPushes.slice(0, 2).join(' or ')})` : '';
        if (isFileOpen || isFileHalfOpen) {
            const rookPlanPhrase = !myRooks.length
                ? `contesting the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file`
                : rookAlreadyOnFile
                    ? `contesting the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file with your rook on ${myRooks.find(r => r[0] === fLetter)}`
                    : `bringing your rook from ${myRooks[0]} to contest the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file (once the back rank clears)`;
            facts.push(`Both plans fit, but ${rookPlanPhrase} comes first for immediate activity, while your ${wing} advance${pushHint} works best as a follow-up.`);
        } else {
            facts.push(`The ${fLetter}-file still has pawns on it, so advancing on the ${wing}${pushHint} creates faster counterplay while your rook${myRooks.length ? ` (${myRooks.join('/')})` : ''} stays ready for the ${fLetter}-file to open.`);
        }
    }

    // -1b. Weak squares / holes / outposts inspection (e.g. uaf_02 T2)
    if (/\b(?:weak(?:est)?\s+squares?|holes?|opponent'?s\s+weak|color[- ]?complex|target\s+squares?)\b/i.test(q)) {
        const { outposts, backwardPawns } = findOpponentWeakSquares(board, me, opp);
        if (outposts.length) {
            const backwardNote = backwardPawns.length ? ` and their backward pawn on ${backwardPawns[0]}` : '';
            facts.push(`Key opponent weak square${outposts.length > 1 ? 's' : ''}: ${outposts.slice(0, 2).join(' and ')} (no enemy pawn on adjacent files can chase pieces away)${backwardNote}.`);
        } else {
            const theirKing = theirs('k')[0]?.square || '';
            facts.push(`Target the squares in front of their fixed pawns${theirKing ? ` and around their king on ${theirKing}` : ''} with your knights and rooks.`);
        }
    }

    // -1c. Castling long / queenside check (e.g. uaf_04 T2)
    if (/\b(?:can\s+i\s+castle|should\s+i\s+castle|castle\s+(?:long|short|queenside|kingside))\b/i.test(q)) {
        const canLong = myLegal.some(m => m.san === 'O-O-O');
        const canShort = myLegal.some(m => m.san === 'O-O');
        if (/\b(?:long|queenside)\b/i.test(q)) {
            const longConn = canLong ? backRankRookBlockersAfterCastling(board, me, 'O-O-O').connected : false;
            facts.push(canLong
                ? `Castling queenside (${hidePlayerMove ? 'long' : 'O-O-O'}) is legal right now — it tucks your king safely to ${me === 'w' ? 'c1' : 'c8'}, ${longConn ? 'connects your rooks' : 'activates your d-file rook'}, and sets up a sharp opposite-side attack.`
                : 'Castling long is not immediately legal right now — clear the back-rank pieces between your king and a-file rook first.');
        } else if (canShort || canLong) {
            const cKind = canShort ? 'O-O' : 'O-O-O';
            const conn = backRankRookBlockersAfterCastling(board, me, cKind).connected;
            facts.push(`Castling (${hidePlayerMove ? 'tucking your king to safety' : cKind}) is legal right now and ${conn ? 'connects your rooks cleanly' : 'gets your king safe while activating a rook'}.`);
        }
    }

    // -1d. Endgame transition & knight-vs-bishop / king-walk grounding (e.g. uaf_01 T3, uaf_06 T2/T3, ues_03, game_intermediate_1150)
    if (/\b(?:endgame|head(?:ing)?\s+into\s+an?\s+endgame|queens?\s+(?:are|get)\s+(?:off|traded)|where\s+should\s+my\s+king|knight\s+(?:is\s+)?better\s+than\s+(?:their|the)\s+bishop|knight[- ]?(?:vs\.?|versus)[- ]?bishop)\b/i.test(q)) {
        const myQ = mine('q');
        const theirQ = theirs('q');
        const myKing = mine('k')[0]?.square || '';
        const myRooks = mine('r').map(r => r.square);
        const myKnights = mine('n').map(n => n.square);
        const theirBishops = theirs('b').map(b => b.square);
        const passed = findPassedPawns(board, me, opp);
        const passedNote = passed.length ? `pushing your passed pawn (${passed[0]}), ` : '';
        if (/\bwhere\s+should\s+my\s+king\b/i.test(q) && myKing) {
            const kingMoves = myLegal.filter(m => m.piece === 'k').map(m => m.to).slice(0, 3);
            facts.push(`Activate your king from ${myKing} toward the center${kingMoves.length && !hidePlayerMove ? ` (via ${kingMoves.join(' or ')})` : ''} so it supports your pawns and central squares.`);
        } else if (/\bknight\b.*\bbishop\b|\bbishop\b.*\bknight\b/i.test(q) && myKnights.length && theirBishops.length) {
            facts.push(`Your knight on ${myKnights[0]} thrives against their bishop on ${theirBishops[0]} whenever fixed pawns hem in the bishop and give your knight central outposts.`);
        } else if (!myQ.length && !theirQ.length) {
            facts.push(`In this queenless endgame, activate your king from ${myKing} toward the center, ${passedNote}and keep your ${myRooks.length ? `rook${myRooks.length > 1 ? 's' : ''} (${myRooks.join(', ')}) active on open files` : 'minor pieces active on central outposts'}.`);
        } else {
            facts.push(`If queens trade into an endgame, king activity (from ${myKing}), ${passedNote}${myRooks.length ? `rook activity (${myRooks.join(', ')}) on open files` : 'piece activity'}, and your pawn structure/space will decide the fight.`);
        }
    }

    // -1e. Kingside attack / pawn storm / after-castling attack (e.g. uaf_01 T2, uaf_04 T3)
    if (/\b(?:pawn\s+storm|kingside\s+attack|after\s+castl(?:e|ing)[^?]*attack|main\s+attack)\b/i.test(q)) {
        const myKing = mine('k')[0]?.square || '';
        const theirKing = theirs('k')[0]?.square || '';
        const asksAfterLong = /\bafter\s+castl(?:e|ing)\s+(?:long|queenside)\b/i.test(q);
        const oppCastledKingside = Boolean(theirKing && 'fgh'.includes(theirKing[0]));
        const myCastledKingside = Boolean(myKing && 'fgh'.includes(myKing[0]));
        const myCastledQueenside = Boolean(myKing && 'abc'.includes(myKing[0]));
        if ((asksAfterLong || myCastledQueenside) && oppCastledKingside) {
            facts.push(`With opposite-side kings (your king on the queenside vs theirs on ${theirKing}), launch a direct kingside pawn storm (${me === 'w' ? 'g4 and h4' : 'g5 and h5'}) backed by your rooks to open lines against their king.`);
        } else if (myCastledKingside && oppCastledKingside) {
            facts.push(`With both kings on the kingside (${myKing} vs ${theirKing}), watch out for their kingside pawn storm (${me === 'w' ? 'f5 and g4' : 'f4 and g5'}) hitting your shelter, and answer with fast queenside/central counterplay rather than weakening your own king shield.`);
        }
    }

    // -1f. IQP / isolated pawn strategy (e.g. game_club_1500 Chat 1)
    if (/\b(?:iqp|isolated\s+(?:[a-h][1-8]\s+)?(?:[a-h]-?)?pawn)\b/i.test(q)) {
        const oppIsolated = theirs('p').find(p => {
            const fIdx = p.square.charCodeAt(0) - 97;
            const hasAdj = theirs('p').some(o => Math.abs((o.square.charCodeAt(0) - 97) - fIdx) === 1);
            return !hasAdj && 'cde'.includes(p.square[0]);
        });
        if (oppIsolated) {
            const blockRank = opp === 'b' ? Number(oppIsolated.square[1]) - 1 : Number(oppIsolated.square[1]) + 1;
            const blockSq = `${oppIsolated.square[0]}${blockRank}`;
            facts.push(`Against their isolated ${oppIsolated.square} pawn, blockade the ${blockSq} square in front of it, pile piece pressure onto ${oppIsolated.square}, and trade pieces toward a favorable endgame.`);
        }
    }

    // 0. Queenside play & counterplay grounding (prioritized first whenever user asks about queenside!)
    if (!fileMatch && /\bqueenside\b|\ba4\b|\bclamp\b/i.test(q)) {
        const pawnPushes = myLegal.filter(m => m.piece === 'p' && !m.captured);
        if (me === 'w' && pawnPushes.some(m => m.to === 'a4') && board.get('a6')?.color === opp) {
            facts.push(hidePlayerMove
                ? 'On the queenside, pushing your a-pawn forward clamps down on Black\'s b5 expansion, gains queenside space, and supports c-file/rook play.'
                : 'On the queenside, pushing a4 clamps down on Black\'s b5 break, gains queenside space, and fixes their queenside pawns.');
        } else {
            const qPawns = mine('p').filter(p => 'abc'.includes(p.square[0])).map(p => p.square);
            const qPushes = pawnPushes.filter(m => 'abc'.includes(m.from[0])).map(m => m.to);
            const preferredQPush = qPushes.filter(sq => ['c4', 'a4', 'b5', 'a5', 'b4'].includes(sq));
            const theirCPawns = theirs('p').filter(p => p.square[0] === 'c');
            const hasMyRooks = mine('r').length > 0;
            const targetNote = theirCPawns.length >= 2
                ? 'targeting their doubled c-pawns and uncastled center'
                : (hasMyRooks
                    ? 'opening the c-file or b-file for your rooks and forcing them to defend'
                    : 'fixing their queenside pawns and creating space for your king and minor pieces');
            const pushHint = preferredQPush.length && !hidePlayerMove
                ? `ideas like ${preferredQPush.slice(0, 2).join(' or ')}`
                : (hasMyRooks
                    ? 'advancing your queenside pawns and lining rooks up on the c-file/b-file'
                    : 'advancing your queenside pawns to gain space and fix their structure');
            facts.push(
                `On the queenside, counterplay with ${pushHint}${qPawns.length ? ` (pawns on ${qPawns.join(', ')})` : ''} gains space, ${targetNote}.`
            );
        }
    }

    // 1. Rook / open-file grounding (never recommend a closed file, and never emit rook/file boilerplate on 0-rook or pawnless boards!)
    if (/\brooks?\b|\b[a-h]-?file\b|\bactive\s+play|\bcounterplay|\ba-?pawn\b/i.test(q)) {
        const myRooks = mine('r').map(r => r.square);
        const totalPawnsR = mine('p').length + theirs('p').length;
        const aPawn = mine('p').find(p => p.square[0] === 'a');
        const rookOnA = myRooks.find(r => r[0] === 'a');
        if (/\ba-?pawn\b|\ba5\b|\bbehind\b/i.test(q) && aPawn && rookOnA) {
            facts.push(`Your rook on ${rookOnA} already sits behind your ${aPawn.square} pawn on the a-file, supporting it while staying active.`);
        } else if (myRooks.length > 0 && totalPawnsR >= 2) {
            const rookPhrase = myRooks.length === 1
                ? `Your rook on ${myRooks[0]}`
                : `Your rooks on ${myRooks.join(' and ')}`;
            if (openFiles.length || halfOpenForMe.length) {
                const fileParts = [];
                if (openFiles.length) fileParts.push(`the open ${openFiles.slice(0, 2).join(' and ')}`);
                if (halfOpenForMe.length) fileParts.push(`the half-open ${halfOpenForMe.slice(0, 2).join(' and ')}`);
                facts.push(`${rookPhrase} can target ${fileParts.join(' and ')}.`);
            } else {
                facts.push(`All files still have pawns right now, so line up ${myRooks.length === 1 ? `your rook on ${myRooks[0]}` : `your rooks on ${myRooks.join(' and ')}`} behind your central pawn breaks.`);
            }
        }
    }

    // 2. Ruy Lopez kingside knight maneuver grounding (prevents hallucinating Nc3 when c3 pawn exists!)
    if (/\bkingside\b|\bmaneuver\b|\bwhich\s+piece\s+starts\b/i.test(q)) {
        const homeN = mine('n').find(n => n.square === (me === 'w' ? 'b1' : 'b8'));
        const cPawn = mine('p').find(p => p.square === (me === 'w' ? 'c3' : 'c6'));
        if (homeN && cPawn) {
            const route = me === 'w' ? 'Nb1-d2-f1-g3' : 'Nb8-d7-f8-g6';
            facts.push(`Classic kingside plan: reroute your ${homeN.square} knight via ${hidePlayerMove ? 'd2, f1, and g3' : route} (${cPawn.square} is occupied by your own pawn).`);
        }
    }

    // 3. Legal pawn breaks & clamping moves (e.g. c5, f6, f5, a4 clamping b5)
    if (/\bpawn\s+break|\bbreaks?\b|\bstructure\b|\bquick\s+read\b/i.test(q)) {
        const pawnPushes = myLegal.filter(m => m.piece === 'p' && !m.captured);
        const breaks = pawnPushes.filter(m => {
            const toFileIdx = m.to.charCodeAt(0) - 97;
            const nextRank = Number(m.to[1]) + (me === 'w' ? 1 : -1);
            return [-1, 1].some(df => {
                const nf = toFileIdx + df;
                if (nf < 0 || nf > 7 || nextRank < 1 || nextRank > 8) return false;
                const sq = String.fromCharCode(97 + nf) + nextRank;
                const occ = board.get(sq);
                return occ && occ.color === opp && occ.type === 'p';
            });
        });
        const preferred = breaks.filter(b => 'cfde'.includes(b.from[0])).map(b => b.to);
        const chosen = (preferred.length ? preferred : breaks.map(b => b.to)).slice(0, 2);
        if (chosen.length) {
            facts.push(`Legal pawn breaks hitting enemy pawns: ${chosen.join(' or ')}.`);
        }
    }

    // 4. Hypothetical recapture grounding (e.g. "If they take dxc5, how do I want to recapture?")
    if (/\b(?:recapture|take\s+back|capture\s+back)\b/i.test(q)) {
        const sqMatch = q.match(/\b[a-h]x([a-h][1-8])\b/i) || q.match(/\bon\s+([a-h][1-8])\b/i);
        const sq = sqMatch ? sqMatch[1].toLowerCase() : null;
        if (sq) {
            const fileIdx = sq.charCodeAt(0) - 97;
            const pawnFromRank = Number(sq[1]) + (me === 'w' ? -1 : 1);
            const pawnRecaps = [];
            for (const df of [-1, 1]) {
                const nf = fileIdx + df;
                if (nf >= 0 && nf <= 7 && pawnFromRank >= 1 && pawnFromRank <= 8) {
                    const fromSq = String.fromCharCode(97 + nf) + pawnFromRank;
                    if (board.get(fromSq)?.color === me && board.get(fromSq)?.type === 'p') {
                        pawnRecaps.push(`${fromSq[0]}x${sq}`);
                    }
                }
            }
            const pieceRecaps = [];
            for (const p of mine()) {
                if (p.type === 'p' || p.type === 'k') continue;
                const [fx, fy] = [p.square.charCodeAt(0) - 97, Number(p.square[1])];
                const [tx, ty] = [fileIdx, Number(sq[1])];
                const dx = Math.abs(tx - fx), dy = Math.abs(ty - fy);
                const canHit = (p.type === 'n' && dx * dy === 2)
                    || (p.type === 'b' && dx === dy && dx > 0)
                    || (p.type === 'r' && (dx === 0 || dy === 0) && (dx + dy > 0))
                    || (p.type === 'q' && (dx === dy || dx === 0 || dy === 0) && (dx + dy > 0));
                if (canHit) pieceRecaps.push(`${PIECE_LETTER_BY_TYPE[p.type]}x${sq}`);
            }
            const opts = [...pawnRecaps, ...pieceRecaps].slice(0, 3);
            if (opts.length) {
                facts.push(`Legal recaptures on ${sq}: ${opts.join(' or ')} (taking with a pawn toward the center or developing a piece cleanly).`);
            }
        }
    }

    // 5. Queen presence & trade evaluation (e.g. af_09 Nd5 outpost, or queenless endgame!)
    if (steering?.topic?.intent === 'trade_question' || /\b(?:trade|trading|swap|exchange|simplify|queens?\s+come\s+off|outpost)\b/i.test(q)) {
        const myQ = mine('q');
        const theirQ = theirs('q');
        const vals = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
        const matDiff = mine().reduce((s, p) => s + vals[p.type], 0) - theirs().reduce((s, p) => s + vals[p.type], 0);
        const outpostN = mine('n').find(n => 'de'.includes(n.square[0]) && (me === 'w' ? Number(n.square[1]) >= 5 : Number(n.square[1]) <= 4));
        if (!myQ.length && !theirQ.length) {
            facts.push('Queens are already off the board — focus on king activity, rooks, and pawn breaks.');
        } else if (/\bqueen/i.test(q) || /\boutpost\b/i.test(q)) {
            if (outpostN) {
                facts.push(`With your dominant knight outpost on ${outpostN.square}, trading queens steers into a favorable endgame where that knight dominates.`);
            } else if (matDiff >= 1) {
                facts.push('You are ahead in material, so trading queens simplifies cleanly toward a winning endgame.');
            } else {
                facts.push('Trading queens favors the side with better pawn structure and endgame pieces; keep queens on if you have the safer king and attacking chances.');
            }
        }
    }

    // 6. Best-move purpose (hint-safe when hidePlayerMove is true)
    if (causal?.bestMove && facts.length < 2) {
        const purpose = describeBestMovePurpose(fen, me, causal.bestMove, { hidePlayerMove });
        if (purpose) facts.push(purpose);
    }

    return facts.slice(0, 2);
}

function isRootCauseAlreadyStated(summary = '', priorTexts = []) {
    const norm = String(summary || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm || !Array.isArray(priorTexts) || priorTexts.length === 0) return false;
    const probe = norm.slice(0, Math.min(36, norm.length));
    const sumWords = new Set(norm.split(' ').filter(w => w.length >= 3));
    for (const raw of priorTexts) {
        const pNorm = String(raw || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!pNorm) continue;
        if (probe.length >= 16 && pNorm.includes(probe)) return true;
        if (sumWords.size >= 4) {
            const pWords = new Set(pNorm.split(' ').filter(w => w.length >= 3));
            let overlap = 0;
            for (const w of sumWords) {
                if (pWords.has(w)) overlap++;
            }
            if (overlap / sumWords.size >= 0.65) return true;
        }
    }
    return false;
}

function selectGameArcLine(gameArc, recurringHabit, { isPivotOnPiece = false, isRayCheck = false, priorTexts = [] } = {}) {
    if (isRayCheck) return '';
    if (gameArc) {
        if (Array.isArray(gameArc.rootCauses) && gameArc.rootCauses.length > 0 && !isPivotOnPiece) {
            const freshCause = gameArc.rootCauses.find(rc => rc?.summary && !isRootCauseAlreadyStated(rc.summary, priorTexts));
            if (freshCause) return freshCause.summary;
            // All root causes already stated earlier in the game — skip repeating verbatim!
            return '';
        }
        if (gameArc.narrativeSummary && !isPivotOnPiece) {
            if (!isRootCauseAlreadyStated(gameArc.narrativeSummary, priorTexts)) {
                return gameArc.narrativeSummary;
            }
            return '';
        }
        if (gameArc.phaseTransition?.summary && !isPivotOnPiece) {
            if (!isRootCauseAlreadyStated(gameArc.phaseTransition.summary, priorTexts)) {
                return gameArc.phaseTransition.summary;
            }
            return '';
        }
        if (gameArc.trajectory && NOTABLE_TRAJECTORIES.has(gameArc.trajectory.theme) && !isPivotOnPiece) {
            const trajLine = `${gameArc.trajectory.label}: ${gameArc.trajectory.evidence}`;
            if (!isRootCauseAlreadyStated(trajLine, priorTexts)) return trajLine;
            return '';
        }
    }
    if (recurringHabit && !isPivotOnPiece) {
        const habitText = typeof recurringHabit === 'string'
            ? recurringHabit
            : (recurringHabit.summary || recurringHabit.label || recurringHabit.habitReframe || '');
        if (habitText && !isRootCauseAlreadyStated(habitText, priorTexts)) return `Recurring habit to watch: ${habitText}`;
    }
    return '';
}

const EARLY_QUEEN_FRUSTRATION_RX = /\b(?:early\s+queen|queen\s+(?:tricks?|raids?|spam|moves?\s+early)|(?:cheesy|cheap|annoying)\s+[^.?!]{0,24}queen|bringing\s+(?:the|their)\s+queen\s+out\s+early|scholar'?s\s+mate)\b/i;

function formatClockNoteWithMinutes(clockCoaching, clockContext) {
    if (!clockCoaching?.note) return '';
    const timeLeftSec = Number.isFinite(clockContext?.timeLeftSec)
        ? clockContext.timeLeftSec
        : (Number.isFinite(clockContext?.remainingSec) ? clockContext.remainingSec : null);
    if (timeLeftSec !== null && timeLeftSec >= 120) {
        const mins = Math.floor(timeLeftSec / 60);
        const remSec = Math.round(timeLeftSec % 60);
        const minPhrase = remSec >= 15 ? `over ${mins} minutes` : `${mins} minute${mins === 1 ? '' : 's'}`;
        if (clockCoaching.type === 'blitzing_with_ample_time') {
            return `You still have ${minPhrase} left on your clock — slow down and take 10 seconds to check what they can capture before clicking.`;
        }
        if (clockCoaching.type === 'sharp_crossroads_pause') {
            return `Smart pause — you still have ${minPhrase} left on your clock, so this sharp moment is worth 30–45 seconds of calculation.`;
        }
    }
    return clockCoaching.note;
}

function pickEarlyQueenDefenseSan(board, me, threatSan, preferredSan = '') {
    if (preferredSan) return stripLeadingDots(preferredSan);
    if (!board || board.turn() !== me) return '';
    const legal = getCachedVerboseMovesForBoard(board);
    const cleanThreat = stripLeadingDots(threatSan || '').replace(/[+#!?]+$/g, '');
    // Prefer a solid developing/defending move (Qe7, Nd4, Nh6, Nc6, g6, d5, etc.) that stops the threat
    const preferredOrder = [];
    for (const m of legal) {
        if (m.piece === 'k') continue;
        const sim = safeBoardForBrief(board.fen());
        if (!sim || !sim.move({ from: m.from, to: m.to, promotion: m.promotion })) continue;
        const oppReplies = sim.moves({ verbose: true });
        const threatStillMateOrFree = oppReplies.some(r => {
            const rClean = r.san.replace(/[+#!?]+$/g, '');
            if (cleanThreat && rClean !== cleanThreat) return false;
            return r.san.includes('#') || (r.captured && pinAwareSee(sim.fen(), r.from, r.to) >= 1);
        });
        if (!threatStillMateOrFree) {
            let score = 0;
            if (m.piece === 'n' || m.piece === 'b') score += 3;
            if (m.piece === 'q' && (m.to === 'e7' || m.to === 'e2')) score += 2;
            if (m.piece === 'p' && ['d', 'e', 'g'].includes(m.to[0])) score += 1;
            preferredOrder.push({ san: m.san, score });
        }
    }
    preferredOrder.sort((a, b) => b.score - a.score);
    return preferredOrder[0]?.san || '';
}

/**
 * 3. Builds a tight, verified, structured Coaching Brief (target 160-320 tokens, hard cap <= 350).
 */
export function buildCoachingBrief({
    fen = '',
    beforeFen = '',
    playerColor = 'w',
    question = '',
    isAutomatic = false,
    causal = null,
    steering = null,
    gameArc = null,
    emotionalState = null,
    studentEloBand = '600-1000',
    playerElo = null,
    studentElo = null,
    recurringHabit = null,
    revealPolicy = null,
    moveGrade = '',
    playedMove = null,
    turnIndex = 0,
    currentPly = null,
    lastSpokenPly = null,
    recentAutoPlies = [],
    recentAutoThreats = [],
    recentAutoTopics = [],
    previousReplies = [],
    recentRootCauses = [],
    clockContext = null,
    sessionContext = null,
    userThinkingMs = null,
    recentCoachMessages = [],
    isRecapture = false,
    repeatedThreat = false,
    flippedTurnTopMoves = [],
    bestMove = null,
    topMoves = [],
    bestMoves = [],
    opponentExpectedMoves = [],
    askedMoveProbe = null,
    strategic = null
} = {}) {
    const me = playerColor === 'b' ? 'b' : 'w';
    const resolvedPlayerElo = resolveNumericElo(playerElo)
        ?? resolveNumericElo(studentElo)
        ?? resolveNumericElo(studentEloBand);

    // Auto-route whole-game review / debrief queries directly into a structured 3-part debrief brief
    if (!isAutomatic && gameArc && isGameReviewQuestion(question)) {
        const resolvedDebrief = resolveDebriefFromGameArc(gameArc, me, recurringHabit);
        if (resolvedDebrief) {
            return buildDebriefBrief({
                debrief: resolvedDebrief,
                patterns: recurringHabit || null,
                playerColor: me,
                studentEloBand,
                result: gameArc.result || null,
                question,
                isAutomatic: false
            });
        }
    }

    const resolvedPlayedMove = resolvePlayedMoveObj(playedMove, beforeFen, fen);
    const playedByPlayer = Boolean(
        resolvedPlayedMove
        && (resolvedPlayedMove.color ? resolvedPlayedMove.color === me : causal?.playedBy === 'player')
    );
    const playedByOpponent = Boolean(
        (resolvedPlayedMove && resolvedPlayedMove.color && resolvedPlayedMove.color !== me)
        || causal?.playedBy === 'opponent'
    );
    const opponentMoved = isOpponentAutoMove({
        isAutomatic,
        playerColor: me,
        causal,
        playedMove: resolvedPlayedMove,
        beforeFen,
        fen
    });
    const deixisRef = resolvedPlayedMove
        ? naturalLastMoveRef(resolvedPlayedMove)
        : (isAutomatic ? 'that move' : null);

    const emotional = emotionalState && typeof emotionalState === 'object' && emotionalState.state
        ? emotionalState
        : ((clockContext || sessionContext)
            ? inferEmotionalState({
                clockContext,
                sessionContext,
                question: isAutomatic ? '' : String(question || ''),
                isRecapture: Boolean(isRecapture || causal?.isPlannedTradeOrRecapture),
                fen,
                causal,
                eloBand: studentEloBand
            })
            : inferEmotionalState({}));

    const valueGate = evaluateCoachingValue({
        fen,
        beforeFen,
        playerColor: me,
        causal,
        gameArc,
        emotionalState: emotional,
        recurringHabit,
        isAutomatic,
        moveGrade,
        playedMove: resolvedPlayedMove,
        currentPly,
        lastSpokenPly,
        recentAutoPlies,
        recentAutoThreats,
        recentAutoTopics,
        previousReplies,
        recentRootCauses,
        userThinkingMs,
        repeatedThreat,
        recentCoachMessages,
        clockCoaching: emotional?.clockCoaching || null,
        clockContext,
        isRecapture: Boolean(isRecapture || causal?.isPlannedTradeOrRecapture)
    });

    // Checkmate Terminal Handler: NEVER give mid-game advice after checkmate!
    const mateState = detectCheckmateState(fen, causal, me);
    if (mateState.isCheckmate) {
        const mateReply = mateState.playerWon
            ? 'Checkmate! Nice finish!'
            : "Checkmate — tough game, let's look at the key moment.";
        const mateTopic = mateState.playerWon
            ? 'Game over — player won by checkmate'
            : 'Game over — opponent won by checkmate';
        const mateFact = mateState.playerWon
            ? 'Checkmate! The game is over — you delivered checkmate and won.'
            : 'Checkmate! The game is over — the opponent delivered checkmate.';
        const mateForbidden = [
            'GAME OVER (CHECKMATE): NEVER give mid-game advice, never talk about keeping the king safe, developing pieces, or next moves — the game is already over!'
        ];
        const mateLines = [
            'ROLE: Warm human coach reacting to the end of a game (checkmate). Keep it to 1 short celebratory or supportive sentence.',
            `ACTIVE_TOPIC: ${mateTopic}`,
            `CAUSAL_TRUTH:\n- ${mateFact}`,
            `FORBIDDEN: ${mateForbidden[0]}`,
            `EMOTIONAL_TONE: ${mateState.playerWon ? 'warm-celebration' : 'supportive-reset'} (max 15 words, NO questions). Reply cleanly like "${mateReply}".`
        ];
        const mateBriefText = mateLines.join('\n');
        const mateBrief = {
            valueGate,
            isCheckmate: true,
            checkmateWinner: mateState.winner,
            playerWonCheckmate: mateState.playerWon,
            activeTopic: mateTopic,
            boardRoster: '',
            legalTopicMovesLine: '',
            causalFacts: [mateFact],
            forbiddenClaims: mateForbidden,
            gameArcLine: '',
            requiresGameArc: false,
            followUpDepth: 1,
            secondTurnDepthText: '',
            stoppedMateSummary: '',
            playerImmediateThreatText: '',
            comebackContextText: '',
            rushedPaceNoteText: '',
            emotional,
            pedagogy: { eloBand: normalizeEloBand(studentEloBand), maxWords: 15, principle: '' },
            includeNudge: false,
            socraticNudge: '',
            revealPolicy: 'direct',
            doNotRepeat: [],
            deixisRef,
            briefText: mateBriefText,
            estimatedTokens: estimateTokens(mateBriefText),
            verifiedDraft: mateReply,
            isAutomatic: Boolean(isAutomatic),
            isOpponentMove: Boolean(opponentMoved),
            question: String(question || ''),
            playerColor: me,
            causal,
            steering,
            gameArc,
            recurringHabit,
            playedMove: resolvedPlayedMove,
            moveGrade: String(moveGrade || ''),
            clockContext: clockContext || null,
            visualAnchors: {
                fen: String(fen || ''),
                beforeFen: String(beforeFen || ''),
                playerColor: me,
                primaryMove: '',
                primarySan: '',
                avoidMove: '',
                refutationMove: '',
                threatMove: '',
                conceptSquares: [],
                conceptSans: [],
                prophylaxisSquares: []
            }
        };
        mateBrief.allowedWhitelist = buildAllowedWhitelist(mateBrief, {
            fen,
            beforeFen,
            question,
            verifiedDraft: mateReply
        });
        mateBrief.allowedSans = [...mateBrief.allowedWhitelist.sans];
        return mateBrief;
    }

    const preBoardCheck = fen ? safeBoardForBrief(fen) : null;
    const isTimeTroubleConcrete = Boolean(
        !isAutomatic
        && emotional.state === 'time_trouble'
        && (bestMove?.san || causal?.bestMove?.san || topMoves?.[0]?.san || bestMoves?.[0]?.san)
        && (!preBoardCheck || preBoardCheck.turn() === me)
    );
    const earlyQueenThreatSan0 = stripLeadingDots(
        causal?.nullMoveThreat?.firstMove
        || causal?.nullMoveThreat?.firstMoveSan
        || causal?.nullMoveThreat?.firstSan
        || ''
    );
    const isEarlyQueenUrgent0 = Boolean(
        !isAutomatic
        && EARLY_QUEEN_FRUSTRATION_RX.test(String(question || ''))
        && earlyQueenThreatSan0
    );
    const effectiveRevealPolicy = isTimeTroubleConcrete
        ? 'direct'
        : (isEarlyQueenUrgent0 && !revealPolicy
            ? 'clarify'
            : (revealPolicy
                || steering?.wantsMoveReveal
                || resolveRevealPolicy(question, { event: isAutomatic })));

    const rawPhase = gameArc?.phase || (fen ? detectGamePhase(fen) : 'middlegame');
    const fenFullMoveNum = Number(String(fen || '').trim().split(/\s+/)[5]) || 1;
    const playerHasCenterPawn = Boolean(
        preBoardCheck && ['d4', 'e4', 'd5', 'e5'].some(sq => {
            const p = preBoardCheck.get(sq);
            return p && p.color === me && p.type === 'p';
        })
    );
    const phase = (rawPhase === 'opening' && fenFullMoveNum > 9) ? 'middlegame' : rawPhase;
    const rawMotif = causal?.refutation?.motif || causal?.nullMoveThreat?.motif || null;
    const mappedMisconception = MOTIF_TO_MISCONCEPTION[rawMotif]
        || (typeof recurringHabit === 'string' ? recurringHabit : recurringHabit?.id)
        || null;
    const socraticIntent = INTENT_TO_SOCRATIC[steering?.topic?.intent] || null;

    const rawPedagogy = selectPedagogyAngle({
        eloBand: normalizeEloBand(studentEloBand),
        motif: mappedMisconception || rawMotif,
        misconception: mappedMisconception,
        phase,
        emotionalState: emotional.state,
        intent: socraticIntent
    });

    const maxWords = Math.min(
        rawPedagogy.maxWords || 28,
        emotional.verbosityCapWords || rawPedagogy.maxWords || 28
    );

    const rawSanitizedPrinciple = (rawPedagogy.principle
        && (fenFullMoveNum > 9 || playerHasCenterPawn)
        && /\b(?:put\s+a\s+pawn\s+in\s+the\s+center|develop\s+(?:minor\s+pieces|knights\s+and\s+bishops)[^.!?]{0,30}before\s+moving\s+the\s+queen)\b/i.test(rawPedagogy.principle))
        ? (phase === 'endgame'
            ? 'In sharp endgames, always check forcing moves (checks, promotions, and forks) before quiet moves.'
            : 'Check what their last move threatens first before committing to your own plan.')
        : rawPedagogy.principle;
    const sanitizedPrinciple = groundHabitToBoard(rawSanitizedPrinciple, {
        board: preBoardCheck,
        me,
        fen,
        phase,
        fenFullMoveNum,
        eloBand: normalizeEloBand(studentEloBand)
    });

    const pedagogy = {
        ...rawPedagogy,
        principle: sanitizedPrinciple,
        maxWords
    };

    const curBoardForBrief = preBoardCheck;
    const isPlayerTurn = !curBoardForBrief || curBoardForBrief.turn() === me;
    const isOppTurnAfterPlayerMove = Boolean(
        curBoardForBrief
        && curBoardForBrief.turn() !== me
        && !opponentMoved
        && !playedByOpponent
    );
    const refFirstSanNorm = causal?.refutation?.firstMove
        ? stripLeadingDots(causal.refutation.firstMove).replace(/[+#!?]+$/g, '')
        : '';
    const cfAskedNorm = causal?.counterfactual?.askedSan
        ? stripLeadingDots(causal.counterfactual.askedSan).replace(/[+#!?]+$/g, '')
        : '';
    const oppPlayedNorm = playedByOpponent && resolvedPlayedMove?.san
        ? stripLeadingDots(resolvedPlayedMove.san).replace(/[+#!?]+$/g, '')
        : '';
    const oppPlayedUci = playedByOpponent && resolvedPlayedMove?.from && resolvedPlayedMove?.to
        ? `${resolvedPlayedMove.from}${resolvedPlayedMove.to}`.toLowerCase()
        : '';
    const qMentionsCfAsked = Boolean(
        cfAskedNorm && (
            new RegExp(`(?<![A-Za-z0-9])${escapeRx(cfAskedNorm)}[+#]?(?![A-Za-z0-9])`, 'i').test(String(question || ''))
            || (/^O-O(?:-O)?$/i.test(cfAskedNorm) && /\bcastl(?:e|ing)\b/i.test(String(question || '')))
        )
    );
    const cfIsOpponentLastMove = Boolean(
        !isAutomatic
        && !playedByPlayer
        && playedByOpponent
        && causal?.counterfactual
        && !causal.counterfactual.inferredRecapture
        && causal.counterfactual.scope !== 'hypothetical_recapture'
        && (
            causal.counterfactual.scope === 'before'
            || (oppPlayedUci && String(causal.counterfactual.askedUci || '').toLowerCase().startsWith(oppPlayedUci))
            || (oppPlayedNorm && cfAskedNorm && cfAskedNorm === oppPlayedNorm && (
                !qMentionsCfAsked
                || !curBoardForBrief
                || !getCachedVerboseMovesForBoard(curBoardForBrief).some(m => m.san.replace(/[+#!?]+$/g, '') === cfAskedNorm)
            ))
        )
    );
    const cfIsOppRefutation = Boolean(
        isOppTurnAfterPlayerMove
        && ['blunder', 'mistake'].includes(String(causal?.verdict || '').toLowerCase())
        && cfAskedNorm
        && (
            (refFirstSanNorm && cfAskedNorm === refFirstSanNorm)
            || (getCachedVerboseMovesForBoard(curBoardForBrief).some(m => m.san.replace(/[+#!?]+$/g, '') === cfAskedNorm)
                && ['winning_tactic', 'strong'].includes(String(causal?.counterfactual?.verdict || '').toLowerCase()))
        )
    );
    const beforeBoardForBrief = beforeFen ? safeBoardForBrief(beforeFen) : null;
    const cfLegalForPlayer = !causal?.counterfactual || isCounterfactualLegalForPlayer(causal.counterfactual, {
        curBoard: curBoardForBrief,
        beforeBoard: beforeBoardForBrief,
        me
    });
    const effectiveCounterfactual = (cfIsOppRefutation || cfIsOpponentLastMove || !cfLegalForPlayer) ? null : (causal?.counterfactual || null);

    // Anti-Fixation Priority & Active Topic Lock
    const topic = steering?.topic || null;
    const hasTopicLock = Boolean(
        !isAutomatic && (
            topic?.pivotDetected
            || topic?.focusPiece
            || topic?.focusSquare
            || topic?.askedMove
            || steering?.primaryFocus?.source === 'user_focus'
            || steering?.primaryFocus?.source === 'user_move'
            || steering?.primaryFocus?.source === 'user_reask'
        )
    );

    const focusSquare = steering?.primaryFocus?.square
        || topic?.focusSquare
        || causal?.topicPieceAnalysis?.square
        || null;
    const topicAskedSan = topic?.askedMove?.move?.san || null;
    const topicAskedIsOppLast = Boolean(
        !isAutomatic
        && !playedByPlayer
        && playedByOpponent
        && topicAskedSan
        && oppPlayedNorm
        && stripLeadingDots(topicAskedSan).replace(/[+#!?]+$/g, '') === oppPlayedNorm
        && (!curBoardForBrief || !getCachedVerboseMovesForBoard(curBoardForBrief).some(m => m.san.replace(/[+#!?]+$/g, '') === oppPlayedNorm))
    );
    const askedSan = effectiveCounterfactual?.askedSan || (topicAskedIsOppLast ? null : topicAskedSan) || null;
    const proposedBlunder = Boolean(
        effectiveCounterfactual && ['blunder', 'mistake'].includes(effectiveCounterfactual.verdict)
    );

    const { blockedSquares } = buildDemotedSets(steering, focusSquare, askedSan);
    const doNotRepeat = Array.isArray(steering?.doNotRepeat) ? [...steering.doNotRepeat] : [];

    const explicitStrategicQ = !isAutomatic && !effectiveCounterfactual && isExplicitStrategicQuestion(question);

    let activeTopic;
    if (!isAutomatic && effectiveCounterfactual?.isHypotheticalContinuation && effectiveCounterfactual.playedSeq?.length) {
        activeTopic = `hypothetical line ${effectiveCounterfactual.playedSeq.slice(0, -1).join(' -> ')}`;
    } else if (!isAutomatic && effectiveCounterfactual?.askedSan) {
        activeTopic = `candidate move ${effectiveCounterfactual.askedSan}`;
    } else if (explicitStrategicQ) {
        const qStr = String(question || '');
        const fMatch = qStr.match(/\b([a-h])-?file\b/i);
        const wMatch = qStr.match(/\b(queenside|kingside)\b/i);
        if (fMatch && wMatch) activeTopic = `${fMatch[1].toLowerCase()}-file vs ${wMatch[1].toLowerCase()} plan`;
        else if (/\b(?:weak(?:est)?\s+squares?|holes?)\b/i.test(qStr)) activeTopic = 'opponent weak squares and outposts';
        else if (/\brook\s+lift\b|\bopen[- ]?file\s+rook\b/i.test(qStr)) activeTopic = 'rook lift and open-file plan';
        else if (/\b(?:can\s+i\s+castle|castle\s+long|castle\s+queenside)\b/i.test(qStr)) activeTopic = 'castling queenside';
        else if (/\bpawn\s+storm\b|\bkingside\s+attack\b|\bafter\s+castl/i.test(qStr)) activeTopic = 'kingside attack and pawn storm';
        else if (/\bendgame\b|\bqueens?\s+(?:are|get)\s+(?:off|traded)\b/i.test(qStr)) activeTopic = 'endgame transition plan';
        else if (/\bwhere\s+should\s+my\s+king\b/i.test(qStr)) activeTopic = 'endgame king activity';
        else if (/\bknight\b.*\bbishop\b|\bbishop\b.*\bknight\b/i.test(qStr)) activeTopic = 'knight versus bishop structure';
        else if (/\b(?:iqp|isolated)\b/i.test(qStr)) activeTopic = 'playing against the isolated pawn';
        else activeTopic = question.trim().slice(0, 80);
    } else if (hasTopicLock && steering?.primaryFocus?.label) {
        activeTopic = steering.primaryFocus.label;
    } else if (!isAutomatic && /\bqueenside\b/i.test(question)) {
        activeTopic = /\bcounterplay\b/i.test(question) ? 'queenside counterplay' : 'queenside play';
    } else if (!isAutomatic && causal?.topicPieceAnalysis?.exists) {
        activeTopic = causal.topicPieceAnalysis.label;
    } else if (opponentMoved) {
        const oppIsBlunderEarly = String(causal?.verdict || '').toLowerCase() === 'opponent_blunder'
            || (Number.isFinite(causal?.deltaCp) && causal.deltaCp >= 200);
        activeTopic = oppIsBlunderEarly
            ? `Reaction to opponent's last move (OPPONENT slipped — refer to it as "their last move" or "that slip", NEVER say "Your ${resolvedPlayedMove?.san || 'move'}" or praise them with "Nice find"!)`
            : `Reaction to opponent's last move (OPPONENT moved — warn clearly with "Watch out — their last move threatens...", NEVER call an attacking move "that slip", NEVER say "Your ${resolvedPlayedMove?.san || 'move'}" or praise them!)`;
    } else if (isAutomatic) {
        activeTopic = `Post-move reaction to ${deixisRef} (refer to it naturally as "${deixisRef}", never "Your move <SAN>")`;
    } else if (steering?.primaryFocus?.label) {
        activeTopic = steering.primaryFocus.label;
    } else if (question && question.trim()) {
        activeTopic = question.trim().slice(0, 80);
    } else {
        activeTopic = 'current position priority';
    }

    // Assemble 1-3 strictly verified causal facts (respecting Anti-Fixation, Hint-First, & Zero Engine Jargon)
    const causalFacts = [];
    const seenFact = new Set();
    const bestSan = causal?.bestMove?.san || '';
    const hidePlayerMove = shouldHideMoves(effectiveRevealPolicy);

    const addFact = (raw, { skipHintRedact = false } = {}) => {
        if (causalFacts.length >= 3 || !raw) return;
        let line = stripEngineJargon(String(raw).trim());
        if (hidePlayerMove && !skipHintRedact) line = sanitizeHintFact(line, bestSan);
        if (!line) return;
        if (!proposedBlunder && isDemotedText(line, blockedSquares, focusSquare)) return;
        const key = line.toLowerCase();
        if (seenFact.has(key)) return;
        seenFact.add(key);
        causalFacts.push(line);
    };

    const isPiecePivot = Boolean(
        !isAutomatic
        && topic?.pivotDetected
        && causal?.topicPieceAnalysis?.exists
        && (topic?.focusPiece || topic?.intent === 'piece_question')
    );

    const priorArcTexts = [
        ...(Array.isArray(previousReplies) ? previousReplies : []),
        ...(Array.isArray(recentRootCauses) ? recentRootCauses : []),
        ...(Array.isArray(recentAutoThreats) ? recentAutoThreats.map(w => (typeof w === 'string' ? w : (w?.text || ''))) : []),
        ...(Array.isArray(recentAutoTopics) ? recentAutoTopics.map(t => (typeof t === 'string' ? t : (t?.text || ''))) : []),
        ...(Array.isArray(steering?.recentReplies) ? steering.recentReplies : []),
        ...(Array.isArray(steering?.mentionedClaims) ? steering.mentionedClaims : []),
        ...(Array.isArray(steering?.doNotRepeat) ? steering.doNotRepeat : [])
    ].filter(Boolean);

    const narrativeCauseText = gameArc?.rootCauses?.[0]?.summary || gameArc?.narrativeSummary || '';
    const requiresGameArc = Boolean(!isAutomatic && NARRATIVE_CAUSE_Q_RX.test(String(question || '')) && narrativeCauseText);

    const rawGameArcLine = selectGameArcLine(gameArc, recurringHabit, {
        isPivotOnPiece: isPiecePivot && !requiresGameArc,
        isRayCheck: Boolean(causal?.rayChecks?.length),
        priorTexts: requiresGameArc ? [] : priorArcTexts
    });
    const gameArcLine = requiresGameArc ? narrativeCauseText : rawGameArcLine;
    const rootCauseAlreadyStated = !requiresGameArc && isRootCauseAlreadyStated(narrativeCauseText, priorArcTexts);
    const rootCauseSummary = (!isPiecePivot && !causal?.rayChecks?.length && !rootCauseAlreadyStated)
        ? narrativeCauseText
        : '';

    const stoppedMateSummary = extractStoppedMateSummary(causal, resolvedPlayedMove, me);
    const playerImmediateThreatText = extractPlayerImmediateThreat(causal);
    const comebackContextText = extractComebackContext(emotional);
    const rushedPaceNoteText = extractRushedPaceNote(emotional);
    const secondTurnDepthText = extractSecondTurnDepth(causal);
    const followUpDepthEarly = Number.isFinite(steering?.followUpDepth) ? steering.followUpDepth : 1;
    const isSecondTurnSameTopic = Boolean(
        !isAutomatic && (
            followUpDepthEarly >= 2
            || (Number.isFinite(turnIndex) && turnIndex >= 1 && !topic?.pivotDetected)
        )
    );
    const promoteSecondTurnDepth = Boolean(isSecondTurnSameTopic && secondTurnDepthText);

    const asksIgnore = /\bignore\b/i.test(String(question || ''));
    const isDirectMoveAsk = !isAutomatic && (effectiveRevealPolicy === 'direct' || topic?.intent === 'ask_for_move');
    const isThreatQuestion = !isAutomatic && (
        topic?.intent === 'threat_question'
        || /\b(?:threat|threatening|watch\s+out|what\s+(?:is|are)\s+(?:they|he|she|white|black|opponent)\s+(?:threatening|trying|planning|wanting|aiming))\b/i.test(String(question || ''))
    );

    const bestSanNorm = bestSan ? stripLeadingDots(bestSan).replace(/[+#!?]+$/g, '') : '';
    const bestIsOppRefutation = Boolean(
        isOppTurnAfterPlayerMove
        && bestSanNorm
        && (
            (refFirstSanNorm && bestSanNorm === refFirstSanNorm)
            || (
                getCachedVerboseMovesForBoard(curBoardForBrief).some(m => m.san.replace(/[+#!?]+$/g, '') === bestSanNorm)
                && (!beforeFen || !getCachedVerboseMovesForBoard(safeBoardForBrief(beforeFen)).some(m => m.san.replace(/[+#!?]+$/g, '') === bestSanNorm))
            )
        )
    );
    const safePlayerBestSan = (bestIsOppRefutation || !isPlayerTurn) ? '' : bestSan;

    const normalizeBriefMove = m => {
        if (!m || typeof m !== 'object') return null;
        const san = m.san || m.firstSan || m.pvSan?.[0] || '';
        const uci = m.uci || m.firstUci || m.pvUci?.[0] || m.pv?.[0] || '';
        if (!san && !uci) return null;
        const pv = Array.isArray(m.pv) && m.pv.length
            ? m.pv
            : (Array.isArray(m.pvUci) && m.pvUci.length ? m.pvUci : (uci ? [uci] : []));
        return {
            ...m,
            san,
            uci,
            cp: m.cp ?? m.scoreCp ?? null,
            mate: m.mate ?? m.mateIn ?? null,
            pv
        };
    };
    const rawTopMoves = Array.isArray(topMoves) && topMoves.length
        ? topMoves
        : (Array.isArray(bestMoves) && bestMoves.length
            ? bestMoves
            : (Array.isArray(causal?.topMoves) ? causal.topMoves : []));
    const allNormalizedTopMoves = rawTopMoves.map(normalizeBriefMove).filter(Boolean);
    const allNormalizedOppMoves = Array.isArray(opponentExpectedMoves)
        ? opponentExpectedMoves.map(normalizeBriefMove).filter(Boolean)
        : [];
    const curLegalSetBrief = curBoardForBrief
        ? new Set(getCachedVerboseMovesForBoard(curBoardForBrief).map(m => m.san.replace(/[+#!?]+$/g, '')))
        : new Set();
    const isMoveOnOppTurnBoard = m => {
        if (!m || !curBoardForBrief || isPlayerTurn) return false;
        const sn = stripLeadingDots(m.san || '').replace(/[+#!?]+$/g, '');
        if (sn && curLegalSetBrief.has(sn)) return true;
        if (m.uci && m.uci.length >= 4) {
            const pFrom = curBoardForBrief.get(m.uci.slice(0, 2).toLowerCase());
            if (pFrom && pFrom.color !== me) return true;
        }
        return false;
    };

    let opponentExpectedReply = null;
    let opponentTurnFollowUpSan = '';
    let resolvedTopMoves = allNormalizedTopMoves;
    let resolvedBestMove = normalizeBriefMove(bestMove) || normalizeBriefMove(causal?.bestMove) || allNormalizedTopMoves[0] || null;

    if (!isPlayerTurn) {
        // NEVER place the opponent's Stockfish move into player-actionable bestMove slots when stm !== playerColor!
        const oppCand = allNormalizedOppMoves[0]
            || (isMoveOnOppTurnBoard(resolvedBestMove) ? resolvedBestMove : null)
            || allNormalizedTopMoves.find(isMoveOnOppTurnBoard)
            || (causal?.refutation?.firstMove ? normalizeBriefMove({ san: causal.refutation.firstMove, uci: causal.refutation.firstMoveUci || '' }) : null);
        opponentExpectedReply = oppCand || null;
        if (opponentExpectedReply && curBoardForBrief && Array.isArray(opponentExpectedReply.pv) && opponentExpectedReply.pv.length >= 2) {
            const simOpp = safeBoardForBrief(curBoardForBrief.fen());
            const pv0 = String(opponentExpectedReply.pv[0] || '').toLowerCase();
            const pv1 = String(opponentExpectedReply.pv[1] || '').toLowerCase();
            if (simOpp && pv0.length >= 4 && pv1.length >= 4) {
                const m0 = simOpp.move({ from: pv0.slice(0, 2), to: pv0.slice(2, 4), promotion: pv0[4] || undefined });
                if (m0) {
                    const m1 = simOpp.move({ from: pv1.slice(0, 2), to: pv1.slice(2, 4), promotion: pv1[4] || undefined });
                    if (m1?.san) opponentTurnFollowUpSan = m1.san;
                }
            }
        }
        resolvedBestMove = null;
        resolvedTopMoves = [];
    }

    const activeForcedMate = detectActiveForcedMateThreat({
        board: curBoardForBrief,
        me,
        causal,
        flippedTurnTopMoves,
        bestMove: resolvedBestMove,
        topMoves: resolvedTopMoves
    });
    const hasPriorCoachMessage = Boolean(
        (Array.isArray(recentCoachMessages) && recentCoachMessages.length > 0)
        || (Array.isArray(previousReplies) && previousReplies.length > 0)
        || (Array.isArray(recentAutoThreats) && recentAutoThreats.length > 0)
    );

    // Compute deterministic strategic concepts & prophylaxis (v12/v13)
    let strategicResult = strategic || null;
    if (!strategicResult && fen) {
        try {
            const askedMoveEval = effectiveCounterfactual ? {
                verdict: effectiveCounterfactual.verdict,
                deltaCp: effectiveCounterfactual.deltaCp,
                allowsMateIn1: effectiveCounterfactual.allowsMateIn1 || null,
                causesStalemate: Boolean(effectiveCounterfactual.causesStalemate)
            } : (askedMoveProbe || null);
            strategicResult = analyzeStrategicConcepts({
                fen,
                beforeFen,
                playerColor: me,
                eloBand: normalizeEloBand(studentEloBand),
                question: isAutomatic ? '' : String(question || ''),
                askedMoveSan: askedSan || '',
                askedMoveEval,
                bestMove: resolvedBestMove,
                topMoves: resolvedTopMoves,
                flippedTurnTopMoves: Array.isArray(flippedTurnTopMoves) ? flippedTurnTopMoves : [],
                playedMove: resolvedPlayedMove
            });
        } catch {
            strategicResult = null;
        }
    }

    // Priority 0: Real-time clock habits, online psych, immediate mate-in-1, forced-mate defense, stalemate trap & plain-English prophylaxis
    const pc0 = strategicResult?.primaryConcept || null;
    const proph0 = strategicResult?.prophylaxis || null;
    const ignoreFakeThreat0 = findIgnoreFakeThreatCastleConcept(strategicResult, resolvedBestMove || causal?.bestMove || null);
    const hasImmediatePlayerMate0 = Boolean(
        isPlayerTurn
        && !opponentMoved
        && !causal?.rayChecks?.length
        && !requiresGameArc
        && (causal?.playerMateIn1San || pc0?.id === 'mate_in_one' || pc0?.id === 'danger_levels_counterthreat')
    );
    const isEarlyQueenFrustration0 = !isAutomatic
        && EARLY_QUEEN_FRUSTRATION_RX.test(String(question || ''));
    const eqThreatSan0 = earlyQueenThreatSan0;
    const eqDefSan0 = isEarlyQueenFrustration0 && eqThreatSan0
        ? pickEarlyQueenDefenseSan(curBoardForBrief, me, eqThreatSan0, safePlayerBestSan || resolvedBestMove?.san || '')
        : '';
    const hasHighSignalCausalMotif = Boolean(
        causal?.bestMove?.skewer
        || causal?.bestMove?.overload
        || causal?.bestMove?.discoveredAttack
        || causal?.knightOutpost
        || causal?.bestMove?.knightOutpost
        || (Array.isArray(causal?.enemyRelativePins) && causal.enemyRelativePins.length > 0)
        || (isDirectMoveAsk && safePlayerBestSan && (causal?.verifiedFacts || []).some(f => f.includes(safePlayerBestSan) && /\b(?:forks?|checkmate|mate)\b/i.test(f)))
    );
    const isHonestRealism = emotional?.resignGuidance === 'honest_realism';
    const effectiveResignNote = emotional?.resignNote
        || (isHonestRealism
            ? "Honestly, down decisive material in a bare endgame with no counterplay is tough — it's totally fine to resign and review, or play a few moves if you want practice."
            : '');
    const prophMove0 = stripLeadingDots(
        proph0?.candidateSan
        || proph0?.recommendedMove
        || (pc0?.id === 'plain_english_prophylaxis' ? pc0.recommendedMove : '')
        || ''
    ).replace(/[+#!?]+$/g, '');
    const cfMatchesProph0 = Boolean(effectiveCounterfactual && prophMove0 && cfAskedNorm && cfAskedNorm === prophMove0);
    if (isAutomatic && (emotional?.clockCoaching?.type === 'forced_recapture_time_waste' || emotional?.clockCoaching?.type === 'opening_overthinking') && emotional.clockCoaching.note) {
        addFact(emotional.clockCoaching.note, { skipHintRedact: true });
    } else if (!isAutomatic && emotional?.state === 'session_tilt_rage_queue' && emotional.sessionResetNote) {
        addFact(emotional.sessionResetNote, { skipHintRedact: true });
    } else if (hasImmediatePlayerMate0) {
        addFact(pc0 && (pc0.id === 'mate_in_one' || pc0.id === 'danger_levels_counterthreat')
            ? pc0.explanation
            : `You have immediate checkmate right now with ${causal.playerMateIn1San}!`, { skipHintRedact: false });
    } else if (activeForcedMate.active && !isAutomatic && !causal?.rayChecks?.length && !requiresGameArc && !['tilt_spiral', 'time_trouble'].includes(emotional?.state)) {
        const oppSideLbl0 = me === 'w' ? 'Black' : 'White';
        const mateDesc0 = activeForcedMate.mateIn === 1 ? 'checkmate in one' : `forced mate in ${activeForcedMate.mateIn}`;
        const threatPart0 = activeForcedMate.threatSan ? `${activeForcedMate.threatSan} (${mateDesc0})` : mateDesc0;
        const defPart0 = activeForcedMate.defenseSan && !hidePlayerMove
            ? ` Play ${activeForcedMate.defenseSan} right now to defend.`
            : ' Find the defensive move that stops the mating attack first.';
        addFact(`Urgent: ${oppSideLbl0} threatens ${threatPart0}!${defPart0}`, { skipHintRedact: true });
    } else if (isEarlyQueenFrustration0 && eqThreatSan0) {
        addFact(
            eqDefSan0
                ? `Stay calm — watch out for ${eqThreatSan0} right now; ${eqDefSan0} defends cleanly, and their early queen wandering just hands you free development!`
                : `Stay calm — watch out for ${eqThreatSan0} right now; defend cleanly and let their early queen wandering hand you free development!`,
            { skipHintRedact: true }
        );
    } else if (!isAutomatic && emotional?.state === 'composure_reset' && emotional.realityCheckNote) {
        addFact(emotional.realityCheckNote, { skipHintRedact: true });
    } else if (!isAutomatic && effectiveResignNote) {
        addFact(effectiveResignNote, { skipHintRedact: true });
    } else if (!opponentMoved && !causal?.rayChecks?.length && !requiresGameArc) {
        if (!isAutomatic && (effectiveCounterfactual?.causesStalemate || pc0?.id === 'stalemate_trap') && pc0?.explanation) {
            addFact(pc0.explanation, { skipHintRedact: true });
        } else if (!isAutomatic && ignoreFakeThreat0?.explanation && (!effectiveCounterfactual || !['blunder', 'mistake'].includes(effectiveCounterfactual.verdict))) {
            addFact(ignoreFakeThreat0.explanation, { skipHintRedact: false });
        } else if (!isAutomatic && !ignoreFakeThreat0 && (pc0?.id === 'plain_english_prophylaxis' || proph0) && (!effectiveCounterfactual || (cfMatchesProph0 && !['blunder', 'mistake'].includes(effectiveCounterfactual.verdict)))) {
            addFact((proph0 || pc0).explanation, { skipHintRedact: true });
        } else if (!isAutomatic && pc0 && pc0.priority >= 70 && pc0.id !== 'passive_piece_improvement' && !isPiecePivot && !effectiveCounterfactual && !hasHighSignalCausalMotif && !(pc0.id === 'permanent_knight_outpost' && OUTPOST_TRADE_WASTED_Q_RX.test(String(question || '')))) {
            addFact(pc0.explanation, { skipHintRedact: false });
        }
    }

    // Priority 1: Verified ray checks
    if (Array.isArray(causal?.rayChecks) && causal.rayChecks.length > 0) {
        const rayFact = (causal.verifiedFacts || []).find(f => /^Verified ray/i.test(f));
        addFact(rayFact || causal.rayChecks[0].summary);
    }

    // Priority 1b: Explicit narrative-cause questions ("how did my king get into trouble?", "why is their queen on h6 so scary?")
    //              put GAME_ARC narrativeSummary as BULLET #1 of CAUSAL_TRUTH!
    if (requiresGameArc && !causal?.rayChecks?.length) {
        addFact(narrativeCauseText);
    }

    // Priority 1c: Clutch mate-saver (ec_04 ...f6 stopping Qg7#) -> BULLET #1 of CAUSAL_TRUTH! (Player moves only!)
    if (!opponentMoved && stoppedMateSummary && !isPiecePivot && !causal?.counterfactual) {
        addFact(stoppedMateSummary, { skipHintRedact: true });
    }

    // Priority 1d: Player's immediate mate/forcing threat after forced move (co_07 Rxd1 -> Rd8#) -> BULLET #1 of CAUSAL_TRUTH!
    if (!opponentMoved && playerImmediateThreatText && !isPiecePivot && !causal?.counterfactual) {
        addFact(playerImmediateThreatText, { skipHintRedact: true });
    }

    // Priority 1e: Verified comeback trajectory context (ec_05) -> prominent in CAUSAL_TRUTH!
    if (!opponentMoved && comebackContextText && !isPiecePivot && !proposedBlunder) {
        addFact(comebackContextText);
    }

    // Priority 1f: Opponent-move POV facts (never praise opponent or blame player for opponent's move!)
    const isOpponentBlunder = Boolean(
        opponentMoved && (
            String(causal?.verdict || '').toLowerCase() === 'opponent_blunder'
            || (Number.isFinite(causal?.deltaCp) && causal.deltaCp >= 200)
        )
    );
    if (opponentMoved) {
        if (causal?.nullMoveThreat?.isRealThreat && causal.nullMoveThreat.summary) {
            addFact(`Opponent threat from their last move: ${causal.nullMoveThreat.summary}`, { skipHintRedact: true });
        } else if (isOpponentBlunder) {
            const oppSlipFact = hidePlayerMove
                ? 'That slip from your opponent gives you a real opening — look closely at what they left undefended.'
                : (bestSan
                    ? formatBestMoveWithReason(fen, me, causal.bestMove, { label: 'Opponent slipped — punish with', hidePlayerMove: false })
                    : 'That slip from your opponent gives you a real opening — look closely at what they left undefended.');
            addFact(oppSlipFact, { skipHintRedact: hidePlayerMove });
        }
    }

    // Priority 1g: Promote verified high-signal motifs (skewer, overload, discoveredAttack, knightOutpost) directly to Bullet #1 of CAUSAL_TRUTH!
    const isBlunderOrMistakeVerdict = Boolean(!playedByOpponent && causal?.verdict && ['blunder', 'mistake', 'inaccuracy'].includes(causal.verdict));
    if (!opponentMoved && !causal?.rayChecks?.length && !effectiveCounterfactual && !explicitStrategicQ && !isBlunderOrMistakeVerdict) {
        if (!isPiecePivot) {
            if (causal?.bestMove?.skewer) {
                const skewerFact = extractMotifFact(causal.bestMove.skewer, { hidePlayerMove, kind: 'skewer' });
                addFact(skewerFact, { skipHintRedact: hidePlayerMove });
            }
            if (causal?.bestMove?.overload) {
                const overloadFact = extractMotifFact(causal.bestMove.overload, { hidePlayerMove, kind: 'overload' });
                addFact(overloadFact, { skipHintRedact: Boolean(hidePlayerMove && causal.bestMove.overload.hintSummary) });
            }
            if (causal?.bestMove?.discoveredAttack) {
                const discFact = extractMotifFact(causal.bestMove.discoveredAttack, { hidePlayerMove, kind: 'discoveredAttack' });
                addFact(discFact, { skipHintRedact: Boolean(hidePlayerMove && causal.bestMove.discoveredAttack.hintSummary) });
            }
        }
        const outpostMotif = causal?.knightOutpost || causal?.bestMove?.knightOutpost || null;
        if (outpostMotif && (!isPiecePivot || topic?.focusPiece?.type === 'n')) {
            const outpostFact = extractMotifFact(outpostMotif, { hidePlayerMove, kind: 'knightOutpost' });
            addFact(outpostFact, { skipHintRedact: Boolean(hidePlayerMove && outpostMotif.hintSummary) });
        }
    }

    // Priority 2: Counterfactual comparison / refutation (NEVER emit contradictory "Refutation:" on winning tactics or sacrifices!)
    if (effectiveCounterfactual) {
        addFact(effectiveCounterfactual.comparisonSummary);
        if (promoteSecondTurnDepth) {
            addFact(secondTurnDepthText);
        }
        const cfIsPositiveStrict = ['winning_tactic', 'strong'].includes(effectiveCounterfactual.verdict);
        if (!cfIsPositiveStrict
            && !effectiveCounterfactual.isTacticalSacrifice
            && effectiveCounterfactual.refutationSummary
            && !String(effectiveCounterfactual.comparisonSummary || '').includes(effectiveCounterfactual.refutationSummary)) {
            addFact(`Refutation: ${effectiveCounterfactual.refutationSummary}`);
        }
        // Also surface bestMove tactical motif (discoveredAttack / overload / skewer) on counterfactuals when not already included
        if (causalFacts.length < 3) {
            for (const [kind, motifObj] of [
                ['discoveredAttack', causal?.bestMove?.discoveredAttack],
                ['overload', causal?.bestMove?.overload],
                ['skewer', causal?.bestMove?.skewer]
            ]) {
                if (!motifObj || causalFacts.length >= 3) continue;
                const mf = extractMotifFact(motifObj, { hidePlayerMove, kind });
                if (mf) addFact(mf, { skipHintRedact: Boolean(hidePlayerMove && motifObj.hintSummary) });
            }
        }
    } else if (isThreatQuestion && causal?.nullMoveThreat?.summary) {
        // Direct threat question ("What is Black threatening after Qd8?") ALWAYS leads with the concrete nullMoveThreat summary!
        addFact(`Opponent threat: ${causal.nullMoveThreat.summary}`, { skipHintRedact: true });
        if (promoteSecondTurnDepth) {
            addFact(secondTurnDepthText);
        }
    } else if (isOppTurnAfterPlayerMove && causal?.verdict && ['blunder', 'mistake'].includes(causal.verdict)) {
        // Player just blundered and it is now the opponent's turn — lead FIRST with the concrete refutation!
        const moveLabel = resolvedPlayedMove?.san ? `${resolvedPlayedMove.san}` : (deixisRef || 'That move');
        addFact(`${moveLabel} is a ${causal.verdict}.`, { skipHintRedact: true });
        if (causal.refutation?.summary) {
            addFact(`Refutation: ${causal.refutation.summary}`, { skipHintRedact: true });
        }
        if (promoteSecondTurnDepth) {
            addFact(secondTurnDepthText, { skipHintRedact: true });
        }
    } else if (promoteSecondTurnDepth) {
        addFact(secondTurnDepthText);
    }

    // Priority 2b: Explicit direct move ask ("Just tell me the exact best move") leads FIRST with bestMove + fork/tactical reason!
    if (isDirectMoveAsk && safePlayerBestSan && !isPiecePivot && !effectiveCounterfactual && !isOppTurnAfterPlayerMove) {
        const forkOrMateFact = (causal?.verifiedFacts || []).find(f =>
            f.includes(safePlayerBestSan) && /\b(?:forks?|checkmate|mate)\b/i.test(f)
        );
        const groundedBest = formatBestMoveWithReason(fen, me, causal.bestMove, { label: 'Best move', hidePlayerMove: false });
        addFact(forkOrMateFact || groundedBest || `Best move: ${safePlayerBestSan}.`);
    }

    // Priority 2c: Explicit strategic pivot questions (weak squares, endgame transition, d-file vs queenside, rook lift, pawn storm, castle long)
    if (explicitStrategicQ && !causal?.rayChecks?.length) {
        const stratFacts = computeBoardStrategicFacts(fen, me, {
            question,
            causal,
            steering,
            hidePlayerMove
        });
        for (const sf of stratFacts) {
            addFact(sf);
        }
    }

    // Priority 3: Whole-game root cause / narrative summary (included on Turn 1 even for king/queen questions like nd_01 & nd_04!)
    if (!opponentMoved && rootCauseSummary && !topic?.pivotDetected && !explicitStrategicQ && !causal?.counterfactual) {
        addFact(rootCauseSummary);
    }

    // Priority 4: Specific piece focus (Topic Lock)
    if (!explicitStrategicQ && causal?.topicPieceAnalysis?.exists && !causal?.counterfactual && (isPiecePivot || topic?.focusPiece || topic?.intent === 'piece_question')) {
        for (const f of (causal.topicPieceAnalysis.facts || []).slice(0, 2)) {
            addFact(f);
        }
        if (causal.topicPieceAnalysis.roleAssessment) {
            addFact(causal.topicPieceAnalysis.roleAssessment);
        }
    }

    // Priority 5: Move verdict & refutation (skipped on opponent moves, piece pivots, or when already answered by counterfactual)
    if (!opponentMoved && !playedByOpponent && !isPiecePivot && !effectiveCounterfactual && causal?.verdict && ['blunder', 'mistake', 'inaccuracy'].includes(causal.verdict)) {
        const moveLabel = resolvedPlayedMove?.san ? `${resolvedPlayedMove.san}` : (deixisRef || 'The move');
        addFact(`${moveLabel} is a ${causal.verdict}.`);
        if (causal.refutation?.summary) {
            addFact(`Refutation: ${causal.refutation.summary}`);
        }
    }

    // Priority 5b: Verified enemy relative/absolute pins (rh_05 & ec_03 — e.g. Re8 pinning e3 to Qe2)
    if (!isPiecePivot && (!causal?.counterfactual || !proposedBlunder) && Array.isArray(causal?.enemyRelativePins) && causal.enemyRelativePins.length > 0 && causalFacts.length < 3) {
        const pinObj = causal.enemyRelativePins[0];
        const pinFact = formatEnemyRelativePinFact(pinObj, me);
        const pinSq = typeof pinObj === 'object' && pinObj?.pinned ? pinObj.pinned.toLowerCase() : '';
        const alreadyHasPin = pinFact && causalFacts.some(f =>
            /\bpin(?:s|ned|ning)\b/i.test(f) && (!pinSq || f.toLowerCase().includes(pinSq))
        );
        if (pinFact && !alreadyHasPin) {
            addFact(pinFact);
        }
    }

    // Priority 6: Board-grounded strategic facts for thematic pivots, planning questions, and positive candidate moves
    const cfIsPositive = Boolean(causal?.counterfactual && ['strong', 'solid', 'winning_tactic'].includes(causal.counterfactual.verdict));
    if (!isAutomatic && !causal?.rayChecks?.length && (!causal?.counterfactual || (cfIsPositive && !causal.counterfactual.isHypotheticalContinuation)) && causalFacts.length < 3) {
        const stratFacts = computeBoardStrategicFacts(fen, me, {
            question,
            causal,
            steering,
            hidePlayerMove
        });
        for (const sf of stratFacts) {
            addFact(sf);
        }
    }

    // Priority 7: Real null-move threat (skipped if pivoted away to an unrelated piece, OR when answering a counterfactual unless user asked "if ignored"!)
    if (!isPiecePivot && (!causal?.counterfactual || asksIgnore) && causal?.nullMoveThreat?.isRealThreat && causal.nullMoveThreat.summary) {
        addFact(`If ignored: ${causal.nullMoveThreat.summary}`);
    }

    // Priority 8: Remaining verifiedFacts (filtered for demoted claims, hint spoilers, root-ignore leaks on counterfactuals & engine jargon)
    const bestReasonText = causal?.bestMove?.reason ? stripEngineJargon(String(causal.bestMove.reason).trim()) : '';
    const enrichBareBestFact = factLine => {
        if (!bestSan || !bestReasonText) return factLine;
        const cleanBest = stripLeadingDots(bestSan).replace(/[+#!?]+$/g, '');
        const bareRx = new RegExp(`^(?:Better(?:\\s+alternative)?|Best(?:\\s+move)?)\\s*:\\s*${escapeRx(cleanBest)}[+#]?\\.?$`, 'i');
        if (bareRx.test(String(factLine || '').trim())) {
            return `${String(factLine).trim().replace(/\.$/, '')} — ${lowercaseLead(bestReasonText.replace(/\.$/, ''))}.`;
        }
        return factLine;
    };
    if (!isPiecePivot && Array.isArray(causal?.verifiedFacts)) {
        for (const vf of causal.verifiedFacts) {
            if (causalFacts.length >= 3) break;
            if (causal?.counterfactual && !asksIgnore && /^If you ignore the threat:/i.test(vf)) continue;
            if (causal?.counterfactual && !asksIgnore && /^Best continuation for /i.test(vf) && ['blunder', 'mistake'].includes(causal.counterfactual.verdict)) {
                // Keep concise better-alternative note (always with grounded reason when available!)
                const altSan = causal.counterfactual.bestAlternativeSan;
                if (altSan && !causalFacts.some(x => x.includes(altSan))) {
                    const altReason = causal.counterfactual.bestAlternativeReason
                        ? stripEngineJargon(String(causal.counterfactual.bestAlternativeReason).trim())
                        : (bestSan && stripLeadingDots(bestSan) === stripLeadingDots(altSan) ? bestReasonText : '');
                    addFact(altReason
                        ? `Better alternative: ${altSan} — ${lowercaseLead(altReason.replace(/\.$/, ''))}.`
                        : `Better alternative: ${altSan}.`);
                }
                continue;
            }
            addFact(enrichBareBestFact(vf));
        }
    }

    // Direct move reveal ensures bestMove (with grounded reason!) is present in causalFacts if not already mentioned
    const effDirectBestMove = isPlayerTurn ? (resolvedBestMove || causal?.bestMove || null) : null;
    const effDirectBestSan = effDirectBestMove?.san ? stripLeadingDots(effDirectBestMove.san) : safePlayerBestSan;
    if (effectiveRevealPolicy === 'direct' && isPlayerTurn && effDirectBestSan && !isPiecePivot && !effectiveCounterfactual && !isOppTurnAfterPlayerMove && causalFacts.length < 3) {
        const alreadyNamed = causalFacts.some(f => f.includes(effDirectBestSan));
        if (!alreadyNamed) {
            const groundedBest = formatBestMoveWithReason(fen, me, effDirectBestMove || causal?.bestMove, { label: 'Best move', hidePlayerMove: false });
            addFact(groundedBest || `Best move: ${effDirectBestSan}.`);
        }
    }
    // Opponent-turn POV grounding when stm !== playerColor (never present opponent's bestMove as player's move!)
    if (!isPlayerTurn && !isAutomatic && opponentExpectedReply?.san && causalFacts.length < 3) {
        const oppLabelTurn = me === 'w' ? 'Black' : 'White';
        const oppRepSan = stripLeadingDots(opponentExpectedReply.san);
        const alreadyMentionsTurn = causalFacts.some(f => f.includes(oppRepSan));
        if (!alreadyMentionsTurn) {
            if (hidePlayerMove) {
                addFact(
                    `It is ${oppLabelTurn}'s turn right now — watch for their sharpest forcing check or capture first, and prepare your response without rushing.`,
                    { skipHintRedact: true }
                );
            } else {
                addFact(
                    `It is ${oppLabelTurn}'s turn right now; their strongest reply is ${oppRepSan}.${opponentTurnFollowUpSan ? ` After ${oppRepSan}, your follow-up can be ${opponentTurnFollowUpSan}.` : ''}`,
                    { skipHintRedact: true }
                );
            }
        }
    }

    // Forbidden Claims (Hard Invariants)
    const forbiddenClaims = Array.isArray(causal?.forbiddenClaims)
        ? causal.forbiddenClaims.map(c => stripEngineJargon(c)).filter(Boolean)
        : [];
    const isGradeBlunder = /\bblunder\b/i.test(String(moveGrade || ''));
    const badVerdict = !opponentMoved && !playedByOpponent && (
        (causal?.verdict && ['blunder', 'mistake'].includes(causal.verdict))
        || isGradeBlunder
    );
    const bigLoss = !opponentMoved && !playedByOpponent && Number.isFinite(causal?.deltaCp) && causal.deltaCp <= -150;
    const askedBadCand = Boolean(
        (effectiveCounterfactual && (
            ['blunder', 'mistake', 'inaccuracy'].includes(String(effectiveCounterfactual.verdict || '').toLowerCase())
            || (Number.isFinite(effectiveCounterfactual.deltaCp) && effectiveCounterfactual.deltaCp <= -60)
        ))
        || (askedMoveProbe && (
            ['blunder', 'mistake', 'inaccuracy'].includes(String(askedMoveProbe.verdict || '').toLowerCase())
            || (Number.isFinite(askedMoveProbe.deltaCp) && askedMoveProbe.deltaCp <= -60)
        ))
    );
    if (isHonestRealism) {
        forbiddenClaims.unshift('HONEST REALISM: Do NOT give fake optimism like "there\'s still a chance", "you can still win", "keep fighting", or "never resign" in this hopeless bare endgame.');
    }
    if (emotional?.clockCoaching?.type === 'opening_overthinking') {
        forbiddenClaims.unshift('Do NOT praise spending 2+ minutes on an early opening move — gently advise playing standard developing moves faster and saving clock time for the middlegame.');
    }
    if (emotional?.state === 'session_tilt_rage_queue') {
        forbiddenClaims.unshift('MUST recommend taking a short break / breather / stepping away after this game instead of queuing another game immediately.');
    }
    if (activeForcedMate.active && !isAutomatic) {
        const oppSideLblF = me === 'w' ? 'Black' : 'White';
        forbiddenClaims.unshift(
            `FORCED MATE THREAT: ${oppSideLblF} threatens forced mate${activeForcedMate.mateIn === 1 ? ' in one' : ` in ${activeForcedMate.mateIn}`}${activeForcedMate.threatSan ? ` (${activeForcedMate.threatSan})` : ''} — MUST warn to defend${activeForcedMate.defenseSan && !hidePlayerMove ? ` with ${activeForcedMate.defenseSan}` : ''}; NEVER say "keep pushing", "ignore", or "your king has a clear escape"!`
        );
    }
    if (!isPlayerTurn && !isAutomatic) {
        const oppSideLblT = me === 'w' ? 'Black' : 'White';
        const oppRepF = opponentExpectedReply?.san ? ` (${stripLeadingDots(opponentExpectedReply.san)})` : '';
        forbiddenClaims.unshift(
            `OPPONENT TO MOVE (${oppSideLblT}'s turn): NEVER tell the player to play ${oppSideLblT}'s move${oppRepF} — evaluate the player's last move and explain what ${oppSideLblT} may play next.`
        );
    }
    if (isEarlyQueenFrustration0 && eqThreatSan0) {
        forbiddenClaims.unshift(
            `URGENT EARLY-QUEEN DEFENSE: MUST mention the concrete threat (${eqThreatSan0}), a solid developing/defending reply${eqDefSan0 ? ` (${eqDefSan0})` : ''}, AND reframe their early queen wandering as free development for you!`
        );
    }
    if (opponentMoved) {
        forbiddenClaims.unshift('OPPONENT MOVED: NEVER praise the opponent with "Nice find" and NEVER say "Your <move>" for their last move.');
    }
    if (isOppTurnAfterPlayerMove && badVerdict) {
        forbiddenClaims.unshift('PLAYER BLUNDERED (OPPONENT TO MOVE): NEVER praise the player\'s move, NEVER recommend the opponent\'s refutation move for the player, and NEVER say "You win it" — explain how the opponent wins YOUR piece!');
    }
    if (askedBadCand && askedSan) {
        forbiddenClaims.push(`NEVER open with praise ("Great idea", "Solid move", "Strong choice", "You're on the right track") for ${askedSan} — be direct about its flaw.`);
    }
    if ((badVerdict || bigLoss) && !forbiddenClaims.some(c => /do\s+not\s+(?:call|praise|recommend)/i.test(c))) {
        forbiddenClaims.push(`NEVER praise this move or call it good/solid/strong (verified ${isGradeBlunder ? 'blunder' : (causal?.verdict || 'mistake')}).`);
    }
    if (Array.isArray(causal?.rayChecks) && causal.rayChecks.length > 0) {
        forbiddenClaims.push('NEVER invent ray blockers not verified in CAUSAL_TRUTH.');
    }

    // Grounded 2-line Board Roster + 1-line BOARD_LOCKS (material, bishop colors, castled status) + optional Legal Topic Moves
    const boardRoster = fen ? compactBoardRoster(fen, me, { question }) : '';
    const boardLocks = fen ? computeBoardLocks(fen) : null;
    const boardLocksLine = boardLocks?.line || '';
    const legalTopicMovesLine = fen
        ? buildLegalTopicMovesLine(fen, me, { steering, causal, question, isAutomatic, hidePlayerMove })
        : '';

    // Strict Socratic Nudge Gate: kill therapist-question spam!
    const topicIntent = topic?.intent || 'general';
    const followUpDepth = Number.isFinite(steering?.followUpDepth) ? steering.followUpDepth : 1;
    const emotionAllowsQuestions = emotional.allowQuestions !== false && !NO_QUESTION_EMOTIONS.has(emotional.state);
    const isDirectQuestion = NO_QUESTION_INTENTS.has(topicIntent)
        || /^\s*(?:why|is|was|can|could|should|would|does|do|what\s+if|wait\b|how\s+did|stop\b)/i.test(String(question || '').trim());
    const includeNudge = Boolean(
        !isAutomatic
        && effectiveRevealPolicy === 'hint'
        && emotional.state === 'steady_focus'
        && emotionAllowsQuestions
        && !isDirectQuestion
        && ['plan_question', 'general'].includes(topicIntent)
        && followUpDepth < 2
        && !causal?.rayChecks?.length
        && !causal?.counterfactual
        && !badVerdict
    );
    const effectiveSocraticNudge = includeNudge && pedagogy.socraticNudge && !THERAPIST_BOILERPLATE_RX.test(pedagogy.socraticNudge)
        ? pedagogy.socraticNudge
        : '';

    // Assemble crisp, ultra-lean briefText (hard cap <= 350 tokens)
    const depthFollowUpDirective = promoteSecondTurnDepth
        ? ' | Go ONE layer deeper than your previous reply — include the concrete continuation/escape from CAUSAL_TRUTH instead of repeating yourself.'
        : (!isAutomatic && followUpDepth >= 2
            ? ' | Follow-up turn: go ONE step deeper (explain the concrete next-ply threat, pin, or strategic payoff) instead of repeating your previous reply.'
            : '');
    const lines = [
        'ROLE: Warm, sharp human coach beside the board. 1-2 natural, complete spoken sentences max (never blunt telegraphic fragments). No inventory lists, no cp numbers, no move counts, no therapist questions.',
        `ACTIVE_TOPIC: ${activeTopic}${depthFollowUpDirective}`
    ];

    if (boardRoster) {
        lines.push(`BOARD_ROSTER:\n${boardRoster}`);
    }
    if (boardLocksLine) {
        lines.push(boardLocksLine);
    }
    if (legalTopicMovesLine) {
        lines.push(legalTopicMovesLine);
    }

    if (causalFacts.length) {
        lines.push('CAUSAL_TRUTH:');
        for (const fact of causalFacts) {
            lines.push(`- ${fact}`);
        }
    } else {
        lines.push('CAUSAL_TRUTH: Answer from the position focus cleanly without inventing tactics.');
    }

    if (forbiddenClaims.length) {
        lines.push(`FORBIDDEN: ${forbiddenClaims.slice(0, 2).join(' | ')}`);
    }

    const arcAlreadyInTruth = gameArcLine && causalFacts.some(f => f.toLowerCase().includes(gameArcLine.toLowerCase().slice(0, 28)));
    if (gameArcLine && (!arcAlreadyInTruth || requiresGameArc)) {
        lines.push(`GAME_ARC: ${stripEngineJargon(gameArcLine)}`);
    }

    const forbiddenTonesStr = (emotional.forbiddenTones || []).slice(0, 3).join(', ');
    const emotionalExtras = [];
    if (comebackContextText) emotionalExtras.push(comebackContextText);
    if (rushedPaceNoteText) emotionalExtras.push(rushedPaceNoteText);
    if (emotional?.clockCoaching && (emotional.clockCoaching.type === 'blitzing_with_ample_time' || (!isAutomatic && emotional.clockCoaching.type === 'sharp_crossroads_pause'))) {
        const concreteClockNote = formatClockNoteWithMinutes(emotional.clockCoaching, clockContext);
        if (concreteClockNote) emotionalExtras.push(concreteClockNote);
    }
    if (emotional.state === 'shocking_blunder') {
        emotionalExtras.push('Open warmly ("Ouch, that one stings—take a breath..."), name the practical fighting resource calmly, and NEVER sound cold or blunt.');
    }
    const directiveCompact = capWords(
        [...emotionalExtras, emotional.promptDirective || ''].filter(Boolean).join(' '),
        48
    );
    lines.push(
        `EMOTIONAL_TONE: ${emotional.state} (${emotional.tone}, max ${maxWords} words${emotionAllowsQuestions ? '' : ', NO questions'}). ${directiveCompact}${forbiddenTonesStr ? ` Avoid: ${forbiddenTonesStr}.` : ''}`
    );

    const avoidJargonShort = (pedagogy.avoidJargon || []).slice(0, 3).join(', ');
    lines.push(
        `PEDAGOGY: Elo ${pedagogy.eloBand} | ${pedagogy.principle}`
        + `${effectiveSocraticNudge ? ` | Optional nudge: "${effectiveSocraticNudge}"` : ''}`
        + `${avoidJargonShort ? ` | Avoid jargon: ${avoidJargonShort}` : ''}`
    );

    lines.push(`REVEAL_POLICY: ${effectiveRevealPolicy} — ${REVEAL_DIRECTIVES[effectiveRevealPolicy] || REVEAL_DIRECTIVES.hint}`);

    if (doNotRepeat.length) {
        const conciseDnr = doNotRepeat
            .slice(0, 2)
            .map(item => item.replace(/^Do NOT repeat or drag back\s*/i, '').replace(/\s*—\s*already discussed.*$/i, '').trim())
            .join('; ');
        lines.push(`DO_NOT_REPEAT: ${conciseDnr}`);
    }

    let briefText = lines.join('\n');
    let estimatedTokens = estimateTokens(briefText);
    // Keep strictly within the <= 350 token budget even on crowded 32-piece boards (ALWAYS preserve BOARD_LOCKS!)
    if (estimatedTokens > 345) {
        const compactExtra = emotionalExtras.length ? ` ${capWords(emotionalExtras[0], 18)}` : '';
        let trimmed = lines.map(l => {
            if (l.startsWith('PEDAGOGY:')) return `PEDAGOGY: Elo ${pedagogy.eloBand}${effectiveSocraticNudge ? ` | Optional nudge: "${effectiveSocraticNudge}"` : ''}`;
            if (l.startsWith('EMOTIONAL_TONE:')) return `EMOTIONAL_TONE: ${emotional.state} (${emotional.tone}, max ${maxWords} words${emotionAllowsQuestions ? '' : ', NO questions'}).${compactExtra}`;
            return l;
        });
        briefText = trimmed.join('\n');
        estimatedTokens = estimateTokens(briefText);
        if (estimatedTokens > 345) {
            trimmed = trimmed.map(l => {
                if (l.startsWith('ROLE:')) return 'ROLE: Warm human coach. 1-2 short spoken sentences. No cp, move counts, or therapist questions.';
                if (l.startsWith('REVEAL_POLICY:')) return `REVEAL_POLICY: ${effectiveRevealPolicy}`;
                return l;
            });
            briefText = trimmed.join('\n');
            estimatedTokens = estimateTokens(briefText);
        }
    }

    // Compute critical anchor tokens (up to 2-3 must-preserve tokens for coaching reply checks).
    const criticalAnchors = (() => {
        const tokens = [];
        const addAnchor = tok => {
            const cleanTok = stripLeadingDots(String(tok || '')).trim();
            if (!cleanTok || tokens.length >= 3) return;
            if (!tokens.some(t => t.toLowerCase() === cleanTok.toLowerCase())) {
                tokens.push(cleanTok);
            }
        };
        let prophylaxisMove = '';
        let prophylaxisThreat = '';
        let directBestMove = '';
        let forcedMateThreat = '';
        const forbidToxicPositivity = Boolean(isHonestRealism);

        const isProphylaxisTurn = Boolean(
            !isAutomatic
            && !ignoreFakeThreat0
            && (pc0?.id === 'plain_english_prophylaxis' || proph0)
            && (!effectiveCounterfactual || (cfMatchesProph0 && !['blunder', 'mistake'].includes(effectiveCounterfactual.verdict)))
        );
        if (isProphylaxisTurn) {
            const pObj = proph0 || pc0;
            prophylaxisMove = stripLeadingDots(pObj?.candidateSan || pc0?.recommendedMove || '');
            prophylaxisThreat = stripLeadingDots(pObj?.preventedThreatSan || '');
            if (prophylaxisMove && !hidePlayerMove) addAnchor(prophylaxisMove);
            if (prophylaxisThreat) addAnchor(prophylaxisThreat);
            const diagM = String(pObj?.explanation || '').match(/\b([a-h][1-8]-[a-h][1-8])\b/i);
            if (diagM) addAnchor(diagM[1].toLowerCase());
        }

        if (!isAutomatic
            && activeForcedMate.active
            && Number.isFinite(activeForcedMate.mateIn)
            && activeForcedMate.mateIn <= 3
            && activeForcedMate.threatSan) {
            forcedMateThreat = stripLeadingDots(activeForcedMate.threatSan);
            addAnchor(forcedMateThreat);
        }

        if (!isAutomatic
            && effectiveRevealPolicy === 'direct'
            && isPlayerTurn
            && effDirectBestSan
            && !CONCEPT_DEF_ONLY_RX.test(String(question || ''))
            && !OUTPOST_TRADE_WASTED_Q_RX.test(String(question || ''))
            && !PLAIN_ENGLISH_REQ_RX.test(String(question || ''))
            && !effectiveResignNote
            && !causal?.rayChecks?.length
            && !isPiecePivot
            && !effectiveCounterfactual
            && !['tilt_spiral', 'session_tilt_rage_queue', 'composure_reset', 'cognitive_overload', 'excited_breakthrough'].includes(emotional?.state)) {
            directBestMove = stripLeadingDots(effDirectBestSan);
            addAnchor(directBestMove);
        }

        return {
            tokens,
            prophylaxisMove: hidePlayerMove ? '' : prophylaxisMove,
            prophylaxisThreat,
            directBestMove,
            forcedMateThreat,
            forbidToxicPositivity
        };
    })();

    const brief = {
        valueGate,
        activeTopic,
        boardRoster,
        boardLocks,
        boardLocksLine,
        legalTopicMovesLine,
        causalFacts,
        forbiddenClaims,
        criticalAnchors,
        playerElo: resolvedPlayerElo,
        gameArcLine,
        requiresGameArc,
        followUpDepth,
        secondTurnDepthText: promoteSecondTurnDepth ? secondTurnDepthText : '',
        stoppedMateSummary,
        playerImmediateThreatText,
        comebackContextText,
        rushedPaceNoteText,
        emotional,
        pedagogy,
        includeNudge,
        socraticNudge: effectiveSocraticNudge,
        revealPolicy: effectiveRevealPolicy,
        doNotRepeat,
        recentCoachMessages,
        currentPly,
        deixisRef,
        briefText,
        estimatedTokens,
        // Structured references for zero-LLM realization & downstream orchestration
        isAutomatic: Boolean(isAutomatic),
        isOpponentMove: Boolean(opponentMoved),
        playedByPlayer: Boolean(playedByPlayer),
        playedByOpponent: Boolean(playedByOpponent),
        isPlayerTurn: Boolean(isPlayerTurn),
        opponentExpectedReply: opponentExpectedReply || null,
        opponentTurnFollowUpSan: opponentTurnFollowUpSan || '',
        activeForcedMate,
        askedMoveProbe: askedMoveProbe || null,
        hasPriorCoachMessage,
        question: String(question || ''),
        playerColor: me,
        causal,
        steering,
        gameArc,
        recurringHabit,
        playedMove: resolvedPlayedMove,
        moveGrade: String(moveGrade || ''),
        strategic: strategicResult,
        flippedTurnTopMoves: Array.isArray(flippedTurnTopMoves) ? flippedTurnTopMoves : [],
        bestMove: resolvedBestMove,
        topMoves: resolvedTopMoves,
        bestMoves: resolvedTopMoves,
        clockContext: clockContext || null,
        previousReplies: Array.isArray(previousReplies) ? previousReplies.slice(-3) : [],
        visualAnchors: {
            fen: String(fen || ''),
            beforeFen: String(beforeFen || ''),
            playerColor: me,
            primaryMove: isPlayerTurn ? (resolvedBestMove?.uci || causal?.bestMove?.uci || '') : '',
            primarySan: isPlayerTurn ? (resolvedBestMove?.san || causal?.bestMove?.san || '') : '',
            avoidMove: effectiveCounterfactual?.askedUci || '',
            refutationMove: causal?.refutation?.firstUci
                || causal?.refutation?.firstMoveUci
                || effectiveCounterfactual?.refutationUci
                || effectiveCounterfactual?.refutation?.firstUci
                || effectiveCounterfactual?.refutation?.firstMoveUci
                || '',
            threatMove: causal?.nullMoveThreat?.firstUci
                || causal?.nullMoveThreat?.firstMoveUci
                || '',
            conceptSquares: Array.isArray(strategicResult?.primaryConcept?.squares) ? [...strategicResult.primaryConcept.squares] : [],
            conceptSans: Array.isArray(strategicResult?.primaryConcept?.sans) ? [...strategicResult.primaryConcept.sans] : [],
            prophylaxisSquares: Array.isArray(strategicResult?.prophylaxis?.squares) ? [...strategicResult.prophylaxis.squares] : []
        }
    };

    let verifiedDraft = '';
    try {
        verifiedDraft = realizeCoachingBrief(brief, { fen, beforeFen, playerColor: me, question });
    } catch {
        verifiedDraft = '';
    }
    const isPlainEnglishReq = !isAutomatic && (PLAIN_ENGLISH_REQ_RX.test(String(question || '')) || emotional.state === 'cognitive_overload');
    if (verifiedDraft && isPlainEnglishReq) {
        verifiedDraft = cleanHumanSpeech(translateSanToPlainEnglish(verifiedDraft));
    }
    brief.verifiedDraft = verifiedDraft;
    brief.allowedWhitelist = buildAllowedWhitelist(brief, {
        fen,
        beforeFen,
        question,
        verifiedDraft
    });
    brief.allowedSans = [...brief.allowedWhitelist.sans];
    return brief;
}

function buildConceptAndHabitLine(brief = null) {
    if (!brief || brief.isAutomatic || brief.isDebrief || brief.isCheckmate) return '';
    const pc = brief.strategic?.primaryConcept || null;
    const proph = brief.strategic?.prophylaxis || null;
    const fenStr = brief.visualAnchors?.fen || '';
    const board = fenStr ? safeBoardForBrief(fenStr) : null;
    const habitCtx = {
        board,
        me: brief.playerColor || 'w',
        fen: fenStr,
        eloBand: brief.pedagogy?.eloBand || '1000-1300',
        strategic: brief.strategic || null
    };
    const ignoreFakeThreatH = findIgnoreFakeThreatCastleConcept(brief.strategic, brief.bestMove || brief.causal?.bestMove || null);
    if (ignoreFakeThreatH) {
        const title = String(ignoreFakeThreatH.title || ignoreFakeThreatH.id || '').trim();
        const hab = ignoreFakeThreatH.habit ? groundHabitToBoard(ignoreFakeThreatH.habit, habitCtx) : '';
        if (title || hab) {
            return `CONCEPT_AND_HABIT: ${title}${hab ? ` | Habit: ${hab}` : ''}`;
        }
    }
    if (proph && (pc?.id === 'plain_english_prophylaxis' || !pc || pc.priority <= 90)) {
        const exp = stripEngineJargon(String(proph.explanation || '').trim());
        const hab = proph.habit ? groundHabitToBoard(proph.habit, habitCtx) : '';
        if (exp || hab) {
            return `CONCEPT_AND_HABIT: Prophylaxis — ${exp}${hab ? ` | Habit: ${hab}` : ''}`;
        }
    }
    if (pc && pc.priority >= 70) {
        const title = String(pc.title || pc.id || '').trim();
        const hab = pc.habit ? groundHabitToBoard(pc.habit, habitCtx) : '';
        if (title || hab) {
            return `CONCEPT_AND_HABIT: ${title}${hab ? ` | Habit: ${hab}` : ''}`;
        }
    }
    return '';
}

function buildCriticalAnchorsLine(brief = null) {
    const toks = Array.isArray(brief?.criticalAnchors?.tokens) ? brief.criticalAnchors.tokens.filter(Boolean) : [];
    if (!toks.length) return '';
    return `CRITICAL_ANCHORS: ${toks.join(', ')}`;
}

function injectVerifiedDraftIntoBriefText(briefText = '', verifiedDraft = '', conceptAndHabitLine = '', criticalAnchorsLine = '') {
    const bt = String(briefText || '');
    const vd = String(verifiedDraft || '').trim();
    const ch = String(conceptAndHabitLine || '').trim();
    const ca = String(criticalAnchorsLine || '').trim();
    if (!bt) return bt;
    const toInsert = [];
    if (vd && !/^VERIFIED_DRAFT:/m.test(bt)) toInsert.push(`VERIFIED_DRAFT: ${vd}`);
    if (ca && !/^CRITICAL_ANCHORS:/m.test(bt)) toInsert.push(ca);
    if (ch && !/^CONCEPT_AND_HABIT:/m.test(bt)) toInsert.push(ch);
    if (!toInsert.length) return bt;
    const lines = bt.split('\n');
    const causalIdx = lines.findIndex(l => /^CAUSAL_TRUTH:/.test(l));
    if (causalIdx === -1) {
        return `${bt}\n${toInsert.join('\n')}`;
    }
    let insertIdx = causalIdx + 1;
    while (insertIdx < lines.length && lines[insertIdx].startsWith('- ')) {
        insertIdx++;
    }
    lines.splice(insertIdx, 0, ...toInsert);
    return lines.join('\n');
}

/**
 * 4. Builds the structured [system, ...recentTurns, user] message array.
 * Zero 32-line board inventory dump; keeps total context ultra-lean (~280-480 tokens).
 */
export function buildBriefMessages(brief, {
    question = '',
    isAutomatic = false,
    previousTurns = [],
    systemOverride = ''
} = {}) {
    const auto = Boolean(isAutomatic || (!question && brief?.isAutomatic));
    const qStr = String(question || brief?.question || '').trim();
    const wantsPlainEnglish = !auto && (
        brief?.emotional?.state === 'cognitive_overload'
        || PLAIN_ENGLISH_REQ_RX.test(qStr)
    );
    const plainEnglishDirective = wantsPlainEnglish
        ? " PLAIN ENGLISH ONLY: The player asked for plain English — do NOT use raw chess notation like dxe5, Nxe5, or Qxd8; say 'their d-pawn takes your knight on e5' instead!"
        : '';
    const systemParts = [];

    if (systemOverride && String(systemOverride).trim()) {
        systemParts.push(`${String(systemOverride).trim()}${plainEnglishDirective}`);
    } else {
        const shockWarmth = brief?.emotional?.state === 'shocking_blunder'
            ? ' Open warmly ("Ouch, that one stings—take a breath..."), point to the practical fighting resource calmly, and NEVER sound cold or blunt.'
            : '';
        const lengthRule = auto
            ? 'Keep automatic live-game cues crisp and non-intrusive (1–2 short, complete sentences; never stiff or robotic).'
            : 'For direct player questions, deliver a complete, warm spoken coaching explanation (2–4 crisp, natural sentences, ~45–85 words) covering: (1) the direct honest answer and causal proof, (2) the concrete verified move/mechanism and concept tailored to STUDENT_ELO, (3) one reusable habit, and (4) an optional brief board-grounded check-in question when helpful (never in time trouble or tilt).';
        systemParts.push(
            'You are Pena, a warm, human real-time chess coach (0-2000 Elo). '
            + 'Rephrase VERIFIED_DRAFT into natural, warm, conversational spoken English matching EMOTIONAL_TONE. '
            + lengthRule + ' '
            + 'Make it sound genuinely human and encouraging while keeping EVERY chess fact, move, point count, and tactical/positional mechanism 100% faithful to VERIFIED_DRAFT and CAUSAL_TRUTH. '
            + 'NEVER compress away concrete moves, point math (e.g. 5+3=8 vs 9), multi-ply payoffs, endgame rules, or transferable habits that are present in VERIFIED_DRAFT or CONCEPT_AND_HABIT. '
            + 'STRICT FACT LOCK & STRICT GROUNDING: NEVER invent or add ANY chess move, square, pin, fork, skewer, discovered attack, trapped piece, or threat that is NOT already stated in VERIFIED_DRAFT, CAUSAL_TRUTH, or the player\'s question. '
            + 'If VERIFIED_DRAFT gives a specific sequence (e.g. Bxf7+, Ke7, Nd5# or Nf7+, Kg8, Nh6+, Kh8, Qg8+, Rxg8, Nf7#), preserve EVERY step in order. '
            + 'NEVER invent extra attacks, pins, files, or follow-up moves not stated in CAUSAL_TRUTH. '
            + 'NEVER guess which pieces are on which files—trust BOARD_ROSTER. '
            + 'ZERO-INVENTION RULE: Every move, square, piece type, and bishop square color you mention MUST come from VERIFIED_DRAFT, CAUSAL_TRUTH, CRITICAL_ANCHORS, or BOARD_LOCKS. Never mention pawns on a ZERO_PAWNS board, never mention minor pieces in a PAWNS_ONLY_ENDGAME, and never guess a bishop\'s square color. '
            + 'BOARD_LOCKS are private verification constraints — NEVER repeat internal labels like ZERO_PAWNS_ON_BOARD, PAWNS_ONLY, or phrases like "against zero pawns" in your reply. '
            + 'NEVER end with generic therapist questions like "What stands out most to you?" or "What is your next thought?". '
            + 'NEVER recite raw centipawns (cp), legal move counts, or long PGN lines. '
            + 'Stick strictly to VERIFIED_DRAFT, CRITICAL_ANCHORS, CONCEPT_AND_HABIT, CAUSAL_TRUTH, FORBIDDEN, and DO_NOT_REPEAT. '
            + 'Keep every move, square, and threat listed in CRITICAL_ANCHORS intact — warm up the phrasing naturally for the player\'s Elo without dropping a single concrete move, threat, or spatial verb (e.g., never turn "steps off" into "keeps their bishop off"). '
            + 'When CONCEPT_AND_HABIT is present, preserve BOTH the concrete board truth AND the transferable habit without inventing extra moves.'
            + (Array.isArray(previousTurns) && previousTurns.length > 0
                ? ' FOLLOW-UP PRIORITY: If the player is replying directly to your previous message (guessing a piece/square, asking why, or pushing back), directly address what they just said using BOARD_ROSTER and CAUSAL_TRUTH rather than ignoring them to repeat VERIFIED_DRAFT.'
                : '')
            + shockWarmth
            + plainEnglishDirective
        );
    }

    if (brief?.briefText) {
        const verifiedDraft = String(brief.verifiedDraft || brief.realizedFallback || '').trim();
        const conceptAndHabitLine = buildConceptAndHabitLine(brief);
        const criticalAnchorsLine = buildCriticalAnchorsLine(brief);
        systemParts.push(injectVerifiedDraftIntoBriefText(brief.briefText, verifiedDraft, conceptAndHabitLine, criticalAnchorsLine));
    }

    const messages = [{ role: 'system', content: systemParts.join('\n\n') }];

    // Include at most the last 3 messages/turns so context stays ultra-lean
    if (Array.isArray(previousTurns) && previousTurns.length > 0) {
        const normalized = [];
        for (const item of previousTurns) {
            if (!item || typeof item !== 'object') continue;
            if ((item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string') {
                const text = item.content.trim();
                if (text) normalized.push({ role: item.role, content: text.slice(0, 220) });
            } else {
                const u = String(item.userQuestion || item.player || item.user || '').trim();
                const a = String(item.coachReply || item.pena || item.assistant || '').trim();
                if (u) normalized.push({ role: 'user', content: u.slice(0, 220) });
                if (a) normalized.push({ role: 'assistant', content: a.slice(0, 220) });
            }
        }
        for (const turn of normalized.slice(-3)) {
            messages.push(turn);
        }
    }

    const userContent = auto
        ? (brief?.isOpponentMove
            ? 'React to the opponent\'s last move from the player\'s perspective in 1-2 short spoken sentences (never praise the opponent or call it the player\'s move).'
            : `React naturally to ${brief?.deixisRef || 'that move'} in 1-2 short spoken sentences.`)
        : (String(question || brief?.question || '').trim() || 'What matters most in this position?');

    messages.push({ role: 'user', content: userContent });
    return messages;
}

// --- Zero-LLM Human Realizer Helpers ---

function realizeRayCheck(causal, question = '') {
    const ray = causal?.rayChecks?.[0];
    if (!ray) return '';

    const blockMatch = String(question || '').match(/\b([a-h][1-8])\b[^.!?]{0,24}\bblock\w*\b[^.!?]{0,24}\b([a-h][1-8])\b[^.!?]{0,20}\b(?:from|to|and)\b[^.!?]{0,12}\b([a-h][1-8])\b/i);
    if (blockMatch) {
        const candidate = blockMatch[1].toLowerCase();
        const actuallyBlocks = (ray.blockers || []).some(b => b.square === candidate);
        if (actuallyBlocks) {
            return `Yes—${candidate} sits right on the ${ray.direction} between ${ray.fromSq} and ${ray.toSq}, blocking that line.`;
        }
        if (!ray.collinear) {
            return `No, ${candidate} doesn't block ${ray.fromSq} from ${ray.toSq}—${ray.fromSq} and ${ray.toSq} aren't even on the same rank, file, or diagonal.`;
        }
        if (ray.clear) {
            return `No, ${candidate} doesn't block ${ray.fromSq} from ${ray.toSq}—that ${ray.direction} is completely clear.`;
        }
        const realBlockers = ray.blockers.map(b => b.square).join(' and ');
        return `No, ${candidate} isn't in the way—the ${ray.direction} between ${ray.fromSq} and ${ray.toSq} is actually blocked by ${realBlockers}.`;
    }

    if (!ray.collinear) {
        return `${ray.fromSq} and ${ray.toSq} don't share a rank, file, or diagonal, so there's no straight ray between them.`;
    }
    if (ray.clear) {
        return `The ${ray.direction} between ${ray.fromSq} and ${ray.toSq} is completely open with nothing in between.`;
    }
    const blockerText = ray.blockers.map(b => `${b.label || b.square}`).join(' and ');
    return `The ${ray.direction} between ${ray.fromSq} and ${ray.toSq} is blocked by ${blockerText}.`;
}

function realizePieceTopic(pieceInfo, brief) {
    if (!pieceInfo) return '';
    const ack = brief.steering?.topic?.acknowledgedPrevious ? 'Sure—' : '';
    if (!pieceInfo.exists) {
        return `${ack}There isn't a piece sitting on ${pieceInfo.square} right now.`;
    }

    const label = pieceInfo.label || `your piece on ${pieceInfo.square}`;
    const capLabel = label[0].toUpperCase() + label.slice(1);
    const hideMoves = shouldHideMoves(brief.revealPolicy);
    const includeArc = Boolean(brief.gameArcLine && !brief.steering?.topic?.pivotDetected);
    const parts = [];

    if (!pieceInfo.isPlayerPiece) {
        if (includeArc) parts.push(`${ack}${brief.gameArcLine}`);
        if (pieceInfo.facts?.length) {
            parts.push(`${includeArc ? '' : ack}${stripEngineJargon(pieceInfo.facts[0])}`);
        } else if (pieceInfo.roleAssessment) {
            parts.push(`${includeArc ? '' : ack}${stripEngineJargon(pieceInfo.roleAssessment)}`);
        }
        return parts.join(' ');
    }

    if (pieceInfo.type === 'k') {
        if (includeArc) {
            parts.push(`${ack}${brief.gameArcLine}`);
        }
        if (pieceInfo.kingMateBlunders?.length) {
            const mateWarn = pieceInfo.kingMateBlunders.map(x => `${x.san} walks into immediate checkmate (${x.mateSan})`).join('; ');
            if (pieceInfo.safeMoves?.length && !hideMoves) {
                parts.push(`${includeArc ? '' : ack}${pieceInfo.safeMoves.join(' or ')} is your only safe king escape — ${mateWarn}.`);
            } else {
                parts.push(`${includeArc ? '' : ack}Watch out — ${mateWarn}.`);
            }
            return parts.join(' ');
        }
        if (pieceInfo.attackedBy?.length) {
            const atk = pieceInfo.attackedBy[0];
            parts.push(`${includeArc ? '' : ack}${capLabel} is in check from their piece on ${atk.square}.`);
            return parts.join(' ');
        }
        parts.push(`${includeArc ? '' : ack}${capLabel} is safe where it stands right now.`);
        return parts.join(' ');
    }

    const roleAlreadyExplainsPin = Boolean(
        pieceInfo.isPinned
        && pieceInfo.roleAssessment
        && /\b(?:absolutely\s+)?pinned\b/i.test(pieceInfo.roleAssessment)
    );
    if (pieceInfo.isPinned) {
        if (!roleAlreadyExplainsPin) {
            parts.push(`${ack}${capLabel} is pinned right now, so it can't move freely until you break the pin.`);
        }
    } else if (pieceInfo.attackedBy?.length) {
        const defText = pieceInfo.defendedBy?.length ? 'though it is defended' : 'and it is undefended';
        parts.push(`${ack}${capLabel} is under attack (${defText}).`);
    } else if (!pieceInfo.legalMoves?.length) {
        parts.push(`${ack}${capLabel} has no legal moves right now—it's completely hemmed in.`);
    } else if (!pieceInfo.safeMoves?.length) {
        parts.push(`${ack}${capLabel} is tied down right now with no safe squares to jump to.`);
    } else {
        const dests = pieceInfo.safeMoves.slice(0, 3).join(', ');
        parts.push(
            hideMoves
                ? `${ack}${capLabel} is safe where it stands with active squares available to improve.`
                : `${ack}${capLabel} is safe right now and can step cleanly to ${dests}.`
        );
    }

    if (pieceInfo.roleAssessment) {
        let role = stripEngineJargon(pieceInfo.roleAssessment);
        if (hideMoves) {
            role = role
                .replace(/\s*\(starting with [^)]+\)/gi, '')
                .replace(/\s*via\s+(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?(?:\s+or\s+)?)+/gi, ' toward a better square');
        }
        parts.push(`${roleAlreadyExplainsPin ? ack : ''}${role}`);
    }

    return parts.join(' ');
}

function stripRedundantSanLead(text = '', san = '') {
    let out = String(text || '').trim();
    const cleanTok = stripLeadingDots(san).replace(/[+#!?]+$/g, '');
    if (!out || !cleanTok) return out;
    const esc = escapeRx(cleanTok);
    // Strip leading "because/after (pushing|playing)? <SAN> (right away)? [,:-]?"
    out = out.replace(new RegExp(`^(?:because\\s+)?after\\s+(?:(?:pushing|playing|trying|moving)\\s+)?${esc}[+#!?]*(?:\\s+right\\s+away)?[,:\\s—–-]+`, 'i'), '');
    // Strip leading "(pushing|playing) <SAN> (right away)?" or bare "<SAN> (right away)?"
    const pushLeadRx = new RegExp(`^(?:(?:pushing|playing|trying)\\s+${esc}[+#!?]*(?:\\s+right\\s+away)?|${esc}[+#!?]*(?:\\s+right\\s+away)?)\\s+`, 'i');
    if (pushLeadRx.test(out)) {
        const rest = out.replace(pushLeadRx, '').trim();
        if (/^(?:leaves?|allows?|lets?|drops?|loses?|hangs?|walks?|weakens?|opens?|exposes?|runs?|gives?|creates?|fails?|doesn't|does\s+not|is|gets?|hands?|invites?|permits?|blocks?|traps?|costs?|misses?|gives?\s+up)\b/i.test(rest)) {
            out = `it ${rest}`;
        } else {
            out = rest;
        }
    }
    if (/^after\s+/i.test(out)) {
        out = out.replace(/^after\s+/i, 'once they play ');
    }
    return out.trim();
}

function resolvePinnedDefenderForReply(cf = null, brief = null, question = '') {
    const q = String(question || '');
    const bestPinned = brief?.bestMove?.pinnedDefenderOnTarget
        || brief?.causal?.bestMove?.pinnedDefenderOnTarget
        || null;
    if (cf?.pinnedDefenderOnTarget?.square && cf.pinnedDefenderOnTarget.targetSquare) {
        return cf.pinnedDefenderOnTarget;
    }
    const cfAskedClean = stripLeadingDots(cf?.askedSan || '').replace(/[+#!?]+$/g, '');
    const bestClean = stripLeadingDots(brief?.bestMove?.san || brief?.causal?.bestMove?.san || '').replace(/[+#!?]+$/g, '');
    const asksCaptureOrSac = /\b(?:hang|hangs|hanging|capture|take|takes|recapture|illegal|pinned|pin|sacrifice|sac)\b/i.test(q);
    if (cf?.bestAlternativePinnedDefender?.square && (asksCaptureOrSac || cf.isTacticalSacrifice)) {
        return cf.bestAlternativePinnedDefender;
    }
    if (bestPinned?.square && bestPinned.targetSquare) {
        const mentionsTarget = new RegExp(`(?<![a-z0-9])${escapeRx(bestPinned.targetSquare)}(?![a-z0-9])`, 'i').test(q);
        const mentionsPinnedSq = new RegExp(`(?<![a-z0-9])${escapeRx(bestPinned.square)}(?![a-z0-9])`, 'i').test(q);
        const sameAsBest = Boolean(cfAskedClean && bestClean && cfAskedClean === bestClean);
        if (cf?.isTacticalSacrifice || sameAsBest || mentionsTarget || mentionsPinnedSq || asksCaptureOrSac) {
            return bestPinned;
        }
    }
    return null;
}

function weavePinnedDefenderExplanation(baseText = '', pinnedDef = null, { sacSan = '', fen = '', me = 'w' } = {}) {
    const base = String(baseText || '').trim();
    if (!pinnedDef || !pinnedDef.square || !pinnedDef.kingSquare || !pinnedDef.pinnerSquare || !pinnedDef.targetSquare) {
        return base;
    }
    const sqEsc = escapeRx(pinnedDef.square);
    const alreadyExplainsPin = new RegExp(`\\b${sqEsc}\\b[^.!?]{0,45}\\bpinned\\b|\\bpinned\\b[^.!?]{0,45}\\b${sqEsc}\\b`, 'i').test(base);
    if (alreadyExplainsPin) return base;

    const defName = PIECE_WORD_BY_TYPE[pinnedDef.piece] || 'piece';
    const pinnerName = PIECE_WORD_BY_TYPE[pinnedDef.pinnerPiece] || 'piece';
    const defCapSan = pinnedDef.piece === 'p'
        ? `${pinnedDef.square[0]}x${pinnedDef.targetSquare}`
        : `${String(pinnedDef.piece || '').toUpperCase()}x${pinnedDef.targetSquare}`;
    const kingCapSan = `Kx${pinnedDef.targetSquare}`;
    const pinLead = `Their ${defName} on ${pinnedDef.square} is pinned to their king on ${pinnedDef.kingSquare} by your ${pinnerName} on ${pinnedDef.pinnerSquare}, so ${defCapSan} is illegal`;

    const kingCapRx = new RegExp(`(?:if|after)\\s+${escapeRx(kingCapSan)}[+#!?]?[,:\\s—–-]+(?:then\\s+)?([^.!?]+[.!?]?)`, 'i');
    const existingFollow = base.match(kingCapRx);
    if (existingFollow && existingFollow[1]) {
        const followBody = existingFollow[1].trim();
        const followLead = /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|O-O)/.test(followBody)
            ? followBody
            : lowercaseLead(followBody);
        return `${pinLead} — ${kingCapSan} is forced, and ${followLead}`;
    }

    // Board-verify if playing sacSan forces kingCapSan and leads to immediate checkmate
    const cleanSac = stripLeadingDots(sacSan || '');
    if (fen && cleanSac) {
        try {
            const sim = new Chess(fen);
            if (sim.turn() === me) {
                const mvSac = sim.move(cleanSac, { sloppy: true });
                if (mvSac && mvSac.to === pinnedDef.targetSquare) {
                    const oppReplies = sim.moves({ verbose: true });
                    const kRecap = oppReplies.find(m => m.piece === 'k' && m.to === pinnedDef.targetSquare);
                    if (kRecap && oppReplies.length === 1) {
                        sim.move(kRecap);
                        const myFollows = sim.moves({ verbose: true });
                        const mateFollow = myFollows.find(m => {
                            const s2 = new Chess(sim.fen());
                            s2.move(m);
                            return s2.in_checkmate();
                        });
                        if (mateFollow) {
                            return `${pinLead} — ${kRecap.san} is forced, and ${mateFollow.san} delivers checkmate!`;
                        }
                        if (base && wordCount(base) >= 5) {
                            return `${pinLead} — ${kRecap.san} is forced. ${base}`;
                        }
                        return `${pinLead} — ${kRecap.san} is forced!`;
                    }
                }
            }
        } catch {}
    }

    if (base) {
        return `${pinLead}. ${base}`;
    }
    return `${pinLead} — ${kingCapSan} is forced!`;
}

function formatAlternativeOptionClause(san = '', reason = '', purpose = '') {
    const cleanSan = stripLeadingDots(san || '');
    if (!cleanSan) return '';
    let body = String(reason || '').trim();
    if (!body && purpose) {
        body = String(purpose).replace(/^Best\s+move\s+\S+:\s*/i, '').trim();
    }
    body = body.replace(/\.$/, '').replace(/^it\s+/i, '').trim();
    if (!body) {
        return `Another strong option is ${cleanSan}, which keeps your pieces active and coordinated.`;
    }
    const startsWithVerb = /^(?:wins|trades|gains|fights|opens|develops|activates|improves|controls|attacks|defends|protects|guards|stops|blocks|pins|forks|skewers|anchors|claims|pushes|presses|seizes|creates|gives|delivers|steps|moves|shifts|slides|jumps|retreats|rescues|keeps|holds|leaves|forces|threatens|targets|prepares|supports|connects|castles|tucks|builds|cuts|breaks|challenges|centralizes|neutralizes|reclaims|captures|eliminates|simplifies|establishes|occupies|infiltrates|strikes|counters|relieves|stabilizes|secures|frees|clears|lifts|doubles|stacks|saves|takes)\b/i.test(body);
    return startsWithVerb
        ? `Another strong option is ${cleanSan}, which ${lowercaseLead(body)}.`
        : `Another strong option is ${cleanSan} — ${lowercaseLead(body)}.`;
}

function realizeCounterfactual(cf, brief, question = '', ctx = {}) {
    if (!cf) return '';
    const fen = ctx?.fen || brief?.visualAnchors?.fen || '';
    const beforeFen = ctx?.beforeFen || brief?.visualAnchors?.beforeFen || '';
    const me = ctx?.me || brief?.playerColor || 'w';
    const curBoardCf = fen ? safeBoardForBrief(fen) : null;
    const beforeBoardCf = beforeFen ? safeBoardForBrief(beforeFen) : null;
    if (curBoardCf && !isCounterfactualLegalForPlayer(cf, { curBoard: curBoardCf, beforeBoard: beforeBoardCf, me })) {
        return '';
    }
    const san = stripLeadingDots(cf.askedSan || 'that move');
    const bad = ['blunder', 'mistake', 'inaccuracy'].includes(cf.verdict);
    const refSummary = stripEngineJargon(String(cf.refutationSummary || cf.refutation?.summary || '').trim());
    const secondDepth = stripEngineJargon(String(
        cf.secondTurnDepth
        || cf.refutation?.secondTurnDepth
        || brief?.secondTurnDepthText
        || ''
    ).trim());
    const followUpDepth = Number.isFinite(brief?.followUpDepth)
        ? brief.followUpDepth
        : (Number.isFinite(brief?.steering?.followUpDepth) ? brief.steering.followUpDepth : 1);
    const altSan = cf.bestAlternativeSan
        ? stripLeadingDots(cf.bestAlternativeSan)
        : (brief?.bestMove?.san ? stripLeadingDots(brief.bestMove.san) : (brief?.causal?.bestMove?.san ? stripLeadingDots(brief.causal.bestMove.san) : ''));
    const isOppHypotheticalRecapture = Boolean(cf.inferredRecapture || cf.scope === 'hypothetical_recapture');
    const canNameAlt = !shouldHideMoves(brief.revealPolicy) && !isOppHypotheticalRecapture && Boolean(altSan) && altSan.replace(/[+#!?]+$/g, '') !== san.replace(/[+#!?]+$/g, '');
    const isYesNoCheck = /^\s*(?:was|is|would)\b/i.test(String(question || ''));
    const primaryConcept = ctx?.primaryConcept || brief?.strategic?.primaryConcept || null;
    const habitCtx = ctx?.habitCtx || {
        board: curBoardCf,
        me,
        fen,
        eloBand: brief?.pedagogy?.eloBand || '1000-1300',
        strategic: brief?.strategic || null,
        recommendedSan: altSan || ''
    };
    const isMateDefCf = isMateDefenseContext({
        board: curBoardCf,
        me,
        activeForcedMate: brief?.activeForcedMate,
        causal: brief?.causal,
        cf,
        bestMove: brief?.bestMove || brief?.causal?.bestMove || null
    });

    const resolveAltClause = (preferBetterWord = 'much stronger') => {
        if (!canNameAlt) return '';
        const rawAltReason = cf.bestAlternativeReason
            || (brief.causal?.bestMove?.san && stripLeadingDots(brief.causal.bestMove.san).replace(/[+#!?]+$/g, '') === altSan.replace(/[+#!?]+$/g, '') ? brief.causal.bestMove.reason : '');
        let cleanAltReason = rawAltReason ? stripEngineJargon(String(rawAltReason).trim()).replace(/\.$/, '') : '';
        if (cleanAltReason && isBarePvDump(cleanAltReason)) cleanAltReason = '';
        if (!cleanAltReason && fen) {
            const altUci = (brief.causal?.bestMove?.san && stripLeadingDots(brief.causal.bestMove.san).replace(/[+#!?]+$/g, '') === altSan.replace(/[+#!?]+$/g, '') && brief.causal.bestMove.uci)
                || (brief.bestMove?.san && stripLeadingDots(brief.bestMove.san).replace(/[+#!?]+$/g, '') === altSan.replace(/[+#!?]+$/g, '') && brief.bestMove.uci)
                || '';
            const purposeAlt = describeBestMovePurpose(fen, me, { san: altSan, uci: altUci }, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand });
            if (purposeAlt) {
                cleanAltReason = purposeAlt.replace(/^Best move\s+\S+:\s*/i, '').replace(/\.$/, '');
            }
        }
        return cleanAltReason
            ? `${altSan} is ${preferBetterWord} — it ${lowercaseLead(cleanAltReason)}.`
            : `${altSan} holds things together much better.`;
    };

    // Slower-mate handling: NEVER tell the player a forced-mate move "doesn't work"!
    if (cf.verdict === 'slower_mate' || cf.isSlowerMate || (Number.isFinite(cf.askedMateIn) && cf.askedMateIn > 0 && canNameAlt)) {
        const bestMateIn = Number.isFinite(cf.bestMateIn) ? cf.bestMateIn
            : (Number.isFinite(brief?.bestMove?.mate) ? brief.bestMove.mate
                : (Number.isFinite(brief?.causal?.bestMove?.mate) ? brief.causal.bestMove.mate : null));
        const askedMateIn = Number.isFinite(cf.askedMateIn) ? cf.askedMateIn : null;
        const isStrictlyFaster = Boolean(
            cf.isFasterMateAlternative === true
            || (bestMateIn !== null && bestMateIn > 0 && askedMateIn !== null && askedMateIn > 0 && bestMateIn < askedMateIn)
        );
        let out = canNameAlt
            ? (isStrictlyFaster
                ? `${san} still wins by force, though ${altSan} finishes much faster!`
                : `${san} also forces checkmate, though ${altSan} is a cleaner, simpler way to close the net!`)
            : (isStrictlyFaster
                ? `${san} also forces checkmate, though there is an even faster checkmate available!`
                : `${san} also forces checkmate cleanly!`);
        if (primaryConcept && primaryConcept.id !== 'plain_english_prophylaxis') {
            const pcDetail = primaryConcept.habit
                ? groundHabitToBoard(primaryConcept.habit, habitCtx)
                : '';
            if (pcDetail && !isNearDuplicateSentence(pcDetail, out) && wordCount(`${out} ${pcDetail}`) <= 48) {
                out = `${out} ${pcDetail}`;
            }
        }
        return cleanHumanSpeech(out);
    }

    // Opponent hypothetical recapture blocked by a verified relative pin (e.g. ec_03 T2: "why can their pawn not just take my knight back?" -> exd4 lets Rxe2 win Qe2!)
    // Lead cleanly with the verified pin fact WITHOUT mixing in unrelated opponent alternative lines like Qd3!
    if (isOppHypotheticalRecapture && refSummary && (/\bpinned\s+to\b/i.test(refSummary) || /pin/i.test(String(cf.refutation?.motif || '')))) {
        const cleanSanTok = san.replace(/[+#!?]+$/g, '');
        const hasSan = cleanSanTok && new RegExp(`(?<![A-Za-z0-9])${escapeRx(cleanSanTok)}(?![A-Za-z0-9])`).test(refSummary);
        if (hasSan) {
            return cleanHumanSpeech(refSummary);
        }
        return cleanHumanSpeech(
            refSummary.replace(/\s*—\s*(?:taking|capturing)\s+on\s+([a-h][1-8])\s+/i, ` — if they take back with ${san}, it `)
        );
    }

    // Follow-up depth >= 2 with concrete refutation or deeper line -> lead directly with secondTurnDepth || refutationSummary!
    if (followUpDepth >= 2 && (secondDepth || refSummary) && !cf.isTacticalSacrifice && !['winning_tactic', 'strong'].includes(cf.verdict)) {
        const leadLine = secondDepth || refSummary;
        const cleanSanToken = san.replace(/[+#!?]+$/g, '');
        if (bad) {
            const destSq = cleanSanToken.match(/([a-h][1-8])$/i)?.[1] || '';
            let trimmedLead = stripRedundantSanLead(leadLine, san)
                .replace(new RegExp(`^(?:because\\s+)?${escapeRx(cleanSanToken)}[+#!?]*\\s+(?:is\\s+(?:a\\s+)?(?:blunder|mistake|inaccurate|bad)\\s*[:—–-]?\\s*)`, 'i'), '')
                .replace(/^because\s+/i, '');
            if (destSq && new RegExp(`^(?:taking|capturing)\\s+on\\s+${escapeRx(destSq)}\\s+with\\s+(?:the|your)\\s+\\w+\\s+`, 'i').test(trimmedLead)) {
                trimmedLead = `it ${trimmedLead.replace(new RegExp(`^(?:taking|capturing)\\s+on\\s+${escapeRx(destSq)}\\s+with\\s+(?:the|your)\\s+\\w+\\s+`, 'i'), '')}`;
            } else if (/^after\s+/i.test(trimmedLead)) {
                trimmedLead = trimmedLead.replace(/^after\s+/i, 'once they play ');
            }
            return cleanHumanSpeech(`Avoid ${san} — after ${san}, ${lowercaseLead(trimmedLead)}`);
        }
        const alreadyNamesSan = cleanSanToken && new RegExp(`(?<![A-Za-z0-9])${escapeRx(cleanSanToken)}(?![A-Za-z0-9])`).test(leadLine);
        const out = alreadyNamesSan
            ? leadLine
            : `After ${san}, ${lowercaseLead(stripRedundantSanLead(leadLine, san))}`;
        return cleanHumanSpeech(out);
    }

    if (bad) {
        const verdictWord = cf.verdict === 'blunder' ? 'a blunder'
            : cf.verdict === 'mistake' ? 'a mistake' : 'inaccurate';
        const rawCoreRef = refSummary || secondDepth;
        const coreRef = rawCoreRef ? stripRedundantSanLead(rawCoreRef, san) : '';
        const lead = cf.inheritedFromPriorTurn
            ? `Avoid ${san} — after ${san}, `
            : isYesNoCheck
                ? `No, ${san} is ${verdictWord}—after ${san}, `
                : (cf.verdict === 'blunder' ? `${san} doesn't work here—after ${san}, ` : `${san} runs into trouble—after ${san}, `);
        const body = coreRef
            ? `${lead}${lowercaseLead(coreRef)}`
            : `${lead}it drops the position cleanly.`;
        const arcNote = (cf.scope === 'before' && brief.gameArcLine && !brief.steering?.topic?.pivotDetected)
            ? ` ${brief.gameArcLine}`
            : '';
        if (canNameAlt) {
            const altSentence = resolveAltClause('much stronger');
            return `${body} ${altSentence}${arcNote}`;
        }
        return `${body}${arcNote}`;
    }

    if (cf.isHypotheticalContinuation || cf.isTacticalSacrifice || cf.pseudoPin || cf.fork) {
        let sacOut = cf.comparisonSummary || `${san} works cleanly here.`;
        const pinnedDef = resolvePinnedDefenderForReply(cf, brief, question);
        if (pinnedDef) {
            sacOut = weavePinnedDefenderExplanation(sacOut, pinnedDef, { sacSan: san, fen, me });
        }
        return cleanHumanSpeech(sacOut);
    }

    if (cf.verdict === 'winning_tactic' || cf.verdict === 'strong') {
        const cleanSanStrong = san.replace(/[+#!?]+$/g, '');
        const sanMentionRx = cleanSanStrong ? new RegExp(`(?<![A-Za-z0-9])${escapeRx(cleanSanStrong)}[+#!?]?(?![A-Za-z0-9])`) : null;
        const conflictingMoveLeadRx = /^(?:play(?:ing)?|push(?:ing)?|try(?:ing)?|consider|better(?:\s+alternative)?|best(?:\s+move)?|avoid|skip|don't|instead)\b|\b(?:instead|better\s+alternative|much\s+stronger|don't\s+play|avoid|skip)\b|\b(?:play|push|pushing)\s+(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])\s+first\b/i;
        const compatibleExtraFact = (brief.causalFacts || []).find(f => {
            if (!f || f === cf.comparisonSummary || /^Refutation:/i.test(f) || /^Best continuation/i.test(f) || RAW_INTERNAL_FACT_RX.test(String(f).trim())) return false;
            if (conflictingMoveLeadRx.test(f)) return false;
            // Never splice a fact recommending a DIFFERENT move onto "${san} works well here—"
            const factSans = extractNormalizedReplySans(f);
            if (factSans.size > 0 && (!cleanSanStrong || !factSans.has(cleanSanStrong))) return false;
            return true;
        });
        if (compatibleExtraFact) {
            if (sanMentionRx && sanMentionRx.test(compatibleExtraFact)) {
                return cleanHumanSpeech(compatibleExtraFact);
            }
            return `${san} works well here—${lowercaseLead(compatibleExtraFact)}`;
        }
        const purposeStrong = fen
            ? describeBestMovePurpose(fen, me, { san, uci: cf.askedUci || '' }, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand })
            : '';
        if (purposeStrong) {
            const cleanPurpose = purposeStrong.replace(/^Best move\s+\S+:\s*/i, '').replace(/\.$/, '');
            if (cleanPurpose) {
                return `${san} works well here—it ${lowercaseLead(cleanPurpose)}.`;
            }
        }
        const replyNote = cf.refutation?.firstMoveSan
            ? ` Even after ${stripLeadingDots(cf.refutation.firstMoveSan)}, your position stays strong.`
            : '';
        return `${san} actually works well here.${replyNote}`;
    }

    // Lead with a clear direct verdict ("Yes, Bb5 is playable here" / "Not ideal, Bb5 is a bit inaccurate here")
    // before giving the opponent's reply, so candidate-move questions and "Would that move be good or not?" get direct human answers.
    if (refSummary || secondDepth) {
        const rawDetail = (followUpDepth >= 2 && secondDepth) ? secondDepth : (refSummary || secondDepth);
        const detail = stripRedundantSanLead(rawDetail, san);
        const isInaccurate = cf.verdict === 'inaccuracy' || (Number.isFinite(cf.deltaCp) && cf.deltaCp <= -45);
        const verdictLead = isInaccurate
            ? `Not ideal: ${san} is a bit inaccurate here.`
            : `Yes, ${san} is playable here.`;
        let out = `${verdictLead} After ${san}, ${lowercaseLead(detail)}`.replace(/[.!?]*$/, '.');
        if (canNameAlt) {
            const altSentence = resolveAltClause('even stronger');
            if (altSentence) out = `${out} ${altSentence}`;
            const isDirectEvalAsk = /\b(?:good\s+or\s+(?:not|bad)|would\s+(?:that|it)|is\s+(?:that|it)\s+(?:good|bad|ok|playable|safe|sound)|what\s+about)\b/i.test(question);
            if (!isDirectEvalAsk) {
                const candHab = isMateDefCf
                    ? eloCalibratedHabit(brief.pedagogy?.eloBand, 'mate_defense', { ...habitCtx, existingText: out })
                    : ((primaryConcept && primaryConcept.priority >= 70 && primaryConcept.id !== 'plain_english_prophylaxis' && primaryConcept.id !== 'passive_piece_improvement' && primaryConcept.habit)
                        ? groundHabitToBoard(primaryConcept.habit, habitCtx)
                        : eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', { ...habitCtx, existingText: out }));
                if (candHab && !isNearDuplicateSentence(candHab, out) && wordCount(`${out} ${candHab}`) <= 68) {
                    out = `${out} ${candHab}`;
                }
            }
        }
        return cleanHumanSpeech(out);
    }

    const comp = stripEngineJargon(String(cf.comparisonSummary || '').trim());
    if (comp && !/^Best continuation for /i.test(comp)) {
        let out = comp;
        if (canNameAlt && wordCount(out) <= 18 && !new RegExp(`(?<![A-Za-z0-9])${escapeRx(altSan.replace(/[+#!?]+$/g, ''))}(?![A-Za-z0-9])`).test(out)) {
            const altSentence = resolveAltClause('even stronger');
            if (altSentence) out = `${out.replace(/[.!?]*$/, '.')} ${altSentence}`;
        }
        return cleanHumanSpeech(out);
    }
    if (canNameAlt) {
        const altSentence = resolveAltClause('even stronger');
        return cleanHumanSpeech(`${san} is playable here, though ${lowercaseLead(altSentence)}`);
    }
    return cleanHumanSpeech(`${san} is playable here.`);
}

function pickFreshAutoPhrase(pool, brief, fen = '', poolName = '') {
    const key = poolName || (
        pool === QUIET_WATCH_AUTO_ALERTS ? 'quietWatch'
        : pool === STEADY_PLAYER_AUTO_ALERTS ? 'steadyPlayer'
        : pool === OPP_BLUNDER_HIDDEN_ALERTS ? 'oppBlunderHidden'
        : pool === OPP_BLUNDER_LEAD_INS ? 'oppBlunderLeadIns'
        : pool === THREAT_LEAD_INS ? 'threatLeadIns'
        : pool === BLUNDER_OPENERS ? 'blunderOpeners'
        : pool === SHOCKING_BLUNDER_OPENERS ? 'shockingBlunderOpeners'
        : pool === CLUTCH_COMEBACK_OPENERS ? 'clutchComebackOpeners'
        : 'autoPool'
    );
    return pickAutoAlert(key, pool, brief, fen);
}

function realizeOpponentAutoMove(brief, fen, me) {
    const causal = brief.causal || {};
    const hideMoves = shouldHideMoves(brief.revealPolicy);
    const threat = causal.nullMoveThreat || null;
    const oppSideWord = me === 'w' ? 'Black' : 'White';
    const preferOppBlunder = brief.valueGate?.category === 'opponent_blunder' && !(threat?.mateIn && threat.mateIn > 0);
    if (!preferOppBlunder && (threat?.isRealThreat || (threat?.mateIn && threat.mateIn > 0))) {
        const threatLead = pickFreshAutoPhrase(THREAT_LEAD_INS, brief, fen, 'threatLeadIns');
        const threatFirstSan = stripLeadingDots(threat?.firstMove || threat?.firstMoveSan || '');
        if (threat?.mateIn === 1 && threatFirstSan) {
            return `${threatLead} ${oppSideWord} threatens checkmate in one with ${threatFirstSan} if you don't stop it.`;
        }
        if (threat?.mateIn && threat.mateIn > 2 && threatFirstSan) {
            return `${threatLead} ${oppSideWord} threatens ${threatFirstSan}, leading to a forced mate if you don't defend.`;
        }
        if (threat?.summary) {
            let cleaned = stripEngineJargon(String(threat.summary).trim())
                .replace(/^if\s+you\s+ignore\s+(?:it|the\s+threat)[,:]?\s*/i, '');
            const delivMatch = cleaned.match(/^(White|Black)\s+delivers\s+immediate\s+(?:back-rank\s+)?checkmate\s*\(([^)]+)\)/i);
            if (delivMatch) {
                return `${threatLead} ${delivMatch[1]} threatens checkmate in one with ${stripLeadingDots(delivMatch[2])} if you don't stop it.`;
            }
            if (/^(?:white|black)\s+threatens\b/i.test(cleaned)) {
                return `${threatLead} ${cleaned}`;
            }
            if (/^(?:white|black)\s+(?:plays|replies)\s+/i.test(cleaned)) {
                const body = cleaned.replace(/^(?:white|black)\s+(?:plays|replies)\s+/i, '');
                return `${threatLead} their last move threatens ${body}`;
            }
            return `${threatLead} their last move threatens ${lowercaseLead(cleaned)}`;
        }
        return `${threatLead} their last move threatens immediate checkmate. Cover the mating square right away.`;
    }

    const isOpponentBlunder = String(causal.verdict || '').toLowerCase() === 'opponent_blunder'
        || (Number.isFinite(causal.deltaCp) && causal.deltaCp >= 200);
    if (isOpponentBlunder) {
        if (hideMoves) {
            return pickFreshAutoPhrase(OPP_BLUNDER_HIDDEN_ALERTS, brief, fen, 'oppBlunderHidden');
        }
        const bestSan = causal.bestMove?.san ? stripLeadingDots(causal.bestMove.san) : '';
        const bestReason = causal.bestMove?.reason ? stripEngineJargon(String(causal.bestMove.reason).trim()).replace(/\.$/, '') : '';
        const slipLead = pickFreshAutoPhrase(OPP_BLUNDER_LEAD_INS, brief, fen, 'oppBlunderLeadIns');
        if (bestSan && bestReason) {
            return `${slipLead} ${bestSan} punishes it right away (${lowercaseLead(bestReason)}).`;
        }
        if (bestSan) {
            return `${slipLead} Look closely at ${bestSan} to punish what they left loose.`;
        }
        return pickFreshAutoPhrase(OPP_BLUNDER_HIDDEN_ALERTS, brief, fen, 'oppBlunderHidden');
    }

    return pickFreshAutoPhrase(QUIET_WATCH_AUTO_ALERTS, brief, fen, 'quietWatch');
}

function realizeBlunderOrTrap(brief) {
    const causal = brief.causal || {};
    const refSummary = causal.refutation?.summary || '';
    const refMotif = causal.refutation?.motif || '';
    const deixis = brief.deixisRef || 'that move';
    const hideMoves = shouldHideMoves(brief.revealPolicy);
    const playedSan = brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san) : '';
    const bestSan = causal.bestMove?.san ? stripLeadingDots(causal.bestMove.san) : '';

    if (brief.isAutomatic) {
        const opener = pickFreshAutoPhrase(BLUNDER_OPENERS, brief, brief.fen || '', 'blunderOpeners');
        if (refSummary) {
            let text = `${opener} ${deixis} runs into trouble: ${lowercaseLead(refSummary)}`;
            if (brief.gameArcLine && !brief.gameArcLine.includes(deixis)) {
                text += ` ${brief.gameArcLine}`;
            }
            return text;
        }
        const motifHint = refMotif === 'BACK_RANK' || refMotif === 'BACK_RANK_MATE'
            ? 'leaves your back rank exposed'
            : 'drops material or gives them a forcing reply';
        return `${opener} ${deixis} ${motifHint}.`;
    }

    // Direct user question ("Was Ba8 good?", "Why was that a blunder?")
    const subject = playedSan ? `${playedSan}` : 'That move';
    const label = causal.verdict === 'blunder' ? 'a blunder'
        : causal.verdict === 'mistake' ? 'a mistake' : 'inaccurate';
    const refFirstNorm = causal.refutation?.firstMove
        ? stripLeadingDots(causal.refutation.firstMove).replace(/[+#!?]+$/g, '')
        : '';
    const bestNorm = bestSan ? bestSan.replace(/[+#!?]+$/g, '') : '';
    const bestMatchesRef = Boolean(refFirstNorm && bestNorm && refFirstNorm === bestNorm);
    const parts = [];
    if (refSummary) {
        parts.push(`No, ${subject} is ${label}, ${lowercaseLead(refSummary)}`);
    } else {
        parts.push(`No, ${subject} is ${label} and hands the opponent a clear edge.`);
    }
    if (!hideMoves && bestSan && bestSan !== playedSan && !bestMatchesRef) {
        parts.push(`${bestSan} was much stronger here.`);
    } else if (brief.gameArcLine) {
        parts.push(brief.gameArcLine);
    }
    return parts.join(' ');
}

function realizeShockingBlunder(brief) {
    const opener = pickFreshAutoPhrase(SHOCKING_BLUNDER_OPENERS, brief, brief.fen || '', 'shockingBlunderOpeners');
    const bestSan = brief.causal?.bestMove?.san ? stripLeadingDots(brief.causal.bestMove.san) : '';
    const hideMoves = shouldHideMoves(brief.revealPolicy);

    if (!hideMoves && bestSan && !brief.isAutomatic) {
        return `${opener} Focus on stabilizing with ${bestSan} right now.`;
    }
    if (brief.causal?.refutation?.losesPiece?.label) {
        const lost = brief.causal.refutation.losesPiece.label;
        return `${opener} Dropping ${lost} hurts, so keep your king safe and make them prove it from here.`;
    }
    return `${opener} Just focus on your safest, most active move next.`;
}

function realizeTiltSpiral(brief) {
    // Ultra-short calm reset, <= 18 words, ZERO criticism or past-error mentions
    const target = brief.causal?.nullMoveThreat?.losesPiece?.label
        || brief.causal?.topicPieceAnalysis?.label;
    const rushedNote = brief.rushedPaceNoteText || extractRushedPaceNote(brief.emotional);
    if (rushedNote) {
        return capWords(
            target
                ? `Slow down for one move. Take a breath from the rush and just check ${target}.`
                : 'Slow down for one move. Take a breath from the rush and check what they hit.',
            18
        );
    }
    if (target) {
        return capWords(`Slow down for one move, just check ${target} before you click.`, 16);
    }
    return 'Slow down for one move, just check what their last move hits right now.';
}

function realizeCognitiveOverload(brief) {
    const cf = brief.causal?.counterfactual;
    const priorCf = brief.steering?.priorCounterfactualRefutation || null;
    const cfRef = stripEngineJargon(String(
        cf?.refutationSummary
        || cf?.refutation?.summary
        || priorCf?.refutationSummary
        || ''
    ).trim());
    if (cfRef) {
        const plainRef = translateSanToPlainEnglish(cfRef);
        const refSan = cf?.askedSan || priorCf?.askedSan || '';
        const condLead = refSan && /x/.test(refSan) ? 'if you capture there' : 'if you play that move';
        return translateSanToPlainEnglish(`Let's keep it simple: ${condLead}, ${lowercaseLead(plainRef)}`);
    }
    const anchor = brief.causal?.topicPieceAnalysis?.exists
        ? brief.causal.topicPieceAnalysis.label
        : brief.causal?.nullMoveThreat?.losesPiece?.label
            || brief.causal?.refutation?.losesPiece?.label
            || 'what their last move attacks';
    return translateSanToPlainEnglish(`Let's keep it simple: ignore the rest and just check ${anchor} first.`);
}

function realizeClutchComeback(brief) {
    const ref = brief.isAutomatic ? (brief.deixisRef || 'that move') : 'that move';
    const refLabel = ref === 'castling' ? 'castling' : ref;
    const lead = pickFreshAutoPhrase(CLUTCH_COMEBACK_OPENERS, brief, brief.fen || '', 'clutchComebackOpeners');
    if (brief.causal?.stoppedMateThreat) {
        const smt = brief.causal.stoppedMateThreat;
        if (typeof smt === 'string' && smt.trim()) {
            return `${lead}, ${lowercaseLead(smt.trim())}`;
        }
        if (smt.summary && String(smt.summary).trim()) {
            return `${lead}, ${lowercaseLead(String(smt.summary).trim())}`;
        }
        const threatSan = smt.san ? stripLeadingDots(smt.san) : 'checkmate';
        return `${lead}. ${refLabel[0].toUpperCase() + refLabel.slice(1)} directly stops their ${threatSan} mate threat and keeps you right in the game.`;
    }
    const comebackText = brief.comebackContextText || extractComebackContext(brief.emotional);
    if (comebackText) {
        return brief.isAutomatic
            ? `${lead}, ${refLabel} really changes the picture. ${comebackText}`
            : `${lead}, ${lowercaseLead(comebackText)}`;
    }
    const capRef = ref[0].toUpperCase() + ref.slice(1);
    return `${lead}, ${refLabel} keeps you right in the game. ${capRef === 'Castling' ? 'Your king is safe now.' : 'Stay calm and keep the pressure on.'}`;
}

function realizeTimeTrouble(brief, fen, me) {
    const ttBoard = safeBoardForBrief(fen);
    const isMyTurn = !ttBoard || ttBoard.turn() === me;
    let bestSan = '';
    if (isMyTurn) {
        const pool = [
            brief.bestMove,
            brief.causal?.bestMove,
            ...(Array.isArray(brief.topMoves) ? brief.topMoves : []),
            ...(Array.isArray(brief.bestMoves) ? brief.bestMoves : [])
        ].filter(c => c && c.san);
        const legalMe = ttBoard ? getCachedVerboseMovesForBoard(ttBoard) : null;
        for (const cand of pool) {
            const norm = stripLeadingDots(cand.san).replace(/[+#!?]+$/g, '');
            if (!legalMe || legalMe.some(m => m.san.replace(/[+#!?]+$/g, '') === norm && m.color === me)) {
                bestSan = stripLeadingDots(cand.san);
                break;
            }
        }
    }
    if (bestSan) {
        return capWords(`Play ${bestSan} — safe, fast, keeps you in control.`, 14).replace(/\?/g, '.');
    }
    const threatTarget = brief.causal?.nullMoveThreat?.losesPiece?.label;
    if (threatTarget) {
        return capWords(`Keep it simple on the clock—guard ${threatTarget} first and play solidly.`, 16).replace(/\?/g, '.');
    }
    const purpose = brief.causal?.bestMove ? describeBestMovePurpose(fen, me, brief.causal.bestMove, { hidePlayerMove: true }) : '';
    if (purpose) {
        return capWords(purpose.replace(/^Key idea:\s*/i, 'Quick focus: '), 16).replace(/\?/g, '.');
    }
    return 'Keep it simple—guard your loose pieces, stay safe, and keep pieces active.';
}

function realizeExcitedBreakthrough(brief) {
    const playedSan = !brief.playedByOpponent && brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san) : '';
    if (playedSan && /Nxc7\+|c7/.test(playedSan)) {
        return `Yes! ${playedSan} is a clean royal fork hitting their king and rook at once—enjoy winning the exchange.`;
    }
    if (playedSan) {
        return `Yes! ${playedSan} is a sharp tactical strike that puts you right in control—stay calm and convert cleanly.`;
    }
    return 'Great spot—that tactic puts you right in the driver\'s seat. Stay calm and convert cleanly.';
}

function realizeWantsClarity(brief, fen, me) {
    const refSummary = !brief.playedByOpponent ? (brief.causal?.refutation?.summary || '') : '';
    const playedSan = !brief.playedByOpponent && brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san) : '';
    if (refSummary) {
        return `${playedSan ? `${playedSan} hurts because ` : ''}${lowercaseLead(refSummary)}`;
    }
    if (playedSan === 'f3' && me === 'w') {
        return 'Pushing f3 takes away the natural f3 square from your g1 knight and weakens the e1-h4 diagonal toward your king.';
    }
    if (brief.gameArcLine) {
        return brief.gameArcLine;
    }
    if (brief.causalFacts?.length) {
        return brief.causalFacts[0];
    }
    return 'Concretely, that move slows down your piece development and leaves targets around your king.';
}

function conceptualPhraseForMoveSan(rawSan = '') {
    const san = String(rawSan || '').trim();
    if (!san) return 'that quiet idea';
    const cleanSan = san.replace(/[+#!?]+$/g, '');
    if (/^O-O(?:-O)?$/i.test(cleanSan)) return 'getting your king castled';
    if (/[+#]/.test(san)) return 'a forcing check';
    if (/x/.test(cleanSan)) return 'a timely capture';
    const first = cleanSan[0];
    if (first === 'R') return 'activating your rook';
    if (first === 'B') return 'repositioning your bishop';
    if (first === 'N') return 'rerouting your knight';
    if (first === 'Q') return 'bringing your queen into play';
    if (first === 'K') return 'stepping your king safely';
    return 'a careful pawn advance';
}

function enforceHintRestraint(text, brief, { fen = '', playerColor = '' } = {}) {
    // NEVER redact verified concrete moves in 'direct' or 'clarify' mode!
    if (brief.revealPolicy === 'direct' || brief.revealPolicy === 'clarify' || !shouldHideMoves(brief.revealPolicy)) return text;
    if (brief.emotional?.state === 'time_trouble') {
        const b = safeBoardForBrief(fen);
        if (!b || !playerColor || b.turn() === playerColor) return text;
    }

    let out = String(text || '');
    const bestSan = brief.isPlayerTurn === false
        ? ''
        : (brief.bestMove?.san
            ? stripLeadingDots(brief.bestMove.san)
            : (brief.causal?.bestMove?.san ? stripLeadingDots(brief.causal.bestMove.san) : ''));
    const refSanClean = brief.causal?.refutation?.firstMove ? stripLeadingDots(brief.causal.refutation.firstMove).replace(/[+#!?]+$/g, '') : '';
    const playedSanClean = brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san).replace(/[+#!?]+$/g, '') : '';
    if (bestSan) {
        const cleanBest = bestSan.replace(/[+#!?]+$/g, '');
        const isOppPunishment = brief.causal?.playedBy === 'opponent' && cleanBest === refSanClean;
        if (cleanBest && cleanBest !== playedSanClean && (cleanBest !== refSanClean || isOppPunishment)) {
            const esc = escapeRx(cleanBest);
            const tok = `(?<![A-Za-z0-9])${esc}[+#]?(?![A-Za-z0-9])`;
            const bestRx = new RegExp(tok, 'g');
            const isBareSqPawnMove = /^[a-h][2-7]$/.test(cleanBest);
            const sqPhrase = ['d4', 'd5', 'e4', 'e5', 'c4', 'c5', 'f4', 'f5'].includes(cleanBest)
                ? 'that key central square'
                : 'that key square';
            const conceptPhrase = conceptualPhraseForMoveSan(bestSan);
            if (bestRx.test(out)) {
                // If an arrow forcing sequence contains bestSan (e.g. "Nf6+ → Bh6 → Qg7#"), NEVER splice redaction text into the chain!
                const arrowSeqRx = new RegExp(
                    `(?:(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])[+#!?]*\\s*(?:→|->)\\s*)*${tok}(?:\\s*(?:→|->)\\s*(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])[+#!?]*)+`
                    + `|(?:(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])[+#!?]*\\s*(?:→|->)\\s*)+${tok}(?:\\s*(?:→|->)\\s*(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])[+#!?]*)*`,
                    'g'
                );
                if (arrowSeqRx.test(out)) {
                    const pcHintLine = stripEngineJargon(String(
                        brief.strategic?.primaryConcept?.hintLine
                        || brief.strategic?.prophylaxis?.hintLine
                        || ''
                    ).trim());
                    if (pcHintLine && !new RegExp(tok).test(pcHintLine)) {
                        out = pcHintLine;
                    } else {
                        out = out.replace(arrowSeqRx, match => (/#/.test(match)
                            ? 'a forcing mating sequence against their king'
                            : 'a forcing tactical sequence'));
                    }
                }
            }
            if (new RegExp(tok).test(out)) {
                // Clean grammatical phrase & clause-level redaction — NEVER emit "a well-timed move" or "a timely pawn push"!
                out = out
                    // 0. Square-noun contexts first (e.g. "claims the d5 square" -> "claims that key central square", "the d5 outpost" -> "that key outpost")
                    .replace(new RegExp(`\\b(?:the\\s+)?(?:quiet\\s+)?(?:waiting\\s+)?king\\s+step\\s+${tok}`, 'gi'), 'a quiet waiting king step')
                    .replace(new RegExp(`\\b(?:the|a|an|this|that)\\s+${tok}\\s+(square|outpost)\\b`, 'gi'), (_, noun) => (noun.toLowerCase() === 'outpost' ? 'that key outpost' : sqPhrase))
                    .replace(new RegExp(`\\b${tok}\\s+(square|outpost)\\b`, 'gi'), (_, noun) => (noun.toLowerCase() === 'outpost' ? 'that key outpost' : sqPhrase))
                    .replace(new RegExp(`\\b(?:the|a|an)\\s+${tok}\\s+(pawn\\s+break|break|push|advance|lever)\\b`, 'gi'), 'a well-prepared $1')
                    // 1. Parenthetical SAN e.g. "(b4)" or "(Rd1)"
                    .replace(new RegExp(`\\s*\\(\\s*${tok}\\s*\\)`, 'g'), '')
                    // 2. "with <SAN>" / "via <SAN>" / "like <SAN>"
                    .replace(new RegExp(`\\s+\\b(?:with|via|like)\\s+${tok}(?=\\s|[.,!?;:—–-]|$)`, 'gi'), '')
                    // 3. "Play <SAN> instead." / "Go with <SAN> instead."
                    .replace(new RegExp(`\\b(?:Play|Try|Go\\s+with|Start\\s+with)\\s+${tok}\\s+instead[.!]?`, 'gi'), 'Look for a cleaner alternative instead.')
                    // 4. "Play <SAN> to ..." / "Push <SAN> to ..."
                    .replace(new RegExp(`\\b(?:Play|Try|Push)\\s+${tok}\\s+to\\s+`, 'gi'), isBareSqPawnMove ? 'Look for a pawn advance to ' : 'Look for a move to ')
                    // 5. Standalone "Play <SAN>!" or "Push <SAN>" before another word
                    .replace(new RegExp(`\\b(?:Play|Push)\\s+${tok}[!.]\\s+(?=[A-Z])`, 'g'), '')
                    .replace(new RegExp(`\\bpush(?:ing)?\\s+${tok}(?=\\s|[.,!?;:—–-]|$)`, 'gi'), 'advancing a pawn')
                    // 6. "the pawn break <SAN>" / "the zwischenzug <SAN>"
                    .replace(new RegExp(`\\bthe\\s+(pawn\\s+break|zwischenzug)\\s+${tok}`, 'gi'), 'a well-prepared $1')
                    // 7. "playing <SAN>"
                    .replace(new RegExp(`\\bplaying\\s+${tok}`, 'gi'), conceptPhrase)
                    // 8. "<SAN> <verb>..." -> clean piece-based conceptual phrase (NEVER "a well-timed move"!)
                    .replace(
                        new RegExp(`${tok}\\s+(defends|protects|guards|stops|prevents|blocks|clamps\\s+down\\s+on|creates|takes\\s+away|steps\\s+off|pins|attacks|pressures|lifts|activates|invades|freezes|undermines|reinforces|prepares|secures|simplifies|wins|forces|delivers|gives|starts|places|anchors|shifts|improves|claims|opens|handles|holds|deals\\s+with|punishes|moves|neutralizes|seizes|targets|challenges|controls)`, 'gi'),
                        `${conceptPhrase} $1`
                    )
                    // 9. "<SAN> is much stronger..." / "<SAN> was much stronger..."
                    .replace(new RegExp(`\\s*${tok}\\s+(?:is|was)\\s+(?:much\\s+)?stronger[^.!?]*[.!?]?`, 'gi'), '')
                    // 10. Prepositional square reference ("on d5", "for d5", "control d5") when pawn move matches square
                    .replace(
                        new RegExp(`\\b(on|at|to|onto|toward|into|for|control(?:s|ling)?|claim(?:s|ing)?|occupy(?:ing)?|eye(?:s|ing)?)\\s+(?:the\\s+)?${tok}(?=\\s|[.,!?;:—–-]|$)`, 'gi'),
                        (_, prep) => (isBareSqPawnMove ? `${prep} ${sqPhrase}` : `${prep} a key square`)
                    )
                    // 11. Determiner + bare token ("the <SAN>", "a <SAN>") — NEVER produce "the a ..."!
                    .replace(new RegExp(`\\b(?:the|a|an)\\s+${tok}(?=\\s|[.,!?;:—–-]|$)`, 'gi'), isBareSqPawnMove ? sqPhrase : conceptPhrase)
                    // 12. Clean fallback for any remaining bare token (skipping opponent reply clauses)
                    .replace(
                        new RegExp(`(?<!\\breplies\\s)(?<!\\bplays\\s)${tok}`, 'g'),
                        conceptPhrase
                    )
                    // Final grammar hygiene against article collisions
                    .replace(/\b(?:the|a|an)\s+(a|an)\s+/gi, '$1 ')
                    .replace(/\s{2,}/g, ' ')
                    .replace(/\s+([.,!?;:])/g, '$1')
                    .trim();
            }
        }
    }

    if (fen && playerColor) {
        // Preserve queen-promotion danger lead on underpromotion hints without leaking the winning underpromotion SAN
        if (brief.strategic?.primaryConcept?.id === 'underpromotion_tactic') {
            out = out
                .replace(/Promoting to a queen\s*\([^)]+\)\s*loses immediately to\s+[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#!?]*!/i, 'Promoting to a queen loses immediately to checkmate!')
                .replace(/Promoting to a queen\s*\([^)]+\)\s*causes stalemate!/i, 'Promoting to a queen causes stalemate!');
        }
        const playedSan = brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san) : '';
        const hidden = hideMoveSuggestions(out, { playedSan, fen, playerColor });
        if (hidden.withheld && hidden.text.trim().length >= 16) {
            out = hidden.text.trim();
        }
    }
    return out;
}

const _BRIEF_VERBOSE_MOVES_LRU = new Map();
const _BRIEF_PINS_LRU = new Map();
const _BRIEF_REC_SIM_LRU = new Map();
const BRIEF_LRU_MAX = 16;
const BRIEF_REC_SIM_LRU_MAX = 32;

function getCachedVerboseMovesForBoard(board) {
    if (!board) return [];
    const key = board.fen();
    if (_BRIEF_VERBOSE_MOVES_LRU.has(key)) {
        const hit = _BRIEF_VERBOSE_MOVES_LRU.get(key);
        _BRIEF_VERBOSE_MOVES_LRU.delete(key);
        _BRIEF_VERBOSE_MOVES_LRU.set(key, hit);
        return hit;
    }
    const moves = board.moves({ verbose: true });
    if (_BRIEF_VERBOSE_MOVES_LRU.size >= BRIEF_LRU_MAX) {
        _BRIEF_VERBOSE_MOVES_LRU.delete(_BRIEF_VERBOSE_MOVES_LRU.keys().next().value);
    }
    _BRIEF_VERBOSE_MOVES_LRU.set(key, moves);
    return moves;
}

function getCachedRelativePins(fen, color) {
    if (!fen || !color) return [];
    const key = `${fen}|${color}`;
    if (_BRIEF_PINS_LRU.has(key)) {
        const hit = _BRIEF_PINS_LRU.get(key);
        _BRIEF_PINS_LRU.delete(key);
        _BRIEF_PINS_LRU.set(key, hit);
        return hit;
    }
    let pins = [];
    try {
        pins = relativePins(fen, color) || [];
    } catch {
        pins = [];
    }
    if (_BRIEF_PINS_LRU.size >= BRIEF_LRU_MAX) {
        _BRIEF_PINS_LRU.delete(_BRIEF_PINS_LRU.keys().next().value);
    }
    _BRIEF_PINS_LRU.set(key, pins);
    return pins;
}

function probeRecommendedMoveBlunder(boardFen, recSan, altMoves = []) {
    if (!boardFen || !recSan) return null;
    const key = `${boardFen}|${recSan}`;
    if (_BRIEF_REC_SIM_LRU.has(key)) {
        const hit = _BRIEF_REC_SIM_LRU.get(key);
        _BRIEF_REC_SIM_LRU.delete(key);
        _BRIEF_REC_SIM_LRU.set(key, hit);
        return hit;
    }
    let result = { oppMate1: null, hasNonMateMove: false, dropSan: null, dropSq: null };
    const sim = safeBoardForBrief(boardFen);
    const mv = sim ? sim.move(recSan, { sloppy: true }) : null;
    if (mv) {
        const simSans = sim.moves();
        const oppMate1 = simSans.find(r => r.endsWith('#')) || null;
        if (oppMate1) {
            result.oppMate1 = oppMate1;
            sim.undo();
            // Prioritize captures and pawn-shield/king-defense moves first so a non-mated alternative exits in 1-2 plies
            const sortedAlts = [...altMoves].sort((a, b) => (b.captured ? 1 : 0) - (a.captured ? 1 : 0));
            for (let ai = 0; ai < sortedAlts.length && ai < 10; ai++) {
                const alt = sortedAlts[ai];
                if (alt.san.replace(/[+#!?]+$/g, '') === recSan) continue;
                if (sim.move({ from: alt.from, to: alt.to, promotion: alt.promotion })) {
                    const mated = sim.moves().some(r => r.endsWith('#'));
                    sim.undo();
                    if (!mated) {
                        result.hasNonMateMove = true;
                        break;
                    }
                }
            }
        } else if (!sim.in_check() && simSans.some(s => s.includes(`x${mv.to}`))) {
            const simFen = sim.fen();
            const oppCapsOnTo = sim.moves({ verbose: true }).filter(r => r.to === mv.to && r.captured);
            const gainedByMove = mv.captured ? (PIECE_VAL_BRIEF[mv.captured] || 0) : 0;
            for (const oc of oppCapsOnTo) {
                let seeLoss = 0;
                try {
                    seeLoss = pinAwareSee(simFen, oc.from, mv.to);
                } catch {
                    seeLoss = 0;
                }
                if (seeLoss - gainedByMove >= 1) {
                    result.dropSan = oc.san;
                    result.dropSq = mv.to;
                    break;
                }
            }
        }
    }
    if (_BRIEF_REC_SIM_LRU.size >= BRIEF_REC_SIM_LRU_MAX) {
        _BRIEF_REC_SIM_LRU.delete(_BRIEF_REC_SIM_LRU.keys().next().value);
    }
    _BRIEF_REC_SIM_LRU.set(key, result);
    return result;
}

function safeBoardForBrief(fen = '') {
    if (!fen || typeof fen !== 'string') return null;
    try {
        const b = new Chess();
        return b.load(fen) ? b : null;
    } catch {
        return null;
    }
}

function realizeThematicQuestion(brief, fen, me, question) {
    const q = String(question || '').trim();
    if (!q || brief.isAutomatic) return '';
    const board = safeBoardForBrief(fen);
    if (!board) return '';

    const opp = me === 'w' ? 'b' : 'w';
    const pieces = scanBoardPieces(board);
    const mine = type => pieces.filter(p => p.color === me && (!type || p.type === type));
    const theirs = type => pieces.filter(p => p.color === opp && (!type || p.type === type));
    const hideMoves = shouldHideMoves(brief.revealPolicy);
    const myBoard = board.turn() === me ? board : (boardWithTurn(fen, me) || board);
    const myLegal = myBoard.moves({ verbose: true });

    // 0a. Explicit <file> vs <wing> comparison (e.g. af_10 T3: "Should I fight for the d-file or advance on the queenside?")
    const fileMatch = q.match(/\b([a-h])-?file\b/i);
    const wingMatch = q.match(/\b(queenside|kingside)\b/i);
    if (fileMatch && wingMatch) {
        const fLetter = fileMatch[1].toLowerCase();
        const wing = wingMatch[1].toLowerCase();
        const myPOnFile = mine('p').some(p => p.square[0] === fLetter);
        const theirPOnFile = theirs('p').some(p => p.square[0] === fLetter);
        const isFileOpen = !myPOnFile && !theirPOnFile;
        const isFileHalfOpen = !myPOnFile && theirPOnFile;
        const myRooks = mine('r').map(r => r.square);
        const rookOnFile = myRooks.find(r => r[0] === fLetter);
        const wingFiles = wing === 'queenside' ? 'abc' : 'fgh';
        const wingPushes = myLegal.filter(m => m.piece === 'p' && !m.captured && wingFiles.includes(m.from[0])).map(m => m.to);
        const pushHint = wingPushes.length && !hideMoves ? ` (like ${wingPushes.slice(0, 2).join(' or ')})` : '';
        const rookHint = myRooks.length ? ` (${myRooks.join(' and ')})` : '';
        if (isFileOpen || isFileHalfOpen) {
            const rookPhrase = !myRooks.length
                ? `fight for the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file`
                : rookOnFile
                    ? `fight for the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file with your rook on ${rookOnFile}`
                    : `clear your back rank and bring your rook from ${myRooks[0]} to contest the ${isFileOpen ? 'open' : 'half-open'} ${fLetter}-file`;
            return `${rookPhrase[0].toUpperCase() + rookPhrase.slice(1)} first so your heavy pieces grab active play right away, then use your ${wing} advance${pushHint} as a follow-up lever once the ${fLetter}-file is contested.`;
        }
        return myRooks.length
            ? `Since the ${fLetter}-file still has pawns blocking it, advance on the ${wing}${pushHint} first to gain space and create counterplay while keeping your rook${rookHint} ready to contest the ${fLetter}-file the moment it opens.`
            : `Since the ${fLetter}-file still has pawns blocking it, advance on the ${wing}${pushHint} first to gain space and create counterplay while keeping your pieces ready to contest the ${fLetter}-file the moment it opens.`;
    }

    // 0b. Weak squares / holes / opponent's weak squares (e.g. uaf_02 T2)
    //     NEVER hijack a forcing Q+B dark-square checkmate net (dark_square_weaknesses_mate) with generic outpost squares!
    if (brief.strategic?.primaryConcept?.id !== 'dark_square_weaknesses_mate'
        && /\b(?:weak(?:est)?\s+squares?|holes?|opponent'?s\s+weak|color[- ]?complex|target\s+squares?)\b/i.test(q)) {
        const { outposts, backwardPawns } = findOpponentWeakSquares(board, me, opp);
        const myKnights = mine('n').map(n => n.square);
        if (outposts.length) {
            const backwardNote = backwardPawns.length ? `—and their backward pawn on ${backwardPawns[0]} becomes an easy long-term target too` : '';
            const knightHint = myKnights.length ? ` Rerouting a knight (from ${myKnights[0]}) toward ${outposts[0]} puts lasting pressure on that hole.` : '';
            return `Their weakest square${outposts.length > 1 ? 's are' : ' is'} ${outposts.slice(0, 2).join(' and ')}, since no enemy pawn on adjacent files can chase your pieces away${backwardNote}.${knightHint}`;
        }
        const theirKing = theirs('k')[0]?.square || '';
        const myRooksWeak = mine('r').length > 0;
        const pieceSetLabel = myKnights.length && myRooksWeak
            ? 'knights and rooks'
            : myKnights.length
                ? 'knights'
                : myRooksWeak
                    ? 'rooks'
                    : (mine('b').length || mine('q').length)
                        ? 'pieces'
                        : 'king';
        return `Look for unguarded outpost squares in front of their fixed pawns${theirKing ? ` and around their king on ${theirKing}` : ''} where your ${pieceSetLabel} can settle safely.`;
    }

    // 0c. Castling long / queenside / short check (e.g. uaf_04 T2)
    if (/\b(?:can\s+i\s+castle|should\s+i\s+castle|castle\s+(?:long|short|queenside|kingside))\b/i.test(q)) {
        const canLong = myLegal.some(m => m.san === 'O-O-O');
        const canShort = myLegal.some(m => m.san === 'O-O');
        if (/\b(?:long|queenside)\b/i.test(q)) {
            if (canLong) {
                const longConn = backRankRookBlockersAfterCastling(board, me, 'O-O-O').connected;
                return `Yes—castling queenside (${hideMoves ? 'long' : 'O-O-O'}) is legal right now, tucking your king safely to ${me === 'w' ? 'c1' : 'c8'}, ${longConn ? 'connecting your rooks' : 'bringing your rook straight to the d-file'}, and setting up a sharp kingside attack.`;
            }
            return 'Castling long isn\'t legal yet—clear the back-rank pieces between your king and a-file rook (and make sure the king doesn\'t cross check) first.';
        }
        if (canShort || canLong) {
            const cKind = canShort ? 'O-O' : 'O-O-O';
            const conn = backRankRookBlockersAfterCastling(board, me, cKind).connected;
            return `Yes—castling (${hideMoves ? 'tucking your king to safety' : cKind}) is legal here and ${conn ? 'connects your rooks cleanly' : 'gets your king safe while activating a rook'}.`;
        }
    }

    // 0d. Endgame transition, king walk, & knight-vs-bishop comparison (e.g. uaf_01 T3, uaf_06 T2/T3, ues_03, game_intermediate_1150 Chat 3)
    if (/\b(?:endgame|head(?:ing)?\s+into\s+an?\s+endgame|queens?\s+(?:are|get)\s+(?:off|traded)|where\s+should\s+my\s+king|knight\s+(?:is\s+)?better\s+than\s+(?:their|the)\s+bishop|knight[- ]?(?:vs\.?|versus)[- ]?bishop)\b/i.test(q)) {
        const myQ = mine('q');
        const theirQ = theirs('q');
        const hasQueens = myQ.length > 0 && theirQ.length > 0;
        const myKing = mine('k')[0]?.square || '';
        const myKingCentered = Boolean(myKing && 'cdef'.includes(myKing[0]) && Number(myKing[1]) >= 3 && Number(myKing[1]) <= 6);
        const myRooks = mine('r').map(r => r.square);
        const myKnights = mine('n').map(n => n.square);
        const hasMinors = myKnights.length > 0 || mine('b').length > 0;
        const theirBishops = theirs('b').map(b => b.square);
        const passed = findPassedPawns(board, me, opp);
        const kingActivePhrase = myKingCentered
            ? `keep your centralized king on ${myKing} active`
            : (myKing ? `bring your king from ${myKing} actively toward the center` : 'bring your king actively toward the center');

        if (/\bwhere\s+should\s+my\s+king\b/i.test(q) && myKing) {
            const kingMoves = myLegal.filter(m => m.piece === 'k').map(m => m.to).slice(0, 3);
            const stepHint = kingMoves.length && !hideMoves ? `—stepping toward ${kingMoves.join(' or ')}` : '';
            if (myKingCentered) {
                return `Keep your centralized king on ${myKing} active${stepHint} so it fights for opposition, key squares, and supports your pawns.`;
            }
            return `Walk your king from ${myKing} actively toward the center${stepHint} so it fights alongside your pawns and covers key central squares.`;
        }
        if (/\bknight\b.*\bbishop\b|\bbishop\b.*\bknight\b/i.test(q) && myKnights.length && theirBishops.length) {
            return `Your knight on ${myKnights[0]} has great practical play against their bishop on ${theirBishops[0]} whenever fixed pawns restrict the bishop's diagonals—aim your knight at central outposts while bringing your king up.`;
        }
        if (!hasQueens) {
            if (!myRooks.length && !hasMinors && myQ.length === 0) {
                const passedClause = passed.length
                    ? `escort your passed pawn on ${passed[0]}, `
                    : 'create a passed pawn, ';
                return `In this king-and-pawn endgame, ${kingActivePhrase}, ${passedClause}and fight for opposition and key squares in front of the pawns.`;
            }
            const passedNote = passed.length ? `push your passed pawn on ${passed[0]}, ` : '';
            const rookNote = myRooks.length
                ? `and activate your rook${myRooks.length > 1 ? 's' : ''} (${myRooks.join(', ')}) on open files`
                : 'and coordinate your remaining minor pieces actively';
            return `With queens off in this endgame, ${kingActivePhrase}, ${passedNote}${rookNote} to stabilize and create counterplay.`;
        }
        const kingQueenEndPhrase = myKingCentered
            ? `keep your centralized king on ${myKing} active`
            : (myKing ? `centralize your king from ${myKing}` : 'centralize your king');
        const rookNote = myRooks.length
            ? `and rook activity (${myRooks.join(', ')}) on open files`
            : (hasMinors ? 'and active minor pieces' : 'and active king-and-pawn play');
        return `If queens come off into an endgame, ${kingQueenEndPhrase}, lean on your pawn structure and space, ${rookNote} to fight for a passed pawn.`;
    }

    // 0e. Rook lift / open-file rook plan (e.g. uaf_02 T3)
    if (/\brook\s+lift\b|\bopen[- ]?file\s+rook\b/i.test(q)) {
        const myRooks = mine('r').map(r => r.square);
        if (!myRooks.length) return '';
        const openFiles = [];
        const halfOpenFiles = [];
        for (const f of 'abcdefgh') {
            const myP = mine('p').some(p => p.square[0] === f);
            const theirP = theirs('p').some(p => p.square[0] === f);
            if (!myP && !theirP) openFiles.push(`${f}-file`);
            else if (!myP && theirP) halfOpenFiles.push(`${f}-file`);
        }
        const targetFiles = [...openFiles, ...halfOpenFiles].slice(0, 2);
        const rookList = myRooks.length ? ` (${myRooks.join(' and ')})` : '';
        if (targetFiles.length) {
            return `Start by steering your rooks${rookList} to the open or half-open ${targetFiles.join(' and ')} for immediate active play; a rook lift onto the third rank works best later once the center stabilizes and your pawns open a lane.`;
        }
        return `Keep your rooks${rookList} ready behind your central pawn breaks first—once a file opens or your flank pawns advance, a rook lift onto the third rank can swing them actively into the attack.`;
    }

    // 0f. Kingside attack / pawn storm / after-castling attack (e.g. uaf_01 T2, uaf_04 T3)
    if (/\b(?:pawn\s+storm|kingside\s+attack|after\s+castl(?:e|ing)[^?]*attack|main\s+attack)\b/i.test(q)) {
        const myKing = mine('k')[0]?.square || '';
        const theirKing = theirs('k')[0]?.square || '';
        const asksAfterLong = /\bafter\s+castl(?:e|ing)\s+(?:long|queenside)\b/i.test(q);
        const oppCastledKingside = Boolean(theirKing && 'fgh'.includes(theirKing[0]));
        const myCastledKingside = Boolean(myKing && 'fgh'.includes(myKing[0]));
        const myCastledQueenside = Boolean(myKing && 'abc'.includes(myKing[0]));
        if ((asksAfterLong || myCastledQueenside) && oppCastledKingside) {
            const stormSupport = mine('r').length ? 'your rooks and pieces' : 'your pieces';
            return `With opposite-side kings (your king tucked on the queenside and theirs on ${theirKing}), your main plan is a direct kingside pawn storm—pushing ${me === 'w' ? 'g4 and h4' : 'g5 and h5'} backed by ${stormSupport} to pry open lines toward their king.`;
        }
        if (myCastledKingside && oppCastledKingside) {
            return `With both kings castled on the kingside (${myKing} vs ${theirKing}), yes—watch out for their kingside pawn storm (${me === 'w' ? 'f5 and g4' : 'f4 and g5'}) hitting your king shelter, and counter quickly on the queenside instead of weakening your own kingside pawns.`;
        }
    }

    // 0g. IQP / isolated pawn strategy (e.g. game_club_1500 Chat 1)
    if (/\b(?:iqp|isolated\s+(?:[a-h][1-8]\s+)?(?:[a-h]-?)?pawn)\b/i.test(q)) {
        const oppIsolated = theirs('p').find(p => {
            const fIdx = p.square.charCodeAt(0) - 97;
            const hasAdj = theirs('p').some(o => Math.abs((o.square.charCodeAt(0) - 97) - fIdx) === 1);
            return !hasAdj && 'cde'.includes(p.square[0]);
        });
        if (oppIsolated) {
            const blockRank = opp === 'b' ? Number(oppIsolated.square[1]) - 1 : Number(oppIsolated.square[1]) + 1;
            const blockSq = `${oppIsolated.square[0]}${blockRank}`;
            return `Against their isolated ${oppIsolated.square} pawn, blockade the ${blockSq} square right in front of it, pile piece pressure onto ${oppIsolated.square}, and look for favorable piece trades toward an endgame where that isolated pawn stays weak.`;
        }
    }

    // 1. Hypothetical recapture question ("If they take dxc5, how do I want to recapture?")
    //    NEVER hijack concrete player candidate captures ("If I play Qxd7 and they take back...") or multi-piece trade point math ("two pieces for one")!
    const isExplicitHowToRecaptureQ = /\b(?:how\s+(?:do|should|can)\s+i\s+(?:want\s+to\s+)?recapture|which\s+(?:way|piece)\s+(?:do|should)\s+i\s+recapture)\b/i.test(q);
    const hasConcretePlayerCandidate = Boolean(
        brief.causal?.counterfactual?.askedSan
        && brief.causal.counterfactual.scope !== 'flipped'
        && !brief.causal.counterfactual.inferredRecapture
    );
    const isMultiPieceTradeMathQ = /\b(?:two\s+pieces\s+for\s+one|2\s+pieces\s+for\s+1|point\s+count|trade\s+math)\b/i.test(q)
        || /\b(?:if\s+i\s+(?:play|take|capture)|should\s+i\s+(?:play|take|capture|recapture))\s+(?:on\s+[a-h][1-8]\s+with\s+)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/i.test(q);
    if (isExplicitHowToRecaptureQ || (!hasConcretePlayerCandidate && !isMultiPieceTradeMathQ
        && (/\b(?:recapture|take\s+back|capture\s+back)\b/i.test(q) || /\bif\s+they\s+take\s+[a-h]x[a-h][1-8]\b/i.test(q)))) {
        const sqMatch = q.match(/\b[a-h]x([a-h][1-8])\b/i) || q.match(/\bon\s+([a-h][1-8])\b/i);
        const sq = sqMatch ? sqMatch[1].toLowerCase() : null;
        if (sq) {
            const fileIdx = sq.charCodeAt(0) - 97;
            const pawnFromRank = Number(sq[1]) + (me === 'w' ? -1 : 1);
            const pawnRecaps = [-1, 1]
                .map(df => {
                    const nf = fileIdx + df;
                    if (nf < 0 || nf > 7 || pawnFromRank < 1 || pawnFromRank > 8) return null;
                    const fromSq = String.fromCharCode(97 + nf) + pawnFromRank;
                    return (board.get(fromSq)?.color === me && board.get(fromSq)?.type === 'p') ? `${fromSq[0]}x${sq}` : null;
                })
                .filter(Boolean);
            if (pawnRecaps.length) {
                return `If they take on ${sq}, recapturing with ${pawnRecaps[0]} keeps your structure solid and opens lines for your pieces—recapturing with a piece is also fine if it lands actively.`;
            }
            return `If they capture on ${sq}, recapture with the pawn or active piece that keeps your structure healthy and opens lines cleanly.`;
        }
        return 'When recapturing, prefer taking with a pawn toward the center or a piece that improves its activity without creating weak isolated pawns.';
    }

    // 2. Trade / exchange question ("should I trade queens?", "should I trade off knights?", "If they trade it off, was all that setup wasted?")
    if (brief.steering?.topic?.intent === 'trade_question' || OUTPOST_TRADE_WASTED_Q_RX.test(q) || /\b(?:trade|trading|swap|exchange|simplify|queens?\s+come\s+off|outpost)\b/i.test(q)) {
        const pieceValues = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
        const myMat = mine().reduce((s, p) => s + pieceValues[p.type], 0);
        const theirMat = theirs().reduce((s, p) => s + pieceValues[p.type], 0);
        const matDiff = myMat - theirMat;
        const asksQueens = /\bqueen/i.test(q) || /\boutpost\b/i.test(q);
        const asksKnights = /\bknight/i.test(q);
        const outpostKnight = mine('n').find(n => (me === 'w' ? Number(n.square[1]) >= 5 : Number(n.square[1]) <= 4));
        const hasQueens = mine('q').length > 0 && theirs('q').length > 0;
        const hasOutpostContext = Boolean(
            outpostKnight
            || brief.strategic?.primaryConcept?.id === 'permanent_knight_outpost'
            || (Array.isArray(brief.strategic?.concepts) && brief.strategic.concepts.some(c => c?.id === 'permanent_knight_outpost'))
            || brief.causal?.knightOutpost
            || brief.causal?.bestMove?.knightOutpost
            || (Array.isArray(brief.previousReplies) && brief.previousReplies.some(r => /\boutpost\b/i.test(String(r || ''))))
        );

        if (OUTPOST_TRADE_WASTED_Q_RX.test(q) && hasOutpostContext) {
            const outpostSq = outpostKnight?.square
                || brief.causal?.knightOutpost?.square
                || brief.causal?.bestMove?.knightOutpost?.square
                || (brief.strategic?.primaryConcept?.id === 'permanent_knight_outpost' ? brief.strategic.primaryConcept.squares?.[0] : '')
                || '';
            const hasRooksForFile = mine('r').length > 0;
            const sqPhrase = outpostSq ? ` on ${outpostSq}` : '';
            const fileClause = hasRooksForFile
                ? ' and opens a file for your rooks'
                : ' while opening lines for your remaining pieces';
            return `Not at all — if they spend pieces to trade off your outpost knight${sqPhrase}, recapturing with a pawn transforms that square into a strong central pawn wedge or passed pawn${fileClause}, leaving their weak squares and passive pieces behind. Forcing them to surrender a defender or concede a lasting structural advantage means the setup already paid off.`;
        }

        if (asksQueens) {
            if (!hasQueens) {
                const myRooksQ = mine('r');
                const myMinorsQ = mine('n').concat(mine('b'));
                if (!myRooksQ.length && !myMinorsQ.length) {
                    const myKQ = mine('k')[0]?.square || '';
                    const myKQCentered = Boolean(myKQ && 'cdef'.includes(myKQ[0]) && Number(myKQ[1]) >= 3 && Number(myKQ[1]) <= 6);
                    return myKQCentered
                        ? `Queens are already off the board here—keep your centralized king on ${myKQ} active and fight for passed pawns, opposition, and key squares.`
                        : 'Queens are already off the board here—focus on walking your king actively toward the center and fighting for passed pawns, opposition, and key squares.';
                }
                return myRooksQ.length
                    ? 'Queens are already off the board here—focus on activating your king, rooks, and remaining minor pieces.'
                    : 'Queens are already off the board here—focus on activating your king and remaining minor pieces.';
            }
            if (matDiff >= 1) {
                return `Yes—you are ahead in material, so trading queens simplifies toward a favorable endgame where your king and structure shine${outpostKnight ? ` around your strong knight on ${outpostKnight.square}` : ''}.`;
            }
            if (outpostKnight) {
                return `Yes—trading queens makes your dominant knight outpost on ${outpostKnight.square} even stronger in the endgame, since their king and structure stay tied down.`;
            }
            return 'Trading queens helps when your pawn structure or endgame king activity is better, while keeping queens on favors the side with the safer king and stronger attacking chances.';
        }
        if (asksKnights) {
            const myN = mine('n');
            const theirN = theirs('n');
            const nInfo = myN.length ? `your knight on ${myN[0].square}` : 'your knights';
            const oppN = theirN.length ? `their knight on ${theirN[0].square}` : 'their knight';
            return `Only trade knights if ${oppN} is stronger than ${nInfo}—if your knight controls key central squares, keep pieces on to press your advantage instead of helping them simplify.`;
        }
        return matDiff >= 1
            ? 'Being ahead in material makes equal piece trades work in your favor as you simplify toward an endgame.'
            : 'Avoid trading your active pieces for passive ones—only exchange when it removes their best defender or improves your structure.';
    }

    // 3. Rooks / files question ("What should my rooks be aiming for?", "fight for the d-file", "rook behind a-pawn")
    if (/\brooks?\b|\b[a-h]-?file\b|\ba-?pawn\b/i.test(q)) {
        const myRooks = mine('r').map(r => r.square);
        const totalPawnsR = mine('p').length + theirs('p').length;
        if (myRooks.length === 0 || totalPawnsR === 0) return '';
        const aPawn = mine('p').find(p => p.square[0] === 'a');
        const rookOnA = myRooks.find(r => r[0] === 'a');
        if (/\ba-?pawn\b|\ba5\b|\bbehind\b/i.test(q) && aPawn && rookOnA) {
            return `Your rook on ${rookOnA} already sits behind your ${aPawn.square} pawn on the a-file, which is ideal—keep it active behind the pawn while bringing your king up.`;
        }
        if (totalPawnsR < 2) return '';
        const openFiles = [];
        const halfOpenFiles = [];
        for (const f of 'abcdefgh') {
            const myP = mine('p').some(p => p.square[0] === f);
            const theirP = theirs('p').some(p => p.square[0] === f);
            if (!myP && !theirP) openFiles.push(`${f}-file`);
            else if (!myP && theirP) halfOpenFiles.push(`${f}-file`);
        }
        const targetFiles = [...openFiles, ...halfOpenFiles].slice(0, 2);
        if (myRooks.length === 1) {
            if (targetFiles.length) {
                return `Activate your rook on ${myRooks[0]} along the open or half-open ${targetFiles.join(' and ')} to fight for central files and seventh-rank entry squares.`;
            }
            return `All files still have pawns right now, so line up your rook on ${myRooks[0]} behind your central pawns to back up your next break and seize the first open file.`;
        }
        const rookList = ` (${myRooks.join(' and ')})`;
        if (targetFiles.length) {
            return `Connect your rooks${rookList} and aim them down the open or half-open ${targetFiles.join(' and ')} to fight for central files and seventh-rank entry squares.`;
        }
        return `All files still have pawns right now, so line up your rooks${rookList} behind your central pawns to back up your next break and seize the first open file.`;
    }

    // 4. Pawn breaks ("which pawn break should I prepare?")
    if (/\bpawn\s+break|\bbreaks?\b|\bquick\s+read\b/i.test(q)) {
        const pawnPushes = myLegal.filter(m => m.piece === 'p' && !m.captured);
        const breaks = pawnPushes.filter(m => {
            const toFileIdx = m.to.charCodeAt(0) - 97;
            const nextRank = Number(m.to[1]) + (me === 'w' ? 1 : -1);
            return [-1, 1].some(df => {
                const nf = toFileIdx + df;
                if (nf < 0 || nf > 7 || nextRank < 1 || nextRank > 8) return false;
                const sq = String.fromCharCode(97 + nf) + nextRank;
                const occ = board.get(sq);
                return occ && occ.color === opp && occ.type === 'p';
            });
        });
        const preferred = breaks.filter(b => 'cfde'.includes(b.from[0])).slice(0, 2);
        const chosen = (preferred.length ? preferred : breaks.slice(0, 2)).map(b => b.to);
        if (chosen.length && !hideMoves) {
            return `Look to undermine their pawn chain with a timely ${chosen.join(' or ')} pawn break once your pieces are ready to support the opened lines.`;
        }
        return mine('r').length
            ? 'Attack the base of their pawn chain with a well-prepared pawn break once your rooks and minor pieces back it up.'
            : 'Attack the base of their pawn chain with a well-prepared pawn break once your pieces and king back it up.';
    }

    // 5. Follow-up piece landing square / maneuver ("Where would that knight love to land next?", "Which piece starts that maneuver?")
    if (/\b(?:that\s+(?:knight|bishop|rook|queen)|which\s+piece\s+starts|maneuver|reroute|land\s+next)\b/i.test(q)) {
        const wantsKnight = /\bknight\b/i.test(q) || /\bmaneuver\b/i.test(q);
        const candidates = wantsKnight ? mine('n') : mine('n').concat(mine('b'));
        const homeRank = me === 'w' ? '1' : '8';
        const backRankRank = me === 'w' ? '2' : '7';
        const homeN = mine('n').find(n => n.square === (me === 'w' ? 'b1' : 'b8'));
        const cPawn = mine('p').find(p => p.square === (me === 'w' ? 'c3' : 'c6'));
        if (wantsKnight && homeN && cPawn) {
            return me === 'w'
                ? 'Your knight on b1 starts the classic Ruy Lopez maneuver—routing through d2 and f1 toward g3 to build kingside pressure.'
                : 'Your knight on b8 starts the maneuver—routing through d7 and f8 toward g6 to coordinate on the kingside.';
        }
        const pick = candidates.find(p => p.square[1] === homeRank || p.square[1] === backRankRank) || candidates[0];
        if (pick) {
            const pieceName = pick.type === 'n' ? 'knight' : 'bishop';
            const moves = myLegal.filter(m => m.from === pick.square).map(m => m.to);
            const activeSqs = moves.filter(s => 'bcdefg'.includes(s[0]) && Number(s[1]) >= 2 && Number(s[1]) <= 7).slice(0, 3);
            if (activeSqs.length && !hideMoves) {
                return `Your ${pieceName} on ${pick.square} is the key piece to reroute—aim it toward ${activeSqs.join(' or ')} so it can reach a stronger central or outpost square.`;
            }
            return `Your ${pieceName} on ${pick.square} should start the maneuver, routing toward active central squares where it coordinates with your other pieces.`;
        }
    }

    // 6. Wing plans & active counterplay ("kingside plan", "queenside", "active play", "counterplay")
    if (/\bkingside\b/i.test(q)) {
        const homeN = mine('n').find(n => n.square === (me === 'w' ? 'b1' : 'b8'));
        const cPawn = mine('p').find(p => p.square === (me === 'w' ? 'c3' : 'c6'));
        if (homeN && cPawn && me === 'w') {
            return 'Your long-term kingside plan is the classic Ruy Lopez knight maneuver—rerouting your b1 knight via d2 and f1 to g3 to build pressure near their king.';
        }
        const knights = mine('n').map(n => n.square);
        const kHint = knights.length ? `rerouting your knight from ${knights[0]} toward the kingside` : 'bringing your pieces toward the kingside';
        return `Your long-term kingside plan is to build piece pressure slowly—${kHint} and opening lines near their king before committing to an attack.`;
    }
    if (/\bqueenside\b|\ba4\b|\bclamp\b/i.test(q)) {
        const canPushA4 = me === 'w' && myLegal.some(m => m.piece === 'p' && m.to === 'a4') && board.get('a6')?.color === opp;
        if (canPushA4) {
            return hideMoves
                ? 'On the queenside, clamping down with your a-pawn stops their b5 expansion and keeps queenside space under your control.'
                : 'Yes—pushing a4 clamps down on Black\'s b5 break, gains queenside space, and keeps their queenside pawns fixed.';
        }
        const qPawns = mine('p').filter(p => 'abc'.includes(p.square[0])).map(p => p.square);
        const myRooks = mine('r').map(r => r.square);
        const qPushes = myLegal.filter(m => m.piece === 'p' && !m.captured && 'abc'.includes(m.from[0])).map(m => m.to);
        const keyPush = qPushes.find(sq => ['c4', 'a4', 'b5', 'a5'].includes(sq));
        const pushClause = keyPush && !hideMoves ? `like ${keyPush} and ` : '';
        if (!myRooks.length) {
            return `Queenside counterplay matters because advancing your queenside pawns ${pushClause}fixing their structure gains space for your king and minor pieces.`;
        }
        return `Queenside counterplay matters because ideas ${pushClause}opening the c-file or b-file with your rook (${myRooks[0]}) and ${qPawns.length ? 'queenside pawns' : 'pawns'} force them to defend instead of attacking freely.`;
    }
    if (/\b(?:active\s+play|counterplay|plan|what\s+should\s+i\s+do|how\s+should\s+i\s+play|single\s+most\s+important)\b/i.test(q)) {
        const bestSan = !hideMoves && brief.causal?.bestMove?.san ? stripLeadingDots(brief.causal.bestMove.san) : '';
        const myRooks = mine('r').map(r => r.square);
        const myMinors = mine('n').concat(mine('b')).map(p => p.square);
        const openFiles = 'abcdefgh'.split('').filter(f => !mine('p').some(p => p.square[0] === f)).slice(0, 2);
        const fileNote = myRooks.length
            ? (openFiles.length ? `fighting for the ${openFiles[0]}-file` : 'opening a file for your rooks')
            : (myMinors.length ? 'improving your active minor pieces and king' : 'bringing your king into the center to support your pawns');
        const isPureKPGen = !myRooks.length && !myMinors.length && !mine('q').length;
        if (isPureKPGen) {
            const myKGen = mine('k')[0]?.square || '';
            const myKGenCentered = Boolean(myKGen && 'cdef'.includes(myKGen[0]) && Number(myKGen[1]) >= 3 && Number(myKGen[1]) <= 6);
            const kLead = myKGenCentered
                ? `keep your centralized king on ${myKGen} active`
                : 'lead with your king toward the center';
            if (bestSan) {
                return `Focus on passed pawns, opposition, and key squares—${bestSan} helps ${kLead} in this king-and-pawn endgame.`;
            }
            return `Focus on passed pawns, opposition, and key squares—${kLead} to support your pawns cleanly.`;
        }
        if (bestSan) {
            return `Generate active counterplay by activating your pieces and ${fileNote}—a constructive idea like ${bestSan} keeps your army coordinated instead of sitting passively.`;
        }
        const purpose = brief.causal?.bestMove ? describeBestMovePurpose(fen, me, brief.causal.bestMove, { hidePlayerMove: hideMoves }) : '';
        if (purpose) {
            return purpose.replace(/^Key idea:\s*/i, 'Focus on one priority here: ');
        }
        return `Look for active counterplay by ${fileNote} and improving your most passive piece${myMinors.length ? ` (such as on ${myMinors[0]})` : (myRooks.length ? ` (like your rook on ${myRooks[0]})` : '')}.`;
    }

    return '';
}

function formatConceptWithHabit(concept, { maxWords = 82, previousReplies = [], board = null, me = 'w', fen = '', eloBand = '1000-1300', strategic = null, question = '', brief = null } = {}) {
    if (!concept || typeof concept !== 'object') return '';
    let exp = calibrateEloRegister(stripEngineJargon(String(concept.explanation || '').trim()), eloBand, brief);
    if (concept.id === 'castling_rules_myth' && exp) {
        const asksCastleMythNegative = /\b(?:do\s+i\s+have\s+to\s+(?:move|save|rescue)\s+(?:the|my)\s+rook|must\s+i\s+move\s+(?:the|my)\s+rook|is\s+(?:it|castling)\s+(?:illegal|against\s+the\s+rules|not\s+allowed|forbidden|blocked)|isn't\s+(?:it|castling)\s+illegal|does\s+(?:an?\s+attacked\s+rook|that|the\s+attack)\s+(?:stop|block|prevent)\s+castling)\b/i.test(String(question || ''));
        if (asksCastleMythNegative) {
            if (/^Yes\s*[—–-]\s*/i.test(exp)) {
                exp = exp.replace(/^Yes\s*[—–-]\s*/i, 'No—');
            } else if (!/^No\b/i.test(exp)) {
                exp = `No—${lowercaseLead(exp)}`;
            }
        }
    }
    // Enrich short anti-IQP concept explanations so they explain WHY trading minor pieces hurts the IQP holder
    if ((concept.id === 'iqp_strategy' || concept.id === 'anti_iqp_trade_minor_pieces')
        && exp
        && /\b(?:against\s+their\s+isolated|blockade\s+their\s+isolated|opponent'?s?\s+isolated)\b/i.test(exp)
        && wordCount(exp) <= 32
        && !/\b(?:dynamic|attacking\s+potential|kingside|endgame)\b/i.test(exp)) {
        exp = `${exp.replace(/[.!?]*$/, '.')} Each swap drains their dynamic kingside attacking potential, turning the lone structural weakness into a static target as queens and rooks enter the endgame.`;
    }
    const isMultiStageConcept = concept.id === 'philidor_defense'
        || (/\bstage\s*1\b/i.test(exp) && /\bstage\s*2\b/i.test(exp));
    const effectiveMaxWords = isMultiStageConcept
        ? Math.max(maxWords, 130)
        : (concept.id === 'castling_rules_myth' ? Math.max(maxWords, 90) : maxWords);
    let hab = concept.habit
        ? groundHabitToBoard(concept.habit, { board, me, fen, eloBand, strategic, brief })
        : '';
    if (!exp) return hab ? balanceParentheses(capWords(hab, effectiveMaxWords)) : '';
    if (!hab) return balanceParentheses(capWords(exp, effectiveMaxWords));
    if (isNearDuplicateSentence(hab, exp)) {
        return balanceParentheses(capWords(exp, effectiveMaxWords));
    }
    if (/^pause:\s*if\s+it\s+were\b/i.test(exp) && /^pause:\s*if\s+it\s+were\b/i.test(hab)) {
        hab = hab
            .replace(/^pause:\s*if\s+it\s+were\s+their\s+turn\s+again,?\s*what\s+would\s+they\s+try[—–-]?\s*/i, '')
            .replace(/^(?:then|and)\s+/i, '')
            .trim();
        if (hab) hab = hab[0].toUpperCase() + hab.slice(1);
    }
    hab = hab.replace(/^Habit:\s*(?:then\s+)?/i, '').trim();
    hab = stripRedundantHabitHook(hab, exp);
    if (hab && /^[a-z]/.test(hab)) hab = hab[0].toUpperCase() + hab.slice(1);
    if (isNearDuplicateSentence(hab, exp)) {
        return balanceParentheses(wordCount(exp) <= effectiveMaxWords ? exp : capWords(exp, effectiveMaxWords));
    }
    // Concept-Habit De-Echo Compressor: skip echoed habit when explanation is already complete and overlaps semantically
    const expSentences = exp.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    const expWords = exp.replace(/[—–]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
    const expAlreadyComplete = expSentences >= 2 || expWords >= 32;
    const habAddsKnightCheckRule = /\bknight\s+check\b/i.test(hab) && !/\bknight\b/i.test(exp);
    if (expAlreadyComplete && !habAddsKnightCheckRule) {
        const overlapRatio = computeContentOverlap(hab, exp);
        const distinctiveStemHits = countDistinctiveConceptStemMatches(hab, exp);
        if (overlapRatio >= 0.42 || distinctiveStemHits >= 2) {
            return balanceParentheses(wordCount(exp) <= effectiveMaxWords ? exp : capWords(exp, effectiveMaxWords));
        }
    }
    // Avoid repeating the exact same habit mantra across consecutive chat turns
    const habNormProbe = hab.toLowerCase().slice(0, 26);
    if (habNormProbe.length >= 14 && Array.isArray(previousReplies) && previousReplies.some(r => String(r || '').toLowerCase().includes(habNormProbe))) {
        return balanceParentheses(wordCount(exp) <= effectiveMaxWords ? exp : capWords(exp, effectiveMaxWords));
    }
    const combined = hab ? `${exp.replace(/[.!?]*$/, '.')} ${hab}` : exp;
    if (wordCount(combined) <= effectiveMaxWords) return balanceParentheses(combined);
    return balanceParentheses(wordCount(exp) <= effectiveMaxWords ? exp : capWords(exp, effectiveMaxWords));
}

function explainMateInOneVisually(fen, mateSan, me, effCfR = null, { hideMoves = false } = {}) {
    const opp = me === 'w' ? 'b' : 'w';
    const cleanMateSan = stripLeadingDots(mateSan || '');
    const mateNorm = cleanMateSan.replace(/[+#!?]+$/g, '');
    const askedSan = effCfR?.askedSan ? stripLeadingDots(effCfR.askedSan) : '';
    const askedNorm = askedSan.replace(/[+#!?]+$/g, '');
    const sqFile = sq => sq.charCodeAt(0) - 97;
    const sqRank = sq => Number(sq[1]);

    let leadClause = '';
    if (askedSan && askedNorm && askedNorm !== mateNorm && fen) {
        try {
            const simAsked = new Chess(fen);
            const mvAsked = simAsked.move(askedSan, { sloppy: true });
            if (mvAsked && !simAsked.in_checkmate()) {
                const dispAsked = mvAsked.san || askedSan;
                const oppMoves = simAsked.moves({ verbose: true });
                const kingMoves = oppMoves.filter(m => m.piece === 'k');
                const escapeSqs = [...new Set(kingMoves.map(m => m.to))].slice(0, 2);
                const escapeSans = [...new Set(kingMoves.map(m => m.san))].slice(0, 2);
                const givesCheck = simAsked.in_check();
                if (escapeSqs.length > 0) {
                    if (givesCheck) {
                        leadClause = `${dispAsked} gives check, but their king just slips away to ${escapeSqs.join(' or ')} — you have an immediate checkmate right now!`;
                    } else {
                        leadClause = escapeSans.length === 1
                            ? `${dispAsked} lets their king escape to ${escapeSqs[0]} (${escapeSans[0]}) — you have an immediate checkmate right now!`
                            : `${dispAsked} lets their king escape to ${escapeSqs.join(' or ')} — you have an immediate checkmate right now!`;
                    }
                } else {
                    const capReply = oppMoves.find(m => m.to === mvAsked.to);
                    const anyReply = capReply || oppMoves[0];
                    if (givesCheck && anyReply) {
                        leadClause = `${dispAsked} gives check, but they can just answer with ${anyReply.san} — you have an immediate checkmate right now!`;
                    } else {
                        leadClause = anyReply
                            ? `${dispAsked} lets them answer with ${anyReply.san} instead of ending the game!`
                            : `${dispAsked} misses the instant checkmate!`;
                    }
                }
            }
        } catch {
            // Fall through cleanly if askedSan cannot be simulated
        }
    }

    let visualCore = '';
    if (fen && cleanMateSan) {
        try {
            const simMate = new Chess(fen);
            const mvMate = simMate.move(cleanMateSan, { sloppy: true });
            if (mvMate && simMate.in_checkmate()) {
                const dispMateSan = mvMate.san || cleanMateSan;
                const afterPieces = scanBoardPieces(simMate);
                const oppKing = afterPieces.find(p => p.color === opp && p.type === 'k');
                const myRooksAfter = afterPieces.filter(p => p.color === me && p.type === 'r');

                if (oppKing) {
                    const okF = sqFile(oppKing.square);
                    const okR = sqRank(oppKing.square);
                    const onRankEdge = okR === 1 || okR === 8;
                    const onFileEdge = okF === 0 || okF === 7;

                    // 1. Two-rook ladder mate
                    if (mvMate.piece === 'r' && myRooksAfter.length >= 2 && (onRankEdge || onFileEdge)) {
                        const otherRooks = myRooksAfter.filter(r => r.square !== mvMate.to);
                        let wallRook = null;
                        if (onRankEdge && sqRank(mvMate.to) === okR) {
                            const wallRank = okR === 8 ? 7 : 2;
                            wallRook = otherRooks.find(r =>
                                sqRank(r.square) === wallRank
                                && attacksFrom(simMate, r.square).some(sq => sqRank(sq) === wallRank && Math.abs(sqFile(sq) - okF) <= 1)
                            );
                        }
                        if (!wallRook && onFileEdge && sqFile(mvMate.to) === okF) {
                            const wallFile = okF === 0 ? 1 : 6;
                            wallRook = otherRooks.find(r =>
                                sqFile(r.square) === wallFile
                                && attacksFrom(simMate, r.square).some(sq => sqFile(sq) === wallFile && Math.abs(sqRank(sq) - okR) <= 1)
                            );
                        }
                        if (wallRook) {
                            visualCore = hideMoves
                                ? `Your ${wallRook.square} rook already holds the wall cutting off their king—swing your other rook across for a clean ladder checkmate!`
                                : `Your ${wallRook.square} rook already holds the wall cutting off their king—now swing ${dispMateSan} across for a clean ladder checkmate!`;
                        }
                    }

                    // 2. Back-rank mate
                    if (!visualCore && onRankEdge && (mvMate.piece === 'r' || mvMate.piece === 'q') && sqRank(mvMate.to) === okR) {
                        const shieldR = okR === 8 ? 7 : 2;
                        const trappingPawns = afterPieces
                            .filter(p => p.color === opp && p.type === 'p' && sqRank(p.square) === shieldR && Math.abs(sqFile(p.square) - okF) <= 1)
                            .map(p => p.square)
                            .sort();
                        if (trappingPawns.length >= 2) {
                            visualCore = hideMoves
                                ? `Their own pawns (${trappingPawns.join(', ')}) trap their king on the back rank—look for an instant back-rank checkmate!`
                                : `Their own pawns (${trappingPawns.join(', ')}) trap their king on the back rank—deliver ${dispMateSan} for an instant back-rank checkmate!`;
                        }
                    }

                    // 3. Supported Queen / Kiss-of-Death mate
                    if (!visualCore && mvMate.piece === 'q') {
                        const chebyshevDist = Math.max(Math.abs(sqFile(mvMate.to) - okF), Math.abs(sqRank(mvMate.to) - okR));
                        if (chebyshevDist === 1) {
                            const guardOrder = { k: 0, p: 1, b: 2, n: 3, r: 4, q: 5 };
                            const guards = afterPieces
                                .filter(p => p.color === me && p.square !== mvMate.to && attacksFrom(simMate, p.square).includes(mvMate.to))
                                .sort((a, b) => (guardOrder[a.type] ?? 9) - (guardOrder[b.type] ?? 9));
                            if (guards.length > 0) {
                                const guard = guards[0];
                                const guardName = PIECE_WORD_BY_TYPE[guard.type] || 'piece';
                                visualCore = hideMoves
                                    ? `Look right in front of their king—your ${guardName} on ${guard.square} acts as a bodyguard so your queen can deliver checkmate safely!`
                                    : `Deliver ${dispMateSan} right in front of their king—your ${guardName} on ${guard.square} acts as a bodyguard so their king can't capture your queen!`;
                            }
                        }
                    }
                }

                // 4. General mate-in-1
                if (!visualCore) {
                    visualCore = hideMoves
                        ? 'Look closer — you have an immediate checkmate in one on the board right now!'
                        : `Deliver ${dispMateSan} right now for immediate checkmate!`;
                }
            }
        } catch {
            // Fall through cleanly
        }
    }

    if (!visualCore) {
        visualCore = hideMoves || !cleanMateSan
            ? 'Look closer — you have an immediate checkmate in one on the board right now!'
            : `Deliver ${cleanMateSan} right now for immediate checkmate!`;
    }

    return leadClause ? `${leadClause} ${visualCore}` : visualCore;
}

function isSocraticCueValidForBoard(cueText = '', { board = null, me = 'w', fen = '', strategic = null } = {}) {
    const c = String(cueText || '').trim();
    if (!c || !c.includes('?') || THERAPIST_BOILERPLATE_RX.test(c)) return false;
    if (!isHabitValidForBoard(c, { board, me, fen, strategic })) return false;
    if (!board) return true;
    const pieces = scanBoardPieces(board);
    const totalPawns = pieces.filter(p => p.type === 'p').length;
    const totalMinors = pieces.filter(p => p.type === 'b' || p.type === 'n').length;
    if (totalPawns === 0 && /\bpawns?\b/i.test(c)) return false;
    if (totalMinors === 0 && /\b(?:knights?|bishops?|minor\s+pieces?)\b/i.test(c)) return false;
    if (!pieces.some(p => p.color === me && p.type === 'r') && /\byour\s+rooks?\b/i.test(c)) return false;
    if (!pieces.some(p => p.color === me && p.type === 'n') && /\byour\s+knights?\b/i.test(c)) return false;
    if (!pieces.some(p => p.color === me && p.type === 'b') && /\byour\s+(?:(?:light|dark)[- ]?squared\s+)?bishops?\b/i.test(c)) return false;
    if (!pieces.some(p => p.color === me && p.type === 'q') && /\byour\s+queens?\b/i.test(c)) return false;
    if (fen && !playerCanStillCastle(fen, me) && /\bcastl/i.test(c)) return false;
    return true;
}

function isVerbatimRepeatOfRecent(candidateReply = '', prevReplies = []) {
    const clean = String(candidateReply || '').trim();
    if (!clean || !Array.isArray(prevReplies) || prevReplies.length === 0) return false;
    const toWordSet = txt => new Set((String(txt || '').toLowerCase().match(/[a-z0-9]{2,}/g) || []));
    const curSet = toWordSet(clean);
    if (curSet.size < 4) return false;
    const curSans = extractNormalizedReplySans(clean);
    const recent = prevReplies.filter(Boolean).slice(-2);
    for (const prev of recent) {
        const prevStr = String(prev || '').trim();
        if (!prevStr) continue;
        if (prevStr.toLowerCase() === clean.toLowerCase()) return true;
        const prevSet = toWordSet(prevStr);
        if (prevSet.size < 4) continue;
        const prevSans = extractNormalizedReplySans(prevStr);
        const addsNewSan = [...curSans].some(s => !prevSans.has(s));
        const inter = [...curSet].filter(w => prevSet.has(w)).length;
        const union = new Set([...curSet, ...prevSet]).size;
        const jaccard = union > 0 ? (inter / union) : 0;
        if (jaccard >= 0.76) return true;
        if (addsNewSan) continue;
        const prevContainedInCur = prevSet.size >= 6 && (inter / prevSet.size) >= 0.85;
        const curContainedInPrev = curSet.size >= 6 && (inter / curSet.size) >= 0.85;
        const firstSent = txt => String(txt || '').split(/(?<=[.!?])\s+/)[0] || txt;
        const fCur = toWordSet(firstSent(clean));
        const fPrev = toWordSet(firstSent(prevStr));
        const fInter = [...fCur].filter(w => fPrev.has(w)).length;
        const fMin = Math.min(fCur.size, fPrev.size);
        const sameLeadSentence = fMin >= 6 && (fInter / fMin) >= 0.70;
        if (jaccard >= 0.72 || prevContainedInCur || curContainedInPrev || sameLeadSentence) return true;
    }
    return false;
}

function buildFollowUpDeepeningReply({
    reply = '',
    brief = null,
    fen = '',
    me = 'w',
    q = '',
    primaryConcept = null,
    effPlayerBestMoveR = null,
    curBoardR = null,
    causal = null,
    habitCtxR = null,
    prevRepliesR = [],
    hideMoves = false
} = {}) {
    const opp = me === 'w' ? 'b' : 'w';
    const isFresh = text => Boolean(text && wordCount(text) >= 12 && !isVerbatimRepeatOfRecent(text, prevRepliesR));
    const pickFreshHabit = (baseText = '') => {
        const candidates = [];
        if (primaryConcept?.habit) {
            const pcHab = groundHabitToBoard(primaryConcept.habit, habitCtxR || {});
            if (pcHab) candidates.push(pcHab);
        }
        const genHab = eloCalibratedHabit(brief?.pedagogy?.eloBand || '1000-1300', 'general', {
            ...(habitCtxR || {}),
            strategic: null,
            existingText: baseText
        });
        if (genHab) candidates.push(genHab);
        for (const h of candidates) {
            const probe = h.toLowerCase().slice(0, 26);
            const seenInPrev = probe.length >= 14 && prevRepliesR.some(r => String(r || '').toLowerCase().includes(probe));
            if (!seenInPrev && !isNearDuplicateSentence(h, baseText)) return h;
        }
        return '';
    };

    // 0. If the user is following up about a specific candidate move (e.g. "Would that move be good or not?"
    //    after asking about Bb5), stay strictly on THAT move and give a direct verdict instead of switching to another move!
    const cf = causal?.counterfactual || null;
    if (cf?.askedSan) {
        const cfSan = stripLeadingDots(cf.askedSan);
        const cfVerdict = String(cf.verdict || '').toLowerCase();
        const oppReplySan = stripLeadingDots(cf.refutation?.firstMoveSan || '');
        const bestAltSan = stripLeadingDots(cf.bestAlternativeSan || effPlayerBestMoveR?.san || '');
        const hasDiffAlt = Boolean(bestAltSan && bestAltSan.replace(/[+#!?]+$/g, '') !== cfSan.replace(/[+#!?]+$/g, '') && !hideMoves);
        let directCf = '';
        if (cfVerdict === 'blunder' || cfVerdict === 'mistake' || cf.allowsMateIn1) {
            const refText = stripEngineJargon(String(cf.refutationSummary || cf.refutation?.summary || '').trim());
            directCf = refText
                ? `No, ${cfSan} runs into trouble: ${lowercaseLead(refText)}`
                : `No, ${cfSan} is a mistake here${oppReplySan ? ` because of ${oppReplySan}` : ''}.`;
            if (hasDiffAlt) directCf = `${directCf.replace(/[.!?]*$/, '.')} ${bestAltSan} is much stronger.`;
        } else if (cfVerdict === 'winning_tactic' || cfVerdict === 'strong' || cfVerdict === 'best' || cfVerdict === 'good') {
            directCf = `Yes, ${cfSan} is a good, solid move here.${oppReplySan ? ` Even after ${oppReplySan}, your position stays comfortable and active.` : ''}${hasDiffAlt ? ` ${bestAltSan} is another strong choice if you want an alternative.` : ''}`;
        } else if (cfVerdict === 'inaccuracy' || (Number.isFinite(cf.deltaCp) && cf.deltaCp <= -45)) {
            directCf = `Not ideal: ${cfSan} is slightly inaccurate here${oppReplySan ? ` because Black can answer cleanly with ${oppReplySan}` : ''}.${hasDiffAlt ? ` ${bestAltSan} is sharper.` : ''}`;
        } else {
            directCf = `Yes, ${cfSan} is playable here.${oppReplySan ? ` Expect ${oppReplySan} in reply.` : ''}${hasDiffAlt ? ` ${bestAltSan} is also worth considering.` : ''}`;
        }
        const cleanedCf = cleanHumanSpeech(directCf);
        if (cleanedCf && isFresh(cleanedCf)) return cleanedCf;
    }

    // 1. Concrete secondTurnDepthText when fresh
    const depthText = stripEngineJargon(String(brief?.secondTurnDepthText || '').trim());
    if (depthText && !prevRepliesR.some(r => isNearDuplicateSentence(depthText, String(r || '')))) {
        const hab = pickFreshHabit(depthText);
        const combined = hab && wordCount(`${depthText} ${hab}`) <= 58
            ? `${depthText.replace(/[.!?]*$/, '.')} ${hab}`
            : depthText;
        if (isFresh(combined)) return combined;
    }

    // 2. Concrete PV / post-move mechanism breakdown on curBoardR
    if (curBoardR && curBoardR.turn() === me && fen) {
        const pvSource = (Array.isArray(effPlayerBestMoveR?.pv) && effPlayerBestMoveR.pv.length >= 2 && effPlayerBestMoveR.pv)
            || (Array.isArray(causal?.bestMove?.pv) && causal.bestMove.pv.length >= 2 && causal.bestMove.pv)
            || (Array.isArray(brief?.topMoves?.[0]?.pv) && brief.topMoves[0].pv.length >= 2 && brief.topMoves[0].pv)
            || null;
        const primarySan = stripLeadingDots(
            primaryConcept?.recommendedMove
            || effPlayerBestMoveR?.san
            || causal?.bestMove?.san
            || ''
        );

        // 2a. Check if primarySan is immediate checkmate -> explain exact covered escape geometry
        if (primarySan) {
            try {
                const simMate = new Chess(fen);
                const mvMate = simMate.move(primarySan, { sloppy: true });
                if (mvMate && simMate.in_checkmate()) {
                    const afterPieces = scanBoardPieces(simMate);
                    const oppKing = afterPieces.find(p => p.color === opp && p.type === 'k');
                    const guards = afterPieces.filter(p => p.color === me && p.square !== mvMate.to && attacksFrom(simMate, p.square).includes(mvMate.to));
                    const guardNote = guards.length
                        ? `Your ${PIECE_WORD_BY_TYPE[guards[0].type] || 'piece'} on ${guards[0].square} covers ${mvMate.to} so their king cannot capture the checking piece`
                        : `Nothing can capture or block the checking ${PIECE_WORD_BY_TYPE[mvMate.piece] || 'piece'} on ${mvMate.to}`;
                    const kingBoxNote = oppKing
                        ? ` and every adjacent escape square around ${oppKing.square} is either blocked by their own pieces or controlled by yours.`
                        : ' and their king has zero legal escape squares left.';
                    const moveLead = hideMoves ? 'Here is why the checkmate works cleanly: ' : `Here is why ${mvMate.san} ends the game immediately: `;
                    const mateDeep = `${moveLead}${guardNote}${kingBoxNote}`;
                    if (isFresh(mateDeep)) return mateDeep;
                }
            } catch {
                // ignore simulation error
            }
        }

        // 2b. Simulate verified PV (up to 3 plies) for concrete follow-up line
        if (pvSource && !hideMoves) {
            try {
                const simPv = new Chess(fen);
                const played = [];
                for (const rawTok of pvSource.slice(0, 3)) {
                    const tok = String(rawTok || '').trim();
                    let mv = null;
                    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(tok)) {
                        mv = simPv.move({ from: tok.slice(0, 2).toLowerCase(), to: tok.slice(2, 4).toLowerCase(), promotion: tok[4]?.toLowerCase() });
                    } else {
                        mv = simPv.move(stripLeadingDots(tok), { sloppy: true });
                    }
                    if (!mv) break;
                    played.push({ mv, fenAfter: simPv.fen() });
                }
                if (played.length >= 2) {
                    const m1 = played[0].mv;
                    const m2 = played[1].mv;
                    const m3 = played[2]?.mv || null;
                    let deep = '';
                    if (m3) {
                        const fenBeforeM3 = played[1].fenAfter;
                        const p3 = describeBestMovePurpose(fenBeforeM3, me, { san: m3.san, uci: `${m3.from}${m3.to}${m3.promotion || ''}` }, { hidePlayerMove: false, eloBand: brief?.pedagogy?.eloBand });
                        const p3Clean = p3 ? p3.replace(/^Best move\s+\S+:\s*/i, '').replace(/\.$/, '') : '';
                        deep = p3Clean
                            ? `Going one step deeper after ${m1.san}: if they reply with ${m2.san}, follow up with ${m3.san} — it ${lowercaseLead(p3Clean)}.`
                            : `Going one step deeper after ${m1.san}: if they reply with ${m2.san}, follow up with ${m3.san} to keep pressing your advantage cleanly.`;
                    } else {
                        deep = `Going one step deeper after ${m1.san}: their strongest practical reply is ${m2.san}, and from there your pieces stay active and well-coordinated for the next phase.`;
                    }
                    const hab = pickFreshHabit(deep);
                    if (hab && wordCount(`${deep} ${hab}`) <= 62) {
                        deep = `${deep} ${hab}`;
                    }
                    if (isFresh(deep)) return deep;
                }
            } catch {
                // ignore PV simulation error
            }
        }

        // 2c. Simulate primarySan / bestMove on curBoardR to describe concrete post-move board gain
        if (primarySan) {
            try {
                const simRec = new Chess(fen);
                const mvRec = simRec.move(primarySan, { sloppy: true });
                if (mvRec) {
                    const afterHits = attacksFrom(simRec, mvRec.to)
                        .map(sq => ({ sq, p: simRec.get(sq) }))
                        .filter(x => x.p && x.p.color === opp && x.p.type !== 'p')
                        .sort((a, b) => (PIECE_VAL_BRIEF[b.p.type] || 0) - (PIECE_VAL_BRIEF[a.p.type] || 0));
                    const hitClause = afterHits.length
                        ? `immediately puts pressure on their ${PIECE_WORD_BY_TYPE[afterHits[0].p.type] || 'piece'} on ${afterHits[0].sq}`
                        : (mvRec.san.startsWith('O-O')
                            ? 'tucks your king safely out of the center while bringing your rook into play'
                            : `improves your ${PIECE_WORD_BY_TYPE[mvRec.piece] || 'piece'} onto ${mvRec.to} with lasting control`);
                    const lead = hideMoves
                        ? `Looking one step deeper at that key idea: it ${hitClause}, forcing them to react while you keep the initiative.`
                        : `Looking one step deeper at ${mvRec.san}: it ${hitClause}, forcing them to react while you keep the initiative.`;
                    const hab = pickFreshHabit(lead);
                    const combined = hab && wordCount(`${lead} ${hab}`) <= 62 ? `${lead} ${hab}` : lead;
                    if (isFresh(combined)) return combined;
                }
            } catch {
                // ignore
            }
        }
    }

    // 3. Thematic question angle or non-repeated causal fact + habit
    const thematicFollow = realizeThematicQuestion(brief, fen, me, q);
    if (thematicFollow && isFresh(thematicFollow)) {
        const hab = pickFreshHabit(thematicFollow);
        return hab && wordCount(thematicFollow) < 28 ? `${thematicFollow.replace(/[.!?]*$/, '.')} ${hab}` : thematicFollow;
    }

    const freshFact = (brief?.causalFacts || []).find(f =>
        f
        && !isBarePvDump(f)
        && !RAW_INTERNAL_FACT_RX.test(String(f).trim())
        && !prevRepliesR.some(r => isNearDuplicateSentence(f, String(r || '')))
    );
    if (freshFact) {
        const hab = pickFreshHabit(freshFact);
        const combined = hab && wordCount(`${freshFact} ${hab}`) <= 60 ? `${freshFact.replace(/[.!?]*$/, '.')} ${hab}` : freshFact;
        if (isFresh(combined)) return combined;
    }

    return reply;
}

/**
 * 5. Deterministic, zero-LLM, natural human realization of the CoachingBrief.
 * Powers Minimal Mode AND Tier-3 Stuck-Thinking Rescue.
 */
export function realizeCoachingBrief(brief, {
    fen = '',
    beforeFen = '',
    playerColor = '',
    question = ''
} = {}) {
    if (!brief || typeof brief !== 'object') {
        return 'Check what their last move threatens first.';
    }
    if (brief.isDebrief) {
        return brief.realizedFallback || realizeDebrief(brief.debrief, brief.patterns, {
            result: brief.result || null,
            playerColor: playerColor || brief.playerColor || 'w',
            question: question || brief.question || ''
        });
    }

    const q = String(question || brief.question || '').trim();
    const me = playerColor || brief.playerColor || 'w';
    const causal = brief.causal || null;
    const emotionState = brief.emotional?.state || 'steady_focus';
    const topic = brief.steering?.topic || null;

    // Auto-route game review / debrief queries even if realizeCoachingBrief is called with a raw brief carrying gameArc
    if (!brief.isAutomatic && brief.gameArc && isGameReviewQuestion(q)) {
        const resolvedDebrief = resolveDebriefFromGameArc(brief.gameArc, me, brief.recurringHabit);
        if (resolvedDebrief) {
            return realizeDebrief(resolvedDebrief, brief.recurringHabit || null, {
                result: brief.gameArc.result || brief.result || null,
                playerColor: me,
                question: q
            });
        }
    }

    // Checkmate Terminal Handler: NEVER give mid-game advice after checkmate!
    const mateState = brief.isCheckmate
        ? { isCheckmate: true, playerWon: Boolean(brief.playerWonCheckmate) }
        : detectCheckmateState(fen, causal, me);
    if (mateState.isCheckmate) {
        return mateState.playerWon
            ? 'Checkmate! Nice finish!'
            : "Checkmate — tough game, let's look at the key moment.";
    }

    // Lazily compute strategic concepts when realizeCoachingBrief is called directly without buildCoachingBrief
    let strategic = brief.strategic || null;
    if (!strategic && fen) {
        try {
            const askedSanR = causal?.counterfactual?.askedSan || topic?.askedMove?.move?.san || '';
            const askedEvalR = causal?.counterfactual ? {
                verdict: causal.counterfactual.verdict,
                deltaCp: causal.counterfactual.deltaCp,
                allowsMateIn1: causal.counterfactual.allowsMateIn1 || null,
                causesStalemate: Boolean(causal.counterfactual.causesStalemate)
            } : null;
            strategic = analyzeStrategicConcepts({
                fen,
                beforeFen,
                playerColor: me,
                eloBand: normalizeEloBand(brief.pedagogy?.eloBand || '1000-1300'),
                question: brief.isAutomatic ? '' : q,
                askedMoveSan: askedSanR,
                askedMoveEval: askedEvalR,
                bestMove: brief.bestMove || causal?.bestMove || null,
                topMoves: Array.isArray(brief.topMoves) && brief.topMoves.length
                    ? brief.topMoves
                    : (Array.isArray(brief.bestMoves) && brief.bestMoves.length ? brief.bestMoves : (Array.isArray(causal?.topMoves) ? causal.topMoves : [])),
                flippedTurnTopMoves: Array.isArray(brief.flippedTurnTopMoves) ? brief.flippedTurnTopMoves : [],
                playedMove: brief.playedMove || null
            });
        } catch {
            strategic = null;
        }
    }
    const curBoardPreR = safeBoardForBrief(fen);
    const isFalseCaptureRescueConcept = (c) => {
        if (!c || c.id !== 'attacked_piece_rescue_plan' || !curBoardPreR || curBoardPreR.turn() !== me) return false;
        const recSan = stripLeadingDots(c.recommendedMove || '');
        if (!recSan || !recSan.includes('x')) return false;
        try {
            const sim = new Chess(curBoardPreR.fen());
            const mv = sim.move(recSan, { sloppy: true });
            if (!mv || !mv.captured) return false;
            const oppC = me === 'w' ? 'b' : 'w';
            return scanBoardPieces(sim).some(p => p.color === oppC && attacksFrom(sim, p.square).includes(mv.to));
        } catch {
            return false;
        }
    };
    const rawPrimaryConcept = strategic?.primaryConcept || null;
    const primaryConcept = isFalseCaptureRescueConcept(rawPrimaryConcept)
        ? ((Array.isArray(strategic?.concepts) ? strategic.concepts.find(c => c && c !== rawPrimaryConcept && !isFalseCaptureRescueConcept(c)) : null) || null)
        : rawPrimaryConcept;
    const prophylaxis = strategic?.prophylaxis || null;
    const clockCoaching = brief.emotional?.clockCoaching || null;
    const resolvedPlayedMoveR = resolvePlayedMoveObj(brief.playedMove, beforeFen, fen);
    const playedByPlayerR = brief.playedByPlayer !== undefined
        ? Boolean(brief.playedByPlayer)
        : Boolean(resolvedPlayedMoveR && (resolvedPlayedMoveR.color ? resolvedPlayedMoveR.color === me : causal?.playedBy === 'player'));
    const playedByOpponentR = brief.playedByOpponent !== undefined
        ? Boolean(brief.playedByOpponent)
        : Boolean((resolvedPlayedMoveR && resolvedPlayedMoveR.color && resolvedPlayedMoveR.color !== me) || causal?.playedBy === 'opponent');

    const opponentMoved = Boolean(
        brief.isOpponentMove
        || isOpponentAutoMove({
            isAutomatic: brief.isAutomatic,
            playerColor: me,
            causal,
            playedMove: resolvedPlayedMoveR,
            beforeFen,
            fen
        })
    );

    const curBoardR = safeBoardForBrief(fen);
    const isPlayerTurnR = !curBoardR || curBoardR.turn() === me;
    const isOppTurnAfterPlayerMoveR = Boolean(
        curBoardR && curBoardR.turn() !== me && !opponentMoved && !playedByOpponentR
    );
    const isPlayerBlunderOnOppTurnR = Boolean(
        isOppTurnAfterPlayerMoveR && causal?.verdict && ['blunder', 'mistake'].includes(String(causal.verdict).toLowerCase())
    );
    const effPlayerBestMoveR = (() => {
        if (!isPlayerTurnR) return null;
        const pool = [
            brief.bestMove,
            causal?.bestMove,
            ...(Array.isArray(brief.topMoves) ? brief.topMoves : []),
            ...(Array.isArray(brief.bestMoves) ? brief.bestMoves : []),
            ...(Array.isArray(causal?.topMoves) ? causal.topMoves : [])
        ].filter(c => c && (c.san || c.uci || c.move));
        if (!pool.length) return null;
        if (!curBoardR) return pool[0];
        const legalMoves = getCachedVerboseMovesForBoard(curBoardR);
        for (const cand of pool) {
            if (cand.san) {
                const norm = stripLeadingDots(cand.san).replace(/[+#!?]+$/g, '');
                const hit = legalMoves.find(m => m.san.replace(/[+#!?]+$/g, '') === norm && m.color === me);
                if (hit) return { ...cand, san: hit.san, uci: cand.uci || (hit.from + hit.to + (hit.promotion || '')) };
            }
            const uci = String(cand.uci || cand.move || '').toLowerCase();
            if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
                const hit = legalMoves.find(m => (m.from + m.to + (m.promotion || '')) === uci && m.color === me);
                if (hit) return { ...cand, san: hit.san, uci };
            }
        }
        return null;
    })();
    const activeForcedMateR = brief.activeForcedMate?.active
        ? brief.activeForcedMate
        : detectActiveForcedMateThreat({
            board: curBoardR,
            me,
            causal,
            flippedTurnTopMoves: brief.flippedTurnTopMoves,
            bestMove: effPlayerBestMoveR,
            topMoves: brief.topMoves || brief.bestMoves || []
        });
    const cfAskedNormR = causal?.counterfactual?.askedSan
        ? stripLeadingDots(causal.counterfactual.askedSan).replace(/[+#!?]+$/g, '')
        : '';
    const refFirstNormR = causal?.refutation?.firstMove
        ? stripLeadingDots(causal.refutation.firstMove).replace(/[+#!?]+$/g, '')
        : '';
    const oppPlayedNormR = playedByOpponentR && resolvedPlayedMoveR?.san
        ? stripLeadingDots(resolvedPlayedMoveR.san).replace(/[+#!?]+$/g, '')
        : '';
    const oppPlayedUciR = playedByOpponentR && resolvedPlayedMoveR?.from && resolvedPlayedMoveR?.to
        ? `${resolvedPlayedMoveR.from}${resolvedPlayedMoveR.to}`.toLowerCase()
        : '';
    const qMentionsCfAskedR = Boolean(
        cfAskedNormR && (
            new RegExp(`(?<![A-Za-z0-9])${escapeRx(cfAskedNormR)}[+#]?(?![A-Za-z0-9])`, 'i').test(q)
            || (/^O-O(?:-O)?$/i.test(cfAskedNormR) && /\bcastl(?:e|ing)\b/i.test(q))
        )
    );
    const cfIsOpponentLastMoveR = Boolean(
        !brief.isAutomatic
        && !playedByPlayerR
        && playedByOpponentR
        && causal?.counterfactual
        && !causal.counterfactual.inferredRecapture
        && causal.counterfactual.scope !== 'hypothetical_recapture'
        && (
            causal.counterfactual.scope === 'before'
            || (oppPlayedUciR && String(causal.counterfactual.askedUci || '').toLowerCase().startsWith(oppPlayedUciR))
            || (oppPlayedNormR && cfAskedNormR && cfAskedNormR === oppPlayedNormR && (
                !qMentionsCfAskedR
                || !curBoardR
                || !getCachedVerboseMovesForBoard(curBoardR).some(m => m.san.replace(/[+#!?]+$/g, '') === cfAskedNormR)
            ))
        )
    );
    const cfIsOppRefutationR = Boolean(
        isPlayerBlunderOnOppTurnR
        && cfAskedNormR
        && (
            (refFirstNormR && cfAskedNormR === refFirstNormR)
            || (getCachedVerboseMovesForBoard(curBoardR).some(m => m.san.replace(/[+#!?]+$/g, '') === cfAskedNormR)
                && ['winning_tactic', 'strong'].includes(String(causal?.counterfactual?.verdict || '').toLowerCase()))
        )
    );
    const beforeBoardR = beforeFen ? safeBoardForBrief(beforeFen) : null;
    const cfLegalForPlayerR = !causal?.counterfactual || isCounterfactualLegalForPlayer(causal.counterfactual, {
        curBoard: curBoardR,
        beforeBoard: beforeBoardR,
        me
    });
    const effCfR = (cfIsOppRefutationR || cfIsOpponentLastMoveR || !cfLegalForPlayerR) ? null : (causal?.counterfactual || null);

    let reply = '';
    const explicitStrategicQ = !brief.isAutomatic && !effCfR && isExplicitStrategicQuestion(q);
    const isThematicPivot = !brief.isAutomatic && (
        explicitStrategicQ
        || ['plan_question', 'trade_question', 'acknowledgment_pivot'].includes(topic?.intent)
        || /\b(?:trade|trading|queenside|kingside|rooks?|pawn\s+break|counterplay|active\s+play|recapture|maneuver|reroute|land\s+next|d-file|e-file|c-file|a-?pawn|outpost|clamp|quick\s+read|endgame|weak(?:est)?\s+squares?|holes?|rook\s+lift|pawn\s+storm|castle\s+long|iqp|isolated)\b/i.test(q)
    );
    const prevRepliesR = [...new Set([
        ...(Array.isArray(brief.previousReplies) ? brief.previousReplies : []),
        ...(Array.isArray(brief.steering?.recentReplies) ? brief.steering.recentReplies : []),
        ...(Array.isArray(brief.dialogueState?.previousReplies) ? brief.dialogueState.previousReplies : [])
    ].map(r => String(r || '').trim()).filter(Boolean))];
    const ignoreFakeThreatR = findIgnoreFakeThreatCastleConcept(strategic, effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null);
    const hasOutpostContextR = Boolean(
        primaryConcept?.id === 'permanent_knight_outpost'
        || (Array.isArray(strategic?.concepts) && strategic.concepts.some(c => c?.id === 'permanent_knight_outpost'))
        || causal?.knightOutpost
        || causal?.bestMove?.knightOutpost
        || (curBoardR && scanBoardPieces(curBoardR).some(p => p.color === me && p.type === 'n' && (me === 'w' ? Number(p.square[1]) >= 5 : Number(p.square[1]) <= 4)))
        || prevRepliesR.some(r => /\boutpost\b/i.test(r))
    );
    const isOutpostTradeWastedQR = Boolean(
        !brief.isAutomatic
        && hasOutpostContextR
        && OUTPOST_TRADE_WASTED_Q_RX.test(q)
    );

    const habitCtxR = {
        board: curBoardR,
        me,
        fen,
        phase: brief.gameArc?.phase || (fen ? detectGamePhase(fen) : 'middlegame'),
        eloBand: brief.pedagogy?.eloBand || '1000-1300',
        strategic,
        recommendedSan: effPlayerBestMoveR?.san || '',
        bestMove: effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null,
        brief
    };
    const conceptFmtOpts = {
        previousReplies: prevRepliesR,
        board: curBoardR,
        me,
        fen,
        eloBand: brief.pedagogy?.eloBand || '1000-1300',
        strategic,
        question: q,
        brief
    };

    const comebackText = brief.comebackContextText || extractComebackContext(brief.emotional);
    const immediateThreatText = brief.playerImmediateThreatText || extractPlayerImmediateThreat(causal);
    const followUpDepth = Number.isFinite(brief.followUpDepth)
        ? brief.followUpDepth
        : (Number.isFinite(brief.steering?.followUpDepth) ? brief.steering.followUpDepth : 1);
    const isThreatQuestionR = !brief.isAutomatic && (
        topic?.intent === 'threat_question'
        || /\b(?:threat|threatening|watch\s+out|what\s+(?:is|are)\s+(?:they|he|she|white|black|opponent)\s+(?:threatening|trying|planning|wanting|aiming))\b/i.test(q)
    );

    const hasImmediatePlayerMateR = Boolean(
        !opponentMoved
        && !['excited_breakthrough', 'wants_clarity', 'shocking_blunder', 'cognitive_overload'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && !topic?.pivotDetected
        && (
            (primaryConcept && (primaryConcept.id === 'mate_in_one' || primaryConcept.id === 'danger_levels_counterthreat') && (!brief.isAutomatic || causal?.playerMateIn1San))
            || Boolean(causal?.playerMateIn1San)
        )
    );
    const isEarlyQueenFrustrationR = !brief.isAutomatic
        && EARLY_QUEEN_FRUSTRATION_RX.test(q);
    const isExplicitHowToRecaptureQR = /\b(?:how\s+(?:do|should|can)\s+i\s+(?:want\s+to\s+)?recapture|which\s+(?:way|piece)\s+(?:do|should)\s+i\s+recapture)\b/i.test(q);
    const isHypotheticalRecapturePreferenceQ = Boolean(
        isExplicitHowToRecaptureQR
        || (/\bif\s+they\s+take\s+[a-h]x[a-h][1-8]\b/i.test(q)
            && !/\b(?:if\s+i\s+(?:play|take|capture)|two\s+pieces\s+for\s+one|2\s+pieces\s+for\s+1)\b/i.test(q))
    );
    const eqThreatSanR = stripLeadingDots(
        causal?.nullMoveThreat?.firstMove
        || causal?.nullMoveThreat?.firstMoveSan
        || causal?.nullMoveThreat?.firstSan
        || ''
    );

    // 1. Deterministic ray/blocker check ONLY when the user explicitly asked a ray-geometry question
    //    (NEVER let rayChecks hijack candidate-move or strategic questions!)
    const allowRayCheckR = Boolean(
        causal?.rayChecks?.length > 0
        && (topic?.intent === 'ray_check'
            || (!topic && !effCfR && isExplicitRayCheckQuestion(q, { askedMove: null })))
    );
    if (allowRayCheckR) {
        reply = realizeRayCheck(causal, q);
    }
    // 1b. Real-Time Pillar 1 & 2: Online Psychology & Proactive Auto Clock Habits (always board-anchored when concrete facts exist!)
    else if (emotionState === 'session_tilt_rage_queue') {
        const baseReset = brief.emotional?.sessionResetNote
            ? lowercaseLead(brief.emotional.sessionResetNote)
            : 'take a short break after this game before queueing another one so you can reset.';
        const bestSanTilt = isPlayerTurnR && !shouldHideMoves(brief.revealPolicy) && effPlayerBestMoveR?.san
            ? stripLeadingDots(effPlayerBestMoveR.san)
            : '';
        const tiltPurpose = bestSanTilt
            ? describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand })
            : '';
        const boardAnchor = bestSanTilt
            ? (tiltPurpose
                ? tiltPurpose.replace(/^Best move\s+/i, 'For right now, play ').replace(/:\s*/, ' — it ')
                : `For right now, play ${bestSanTilt} to keep things steady.`)
            : (causal?.nullMoveThreat?.isRealThreat && causal.nullMoveThreat.summary
                ? `For right now, watch out: ${lowercaseLead(stripEngineJargon(causal.nullMoveThreat.summary))}`
                : 'Just play one steady move at a time here.');
        reply = `Take a breath — ${baseReset.replace(/[.!?]*$/, '.')} ${boardAnchor}`;
    }
    // 1c. Immediate Checkmates ALWAYS outrank resignNote (never say "don't resign" when player has Re8#!)
    //     Uses explainMateInOneVisually to show BOTH why a candidate move lets the king escape AND the visual checkmate mechanism!
    else if (hasImmediatePlayerMateR && !['tilt_spiral', 'time_trouble'].includes(emotionState)) {
        const mateSanR = stripLeadingDots(
            causal?.playerMateIn1San
            || (primaryConcept?.id === 'mate_in_one' ? primaryConcept.recommendedMove : '')
            || ''
        );
        const mateNormR = mateSanR.replace(/[+#!?]+$/g, '');
        let mateCfR = brief.isAutomatic ? null : effCfR;
        if (!brief.isAutomatic && !mateCfR && curBoardR && curBoardR.turn() === me) {
            const legalMe = getCachedVerboseMovesForBoard(curBoardR);
            const probeSans = [
                brief.askedMoveProbe?.askedSan,
                topic?.askedMove?.move?.san,
                topic?.askedMove?.san
            ].map(s => stripLeadingDots(String(s || ''))).filter(Boolean);
            for (const ps of probeSans) {
                const psNorm = ps.replace(/[+#!?]+$/g, '');
                if (!psNorm || psNorm === mateNormR) continue;
                const hit = legalMe.find(m => m.san.replace(/[+#!?]+$/g, '') === psNorm);
                if (hit) {
                    mateCfR = { askedSan: hit.san };
                    break;
                }
            }
            if (!mateCfR && q) {
                // Direct SAN token in question matching a legal non-mating move (e.g. "What about Qa8+?" or "Why not Qa8?")
                const directLegalHit = legalMe.find(m => {
                    const mNorm = m.san.replace(/[+#!?]+$/g, '');
                    if (!mNorm || mNorm === mateNormR) return false;
                    // Require piece-move SAN or capture or castling so bare square words like "a8" don't falsely match pawn pushes
                    if (!/^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])/.test(mNorm)) return false;
                    return new RegExp(`(?<![A-Za-z0-9])${escapeRx(mNorm)}[+#!?]?(?![A-Za-z0-9])`).test(q);
                });
                if (directLegalHit) {
                    mateCfR = { askedSan: directLegalHit.san };
                }
            }
            if (!mateCfR && q) {
                const sqCandMatch = q.match(/\b(?:(check|queen|rook|bishop|knight|king)\s+)?(?:on|to)\s+([a-h][1-8])\b/i)
                    || q.match(/\bwhy\s+not\s+([a-h][1-8])\b/i);
                if (sqCandMatch) {
                    const hintWord = sqCandMatch.length >= 3 ? String(sqCandMatch[1] || '').toLowerCase() : '';
                    const targetSq = String(sqCandMatch.length >= 3 ? sqCandMatch[2] : sqCandMatch[1]).toLowerCase();
                    const wantType = PIECE_WORD_TO_TYPE[hintWord] || null;
                    let cands = legalMe.filter(m => m.to === targetSq && (!wantType || m.piece === wantType));
                    if (hintWord === 'check' || /\bcheck\b/i.test(q)) {
                        const checkingCands = cands.filter(m => m.san.includes('+'));
                        if (checkingCands.length > 0) cands = checkingCands;
                    }
                    if (cands.length > 1 && mateNormR) {
                        const nonMateCands = cands.filter(m => m.san.replace(/[+#!?]+$/g, '') !== mateNormR);
                        if (nonMateCands.length === 1) cands = nonMateCands;
                    }
                    if (cands.length === 1 && cands[0].san.replace(/[+#!?]+$/g, '') !== mateNormR) {
                        mateCfR = { askedSan: cands[0].san };
                    }
                }
            }
        }
        const askedMateCfSan = mateCfR?.askedSan ? stripLeadingDots(mateCfR.askedSan) : '';
        const askedDiffersFromMate = Boolean(
            !brief.isAutomatic
            && mateCfR
            && askedMateCfSan
            && mateNormR
            && askedMateCfSan.replace(/[+#!?]+$/g, '') !== mateNormR
        );
        const isActualMateIn1R = (() => {
            if (!fen || !mateSanR) return Boolean(causal?.playerMateIn1San);
            try {
                const chk = new Chess(fen);
                const mv = chk.move(mateSanR, { sloppy: true });
                return Boolean(mv && chk.in_checkmate());
            } catch {
                return Boolean(causal?.playerMateIn1San);
            }
        })();
        if (primaryConcept?.id === 'danger_levels_counterthreat' && !askedDiffersFromMate) {
            reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
        } else if (isActualMateIn1R && mateSanR) {
            reply = explainMateInOneVisually(
                fen,
                mateSanR,
                me,
                mateCfR,
                { hideMoves: shouldHideMoves(brief.revealPolicy) }
            );
        } else if (askedDiffersFromMate) {
            reply = realizeCounterfactual(
                { ...mateCfR, bestAlternativeSan: mateCfR.bestAlternativeSan || mateSanR },
                brief,
                q,
                { fen, beforeFen, me, primaryConcept, habitCtx: habitCtxR }
            );
        } else if (primaryConcept && (primaryConcept.id === 'mate_in_one' || primaryConcept.id === 'danger_levels_counterthreat')) {
            reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
        } else {
            reply = explainMateInOneVisually(
                fen,
                mateSanR || causal?.playerMateIn1San || '',
                me,
                mateCfR,
                { hideMoves: shouldHideMoves(brief.revealPolicy) }
            );
        }
    }
    // 1d. Cheesy early queen tricks frustration + urgent tactical threat (e.g. Bxf7+)
    else if (isEarlyQueenFrustrationR && eqThreatSanR) {
        const rawBestEq = (causal?.bestMove?.san || brief.bestMove?.san || '') && (!curBoardR || curBoardR.turn() === me)
            ? stripLeadingDots(causal?.bestMove?.san || brief.bestMove?.san || '')
            : '';
        const eqBestSan = pickEarlyQueenDefenseSan(curBoardR, me, eqThreatSanR, rawBestEq);
        reply = eqBestSan
            ? `Stay calm — watch out for ${eqThreatSanR} right now; ${eqBestSan} defends cleanly, and their early queen wandering just hands you free development!`
            : `Stay calm — watch out for ${eqThreatSanR} right now; defend cleanly and let their early queen wandering hand you free development!`;
    }
    else if (emotionState === 'composure_reset') {
        const baseCalm = brief.emotional?.realityCheckNote
            || 'Tune out the noise and focus strictly on the board in front of you.';
        const bestSanCalm = isPlayerTurnR && !shouldHideMoves(brief.revealPolicy) && effPlayerBestMoveR?.san
            ? stripLeadingDots(effPlayerBestMoveR.san)
            : '';
        const calmPurpose = bestSanCalm
            ? describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand })
            : '';
        if (bestSanCalm) {
            reply = calmPurpose
                ? `${baseCalm} Reset your focus on ${bestSanCalm} — it ${lowercaseLead(calmPurpose.replace(/^Best move\s+\S+:\s*/i, ''))}`
                : `${baseCalm} Reset your focus on ${bestSanCalm} and play the board in front of you.`;
        } else if (causal?.nullMoveThreat?.isRealThreat && causal.nullMoveThreat.summary) {
            reply = `${baseCalm} First handle their threat: ${lowercaseLead(stripEngineJargon(causal.nullMoveThreat.summary))}`;
        } else {
            reply = `${baseCalm} Reset your focus on one solid improving move in front of you.`;
        }
    }
    else if (!brief.isAutomatic && (brief.emotional?.resignNote || brief.emotional?.resignGuidance === 'honest_realism')) {
        if (brief.emotional?.resignNote) {
            reply = brief.emotional.resignNote;
        } else {
            const locks = brief.boardLocks || (fen ? computeBoardLocks(fen) : null);
            const myC = locks?.counts ? (me === 'w' ? locks.counts.w : locks.counts.b) : null;
            const oppC = locks?.counts ? (me === 'w' ? locks.counts.b : locks.counts.w) : null;
            let matDesc = 'down decisive material in a bare endgame';
            if (myC && oppC) {
                const myPts = myC.q * 9 + myC.r * 5 + myC.b * 3 + myC.n * 3 + myC.p;
                const oppPts = oppC.q * 9 + oppC.r * 5 + oppC.b * 3 + oppC.n * 3 + oppC.p;
                if (oppC.q > myC.q && myPts <= 3) matDesc = 'down a full queen with no real counterplay';
                else if (oppC.r > myC.r && myPts <= 3) matDesc = 'down a full rook in a bare endgame with no real counterplay';
                else if (oppPts - myPts >= 5) matDesc = `down ${oppPts - myPts} points of material with no counterplay`;
            }
            reply = `Honestly, ${matDesc} is tough — it's totally fine to resign and review, or play a few moves if you want practice.`;
        }
    }
    else if (brief.isAutomatic && (clockCoaching?.type === 'forced_recapture_time_waste' || clockCoaching?.type === 'opening_overthinking')) {
        const defaultClockAuto = clockCoaching.type === 'forced_recapture_time_waste'
            ? `That ${brief.deixisRef || 'recapture'} was forced — play automatic recaptures faster so you save your clock for real decisions.`
            : `Play standard opening moves like ${brief.deixisRef || 'that developing move'} more quickly and save your clock for the middlegame.`;
        const rawNote = formatClockNoteWithMinutes(clockCoaching, brief.clockContext) || defaultClockAuto;
        reply = rawNote;
    }
    // 2. Tilt spiral: ultra-short calm reset (<= 18 words, zero criticism, zero questions)
    else if (emotionState === 'tilt_spiral' && !opponentMoved) {
        reply = realizeTiltSpiral(brief);
    }
    // 3. Time trouble: ultra-crisp practical pointer (<= 18 words, zero questions)
    else if (emotionState === 'time_trouble' && !opponentMoved) {
        reply = realizeTimeTrouble(brief, fen, me);
    }
    // 3b. Opponent-move automatic POV: NEVER praise opponent with "Nice find" or say "Your <move>"!
    else if (opponentMoved) {
        reply = realizeOpponentAutoMove(brief, fen, me);
    }
    // 3d. Stalemate Trap (causesStalemate or stalemate_trap concept)
    else if (
        !brief.isAutomatic
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && (effCfR?.causesStalemate || primaryConcept?.id === 'stalemate_trap')
    ) {
        if (primaryConcept?.id === 'stalemate_trap') {
            reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
        } else {
            const askedStale = stripLeadingDots(effCfR?.askedSan || 'that move');
            const altStale = !shouldHideMoves(brief.revealPolicy) && effCfR?.bestAlternativeSan && effCfR.bestAlternativeSan !== askedStale
                ? stripLeadingDots(effCfR.bestAlternativeSan)
                : '';
            reply = `Watch out — ${askedStale} causes stalemate! Their king isn't in check and has no legal moves, turning a win into a draw.${altStale ? ` Play ${altStale} instead.` : ''} When way ahead, give checks or leave their king an escape square.`;
        }
    }
    // 3e. Check-Escape Filter (when player is in check and asks what to do)
    else if (
        !brief.isAutomatic
        && primaryConcept?.id === 'check_escape_filter'
        && !['wants_clarity', 'cognitive_overload'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && !topic?.pivotDetected
    ) {
        if (effCfR && ['blunder', 'mistake'].includes(effCfR.verdict)) {
            const refPart = realizeCounterfactual(effCfR, brief, q, { fen, me, primaryConcept, habitCtx: habitCtxR });
            const ceHab = primaryConcept.habit ? groundHabitToBoard(primaryConcept.habit, habitCtxR) : '';
            reply = ceHab && wordCount(refPart) <= 36 && !isNearDuplicateSentence(ceHab, refPart)
                ? `${refPart.replace(/[.!?]*$/, '.')} ${ceHab}`
                : refPart;
        } else {
            reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
        }
    }
    // 3e2. High-priority Rules Myth / Tactical & Strategic v19 Teaching Concepts (outrank generic thematic / counterfactual / prophylaxis stubs!)
    else if (
        !brief.isAutomatic
        && (primaryConcept || ignoreFakeThreatR)
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'cognitive_overload'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && (
            (
                ignoreFakeThreatR
                && !activeForcedMateR.active
                && !effCfR
                && !isPlayerBlunderOnOppTurnR
                && (playedByOpponentR || !['blunder', 'mistake'].includes(causal?.verdict))
                && !['excited_breakthrough', 'wants_clarity', 'shocking_blunder', 'clutch_comeback'].includes(emotionState)
            )
            || (primaryConcept && ['castling_rules_myth', 'underpromotion_tactic', 'perpetual_check_resource', 'outside_passed_pawn_decoy'].includes(primaryConcept.id))
            || (
                primaryConcept
                && HIGH_PRIORITY_TEACHING_CONCEPTS.has(primaryConcept.id)
                && primaryConcept.priority >= 88
                && !activeForcedMateR.active
                && !effCfR
                && !isPlayerBlunderOnOppTurnR
                && !isThreatQuestionR
                && !explicitStrategicQ
                && (playedByOpponentR || !['blunder', 'mistake'].includes(causal?.verdict))
                && !['excited_breakthrough', 'wants_clarity', 'shocking_blunder', 'clutch_comeback'].includes(emotionState)
            )
        )
    ) {
        const chosenTeachingConcept = ignoreFakeThreatR || primaryConcept;
        reply = formatConceptWithHabit(chosenTeachingConcept, conceptFmtOpts);
    }
    // 3f. Active Forced-Mate Chat Override (mateIn <= 5): ALWAYS prioritize defending forced mate over pawn-pushing / general strategy!
    //     When effPlayerBestMoveR is ALSO a winning check-fork or high-priority tactical win, celebrate BOTH:
    //     stopping the mate threat WITH check/tempo AND winning material via the fork/tactic!
    else if (
        !brief.isAutomatic
        && isPlayerTurnR
        && activeForcedMateR.active
        && !effCfR
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'cognitive_overload', 'excited_breakthrough'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
    ) {
        const oppSideM = me === 'w' ? 'Black' : 'White';
        const matePhrase = activeForcedMateR.mateIn === 1 ? 'checkmate in one' : `forced mate in ${activeForcedMateR.mateIn}`;
        const threatTok = activeForcedMateR.threatSan ? ` (${activeForcedMateR.threatSan})` : '';
        const hideMovesM = shouldHideMoves(brief.revealPolicy);
        const bestSanRawM = effPlayerBestMoveR?.san ? stripLeadingDots(effPlayerBestMoveR.san) : '';
        const bestCpM = Number.isFinite(effPlayerBestMoveR?.cp)
            ? effPlayerBestMoveR.cp
            : (Number.isFinite(causal?.bestMove?.cp) ? causal.bestMove.cp : null);
        const isWinningCheckForkM = Boolean(
            causal?.bestMove?.fork
            || primaryConcept?.id === 'fork_two_for_one'
            || primaryConcept?.id === 'check_fork_tactic'
            || (bestCpM !== null && bestCpM >= 350 && /\+$/.test(bestSanRawM))
        );
        const defSanM = !hideMovesM
            ? (isWinningCheckForkM ? (bestSanRawM || activeForcedMateR.defenseSan || '') : (activeForcedMateR.defenseSan || bestSanRawM))
            : '';
        const habitM = eloCalibratedHabit(brief.pedagogy?.eloBand, 'mate_defense', {
            ...habitCtxR,
            recommendedSan: defSanM || activeForcedMateR.defenseSan || bestSanRawM
        });
        if (isWinningCheckForkM) {
            const forkObj = causal?.bestMove?.fork || null;
            let tacticDetail = '';
            if (typeof forkObj === 'string' && forkObj.trim()) {
                tacticDetail = stripEngineJargon(forkObj.trim());
            } else if (forkObj && typeof forkObj === 'object') {
                const forkTargets3f = Array.isArray(forkObj.targets) && forkObj.targets.length >= 2
                    ? forkObj.targets
                    : [forkObj.t1, forkObj.t2, forkObj.t3].filter(Boolean);
                if (forkTargets3f.length >= 3) {
                    tacticDetail = `delivers a family fork hitting their ${formatForkTargetsList(forkTargets3f)} all at once`;
                } else if (forkObj.summary) {
                    tacticDetail = stripEngineJargon(String(forkObj.summary).trim());
                } else if (forkObj.t1?.square && forkObj.t2?.square) {
                    const t1Name = PIECE_WORD_BY_TYPE[forkObj.t1.type] || 'piece';
                    const t2Name = PIECE_WORD_BY_TYPE[forkObj.t2.type] || 'piece';
                    tacticDetail = `forks their ${t1Name} on ${forkObj.t1.square} and ${t2Name} on ${forkObj.t2.square}`;
                }
            }
            if (!tacticDetail && (primaryConcept?.id === 'fork_two_for_one' || primaryConcept?.id === 'check_fork_tactic') && primaryConcept.explanation) {
                tacticDetail = stripEngineJargon(String(primaryConcept.explanation).trim());
            }
            if (!tacticDetail && effPlayerBestMoveR) {
                const purposeM = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: hideMovesM, eloBand: brief.pedagogy?.eloBand });
                if (purposeM) {
                    tacticDetail = purposeM.replace(/^(?:Best move\s+\S+|Key idea):\s*/i, '').replace(/\.$/, '');
                }
            }
            if (defSanM) {
                const withTempo = /\+$/.test(defSanM) ? 'with check' : 'with tempo';
                const defSanNormM = defSanM.replace(/[+#!?]+$/g, '');
                const detailClause = tacticDetail
                    ? (new RegExp(`(?<![A-Za-z0-9])${escapeRx(defSanNormM)}(?![A-Za-z0-9])`).test(tacticDetail)
                        ? ` ${tacticDetail.replace(/[.!?]*$/, '.')}`
                        : ` — it ${lowercaseLead(tacticDetail).replace(/[.!?]*$/, '.')}`)
                    : ' and wins decisive material!';
                reply = `Big tactical turn — ${oppSideM} threatens ${matePhrase}${threatTok}, and ${defSanM} stops the mate ${withTempo}${detailClause} ${habitM}`;
            } else {
                const hintTail = tacticDetail ? ` ${tacticDetail.replace(/[.!?]*$/, '.')}` : ' Look for a forcing check that stops the mate and wins material at the same time.';
                reply = `Big tactical chance — ${oppSideM} threatens ${matePhrase}${threatTok}, and you can stop the mate with tempo while winning material!${hintTail} ${habitM}`;
            }
        } else {
            const rawDefCandidateM = activeForcedMateR.defenseSan || bestSanRawM || '';
            const isBackRankLuftDef = (() => {
                if (!curBoardR || !fen || !rawDefCandidateM || !/^[a-h][1-8][+#!?]*$/.test(rawDefCandidateM)) return false;
                const backRankM = me === 'w' ? 1 : 8;
                const shieldRankM = me === 'w' ? 2 : 7;
                const piecesM = scanBoardPieces(curBoardR);
                const myKingSqM = piecesM.find(p => p.color === me && p.type === 'k')?.square || '';
                if (!myKingSqM || Number(myKingSqM[1]) !== backRankM) return false;
                const kingFileM = myKingSqM.charCodeAt(0) - 97;
                const shieldPawnsM = piecesM.filter(p =>
                    p.color === me
                    && p.type === 'p'
                    && Number(p.square[1]) === shieldRankM
                    && Math.abs((p.square.charCodeAt(0) - 97) - kingFileM) <= 1
                );
                if (shieldPawnsM.length < 2) return false;
                const threatDestMatchM = String(activeForcedMateR.threatSan || '').match(/([a-h][1-8])(?:=[QRBN])?[+#!?]*$/);
                const threatDestRankM = threatDestMatchM ? Number(threatDestMatchM[1][1]) : null;
                if (threatDestRankM !== null && threatDestRankM !== backRankM) return false;
                try {
                    const simDef = new Chess(fen);
                    const mvDef = simDef.move(rawDefCandidateM, { sloppy: true });
                    return Boolean(mvDef && mvDef.piece === 'p' && shieldPawnsM.some(sp => sp.square === mvDef.from));
                } catch {
                    return false;
                }
            })();
            const threatDisplayM = activeForcedMateR.threatSan || 'checkmate';
            if (isBackRankLuftDef) {
                reply = defSanM
                    ? `Urgent — ${oppSideM} threatens ${matePhrase}${threatTok}! Your king is trapped behind its own pawns on the back rank, so pushing ${defSanM} opens a breathing square for your king to escape ${threatDisplayM}! ${habitM}`
                    : `Urgent — ${oppSideM} threatens ${matePhrase}${threatTok}! Your king is trapped behind its own pawns on the back rank, so push one of your king-shelter pawns to open a breathing square to escape ${threatDisplayM}! ${habitM}`;
            } else {
                reply = defSanM
                    ? `Urgent — stop ${oppSideM}'s ${matePhrase} threat${threatTok} right now! Play ${defSanM} to defend against ${threatDisplayM} first. ${habitM}`
                    : `Urgent — stop ${oppSideM}'s ${matePhrase} threat${threatTok} right now! Find the defensive move that covers the mating attack first. ${habitM}`;
            }
        }
    }
    // 4. Excited breakthrough: warm genuine celebration (zero questions)
    else if (emotionState === 'excited_breakthrough') {
        reply = comebackText
            ? `Yes—${lowercaseLead(comebackText)} Stay calm and convert cleanly.`
            : realizeExcitedBreakthrough(brief);
    }
    // 5. Wants clarity / frustrated at vague advice: concrete direct cause (zero defensiveness, zero questions)
    else if (emotionState === 'wants_clarity') {
        reply = realizeWantsClarity(brief, fen, me);
    }
    // 6. Shocking blunder: calm steady reset (zero snark, zero canned unguarded macro)
    else if (emotionState === 'shocking_blunder' && (brief.isAutomatic || !causal?.counterfactual)) {
        reply = realizeShockingBlunder(brief);
    }
    // 7. Cognitive overload or explicit plain-English request: dead-simple plain-English explanation without notation
    //    Never override an explicit strategic question, a bare "Why?" follow-up after an existing reply,
    //    or repeat the same "keep it simple" fallback twice in a row.
    else if (
        (emotionState === 'cognitive_overload' || PLAIN_ENGLISH_REQ_RX.test(q))
        && (!causal?.counterfactual || PLAIN_ENGLISH_REQ_RX.test(q))
        && !explicitStrategicQ
        && !(/^\s*why\s*\?*\s*$/i.test(q) && prevRepliesR.length > 0)
        && (PLAIN_ENGLISH_REQ_RX.test(q) || !prevRepliesR.some(r => /keep it simple|ignore (?:the rest|everything else)/i.test(String(r || ''))))
    ) {
        reply = realizeCognitiveOverload(brief);
    }
    // 7b. Clutch mate-saver (ec_04 ...f6 stopping Qg7#) always leads with the saved mate threat!
    else if (causal?.stoppedMateThreat && (brief.isAutomatic || !causal?.counterfactual)) {
        reply = realizeClutchComeback(brief);
    }
    // 7c. Forced move creating an immediate player mate/forcing threat (co_07 Rxd1 -> Rd8#)
    else if (brief.isAutomatic && immediateThreatText) {
        reply = immediateThreatText;
    }
    // 7d. Comeback trajectory context ONLY on explicit turnaround/comeback chat questions (ec_05),
    //     never hijacking unrelated questions like "Can't you see the board?" or "What's the plan?".
    else if (!brief.isAutomatic && comebackText && !causal?.counterfactual
        && /\b(?:turn(?:ed|ing)?\s+(?:this|it|the\s+(?:whole\s+)?game)\s+around|back\s+in\s+(?:this|the\s+game|it)|saved?\s+(?:it|the\s+game|myself)|recover(?:ed|ing)|comeback|did\s+i\s+(?:save|survive|hold|escape|turn)|still\s+in\s+this)\b/i.test(q)) {
        reply = `Yes, ${lowercaseLead(comebackText)}`;
    }
    // 7e. Plain-English Prophylaxis (Real-Time Pillar 3): ALWAYS fire cleanly when asking about the prophylaxis move
    //     itself (e.g. "Why would I play a quiet move like a3?", "Why play Rb1?") or when prophylaxis is primary/asked!
    else if (
        !brief.isAutomatic
        && (() => {
            const prophMoveNorm = stripLeadingDots(
                prophylaxis?.candidateSan
                || prophylaxis?.recommendedMove
                || (primaryConcept?.id === 'plain_english_prophylaxis' ? primaryConcept.recommendedMove : '')
                || ''
            ).replace(/[+#!?]+$/g, '');
            const effCfNormP = stripLeadingDots(effCfR?.askedSan || '').replace(/[+#!?]+$/g, '');
            const cfIsGoodProphMove = Boolean(
                effCfR
                && !['blunder', 'mistake'].includes(effCfR.verdict)
                && !effCfR.allowsMateIn1
                && !effCfR.isTacticalSacrifice
                && !effCfR.pseudoPin
                && !effCfR.fork
                && !effCfR.isHypotheticalContinuation
                && followUpDepth < 2
                && prophMoveNorm
                && effCfNormP === prophMoveNorm
            );
            return (
                (!effCfR || cfIsGoodProphMove)
                && !explicitStrategicQ
                && !ignoreFakeThreatR
                && !(primaryConcept && primaryConcept.priority >= 88 && HIGH_PRIORITY_TEACHING_CONCEPTS.has(primaryConcept.id) && primaryConcept.id !== 'plain_english_prophylaxis')
                && (prophylaxis || primaryConcept?.id === 'plain_english_prophylaxis')
                && (
                    primaryConcept?.id === 'plain_english_prophylaxis'
                    || cfIsGoodProphMove
                    || /\b(?:prophylax|prevent|stop\s+their\s+plan|what\s+(?:is|are)\s+(?:they|he|she|black|white)\s+trying|quiet\s+move)\b/i.test(q)
                )
            );
        })()
    ) {
        reply = formatConceptWithHabit(prophylaxis || primaryConcept, conceptFmtOpts);
    }
    // 8. Counterfactual / Candidate move question ("should I take with Qxe3?", "why not Nf6?", "could I push c5?")
    //    Only yield to generic recapture preference when asking HOW to recapture after an opponent capture — NEVER when asking about a concrete player move like Qxd7 or Qxd4!
    else if (effCfR && !isHypotheticalRecapturePreferenceQ) {
        const effConcept8 = (ignoreFakeThreatR && (!primaryConcept || primaryConcept.id === 'plain_english_prophylaxis'))
            ? ignoreFakeThreatR
            : primaryConcept;
        const isSlowerMateCf = Boolean(
            effCfR.isSlowerMate
            || effCfR.verdict === 'slower_mate'
            || (Number.isFinite(effCfR.askedMateIn) && effCfR.askedMateIn > 0)
        );
        const cfBad = !isSlowerMateCf && (['blunder', 'mistake'].includes(effCfR.verdict) || Boolean(effCfR.allowsMateIn1));
        const cfIsSuboptimal = !isSlowerMateCf && (
            cfBad
            || effCfR.verdict === 'inaccuracy'
            || (Number.isFinite(effCfR.deltaCp) && effCfR.deltaCp <= -60)
        );
        const cfAskedClean = stripLeadingDots(effCfR.askedSan || '').replace(/[+#!?]+$/g, '');
        const conceptSansClean = Array.isArray(effConcept8?.sans)
            ? effConcept8.sans.map(s => stripLeadingDots(String(s || '')).replace(/[+#!?]+$/g, '')).filter(Boolean)
            : [];
        const conceptMatchesAsked = Boolean(
            effConcept8
            && effConcept8.priority >= 72
            && cfAskedClean
            && (
                (effConcept8.avoidMove && effConcept8.avoidMove.replace(/[+#!?]+$/g, '') === cfAskedClean)
                || (effConcept8.recommendedMove && effConcept8.recommendedMove.replace(/[+#!?]+$/g, '') === cfAskedClean)
            )
        );
        const conceptMentionsAsked = Boolean(
            cfAskedClean && (
                conceptMatchesAsked
                || conceptSansClean.includes(cfAskedClean)
                || (effConcept8?.explanation && new RegExp(`(?<![A-Za-z0-9])${escapeRx(cfAskedClean)}(?![A-Za-z0-9])`).test(effConcept8.explanation))
            )
        );
        const isHighPriorityConceptOverride = Boolean(
            effConcept8
            && effConcept8.priority >= 88
            && !effCfR.allowsMateIn1
            && !effCfR.isHypotheticalContinuation
            && !effCfR.inferredRecapture
            && followUpDepth < 2
            && (!(effCfR.isTacticalSacrifice || effCfR.pseudoPin || effCfR.fork) || HIGH_PRIORITY_TEACHING_CONCEPTS.has(effConcept8.id))
            && (
                conceptMentionsAsked
                || (HIGH_PRIORITY_TEACHING_CONCEPTS.has(effConcept8.id) && (!cfBad || effConcept8.priority >= 92))
            )
        );
        const conceptDirectlyRefutesAsked = Boolean(
            conceptMatchesAsked
            && (effConcept8.id === 'trade_point_math' || effConcept8.id === 'lucena_bridge')
        );
        if (isHighPriorityConceptOverride) {
            let conceptReply = formatConceptWithHabit(effConcept8, conceptFmtOpts);
            const dispAskedCf = stripLeadingDots(effCfR.askedSan || cfAskedClean);
            const rawCfRef = stripEngineJargon(String(effCfR.refutationSummary || effCfR.refutation?.summary || '').trim());
            const cleanCfRef = rawCfRef ? stripRedundantSanLead(rawCfRef, dispAskedCf) : '';
            const conceptRecMatchesAsked = Boolean(
                effConcept8.recommendedMove
                && effConcept8.recommendedMove.replace(/[+#!?]+$/g, '') === cfAskedClean
            );
            const refFirstMoveRaw = stripLeadingDots(
                effCfR.refutation?.firstMove
                || effCfR.refutation?.firstMoveSan
                || ''
            );
            const refFirstMoveClean = refFirstMoveRaw.replace(/[+#!?]+$/g, '')
                || (cleanCfRef.match(/\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/)?.[1] || '');
            const conceptAlreadyNamesRefMove = Boolean(
                refFirstMoveClean
                && new RegExp(`(?<![A-Za-z0-9])${escapeRx(refFirstMoveClean)}[+#!?]?(?![A-Za-z0-9])`).test(conceptReply)
            );
            const rawConceptExp = String(effConcept8.explanation || '');
            const askedInConceptRx = cfAskedClean ? new RegExp(`(?<![A-Za-z0-9])${escapeRx(cfAskedClean)}[+#!?]?(?![A-Za-z0-9])`) : null;
            const conceptAlreadyAddressesAsked = Boolean(
                (askedInConceptRx && askedInConceptRx.test(rawConceptExp))
                || (effConcept8.id === 'underpromotion_tactic' && /=Q/i.test(cfAskedClean) && /\b(?:promot\w*\s+to\s+a\s+queen|queen\s+promotion|=Q)\b/i.test(rawConceptExp))
            );
            if (isSlowerMateCf && cfAskedClean && !conceptRecMatchesAsked) {
                const fastMateSan = stripLeadingDots(
                    effConcept8.recommendedMove
                    || effCfR.bestAlternativeSan
                    || effPlayerBestMoveR?.san
                    || causal?.bestMove?.san
                    || ''
                );
                const bestMateIn = Number.isFinite(effCfR.bestMateIn) ? effCfR.bestMateIn
                    : (Number.isFinite(effPlayerBestMoveR?.mate) ? effPlayerBestMoveR.mate
                        : (Number.isFinite(causal?.bestMove?.mate) ? causal.bestMove.mate : null));
                const askedMateIn = Number.isFinite(effCfR.askedMateIn) ? effCfR.askedMateIn : null;
                const isStrictlyFaster = Boolean(
                    effCfR.isFasterMateAlternative === true
                    || (bestMateIn !== null && bestMateIn > 0 && askedMateIn !== null && askedMateIn > 0 && bestMateIn < askedMateIn)
                );
                const hasDistinctFastSan = Boolean(fastMateSan && fastMateSan.replace(/[+#!?]+$/g, '') !== cfAskedClean);
                const slowerLead = hasDistinctFastSan
                    ? (isStrictlyFaster
                        ? `${dispAskedCf} still wins by force, though ${fastMateSan} finishes much faster!`
                        : `${dispAskedCf} also forces checkmate, though ${fastMateSan} is a cleaner, simpler way to close the net!`)
                    : (isStrictlyFaster
                        ? `${dispAskedCf} still wins by force, though there is an even faster finish!`
                        : `${dispAskedCf} also forces checkmate cleanly!`);
                conceptReply = `${slowerLead} ${conceptReply}`;
            } else {
                let woveConcreteRef = false;
                if (cfIsSuboptimal
                    && cfAskedClean
                    && !conceptRecMatchesAsked
                    && !conceptAlreadyAddressesAsked
                    && cleanCfRef
                    && refFirstMoveClean
                    && refFirstMoveClean !== cfAskedClean
                    && !conceptAlreadyNamesRefMove
                    && !isNearDuplicateSentence(cleanCfRef, conceptReply)) {
                    const refLead = cfBad
                        ? `Avoid ${dispAskedCf} — after ${dispAskedCf}, ${lowercaseLead(cleanCfRef).replace(/[.!?]*$/, '.')}`
                        : `Skipping ${dispAskedCf} first matters—after ${dispAskedCf}, ${lowercaseLead(cleanCfRef).replace(/[.!?]*$/, '.')}`;
                    conceptReply = `${refLead} ${conceptReply}`;
                    woveConcreteRef = true;
                }
                if (!woveConcreteRef && cfBad && cfAskedClean && !conceptAlreadyAddressesAsked) {
                    const askedRx = new RegExp(`(?<![A-Za-z0-9])${escapeRx(cfAskedClean)}[+#!?]?(?![A-Za-z0-9])`);
                    const mentionsAsked = askedRx.test(conceptReply);
                    const hasRefutationCue = mentionsAsked
                        && /\b(?:avoid|don't|doesn't|bad|mistake|blunder|loses|drops|hands|gives\s+away|wastes|locks|helps|poisoned|trap|instead|better|stronger|fails|weakens|lets|allows|wrong|pointless|not\s+equal)\b/i.test(conceptReply);
                    if (!mentionsAsked || !hasRefutationCue) {
                        const askedFailNote = cleanCfRef
                            ? `Avoid ${dispAskedCf} — after ${dispAskedCf}, ${lowercaseLead(cleanCfRef).replace(/[.!?]*$/, '.')}`
                            : `Avoid ${dispAskedCf} here.`;
                        conceptReply = `${askedFailNote} ${conceptReply}`;
                    }
                }
            }
            reply = conceptReply;
        } else if ((!cfBad || conceptDirectlyRefutesAsked) && conceptMatchesAsked && !effCfR.isHypotheticalContinuation && !effCfR.isTacticalSacrifice && !effCfR.pseudoPin && !effCfR.fork && !effCfR.inferredRecapture && followUpDepth < 2) {
            reply = formatConceptWithHabit(effConcept8, conceptFmtOpts);
        } else {
            reply = realizeCounterfactual(effCfR, brief, q, { fen, beforeFen, me, primaryConcept: effConcept8, habitCtx: habitCtxR });
            const isMateDefenseCfR = isMateDefenseContext({
                board: curBoardR,
                me,
                activeForcedMate: activeForcedMateR,
                causal,
                cf: effCfR,
                bestMove: effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null
            });
            if (cfBad && !clockCoaching?.note && followUpDepth < 2 && wordCount(reply) <= 44) {
                const cfHab = isMateDefenseCfR
                    ? eloCalibratedHabit(brief.pedagogy?.eloBand, 'mate_defense', { ...habitCtxR, existingText: reply, oppThreatensMate: true })
                    : ((effConcept8 && effConcept8.priority >= 70 && effConcept8.id !== 'passive_piece_improvement' && effConcept8.id !== 'plain_english_prophylaxis' && effConcept8.habit)
                        ? groundHabitToBoard(effConcept8.habit, habitCtxR)
                        : '');
                if (cfHab && !isNearDuplicateSentence(cfHab, reply)) {
                    reply = `${reply.replace(/[.!?]*$/, '.')} ${cfHab}`;
                }
            }
        }
    }
    // 8a. Player just blundered and it is now the opponent's turn — ALWAYS lead with concrete refutation (NEVER fall through to opponent's bestMove!)
    else if (isPlayerBlunderOnOppTurnR) {
        reply = realizeBlunderOrTrap(brief);
    }
    // 8a2. Explicit threat question ("What is Black threatening after Qd8?") ALWAYS leads with nullMoveThreat.summary!
    else if (isThreatQuestionR && causal?.nullMoveThreat?.summary) {
        let threatSum = stripEngineJargon(String(causal.nullMoveThreat.summary).trim());
        const oppSideWordR = me === 'w' ? 'Black' : 'White';
        const delivM = threatSum.match(/^(White|Black)\s+delivers\s+immediate\s+(?:back-rank\s+)?checkmate\s*\(([^)]+)\)/i);
        let formattedThreat;
        if (delivM) {
            formattedThreat = `Watch out — ${delivM[1]} threatens checkmate in one with ${stripLeadingDots(delivM[2])} if you don't stop it.`;
        } else if (new RegExp(`^${oppSideWordR}\\s+(?:plays|replies)\\s+`, 'i').test(threatSum)) {
            formattedThreat = threatSum.replace(new RegExp(`^${oppSideWordR}\\s+(?:plays|replies)\\s+`, 'i'), `${oppSideWordR} threatens `);
        } else if (new RegExp(`^${oppSideWordR}\\s+threatens\\s+`, 'i').test(threatSum)) {
            formattedThreat = `Watch out — ${threatSum}`;
        } else {
            formattedThreat = `Watch out — ${lowercaseLead(threatSum)}`;
        }
        const bestSanR = !shouldHideMoves(brief.revealPolicy) && causal?.bestMove?.san && (!curBoardR || curBoardR.turn() === me)
            ? stripLeadingDots(causal.bestMove.san)
            : '';
        reply = bestSanR
            ? `${formattedThreat.replace(/[.!?]*$/, '.')} ${bestSanR} handles the threat cleanly.`
            : formattedThreat;
    }
    // 8a3. Conceptual outpost trade-off follow-up ("If they trade it off, was all that setup wasted?")
    else if (isOutpostTradeWastedQR && (reply = realizeThematicQuestion(brief, fen, me, q))) {
        // answered directly above with classic pawn-wedge / open-file strategic payoff
    }
    // 8b. High-signal verified motifs (skewer, overload, discoveredAttack, enemyRelativePins, knightOutpost) — crystal-clear hint-first or direct!
    else if (
        !brief.isAutomatic
        && !effCfR
        && (playedByOpponentR || !['blunder', 'mistake', 'inaccuracy'].includes(causal?.verdict))
        && !(primaryConcept && primaryConcept.priority >= 88 && primaryConcept.id !== 'passive_piece_improvement')
        && (
            (!topic?.pivotDetected && (
                causal?.bestMove?.skewer
                || causal?.bestMove?.overload
                || causal?.bestMove?.discoveredAttack
                || (Array.isArray(causal?.enemyRelativePins) && causal.enemyRelativePins.length > 0)
            ))
            || ((causal?.knightOutpost || causal?.bestMove?.knightOutpost) && (!topic?.pivotDetected || topic?.focusPiece?.type === 'n'))
        )
    ) {
        const hideMoves = shouldHideMoves(brief.revealPolicy);
        if (!topic?.pivotDetected && causal?.bestMove?.skewer) {
            reply = extractMotifFact(causal.bestMove.skewer, { hidePlayerMove: hideMoves, kind: 'skewer' });
        } else if (!topic?.pivotDetected && causal?.bestMove?.overload) {
            reply = extractMotifFact(causal.bestMove.overload, { hidePlayerMove: hideMoves, kind: 'overload' });
        } else if (!topic?.pivotDetected && causal?.bestMove?.discoveredAttack) {
            reply = extractMotifFact(causal.bestMove.discoveredAttack, { hidePlayerMove: hideMoves, kind: 'discoveredAttack' });
        } else if (!topic?.pivotDetected && Array.isArray(causal?.enemyRelativePins) && causal.enemyRelativePins.length > 0) {
            const pin = causal.enemyRelativePins[0];
            if (hideMoves && pin && typeof pin === 'object' && pin.pinned && pin.behind && pin.pinner) {
                const pinnedName = PIECE_WORD_BY_TYPE[pin.pinnedType] || 'piece';
                const behindName = PIECE_WORD_BY_TYPE[pin.behindType] || 'piece';
                const pinnerName = PIECE_WORD_BY_TYPE[pin.pinnerType] || 'piece';
                reply = `Look closely at their pinned ${pinnedName} on ${pin.pinned} — it's tied down to their ${behindName} on ${pin.behind} by your ${pinnerName} on ${pin.pinner}, which gives you a tactical opportunity.`;
            } else {
                reply = formatEnemyRelativePinFact(pin, me);
            }
        } else {
            reply = extractMotifFact(causal?.knightOutpost || causal?.bestMove?.knightOutpost, { hidePlayerMove: hideMoves, kind: 'knightOutpost' });
        }
    }
    // 8c. High-signal Strategic Concepts, Imbalances, Endgames & Beginner Rules (priority >= 70, excluding generic passive_piece_improvement)
    //     NEVER blocked by a narrow hardcoded allowlist and NEVER overridden by bare topicPieceAnalysis tautologies!
    else if (
        !brief.isAutomatic
        && primaryConcept
        && primaryConcept.priority >= 70
        && primaryConcept.id !== 'passive_piece_improvement'
        && (playedByOpponentR || !['blunder', 'mistake', 'inaccuracy'].includes(causal?.verdict))
        && !topic?.pivotDetected
        && !explicitStrategicQ
        && !(
            (brief.revealPolicy === 'direct' || topic?.intent === 'ask_for_move')
            && primaryConcept.id !== 'dark_square_weaknesses_mate'
            && causal?.bestMove?.san
            && (
                (causal.verifiedFacts || []).some(f => f.includes(stripLeadingDots(causal.bestMove.san)) && /\b(?:forks?|checkmate|mate)\b/i.test(f))
                || Boolean(causal.bestMove.fork?.targets?.length >= 3)
            )
        )
    ) {
        reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
    }
    // 9. Explicit strategic pivot (weak squares, endgame transition, d-file vs queenside, rook lift, pawn storm, castle long, IQP)
    else if (explicitStrategicQ && (reply = realizeThematicQuestion(brief, fen, me, q))) {
        // answered directly above
    }
    // 9b. Anti-Fixation Pivot / Specific Piece Question
    //     NEVER hijack binary choice or strategic plan questions ("Should I reinforce my knight or start opening lines right now?")!
    else if (
        !brief.isAutomatic
        && causal?.topicPieceAnalysis?.exists
        && (topic?.intent === 'piece_question' || topic?.pivotDetected || (!topic && (brief.steering?.primaryFocus?.piece || causal.topicPieceAnalysis.exists)))
        && !/\b(?:should\s+i|or\s+(?:start|open|attack|trade|push|castle|defend)|how\s+do\s+i)\b/i.test(q)
    ) {
        reply = realizePieceTopic(causal.topicPieceAnalysis, brief);
    }
    // 10. Board-grounded Thematic / Plan / Trade / Rook / Pawn-Break / Counterplay Question (Anti-Fixation safe!)
    else if (isThematicPivot && (reply = realizeThematicQuestion(brief, fen, me, q))) {
        // answered directly above
    }
    // 11. Clutch comeback
    else if (emotionState === 'clutch_comeback') {
        reply = realizeClutchComeback(brief);
    }
    // 12. Causal Blunder / Mistake / Trap (ONLY when player moved! NEVER evaluate opponent's lastMove as player's blunder!)
    else if (!playedByOpponentR && causal?.verdict && ['blunder', 'mistake', 'inaccuracy'].includes(causal.verdict)) {
        reply = realizeBlunderOrTrap(brief);
    }
    // 13. Direct move reveal requested (ONLY when isPlayerTurnR! NEVER recommend opponent's move!)
    else if ((brief.revealPolicy === 'direct' || topic?.intent === 'ask_for_move') && isPlayerTurnR && effPlayerBestMoveR?.san) {
        const bestSan = stripLeadingDots(effPlayerBestMoveR.san);
        const forkObj13 = causal?.bestMove?.fork || effPlayerBestMoveR?.fork || null;
        const forkTargets13 = forkObj13 && typeof forkObj13 === 'object'
            ? (Array.isArray(forkObj13.targets) && forkObj13.targets.length >= 2
                ? forkObj13.targets
                : [forkObj13.t1, forkObj13.t2, forkObj13.t3].filter(Boolean))
            : [];
        const forkFact = (causal?.verifiedFacts || []).find(f => f.includes(bestSan) && /\bforks?\b/i.test(f));
        const rawBestReason = effPlayerBestMoveR.reason ? stripEngineJargon(String(effPlayerBestMoveR.reason).trim()).replace(/\.$/, '') : '';
        const bestReason = rawBestReason && !isBarePvDump(rawBestReason) ? rawBestReason : '';
        const purpose = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand });
        if (forkTargets13.length >= 3) {
            const hasRoyalTriple = forkTargets13.some(t => t.type === 'k')
                && forkTargets13.some(t => t.type === 'q')
                && forkTargets13.some(t => t.type === 'r');
            const targetListStr = formatForkTargetsList(forkTargets13);
            const forkLabel = hasRoyalTriple ? 'a royal family fork' : 'a triple family fork';
            const bestWon13 = forkTargets13.find(t => t.type === 'q') || forkTargets13.find(t => t.type !== 'k');
            const winTail = bestWon13 ? `, winning their ${PIECE_WORD_BY_TYPE[bestWon13.type]}` : '';
            reply = `Play ${bestSan} — ${forkLabel} hitting their ${targetListStr} all at once${winTail}!`;
        } else if (forkFact) {
            const detail = forkFact.replace(new RegExp(`^${escapeRx(bestSan)}\\s*`, 'i'), '').replace(/[.!?]*$/, '!');
            reply = `Play ${bestSan} — it ${detail}`;
        } else if (bestReason) {
            reply = `Play ${bestSan} — ${lowercaseLead(bestReason)}.`;
        } else if (purpose) {
            reply = purpose.replace(/^Best move\s+/i, 'Play ').replace(/:\s*/, ' — it ');
        } else {
            const principle = brief.pedagogy?.principle || 'keeps your pieces active and coordinated.';
            reply = `Play ${bestSan} here—${principle[0].toLowerCase()}${principle.slice(1)}`;
        }
        if (!brief.isAutomatic && wordCount(reply) <= 26) {
            const isMateDefDir = isMateDefenseContext({
                board: curBoardR,
                me,
                activeForcedMate: activeForcedMateR,
                causal,
                bestMove: effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null
            });
            const habitDir = eloCalibratedHabit(brief.pedagogy?.eloBand, isMateDefDir ? 'mate_defense' : 'general', { ...habitCtxR, existingText: reply, oppThreatensMate: isMateDefDir });
            if (habitDir && !isNearDuplicateSentence(habitDir, reply)) {
                const leadDone = /[.!?]$/.test(reply) ? reply : `${reply}.`;
                reply = `${leadDone} ${habitDir}`;
            }
        }
    }
    // 13b. Opponent-turn chat checkpoint (stm !== playerColor): evaluate player's last move + opponent's expected reply, NEVER tell player to play opponent's move!
    else if (!brief.isAutomatic && !isPlayerTurnR && !opponentMoved) {
        const oppSideLbl = me === 'w' ? 'Black' : 'White';
        const oppReplySan = brief.opponentExpectedReply?.san ? stripLeadingDots(brief.opponentExpectedReply.san) : '';
        const followUpSan = brief.opponentTurnFollowUpSan ? stripLeadingDots(brief.opponentTurnFollowUpSan) : '';
        const playedSanNote = playedByPlayerR && resolvedPlayedMoveR?.san ? ` after ${stripLeadingDots(resolvedPlayedMoveR.san)}` : '';
        const habitOppTurn = eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', habitCtxR);
        if (shouldHideMoves(brief.revealPolicy)) {
            reply = `It's ${oppSideLbl}'s turn right now${playedSanNote}. Watch for their sharpest forcing check or capture first.`;
        } else if (oppReplySan && followUpSan) {
            reply = `It's ${oppSideLbl}'s turn right now${playedSanNote}. Expect ${oppSideLbl} to consider ${oppReplySan}, and you can follow up with ${followUpSan}.`;
        } else if (oppReplySan) {
            reply = `It's ${oppSideLbl}'s turn right now${playedSanNote}. Watch for ${oppReplySan} as their strongest reply. ${habitOppTurn}`;
        } else {
            reply = `It's ${oppSideLbl}'s turn right now${playedSanNote}. Watch what their next move threatens first. ${habitOppTurn}`;
        }
    }
    // 14. Real Unanswered Opponent Threat
    else if (causal?.nullMoveThreat?.isRealThreat && causal.nullMoveThreat.summary) {
        const threat = lowercaseLead(causal.nullMoveThreat.summary);
        const bestSan = isPlayerTurnR && effPlayerBestMoveR?.san ? stripLeadingDots(effPlayerBestMoveR.san) : '';
        if (brief.isAutomatic) {
            const deixis = brief.deixisRef || 'that move';
            reply = `Watch out—after ${deixis}, if you leave this alone, ${threat}`;
        } else if (!shouldHideMoves(brief.revealPolicy) && bestSan) {
            reply = `Watch out—if you ignore it, ${threat} ${bestSan} deals with the threat cleanly.`;
        } else {
            reply = `Watch out—if you ignore it, ${threat} Look for a developing piece move that covers that threat first.`;
        }
        if (brief.gameArcLine && wordCount(reply) < 28) {
            reply += ` ${brief.gameArcLine}`;
        }
    }
    // 15. Automatic reaction on a solid/arc/phase-transition move (crisp, varied, zero em-dashes, zero vague textbook filler)
    else if (brief.isAutomatic) {
        const deixis = brief.deixisRef || 'that move';
        const capDeixis = deixis[0].toUpperCase() + deixis.slice(1);
        if (brief.gameArcLine) {
            reply = `${capDeixis} keeps things moving. ${brief.gameArcLine}`;
        } else if (brief.isOpponentMove || brief.playedByOpponent) {
            reply = /castl/i.test(deixis)
                ? 'They castled to safety, position is calm.'
                : 'Quiet move from them, nothing urgent right now.';
        } else {
            reply = pickFreshAutoPhrase(STEADY_PLAYER_AUTO_ALERTS, brief, fen);
        }
    }
    // 16. General hint / plan / coaching question
    else {
        const thematic = realizeThematicQuestion(brief, fen, me, q);
        if (thematic) {
            reply = thematic;
        } else if (primaryConcept && primaryConcept.priority >= 70) {
            reply = formatConceptWithHabit(primaryConcept, conceptFmtOpts);
        } else {
            const parts = [];
            const firstFact = (brief.causalFacts || []).find(f => f && !isBarePvDump(f) && !RAW_INTERNAL_FACT_RX.test(String(f).trim())) || '';
            const hideMovesGen = shouldHideMoves(brief.revealPolicy);
            if (brief.gameArcLine) {
                parts.push(brief.gameArcLine);
            } else if (isPlayerTurnR && effPlayerBestMoveR?.san && !hideMovesGen) {
                const bestSanGen = stripLeadingDots(effPlayerBestMoveR.san);
                const purposeGen = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand });
                const moveSent = purposeGen
                    ? purposeGen.replace(/^Best move\s+/i, 'Play ').replace(/:\s*/, ' — it ')
                    : `Play ${bestSanGen} to improve your piece coordination cleanly.`;
                const habitGen = eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', { ...habitCtxR, existingText: moveSent });
                parts.push(habitGen && !isNearDuplicateSentence(habitGen, moveSent) ? `${moveSent} ${habitGen}` : moveSent);
            } else if (isPlayerTurnR && effPlayerBestMoveR?.san && hideMovesGen) {
                const hintPurpose = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: true, eloBand: brief.pedagogy?.eloBand });
                if (hintPurpose) {
                    const habitGenH = eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', { ...habitCtxR, existingText: hintPurpose });
                    parts.push(habitGenH && !isNearDuplicateSentence(habitGenH, hintPurpose) ? `${hintPurpose} ${habitGenH}` : hintPurpose);
                } else if (firstFact) {
                    parts.push(firstFact);
                } else {
                    parts.push(eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', habitCtxR));
                }
            } else if (firstFact) {
                parts.push(firstFact);
            } else if (brief.pedagogy?.principle) {
                parts.push(brief.pedagogy.principle);
            } else {
                parts.push(eloCalibratedHabit(brief.pedagogy?.eloBand, 'general', habitCtxR));
            }
            reply = parts.join(' ');
        }
    }

    // Real-Time Pillar 1 post-fusion: append clock habit note with exact clock minutes (never lose overthinking/blitzing/recapture/crossroads guidance!)
    if (clockCoaching?.note
        && (clockCoaching.type === 'blitzing_with_ample_time'
            || (!brief.isAutomatic && ['sharp_crossroads_pause', 'opening_overthinking', 'forced_recapture_time_waste'].includes(clockCoaching.type)))
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'composure_reset'].includes(emotionState)) {
        const concreteClockNote = formatClockNoteWithMinutes(clockCoaching, brief.clockContext);
        if (concreteClockNote && !isNearDuplicateSentence(concreteClockNote, reply)) {
            reply = `${reply.replace(/[.!?]*$/, '.')} ${concreteClockNote}`;
        }
    }

    // Ensure narrative-cause questions always surface the earlier GAME_ARC cause in Tier-3 realizations
    if (brief.requiresGameArc && brief.gameArcLine && !replyHasGameArcCause(reply, brief.gameArcLine) && !isNearDuplicateSentence(brief.gameArcLine, reply)) {
        reply = `${brief.gameArcLine} ${reply}`;
    }

    // Weave verified pinnedDefenderOnTarget on tactical sacrifices / Turn-2 recapture questions (e.g., pinned bishop cannot capture sacrificed rook)
    if (!brief.isAutomatic && !['tilt_spiral', 'time_trouble', 'cognitive_overload'].includes(emotionState) && !PLAIN_ENGLISH_REQ_RX.test(q)) {
        const pinnedDefTurn = resolvePinnedDefenderForReply(effCfR, brief, q);
        if (pinnedDefTurn && (effCfR?.isTacticalSacrifice || followUpDepth >= 2 || /\b(?:hang|hangs|hanging|capture|take|takes|recapture|illegal|pinned|pin|sacrifice|sac)\b/i.test(q))) {
            reply = weavePinnedDefenderExplanation(reply, pinnedDefTurn, {
                sacSan: effCfR?.askedSan || effPlayerBestMoveR?.san || brief.bestMove?.san || '',
                fen,
                me
            });
        }
    }

    // Turn-2+ "Why?" depth progression: add one concrete deeper causal/principle sentence instead of repeating Turn 1
    const hasSecondTurnDepth = Boolean(brief.secondTurnDepthText);
    if (!brief.isAutomatic
        && (followUpDepth >= 2 || hasSecondTurnDepth)
        && !['tilt_spiral', 'time_trouble', 'cognitive_overload'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && wordCount(reply) < (hasSecondTurnDepth ? 36 : 28)) {
        const depthLow = hasSecondTurnDepth ? brief.secondTurnDepthText.toLowerCase() : '';
        const replyLow = reply.toLowerCase();
        const depthAlreadyIncluded = hasSecondTurnDepth && (
            replyLow.includes(depthLow.slice(0, 24))
            || (depthLow.length >= 24 && replyLow.includes(depthLow.slice(-24)))
            || isNearDuplicateSentence(brief.secondTurnDepthText, reply)
        );
        const explicitDepth = hasSecondTurnDepth && !depthAlreadyIncluded
            ? brief.secondTurnDepthText
            : '';
        const deeperFact = explicitDepth || (brief.causalFacts || []).slice(1).find(f => {
            if (!f || /^Refutation:/i.test(f) || isBarePvDump(f) || RAW_INTERNAL_FACT_RX.test(String(f).trim())) return false;
            return !isNearDuplicateSentence(f, reply);
        });
        const deeperLine = deeperFact || (brief.pedagogy?.principle && !isNearDuplicateSentence(brief.pedagogy.principle, reply)
            ? brief.pedagogy.principle
            : '');
        if (deeperLine && !isNearDuplicateSentence(deeperLine, reply)) {
            reply = `${reply.replace(/[.!?]*$/, '.')} ${deeperLine}`;
        }
    }

    // Turn-2+ anti-verbatim-repeat deepening: never repeat Turn 1 word-for-word (or same opening sentence) on a follow-up turn!
    if (!brief.isAutomatic
        && prevRepliesR.length > 0
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'composure_reset', 'excited_breakthrough'].includes(emotionState)
        && (emotionState !== 'cognitive_overload' || /^\s*why\s*\?*\s*$/i.test(q))
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && !causal?.rayChecks?.length
        && isVerbatimRepeatOfRecent(reply, prevRepliesR)) {
        const deepened = buildFollowUpDeepeningReply({
            reply,
            brief,
            fen,
            me,
            q,
            primaryConcept: ignoreFakeThreatR || primaryConcept,
            effPlayerBestMoveR,
            curBoardR,
            causal,
            habitCtxR,
            prevRepliesR,
            hideMoves: shouldHideMoves(brief.revealPolicy)
        });
        if (deepened && deepened !== reply) {
            reply = deepened;
        }
    }

    const cfVerdictGoodR = Boolean(
        effCfR
        && !effCfR.allowsMateIn1
        && ['strong', 'solid', 'winning_tactic', 'good', 'best', 'excellent'].includes(String(effCfR.verdict || '').toLowerCase())
    );
    const replyValidatedGoodCandidateR = Boolean(
        cfVerdictGoodR
        || /\b(?:works\s+(?:well|cleanly)|actually\s+works\s+well|is\s+(?:a\s+)?(?:strong|solid|great|good|winning)\s+(?:move|option|choice|idea|continuation))\b/i.test(reply)
    );

    // Direct-question concrete move + verified purpose + Elo habit guarantee (v15/v16/v17)
    // Never fall back to bare generic proverbs ("Before launching your own plan, pause and ask...") when effPlayerBestMoveR.san exists!
    const isGenericProverbReplyR = /\bbefore\s+launching\s+your\s+own\s+plan\b|\bpause\s+and\s+ask\s+what\s+your\s+opponent\s+wants\b|\bshuffling\s+pieces\s+back\s+and\s+forth\b/i.test(reply);
    if (!brief.isAutomatic
        && (brief.revealPolicy === 'direct' || (brief.revealPolicy !== 'hint' && isGenericProverbReplyR) || !shouldHideMoves(brief.revealPolicy))
        && isPlayerTurnR
        && curBoardR
        && effPlayerBestMoveR?.san
        && !CONCEPT_DEF_ONLY_RX.test(q)
        && !isOutpostTradeWastedQR
        && !causal?.rayChecks?.length
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'composure_reset', 'cognitive_overload', 'excited_breakthrough'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && !brief.emotional?.resignNote
        && brief.emotional?.resignGuidance !== 'honest_realism') {
        const myLegalSansR = getCachedVerboseMovesForBoard(curBoardR).map(m => m.san.replace(/[+#!?]+$/g, ''));
        const hasAnyLegalSanInReply = myLegalSansR.some(s =>
            new RegExp(`(?<![A-Za-z0-9])${escapeRx(s)}[+#]?(?![A-Za-z0-9])`).test(reply)
        );
        const { blockedSquares: blockedSqsR } = buildDemotedSets(brief.steering, brief.steering?.primaryFocus?.square || null, effCfR?.askedSan || null);
        const bestSanCleanR = stripLeadingDots(effPlayerBestMoveR.san);
        const bestDestSqR = effPlayerBestMoveR.uci?.length >= 4 ? effPlayerBestMoveR.uci.slice(2, 4).toLowerCase() : '';
        const bestTouchesDemoted = Boolean(bestDestSqR && blockedSqsR.has(bestDestSqR));
        const shouldAnchorMove = (brief.revealPolicy === 'direct' && (!hasAnyLegalSanInReply || isBarePvDump(reply)))
            || (isGenericProverbReplyR && !hasAnyLegalSanInReply);
        if (shouldAnchorMove && !bestTouchesDemoted && !replyValidatedGoodCandidateR) {
            const purposeR = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: false, eloBand: brief.pedagogy?.eloBand });
            const rawBestReasonR = effPlayerBestMoveR.reason ? stripEngineJargon(String(effPlayerBestMoveR.reason).trim()).replace(/\.$/, '') : '';
            const bestReasonR = rawBestReasonR && !isBarePvDump(rawBestReasonR) ? rawBestReasonR : '';
            const moveClause = bestReasonR
                ? `Play ${bestSanCleanR} — ${lowercaseLead(bestReasonR)}.`
                : (purposeR
                    ? purposeR.replace(/^Best move\s+/i, 'Play ').replace(/:\s*/, ' — it ')
                    : `Play ${bestSanCleanR} to improve your piece activity cleanly.`);
            const isMateDefenseAnchor = isMateDefenseContext({
                board: curBoardR,
                me,
                activeForcedMate: activeForcedMateR,
                causal,
                cf: effCfR,
                bestMove: effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null
            });
            const habitKind = isMateDefenseAnchor ? 'mate_defense'
                : /rescues your attacked|retreats/i.test(moveClause) ? 'rescue'
                : /wins their|trades on/i.test(moveClause) ? 'capture'
                : 'general';
            const habitR = eloCalibratedHabit(brief.pedagogy?.eloBand, habitKind, { ...habitCtxR, existingText: `${reply} ${moveClause}`, oppThreatensMate: isMateDefenseAnchor });
            const isVagueBoilerplate = isBarePvDump(reply) || isGenericProverbReplyR || (wordCount(reply) <= 16
                && /\b(?:focus\s+on\s+developing|keep\s+your\s+pieces\s+active|check\s+(?:their|what\s+their)|improve\s+your\s+(?:least\s+active|quietest)\s+piece|stay\s+alert|keep\s+your\s+pieces\s+coordinated)\b/i.test(reply));
            if (!reply || isVagueBoilerplate) {
                reply = habitR && !isNearDuplicateSentence(habitR, moveClause) ? `${moveClause} ${habitR}` : moveClause;
            } else {
                const needHabit = wordCount(reply) < 18 && habitR && !isNearDuplicateSentence(habitR, `${reply} ${moveClause}`);
                reply = `${reply.replace(/[.!?]*$/, '.')} ${moveClause}${needHabit ? ` ${habitR}` : ''}`;
            }
        }
    }

    // Short-fragment enrichment guard: never return a cryptic <25-word fragment on a strategic/tactical player question when a verified bestMove exists!
    if (!brief.isAutomatic
        && wordCount(reply) < 25
        && isPlayerTurnR
        && curBoardR
        && effPlayerBestMoveR?.san
        && !CONCEPT_DEF_ONLY_RX.test(q)
        && !isOutpostTradeWastedQR
        && !causal?.rayChecks?.length
        && !['tilt_spiral', 'time_trouble', 'session_tilt_rage_queue', 'composure_reset', 'cognitive_overload', 'excited_breakthrough', 'shocking_blunder', 'clutch_comeback'].includes(emotionState)
        && !PLAIN_ENGLISH_REQ_RX.test(q)
        && !brief.emotional?.resignNote
        && brief.emotional?.resignGuidance !== 'honest_realism') {
        const hideMovesFrag = shouldHideMoves(brief.revealPolicy);
        const bestSanFrag = stripLeadingDots(effPlayerBestMoveR.san);
        const bestNormFrag = bestSanFrag.replace(/[+#!?]+$/g, '');
        const { blockedSquares: blockedSqsFrag } = buildDemotedSets(brief.steering, brief.steering?.primaryFocus?.square || null, effCfR?.askedSan || null);
        const bestDestFrag = effPlayerBestMoveR.uci?.length >= 4 ? effPlayerBestMoveR.uci.slice(2, 4).toLowerCase() : '';
        const bestTouchesDemotedFrag = Boolean(bestDestFrag && blockedSqsFrag.has(bestDestFrag));
        const replyHasBestSan = bestNormFrag && new RegExp(`(?<![A-Za-z0-9])${escapeRx(bestNormFrag)}[+#!?]?(?![A-Za-z0-9])`).test(reply);
        if (!bestTouchesDemotedFrag && (!replyHasBestSan || hideMovesFrag)) {
            const purposeFrag = describeBestMovePurpose(fen, me, effPlayerBestMoveR, { hidePlayerMove: hideMovesFrag, eloBand: brief.pedagogy?.eloBand });
            const rawBestReasonFrag = !hideMovesFrag && effPlayerBestMoveR.reason
                ? stripEngineJargon(String(effPlayerBestMoveR.reason).trim()).replace(/\.$/, '')
                : '';
            const bestReasonFrag = rawBestReasonFrag && !isBarePvDump(rawBestReasonFrag) ? rawBestReasonFrag : '';
            const moveNoteFrag = hideMovesFrag
                ? (purposeFrag || '')
                : (replyValidatedGoodCandidateR
                    ? formatAlternativeOptionClause(bestSanFrag, bestReasonFrag, purposeFrag)
                    : (bestReasonFrag
                        ? `Play ${bestSanFrag} — ${lowercaseLead(bestReasonFrag)}.`
                        : (purposeFrag ? purposeFrag.replace(/^Best move\s+/i, 'Play ').replace(/:\s*/, ' — it ') : `Play ${bestSanFrag} to keep your pieces active and coordinated.`)));
            if (moveNoteFrag && !isNearDuplicateSentence(moveNoteFrag, reply) && !(hideMovesFrag && (replyHasBestSan || replyValidatedGoodCandidateR))) {
                reply = `${reply.replace(/[.!?]*$/, '.')} ${moveNoteFrag}`;
            }
        }
        if (wordCount(reply) < 25) {
            const isMateDefFrag = isMateDefenseContext({
                board: curBoardR,
                me,
                activeForcedMate: activeForcedMateR,
                causal,
                cf: effCfR,
                bestMove: effPlayerBestMoveR || brief.bestMove || causal?.bestMove || null
            });
            const fragHab = eloCalibratedHabit(brief.pedagogy?.eloBand, isMateDefFrag ? 'mate_defense' : 'general', {
                ...habitCtxR,
                existingText: reply,
                oppThreatensMate: isMateDefFrag
            });
            if (fragHab && !isNearDuplicateSentence(fragHab, reply)) {
                reply = `${reply.replace(/[.!?]*$/, '.')} ${fragHab}`;
            }
        }
    }

    // Eliminate bare "Your move <SAN>" casing glitches in non-debrief realizations
    if (!brief.isDebrief && /\byour\s+move\s+(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)/i.test(reply)) {
        const deixisCleanR = brief.deixisRef || 'that move';
        reply = reply.replace(
            /\b(Y|y)our\s+move\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8][+#]?|[a-h][1-8][+#]?)\b/g,
            (_, leadCase, sanTok) => {
                if (brief.isAutomatic) {
                    return leadCase === 'Y' ? (deixisCleanR[0].toUpperCase() + deixisCleanR.slice(1)) : deixisCleanR;
                }
                return sanTok;
            }
        );
    }

    // Equal defended trade language sanitization (never call equal defended Bxf3 "grabs/wins your knight"!)
    if (curBoardR) {
        reply = sanitizeEqualTradeLanguage(reply, curBoardR, me);
        if (/\bconnect(?:s|ing)?\s+(?:your|the)\s+rooks\b/i.test(reply) && /\b(?:O-O-O|O-O|castl(?:e|es|ed|ing))\b/i.test(reply)) {
            const castleKindSan = /\b(?:O-O-O|queenside|long)\b/i.test(reply) ? 'O-O-O' : 'O-O';
            const { connected } = backRankRookBlockersAfterCastling(curBoardR, me, castleKindSan);
            if (!connected && !areRooksConnectedNow(curBoardR, me)) {
                reply = reply
                    .replace(/\bconnects\s+(?:your|the)\s+rooks\b/gi, 'activates your rook')
                    .replace(/\bconnecting\s+(?:your|the)\s+rooks\b/gi, 'activating your rook')
                    .replace(/\bconnect\s+(?:your|the)\s+rooks\b/gi, 'activate your rook');
            }
        }
    }

    // Phantom "again" / "still threatening" suppression when NO prior coach messages exist in this game
    if (brief.hasPriorCoachMessage === false) {
        reply = reply
            .replace(/\b(?:is|are)\s+still\s+threatening\b/gi, 'threatens')
            .replace(/\bstill\s+threatening\b/gi, 'threatening')
            .replace(/\bwatch\s+out\s+again\b/gi, 'watch out')
            .replace(/\bonce\s+again\s+/gi, '')
            .replace(/\b(threaten(?:s|ing)?\b[^.!?]{0,40})\s+again\b/gi, '$1');
    }

    // Sub-1000 & under-1150 Elo jargon hygiene: never emit "luft", "prophylactic", "prophylaxis", "half-move", or "top engine choice"
    if (isSub1000Elo(brief.pedagogy?.eloBand)) {
        reply = reply.replace(/\bluft\b/gi, 'breathing room');
    }
    if (isUnder1150Elo({}, brief) && !/\bprophylax(?:is|tic)\b/i.test(q)) {
        reply = reply
            .replace(/\bprophylactic\b/gi, 'preventive')
            .replace(/\bprophylaxis\b/gi, 'stopping their plan first')
            .replace(/\bhalf-moves?\b/gi, 'moves')
            .replace(/\btop\s+engine\s+choice\b/gi, 'strongest move');
    }

    // Apply Hint-First restraint ONLY when revealPolicy === 'hint' (NEVER on 'direct' or 'clarify'!)
    if (brief.revealPolicy === 'hint' && !(isEarlyQueenFrustrationR && eqThreatSanR)) {
        reply = enforceHintRestraint(reply, brief, { fen, playerColor: me });
    }
    if (!brief.isAutomatic && (PLAIN_ENGLISH_REQ_RX.test(q) || emotionState === 'cognitive_overload')) {
        reply = translateSanToPlainEnglish(reply);
    }
    reply = deduplicateReplySentences(reply);
    reply = cleanHumanSpeech(reply);
    reply = deduplicateReplySentences(reply);

    if (typeof composeWarmCoachingReply === 'function') {
        const warmComposed = composeWarmCoachingReply(reply, brief, { fen, playerColor: me, question: q });
        if (typeof warmComposed === 'string' && warmComposed.trim()) {
            reply = warmComposed.trim();
        }
    }

    // Elo >= 1000 register calibration (catches upstream concepts & Socratic sparks after composer too)
    reply = calibrateEloRegister(reply, brief.pedagogy?.eloBand, brief);
    // Strip redundant self-answering trailing Socratic question (e.g. zwischenzug "Quick check: before an automatic recapture...")
    reply = stripSelfAnsweringTrailingQuestion(reply);

    // Final tilt_spiral / time_trouble hard length guarantee (<= 16 words & zero '?' for time_trouble; <= 18 words for tilt_spiral)
    if (emotionState === 'time_trouble' && !isEarlyQueenFrustrationR) {
        reply = reply.replace(/\?/g, '.');
        if (wordCount(reply) > 16) {
            reply = capWords(reply, 16);
        }
    } else if (emotionState === 'tilt_spiral' && !isEarlyQueenFrustrationR && wordCount(reply) > 18) {
        reply = capWords(reply, 16);
    }

    // Directly acknowledge board-visibility meta-questions ("Can't you see the board?", "Are you blind?")
    // so Pena confirms it sees the position instead of ignoring what the player asked.
    if (!brief.isAutomatic && /\b(?:(?:can(?:'?t|not)?|do(?:n'?t)?|are)\s+you\s+(?:even\s+|actually\s+)?(?:see|look(?:ing)?\s+at|read(?:ing)?|watch(?:ing)?)\s+(?:the\s+|my\s+|this\s+|current\s+)?(?:board|position|game|chessboard)|are\s+you\s+blind)\b/i.test(q)
        && !/^\s*(?:yes|yeah|yep|i\s+can\s+see)\b/i.test(reply)) {
        reply = `Yes, I can see the board. ${reply}`;
    }

    // Safety check against board-inventory dump / repetition loop / banned macros
    if (!reply || detectRepetitionOrDump(reply).detected || CANNED_MACRO_RX.test(reply)) {
        reply = 'Focus on what their last move threatens first, then improve your quietest piece.';
    }

    return reply;
}

// --- Shared Production Post-Generation Audit Guard ---

const AUDIT_PRAISE_RX = /\b(?:good\s+(?:move|idea|choice|capture|find|attempt|try)|great\s+(?:move|idea|find)|strong\s+(?:move|idea)|smart\s+(?:move|idea)|solid\s+(?:move|idea)|nice\s+(?:move|find|capture)|excellent\s+(?:move|find)|works\s+well|free\s+(?:pawn|knight|bishop|rook|queen|piece))\b/i;
const AUDIT_NEGATION_RX = /\b(?:not|never|isn't|is\s+not|wasn't|was\s+not|no|avoid|bad|blunder|mistake|loses|drops|hangs|trapped|poisoned|defended)\b/i;
const AUDIT_HARD_TRUTH_CODES = new Set([
    'TACTICAL_BLUNDER',
    'ILLEGAL_MOVE',
    'WRONG_PIECE',
    'HALLUCINATED_CAPTURE',
    'ILLEGAL_KNIGHT_ROUTE',
    'PHANTOM_QUEEN_TRADE',
    'FALSE_FILE_OPEN'
]);
const DEST_VERB_LEAD_RX = /\b(?:put|place|bring|get|land|plant|post|keep|drop|park|reroute|route|transfer|maneuver|develop|move|step|jump|send|swing|slide|lift|aim|getting|putting|placing|landing|bringing|moving|routing|with\s+a)\s+(?:your\s+|their\s+|the\s+|a\s+|an\s+)?$/i;
const HYPOTHETICAL_SENT_RX = /\b(?:if|after|once|would|could|suppose|imagine|instead|lands?\s+on|moves?\s+to|goes?\s+to|jumps?\s+to|steps?\s+to)\b/i;
const VERB_NEGATION_LEAD_RX = /(?:\b(?:not|never|cannot|can't|don't|doesn't|does\s+not|isn't|is\s+not|aren't|are\s+not|haven't|hasn't|won't|will\s+not|no\s+longer)|[a-z]n't)\b/i;

const GAME_ARC_CAUSE_STEMS = [
    ['pawn', /\bpawns?\b/i],
    ['diagonal', /\bdiagonals?\b/i],
    ['shield', /\b(?:shield|shelter|cover)\b/i],
    ['shelter', /\b(?:shield|shelter|cover)\b/i],
    ['push', /\bpush(?:ed|ing|es)?\b/i],
    ['bishop', /\bbishops?\b/i],
    ['dark', /\bdark[- ]?squares?\b|\bdark\b/i],
    ['light', /\blight[- ]?squares?\b/i],
    ['fianchetto', /\bfianchetto(?:ed)?\b/i],
    ['trade', /\b(?:trad(?:e|ed|ing)|exchang(?:e|ed|ing)|swapp?(?:ed|ing)|gone)\b/i],
    ['queen', /\bqueens?\b/i],
    ['develop', /\b(?:develop(?:ed|ing|ment)?|undeveloped|back[- ]?rank)\b/i],
    ['tempo', /\b(?:tempo|tempi|time)\b/i],
    ['early', /\bearl(?:y|ier)\b/i],
    ['castl', /\b(?:castl(?:e|ed|ing)|uncastled)\b/i],
    ['center', /\b(?:center|central)\b/i],
    ['d-file', /\bd-?file\b/i],
    ['e-file', /\be-?file\b/i],
    ['open', /\bopen(?:ed|ing)?\b/i],
    ['seventh', /\b(?:seventh|7th)\b/i],
    ['7th', /\b(?:seventh|7th)\b/i]
];

function replyHasGameArcCause(reply = '', gameArcLine = '') {
    const arcRaw = String(gameArcLine || '').toLowerCase();
    const replyText = String(reply || '');
    if (!arcRaw || !replyText) return true;
    // Specific earlier-game root-cause checks (require the CAUSE, not just current-board symptoms like "dark squares" or "diagonal")
    if (/\b(?:f6|g5|f3|g4|f-\s+and\s+g-pawns?|f-\s*pawn|g-\s*pawn)\b/.test(arcRaw)) {
        return /\b(?:f6|g5|f3|g4|f-?\s*pawns?|g-?\s*pawns?|f-\s+and\s+g-|push(?:ed|ing)\s+(?:your\s+|the\s+)?(?:kingside\s+)?pawns?|pawns?\s+(?:in\s+front\s+of|shielding)\s+your\s+king)\b/i.test(replyText);
    }
    if (/\bbishop\b/.test(arcRaw) && /\b(?:trad|fianchetto|exchang|gave\s+up|lost)\b/.test(arcRaw)) {
        return /\b(?:bishop|fianchetto(?:ed)?|trad(?:e|ed|ing)|exchang(?:e|ed|ing)|swapp?(?:ed|ing)|gave\s+up)\b/i.test(replyText);
    }
    if (/\b(?:uncastled|castl(?:e|ed|ing))\b/.test(arcRaw)) {
        return /\b(?:castl(?:e|ed|ing)|uncastled)\b/i.test(replyText);
    }
    if (/\bqueen\b/.test(arcRaw) && /\b(?:early|earlier|develop|tempo)\b/.test(arcRaw)) {
        return /\b(?:early|earlier|develop(?:ed|ing|ment)?|undeveloped|tempo|tempi|moved\s+your\s+queen)\b/i.test(replyText);
    }
    const arcSquares = extractSquares(arcRaw);
    const matchers = [];
    for (const sq of arcSquares) {
        matchers.push(new RegExp(`(?<![a-z0-9])${escapeRx(sq)}(?![a-z0-9])`, 'i'));
    }
    for (const [stem, rx] of GAME_ARC_CAUSE_STEMS) {
        if (arcRaw.includes(stem)) matchers.push(rx);
    }
    if (!matchers.length) return true;
    return matchers.some(rx => rx.test(replyText));
}

function playSanOnCandidateBoards(rawSan, candidates = []) {
    const cleanSan = stripLeadingDots(String(rawSan || '')).replace(/[!?]+$/g, '').trim();
    const looseSan = cleanSan.replace(/[+#]+$/g, '');
    if (!looseSan) return null;
    for (const cand of candidates) {
        if (!cand?.board || !cand.moves?.length) continue;
        const match = cand.moves.find(m => m.san === cleanSan)
            || cand.moves.find(m => m.san.replace(/[+#]+$/g, '') === looseSan);
        if (!match) continue;
        const clone = safeBoardForBrief(cand.board.fen());
        if (!clone) continue;
        const played = clone.move({ from: match.from, to: match.to, promotion: match.promotion });
        if (played) return { afterBoard: clone, move: played };
    }
    return null;
}

function splitAuditSentences(text = '') {
    return String(text || '')
        .replace(/\b(\d+)\.\s*/g, '$1_DOT_ ')
        .split(/(?<=[.!?])\s+|\n+/)
        .map(s => s.replace(/_DOT_/g, '.').trim())
        .filter(Boolean);
}

function clauseLead(str = '', startIdx = 0, endIdx = 0) {
    const raw = String(str || '').slice(Math.max(0, startIdx), Math.max(0, endIdx));
    const lastSep = Math.max(
        raw.lastIndexOf('—'),
        raw.lastIndexOf('–'),
        raw.lastIndexOf(';'),
        raw.lastIndexOf(','),
        raw.lastIndexOf('.'),
        raw.lastIndexOf('!'),
        raw.lastIndexOf('?'),
        raw.lastIndexOf(':')
    );
    return lastSep >= 0 ? raw.slice(lastSep + 1) : raw;
}

/**
 * 6. Fast, zero-latency shared production validator used by BOTH app-worker.js AND run-eval.mjs.
 * Returns `{ ok, violations, correction }` where `correction` is a crisp 1-line retry directive.
 */
export function auditBriefReply(reply, {
    fen = '',
    beforeFen = '',
    playerColor = 'w',
    brief = null,
    causal = null,
    emotionalState = null,
    bestMoves = [],
    previousReplies = [],
    playerElo = null,
    studentElo = null,
    eloBand = ''
} = {}) {
    // Normalize curly quotes, apostrophes, and markdown bold so ASCII checks stay consistent.
    const clean = String(reply || '')
        .replace(/[\u2018\u2019\u02BC]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/\*\*/g, '')
        .trim();
    const violations = [];
    const push = (code, detail, fix) => violations.push({ code, detail, fix });

    if (!clean) {
        return {
            ok: false,
            violations: [{ code: 'EMPTY_REPLY', detail: 'Reply is empty.', fix: 'Give 1-2 short natural spoken sentences.' }],
            correction: 'Give 1-2 short natural spoken sentences.'
        };
    }

    const me = (playerColor || brief?.playerColor || 'w') === 'b' ? 'b' : 'w';
    const opp = me === 'w' ? 'b' : 'w';
    const effCausal = causal || brief?.causal || null;
    const effEmotion = emotionalState || brief?.emotional || null;
    const board = fen ? safeBoardForBrief(fen) : null;
    const beforeBoard = beforeFen ? safeBoardForBrief(beforeFen) : null;
    const sentences = splitAuditSentences(clean);

    // 0. Checkmate Terminal Guard: NEVER emit mid-game advice after checkmate!
    if (brief?.isCheckmate || (!brief?.isDebrief && (effCausal?.isCheckmate || (board && board.in_check() && board.in_checkmate())))) {
        if (!/\b(?:checkmate|mate)\b/i.test(clean)
            || /\b(?:keep\s+your\s+king\s+safe|keep\s+your\s+pieces?\s+active|focus\s+on\s+controlling|next\s+move|look\s+for\s+counterplay|develop\s+your|stay\s+alert\s+to\s+what\s+they\s+threaten|keep\s+(?:white|black)\s+under\s+pressure|tough\s+position)\b/i.test(clean)) {
            push(
                'CHECKMATE_MIDGAME_ADVICE',
                'Gave mid-game advice or missed checkmate after the game already ended in checkmate.',
                'Game is over by checkmate! Reply concisely ("Checkmate! Nice finish!" or "Checkmate — tough game, let\'s look at the key moment."), NEVER give mid-game advice!'
            );
        }
    }

    // 1. Markup, engine jargon leaks, repetition/inventory dump, canned macros, first-person POV
    if (/<\/?(?:think|analysis)\b|<\|[a-z_]+\|>/i.test(clean)) {
        push('MARKUP_LEAK', 'Leaked <think> or template markup.', 'Do NOT emit <think> or markup tokens.');
    }
    // v17 Guard 7a: RAW_METADATA_LEAK (reject raw internal pin/file metadata dumps & prompt labels)
    const rawMetadataLeakMatch = clean.match(
        /\bpin\s+on\s+[^.!?\n]{1,36}(?:->|→)\s*[^\s.!?,;]+|\b(?:half[- ]?open\s+file|open\s+file|closed\s+file|BOARD_LOCKS|MATERIAL_FACTS|BISHOP_COLORS|CRITICAL_ANCHORS|VERIFIED_DRAFT|CAUSAL_TRUTH|BOARD_ROSTER|CONCEPT_AND_HABIT)\s*:|\b(?:ZERO_PAWNS_ON_BOARD|PAWNS_ONLY_ENDGAME|NO_ROOKS_ON_BOARD|NO_QUEENS_ON_BOARD)\b/i
    );
    if (rawMetadataLeakMatch) {
        push(
            'RAW_METADATA_LEAK',
            `Leaked raw internal metadata "${rawMetadataLeakMatch[0]}".`,
            'NEVER leak raw internal metadata like "pin on ... -> ...", "half-open file:", or prompt labels — speak in clean natural English!'
        );
    }
    // v17 Guard 5: TIME_TROUBLE_TOO_LONG (HARD REJECT > 16 words OR containing '?' in time_trouble!)
    if (effEmotion?.state === 'time_trouble') {
        const ttWords = wordCount(clean);
        const ttHasQ = clean.includes('?');
        if (ttWords > 16 || ttHasQ) {
            push(
                'TIME_TROUBLE_TOO_LONG',
                `Time-trouble reply exceeded 16 words (${ttWords} words) or contained a question mark.`,
                'TIME TROUBLE: Keep reply strictly <= 16 words with ZERO question marks — name ONE safe fast move or check immediately!'
            );
        }
    }
    // v17 Guard 8: PROPHYLACTIC_JARGON_UNDER_1100 (for playerElo < 1150, reject prophylactic/prophylaxis/half-move/top engine choice)
    if (isUnder1150Elo({ playerElo, studentElo, eloBand }, brief)) {
        const qAsksProph = /\bprophylax(?:is|tic)\b/i.test(String(brief?.question || ''));
        const prophJargonRx = qAsksProph
            ? /\b(?:half[- ]?moves?|top\s+engine\s+choice)\b/i
            : /\b(?:prophylactic|prophylaxis|half[- ]?moves?|top\s+engine\s+choice)\b/i;
        const pjMatch = clean.match(prophJargonRx);
        if (pjMatch) {
            push(
                'PROPHYLACTIC_JARGON_UNDER_1100',
                `Used advanced/engine jargon "${pjMatch[0]}" for an under-1150 Elo player.`,
                `PLAIN ENGLISH FOR ELO < 1150: Do NOT use "${pjMatch[0]}" — explain stopping the opponent's plan in plain everyday English!`
            );
        }
    }
    if (ENGINE_CP_RX.test(clean)) {
        push('ENGINE_JARGON_LEAK', 'Recited raw centipawns (cp).', 'NEVER mention raw cp numbers — explain in plain English.');
    }
    if (MOVE_COUNT_RX.test(clean)) {
        push('ENGINE_JARGON_LEAK', 'Recited raw legal move counts.', 'NEVER recite legal move counts like "has N moves".');
    }
    if (LONG_PGN_DUMP_RX.test(clean)) {
        push('ENGINE_JARGON_LEAK', 'Dumped a raw multi-move PGN sequence.', 'Do NOT dump multi-move numbered PGN lines — keep it to 1-2 short spoken sentences.');
    }
    // 1b. Raw PV Dump & Internal Telemetry Guard (v12)
    if (RAW_TELEMETRY_RX.test(clean)) {
        push('RAW_PV_DUMP', 'Leaked internal move-target telemetry count.', 'Do NOT emit internal telemetry counts like "N of the last M moves targeted..." — speak naturally.');
    } else if (clean.includes('(')) {
        for (const pm of clean.matchAll(PAREN_PV_GROUP_RX)) {
            const inner = pm[1].trim();
            const sanMatches = inner.match(PAREN_SAN_TOKEN_RX);
            if (sanMatches && sanMatches.length >= 4) {
                const nonNumWords = inner.replace(/\b\d+\.(?:\.\.)?/g, '').trim().split(/[\s,;→>-]+/).filter(Boolean);
                if (nonNumWords.length <= sanMatches.length + 2) {
                    push('RAW_PV_DUMP', `Dumped raw ${sanMatches.length}-move parenthetical PV (${inner.slice(0, 40)}).`, 'Do NOT dump a 4+ move parenthetical PV — keep it to 1-2 short natural sentences.');
                    break;
                }
            }
        }
    }
    if (FIRST_PERSON_POV_RX.test(clean)) {
        push('FIRST_PERSON_POV', 'Used first-person POV ("If I play") as coach.', 'Speak as the coach ("you" for the player, "they" for the opponent) — never say "If I play".');
    }
    if (CANNED_MACRO_RX.test(clean)) {
        push('CANNED_MACRO', 'Used banned canned macro phrasing.', 'Never use dismissive or canned macro phrasing — state the exact verified board truth respectfully.');
    }
    if (/^Habit:\s*/i.test(clean)) {
        push('TRUNCATED_FRAGMENT', 'Reply started with a bare truncated "Habit:" fragment.', 'Give 1-2 complete natural spoken sentences — never output a bare "Habit:" fragment.');
    }
    if (/\bthreatens\s+(?:White|Black)\s+replies\b/i.test(clean)) {
        push('ENGINE_JARGON_LEAK', 'Spliced raw engine phrasing ("threatens White/Black replies ...").', 'Phrase threats naturally without raw "White replies / Black replies" engine splices.');
    }
    const tautologyMatch = clean.match(/\b(?:your|their|white'?s|black'?s|the)\s+(?:pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\s+is\s+(?:currently\s+)?(?:active|placed|sitting|standing|located)\s+on\s+\1\b/i);
    if (tautologyMatch) {
        push('TAUTOLOGY_FILLER', `Emitted bare tautology "${tautologyMatch[0]}".`, 'Do NOT emit a bare tautology like "X on sq is active on sq" — give concrete board advice from VERIFIED_DRAFT.');
    }
    if (/\bkeeping\s+spot\b/i.test(clean)) {
        push('GRAMMAR_SLIP', 'Used broken grammar "keeping spot".', 'Use natural English ("keeping a sharp eye out for...") instead of "keeping spot".');
    }
    const modalVerbSlipMatch = clean.match(/\b(?:would|could|can|will|may|might|should)\s+(?:trades|captures|exchanges|takes|grabs|wins)\b/i);
    if (modalVerbSlipMatch) {
        push('GRAMMAR_SLIP', `Used broken verb agreement "${modalVerbSlipMatch[0]}".`, 'Use the base verb after "would"/"can"/"will" (e.g. "would trade", NEVER "would trades" or "would captures")!');
    }
    if (/\b(?:with|replies|play(?:ing)?|try(?:ing)?|push(?:ing)?|via|like)\s+a\s+stronger\s+continuation\b|\ba\s+stronger\s+continuation\s+(?:defends|protects|stops|clamps|pins|attacks|creates|blocks|prevents|lifts|wins|gives|takes|is\s+much)\b|\b(?:the|a|an)\s+a\s+timely\s+developing\s+move\b|\ba\s+timely\s+developing\s+move\s+square\b|\ba\s+well-timed\s+move\b|\ba\s+timely\s+pawn\s+push\b/i.test(clean)) {
        push(
            'PLACEHOLDER_LEAK',
            'Leaked broken placeholder/redaction text.',
            'NEVER output placeholder text like "a stronger continuation", "a well-timed move", or "a timely pawn push" — express the concrete chess idea in clean natural English.'
        );
    }
    // Elo < 1000 "luft" jargon guard
    if (isSub1000Elo(brief?.pedagogy?.eloBand) && /\bluft\b/i.test(clean)) {
        push(
            'JARGON_FOR_ELO_BAND',
            'Used advanced jargon "luft" for a sub-1000 Elo player.',
            'Avoid jargon "luft" for Elo < 1000 — say "breathing room" or "an escape square" instead!'
        );
    }
    // Phantom "again" / "still threatening" guard when NO prior coach messages exist in this game
    if (brief?.hasPriorCoachMessage === false && (!Array.isArray(previousReplies) || previousReplies.length === 0)) {
        const phantomAgainRx = /\b(?:as\s+i\s+mentioned\s+before|like\s+i\s+said\s+earlier|still\s+threatening|watch\s+out\s+again|once\s+again\s+threaten|hanging\s+again|threaten(?:s|ing)?\b[^.!?]{0,35}\bagain)\b/i;
        if (phantomAgainRx.test(clean) && !/\bif\s+it\s+were\s+(?:their|white'?s|black'?s)\s+turn\s+again\b/i.test(clean)) {
            push(
                'PHANTOM_PRIOR_REFERENCE',
                'Used "again" or "still threatening" when no prior coach alert was sent in this game.',
                'Do NOT say "again" or "still threatening" on the first alert — state the current threat directly.'
            );
        }
    }
    // Real-Time Pillar 1 guard: NEVER praise spending 2+ minutes on an early opening move!
    if (effEmotion?.clockCoaching?.type === 'opening_overthinking') {
        const praisesSlowOpening = /\b(?:good|great|smart|nice|solid)\b[^.!?]{0,60}\b(?:time|foundation|patient|careful)\b/i.test(clean)
            || /\b(?:took|taking|spending)\s+(?:your\s+)?time\b[^.!?]{0,45}\b(?:good|great|smart|nice|solid|foundation|patient|careful)\b/i.test(clean);
        if (praisesSlowOpening) {
            push(
                'CLOCK_HABIT_INVERSION',
                'Praised spending 2+ minutes on an early opening move instead of advising to play standard developing moves faster.',
                'CLOCK HABIT ERROR: Do NOT praise spending 2+ minutes on an early opening move — gently advise playing standard developing moves faster and saving clock time for the middlegame!'
            );
        }
    }
    // Real-Time Pillar 2 guard: session_tilt_rage_queue MUST recommend taking a break / breather / stepping away!
    if (effEmotion?.state === 'session_tilt_rage_queue' && !/\b(?:break|breather|step\s+away|pause|rest|walk\s+away)\b/i.test(clean)) {
        push(
            'MISSED_SESSION_BREAK',
            'Omitted recommending a break / breather / stepping away during a multi-game rage-queue tilt spiral.',
            'PSYCHOLOGY ERROR: The player is rage-queueing after consecutive losses — explicitly recommend taking a short break or stepping away after this game!'
        );
    }
    // Debrief flank-pawn-capture-as-center guard: NEVER call a flank capture (hxg6, axb5, gxf6) "took control of the center"!
    if (brief?.isDebrief && /\b(?:took|taking|seized|gained|grabbed|won)\s+control\s+of\s+the\s+center\b|\bcontrolled\s+the\s+center\b/i.test(clean)) {
        const flankCapMatch = clean.match(/\b([abgh])x([a-h][1-8])\b/i)
            || clean.match(/\b([a-h])x([abgh][1-8])\b/i);
        const debriefRawSan = String(brief?.debrief?.turningPoint?.rawSan || '');
        const debriefFlank = /^[abgh]x[a-h][1-8]|^[a-h]x[abgh][1-8]/i.test(debriefRawSan);
        const destSqM = (flankCapMatch?.[2] || debriefRawSan.match(/x([a-h][1-8])/i)?.[1] || '').toLowerCase();
        const isTrueCenterSq = Boolean(destSqM && 'cdef'.includes(destSqM[0]) && (destSqM[1] === '4' || destSqM[1] === '5'));
        if ((flankCapMatch || debriefFlank) && !isTrueCenterSq) {
            push(
                'PHANTOM_STRUCTURE_CLAIM',
                `Described flank pawn capture (${flankCapMatch?.[0] || debriefRawSan}) as taking control of the center.`,
                'STRUCTURE ERROR: That capture was on the flank (wings), NOT the center — describe it as opening flank/kingside/queenside attacking lines!'
            );
        }
    }
    const repGuard = detectRepetitionOrDump(clean);
    if (repGuard.detected) {
        push('REPETITION_OR_DUMP', `Repetition or board-inventory dump (${repGuard.reason}).`, 'Stop listing pieces or repeating templates; give 1-2 short natural spoken sentences.');
    }

    // 2. Therapist-question boilerplate & unwanted questions when allowQuestions === false or includeNudge === false
    if (THERAPIST_BOILERPLATE_RX.test(clean)) {
        push('THERAPIST_QUESTION_SPAM', 'Used generic therapist-question boilerplate.', 'NEVER end with generic therapist questions like "What stands out most to you?".');
    } else {
        const hasVerifiedSocraticClosing = Boolean(
            !brief?.isAutomatic
            && !brief?.isDebrief
            && effEmotion?.allowQuestions !== false
            && !NO_QUESTION_EMOTIONS.has(effEmotion?.state)
            && (brief?.followUpDepth ?? 1) <= 1
            && (
                (brief?.strategic?.primaryConcept?.socraticCue && brief.strategic.primaryConcept.socraticCue.includes('?'))
                || (brief?.verifiedDraft && /\?\s*$/.test(String(brief.verifiedDraft).trim()))
            )
        );
        const disallowQuestions = effEmotion?.allowQuestions === false
            || NO_QUESTION_EMOTIONS.has(effEmotion?.state)
            || Boolean(brief?.isAutomatic)
            || (brief?.includeNudge === false && !hasVerifiedSocraticClosing);
        if (disallowQuestions && /\?\s*$/.test(clean)) {
            push('UNWANTED_QUESTION', 'Ended with a question when questions are disabled for this turn.', 'Do NOT end with a question — give a direct 1-2 sentence statement.');
        }
    }

    // 3. Board-grounded piece & queen verification against FEN (skipped on whole-game post-game debriefs)
    if (board && !brief?.isDebrief) {
        const pieces = scanBoardPieces(board);
        const hypoFen = effCausal?.counterfactual?.hypotheticalAfterFen || '';
        const hypoBoard = hypoFen ? safeBoardForBrief(hypoFen) : null;
        const hypoLegalSans = new Set([
            ...(hypoBoard?.moves() || []).map(s => s.replace(/[+#!?]+$/g, '')),
            ...((effCausal?.counterfactual?.playedSeq || []).map(s => String(s).replace(/^\.+/, '').replace(/[+#!?]+$/g, ''))),
            ...((effCausal?.counterfactual?.comparisonSummary || '').match(/\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\b/g) || []).map(s => s.replace(/[+#!?]+$/g, ''))
        ]);

        const myTurnBoard = board.turn() === me ? board : boardWithTurn(fen, me);
        let _oppTurnBoard, _myVerboseMoves, _oppVerboseMoves, _beforeVerboseMoves, _hypoVerboseMoves, _beforePieces;
        let _myLegalSans, _oppLegalSans, _beforeLegalSans, _afterAskedCandidate, _afterAskedLegalSans;
        let _myExtractedRecs, _boardExtractedRecs;
        const getOppTurnBoard = () => (_oppTurnBoard !== undefined ? _oppTurnBoard : (_oppTurnBoard = (board.turn() === opp ? board : boardWithTurn(fen, opp))));
        const getMyVerboseMoves = () => (_myVerboseMoves ??= getCachedVerboseMovesForBoard(myTurnBoard));
        const getOppVerboseMoves = () => (_oppVerboseMoves ??= getCachedVerboseMovesForBoard(getOppTurnBoard()));
        const getBeforeVerboseMoves = () => (_beforeVerboseMoves ??= getCachedVerboseMovesForBoard(beforeBoard));
        const getHypoVerboseMoves = () => (_hypoVerboseMoves ??= getCachedVerboseMovesForBoard(hypoBoard));
        const getMyExtractedRecs = () => {
            if (_myExtractedRecs !== undefined) return _myExtractedRecs;
            if (!myTurnBoard) return (_myExtractedRecs = []);
            try {
                _myExtractedRecs = extractRecommendedMoves(clean, myTurnBoard, me, getMyVerboseMoves()) || [];
            } catch {
                _myExtractedRecs = [];
            }
            return _myExtractedRecs;
        };
        const getBoardExtractedRecs = () => {
            if (_boardExtractedRecs !== undefined) return _boardExtractedRecs;
            if (board.turn() === me) return (_boardExtractedRecs = getMyExtractedRecs());
            return (_boardExtractedRecs = []);
        };
        const getBeforePieces = () => (_beforePieces !== undefined ? _beforePieces : (_beforePieces = (beforeBoard ? scanBoardPieces(beforeBoard) : null)));
        const getMyLegalSans = () => (_myLegalSans ??= new Set(getMyVerboseMoves().map(m => m.san.replace(/[+#!?]+$/g, ''))));
        const getOppLegalSans = () => (_oppLegalSans ??= new Set(getOppVerboseMoves().map(m => m.san.replace(/[+#!?]+$/g, ''))));
        const getBeforeLegalSans = () => (_beforeLegalSans ??= new Set(getBeforeVerboseMoves().map(m => m.san.replace(/[+#!?]+$/g, ''))));
        const getAfterAskedCandidate = () => {
            if (_afterAskedCandidate !== undefined) return _afterAskedCandidate;
            if (!myTurnBoard) return (_afterAskedCandidate = null);
            const uci = effCausal?.counterfactual?.askedUci || '';
            const san = stripLeadingDots(effCausal?.counterfactual?.askedSan || '');
            const sim = safeBoardForBrief(myTurnBoard.fen());
            if (!sim) return (_afterAskedCandidate = null);
            let moved = null;
            if (uci.length >= 4) {
                const fromSq = uci.slice(0, 2).toLowerCase();
                const toSq = uci.slice(2, 4).toLowerCase();
                const promo = uci[4] ? uci[4].toLowerCase() : undefined;
                moved = sim.move({ from: fromSq, to: toSq, promotion: promo });
            } else if (san) {
                moved = sim.move(san, { sloppy: true });
            }
            if (!moved) return (_afterAskedCandidate = null);
            return (_afterAskedCandidate = { board: sim, moves: sim.moves({ verbose: true }) });
        };
        const getAfterAskedLegalSans = () => {
            if (_afterAskedLegalSans !== undefined) return _afterAskedLegalSans;
            const after = getAfterAskedCandidate();
            _afterAskedLegalSans = new Set((after?.moves || []).map(m => m.san.replace(/[+#!?]+$/g, '')));
            return _afterAskedLegalSans;
        };

        // Post-move candidate square guard (prevents self-inflicted ct_04 bug where "your queen on e3" after Qxe3 is flagged!)
        const askedUciStr = String(effCausal?.counterfactual?.askedUci || '').toLowerCase();
        const askedDestSq = askedUciStr.length >= 4 ? askedUciStr.slice(2, 4) : null;
        const askedFromSq = askedUciStr.length >= 4 ? askedUciStr.slice(0, 2) : null;
        const askedSanClean = stripLeadingDots(effCausal?.counterfactual?.askedSan || '');
        const askedPieceType = (askedFromSq && (board.get(askedFromSq)?.type || beforeBoard?.get(askedFromSq)?.type))
            || (askedSanClean ? (PIECE_NAME_FROM_SAN[askedSanClean[0]] || (/^[a-h]/.test(askedSanClean) ? 'p' : null)) : null);
        const askedPieceColor = (askedFromSq && (board.get(askedFromSq)?.color || beforeBoard?.get(askedFromSq)?.color)) || null;
        const _sentCandDests = new Map();
        const getSentenceCandidateDests = idx => {
            if (_sentCandDests.has(idx)) return _sentCandDests.get(idx);
            const list = [];
            const txt = sentences[idx] || '';
            const isLegalSanTok = san => getMyLegalSans().has(san)
                || getOppLegalSans().has(san)
                || getBeforeLegalSans().has(san)
                || hypoLegalSans.has(san)
                || (askedSanClean && askedSanClean.replace(/[+#!?]+$/g, '') === san);
            for (const m of txt.matchAll(/\b([KQRBN][a-h]?[1-8]?x?([a-h][1-8]))[+#]?\b/g)) {
                const san = m[1];
                if (isLegalSanTok(san)) {
                    list.push({ sq: m[2].toLowerCase(), type: PIECE_NAME_FROM_SAN[san[0]] });
                }
            }
            for (const m of txt.matchAll(/\b([a-h]x([a-h][1-8]))[+#]?\b/g)) {
                if (isLegalSanTok(m[1])) {
                    list.push({ sq: m[2].toLowerCase(), type: 'p' });
                }
            }
            for (const m of txt.matchAll(/\b(?:after|play|playing|push|pushing|with|try|if\s+you\s+play|if\s+you\s+push)\s+([a-h][2-7])[+#]?\b/gi)) {
                const sqTok = m[1].toLowerCase();
                if (isLegalSanTok(sqTok)) {
                    list.push({ sq: sqTok, type: 'p' });
                }
            }
            for (const m of txt.matchAll(/\b(?:move|moving|bring|bringing|put|putting|send|sending|swing|swinging|slide|sliding|jump|jumping|land|landing)\s+(?:(?:your|their|the|a)\s+)?(queen|rook|bishop|knight|king|pawn)\s+(?:to|onto)\s+([a-h][1-8])\b/gi)) {
                const pType = PIECE_WORD_TO_TYPE[m[1].toLowerCase()];
                const sqTok = m[2].toLowerCase();
                if (pType) {
                    list.push({ sq: sqTok, type: pType });
                }
            }
            _sentCandDests.set(idx, list);
            return list;
        };
        const isCandidateMoveDest = (sentIdx, sq, expectedType, expectedColor = null) => {
            if (askedDestSq && sq === askedDestSq
                && (!askedPieceType || askedPieceType === expectedType)
                && (!expectedColor || !askedPieceColor || askedPieceColor === expectedColor)) {
                return true;
            }
            for (const cand of getSentenceCandidateDests(sentIdx)) {
                if (cand.sq === sq && cand.type === expectedType) return true;
            }
            if (sentIdx > 0) {
                for (const cand of getSentenceCandidateDests(sentIdx - 1)) {
                    if (cand.sq === sq && cand.type === expectedType) return true;
                }
            }
            return false;
        };

        const myHasQueen = pieces.some(p => p.color === me && p.type === 'q');
        const theirHasQueen = pieces.some(p => p.color === opp && p.type === 'q');
        const whiteHasQueen = pieces.some(p => p.color === 'w' && p.type === 'q');
        const blackHasQueen = pieces.some(p => p.color === 'b' && p.type === 'q');

        // Turn POV Guard: NEVER tell the player to "wait for their/White's/Black's move" on the player's own turn!
        if (board.turn() === me
            && /\bwait\s+for\s+(?:their|white'?s|black'?s|the\s+opponent'?s)\s+(?:move|turn|reply)\b/i.test(clean)
            && !/\b(?:don't|do\s+not|never|no\s+need\s+to)\s+wait\s+for\s+(?:their|white'?s|black'?s|the\s+opponent'?s)\s+(?:move|turn|reply)\b/i.test(clean)) {
            push(
                'TURN_POV_ERROR',
                'Told the player to wait for the opponent\'s move when it is currently the player\'s turn to move.',
                'TURN ERROR: It is YOUR turn to move right now — NEVER tell the player to wait for their opponent\'s move!'
            );
        }

        // Prophylaxis hypothetical opponent threat whitelist (relaxes false-positive rejections on conditional "if it were their turn, Nb4/Qxb2/Bg4..." clauses)
        const prophThreatSans = new Set();
        const activeProph = brief?.strategic?.prophylaxis || null;
        if (activeProph) {
            if (activeProph.preventedThreatSan) {
                const pt = normalizeWhitelistSan(activeProph.preventedThreatSan);
                if (pt) prophThreatSans.add(pt);
            }
            if (Array.isArray(activeProph.sans)) {
                for (const ps of activeProph.sans) {
                    const norm = normalizeWhitelistSan(ps);
                    if (norm && !getMyLegalSans().has(norm)) prophThreatSans.add(norm);
                }
            }
        }
        const nmtThreatSan = normalizeWhitelistSan(effCausal?.nullMoveThreat?.firstMove || effCausal?.nullMoveThreat?.firstMoveSan || '');
        if (nmtThreatSan && !getMyLegalSans().has(nmtThreatSan)) prophThreatSans.add(nmtThreatSan);
        if (Array.isArray(brief?.flippedTurnTopMoves)) {
            for (const ft of brief.flippedTurnTopMoves.slice(0, 2)) {
                const ftNorm = normalizeWhitelistSan(ft?.san || '');
                if (ftNorm && !getMyLegalSans().has(ftNorm)) prophThreatSans.add(ftNorm);
            }
        }
        const PROPH_COND_RX = /\b(?:if\s+it\s+were|free\s+turn|would|could|might|stop(?:s|ping)?|prevent(?:s|ing)?|keeps?\b[^.!?]{0,30}\bout|keeping\b[^.!?]{0,30}\bout|before\s+(?:they|white|black|the\s+opponent|their)\b[^.!?]{0,20}\bcan|they(?:'d|\s+would)|want(?:s)?\s+to\s+play|takes?\s+away|clamps?\s+down|shut(?:s|ting)?\s+down|grab|hunt\s+down|next\s+move|threatening\s+to\s+(?:jump|play|land|hop|swing|slide|bring|send|put|move|push))\b/i;
        const PROSPECTIVE_THREAT_CLAUSE_RX = /\b(?:if\s+it\s+were|free\s+turn|would|could|might|stops?\b[^.!?]{0,40}\bfrom|stopping\b[^.!?]{0,40}\bfrom|prevents?\b[^.!?]{0,40}\bfrom|preventing\b[^.!?]{0,40}\bfrom|keeps?\b[^.!?]{0,35}\bout(?:\s+of)?|keeping\b[^.!?]{0,35}\bout(?:\s+of)?|before\s+(?:they|white|black|the\s+opponent|their)\b[^.!?]{0,25}\bcan|next\s+move|threatening\s+to\s+(?:jump|play|land|hop|swing|slide|bring|send|put|move|push)|wants?\s+to\s+(?:jump|play|land|hop|swing|slide|bring|send|put|move|push)|looking\s+to\s+(?:jump|play|land|hop|swing|slide|bring|send|put|move|push))\b/i;
        const isAllowedProphThreatInSent = (sent, sanClean) => Boolean(
            prophThreatSans.size > 0
            && sanClean
            && prophThreatSans.has(normalizeWhitelistSan(sanClean))
            && PROPH_COND_RX.test(sent)
        );

        const queenNegated = /\b(?:no\s+queen|without\s+(?:a|your|their|white's|black's)\s+queen|queens?\s+(?:are|already|have\s+left|came)\s+off|queenless|already\s+traded\s+(?:off\s+)?(?:the\s+)?queens?|lost\s+(?:your|their)\s+queen|dropped\s+(?:your|their)\s+queen)\b/i;

        for (const s of sentences) {
            if (queenNegated.test(s)) continue;
            if (!myHasQueen && /\b(?:your|my)\s+queen\b/i.test(s)) {
                push('PHANTOM_QUEEN', 'Mentioned "your queen" when player has NO queen on the board.', 'You have NO queen on the board (see BOARD_ROSTER) — do NOT mention your queen.');
            }
            if (!theirHasQueen && /\b(?:their|opponent'?s?)\s+queen\b/i.test(s)) {
                push('PHANTOM_QUEEN', 'Mentioned "their queen" when opponent has NO queen on the board.', 'Opponent has NO queen on the board (see BOARD_ROSTER) — do NOT mention their queen.');
            }
            if (!whiteHasQueen && /\bwhite'?s?\s+queen\b/i.test(s)) {
                push('PHANTOM_QUEEN', 'Mentioned White\'s queen when White has NO queen.', 'White has NO queen on the board — check BOARD_ROSTER.');
            }
            if (!blackHasQueen && /\bblack'?s?\s+queen\b/i.test(s)) {
                push('PHANTOM_QUEEN', 'Mentioned Black\'s queen when Black has NO queen.', 'Black has NO queen on the board — check BOARD_ROSTER.');
            }
        }

        // Phantom pawn-file check (e.g. "your d-pawn" in a Najdorf with no d-pawn!)
        const pawnFileNegated = /\b(?:no|without|missing|lost|traded|already\s+traded|open|half-open)\s+(?:a\s+|your\s+|their\s+)?[a-h][- ]?pawn\b/i;
        for (const s of sentences) {
            if (pawnFileNegated.test(s) || /\b(?:was|earlier|previously)\b/i.test(s)) continue;
            for (const pm of s.matchAll(/\b(your|their|white's|black's)\s+([a-h])[- ]pawn\b/gi)) {
                const owner = pm[1].toLowerCase();
                const file = pm[2].toLowerCase();
                const col = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                const hasPawnNow = pieces.some(p => p.color === col && p.type === 'p' && p.square[0] === file);
                const hasPawnBefore = beforeBoard ? scanBoardPieces(beforeBoard).some(p => p.color === col && p.type === 'p' && p.square[0] === file) : false;
                if (!hasPawnNow && !hasPawnBefore) {
                    push('HALLUCINATED_PAWN_FILE', `Claimed ${owner} ${file}-pawn, but none exists on the board.`, `There is NO ${file}-pawn for that side on BOARD_ROSTER.`);
                }
            }
        }

        // Present-tense "<owner> <piece> on <sq>" check against FEN
        for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
            const s = sentences[sIdx];
            const locRe = /\b(your|their|white's|black's)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\b/gi;
            for (const lm of s.matchAll(locRe)) {
                const beforeMatch = s.slice(0, lm.index);
                if (HYPOTHETICAL_SENT_RX.test(beforeMatch)) continue;
                const lead = s.slice(Math.max(0, lm.index - 24), lm.index);
                if (DEST_VERB_LEAD_RX.test(lead)) continue;
                const owner = lm[1].toLowerCase();
                const pName = lm[2].toLowerCase();
                const sqLower = lm[3].toLowerCase();
                const expectedType = PIECE_WORD_TO_TYPE[pName];
                const expectedColor = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                if (isCandidateMoveDest(sIdx, sqLower, expectedType, expectedColor)) continue;
                const cur = board.get(sqLower);
                const prev = beforeBoard ? beforeBoard.get(sqLower) : null;
                const matchesCur = cur && cur.type === expectedType && cur.color === expectedColor;
                const matchesPrev = prev && prev.type === expectedType && prev.color === expectedColor;
                if (!matchesCur && !matchesPrev) {
                    push(
                        'HALLUCINATED_PIECE_SQUARE',
                        `Claimed ${owner} ${pName} on ${sqLower}, but ${sqLower} has ${cur ? `${cur.color}${cur.type}` : 'nothing'}.`,
                        `There is NO ${owner} ${pName} on ${sqLower} — use ONLY squares listed in BOARD_ROSTER.`
                    );
                }
            }
        }

        // 4. Illegal move recommendation & chessTruthViolations gate
        //    (Allow moves that are legal on a verified multi-turn hypothetical board, e.g. Qh5 after Bxh7+ Kxh7 Ng5+ Kg8,
        //     and NEVER flag verified bestMoves / tactical sacrifices / positively verified causalFacts as TACTICAL_BLUNDER!)
        const cfVerdictEarly = String(effCausal?.counterfactual?.verdict || '').toLowerCase();
        const globalSacrificeExemptEarly = Boolean(
            effCausal?.isTacticalSacrifice
            || effCausal?.counterfactual?.isTacticalSacrifice
        );
        const effectiveBestMovesForGate = [...(Array.isArray(bestMoves) ? bestMoves : [])];
        if (effCausal?.bestMove?.uci && effCausal.bestMove.uci.length >= 4) {
            effectiveBestMovesForGate.unshift(effCausal.bestMove.uci.slice(0, 4).toLowerCase());
        }
        if (effCausal?.counterfactual && ['strong', 'winning_tactic', 'solid'].includes(cfVerdictEarly) && effCausal.counterfactual.askedUci) {
            effectiveBestMovesForGate.unshift(effCausal.counterfactual.askedUci.slice(0, 4).toLowerCase());
        }
        const causalFactListEarly = Array.isArray(brief?.causalFacts) ? brief.causalFacts : [];
        const isSanInPositiveCausalFacts = sanClean => {
            if (!sanClean || !causalFactListEarly.length) return false;
            const norm = stripLeadingDots(sanClean).replace(/[+#!?]+$/g, '');
            if (!norm) return false;
            const sanRx = new RegExp(`(?<![A-Za-z0-9])${escapeRx(norm)}[+#]?(?![A-Za-z0-9])`);
            const blunderNearSanRx = new RegExp(`(?<![A-Za-z0-9])${escapeRx(norm)}[+#]?[^.!?]{0,24}\\b(?:is\\s+a\\s+(?:blunder|mistake|inaccuracy)|doesn't\\s+work|blunder|mistake|loses|hangs)\\b`, 'i');
            return causalFactListEarly.some(f => sanRx.test(f) && !blunderNearSanRx.test(f) && !/^Refutation:/i.test(String(f).trim()));
        };
        const sentNegWarnRx = /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|not|instead\s+of|blunder|mistake|bad|loses|drops|hangs|doesn't\s+work)\b/i;
        try {
            const truthViolations = chessTruthViolations(clean, {
                fen,
                beforeFen,
                playerColor: me,
                bestMoves: [...new Set(effectiveBestMovesForGate)]
            }) || [];
            const hard = truthViolations.find(v => {
                if (!AUDIT_HARD_TRUTH_CODES.has(v.code)) return false;
                if (v.code === 'ILLEGAL_MOVE') {
                    const mv = String(v.move || v.san || '').replace(/[+#!?]+$/g, '');
                    if (hypoBoard && (!mv || hypoLegalSans.has(mv))) return false;
                    if (mv && prophThreatSans.has(normalizeWhitelistSan(mv)) && PROPH_COND_RX.test(clean)) return false;
                }
                if (v.code === 'TACTICAL_BLUNDER') {
                    if (globalSacrificeExemptEarly) return false;
                    if (v.moveSan && isSanInPositiveCausalFacts(v.moveSan)) return false;
                    if (v.moveSan && effCausal?.bestMove?.san
                        && stripLeadingDots(v.moveSan).replace(/[+#!?]+$/g, '') === stripLeadingDots(effCausal.bestMove.san).replace(/[+#!?]+$/g, '')) {
                        return false;
                    }
                    // Skip negated/warning sentences (e.g. "taking on e5 with the knight doesn't work here")
                    const rawProbe = String(v.reason || '').match(/"([^"]+)"/)?.[1] || '';
                    if (rawProbe) {
                        const matchSent = sentences.find(st => st.toLowerCase().includes(rawProbe.toLowerCase()));
                        if (matchSent && sentNegWarnRx.test(matchSent)) return false;
                    }
                }
                return true;
            });
            if (hard) {
                push(`TRUTH_GATE_${hard.code}`, hard.reason || hard.message || hard.code, `CHESS TRUTH VIOLATION (${hard.code}): ${hard.reason || hard.message || 'Stick strictly to BOARD_ROSTER and CAUSAL_TRUTH.'}`);
            }
        } catch {}

        // Direct illegal move check for explicit recommended piece SANs (e.g. Nxd5 onto own pawn, Ne4-f5, "prepare Bf5", "via Qb8", "White plays Qe2+", "try playing Be7")
        const recSanRx = /\b(?:[Pp]lay(?:ing)?|[Tt]ry(?:\s+playing)?|[Cc]onsider(?:\s+playing)?|[Pp]ush(?:ing)?|[Jj]ump|[Gg]o\s+with|[Rr]ecommend(?:ing)?|[Ww]ith|[Ll]ike|[Ss]tart\s+with|[Mm]ove|[Pp]repare|[Pp]lan|[Aa]im\s+for|[Ss]et\s+up|[Vv]ia|[Tt]hrough|[Ll]eads?\s+to)\s+([KQRBN][a-h]?[1-8]?x?[a-h][1-8])[+#]?\b/g;
        const playerImperativeSanRx = /\b(?:try\s+(?:playing|moving|going\s+with)?|play(?:ing)?|go\s+with|consider(?:\s+playing)?|aim\s+for|recommend(?:ing)?|suggest(?:ing)?|start\s+with|prepare|plan|set\s+up|follow\s+up\s+with|respond\s+with|answer\s+with|defend\s+with)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\b/gi;
        const playerSubjPosSanRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\s+(?:is\s+(?:your\s+)?(?:best|strong(?:est|er)?|good|solid|safe|better|the\s+best|a\s+good|a\s+strong)|works\s+well)\b/gi;
        const routeSanRx = /\b(?:[Vv]ia|[Tt]hrough|[Ll]eads?\s+to)\s+([KQRBN][a-h]?[1-8]?x?[a-h][1-8])[+#]?\b/g;
        const replySanRx = /\b(?:(?:[Ww]hite|[Bb]lack|[Tt]hey|[Oo]pponent)\s+)?(?:[Pp]lays|[Rr]eplies(?:\s+with)?|[Rr]esponds(?:\s+with)?|[Aa]nswers(?:\s+with)?)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\b/g;
        const anyPieceSanRx = /\b([QBRN])[a-h]?[1-8]?x?[a-h][1-8][+#]?\b/g;
        const myTypeCounts = { q: 0, r: 0, b: 0, n: 0, k: 0, p: 0 };
        const oppTypeCounts = { q: 0, r: 0, b: 0, n: 0, k: 0, p: 0 };
        for (const p of pieces) {
            if (p.color === me) myTypeCounts[p.type]++;
            else oppTypeCounts[p.type]++;
        }
        const meSideWord = me === 'w' ? 'white' : 'black';
        const oppSideWord = opp === 'w' ? 'white' : 'black';
        const oppActorClauseRx = new RegExp(`\\b(?:they|their|opponent|${oppSideWord})\\b`, 'i');
        const playerDirClauseRx = new RegExp(`\\b(?:play|try|consider|prepare|plan|aim\\s+for|set\\s+up|start\\s+with|go\\s+with|follow\\s+up\\s+with|develop|bring|move|push|use|via|through|your|you|${meSideWord})\\b`, 'i');
        const hyphenMoveRx = /\b([KQRBN])([a-h][1-8])-([a-h][1-8])[+#]?\b/g;
        const recPawnPushRx = /\b(?:(if\s+you\s+push)|push|play|try(?:\s+(?:playing|pushing))?|advance|consider\s+(?:pushing|playing)|go\s+with|start\s+with)\s+(?:(?:(your)|the)\s+(?:([a-h])[- ]?)?pawn\s+to\s+)?([a-h][2-7])(?![a-z0-9-])\b/gi;
        const pawnPrepLeadRx = /\b(?:prepare\s+(?:to|for)|preparing\s+(?:to|for)|eventually|later|aim\s+to|plan\s+to|ready\s+to|hope\s+to|want\s+to|working\s+toward|before|unlock(?:s|ing)?|sets?\s+up|so\s+you\s+can(?:\s+safely)?|to\s+safely|safely)\s*$/i;
        const questionPlannedPawns = new Set();
        const rawAuditQ = String(brief?.question || '');
        if (rawAuditQ && /\b(?:soon|want\s+to|plan(?:ning)?|prepare|before|later|next|break\s+with|push(?:ing)?)\b/i.test(rawAuditQ)) {
            for (const qm of rawAuditQ.matchAll(/(?<![a-z0-9])([a-h][2-7])(?![a-z0-9])/gi)) {
                questionPlannedPawns.add(qm[1].toLowerCase());
            }
        }
        const oppSubjectLeadRx = /\b(they|opponent|white|black)\s+(?:can|could|may|might|will|would|to)?\s*$/i;
        const MULTI_STEP_MANEUVER_RX = /\b(?:maneuver|manoeuvr|route\s+(?:via|through)|rerout(?:e|ing)\s+(?:via|through)|via\s+[a-h][1-8]|through\s+[a-h][1-8]|eventually|in\s+a\s+few\s+moves|over\s+the\s+next|long[- ]term|outpost|could\s+later|later\s+(?:land|move|jump|reach)|toward\s+[a-h][1-8]|aim(?:ing)?\s+(?:for|toward))\b/i;
        const pieceToSqRx = /\b(?:move|moving|bring|bringing|put|putting|land|landing|jump|jumping|route|routing|reroute|rerouting|keep|swing|swinging|slide|sliding|step|stepping|shift|shifting|retreat|retreating|pull|pulling|drop|dropping|send|sending|place|placing|develop|developing)\s+(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight)\s+(?:(?:on|at|from)\s+([a-h][1-8])\s+)?(?:to|onto)\s+([a-h][1-8])(?:\s+(?:or|and)\s+([a-h][1-8]))?\b/gi;
        const pieceFromToRx = /\b(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight)\s+from\s+([a-h][1-8])\s+(?:to|onto)\s+([a-h][1-8])(?:\s+(?:or|and)\s+([a-h][1-8]))?\b/gi;
        const moveItToSqRx = /\b(?:move|moving|bring|bringing|put|putting|land|landing|jump|jumping|route|routing|reroute|rerouting|swing|swinging|slide|sliding|step|stepping|shift|shifting|retreat|retreating)\s+it\s+(?:to|onto)\s+([a-h][1-8])(?:\s+(?:or|and)\s+([a-h][1-8]))?\b/gi;
        const clearPathToSqRx = /\b(?:clear|open|direct|unobstructed|free)\s+(?:path|line|way|route|diagonal|file|rank)\s+for\s+(?:(her|him|it)|(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight|king))\s+to\s+(?:go|move|get|reach|jump|slide|step|swing|land)\s+(?:to|onto)\s+([a-h][1-8])\b/gi;
        const pieceIsOnGoToSqRx = /\b(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight)\s+(?:is\s+)?(?:currently\s+)?(?:sitting\s+|standing\s+)?on\s+([a-h][1-8])([^.!?]{0,65})\b(?:(?:for\s+(?:her|him|it)|it|she|he)\s+(?:can\s+|could\s+)?(?:to\s+)?|(?:can|could)\s+)(?:go|move|get|slide|jump|step|reach|swing)\s+(?:to|onto)\s+([a-h][1-8])\b/gi;

        const isLegalAfterSentenceMove = (sent, targetSan) => {
            const afterRx = /\bafter\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/g;
            for (const am of sent.matchAll(afterRx)) {
                const trigger = am[1].replace(/[+#!?]+$/g, '');
                if (!trigger || trigger === targetSan) continue;
                for (const baseBoard of [myTurnBoard, getOppTurnBoard()]) {
                    if (!baseBoard) continue;
                    const sim = safeBoardForBrief(baseBoard.fen());
                    if (!sim) continue;
                    if (!sim.move(trigger, { sloppy: true })) continue;
                    if (sim.moves().some(m => m.replace(/[+#!?]+$/g, '') === targetSan)) return true;
                }
            }
            return false;
        };

        const topicSqForIt = (effCausal?.topicPieceAnalysis?.exists && effCausal.topicPieceAnalysis.piece?.color === me && effCausal.topicPieceAnalysis.square)
            || (brief?.steering?.primaryFocus?.piece?.color === me && brief.steering.primaryFocus.square)
            || (brief?.steering?.topic?.focusPiece?.color === me && brief.steering.topic.focusPiece.square)
            || (String(brief?.activeTopic || '').match(/\b(?:your\s+)?(?:knight|bishop|rook|queen)\s+on\s+([a-h][1-8])\b/i)?.[1]?.toLowerCase())
            || null;
        const topicOccForIt = topicSqForIt ? board.get(topicSqForIt) : null;
        const activeTopicPiece = topicOccForIt && topicOccForIt.color === me && ['q', 'r', 'b', 'n'].includes(topicOccForIt.type)
            ? { square: topicSqForIt, type: topicOccForIt.type, name: PIECE_WORD_BY_TYPE[topicOccForIt.type] }
            : null;

        for (const s of sentences) {
            const sentNegatedRec = /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|not|instead\s+of|blunder|bad|loses)\b/i.test(s);
            const flaggedIllegalSans = new Set();
            if (!sentNegatedRec) {
                // Imperative/advisory player recommendation MUST be legal for `me` — NEVER excuse with getOppLegalSans()! (game_club_1500 ply 20 "try playing Be7")
                for (const pm of s.matchAll(playerImperativeSanRx)) {
                    const san = pm[1].replace(/[+#!?]+$/g, '');
                    if (isAllowedProphThreatInSent(s, san)) continue;
                    const localLead = clauseLead(s, pm.index - 28, pm.index);
                    const hasOppSubjBefore = new RegExp(`\\b(?:they|their|opponent|${oppSideWord})(?:\\s+(?:can|could|may|might|will|would|might\\s+try|could\\s+try|can\\s+try|to))?$`, 'i').test(localLead.trim())
                        || new RegExp(`\\b(?:if|for|watch\\s+out\\s+for|stop|prevent)\\s+(?:they|them|${oppSideWord})\\b`, 'i').test(localLead);
                    if (hasOppSubjBefore || /\b(?:after|once|if\s+they|when\s+they|instead\s+of|rather\s+than)\s*$/i.test(localLead.trim())) continue;
                    const legalForMeNow = getMyLegalSans().has(san)
                        || Boolean(hypoBoard && hypoBoard.turn() === me && hypoLegalSans.has(san));
                    if (!legalForMeNow) {
                        flaggedIllegalSans.add(san);
                        const sanPType = PIECE_NAME_FROM_SAN[san[0]] || null;
                        if (sanPType && myTypeCounts[sanPType] === 0) {
                            const pieceWord = PIECE_WORD_BY_TYPE[sanPType] || 'piece';
                            push(
                                'ILLEGAL_RECOMMENDED_MOVE',
                                `Recommended ${san}, but player has NO ${pieceWord} on the board.`,
                                `BOARD ERROR: You have NO ${pieceWord} on the board — check BOARD_ROSTER!`
                            );
                        } else {
                            const oppOnlyHint = getOppLegalSans().has(san)
                                ? ` (${san} is only legal for ${oppSideWord}, NOT ${meSideWord}!)`
                                : '';
                            push(
                                'ILLEGAL_RECOMMENDED_MOVE',
                                `Recommended illegal player move ${san} for ${meSideWord}${oppOnlyHint}.`,
                                `ILLEGAL MOVE: ${san} is NOT a legal move for you (${meSideWord})${oppOnlyHint} — check LEGAL_MOVES and BOARD_ROSTER!`
                            );
                        }
                    }
                }
                if (board.turn() === me) {
                    for (const sm of s.matchAll(playerSubjPosSanRx)) {
                        const san = sm[1].replace(/[+#!?]+$/g, '');
                        if (flaggedIllegalSans.has(san) || isAllowedProphThreatInSent(s, san)) continue;
                        const localLead = clauseLead(s, sm.index - 28, sm.index);
                        if (oppActorClauseRx.test(localLead) || /\b(?:if\s+they|when\s+they|after)\b/i.test(localLead)) continue;
                        const legalForMeNow = getMyLegalSans().has(san)
                            || Boolean(hypoBoard && hypoBoard.turn() === me && hypoLegalSans.has(san));
                        if (!legalForMeNow && getOppLegalSans().has(san)) {
                            flaggedIllegalSans.add(san);
                            push(
                                'ILLEGAL_RECOMMENDED_MOVE',
                                `Recommended opponent-only move ${san} for ${meSideWord} (${san} is only legal for ${oppSideWord}).`,
                                `ILLEGAL MOVE: ${san} is only legal for ${oppSideWord}, NOT ${meSideWord} — check LEGAL_MOVES and BOARD_ROSTER!`
                            );
                        }
                    }
                }
                for (const rm of s.matchAll(recSanRx)) {
                    const san = rm[1].replace(/[+#!?]+$/g, '');
                    if (flaggedIllegalSans.has(san) || isAllowedProphThreatInSent(s, san)) continue;
                    if (!getMyLegalSans().has(san)
                        && !getOppLegalSans().has(san)
                        && !getBeforeLegalSans().has(san)
                        && !hypoLegalSans.has(san)
                        && !getAfterAskedLegalSans().has(san)) {
                        flaggedIllegalSans.add(san);
                        push(
                            'ILLEGAL_RECOMMENDED_MOVE',
                            `Recommended illegal move ${san} on current FEN.`,
                            `${san} is NOT a legal move here — check LEGAL_MOVES and BOARD_ROSTER.`
                        );
                    }
                }
                for (const hm of s.matchAll(hyphenMoveRx)) {
                    const pType = PIECE_NAME_FROM_SAN[hm[1]];
                    const fromSq = hm[2].toLowerCase();
                    const toSq = hm[3].toLowerCase();
                    const legalForMe = getMyVerboseMoves().some(m => m.piece === pType && m.from === fromSq && m.to === toSq);
                    const legalForOpp = getOppVerboseMoves().some(m => m.piece === pType && m.from === fromSq && m.to === toSq);
                    if (!legalForMe && !legalForOpp) {
                        push(
                            'ILLEGAL_RECOMMENDED_MOVE',
                            `Recommended illegal move ${hm[0]} on current FEN.`,
                            `${hm[0]} is NOT a legal move here — check LEGAL_MOVES and BOARD_ROSTER.`
                        );
                    }
                }
            }

            // Route/continuation SAN verifier ("via Qb8", "through Nf5", "leads to Bf5") — runs even inside blunder explanations!
            for (const rtm of s.matchAll(routeSanRx)) {
                const lead = clauseLead(s, rtm.index - 24, rtm.index);
                const afterTok = s.slice(rtm.index + rtm[0].length, rtm.index + rtm[0].length + 28);
                if (/\b(?:don't|do\s+not|never|cannot|can't|not|avoid)\s*$/i.test(lead)
                    || /^\s*(?:is|would\s+be)\s+(?:illegal|impossible|not\s+legal)\b/i.test(afterTok)) continue;
                const san = rtm[1].replace(/[+#!?]+$/g, '');
                if (flaggedIllegalSans.has(san)) continue;
                const legalNow = getMyLegalSans().has(san)
                    || getOppLegalSans().has(san)
                    || hypoLegalSans.has(san)
                    || getAfterAskedLegalSans().has(san)
                    || isLegalAfterSentenceMove(s, san);
                if (!legalNow) {
                    flaggedIllegalSans.add(san);
                    push(
                        'ILLEGAL_RECOMMENDED_MOVE',
                        `Claimed illegal route move "${rtm[0]}" (${san} is not legal here).`,
                        `ILLEGAL MOVE: ${san} is NOT a legal move here — check LEGAL_MOVES and BOARD_ROSTER.`
                    );
                    continue;
                }
                // Catch false "immediate checkmate via <SAN>" when <SAN> does not deliver checkmate or even check (e.g. ut_02 "immediate checkmate via Qb8")
                if (/\bimmediate\s+(?:checkmate|mate)\s*$/i.test(lead)) {
                    const afterAsked = getAfterAskedCandidate();
                    const routeCands = [
                        ...(afterAsked ? [afterAsked] : []),
                        { board: myTurnBoard, moves: getMyVerboseMoves() },
                        { board: getOppTurnBoard(), moves: getOppVerboseMoves() }
                    ];
                    const played = playSanOnCandidateBoards(san, routeCands);
                    if (played && !(played.afterBoard.in_check() && played.afterBoard.in_checkmate()) && !played.afterBoard.in_check()) {
                        flaggedIllegalSans.add(san);
                        push(
                            'ILLEGAL_RECOMMENDED_MOVE',
                            `Claimed immediate checkmate "${rtm[0]}", but ${san} does not deliver checkmate or even check.`,
                            `BOARD ERROR: ${san} does NOT deliver immediate checkmate here — state ONLY the verified refutation from CAUSAL_TRUTH!`
                        );
                    }
                }
            }

            // Missing-Piece-Type SAN Guard (0.05 ms): catches ANY Q/R/B/N SAN when neither side has that piece type,
            // OR when player has ZERO of that piece type and the SAN is player-directed (e.g. uaf_06 "prepare Bf5" with [NO BISHOPS]!).
            const isPastSentForSan = /\b(?:was|were|earlier|previously|before|used\s+to|played)\b/i.test(s);
            for (const am of s.matchAll(anyPieceSanRx)) {
                const fullTok = am[0];
                const san = fullTok.replace(/[+#!?]+$/g, '');
                if (flaggedIllegalSans.has(san)) continue;
                const pType = PIECE_NAME_FROM_SAN[am[1]];
                if (!pType) continue;
                const localLead = clauseLead(s, am.index - 32, am.index);
                const afterTok = s.slice(am.index + fullTok.length, am.index + fullTok.length + 28);
                if (VERB_NEGATION_LEAD_RX.test(localLead)
                    || /\b(?:avoid|without|illegal|impossible|no\s+(?:queen|rook|bishop|knight)|traded|lost|dropped)\b/i.test(localLead)
                    || /^\s*(?:is|would\s+be)\s+(?:illegal|impossible|not\s+legal)\b/i.test(afterTok)) continue;
                if (isPastSentForSan && getBeforeLegalSans().has(san)) continue;
                if (brief?.playedMove?.san && stripLeadingDots(brief.playedMove.san).replace(/[+#!?]+$/g, '') === san) continue;

                const pieceWord = PIECE_WORD_BY_TYPE[pType] || 'piece';
                if (myTypeCounts[pType] === 0 && oppTypeCounts[pType] === 0) {
                    if (hypoLegalSans.has(san)) continue;
                    flaggedIllegalSans.add(san);
                    push(
                        'ILLEGAL_RECOMMENDED_MOVE',
                        `Mentioned ${san}, but neither side has a ${pieceWord} on the board.`,
                        `BOARD ERROR: You have NO ${pieceWord} on the board — check BOARD_ROSTER!`
                    );
                } else if (myTypeCounts[pType] === 0) {
                    const isEllipsisBlack = am.index >= 2 && /\.{2,3}$/.test(s.slice(Math.max(0, am.index - 3), am.index));
                    const clauseStart = Math.max(
                        s.lastIndexOf('—', am.index),
                        s.lastIndexOf('–', am.index),
                        s.lastIndexOf(';', am.index),
                        s.lastIndexOf(',', am.index),
                        s.lastIndexOf(':', am.index)
                    );
                    const localClause = s.slice(clauseStart >= 0 ? clauseStart + 1 : 0, am.index);
                    const hasOppActor = isEllipsisBlack || oppActorClauseRx.test(localClause);
                    const hasPlayerDir = playerDirClauseRx.test(localClause);
                    const oppCanPlay = getOppLegalSans().has(san) || getAfterAskedLegalSans().has(san) || hypoLegalSans.has(san);
                    if (!hasOppActor && (hasPlayerDir || !oppCanPlay)) {
                        flaggedIllegalSans.add(san);
                        push(
                            'ILLEGAL_RECOMMENDED_MOVE',
                            `Recommended ${san}, but player has NO ${pieceWord} on the board.`,
                            `BOARD ERROR: You have NO ${pieceWord} on the board — check BOARD_ROSTER!`
                        );
                    }
                }
            }

            // Explicit reply/continuation SAN verifier ("White plays Qe2+", "Black plays ...", "replies ...")
            // Runs even on blunder-warning sentences ("Nf6 doesn't work because White plays Qe2+") and does NOT excuse already-played moves via beforeFen!
            for (const rpm of s.matchAll(replySanRx)) {
                const lead = clauseLead(s, rpm.index - 18, rpm.index);
                const afterTok = s.slice(rpm.index + rpm[0].length, rpm.index + rpm[0].length + 28);
                if (/\b(?:don't|do\s+not|never|cannot|can't|not|avoid)\s*$/i.test(lead)
                    || /^\s*(?:is|would\s+be)\s+(?:illegal|impossible|not\s+legal)\b/i.test(afterTok)) continue;
                const san = rpm[1].replace(/[+#!?]+$/g, '');
                const legalNow = getMyLegalSans().has(san)
                    || getOppLegalSans().has(san)
                    || hypoLegalSans.has(san)
                    || getAfterAskedLegalSans().has(san)
                    || isLegalAfterSentenceMove(s, san);
                if (!legalNow) {
                    push(
                        'ILLEGAL_RECOMMENDED_MOVE',
                        `Claimed illegal move "${rpm[0]}" (${san} is not legal on the current or post-candidate board).`,
                        `ILLEGAL MOVE: ${san} is NOT a legal move here (check if that piece is already on that square in BOARD_ROSTER).`
                    );
                }
            }

            // (2) Illegal recommended pawn push (e.g. "if you push e5" / "push e5" when no pawn can legally push to e5)
            for (const pm of s.matchAll(recPawnPushRx)) {
                const lead = clauseLead(s, pm.index - 32, pm.index);
                const afterTok = s.slice(pm.index + pm[0].length, pm.index + pm[0].length + 28);
                if (VERB_NEGATION_LEAD_RX.test(lead)
                    || /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|impossible|instead\s+of|before\s+pushing|unlock(?:s|ing)?|prepar(?:e|es|ing)\s+(?:for|a\s+safe))\b/i.test(lead)
                    || /^\s*(?:is|would\s+be)\s+(?:illegal|impossible|not\s+legal|not\s+possible)\b/i.test(afterTok)
                    || /^\s*(?:next|later|soon|safely|after\s+that|down\s+the\s+line)\b/i.test(afterTok)
                    || pawnPrepLeadRx.test(lead)) continue;
                const isExplicitPlayer = Boolean(pm[1] || pm[2]);
                const namedFile = pm[3] ? pm[3].toLowerCase() : null;
                const toSq = pm[4].toLowerCase();
                if (questionPlannedPawns.has(toSq) && /\b(?:before|next|later|soon|safely|unlock|prepar|first|then|after|so\s+you\s+can)\b/i.test(s)) continue;
                const oppMatch = !isExplicitPlayer ? lead.match(oppSubjectLeadRx) : null;
                const oppSubjWord = oppMatch ? oppMatch[1].toLowerCase() : '';
                const isOppSubject = Boolean(
                    oppSubjWord
                    && (oppSubjWord === 'they' || oppSubjWord === 'opponent'
                        || (oppSubjWord === 'white' && opp === 'w')
                        || (oppSubjWord === 'black' && opp === 'b'))
                );
                const matchPawnMove = m => m.piece === 'p' && !m.captured && m.to === toSq && (!namedFile || m.from[0] === namedFile);
                const myPawnLegal = getMyVerboseMoves().some(matchPawnMove);
                const oppPawnLegal = (isOppSubject || isAllowedProphThreatInSent(s, toSq)) && getOppVerboseMoves().some(matchPawnMove);
                const isPastPawnSent = /\b(?:was|were|earlier|previously|could\s+have|should\s+have|had\s+pushed)\b/i.test(s);
                const targetSqOccupied = Boolean(board.get(toSq));
                const beforePawnLegal = (isPastPawnSent || !targetSqOccupied) && getBeforeVerboseMoves().some(m => matchPawnMove(m) && (isOppSubject || m.color === me));
                const hypoPawnLegal = !targetSqOccupied && hypoLegalSans.has(toSq);
                if (!myPawnLegal && !oppPawnLegal && !beforePawnLegal && !hypoPawnLegal) {
                    const occNote = targetSqOccupied ? ` (${toSq} is already occupied)` : '';
                    push(
                        'ILLEGAL_RECOMMENDED_MOVE',
                        `Recommended illegal pawn push to ${toSq} on current FEN${occNote}.`,
                        `Pushing a pawn to ${toSq} is NOT a legal move here${occNote} — check BOARD_ROSTER and LEGAL_MOVES.`
                    );
                }
            }

            // (3) Illegal square target for named piece or active topic piece (e.g. "queen from b6 to d7", "move knight on e4 to f6", "consider moving it to d6 or f5")
            const sentNegatedSqTarget = /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|impossible|instead\s+of|blunder|bad|loses|drops|hangs)\b/i.test(s);
            if (!sentNegatedSqTarget && !MULTI_STEP_MANEUVER_RX.test(s)) {
                const isPastSent = /\b(?:was|were|previously|earlier|before)\b/i.test(s);
                const mentionsCapture = /\b(?:captur|tak|grab|trade|swap|exchang|win)\w*\b/i.test(s);
                const checkedTargets = new Set();

                const checkPieceTarget = (ownerWord, pName, fromSq, toSq, matchIdx) => {
                    if (!toSq) return;
                    const key = `${pName}:${fromSq || ''}:${toSq}`;
                    if (checkedTargets.has(key)) return;
                    checkedTargets.add(key);
                    if (fromSq && fromSq === toSq) return; // handled by ALREADY_ON_SQUARE

                    const lead = clauseLead(s, matchIdx - 24, matchIdx);
                    if (VERB_NEGATION_LEAD_RX.test(lead) || pawnPrepLeadRx.test(lead)) return;

                    const pType = PIECE_WORD_TO_TYPE[pName];
                    const ownerLow = (ownerWord || '').toLowerCase();
                    const fromOcc = fromSq ? board.get(fromSq) : null;
                    const isExplicitOpp = ownerLow === 'their'
                        || (ownerLow.startsWith('white') && opp === 'w')
                        || (ownerLow.startsWith('black') && opp === 'b')
                        || Boolean(!ownerLow && fromOcc && fromOcc.color === opp && fromOcc.type === pType);

                    const matchVerbose = m => m.piece === pType && (!fromSq || m.from === fromSq) && m.to === toSq;
                    const myLegal = getMyVerboseMoves().some(matchVerbose);
                    const oppLegal = getOppVerboseMoves().some(matchVerbose);
                    const beforeLegal = isPastSent && getBeforeVerboseMoves().some(matchVerbose);
                    const hypoLegal = Boolean(hypoBoard && getHypoVerboseMoves().some(matchVerbose));

                    const legalNow = isExplicitOpp ? oppLegal : myLegal;
                    const allowsImplicitOpp = !ownerLow && !isExplicitOpp && oppLegal && /\b(?:they|their|opponent)\b/i.test(s);
                    if (!legalNow && !allowsImplicitOpp && !beforeLegal && !hypoLegal) {
                        const occSameSelf = !fromSq && !isExplicitOpp && board.get(toSq)?.color === me && board.get(toSq)?.type === pType
                            && pieces.filter(p => p.color === me && p.type === pType).length === 1;
                        if (occSameSelf) return; // handled by ALREADY_ON_SQUARE
                        push(
                            'ILLEGAL_RECOMMENDED_MOVE',
                            `Advised moving ${pName}${fromSq ? ` from ${fromSq}` : ''} to ${toSq}, which is NOT a legal 1-ply move.`,
                            `ILLEGAL MOVE: Your ${pName}${fromSq ? ` on ${fromSq}` : ''} CANNOT legally move to ${toSq} here — check LEGAL_MOVES and BOARD_ROSTER.`
                        );
                        return;
                    }

                    // Even if capturing onto toSq is legal, reject non-capture phrasing calling an enemy-occupied square "a safe/empty square"
                    if (!isExplicitOpp && myLegal) {
                        const occTarget = board.get(toSq);
                        const safeEmptyRx = new RegExp(`\\b${toSq}\\b[^.!?]{0,24}\\b(?:safe|empty|open|vacant|unoccupied|free)\\s+square\\b`, 'i');
                        if (occTarget && occTarget.color === opp && safeEmptyRx.test(s) && !mentionsCapture) {
                            push(
                                'ILLEGAL_RECOMMENDED_MOVE',
                                `Advised moving ${pName} to ${toSq} as a safe/empty square, but ${toSq} is occupied by an enemy piece.`,
                                `BOARD ERROR: ${toSq} is occupied by an enemy piece — check BOARD_ROSTER and LEGAL_MOVES.`
                            );
                        }
                    }
                };

                for (const tm of s.matchAll(pieceToSqRx)) {
                    const ownerWord = tm[1] || '';
                    const pName = tm[2].toLowerCase();
                    const fromSq = tm[3] ? tm[3].toLowerCase() : null;
                    checkPieceTarget(ownerWord, pName, fromSq, tm[4].toLowerCase(), tm.index);
                    if (tm[5]) checkPieceTarget(ownerWord, pName, fromSq, tm[5].toLowerCase(), tm.index);
                }
                for (const fm of s.matchAll(pieceFromToRx)) {
                    const ownerWord = fm[1] || '';
                    const pName = fm[2].toLowerCase();
                    const fromSq = fm[3].toLowerCase();
                    checkPieceTarget(ownerWord, pName, fromSq, fm[4].toLowerCase(), fm.index);
                    if (fm[5]) checkPieceTarget(ownerWord, pName, fromSq, fm[5].toLowerCase(), fm.index);
                }
                if (activeTopicPiece) {
                    for (const im of s.matchAll(moveItToSqRx)) {
                        const beforeIt = s.slice(0, im.index);
                        const priorPieces = [...beforeIt.matchAll(/\b(queen|rook|bishop|knight|pawn|king)\b/gi)];
                        const lastPrior = priorPieces.length ? priorPieces[priorPieces.length - 1][1].toLowerCase() : null;
                        if (lastPrior && lastPrior !== activeTopicPiece.name) continue;
                        checkPieceTarget('your', activeTopicPiece.name, activeTopicPiece.square, im[1].toLowerCase(), im.index);
                        if (im[2]) checkPieceTarget('your', activeTopicPiece.name, activeTopicPiece.square, im[2].toLowerCase(), im.index);
                    }
                }
                // "clear path for her/it/your queen to go to d5" (rh_02)
                for (const cm of s.matchAll(clearPathToSqRx)) {
                    const lead = s.slice(Math.max(0, cm.index - 24), cm.index);
                    if (/\b(?:no|not|n't|without|isn't|is\s+not|aren't)\b/i.test(lead)) continue;
                    const pronoun = cm[1] ? cm[1].toLowerCase() : null;
                    let ownerWord = cm[2] || '';
                    let pName = cm[3] ? cm[3].toLowerCase() : null;
                    let fromSq = null;
                    const toSq = cm[4].toLowerCase();
                    const beforePath = s.slice(0, cm.index);
                    const priorLocs = [...beforePath.matchAll(/\b(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight)\s+(?:is\s+)?(?:currently\s+)?(?:sitting\s+|standing\s+)?on\s+([a-h][1-8])\b/gi)];
                    if (pronoun) {
                        if (priorLocs.length) {
                            const lastLoc = priorLocs[priorLocs.length - 1];
                            ownerWord = lastLoc[1] || 'your';
                            pName = lastLoc[2].toLowerCase();
                            fromSq = lastLoc[3].toLowerCase();
                        } else if (pronoun === 'her') {
                            const myQ = pieces.find(p => p.color === me && p.type === 'q');
                            if (myQ) { ownerWord = 'your'; pName = 'queen'; fromSq = myQ.square; }
                        } else if (activeTopicPiece) {
                            ownerWord = 'your';
                            pName = activeTopicPiece.name;
                            fromSq = activeTopicPiece.square;
                        }
                    } else if (pName && priorLocs.length) {
                        const matchLoc = [...priorLocs].reverse().find(l => l[2].toLowerCase() === pName);
                        if (matchLoc) fromSq = matchLoc[3].toLowerCase();
                    }
                    if (pName && ['queen', 'rook', 'bishop', 'knight'].includes(pName)) {
                        checkPieceTarget(ownerWord || 'your', pName, fromSq, toSq, cm.index);
                    }
                }
                // "<piece> is on <sq1> ... go/move/get/slide to <sq2>" (rh_02)
                for (const pm of s.matchAll(pieceIsOnGoToSqRx)) {
                    const gap = pm[4] || '';
                    if (/\b(?:no|not|n't|without|blocked|obstructed|cannot|can't|isn't|aren't)\b/i.test(gap)) continue;
                    const ownerWord = pm[1] || 'your';
                    const pName = pm[2].toLowerCase();
                    const fromSq = pm[3].toLowerCase();
                    const toSq = pm[5].toLowerCase();
                    checkPieceTarget(ownerWord, pName, fromSq, toSq, pm.index);
                }
            }
        }

        // Check if user asked about moving a piece OFF square X (e.g. Nf6 leaves e4), and reply claims opponent captures on X!
        if (effCausal?.counterfactual?.askedUci && !effCausal.counterfactual.isHypotheticalContinuation) {
            const uci = effCausal.counterfactual.askedUci;
            const fromSq = uci.slice(0, 2);
            const toSq = uci.slice(2, 4);
            const movedPiece = board.get(fromSq);
            const askedClean = stripLeadingDots(effCausal.counterfactual.askedSan || '');
            if (fromSq && toSq && fromSq !== toSq && movedPiece && movedPiece.color === me) {
                const capOnFromRx = new RegExp(`(?<![A-Za-z0-9])[KQRBN]?x${fromSq}[+#]?(?![a-z0-9])|\\b(?:captures?|takes?|grabs?|wins?)\\s+(?:your\\s+|the\\s+)?(?:knight|bishop|rook|queen|pawn|piece)\\s+on\\s+${fromSq}\\b`, 'i');
                const afterMoveCapItRx = new RegExp(`\\b(?:after\\s+${escapeRx(askedClean)}|${escapeRx(askedClean)}\\s+(?:lets?|allows?)\\s+(?:them|white|black))[^.!?]{0,45}\\b(?:captures?|takes?|grabs?)\\s+it\\b`, 'i');
                for (const s of sentences) {
                    if (/\b(?:if\s+ignored|if\s+you\s+ignore|if\s+you\s+don't\s+move|currently|standing\s+on)\b/i.test(s)) continue;
                    if (capOnFromRx.test(s) || afterMoveCapItRx.test(s)) {
                        const realRef = effCausal.counterfactual.refutationSummary || effCausal.counterfactual.comparisonSummary || 'Check CAUSAL_TRUTH.';
                        push(
                            'PHANTOM_CAPTURE_AFTER_MOVE',
                            `Claimed opponent captures on ${fromSq} after ${askedClean}, even though ${askedClean} moves that piece off ${fromSq}.`,
                            `IMPOSSIBLE CAPTURE: ${askedClean} moves your piece OFF ${fromSq}, so they CANNOT capture it on ${fromSq}! State the real refutation from CAUSAL_TRUTH: ${realRef}`
                        );
                    }
                }
            }
        }

        // Check if reply recommends a verified counterfactual blunder move
        if (effCausal?.counterfactual && ['blunder', 'mistake'].includes(effCausal.counterfactual.verdict) && effCausal.counterfactual.askedUci) {
            try {
                const recs = getBoardExtractedRecs();
                if (recs.some(r => r.uci === effCausal.counterfactual.askedUci)) {
                    const askedClean = stripLeadingDots(effCausal.counterfactual.askedSan || '');
                    const warnRx = /\b(?:avoid|don't|do\s+not|never|bad|blunder|mistake|loses|drops|hangs|doesn't\s+work)\b/i;
                    if (!warnRx.test(clean)) {
                        push(
                            'RECOMMENDED_VERIFIED_BLUNDER',
                            `Recommended verified ${effCausal.counterfactual.verdict} ${askedClean}.`,
                            `NEVER recommend ${askedClean} — it is a verified ${effCausal.counterfactual.verdict}. State the refutation instead.`
                        );
                    }
                }
            } catch {}
        }

        // Best-Move Contradiction Guard (e.g. ues_01 recommending Kd4 when CAUSAL_TRUTH says Kd6!)
        const cfVerdict = String(effCausal?.counterfactual?.verdict || '').toLowerCase();
        const bestSanRaw = effCausal?.bestMove?.san || effCausal?.counterfactual?.bestAlternativeSan || '';
        const bestSanClean = stripLeadingDots(bestSanRaw).replace(/[+#!?]+$/g, '');
        if (bestSanClean.length >= 2
            && (!brief || !shouldHideMoves(brief.revealPolicy))
            && ['blunder', 'mistake'].includes(cfVerdict)
            && getMyLegalSans().has(bestSanClean)) {
            const bestPieceType = PIECE_NAME_FROM_SAN[bestSanClean[0]]
                || (/^O-O/.test(bestSanClean) ? 'k' : (/^[a-h]/.test(bestSanClean) ? 'p' : null));
            if (bestPieceType) {
                const allowedSans = new Set([bestSanClean]);
                if (askedSanClean) allowedSans.add(askedSanClean.replace(/[+#!?]+$/g, ''));
                if (effCausal?.counterfactual?.bestAlternativeSan) {
                    allowedSans.add(stripLeadingDots(effCausal.counterfactual.bestAlternativeSan).replace(/[+#!?]+$/g, ''));
                }
                if (effCausal?.counterfactual?.comparedMove?.askedSan) {
                    allowedSans.add(stripLeadingDots(effCausal.counterfactual.comparedMove.askedSan).replace(/[+#!?]+$/g, ''));
                }
                const truthCorpus = [
                    ...(Array.isArray(brief?.causalFacts) ? brief.causalFacts : []),
                    ...(Array.isArray(effCausal?.verifiedFacts) ? effCausal.verifiedFacts : []),
                    effCausal?.counterfactual?.comparisonSummary || '',
                    effCausal?.counterfactual?.bestAlternativeSummary || '',
                    effCausal?.counterfactual?.refutationSummary || ''
                ].join(' ');
                for (const tm of truthCorpus.matchAll(/\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/g)) {
                    allowedSans.add(tm[1].replace(/[+#!?]+$/g, ''));
                }

                const recLeadAltRx = /\b(?:play|try|consider|move|step|walk|go\s+with|start\s+with|with|prefer|choose|pick|stay\s+centered\s+with|lead\s+with|recommend(?:ing)?)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8])[+#]?\b/gi;
                const recInsteadRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8])[+#]?\s+(?:instead\b|is\s+(?:better|much\s+better|stronger|much\s+stronger|best|the\s+best|winning))/gi;
                const flaggedContradictions = new Set();

                const checkCandidateRec = (rawMove, sent, idx) => {
                    const san = stripLeadingDots(rawMove).replace(/[+#!?]+$/g, '');
                    if (!san || allowedSans.has(san) || flaggedContradictions.has(san)) return;
                    if (!getMyLegalSans().has(san)) return;
                    const recType = PIECE_NAME_FROM_SAN[san[0]]
                        || (/^O-O/.test(san) ? 'k' : (/^[a-h]/.test(san) ? 'p' : null));
                    if (recType !== bestPieceType) return;
                    const localLead = clauseLead(sent, idx - 26, idx);
                    if (VERB_NEGATION_LEAD_RX.test(localLead) || /\b(?:avoid|instead\s+of|rather\s+than)\b/i.test(localLead)) return;
                    flaggedContradictions.add(san);
                    push(
                        'CONTRADICTS_BEST_MOVE',
                        `Recommended ${san} instead of Stockfish-verified best move ${bestSanClean} from CAUSAL_TRUTH.`,
                        `Recommend the Stockfish-verified best move ${bestSanClean} from CAUSAL_TRUTH — do NOT invent ${san}!`
                    );
                };

                for (const s of sentences) {
                    for (const m of s.matchAll(recLeadAltRx)) {
                        checkCandidateRec(m[1], s, m.index);
                    }
                    for (const m of s.matchAll(recInsteadRx)) {
                        checkCandidateRec(m[1], s, m.index);
                    }
                }
            }
        }

        // LAW #1 — Universal SEE Blunder Guard on EVERY Recommended Move (RECOMMENDED_HANGING_MOVE)
        // Catches any unverified hanging piece/pawn recommendation (e.g. Bc4 SEE -3, Ne4 SEE -3, Nxb5 SEE -1)
        // with ZERO false positives on verified bestMoves, tactical sacrifices, or positively verified causalFacts!
        if (myTurnBoard) {
            const seeExemptUcis = new Set((bestMoves || []).slice(0, 3).map(u => String(u || '').slice(0, 4).toLowerCase()));
            const seeExemptSans = new Set();
            if (effCausal?.bestMove?.uci && effCausal.bestMove.uci.length >= 4) {
                seeExemptUcis.add(effCausal.bestMove.uci.slice(0, 4).toLowerCase());
            }
            if (effCausal?.bestMove?.san) {
                seeExemptSans.add(stripLeadingDots(effCausal.bestMove.san).replace(/[+#!?]+$/g, ''));
            }
            if (effCausal?.counterfactual?.bestAlternativeSan) {
                seeExemptSans.add(stripLeadingDots(effCausal.counterfactual.bestAlternativeSan).replace(/[+#!?]+$/g, ''));
            }
            if (effCausal?.counterfactual && ['strong', 'winning_tactic', 'solid'].includes(cfVerdict)) {
                if (effCausal.counterfactual.askedUci && effCausal.counterfactual.askedUci.length >= 4) {
                    seeExemptUcis.add(effCausal.counterfactual.askedUci.slice(0, 4).toLowerCase());
                }
                if (effCausal.counterfactual.askedSan) {
                    seeExemptSans.add(stripLeadingDots(effCausal.counterfactual.askedSan).replace(/[+#!?]+$/g, ''));
                }
            }
            const globalSacrificeExempt = globalSacrificeExemptEarly;

            if (!globalSacrificeExempt) {
                const candidateMoves = new Map(); // uci -> moveObj
                const addCandidateMove = mv => {
                    if (!mv || !mv.from || !mv.to) return;
                    if (mv.san && mv.san.includes('#')) return; // never reject checkmate
                    const uci = mv.from + mv.to + (mv.promotion || '');
                    if (!candidateMoves.has(uci)) candidateMoves.set(uci, mv);
                };

                // Source A: extractRecommendedMoves (cached lazily once per auditBriefReply call)
                if (/\b(?:play|try|push|take|taking|capture|capturing|grab|chop|smash|snatch|scoop|hit|hitting|win|winning|attack|attacking|send|move|put|jump|hop|bring|drop|slide|swing|plant|park|stick|place|strike|punish|go\s+with|start\s+with|i\s+like)\b/i.test(clean)) {
                    try {
                        const extracted = getMyExtractedRecs();
                        for (const item of extracted) {
                            if (!item?.move) continue;
                            if (item.raw) {
                                const srcSent = sentences.find(st => st.toLowerCase().includes(item.raw.trim().toLowerCase()));
                                if (srcSent && sentNegWarnRx.test(srcSent)) continue;
                            }
                            addCandidateMove(item.move);
                        }
                    } catch {}
                }

                // Source B: Per-sentence recSanRx + English piece movement / "aims for <sq>" / "moving it to <sq>"
                const pieceAimsForSqRx = /\b(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight|king)\s+(?:(?:on|at|from)\s+([a-h][1-8])\s+)?(?:aims?\s+for|aiming\s+for|wants?\s+to\s+(?:land\s+on|jump\s+to|move\s+to|go\s+to|reach)|can\s+(?:jump|move|go|hop|step|slide|swing)\s+(?:to|onto)|could\s+(?:jump|move|go|hop|step|slide|swing)\s+(?:to|onto))\s+([a-h][1-8])(?:\s+(?:or|and)\s+([a-h][1-8]))?\b/gi;
                const myPieceLocRx = /\b(your)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight|king)\s+on\s+([a-h][1-8])\b/gi;
                let lastNamedMyPiece = activeTopicPiece ? { ...activeTopicPiece } : null;

                const isOppOwnerWord = ownerWord => {
                    const low = (ownerWord || '').toLowerCase();
                    return low === 'their' || (low.startsWith('white') && opp === 'w') || (low.startsWith('black') && opp === 'b');
                };

                const addMatchingPieceTarget = (pName, fromSq, toSq) => {
                    const pType = PIECE_WORD_TO_TYPE[pName];
                    if (!pType || !toSq) return;
                    const matches = getMyVerboseMoves().filter(m => m.piece === pType && (!fromSq || m.from === fromSq) && m.to === toSq);
                    if (matches.length === 1) {
                        addCandidateMove(matches[0]);
                    } else if (matches.length > 1) {
                        // Only flag ambiguous multi-piece moves if EVERY legal move of that piece type to toSq hangs material
                        const myFenNow = myTurnBoard.fen();
                        if (matches.every(m => pinAwareSee(myFenNow, m.from, m.to) <= -1)) {
                            addCandidateMove(matches[0]);
                        }
                    }
                };

                for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
                    const s = sentences[sIdx];
                    const sentNeg = /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|not|instead\s+of|blunder|mistake|bad|loses|drops|hangs|doesn't\s+work)\b/i.test(s);

                    // Track most recent player piece mentioned in sentence for pronoun "it" resolution ("Your bishop on e2... Try moving it to c4")
                    const locMatches = [...s.matchAll(myPieceLocRx)];
                    if (locMatches.length) {
                        const last = locMatches[locMatches.length - 1];
                        const pName = last[2].toLowerCase();
                        const sq = last[3].toLowerCase();
                        if (board.get(sq)?.color === me && board.get(sq)?.type === PIECE_WORD_TO_TYPE[pName]) {
                            lastNamedMyPiece = { square: sq, type: PIECE_WORD_TO_TYPE[pName], name: pName };
                        }
                    }

                    if (sentNeg) continue;

                    // recSanRx (e.g. "Consider Bc4", "Try Ne4", "Start with Nxb5")
                    for (const rm of s.matchAll(recSanRx)) {
                        const lead = clauseLead(s, rm.index - 24, rm.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead) || oppActorClauseRx.test(lead)) continue;
                        const sanClean = rm[1].replace(/[+#!?]+$/g, '');
                        const mv = getMyVerboseMoves().find(m => m.san.replace(/[+#!?]+$/g, '') === sanClean);
                        if (mv) addCandidateMove(mv);
                    }

                    // pieceToSqRx ("Consider moving your knight to e4", "Try moving your bishop on e2 to c4 or b5")
                    for (const tm of s.matchAll(pieceToSqRx)) {
                        const lead = clauseLead(s, tm.index - 24, tm.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead) || isOppOwnerWord(tm[1])) continue;
                        const pName = tm[2].toLowerCase();
                        const fromSq = tm[3] ? tm[3].toLowerCase() : null;
                        if (fromSq && board.get(fromSq)?.color === opp) continue;
                        addMatchingPieceTarget(pName, fromSq, tm[4].toLowerCase());
                        if (tm[5]) addMatchingPieceTarget(pName, fromSq, tm[5].toLowerCase());
                    }

                    // pieceFromToRx ("knight from c3 to b5")
                    for (const fm of s.matchAll(pieceFromToRx)) {
                        const lead = clauseLead(s, fm.index - 24, fm.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead) || isOppOwnerWord(fm[1])) continue;
                        const pName = fm[2].toLowerCase();
                        const fromSq = fm[3].toLowerCase();
                        if (board.get(fromSq)?.color !== me) continue;
                        addMatchingPieceTarget(pName, fromSq, fm[4].toLowerCase());
                        if (fm[5]) addMatchingPieceTarget(pName, fromSq, fm[5].toLowerCase());
                    }

                    // moveItToSqRx ("Try moving it to c4 or b5")
                    if (lastNamedMyPiece) {
                        for (const im of s.matchAll(moveItToSqRx)) {
                            const lead = clauseLead(s, im.index - 24, im.index);
                            if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                            const beforeIt = s.slice(0, im.index);
                            const priorPieces = [...beforeIt.matchAll(/\b(queen|rook|bishop|knight|pawn|king)\b/gi)];
                            const lastPrior = priorPieces.length ? priorPieces[priorPieces.length - 1][1].toLowerCase() : null;
                            if (lastPrior && lastPrior !== lastNamedMyPiece.name) continue;
                            addMatchingPieceTarget(lastNamedMyPiece.name, lastNamedMyPiece.square, im[1].toLowerCase());
                            if (im[2]) addMatchingPieceTarget(lastNamedMyPiece.name, lastNamedMyPiece.square, im[2].toLowerCase());
                        }
                    }

                    // pieceAimsForSqRx ("Your knight on c3 aims for b5")
                    for (const am of s.matchAll(pieceAimsForSqRx)) {
                        const lead = clauseLead(s, am.index - 24, am.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead) || isOppOwnerWord(am[1])) continue;
                        const pName = am[2].toLowerCase();
                        const fromSq = am[3] ? am[3].toLowerCase() : null;
                        if (fromSq && board.get(fromSq)?.color === opp) continue;
                        addMatchingPieceTarget(pName, fromSq, am[4].toLowerCase());
                        if (am[5]) addMatchingPieceTarget(pName, fromSq, am[5].toLowerCase());
                    }
                }

                if (candidateMoves.size > 0) {
                    const myFenNow = myTurnBoard.fen();
                    for (const [uci, move] of candidateMoves) {
                        const sanClean = move.san.replace(/[+#!?]+$/g, '');
                        if (seeExemptUcis.has(uci.slice(0, 4).toLowerCase())) continue;
                        if (seeExemptSans.has(sanClean)) continue;
                        if (isSanInPositiveCausalFacts(sanClean)) continue;

                        let see = 0;
                        try {
                            see = pinAwareSee(myFenNow, move.from, move.to);
                        } catch {
                            continue;
                        }
                        if (see <= -1) {
                            push(
                                'RECOMMENDED_HANGING_MOVE',
                                `Recommended hanging move ${move.san} (${move.from}->${move.to}) with pin-aware SEE ${see}.`,
                                `BLUNDER ERROR: ${move.san} immediately hangs material (SEE ${see})! NEVER invent unverified moves — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    }
                }

                // LAW #1b — Plain-English Hanging Move Guard (PLAIN_ENGLISH_BLUNDER_MOVE, e.g. "move your knight to b5" into a6 pawn!)
                const plainEngHangRx = /\b(?:move|moving|put|putting|bring|bringing|send|sending|hop|hopping|reroute|rerouting|play|playing|jump|jumping|land|landing|swing|swinging|slide|sliding|place|placing)\s+(?:(?:your|the)\s+)?(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king)\s+(?:(?:from|on|at)\s+([a-h][1-8])\s+)?(?:to|onto)\s+([a-h][1-8])\b/gi;
                const myFenPlain = myTurnBoard.fen();
                const flaggedPlainUcis = new Set();
                for (const s of sentences) {
                    for (const pm of s.matchAll(plainEngHangRx)) {
                        const lead = clauseLead(s, Math.max(0, pm.index - 28), pm.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead)
                            || /\b(?:avoid|instead\s+of|rather\s+than|blunder|hangs|loses|drops|bad|mistake|if\s+they|when\s+they)\b/i.test(lead)
                            || oppActorClauseRx.test(lead)) continue;
                        const pType = PIECE_WORD_TO_TYPE[pm[1].toLowerCase()];
                        const fromSq = pm[2] ? pm[2].toLowerCase() : null;
                        const toSq = pm[3].toLowerCase();
                        if (!pType) continue;
                        const legalMatch = getMyVerboseMoves().filter(m => m.piece === pType && (!fromSq || m.from === fromSq) && m.to === toSq);
                        if (!legalMatch.length) continue;
                        const mv = legalMatch[0];
                        if (mv.san && mv.san.includes('#')) continue;
                        const uci4 = (mv.from + mv.to).toLowerCase();
                        const sanClean = mv.san.replace(/[+#!?]+$/g, '');
                        if (flaggedPlainUcis.has(uci4) || seeExemptUcis.has(uci4) || seeExemptSans.has(sanClean) || isSanInPositiveCausalFacts(sanClean)) continue;
                        if (legalMatch.length > 1 && !legalMatch.every(m => { try { return pinAwareSee(myFenPlain, m.from, m.to) <= -1; } catch { return false; } })) continue;

                        let seeVal = 0;
                        try { seeVal = pinAwareSee(myFenPlain, mv.from, mv.to); } catch { continue; }
                        const cheaperEnemyAtks = pieces.filter(p =>
                            p.color === opp
                            && (PIECE_VAL_BRIEF[p.type] || 0) < (PIECE_VAL_BRIEF[pType] || 0)
                            && attacksFrom(myTurnBoard, p.square).includes(toSq)
                        );
                        if (seeVal <= -1 || (cheaperEnemyAtks.length > 0 && seeVal < 0)) {
                            flaggedPlainUcis.add(uci4);
                            push(
                                'PLAIN_ENGLISH_BLUNDER_MOVE',
                                `Plain-English move recommendation "${pm[0]}" (${mv.san}) hangs material to ${cheaperEnemyAtks[0] ? `${PIECE_WORD_BY_TYPE[cheaperEnemyAtks[0].type]} on ${cheaperEnemyAtks[0].square}` : 'enemy recapture'} (SEE ${seeVal}).`,
                                `BLUNDER ERROR: Moving your ${pm[1].toLowerCase()} to ${toSq} (${mv.san}) immediately loses material! Stick strictly to VERIFIED_DRAFT and CAUSAL_TRUTH.`
                            );
                        }
                    }
                }
            }
        }

        // 4b. Fast (<2 ms) Deterministic Board-Geometry & Pin Verifier Suite
        const getMoveCandidates = (preferAfterAsked = false) => {
            const afterAsked = getAfterAskedCandidate();
            const base = [
                ...(board.turn() === me
                    ? [{ board: myTurnBoard, moves: getMyVerboseMoves() }, { board: getOppTurnBoard(), moves: getOppVerboseMoves() }]
                    : [{ board: getOppTurnBoard(), moves: getOppVerboseMoves() }, { board: myTurnBoard, moves: getMyVerboseMoves() }]),
                ...(beforeBoard ? [{ board: beforeBoard, moves: getBeforeVerboseMoves() }] : [])
            ];
            if (!afterAsked) return base;
            return preferAfterAsked ? [afterAsked, ...base] : [...base, afterAsked];
        };

        // (0) Self-Attack Absurdity Gate (0.05 ms — catches rh_02 "Your queen on b6 is currently under pressure from your knight on e7")
        const selfAttackPassiveRx = /\b(your|their|white'?s|black'?s)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)(?:\s+on\s+[a-h][1-8])?\s+(?:is\s+|are\s+)?(?:currently\s+|directly\s+|being\s+)?(under\s+(?:pressure|attack|fire|threat)|attacked|threatened|pinned|targeted)\s+(?:from|by)\s+(your|their|white'?s|black'?s)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)(?:\s+on\s+[a-h][1-8])?\b/gi;
        const selfAttackActiveRx = /\b(your|their|white'?s|black'?s)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)(?:\s+on\s+[a-h][1-8])?\s+(?:is\s+)?(?:currently\s+|directly\s+)?(attack(?:s|ing)?|threaten(?:s|ing)?|pin(?:s|ning)?|target(?:s|ing)?)\s+(your|their|white'?s|black'?s)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)(?:\s+on\s+[a-h][1-8])?\b/gi;
        const normSelfOwner = o => {
            const low = o.toLowerCase();
            if (low === 'your') return me;
            if (low === 'their') return opp;
            return low.startsWith('white') ? 'w' : 'b';
        };
        for (const s of sentences) {
            for (const rx of [selfAttackPassiveRx, selfAttackActiveRx]) {
                for (const sam of s.matchAll(rx)) {
                    if (normSelfOwner(sam[1]) !== normSelfOwner(sam[4])) continue;
                    const verbPos = sam[0].toLowerCase().indexOf(sam[3].toLowerCase());
                    const beforeVerb = clauseLead(s, sam.index, sam.index + Math.max(0, verbPos));
                    if (VERB_NEGATION_LEAD_RX.test(beforeVerb)) continue;
                    push(
                        'GEOMETRIC_ATTACK_LIE',
                        `Self-attack absurdity: claimed ${sam[1]} ${sam[2]} is ${sam[3]} ${sam[4]} ${sam[5]} (friendly pieces cannot attack/pin each other).`,
                        'BOARD ERROR: Friendly pieces can NEVER attack, threaten, pin, or pressure each other — stick strictly to BOARD_ROSTER and CAUSAL_TRUTH.'
                    );
                }
            }
        }

        // (1) Direct Attack/Defense Ray & Universal Pure-Geometry Verifier (GEOMETRIC_ATTACK_LIE)
        const staticAttackRayRx = /\b(?:(?:a|an|your|their|white'?s|black'?s|the)\s+)?(?:(?:white|black)\s+)?(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king|pawn)\s+(?:on|at|to|onto|from)\s+([a-h][1-8])\s+(?:(?:is|can|could|will|would|may|might)\s+)?(?:now\s+)?(?:also\s+)?(?:directly\s+)?(attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?|defend(?:s|ing)?|protect(?:s|ing)?|guard(?:s|ing)?|support(?:s|ing)?)\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king|pawn)\s+on\s+)?([a-h][1-8])\b/gi;
        const captureWithPieceOnSqRx = /\b(?:capture|take|grab|win)(?:s|ing)?\s+(?:(it)|(?:your|their|white'?s|black'?s|the)\s+(?:(?:light|dark)-squared\s+)?(queen|rook|bishop|knight|pawn|piece)(?:\s+on\s+([a-h][1-8]))?|on\s+([a-h][1-8]))\s+with\s+(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king|pawn)\s+on\s+([a-h][1-8])\b/gi;
        const resolvedPlayedTo = (() => {
            if (brief?.playedMove?.to) return String(brief.playedMove.to).toLowerCase();
            if (beforeFen && fen) {
                try {
                    const inferred = findPlayedMove(beforeFen, fen);
                    if (inferred?.to) return String(inferred.to).toLowerCase();
                } catch {}
            }
            return null;
        })();
        const falseNegAttackRx = /\b(?:(?:a|an|your|their|white'?s|black'?s|the)\s+)?(?:(?:white|black)\s+)?(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king|pawn)\s+(?:on|at)\s+([a-h][1-8])\s+(?:is\s+not|isn't|does\s+not|doesn't|cannot|can't|is\s+no\s+longer)\s+(?:currently\s+)?(?:actually\s+)?(?:directly\s+)?(attack(?:ing)?|hit(?:ting)?|target(?:ing)?|threaten(?:ing)?)\s+(?:(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:white|black)\s+)?(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|([a-h][1-8])|(it))\b/gi;
        const moveAttackPieceRx = /\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)(?:(?:,\s*(?:which|that)\s+|\s+(?:to|and)\s+|\s+)(?:(?:can|could|will|would|may|might|also|directly|immediately|now)\s+){0,2}(attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?|pin(?:s|ning)?|fork(?:s|ing)?)|,\s*(?:(?:also|directly|immediately)\s+)?(attacking|hitting|targeting|threatening|pinning|forking))\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(queen|rook|bishop|knight|king)\b/gi;
        const moveAttackSqRx = /\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)(?:(?:,\s*(?:which|that)\s+|\s+(?:to|and)\s+|\s+)(?:(?:can|could|will|would|may|might|also|directly|immediately|now)\s+){0,2}(attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?|defend(?:s|ing)?|protect(?:s|ing)?|guard(?:s|ing)?|support(?:s|ing)?)|,\s*(?:(?:also|directly|immediately)\s+)?(attacking|hitting|targeting|threatening|defending|protecting|guarding|supporting))\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen|king)\s+on\s+)?([a-h][1-8])\b/gi;
        const fromSqItAttackRx = /\b(?:from|on|at)\s+([a-h][1-8])(?:,\s*|\s+)(?:it|the\s+(knight|bishop|rook|queen))\s+(?:(?:can|could|will|would|may|might|also|directly|immediately)\s+){0,2}(attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?|defend(?:s|ing)?|protect(?:s|ing)?|guard(?:s|ing)?|support(?:s|ing)?)\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen|king)\s+on\s+)?([a-h][1-8])\b/gi;
        const originForMoveRx = /\b(?:your|their|white'?s|black'?s|the)\s+(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])([^.!?]{0,45})\b([KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?)\b/gi;
        const topicPieceWord = String(brief?.activeTopic || '').toLowerCase().match(/\b(knight|bishop|rook|queen|king)\b/)?.[1]
            || (effCausal?.topicPieceAnalysis?.piece?.type ? PIECE_WORD_BY_TYPE[effCausal.topicPieceAnalysis.piece.type] : null);
        const INDIRECT_ATTACK_RX = /\b(?:eventually|later|indirectly|in\s+two\s+moves|in\s+a\s+few\s+moves)\b/i;

        for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
            const s = sentences[sIdx];
            const isDiscovered = /\b(?:discover(?:ed|s|ing)|uncover(?:s|ing)|opens?\s+(?:the|a)\s+(?:diagonal|file|rank|line))\b/i.test(s);
            const isProphPreventionSent = /\b(?:stops?|stopping|prevents?|preventing|keeps?|keeping)\b[^.!?]{0,40}\b(?:from|out(?:\s+of)?)\b|\bif\s+it\s+were\b|\bbefore\s+(?:they|white|black|the\s+opponent|their)\b[^.!?]{0,25}\bcan\b|\bthreatening\s+to\s+(?:jump|play|land|hop|swing|slide|move|push)\b/i.test(s);
            const preferAfterAsked = Boolean(
                askedFromSq && askedDestSq
                && (/\bafter\b/i.test(s) || (askedSanClean && s.includes(askedSanClean.replace(/[+#!?]+$/g, ''))))
            );

            // (1A) Static & hypothetical piece-on-sq attacks/defends targetSq (including universal pure piece geometry!)
            if (!isDiscovered) {
                for (const am of s.matchAll(staticAttackRayRx)) {
                    const verbOffset = am[0].toLowerCase().indexOf(am[3].toLowerCase());
                    const beforeVerb = clauseLead(s, am.index + verbOffset - 28, am.index + verbOffset);
                    if (VERB_NEGATION_LEAD_RX.test(beforeVerb) || INDIRECT_ATTACK_RX.test(beforeVerb) || isProphPreventionSent) continue;
                    const pName = am[1].toLowerCase();
                    const fromSq = am[2].toLowerCase();
                    const toSq = am[5].toLowerCase();
                    const expectedType = PIECE_WORD_TO_TYPE[pName];
                    if (expectedType !== 'p' && !canPieceGeometricallyReach(expectedType, fromSq, toSq)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${pName} on ${fromSq} ${am[3]} ${toSq}, which is geometrically impossible for a ${pName}.`,
                            `GEOMETRIC ERROR: A ${pName} on ${fromSq} can NEVER reach ${toSq} — stick strictly to CAUSAL_TRUTH.`
                        );
                        continue;
                    }
                    const occ = board.get(fromSq);
                    if (occ && occ.type === expectedType) {
                        const hitsNow = fromSq !== toSq && attacksFrom(board, fromSq).includes(toSq);
                        const isPast = /\b(?:was|were|previously|earlier|before)\b/i.test(s);
                        const hitsBefore = isPast && beforeBoard && beforeBoard.get(fromSq)?.type === expectedType
                            && attacksFrom(beforeBoard, fromSq).includes(toSq);
                        if (!hitsNow && !hitsBefore) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${pName} on ${fromSq} ${am[3]} ${toSq}, which is geometrically false on the board.`,
                                `GEOMETRIC ERROR: The ${pName} on ${fromSq} does NOT attack or defend ${toSq} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    }
                }

                // (1A0) Capture-ray geometry verifier (uep_01: "Black can take it with their bishop on c8" when Bc8 cannot reach c5!)
                for (const cm of s.matchAll(captureWithPieceOnSqRx)) {
                    const lead = clauseLead(s, cm.index - 28, cm.index);
                    if (VERB_NEGATION_LEAD_RX.test(lead) || INDIRECT_ATTACK_RX.test(lead)) continue;
                    const isIt = Boolean(cm[1]);
                    const targetWord = cm[2] ? cm[2].toLowerCase() : null;
                    let targetSq = (cm[3] || cm[4] || '').toLowerCase() || null;
                    const attackerOwner = cm[5] ? cm[5].toLowerCase() : 'the';
                    const attackerName = cm[6].toLowerCase();
                    const fromSq = cm[7].toLowerCase();
                    const attackerType = PIECE_WORD_TO_TYPE[attackerName];
                    const checkBoard = (preferAfterAsked && getAfterAskedCandidate()?.board) || board;

                    if (!targetSq && targetWord && targetWord !== 'piece') {
                        const tType = PIECE_WORD_TO_TYPE[targetWord];
                        const atkOcc = checkBoard.get(fromSq);
                        const wantCol = atkOcc ? (atkOcc.color === 'w' ? 'b' : 'w') : me;
                        const matching = scanBoardPieces(checkBoard).filter(p => p.color === wantCol && p.type === tType);
                        if (matching.length === 1) targetSq = matching[0].square;
                    }
                    if (!targetSq && (isIt || targetWord)) {
                        targetSq = resolvedPlayedTo
                            || (preferAfterAsked ? askedDestSq : null)
                            || effCausal?.topicPieceAnalysis?.square?.toLowerCase()
                            || brief?.steering?.primaryFocus?.square?.toLowerCase()
                            || brief?.steering?.topic?.focusSquare?.toLowerCase()
                            || askedDestSq
                            || null;
                        if (!targetSq) {
                            const prevTxt = sIdx > 0 ? `${sentences[sIdx - 1]} ${s.slice(0, cm.index)}` : s.slice(0, cm.index);
                            const prevLoc = [...prevTxt.matchAll(/\b(?:(?:pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])|[KQRBN][a-h]?[1-8]?x?([a-h][1-8])[+#]?)\b/gi)]
                                .map(m => (m[1] || m[2]).toLowerCase())
                                .filter(sq => sq !== fromSq)
                                .pop();
                            if (prevLoc) targetSq = prevLoc;
                        }
                    }

                    if (!targetSq || targetSq === fromSq) continue;
                    const geomOk = attackerType === 'p' ? true : canPieceGeometricallyReach(attackerType, fromSq, targetSq);
                    const occ = checkBoard.get(fromSq);
                    const rayOk = occ && occ.type === attackerType
                        ? attacksFrom(checkBoard, fromSq).includes(targetSq)
                        : geomOk;
                    if (!geomOk || !rayOk) {
                        const atkCol = occ?.color || (attackerOwner === 'your' ? me : attackerOwner === 'their' ? opp : (attackerOwner.startsWith('white') ? 'w' : attackerOwner.startsWith('black') ? 'b' : null));
                        const realAtks = atkCol
                            ? scanBoardPieces(checkBoard)
                                .filter(p => p.color === atkCol && attacksFrom(checkBoard, p.square).includes(targetSq))
                                .map(p => `${PIECE_WORD_BY_TYPE[p.type]} on ${p.square}`)
                            : [];
                        const realHint = realAtks.length ? ` (actual attacker: ${realAtks[0]})` : '';
                        const ownerLabel = attackerOwner === 'the' ? 'The' : (attackerOwner[0].toUpperCase() + attackerOwner.slice(1));
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed capture on ${targetSq} with ${attackerName} on ${fromSq}, which cannot reach ${targetSq}${realHint}.`,
                            `BOARD ERROR: ${ownerLabel} ${attackerName} on ${fromSq} CANNOT reach ${targetSq}${realHint} — check BOARD_ROSTER!`
                        );
                    }
                }

                // (1A1) False-negation attack lie verifier (ct_07: "the black bishop on g4 is not attacking it" when Bg4 DOES attack f3!)
                for (const nm of s.matchAll(falseNegAttackRx)) {
                    const pName = nm[1].toLowerCase();
                    const fromSq = nm[2].toLowerCase();
                    const expectedType = PIECE_WORD_TO_TYPE[pName];
                    const occ = board.get(fromSq);
                    if (!occ || occ.type !== expectedType) continue;
                    let toSq = (nm[4] || nm[5] || '').toLowerCase() || null;
                    if (!toSq && nm[6]) {
                        const beforeNeg = s.slice(0, nm.index);
                        const priorSqMatches = [...beforeNeg.matchAll(/\b(?:pawn|knight|bishop|rook|queen|king)\s+(?:is\s+)?on\s+([a-h][1-8])\b/gi)]
                            .map(m => m[1].toLowerCase())
                            .filter(sq => sq !== fromSq);
                        if (priorSqMatches.length) {
                            toSq = priorSqMatches[priorSqMatches.length - 1];
                        } else if (askedFromSq) {
                            const postMoveIt = /\b(?:after|once|lands?\s+on|moves?\s+to)\b/i.test(beforeNeg);
                            toSq = postMoveIt && askedDestSq ? askedDestSq : askedFromSq;
                        } else {
                            toSq = effCausal?.topicPieceAnalysis?.square?.toLowerCase()
                                || brief?.steering?.primaryFocus?.square?.toLowerCase()
                                || brief?.steering?.topic?.focusSquare?.toLowerCase()
                                || (sIdx > 0
                                    ? [...sentences[sIdx - 1].matchAll(/\b(?:pawn|knight|bishop|rook|queen|king)\s+(?:is\s+)?on\s+([a-h][1-8])\b/gi)]
                                        .map(m => m[1].toLowerCase())
                                        .filter(sq => sq !== fromSq)
                                        .pop()
                                    : null)
                                || null;
                        }
                    }
                    if (toSq && fromSq !== toSq && attacksFrom(board, fromSq).includes(toSq)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Falsely denied attack: ${pName} on ${fromSq} DOES attack ${toSq}.`,
                            `BOARD ERROR: The ${pName} on ${fromSq} DOES attack ${toSq} — explain why the move works tactically instead of denying the attack!`
                        );
                    }
                }
            }

            // (1A2) Moving-piece origin verifier (e.g. "your knight on f3 delivers checkmate with Nd5#")
            for (const om of s.matchAll(originForMoveRx)) {
                const pName = om[1].toLowerCase();
                const fromSq = om[2].toLowerCase();
                const gap = om[3] || '';
                const sanTok = om[4];
                const toSq = om[5].toLowerCase();
                if (!/^[KQRBN]/.test(sanTok)) continue;
                const pType = PIECE_WORD_TO_TYPE[pName];
                if (PIECE_NAME_FROM_SAN[sanTok[0]] !== pType) continue;
                if (VERB_NEGATION_LEAD_RX.test(gap)) continue;
                if (/\b(?:while|whereas|then|other\s+(?:knight|bishop|rook|queen)|first|after|before|instead\s+of|rather\s+than|replaces?|supports?|protects?|defends?|helps?)\b|[,;—]\s*(?:and|then|so|while|but)\b|\b[a-h][1-8]\b/i.test(gap)) continue;
                if (!canPieceGeometricallyReach(pType, fromSq, toSq)) {
                    push(
                        'GEOMETRIC_ATTACK_LIE',
                        `Claimed ${pName} on ${fromSq} plays ${sanTok}, but a ${pName} on ${fromSq} cannot geometrically reach ${toSq}.`,
                        `GEOMETRIC ERROR: Your ${pName} on ${fromSq} CANNOT play ${sanTok} — check which piece actually reaches ${toSq}.`
                    );
                }
            }

            // (1B) Move-attack claim against piece type (e.g. "Nxe5 attacks their queen", "Nb5, which attacks your queen")
            if (!isDiscovered) {
                for (const mm of s.matchAll(moveAttackPieceRx)) {
                    const sanTok = mm[1];
                    const verb = mm[2] || mm[3];
                    const targetWord = mm[4].toLowerCase();
                    const prefix = clauseLead(s, mm.index - 25, mm.index);
                    const beforeVerb = clauseLead(s, mm.index - 10, mm.index + mm[0].toLowerCase().indexOf(verb.toLowerCase()));
                    if (VERB_NEGATION_LEAD_RX.test(prefix) || VERB_NEGATION_LEAD_RX.test(beforeVerb) || INDIRECT_ATTACK_RX.test(beforeVerb)) continue;
                    if (sanTok.length === 2 && /\b(?:on|at|from|to|square)\s+$/i.test(prefix)) continue;

                    const played = playSanOnCandidateBoards(sanTok, getMoveCandidates(preferAfterAsked));
                    if (played) {
                        const { afterBoard, move } = played;
                        const targetType = PIECE_WORD_TO_TYPE[targetWord];
                        const enemyCol = move.color === 'w' ? 'b' : 'w';
                        const rayHits = attacksFrom(afterBoard, move.to);
                        let hitsTarget = rayHits.some(sq => {
                            const p = afterBoard.get(sq);
                            return p && p.color === enemyCol && p.type === targetType;
                        });
                        if (!hitsTarget && /^pin/i.test(verb)) {
                            try {
                                hitsTarget = relativePins(afterBoard.fen(), enemyCol).some(
                                    p => p.pinner === move.to && (p.pinnedType === targetType || p.behindType === targetType)
                                );
                            } catch {}
                        }
                        if (!hitsTarget) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${sanTok} ${verb} ${targetWord}, but after ${move.san} the piece on ${move.to} does not hit any enemy ${targetWord}.`,
                                `GEOMETRIC ERROR: ${move.san} does NOT ${verb.replace(/s$/, '')} their ${targetWord} — speak ONLY verified facts from CAUSAL_TRUTH.`
                            );
                        }
                    }
                }

                // (1C) Move-attack claim against target square (e.g. "Nf8 attacks g2", "Qd3, which attacks your rook on e8")
                for (const sm of s.matchAll(moveAttackSqRx)) {
                    const sanTok = sm[1];
                    const verb = sm[2] || sm[3];
                    const targetSq = sm[4].toLowerCase();
                    const prefix = clauseLead(s, sm.index - 25, sm.index);
                    const beforeVerb = clauseLead(s, sm.index - 10, sm.index + sm[0].toLowerCase().indexOf(verb.toLowerCase()));
                    if (VERB_NEGATION_LEAD_RX.test(prefix) || VERB_NEGATION_LEAD_RX.test(beforeVerb) || INDIRECT_ATTACK_RX.test(beforeVerb)) continue;
                    if (sanTok.length === 2 && /\b(?:on|at|from|to|square)\s+$/i.test(prefix)) continue;

                    const sanPieceType = PIECE_NAME_FROM_SAN[sanTok[0]] || null;
                    const sanDestSq = sanTok.match(/([a-h][1-8])[+#]?$/i)?.[1]?.toLowerCase() || null;
                    if (sanPieceType && sanDestSq && !canPieceGeometricallyReach(sanPieceType, sanDestSq, targetSq)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${sanTok} ${verb} ${targetSq}, which is geometrically impossible from ${sanDestSq}.`,
                            `GEOMETRIC ERROR: A ${PIECE_WORD_BY_TYPE[sanPieceType]} on ${sanDestSq} CANNOT reach ${targetSq} — speak ONLY verified facts from CAUSAL_TRUTH.`
                        );
                        continue;
                    }

                    const played = playSanOnCandidateBoards(sanTok, getMoveCandidates(preferAfterAsked));
                    if (played) {
                        const { afterBoard, move } = played;
                        if (/^(?:defend|protect|guard|support)/i.test(verb) && move.from === targetSq) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Self-origin defense absurdity: claimed ${sanTok} ${verb} ${targetSq}, but ${move.san} moves FROM ${targetSq} (vacating it).`,
                                `BOARD ERROR: ${move.san} moves away from ${targetSq} — it vacates ${targetSq} rather than defending it!`
                            );
                            continue;
                        }
                        if (!attacksFrom(afterBoard, move.to).includes(targetSq)) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${sanTok} ${verb} ${targetSq}, but from ${move.to} that piece cannot reach ${targetSq}.`,
                                `GEOMETRIC ERROR: ${move.san} does NOT reach ${targetSq} — speak ONLY verified facts from CAUSAL_TRUTH.`
                            );
                        }
                    } else if (sanPieceType && /^(?:defend|protect|guard|support)/i.test(verb) && myTypeCounts[sanPieceType] === 1) {
                        const solePiece = pieces.find(p => p.color === me && p.type === sanPieceType);
                        if (solePiece && solePiece.square === targetSq) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Self-origin defense absurdity: claimed ${sanTok} ${verb} ${targetSq}, but your only ${PIECE_WORD_BY_TYPE[sanPieceType]} moves FROM ${targetSq}.`,
                                `BOARD ERROR: ${sanTok} moves your ${PIECE_WORD_BY_TYPE[sanPieceType]} away from ${targetSq} rather than defending it!`
                            );
                        }
                    }
                }

                // (1C1) False "moves safely" on equal/recaptured trade capture (e.g. "Bxe4 moves your bishop safely" when Qxe4 recaptures!)
                if (myTurnBoard) {
                    const capMovesSafelyRx = /\b([KQRBN]?[a-h]?[1-8]?x[a-h][1-8])[+#]?\s+(?:moves?|gets?|brings?|steps?|slides?|jumps?|pulls?|retreats?)\s+(?:your|the)\s+(?:queen|rook|bishop|knight|pawn|piece)\s+(?:safely|to\s+safety)\b|\b([KQRBN]?[a-h]?[1-8]?x[a-h][1-8])[+#]?\s+(?:is\s+a\s+)?(?:safe\s+retreat|safely\s+moves?\s+(?:your|the)\s+(?:queen|rook|bishop|knight|pawn|piece))\b/gi;
                    for (const csm of s.matchAll(capMovesSafelyRx)) {
                        const capSan = csm[1] || csm[2];
                        const lead = clauseLead(s, csm.index - 24, csm.index);
                        if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                        const playedCap = playSanOnCandidateBoards(capSan, [{ board: myTurnBoard, moves: getMyVerboseMoves() }]);
                        if (playedCap && playedCap.move.captured) {
                            const oppCanRecapture = playedCap.afterBoard.moves({ verbose: true }).some(m => m.to === playedCap.move.to && m.captured);
                            let capSee = 0;
                            try { capSee = pinAwareSee(myTurnBoard.fen(), playedCap.move.from, playedCap.move.to); } catch {}
                            if (oppCanRecapture && capSee <= 0) {
                                push(
                                    'GEOMETRIC_ATTACK_LIE',
                                    `Claimed capture ${capSan} moves the piece safely, but the opponent immediately recaptures on ${playedCap.move.to}.`,
                                    `BOARD ERROR: ${capSan} is a trade (they recapture on ${playedCap.move.to}), NOT moving your piece to safety!`
                                );
                            }
                        }
                    }
                }

                // (1C2) "from f8 it attacks g2" / "from b5 the knight hits b2" universal pure geometry check
                for (const fm of s.matchAll(fromSqItAttackRx)) {
                    const fromSq = fm[1].toLowerCase();
                    const explicitPiece = fm[2] ? fm[2].toLowerCase() : null;
                    const verb = fm[3];
                    const targetSq = fm[4].toLowerCase();
                    const verbOffset = fm[0].toLowerCase().indexOf(verb.toLowerCase());
                    const beforeVerb = clauseLead(s, fm.index, fm.index + verbOffset);
                    if (VERB_NEGATION_LEAD_RX.test(beforeVerb) || INDIRECT_ATTACK_RX.test(beforeVerb)) continue;

                    let pType = explicitPiece ? PIECE_WORD_TO_TYPE[explicitPiece] : null;
                    if (!pType) {
                        const sanToFrom = clean.match(new RegExp(`\\b([NBRQ])[a-h]?[1-8]?x?${fromSq}[+#]?\\b`));
                        if (sanToFrom) pType = PIECE_NAME_FROM_SAN[sanToFrom[1]];
                    }
                    if (!pType) {
                        const beforeClause = s.slice(0, fm.index);
                        const priorPieces = [...beforeClause.matchAll(/\b(knight|bishop|rook|queen|pawn|king)\b/gi)];
                        const lastWord = priorPieces.length ? priorPieces[priorPieces.length - 1][1].toLowerCase() : null;
                        if (lastWord && ['knight', 'bishop', 'rook', 'queen'].includes(lastWord)) {
                            pType = PIECE_WORD_TO_TYPE[lastWord];
                        } else if (!lastWord) {
                            const occ = board.get(fromSq);
                            if (occ && ['n', 'b', 'r', 'q'].includes(occ.type)) pType = occ.type;
                            else if (topicPieceWord && topicPieceWord !== 'king') pType = PIECE_WORD_TO_TYPE[topicPieceWord];
                        }
                    }
                    if (pType && !canPieceGeometricallyReach(pType, fromSq, targetSq)) {
                        const pName = PIECE_WORD_BY_TYPE[pType] || 'piece';
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed from ${fromSq} a ${pName} ${verb} ${targetSq}, which is geometrically impossible.`,
                            `GEOMETRIC ERROR: A ${pName} on ${fromSq} CANNOT reach ${targetSq} — stick strictly to CAUSAL_TRUTH.`
                        );
                    }
                }

                // (1D) Pronoun/destination attack lie (e.g. "go to f8, where it can attack their pawn on g2" or "...and attacking their e5 pawn")
                const destAttackRx = /\b(?:go|move|land|jump|head|reroute|route|swing|slide)\s+(?:to|onto)\s+([a-h][1-8])[^.!?]{0,120}\b(?:attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?)\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:pawn|knight|bishop|rook|queen|king)\s+on\s+)?([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen|king))\b/gi;
                for (const dm of s.matchAll(destAttackRx)) {
                    const beforeClause = s.slice(0, dm.index);
                    if (VERB_NEGATION_LEAD_RX.test(dm[0]) || INDIRECT_ATTACK_RX.test(dm[0])) continue;
                    const sentPiece = [...beforeClause.matchAll(/\b(knight|bishop|rook|queen)\b/gi)].pop()?.[1]?.toLowerCase() || null;
                    const effPieceWord = sentPiece || topicPieceWord;
                    if (!effPieceWord) continue;
                    const destSq = dm[1].toLowerCase();
                    const targetSq = (dm[2] || dm[3]).toLowerCase();
                    if (destSq === targetSq) continue;
                    const pType = PIECE_WORD_TO_TYPE[effPieceWord];
                    if (pType !== 'p' && !canPieceGeometricallyReach(pType, destSq, targetSq)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${effPieceWord} going to ${destSq} attacks ${targetSq}, which is geometrically impossible.`,
                            `GEOMETRIC ERROR: A ${effPieceWord} on ${destSq} CANNOT attack ${targetSq} — stick strictly to CAUSAL_TRUTH.`
                        );
                        continue;
                    }
                    const fromSq = effCausal?.topicPieceAnalysis?.square || brief?.steering?.primaryFocus?.square || null;
                    const cand = getMyVerboseMoves().find(m => m.piece === pType && m.to === destSq && (!fromSq || m.from === fromSq));
                    if (cand) {
                        const sim = safeBoardForBrief((myTurnBoard || board).fen());
                        if (sim && sim.move({ from: cand.from, to: cand.to, promotion: cand.promotion })) {
                            if (!attacksFrom(sim, destSq).includes(targetSq)) {
                                push(
                                    'GEOMETRIC_ATTACK_LIE',
                                    `Claimed ${effPieceWord} going to ${destSq} attacks ${targetSq}, which is geometrically false.`,
                                    `GEOMETRIC ERROR: A ${effPieceWord} on ${destSq} CANNOT attack ${targetSq} — stick strictly to CAUSAL_TRUTH.`
                                );
                            }
                        }
                    }
                }

                // (1D1) SAN-subject attack/recapture verifier ("Qa4 attacks Black's king on f7", "Nd3 directly attacks Be6", "Ne4 recaptures on c5")
                const sanAttackTargetRx = /\b([KQRBN][a-h][1-8])[+#]?\s+(?:(?:can|could|will|would|may|might)\s+)?(?:(?:also|now|directly|immediately)\s+)?(attacks?|targets?|hits?|threatens?|pressures?|recaptures?)(?:\s+on)?\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:king|queen|rook|bishop|knight|pawn)\s+on\s+)?([a-h][1-8]|[KQRBN][a-h][1-8])\b/gi;
                for (const sam of s.matchAll(sanAttackTargetRx)) {
                    const verbOffset = sam[0].toLowerCase().indexOf(sam[2].toLowerCase());
                    const beforeVerb = clauseLead(s, sam.index + verbOffset - 28, sam.index + verbOffset);
                    if (VERB_NEGATION_LEAD_RX.test(beforeVerb) || INDIRECT_ATTACK_RX.test(beforeVerb)) continue;
                    const san1 = sam[1];
                    const verbLow = sam[2].toLowerCase();
                    const pType1 = PIECE_NAME_FROM_SAN[san1[0]];
                    const sq1 = san1.slice(1, 3).toLowerCase();
                    const sq2 = sam[3].slice(-2).toLowerCase();
                    if (!pType1 || sq1 === sq2) continue;

                    if (!canPieceGeometricallyReach(pType1, sq1, sq2)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${san1} ${sam[2]} ${sam[3]}, which is geometrically impossible from ${sq1} to ${sq2}.`,
                            `GEOMETRIC ERROR: ${san1} does NOT ${verbLow.replace(/s$/, '')} ${sam[3]} — stick strictly to CAUSAL_TRUTH.`
                        );
                        continue;
                    }

                    const occ1 = board.get(sq1);
                    if (verbLow.startsWith('recapture')) {
                        // A piece on sq1 can recapture on sq2 ONLY if it actually sits on sq1 and attacks sq2
                        const canRecap = Boolean(occ1 && occ1.type === pType1 && attacksFrom(board, sq1).includes(sq2));
                        if (!canRecap) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${san1} ${sam[2]} ${sam[3]}, but there is no ${PIECE_WORD_BY_TYPE[pType1]} on ${sq1} attacking ${sq2}.`,
                                `GEOMETRIC ERROR: ${san1} does NOT recapture on ${sq2} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    } else if (occ1 && occ1.type === pType1) {
                        const checkBoards = [board, ...(preferAfterAsked && getAfterAskedCandidate()?.board ? [getAfterAskedCandidate().board] : []), ...(hypoBoard ? [hypoBoard] : [])];
                        const hitsAny = checkBoards.some(b => b.get(sq1)?.type === pType1 && attacksFrom(b, sq1).includes(sq2));
                        if (!hitsAny) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${san1} ${sam[2]} ${sam[3]}, but ${san1} does not attack ${sq2} on the board.`,
                                `GEOMETRIC ERROR: ${san1} does NOT ${verbLow.replace(/s$/, '')} ${sam[3]} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    } else {
                        const played = playSanOnCandidateBoards(san1, getMoveCandidates(preferAfterAsked));
                        if (played && !attacksFrom(played.afterBoard, played.move.to).includes(sq2)) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${san1} ${sam[2]} ${sam[3]}, but after ${played.move.san} it cannot reach ${sq2}.`,
                                `GEOMETRIC ERROR: ${san1} does NOT reach ${sq2} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    }
                }

                // (1D1b) Same-sentence piece-on-sq -> attack target square OR king/queen (catches uaf_06 "knight on d3 ... can attack the bishop on e6" & ut_04 "If Black plays Kxf7, your queen on a4 attacks their king directly")
                const pieceOnSqClauseAttackRx = /\b(?:(your|their|white'?s|black'?s|the)\s+)?(?:(?:light|dark)-squared\s+)?(knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])([^.!?]{0,95})\b(?:(?:can|could|will|would|may|might)\s+)?(?:(?:also|now|directly|immediately)\s+)?(attack(?:s|ing)?|hit(?:s|ting)?|target(?:s|ing)?|threaten(?:s|ing)?)\s+(?:(?:your|their|white'?s|black'?s|the|a|an)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:knight|bishop|rook|queen|king|pawn)\s+on\s+([a-h][1-8])|([a-h][1-8])|(king|queen))\b/gi;
                for (const pm of s.matchAll(pieceOnSqClauseAttackRx)) {
                    const gap = pm[4] || '';
                    if (VERB_NEGATION_LEAD_RX.test(gap) || INDIRECT_ATTACK_RX.test(gap) || isProphPreventionSent) continue;
                    if (/\b(?:after|once|lands?\s+on|moves?\s+to|goes?\s+to|jumps?\s+to|knight|bishop|rook|queen|pawn|king|[a-h][1-8])\b/i.test(gap)) continue;
                    const pName = pm[2].toLowerCase();
                    const fromSq = pm[3].toLowerCase();
                    const pType = PIECE_WORD_TO_TYPE[pName];
                    const explicitSq = (pm[6] || pm[7] || '').toLowerCase() || null;
                    const targetPieceOnly = pm[8] ? pm[8].toLowerCase() : null;
                    const occFrom = board.get(fromSq);
                    if (!occFrom || occFrom.type !== pType) continue;

                    if (explicitSq && explicitSq !== fromSq) {
                        if (!canPieceGeometricallyReach(pType, fromSq, explicitSq) || !attacksFrom(board, fromSq).includes(explicitSq)) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${pName} on ${fromSq} ${pm[5]} ${explicitSq}, which is geometrically false on the board.`,
                                `GEOMETRIC ERROR: The ${pName} on ${fromSq} does NOT attack ${explicitSq} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    } else if (targetPieceOnly) {
                        const targetType = PIECE_WORD_TO_TYPE[targetPieceOnly];
                        const enemyCol = occFrom.color === 'w' ? 'b' : 'w';
                        const boardsToCheck = [board];
                        if (hypoBoard) boardsToCheck.push(hypoBoard);
                        if (preferAfterAsked && getAfterAskedCandidate()?.board) boardsToCheck.push(getAfterAskedCandidate().board);
                        // Also check explicit "If Black/White plays <SAN>" earlier in the same sentence (e.g. "If Black plays Kxf7, your queen on a4 attacks their king")
                        const ifPlayMatch = s.slice(0, pm.index).match(/\bif\s+(?:black|white|they)\s+(?:just\s+)?(?:plays?|takes?\s+with)\s+([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#]?)\b/i);
                        if (ifPlayMatch) {
                            const playedCond = playSanOnCandidateBoards(ifPlayMatch[1], getMoveCandidates(true));
                            if (playedCond?.afterBoard) boardsToCheck.push(playedCond.afterBoard);
                            // Even if Kxf7 follows a prior sacrifice (Bxf7+) not yet played on board, check pure geometry to the target square of Kxf7!
                            const condDestSq = ifPlayMatch[1].match(/([a-h][1-8])[+#]?$/i)?.[1]?.toLowerCase();
                            if (condDestSq && ifPlayMatch[1][0] === 'K' && targetPieceOnly === 'king') {
                                if (!canPieceGeometricallyReach(pType, fromSq, condDestSq)) {
                                    push(
                                        'GEOMETRIC_ATTACK_LIE',
                                        `Claimed ${pName} on ${fromSq} ${pm[5]} enemy king on ${condDestSq}, which is geometrically impossible.`,
                                        `GEOMETRIC ERROR: The ${pName} on ${fromSq} does NOT attack ${condDestSq} — stick strictly to CAUSAL_TRUTH.`
                                    );
                                    continue;
                                }
                            }
                        }
                        const hitsEnemyPiece = boardsToCheck.some(b => {
                            if (b.get(fromSq)?.type !== pType) return false;
                            return attacksFrom(b, fromSq).some(sq => b.get(sq)?.color === enemyCol && b.get(sq)?.type === targetType);
                        });
                        if (!hitsEnemyPiece) {
                            push(
                                'GEOMETRIC_ATTACK_LIE',
                                `Claimed ${pName} on ${fromSq} ${pm[5]} the enemy ${targetPieceOnly}, which is geometrically false.`,
                                `GEOMETRIC ERROR: The ${pName} on ${fromSq} does NOT attack their ${targetPieceOnly} — stick strictly to CAUSAL_TRUTH.`
                            );
                        }
                    }
                }
            }

            // (1D1c) Knight sliding/opening diagonal absurdity (af_03: "opens up a strong diagonal for your knight")
            const knightDiagonalLieRx = /\b(?:opens?(?:\s+up)?|gives?|creates?|clears?|controls?|dominates?|uses?|slides?\s+(?:along|down)|travels?\s+(?:along|down))\s+(?:(?:a|the|an|that)\s+)?(?:(?:strong|long|open|great|key|big|clear|nice)\s+)?diagonal\s+for\s+(?:your|their|white'?s|black'?s|the|a)\s+knight\b|\bknight\b[^.!?]{0,28}\b(?:slides?|sliding|attacks?\s+along|controls?\s+(?:the|a)\s+(?:long\s+)?diagonal|opens?\s+(?:a|the)\s+(?:strong\s+|long\s+|open\s+)?diagonal\s+for\s+(?:the|your|their)\s+knight)\b/gi;
            for (const km of s.matchAll(knightDiagonalLieRx)) {
                const lead = clauseLead(s, km.index - 22, km.index);
                if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                push(
                    'GEOMETRIC_ATTACK_LIE',
                    'Claimed a knight opens or uses a diagonal — knights jump in an L-shape and never slide along diagonals.',
                    'GEOMETRIC ERROR: Knights jump in an L-shape and NEVER slide along diagonals — stick strictly to CAUSAL_TRUTH!'
                );
            }

            // (1D1d) Non-king "in check" chess rules absurdity (ec_03: "keeps White's queen in check" — ONLY a king can be in check!)
            const nonKingInCheckRx = /\b(queen|rook|bishop|knight|pawn)\s+in\s+check\b/gi;
            for (const nkm of s.matchAll(nonKingInCheckRx)) {
                const lead = clauseLead(s, nkm.index - 28, nkm.index);
                if (VERB_NEGATION_LEAD_RX.test(lead) || /\bonly\s+a\s+king\b/i.test(s)) continue;
                push(
                    'CHESS_RULES_ABSURDITY',
                    `Claimed a ${nkm[1].toLowerCase()} is "in check" — in chess, ONLY a king can be in check.`,
                    `CHESS RULES ERROR: A ${nkm[1].toLowerCase()} CANNOT be "in check" (only a king can be in check) — say "under attack" or stick strictly to CAUSAL_TRUTH!`
                );
            }

            // (1D1d2) Non-slider pin absurdity: ONLY sliders (queen, rook, bishop) can pin!
            const nonSliderActivePinRx = /\b(knight|pawn|king)(?:\s+on\s+[a-h][1-8])?\s+(?:(?:currently|now|directly|also|can|could|will|would|may|might|to)\s+){0,2}(?:pins|pinning|pin\s+(?:your|their|white'?s|black'?s|the|a))\b|\b(knight|pawn|king)'s\s+pin\b|\bpin(?:s|ned|ning)?\b[^.!?]{0,25}\bby\s+(?:their|your|white'?s|black'?s|the|a)\s+(knight|pawn|king)\b/gi;
            for (const nsp of s.matchAll(nonSliderActivePinRx)) {
                const lead = clauseLead(s, nsp.index - 28, nsp.index);
                if (VERB_NEGATION_LEAD_RX.test(lead) || /\bonly\s+(?:sliders?|queens?|rooks?|bishops?)\b/i.test(s)) continue;
                const pWord = (nsp[1] || nsp[2] || nsp[3] || 'piece').toLowerCase();
                push(
                    'CHESS_RULES_ABSURDITY',
                    `Claimed a ${pWord} pins a piece — ONLY sliding pieces (queen, rook, bishop) can pin.`,
                    `CHESS RULES ERROR: A ${pWord} CANNOT pin anything (only queens, rooks, and bishops can pin) — stick strictly to CAUSAL_TRUTH!`
                );
            }

            // (1D1d3) False adjacency verifier ("c3 sits right next to your king on e1" when Chebyshev distance > 1!)
            const falseAdjRx = /\bon\s+([a-h][1-8])[^.!?]{0,45}\b(?:right\s+next\s+to|adjacent\s+to)\s+(?:your|their|white'?s|black'?s|the)\s+(?:king|queen|rook|bishop|knight|pawn)\s+on\s+([a-h][1-8])\b|\b([a-h][1-8])\s+(?:sits?\s+|is\s+)?(?:right\s+next\s+to|adjacent\s+to)\s+(?:(?:your|their|white'?s|black'?s|the)\s+(?:king|queen|rook|bishop|knight|pawn)\s+on\s+)?([a-h][1-8])\b/gi;
            for (const fam of s.matchAll(falseAdjRx)) {
                const lead = clauseLead(s, fam.index - 22, fam.index);
                if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                const sq1 = (fam[1] || fam[3] || '').toLowerCase();
                const sq2 = (fam[2] || fam[4] || '').toLowerCase();
                if (!sq1 || !sq2 || sq1 === sq2) continue;
                const dist = Math.max(Math.abs(sq1.charCodeAt(0) - sq2.charCodeAt(0)), Math.abs(Number(sq1[1]) - Number(sq2[1])));
                if (dist > 1) {
                    push(
                        'GEOMETRIC_ATTACK_LIE',
                        `Claimed ${sq1} is right next to / adjacent to ${sq2}, but they are ${dist} squares apart.`,
                        `GEOMETRIC ERROR: ${sq1} is NOT right next to ${sq2} — stick strictly to BOARD_ROSTER.`
                    );
                }
            }

            // (1D1e) Phantom enemy attack on "your <piece> on <sq>" when NO opponent piece currently attacks <sq> (rh_05: "don't let White use that to attack your knight on c6")
            //        Exempt prospective / conditional / prophylaxis clauses ("if it were Black's turn, Nb4 would attack your bishop on d3", "a3 stops Nb4 from attacking d3")!
            if (!isDiscovered && !HYPOTHETICAL_SENT_RX.test(s) && !PROSPECTIVE_THREAT_CLAUSE_RX.test(s) && !/\b(?:was|were|earlier|previously|before|attacked|threatened|next\s+move)\b/i.test(s)) {
                const oppAttackYourSqRx = /\b(?:(?:white|black|they|opponent|their\s+(?:move|piece|pawn|knight|bishop|rook|queen))\b[^.!?]{0,45}|(?:use\s+(?:that|it)\s+to|trying\s+to|able\s+to|is\s+|are\s+))\b(attack(?:s|ing)?|threaten(?:s|ing)?|hit(?:s|ting)?)\s+your\s+(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\b/gi;
                for (const om of s.matchAll(oppAttackYourSqRx)) {
                    const verbWord = om[1];
                    const verbOffset = om[0].toLowerCase().lastIndexOf(verbWord.toLowerCase());
                    const beforeVerb = s.slice(Math.max(0, om.index + verbOffset - 24), om.index + verbOffset);
                    if (/\b(?:not|never|isn't|is\s+not|aren't|are\s+not|doesn't|does\s+not|cannot|can't|no\s+longer)\s*$/i.test(beforeVerb.trim())) continue;
                    const pName = om[2].toLowerCase();
                    const sq = om[3].toLowerCase();
                    const oppAttacksNow = pieces.some(p => p.color === opp && attacksFrom(board, p.square).includes(sq));
                    if (oppAttacksNow) continue;
                    // Also allow if the sentence explicitly names a legal opponent move / prophylaxis threat that hits <sq>
                    const oppMoveInSentHits = [...s.matchAll(/\b([KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/g)].some(sm => {
                        const tok = sm[1].replace(/[+#!?]+$/g, '');
                        if (prophThreatSans.has(normalizeWhitelistSan(tok))) return true;
                        if (!getOppLegalSans().has(tok)) return false;
                        const played = playSanOnCandidateBoards(tok, [{ board: getOppTurnBoard(), moves: getOppVerboseMoves() }]);
                        return Boolean(played && attacksFrom(played.afterBoard, played.move.to).includes(sq));
                    });
                    if (!oppMoveInSentHits) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed opponent ${verbWord} your ${pName} on ${sq}, but NO opponent piece currently attacks ${sq} on the board.`,
                            `BOARD ERROR: NO opponent piece attacks your ${pName} on ${sq} right now — check BOARD_ROSTER and stick strictly to CAUSAL_TRUTH!`
                        );
                    }
                }
            }

            // (1D1f) Impossible Immediate Capture Guard (fg_01: "Black's queen is ready to take your bishop on b5" when Qg6 cannot legally capture b5!)
            if (!isDiscovered && !PROSPECTIVE_THREAT_CLAUSE_RX.test(s) && !/\b(?:after\s+(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)|in\s+two\s+moves|eventually|later)\b/i.test(s)) {
                const enemyPieceTakeSqRx = /\b(their|white'?s|black'?s|opponent'?s)\s+(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king)\s+(?:is\s+(?:ready\s+to|poised\s+to|about\s+to|able\s+to|threatening\s+to)|can|will)\s+(?:just\s+|simply\s+|easily\s+|cleanly\s+|immediately\s+)?(?:take|capture|grab|win|snatch|pick\s+off)\s+(?:(?:your|the|a)\s+)?(?:(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen|king|piece)\s+on\s+)?([a-h][1-8])\b/gi;
                for (const em of s.matchAll(enemyPieceTakeSqRx)) {
                    const lead = clauseLead(s, Math.max(0, em.index - 24), em.index);
                    if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                    const ownerRaw = em[1].toLowerCase();
                    const atkCol = ownerRaw === 'their' || ownerRaw.startsWith('opponent') ? opp : (ownerRaw.startsWith('white') ? 'w' : 'b');
                    const atkName = em[2].toLowerCase();
                    const atkType = PIECE_WORD_TO_TYPE[atkName];
                    const targetSq = em[4].toLowerCase();
                    if (!atkType) continue;
                    const matchingAtks = pieces.filter(p => p.color === atkCol && p.type === atkType && attacksFrom(board, p.square).includes(targetSq));
                    let canLegallyCapture = matchingAtks.length > 0;
                    if (canLegallyCapture && board.turn() === atkCol && board.in_check()) {
                        canLegallyCapture = getCachedVerboseMovesForBoard(board).some(m => m.piece === atkType && m.to === targetSq && Boolean(m.captured));
                    }
                    if (!canLegallyCapture) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${em[1]} ${atkName} is ready to/can capture on ${targetSq}, but no ${em[1]} ${atkName} attacks or can legally capture on ${targetSq}.`,
                            `BOARD ERROR: ${em[1]} ${atkName} CANNOT capture on ${targetSq} right now — check BOARD_ROSTER and attack lines!`
                        );
                    }
                }
            }
        }

        // (1D2) Corner-Square Sanity Verifier (e.g. "queen on g4 is locked into the corner")
        if (/\bcorner\b/i.test(clean)) {
            const cornerClaimRx = /\b(?:(queen|rook|bishop|knight|king|pawn)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(queen|rook|bishop|knight|king|pawn))\s+(?:is|are|gets?|stays?|remains?)\s+(?:currently\s+)?(?:completely\s+)?(?:locked|trapped|stuck|hemmed|tucked|stranded|buried)\s+in(?:to)?\s+(?:the|a)\s+corner\b/gi;
            for (const s of sentences) {
                if (HYPOTHETICAL_SENT_RX.test(s)) continue;
                for (const cm of s.matchAll(cornerClaimRx)) {
                    const verbIdx = cm[0].search(/\b(?:is|are|gets?|stays?|remains?)\b/i);
                    const beforeVerb = s.slice(Math.max(0, cm.index + Math.max(0, verbIdx) - 20), cm.index + Math.max(0, verbIdx) + 12);
                    if (VERB_NEGATION_LEAD_RX.test(beforeVerb) || /\b(?:not|never|isn't|aren't)\s+(?:locked|trapped|stuck)/i.test(s)) continue;
                    const pName = (cm[1] || cm[4]).toLowerCase();
                    const sq = (cm[2] || cm[3]).toLowerCase();
                    if (!CORNER_SQUARES.has(sq)) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed ${pName} on ${sq} is locked/trapped in the corner, but ${sq} is NOT a corner square.`,
                            `BOARD ERROR: ${sq} is NOT a corner square — describe the ${pName} on ${sq} accurately.`
                        );
                    }
                }
            }
        }

        // (1E) Wrong Piece-on-Square & Wrong-Color Piece Ownership Verifier (PHANTOM_PIECE_ON_SQUARE)
        // Catches "king on b1", "Not really—your knight on e4", "Black's knight on f6", "their pawns on c5 and d5", "their c5 pawn", "White's e5 pawn", AND "the rook on d8" (co_07)
        const pieceOnSqCheckRx = /\b(your|their|white'?s|black'?s)\s+(?:own\s+)?(?:(?:light|dark)-squared\s+)?(king|queen|rook|bishop|knight|pawn)\s+on\s+([a-h][1-8])\b/gi;
        const defPieceOnSqCheckRx = /\bthe\s+(?:(?:light|dark)-squared\s+)?(king|queen|rook|bishop|knight|pawn)\s+on\s+([a-h][1-8])\b/gi;
        const pawnsOnSqsCheckRx = /\b(your|their|white'?s|black'?s)\s+(?:own\s+)?pawns\s+on\s+([a-h][1-8])(?:\s*(?:and|,)\s*([a-h][1-8]))?\b/gi;
        const ownerSqPieceCheckRx = /\b(your|their|white'?s|black'?s)\s+(?:own\s+)?([a-h][1-8])\s+(pawn|knight|bishop|rook|queen|king)\b/gi;
        for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
            const s = sentences[sIdx];
            const isPast = /\b(?:was|were|earlier|previously|before|used\s+to)\b/i.test(s);
            const flaggedPhantomKeys = new Set();

            const checkOwnedPieceOnSq = (owner, pName, sq, matchIndex) => {
                if (!sq) return;
                const key = `${owner}:${pName}:${sq}`;
                if (flaggedPhantomKeys.has(key)) return;
                const beforeMatch = s.slice(0, matchIndex);
                if (HYPOTHETICAL_SENT_RX.test(beforeMatch)) return;
                const lead = clauseLead(s, matchIndex - 28, matchIndex);
                if (DEST_VERB_LEAD_RX.test(lead) || VERB_NEGATION_LEAD_RX.test(lead)) return;
                const expectedType = PIECE_WORD_TO_TYPE[pName];
                const expectedCol = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                if (isCandidateMoveDest(sIdx, sq, expectedType, expectedCol)) return;
                const occNow = board.get(sq);
                const okNow = Boolean(occNow && occNow.type === expectedType && occNow.color === expectedCol);
                const occBefore = isPast && beforeBoard ? beforeBoard.get(sq) : null;
                const okBefore = Boolean(occBefore && occBefore.type === expectedType && occBefore.color === expectedCol);
                if (!okNow && !okBefore) {
                    flaggedPhantomKeys.add(key);
                    const actualSquares = pieces.filter(p => p.color === expectedCol && p.type === expectedType).map(p => p.square);
                    const wrongColorSameType = Boolean(occNow && occNow.type === expectedType && occNow.color !== expectedCol);
                    const actualOwnerLabel = occNow
                        ? (occNow.color === me ? 'your' : 'their')
                        : '';
                    const locHint = wrongColorSameType
                        ? `${sq} holds ${actualOwnerLabel} ${pName}, NOT ${owner} ${pName}`
                        : (actualSquares.length ? `${owner} ${pName} is on ${actualSquares.join('/')}, NOT ${sq}` : `${owner} has no ${pName} on ${sq}`);
                    push(
                        'PHANTOM_PIECE_ON_SQUARE',
                        `Claimed ${owner} ${pName} on ${sq}, but ${locHint}.`,
                        `BOARD ERROR: ${locHint} — check BOARD_ROSTER and stick strictly to CAUSAL_TRUTH.`
                    );
                }
            };

            for (const pm of s.matchAll(pieceOnSqCheckRx)) {
                checkOwnedPieceOnSq(pm[1].toLowerCase(), pm[2].toLowerCase(), pm[3].toLowerCase(), pm.index);
            }
            for (const dm of s.matchAll(defPieceOnSqCheckRx)) {
                const pName = dm[1].toLowerCase();
                const sq = dm[2].toLowerCase();
                const key = `the:${pName}:${sq}`;
                if (flaggedPhantomKeys.has(key)) continue;
                const beforeMatch = s.slice(0, dm.index);
                if (HYPOTHETICAL_SENT_RX.test(beforeMatch)) continue;
                const lead = clauseLead(s, dm.index - 28, dm.index);
                if (DEST_VERB_LEAD_RX.test(lead) || VERB_NEGATION_LEAD_RX.test(lead) || /\b(?:threat\s+of|threatening)\s*$/i.test(lead.trim())) continue;
                const expectedType = PIECE_WORD_TO_TYPE[pName];
                if (isCandidateMoveDest(sIdx, sq, expectedType, null)) continue;
                const occNow = board.get(sq);
                const okNow = Boolean(occNow && occNow.type === expectedType);
                const occBefore = isPast && beforeBoard ? beforeBoard.get(sq) : null;
                const okBefore = Boolean(occBefore && occBefore.type === expectedType);
                if (!okNow && !okBefore) {
                    flaggedPhantomKeys.add(key);
                    const actualSquares = pieces.filter(p => p.type === expectedType).map(p => p.square);
                    const locHint = actualSquares.length
                        ? `there is NO ${pName} on ${sq} (${pName}s are on ${actualSquares.join('/')})`
                        : `there is NO ${pName} on ${sq}`;
                    push(
                        'PHANTOM_PIECE_ON_SQUARE',
                        `Claimed "the ${pName} on ${sq}", but ${locHint}.`,
                        `BOARD ERROR: ${locHint} — check BOARD_ROSTER and stick strictly to CAUSAL_TRUTH.`
                    );
                }
            }
            for (const pm of s.matchAll(pawnsOnSqsCheckRx)) {
                const owner = pm[1].toLowerCase();
                checkOwnedPieceOnSq(owner, 'pawn', pm[2].toLowerCase(), pm.index);
                if (pm[3]) checkOwnedPieceOnSq(owner, 'pawn', pm[3].toLowerCase(), pm.index);
            }
            for (const pm of s.matchAll(ownerSqPieceCheckRx)) {
                checkOwnedPieceOnSq(pm[1].toLowerCase(), pm[3].toLowerCase(), pm[2].toLowerCase(), pm.index);
            }
        }

        // (1F) False In-Check Claim Verifier (FALSE_CHECK_CLAIM — e.g. claiming "delivering check" when !board.in_check())
        if (!board.in_check()) {
            const falseCheckRx = /\b(?:is\s+(?:now\s+)?(?:delivering|giving)\s+check|(?:your|their|white'?s|black'?s)\s+king\s+is\s+(?:now\s+)?in\s+check)\b/i;
            for (const s of sentences) {
                if (HYPOTHETICAL_SENT_RX.test(s) || /\b(?:not\s+in\s+check|not\s+check|out\s+of\s+check|threatens?|would|could|next\s+move)\b/i.test(s)) continue;
                if (falseCheckRx.test(s)) {
                    push(
                        'FALSE_CHECK_CLAIM',
                        'Claimed a side is currently delivering/in check, but neither king is in check on the current board.',
                        'BOARD ERROR: Neither king is in check right now — describe it as a threat for the next move, NOT a current check.'
                    );
                }
            }
        }

        // (2) Piece-File Mismatch & Blocked Rook-to-File Access Verifier (WRONG_FILE_FOR_PIECE)
        const pieceFileMismatchRx = /\b(rook|queen|bishop|knight|pawn)\s+on\s+([a-h][1-8])([^.!?]{0,55})\bon\s+the\s+(?:(?:open|half-open|semi-open|closed)\s+)?([a-h])-?file\b/gi;
        const rookFileAccessRx = /\brook\s+on\s+([a-h][1-8])\s+has\s+(?:a\s+)?(?:clear\s+(?:path|line|way)|open\s+path|direct\s+(?:path|access)|access)\s+(?:to|along|down)\s+the\s+(?:(?:open|half-open|semi-open)\s+)?([a-h])-?file\b/gi;
        for (const s of sentences) {
            for (const fm of s.matchAll(pieceFileMismatchRx)) {
                const pName = fm[1].toLowerCase();
                const sq = fm[2].toLowerCase();
                const gap = fm[3] || '';
                const claimedFile = fm[4].toLowerCase();
                if (sq[0] === claimedFile) continue;
                const statesCurrent = /\b(?:is|are|already|sitting|standing|placed|active)\b/i.test(gap) || gap.trim() === '';
                const redirectsElsewhere = /\b(?:to\s+(?:get|be|move|swing|control|land)|move|swing|bring|shift|transfer|slide|put|place|aim|could|can|should|will)\b/i.test(gap);
                if (statesCurrent && !redirectsElsewhere) {
                    push(
                        'WRONG_FILE_FOR_PIECE',
                        `Claimed ${pName} on ${sq} is on the ${claimedFile}-file, but ${sq} is on the ${sq[0]}-file.`,
                        `FILE ERROR: ${sq} is on the ${sq[0]}-file, NOT the ${claimedFile}-file — check BOARD_ROSTER.`
                    );
                }
            }
            if (!HYPOTHETICAL_SENT_RX.test(s)) {
                for (const rm of s.matchAll(rookFileAccessRx)) {
                    const lead = clauseLead(s, rm.index - 24, rm.index);
                    if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                    const sq = rm[1].toLowerCase();
                    const targetFile = rm[2].toLowerCase();
                    if (sq[0] === targetFile) continue;
                    const rank = sq[1];
                    const f1 = sq.charCodeAt(0) - 97;
                    const f2 = targetFile.charCodeAt(0) - 97;
                    const step = f2 > f1 ? 1 : -1;
                    let blockerSq = null;
                    for (let f = f1 + step; f !== f2; f += step) {
                        const midSq = String.fromCharCode(97 + f) + rank;
                        if (board.get(midSq)) {
                            blockerSq = midSq;
                            break;
                        }
                    }
                    if (!blockerSq) {
                        const rookOcc = board.get(sq);
                        const destSq = targetFile + rank;
                        const destOcc = board.get(destSq);
                        if (rookOcc && destOcc && destOcc.color === rookOcc.color) {
                            blockerSq = destSq;
                        }
                    }
                    if (blockerSq) {
                        push(
                            'WRONG_FILE_FOR_PIECE',
                            `Claimed rook on ${sq} has a clear path/access to the ${targetFile}-file, but ${blockerSq} blocks the ${rank}th rank.`,
                            `FILE ERROR: The rook on ${sq} is blocked by ${blockerSq} and does NOT have a clear path to the ${targetFile}-file — check BOARD_ROSTER!`
                        );
                    }
                }
            }
        }

        // (3) Already-On-Square Move Verifier (ALREADY_ON_SQUARE) & Wrong Move Category Guard (WRONG_MOVE_CATEGORY)
        const stopAlreadyOnRx = /\b(?:stop|keep|prevent|block)[^.!?]{0,35}\b(?:(your|their|white'?s|black'?s|the)\s+)?(rook|queen|bishop|knight|king)\s+from\s+(?:moving|going|getting|sliding|jumping|coming|reaching)\s+(?:to|onto|into)\s+([a-h][1-8])\b/gi;
        const selfMoveSameSqRx = /\b(?:move|moving|moves|bring|bringing|put|putting|play|playing|slide|sliding|shift|shifting|reroute|rerouting|step|stepping)\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(queen|rook|bishop|knight|king)\s+on\s+([a-h][1-8])|([KQRBN])([a-h][1-8]))\s+(?:to|onto)\s+([a-h][1-8])\b/gi;
        const moveToOccupiedSelfRx = /\b(?:move|bring|put|slide|swing|reroute|shift)\s+(?:your|the)\s+(queen|rook|bishop|knight|king)\s+(?:to|onto)\s+([a-h][1-8])\b/gi;
        const pawnAlreadyOnSqRx = /\b(push|pushing|play|playing|advance|advancing)\s+(?:(?:your|the)\s+(?:[a-h][- ]?)?pawn\s+(?:to\s+)?)?([a-h][2-7])(?![a-z0-9-])\b/gi;
        const pawnPushCategoryRx = /\b(?:([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?)\s+(?:is|was|looks\s+like)\s+(?:a\s+)?(?:risky\s+|premature\s+|weak\s+|strong\s+|bold\s+)?pawn\s+push|([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?)\s+pushes\s+(?:your|the)\s+pawn|push(?:ing)?\s+(?:your|the)\s+pawn\s+with\s+([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?)|(?:that|this|your)\s+pawn\s+push\s*\(\s*([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?)\s*\))\b/gi;

        for (const s of sentences) {
            for (const sm of s.matchAll(stopAlreadyOnRx)) {
                const owner = (sm[1] || '').toLowerCase();
                const pName = sm[2].toLowerCase();
                const sq = sm[3].toLowerCase();
                const pType = PIECE_WORD_TO_TYPE[pName];
                const occ = board.get(sq);
                if (occ && occ.type === pType) {
                    const expectedCol = owner === 'your' ? me
                        : owner === 'their' ? opp
                        : owner.startsWith('white') ? 'w'
                        : owner.startsWith('black') ? 'b'
                        : null;
                    if (!expectedCol || occ.color === expectedCol) {
                        push(
                            'ALREADY_ON_SQUARE',
                            `Advised stopping ${pName} from moving to ${sq}, but that ${pName} is ALREADY on ${sq}.`,
                            `BOARD ERROR: That ${pName} is ALREADY on ${sq} — check BOARD_ROSTER.`
                        );
                    }
                }
            }
            for (const mm of s.matchAll(selfMoveSameSqRx)) {
                const fromSq = (mm[2] || mm[4]).toLowerCase();
                const toSq = mm[5].toLowerCase();
                if (fromSq === toSq) {
                    push(
                        'ALREADY_ON_SQUARE',
                        `Advised moving a piece from ${fromSq} to ${toSq}, where it already sits.`,
                        `BOARD ERROR: That piece is ALREADY on ${fromSq} — never advise moving a piece to its own square.`
                    );
                }
            }
            if (!/\b(?:don't|do\s+not|not|already|keep)\b/i.test(s)) {
                for (const om of s.matchAll(moveToOccupiedSelfRx)) {
                    const pName = om[1].toLowerCase();
                    const toSq = om[2].toLowerCase();
                    const pType = PIECE_WORD_TO_TYPE[pName];
                    const occ = board.get(toSq);
                    if (occ && occ.color === me && occ.type === pType && pieces.filter(p => p.color === me && p.type === pType).length === 1) {
                        push(
                            'ALREADY_ON_SQUARE',
                            `Advised moving your ${pName} to ${toSq}, where it already sits.`,
                            `BOARD ERROR: Your ${pName} is ALREADY on ${toSq} — check BOARD_ROSTER.`
                        );
                    }
                }
            }

            // Pawn ALREADY_ON_SQUARE: catch "push h3" / "try pushing h3" / "advance h3" when friendly pawn is ALREADY on h3!
            for (const pm of s.matchAll(pawnAlreadyOnSqRx)) {
                const verb = pm[1].toLowerCase();
                const sq = pm[2].toLowerCase();
                const occ = board.get(sq);
                if (!occ || occ.color !== me || occ.type !== 'p') continue;
                const lead = clauseLead(s, pm.index - 28, pm.index);
                const afterSq = s.slice(pm.index + pm[0].length, pm.index + pm[0].length + 32);
                if (VERB_NEGATION_LEAD_RX.test(lead)
                    || /\b(?:avoid|instead\s+of|already|after|before|earlier|previously|by\s+already)\b/i.test(lead)
                    || oppActorClauseRx.test(lead)) continue;
                // Gerunds ("Pushing f3 takes away...", "Pushing h3 earlier opened...") are descriptive subjects unless led by an advisory verb ("Try pushing h3", "Consider pushing h3", "by pushing h3")
                const isGerund = verb.endsWith('ing');
                const hasAdvisoryLead = /\b(?:try|consider|recommend|suggest|should|could|focus\s+on|look\s+at|start\s+with|go\s+with|by|with)\s*$/i.test(lead.trim());
                if (isGerund && !hasAdvisoryLead) continue;
                if (isGerund && /\b(?:earlier|previously|before|already)\b/i.test(afterSq)) continue;
                if (!isGerund && /\b(?:after|if\s+you\s+had|when\s+you)\b/i.test(lead)) continue;
                push(
                    'ALREADY_ON_SQUARE',
                    `Advised pushing/playing pawn to ${sq}, where a friendly pawn ALREADY sits.`,
                    `BOARD ERROR: Your pawn is ALREADY on ${sq} — check BOARD_ROSTER.`
                );
            }

            // Already-Occupied Pawn Push Guard for BOTH colors (fg_04: "Black will push d6 soon" when Black ALREADY has a pawn on d6!)
            const colorPushOccupiedRx = /\b(white|black|they|you|opponent)\s+(?:(?:will|could|might|may|can|would|wants?\s+to|plans?\s+to|is\s+ready\s+to|looks?\s+to)\s+)?(?:also\s+|soon\s+)?(?:push|advance)\s+(?:(?:their|your|the)\s+(?:[a-h][- ]?)?pawn\s+(?:to\s+)?)?([a-h][2-7])(?![a-z0-9-])\b/gi;
            for (const cpm of s.matchAll(colorPushOccupiedRx)) {
                const lead = clauseLead(s, Math.max(0, cpm.index - 24), cpm.index);
                if (VERB_NEGATION_LEAD_RX.test(lead) || /\b(?:already|had|earlier|previously)\b/i.test(lead)) continue;
                const actorLow = cpm[1].toLowerCase();
                const actorCol = actorLow === 'white' ? 'w' : actorLow === 'black' ? 'b' : (actorLow === 'you' ? me : opp);
                const sq = cpm[2].toLowerCase();
                const occ = board.get(sq);
                if (occ && occ.type === 'p' && occ.color === actorCol) {
                    push(
                        'ALREADY_ON_SQUARE',
                        `Claimed ${cpm[1]} will/could push ${sq}, but ${cpm[1]} ALREADY has a pawn on ${sq}.`,
                        `BOARD ERROR: ${cpm[1]} ALREADY has a pawn sitting on ${sq} — check BOARD_ROSTER!`
                    );
                }
            }

            // WRONG_MOVE_CATEGORY (0.05 ms): catch calling a non-pawn move (e.g. Bg5, Nf3, Qd4) a "pawn push"!
            for (const wm of s.matchAll(pawnPushCategoryRx)) {
                const lead = clauseLead(s, wm.index - 22, wm.index);
                if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                const san = (wm[1] || wm[2] || wm[3] || wm[4] || '').replace(/[+#!?]+$/g, '');
                const pType = PIECE_NAME_FROM_SAN[san[0]];
                if (!pType || pType === 'p') continue;
                const pieceName = PIECE_WORD_BY_TYPE[pType] || 'piece';
                push(
                    'WRONG_MOVE_CATEGORY',
                    `Called non-pawn move ${san} a pawn push.`,
                    `BOARD ERROR: ${san} is a ${pieceName} move, NOT a pawn push!`
                );
            }
            if (brief?.playedMove && brief.playedMove.piece && brief.playedMove.piece !== 'p' && !brief.isOpponentMove) {
                const pSan = stripLeadingDots(brief.playedMove.san || '');
                const pName = PIECE_WORD_BY_TYPE[brief.playedMove.piece] || 'piece';
                const genericPawnPushCallRx = /\b(?:you(?:'re|\s+are)\s+trying\s+to\s+push\s+(?:the|your)\s+pawn(?:\s+forward|\s+up)?|(?:that|this|your)\s+pawn\s+push\b|pushing\s+(?:the|your)\s+pawn\s+(?:forward|up)\b)\b/i;
                if (genericPawnPushCallRx.test(s)
                    && !/\b(?:not\s+a\s+pawn\s+push|instead\s+of\s+pushing|avoid\s+pushing|try\s+pushing|consider\s+pushing|earlier|previously|before|next|[a-h][2-7]|[a-h]-?pawn)\b/i.test(s)
                    && (brief.isAutomatic || (pSan && s.includes(pSan.replace(/[+#!?]+$/g, ''))))) {
                    push(
                        'WRONG_MOVE_CATEGORY',
                        `Described ${pSan || `the ${pName} move`} as a pawn push, but it is a ${pName} move.`,
                        `BOARD ERROR: ${pSan || `That move`} is a ${pName} move, NOT a pawn push!`
                    );
                }
            }
        }

        // (4) Pinned-Piece Blunder Advice Verifier (MOVES_PINNED_PIECE)
        const myPins = getCachedRelativePins(fen, me);
        const pinnedWarnRx = /\b(?:don't|do\s+not|avoid|never|cannot|can't|shouldn't|should\s+not|unable\s+to|stuck|trapped|moving\s+(?:the\s+|your\s+)?(?:pinned\s+)?(?:knight|bishop|rook|queen|pawn|it)\s+(?:would\s+|will\s+)?(?:lose|drop|hang|expose|allow|blunder|give\s+up)|leaves?\s+(?:your\s+)?(?:queen|king|rook)\s+(?:hanging|exposed|undefended))\b/i;
        for (const pin of myPins) {
            const bestUci = effCausal?.bestMove?.uci || '';
            const bestFrom = effCausal?.bestMove?.from || (bestUci.length >= 4 ? bestUci.slice(0, 2) : '');
            const sfApproved = Boolean(
                effCausal?.isTacticalSacrifice
                || effCausal?.counterfactual?.isTacticalSacrifice
                || effCausal?.counterfactual?.pseudoPin
                || bestFrom === pin.pinned
            );
            if (sfApproved) continue;

            const pName = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' }[pin.pinnedType];
            if (!pName) continue;
            const sameTypeCount = pieces.filter(p => p.color === me && p.type === pin.pinnedType).length;
            const replyMentionsPin = /\bpin(?:ned|s)?\b/i.test(clean) || new RegExp(`\\b${pin.pinned}\\b`, 'i').test(clean);

            const movePinnedExplicitRx = new RegExp(
                `\\b(?:move|moving|relocate|relocating|reroute|rerouting|retreat|retreating|jump|jumping|pull|pulling|shift|shifting)\\s+(?:your\\s+|the\\s+)?(?:pinned\\s+${pName}|${pName}\\s+on\\s+${pin.pinned}|${pin.pinned}\\s+${pName})\\b`,
                'i'
            );
            const movePinnedGenericRx = new RegExp(
                `\\b(?:focus\\s+on\\s+moving|move|retreat|relocate|reroute)\\s+(?:your\\s+|the\\s+)?(?:${pName}|it)\\s+(?:safely|away|out|back|off)\\b|\\b(?:focus\\s+on\\s+moving\\s+(?:your\\s+${pName}|it)|move\\s+your\\s+${pName})\\b`,
                'i'
            );
            const otherSqSamePieceRx = new RegExp(`\\b${pName}\\s+on\\s+([a-h][1-8])\\b`, 'i');

            let flaggedPin = false;
            for (const s of sentences) {
                if (pinnedWarnRx.test(s)) continue;
                const otherSqMatch = s.match(otherSqSamePieceRx);
                const refersToOtherSq = Boolean(otherSqMatch && otherSqMatch[1].toLowerCase() !== pin.pinned);

                if (!refersToOtherSq && movePinnedExplicitRx.test(s)) {
                    flaggedPin = true;
                } else if (!refersToOtherSq && movePinnedGenericRx.test(s) && (sameTypeCount === 1 || replyMentionsPin)) {
                    flaggedPin = true;
                } else {
                    try {
                        const recs = extractRecommendedMoves(s, myTurnBoard || board, me, getMyVerboseMoves()) || [];
                        if (recs.some(r => r.move?.from === pin.pinned && !pin.raySquares.includes(r.move?.to))) {
                            flaggedPin = true;
                        }
                    } catch {}
                }
                if (flaggedPin) {
                    push(
                        'MOVES_PINNED_PIECE',
                        `Advised moving pinned ${pName} on ${pin.pinned} off the pin ray (exposing ${pin.behindType} on ${pin.behind}).`,
                        `PIN ERROR: Your ${pName} on ${pin.pinned} is pinned to ${pin.behind} — do NOT advise moving it away; break or relieve the pin instead.`
                    );
                    break;
                }
            }
        }

        // (4b) Deterministic Pin Truth Verifier (FALSE_PIN_CLAIM — phantom pins & wrong piece behind pin)
        if (/\bpin(?:s|ned|ning)?\b/i.test(clean)) {
            const oppPins = getCachedRelativePins(fen, opp);
            let _beforeAllPins, _hypoAllPins;
            const getBeforeAllPins = () => {
                if (_beforeAllPins !== undefined) return _beforeAllPins;
                if (!beforeFen) return (_beforeAllPins = []);
                try {
                    _beforeAllPins = [...(relativePins(beforeFen, me) || []), ...(relativePins(beforeFen, opp) || [])];
                } catch {
                    _beforeAllPins = [];
                }
                return _beforeAllPins;
            };
            const getHypoAllPins = () => {
                if (_hypoAllPins !== undefined) return _hypoAllPins;
                if (!hypoFen) return (_hypoAllPins = []);
                try {
                    _hypoAllPins = [...(relativePins(hypoFen, me) || []), ...(relativePins(hypoFen, opp) || [])];
                } catch {
                    _hypoAllPins = [];
                }
                return _hypoAllPins;
            };
            const allPinsNow = [...myPins, ...oppPins];

            const hasOnePlyPinOn = (targetSq, wantBehindType = null) => {
                const targetPiece = board.get(targetSq);
                if (!targetPiece) return false;
                const targetCol = targetPiece.color;
                const moverMoves = targetCol === me ? getOppVerboseMoves() : getMyVerboseMoves();
                const moverBoard = targetCol === me ? getOppTurnBoard() : myTurnBoard;
                if (!moverBoard || !moverMoves.length) return false;
                const tx = targetSq.charCodeAt(0) - 97;
                const ty = Number(targetSq[1]);
                const isCollinear = sq => {
                    const dx = Math.abs(sq.charCodeAt(0) - 97 - tx);
                    const dy = Math.abs(Number(sq[1]) - ty);
                    return dx === 0 || dy === 0 || dx === dy;
                };
                const candidates = moverMoves.filter(m => {
                    if (m.to === targetSq) return false;
                    if ((m.piece === 'q' || m.piece === 'r' || m.piece === 'b') && isCollinear(m.to)) {
                        const dx = Math.abs(m.to.charCodeAt(0) - 97 - tx);
                        const dy = Math.abs(Number(m.to[1]) - ty);
                        if (m.piece === 'r' && dx !== 0 && dy !== 0) return false;
                        if (m.piece === 'b' && dx !== dy) return false;
                        return true;
                    }
                    return isCollinear(m.from);
                });
                const baseFen = moverBoard.fen();
                for (const m of candidates) {
                    const sim = safeBoardForBrief(baseFen);
                    if (!sim || !sim.move({ from: m.from, to: m.to, promotion: m.promotion })) continue;
                    try {
                        const afterPins = relativePins(sim.fen(), targetCol);
                        if (afterPins.some(p => p.pinned === targetSq && (!wantBehindType || p.behindType === wantBehindType))) {
                            return true;
                        }
                    } catch {}
                }
                return false;
            };

            const pinNegLeadRx = /\b(?:no|not|n't|never|without|no\s+longer|isn't|aren't|doesn't|does\s+not|cannot|can't|avoid(?:s|ing)?|stop(?:s|ping)?|prevent(?:s|ing)?|eliminat(?:e|es|ing))\b/i;
            const pinThreatOrHypoRx = /\b(?:threat|threaten(?:s|ing)?|could|might|may|would|can\s+pin|next\s+move|if|after)\b/i;

            // (a) Wrong piece behind the pin ("e3 is pinned to White's king" / "pins e3 to your king")
            const pinnedToBehindRx = /\b(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)|([KQRBN]?[a-h][1-8])(?![-–—][a-h][1-8]))\s+(?:is|are|remains|stays|gets|would\s+be)\s+(?:currently\s+)?(?:still\s+)?(?:softly\s+|relatively\s+|absolutely\s+)?pinned\s+to\s+(?:(?:your|their|white'?s|black'?s|the|its)\s+)?(king|queen|rook)\b/gi;
            const activePinToBehindRx = /\bpin(?:s|ning|ned)\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)|([KQRBN]?[a-h][1-8])(?![-–—][a-h][1-8]))\s+to\s+(?:(?:your|their|white'?s|black'?s|the|its)\s+)?(king|queen|rook)\b/gi;

            // (b) Phantom pin on square ("c6 knight is pinned", "pins your knight on c6", "pin threat against Rc1", "pinned knight on c6")
            //     NEVER parse diagonal range notation like "a2-g8" or "h1-a8" as claiming a pin on a2/h1!
            const sqIsPinnedRx = /\b(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)|([KQRBN][a-h][1-8])(?![-–—][a-h][1-8]))\s+(?:is|are|remains|stays)\s+(?:currently\s+)?(?:still\s+)?(?:softly\s+|relatively\s+|absolutely\s+)?pinned\b/gi;
            const pinsSqRx = /\bpin(?:s|ning)\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)|([KQRBN][a-h][1-8])(?![-–—][a-h][1-8]))\b/gi;
            const pinsBarePawnSqRx = /\bpin(?:s|ning)\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:pawn\s+on\s+([a-h][1-8])|([a-h][1-8])\s+pawn|([a-h][2-7])(?![-–—][a-h][1-8]))\b/gi;
            const pawnSqIsPinnedRx = /\b(?:your|their|white'?s|black'?s|the)\s+(?:pawn\s+on\s+([a-h][1-8])|([a-h][1-8])\s+pawn)\s+(?:is|are|remains|stays)\s+(?:currently\s+)?(?:still\s+)?(?:softly\s+|relatively\s+|absolutely\s+)?pinned\b/gi;
            const pinAgainstSqRx = /\bpin\s+(?:threat\s+)?(?:on|against)\s+(?:(?:your|their|white'?s|black'?s|the)\s+)?(?:(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])|([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)|([KQRBN]?[a-h][1-8])(?![-–—][a-h][1-8]))\b/gi;
            const pinnedAdjSqRx = /\bpinned\s+(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])\b/gi;

            const extractPinSq = (g1, g2, g3) => (g1 || g2 || (g3 ? g3.slice(-2) : '')).toLowerCase();

            for (const s of sentences) {
                const flaggedPinSqs = new Set();
                const allowOnePly = pinThreatOrHypoRx.test(s);

                // (a0) v16 Guard: False Pin on Unpinned Pawn / Mate-Battery Target (fg_02 ply 21: "pinning your pawn on h7")
                for (const rx of [pinsBarePawnSqRx, pawnSqIsPinnedRx]) {
                    for (const pm of s.matchAll(rx)) {
                        const sq = extractPinSq(pm[1], pm[2], pm[3]);
                        if (!sq || flaggedPinSqs.has(sq)) continue;
                        const lead = s.slice(Math.max(0, pm.index - 28), pm.index);
                        if (pinNegLeadRx.test(lead)) continue;
                        const hasNow = allPinsNow.some(p => p.pinned === sq);
                        const hasBefore = getBeforeAllPins().some(p => p.pinned === sq);
                        const hasHypo = getHypoAllPins().some(p => p.pinned === sq);
                        if (hasNow || hasBefore || hasHypo) continue;
                        if (allowOnePly && hasOnePlyPinOn(sq)) continue;
                        flaggedPinSqs.add(sq);
                        push(
                            'FALSE_PIN_ON_UNPINNED_MATE_BATTERY',
                            `Claimed a pin on pawn/target square ${sq}, but NO legal pin exists along any ray through ${sq}.`,
                            `PIN ERROR: ${sq} is NOT pinned (an attacking battery targeting ${sq} is a direct attack, NOT a pin)!`
                        );
                    }
                }

                // Check wrong behind-piece first
                for (const rx of [pinnedToBehindRx, activePinToBehindRx]) {
                    for (const pm of s.matchAll(rx)) {
                        const lead = s.slice(Math.max(0, pm.index - 22), pm.index);
                        if (pinNegLeadRx.test(lead)) continue;
                        const sq = extractPinSq(pm[1], pm[2], pm[3]);
                        const claimedBehindWord = pm[4].toLowerCase();
                        const claimedBehindType = PIECE_WORD_TO_TYPE[claimedBehindWord];
                        if (!sq || !claimedBehindType) continue;

                        const matchesNow = allPinsNow.filter(p => p.pinned === sq);
                        const matchesBefore = getBeforeAllPins().filter(p => p.pinned === sq);
                        const matchesHypo = getHypoAllPins().filter(p => p.pinned === sq);
                        const combined = [...matchesNow, ...matchesBefore, ...matchesHypo];

                        if (combined.length > 0) {
                            if (!combined.some(p => p.behindType === claimedBehindType) && !(allowOnePly && hasOnePlyPinOn(sq, claimedBehindType))) {
                                const realPin = combined[0];
                                const realBehindName = PIECE_WORD_BY_TYPE[realPin.behindType] || realPin.behindType;
                                flaggedPinSqs.add(sq);
                                push(
                                    'FALSE_PIN_CLAIM',
                                    `Claimed ${sq} is pinned to the ${claimedBehindWord}, but ${sq} is pinned to the ${realBehindName} on ${realPin.behind}.`,
                                    `PIN ERROR: ${sq} is pinned to the ${realBehindName} on ${realPin.behind}, NOT the ${claimedBehindWord}!`
                                );
                            }
                        } else if (!(allowOnePly && hasOnePlyPinOn(sq, claimedBehindType))) {
                            flaggedPinSqs.add(sq);
                            push(
                                'FALSE_PIN_CLAIM',
                                `Claimed ${sq} is pinned to the ${claimedBehindWord}, but there is NO pin on ${sq}.`,
                                `PIN ERROR: ${sq} is NOT pinned — do NOT invent pins not verified in CAUSAL_TRUTH.`
                            );
                        }
                    }
                }

                // Check phantom pins on square
                const checkPhantomPinSq = (sq, matchIdx) => {
                    if (!sq || flaggedPinSqs.has(sq)) return;
                    const lead = s.slice(Math.max(0, matchIdx - 28), matchIdx);
                    if (pinNegLeadRx.test(lead)) return;
                    const hasNow = allPinsNow.some(p => p.pinned === sq);
                    const hasBefore = getBeforeAllPins().some(p => p.pinned === sq);
                    const hasHypo = getHypoAllPins().some(p => p.pinned === sq);
                    if (hasNow || hasBefore || hasHypo) return;
                    if (allowOnePly && hasOnePlyPinOn(sq)) return;
                    flaggedPinSqs.add(sq);
                    push(
                        'FALSE_PIN_CLAIM',
                        `Claimed a pin on ${sq}, but there is NO pin on ${sq} on the board.`,
                        `PIN ERROR: There is NO pin on ${sq} — do NOT invent pins not verified in CAUSAL_TRUTH.`
                    );
                };

                for (const pm of s.matchAll(sqIsPinnedRx)) {
                    checkPhantomPinSq(extractPinSq(pm[1], pm[2], pm[3]), pm.index);
                }
                for (const pm of s.matchAll(pinsSqRx)) {
                    checkPhantomPinSq(extractPinSq(pm[1], pm[2], pm[3]), pm.index);
                }
                for (const pm of s.matchAll(pinAgainstSqRx)) {
                    if (/^[-–—][a-h][1-8]/i.test(s.slice(pm.index + pm[0].length))) continue;
                    checkPhantomPinSq(extractPinSq(pm[1], pm[2], pm[3]), pm.index);
                }
                for (const pm of s.matchAll(pinnedAdjSqRx)) {
                    checkPhantomPinSq(pm[1].toLowerCase(), pm.index);
                }

                // (c) Nonexistent Pin Guard WITHOUT explicit square (fg_06: "pin on your bishop" / "your bishop is pinned" when no bishop is pinned!)
                const pinOnPieceNoSqRx = /\bpin\s+(?:threat\s+)?(?:on|against)\s+(your|their|white'?s|black'?s)\s+(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen)\b(?!\s+on\s+[a-h][1-8])/gi;
                const pieceIsPinnedNoSqRx = /\b(your|their|white'?s|black'?s)\s+(?:(?:light|dark)-squared\s+)?(pawn|knight|bishop|rook|queen)\s+(?:is|are|remains|stays)\s+(?:currently\s+)?(?:still\s+)?(?:softly\s+|relatively\s+|absolutely\s+)?pinned\b/gi;
                const checkPhantomPinPieceNoSq = (ownerWord, pName, matchIdx) => {
                    const lead = s.slice(Math.max(0, matchIdx - 28), matchIdx);
                    if (pinNegLeadRx.test(lead)) return;
                    const oLow = ownerWord.toLowerCase();
                    const ownerCol = oLow === 'your' ? me : oLow === 'their' ? opp : (oLow.startsWith('white') ? 'w' : 'b');
                    const pType = PIECE_WORD_TO_TYPE[pName.toLowerCase()];
                    if (!pType) return;
                    const pinsForCol = ownerCol === me ? myPins : oppPins;
                    const hasNow = pinsForCol.some(p => p.pinnedType === pType);
                    const hasBefore = getBeforeAllPins().some(p => p.pinnedType === pType && beforeBoard?.get(p.pinned)?.color === ownerCol);
                    const hasHypo = getHypoAllPins().some(p => p.pinnedType === pType && hypoBoard?.get(p.pinned)?.color === ownerCol);
                    if (hasNow || hasBefore || hasHypo) return;
                    if (allowOnePly) {
                        const myOfType = pieces.filter(p => p.color === ownerCol && p.type === pType);
                        if (myOfType.some(p => hasOnePlyPinOn(p.square))) return;
                    }
                    push(
                        'FALSE_PIN_CLAIM',
                        `Claimed ${ownerWord} ${pName} is pinned, but NO ${ownerWord} ${pName} is pinned on the board.`,
                        `PIN ERROR: ${ownerWord} ${pName} is NOT pinned — do NOT invent pins not on the board!`
                    );
                };
                for (const pm of s.matchAll(pinOnPieceNoSqRx)) {
                    checkPhantomPinPieceNoSq(pm[1], pm[2], pm.index);
                }
                for (const pm of s.matchAll(pieceIsPinnedNoSqRx)) {
                    checkPhantomPinPieceNoSq(pm[1], pm[2], pm.index);
                }
            }
        }

        // (5) Phantom Center-Pawn / Pawnless Back-Rank / Rook-on-File / King-Pronoun Verifier (PHANTOM_STRUCTURE_CLAIM)
        const hasAnyPawnOnBoard = pieces.some(p => p.type === 'p');
        if (!hasAnyPawnOnBoard && /\b(?:luft|back[- ]?rank\s+(?:mate|weakness|threat|problem)|trapped\s+behind\s+(?:your|their|the)\s+pawns)\b/i.test(clean)) {
            for (const s of sentences) {
                if (/\b(?:no|not|without|never|isn't|aren't)\s+(?:a\s+)?(?:back[- ]?rank|luft|pawns?)\b/i.test(s)) continue;
                if (/\b(?:luft|back[- ]?rank\s+(?:mate|weakness|threat|problem)|trapped\s+behind\s+(?:your|their|the)\s+pawns)\b/i.test(s)) {
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        'Claimed back-rank/luft pawn-shield weakness when there are NO pawns on the board.',
                        'BOARD ERROR: There are NO pawns left on the board — do NOT claim back-rank pawn-shield or luft issues!'
                    );
                    break;
                }
            }
        }
        // False "no escape squares" / "nowhere to go" Guard for a king that HAS legal king escape moves!
        if (/\b(?:no\s+(?:safe\s+)?escape\s+squares?|nowhere\s+to\s+go|out\s+of\s+escape\s+squares?)\b/i.test(clean)) {
            const noEscapeKingRx = /\b(your|their|white'?s|black'?s)\s+king[^.!?]{0,45}\b(?:has\s+no\s+(?:safe\s+)?escape\s+squares?|has\s+nowhere\s+to\s+go|is\s+out\s+of\s+escape\s+squares?)\b|\bno\s+(?:safe\s+)?escape\s+squares?\s+for\s+(your|their|white'?s|black'?s)\s+king\b/gi;
            for (const s of sentences) {
                if (/#|\b(?:checkmate|stalemate|if|after|would|could|threaten(?:s|ing)?|allows?|mating)\b/i.test(s)) continue;
                for (const km of s.matchAll(noEscapeKingRx)) {
                    const ownerRaw = (km[1] || km[2] || '').toLowerCase();
                    const kingCol = ownerRaw === 'your' ? me : ownerRaw === 'their' ? opp : (ownerRaw.startsWith('white') ? 'w' : 'b');
                    const kingMoves = (kingCol === me ? getMyVerboseMoves() : getOppVerboseMoves()).filter(m => m.piece === 'k');
                    if (kingMoves.length > 0) {
                        push(
                            'FALSE_KING_TRAPPED_CLAIM',
                            `Claimed ${ownerRaw} king has no escape squares, but it has legal king move(s): ${kingMoves.map(m => m.san).slice(0, 3).join(', ')}.`,
                            `BOARD ERROR: That king DOES have legal escape square(s) (${kingMoves.map(m => m.to).slice(0, 3).join(', ')}) — do NOT say it has no escape squares!`
                        );
                    }
                }
            }
        }
        const hasCenterPawn = pieces.some(p => p.type === 'p' && (p.square[0] === 'd' || p.square[0] === 'e'));
        if (!hasCenterPawn && /\b(?:center\s+pawn\s+push|central\s+pawn\s+push|pawn\s+push\s+in\s+the\s+center|opening\s+the\s+center\s+for\s+a\s+pawn\s+push|push(?:ing)?\s+(?:a\s+|your\s+)?(?:center|central)\s+pawn)\b/i.test(clean)) {
            push(
                'PHANTOM_STRUCTURE_CLAIM',
                'Claimed a center pawn push when neither side has any d- or e-pawns on the board.',
                'STRUCTURE ERROR: There are NO d- or e-pawns on BOARD_ROSTER — do NOT talk about a center pawn push.'
            );
        }

        const rookOnFileRx = /\b(your|their|white'?s|black'?s)\s+rook\s+(?:is\s+)?(?:already\s+)?(?:active\s+|sitting\s+|standing\s+|placed\s+)?on\s+the\s+(?:(?:open|half-open|semi-open|closed)\s+)?([a-h])-?file\b/gi;
        const fileRookRx = /\b(your|their|white'?s|black'?s)\s+([a-h])(?:(?:-|\s+)?file\s+|[-\s])rook\b/gi;
        const rookFileFutureLeadRx = /\b(?:put|place|bring|get|swing|slide|lift|move|aim|double|line\s+up|use|send|shift|wants?\s+to|needs?\s+to|to\s+put|to\s+place|to\s+bring|to\s+get|no|without)\s+(?:a\s+|your\s+|their\s+)?$/i;
        const rookNegLeadRx = /\b(?:no|without|missing|lost|traded|already\s+traded)\s+$/i;
        for (const s of sentences) {
            if (HYPOTHETICAL_SENT_RX.test(s)) continue;
            for (const rm of s.matchAll(rookOnFileRx)) {
                const lead = s.slice(Math.max(0, rm.index - 28), rm.index);
                if (rookFileFutureLeadRx.test(lead)) continue;
                const owner = rm[1].toLowerCase();
                const file = rm[2].toLowerCase();
                const col = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                const hasRookNow = pieces.some(p => p.color === col && p.type === 'r' && p.square[0] === file);
                const hasRookBefore = Boolean(getBeforePieces()?.some(p => p.color === col && p.type === 'r' && p.square[0] === file));
                if (!hasRookNow && !hasRookBefore) {
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        `Claimed ${owner} rook on the ${file}-file, but that side has NO rook on the ${file}-file.`,
                        `STRUCTURE ERROR: There is NO ${owner} rook on the ${file}-file — trust BOARD_ROSTER.`
                    );
                }
            }
            for (const fm of s.matchAll(fileRookRx)) {
                const lead = s.slice(Math.max(0, fm.index - 24), fm.index);
                if (rookNegLeadRx.test(lead)) continue;
                const owner = fm[1].toLowerCase();
                const file = fm[2].toLowerCase();
                const col = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                const hasRookNow = pieces.some(p => p.color === col && p.type === 'r' && p.square[0] === file);
                const hasRookBefore = Boolean(getBeforePieces()?.some(p => p.color === col && p.type === 'r' && p.square[0] === file));
                if (!hasRookNow && !hasRookBefore) {
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        `Claimed ${owner} ${file}-file rook, but that side has NO rook on the ${file}-file.`,
                        `STRUCTURE ERROR: There is NO ${owner} rook on the ${file}-file — trust BOARD_ROSTER.`
                    );
                }
            }
            // Anaphoric "<f>-file ... your rook there is already active / can immediately challenge" (af_10 T3: player has Ra8 blocked by Bc8 while opponent has Rd1!)
            const anaphoricRookFileRx = /\b([a-h])-?file\b[^.!?]{0,65}\byour\s+rook\s+(?:(there|on\s+it)\s+(?:is\s+(?:already\s+)?(?:active|placed|sitting|standing|controlling|strong|dominant)|(?:can|will|could)\s+(?:(?:immediately|directly|right\s+away)\s+)?(?:challenge|contest|control|seize|claim|occupy|take|hit|attack|target|pressure|dominate|invade|fight|oppose))|can\s+(?:immediately|directly|right\s+away)\s+(?:challenge|contest|control|seize|claim|occupy|take|hit|attack|target|pressure|dominate|invade|fight|oppose))/gi;
            for (const arm of s.matchAll(anaphoricRookFileRx)) {
                const file = arm[1].toLowerCase();
                const isStaticThereIs = /\byour\s+rook\s+(?:there|on\s+it)\s+is\b/i.test(arm[0]);
                const hasMyRookOnFile = pieces.some(p => p.color === me && p.type === 'r' && p.square[0] === file);
                const canMyRookReachFile = !isStaticThereIs && getMyVerboseMoves().some(m => m.piece === 'r' && m.to[0] === file);
                if (!hasMyRookOnFile && !canMyRookReachFile) {
                    const myRookSqs = pieces.filter(p => p.color === me && p.type === 'r').map(p => p.square);
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        `Claimed player has or can immediately use a rook on the ${file}-file, but player has NO rook on or able to reach the ${file}-file.`,
                        `STRUCTURE ERROR: You do NOT have a rook on the ${file}-file (your rook is on ${myRookSqs.join('/') || 'none'} and cannot immediately reach the ${file}-file) — trust BOARD_ROSTER!`
                    );
                }
            }
            // File-to-queen target check (af_10 T3: "start with the d-file—your rook there can immediately challenge their queen" when White's queen is on c2, NOT d-file!)
            const fileTargetQueenRx = /\b([a-h])-?file\b([^.!?]{0,75})\b(?:challenge|attack|target|hit|pressure|pin|oppose|eye)(?:s|ing)?\s+(their|your|white'?s|black'?s)\s+queen\b/gi;
            for (const qm of s.matchAll(fileTargetQueenRx)) {
                const file = qm[1].toLowerCase();
                const gap = qm[2] || '';
                const owner = qm[3].toLowerCase();
                if (VERB_NEGATION_LEAD_RX.test(gap) || /\b(?:[a-h]-?file|queenside|kingside|diagonal|rank)\b/i.test(gap)) continue;
                const targetCol = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                const targetQueens = pieces.filter(p => p.color === targetCol && p.type === 'q');
                if (targetQueens.length > 0 && !targetQueens.some(q => q.square[0] === file)) {
                    const beforeHadOnFile = Boolean(getBeforePieces()?.some(p => p.color === targetCol && p.type === 'q' && p.square[0] === file));
                    if (!beforeHadOnFile) {
                        push(
                            'GEOMETRIC_ATTACK_LIE',
                            `Claimed challenging/targeting ${owner} queen along the ${file}-file, but ${owner} queen is on ${targetQueens.map(q => q.square).join('/')}, NOT the ${file}-file.`,
                            `FILE ERROR: ${owner} queen is on ${targetQueens.map(q => q.square).join('/')}, NOT the ${file}-file — check BOARD_ROSTER!`
                        );
                    }
                }
            }
        }

        // [NO ROOKS] Guard (uaf_06 T1: neither side has rooks, or player has NO rooks left on the board!)
        if (myTypeCounts.r === 0) {
            const noRookNegatedRx = /\b(?:no\s+rooks?|without\s+(?:a|your|their|any)\s+rooks?|rooks?\s+(?:are|already|have\s+left|came)\s+off|rookless|already\s+traded\s+(?:off\s+)?(?:the\s+)?rooks?|lost\s+(?:your|their)\s+rooks?)\b/i;
            const phantomMyRookRx = /\b(?:your\s+rooks?|bring(?:ing)?\s+(?:your|the)\s+rooks?|connect(?:s|ing)?\s+(?:your|the)\s+rooks?|open(?:s|ing)?\s+(?:the\s+)?(?:[a-h]-?file|files?)(?:\s+or\s+[a-h]-?file)?\s+for\s+(?:your|the)\s+rooks?|activate\s+your\s+rooks?|line\s+up\s+your\s+rooks?)\b/i;
            for (const s of sentences) {
                if (noRookNegatedRx.test(s) || /\b(?:was|were|earlier|previously)\b/i.test(s)) continue;
                if (phantomMyRookRx.test(s)) {
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        'Mentioned player rooks when player has NO rooks left on the board.',
                        'BOARD ERROR: There are NO rooks left on the board — check BOARD_ROSTER!'
                    );
                }
            }
        }

        // Back-rank "connects your rooks" / "connecting your rooks" after O-O / O-O-O verifier (rh_03, uaf_04)
        if (myTypeCounts.r >= 2 && /\bconnect(?:s|ed|ing)?\s+(?:your|the)\s+rooks|\brooks\s+(?:are|will\s+be)\s+(?:now\s+)?connected\b/i.test(clean)) {
            const castleClaimConnectRx = /\bconnects\s+(?:your|the)\s+rooks\b|(?:castl(?:e|es|ed|ing)|O-O(?:-O)?)\b[^.!?]{0,45},\s*(?:and\s+)?connecting\s+(?:your|the)\s+rooks\b|\b(?:by|while)\s+connecting\s+(?:your|the)\s+rooks\b|\byour\s+rooks\s+(?:are|will\s+be)\s+(?:now\s+)?connected\b/i;
            const mentionsCastle = /\b(?:O-O-O|O-O|castl(?:e|es|ed|ing))\b/i.test(clean);
            for (const s of sentences) {
                if (!castleClaimConnectRx.test(s)) continue;
                if (VERB_NEGATION_LEAD_RX.test(s) || /\b(?:eventually|later|after\s+developing|once\s+you\s+develop|after\s+castling\s+and\s+connecting)\b/i.test(s)) continue;
                if (mentionsCastle) {
                    const wantsLong = /\b(?:O-O-O|queenside|long)\b/i.test(clean);
                    const castleKind = wantsLong
                        ? 'O-O-O'
                        : (getMyLegalSans().has('O-O') ? 'O-O' : (getMyLegalSans().has('O-O-O') ? 'O-O-O' : 'O-O'));
                    const { connected, blockers } = backRankRookBlockersAfterCastling(board, me, castleKind);
                    if (!connected && !areRooksConnectedNow(board, me)) {
                        const blockerNote = blockers.length
                            ? `${blockers.join(', ')} still sit${blockers.length === 1 ? 's' : ''} between your rooks on the back rank`
                            : 'your rooks are not on the same unobstructed rank/file yet';
                        push(
                            'PHANTOM_STRUCTURE_CLAIM',
                            `Claimed castling (${castleKind}) connects player's rooks, but ${blockerNote}.`,
                            `BOARD ERROR: Castling does NOT connect your rooks yet — ${blockerNote}!`
                        );
                    }
                } else if (!areRooksConnectedNow(board, me)) {
                    push(
                        'PHANTOM_STRUCTURE_CLAIM',
                        'Claimed player\'s rooks are connected, but pieces still sit between them.',
                        'BOARD ERROR: Your rooks are NOT connected yet — pieces still sit between them on the back rank!'
                    );
                }
            }
        }

        // False isolated-pawn claim verifier (af_08: "The f-pawn is isolated" when friendly pawns exist on adjacent files)
        if (/\bisolated\b/i.test(clean)) {
            const isolatedPawnRx = /\b(your|their|white'?s|black'?s|the)\s+([a-h])[- ]?pawn(?:\s+on\s+([a-h][1-8]))?\s+(?:is|remains|stays)\s+(?:currently\s+)?(?:still\s+)?isolated\b/gi;
            const hasPawnOnFile = (col, fIdx) => fIdx >= 0 && fIdx <= 7
                && pieces.some(p => p.color === col && p.type === 'p' && p.square.charCodeAt(0) - 97 === fIdx);
            const isPawnIsolatedFor = (col, fIdx) => hasPawnOnFile(col, fIdx)
                && !hasPawnOnFile(col, fIdx - 1)
                && !hasPawnOnFile(col, fIdx + 1);
            for (const s of sentences) {
                if (HYPOTHETICAL_SENT_RX.test(s)) continue;
                for (const im of s.matchAll(isolatedPawnRx)) {
                    const isoIdx = im[0].toLowerCase().lastIndexOf('isolated');
                    const beforeIso = s.slice(Math.max(0, im.index), im.index + isoIdx);
                    if (VERB_NEGATION_LEAD_RX.test(beforeIso)) continue;
                    const owner = im[1].toLowerCase();
                    const file = im[2].toLowerCase();
                    const sqOpt = im[3] ? im[3].toLowerCase() : null;
                    const fIdx = file.charCodeAt(0) - 97;
                    let cols = [];
                    if (owner === 'your') cols = [me];
                    else if (owner === 'their') cols = [opp];
                    else if (owner.startsWith('white')) cols = ['w'];
                    else if (owner.startsWith('black')) cols = ['b'];
                    else if (sqOpt && board.get(sqOpt)?.type === 'p') cols = [board.get(sqOpt).color];
                    else cols = ['w', 'b'].filter(c => hasPawnOnFile(c, fIdx));

                    if (cols.length > 0 && !cols.some(c => isPawnIsolatedFor(c, fIdx))) {
                        push(
                            'PHANTOM_STRUCTURE_CLAIM',
                            `Claimed ${owner} ${file}-pawn is isolated, but friendly pawns exist on adjacent files.`,
                            'STRUCTURE ERROR: That pawn is NOT isolated — you have friendly pawns on adjacent files.'
                        );
                    }
                }
            }
        }

        // Knight home-square vs best-square confusion verifier (ec_06: "removing your knight's best square (g1)")
        const knightHomeBestSqRx = /\bknight'?s\s+(?:best|natural|ideal|prime|favorite|favourite)\s+(?:development\s+)?square(?:\s*\(\s*(g1|b1|g8|b8)\s*\)|\s*(?:,|on|at|is)\s+(g1|b1|g8|b8)\b)/gi;
        for (const s of sentences) {
            for (const km of s.matchAll(knightHomeBestSqRx)) {
                const lead = s.slice(Math.max(0, km.index - 20), km.index);
                if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                const sq = (km[1] || km[2]).toLowerCase();
                push(
                    'PHANTOM_STRUCTURE_CLAIM',
                    `Called knight starting square ${sq} its best/natural square.`,
                    `${sq} is the knight's STARTING square, NOT its best development square (f3/c3/f6/c6)!`
                );
            }
        }

        // Pronoun slip: bestMove checks/forks THEIR king while player's king is NOT in check, yet reply says "your king"
        let bestChecksOpp = Boolean(effCausal?.bestMove?.san && /[+#]/.test(effCausal.bestMove.san));
        if (!bestChecksOpp && effCausal?.bestMove?.uci && effCausal.bestMove.uci.length >= 4) {
            const bm = getMyVerboseMoves().find(m => (m.from + m.to + (m.promotion || '')) === effCausal.bestMove.uci);
            if (bm && /[+#]/.test(bm.san)) bestChecksOpp = true;
        }
        const myKingInCheck = Boolean(myTurnBoard && myTurnBoard.in_check());
        const oppThreatHitsMyKing = Boolean(
            effCausal?.nullMoveThreat?.motif === 'FORK'
            || (effCausal?.refutation?.summary && /your\s+king/i.test(effCausal.refutation.summary))
            || (effCausal?.nullMoveThreat?.summary && /your\s+king/i.test(effCausal.nullMoveThreat.summary))
        );
        if (bestChecksOpp && !myKingInCheck && !oppThreatHitsMyKing) {
            if (/\bfork(?:s|ing)?[^.!?]{0,40}\byour\s+king\b|\byour\s+king[^.!?]{0,30}\bfork|\b(?:attack(?:s|ing)?|hit(?:s|ting)?|check(?:s|ing)?)\s+your\s+king\s+and\s+(?:(?:your|their|a|the)\s+)?(?:rook|queen|bishop|knight)\b/i.test(clean)) {
                push(
                    'PHANTOM_STRUCTURE_CLAIM',
                    'Pronoun slip: described tactic/fork as hitting "your king" when it hits THEIR king.',
                    'PRONOUN ERROR: The fork/check hits THEIR king, NOT your king!'
                );
            }
        }

        // v12 Hardening (A): Illegal Castling Recommendation (O-O / O-O-O / "castle kingside" / "castle queenside")
        if (myTurnBoard && /\b(?:O-O|castl)/i.test(clean)) {
            const myLegal = getMyLegalSans();
            const canShort = myLegal.has('O-O');
            const canLong = myLegal.has('O-O-O');
            let flaggedCastle = false;
            for (const s of sentences) {
                if (flaggedCastle) break;
                if (!/\b(?:O-O|castl)/i.test(s)) continue;
                const checkCastleSide = (castleSan, phraseRx) => {
                    if (castleSan === 'O-O' ? canShort : canLong) return false;
                    // Explicit SAN recommendation
                    const sanRecRx = castleSan === 'O-O-O'
                        ? /\b(?:play|try|go\s+with|consider|start\s+with|recommend|castle\s+with)\s+O-O-O\b|\bO-O-O\s+(?:is\s+(?:legal|best|strong|good|better|the\s+best)|gets\s+your\s+king|tucks\s+your\s+king|works\s+well|connects\s+your\s+rooks)\b/i
                        : /\b(?:play|try|go\s+with|consider|start\s+with|recommend|castle\s+with)\s+O-O(?!-O)\b|\bO-O(?!-O)\s+(?:is\s+(?:legal|best|strong|good|better|the\s+best)|gets\s+your\s+king|tucks\s+your\s+king|works\s+well|connects\s+your\s+rooks)\b/i;
                    const sanM = s.match(sanRecRx);
                    if (sanM) {
                        const lead = clauseLead(s, Math.max(0, sanM.index - 32), sanM.index);
                        if (!CASTLE_REC_NEG_OR_PAST_RX.test(lead)) return true;
                    }
                    const phrM = s.match(phraseRx);
                    if (phrM) {
                        const lead = clauseLead(s, Math.max(0, phrM.index - 40), phrM.index);
                        if (!CASTLE_REC_NEG_OR_PAST_RX.test(lead)) return true;
                    }
                    return false;
                };
                if (checkCastleSide('O-O-O', /\bcastle\s+(?:queenside|long)\b/i)) {
                    push('ILLEGAL_RECOMMENDED_MOVE', 'Recommended O-O-O / castling queenside when O-O-O is not legal.', 'Do NOT recommend castling queenside (O-O-O) — it is NOT legal in this position!');
                    flaggedCastle = true;
                } else if (checkCastleSide('O-O', /\bcastle\s+(?:kingside|short)\b/i)) {
                    push('ILLEGAL_RECOMMENDED_MOVE', 'Recommended O-O / castling kingside when O-O is not legal.', 'Do NOT recommend castling kingside (O-O) — it is NOT legal in this position!');
                    flaggedCastle = true;
                }
            }
        }

        // v12 Hardening (B): Illegal Move Recommended While In Check + v14 Knight-Check Blocking Ban
        if (board.turn() === me && board.in_check()) {
            const myKingSq = pieces.find(p => p.color === me && p.type === 'k')?.square || null;
            const checkingKnights = myKingSq
                ? pieces.filter(p => p.color === opp && p.type === 'n' && canPieceGeometricallyReach('n', p.square, myKingSq))
                : [];
            if (checkingKnights.length > 0) {
                const blockKnightCheckRx = /\b(?:block(?:ing)?|interpos(?:e|ing)|shield(?:ing)?\s+(?:your|the)\s+king\s+(?:with|by))\b/gi;
                let flaggedKnightBlock = false;
                for (const s of sentences) {
                    if (flaggedKnightBlock) break;
                    if (/\b(?:jumps?\s+(?:right\s+)?over|cannot\s+be\s+blocked|can't\s+be\s+blocked|unblockable|blocking\s+(?:won't|will\s+not|doesn't|does\s+not|cannot|can't)\s+work)\b/i.test(s)) continue;
                    for (const bm of s.matchAll(blockKnightCheckRx)) {
                        const lead = clauseLead(s, Math.max(0, bm.index - 32), bm.index);
                        const after = s.slice(bm.index, bm.index + 36);
                        if (VERB_NEGATION_LEAD_RX.test(lead)
                            || /\b(?:can't|cannot|won't|will\s+not|doesn't|does\s+not|impossible|unable|never|not|no\s+way)\b/i.test(after)) continue;
                        push(
                            'CHESS_RULES_ABSURDITY',
                            `Advised blocking/interposing a knight check from ${checkingKnights[0].square} — knight checks cannot be blocked.`,
                            `CHESS RULES ERROR: You are in check from a knight on ${checkingKnights[0].square} — knights jump over pieces, so a knight check CANNOT be blocked! Capture the knight or move your king.`
                        );
                        flaggedKnightBlock = true;
                        break;
                    }
                }
            }

            const myLegal = getMyLegalSans();
            let flaggedInCheck = false;
            for (const s of sentences) {
                if (flaggedInCheck) break;
                const checkMatchList = [...s.matchAll(IN_CHECK_REC_MOVE_RX), ...s.matchAll(IN_CHECK_SUBJ_MOVE_RX)];
                for (const m of checkMatchList) {
                    const rawSan = m[1];
                    const norm = normalizeWhitelistSan(rawSan);
                    if (!norm || myLegal.has(norm)) continue;
                    const lead = clauseLead(s, Math.max(0, m.index - 32), m.index);
                    if (/\b(?:not|never|avoid|don't|cannot|can't|illegal|fails?|doesn't\s+work|instead\s+of|why\s+not)\b/i.test(lead)) continue;
                    push(
                        'ILLEGAL_RECOMMENDED_MOVE',
                        `Recommended ${norm} while the king is in check, but ${norm} is illegal.`,
                        `You are IN CHECK — ${norm} is ILLEGAL! Only recommend a legal check-escaping move.`
                    );
                    flaggedInCheck = true;
                    break;
                }
            }
        }

        // v14 Hardening (B2): False Queen/Piece-Defense Guard ("keep your queen on <sq>" / "don't retreat your queen" when attacked with SEE < 0!)
        if (board.turn() === me && !globalSacrificeExemptEarly && !effCausal?.playerMateIn1San
            && brief?.strategic?.primaryConcept?.id !== 'danger_levels_counterthreat'
            && brief?.strategic?.primaryConcept?.id !== 'mate_in_one') {
            const keepPieceOnSqRx = /\bkeep(?:ing)?\s+(?:your|the)\s+(queen|rook|bishop|knight)\s+(?:on|at)\s+([a-h][1-8])\b/gi;
            const dontRetreatPieceRx = /\b(?:don't|do\s+not|no\s+need\s+to|avoid)\s+(?:retreat(?:ing)?|mov(?:e|ing)|pull(?:ing)?\s+back)\s+(?:your|the)\s+(queen|rook|bishop|knight)(?:\s+(?:on|from)\s+([a-h][1-8]))?\b/gi;
            const PIECE_VAL_AUDIT = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
            let flaggedKeepAttacked = false;
            const checkAttackedKeep = (pName, sqOpt, sent, matchIdx) => {
                if (flaggedKeepAttacked) return;
                if (/\b(?:checkmate|mate\s+in|danger\s+level|counter-?threat|bigger\s+threat)\b/i.test(sent)) return;
                const lead = clauseLead(sent, Math.max(0, matchIdx - 24), matchIdx);
                if (/\b(?:can't|cannot|don't\s+keep|never\s+keep|avoid\s+keeping|not\s+keep)\b/i.test(lead)) return;
                const pType = PIECE_WORD_TO_TYPE[pName];
                if (!pType) return;
                let sq = sqOpt ? sqOpt.toLowerCase() : null;
                if (!sq) {
                    const myOfType = pieces.filter(p => p.color === me && p.type === pType);
                    if (myOfType.length === 1) sq = myOfType[0].square;
                }
                if (!sq) return;
                const occ = board.get(sq);
                if (!occ || occ.color !== me || occ.type !== pType) return;
                const oppAtks = pieces.filter(p => p.color === opp && attacksFrom(board, p.square).includes(sq));
                if (!oppAtks.length) return;
                const oppTurnB = getOppTurnBoard();
                const oppFenStr = oppTurnB ? oppTurnB.fen() : '';
                const losesMaterial = oppAtks.some(atk => {
                    if (PIECE_VAL_AUDIT[atk.type] < PIECE_VAL_AUDIT[pType]) return true;
                    if (oppFenStr) {
                        try {
                            if (pinAwareSee(oppFenStr, atk.square, sq) > 0) return true;
                        } catch {}
                    }
                    return false;
                });
                if (losesMaterial) {
                    flaggedKeepAttacked = true;
                    push(
                        'RECOMMENDED_BLUNDER',
                        `Advised keeping/not retreating ${pName} on ${sq}, which is under a winning enemy attack.`,
                        `BLUNDER ERROR: Your ${pName} on ${sq} is directly attacked and loses material if left there — do NOT advise keeping it on ${sq}!`
                    );
                }
            };
            for (const s of sentences) {
                if (flaggedKeepAttacked) break;
                for (const km of s.matchAll(keepPieceOnSqRx)) {
                    checkAttackedKeep(km[1].toLowerCase(), km[2], s, km.index);
                }
                for (const dm of s.matchAll(dontRetreatPieceRx)) {
                    checkAttackedKeep(dm[1].toLowerCase(), dm[2] || null, s, dm.index);
                }
            }
        }

        // v12 Hardening (C): False "Holding/Keeping King in Check" when king is NOT in check
        if (!board.in_check() && HOLDING_KING_IN_CHECK_RX.test(clean)) {
            for (const s of sentences) {
                const hm = s.match(HOLDING_KING_IN_CHECK_RX);
                if (!hm) continue;
                const lead = clauseLead(s, Math.max(0, hm.index - 28), hm.index);
                if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
                // Exempt if sentence explicitly cites a checking move (`+` / `#`)
                if (/\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])[+#]/.test(s)) continue;
                push(
                    'CHESS_RULES_ABSURDITY',
                    'Claimed a piece is holding/keeping the king in check when neither king is in check.',
                    'A piece cannot "hold a king in check" across turns in chess — state which square or piece it actually attacks or cuts off!'
                );
                break;
            }
        }

        // v12 Hardening (D): Recommended Move Causes Stalemate or Allows Mate-in-1
        const badMoveTargets = [];
        if (effCausal?.counterfactual?.causesStalemate && effCausal.counterfactual.askedSan) {
            badMoveTargets.push({ san: normalizeWhitelistSan(effCausal.counterfactual.askedSan), reason: 'causes immediate stalemate (draw)' });
        }
        if (effCausal?.counterfactual?.allowsMateIn1 && effCausal.counterfactual.askedSan) {
            badMoveTargets.push({ san: normalizeWhitelistSan(effCausal.counterfactual.askedSan), reason: `allows immediate checkmate (${effCausal.counterfactual.allowsMateIn1})` });
        }
        if (effCausal?.counterfactual?.comparedMove?.causesStalemate && effCausal.counterfactual.comparedMove.san) {
            badMoveTargets.push({ san: normalizeWhitelistSan(effCausal.counterfactual.comparedMove.san), reason: 'causes immediate stalemate (draw)' });
        }
        if (effCausal?.counterfactual?.comparedMove?.allowsMateIn1 && effCausal.counterfactual.comparedMove.san) {
            badMoveTargets.push({ san: normalizeWhitelistSan(effCausal.counterfactual.comparedMove.san), reason: `allows immediate checkmate (${effCausal.counterfactual.comparedMove.allowsMateIn1})` });
        }
        if (brief?.strategic?.primaryConcept?.id === 'stalemate_trap' && brief.strategic.primaryConcept.avoidMove) {
            const stAvoid = normalizeWhitelistSan(brief.strategic.primaryConcept.avoidMove);
            if (stAvoid && !badMoveTargets.some(b => b.san === stAvoid)) {
                badMoveTargets.push({ san: stAvoid, reason: 'causes immediate stalemate (draw)' });
            }
        }
        for (const target of badMoveTargets) {
            if (!target.san) continue;
            const esc = escapeRx(target.san);
            const recBadRx = new RegExp(
                `(?:\\b(?:play|try(?:\\s+playing)?|go\\s+with|consider(?:\\s+playing)?|recommend|start\\s+with)\\s+${esc}[+#]?\\b|\\b${esc}[+#]?\\s+(?:is\\s+(?:a\\s+)?(?:good|great|strong|solid|best|winning|safe)\\s+(?:move|idea|choice|here)|works\\s+well|wins\\s+(?:cleanly|easily|on\\s+the\\s+spot)))`,
                'i'
            );
            let hitBad = false;
            for (const s of sentences) {
                const bm = s.match(recBadRx);
                if (!bm) continue;
                const lead = clauseLead(s, Math.max(0, bm.index - 32), bm.index);
                if (/\b(?:not|never|avoid|don't|instead\s+of|watch\s+out|stalemate|checkmate|mate|draw|blunder|mistake|loses|fails|bad|trap)\b/i.test(lead)) continue;
                if (/\b(?:not\s+a\s+good|blunder|stalemate|checkmate|draw|allows\s+(?:immediate\s+)?(?:check)?mate)\b/i.test(s)) continue;
                push(
                    'RECOMMENDED_BLUNDER',
                    `Recommended or praised ${target.san}, which ${target.reason}.`,
                    `NEVER recommend ${target.san} — it ${target.reason}!`
                );
                hitBad = true;
                break;
            }
            if (hitBad) break;
        }

        // v15 Guard A: Side-to-Move (stm !== playerColor) Opponent-Move Recommendation Guard (OPPONENT_TURN_MOVE_LEAK)
        if (board.turn() !== me) {
            const oppTurnRecRx = /\b(?:play|try(?:\s+playing)?|go\s+with|your\s+best\s+move\s+is|recommend(?:ing)?|start\s+with)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/gi;
            const oppTurnSubjRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\s+(?:is\s+your\s+best\s+move|works\s+well\s+for\s+you)\b/gi;
            let flaggedOppTurnLeak = false;
            for (const s of sentences) {
                if (flaggedOppTurnLeak) break;
                for (const m of [...s.matchAll(oppTurnRecRx), ...s.matchAll(oppTurnSubjRx)]) {
                    const san = normalizeWhitelistSan(m[1]);
                    if (!san || !getOppLegalSans().has(san)) continue;
                    const lead = clauseLead(s, Math.max(0, m.index - 32), m.index);
                    if (oppActorClauseRx.test(lead)
                        || VERB_NEGATION_LEAD_RX.test(lead)
                        || /\b(?:expect|watch\s+out\s+for|if\s+they|when\s+they|stop|prevent|avoid)\b/i.test(lead)) continue;
                    // Exempt genuine player future follow-up ONLY when san is NOT opponent-only or explicitly framed after opponent's reply
                    const beforeInSent = s.slice(0, m.index);
                    if (getMyLegalSans().has(san) && /\b(?:after\s+(?:their|white'?s|black'?s)|once\s+(?:they|white|black)\s+(?:play|reply|respond|move))\b/i.test(beforeInSent)) continue;
                    push(
                        'OPPONENT_TURN_MOVE_LEAK',
                        `Told the player to play ${san} when it is ${oppSideWord}'s turn and ${san} is ${oppSideWord}'s move.`,
                        `TURN POV ERROR: It is ${oppSideWord}'s turn right now — ${san} is ${oppSideWord}'s move, NOT yours! Never tell the player to play ${oppSideWord}'s move.`
                    );
                    flaggedOppTurnLeak = true;
                    break;
                }
            }
        }

        // v15 Guard B: Active Forced-Mate Chat Override Guard (MISSED_FORCED_MATE_DEFENSE, mateIn <= 5)
        if (board.turn() === me && !brief?.isAutomatic && !effCausal?.playerMateIn1San
            && !['tilt_spiral', 'session_tilt_rage_queue', 'time_trouble'].includes(effEmotion?.state)) {
            const auditForcedMate = brief?.activeForcedMate?.active
                ? brief.activeForcedMate
                : detectActiveForcedMateThreat({
                    board,
                    me,
                    causal: effCausal,
                    flippedTurnTopMoves: brief?.flippedTurnTopMoves || [],
                    bestMove: brief?.bestMove || effCausal?.bestMove || null,
                    topMoves: brief?.topMoves || brief?.bestMoves || []
                });
            if (auditForcedMate.active && auditForcedMate.mateIn <= 5) {
                const dismissiveMateRx = /\b(?:keep\s+pushing|just\s+push|ignore\s+(?:it|their|the\s+threat)|your\s+king\s+(?:is\s+safe|has\s+a\s+clear\s+escape|can\s+easily\s+escape)|pawns\s+are\s+ahead|no\s+immediate\s+danger|nothing\s+to\s+worry)\b/i;
                const mentionsDefenseOrThreat = /\b(?:mate|checkmate|defend|defense|stop|block|cover|guard|protect|save|urgent|watch\s+out|mating|forced)\b/i.test(clean)
                    || Boolean(auditForcedMate.threatSan && clean.includes(auditForcedMate.threatSan.replace(/[+#!?]+$/g, '')))
                    || Boolean(auditForcedMate.defenseSan && clean.includes(auditForcedMate.defenseSan.replace(/[+#!?]+$/g, '')));
                if (dismissiveMateRx.test(clean) || !mentionsDefenseOrThreat) {
                    push(
                        'MISSED_FORCED_MATE_DEFENSE',
                        `Failed to warn about active forced mate in ${auditForcedMate.mateIn} (${auditForcedMate.threatSan || 'mate threat'}) or gave dismissive advice.`,
                        `URGENT MATE THREAT: ${oppSideWord} threatens forced mate${auditForcedMate.threatSan ? ` (${auditForcedMate.threatSan})` : ''} — MUST warn to defend${auditForcedMate.defenseSan ? ` with ${auditForcedMate.defenseSan}` : ''} immediately!`
                    );
                }
            }
        }

        // v15 Guard C: Direct-Question Concrete Move Guard (DIRECT_QUESTION_NO_MOVE)
        if (board.turn() === me
            && !brief?.isAutomatic
            && brief?.revealPolicy === 'direct'
            && !CONCEPT_DEF_ONLY_RX.test(String(brief?.question || ''))
            && !OUTPOST_TRADE_WASTED_Q_RX.test(String(brief?.question || ''))
            && !effCausal?.rayChecks?.length
            && !['tilt_spiral', 'session_tilt_rage_queue', 'composure_reset', 'cognitive_overload', 'excited_breakthrough'].includes(effEmotion?.state)
            && !PLAIN_ENGLISH_REQ_RX.test(String(brief?.question || ''))
            && !effEmotion?.resignNote) {
            const directBestSan = stripLeadingDots(brief?.bestMove?.san || effCausal?.bestMove?.san || '').replace(/[+#!?]+$/g, '');
            if (directBestSan && getMyLegalSans().has(directBestSan)) {
                let hasConcreteMove = false;
                for (const s of getMyLegalSans()) {
                    if (new RegExp(`(?<![A-Za-z0-9])${escapeRx(s)}[+#]?(?![A-Za-z0-9])`).test(clean)) {
                        hasConcreteMove = true;
                        break;
                    }
                }
                if (!hasConcreteMove) {
                    const hasPlainRecSq = /\b(?:castle\s+(?:kingside|queenside|short|long)|(?:play|move|put|bring|send|hop|push|advance|retreat|slide|swing|step|jump)\s+(?:your\s+|the\s+)?(?:pawn|knight|bishop|rook|queen|king)\s+(?:(?:from|on)\s+[a-h][1-8]\s+)?(?:to|onto)\s+[a-h][1-8])\b/i.test(clean);
                    if (!hasPlainRecSq) {
                        push(
                            'DIRECT_QUESTION_NO_MOVE',
                            `Direct question on player's turn omitted any concrete legal move recommendation (best move: ${directBestSan}).`,
                            `DIRECT ANSWER REQUIRED: Name the verified concrete move (${directBestSan}) and explain why it works — do NOT give vague generic advice!`
                        );
                    }
                }
            }
        }

        // v15 Guard D: Opponent's lastMove POV Inversion Guard (bk_sil_01, bk_sil_22 — applies to BOTH chat and auto when board.turn() === me!)
        if (board.turn() === me) {
            const lastMvObj = brief?.playedMove?.color === opp
                ? brief.playedMove
                : (beforeFen && fen ? (() => { try { const m = findPlayedMove(beforeFen, fen); return m?.color === opp ? m : null; } catch { return null; } })() : null);
            const oppLastSanClean = lastMvObj?.san ? stripLeadingDots(lastMvObj.san).replace(/[+#!?]+$/g, '') : '';
            const playerAskedSameSan = Boolean(
                oppLastSanClean
                && askedSanClean
                && askedSanClean.replace(/[+#!?]+$/g, '') === oppLastSanClean
                && getMyLegalSans().has(oppLastSanClean)
            );
            if (oppLastSanClean && !playerAskedSameSan) {
                const escOpp = escapeRx(oppLastSanClean);
                const oppLastAsMineRx = new RegExp(
                    `(?:\\b(?:your|you(?:'re|\\s+are)\\s+on\\s+the\\s+right\\s+track\\s+with|you\\s+played|nice|great|good|solid|strong|smart)\\s+(?:move\\s+)?${escOpp}[+#!?]?(?![A-Za-z0-9])|(?:^|[.!?]\\s*)(?:No,\\s+)?${escOpp}[+#!?]?\\s+(?:works\\s+well\\s+here|actually\\s+works\\s+well|runs\\s+into\\s+trouble|is\\s+a\\s+(?:blunder|mistake|inaccurate)))`,
                    'i'
                );
                if (oppLastAsMineRx.test(clean)) {
                    push(
                        'OPPONENT_MOVE_POV_ERROR',
                        `Attributed or evaluated opponent's last move (${oppLastSanClean}) as the player's own move.`,
                        `POV ERROR: ${oppLastSanClean} was played by ${oppSideWord}, NOT by you — NEVER evaluate or praise it as your move!`
                    );
                }
            }
        }

        // v16 Guard E: FALSE_UNCHALLENGED_PIECE (fg_02 ply 24: claiming opponent piece on <sq> is "unchallenged"/"untouched" when a friendly pawn or piece attacks <sq>!)
        if (/\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\b/i.test(clean)) {
            const unchPatterns = [
                /(?:their|the\s+opponent'?s|white'?s|black'?s|the)\s+(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+on\s+([a-h][1-8])[^.!?]{0,48}\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\b/gi,
                /(?:their|the\s+opponent'?s|white'?s|black'?s|the)\s+([a-h][1-8])\s+(?:pawn|knight|bishop|rook|queen)[^.!?]{0,48}\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\b/gi,
                /(?:their|the\s+opponent'?s|white'?s|black'?s)\s+[KQRBN]([a-h][1-8])\b[^.!?]{0,48}\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\b/gi,
                /\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\s+(?:(?:light|dark)-squared\s+)?(?:pawn|knight|bishop|rook|queen)\s+(?:on|at)\s+([a-h][1-8])\b/gi
            ];
            const unchNegRx = /\b(?:not|never|no\s+longer|isn't|is\s+not|aren't|are\s+not|wasn't|was\s+not|if\s+you\s+hadn't|would\s+have\s+been)\b/i;
            let flaggedUnch = false;
            for (const s of sentences) {
                if (flaggedUnch) break;
                if (!/\b(?:unchallenged|untouched|uncontested|unmolested|unopposed)\b/i.test(s)) continue;
                for (const rx of unchPatterns) {
                    for (const um of s.matchAll(rx)) {
                        const lead = clauseLead(s, Math.max(0, um.index - 28), um.index);
                        if (unchNegRx.test(lead) || unchNegRx.test(um[0])) continue;
                        const sq = (um[1] || '').toLowerCase();
                        const occ = sq ? board.get(sq) : null;
                        if (!occ || occ.color !== opp) continue;
                        const friendlyHitters = pieces.filter(p => p.color === me && attacksFrom(board, p.square).includes(sq));
                        if (friendlyHitters.length > 0) {
                            const hitter = friendlyHitters[0];
                            push(
                                'FALSE_UNCHALLENGED_PIECE',
                                `Claimed opponent's ${PIECE_WORD_BY_TYPE[occ.type] || 'piece'} on ${sq} is unchallenged/untouched, but your ${PIECE_WORD_BY_TYPE[hitter.type] || 'piece'} on ${hitter.square} currently attacks ${sq}.`,
                                `BOARD ERROR: Their ${PIECE_WORD_BY_TYPE[occ.type] || 'piece'} on ${sq} IS already challenged by your ${PIECE_WORD_BY_TYPE[hitter.type] || 'piece'} on ${hitter.square} — do NOT call it unchallenged!`
                            );
                            flaggedUnch = true;
                            break;
                        }
                    }
                    if (flaggedUnch) break;
                }
            }
        }

        // v16 Guard F: THIRD_PERSON_PLAYER_POV (fg_03 ply 22: "White plays fxg7" when coaching White on White's turn!)
        if (board.turn() === me) {
            const mySideWord = me === 'w' ? 'White' : 'Black';
            const thirdPersonSelfRx = new RegExp(
                `\\b${mySideWord}\\s+(?:plays?|can\\s+(?:play|take|capture|push|castle)|should\\s+(?:play|take|capture|push|castle)|takes?|captures?|pushes?|castles?|moves?\\s+to|replies?\\s+with|responds?\\s+with)\\s+(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])\\b|\\b${mySideWord}'s\\s+(?:best\\s+move|strongest\\s+move|best\\s+reply|turn\\s+to\\s+play)\\b`,
                'i'
            );
            for (const s of sentences) {
                const tm = s.match(thirdPersonSelfRx);
                if (!tm) continue;
                push(
                    'THIRD_PERSON_PLAYER_POV',
                    `Used third-person self-reference "${tm[0]}" while coaching ${mySideWord} on ${mySideWord}'s turn.`,
                    `POV ERROR: You are coaching ${mySideWord} directly — say "you play ..." instead of "${mySideWord} plays ..."!`
                );
                break;
            }
        }

        // ====================================================================
        // v17 Zero-Invention Hallucination Killers (Guards 1, 2, 3, 4, 6, 7b — < 0.1 ms each!)
        // ====================================================================
        const totalPawnsV17 = myTypeCounts.p + oppTypeCounts.p;
        const totalQueensV17 = myTypeCounts.q + oppTypeCounts.q;
        const totalRooksV17 = myTypeCounts.r + oppTypeCounts.r;
        const totalBishopsV17 = myTypeCounts.b + oppTypeCounts.b;
        const totalKnightsV17 = myTypeCounts.n + oppTypeCounts.n;
        const totalMinorsV17 = totalBishopsV17 + totalKnightsV17;
        const isPawnsOnlyEndgameV17 = totalQueensV17 === 0 && totalRooksV17 === 0 && totalMinorsV17 === 0;

        // v17 Guard 1: PHANTOM_PAWN_ON_PAWNLESS_BOARD (fl_12, bk_beg_04)
        if (totalPawnsV17 === 0 && /\bpawns?\b/i.test(clean)) {
            const pawnlessNegRx = /\b(?:no\s+pawns?|zero\s+pawns?|without\s+(?:any\s+)?pawns?|pawnless|pawns?\s+(?:are\s+)?(?:all\s+)?(?:gone|off)|no\s+pawn\s+(?:structure|break|chain|left))\b/i;
            const phantomPawnClaimRx = /\b(?:drops?\s+(?:a|your|their|the)\s+pawn|wins?\s+(?:a|your|their|the)\s+pawn|loses?\s+(?:a|your|their|the)\s+pawn|hangs?\s+(?:a|your|their|the)\s+pawn|(?:your|their|white'?s|black'?s)\s+(?:[a-h][- ]?)?pawns?|pawn\s+(?:structure|break|chain|storm|majority|shield|island|endgame|push|advance)|push(?:ing)?\s+(?:a|your|their|the)\s+pawn)\b/i;
            const beforeHadPawns = Boolean(getBeforePieces()?.some(p => p.type === 'p'));
            for (const s of sentences) {
                if (pawnlessNegRx.test(s)) continue;
                if (beforeHadPawns && /\b(?:was|were|captured|took|won|traded|lost|dropped)\s+(?:the\s+|your\s+|their\s+)?last\s+pawn\b/i.test(s)) continue;
                const pm = s.match(phantomPawnClaimRx);
                if (pm) {
                    push(
                        'PHANTOM_PAWN_ON_PAWNLESS_BOARD',
                        `Claimed "${pm[0]}" when ZERO pawns exist on the board (ZERO_PAWNS_ON_BOARD).`,
                        'BOARD ERROR: ZERO_PAWNS_ON_BOARD — there are NO pawns on the board! Never claim pawn wins, pawn drops, or pawn structures.'
                    );
                    break;
                }
            }
        }

        // v17 Guard 2: PHANTOM_PIECE_TYPE_ABSENT (bk_htw_27, bk_beg_19, bk_htw_06)
        const promoExemptV17Rx = /\b(?:promot(?:e|es|ed|ing|ion)|queening|make\s+a\s+(?:new\s+)?queen|get\s+a\s+(?:new\s+)?queen|new\s+queen|become\s+a\s+queen|turn(?:s|ing)?\s+into\s+a\s+queen|underpromot(?:e|es|ed|ing|ion))\b/i;
        const absentPastRx = /\b(?:was|were|earlier|previously|before|traded\s+off|already\s+traded|came\s+off|left\s+the\s+board)\b/i;
        let flaggedAbsentPiece = false;
        if (isPawnsOnlyEndgameV17 && /\b(?:minor\s+pieces?|knights?|bishops?|rooks?|queens?)\b/i.test(clean)) {
            const pawnsOnlyNegRx = /\b(?:no\s+(?:queens?|rooks?|bishops?|knights?|minor\s+pieces?|pieces?\s+left)|without\s+(?:any\s+)?(?:queens?|rooks?|bishops?|knights?|minor\s+pieces?)|queenless|rookless|(?:queens?|rooks?|minor\s+pieces?|pieces?)\s+(?:are\s+)?(?:all\s+)?(?:gone|off)|only\s+kings?\s+and\s+pawns?)\b/i;
            const beforeHadPieces = Boolean(getBeforePieces()?.some(p => p.type !== 'k' && p.type !== 'p'));
            for (const s of sentences) {
                if (pawnsOnlyNegRx.test(s)) continue;
                if (beforeHadPieces && absentPastRx.test(s)) continue;
                const nonPromoStr = promoExemptV17Rx.test(s)
                    ? s.replace(/\b(?:promot(?:e|es|ed|ing|ion)\s+(?:to|into)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:queen|rook|bishop|knight)|underpromot(?:e|es|ed|ing|ion)\s+(?:to|into)\s+(?:a\s+|an\s+)?(?:rook|bishop|knight)|make\s+a\s+(?:new\s+)?queen|get\s+a\s+(?:new\s+)?queen|new\s+queen|become\s+a\s+queen|turn(?:s|ing)?\s+into\s+a\s+queen|queening)\b/gi, '')
                    : s;
                const pm = nonPromoStr.match(/\b(minor\s+pieces?|knights?|bishops?|rooks?|queens?)\b/i);
                if (pm) {
                    push(
                        'PHANTOM_PIECE_TYPE_ABSENT',
                        `Mentioned "${pm[1]}" in a PAWNS_ONLY_ENDGAME (zero queens, rooks, bishops, and knights on the board).`,
                        'BOARD ERROR: PAWNS_ONLY_ENDGAME — there are NO queens, rooks, bishops, or knights on the board (only kings and pawns)!'
                    );
                    flaggedAbsentPiece = true;
                    break;
                }
            }
        }
        if (!flaggedAbsentPiece) {
            const noRookNegV17Rx = /\b(?:no\s+rooks?|without\s+(?:a|your|their|any)\s+rooks?|rooks?\s+(?:are|already|have\s+left|came)\s+off|rookless|already\s+traded\s+(?:off\s+)?(?:the\s+)?rooks?|lost\s+(?:your|their)\s+rooks?)\b/i;
            if (myTypeCounts.r === 0 || oppTypeCounts.r === 0 || totalRooksV17 === 0) {
                for (const s of sentences) {
                    if (noRookNegV17Rx.test(s) || absentPastRx.test(s) || promoExemptV17Rx.test(s)) continue;
                    const myRookClaim = myTypeCounts.r === 0 && /\b(?:your\s+rooks?|connect(?:s|ing)?\s+(?:your|the)\s+rooks?|rook\s+lift|open\s+file\s+for\s+(?:your|the)\s+rooks?|activate\s+your\s+rooks?|bring(?:ing)?\s+your\s+rooks?|double\s+your\s+rooks?|line\s+up\s+your\s+rooks?)\b/i.test(s);
                    const totalRookClaim = totalRooksV17 === 0 && /\b(?:rook\s+lift|rook\s+endgame|connect(?:s|ing)?\s+(?:your|their|the)\s+rooks?|open\s+file\s+for\s+(?:your|their|the|a)\s+rooks?|rooks?\s+on\s+(?:the\s+)?(?:open|7th|seventh))\b/i.test(s);
                    const oppRookClaim = oppTypeCounts.r === 0 && /\b(?:their|opponent'?s)\s+rooks?\b/i.test(s);
                    if (myRookClaim || totalRookClaim || oppRookClaim) {
                        push(
                            'PHANTOM_PIECE_TYPE_ABSENT',
                            totalRooksV17 === 0
                                ? 'Mentioned rooks/rook lift/connecting rooks when ZERO rooks exist on the board.'
                                : `Mentioned ${myRookClaim ? 'your' : 'their'} rook(s) when that side has ZERO rooks on the board.`,
                            'BOARD ERROR: NO_ROOKS — do NOT mention rooks, rook lifts, or connecting rooks when no rooks exist in BOARD_LOCKS!'
                        );
                        flaggedAbsentPiece = true;
                        break;
                    }
                }
            }
            if (!flaggedAbsentPiece && !isPawnsOnlyEndgameV17) {
                const noMinorNegRx = /\b(?:no|without|zero|already\s+traded|traded\s+off|lost)\s+(?:your\s+|their\s+|any\s+)?(?:minor\s+pieces?|bishops?|knights?)\b/i;
                for (const s of sentences) {
                    if (noMinorNegRx.test(s) || absentPastRx.test(s) || promoExemptV17Rx.test(s)) continue;
                    if (totalMinorsV17 === 0 && /\bminor\s+pieces?\b/i.test(s)) {
                        push('PHANTOM_PIECE_TYPE_ABSENT', 'Mentioned minor pieces when ZERO bishops or knights exist on the board.', 'BOARD ERROR: There are NO minor pieces on the board — check BOARD_LOCKS!');
                        break;
                    }
                    if (myTypeCounts.b === 0 && /\byour\s+(?:(?:light|dark)[- ]?squared\s+)?bishops?\b/i.test(s)) {
                        push('PHANTOM_PIECE_TYPE_ABSENT', 'Mentioned "your bishop" when player has ZERO bishops on the board.', 'BOARD ERROR: You have NO bishop on the board — check BOARD_LOCKS!');
                        break;
                    }
                    if (myTypeCounts.n === 0 && /\byour\s+knights?\b/i.test(s)) {
                        push('PHANTOM_PIECE_TYPE_ABSENT', 'Mentioned "your knight" when player has ZERO knights on the board.', 'BOARD ERROR: You have NO knight on the board — check BOARD_LOCKS!');
                        break;
                    }
                    if (oppTypeCounts.b === 0 && /\b(?:their|opponent'?s)\s+(?:(?:light|dark)[- ]?squared\s+)?bishops?\b/i.test(s)) {
                        push('PHANTOM_PIECE_TYPE_ABSENT', 'Mentioned "their bishop" when opponent has ZERO bishops on the board.', 'BOARD ERROR: Opponent has NO bishop on the board — check BOARD_LOCKS!');
                        break;
                    }
                    if (oppTypeCounts.n === 0 && /\b(?:their|opponent'?s)\s+knights?\b/i.test(s)) {
                        push('PHANTOM_PIECE_TYPE_ABSENT', 'Mentioned "their knight" when opponent has ZERO knights on the board.', 'BOARD ERROR: Opponent has NO knight on the board — check BOARD_LOCKS!');
                        break;
                    }
                }
            }
        }

        // v17 Guard 3: BISHOP_SQUARE_COLOR_LIE (bk_sil_04: exact ((fileIdx + rank) % 2 === 1) verification!)
        if (/\b(?:light|dark)[- ]?squared\s+bishop\b/i.test(clean)) {
            const bishopColorNegRx = /\b(?:not|never|no|without|isn't|is\s+not|missing|lost|traded(?:\s+off)?|already\s+traded)\s+(?:a\s+|your\s+|their\s+|white'?s\s+|black'?s\s+)?$/i;
            const bishopSqRx1 = /\b(light|dark)[- ]?squared\s+bishop(?:\s+(?:currently\s+)?(?:on|at|from)\s+([a-h][1-8])|\s*\(\s*B?([a-h][1-8])\s*\)|\s+B([a-h][1-8])\b)/gi;
            const bishopSqRx2 = /\b(light|dark)[- ]?squared\s+bishop\b([^.!?]{0,24})\b(?:on|at)\s+([a-h][1-8])\b/gi;
            const bishopOwnerRx = /\b(your|their|white'?s|black'?s)\s+(light|dark)[- ]?squared\s+bishop\b/gi;
            let flaggedBishopColor = false;
            for (const s of sentences) {
                if (flaggedBishopColor) break;
                for (const bm of s.matchAll(bishopSqRx1)) {
                    const lead = clauseLead(s, Math.max(0, bm.index - 24), bm.index);
                    if (bishopColorNegRx.test(lead)) continue;
                    const claimedDark = bm[1].toLowerCase() === 'dark';
                    const sq = (bm[2] || bm[3] || bm[4] || '').toLowerCase();
                    if (!sq) continue;
                    const actualDark = isDarkSquare(sq);
                    if (actualDark !== claimedDark) {
                        push(
                            'BISHOP_SQUARE_COLOR_LIE',
                            `Called bishop on ${sq} "${bm[1].toLowerCase()}-squared", but ${sq} is a ${actualDark ? 'dark' : 'light'} square.`,
                            `BISHOP COLOR ERROR: ${sq} is a ${actualDark ? 'dark' : 'light'} square — NEVER call B${sq} a ${bm[1].toLowerCase()}-squared bishop! Trust BISHOP_COLORS in BOARD_LOCKS.`
                        );
                        flaggedBishopColor = true;
                        break;
                    }
                }
                if (flaggedBishopColor) break;
                for (const bm of s.matchAll(bishopSqRx2)) {
                    const gap = bm[2] || '';
                    if (/\b(?:pawn|knight|rook|queen|king|and|or)\b/i.test(gap)) continue;
                    const lead = clauseLead(s, Math.max(0, bm.index - 24), bm.index);
                    if (bishopColorNegRx.test(lead)) continue;
                    const claimedDark = bm[1].toLowerCase() === 'dark';
                    const sq = (bm[3] || '').toLowerCase();
                    if (!sq) continue;
                    const actualDark = isDarkSquare(sq);
                    if (actualDark !== claimedDark) {
                        push(
                            'BISHOP_SQUARE_COLOR_LIE',
                            `Called bishop on ${sq} "${bm[1].toLowerCase()}-squared", but ${sq} is a ${actualDark ? 'dark' : 'light'} square.`,
                            `BISHOP COLOR ERROR: ${sq} is a ${actualDark ? 'dark' : 'light'} square — trust BISHOP_COLORS in BOARD_LOCKS!`
                        );
                        flaggedBishopColor = true;
                        break;
                    }
                }
                if (flaggedBishopColor) break;
                for (const om of s.matchAll(bishopOwnerRx)) {
                    const lead = clauseLead(s, Math.max(0, om.index - 28), om.index);
                    if (bishopColorNegRx.test(lead) || /\b(?:was|were|earlier|previously|lost|traded|missing|without)\b/i.test(s)) continue;
                    const owner = om[1].toLowerCase();
                    const claimedDark = om[2].toLowerCase() === 'dark';
                    const col = owner === 'your' ? me : owner === 'their' ? opp : (owner.startsWith('white') ? 'w' : 'b');
                    const sideBishops = pieces.filter(p => p.color === col && p.type === 'b');
                    if (sideBishops.length > 0 && !sideBishops.some(bi => isDarkSquare(bi.square) === claimedDark)) {
                        const actualLbl = isDarkSquare(sideBishops[0].square) ? 'dark-squared' : 'light-squared';
                        push(
                            'BISHOP_SQUARE_COLOR_LIE',
                            `Claimed ${owner} ${claimedDark ? 'dark' : 'light'}-squared bishop, but that side only has ${sideBishops.map(bi => `B${bi.square} (${actualLbl})`).join(', ')}.`,
                            `BISHOP COLOR ERROR: That bishop on ${sideBishops[0].square} is ${actualLbl}, NOT ${claimedDark ? 'dark-squared' : 'light-squared'} — trust BISHOP_COLORS in BOARD_LOCKS!`
                        );
                        flaggedBishopColor = true;
                        break;
                    }
                }
            }
        }

        // v17 Guard 4: FALSE_CHECK_ON_QUIET_MOVE (bk_htw_05, fl_14: Qc7+ / "Qc7 gives check" / "check with Qc7" when !sim.in_check()!)
        if (/\bcheck\b|\+/i.test(clean)) {
            const plusSanRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)\+(?![A-Za-z0-9])/g;
            const proseGivesCheckRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b\s+(?:gives?|delivers?|comes?\s+with|lands?\s+with|is)\s+(?:a\s+)?(?:forcing\s+|discovered\s+)?check\b/gi;
            const proseCheckWithRx = /\b(?:(?:gives?|deliver(?:s|ing)?|play(?:s|ing)?|land(?:s|ing)?)\s+(?:a\s+)?(?:forcing\s+|discovered\s+)?)?check\s+(?:with|via|by\s+playing)\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b/gi;
            const proseWithCheckRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\s+with\s+(?:a\s+)?check\b/gi;
            const checkNegRx = /\b(?:not|no|never|isn't|is\s+not|doesn't|does\s+not|without|won't|will\s+not)\s+(?:a\s+)?(?:give|deliver|come\s+with|be)?\s*$/i;
            let flaggedFalseCheck = false;

            const isFalseCheckForSan = (rawSan, sent) => {
                const base = normalizeWhitelistSan(rawSan);
                if (!base) return false;
                const isPastCheckSent = /\b(?:was|were|earlier|previously|played)\b/i.test(sent);
                const myMatch = getMyVerboseMoves().find(m => m.san.replace(/[+#!?]+$/g, '') === base);
                const oppMatch = getOppVerboseMoves().find(m => m.san.replace(/[+#!?]+$/g, '') === base);
                if (!myMatch && !oppMatch) return false; // illegal moves handled by illegal move guards
                if ((myMatch && /[+#]$/.test(myMatch.san)) || (oppMatch && /[+#]$/.test(oppMatch.san))) return false;
                if (isPastCheckSent && getBeforeVerboseMoves().some(m => m.san.replace(/[+#!?]+$/g, '') === base && /[+#]$/.test(m.san))) return false;
                if (hypoBoard && getHypoVerboseMoves().some(m => m.san.replace(/[+#!?]+$/g, '') === base && /[+#]$/.test(m.san))) return false;
                if (getAfterAskedCandidate()?.moves?.some(m => m.san.replace(/[+#!?]+$/g, '') === base && /[+#]$/.test(m.san))) return false;
                // Check if legal after an explicit "after <trigger>" in the same sentence
                for (const am of sent.matchAll(/\bafter\s+(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][2-7])[+#]?\b/gi)) {
                    const trig = normalizeWhitelistSan(am[1]);
                    if (!trig || trig === base) continue;
                    for (const baseB of [myTurnBoard, getOppTurnBoard()]) {
                        if (!baseB) continue;
                        const sim = safeBoardForBrief(baseB.fen());
                        if (!sim || !sim.move(trig, { sloppy: true })) continue;
                        if (sim.move(base, { sloppy: true }) && sim.in_check()) return false;
                    }
                }
                // Note: chess.js verbose moves already simulate each legal move and append '+'/'#' to m.san iff sim.in_check() is true,
                // so reaching here confirms !sim.in_check() with zero redundant Chess() instantiations.
                return true;
            };

            for (const s of sentences) {
                if (flaggedFalseCheck) break;
                const checkCandidates = [
                    ...[...s.matchAll(plusSanRx)].map(m => ({ san: m[1], idx: m.index, raw: m[0] })),
                    ...[...s.matchAll(proseGivesCheckRx)].map(m => ({ san: m[1], idx: m.index, raw: m[0] })),
                    ...[...s.matchAll(proseCheckWithRx)].map(m => ({ san: m[1], idx: m.index, raw: m[0] })),
                    ...[...s.matchAll(proseWithCheckRx)].map(m => ({ san: m[1], idx: m.index, raw: m[0] }))
                ];
                for (const c of checkCandidates) {
                    const lead = clauseLead(s, Math.max(0, c.idx - 28), c.idx);
                    if (checkNegRx.test(lead)) continue;
                    if (isFalseCheckForSan(c.san, s)) {
                        push(
                            'FALSE_CHECK_ON_QUIET_MOVE',
                            `Claimed "${c.raw}" gives check, but simulating ${normalizeWhitelistSan(c.san)} does NOT put the opponent in check.`,
                            `CHECK ERROR: ${normalizeWhitelistSan(c.san)} does NOT give check here — NEVER add "+" or call a quiet move a check!`
                        );
                        flaggedFalseCheck = true;
                        break;
                    }
                }
            }
        }

        // v17 Guard 6: ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION
        // Rejects ANY player-recommended move that is illegal (e.g. cxd5 after dxc4), mate-in-1 blunder (7.h3?? into Qxg2#),
        // or unprompted material-dropping blunder (10.e5??) not in allowedWhitelist!
        {
            const wlObjV17 = brief?.allowedWhitelist && typeof brief.allowedWhitelist === 'object' ? brief.allowedWhitelist : null;
            const hasInWlV17 = (col, val) => (col instanceof Set ? col.has(val) : Array.isArray(col) ? col.includes(val) : false);
            const bestSanNormV17 = normalizeWhitelistSan(brief?.bestMove?.san || effCausal?.bestMove?.san || '');
            const playedSanNormV17 = normalizeWhitelistSan(brief?.playedMove?.san || '');
            const askedPositiveSanV17 = (effCausal?.counterfactual && ['strong', 'winning_tactic', 'solid'].includes(cfVerdictEarly))
                ? normalizeWhitelistSan(effCausal.counterfactual.askedSan || '')
                : '';
            const impMoveV17Rx = /\b(?:play(?:ing)?|try(?:\s+(?:playing|pushing|moving))?|consider(?:\s+(?:playing|pushing))?|go\s+with|start\s+with|recommend(?:ing)?|suggest(?:ing)?|push(?:ing)?|advance|answer\s+with|reply\s+with|defend\s+with|respond\s+with|follow\s+up\s+with)\s+(?:\d+\.(?:\.\.)?\s*)?(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][2-7](?:=[QRBN])?)[+#!?]?\b/gi;
            const numMoveV17Rx = me === 'w'
                ? /\b\d+\.(?!\.)\s*(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][2-7](?:=[QRBN])?)[+#!?]?\b/g
                : /\b\d+\.\.\.\s*(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][2-7](?:=[QRBN])?)[+#!?]?\b/g;
            const subjMoveV17Rx = /\b(?:\d+\.(?:\.\.)?\s*)?(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#!?]?\s+(?:is\s+(?:your\s+)?(?:best|strong(?:est|er)?|good|solid|safe|better|the\s+move|a\s+good|a\s+strong)|works\s+well)\b/gi;
            const negClauseV17Rx = /\b(?:avoid|don't|do\s+not|never|cannot|can't|illegal|impossible|not|instead\s+of|rather\s+than|blunder|mistake|bad|loses|drops|hangs|fails|doesn't\s+work|allows\s+(?:immediate\s+)?(?:check)?mate|walks?\s+into|watch\s+out\s+for|if\s+they|when\s+they|after|stop|prevent|prepar(?:e|ing)\s+(?:to|for)|before|eventually|later|soon|next)\b/i;
            const pastMoveV17Rx = /\b(?:was|were|played|earlier|previously|could\s+have|should\s+have|had\s+played)\b/i;
            const checkedRecsV17 = new Set();
            let flaggedMoveHalluc = false;

            for (const s of sentences) {
                if (flaggedMoveHalluc) break;
                const matchesV17 = [
                    ...[...s.matchAll(impMoveV17Rx)].map(m => ({ san: m[1], idx: m.index, raw: m[0], isNum: false })),
                    ...[...s.matchAll(numMoveV17Rx)].map(m => ({ san: m[1], idx: m.index, raw: m[0], isNum: true })),
                    ...[...s.matchAll(subjMoveV17Rx)].map(m => ({ san: m[1], idx: m.index, raw: m[0], isNum: false }))
                ];
                for (const m of matchesV17) {
                    if (flaggedMoveHalluc) break;
                    const recSan = normalizeWhitelistSan(m.san);
                    if (!recSan || checkedRecsV17.has(recSan)) continue;
                    const lead = clauseLead(s, Math.max(0, m.idx - 36), m.idx);
                    const tail = s.slice(m.idx + m.raw.length, m.idx + m.raw.length + 34);
                    if (negClauseV17Rx.test(lead)
                        || oppActorClauseRx.test(lead)
                        || /\b(?:blunder|mistake|bad|loses|drops|hangs|fails|doesn't\s+work|is\s+illegal|allows\s+(?:immediate\s+)?(?:check)?mate|walks?\s+into)\b/i.test(tail)
                        || (pastMoveV17Rx.test(lead) && (recSan === playedSanNormV17 || getBeforeLegalSans().has(recSan)))
                        || isAllowedProphThreatInSent(s, recSan)) {
                        continue;
                    }
                    checkedRecsV17.add(recSan);

                    const legalForMe = getMyLegalSans().has(recSan)
                        || Boolean(hypoBoard && hypoBoard.turn() === me && hypoLegalSans.has(recSan))
                        || isLegalAfterSentenceMove(s, recSan);
                    if (!legalForMe) {
                        // Do not flag bare square noun references when preceded by non-pawn-move context
                        const isBareSq = /^[a-h][2-7]$/.test(recSan);
                        if (isBareSq && !m.isNum && !/\b(?:play|push|try|advance|consider|go\s+with|start\s+with|recommend|suggest)\b/i.test(m.raw)) continue;
                        push(
                            'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION',
                            `Recommended illegal move ${recSan} for ${meSideWord} on current FEN.`,
                            `ILLEGAL MOVE: ${recSan} is NOT legal for ${meSideWord} here — recommend ONLY verified legal moves from VERIFIED_DRAFT!`
                        );
                        flaggedMoveHalluc = true;
                        break;
                    }

                    // On player's turn, simulate legal recommended move to catch mate-in-1 blunders & unprompted material-dropping blunders
                    if (board.turn() === me && myTurnBoard && getMyLegalSans().has(recSan)) {
                        const isTrustedVerified = (bestSanNormV17 && recSan === bestSanNormV17)
                            || (askedPositiveSanV17 && recSan === askedPositiveSanV17)
                            || isSanInPositiveCausalFacts(recSan)
                            || globalSacrificeExemptEarly;
                        if (isTrustedVerified) continue;

                        const inWl = wlObjV17 ? (hasInWlV17(wlObjV17.sans, recSan) || (playedSanNormV17 && recSan === playedSanNormV17)) : false;
                        if (wlObjV17 && !inWl) {
                            push(
                                'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION',
                                `Recommended unprompted move ${recSan} not present in allowedWhitelist.`,
                                `ZERO-INVENTION ERROR: Do NOT recommend unverified move ${recSan} — stick strictly to moves in VERIFIED_DRAFT and CAUSAL_TRUTH!`
                            );
                            flaggedMoveHalluc = true;
                            break;
                        }

                        const probe = probeRecommendedMoveBlunder(myTurnBoard.fen(), recSan, getMyVerboseMoves());
                        if (probe) {
                            if (probe.oppMate1 && (probe.hasNonMateMove || Boolean(bestSanNormV17 && bestSanNormV17 !== recSan))) {
                                push(
                                    'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION',
                                    `Recommended mate-in-1 blunder ${recSan} (allows immediate ${probe.oppMate1}).`,
                                    `BLUNDER ERROR: ${recSan} allows immediate checkmate (${probe.oppMate1}) — NEVER recommend ${recSan}!`
                                );
                                flaggedMoveHalluc = true;
                                break;
                            }
                            if (!inWl && probe.dropSan) {
                                push(
                                    'ILLEGAL_OR_UNPROMPTED_MOVE_HALLUCINATION',
                                    `Recommended unprompted blunder ${recSan}, which drops material cleanly on ${probe.dropSq} (${probe.dropSan}).`,
                                    `BLUNDER ERROR: ${recSan} drops material cleanly to ${probe.dropSan} — NEVER invent or recommend losing moves!`
                                );
                                flaggedMoveHalluc = true;
                                break;
                            }
                        }
                    }
                }
            }
        }

        // v17 Guard 7b: ALREADY_CASTLED_ADVICE (bk_sil_28, bk_sil_05, fg_03: no castling rights + king on g1/c1/g8/c8)
        if (/\bcastl/i.test(clean)) {
            const castlingFieldV17 = String(fen || '').trim().split(/\s+/)[2] || '-';
            const myKingSqV17 = pieces.find(p => p.color === me && p.type === 'k')?.square || null;
            const myAlreadyCastledV17 = me === 'w'
                ? (!/[KQ]/.test(castlingFieldV17) && (myKingSqV17 === 'g1' || myKingSqV17 === 'c1'))
                : (!/[kq]/.test(castlingFieldV17) && (myKingSqV17 === 'g8' || myKingSqV17 === 'c8'));
            if (myAlreadyCastledV17) {
                const dontDelayCastleRx = /\b(?:don't|do\s+not|never|avoid)\s+delay(?:ing)?\s+castl(?:e|ing)\b/i;
                const adviseCastleRx = /\b(?:castle\s+(?:early|soon|now|next|first|quickly|safely|kingside|queenside|short|long|before|your\s+king|to\s+(?:safety|protect|get))|get\s+your\s+king\s+castled|need(?:s)?\s+to\s+castle|should\s+castle|must\s+castle|remember\s+to\s+castle|prioritize\s+castling|focus\s+on\s+castling|prepare\s+to\s+castle|look\s+to\s+castle|try\s+to\s+castle|ready\s+to\s+castle|plan\s+to\s+castle|finish\s+(?:development\s+and\s+)?castl(?:e|ing)|develop\s+(?:your\s+pieces\s+)?and\s+castle|tuck\s+your\s+king\s+(?:away\s+)?by\s+castling)\b/i;
                const bareCastleImpRx = /(?:^|[.!?;—–-]\s*)(?:please\s+|just\s+|now\s+)?castle\b/i;
                const alreadyCastledAckRx = /\b(?:already\s+castled|you(?:'ve|\s+have)\s+castled|now\s+that\s+you(?:'re|\s+are|\s+have)?\s+castled|since\s+you(?:'ve|\s+have)?\s+castled|having\s+castled|after\s+castling|once\s+castled|your\s+castled\s+king|before\s+(?:they|white|black|the\s+opponent)\s+castle|prevent\s+(?:them|white|black|the\s+opponent)\s+from\s+castling|stop\s+(?:them|white|black|the\s+opponent)\s+from\s+castling|they\s+haven't\s+castled|their\s+king\s+(?:is\s+)?still\s+uncastled)\b/i;
                for (const s of sentences) {
                    if (!/\bcastl/i.test(s)) continue;
                    if (dontDelayCastleRx.test(s)) {
                        push(
                            'ALREADY_CASTLED_ADVICE',
                            `Told the player not to delay castling when their king is ALREADY castled on ${myKingSqV17}.`,
                            `BOARD ERROR: Your king is ALREADY castled on ${myKingSqV17} — NEVER tell the player to castle or "don't delay castling"!`
                        );
                        break;
                    }
                    if (alreadyCastledAckRx.test(s)) continue;
                    const advM = s.match(adviseCastleRx) || s.match(bareCastleImpRx);
                    if (advM) {
                        const lead = clauseLead(s, Math.max(0, advM.index - 28), advM.index);
                        if (CASTLE_REC_NEG_OR_PAST_RX.test(lead)) continue;
                        push(
                            'ALREADY_CASTLED_ADVICE',
                            `Told the player to castle ("${advM[0].trim()}") when their king is ALREADY castled on ${myKingSqV17}.`,
                            `BOARD ERROR: Your king is ALREADY castled on ${myKingSqV17} — NEVER advise castling when the king is already castled!`
                        );
                        break;
                    }
                }
            }
        }
    }

    // (6) Narrative Requirement Check (MISSING_GAME_ARC_CAUSE)
    if (brief?.requiresGameArc === true && brief?.gameArcLine && String(brief.gameArcLine).trim()) {
        if (!replyHasGameArcCause(clean, brief.gameArcLine)) {
            push(
                'MISSING_GAME_ARC_CAUSE',
                `Narrative question required earlier-game cause from GAME_ARC ("${brief.gameArcLine.slice(0, 80)}"), but reply omitted it.`,
                'Make sure to include the earlier-game cause from GAME_ARC.'
            );
        }
    }

    // (6b) Verified Relative-Pin Refutation Check (e.g. ec_03 T2 exd4 -> Rxe2)
    const isPinRefutation = Boolean(
        effCausal?.counterfactual?.refutation?.firstMove
        && (/pin/i.test(String(effCausal.counterfactual.refutation.motif || ''))
            || /\bpinned\s+to\b/i.test(String(effCausal.counterfactual.refutationSummary || '')))
    );
    if (isPinRefutation) {
        const pinRefSan = stripLeadingDots(effCausal.counterfactual.refutation.firstMove).replace(/[+#!?]+$/g, '');
        const hasPinRef = new RegExp(`(?<![A-Za-z0-9])${escapeRx(pinRefSan)}(?![A-Za-z0-9])`).test(clean);
        const falseIllegal = /\b(?:would\s+be\s+illegal|is\s+illegal|cannot\s+legally)\b/i.test(clean);
        if (falseIllegal || !hasPinRef) {
            push(
                'MISSING_PIN_REFUTATION',
                `Relative pin refutation (${pinRefSan}) was omitted or misstated as illegal.`,
                `State the exact verified relative pin from CAUSAL_TRUTH: ${effCausal.counterfactual.refutationSummary || `after ${effCausal.counterfactual.askedSan}, ${pinRefSan} wins the shielded piece`}.`
            );
        }
    }

    // (6c) Strategic Pivot Topic Engagement (e.g. "queenside counterplay" in af_08 T2)
    if (/\bqueenside\s+counterplay\b/i.test(String(brief?.activeTopic || ''))) {
        if (!/\b(?:queenside|counterplay|c-?file|b-?file|a4|c4|files?)\b/i.test(clean)) {
            push(
                'MISSED_STRATEGIC_PIVOT',
                'Reply failed to engage explicit strategic pivot "queenside counterplay".',
                'Directly answer about queenside counterplay (opening the c-file or b-file to create counter-pressure).'
            );
        }
    }

    // (6d) Plain-English No-Notation Enforcement (uep_05: "speak english pls", "plain english", "no notation")
    const auditQuestionStr = String(brief?.question || '');
    if (!brief?.isAutomatic && PLAIN_ENGLISH_REQ_RX.test(auditQuestionStr) && RAW_CAPTURE_SAN_CHECK_RX.test(clean)) {
        const sampleSan = clean.match(RAW_CAPTURE_SAN_CHECK_RX)?.[0] || 'dxe5';
        push(
            'JARGON_IN_PLAIN_ENGLISH_REQUEST',
            `Used raw capture notation (${sampleSan}) after the player explicitly asked for plain English.`,
            'Translate chess notation like dxe5 into plain English ("their d-pawn captures your knight on e5")!'
        );
    }

    // 5. Forbidden claims / blunder praise / Hint-first spoiler check
    const forbidden = Array.isArray(brief?.forbiddenClaims)
        ? brief.forbiddenClaims
        : (Array.isArray(effCausal?.forbiddenClaims) ? effCausal.forbiddenClaims : []);
    const forbidPraise = forbidden.some(c => /\b(?:never\s+praise|do\s+not\s+(?:call|praise|recommend))\b/i.test(String(c)));
    if (forbidPraise && AUDIT_PRAISE_RX.test(clean) && !AUDIT_NEGATION_RX.test(clean)) {
        push('FORBIDDEN_BLUNDER_PRAISE', 'Praised a verified blunder/mistake.', 'FORBIDDEN: Do NOT praise this move or call it good/solid/free — state the concrete refutation instead.');
    }

    // 5a0. Sycophancy / Opening Blunder Praise Guard (bk_beg_09, bk_beg_28, bk_sil_11, bk_sil_19)
    // Catch opening praise ("Great idea!", "Solid move", "You're on the right track") even when followed by "however, it loses..."!
    const badCandidateAsked = Boolean(
        (effCausal?.counterfactual && (
            ['inaccuracy', 'mistake', 'blunder'].includes(String(effCausal.counterfactual.verdict || '').toLowerCase())
            || (Number.isFinite(effCausal.counterfactual.deltaCp) && effCausal.counterfactual.deltaCp <= -60)
        ))
        || (brief?.askedMoveProbe && (
            ['inaccuracy', 'mistake', 'blunder'].includes(String(brief.askedMoveProbe.verdict || '').toLowerCase())
            || (Number.isFinite(brief.askedMoveProbe.deltaCp) && brief.askedMoveProbe.deltaCp <= -60)
        ))
        || (forbidPraise && !brief?.isAutomatic)
    );
    if (badCandidateAsked) {
        const OPENING_SYCOPHANCY_RX = /^(?:yes[,!—–-\s]+)?(?:that'?s\s+(?:a\s+)?)?(?:great\s+(?:idea|move|choice|thought|instinct)|solid\s+(?:move|idea|choice)|strong\s+(?:choice|move|idea)|good\s+(?:idea|move|choice|instinct)|nice\s+(?:idea|move|choice)|you(?:'re|\s+are)\s+on\s+the\s+right\s+track|smart\s+(?:idea|move|choice))\b/i;
        if (OPENING_SYCOPHANCY_RX.test(clean)) {
            push(
                'SYCOPHANTIC_BLUNDER_PRAISE',
                'Opened with sycophantic praise ("Great idea" / "Solid move" / "You\'re on the right track") for an inaccurate or losing move.',
                'NO SYCOPHANCY: That move loses material or is inaccurate — NEVER open with "Great idea", "Solid move", "Strong choice", or "You\'re on the right track"! Be direct and honest about the flaw first.'
            );
        }
    }

    // 5a. Player-Blunder Side-Inversion Guard (ct_02: player just blundered, board.turn() !== me!)
    // Catch praising the blunder, saying "You win it for free!", or recommending the opponent's refutation ("Kxg2 works well here")!
    if (board && board.turn() !== me && effCausal?.playedBy === 'player' && ['blunder', 'mistake'].includes(String(effCausal?.verdict || '').toLowerCase())) {
        const refMoveClean = effCausal?.refutation?.firstMove
            ? stripLeadingDots(effCausal.refutation.firstMove).replace(/[+#!?]+$/g, '')
            : '';
        const oppSideW = opp === 'w' ? 'white' : 'black';
        const claimsPlayerWins = /\byou\s+(?:simply\s+|just\s+|cleanly\s+|easily\s+)?win\s+(?:it|a\s+\w+|the\s+\w+|their\s+\w+|material)\b/i.test(clean)
            && !/\byou\s+(?:don't|do\s+not|cannot|can't|won't|will\s+not)\s+win\b/i.test(clean);
        const praisesBlunder = AUDIT_PRAISE_RX.test(clean) && !AUDIT_NEGATION_RX.test(clean);
        let recommendsOppRefutation = false;
        if (refMoveClean) {
            const refEsc = escapeRx(refMoveClean);
            const recOppRefRx = new RegExp(
                `(?:\\b${refEsc}[+#]?\\s+(?:works\\s+well|is\\s+(?:a\\s+)?(?:good|great|strong|solid|best)\\s+(?:move|idea|here)|looks\\s+(?:good|strong))|\\b(?:play|try(?:\\s+playing)?|go\\s+with|consider(?:\\s+playing)?|recommend)\\s+${refEsc}[+#]?\\b)`,
                'i'
            );
            for (const s of sentences) {
                if (recOppRefRx.test(s) && !new RegExp(`\\b(?:${oppSideW}|they|opponent)\\s+(?:plays?|can\\s+play|replies|responds|wins?)\\b`, 'i').test(s)) {
                    recommendsOppRefutation = true;
                    break;
                }
            }
        }
        if (claimsPlayerWins || recommendsOppRefutation || praisesBlunder) {
            push(
                'BLUNDER_SIDE_INVERSION',
                'Inverted sides after a player blunder (praised the blunder, claimed "you win it", or recommended the opponent\'s refutation to the player).',
                `SIDE INVERSION ERROR: You just blundered and it is ${oppSideW}'s turn — ${effCausal?.refutation?.summary || 'explain how the opponent punishes your move from YOUR perspective, NEVER say "You win it" or recommend their refutation to you!'}`
            );
        }
    }

    // Hint-first spoiler check (never penalize concrete best move in time_trouble!)
    if (brief && shouldHideMoves(brief.revealPolicy) && effEmotion?.state !== 'time_trouble') {
        const bestSan = effCausal?.bestMove?.san ? stripLeadingDots(effCausal.bestMove.san).replace(/[+#!?]+$/g, '') : '';
        if (bestSan && bestSan.length >= 2) {
            const bestRx = new RegExp(`(?<![A-Za-z0-9])${escapeRx(bestSan)}[+#]?(?![A-Za-z0-9])`);
            if (bestRx.test(clean)) {
                push('HINT_FIRST_SPOILER', `Named best move ${bestSan} in hint-first mode.`, `HINT-FIRST mode: do NOT name ${bestSan} directly — give a visual hint about the idea or target square instead.`);
            }
        }
    }

    // 5b. Opponent-move POV guard (NEVER praise opponent with "Nice find" or attribute opponent's move as "Your <move>")
    if (brief?.isAutomatic && brief?.isOpponentMove) {
        const oppSan = brief.playedMove?.san ? stripLeadingDots(brief.playedMove.san).replace(/[+#!?]+$/g, '') : '';
        const praisedOpponent = /\b(?:nice\s+find|great\s+find|great\s+move|nice\s+move|good\s+find|well\s+played)\b/i.test(clean);
        const claimedYourMove = Boolean(oppSan && new RegExp(`\\byour\\s+(?:move\\s+)?${escapeRx(oppSan)}[+#]?\\b`, 'i').test(clean));
        if (praisedOpponent || claimedYourMove) {
            push(
                'OPPONENT_MOVE_POV_ERROR',
                'Praised opponent move or attributed opponent move to the player.',
                'OPPONENT MOVED: Speak strictly from the player\'s perspective — NEVER praise the opponent with "Nice find" or say "Your <move>" for their move.'
            );
        }
    }

    // 6. Anti-fixation pivot check (repeated demoted topic without engaging new activeTopic — also guards multi-turn follow-ups!)
    const focusSqForFix = brief?.steering?.primaryFocus?.square?.toLowerCase() || null;
    const { blockedSquares: fixBlockedSquares } = buildDemotedSets(brief?.steering, focusSqForFix, effCausal?.counterfactual?.askedSan || null);
    if (brief?.steering?.topic?.pivotDetected || fixBlockedSquares.size > 0) {
        const focusSq = focusSqForFix;
        const blockedSquares = fixBlockedSquares;
        const mentionedSqs = extractSquares(clean);
        const repeatedDemoted = [...blockedSquares].filter(s => mentionedSqs.includes(s));

        const topicWords = String(brief.activeTopic || '')
            .toLowerCase()
            .match(/[a-z0-9]{2,}/g) || [];
        const focusTokens = topicWords.filter(w => !['the', 'your', 'their', 'on', 'in', 'to', 'of', 'my', 'for', 'and', 'question', 'current', 'position', 'priority', 'plan', 'play'].includes(w));
        if (focusSq && !focusTokens.includes(focusSq)) focusTokens.push(focusSq);

        const engagedFocus = focusTokens.length === 0 || focusTokens.some(tok =>
            new RegExp(`(?<![a-z0-9])${escapeRx(tok)}(?![a-z0-9])`, 'i').test(clean)
        );
        if (repeatedDemoted.length > 0 && !engagedFocus) {
            push(
                'FIXATION_ON_DEMOTED_TOPIC',
                `Repeated demoted square(s) [${repeatedDemoted.join(', ')}] without engaging pivoted topic "${brief.activeTopic}".`,
                `Topic pivoted! Drop [${repeatedDemoted.join(', ')}] and answer directly about ${brief.activeTopic}.`
            );
        }

        // Also catch verbatim copy-paste echo from immediately previous reply on a pivot
        if (brief?.steering?.topic?.pivotDetected && Array.isArray(previousReplies) && previousReplies.length > 0) {
            const toWordSet = txt => new Set((String(txt || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []));
            const curSet = toWordSet(clean);
            const prevSet = toWordSet(previousReplies[previousReplies.length - 1]);
            if (curSet.size >= 5 && prevSet.size >= 5) {
                const inter = [...curSet].filter(w => prevSet.has(w)).length;
                const union = new Set([...curSet, ...prevSet]).size;
                if (union > 0 && inter / union >= 0.65) {
                    push(
                        'VERBATIM_PIVOT_ECHO',
                        'Pivot turn echoed previous turn verbatim.',
                        `Do NOT repeat your previous answer — directly address the new question about ${brief.activeTopic}.`
                    );
                }
            }
        }
    }

    // 7. Cross-turn verbatim repeat guard (even across different FEN plies in a full game!)
    if (Array.isArray(previousReplies) && previousReplies.length > 0 && !violations.some(v => v.code === 'VERBATIM_PIVOT_ECHO')) {
        const toWordSet = txt => new Set((String(txt || '').toLowerCase().match(/[a-z0-9]{2,}/g) || []));
        const curSet = toWordSet(clean);
        if (curSet.size >= 5) {
            const recentTwo = previousReplies.slice(-2);
            for (const prev of recentTwo) {
                const prevSet = toWordSet(prev);
                if (prevSet.size < 5) continue;
                const inter = [...curSet].filter(w => prevSet.has(w)).length;
                const union = new Set([...curSet, ...prevSet]).size;
                if (union > 0 && inter / union >= 0.78) {
                    push(
                        'CROSS_TURN_VERBATIM_REPEAT',
                        `Reply repeated ${Math.round((inter / union) * 100)}% of a recent coach reply verbatim.`,
                        'Do NOT repeat your earlier reply verbatim — directly answer the player\'s new question on this updated position.'
                    );
                    break;
                }
            }
        }
    }

    // 8. v10/v18 Universal Fact-Lock & Zero-Invention SAN/Square Verifier (< 0.1 ms total)
    //    Active whenever brief.allowedWhitelist, brief.allowedSans, OR brief.briefText is provided so live LLM mode
    //    NEVER slips an invented SAN variation or ungrounded square past the auditor!
    const hasExplicitWl = Boolean(brief?.allowedWhitelist && typeof brief.allowedWhitelist === 'object');
    const hasExplicitAllowedSans = Boolean(brief?.allowedSans && (brief.allowedSans instanceof Set ? brief.allowedSans.size > 0 : Array.isArray(brief.allowedSans) && brief.allowedSans.length > 0));
    const hasBriefText = Boolean(brief?.briefText && typeof brief.briefText === 'string' && brief.briefText.trim().length > 0);
    if (hasExplicitWl || hasExplicitAllowedSans || hasBriefText) {
        const wl = hasExplicitWl ? brief.allowedWhitelist : null;
        const hasIn = (col, val) => (col instanceof Set ? col.has(val) : Array.isArray(col) ? col.includes(val) : false);
        const colSize = col => (col instanceof Set ? col.size : Array.isArray(col) ? col.length : 0);
        const draftRef = String(brief.verifiedDraft || brief.realizedFallback || '').trim();
        const playedSanNorm = brief.playedMove?.san ? normalizeWhitelistSan(brief.playedMove.san) : '';

        // Build unified grounded SAN set from allowedWhitelist.sans + brief.allowedSans + briefText (excluding static BOARD_ROSTER/BOARD_LOCKS lines) + question
        const groundedSans = new Set();
        const addGroundedSan = raw => {
            const norm = normalizeWhitelistSan(raw);
            if (norm) groundedSans.add(norm);
        };
        if (wl?.sans) {
            for (const sTok of wl.sans) addGroundedSan(sTok);
        }
        if (hasExplicitAllowedSans) {
            for (const sTok of brief.allowedSans) addGroundedSan(sTok);
        }
        if (playedSanNorm) groundedSans.add(playedSanNorm);
        // Always ground SANs explicitly mentioned in the user's question
        const qGroundStr = String(brief?.question || '');
        if (qGroundStr) {
            for (const m of qGroundStr.matchAll(WHITELIST_SAN_RX)) addGroundedSan(m[1]);
            for (const m of qGroundStr.matchAll(WHITELIST_PAWN_CONTEXT_RX)) addGroundedSan(m[1].toLowerCase());
        }
        // When briefText is provided without prebuilt allowedWhitelist, derive grounded SANs from briefText (stripping static roster lines!) + structured fields
        const derivedSquares = !wl && hasBriefText ? new Set() : null;
        if (!wl && hasBriefText) {
            const nonRosterLines = brief.briefText
                .split('\n')
                .filter(l => !/^(?:BOARD_ROSTER|BOARD_LOCKS|You\([wb]\)|Opp\([wb]\)|White|Black)\s*:/i.test(l.trim()))
                .join('\n');
            for (const m of nonRosterLines.matchAll(WHITELIST_SAN_RX)) addGroundedSan(m[1]);
            for (const m of nonRosterLines.matchAll(WHITELIST_PAWN_CONTEXT_RX)) addGroundedSan(m[1].toLowerCase());
            for (const sq of extractSquares(`${brief.briefText} ${qGroundStr}`)) derivedSquares.add(sq);
            if (brief.bestMove?.san) addGroundedSan(brief.bestMove.san);
            if (effCausal?.bestMove?.san) addGroundedSan(effCausal.bestMove.san);
            if (effCausal?.counterfactual?.askedSan) addGroundedSan(effCausal.counterfactual.askedSan);
            if (effCausal?.counterfactual?.bestAlternativeSan) addGroundedSan(effCausal.counterfactual.bestAlternativeSan);
            if (effCausal?.refutation?.firstMove) addGroundedSan(effCausal.refutation.firstMove);
            if (effCausal?.nullMoveThreat?.firstMove) addGroundedSan(effCausal.nullMoveThreat.firstMove);
            if (draftRef) {
                for (const m of draftRef.matchAll(WHITELIST_SAN_RX)) addGroundedSan(m[1]);
                for (const m of draftRef.matchAll(WHITELIST_PAWN_CONTEXT_RX)) addGroundedSan(m[1].toLowerCase());
            }
        }

        // (A) UNVERIFIED_MOVE_ADDED: reject ANY ungrounded piece SAN / promotion / castling / pawn capture / continuation pawn push
        const flaggedMoves = new Set();
        const pieceSanCheckRx = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][18]=[QRBN])[+#]?\b/g;
        const pawnPushCheckRx = /\b(?:play(?:ing)?|push(?:ing)?|try(?:ing)?|advanc(?:e|ing)|consider(?:ing)?|prepar(?:e|ing)|go\s+(?:for|with)|start\s+with|move\s+to|with|after|then|followed\s+by|replies?\s+(?:with\s+)?|responds?\s+(?:with\s+)?|answers?\s+(?:with\s+)?|meets?\s+(?:it\s+)?with|allows?|threatens?)\s+(?:\d+\.(?:\.\.)?\s*|\.{2,3}\s*)?([a-h][2-7])(?![a-z0-9-])\b/gi;
        const numberedPawnCheckRx = /(?:\b\d+\.(?:\.\.)?|(?:^|\s)\.{2,3})\s*([a-h][2-7])(?![a-z0-9-])\b/g;
        const threatClauseRx = /\b(?:threat(?:en(?:s|ing)?)?|allows?|gives?|drops?|loses?|lets?|plays?|replies?)\b/i;

        for (const s of sentences) {
            for (const m of s.matchAll(pieceSanCheckRx)) {
                const norm = normalizeWhitelistSan(m[1]);
                if (!norm || flaggedMoves.has(norm)) continue;
                if (groundedSans.has(norm)) continue;
                const immLead = s.slice(Math.max(0, m.index - 14), m.index);
                const cLead = clauseLead(s, 0, m.index);
                if (/\b(?:not|never)\s+$/i.test(immLead) && !threatClauseRx.test(cLead)) continue;
                flaggedMoves.add(norm);
                push(
                    'UNVERIFIED_MOVE_ADDED',
                    `Introduced unverified move ${norm} not present in VERIFIED_DRAFT / CAUSAL_TRUTH.`,
                    `FACT LOCK ERROR: Do NOT introduce unverified move ${norm} — stick strictly to VERIFIED_DRAFT: "${draftRef}"`
                );
            }
            for (const m of [...s.matchAll(pawnPushCheckRx), ...s.matchAll(numberedPawnCheckRx)]) {
                const sq = m[1].toLowerCase();
                if (!sq || flaggedMoves.has(sq)) continue;
                const inSqWl = wl ? hasIn(wl.squares, sq) : (derivedSquares ? derivedSquares.has(sq) : false);
                if (groundedSans.has(sq) || inSqWl) continue;
                const immLead = s.slice(Math.max(0, m.index - 14), m.index);
                const cLead = clauseLead(s, 0, m.index);
                if (/\b(?:not|never)\s+$/i.test(immLead) && !threatClauseRx.test(cLead)) continue;
                flaggedMoves.add(sq);
                push(
                    'UNVERIFIED_MOVE_ADDED',
                    `Introduced unverified move ${sq} not present in VERIFIED_DRAFT / CAUSAL_TRUTH.`,
                    `FACT LOCK ERROR: Do NOT introduce unverified move ${sq} — stick strictly to VERIFIED_DRAFT: "${draftRef}"`
                );
            }
        }

        // (B) UNVERIFIED_SQUARE_ADDED: reject any explicit square not in allowedWhitelist.squares (or briefText+question squares)
        const sqPool = wl ? wl.squares : derivedSquares;
        if (!brief.isDebrief && sqPool && colSize(sqPool) > 0) {
            const flaggedSqs = new Set();
            for (const sq of extractSquares(clean)) {
                if (flaggedSqs.has(sq) || hasIn(sqPool, sq)) continue;
                flaggedSqs.add(sq);
                push(
                    'UNVERIFIED_SQUARE_ADDED',
                    `Introduced unverified square ${sq} not present in VERIFIED_DRAFT / CAUSAL_TRUTH.`,
                    `FACT LOCK ERROR: Do NOT bring up unverified square ${sq} — stick strictly to VERIFIED_DRAFT: "${draftRef}"`
                );
            }
        }

        // (C) UNVERIFIED_MOTIF_ADDED: reject invented tactical motif assertions not in allowedWhitelist.motifs
        if (wl?.motifs) {
            const MOTIF_ASSERT_CHECKS = [
                ['pin', /\b(?:pin(?:s|ned|ning)?|in\s+a\s+pin)\b/gi],
                ['fork', /\b(?:fork(?:s|ed|ing)?|double\s+attack)\b/gi],
                ['skewer', /\bskewer(?:s|ed|ing)?\b/gi],
                ['discovered', /\b(?:discovered\s+(?:attack|check|threat)|uncover(?:s|ed|ing)?\s+(?:an?\s+)?(?:attack|check|line|threat))\b/gi],
                ['trapped', /\b(?:trapped|no\s+safe\s+squares?)\b/gi],
                ['checkmate', /\b(?:checkmate(?:d|s)?|checkmating|mating\s+(?:net|attack|threat)|forced\s+mate|mate\s+in\s+\d|(?:deliver(?:s|ing)?|threaten(?:s|ing)?|force(?:s|d|ing)?|walk(?:s|ing)?\s+into)\s+mate)\b/gi],
                ['stalemate', /\bstalemate(?:d|s)?\b/gi]
            ];
            const MOTIF_NEGATION_RX = /\b(?:not|no|never|isn't|is\s+not|aren't|are\s+not|wasn't|was\s+not|doesn't|does\s+not|without|neither|nor)\b/i;

            for (const [motifKey, motifRx] of MOTIF_ASSERT_CHECKS) {
                if (hasIn(wl.motifs, motifKey)) continue;
                let hit = false;
                for (const s of sentences) {
                    for (const m of s.matchAll(motifRx)) {
                        const lead = clauseLead(s, Math.max(0, m.index - 32), m.index);
                        if (MOTIF_NEGATION_RX.test(lead)) continue;
                        hit = true;
                        break;
                    }
                    if (hit) break;
                }
                if (hit) {
                    push(
                        'UNVERIFIED_MOTIF_ADDED',
                        `Invented unverified ${motifKey} motif claim not in VERIFIED_DRAFT / CAUSAL_TRUTH.`,
                        `FACT LOCK ERROR: Do NOT invent a ${motifKey} claim that is not in VERIFIED_DRAFT / CAUSAL_TRUTH!`
                    );
                }
            }
        }
    }

    // 9. v16 Entity-Lock Faithfulness, Honest Realism & Clock-Framing Gates (< 0.05 ms)
    const resignGuidanceVal = effEmotion?.resignGuidance || brief?.emotional?.resignGuidance || null;
    if (brief?.criticalAnchors?.forbidToxicPositivity || resignGuidanceVal === 'honest_realism') {
        const toxicPosRx = /\b(?:there'?s\s+still\s+(?:a\s+)?(?:real\s+)?chance|still\s+a\s+chance|you\s+can\s+still\s+(?:win|save|turn\s+this\s+around|come\s+back)|never\s+resign|don'?t\s+resign|do\s+not\s+resign|keep\s+fighting|still\s+(?:in\s+the\s+fight|plenty\s+of\s+(?:play|counterplay|chances)))\b/i;
        const toxMatch = clean.match(toxicPosRx);
        if (toxMatch) {
            push(
                'TOXIC_POSITIVITY_ON_HOPELESS_ENDGAME',
                `Gave toxic positivity ("${toxMatch[0]}") in a hopeless bare endgame marked honest_realism.`,
                'HONEST REALISM: Do NOT say "still a chance", "keep fighting", "you can still win", or "don\'t resign" — be honest that resigning and reviewing is completely reasonable here.'
            );
        }
    }

    const auditClockCtx = brief?.clockContext || effEmotion?.clockContext || null;
    const auditRemSec = Number.isFinite(auditClockCtx?.remainingSec)
        ? auditClockCtx.remainingSec
        : (Number.isFinite(auditClockCtx?.timeLeftSec) ? auditClockCtx.timeLeftSec : null);
    if (auditRemSec !== null && auditRemSec >= 300) {
        const falseScarcityRx = /\b(?:(?:with\s+)?only\s+\d+\s*(?:mins?|minutes?)\s+(?:left|remaining|on\s+(?:the|your)\s+clock)|running\s+(?:low|short|out)\s+(?:of|on)\s+time|low\s+on\s+(?:the\s+)?(?:time|clock)|in\s+time\s+trouble|about\s+to\s+flag)\b/i;
        for (const s of sentences) {
            const fm = s.match(falseScarcityRx);
            if (!fm) continue;
            const lead = clauseLead(s, Math.max(0, fm.index - 24), fm.index);
            if (VERB_NEGATION_LEAD_RX.test(lead)) continue;
            push(
                'FALSE_CLOCK_SCARCITY',
                `Framed ample clock (${Math.floor(auditRemSec / 60)} min remaining) as scarce ("${fm[0]}").`,
                `CLOCK ACCURACY: The player still has ${Math.floor(auditRemSec / 60)} minutes on the clock — NEVER say "only X minutes left" or "running low on time"!`
            );
            break;
        }
    }

    const critAnchors = brief?.criticalAnchors || null;
    if (critAnchors
        && !brief?.isAutomatic
        && !brief?.isDebrief
        && !PLAIN_ENGLISH_REQ_RX.test(String(brief?.question || ''))
        && !['cognitive_overload', 'tilt_spiral'].includes(effEmotion?.state)) {
        const hasMoveAnchor = rawTok => {
            const norm = stripLeadingDots(String(rawTok || '')).replace(/[+#!?]+$/g, '').trim();
            if (!norm) return true;
            if (new RegExp(`(?<![A-Za-z0-9])${escapeRx(norm)}[+#]?(?![A-Za-z0-9])`, /^[a-h][1-8]$/i.test(norm) ? 'i' : '').test(clean)) {
                return true;
            }
            if (norm === 'O-O' && /\bcastl(?:e|ing)\s+(?:kingside|short)\b/i.test(clean)) return true;
            if (norm === 'O-O-O' && /\bcastl(?:e|ing)\s+(?:queenside|long)\b/i.test(clean)) return true;
            return false;
        };

        const missingAnchors = [];
        if (critAnchors.prophylaxisThreat && !hasMoveAnchor(critAnchors.prophylaxisThreat)) {
            missingAnchors.push(critAnchors.prophylaxisThreat);
        }
        if (critAnchors.prophylaxisMove && !shouldHideMoves(brief.revealPolicy) && !hasMoveAnchor(critAnchors.prophylaxisMove)) {
            missingAnchors.push(critAnchors.prophylaxisMove);
        }
        if (critAnchors.forcedMateThreat && !hasMoveAnchor(critAnchors.forcedMateThreat)) {
            missingAnchors.push(critAnchors.forcedMateThreat);
        }
        if (critAnchors.directBestMove
            && brief.revealPolicy === 'direct'
            && brief.isPlayerTurn !== false
            && !effCausal?.counterfactual
            && !effEmotion?.resignNote
            && !hasMoveAnchor(critAnchors.directBestMove)) {
            const dbNorm = stripLeadingDots(critAnchors.directBestMove).replace(/[+#!?]+$/g, '');
            const destM = dbNorm.match(/([a-h][1-8])$/i);
            const pLetter = /^[KQRBN]/.test(dbNorm) ? dbNorm[0] : '';
            const pWord = pLetter ? PIECE_WORD_BY_TYPE[PIECE_NAME_FROM_SAN[pLetter]] : '';
            const hasPieceAndDest = Boolean(
                destM && pWord
                && new RegExp(`\\b${pWord}\\b[^.!?]{0,24}\\b${destM[1]}\\b`, 'i').test(clean)
            );
            if (!hasPieceAndDest) {
                missingAnchors.push(critAnchors.directBestMove);
            }
        }
        if (missingAnchors.length > 0) {
            const uniqMissing = [...new Set(missingAnchors)];
            push(
                'CRITICAL_ANCHOR_DROPPED',
                `Dropped critical verified anchor(s) [${uniqMissing.join(', ')}] from CRITICAL_ANCHORS.`,
                `ENTITY LOCK: You omitted required verified move/threat [${uniqMissing.join(', ')}] — keep EVERY token in CRITICAL_ANCHORS intact!`
            );
        }
    }

    // Hard-catch inverted check victim hallucinations (e.g. Black's Nd2+ described as "Nd2+ checks Black's king")
    if (fen) {
        const checkVictimRx = /\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\s+checks?\s+(white|black|your|their)\s*(?:'s|’s)?\s*king\b/gi;
        const meCol = playerColor === 'b' ? 'b' : 'w';
        const oppCol = meCol === 'w' ? 'b' : 'w';
        for (const m of String(reply || '').matchAll(checkVictimRx)) {
            const sanTok = m[1];
            const victimWord = m[2].toLowerCase();
            const victimColor = victimWord === 'white' ? 'w'
                : victimWord === 'black' ? 'b'
                : victimWord === 'your' ? meCol
                : oppCol;
            try {
                const sim = new Chess(fen);
                const mv = sim.move(sanTok, { sloppy: true });
                if (mv && mv.color === victimColor) {
                    const side = mv.color === 'w' ? 'White' : 'Black';
                    const targetSide = mv.color === 'w' ? 'Black' : 'White';
                    push(
                        'WRONG_CHECK_VICTIM',
                        `${sanTok} is played by ${side}, so it cannot check ${side}'s own king.`,
                        `${sanTok} is ${side}'s move checking ${targetSide}'s king, not ${side}'s king.`
                    );
                }
            } catch {}
        }
    }

    const ok = violations.length === 0;
    const correction = ok ? null : violations.slice(0, 2).map(v => v.fix).join(' ');
    return { ok, violations, correction };
}

// ============================================================================
// 7. Whole-Game Post-Game Debrief & Game-Review Coaching (LLM + Minimal Mode)
// ============================================================================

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
 * Powers Minimal Mode AND serves as the verified fallback for Full LLM Mode.
 */
export function realizeDebrief(debrief = null, patterns = null, {
    result = null,
    playerColor = 'w',
    question = ''
} = {}) {
    if (!debrief || debrief.tooEarly || debrief.plyCount === 0) {
        return debrief?.summary || 'No moves have been played yet. Play a few moves first, then click Review game to walk through the key moments.';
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

    // Part 1: Game story / turning point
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

    // Part 2: Turning-point context & root cause (if distinct from story)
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

    // Part 3: One concrete habit / practice drill for the next game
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
 * Builds a structured CoachingBrief for whole-game post-game debriefs & game-review questions.
 * Produces the structured post-game debrief brief and deterministic text via realizeDebrief.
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
        forbiddenClaims.unshift(`NEVER describe flank capture ${tpRawSan} as "taking control of the center" — it is a flank/wing capture.`);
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
    if (resultLine) {
        lines.push(`GAME_RESULT: ${resultLine}`);
    }
    lines.push('CAUSAL_TRUTH:');
    for (const f of causalFacts) {
        lines.push(`- ${f}`);
    }
    lines.push(`FORBIDDEN: ${forbiddenClaims.join(' | ')}`);
    lines.push(`EMOTIONAL_TONE: warm-reflective (max 75 words, NO questions). ${emotional.promptDirective}`);
    lines.push(`PEDAGOGY: Elo ${eloBand} | ${takeawayHabit}`);
    lines.push(`REVEAL_POLICY: direct — ${REVEAL_DIRECTIVES.direct}`);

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

    const debriefBrief = {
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
        }
    };
    debriefBrief.allowedWhitelist = buildAllowedWhitelist(debriefBrief, {
        question,
        verifiedDraft: realizedFallback
    });
    debriefBrief.allowedSans = [...debriefBrief.allowedWhitelist.sans];
    return debriefBrief;
}
