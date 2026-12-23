import { Chess } from '../libraries/chessjs/chess.js';
import { formatMoveNotation, speakSan } from '../../js/misc/moveNotation.js';
import { boardRegions, moveArrows, moveMentions, plannedMoves } from './teacher.js';
import { withTurn } from './fen-utils.js';
import { conceptCues, pieceCues, tradeCues, mechanismCues, clauseSide } from './concepts.js';
import { glossaryMentions, literalChessText, hasDemo, demo, demoId } from './glossary.js';
import { TeachingContext, negatedConcept } from './teaching-context.js';
import { contextualCastleSpeech, hasRedundantCheckOrMateContext, hasRedundantPromotionContext, spokenAppName, spokenFileNames } from './formatting.js';
import { strategicCues } from './strategic-visuals.js';

export function compileTeaching(text, fen, context = text, options = {}) {
    const literal = literalChessText(text);
    const offset = context.endsWith(text) ? context.length - text.length : 0;
    const model = new TeachingContext(context, fen, options);
    const { frames } = model;
    const allPlans = plannedMoves(context, fen, { includeIdeas: true, rootColor: options.rootColor, frames });
    const plans = allPlans
        .filter(plan => plan.index >= offset)
        .map(plan => ({ ...plan, index: plan.index - offset, end: plan.end - offset }));
    const cues = [];
    const empty = () => ({ squares: [], moves: [], plans: [], regions: [], relations: [], frames: [] });
    const at = index => {
        const position = model.at(offset + index);
        const following = model.results.find(result => result.index >= offset + index && result.status === 'resolved'
            && result.entities.length === 1 && /^develop\w*\s+$/i.test(context.slice(offset + index, result.index)));
        if(following) {
            position.focus = following.entities[0].square;
            position.color = position.subject = following.entities[0].color;
        }
        return { ...position,
            bind: (index, end) => {
                const result = position.bind(index + offset, end + offset);
                return result && { ...result, index: result.index - offset, end: result.end - offset };
            },
            resolve: spec => position.resolve({ ...spec, index: spec.index + offset, end: spec.end + offset }) };
    };
    const squareRelations = (target, index) => model.relations(target, offset + index);
    for(const mention of moveMentions(text)) {
        const frame = frames.find(frame => frame.index === offset + mention.index);
        const plan = !frame && plans.find(plan => plan.index === mention.index);
        if(!frame && !plan) continue;
        const refs = empty();
        if(plan) refs.plans.push(plan);
        else {
            const arrows = moveArrows(frame);
            refs.squares.push(...arrows.flat());
            refs.moves.push(...arrows);
            refs.frames.push(frame);
        }
        const token = text.slice(mention.index, mention.end);
        const sanOffset = typeof mention.input === 'string' ? token.lastIndexOf(mention.input) : 0;
        const planSpoken = plan && (typeof mention.input === 'string'
            && (/[x+#=]/.test(mention.input)
                || plan.piece === 'p' && /^[a-h][1-8]$/i.test(mention.input)
                    && /^\s+(?:break|push|advance|thrust|lever|plan|idea|move)\b/i.test(text.slice(mention.end)))
            ? speakSan(mention.input)
            : `${{ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[plan.piece]} ${plan.from} to ${plan.to}`);
        cues.push({ index: mention.index + Math.max(0, sanOffset), end: mention.end, references: refs,
            spoken: frame ? formatMoveNotation({ fen: frame.beforeFen, player: [frame.from, frame.to],
                playerPromotion: frame.promotion }, true, true) : planSpoken });
    }
    for(const match of text.matchAll(/\b[a-h][1-8]\b/g)) {
        if(cues.some(cue => match.index >= cue.index && match.index < cue.end)) continue;
        cues.push({ index: match.index, end: match.index + match[0].length,
            references: { ...empty(), squares: [match[0]], relations: squareRelations(match[0], match.index) } });
    }
    const relationWords = /\b(?:attack(?:s|ing|ed)?|control(?:s|ling|led)?|guard(?:s|ing|ed)?|protect(?:s|ing|ed)?|defend(?:s|ing|ed)?|support(?:s|ing|ed)?|cover(?:s|ing|ed)?|eye(?:s|ing|d)?|hit(?:s|ting)?|target(?:s|ing|ed)?|pressur(?:es|ing|ed))\b/gi;
    for(const match of literal.matchAll(relationWords)) {
        if(negatedConcept(literal.slice(0, match.index))) continue;
        // Skip noun uses: "under your knight's eye", "the only guard", "a target on a3".
        const relWord = match[0].toLowerCase();
        if(relWord === 'eye' && /(?:'s|’s|\b(?:an?|the|your|their|his|her|its|my|our|one|close|sharp|careful|watchful))\s+$/i.test(literal.slice(0, match.index))) continue;
        if(relWord === 'guard' && /\b(?:an?|the|only|sole|one|main|last|extra|second|other|real|lone)\s+$/i.test(literal.slice(0, match.index))) continue;
        if(relWord === 'target' && /\b(?:an?|the|your|their|this|that|easy|soft|free|real|weak|main|good|nice|juicy|primary|extra)\s+$/i.test(literal.slice(0, match.index))) continue;
        const end = match.index + match[0].length;
        let tail = literal.slice(end).split(/[.!?;]|\b(?:but|while|whereas)\b|,\s+(?:so\b|(?:and\s+)?(?:with\s+|now\s+|then\s+)?(?:your|their|white|black|the|it|they|you)\b)/i)[0];
        const nextVerb = [...tail.matchAll(relationWords)][0];
        if(nextVerb) {
            const clause = [...tail.slice(0, nextVerb.index).matchAll(/(?:,\s*(?:and|so)?\s*|\band\s+)(?=(?:the|your|white|black|it|they|you)\b)/gi)].at(-1);
            tail = tail.slice(0, clause ? clause.index : nextVerb.index);
        }
        const targets = [
            ...[...tail.matchAll(/\b[a-h][1-8]\b/g)].map(target => ({ square: target[0], index: target.index })),
            ...model.results.filter(result => result.index >= offset + end && result.index < offset + end + tail.length
                && result.status === 'resolved').flatMap(result => result.entities.map(entity =>
                    ({ square: entity.square, index: result.index - offset - end })))
        ];
        const position = at(match.index);
        const facts = model.facts(position.fen);
        let relations;
        if(/^\s+by\b/i.test(tail)) {
            const bound = position.bind(match.index, end);
            const namedSquare = literal.slice(0, match.index).match(/\b([a-h][1-8])\s+(?:(?:is|are|also|well|still)\s+)*$/i)?.[1];
            const victims = namedSquare ? [namedSquare] : bound?.status === 'resolved' ? bound.entities.map(entity => entity.square) : [];
            relations = victims.flatMap(target => targets.filter(source => {
                const piece = facts.board.get(source.square), victim = facts.board.get(target);
                return piece && victim && (piece.color === victim.color) !== /^attack/i.test(match[0])
                    && facts.attackers(target, piece.color).includes(source.square);
            }).map(source => [source.square, target]));
        } else {
            const posBoard = position.fen.split(' ')[0];
            relations = targets
                .filter(target => at(end + target.index).fen.split(' ')[0] === posBoard)
                .flatMap(target => squareRelations(target.square, end + target.index))
                .filter(([from]) => Boolean(facts.board.get(from)));
            if(/\b(?:it|them|each other|one another)\b/i.test(tail)) {
                const prior = model.prior(offset + match.index, position.branch);
                const actor = facts.board.get(position.actor);
                if(actor && /\b(?:each other|one another)\b/i.test(tail)) {
                    const peers = prior.slice(-2).flatMap(result => result.entities);
                    relations.push(...peers.flatMap(source => peers.filter(target => target.square !== source.square
                        && facts.attackers(target.square, source.color).includes(source.square)).map(target => [source.square, target.square])));
                } else if(actor) {
                    const target = prior.findLast(result => result.entities.length === 1
                        && result.entities[0].square !== position.actor
                        && (result.entities[0].color !== actor.color) === /^(?:attack|hit|target|eye|pressur)/i.test(match[0]))?.entities[0];
                    if(target && facts.attackers(target.square, actor.color).includes(position.actor))
                        relations.push([position.actor, target.square]);
                }
            }
        }
        const unique = relations.filter((pair, index) => relations.findIndex(other => other[0] === pair[0] && other[1] === pair[1]) === index);
        if(unique.length) cues.push({ index: match.index, end, references: { ...empty(),
            squares: [...new Set(unique.flat())], relations: unique } });
    }
    // Plans and threats join the line moves, so "threatens Qd8#" or "trading rooks with Rxe8+" can point at them.
    const ideas = allPlans.map(plan => {
        const beforeFen = new Chess(plan.beforeFen).turn() === plan.color ? plan.beforeFen : withTurn(plan.beforeFen, plan.color);
        const board = new Chess(beforeFen);
        let move = null;
        try { move = board.move({ from: plan.from, to: plan.to, promotion: 'q' }); } catch {}
        return move && { ...plan, index: plan.index - offset, end: plan.end - offset, san: move.san, captured: move.captured,
            beforeFen, fen: board.fen(), plan: true, threat: /threat/i.test(context.slice(0, plan.index).split(/[.!?]\s+/).at(-1)) };
    }).filter(Boolean);
    const moves = [...frames.map(frame => ({ ...frame, index: frame.index - offset, end: frame.end - offset })), ...ideas]
        .sort((a, b) => a.index - b.index);
    for(const cue of [...pieceCues(literal, at), ...conceptCues(literal, at, moves, options), ...tradeCues(literal, at, moves), ...mechanismCues(literal, at, moves)]) {
        const relations = cue.references.square ? squareRelations(cue.references.square, cue.index) : [];
        cues.push({ ...cue, references: { ...empty(), ...cue.references, relations: [...(cue.references.relations || []), ...relations] } });
    }
    for(const match of literal.matchAll(/\b(?:it|that piece)\b(?=\s+(?:also\s+)?(?:attacks?|controls?|guards?|protects?|defends?|supports?|blocks?|develops?)\b)/gi)) {
        const position = at(match.index);
        const previous = model.prior(offset + match.index, position.branch).at(-1);
        const ids = previous?.entities.map(entity => entity.id) || [];
        const square = [...model.entities(position.fen)].find(([, id]) => ids.includes(id))?.[0];
        if(square && ids.length === 1) cues.push({ index: match.index, end: match.index + match[0].length,
            references: { ...empty(), squares: [square] } });
    }
    const regions = /\b(?:[a-h][1-8][- ](?:bishop|queen|rook|knight|king|pawn)(?:'s)? diagonals?|(?:bishop|queen)(?: on [a-h][1-8])?'s diagonals?|queen[ -]?side|king[ -]?side|(?:extended |broad )?cent(?:er|re|ral)|(?:[a-h]-(?:,\s*|\s+(?:and|or)\s+))+[a-h][- ]files?|(?:(?:(?:half[- ]|semi[- ])?open )?(?:a-|[b-h][- ])files?|file [a-h])|(?:[1-8](?:st|nd|rd|th)?[- ]rank|rank [1-8])|(?:light|dark)[- ]squares?|back rank|[a-h][1-8]-[a-h][1-8](?: diagonal)?|(?:(?:long|light[- ]squared?|dark[- ]squared?) )?diagonals?(?: for (?:the |your )?(?:[a-h][1-8][- ](?:bishop|queen)|(?:bishop|queen) (?:on|from) [a-h][1-8]))?|king safety|secur\w* (?:the |your )?king|king (?:safe|expos\w*|shelter)|castling|(?:un)?develop\w*(?: (?:(?:the|your|own|white|black|opponent's) )?(?:knights?|bishops?|minor pieces?))?|active (?:piece|bishop|knight)|piece activity|connect\w* (?:the )?rooks|rook (?:coordination|battery)|doubl\w* (?:the )?rooks|pawn structure|connected pawns|outpost|blockad\w*\s+(?:(?:the\s+)?(?:pawn\s+on\s+|square\s+)?)?[a-h][1-8]|space advantage)\b/gi;
    for(const match of [...literal.matchAll(regions), ...literal.matchAll(/\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth)[- ]rank\b/gi)]) {
        if(negatedConcept(literal.slice(0, match.index))) continue;
        // "castling queenside" or "clearing the kingside for your castle" names castling, not a 32-square wing region.
        const nearCastle = /\bcastl(?:e[ds]?|ing)\b/i.test(literal.slice(Math.max(0, match.index - 28), Math.min(literal.length, match.index + match[0].length + 28)));
        if(/^(?:queen|king)[ -]?side$/i.test(match[0]) && nearCastle) continue;
        // Don't paint a second "King shelter" region on e1 when conceptCues already drew the castling arrows.
        if(/^castling$/i.test(match[0]) && cues.some(cue => cue.index <= match.index && cue.end >= match.index + match[0].length
            && cue.references.regions.some(region => /^Castle /i.test(region.label)))) continue;
        // Don't paint "King shelter" around a castled king when the clause is about preventing/denying castling.
        const clausePrefix = literal.slice(0, match.index).split(/[.!?;]/).at(-1) || '';
        const clauseTail = literal.slice(match.index).split(/[.!?;]/)[0] || '';
        const fullClause = clausePrefix + clauseTail;
        if(/^castling$/i.test(match[0]) && (
            /\b(?:prevent\w*|stop\w*|block\w*|den(?:y|ies|ied|ying)|ruin\w*|forfeit\w*|lose\w*|avoid\w*|don't|do\s+not|can't|cannot|never|delay\w*|without|keep\w*\s+(?:their|the|his|her|opponent(?:'s)?|black(?:'s)?|white(?:'s)?)\s+king)\b/i.test(clausePrefix)
            || /\bcastl\w*\s+rights\b/i.test(clauseTail)
        )) continue;
        // Don't duplicate an Outpost region that conceptCues already drew on the same span.
        if(/^outpost$/i.test(match[0]) && cues.some(cue => cue.index <= match.index && cue.end >= match.index + match[0].length
            && cue.references.regions.some(region => /^Outpost$/i.test(region.label)))) continue;
        const position = at(match.index);
        position.color = clauseSide(literal, match.index, position.root) || position.subject || position.root || position.color;
        // Context-aware "center": when a clause talks about an uncastled/stuck/trapped king in the center
        // (not an endgame king march toward d4-e5), highlight the horizontal home-rank king band instead of d4-e5.
        if(/^cent(?:er|re|ral)$/i.test(match[0])) {
            const isKingActiveMarch = /\b(?:move|bring|walk|march|activate|centraliz(?:e|ing)|step|run|send)\s+(?:(?:your|the|their|white's|black's)\s+)?king\b[^.!?;]{0,36}\b(?:toward|to|into)\s+the\s+cent(?:er|re)\b|\b(?:king\s+centralization|centralized\s+king|active\s+king)\b/i.test(fullClause);
            const isKingInCenter = !isKingActiveMarch && /\b(?:king\b[^.!?;]{0,36}\b(?:in|out\s+of)\s+the\s+cent(?:er|re)|(?:keep(?:ing)?|leav(?:e|ing)|trap(?:ped|ping)?|caught|stuck|stranded)\b[^.!?;]{0,24}\bking\b[^.!?;]{0,28}\bcent(?:er|re)|uncastled\s+king)\b/i.test(fullClause);
            if(isKingInCenter) {
                const board = new Chess(position.fen);
                const rootSide = position.root || position.color || 'w';
                const oppSide = rootSide === 'w' ? 'b' : 'w';
                const preferredSide = /\bwhite(?:'s)?\s+(?:uncastled\s+|exposed\s+)?king\b/i.test(fullClause) ? 'w'
                    : /\bblack(?:'s)?\s+(?:uncastled\s+|exposed\s+)?king\b/i.test(fullClause) ? 'b'
                    : /\b(?:their|opponent(?:'s)?|enemy)\s+(?:uncastled\s+|exposed\s+)?king\b/i.test(fullClause) ? oppSide
                    : /\b(?:your|my)\s+(?:uncastled\s+|exposed\s+)?king\b/i.test(fullClause) ? rootSide
                    : position.color || rootSide;
                const findKing = side => {
                    const grid = board.board();
                    for(let r = 0; r < 8; r++) for(let c = 0; c < 8; c++) {
                        if(grid[r][c]?.type === 'k' && grid[r][c].color === side) return `${'abcdefgh'[c]}${8 - r}`;
                    }
                    return null;
                };
                let targetKing = null;
                for(const side of [preferredSide, preferredSide === 'w' ? 'b' : 'w']) {
                    const ksq = findKing(side);
                    if(!ksq) continue;
                    const rank = Number(ksq[1]);
                    if((side === 'w' ? rank <= 2 : rank >= 7) && 'cdef'.includes(ksq[0])) {
                        targetKing = { sq: ksq, rank };
                        break;
                    }
                }
                if(targetKing) {
                    const band = ['c', 'd', 'e', 'f'].map(f => `${f}${targetKing.rank}`);
                    cues.push({ index: match.index, end: match.index + match[0].length,
                        references: { ...empty(), regions: [{ label: 'King in center', squares: band, anchor: `d${targetKing.rank}`, color: '#ffa94d' }] } });
                    continue;
                }
            }
        }
        // Context-aware Kingside / Queenside: avoid flooding all 32 squares over an already-focused king safety zone
        // or named wing pawns, and scope to the side's 16-square quadrant when an owner is named.
        let quadrantSide = null;
        if(/^(?:queen|king)[ -]?side$/i.test(match[0])) {
            if(/\b(?:king safety|exposed king|king shelter|king(?:'s)? cover)\b/i.test(fullClause)) continue;
            if(/^\s+pawns?(?!\s+(?:majority|storm|chain|structure))\b/i.test(literal.slice(match.index + match[0].length))) continue;
            const rootSide = position.root || position.color || 'w';
            const oppSide = rootSide === 'w' ? 'b' : 'w';
            if(/\bwhite(?:'s)?\s+(?:remaining\s+|weak\s+|exposed\s+)?(?:king|queen)[ -]?side\b/i.test(fullClause)) quadrantSide = 'w';
            else if(/\bblack(?:'s)?\s+(?:remaining\s+|weak\s+|exposed\s+)?(?:king|queen)[ -]?side\b/i.test(fullClause)) quadrantSide = 'b';
            else if(/\b(?:their|opponent(?:'s)?|enemy)\s+(?:remaining\s+|weak\s+|exposed\s+)?(?:king|queen)[ -]?side\b/i.test(fullClause)) quadrantSide = oppSide;
            else if(/\b(?:your|my|own)\s+(?:remaining\s+|weak\s+|exposed\s+)?(?:king|queen)[ -]?side\b/i.test(fullClause)) quadrantSide = rootSide;
        }
        if(/^(?:king safety|secur\w* (?:the |your )?king|king (?:safe|expos\w*|shelter)|castling)$/i.test(match[0])) {
            const rootSide = position.root || position.color || 'w';
            const oppSide = rootSide === 'w' ? 'b' : 'w';
            if(/\b(?:them|their|opponent(?:'s)?|enemy)\b/i.test(clausePrefix) && !/\b(?:your|you|my)\s+(?:own\s+)?(?:king|castl)/i.test(clausePrefix)) {
                position.color = oppSide;
            }
        }
        if(/develop/i.test(match[0])) {
            const bound = position.bind(match.index, match.index + match[0].length);
            if(bound && bound.status !== 'resolved') continue;
            if(bound) {
                if(new Set(bound.entities.map(piece => piece.color)).size !== 1) continue;
                position.fen = bound.fen;
                position.color = bound.entities[0].color;
                position.focus = bound.entities.length === 1 ? bound.entities[0].square : null;
            }
            const type = match[0].match(/\b(knight|bishop)s?\b/i)?.[1];
            const singular = type && !new RegExp(type + 's\\b', 'i').test(match[0]);
            const board = new Chess(position.fen);
            const kind = type === 'knight' ? 'n' : type ? 'b' : null;
            if(kind && (board.get(position.focus)?.type !== kind || board.get(position.focus)?.color !== position.color)) {
                if(/^develop(?:s|ed|ing)\b/i.test(match[0])) continue;
                const candidates = board.board().flat().filter(piece => piece?.type === kind && piece.color === position.color
                    && piece.square[1] === (position.color === 'w' ? '1' : '8'));
                position.focus = candidates.length === 1 ? candidates[0].square : null;
                if(singular && !position.focus) continue;
            }
            const next = frames.find(frame => frame.index >= offset + match.index + match[0].length
                && /^\s+(?:with\s+)?$/.test(context.slice(offset + match.index + match[0].length, frame.index)));
            if(next) {
                position.fen = next.beforeFen;
                position.focus = next.from;
                position.color = new Chess(next.beforeFen).turn();
            } else {
                const named = text.slice(0, match.index).match(/\b(?:bishop|knight) on ([a-h][1-8])\s+(?:(?:is|remains?|still|and)\s+)*$/i);
                if(named) {
                    position.focus = named[1];
                    position.color = new Chess(position.fen).get(position.focus)?.color || position.color;
                } else if(/^development$/i.test(match[0])) position.focus = null;
            }
        }
        if(/diagonal/i.test(match[0])) {
            const named = match[0].match(/\b([a-h][1-8])[- ](?:bishop|queen|rook|knight|king|pawn)\b|\b(?:on|from) ([a-h][1-8])\b/i);
            if(named) position.focus = named[1] || named[2];
            else if(!['b', 'q'].includes(new Chess(position.fen).get(position.focus)?.type)) position.focus = null;
        }
        const both = /castl/i.test(match[0]) && /\bboth sides\b/i.test(literal.slice(match.index).split(/[.!?;]/)[0]);
        const regions = both ? ['w', 'b'].flatMap(color => boardRegions(match[0], position.fen, { ...position, color, quadrantSide }))
            : boardRegions(match[0], position.fen, { ...position, quadrantSide });
        if(!regions.length) continue;
        cues.push({ index: match.index, end: match.index + match[0].length,
            references: { ...empty(), regions } });
    }
    for(const cue of strategicCues(literal, at, moves, cues, options))
        cues.push({ ...cue, references: { ...empty(), ...cue.references } });
    for(let index = cues.length - 1; index >= 0; index--)
        if(at(cues[index].index).abstract) cues.splice(index, 1);
    for(const span of model.definitions) {
        if(!span.mention || span.mention.index < offset || !hasDemo(span.term)) continue;
        const shown = demo(span.term);
        if(shown) cues.push({ index: span.mention.index - offset,
            end: (span.mention.end > span.mention.index ? span.mention.end : span.end) - offset,
            references: { ...empty(), ...shown.references }, positionFen: shown.finalFen,
            demo: { id: `D:${demoId(span.term)}`, fact: { term: span.term } } });
    }
    for(const mention of glossaryMentions(text)) {
        if(!hasDemo(mention.term) || negatedConcept(literal.slice(0, mention.index))) continue;
        if(at(mention.index).abstract) continue;
        const prefix = literal.slice(0, mention.index).split(/[.!?;]\s+/).at(-1);
        const tail = literal.slice(mention.end);
        const definition = /(?:^|\b)(?:an?|the)\s+$/i.test(prefix)
            && /^\s+(?:is|means|happens|occurs|involves|describes)\b/i.test(tail)
            || /(?:^|\b)in\s+(?:an?|the)\s+$/i.test(prefix);
        if(!definition || cues.some(cue => cue.index < mention.end && cue.end > mention.index
            && (cue.references.regions.length || cue.references.relations.length))) continue;
        const shown = demo(mention.term);
        if(shown) cues.push({ index: mention.index, end: mention.end, references: { ...empty(), ...shown.references },
            positionFen: shown.finalFen, demo: { id: `D:${demoId(mention.term)}`, fact: { term: mention.term } } });
    }
    const merged = [];
    for(const cue of cues.sort((a, b) => a.index - b.index || b.end - a.end)) {
        const previous = merged.at(-1);
        if(!previous || previous.end <= cue.index) {
            merged.push(cue);
            continue;
        }
        // A piece phrase can overlap a tactic or pawn feature. Keep both visuals at one speech mark.
        previous.end = Math.max(previous.end, cue.end);
        previous.references = unionReferences(previous.references, cue.references);
        previous.positionFen ||= cue.positionFen;
        previous.demo ||= cue.demo;
    }
    for(const cue of merged) {
        const position = at(cue.index);
        cue.positionFen ||= cue.references.frames[0]?.beforeFen || cue.references.plans[0]?.beforeFen || position.fen;
        cue.branch = cue.references.frames[0]?.branch || position.branch;
        if(cue.references.relations.length) {
            const cueFacts = model.facts(cue.positionFen);
            cue.references.relations = cue.references.relations.filter(([from]) => Boolean(cueFacts.board.get(from)));
        }
    }
    const mentions = [
        ...model.results.filter(result => result.index >= offset).map(result => ({ ...result, kind: 'piece', index: result.index - offset, end: result.end - offset })),
        ...moveMentions(text).map(mention => {
            const frame = frames.find(frame => frame.index === mention.index + offset);
            const plan = plans.find(plan => plan.index === mention.index);
            return { ...mention, kind: 'move', status: frame || plan ? 'resolved' : 'unsupported', frame, plan };
        }),
        ...glossaryMentions(text).map(mention => ({ ...mention, kind: 'concept',
            status: negatedConcept(literal.slice(0, mention.index)) ? 'not board-specific'
                : merged.some(cue => cue.index < mention.end && cue.end > mention.index
                    && !cue.demo && (cue.references.regions.length || cue.references.relations.length)) ? 'resolved'
                    : hasDemo(mention.term) ? 'demonstration' : 'unsupported' }))
    ];
    return { text, fen, frames, cues: merged, mentions };
}

export function teachingCues(text, fen, context = text, options = {}) {
    return (options.compiled || compileTeaching(text, fen, context, options)).cues;
}

export function teachingPreview(compiled, cue, fen) {
    if(!cue?.positionFen || cue.positionFen.split(' ')[0] === fen.split(' ')[0]) return null;
    const move = cue.references.frames?.[0];
    if(move) {
        const index = compiled.frames.findIndex(frame => frame.index === move.index);
        if(index >= 0) return { frames: compiled.frames, index, before: true };
    }
    const index = compiled.frames.findLastIndex(frame => frame.fen.split(' ')[0] === cue.positionFen.split(' ')[0]);
    if(index >= 0) return { frames: compiled.frames, index, before: false };
    // An idea or a historical feature can have a valid board without a full spoken line.
    return { frames: [{ fen: cue.positionFen, san: cue.demo ? `Example: ${cue.demo.fact.term}` : 'Position being discussed',
        branch: cue.branch }], index: 0, before: false };
}

// A word or two stranded between highlights reads and sounds odd alone, so it joins the phrase it leads into.
// Move numbers and articles always travel with the move or piece they introduce.
const leadWords = 'by|to|of|on|in|at|for|with|from|against|into|onto|towards?|behind|through|over|under|beside|near|via|along|across|around|between|among|without|within|past|beyond|after|before|than|toward';
const trailingLead = new RegExp(`\\s((?:(?:next|close|right|straight|away)\\s+)?(?:by|to|of|with|from|for|at|into|onto|towards?|against|via|between|among|than|and|or|but|nor|the|an?|your|their|his|her|its|my|our|this|that|these|those)(?:\\s+(?:the|an?|your|their|his|her|its|my|our|own|this|that|these|those))*)$`, 'i');
export function bridgeLoneWords(text, cues) {
    let end = 0;
    for(const cue of cues.sort((a, b) => a.index - b.index)) {
        let start = Math.max(end, cue.index);
        start -= text.slice(end, start).match(/(?:^|\s)(\d{1,3}\.(?:\.\.)?\s*)$/)?.[1].length || 0;
        start -= text.slice(end, start).match(/(?:^|\s)((?:(?:the|an?|your|their|his|her|its|my|our|this|these|those|both|each|enemy|white['’]s|black['’]s|opponent['’]s|own)\s+){1,2})$/i)?.[1].length || 0;
        // A preposition belongs to the phrase it introduces. Ending a clip on "by" or "to" also lets the voice swallow it.
        start -= text.slice(end, start).match(new RegExp(`(?:^|\\s)((?:(?:next|close|right|straight|away)\\s+)?(?:${leadWords})\\s+)$`, 'i'))?.[1].length || 0;
        const gap = text.slice(end, start);
        const pieces = gap.split(/[,;:!?()"“”—–]|\.(?=\s)/);
        const tail = pieces.at(-1);
        const words = tail.trim().split(/\s+/).filter(Boolean);
        // A sentence may open with its own subject and verb. Mid-sentence, a short run belongs to what follows.
        const sentenceStart = pieces.length === 1 ? end === 0 : /[.!?]["”)]*\s*$/.test(gap.slice(0, gap.length - tail.length));
        if(words.length && words.length <= (sentenceStart ? 1 : 2) && words.every(word => /^[\p{L}'’-]+$/u.test(word)))
            start -= tail.length - tail.search(/\S/);
        if(start < cue.index) {
            const lead = text.slice(start, cue.index);
            if(cue.spoken) cue.spoken = lead + (/\s$/.test(lead) ? '' : ' ') + cue.spoken;
            cue.index = start;
        }
        end = Math.max(end, cue.end);
    }
    return cues;
}

function unionReferences(first, second) {
    if(!first || !second) return first || second;
    const union = { ...first };
    for(const key of ['squares', 'moves', 'plans', 'regions', 'relations', 'frames']) {
        const values = [...first[key] || [], ...second[key] || []];
        union[key] = values.filter((value, index) => values.findIndex(other => JSON.stringify(other) === JSON.stringify(value)) === index);
    }
    return union;
}

// A move number's dot ("1. e4") does not end a sentence.
const sentenceBreak = /(?<!(?:^|\s)\d{1,3}\.*)[.!?…]+["”’)]*(?=\s|$)/g;
const ABBREV_END_RX = /\b(?:e\.g|i\.e|vs|mr|mrs|ms|dr|prof|st|etc|approx|no|fig|vol|ch|p|pp)\.$/i;

export function splitTeachingSentences(text) {
    const raw = String(text || '');
    if(!raw.trim()) return [];
    const sentences = [];
    let start = 0;
    const pushSpan = end => {
        const slice = raw.slice(start, end);
        const lead = slice.search(/\S/);
        if(lead < 0) { start = end; return; }
        const trimmed = slice.trim();
        if(trimmed) {
            const absStart = start + lead;
            sentences.push({ text: trimmed, index: absStart, end: absStart + trimmed.length });
        }
        start = end;
    };
    for(const match of raw.matchAll(sentenceBreak)) {
        const end = match.index + match[0].length;
        const before = raw.slice(start, end);
        const token = match[0];
        // Never break on abbreviations ("e.g.", "vs.", "Dr."), decimals ("1.5"), or Black-move ellipses ("...d5").
        if(ABBREV_END_RX.test(before)) continue;
        if(token === '.' && /\d$/.test(raw.slice(0, match.index)) && /^\d/.test(raw.slice(end))) continue;
        if(/^\.\.\.$/.test(token) && /^\s*(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/i.test(raw.slice(end))) continue;
        // Require whitespace, newline, or end-of-string after the break (avoid breaking inside URLs or SANs).
        if(end < raw.length && !/[\s\n]/.test(raw[end])) continue;
        pushSpan(end);
    }
    if(start < raw.length) pushSpan(raw.length);
    return sentences;
}

function sentenceStart(text, index) {
    let start = 0;
    for(const match of text.slice(0, index).matchAll(sentenceBreak)) start = match.index + match[0].length;
    return start + text.slice(start, index).search(/\S|$/);
}

// Each highlight starts its own voice clip, so "That trades" then "bishops and leaves..." sounds
// chopped up and the voice swallows the first word. A highlight covers its whole sentence, and every
// highlight in that sentence joins it. Examples and other boards keep their own cue.
export function joinSentenceCues(text, cues) {
    const joined = [];
    for(const cue of cues.sort((a, b) => a.index - b.index)) {
        const previous = joined.at(-1);
        const start = sentenceStart(text, cue.index);
        const gap = previous ? text.slice(previous.end, cue.index) : '';
        const sameSentence = previous && previous.end > start;
        const prevHasFrame = Boolean(previous?.references?.frames?.length);
        const cueHasFrame = Boolean(cue.references?.frames?.length);
        const distinctMoveBoard = prevHasFrame && cueHasFrame
            && (previous.branch !== cue.branch
                || previous.positionFen && cue.positionFen && previous.positionFen.split(' ')[0] !== cue.positionFen.split(' ')[0]);
        // Preserve distinct board transitions (e.g. a move arrow on beforeFen and its consequence on afterFen).
        const sameBoard = !distinctMoveBoard && (!previous?.positionFen || !cue.positionFen
            || previous.positionFen.split(' ')[0] === cue.positionFen.split(' ')[0]);
        if(!sameSentence || previous.demo || cue.demo || !sameBoard) {
            if(!sameSentence && start < cue.index) {
                const lead = text.slice(start, cue.index);
                if(cue.spoken) cue.spoken = lead + cue.spoken;
                cue.index = start;
            }
            joined.push(cue);
            continue;
        }
        if(previous.spoken || cue.spoken)
            previous.spoken = (previous.spoken || text.slice(previous.index, previous.end)) + gap + (cue.spoken || text.slice(cue.index, cue.end));
        previous.end = cue.end;
        previous.references = unionReferences(previous.references, cue.references);
        previous.positionFen ||= cue.positionFen;
        previous.definition ||= cue.definition;
        previous.status ||= cue.status;
    }
    return joined;
}

// Neural speech does not expose word timestamps. Split at references so their real
// audio start, not an estimated fraction of a sentence, triggers each cue.
export function narrationParts(text, fen, context = text, options) {
    const cues = teachingCues(text, fen, context, options).map(cue => ({ ...cue }));
    // Pronunciation does not require inventing a legal source square for an unresolved move.
    for(const mention of moveMentions(text)) {
        if(typeof mention.input !== 'string') continue;
        const existing = cues.find(cue => cue.index < mention.end && cue.end > mention.index);
        if(existing?.spoken) continue;
        const spoken = speakSan(mention.input);
        if(existing) {
            existing.index = Math.min(existing.index, mention.index);
            existing.end = Math.max(existing.end, mention.end);
            existing.spoken = spoken;
        } else cues.push({ ...mention, spoken, references: null });
    }
    let prevEnd = 0;
    for(const cue of cues.sort((a, b) => a.index - b.index)) {
        if(cue.spoken) {
            // Bare Black-move ellipsis ("...d5", "...Nbd7") is notation, not spoken words.
            const beforeSlice = text.slice(prevEnd, cue.index);
            const ellipsis = beforeSlice.match(/(?:^|[\s([“"']|(?<=[A-Za-z0-9]))((?:\.\.\.|…)\s*)$/);
            if(ellipsis && !/\d(?:\.\.\.|…)\s*$/.test(beforeSlice)) {
                const fused = /[A-Za-z0-9]$/.test(beforeSlice.slice(0, beforeSlice.length - ellipsis[1].length));
                cue.index -= ellipsis[1].length;
                if(fused) cue.spoken = ' ' + cue.spoken;
            }
            // Contextual castling grammar via shared formatting helper.
            const beforeCue = text.slice(Math.max(0, cue.index - 28), cue.index);
            const afterCue = text.slice(cue.end, cue.end + 28);
            cue.spoken = contextualCastleSpeech(cue.spoken, beforeCue, afterCue);
            // Avoid "Bishop takes B 5, check, check", "Rook takes C 1, check checkmate threat", or double promotion wording when prose already mentions it.
            const before = text.slice(Math.max(0, cue.index - 45), cue.index);
            const rest = text.slice(cue.end).split(/[.!?;]/)[0];
            if(/,\s*promotes to (?:Queen|Rook|Bishop|Knight)/i.test(cue.spoken)
                && hasRedundantPromotionContext(before, rest))
                cue.spoken = cue.spoken.replace(/,\s*promotes to (?:Queen|Rook|Bishop|Knight)/i, '');
            if(/,\s*checkmate$/i.test(cue.spoken)
                && (hasRedundantCheckOrMateContext(before, rest, 'checkmate')
                    || /\b(?:with|gives?|giving|delivers?|delivering|is)\s+(?:check)?mate\b/i.test(rest)))
                cue.spoken = cue.spoken.replace(/,\s*checkmate$/i, '');
            else if(/,\s*check$/i.test(cue.spoken)
                && (hasRedundantCheckOrMateContext(before, rest, 'check')
                    || /\b(?:with|gives?|giving|delivers?|delivering|is)\s+(?:check|checkmate|mate)\b/i.test(rest)))
                cue.spoken = cue.spoken.replace(/,\s*check$/i, '');
        }
        prevEnd = Math.max(prevEnd, cue.end);
    }
    const parts = [];
    let end = 0;
    for(const cue of joinSentenceCues(text, bridgeLoneWords(text, cues))) {
        if(cue.index > end) {
            const prefix = text.slice(end, cue.index);
            if(parts.length) parts.at(-1).text += prefix;
            else if(prefix.trim()) parts.push({ text: prefix, cue: null });
        }
        parts.push({ text: cue.spoken || text.slice(cue.index, cue.end), cue: cue.references ? cue : null });
        end = cue.end;
    }
    if(end < text.length) {
        if(parts.length) parts.at(-1).text += text.slice(end);
        else parts.push({ text, cue: null });
    }
    return parts.map(part => ({ ...part, text: part.text.replace(/\s*\(plan\)/gi, '') }))
        .filter(part => part.text.trim());
}

// A cue starts after a short audible breath, including inside an explanatory aside.
export function narrationPhrases(text, fen, context = text, options) {
    let spoken = '';
    const marks = [];
    for(const part of narrationParts(text, fen, context, options)) {
        if(part.cue) {
            // Keep a clause's short subject with its verb instead of synthesizing "it" alone.
            const subject = spoken.match(/(?:^|[.!?;,]\s*)((?:it|they|he|she|this|that|these|those)(?:['’](?:s|re))?\s+(?:(?:also|still|now|just|already|then)\s+)*)$/i);
            const at = subject ? spoken.length - subject[1].length : spoken.length;
            marks.push({ at, cue: part.cue });
        }
        spoken += spokenFileNames(spokenAppName(part.text));
    }

    const wordCount = chunk => (chunk.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    const breaks = new Map([[0, 0], [spoken.length, 0]]);
    // Never break a clip mid-sentence on the same board, or inside verb-object, subject-verb, or unpunctuated conjunction-argument spans.
    const tightPreposition = /^\s*(?:of|at|with|back|to|for|by|from|on|in|into|onto|off|over|under|out)\b/i;
    const participleLead = /^\s*(?:checking|hitting|attacking|forking|pinning|winning|losing|taking|capturing|guarding|defending|protecting|supporting|covering|threatening|opening|closing|leaving|giving|forcing|creating|stopping|blocking|reaching|clearing|freeing|chasing|kicking|pushing|driving)\b/i;
    const shortConditionalLead = /(?:^|[.!?…]["”’)]*\s+)(?:if|when|once|after)\s+(?:\S+\s+){1,6}[^.!?]*,\s*$/i;
    const bareSanSubject = /(?:^|[.!?…]["”’)]*\s+)(?:(?:your|their|the|this|that|playing|with|after)\s+)?(?:(?:king|queen|rook|bishop|knight|pawn)\s+)?(?:[A-H]\s+takes\s+[A-H]\s+[1-8]|[A-H]\s+[1-8]|(?:king|queen|rook|bishop|knight)\s+(?:to|takes)\s+[A-H]{1,2}\s+[1-8]|(?:castle\s+(?:kingside|queenside)|castling\s+(?:kingside|queenside)|(?:kingside|queenside)\s+castle))\s*$/i;
    const clausePunct = /[,;:—–]\s*$/;
    let activeFen = fen.split(' ')[0];
    let activeDemo = false;
    for(const mark of marks) {
        const before = spoken.slice(0, mark.at), after = spoken.slice(mark.at);
        const atSentenceStart = mark.at === 0 || /[.!?…]["”’)]*\s*$/.test(before);
        const markFen = mark.cue?.positionFen?.split(' ')[0] || fen.split(' ')[0];
        const markDemo = Boolean(mark.cue?.demo);
        if(atSentenceStart) {
            breaks.set(mark.at, 180);
            activeFen = markFen;
            activeDemo = markDemo;
            continue;
        }
        // Only split mid-sentence at a genuine board/demo transition AND at a clean clause boundary (never mid-phrase, before a participle modifier, after a short conditional lead, or same-board).
        const boardTransition = markFen !== activeFen || markDemo !== activeDemo;
        if(!boardTransition || tightPreposition.test(after) || participleLead.test(after) || shortConditionalLead.test(before) || bareSanSubject.test(before) || !markDemo && !clausePunct.test(before)) continue;
        breaks.set(mark.at, 180);
        activeFen = markFen;
        activeDemo = markDemo;
    }
    // Only pause around substantive parenthetical asides (>= 5 words), never short appositives like "(c7 and f6)".
    for(const match of spoken.matchAll(/\(([^()]*)\)/g)) {
        if(wordCount(match[1]) < 5) continue;
        breaks.set(match.index, Math.max(120, breaks.get(match.index) || 0));
        breaks.set(match.index + match[0].length, Math.max(120, breaks.get(match.index + match[0].length) || 0));
    }
    // Whole sentences are the default speech clip unit; do not chop same-board sentences at commas.
    for(const match of spoken.matchAll(/(?!(?<=(?:^|\s)\d{1,3}\.*)\.)[.!?…]+["”’)]*\s+/g)) {
        const end = match.index + match[0].length;
        if(!breaks.has(end)) breaks.set(end, 0);
    }
    // Only split an unusually long (>50-word) single span at a semicolon or strong clause comma near its middle.
    const splitLong = (from, to) => {
        const span = spoken.slice(from, to);
        if(wordCount(span) <= 50) return;
        const candidates = [
            ...[...span.matchAll(/;\s+/g)].map(m => ({ at: m.index + m[0].length, strong: true })),
            ...[...span.matchAll(/,\s+(?=(?:and|but|so|or|yet|because|while|though|although|which|where|if|when)\b)/gi)].map(m => ({ at: m.index + m[0].length, strong: true })),
            ...[...span.matchAll(/,\s+/g)].map(m => ({ at: m.index + m[0].length, strong: false }))
        ];
        const mid = span.length / 2;
        const pick = strong => candidates
            .filter(c => c.strong === strong && wordCount(span.slice(0, c.at)) >= 8 && wordCount(span.slice(c.at)) >= 8)
            .sort((a, b) => Math.abs(a.at - mid) - Math.abs(b.at - mid))[0];
        const chosen = pick(true) || pick(false);
        if(!chosen) return;
        const cut = from + chosen.at;
        if(!breaks.has(cut)) breaks.set(cut, 0);
        splitLong(from, cut);
        splitLong(cut, to);
    };
    const initialBounds = [...breaks.keys()].sort((a, b) => a - b);
    for(let i = 0; i < initialBounds.length - 1; i++) splitLong(initialBounds[i], initialBounds[i + 1]);
    const boundaries = [...breaks.keys()].sort((a, b) => a - b);
    const phrases = boundaries.slice(0, -1).map((from, index) => {
        const to = boundaries[index + 1];
        const raw = spoken.slice(from, to);
        return { text: raw.replace(/[()]/g, '').trim(), pauseBefore: breaks.get(from),
            marks: marks.filter(mark => mark.at >= from && mark.at < to).map(mark => ({ at: 0, cue: mark.cue })) };
    }).filter(phrase => phrase.text);
    // No clip may end on a word that leads into the next one. The voice tends to swallow it.
    for(let index = 0; index < phrases.length - 1; index++) {
        const lead = phrases[index].text.match(trailingLead);
        if(!lead || lead.index === 0) continue;
        phrases[index].text = phrases[index].text.slice(0, lead.index);
        phrases[index + 1].text = `${lead[1]} ${phrases[index + 1].text}`;
    }
    // A voice reading one or two bare words on their own sounds choppy, so short fragments ride with a neighbor.
    for(let index = 0; index < phrases.length && phrases.length > 1; index++) {
        const phrase = phrases[index];
        if(wordCount(phrase.text) > 2) continue;
        const previous = phrases[index - 1], next = phrases[index + 1];
        const endsSentence = /[.!?…]["”’)]*$/.test(phrase.text) && !/^\d+\.+$/.test(phrase.text);
        const prevEndsSentence = previous && /[.!?…]["”’)]*$/.test(previous.text);
        const commaTail = /,$/.test(phrase.text) && previous && !prevEndsSentence;
        const mergeBack = previous && (!next || commaTail || endsSentence && !prevEndsSentence);
        if(!mergeBack && next) {
            phrases[index + 1] = {
                text: `${phrase.text} ${next.text}`,
                pauseBefore: Math.max(phrase.pauseBefore || 0, next.pauseBefore || 0),
                marks: [...phrase.marks, ...next.marks]
            };
        } else {
            const at = previous.text.length + 1;
            Object.assign(previous, {
                text: `${previous.text} ${phrase.text}`,
                pauseBefore: Math.max(previous.pauseBefore || 0, phrase.pauseBefore || 0),
                marks: [...previous.marks, ...phrase.marks.map(mark => ({ ...mark, at: mark.at + at }))]
            });
        }
        phrases.splice(index--, 1);
    }
    return phrases;
}

