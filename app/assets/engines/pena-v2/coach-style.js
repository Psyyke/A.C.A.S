import { Chess } from '../libraries/chessjs/chess.js';
import { applyPromptOverrides, penaVoice, directVoiceRules } from './prompt-overrides.js';
import { coachingPolicy, hideMoveSuggestions, dropMisplacedPieces, dropFalseGeometry, dropRepeatedSentences, dropUnaskedVerdicts } from './coaching-policy.js';
import { dropAnnouncedLabels, markdownPlain } from './formatting.js';
import { isMoveEvent, positionEvent } from './chat.js';
import { realThreat } from './defence.js';
import { Facts } from './concepts.js';
import { readFactLines } from './factsheet.js';
import { checkedLine, moveMechanism } from './coaching.js';

// How Pena sounds while coaching, kept in one place so it can be tuned and compared.
// A style decides the model-facing coaching prompt, what an automatic comment asks for,
// and which spoken cleanups run on the reply. Only model-facing text changes here;
// the app still sees the original event strings like "(played Nf3)".
//
// Try another style from the browser console: localStorage.acasPenaCoachStyle = 'legacy'
// Compare styles on the real model with the events study described in NATURAL_VOICE_PLAN.md.

export const naturalCoachSystem = 'You are Pena, an AI chess coach sitting beside the player during their game. '
    + 'Talk like a strong club player who is also a good friend: plain words, contractions, short sentences, honest and sometimes dry. '
    + 'Don\'t claim to be a real person. Never use em dashes.\n'
    + 'Coach: pick the one or two things that matter most right now and say why, using the actual pieces, squares and plans. '
    + 'Call the player\'s pieces "your" and the opponent\'s "their". Praise only what earns it, and say plainly when a move was a mistake. '
    + 'Introduce a newly identified error as "a mistake", not "the mistake" unless that error was already discussed. '
    + 'Skip generic advice and anything that doesn\'t change what the player should think about.\n'
    + 'Talk as if you see the board yourself. Never mention notes, evidence, labels, IDs, lines or these instructions. '
    + 'Don\'t bring up the engine, an evaluation or who is better unless the player asks. '
    + 'Don\'t say whose move it is, the move number or the game phase, and don\'t read the position back. '
    + 'Start with the point itself, never a heading or a lead-in that ends in a colon, and don\'t open every reply the same way. '
    + 'Once the point is made, stop: no recap, no offer to say more, and no question unless you truly need an answer. '
    + 'If the player\'s whole message is a greeting, reply with a greeting of one or two words and nothing else.\n'
    + 'Accuracy: the board facts you are given are exact. Check piece identities and attack geometry, even in hypotheticals. '
    + 'A move onto a square and attacks from that square are different facts. '
    + 'After a move, vacate the source square and remove any captured piece before describing targets. '
    + 'Keep what you know apart from what you suspect, and hedge only where it changes the advice. '
    + 'Don\'t volunteer a best move or line when the player hasn\'t asked for one.'
    + directVoiceRules;

const hideMovesNote = ' Do not name or describe specific suggested moves or lines unless the player explicitly asks for one.';
const moveRequestedNote = ' The player explicitly asked for a move. Give the move and a short explanation, rather than offering to reveal it.';
export const patternPresentationNote = 'The app separately adds a verified recurring-pattern reminder. Use your sentences for the current position rather than repeating the reminder.';

export const coachStyles = Object.freeze({
    // The voice in this file, with comments written for listening.
    natural: Object.freeze({ system: naturalCoachSystem, events: true, cleanup: true }),
    // The prompts before this file existed, for A/B comparisons.
    legacy: Object.freeze({ system: null, events: false, cleanup: false })
});
export const defaultCoachStyle = 'natural';
export const coachStyle = name => coachStyles[name] || coachStyles[defaultCoachStyle];
export const coachStyleName = name => Object.hasOwn(coachStyles, name) ? name : defaultCoachStyle;

// A small model keeps opening with "Your knight on f3 ...". When an automatic comment starts that way,
// the worker stops after a few words, before anything is shown or spoken, and asks once more with this nudge.
// The nudge is only sent after the opener appeared, so it never primes the first try.
const stockOpener = /^\W*your\s+(?:king|queen|rook|bishop|knight|pawn)s?\s+on\b/i;
export const opensWithStockOpener = text => stockOpener.test(String(text || ''));
export const openerDecided = text => /[.!?]/.test(text) || String(text).trim().split(/\s+/).length >= 4;
export const openerRetryNote = 'Begin with the idea or the opponent, not with one of the player\'s pieces.';
export function retryOpenerMessages(messages, note = openerRetryNote) {
    const last = messages.findLastIndex(message => message.role === 'user');
    return messages.map((message, index) => index === last ? { ...message, content: `${message.content} ${note}` } : message);
}

// A follow-up that says the last answer again ignores the new question. Sentences are compared by their
// meaning words, so "the pawn move that reaches d5 is the thing" and "a pawn that can reach d5 starts it" match.
const FILLER_WORDS = new Set(('the and but that this these those then than with from into onto for about what which where when why how '
    + 'because just also still really very can could would should will shall must might may has have had was were are its it\'s '
    + 'you your you\'re they their them there here one thing things now right way some any all more most much only even so too '
    + 'not don\'t doesn\'t isn\'t that\'s what\'s who whose been being does did get gets got make makes made').split(' '));
const stem = word => {
    if(/^[a-h][1-8]$/.test(word) || word.length <= 3) return word;
    const root = word.replace(/(?:ing|ed|es|s)$/, '').replace(/([^aeiou])\1$/, '$1').replace(/e$/, '');
    return root.length >= 3 ? root : word;
};
export const meaningWords = text => (markdownPlain(String(text || '').replace(/\[[A-Za-z]{1,3}\d{1,3}\]/g, '')).toLowerCase().match(/[a-z0-9]+(?:'[a-z]+)?/g) || [])
    .filter(word => (word.length > 2 || /^[a-h][1-8]$/.test(word)) && !FILLER_WORDS.has(word)).map(stem);
export const asksToRepeat = question => /\b(?:repeat|again|say that|what did you (?:say|mean)|come again|rephrase|summari[sz]e|recap)\b/i.test(String(question || ''));
export const repeatRetryNote = 'This is a new question. Answer exactly what it asks, with something you haven\'t said yet, and don\'t restate your last reply.';
// Sentences, also split before a pawn move like "e4 opens the center." that the segmenter keeps glued on.
const spokenSentences = text => segments(String(text || '')).flatMap(part => part.split(/(?<=[a-z0-9)'"][.!?]\s+)(?=[a-h](?:[1-8]|x[a-h])\b)/));
/** A test for one sentence: does it only say a sentence of the earlier reply again? Null when there's nothing to compare with. */
export function restatesEarlier(previous) {
    const earlier = spokenSentences(previous).map(meaningWords).filter(words => words.length >= 3).map(words => new Set(words));
    if(!earlier.length) return null;
    return sentence => {
        const words = meaningWords(sentence);
        if(words.length < 4) return false;
        // A square the earlier reply never named is news.
        return earlier.some(seen => words.every(word => !/^[a-h][1-8]$/.test(word) || seen.has(word))
            && words.filter(word => seen.has(word)).length / words.length >= 0.7);
    };
}
export function repeatsEarlier(previous) {
    const restated = restatesEarlier(previous);
    if(!restated) return null;
    const check = text => restated(spokenSentences(text).find(hasWords) || '');
    check.decided = text => /[.!?](?:\s|$)/.test(String(text || '')) || String(text || '').trim().split(/\s+/).length >= 18;
    return check;
}
/** Drops follow-up sentences that only restate the earlier reply, as long as something new is left. */
export function dropRestatedSentences(text, previous) {
    const restated = restatesEarlier(previous);
    if(!restated) return { text, removed: [] };
    const parts = spokenSentences(text), removed = parts.filter(part => hasWords(part) && restated(part));
    if(!removed.length || parts.every(part => !hasWords(part) || removed.includes(part))) return { text, removed: [] };
    return { text: capitalize(parts.filter(part => !removed.includes(part)).join('').trim()), removed };
}

// "X is the thing to think about" announces a point instead of making it. Said plainly it's "Think about X".
// A whole sentence like "That's the one thing worth thinking about right now." says nothing at all.
const ING_BASE = { making: 'make', taking: 'take', having: 'have', giving: 'give', using: 'use', moving: 'move', saving: 'save',
    trading: 'trade', getting: 'get', putting: 'put', stopping: 'stop', hitting: 'hit', cutting: 'cut', letting: 'let', setting: 'set' };
const baseVerb = word => ING_BASE[word.toLowerCase()] || word.replace(/ing$/i, '');
const announcedSubject = String.raw`(?:that|this|it|which)(?:'s|\s+is|\s+was)`;
const importance = String.raw`(?:really\s+)?(?:the|all)\s+(?:(?:one|main|key|real|only|big|first|whole)\s+)*(?:thing|things|point|idea|part)\s+(?:(?:to|you\s+(?:need|want|have)\s+to)\s+(?:think\s+about|focus\s+on|remember|keep\s+in\s+mind|know|consider|notice|note|watch|worry\s+about|care\s+about)|worth\s+(?:thinking\s+about|focusing\s+on|remembering|knowing|considering|noticing|watching|worrying\s+about|caring\s+about))`;
const fillerSentence = new RegExp(String.raw`^\W*${announcedSubject}\s+(?:${importance}|what\s+(?:really\s+)?(?:matters|counts)|the\s+(?:(?:whole|main|real|big)\s+)?(?:key|point|idea))(?:\s+(?:here|now|right\s+now|in\s+this\s+position|at\s+the\s+moment|most))*\s*[.!]?\s*$`, 'i');
// "That's the thing to aim for." only points back at what was just said, whatever the verb.
const pointerSentence = /^\W*(?:that|this)(?:'s|\s+is)\s+(?:really\s+)?(?:the\s+(?:(?:one|main|key|real|only|big|first)\s+)*(?:thing|things|point|idea)|what)\s+(?:to|worth|you\s+(?:need|want|have)\s+to)\s+[a-z]+(?:\s+(?:about|on|for|with|out\s+for|in\s+mind))?(?:\s+(?:here|now|right\s+now|first|next))?\s*[.!]?\s*$/i;
const isFiller = sentence => fillerSentence.test(sentence) || pointerSentence.test(sentence);
const IMPORTANCE_FRAME = new RegExp(String.raw`(^|[.!?]\s+|,\s+(?:so|and|but)\s+)((?:(?!\b(?:is|are|was)\b)[^.!?,;:])+?)\s*(?:'s|\s+is|\s+are)\s+(?:really\s+)?(?:the\s+(?:(?:one|main|key|real|only|big|first)\s+)*things?|what)\s+(?:to|worth|you\s+(?:need|want|have)\s+to)\s+([a-z]+)(\s+(?:about|on|for|with|out\s+for|in\s+mind))?(?:\s+(?:here|now|right\s+now))?(\s+(?:first|next|soon))?(?=\s*[.!?]|\s*$)`, 'gi');
const lowerLead = phrase => phrase.replace(/^(?:The|Your|Their|This|That|These|Those|A|An|His|Her|Its|It|Our|My|Getting|Keeping|Making|Taking)\b/, word => word.toLowerCase());
export function plainImportance(text) {
    const parts = spokenSentences(text);
    const kept = parts.filter(part => !isFiller(part));
    const removed = parts.filter(part => !kept.includes(part));
    if(!kept.some(hasWords)) return { text, removed: [] };
    const joined = removed.length ? kept.join('').trim() : String(text || '');
    const result = joined.replace(IMPORTANCE_FRAME, (match, lead, subject, verb, particle = '', when = '') => {
        const [, connector = '', rest] = subject.trim().match(/^((?:so|and|but|now|then|honestly|really)\b,?\s+)?([\s\S]*)$/i);
        if(rest.split(/\s+/).length > 14 || /^(?:what|which|who|where|there)\b/i.test(rest)) return match;
        const doing = baseVerb(verb.toLowerCase()), tail = particle.trim().toLowerCase().replace(/\s+/g, ' ');
        const phrase = connector + (tail === 'in mind' ? `${doing} ${lowerLead(rest)} in mind` : `${doing}${tail ? ` ${tail}` : ''} ${lowerLead(rest)}`) + when;
        return `${lead}${/[.!?]\s+$|^$/.test(lead) ? capitalize(phrase) : phrase}`;
    });
    return { text: result, removed };
}

export function moveGradeKind(label) {
    const text = String(label || '').toLowerCase();
    if(/(?:catastrophic|blunder|mistake|inaccuracy|weak)/.test(text)) return 'bad';
    if(/(?:best|excellent|good|forced)/.test(text)) return 'good';
    return 'unknown';
}

function automaticFeatures(record, playerColor) {
    if(!record.fen) return { hanging: [], minor: [], pawns: [], material: false, check: false };
    const facts = new Facts(record.fen), color = playerColor || facts.board.turn();
    const hanging = facts.find(null, color).filter(piece => facts.hanging(piece).length && facts.capturers(piece.square, color === 'w' ? 'b' : 'w').length);
    const minor = facts.find('nb', color).filter(piece => piece.square[1] === (color === 'w' ? '1' : '8'));
    const pawns = facts.find('p', color).filter(piece => facts.passed(piece) || facts.isolated(piece));
    const played = record.last?.fen && playedSan(record.last.fen, record.fen);
    return { hanging, minor, pawns, check: facts.board.in_check(), material: Boolean(played && /x|=/.test(played)),
        endgame: facts.pieces.length <= 10 };
}

// The threat probe is a null move for the side that just moved. After the player's own move it is
// their follow-up, not something the opponent is threatening against them.
function ownThreat(record, playerColor) {
    return Boolean(playerColor && record.fen && record.fen.split(' ')[1] !== playerColor);
}

export function shouldSpeakAutomatic(record = {}, chattiness = 'normal', { silentPlies = 0, calmTurns = 0, playerColor } = {}) {
    if(chattiness === 'chatty') return true;
    if(chattiness === 'quiet') return (realThreat(record.threat) && !ownThreat(record, playerColor)) || Boolean(record.last?.critical)
        || /\b(?:catastrophic|blunder|mistake)\b/i.test(record.last?.label || '');
    const bad = Boolean(record.last && moveGradeKind(record.last.label) === 'bad');
    const threat = realThreat(record.threat);
    const good = Boolean(record.last && moveGradeKind(record.last.label) === 'good');
    if(bad || threat || record.last?.critical) return true;
    const features = automaticFeatures(record, playerColor);
    if(features.check || features.material || features.hanging.length) return true;
    if(good || /neutral|forced/i.test(record.last?.label || '')) return silentPlies >= 1 || calmTurns % 2 === 1;
    if(silentPlies >= 1) return true;
    return true;
}

export function chooseCommentFocus(record = {}, previous = -1, { playerColor } = {}) {
    const threat = realThreat(record.threat) && !ownThreat(record, playerColor);
    const setup = realThreat(record.threat) && !threat;
    const bad = Boolean(record.last && moveGradeKind(record.last.label) === 'bad');
    const features = automaticFeatures(record, playerColor);
    const choices = threat ? ['what your opponent is after', 'what their threat aims at and why it matters']
        : bad ? ['what the move allowed', 'what to do now']
        : record.last?.critical ? ['why this was a particularly good find']
        : features.check ? ['meeting the check']
        : setup ? ['what the move sets up', 'what they have to answer now']
        : features.hanging.length ? [`the pressure on ${features.hanging[0].square}`, 'how the pieces defend each other']
        : features.material ? ['what the exchange changed', 'what the remaining pieces need']
        : ['what the move changed', ...(record.engine?.lines?.[0]?.pv?.length >= 2 ? ['the next few moves'] : []),
            ...(features.minor.length ? [`the undeveloped minor piece on ${features.minor[0].square}`] : []),
            ...(features.pawns.length ? [`the pawn structure around ${features.pawns[0].square}`] : []),
            ...(features.endgame ? ['king activity in this endgame'] : [])];
    const index = ((previous + 1) % choices.length + choices.length) % choices.length;
    return { index, focus: choices[index] };
}

function playedMove(previousFen, fen) {
    if(!previousFen || !fen) return null;
    // chess.js writes an en passant square after every double push, so that field is left out.
    const key = value => value.split(' ').slice(0, 3).join(' ');
    try {
        const board = new Chess(previousFen), target = key(fen);
        for(const move of board.moves({ verbose: true })) {
            board.move(move);
            const reached = key(board.fen()) === target;
            board.undo();
            if(reached) return { ...move, onlyMove: board.moves().length === 1 };
        }
    } catch {}
    return null;
}

const playedSan = (previousFen, fen) => playedMove(previousFen, fen)?.san || null;

// What the move into fen took, so a capture landing on the same square next reads as taking back.
function lastCapture(previousFen, fen) {
    const move = playedMove(previousFen, fen);
    return move?.captured ? { square: move.to, type: move.captured } : null;
}

const pieceNames = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const pieceValues = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// "attacking the pawn on e4" left a small model guessing whose pawn it was, so it often swapped sides.
// Only a piece that really stands there on this board gets an owner.
function namePieceOwners(text, fen, player) {
    if(!text || !fen || !['w', 'b'].includes(player)) return text;
    let board;
    try { board = new Chess(fen); } catch { return text; }
    return text.replace(/\bthe (king|queen|rook|bishop|knight|pawn) on ([a-h][1-8])\b/g, (all, name, square) => {
        const piece = board.get(square);
        return piece && pieceNames[piece.type] === name ? `${piece.color === player ? 'your' : 'their'} ${name} on ${square}` : all;
    });
}

// What the side that moved nets on its landing square when both sides keep taking back with their cheapest piece
// and either side may stop once taking on would lose. A king counts as priceless, so it only takes last.
function exchangeNet(captured, moved, theirs, ours) {
    const gains = [captured], sides = [[...theirs], [...ours]];
    let target = moved;
    while(sides[(gains.length - 1) % 2].length) {
        gains.push(target - gains.at(-1));
        target = sides[(gains.length - 2) % 2].shift();
    }
    for(let depth = gains.length - 1; depth > 0; depth--) gains[depth - 1] = -Math.max(-gains[depth - 1], gains[depth]);
    return gains[0];
}

/**
 * What happens to the piece that makes the key move, read off the board after it.
 * Left out, the model guesses: it calls a free pawn a trade or names a defender from before the move.
 * taken is what the last move captured. A capture landing on that square takes back, so it is weighed against the loss.
 */
export function landingNote(fen, san, { taken = null } = {}) {
    try {
        const board = new Chess(fen);
        const move = board.move(san);
        if(!move || board.in_checkmate()) return '';
        const after = new Facts(board.fen());
        const enemy = move.color === 'w' ? 'b' : 'w';
        const piece = pieceNames[move.promotion || move.piece];
        const side = squares => squares.map(square => ({ square, type: after.board.get(square).type }))
            .sort((a, b) => pieceValues[a.type] - pieceValues[b.type]);
        const named = ({ square, type }) => `the ${pieceNames[type]} on ${square}`;
        const guards = side(after.attackers(move.to, move.color)), takers = side(after.attackers(move.to, enemy));
        const net = exchangeNet(pieceValues[move.captured] || 0, pieceValues[move.promotion || move.piece],
            takers.map(taker => pieceValues[taker.type]), guards.map(guard => pieceValues[guard.type]));
        const taker = takers[0] && named(takers[0]);
        if(move.captured) {
            const prize = `the ${pieceNames[move.captured]} on ${move.flags.includes('e') ? move.to[0] + move.from[1] : move.to}`;
            if(taken?.square === move.to) {
                const balance = net - pieceValues[taken.type];
                return balance > 0 ? `${move.san} takes back on ${move.to} and comes out ahead in the trade`
                    : balance === 0 ? `${move.san} takes back ${prize}, so the trade comes out even`
                    : `${move.san} takes back ${prize}, but that does not make up for the ${pieceNames[taken.type]} lost there`;
            }
            if(!takers.length) return `${move.san} wins ${prize} for free, nothing can take back`;
            if(guards.length && net >= pieceValues[move.captured]) return `${move.san} wins ${prize} and keeps it, ${named(guards[0])} guards ${move.to}`;
            return net > 0 ? `${move.san} wins ${prize}, and still comes out ahead after the trades on ${move.to}`
                : net === 0 ? `${move.san} trades for ${prize}, ${taker} can take back`
                // The engine chose a move that loses the plain swap, so a tactic follows. Say who can take, not that it loses.
                : `${move.san} takes ${prize}, ${taker} can take the ${piece} back`;
        }
        // A pawn offered on purpose is a break or a sacrifice, and "nothing guards it" reads to the model like a blunder.
        if(!takers.length || move.piece === 'p' || move.piece === 'k') return '';
        if(net < 0) return `after ${move.san} ${taker} can take the ${piece} on ${move.to}${guards.length ? '' : ', nothing guards it'}`;
        return guards.length ? `after ${move.san} the ${piece} on ${move.to} is guarded by ${guards.map(named).join(' and ')}` : '';
    } catch { return ''; }
}

/**
 * The one checked fact an automatic comment should be about, picked in code before the model talks.
 * On 20 hard positions this took the small model from about 7 to about 16 useful comments,
 * because a vague focus let it drift into pressure talk while the refutation sat unused in the notes.
 * facts come from readFactLines: L1 is the best line for the side to move, T the threat, R1 a tested defence.
 * fen is the board those moves are played on, so the point can say what the key move leaves behind.
 */
export function commentKeyPoint(facts = {}, { played = '', moveGrade = '', hideMoves = false, fen = '', previousFen = '', earlierFen = '' } = {}) {
    // Scores and engine ranks stay out, the coach talks as if it sees the board.
    // A mechanism that only says a piece moved or sees more squares gives the model nothing true to build on, so it guesses a reason.
    const empty = /, (?:opening a line for the \w+ on [a-h][1-8] to reach more squares|moving the \w+ from [a-h][1-8] to [a-h][1-8])(?=,|$)/;
    // Reaching the center explains little once most pieces are gone or the line ends in mate.
    const center = /, bringing the \w+ into reach of [^,]+, important squares in the center(?=,|$)/;
    const sparse = Boolean(fen) && (fen.split(' ')[0].match(/[a-z]/gi) || []).length <= 12;
    const verdict = fact => fact?.text.match(/^\S+ \(([^)]*)\)/)?.[1] || '';
    const mateBy = fact => (verdict(fact).match(/\b(White|Black) mates\b/) || fact?.text.match(/ending in checkmate by (White|Black)/))?.[1] || '';
    // Right after their own move the player is the side not to move.
    const sideToMove = fen.split(' ')[1];
    const player = played ? { w: 'b', b: 'w' }[sideToMove] : sideToMove;
    const plain = fact => {
        const text = fact?.text.replace(/^(\S+) \([^)]*\)/, '$1').replace(/, engine (?:best|second choice)/, '').replace(empty, '') || '';
        return namePieceOwners(sparse || mateBy(fact) ? text.replace(center, '') : text, fen, player);
    };
    const taken = lastCapture(previousFen, fen);
    const landing = fact => {
        const note = fen && fact ? landingNote(fen, fact.text.match(/^\S+/)[0], { taken }) : '';
        // Notes open with the move itself, and a pawn move such as bxc4 keeps its lowercase or it reads as a bishop move.
        return note ? ` ${note.replace(/^after\b/, 'After')}.` : '';
    };
    // The side to move: the player before their move, their opponent right after it. Without a board, any side counts.
    const mover = { w: 'White', b: 'Black' }[fen.split(' ')[1]] || '';
    const ours = side => Boolean(side) && (!mover || side === mover);
    const theirs = side => Boolean(side && mover) && side !== mover;
    const winning = verdict(facts.L1).match(/^-?(\d+(?:\.\d+)?), (White|Black) winning/);
    const lost = mateBy(facts.L1) ? theirs(mateBy(facts.L1)) : Boolean(winning && theirs(winning[2]) && Number(winning[1]) >= 5);
    // ", ending in checkmate" after a reply reads as if that reply mates, and after "force checkmate" it says it twice.
    const best = plain(facts.L1).replace(/, ending in checkmate by (White|Black)$/, ', and the line ends in checkmate by $1');
    const mateFree = text => text.replace(/, and the line ends in checkmate by (?:White|Black)$/, '');
    // The model can't help explaining a move, so it gets an honest way to describe one with no tactic behind it.
    const quiet = /^\S+, line /.test(best) ? ' It is a calm, steady move with nothing sharp behind it. Just name it as that, with no other reason or follow-up, and do not say what it opens, frees or prepares.' : '';
    // Stepping out of an attack is a retreat, not something the other side has to answer.
    const threat = /a real threat/.test(facts.T?.text || '') && !/, moving the \w+ out of /.test(facts.T.text)
        ? plain(facts.T).replace(/^if (?:White|Black) could move now they would play /, '').replace(/, a real threat.*$/, '') : '';
    const mating = ours(mateBy(facts.L1));
    const decisive = mating || ours(best.match(/\b(White|Black) wins \d+ points/)?.[1]);
    // A reply that only takes back evenly is a trade the move started, not something it allowed.
    const evenTrade = / takes back .*(?:comes out even|does not make up)/.test(landing(facts.L1));
    // "the trade comes out even" next to "wins 3 points in this line" reads as a contradiction.
    const note = decisive && evenTrade ? '' : landing(facts.L1);
    if(played) {
        const move = playedMove(previousFen, fen);
        const before = lastCapture(earlierFen, previousFen);
        const tookBack = move?.captured && before?.square === move.to ? `${played} took back on ${move.to}. ` : '';
        if(move?.onlyMove) return best ? `${tookBack}${played} was the only legal move. Their most likely answer is ${best}.${landing(facts.L1)}` : '';
        // A quiet reply says little about what a slip gave away, the stronger move it skipped says more.
        const missed = facts.M?.text.replace(empty, '').match(/, (\S+) was the engine choice(?:, (.+?))?(?:, with the line .*)?$/);
        const forcing = /check|removing|attacking|wins \d+ points|reaching the back rank/.test(facts.L1?.text || '') && !evenTrade;
        if(best && moveGradeKind(moveGrade) === 'bad' && !decisive && !forcing && missed)
            return `${tookBack}${missed[1]} was stronger than ${played}${missed[2] ? `, ${namePieceOwners(missed[2], previousFen, player)}` : ''}. Their most likely answer now is ${best}.${evenTrade ? landing(facts.L1) : ''}`;
        if(best && (decisive || !evenTrade && moveGradeKind(moveGrade) === 'bad'))
            return `${tookBack}${played} allows ${mating ? `a forced checkmate starting with ${mateFree(best)}` : best}.${note} Say what ${played} allowed.`;
        // A threat with no checked reason makes the model invent one, and "sets up a threat" read as the opponent's.
        if(threat.includes(',') && !hideMoves) return `${tookBack}With ${played} you now threaten ${threat}.`;
        return best ? `${tookBack}Their most likely answer is ${best}.${landing(facts.L1)}${quiet}` : '';
    }
    if(lost && best) {
        const mate = Boolean(mateBy(facts.L1));
        if(hideMoves) return mate ? 'There is no way out of the mating attack anymore. Say so kindly, without naming a move.'
            : 'The position is lost now. Say so kindly, without naming a move.';
        return mate ? `Every defence runs into checkmate now. The longest try is ${mateFree(best)}. Do not call it a shot or a save.`
            : `${threat ? `Their threat: ${threat}. ` : ''}The position is lost now, and the most stubborn try is ${best}. Do not call it a shot or a save.`;
    }
    if(decisive) {
        if(hideMoves) return `There is a shot here that ${mating ? 'ends in checkmate' : 'wins material'}. Hint at the target without naming the move.`;
        return mating ? `You can force checkmate, starting with ${mateFree(best).replace(/, (?:White|Black) wins \d+ points of material in this line$/, '')}.`
            : `You have a shot: ${best}.${note}`;
    }
    if(threat) {
        const holds = !hideMoves && facts.R1?.kind === 'defence that holds';
        return `Their threat: ${threat}.${holds ? ` A defence that holds: ${plain(facts.R1)}.${landing(facts.R1)}` : ''}`;
    }
    return best && !hideMoves ? `The strongest plan starts with ${best}.${landing(facts.L1)}${quiet}` : '';
}

/** The key point for an automatic comment, or '' for a typed question. The reply screen reuses it as a fallback. */
export function eventKeyPoint(question, { fen = '', previousFen = '', earlierFen = '', hideMoves = false, moveGrade = '', facts = {} } = {}) {
    const text = String(question || '').trim();
    if(!isMoveEvent(text) && text !== positionEvent) return '';
    return commentKeyPoint(facts, { played: isMoveEvent(text) ? text.slice('(played '.length, -1) : '', moveGrade, hideMoves, fen, previousFen, earlierFen });
}

/**
 * The key point as something a coach could say aloud, for when the checks cut the model's own version of it.
 * Engine lines, material counts and the notes meant for the model come out.
 */
export function spokenKeyPoint(key) {
    const sentences = String(key || '').replace(/, line [^,]*?(?=,|\.(?:\s|$))/g, '')
        .replace(/, (?:White|Black) gives up \d+ points? of material in this line/g, '')
        .replace(/, (White|Black) wins \d+ points? of material in this line/g, ', and $1 comes out ahead in material')
        .replace(/^Their threat: /, 'Their threat is ').replace(/\bYou have a shot: /, 'You have a shot with ')
        .replace(/, so the opponent must deal with the attack on the king\b/g, '')
        .replace(/\bA defence that holds: ([^,.]+)/, '$1 holds')
        .replace(/, the threat is no longer dangerous after it\b/g, ', and the threat is no longer dangerous')
        .replace(/, the threat move is no longer possible\b/g, ', and the threat is gone')
        .split(/(?<=\.)\s+/);
    // A move-free key point is an instruction to the model, not something to say.
    if(!sentences.some(sentence => /\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8]|O-O)/.test(sentence))) return '';
    return sentences.filter(sentence => !/^(?:Say |Do not |Just name |It is a calm)/.test(sentence)).join(' ').trim();
}

/**
 * What an automatic comment asks for, in place of the bare event string.
 * The player typed nothing, so the model hears that plainly instead of guessing the question was cut off.
 */
export function eventInstruction(question, { fen = '', previousFen = '', earlierFen = '', hideMoves = false, moveGrade = '', focus = '', recent = [], pattern = '', avoid = [], facts = {} } = {}) {
    const text = String(question || '').trim();
    const leaned = avoid.slice(0, 3).map(phrase => `"${phrase}"`).join(', ');
    const variety = (recent.length ? ` Do not copy these recent openings: ${recent.slice(-4).join('; ')}.` : '')
        + (leaned ? ` Recent comments already leaned on ${leaned}, so word it differently this time.` : '');
    const key = eventKeyPoint(text, { fen, previousFen, earlierFen, hideMoves, moveGrade, facts });
    // Extra reasons were the most common way a comment went wrong, so the rule names what the model kept adding.
    const rules = `No greeting, no question, and don't say whose move it is.${hideMoves ? ' Don\'t name or hint at a move for them.' : ''}`
        + (key ? ' Make that one point in your own words, then stop. Every claim must come from the point or the board facts:'
            + ' add no other reason, plan, follow-up or alternative move, and say nothing about activity, pressure, the center,'
            + ' structure, the initiative or king safety unless the point does. Only call something pinned, hanging or a threat when the facts say so.' : '');
    const intent = key ? `The point to make: ${key}` : focus ? `Focus on ${focus}, unless the position makes that wrong.` : '';
    const recurrence = pattern ? ` ${pattern}` : '';
    if(isMoveEvent(text)) {
        const san = text.slice('(played '.length, -1);
        let grade = 'If it was a mistake, say so plainly.';
        if(/(?:catastrophic|blunder|mistake)/i.test(moveGrade))
            grade = `It was a mistake or worse. Say plainly what ${san} allowed.`;
        else if(/(?:inaccuracy|weak)/i.test(moveGrade))
            grade = 'It gave a little away. Say concretely what it gave away, without overstating it.';
        else if(/neutral/i.test(moveGrade))
            grade = 'It was playable, not a mistake. Talk about what changed or what comes next.';
        else if(/(?:best|excellent|good|forced)/i.test(moveGrade))
            grade = 'It was a good move, so do not grade it. Talk about what changed or what comes next.';
        return `(The player didn't say anything. They just played ${san}.) React like a coach watching over their shoulder, `
            + 'in one or two short sentences: what the move does or allows, or what their opponent is after now. '
            + `${grade}${intent ? ` ${intent}` : ''}${recurrence}${variety} ${rules}`;
    }
    if(text === positionEvent) {
        const san = playedSan(previousFen, fen);
        return `(The player didn't say anything.${san ? ` Their opponent just played ${san}.` : ''}) `
            + `Like a coach watching over their shoulder, tell them in one or two short sentences what matters most now${intent ? '' : ' and why'}. `
            + `${intent}${recurrence}${variety}${intent || recurrence || variety ? ' ' : ''}${rules}`;
    }
    return null;
}

// Earlier automatic turns read as the event that happened, not as a strange question.
const earlierEvent = text => isMoveEvent(text) ? `(No message. They played ${String(text).trim().slice('(played '.length, -1)}.)`
    : String(text || '').trim() === positionEvent ? '(No message. The board changed.)' : null;

const questionMarker = 'Player question: ';
const binding = /^(?:CURRENT question-subject|Question subject)[^\n]*\n?/gm;

/**
 * The coaching messages as the model reads them, styled for one request.
 * english is false for the PCF LoRA, which keeps the trained wording.
 */
const messageText = messages => messages.map(item => typeof item.content === 'string' ? item.content : '').join('\n');

/** The key point an automatic comment is built around, read from the evidence messages before styling. */
export function coachingKeyPoint(messages, { style, english = true, automatic = false, question = '', fen = '', previousFen = '',
    earlierFen = '', hideMoves = false, moveGrade = '' } = {}) {
    if(!english || !coachStyle(style).events || !automatic) return '';
    return eventKeyPoint(question, { fen, previousFen, earlierFen, hideMoves, moveGrade, facts: readFactLines(messageText(messages)) });
}

export function styleCoachingMessages(messages, { style, english = true, overrides = {}, custom = false, automatic = false,
    question = '', hideMoves = false, moveRequested = false, reminder = '', fen = '', previousFen = '', earlierFen = '',
    moveGrade = '', focus = '', recent = [], pattern = '', avoid = [] } = {}) {
    const chosen = coachStyle(style);
    const natural = english && chosen.system;
    const extra = moveRequested && !hideMoves ? moveRequestedNote : hideMoves ? hideMovesNote : '';
    let styled = custom ? applyPromptOverrides(messages, overrides)
        : messages.map((item, index) => index === 0 && item.role === 'system'
            ? { ...item, content: natural ? chosen.system : `${item.content} ${penaVoice}` } : item);
    // A custom character keeps its voice, but still coaches by the same rules.
    styled = styled.map((item, index) => index === 0 && item.role === 'system'
        ? { ...item, content: `${item.content}${natural && !custom ? '' : ` ${coachingPolicy}`}${extra}` } : item);
    const instruction = english && chosen.events && automatic
        ? eventInstruction(question, { fen, previousFen, earlierFen, hideMoves, moveGrade, focus, recent, pattern, avoid,
            facts: readFactLines(messageText(messages)) }) : null;
    const lastIndex = styled.length - 1;
    return styled.map((item, index) => {
        if(index === lastIndex) {
            let content = item.content;
            const at = instruction ? content.lastIndexOf(questionMarker) : -1;
            if(at >= 0) {
                const before = content.slice(0, at).replace(binding, '').trimEnd();
                content = before ? `${before}\n\n${instruction}` : instruction;
            }
            return reminder ? { ...item, content: `${reminder}\n\n${content}` } : { ...item, content };
        }
        if(english && chosen.events && item.role === 'user' && earlierEvent(item.content))
            return { ...item, content: earlierEvent(item.content) };
        if(english && chosen.cleanup && item.role === 'assistant')
            return { ...item, content: dropAnnouncedLabels(item.content, {
                previous: styled.slice(0, index).filter(earlier => earlier.role === 'assistant').map(earlier => earlier.content),
                question: styled[index - 1]?.role === 'user' ? styled[index - 1].content : ''
            }).text };
        return item;
    });
}

// ---------- spoken cleanup ----------
// Each filter takes only what a listener would wait through, keeps the rest word for word,
// and gives back { text, removed } like the other reply checks.

const markerChars = /[\uE000-\uF8FF]/g;
const plain = text => String(text).replace(markerChars, '');

// Sentences with the spacing after them, so joining them back changes nothing else.
function segments(text) {
    const masked = text.replace(/\b\d+\.(?:\.\.)?|\.\.\./g, value => value.replaceAll('.', 'x'));
    return [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(masked)]
        .map(({ segment, index }) => text.slice(index, index + segment.length));
}
const hasWords = text => /[A-Za-z0-9]/.test(plain(text));
const capitalize = text => text.replace(/^([\s\uE000-\uF8FF"'(]*)([a-z])/, (_, lead, letter) =>
    /^[a-h](?:x|[1-8])/.test(text.slice(lead.length)) ? lead + letter : lead + letter.toUpperCase());

const turnTail = String.raw`(?:,?\s+(?:on\s+|at\s+)?move\s+\d+)?(?:,?\s+(?:in\s+)?(?:the\s+|an?\s+)?(?:opening|middlegame|endgame|ending)(?:\s+(?:phase|stage|position))?)?`;
// "Your move" can start a real sentence ("Your move to e4 was strong"), so only the unmistakable forms lose a lead-in.
const clearTurn = String.raw`(?:(?:(?:it'?s|it\s+is)\s+)?(?:white|black)(?:\s+is)?\s+(?:to\s+(?:move|play)|on\s+move)|(?:it'?s|it\s+is)\s+(?:white's|black's|your|their|the\s+opponent's|your\s+opponent's)\s+(?:move|turn)|you(?:'re|\s+are)\s+(?:to\s+(?:move|play)|on\s+move))${turnTail}`;
const anyTurn = String.raw`(?:${clearTurn}|(?:white's|black's|your|their|the\s+opponent's|your\s+opponent's)\s+(?:move|turn)${turnTail})`;
const turnSentence = new RegExp(String.raw`^\s*(?:(?:so|okay|ok|right|alright|now|well),?\s+)?${anyTurn}\s*[.!]*["')\]\s\uE000-\uF8FF]*$`, 'i');
const turnLead = new RegExp(String.raw`^(\s*)(?:(?:so|okay|ok|right|alright|now|well),?\s+)?(?:with\s+)?${clearTurn}\s*(?:,\s*(?:and|so|but)\s+|,\s+(?=(?:the|your|their|black's|white's|his|her|my)\s)|:\s+|;\s+|\s+and\s+|\s*[\u2013-]\s+)`, 'i');
const midTurnLead = /^(\s*)(?:the\s+)?position\s+is\s+(?:white|black)\s+to\s+move(?:,\s*move\s+\d+)?(?:,\s*with\b)?\s*(?:,?\s*)/i;
const asksTurn = /\b(?:whose|who'?s|who\s+is)\b[^?]*\b(?:move|turn)\b|\b(?:my|your)\s+(?:move|turn)\b|\bto\s+move\b/i;

/** "White to move." opens a comment the listener already knows. The sentence or its lead-in goes. */
export function dropTurnStatements(text, { question = '' } = {}) {
    if(asksTurn.test(String(question || ''))) return { text, removed: [] };
    const parts = segments(String(text || '')), removed = [];
    const kept = parts.map(part => {
        if(turnSentence.test(plain(part))) { removed.push(part.trim()); return ''; }
        const mid = part.match(midTurnLead);
        if(mid && hasWords(part.slice(mid[0].length))) {
            removed.push(mid[0].trim());
            return capitalize(mid[1] + part.slice(mid[0].length));
        }
        const lead = part.match(turnLead);
        if(lead && hasWords(part.slice(lead[0].length))) {
            removed.push(lead[0].trim());
            return capitalize(lead[1] + part.slice(lead[0].length));
        }
        return part;
    });
    const result = kept.join('');
    return removed.length ? { text: result.trim(), removed } : { text, removed: [] };
}

// "If you want to keep the bishop, play Be2" is advice, so "if you want" counts only before a comma or an "I can".
const offer = /^\s*(?:(?:and|but|so|also|anyway|or),?\s+)?(?:if\s+you(?:'d)?\s+(?:want|like|wish|prefer)(?:\s*,|\s+(?:me|i|we)\b|\s+to\s+(?:see|hear|know|go\s+deeper|dig))|if\s+(?:it|that)\s+helps|whenever\s+you(?:'re|\s+are)\s+ready|want\s+me\s+to|would\s+you\s+like|do\s+you\s+want\s+me\s+to|shall\s+(?:i|we)|should\s+i|let\s+me\s+know|feel\s+free|happy\s+to|i\s+can\s+(?:also\s+)?(?:walk|show|go|explain|break|look|dig|compare|check|talk|give|point|run)|(?:i|we)\s+could\s+(?:also\s+)?(?:walk|look|go|dig|compare|check|talk|run))(?:\b|(?<=,))/i;
const checkIn = /^\s*(?:(?:so|and|anyway|now|or),?\s+)?(?:(?:what|which|where|how)\b[^?]{0,90}\b(?:you|your)\b[^?]{0,70}\b(?:want|like|prefer|focus|focusing|thinking|think|planning|plan|considering|go\s+with|take\s+it|look\s+at|dig\s+into|tackle|curious|lean(?:ing)?)\b[^?]*|(?:does|did)\s+(?:that|this)\s+(?:help|make\s+sense)[^?]*|makes?\s+sense|any\s+(?:questions|thoughts)[^?]*|sounds?\s+good|(?:do\s+you\s+)?want\s+(?:me\s+)?to\b[^?]*|shall\s+(?:i|we)\b[^?]*|ready\b[^?]*|what(?:'s|\s+is)\s+your\s+(?:plan|idea|thinking|move|call)[^?]*|thoughts)\s*\?/i;
// An automatic comment answers nothing, so talk about a missing question is confusion, not coaching.
const confused = /\b(?:question|message)\b[^.!?]{0,40}\b(?:cut\s+off|cut\s+short|missing|empty|incomplete|blank|truncated|got\s+lost)\b|\bwhat\s+(?:are|were)\s+you\s+asking\b|\byou\s+didn'?t\s+(?:ask|say|type)\b|\bno\s+question\b|\bnothing\s+(?:was\s+)?asked\b|\bwhat\s+do\s+you\s+want\s+me\s+to\s+(?:look\s+at|focus\s+on|check)\b/i;
const metaOnly = /\b(?:(?:board\s+)?facts|evidence|notes?|labels?|instructions?|prompt|data)\b/i;
const metaWithChess = /\b(?:the|a)\s+(?:pawn-chain|pawn chain|engine|piece|position|board|opening|stockfish|computer)\s+note\b|\b(?:engine|pawn-chain|pawn chain)\s+(?:line|note)\b/i;
const chessWord = /\b[a-h][1-8]\b|\b(?:king|queen|rook|bishop|knight|pawn|piece)s?\b|\b[KQRBN]?[a-h]?x?[a-h][1-8]\b|\bO-O\b/;
// The model planning its reply out loud, which only belongs in its thoughts.
const planning = /^\s*(?:(?:so|okay|ok|now),?\s+)?(?:i(?:\s+(?:should|need\s+to|will|must)|['’]ll)\s+(?:give|answer|keep|focus|respond|reply|stay|avoid|not|mention|explain|say|stick|point\s+out|be\s+(?:brief|short|concise|careful))|the\s+(?:user|player)\s+(?:is\s+asking|asks|asked|wants|wanted|didn'?t|did\s+not|just\s+(?:played|moved|made))|the\s+question\s+is\s+(?:open|vague|broad|general|asking|about|unclear)|(?:this|that)\s+is\s+an?\s+(?:open|automatic|general)\b)/i;

/**
 * Offers to say more and check-in questions at the end, the "anything else?" of a coach, go.
 * An automatic comment also loses any closing question and any talk about a question it never got.
 */
export function dropClosingOffers(text, { event = false } = {}) {
    let parts = segments(String(text || ''));
    const removed = [];
    const drop = index => { removed.push(parts[index].trim()); parts = parts.filter((_, at) => at !== index); };
    const words = () => parts.filter(hasWords).length;
    if(event) for(let index = parts.length - 1; index >= 0; index--) {
        const sentence = plain(parts[index]);
        if(confused.test(sentence) || metaOnly.test(sentence) && (!chessWord.test(sentence) || metaWithChess.test(sentence))) drop(index);
    }
    for(let index = parts.length - 1; index >= 0; index--) {
        const sentence = plain(parts[index]);
        if(offer.test(sentence) || planning.test(sentence) && !chessWord.test(sentence)) drop(index);
    }
    while(words() > 0) {
        const last = parts.findLastIndex(hasWords), sentence = plain(parts[last]).trim();
        if(!/\?["')\]]*$/.test(sentence) || !(event || checkIn.test(sentence))) break;
        drop(last);
    }

    return removed.length ? { text: parts.join('').trim(), removed } : { text, removed };
}

// A closing nudge with nothing on the board in it, like "Keep the pressure on." or ", so stay alert.",
// after the reply already made a concrete point. Advice that names a square, move or mate stays.
const concrete = /\b[a-h][1-8]\b|\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8]\b|\bO-O\b|\b(?:mate|check)\b/;
const vagueAdvice = /^(?:(?:so|and|but|just|now|then),?\s+)*(?:watch|keep|stay|play\s+(?:it|that|this)\b|be\s+(?:ready|careful|alert|patient)|make\s+sure|remember|don['’]t\s+(?:rush|ignore|forget|let|leave|lose|drift|relax|panic|get)|you(?:['’]ll|\s+will)?\s+(?:need|want|have)\s+to\s+(?:stay|keep|watch|be)|your\s+(?:next\s+)?(?:step|job|plan)\s+is\s+to\s+(?:keep|stay|watch|be))\b/i;
const vagueClause = /,\s+(?:so|and)\s+([^,.!?;]+?)([.!?]["')\]]*)(\s*)$/;
// "Don't rush" tells a player to slow down for no reason on the board, even when the sentence names a square.
const needlessCaution = /^(?:(?:so|and|but|just|now),?\s+)*(?:don['’]t|do\s+not|no\s+need\s+to)\s+(?:rush|hurry|waste|just|get\s+(?:distracted|fancy|cute)|bother|overthink)\b/i;
// "Just that, no more." repeats the prompt's instruction back instead of saying anything.
const echoedInstruction = /^(?:just\s+that|that['’]s\s+(?:it|all)|nothing\s+(?:more|else))(?:[,.]?\s+(?:no\s+more|nothing\s+(?:more|else)))?[.!]?$/i;
// "and it's the engine's top choice" grades the move by authority instead of saying what it does on the board.
const engineRank = String.raw`(?:it['’]s|it\s+is|that['’]s|that\s+is|this\s+is)\s+(?:also\s+)?(?:the\s+)?engine['’]?s?\s+(?:top|first|best|main|preferred|favou?rite)\s+(?:choice|line|move|pick|option|idea)`;
const engineClause = new RegExp(String.raw`(?:,\s*(?:and\s+|so\s+)?|\s+and\s+)${engineRank}(?=[,.!?]|$)`, 'gi');
const engineSentence = new RegExp(String.raw`^(?:(?:and|so|plus),?\s+)?${engineRank}[.!]?$`, 'i');
export function dropVagueAdvice(text) {
    const removed = [];
    const ranked = String(text || '').replace(engineClause, clause => (removed.push(clause.trim()), ''));
    let parts = segments(ranked);
    const vague = words => vagueAdvice.test(words.trim()) && !concrete.test(words) && words.trim().split(/\s+/).length <= 16;
    const cautious = parts.map(part => needlessCaution.test(plain(part).trim()) || echoedInstruction.test(plain(part).trim()) || engineSentence.test(plain(part).trim()));
    if(parts.some((part, index) => hasWords(part) && !cautious[index])) {
        removed.push(...parts.filter((part, index) => cautious[index]).map(part => part.trim()));
        parts = parts.filter((part, index) => !cautious[index]);
    }
    const last = parts.findLastIndex(hasWords);
    if(last > 0 && concrete.test(parts.slice(0, last).map(plain).join(' ')) && vague(plain(parts[last]))) {
        removed.push(parts[last].trim());
        parts = parts.slice(0, last);
    }
    let result = parts.join('').trimEnd();
    const clause = result.match(vagueClause);
    if(clause && concrete.test(plain(result.slice(0, clause.index))) && (vague(plain(clause[1])) || needlessCaution.test(plain(clause[1]).trim()))) {
        removed.push(clause[1].trim());
        result = `${result.slice(0, clause.index)}${clause[2]}`;
    }
    return removed.length ? { text: result.trim(), removed } : { text, removed };
}

// "Small concession, not a disaster" grades the move a second time and says nothing about the board.
const severity = String.raw`not\s+(?:a\s+(?:disaster|catastrophe|tragedy|big\s+deal|huge\s+deal|blunder|(?:major|serious|big|huge)\s+(?:mistake|error|problem))|the\s+end\s+of\s+the\s+world)`;
const hedgeLead = new RegExp(String.raw`^(\s*)(?:(?:it(?:['’]s|\s+is|\s+was)|that(?:['’]s|\s+is|\s+was)|this\s+is)\s+)?(?:(?:just|only)\s+)?(?:a\s+)?(?:small|minor|slight|little|tiny)\s+[\w-]+,?\s+${severity},?\s+(?:(?:but|since|because|as|and)\s+)?`, 'i');
const hedgeClause = new RegExp(String.raw`,\s+(?:but\s+)?${severity}(?=[,.!?])`, 'gi');
export function dropSeverityHedges(text) {
    const removed = [];
    const kept = segments(String(text || '')).map(sentence => {
        if(!new RegExp(`\\b${severity}\\b`, 'i').test(plain(sentence))) return sentence;
        const trimmed = sentence.replace(hedgeLead, (_, space) => space).replace(hedgeClause, '');
        if(trimmed !== sentence && concrete.test(plain(trimmed)) && !new RegExp(`\\b${severity}\\b`, 'i').test(plain(trimmed)))
            return trimmed.replace(/^(\s*)(\S)/, (_, space, first) => space + first.toUpperCase());
        removed.push(sentence.trim());
        return null;
    }).filter(sentence => sentence !== null);
    return removed.length || kept.join('') !== text ? { text: kept.join('').trim(), removed } : { text, removed };
}

const functionWords = new Set('a an the is are was were be been being to of in on at by for from with into onto toward towards around against over under through behind after before about out up down off across along past between among within without and or but so as if then than that this it its your their you they we our my his her not no can could should would will do does did have has had just also now still here there it\'s that\'s there\'s here\'s it\'ll you\'re they\'re we\'re'.split(' '));
const chessWords = /^(?:[a-h][1-8]|[kqrbn]?[a-h]?[1-8]?x?[a-h][1-8]|king|queen|rook|bishop|knight|pawn|piece|square|file|rank|diagonal|move|white|black|check|castle|castling|castled|centre|center|development|endgame|opening|middlegame|pin|pinned|fork|forked|skewer|skewered|checkmate|mate|stalemate|promotion|promote|queening|underpromotion)s?$/;

// "the open e-file" is one chess term, not the phrase "open e".
const chessTerms = text => text.replace(/\b(?:half-)?open\s+(?:[a-h]-)?(files?)\b|\b[a-h]-(files?|pawns?)\b/gi, (_, open, single) => open || single);

export function voicePhrases(text) {
    const words = chessTerms(markdownPlain(plain(text))).toLowerCase().replace(/’/g, "'").match(/[a-z][a-z0-9]*(?:'[a-z]+)?/g) || [];
    const found = new Set();
    for(let size = 2; size <= 6; size++) for(let index = 0; index <= words.length - size; index++) {
        const group = words.slice(index, index + size);
        if(group.some(word => chessWords.test(word.replace(/'s$/, ''))) || group.every(word => functionWords.has(word))) continue;
        found.add(group.join(' '));
    }
    return found;
}

// The wording recent comments keep reaching for, longest form first, so the next prompt can steer away before the limit is hit.
// Phrases a stock rewording already covers come last, because the repetition limit can still vary those after generation.
export function leanedPhrases(recent = [], { window = 10, least = 2, most = 3 } = {}) {
    const counts = new Map();
    for(const previous of recent.slice(-(window - 1)))
        for(const phrase of voicePhrases(previous)) counts.set(phrase, (counts.get(phrase) || 0) + 1);
    const candidates = [...counts].filter(([, count]) => count >= least);
    const reworded = candidates.map(([phrase]) => phrase).filter(phrase => stockWordings.some(([pattern]) => pattern.test(phrase)));
    const covered = phrase => reworded.some(longer => ` ${longer} `.includes(` ${phrase} `)) ? 1 : 0;
    const frequent = candidates.sort((a, b) => covered(a[0]) - covered(b[0]) || b[1] - a[1] || b[0].split(' ').length - a[0].split(' ').length);
    const chosen = [];
    for(const [phrase] of frequent) {
        if(chosen.some(kept => ` ${kept} `.includes(` ${phrase} `) || ` ${phrase} `.includes(` ${kept} `))) continue;
        chosen.push(phrase);
        if(chosen.length >= most) break;
    }
    return chosen;
}

// Same-meaning wordings for the stock coaching phrases that pile up over a game.
// They only replace a phrase that has already been said in too many recent comments.
const stockWordings = [
    [/\b(is|are)\s+hanging\s+to\b/i, ['$1 unprotected against', 'can be taken for free by']],
    [/\bhanging\s+to\b/i, ['loose against', 'unprotected against']],
    [/\b(is|are)\s+hanging\b(?!\s+to\b)/i, ['$1 loose', 'can be taken for free']],
    [/\bhangs\b/i, ['drops', 'loses']],
    [/\bso\s+don['’]t\b/i, ['so you shouldn\'t', 'so be careful not to']],
    [/\bdon['’]t\s+let\b/i, ['avoid letting', 'be careful not to let']],
    [/\b(has|have|need|needs)\s+to\s+deal\s+with\b/i, ['$1 to handle', '$1 to take care of']],
    [/\bdeal\s+with\b/i, ['handle', 'take care of']],
    [/\bunder\s+fire\b/i, ['under attack']],
    [/\bthe\s+(?:thing|piece|one)\s+to\s+watch\b/i, ['the main danger', 'what needs watching']],
    [/\bkeep\s+an\s+eye\s+on\b/i, ['watch', 'be ready for']],
    [/\bthe\s+real\s+([a-z]+)\b/i, ['the main $1', 'the bigger $1']],
    [/\bstuck\s+in\b/i, ['caught in', 'left in']],
    [/\bso\s+keep\b/i, ['so make sure you keep', 'so try to keep']],
    [/\b(is|are)\s+doing\s+nothing\b/i, ['$1 idle', 'has no job']],
    [/\bkeeps\s+the\s+([a-z]+)\s+(active|useful|guarded|safe|protected)\b/i, ['leaves the $1 $2', 'lets the $1 stay $2']],
    [/\bkeep\s+the\s+([a-z]+)\s+(active|useful|guarded|safe|protected)\b/i, ['make sure the $1 stays $2', 'leave the $1 $2']],
    [/\bkeep\s+(the|your)\s+((?:[a-z]+\s+){1,2}and\s+(?:the\s+|your\s+)?[a-z]+)\s+(active|useful|guarded|safe|protected|alive|busy|developed)\b/i,
        ['make sure $1 $2 stay $3', 'leave $1 $2 $3']],
    [/\bkeep\s+(the|your)\s+(?=bishop\s+pair\b)/i, ['hold on to $1 ', 'hang on to $1 ']],
    [/\bthe\s+one\s+thing\b/i, ['the only thing', 'the single thing']],
    [/\bkeeps\s+the\s+(?=(?:centre|center|pressure|initiative|tension|structure|balance)\b)/i, ['holds the ', 'maintains the ']],
    [/\bkeep\s+the\s+(?=(?:centre|center|pressure|initiative|tension|structure|balance)\b)/i, ['hold the ', 'maintain the ']],
    [/\ba\s+bit\b(?!\s+of\b)/i, ['slightly', 'somewhat']],
    [/\bwill\s+likely\b/i, ['will probably', 'will most likely']],
    [/\bunder\s+pressure\b/i, ['under attack', 'being targeted']],
    [/\b(in|on|toward|towards|into|through|across)\s+the\s+middle\b(?!\s+of\b)/i, ['$1 the centre']],
    [/\beyeing\b/i, ['aiming at', 'looking at']],
    [/\btake\s+it\b(?!\s+(?:easy|slow|back)\b)/i, ['capture it', 'grab it']],
    [/\bneeds\s+to\b/i, ['has to', 'must']],
    [/\bneed\s+to\b/i, ['have to']],
    [/\bdon['’]t\s+rush\b/i, ['no need to rush']],
    [/\bthe\s+natural\s+(move|way|follow-up|break|reply|plan|choice|idea|square|recapture|response)\b/i, ['the obvious $1', 'the normal $1']],
    [/\bactive\s+on\s+the\s+(?=(?:(?:half-)?open\s+)?(?:[a-h]-)?(?:files?|ranks?|diagonals?)\b|(?:\d(?:st|nd|rd|th)|first|second|seventh|eighth)\s+rank\b)/i, ['active along the ', 'working on the ']],
    [/\bkeep\s+the\s+([a-z0-9]+(?:\s+and\s+[a-z]+)?)\s+coordinated\b/i, ['coordinate the $1', 'make the $1 work together']],
    [/\bkeep\s+the\s+([a-z0-9]+(?:\s+and\s+[a-z]+)?)\s+(connected|together)\b/i, ['leave the $1 $2']],
    [/\band\s+keeps?\s+(?=(?:the|your|their)\b)/i, ['while keeping ']],
    [/\b(?:(?:make\s+sure\s+(?:that\s+)?you|try\s+to)\s+)?keep\s+(the|your)\s+(king|queen|rook|bishop|knight|pawn)\s+(?=(?:tied|pinned|posted|placed|parked|close|near|next|on|in|behind|ready|busy)\b)/i,
        ['make sure $1 $2 stays ', '$1 $2 should stay ']],
    [/\b(?:(?:make\s+sure\s+(?:that\s+)?you|try\s+to)\s+)?keep\s+(the|your)\s+(king|queen|rook|bishop|knight|pawn)\s+(guarding|defending|covering|protecting|watching|supporting|controlling|blocking|holding)\b/i,
        ['make sure $1 $2 is still $3', 'let $1 $2 carry on $3']],
    [/\b(?:(and\s+)(?:it\s+)?|it\s+)(also\s+)?leaves\s+((?:(?:your|the|their)\s+)?[a-h][1-8](?:\s+(?:pawn|square|knight|bishop|rook|queen|king))?|(?:your|the|their)\s+(?:king|queen|rook|bishop|knight|pawn))\s+(?!(?:and|or|side|safety|shelter|cover|wing|file|diagonal|rank)\b)(?=[a-z])/i,
        ['$1$3 is $2left ']],
    [/\b(?:(and\s+)(?:it\s+)?|it\s+)(also\s+)?leaves\s+([a-h][1-8]\s+and\s+[a-h][1-8](?:\s+(?:pawns|squares))?|(?:your|the|their)\s+(?:pawns|pieces|rooks|knights|bishops))\s+(?!(?:and|or)\b)(?=[a-z])/i,
        ['$1$3 are $2left ']],
    [/\b(is|are)\s+((?:also|still)\s+)?doing\s+(?:real|a\s+lot\s+of)\s+work\b/i, ['$1 $2working hard', '$1 $2very busy']],
    [/\b(is|are)\s+((?:also|still)\s+)?doing\s+(defensive|attacking|useful|important|heavy|good)\s+work\b/i, ['$1 $2busy with $3 work']],
    [/\b(is|are)\s+((?:also|still)\s+)?doing\s+the\s+work\b/i, ['$1 $2carrying the load']],
    [/\bthing\s+to\s+(?=(?:answer|deal|handle|fix|solve|address|meet|stop)\b)/i, ['problem to ', 'issue to ']],
    [/\b(?:right\s+)?in\s+the\s+middle\s+of\s+(?=(?:black's|white's|black’s|white’s|their|the\s+enemy|enemy|the\s+opponent's)\b)/i, ['surrounded by ']],
    [/\bthe\s+pressure\b/i, ['the squeeze', 'the grip']],
    [/\bpressure\s+on\b/i, ['pressure against']]
];

function overused(sentence, counts, limit) {
    return [...voicePhrases(sentence)].filter(phrase => (counts.get(phrase) || 0) >= limit);
}

// Rewords the overused stock phrases in one sentence, keeping its chess content word for word.
function varyStockWording(sentence, counts, limit) {
    let current = sentence, worst = overused(current, counts, limit);
    for(const [pattern, wordings] of stockWordings) {
        if(!worst.length) break;
        const found = current.match(pattern);
        if(!found) continue;
        const own = (found[0].toLowerCase().replace(/’/g, "'").match(/[a-z][a-z0-9]*(?:'[a-z]+)?/g) || []).filter(word => !functionWords.has(word));
        if(!worst.some(phrase => phrase.split(' ').some(word => own.includes(word)))) continue;
        const options = wordings.map(wording => {
            const replaced = current.replace(pattern, (...match) => wording.replace(/\$(\d)/g, (_, at) => match[at] ?? ''));
            const result = /^\s*[A-Z]/.test(current) ? capitalize(replaced) : replaced;
            return { result, left: overused(result, counts, limit) };
        });
        const best = options.reduce((chosen, option) => option.left.length < chosen.left.length ? option : chosen);
        if(best.left.length < worst.length) { current = best.result; worst = best.left; }
    }
    return current;
}

export function limitVoiceRepetition(text, recent = [], { limit = 3, window = 10 } = {}) {
    const counts = new Map();
    for(const previous of recent.slice(-(window - 1)))
        for(const phrase of voicePhrases(previous)) counts.set(phrase, (counts.get(phrase) || 0) + 1);
    const removed = [];
    let changed = false;
    const kept = segments(text).map(original => {
        const sentence = varyStockWording(original, counts, limit);
        if(sentence !== original) changed = true;
        if(chessWord.test(plain(sentence).toLowerCase())) return sentence;
        if(!overused(sentence, counts, limit).length) return sentence;
        removed.push(sentence.trim());
        return null;
    }).filter(sentence => sentence !== null);
    return { text: removed.length || changed ? kept.join('').trim() : text, removed };
}

// Both streaming speech and the final presentation use this ordered gate.
// "Watch for that" or "It hits d4" only made sense after the sentence that a filter just took out.
const backReference = /^\s*(?:(?:watch|look)(?: out)? for (?:that|this|it)|that's|this is|it's|(?:it|that|this|so|then|which)(?!\s+(?:pawn|knight|bishop|rook|queen|king|move|square|file|rank|diagonal|piece|check|trade|line)s?\b))\b/i;
function dropOrphanedReference(source, result) {
    const words = sentence => new Set(markdownPlain(plain(sentence || '')).toLowerCase().match(/[a-z0-9']+/g) || []);
    const [lead, ...rest] = segments(result);
    if(!lead || !backReference.test(markdownPlain(plain(lead)))) return result;
    const leadWords = words(lead);
    const overlap = segments(String(source || '')).map(sentence => [...words(sentence)].filter(word => leadWords.has(word)).length);
    // Still the raw reply's opening sentence, maybe reworded, so it has nothing it lost.
    if(overlap.indexOf(Math.max(...overlap)) <= 0) return result;
    return capitalize(rest.join('').trim());
}

const bareMove = /^(?:(?:Start with|Play)\s+)?(?:\.\.\.\s*)?((?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]|O-O(?:-O)?)(?:=[QRBN])?[+#]?)(?:\s+is\s+the\s+(?:move|key move|natural move|move to look at|one to look at|idea|plan))?\s*[.!]?$/;

// When the checks strip every reason from a suggestion, a bare "f4 is the move." gets its checked board effect back.
function restoreReason(result, fen) {
    const stub = markdownPlain(result).trim().match(bareMove);
    if(!stub) return result;
    try {
        const move = new Chess(fen).move(stub[1].replace(/[+#]$/, ''));
        if(!move) return result;
        const reason = moveMechanism(checkedLine(fen, [move.from + move.to + (move.promotion || '')], 1)[0]);
        return reason && !/^(?:moving the \w+ from|opening a line for)/.test(reason) ? `${move.san} is the move, ${reason}.` : result;
    } catch { return result; }
}

// Four moves in a row is an engine line read out, which nobody can follow by ear. A move number makes two enough.
const sanToken = String.raw`(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]|O-O(?:-O)?)(?:=[QRBN])?[+#]?`;
const lineGap = String.raw`(?:,?\s+|\s*,\s*|\s*\.\.\.\s*)(?:\d+\.+\s*)?`;
const readOutLine = new RegExp(String.raw`(?:\d+\.+\s*${sanToken}(?:${lineGap}${sanToken})+|\.\.\.\s*${sanToken}(?:\s*\.\.\.\s*${sanToken}){2,}|(?:\d+\.+\s*|\.\.\.\s*)?${sanToken}(?:${lineGap}${sanToken}){3,})`);
function dropReadOutLines(text) {
    // "the line 23...Qa5 24.Nxc5 Nc6+ 25.Kd1 wins material" still reads well as "the line wins material",
    // but a trailing ", and it fits the line ..." only pointed at the moves, so the whole clause goes.
    const lineWords = String.raw`\b(line|plan|idea)\s+(?:of\s+)?(?:(?:runs|goes|continues)\s+)?(?:${readOutLine.source})`;
    const named = String(text || '')
        .replace(new RegExp(String.raw`(?:,\s*|\s+(?:and|with)\s+)[^,.!?]*${lineWords}[^.!?]*(?=[.!?]|$)`, 'g'), '')
        .replace(new RegExp(String.raw`\b(line|plan|idea)\s+(?:of\s+)?(?:${readOutLine.source})`, 'g'), '$1');
    const parts = segments(named);
    // A list of squares looks the same as a pawn line, so a line needs piece moves or captures in it.
    const line = part => (plain(part).match(new RegExp(readOutLine.source, 'g')) || [])
        .some(run => (run.match(/[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|x|O-O/g) || []).length >= 2);
    const kept = parts.filter(part => !line(part));
    return kept.some(hasWords) ? kept.join('').trim() : text;
}

// Squares the key point names after "on" or "of" are where things stand, not moves the comment is about.
const keyMoves = (text, { squares = true } = {}) => new Set(plain(text).match(new RegExp(
    String.raw`(?<![\w-])${squares ? '' : String.raw`(?<!\b(?:on|from|of|to|and|around)\s)`}${sanToken}(?![\w-])`, 'g')) || []);

// A piece move the point never names is the model inventing an alternative or a follow-up.
// Pawn pushes look like squares, so only "...c5" style pushes count.
const pieceMove = /(?<![\w-])(?:\.\.\.\s*[a-h][1-8](?![\w-])|(?:\.\.\.\s*)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])(?:=[QRBN])?[+#]?(?![\w-]))/g;
const moveKey = san => {
    const move = san.replace(/^[.\s]+/, '').match(/^([KQRBN])?.*?([a-h][1-8])/);
    return move ? (move[1] || 'P') + move[2] : san;
};
// A square outside any move, as in "the rook on b2" or "rook-b8".
const squareWord = /(?<![A-Za-z0-9])([a-h][1-8])(?![A-Za-z0-9])/g;
// "Opening the a1 rook's line" is never in a key point, which strips its own empty "opening a line for the rook".
const pieceLine = /\bopen(?:s|ing|ed)?\s+(?:up\s+)?(?:the\s+|a\s+)?(?:[a-h][1-8]\s+)?(?:rook|bishop|queen)['’]s\s+(?:line|diagonal)\b|\b(?:rook|bishop|queen)['’]s\s+(?:line|diagonal)\s+open\b/i;
const fileWord = /\b(open(?:s|ing|ed)?\s+(?:up\s+)?the\s+)?([a-h])-file\b/g;
// Every square the key point stands on (the ones it names, where its moves start and land, and the move just played),
// and the files its moves step off, which are the only ones it can open.
function keyPointGround(keyPoint, { fen = '', beforeFen = '' } = {}) {
    const text = plain(keyPoint);
    const squares = new Set(text.match(/\b[a-h][1-8]\b/g) || []), opened = new Set();
    const add = move => {
        if(!move) return;
        squares.add(move.from).add(move.to);
        if(move.from[0] !== move.to[0]) opened.add(move.from[0]);
    };
    add(playedMove(beforeFen, fen));
    const replay = (start, sans) => {
        if(!start) return false;
        try {
            const board = new Chess(start);
            for(const san of sans) {
                const move = board.move(san);
                if(!move) return false;
                add(move);
            }
            return true;
        } catch { return false; }
    };
    // "Rg8 was stronger than Kh8" starts from the board before the played move, and a threat is the other side's move.
    const flipped = fen && fen.replace(/ ([wb]) (\S+) \S+/, (_, side, castling) => ` ${side === 'w' ? 'b' : 'w'} ${castling} -`);
    const either = sans => replay(fen, sans) || replay(beforeFen, sans) || replay(flipped, sans);
    for(const line of text.matchAll(/\bline\s+([^,]+?)(?=,|\.(?:\s|$)|$)/g)) either(line[1].replace(/\d+\.+\s*/g, ' ').trim().split(/\s+/));
    for(const san of keyMoves(text, { squares: false })) either([san]);
    return { squares, opened };
}
const clauseBreak = /[.!?]\s+|,\s+|;\s*|\s+(?:but|so|while|before|since|because|instead of|rather than|then|until)\s+/g;
// "If they take on d4" alone is half a sentence.
const dangling = /^\s*(?:if|when|after|once|unless|although|though|because|since|while|before|until|whether)\b[^,;]*$/i;
// A clause that can stand as its own sentence once the made-up one before it goes.
// "take it with Rxb5" or "out of that attack" would point at something that is gone.
const standsAlone = rest => rest.trim().split(/\s+/).length >= 4 && !dangling.test(rest)
    && !/^\s*(?:\w+ing|it|its|that|this|these|those|which|who|where|and|or|with|to|from)\b/i.test(rest)
    && !/\b(?:it|them|(?:that|this|those)\s+(?:\w+\s+)?(?:attack|threat|pawn|knight|bishop|rook|queen|king|piece|square|line|file|diagonal)s?)\b/i.test(rest);
function dropUnnamedPoints(text, keyPoint, { playedSan = '', fen = '', beforeFen = '' } = {}) {
    const named = new Set([...keyMoves(keyPoint), ...(playedSan ? [playedSan] : [])].map(moveKey));
    const { squares, opened } = keyPointGround(keyPoint, { fen, beforeFen });
    const files = new Set([...plain(keyPoint).matchAll(fileWord)].map(match => match[2]));
    // "The rook on the b-file" is grounded by a key square on it, "opens the d-file" only by a key move leaving it.
    const grounded = ([, opening, file]) => files.has(file) || (opening ? opened.has(file) : [...squares].some(square => square[0] === file));
    const firstInvented = sentence => Math.min(
        [...sentence.matchAll(pieceMove)].find(match => !named.has(moveKey(match[0])))?.index ?? Infinity,
        [...sentence.matchAll(squareWord)].find(match => !squares.has(match[1]))?.index ?? Infinity,
        [...sentence.matchAll(fileWord)].find(match => !grounded(match))?.index ?? Infinity,
        sentence.match(pieceLine)?.index ?? Infinity);
    const trim = sentence => {
        const at = firstInvented(sentence);
        if(at === Infinity) return sentence;
        const breaks = [...sentence.matchAll(clauseBreak)];
        const cut = breaks.filter(item => item.index < at).at(-1);
        const head = cut ? sentence.slice(0, cut.index) : '';
        if(head.trim().split(/\s+/).length >= 3 && !dangling.test(head)) return `${head.replace(/[\s,;:]+$/, '')}.${sentence.match(/\s*$/)[0]}`;
        // The made-up part opens the sentence, so a full clause after it ("..., but White's likely answer is Qg4") can still be said.
        const next = breaks.find(item => item.index > at && /^(?:,\s+|;\s*|\s+(?:but|so)\s+)$/i.test(item[0]));
        const rest = next ? sentence.slice(next.index + next[0].length).replace(/^(?:(?:but|so|and)\s+)+/i, '') : '';
        return standsAlone(rest) ? sentence.match(/^\s*/)[0] + capitalize(trim(rest)) : '';
    };
    const parts = segments(String(text || '')).map(trim);
    // With nothing true left, an empty reply lets the key point be said instead.
    return parts.some(hasWords) ? parts.join('').trim() : spokenKeyPoint(keyPoint) ? '' : text;
}

// The checks cut the move the comment was about, or left only a bare move, so the point itself is said instead.
function keyPointFallback(raw, result, keyPoint) {
    const spoken = spokenKeyPoint(keyPoint);
    if(!spoken) return '';
    if(!result.trim()) return hasWords(raw) ? spoken : '';
    if(bareMove.test(markdownPlain(result).trim())) return spoken;
    const key = keyMoves(spoken, { squares: false });
    const rawLead = segments(raw).find(hasWords) || '', lead = segments(result).find(hasWords) || '';
    const mentions = sentence => [...keyMoves(sentence)].some(move => key.has(move));
    return (mentions(rawLead) && !mentions(lead)) || (mentions(raw) && !mentions(result)) ? spoken : '';
}

export function screenCoachReply(text, options = {}) {
    const { hideMoves = false, event = false, previous = [], recent = [], keyPoint = '' } = options;
    const hidden = hideMoves ? hideMoveSuggestions(text, options) : { text, withheld: false };
    const placed = dropMisplacedPieces(hidden.text, options);
    const geometry = dropFalseGeometry(placed.text, options);
    const repeated = options.urgent ? { text: geometry.text, removed: [] } : dropRepeatedSentences(geometry.text, previous);
    // A follow-up about the same position answers the new question, it doesn't say the last reply again.
    const lastReply = !event && !asksToRepeat(options.question) ? options.descriptionHistory?.at(-1) : '';
    const restated = dropRestatedSentences(repeated.text, lastReply);
    // When the point itself is that the game is lost, saying so is the comment, not an unasked verdict.
    const verdictIsPoint = event && /position is lost now|runs into checkmate now|no way out of the mating attack/.test(keyPoint);
    const verdict = verdictIsPoint ? { text: restated.text } : dropUnaskedVerdicts(restated.text, event ? '' : options.question || '');
    const labelled = dropAnnouncedLabels(verdict.text, { previous: options.descriptionHistory || previous, question: options.question });
    const focused = event ? dropReadOutLines(labelled.text) : labelled.text;
    const polished = polishCoaching(event && keyPoint ? dropUnnamedPoints(focused, keyPoint, options) : focused, options);
    const varied = event ? limitVoiceRepetition(polished.text, recent) : polished;
    const removed = [...placed.removed, ...geometry.removed];
    let result = varied.text;
    if(hidden.withheld || removed.length) result = capitalize(result.replace(/^(?:Now|So),?\s+(?=(?:the|your|their|it|this|that|you)\b)/i, ''));
    result = dropOrphanedReference(text, result);
    const fallback = event && !hideMoves && keyPoint ? keyPointFallback(text, result, keyPoint) : '';
    if(fallback) result = fallback;
    else if(event && !hideMoves && removed.length && options.fen?.split(' ')[1] === options.playerColor) result = restoreReason(result, options.fen);
    const pattern = event && coachStyle(options.style).cleanup ? options.patternComment : '';
    // This sentence comes from cross-game board evidence, not the model remembering a prompt.
    if(pattern && result.trim() && !result.includes(pattern)) result = `${pattern} ${result}`;
    const assessments = [
        ...segments(result).filter(sentence => /\b[a-h][1-8]\b|\b(?:king|queen|rook|bishop|knight|pawn|pin|check|castl)\w*\b/i.test(plain(sentence)))
            .map(source => ({ status: 'screened', shown: true, source: markdownPlain(plain(source)).trim() })),
        ...removed.map(source => ({ status: 'contradicted', shown: false, source: markdownPlain(plain(source)).trim(), reason: 'contradictsBoard' }))
    ];
    return { text: result, withheld: hidden.withheld, removed, assessments };
}

/** The spoken cleanups a style asks for, in order. */
export function polishCoaching(text, { style, event = false, question = '', moveGrade = '' } = {}) {
    if(!coachStyle(style).cleanup) return { text, removed: [] };
    const turns = dropTurnStatements(text, { question });
    const closing = dropClosingOffers(turns.text, { event });
    const plainer = plainImportance(closing.text);
    const advice = event ? dropVagueAdvice(plainer.text) : { text: plainer.text, removed: [] };
    const hedges = event ? dropSeverityHedges(advice.text) : { text: advice.text, removed: [] };
    let introduced = event ? hedges.text.replace(
        /^(\s*(?:(?:That|This|Your)\s+)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8])(?:=[QRBN])?[+#]?\s+(?:is|was)) the mistake\b/i,
        '$1 a mistake') : plainer.text;
    if(event && (moveGradeKind(moveGrade) === 'good' || /neutral/i.test(moveGrade))) {
        const lead = introduced.match(/^((?:(?:That|Your)\s+)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8])[+#]?)\s+(?:is|was)\s+(?:fine|good|solid|okay|ok)(?:\s+move)?(?:,\s*(?:(?:but|and)\s+)?|\s+(?:but|and|because)\s+)/i);
        if(lead) {
            const tail = introduced.slice(lead[0].length);
            introduced = /^it\s+/i.test(tail) ? `${lead[1]} ${tail.replace(/^it\s+/i, '')}` : capitalize(tail);
        } else introduced = introduced.replace(/^(?:(?:That|Your)\s+)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8])[+#]?\s+(?:is|was)\s+(?:fine|good|solid|okay|ok)(?:\s+move)?[.!]\s*/i, '');
    }
    return { text: introduced, removed: [...turns.removed, ...closing.removed, ...plainer.removed, ...advice.removed, ...hedges.removed] };
}
