// Human-Voice Natural Language Composer & Board-Verified Socratic Spark Generator (v22).
// 100% general natural-language composition & board-verified Socratic generation.
// Zero hardcoded FENs, zero scenario IDs, zero book quotes. Target latency: < 1 ms avg.

import { Chess } from '../../libraries/chessjs/chess.js';

const FILES = 'abcdefgh';

const NO_EMBELLISH_EMOTIONS = new Set([
    'tilt_spiral',
    'time_trouble',
    'session_tilt_rage_queue',
    'composure_reset',
    'cognitive_overload',
    'excited_breakthrough'
]);

const SAN_CORE = '(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)';
const SAN_WITH_DECOR = `${SAN_CORE}[+#!?]*`;

const PAREN_SAN_ECHO_RX = new RegExp(
    `((?:\\.{1,3})?\\b${SAN_WITH_DECOR})\\s*\\(\\s*((?:\\.{1,3})?${SAN_WITH_DECOR})\\s*\\)`,
    'g'
);

const BEST_MOVE_COLON_RX = new RegExp(
    `(^|[.!?]\\s+)Best\\s+move\\s+(${SAN_WITH_DECOR})\\s*:\\s*`,
    'g'
);

const BEST_MOVE_COLON_DASH_RX = new RegExp(
    `(^|[.!?]\\s+)Best\\s+move\\s*:\\s*(${SAN_WITH_DECOR})\\s*(?:[—–-]|\\s+—\\s+)\\s*`,
    'g'
);

const RUNS_INTO_TROUBLE_SAME_SUBJ_RX = new RegExp(
    `(\\b${SAN_WITH_DECOR})\\s+runs\\s+into\\s+trouble\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*`,
    'g'
);

const RUNS_INTO_TROUBLE_REPEAT_RX = new RegExp(
    `runs\\s+into\\s+trouble\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*(?=(?:(?:pushing|playing|moving|taking|capturing|grabbing|advancing|developing|retreating|castling|trading|swapping)\\s+)?(${SAN_WITH_DECOR})\\b)`,
    'gi'
);

const DOESNT_WORK_REPEAT_RX = new RegExp(
    `(doesn't|does\\s+not|won't|will\\s+not)\\s+work(\\s+here)?\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*((?:pushing|playing|moving|taking|capturing|grabbing|advancing|developing|retreating|castling|trading|swapping)\\s+)?(${SAN_WITH_DECOR})\\b`,
    'gi'
);

const DOESNT_WORK_SAME_SUBJ_RX = new RegExp(
    `(\\b${SAN_WITH_DECOR})\\s+(doesn't|does\\s+not|won't|will\\s+not)\\s+work(\\s+here)?\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*`,
    'g'
);

const SAN_TOKEN_GLOBAL_RX = new RegExp(`(?<!\\w)(${SAN_WITH_DECOR})(?!\\w)`, 'g');
const SQUARE_GLOBAL_RX = /\b([a-h][1-8])\b/g;
const CONCRETE_SAN_OR_SQ_RX = new RegExp(
    `\\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h]x[a-h][1-8](?:=[QRBN])?[+#!?]*|[a-h][1-8](?:=[QRBN])?[+#]?)\\b`
);

const ARROW_MOVE_TOKEN = `(?:\\.{1,3})?${SAN_WITH_DECOR}`;
const ARROW_CHAIN_RX = new RegExp(
    `(?<!\\w)(${ARROW_MOVE_TOKEN}(?:\\s*(?:-+>|→)\\s*${ARROW_MOVE_TOKEN})+)(?!\\w)`,
    'g'
);

const DANGLING_KEEP_ADJ_RX = /\b(Keep\s+(?:your|their))\s+(active|safe|coordinated|centralized|protected|connected|ready|busy|flexible|solid)(?=\s*(?:[.!?,;—–]|$|\b(?:and|so|while|before|after|around|near|in|on|for|here|now|next)\b))/gi;
const DANGLING_CLAUSE_TAIL_RX = /(?:,\s*(?:and\s+)?|\s+(?:and|to)\s+|\s*[—–;]\s*)(?:keep(?:ing)?|activat(?:e|ing)|develop(?:ing)?|protect(?:ing)?|guard(?:ing)?|defend(?:ing)?|watch(?:ing)?|mov(?:e|ing)|us(?:e|ing)|bring(?:ing)?|improv(?:e|ing)|centraliz(?:e|ing))\s+(?:your|their|the|a|an)\s*(?=[.!?]|$)/gi;
const DANGLING_SENTENCE_RX = /(?:^|(?<=[.!?]\s+))(?:Keep|Activate|Develop|Protect|Guard|Defend|Watch|Move|Use|Bring|Improve|Centralize|Push|Play)\s+(?:your|their|the|a|an)\s*[.!?]+/gi;
const DANGLING_BARE_POSSESSIVE_SENT_RX = /(?:^|(?<=[.!?]\s+))(?:Your|Their)\s*[.!?]+/g;

const CONTENT_STOPWORDS = new Set([
    'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'into',
    'about', 'that', 'this', 'these', 'those', 'it', 'its', 'your', 'their',
    'you', 'they', 'we', 'our', 'my', 'and', 'or', 'but', 'so', 'if', 'then',
    'than', 'just', 'right', 'now', 'here', 'there', 'very', 'also', 'too',
    'can', 'could', 'will', 'would', 'should', 'may', 'might', 'do', 'does',
    'did', 'has', 'have', 'had', 'not', 'no', 'up', 'out', 'off', 'over',
    'away', 'still', 'while', 'when', 'once', 'after', 'before', 'both'
]);

const THEME_EXTRA_STOPWORDS = new Set([
    'what', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
    'make', 'makes', 'making', 'made', 'keep', 'keeps', 'keeping', 'kept',
    'move', 'moves', 'moving', 'moved', 'play', 'plays', 'playing', 'played',
    'next', 'more', 'most', 'some', 'only', 'even', 'each', 'much', 'many',
    'them', 'want', 'wants', 'need', 'needs', 'give', 'gives', 'giving',
    'take', 'takes', 'taking', 'good', 'best', 'well', 'time', 'turn',
    'game', 'side', 'onto', 'under', 'around', 'through', 'because',
    'instead', 'rather', 'really', 'actually', 'simply', 'immediately',
    'helps', 'help', 'let', 'lets', 'letting', 'stay', 'stays', 'staying',
    'get', 'gets', 'getting', 'put', 'puts', 'putting', 'come', 'comes',
    'going', 'goes', 'went', 'leave', 'leaves', 'leaving', 'left',
    'remember', 'note', 'sure', 'every', 'other', 'another', 'without',
    'against', 'toward', 'towards', 'white', 'black', 'opponent', 'board',
    'piece', 'pieces', 'square', 'squares',
    'dont', 'doesnt', 'didnt', 'wont', 'cant', 'isnt', 'arent', 'wasnt',
    'werent', 'havent', 'hasnt', 'shouldnt', 'couldnt', 'wouldnt',
    'youre', 'theyre', 'thats', 'theres', 'heres', 'whats'
]);

const BASIC_PIECE_STEMS = new Set([
    'king', 'queen', 'rook', 'bishop', 'knight', 'pawn', 'piec', 'squar'
]);

const STAGE_LABEL_RX = /\bStage\s+\d+\b/i;
const BARE_SQUARE_TOKEN_RX = /^[a-h][1-8]$/;
const PRE_SQUARE_PREP_RX = /\b(?:on|at|to|toward|towards|around|near|over|the|via|from|into)\s+$/i;
const POST_SQUARE_NOUN_RX = /^\s+squares?\b/i;
const SAN_FULL_TOKEN_RX = new RegExp(`^${SAN_WITH_DECOR}$`);

const REAR_CHECKS_FROM_BEHIND_RX = /\b(rear)\s+(checks?\s+from\s+behind)\b/gi;
const HUNDRED_PERCENT_COMPLETELY_RX = /\b100%\s+(completely\s+(?:legal|safe|forced|winning|drawn|sound))\b/gi;
const KEEPING_ACTIVE_KEEPING_RX = /\b(keeping\s+(?:your|their|the)\s+(?:queen|rook|bishop|knight|king|pieces?)\s+[a-z-]+)(?:\s*,\s*|\s+)keeping\s+(pressure|control|tension|initiative|activity|tabs)\b/gi;
const SAFELY_WORD_RX = /\bsafely\b/gi;
const COLOR_TAG_PAREN_RX = /\s*\((light-squared|dark-squared)\)/gi;
const GENERIC_ENDGAME_COORDINATE_Q_RX = /\bAfter\s+this\s+move\s*,\s*how\s+can\s+your\s+king\s+and\s+remaining\s+pieces\s+coordinate\s+to\s+support\s+your\s+pawns\s+or\s+restrict\s+their\s+king\?/i;

const ELO_1000_REGISTER_PRECHECK_RX = /\bsleeping\b|crossing\s+a\s+street|\bpatzer|baby\s+steps|\boopsie\b|super\s+duper|chess\s+budd/i;
const WAKE_UP_SLEEPING_RX = /\b(wak(?:e|ing)\s+up)\s+(your|their|the)\s+sleeping\s+(teammates|teammate|(?:minor\s+)?pieces?)\b/gi;
const A_SLEEPING_PIECE_RX = /\b(a)\s+sleeping\s+((?:minor\s+)?piece|teammate)\b/gi;
const SLEEPING_TEAMMATES_RX = /\bsleeping\s+teammates\b/gi;
const SLEEPING_TEAMMATE_RX = /\bsleeping\s+teammate\b/gi;
const SLEEPING_PIECE_RX = /\bsleeping\s+((?:minor\s+)?pieces?)\b/gi;
const CROSSING_STREET_FULL_RX = /\blook\s+both\s+ways\s+like\s+crossing\s+a\s+street\s+before\s+every\s+move\b/gi;
const CROSSING_STREET_SHORT_RX = /\blook\s+both\s+ways\s+like\s+crossing\s+a\s+street\b/gi;
const PATZER_PROVERB_RX = /\bpatzer\s+sees\s+a\s+check\s*,\s*(?:a\s+)?patzer\s+gives\s+a\s+check\b/gi;
const A_PATZER_NOUN_RX = /\b(a)\s+patzer\s+(move|check|mistake|blunder|habit)\b/gi;
const PATZER_NOUN_RX = /\bpatzer\s+(moves?|checks?|mistakes?|blunders?|habits?)\b/gi;
const PATZERS_PLURAL_RX = /\bpatzers\b/gi;
const PATZER_SINGLE_RX = /\bpatzer\b/gi;
const CHESS_BUDDIES_RX = /\bchess\s+buddies\b/gi;
const CHESS_BUDDY_RX = /\bchess\s+buddy\b/gi;
const BABY_STEPS_RX = /\bbaby\s+steps\b/gi;
const OOPSIE_RX = /\boopsie\b/gi;
const SUPER_DUPER_RX = /\bsuper\s+duper\b/gi;

const PAWN_MOVE_SAN_RX = /^[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#!?]*$/;
const PAWN_REC_IN_TEXT_RX = /\b(?:play|push|try|go\s+with|start\s+with|promote(?:\s+with)?|advance(?:\s+with)?|break\s+with|strike\s+with|capture\s+with|take\s+with|best\s+move(?:\s+is)?)\s+([a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#!?]*)\b/i;
const PAWN_SUBJ_REC_RX = /\b([a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#!?]*)\s+(?:is\s+(?:best|strong|good|winning|the\s+move)|wins|breaks|opens|promotes|controls|hits|attacks|strikes|stops|guards|defends|creates)\b/;

const EXISTING_CONVERSATIONAL_LEAD_RX = /^(?:yes|no|careful|watch\s+out|hold\s+on|hold\s+off|wait|nice|great|good|sharp|urgent|honestly|take\s+a\s+breath|stay\s+calm|ouch|pause|common|easy|actually|don't|checkmate|free|attraction|deflection|removing|skip|avoid|here's|glad\s+you|not\s+quite|not\s+yet|stay\s+in|ooh|whoa|heads\s+up|exactly|spot\s+on|fair\s+question|smart)\b|^play\s+[^.!?]*!/i;

const STRONG_DIRECT_LEAD_RX = /^(?:deliver|your|their|castle|trading|promoting|step|play|push|take|capture|grab|win|force|bring|activate|centralize|block|guard|defend|protect|attack|keep|open|close|control|claim|break|reroute|simplify|trade|swap|march|advance|slide|swing|lift|put|move|start|finish|strike|develop|connect|stop|prevent|look)\b/i;
const STARTS_WITH_SAN_RX = new RegExp(`^${SAN_WITH_DECOR}(?!\\w)`);

const DISCOURAGED_Q_RX = /\b(?:lost|doomed|hopeless|resign|screwed|give\s+up|finished|dead|blundered)\b/i;
const POSITIVE_RESOURCE_REPLY_RX = /\b(?:perpetual|stalemate|draw|saves?|saving|fortress|escapes?|counterplay|counterattack|trick|tactic|fork|pin|skewer|checkmate|mate|wins?|winning|alive|fighting|fight\s+back|turn\s+the\s+tables|punish|resource|swindle|defend|holds?|equaliz|back\s+in\s+it|not\s+over|don't\s+resign)\b/i;
const HOPELESS_REPLY_RX = /\b(?:totally\s+lost|completely\s+lost|dead\s+lost|resign\s+cleanly|time\s+to\s+resign|no\s+saving\s+resource)\b/i;

const MYTH_QUESTION_RX = /\b(?:should\s+i\s+always|must\s+i\s+always|do\s+you\s+always|is\s+it\s+always|is(?:n't|\s+not)\s+(?:a\s+|the\s+)?(?:bishop|knight|queen|rook|pawn|castling|trading)\s+always|always\s+(?:better|worse|bad|good)\s+to|never\s+move\s+(?:the\s+same\s+piece|your\s+queen|the\s+f-?pawn)|is\s+stalemate\s+a\s+win)\b/i;

const TACTICAL_REPLY_RX = /\b(?:fork(?:s|ed|ing)?|pin(?:s|ned|ning)?|skewer(?:s|ed|ing)?|mate|checkmate|hanging|blunder(?:s|ed|ing)?|captur(?:e|es|ed|ing)|takes?\s+(?:the|a|your|their|on)|drops?\s+(?:a|the|your|their)|wins?\s+(?:a|the|material|a\s+piece|the\s+queen|the\s+rook|the\s+bishop|the\s+knight|a\s+pawn)|free\s+(?:piece|queen|rook|bishop|knight|pawn)|trapped|tactic(?:s|al)?|discovered\s+attack|double\s+attack|back[- ]?rank|smothered|sacrific(?:e|es|ing))\b|[a-hKQRBN][a-h1-8]?x[a-h][1-8]|#/i;

const CASE_B_TACTICAL_TEXT_RX = /center_fork_trick|\b(?:fork(?:s|ed|ing)?|checkmate|mate|mating)\b|(?<!double-)\bcheck\b(?!\s+(?:first|that|this|before|out|in|whether|if|what|which|how|why))/i;

const USER_PROPOSED_Q_CUE_RX = /\b(?:should\s+i|could\s+i|can\s+i|what\s+(?:about|if\s+i)|why\s+not|is|would|how\s+about)\b/i;

const PROPER_OR_SAN_LEAD_RX = /^(?:I(?:'[a-z]+)?\b|White\b|Black\b|Stage\b|O-O(?:-O)?\b|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|Sicilian\b|French\b|Caro\b|Philidor\b|Lucena\b|Ruy\b|Italian\b|London\b|Slav\b|Nimzo\b|Petroff\b|Scandinavian\b|English\b|Catalan\b|Pirc\b|Alekhine\b|Benoni\b|Grunfeld\b|Grünfeld\b|Dutch\b|Scotch\b|Vienna\b|Evans\b|Najdorf\b|Dragon\b|Spanish\b|Berlin\b|Marshall\b|Tarrasch\b|Chigorin\b|Reti\b|Réti\b|Indian\b|Queen's\b|King's\b|Morphy\b|Capablanca\b|Tal\b|Fischer\b|Kasparov\b|Karpov\b|Carlsen\b)/;

const SKIPPING_MATTERS_LEAD_RX = new RegExp(
    `^(?:(?:Good\\s+thing\\s+you\\s+checked\\s+first|Good\\s+eye\\s+pausing\\s+to\\s+check|Glad\\s+you\\s+asked\\s+before\\s+playing)\\s*[—–-]\\s*)?Skipping\\s+(${SAN_WITH_DECOR})\\s+first\\s+matters\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*`,
    'i'
);

const OPENER_SKIPPING_MATTERS_RX = new RegExp(
    `^(Good\\s+thing\\s+you\\s+checked\\s+first|Good\\s+eye\\s+pausing\\s+to\\s+check|Glad\\s+you\\s+asked\\s+before\\s+playing)\\s*[—–-]\\s*skipping\\s+(${SAN_WITH_DECOR})\\s+first\\s+matters\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*`,
    'i'
);

const BARE_SKIPPING_MATTERS_RX = new RegExp(
    `^Skipping\\s+(${SAN_WITH_DECOR})\\s+first\\s+matters\\s*[—–-]\\s*after\\s+(${SAN_WITH_DECOR})\\s*,\\s*`,
    'i'
);

const NEXT_SENT_REJECTION_CUE_RX = /\b(?:not\s+yet|don't|do\s+not|skip(?:ping)?|avoid|hold\s+off|wait\s+before|never|premature|too\s+early|bad|mistake|blunder|weakens?|loses?|drops?|hangs?|runs?\s+into|doesn't\s+work|does\s+not\s+work|won't\s+work|instead\s+of|rather\s+than)\b/i;

const ENDGAME_BAD_SOCRATIC_SENT_RX = /\bwhich\s+(?:of\s+your\s+)?pieces?\s+is\s+doing\s+the\s+least\s+work\b|\bwhich\s+square\s+opens\s+up\s+for\s+your\s+least\s+active\s+piece\b|\bwhich\s+(?:sleeping|undeveloped)\s+(?:minor\s+)?piece\b|\b(?:sleeping|undeveloped)\s+(?:minor\s+)?piece\s+on\s+your\s+back\s+rank\b|^(?:after\s+this\s+move\s*,\s*)?(?:then\s+)?improve\s+your\s+least\s+active\s+piece\b/i;

const ENDGAME_TRAILING_LEAST_ACTIVE_RX = /(?:,\s*(?:and\s+)?|\s+and\s+|\s*[—–;]\s*)(?:then\s+)?improve\s+your\s+least\s+active\s+piece(?:\s+toward\s+the\s+center)?(?:\s+while\s+[^.!?]+)?(?=[.!?]|$)/gi;

const ROOK_SWING_FILE_Q_RX = /^(?:(?:Once|After|When)\s+[^?]*?\b([a-h])-file\b[^?]*?,\s*)?(?:(?:Once|After|When)\s+[^?,]+,\s*)?which\s+(?:of\s+your\s+)?rooks?\s+(?:should|wants?\s+to)\s+swing\s+over\s+to\s+(?:the\s+([a-h])-file|that\s+file)\b[^?]*\?$/i;

const SOLVED_MATE_SAN_RX = new RegExp(`\\b${SAN_CORE}#`);
const MATE_IN_1_TEXT_RX = /\b(?:delivers?\s+(?:immediate\s+)?(?:check)?mate|immediate\s+(?:check)?mate|mate\s+in\s+(?:1|one)|is\s+(?:instant\s+|immediate\s+)?checkmate|finishes?\s+with\s+checkmate)\b/i;

const OPENER_POOLS = Object.freeze({
    discouraged: Object.freeze([
        "Don't give up yet—",
        "Hold on—you're very much alive here! ",
        "Stay in the fight—"
    ]),
    counterfactualBad: Object.freeze([
        'Good thing you checked first—',
        'Good eye pausing to check—',
        'Glad you asked before playing—'
    ]),
    counterfactualGood: Object.freeze([
        'Good instinct checking that—'
    ]),
    mythBust: Object.freeze([
        'Common myth—'
    ])
});

// ---------------------------------------------------------------------------
// Small pure utilities
// ---------------------------------------------------------------------------

function wordCount(text) {
    if (!text || typeof text !== 'string') return 0;
    const matches = text.match(/[\p{L}\p{N}'’#-]+/gu);
    return matches ? matches.length : 0;
}

function stripSanDecor(san) {
    return String(san || '')
        .trim()
        .replace(/^\.{1,3}/, '')
        .replace(/[+#!?]+$/g, '');
}

function fnv1aHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function lowercaseLeadIfSafe(text) {
    if (!text || typeof text !== 'string') return '';
    if (PROPER_OR_SAN_LEAD_RX.test(text)) return text;
    if (text === 'A' || /^A\s/.test(text)) {
        return 'a' + text.slice(1);
    }
    if (/^[A-Z][a-z]/.test(text)) {
        return text[0].toLowerCase() + text.slice(1);
    }
    return text;
}

function safeChess(fen) {
    if (!fen || typeof fen !== 'string' || !fen.trim()) return null;
    try {
        return new Chess(fen.trim());
    } catch {
        return null;
    }
}

function isInCheck(board) {
    return typeof board.inCheck === 'function' ? board.inCheck() : board.in_check();
}

function isCheckmate(board) {
    return typeof board.isCheckmate === 'function' ? board.isCheckmate() : board.in_checkmate();
}

function isStalemate(board) {
    return typeof board.isStalemate === 'function' ? board.isStalemate() : board.in_stalemate();
}

function isDraw(board) {
    return typeof board.isDraw === 'function' ? board.isDraw() : board.in_draw();
}

function resolvePlayerColor(playerColor, brief, board) {
    const c = String(playerColor || brief?.playerColor || '').toLowerCase();
    if (c === 'w' || c === 'white') return 'w';
    if (c === 'b' || c === 'black') return 'b';
    return board ? board.turn() : 'w';
}

function escapeRx(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Step 1: Robotic-Syntax & Template-Stutter Eraser (SAN-preserving)
// ---------------------------------------------------------------------------

function fixUnclosedParens(text) {
    if (!text || (!text.includes('(') && !text.includes(')'))) return text;
    // Remove empty parentheses first
    let s = text.replace(/\(\s*\)/g, '');
    let depth = 0;
    let out = '';

    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '(') {
            depth++;
            out += ch;
            continue;
        }
        if (ch === ')') {
            if (depth > 0) {
                depth--;
                out += ch;
            }
            // Drop stray unmatched closing paren
            continue;
        }
        if (depth > 0 && (ch === '.' || ch === '!' || ch === '?')) {
            const next = s[i + 1] || '';
            const next2 = s[i + 2] || '';
            const prevSlice = s.slice(Math.max(0, i - 3), i).toLowerCase();
            const isAbbrev = ch === '.' && (/(?:e\.g|i\.e|vs)$/.test(prevSlice) || next === '.');
            const atSentenceEnd = !next || (/\s/.test(next) && /[A-Z]/.test(next2));
            if (!isAbbrev && atSentenceEnd) {
                out = out.replace(/\s+$/, '');
                while (depth > 0) {
                    out += ')';
                    depth--;
                }
                out += ch;
                continue;
            }
        }
        out += ch;
    }

    if (depth > 0) {
        out = out.replace(/\s+$/, '');
        const trailingPunct = out.match(/([.!?]+)$/);
        if (trailingPunct) {
            out = out.slice(0, -trailingPunct[1].length).replace(/\s+$/, '') + ')'.repeat(depth) + trailingPunct[1];
        } else {
            out += ')'.repeat(depth);
        }
    }
    return out;
}

function replyRecommendsPawnMove(text, brief) {
    const candidateSans = [
        brief?.bestMove?.san,
        brief?.causal?.bestMove?.san,
        brief?.visualAnchors?.primarySan,
        brief?.criticalAnchors?.directBestMove,
        brief?.strategic?.primaryConcept?.recommendedMove
    ].filter(Boolean);

    for (const rawSan of candidateSans) {
        const clean = stripSanDecor(rawSan);
        if (PAWN_MOVE_SAN_RX.test(clean) && new RegExp(`(?<!\\w)${escapeRx(clean)}[+#!?]*(?!\\w)`).test(text)) {
            return true;
        }
    }
    if (/\bpromot(?:e|ing|ion)\b|=[QRBN]/i.test(text)) return true;
    if (PAWN_REC_IN_TEXT_RX.test(text)) return true;
    if (PAWN_SUBJ_REC_RX.test(text)) return true;
    return false;
}

function convertArrowChainsToSpoken(text) {
    if (!text || (!text.includes('->') && !text.includes('→'))) return text;
    return text.replace(ARROW_CHAIN_RX, chain => {
        const moves = chain.split(/\s*(?:-+>|→)\s*/).map(s => s.trim()).filter(Boolean);
        if (moves.length < 2) return chain;
        const first = moves[0];
        const last = moves[moves.length - 1];
        const isForcing = /[+#]/.test(first) || /#/.test(last);

        if (moves.length === 2) {
            return isForcing ? `${first}, forcing ${last}` : `${first}, then ${last}`;
        }
        if (moves.length === 3) {
            return isForcing
                ? `${first}, forcing ${moves[1]} and ${last}`
                : `${first}, then ${moves[1]}, ${last}`;
        }
        if (isForcing) {
            return `${first}, forcing ${moves.slice(1, -1).join(', ')}, and ${last}`;
        }
        return `${first}, then ${moves.slice(1).join(', ')}`;
    });
}

function fixBrokenFragments(text) {
    if (!text) return '';
    let s = text;
    // "Keep your active." -> "Keep your pieces active." (preserves "Keep your active bishop")
    s = s.replace(DANGLING_KEEP_ADJ_RX, '$1 pieces $2');
    // Remove trailing dangling clause like ", and keep your ." or "—protect your."
    s = s.replace(DANGLING_CLAUSE_TAIL_RX, '');
    // Remove standalone dangling sentence like "Keep your ." or "Keep your."
    s = s.replace(DANGLING_SENTENCE_RX, '');
    s = s.replace(DANGLING_BARE_POSSESSIVE_SENT_RX, '');
    return s.trim();
}

function lightStem(word) {
    let w = word;
    if (w.length >= 6 && w.endsWith('ing')) {
        w = w.slice(0, -3);
        if (w.length >= 4 && w[w.length - 1] === w[w.length - 2]) {
            w = w.slice(0, -1);
        }
    } else if (w.length >= 5 && w.endsWith('ies')) {
        w = w.slice(0, -3) + 'y';
    } else if (w.length >= 5 && /(?:ch|sh|x|z|ss)es$/.test(w)) {
        w = w.slice(0, -2);
    } else if (w.length >= 5 && w.endsWith('ed')) {
        w = w.slice(0, -2);
        if (w.length >= 4 && w[w.length - 1] === w[w.length - 2]) {
            w = w.slice(0, -1);
        }
    } else if (w.length >= 5 && w.endsWith('ly')) {
        w = w.slice(0, -2);
    } else if (w.length >= 4 && w.endsWith('s') && !w.endsWith('ss')) {
        w = w.slice(0, -1);
    }
    if (w.length >= 5 && w.endsWith('e')) {
        w = w.slice(0, -1);
    }
    return w;
}

function extractContentWordSet(clause) {
    const out = new Set();
    const tokens = String(clause || '').toLowerCase().match(/[a-z0-9]+/g);
    if (!tokens) return out;
    for (const tok of tokens) {
        if (tok.length < 2 || CONTENT_STOPWORDS.has(tok)) continue;
        out.add(lightStem(tok));
    }
    return out;
}

function splitSentencesSafe(text) {
    const sentences = [];
    let start = 0;
    let parenDepth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '(') {
            parenDepth++;
            continue;
        }
        if (ch === ')') {
            if (parenDepth > 0) parenDepth--;
            continue;
        }
        if (parenDepth === 0 && (ch === '.' || ch === '!' || ch === '?')) {
            const next = text[i + 1] || '';
            if (!next) {
                sentences.push(text.slice(start, i + 1).trim());
                start = i + 1;
                continue;
            }
            if (/\s/.test(next)) {
                const prevSlice = text.slice(Math.max(0, i - 4), i).toLowerCase();
                const isAbbrev = ch === '.' && (/(?:e\.g|i\.e|vs|mr|dr)$/.test(prevSlice) || /\d+$/.test(prevSlice) || text[i - 1] === '.');
                if (!isAbbrev) {
                    sentences.push(text.slice(start, i + 1).trim());
                    let j = i + 1;
                    while (j < text.length && /\s/.test(text[j])) j++;
                    start = j;
                    i = j - 1;
                }
            }
        }
    }
    if (start < text.length) {
        const rem = text.slice(start).trim();
        if (rem) sentences.push(rem);
    }
    return sentences;
}

function overlapRatio(currSet, otherSet) {
    if (!currSet.size || !otherSet.size) return 0;
    let hits = 0;
    for (const w of currSet) {
        if (otherSet.has(w)) hits++;
    }
    return hits / currSet.size;
}

function dedupeIntraSentenceClauses(sentence) {
    const sepMatch = sentence.match(/^(.+?)\s*(;|—)\s*(.+?)([.!?]?)$/);
    if (!sepMatch) return sentence;
    const [, left, , right, punct] = sepMatch;
    if (right.endsWith('?') || punct === '?') return sentence;
    const leftSans = extractSansAndSquares(left).sans;
    const rightSans = extractSansAndSquares(right).sans;
    for (const s of rightSans) {
        if (!leftSans.has(s)) return sentence;
    }
    const leftWords = extractContentWordSet(left);
    const rightWords = extractContentWordSet(right);
    if (rightWords.size >= 3 && overlapRatio(rightWords, leftWords) >= 0.7) {
        const cleanLeft = left.trim();
        return /[.!?]$/.test(cleanLeft) ? cleanLeft : `${cleanLeft}${punct || '.'}`;
    }
    return sentence;
}

function dedupeAdjacentSentences(text) {
    const rawSentences = splitSentencesSafe(text);
    if (rawSentences.length === 0) return text;
    if (rawSentences.length === 1) return dedupeIntraSentenceClauses(rawSentences[0]);

    const kept = [];
    const seenSans = new Set();

    for (let i = 0; i < rawSentences.length; i++) {
        const curr = dedupeIntraSentenceClauses(rawSentences[i]);
        if (!curr) continue;
        const currSans = extractSansAndSquares(curr).sans;
        const currWords = extractContentWordSet(curr);

        if (kept.length > 0) {
            const prev = kept[kept.length - 1];
            const prevIsQ = prev.text.endsWith('?');
            const currIsQ = curr.endsWith('?');
            let hasNewSan = false;
            for (const s of currSans) {
                if (!seenSans.has(s)) {
                    hasNewSan = true;
                    break;
                }
            }
            if (!hasNewSan && prevIsQ === currIsQ && !STAGE_LABEL_RX.test(curr)) {
                const exactSame = curr.toLowerCase().replace(/[.!?]+$/, '') === prev.text.toLowerCase().replace(/[.!?]+$/, '');
                if (exactSame || (currWords.size >= 3 && prev.words.size >= 3 && overlapRatio(currWords, prev.words) >= 0.55)) {
                    continue;
                }
            }
        }

        kept.push({ text: curr, words: currWords });
        for (const s of currSans) seenSans.add(s);
    }

    return kept.map(k => k.text).join(' ');
}

function cleanSkippingFirstMatters(text) {
    if (!text || !/skipping\s+/i.test(text)) return text;

    // 1. Drop redundant "Skipping <SAN> first matters—after <SAN>, ..." when the VERY NEXT sentence already rejects <SAN>
    const sentences = splitSentencesSafe(text);
    if (sentences.length >= 2) {
        const leadMatch = sentences[0].match(SKIPPING_MATTERS_LEAD_RX);
        if (leadMatch && stripSanDecor(leadMatch[1]) === stripSanDecor(leadMatch[2])) {
            const askedClean = stripSanDecor(leadMatch[1]);
            const nextSent = sentences[1];
            const mentionsAsked = new RegExp(`(?<!\\w)${escapeRx(askedClean)}[+#!?]*(?!\\w)`).test(nextSent);
            if (mentionsAsked && NEXT_SENT_REJECTION_CUE_RX.test(nextSent)) {
                return sentences.slice(1).join(' ').trim();
            }
        }
    }

    // 2. Collapse double-em-dash opener chain: "Good thing you checked first—skipping X first matters—after X, " -> "Good thing you checked first: after X, "
    const collapsed = text.replace(OPENER_SKIPPING_MATTERS_RX, (full, opener, san1, san2) => {
        if (stripSanDecor(san1) === stripSanDecor(san2)) {
            return `${opener}: after ${san2}, `;
        }
        return full;
    });
    return collapsed;
}

function isThemeStopword(tok) {
    return CONTENT_STOPWORDS.has(tok) || THEME_EXTRA_STOPWORDS.has(tok);
}

function extractThemeStemsAndTrigrams(sentence) {
    const stems = new Set();
    const stemSeq = [];
    const trigrams = new Set();
    const rawWords = [];

    // Split on whitespace/punctuation while preserving hyphenated subwords & skipping SANs
    const rawTokens = String(sentence || '').match(/[A-Za-z0-9+#!?'-]+/g);
    if (!rawTokens) return { stems, trigrams };

    for (const rawTok of rawTokens) {
        const cleaned = rawTok.replace(/^['-]+|['-]+$/g, '');
        if (!cleaned) continue;
        if (SAN_FULL_TOKEN_RX.test(cleaned)) continue;

        const parts = cleaned.split('-');
        for (const part of parts) {
            if (!part || /\d/.test(part)) continue;
            const low = part.toLowerCase().replace(/'s$/g, '').replace(/'/g, '');
            if (!low || !/^[a-z]+$/.test(low)) continue;
            rawWords.push(low);
            if (low.length >= 4 && !isThemeStopword(low)) {
                const st = lightStem(low);
                if (st.length >= 3) {
                    stems.add(st);
                    stemSeq.push(st);
                }
            }
        }
    }

    // 1. Consecutive 3-word raw phrases (stemmed) where start/end are non-stopwords & >= 2 non-stopwords with >= 1 distinctive stem
    for (let i = 0; i + 2 < rawWords.length; i++) {
        const w0 = rawWords[i];
        const w1 = rawWords[i + 1];
        const w2 = rawWords[i + 2];
        if (isThemeStopword(w0) || isThemeStopword(w2)) continue;
        const s0 = lightStem(w0);
        const s1 = lightStem(w1);
        const s2 = lightStem(w2);
        const nonStopCount = (isThemeStopword(w0) ? 0 : 1) + (isThemeStopword(w1) ? 0 : 1) + (isThemeStopword(w2) ? 0 : 1);
        const hasDistinctive = (!isThemeStopword(w0) && w0.length >= 4 && !BASIC_PIECE_STEMS.has(s0))
            || (!isThemeStopword(w1) && w1.length >= 4 && !BASIC_PIECE_STEMS.has(s1))
            || (!isThemeStopword(w2) && w2.length >= 4 && !BASIC_PIECE_STEMS.has(s2));
        if (nonStopCount >= 2 && hasDistinctive) {
            if (nonStopCount === 3 || (w0.length >= 4 && w2.length >= 4)) {
                trigrams.add(`r:${s0} ${s1} ${s2}`);
            }
        }
    }

    // 2. Consecutive 3-stem content trigrams (>= 4-char non-stopword stems, catches "trapped in the center", "queen-and-bishop battery", etc.)
    for (let i = 0; i + 2 < stemSeq.length; i++) {
        const a = stemSeq[i];
        const b = stemSeq[i + 1];
        const c = stemSeq[i + 2];
        if (a === b || b === c || a === c) continue;
        const distinctiveCount = (!BASIC_PIECE_STEMS.has(a) ? 1 : 0)
            + (!BASIC_PIECE_STEMS.has(b) ? 1 : 0)
            + (!BASIC_PIECE_STEMS.has(c) ? 1 : 0);
        if (distinctiveCount >= 1) {
            trigrams.add(`c:${a} ${b} ${c}`);
        }
    }

    return { stems, trigrams };
}

function sentenceHasNewConcreteSan(sentence, seenSans, seenSquares) {
    for (const m of String(sentence || '').matchAll(SAN_TOKEN_GLOBAL_RX)) {
        const norm = stripSanDecor(m[1]);
        if (!norm) continue;
        if (seenSans.has(norm)) continue;
        if (BARE_SQUARE_TOKEN_RX.test(norm) && seenSquares.has(norm.toLowerCase())) {
            const before = sentence.slice(Math.max(0, m.index - 20), m.index);
            const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 14);
            if (PRE_SQUARE_PREP_RX.test(before) || POST_SQUARE_NOUN_RX.test(after)) {
                continue;
            }
        }
        return true;
    }
    return false;
}

export function deduplicateRepeatedThemeSentences(text) {
    if (!text || typeof text !== 'string') return '';
    const sentences = splitSentencesSafe(text);
    if (sentences.length <= 1) return text;

    const kept = [];
    const seenSans = new Set();
    const seenSquares = new Set();
    const seenStems = new Set();
    const seenTrigrams = new Set();

    const recordSentence = (sent, stems, trigrams) => {
        kept.push(sent);
        const ent = extractSansAndSquares(sent);
        for (const s of ent.sans) {
            seenSans.add(s);
            const dest = s.match(/([a-h][1-8])(?:=[QRBN])?$/);
            if (dest) seenSquares.add(dest[1].toLowerCase());
        }
        for (const sq of ent.squares) seenSquares.add(sq);
        for (const st of stems) seenStems.add(st);
        for (const tg of trigrams) seenTrigrams.add(tg);
    };

    for (let i = 0; i < sentences.length; i++) {
        const curr = sentences[i];
        if (!curr) continue;
        const { stems: currStems, trigrams: currTrigrams } = extractThemeStemsAndTrigrams(curr);

        // Always keep Sentence 0, questions, multi-stage plan steps (Stage 1 / Stage 2), and sentences with a new SAN
        if (
            kept.length === 0
            || curr.endsWith('?')
            || STAGE_LABEL_RX.test(curr)
            || sentenceHasNewConcreteSan(curr, seenSans, seenSquares)
        ) {
            recordSentence(curr, currStems, currTrigrams);
            continue;
        }

        // Check content-word stem overlap against union of S_0..S_{i-1}
        let hits = 0;
        for (const st of currStems) {
            if (seenStems.has(st)) hits++;
        }
        const ratio = currStems.size > 0 ? hits / currStems.size : 0;
        const highOverlap = currStems.size >= 2 && hits >= 2 && ratio >= 0.45;

        // Check distinctive 3-word phrase repeat against S_0..S_{i-1}
        let repeatedTrigram = false;
        for (const tg of currTrigrams) {
            if (seenTrigrams.has(tg)) {
                repeatedTrigram = true;
                break;
            }
        }

        if (highOverlap || repeatedTrigram) {
            continue;
        }

        recordSentence(curr, currStems, currTrigrams);
    }

    return kept.length ? kept.join(' ') : text;
}

function collapseRepeatedSafelyInSentence(sentence) {
    let seen = 0;
    return sentence.replace(SAFELY_WORD_RX, (match, offset, src) => {
        seen++;
        if (seen === 1) return match;
        return '\u0000REMOVE_SAFELY\u0000';
    })
        .replace(/[ \t]+\u0000REMOVE_SAFELY\u0000(?=[,.;!?—–]|$)/g, '')
        .replace(/[ \t]+\u0000REMOVE_SAFELY\u0000[ \t]+/g, ' ')
        .replace(/\u0000REMOVE_SAFELY\u0000[ \t]*/g, '');
}

function collapseDoubleColorTagParensInSentence(sentence) {
    const seenColors = new Set();
    return sentence.replace(COLOR_TAG_PAREN_RX, (full, colorTag, offset, src) => {
        const key = colorTag.toLowerCase();
        if (seenColors.has(key)) return '';
        const beforeWindow = src.slice(Math.max(0, offset - 28), offset).toLowerCase();
        if (beforeWindow.includes(key)) {
            seenColors.add(key);
            return '';
        }
        seenColors.add(key);
        return full;
    });
}

function cleanStutterAndClunkyPhrasing(text) {
    if (!text) return '';
    let s = text;

    // 1. Strip leaked generic endgame coordination question if present
    if (GENERIC_ENDGAME_COORDINATE_Q_RX.test(s)) {
        const sents = splitSentencesSafe(s);
        const filtered = sents.filter(sent => !GENERIC_ENDGAME_COORDINATE_Q_RX.test(sent));
        if (filtered.length > 0) {
            s = filtered.join(' ');
        } else {
            s = s.replace(GENERIC_ENDGAME_COORDINATE_Q_RX, '').trim();
        }
    }

    // 2. "rear checks from behind" -> "checks from behind"
    s = s.replace(REAR_CHECKS_FROM_BEHIND_RX, (_, rearWord, rest) => {
        if (/^[A-Z]/.test(rearWord)) {
            return rest[0].toUpperCase() + rest.slice(1);
        }
        return rest;
    });

    // 3. "100% completely legal" -> "completely legal" (preserving sentence-start capitalization)
    s = s.replace(HUNDRED_PERCENT_COMPLETELY_RX, (full, rest, offset, src) => {
        const before = src.slice(0, offset);
        const atSentStart = offset === 0 || /[.!?]\s+$/.test(before);
        return atSentStart ? rest[0].toUpperCase() + rest.slice(1) : rest;
    });

    // 4. "keeping your queen active keeping pressure" -> "keeping your queen active with pressure"
    s = s.replace(KEEPING_ACTIVE_KEEPING_RX, '$1 with $2');

    // 5. Per-sentence repeated "safely" & double "(light-squared)" / "(dark-squared)" cleanup
    const hasSafely = /\bsafely\b/i.test(s);
    const hasColorParen = /\((?:light|dark)-squared\)/i.test(s);
    if (hasSafely || hasColorParen) {
        const sents = splitSentencesSafe(s);
        const cleaned = sents.map(sent => {
            let out = sent;
            if (hasSafely && (out.match(SAFELY_WORD_RX)?.length || 0) >= 2) {
                out = collapseRepeatedSafelyInSentence(out);
            }
            if (hasColorParen && /\((?:light|dark)-squared\)/i.test(out)) {
                out = collapseDoubleColorTagParensInSentence(out);
            }
            return out;
        });
        s = cleaned.join(' ');
    }

    return s;
}

function matchInitialCase(sample, replacement) {
    if (!sample || !replacement) return replacement;
    if (/^[A-Z]/.test(sample)) {
        return replacement[0].toUpperCase() + replacement.slice(1);
    }
    return replacement;
}

export function isElo1000Plus(brief = null, opts = {}) {
    const numCandidates = [
        opts?.elo,
        brief?.elo,
        brief?.playerElo,
        brief?.studentElo,
        brief?.pedagogy?.elo,
        brief?.pedagogy?.playerElo,
        brief?.pedagogy?.studentElo
    ];
    for (const c of numCandidates) {
        if (typeof c === 'number' && Number.isFinite(c)) {
            return c >= 1000;
        }
    }

    const bandCandidates = [
        opts?.eloBand,
        brief?.eloBand,
        brief?.studentEloBand,
        brief?.pedagogy?.eloBand
    ];
    for (const raw of bandCandidates) {
        if (raw == null) continue;
        const s = String(raw).trim().toLowerCase();
        if (!s) continue;
        if (s === '0-600' || s === '600-1000' || s === 'under-1000' || s === 'beginner') return false;
        if (s === '1000-1300' || s === '1300-1600' || s === '1600-2000' || s === '2000+' || s === '1600+' || s === 'intermediate' || s === 'advanced' || s === 'club') {
            return true;
        }
        const m = s.match(/^(\d{3,4})(?:\s*[-–+]|$)/);
        if (m) {
            return parseInt(m[1], 10) >= 1000;
        }
    }
    return false;
}

export function applyElo1000RegisterCleanup(text) {
    if (!text || typeof text !== 'string') return '';
    if (!ELO_1000_REGISTER_PRECHECK_RX.test(text)) return text;

    let s = text;
    // 1. "wake up your sleeping teammates/pieces" -> "activate your undeveloped pieces"
    s = s.replace(WAKE_UP_SLEEPING_RX, (_, wakeVerb, poss, noun) => {
        const isGerund = /ing\b/i.test(wakeVerb);
        const verb = matchInitialCase(wakeVerb, isGerund ? 'activating' : 'activate');
        const lowNoun = noun.toLowerCase();
        const mappedNoun = lowNoun === 'teammates'
            ? 'pieces'
            : lowNoun === 'teammate'
                ? 'piece'
                : noun;
        return `${verb} ${poss} undeveloped ${mappedNoun}`;
    });
    // 2. "a sleeping (minor) piece" -> "an undeveloped (minor) piece"
    s = s.replace(A_SLEEPING_PIECE_RX, (_, art, noun) => {
        const anArt = matchInitialCase(art, 'an');
        const mappedNoun = noun.toLowerCase() === 'teammate' ? 'piece' : noun;
        return `${anArt} undeveloped ${mappedNoun}`;
    });
    // 3. "sleeping teammates" / "sleeping (minor) piece(s)"
    s = s.replace(SLEEPING_TEAMMATES_RX, m => matchInitialCase(m, 'undeveloped pieces'));
    s = s.replace(SLEEPING_TEAMMATE_RX, m => matchInitialCase(m, 'undeveloped piece'));
    s = s.replace(SLEEPING_PIECE_RX, (m, noun) => `${matchInitialCase(m, 'undeveloped')} ${noun}`);

    // 4. "Look both ways like crossing a street before every move"
    s = s.replace(CROSSING_STREET_FULL_RX, (m, offset, src) => {
        const before = src.slice(Math.max(0, offset - 28), offset);
        if (/(?:remember\s+to|always|try\s+to|don't\s+forget\s+to|make\s+sure\s+to)\s+$/i.test(before)) {
            return 'scan opponent threats and confirm your target square is safe before committing to a move';
        }
        return matchInitialCase(m, 'before committing to a move, scan opponent threats and confirm your target square is safe');
    });
    s = s.replace(CROSSING_STREET_SHORT_RX, m =>
        matchInitialCase(m, 'scan opponent threats and confirm your target square is safe')
    );

    // 5. "patzer" & overly juvenile phrasing
    s = s.replace(PATZER_PROVERB_RX, m => matchInitialCase(m, 'automatic checks without a concrete follow-up'));
    s = s.replace(A_PATZER_NOUN_RX, (_, art, noun) => `${matchInitialCase(art, 'an')} impulsive ${noun}`);
    s = s.replace(PATZER_NOUN_RX, (m, noun) => `${matchInitialCase(m, 'impulsive')} ${noun}`);
    s = s.replace(PATZERS_PLURAL_RX, m => matchInitialCase(m, 'impulsive players'));
    s = s.replace(PATZER_SINGLE_RX, m => matchInitialCase(m, 'impulsive'));
    s = s.replace(CHESS_BUDDIES_RX, m => matchInitialCase(m, 'pieces'));
    s = s.replace(CHESS_BUDDY_RX, m => matchInitialCase(m, 'piece'));
    s = s.replace(BABY_STEPS_RX, m => matchInitialCase(m, 'measured steps'));
    s = s.replace(OOPSIE_RX, m => matchInitialCase(m, 'slip'));
    s = s.replace(SUPER_DUPER_RX, m => matchInitialCase(m, 'strongly'));

    return s;
}

function cleanRoboticSyntax(rawReply, brief) {
    let text = String(rawReply || '').trim();
    if (!text) return '';

    // 0. Strip redundant "Skipping <SAN> first matters—after <SAN>," & collapse double-em-dash opener chains
    text = cleanSkippingFirstMatters(text);

    // 0b. Fix subject-verb agreement slip ("it cut off their king" -> "it cuts off their king")
    text = text.replace(/\b(it)\s+cut\s+off\s+(their|the(?:\s+enemy)?)\s+king\b/gi, '$1 cuts off $2 king');

    // 1. Strip redundant parenthetical SAN echoes: "with Bxg6 (Bxg6)" -> "with Bxg6"
    text = text.replace(PAREN_SAN_ECHO_RX, (full, outer, inner) => {
        if (stripSanDecor(outer) === stripSanDecor(inner)) {
            return outer;
        }
        return full;
    });

    // 2. Fix unclosed parentheses cleanly: "(foo." -> "(foo)."
    text = fixUnclosedParens(text);

    // 3. Convert arrow-heavy move chains ("a5 -> bxa5 -> bxa5", "Rh8+ → Kxh8 → Qh7#") into smooth spoken English
    text = convertArrowChainsToSpoken(text);

    // 4. Replace stiff "Best move X: ..." and "Best move: X — ..." -> "Play X—..."
    text = text.replace(BEST_MOVE_COLON_RX, (full, lead, san, offset, src) => {
        const afterIdx = offset + full.length;
        const rest = src.slice(afterIdx);
        return rest ? `${lead}Play ${san}—` : `${lead}Play ${san}`;
    });
    text = text.replace(BEST_MOVE_COLON_DASH_RX, (full, lead, san) => `${lead}Play ${san}—`);

    // 4b. Lowercase plain English non-SAN/non-proper-noun capitalized word right after any em-dash
    //     e.g. "Skip Nxf7 — Keep your" -> "Skip Nxf7 — keep your", "Play Nf3—It develops" -> "Play Nf3—it develops"
    text = text.replace(
        /(\s*—\s*)([A-Z](?:[a-z][^\s]*|\b))/g,
        (full, dash, firstWord) => `${dash}${lowercaseLeadIfSafe(firstWord)}`
    );

    // 5. Smooth robotic "runs into trouble—after X, ..." when X is repeated
    text = text.replace(RUNS_INTO_TROUBLE_REPEAT_RX, (full, san1, san2) => {
        if (stripSanDecor(san1) === stripSanDecor(san2)) {
            return 'runs into trouble because ';
        }
        return full;
    });
    text = text.replace(RUNS_INTO_TROUBLE_SAME_SUBJ_RX, (full, san1, san2, offset, src) => {
        if (stripSanDecor(san1) === stripSanDecor(san2)) {
            const nextSlice = src.slice(offset + full.length);
            if (/\b(?:queen|rook|bishop|knight|king|pawn)\s+on\s+[a-h][1-8]\b/i.test(nextSlice.slice(0, 120))
                || new RegExp(`^${SAN_WITH_DECOR}\\s+[a-z]+ing\\b`).test(nextSlice)) {
                return `${san1} runs into trouble—after ${san2}, `;
            }
            return `${san1} runs into trouble because `;
        }
        return full;
    });

    // 6. Smooth "doesn't work here—after X, pushing X" -> "doesn't work here because pushing X"
    text = text.replace(DOESNT_WORK_REPEAT_RX, (full, neg, herePart, san1, verbPart, san2) => {
        if (stripSanDecor(san1) === stripSanDecor(san2)) {
            return `${neg} work${herePart || ''} because ${verbPart || ''}${san2}`;
        }
        return full;
    });
    text = text.replace(DOESNT_WORK_SAME_SUBJ_RX, (full, san1, neg, herePart, san2, offset, src) => {
        if (stripSanDecor(san1) === stripSanDecor(san2)) {
            const nextSlice = src.slice(offset + full.length);
            // Keep "after <SAN>," whenever a post-move piece square ("queen on a8", "knight on e5") or bare SAN participle follows!
            if (/\b(?:queen|rook|bishop|knight|king|pawn)\s+on\s+[a-h][1-8]\b/i.test(nextSlice.slice(0, 120))
                || new RegExp(`^${SAN_WITH_DECOR}\\s+[a-z]+ing\\b`).test(nextSlice)) {
                return `${san1} ${neg} work${herePart || ''}—after ${san2}, `;
            }
            return `${san1} ${neg} work${herePart || ''} because `;
        }
        return full;
    });

    // Lowercase safe English word immediately after "because " when it came from template splicing
    text = text.replace(/\b(because\s+)(They|Their|Your|It|This|That|You|Pushing|Playing|Moving|Taking|Capturing|Advancing|Grabbing)\b/g,
        (_, lead, word) => `${lead}${word.toLowerCase()}`
    );

    // 7. Fix contradictory "before pushing pawns" when recommending a pawn move / promotion
    if (/\bbefore\s+pushing\s+(?:more\s+)?pawns\b/i.test(text) && replyRecommendsPawnMove(text, brief)) {
        text = text.replace(/\bbefore\s+pushing\s+(?:more\s+)?pawns\s+or\s+attacking\s+elsewhere\b/gi, 'before attacking elsewhere');
        text = text.replace(/\bbefore\s+pushing\s+(?:more\s+)?pawns\b/gi, 'before chasing side plans');
    }

    // 8. Repair or strip broken dangling fragments ("Keep your active.", "Keep your .")
    text = fixBrokenFragments(text);

    // 8b. Clean general template stutters, repeated "safely", double color tags, and leaked generic questions
    text = cleanStutterAndClunkyPhrasing(text);

    // 9. Tidy whitespace & punctuation artifacts without touching SANs
    text = text
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([,.;!?])/g, '$1')
        .replace(/,\./g, '.')
        .replace(/—\s*—/g, '—')
        .replace(/([—–])\./g, '.')
        .replace(/(?<!\.)\.\.(?!\.)/g, '.')
        .trim();

    // 10. Merge/dedupe near-duplicate adjacent sentences & intra-sentence clauses
    text = dedupeAdjacentSentences(text);

    // 11. Compress intra-reply theme echoes across earlier sentences S_0..S_{i-1} (preserving S_0, questions, Stage 1/2, and new SANs)
    text = deduplicateRepeatedThemeSentences(text);

    return text.trim();
}

// ---------------------------------------------------------------------------
// Step 2: Warm, Elo-Calibrated Human Openers
// ---------------------------------------------------------------------------

function pickDeterministic(pool, seedKey) {
    if (!pool || !pool.length) return '';
    return pool[fnv1aHash(seedKey) % pool.length];
}

function chooseWarmOpener(text, brief, { fen = '', question = '' } = {}) {
    if (!text || wordCount(text) > 68) return '';
    if (EXISTING_CONVERSATIONAL_LEAD_RX.test(text)) return '';

    const q = String(question || brief?.question || '');
    const seedKey = (fen || q) ? `${fen}|${q}` : text.slice(0, 32);
    const isImmediateMateIn1 = SOLVED_MATE_SAN_RX.test(text)
        || MATE_IN_1_TEXT_RX.test(text)
        || Boolean(brief?.activeForcedMate?.active && brief?.activeForcedMate?.mateIn === 1);

    // 1. Discouraged student + reply offers a real tactic / save / perpetual / resource
    if (DISCOURAGED_Q_RX.test(q) && POSITIVE_RESOURCE_REPLY_RX.test(text) && !HOPELESS_REPLY_RX.test(text)) {
        return pickDeterministic(OPENER_POOLS.discouraged, seedKey);
    }

    // 2. Bad candidate move counterfactual caught
    const cfVerdict = String(brief?.causal?.counterfactual?.verdict || '').toLowerCase();
    if (cfVerdict === 'blunder' || cfVerdict === 'mistake') {
        return pickDeterministic(OPENER_POOLS.counterfactualBad, seedKey);
    }

    // 3. Myth-busting moment (explicitly flagged or general myth question with non-tactical explanation)
    const isMythBust = Boolean(
        brief?.pedagogy?.mythBust
        || brief?.mythBust
        || (MYTH_QUESTION_RX.test(q) && !TACTICAL_REPLY_RX.test(text) && !isImmediateMateIn1)
    );
    if (isMythBust) {
        return pickDeterministic(OPENER_POOLS.mythBust, seedKey);
    }

    // 4. Never clutter immediate mate-in-1 or replies that already open with strong direct momentum
    if (isImmediateMateIn1) return '';
    if (STRONG_DIRECT_LEAD_RX.test(text) || STARTS_WITH_SAN_RX.test(text)) return '';

    // 5. Selective validation ONLY when user actually proposed a specific candidate move/square
    const userProposedMove = Boolean(
        brief?.causal?.counterfactual?.askedSan
        || (USER_PROPOSED_Q_CUE_RX.test(q) && CONCRETE_SAN_OR_SQ_RX.test(q))
    );
    if (
        userProposedMove
        && (cfVerdict === 'best' || cfVerdict === 'good' || cfVerdict === 'excellent' || cfVerdict === 'playable')
    ) {
        return pickDeterministic(OPENER_POOLS.counterfactualGood, seedKey);
    }

    // Straightforward tactical/positional explanations speak for themselves cleanly
    return '';
}

function applyWarmOpener(text, opener) {
    if (!opener) return text;
    if (/[!.?]\s*$/.test(opener)) {
        return `${opener.trimEnd()} ${text}`;
    }
    // Avoid double em-dash chains on counterfactualBad openers:
    // "Good thing you checked first—" + "Skipping X first matters—after X, ..." -> "Good thing you checked first: after X, ..."
    if (OPENER_POOLS.counterfactualBad.includes(opener)) {
        const cleanOpener = opener.replace(/\s*—\s*$/, '');
        const skipMatch = text.match(BARE_SKIPPING_MATTERS_RX);
        if (skipMatch && stripSanDecor(skipMatch[1]) === stripSanDecor(skipMatch[2])) {
            const rest = text.slice(skipMatch[0].length);
            return `${cleanOpener}: after ${skipMatch[2]}, ${rest}`;
        }
        const firstSent = splitSentencesSafe(text)[0] || text;
        if (firstSent.includes('—')) {
            return `${cleanOpener}: ${lowercaseLeadIfSafe(text)}`;
        }
    }
    // Em-dash or colon lead: lowercase safe plain English starts, never SANs or proper nouns
    const joinedBody = lowercaseLeadIfSafe(text);
    return `${opener}${joinedBody}`;
}

// ---------------------------------------------------------------------------
// Step 3: Board-Verified, Non-Self-Answering Socratic Spark
// ---------------------------------------------------------------------------

function inspectBoard(board) {
    const raw = board.board();
    const counts = {
        w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
        b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }
    };
    const pawns = { w: [], b: [] };
    const backRankMinors = { w: [], b: [] };
    const filePawns = {
        w: new Int8Array(8),
        b: new Int8Array(8)
    };
    const heavyFiles = {
        w: new Set(),
        b: new Set()
    };
    const rookFiles = {
        w: new Set(),
        b: new Set()
    };
    const pieceAt = new Map();

    for (let row = 0; row < 8; row++) {
        const r = 7 - row; // 0..7 (rank 1..8)
        const line = raw[row];
        for (let f = 0; f < 8; f++) {
            const cell = line[f];
            if (!cell) continue;
            const sq = FILES[f] + (r + 1);
            const c = cell.color;
            const t = cell.type;
            counts[c][t]++;
            pieceAt.set(sq, { type: t, color: c });
            if (t === 'p') {
                pawns[c].push({ f, r, sq });
                filePawns[c][f]++;
            } else if ((t === 'n' || t === 'b') && ((c === 'w' && r === 0) || (c === 'b' && r === 7))) {
                backRankMinors[c].push({ type: t, sq });
            } else if (t === 'r' || t === 'q') {
                heavyFiles[c].add(f);
                if (t === 'r') rookFiles[c].add(f);
            }
        }
    }

    const fenParts = board.fen().split(/\s+/);
    const castlingField = fenParts[2] || '-';
    const parsedFullmove = parseInt(fenParts[5], 10);
    const fullmove = Number.isFinite(parsedFullmove) && parsedFullmove > 0 ? parsedFullmove : 1;
    const nonKingByColor = {
        w: counts.w.p + counts.w.n + counts.w.b + counts.w.r + counts.w.q,
        b: counts.b.p + counts.b.n + counts.b.b + counts.b.r + counts.b.q
    };
    const nonKingCount = nonKingByColor.w + nonKingByColor.b;
    const nonKingNonPawnByColor = {
        w: counts.w.n + counts.w.b + counts.w.r + counts.w.q,
        b: counts.b.n + counts.b.b + counts.b.r + counts.b.q
    };
    const totalNonKingNonPawn = nonKingNonPawnByColor.w + nonKingNonPawnByColor.b;

    return {
        counts,
        pawns,
        backRankMinors,
        filePawns,
        heavyFiles,
        rookFiles,
        pieceAt,
        castlingField,
        fullmove,
        nonKingByColor,
        nonKingCount,
        nonKingNonPawnByColor,
        totalNonKingNonPawn
    };
}

function hasCentralPawnChain(pawnList) {
    // At least 2 diagonally connected central pawns on files c/d/e/f (f in 2..5)
    const central = pawnList.filter(p => p.f >= 2 && p.f <= 5);
    if (central.length < 2) return false;
    for (let i = 0; i < central.length; i++) {
        for (let j = i + 1; j < central.length; j++) {
            if (Math.abs(central[i].f - central[j].f) === 1 && Math.abs(central[i].r - central[j].r) === 1) {
                return true;
            }
        }
    }
    return false;
}

function extractSansAndSquares(text) {
    const sans = new Set();
    const rawSans = [];
    const squares = new Set();
    for (const m of String(text || '').matchAll(SAN_TOKEN_GLOBAL_RX)) {
        const norm = stripSanDecor(m[1]);
        if (norm) {
            sans.add(norm);
            rawSans.push(m[1]);
        }
    }
    for (const m of String(text || '').matchAll(SQUARE_GLOBAL_RX)) {
        squares.add(m[1].toLowerCase());
    }
    return { sans, rawSans, squares };
}

function hasRecommendedMoveInText(text, brief, board, me) {
    const { sans } = extractSansAndSquares(text);
    const briefCands = [
        brief?.bestMove?.san,
        brief?.causal?.bestMove?.san,
        brief?.visualAnchors?.primarySan,
        brief?.criticalAnchors?.directBestMove,
        brief?.criticalAnchors?.prophylaxisMove,
        brief?.strategic?.primaryConcept?.recommendedMove
    ].filter(Boolean).map(stripSanDecor);

    for (const c of briefCands) {
        if (c && sans.has(c)) return true;
    }
    if (new RegExp(`\\b(?:play|try|go\\s+with|start\\s+with|push|castle\\s+with|break\\s+with|strike\\s+with|answer\\s+with|defend\\s+with)\\s+${SAN_WITH_DECOR}\\b`, 'i').test(text)) {
        return true;
    }
    if (board && board.turn() === me) {
        const legal = board.moves();
        for (const l of legal) {
            const norm = stripSanDecor(l);
            if (sans.has(norm) && !isMoveNegatedInText(text, norm)) {
                return true;
            }
        }
    }
    return false;
}

function isMoveNegatedInText(text, cleanSan) {
    const esc = escapeRx(cleanSan);
    const beforeRx = new RegExp(`\\b(?:avoid|skip|don't\\s+play|do\\s+not\\s+play|instead\\s+of|rather\\s+than|not|never\\s+play|why\\s+not|against|prevents?|stops?)\\s+${esc}[+#!?]*\\b`, 'i');
    const afterRx = new RegExp(`\\b${esc}[+#!?]*\\s+(?:doesn't|does\\s+not|won't|will\\s+not|runs\\s+into|blunders|loses|drops|hangs|fails|is\\s+a\\s+(?:blunder|mistake|bad))\\b`, 'i');
    return beforeRx.test(text) || afterRx.test(text);
}

function validateStrategicSocraticCue(cue, text, brief, board, boardInfo, me) {
    const trimmed = String(cue || '').trim();
    if (!trimmed || !trimmed.endsWith('?')) return false;
    if (GENERIC_ENDGAME_COORDINATE_Q_RX.test(trimmed)) return false;

    const opp = me === 'w' ? 'b' : 'w';

    // 0. Reject mismatched piece-SAN claims like "knight reroutes with <SAN>" when <SAN> is not a knight move
    const knightWithSanRx = /\bknight\s+(?:on\s+[a-h][1-8]\s+)?(?:reroutes?|rerouting|hops?|jumps?|maneuvers?|moves?)\s+(?:with|via)\s+([^\s,.;!?]+)/gi;
    for (const m of trimmed.matchAll(knightWithSanRx)) {
        const rawTok = m[1].replace(/^[*`'"(]+|[*`'")]+$/g, '');
        const claimedSan = stripSanDecor(rawTok);
        if (!/^N/.test(claimedSan)) return false;
    }

    // --- Board-truth validation ---
    if (board && boardInfo) {
        const myC = boardInfo.counts[me];
        const oppC = boardInfo.counts[opp];

        // 0b. Defending bare king (0 non-king pieces) cannot hunt/box in enemy king
        if (boardInfo.nonKingByColor[me] === 0) {
            if (/\b(?:remaining\s+escape\s+squares?|escape\s+squares?|take\s+away\s+from\s+their\s+king|box\s+in\s+their\s+king|cut\s+off\s+their\s+king|trap\s+their\s+king)\b/i.test(trimmed)) {
                return false;
            }
        }

        // 0c. "which [of your] piece[s] is doing the least work" invalid in endgames (nonKingCount <= 8, playerPieces <= 2, totalPieces <= 4) or after move 16
        if (/\bwhich\s+(?:of\s+your\s+)?pieces?\s+is\s+doing\s+the\s+least\s+work\b|\bwhich\s+square\s+opens\s+up\s+for\s+your\s+least\s+active\s+piece\b/i.test(trimmed)) {
            if (
                boardInfo.nonKingCount <= 8
                || boardInfo.fullmove > 16
                || boardInfo.nonKingNonPawnByColor[me] <= 2
                || boardInfo.totalNonKingNonPawn <= 4
            ) {
                return false;
            }
        }

        // 1. Pawn chain must have >= 2 diagonally connected central pawns (c/d/e/f)
        if (/\bpawn\s+chain\b/i.test(trimmed)) {
            const asksYour = /\byour\s+(?:\w+\s+)?pawn\s+chain\b/i.test(trimmed);
            const asksTheir = /\btheir\s+(?:\w+\s+)?pawn\s+chain\b/i.test(trimmed);
            const validChain = asksYour
                ? hasCentralPawnChain(boardInfo.pawns[me])
                : asksTheir
                    ? hasCentralPawnChain(boardInfo.pawns[opp])
                    : (hasCentralPawnChain(boardInfo.pawns[me]) || hasCentralPawnChain(boardInfo.pawns[opp]));
            if (!validChain) return false;
        }

        // 2. Piece existence checks (rook, bishop, knight, queen)
        const pieceChecks = [
            ['r', /\brooks?\b/i, /\btheir\s+(?:\w+\s+){0,2}rooks?\b/i, /\b(?:your|my|the|a|one|both|two)\s+(?:\w+\s+){0,2}rooks?\b/i],
            ['b', /\bbishops?\b/i, /\btheir\s+(?:\w+\s+){0,2}bishops?\b/i, /\b(?:your|my|the|a|one|both|two)\s+(?:\w+\s+){0,2}bishops?\b/i],
            ['n', /\bknights?\b/i, /\btheir\s+(?:\w+\s+){0,2}knights?\b/i, /\b(?:your|my|the|a|one|both|two)\s+(?:\w+\s+){0,2}knights?\b/i],
            ['q', /\bqueens?\b/i, /\btheir\s+(?:\w+\s+){0,2}queens?\b/i, /\b(?:your|my|the|a|one|both|two)\s+(?:\w+\s+){0,2}queens?\b/i]
        ];
        for (const [type, anyRx, theirRx, ownOrGenericRx] of pieceChecks) {
            if (!anyRx.test(trimmed)) continue;
            const onlyTheir = theirRx.test(trimmed) && !ownOrGenericRx.test(trimmed);
            if (onlyTheir) {
                if (oppC[type] === 0) return false;
            } else {
                if (myC[type] === 0) return false;
            }
        }
        if (/\b(?:two\s+bishops|bishop\s+pair|both\s+(?:your\s+)?bishops)\b/i.test(trimmed) && myC.b < 2) {
            return false;
        }
        if (/\b(?:two\s+rooks|both\s+(?:your\s+)?rooks|connected\s+rooks)\b/i.test(trimmed) && myC.r < 2) {
            return false;
        }

        // 3. Castling availability check
        if (/\bcastl(?:e|ed|ing)\b/i.test(trimmed)) {
            const hasRights = me === 'w' ? /[KQ]/.test(boardInfo.castlingField) : /[kq]/.test(boardInfo.castlingField);
            if (!hasRights) return false;
        }

        // 4. Sleeping / undeveloped back-rank piece check (only true opening / early middlegame)
        if (/\b(?:sleeping\s+(?:minor\s+)?piece|undeveloped|back[- ]rank\s+(?:piece|minor))\b/i.test(trimmed)) {
            if (
                boardInfo.backRankMinors[me].length === 0
                || boardInfo.fullmove > 14
                || boardInfo.nonKingCount < 18
                || boardInfo.nonKingNonPawnByColor[me] <= 2
                || boardInfo.totalNonKingNonPawn <= 4
            ) {
                return false;
            }
        }

        // 5. Named piece-on-square claims inside cue must match real board
        const pieceSqRx = /\b(your|their)\s+(?:[a-z-]+\s+)?(pawn|knight|bishop|rook|queen|king)\s+on\s+([a-h][1-8])\b/gi;
        const nameToType = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
        for (const m of trimmed.matchAll(pieceSqRx)) {
            const expectedColor = m[1].toLowerCase() === 'your' ? me : opp;
            const expectedType = nameToType[m[2].toLowerCase()];
            const sq = m[3].toLowerCase();
            const actual = boardInfo.pieceAt.get(sq);
            if (!actual || actual.color !== expectedColor || actual.type !== expectedType) {
                return false;
            }
        }
    }

    // 6. Recapture mention requires capture discussion in reply
    if (/\brecaptur/i.test(trimmed)) {
        const hasCaptureInText = /\b(?:captur|takes?|taking|swap|trade|exchange|grab)\b|x[a-h][1-8]/i.test(text);
        if (!hasCaptureInText) return false;
    }

    // --- Zero Self-Answering Checks ---
    const textEntities = extractSansAndSquares(text);
    const cueEntities = extractSansAndSquares(trimmed);
    const hasSetupPrefix = /^(?:after|once|when|if\s+you)\s+/i.test(trimmed);

    // A. Asks "which central break..." / "which pawn break..." when text already names a pawn break
    if (/\b(?:which|what)\s+(?:central\s+|pawn\s+)?break\b/i.test(trimmed)) {
        for (const s of textEntities.sans) {
            if (/^[cdef](?:x[a-h])?[3-6]$|^[a-h]x[cdef][3-6]$/.test(s) || /^[abgh][45]$/.test(s)) {
                return false;
            }
        }
        if (/\bpawn\s+break\b|\bbreak(?:s|ing)?\s+(?:open|the\s+center|with)\b/i.test(text) && textEntities.sans.size > 0) {
            return false;
        }
    }

    // B. Asks "which move..." / "what move..." / "how can you..." when text already gives a move
    if (/\b(?:which|what)\s+(?:forcing\s+|tactical\s+|exact\s+|winning\s+|defensive\s+|best\s+|single\s+)?move\b|\bhow\s+(?:can|do|should|could)\s+you\b/i.test(trimmed)) {
        if (hasRecommendedMoveInText(text, brief, board, me)) {
            // Allow only if cue explicitly asks about the *next* step after a setup move and text has <= 1 player move
            const asksNextFollowUp = hasSetupPrefix && /\bnext\b|\bfollow[- ]?up\b/i.test(trimmed);
            if (!asksNextFollowUp || textEntities.sans.size >= 2) {
                return false;
            }
        }
    }

    // C. Asks "what is their threat?" / "what are they threatening?" when text already states their threat
    if (/\bwhat(?:'s|\s+is|\s+are)\s+(?:their|black'?s|white'?s|the\s+opponent'?s)\s+(?:main\s+|biggest\s+|real\s+|next\s+)?(?:threat|idea|plan)\b|\bwhat\s+(?:is|are)\s+(?:they|black|white)\s+threatening\b|\bwhich\s+threat\b/i.test(trimmed)) {
        const textStatesThreat = /\b(?:threaten(?:s|ing)?|threat\s+is|wants?\s+to|aiming\s+(?:at|for)|stops?\s+\S+|prevents?\s+\S+|blunts?\s+\S+|guards?\s+[a-h][1-8]|defends?\s+[a-h][1-8]|covers?\s+[a-h][1-8]|delivers?\s+mate|wins?\s+your)\b/i.test(text);
        if (textStatesThreat) return false;
    }

    // D. Asks "which square..." when text already names the answer square beyond cue's premise squares
    if (/\b(?:which|what)\s+(?:key\s+|critical\s+|weak\s+|safe\s+|escape\s+|edge\s+|unguarded\s+|open\s+|target\s+)?squares?\b/i.test(trimmed)) {
        const extraSquaresInText = [];
        for (const sq of textEntities.squares) {
            if (!cueEntities.squares.has(sq)) {
                extraSquaresInText.push(sq);
            }
        }
        // If cue asks about a square that loses its guard / opens up / piece targets / king escapes,
        // and text ALREADY mentions a concrete square not in the cue's premise, it's already answered!
        if (extraSquaresInText.length > 0) {
            // Allow if the ONLY extra square in text is the destination of a setup move already quoted in cue
            const setupSquares = new Set();
            for (const s of cueEntities.sans) {
                const m = s.match(/([a-h][1-8])$/);
                if (m) setupSquares.add(m[1].toLowerCase());
            }
            const unansweredExtra = extraSquaresInText.filter(sq => !setupSquares.has(sq));
            if (unansweredExtra.length > 0) return false;
        }
        // Also reject if cue asks "which square does <piece>..." and text names a move by that piece
        if (/\bwhich\s+(?:\w+\s+)?square\s+does\b/i.test(trimmed) && textEntities.sans.size > cueEntities.sans.size) {
            return false;
        }
    }

    // E. Reject if cue asks about a piece that text already explicitly identified as the answer
    if (/\bwhich\s+(?:sleeping\s+)?piece\b/i.test(trimmed)) {
        const nonCueSans = [...textEntities.sans].filter(s => !cueEntities.sans.has(s));
        // If text already gives >= 2 distinct moves (e.g. primary move + follow-up piece move), don't re-ask
        if (nonCueSans.length >= 2) return false;
    }

    return true;
}

function collectCandidateSansInText(text, brief) {
    const ordered = [];
    const seen = new Set();
    const { sans } = extractSansAndSquares(text);

    const addCand = raw => {
        const norm = stripSanDecor(raw);
        if (!norm || seen.has(norm) || !sans.has(norm)) return;
        if (isMoveNegatedInText(text, norm)) return;
        seen.add(norm);
        ordered.push(norm);
    };

    const briefCands = [
        brief?.bestMove?.san,
        brief?.causal?.bestMove?.san,
        brief?.visualAnchors?.primarySan,
        brief?.criticalAnchors?.directBestMove,
        brief?.criticalAnchors?.prophylaxisMove,
        brief?.strategic?.primaryConcept?.recommendedMove
    ];
    for (const c of briefCands) {
        if (c) addCand(c);
    }
    for (const m of String(text).matchAll(SAN_TOKEN_GLOBAL_RX)) {
        addCand(m[1]);
    }
    return ordered;
}

function tryPlayCandidateMove(text, brief, board, me) {
    if (!board || board.turn() !== me) return null;
    const candidates = collectCandidateSansInText(text, brief);
    for (const normSan of candidates) {
        const played = board.move(normSan) || board.move(`${normSan}+`) || board.move(`${normSan}#`);
        if (played) return played;
    }
    return null;
}

function isPureKingAndPawnEndgame(info) {
    const totalNonKP = info.counts.w.n + info.counts.w.b + info.counts.w.r + info.counts.w.q
        + info.counts.b.n + info.counts.b.b + info.counts.b.r + info.counts.b.q;
    const totalPawns = info.counts.w.p + info.counts.b.p;
    return totalNonKP === 0 && totalPawns >= 1;
}

function rewriteRookAlreadyOnFileQuestion(sentence, boardInfo, me) {
    if (!sentence || !boardInfo || !sentence.endsWith('?')) return sentence;
    const m = sentence.match(ROOK_SWING_FILE_Q_RX);
    if (!m) return sentence;
    const fileChar = (m[2] || m[1] || '').toLowerCase();
    if (!fileChar || !/^[a-h]$/.test(fileChar)) return sentence;
    const fIdx = fileChar.charCodeAt(0) - 97;
    if (!boardInfo.rookFiles[me].has(fIdx)) return sentence;
    if (boardInfo.counts[me].r >= 2) {
        return `Once that opens the ${fileChar}-file, how can your rooks double up or pile pressure along it?`;
    }
    return `Once that opens the ${fileChar}-file, how can your rook invade or pile pressure along it?`;
}

function sanitizeBoardSocraticCues(text, boardInfo, me) {
    if (!text || !boardInfo) return text;
    const isLowPieceEndgame = boardInfo.nonKingNonPawnByColor[me] <= 2 || boardInfo.totalNonKingNonPawn <= 4;
    const sentences = splitSentencesSafe(text);
    if (!sentences.length) return text;

    const kept = [];
    for (let s of sentences) {
        if (isLowPieceEndgame) {
            if (ENDGAME_BAD_SOCRATIC_SENT_RX.test(s)) {
                continue;
            }
            if (/\bimprove\s+your\s+least\s+active\s+piece\b/i.test(s)) {
                const trimmedClause = s
                    .replace(ENDGAME_TRAILING_LEAST_ACTIVE_RX, '')
                    .replace(/\s+([,.;!?])/g, '$1')
                    .replace(/,\./g, '.')
                    .trim();
                if (trimmedClause && !/^[.!?]+$/.test(trimmedClause)) {
                    s = /[.!?]$/.test(trimmedClause) ? trimmedClause : `${trimmedClause}.`;
                } else {
                    continue;
                }
            }
        }
        if (s.endsWith('?')) {
            s = rewriteRookAlreadyOnFileQuestion(s, boardInfo, me);
        }
        kept.push(s);
    }

    if (!kept.length) return text;
    return kept.join(' ').trim();
}

export function buildVerifiedSocraticSpark(text, brief, { fen = '', playerColor = '', eloBand = '', elo = null, _board = null, _boardInfo = null } = {}) {
    if (!text || typeof text !== 'string') return '';
    if (brief?.isAutomatic || brief?.isDebrief) return '';
    const highElo = isElo1000Plus(brief, { eloBand, elo });

    const followUpDepth = Number.isFinite(brief?.followUpDepth)
        ? brief.followUpDepth
        : (Number.isFinite(brief?.steering?.followUpDepth) ? brief.steering.followUpDepth : 1);
    if (followUpDepth > 1) return '';

    if (brief?.allowQuestions === false || brief?.emotional?.allowQuestions === false) return '';
    if (text.includes('?')) return '';
    if (wordCount(text) > 72) return '';

    // Never ask a spoiled question when mate is already solved in text or mate-in-1
    if (SOLVED_MATE_SAN_RX.test(text) || MATE_IN_1_TEXT_RX.test(text)) return '';
    if (brief?.activeForcedMate?.active && brief?.activeForcedMate?.mateIn === 1) return '';

    const effectiveFen = fen || brief?.visualAnchors?.fen || '';
    const board = _board || safeChess(effectiveFen);
    const me = resolvePlayerColor(playerColor, brief, board);
    const boardInfo = _boardInfo || (board ? inspectBoard(board) : null);

    // Candidate Source 1: brief.strategic.primaryConcept.socraticCue (strictly board- & text-validated)
    const strategicCue = brief?.strategic?.primaryConcept?.socraticCue;
    if (strategicCue && validateStrategicSocraticCue(strategicCue, text, brief, board, boardInfo, me)) {
        // Verify bestSan (if present & legal) isn't an immediate mate-in-1 and doesn't invalidate back-rank minor check
        let source1StillValid = true;
        if (board && board.turn() === me) {
            const playedCheck = tryPlayCandidateMove(text, brief, board, me);
            if (playedCheck) {
                if (isCheckmate(board) || isStalemate(board) || isDraw(board)) {
                    source1StillValid = false;
                } else if (/\b(?:sleeping\s+(?:minor\s+)?piece|undeveloped|back[- ]rank\s+(?:piece|minor))\b/i.test(strategicCue)) {
                    const postCheckInfo = inspectBoard(board);
                    if (postCheckInfo.backRankMinors[me].length === 0) {
                        source1StillValid = false;
                    }
                }
                board.undo();
            }
        }
        if (source1StillValid) {
            const rewritten = rewriteRookAlreadyOnFileQuestion(String(strategicCue).trim(), boardInfo, me);
            return highElo ? applyElo1000RegisterCleanup(rewritten) : rewritten;
        }
    }

    // Candidate Source 2: Board-Simulated Forward Socratic Spark (requires valid FEN & player turn)
    if (!board || !boardInfo || board.turn() !== me) return '';

    const beforeFilePawns = {
        w: Int8Array.from(boardInfo.filePawns.w),
        b: Int8Array.from(boardInfo.filePawns.b)
    };

    const played = tryPlayCandidateMove(text, brief, board, me);
    if (!played) return '';
    const bestSan = played.san;

    // Do not ask a question if the move immediately ends the game
    if (isCheckmate(board) || isStalemate(board) || isDraw(board)) return '';

    const afterInfo = inspectBoard(board);
    const textEntities = extractSansAndSquares(text);
    const opp = me === 'w' ? 'b' : 'w';

    // Case A: Non-mate check forcing enemy king move (1-3 escapes) OR capture forcing recapture (1-2 recaptures)
    if (isInCheck(board)) {
        const oppMoves = board.moves({ verbose: true });
        const oppKingMoves = oppMoves.filter(m => m.piece === 'k');
        const allSafeEscapes = oppKingMoves.every(m => !m.captured);
        if (oppMoves.length > 0 && oppMoves.length === oppKingMoves.length && allSafeEscapes && oppKingMoves.length >= 1 && oppKingMoves.length <= 3) {
            const alreadyNamedEscape = oppKingMoves.some(m =>
                textEntities.squares.has(m.to.toLowerCase()) || textEntities.sans.has(stripSanDecor(m.san))
            );
            if (!alreadyNamedEscape) {
                const escapeCount = oppKingMoves.length;
                if (escapeCount === 1) {
                    return `After ${bestSan}, which safe square is left for their king?`;
                }
                return `After ${bestSan}, which safe squares are left for their king?`;
            }
        }
    } else if (played.captured) {
        const oppMoves = board.moves({ verbose: true });
        const oppRecaptures = oppMoves.filter(m => m.to === played.to);
        if (oppRecaptures.length === 1) {
            const alreadyNamedRecapture = /\brecaptur|takes?\s+back\b/i.test(text)
                || textEntities.sans.has(stripSanDecor(oppRecaptures[0].san));
            if (!alreadyNamedRecapture) {
                return `After ${bestSan}, which piece has to recapture on ${played.to}?`;
            }
        }
    }

    // Case C: Trade/exchange move that actually opens a file (!myP on that file) where a friendly rook/queen can use it
    if (played.captured && (afterInfo.counts[me].r > 0 || afterInfo.counts[me].q > 0)) {
        const candidateFiles = new Set([played.from.charCodeAt(0) - 97, played.to.charCodeAt(0) - 97]);
        for (const fIdx of candidateFiles) {
            const noMyPawnNow = afterInfo.filePawns[me][fIdx] === 0;
            const openedByMyPawnLeaving = beforeFilePawns[me][fIdx] > 0 && noMyPawnNow;
            const openedByOppPawnGone = noMyPawnNow && beforeFilePawns[opp][fIdx] > 0 && afterInfo.filePawns[opp][fIdx] === 0;
            if (!openedByMyPawnLeaving && !openedByOppPawnGone) continue;

            const fileLetter = FILES[fIdx];
            const alreadyDiscussesFile = new RegExp(`\\b${fileLetter}[- ]?file\\b|\\bopen\\s+file\\b|\\bhalf[- ]?open\\s+file\\b`, 'i').test(text);
            if (alreadyDiscussesFile) continue;

            const heavyAlreadyOnFile = afterInfo.heavyFiles[me].has(fIdx);
            if (heavyAlreadyOnFile) continue;

            const heavyCount = afterInfo.counts[me].r + afterInfo.counts[me].q;
            if (afterInfo.counts[me].r >= 2) {
                return `Once ${bestSan} opens the ${fileLetter}-file, which rook wants to swing over and claim it?`;
            }
            if (heavyCount >= 2) {
                return `Once ${bestSan} opens the ${fileLetter}-file, which heavy piece wants to swing over and claim it?`;
            }
            if (afterInfo.counts[me].r === 1) {
                return `Once ${bestSan} opens the ${fileLetter}-file, how quickly can your rook swing over to control it?`;
            }
            return `Once ${bestSan} opens the ${fileLetter}-file, how can your queen use that open lane?`;
        }
    }

    // Case B: Developing / castling / positional move while player STILL has an undeveloped back-rank minor piece
    const isForcingOrTacticalCaseB = /[x+#]/.test(bestSan)
        || Boolean(played.captured)
        || CASE_B_TACTICAL_TEXT_RX.test(text)
        || /center_fork_trick/i.test(String(brief?.strategic?.primaryConcept?.id || brief?.tacticalMotif || ''));
    if (
        !isInCheck(board)
        && boardInfo.fullmove <= 14
        && afterInfo.nonKingCount >= 18
        && !isForcingOrTacticalCaseB
        && !/\b(?:sleeping\s+piece|back\s+rank|undeveloped)\b/i.test(text)
    ) {
        const unmentionedBackRankMinors = afterInfo.backRankMinors[me].filter(
            p => !textEntities.squares.has(p.sq.toLowerCase())
        );
        if (unmentionedBackRankMinors.length > 0) {
            const pieceLabel = highElo ? 'undeveloped piece' : 'sleeping piece';
            return `Once ${bestSan} is in, which ${pieceLabel} on your back rank wants to join the game next?`;
        }
    }

    // Case D: Pure King-and-Pawn endgame (non-stale) and bestSan is a king move
    if (played.piece === 'k' && isPureKingAndPawnEndgame(afterInfo)) {
        if (!/\bkey\s+square\b|\bin\s+front\s+of\s+(?:the|your)\s+pawn\b/i.test(text)) {
            return `Once your king steps up with ${bestSan}, which key square in front of the pawn do you want to reach next?`;
        }
    }

    return '';
}

// ---------------------------------------------------------------------------
// Export 1: composeWarmCoachingReply
// ---------------------------------------------------------------------------

export function composeWarmCoachingReply(rawReply, brief, { fen = '', playerColor = '', question = '', eloBand = '', elo = null } = {}) {
    if (!rawReply || typeof rawReply !== 'string' || !rawReply.trim()) {
        return '';
    }

    const highElo = isElo1000Plus(brief, { eloBand, elo });

    // Step 1 always runs: syntax, parenthetical, stutter, de-echo & Elo >= 1000 register cleanup (SAN-preserving)
    let text = cleanRoboticSyntax(rawReply, brief);
    if (!text) return '';
    if (highElo) {
        text = applyElo1000RegisterCleanup(text);
    }

    // Parse board once for global endgame/rook Socratic sanitizers & Step 3 spark generation
    const effectiveFen = fen || brief?.visualAnchors?.fen || '';
    const board = safeChess(effectiveFen);
    const me = resolvePlayerColor(playerColor, brief, board);
    const boardInfo = board ? inspectBoard(board) : null;

    // Step 1b: Global board-verified Socratic & endgame least-active-piece sanitizer (even on upstream-injected cues)
    if (boardInfo) {
        text = sanitizeBoardSocraticCues(text, boardInfo, me);
    }

    // Guardrails: never add openers or Socratic questions in auto/debrief/sensitive emotional states
    const emoState = brief?.emotional?.state || '';
    const blockEmbellish = Boolean(
        brief?.isAutomatic
        || brief?.isDebrief
        || NO_EMBELLISH_EMOTIONS.has(emoState)
        || brief?.emotional?.resignNote
        || brief?.emotional?.resignGuidance === 'honest_realism'
    );
    if (blockEmbellish) {
        // Still smooth bare "Skipping X first matters—after X," when no opener was added
        text = text.replace(BARE_SKIPPING_MATTERS_RX, (full, san1, san2) =>
            stripSanDecor(san1) === stripSanDecor(san2) ? `Hold off on ${san1}: after ${san2}, ` : full
        );
        return text;
    }

    // Step 2: Warm, Elo-calibrated human opener
    const opener = chooseWarmOpener(text, brief, { fen, question });
    if (opener) {
        text = applyWarmOpener(text, opener);
    } else {
        // Smooth bare "Skipping X first matters—after X," if no opener was prepended
        text = text.replace(BARE_SKIPPING_MATTERS_RX, (full, san1, san2) =>
            stripSanDecor(san1) === stripSanDecor(san2) ? `Hold off on ${san1}: after ${san2}, ` : full
        );
    }

    // Step 3: Board-verified, non-self-answering Socratic spark
    const spark = buildVerifiedSocraticSpark(text, brief, {
        fen: effectiveFen,
        playerColor: me,
        eloBand,
        elo,
        _board: board,
        _boardInfo: boardInfo
    });
    if (spark) {
        const cleanBase = /[.!?]$/.test(text) ? text : `${text}.`;
        text = `${cleanBase} ${spark}`;
    }

    return text;
}

// ---------------------------------------------------------------------------
// Export 2: isOpenEndedConversationQuestion
// ---------------------------------------------------------------------------

const CONCRETE_BOARD_OR_PILLAR_RX = new RegExp(
    [
        '\\b(?:should(?:n\'t|\\s+not)?\\s+i|could\\s+i|can\\s+i)\\s+(?:just\\s+)?(?:play|take|capture|grab|eat|kill|snatch|recapture|sac|sacrifice|push|move|trade|swap|exchange|castle|resign|offer\\s+a\\s+draw|retreat|run|save|protect|guard|attack|defend|block|check|promote|en\\s+passant|double|reroute|simplify)\\b',
        '\\b(?:why\\s+not|what\\s+if\\s+(?:i|they|he|she|white|black|we)|what\\s+happens\\s+(?:if|after)|what\\s+did\\s+i\\s+miss|did\\s+i\\s+(?:just\\s+)?(?:blunder|throw|choke|fumble|sell|mess\\s+up|screw\\s+up)|was\\s+that\\s+(?:dumb|bad|wrong|a\\s+blunder|a\\s+mistake)|why\\s+(?:was|is)\\s+(?:that|it)\\s+a\\s+(?:blunder|mistake|inaccuracy|bad\\s+move))\\b',
        '\\b(?:what\\s+should\\s+i\\s+(?:do|play)|what\\s+do\\s+i\\s+(?:do|play)|what(?:\'s|\\s+is)\\s+(?:my|the)\\s+(?:best\\s+move|plan|next\\s+move|threat)|what\\s+(?:is|are)\\s+(?:they|he|she|white|black|opponent)\\s+threatening|their\\s+threat)\\b',
        '\\b(?:is|are)\\s+(?:my|the|their)\\s+(?:pawn|knight|horsey|horse|bishop|rook|tower|queen|king|pawns|knights|bishops|rooks|queens)\\s+(?:pinned|hanging|trapped|safe|defended|attacked|undefended|loose|free|poisoned|good|bad|active|passive)\\b',
        '\\b(?:can\\s+i\\s+castle|am\\s+i\\s+(?:in\\s+check|in\\s+time\\s+trouble|losing|winning|castled|mated|safe|cooked|screwed|doomed|dead)|should\\s+i\\s+resign|is\\s+(?:this|it|that)\\s+(?:lost|won|winning|losing|drawn|a\\s+draw|stalemate|checkmate|mate|over|free|safe|poisoned|a\\s+trap))\\b',
        '\\b(?:how\\s+(?:do|can|should)\\s+i\\s+(?:win|draw|hold|save|defend|convert|survive|play|beat|stop|handle)\\s+(?:this|here|it))\\b',
        '\\b(?:in\\s+this\\s+(?:position|game|endgame|opening|middlegame|spot)|right\\s+here|on\\s+this\\s+board|on\\s+the\\s+board|this\\s+position|what\\s+now|what\\s+next|what\\s+about\\s+my|now\\s+what)\\b',
        '\\b(?:review\\s+(?:my|the|this)\\s+game|post[- ]?game\\s+debrief|game\\s+debrief|\\bdebrief\\b|how\\s+did\\s+i\\s+play|biggest\\s+mistake|where\\s+did\\s+i\\s+go\\s+wrong|what\\s+worked\\s+well\\s+in\\s+my)\\b',
        '\\b(?:give\\s+me\\s+a\\s+hint|just\\s+tell\\s+me\\s+the\\s+move|reveal\\s+the\\s+move|how\\s+much\\s+time\\s+do\\s+i\\s+have|clock\\s+situation)\\b',
        '\\b(?:tell\\s+me\\s+about|what\\s+about|how\\s+is|where\\s+(?:should|can|does))\\s+(?:my|their|the)\\s+(?:pawn|knight|bishop|rook|queen|king|pawns|knights|bishops|rooks|queens)\\b'
    ].join('|'),
    'i'
);

const CONCEPT_TERM_RX = /\b(?:prophylaxis|zugzwang|zwischenzug|tempo|opposition|fianchetto|outpost|gambit|stalemate|en\s+passant|castling|pins?|forks?|skewers?|discovered\s+attack|back[- ]?rank|minority\s+attack|isolated\s+pawn|iqp|passed\s+pawn|luft|tactics|strategy|positional|tactical|endgames?|opening\s+(?:principles?|traps?)|initiative|space|imbalance|sacrifice|compensation|exchange|fortress|triangulation|lucena|philidor|battery|deflection|decoy|attraction|overloading|interference|windmill|perpetual|smothered\s+mate|pawn\s+structure|pawn\s+chain|king\s+safety|development|center\s+control|blunder|hope\s+chess|elo|rating|time\s+control|blitz|rapid|classical|bullet|hypermodern|calculation|visualization|candidate\s+moves|rim\s+is\s+dim|chess)\b/i;

const OPEN_ENDED_CONCEPT_RX = /\b(?:what\s+(?:does|is|are)\s+|define\s+|explain\s+|how\s+does\s+(?:a\s+|an\s+|the\s+)?|what(?:'s|\s+is)\s+the\s+(?:simplest\s+)?difference\s+between\s+|difference\s+between\s+|mixing\s+up\s+|why\s+do\s+(?:coaches|people|players|masters|grandmasters)\s+(?:always\s+)?say|compare\s+)/i;

const OPEN_ENDED_STUDY_RX = /\b(?:how\s+(?:do|can|should)\s+i\s+(?:study|train|improve|get\s+better|reach|climb|go\s+from|practice|prepare|learn|memorize|build\s+an?\s+opening)|should\s+i\s+(?:memorize|study|practice|play\s+(?:bullet|blitz|rapid|puzzles))|is\s+(?:playing\s+)?(?:\d+[- ]?min(?:ute)?\s+)?(?:bullet|blitz)\b[^?]{0,55}\b(?:ruin\w*|hurt\w*|bad|good|help\w*)|better\s+to\s+(?:do|play)\s+(?:slow\s+)?puzzles\s+or\s+(?:play\s+)?(?:rapid|blitz|games)|study\s+plan|training\s+routine|chess\s+books?|best\s+way\s+to\s+(?:study|improve|learn|practice)|(?:go|jump|climb|get)\s+from\s+\d{3,4}\s+to\s+\d{3,4}|(?:reach|break|broke|hit|push(?:ing)?\s+toward)\s+\d{3,4}\s*(?:elo|rating)?|stuck\s+at\s+\d{3,4}|one\s+habit\s+to\s+(?:jump|improve|climb|get\s+better))\b/i;

const OPEN_ENDED_HISTORY_RX = /\b(?:tell\s+me\s+about|who(?:'s|\s+(?:was|is))\s+(?:a\s+|the\s+)?(?:(?:fun|best|greatest|classic|favorite|aggressive|attacking|creative)\s+){0,3}(?:world\s+champion|gm|grandmaster|player|legend)|what\s+made\s+.{2,30}\s+(?:famous|great|special)|story\s+of|history\s+of|playing\s+style\s+of)\b/i;

const OPEN_ENDED_MINDSET_RX = /\b(?:keep\s+tilting|stop\s+tilting|tilt\s+after\s+losing|deal\s+with\s+tilt|manage\s+tilt|losing\s+streak|lost\s+\d+\s+games?\s+in\s+a\s+row|afraid\s+of\s+losing|ladder\s+anxiety|rating\s+anxiety|nervous\s+about\s+my\s+(?:first\s+)?tournament|tournament\s+nerves|otb\s+tournament|handle\s+pressure|stay\s+calm\s+(?:during|in)\s+(?:games|tournaments)|burned\s+out|burnout|confidence\s+in\s+chess|frustrated\s+with\s+(?:chess|myself)|discouraged(?:\s+(?:pretty\s+)?easily|\s+about\s+chess)?|want\s+to\s+quit\s+chess|keep\s+blundering\s+my\s+\w+\s+in\s+winning\s+games|freeze\s+up\b[^?]{0,45}\b(?:weird|offbeat|opening|clock)|stop\s+playing\s+hope\s+chess|be\s+a\s+(?:bit\s+|little\s+)?gentler)\b/i;

const OPEN_ENDED_REEXPLAIN_RX = /\b(?:explain\s+(?:that|it)\s+again|say\s+that\s+(?:again|simpler)|can\s+you\s+(?:explain|rephrase|simplify|break)\s+(?:that|it)|even\s+simpler|simpler\s+terms|dumb\s+it\s+down|like\s+(?:i(?:'m|\s+am)\s+)?(?:5|five|10|ten|a\s+(?:total\s+)?beginner|new)|no\s+(?:chess\s+)?jargon|with\s+no\s+jargon|eli5|in\s+plain\s+english(?:\s+please)?|still\s+don'?t\s+(?:get|understand)\s+that|how\s+do\s+you\s+(?:actually\s+)?(?:work|coach))\b/i;

const OPEN_ENDED_SOCIAL_RX = new RegExp(
    [
        '^\\s*(?:hi|hey|hello|yo|hiya|heya|sup|wassup|greetings|hola|moi|terve|howdy|gm|good\\s+(?:morning|afternoon|evening|night))\\b',
        '\\b(?:thanks?(?:\\s+(?:coach|pena|so\\s+much|a\\s+lot))?|thank\\s+you(?:\\s+(?:coach|pena))?|that\\s+(?:finally\\s+)?clicked|makes?\\s+(?:total\\s+)?sense|you(?:\'re|\\s+are)\\s+(?:the\\s+best|awesome|helpful|great|cool)|appreciate\\s+(?:it|you|that)|love\\s+this|great\\s+tip|good\\s+(?:morning|afternoon|evening|night)|(?:hi|hey|hello)\\s+(?:coach|pena)|how\\s+are\\s+you|how(?:\'s|\\s+is)\\s+it\\s+going|how\\s+you\\s+doing|what\'?s\\s+up|what\\s+is\\s+up|who\\s+are\\s+you|what\\s+are\\s+you|what(?:\'s|\\s+is)\\s+your\\s+name|what\\s+can\\s+you\\s+do|are\\s+you\\s+(?:a\\s+)?(?:bot|ai|real|human|alive|there|ready|listening)|tell\\s+me\\s+(?:a\\s+joke|about\\s+yourself|something\\s+fun)|what(?:\'s|\\s+is)\\s+your\\s+favorite|do\\s+you\\s+(?:like|play|have|know|think|remember)|can\\s+(?:we|you)\\s+(?:chat|talk)|nice\\s+to\\s+meet\\s+you|goodbye|bye|see\\s+(?:ya|you)|cya|haha+|lol|lmao|never\\s*mind|nvm|just\\s+saying\\s+hi|just\\s+testing)\\b',
        '^\\s*(?:ok|okay|k|yep|yeah|yes|nope|no|cool|nice|awesome|sweet|got\\s+it|alright|sure|fair\\s+enough|sounds?\\s+good|test(?:ing)?|ping)[!?.]*\\s*$'
    ].join('|'),
    'i'
);

// Guard for the general off-board chat catch-all: any message referencing the live game,
// pieces, tactics, evaluation, moves, or asking for board help stays in Route 1 (verified board coaching).
const ANY_BOARD_OR_GAME_ASK_RX = /\b(?:move|moves|play|played|playing|best|better|worse|bad|good|blunder|blundered|mistake|inaccuracy|throw|threw|choke|choked|fumble|fumbled|cooked|screwed|doomed|dead|mess(?:ed)?\s+up|threat|threats|threatening|plan|plans|idea|ideas|hint|hints|help|why|explain\s+(?:this|that|here)|this|here|now|next|tactic|tactics|tactical|trap|poisoned|free|fork|pin|skewer|mate|checkmate|check|stalemate|draw|resign|win|winning|lose|losing|lost|won|eval|evaluation|advantage|position|board|game|line|variation|opening|middlegame|endgame|piece|pieces|pawn|pawns|knight|knights|horse|horsey|horsie|bishop|bishops|rook|rooks|tower|queen|queens|king|kings|castle|castling|promote|promotion|en\s+passant|attack|attacking|defend|defending|defense|capture|captures|recapture|take|takes|eat|kill|snatch|grab|trade|trades|swap|exchange|sac|sacrifice|push|retreat|run|save|protect|guard|block|hanging|pinned|trapped|stuck|safe|unsafe|weak|weakness|square|squares|file|rank|diagonal|center|kingside|queenside|clock|time|opponent|white|black|their|my|gg)\b/i;

export function isOpenEndedConversationQuestion(question = '', brief = null) {
    if (!question || typeof question !== 'string') return false;
    const q = question.trim();
    if (!q) return false;

    // Hard brief-level exclusions (never hijack live board coaching, auto alerts, debriefs, or live pillar interventions)
    if (brief?.isAutomatic || brief?.isDebrief) return false;
    if (brief?.causal?.counterfactual) return false;
    if (brief?.emotional?.resignNote || brief?.emotional?.resignGuidance === 'honest_realism') return false;
    if (brief?.emotional?.clockNote || brief?.emotional?.rageQueueNote) return false;

    // Any concrete SAN move, square coordinate, or concrete board/tactic/plan/threat/endgame/debrief/pillar cue -> false
    if (CONCRETE_SAN_OR_SQ_RX.test(q)) return false;
    if (CONCRETE_BOARD_OR_PILLAR_RX.test(q)) return false;

    // Open-ended conceptual definitions & comparisons
    if (OPEN_ENDED_CONCEPT_RX.test(q) && (CONCEPT_TERM_RX.test(q) || /\bvs\.?\b|\bversus\b|\bin\s+plain\s+english\b|\blike\s+i(?:'m|\s+am)\b/i.test(q))) {
        return true;
    }

    // Meta-chess study, improvement & rating progression
    if (OPEN_ENDED_STUDY_RX.test(q)) return true;

    // Chess history, grandmasters & legends
    if (OPEN_ENDED_HISTORY_RX.test(q)) return true;

    // Emotional, mindset, tilt & tournament nerves coaching (non-board)
    if (OPEN_ENDED_MINDSET_RX.test(q)) return true;

    // Re-explain / simplify conversational follow-ups
    if (OPEN_ENDED_REEXPLAIN_RX.test(q)) return true;

    // Warm gratitude, greetings, small talk & social conversational turns
    if (OPEN_ENDED_SOCIAL_RX.test(q)) return true;

    // General off-board chat catch-all (anything without chess/board/help cues chats naturally with Pena)
    if (!ANY_BOARD_OR_GAME_ASK_RX.test(q)) return true;

    return false;
}

export function isPureSocialTurn(question = '') {
    const q = String(question || '').trim();
    if (!q) return false;
    if (CONCRETE_SAN_OR_SQ_RX.test(q) || CONCRETE_BOARD_OR_PILLAR_RX.test(q)) return false;
    if (CONCEPT_TERM_RX.test(q) || OPEN_ENDED_STUDY_RX.test(q) || OPEN_ENDED_MINDSET_RX.test(q) || OPEN_ENDED_HISTORY_RX.test(q) || OPEN_ENDED_REEXPLAIN_RX.test(q)) return false;
    return OPEN_ENDED_SOCIAL_RX.test(q);
}

const SOCIAL_BLEED_SAN_RX = /(?<![A-Za-z0-9])(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#!?]*|[a-h]x[a-h][1-8][+#!?]*|[a-h][1-8])(?![A-Za-z0-9])/;
const SOCIAL_BLEED_CHESS_LOG_RX = /^(?:played|moved|checked\s+for|castled|captured)\b|\b(?:counterplay|piece\s+activity|defend(?:s|ing)?\s+(?:the\s+)?[a-h][1-8]|undefended|back[- ]rank|checkmate|castling|kingside|queenside|pawn\s+structure|rook|queen|bishop|knight|pawn)\b/i;

export function hasHallucinatedChessBleed(reply = '', question = '') {
    if (!reply || !isPureSocialTurn(question)) return false;
    if (SOCIAL_BLEED_SAN_RX.test(reply)) return true;
    // Allow chess terms only if the user explicitly mentioned chess/opening/piece in their social message
    if (!/\b(?:chess|opening|rook|queen|bishop|knight|pawn)\b/i.test(question) && SOCIAL_BLEED_CHESS_LOG_RX.test(reply)) {
        return true;
    }
    return false;
}

export function buildOfflineSocialReply(question = '') {
    const q = String(question || '').trim();
    if (!q) return '';
    if (/^\s*(?:hi|hey|hello|yo|hiya|heya|sup|wassup|greetings|hola|moi|terve|howdy|gm|good\s+(?:morning|afternoon|evening|night))\b/i.test(q)
        || /\b(?:just\s+saying\s+hi|nice\s+to\s+meet\s+you)\b/i.test(q)) {
        return "Hey! Good to see you. Ask me about a move, threat, or plan whenever you're ready.";
    }
    if (/\b(?:how\s+are\s+you|how(?:'s|\s+is)\s+it\s+going|how\s+you\s+doing|what'?s\s+up|what\s+is\s+up)\b/i.test(q)) {
        return "Doing great and ready to look at some chess! What's on your mind, or want to look at the board?";
    }
    if (/\b(?:who\s+are\s+you|what\s+are\s+you|what(?:'s|\s+is)\s+your\s+name|what\s+can\s+you\s+do|how\s+do\s+you\s+(?:actually\s+)?(?:work|coach))\b/i.test(q)) {
        return "I'm Pena, your chess coach. Ask me about your best move, opponent threats, plans, or whether a candidate move works.";
    }
    if (/\b(?:thanks?|thank\s+you|appreciate\s+(?:it|you|that)|great\s+tip|that\s+(?:finally\s+)?clicked|makes?\s+(?:total\s+)?sense|you(?:'re|\s+are)\s+(?:the\s+best|awesome|helpful|great|cool)|love\s+this)\b/i.test(q)) {
        return "Anytime! Glad that helped. Let me know whenever you want to check the next position.";
    }
    if (/\b(?:goodbye|bye|see\s+(?:ya|you)|cya|good\s+night)\b/i.test(q)) {
        return "See you next time! Good luck in your games.";
    }
    if (/^\s*(?:ok|okay|k|yep|yeah|yes|nope|no|cool|nice|awesome|sweet|got\s+it|alright|sure|fair\s+enough|sounds?\s+good|haha+|lol|lmao|never\s*mind|nvm|test(?:ing)?|ping)[!?.]*\s*$/i.test(q)) {
        return "Sounds good! I'm right here whenever you want to look at a move or idea.";
    }
    return '';
}

// ---------------------------------------------------------------------------
// Export 3: buildOpenEndedMentorPrompt (Verified Concept & Psychology Anchors)
// ---------------------------------------------------------------------------
// Small/medium local LLMs (4B-14B) excel at warmth, empathy, and mentoring chat,
// but can occasionally invert classic definitions (e.g. pin vs skewer) or give
// sycophantic tilt advice (e.g. encouraging rage-queueing). Injecting crisp,
// verified 1-line truth anchors keeps open-ended mentoring both warm and exact.

const VERIFIED_MENTOR_ANCHORS = [
    {
        rx: /\b(?:pins?|skewers?)\b/i,
        anchor: 'FACT ANCHOR (never invert): In a PIN, a LESS valuable piece stands in front of a MORE valuable piece (or king), so moving it exposes the big target behind it. In a SKEWER, the MORE valuable piece stands in FRONT — it is forced to move out of the way, exposing the LESS valuable piece behind it to be captured.'
    },
    {
        rx: /\b(?:forks?)\b/i,
        anchor: 'FACT ANCHOR: A fork is when ONE piece attacks TWO or more enemy targets at the same time so the opponent can only save one. Knights are famous forkers because they jump in an L-shape and cannot be blocked, though pawns, queens, bishops, and rooks can fork too.'
    },
    {
        rx: /\b(?:prophylaxis)\b/i,
        anchor: 'FACT ANCHOR: Prophylaxis simply means pausing before your own move to ask, "If it were my opponent\'s turn again, what would they want to do?" and quietly stopping their best plan before it starts.'
    },
    {
        rx: /\b(?:zugzwang)\b/i,
        anchor: 'FACT ANCHOR: Zugzwang means a position where you would love to pass your turn because every legal move you have makes your position worse — most common in king-and-pawn endgames.'
    },
    {
        rx: /\b(?:hope\s+chess)\b/i,
        anchor: 'FACT ANCHOR: Hope chess is making a move hoping your opponent misses a threat or reply. Cure it by asking before every move: "What is my opponent\'s strongest reply — checks, captures, or attacks — if I play this?"'
    },
    {
        rx: /\b(?:lost\s+\d+\s+games?|losing\s+streak|tilt|rage[- ]?queue|win\s+one\s+back)\b/i,
        anchor: 'PSYCHOLOGY ANCHOR: After a multi-game losing streak (3+ losses in a row), FIRMLY and warmly advise STOPPING for tonight / stepping away for a real break instead of chasing a win while tilted.'
    },
    {
        rx: /\b(?:exhausted|tired|burned\s+out|burnout)\b/i,
        anchor: 'PSYCHOLOGY ANCHOR: When mentally tired, recommend light, untimed puzzles or rest rather than grinding rated rapid/blitz games.'
    },
    {
        rx: /\b(?:bullet)\b/i,
        anchor: 'COACHING ANCHOR: Be warm and honest — occasional bullet is fun, but nightly 1-minute bullet builds hasty habits; balance it with slower 10+5 or 15+10 rapid games to actually improve calculation.'
    },
    {
        rx: /\b(?:rim\s+is\s+dim|knight\s+on\s+the\s+rim)\b/i,
        anchor: 'FACT ANCHOR: A knight on the edge/rim controls at most 4 squares (2 in a corner), while a centralized knight controls up to 8 squares — double the reach.'
    }
];

export function buildOpenEndedMentorPrompt(question = '', { eloBand = '600-1000', elo = null, previousTurns = [] } = {}) {
    const q = String(question || '').trim();
    const eloLine = Number.isFinite(elo) && elo > 0
        ? `The student is around ${Math.round(elo)} Elo (${eloBand} band). Match your depth and vocabulary strictly to their level.`
        : `The student is in the ${eloBand} Elo band. Match your depth and vocabulary strictly to their level.`;
    const anchors = VERIFIED_MENTOR_ANCHORS
        .filter(a => a.rx.test(q))
        .map(a => `- ${a.anchor}`);
    const isCasualChat = !anchors.length
        && !CONCEPT_TERM_RX.test(q)
        && !OPEN_ENDED_STUDY_RX.test(q)
        && !OPEN_ENDED_MINDSET_RX.test(q)
        && !OPEN_ENDED_HISTORY_RX.test(q)
        && !OPEN_ENDED_REEXPLAIN_RX.test(q)
        && (OPEN_ENDED_SOCIAL_RX.test(q) || !ANY_BOARD_OR_GAME_ASK_RX.test(q));

    const systemParts = isCasualChat
        ? [
            'You are Pena, a friendly, down-to-earth chess coach chatting naturally with the student.',
            'Style rules:',
            '- Reply like a normal human in 1 to 2 short, warm sentences.',
            '- Respond directly to what they said without lecturing or forcing chess advice unless they ask.',
            '- Plain prose only: no markdown asterisks, no bullet lists, no emojis, no em dashes, no robotic filler.',
            '- Do NOT invent moves or pieces on a live game board.',
            '- Never output <think> tags or chain-of-thought.'
        ]
        : [
            'You are Pena, a warm, encouraging, down-to-earth chess coach sitting beside the student.',
            eloLine,
            'Style rules:',
            '- Speak naturally as if talking aloud (2 to 4 crisp sentences, ~40-80 words).',
            '- Plain prose only: no markdown asterisks, no bullet lists, no emojis, no em dashes, no robotic corporate filler.',
            '- Be genuinely empathetic, honest, and practical: give one memorable mental hook or concrete habit.',
            '- Do NOT invent specific moves or pieces on a live game board, and do NOT invent historical tournament games you are not certain of.',
            '- Never output <think> tags or chain-of-thought.'
        ];
    if (anchors.length) {
        systemParts.push('Verified coaching ground truth to follow strictly:');
        systemParts.push(...anchors);
    }

    const messages = [{ role: 'system', content: systemParts.join('\n') }];
    // For casual social turns (e.g. "Thanks!", "Hello"), skip prior board-coaching turns containing
    // Keep chess notation out of casual replies so advice stays focused on the user's question.
    const recent = Array.isArray(previousTurns) ? previousTurns.slice(-3) : [];
    for (const t of recent) {
        const u = String(t?.player || t?.user || '').trim();
        const a = String(t?.pena || t?.assistant || '').trim();
        if (isCasualChat && (SOCIAL_BLEED_SAN_RX.test(u) || SOCIAL_BLEED_SAN_RX.test(a))) continue;
        if (u) messages.push({ role: 'user', content: u });
        if (a) messages.push({ role: 'assistant', content: a });
    }
    messages.push({ role: 'user', content: q });
    return messages;
}
