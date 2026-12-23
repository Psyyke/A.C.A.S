import { Chess, SQUARES } from '../libraries/chessjs/chess.js';
import { Facts, ownerColor, pieceMentions, negatedConcept } from './concepts.js';
import { variationFrames, moveArrows } from './teacher.js';
import { findPlayedMove } from './fen-utils.js';
import { literalChessText, definitionSpans } from './glossary.js';

const types = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
const other = color => color === 'w' ? 'b' : 'w';
const identity = piece => `${piece.color}${piece.type}@${piece.square}`;
const capture = /\b(?:captur\w*|tak\w*|remov\w*|eliminat\w*)\s+(?:(?:the|an?|your|their|opponent's|undefended|unprotected|hanging|loose)\s+)*$/i;
const fillers = 'is|are|was|were|remains?|looks?|seems?|still|now|also|completely|entirely|currently|totally|quite|rather|very|left|became|becomes?|simply|just|sits?|sitting|stands?|standing|already|clearly|actually|basically|effectively|both|attacked and|under attack and|(?:passed|isolated|doubled|backward|weak|undefended|unprotected|hanging|pinned|advanced|loose|exposed),? (?:but|and|yet)';
const predicate = new RegExp(`^(?:\\s|,)*(?:(?:${fillers})\\s+)*$`, 'i');
const pronounPredicate = new RegExp(`\\b(it|they|them|both(?: of them)?|neither(?: of them)?)(?:'s|'re)?\\s+(?:(?:${fillers})\\s+)*$`, 'i');
// "which just captured there and sits undefended": a short relative clause that ends in a state verb.
const relativeState = new RegExp(`^(?:[\\w'-]+\\s+){0,6}?(?:and\\s+)?(?:is|are|was|were|sits?|sitting|stands?|standing|remains?|looks?|left)\\s+(?:(?:${fillers})\\s+)*$`, 'i');
const directedActions = '(?:in check from|under attack from|box(?:ed|es|ing)?\\s+in|attack\\w*|target\\w*|captur\\w*|tak(?:e|es|ing)|grab\\w*|snap\\w*(?: up| off)?|wins?|kick\\w*|pok(?:e|es|ed|ing)(?:\\s+at)?|chas(?:e|es|ed|ing)|challeng\\w*|confront\\w*|driv\\w*(?: away| off| back)?|drove(?: away| off| back)?|forc\\w*(?: away| off| back)?|push\\w*(?: away| off| back)?|repel\\w*|dislodg\\w*|trade\\w*(?: for| with)?|exchang\\w*(?: for| with)?|sacrific\\w*|eliminat\\w*|remov\\w*|clear\\w*|get rid of|deal with|pin(?:s|ning|ned)?|skewer\\w*|fork\\w*|threat\\w*|hit(?:s|ting)?|trap\\w*|harass\\w*|pressur\\w*|press(?:es|ing)?\\s+on|go(?:es)? after|check(?:s|ing)?)';
const directedAction = new RegExp(`\\b${directedActions}\\b`, 'i');
const relationAction = /\b(?:attack\w*|control\w*|defend\w*|protect\w*|support\w*|guard\w*|cover\w*|eye\w*|hit\w*|target\w*|pressur\w*|challeng\w*|confront\w*)\b/gi;
const targetAction = new RegExp(`\\b(?:${directedActions}|defend\\w*|protect\\w*|support\\w*|guard\\w*|cover\\w*|eye\\w*|back\\w*(?:\\s+up)?|lean\\w*\\s+on|aim\\w*\\s+at|point\\w*\\s+at|look\\w*\\s+at|watch\\w*|bear\\w*\\s+down\\s+on|fir(?:e|es|ing)\\s+at|pok(?:e|es|ing)\\s+at|strik(?:e|es|ing)\\s+at)\\s+(?:(?:the|that|this|your|their)\\s+)?$`, 'i');
const cooperativeAction = /\b(?:defend\w*|protect\w*|support\w*|guard\w*|cover\w*|hold(?:s|ing)?|shield\w*|shelter\w*|help\w*|aid\w*|assist\w*|back\w*|bolster\w*|reinforce\w*|save\w*|rescue\w*|keep\w*\b[^.!?;]*\b(?:safe|protected|defended|guarded|covered))\b/i;
const stateVerbs = new Set(['be', 'is', 'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had', 'seem', 'seems', 'look', 'looks', 'remain', 'remains', 'stay', 'stays', 'sit', 'sits', 'stand', 'stands', 'lie', 'lies', 'appear', 'appears', 'feel', 'feels']);

// Relations between two references in a sentence. Each one is checked on the board,
// so "hanging to your bishop" can only mean the bishop that really reaches the target.
const adverbs = '(?:[\'’](?:s|re)|both|each|also|now|still|already|really|just|directly|immediately|then|easily|simply|currently|clearly|only|actually|quietly|suddenly|together|is|are|was|were|be|been|being|gets?|got|can|could|will|would|should|might|may|must|does|do|did|left|sitting|completely|totally)';
// Present-tense only: "took their pawn" is history, not something the board can still confirm.
const reachVerbs = '(?:attack(?:s|ing)?|hit(?:s|ting)?|eye(?:s|ing)?|target(?:s|ing)?|pressur(?:e|es|ing)|press(?:es|ing)?\\s+on|lean(?:s|ing)?\\s+on|pok(?:e|es|ing)?(?:\\s+at)?|threaten(?:s|ing)?|tak(?:e|es|ing)|captur(?:e|es|ing)|wins?|winning|grab(?:s|bing)?|snap(?:s|ping)?(?:\\s+up|\\s+off)?|go(?:es)?\\s+after|fir(?:e|es|ing)\\s+at|bear(?:s|ing)?\\s+down\\s+on|defend(?:s|ing)?|protect(?:s|ing)?|guard(?:s|ing)?|cover(?:s|ing)?|support(?:s|ing)?|hold(?:s|ing)?|back(?:s|ing)?\\s+up|control(?:s|ling)?|watch(?:es|ing)?|fork(?:s|ing)?|land(?:s|ing)?\\s+on|jump(?:s|ing)?\\s+(?:to|on)|hop(?:s|ping)?\\s+(?:to|on)|reach(?:es|ing)?)';
const lineVerbs = '(?:pin(?:s|ning|ned)?|skewer\\w*|x-?ray\\w*|lined\\s+up\\s+(?:against|with|on)|line\\w*\\s+up\\s+(?:against|with|on)|stare\\w*\\s+(?:at|down)|point\\w*\\s+at|aim\\w*\\s+at)';
const activeLink = new RegExp(`^\\s*,?\\s*(?:${adverbs}\\s+)*(?:(${lineVerbs})|${reachVerbs})\\s+(?:(?:on|at|to|against|toward|towards|into)\\s+)?$`, 'i');
const passiveLink = new RegExp(`^\\s*,?\\s*(?:${adverbs}\\s+)*(?:(?:(pinned|skewered|x-?rayed)|attacked|hit|targeted|threatened|taken|captured|won|grabbed|eyed|pressured|forked|(?:(?:well|nicely|only|solely|over)[- ])?(?:defended|protected|guarded|covered|supported)|watched|controlled)\\s+(?:(?:twice|again|already)\\s*)?,?\\s*by|(?:hanging|loose|en prise|vulnerable|exposed)\\s+to|under\\s+(?:fire|attack|pressure)\\s+from|in\\s+check\\s+from|(?:attackable|capturable|takeable)\\s+by)\\s+$`, 'i');
const takeObject = /\b(?:tak(?:e|es|ing)|captur\w*|win|grab\w*|hit|attack\w*|go after)\s+(?:on\s+)?(?:(?:the|that|this|white's|black's|their|your)\s+)?$/i;
const locatedLink = /^\s*,?\s*(?:(?:that|which)\s+(?:[\w'-]+\s+){1,4}?)?(?:is|sits?|stands?|lives?|remains?)\s+(?:(?:still|now|currently|already)\s+)*(?:on|at)\s+$/i;
const unaryHanging = new RegExp(`^\\s*,?\\s*(?:${adverbs}\\s+)*(?:hanging|loose|undefended|unprotected|en prise)\\b`, 'i');
const fileTrail = /^\s+(?:(?:that(?:'s| is)|which is)\s+)?(?:(?:sitting|standing|now|still)\s+)*(?:on|along|down|up)\s+the\s+(?:(?:open|half-open|semi-open|long|whole)\s+)?([a-h])-file\b/i;
const coordinator = /^\s*(?:,\s*(?:(?:and|or|plus)\s+)?|(?:and|or|plus|as well as|along with|together with)\s+)$/i;
const hostileLink = /\b(?:attack|hit|target|pressur|press(?:es|ing)?\s+on|lean(?:s|ing)?\s+on|pok|threat|tak|captur|win|grab|snap|go(?:es)?\s+after|fir|bear|fork|pin|skewer|hanging|loose|en prise|vulnerable|exposed|under|check|kick|chas|challeng)/i;
const friendlyLink = /\b(?:defend|protect|guard|support|back|hold)/i;
const polarity = gap => hostileLink.test(gap) ? 'hostile' : friendlyLink.test(gap) ? 'friendly' : null;
// Guesses a stated board relation may overrule, unlike an explicit square or a verified capture.
const weakEvidence = new Set(['compatible antecedent', 'more recent explicit subject', 'discussed move actor', 'compatible cited fact', 'unique player piece']);

// Direct attack and defence links must hold on the board as it stands. Sight verbs ("aims at", "eyes",
// "x-rays") may look through pieces, so they only need the piece to move along a line to the target at all.
// Captures, and anything modal, negated, past, conditional or about what a move does stay unjudged.
const directLink = /\b(?:attack|hit|threaten|defend|protect|guard|support|cover|back|hanging|loose|en prise|under\s+(?:fire|attack))/i;
const sightLink = /\b(?:eye|watch|target|pressur|aim|point|star|x-?ray|line\w*\s+up|bear|fir(?:e|es|ing)\s+at)/i;
const unjudged = /\b(?:would|could|will|might|may|should|must|can|cannot|not|never|was|were|been|had|control|reach|land|jump|hop|win|grab|snap|tak|captur|fork|pin|skewer)|n't/i;
const conditional = /\b(?:if|once|after|when|whenever|unless|until|before|imagine|suppose|instead|otherwise|then|later|next|soon|eventually|keeps?|leaves?|makes?|gives?|lets?|puts?|meets?|means?)\b|\b[KQRBN]?[a-h]?[1-8]?x[a-h][1-8]|\b[KQRBN][a-h]?[1-8]?[a-h][1-8]\b|\.\.\.|^\s*(?:it|this|that)\b(?!\s+(?:pawn|knight|bishop|rook|queen|king)s?\b)/i;
// 'direct', 'sight' or null when the claim is too loose or hypothetical to judge.
function checkMode({ same, line, gap, at, agents, targets }, text, sentenceStart) {
    const mode = same || unjudged.test(gap) ? null : sightLink.test(gap) ? 'sight' : !line && directLink.test(gap) ? 'direct' : null;
    if(!mode) return null;
    const start = sentenceStart(at);
    const sentence = text.slice(start, start + text.slice(start).search(/[.!?](?:\s|$)|$/));
    if(conditional.test(sentence)) return null;
    return agents.length && targets.length && [...agents, ...targets].every(node => !node.pronoun && node.options?.length)
        && agents.every(node => node.options.every(piece => piece.type))
        && targets.every(node => node.options.every(piece => piece.type && piece.color)) ? mode : null;
}

// Could this piece ever hit that square along its own moves, with everything in between ignored?
function inSight({ type, color, square }, target) {
    const dx = target.charCodeAt(0) - square.charCodeAt(0), dy = Number(target[1]) - Number(square[1]);
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if(!ax && !ay) return false;
    return { b: ax === ay, r: !ax || !ay, q: ax === ay || !ax || !ay, n: ax * ay === 2, k: ax <= 1 && ay <= 1,
        p: ax === 1 && dy === (color === 'w' ? 1 : -1) }[type] ?? false;
}

function activePredicate(clause, subjectEnd) {
    const tail = clause.slice(subjectEnd).replace(/\s+(?:the|that|this|your|their)\s*$/i, '');
    const modalVerb = [...tail.matchAll(/\b(?:can|could|will|would|may|might|should|must|do|does|did)\s+(?:(?:not|also|directly|immediately|still|then)\s+)*([a-z][\w'-]*)\b/gi)].at(-1)?.[1].toLowerCase();
    if(modalVerb) return !stateVerbs.has(modalVerb);
    const leadingVerb = tail.match(/^\s*(?:also|directly|immediately|still|then)?\s*([a-z][\w'-]*)\b/i)?.[1].toLowerCase();
    if(leadingVerb && !stateVerbs.has(leadingVerb)) return true;
    return /\b(?:is|are|was|were|be|been|being)\s+[a-z][\w'-]*ing\b/i.test(tail);
}
export { negatedConcept } from './concepts.js';

export class TeachingContext {
    constructor(text, fen, { rootColor, beforeFen, previousFen, history = [], evidenceLines = [], citations = [], antecedent = '', question = '' } = {}) {
        beforeFen = beforeFen || previousFen;
        this.text = literalChessText(text).replace(/[\u2018\u2019]/g, "'");
        this.fen = new Chess(fen).fen();
        this.root = rootColor || new Chess(fen).turn();
        this.definitions = definitionSpans(this.text, question);
        this.citations = citations;
        this.cache = new Map();
        this.locations = new Map();
        this.results = [];
        const liveText = this.definitions.reduce((text, span) => text.slice(0, span.index)
            + text.slice(span.index, span.end).replace(/[^\r\n]/g, ' ') + text.slice(span.end), this.text);
        this.frames = variationFrames(liveText, this.fen, { rootColor, beforeFen, history, evidence: evidenceLines,
            lines: citations.map(({ fact }) => fact.line || []) });
        const played = beforeFen && findPlayedMove(beforeFen, this.fen);
        this.recent = played ? { ...played, beforeFen, fen: this.fen, index: -1, end: -1,
            branch: this.frames[0]?.branch || 1, capturedSquare: played.captured
                ? played.flags.includes('e') ? played.to[0] + played.from[1] : played.to : null } : null;
        this.entities(beforeFen || this.fen);
        for(const { fact } of citations) for(const frame of fact.line || []) this.advance(frame);
        for(const frame of [...(this.recent ? [this.recent] : []), ...this.frames]) this.advance(frame);
        // Previous chat contributes referents, never a second replay of its variations.
        for(const mention of pieceMentions(literalChessText(antecedent))) {
            if(!mention.square) continue;
            const result = this.resolve({ ...mention, index: -1, end: -1 });
            if(result.status === 'resolved') this.results.push(result);
        }
        if(question) {
            const query = new TeachingContext(question, this.fen, { rootColor: this.root });
            for(const result of query.results.filter(result => result.status === 'resolved')) {
                const entities = result.entities.filter(piece => this.facts(this.fen).board.get(piece.square)?.type === piece.type
                    && this.facts(this.fen).board.get(piece.square)?.color === piece.color)
                    .map(piece => ({ ...piece, id: this.entities(this.fen).get(piece.square), fen: this.fen }));
                if(entities.length) this.results.push({ ...result, index: -1, end: -1, fen: this.fen, entities });
            }
            for(const match of question.matchAll(/\b[a-h][1-8]\b/g)) {
                if(query.results.some(result => result.index <= match.index && result.end >= match.index + 2)) continue;
                const square = match[0], piece = this.facts(this.fen).board.get(square);
                if(!piece) continue;
                this.results.push({ index: -1, end: -1, status: 'resolved', name: Object.keys(types).find(name => types[name] === piece.type),
                    fen: this.fen, entities: [{ ...piece, square, id: this.entities(this.fen).get(square), fen: this.fen }] });
            }
        }
        for(const mention of pieceMentions(this.text)) this.results.push(this.resolve(mention));
        this.relate();
    }

    // Narrows ambiguous references through what the sentence says they do to each other.
    // Only a single verified piece is accepted, so an unsupported claim keeps its mention unresolved.
    relate() {
        const text = this.text;
        const nodes = this.results.filter(result => result.index >= 0 && result.status !== 'not board-specific').map(result => ({
            index: result.index, end: result.end, result, fen: result.fen,
            options: result.options || (result.status === 'resolved' ? result.entities : null)
        }));
        const covered = index => nodes.some(node => node.index <= index && node.end > index);
        for(const match of text.matchAll(/\b[a-h][1-8]\b/g)) if(!covered(match.index)) {
            const fen = this.frameAt(match.index)?.fen || this.fen;
            nodes.push({ index: match.index, end: match.index + 2, fen, square: true,
                options: [{ square: match[0], ...this.facts(fen).board.get(match[0]) }] });
        }
        for(const match of text.matchAll(/\b(?:it|she|that piece|this piece|that one|this one)\b/gi)) if(!covered(match.index))
            nodes.push({ index: match.index, end: match.index + match[0].length, pronoun: true });
        nodes.sort((a, b) => a.index - b.index);
        for(const node of nodes) {
            const file = !node.pronoun && !node.square && text.slice(node.end).match(fileTrail);
            if(!file) continue;
            node.end += file[0].length;
            if(node.options?.length > 1) {
                const kept = node.options.filter(piece => piece.square[0] === file[1].toLowerCase());
                if(kept.length) node.options = kept;
            }
        }
        const sentenceStart = index => Math.max(0, ...[...text.slice(0, index).matchAll(/[.!?]\s+/g)].map(match => match.index + match[0].length));
        // A pronoun object refers past its own clause's subject, a pronoun subject to the nearest reference.
        // A "by" or "with" agent is rarely what a later "it" means.
        const referent = (node, before) => {
            if(!node.pronoun) return node;
            const limit = sentenceStart(sentenceStart(before) - 1);
            if(!node.ref) {
                const found = nodes.findLast(other => other !== node && other.end <= before && other.index >= limit
                    && !other.agentOnly && (other.pronoun || other.options));
                node.ref = found?.pronoun ? found.ref : found;
            }
            return node.ref || null;
        };
        const groups = [];
        const linked = gap => activeLink.test(gap) || passiveLink.test(gap) || locatedLink.test(gap);
        for(const node of nodes) {
            const last = groups.at(-1), gap = last && text.slice(last.at(-1).end, node.index);
            // "is on e1, and your bishop attacks it": a comma + clause conjunction starts a new clause, whereas "by A, B and C" is one list.
            const object = last && groups.length > 1 && linked(text.slice(groups.at(-2).at(-1).end, last[0].index));
            const newClause = object && gap.includes(',') && (/\band\b/i.test(gap) || /^\s+(?:is|are|was|were|has|have|can|could|will|would|attacks?|hits?|guards?|defends?|pins?|eyes?)\b/i.test(text.slice(node.end)));
            if(last && !node.pronoun && !last.at(-1).pronoun && coordinator.test(gap) && !newClause) last.push(node);
            else groups.push([node]);
        }
        const relations = [];
        groups.forEach((group, i) => {
            const head = group[0], tail = group.at(-1);
            if(!head.pronoun && !head.square && head.options?.length > 1) {
                const withMove = text.slice(tail.end).match(/^\s+with\s+([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\b/i);
                const preGap = text.slice(sentenceStart(head.index), head.index);
                const actKind = withMove && polarity(preGap.slice(-36));
                if(withMove && actKind) {
                    const moveToken = withMove[1];
                    const optColors = [...new Set(head.options.map(p => p.color).filter(Boolean))];
                    const moverSide = optColors.length === 1 ? (actKind === 'hostile' ? other(optColors[0]) : optColors[0]) : null;
                    const trySides = moverSide ? [moverSide] : [new Chess(head.fen).turn(), other(new Chess(head.fen).turn())];
                    for(const side of trySides) {
                        const parts = head.fen.split(' ');
                        const trialFen = parts[1] === side ? head.fen : [parts[0], side, parts[2], '-', parts[4], parts[5]].join(' ');
                        let trial;
                        try { trial = new Chess(trialFen); } catch { continue; }
                        if(parts[1] !== side && (new Chess(head.fen).in_check() || trial.in_check())) continue;
                        let mv = null;
                        try { mv = trial.move(moveToken); } catch {}
                        if(!mv) continue;
                        const afterFacts = this.facts(trial.fen());
                        const kept = head.options.filter(piece =>
                            (actKind === 'hostile' ? piece.color !== mv.color : piece.color === mv.color)
                            && afterFacts.attackers(piece.square, mv.color).includes(mv.to));
                        if(kept.length && kept.length < head.options.length) { head.options = kept; break; }
                    }
                }
            }
            if(!head.pronoun && head.options?.length > 1 && unaryHanging.test(text.slice(tail.end, groups[i + 1]?.[0].index))) {
                const facts = this.facts(head.fen);
                const kept = head.options.filter(piece => piece.color && !facts.attackers(piece.square, piece.color).length
                    && facts.capturers(piece.square, other(piece.color)).length);
                if(kept.length) head.options = kept;
            }
            const next = groups[i + 1];
            if(!next) return;
            const gap = text.slice(tail.end, next[0].index);
            const active = gap.match(activeLink), passive = !active && gap.match(passiveLink);
            const subject = group.map(node => referent(node, node.index)).filter(Boolean);
            const object = next.map(node => referent(node, head.index)).filter(Boolean);
            const kind = polarity(gap);
            const byAgent = passive || /^\s*with\s+$/i.test(gap) || /^\s*by\s+$/i.test(gap);
            if(byAgent) next.forEach(node => { node.agentOnly = true; if(node.result) node.result.agentOnly = true; });
            const claim = { at: tail.end, gap, only: Boolean(passive) && /\bonly\b/i.test(gap), size: next.length };
            if(active) relations.push({ ...claim, agents: subject, targets: object, line: Boolean(active[1]), kind });
            else if(passive) relations.push({ ...claim, agents: object, targets: subject, line: Boolean(passive[1]), kind });
            else if(/^\s*with\s+$/i.test(gap) && takeObject.test(text.slice(sentenceStart(head.index), head.index)))
                relations.push({ agents: object, targets: subject, kind: 'hostile' });
            else if(locatedLink.test(gap) && next.length === 1 && next[0].square)
                relations.push({ agents: subject, targets: object, same: true });
            // Cataphoric identity: "That pawn is their c5 pawn."
            else if(/^\s+(?:is|was)\s+$/i.test(gap) && group.length === 1 && next.length === 1
                && /^(?:that|this)$/i.test(head.result?.determiner || '') && !next[0].pronoun && next[0].options?.length === 1
                && head.options?.length > 1 && head.options.some(a => a.square === next[0].options[0].square))
                relations.push({ agents: subject, targets: object, same: true });
            // "pinned to your queen by Black's bishop": the late agent belongs to the earlier subject.
            else if(/^\s*by\s+$/i.test(gap) && i > 0 && activeLink.exec(text.slice(groups[i - 1].at(-1).end, head.index))?.[1])
                relations.push({ agents: object, targets: groups[i - 1].map(node => referent(node, node.index)).filter(Boolean),
                    line: true, kind: 'hostile' });
        });
        const reaches = (agent, target, fen, line, kind) => {
            if(!agent.type || agent.square === target.square) return false;
            if(target.color && (kind === 'hostile' && target.color === agent.color || kind === 'friendly' && target.color !== agent.color)) return false;
            const facts = this.facts(fen);
            if(line) return facts.lines().some(item => [item.slider, item.front, item.back].includes(agent.square)
                && [item.slider, item.front, item.back].includes(target.square))
                || facts.attackers(target.square, agent.color).includes(agent.square);
            return facts.attackers(target.square, agent.color).includes(agent.square);
        };
        // "only guarded by your queen" also says nothing else guards it.
        const holdsFor = ({ line, same, kind, only, size }, fen) => (a, t) => same ? a.square === t.square
            : reaches(a, t, fen, line, line ? null : kind) && (!only || this.facts(fen).attackers(t.square, a.color).length === size);
        for(let round = 0; round < 2; round++) for(const relation of relations) {
            const { agents, targets } = relation;
            if(!agents.length || !targets.length) continue;
            const holds = holdsFor(relation, agents[0].fen);
            for(const agent of agents) for(const target of targets) {
                if(!agent.options || !target.options) continue;
                const keptAgents = agent.options.filter(a => target.options.some(t => holds(a, t)));
                const keptTargets = target.options.filter(t => agent.options.some(a => holds(a, t)));
                if(keptAgents.length) agent.options = keptAgents;
                if(keptTargets.length) target.options = keptTargets;
            }
        }
        // A plain present-tense claim between named pieces that no reading of the board supports.
        const judged = relations.map(relation => ({ ...relation, mode: checkMode(relation, text, sentenceStart) })).filter(relation => relation.mode);
        const judgedNodes = new Set(judged.flatMap(relation => [...relation.agents, ...relation.targets]));
        const sees = ({ kind }) => (a, t) => (!kind || (kind === 'hostile') === (a.color !== t.color)) && inSight(a, t.square);
        this.claims = judged.map(relation => {
            const holds = relation.mode === 'sight' ? sees(relation) : holdsFor(relation, relation.agents[0].fen);
            const claim = { index: relation.agents.concat(relation.targets).reduce((min, node) => Math.min(min, node.index), relation.at),
                end: relation.at + relation.gap.length,
                holds: relation.agents.every(agent => relation.targets.every(target =>
                    agent.options.some(a => target.options.some(t => holds(a, t))))) };
            // "is eyeing your knight" when it only gets there after Bd3: say where it gets there from.
            const [agent] = relation.agents, [target] = relation.targets;
            if(relation.mode === 'sight' && !claim.holds && relation.agents.length === 1 && relation.targets.length === 1
                && agent.options.length === 1 && target.options.length === 1) {
                const [a] = agent.options, [t] = target.options;
                const squares = this.routes({ ...a, fen: agent.fen }, t);
                if(squares.length && squares.length <= 2) claim.repair = { start: relation.at, end: claim.end, targetEnd: target.end, squares,
                    verb: relation.kind === 'friendly' || a.color === t.color ? 'can cover' : 'can hit' };
            }
            return claim;
        });
        for(const node of nodes) {
            const result = node.result;
            if(!result?.options) continue;
            delete result.options;
            const guess = result.status === 'resolved' && result.entities[0];
            if(guess && node.options.some(piece => piece.square === guess.square)) continue;
            if(node.options.length === 1) Object.assign(result, { status: 'resolved', entities: node.options,
                evidence: 'board-verified relation', anchored: !guess && judgedNodes.has(node), color: result.color && !guess ? result.color : node.options[0].color });
            // A guess the sentence contradicts is worse than no highlight.
            else if(guess) Object.assign(result, { status: 'ambiguous', entities: [], evidence: 'relation contradicts guess' });
        }
    }

    // Squares this piece can legally move to and attack the target from, as if it were its turn.
    routes(piece, target) {
        const parts = piece.fen.split(' ');
        parts[1] = piece.color;
        parts[3] = '-';
        let board;
        try { board = new Chess(parts.join(' ')); } catch { return []; }
        return board.moves({ square: piece.square, verbose: true }).filter(move => {
            board.move({ from: move.from, to: move.to, promotion: move.promotion });
            const reaches = this.facts(board.fen()).attackers(target.square, piece.color).includes(move.to);
            board.undo();
            return reaches;
        }).map(move => move.to);
    }

    facts(fen) {
        if(!this.cache.has(fen)) this.cache.set(fen, new Facts(fen));
        return this.cache.get(fen);
    }

    entities(fen) {
        if(!this.locations.has(fen)) {
            const same = [...this.locations].find(([position]) => position.split(' ')[0] === fen.split(' ')[0]);
            this.locations.set(fen, same ? new Map(same[1])
                : new Map(this.facts(fen).pieces.map(piece => [piece.square, identity(piece)])));
        }
        return this.locations.get(fen);
    }

    advance(frame) {
        const before = this.entities(frame.beforeFen);
        const after = new Map(before);
        const id = before.get(frame.from);
        after.delete(frame.from);
        if(frame.capturedSquare) after.delete(frame.capturedSquare);
        after.set(frame.to, id);
        if(/^O-O/.test(frame.san)) {
            const rank = frame.from[1], from = (frame.to[0] === 'g' ? 'h' : 'a') + rank;
            after.set((frame.to[0] === 'g' ? 'f' : 'd') + rank, before.get(from));
            after.delete(from);
        }
        const occupied = new Set(this.facts(frame.fen).pieces.map(piece => piece.square));
        for(const square of after.keys()) if(!occupied.has(square)) after.delete(square);
        this.locations.set(frame.fen, after);
    }

    frameAt(index) {
        const paragraph = this.text.lastIndexOf('\n\n', index);
        const prior = this.frames.findLast(frame => frame.end <= index && frame.index >= paragraph);
        // A hypothetical out-of-turn threat from an earlier sentence does not replace the live board in later sentences.
        if(prior?.kind === 'hypothetical' && /[.!?]\s+/.test(this.text.slice(prior.end, index))) {
            return this.recent;
        }
        return prior || this.recent;
    }

    prior(index, branch) {
        return this.results.filter(result => result.end <= index && result.status === 'resolved'
            && (result.index < 0 || result.branch === branch));
    }

    resolve(spec) {
        if(this.definitions.some(span => spec.index >= span.index && spec.index < span.end))
            return { ...spec, status: 'not board-specific', entities: [], evidence: 'generic definition', fen: this.fen, branch: 1 };
        const frame = this.frameAt(spec.index);
        const fen = frame?.fen || this.fen;
        const branch = frame?.branch || 1;
        const clause = this.text.slice(0, spec.index).split(/[.!?;,]|\b(?:while|whereas|but|however|instead)\b/i).at(-1);
        const clauseStart = spec.index - clause.length;
        const namedSubject = clause.match(/^\s*(?:and\s+|so\s+|then\s+)?(?:the\s+)?(white|black|opponent|enemy|player|your|you)\b/i)?.[1];
        // "The bishop on g4 pins..." names its side through the piece itself.
        const subjectPiece = this.results.find(result => result.index >= clauseStart && result.index < spec.index
            && result.status === 'resolved' && result.entities.length
            && /^\s*(?:(?:and|so|then|now|here|also)\s+)?(?:(?:the\s+)?(?:white|black|opponent|enemy|player|your|you)(?:'s)?\s*)?$/i.test(clause.slice(0, result.index - clauseStart)));
        const subjectColor = ownerColor(namedSubject, this.root)
            || (subjectPiece && new Set(subjectPiece.entities.map(entity => entity.color)).size === 1 ? subjectPiece.entities[0].color : null);
        const roleContext = `${clause} ${this.text.slice(spec.end).split(/[.!?;,]|\b(?:while|whereas|but|however|instead)\b/i)[0]}`;
        // "Your knight is pinned to the queen" keeps one side. "pinned by the bishop" names the other one.
        const agent = /\b(?:by|from)\s+(?:the\s+|an?\s+)?$/i.test(clause) && directedAction.test(clause);
        const passive = /\b(?:is|are|was|were|been|being|gets?|got|stays?|remains?)\s+(?:(?:still|now|already|badly|absolutely|completely|also|just)\s+)*(?:pinned|skewered|forked|attacked|threatened|targeted|trapped|hit|pressured|captured|checked|challenged|confronted|chased|driven(?:\s+(?:away|off|back))?|repelled|dislodged)\b/i.test(clause);
        // "Take it with the knight" names the tool, so the subject's side holds.
        const instrument = /\bwith\s+(?:the\s+|an?\s+)?$/i.test(clause) && !/\bdeal\s+with\s+(?:the\s+|an?\s+)?$/i.test(clause);
        const actionBySubject = subjectPiece && activePredicate(clause, subjectPiece.end - clauseStart);
        const opposingSubject = agent || !passive && !instrument
            && (directedAction.test(roleContext) || actionBySubject && !cooperativeAction.test(roleContext));
        const preceding = this.results.findLast(result => result.index >= 0 && result.end <= spec.index && result.branch === branch);
        const coordGap = preceding && this.text.slice(preceding.end, spec.index);
        const coordinated = preceding && !/^(?:that|this)$/i.test(spec.determiner || '')
            && /^\s*(?:,\s*(?:(?:and|or|plus)\s+)?|(?:and|or|plus|as well as|along with|together with)\s+)$/i.test(coordGap)
            // ", and that pawn is only guarded by..." or ", and the queen on f2 is on it": a new clause, not a coordinated list.
            && !(coordGap.includes(',')
                && /^\s+(?:is|are|was|were|has|have|had|sits?|stands?|stays?|remains?|can|could|will|would|should|might|may|also|still|already|now|just|only)\b/i.test(this.text.slice(spec.end)));
        const explicitColor = ownerColor(spec.owner, this.root)
            || (/^(?:their|his|her)$/i.test(spec.determiner || '') ? other(this.root) : null)
            || (coordinated ? preceding.side : null);
        const color = explicitColor
            || (!spec.square && subjectColor ? opposingSubject ? other(subjectColor) : subjectColor : null);
        const kinds = spec.group ? { minor: ['n', 'b'], major: ['r', 'q'], active: ['n', 'b', 'r', 'q'] }[spec.group.toLowerCase()]
            : spec.pair ? ['b'] : spec.name === 'piece' ? ['p', 'n', 'b', 'r', 'q'] : [types[spec.name]];
        const plural = Boolean(spec.plural || spec.group || spec.pair || /^(?:both|two|all)$/i.test(spec.determiner || ''));
        const captured = frame?.captured && kinds.includes(frame.captured)
            && capture.test(this.text.slice(0, spec.index)) && (!spec.square || spec.square === frame.capturedSquare);
        let sourceFen = captured ? frame.beforeFen : fen;
        if(frame && !captured && /\botherwise\b/i.test(this.text.slice(0, spec.index).split(/[.!?]\s+/).at(-1)))
            sourceFen = this.fen;
        if(spec.square && frame && !captured) {
            const present = this.facts(sourceFen).board.get(spec.square);
            const live = this.facts(this.fen).board.get(spec.square);
            const sentence = this.text.slice(0, spec.index).split(/[.!?]\s+/).at(-1);
            const future = /\b(?:after|then|once|following|will|would|could|if|soon|later)\b/i.test(sentence);
            const origin = /\b(?:bring\w*|retreat\w*|rerout\w*|pull\w*)\b[^.!?]*$/i.test(sentence);
            if((!present || !kinds.includes(present.type) || color && present.color !== color)
                && live && kinds.includes(live.type) && (!color || live.color === color) && (!future || origin))
                sourceFen = this.fen;
        }
        // "under the queen's eye": resolve the watcher by FEN attack legality against the watched subject,
        // falling back to the live board if a hypothetical capture removed it on the active branch.
        if(!spec.square && !plural && /^'s\s+eye\b/i.test(this.text.slice(spec.end))
            && /\bunder\s+(?:the\s+|your\s+|their\s+|an?\s+)?$/i.test(clause)) {
            const sentStartIdx = Math.max(0, ...[...this.text.slice(0, spec.index).matchAll(/[.!?]\s+/g)].map(m => m.index + m[0].length));
            const sentPrior = this.prior(spec.index, branch).filter(r => r.index >= sentStartIdx && !r.agentOnly && r.entities.length === 1);
            const victims = [
                ...(subjectPiece?.entities.length === 1 ? [subjectPiece.entities[0]] : []),
                ...(sentPrior.length ? [sentPrior[0].entities[0]] : []),
                ...(sentPrior.length > 1 ? [sentPrior.at(-1).entities[0]] : [])
            ];
            for(const victim of victims) {
                for(const tryFen of sourceFen === this.fen ? [sourceFen] : [sourceFen, this.fen]) {
                    const tryFacts = this.facts(tryFen);
                    const vPiece = tryFacts.board.get(victim.square);
                    if(!vPiece || vPiece.color !== victim.color) continue;
                    const wantColor = explicitColor || other(vPiece.color);
                    const attackers = tryFacts.find(kinds, wantColor)
                        .filter(p => tryFacts.attackers(victim.square, p.color).includes(p.square));
                    if(attackers.length === 1) {
                        const locs = this.entities(tryFen);
                        const entity = { ...attackers[0], id: locs.get(attackers[0].square), fen: tryFen };
                        return { ...spec, color: entity.color, side: explicitColor || entity.color,
                            status: 'resolved', entities: [entity], evidence: 'board-verified relation', fen: tryFen, branch };
                    }
                }
            }
        }
        const facts = this.facts(sourceFen);
        const locations = this.entities(sourceFen);
        let candidates = facts.find(kinds, color).map(piece => ({ ...piece, id: locations.get(piece.square), fen: sourceFen }));
        // For demonstrative "that/this <piece>" with no explicit owner, inferred subjectColor must not shadow
        // an unambiguous prior matching-type antecedent (e.g. "their rook on b8 is tied to that pawn" -> White's b7).
        if(/^(?:that|this)$/i.test(spec.determiner || '') && !explicitColor && !spec.square && !spec.other && color) {
            const allSameKind = facts.find(kinds, null).map(piece => ({ ...piece, id: locations.get(piece.square), fen: sourceFen }));
            const anyPrev = this.prior(spec.index, branch).findLast(item => item.entities.some(entity => kinds.includes(entity.type)));
            const anyAntecedent = anyPrev ? allSameKind.filter(piece => anyPrev.entities.some(entity => entity.id === piece.id)) : [];
            if(anyAntecedent.length === 1 && !candidates.some(p => p.id === anyAntecedent[0].id)) {
                candidates = allSameKind;
            }
        }
        let relational = false;
        if(spec.file) candidates = candidates.filter(piece => piece.square[0] === spec.file);
        const actor = !spec.square && !passive && subjectPiece?.entities.length === 1 && subjectPiece.entities[0];
        if(actor && facts.board.get(actor.square)?.color === actor.color) {
            const verb = clause.slice(subjectPiece.end - clauseStart);
            const lined = /\b(?:pin(?:s|ning|ned)?|skewer\w*)\b/i.test(verb)
                ? candidates.filter(piece => facts.lines().some(line => line.slider === actor.square && (line.front === piece.square || line.back === piece.square)))
                : /\b(?:attack\w*|target\w*|hit(?:s|ting)?|threat\w*|fork\w*|pressur\w*|eye(?:s|ing)?)\b/i.test(verb)
                    ? candidates.filter(piece => piece.color !== actor.color && facts.attackers(piece.square, actor.color).includes(actor.square))
                    : /\b(?:defend\w*|protect\w*|guard\w*|support\w*|cover\w*)\b/i.test(verb)
                        ? candidates.filter(piece => piece.color === actor.color && facts.attackers(piece.square, actor.color).includes(actor.square))
                        : [];
            // The board itself says which of two knights the bishop pins or hits.
            if(lined.length) { candidates = lined; relational = true; }
        }
        if(!spec.square && candidates.length > 1) {
            // "Your knight is pinned" or "the bishop attacks the knight" points at one piece through what follows.
            const after = this.text.slice(spec.end).split(/[.!?;]/)[0];
            // Board facts like a pin can pick the piece. Claims like "undefended" would only confirm themselves.
            const state = after.match(/^\s+(?:is|are|was|were|remains?|stays?|gets?|got|looks?)\s+(?:(?:still|now|already|badly|absolutely|completely|also|just|being)\s+)*(pinned|skewered|attacked|threatened|targeted|hit)\b/i)?.[1].toLowerCase();
            const act = after.match(/^\s+(?:(?:also|now|still|directly|already|is)\s+)*(pin\w*|skewer\w*|attack\w*|hit\w*|target\w*|threat\w*|fork\w*|eye\w*|defend\w*|protect\w*|guard\w*|support\w*)\s+(?:(?:the|your|their|its|white's|black's|opponent's|an?|both)\s+)?(king|queen|rook|bishop|knight|pawn)/i);
            let narrowed = [];
            // "The knight can't take f4" means the knight that actually reaches f4.
            const reach = after.match(/^\s+(?:(?:can(?:not|'t)?|could(?:n't)?|would(?:n't)?|will|won't|wants? to|threatens? to|is threatening to|might|may)\s+)?(?:not\s+)?(?:just\s+)?(?:take|capture|grab|jump to|land on|hop to|go to)\s+(?:on\s+)?([a-h][1-8]|it)\b/i);
            const reachSquare = reach && (/^it$/i.test(reach[1])
                ? [...this.text.slice(0, spec.index).split(/[.!?]\s/).at(-1).matchAll(/\b[a-h][1-8]\b/g)][0]?.[0]
                : reach[1].toLowerCase());
            if(reachSquare) narrowed = candidates.filter(piece => facts.attackers(reachSquare, piece.color).includes(piece.square));
            else if(state === 'pinned' || state === 'skewered')
                narrowed = candidates.filter(piece => facts.lines().some(line => line.kind === { pinned: 'pin', skewered: 'skewer' }[state] && line.front === piece.square));
            else if(state === 'attacked' || state === 'threatened' || state === 'targeted' || state === 'hit')
                narrowed = candidates.filter(piece => facts.attackers(piece.square, other(piece.color)).length > 0);
            else if(/^\s+(?:protected|defended|guarded|safe)\b/i.test(after) && /\bkeep(?:s|ing)?\s+$/i.test(clause)) {
                const rawKeeper = clause.match(/\b(white|black|opponent|enemy|player|you|your|they|their)\b/i)?.[1]?.toLowerCase();
                const keeper = rawKeeper ? ownerColor(rawKeeper === 'they' ? 'their' : rawKeeper === 'you' ? 'your' : rawKeeper, this.root) : null;
                narrowed = candidates.filter(piece => (!keeper || piece.color === keeper)
                    && facts.attackers(piece.square, other(piece.color)).length > 0);
            }
            else if(act) {
                const target = types[act[2].toLowerCase()], friendly = /^(?:defend|protect|guard|support)/i.test(act[1]);
                narrowed = candidates.filter(piece => /^(?:pin|skewer)/i.test(act[1])
                    ? facts.lines().some(line => line.slider === piece.square && facts.board.get(line.front)?.type === target)
                    : facts.find([target], friendly ? piece.color : other(piece.color))
                        .some(victim => victim.square !== piece.square && facts.attackers(victim.square, piece.color).includes(piece.square)));
            }
            if(narrowed.length && narrowed.length < candidates.length) { candidates = narrowed; relational = true; }
        }
        const result = (status, entities = [], evidence = '') => ({ ...spec,
            color: color || (entities.length && entities.every(piece => piece.color === entities[0].color) ? entities[0].color : null),
            // Lists inherit a named side or a pinned-down piece, never a guessed one.
            side: color || (spec.square && entities.length ? entities[0].color : null),
            status, entities, evidence, fen: sourceFen, branch,
            ...(!plural && candidates.length > 1 && (status === 'ambiguous' || weakEvidence.has(evidence)) ? { options: candidates } : {}) });
        if(spec.shade) candidates = candidates.filter(piece => piece.type !== 'b'
            || (piece.square.charCodeAt(0) - 97 + Number(piece.square[1])) % 2 === (spec.shade.toLowerCase() === 'dark' ? 1 : 0));
        if(spec.square) {
            candidates = candidates.filter(piece => piece.square === spec.square);
            return result(candidates.length ? 'resolved' : 'contradicted', candidates, 'explicit square, type and owner');
        }
        if(captured) {
            const victim = candidates.filter(piece => piece.square === frame.capturedSquare);
            return result(victim.length ? 'resolved' : 'contradicted', victim, 'verified capture');
        }
        if(spec.name === 'piece') {
            const behind = /^\s+(?:(?:stands?|sits?|lies?|is)\s+)?behind\s+(?:it|that piece)\b/i.test(this.text.slice(spec.end));
            const pinnedTo = /\bpin(?:s|ned|ning)?\b/i.test(clause)
                && /\bto\s+(?:(?:an?|the)\s+)?(?:more\s+valuable\s+)?$/i.test(clause);
            if(behind || pinnedTo) {
                const front = this.prior(spec.index, branch).at(-1)?.entities || [];
                const backs = new Set(facts.lines().filter(line => front.some(entity => entity.id === locations.get(line.front)))
                    .map(line => line.back));
                const selected = facts.find(null, color).filter(piece => backs.has(piece.square))
                    .map(piece => ({ ...piece, id: locations.get(piece.square), fen: sourceFen }));
                return result(selected.length === 1 ? 'resolved' : selected.length ? 'ambiguous' : 'unsupported',
                    selected.length === 1 ? selected : [], 'verified piece behind the subject');
            }
        }
        const property = spec.property?.toLowerCase();
        const matching = pieces => !property || negatedConcept(this.text.slice(0, spec.index)) ? pieces
            : pieces.filter(piece => property === 'passed' ? piece.type === 'p' && facts.passed(piece)
                : property === 'isolated' ? piece.type === 'p' && facts.isolated(piece)
                    : property === 'doubled' ? piece.type === 'p' && facts.doubled(piece)
                        : property === 'backward' ? piece.type === 'p' && facts.backward(piece)
                            : property === 'undeveloped' ? ['n', 'b'].includes(piece.type) && piece.square[1] === (piece.color === 'w' ? '1' : '8')
                            : property === 'hanging' ? !facts.attackers(piece.square, piece.color).length && facts.capturers(piece.square, other(piece.color)).length > 0
                                : /^(?:undefended|unprotected|loose)$/.test(property) ? !facts.attackers(piece.square, piece.color).length
                                    : property === 'pinned' ? facts.lines().some(line => line.kind === 'pin' && line.front === piece.square)
                                        : /^(?:overloaded|overworked)$/.test(property) ? piece.type !== 'k' && facts.find(null, piece.color)
                                            .filter(t => t.square !== piece.square && facts.attackers(t.square, piece.color).includes(piece.square)
                                                && facts.attackers(t.square, other(piece.color)).length && facts.attackers(t.square, piece.color).length === 1).length >= 2
                                            : property === 'trapped' ? piece.type !== 'k' && !SQUARES.some(sq => facts.board.get(sq)?.color !== piece.color
                                                && facts.attackers(sq, piece.color).includes(piece.square) && !facts.attackers(sq, other(piece.color)).length)
                                                : true);
        const previous = this.prior(spec.index, branch).findLast(item => item.entities.some(entity => kinds.includes(entity.type)
            && (!color || color === entity.color || /^(?:that|this)$/i.test(spec.determiner || '') && !explicitColor && candidates.some(c => c.id === entity.id))));
        if(spec.other) {
            const prevColor = previous && new Set(previous.entities.map(e => e.color)).size === 1 ? previous.entities[0].color : null;
            if(!color && prevColor) candidates = candidates.filter(piece => piece.color === prevColor);
            const excluded = new Set(/remaining/i.test(spec.other)
                ? this.prior(spec.index, branch).flatMap(item => item.entities.filter(e => kinds.includes(e.type)
                    && (!prevColor || e.color === prevColor)).map(e => e.id))
                : (previous?.entities || []).map(entity => entity.id));
            candidates = candidates.filter(piece => !excluded.has(piece.id));
        }
        if(plural) {
            const prefix = this.text.slice(0, spec.index).split(/[.!?;]/).at(-1);
            const subject = prefix.match(/\b(white|black|player|opponent|you)\s+(?:(?:can|should|could|must)\s+)?(?:develop\w*|doubl\w*|connect\w*|activat\w*|improv\w*|coordinat\w*)\b/i)?.[1];
            const side = color || ownerColor(subject, this.root) || previous?.entities[0]?.color || this.root;
            const scoped = color || subject || spec.group || spec.pair || /^(?:its|his|her|their|both|two)$/i.test(spec.determiner || '')
                && !kinds.includes('k') || /\b(?:develop\w*|doubl\w*|connect\w*|activat\w*|improv\w*)\s+(?:the\s+)?$/i.test(prefix);
            const selected = matching(scoped ? candidates.filter(piece => piece.color === side) : candidates);
            return result(selected.length && (!spec.pair || selected.length === 2) ? 'resolved' : 'unsupported', selected, 'explicit piece set');
        }
        const cited = this.citations.flatMap(({ fact }) => {
            const refs = fact.references || {};
            return [...(refs.squares || []), ...(refs.regions || []).flatMap(region => region.squares || [])];
        });
        const antecedent = candidates.filter(piece => previous?.entities.some(entity => entity.id === piece.id));
        if(/^(?:that|this)$/i.test(spec.determiner || '') && !spec.other) {
            // Also check bare-square mentions like "eyes f7 ... that pawn" or "guards d5 ... that pawn".
            const sentStart = idx => Math.max(0, ...[...this.text.slice(0, idx).matchAll(/[.!?]\s+/g)].map(m => m.index + m[0].length));
            const windowStart = sentStart(Math.max(0, sentStart(spec.index) - 1));
            const bareMatches = [...this.text.slice(windowStart, spec.index).matchAll(/\b([a-h][1-8])\b/g)]
                .map(m => ({ square: m[1], index: windowStart + m.index }))
                .filter(m => candidates.some(piece => piece.square === m.square));
            const bareLast = bareMatches.at(-1);
            // If two matching squares were coordinated ("f7 and h7"), don't guess one from bare squares alone.
            const barePrev = bareMatches.length >= 2 ? bareMatches.at(-2) : null;
            const barePaired = barePrev && /^\s*(?:,\s*(?:and|or)\s+|(?:and|or)\s+)$/i.test(this.text.slice(barePrev.index + 2, bareLast.index));
            if(bareLast && !barePaired && (!antecedent.length || bareLast.index > (previous?.end ?? -1))) {
                const bareCandidate = candidates.filter(piece => piece.square === bareLast.square);
                if(bareCandidate.length === 1) return result('resolved', bareCandidate, 'compatible antecedent');
            }
        }
        if(antecedent.length === 1 && /^(?:that|this|its)$/i.test(spec.determiner || '') && !spec.other)
            return result('resolved', antecedent, 'compatible antecedent');
        if(spec.name === 'piece' && !spec.other) {
            const supported = matching(candidates);
            if(relational || property) return result(supported.length === 1 ? 'resolved' : supported.length ? 'ambiguous' : 'unsupported',
                supported.length === 1 ? supported : [], 'board-verified description');
            // An indefinite introduces a new referent. A prior unrelated move or citation is not its identity.
            const linkedMove = frame && frame.end <= spec.index
                && !/[.!?;]/.test(this.text.slice(Math.max(0, frame.end), spec.index))
                && /\b(?:develop\w*|activat\w*|improv\w*|mov\w*)\s+$/i.test(clause);
            if(/^an?$/i.test(spec.determiner || '') && !linkedMove && previous?.index !== -1)
                return result('ambiguous', [], 'unbound indefinite piece');
        }
        const moved = [...(this.recent ? [this.recent] : []), ...this.frames].findLast(move => move.end <= spec.index && move.branch === branch
            && candidates.some(piece => piece.id === this.entities(move.fen).get(move.to)));
        if(antecedent.length === 1 && !spec.other && (!moved || previous.end > moved.end))
            return result('resolved', antecedent, 'more recent explicit subject');
        const moving = moved && candidates.filter(piece => piece.id === this.entities(moved.fen).get(moved.to));
        if(moving?.length === 1) return result('resolved', moving, 'discussed move actor');
        if(antecedent.length === 1 && !spec.other) return result('resolved', antecedent, 'compatible antecedent');
        const fromFact = candidates.filter(piece => cited.includes(piece.square));
        if(fromFact.length === 1) return result('resolved', fromFact, 'compatible cited fact');
        candidates = matching(candidates);
        if(!color && candidates.length > 1) {
            const own = candidates.filter(piece => piece.color === this.root);
            if(own.length === 1) return result('resolved', own, 'unique player piece');
        }
        return result(candidates.length === 1 ? 'resolved' : candidates.length ? 'ambiguous' : 'unsupported',
            candidates.length === 1 ? candidates : [], 'board candidates');
    }

    binding(index, end) {
        const described = this.results.find(result => result.index < end && result.end > index);
        if(described) return described;
        const frame = this.frameAt(index), branch = frame?.branch || 1;
        const previous = this.results.findLast(result => result.end <= index && (result.index < 0 || result.branch === branch));
        const gap = previous && this.text.slice(Math.max(0, previous.end), index);
        const prefix = this.text.slice(0, index);
        const pronoun = prefix.match(pronounPredicate);
        const relative = gap && /^\s*,?\s*(?:which|that)\s+/i.exec(gap);
        if(!pronoun && !(previous && (predicate.test(gap) || relative && (predicate.test(gap.slice(relative[0].length))
            || relativeState.test(gap.slice(relative[0].length)))))) return null;
        const fen = previous?.status === 'resolved' && (!frame || previous.end > frame.end)
            ? previous.fen : frame?.fen || this.fen;
        const locations = this.entities(fen);
        const plural = pronoun ? !/^it$/i.test(pronoun[1]) : Boolean(previous?.plural || previous?.group || previous?.pair);
        let source = previous;
        const objectPronoun = pronoun && /\b(?:leav\w*|keep\w*|render\w*|mak\w*)\s+$/i.test(prefix.slice(0, pronoun.index));
        if(pronoun && frame && (!previous || !objectPronoun && frame.end > previous.end)) {
            const piece = this.facts(fen).pieces.find(piece => piece.square === frame.to);
            source = { status: 'resolved', entities: piece ? [{ ...piece, id: locations.get(piece.square) }] : [] };
        }
        const ids = source?.entities.map(entity => entity.id) || [];
        const entities = this.facts(fen).pieces.filter(piece => ids.includes(locations.get(piece.square)))
            .map(piece => ({ ...piece, id: locations.get(piece.square), fen }));
        const resolved = source?.status === 'resolved' && entities.length > 0 && (plural || entities.length === 1);
        return { index, end, fen, branch, plural, name: previous?.name || 'piece', antecedentSquare: pronoun ? undefined : previous?.square,
            status: resolved ? 'resolved' : source?.status === 'contradicted' ? 'contradicted' : 'ambiguous',
            entities: resolved ? entities : [], evidence: 'contextual predicate subject' };
    }

    at(index) {
        const frame = this.frameAt(index);
        const branch = frame?.branch || 1;
        const prior = this.prior(index, branch);
        const sentence = Math.max(0, ...[...this.text.slice(0, index).matchAll(/[.!?;]\s+/g)].map(match => match.index + match[0].length));
        const actor = prior.findLast(result => result.index >= sentence && result.entities.length === 1
            && !targetAction.test(this.text.slice(sentence, result.index)));
        const described = this.results.find(result => result.index <= index && result.end > index);
        const entity = (described?.status === 'resolved' && described.entities.length === 1 ? described.entities[0] : null)
            || actor?.entities[0];
        const actorWins = actor && (!frame || frame.index < sentence || actor.end > frame.end);
        const fen = described?.status === 'resolved' ? described.fen
            : actorWins ? actor.fen : frame?.fen || this.fen;
        const antecedent = prior.at(-1)?.entities.length === 1 ? prior.at(-1).entities[0].square : null;
        return { fen, root: this.root, branch, frame, abstract: this.definitions.some(span => index >= span.index && index < span.end), beforeFen: frame?.beforeFen,
            focus: entity?.square || frame?.to || antecedent,
            actor: (actorWins ? actor.entities[0]?.square : frame?.to) || actor?.entities[0]?.square || frame?.to || antecedent,
            color: entity?.color || frame?.color || (frame ? new Chess(frame.beforeFen).turn() : this.root),
            subject: entity?.color || null, captured: frame?.captured || null, capturedSquare: frame?.capturedSquare,
            bind: (start, end) => this.binding(start, end),
            resolve: spec => this.results.find(result => result.index === spec.index && result.end === spec.end) || this.resolve(spec),
            indirectCues: slice => this.indirectCues(slice, index) };
    }

    // Resolves indirect English discourse references (role phrases, pronouns, spatial/line anaphors)
    // against the live/active variation board. Stays cleanly unbound when genuinely ambiguous.
    indirectCues(text = this.text, offset = 0) {
        const cues = [];
        const red = '#ff6b6b', green = '#69db7c', blue = '#74c0fc';
        const mkArrow = (from, to, color) => Object.assign([from, to], { color });
        const mkRegion = (label, squares, color) => ({ label, squares: [...new Set(squares)], anchor: squares[0], color });
        const inDef = absIdx => this.definitions.some(span => absIdx >= span.index && absIdx < span.end);
        const sentStart = absIdx => Math.max(0, ...[...this.text.slice(0, absIdx).matchAll(/[.!?]\s+/g)].map(m => m.index + m[0].length));
        const sentEnd = absIdx => {
            const rel = this.text.slice(absIdx).search(/[.!?](?:\s|$)/);
            return rel < 0 ? this.text.length : absIdx + rel;
        };
        const coveredByResolved = (absStart, absEnd) => this.results.some(r => r.index >= offset && r.status === 'resolved'
            && r.index <= absStart && r.end >= absEnd);
        const coveredByEmitted = (relStart, relEnd) => cues.some(c => c.index < relEnd && c.end > relStart);
        const safeArrow = (facts, from, to, kind, color = null) => {
            const pFrom = facts.board.get(from), pTo = facts.board.get(to);
            if(!pFrom || from === to || !facts.attackers(to, pFrom.color).includes(from)) return null;
            if(pTo && (kind === 'hostile' && pFrom.color === pTo.color || kind === 'friendly' && pFrom.color !== pTo.color)) return null;
            return color ? mkArrow(from, to, color) : [from, to];
        };
        const mapEntities = (entities, fen) => {
            const locs = this.entities(fen), pieces = this.facts(fen).pieces;
            return entities.map(e => pieces.find(p => locs.get(p.square) === e.id) || (this.facts(fen).board.get(e.square)?.type === e.type
                && this.facts(fen).board.get(e.square)?.color === e.color ? { ...this.facts(fen).board.get(e.square), square: e.square } : null))
                .filter(Boolean);
        };
        const priorEntities = (absIdx, branch, fen, { types: fTypes = null, color: fColor = null, plural = false, skipAgent = true, maxSentences = 2 } = {}) => {
            let limit = sentStart(absIdx);
            for(let s = 1; s < maxSentences && limit > 0; s++) limit = sentStart(Math.max(0, limit - 1));
            const list = this.prior(absIdx, branch).filter(r => (r.index < 0 || r.index >= limit) && (!skipAgent || !r.agentOnly));
            if(plural) {
                const multi = list.findLast(r => r.entities.length >= 2
                    && r.entities.every(e => (!fTypes || fTypes.includes(e.type)) && (!fColor || e.color === fColor)));
                if(multi) {
                    const mapped = mapEntities(multi.entities, fen);
                    if(mapped.length >= 2) return mapped;
                }
                const distinct = [];
                for(let i = list.length - 1; i >= 0 && distinct.length < 2; i--) {
                    for(const e of list[i].entities) {
                        if((!fTypes || fTypes.includes(e.type)) && (!fColor || e.color === fColor)
                            && !distinct.some(d => d.id === e.id || d.square === e.square)) distinct.push(e);
                    }
                }
                if(distinct.length === 2) {
                    const mapped = mapEntities(distinct, fen);
                    if(mapped.length === 2) return mapped;
                }
                return [];
            }
            const found = list.findLast(r => r.entities.length === 1
                && (!fTypes || fTypes.includes(r.entities[0].type)) && (!fColor || r.entities[0].color === fColor));
            if(found) {
                const mapped = mapEntities(found.entities, fen);
                if(mapped.length === 1) return mapped;
            }
            // Fallback to a bare-square mention occupied by a matching piece.
            const facts = this.facts(fen);
            const bare = [...this.text.slice(limit, absIdx).matchAll(/\b([a-h][1-8])\b/g)].reverse()
                .map(m => ({ square: m[1], piece: facts.board.get(m[1]) }))
                .find(item => item.piece && (!fTypes || fTypes.includes(item.piece.type)) && (!fColor || item.piece.color === fColor));
            if(bare) return [{ ...bare.piece, square: bare.square }];
            const frame = this.frameAt(absIdx);
            if(frame && frame.end <= absIdx && (frame.index < 0 || frame.index >= limit)) {
                const moved = facts.board.get(frame.to);
                if(moved && (!fTypes || fTypes.includes(moved.type)) && (!fColor || moved.color === fColor))
                    return [{ ...moved, square: frame.to }];
            }
            return [];
        };

        // 1. Semantic role phrases: "the only defender", "the second attacker", "the pinner", "the piece that just moved", "the target".
        const roleRx = /\bthe\s+(?:(only|sole|other|second|remaining)\s+)?(defender|guard|attacker)\b/gi;
        for(const match of text.matchAll(roleRx)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByResolved(absStart, offset + relEnd) || coveredByEmitted(relStart, relEnd)) continue;
            const mod = (match[1] || '').toLowerCase(), role = match[2].toLowerCase();
            const isDef = role === 'defender' || role === 'guard';
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const tail = this.text.slice(offset + relEnd, sentEnd(absStart));
            const sStart = sentStart(absStart);
            // Check if "<Subject> is/was/remains the only defender/guard [of <target>]" (predicative role phrase).
            const predSubj = this.prior(absStart, pos.branch).findLast(r => r.index >= sStart && r.entities.length === 1
                && /^\s+(?:is|was|remains?)\s+$/i.test(this.text.slice(r.end, absStart)));
            const pastRole = predSubj && /\bwas\b/i.test(this.text.slice(predSubj.end, absStart));
            // Resolve explicit target after "of/for/on/against ..." or fallback to prior target piece/square (excluding predSubj itself!).
            let targetSq = null, targetPiece = null, roleFen = pos.fen, roleFacts = facts;
            const ofMatch = tail.match(/^\s+(?:of|for|on|against|to)\s+/i);
            if(ofMatch) {
                const afterStart = offset + relEnd + ofMatch[0].length;
                const res = this.results.find(r => r.status === 'resolved' && r.index >= afterStart && r.index <= afterStart + 18 && r.entities.length === 1);
                if(res) {
                    const mapped = mapEntities(res.entities, pos.fen);
                    if(mapped.length === 1) { targetSq = mapped[0].square; targetPiece = mapped[0]; }
                    // Past-tense "The knight on c6 was the only guard of that rook" after a hypothetical capture moved the rook.
                    if(pastRole && predSubj && targetSq) {
                        const subjPiece = mapEntities(predSubj.entities, pos.fen)[0];
                        if(subjPiece && !facts.attackers(targetSq, subjPiece.color).includes(subjPiece.square)) {
                            for(const tryFen of [this.fen, pos.frame?.beforeFen].filter(f => f && f !== pos.fen)) {
                                const tf = this.facts(tryFen);
                                const prevMapped = mapEntities(res.entities, tryFen)[0];
                                const prevSubj = mapEntities(predSubj.entities, tryFen)[0];
                                if(prevMapped && prevSubj && tf.attackers(prevMapped.square, prevSubj.color).includes(prevSubj.square)) {
                                    targetSq = prevMapped.square; targetPiece = prevMapped; roleFen = tryFen; roleFacts = tf; break;
                                }
                            }
                        }
                    }
                }
                if(!targetSq) {
                    const sq = tail.slice(ofMatch[0].length).match(/^(?:(?:the|that|this|your|their)\s+)?([a-h][1-8])\b/i)?.[1];
                    if(sq) { targetSq = sq; targetPiece = facts.board.get(sq) ? { ...facts.board.get(sq), square: sq } : null; }
                }
            }
            if(!targetSq) {
                const searchEnd = predSubj ? predSubj.index : absStart;
                const priorTarget = this.prior(searchEnd, pos.branch).findLast(r => r.index >= sStart && r.entities.length === 1
                    && !/^\s*(?:is|are|was|were)\s+$/i.test(this.text.slice(r.end, absStart)));
                const bareMatches = [...this.text.slice(sStart, searchEnd).matchAll(/\b([a-h][1-8])\b/g)];
                const bareLast = bareMatches.at(-1);
                const bareSq = bareLast && facts.board.get(bareLast[1]) ? bareLast[1] : null;
                const bareIdx = bareLast ? sStart + bareLast.index : -1;
                if(bareSq && (!priorTarget || bareIdx >= priorTarget.end)) {
                    targetSq = bareSq; targetPiece = { ...facts.board.get(bareSq), square: bareSq };
                } else if(priorTarget) {
                    const mapped = mapEntities(priorTarget.entities, pos.fen);
                    if(mapped.length === 1) { targetSq = mapped[0].square; targetPiece = mapped[0]; }
                }
            }
            if(targetSq && targetPiece) {
                const side = isDef ? targetPiece.color : other(targetPiece.color);
                let actors = roleFacts.attackers(targetSq, side);
                if(/^(?:only|sole)$/.test(mod) && actors.length !== 1) continue;
                if(/^(?:other|second|remaining)$/.test(mod)) {
                    const mentioned = new Set(this.prior(absStart, pos.branch).filter(r => r.index >= sentStart(Math.max(0, sStart - 1)))
                        .flatMap(r => mapEntities(r.entities, roleFen).map(e => e.square)));
                    actors = actors.filter(sq => !mentioned.has(sq));
                }
                if(actors.length === 1) {
                    const rel = safeArrow(roleFacts, actors[0], targetSq, isDef ? 'friendly' : 'hostile', isDef ? green : red);
                    cues.push({ index: relStart, end: relEnd, positionFen: roleFen,
                        references: { squares: [actors[0]], relations: rel ? [rel] : [], regions: [] } });
                }
            } else if(/^(?:only|sole)$/.test(mod) && isDef && predSubj) {
                // "<Subject> is the only defender." without repeating the target; fall back to live board if a prior move captured the target.
                for(const tryFen of pos.fen === this.fen ? [pos.fen] : [pos.fen, this.fen]) {
                    const tf = this.facts(tryFen);
                    const mapped = mapEntities(predSubj.entities, tryFen);
                    if(mapped.length !== 1) continue;
                    const p = mapped[0];
                    const soleTargets = tf.find(null, p.color).filter(t => t.square !== p.square
                        && tf.attackers(t.square, p.color).includes(p.square)
                        && tf.attackers(t.square, p.color).length === 1
                        && tf.attackers(t.square, other(p.color)).length > 0);
                    if(soleTargets.length === 1 || tryFen === this.fen) {
                        const rels = soleTargets.length === 1 ? [safeArrow(tf, p.square, soleTargets[0].square, 'friendly', green)].filter(Boolean) : [];
                        cues.push({ index: relStart, end: relEnd, positionFen: tryFen,
                            references: { squares: [p.square], relations: rels, regions: [] } });
                        break;
                    }
                }
            }
        }

        for(const match of text.matchAll(/\bthe\s+(?:pinner|pinning\s+piece)\b/gi)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd)) continue;
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            let pins = facts.lines().filter(l => l.kind === 'pin');
            const prior = priorEntities(absStart, pos.branch, pos.fen);
            if(prior.length === 1) {
                const matching = pins.filter(l => l.front === prior[0].square || l.back === prior[0].square || l.slider === prior[0].square);
                if(matching.length) pins = matching;
            }
            if(pins.length === 1) {
                const [pin] = pins;
                cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [pin.slider], relations: [mkArrow(pin.slider, pin.front, red), mkArrow(pin.front, pin.back, red)], regions: [] } });
            }
        }

        for(const match of text.matchAll(/\bthe\s+(?:(piece|pawn|knight|bishop|rook|queen|king)\s+(?:that|which|you|they)\s+just\s+moved|moved\s+(piece|pawn|knight|bishop|rook|queen|king))\b/gi)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd)) continue;
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const move = (pos.frame && pos.frame.end <= absStart ? pos.frame : null) || this.recent;
            if(!move) continue;
            const piece = facts.board.get(move.to);
            const kind = (match[1] || match[2]).toLowerCase();
            if(!piece || (kind !== 'piece' && piece.type !== types[kind])) continue;
            if(/\byou\s+just\s+moved\b/i.test(match[0]) && piece.color !== this.root) continue;
            if(/\bthey\s+just\s+moved\b/i.test(match[0]) && piece.color !== other(this.root)) continue;
            cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                references: { squares: [move.to], relations: [], regions: [] } });
        }

        for(const match of text.matchAll(/\bthe\s+target\b/gi)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd) || negatedConcept(this.text.slice(0, absStart))) continue;
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const tail = this.text.slice(offset + relEnd, sentEnd(absStart));
            const explicitSq = tail.match(/^\s+(?:is|was)\s+(?:(?:the|their|your)\s+)?(?:(?:pawn|knight|bishop|rook|queen)\s+on\s+)?([a-h][1-8])\b/i)?.[1];
            if(explicitSq && facts.board.get(explicitSq)) {
                cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [explicitSq], relations: [], regions: [] } });
                continue;
            }
            const prior = priorEntities(absStart, pos.branch, pos.fen);
            if(prior.length === 1 && facts.attackers(prior[0].square, other(prior[0].color)).length > 0) {
                cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [prior[0].square], relations: [], regions: [] } });
            }
        }

        // 2. Subject pronouns: "it", "she", "they", "both" before active/state chess verbs.
        const subjPronounRx = /\b(it|she|they|both)\b(?=(?:'s|'re)?\s+(?:(?:also|still|now|just|already|then|can|could|will|would|might|may|should)\s+)?(?:(?:also|still|now|just|already|then)\s+)?(?:attacks?|hits?|eyes?|guards?|defends?|protects?|supports?|covers?|pins?|forks?|takes?|captures?|controls?|targets?|hangs?|sits?|stands?|moves?|jumps?|hops?|lands?|pokes?|kicks?|chases?|pressures?|threatens?|opens?|blocks?|develops?|is\s+(?:pinned|hanging|loose|undefended|unprotected|attacked|defended|guarded|trapped|overloaded|overworked)|are\s+(?:pinned|hanging|loose|undefended|unprotected|attacked|defended|guarded|trapped|overloaded|overworked))\b)/gi;
        for(const match of text.matchAll(subjPronounRx)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd)) continue;
            const pron = match[1].toLowerCase();
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const tail = this.text.slice(offset + relEnd, sentEnd(absStart)).split(/[,;.]|\b(?:but|while|whereas)\b/i)[0];
            const verbMatch = tail.match(/^\s*(?:'s|'re)?\s*(?:(?:also|still|now|just|already|then|can|could|will|would|might|may|should)\s+)*([a-z]+)/i);
            const verb = (verbMatch?.[1] || '').toLowerCase();
            const verbKind = hostileLink.test(verb) ? 'hostile' : friendlyLink.test(verb) ? 'friendly' : null;
            const negated = negatedConcept(this.text.slice(0, absStart)) || /\b(?:can't|cannot|couldn't|won't|wouldn't|doesn't|don't|didn't|not|never)\b/i.test(tail.slice(0, verbMatch?.[0].length || 0));

            // Locate the earliest explicit target in the verb's immediate predicate.
            let targetSq = null;
            const tailStart = offset + relEnd;
            const verbLen = verbMatch?.[0].length || 0;
            const afterVerbOffset = tailStart + verbLen;
            const afterVerbText = tail.slice(verbLen).split(/\b(?:they|you|it|she|white|black)\s+(?:can|could|will|would|hit|hits|attack|attacks|take|takes|capture|captures|guard|guards|defend|defends)\b/i)[0];
            const tailRes = this.results.find(r => r.status === 'resolved' && r.index >= afterVerbOffset && r.index < afterVerbOffset + afterVerbText.length && r.entities.length === 1);
            const sqMatch = afterVerbText.match(/\b([a-h][1-8])\b/);
            const resSq = tailRes ? mapEntities(tailRes.entities, pos.fen)[0]?.square : null;
            if(resSq && sqMatch) targetSq = tailRes.index <= afterVerbOffset + sqMatch.index ? resSq : sqMatch[1];
            else targetSq = resSq || sqMatch?.[1] || null;

            if(pron === 'they') {
                // First check if "they" refers to a plural set of pieces from prior context (not an opponent "if they take ..." clause).
                const pluralPieces = priorEntities(absStart, pos.branch, pos.fen, { plural: true });
                const isOppClause = /\bif\s+$/i.test(this.text.slice(Math.max(0, absStart - 8), absStart))
                    || (targetSq && facts.board.get(targetSq)?.color === this.root && pluralPieces.every(p => p.color === this.root));
                if(pluralPieces.length >= 2 && !isOppClause) {
                    const rels = !negated && targetSq && verbKind
                        ? pluralPieces.map(p => safeArrow(facts, p.square, targetSq, verbKind)).filter(Boolean) : [];
                    cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                        references: { squares: pluralPieces.map(p => p.square), relations: rels, regions: [] } });
                    continue;
                }
                // Opponent "they" ("if they take on d5", "if they take your knight on f6", "they hit your knight on c6").
                const opp = other(this.root);
                if(targetSq && !negated) {
                    const isCap = /^(?:take|takes|capture|captures|grab|grabs|win|wins)$/.test(verb);
                    const targetPiece = facts.board.get(targetSq);
                    let attackers = [];
                    if(!targetPiece || targetPiece.color !== opp) {
                        attackers = (isCap ? facts.capturers(targetSq, opp) : facts.attackers(targetSq, opp)).slice(0, 2);
                    }
                    if(attackers.length) {
                        const rels = attackers.map(sq => safeArrow(facts, sq, targetSq, 'hostile')).filter(Boolean);
                        if(rels.length) {
                            cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                                references: { squares: [...attackers, targetSq], relations: rels, regions: [] } });
                            continue;
                        }
                    }
                    // 1-ply conditional follow-up: "if they take on d5 they hit your knight on c6".
                    const beforeClause = this.text.slice(sentStart(absStart), absStart);
                    const prevCapSq = [...beforeClause.matchAll(/\bif\s+they\s+(?:take|capture|grab)\s+(?:on\s+)?(?:(?:your|the|that)\s+(?:pawn|knight|bishop|rook|queen)\s+on\s+)?([a-h][1-8])\b/gi)].at(-1)?.[1];
                    if(prevCapSq && prevCapSq !== targetSq) {
                        const parts = pos.fen.split(' ');
                        const oppFen = parts[1] === opp ? pos.fen : [parts[0], opp, parts[2], '-', parts[4], parts[5]].join(' ');
                        let oppBoard;
                        try { oppBoard = new Chess(oppFen); } catch { oppBoard = null; }
                        if(oppBoard && (parts[1] === opp || !oppBoard.in_check())) {
                            const caps = oppBoard.moves({ verbose: true }).filter(m => m.to === prevCapSq && m.captured);
                            const hits = [];
                            for(const cap of caps) {
                                oppBoard.move(cap);
                                const afterF = this.facts(oppBoard.fen());
                                const arr = safeArrow(afterF, prevCapSq, targetSq, 'hostile');
                                if(arr) hits.push({ fen: oppBoard.fen(), arr });
                                oppBoard.undo();
                            }
                            if(hits.length === 1 || (hits.length > 0 && hits.length === caps.length)) {
                                cues.push({ index: relStart, end: relEnd, positionFen: hits[0].fen,
                                    references: { squares: [prevCapSq, targetSq], relations: [hits[0].arr], regions: [] } });
                            }
                        }
                    }
                }
                continue;
            }

            let entities = [];
            if(pron === 'she') {
                entities = priorEntities(absStart, pos.branch, pos.fen, { types: ['q'] });
                if(!entities.length) {
                    const qs = facts.find(['q'], pos.subject || this.root);
                    if(qs.length === 1) entities = qs;
                }
            } else if(pron === 'both') {
                entities = priorEntities(absStart, pos.branch, pos.fen, { plural: true });
            } else {
                // "it": check if "Taking X with Y ... it <verb>" makes Y the actor, or pick the prior singular piece that fits.
                const limit = sentStart(Math.max(0, sentStart(absStart) - 1));
                const recent = this.prior(absStart, pos.branch).filter(r => (r.index < 0 || r.index >= limit) && r.entities.length === 1);
                if(targetSq && verbKind) {
                    const verified = [...recent].reverse().find(r => {
                        const m = mapEntities(r.entities, pos.fen)[0];
                        return m && safeArrow(facts, m.square, targetSq, verbKind);
                    });
                    if(verified) entities = mapEntities(verified.entities, pos.fen);
                }
                if(!entities.length) entities = priorEntities(absStart, pos.branch, pos.fen, { skipAgent: true });
                if(!entities.length && recent.length) {
                    // Instrument "with your bishop does it: it covers..." when skipAgent filtered out the instrument.
                    const inst = [...recent].reverse().find(r => /\bwith\s+$/i.test(this.text.slice(Math.max(0, r.index - 8), r.index)));
                    if(inst) entities = mapEntities(inst.entities, pos.fen);
                }
            }
            if(entities.length) {
                const rels = !negated && targetSq && verbKind
                    ? entities.map(e => safeArrow(facts, e.square, targetSq, verbKind)).filter(Boolean) : [];
                cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: entities.map(e => e.square), relations: rels, regions: [] } });
            }
        }

        // 3. Object pronouns: "<verb> it / them / her / both".
        const objPronounRx = /\b(attacks?|hits?|eyes?|guards?|defends?|protects?|supports?|covers?|pins?|takes?|captures?|kicks?|targets?|pressur(?:es|ing)|grabs?|wins?|forks?|chases?|saves?|rescues?)\s+(it|them|her|both)\b/gi;
        for(const match of text.matchAll(objPronounRx)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd)) continue;
            const verb = match[1].toLowerCase(), pron = match[2].toLowerCase();
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const verbKind = hostileLink.test(verb) ? 'hostile' : friendlyLink.test(verb) ? 'friendly' : null;
            const clauseBefore = this.text.slice(sentStart(absStart), absStart).split(/[,;]|\b(?:so|but|while|whereas)\b/i).at(-1);
            const negated = negatedConcept(this.text.slice(0, absStart)) || /\b(?:can't|cannot|couldn't|won't|wouldn't|don't|doesn't|didn't|never|not)\b/i.test(clauseBefore);
            const oppSubj = /\b(?:they|their|opponent|enemy)\b/i.test(clauseBefore) && !/\b(?:you|your)\b/i.test(clauseBefore);
            const ownSubj = /\b(?:you|your)\b/i.test(clauseBefore) && !oppSubj;
            const actorSide = oppSubj ? other(this.root) : ownSubj ? this.root : null;
            const wantColor = actorSide && verbKind ? (verbKind === 'hostile' ? other(actorSide) : actorSide) : null;

            let entities = [];
            if(pron === 'her') entities = priorEntities(absStart, pos.branch, pos.fen, { types: ['q'], color: wantColor });
            else if(pron === 'them' || pron === 'both') entities = priorEntities(absStart, pos.branch, pos.fen, { plural: true, color: wantColor });
            else {
                // For "it", prefer a non-agent prior entity matching the verb's expected target color (and actually reached by actorSide).
                const limit = sentStart(Math.max(0, sentStart(absStart) - 1));
                const recent = this.prior(absStart, pos.branch).filter(r => (r.index < 0 || r.index >= limit) && !r.agentOnly && r.entities.length === 1);
                if(actorSide && verbKind) {
                    const reached = [...recent].reverse().find(r => {
                        const m = mapEntities(r.entities, pos.fen)[0];
                        return m && (!wantColor || m.color === wantColor) && facts.attackers(m.square, actorSide).length > 0;
                    });
                    if(reached) entities = mapEntities(reached.entities, pos.fen);
                }
                if(!entities.length) entities = priorEntities(absStart, pos.branch, pos.fen, { color: wantColor, skipAgent: true });
                if(!entities.length && wantColor) entities = priorEntities(absStart, pos.branch, pos.fen, { skipAgent: true });
            }
            if(!entities.length) continue;
            const rels = [];
            if(!negated && verbKind) {
                for(const e of entities) {
                    if(actorSide) {
                        const sources = facts.attackers(e.square, actorSide).slice(0, 2);
                        for(const src of sources) {
                            const arr = safeArrow(facts, src, e.square, verbKind);
                            if(arr) rels.push(arr);
                        }
                    } else if(pos.actor && pos.actor !== e.square) {
                        const arr = safeArrow(facts, pos.actor, e.square, verbKind);
                        if(arr) rels.push(arr);
                    }
                }
            }
            cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                references: { squares: entities.map(e => e.square), relations: rels, regions: [] } });
        }

        // 4. Spatial & line anaphors: "that square", "there" (motion/target only), "that file/rank/diagonal/pin/threat".
        const spatialRx = /\b(?:(that|this)\s+(square|file|diagonal|rank|pin|threat)|(there))\b/gi;
        for(const match of text.matchAll(spatialRx)) {
            const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
            if(inDef(absStart) || coveredByEmitted(relStart, relEnd)) continue;
            const pos = this.at(absStart), facts = this.facts(pos.fen);
            const kind = (match[2] || match[3]).toLowerCase();
            const limit = sentStart(Math.max(0, sentStart(absStart) - 1));
            const windowBefore = this.text.slice(limit, absStart);

            if(kind === 'there') {
                // Never bind existential/dummy "there is/there's" or "still/already/sitting/standing/nothing there".
                const tailHere = this.text.slice(offset + relEnd, offset + relEnd + 14);
                const clauseStartBefore = /(?:^|[.!?;,]\s+|\b(?:and|but|so|or|that|if|when|while|because|since|though|although|means?)\s+)$/i.test(windowBefore);
                if(/\b(?:sitting|standing|still|already|is|are|was|were|be|been|nothing|not|right|just)\s+$/i.test(windowBefore)
                    || /^['’](?:s|re)\b|^\s+(?:is|are|was|were|'s)\b/i.test(tailHere)
                    || clauseStartBefore && /^\s+(?:won't|will|would|can|could|may|might)\b/i.test(tailHere)) continue;
                const staticPlace = /\b(?:sits?|stands?|stay(?:s|ed|ing)?|remains?|safe|undefended|unprotected|hanging|loose|exposed|trapped|stuck|active|useful|passive|strong|weak|fine|stranded|vulnerable|doing\s+nothing(?:\s+useful)?)\s+$/i;
                const motionTrigger = /\b(?:jump\w*|hop(?:s|ped|ping)?|land\w*|mov(?:e[sd]?|ing)|step(?:s|ped|ping)?|go(?:es|ing)?|get(?:s|ting)?|push\w*|put(?:s|ting)?|plac(?:e[sd]?|ing)|bring\w*|drop(?:s|ped|ping)?|swing\w*|slid(?:e[sd]?|ing)|rerout\w*|retreat\w*|head\w*|reach\w*|tak(?:e[sd]?|ing)|captur\w*|recaptur\w*|trad(?:e[sd]?|ing)|park\w*|plant\w*|anchor\w*|post\w*|settl\w*|blockad\w*|hav(?:e|ing)|check|mate|attack|threat|pressure|control|target|fork|pin|back|from|to|onto|into)\b(?:\s+(?:(?:your|their|the|that|this|a|an|white's|black's)\s+)?(?:king|queen|rook|bishop|knight|pawn|piece|defender|attacker|it|in|out|up|down|over|back|right|through)){0,2}\s+$/i;
                const isStatic = staticPlace.test(windowBefore);
                if(!isStatic && !motionTrigger.test(windowBefore)) continue;
                let sq = null;
                if(isStatic) {
                    // For static predicates ("The rook is undefended there", "your queen is safe there", "it can't just stay there"),
                    // prefer the local clause/sentence subject piece's square over an unrelated square from an earlier sentence.
                    const sStart = sentStart(absStart);
                    const localSubj = this.prior(absStart, pos.branch).findLast(r => r.index >= sStart && !r.agentOnly && r.entities.length === 1);
                    sq = localSubj ? mapEntities(localSubj.entities, pos.fen)[0]?.square : null;
                }
                sq ||= [...windowBefore.matchAll(/\b([a-h][1-8])\b/g)].at(-1)?.[1]
                    || (pos.frame && pos.frame.end <= absStart && pos.frame.index >= limit ? pos.frame.to : null)
                    || priorEntities(absStart, pos.branch, pos.fen)[0]?.square;
                if(!sq) continue;
                const rels = [];
                if(!isStatic && pos.actor && pos.actor !== sq) {
                    const p = facts.board.get(pos.actor);
                    if(p && facts.attackers(sq, p.color).includes(pos.actor)) rels.push(mkArrow(pos.actor, sq, blue));
                }
                cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [sq], relations: rels, regions: [] } });
            } else if(kind === 'square') {
                const sq = [...windowBefore.matchAll(/\b([a-h][1-8])\b/g)].at(-1)?.[1]
                    || (pos.frame && pos.frame.end <= absStart && pos.frame.index >= limit ? pos.frame.to : null);
                if(sq) cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [sq], relations: [], regions: [] } });
            } else if(kind === 'file') {
                const f = [...windowBefore.matchAll(/\b(?:(a)-|([b-h])[- ])file\b|\bfile\s+([a-h])\b/gi)].at(-1);
                const file = (f?.[1] || f?.[2] || f?.[3])?.toLowerCase();
                if(file) cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [], relations: [], regions: [mkRegion(`${file}-file`, SQUARES.filter(s => s[0] === file), blue)] } });
            } else if(kind === 'rank') {
                const ranks = { first: '1', second: '2', third: '3', fourth: '4', fifth: '5', sixth: '6', seventh: '7', eighth: '8' };
                const rm = [...windowBefore.matchAll(/\b([1-8])(?:st|nd|rd|th)?[- ]rank\b|\brank\s+([1-8])\b|\b(first|second|third|fourth|fifth|sixth|seventh|eighth)[- ]rank\b|\b(back rank)\b/gi)].at(-1);
                const rank = rm && (rm[1] || rm[2] || (rm[3] && ranks[rm[3].toLowerCase()]) || (rm[4] && (pos.color === 'b' ? '8' : '1')));
                if(rank) cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                    references: { squares: [], relations: [], regions: [mkRegion(`Rank ${rank}`, SQUARES.filter(s => s[1] === rank), blue)] } });
            } else if(kind === 'diagonal') {
                const dm = [...windowBefore.matchAll(/\b([a-h][1-8])\s*[-\u2013]\s*([a-h][1-8])\b/g)].at(-1);
                if(dm) {
                    const [from, to] = [dm[1], dm[2]];
                    const dx = to.charCodeAt(0) - from.charCodeAt(0), dy = Number(to[1]) - Number(from[1]);
                    if(Math.abs(dx) === Math.abs(dy) && Math.abs(dx) >= 2) {
                        const sqs = Array.from({ length: Math.abs(dx) + 1 }, (_, step) =>
                            String.fromCharCode(from.charCodeAt(0) + step * Math.sign(dx)) + (Number(from[1]) + step * Math.sign(dy)));
                        cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                            references: { squares: [], relations: [], regions: [mkRegion(`${from}-${to}`, sqs, blue)] } });
                        continue;
                    }
                }
                const bishop = priorEntities(absStart, pos.branch, pos.fen, { types: ['b', 'q'] })[0];
                if(bishop) {
                    const sqs = SQUARES.filter(t => Math.abs(t.charCodeAt(0) - bishop.square.charCodeAt(0)) === Math.abs(Number(t[1]) - Number(bishop.square[1])));
                    if(sqs.length > 2) cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                        references: { squares: [bishop.square], relations: [], regions: [] } });
                }
            } else if(kind === 'pin') {
                let pins = facts.lines().filter(l => l.kind === 'pin');
                let pinFen = pos.fen;
                if(!pins.length && pos.frame?.beforeFen) {
                    pins = this.facts(pos.frame.beforeFen).lines().filter(l => l.kind === 'pin');
                    if(pins.length) pinFen = pos.frame.beforeFen;
                }
                if(!pins.length && pinFen !== this.fen) {
                    pins = this.facts(this.fen).lines().filter(l => l.kind === 'pin');
                    if(pins.length) pinFen = this.fen;
                }
                const prior = priorEntities(absStart, pos.branch, pinFen);
                if(prior.length === 1) {
                    const matching = pins.filter(l => [l.slider, l.front, l.back].includes(prior[0].square));
                    if(matching.length) pins = matching;
                }
                if(pins.length === 1) {
                    const [pin] = pins;
                    const broken = /\b(?:out of|break\w*|escap\w*|unpin\w*|gone|over|ends?)\b/i.test(windowBefore.slice(-28) + this.text.slice(offset + relEnd, offset + relEnd + 24));
                    cues.push({ index: relStart, end: relEnd, positionFen: pinFen,
                        references: { squares: [pin.front], relations: broken ? [] : [mkArrow(pin.slider, pin.front, red), mkArrow(pin.front, pin.back, red)],
                            regions: broken ? [] : [mkRegion('Pinned', [pin.front], red)] } });
                }
            } else if(kind === 'threat') {
                const tailAfter = this.text.slice(offset + relEnd, offset + relEnd + 32);
                const neutralized = /\b(?:kills?|stops?|ends?|removes?|neutralizes?|parr(?:y|ies)|eliminates?|avoids?|solves?|deals?\s+with|answers?|meets?|handles?)\s+$/i.test(windowBefore)
                    || /^\s+(?:(?:is|are|'s|was|will\s+be)\s+)?(?:gone|over|stopped|dead|neutralized|dealt\s+with|handled|no\s+longer|stops?\s+working|disappears?|vanish\w*)\b/i.test(tailAfter);
                const idea = this.frames.ideas?.filter(i => i.end <= absStart && i.kind === 'threat').at(-1);
                if(idea) {
                    cues.push({ index: relStart, end: relEnd, positionFen: idea.beforeFen,
                        references: { squares: [idea.capturedSquare || idea.to],
                            relations: neutralized ? [] : [mkArrow(idea.from, idea.to, red)],
                            regions: neutralized ? [] : [mkRegion('Threat', [idea.capturedSquare || idea.to], red)] } });
                    continue;
                }
                const prior = this.prior(absStart, pos.branch).filter(r => r.index >= limit && !r.agentOnly && r.entities.length === 1).reverse();
                const mappedPrior = prior.map(r => mapEntities(r.entities, pos.fen)[0]).filter(p => p && facts.targets(p.square).length > 0);
                const attacker = mappedPrior.find(p => p.color === other(this.root)) || mappedPrior[0];
                if(attacker) {
                    const tgts = facts.targets(attacker.square).slice(0, 2);
                    cues.push({ index: relStart, end: relEnd, positionFen: pos.fen,
                        references: { squares: neutralized ? [attacker.square] : tgts.map(t => t.square),
                            relations: neutralized ? [] : tgts.map(t => mkArrow(attacker.square, t.square, red)),
                            regions: neutralized ? [] : [mkRegion('Threat', tgts.map(t => t.square), red)] } });
                    continue;
                }
                // Fall back to a recent opponent or hypothetical threat move mentioned in the window (e.g. "eyeing Ke6 ... that threat is gone").
                const threatFrame = this.frames.filter(f => f.end <= absStart && f.index >= limit
                    && (f.color === other(this.root) || f.kind === 'hypothetical')).at(-1);
                if(threatFrame) {
                    cues.push({ index: relStart, end: relEnd, positionFen: threatFrame.beforeFen,
                        references: { squares: [threatFrame.capturedSquare || threatFrame.to],
                            relations: neutralized ? [] : [mkArrow(threatFrame.from, threatFrame.to, red)],
                            regions: neutralized ? [] : [mkRegion('Threat', [threatFrame.capturedSquare || threatFrame.to], red)] } });
                }
            }
        }

        // 5. Natural last-move deixis: "that move", "that push", "that jump", "that capture", "that trade",
        //    "that exchange", "that retreat", "that check", "that slip", "what you just played", and clause-initial "that".
        if(this.recent) {
            const recent = this.recent;
            const recentArrows = () => moveArrows(recent);
            const isRetreat = () => {
                if(recent.piece === 'p') return false;
                const fromRank = Number(recent.from[1]), toRank = Number(recent.to[1]);
                return recent.color === 'w' ? toRank < fromRank : toRank > fromRank;
            };
            const isCheck = () => /[+#]$/.test(recent.san || '') || this.facts(this.fen).board.in_check();
            const matchesKind = kind => {
                if(kind === 'move' || kind === 'slip') return true;
                if(kind === 'push') return recent.piece === 'p';
                if(kind === 'jump') return recent.piece === 'n';
                if(kind === 'capture' || kind === 'trade' || kind === 'exchange') return Boolean(recent.captured);
                if(kind === 'retreat') return isRetreat();
                if(kind === 'check') return isCheck();
                return false;
            };

            const deixisPhraseRx = /\b(?:(?:that|this)\s+(move|push|jump|capture|trade|exchange|retreat|check|slip)|what\s+(you|they)\s+just\s+played)\b/gi;
            for(const match of text.matchAll(deixisPhraseRx)) {
                const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
                if(inDef(absStart) || coveredByResolved(absStart, offset + relEnd) || coveredByEmitted(relStart, relEnd)) continue;
                const kind = match[1]?.toLowerCase();
                const who = match[2]?.toLowerCase();
                if(who) {
                    if(who === 'you' && recent.color !== this.root) continue;
                    if(who === 'they' && recent.color !== other(this.root)) continue;
                } else {
                    const pos = this.at(absStart);
                    if(pos.frame && pos.frame !== recent && pos.frame.end <= absStart) continue;
                    if(!matchesKind(kind)) continue;
                }
                cues.push({
                    index: relStart, end: relEnd, positionFen: this.fen,
                    references: { squares: [recent.to], moves: recentArrows(), relations: [], regions: [] }
                });
            }

            // Clause-initial / post-interjection standalone "that" ("Careful, that leaves...", "Hmm, that was a bit loose", "Nice, that keeps...").
            const standaloneThatRx = /\b(that)(?=(?:['’]s|\s+(?:is|was|keeps?|leaves?|allows?|gives?|drops?|hangs?|opens?|closes?|blocks?|hits?|attacks?|targets?|pressures?|defends?|guards?|protects?|supports?|covers?|develops?|activates?|improves?|weakens?|loosens?|creates?|sets?\s+up|threatens?|stops?|prevents?|forces?|invites?|walks?|steps?|runs?|lands?|puts?|brings?|trades?|captures?|takes?|wins?|loses?|costs?|hurts?|helps?|works?|looks?|feels?|seems?|might|may|can|could|will|would|should|just|also|really|actually|quietly|cleanly|neatly|only|still|now|barely|basically)\b))/gi;
            for(const match of text.matchAll(standaloneThatRx)) {
                const relStart = match.index, relEnd = relStart + match[0].length, absStart = offset + relStart;
                if(inDef(absStart) || coveredByResolved(absStart, offset + relEnd) || coveredByEmitted(relStart, relEnd)) continue;
                const pos = this.at(absStart);
                if(pos.frame && pos.frame !== recent && pos.frame.end <= absStart) continue;
                const before = this.text.slice(sentStart(absStart), absStart);
                const validLead = /^\s*$/.test(before) || /(?:[,;!?\u2014\u2013-]\s*|^\s*(?:and|but)\s+)$/i.test(before);
                if(!validLead) continue;
                // Do not steal "that" if a concrete piece was already named earlier in this same sentence.
                const earlierInSentence = this.prior(absStart, pos.branch).some(r => r.index >= sentStart(absStart));
                if(earlierInSentence) continue;
                cues.push({
                    index: relStart, end: relEnd, positionFen: this.fen,
                    references: { squares: [recent.to], moves: recentArrows(), relations: [], regions: [] }
                });
            }
        }

        return cues;
    }

    relations(target, index) {
        const prefix = this.text.slice(0, index);
        const verb = [...prefix.matchAll(relationAction)].at(-1);
        if(!verb) return [];
        const between = prefix.slice(verb.index + verb[0].length);
        if(/[.!?;]/.test(between) || /^\s+by\b/i.test(between)
            || /,\s*(?:so|but|while|whereas|and\s+(?:(?:now|then)\s+)?(?:with|your|their|white|black|the|it(?:'s)?|they|she|he|that|this))\b/i.test(between)
            || /\b(?:takes?|taking|captures?|capturing|grabs?|grabbing|wins?|winning|plays?|playing|pushes?|pushing|moves?|moving|jumps?|jumping)\b/i.test(between)) return [];
        const word = verb[0].toLowerCase();
        // Skip noun uses like "under the queen's eye", "the only guard", "a target on a3".
        if(word === 'eye' && /(?:'s|’s|\b(?:an?|the|your|their|his|her|its|my|our|one|close|sharp|careful|watchful))\s+$/i.test(prefix.slice(0, verb.index)))
            return [];
        if(word === 'guard' && /\b(?:an?|the|only|sole|one|main|last|extra|second|other|real|lone)\s+$/i.test(prefix.slice(0, verb.index)))
            return [];
        if(word === 'target' && /\b(?:an?|the|your|their|this|that|easy|soft|free|real|weak|main|good|nice|juicy|primary|extra)\s+$/i.test(prefix.slice(0, verb.index)))
            return [];
        // A relation verb from before a board-changing move cannot attach stale pre-move arrows to a post-move square.
        if(this.frames.some(frame => frame.index > verb.index && frame.end <= index)) return [];
        const position = this.at(verb.index);
        if(position.fen.split(' ')[0] !== this.at(index).fen.split(' ')[0]) return [];
        const source = position.actor;
        if(!source || source === target) return [];
        const facts = this.facts(position.fen), piece = facts.board.get(source);
        if(!piece || !facts.attackers(target, piece.color).includes(source)) return [];
        const targetPiece = facts.board.get(target);
        if(targetPiece) {
            const hostile = /^(?:attack|hit|eye|target|pressur|challeng|confront)/.test(word);
            const friendly = /^(?:defend|protect|guard|support)/.test(word);
            if(hostile && targetPiece.color === piece.color) return [];
            if(friendly && targetPiece.color !== piece.color) return [];
        }
        return [[source, target]];
    }
}
