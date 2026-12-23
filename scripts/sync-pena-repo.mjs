#!/usr/bin/env node
/**
 * Bidirectional sync bridge between A.C.A.S (`app/assets/engines/pena-v2`)
 * and the standalone `PenaChessCoach` repository (`../PenaChessCoach`).
 *
 * Usage:
 *   node scripts/sync-pena-repo.mjs to-repo   [--repo=../PenaChessCoach]
 *   node scripts/sync-pena-repo.mjs from-repo [--repo=../PenaChessCoach]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ACAS_ROOT = path.resolve(__dirname, '..');
const PENA_V2_DIR = path.join(ACAS_ROOT, 'app', 'assets', 'engines', 'pena-v2');

// Files that are A.C.A.S host-shell glue and remain in A.C.A.S rather than PenaChessCoach/src/core.
const ACAS_HOST_ONLY_FILES = new Set([
    'service.js',
    'personalization.js',
    'input.js',
    'migrate.js',
    'app-settings.js',
    'pena.css',
    '.htaccess',
    '.gitignore',
    'package.json',
    'README.txt',
    'NOTICE'
]);

const NOTICE_FILES = [
    'BINPROP-LICENSE.txt',
    'NOTICE'
];

// Deterministic import rewrites between A.C.A.S layout and PenaChessCoach standalone layout.
const IMPORT_REWRITES = [
    ['../libraries/chessjs/chess.js', '../vendor/chess.js'],
    ['../../js/misc/captureExchange.js', '../vendor/captureExchange.js'],
    ['../../js/misc/moveNotation.js', '../vendor/moveNotation.js'],
    ['../../js/misc/arrowStyle.js', '../vendor/arrowStyle.js'],
    ['../../js/misc/featureTranslations.js', '../vendor/i18n-fallback.js'],
    ['../../audio/pena-finnish-rally-en.codes.json', '../../assets/pena-finnish-rally-en.codes.json']
];

function rewriteImports(source, direction) {
    let out = source;
    for(const [acasPath, repoPath] of IMPORT_REWRITES) {
        const from = direction === 'to-repo' ? acasPath : repoPath;
        const to = direction === 'to-repo' ? repoPath : acasPath;
        out = out.split(from).join(to);
    }
    return out;
}

function copyDirRecursive(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for(const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const srcPath = path.join(src, entry.name);
        const dstPath = path.join(dst, entry.name);
        if(entry.isDirectory()) {
            copyDirRecursive(srcPath, dstPath);
        } else {
            fs.copyFileSync(srcPath, dstPath);
        }
    }
}

function standaloneMoveNotationSource() {
    return `// Standalone chess SAN speech + formatting shim for PenaChessCoach (zero A.C.A.S host globals).
import { Chess } from './chess.js';

const ENGLISH_SPEECH = {
    lang: 'en-US',
    pieces: { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' },
    move: '{piece} to {square}',
    capture: '{piece} takes {square}',
    origin: '{piece} from {square}',
    promotion: 'promotes to {piece}',
    castleKingside: 'Castle kingside',
    castleQueenside: 'Castle queenside',
    check: 'check',
    checkmate: 'checkmate'
};

function interpolate(template, values) {
    return String(template || '').replace(/\\{(\\w+)\\}/g, (match, key) => values[key] ?? match);
}

function speakSquare(square) {
    const parts = String(square || '').toUpperCase().match(/\\d+|./g) || [];
    return parts.join(' ');
}

export function getMoveSpeechConfig() {
    return ENGLISH_SPEECH;
}

export function getMoveSan(move) {
    const [from, to] = move?.player || [];
    if(!move?.fen || !/^[a-h][1-8]$/.test(from || '') || !/^[a-h][1-8]$/.test(to || '')) return '';
    try {
        const board = new Chess();
        if(!board.load(move.fen)) return '';
        const played = board.move({ from, to, promotion: String(move.playerPromotion || '').toLowerCase() || undefined });
        return played?.san || '';
    } catch {
        return '';
    }
}

export function speakSan(san, speech = ENGLISH_SPEECH) {
    const text = String(san || '').trim();
    if(!text) return '';
    const suffix = text.endsWith('#') ? \`, \${speech.checkmate}\` : text.endsWith('+') ? \`, \${speech.check}\` : '';
    if(/^O-O(?:-O)?[+#]?$/.test(text)) {
        return \`\${text.startsWith('O-O-O') ? speech.castleQueenside : speech.castleKingside}\${suffix}\`;
    }
    const match = text.match(/^([KQRBN])?([a-h]?[1-8]?x?)([a-h][1-8])(?:=([QRBN]))?[+#]?$/);
    if(!match) return text;
    const [, piece, prefix, destination, promotion] = match;
    const capture = prefix.endsWith('x');
    const origin = capture ? prefix.slice(0, -1) : prefix;
    const pieceName = piece ? (speech.pieces?.[piece] || piece) : '';
    const subject = piece
        ? (origin ? interpolate(speech.origin, { piece: pieceName, square: speakSquare(origin) }) : pieceName)
        : (origin ? speakSquare(origin) : '');
    const square = speakSquare(destination);
    const spokenMove = capture || subject
        ? interpolate(capture ? speech.capture : speech.move, { piece: subject, square })
        : square;
    const spokenPromotion = promotion
        ? \`, \${interpolate(speech.promotion, { piece: speech.pieces?.[promotion] || promotion })}\`
        : '';
    return \`\${spokenMove}\${spokenPromotion}\${suffix}\`;
}

export function formatMoveNotation(move, useSan = false, forSpeech = false, speech = ENGLISH_SPEECH) {
    const [from, to] = move?.player || [];
    if(!from || !to) return '';
    const san = useSan ? getMoveSan(move) : '';
    if(san) return forSpeech ? speakSan(san, speech) : san;
    if(!forSpeech) {
        const promo = move.playerPromotion ? \`=\${String(move.playerPromotion).toUpperCase()}\` : '';
        return \`\${from.toUpperCase()} -> \${to.toUpperCase()}\${promo}\`;
    }
    return \`\${speakSquare(from)} to \${speakSquare(to)}\`;
}
`;
}

function standaloneI18nFallbackSource() {
    return `// Standalone i18n fallback for PenaChessCoach when running outside A.C.A.S.
export function featureText(_section, _key, fallback = '') {
    return fallback;
}
`;
}

function syncToRepo(repoDir) {
    const coreDir = path.join(repoDir, 'src', 'core');
    const vendorDir = path.join(repoDir, 'src', 'vendor');
    const assetsDir = path.join(repoDir, 'assets');

    fs.mkdirSync(coreDir, { recursive: true });
    fs.mkdirSync(vendorDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });

    let copiedJs = 0;
    for(const entry of fs.readdirSync(PENA_V2_DIR, { withFileTypes: true })) {
        if(!entry.isFile()) continue;
        if(ACAS_HOST_ONLY_FILES.has(entry.name)) continue;
        if(NOTICE_FILES.includes(entry.name)) {
            fs.copyFileSync(path.join(PENA_V2_DIR, entry.name), path.join(repoDir, entry.name));
            continue;
        }
        if(!entry.name.endsWith('.js')) continue;
        const src = fs.readFileSync(path.join(PENA_V2_DIR, entry.name), 'utf8');
        fs.writeFileSync(path.join(coreDir, entry.name), rewriteImports(src, 'to-repo'), 'utf8');
        copiedJs++;
    }

    // Copy browser runtime vendor assets (zonos3 and onnxruntime-web) and pre-computed knowledge pack.
    const penaVendorSrc = path.join(PENA_V2_DIR, 'vendor');
    if(fs.existsSync(penaVendorSrc)) {
        copyDirRecursive(penaVendorSrc, path.join(coreDir, 'vendor'));
    }
    const knowledgePackSrc = path.join(PENA_V2_DIR, 'knowledge-pack');
    if(fs.existsSync(knowledgePackSrc)) {
        copyDirRecursive(knowledgePackSrc, path.join(coreDir, 'knowledge-pack'));
    }

    // Copy standalone JS vendor dependencies so PenaChessCoach has zero external repo coupling.
    fs.copyFileSync(
        path.join(ACAS_ROOT, 'app', 'assets', 'engines', 'libraries', 'chessjs', 'chess.js'),
        path.join(vendorDir, 'chess.js')
    );
    fs.copyFileSync(
        path.join(ACAS_ROOT, 'app', 'assets', 'js', 'misc', 'captureExchange.js'),
        path.join(vendorDir, 'captureExchange.js')
    );
    fs.copyFileSync(
        path.join(ACAS_ROOT, 'app', 'assets', 'js', 'misc', 'arrowStyle.js'),
        path.join(vendorDir, 'arrowStyle.js')
    );
    fs.writeFileSync(path.join(vendorDir, 'moveNotation.js'), standaloneMoveNotationSource(), 'utf8');
    fs.writeFileSync(path.join(vendorDir, 'i18n-fallback.js'), standaloneI18nFallbackSource(), 'utf8');

    // Copy 5 KB pre-encoded Finnish Rally English voice reference codes (no raw WAV).
    fs.copyFileSync(
        path.join(ACAS_ROOT, 'app', 'assets', 'audio', 'pena-finnish-rally-en.codes.json'),
        path.join(assetsDir, 'pena-finnish-rally-en.codes.json')
    );

    // Port core standalone unit tests into PenaChessCoach/tests/.
    const testsDir = path.join(repoDir, 'tests');
    fs.mkdirSync(testsDir, { recursive: true });
    const coreTests = [
        'board-analysis-and-chips.test.mjs',
        'live-board-teaching-2.test.mjs',
        'human-voice-composer.test.mjs',
        'binprop-chess.test.mjs'
    ];
    for(const file of coreTests) {
        const srcTestPath = path.join(PENA_V2_DIR, 'tests', file);
        if(!fs.existsSync(srcTestPath)) continue;
        let content = fs.readFileSync(srcTestPath, 'utf8');
        content = content
            .replace(/from '\.\.\/\.\.\/libraries\/chessjs\/chess\.js'/g, "from '../src/vendor/chess.js'")
            .replace(/from '\.\.\/([a-z0-9_-]+\.js)'/g, "from '../src/core/$1'");
        fs.writeFileSync(path.join(testsDir, file), content, 'utf8');
    }

    console.log(`[sync-pena-repo] Synced ${copiedJs} core JS modules + vendor + voice codes + ${coreTests.length} test suites -> ${repoDir}`);
}

function syncFromRepo(repoDir) {
    const coreDir = path.join(repoDir, 'src', 'core');
    if(!fs.existsSync(coreDir)) {
        throw new Error(`Missing src/core inside ${repoDir}`);
    }
    let copiedJs = 0;
    for(const entry of fs.readdirSync(coreDir, { withFileTypes: true })) {
        if(!entry.isFile() || !entry.name.endsWith('.js')) continue;
        if(ACAS_HOST_ONLY_FILES.has(entry.name)) continue;
        const src = fs.readFileSync(path.join(coreDir, entry.name), 'utf8');
        fs.writeFileSync(path.join(PENA_V2_DIR, entry.name), rewriteImports(src, 'from-repo'), 'utf8');
        copiedJs++;
    }
    console.log(`[sync-pena-repo] Synced ${copiedJs} core JS modules <- ${repoDir}`);
}

const args = process.argv.slice(2);
const mode = args[0] || 'to-repo';
const repoArg = args.find(a => a.startsWith('--repo='));
const repoDir = path.resolve(ACAS_ROOT, repoArg ? repoArg.slice('--repo='.length) : '../PenaChessCoach');

if(mode === 'to-repo') {
    syncToRepo(repoDir);
} else if(mode === 'from-repo') {
    syncFromRepo(repoDir);
} else {
    console.error(`Unknown mode "${mode}". Use "to-repo" or "from-repo".`);
    process.exit(1);
}
