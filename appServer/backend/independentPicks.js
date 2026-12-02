import { app } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import path from 'path';
import vm from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'url';

// Books, personalities and Funneling reuse the web app's own modules.
const root = app.isPackaged ? path.join(process.resourcesPath, 'acas')
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const loadShared = relative => import(pathToFileURL(path.join(root, ...relative.split('/'))).href);
const load = loadShared;
const MAX_BOOK_BYTES = 1024 ** 3;
export const { legalRootMoves, legalBookMoves } = await load('app/assets/js/instance/enginePosition.js');
const { Chess } = await load('app/assets/engines/libraries/chessjs/chess.js');
const { moveArrowConfig } = await load('app/assets/js/misc/arrowStyle.js');
const { parseVariantMove, parseVariantFen } = await load('app/assets/js/misc/variantPosition.js');
const wide = app.isPackaged ? path.join(process.resourcesPath, 'screen-board', 'js', 'screenBoard', 'wideMoves.js')
    : path.join(root, 'app', 'assets', 'js', 'screenBoard', 'wideMoves.js');
const { screenVariant, wideRoots } = await import(pathToFileURL(wide).href);
export { screenVariant };

export function screenRoots(fen, variant) {
    if(variant === 'chess') {
        const board = new Chess(fen);
        const fields = fen.split(' ');
        fields[1] = fields[1] === 'w' ? 'b' : 'w';
        fields[3] = '-';
        const opposite = new Chess(fields.join(' '));
        // A hypothetical turn must not let an engine capture the other king.
        if(opposite.in_check()) return new Set();
        return new Set(board.moves({ verbose: true }).map(move => move.from + move.to + (move.promotion || '')));
    }
    const { rows, fields } = parseVariantFen(fen);
    return wideRoots(rows.flat().map(piece => piece || '.'), fields);
}

let shared, polyglot;
const modules = () => shared ??= Promise.all([load('tools/eloeye/hintSelection.js'),
    load('app/assets/js/personality/mistakes.js'), load('app/assets/js/personality/personality.js'),
    load('app/assets/js/misc/learningHints.js')])
    .then(([hints, mistakes, personality, learning]) => ({ filterHintMoves: learning.filterHintMoves, selectHintMove: hints.selectHintMove, moveCategory: mistakes.moveCategory,
        mistakeSelectionWeights: mistakes.mistakeSelectionWeights, rankPersonality: personality.rankPersonality,
        decodePersonality: personality.decodePersonality, hasPersonalityBias: personality.hasPersonalityBias }));
const WARNINGS = ['mistake', 'blunder', 'miss'];
// PolyglotBook.js is a classic browser script, so it runs in a closure to expose its class.
const polyglotBook = () => polyglot ??= readFile(path.join(root, 'app', 'assets', 'js', 'misc', 'PolyglotBook.js'), 'utf8')
    .then(source => vm.runInThisContext(`(() => {\n${source}\nreturn POLYGLOT_BOOK;\n})()`, { filename: 'PolyglotBook.js' }));

async function readLimited(file, limit) {
    if((await stat(file)).size > limit) throw new Error('The file is too large.');
    return readFile(file);
}

export async function loadBook(file) {
    let bytes = await readLimited(file, MAX_BOOK_BYTES);
    if(/\.epd$/i.test(file)) {
        const { default: EpdBook } = await load('app/assets/js/misc/EpdBook.js');
        return new EpdBook(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    }
    if(bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes, { maxOutputLength: MAX_BOOK_BYTES });
    const Book = await polyglotBook();
    return new Book(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

export async function loadPersonality(file) {
    const { decodePersonality } = await modules();
    const bytes = await readLimited(file, 16 * 1024 ** 2);
    return decodePersonality(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

export const bookCode = move => `${move.from}${move.to}${String(move.promotion || '').toLowerCase()}`;

function pickBook(books, random) {
    const weights = books.map(book => Math.max(0, Number(book.weight) || 0));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if(!total) return books[Math.floor(random() * books.length)];
    let roll = random() * total;
    return books.find((_, index) => (roll -= weights[index]) < 0) || books.at(-1);
}

// Returns the arrows to draw for the player: engine lines, book moves, or one funneled pick.
// `kept` is the earlier pick for this position, reused while it is still on offer.
// `lines` is null while Only top moves still waits for the search to finish.
export async function arrangeMoves({ lines, books, fen, settings, personality, kept, random = Math.random }) {
    const { selectHintMove, moveCategory, mistakeSelectionWeights, rankPersonality, hasPersonalityBias, filterHintMoves }
        = await modules();
    if(!lines && settings.funnel === 'all') return [];
    let ranked = lines ||= [];
    if(personality && lines.length > 1) {
        const candidates = lines.map(line => ({ code: line.code, cp: line.cp, mate: line.mate, source: line }));
        ranked = rankPersonality(personality, fen, candidates).map(candidate => candidate.source);
    }
    // Captures only and similar Move detail choices drop moves before Funneling picks, like in the GUI.
    // Categories still compare against the engine's real best line.
    const reveal = list => filterHintMoves(
        list.map(source => { const { from, to } = parseVariantMove(source.code); return { source, player: [from, to] }; }),
        { ...settings, detail: settings.hintDetail, playerColor: settings.playerColor ?? fen.split(' ')[1] }, fen)
        .map(move => ({ ...move.source, detail: move.hintDetail }));
    ranked = reveal(ranked);
    books = reveal(books);
    // Warning moves keep their warning colour wherever they rank, like in the GUI.
    const kindOf = (line, index) => {
        const category = moveCategory(lines[0], line);
        if(WARNINGS.includes(category) && settings[`mark${category[0].toUpperCase()}${category.slice(1)}Moves`] !== false)
            return category;
        return index ? 'secondary' : 'best';
    };
    if(settings.onlyShowWarningMoves) return ranked.map((line, index) => ({ ...line, kind: kindOf(line, index) }))
        .filter(line => WARNINGS.includes(line.kind)).slice(0, settings.suggestions).reverse();
    const plain = () => [...ranked.map((line, index) => ({ ...line, kind: kindOf(line, index) })),
        ...books.filter(book => !ranked.some(line => line.code === book.code)).map(book => ({ ...book, kind: 'book' }))];
    if(settings.funnel === 'off') return plain();

    const offered = new Set([...books.map(book => book.code),
        ...settings.funnel === 'all' ? ranked.map(line => line.code) : []]);
    if(kept && offered.has(kept.code)) return [kept];
    if(books.length && (settings.funnel === 'books' || settings.preferBook || !ranked.length || random() < 0.5))
        return [{ ...pickBook(books, random), kind: 'book' }];
    if(settings.funnel === 'books') return plain();
    if(!ranked.length) return [];

    // Following habits swaps the percentages for the personality's learned mistake rates. With a style,
    // safe moves join the best group so the personality picks between them.
    const habits = settings.habits && personality?.mistakes;
    const mergeSafe = Boolean(habits) && hasPersonalityBias(personality);
    const moves = ranked.map(line => parseVariantMove(line.code));
    const labeled = ranked.map((line, rank) => {
        const category = moveCategory(lines[0], line);
        return { move: [moves[rank].from, moves[rank].to, moves[rank].promotion || null], profile: 'independent', rank,
            category: mergeSafe && category === 'secondary' ? 'best' : category };
    });
    const weights = habits ? mistakeSelectionWeights(habits, fen, { mergeSafe }) : settings.weights;
    // Personality ranking already ordered each group, so its favourite comes first.
    const { move } = selectHintMove(moves, labeled, random, weights, personality?.strength ? group => group[0] : null);
    return move ? [{ ...ranked[moves.indexOf(move)], kind: kindOf(ranked[moves.indexOf(move)], 0) }] : [];
}

export function moveShapes(moves, settings, opponent = false) {
    const marked = new Set(), opacity = settings.opacity / 100;
    return moves.flatMap(({ code, kind, detail }, index) => {
        const move = parseVariantMove(code);
        if(!move?.from || !move.to) return [];
        const color = settings.colors[opponent && !WARNINGS.includes(kind) ? 'opponent' : kind];
        const shape = (type, positions, config, part = 0) => ({
            id: index * 2 + part + 1, type, positions, config, display: '', animations: []
        });
        const square = (position, destination, part = 0) => {
            if(marked.has(position)) return [];
            marked.add(position);
            return [shape('rectangle', position, { style: `${destination ? 'filter:brightness(1.5); stroke-dasharray:4 4;' : ''}
                opacity:${opacity}; stroke-width:0.5%; stroke:black; rx:2; ry:2; fill:${color};` }, part)];
        };
        if(detail && detail !== 'full') return square(detail === 'piece' ? move.from : move.to, detail === 'destination');
        if(settings.moveAsFilledSquares) return [...square(move.from, false), ...square(move.to, true, 1)];
        const scale = 1 - 0.5 * (index / Math.max(moves.length - 1, 2));
        return [shape('arrow', [move.from, move.to], moveArrowConfig(opponent ? 'opponent' : kind === 'book' ? 'book' : 'best',
            color, opacity, scale))];
    });
}
