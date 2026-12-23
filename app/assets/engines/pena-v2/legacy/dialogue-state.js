// True Multi-Turn Conversational Steering & Anti-Fixation Engine for Pena Coach.
// Enforces topic lock, hint gating, factual lookup bypass, concise acknowledgements,
// clean exhaustion, and restraint (at most one question per turn).
//
// Core guarantees:
//   1. Understands what the player is *actually* asking (piece, square, move, plan, threat,
//      trade, blunder-why, counterfactual, explicit move ask, acknowledgment+pivot, or small talk).
//   2. Maintains a Canonical Claim Ledger per board position so Pena tracks what she already said.
//   3. Enforces the ANTI-FIXATION INVARIANT: once a user acknowledges or pivots to a new topic
//      (e.g. "got it, what about my knight on d7?"), prior claims are demoted and blocked from
//      nagging repeats, while `primaryFocus` locks strictly onto the user's asked piece/plan.
//   4. Cleanly re-surfaces a previously demoted claim when the user explicitly asks about it again.
import { Chess } from '../../libraries/chessjs/chess.js';
import { NAMES, SIDE, allSquares } from '../thought-questions.js';
import { parseQuestionMove } from './questions.js';
import { classifyCoachingQuestion, detectWhyDepth, extractAskedMove } from './why-engine.js';
import { normalizeSpokenChessInput } from './speech-normalize.js';
import { resolveRevealPolicy } from './coaching-policy.js';

const other = c => (c === 'w' ? 'b' : 'w');
const ownerLabel = (color, me) => (color === me ? 'your' : 'their');

const PIECE_WORD_TO_TYPE = Object.freeze({
    pawn: 'p', pawns: 'p',
    knight: 'n', knights: 'n', horse: 'n',
    bishop: 'b', bishops: 'b',
    rook: 'r', rooks: 'r',
    queen: 'q', queens: 'q',
    king: 'k', kings: 'k'
});

const SAN_TOKEN_RX = /(?:\.{1,3})?\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?[!?]{0,2}/g;
const RAW_FEN_RX = /\b(?:[prnbqkPRNBQK1-8]{1,8}\/){7}[prnbqkPRNBQK1-8]{1,8}(?:\s+[wb]\s+(?:[KQkq]{1,4}|-)\s+(?:[a-h][36]|-)(?:\s+\d+\s+\d+)?)?/g;

const ACK_LEAD_RX = /^(?:(?:ah|oh|hmm|well|okay|ok|kk|alright|all\s+right|got\s+it|gotcha|makes\s+sense|that\s+makes\s+sense|fair\s+enough|i\s+see|yeah(?:\s+yeah)?(?:\s+i\s+see(?:\s+that)?)?|yes(?:\s+i\s+see)?|yep|yup|right|true|understood|cool|nice|thanks|thank\s+you|thx|ty|good\s+point|sure|totally|word)[,!.:\s-]*)+/i;
const ACK_ANYWHERE_RX = /\b(?:got\s+it|gotcha|makes\s+sense|fair\s+enough|yeah\s+(?:yeah|i\s+see(?:\s+that)?)|i\s+see\s+that|understood|good\s+point|ok(?:ay)?\s+cool(?:\s+thanks)?)\b/i;
const PIVOT_CUE_RX = /\b(?:what\s+about|how\s+about|moving\s+on|switching\s+to|instead\s+of\s+that|forget\s+(?:that|about)|what\s+else|anything\s+else|and\s+(?:my|the|their)\s+(?:knight|bishop|rook|queen|king|pawn)|now\s+what\s+about|besides\s+that|other\s+than\s+that|leaving\s+[^—–.,;!?]{1,32}\s+aside)\b/i;
const REASK_CUE_RX = /\b(?:go(?:ing)?\s+back\s+to|wait\s+actually|actually\s+(?:about|wait)|back\s+to|revisit|earlier\s+you\s+said|you\s+mentioned|still\s+about|no[,!\s]+but\b|wait[,!\s]+no\b|yeah[,!\s]+but\b|ok(?:ay)?[,!\s]+but\b|i\s+meant\b|that'?s\s+not\s+what\s+i|you\s+didn'?t\s+answer|answer\s+my\s+question)\b/i;
const EXHAUSTION_RX = /\b(?:nothing\s+else|not\s+sure|no\s+idea|i\s+don'?t\s+know|idk|draw(?:ing)?\s+a\s+blank|i(?:'m|\s+am)\s+stuck)\b/i;

const SMALL_TALK_RX = /^(?:hi|hey|hello|yo|sup|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|thanks?(?:\s+a\s+lot|\s+so\s+much|\s+pena)?|thank\s+you(?:\s+pena)?|cool\s+thanks?|awesome|bye|goodbye|see\s+ya|cheers|lol|haha|nice\s+talking)[!.,?\s]*$/i;
const DIRECT_MOVE_ASK_RX = /\b(?:just\s+tell\s+me(?:\s+(?:the|one|a)\s+(?:concrete\s+|exact\s+|single\s+)?(?:best\s+)?move)?|tell\s+me\s+(?:the|one|a)\s+(?:concrete\s+|exact\s+|single\s+)?(?:best\s+)?move|show\s+me\s+(?:the|one|a)\s+(?:concrete\s+|exact\s+|single\s+)?(?:best\s+)?move|(?:just\s+)?give\s+me\s+(?:the|one|a)\s+(?:concrete\s+|exact\s+|single\s+)?(?:best\s+)?(?:move|answer)|what(?:'s|\s+is)\s+(?:the|my)\s+best\s+move|what\s+exact\s+move|reveal\s+the\s+move|spoil\s+it|which\s+exact\s+move)\b/i;
const GAME_REVIEW_RX = /\b(?:review\s+(?:my|the|this)\s+game|post[- ]?game\s+debrief|game\s+debrief|\bdebrief\b|how\s+did\s+i\s+play|biggest\s+mistake|what\s+(?:should|can)\s+i\s+practice|what\s+(?:one\s+)?habit\s+should\s+i\s+(?:practice|work\s+on)|habit\s+to\s+(?:practice|keep\s+sharpening|work\s+on)|where\s+did\s+things\s+go\s+(?:wrong|off\s+the\s+rails)|what\s+worked\s+well\s+in\s+my)\b/i;
const BLUNDER_WHY_RX = /\b(?:why\s+(?:was|is)\s+.*\b(?:blunder|mistake|inaccuracy|bad|wrong|terrible)|why\s+did\s+(?:my\s+)?eval\s+drop|why\s+is\s+that\s+a\s+(?:blunder|mistake|bad\s+move)|what\s+did\s+i\s+miss\b|why\s+bad\b|engine\s+(?:hate|dislike|call\w*\s+.*blunder))\b/i;
const WHY_GOOD_RX = /\b(?:why\s+(?:is|was)\s+.*\b(?:good|strong|winning|great|brilliant|best|working|a\s+fork)|did\s+i\s+just\s+(?:find|fork|win|spot)|is\s+[^?]{1,28}\ba\s+(?:fork|pin|skewer|tactic|mate|checkmate)|does\s+[^?]{1,24}\b(?:work|win|fork)|(?:is|was)\s+(?:the\s+)?[a-h][1-8]\s+fork\b)\b/i;
const COUNTERFACTUAL_RX = /\b(?:what\s+if\s+(?:they|he|she|i|we|white|black|opponent|their\s+\w+|my\s+\w+|the\s+\w+)|what\s+happens\s+(?:if|right\s+after|after)\b|why\s+not\b|why\s+can(?:'t|not)\s+(?:i|they|he|she|white|black|their\s+\w+|my\s+\w+)|why\s+shouldn'?t\s+(?:i|they)|why\s+wouldn'?t\b|what(?:'s|\s+is)\s+wrong\s+with\b|if\s+i\s+ignore\b|what\s+if\s+i\s+ignore)\b/i;
const CANDIDATE_MOVE_CUE_RX = /\b(?:could\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|can\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|should(?:n't|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|if\s+i\s+(?:play|push|take|capture|grab|win|eat|snatch|trade|swap|retreat|move|step|put|castle|sacrifice|check)|how\s+about|what\s+about\s+(?:playing|pushing|moving|putting|taking|capturing|grabbing|winning|eating|snatching|castling|checking|attacking|(?:a\s+)?check\s+(?:on|at|to|from)\s+[a-h][1-8]|the\s+[a-h][1-8]\s+(?:fork|check)|(?:my\s+|the\s+)?(?:king|queen|rook|bishop|knight|horse|pawn)\s+(?:to|onto|into|on)\s+[a-h][1-8])|i(?:'m|\s+am)\s+thinking\s+(?:of|about)|is\s+(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8][+#!?]*|(?:tak(?:e|ing)|captur(?:e|ing)|grab(?:bing)?|win(?:ning)?|eat(?:ing)?|snatch(?:ing)?)\s+(?:the\s+(?:free\s+)?(?:\w+\s+)?)?(?:on\s+)?[a-h][1-8])\s+(?:good|ok|okay|safe|playable|fine|better|bad|strong|winning|working|a\s+fork)|[a-h][1-8]\s+(?:fork|check)\b|fork\s+(?:on|at|with)\s+[a-h][1-8]\b|(?:(?:give|giving|deliver|delivering)\s+(?:a\s+|an\s+)?)?check(?:ing|mate)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(?:queen|rook|bishop|knight|horse|pawn))?\s+(?:on|at|to|from)\s+[a-h][1-8]\b|attack(?:ing)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(?:queen|rook|bishop|knight|horse|pawn))?\s+from\s+[a-h][1-8]\b|mov(?:e|ing)\s+from\s+[a-h][1-8]\s+(?:to|onto|into)\s+[a-h][1-8]\b|(?:king|queen|rook|bishop|knight|horse|pawn)\s+(?:to|onto|into)\s+[a-h][1-8]\b|put(?:ting)?\s+(?:my\s+|the\s+)?(?:king|queen|rook|bishop|knight|horse|pawn)\s+(?:on|onto|at|to)\s+[a-h][1-8]\b|play(?:ing)?|push(?:ing)?|retreat(?:ing)?|step(?:ping)?\s+to|castl(?:e|ing)\s+(?:long|short|queenside|kingside)|(?:(?:my|the)\s+)?(?:queen|rook|bishop|knight|horse|king|pawn)?\s*(?:tak(?:es?|ing)|captur(?:es?|ing)|grab(?:s|bing)?|win(?:s|ning)?|eat(?:s|ing)?|snatch(?:es|ing)?)\s+(?:(?:the|their|that|a)\s+)?(?:(?:free|hanging|undefended|loose|poisoned|extra|enemy)\s+)*(?:(?:\w+\s+)?)?(?:(?:on|at)\s+)?[a-h][1-8])\b/i;
const TRADE_RX = /\b(?:trade|trades|trading|swap|swapping|exchange|simplify|simplifying)\b/i;
const THREAT_RX = /\b(?:threat\w*|in\s+danger|watch\s+out|worry\s+about|hanging|undefended|loose\s+(?:piece|pawn)|what\s+(?:is|are)\s+(?:they|he|she|white|black|opponent)\s+(?:threatening|trying|planning|doing|want\w*|up\s+to)|their\s+threat|their\s+idea)\b/i;
const PLAN_RX = /\b(?:plan|strategy|what\s+should\s+i\s+do|what\s+do\s+i\s+do|how\s+(?:do|can|should|could)\s+i\s+(?:play|continue|proceed|improve|attack|win|defend|handle|exploit|hold|convert|survive|stop|deal\s+with|think\s+about)|what(?:'s|\s+is)\s+the\s+(?:(?:core|main|overall|common)\s+)?(?:idea|theme)|(?:core|main|common)\s+theme\b|what\s+now|where\s+should\s+i\s+(?:play|attack|go)|how\s+to\s+proceed|pawn\s+break|counterplay|queenside|kingside|weak(?:est)?\s+squares?|outposts?|rook\s+lift|endgame|main\s+attack)\b/i;
const WHY_FOLLOWUP_RX = /^(?:wait[,!\s]*)?(?:but\s+)?(?:why|how\s+come|how\s+so|huh|what\s+do\s+you\s+mean)\b|\b(?:still\s+(?:don'?t|do\s+not)\s+(?:get|understand)|dumb\s+it\s+down|explain\s+(?:like|simpler|simply|more|again)|400\s*elo|eli5|i(?:'m|\s+am)\s+confused)\b/i;

const EXPLICIT_RAY_CHECK_RX = /\b(?:does|do|is|are|can)\b[^?!.]{0,45}\b(?:block(?:s|ed|ing)?|obstruct(?:s|ed|ing)?|in\s+the\s+way|in\s+between|standing\s+between|see(?:s|ing)?\s+(?:through|to|the|my|their|[a-h][1-8])|reach(?:es|ing)?\s+(?:through|to|the|my|their|[a-h][1-8])|attack(?:s|ing)?\s+through|clear\s+(?:path|line|ray|diagonal|file|rank)\s+(?:between|from|to)|open\s+(?:diagonal|file|rank|line)\s+between|on\s+the\s+same\s+(?:diagonal|file|rank)|line\s+of\s+sight)\b/i;
const RAY_EXCLUSION_RX = /\b(?:should(?:n't|\s+not)?\s+i|what\s+if\s+i|if\s+i\s+(?:play|push|take|capture|grab|trade|swap|retreat|move|step|put|castle|ignore)|could\s+i|can\s+i\s+(?:play|push|take|capture|grab|trade|swap|retreat|move|step|put|castle|win|defend)|why\s+not\b|how\s+(?:do|can|should|could)\s+i\b|what\s+should\s+i\s+(?:play|do)|is\s+(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])[+#]?\s+(?:good|bad|ok|okay|safe|playable|fine|better|strong|winning|working|free|poisoned|a\s+(?:blunder|mistake|fork|tactic)))\b/i;

const OPPONENT_NARRATIVE_RX = /\b(?:(?:white|black|they|he|she|(?:my\s+|the\s+)?opponent)\s+(?:just\s+)?(?:played|moved|pushed|is\s+pushing|are\s+pushing|opened|checked\s+me|gave\s+check|kicked\s+my|attacked\s+my|threatened|pinned|castled|took|take\s+back|captured|grabbed|went|jumped|dropped|retreated|has\s+(?:a\s+|an\s+|just\s+)?|might\s+(?:just\s+)?|could\s+(?:just\s+)?|may\s+(?:just\s+)?|will\s+(?:just\s+)?|wants?\s+to|is\s+threatening\s+to|is\s+about\s+to)|(?:they|he|she)'ll\s+(?:just\s+)?(?:play|push|take|capture|move|castle|go|attack|trade|check)|(?:after|since|because|now\s+that|once)\s+(?:their|white'?s?|black'?s?|they|he|she|opponent)\b|worried\s+(?:about\s+)?(?:them|they|they'll|white|black|their)|afraid\s+(?:they|they'll|of\s+their)|is\s+pushing\s+[a-h][1-8]\s+toward\s+my|checked\s+me\s+with|kicked\s+my)\b/i;
const PLAYER_PROPOSAL_CLAUSE_RX = /\b(?:should(?:n't|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|could(?:n't|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|can(?:n't|'t|\s+not)?\s+(?:i|(?:my|the)\s+(?:king|queen|rook|bishop|knight|horse|pawn))|if\s+i\s+(?:play|push|take|capture|grab|win|eat|snatch|trade|swap|retreat|move|step|go|put|castle|sacrifice|bring|jump|slide)|what\s+if\s+i\b|what\s+about\b|how\s+about\b|why\s+not\b|why\s+can(?:'t|not)\s+i\b|why\s+shouldn'?t\s+i\b|i(?:'m|\s+am)\s+thinking\s+(?:of|about)|i\s+want\s+to\s+(?:play|push|take|capture|grab|retreat|step|move|put|castle)|did\s+i\s+(?:just\s+)?(?:fork|blunder|miss|play|find|win)|is\s+(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b|is\s+(?:tak(?:e|ing)|captur(?:e|ing)|grab(?:bing)?|win(?:ning)?|eat(?:ing)?|snatch(?:ing)?|push(?:ing)?|play(?:ing)?)\s+(?:the\s+|on\s+|at\s+)?[a-h][1-8][^?!.]{0,28}\b(?:good|bad|ok|okay|safe|playable|fine|better|strong|winning|working|sound|worth|free|poisoned|my\s+real|the\s+best|a\s+(?:mistake|blunder|good|bad|fork|tactic|break))|does\s+(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])\b)\b/i;
const HINT_ONLY_CAVEAT_RX = /\b(?:(?:do not|don't|without|avoid|hide|no)\b[^.!?]*\b(?:moves?|lines?|variations?|spoil\w*|answer)|don'?t\s+(?:spoil|tell\s+me|give\s+(?:me|away))|without\s+(?:spoil\w*|telling\s+me|giving\s+away)|no\s+spoilers?|just\s+(?:give\s+me\s+)?(?:a\s+)?(?:small\s+|quick\s+|little\s+)?(?:hint|nudge|clue)|hint\s+(?:only|please)|give\s+me\s+(?:a\s+)?(?:small\s+|quick\s+|little\s+)?(?:hint|nudge|clue)|what\s+(?:pattern|motif|theme|tactic|idea)\s+should\s+i\s+look\s+for)\b/i;
const PAST_CASTLING_STATE_RX = /\b(?:already\s+castled|(?:both\s+kings?\s+are|kings?\s+are|is|are|was|were|have|has|'ve)\s+(?:both\s+|already\s+)?castled|(?:i|we|they|white|black|both\s+sides?)\s+(?:just\s+|already\s+)?castled|castled\s+(?:now|already|early|kingside|queenside|short|long|on\s+opposite|opposite))\b/i;
const MULTI_MOVE_THEME_RX = /\b(?:(?:core\s+|main\s+|common\s+|overall\s+|underlying\s+|central\s+)?(?:theme|idea|concept|motif|plan|strategy|pattern|purpose|point|setup|formation|scheme)\s+(?:linking|connecting|behind|of|with|in|for)|what\s+(?:links|connects|ties|unites)|how\s+do\s+[^?]{1,40}\s+work\s+together|common\s+thread)\b/i;
const ACTIONABLE_PIECE_ASK_RX = /\b(?:should(?:n't|\s+not)?\s+i|how\s+(?:do|can|should|could)\s+i|where\s+(?:should|do|can|could|does)\s+(?:i|my\s+\w+|it)|what\s+(?:should|can|do)\s+i|do\s+i\s+(?:still\s+)?have\b|can\s+i\b|could\s+i\b|i\s+want\s+to\b|i(?:'d|\s+would)\s+like\s+to\b|tactic\w*|trick\w*|punish\w*|refut\w*|retreat\s+square|escape\s+square|safe\s+square|best\s+square|checkmate|\bmate\b|\bdraw\b|\bsave\b|\btrap\b|\bfork\b|\bskewer\b|\bpin\b|winning\s+(?:shot|move|line|idea)|\bplan\b|pile\s+up|double\s+(?:my\s+|the\s+)?rooks?|activate|reroute|maneuver|exploit|target|attack\s+(?:it|them|the|their))\b/i;

function isMultiMoveThematicQuestion(text = '') {
    if (!text || !MULTI_MOVE_THEME_RX.test(text)) return false;
    const distinctMoves = new Set();
    for (const m of String(text).matchAll(SAN_TOKEN_RX)) {
        const norm = normalizeSan(m[1]);
        if (/^(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?)$/.test(norm)) {
            distinctMoves.add(norm);
        } else if (/^[a-h][1-8]$/.test(norm)) {
            const before = text.slice(Math.max(0, m.index - 18), m.index);
            if (!/\b(?:on|at|from|in|around|near|square|file|rank|diagonal)\s+$/i.test(before)) {
                distinctMoves.add(norm);
            }
        }
    }
    return distinctMoves.size >= 2;
}

export function isExplicitRayCheckQuestion(text = '', { askedMove = null } = {}) {
    if (!text || askedMove) return false;
    if (RAY_EXCLUSION_RX.test(text)) return false;
    if (!EXPLICIT_RAY_CHECK_RX.test(text)) return false;
    const sqCount = extractSquaresFromText(text).length;
    if (sqCount >= 2) return true;
    return sqCount >= 1 && /\b(?:block(?:s|ed|ing)?|obstruct(?:s|ed|ing)?|in\s+the\s+way|in\s+between|attack(?:s|ing)?\s+through)\b/i.test(text);
}

const CASUAL_SLANG_REPLACEMENTS = [
    [/\babt\b/gi, 'about'],
    [/\btho\b/gi, 'though'],
    [/\b(?:thx|tysm|ty)\b/gi, 'thanks'],
    [/\b(?:pls|plz)\b/gi, 'please'],
    [/\bcant\b/gi, "can't"],
    [/\bdont\b/gi, "don't"],
    [/\bwont\b/gi, "won't"],
    [/\bisnt\b/gi, "isn't"],
    [/\bdidnt\b/gi, "didn't"],
    [/\bshouldnt\b/gi, "shouldn't"],
    [/\bwouldnt\b/gi, "wouldn't"],
    [/\bcouldnt\b/gi, "couldn't"],
    [/\b(?:shoud|shld|shud)\b/gi, 'should'],
    [/\b(?:cud|cld)\b/gi, 'could'],
    [/\b(?:wud|wld)\b/gi, 'would'],
    [/\b(?:wat|wut)\b/gi, 'what'],
    [/\bwhos\b/gi, "who's"],
    [/\b(?:knigt|knght|knite)\b/gi, 'knight'],
    [/\b(?:bihsop|bisop|bshop)\b/gi, 'bishop'],
    [/\b(?:qeen|quene|queeen)\b/gi, 'queen'],
    [/\b(?:pwan|panw)\b/gi, 'pawn'],
    [/\b(?:roook|rokk)\b/gi, 'rook'],
    [/\b(?:caslte|castel)\b/gi, 'castle'],
    [/\b(?:chekmate|checkmte)\b/gi, 'checkmate'],
    [/\bblundr\b/gi, 'blunder'],
    [/\bthret\b/gi, 'threat'],
    [/\bpined\b/gi, 'pinned'],
    [/\bforkd\b/gi, 'forked'],
    [/\bsac\b/gi, 'sacrifice'],
    [/\bu\b/gi, 'you'],
    [/\bur\b/gi, 'your'],
    [/\bidk\b/gi, "I don't know"],
    [/\bwanna\b/gi, 'want to'],
    [/\bgonna\b/gi, 'going to'],
    [/\bkk\b/gi, 'okay'],
    [/\byeah\s+yeah\b/gi, 'yeah'],
    [/\bok\s+cool\b/gi, 'okay cool']
];

function normalizeCasualSlang(raw) {
    let out = String(raw || '');
    for (const [rx, rep] of CASUAL_SLANG_REPLACEMENTS) {
        out = out.replace(rx, rep);
    }
    return out.replace(/\s+/g, ' ').trim();
}

function isDarkSquare(square) {
    if (!square || !/^[a-h][1-8]$/i.test(square)) return false;
    const f = square.toLowerCase().charCodeAt(0) - 97;
    const r = Number(square[1]) - 1;
    return (f + r) % 2 === 0;
}

function detectStrategicTheme(text = '') {
    if (!text) return null;
    if (GAME_REVIEW_RX.test(text)) return 'game_review';
    if (/\b(?:endgame\s+transition|head(?:ing|ed)?\s+into\s+(?:an?\s+)?endgame|simplif(?:y|ying)\s+into\s+(?:an?\s+)?endgame|queens?\s+(?:get\s+)?traded[^.!?]{0,28}\bendgame|into\s+an?\s+endgame)\b/i.test(text)) {
        return 'endgame_transition';
    }
    if (/\b(?:weak(?:est)?\s+squares?|holes?\b|outposts?|opponent'?s?\s+weakness(?:es)?|their\s+weak(?:est)?\s+(?:squares?|points?|spots?)|target\s+(?:their\s+)?weak)\b/i.test(text)) {
        return 'weak_squares';
    }
    if (/\b(?:rook\s+lift|bring\s+my\s+rook|open[- ]file\s+rook|rook\s+plan|swing\s+(?:my\s+|the\s+)?rook)\b/i.test(text)) {
        return 'rook_lift';
    }
    if (/\b(?:kingside\s+(?:attack|pawn\s+storm|storm|plan)|pawn\s+storm|after\s+castl(?:ing|e)\s+(?:queenside|long)[^?]{0,40}\battack\b|after\s+castl(?:ing|e)[^?]{0,28}\b(?:main\s+)?attack\b)\b/i.test(text)) {
        return 'kingside_attack';
    }
    if (/\b(?:queenside\s+(?:break|play|counterplay|plan|expansion|attack|majority|pawns?)|my\s+queenside)\b/i.test(text)) {
        return 'queenside_play';
    }
    return null;
}

function resolveCastlingMention(text, fen, beforeFen, playerColor) {
    if (!text || !fen) return null;
    // Skip temporal post-castling premises like "after castling queenside what should my main attack be?"
    // AND past-tense/state descriptions like "Both kings are castled now", "I already castled"
    if (/\b(?:after|once\s+(?:i|we)|when\s+(?:i|we))\s+castl(?:e|ing)\b/i.test(text) || PAST_CASTLING_STATE_RX.test(text)) return null;

    let wantedSans = null;
    if (/\b(?:castl(?:e|ing)\s+(?:long|queenside)|(?:long|queenside)\s+castl(?:e|ing))\b/i.test(text)) {
        wantedSans = ['O-O-O'];
    } else if (/\b(?:castl(?:e|ing)\s+(?:short|kingside)|(?:short|kingside)\s+castl(?:e|ing))\b/i.test(text)) {
        wantedSans = ['O-O'];
    } else if (/\b(?:can|could|should)\s+i\s+castle\b/i.test(text)) {
        wantedSans = ['O-O', 'O-O-O'];
    }
    if (!wantedSans) return null;

    const tryList = [
        { f: fen, scope: 'current' },
        ...(beforeFen ? [{ f: beforeFen, scope: 'before' }] : [])
    ];
    for (const item of tryList) {
        const b = safeBoard(item.f);
        if (!b) continue;
        const legal = b.moves({ verbose: true });
        const hit = legal.find(mv => wantedSans.includes(mv.san) && mv.color === playerColor);
        if (hit) {
            return { move: hit, fen: item.f, scope: item.scope, raw: hit.san };
        }
    }
    return null;
}

function safeBoard(fen) {
    if (!fen || typeof fen !== 'string') return null;
    try {
        const b = new Chess();
        return b.load(fen) ? b : null;
    } catch {
        return null;
    }
}

function positionKey(fen) {
    if (!fen || typeof fen !== 'string') return 'default';
    return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

function cleanText(raw, fen, beforeFen) {
    const stripped = String(raw || '').replace(RAW_FEN_RX, ' ').replace(/\s+/g, ' ').trim();
    if (!stripped) return '';
    const slangCleaned = normalizeCasualSlang(stripped);
    return normalizeSpokenChessInput(slangCleaned, { fen, beforeFen }).text.trim();
}

function normalizeSan(raw) {
    return String(raw || '').replace(/^\.{1,3}/, '').replace(/[+#!?]+$/g, '');
}

function extractSquaresFromText(text) {
    if (!text) return [];
    const found = new Set();
    for (const m of text.matchAll(/(?<![a-z0-9])([a-h][1-8])(?![a-z0-9])/gi)) {
        found.add(m[1].toLowerCase());
    }
    return [...found];
}

// Resolves a specific piece/square referenced by the user (e.g. "my knight on d7", "is my bishop stuck?", "g4 pawn").
function resolvePieceFocus(text, board, playerColor) {
    if (!text || !board) return { focusSquare: null, focusPiece: null, isExplicitPieceOnSq: false };

    const me = playerColor === 'b' ? 'b' : 'w';
    const parseOwner = word => {
        if (!word) return null;
        const w = word.toLowerCase().replace(/^the\s+/, '').trim();
        if (w.startsWith('white')) return 'w';
        if (w.startsWith('black')) return 'b';
        if (w === 'my' || w === 'our') return me;
        if (w === 'their' || w === 'his' || w === 'her' || w.startsWith('opp') || w === 'enemy') return other(me);
        return null;
    };

    // 1. "<owner?> <colored?> <piece> on/at/in <sq>" (e.g. "my knight on d7", "my light-squared bishop on b7", "their queen on h6")
    const rxPieceOnSq = /\b(?:((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?|the|that|this)\s+)?(?:(?:dark|light)(?:[- ]?squared?)?\s+)?(pawn|knight|horse|bishop|rook|queen|king)\s+(?:on|at|in)\s+([a-h][1-8])\b/i;
    const m1 = text.match(rxPieceOnSq);
    if (m1) {
        const explicitOwner = parseOwner(m1[1]);
        const type = PIECE_WORD_TO_TYPE[m1[2].toLowerCase()];
        const square = m1[3].toLowerCase();
        const occ = board.get(square);
        if (occ && occ.type === type && (!explicitOwner || occ.color === explicitOwner)) {
            return {
                focusSquare: square,
                focusPiece: { type: occ.type, color: occ.color, square },
                isExplicitPieceOnSq: true
            };
        }
        // If a placement/movement verb precedes "<piece> on <sq>" and that piece is NOT currently sitting on <sq>
        // (e.g. "Can I put my queen on a8?"), this is a destination move proposal, NOT a standing piece query!
        const beforeM1 = text.slice(Math.max(0, m1.index - 24), m1.index);
        if (/\b(?:put(?:ting)?|plac(?:e|ing)|mov(?:e|ing)|bring(?:ing)?|drop(?:ping)?|send(?:ing)?|slid(?:e|ing)|swing(?:ing)?|jump(?:ing)?|hop(?:ping)?|lift(?:ing)?|rerout(?:e|ing)|retreat(?:ing)?|stick(?:ing)?|park(?:ing)?|try(?:ing)?)\s*$/i.test(beforeM1)) {
            return { focusSquare: square, focusPiece: null, isExplicitPieceOnSq: false };
        }
        return {
            focusSquare: square,
            focusPiece: occ ? { type: occ.type, color: occ.color, square } : (explicitOwner ? { type, color: explicitOwner, square } : null),
            isExplicitPieceOnSq: true
        };
    }

    // 2. "<sq> <piece>" (e.g. "my g4 pawn", "the d7 knight", "their h6 queen")
    const rxSqPiece = /\b(?:((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?|the|that|this)\s+)?([a-h][1-8])\s+(pawn|knight|horse|bishop|rook|queen|king)\b/i;
    const m2 = text.match(rxSqPiece);
    if (m2) {
        const explicitOwner = parseOwner(m2[1]);
        const type = PIECE_WORD_TO_TYPE[m2[3].toLowerCase()];
        const square = m2[2].toLowerCase();
        const occ = board.get(square);
        if (occ && occ.type === type && (!explicitOwner || occ.color === explicitOwner)) {
            return {
                focusSquare: square,
                focusPiece: { type: occ.type, color: occ.color, square },
                isExplicitPieceOnSq: true
            };
        }
        return {
            focusSquare: square,
            focusPiece: occ ? { type: occ.type, color: occ.color, square } : (explicitOwner ? { type, color: explicitOwner, square } : null),
            isExplicitPieceOnSq: true
        };
    }

    // 3. "<owner?> <piece> <sq>" ONLY when that piece is already sitting on <sq> (e.g. "bishop a8", "rook c1")
    const rxPieceSq = /\b(?:((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?|the|that|this)\s+)?(pawn|knight|horse|bishop|rook|queen|king)\s+([a-h][1-8])\b/i;
    const m3 = text.match(rxPieceSq);
    if (m3) {
        const explicitOwner = parseOwner(m3[1]);
        const type = PIECE_WORD_TO_TYPE[m3[2].toLowerCase()];
        const square = m3[3].toLowerCase();
        const occ = board.get(square);
        if (occ && occ.type === type && (!explicitOwner || occ.color === explicitOwner)) {
            return {
                focusSquare: square,
                focusPiece: { type: occ.type, color: occ.color, square },
                isExplicitPieceOnSq: true
            };
        }
    }

    // 3b. Colored bishop ("dark bishop", "dark-squared bishop", "light bishop", "light-squared bishop")
    const rxColoredBishop = /\b(?:((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?|the|that|this)\s+)?(dark|light)(?:[- ]?squared?)?\s+bishop\b/i;
    const mColorB = text.match(rxColoredBishop);
    if (mColorB) {
        const col = parseOwner(mColorB[1]) || me;
        const wantDark = mColorB[2].toLowerCase() === 'dark';
        const hits = allSquares().filter(s => {
            const p = board.get(s);
            return p && p.color === col && p.type === 'b' && isDarkSquare(s) === wantDark;
        });
        if (hits.length >= 1) {
            return {
                focusSquare: hits[0],
                focusPiece: { type: 'b', color: col, square: hits[0], squareColor: wantDark ? 'dark' : 'light' },
                isExplicitPieceOnSq: false
            };
        }
    }

    // 4. "<owner> <piece>" without square (e.g. "is my bishop stuck?", "what about their queen?", "the opponent's rook")
    const rxOwnerPiece = /\b((?:the\s+)?opponent'?s?|my|our|their|his|her|enemy|white'?s?|black'?s?)\s+(knight|horse|bishop|rook|queen|king|pawn)\b/i;
    const m4 = text.match(rxOwnerPiece);
    if (m4) {
        const col = parseOwner(m4[1]);
        const type = PIECE_WORD_TO_TYPE[m4[2].toLowerCase()];
        if (col && type) {
            const hits = allSquares().filter(s => {
                const p = board.get(s);
                return p && p.color === col && p.type === type;
            });
            if (hits.length === 1) {
                return {
                    focusSquare: hits[0],
                    focusPiece: { type, color: col, square: hits[0] },
                    isExplicitPieceOnSq: false
                };
            }
            if (hits.length > 1 && type !== 'p') {
                return {
                    focusSquare: hits[0],
                    focusPiece: { type, color: col, square: hits[0], ambiguousSquares: hits },
                    isExplicitPieceOnSq: false
                };
            }
        }
    }

    // 5. Bare square mention in a status/about question ("what about g4?", "is g2 weak?", "back to g4")
    const rxAboutSq = /\b(?:about|on|to|is|check|save|defend|protect|attack)\s+([a-h][1-8])\b/i;
    const m5 = text.match(rxAboutSq);
    if (m5) {
        const square = m5[1].toLowerCase();
        const occ = board.get(square);
        if (occ) {
            return {
                focusSquare: square,
                focusPiece: { type: occ.type, color: occ.color, square },
                isExplicitPieceOnSq: false
            };
        }
        return { focusSquare: square, focusPiece: null, isExplicitPieceOnSq: false };
    }

    return { focusSquare: null, focusPiece: null, isExplicitPieceOnSq: false };
}

function resolveCaptureMention(text, fen, beforeFen, { focusSquare = null, focusPiece = null, playerColor = 'w' } = {}) {
    if (!text || !fen) return null;
    const rx = /\b(?:(?:my|the)\s+)?(?:(queen|rook|bishop|knight|horse|king|pawn)\s+)?(?:tak(?:es?|ing)|captur(?:es?|ing)|grab(?:s|bing)?|win(?:s|ning)?|snatch(?:es|ing)?|scoop(?:s|ing)?(?:\s+up)?|eat(?:s|ing)?)\s+(?:(?:the|their|his|her|white'?s?|black'?s?|opponent'?s?|enemy|that|this|a|an)\s+)*(?:(?:free|hanging|undefended|unprotected|loose|poisoned|extra|central|center|isolated|passed|backward|weak|trapped|exposed)\s+)*(?:(?:[a-h]-)?(?:pawn|knight|horse|bishop|rook|queen|king)\s+)?(?:(?:on|at)\s+)?([a-h][1-8])(?:\s+(?:pawn|knight|horse|bishop|rook|queen|king))?(?:\s+(with\s+check))?\b/i;
    const m = text.match(rx);
    if (!m) return null;
    const leadPieceWord = m[1]?.toLowerCase() || null;
    const targetSq = m[2].toLowerCase();
    const wantsCheck = Boolean(m[3]);

    // Check if the prompt names an explicit capturing piece (prioritize leading "my queen grab...", "with <SAN>" / "with my queen" over "the pawn on c4"!)
    const withSanPiece = text.match(/\b(?:with|via|by\s+playing)\s+([KQRBN])[a-h]?[1-8]?x?[a-h][1-8]\b/)?.[1]?.toLowerCase() || null;
    const namedPieceWord = leadPieceWord
        || text.match(/\bwith\s+(?:my\s+|the\s+)?(pawn|knight|horse|bishop|rook|queen|king)\b/i)?.[1]?.toLowerCase()
        || text.match(/\bmy\s+(pawn|knight|horse|bishop|rook|queen|king)\b/i)?.[1]?.toLowerCase()
        || null;
    const preferredType = withSanPiece
        || (namedPieceWord ? PIECE_WORD_TO_TYPE[namedPieceWord] : null)
        || (focusPiece?.color === playerColor ? focusPiece.type : null);
    const preferredFrom = focusPiece?.color === playerColor ? focusPiece.square : (focusSquare || null);

    const tryList = [
        { f: fen, scope: 'current' },
        ...(beforeFen ? [{ f: beforeFen, scope: 'before' }] : [])
    ];
    for (const item of tryList) {
        const b = safeBoard(item.f);
        if (!b) continue;
        let candidates = b.moves({ verbose: true }).filter(mv => mv.to === targetSq && mv.captured && mv.color === playerColor);
        if (!candidates.length) continue;
        if (preferredType) {
            const byType = candidates.filter(mv => mv.piece === preferredType);
            if (byType.length) candidates = byType;
        }
        if (wantsCheck) {
            const byCheck = candidates.filter(mv => /[+#]$/.test(mv.san || ''));
            if (byCheck.length) candidates = byCheck;
        }
        if (candidates.length === 1) {
            return {
                move: candidates[0],
                fen: item.f,
                scope: item.scope,
                raw: candidates[0].san
            };
        }
        candidates.sort((a, bMove) => {
            const score = mv => (preferredFrom && mv.from === preferredFrom ? 50 : 0)
                + (preferredType && mv.piece === preferredType ? 40 : 0)
                + (wantsCheck && /[+#]$/.test(mv.san || '') ? 20 : (mv.san.includes('+') ? 4 : 0));
            return score(bMove) - score(a);
        });
        const best = candidates[0];
        return {
            move: best,
            fen: item.f,
            scope: item.scope,
            raw: best.san
        };
    }
    return null;
}

function resolveCheckMoveMention(text, fen, beforeFen, { focusPiece = null, playerColor = 'w' } = {}) {
    if (!text || !fen) return null;
    const rxOnSq = /\b(?:(?:give|giving|deliver|delivering|play|playing|try|trying)\s+(?:a\s+|an\s+)?)?(?:(queen|rook|bishop|knight|horse|pawn)\s+)?check(?:ing|mate)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|pawn))?\s+(?:on|at|to|from)\s+([a-h][1-8])\b/i;
    const rxAttackFromSq = /\b(?:(queen|rook|bishop|knight|horse|pawn)\s+)?attack(?:ing)?(?:\s+(?:them|him|her|white|black|the\s+king|their\s+king))?(?:\s+with\s+(?:my\s+|the\s+)?(queen|rook|bishop|knight|horse|pawn))?\s+from\s+([a-h][1-8])\b/i;
    const rxSqCheck = /\b(?:the\s+|a\s+)?([a-h][1-8])\s+check\b/i;

    let targetSq = null;
    let namedPieceWord = null;
    let isAttackFrom = false;
    const m1 = text.match(rxOnSq);
    if (m1) {
        const before = text.slice(Math.max(0, m1.index - 12), m1.index);
        if (/\bin\s+$/i.test(before)) return null;
        namedPieceWord = (m1[1] || m1[2])?.toLowerCase() || null;
        targetSq = m1[3].toLowerCase();
    } else {
        const mAtk = text.match(rxAttackFromSq);
        if (mAtk) {
            isAttackFrom = true;
            namedPieceWord = (mAtk[1] || mAtk[2])?.toLowerCase() || null;
            targetSq = mAtk[3].toLowerCase();
        } else {
            const m2 = text.match(rxSqCheck);
            if (!m2) return null;
            targetSq = m2[1].toLowerCase();
        }
    }

    const withPieceWord = text.match(/\bwith\s+(?:my\s+|the\s+)?(pawn|knight|horse|bishop|rook|queen)\b/i)?.[1]?.toLowerCase() || null;
    const preferredType = (namedPieceWord ? PIECE_WORD_TO_TYPE[namedPieceWord] : null)
        || (withPieceWord ? PIECE_WORD_TO_TYPE[withPieceWord] : null)
        || null;
    const preferredFrom = focusPiece?.color === playerColor ? focusPiece.square : null;

    const tryList = [
        { f: fen, scope: 'current' },
        ...(beforeFen ? [{ f: beforeFen, scope: 'before' }] : [])
    ];
    for (const item of tryList) {
        const b = safeBoard(item.f);
        if (!b) continue;
        const allToSq = b.moves({ verbose: true }).filter(mv => mv.color === playerColor && mv.to === targetSq);
        let candidates = allToSq.filter(mv => /[+#]$/.test(mv.san || ''));
        if (!candidates.length && isAttackFrom) {
            candidates = allToSq;
        }
        if (!candidates.length) continue;
        if (preferredType) {
            const byType = candidates.filter(mv => mv.piece === preferredType);
            if (byType.length) candidates = byType;
        }
        if (candidates.length > 1 && preferredFrom) {
            const byFrom = candidates.filter(mv => mv.from === preferredFrom);
            if (byFrom.length === 1) candidates = byFrom;
        }
        if (candidates.length >= 1) {
            if (candidates.length > 1) {
                candidates.sort((a, bMove) =>
                    (Number(bMove.san.includes('#')) - Number(a.san.includes('#')))
                    || (Number(bMove.san.includes('+')) - Number(a.san.includes('+')))
                    || (Number(Boolean(bMove.captured)) - Number(Boolean(a.captured)))
                );
            }
            return {
                move: candidates[0],
                fen: item.f,
                scope: item.scope,
                raw: candidates[0].san
            };
        }
    }
    return null;
}

function resolveForkMoveMention(text, fen, beforeFen, playerColor) {
    if (!text || !fen) return null;
    const m = text.match(/\b([a-h][1-8])\s+fork\b|\bfork(?:ing)?\s+(?:on|at|to|with)\s+([a-h][1-8])\b/i);
    if (!m) return null;
    const sq = (m[1] || m[2]).toLowerCase();

    const tryList = [
        { f: fen, scope: 'current' },
        ...(beforeFen ? [{ f: beforeFen, scope: 'before' }] : [])
    ];
    for (const item of tryList) {
        const b = safeBoard(item.f);
        if (!b) continue;
        const candidates = b.moves({ verbose: true }).filter(mv => mv.to === sq && mv.color === playerColor);
        if (!candidates.length) continue;
        candidates.sort((a, bMove) => {
            const score = mv => (mv.san.includes('+') ? 10 : 0)
                + (mv.piece === 'n' ? 8 : mv.piece === 'p' ? 2 : 5)
                + (mv.captured ? 4 : 0);
            return score(bMove) - score(a);
        });
        const best = candidates[0];
        return {
            move: best,
            fen: item.f,
            scope: item.scope,
            raw: best.san
        };
    }
    return null;
}

function lastTurnEntities(lastCoachTurn) {
    const squares = new Set();
    const moves = new Set();
    const pieces = new Set();
    if (!lastCoachTurn) return { squares, moves, pieces };

    const claims = Array.isArray(lastCoachTurn.claims) ? lastCoachTurn.claims : [];
    for (const c of claims) {
        for (const s of c.squares || []) squares.add(s.toLowerCase());
        for (const m of c.moves || []) moves.add(normalizeSan(m).toLowerCase());
        for (const p of c.pieces || []) pieces.add(p.toLowerCase());
    }
    if (typeof lastCoachTurn.coachReply === 'string') {
        for (const s of extractSquaresFromText(lastCoachTurn.coachReply)) squares.add(s);
    }
    if (lastCoachTurn.topic?.focusSquare) squares.add(lastCoachTurn.topic.focusSquare.toLowerCase());
    if (lastCoachTurn.topic?.askedMove?.move?.san) {
        moves.add(normalizeSan(lastCoachTurn.topic.askedMove.move.san).toLowerCase());
    }
    return { squares, moves, pieces };
}

function splitIntoClauses(text = '') {
    if (!text) return [];
    const primary = String(text)
        .split(/[.!?;\n]+|\s*(?:—|–|--)\s*/)
        .map(s => s.trim())
        .filter(Boolean);
    const clauses = [];
    for (const seg of primary) {
        const subParts = seg
            .split(/,?\s+(?:(?:so|but|and)\s+)?(?=(?:should(?:n't|\s+not)?\s+i|could\s+i|can\s+i|what\s+if\s+i|what\s+about|how\s+about|why\s+not|if\s+i\b))|,\s*(?=(?:my\s+(?:rook|queen|bishop|knight|king|pawn)\s+(?:takes|captures|wins|recaptures)))|\s+(?=and\s+(?:they|he|she|white|black|the\s+opponent)\s+(?:just\s+)?(?:take|takes|capture|captures|play|plays|push|pushes|reply|replies|respond|responds)\b)|\s+(?=(?:rather\s+than|instead\s+of)\b)/i)
            .map(s => s.trim())
            .filter(Boolean);
        clauses.push(...subParts);
    }
    return clauses;
}

function classifyClause(clause = '') {
    const isSecondaryAlternative = /^(?:rather\s+than|instead\s+of)\b/i.test(clause);
    const oppLead = /^(?:(?:white|black|they|he|she|(?:my\s+|the\s+)?opponent)\b|i(?:'m|\s+am)\s+(?:worried|afraid)\b|and\s+(?:they|he|she|white|black|(?:the\s+)?opponent)\b)/i.test(clause);
    const isPlayerProposal = !isSecondaryAlternative && !(oppLead && OPPONENT_NARRATIVE_RX.test(clause)) && PLAYER_PROPOSAL_CLAUSE_RX.test(clause);
    const isOpponentNarrative = !isPlayerProposal && OPPONENT_NARRATIVE_RX.test(clause);
    return { text: clause, isPlayerProposal, isOpponentNarrative, isSecondaryAlternative };
}

function flipFenTurn(fen) {
    if (!fen || typeof fen !== 'string') return '';
    const b = safeBoard(fen);
    if (!b || b.in_check()) return '';
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 2) return '';
    parts[1] = other(parts[1]);
    if (parts.length >= 4) parts[3] = '-';
    const flipped = parts.join(' ');
    return safeBoard(flipped) ? flipped : '';
}

function extractLegalMoveFromClause(clause, boardCtx, {
    playerColor = 'w',
    focusSquare = null,
    focusPiece = null,
    isExplicitPieceOnSq = false,
    isPostCastlingPremise = false
} = {}) {
    if (!clause || !boardCtx?.board) return null;
    const { fen: targetFen, legal: rawLegal, scope } = boardCtx;
    const legal = (rawLegal || []).filter(mv => mv.color === playerColor);
    if (!legal.length) return null;

    const rootCheckMismatch = (mv, rawTok) => {
        const baseSan = mv.san.replace(/[+#]/g, '');
        const esc = baseSan.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const writtenAsCheck = new RegExp(`(?<![A-Za-z0-9])${esc}[+#](?![A-Za-z0-9])`).test(clause)
            || /[+#]/.test(String(rawTok || ''));
        return writtenAsCheck && !/[+#]/.test(mv.san);
    };

    // 1. Explicit castling phrasing ("can i castle long?", "should i castle kingside?")
    if (!isPostCastlingPremise) {
        const castled = resolveCastlingMention(clause, targetFen, '', playerColor);
        if (castled && legal.some(mv => mv.san === castled.move.san)) {
            return { move: castled.move, fen: targetFen, scope, raw: castled.raw };
        }
    }

    // 2. Collect squares explicitly governed by "push <sq>" / "advance <sq>" (STRICT pawn push only — NEVER Bxd5/Nxd5/cxd5!)
    const pushedSquares = new Set();
    const pushRx = /\b(?:push(?:ing)?|advanc(?:e|ing))\s+(?:(?:my|the)\s+(?:[a-h][- ]?)?pawn\s+to\s+)?([a-h][1-8])\b/gi;
    for (const pm of clause.matchAll(pushRx)) {
        pushedSquares.add(pm[1].toLowerCase());
    }

    // 3. Scan explicit SAN tokens AND bare pawn pushes in left-to-right textual order.
    //    If an explicit piece/capture SAN (e.g. "Qxc4" in "grab the c4 pawn with Qxc4" or "take on c4 with Qxc4")
    //    targets the same square as an earlier bare square ("c4"), NEVER let bare "c4" steal the match!
    const PLACE_BEFORE_RX = /\b(?:on|at|from|in|around|near|towards?|against|square|knight|bishop|rook|queen|king|pawn|file|rank|diagonal)\s+$/i;
    const PIECE_AFTER_RX = /^\s*(?:[- ]?(?:pawn|knight|bishop|rook|queen|king|square|file|rank|diagonal))\b/i;
    const LOOSE_SAN_RX = /(?:\.{1,3})?\b(O-O-O|O-O|[KQRBNkqrbn][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBNqrbn])?|[a-h][1-8](?:=[QRBNqrbn])?)[+#]?[!?]{0,2}/g;

    const matchExplicitSan = (norm, raw) => {
        const exact = legal.find(mv => normalizeSan(mv.san) === norm);
        if (exact && !rootCheckMismatch(exact, raw)) return exact;
        if (/^(?:O-O|O-O-O|[a-h]x[a-h][1-8](?:=[QRBN])?)$/i.test(norm)) {
            const ci = legal.find(mv => normalizeSan(mv.san).toLowerCase() === norm.toLowerCase());
            if (ci && !rootCheckMismatch(ci, raw)) return ci;
        }
        // Lowercase piece-move fallback (e.g. "qxc4", "nxf7") ONLY when no lowercase pawn move matched
        if (/^[kqrbn][a-h]?[1-8]?x?[a-h][1-8]$/.test(norm)) {
            const upperLead = norm[0].toUpperCase() + norm.slice(1);
            const pieceHit = legal.find(mv => normalizeSan(mv.san) === upperLead);
            if (pieceHit && !rootCheckMismatch(pieceHit, raw)) return pieceHit;
        }
        return null;
    };

    const explicitSanTargetSqs = new Set();
    const allSanMatches = [...clause.matchAll(LOOSE_SAN_RX)];
    for (const m of allSanMatches) {
        const norm = normalizeSan(m[1]);
        if (isPostCastlingPremise && /^O-O/i.test(norm)) continue;
        if (/^[a-h][1-8]$/.test(norm)) continue;
        const hit = matchExplicitSan(norm, m[0]);
        if (hit) explicitSanTargetSqs.add(hit.to.toLowerCase());
    }

    for (const m of allSanMatches) {
        const raw = m[0];
        const norm = normalizeSan(m[1]);
        if (isPostCastlingPremise && /^O-O/i.test(norm)) continue;

        const isBareSq = /^[a-h][1-8]$/.test(norm);
        if (isBareSq) {
            const sq = norm.toLowerCase();
            const before = clause.slice(Math.max(0, m.index - 22), m.index);
            const after = clause.slice(m.index + raw.length, m.index + raw.length + 16);
            if (PLACE_BEFORE_RX.test(before) || PIECE_AFTER_RX.test(after)) continue;
            if (isExplicitPieceOnSq && focusSquare === sq && !pushedSquares.has(sq)) continue;
            if (explicitSanTargetSqs.has(sq) && !pushedSquares.has(sq)) continue;

            // Bare square (especially after "push d5") ONLY matches a legal non-capturing pawn push!
            const pawnPush = legal.find(mv => mv.piece === 'p' && !mv.captured && mv.to === sq && normalizeSan(mv.san) === sq);
            if (pawnPush && !rootCheckMismatch(pawnPush, raw)) {
                return { move: pawnPush, fen: targetFen, scope, raw };
            }
            continue;
        }

        // Piece SAN, pawn capture, promotion, or castling
        const hit = matchExplicitSan(norm, raw);
        if (hit) {
            return { move: hit, fen: targetFen, scope, raw };
        }
    }

    // 4. Natural-language king step / escape ("step to c1", "move my king to c1", "sidestep to a1", "tuck my king on g1")
    const kingStepMatch = clause.match(/\b(?:step(?:\s+(?:back|aside|over|out|up|down))?|sidestep|run|escape|flee|slide\s+(?:my\s+|the\s+)?king|move\s+(?:my\s+|the\s+)?king|tuck\s+(?:my\s+|the\s+)?king)\s+(?:to|onto|into|on)\s+([a-h][1-8])\b/i);
    if (kingStepMatch) {
        const sq = kingStepMatch[1].toLowerCase();
        const kingMove = legal.find(mv => mv.piece === 'k' && mv.to === sq);
        if (kingMove) {
            return { move: kingMove, fen: targetFen, scope, raw: kingMove.san };
        }
    }

    // 4b. Natural-language named piece move ("jump my f3 knight up to g5", "retreat my queen to d3", "put my queen on a8")
    const namedPieceMoveRx = /\b(?:mov(?:e|ing)|retreat(?:ing)?|pull(?:ing)?|drop(?:ping)?|jump(?:ing)?|hop(?:ping)?|bring(?:ing)?|put(?:ting)?|plac(?:e|ing)|slid(?:e|ing)|swing(?:ing)?|lift(?:ing)?|rerout(?:e|ing)|send(?:ing)?|go(?:ing)?|try(?:ing)?|play(?:ing)?|stick(?:ing)?|park(?:ing)?|develop(?:ing)?|activat(?:e|ing)|shift(?:ing)?|tuck(?:ing)?|push(?:ing)?|advanc(?:e|ing))\s+(?:(?:my|the)\s+)?(?:([a-h][1-8])\s+)?(king|queen|rook|bishop|knight|horse|pawn)(?:\s+(?:on|from)\s+([a-h][1-8]))?\s+(?:(?:all\s+the\s+way\s+)?(?:back|up|down|over|out)\s+)?(?:to|onto|into|on)\s+([a-h][1-8])\b/i;
    const npm = clause.match(namedPieceMoveRx);
    if (npm) {
        const fromSq = (npm[1] || npm[3] || '').toLowerCase() || null;
        const type = PIECE_WORD_TO_TYPE[npm[2].toLowerCase()];
        const toSq = npm[4].toLowerCase();
        const hit = legal.find(mv => mv.piece === type && mv.to === toSq && (!fromSq || mv.from === fromSq))
            || legal.find(mv => mv.piece === type && mv.to === toSq);
        if (hit) {
            return { move: hit, fen: targetFen, scope, raw: hit.san };
        }
    }

    // 4b2. Verb-less natural piece destination ("what about queen to a8?", "my queen to a8", "bishop to c4")
    const directPieceToSqRx = /\b(?:(?:my|the|a)\s+)?(?:([a-h][1-8])\s+)?(king|queen|rook|bishop|knight|horse|pawn)(?:\s+(?:on|from)\s+([a-h][1-8]))?\s+(?:(?:all\s+the\s+way\s+)?(?:back|up|down|over|out)\s+)?(?:to|onto|into)\s+([a-h][1-8])\b/i;
    const dpm = clause.match(directPieceToSqRx);
    if (dpm) {
        const fromSq = (dpm[1] || dpm[3] || '').toLowerCase() || null;
        const type = PIECE_WORD_TO_TYPE[dpm[2].toLowerCase()];
        const toSq = dpm[4].toLowerCase();
        const hit = legal.find(mv => mv.piece === type && mv.to === toSq && (!fromSq || mv.from === fromSq))
            || legal.find(mv => mv.piece === type && mv.to === toSq);
        if (hit) {
            return { move: hit, fen: targetFen, scope, raw: hit.san };
        }
    }

    // 4b3. Named pawn push by standing square or file ("what about pushing my f4 pawn?", "push the f-pawn")
    const pushFromPawnMatch = clause.match(/\b(?:push(?:ing)?|advanc(?:e|ing))\s+(?:(?:my|the)\s+)?(?:([a-h][1-8])\s+pawn|([a-h])[- ]?pawn)\b/i);
    if (pushFromPawnMatch) {
        const fromSq = pushFromPawnMatch[1]?.toLowerCase() || null;
        const fileCh = pushFromPawnMatch[2]?.toLowerCase() || null;
        const pawnPushes = legal.filter(mv =>
            mv.piece === 'p' && !mv.captured
            && (fromSq ? mv.from === fromSq : mv.from[0] === fileCh)
        );
        if (pawnPushes.length === 1) {
            return { move: pawnPushes[0], fen: targetFen, scope, raw: pawnPushes[0].san };
        }
    }

    // 4b4. Explicit origin-to-destination move without piece word ("should I move from d5 to a8?")
    const fromToMatch = clause.match(/\b(?:mov(?:e|ing)|go(?:ing)?|play(?:ing)?|step(?:ping)?|slid(?:e|ing)|jump(?:ing)?)\s+from\s+([a-h][1-8])\s+(?:to|onto|into)\s+([a-h][1-8])\b/i);
    if (fromToMatch) {
        const fromSq = fromToMatch[1].toLowerCase();
        const toSq = fromToMatch[2].toLowerCase();
        const hit = legal.find(mv => mv.from === fromSq && mv.to === toSq);
        if (hit) {
            return { move: hit, fen: targetFen, scope, raw: hit.san };
        }
    }

    // 4c. Pronoun piece move ("put it on c4", "retreat back to f1")
    const pronounMoveMatch = clause.match(/\b(?:retreat(?:\s+(?:all\s+the\s+way\s+)?back)?|put\s+it|move\s+it|bring\s+it|drop\s+it)\s+(?:to|onto|into|on)\s+([a-h][1-8])\b/i);
    if (pronounMoveMatch) {
        const toSq = pronounMoveMatch[1].toLowerCase();
        const byFocus = focusPiece?.color === playerColor
            ? legal.filter(mv => mv.piece === focusPiece.type && mv.to === toSq)
            : [];
        if (byFocus.length === 1) {
            return { move: byFocus[0], fen: targetFen, scope, raw: byFocus[0].san };
        }
        const bySq = legal.filter(mv => mv.to === toSq);
        if (bySq.length === 1) {
            return { move: bySq[0], fen: targetFen, scope, raw: bySq[0].san };
        }
    }

    // 5. Natural-language capture mention ("taking on g2", "capture the pawn on d4", "grab the c4 pawn") restricted to targetFen & playerColor
    const capHit = resolveCaptureMention(clause, targetFen, '', { focusSquare, focusPiece, playerColor });
    if (capHit && legal.some(mv => mv.from === capHit.move.from && mv.to === capHit.move.to && mv.san === capHit.move.san)) {
        return { move: capHit.move, fen: targetFen, scope, raw: capHit.raw };
    }

    // 5b. Natural-language check-on-square mention ("why not check on a8?", "what about a check on a8?") restricted to unique legal player check
    const checkHit = resolveCheckMoveMention(clause, targetFen, '', { focusPiece, playerColor });
    if (checkHit && legal.some(mv => mv.from === checkHit.move.from && mv.to === checkHit.move.to && mv.san === checkHit.move.san)) {
        return { move: checkHit.move, fen: targetFen, scope, raw: checkHit.raw };
    }

    // 6. Fork phrase ("the c7 fork", "fork on c7") restricted to targetFen
    const forkHit = resolveForkMoveMention(clause, targetFen, '', playerColor);
    if (forkHit && legal.some(mv => mv.from === forkHit.move.from && mv.to === forkHit.move.to && mv.san === forkHit.move.san)) {
        return { move: forkHit.move, fen: targetFen, scope, raw: forkHit.raw };
    }

    // 7. Spoken/natural fallback ONLY if clause didn't fail an explicit "push <sq>" (never convert "push d5" into Bxd5/cxd5!)
    if (pushedSquares.size === 0) {
        const extracted = extractAskedMove(clause, targetFen, '');
        if (extracted && extracted.scope === 'current' && !(isPostCastlingPremise && /^O-O/.test(extracted.move.san))) {
            const matchesLegal = legal.some(mv => mv.from === extracted.move.from && mv.to === extracted.move.to && mv.san === extracted.move.san);
            const sameAsStandingSq = isExplicitPieceOnSq && focusSquare && extracted.move.to === focusSquare
                && !new RegExp(`\\b${extracted.move.san.replace(/[+#]/g, '')}\\b`).test(clause);
            if (matchesLegal && !sameAsStandingSq && !rootCheckMismatch(extracted.move, extracted.raw)) {
                return { move: extracted.move, fen: targetFen, scope, raw: extracted.raw };
            }
        }
        const parsed = parseQuestionMove(clause, targetFen);
        if (parsed?.status === 'move' && !parsed.opponent && !(isPostCastlingPremise && /^O-O/.test(parsed.move.san))) {
            const matchesLegal = legal.some(mv => mv.from === parsed.move.from && mv.to === parsed.move.to && mv.san === parsed.move.san);
            const sameAsStandingSq = isExplicitPieceOnSq && focusSquare && parsed.move.to === focusSquare;
            if (matchesLegal && !sameAsStandingSq && !rootCheckMismatch(parsed.move, parsed.move.san)) {
                return { move: parsed.move, fen: targetFen, scope, raw: parsed.move.san };
            }
        }
    }

    return null;
}

/**
 * Extracts a multi-move legal SAN sequence starting from `askedMove` when the user writes
 * a calculated continuation line (e.g. "Is Nxf7 Rxf7 Bxf7+ good?" -> ['Nxf7', 'Rxf7', 'Bxf7+']).
 * Stops cleanly at alternative comparators ("or", "instead", "better than", "vs") or illegal tokens.
 */
function extractAskedMoveSequence(text = '', askedMove = null) {
    if (!text || !askedMove?.move || !askedMove?.fen) return [];
    const sim = safeBoard(askedMove.fen);
    if (!sim) return [];
    const firstPlayed = sim.move({
        from: askedMove.move.from,
        to: askedMove.move.to,
        promotion: askedMove.move.promotion
    });
    if (!firstPlayed) return [];

    const seq = [firstPlayed.san];
    const LOOSE_SEQ_SAN_RX = /(?:\.{1,3})?\b(O-O-O|O-O|[KQRBNkqrbn][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBNqrbn])?|[a-h][1-8](?:=[QRBNqrbn])?)[+#]?[!?]{0,2}/g;
    const ALT_SPLIT_RX = /\b(?:or|instead(?:\s+of)?|rather\s+than|better\s+than|worse\s+than|vs\.?|versus)\b/i;

    const firstNorm = normalizeSan(firstPlayed.san);
    const matches = [...String(text).matchAll(LOOSE_SEQ_SAN_RX)];
    const startIdx = matches.findIndex(m => {
        const n = normalizeSan(m[1]);
        return n === firstNorm || n.toLowerCase() === firstNorm.toLowerCase();
    });
    if (startIdx < 0) return [];

    let prevEnd = matches[startIdx].index + matches[startIdx][0].length;
    for (let i = startIdx + 1; i < matches.length && seq.length < 8; i++) {
        const m = matches[i];
        const between = text.slice(prevEnd, m.index);
        if (ALT_SPLIT_RX.test(between)) break;
        if (between.length > 48 || /[?!]/.test(between)) break;

        const tokNorm = normalizeSan(m[1]);
        const legalNext = sim.moves({ verbose: true });
        let nextMv = legalNext.find(mv => normalizeSan(mv.san) === tokNorm) || null;
        if (!nextMv && /^(?:O-O|O-O-O|[a-h]x[a-h][1-8](?:=[QRBN])?)$/i.test(tokNorm)) {
            nextMv = legalNext.find(mv => normalizeSan(mv.san).toLowerCase() === tokNorm.toLowerCase()) || null;
        }
        if (!nextMv && /^[kqrbn][a-h]?[1-8]?x?[a-h][1-8]$/.test(tokNorm)) {
            const up = tokNorm[0].toUpperCase() + tokNorm.slice(1);
            nextMv = legalNext.find(mv => normalizeSan(mv.san) === up) || null;
        }
        if (!nextMv) break;
        const played = sim.move(nextMv);
        if (!played) break;
        seq.push(played.san);
        prevEnd = m.index + m[0].length;
    }

    return seq.length >= 2 ? seq : [];
}

/**
 * Parses what the player is *actually* asking or exploring in `question`.
 */
export function parseUserTopic(question = '', { fen = '', beforeFen = '', playerColor = 'w', lastCoachTurn = null } = {}) {
    const me = playerColor === 'b' ? 'b' : 'w';
    const text = cleanText(question, fen, beforeFen);
    const board = safeBoard(fen);

    // 1. Detect acknowledgment & exhaustion
    const ackLead = ACK_LEAD_RX.exec(text);
    const acknowledgedPrevious = Boolean(ackLead || ACK_ANYWHERE_RX.test(text));
    const afterAck = ackLead ? text.slice(ackLead[0].length).replace(/^[,;:\s-]+/, '').trim() : text;
    const userExhausted = EXHAUSTION_RX.test(text);
    const hasPivotCue = PIVOT_CUE_RX.test(text);
    const hasReaskCue = REASK_CUE_RX.test(text);

    // 2. Small talk check (no chess terms, pure greeting/thanks)
    if (!text || SMALL_TALK_RX.test(text)) {
        return {
            raw: String(question || ''),
            normalized: text,
            intent: 'small_talk',
            strategicTheme: null,
            coachingCategory: 'general',
            acknowledgedPrevious,
            userExhausted: false,
            focusSquare: null,
            focusPiece: null,
            askedMove: null,
            askedSequenceSans: [],
            counterfactualKind: null,
            wantsMoveReveal: 'hint',
            pivotDetected: false,
            reaskRequested: false,
            mentionedSquares: []
        };
    }

    // 3. Resolve piece/square focus from the active post-pivot clause so dismissed topics
    //    (e.g. "Yeah I know about c4, moving on — where is my best active play?" or "yeah yeah i see the knight, can i castle long?")
    //    never hijack focus.
    let activeClause = afterAck || text;
    const pivotSplit = activeClause.match(/\b(?:moving\s+on|forget\s+(?:about\s+)?(?:the\s+|my\s+|their\s+)?(?:[a-h][1-8]\b|[a-z]+\s+[a-h][1-8]\b|[a-z]+)|leaving\s+[^—–.,;!?]{1,36}\s+aside|aside\s+from\s+[^—–.,;!?]{1,36}|stepping\s+back|switching\s+to|totally\s+different\s+question|other\s+than\s+that|besides\s+that)\b[\s,:;—–-]*(.*)$/i);
    if (pivotSplit && pivotSplit[1] && pivotSplit[1].trim().length >= 4) {
        activeClause = pivotSplit[1].trim();
    } else if (acknowledgedPrevious) {
        // Handle two-sentence acknowledgment + new question: "Cool, I see the queen. Which pawn break should I prepare?"
        const sentSplit = activeClause.match(/^[^.!?]{3,65}[.!?]\s+(.{6,})$/);
        if (sentSplit && /\b(?:i\s+see|got\s+it|noted|know\s+about|won't\s+panic|makes\s+sense|fair\s+enough|understand)\b/i.test(activeClause.slice(0, activeClause.length - sentSplit[1].length))) {
            activeClause = sentSplit[1].trim();
        } else {
            // Handle comma-delimited dismissal + new question: "i see the knight, can i castle long?"
            const commaDismiss = activeClause.match(/^(?:i\s+(?:see|get|know|understand|got)(?:\s+(?:about|the|my|their|that))?[^,!?.;]{0,28})[,;—–-]+\s*(.{6,})$/i);
            if (commaDismiss) {
                activeClause = commaDismiss[1].trim();
            }
        }
    }

    // Segment into player-proposal vs opponent-narrative clauses so opponent context never hijacks move or focus extraction.
    const classifiedClauses = splitIntoClauses(activeClause).map(classifyClause);
    const nonOppClauses = classifiedClauses.filter(c => !c.isOpponentNarrative);
    const focusSourceText = (nonOppClauses.length > 0 && classifiedClauses.some(c => c.isOpponentNarrative))
        ? nonOppClauses.map(c => c.text).join('. ')
        : activeClause;
    let { focusSquare, focusPiece, isExplicitPieceOnSq } = resolvePieceFocus(focusSourceText, board, me);
    const strategicTheme = detectStrategicTheme(activeClause) || detectStrategicTheme(text);

    // 4. Resolve asked move prioritizing player-proposal clauses and strictly filtering to legal moves for the side to move.
    let askedMove = null;
    let askedMoveClauseText = '';
    if (fen && board) {
        const candidateText = activeClause;
        const isPostCastlingPremise = /\b(?:after|once\s+(?:i|we)|when\s+(?:i|we))\s+castl(?:e|ing)\b/i.test(candidateText)
            || PAST_CASTLING_STATE_RX.test(candidateText)
            || PAST_CASTLING_STATE_RX.test(text);
        const skipMoveDueToMultiMoveTheme = isMultiMoveThematicQuestion(candidateText) || isMultiMoveThematicQuestion(text);
        const hasOpponentActionCue = /\b(?:what\s+if\s+(?:they|he|she|white|black|opponent)|if\s+(?:they|he|she|white|black|opponent)|can\s+(?:they|he|she|white|black|opponent)|why\s+can(?:'t|not)\s+(?:they|he|she|white|black))\b/i.test(candidateText);
        const standingPieceActuallyOnSq = Boolean(
            isExplicitPieceOnSq
            && focusSquare
            && focusPiece
            && board.get(focusSquare)?.type === focusPiece.type
            && board.get(focusSquare)?.color === focusPiece.color
        );
        const skipMoveDueToStandingPiece = (standingPieceActuallyOnSq
            && !/\b(?:why\s+not|what\s+if|instead|play|push|tak(?:es?|ing)|captur(?:es?|ing)|grab(?:s|bing)?|win(?:s|ning)?|eat(?:s|ing)?|snatch(?:es|ing)?|retreat|step\s+to|mov(?:e|ing)\b[^?!.]{0,24}\b(?:to|onto|into|on|from)\s+[a-h][1-8]|put(?:ting)?|plac(?:e|ing)|bring(?:ing)?|drop(?:ping)?|go\s+to|castl(?:e|ing)|(?:give|giving|deliver|delivering)\s+(?:a\s+|an\s+)?check|check(?:ing|mate)?\b[^?!.]{0,28}\b(?:on|at|to|from)\s+[a-h][1-8]|attack(?:ing)?\b[^?!.]{0,28}\bfrom\s+[a-h][1-8]|(?:king|queen|rook|bishop|knight|horse|pawn)\s+(?:to|onto|into)\s+[a-h][1-8])\b/i.test(candidateText)
            && !/(?<![A-Za-z])[KQRBN][a-h]?[1-8]?x?[a-h][1-8]/.test(candidateText))
            || /\bwatch\s+out\s+for\b/i.test(candidateText);

        if (!skipMoveDueToStandingPiece && !skipMoveDueToMultiMoveTheme) {
            const isPlayerTurn = board.turn() === me;
            const currentLegal = board.moves({ verbose: true });
            const currentCtx = { fen, board, legal: currentLegal, scope: 'current' };
            const beforeBoard = beforeFen ? safeBoard(beforeFen) : null;
            const beforeCtx = beforeBoard
                ? { fen: beforeFen, board: beforeBoard, legal: beforeBoard.moves({ verbose: true }), scope: 'before' }
                : null;

            // Ordered clause groups:
            //   1) Player-proposal clauses ("should I", "if I play", "can I", "could I", "what about", "why not")
            //   2) Neutral primary clauses (neither opponent narrative nor secondary "rather than" alternative)
            //   3) Secondary alternatives ("rather than ...")
            const proposalClauses = classifiedClauses.filter(c => c.isPlayerProposal);
            const neutralClauses = classifiedClauses.filter(c => !c.isPlayerProposal && !c.isOpponentNarrative && !c.isSecondaryAlternative);
            const secondaryClauses = classifiedClauses.filter(c => c.isSecondaryAlternative);
            const playerOrderedClauses = [...proposalClauses, ...neutralClauses, ...secondaryClauses];

            const sharedFocus = resolvePieceFocus(activeClause, board, me);
            const extractOpts = {
                playerColor: me,
                focusSquare: focusSquare || sharedFocus.focusSquare,
                focusPiece: focusPiece || sharedFocus.focusPiece,
                isExplicitPieceOnSq,
                isPostCastlingPremise
            };

            if (isPlayerTurn) {
                // On the player's turn, ONLY accept legal moves for the player on the current board from player/neutral clauses!
                for (const cl of playerOrderedClauses) {
                    const hit = extractLegalMoveFromClause(cl.text, currentCtx, extractOpts);
                    if (hit && hit.move.color === me) {
                        askedMove = hit;
                        askedMoveClauseText = cl.text;
                        break;
                    }
                }
                // Explicit opponent counterfactual on player's turn (e.g. "what if they play Bg4?") ONLY when no player move was proposed
                if (!askedMove && hasOpponentActionCue && proposalClauses.length === 0) {
                    const flippedFen = flipFenTurn(fen);
                    const flippedBoard = flippedFen ? safeBoard(flippedFen) : null;
                    if (flippedBoard) {
                        const flippedCtx = { fen: flippedFen, board: flippedBoard, legal: flippedBoard.moves({ verbose: true }), scope: 'flipped' };
                        const hit = extractLegalMoveFromClause(candidateText, flippedCtx, { ...extractOpts, playerColor: other(me) });
                        if (hit) {
                            askedMove = hit;
                            askedMoveClauseText = candidateText;
                        }
                    }
                }
            } else {
                // Opponent's turn (typically right after the player moved, e.g. "Did I just fork with Nxc7+?!" or "Was Ba8 good?" or "What if they take?")
                // STRICT POV SAFETY: NEVER extract a move that is ONLY legal for the opponent (currentCtx) as a player candidate
                // unless the user explicitly asked an opponent counterfactual (`hasOpponentActionCue`)!
                const playerBeforeCtx = beforeCtx && beforeBoard.turn() === me ? beforeCtx : null;
                const contextsToTry = hasOpponentActionCue
                    ? [currentCtx, ...(playerBeforeCtx ? [playerBeforeCtx] : [])]
                    : (playerBeforeCtx ? [playerBeforeCtx] : []);
                for (const ctx of contextsToTry) {
                    const wantedColor = ctx.scope === 'before' ? me : ctx.board.turn();
                    const clausesForCtx = ctx.scope === 'before'
                        ? (playerOrderedClauses.length ? playerOrderedClauses : classifiedClauses)
                        : classifiedClauses;
                    for (const cl of clausesForCtx) {
                        const hit = extractLegalMoveFromClause(cl.text, ctx, { ...extractOpts, playerColor: wantedColor });
                        if (hit && hit.move.color === wantedColor) {
                            askedMove = hit;
                            askedMoveClauseText = cl.text;
                            break;
                        }
                    }
                    if (askedMove) break;
                }
            }

            // If a legal player candidate move was extracted from a proposal clause and focusPiece/focusSquare came from an unrelated
            // follow-up or secondary clause (e.g. "If I play Qxd7 and they take back, my rook takes..." or "...Bc4 rather than back to f1"),
            // don't let the secondary square/piece hijack focus!
            if (askedMove && askedMove.scope === 'current' && askedMove.move.color === me && (focusPiece || focusSquare)) {
                const movedRelated = (focusSquare === askedMove.move.from || focusSquare === askedMove.move.to)
                    || (focusPiece && (focusPiece.square === askedMove.move.from || focusPiece.square === askedMove.move.to));
                if (!movedRelated && askedMoveClauseText) {
                    const clauseFocus = resolvePieceFocus(askedMoveClauseText, board, me);
                    if (!clauseFocus.focusPiece && !clauseFocus.focusSquare) {
                        focusPiece = null;
                        focusSquare = null;
                    }
                }
            }
        }
    }

    // 4b. Preserve full user-calculated multi-move SAN sequence (e.g. "Is Nxf7 Rxf7 Bxf7+ good?" -> ['Nxf7', 'Rxf7', 'Bxf7+'])
    const askedSequenceSans = askedMove
        ? extractAskedMoveSequence(askedMoveClauseText || activeClause || text, askedMove)
        : [];

    // 5. Counterfactual subtype detection
    let counterfactualKind = null;
    if (/\b(?:what\s+if\s+i\s+ignore|if\s+i\s+ignore|ignore\s+it)\b/i.test(text)) {
        counterfactualKind = 'ignore';
    } else if (/\b(?:what\s+if\s+(?:they|he|she|white|black|opponent)\s+(?:just\s+)?(?:take|takes|capture|captures|grab|grabs)|why\s+can(?:'t|not)\s+(?:they|he|she|white|black|their\s+\w+)\s+(?:just\s+)?(?:take|capture|grab)|if\s+(?:they|he|she|white|black)\s+takes?\b)\b/i.test(text)) {
        counterfactualKind = 'recapture';
    } else if (COUNTERFACTUAL_RX.test(text)) {
        counterfactualKind = 'candidate_move';
    }

    // 6. Intent classification (ordered by specificity)
    const coachingCategory = classifyCoachingQuestion(activeClause);
    const body = activeClause;
    const isLegalPlayerCandidate = Boolean(askedMove && askedMove.scope === 'current' && askedMove.move?.color === me);
    let intent = 'general';

    if (GAME_REVIEW_RX.test(body) || strategicTheme === 'game_review') {
        intent = 'game_review';
    } else if (DIRECT_MOVE_ASK_RX.test(body)) {
        intent = 'ask_for_move';
    } else if (BLUNDER_WHY_RX.test(body) || coachingCategory === 'why_blunder') {
        intent = 'blunder_why';
    } else if (counterfactualKind || COUNTERFACTUAL_RX.test(body)) {
        intent = 'counterfactual';
    } else if (askedMove && WHY_GOOD_RX.test(body)) {
        intent = 'why_good';
    } else if (isLegalPlayerCandidate || (askedMove && (CANDIDATE_MOVE_CUE_RX.test(body) || /\bfork(?:s|ing)?\b/i.test(body) || !focusPiece))) {
        intent = 'candidate_move';
    } else if (isExplicitRayCheckQuestion(body, { askedMove })) {
        intent = 'ray_check';
    } else if (TRADE_RX.test(body) && strategicTheme !== 'endgame_transition') {
        intent = 'trade_question';
    } else if (THREAT_RX.test(body)) {
        intent = 'threat_question';
    } else if (focusPiece || focusSquare || /\b(?:worst\s+piece|is\s+my\s+\w+\s+(?:stuck|trapped|good|bad|active|passive|safe))\b/i.test(body)) {
        intent = 'piece_question';
    } else if (strategicTheme || PLAN_RX.test(body)) {
        intent = 'plan_question';
    } else if (WHY_FOLLOWUP_RX.test(body) || coachingCategory === 'recursive_why') {
        intent = 'why_followup';
    } else if (acknowledgedPrevious && (!afterAck || /^(?:what\s+else|anything\s+else|what\s+next|now\s+what|and\s+now|moving\s+on)[?!.\s]*$/i.test(afterAck))) {
        intent = 'acknowledgment_pivot';
    } else if (askedMove) {
        intent = 'candidate_move';
    } else if (/\bwhy\b/i.test(body)) {
        intent = 'why_followup';
    }

    // 7. Determine wantsMoveReveal aligned with resolveRevealPolicy:
    //    - Explicit no-spoiler/hint-only requests ALWAYS stay 'hint'
    //    - Candidate/why/counterfactual/ray/game_review intents stay 'clarify' (never censored by enforceHintRestraint)
    //    - Pure exploratory piece questions ("what about my knight on d7?") stay 'hint' unless asking an actionable move question
    //    - All other direct player questions delegate cleanly to resolveRevealPolicy(text) -> 'direct' (except open Socratic prompts)
    const policyReveal = resolveRevealPolicy(text);
    let wantsMoveReveal = 'hint';
    if (HINT_ONLY_CAVEAT_RX.test(text)) {
        wantsMoveReveal = 'hint';
    } else if (intent === 'ask_for_move' || DIRECT_MOVE_ASK_RX.test(text)) {
        wantsMoveReveal = 'direct';
    } else if (['why_followup', 'blunder_why', 'why_good', 'counterfactual', 'candidate_move', 'game_review', 'ray_check'].includes(intent)) {
        wantsMoveReveal = 'clarify';
    } else if (intent === 'piece_question' && !ACTIONABLE_PIECE_ASK_RX.test(text)) {
        wantsMoveReveal = 'hint';
    } else {
        wantsMoveReveal = policyReveal;
    }

    // 8. Detect pivot vs continuation relative to `lastCoachTurn`
    const mentionedSquares = extractSquaresFromText(text);
    const prev = lastTurnEntities(lastCoachTurn);
    const prevTheme = lastCoachTurn?.topic?.strategicTheme || null;
    let pivotDetected = false;

    if (lastCoachTurn) {
        const referencesPriorSquare = Boolean(
            (focusSquare && prev.squares.has(focusSquare)) ||
            mentionedSquares.some(s => prev.squares.has(s))
        );
        const referencesPriorMove = Boolean(
            askedMove && prev.moves.has(normalizeSan(askedMove.move.san).toLowerCase())
        );
        const referencesPrior = referencesPriorSquare || referencesPriorMove;
        const themeChanged = Boolean(strategicTheme && strategicTheme !== prevTheme);

        if (intent === 'why_followup' && !hasPivotCue && !focusSquare && !themeChanged) {
            pivotDetected = false;
        } else if (intent === 'acknowledgment_pivot') {
            pivotDetected = true;
        } else if (themeChanged && !hasReaskCue) {
            pivotDetected = true;
        } else if (focusSquare && !prev.squares.has(focusSquare) && (prev.squares.size > 0 || prev.moves.size > 0 || Boolean(prevTheme))) {
            pivotDetected = true;
        } else if (askedMove && !referencesPriorMove && (prev.squares.size > 0 || prev.moves.size > 0 || Boolean(prevTheme)) && intent !== 'blunder_why') {
            pivotDetected = true;
        } else if ((acknowledgedPrevious || hasPivotCue) && !referencesPrior && intent !== 'why_followup') {
            pivotDetected = true;
        } else if (['piece_question', 'plan_question', 'trade_question', 'ask_for_move', 'game_review'].includes(intent) && !referencesPrior && (prev.squares.size > 0 || prev.moves.size > 0 || Boolean(prevTheme))) {
            pivotDetected = true;
        }
    }

    return {
        raw: String(question || ''),
        normalized: text,
        intent,
        strategicTheme,
        coachingCategory,
        acknowledgedPrevious,
        userExhausted,
        focusSquare,
        focusPiece,
        askedMove,
        askedSan: askedMove?.move?.san || null,
        explicitCandidates: askedMove?.move?.san ? [askedMove.move.san] : [],
        askedSequenceSans,
        counterfactualKind,
        wantsMoveReveal,
        pivotDetected,
        reaskRequested: hasReaskCue,
        mentionedSquares
    };
}

/**
 * Multi-turn Dialogue Tracker with a per-position Canonical Claim Ledger and Anti-Fixation Steering.
 */
export class DialogueTracker {
    constructor({ maxPositions = 24 } = {}) {
        this.maxPositions = maxPositions;
        this.byPosition = new Map();
        this._recentCoachReplies = [];
    }

    _getOrCreate(fen) {
        const key = positionKey(fen);
        let state = this.byPosition.get(key);
        if (!state) {
            state = { key, fen, turns: [], statedClaims: [], lastCandidateMove: null, lastDiscussedLine: [], lastCounterfactualRefutation: null };
            this.byPosition.set(key, state);
            if (this.byPosition.size > this.maxPositions) {
                const oldestKey = this.byPosition.keys().next().value;
                this.byPosition.delete(oldestKey);
            }
        }
        return state;
    }

    getPriorContext(fen) {
        const state = this.getState(fen);
        return {
            lastCandidateMove: state?.lastCandidateMove || null,
            lastDiscussedLine: Array.isArray(state?.lastDiscussedLine) ? [...state.lastDiscussedLine] : []
        };
    }

    getState(fen) {
        return this.byPosition.get(positionKey(fen)) || null;
    }

    getStatedClaims(fen) {
        const state = this.getState(fen);
        return state ? state.statedClaims.map(c => ({ ...c })) : [];
    }

    reset(fen = null) {
        if (!fen) {
            this.byPosition.clear();
        } else {
            this.byPosition.delete(positionKey(fen));
        }
    }

    /**
     * Canonically extracts stated chess claims (attacks, hanging/weak squares, pieces, moves, themes)
     * from a coach reply or key point so repeated nagging can be detected and suppressed.
     */
    extractClaims(text = '', fen = '') {
        if (!text || typeof text !== 'string') return [];
        const board = safeBoard(fen);
        const claims = new Map();
        const addClaim = claim => {
            if (!claim?.id) return;
            if (!claims.has(claim.id)) {
                claims.set(claim.id, {
                    id: claim.id,
                    kind: claim.kind,
                    squares: [...new Set((claim.squares || []).map(s => s.toLowerCase()))],
                    pieces: [...new Set((claim.pieces || []).map(p => p.toLowerCase()))],
                    moves: [...new Set((claim.moves || []).map(m => normalizeSan(m)))],
                    summary: claim.summary || claim.id
                });
            }
        };

        // 1. Attack/ray relation between two squares (e.g. "bishop on a8 eyes g2", "Be2 attacks g4")
        const attackPairRx = /\b([a-h][1-8])\b[^.!?]{0,42}\b(?:attacks?|hits?|eyes?|aims?\s+at|targets?|pressures?|threatens?|pins?|skewers?|watches?)\b[^.!?]{0,30}\b([a-h][1-8])\b/gi;
        for (const m of text.matchAll(attackPairRx)) {
            const fromSq = m[1].toLowerCase();
            const toSq = m[2].toLowerCase();
            if (fromSq === toSq) continue;
            const pFrom = board?.get(fromSq);
            const pTo = board?.get(toSq);
            addClaim({
                id: `attack:${fromSq}-${toSq}`,
                kind: 'attack',
                squares: [fromSq, toSq],
                pieces: [pFrom ? `${pFrom.type}@${fromSq}` : null, pTo ? `${pTo.type}@${toSq}` : null].filter(Boolean),
                moves: [],
                summary: `${fromSq} attacking ${toSq}`
            });
        }

        // 2. Hanging / loose / undefended / weak square claims
        const hangingRx = /\b(?:(pawn|knight|bishop|rook|queen)\s+(?:on\s+)?([a-h][1-8])|([a-h][1-8])\s+(pawn|knight|bishop|rook|queen))\b[^.!?]{0,36}\b(?:hanging|loose|undefended|unprotected|under\s+attack|in\s+danger|weak|vulnerable|trapped|free)\b/gi;
        for (const m of text.matchAll(hangingRx)) {
            const sq = (m[2] || m[3]).toLowerCase();
            const pWord = (m[1] || m[4]).toLowerCase();
            const type = PIECE_WORD_TO_TYPE[pWord] || board?.get(sq)?.type || 'p';
            addClaim({
                id: `hanging:${sq}`,
                kind: 'hanging',
                squares: [sq],
                pieces: [`${type}@${sq}`],
                moves: [],
                summary: `${NAMES[type]} on ${sq} under pressure/loose`
            });
        }
        const hangingReverseRx = /\b(?:hanging|loose|undefended|unprotected|weak|trapped)\s+(?:pawn|knight|bishop|rook|queen)\s+(?:on\s+)?([a-h][1-8])\b/gi;
        for (const m of text.matchAll(hangingReverseRx)) {
            const sq = m[1].toLowerCase();
            const occ = board?.get(sq);
            addClaim({
                id: `hanging:${sq}`,
                kind: 'hanging',
                squares: [sq],
                pieces: occ ? [`${occ.type}@${sq}`] : [],
                moves: [],
                summary: `${occ ? NAMES[occ.type] : 'piece'} on ${sq} loose/weak`
            });
        }

        // 3. Explicit piece-on-square claims (e.g. "bishop on a8", "g4 pawn", "knight on d7")
        const pieceSqRx = /\b(?:(pawn|knight|bishop|rook|queen|king)\s+(?:on|at)\s+([a-h][1-8])|([a-h][1-8])\s+(pawn|knight|bishop|rook|queen|king))\b/gi;
        for (const m of text.matchAll(pieceSqRx)) {
            const sq = (m[2] || m[3]).toLowerCase();
            const pWord = (m[1] || m[4]).toLowerCase();
            const occ = board?.get(sq);
            const type = occ?.type || PIECE_WORD_TO_TYPE[pWord];
            if (!type) continue;
            addClaim({
                id: `piece:${type}@${sq}`,
                kind: 'piece',
                squares: [sq],
                pieces: [`${type}@${sq}`],
                moves: [],
                summary: `${NAMES[type]} on ${sq}`
            });
        }

        // 4. Named SAN moves (e.g. Ba8, Rc7, Nf6, Nxe5)
        for (const m of text.matchAll(SAN_TOKEN_RX)) {
            const raw = m[1];
            const norm = normalizeSan(raw);
            // Skip bare square names unless preceded by play/move/push/reply
            if (/^[a-h][1-8]$/.test(norm)) {
                const before = text.slice(Math.max(0, m.index - 18), m.index);
                if (!/\b(?:play(?:ed|ing)?|push(?:ed|ing)?|move|reply|answer|try)\s+$/i.test(before)) continue;
            }
            const dest = norm.match(/([a-h][1-8])(?:=[QRBN])?$/)?.[1] || null;
            addClaim({
                id: `move:${norm}`,
                kind: 'move',
                squares: dest ? [dest] : [],
                pieces: [],
                moves: [norm],
                summary: `move ${norm}`
            });
        }

        // 5. File / strategic theme claims (open file, king safety)
        for (const m of text.matchAll(/\b(?:open|half-open)\s+([a-h])-?file\b/gi)) {
            const f = m[1].toLowerCase();
            addClaim({
                id: `file:${f}`,
                kind: 'file',
                squares: [],
                pieces: [],
                moves: [],
                summary: `the ${f}-file`
            });
        }
        if (/\b(?:king\s+safety|back[- ]rank|uncastled\s+king|pawn\s+shield)\b/i.test(text)) {
            addClaim({
                id: 'theme:king_safety',
                kind: 'theme',
                squares: [],
                pieces: [],
                moves: [],
                summary: 'king safety'
            });
        }

        return [...claims.values()];
    }

    _claimMatchesUserFocus(claim, topic, questionText) {
        if (!claim) return false;
        const focusSq = topic?.focusSquare?.toLowerCase() || null;
        const askedSan = topic?.askedMove?.move?.san ? normalizeSan(topic.askedMove.move.san).toLowerCase() : null;
        const askedTo = topic?.askedMove?.move?.to?.toLowerCase() || null;
        const mentioned = new Set((topic?.mentionedSquares || []).map(s => s.toLowerCase()));
        if (focusSq) mentioned.add(focusSq);

        // Exact square match
        if (claim.squares?.some(s => mentioned.has(s.toLowerCase()))) return true;

        // Exact move match
        if (askedSan && claim.moves?.some(m => normalizeSan(m).toLowerCase() === askedSan)) return true;
        if (askedTo && claim.squares?.includes(askedTo)) return true;

        // Explicit piece type match ONLY when user didn't name a different square
        if (!focusSq && topic?.focusPiece?.square) {
            if (claim.squares?.includes(topic.focusPiece.square.toLowerCase())) return true;
        }

        // Theme match (e.g. user asks about king safety or a specific file)
        if (claim.id === 'theme:king_safety' && /\b(?:king|castle|back[- ]rank)\b/i.test(questionText || '')) return true;
        if (claim.kind === 'file') {
            const fileLetter = claim.id.split(':')[1];
            if (fileLetter && new RegExp(`\\b${fileLetter}[- ]?file\\b`, 'i').test(questionText || '')) return true;
        }

        return false;
    }

    /**
     * Records a completed user + coach turn, updating the Canonical Claim Ledger.
     * Demotes/acknowledges prior claims when the user acknowledges or pivots away.
     */
    recordTurn(fen, { userQuestion = '', coachReply = '', topic = null, claims = [], causal = null, candidateMove = null, discussedLine = null } = {}) {
        const state = this._getOrCreate(fen);
        const turnIndex = state.turns.length;
        const lastCoachTurn = state.turns.at(-1) || null;
        const parsedTopic = topic || parseUserTopic(userQuestion, { fen, lastCoachTurn });

        // Track last discussed candidate move & tactical continuation line across turns
        const newCandSan = candidateMove
            || causal?.counterfactual?.askedSan
            || parsedTopic?.askedMove?.move?.san
            || null;
        if (newCandSan) {
            state.lastCandidateMove = String(newCandSan).replace(/^\.+/, '').trim();
        }
        if (causal?.counterfactual && (causal.counterfactual.refutationSummary || causal.counterfactual.refutation?.summary)) {
            state.lastCounterfactualRefutation = {
                askedSan: causal.counterfactual.askedSan || state.lastCandidateMove || '',
                verdict: causal.counterfactual.verdict || '',
                refutationSummary: String(causal.counterfactual.refutationSummary || causal.counterfactual.refutation?.summary || '').trim()
            };
        }
        const replyStr = String(coachReply || '').trim();
        if (replyStr) {
            this._recentCoachReplies.push(replyStr);
            if (this._recentCoachReplies.length > 8) {
                this._recentCoachReplies.shift();
            }
        }
        const newLine = [];
        if (Array.isArray(discussedLine) && discussedLine.length) {
            for (const m of discussedLine) {
                const clean = String(m || '').replace(/^\.+/, '').trim();
                if (clean) newLine.push(clean);
            }
        } else if (causal?.counterfactual) {
            const cf = causal.counterfactual;
            if (Array.isArray(cf.playedSeq) && cf.playedSeq.length) {
                for (const m of cf.playedSeq) newLine.push(String(m).replace(/^\.+/, '').trim());
            } else if (cf.askedSan) {
                newLine.push(String(cf.askedSan).replace(/^\.+/, '').trim());
                const seqStr = cf.pvSeq || cf.refutation?.plainSeq || '';
                if (seqStr) {
                    for (const tok of seqStr.split(/[,\s]+/).map(s => s.replace(/^\.+/, '').trim()).filter(Boolean)) {
                        newLine.push(tok);
                    }
                }
            }
        } else if (newCandSan) {
            newLine.push(String(newCandSan).replace(/^\.+/, '').trim());
        }
        if (newLine.length) {
            state.lastDiscussedLine = newLine.slice(0, 8);
        }

        // 1. Update status of existing claims based on user's acknowledgment, pivot, or explicit re-ask
        for (const existing of state.statedClaims) {
            const explicitlyMatched = this._claimMatchesUserFocus(existing, parsedTopic, userQuestion);
            if (explicitlyMatched) {
                // User explicitly asked about or revisited this claim — re-activate it!
                existing.demoted = false;
            } else if (parsedTopic.acknowledgedPrevious || parsedTopic.pivotDetected) {
                if (parsedTopic.acknowledgedPrevious) existing.acknowledged = true;
                existing.demoted = true;
            }
        }

        // 2. Extract and merge claims stated in coachReply (and ensure the turn's explicit focus square / asked move
        //    is tracked so subsequent pivots cleanly demote it into doNotRepeat even if coachReply used deixis)
        const extracted = [
            ...this.extractClaims(coachReply, fen),
            ...(Array.isArray(claims) ? claims : [])
        ];
        if (parsedTopic?.focusPiece?.square) {
            const fSq = parsedTopic.focusPiece.square.toLowerCase();
            if (!extracted.some(c => (c.squares || []).includes(fSq))) {
                extracted.push({
                    id: `piece:${parsedTopic.focusPiece.type}@${fSq}`,
                    kind: 'piece',
                    squares: [fSq],
                    pieces: [`${parsedTopic.focusPiece.type}@${fSq}`],
                    moves: [],
                    summary: `${NAMES[parsedTopic.focusPiece.type]} on ${fSq}`
                });
            }
        } else if (parsedTopic?.focusSquare) {
            const fSq = parsedTopic.focusSquare.toLowerCase();
            if (!extracted.some(c => (c.squares || []).includes(fSq))) {
                extracted.push({
                    id: `square:${fSq}`,
                    kind: 'piece',
                    squares: [fSq],
                    pieces: [],
                    moves: [],
                    summary: `square ${fSq}`
                });
            }
        }
        if (parsedTopic?.askedMove?.move?.san) {
            const normSan = normalizeSan(parsedTopic.askedMove.move.san);
            const destSq = parsedTopic.askedMove.move.to?.toLowerCase() || null;
            if (!extracted.some(c => (c.moves || []).some(m => normalizeSan(m).toLowerCase() === normSan.toLowerCase()))) {
                extracted.push({
                    id: `move:${normSan}`,
                    kind: 'move',
                    squares: destSq ? [destSq] : [],
                    pieces: [],
                    moves: [normSan],
                    summary: `move ${normSan}`
                });
            }
        }
        const recordedClaimIds = [];
        for (const c of extracted) {
            if (!c?.id) continue;
            recordedClaimIds.push(c.id);
            const existing = state.statedClaims.find(item => item.id === c.id);
            if (existing) {
                existing.turnIndex = turnIndex;
                existing.mentionCount = (existing.mentionCount || 1) + 1;
                if (c.summary) existing.summary = c.summary;
            } else {
                state.statedClaims.push({
                    id: c.id,
                    kind: c.kind || 'general',
                    squares: c.squares || [],
                    pieces: c.pieces || [],
                    moves: c.moves || [],
                    summary: c.summary || c.id,
                    turnIndex,
                    acknowledged: false,
                    demoted: false,
                    mentionCount: 1
                });
            }
        }

        const turnEntry = {
            turnIndex,
            userQuestion: String(userQuestion || ''),
            coachReply: String(coachReply || ''),
            topic: parsedTopic,
            claims: extracted,
            claimIds: [...new Set(recordedClaimIds)]
        };
        state.turns.push(turnEntry);
        return turnEntry;
    }

    /**
     * Computes the multi-turn Steering Directive BEFORE generating the next reply.
     * Enforces the ANTI-FIXATION INVARIANT and Stanier's RESPECT_USER_TOPIC_LOCK.
     */
    steeringDirective(fen, question = '', { beforeFen = '', playerColor = 'w', defaultKeyPoint = '' } = {}) {
        const me = playerColor === 'b' ? 'b' : 'w';
        const state = this.getState(fen);
        const turns = state?.turns || [];
        const lastCoachTurn = turns.at(-1) || null;
        const topic = parseUserTopic(question, { fen, beforeFen, playerColor: me, lastCoachTurn });

        const existingClaims = state?.statedClaims || [];
        const reaskedClaims = [];
        const demotedClaims = [];

        for (const claim of existingClaims) {
            const matched = this._claimMatchesUserFocus(claim, topic, question);
            if (matched) {
                if (claim.demoted || claim.acknowledged || topic.reaskRequested) {
                    reaskedClaims.push({ ...claim, demoted: false });
                }
            } else {
                const shouldDemote = claim.demoted
                    || claim.acknowledged
                    || topic.acknowledgedPrevious
                    || topic.pivotDetected
                    || Boolean(topic.focusSquare && !claim.squares.includes(topic.focusSquare))
                    || Boolean(topic.askedMove && !claim.moves.some(m => normalizeSan(m).toLowerCase() === normalizeSan(topic.askedMove.move.san).toLowerCase()));
                if (shouldDemote) {
                    demotedClaims.push({ ...claim, demoted: true });
                }
            }
        }

        // Also suppress defaultKeyPoint if it overlaps a demoted claim while the user asked about something else!
        const defaultClaims = defaultKeyPoint ? this.extractClaims(defaultKeyPoint, fen) : [];
        const defaultIsDemoted = defaultClaims.length > 0 && defaultClaims.every(dc =>
            demotedClaims.some(dm =>
                dm.id === dc.id ||
                (dc.squares.length > 0 && dc.squares.some(s => dm.squares.includes(s)))
            )
        );

        // Determine primaryFocus (USER TOPIC ALWAYS WINS OVER defaultKeyPoint!)
        let primaryFocus;
        if (reaskedClaims.length > 0 && (topic.focusSquare || topic.focusPiece || topic.reaskRequested)) {
            const target = reaskedClaims[0];
            const pieceLabel = topic.focusPiece
                ? `${ownerLabel(topic.focusPiece.color, me)} ${NAMES[topic.focusPiece.type]} on ${topic.focusPiece.square}`
                : target.summary;
            primaryFocus = {
                kind: topic.intent,
                label: pieceLabel,
                square: topic.focusSquare || target.squares[0] || null,
                piece: topic.focusPiece || null,
                move: topic.askedMove?.move || null,
                source: 'user_reask'
            };
        } else if (topic.askedMove && ['candidate_move', 'counterfactual', 'blunder_why', 'why_good'].includes(topic.intent)) {
            primaryFocus = {
                kind: topic.intent,
                label: `candidate move ${topic.askedMove.move.san}`,
                square: topic.askedMove.move.to,
                piece: null,
                move: topic.askedMove.move,
                askedSequenceSans: Array.isArray(topic.askedSequenceSans) ? [...topic.askedSequenceSans] : [],
                source: 'user_move'
            };
        } else if (topic.intent === 'counterfactual' && !topic.askedMove) {
            primaryFocus = {
                kind: topic.intent,
                label: 'hypothetical continuation',
                square: null,
                piece: null,
                move: null,
                source: 'user_focus'
            };
        } else if (topic.focusPiece) {
            const p = topic.focusPiece;
            primaryFocus = {
                kind: topic.intent,
                label: `${ownerLabel(p.color, me)} ${NAMES[p.type]} on ${p.square}`,
                square: p.square,
                piece: p,
                move: null,
                source: 'user_focus'
            };
        } else if (topic.focusSquare) {
            primaryFocus = {
                kind: topic.intent,
                label: `square ${topic.focusSquare}`,
                square: topic.focusSquare,
                piece: null,
                move: null,
                source: 'user_focus'
            };
        } else if (['plan_question', 'trade_question', 'threat_question', 'ask_for_move', 'counterfactual', 'blunder_why', 'game_review', 'ray_check'].includes(topic.intent)) {
            let planLabel = topic.intent === 'ray_check' ? 'ray geometry check' : topic.intent.replace(/_/g, ' ');
            if (topic.strategicTheme === 'game_review' || topic.intent === 'game_review') {
                planLabel = 'post-game review and key habit';
            } else if (topic.strategicTheme === 'endgame_transition') {
                planLabel = 'endgame transition plan';
            } else if (topic.strategicTheme === 'weak_squares') {
                planLabel = 'weak squares and outposts';
            } else if (topic.strategicTheme === 'rook_lift') {
                planLabel = 'rook lift and open-file plan';
            } else if (topic.strategicTheme === 'kingside_attack') {
                planLabel = 'kingside attack plan';
            } else if (topic.strategicTheme === 'queenside_play') {
                planLabel = /\bqueenside\s+counterplay\b/i.test(topic.normalized) ? 'queenside counterplay' : 'queenside play';
            } else if (topic.intent === 'plan_question') {
                if (/\bqueenside\s+counterplay\b/i.test(topic.normalized)) planLabel = 'queenside counterplay';
                else if (/\bqueenside\b/i.test(topic.normalized)) planLabel = 'queenside play';
                else if (/\bkingside\b/i.test(topic.normalized)) planLabel = 'kingside plan';
                else if (/\bpawn\s+break/i.test(topic.normalized)) planLabel = 'pawn break plan';
                else if (/\bcounterplay\b/i.test(topic.normalized)) planLabel = 'active counterplay';
            }
            primaryFocus = {
                kind: topic.intent,
                label: planLabel,
                strategicTheme: topic.strategicTheme || null,
                square: null,
                piece: null,
                move: topic.askedMove?.move || null,
                source: 'user_focus'
            };
        } else if (defaultKeyPoint && !defaultIsDemoted && !topic.pivotDetected) {
            primaryFocus = {
                kind: topic.intent,
                label: defaultKeyPoint,
                square: defaultClaims[0]?.squares?.[0] || null,
                piece: null,
                move: null,
                source: 'default_key_point'
            };
        } else {
            primaryFocus = {
                kind: topic.intent,
                label: topic.intent === 'acknowledgment_pivot' ? 'next fresh positional priority' : 'current position priority',
                square: null,
                piece: null,
                move: null,
                source: 'position'
            };
        }

        // Build concrete doNotRepeat list (deduplicated by square/id, NEVER containing reaskedClaims!)
        const reaskedIds = new Set(reaskedClaims.map(c => c.id));
        const reaskedSquares = new Set(reaskedClaims.flatMap(c => c.squares || []));
        const doNotRepeat = [];
        const seenLabels = new Set();
        for (const claim of demotedClaims) {
            if (reaskedIds.has(claim.id)) continue;
            if (claim.squares.length && claim.squares.every(s => reaskedSquares.has(s))) continue;
            const key = claim.squares.length ? claim.squares.sort().join('-') : claim.id;
            if (seenLabels.has(key)) continue;
            seenLabels.add(key);
            doNotRepeat.push(
                `Do NOT repeat or drag back ${claim.summary} (${claim.id}) — already discussed${claim.acknowledged ? ' and acknowledged by the player' : ''}.`
            );
        }

        // Compute followUpDepth: reset to 1 on a fresh pivot, explicit reask/pushback, or fresh candidate-move counterfactual;
        // escalate 1..4 on genuine same-topic follow-ups.
        let followUpDepth = 1;
        if ((topic.pivotDetected && reaskedClaims.length === 0)
            || topic.reaskRequested
            || topic.intent === 'counterfactual'
            || topic.intent === 'candidate_move') {
            followUpDepth = 1;
        } else {
            const sameTopicTurns = turns.filter(t => {
                if (primaryFocus.square && t.claims?.some(c => c.squares?.includes(primaryFocus.square))) return true;
                if (topic.intent === 'why_followup') return true;
                return false;
            });
            followUpDepth = detectWhyDepth(question, sameTopicTurns.map(t => ({ player: t.userQuestion, pena: t.coachReply })));
        }

        // Compose crisp Stanier-grounded promptRule
        const ruleParts = [];
        if (topic.acknowledgedPrevious) {
            ruleParts.push('Briefly acknowledge their transition (1-4 words) and move straight onto their new question.');
        }
        ruleParts.push(`TOPIC LOCK: Answer directly about ${primaryFocus.label} FIRST.`);
        if (doNotRepeat.length) {
            ruleParts.push(`ANTI-FIXATION: Do not repeat prior points (${demotedClaims.map(c => c.summary).slice(0, 3).join('; ')}) unless the player proposes a move that directly blunders into them — and even then, answer ${primaryFocus.label} FIRST.`);
        }
        if (topic.wantsMoveReveal === 'hint') {
            ruleParts.push('HINT-FIRST: Guide with concrete board facts and at most one crisp "What" question rather than dumping the engine best move unasked.');
        } else if (topic.wantsMoveReveal === 'clarify') {
            ruleParts.push('CLARIFY CAUSALLY: Explain the exact concrete mechanism/consequence directly without evasive Socratic deflection.');
        } else if (topic.wantsMoveReveal === 'direct') {
            ruleParts.push('DIRECT ANSWER: The player explicitly asked for the move — give it cleanly and concisely.');
        }

        return {
            topic,
            primaryFocus,
            demotedClaims,
            doNotRepeat,
            reaskedClaims,
            allowResurfaceIfBlunder: true,
            followUpDepth,
            wantsMoveReveal: topic.wantsMoveReveal,
            priorCandidateMove: state?.lastCandidateMove || null,
            priorCandidateLine: Array.isArray(state?.lastDiscussedLine) ? [...state.lastDiscussedLine] : [],
            priorCounterfactualRefutation: state?.lastCounterfactualRefutation || null,
            recentReplies: [...this._recentCoachReplies],
            mentionedClaims: (state?.statedClaims || []).map(c => c.summary).filter(Boolean),
            promptRule: ruleParts.join(' ')
        };
    }
}
