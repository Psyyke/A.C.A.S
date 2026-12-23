import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const SITEMAP_PATH = path.join(ROOT, 'sitemap.xml');
const OUT_PATH = path.join(ROOT, 'assets', 'data', 'site-search-index.json');

const SKIP_PATHS = new Set(['app/', 'blog/']);

const ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '-',
    mdash: '-',
    hellip: '...',
    rsquo: "'",
    lsquo: "'",
    rdquo: '"',
    ldquo: '"'
};

function decodeHtml(str) {
    return str
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

function stripTags(html) {
    return decodeHtml(
        html
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
            .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/<[^>]+>/g, ' ')
    )
        .replace(/\s+/g, ' ')
        .replace(/\s+([.,;:!?])/g, '$1')
        .trim();
}

function cleanHeading(text) {
    return text.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').trim();
}

function slugify(text) {
    return text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || 'section';
}

function trimExcerpt(text, maxLen = 220) {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    const cut = clean.slice(0, maxLen);
    const space = cut.lastIndexOf(' ');
    return (space > maxLen * 0.65 ? cut.slice(0, space) : cut).replace(/[,;:\-]+$/, '') + '…';
}

function categoryOf(relPath) {
    if (relPath === '') return 'Home';
    if (relPath.startsWith('usage/')) return 'Usage';
    if (relPath.startsWith('blog/')) return 'Blog';
    if (relPath.startsWith('tools/') || relPath === 'coach/') return 'Tools';
    if (relPath === 'troubleshoot/') return 'Help';
    if (relPath === 'install/') return 'Install';
    return 'Docs';
}

function shortPageLabel(relPath, h1Text, titleTag) {
    const map = {
        '': 'Home',
        'usage/': 'Usage Guide',
        'usage/screenshare/': 'Screenshare',
        'usage/calculation-server/': 'Calculation Server',
        'usage/engines/': 'Engines & Books',
        'usage/settings/': 'Settings & Timing',
        'usage/learning-and-pena/': 'Learning & Pena',
        'usage/visuals-and-privacy/': 'Visuals & Privacy',
        'troubleshoot/': 'Help & FAQ',
        'install/': 'Install',
        'tools/': 'Tools',
        'coach/': 'PenaCoach',
        'tools/eloeye/': 'EloEye',
        'tools/leela2onnx/': 'Leela to ONNX',
        'tools/doppelmaia/': 'DoppelMaia',
        'tools/booksmith/': 'BookSmith',
        'tools/booksmith/personality/': 'PBookSmith',
        'tools/game-exporter/': 'Export Matches',
        'contributing/': 'Contributing',
        'development/': 'Development',
        'privacy/': 'Privacy Policy',
        'tos/': 'Terms of Service'
    };
    if (map[relPath]) return map[relPath];
    if (h1Text) return h1Text;
    return titleTag.replace(/\s*\/\s*A\.C\.A\.S.*$/i, '').trim() || relPath;
}

function extractMainArticle(html) {
    // Prefer <article ... id="main"> ... </article>, fall back to <main>.
    const articleMatch = html.match(/<article\b[^>]*\bid=["']main["'][^>]*>([\s\S]*?)<\/article>/i);
    if (articleMatch) return articleMatch[1];
    const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    return mainMatch ? mainMatch[1] : html;
}

function stripNonContentBlocks(fragment) {
    return fragment
        .replace(/<section\b[^>]*\bid=["']usage-finder["'][^>]*>[\s\S]*?<\/section>/gi, ' ')
        .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ')
        .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ');
}

function parsePage(relPath, html) {
    const hasUsageFinder = /usage-finder\.js/i.test(html);
    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    const titleTag = titleMatch ? stripTags(titleMatch[1]) : '';
    const descMatch = html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i)
        || html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["']description["'][^>]*>/i);
    const metaDesc = descMatch ? decodeHtml(descMatch[1]).replace(/\s+/g, ' ').trim() : '';

    const rawMain = stripNonContentBlocks(extractMainArticle(html));

    // Track already-used IDs on the page so auto-slugs match usage-finder.js exactly.
    const usedIds = new Set();
    for (const m of html.matchAll(/\bid=["']([^"']+)["']/gi)) usedIds.add(m[1]);

    const headingRegex = /<(h[1-4])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    const matches = [...rawMain.matchAll(headingRegex)];

    const headings = matches.map(m => {
        const level = Number(m[1][1]);
        const attrs = m[2];
        const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
        const text = cleanHeading(stripTags(m[3]));
        let id = idMatch ? decodeHtml(idMatch[1]) : '';
        if (!id && hasUsageFinder && text) {
            let candidate = slugify(text);
            while (usedIds.has(candidate)) candidate += '-2';
            usedIds.add(candidate);
            id = candidate;
        }
        return { level, id, text, start: m.index, end: m.index + m[0].length };
    });

    const h1 = headings.find(h => h.level === 1);
    const pageLabel = shortPageLabel(relPath, h1?.text || '', titleTag);
    const category = categoryOf(relPath);
    const items = [];

    // Page-level overview entry (first section / meta description)
    const firstAfterH1 = h1 ? h1.end : 0;
    const nextAfterH1 = headings.find(h => h.start > firstAfterH1);
    const introRaw = stripTags(rawMain.slice(firstAfterH1, nextAfterH1 ? nextAfterH1.start : firstAfterH1 + 1200));
    const pageExcerpt = trimExcerpt(metaDesc && introRaw && !introRaw.toLowerCase().includes(metaDesc.toLowerCase().slice(0, 30))
        ? `${metaDesc} ${introRaw}`
        : (introRaw || metaDesc), 230);

    if (pageLabel) {
        items.push({
            id: '',
            title: h1?.text || pageLabel,
            body: pageExcerpt
        });
    }

    // Section-level entries (h2, h3, h4)
    const seenTitles = new Set([(h1?.text || pageLabel).toLowerCase()]);
    for (let i = 0; i < headings.length; i++) {
        const h = headings[i];
        if (h.level <= 1 || !h.text) continue;
        // Skip tiny utility or pager headings
        if (/^(previous|next|table of contents|related|explore|chess tools|project)$/i.test(h.text)) continue;

        const next = headings[i + 1];
        const bodyRaw = stripTags(rawMain.slice(h.end, next ? next.start : rawMain.length));
        if (!bodyRaw) continue;

        // Avoid duplicating the page title with an empty section
        const key = h.text.toLowerCase();
        if (seenTitles.has(key) && bodyRaw.length < 40) continue;
        seenTitles.add(key);

        // On blog posts keep h2 sections (keeps index compact); on usage/help/tools keep h2-h4.
        if (category === 'Blog' && h.level > 2) continue;

        items.push({
            id: h.id,
            title: h.text,
            body: trimExcerpt(bodyRaw, 220)
        });
    }

    return { pageLabel, category, items };
}

const sitemap = fs.readFileSync(SITEMAP_PATH, 'utf8');
const urls = [...sitemap.matchAll(/<loc>https:\/\/acaschess\.com\/([^<]*)<\/loc>/g)].map(m => m[1]);

const pages = [];
const entries = [];

for (const relPath of urls) {
    if (SKIP_PATHS.has(relPath)) continue;
    const htmlPath = path.join(ROOT, relPath, 'index.html');
    if (!fs.existsSync(htmlPath)) continue;

    const html = fs.readFileSync(htmlPath, 'utf8');
    const { pageLabel, category, items } = parsePage(relPath, html);
    if (!items.length) continue;

    const pageIdx = pages.length;
    pages.push([relPath, pageLabel, category]);
    for (const item of items) {
        entries.push([pageIdx, item.id, item.title, item.body]);
    }
}

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
const payload = JSON.stringify({ p: pages, e: entries });
fs.writeFileSync(OUT_PATH, payload, 'utf8');

console.log(`Built ${path.relative(ROOT, OUT_PATH)}: ${pages.length} pages, ${entries.length} entries, ${(Buffer.byteLength(payload) / 1024).toFixed(1)} KB`);
