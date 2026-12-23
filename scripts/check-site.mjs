#!/usr/bin/env node
// Verifies static A.C.A.S website pages: internal links, images, scripts,
// canonicals, titles, descriptions, AdSense tags, and sitemap.xml parity.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sitemapXml = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const sitemapUrls = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);

const errors = [];
const warnings = [];
const titles = new Map();
const canonicals = new Map();

function urlToLocalFile(url) {
    const rel = url.replace(/^https:\/\/acaschess\.com\//, '');
    if (!rel) return path.join(ROOT, 'index.html');
    const full = path.join(ROOT, rel);
    if (rel.endsWith('/')) return path.join(full, 'index.html');
    return full;
}

// 1. Check 404.html has zero AdSense scripts and research.html stays hidden from bots
const html404 = fs.readFileSync(path.join(ROOT, '404.html'), 'utf8');
if (/adsbygoogle\.js/i.test(html404)) {
    errors.push('404.html still contains adsbygoogle.js (violates Google Publisher Policies)');
}
const researchHtml = fs.readFileSync(path.join(ROOT, 'tools/doppelmaia/research.html'), 'utf8');
if (!/<meta\s+name="robots"\s+content="[^"]*noindex[^"]*nofollow/i.test(researchHtml)) {
    errors.push('tools/doppelmaia/research.html is missing noindex, nofollow meta robots tag');
}
if (sitemapUrls.some(u => u.includes('research.html'))) {
    errors.push('sitemap.xml must not list tools/doppelmaia/research.html');
}

// 2. Check every URL in sitemap.xml
for (const url of sitemapUrls) {
    const filePath = urlToLocalFile(url);
    const relFile = path.relative(ROOT, filePath).replace(/\\/g, '/');
    if (!fs.existsSync(filePath)) {
        errors.push(`Sitemap URL missing on disk: ${url} -> ${relFile}`);
        continue;
    }

    const html = fs.readFileSync(filePath, 'utf8');

    // Noindex / redirect guard for sitemap URLs
    if (/<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html)) {
        errors.push(`${relFile}: listed in sitemap.xml but has noindex`);
    }
    if (/location\.replace\(/.test(html) && html.length < 1500) {
        errors.push(`${relFile}: listed in sitemap.xml but is a redirect stub`);
    }

    // Title
    const title = (html.match(/<title>([^<]+)<\/title>/i) || ['', ''])[1].trim();
    if (!title) errors.push(`${relFile}: missing <title>`);
    else if (titles.has(title)) errors.push(`${relFile}: duplicate <title> "${title}" (also in ${titles.get(title)})`);
    else titles.set(title, relFile);

    // Description
    const desc = (html.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || ['', ''])[1].trim();
    if (!desc) warnings.push(`${relFile}: missing meta description`);

    // Canonical
    const canonical = (html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/i) || ['', ''])[1].trim();
    if (!canonical) warnings.push(`${relFile}: missing canonical link`);
    else if (canonical !== url) errors.push(`${relFile}: canonical "${canonical}" != sitemap URL "${url}"`);
    else if (canonicals.has(canonical)) errors.push(`${relFile}: duplicate canonical "${canonical}"`);
    else canonicals.set(canonical, relFile);

    // AdSense tag count
    const adCount = (html.match(/adsbygoogle\.js/g) || []).length;
    if (adCount > 1) errors.push(`${relFile}: duplicate adsbygoogle.js (${adCount} tags)`);

    // Check internal relative href/src targets exist on disk
    const dir = path.dirname(filePath);
    const attrMatches = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)];
    for (const m of attrMatches) {
        const ref = m[1];
        if (!ref || /^(?:https?:|mailto:|chrome:|monero:|data:|#)/i.test(ref)) continue;
        const cleanRef = ref.split('#')[0].split('?')[0];
        if (!cleanRef) continue;
        const target = cleanRef.startsWith('/')
            ? path.join(ROOT, cleanRef.slice(1))
            : path.resolve(dir, cleanRef);
        const exists = fs.existsSync(target) || fs.existsSync(path.join(target, 'index.html'));
        if (!exists) {
            errors.push(`${relFile}: broken link/asset "${ref}" -> ${path.relative(ROOT, target)}`);
        }
    }

    // Ensure internal <a href> links point to real HTML pages (not raw .md/.txt/.js/.py or index-less dirs)
    for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
        const attrs = m[1];
        if (/\bdownload\b/i.test(attrs)) continue;
        const href = (attrs.match(/\bhref=["']([^"']+)["']/i) || ['', ''])[1].trim();
        if (!href || /^(?:mailto:|javascript:|chrome:|monero:|#)/i.test(href)) continue;
        let cleanRef = '';
        if (href.startsWith('https://acaschess.com')) {
            cleanRef = href.slice('https://acaschess.com'.length).split(/[?#]/)[0];
        } else if (/^https?:\/\//i.test(href)) {
            continue;
        } else {
            cleanRef = href.split(/[?#]/)[0];
        }
        if (!cleanRef || cleanRef === 'acas.user.js') continue;
        const target = cleanRef.startsWith('/')
            ? path.join(ROOT, cleanRef.slice(1))
            : path.resolve(dir, cleanRef);
        if (!fs.existsSync(target)) {
            errors.push(`${relFile}: broken internal <a> "${href}"`);
        } else if (fs.statSync(target).isDirectory()) {
            if (!fs.existsSync(path.join(target, 'index.html'))) {
                errors.push(`${relFile}: internal <a> "${href}" points to a directory with no index.html`);
            }
        } else if (!/\.html$/i.test(target)) {
            errors.push(`${relFile}: internal <a> "${href}" points to a non-HTML file (${path.relative(ROOT, target)})`);
        }
    }

    // Check new/edited usage & blog pages for em dashes or middle dots
    if (relFile.startsWith('usage/') || relFile.startsWith('blog/') || relFile === 'coach/index.html') {
        const article = (html.match(/<article[\s\S]*?<\/article>/) || [''])[0];
        if (article.includes('\u2014')) errors.push(`${relFile}: contains em dash (—)`);
        if (article.includes('\u00b7')) errors.push(`${relFile}: contains middle dot (·)`);
    }
}

// 3. Check total size of assets/images/blog
const blogImgDir = path.join(ROOT, 'assets', 'images', 'blog');
let blogImgBytes = 0;
if (fs.existsSync(blogImgDir)) {
    for (const f of fs.readdirSync(blogImgDir)) {
        blogImgBytes += fs.statSync(path.join(blogImgDir, f)).size;
    }
}

console.log(`Checked ${sitemapUrls.length} sitemap pages + 404.html`);
console.log(`New blog images total: ${(blogImgBytes / 1024).toFixed(1)} KB`);
if (warnings.length) {
    console.log('\nWarnings:');
    warnings.forEach(w => console.log('  - ' + w));
}
if (errors.length) {
    console.error('\nErrors:');
    errors.forEach(e => console.error('  x ' + e));
    process.exit(1);
}
console.log('\nAll checks passed with 0 errors!');
